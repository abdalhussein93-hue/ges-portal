'use strict';
/** Menu Costing on a real database: import, prices from Daily Costing, recipes with approval, dishes, access. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');

const url = testDatabaseUrl(), START = '2026-12-12';
const seven = v => Array(7).fill(v);
const ROWS = [{ id: 'b0', meal: 'breakfast', label: '', d: seven('TEA') }, { id: 'l0', meal: 'lunch', label: '', d: ['DAL', 'DAL', 'DAL', 'DALL', 'DAL', 'DAL', 'DAL'] }];
const OLD = {
  prices: [{ name: 'Chana dal', unit: 'kg', packQty: 1, packPrice: 6 }, { name: 'Sugar', unit: 'kg', packQty: 50, packPrice: 100 }],
  recipes: { DAL: [{ ing: 'Chana dal', qty: 10, unit: 'kg' }], TEA: [{ ing: 'Sugar', qty: 2, unit: 'kg' }] }, recipeYields: { DAL: 100, TEA: 100 },
};
const DAILY = {
  items: [{ id: 'i1', desc: 'CHANA DAL', pack: 'BAG × 15 KG', cat: 'Dry', cost: 75, limit: 0, prices: { '2026-12': 75, '2026-12-16': 90 } }],
  budget: { months: { '2026-12': { cats: [{ id: 'labour', name: 'Labour', rate: 9 }], days: { 12: { labour: 300 } }, extras: [] } } },
};

test('menu costing', async t => {
  await wipeDatabase(url);
  const P = await startPortal(url);
  t.after(() => P.close());
  P.container.menu.now = P.container.menuCost.now = () => new Date('2026-12-14T08:00:00Z');
  const admin = await P.login('admin', ADMIN_PASSWORD);
  const person = async (username, body) => {
    const made = await P.request('POST', '/api/admin/users', { cookie: admin, body: Object.assign({ username, name: username }, body) });
    assert.equal(made.status, 200, made.text);
    const first = await P.login(username, made.json.tempPassword);
    await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: made.json.tempPassword, newPassword: 'test-person-pass-1' } });
    return P.login(username, 'test-person-pass-1');
  };
  const chef = await person('chef.one', { apps: { menucost: 'chef' } });
  const menuOnly = await person('menu.one', { apps: { menu: 'viewer', costing: 'viewer' } });
  const far = await person('far.one', { apps: { menucost: 'chef' }, camps: [] });

  const post = (path, cookie, body) => P.request('POST', `/api/menucost/${path}`, { cookie, body });
  const ok = async (path, cookie, body) => { const r = await post(path, cookie, body); assert.equal(r.status, 200, `${path}: ${r.text}`); return r.json; };
  const refused = async (status, path, cookie, body, text) => { const r = await post(path, cookie, body); assert.equal(r.status, status, `${path}: ${r.text}`); if (text) assert.match(r.json.error, text); };
  const data = async (cookie = admin) => (await P.request('GET', '/api/apps/menucost/data', { cookie })).json.doc;
  const cost = async (cookie = admin) => P.request('GET', `/api/menucost/week?menu=labour&start=${START}`, { cookie });
  const idOf = async (kind, name) => Object.entries((await data())[kind]).find(x => x[1].name === name)[0];

  await P.container.documents.replace('costing', 'admin', DAILY, 'test');
  const menus = await P.request('POST', '/api/menu/import', { cookie: admin, body: { weeks: [{ menu: 'labour', start: START, rows: ROWS }], fileName: 'm.xlsx' } });
  assert.equal(menus.status, 200, menus.text);
  const menuBefore = JSON.stringify(P.container.documents.get('menu').doc), dailyBefore = JSON.stringify(P.container.documents.get('costing').doc);

  await t.test('only people with a role here see costs', async () => {
    for (const path of ['/api/menucost/sources', `/api/menucost/week?menu=labour&start=${START}`, '/api/apps/menucost/data']) {
      assert.equal((await P.request('GET', path, { cookie: menuOnly })).status, 403, path);
      assert.equal((await P.request('GET', path, { cookie: far })).status, 403, path);
      assert.equal((await P.request('GET', path)).status, 401, path);
    }
    assert.equal((await P.request('GET', '/menu-costing/', { cookie: menuOnly })).status, 302);
    const noViewer = await person('v.one', { apps: { menucost: 'viewer' } });
    assert.equal((await P.request('GET', '/api/menucost/sources', { cookie: noViewer })).status, 403, 'there is no Viewer: the role is not given');
    assert.deepEqual((await cost()).json, { ready: false });
  });

  await t.test('only an Admin imports; a second import changes nothing', async () => {
    await refused(403, 'import', chef, { file: OLD });
    await refused(400, 'import', admin, { file: { items: [] } }, /backup file/);
    const r = await ok('import', admin, { file: OLD, fileName: 'old.json' });
    assert.deepEqual([r.recipes, r.materials, r.kept], [2, 2, 0]);
    const again = await ok('import', admin, { file: Object.assign({}, OLD, { prices: OLD.prices.map(p => Object.assign({}, p, { packPrice: 999 })) }) });
    assert.deepEqual([again.recipes, again.materials, again.kept, again.rev], [0, 0, 2, r.rev]);
    const c = (await cost()).json;
    assert.ok(Math.abs(c.before.days[0] - 0.64) < 1e-9);
    assert.equal(c.target, 9);
    assert.deepEqual(c.before.unknown, ['DALL']);
  });

  await t.test('recipes from Excel: only an Admin; a recipe that is here is never changed', async () => {
    const dal = (await data()).recipes[await idOf('recipes', 'DAL')];
    const body = approve => ({
      fileName: 'recipes.xlsx', approve, newMaterials: [{ name: 'Rose water', unit: 'ltr' }, { name: 'sugar', unit: 'kg' }],
      recipes: [
        { name: 'dal', yield: 10, lines: [{ name: 'Sugar', q: 1, u: 'kg' }] },
        { name: approve ? 'KHEER' : 'PAYASAM', yield: 1000, lines: [{ name: 'SUGAR', q: 20, u: 'kg' }, { name: 'Rose water', q: 500, u: 'ml' }] },
      ],
    });
    await refused(403, 'import-recipes', chef, body(false));
    await refused(400, 'import-recipes', admin, Object.assign(body(false), { recipes: [] }), /No recipes/);
    await refused(400, 'import-recipes', admin, Object.assign(body(false), { newMaterials: [] }), /PAYASAM: "Rose water" is not a material here/);
    await refused(400, 'import-recipes', admin, Object.assign(body(false), { recipes: [{ name: 'X1', yield: 0, lines: [{ name: 'Sugar', q: 1, u: 'kg' }] }] }), /X1: Enter for how many people/);
    await refused(400, 'import-recipes', admin, Object.assign(body(false), { newMaterials: [{ name: 'Rose water' }] }), /write its unit/);
    const before = await data();
    assert.equal(Object.values(before.materials).some(m => m.name === 'Rose water'), false, 'a refused file adds nothing');

    const wait = await ok('import-recipes', admin, body(false));
    assert.deepEqual([wait.recipes, wait.materials, wait.kept], [1, 1, 1]);
    let doc = await data();
    assert.deepEqual(doc.recipes[await idOf('recipes', 'DAL')], dal, 'DAL is as it was');
    const payasam = Object.values(doc.recipes).find(r => r.name === 'PAYASAM');
    assert.equal(payasam.lines, null, 'not in the costs before an Admin approves');
    assert.equal(payasam.draft.status, 'submitted');
    assert.deepEqual(payasam.draft.lines.map(l => [doc.materials[l.m].name, l.q, l.u]), [['Sugar', 20, 'kg'], ['Rose water', 500, 'ml']]);
    assert.equal(Object.values(doc.materials).filter(m => /^sugar$/i.test(m.name)).length, 1, 'a material that is here is not added again');

    const yes = await ok('import-recipes', admin, body(true));
    assert.deepEqual([yes.recipes, yes.materials, yes.kept], [1, 0, 1]);
    doc = await data();
    const kheer = Object.values(doc.recipes).find(r => r.name === 'KHEER');
    assert.equal(kheer.draft, undefined);
    assert.equal(kheer.lines.length, 2);
    assert.equal(kheer.approved.byUser, 'admin');
    assert.equal(kheer.log[0].what, 'excel');
    assert.equal((await ok('import-recipes', admin, body(true))).kept, 2, 'the same file again changes nothing');
    const audit = (await P.container.audit.recent(100)).filter(a => a.action === 'menucost-import' && a.details && a.details.from === 'excel');
    assert.equal(audit.length, 3);
    const p = await idOf('recipes', 'PAYASAM');
    await ok('decide', admin, { id: p, ver: (await data()).recipes[p].ver, approve: true });
    assert.equal((await data()).recipes[p].lines.length, 2, 'approved like any recipe that waited');
  });

  await t.test('prices come from Daily Costing, by date', async () => {
    const id = await idOf('materials', 'Chana dal');
    await refused(403, 'link', chef, { links: [{ id, item: 'i1', size: 15 }] });
    await refused(409, 'link', admin, { links: [{ id, item: 'nope', size: 15 }] });
    await refused(400, 'link', admin, { links: [{ id, item: 'i1', size: 0 }] }, /how many kg/);
    await refused(409, 'link', admin, { links: [{ id: '__proto__', item: 'i1', size: 1 }] });
    await ok('link', admin, { links: [{ id, item: 'i1', size: 15 }] });
    const days = (await cost()).json.before.days;
    assert.ok(Math.abs(days[0] - 0.54) < 1e-9, '75 / 15 kg = 5 a kg');
    assert.ok(Math.abs(days[4] - 0.64) < 1e-9, 'the new price from 16 Dec');
  });

  await t.test('a dish written in another way is linked to its recipe', async () => {
    const dish = Object.entries(P.container.documents.get('menu').doc.dishes).find(x => x[1].name === 'DALL')[0], r = await idOf('recipes', 'DAL');
    await refused(403, 'dish', chef, { links: [{ dish, recipes: [r] }] });
    await refused(400, 'dish', admin, { links: [{ dish, recipes: ['r99'] }] });
    await refused(409, 'dish', admin, { links: [{ dish: 'constructor', recipes: [r] }] });
    await ok('dish', admin, { links: [{ dish, recipes: [r] }] });
    assert.deepEqual((await cost()).json.before.unknown, []);
  });

  await t.test('the Chef changes a recipe; costs change only after the Admin approves', async () => {
    const id = await idOf('recipes', 'DAL'), before = (await cost()).json.before.days[0];
    const now = async () => (await data()).recipes[id];
    const r = await now(), body = { id, ver: r.ver, name: 'DAL', yield: 100, lines: [Object.assign({}, r.lines[0], { q: 20 })] };
    const saved = await ok('recipe', chef, body);
    await refused(409, 'recipe', admin, body, /Someone else/);
    assert.equal((await cost()).json.before.days[0], before, 'a draft is not in the costs');
    await refused(409, 'decide', admin, { id, ver: saved.ver, approve: true });
    let s = await ok('send', chef, { id, ver: saved.ver });
    await refused(403, 'decide', chef, { id, ver: s.ver, approve: true });
    await refused(409, 'recipe', chef, Object.assign({}, body, { ver: s.ver }), /waiting for approval/);
    const home = await P.request('GET', '/api/admin/summary', { cookie: admin });
    assert.equal(home.json.camps.find(c => c.id === 'gv').menucost.waiting, 1);
    await refused(400, 'decide', admin, { id, ver: s.ver, approve: false, note: ' ' }, /reason/);
    s = await ok('decide', admin, { id, ver: s.ver, approve: false, note: 'too much' });
    assert.equal((await now()).draft.note, 'too much');
    s = await ok('send', chef, { id, ver: s.ver });
    await ok('decide', admin, { id, ver: s.ver, approve: true });
    const after = await now(), last = after.log[after.log.length - 1];
    assert.equal(after.draft, undefined);
    assert.deepEqual(last.changes, [{ what: 'line', m: 'Chana dal', from: '10 kg', to: '20 kg' }]);
    assert.ok(Math.abs(last.cost.from - 0.5) < 1e-9 && Math.abs(last.cost.to - 1) < 1e-9);
    assert.ok(Math.abs((await cost()).json.before.days[0] - 1.04) < 1e-9);
  });

  await t.test('a new recipe: one name once; the Chef can add a material but gives no price', async () => {
    const m = await ok('material', chef, { name: 'Saffron', unit: 'kg', own: 50 });
    assert.equal((await data()).materials[m.id].own, undefined);
    await refused(403, 'material', chef, { id: m.id, name: 'X', unit: 'kg' });
    await refused(400, 'material', admin, { name: 'SAFFRON', unit: 'kg' }, /already/);
    const lines = [{ id: 'a', m: m.id, q: 1, u: 'g' }];
    await refused(400, 'recipe', chef, { name: 'dal', yield: 10, lines }, /already a recipe/);
    const r = await ok('recipe', chef, { name: 'mandi', yield: 10, lines });
    assert.equal((await data()).recipes[r.id].lines, null);
    await refused(400, 'material', admin, { id: m.id, name: 'Saffron', unit: 'kg', units: [{ name: 'box', size: -1 }] });
    await ok('material', admin, { id: m.id, name: 'Saffron', own: 50, units: [{ name: 'box', size: 0.005 }] });
    const box = await ok('recipe', chef, { id: r.id, ver: r.ver, name: 'mandi', yield: 10, lines: [{ id: 'a', m: m.id, q: 1, u: 'box' }] });
    await refused(400, 'material', admin, { id: m.id, name: 'Saffron', own: 50, units: [] }, /used in a recipe/);
    assert.equal((await ok('discard', chef, { id: r.id, ver: box.ver })).removed, true);
  });

  await t.test('a stopped recipe is kept, and its dish says so', async () => {
    const id = await idOf('recipes', 'TEA'), ver = (await data()).recipes[id].ver;
    await refused(403, 'recipe-off', chef, { id, ver, off: true });
    const r = await ok('recipe-off', admin, { id, ver, off: true });
    assert.deepEqual((await cost()).json.before.unknown, ['TEA']);
    await ok('recipe-off', admin, { id, ver: r.ver, off: false });
  });

  await t.test('an Admin enters how many people take a dish', async () => {
    const dishes = P.container.documents.get('menu').doc.dishes, dish = Object.keys(dishes).find(id => dishes[id].name === 'TEA');
    const before = (await cost()).json.before.days[0], tea = 0.04;
    await refused(403, 'share', chef, { menu: 'labour', shares: [{ dish, p: 50 }] });
    for (const p of [0, 101, 1.5, '50', null]) await refused(400, 'share', admin, { menu: 'labour', shares: [{ dish, p }] }, /1 to 100/);
    await refused(400, 'share', admin, { menu: 'x', shares: [{ dish, p: 50 }] });
    await refused(409, 'share', admin, { menu: 'labour', shares: [{ dish: '__proto__', p: 50 }] });
    assert.equal((await ok('share', admin, { menu: 'labour', shares: [{ dish, p: 50 }] })).count, 1);
    assert.ok(Math.abs((await cost()).json.before.days[0] - (before - tea / 2)) < 1e-9);
    assert.equal((await ok('share', admin, { menu: 'labour', shares: [{ dish, p: 50 }] })).count, 0, 'the same again saves nothing');
    await ok('share', admin, { menu: 'labour', shares: [{ dish, p: 100 }] });
    assert.ok(Math.abs((await cost()).json.before.days[0] - before) < 1e-9);
  });

  await t.test('a download of costs is recorded, and only for people with a role here', async () => {
    const good = { format: 'Excel', what: ['cost', 'recipes'], menus: ['labour'], weeks: [START], recipe: null };
    await refused(403, 'download', menuOnly, good);
    await ok('download', chef, good);
    for (const bad of [{ format: 'x' }, { what: [] }, { what: ['<b>'] }, { menus: ['x'] }, { weeks: ['2026-12-13'] }]) await refused(400, 'download', chef, Object.assign({}, good, bad));
    const log = await P.request('GET', '/api/admin/audit', { cookie: admin }), found = log.json.filter(e => e.action === 'menucost-download');
    assert.equal(found.length, 1);
    assert.deepEqual(found[0].details, { format: 'Excel', what: 'cost, recipes', menus: 'Labour', weeks: START });
  });

  await t.test('the number of C2 people', async () => {
    await refused(403, 'people', chef, { from: START, n: 40 });
    await refused(400, 'people', admin, { from: 'x', n: 40 });
    await refused(400, 'people', admin, { from: START, n: '' });
    await ok('people', admin, { from: START, n: 40 });
    await ok('people', admin, { from: '2026-12-19', n: 45 });
    assert.deepEqual(Object.keys((await data()).people.c2), [START, '2026-12-19']);
  });

  await t.test('a browser cannot write this data itself, and nothing changed in the other systems', async () => {
    const r = await P.request('POST', '/api/apps/menucost/patch', { cookie: admin, body: { baseRev: 1, ops: [{ o: 's', p: ['people'], v: {} }] } });
    assert.equal(r.status, 403, r.text);
    assert.ok(Object.keys((await data()).people.c2).length === 2);
    assert.equal(JSON.stringify(P.container.documents.get('menu').doc), menuBefore);
    assert.equal(JSON.stringify(P.container.documents.get('costing').doc), dailyBefore);
  });

  await t.test('the page gets prices and menus, but not the rest of Daily Costing', async () => {
    const r = (await P.request('GET', '/api/menucost/sources', { cookie: chef })).json;
    assert.deepEqual(Object.keys(r).sort(), ['budget', 'dishes', 'items', 'stamp', 'weeks']);
    assert.equal(r.items[0].limit, undefined);
    assert.equal(r.weeks[`labour_${START}`].log, undefined);
    assert.deepEqual((await P.request('GET', `/api/menucost/sources?have=${r.stamp}`, { cookie: chef })).json, { stamp: r.stamp, same: true });
  });
});
