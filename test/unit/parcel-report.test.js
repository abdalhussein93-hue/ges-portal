'use strict';
/** The downloaded files of Parcel Orders: the tables, the Excel formulas and the PDF (invented companies and numbers). */
const test = require('node:test');
const assert = require('node:assert/strict');
const Parcel = require('../../src/domain/parcel');
const Report = require('../../public/apps/parcel/parcel-report');
const Files = require('../../public/shared/table-files');
const ExcelJS = require('../../public/shared/exceljs-min.js');

const camp = { n: { 'ALPHA CO': { 'Super Senior': 1, Senior: 3, Worker: 6, Special: 2 }, '=BETA & CO': { Worker: 5 } }, none: 2 };
const orders = { 'ALPHA CO': { name: 'ALPHA CO', n: { Senior: 1, Worker: 3 } }, '=BETA & CO': { name: '=BETA & CO', n: { Worker: 6 }, why: 'Two visitors' } };
const dining = [{ company: 'ALPHA CO', hall: 'S', n: 4 }, { company: 'ALPHA CO', hall: 'W', n: 1 }, { company: 'ALPHA CO', hall: 'X', n: 1 }, { company: '=BETA & CO', hall: 'W', n: 1 }, { company: 'Gamma', hall: 'W', n: 3 }, { company: '', hall: 'W', n: 1 }];
const halls = { S: ['Senior', 'Super Senior'], W: ['Worker'], X: [] }, categories = ['Super Senior', 'Senior', 'Junior', 'Worker', 'Special'];
const meal = (id, x) => Object.assign({ id, name: id, kept: null }, Parcel.compare(Object.assign({ camp, orders, dining, links: {}, halls, categories }, x)));
const VIEW = { day: '2026-03-10', categories, meals: [meal('Lunch'), meal('Dinner', { orders: {}, dining: [], camp: null }), meal('Supper', { orders: {}, dining: [] })] };
const MONTH = { month: '2026-02', categories: VIEW.categories, meals: [{ id: 'Lunch', name: 'Lunch' }, { id: 'Dinner', name: 'Dinner' }], list: [{ day: '2026-02-03', meal: 'Lunch', rows: VIEW.meals[0].rows }, { day: '2026-02-28', meal: 'Dinner', rows: VIEW.meals[0].rows }] };

/** Works out the formulas of these files (A1+B1-C1, SUM and SUMIF), to compare them with the written results. */
function calculate(sheet, formula) {
  const value = a => { const v = sheet.getCell(a).value; return Number(v && typeof v === 'object' ? v.result : v) || 0; };
  const all = /^SUMIF\(([A-Z]+)(\d+):[A-Z]+(\d+),"All",([A-Z]+)\d+:[A-Z]+\d+\)$/.exec(formula);
  if (all) { let n = 0; for (let r = Number(all[2]); r <= Number(all[3]); r++) if (sheet.getCell(all[1] + r).value === 'All') n += value(all[4] + r); return n; }
  const range = /^SUM\(([A-Z]+)(\d+):([A-Z]+)(\d+)\)$/.exec(formula);
  if (!range) { assert.match(formula, /^[A-Z]+\d+([+-][A-Z]+\d+)+$/); return formula.match(/[+-]?[A-Z]+\d+/g).reduce((n, a) => n + (a[0] === '-' ? -1 : 1) * value(a.replace(/^[+-]/, '')), 0); }
  let n = 0;
  for (let r = Number(range[2]); r <= Number(range[4]); r++) for (let c = sheet.getColumn(range[1]).number; c <= sheet.getColumn(range[3]).number; c++) n += value(sheet.getCell(r, c).address);
  return n;
}

test('parcel files: the day', () => {
  const [lunch, dinner, supper] = Report.day(VIEW, 'Test Camp');
  assert.deepEqual(lunch.columns.map(c => c.title), ['Company', 'Category', 'Camp', 'Parcels', 'Came in', 'Left', 'Note']);
  const values = r => r.cells.map(c => (c !== null && typeof c === 'object' ? c.v : c));
  assert.deepEqual(lunch.rows.map(values), [
    ['=BETA & CO', 'All', 5, 6, 1, -2, 'Reason: Two visitors'],
    ['=BETA & CO', 'Worker', 5, 6, 1, -2, '6 parcels ordered, 5 in the camp.'],
    ['ALPHA CO', 'All', 12, 4, 6, 2, ''],
    ['ALPHA CO', 'Super Senior', 1, 0, 4, -1, '1 took a parcel and also came in, or Camp Management is not up to date.'],
    ['ALPHA CO', 'Senior', 3, 1, 'with Super Senior', null, ''],
    ['ALPHA CO', 'Worker', 6, 3, 1, 2, ''],
    ['ALPHA CO', 'Special', 2, 0, 'no hall', null, ''],
    ['ALPHA CO', 'Other halls', null, null, 1, null, ''],
    ['Total', null, 17, 10, 7, 0, null],
  ]);
  assert.ok(lunch.rows[2].cells[5].mark, 'the company is marked although its total is fine');
  assert.ok(lunch.lines.some(l => l.includes('Gamma 3')) && lunch.lines.some(l => l.includes('no company: 1')));
  assert.ok(dinner.lines.some(l => l.includes('nothing is compared')));
  assert.equal(supper.rows.length, 2 + 5 + 1, 'without orders and entries the people of the camp are still there');
});

test('parcel files: a reason in Arabic is in the Excel file, and the PDF says so', () => {
  const view = { day: VIEW.day, categories: VIEW.categories, meals: [meal('Lunch', { orders: { 'ALPHA CO': { name: 'ALPHA CO', n: { Worker: 12 }, why: 'زوار من المكتب' } } })] };
  const note = pdf => Report.day(view, 'Test Camp', pdf)[0].rows.find(r => r.cells[0].v === 'ALPHA CO').cells.at(-1);
  assert.match(note(false), /Reason: زوار من المكتب$/);
  assert.match(note(true), /The reason is in the Excel file\.$/);
  assert.ok(!Report.day(VIEW, 'Test Camp', true).some(s => /[^\u0000-\u00ff]/.test(JSON.stringify(s))), 'only letters a PDF can show');
});

test('parcel files: the month', () => {
  const [month, days, below] = Report.month(MONTH, 'Test Camp');
  assert.deepEqual(month.columns.map(c => c.title), ['Company', 'Category', 'Lunch', 'Dinner', 'All parcels', 'Came in', 'Meals below zero']);
  const values = r => r.cells.map(c => (c !== null && typeof c === 'object' ? c.v : c));
  assert.deepEqual(month.rows.slice(2, 6).map(values), [['ALPHA CO', 'All', 4, 4, 8, 12, 2], ['ALPHA CO', 'Super Senior', 0, 0, 0, 8, 2], ['ALPHA CO', 'Senior', 1, 1, 2, 'with Super Senior', null], ['ALPHA CO', 'Worker', 3, 3, 6, 2, 0]]);
  assert.deepEqual(values(month.rows.at(-1)), ['Total', null, 10, 10, 20, 14, 4]);
  assert.equal(days.columns.length, 1 + 28 + 1, 'every day of February');
  assert.deepEqual(below.rows.map(r => [values(r)[2], values(r)[3], values(r)[7]]), [['=BETA & CO', 'Worker', -2], ['ALPHA CO', 'Super Senior + Senior', -1], ['=BETA & CO', 'Worker', -2], ['ALPHA CO', 'Super Senior + Senior', -1]]);
  assert.equal(Report.month({ month: '2026-02', categories: [], meals: [], list: [] }, 'C').length, 3, 'an empty month is a file too');
});

test('parcel files: every Excel formula gives the number that is written', async () => {
  for (const sections of [Report.day(VIEW, 'Test Camp'), Report.month(MONTH, 'Test Camp')]) {
    const data = await Files.excel(ExcelJS, sections, 'Made by Test & Co', 'brown').xlsx.writeBuffer();
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(data);
    assert.equal(book.worksheets.length, sections.length);
    let formulas = 0;
    book.worksheets.forEach(sheet => sheet.eachRow(row => row.eachCell(cell => {
      if (!cell.formula) { assert.ok(!(cell.value && cell.value.formula), 'a company name is never a formula'); return; }
      formulas++;
      assert.equal(calculate(sheet, cell.formula), cell.result || 0, `${sheet.name} ${cell.address}: ${cell.formula}`);
    })));
    assert.ok(formulas > 10);
  }
});

test('parcel files: the PDF is complete, also without rows', () => {
  for (const sections of [Report.day(VIEW, 'Test Camp'), Report.month(MONTH, 'Test Camp'), Report.month({ month: '2026-02', categories: [], meals: [], list: [] }, 'C')]) {
    const text = Buffer.from(Files.pdf(sections, 'Made by Test', 'Parcel Orders', 'brown')).toString('latin1');
    assert.ok(text.startsWith('%PDF-') && text.trimEnd().endsWith('%%EOF'));
    assert.ok(!/NaN|undefined/.test(text));
  }
});
