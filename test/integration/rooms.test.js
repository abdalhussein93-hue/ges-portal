'use strict';
/**
 * Room Finder on a real database: roles, the layout picture (kept when replaced), drawing rooms and
 * landmarks, the open search without signing in, and that it never shows who lives in a room. Invented data only.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');
const { campDoc } = require('../fixtures/data');
const Rooms = require('../../src/domain/rooms');

const url = testDatabaseUrl();

/** A PNG header of the given size (the server reads only the size from it). */
function png(w, h, fill = 0) {
  const b = Buffer.alloc(64, fill);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}
const BOX = { x: 0.1, y: 0.1, w: 0.05, h: 0.03 };

test('room finder', async t => {
  await wipeDatabase(url);
  const P = await startPortal(url);
  t.after(() => P.close());
  await P.container.documents.replace('camp', 'admin', campDoc(), 'test');
  const admin = await P.login('admin', ADMIN_PASSWORD);
  const person = async (username, body) => {
    const made = await P.request('POST', '/api/admin/users', { cookie: admin, body: Object.assign({ username, name: username }, body) });
    assert.equal(made.status, 200, made.text);
    const first = await P.login(username, made.json.tempPassword);
    await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: made.json.tempPassword, newPassword: 'test-person-pass-1' } });
    return P.login(username, 'test-person-pass-1');
  };
  const editor = await person('map.editor', { apps: { rooms: 'operator' }, camps: ['gv'] });
  const viewer = await person('map.viewer', { apps: { rooms: 'viewer' }, camps: ['gv'] });
  const other = await person('menu.two', { apps: { menu: 'viewer' }, camps: ['gv'] });

  const post = (path, cookie, body) => P.request('POST', `/api/rooms/${path}?camp=gv`, { cookie, body });
  const ok = async (path, cookie, body) => { const r = await post(path, cookie, body); assert.equal(r.status, 200, `${path}: ${r.text}`); return r.json; };
  const refused = async (status, path, cookie, body, text) => { const r = await post(path, cookie, body); assert.equal(r.status, status, `${path}: ${r.text}`); if (text) assert.match(r.json.error, text); };
  const putMap = (cookie, content, name = 'test layout.png') => P.request('PUT', `/api/rooms/map?camp=gv&fileName=${encodeURIComponent(name)}`, { cookie, raw: content, headers: { 'Content-Type': 'image/png' } });
  const doc = () => P.container.documents.get('rooms').doc;

  await t.test('who may do what', async () => {
    assert.equal((await P.request('GET', '/rooms/', { cookie: other })).status, 302, 'no role: back to the portal');
    assert.equal((await P.request('GET', '/rooms/', { cookie: viewer })).status, 200);
    assert.equal((await P.request('GET', '/find-files/rooms-core.js')).status, 200);
    assert.equal((await P.request('GET', '/find-files/map-view.js')).status, 200);
    assert.equal((await P.request('GET', '/find-files/..%2Fsecret.js')).status, 404);
    assert.equal((await P.request('GET', '/api/rooms/view?camp=gv', { cookie: other })).status, 403);
    assert.equal((await putMap(editor, png(400, 300))).status, 403, 'only an Admin puts the picture');
    await refused(409, 'place', editor, { b: 'A', r: 'A-1', box: BOX }, /picture first/);
    await refused(403, 'place', viewer, { b: 'A', r: 'A-1', box: BOX }, /role/);
    await refused(403, 'open', editor, { open: true }, /role/);
    const patch = await P.request('POST', '/api/apps/rooms/patch?camp=gv', { cookie: admin, body: { rev: 0, ops: [{ o: 's', p: ['places'], v: {} }] } });
    assert.notEqual(patch.status, 200, 'the page cannot write the map itself');
  });

  await t.test('the layout picture: only a real picture, and the one before is kept', async () => {
    const pdf = await putMap(admin, Buffer.from('%PDF-1.7 not a picture, only a test file for the check'));
    assert.equal(pdf.status, 400);
    assert.match(pdf.json.error, /PNG, JPEG or WebP/);
    assert.equal((await putMap(admin, png(9000, 300))).status, 400, 'too wide');
    const r = await putMap(admin, png(400, 300, 1));
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.w, r.json.h, r.json.ver], [400, 300, 1]);
    assert.equal(doc().map.fileName, 'test layout.png');
    const pic = await P.request('GET', '/api/rooms/map?camp=gv&v=1', { cookie: viewer });
    assert.equal(pic.status, 200);
    assert.equal(pic.headers.get('content-type'), 'image/png');
    assert.match(pic.headers.get('cache-control'), /immutable/);
    assert.equal(Buffer.compare(pic.buffer, png(400, 300, 1)), 0);

    await ok('place', editor, { b: 'A', r: 'A-1', box: BOX });
    const second = await putMap(admin, png(800, 600, 2), 'test layout 2.png');
    assert.equal(second.status, 200);
    assert.equal(second.json.ver, 2);
    const before = await P.container.files.get('rooms', 'map-before');
    assert.equal(Buffer.compare(before.content, png(400, 300, 1)), 0, 'the picture before is kept');
    assert.equal(Object.keys(doc().places).length, 1, 'the boxes stay');
    const snaps = await P.container.documents.repo.listSnapshots('rooms');
    assert.ok(snaps.some(s => /Before a new layout picture/.test(s.label)), 'a backup was made first');
  });

  await t.test('drawing rooms: only rooms of this camp, each once, and they can be moved and removed', async () => {
    await refused(404, 'place', editor, { b: 'A', r: 'NOPE', box: BOX }, /not in Camp Management/);
    await refused(400, 'place', editor, { b: 'B', r: 'B-1', box: { x: 0.99, y: 0, w: 0.1, h: 0.1 } }, /Draw the box/);
    await refused(409, 'place', editor, { b: 'A', r: 'A-1', box: BOX }, /already on the map/);
    const b1 = await ok('place', editor, { b: 'B', r: 'B-1', box: { x: 0.5, y: 0.5, w: 0.04, h: 0.04 } });
    await ok('place', editor, { id: b1.id, box: { x: 0.6, y: 0.5, w: 0.04, h: 0.04 } });
    assert.equal(doc().places[b1.id].x, 0.6);
    assert.equal(doc().places[b1.id].byUser, 'map.editor');
    await ok('unplace', editor, { id: b1.id });
    assert.equal(doc().places[b1.id], undefined);
    await refused(404, 'unplace', editor, { id: b1.id });
    await ok('place', editor, { b: 'B', r: 'B-1', box: { x: 0.5, y: 0.5, w: 0.04, h: 0.04 } });
  });

  await t.test('landmarks', async () => {
    const k = await ok('mark', editor, { name: 'Test Gate', box: { x: 0.08, y: 0.05, w: 0.05, h: 0.03 } });
    await refused(409, 'mark', editor, { name: 'test  gate', box: BOX }, /already on the map/);
    await refused(400, 'mark', editor, { name: '<script>', box: BOX }, /cannot contain/);
    await ok('mark', editor, { id: k.id, name: 'Test Main Gate' });
    assert.equal(doc().marks[k.id].name, 'Test Main Gate');
    assert.equal(doc().marks[k.id].x, 0.08, 'renaming keeps the box');
    const k2 = await ok('mark', editor, { name: 'Test Dining', box: { x: 0.55, y: 0.6, w: 0.05, h: 0.05 } });
    await ok('unmark', editor, { id: k2.id });
    await ok('mark', editor, { name: 'Test Dining', box: { x: 0.55, y: 0.6, w: 0.05, h: 0.05 } });
  });

  await t.test('walkways and the scale', async () => {
    await refused(400, 'path', editor, { pts: [[0.1, 0.5]] }, /2 to 300 points/);
    await refused(400, 'path', editor, { pts: [[0.1, 0.5], [1.5, 0.5]] }, /2 to 300 points/);
    await refused(403, 'path', viewer, { pts: [[0.1, 0.5], [0.9, 0.5]] }, /role/);
    const w = await ok('path', editor, { pts: [[0.1, 0.5], [0.9, 0.5]] });
    assert.deepEqual(doc().paths[w.id].pts, [[0.1, 0.5], [0.9, 0.5]]);
    assert.equal(doc().paths[w.id].byUser, 'map.editor');
    await ok('path', editor, { id: w.id, pts: [[0.1, 0.55], [0.9, 0.55]] });
    assert.equal(doc().paths[w.id].pts[0][1], 0.55, 'drawn again');
    await refused(404, 'path', editor, { id: 'w999', pts: [[0.1, 0.5], [0.9, 0.5]] }, /not on the map/);
    const w2 = await ok('path', editor, { pts: [[0.6, 0.55], [0.6, 0.9]] });
    await ok('unpath', editor, { id: w2.id });
    assert.equal(doc().paths[w2.id], undefined);
    await refused(404, 'unpath', editor, { id: w2.id });
    await ok('path', editor, { pts: [[0.6, 0.55], [0.6, 0.9]] });

    await refused(403, 'scale', editor, { mPerWidth: 800 }, /role/);
    await refused(400, 'scale', admin, { mPerWidth: 0 }, /between 1 and 100000/);
    await ok('scale', admin, { mPerWidth: 812.345 });
    assert.equal(doc().settings.mPerWidth, 812.35);
    const v = await P.request('GET', '/api/rooms/view?camp=gv', { cookie: viewer });
    assert.equal(v.json.paths.length, 2);
    assert.equal(v.json.mPerWidth, 812.35);
  });

  await t.test('the search shows numbers and places, never who lives in a room', async () => {
    const v = await P.request('GET', '/api/rooms/view?camp=gv', { cookie: viewer });
    assert.equal(v.status, 200);
    assert.deepEqual(v.json.places.map(p => p.n).sort(), ['A-1', 'B-1']);
    assert.deepEqual(v.json.marks.map(m => m.name).sort(), ['Test Dining', 'Test Main Gate']);
    assert.ok(!v.text.includes('Test Resident'), 'no names of residents');
    const list = await P.request('GET', '/api/rooms/rooms?camp=gv', { cookie: viewer });
    assert.deepEqual(list.json.rooms.map(x => x.n), ['A-1', 'A-2', 'B-1']);
    assert.ok(!list.text.includes('Test Resident'));
  });

  await t.test('the open search: closed until an Admin opens it, and only numbers and places', async () => {
    assert.equal((await P.request('GET', '/api/find/gv')).status, 404, 'closed at first');
    assert.equal((await P.request('GET', '/find/gv/')).status, 404);
    assert.equal((await P.request('GET', '/api/find/gv/map?v=2')).status, 404);
    await ok('open', admin, { open: true });
    const f = await P.request('GET', '/api/find/gv');
    assert.equal(f.status, 200, f.text);
    assert.deepEqual(Object.keys(f.json).sort(), ['camp', 'geo', 'home', 'mPerWidth', 'map', 'marks', 'paths', 'places']);
    assert.equal(f.json.home, null);
    assert.equal(f.json.geo, null);
    assert.deepEqual(Object.keys(f.json.places[0]).sort(), ['b', 'block', 'h', 'id', 'n', 'r', 'w', 'x', 'y']);
    assert.deepEqual(Object.keys(f.json.paths[0]).sort(), ['id', 'pts']);
    assert.equal(f.json.mPerWidth, 812.35);
    assert.ok(!/Test Resident|map\.editor|byUser/.test(f.text), 'no residents, no user names');
    for (const file of ['qrcode.js', 'logo.png', 'find.js', 'room-search.css']) assert.equal((await P.request('GET', `/find-files/${file}`)).status, 200, file);
    assert.equal((await P.request('GET', '/find-files/rooms.js')).status, 404);
    assert.equal((await P.request('GET', '/api/find/gv/map?v=2')).status, 200);
    assert.equal((await P.request('GET', '/find/gv')).status, 302);
    const pageR = await P.request('GET', '/find/gv/');
    assert.equal(pageR.status, 200);
    assert.match(pageR.text, /Find a room/);
    assert.equal((await P.request('GET', '/api/find/no-such-camp')).status, 404);
    assert.equal((await P.request('GET', '/api/find/..%2F..')).status, 404);
    await ok('open', admin, { open: false });
    assert.equal((await P.request('GET', '/api/find/gv')).status, 404, 'closed again');
  });

  await t.test('phone copies of a large picture, and where the map opens', async () => {
    assert.equal((await putMap(admin, png(3400, 2000, 3), 'test layout 3.png')).status, 200);
    const ver = doc().map.ver;
    const putPart = (cookie, name, content, v = ver) => P.request('PUT', `/api/rooms/part?camp=gv&v=${v}&name=${encodeURIComponent(name)}`, { cookie, raw: content, headers: { 'Content-Type': 'image/png' } });
    // 850 x 500 in one piece, 1700 x 1000 in 2 tiles, the picture itself in 8 tiles of 1024
    const parts = Rooms.mapParts(3400, 2000);
    assert.equal(parts.length, 11);
    assert.equal((await putPart(editor, '0-0-0', png(850, 500))).status, 403, 'only an Admin');
    assert.equal((await putPart(admin, '0-0-0', png(850, 500), ver - 1)).status, 409, 'an older picture');
    assert.equal((await putPart(admin, '9-0-0', png(850, 500))).status, 400, 'no such part');
    assert.equal((await putPart(admin, 'x/0-0-0', png(850, 500))).status, 400);
    const wrong = await putPart(admin, '0-0-0', png(800, 500));
    assert.equal(wrong.status, 400);
    assert.match(wrong.json.error, /850 x 500/);
    assert.equal((await putPart(admin, '0-0-0', png(850, 500))).status, 200);
    await refused(409, 'parts', admin, { ver }, /10 parts of the picture are missing/);
    for (const p of parts) {
      const r = await putPart(admin, p.name, png(p.w, p.h, 7));
      assert.equal(r.status, 200, `${p.name}: ${r.text}`);
    }
    assert.deepEqual(parts.filter(p => p.level === 2).map(p => [p.name, p.w, p.h]).slice(-1), [['2-3-1', 328, 976]], 'the last tile is the rest');
    await refused(403, 'parts', editor, { ver }, /role/);
    await ok('parts', admin, { ver });
    assert.equal(doc().map.parts, true);
    const v = await P.request('GET', '/api/rooms/view?camp=gv', { cookie: viewer });
    assert.equal(v.json.map.parts, true);
    const tile = await P.request('GET', `/api/rooms/part?camp=gv&v=${ver}&name=2-3-1`, { cookie: viewer });
    assert.equal(tile.status, 200);
    assert.match(tile.headers.get('cache-control'), /immutable/);
    assert.equal(Buffer.compare(tile.buffer, png(328, 976, 7)), 0);
    assert.equal((await P.request('GET', `/api/rooms/part?camp=gv&v=${ver}&name=2-3-1`, { cookie: other })).status, 403);

    await refused(403, 'home', editor, { home: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }, /role/);
    await refused(400, 'home', admin, { home: { x: 0.1, y: 0.1, w: 0.01, h: 0.5 } }, /larger part/);
    await ok('home', admin, { home: { x: 0.1, y: 0.2, w: 0.6, h: 0.5 } });
    assert.deepEqual(doc().settings.home, { x: 0.1, y: 0.2, w: 0.6, h: 0.5 });

    await ok('open', admin, { open: true });
    const f = await P.request('GET', '/api/find/gv');
    assert.deepEqual(f.json.home, { x: 0.1, y: 0.2, w: 0.6, h: 0.5 });
    assert.equal(f.json.map.parts, true);
    assert.equal((await P.request('GET', `/api/find/gv/part/0-0-0?v=${ver}`)).status, 200);
    assert.equal((await P.request('GET', `/api/find/gv/part/7-0-0?v=${ver}`)).status, 404);
    await ok('open', admin, { open: false });
    assert.equal((await P.request('GET', `/api/find/gv/part/0-0-0?v=${ver}`)).status, 404, 'closed');
    await ok('home', admin, { home: null });
    assert.equal(doc().settings.home, undefined);

    // a new picture: its copies are made again; the copies of the one before go (the picture before is kept)
    assert.equal((await putMap(admin, png(3400, 2000, 4), 'test layout 4.png')).status, 200);
    assert.notEqual(doc().map.parts, true);
    assert.deepEqual(await P.container.files.names('rooms', 'part:'), []);
    assert.equal((await P.request('GET', `/api/rooms/part?camp=gv&v=${ver + 1}&name=0-0-0`, { cookie: viewer })).status, 404);
    assert.ok(await P.container.files.get('rooms', 'map-before'), 'the picture before is still kept');
  });

  await t.test('QR spots: a point where a poster hangs, kept a spot when renamed or moved', async () => {
    await refused(400, 'mark', editor, { name: 'Test QR One', kind: 'spot', box: BOX }, /Tap the QR spot/);
    await refused(400, 'mark', editor, { name: 'Test QR One', kind: 'spot', at: [1.5, 0.4] }, /Tap the QR spot/);
    await refused(400, 'mark', editor, { name: 'Test QR One', kind: 'tower', box: BOX }, /"place" or a QR "spot"/);
    const s = await ok('mark', editor, { name: 'Test QR One', kind: 'spot', at: [0.3, 0.4] });
    const m = doc().marks[s.id];
    assert.equal(m.kind, 'spot');
    assert.equal(m.w, 0.004);
    assert.ok(Math.abs(m.x + m.w / 2 - 0.3) < 1e-9 && Math.abs(m.y + m.h / 2 - 0.4) < 1e-9, 'centred on the tap');
    await ok('mark', editor, { id: s.id, name: 'Test QR Block One' });
    assert.equal(doc().marks[s.id].kind, 'spot', 'renaming keeps the kind');
    assert.equal(doc().marks[s.id].x, m.x, 'and the point');
    await ok('mark', editor, { id: s.id, at: [0.31, 0.4] });
    assert.ok(Math.abs(doc().marks[s.id].x - 0.308) < 1e-9, 'moved');
    await refused(400, 'mark', editor, { id: s.id, box: BOX }, /Tap the QR spot/);
    // a spot at the very edge stays on the picture
    const edge = await ok('mark', editor, { name: 'Test QR Edge', kind: 'spot', at: [1, 0] });
    assert.deepEqual([doc().marks[edge.id].x, doc().marks[edge.id].y], [0.996, 0]);
    await ok('unmark', editor, { id: edge.id });
    const v = await P.request('GET', '/api/rooms/view?camp=gv', { cookie: viewer });
    assert.deepEqual(v.json.marks.filter(k => k.kind === 'spot').map(k => k.name), ['Test QR Block One']);
    assert.equal(v.json.marks.find(k => k.name === 'Test Dining').kind, undefined, 'a place has no kind');
  });

  await t.test('GPS points: phones can show where they are', async () => {
    // invented points: 1 metre = 1 pixel, the picture's top is north
    const at = (x, y) => ({ x: x / 3400, y: y / 2000, lat: 10 - y / 110540, lng: 20 + x / (Math.cos(10 * Math.PI / 180) * 111320) });
    await refused(403, 'geo', editor, { pts: [at(100, 100), at(3000, 1800)] }, /role/);
    await refused(400, 'geo', admin, { pts: [at(100, 100), at(110, 100)] }, /at least 30 m apart/);
    await refused(400, 'geo', admin, { pts: [{ x: 0.1, y: 0.1, lat: 95, lng: 20 }, at(3000, 1800)] }, /GPS place/);
    await refused(400, 'geo', admin, { pts: 'here' }, /0 to 8 points/);
    const r = await ok('geo', admin, { pts: [at(100, 100), at(3000, 1800), at(3000, 100)] });
    assert.equal(r.points, 3);
    assert.ok(r.error < 0.5, `the points agree: ${r.error}`);
    assert.equal(doc().settings.geo.pts.length, 3);
    await ok('open', admin, { open: true });
    const f = await P.request('GET', '/api/find/gv');
    assert.ok(f.json.geo && Array.isArray(f.json.geo.a), 'the fit, for phones');
    assert.equal(f.json.geo.pts, undefined, 'not the points');
    const here = Rooms.geoPoint(f.json.geo, at(1700, 1000).lat, at(1700, 1000).lng);
    assert.ok(Math.abs(here[0] - 0.5) < 0.001 && Math.abs(here[1] - 0.5) < 0.001, `the middle of the picture: ${here}`);
    await ok('open', admin, { open: false });
    await ok('geo', admin, { pts: [] });
    assert.deepEqual(doc().settings.geo, { pts: [] });
    assert.equal((await P.request('GET', '/api/rooms/view?camp=gv', { cookie: viewer })).json.geo, null);
  });

  await t.test('every step is in the activity log', async () => {
    const actions = (await P.container.audit.recent(200)).filter(a => String(a.action).startsWith('rooms-')).map(a => a.action);
    for (const a of ['rooms-map', 'rooms-place', 'rooms-unplace', 'rooms-mark', 'rooms-unmark', 'rooms-path', 'rooms-unpath', 'rooms-scale', 'rooms-open', 'rooms-parts', 'rooms-home', 'rooms-geo']) assert.ok(actions.includes(a), a);
  });
});
