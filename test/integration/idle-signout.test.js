'use strict';
/**
 * Automatic sign-out after 15 minutes without using the portal (SESSION_IDLE_MINUTES), on PostgreSQL.
 * Only real use (POST /api/me/active, sent by the page) counts; the page's own requests do not.
 * Accounts that are only a Dining Halls gate guard keep the long limit (SESSION_IDLE_HOURS).
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');
const { isGateGuardOnly } = require('../../src/domain/devices');

const URL_ = testDatabaseUrl();

describe('automatic sign-out when the portal is not used (PostgreSQL)', () => {
  let P, admin;

  /** Pretends this person last used the portal `minutes` ago (their page kept talking to the server). */
  const unusedFor = (username, minutes) => P.container.db.query(
    "UPDATE sessions SET last_active_at = now() - make_interval(mins => $2), last_seen_at = now() WHERE username = $1", [username, minutes]);

  async function account(username, apps) {
    const c = await P.request('POST', '/api/admin/users', { cookie: admin, body: { username, name: username, apps, camps: ['gv'] } });
    assert.equal(c.status, 200, c.text);
    const first = await P.login(username, c.json.tempPassword);
    await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: c.json.tempPassword, newPassword: `${username}-password` } });
    return P.login(username, `${username}-password`);
  }

  before(async () => {
    await wipeDatabase(URL_);
    P = await startPortal(URL_, { session: { idleMinutes: 15, idleHours: 12, maxDays: 14 } });
    admin = await P.login('admin', ADMIN_PASSWORD);
  });
  after(async () => { if (P) await P.close(); });

  it('tells the page its limit and how long ago the portal was used', async () => {
    const me = (await P.request('GET', '/api/me', { cookie: admin })).json;
    assert.equal(me.idle.minutes, 15);
    assert.ok(me.idle.idleSeconds >= 0 && me.idle.idleSeconds < 10, 'just signed in');
    await unusedFor('admin', 10);
    assert.ok(Math.abs((await P.request('GET', '/api/me', { cookie: admin })).json.idle.idleSeconds - 600) < 10);
  });

  it('using the page restarts the time; the page\'s own requests do not', async () => {
    await unusedFor('admin', 14);
    assert.equal((await P.request('POST', '/api/me/active', { cookie: admin, body: {} })).status, 200);
    assert.ok((await P.request('GET', '/api/me', { cookie: admin })).json.idle.idleSeconds < 10);
    await unusedFor('admin', 14);
    for (let i = 0; i < 3; i++) await P.request('GET', '/api/apps/camp/data', { cookie: admin }); // live updates
    assert.ok((await P.request('GET', '/api/me', { cookie: admin })).json.idle.idleSeconds > 800, 'background requests are not use');
  });

  it('the server signs out after 15 minutes (plus 2 minutes, so the page signs out first)', async () => {
    await unusedFor('admin', 16);
    assert.equal((await P.request('GET', '/api/me', { cookie: admin })).status, 200, 'the page is still finishing its sign-out');
    await unusedFor('admin', 18);
    assert.equal((await P.request('GET', '/api/me', { cookie: admin })).status, 401);
    assert.equal((await P.request('GET', '/api/apps/camp/data', { cookie: admin })).status, 401, 'saves and reads stop too');
    const { rows } = await P.container.db.query("SELECT count(*)::int AS n FROM sessions WHERE username = 'admin'");
    assert.equal(rows[0].n, 0, 'the session is deleted');
    admin = await P.login('admin', ADMIN_PASSWORD); // signing in again works at once
    assert.equal((await P.request('GET', '/api/me', { cookie: admin })).status, 200);
  });

  it('a Dining Halls gate guard (and nothing else) stays signed in between meals', async () => {
    const guard = await account('gate.guard', { dining: 'operator' });
    assert.equal((await P.request('GET', '/api/me', { cookie: guard })).json.idle, null, 'no timer on the gate phone');
    await unusedFor('gate.guard', 5 * 60);
    assert.equal((await P.request('GET', '/api/me', { cookie: guard })).status, 200);

    const both = await account('gate.plus', { dining: 'operator', manpower: 'viewer' });
    assert.equal((await P.request('GET', '/api/me', { cookie: both })).json.idle.minutes, 15, 'any other system: the normal rule');
    await unusedFor('gate.plus', 18);
    assert.equal((await P.request('GET', '/api/me', { cookie: both })).status, 401);
  });

  it('who counts as a gate guard only', () => {
    assert.equal(isGateGuardOnly({ apps: { dining: 'operator' } }), true);
    assert.equal(isGateGuardOnly({ apps: { dining: 'operator', camp: null } }), true);
    assert.equal(isGateGuardOnly({ apps: { dining: 'admin' } }), false);
    assert.equal(isGateGuardOnly({ apps: { dining: 'viewer' } }), false);
    assert.equal(isGateGuardOnly({ apps: { dining: 'operator', petty: 'viewer' } }), false);
    assert.equal(isGateGuardOnly({ isAdmin: true, apps: { dining: 'operator' } }), false);
    assert.equal(isGateGuardOnly({ apps: {} }), false);
  });

  it('SESSION_IDLE_MINUTES=0 turns it off', async () => {
    await P.close();
    P = await startPortal(URL_, { session: { idleMinutes: 0, idleHours: 12, maxDays: 14 } });
    admin = await P.login('admin', ADMIN_PASSWORD);
    assert.equal((await P.request('GET', '/api/me', { cookie: admin })).json.idle, null);
    await unusedFor('admin', 60);
    assert.equal((await P.request('GET', '/api/me', { cookie: admin })).status, 200);
  });
});
