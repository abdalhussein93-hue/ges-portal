'use strict';
/** Manpower pay is seen only by Admins and Operators (src/domain/apps/manpower.js). */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const manpower = require('../../src/domain/apps/manpower');
const P = require('../../src/domain/patch');

const STAFF = () => [
  { id: 1, empNo: '1001', name: 'Test Cook', salary: '2000 + 500', dept: 'Kitchen' },
  { id: 2, empNo: '1002', name: 'Test Waiter', dept: 'Service' },
];
const doc = () => ({
  keys: {
    gesStaffV4: { j: STAFF() },
    gesSalary: { j: { month: '2026-11', by: { E1001: { basic: 2000 } } } },
    gesTimesheet: { j: { rowEdits: { s: { r1: { basic: 2100 } } } } },
    gesCampName: { s: 'Test Camp' },
  },
});
const hasPay = v => /salary|gesSalary|gesTimesheet|2000|2100/.test(JSON.stringify(v));

describe('Manpower pay', () => {
  it('Admins and Operators get everything', () => {
    for (const role of ['admin', 'operator']) {
      const d = doc();
      assert.equal(manpower.filterDoc(d, role), d);
      const ops = [{ o: 's', p: ['keys', 'gesSalary'], v: { j: {} } }];
      assert.equal(manpower.filterOps(ops, role), ops);
    }
  });

  it('a Viewer gets the staff without pay, and no salary or timesheet lists', () => {
    const d = doc();
    const v = manpower.filterDoc(d, 'viewer');
    assert.ok(!hasPay(v), JSON.stringify(v));
    assert.deepEqual(v.keys.gesStaffV4.j.map(s => s.name), ['Test Cook', 'Test Waiter']);
    assert.equal(v.keys.gesCampName.s, 'Test Camp');
    assert.equal(d.keys.gesStaffV4.j[0].salary, '2000 + 500', 'the stored data is not changed');
  });

  it('a staff list stored as text is cleaned too', () => {
    const d = { keys: { gesStaffV4: { s: JSON.stringify(STAFF()) } } };
    const v = manpower.filterDoc(d, 'viewer');
    assert.equal(JSON.parse(v.keys.gesStaffV4.s).length, 2);
    assert.ok(!hasPay(v));
    assert.equal(manpower.filterDoc({ keys: { gesStaffV4: { s: 'not json' } } }, 'viewer').keys.gesStaffV4.s, '[]');
  });

  it('a Viewer never gets pay in a change, however the change is written', () => {
    const before = doc();
    const after = P.clone(before);
    after.keys.gesStaffV4.j[1].salary = '1800 + 300';                     // a field set
    after.keys.gesStaffV4.j[0].salary = '2500 + 500';                     // a field changed
    after.keys.gesStaffV4.j.push({ id: 3, name: 'Test New', salary: '1900' }); // a record added
    after.keys.gesSalary.j.month = '2026-12';
    after.keys.gesTimesheet.j.rowEdits.s.r1.basic = 2200;
    const ops = P.diff(before, after);
    assert.ok(hasPay(ops));
    const seen = manpower.filterOps(ops, 'viewer');
    assert.ok(!hasPay(seen), JSON.stringify(seen));
    assert.ok(seen.some(op => op.o === 'ai' && op.v.name === 'Test New'), 'the new person still arrives');

    const whole = [
      { o: 's', p: ['keys'], v: doc().keys },
      { o: 's', p: ['keys', 'gesStaffV4'], v: { j: STAFF() } },
      { o: 's', p: ['keys', 'gesStaffV4'], v: { s: JSON.stringify(STAFF()) } },
      { o: 's', p: ['keys', 'gesStaffV4', 'j'], v: STAFF() },
      { o: 's', p: ['keys', 'gesStaffV4', 's'], v: JSON.stringify(STAFF()) },
      { o: 's', p: ['keys', 'gesStaffV4', 'j', { id: 1 }], v: STAFF()[0] },
      { o: 's', p: ['keys', 'gesStaffV4', 'j', 0], v: STAFF()[0] },
      { o: 's', p: ['keys', 'gesStaffV4', 'j', 0, 'salary'], v: '1' },
    ];
    const out = manpower.filterOps(whole, 'viewer');
    assert.ok(!hasPay(out), JSON.stringify(out));
    assert.equal(out.length, whole.length - 1, 'only the salary field itself is dropped');
  });
});
