'use strict';
/** Menu Costing: the Excel of recipes for the Chef (suggestions, writing it, reading it back). */
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('../../public/shared/exceljs-min.js');
const Sheet = require('../../public/apps/menucost/recipe-sheet.js');

const MATERIALS = [
  { name: 'Chicken', unit: 'kg', units: [] },
  { name: 'Onion red', unit: 'kg', units: [] },
  { name: 'Oil', unit: 'ltr', units: [] },
  { name: 'Egg', unit: 'pc', units: [{ name: 'tray', size: 30 }] },
  { name: 'Basmati rice', unit: 'kg', units: [] },
];
const names = s => s.lines.map(l => l.name);
const roundTrip = async book => { const b = new ExcelJS.Workbook(); await b.xlsx.load(await book.xlsx.writeBuffer()); return b; };

test('a suggestion follows the dish name, for 1000 people', () => {
  assert.equal(Sheet.PEOPLE, 1000);
  const curry = Sheet.suggest('chicken curry');
  assert.equal(curry.lines[0].name, 'Chicken');
  assert.ok(curry.lines.every(l => l.q > 0 && l.u));
  assert.ok(names(Sheet.suggest('FISH FINGER')).includes('Fish'));
  assert.ok(names(Sheet.suggest('KING FISH BREADED')).includes('Flour'), 'breaded is fried, not bread');
  assert.ok(!names(Sheet.suggest('VEGETABLE GRILL')).includes('Chicken'), 'a vegetable grill has no meat');
  assert.ok(!names(Sheet.suggest('POTATO ROSEMARY')).includes('Chicken'));
  assert.ok(names(Sheet.suggest('BROCCOLI STEAM')).includes('Broccoli'), 'steam is not tea');
  assert.deepEqual(Sheet.suggest('ZZQX'), { lines: [], note: 'No suggestion: write the materials' });
});

test('two kinds of one dish are half each; two dishes are added', () => {
  const one = Sheet.suggest('CHICKEN BIRYANI'), two = Sheet.suggest('CHICKEN BIRYANI / VEG BIRYANI');
  assert.equal(two.note, 'Two kinds, half each');
  assert.equal(two.lines.find(l => l.name === 'Chicken').q, one.lines.find(l => l.name === 'Chicken').q / 2);
  const both = Sheet.suggest('FISH FRY / RASAM');
  assert.equal(both.note, 'Two dishes together');
  assert.ok(names(both).includes('Fish') && names(both).includes('Tamarind'));
});

test('the file has every dish, marked SUGGESTED, in the units of the materials here', async () => {
  const book = await roundTrip(Sheet.write(ExcelJS, [{ name: 'CHICKEN CURRY' }, { name: 'ZZQX' }], MATERIALS));
  assert.deepEqual(book.worksheets.map(s => s.name), ['How to use', 'Recipes', 'Materials']);
  const sheet = book.getWorksheet('Recipes'), rows = [];
  sheet.eachRow((row, r) => { if (r > 1) rows.push(row.values.slice(1, 7)); });
  assert.equal(rows[0][0], 'CHICKEN CURRY');
  assert.equal(rows[0][1], 1000);
  assert.match(rows[0][5], /^SUGGESTED - check/);
  const chicken = rows.find(r => r[2] === 'Chicken');
  assert.deepEqual([chicken[4]], ['kg']);
  assert.ok(rows.some(r => r[2] === 'Tomato' && /New material/.test(r[5])), 'a material that is not here says so');
  const last = rows[rows.length - 1];
  assert.equal(last[0], 'ZZQX');
  assert.match(last[5], /No suggestion/);
  assert.equal(book.getWorksheet('Materials').getRow(2).getCell(1).value, 'Basmati rice', 'the materials are sorted by name');
});

test('reading the corrected file back', async () => {
  const book = new ExcelJS.Workbook(), s = book.addWorksheet('Recipes');
  s.addRow(['Recipe (dish name)', 'For people', 'Material', 'Quantity', 'Unit', 'Note']);
  [
    ['chicken  curry', 1000, 'CHICKEN', 180, 'kg', 'SUGGESTED - check'],
    [null, null, 'Onion red', 40000, 'g'],
    [null, null, 'Egg', 2, 'tray'],
    [null, null, 'Saffron', 0.5, 'kg', 'New material'],
    [null, null, 'Oil', null, 'ltr'],
    ['RICE DISH', 500, 'Basmati rice', 50, 'ltr'],
    [null, null, 'Rose water', 2, null],
    ['NO PEOPLE', 'many', 'Chicken', 1, 'kg'],
    ['EMPTY ONE', 1000],
    ['Chicken Curry', 1000, 'Chicken', 1, 'kg'],
    ['LEMON DRINK', 1000, 'Lemon', 0, 'kg'],
  ].forEach(r => s.addRow(r));
  const out = Sheet.read(await roundTrip(book), MATERIALS);
  assert.deepEqual(out.recipes.map(r => [r.name, r.yield]), [['CHICKEN CURRY', 1000]]);
  assert.deepEqual(out.recipes[0].lines, [
    { name: 'Chicken', q: 180, u: 'kg' }, { name: 'Onion red', q: 40000, u: 'g' }, { name: 'Egg', q: 2, u: 'tray' }, { name: 'Saffron', q: 0.5, u: 'kg' },
  ]);
  assert.deepEqual(out.newMaterials, [{ name: 'Saffron', unit: 'kg' }], 'only new materials that an imported recipe uses');
  const said = out.problems.map(p => p.row + ' ' + p.text).join('\n');
  for (const t of [/^6 .*Oil has no quantity/m, /^7 .*counted in kg, not in "ltr"/m, /^8 .*Rose water is a new material, so write its unit/m, /^7 RICE DISH: no materials/m,
    /^9 NO PEOPLE: "For people"/m, /^10 EMPTY ONE: no materials/m, /^11 .*twice/m, /^12 .*not a number above 0/m]) assert.match(said, t);
  assert.deepEqual(out.problems.map(p => p.row), out.problems.map(p => p.row).slice().sort((a, b) => a - b));
});

test('a file that was not made here is refused, with nothing read', async () => {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Recipes').addRow(['Name', 'Qty']);
  const out = Sheet.read(book, MATERIALS);
  assert.deepEqual([out.recipes, out.newMaterials], [[], []]);
  assert.match(out.problems[0].text, /Download the template/);
});
