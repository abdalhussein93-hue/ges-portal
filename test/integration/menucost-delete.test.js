'use strict';
/** Deleting in Menu Costing, to start again: who may, what stays, the copy made first. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');

const url = testDatabaseUrl(), START = '2026-12-12';
const seven = v => Array(7).fill(v);
const OLD = {
  prices: [{ name: 'Test dal', unit: 'kg', packQty: 1, packPrice: 6 }, { name: 'Test rice', unit: 'kg', packQty: 1, packPrice: 3 }, { name: 'Test salt', unit: 'kg', packQty: 1, packPrice: 1 }],
  recipes: { DAL: [{ ing: 'Test dal', qty: 10, unit: 'kg' }, { ing: 'Test salt', qty: 1, unit: 'kg' }], RICE: [{ ing: 'Test rice', qty: 15, unit: 'kg' }], 'DAL RICE': [{ ing: 'Test rice', qty: 5, unit: 'kg' }] },
  recipeYields: { DAL: 100, RICE: 100, 'DAL RICE': 100 },
};
const DAILY = { items: [{ id: 'i1', desc: 'TEST DAL', pack: 'BAG X 15 KG', cat: 'DRY', cost: 75, limit: 0, prices: { '2026-12': 75 } }], groups: [], months: {}, dayLocks: {}, dayReviews: {}, dayRequests: [], budget: { months: {} } };

test('deleting in Menu Costing', async t => {
  await wipeDatabase(url);
  const P = await startPortal(url);
  t.after(() => P.close());
  P.container.menu.now = P.container.menuCost.now = () => new Date('2026-12-14T08:00:00Z');
  const admin = await P.login('admin', ADMIN_PASSWORD);
  const made = await P.request('POST', '/api/admin/users', { cookie: admin, body: { username: 'chef.four', name: 'Chef Four', apps: { menucost: 'chef' } } });
  const first = await P.login('chef.four', made.json.tempPassword);
  await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: made.json.tempPassword, newPassword: 'test-person-pass-1' } });
  const chef = await P.login('chef.four', 'test-person-pass-1');

  await P.container.documents.replace('costing', 'admin', DAILY, 'test');
  const weeks = [{ menu: 'labour', start: START, rows: [{ id: 'l0', meal: 'lunch', label: '', d: seven('DAL') }, { id: 'l1', meal: 'lunch', label: '', d: seven('DAL RICE') }, { id: 'l2', meal: 'dinner', label: '', d: seven('RICE') }] }];
  assert.equal((await P.request('POST', '/api/menu/import', { cookie: admin, body: { weeks, fileName: 'm.xlsx' } })).status, 200);
  const post = (path, cookie, body) => P.request('POST', `/api/menucost/${path}`, { cookie, body });
  assert.equal((await post('import', admin, { file: OLD, fileName: 'old.json' })).status, 200);
  const data = async () => (await P.request('GET', '/api/apps/menucost/data', { cookie: admin })).json.doc;
  const doc0 = await data(), find = (doc, where, name) => Object.keys(doc[where]).find(id => doc[where][id].name === name);
  const dal = find(doc0, 'recipes', 'DAL'), rice = find(doc0, 'recipes', 'RICE'), mixed = find(doc0, 'recipes', 'DAL RICE');
  const salt = find(doc0, 'materials', 'Test salt'), dalM = find(doc0, 'materials', 'Test dal');
  const dishes = P.container.documents.get('menu').doc.dishes, dish = name => Object.keys(dishes).find(id => dishes[id].name === name);
  // DAL RICE is made of two recipes; RICE has a percentage
  assert.equal((await post('dish', admin, { links: [{ dish: dish('DAL RICE'), recipes: [dal, rice] }, { dish: dish('RICE'), recipes: [rice] }] })).status, 200);
  assert.equal((await post('share', admin, { menu: 'labour', shares: [{ dish: dish('RICE'), p: 50 }] })).status, 200);
  assert.equal((await post('link', admin, { links: [{ id: dalM, item: 'i1', size: 15 }] })).status, 200);
  const dailyBefore = JSON.stringify(P.container.documents.get('costing').doc), menuBefore = JSON.stringify(P.container.documents.get('menu').doc);
  const copies = async () => (await P.container.documents.repo.listSnapshots('menucost')).filter(s => s.label.startsWith('Before delete'));

  await t.test('only an Admin, only with DELETE typed; a refused delete makes no copy', async () => {
    assert.equal((await post('delete', chef, { recipes: 'all', confirm: 'DELETE' })).status, 403);
    assert.equal((await post('delete', admin, { recipes: 'all' })).status, 400);
    assert.equal((await post('delete', admin, { recipes: 'all', confirm: 'delete' })).status, 400);
    assert.equal((await post('delete', admin, { confirm: 'DELETE' })).status, 400, 'nothing ticked');
    assert.equal((await post('delete', admin, { recipes: ['r999'], confirm: 'DELETE' })).status, 409);
    const used = await post('delete', admin, { materials: [salt], confirm: 'DELETE' });
    assert.equal(used.status, 409, 'Test salt is in DAL');
    assert.match(used.json.error, /Test salt is used by the recipe DAL/);
    assert.equal((await copies()).length, 0);
    assert.equal(Object.keys((await data()).recipes).length, 3);
  });

  await t.test('ticked recipes: deleted for good; a dish that used them keeps the rest', async () => {
    const r = await post('delete', admin, { recipes: [dal], materials: [salt], confirm: 'DELETE' });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.recipes, r.json.materials, r.json.unlinked], [1, 1, 1]);
    const doc = await data();
    assert.equal(doc.recipes[dal], undefined);
    assert.equal(doc.materials[salt], undefined);
    assert.deepEqual(doc.dishes[dish('DAL RICE')].r, [rice], 'DAL RICE keeps RICE');
    const [copy] = await copies();
    assert.equal(copy.id, r.json.backup);
    const saved = await P.container.documents.repo.getSnapshot('menucost', copy.id);
    assert.ok(saved.doc.recipes[dal], 'the copy has what was deleted');
    const audit = (await P.container.audit.recent(50)).filter(a => a.action === 'menucost-delete');
    assert.equal(audit[0].details.recipeNames, 'DAL');
    assert.equal(audit[0].details.materialNames, 'Test salt');
  });

  await t.test('a ticked dish loses its choices: recipes and percentages', async () => {
    const r = await post('delete', admin, { dishes: [dish('RICE')], confirm: 'DELETE' });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.dishes, r.json.shares], [1, 1]);
    const doc = await data();
    assert.equal(doc.dishes[dish('RICE')], undefined);
    assert.ok(doc.dishes[dish('DAL RICE')], 'another dish keeps its choice');
    assert.equal(Object.keys(doc.shares.labour || {}).length, 0);
  });

  await t.test('start again: everything ticked is deleted, a copy is kept, other systems untouched', async () => {
    const r = await post('delete', admin, { recipes: 'all', dishes: 'all', materials: 'all', confirm: 'DELETE' });
    assert.equal(r.status, 200, r.text);
    const doc = await data();
    assert.deepEqual([doc.recipes, doc.materials, doc.dishes, doc.shares], [{}, {}, {}, {}]);
    const all = await copies();
    assert.equal(all.length, 3, 'one copy before each delete');
    const saved = await P.container.documents.repo.getSnapshot('menucost', r.json.backup);
    assert.ok(saved.doc.recipes[rice] && saved.doc.recipes[mixed]);
    assert.equal(JSON.stringify(P.container.documents.get('costing').doc), dailyBefore);
    assert.equal(JSON.stringify(P.container.documents.get('menu').doc), menuBefore);
    assert.equal((await post('delete', admin, { recipes: 'all', confirm: 'DELETE' })).status, 400, 'nothing left to delete');
  });

  await t.test('after starting again, a recipe book brings the recipes in', async () => {
    const r = await post('replace-recipes', admin, {
      fileName: 'book.xlsx', off: [], materials: [{ name: 'Test dal', unit: 'kg', item: 'i1', size: 15 }],
      recipes: [{ name: 'DAL', yield: 1000, lines: [{ name: 'Test dal', q: 30, u: 'kg' }], info: { method: [], allergens: [], portion: '' }, share: 100 }],
    });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.recipes, r.json.materials, r.json.linked], [1, 1, 1]);
  });
});
