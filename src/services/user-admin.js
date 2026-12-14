'use strict';
/**
 * Creating and managing accounts (portal admins only), plus the first admin account.
 */
const { hashPassword, passwordProblem, temporaryPassword } = require('./passwords');
const { UserError } = require('../domain/apps/common');
const { PRIMARY } = require('../domain/camps');
const { openByDefault, mayUseAnyDevice } = require('../domain/devices');

const USERNAME = /^[a-z0-9._-]{3,32}$/;

/** Same app roles, whatever the key order (PostgreSQL reorders jsonb keys). */
function sameRoles(a, b) {
  const ka = Object.keys(a || {}), kb = Object.keys(b || {});
  return ka.length === kb.length && ka.every(k => a[k] === b[k]);
}

/** What the browser may see about a user (never the password hash). */
function publicUser(u, online = false) {
  return {
    username: u.username, name: u.name, isAdmin: u.isAdmin, apps: u.apps, scopes: u.scopes || {}, camps: u.camps || [],
    disabled: u.disabled, mustChange: u.mustChange,
    createdAt: u.createdAt, lastLoginAt: u.lastLoginAt, online,
    anyDevice: mayUseAnyDevice(u), device: u.device, deviceRefused: u.deviceRefused,
  };
}

const SCOPE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CAMP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Valid camp ids, once each. (Unknown ids are harmless: access is always checked against the portal's camps.) */
function cleanCamps(input) {
  return Array.isArray(input) ? [...new Set(input.filter(c => typeof c === 'string' && CAMP_ID.test(c)))].slice(0, 100) : [];
}

/** What to store for "any device": nothing (automatic) when it is what the person would have anyway. */
function deviceChoice(user, anyDevice) { return !!anyDevice === openByDefault(user) ? null : !!anyDevice; }

class UserAdminService {
  /**
   * @param {{users, sessions, audit, appRoles: Object<string, string[]>, scopedAppIds?: string[]}} deps
   *   appRoles: the roles people can have in each app, {appId: [role, ...]}
   *   scopedAppIds: apps whose access can be limited to some departments (e.g. 'duty')
   */
  constructor({ users, sessions, audit, appRoles, scopedAppIds = [] }) {
    this.users = users;
    this.sessions = sessions;
    this.audit = audit;
    this.appRoles = appRoles;
    this.appIds = Object.keys(appRoles);
    this.scopedAppIds = scopedAppIds;
  }

  /** Keeps only known apps and valid roles: {camp: 'operator', ...} */
  cleanAppRoles(input) {
    const out = {};
    if (!input || typeof input !== 'object') return out;
    for (const id of this.appIds) if (this.appRoles[id].includes(input[id])) out[id] = input[id];
    return out;
  }

  /** Keeps only valid department limits: {duty: {depts: ['id1', 'id2']}} */
  cleanScopes(input) {
    const out = {};
    if (!input || typeof input !== 'object') return out;
    for (const id of this.scopedAppIds) {
      const depts = input[id] && Array.isArray(input[id].depts) ? input[id].depts : null;
      if (!depts) continue;
      out[id] = { depts: [...new Set(depts.filter(d => typeof d === 'string' && SCOPE_ID.test(d)))].slice(0, 200) };
    }
    return out;
  }

  allAppsAdmin() {
    return Object.fromEntries(this.appIds.map(id => [id, 'admin']));
  }

  /** @returns {Promise<{user: object, tempPassword: string}>} */
  async create(actor, { username, name, isAdmin, apps, scopes, camps, anyDevice }) {
    username = String(username || '').trim().toLowerCase();
    if (!USERNAME.test(username)) throw new UserError('Username: 3-32 characters - lowercase letters, numbers, dot, dash or underscore.');
    if (await this.users.find(username)) throw new UserError('That username already exists.');
    const tempPassword = temporaryPassword();
    let user = await this.users.create({
      username, name: String(name || '').trim().slice(0, 80), isAdmin: !!isAdmin,
      apps: isAdmin ? this.allAppsAdmin() : this.cleanAppRoles(apps),
      scopes: this.cleanScopes(scopes),
      camps: camps === undefined ? [PRIMARY] : cleanCamps(camps), // not given: the first camp
      passwordHash: await hashPassword(tempPassword), mustChange: true,
    });
    if (anyDevice !== undefined) user = await this.users.update(username, { anyDevice: deviceChoice(user, anyDevice) });
    await this.audit.record({ username: actor.username, action: 'user-create', details: { target: username, isAdmin: !!isAdmin, apps: user.apps, scopes: user.scopes, camps: user.camps } });
    return { user: publicUser(user), tempPassword };
  }

  /**
   * Changes name / portal admin / app roles / disabled / one or any device, resets the password, or lets the
   * person move to a new device (newDevice).
   * @returns {Promise<{user: object, tempPassword: string|null, signedOut: boolean}>}
   */
  async update(actor, username, changes) {
    const target = await this.users.find(username);
    if (!target) throw new UserError('No such user.', 404);
    const self = target.username === actor.username;
    const lastAdmin = target.isAdmin && !target.disabled && (await this.users.countActiveAdmins()) <= 1;
    const fields = {};
    let signOut = false;

    if (changes.name !== undefined) fields.name = String(changes.name).trim().slice(0, 80);
    if (changes.isAdmin !== undefined && !!changes.isAdmin !== target.isAdmin) {
      if (self) throw new UserError('You cannot change your own admin rights.');
      if (lastAdmin) throw new UserError('You cannot remove the last admin.');
      fields.isAdmin = !!changes.isAdmin;
      signOut = true;
    }
    const willBeAdmin = fields.isAdmin !== undefined ? fields.isAdmin : target.isAdmin;
    if (willBeAdmin) {
      // portal admins are Admin in every app
      const all = this.allAppsAdmin();
      if (!sameRoles(all, target.apps)) fields.apps = all;
    } else if (changes.apps !== undefined) {
      const apps = this.cleanAppRoles(changes.apps);
      if (!sameRoles(apps, target.apps)) { fields.apps = apps; signOut = signOut || !self; }
    }
    if (changes.scopes !== undefined) {
      const scopes = this.cleanScopes(changes.scopes);
      if (JSON.stringify(scopes) !== JSON.stringify(this.cleanScopes(target.scopes))) { fields.scopes = scopes; signOut = signOut || !self; }
    }
    if (changes.camps !== undefined) {
      const camps = cleanCamps(changes.camps);
      const before = cleanCamps(target.camps);
      if (camps.length !== before.length || camps.some(c => !before.includes(c))) { fields.camps = camps; signOut = signOut || !self; }
    }
    if (changes.disabled !== undefined && !!changes.disabled !== target.disabled) {
      if (self) throw new UserError('You cannot disable your own account.');
      if (changes.disabled && lastAdmin) throw new UserError('You cannot disable the last admin.');
      fields.disabled = !!changes.disabled;
      signOut = true;
    }
    // the choice, and what it means for the roles the person will have
    const next = Object.assign({}, target, fields);
    if (changes.anyDevice !== undefined) {
      const choice = deviceChoice(next, changes.anyDevice);
      if (choice !== target.anyDevice) next.anyDevice = fields.anyDevice = choice;
    }
    const newDevice = !!changes.newDevice || mayUseAnyDevice(next) !== mayUseAnyDevice(target);
    if (newDevice) signOut = true;
    let tempPassword = null;
    if (changes.resetPassword) {
      tempPassword = temporaryPassword();
      await this.users.setPassword(target.username, await hashPassword(tempPassword), true);
      signOut = true;
    }
    if (newDevice) await this.users.clearDevice(target.username);
    const user = await this.users.update(target.username, fields);
    if (signOut && !self) await this.sessions.removeAllFor(target.username);
    await this.audit.record({ username: actor.username, action: 'user-update', details: { target: target.username, changed: Object.keys(fields).concat(tempPassword ? ['password'] : [], changes.newDevice ? ['newDevice'] : []) } });
    return { user: publicUser(user), tempPassword, signedOut: signOut && !self };
  }

  async remove(actor, username) {
    const target = await this.users.find(username);
    if (!target) throw new UserError('No such user.', 404);
    if (target.username === actor.username) throw new UserError('You cannot delete your own account.');
    if (target.isAdmin && !target.disabled && (await this.users.countActiveAdmins()) <= 1) throw new UserError('You cannot delete the last admin.');
    await this.users.remove(target.username); // sessions are removed by ON DELETE CASCADE
    await this.audit.record({ username: actor.username, action: 'user-delete', details: { target: target.username } });
  }

  /**
   * Creates the first admin when there are no users yet.
   * @returns {Promise<{username: string, password: string|null}|null>} password is null when it came from the settings
   */
  async ensureFirstAdmin({ username, password, mustChange }) {
    if ((await this.users.count()) > 0) return null;
    const usePassword = password && !passwordProblem(password) ? password : temporaryPassword();
    if (password && passwordProblem(password)) console.warn('[setup] ADMIN_PASSWORD is too short - a random password was used instead.');
    await this.users.create({
      username, name: 'Administrator', isAdmin: true, apps: this.allAppsAdmin(),
      passwordHash: await hashPassword(usePassword), mustChange: usePassword !== password ? true : mustChange,
    });
    await this.audit.record({ username: 'system', action: 'create-first-admin', details: { target: username } });
    return { username, password: usePassword === password ? null : usePassword };
  }

  /**
   * Emergency access: makes sure `username` exists, is enabled, is a portal admin and has `password`.
   * @returns {Promise<'created'|'reset'>}
   */
  async forceAdmin(username, password) {
    const hash = await hashPassword(password);
    const existing = await this.users.find(username);
    if (existing) {
      await this.users.update(username, { isAdmin: true, disabled: false, apps: this.allAppsAdmin(), anyDevice: null });
      await this.users.setPassword(username, hash, false);
    } else {
      await this.users.create({ username, name: 'Administrator', isAdmin: true, apps: this.allAppsAdmin(), passwordHash: hash, mustChange: false });
    }
    await this.audit.record({ username: 'system', action: 'emergency-admin', details: { target: username } });
    return existing ? 'reset' : 'created';
  }

  /** Command line recovery: new temporary password for an admin account (created if missing). */
  async resetAdmin(username) {
    const tempPassword = temporaryPassword();
    const existing = await this.users.find(username);
    if (existing) {
      await this.users.update(username, { isAdmin: true, disabled: false, apps: this.allAppsAdmin(), anyDevice: null }); // from any device
      await this.users.setPassword(username, await hashPassword(tempPassword), true);
      await this.sessions.removeAllFor(username);
    } else {
      await this.users.create({ username, name: 'Administrator', isAdmin: true, apps: this.allAppsAdmin(), passwordHash: await hashPassword(tempPassword), mustChange: true });
    }
    await this.audit.record({ username: 'console', action: 'reset-admin', details: { target: username } });
    return tempPassword;
  }
}

module.exports = { UserAdminService, publicUser };
