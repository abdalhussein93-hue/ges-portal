'use strict';
/** The name tags of the Menu: what is written on the cards, how it fits, and the PDF. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const Tags = require('../../public/apps/menu/name-tags');

const read = f => new Uint8Array(fs.readFileSync(path.join(__dirname, '../../public/apps/menu', f)));
const art = Tags.art({ name: read('caladea-bold.ttf'), kind: read('carlito-bold.ttf'), logo: read('name-tag-logo.png') });
const row = (id, meal, first, label = '') => ({ id, meal, label, d: [first, '', '', '', '', '', ''] });

test('names in capitals become names for a card', () => {
  const same = { 'OATS W MILK': 'Oats with Milk', 'FRIED CHICKEN N RICE': 'Fried Chicken & Rice', 'BUTTER,JAM, HONEY AND NUTELLA': 'Butter, Jam, Honey and Nutella', '( MUTTON ) ALOO GOSHT': '(Mutton) Aloo Gosht',
    'CHICKEN BIRYANI/ VEG BIRYANI': 'Chicken Biryani / Veg Biryani', 'BBQ': 'BBQ', "CHEF'S SALAD": "Chef's Salad", 'W': 'W', 'CHICKEN 65': 'Chicken 65' };
  for (const [from, to] of Object.entries(same)) assert.equal(Tags.cardText(from), to);
});

test('the cards of a meal or a day: each dish once, with its section or its meal', () => {
  const rows = [row('b', 'breakfast', 'TEA', 'DRINKS'), row('l1', 'lunch', 'WHITE RICE', 'RICE'), row('l2', 'lunch', '^', 'RICE'), row('l3', 'lunch', '', 'SOUP'), row('d', 'dinner', 'WHITE RICE', 'RICE'), row('d2', 'dinner', 'DAL')];
  assert.deepEqual(Tags.cardsOf('c2', rows, 0, 'lunch'), [{ dish: 'WHITE RICE', kind: 'Rice', name: 'White Rice' }]);
  assert.deepEqual(Tags.cardsOf('c2', rows, 0, '').map(c => c.kind + ': ' + c.name), ['Drinks: Tea', 'Rice: White Rice', 'Dinner: Dal']);
  assert.equal(Tags.cardsOf('labour', rows, 0, 'lunch')[0].kind, 'Lunch', 'Labour has no sections');
  assert.deepEqual(Tags.cardsOf('c2', rows, 1, ''), []);
});

test('a name is never wider than the card, also a very long one', () => {
  assert.equal(Tags.fit('Tabbouleh', art.name).size, 20.5);
  assert.deepEqual(Tags.fit('Apple & Beetroot Salad', art.name).lines, ['Apple & Beetroot', 'Salad']);
  for (const name of ['Danish / Cruisan and Strudel Appel with Butter, Jam, Honey and Nutella', 'W'.repeat(90), 'Wwwwwwwwwwwwwwwwwwwwww '.repeat(4).trim(), 'A b '.repeat(22).trim()]) {
    const f = Tags.fit(name, art.name);
    assert.equal(f.lines.join(' '), name);
    assert.ok(f.lines.length <= 5, name);
    for (const l of f.lines) assert.ok(art.name.widthOf(l, f.size) <= 205.01, name);
  }
});

test('what cannot be printed is said', () => {
  assert.equal(Tags.problem({ kind: 'Salad', name: 'Niçoise' }), '');
  assert.match(Tags.problem({ kind: 'Salad', name: 'تبولة' }), /English/);
  assert.match(Tags.problem({ kind: '', name: 'x'.repeat(91) }), /too long/);
  assert.ok(Tags.problem({ kind: 'Salad', name: '' }));
});

test('text in the page is never code', () => {
  const svg = Tags.svg({ kind: 'a"b', name: '<script> & "x"' }, art);
  assert.ok(!svg.includes('<script>') && svg.includes('&lt;script&gt;') && svg.includes('aria-label="a&quot;b'));
});

test('PDF: A4 upright, 8 cards on a page, with the whole fonts inside', async () => {
  const cards = Array.from({ length: 17 }, (_, i) => ({ kind: 'Salad', name: 'Dish ' + i }));
  const pdf = Buffer.from(await Tags.pdf(cards, art, 'Name tags')).toString('latin1');
  assert.equal(pdf.match(/\/Type \/Page /g).length, 3);
  assert.equal(pdf.match(/\/MediaBox \[0 0 595\.28 841\.89\]/g).length, 3);
  for (let i = 0; i < 17; i++) assert.ok(pdf.includes('<' + Buffer.from('Dish ' + i).toString('hex') + '> Tj'));
  const at = pdf.indexOf('stream\n', pdf.indexOf('/Length1 ' + art.name.bytes.length)) + 7;
  assert.deepEqual(zlib.inflateSync(Buffer.from(pdf.slice(at, pdf.indexOf('\nendstream', at)), 'latin1')), Buffer.from(art.name.bytes));
  const start = Number(/startxref\n(\d+)/.exec(pdf)[1]);
  assert.equal(pdf.slice(start, start + 4), 'xref');
  pdf.slice(start).match(/\d{10} 00000 n/g).forEach((o, i) => assert.ok(pdf.startsWith(`${i + 1} 0 obj`, parseInt(o, 10)), 'object ' + (i + 1)));
});
