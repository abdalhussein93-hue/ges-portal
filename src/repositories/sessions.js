'use strict';
/** sessions table (only SHA-256 hashes of tokens are stored) */

class SessionsRepository {
  constructor(db) { this.db = db; }

  async create({ tokenHash, username, ip, userAgent, deviceHash }) {
    await this.db.query(
      'INSERT INTO sessions (token_hash, username, ip, user_agent, device_hash) VALUES ($1, $2, $3, $4, $5)',
      [tokenHash, username, ip || null, userAgent || null, deviceHash || null]);
  }

  async find(tokenHash) {
    const { rows } = await this.db.query(
      'SELECT token_hash, username, created_at, last_seen_at, last_active_at FROM sessions WHERE token_hash = $1', [tokenHash]);
    const r = rows[0];
    return r ? {
      tokenHash: r.token_hash, username: r.username, createdAt: r.created_at, lastSeenAt: r.last_seen_at, lastActiveAt: r.last_active_at,
    } : null;
  }

  async touch(tokenHash) {
    await this.db.query('UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1', [tokenHash]);
  }

  /** The person used the page (mouse, keyboard, touch). */
  async markActive(tokenHash) {
    await this.db.query('UPDATE sessions SET last_active_at = now(), last_seen_at = now() WHERE token_hash = $1', [tokenHash]);
  }

  async remove(tokenHash) {
    await this.db.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
  }

  /** Signs a user out everywhere, optionally keeping one session. */
  async removeAllFor(username, exceptTokenHash = null) {
    await this.db.query('DELETE FROM sessions WHERE username = $1 AND token_hash IS DISTINCT FROM $2', [username, exceptTokenHash]);
  }

  /** Signs a user out on every other device. @returns {Promise<number>} how many sessions were closed */
  async removeOtherDevices(username, deviceHash) {
    const { rowCount } = await this.db.query('DELETE FROM sessions WHERE username = $1 AND device_hash IS DISTINCT FROM $2', [username, deviceHash]);
    return rowCount;
  }

  async removeExpired(idleHours, maxDays) {
    const { rowCount } = await this.db.query(
      `DELETE FROM sessions WHERE last_seen_at < now() - make_interval(secs => $1)
                               OR created_at < now() - make_interval(secs => $2)`,
      [idleHours * 3600, maxDays * 86400]);
    return rowCount;
  }
}

module.exports = { SessionsRepository };
