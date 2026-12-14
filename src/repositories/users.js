'use strict';
/** users table */

const COLUMNS = `username, display_name, is_admin, app_roles, app_scopes, camps, password_hash, must_change_password,
  disabled, created_at, last_login_at, password_changed_at,
  any_device, device_hash, device_name, device_linked_at, device_refused_at, device_refused`;
const JSON_FIELDS = new Set(['apps', 'scopes', 'camps']);

function toUser(row) {
  if (!row) return null;
  return {
    username: row.username,
    name: row.display_name,
    isAdmin: row.is_admin,
    apps: row.app_roles || {},
    scopes: row.app_scopes || {},
    camps: Array.isArray(row.camps) ? row.camps : [], // ids of the camps this person may use (portal admins: all)
    passwordHash: row.password_hash,
    mustChange: row.must_change_password,
    disabled: row.disabled,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    passwordChangedAt: row.password_changed_at,
    anyDevice: row.any_device, // true / false: chosen by an admin; null: automatic
    device: row.device_hash ? { name: row.device_name || '', linkedAt: row.device_linked_at } : null,
    deviceRefused: row.device_refused_at ? { name: row.device_refused || '', at: row.device_refused_at } : null,
  };
}

class UsersRepository {
  constructor(db) { this.db = db; }

  async find(username) {
    const { rows } = await this.db.query(`SELECT ${COLUMNS} FROM users WHERE username = $1`, [username]);
    return toUser(rows[0]);
  }

  async list() {
    const { rows } = await this.db.query(`SELECT ${COLUMNS} FROM users ORDER BY is_admin DESC, username`);
    return rows.map(toUser);
  }

  async count() {
    const { rows } = await this.db.query('SELECT count(*)::int AS n FROM users');
    return rows[0].n;
  }

  async countActiveAdmins() {
    const { rows } = await this.db.query('SELECT count(*)::int AS n FROM users WHERE is_admin AND NOT disabled');
    return rows[0].n;
  }

  async create({ username, name, isAdmin, apps, scopes, camps, passwordHash, mustChange }) {
    const { rows } = await this.db.query(
      `INSERT INTO users (username, display_name, is_admin, app_roles, app_scopes, camps, password_hash, must_change_password, password_changed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now()) RETURNING ${COLUMNS}`,
      [username, name || '', !!isAdmin, JSON.stringify(apps || {}), JSON.stringify(scopes || {}), JSON.stringify(camps || []), passwordHash, mustChange !== false]);
    return toUser(rows[0]);
  }

  /** Updates only the given fields. */
  async update(username, fields) {
    const map = { name: 'display_name', isAdmin: 'is_admin', apps: 'app_roles', scopes: 'app_scopes', camps: 'camps', disabled: 'disabled', mustChange: 'must_change_password', anyDevice: 'any_device' };
    const sets = [];
    const values = [];
    for (const [key, column] of Object.entries(map)) {
      if (fields[key] === undefined) continue;
      values.push(JSON_FIELDS.has(key) ? JSON.stringify(fields[key]) : fields[key]);
      sets.push(`${column} = $${values.length}`);
    }
    if (!sets.length) return this.find(username);
    values.push(username);
    const { rows } = await this.db.query(`UPDATE users SET ${sets.join(', ')} WHERE username = $${values.length} RETURNING ${COLUMNS}`, values);
    return toUser(rows[0]);
  }

  async setPassword(username, passwordHash, mustChange) {
    await this.db.query(
      'UPDATE users SET password_hash = $2, must_change_password = $3, password_changed_at = now() WHERE username = $1',
      [username, passwordHash, !!mustChange]);
  }

  async touchLogin(username) {
    await this.db.query('UPDATE users SET last_login_at = now() WHERE username = $1', [username]);
  }

  /**
   * Links the account to a device if it has none yet. One statement, so two first sign-ins at the same
   * moment cannot both win.
   * @returns {Promise<'linked'|'same'|null>} null: the account belongs to another device
   */
  async claimDevice(username, deviceHash, deviceName) {
    const linked = await this.db.query(
      'UPDATE users SET device_hash = $2, device_name = $3, device_linked_at = now() WHERE username = $1 AND device_hash IS NULL',
      [username, deviceHash, deviceName]);
    if (linked.rowCount) return 'linked';
    const same = await this.db.query('UPDATE users SET device_name = $3 WHERE username = $1 AND device_hash = $2', [username, deviceHash, deviceName]);
    return same.rowCount ? 'same' : null;
  }

  async deviceRefused(username, deviceName) {
    await this.db.query('UPDATE users SET device_refused_at = now(), device_refused = $2 WHERE username = $1', [username, deviceName]);
  }

  /** Forgets the device: the next one that signs in becomes theirs. */
  async clearDevice(username) {
    await this.db.query(
      `UPDATE users SET device_hash = NULL, device_name = NULL, device_linked_at = NULL, device_refused_at = NULL, device_refused = NULL
       WHERE username = $1`, [username]);
  }

  async remove(username) {
    await this.db.query('DELETE FROM users WHERE username = $1', [username]);
  }
}

module.exports = { UsersRepository };
