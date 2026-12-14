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
  assert.equal(Parcel.explain(r.rows[0]), 'Worker: 4 parcels ordered, 0 in the camp.');
});

test('parcel: names of Dining Halls: the same name, a linked name, never compared, unknown, none, GES', () => {
  const camp = { n: { 'ALPHA CO': { Worker: 20 } }, none: 0 };
  const links = { 'ALPHA LLC': { name: 'Alpha LLC', to: 'ALPHA CO', toName: 'ALPHA CO' }, VISITORS: { name: 'Visitors', to: '', toName: '' } };
  const dining = [{ company: 'ALPHA CO', n: 1 }, { company: 'Alpha llc', n: 2 }, { company: 'Visitors', n: 4 }, { company: 'Gamma', n: 8 }, { company: ' gamma ', n: 1 }, { company: '', n: 16 }, { company: 'ges', n: 32 }];
  const r = Parcel.compare({ camp, orders: {}, dining, links });
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].dining, 3);
  assert.deepEqual(r.other, { noCompany: 16, own: 32, ignored: 4, unlinked: [{ name: 'Gamma', n: 9 }], campNone: 0, halls: [{ hall: '', n: 3 }] });
});

test('parcel: when the people of the camp are not known nothing is called wrong', () => {
  const r = Parcel.compare({ camp: null, orders: { A: { name: 'A', n: { Worker: 4 } } }, dining: [{ company: 'B', n: 2 }], links: {} });
  assert.equal(r.campKnown, false);
  assert.deepEqual(r.rows.map(x => [x.key, x.left, x.parcelTotal, x.dining]), [['A', null, 4, 0], ['B', null, 0, 2]]);
  assert.equal(r.totals.left, null);
  assert.equal(r.totals.below, 0);
});

const HALLS = [{ id: 'Senior', label: 'Senior Mess' }, { id: 'Junior', label: 'Junior Mess' }, { id: 'Worker1', label: 'Worker 1' }, { id: 'Worker2', label: 'Worker 2' }];
const CATS = ['Super Senior', 'Senior', 'Junior', 'Worker', 'Special'];

test('parcel: the food categories of a hall: by its name, or chosen by an Admin', () => {
  assert.deepEqual(Parcel.hallCategories(HALLS, CATS, {}), { Senior: ['Senior', 'Super Senior'], Junior: ['Junior'], Worker1: ['Worker'], Worker2: ['Worker'] }, 'Super Senior eats with Senior');
  assert.deepEqual(Parcel.hallCategories(HALLS.concat({ id: 'H9', label: 'Super Senior Mess' }), CATS, {}).Senior, ['Senior'], 'unless it has a hall of its own');
  assert.deepEqual(Parcel.hallCategories([{ id: 'x', label: 'Labour 3' }, { id: 'Junior', label: 'Blue hall' }, { id: 'y', label: 'Garden' }], CATS, {}), { x: ['Worker'], Junior: ['Junior'], y: [] });
  assert.deepEqual(Parcel.hallCategories(HALLS, CATS, { Senior: ['Senior', 'Special'], Worker2: [] }), { Senior: ['Senior', 'Special'], Junior: ['Junior'], Worker1: ['Worker'], Worker2: [] });
  assert.deepEqual(Parcel.hallCategories(HALLS, [Parcel.NOT_SET], undefined), { Senior: [], Junior: [], Worker1: [], Worker2: [] });
});

test('parcel: categories that share a hall, also through another category, are one group', () => {
  const list = Parcel.groupCategories({ a: ['Senior', 'Junior'], b: ['Worker'], c: ['Super Senior', 'Junior'], d: [] }, CATS).list;
  assert.deepEqual(list, [{ cats: ['Super Senior', 'Senior', 'Junior'], hall: true }, { cats: ['Worker'], hall: true }, { cats: ['Special'], hall: false }]);
});

const halls = Parcel.hallCategories(HALLS, CATS, {});
const one = (camp, parcel, dining) => Parcel.compare({ camp: { n: { A: camp }, none: 0 }, orders: { A: { name: 'A', n: parcel } }, dining: dining.map(([hall, n]) => ({ company: 'A', hall, n })), links: {}, halls, categories: CATS });
const parts = r => r.rows[0].parts.map(p => [Parcel.partName(p), p.camp, p.parcel, p.dining, p.left]);

test('parcel: a company is compared by food category, and a category below zero is found when the total is fine', () => {
  const r = one({ Senior: 5, Junior: 10, Worker: 35 }, { Senior: 2, Junior: 3, Worker: 15 }, [['Senior', 4], ['Junior', 5], ['Worker1', 10], ['Worker2', 8]]);
  assert.deepEqual(parts(r), [['Senior', 5, 2, 4, -1], ['Junior', 10, 3, 5, 2], ['Worker', 35, 15, 18, 2]]);
  assert.deepEqual([r.rows[0].left, r.rows[0].below, r.totals.below], [3, true, 1]);
  assert.equal(Parcel.explain(r.rows[0]), 'Senior: 1 took a parcel and also came in, or Camp Management is not up to date.');
});

test('parcel: two categories in the same hall keep their own camp and parcels, and share who came in', () => {
  const r = one({ 'Super Senior': 2, Senior: 4 }, { 'Super Senior': 1, Senior: 1 }, [['Senior', 5]]), p = r.rows[0].parts[0];
  assert.deepEqual(parts(r), [['Super Senior + Senior', 6, 2, 5, -1]]);
  assert.deepEqual(p.lines, [{ cat: 'Super Senior', camp: 2, parcel: 1 }, { cat: 'Senior', camp: 4, parcel: 1 }]);
  assert.deepEqual(parts(one({ Senior: 4 }, {}, [['Senior', 1]])), [['Senior', 4, 0, 1, 3]], 'a company without Super Senior is only Senior');
});

test('parcel: people in a hall that nobody of the company should use, a category without a hall, a hall without a category', () => {
  const wrong = one({ Worker: 9 }, {}, [['Junior', 2], ['Worker1', 3]]);
  assert.deepEqual(parts(wrong), [['Junior', 0, 0, 2, -2], ['Worker', 9, 0, 3, 6]]);
  assert.equal(Parcel.explain(wrong.rows[0]), 'Junior: 2 came in, 0 in the camp.');
  const special = one({ Special: 5 }, { Special: 2 }, []);
  assert.deepEqual(parts(special), [['Special', 5, 2, 0, null]], 'nobody knows who came in, so nothing is claimed');
  assert.equal(special.rows[0].below, false);
  assert.equal(one({ Special: 5 }, { Special: 6 }, []).rows[0].parts[0].left, -1, 'more parcels than people is wrong in any case');
  const other = one({ Worker: 5 }, {}, [['Garden', 2]]);
  assert.deepEqual([other.rows[0].dining, other.rows[0].elsewhere, other.rows[0].left, other.other.halls], [2, 2, 3, [{ hall: 'Garden', n: 2 }]], 'they count for the company');
});

test('parcel: the categories always add up to the company', () => {
  let seed = 7;
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let k = 0; k < 300; k++) {
    const some = () => Object.fromEntries(CATS.filter(() => random(2)).map(c => [c, 1 + random(9)]));
    const r = one(some(), some(), ['Senior', 'Junior', 'Worker1', 'Garden'].map(h => [h, random(6)]).filter(x => x[1])).rows[0], add = f => r.parts.reduce((n, p) => n + p[f], 0);
    assert.deepEqual([add('camp'), add('parcel'), add('dining') + r.elsewhere], [r.campTotal, r.parcelTotal, r.dining]);
    assert.equal(r.left, r.campTotal - r.parcelTotal - r.dining);
    assert.equal(r.below, Parcel.problems(r).length > 0);
  }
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
  const meal = (day, id, a, dining) => ({ day, meal: id, rows: Parcel.compare({ camp, orders: { A: { name: 'A', n: a } }, dining, links: {}, halls, categories: CATS }).rows });
  const m = Parcel.month([
    meal('2026-03-01', 'Lunch', { Senior: 2, Worker: 1 }, [{ company: 'A', hall: 'Senior', n: 3 }, { company: 'A', hall: 'Worker1', n: 4 }, { company: 'B', hall: 'Worker1', n: 4 }]),
    meal('2026-03-01', 'Dinner', { Worker: 4 }, [{ company: 'A', hall: 'Senior', n: 5 }, { company: 'A', hall: 'Worker2', n: 2 }]),
    meal('2026-03-02', 'Lunch', { Worker: 5 }, []),
  ], CATS);
  assert.deepEqual(m.companies.map(c => c.name), ['A', 'B'], 'a company with nothing is not listed');
  assert.deepEqual(m.companies[0], { key: 'A', name: 'A', meals: { Lunch: 8, Dinner: 4 }, days: { '2026-03-01': 7, '2026-03-02': 5 }, parcel: 12, dining: 14, below: 1, elsewhere: 0, parts: [
    { cats: ['Super Senior', 'Senior'], hall: true, dining: 8, below: 0, lines: [{ cat: 'Senior', meals: { Lunch: 2, Dinner: 0 }, parcel: 2 }] },
    { cats: ['Worker'], hall: true, dining: 6, below: 1, lines: [{ cat: 'Worker', meals: { Lunch: 6, Dinner: 4 }, parcel: 10 }] },
  ] });
  assert.deepEqual(m.below.map(x => [x.day, x.meal, x.row.name, x.row.left]), [['2026-03-01', 'Lunch', 'B', -1], ['2026-03-01', 'Dinner', 'A', -1]]);
  assert.deepEqual(m.totals, { parcel: 12, dining: 18, below: 2 });
});
