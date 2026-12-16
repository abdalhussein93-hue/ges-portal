'use strict';
/** The rules of Assets (the same as the Excel register), the barcode, the QR code and the files. Invented data only. */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const A = require('../../src/domain/assets');
const F = require('../../public/apps/assets/assets-print');
const ExcelJS = require('../../public/shared/exceljs-min.js');

const at = { by: 'Test', byUser: 'test', at: '2026-01-01T00:00:00Z' };
function sample() {
  return {
    version: 1, groups: ['Kitchen & Dining', 'Other'],
    lists: { L1: { name: 'Test Kitchen', code: 'TKT', category: 'KITCHEN', desc: '', group: 'Kitchen & Dining' }, L2: { name: 'Test Store', code: 'TST', category: 'STORE', desc: '', group: 'Other' } },
    sites: { S1: { name: 'Site One', notes: '' }, S2: { name: 'Old Site', notes: '', off: true } },
    words: { damageTypes: ['Broken'], damageActions: ['Repair'] },
    items: {
      a1: { list: 'L1', tag: 'GES-TKT-001', desc: 'TEST POT', reg: 10, found: null, ver: 1, added: at },
      a2: { list: 'L1', tag: 'GES-TKT-002', desc: 'TEST PAN', reg: 5, found: 4, ver: 1, added: at },
      a3: { list: 'L2', tag: 'GES-TST-007', desc: 'TEST SHELF', reg: null, found: null, ver: 1, added: at },
      a4: { list: 'L2', tag: '', desc: 'NO TAG', reg: 1, found: null, ver: 1, added: at },
    },
    moves: {
      m1: { k: 'transfer', date: '2026-01-02', item: 'a1', qty: 3, party: 'Site One', doc: 'TR-0007', added: at },
      m2: { k: 'damage', date: '2026-01-03', item: 'a1', qty: 1, type: 'Broken', doc: 'DR-0001', added: at },
      m3: { k: 'receive', date: '2026-01-04', item: 'a2', qty: 2, party: 'Supplier', doc: 'DN-0001', added: at },
      m4: { k: 'transfer', date: '2026-01-05', item: 'a2', qty: 6, party: 'Site One', doc: 'TR-0008', added: at },
      m5: { k: 'transfer', date: '2026-01-06', item: 'a2', qty: 1, party: 'Site One', doc: 'TR-0009', added: at, off: { by: 'x', why: 'wrong' } },
    },
  };
}

test('stock and status follow the Excel', () => {
  const s = A.stock(sample());
  assert.deepEqual([s.a1.in, s.a1.transferred, s.a1.damaged, s.a1.current, s.a1.status], [10, 3, 1, 6, 'Partly Damaged']);
  assert.deepEqual([s.a2.in, s.a2.current, s.a2.status], [6, 0, 'Fully Moved'], 'Qty Found is used before Qty per Register; a cancelled transfer is not counted');
  assert.equal(s.a3.status, 'Qty missing');
  assert.equal(s.a4.status, '⚠ No Asset ID');
  assert.equal(s.a4.check, true);
  const d = sample(); d.items.a3.tag = 'GES-TKT-001';
  assert.equal(A.stock(d).a1.status, '⚠ Duplicate ID');
  d.items.a3.off = at;
  assert.equal(A.stock(d).a1.status, 'Partly Damaged', 'a retired item keeps no ID busy');
  d.moves.m6 = { k: 'transfer', date: '2026-01-07', item: 'a1', qty: 9, party: 'Site One', doc: 'X' };
  assert.equal(A.stock(d).a1.status, '⚠ Over-issued');
  const t = A.totals(sample());
  assert.deepEqual([t.L1.items, t.L1.qty, t.all.items, t.all.check], [2, 6, 4, 1]);
});

test('asset IDs, document numbers and scanned codes', () => {
  const d = sample();
  assert.equal(A.nextTag(d, 'L1'), 'GES-TKT-003');
  assert.equal(A.nextTag(d, 'L2'), 'GES-TST-008');
  assert.equal(A.nextDoc(d, 'transfer'), 'TR-0010', 'one more than the highest, cancelled ones too');
  assert.equal(A.nextDoc(d, 'receive'), 'DN-0002');
  assert.equal(A.findTag(d, ' ges-tkt-002 ').id, 'a2');
  assert.equal(A.tagFromCode('https://portal.example/assets/#a=GES-TKT-002'), 'GES-TKT-002');
  assert.equal(A.tagFromCode('GES-TKT-002'), 'GES-TKT-002');
});

test('items and movements are checked', () => {
  assert.match(A.cleanItem({ desc: '' }).problem, /description/);
  assert.match(A.cleanItem({ desc: 'X', reg: '-1' }).problem, /Qty per Register/);
  assert.match(A.cleanItem({ desc: 'X', cond: 'Shiny' }).problem, /Condition/);
  assert.equal(A.cleanItem({ desc: ' a  b ', cond: 'good', reg: '1,200' }).item.cond, 'Good');
  assert.equal(A.cleanItem({ desc: 'X', reg: '1,200' }).item.reg, 1200);
  const d = sample(), base = { k: 'transfer', date: '2026-01-10', doc: 'TR-0100', party: 'site one', lines: [{ item: 'a1', qty: 2 }] };
  const ok = A.cleanMoves(base, d, '2026-01-10');
  assert.equal(ok.moves[0].party, 'Site One');
  assert.match(A.cleanMoves(Object.assign({}, base, { lines: [{ item: 'a1', qty: 4 }, { item: 'a1', qty: 3 }] }), d, '2026-01-10').problem, /only 6 in stock/);
  assert.match(A.cleanMoves(Object.assign({}, base, { party: 'Old Site' }), d, '2026-01-10').problem, /site/);
  assert.match(A.cleanMoves(Object.assign({}, base, { date: '2026-01-11' }), d, '2026-01-10').problem, /future/);
  assert.match(A.cleanMoves(Object.assign({}, base, { lines: [{ item: 'a3', qty: 1 }] }), d, '2026-01-10').problem, /no quantity/);
  assert.match(A.cleanMoves({ k: 'damage', date: '2026-01-10', doc: 'D', type: 'Lost', lines: [{ item: 'a1', qty: 1 }] }, d).problem, /damage type/);
  assert.equal(A.cleanMoves({ k: 'receive', date: '2026-01-10', doc: 'DN-1', party: 'Supplier', lines: [{ item: 'a3', qty: 5 }] }, d).moves[0].qty, 5, 'receiving needs no stock');
  assert.match(A.cleanList({ name: 'Test Store', code: 'NEW' }, d).problem, /already/);
  assert.match(A.cleanList({ name: 'New', code: 'TKT' }, d).problem, /used/);
});

test('physical verification: lines, closing, and the stock after a count', () => {
  const d = sample();
  // a1: register 10, transferred 3 (2 Jan), damaged 1 (3 Jan) -> 6
  assert.match(A.cleanCountLine({ found: '' }).problem, /quantity found/);
  assert.match(A.cleanCountLine({ found: '2', seen: 'No' }).problem, /Seen is No/);
  assert.equal(A.cleanCountLine({ seen: 'No' }).line.found, 0);
  assert.match(A.cleanCountLine({ found: '1', cond: 'Shiny' }).problem, /Condition/);
  assert.equal(A.cleanCountLine({ found: '1', exc: 'not found' }).line.exc, 'Not Found');
  const head = A.cleanCountHead({ date: '2026-01-10', cutoff: '2026-01-10', verifier: 'Test V', lists: ['L1'] }, d, '2026-01-10');
  assert.deepEqual(head.scope, ['a1', 'a2']);
  assert.match(A.cleanCountHead({ date: '2026-01-10', cutoff: '2026-01-11', verifier: 'X' }, d).problem, /cut-off/);
  assert.match(A.cleanCountHead({ date: '2026-01-10', verifier: 'X', loc: 'Moon' }, d).problem, /No assets/);
  d.counts = { c1: Object.assign({}, head.head, { status: 'open', scope: head.scope, lines: { a1: Object.assign(A.cleanCountLine({ found: '5', cond: 'Fair' }).line, { by: at }) } }) };
  const rows = A.countRows(d, 'c1');
  assert.deepEqual(rows.map(r => [r.id, r.expected, r.line ? r.line.found : null, r.diff, r.problem]), [['a1', 6, 5, -1, true], ['a2', 0, null, null, false]]);
  const plan = A.closePlan(d, 'c1', at);
  assert.deepEqual(plan.notFound, ['a2']);
  assert.equal(plan.items.a1.found, 5);
  assert.deepEqual(plan.items.a1.verified, { count: 'c1', date: '2026-01-10', found: 5 });
  assert.equal(plan.items.a2.exc, 'Not Found');
  assert.deepEqual(plan.changes, [{ id: 'a1', from: 6, to: 5 }], 'not found: the quantity is not changed');
  // after closing: what was found, plus only the movements after the cut-off (the old transfer is not taken again)
  d.items = Object.assign({}, d.items, plan.items);
  let s = A.stock(d);
  assert.equal(s.a1.current, 5);
  assert.equal(s.a2.check, true, 'Not Found is to check');
  d.moves.m9 = { k: 'transfer', date: '2026-01-11', item: 'a1', qty: 2, party: 'Site One', doc: 'TR-9' };
  assert.equal(A.stock(d).a1.current, 3);
  assert.match(A.cleanMoves({ k: 'transfer', date: '2026-01-10', doc: 'X', party: 'Site One', lines: [{ item: 'a1', qty: 1 }] }, d, '2026-01-12').problem, /counted/);
  d.counts.c1.status = 'closed';
  assert.match(A.cleanCountHead({ date: '2026-01-10', verifier: 'X' }, d, '2026-01-12').problem, /later cut-off/);
  const pdf = Buffer.from(F.countPdf(d, 'c1', 'all', null)).toString('latin1');
  assert.match(pdf, /^%PDF-1\.4/);
  assert.match(pdf, /MediaBox \[0 0 841\.89 595\.28\]/);
  assert.throws(() => F.countPdf(d, 'zz', 'all', null), /not there/);
});

test('Code 128: the check symbol and the widths', () => {
  const w = A.code128('GES-TKT-001');
  assert.equal(w.length, (11 + 3) * 6 + 1, 'start, 11 letters, check, stop (7 widths)');
  assert.equal(w.reduce((s, k) => s + k, 0), (11 + 2) * 11 + 13, 'every symbol is 11 modules, the stop 13');
  for (let i = 0; i < 13; i++) assert.equal(w.slice(i * 6, i * 6 + 6).reduce((s, k) => s + k, 0), 11, `symbol ${i}`);
  // every one of the 107 symbols: 3 bars and 3 spaces of 11 modules (the bars even: 2, 4, 6 or 8)
  for (let c = 32; c < 127; c++) {
    const one = A.code128(String.fromCharCode(c)).slice(6, 12);
    assert.equal(one.reduce((s, k) => s + k, 0), 11, `letter ${c}`);
    assert.equal((one[0] + one[2] + one[4]) % 2, 0, `bars of letter ${c}`);
  }
  // the same bars as JsBarcode (CODE128B), the library of Dining Halls
  assert.equal(A.code128('GES-KUT-001').map((k, i) => (i % 2 ? '0' : '1').repeat(k)).join(''),
    '110100100001101000100010001101000110111010001001101110010110001110110111011101101110001010011011100100111011001001110110010011100110111011110101100011101011');
  assert.throws(() => A.code128('Ä'), /barcode/);
});

test('QR code, notes and labels as PDF', () => {
  const q = F.qrOf('https://portal.example/assets/#a=GES-TKT-001');
  assert.ok(q.size >= 25 && q.dark(0, 0) && q.dark(6, 6) && !q.dark(7, 7), 'the finder patterns');
  const d = sample();
  const note = Buffer.from(F.note(d, 'transfer', 'TR-0007', null)).toString('latin1');
  assert.match(note, /^%PDF-1\.4/);
  assert.match(note, /%%EOF\n$/);
  assert.ok(note.includes(Buffer.from('GES-TKT-001').toString('hex').toUpperCase()) || note.toLowerCase().includes(Buffer.from('GES-TKT-001').toString('hex')));
  assert.throws(() => F.note(d, 'transfer', 'TR-0009', null), /no transfer/, 'a cancelled document has no lines');
  const logo = F.readPng(require('fs').readFileSync(path.join(__dirname, '../../public/apps/assets/logo.png')));
  assert.ok(logo.w > 10 && logo.h > 10 && logo.data.length > 100);
  assert.match(Buffer.from(F.note(d, 'damage', 'DR-0001', logo)).toString('latin1'), /\/Subtype \/Image/);
  const sheet = Buffer.from(F.labels(d, [{ item: 'a1', copies: 30 }, { item: 'a4' }], 'a4', 'https://x/assets/#a=')).toString('latin1');
  assert.match(sheet, /\/Count 2 /, '30 labels: two A4 sheets; the item without an ID is left out');
  const roll = Buffer.from(F.labels(d, [{ item: 'a1', copies: 2 }], 'roll', 'https://x/assets/#a=')).toString('latin1');
  assert.match(roll, /\/Count 2 /);
  assert.match(roll, /MediaBox \[0 0 198\.43 104\.88\]/, '70 x 37 mm');
  assert.throws(() => F.labels(d, [{ item: 'a4' }], 'a4', ''), /asset ID/);
});

test('the Excel register is read, and written back', async () => {
  // an invented workbook in the layout of the GES register
  const book = new ExcelJS.Workbook(), setup = book.addWorksheet('Setup');
  setup.getCell('A5').value = 'List (sheet tab name)';
  setup.getRow(6).values = ['Test Kitchen', 'TKT', 'KITCHEN', 'pots', , , , , 'Kitchen & Dining', 'Site One', 'note', , 'Broken', , 'Repair', , 'Kitchen & Dining'];
  setup.getRow(7).values = ['Ghost List', 'GHO', 'X', '', , , , , 'Other', 'Site Two'];
  const sheet = book.addWorksheet('Test Kitchen');
  sheet.getRow(6).values = [1, 'GES-TKT-001', 'TEST POT', 'KITCHEN', '', '', '', 'Store', '', 10, '', 'Yes', 'Good'];
  sheet.getRow(7).values = [2, 'GES-TKT-001', 'TEST POT AGAIN', 'KITCHEN', '', '', '', '', '', 2];
  sheet.getRow(8).values = [3, 'GES-TKT-002', 'TEST LID', 'KITCHEN', '', '', '', '', '', { formula: 'A1', result: 4 }, '', '', 'Shiny'];
  const tr = book.addWorksheet('Transfers');
  tr.getRow(5).values = [1, new Date('2026-01-02T00:00:00Z'), 'Test Kitchen', 'GES-TKT-001 | TEST POT', 'GES-TKT-001', , , , 3, 'New Site', 'A', 'B', 'TR-1', ''];
  tr.getRow(6).values = [2, new Date('2026-01-03T00:00:00Z'), 'Test Kitchen', 'GES-TKT-009 | ?', 'GES-TKT-009', , , , 1, 'Site One', '', '', '', ''];
  tr.getRow(7).values = [3, new Date('2026-01-04T00:00:00Z'), 'Test Kitchen', 'GES-TKT-001 | TEST POT', 'GES-TKT-001', , , , 20, 'Site One', '', '', '', ''];
  const file = A.readRegister(book);
  assert.equal(file.lists.length, 2);
  assert.equal(file.items.length, 3);
  const built = A.buildRegister(JSON.parse(JSON.stringify(file)), at);
  assert.equal(built.counts.items, 1, 'the second GES-TKT-001 and the bad condition are left out');
  assert.equal(built.counts.moves, 2, 'the unknown item is left out');
  const texts = built.problems.map(p => `${p.sheet} ${p.row}: ${p.text}`).join('\n');
  assert.match(texts, /Ghost List 0: The sheet of this list is missing/);
  assert.match(texts, /Test Kitchen 7: GES-TKT-001 is used twice/);
  assert.match(texts, /Test Kitchen 8: Condition/);
  assert.match(texts, /Transfers 6: GES-TKT-009: the item is not in the register/);
  assert.match(texts, /Transfers 7: GES-TKT-001: more than was in stock \(7\)/);
  assert.ok(Object.values(built.doc.sites).some(s => s.name === 'New Site'), 'a site used on a transfer is added');
  assert.equal(A.stock(built.doc).a1.status, '⚠ Over-issued');
  assert.equal(A.readRegister(new ExcelJS.Workbook()).problems[0].sheet, 'Setup');

  const out = F.excel(ExcelJS, sample()), buffer = await out.xlsx.writeBuffer(), back = new ExcelJS.Workbook();
  await back.xlsx.load(buffer);
  assert.deepEqual(back.worksheets.map(w => w.name), ['Summary', 'Register', 'Transfers', 'Receiving', 'Damage', 'Sites']);
  assert.equal(back.getWorksheet('Register').rowCount, 5);
  assert.equal(back.getWorksheet('Transfers').rowCount, 4);
  assert.equal(back.getWorksheet('Register').getRow(2).getCell(2).value, 'GES-TKT-001');
});
