'use strict';
/** One device per account: the first browser is linked, others are refused until an admin allows a new one. */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');

const URL_ = testDatabaseUrl();

describe('one device per account', () => {
  let P, admin;
  const passwords = {};

  const from = (username, device) => P.request('POST', '/api/login', { body: { username, password: passwords[username] }, cookie: device });
  const works = async cookie => (await P.request('GET', '/api/me', { cookie })).status === 200;
  const change = (username, body) => P.request('POST', '/api/admin/users/' + username, { cookie: admin, body });
  const seen = async username => (await P.request('GET', '/api/admin/users', { cookie: admin })).json.find(u => u.username === username);
  async function person(username, body) {
    const r = await P.request('POST', '/api/admin/users', { cookie: admin, body: Object.assign({ username, name: username }, body) });
    assert.equal(r.status, 200, r.text);
    passwords[username] = r.json.tempPassword;
  }

  before(async () => {
    await wipeDatabase(URL_);
    P = await startPortal(URL_);
    admin = await P.login('admin', ADMIN_PASSWORD);
    passwords.admin = ADMIN_PASSWORD;
    await person('keeper', { apps: { costing: 'operator' } });
    await person('gate', { apps: { dining: 'operator' } });
  });
  after(() => P.close());

  it('links the first browser, and lets it sign in again and again', async () => {
    const first = await from('keeper');
    assert.equal(first.status, 200);
    assert.match(first.setCookie, /ges_device=[\w-]{43}; Path=\/api\/login; HttpOnly; SameSite=Strict/);
    const again = await from('keeper', first.device);
    assert.equal(again.status, 200);
    assert.equal(again.device, first.device, 'the key stays the same');
    assert.ok((await seen('keeper')).device.linkedAt);
    passwords.phone = first.device;
  });

  it('refuses another browser with the right password, and says so to the admin', async () => {
    const r = await from('keeper');
    assert.equal(r.status, 403);
    assert.match(r.json.error, /linked to another device/);
    assert.equal(r.setCookie, null);
    assert.equal((await from('keeper', 'ges_device=' + 'A'.repeat(43))).status, 403, 'an invented key');
    const u = await seen('keeper');
    assert.ok(u.deviceRefused.at);
    assert.ok(!JSON.stringify(u).includes(passwords.phone.slice(11)) && !('device_hash' in u.device) && !('hash' in u.device));
    const log = (await P.request('GET', '/api/admin/audit', { cookie: admin })).json.map(a => a.action);
    assert.ok(log.includes('login-device') && log.includes('device-link'));
  });

  it('a wrong password says nothing about devices', async () => {
    const r = await P.request('POST', '/api/login', { body: { username: 'keeper', password: 'not-the-password' } });
    assert.equal(r.status, 401);
    assert.doesNotMatch(r.json.error, /device/);
  });

  it('two first sign-ins at the same moment: only one wins', async () => {
    await person('racer', { apps: { camp: 'viewer' } });
    const all = await Promise.all([1, 2, 3, 4].map(() => from('racer')));
    assert.deepEqual(all.map(r => r.status).sort(), [200, 403, 403, 403]);
  });

  it('portal admins and gate guards use any device', async () => {
    const [a, b] = [await from('gate'), await from('gate')];
    assert.ok((await works(a.cookie)) && (await works(b.cookie)));
    assert.equal((await from('admin')).status, 200);
    assert.equal((await seen('gate')).anyDevice, true);
    assert.equal((await seen('gate')).device, null);
  });

  it('two people can share one computer', async () => {
    await person('second', { apps: { camp: 'viewer' } });
    assert.equal((await from('second', passwords.phone)).status, 200);
    assert.equal((await from('keeper', passwords.phone)).status, 200);
  });

  it('allow a new device: the old one is signed out and refused', async () => {
    const old = await from('keeper', passwords.phone);
    assert.equal((await change('keeper', { newDevice: true })).json.signedOut, true);
    assert.equal(await works(old.cookie), false);
    const u = await seen('keeper');
    assert.deepEqual([u.device, u.deviceRefused], [null, null]);
    const fresh = await from('keeper');
    assert.equal(fresh.status, 200);
    assert.equal((await from('keeper', passwords.phone)).status, 403);
    passwords.phone = fresh.device;
  });

  it('any device for one person, and back to one', async () => {
    assert.equal((await change('keeper', { anyDevice: true })).json.user.anyDevice, true);
    const a = await from('keeper'), b = await from('keeper');
    assert.ok((await works(a.cookie)) && (await works(b.cookie)));
    assert.equal((await change('keeper', { anyDevice: false })).json.signedOut, true);
    assert.equal((await works(a.cookie)) || (await works(b.cookie)), false);
    assert.equal((await from('keeper', a.device)).status, 200);
    assert.equal((await from('keeper', b.device)).status, 403);
  });

  it('the rule follows the role: a guard who gets another system has one device', async () => {
    assert.equal((await change('gate', { apps: { dining: 'operator', camp: 'viewer' } })).json.user.anyDevice, false);
    assert.equal((await from('gate')).status, 200);
    assert.equal((await from('gate')).status, 403);
  });

  it('other changes keep the device', async () => {
    const r = await change('gate', { resetPassword: true });
    passwords.gate = r.json.tempPassword;
    assert.equal((await from('gate')).status, 403);
  });

  it('people signed in before this version keep working; their next sign-in links the device and closes the rest', async () => {
    await person('before', { apps: { camp: 'viewer' } });
    const open = await P.container.auth.login('before', passwords.before, {});
    await P.container.db.query("UPDATE sessions SET device_hash = NULL WHERE username = 'before'");
    await P.container.users.clearDevice('before');
    assert.equal(await works('ges_sid=' + open.token), true);
    const now = await from('before');
    assert.equal(now.status, 200);
    assert.equal(await works('ges_sid=' + open.token), false);
    assert.equal(await works(now.cookie), true);
  });

  it('an admin limited to one device can always be rescued on the server', async () => {
    await change('admin', { anyDevice: false });
    assert.equal((await from('admin')).status, 200);
    assert.equal((await from('admin')).status, 403);
    passwords.admin = await P.container.userAdmin.resetAdmin('admin');
    assert.equal((await from('admin')).status, 200);
    assert.equal((await from('admin')).status, 200);
  });
});
