'use strict';
/** Daily Costing price history: the warnings and the safe Delete. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const H = require('../../public/shared/costing-price-history.js');

const batch = (when, effDate, changes) => ({ when, month: effDate.slice(0, 7), effDate, changes });
const ch = (id, oldP, newP, impact = 0) => ({ id, ref: id, desc: id, old: oldP, new: newP, qty: 0, impact });

describe('price history: helpers', () => {
  it('reads the date key and the first day', () => {
    assert.equal(H.keyOf({ month: '2026-10', effDate: '2026-10-15' }), '2026-10-15');
    assert.equal(H.keyOf({ month: '2026-10' }), '2026-10');
    assert.equal(H.fromDay({ month: '2026-10', effDate: '2026-10-15' }), 15);
    assert.equal(H.fromDay({ month: '2026-10' }), 1);
  });

  it('flags a change of 30% or more, or an impact of 1,000 or more', () => {
    assert.equal(H.isBig(ch('a', 10, 12.9)), false); // +29%
    assert.equal(H.isBig(ch('a', 10, 13)), true); // +30%
    assert.equal(H.isBig(ch('a', 10, 6)), true); // -40%
    assert.equal(H.isBig(ch('a', 10, 11, 6230)), true); // small % but a big impact
    assert.equal(H.isBig(ch('a', 10, 11, 10), -1500), true); // big impact now
    assert.equal(H.isBig(ch('a', 0, 5)), false); // a first price is not a % change
  });
});

describe('price history: delete', () => {
  const prices = { a: { '2026-10-01': 12 }, b: { '2026-10-01': 7 }, c: { '2026-10-01': 99 } };
  const at = (id, key) => (prices[id] || {})[key];
  const list = [
    batch('2026-10-10T10:00:00Z', '2026-10-01', [ch('a', 11, 12)]), // newer, same date, changed a again
    batch('2026-10-09T10:00:00Z', '2026-10-01', [ch('a', 10, 11), ch('b', 5, 7), ch('c', 4, 6)]),
    batch('2026-10-11T10:00:00Z', '2026-10-15', [ch('b', 7, 8)]), // newer but another date: no conflict
  ];

  it('finds the items a newer approval changed on the same date', () => {
    assert.deepEqual(H.conflictIds(list, 1), { a: 1 });
    assert.deepEqual(H.conflictIds(list, 0), {});
    assert.deepEqual(H.conflictIds(list, 9), {});
  });

  it('keeps the newer price, removes its own, puts back the old price otherwise', () => {
    const plan = H.deletePlan(list, 1, at).map(p => [p.c.id, p.act]);
    assert.deepEqual(plan, [['a', 'keep'], ['b', 'remove'], ['c', 'set']]);
  });
});
