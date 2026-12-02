'use strict';
/** Camp Management: the supervisor confirms the check in/out entry; who entered each record. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const apps = require('../../src/domain/apps');
const E = require('../../src/domain/camp-entries');
const Patch = require('../../src/domain/patch');

const camp = apps.get('camp');
const GV = 'Global Village', AF = 'Alfarah Asab';
const sup = { username: 'sup', name: 'Supervisor', campAccess: { all: false, ids: ['gv'], names: [GV] } };
const boss = { username: 'boss', name: 'Boss' };
const now = () => new Date().toISOString();

function doc() {
  return {
    BLOCKS_META: { A: {}, F: { camp: AF } }, campList: [GV, AF],
    campData: { A: { rooms: {} }, F: { rooms: {} }, _entry: { [AF]: [{ id: 'x1', at: '2026-12-02T08:00:00.000Z', by: 'Other' }] } },
    historyLog: [{ id: 'h1', action: 'Check In', block: 'A', ts: '2026-12-02T09:00:00.000Z' }], approvals: [],
  };
}
function check(role, user, ops, d = doc()) {
  ops = [].concat(ops);
  for (const op of ops) { const r = camp.checkPermission(role, op, { doc: d, user, ops, campNames: [GV, AF] }); if (r) return r; }
  return null;
}
const confirmation = more => Object.assign({ id: 'c' + Math.random().toString(36).slice(2), at: now(), by: 'Supervisor', byUser: 'sup', note: '', counts: { in: 1, out: 0, transfer: 0, other: 0 }, pending: 0 }, more);

test('entries: what is new, and what each confirmation covered', () => {
  const recs = [
    { id: 1, action: 'Check In', ts: '2026-12-01T10:00:00.000Z' },                       // before the start: never new
    { id: 2, action: 'Check Out', ts: '2026-12-02T06:00:00.000Z', date: '2026-11-25' }, // entered today for an earlier day
    { id: 3, action: 'Transfer', ts: '2026-12-02T07:00:00.000Z' },
    { id: 4, action: 'Check In', ts: '2026-12-02T05:00:00.000Z', approvedAt: '2026-12-02T09:00:00.000Z' }, // entered, approved later
    { id: 6, action: 'Check In', approvedAt: '2026-12-02T10:30:00.000Z' },                  // an old record without the entry time
    { id: 5, action: 'Edit', ts: '2026-12-02T10:00:00.000Z' },
  ];
  assert.deepEqual(E.unconfirmed(recs, []).list.map(e => e.id), [6, 5, 3, 2, 4]);
  const list = [{ at: '2026-12-02T08:00:00.000Z' }, { at: '2026-12-02T11:00:00.000Z' }];
  assert.deepEqual(E.covered(recs, list, 0).map(e => e.id), [3, 2, 4], 'approved after it, but entered before it');
  assert.deepEqual(E.covered(recs, list, 1).map(e => e.id), [6, 5]);
  assert.deepEqual(E.unconfirmed(recs, list).list, []);
  assert.deepEqual(E.counts(recs.slice(1)), { in: 2, out: 1, transfer: 1, other: 1 });
});

test('entries: a supervisor adds confirmations for their own camp, never changes or removes one', () => {
  assert.equal(check('operator', sup, { o: 's', p: ['campData', '_entry', GV], v: [confirmation()] }), null, 'the first one of the camp');
  const d = doc(); d.campData._entry[GV] = [confirmation({ id: 'g1' })];
  assert.equal(check('operator', sup, { o: 'ai', p: ['campData', '_entry', GV], v: confirmation(), at: 1, after: 'g1' }, d), null);
  for (const op of [
    { o: 's', p: ['campData', '_entry', GV], v: [confirmation()] },                  // replaces the list
    { o: 'ad', p: ['campData', '_entry', GV], id: 'g1' },
    { o: 's', p: ['campData', '_entry', GV, { id: 'g1' }, 'by'], v: 'Someone' },
    { o: 'd', p: ['campData', '_entry'] }, { o: 's', p: ['campData', '_entry'], v: {} },
  ]) assert.ok(check('operator', sup, op, d), JSON.stringify(op));
  assert.match(check('operator', sup, { o: 'ai', p: ['campData', '_entry', AF], v: confirmation() }), /another camp/);
  assert.equal(check('viewer', sup, { o: 'ai', p: ['campData', '_entry', GV], v: confirmation() }, d) !== null, true);
});

test('entries: the server writes who confirmed and when', () => {
  const sent = confirmation({ by: 'Someone else', byUser: 'x', at: '2020-01-01T00:00:00.000Z', extra: 1, note: '  All entered  ' });
  const r = camp.prepareOps('operator', sup, [{ o: 'ai', p: ['campData', '_entry', GV], v: sent }], doc());
  const v = r.ops[0].v;
  assert.deepEqual([v.by, v.byUser, v.note, 'extra' in v, r.changed], ['Supervisor', 'sup', 'All entered', false, true]);
  assert.notEqual(v.at, '2020-01-01T00:00:00.000Z');
  const right = confirmation();
  assert.equal(camp.prepareOps('operator', sup, [{ o: 'ai', p: ['campData', '_entry', GV], v: right }], doc()).changed, false, 'a correct page does not reload');
  // data from before this feature: the section is created first
  const old = doc(); delete old.campData._entry;
  const first = camp.prepareOps('operator', sup, [{ o: 's', p: ['campData', '_entry', GV], v: [right] }], old);
  assert.deepEqual(first.ops[0], { o: 's', p: ['campData', '_entry'], v: {} });
  const after = Patch.clone(old); const lost = [];
  Patch.apply(after, first.ops, lost);
  assert.deepEqual([lost, after.campData._entry[GV].length], [[], 1]);
  assert.deepEqual(camp.filterDoc(old, 'operator', boss).campData._entry, {}, 'every page gets the section');
});

test('entries: who entered a record is the person saving it', () => {
  const rec = who => Object.assign({ id: 'n1', action: 'Check In', block: 'A', ts: now() }, who);
  let r = camp.prepareOps('operator', sup, [{ o: 'ai', p: ['historyLog'], v: rec({ enteredBy: 'Boss', enteredByUser: 'boss' }) }], doc());
  assert.deepEqual([r.ops[0].v.enteredByUser, r.ops[0].v.enteredBy, r.changed], ['sup', 'Supervisor', true]);
  r = camp.prepareOps('operator', sup, [{ o: 'ai', p: ['historyLog'], v: rec({ enteredBy: 'Supervisor', enteredByUser: 'sup' }) }], doc());
  assert.equal(r.changed, false);
  r = camp.prepareOps('operator', sup, [{ o: 'ai', p: ['historyLog'], v: rec({}) }], doc());
  assert.deepEqual([r.ops[0].v.enteredByUser, r.changed], [undefined, false], 'a page from before this update is not reloaded');
  // an Admin approving keeps the Operator's name; an Admin's own records get the Admin's
  r = camp.prepareOps('admin', boss, [{ o: 'ai', p: ['historyLog'], v: rec({ enteredBy: 'Supervisor', enteredByUser: 'sup', requestId: 'R1' }) }], doc());
  assert.equal(r.ops[0].v.enteredByUser, 'sup');
  r = camp.prepareOps('admin', boss, [{ o: 'ai', p: ['historyLog'], v: rec({ enteredBy: 'Supervisor', enteredByUser: 'sup' }) }], doc());
  assert.equal(r.ops[0].v.enteredByUser, 'boss');
  // inside an approval request, the Operator's own name
  const req = { id: 'R2', changes: [{ bk: 'A' }], hist: [rec({ enteredBy: 'Boss', enteredByUser: 'boss' })] };
  r = camp.prepareOps('operator', sup, [{ o: 'ai', p: ['approvals'], v: req }], doc());
  assert.equal(r.ops.find(o => o.p[0] === 'approvals' && o.o === 'ai').v.hist[0].enteredByUser, 'sup');
  // nobody but an Admin changes it afterwards
  assert.match(check('operator', sup, { o: 's', p: ['historyLog', { id: 'h1' }, 'enteredBy'], v: 'X' }), /who entered/);
  assert.equal(check('admin', boss, { o: 's', p: ['historyLog', { id: 'h1' }, 'enteredBy'], v: 'X' }), null);
});