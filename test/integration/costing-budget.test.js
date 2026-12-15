'use strict';
/** Daily Costing's Budget page on PostgreSQL: an Admin saves it, a Store Keeper's change is refused. */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const Patch = require('../../src/domain/patch');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');
const { costingDoc } = require('../fixtures/data');

const URL_ = testDatabaseUrl();
const budget = () => ({
  months: {
    '2026-12': {
      cats: [
        { id: 'senior', name: 'Senior', kind: 'person', rate: 17.8 },
        { id: 'refresh', name: 'Refreshment', kind: 'auto', rate: 1.51, of: ['senior'] },
      ],
      days: { 1: { senior: 315 } },
      extras: [{ id: 'asab', name: 'ASAB Parcel', how: 'price', value: 16, count: 165 }],
    },
  },
});

describe('Daily Costing budget (PostgreSQL)', () => {
  let P, admin, keeper;
  const load = async c => (await P.request('GET', '/api/apps/costing/data', { cookie: c })).json;
  async function edit(c, change) {
    const { rev, doc } = await load(c);
    const copy = Patch.clone(doc);
    change(copy);
    return P.request('POST', '/api/apps/costing/patch', { cookie: c, body: { baseRev: rev, ops: Patch.diff(doc, copy) } });
  }

  before(async () => {
    await wipeDatabase(URL_);
    P = await startPortal(URL_);
    admin = await P.login('admin', ADMIN_PASSWORD);
    const r = await P.request('POST', '/api/apps/costing/patch', { cookie: admin, body: { baseRev: 0, ops: Patch.diff({}, costingDoc()) } });
    assert.equal(r.status, 200, r.text);
    const c = await P.request('POST', '/api/admin/users', { cookie: admin, body: { username: 'keeper', name: 'Keeper', apps: { costing: 'operator' } } });
    const first = await P.login('keeper', c.json.tempPassword);
    await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: c.json.tempPassword, newPassword: 'keeper-pass-123' } });
    keeper = await P.login('keeper', 'keeper-pass-123');
  });
  after(async () => { if (P) await P.close(); });

  it('an Admin saves the budget and everyone receives it', async () => {
    const r = await edit(admin, d => { d.budget = budget(); });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual((await load(keeper)).doc.budget, budget());
  });

  it('a Store Keeper cannot change it, and nothing changes', async () => {
    const r = await edit(keeper, d => { d.budget.months['2026-12'].days['1'].senior = 999; });
    assert.equal(r.status, 403, r.text);
    assert.match(r.text, /cannot change the budget/);
    assert.deepEqual((await load(admin)).doc.budget, budget());
  });

  it('the Store Keeper still saves their own entries while the budget exists', async () => {
    const r = await edit(keeper, d => { d.months['2026-11'] = d.months['2026-11'] || { opening: {}, received: {}, cons: {}, manday: {} }; d.months['2026-11'].received['3'] = { i0: 5 }; });
    assert.equal(r.status, 200, r.text);
  });

  it('the page loads the Budget screen after the day approval screen', async () => {
    const r = await P.request('GET', '/costing/', { cookie: admin });
    assert.equal(r.status, 200);
    const days = r.text.indexOf('/shared/costing-days.js'), bud = r.text.indexOf('/shared/costing-budget.js');
    assert.ok(days > 0 && bud > days);
    assert.match(r.text, /\/shared\/costing-budget\.css/);
    assert.equal((await P.request('GET', '/shared/costing-budget.js', { cookie: admin })).status, 200);
    // and the safe price-file loader, after the Budget screen
    assert.ok(r.text.indexOf('/shared/costing-prices.js') > bud);
    assert.match(r.text, /\/shared\/costing-prices\.css/);
    assert.equal((await P.request('GET', '/shared/costing-prices.js', { cookie: admin })).status, 200);
    // and the Prices page's cost impact, after the loader
    assert.ok(r.text.indexOf('/shared/costing-price-impact.js') > r.text.indexOf('/shared/costing-prices.js'));
    assert.match(r.text, /\/shared\/costing-price-impact\.css/);
    assert.equal((await P.request('GET', '/shared/costing-price-impact.js', { cookie: admin })).status, 200);
    // and the price-change history
    assert.ok(r.text.indexOf('/shared/costing-price-history.js') > r.text.indexOf('/shared/costing-price-impact.js'));
    assert.match(r.text, /\/shared\/costing-price-history\.css/);
    assert.equal((await P.request('GET', '/shared/costing-price-history.js', { cookie: admin })).status, 200);
    // then the cleaning split and "Why the cost changed", which need the numbers module first
    const ins = r.text.indexOf('/shared/costing-insight.js'), clean = r.text.indexOf('/shared/costing-clean.js'), why = r.text.indexOf('/shared/costing-why.js');
    assert.ok(ins > r.text.indexOf('/shared/costing-price-history.js') && clean > ins && why > ins);
    assert.match(r.text, /\/shared\/costing-insight\.css/);
    assert.ok(r.text.indexOf('/shared/costing-log.js') > ins); // prices in the Consumption Log
    for (const f of ['costing-insight.js', 'costing-clean.js', 'costing-why.js', 'costing-log.js', 'costing-insight.css']) {
      assert.equal((await P.request('GET', `/shared/${f}`, { cookie: admin })).status, 200, f);
    }
  });

  it('only an Admin saves how the cleaning items are sorted', async () => {
    const r = await edit(keeper, d => { d.cleanSplit = { items: { i0: 'laundry' } }; });
    assert.equal(r.status, 403, r.text);
    assert.match(r.text, /cannot sort the cleaning items/);
    const ok = await edit(admin, d => { d.cleanSplit = { items: { i0: 'laundry' } }; });
    assert.equal(ok.status, 200, ok.text);
    assert.deepEqual((await load(keeper)).doc.cleanSplit, { items: { i0: 'laundry' } });
    assert.equal((await edit(keeper, d => { d.cleanSplit.items.i0 = 'house'; })).status, 403);
  });
});
