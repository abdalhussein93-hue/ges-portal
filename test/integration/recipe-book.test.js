'use strict';
/** Replacing recipes from a recipe book, recipe details and the portion guide, on a real database. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');

const url = testDatabaseUrl(), START = '2026-12-12';
const seven = v => Array(7).fill(v);
/** The old program's recipes: DAL and CURRY OLD, both used on the menu. */
const OLD = {
  prices: [{ name: 'Test dal', unit: 'kg', packQty: 1, packPrice: 6 }, { name: 'Test chicken', unit: 'kg', packQty: 1, packPrice: 12 }],
  recipes: { DAL: [{ ing: 'Test dal', qty: 10, unit: 'kg' }], 'CHICKEN CURRY': [{ ing: 'Test chicken', qty: 20, unit: 'kg' }], RICE: [{ ing: 'Test dal', qty: 1, unit: 'kg' }] },
  recipeYields: { DAL: 100, 'CHICKEN CURRY': 100, RICE: 100 },
};
const DAILY = {
  items: [{ id: 'i1', desc: 'TEST DAL', pack: 'BAG X 15 KG', cat: 'DRY', cost: 75, limit: 0, prices: { '2026-12': 75 } }, { id: 'i2', desc: 'TEST CHICKEN', pack: 'CTN X 10 KG', cat: 'MEAT', cost: 100, limit: 0, prices: { '2026-12': 100 } }],
  groups: [], months: {}, dayLocks: {}, dayReviews: {}, dayRequests: [], budget: { months: {} },
};
const info = x => Object.assign({ method: ['Cook it.'], allergens: [], portion: '' }, x);
function book() {
  return {
    fileName: 'test book.xlsx',
    materials: [{ name: 'Test dal', m: null }, { name: 'Test chicken bone', unit: 'kg', item: 'i2', size: 10 }, { name: 'Test spice', unit: 'kg' }],
    recipes: [
      { name: 'DAL', yield: 1000, lines: [{ name: 'Test dal', q: 30, u: 'kg' }, { name: 'Test spice', q: 1, u: 'kg' }], info: info({ allergens: ['mustard'], portion: '150 ml' }), share: 100 },
      { name: 'CHICKEN CURRY', yield: 1000, lines: [{ name: 'Test chicken bone', q: 180, u: 'kg' }], info: info({ portion: '180 g', check: { g: 'g1', name: 'Test chicken bone' } }), share: 80 },
    ],
  };
}

test('recipe book', async t => {
  await wipeDatabase(url);
  const P = await startPortal(url);
  t.after(() => P.close());
  P.container.menu.now = P.container.menuCost.now = () => new Date('2026-12-14T08:00:00Z');
  const admin = await P.login('admin', ADMIN_PASSWORD);
  const made = await P.request('POST', '/api/admin/users', { cookie: admin, body: { username: 'chef.three', name: 'Chef Three', apps: { menucost: 'chef' } } });
  const first = await P.login('chef.three', made.json.tempPassword);
  await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: made.json.tempPassword, newPassword: 'test-person-pass-1' } });
  const chef = await P.login('chef.three', 'test-person-pass-1');

  await P.container.documents.replace('costing', 'admin', DAILY, 'test');
  const weeks = [{ menu: 'labour', start: START, rows: [{ id: 'l0', meal: 'lunch', label: '', d: seven('DAL') }, { id: 'l1', meal: 'dinner', label: '', d: seven('CHICKEN CURRY') }] }];
  assert.equal((await P.request('POST', '/api/menu/import', { cookie: admin, body: { weeks, fileName: 'm.xlsx' } })).status, 200);
  const post = (path, cookie, body) => P.request('POST', `/api/menucost/${path}`, { cookie, body });
  assert.equal((await post('import', admin, { file: OLD, fileName: 'old.json' })).status, 200);
  const data = async () => (await P.request('GET', '/api/apps/menucost/data', { cookie: admin })).json.doc;
  const doc0 = await data(), idOf = (doc, name, where = 'recipes') => Object.keys(doc[where]).find(id => doc[where][id].name.toUpperCase() === name.toUpperCase());
  const dalOld = idOf(doc0, 'DAL'), curryOld = idOf(doc0, 'CHICKEN CURRY'), riceOld = idOf(doc0, 'RICE'), dalMat = idOf(doc0, 'Test dal', 'materials');
  // the menu's DAL is linked to the old recipe on purpose: the link must follow the replacement
  const menuDal = Object.keys(P.container.documents.get('menu').doc.dishes).find(id => P.container.documents.get('menu').doc.dishes[id].name === 'DAL');
  assert.equal((await post('dish', admin, { links: [{ dish: menuDal, recipes: [dalOld] }] })).status, 200);
  const dailyBefore = JSON.stringify(P.container.documents.get('costing').doc), menuBefore = JSON.stringify(P.container.documents.get('menu').doc);
  const full = () => { const b = book(); b.materials[0].m = dalMat; b.off = [{ id: dalOld, by: 'DAL' }, { id: curryOld, by: 'CHICKEN CURRY' }]; return b; };

  await t.test('only an Admin replaces; a mistake changes nothing', async () => {
    assert.equal((await post('replace-recipes', chef, full())).status, 403);
    const clash = full(); clash.off = [{ id: dalOld, by: 'DAL' }];
    const r = await post('replace-recipes', admin, clash);
    assert.equal(r.status, 409, 'CHICKEN CURRY is here and not ticked');
    assert.match(r.json.error, /Tick it to be replaced/);
    const dup = full(); dup.materials[2] = { name: 'Test dal', unit: 'kg' };
    assert.equal((await post('replace-recipes', admin, dup)).status, 400, 'a material twice');
    const again = full(); again.materials[2] = { name: 'TEST  DAL ', unit: 'kg' }; again.materials[0] = { name: 'Other', m: dalMat };
    assert.equal((await post('replace-recipes', admin, again)).status, 409, 'a new material with the name of one that is here');
    const badItem = full(); badItem.materials[1].item = 'nope';
    assert.equal((await post('replace-recipes', admin, badItem)).status, 409);
    const badInfo = full(); badInfo.recipes[0].info.allergens = ['celery'];
    assert.equal((await post('replace-recipes', admin, badInfo)).status, 400);
    const badShare = full(); badShare.recipes[1].share = 0;
    assert.equal((await post('replace-recipes', admin, badShare)).status, 400);
    const noBy = full(); noBy.off.push({ id: riceOld, by: 'RICE' });
    assert.equal((await post('replace-recipes', admin, noBy)).status, 400, 'RICE is not in the book');
    const now = await data();
    assert.deepEqual([Object.keys(now.recipes).length, Object.keys(now.materials).length], [Object.keys(doc0.recipes).length, Object.keys(doc0.materials).length], 'nothing was added');
    assert.ok(!now.recipes[dalOld].off);
  });

  await t.test('an old recipe with a draft is not replaced', async () => {
    const r0 = (await data()).recipes[riceOld];
    assert.equal((await post('recipe', admin, { id: riceOld, ver: r0.ver, name: 'RICE', yield: 100, lines: [{ id: 'i1', m: dalMat, q: 2, u: 'kg' }] })).status, 200);
    const b = full(); b.off.push({ id: riceOld, by: 'DAL' });
    const r = await post('replace-recipes', admin, b);
    assert.equal(r.status, 409);
    assert.match(r.json.error, /has a draft/);
    const d = (await data()).recipes[riceOld];
    assert.equal((await post('discard', admin, { id: riceOld, ver: d.ver })).status, 200);
  });

  await t.test('the book replaces the old recipes in one step', async () => {
    const r = await post('replace-recipes', admin, full());
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.recipes, r.json.off, r.json.materials, r.json.linked, r.json.dishes, r.json.shares], [2, 2, 2, 1, 1, 1]);
    const doc = await data();
    const dal = Object.keys(doc.recipes).find(id => doc.recipes[id].name === 'DAL' && !doc.recipes[id].off);
    const curry = Object.keys(doc.recipes).find(id => doc.recipes[id].name === 'CHICKEN CURRY' && !doc.recipes[id].off);
    assert.ok(dal && curry && dal !== dalOld && curry !== curryOld);
    assert.deepEqual([doc.recipes[dal].yield, doc.recipes[dal].ver, doc.recipes[dal].lines[0].m, !!doc.recipes[dal].approved], [1000, 1, dalMat, true]);
    assert.deepEqual(doc.recipes[dal].info, { method: ['Cook it.'], allergens: ['mustard'], portion: '150 ml' });
    assert.equal(doc.recipes[dal].log[0].what, 'book');
    // old recipes: switched off, kept, with the reason in their history
    for (const id of [dalOld, curryOld]) {
      const old = doc.recipes[id];
      assert.equal(old.off, true);
      assert.ok(old.lines.length, 'never deleted');
      assert.match(old.log[old.log.length - 1].note, /Replaced by .* \(test book\.xlsx\)/);
    }
    assert.ok(!doc.recipes[riceOld].off, 'a recipe not ticked stays');
    // new materials: priced by their Daily Costing item; one without an item is "not linked"
    const bone = doc.materials[idOf(doc, 'Test chicken bone', 'materials')], spice = doc.materials[idOf(doc, 'Test spice', 'materials')];
    assert.deepEqual([bone.link.item, bone.link.size], ['i2', 10]);
    assert.equal(spice.link, undefined);
    assert.deepEqual(doc.dishes[menuDal].r, [dal], 'the link moved to the new recipe');
    // the portion check and the share
    const check = doc.recipes[curry].info.check;
    assert.deepEqual([check.g, doc.materials[check.m].name], ['g1', 'Test chicken bone']);
    const shares = Object.values(doc.shares.labour);
    assert.deepEqual(shares.map(s => s.p), [80]);
    // the cost of the week uses the new recipes
    const audit = (await P.container.audit.recent(50)).filter(a => a.action === 'menucost-replace');
    assert.equal(audit.length, 1);
    assert.deepEqual([audit[0].details.fileName, audit[0].details.recipes, audit[0].details.off], ['test book.xlsx', 2, 2]);
    assert.equal(audit[0].details.rev, undefined);
  });

  await t.test('an old recipe is not used again while a new one has its name', async () => {
    const doc = await data();
    assert.equal((await post('recipe-off', admin, { id: dalOld, ver: doc.recipes[dalOld].ver, off: false })).status, 400, 'two recipes named DAL');
  });

  await t.test('details: a Chef may change them, without approval or a new version', async () => {
    const doc = await data(), dal = Object.keys(doc.recipes).find(id => doc.recipes[id].name === 'DAL' && !doc.recipes[id].off), ver = doc.recipes[dal].ver;
    const r = await post('info', chef, { id: dal, method: ['1. Wash.', 'Boil.'], allergens: ['milk'], portion: '150 ml', check: null });
    assert.equal(r.status, 200, r.text);
    const after = (await data()).recipes[dal];
    assert.deepEqual(after.info, { method: ['Wash.', 'Boil.'], allergens: ['milk'], portion: '150 ml' });
    assert.equal(after.ver, ver);
    assert.equal(after.log[after.log.length - 1].what, 'info');
    assert.equal((await post('info', chef, { id: dal, method: ['اغسل'] })).status, 400, 'English only');
    assert.equal((await post('info', chef, { id: 'r999', method: [] })).status, 409);
  });

  await t.test('the portion guide: only an Admin changes it', async () => {
    const g = { rows: [{ id: 'g1', name: 'Chicken on the bone, raw', min: 170, max: 190, unit: 'g' }], notes: ['Test note.'] };
    assert.equal((await post('guide', chef, g)).status, 403);
    assert.equal((await post('guide', admin, { rows: [] })).status, 400);
    assert.equal((await post('guide', admin, g)).status, 200);
    const doc = await data();
    assert.deepEqual([doc.guide.rows.length, doc.guide.rows[0].max, doc.guide.notes], [1, 190, ['Test note.']]);
    assert.ok(doc.guide.by && doc.guide.at);
  });

  await t.test('Daily Costing and the Menu are only read', async () => {
    assert.equal(JSON.stringify(P.container.documents.get('costing').doc), dailyBefore);
    assert.equal(JSON.stringify(P.container.documents.get('menu').doc), menuBefore);
  });
});
