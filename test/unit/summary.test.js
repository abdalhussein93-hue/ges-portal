'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../../src/services/summary');

const GV = 'Global Village', AF = 'AL FARAH';

test('summary: Camp Management numbers per camp (beds, today\'s movements, approvals)', () => {
  const doc = {
    BLOCKS_META: { A: { name: 'A' }, F: { name: 'F', camp: AF } },
    campData: {
      A: { rooms: { a1: { beds: [{ status: 'occupied' }, { status: 'vacant' }] }, a2: { beds: [{ status: 'reserved' }, {}] } } },
      F: { rooms: { f1: { beds: [{ status: 'occupied' }] } } },
    },
    historyLog: [
      { action: 'Check In', block: 'A', date: '2026-11-28' }, { action: 'Check Out', block: 'A', date: '2026-11-28' },
      { action: 'Check In', block: 'A', date: '2026-11-27' }, { action: 'Check In', block: 'F', date: '2026-11-28' },
      { action: 'Transfer', camp: AF, date: '2026-11-28' },
    ],
    approvals: [{ status: 'pending', changes: [{ bk: 'A' }] }, { status: 'approved', changes: [{ bk: 'A' }] }, { status: 'pending', changes: [{ bk: 'F' }] }],
  };
  assert.deepEqual(S.campNumbers(doc, GV, '2026-11-28'),
    { blocks: 1, beds: 4, occupied: 1, reserved: 1, vacant: 2, checkIns: 1, checkOuts: 1, transfers: 0, pendingApprovals: 1, occupancy: 25 });
  const af = S.campNumbers(doc, AF, '2026-11-28');
  assert.deepEqual([af.beds, af.occupied, af.checkIns, af.transfers, af.pendingApprovals, af.occupancy], [1, 1, 1, 1, 1, 100]);
  assert.equal(S.campNumbers(null, GV, '2026-11-28'), null);
});

test('summary: Daily Costing today - not started, in progress, confirmed', () => {
  const doc = { months: { '2026-11': { cons: {}, received: {} } }, dayLocks: { '2026-11-20': { by: 'Cook' } }, dayRequests: [{ status: 'pending' }, { status: 'approved' }] };
  let r = S.costingNumbers(doc, '2026-11-28');
  assert.deepEqual([r.today, r.yesterday, r.itemsToday, r.pendingRequests, r.lastConfirmed], ['not started', 'not started', 0, 1, '2026-11-20']);
  doc.months['2026-11'].cons['27'] = { i9: { g: 1 } };
  assert.equal(S.costingNumbers(doc, '2026-11-28').yesterday, 'in progress', 'entered yesterday but not confirmed');
  doc.months['2026-11'].cons['28'] = { i1: { g: 2 }, i2: { g: 0 } };
  doc.months['2026-11'].received['28'] = { i3: 5 };
  r = S.costingNumbers(doc, '2026-11-28');
  assert.deepEqual([r.today, r.itemsToday], ['in progress', 2]);
  doc.dayLocks['2026-11-28'] = { by: 'Head Cook' };
  r = S.costingNumbers(doc, '2026-11-28');
  assert.deepEqual([r.today, r.confirmedBy], ['confirmed', 'Head Cook']);
  // days sent to the Chef, whatever the month
  doc.dayReviews = { '2026-11-27': { status: 'submitted' }, '2026-10-30': { status: 'submitted' }, '2026-11-26': { status: 'returned' }, '2026-11-28': { status: 'submitted' } };
  r = S.costingNumbers(doc, '2026-11-28');
  assert.deepEqual([r.today, r.yesterday, r.waitingChef, r.lateChef], ['confirmed', 'waiting', 2, 2], 'a confirmed day is not waiting');
  assert.equal(S.costingStatus(doc, '2026-11-26'), 'returned');
  delete doc.dayLocks['2026-11-28'];
  r = S.costingNumbers(doc, '2026-11-28');
  assert.deepEqual([r.today, r.waitingChef, r.lateChef], ['waiting', 3, 2], 'today is not late');
  doc.dayLocks['2026-11-28'] = {};
  doc.months['2026-11'].cons = { '05': { i1: { g: 1 } } };
  assert.equal(S.costingNumbers(doc, '2026-11-05').itemsToday, 1, 'day keys may be padded');
});

test('summary: Manpower counts its Main List exactly like the app', () => {
  const staff = [
    { dept: 'Kitchen' },                                                                  // on the roster (no status needed)
    { dept: 'Kitchen', status: 'Active' },
    { dept: 'Kitchen', movementType: 'Resigned' },                                        // serving notice: still counted
    { dept: 'Kitchen', movementType: 'Resigned', inMainList: false },                     // gone
    { dept: 'Kitchen', onVacation: true, vacationStart: '2026-11-20' },                    // on leave today
    { dept: 'Kitchen', onVacation: true, vacationStart: '2026-12-20' },                    // leave planned later
    { dept: 'Office' },                                                                   // department not counted
  ];
  const doc = { keys: { gesStaffV4: { j: staff }, gesDeptCount: { j: { Office: false } } } };
  assert.deepEqual(S.manpowerNumbers(doc, '2026-11-28'), { total: 7, mainList: 4, onLeave: 1, leaving: 2, toConfirm: 0 });
  // from 2 December 2026 a vacation starts only when an Admin confirms it; until then the person counts
  assert.deepEqual(S.manpowerNumbers(doc, '2026-12-20'), { total: 7, mainList: 4, onLeave: 1, leaving: 2, toConfirm: 1 });
  staff[5].vacLeft = { start: '2026-12-20', by: 'Boss' };
  assert.deepEqual(S.manpowerNumbers(doc, '2026-12-20'), { total: 7, mainList: 3, onLeave: 2, leaving: 2, toConfirm: 0 });
  delete staff[5].vacLeft;
  doc.keys.gesSettings = { j: { countVac: true } };
  assert.equal(S.manpowerNumbers(doc, '2026-11-28').mainList, 5, 'the setting "count people on leave" is followed');
  assert.equal(S.manpowerNumbers({ keys: {} }, '2026-11-28'), null);
});

test('summary: blocks of a deleted or unknown camp are reported', () => {
  const doc = {
    BLOCKS_META: { A: {}, F: { camp: 'Alfarah Asab' }, G: { camp: 'Alfarah Asab' } },
    campData: { F: { rooms: { f1: { beds: [{ status: 'occupied' }, {}] } } }, G: { rooms: {} } },
  };
  assert.deepEqual(S.hiddenBlocks(doc, ['Global Village', 'AL FARAH']), [{ name: 'Alfarah Asab', blocks: 2, beds: 2, occupied: 1 }]);
  assert.deepEqual(S.hiddenBlocks(doc, ['Global Village', 'Alfarah Asab']), []);
});

test('summary: the last 7 days cross a month end', () => {
  assert.deepEqual(S.lastDays('2026-12-02', 7), ['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
});

test('summary: each block of a camp, in number order, adds up to the camp', () => {
  const doc = {
    BLOCKS_META: { B10: { name: 'B10' }, B2: { name: 'B2' }, F: { name: 'F', camp: AF }, E: {} },
    campData: {
      B10: { rooms: { x: { beds: [{ status: 'occupied' }, { status: 'reserved' }, { status: 'closed' }] } } },
      B2: { rooms: { y: { beds: [{ status: 'vacant' }, {}] } } },
      F: { rooms: { z: { beds: [{ status: 'occupied' }] } } },
    },
  };
  const list = S.blockNumbers(doc, GV);
  assert.deepEqual(list, [
    { id: 'B2', name: 'B2', beds: 2, occupied: 0, reserved: 0, vacant: 2 },
    { id: 'B10', name: 'B10', beds: 3, occupied: 1, reserved: 1, vacant: 0 },
    { id: 'E', name: 'E', beds: 0, occupied: 0, reserved: 0, vacant: 0 },
  ]);
  const camp = S.campNumbers(doc, GV, '2026-11-28');
  for (const k of ['beds', 'occupied', 'reserved', 'vacant']) assert.equal(list.reduce((n, b) => n + b[k], 0), camp[k], k);
  assert.deepEqual(S.blockNumbers(null, GV), []);
});

test('summary: check-in and check-out records per day, only this camp', () => {
  const doc = {
    BLOCKS_META: { A: {}, F: { camp: AF } },
    historyLog: [
      { action: 'Check In', block: 'A', date: '2026-11-28' }, { action: 'Check In', block: 'A', date: '2026-11-28' },
      { action: 'Check Out', block: 'A', date: '2026-11-27' }, { action: 'Transfer', block: 'A', date: '2026-11-27' },
      { action: 'Check In', block: 'F', date: '2026-11-28' }, { action: 'Check In', block: 'A', date: '2026-11-01' }, null,
    ],
  };
  assert.deepEqual(S.movementTrend(doc, GV, ['2026-11-27', '2026-11-28']),
    [{ day: '2026-11-27', checkIns: 0, checkOuts: 1 }, { day: '2026-11-28', checkIns: 2, checkOuts: 0 }]);
});

test('summary: dining totals by meal and hall add up; refused scans are not meals', () => {
  const r = S.diningNumbers([
    { day: '2026-11-28', meal: 'Breakfast', hall: 'Senior', status: 'allowed', n: 5 },
    { day: '2026-11-28', meal: 'Lunch', hall: 'Worker1', status: 'allowed', n: 7 },
    { day: '2026-11-28', meal: 'Lunch', hall: 'Senior', status: 'denied', n: 2 },
    { day: '2026-11-27', meal: 'Dinner', hall: 'Senior', status: 'allowed', n: 9 },
    { day: '2026-11-27', meal: 'Dinner', hall: 'Senior', status: 'denied', n: 4 },
  ], ['2026-11-26', '2026-11-27', '2026-11-28']);
  assert.deepEqual(r, {
    total: 12, denied: 2, byHall: { Senior: 5, Worker1: 7 }, byMeal: { Breakfast: 5, Lunch: 7, Dinner: 0 },
    trend: [{ day: '2026-11-26', meals: 0 }, { day: '2026-11-27', meals: 9 }, { day: '2026-11-28', meals: 12 }],
  });
});

test('summary: check in/out entries not confirmed yet, per camp', () => {
  const doc = {
    BLOCKS_META: { A: {}, F: { camp: AF } },
    historyLog: [
      { action: 'Check In', block: 'A', ts: '2026-12-02T05:00:00.000Z' }, { action: 'Check Out', block: 'A', ts: '2026-12-02T09:00:00.000Z' },
      { action: 'Check In', block: 'F', ts: '2026-12-02T09:30:00.000Z' }, { action: 'Check In', block: 'A', ts: '2026-11-30T09:00:00.000Z' },
    ],
    campData: { _entry: { [GV]: [{ at: '2026-12-02T08:00:00.000Z', by: 'Sup' }] } },
  };
  assert.deepEqual(S.entryNumbers(doc, GV), { unconfirmed: 1, oldest: '2026-12-02T09:00:00.000Z', lastAt: '2026-12-02T08:00:00.000Z', lastBy: 'Sup' });
  assert.deepEqual(S.entryNumbers(doc, AF), { unconfirmed: 1, oldest: '2026-12-02T09:30:00.000Z', lastAt: null, lastBy: null });
  assert.equal(S.entryNumbers(null, GV), null);
});

test('summary: Duty Board', () => {
  assert.deepEqual(S.dutyNumbers({ depts: [{ staff: [1, 2] }, { staff: [3] }, {}] }), { depts: 3, staff: 3 });
  assert.equal(S.dutyNumbers(null), null);
});
