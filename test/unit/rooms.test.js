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

test('a walkway: 2 to 300 points on the picture, repeated points dropped', () => {
  assert.deepEqual(R.cleanPath([[0.1, 0.2], [0.1, 0.2], [0.5, 0.2]]), [[0.1, 0.2], [0.5, 0.2]]);
  assert.deepEqual(R.cleanPath([['0.1', '0.2'], [0.30000001, 0.4]]), [[0.1, 0.2], [0.3, 0.4]]);
  assert.equal(R.cleanPath([[0.1, 0.2]]), null);
  assert.equal(R.cleanPath([[0.1, 0.2], [0.1, 0.2]]), null, 'one point twice is not a walkway');
  assert.equal(R.cleanPath([[0.1, 0.2], [1.2, 0.2]]), null, 'off the picture');
  assert.equal(R.cleanPath([[0.1, 0.2], [0.3]]), null);
  assert.equal(R.cleanPath('x'), null);
  assert.equal(R.cleanPath(Array.from({ length: R.MAX_PATH_POINTS + 1 }, (_, i) => [i / 1000, 0.5])), null);
});

test('the scale', () => {
  assert.equal(R.cleanScale(850), 850);
  assert.equal(R.cleanScale('1234.567'), 1234.57);
  assert.equal(R.cleanScale(0), null);
  assert.equal(R.cleanScale(-5), null);
  assert.equal(R.cleanScale('abc'), null);
  assert.equal(R.cleanScale(200000), null);
  assert.equal(R.scaleOf({ settings: { mPerWidth: 850 } }), 850);
  assert.equal(R.scaleOf({}), 0);
  assert.equal(R.scaleOf(null), 0);
});

// a 1000 x 1000 picture: a road along y = 0.5, and a side road down x = 0.8 from it
const ROADS = [{ pts: [[0.1, 0.5], [0.9, 0.5]] }, { pts: [[0.8, 0.5], [0.8, 0.9]] }];
const near = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

test('walkways join where one ends on another, and where they cross', () => {
  const net = R.buildNetwork(ROADS, 1000, 1000);
  assert.equal(net.nodes.length, 4, 'the side road starts on the main road: no new point');
  const t = net.nodes.findIndex(p => near(p, [800, 500]));
  assert.equal(net.edges[t].length, 3, 'the joining point leads three ways');
  const crossed = R.buildNetwork([{ pts: [[0.1, 0.5], [0.9, 0.5]] }, { pts: [[0.5, 0.1], [0.5, 0.9]] }], 1000, 1000);
  const mid = crossed.nodes.findIndex(p => near(p, [500, 500]));
  assert.ok(mid >= 0, 'a point where they cross');
  assert.equal(crossed.edges[mid].length, 4);
});

test('the way to a room follows the walkways', () => {
  const net = R.buildNetwork(ROADS, 1000, 1000);
  const way = R.route(net, [0.2, 0.45], [0.85, 0.85]);
  assert.equal(way.direct, false);
  assert.deepEqual(way.head, [[0.2, 0.45], [0.2, 0.5]], 'from the start to the nearest walkway');
  assert.deepEqual(way.tail, [[0.8, 0.85], [0.85, 0.85]], 'from the walkway to the room');
  assert.ok(way.main.some(p => near(p, [0.8, 0.5])), 'turns at the side road');
  // 0.05 + 0.6 + 0.35 + 0.05 of the width
  assert.ok(Math.abs(way.length - 1.05) < 1e-9, String(way.length));
  // on the same piece of road: straight along it
  const short = R.route(net, [0.3, 0.5], [0.4, 0.5]);
  assert.deepEqual(short.main, [[0.3, 0.5], [0.4, 0.5]]);
});

test('with no walkways the way goes straight; a piece that is not joined never stops the way', () => {
  const none = R.route(R.buildNetwork([], 1000, 500), [0, 0], [0.3, 0.8]);
  assert.equal(none.direct, true);
  assert.deepEqual(none.main, [[0, 0], [0.3, 0.8]]);
  assert.ok(Math.abs(none.length - 0.5) < 1e-9, 'in parts of the width: 300 x 400 pixels is 500 of 1000');
  const apart = R.buildNetwork([{ pts: [[0.1, 0.1], [0.2, 0.1]] }, { pts: [[0.1, 0.9], [0.2, 0.9]] }], 1000, 1000);
  assert.equal(apart.parts, 2);
  assert.equal(R.route(apart, [0.15, 0.12], [0.15, 0.88]).direct, false, 'one of the two pieces is used');
  // a long road, and a short piece near the room that does not join it: the way stays on the road
  const road = R.buildNetwork([{ pts: [[0.1, 0.5], [0.9, 0.5]] }, { pts: [[0.80, 0.80], [0.84, 0.80]] }], 1000, 1000);
  const way = R.route(road, [0.1, 0.52], [0.82, 0.78]);
  assert.equal(way.direct, false);
  assert.deepEqual(way.tail, [[0.82, 0.5], [0.82, 0.78]], 'from the road to the room, not via the piece');
});

test('walking distance and time', () => {
  assert.equal(R.walkText(0.3, 800), '240 m · 4 min walk');
  assert.equal(R.walkText(0.01, 800), '10 m · 1 min walk');
  assert.equal(R.walkText(0.001, 800), '5 m · 1 min walk');
  assert.equal(R.walkText(0.3, 0), '', 'no scale: no metres');
});

test('phone copies: levels of a large picture, and its tiles', () => {
  const L = R.mapLevels(6000, 4241);
  assert.deepEqual(L.map(l => [l.w, l.h, l.cols, l.rows]), [[1500, 1060, 1, 1], [3000, 2121, 3, 3], [6000, 4241, 6, 5]]);
  assert.deepEqual(R.mapLevels(800, 600).map(l => [l.w, l.h]), [[800, 600]], 'a small picture is one level');
  const parts = R.mapParts(6000, 4241);
  assert.equal(parts.length, 1 + 9 + 30);
  assert.deepEqual(R.mapPart(6000, 4241, '2-5-4'), { name: '2-5-4', level: 2, col: 5, row: 4, w: 880, h: 145 });
  assert.equal(R.mapPart(6000, 4241, '2-6-0'), null);
  assert.equal(R.mapPart(6000, 4241, 'x/0-0-0'), null);
});

test('where the map opens', () => {
  assert.equal(R.homeOf({}), null);
  assert.equal(R.homeOf({ settings: { home: { x: 0.1, y: 0.1, w: 0.01, h: 0.5 } } }), null, 'too small');
  assert.deepEqual(R.homeOf({ settings: { home: { x: 0.1, y: 0.2, w: 0.6, h: 0.5 } } }), { x: 0.1, y: 0.2, w: 0.6, h: 0.5 });
});

test('a QR spot is a small box around a point, inside the picture', () => {
  assert.deepEqual(R.spotBox([0.5, 0.5]), { x: 0.498, y: 0.498, w: 0.004, h: 0.004 });
  assert.deepEqual(R.spotBox([0, 1]), { x: 0, y: 0.996, w: 0.004, h: 0.004 });
  assert.equal(R.spotBox([1.2, 0.5]), null);
  assert.equal(R.spotBox(['a', 0.5]), null);
  assert.equal(R.spotBox({ x: 0.5, y: 0.5 }), null);
  assert.equal(R.isSpot({ kind: 'spot' }), true);
  assert.equal(R.isSpot({}), false);
});

test('GPS: a turned and sized map still finds the phone, and a bad point shows', () => {
  // invented: a 2000 x 1000 picture, 2 pixels a metre, turned 30 degrees, its corner at 10 N 20 E
  const W = 2000, H = 1000, k = 2, t = Math.PI / 6, lat0 = 10, lng0 = 20;
  const m2deg = (e, s) => ({ lat: lat0 - s / 110540, lng: lng0 + e / (Math.cos(lat0 * Math.PI / 180) * 111320) });
  const at = (x, y) => {
    // pixel = k * turn(metres): back from the pixel to metres east and south
    const px = x * W / k, py = y * H / k, e = px * Math.cos(t) + py * Math.sin(t), s = -px * Math.sin(t) + py * Math.cos(t);
    return Object.assign({ x, y }, m2deg(e, s));
  };
  const two = R.geoFit([at(0.1, 0.1), at(0.9, 0.8)], W, H);
  assert.equal(two.error, 0);
  const p = at(0.4, 0.6), q = R.geoPoint(two, p.lat, p.lng);
  assert.ok(Math.abs(q[0] - 0.4) < 1e-4 && Math.abs(q[1] - 0.6) < 1e-4, `${q}`);
  const three = R.geoFit([at(0.1, 0.1), at(0.9, 0.8), at(0.9, 0.1)], W, H);
  assert.ok(three.error < 0.1, `${three.error}`);
  // a third point tapped 20 m off: the error shows it
  const off = Object.assign(at(0.9, 0.1), { x: 0.9 - 40 / W });
  assert.ok(R.geoFit([at(0.1, 0.1), at(0.9, 0.8), off], W, H).error > 5);
  assert.equal(R.geoFit([at(0.1, 0.1)], W, H), null, 'one point is not enough');
  assert.equal(R.geoFit([at(0.1, 0.1), at(0.11, 0.1)], W, H), null, 'too close together');
  assert.equal(R.cleanGeoPoint({ x: 0.1, y: 0.1, lat: 91, lng: 0 }), null);
  assert.deepEqual(R.geoOf({ settings: { geo: { pts: [{ x: 0.1, y: 0.2, lat: 1, lng: 2 }, { x: 'a' }] } } }), [{ x: 0.1, y: 0.2, lat: 1, lng: 2 }]);
});
