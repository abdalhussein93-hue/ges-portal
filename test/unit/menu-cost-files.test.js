'use strict';
/** The downloaded files of Menu Costing: the tables, the Excel formulas and the PDF. */
const test = require('node:test');
const assert = require('node:assert/strict');
const Cost = require('../../src/domain/menu-cost');
const Report = require('../../public/apps/menucost/menu-costing-report');
const Files = require('../../public/apps/menucost/menu-costing-files');
const ExcelJS = require('../../public/shared/exceljs-min.js');

const DAY = '2026-12-14', START = '2026-12-12';
const line = (id, m, q, u) => ({ id, m, q, u });
const approved = { by: 'Admin', at: '2026-12-01T08:00:00Z' };
const DOC = {
  materials: { m1: { name: 'Rice', unit: 'kg', units: [], link: { item: 'rice', size: 10 } }, m2: { name: 'Oil', unit: 'ltr', units: [], own: 5 }, m3: { name: 'Saffron', unit: 'kg', units: [] } },
  recipes: {
    r1: { name: 'WHITE RICE', yield: 100, lines: [line('a', 'm1', 10, 'kg'), line('b', 'm2', 2, 'ltr')], approved, ver: 1 },
    r2: { name: 'BIRYANI', yield: 10, lines: [line('a', 'm1', 1, 'kg'), line('b', 'm3', 1, 'g')], approved, ver: 1 },
    r3: { name: 'NEW', yield: 10, lines: null, draft: { name: 'NEW', yield: 10, lines: [line('a', 'm1', 1, 'kg')], status: 'draft' }, ver: 1 },
    r4: { name: 'OLD', yield: 10, lines: [line('a', 'm1', 1, 'kg')], approved, off: true, ver: 1 },
  },
  shares: { labour: { d1: { p: 50 } } },
};
const rows = [
  { id: 'b0', meal: 'breakfast', label: '', d: ['d1', 'd1', 'd1', 'd1', 'd1', 'd1', ''] },
  { id: 'l0', meal: 'lunch', label: '', d: ['d1', '^', 'd2', 'd3', 'd1', 'd1', ''] },
  { id: 'l1', meal: 'lunch', label: '', d: ['d1', 'd1', '', '', '', '', ''] },
];
const SOURCES = {
  items: [{ id: 'rice', desc: 'RICE', pack: 'BAG × 10 KG', cost: 20, prices: { '2026-12': 20, '2026-12-16': 40 } }], dishes: { d1: { name: 'WHITE RICE' }, d2: { name: 'BIRYANI' }, d3: { name: '=SECRET & CO' } },
  budget: { months: { '2026-12': { cats: [{ id: 'labour', rate: 0.2 }], days: { 12: { labour: 300 } } } } },
  weeks: { [`labour_${START}`]: { menu: 'labour', start: START, rows }, 'labour_2026-12-19': { menu: 'labour', start: '2026-12-19', rows: null, draft: { rows, status: 'draft' } } },
};
const data = { doc: DOC, sources: SOURCES, calc: Cost.calculator(DOC, SOURCES), day: DAY };
const ALL = { what: ['cost', 'summary', 'recipes', 'materials', 'dishes'], menus: ['labour', 'junior'], weeks: [START, '2026-12-19'], recipe: null };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg || ''} ${a} is not ${b}`);
const value = c => (c && typeof c === 'object' ? c.v : c);

/** Works out the few kinds of formulas the files use, to prove they give the number that is written next to them. */
function evaluate(sheet, address) {
  const cell = sheet.getCell(address), v = cell.value;
  if (v === null || typeof v === 'string') return 0;
  if (typeof v === 'number') return v;
  const f = v.formula, range = /^SUM\(([A-Z]+)(\d+):\1(\d+)\)$/.exec(f);
  if (range) { let n = 0; for (let r = +range[2]; r <= +range[3]; r++) n += evaluate(sheet, range[1] + r); return n; }
  const parts = f.split(/([+*-])/);
  return parts.slice(1).reduce((n, p, i) => (i % 2 ? n : ({ '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b })[p](n, evaluate(sheet, parts[i + 2]))), evaluate(sheet, parts[0]));
}

test('everything is in the report; only approved menus and recipes', () => {
  const r = Report.make(data, ALL);
  assert.deepEqual(r.sections.map(s => s.name), ['Summary', 'Labour 12 Dec', 'Recipes', 'Recipe materials', 'Materials', 'Dishes']);
  assert.deepEqual(r.left, ['Labour 19 Dec – 25 Dec 2026', 'Junior 12 Dec – 18 Dec 2026', 'Junior 19 Dec – 25 Dec 2026']);
  assert.deepEqual(r.sections[2].rows.map(x => x.cells[0]), ['BIRYANI', 'WHITE RICE']);
  for (const s of r.sections) for (const x of s.rows) assert.ok(x.cells.length <= s.columns.length, s.name);
});

test('the week: cost of every dish, percentage, totals like on the page, and what is missing is marked', () => {
  const s = Report.make(data, Object.assign({}, ALL, { what: ['cost'], menus: ['labour'], weeks: [START] })).sections[0];
  const row = name => s.rows.find(x => x.cells[0] === name), first = s.rows[1].cells;
  assert.deepEqual([first[1].v, first[1].sub], ['WHITE RICE', '50%']);
  near(first[2].v, 0.15, '10 kg at 2 and 2 ltr at 5 for 100 people = 0.30, half of them');
  const page = Cost.weekSummary(DOC, SOURCES.budget, data.calc, 'labour', rows, START);
  page.week.days.slice(0, 6).forEach((d, i) => near(value(row('PER PERSON').cells[2 + 2 * i]), d.cost));
  assert.equal(row('PER PERSON').cells[14], null, 'a day without dishes has no cost, not zero');
  assert.equal(s.rows[4] && row('LUNCH').cells.length, 15);
  const lunch = s.rows[s.rows.indexOf(row('LUNCH')) + 1].cells;
  assert.deepEqual([lunch[5].mark, lunch[6].mark], [true, true], 'BIRYANI: no price for one material');
  assert.deepEqual([lunch[7].mark, lunch[8].v], [true, null], 'no recipe: no number at all');
  assert.equal(row('DIFFERENCE').cells[2].bad, true);
  assert.match(s.lines[0], /at least/);
});

test('Excel: numbers are numbers, every formula gives the number shown, and text is never a formula', async () => {
  const report = Report.make(data, ALL), book = Files.excel(ExcelJS, report.sections, 'Downloaded by A & B');
  const again = new ExcelJS.Workbook();
  await again.xlsx.load(await book.xlsx.writeBuffer());
  let formulas = 0;
  again.eachSheet(sheet => sheet.eachRow(r => r.eachCell(c => {
    if (c.value && typeof c.value === 'object' && c.value.formula) { formulas++; near(evaluate(sheet, c.address), c.value.result || 0, sheet.name + ' ' + c.address); }
  })));
  assert.ok(formulas > 20, 'formulas: ' + formulas);
  assert.equal(again.getWorksheet('Recipe materials').getCell('C6').numFmt, '#,##0', '10 is shown as 10, not as "10."');
  const dishes = again.getWorksheet('Dishes'), texts = [];
  dishes.eachRow(r => texts.push(r.getCell(1).value));
  assert.ok(texts.includes('=SECRET & CO'), 'a name that starts with = stays a text');
  assert.ok(dishes.autoFilter);
  assert.equal(again.getWorksheet('Labour 12 Dec').pageSetup.orientation, 'landscape');
});

test('PDF: pages with the numbers; a long list goes on with its titles again', () => {
  const report = Report.make(data, ALL), text = s => '<' + Buffer.from(s, 'latin1').toString('hex') + '>';
  const pdf = Buffer.from(Files.pdf(report.sections, 'note', 'title')).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4') && pdf.trimEnd().endsWith('%%EOF'));
  assert.equal(pdf.match(/\/Type \/Page /g).length, 6);
  assert.ok(pdf.includes(text('(50%)')) && pdf.includes(text('0.15')), 'the percentage and the cost');
  const many = Object.assign({}, report.sections[4], { rows: Array.from({ length: 200 }, () => report.sections[4].rows[0]) });
  const long = Buffer.from(Files.pdf([many], 'note', 'title')).toString('latin1'), pages = long.match(/\/Type \/Page /g).length;
  assert.ok(pages > 3);
  assert.equal(long.split(text('Pack price')).length - 1, pages);
  assert.ok(long.includes(text(`Page ${pages} of ${pages}`)));
});

test('one recipe alone', () => {
  const r = Report.make(data, Object.assign({}, ALL, { what: ['recipes'], recipe: 'r1' }));
  assert.equal(r.sections.length, 1);
  assert.equal(r.sections[0].title, 'Recipe: WHITE RICE');
  assert.equal(r.sections[0].rows.length, 3);
});
