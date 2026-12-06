'use strict';
/**
 * Duty Board reads the camp's Manpower staff (GET /api/duty/people), on PostgreSQL:
 * only the roster fields, only for people with Duty Board, viewers only their own rosters' people,
 * and dated changes / rules saved inside a department (department heads included).
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');

const URL_ = testDatabaseUrl();
const manpowerFile = () => ({
  app: 'GES Manpower System', saved: '2026-12-01T10:00:00.000Z',
  data: {
    gesStaffV4: JSON.stringify([
      { id: 1, empNo: '1001', name: 'Test Cook', position: 'Cook', dept: 'Kitchen', phone: '050 1', salary: 5000, visaExpiry: '2027-01-01', onVacation: true, vacationStart: '2030-01-05', vacationEnd: '2030-01-20' },
      { id: 2, empNo: '1002', name: 'Test Waiter', position: 'Waiter', dept: 'Service', remarks: 'private note' },
      { id: 3, empNo: '1003', name: 'Test Leaver', dept: 'Kitchen', movementType: 'Resigned', lastWorkDay: '2030-02-01', inMainList: true },
    ]),
  },
});
const roster = () => ({
  version: 3, camp: 'Camp Roster',
  depts: [
    { id: 'kit01', name: 'Kitchen', config: { start: 2 }, tasks: [{ name: 'Cook', min: 0, color: '#f00' }], staff: [{ id: 'st1', name: 'Test Cook', empNo: '1001', duties: [{ id: 'd1', task: 'Cook', start: '06:00', end: '14:00' }], off: {} }] },
    { id: 'srv01', name: 'Service', config: { start: 2 }, tasks: [], staff: [{ id: 'st2', name: 'Test Waiter', empNo: '1002', duties: [], off: {} }] },
  ],
});

describe('Duty Board and Manpower people (PostgreSQL)', () => {
  let P, admin;
  const people = c => P.request('GET', '/api/duty/people', { cookie: c });

  async function account(username, apps, scopes) {
    const c = await P.request('POST', '/api/admin/users', { cookie: admin, body: { username, name: username, apps, scopes } });
    assert.equal(c.status, 200, c.text);
    const first = await P.login(username, c.json.tempPassword);
    await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: c.json.tempPassword, newPassword: `${username}-password` } });
    return P.login(username, `${username}-password`);
  }

  before(async () => {
    await wipeDatabase(URL_);
    P = await startPortal(URL_);
    admin = await P.login('admin', ADMIN_PASSWORD);
    const d = await P.request('POST', '/api/admin/apps/duty/import', { cookie: admin, body: { file: roster(), fileName: 'app_data.json' } });
    assert.equal(d.status, 200, d.text);
  });
  after(async () => { if (P) await P.close(); });

  it('says so when the camp has no Manpower data yet', async () => {
    const r = await people(admin);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.manpower, false);
    assert.deepEqual(r.json.people, []);
    assert.match(r.json.today, /^\d{4}-\d{2}-\d{2}$/);
  });

  it('gives Duty Board editors the camp list, with only the roster fields', async () => {
    const m = await P.request('POST', '/api/admin/apps/manpower/import', { cookie: admin, body: { file: manpowerFile(), fileName: 'app_data.json' } });
    assert.equal(m.status, 200, m.text);
    const r = (await people(admin)).json;
    assert.equal(r.manpower, true);
    assert.deepEqual(r.people.map(p => p.empNo), ['1001', '1003', '1002']); // by name
    const cook = r.people[0];
    assert.deepEqual(cook.vacation, { start: '2030-01-05', end: '2030-01-20', state: 'planned' });
    assert.deepEqual(r.people[1].leaving, { type: 'Resigned', lastDay: '2030-02-01', gone: false });
    const text = JSON.stringify(r);
    for (const secret of ['5000', 'visaExpiry', '2027-01-01', 'private note', 'salary', 'remarks']) assert.ok(!text.includes(secret), `${secret} must not leave Manpower`);

    const head = await account('kitchen.head', { duty: 'operator' }, { duty: { depts: ['kit01'] } });
    assert.equal((await people(head)).json.people.length, 3, 'a department head picks from the whole camp');
  });

  it('a viewer only gets the people on the rosters they can see', async () => {
    const viewer = await account('kitchen.viewer', { duty: 'viewer' }, { duty: { depts: ['kit01'] } });
    assert.deepEqual((await people(viewer)).json.people.map(p => p.empNo), ['1001']);
  });

  it('nobody without Duty Board reads it, not even with Manpower', async () => {
    const mpOnly = await account('mp.only', { manpower: 'admin' });
    const r = await people(mpOnly);
    assert.equal(r.status, 403);
  });

  it('a camp the person was not given is refused', async () => {
    const head = await P.login('kitchen.head', 'kitchen.head-password');
    const r = await P.request('GET', '/api/duty/people?camp=no-such-camp', { cookie: head });
    assert.equal(r.status, 403);
  });

  it('a department head saves day changes and rules in their department, not in others', async () => {
    const head = await P.login('kitchen.head', 'kitchen.head-password');
    const { rev } = (await P.request('GET', '/api/apps/duty/data', { cookie: head })).json;
    const ok = await P.request('POST', '/api/apps/duty/patch', { cookie: head, body: { baseRev: rev, ops: [
      { o: 's', p: ['depts', { id: 'kit01' }, 'changes'], v: { '2030-01-02': { st1: [{ id: 'd9', task: 'Cook', start: '10:00', end: '18:00' }] } } },
      { o: 's', p: ['depts', { id: 'kit01' }, 'rules'], v: { normalDay: 8, maxDay: 11, normalWeek: 48, minRest: 10, maxStreak: 6 } },
    ] } });
    assert.equal(ok.status, 200, ok.text);
    const doc = P.container.documents.get('duty').doc;
    const kit = doc.depts.find(d => d.id === 'kit01');
    assert.equal(kit.changes['2030-01-02'].st1[0].start, '10:00');
    assert.equal(kit.rules.maxDay, 11);
    assert.equal(kit.staff[0].duties[0].start, '06:00', 'the standard day is unchanged');

    const no = await P.request('POST', '/api/apps/duty/patch', { cookie: head, body: { baseRev: ok.json.rev, ops: [
      { o: 's', p: ['depts', { id: 'srv01' }, 'changes'], v: { '2030-01-02': {} } },
    ] } });
    assert.equal(no.status, 403);
  });

  it('the Duty Board page loads the new screens after the app', async () => {
    const r = await P.request('GET', '/duty/', { cookie: admin });
    assert.equal(r.status, 200);
    assert.ok(r.text.indexOf('/shared/duty-plus.js') > r.text.indexOf('function render('), 'after the app, so it can use its functions');
    assert.match(r.text, /\/shared\/duty-plus\.css/);
    const js = await P.request('GET', '/shared/duty-plus.js', { cookie: admin });
    assert.equal(js.status, 200);
    // the calmer screen comes last, after duty-plus.js has added its buttons (Rules, Week)
    assert.ok(r.text.indexOf('/shared/duty-look.js') > r.text.indexOf('/shared/duty-plus.js'));
    assert.match(r.text, /\/shared\/duty-look\.css/);
    assert.equal((await P.request('GET', '/shared/duty-look.js', { cookie: admin })).status, 200);
    // "Reset to sample" stays in the page for the app's own script; duty-look.js removes it
    assert.match(r.text, /id="resetBtn"/);
  });
});
