'use strict';
/**
 * Daily Costing: sending a day, Chef approval, change requests and Admin control, end to end (PostgreSQL).
 * Changes are made the way the browser makes them: edit a copy of the data, send the difference.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const Patch = require('../../src/domain/patch');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');
const { costingDoc } = require('../fixtures/data');

const URL_ = testDatabaseUrl();

describe('Daily Costing day confirmation (PostgreSQL)', () => {
  let P, admin, cook, chef;
  const load = async c => (await P.request('GET', '/api/apps/costing/data', { cookie: c })).json;
  /** Like the browser: change a copy, send the difference. */
  async function edit(c, change) {
    const { rev, doc } = await load(c);
    const copy = Patch.clone(doc);
    change(copy);
    const r = await P.request('POST', '/api/apps/costing/patch', { cookie: c, body: { baseRev: rev, ops: Patch.diff(doc, copy) } });
    return r;
  }
  const server = () => P.container.documents.get('costing').doc;

  before(async () => {
    await wipeDatabase(URL_);
    P = await startPortal(URL_);
    admin = await P.login('admin', ADMIN_PASSWORD);
    const r = await P.request('POST', '/api/apps/costing/patch', { cookie: admin, body: { baseRev: 0, ops: Patch.diff({}, costingDoc()) } });
    assert.equal(r.status, 200, r.text);
    const account = async (username, name, role) => {
      const c = await P.request('POST', '/api/admin/users', { cookie: admin, body: { username, name, apps: { costing: role, camp: role } } });
      const first = await P.login(username, c.json.tempPassword);
      await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: c.json.tempPassword, newPassword: `${username}-pass-123` } });
      return { cookie: await P.login(username, `${username}-pass-123`), apps: c.json.user.apps };
    };
    cook = (await account('cook', 'Cook One', 'operator')).cookie;
    const c = await account('chef', 'Chef One', 'chef');
    assert.deepEqual(c.apps, { costing: 'chef' }, 'the Chef role exists in Daily Costing only');
    chef = c.cookie;
  });
  after(async () => { if (P) await P.close(); });

  it('older data gets the new sections without being changed', async () => {
    const d = (await load(cook)).doc;
    assert.deepEqual(d.dayLocks, {});
    assert.deepEqual(d.dayRequests, []);
    assert.deepEqual(d.dayReviews, {});
    assert.equal('dayLocks' in server(), false);
  });

  const now = () => new Date().toISOString();
  const day = key => server().dayReviews[key];

  it('the Store Keeper enters a day and sends it to the Chef', async () => {
    let r = await edit(cook, d => { d.months['2026-11'].cons['5'] = { i0: { g_sen: 2 } }; d.months['2026-11'].received['5'] = { i0: 10 }; });
    assert.equal(r.status, 200, r.text);
    r = await edit(cook, d => { d.dayLocks['2026-11-05'] = { by: 'Cook One', byUser: 'cook', at: now() }; });
    assert.equal(r.status, 403, 'cannot confirm');
    assert.match(r.json.error, /Only the Executive Chef/);
    r = await edit(cook, d => { d.dayReviews['2026-11-05'] = { status: 'submitted' }; });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.reload, false, 'no page reload after sending');
    assert.deepEqual([day('2026-11-05').status, day('2026-11-05').log[0].byUser], ['submitted', 'cook']);
    r = await edit(cook, d => { d.months['2026-11'].cons['5'].i0.g_sen = 9; });
    assert.equal(r.status, 403, 'locked while it waits');
  });

  it('the Chef changes an amount (recorded) but nothing else, then returns the day; it is sent again', async () => {
    let r = await edit(chef, d => { d.months['2026-11'].cons['5'].i0.g_sen = 3; });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.reload, false);
    assert.ok(r.json.added.length, 'the page gets the record without a reload');
    const e = day('2026-11-05').edits[0];
    assert.deepEqual([e.from, e.to, e.by], [2, 3, 'Chef One']);
    for (const change of [d => { d.items[0].desc = 'X'; }, d => { d.settings.lowStock = 1; }, d => { d.months['2026-11'].cons['9'] = { i0: { g_sen: 1 } }; }]) {
      assert.equal((await edit(chef, change)).status, 403);
    }
    r = await edit(chef, d => { Object.assign(d.dayReviews['2026-11-05'], { status: 'returned', note: 'check received' }); });
    assert.equal(r.status, 200, r.text);
    assert.equal((await load(cook)).doc.dayReviews['2026-11-05'].note, 'check received');
    r = await edit(cook, d => { d.months['2026-11'].received['5'].i0 = 10.5; d.dayReviews['2026-11-05'].status = 'submitted'; });
    assert.equal(r.status, 200, r.text);
    assert.equal(day('2026-11-05').round, 2);
    await edit(chef, d => { d.months['2026-11'].received['5'].i0 = 10; });
  });

  it('a change that arrives with a confirmation or a sending never slips through', async () => {
    const post = (cookie, doc, rev, change) => {
      const copy = Patch.clone(doc); change(copy);
      return P.request('POST', '/api/apps/costing/patch', { cookie, body: { baseRev: rev, ops: Patch.diff(doc, copy) } });
    };
    for (let i = 10; i < 16; i++) {
      const key = `2026-11-${i}`;
      await edit(cook, d => { d.months['2026-11'].cons[String(i)] = { i0: { g_sen: 1 } }; });
      let { rev, doc } = await load(cook);
      // two pages of the Store Keeper at the same moment: one sends the day, the other still types
      let [sent, typed] = await Promise.all([
        post(cook, doc, rev, d => { d.dayReviews[key] = { status: 'submitted' }; }),
        post(cook, doc, rev, d => { d.months['2026-11'].cons[String(i)].i0.g_sen = 50; }),
      ]);
      assert.equal(sent.status, 200, sent.text);
      const value = () => server().months['2026-11'].cons[String(i)].i0.g_sen;
      assert.ok(typed.status === 403 ? value() === 1 : value() === 50 && typed.json.rev < sent.json.rev, 'saved only if it came first');
      // the Admin confirms while the Chef still types
      ({ rev, doc } = await load(admin));
      const before = value();
      let confirmed;
      [confirmed, typed] = await Promise.all([
        post(admin, doc, rev, d => { d.dayLocks[key] = { at: now(), round: 1 }; }),
        post(chef, doc, rev, d => { d.months['2026-11'].cons[String(i)].i0.g_sen = 70; }),
      ]);
      assert.equal(confirmed.status, 200, confirmed.text);
      assert.ok(typed.status === 403 ? value() === before : value() === 70 && typed.json.rev < confirmed.json.rev);
    }
  });

  it('the Chef confirms what they saw, not an older round', async () => {
    let r = await edit(chef, d => { d.dayLocks['2026-11-05'] = { by: 'Chef One', byUser: 'chef', at: now(), round: 1 }; });
    assert.equal(r.status, 403);
    assert.match(r.json.error, /sent again/);
    r = await edit(chef, d => { d.dayLocks['2026-11-05'] = { by: 'Chef One', byUser: 'chef', at: now(), round: 2 }; });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.reload, false, 'no page reload after confirming');
    assert.equal(server().dayLocks['2026-11-05'].byUser, 'chef');
    assert.equal(day('2026-11-05').status, 'confirmed');
    r = await edit(chef, d => { d.months['2026-11'].cons['5'].i0.g_sen = 30; });
    assert.equal(r.status, 403, 'locked for the Chef too');
    const audit = (await P.request('GET', '/api/admin/audit', { cookie: admin })).json;
    assert.ok(audit.some(a => a.action === 'change-denied' && a.username === 'chef' && a.appId === 'costing'));
  });
  it('a confirmed day cannot be changed by the Store Keeper, other days can', async () => {
    let r = await edit(cook, d => { d.months['2026-11'].cons['5'].i0.g_sen = 30; });
    assert.equal(r.status, 403);
    assert.match(r.json.error, /confirmed/);
    r = await edit(cook, d => { delete d.months['2026-11'].received['5']; });
    assert.equal(r.status, 403);
    r = await edit(cook, d => { d.dayLocks = {}; });
    assert.equal(r.status, 403, 'cannot unlock');
    r = await edit(cook, d => { d.months['2026-11'].cons['6'] = { i0: { g_sen: 1 } }; });
    assert.equal(r.status, 200, r.text);
    assert.equal(server().months['2026-11'].cons['5'].i0.g_sen, 3);
    assert.equal(server().months['2026-11'].received['5'].i0, 10);
  });

  it('the Store Keeper sends a change request; nothing changes until the Admin approves', async () => {
    const r = await edit(cook, d => {
      d.dayRequests.push({ id: 'req1', day: '2026-11-05', by: 'Cook One', byUser: 'cook', at: new Date().toISOString(), reason: 'typed 3 instead of 4',
        status: 'pending', seen: true, changes: [{ s: 'cons', i: 'i0', g: 'g_sen', from: 3, to: 4 }, { s: 'received', i: 'i0', from: 10, to: 12 }] });
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.reload, false, 'no page reload after sending');
    assert.equal(server().dayRequests[0].status, 'pending');
    assert.equal(server().months['2026-11'].cons['5'].i0.g_sen, 3);
    // the Store Keeper cannot approve it
    const self = await edit(cook, d => { d.dayRequests[0].status = 'approved'; });
    assert.equal(self.status, 403);
  });

  it('the Admin approves: the figures are written into the day', async () => {
    const r = await edit(admin, d => {
      const m = d.months['2026-11'];
      m.cons['5'].i0.g_sen = 4; m.received['5'].i0 = 12;
      Object.assign(d.dayRequests[0], { status: 'approved', decidedAt: new Date().toISOString(), decidedBy: 'Portal Admin' });
    });
    assert.equal(r.status, 200, r.text);
    const s = server();
    assert.equal(s.months['2026-11'].cons['5'].i0.g_sen, 4);
    assert.equal(s.months['2026-11'].received['5'].i0, 12);
    assert.equal(s.dayRequests[0].status, 'approved');
    assert.ok(s.dayRequests[0].decidedBy);
    assert.ok(s.dayLocks['2026-11-05'], 'the day stays confirmed');
  });

  it('a request is decided only once', async () => {
    const r = await edit(admin, d => { d.dayRequests[0].status = 'rejected'; });
    assert.equal(r.status, 403);
    assert.equal(server().dayRequests[0].status, 'approved');
  });

  it('an approval applies the figures even if the browser did not', async () => {
    await edit(cook, d => {
      d.dayRequests.push({ id: 'req2', day: '2026-11-05', by: 'Cook One', byUser: 'cook', at: new Date().toISOString(), reason: 'one more',
        status: 'pending', seen: true, changes: [{ s: 'cons', i: 'i0', g: 'g_sen', from: 4, to: 0 }] });
    });
    const r = await edit(admin, d => { d.dayRequests.find(x => x.id === 'req2').status = 'approved'; });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.reload, true);
    assert.deepEqual(server().months['2026-11'].cons['5'], { i0: {} });
  });

  it('the Store Keeper withdraws a request; the Admin unlocks a day', async () => {
    await edit(cook, d => {
      d.dayRequests.push({ id: 'req3', day: '2026-11-05', by: 'Cook One', byUser: 'cook', at: new Date().toISOString(), reason: 'x',
        status: 'pending', seen: true, changes: [{ s: 'received', i: 'i0', from: 12, to: 1 }] });
    });
    let r = await edit(cook, d => { Object.assign(d.dayRequests.find(x => x.id === 'req3'), { status: 'withdrawn', decidedAt: new Date().toISOString() }); });
    assert.equal(r.status, 200, r.text);
    r = await edit(admin, d => { delete d.dayLocks['2026-11-05']; });
    assert.equal(r.status, 200, r.text);
    r = await edit(cook, d => { d.months['2026-11'].received['5'].i0 = 13; });
    assert.equal(r.status, 200, 'an unlocked day is open again');
    assert.equal(server().months['2026-11'].received['5'].i0, 13);
    assert.deepEqual([day('2026-11-05').status, day('2026-11-05').log.map(l => l.what).join()], ['returned', 'sent,returned,sent,confirmed,unlocked']);
  });

  it('the approval history survives a restart', async () => {
    const before = JSON.stringify(Object.entries(server().dayReviews).sort());
    await P.close();
    P = await startPortal(URL_);
    const sort = v => (Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v);
    assert.deepEqual(sort(Object.fromEntries(JSON.parse(before))), sort(server().dayReviews));
    cook = await P.login('cook', 'cook-pass-123');
  });

  it('the Costing page loads the day confirmation script', async () => {
    const page = await P.request('GET', '/costing/', { cookie: cook });
    assert.equal(page.status, 200);
    assert.match(page.text, /\/shared\/costing-days\.js/);
    const js = await P.request('GET', '/shared/costing-days.js', { cookie: cook });
    assert.equal(js.status, 200);
  });
});
