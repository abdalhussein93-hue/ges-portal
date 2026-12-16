'use strict';
/** Assets on a real database: roles, the import (once), items, movements with the stock check, cancelling, the audit. Invented data only. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');

const url = testDatabaseUrl();

/** What the page sends after reading an Excel register (Assets.readRegister). */
function excelFile() {
  return {
    groups: ['Kitchen & Dining', 'Other'], words: { damageTypes: ['Broken'], damageActions: ['Repair'] }, problems: [],
    lists: [{ name: 'Test Kitchen', code: 'TKT', category: 'KITCHEN', desc: '', group: 'Kitchen & Dining' }, { name: 'Test Store', code: 'TST', category: 'STORE', desc: '', group: 'Other' }],
    sites: [{ name: 'Site One', notes: '' }],
    items: [
      { list: 'Test Kitchen', row: 6, tag: 'GES-TKT-001', desc: 'TEST POT', reg: '10', found: '' },
      { list: 'Test Kitchen', row: 7, tag: 'GES-TKT-002', desc: 'TEST PAN', reg: '4', found: '' },
      { list: 'Test Store', row: 6, tag: 'GES-TST-001', desc: 'TEST SHELF', reg: '2', found: '' },
    ],
    moves: [{ k: 'transfer', sheet: 'Transfers', row: 5, date: '2026-01-02', list: 'Test Kitchen', tag: 'GES-TKT-001', qty: '3', party: 'Site One', by: 'A', to: 'B', doc: 'TR-0001', notes: '' }],
  };
}

test('assets', async t => {
  await wipeDatabase(url);
  const P = await startPortal(url);
  t.after(() => P.close());
  const admin = await P.login('admin', ADMIN_PASSWORD);
  const person = async (username, body) => {
    const made = await P.request('POST', '/api/admin/users', { cookie: admin, body: Object.assign({ username, name: username }, body) });
    assert.equal(made.status, 200, made.text);
    const first = await P.login(username, made.json.tempPassword);
    await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: made.json.tempPassword, newPassword: 'test-person-pass-1' } });
    return P.login(username, 'test-person-pass-1');
  };
  const keeper = await person('store.one', { apps: { assets: 'operator' }, camps: ['gv'] });
  const viewer = await person('view.one', { apps: { assets: 'viewer' }, camps: ['gv'] });
  const other = await person('menu.one', { apps: { menu: 'viewer' }, camps: ['gv'] });

  const post = (path, cookie, body) => P.request('POST', `/api/assets/${path}`, { cookie, body });
  const ok = async (path, cookie, body) => { const r = await post(path, cookie, body); assert.equal(r.status, 200, `${path}: ${r.text}`); return r.json; };
  const refused = async (status, path, cookie, body, text) => { const r = await post(path, cookie, body); assert.equal(r.status, status, `${path}: ${r.text}`); if (text) assert.match(r.json.error, text); };
  const doc = () => P.container.documents.get('assets').doc;
  const byTag = tag => Object.entries(doc().items).find(([, i]) => i.tag === tag);

  await t.test('who may do what', async () => {
    await refused(403, 'import', keeper, { file: excelFile() }, /role/);
    await refused(403, 'item', other, { list: 'L1', desc: 'X' }, /access/);
    await refused(403, 'moves', viewer, {}, /role/);
    const page = await P.request('GET', '/assets/', { cookie: other });
    assert.equal(page.status, 302, 'no role: back to the portal');
    assert.equal((await P.request('GET', '/assets/', { cookie: viewer })).status, 200);
    assert.equal((await P.request('GET', '/shared/assets-core.js', { cookie: viewer })).status, 200);
    const patch = await P.request('POST', '/api/apps/assets/patch', { cookie: admin, body: { rev: 0, ops: [{ o: 's', p: ['items'], v: {} }] } });
    assert.notEqual(patch.status, 200, 'the page cannot write the register itself');
  });

  await t.test('the Excel is brought in once, into an empty register', async () => {
    const r = await ok('import', admin, { file: excelFile(), fileName: 'test register.xlsx' });
    assert.deepEqual(r.counts, { lists: 2, items: 3, moves: 1, sites: 1 });
    assert.equal(byTag('GES-TKT-001')[1].reg, 10);
    await refused(409, 'import', admin, { file: excelFile() }, /once/);
  });

  await t.test('items: numbering, the same ID, who changes what, changed meanwhile', async () => {
    const r = await ok('item', keeper, { list: 'L1', desc: 'TEST LADLE', reg: '6', cond: 'Good' });
    assert.equal(r.tag, 'GES-TKT-003');
    await refused(400, 'item', keeper, { list: 'L1', desc: 'X', cond: 'Shiny' }, /Condition/);
    await refused(403, 'item', keeper, { id: r.id, ver: 1, list: 'L2', desc: 'TEST LADLE' }, /Admin/);
    await refused(403, 'item', keeper, { id: r.id, ver: 1, tag: 'GES-TKT-099', desc: 'TEST LADLE' }, /Admin/);
    await refused(409, 'item', admin, { id: r.id, ver: 1, tag: 'GES-TKT-001', desc: 'TEST LADLE' }, /already used/);
    const changed = await ok('item', keeper, { id: r.id, ver: 1, desc: 'TEST LADLE BIG', reg: '6' });
    assert.equal(changed.ver, 2);
    await refused(409, 'item', keeper, { id: r.id, ver: 1, desc: 'OLD LOOK' }, /meanwhile/);
    const moved = await ok('item', admin, { id: r.id, ver: 2, list: 'L2', tag: 'GES-TST-050', desc: 'TEST LADLE BIG', reg: '6' });
    assert.equal(moved.tag, 'GES-TST-050');
    assert.equal(doc().items[r.id].list, 'L2');
  });

  await t.test('movements check the stock; a document has several lines', async () => {
    const [pot] = byTag('GES-TKT-001'), [pan] = byTag('GES-TKT-002');
    const base = { k: 'transfer', date: '2026-01-05', doc: 'TR-0002', party: 'Site One', by: 'Keeper', to: 'Site man', lines: [{ item: pot, qty: '5' }, { item: pan, qty: '4' }] };
    await refused(400, 'moves', keeper, Object.assign({}, base, { lines: [{ item: pot, qty: '8' }] }), /only 7 in stock/);
    await refused(400, 'moves', keeper, Object.assign({}, base, { party: 'Nowhere' }), /site/);
    await refused(400, 'moves', keeper, Object.assign({}, base, { date: '2999-01-01' }), /future/);
    const r = await ok('moves', keeper, base);
    assert.equal(r.ids.length, 2);
    await refused(400, 'moves', keeper, { k: 'damage', date: '2026-01-06', doc: 'DR-0001', type: 'Broken', lines: [{ item: pot, qty: '3' }] }, /only 2 in stock/);
    await ok('moves', keeper, { k: 'damage', date: '2026-01-06', doc: 'DR-0001', type: 'Broken', action: 'Repair', by: 'Keeper', lines: [{ item: pot, qty: '1' }] });
    const got = await ok('moves', keeper, { k: 'receive', date: '2026-01-07', doc: 'DN-0001', party: 'Supplier', lines: [{ item: pan, qty: '2' }] });
    const P2 = require('../../src/domain/assets'), s = P2.stock(doc());
    assert.deepEqual([s[pot].current, s[pot].status], [1, 'Partly Damaged']);
    assert.deepEqual([s[pan].current, s[pan].status], [2, 'Partially Moved']);
    // cancelling (Admin): a receiving that was used cannot be cancelled
    await ok('moves', keeper, { k: 'transfer', date: '2026-01-08', doc: 'TR-0003', party: 'Site One', lines: [{ item: pan, qty: '2' }] });
    await refused(403, 'cancel', keeper, { id: got.ids[0], why: 'x' }, /role/);
    await refused(409, 'cancel', admin, { id: got.ids[0], why: 'typed twice' }, /cannot be cancelled/);
    await refused(400, 'cancel', admin, { id: r.ids[0], why: '' }, /why/);
    await ok('cancel', admin, { id: r.ids[0], why: 'wrong item' });
    assert.equal(P2.stock(doc())[pot].current, 6);
    assert.equal(doc().moves[r.ids[0]].off.why, 'wrong item', 'kept, crossed out');
  });

  await t.test('physical verification: open, count, close, and the stock after it', async () => {
    const A = require('../../src/domain/assets');
    const [pot] = byTag('GES-TKT-001'), [pan] = byTag('GES-TKT-002');
    const before = A.stock(doc());
    await refused(403, 'count-open', keeper, { date: '2026-01-20', verifier: 'V' }, /role/);
    await refused(400, 'count-open', admin, { date: '2999-01-01', verifier: 'V' }, /future/);
    const opened = await ok('count-open', admin, { date: '2026-01-20', cutoff: '2026-01-20', verifier: 'Test Verifier', lists: ['L1'] });
    assert.ok(opened.scope >= 2);
    await refused(409, 'count-open', admin, { date: '2026-01-20', verifier: 'V' }, /open already/);
    await refused(403, 'count-line', viewer, { count: opened.id, item: pot, found: '1' }, /role/);
    await refused(400, 'count-line', keeper, { count: opened.id, item: pot, found: '-1' }, /quantity/);
    await ok('count-line', keeper, { count: opened.id, item: pot, found: String(before[pot].current + 2), cond: 'Fair', remarks: 'two more on the shelf' });
    await ok('count-line', keeper, { count: opened.id, item: pan, found: '0', seen: 'No', exc: 'Not Found' });
    await ok('count-line', keeper, { count: opened.id, item: pan, clear: true });
    assert.equal(doc().counts[opened.id].lines[pan], undefined, 'taken back');
    await refused(403, 'count-close', keeper, { count: opened.id });
    const closed = await ok('count-close', admin, { count: opened.id });
    assert.equal(closed.counted, 1);
    assert.ok(closed.notFound >= 1);
    const after = A.stock(doc()), item = doc().items[pot];
    assert.equal(after[pot].current, before[pot].current + 2, 'what was found');
    assert.deepEqual(item.verified, { count: opened.id, date: '2026-01-20', found: before[pot].current + 2 });
    assert.equal(item.cond, 'Fair');
    assert.equal(doc().items[pan].exc, 'Not Found');
    assert.equal(after[pan].current, before[pan].current, 'not found: the quantity stays');
    assert.equal(doc().counts[opened.id].lines[pot].expected, before[pot].current);
    await refused(409, 'count-line', keeper, { count: opened.id, item: pot, found: '1' }, /closed/);
    await refused(400, 'moves', keeper, { k: 'transfer', date: '2026-01-19', doc: 'TR-50', party: 'Site One', lines: [{ item: pot, qty: '1' }] }, /counted/);
    await ok('moves', keeper, { k: 'transfer', date: '2026-01-21', doc: 'TR-51', party: 'Site One', lines: [{ item: pot, qty: '1' }] });
    assert.equal(A.stock(doc())[pot].current, before[pot].current + 1);
    await refused(400, 'item', keeper, { id: pot, ver: item.ver, desc: item.desc, found: '99' }, /count/);
    await refused(400, 'count-open', admin, { date: '2026-01-20', verifier: 'V' }, /later cut-off/);
    const second = await ok('count-open', admin, { date: '2026-01-22', verifier: 'V' });
    await refused(400, 'count-cancel', admin, { count: second.id, why: '' }, /why/);
    await ok('count-cancel', admin, { count: second.id, why: 'started by mistake' });
    assert.equal(doc().counts[second.id].status, 'cancelled');
    const log = (await P.container.audit.recent(300)).map(a => a.action);
    assert.ok(log.includes('assets-count') && log.includes('assets-count-line'));
  });

  await t.test('retire (Admin), Setup, and the audit', async () => {
    const [shelf, it] = byTag('GES-TST-001');
    await refused(403, 'retire', keeper, { id: shelf, ver: it.ver, off: true, why: 'gone' });
    await refused(400, 'retire', admin, { id: shelf, ver: it.ver, off: true, why: '' }, /why/);
    await ok('retire', admin, { id: shelf, ver: it.ver, off: true, why: 'gone' });
    await refused(400, 'moves', keeper, { k: 'transfer', date: '2026-01-09', doc: 'TR-9', party: 'Site One', lines: [{ item: shelf, qty: '1' }] }, /retired/);
    assert.equal((await ok('item', keeper, { list: 'L2', desc: 'NEW SHELF', reg: '1' })).tag, 'GES-TST-051', 'a retired ID is not given again');
    await ok('site', admin, { name: 'Site Two', notes: 'test' });
    await refused(400, 'site', admin, { name: 'site two' }, /already/);
    await refused(400, 'site', admin, { id: 'S1', name: 'Renamed' }, /stays/);
    await refused(400, 'list', admin, { id: 'L1', name: 'Test Kitchen', code: 'NEWC', group: 'Other' }, /stays TKT/);
    const l = await ok('list', admin, { name: 'Test Laundry', code: 'TLD', group: 'Other' });
    assert.equal(doc().lists[l.id].category, 'TEST LAUNDRY');
    await refused(400, 'words', admin, { groups: ['Only One'] }, /has lists/);
    await ok('words', admin, { damageTypes: ['Broken', 'Burnt', 'broken', ''] });
    assert.deepEqual(doc().words.damageTypes, ['Broken', 'Burnt']);
    const actions = (await P.container.audit.recent(200)).filter(a => a.appId === 'assets' || String(a.action).startsWith('assets-')).map(a => a.action);
    for (const a of ['assets-import', 'assets-item', 'assets-move', 'assets-cancel', 'assets-retire', 'assets-setup']) assert.ok(actions.includes(a), a);
  });
});
