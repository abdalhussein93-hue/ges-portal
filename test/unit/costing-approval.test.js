'use strict';
/** Daily Costing: Store Keeper enters and sends, Chef checks and confirms, Admin controls. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const apps = require('../../src/domain/apps');
const Patch = require('../../src/domain/patch');

const costing = apps.get('costing');
const keeper = { username: 'store', name: 'Store One' };
const chef = { username: 'chef', name: 'Chef One' };
const admin = { username: 'boss', name: 'Boss' };
const KEY = '2026-11-06';
const month = () => ({ opening: { i0: 4 }, cons: { 5: { i0: { g: 3 } }, 6: { i0: { g: 1 } }, 7: { i0: { g: 2 } } }, received: { 6: { i0: 10 } }, manday: {} });

/** Day 5 is confirmed, day 6 waits for the Chef (round 2), day 7 was returned, day 8 is open. */
function doc() {
  return {
    items: [{ id: 'i0', desc: 'Rice' }], groups: [{ id: 'g' }], settings: { currency: 'AED' }, dayRequests: [],
    months: { '2026-11': month() },
    dayLocks: { '2026-11-05': { by: 'Chef One', byUser: 'chef', at: 'x' } },
    dayReviews: {
      [KEY]: { status: 'submitted', round: 2, log: [{ id: 'l1', what: 'sent', round: 2, byUser: 'store' }], edits: [] },
      '2026-11-07': { status: 'returned', round: 1, note: 'check rice', log: [], edits: [] },
    },
  };
}
const status = (key, v) => ({ o: 's', p: ['dayReviews', key, 'status'], v });
const note = (key, v) => ({ o: 's', p: ['dayReviews', key, 'note'], v });
const send = key => ({ o: 's', p: ['dayReviews', key], v: { status: 'submitted' } });
const confirm = (key, round) => ({ o: 's', p: ['dayLocks', key], v: { round } });
const amount = (day, v) => ({ o: 's', p: ['months', '2026-11', 'cons', String(day), 'i0', 'g'], v });
/** The first problem with a whole save, like the server checks it. */
function check(role, user, ops, d = doc()) {
  ops = [].concat(ops);
  for (const op of ops) { const r = costing.checkPermission(role, op, { doc: d, user, ops }); if (r) return r; }
  return null;
}
/** Saves like the server; returns the new data and what it added. */
function save(role, user, ops, d = doc()) {
  assert.equal(check(role, user, ops, d), null);
  const r = costing.prepareOps(role, user, ops, d);
  const conflicts = [];
  const after = Patch.clone(d);
  Patch.apply(after, r.ops, conflicts);
  assert.deepEqual(conflicts, []);
  // the browser ends with exactly the same data: its own change, then what the server added
  if (!r.changed) {
    const browser = Patch.clone(costing.filterDoc(d));
    Patch.apply(browser, ops); Patch.apply(browser, r.added);
    assert.deepEqual(browser, costing.filterDoc(after));
  }
  return Object.assign({ after }, r);
}

test('approval: the state of a day', () => {
  assert.deepEqual(['05', '06', '07', '08'].map(x => costing.dayState(doc(), `2026-11-${x}`)), ['confirmed', 'submitted', 'returned', 'open']);
  const d = doc(); d.dayLocks[KEY] = {};
  assert.equal(costing.dayState(d, KEY), 'confirmed', 'the lock decides');
  d.dayLocks = {}; d.dayReviews[KEY].status = 'confirmed';
  assert.equal(costing.dayState(d, KEY), 'open');
});

test('approval: the Store Keeper enters and sends, then the amounts are locked', () => {
  assert.equal(check('operator', keeper, amount(8, 5)), null);
  assert.equal(check('operator', keeper, amount(7, 5)), null, 'a returned day is open');
  assert.equal(check('operator', keeper, [amount(8, 5), send('2026-11-08')]), null, 'the last amounts go with it');
  assert.equal(check('operator', keeper, [status('2026-11-07', 'submitted')]), null, 'sent again');
  assert.match(check('operator', keeper, amount(6, 5)), /waiting for the Executive Chef/);
  assert.match(check('operator', keeper, { o: 's', p: ['months', '2026-11', 'received', '06'], v: {} }), /waiting/);
  assert.match(check('operator', keeper, { o: 'd', p: ['months', '2026-11'] }), /confirmed|waiting/);
  const m = month(); m.cons['6'].i0.g = 99;
  assert.match(check('operator', keeper, { o: 's', p: ['months', '2026-11'], v: m }), /waiting/, 'the whole month at once');
  assert.match(check('operator', keeper, status(KEY, 'submitted')), /already/);
  assert.match(check('operator', keeper, send(KEY)), /already/, 'cannot replace the history');
  assert.match(check('operator', keeper, send('2026-11-05')), /already/);
  assert.match(check('operator', keeper, send('2026-02-31')), /not valid/);
  assert.match(check('operator', keeper, send('__proto__')), /not valid/);
  assert.match(check('operator', keeper, [status(KEY, 'returned'), note(KEY, 'x')]), /cannot return/);
  assert.match(check('operator', keeper, confirm(KEY, 2)), /Only the Executive Chef/);
  assert.match(check('operator', keeper, send('2026-11-08').p && { o: 's', p: ['dayReviews', '2026-11-08'], v: { status: 'confirmed' } }), /cannot set this status/);
  assert.equal(check('operator', keeper, { o: 's', p: ['items', { id: 'i0' }, 'desc'], v: 'X' }), null, 'items, prices and settings as before');
});

test('approval: nobody can write the history; only Admins may restore it', () => {
  for (const op of [
    { o: 's', p: ['dayReviews', KEY, 'round'], v: 1 }, { o: 's', p: ['dayReviews', KEY, 'edits'], v: [] },
    { o: 'ai', p: ['dayReviews', KEY, 'log'], v: { id: 'z', what: 'sent' }, at: 0 }, { o: 'd', p: ['dayReviews', KEY] },
    { o: 's', p: ['dayReviews'], v: {} }, { o: 'd', p: ['dayReviews'] }, { o: 's', p: ['dayReviews', '2026-11-08'], v: { status: 'submitted', round: 9 } },
    { o: 's', p: ['dayReviews', KEY, 'log', { id: 'l1' }, 'byUser'], v: 'other' }, note(KEY, 'alone'),
  ]) {
    assert.match(check('operator', keeper, op), /approval records/, JSON.stringify(op));
    assert.match(check('chef', chef, op), /approval records/, JSON.stringify(op));
  }
  const restore = [{ o: 'd', p: ['dayReviews'] }, { o: 's', p: ['months', '2026-11'], v: {} }];
  assert.equal(check('admin', admin, restore), null);
  assert.deepEqual(costing.prepareOps('admin', admin, restore, doc()).added, [], 'a restore adds nothing');
});

test('approval: the Chef changes only the amounts of a waiting day', () => {
  assert.equal(check('chef', chef, amount(6, 5)), null);
  assert.equal(check('chef', chef, { o: 'd', p: ['months', '2026-11', 'received', '6', 'i0'] }), null);
  assert.match(check('chef', chef, amount(5, 5)), /confirmed/);
  assert.match(check('chef', chef, amount(7, 5)), /not waiting/);
  assert.match(check('chef', chef, amount(8, 5)), /not waiting/);
  const m = month(); m.cons['6'].i0.g = 9;
  assert.equal(check('chef', chef, { o: 's', p: ['months', '2026-11'], v: m }), null);
  m.opening.i0 = 100;
  assert.match(check('chef', chef, { o: 's', p: ['months', '2026-11'], v: m }), /only change the amounts/, 'not the opening stock');
  for (const op of [
    { o: 's', p: ['months', '2026-11', 'opening', 'i0'], v: 1 }, { o: 's', p: ['months', '2026-11', 'manday', '6'], v: {} }, { o: 'd', p: ['months', '2026-11', 'cons'] },
    { o: 's', p: ['months', '2027-01'], v: {} }, { o: 's', p: ['items', { id: 'i0' }, 'cost'], v: 1 }, { o: 's', p: ['settings', 'currency'], v: 'USD' },
    { o: 'ad', p: ['items'], id: 'i0' }, { o: 's', p: ['costCenters'], v: [] }, { o: 'ai', p: ['priceChanges'], v: { id: 'p' } },
  ]) assert.ok(check('chef', chef, op), JSON.stringify(op));
});

test('approval: the Chef confirms or returns a waiting day', () => {
  assert.equal(check('chef', chef, [amount(6, 5), confirm(KEY, 2)]), null, 'the last amounts go with it');
  assert.match(check('chef', chef, confirm(KEY, 1)), /sent again after you opened it/);
  assert.match(check('chef', chef, confirm(KEY)), /sent again/, 'a page that does not say what it saw');
  assert.match(check('chef', chef, confirm('2026-11-07', 1)), /not waiting/);
  assert.match(check('chef', chef, confirm('2026-11-08')), /not waiting/);
  assert.match(check('chef', { username: 'store' }, confirm(KEY, 2)), /sent this day yourself/, 'even after a role change');
  assert.match(check('chef', chef, { o: 'd', p: ['dayLocks', '2026-11-05'] }), /Only an Admin/);
  assert.match(check('chef', chef, { o: 's', p: ['dayLocks'], v: {} }), /Only an Admin/);
  assert.equal(check('chef', chef, [status(KEY, 'returned'), note(KEY, 'rice is too high')]), null);
  assert.match(check('chef', chef, [status(KEY, 'returned')]), /reason/);
  assert.match(check('chef', chef, [status(KEY, 'returned'), note(KEY, '   ')]), /reason/);
  assert.match(check('chef', chef, [status(KEY, 'returned'), note(KEY, 'x'), confirm(KEY, 2)]), /already/, 'not both');
  assert.match(check('chef', chef, [status('2026-11-07', 'returned'), note('2026-11-07', 'x')]), /already/);
  assert.match(check('chef', chef, send('2026-11-08')), /Store Keeper sends/);
  // a change to a confirmed day is asked for, like the Store Keeper does
  const request = { id: 'r1', day: '2026-11-05', changes: [{ s: 'cons', i: 'i0', g: 'g', to: 5 }] };
  assert.equal(check('chef', chef, { o: 'ai', p: ['dayRequests'], v: request }), null);
  assert.equal(costing.prepareOps('chef', chef, [{ o: 'ai', p: ['dayRequests'], v: request }], doc()).ops[0].v.byUser, 'chef');
  const d = doc(); d.dayRequests.push({ id: 'r1', byUser: 'chef', status: 'pending' });
  assert.match(check('chef', chef, { o: 's', p: ['dayRequests', { id: 'r1' }, 'status'], v: 'approved' }, d), /cannot approve/);
});

test('approval: the Admin does the Chef\'s work too, but never on amounts they have not seen', () => {
  assert.equal(check('admin', admin, amount(6, 5)), null);
  assert.equal(check('admin', admin, confirm(KEY, 2)), null);
  assert.match(check('admin', admin, confirm(KEY, 1)), /sent again/);
  assert.equal(check('admin', admin, confirm('2026-11-08')), null, 'without sending it first');
  assert.equal(check('admin', admin, send('2026-11-08')), null);
  assert.equal(check('admin', admin, [status(KEY, 'returned'), note(KEY, 'x')]), null);
  assert.match(check('admin', admin, [status(KEY, 'returned')]), /reason/);
  assert.match(check('admin', admin, send('2026-11-05')), /already/);
});

test('approval: the Chef role changes nothing directly in other systems (only Menu and Menu Costing have it too)', () => {
  for (const a of apps.list().filter(x => x.id !== 'costing')) {
    assert.equal('chef' in a.roles, ['menu', 'menucost'].includes(a.id), a.id);
    assert.ok(a.checkPermission('chef', { o: 's', p: ['campData', 'x'], v: 1 }, { doc: {}, user: chef, ops: [] }), a.id);
  }
});

test('approval: the whole story of a day is recorded, in order', () => {
  // data from before this feature: no approval sections at all
  let d = doc(); delete d.dayReviews; delete d.dayLocks;
  let r = save('operator', keeper, [amount(8, 5).v && { o: 's', p: ['months', '2026-11', 'cons', '8'], v: { i0: { g: 5 } } }, send('2026-11-08')], d);
  assert.equal(r.changed, false, 'the page does not reload');
  d = r.after;
  const day = () => d.dayReviews['2026-11-08'];
  assert.deepEqual([day().status, day().round, day().edits], ['submitted', 1, []]);
  // the Chef changes an amount twice, adds a received amount, and removes nothing else
  d = save('chef', chef, [amount(8, 6)], d).after;
  r = save('chef', chef, [amount(8, 7), { o: 's', p: ['months', '2026-11', 'received', '8'], v: { i0: 3 } }], d);
  assert.equal(r.changed, false, 'no reload after each amount');
  d = r.after;
  assert.deepEqual(day().edits.map(e => [e.round, e.s, e.i, e.g, e.from, e.to, e.byUser]),
    [[1, 'cons', 'i0', 'g', 5, 6, 'chef'], [1, 'cons', 'i0', 'g', 6, 7, 'chef'], [1, 'received', 'i0', undefined, 0, 3, 'chef']]);
  assert.ok(day().edits.every(e => e.id && !Number.isNaN(Date.parse(e.at)) && e.by === 'Chef One'));
  // same value again: nothing recorded
  assert.deepEqual(save('chef', chef, [amount(8, 7)], d).added, []);
  // returned, corrected by the Store Keeper (not a Chef change), sent again
  d = save('chef', chef, [status('2026-11-08', 'returned'), note('2026-11-08', 'count the rice')], d).after;
  assert.equal(day().note, 'count the rice');
  d = save('operator', keeper, [amount(8, 8)], d).after;
  assert.equal(day().edits.length, 3);
  d = save('operator', keeper, [status('2026-11-08', 'submitted')], d).after;
  assert.deepEqual([day().status, day().round, 'note' in day()], ['submitted', 2, false]);
  assert.match(check('chef', chef, confirm('2026-11-08', 1), d), /sent again/);
  // the Admin corrects one amount, the Chef confirms with a last change in the same save
  d = save('admin', admin, [amount(8, 9)], d).after;
  r = save('chef', chef, [amount(8, 10), confirm('2026-11-08', 2)], d);
  d = r.after;
  assert.deepEqual([costing.dayState(d, '2026-11-08'), day().status, d.dayLocks['2026-11-08'].byUser], ['confirmed', 'confirmed', 'chef']);
  assert.deepEqual(day().edits.slice(3).map(e => [e.round, e.from, e.to, e.byUser]), [[2, 8, 9, 'boss'], [2, 9, 10, 'chef']]);
  // unlocked by the Admin: back to the Store Keeper
  d = save('admin', admin, [{ o: 'd', p: ['dayLocks', '2026-11-08'] }], d).after;
  assert.equal(costing.dayState(d, '2026-11-08'), 'returned');
  assert.equal(check('operator', keeper, amount(8, 11), d), null);
  assert.deepEqual(day().log.map(l => [l.what, l.round, l.byUser]),
    [['sent', 1, 'store'], ['returned', 1, 'chef'], ['sent', 2, 'store'], ['confirmed', 2, 'chef'], ['unlocked', 2, 'boss']]);
});

test('approval: unlocking a day confirmed before this feature', () => {
  for (const missing of [false, true]) {
    const d = doc();
    if (missing) delete d.dayReviews;
    const { after } = save('admin', admin, [{ o: 'd', p: ['dayLocks', '2026-11-05'] }], d);
    assert.equal(costing.dayState(after, '2026-11-05'), 'returned');
    assert.equal(save('operator', keeper, [status('2026-11-05', 'submitted')], after).after.dayReviews['2026-11-05'].round, 1);
    if (!missing) assert.ok(after.dayReviews[KEY], 'the other days keep their history');
  }
});