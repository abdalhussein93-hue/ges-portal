'use strict';
/** Daily Costing: only an Admin changes the Budget page's section (rates, counts, extras). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const apps = require('../../src/domain/apps');

const costing = apps.get('costing');
const doc = () => ({ items: [], groups: [], months: {}, budget: { months: { '2026-12': { cats: [], days: {}, extras: [] } } } });
const ops = [
  { o: 's', p: ['budget', 'months', '2026-12', 'days', '1'], v: { senior: 315 } },
  { o: 's', p: ['budget'], v: { months: {} } },
  { o: 'd', p: ['budget'] },
];

test('an Admin may change the budget', () => {
  for (const op of ops) assert.equal(costing.checkPermission('admin', op, { doc: doc(), ops: [op] }), null);
});

test('the Store Keeper, the Chef and a Viewer may not', () => {
  for (const role of ['operator', 'chef', 'viewer']) {
    for (const op of ops) {
      const why = costing.checkPermission(role, op, { doc: doc(), ops: [op] });
      assert.ok(typeof why === 'string' && why.length, `${role} ${JSON.stringify(op.p)}`);
    }
  }
  assert.match(costing.checkPermission('operator', ops[0], { doc: doc() }), /Store Keeper cannot change the budget/);
});

test('only an Admin sorts the cleaning items of Cost by Category', () => {
  const sort = [{ o: 's', p: ['cleanSplit'], v: { items: { i1: 'laundry' } } }, { o: 's', p: ['cleanSplit', 'items', 'i1'], v: 'house' }, { o: 'd', p: ['cleanSplit'] }];
  for (const op of sort) {
    assert.equal(costing.checkPermission('admin', op, { doc: doc(), ops: [op] }), null);
    for (const role of ['operator', 'chef', 'viewer']) {
      const why = costing.checkPermission(role, op, { doc: doc(), ops: [op] });
      assert.ok(typeof why === 'string' && why.length, `${role} ${JSON.stringify(op.p)}`);
    }
  }
  assert.match(costing.checkPermission('operator', sort[0], { doc: doc() }), /Store Keeper cannot sort the cleaning items/);
});
