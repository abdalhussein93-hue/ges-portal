'use strict';
/** The weekly menus on a real database: import, draft, approval, next month, dish names, access. */
const test = require('node:test');
const assert = require('node:assert/strict');
const Menu = require('../../src/domain/menu');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');

const url = testDatabaseUrl();
const START = '2026-12-12', KEY = `c2_${START}`;
const row = (id, meal, d, label = '') => ({ id, meal, label, d });
const seven = v => Array(7).fill(v);
const ROWS = [row('b0', 'breakfast', seven('EGG'), 'EGGS'), row('l0', 'lunch', ['CHAPATI', 'CHAPPATI', 'DAL', 'DAL', 'DAL', 'DAL', 'DAL'], 'BREAD')];
const edit = (rows, day, dish) => rows.map((r, i) => (i === 1 ? Object.assign({}, r, { d: r.d.map((c, j) => (j === day ? dish : c)) }) : r));

test('menus', async t => {
  await wipeDatabase(url);
  let P = await startPortal(url);
  t.after(() => P.close());
  P.container.menu.now = () => new Date('2026-12-14T08:00:00Z');
  const admin = await P.login('admin', ADMIN_PASSWORD);
  const person = async (username, body) => {
    const made = await P.request('POST', '/api/admin/users', { cookie: admin, body: Object.assign({ username, name: username }, body) });
    const first = await P.login(username, made.json.tempPassword);
    const r = await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: made.json.tempPassword, newPassword: 'test-person-pass-1' } });
    assert.equal(r.status, 200, r.text);
    return P.login(username, 'test-person-pass-1');
  };
  const chef = await person('chef.one', { apps: { menu: 'chef' } });
  const viewer = await person('viewer.one', { apps: { menu: 'viewer' } });
  const nobody = await person('nobody.one', { apps: { camp: 'viewer' } });
  const far = await person('far.one', { apps: { menu: 'chef' }, camps: [] });

  const post = (path, cookie, body) => P.request('POST', `/api/menu/${path}`, { cookie, body });
  const ok = async (path, cookie, body) => { const r = await post(path, cookie, body); assert.equal(r.status, 200, `${path}: ${r.text}`); return r.json; };
  const data = async cookie => (await P.request('GET', '/api/apps/menu/data', { cookie })).json.doc;
  const week = async (cookie = admin, key = KEY) => (await data(cookie)).weeks[key];
  const text = async (w) => Menu.toText(w, (await data(admin)).dishes);
  const at = ver => ({ menu: 'c2', start: START, ver });

  await t.test('only an Admin brings in Excel menus; the weeks are approved', async () => {
    const weeks = [{ menu: 'c2', start: START, rows: ROWS }, { menu: 'c2', start: '2026-12-19', rows: edit(ROWS, 0, 'PORI') }];
    assert.equal((await post('import', chef, { weeks })).status, 403);
    const r = await ok('import', admin, { weeks, fileName: 'menus.xlsx' });
    assert.deepEqual([r.added, r.drafts, r.same, r.dishes], [2, 0, 0, 5]);
    assert.deepEqual((await text((await week()).rows)).map(x => x.d), ROWS.map(x => x.d));
    const again = await ok('import', admin, { weeks });
    assert.deepEqual([again.added, again.same], [0, 2], 'the same file again changes nothing');
    assert.equal(again.rev, r.rev);
  });

  await t.test('the Chef\'s changes are a draft that viewers never see', async () => {
    const r = await ok('draft', chef, Object.assign(at(1), { rows: edit(ROWS, 2, 'mutton  biryani') }));
    assert.equal(r.ver, 2);
    const seen = await week(viewer);
    assert.equal(seen.draft, undefined); assert.equal(seen.log, undefined);
    assert.equal((await text(seen.rows))[1].d[2], 'DAL');
    const feed = await P.request('GET', '/api/apps/menu/changes?since=0', { cookie: viewer });
    assert.ok(!/"draft"|"log"/.test(feed.text), 'also not in the live changes');
    assert.equal((await text((await week(chef)).draft.rows))[1].d[2], 'MUTTON BIRYANI');
  });

  await t.test('a save made on an old version is refused', async () => {
    const r = await post('draft', admin, Object.assign(at(1), { rows: edit(ROWS, 3, 'FISH') }));
    assert.equal(r.status, 409);
    assert.equal((await text((await week()).draft.rows))[1].d[2], 'MUTTON BIRYANI');
  });

  await t.test('send, return with a reason, change, send, approve', async () => {
    assert.equal((await post('decide', admin, Object.assign(at(2), { approve: true }))).status, 409, 'not sent yet');
    await ok('send', chef, at(2));
    assert.equal((await post('draft', chef, Object.assign(at(3), { rows: ROWS }))).status, 409, 'locked while waiting');
    assert.equal((await post('decide', chef, Object.assign(at(3), { approve: true }))).status, 403);
    assert.equal((await post('decide', admin, Object.assign(at(3), { approve: false }))).status, 400, 'a reason is needed');
    await ok('decide', admin, Object.assign(at(3), { approve: false, note: 'Too expensive' }));
    let w = await week(chef);
    assert.equal(w.draft.status, 'returned'); assert.equal(w.draft.note, 'Too expensive');
    await ok('draft', chef, Object.assign(at(4), { rows: edit(ROWS, 2, 'CHICKEN BIRYANI') }));
    await ok('send', chef, at(5));
    assert.equal((await post('decide', admin, Object.assign(at(5), { approve: true }))).status, 409, 'the Admin approves only what was on the screen');
    await ok('decide', admin, Object.assign(at(6), { approve: true }));
    w = await week();
    assert.equal(w.draft, undefined);
    assert.equal((await text((await week(viewer)).rows))[1].d[2], 'CHICKEN BIRYANI');
    assert.deepEqual(w.log.map(x => x.what), ['imported', 'sent', 'returned', 'sent', 'approved']);
    const last = w.log[w.log.length - 1];
    assert.deepEqual(last.changes, [{ kind: 'dish', meal: 'lunch', label: 'BREAD', day: 2, from: 'DAL', to: 'CHICKEN BIRYANI' }]);
    assert.equal(last.sentBy, 'chef.one');
  });

  await t.test('putting everything back leaves no draft; a draft can be deleted or taken back', async () => {
    const rows = await text((await week()).rows);
    await ok('draft', chef, Object.assign(at(7), { rows: edit(rows, 0, 'FISH') }));
    await ok('draft', chef, Object.assign(at(8), { rows }));
    assert.equal((await week()).draft, undefined);
    await ok('draft', chef, Object.assign(at(9), { rows: edit(rows, 0, 'FISH') }));
    await ok('send', chef, at(10));
    assert.equal((await post('discard', chef, at(11))).status, 409);
    await ok('recall', chef, at(11));
    await ok('discard', chef, at(12));
    const w = await week();
    assert.equal(w.draft, undefined);
    assert.deepEqual(await text(w.rows), rows);
  });

  await t.test('next month: drafts copied from 14 days before, existing weeks untouched', async () => {
    assert.equal((await post('month', chef, { month: '2026-11', menus: ['c2'] })).status, 400, 'a past month');
    const none = await post('month', chef, { month: '2027-01', menus: ['senior'] });
    assert.equal(none.status, 400); assert.match(none.json.error, /Senior 2 Jan/);
    const before = await week();
    const dec = await ok('month', chef, { month: '2026-12', menus: ['c2'] });
    assert.deepEqual([dec.created, dec.missing], [1, []], 'only 26 Dec is missing; the weeks that passed are not made');
    const jan = await ok('month', chef, { month: '2027-01', menus: ['c2'] });
    assert.equal(jan.created, 4);
    assert.deepEqual(await week(), before);
    const w = await week(admin, 'c2_2027-01-16'); // copied from 2 Jan, itself from 19 Dec
    assert.equal(w.rows, null);
    assert.equal((await text(w.draft.rows))[1].d[0], 'PORI');
    assert.equal((await week(viewer, 'c2_2027-01-16')).rows, null);
    assert.equal((await ok('month', chef, { month: '2027-01', menus: ['c2'] })).created, 0);
    await ok('send', chef, { menu: 'c2', start: '2027-01-16', ver: 1 });
    await ok('decide', admin, { menu: 'c2', start: '2027-01-16', ver: 2, approve: true });
    const done = await week(admin, 'c2_2027-01-16');
    assert.equal(done.log[1].isNew, true); assert.deepEqual(done.log[1].changes, []);
    await ok('discard', chef, { menu: 'c2', start: '2027-01-23', ver: 1 });
    assert.equal(await week(admin, 'c2_2027-01-23'), undefined);
  });

  await t.test('a different week in an Excel file becomes a draft, never an overwrite', async () => {
    const kept = (await week()).rows;
    const r = await ok('import', admin, { weeks: [{ menu: 'c2', start: START, rows: edit(ROWS, 1, 'SOUP') }, { menu: 'c2', start: '2027-01-02', rows: ROWS }] });
    assert.deepEqual([r.added, r.drafts, r.busy], [0, 1, 1]);
    const w = await week();
    assert.deepEqual(w.rows, kept);
    assert.equal(w.draft.status, 'draft');
    await ok('discard', admin, at(w.ver));
  });

  await t.test('main courses: only an Admin marks them, without approval, and a Chef\'s save keeps them', async () => {
    const w = await week(), line = { row: 'l0' };
    assert.equal((await post('main', chef, Object.assign(at(w.ver), line, { main: 'arabic' }))).status, 403);
    assert.equal((await post('main', admin, Object.assign(at(w.ver), line, { main: 'french' }))).status, 400);
    assert.equal((await post('main', admin, Object.assign(at(w.ver), { row: 'b0', main: 'arabic' }))).status, 400, 'not breakfast');
    assert.equal((await post('main', admin, Object.assign(at(w.ver - 1), line, { main: 'arabic' }))).status, 409, 'only on what was on the screen');

    const r = await ok('main', admin, Object.assign(at(w.ver), line, { main: 'arabic', ahead: true }));
    const now = await week();
    assert.equal(r.ver, w.ver + 1); assert.equal(now.ver, r.ver);
    assert.equal(now.rows[1].main, 'arabic');
    assert.equal(now.draft, undefined, 'no approval is needed');
    assert.deepEqual((await text(now.rows)).map(x => x.d), (await text(w.rows)).map(x => x.d), 'no dish changed');
    assert.equal((await week(viewer)).rows[1].main, 'arabic', 'viewers see it');
    assert.equal((await week(admin, 'c2_2026-12-19')).rows[1].main, 'arabic', 'a later approved week');
    assert.equal((await week(admin, 'c2_2026-12-26')).draft.rows[1].main, 'arabic', 'a later draft week');
    assert.ok(r.weeks >= 3);

    const rows = (await text(now.rows)).map(x => Object.assign({}, x, { main: 'indian' })); // a browser cannot change the marks
    await ok('draft', chef, Object.assign(at(now.ver), { rows: edit(rows, 3, 'FISH') }));
    const d = await week();
    assert.deepEqual(d.draft.rows.map(x => x.main), [undefined, 'arabic']);
    await ok('discard', chef, at(d.ver));

    const off = await ok('main', admin, Object.assign(at((await week()).ver), line, { main: '' }));
    assert.equal(off.weeks, 1, 'only this week');
    assert.equal((await week()).rows[1].main, undefined);
    assert.equal((await week(admin, 'c2_2026-12-19')).rows[1].main, 'arabic');
  });

  await t.test('dish names: rename, join, separate, keep apart', async () => {
    const id = async name => Menu.dishIndex((await data(admin)).dishes).get(name);
    const a = await id('CHAPATI'), b = await id('CHAPPATI');
    assert.equal((await post('dish-merge', chef, { from: b, into: a })).status, 403);
    await ok('dish-merge', admin, { from: b, into: a });
    assert.equal((await text((await week()).rows))[1].d[1], 'CHAPATI');
    assert.equal(await id('CHAPPATI'), a, 'the old spelling finds the same dish');
    assert.equal((await post('dish-merge', admin, { from: b, into: a })).status, 409);
    await ok('dish-split', admin, { id: b });
    assert.equal((await text((await week()).rows))[1].d[1], 'CHAPPATI');
    assert.equal((await post('dish', admin, { id: a, name: 'dal' })).status, 400, 'that name is another dish');
    await ok('dish', admin, { id: a, name: 'fresh chapati' });
    assert.equal((await text((await week()).rows))[1].d[0], 'FRESH CHAPATI');
    await ok('dish-apart', admin, { a, b });
    await ok('dish-apart', admin, { a: b, b: a });
    assert.equal((await data(admin)).apart.length, 1);
  });

  await t.test('a week that passed: only an Admin can change it', async () => {
    P.container.menu.now = () => new Date('2026-12-21T08:00:00Z');
    const w = await week(), rows = edit(await text(w.rows), 4, 'FISH');
    assert.equal((await post('draft', chef, Object.assign(at(w.ver), { rows }))).status, 403);
    await ok('draft', admin, Object.assign(at(w.ver), { rows }));
  });

  await t.test('who may do what', async () => {
    assert.equal((await post('draft', viewer, at(1))).status, 403);
    assert.equal((await post('draft', nobody, at(1))).status, 403);
    assert.equal((await P.request('GET', '/api/apps/menu/data', { cookie: nobody })).status, 403);
    assert.equal((await P.request('GET', '/api/apps/menu/data', { cookie: far })).status, 403, 'Global Village people only');
    assert.equal((await post('month', far, { month: '2027-02', menus: ['c2'] })).status, 403);
    const patch = await P.request('POST', '/api/apps/menu/patch', { cookie: admin, body: { baseRev: 0, ops: [{ o: 'd', p: ['weeks', KEY] }] } });
    assert.equal(patch.status, 403, 'approval cannot be skipped, not even by an Admin');
    assert.ok(await week());
  });

  await t.test('everything is there after a restart, and the home page shows the numbers', async () => {
    const before = await data(admin);
    await P.close();
    P = await startPortal(url);
    const cookie = await P.login('admin', ADMIN_PASSWORD);
    assert.deepEqual((await P.request('GET', '/api/apps/menu/data', { cookie })).json.doc, before);
    const s = (await P.request('GET', '/api/admin/summary', { cookie })).json;
    assert.equal(s.camps.find(c => c.id === 'gv').menu.menus, 4);
    assert.ok(s.camps.filter(c => c.id !== 'gv').every(c => c.menu === null));
  });
});
