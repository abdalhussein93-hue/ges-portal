'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { person, peopleOf } = require('../../src/domain/manpower-people');
const apps = require('../../src/domain/apps');

const TODAY = '2026-12-10';

test('manpower people: only what a roster needs leaves Manpower', () => {
  const p = person({
    id: 7, empNo: ' 2001 ', name: 'Test Cook', position: 'Cook', dept: 'Kitchen', phone: '050 000 0000',
    salary: 9999, visaExpiry: '2027-01-01', room: 'A-1', nationality: 'X', remarks: 'private', history: [{ x: 1 }],
  }, TODAY);
  assert.deepEqual(p, { id: 7, empNo: '2001', name: 'Test Cook', position: 'Cook', dept: 'Kitchen', phone: '050 000 0000', vacation: null, leaving: null });
});

test('manpower people: vacations carry their state; departures their last day', () => {
  const planned = person({ id: 1, name: 'A', onVacation: true, vacationStart: '2026-12-20', vacationEnd: '2027-01-10' }, TODAY);
  assert.deepEqual(planned.vacation, { start: '2026-12-20', end: '2027-01-10', state: 'planned' });
  const waiting = person({ id: 2, name: 'B', onVacation: true, vacationStart: '2026-12-08', vacationEnd: '2027-01-10', vacAsk: true }, TODAY);
  assert.equal(waiting.vacation.state, 'waiting', 'started, but nobody confirmed that they left');
  assert.equal(person({ id: 3, name: 'C', onVacation: false, vacationStart: '2026-12-08' }, TODAY).vacation, null);
  const resigned = person({ id: 4, name: 'D', movementType: 'Resigned', movementDate: '2026-12-01', lastWorkDay: '2026-12-31', inMainList: true }, TODAY);
  assert.deepEqual(resigned.leaving, { type: 'Resigned', lastDay: '2026-12-31', gone: false });
  const gone = person({ id: 5, name: 'E', movementType: 'Transferred', movementDate: '2026-11-01', inMainList: false }, TODAY);
  assert.deepEqual(gone.leaving, { type: 'Transferred', lastDay: '2026-11-01', gone: true });
  assert.equal(person({ id: 6, name: 'F', movementType: '' }, TODAY).leaving, null);
});

test('manpower people: sorted by name, nameless records skipped, optionally only some numbers', () => {
  const staff = [{ id: 1, empNo: '3', name: 'zed' }, { id: 2, empNo: '1', name: 'Amy' }, { id: 3, name: '' }, null, 'x', { id: 4, empNo: '2', name: 'bob' }];
  assert.deepEqual(peopleOf(staff, TODAY).map(p => p.name), ['Amy', 'bob', 'zed']);
  assert.deepEqual(peopleOf(staff, TODAY, new Set(['1', '3'])).map(p => p.name), ['Amy', 'zed']);
  assert.deepEqual(peopleOf(null, TODAY), []);
});

test('manpower app: the staff list is read whether stored as data or as text', () => {
  const mp = apps.get('manpower');
  assert.equal(mp.staffOf({ keys: { gesStaffV4: { j: [{ id: 1 }] } } }).length, 1);
  assert.equal(mp.staffOf({ keys: { gesStaffV4: { s: '[{"id":1},{"id":2}]' } } }).length, 2);
  assert.deepEqual(mp.staffOf({ keys: {} }), []);
});
