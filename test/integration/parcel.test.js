'use strict';
/** Parcel Orders on a real database: orders, the comparison with Camp Management and Dining Halls, roles, history, kept days. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');

const url = testDatabaseUrl(), TODAY = '2026-03-10', YESTERDAY = '2026-03-09', TOMORROW = '2026-03-11';
const time = (day, hhmm) => new Date(`${day}T${hhmm}:00+04:00`); // camp time
const beds = (company, food, n) => Array.from({ length: n }, (_, i) => ({ status: 'occupied', company, food, name: `P${i}` }));

/** ALPHA CO: 4 Senior + 6 Worker, BETA CO: 5 Worker, GES: 3; another camp has GAMMA CO. */
function campDoc(alphaWorkers = 6) {
  const room = list => ({ rooms: { R: { number: 'R', beds: list } } });
  return {
    campList: ['Global Village', 'Second Camp'], companies: ['ALPHA CO', 'BETA CO', 'GES', 'GAMMA CO'], foodCategories: ['Senior', 'Worker'], historyLog: [],
    BLOCKS_META: { A: { name: 'A' }, B: { name: 'B' }, S: { name: 'S', camp: 'Second Camp' } },
    campData: { A: room(beds('ALPHA CO', 'Senior', 4).concat(beds('ALPHA CO', 'Worker', alphaWorkers))), B: room(beds('BETA CO', 'Worker', 5).concat(beds('GES', 'Senior', 3))), S: room(beds('GAMMA CO', 'Worker', 2)) },
  };
}
function diningDoc() {
  const people = [];
  const add = (company, n, letter, hall = 'Senior') => { for (let i = 1; i <= n; i++) people.push({ id: `${letter}${i}`, name: `${letter}${i}`, company, room: '', hall, barcode: `${letter}0000${i}`, allowed: true }); };
  add('ALPHA CO', 9, 'A'); add('Beta Company', 5, 'B'); add('GES', 2, 'G'); add('ALPHA CO', 2, 'W', 'Worker2');
  return { version: 1, nextBarcode: 1001, companies: ['ALPHA CO', 'Beta Company'], settings: {}, people };
}

test('parcel orders', async t => {
  await wipeDatabase(url);
  let P = await startPortal(url);
  t.after(() => P.close());
  let clock = time(TODAY, '08:00');
  const useClock = () => { P.container.parcel.now = P.container.dining.now = P.container.summary.now = () => clock; };
  useClock();
  const admin = await P.login('admin', ADMIN_PASSWORD);
  const person = async (username, body) => {
    const made = await P.request('POST', '/api/admin/users', { cookie: admin, body: Object.assign({ username, name: username }, body) });
    assert.equal(made.status, 200, made.text);
    const first = await P.login(username, made.json.tempPassword);
    await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: made.json.tempPassword, newPassword: 'test-person-pass-1' } });
    return P.login(username, 'test-person-pass-1');
  };
  const supervisor = await person('sup.one', { apps: { parcel: 'operator' }, camps: ['gv'] });
  const viewer = await person('view.one', { apps: { parcel: 'viewer' }, camps: ['gv'] });
  const guard = await person('gate.one', { apps: { dining: 'operator' }, camps: ['gv'] });

  const post = (path, cookie, body) => P.request('POST', `/api/parcel/${path}`, { cookie, body });
  const ok = async (path, cookie, body) => { const r = await post(path, cookie, body); assert.equal(r.status, 200, `${path}: ${r.text}`); return r.json; };
  const refused = async (status, path, cookie, body, text) => { const r = await post(path, cookie, body); assert.equal(r.status, status, `${path}: ${r.text}`); if (text) assert.match(r.json.error, text); };
  const day = async (d = TODAY, cookie = admin) => { const r = await P.request('GET', `/api/parcel/day?day=${d}`, { cookie }); assert.equal(r.status, 200, r.text); return r.json; };
  const meal = (view, id) => view.meals.find(m => m.id === id);
  const row = (m, key) => m.rows.find(r => r.key === key);
  const lunch = async (key, d) => row(meal(await day(d), 'Lunch'), key);
  const scan = async (barcode, hall = 'Senior') => { const r = await P.request('POST', '/api/dining/scan', { cookie: guard, body: { hall, barcode } }); assert.equal(r.json.result, 'allowed', r.text); };

  await P.container.documents.replace('camp', 'admin', campDoc(), 'test');
  await P.container.documents.replace('dining', 'admin', diningDoc(), 'test');

  await t.test('companies come from Camp Management; nothing is saved by looking', async () => {
    const v = await day(undefined, supervisor);
    assert.deepEqual(v.companies.map(c => c.name), ['ALPHA CO', 'BETA CO'], 'GES and the other camp are left out');
    assert.deepEqual(v.categories, ['Senior', 'Worker']);
    assert.deepEqual(v.meals.map(m => [m.id, m.phase]), [['Breakfast', 'now'], ['Lunch', 'coming'], ['Dinner', 'coming']]);
    assert.deepEqual(row(meal(v, 'Lunch'), 'ALPHA CO').camp, { Senior: 4, Worker: 6 });
    assert.equal(P.container.documents.get('parcel').doc, null);
    assert.equal((await P.request('GET', '/api/admin/summary', { cookie: admin })).json.camps.find(c => c.id === 'gv').parcel, null);
  });

  await t.test('who may do what', async () => {
    const order = { day: TODAY, meal: 'Lunch', orders: [{ key: 'ALPHA CO', n: { Worker: 1 }, was: null }] };
    for (const path of ['/api/parcel/day', '/api/parcel/month', '/api/apps/parcel/data']) {
      assert.equal((await P.request('GET', path, { cookie: guard })).status, 403, path);
      assert.equal((await P.request('GET', path)).status, 401, path);
      assert.equal((await P.request('GET', path + '?camp=elsewhere', { cookie: supervisor })).status, 403, path);
      assert.equal((await P.request('GET', path, { cookie: viewer })).status, 200, path);
    }
    await refused(403, 'orders', viewer, order);
    await refused(403, 'links', supervisor, { links: [{ name: 'X', to: '' }] });
    await refused(403, 'halls', supervisor, { halls: { Senior: [] } });
    await refused(403, 'recount', supervisor, { day: TODAY, meal: 'Lunch' });
    assert.equal((await P.request('GET', '/api/parcel/names', { cookie: supervisor })).status, 403);
    await refused(400, 'orders', supervisor, Object.assign({}, order, { day: YESTERDAY }), /Only an Admin/);
    await refused(400, 'orders', supervisor, Object.assign({}, order, { day: '2026-05-01' }), /31 days ahead/);
    const direct = await P.request('POST', '/api/apps/parcel/patch', { cookie: admin, body: { baseRev: 0, ops: [{ o: 's', p: ['days'], v: {} }] } });
    assert.equal(direct.status, 403, 'not even an Admin writes the data directly');
  });

  await t.test('an order is saved by category, and a larger one needs a reason', async () => {
    const order = (n, why, was = null) => ({ day: TODAY, meal: 'Lunch', orders: [{ key: 'ALPHA CO', n, why, was }] });
    for (const bad of [{ Worker: -1 }, { Worker: 1.5 }, { Worker: '3' }, { Nothing: 3 }]) await refused(400, 'orders', supervisor, order(bad), /^ALPHA CO: /);
    await refused(400, 'orders', supervisor, { day: TODAY, meal: 'Supper', orders: order({}).orders }, /not in the settings/);
    await refused(409, 'orders', supervisor, { day: TODAY, meal: 'Lunch', orders: [{ key: 'GAMMA CO', n: { Worker: 1 }, was: null }] }, /not in the camp/);
    await refused(400, 'orders', supervisor, order({ Senior: 5 }), /larger than the company/);
    await refused(400, 'orders', supervisor, order({ Worker: 11 }, ' x '), /larger than the company/);
    assert.equal(P.container.documents.get('parcel').doc, null, 'a refused order saves nothing');
    assert.equal((await ok('orders', supervisor, order({ Senior: 1, Worker: 3 }))).count, 1);
    const a = await lunch('ALPHA CO');
    assert.deepEqual([a.parcel, a.parcelTotal, a.left, a.by], [{ Senior: 1, Worker: 3 }, 4, 6, 'sup.one']);
    const rev = P.container.documents.get('parcel').rev;
    assert.equal((await ok('orders', supervisor, order({ Senior: 1, Worker: 3, }, '', a.at))).count, 0);
    assert.equal(P.container.documents.get('parcel').rev, rev, 'the same order again saves nothing');
    assert.equal(row(meal(await day(), 'Dinner'), 'ALPHA CO').parcelTotal, 0, 'each meal is on its own');
  });

  await t.test('two people changing the same order: the second is told', async () => {
    const was = (await lunch('ALPHA CO')).at;
    clock = time(TODAY, '08:05');
    await ok('orders', admin, { day: TODAY, meal: 'Lunch', orders: [{ key: 'ALPHA CO', n: { Worker: 2 }, was }] });
    await refused(409, 'orders', supervisor, { day: TODAY, meal: 'Lunch', orders: [{ key: 'BETA CO', n: { Worker: 1 }, was: null }, { key: 'ALPHA CO', n: { Worker: 5 }, was }] }, /changed this order just now/);
    assert.equal((await lunch('BETA CO')).entered, false, 'the whole save is refused, not half of it');
  });

  await t.test('people who come in are subtracted at once; below zero is reported', async () => {
    const stream = await P.events(viewer, 'parcel');
    clock = time(TODAY, '12:00');
    for (let i = 1; i <= 8; i++) await scan(`A0000${i}`);
    assert.match(stream.text(), /event: scan/, 'open pages are told about a scan');
    stream.close();
    let a = await lunch('ALPHA CO');
    assert.deepEqual([a.campTotal, a.parcelTotal, a.dining, a.left], [10, 2, 8, 0]);
    await scan('A00009');
    a = await lunch('ALPHA CO');
    assert.equal(a.left, -1);
    const s = (await P.request('GET', '/api/admin/summary', { cookie: admin })).json.camps.find(c => c.id === 'gv').parcel;
    assert.deepEqual(s.below, [{ day: TODAY, meal: 'Lunch', companies: 1 }]);
    assert.equal(s.parcels, 2);
  });

  await t.test('someone let in again is one person, not two', async () => {
    await P.request('POST', '/api/dining/release', { cookie: admin, body: { hall: 'Senior' } });
    await scan('A00009');
    assert.equal((await lunch('ALPHA CO')).dining, 9);
  });

  await t.test('a company written differently in Dining Halls is reported, then linked by an Admin', async () => {
    await scan('B00001'); await scan('B00002'); await scan('G00001');
    let m = meal(await day(), 'Lunch');
    assert.deepEqual(m.other.unlinked, [{ name: 'Beta Company', n: 2 }]);
    assert.equal(m.other.own, 1);
    assert.equal(row(m, 'BETA CO').dining, 0);
    const names = (await P.request('GET', '/api/parcel/names', { cookie: admin })).json;
    assert.deepEqual(names.names.map(n => [n.name, n.same, n.people]), [['ALPHA CO', true, 11], ['Beta Company', false, 5]]);
    await refused(400, 'links', admin, { links: [{ name: 'Beta Company', to: 'NOBODY' }] }, /choose a company/);
    await ok('links', admin, { links: [{ name: 'Beta Company', to: 'BETA CO' }] });
    m = meal(await day(), 'Lunch');
    assert.deepEqual([m.other.unlinked.length, row(m, 'BETA CO').dining, row(m, 'BETA CO').left], [0, 2, 3]);
    await ok('links', admin, { links: [{ name: 'Beta Company', to: '' }] });
    assert.equal(meal(await day(), 'Lunch').other.ignored, 2);
    await ok('links', admin, { links: [{ name: 'Beta Company', to: null }] });
    assert.equal(meal(await day(), 'Lunch').other.unlinked.length, 1);
    await ok('links', admin, { links: [{ name: 'Beta Company', to: 'BETA CO' }] });
  });

  await t.test('who came in is compared by the food category of the hall; an Admin chooses the categories of a hall', async () => {
    const byCategory = async () => (await lunch('ALPHA CO')).parts.map(p => [p.lines.map(l => l.cat).join('+'), p.camp, p.parcel, p.dining, p.left]);
    const halls = (await day()).halls;
    assert.deepEqual(halls.filter(h => h.cats.length).map(h => [h.id, h.cats]), [['Senior', ['Senior']], ['Worker1', ['Worker']], ['Worker2', ['Worker']], ['Worker3', ['Worker']], ['Worker4', ['Worker']], ['Worker5', ['Worker']]], 'by the name of the hall');
    await scan('W00001', 'Worker2');
    assert.deepEqual(await byCategory(), [['Senior', 4, 0, 9, -5], ['Worker', 6, 2, 1, 3]]);
    for (const bad of [{}, { Nowhere: [] }, { Senior: ['Nothing'] }, { Senior: 'Senior' }, { Senior: ['Senior', 'Senior'] }]) await refused(400, 'halls', admin, { halls: bad });
    assert.equal((await ok('halls', admin, { halls: { Senior: ['Senior', 'Worker'] } })).count, 1);
    assert.equal((await ok('halls', admin, { halls: { Senior: ['Senior', 'Worker'] } })).count, 0);
    assert.deepEqual(await byCategory(), [['Senior+Worker', 10, 2, 10, -2]], 'together, because they share a hall');
    await ok('halls', admin, { halls: { Senior: [] } });
    const m = meal(await day(), 'Lunch');
    assert.deepEqual([m.other.halls, row(m, 'ALPHA CO').elsewhere, row(m, 'ALPHA CO').dining], [[{ hall: 'Senior', n: 11 }], 9, 10]);
    await ok('halls', admin, { halls: { Senior: ['Senior'] } });
  });

  await t.test('the people of a meal are kept when it ends, and people who move later change nothing', async () => {
    assert.equal(await P.container.parcel.keepPeople(), 1, 'breakfast is over');
    assert.equal(await P.container.parcel.keepPeople(), 0, 'only once');
    clock = time(TODAY, '17:01');
    assert.equal(await P.container.parcel.keepPeople(), 1);
    await P.container.documents.replace('camp', 'admin', campDoc(1), 'test');
    const v = await day();
    assert.equal(row(meal(v, 'Lunch'), 'ALPHA CO').campTotal, 10, 'lunch is over');
    assert.ok(meal(v, 'Lunch').kept);
    assert.equal(row(meal(v, 'Dinner'), 'ALPHA CO').campTotal, 5, 'dinner uses the people of now');
    clock = time(TOMORROW, '00:01');
    assert.equal(await P.container.parcel.keepPeople(), 1, 'a meal that ends at midnight is kept just after it');
  });

  await t.test('a past day: the supervisor cannot change it, an Admin can, and can use the people of now', async () => {
    const was = (await lunch('ALPHA CO')).at;
    await refused(400, 'orders', supervisor, { day: TODAY, meal: 'Lunch', orders: [{ key: 'ALPHA CO', n: null, was }] }, /Only an Admin/);
    await ok('orders', admin, { day: TODAY, meal: 'Lunch', orders: [{ key: 'ALPHA CO', n: { Worker: 1 }, was }] });
    assert.equal((await lunch('ALPHA CO')).left, -1);
    await refused(400, 'recount', admin, { day: TOMORROW, meal: 'Lunch' }, /not over yet/);
    await ok('recount', admin, { day: TODAY, meal: 'Lunch' });
    const a = await lunch('ALPHA CO');
    assert.deepEqual([a.campTotal, a.left], [5, -6]);
    const before = await day(YESTERDAY);
    assert.equal(meal(before, 'Lunch').campKnown, false, 'a day before the first order: the people are not known, so nothing is claimed');
  });

  await t.test('the last order can be used again, and an order can be taken out', async () => {
    const v = await day(TOMORROW);
    assert.deepEqual(meal(v, 'Lunch').last, { day: TODAY, orders: { 'ALPHA CO': { Worker: 1 } } });
    await ok('orders', supervisor, { day: TOMORROW, meal: 'Lunch', orders: [{ key: 'ALPHA CO', n: { Worker: 1 }, was: null }, { key: 'BETA CO', n: {}, was: null }] });
    const b = await lunch('BETA CO', TOMORROW);
    assert.deepEqual([b.entered, b.parcelTotal], [true, 0], 'zero parcels is an answer too');
    await ok('orders', supervisor, { day: TOMORROW, meal: 'Lunch', orders: [{ key: 'BETA CO', n: null, was: b.at }] });
    assert.equal((await lunch('BETA CO', TOMORROW)).entered, false);
  });

  await t.test('every change is in the history of the day and in the activity log', async () => {
    const log = (await day(TODAY)).log.reverse();
    assert.deepEqual(log.map(x => [x.byUser, x.name, x.from, x.to]), [
      ['sup.one', 'ALPHA CO', null, { Senior: 1, Worker: 3 }], ['admin', 'ALPHA CO', { Senior: 1, Worker: 3 }, { Worker: 2 }], ['admin', 'ALPHA CO', { Worker: 2 }, { Worker: 1 }],
    ]);
    assert.equal((await P.request('POST', '/api/parcel/download', { cookie: viewer, body: { format: 'PDF', what: 'month', when: '2026-03' } })).status, 200);
    await refused(400, 'download', viewer, { format: 'PDF', what: 'month', when: 'x' });
    const done = (await P.container.audit.recent(100)).filter(a => a.appId === 'parcel').map(a => a.action);
    for (const a of ['parcel-order', 'parcel-link', 'parcel-halls', 'parcel-recount', 'parcel-download']) assert.ok(done.includes(a), a);
  });

  await t.test('the month has every meal with orders or entries', async () => {
    const m = (await P.request('GET', '/api/parcel/month?month=2026-03', { cookie: viewer })).json;
    assert.deepEqual(m.list.map(x => [x.day, x.meal]), [[TODAY, 'Lunch'], [TOMORROW, 'Lunch']]);
    assert.deepEqual(m.list[0].rows.map(r => [r.name, r.parcelTotal, r.dining]), [['ALPHA CO', 1, 10], ['BETA CO', 0, 2]]);
    assert.equal((await P.request('GET', '/api/parcel/month?month=2026-99', { cookie: viewer })).status, 400);
  });

  await t.test('the page never receives the whole list of days', async () => {
    const r = (await P.request('GET', '/api/apps/parcel/data', { cookie: viewer })).json;
    assert.deepEqual(Object.keys(r.doc).sort(), ['halls', 'links', 'since', 'version']);
    const changes = (await P.request('GET', '/api/apps/parcel/changes?since=0', { cookie: viewer })).json.changes;
    assert.ok(changes.length > 5 && changes.every(c => c.ops.every(o => o.p[0] !== 'days')));
  });

  await t.test('after a restart everything is there; a backup can be brought back', async () => {
    const before = JSON.parse(JSON.stringify(P.container.documents.get('parcel').doc));
    await P.close();
    P = await startPortal(url);
    useClock();
    assert.deepEqual(P.container.documents.get('parcel').doc, before);
    const app = P.container.apps.get('parcel');
    assert.deepEqual(app.importDocument(before), before);
    for (const bad of [null, {}, { days: {}, links: {} }, { since: TODAY, links: {}, days: { x: { meals: {} } } }, { since: TODAY, links: {}, days: {}, halls: { Senior: 'x' } }]) assert.throws(() => app.importDocument(bad), /not a backup/);
  });
});
