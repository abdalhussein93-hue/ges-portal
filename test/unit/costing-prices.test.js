'use strict';
/** Daily Costing price files: reading the headings and the packing of a supplier price list. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../public/shared/costing-prices.js');

test('the price of a whole carton is recognised from its packing', () => {
  assert.equal(P.piecesIn('CTN 24 TIN X 425 GMS'), 24);
  assert.equal(P.piecesIn('C/S 12.00 PKT'), 12);
  assert.equal(P.piecesIn('C/S 60X200 GM'), 60);
  assert.equal(P.piecesIn('CTN 6X500 GM'), 6);
  assert.equal(P.piecesIn('CTN 1,000 NOS'), 1000);
  assert.equal(P.piecesIn('DOZ 12 NOS'), 12);
  assert.equal(P.piecesIn('OUT 10 PKT'), 10);
});

test('single units and packs of one are not cartons', () => {
  for (const s of ['KG KG', 'TIN 185 GMS', 'NOS NOS', 'C/S 1X10 KG', 'BAG 25 KG', 'PKT 480 GMS', '', 'CAN 1X10 PKT X 100 PCS']) {
    assert.equal(P.piecesIn(s), 1, s);
  }
});

test('the heading row gives the code, price, description and both packing columns', () => {
  const rows = [['NOVEMBAR-26'], ['Item Ref', 'Description ', 'Packing\r\n', '', 'Avg\r\ncost'], ['03020302001', 'BEEF BURGER', 'CTN', '1X5 KG', '45']];
  assert.deepEqual(P.columns(rows), { head: 1, ref: 0, price: 4, desc: 1, pack: [2, 3] });
  assert.equal(P.columns([['a', 'b'], ['1', '2']]), null, 'no headings: the file is refused');
});

test('CSV cells, with quotes', () => {
  assert.deepEqual(P.readCsv('ref,price\n"0101",1.5\n"a,b","x""y"'), [['ref', 'price'], ['0101', '1.5'], ['a,b', 'x"y']]);
});

test('how far apart two prices are', () => {
  assert.equal(P.apart(2, 4), 2);
  assert.equal(P.apart(4, 2), 2);
  assert.equal(P.apart(0, 2), Infinity);
});
