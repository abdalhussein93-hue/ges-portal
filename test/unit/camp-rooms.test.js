'use strict';
/** Camp Management "Add many rooms": numbering, groups, and never touching existing rooms. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../public/shared/camp-rooms.js');

const g = (from, to, beds, category = 'Worker', extra = {}) => Object.assign({ from: String(from), to: String(to), beds: String(beds), category }, extra);

describe('camp: add many rooms', () => {
  it('block M, 150 rooms of 6 beds', () => {
    const p = R.plan('M-', [g(1, 150, 6)], []);
    assert.deepEqual(p.errors, []);
    assert.equal(p.rooms.length, 150);
    assert.equal(p.beds, 900);
    assert.equal(p.rooms[0].id, 'M-001');
    assert.equal(p.rooms[149].id, 'M-150');
    const r = p.rooms[0].room;
    assert.equal(r.number, 'M-001');
    assert.equal(r.capacity, 6);
    assert.equal(r.beds.length, 6);
    assert.equal(r.beds[0].status, 'vacant');
    assert.equal(r.category, 'Worker');
  });

  it('keeps typed numbers when they are already wide (101-150)', () => {
    const p = R.plan('M-', [g(101, 150, 4)], []);
    assert.equal(p.rooms[0].id, 'M-101');
    assert.equal(p.rooms.length, 50);
  });

  it('two groups with different beds', () => {
    const p = R.plan('M-', [g(1, 100, 6), g(101, 150, 4, 'Junior')], []);
    assert.equal(p.rooms.length, 150);
    assert.equal(p.beds, 100 * 6 + 50 * 4);
    assert.equal(p.rooms[100].room.category, 'Junior');
  });

  it('skips room numbers that already exist and never returns them', () => {
    const p = R.plan('m-', [g(1, 150, 6)], ['M-002', 'M-004', 'm-150']);
    assert.equal(p.rooms.length, 147);
    assert.deepEqual(p.rooms.slice(0, 3).map(x => x.id), ['M-001', 'M-003', 'M-005']);
    assert.deepEqual(p.skipped, ['M-002', 'M-004', 'M-150']);
    assert.equal(R.plan('M-', [g(1, 5, 6)], []).rooms[0].id, 'M-1'); // padded to the widest number only
  });

  it('size from L x W, and caravan units', () => {
    const p = R.plan('C-', [g(1, 4, 2, 'Junior', { L: '3.5', W: '5.9', unitType: 'Caravan', perUnit: '2' })], []);
    assert.equal(p.rooms[0].room.size, 20.65);
    assert.deepEqual(p.rooms.map(x => x.room.unit), ['Caravan 1', 'Caravan 1', 'Caravan 2', 'Caravan 2']);
  });

  it('refuses mistakes instead of guessing', () => {
    assert.ok(R.plan('', [g(1, 5, 6)], []).errors.length);
    assert.ok(R.plan('M-', [g(10, 5, 6)], []).errors.length);
    assert.ok(R.plan('M-', [g(1, 5, 99)], []).errors.length);
    assert.ok(R.plan('M-', [g(1, 10, 6), g(5, 20, 6)], []).errors.some(e => /also in another group/.test(e)));
    assert.ok(R.plan('M-', [g(1, 5000, 6)], []).errors.some(e => /At most/.test(e)));
    assert.equal(R.plan('M-', [g(1, 10, 6), g(5, 20, 6)], []).rooms.length, 0); // nothing is added while there is an error
  });
});
