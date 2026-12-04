'use strict';
/**
 * Manpower pay on PostgreSQL: Viewers never receive salaries, through the data, the change feed or
 * the timesheet workbook; Admins and Operators do.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { testDatabaseUrl, wipeDatabase, startPortal, ADMIN_PASSWORD } = require('./harness');

const URL_ = testDatabaseUrl();
const file = () => ({
  app: 'GES Manpower System', saved: '2026-12-01T10:00:00.000Z',
  data: {
    gesStaffV4: JSON.stringify([{ id: 1, empNo: '1001', name: 'Test Cook', dept: 'Kitchen', salary: '2000 + 500' }]),
    gesSalary: JSON.stringify({ month: '2026-11', by: { E1001: { basic: 2000, other: 500 } } }),
    gesTimesheet: JSON.stringify({ rowEdits: {} }),
    gesCampName: 'Test Camp',
  },
});
const hasPay = text => /salary|gesSalary|gesTimesheet|2000/.test(text);

describe('Manpower pay (PostgreSQL)', () => {
  let P, admin, operator, viewer;

  async function account(username, role) {
    const c = await P.request('POST', '/api/admin/users', { cookie: admin, body: { username, name: username, apps: { manpower: role } } });
    assert.equal(c.status, 200, c.text);
    const first = await P.login(username, c.json.tempPassword);
    await P.request('POST', '/api/me/password', { cookie: first, body: { oldPassword: c.json.tempPassword, newPassword: `${username}-password` } });
    return P.login(username, `${username}-password`);
  }

  before(async () => {
    await wipeDatabase(URL_);
    P = await startPortal(URL_);
    admin = await P.login('admin', ADMIN_PASSWORD);
    const r = await P.request('POST', '/api/admin/apps/manpower/import', { cookie: admin, body: { file: file(), fileName: 'app_data.json' } });
    assert.equal(r.status, 200, r.text);
    operator = await account('mp.operator', 'operator');
    viewer = await account('mp.viewer', 'viewer');
  });
  after(async () => { if (P) await P.close(); });

  it('Admins and Operators see pay; a Viewer sees the staff without it', async () => {
    for (const c of [admin, operator]) {
      const r = await P.request('GET', '/api/apps/manpower/data', { cookie: c });
      assert.equal(r.status, 200);
      assert.ok(hasPay(r.text));
    }
    const v = await P.request('GET', '/api/apps/manpower/data', { cookie: viewer });
    assert.equal(v.status, 200);
    assert.ok(!hasPay(v.text), v.text);
    assert.equal(v.json.doc.keys.gesStaffV4.j[0].name, 'Test Cook');
    assert.equal(v.json.doc.keys.gesCampName.s, 'Test Camp');
  });

  it('a change of pay reaches Operators, never a Viewer', async () => {
    const { rev } = (await P.request('GET', '/api/apps/manpower/data', { cookie: operator })).json;
    const r = await P.request('POST', '/api/apps/manpower/patch', { cookie: operator, body: { baseRev: rev, ops: [
      { o: 's', p: ['keys', 'gesStaffV4', 'j', { id: 1 }, 'salary'], v: '2600 + 500' },
      { o: 's', p: ['keys', 'gesStaffV4', 'j', { id: 1 }, 'room'], v: 'B-12' },
      { o: 's', p: ['keys', 'gesSalary', 'j', 'month'], v: '2026-12' },
    ] } });
    assert.equal(r.status, 200, r.text);
    const seen = await P.request('GET', `/api/apps/manpower/changes?since=${rev}`, { cookie: viewer });
    assert.equal(seen.status, 200);
    assert.ok(!hasPay(seen.text) && !seen.text.includes('2600'), seen.text);
    assert.ok(seen.text.includes('B-12'), 'other changes still arrive');
    const op = await P.request('GET', `/api/apps/manpower/changes?since=${rev}`, { cookie: operator });
    assert.ok(op.text.includes('2600'));
  });

  it('the Manpower page loads the new screens after the app and its portal screens', async () => {
    const r = await P.request('GET', '/manpower/', { cookie: admin });
    assert.equal(r.status, 200);
    const app = r.text.indexOf('/shared/manpower.js'), plus = r.text.indexOf('/shared/manpower-plus.js');
    assert.ok(app > 0 && plus > app, 'manpower-plus.js comes last');
    assert.match(r.text, /\/shared\/manpower-plus\.css/);
    assert.equal((await P.request('GET', '/shared/manpower-plus.js', { cookie: admin })).status, 200);
  });

  it('a Viewer cannot download the timesheet workbook', async () => {
    const put = await P.request('PUT', '/api/apps/manpower/files/workbook?fileName=ts.xlsx', { cookie: operator, raw: Buffer.from('fake workbook'), headers: { 'Content-Type': 'application/octet-stream' } });
    assert.equal(put.status, 200, put.text);
    assert.equal((await P.request('GET', '/api/apps/manpower/files/workbook', { cookie: operator })).status, 200);
    const v = await P.request('GET', '/api/apps/manpower/files/workbook', { cookie: viewer });
    assert.equal(v.status, 403);
    assert.ok(!v.text.includes('fake workbook'));
  });
});
