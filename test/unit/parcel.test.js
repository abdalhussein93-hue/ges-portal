'use strict';
/** The rules of Parcel Orders (invented companies and numbers). */
const test = require('node:test');
const assert = require('node:assert/strict');
const Parcel = require('../../src/domain/parcel');

const bed = (company, food, status = 'occupied') => ({ status, company, food, name: 'X' });
const DOC = {
  foodCategories: ['Senior', 'Junior', 'Worker'],
  campData: {
    A: { rooms: { 'A-1': { beds: [bed('ALPHA CO', 'Senior'), bed('Alpha  co', 'Senior'), bed('ALPHA CO', 'Worker'), bed('ALPHA CO', 'Worker', 'reserved'), bed('', '', 'vacant'), null] } } },
    B: { rooms: { 'B-1': { beds: [bed('BETA CO', ''), bed('BETA CO', 'VIP'), bed('', 'Worker'), bed('GES', 'Senior'), bed('ges', 'Worker')] } } },
    C: { rooms: { 'C-1': { beds: [bed('OTHER CAMP', 'Worker')] } } },
    _profit: { rooms: { x: { beds: [bed('NOT A BLOCK', 'Worker')] } } },
  },
};
const people = () => Parcel.countPeople(DOC, bk => bk !== 'C');
const find = (r, k) => r.rows.find(x => x.key === k);

test('parcel: people are counted like the Food Categories page', () => {
  const c = people();
  assert.deepEqual(c.n, { 'ALPHA CO': { Senior: 2, Worker: 1 }, 'BETA CO': { '(not set)': 1, VIP: 1 } }, 'occupied only, GES left out, one company however it is typed');
  assert.equal(c.none, 1, 'a person without a company is counted on their own line');
  assert.deepEqual(c.categories, ['Senior', 'Junior', 'Worker', 'VIP', '(not set)']);
  assert.deepEqual(Parcel.countPeople(null, () => true), { n: {}, none: 0, categories: [] });
});

test('parcel: left = camp - parcels - dining; below zero needs attention', () => {
  const camp = { n: { 'ALPHA CO': { Senior: 10, Worker: 20 }, 'BETA CO': { Worker: 5 } }, none: 2 };
  const orders = { 'ALPHA CO': { name: 'ALPHA CO', n: { Senior: 3, Worker: 7 } }, 'BETA CO': { name: 'BETA CO', n: { Worker: 3 } } };
  const r = Parcel.compare({ camp, orders, dining: [{ company: 'alpha co', n: 15 }, { company: 'BETA CO', n: 4 }], links: {} });
  assert.equal(find(r, 'ALPHA CO').left, 30 - 10 - 15);
  assert.equal(find(r, 'BETA CO').left, 5 - 3 - 4);
  assert.deepEqual(r.totals, { camp: 35, parcel: 13, dining: 19, left: 3, below: 1, entered: 2 });
  assert.equal(Parcel.explain(find(r, 'ALPHA CO')), '');
  assert.match(Parcel.explain(find(r, 'BETA CO')), /^2 took a parcel and also came in/);
});

test('parcel: exactly zero is fine', () => {
  const r = Parcel.compare({ camp: { n: { A: { Worker: 5 } }, none: 0 }, orders: { A: { name: 'A', n: { Worker: 2 } } }, dining: [{ company: 'A', n: 3 }], links: {} });
  assert.equal(r.rows[0].left, 0);
  assert.equal(r.totals.below, 0);
});

test('parcel: an order larger than the company, in total or in one category', () => {
  assert.deepEqual(Parcel.overOrder({ Senior: 3, Worker: 2 }, { Senior: 1, Worker: 5 }), [{ cat: 'Senior', order: 3, camp: 1 }]);
  assert.deepEqual(Parcel.overOrder({ Worker: 9 }, { Senior: 1, Worker: 5 }), [{ cat: '', order: 9, camp: 6 }, { cat: 'Worker', order: 9, camp: 5 }]);
  assert.deepEqual(Parcel.overOrder({ Worker: 5 }, { Worker: 5 }), []);
  assert.deepEqual(Parcel.overOrder({ toString: 1 }, {})[1], { cat: 'toString', order: 1, camp: 0 });
});

test('parcel: an order for a company that left the camp is below zero', () => {
  const r = Parcel.compare({ camp: { n: {}, none: 0 }, orders: { GONE: { name: 'GONE', n: { Worker: 4 } } }, dining: [], links: {} });
  assert.equal(r.rows[0].left, -4);
  assert.equal(Parcel.explain(r.rows[0]), 'The order is larger than the company.');
});

test('parcel: names of Dining Halls: the same name, a linked name, never compared, unknown, none, GES', () => {
  const camp = { n: { 'ALPHA CO': { Worker: 20 } }, none: 0 };
  const links = { 'ALPHA LLC': { name: 'Alpha LLC', to: 'ALPHA CO', toName: 'ALPHA CO' }, VISITORS: { name: 'Visitors', to: '', toName: '' } };
  const dining = [{ company: 'ALPHA CO', n: 1 }, { company: 'Alpha llc', n: 2 }, { company: 'Visitors', n: 4 }, { company: 'Gamma', n: 8 }, { company: ' gamma ', n: 1 }, { company: '', n: 16 }, { company: 'ges', n: 32 }];
  const r = Parcel.compare({ camp, orders: {}, dining, links });
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].dining, 3);
  assert.deepEqual(r.other, { noCompany: 16, own: 32, ignored: 4, unlinked: [{ name: 'Gamma', n: 9 }], campNone: 0 });
});

test('parcel: when the people of the camp are not known nothing is called wrong', () => {
  const r = Parcel.compare({ camp: null, orders: { A: { name: 'A', n: { Worker: 4 } } }, dining: [{ company: 'B', n: 2 }], links: {} });
  assert.equal(r.campKnown, false);
  assert.deepEqual(r.rows.map(x => [x.key, x.left, x.parcelTotal, x.dining]), [['A', null, 4, 0], ['B', null, 0, 2]]);
  assert.equal(r.totals.left, null);
  assert.equal(r.totals.below, 0);
});

test('parcel: only whole numbers in known categories are saved', () => {
  const cats = ['Senior', 'Worker'];
  assert.deepEqual(Parcel.cleanParcels({ Senior: 0, Worker: 5 }, cats), { n: { Worker: 5 } });
  for (const bad of [{ Worker: -1 }, { Worker: 1.5 }, { Worker: '5' }, { Worker: 5001 }, { Worker: NaN }, { Nobody: 1 }, null, [1]]) assert.ok(Parcel.cleanParcels(bad, cats).problem, JSON.stringify(bad));
});

test('parcel: who may change which day', () => {
  const p = (role, day) => Parcel.dayProblem(role, day, '2026-03-10');
  assert.equal(p('operator', '2026-03-10'), null);
  assert.equal(p('operator', '2026-04-10'), null);
  assert.match(p('operator', '2026-03-09'), /Only an Admin/);
  assert.equal(p('admin', '2026-03-09'), null);
  assert.match(p('admin', '2026-04-11'), /31 days ahead/);
  assert.match(p('viewer', '2026-03-10'), /only look/);
  assert.match(p('admin', '2026-02-30'), /valid day/);
});

test('parcel: meals are coming, served now or over', () => {
  const lunch = { from: '11:00', to: '15:00' }, p = (day, min) => Parcel.phase(lunch, day, '2026-03-10', min);
  assert.deepEqual([p('2026-03-10', 659), p('2026-03-10', 660), p('2026-03-10', 900), p('2026-03-10', 901)], ['coming', 'now', 'now', 'over']);
  assert.deepEqual([p('2026-03-09', 0), p('2026-03-11', 1400)], ['over', 'coming']);
});

test('parcel: months and days', () => {
  assert.equal(Parcel.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(Parcel.addMonths('2026-12', 1), '2027-01');
  assert.equal(Parcel.lastDayOf('2028-02'), '2028-02-29');
  assert.equal(Parcel.isMonth('2026-13'), false);
});

test('parcel: the month adds up every meal', () => {
  const camp = { n: { A: { Senior: 5, Worker: 5 }, B: { Worker: 3 }, QUIET: { Worker: 9 } }, none: 0 };
  const meal = (day, id, a, dining) => ({ day, meal: id, rows: Parcel.compare({ camp, orders: { A: { name: 'A', n: a } }, dining, links: {} }).rows });
  const m = Parcel.month([
    meal('2026-03-01', 'Lunch', { Senior: 2, Worker: 1 }, [{ company: 'A', n: 7 }, { company: 'B', n: 4 }]),
    meal('2026-03-01', 'Dinner', { Worker: 4 }, [{ company: 'A', n: 7 }]),
    meal('2026-03-02', 'Lunch', { Worker: 5 }, []),
  ]);
  assert.deepEqual(m.companies.map(c => c.name), ['A', 'B'], 'a company with nothing is not listed');
  assert.deepEqual(m.companies[0], { key: 'A', name: 'A', meals: { Lunch: 8, Dinner: 4 }, cats: { Senior: 2, Worker: 10 }, days: { '2026-03-01': 7, '2026-03-02': 5 }, parcel: 12, dining: 14, below: 1 });
  assert.deepEqual(m.below.map(x => [x.day, x.meal, x.row.name, x.row.left]), [['2026-03-01', 'Lunch', 'B', -1], ['2026-03-01', 'Dinner', 'A', -1]]);
  assert.deepEqual(m.totals, { parcel: 12, dining: 18, below: 2 });
});
