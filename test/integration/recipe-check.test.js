'use strict';
/** Recipe Check on a real database: who may see and change, drafts wait for approval, other systems untouched. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const Menu = require('../../src/domain/menu');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');

const url = testDatabaseUrl(), START = '2026-11-28', FROM = START, TO = '2026-12-11';
const seven = v => Array(7).fill(v);
const OLD = { prices: [{ name: 'Chana dal', unit: 'kg', packQty: 1, packPrice: 6 }], recipes: { DAL: [{ ing: 'Chana dal', qty: 10, unit: 'kg' }] }, recipeYields: { DAL: 100 } };
/** 14 confirmed days: the Workers used 2.4 bags (36 kg) of dal a day; the recipe says 300 people × 10 kg / 100 = 30 kg. */
function daily() {
  const months = {}, dayLocks = {};
  for (let i = 0; i < 14; i++) {
    const day = Menu.addDays(START, i), m = months[day.slice(0, 7)] = months[day.slice(0, 7)] || { cons: {}, received: {}, opening: {}, manday: {} };
    m.cons[String(Number(day.slice(8)))] = { i1: { g_wor: 2.4 } };
    dayLocks[day] = { by: 'Test Chef', byUser: 'test.chef', at: `${day}T18:00:00.000Z` };
  }
  return {
    items: [{ id: 'i1', desc: 'CHANA DAL', pack: 'BAG X 15 KG', cat: 'DRY ITEMS', cost: 75, limit: 0, prices: { '2026-11': 75 } }],
    groups: [{ id: 'g_sen', name: 'Senior' }, { id: 'g_jun', name: 'Junior' }, { id: 'g_wor', name: 'Worker' }],
    months, dayLocks, dayReviews: {}, dayRequests: [],
    budget: { months: { '2026-11': { cats: [{ id: 'labour', name: 'Labour', rate: 9 }], days: { 28: { labour: 300 } }, extras: [] } } },
  };
}

test('recipe check', async t => {
  await wipeDatabase(url);
  const P = await startPortal(url);
  t.after(() => P.close());
  P.container.menu.now = P.container.menuCost.now = () => new Date('2026-12-14T08:00:00Z');
  const admin = await P.login('admin', ADMIN_PASSWORD);
  const made = await P.request('POST', '/api/admin/users', { cookie: admin, body: { username: 'chef.two', name: 'Chef Two', apps: { menucost: 'chef' } } });
  const first = await P.login('chef.two', made.json.tempPassword);
  await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: made.json.tempPassword, newPassword: 'test-person-pass-1' } });
  const chef = await P.login('chef.two', 'test-person-pass-1');

  await P.container.documents.replace('costing', 'admin', daily(), 'test');
  const weeks = [START, Menu.addDays(START, 7)].map(start => ({ menu: 'labour', start, rows: [{ id: 'l0', meal: 'lunch', label: '', d: seven('DAL') }] }));
  assert.equal((await P.request('POST', '/api/menu/import', { cookie: admin, body: { weeks, fileName: 'm.xlsx' } })).status, 200);
  const post = (path, cookie, body) => P.request('POST', `/api/menucost/${path}`, { cookie, body });
  assert.equal((await post('import', admin, { file: OLD, fileName: 'old.json' })).status, 200);
  const data = async () => (await P.request('GET', '/api/apps/menucost/data', { cookie: admin })).json.doc;
  const doc0 = await data(), mId = Object.keys(doc0.materials)[0], rId = Object.keys(doc0.recipes)[0];
  assert.equal((await post('link', admin, { links: [{ id: mId, item: 'i1', size: 15 }] })).status, 200);
  const dailyBefore = JSON.stringify(P.container.documents.get('costing').doc), menuBefore = JSON.stringify(P.container.documents.get('menu').doc);
  const check = (cookie, q = `from=${FROM}&to=${TO}&source=budget`) => P.request('GET', `/api/menucost/check?${q}`, { cookie });
  const body = { from: FROM, to: TO, source: 'budget', items: ['i1'] };

  await t.test('the Chef and the Admin see it; the period is checked', async () => {
    assert.equal((await check()).status, 401);
    const r = await check(chef);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.counted, 14);
    assert.equal(r.json.ready, true);
    const dal = r.json.items[0];
    assert.deepEqual([dal.desc, dal.status, Math.round(dal.factor * 100)], ['CHANA DAL', 'change', 120]);
    for (const q of [`from=${TO}&to=${FROM}&source=budget`, `from=${FROM}&to=2026-12-20&source=budget`, `from=2026-06-01&to=${TO}&source=budget`, `from=${FROM}&to=${TO}&source=guess`]) {
      assert.equal((await check(admin, q)).status, 400, q);
    }
    const camp = await check(admin, `from=${FROM}&to=${TO}&source=camp`);
    assert.equal(camp.json.counted, 0, 'Parcel Orders kept no people for these days');
  });

  await t.test('only an Admin makes drafts; they wait for approval', async () => {
    assert.equal((await post('calibrate', chef, body)).status, 403);
    assert.equal((await post('calibrate', admin, Object.assign({}, body, { items: [] }))).status, 400);
    assert.equal((await post('calibrate', admin, Object.assign({}, body, { items: ['nope'] }))).status, 409);
    assert.equal((await post('calibrate', admin, Object.assign({}, body, { from: '2026-12-05' }))).status, 400, 'fewer than 14 days');
    const r = await post('calibrate', admin, body);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.count, 1);
    const rec = (await data()).recipes[rId];
    assert.equal(rec.lines[0].q, 10, 'the approved recipe is not changed yet');
    assert.equal(rec.draft.status, 'submitted');
    assert.equal(rec.draft.lines[0].q, 12);
    assert.deepEqual(rec.draft.check, { from: FROM, to: TO, source: 'budget' });
    assert.equal(rec.log[rec.log.length - 1].what, 'calibrated');
    assert.equal((await post('calibrate', admin, body)).status, 400, 'a recipe with an open draft is not changed again');
    const audit = (await P.container.audit.recent(50)).filter(a => a.action === 'menucost-calibrate');
    assert.equal(audit.length, 1);
    assert.equal(audit[0].details.recipes, 'DAL');
  });

  await t.test('approved like any change; Daily Costing and the Menu are never changed', async () => {
    const rec = (await data()).recipes[rId];
    assert.equal((await post('decide', admin, { id: rId, ver: rec.ver, approve: true })).status, 200);
    const after = (await data()).recipes[rId];
    assert.equal(after.lines[0].q, 12);
    assert.equal(after.draft, undefined);
    const again = await check(admin);
    assert.equal(again.json.items[0].status, 'ok', 'the recipe now matches the real use');
    assert.equal(JSON.stringify(P.container.documents.get('costing').doc), dailyBefore);
    assert.equal(JSON.stringify(P.container.documents.get('menu').doc), menuBefore);
  });
});
