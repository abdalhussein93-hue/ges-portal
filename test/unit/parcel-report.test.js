'use strict';
/** The downloaded files of Parcel Orders: the tables, the Excel formulas and the PDF (invented companies and numbers). */
const test = require('node:test');
const assert = require('node:assert/strict');
const Parcel = require('../../src/domain/parcel');
const Report = require('../../public/apps/parcel/parcel-report');
const Files = require('../../public/shared/table-files');
const ExcelJS = require('../../public/shared/exceljs-min.js');

const camp = { n: { 'ALPHA CO': { Senior: 4, Worker: 6 }, '=BETA & CO': { Worker: 5 } }, none: 2 };
const orders = { 'ALPHA CO': { name: 'ALPHA CO', n: { Senior: 1, Worker: 3 } }, '=BETA & CO': { name: '=BETA & CO', n: { Worker: 6 }, why: 'Two visitors' } };
const dining = [{ company: 'ALPHA CO', n: 5 }, { company: '=BETA & CO', n: 1 }, { company: 'Gamma', n: 3 }, { company: '', n: 1 }];
const meal = (id, x) => Object.assign({ id, name: id, kept: null }, Parcel.compare(Object.assign({ camp, orders, dining, links: {} }, x)));
const VIEW = { day: '2026-03-10', categories: ['Senior', 'Junior', 'Worker'], meals: [meal('Lunch'), meal('Dinner', { orders: {}, dining: [], camp: null }), meal('Supper', { orders: {}, dining: [] })] };
const MONTH = { month: '2026-02', categories: VIEW.categories, meals: [{ id: 'Lunch', name: 'Lunch' }, { id: 'Dinner', name: 'Dinner' }], list: [{ day: '2026-02-03', meal: 'Lunch', rows: VIEW.meals[0].rows }, { day: '2026-02-28', meal: 'Dinner', rows: VIEW.meals[0].rows }] };

/** Works out the simple formulas of these files (A1-B1-C1 and SUM), to compare them with the written results. */
function calculate(sheet, formula) {
  const value = a => { const v = sheet.getCell(a).value; return Number(v && typeof v === 'object' ? v.result : v) || 0; };
  const range = /^SUM\(([A-Z]+)(\d+):([A-Z]+)(\d+)\)$/.exec(formula);
  if (!range) { const [first, ...rest] = formula.split('-'); return rest.reduce((n, a) => n - value(a), value(first)); }
  let n = 0;
  for (let r = Number(range[2]); r <= Number(range[4]); r++) for (let c = sheet.getColumn(range[1]).number; c <= sheet.getColumn(range[3]).number; c++) n += value(sheet.getCell(r, c).address);
  return n;
}

test('parcel files: the day', () => {
  const [lunch, dinner, supper] = Report.day(VIEW, 'Test Camp');
  assert.deepEqual(lunch.columns.map(c => c.title), ['Company', 'Camp', 'Senior', 'Worker', 'Parcels', 'Came in', 'Left', 'Note'], 'only categories that were ordered');
  const values = r => r.cells.map(c => (c !== null && typeof c === 'object' ? c.v : c));
  assert.deepEqual(values(lunch.rows[0]), ['=BETA & CO', 5, 0, 6, 6, 1, -2, 'The order is larger than the company. Reason: Two visitors']);
  assert.deepEqual(values(lunch.rows[1]).slice(0, 7), ['ALPHA CO', 10, 1, 3, 4, 5, 1]);
  assert.deepEqual(values(lunch.rows[2]), ['Total', 15, 1, 9, 10, 6, -1, null]);
  assert.ok(lunch.lines.some(l => l.includes('Gamma 3')) && lunch.lines.some(l => l.includes('no company: 1')));
  assert.ok(dinner.lines.some(l => l.includes('nothing is compared')));
  assert.equal(supper.rows.length, 3);
});

test('parcel files: a reason in Arabic is in the Excel file, and the PDF says so', () => {
  const view = { day: VIEW.day, categories: VIEW.categories, meals: [meal('Lunch', { orders: { 'ALPHA CO': { name: 'ALPHA CO', n: { Worker: 12 }, why: 'زوار من المكتب' } } })] };
  const note = pdf => Report.day(view, 'Test Camp', pdf)[0].rows[1].cells.at(-1);
  assert.match(note(false), /Reason: زوار من المكتب$/);
  assert.match(note(true), /The reason is in the Excel file\.$/);
  assert.ok(!Report.day(VIEW, 'Test Camp', true).some(s => /[^\u0000-\u00ff]/.test(JSON.stringify(s))), 'only letters a PDF can show');
});

test('parcel files: the month', () => {
  const [month, days, below] = Report.month(MONTH, 'Test Camp');
  assert.deepEqual(month.columns.map(c => c.title), ['Company', 'Lunch', 'Dinner', 'All parcels', 'Senior', 'Worker', 'Came in', 'Meals below zero']);
  assert.equal(days.columns.length, 1 + 28 + 1, 'every day of February');
  assert.equal(below.rows.length, 2);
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
