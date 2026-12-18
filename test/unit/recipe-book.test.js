'use strict';
/** Menu Costing: the recipe book (Excel), recipe details and the portion guide. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('../../public/shared/exceljs-min.js');
const Book = require('../../public/apps/menucost/recipe-book.js');
const Cost = require('../../src/domain/menu-cost');

const G = Cost.DEFAULT_GUIDE, CHICKEN = G.rows.find(r => r.name === 'Chicken on the bone, raw');
const roundTrip = async wb => { const b = new ExcelJS.Workbook(); await b.xlsx.load(await wb.xlsx.writeBuffer()); return b; };
const info = (x = {}) => Object.assign({ method: [], allergens: [], portion: '', check: null }, x);
function sample() {
  return {
    title: 'Test book', notes: ['Invented recipes.'],
    materials: [{ name: 'Test chicken', unit: 'kg', about: 'on the bone' }, { name: 'Test oil', unit: 'ltr', about: '' }, { name: 'Test egg', unit: 'pc', about: '' }],
    recipes: [
      { name: 'TEST CURRY', yield: 1000, lines: [{ name: 'Test chicken', q: 180, u: 'kg' }, { name: 'Test oil', q: 8, u: 'ltr' }], share: 80,
        info: info({ portion: '180 g chicken', allergens: ['milk'], method: ['Fry.', 'Cook until 75 C.'], check: { guide: CHICKEN.name, name: 'Test chicken' } }) },
      { name: 'TEST EGGS', yield: 500, lines: [{ name: 'Test egg', q: 1000, u: 'pc' }, { name: 'Test oil', q: 500, u: 'ml' }], share: 100, info: info({ allergens: ['egg'] }) },
    ],
  };
}

test('the portion guide: default, text, and what an Admin may write', () => {
  assert.equal(Cost.guideOf(null), G);
  assert.equal(Cost.guideOf({ guide: { rows: [{ id: 'g1' }], notes: [] } }).rows.length, 1);
  assert.equal(Cost.guideText(CHICKEN), '180–200 g');
  assert.equal(Cost.guideText(G.rows.find(r => r.unit === 'pc')), '2 pieces');
  assert.equal(Cost.guideText(G.rows.find(r => r.note)), '150 g (all types together)');
  const ok = Cost.cleanGuide({ rows: [{ id: 'g1', name: ' Chicken ', min: '180', max: '', unit: 'g' }, { name: 'Tea', min: 150, max: 150, unit: 'ml' }], notes: ['One', '', ' Two '] });
  assert.deepEqual(ok.guide.rows.map(r => [r.id, r.name, r.min, r.max]), [['g1', 'Chicken', 180, 180], ['g2', 'Tea', 150, 150]], 'a new line gets the next id');
  assert.deepEqual(ok.guide.notes, ['One', 'Two']);
  for (const bad of [{ rows: [] }, { rows: [{ name: 'X', min: 0, unit: 'g' }] }, { rows: [{ name: 'X', min: 5, max: 4, unit: 'g' }] }, { rows: [{ name: 'X', min: 5, unit: 'kg' }] },
    { rows: [{ name: 'دجاج', min: 5, unit: 'g' }] }, { rows: [{ name: 'X', min: 5, unit: 'g' }], notes: ['ملاحظة'] }]) {
    assert.ok(Cost.cleanGuide(bad).problem, JSON.stringify(bad));
  }
});

test('recipe details: method, allergens, portion and its comparison with the guide', () => {
  const materials = { m1: { name: 'Chicken', unit: 'kg', units: [] }, m2: { name: 'Oil', unit: 'ltr', units: [] } };
  const recipe = { yield: 1000, lines: [{ id: 'i1', m: 'm1', q: 180, u: 'kg' }, { id: 'i2', m: 'm2', q: 8, u: 'ltr' }] };
  const r = Cost.cleanInfo({ method: ['1. Fry the onion.', '', '2) Add the chicken.'], allergens: ['milk', 'gluten'], portion: ' 180 g ', check: { g: 'g1', m: 'm1' } }, recipe, materials, G);
  assert.deepEqual(r.info, { method: ['Fry the onion.', 'Add the chicken.'], allergens: ['gluten', 'milk'], portion: '180 g', check: { g: 'g1', m: 'm1' } }, 'numbers and empty steps go; allergens in list order');
  assert.ok(Cost.cleanInfo({ allergens: ['peanut'] }, recipe, materials, G).problem);
  assert.ok(Cost.cleanInfo({ check: { g: 'g1', m: 'm9' } }, recipe, materials, G).problem, 'the main material must be in the recipe');
  assert.ok(Cost.cleanInfo({ check: { g: 'g6', m: 'm1' } }, recipe, materials, G).problem, 'kg is not compared with ml');
  assert.ok(Cost.cleanInfo({ check: { g: 'g99', m: 'm1' } }, recipe, materials, G).problem);
  assert.ok(Cost.cleanInfo({ method: ['اقلي البصل'] }, recipe, materials, G).problem, 'English only');
  assert.ok(Cost.cleanInfo({ method: Array(41).fill('Stir.') }, recipe, materials, G).problem);

  const check = q => Cost.portionCheck(Object.assign({}, recipe, { lines: [{ id: 'i1', m: 'm1', q, u: 'kg' }], info: r.info }), materials, G);
  assert.deepEqual([check(180).per, check(180).ok], [180, true]);
  assert.equal(check(171).ok, true, 'within 5 % below the lowest');
  assert.deepEqual([check(160).ok, check(160).low], [false, true]);
  assert.deepEqual([check(220).ok, check(220).high], [false, true]);
  assert.equal(Cost.portionCheck(recipe, materials, G), null, 'no details: not compared');
  assert.equal(Cost.portionCheck(Object.assign({}, recipe, { lines: [{ id: 'i1', m: 'm1', q: 180000, u: 'g' }], info: r.info }), materials, G).per, 180, 'grams are counted');
});

test('a recipe book is written and read back the same', async () => {
  const back = Book.read(await roundTrip(Book.write(ExcelJS, sample())), G);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.materials.map(m => [m.name, m.unit]), [['Test chicken', 'kg'], ['Test oil', 'ltr'], ['Test egg', 'pc']]);
  const [curry, eggs] = back.recipes;
  assert.deepEqual([curry.name, curry.yield, curry.share, curry.lines.length], ['TEST CURRY', 1000, 80, 2]);
  assert.deepEqual(curry.info, { method: ['Fry.', 'Cook until 75 C.'], allergens: ['milk'], portion: '180 g chicken', check: { g: CHICKEN.id, name: 'Test chicken' } });
  assert.deepEqual([eggs.yield, eggs.share, eggs.lines[1].u, eggs.info.check], [500, 100, 'ml', null]);
});

test('a recipe book with a mistake is not used: every problem is said', async () => {
  const s = sample();
  s.recipes[0].lines.push({ name: 'Test salt', q: 2, u: 'kg' });               // not on the Materials sheet
  s.recipes[1].lines[0].u = 'kg';                                              // eggs are pieces
  s.recipes[0].info.allergens = ['milk', 'celery'];
  s.recipes[0].info.check = { guide: 'Lobster, raw', name: 'Test chicken' };
  const back = Book.read(await roundTrip(Book.write(ExcelJS, s)), G);
  const text = back.problems.map(p => p.text).join(' | ');
  assert.match(text, /"Test salt" is not on the sheet "Materials"/);
  assert.match(text, /Test egg is counted in pc, not in "kg"/);
  assert.match(text, /"celery" is not an allergen/);
  assert.match(text, /"Lobster, raw" is not a line of the portion guide/);

  const other = new ExcelJS.Workbook();
  other.addWorksheet('Recipes');
  assert.match(Book.read(other, G).problems[0].text, /not a recipe book/);
});
