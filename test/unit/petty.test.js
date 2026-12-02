'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const apps = require('../../src/domain/apps');
const Patch = require('../../src/domain/patch');
const Petty = require('../../src/domain/petty-cash');

const petty = apps.get('petty');

/** 1-15 Nov regular claim is closed (money returned); 16-30 Nov is submitted; December is open. */
const doc = () => ({
  v: 2, seq: 5,
  entries: [
    { id: 'top', seq: 1, date: '2026-11-01', amount: 2000, type: 'in', description: 'Top-up', stream: 'manual' },
    { id: 'n1', seq: 2, date: '2026-11-05', amount: 100, type: 'out', description: 'Water', category: 'registered', stream: 'regular' },
    { id: 'back', seq: 3, date: '2026-11-20', amount: 100, type: 'in', description: 'Reimbursement: 1–15 November 2026 · Regular', stream: 'reimbursement', claimKey: '2026-11-H1|regular' },
    { id: 'n2', seq: 4, date: '2026-11-22', amount: 50, type: 'out', description: 'Petrol', category: 'petrol', stream: 'regular' },
    { id: 'd1', seq: 5, date: '2026-12-01', amount: 30, type: 'out', description: 'Driver lunch', category: 'driver_food', driver: true, stream: 'driver' },
  ],
  claims: {
    '2026-11-H1|regular': { status: 'reimbursed', submittedDate: '2026-11-16', reimbursedDate: '2026-11-20', reimbEntryId: 'back' },
    '2026-11-H2|regular': { status: 'submitted', submittedDate: '2026-12-01' },
  },
});

/** Checks a change the way the server does: every op of the save, with the same context. */
function save(role, before, change) {
  const after = Patch.clone(before);
  change(after);
  const ops = Patch.diff(before, after);
  assert.ok(ops.length, 'the change makes ops');
  const ctx = { doc: before, user: { username: 'u' }, ops };
  for (const op of ops) {
    const denied = petty.checkPermission(role, op, ctx);
    if (denied) return denied;
  }
  return null;
}
const entry = (d, id) => d.entries.find(e => e.id === id);

test('petty: claim keys and numbers match the program', () => {
  assert.equal(Petty.claimKeyOf({ date: '2026-11-15' }), '2026-11-H1|regular');
  assert.equal(Petty.claimKeyOf({ date: '2026-11-16', driver: true }), '2026-11-H2|driver');
  assert.equal(Petty.claimKeyOf({ date: '2026-11-16', category: 'driver_food' }), '2026-11-H2|driver');
  const n = Petty.numbers(doc());
  assert.equal(n.balance, 1920); // 2000 - 100 + 100 - 50 - 30
  assert.equal(n.awaiting, 80); // 16-30 Nov (50, submitted) + December driver food (30, open)
  assert.equal(n.toSubmit, 1);
  assert.equal(n.waitingMoney, 1);
  assert.equal(n.waitingAmount, 50);
  assert.equal(n.lastDate, '2026-12-01');
  assert.equal(Petty.numbers(null), null);
});

test('petty: the cashier enters expenses and top-ups and submits claims', () => {
  assert.equal(save('operator', doc(), d => d.entries.push({ id: 'n3', seq: 6, date: '2026-12-02', amount: 12.5, type: 'out', description: 'Soap', category: 'non_registered', stream: 'regular' })), null);
  assert.equal(save('operator', doc(), d => d.entries.push({ id: 't2', seq: 6, date: '2026-12-02', amount: 500, type: 'in', description: 'Top-up', stream: 'manual' })), null);
  assert.equal(save('operator', doc(), d => { entry(d, 'n2').description = 'Petrol, van 2'; }), null, 'a submitted (not closed) claim can still be corrected');
  assert.equal(save('operator', doc(), d => { d.entries = d.entries.filter(e => e.id !== 'd1'); }), null);
  assert.equal(save('operator', doc(), d => { d.claims['2026-12-H1|driver'] = { status: 'submitted', submittedDate: '2026-12-02' }; }), null);
  assert.equal(save('operator', doc(), d => { d.claims['2026-11-H2|regular'] = { status: 'open', submittedDate: null }; }), null, 'undo "submitted"');
});

test('petty: only an Admin records the money returned, or undoes it', () => {
  const returned = d => {
    d.entries.push({ id: 'back2', seq: 6, date: '2026-12-02', amount: 50, type: 'in', description: 'Reimbursement', stream: 'reimbursement', claimKey: '2026-11-H2|regular' });
    Object.assign(d.claims['2026-11-H2|regular'], { status: 'reimbursed', reimbursedDate: '2026-12-02', reimbEntryId: 'back2' });
  };
  assert.match(save('operator', doc(), returned), /Only an Admin/);
  assert.equal(save('admin', doc(), returned), null);
  const undo = d => {
    d.entries = d.entries.filter(e => e.id !== 'back');
    Object.assign(d.claims['2026-11-H1|regular'], { status: 'submitted', reimbursedDate: null, reimbEntryId: null });
  };
  assert.match(save('operator', doc(), undo), /Only an Admin/);
  assert.equal(save('admin', doc(), undo), null);
  assert.match(save('operator', doc(), d => { entry(d, 'back').amount = 1000; }), /Only an Admin/);
});

test('petty: the cashier cannot touch a closed claim', () => {
  assert.match(save('operator', doc(), d => { entry(d, 'n1').amount = 10; }), /is closed/);
  assert.match(save('operator', doc(), d => { d.entries = d.entries.filter(e => e.id !== 'n1'); }), /is closed/);
  assert.match(save('operator', doc(), d => d.entries.push({ id: 'late', seq: 6, date: '2026-11-10', amount: 5, type: 'out', description: 'Late receipt', category: 'registered', stream: 'regular' })), /is closed/);
  assert.match(save('operator', doc(), d => { entry(d, 'n2').date = '2026-11-03'; }), /is closed/, 'moving an expense into a closed claim');
  assert.equal(save('admin', doc(), d => { entry(d, 'n1').amount = 10; }), null);
});

test('petty: the cashier cannot replace the whole ledger; nobody saves broken entries', () => {
  assert.match(petty.checkPermission('operator', { o: 's', p: ['entries'], v: [] }, { doc: doc(), ops: [] }), /replace the whole ledger/);
  assert.match(petty.checkPermission('operator', { o: 's', p: ['claims'], v: {} }, { doc: doc(), ops: [] }), /replace the whole ledger/);
  assert.match(petty.checkPermission('operator', { o: 's', p: ['v'], v: 3 }, { doc: doc(), ops: [] }), /Only an Admin/);
  assert.match(petty.checkPermission('viewer', { o: 's', p: ['seq'], v: 9 }, { doc: doc(), ops: [] }), /only view/);
  for (const role of ['admin', 'operator']) {
    assert.match(save(role, doc(), d => { entry(d, 'd1').amount = -5; }), /valid amount/);
    assert.match(save(role, doc(), d => { entry(d, 'd1').date = '2026-13-45'; }), /valid date/);
    assert.match(save(role, doc(), d => { entry(d, 'd1').description = ' '; }), /no description/);
    assert.match(save(role, doc(), d => { entry(d, 'd1').type = 'x'; }), /money in nor money out/);
    assert.match(save(role, doc(), d => { d.claims['2026-12-H1|driver'] = { status: 'paid' }; }), /unknown status/);
  }
});

test('petty: the first save of an Admin creates the ledger', () => {
  const ctx = { doc: null, user: { username: 'a' }, ops: Patch.diff({}, doc()) };
  for (const op of ctx.ops) assert.equal(petty.checkPermission('admin', op, ctx), null);
});

test('petty: import accepts the program data file and its backups, and refuses damaged ones', () => {
  const file = doc();
  delete file.v;
  const out = petty.importDocument(file);
  assert.equal(out.v, 2);
  assert.equal(out.entries.length, 5);
  assert.equal(out.seq, 5);
  assert.deepEqual(Object.keys(out.claims), Object.keys(file.claims));
  assert.equal(petty.importDocument(file.entries).entries.length, 5, 'a bare list of entries');
  assert.equal(petty.importDocument(Object.assign(doc(), { seq: 2 })).seq, 5, 'the counter is never below the highest entry');
  assert.throws(() => petty.importDocument({ depts: [] }), /not a Petty Cash/);
  const broken = doc(); broken.entries[2].amount = '100';
  assert.throws(() => petty.importDocument(broken), /Entry 3 .*valid amount.*nothing was imported/);
  const twice = doc(); twice.entries[1].id = 'top';
  assert.throws(() => petty.importDocument(twice), /same id/);
});
