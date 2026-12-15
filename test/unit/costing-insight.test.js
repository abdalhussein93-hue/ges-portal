'use strict';
/** Daily Costing: "Why the cost changed" and the cleaning split (invented items, prices and people). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../../public/shared/costing-insight');

const CLEAN = 'HOUSE KEEPING LAUNDRY AND KITCHEN CLEANING DISPOSABLE ITEMS';
/** The app's own priceFor: the last price on or before the day, else the first price, else the item's cost. */
function priceFor(it, key) {
  const p = it.prices || {}, keys = Object.keys(p).sort();
  if (!keys.length) return Number(it.cost) || 0;
  let v = null;
  for (const k of keys) if (k <= key) v = p[k];
  return Number(v == null ? p[keys[0]] : v) || 0;
}
function makeDb() {
  return {
    categories: ['VEG', 'MEAT', CLEAN],
    groups: [{ id: 'g1', name: 'Senior' }, { id: 'g2', name: 'Worker' }, { id: 'g3', name: 'Guests' }],
    items: [
      { id: 'tom', desc: 'TOMATO TEST', cat: 'VEG', cost: 2, prices: { '2031-01-01': 2, '2031-02-10': 3 } },
      { id: 'chk', desc: 'CHICKEN TEST', cat: 'MEAT', cost: 10 },
      { id: 'fish', desc: 'FISH TEST', cat: 'MEAT', cost: 20 },
      { id: 'cup', desc: 'PAPER CUP 7 OZ', cat: CLEAN, cost: 1 },
      { id: 'soft', desc: 'FABRIC SOFTENER 5L', cat: CLEAN, cost: 5 },
      { id: 'odd', desc: 'ZZ UNKNOWN THING', cat: CLEAN, cost: 4 },
    ],
    months: {
      '2031-02': {
        cons: {
          9: { tom: { g1: 10, g2: 10 }, chk: { g1: 5, g2: 15 }, cup: { g2: 50 } },
          10: { tom: { g1: 10, g2: 14 }, chk: { g1: 6, g2: 20 }, fish: { g1: 2 }, cup: { g2: 50 } },
        },
        manday: {},
      },
      '2031-01': { cons: { 31: { tom: { g1: 1 } } }, manday: { 31: { g1: 7 } } },
    },
    budget: { months: { '2031-02': {
      cats: [{ id: 'senior', name: 'Senior', kind: 'person', rate: 1 }, { id: 'labour', name: 'Labour', kind: 'person', rate: 1 },
        { id: 'parcel', name: 'Parcel', kind: 'unit', rate: 1 }, { id: 'house', name: 'Housekeeping', kind: 'auto', rate: 1, of: ['senior'] }],
      days: { 9: { senior: 40, labour: 60, parcel: 999 }, 10: { senior: 40, labour: 80 } },
    } } },
  };
}
const fmt = { money: n => n.toFixed(2), qty: n => String(Math.round(n * 1000) / 1000), name: id => id.toUpperCase(), label: { a: 'A', b: 'B' } };

test('the three parts add up to the change exactly, for the camp and for each group', () => {
  const db = makeDb();
  const r = I.compare(db, { mode: 'day', mk: '2031-02', d: 10, vs: 'prev' }, priceFor);
  const s = r.all;
  // day 9: tom 20×2 + chk 20×10 + cup 50×1 = 290; day 10: tom 24×3 + chk 26×10 + fish 2×20 + cup 50 = 422
  assert.equal(s.a, 290);
  assert.equal(s.b, 422);
  assert.ok(Math.abs(s.price + s.people + s.usage - s.diff) < 1e-9);
  assert.equal(s.na, 100); // the unit category (parcel) is not people
  assert.equal(s.nb, 120);
  assert.ok(Math.abs(s.people - 290 * 0.2) < 1e-9);
  assert.ok(Math.abs(s.price - 24) < 1e-9); // tomato 24 used × (3 − 2)
  for (const g of r.groups) assert.ok(Math.abs(g.price + g.people + g.usage - g.diff) < 1e-9, g.name);
  const senior = r.groups.find(g => g.id === 'g1'), worker = r.groups.find(g => g.id === 'g2'), guests = r.groups.find(g => g.id === 'g3');
  assert.equal(senior.known, true);
  assert.equal(worker.na, 60); // Worker = Labour on the Budget page
  assert.equal(worker.nb, 80);
  assert.equal(guests.known, false);
  const fish = s.rows.find(x => x.id === 'fish');
  assert.equal(fish.kind, 'new');
  assert.equal(fish.diff, 40);
});

test('the explanation names the reasons, biggest first, with the people and prices', () => {
  const r = I.compare(makeDb(), { mode: 'day', mk: '2031-02', d: 10, vs: 'prev' }, priceFor);
  const e = I.explain(r, fmt);
  assert.equal(e.tone, 'up');
  assert.match(e.head, /went up by 132\.00 \(\+45\.5%\): 422\.00 in B against 290\.00 in A/);
  assert.match(e.lines[0], /^Cost per person: 2\.90 → 3\.52/);
  assert.match(e.lines.join('\n'), /More people: 120 instead of 100 \(\+20\)\. That adds 58\.00/);
  assert.match(e.lines.join('\n'), /Prices: \+24\.00 for the same quantities, mainly TOM \(\+50\.0%\) \+24\.00/);
  assert.match(e.lines.join('\n'), /FISH \(not used before\) \+40\.00/);
  const usage = e.lines.findIndex(l => /used for each person/.test(l)), people = e.lines.findIndex(l => /More people/.test(l));
  const price = e.lines.findIndex(l => /^Prices/.test(l));
  assert.ok(people > 0 && people < usage && usage < price, 'biggest first: people 58, usage 50, prices 24');
});

test('without people on a day the people part stays in usage, and the page says so', () => {
  const db = makeDb();
  delete db.budget.months['2031-02'].days[9];
  const r = I.compare(db, { mode: 'day', mk: '2031-02', d: 10, vs: 'prev' }, priceFor);
  assert.equal(r.all.known, false);
  assert.equal(r.all.people, 0);
  assert.ok(Math.abs(r.all.price + r.all.usage - r.all.diff) < 1e-9);
  assert.deepEqual(r.checks.noPeople, ['2031-02-09']);
  assert.match(I.explain(r, fmt).lines.join('\n'), /cannot be separated/);
});

test('the Man-days are used when the Budget page has no counts', () => {
  assert.deepEqual(I.peopleOn(makeDb(), '2031-01', 31), { total: 7, byGroup: { g1: 7 }, from: 'mandays' });
});

test('months: the same days of the month before, across the year', () => {
  const db = makeDb();
  const p = I.periods(db, { mode: 'month', mk: '2031-02' });
  assert.equal(p.b.length, 10);
  assert.deepEqual(p.a[0], { mk: '2031-01', d: 1 });
  assert.equal(p.a.length, 10);
  assert.equal(I.periods(db, { mode: 'month', mk: '2031-02', same: false }).a.length, 31);
  assert.deepEqual(I.shift('2031-01', 1, -1), { mk: '2030-12', d: 31 });
  assert.deepEqual(I.shift('2031-03', 3, -7), { mk: '2031-02', d: 24 });
  const r = I.compare(db, { mode: 'month', mk: '2031-02' }, priceFor);
  assert.ok(Math.abs(r.all.price + r.all.people + r.all.usage - r.all.diff) < 1e-9);
});

test('nothing to compare is said plainly', () => {
  const r = I.compare(makeDb(), { mode: 'day', mk: '2031-02', d: 12, vs: 'prev' }, priceFor);
  assert.match(I.explain(r, fmt).head, /Nothing was used/);
  const r2 = I.compare(makeDb(), { mode: 'day', mk: '2031-02', d: 9, vs: 'prev' }, priceFor);
  assert.match(I.explain(r2, fmt).head, /Nothing was entered for A/);
});

test('unusual days: far from the month median, per person', () => {
  const db = makeDb();
  db.months['2031-02'].cons[11] = { tom: { g1: 10, g2: 10 }, chk: { g1: 5, g2: 15 }, cup: { g2: 50 } };
  db.months['2031-02'].cons[12] = { chk: { g1: 60, g2: 60 } };
  Object.assign(db.budget.months['2031-02'].days, { 11: { senior: 40, labour: 60 }, 12: { senior: 40, labour: 60 } });
  const u = I.unusualDays(db, '2031-02', priceFor);
  assert.equal(u[0].d, 12);
  assert.equal(u[0].by, 'person');
  assert.ok(u[0].vs > 100);
});

test('cleaning items: saved choice, else a guess from the name, else not sorted', () => {
  const db = makeDb();
  const it = id => db.items.find(x => x.id === id);
  assert.equal(I.isCleaningCat(CLEAN), true);
  assert.equal(I.isCleaningCat('DRY ITEMS'), false);
  assert.deepEqual(I.placeOf(db, it('cup')), { id: 'dispos', how: 'guess' });
  assert.deepEqual(I.placeOf(db, it('soft')), { id: 'laundry', how: 'guess' });
  assert.deepEqual(I.placeOf(db, it('odd')), { id: null, how: 'none' });
  assert.equal(I.placeOf(db, it('tom')), null);
  db.cleanSplit = { items: { cup: 'house', odd: 'kitchen', soft: 'nonsense' } };
  assert.deepEqual(I.placeOf(db, it('cup')), { id: 'house', how: 'saved' });
  assert.equal(I.catKey(db, it('odd')), 'Kitchen Cleaning');
  assert.equal(I.catKey(db, it('soft')), 'Laundry'); // an unknown saved value is ignored
  assert.equal(I.catKey(db, it('tom')), 'VEG');
  assert.deepEqual(I.catList(db, {}).map(c => c.key), ['VEG', 'MEAT', 'Housekeeping', 'Laundry', 'Kitchen Cleaning', 'Disposable']);
  assert.equal(I.catList(db, { [I.UNSORTED]: 1 }).pop().key, I.UNSORTED);
  const c = I.cleaningItems(db);
  assert.deepEqual([c.saved, c.guess, c.none], [2, 1, 0]);
  // a cleaning item's cost counts in its part
  const r = I.compare(db, { mode: 'day', mk: '2031-02', d: 10, vs: 'prev' }, priceFor);
  assert.ok(r.cats.some(x => x.cat === 'Housekeeping' && x.b === 50));
});

test('guesses for typical names', () => {
  const cases = { 'DISHWASHING LIQUID 5L': 'kitchen', 'OVEN CLEANER': 'kitchen', 'FLOOR CLEANER 5 L': 'house', 'TOILET ROLL': 'house',
    'ALUMINIUM FOIL 45CM': 'dispos', 'PLASTIC SPOON': 'dispos', 'LAUNDRY DETERGENT POWDER': 'laundry', 'GARBAGE BAG BLACK': 'dispos' };
  for (const [name, part] of Object.entries(cases)) assert.equal(I.suggest(name), part, name);
});
