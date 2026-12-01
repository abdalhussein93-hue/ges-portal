'use strict';
/** Manpower: a vacation starts only when an Admin confirms that the person left. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const apps = require('../../src/domain/apps');
const Leave = require('../../src/domain/leave');
const Patch = require('../../src/domain/patch');

const manpower = apps.get('manpower');
const admin = { username: 'boss', name: 'Boss' };
const DAY = '2026-12-10';
const booked = more => Object.assign({ id: 1, onVacation: true, vacationStart: DAY, vacationEnd: '2027-01-08', vacAsk: true }, more);
const left = start => ({ start, by: 'Boss', byUser: 'boss', at: '2026-12-10T06:00:00.000Z' });

test('leave: planned, then waiting until it is confirmed, then active and overdue', () => {
  assert.equal(Leave.state(booked(), '2026-12-09'), 'planned');
  assert.equal(Leave.state(booked(), DAY), 'waiting');
  assert.equal(Leave.state(booked(), '2027-02-01'), 'waiting', 'it never starts by itself');
  const s = booked({ vacLeft: left(DAY) });
  assert.deepEqual([Leave.state(s, DAY), Leave.state(s, '2027-01-08'), Leave.state(s, '2027-01-09')], ['active', 'active', 'overdue']);
  assert.equal(Leave.state(booked({ onVacation: false }), DAY), 'none');
});

test('leave: people already on leave before the rule stay on leave; old marks mean nothing', () => {
  assert.equal(Leave.state({ onVacation: true, vacationStart: '2026-12-01' }, DAY), 'active');
  assert.equal(Leave.state({ onVacation: true, vacationStart: '2026-12-02', _vacStarted: true }, DAY), 'waiting');
  assert.equal(Leave.state({ onVacation: true, vacationStart: '2026-11-20', vacAsk: true }, DAY), 'waiting', 'booked after the rule');
  assert.equal(Leave.state(booked({ vacLeft: left('2026-06-01') }), DAY), 'waiting', 'a confirmation of another vacation');
});

test('leave: changing dates keeps the confirmation only while the person is away', () => {
  const s = booked({ vacLeft: left(DAY) });
  Leave.book(s, DAY, '2027-01-20', '', '2026-12-15');
  assert.equal(Leave.state(s, '2026-12-15'), 'active', 'a later last day');
  Leave.book(s, '2026-12-12', '2027-01-20', '', '2026-12-15');
  assert.deepEqual([Leave.state(s, '2026-12-15'), s.vacLeft.by], ['active', 'Boss'], 'a corrected first day');
  Leave.book(s, '2027-03-01', '2027-03-30', '', '2026-12-15');
  assert.deepEqual([s.vacLeft, Leave.state(s, '2027-03-01')], [undefined, 'waiting'], 'another vacation is confirmed again');
  const old = { onVacation: true, vacationStart: '2026-11-20', vacationEnd: '2026-12-20' };
  Leave.book(old, '2026-12-03', '2026-12-25', '', DAY);
  assert.equal(Leave.state(old, DAY), 'active', 'left before the rule, first day corrected');
  Leave.clear(s);
  assert.equal('vacAsk' in s, false);
});

// ------------------------------------------------------------------ the server
const today = new Date().toISOString().slice(0, 10);
const addDays = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
function doc() {
  return { keys: { gesStaffV4: { j: [
    { id: 1, name: 'Waiting', onVacation: true, vacationStart: today, vacAsk: true },
    { id: 2, name: 'Away', onVacation: true, vacationStart: today, vacationEnd: addDays(20), vacAsk: true, vacLeft: left(today) },
    { id: 3, name: 'Away before the rule', onVacation: true, vacationStart: '2026-11-20' },
    { id: 4, name: 'Here' },
  ] }, gesCampName: { s: 'CAMP' } } };
}
/** Saves like the browser: the difference between the data and a changed copy. */
function save(role, change, d = doc()) {
  const copy = Patch.clone(d);
  change(copy.keys.gesStaffV4.j, copy);
  const ops = Patch.diff(d, copy);
  for (const op of ops) { const r = manpower.checkPermission(role, op, { doc: d, user: admin, ops }); if (r) return r; }
  return null;
}
const ONLY = /Only an Admin of Manpower can confirm/;

test('leave: only an Admin can confirm; nobody else gets around it', () => {
  const tricks = {
    'confirming': j => { j[0].vacLeft = left(today); },
    'a confirmation without a name': j => { j[0].vacLeft = { start: today }; },
    'a first day before the rule': j => { j[0].vacationStart = '2026-11-01'; delete j[0].vacAsk; },
    'removing the mark': j => { j[0].vacationStart = '2026-11-01'; j[0].vacAsk = false; },
    'a new person who is away': j => { j.push({ id: 9, onVacation: true, vacationStart: '2026-11-01' }); },
    'a new booking that is already confirmed': j => { Object.assign(j[3], { onVacation: true, vacationStart: today, vacLeft: left(today) }); },
    'another name on a confirmation': j => { j[1].vacLeft.by = 'Someone'; },
    'a confirmation kept for a later vacation': j => { j[1].vacationStart = addDays(60); j[1].vacLeft.start = addDays(60); },
    'a confirmation prepared for later': j => { j[0].vacLeft = left(addDays(5)); },
    'the whole list': (j, c) => { const all = Patch.clone(j); all[0].vacLeft = left(today); c.keys.gesStaffV4 = { j: all }; },
    'the list stored as text': (j, c) => { const all = Patch.clone(j); all[0].vacLeft = left(today); c.keys.gesStaffV4 = { s: JSON.stringify(all) }; },
  };
  for (const [name, change] of Object.entries(tricks)) {
    assert.match(String(save('operator', change)), ONLY, name);
    assert.equal(save('admin', change), null, `${name} (Admin)`);
  }
  // everything at once, as one change of the top section
  const d = doc(), all = Patch.clone(d.keys); all.gesStaffV4.j[0].vacLeft = left(today);
  const ops = [{ o: 's', p: ['keys'], v: all }];
  assert.match(manpower.checkPermission('operator', ops[0], { doc: d, ops }), ONLY);
  assert.match(save('viewer', j => { j[3].name = 'X'; }), /only view/);
});

test('leave: an Operator\'s normal work is not affected', () => {
  const work = {
    'book a vacation': j => { Leave.book(j[3], addDays(10), addDays(30), '', today); },
    'book one that starts today': j => { Leave.book(j[3], today, addDays(30), '', today); },
    'change a waiting booking': j => { Leave.book(j[0], addDays(3), addDays(30), '', today); },
    'cancel a waiting booking': j => { j[0].onVacation = false; j[0].vacationStart = ''; Leave.clear(j[0]); },
    'extend a leave': j => { Leave.book(j[1], today, addDays(40), '', today); },
    'postpone to another vacation': j => { Leave.book(j[1], addDays(50), addDays(60), '', today); },
    'extend a leave from before the rule': j => { Leave.book(j[2], '2026-11-20', addDays(9), '', today); },
    'record a return': j => { for (const s of [j[1], j[2]]) { s.onVacation = false; Leave.clear(s); } },
    'the app\'s own mark, history and other fields': j => { j[2]._vacStarted = true; j[0].history = [{ id: 1, type: 'Note' }]; j[1].room = 'B1'; },
    'add and delete staff': j => { j.push({ id: 10, name: 'New' }); j.splice(3, 1); },
    'other sections': (j, c) => { c.keys.gesCampName = { s: 'NEW' }; c.keys.gesSettings = { j: { notice: 20 } }; },
  };
  for (const [name, change] of Object.entries(work)) assert.equal(save('operator', change), null, name);
  assert.equal(manpower.checkPermission('operator', { o: 's', p: ['keys'], v: {} }, { doc: null }), null, 'no data yet');
});

test('leave: the server writes who confirmed', () => {
  const at = new Date().toISOString(), p = ['keys', 'gesStaffV4', 'j', { id: 1 }, 'vacLeft'];
  let r = manpower.prepareOps('admin', admin, [{ o: 's', p, v: { start: today, by: 'Boss', byUser: 'boss', at } }]);
  assert.equal(r.changed, false, 'a correct page does not reload');
  r = manpower.prepareOps('admin', admin, [{ o: 's', p, v: { start: today, by: 'Someone', byUser: 'x', at: '2020-01-01T00:00:00Z', more: 1 } }]);
  assert.deepEqual([r.changed, r.ops[0].v.by, r.ops[0].v.byUser, 'more' in r.ops[0].v], [true, 'Boss', 'boss', false]);
  assert.notEqual(r.ops[0].v.at, '2020-01-01T00:00:00Z');
});

// ------------------------------------------------------------------ the page's own code
const PAGE = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'apps', 'manpower', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const fn = name => {
  const from = PAGE.indexOf(`\nfunction ${name}(`);
  assert.ok(from > 0, name);
  const next = PAGE.slice(from + 1).search(/\n(?:function |\/\*|\/\/|var |async )/);
  return PAGE.slice(from, from + 1 + next);
};
function timesheet(now) {
  const page = { GESLeave: Leave, today: () => now, tsAddDay: (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10),
    tsSt: () => ({ rules: { overstay: 'A' } }), tsDayType: () => 'W', tsMoveIntervals: () => [] };
  vm.runInNewContext([fn('vacState'), fn('onLeaveToday'), fn('tsVacIntervals'), fn('tsAuto')].join('\n'), page);
  return (s, d) => page.tsAuto(s, d, page.tsVacIntervals(s));
}

test('leave: the timesheet counts no vacation before the departure is confirmed', () => {
  const code = timesheet('2026-12-13');
  const s = booked({ history: [{ type: 'Vacation', date: '2026-11-25', detail: `Planned leave ${DAY} \u2192 2027-01-08` }] });
  assert.deepEqual(['2026-12-09', DAY, '2026-12-13', '2026-12-14'].map(d => code(s, d)), ['P', 'P', 'P', 'V'], 'worked until today, still planned after it');
  // the Admin confirms that the person left two days late
  s.vacationStart = '2026-12-12'; s.vacLeft = left('2026-12-12');
  s.history.push({ type: 'Vacation', date: '2026-12-13', detail: 'Left for vacation 2026-12-12 \u2192 2027-01-08\nBooked from 2026-12-10.\nDeparture confirmed.' });
  assert.deepEqual([DAY, '2026-12-11', '2026-12-12', '2027-01-08'].map(d => code(s, d)), ['P', 'P', 'V', 'V']);
  // back at work: the same days, now read from the history
  s.onVacation = false; Leave.clear(s);
  s.history.push({ type: 'Returned', date: '2027-01-09', detail: 'Returned from vacation' });
  const later = timesheet('2027-02-01');
  assert.deepEqual([DAY, '2026-12-11', '2026-12-12', '2027-01-08', '2027-01-09'].map(d => later(s, d)), ['P', 'P', 'V', 'V', 'P']);
});

test('leave: a vacation that was missed and booked again is not counted twice', () => {
  const code = timesheet('2027-02-20');
  const s = booked({ vacationStart: '2027-02-10', vacationEnd: '2027-03-10', vacLeft: left('2027-02-10'), history: [
    { type: 'Vacation', date: '2026-11-25', detail: `Planned leave ${DAY} \u2192 2027-01-08` },
    { type: 'Returned', date: '2027-01-20', detail: `Leave booking cancelled: did not leave on ${DAY}.` },
    { type: 'Vacation', date: '2027-01-20', detail: 'Leave dates updated to 2027-02-10 \u2192 2027-03-10' },
  ] });
  assert.deepEqual([DAY, '2027-01-05', '2027-02-10'].map(d => code(s, d)), ['P', 'P', 'V']);
});

test('movement: newest first, whatever the date looks like', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'shared', 'manpower.js'), 'utf8').replace(/\r\n/g, '\n');
  const code = src.slice(src.indexOf('  var MOVES ='), src.indexOf('  window.mpMoveDate ='));
  const page = {};
  vm.runInNewContext(`${code}\nresult = newestFirst;`, page);
  const list = [
    { n: 'old', movementDate: '2025-01-05' }, { n: 'none' }, { n: 'new', movementDate: '2026-11-30' },
    { n: 'other format', movementDate: '15/09/2026' },
    { n: 'same day, entered first', movementDate: '2026-10-01', history: [{ id: 100, type: 'Transferred' }] },
    { n: 'same day, entered last', movementDate: '2026-10-01', history: [{ id: 200, type: 'Resigned' }, { id: 900, type: 'Note' }] },
    { n: 'date only in history', history: [{ id: 1, type: 'Terminated', date: '2026-11-01' }] },
  ];
  const before = list.map(s => s.n);
  assert.deepEqual([...page.result(list)].map(s => s.n),
    ['new', 'date only in history', 'same day, entered last', 'same day, entered first', 'other format', 'old', 'none']);
  assert.deepEqual(list.map(s => s.n), before, 'the staff list itself is not reordered');
});