'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Menu = require('../../src/domain/menu');
const app = require('../../src/domain/apps/menu');
const { menuNumbers } = require('../../src/services/menu');
const ExcelJS = require('../../public/shared/exceljs-min.js');
const Excel = require('../../public/apps/menu/menu-excel');
const Pdf = require('../../public/apps/menu/menu-pdf');

const row = (id, meal, d, label = '') => ({ id, meal, label, d });
const seven = v => Array(7).fill(v);

test('weeks run from Saturday to Friday and belong to the month of their Tuesday', () => {
  assert.equal(Menu.weekStart('2026-12-12'), '2026-12-12'); // a Saturday
  assert.equal(Menu.weekStart('2026-12-11'), '2026-12-05');
  assert.deepEqual(Menu.weeksOfMonth('2026-12'), ['2026-11-28', '2026-12-05', '2026-12-12', '2026-12-19', '2026-12-26']);
  assert.deepEqual(Menu.weeksOfMonth('2027-01'), ['2027-01-02', '2027-01-09', '2027-01-16', '2027-01-23']);
  assert.equal(Menu.weekNumber('2026-12-26'), 5);
  assert.equal(Menu.addMonths('2026-12', 1), '2027-01');
  assert.equal(Menu.addMonths('2026-01', -1), '2025-12');
  assert.equal(Menu.weekText('2026-11-28'), '28 Nov – 4 Dec 2026');
  assert.equal(Menu.isDate('2026-02-30'), false);
});

test('every week of two years is in exactly one month', () => {
  const seen = new Map();
  for (let m = '2026-01', i = 0; i < 24; i++, m = Menu.addMonths(m, 1)) for (const s of Menu.weeksOfMonth(m)) seen.set(s, (seen.get(s) || 0) + 1);
  const starts = [...seen.keys()].sort();
  assert.ok([...seen.values()].every(n => n === 1));
  for (let i = 1; i < starts.length; i++) assert.equal(starts[i], Menu.addDays(starts[i - 1], 7));
});

test('rows from a browser are checked and tidied', () => {
  const { rows } = Menu.cleanRows([
    row('d1', 'dinner', ['bbq', '^', '', '', '', '', '']),
    row('b1', 'breakfast', ['  boiled   egg ', '', '', '', '', '', ''], 'eggs'),
    row('d2', 'dinner', ['^', '^', '', '', '', '', '']),
  ]);
  assert.deepEqual(rows.map(r => r.id), ['b1', 'd1', 'd2'], 'meals are put in order');
  assert.equal(rows[0].d[0], 'BOILED EGG');
  assert.equal(rows[0].label, 'EGGS');
  assert.equal(rows[1].d[1], '', 'nothing above to join with');
  assert.equal(rows[2].d[0], '^');
  assert.match(Menu.cleanRows([row('b1', 'snack', seven(''))]).problem, /not valid/);
  assert.match(Menu.cleanRows([row('b1', 'lunch', seven('')), row('b1', 'lunch', seven(''))]).problem, /id/);
  assert.match(Menu.cleanRows([row('b1', 'lunch', ['رز', '', '', '', '', '', ''])]).problem, /English letters/);
  assert.match(Menu.cleanRows([row('b1', 'lunch', ['X'.repeat(91), '', '', '', '', '', ''])]).problem, /too long/);
});

test('changes between two versions: dishes, lines added and removed, names of lines, order', () => {
  const a = [row('l1', 'lunch', seven('RICE'), 'RICE'), row('l2', 'lunch', seven('DAL'), 'VEG'), row('l3', 'lunch', ['FISH', '', '', '', '', '', ''])];
  const b = [row('l2', 'lunch', seven('DAL'), 'VEGETABLE'), row('l1', 'lunch', ['RICE', 'BIRYANI', 'RICE', 'RICE', 'RICE', 'RICE', 'RICE'], 'RICE'), row('n1', 'lunch', ['', '', '', '', '', '', 'CAKE'])];
  assert.deepEqual(Menu.diffRows(a, b), [
    { kind: 'label', meal: 'lunch', from: 'VEG', to: 'VEGETABLE' },
    { kind: 'dish', meal: 'lunch', label: 'RICE', day: 1, from: 'RICE', to: 'BIRYANI' },
    { kind: 'dish', meal: 'lunch', label: '', day: 6, from: '', to: 'CAKE' },
    { kind: 'dish', meal: 'lunch', label: '', day: 0, from: 'FISH', to: '' },
    { kind: 'order', meal: 'lunch' },
  ]);
  assert.deepEqual(Menu.diffRows(a, a), []);
  const named = [row('n2', 'lunch', seven(''), 'GRILL')]; // a line with a name and no dishes yet
  assert.deepEqual(Menu.diffRows([], named), [{ kind: 'label', meal: 'lunch', from: '', to: 'GRILL' }]);
  assert.deepEqual(Menu.diffRows(named, []), [{ kind: 'label', meal: 'lunch', from: 'GRILL', to: '' }]);
});

test('joined dishes show the right name, and their old name still finds them', () => {
  const dishes = { d1: { name: 'CHAPATI' }, d2: { name: 'CHAPPATI', into: 'd1' }, d3: { name: 'DAL' } };
  assert.equal(Menu.dishName(dishes, 'd2'), 'CHAPATI');
  assert.equal(Menu.dishIndex(dishes).get('CHAPPATI'), 'd1');
  assert.deepEqual(Menu.toText([row('l1', 'lunch', ['d2', '^', null, 'd3', null, null, null])], dishes)[0].d, ['CHAPATI', '^', '', 'DAL', '', '', '']);
});

test('similar names are found, and not asked again once kept apart', () => {
  const list = ['EGG CURRY', 'EGG CURRE', 'DAL & RASAM', 'DAL AND RASAM', 'RICE', 'RAITA', 'CHICKEN FRY'].map((name, i) => ({ id: `d${i}`, name }));
  assert.deepEqual(Menu.similarPairs(list), [['d0', 'd1'], ['d2', 'd3']]);
  assert.deepEqual(Menu.similarPairs(list, [Menu.pairKey('d1', 'd0')]), [['d2', 'd3']]);
});

test('viewers never receive drafts or the history', () => {
  const week = { menu: 'c2', start: '2026-12-12', ver: 3, rows: [], approved: { by: 'A' }, draft: { rows: [] }, log: [{ id: 'x' }] };
  const doc = { version: 1, dishes: {}, weeks: { 'c2_2026-12-12': week } };
  assert.deepEqual(Object.keys(app.filterDoc(doc, 'viewer').weeks['c2_2026-12-12']), ['menu', 'start', 'rows', 'approved']);
  assert.equal(app.filterDoc(doc, 'chef'), doc);
  const ops = [
    { o: 's', p: ['weeks', 'c2_2026-12-12', 'draft'], v: {} }, { o: 'ai', p: ['weeks', 'c2_2026-12-12', 'log'], v: { id: 'y' } },
    { o: 's', p: ['weeks', 'c2_2026-12-12', 'rows'], v: [] }, { o: 's', p: ['weeks', 'c2_2026-12-12'], v: week }, { o: 's', p: ['weeks'], v: doc.weeks },
  ];
  const seen = app.filterOps(ops, 'viewer');
  assert.equal(seen.length, 3);
  assert.ok(!/draft|log|ver"/.test(JSON.stringify(seen)));
  for (const role of ['viewer', 'chef', 'admin']) assert.ok(app.checkPermission(role, ops[0]), 'no direct changes for anybody');
});

test('only a real backup of this system can be restored', () => {
  assert.throws(() => app.importDocument({ people: [] }), /Import/);
  assert.throws(() => app.importDocument({ dishes: {}, weeks: { 'c2_2026-12-13': { menu: 'c2', start: '2026-12-13' } } }), /not a backup/);
  assert.deepEqual(app.importDocument({ dishes: {}, weeks: {}, other: 1 }), { version: 1, dishes: {}, apart: [], weeks: {} });
});

test('numbers for the home page', () => {
  const doc = { dishes: {}, weeks: {
    'c2_2026-12-12': { menu: 'c2', start: '2026-12-12', rows: [], draft: { status: 'submitted' } },
    'c2_2026-12-19': { menu: 'c2', start: '2026-12-19', rows: null, draft: { status: 'draft' } },
  } };
  const n = menuNumbers(doc, '2026-12-16');
  assert.equal(n.waiting, 1); assert.equal(n.drafts, 1); assert.equal(n.thisWeek, 1); assert.equal(n.nextWeek, 0);
  assert.deepEqual(n.nextMissing, ['C2', 'Senior', 'Junior', 'Labour']);
  assert.equal(n.nextSoon, true);
  assert.equal(menuNumbers(doc, '2026-12-13').nextSoon, false);
  assert.equal(menuNumbers(null, '2026-12-13'), null);
});

// ---------------------------------------------------------------- Excel and PDF
/** A sheet laid out like the company's files: header lines in any order, titles between the weeks. */
function companySheet(book, name, off, weeks) {
  const sheet = book.addWorksheet(name);
  let r = 1;
  const wide = text => { sheet.getCell(r, 1 + off).value = text; sheet.mergeCells(r, 1 + off, r, 7 + off); r++; };
  for (const [i, w] of weeks.entries()) {
    wide('GES CAMP MANU'); wide('GLOBAL EMIRATES SERVICES CO. LLC');
    const days = () => { Menu.DAYS.forEach((d, k) => { sheet.getCell(r, k + 1 + off).value = `${d.toUpperCase()} `; }); r++; };
    const dates = () => { for (let k = 0; k < 7; k++) sheet.getCell(r, k + 1 + off).value = new Date(`${Menu.addDays(w.start, k)}T00:00:00Z`); r++; };
    if (i % 2) { days(); days(); dates(); wide(` WEEK ${i + 1} `); } else { wide(`WEEK ${i + 1}`); dates(); days(); }
    for (const [meal, rows] of w.meals) {
      wide(meal);
      const top = r;
      for (const x of rows) { if (off) sheet.getCell(r, 1).value = x.label || null; x.d.forEach((v, k) => { if (v !== '^') sheet.getCell(r, k + 1 + off).value = v || null; }); r++; }
      for (let k = 0; k < 7; k++) Menu.daySpans(rows, k).forEach((n, j) => { if (n > 1) sheet.mergeCells(top + j, k + 1 + off, top + j + n - 1, k + 1 + off); });
    }
  }
  return sheet;
}
const bbq = [{ label: 'SOUP', d: seven('lentil  soup') }, { label: 'MAIN', d: ['FISH', 'KFC', 'BBQ', 'DAL', '', 'EGG', 'RICE'] }, { label: 'MAIN', d: ['A', 'B', '^', 'C', 'D', 'E', 'F'] }];
const meals = [['BREAKFAST', [{ label: 'EGGS', d: seven('EGG') }]], ['DINNER', bbq]];

async function reload(book) { const b = new ExcelJS.Workbook(); await b.xlsx.load(await book.xlsx.writeBuffer()); return b; }

test('reads the company files: several weeks, labels, joined cells, titles between weeks', async () => {
  const book = new ExcelJS.Workbook();
  companySheet(book, 'C2', 1, [{ start: '2026-11-28', meals }, { start: '2026-12-05', meals }]);
  companySheet(book, 'Labour', 0, [{ start: '2026-11-28', meals: [['LUNCH', [{ d: seven('DAL') }]]] }]);
  const { weeks, notes } = Excel.read(await reload(book));
  assert.deepEqual(notes, []);
  assert.deepEqual(weeks.map(w => [w.menu, w.start, w.rows.length]), [['c2', '2026-11-28', 4], ['c2', '2026-12-05', 4], ['labour', '2026-11-28', 1]]);
  assert.equal(weeks[0].rows[0].label, 'EGGS');
  assert.deepEqual(weeks[0].rows[1].d, seven('LENTIL SOUP'));
  assert.deepEqual(weeks[0].rows[3].d, ['A', 'B', '^', 'C', 'D', 'E', 'F']);
  assert.deepEqual(weeks[0].rows.map(r => r.meal), ['breakfast', 'dinner', 'dinner', 'dinner']);
});

test('says what it leaves out of a file', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = companySheet(book, 'Junior', 0, [{ start: '2026-11-29', meals: [['LUNCH', [{ d: seven('DAL') }]]] }]); // a Sunday
  sheet.getCell(1, 9).value = 'note';
  book.addWorksheet('Notes').getCell('A1').value = 'x';
  const { weeks, notes } = Excel.read(await reload(book));
  assert.deepEqual(weeks, []);
  assert.ok(notes.some(n => /Saturday to Friday/.test(n.text)));
  assert.ok(notes.some(n => n.sheet === 'Notes'));
  assert.ok(notes.some(n => /NOTE/.test(n.text)));
});

const week = (menu, start, lines) => ({ menu, start, rows: Menu.cleanRows([
  row('b0', 'breakfast', seven('EGG'), 'EGGS'),
  ...Array.from({ length: lines }, (_, i) => row(`l${i}`, 'lunch', ['TEA/COFFEE/ESPRESSO', i ? '^' : 'BBQ', 'CHICKEN (LIVE) & RICE', 'DAL', '', 'FISH', 'VEG'], i < 2 ? 'MAIN' : 'VEG')),
].map(r => (menu === 'c2' ? r : Object.assign(r, { label: '' })))).rows });

test('an Excel download prints on A4 and can be read again without any difference', async () => {
  const weeks = [week('c2', '2026-12-12', 6), week('labour', '2026-12-12', 3)];
  const book = await reload(Excel.write(ExcelJS, weeks));
  assert.deepEqual(book.worksheets.map(s => s.name), ['C2 Dec W3', 'Labour Dec W3']);
  const s = book.worksheets[0];
  assert.equal(s.getCell('A1').value, 'GLOBAL EMIRATES SERVICES CO. LLC');
  assert.equal(s.pageSetup.orientation, 'landscape'); assert.equal(s.pageSetup.paperSize, 9);
  assert.ok(s.pageSetup.scale > 60 && s.pageSetup.scale < 90, 'seven days fit the width of the paper');
  const again = Excel.read(book);
  assert.deepEqual(again.notes, []);
  assert.deepEqual(again.weeks.map(w => w.rows.map(r => [r.meal, r.label, r.d])), weeks.map(w => w.rows.map(r => [r.meal, r.label, r.d])));
});

test('a PDF download is a correct file with every page and every dish', () => {
  const pdf = Buffer.from(Pdf.write([week('c2', '2026-12-12', 6), week('senior', '2026-12-12', 70)], 'Menu')).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4'));
  const start = Number(/startxref\n(\d+)/.exec(pdf)[1]);
  assert.equal(pdf.slice(start, start + 4), 'xref');
  const offsets = pdf.slice(start).split('\n').filter(l => / 00000 n /.test(l)).map(l => Number(l.slice(0, 10)));
  offsets.forEach((o, i) => assert.ok(pdf.slice(o).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`));
  for (const m of pdf.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) assert.equal(pdf.slice(m.index + m[0].length + Number(m[1]), m.index + m[0].length + Number(m[1]) + 10), '\nendstream');
  const pages = Number(/\/Count (\d+)/.exec(pdf)[1]);
  assert.ok(pages >= 3, 'a long meal goes on to the next page');
  const text = [...pdf.matchAll(/<([0-9a-f]+)> Tj/g)].map(m => Buffer.from(m[1], 'hex').toString('latin1')).join('\n');
  assert.equal((text.match(/GLOBAL EMIRATES/g) || []).length, pages, 'the title is on every page');
  assert.equal((text.match(/^FISH$/gm) || []).length, 76, 'no line is lost between pages');
  assert.match(text, /CHICKEN \(LIVE\)/);
});

test('main courses: by the name of a C2 line, or as an Admin marked the line', () => {
  const at = (meal, label, main) => Object.assign(row('x', meal, seven('DISH'), label), main === undefined ? {} : { main });
  const names = ['CONTINENTAL', 'ITALIAN', 'ITALINE', 'ARABIC', 'INDIAN', 'ITALIAN&CONTY VEG', 'ARABIC VEG', 'VEGETABLE', 'SOUP', ''];
  assert.deepEqual(names.map(n => Menu.mainOf(at('lunch', n))), ['conti', 'italian', 'italian', 'arabic', 'indian', null, null, null, null, null]);
  assert.equal(Menu.mainOf(at('breakfast', 'INDIAN')), null, 'lunch and dinner only');
  assert.equal(Menu.mainOf(at('breakfast', '', 'indian')), null);
  assert.equal(Menu.mainOf(at('dinner', '', 'indian')), 'indian', 'a menu without line names');
  assert.equal(Menu.mainOf(at('dinner', 'ARABIC', 'none')), null, 'the Admin said it is not one');
  assert.equal(Menu.mainOf(at('dinner', 'SOUP', 'italian')), 'italian');
  assert.equal(Menu.mainOf(at('dinner', 'ARABIC', 'french')), 'arabic', 'an unknown mark is ignored');

  const kept = Menu.cleanRows([at('lunch', '', 'arabic'), Object.assign(at('dinner', '', 'french'), { id: 'y' })]).rows;
  assert.deepEqual(kept.map(r => r.main), ['arabic', undefined]);
  assert.deepEqual(Menu.toText([{ id: 'x', meal: 'lunch', label: '', d: seven(null), main: 'indian' }], {})[0].main, 'indian');
});

const marked = menu => ({ menu, start: '2026-12-12', rows: Menu.cleanRows([
  row('b0', 'breakfast', seven('EGG'), menu === 'c2' ? 'INDIAN' : ''),
  row('l0', 'lunch', seven('BEEF KOFTA'), menu === 'c2' ? 'ARABIC' : ''),
  row('l1', 'lunch', seven('PASTA'), menu === 'c2' ? 'ITALIAN&CONTY VEG' : ''),
  row('d0', 'dinner', seven('BIRYANI'), ''),
].map(r => (menu !== 'c2' && r.id === 'l0' ? Object.assign(r, { main: 'arabic' }) : r.id === 'd0' ? Object.assign(r, { main: 'indian' }) : r))).rows });

test('an Excel download colours the main courses, says what the colours mean, and is read again the same', async () => {
  const weeks = [marked('c2'), marked('senior')];
  const book = await reload(Excel.write(ExcelJS, weeks));
  for (const [s, off] of [[book.worksheets[0], 1], [book.worksheets[1], 0]]) {
    const at = (r, c) => s.getCell(r, c + off);
    const lunch = 7; // company, title, days, dates, BREAKFAST, the egg line, LUNCH
    assert.equal(at(lunch + 1, 1).value, 'BEEF KOFTA');
    assert.equal(at(lunch + 1, 1).fill.fgColor.argb, 'FFFFEDD5', 'Arabic');
    assert.equal(at(lunch + 1, 1).font.color.argb, 'FF7C2D12');
    const plain = cell => !cell.fill || cell.fill.pattern === 'none';
    assert.ok(plain(at(lunch + 2, 1)), 'a VEG line is not a main course');
    assert.ok(plain(at(lunch - 1, 1)), 'nor breakfast');
    assert.equal(at(lunch + 4, 1).fill.fgColor.argb, 'FFF3E8FF', 'Indian, at dinner');
    const key = s.getRow(lunch + 6);
    assert.equal(key.getCell(1).value, 'MAIN COURSES:');
    assert.deepEqual([key.getCell(2).value, key.getCell(3).value], ['ARABIC', 'INDIAN']);
  }
  const again = Excel.read(book);
  assert.deepEqual(again.notes, [], 'the key is not taken for a line of the menu');
  assert.deepEqual(again.weeks.map(w => w.rows.map(r => [r.meal, r.label, r.d])), weeks.map(w => w.rows.map(r => [r.meal, r.label, r.d])));
});

test('a PDF download colours the main courses and has the key on every page', () => {
  const pdf = Buffer.from(Pdf.write([marked('senior'), week('labour', '2026-12-12', 3)], 'Menu')).toString('latin1');
  const text = [...pdf.matchAll(/<([0-9a-f]+)> Tj/g)].map(m => Buffer.from(m[1], 'hex').toString('latin1'));
  assert.equal(text.filter(t => t === 'Main courses:').length, 1, 'only the week that has main courses');
  assert.deepEqual(text.slice(text.indexOf('Main courses:') + 1, text.indexOf('Main courses:') + 3), ['Arabic', 'Indian']);
  assert.ok(pdf.includes('1.000 0.929 0.835 rg'), 'the Arabic colour');
});

test('long words are broken at a slash, and nothing is lost', () => {
  const lines = Pdf.wrap('TEA/COFFEE/ESPRESSO', 10, true, 75);
  assert.deepEqual(lines, ['TEA/COFFEE/', 'ESPRESSO']);
  assert.equal(Pdf.wrap('X'.repeat(60), 10, true, 50).join(''), 'X'.repeat(60));
});
