'use strict';
/** Units, prices, recipes and the cost of a week: the rules of Menu Costing. */
const test = require('node:test');
const assert = require('node:assert/strict');
const Cost = require('../../src/domain/menu-cost');

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg || ''} ${a} is not ${b}`);
const DAY = '2026-12-14', START = '2026-12-12';

test('reads what a pack holds', () => {
  const size = t => { const p = Cost.parsePack(t); return p && [p.unit, p.size]; };
  assert.deepEqual(size('BAG × 15 KG'), ['kg', 15]);
  assert.deepEqual(size('KG'), ['kg', 1]);
  assert.deepEqual(size('CTN × 20 PKT × 400 GMS'), ['kg', 8]);
  assert.deepEqual(size('PCS × 1,000 GM'), ['kg', 1]);
  assert.deepEqual(size('TRY × 30 × NOS'), ['pc', 30]);
  assert.deepEqual(size('24X355ML'), ['ltr', 8.52]);
  assert.deepEqual(size('CTN × 2 PCS × 5 KG'), ['kg', 10], 'weight wins over pieces');
  assert.equal(size('PKT'), null, 'a pack that does not say it is never guessed');
  assert.equal(size(''), null);
  assert.equal(size(undefined), null);
});

test('units are written one way', () => {
  assert.equal(Cost.unitName('KG'), 'kg');
  assert.equal(Cost.unitName('L'), 'ltr');
  assert.equal(Cost.unitName('pcs'), 'pc');
  assert.equal(Cost.unitName('CAN'), 'can');
  const tomato = { unit: 'kg', units: [{ name: 'can', size: 0.8 }] };
  assert.equal(Cost.unitSize(tomato, 'can'), 0.8);
  assert.equal(Cost.unitSize(tomato, 'g'), 0.001);
  assert.equal(Cost.unitSize(tomato, 'ltr'), 0, 'a unit it does not have');
});

test('a price is the one of that day, as in Daily Costing', () => {
  const item = { cost: 9, prices: { '2026-12': 4, '2026-12-10': 5, '2027-01': 6 } };
  assert.equal(Cost.itemPrice(item, '2026-12-09'), 4);
  assert.equal(Cost.itemPrice(item, '2026-12-10'), 5);
  assert.equal(Cost.itemPrice(item, '2027-02-01'), 6);
  assert.equal(Cost.itemPrice(item, '2026-01-01'), 4, 'before the first price: the first one');
  assert.equal(Cost.itemPrice({ cost: 9 }, DAY), 9);
});

test('a linked price wins; a lost item falls back to the typed price and says so', () => {
  const items = new Map([['a', { id: 'a', cost: 30 }], ['free', { id: 'free', cost: 0 }]]);
  assert.deepEqual(Cost.materialPrice({ own: 5, link: { item: 'a', size: 15 } }, items, DAY), { price: 2, from: 'daily' });
  assert.deepEqual(Cost.materialPrice({ own: 5, link: { item: 'gone', size: 15 } }, items, DAY), { price: 5, from: 'own', lost: true });
  assert.deepEqual(Cost.materialPrice({ link: { item: 'free', size: 1 } }, items, DAY), { price: 0, from: 'none', lost: true });
  assert.deepEqual(Cost.materialPrice({ own: 5 }, items, DAY), { price: 5, from: 'own' });
});

const MATERIALS = {
  m1: { name: 'Rice', unit: 'kg', units: [], link: { item: 'rice', size: 35 } },
  m2: { name: 'Tomato paste', unit: 'kg', units: [{ name: 'can', size: 0.8 }], own: 5 },
  m3: { name: 'Saffron', unit: 'kg', units: [] },
};
const ITEMS = [{ id: 'rice', desc: 'RICE', pack: 'BAG × 35 KG', cost: 70, prices: { '2026-12': 70, '2026-12-15': 105 } }];
const line = (id, m, q, u) => ({ id, m, q, u });
const recipe = (name, yieldFor, lines, more) => Object.assign({ name, yield: yieldFor, lines, ver: 1 }, more);
const DOC = {
  materials: MATERIALS,
  recipes: {
    r1: recipe('WHITE RICE', 100, [line('a', 'm1', 10, 'kg')]),
    r2: recipe('RASAM', 10, [line('a', 'm2', 2, 'can')]),
    r3: recipe('BIRYANI', 100, [line('a', 'm1', 10, 'kg'), line('b', 'm3', 1, 'g')]),
    r4: recipe('NOT APPROVED', 10, null, { draft: { name: 'NOT APPROVED', yield: 10, lines: [line('a', 'm1', 1, 'kg')], status: 'draft' } }),
    r5: recipe('MANSAF', 100, []),
  },
  dishes: { d3: { r: ['r1', 'r2'] }, d6: { r: [] } },
  people: { c2: { '2026-12-14': { n: 40 } } },
};
const DISHES = {
  d1: { name: 'WHITE RICE' }, d2: { name: 'BIRYANI' }, d3: { name: 'RICE & RASAM' }, d4: { name: 'NOT APPROVED' }, d5: { name: 'RISE, WHITE' },
  d6: { name: 'TEA' }, d7: { name: 'WHITE-RICE', into: 'd5' }, d8: { name: 'MANSAF' },
};
const calc = () => Cost.calculator(DOC, { dishes: DISHES, items: ITEMS });

test('a recipe per person, with the price of the day', () => {
  near(calc().recipe(DOC.recipes.r1, DAY).cost, 0.2);
  near(calc().recipe(DOC.recipes.r1, '2026-12-15').cost, 0.3);
  near(calc().recipe(DOC.recipes.r2, DAY).cost, 0.8, '2 cans of 0.8 kg at 5 for 10 people');
  assert.deepEqual(calc().recipe(DOC.recipes.r2, DAY).own, ['Tomato paste']);
  assert.deepEqual(calc().recipe(DOC.recipes.r3, DAY).missing, ['Saffron']);
});

test('dishes find their recipes by link, by name, or by a name joined with them', () => {
  const c = calc();
  assert.deepEqual(c.find('d1'), { recipes: ['r1'], how: 'name' });
  assert.deepEqual(c.find('d3'), { recipes: ['r1', 'r2'], how: 'link' });
  near(c.dish('d3', DAY).cost, 1);
  assert.deepEqual(c.find('d7'), { recipes: ['r1'], how: 'name' }, 'WHITE-RICE was joined into another spelling');
  assert.equal(c.dish('d4', DAY).how, 'none', 'a draft is never used');
  assert.equal(c.dish('d6', DAY).known, true, 'no cost on purpose is not a problem');
  assert.equal(c.dish('d2', DAY).known, false, 'a missing price is a problem');
  assert.equal(c.dish('d8', DAY).known, false, 'an empty recipe is a problem, not zero');
  const off = Cost.calculator(Object.assign({}, DOC, { recipes: Object.assign({}, DOC.recipes, { r2: Object.assign({ off: true }, DOC.recipes.r2) }) }), { dishes: DISHES, items: ITEMS });
  assert.equal(off.dish('d3', DAY).how, 'none', 'a link to a stopped recipe is not used quietly');
});

test('a recipe name written in another way is found, but a number in the name means another dish', () => {
  const recipes = { r1: recipe('CHICKEN 65', 10, [line('a', 'm1', 1, 'kg')]), r2: recipe('CHICKEN KADAI', 10, [line('a', 'm1', 1, 'kg')]) };
  assert.deepEqual(Cost.similarRecipes(recipes, 'CHICKEN KADHAI'), ['r2']);
  assert.deepEqual(Cost.similarRecipes(recipes, 'CHICKEN'), []);
});

test('a week: every day, the average, and what is missing', () => {
  const rows = [
    { id: 'x1', meal: 'breakfast', label: '', d: ['d1', 'd1', 'd1', 'd1', '', '', ''] },
    { id: 'x2', meal: 'lunch', label: '', d: ['d3', '^', 'd2', '', '', '', ''] },
    { id: 'x3', meal: 'lunch', label: '', d: ['^', 'd4', '', '', '', '', ''] },
  ];
  const w = calc().week('labour', rows, START);
  near(w.days[0].cost, 1.2); near(w.days[0].meals.lunch, 1); near(w.days[0].meals.breakfast, 0.2);
  near(w.days[3].cost, 0.3, 'the new price from 15 Dec');
  assert.deepEqual([w.days[4].dishes, w.days[4].cost], [0, 0]);
  near(w.average, (1.2 + 0.2 + 0.4 + 0.3) / 4 + 0, 'empty days do not lower the average');
  assert.deepEqual(w.unknown.sort(), ['d2', 'd4']);
  assert.equal(w.gaps, 2);
  assert.deepEqual(calc().week('labour', [], START).average, 0);
});

test('a dish that only a part of the people take counts for that part, on that menu only', () => {
  const rows = [{ id: 'x1', meal: 'lunch', label: '', d: ['d1', 'd1', 'd1', '', '', '', ''] }, { id: 'x2', meal: 'lunch', label: '', d: ['d5', '', 'd2', '', '', '', ''] }];
  const doc = Object.assign({}, DOC, { shares: { labour: { d1: { p: 25 }, d7: { p: 50 }, d2: { p: 10 } } } });
  const c = Cost.calculator(doc, { dishes: DISHES, items: ITEMS }), w = c.week('labour', rows, START);
  near(w.days[1].cost, 0.05, '25% of 0.2');
  near(w.days[0].cost, 0.15, 'the share of WHITE-RICE (d7) goes with it to the dish it was joined with (d5)');
  near(w.days[0].meals.lunch, 0.15);
  assert.deepEqual(w.unknown, ['d2'], 'a missing price stays a problem');
  near(c.week('junior', rows, START).days[1].cost, 0.2, 'other menus: everyone');
  const both = Cost.calculator(Object.assign({}, DOC, { shares: { labour: { d7: { p: 50 }, d5: { p: 100 } } } }), { dishes: DISHES, items: ITEMS });
  assert.equal(both.share('labour', 'd7'), 1, 'its own share wins over the one of a joined dish');
});

test('people and money come from the Budget; C2 people are taken out of the Seniors', () => {
  const budget = { months: {
    '2026-11': { cats: [{ id: 'senior', rate: 20 }, { id: 'labour', rate: 7 }], days: { 30: { senior: 90, labour: 300 } } },
    '2026-12': { cats: [], days: { 13: { senior: 100 }, 14: { senior: 110, junior: 50, labour: 320 } } },
  } };
  assert.equal(Cost.targetOn(budget, 'senior', DAY), 20, 'a month without its own rates uses the month before');
  assert.equal(Cost.targetOn(budget, 'c2', DAY), 20);
  assert.equal(Cost.targetOn(budget, 'junior', DAY), 0);
  assert.deepEqual(Cost.peopleOn(DOC, budget, 'senior', '2026-12-13'), { n: 100, from: null }, 'before the C2 number starts');
  assert.deepEqual(Cost.peopleOn(DOC, budget, 'senior', DAY), { n: 70, from: null });
  assert.deepEqual(Cost.peopleOn(DOC, budget, 'c2', DAY), { n: 40, from: null });
  assert.deepEqual(Cost.peopleOn(DOC, budget, 'labour', '2026-12-16'), { n: 320, from: '2026-12-14' }, 'a day not filled in yet');
  assert.deepEqual(Cost.peopleOn(DOC, budget, 'labour', '2026-12-13'), { n: 300, from: '2026-11-30' });
  assert.deepEqual(Cost.peopleOn({}, undefined, 'labour', DAY), { n: null, from: null });
});

test('a recipe from a browser is checked completely', () => {
  const good = { name: ' white   rice ', yield: 100, lines: [line('a', 'm1', 10, 'kg')] };
  assert.equal(Cost.cleanRecipe(good, MATERIALS).recipe.name, 'WHITE RICE');
  const bad = more => Cost.cleanRecipe(Object.assign({}, good, more), MATERIALS).problem;
  assert.match(bad({ name: '' }), /name/);
  assert.match(bad({ yield: 0 }), /people/);
  assert.match(bad({ yield: 1.5 }), /people/);
  assert.match(bad({ lines: [] }), /material/);
  assert.match(bad({ lines: [line('a', 'nope', 1, 'kg')] }), /material/);
  assert.match(bad({ lines: [line('a', 'm1', 0, 'kg')] }), /quantity/);
  assert.match(bad({ lines: [line('a', 'm1', 'x', 'kg')] }), /quantity/);
  assert.match(bad({ lines: [line('a', 'm1', 1, 'can')] }), /unit/);
  assert.match(bad({ lines: [line('a', 'm1', 1, 'kg'), line('a', 'm1', 1, 'kg')] }), /not valid/);
  assert.match(Cost.cleanRecipe({ name: 'X', yield: 1, lines: [line('a', '__proto__', 1, 'kg')] }, MATERIALS).problem, /material/);
});

test('changes of a recipe in words', () => {
  const list = Cost.diffRecipe(DOC.recipes.r3, recipe('BIRYANI', 100, [line('a', 'm1', 12, 'kg'), line('c', 'm2', 1, 'can')]), MATERIALS);
  assert.deepEqual(list, [
    { what: 'line', m: 'Rice', from: '10 kg', to: '12 kg' }, { what: 'line', m: 'Tomato paste', from: '', to: '1 can' }, { what: 'line', m: 'Saffron', from: '1 g', to: '' }]);
  assert.equal(Cost.diffRecipe(DOC.recipes.r1, DOC.recipes.r1, MATERIALS).length, 0);
});

test('the old desktop program: prices per packet are turned into prices per kg', () => {
  const old = Cost.readOldProgram({
    prices: [{ name: 'Vermicelli', unit: 'PKT × 400 GMS', packQty: 1, packPrice: 1.2 }, { name: 'TOMATO PASTE 800 GMS', unit: 'can', packQty: 24, packPrice: 72 },
      { name: 'Rice', unit: 'KG', packQty: 35, packPrice: 70 }, { name: 'KIRI CHEESE PKT x 6 PCS x 108 GMS', unit: 'pc', packQty: 1, packPrice: 4 }],
    recipes: { DAL: [{ ing: 'TOMATO PASTE 800 GMS', qty: 2, unit: 'can' }, { ing: 'Rice', qty: 5, unit: 'kg' }, { ing: 'Saffron', qty: 1, unit: 'g' }], 'SAUSAGE MASALA': [{ ing: 'Rice', qty: 5, unit: 'kg' }, { ing: 'Vermicelli', qty: 0, unit: 'kg' }], PUDDING: [{ ing: 'Vermicelli', qty: 3, unit: 'kg' }], MANSAF: [] },
    recipeYields: { DAL: 100 },
  });
  const m = Object.fromEntries(old.materials.map(x => [x.name, x]));
  assert.deepEqual([m.Vermicelli.unit, m.Vermicelli.own], ['kg', 3]);
  assert.deepEqual([m['TOMATO PASTE 800 GMS'].unit, m['TOMATO PASTE 800 GMS'].own, m['TOMATO PASTE 800 GMS'].units], ['kg', 3.75, [{ name: 'can', size: 0.8 }]]);
  assert.deepEqual([m.Rice.unit, m.Rice.own], ['kg', 2]);
  assert.equal(m['KIRI CHEESE PKT x 6 PCS x 108 GMS'].unit, 'pc', 'two sizes in a name: not guessed');
  assert.deepEqual(old.recipes.map(r => [r.name, r.yield, r.lines.length]), [['DAL', 100, 2], ['PUDDING', 1000, 1]], 'unfinished recipes are not brought in');
  assert.deepEqual(old.notes, ['DAL: "Saffron" has no price line, left out', 'SAUSAGE MASALA: not brought in, 1 material has no quantity', 'MANSAF: not brought in, it is empty']);
  assert.equal(Cost.readOldProgram({ prices: 1 }), null);
  assert.equal(Cost.readOldProgram(null), null);
});

test('suggests the Daily Costing item, and is only sure when name and price fit', () => {
  const items = [
    { id: '1', desc: 'CHANA DAL', pack: 'BAG × 15 KG', cost: 75 }, { id: '2', desc: 'RED KIDNEY BEANS IN TIN 400 GMS', pack: 'TIN × 400 GMS', cost: 1.7 },
    { id: '3', desc: 'RED KIDNEY BEANS', pack: 'KG', cost: 8.9 }, { id: '4', desc: 'TOWEL CHANA', pack: 'PC', cost: 1, cat: 'Housekeeping' }, { id: '5', desc: 'SLICED BREAD', pack: 'PKT', cost: 2 },
  ];
  const pick = (name, unit, own) => { const s = Cost.suggestItem({ name, unit, own }, items, DAY); return s && [s.item.id, s.size, s.sure]; };
  assert.deepEqual(pick('Chana dal', 'kg', 5.5), ['1', 15, true]);
  assert.deepEqual(pick('Chana dal', 'kg', 40), ['1', 15, false], 'the price is far from the old one');
  assert.deepEqual(pick('Rajma (kidney beans)', 'kg', 6)[0], '3', 'dry beans, not the tin');
  assert.deepEqual(pick('Sliced bread', 'loaf', 3.5), ['5', 0, false], 'the pack does not say the size');
  assert.equal(pick('Saffron', 'kg', 100), null);
});
