'use strict';
/** Room Finder rules (domain/rooms.js). Invented data only. */
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../src/domain/rooms');

/** The first bytes of a PNG of the given size. */
function pngHead(w, h) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}

test('typed and written numbers match without spaces, dashes or case', () => {
  assert.equal(R.key(' b1 - 10 '), 'B110');
  assert.equal(R.key('B1-10'), R.key('b1 10'));
  assert.equal(R.key(null), '');
});

test('a box must lie on the picture and be big enough to point at', () => {
  assert.deepEqual(R.cleanBox({ x: 0.1, y: 0.2, w: 0.05, h: 0.04 }), { x: 0.1, y: 0.2, w: 0.05, h: 0.04 });
  assert.deepEqual(R.cleanBox({ x: '0.1234567891', y: 0, w: 0.01, h: 0.01 }), { x: 0.123457, y: 0, w: 0.01, h: 0.01 });
  assert.equal(R.cleanBox({ x: -0.1, y: 0, w: 0.1, h: 0.1 }), null, 'outside on the left');
  assert.equal(R.cleanBox({ x: 0.95, y: 0, w: 0.1, h: 0.1 }), null, 'outside on the right');
  assert.equal(R.cleanBox({ x: 0, y: 0, w: 0.0001, h: 0.1 }), null, 'too thin');
  assert.equal(R.cleanBox({ x: 0, y: 0, w: 'a', h: 0.1 }), null);
  assert.equal(R.cleanBox([0, 0, 1, 1]), null);
  assert.equal(R.cleanBox(null), null);
});

test('landmark names', () => {
  assert.equal(R.nameProblem('Main gate'), null);
  assert.match(R.nameProblem('  '), /Write/);
  assert.match(R.nameProblem('x'.repeat(61)), /at most 60/);
  assert.match(R.nameProblem('<b>Gate</b>'), /cannot contain/);
});

test('the rooms of one camp come from Camp Management, without the people in them', () => {
  const doc = {
    campData: {
      A: { rooms: { 'A-2': { number: 'A-2', category: 'Senior', beds: [{ name: 'Test Person' }] }, 'A-10': { number: 'A-10' } } },
      Z: { rooms: { 'Z-1': { number: 'Z-1' } } },
      _profit: { rooms: { x: {} } },
      Q: 'not a block',
    },
    BLOCKS_META: { A: { name: 'Block A' }, Z: { name: 'Block Z', camp: 'Test Camp Two' } },
  };
  const gv = R.campRooms(doc, 'Global Village');
  assert.deepEqual(gv.map(x => x.n), ['A-2', 'A-10'], 'numbers in natural order, other camps and _keys left out');
  assert.deepEqual(gv[0], { b: 'A', block: 'Block A', r: 'A-2', n: 'A-2', cat: 'Senior' });
  assert.ok(!JSON.stringify(gv).includes('Test Person'));
  assert.deepEqual(R.campRooms(doc, 'Test Camp Two').map(x => x.r), ['Z-1']);
  assert.deepEqual(R.campRooms(null, 'Global Village'), []);
});

test('search: the same number first, then numbers that start with it, then that contain it', () => {
  const list = [
    { id: 'p1', r: 'B1-10', n: 'B1-10', block: 'Block B1' },
    { id: 'p2', r: 'B1-100', n: 'B1-100', block: 'Block B1' },
    { id: 'p3', r: 'C-B110', n: 'CB110', block: 'Block C' },
    { id: 'p4', r: 'B1-1', n: 'B1-1', block: 'Block B1' },
  ];
  assert.deepEqual(R.search(list, 'b1 10').map(p => p.id), ['p1', 'p2', 'p3']);
  assert.deepEqual(R.search(list, 'B1-1').map(p => p.id), ['p4', 'p1', 'p2', 'p3']);
  assert.deepEqual(R.search(list, 'block b1').map(p => p.id), ['p4', 'p1', 'p2'], 'a block name finds its rooms');
  assert.deepEqual(R.search(list, '  '), []);
  assert.equal(R.search(list, 'B', 2).length, 2);
});

test('the nearest landmark', () => {
  const marks = [{ name: 'Gate', x: 0, y: 0, w: 0.1, h: 0.1 }, { name: 'Dining', x: 0.6, y: 0.6, w: 0.1, h: 0.1 }];
  assert.equal(R.nearestMark({ x: 0.5, y: 0.55, w: 0.05, h: 0.05 }, marks).name, 'Dining');
  assert.equal(R.nearestMark({ x: 0.5, y: 0.5, w: 0.05, h: 0.05 }, []), null);
});

test('the kind and size of a picture from its first bytes', () => {
  assert.deepEqual(R.imageInfo(pngHead(1200, 800)), { type: 'image/png', w: 1200, h: 800 });
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(R.imageInfo(jpeg), { type: 'image/jpeg', w: 800, h: 600 });
  const webp = Buffer.alloc(32);
  webp.write('RIFF', 0, 'latin1'); webp.write('WEBPVP8X', 8, 'latin1');
  webp.writeUIntLE(1999, 24, 3); webp.writeUIntLE(999, 27, 3);
  assert.deepEqual(R.imageInfo(webp), { type: 'image/webp', w: 2000, h: 1000 });
  assert.equal(R.imageInfo(Buffer.from('%PDF-1.7 this is not a picture at all......')), null);
  assert.equal(R.imageInfo(Buffer.alloc(5)), null);
});

test('the open search is closed until an Admin opens it', () => {
  assert.equal(R.isOpen({}), false);
  assert.equal(R.isOpen(null), false);
  assert.equal(R.isOpen({ settings: { open: 'yes' } }), false);
  assert.equal(R.isOpen({ settings: { open: true } }), true);
  assert.equal(R.isOpen({ settings: { open: false } }), false);
});
