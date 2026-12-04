'use strict';
/**
 * GES Manpower System.
 * The app stores text values under keys (gesStaffV4, gesSettings, ...).
 * Document: {keys: {<key>: {j: <parsed JSON>} | {s: <plain text>}}}  - see kv.js
 *
 * Operators change everything, except that only an Admin confirms that someone left for
 * vacation (see ../leave.js).
 */
const { defineApp, editorsMayChangeAll, UserError } = require('./common');
const KV = require('../kv');
const Leave = require('../leave');
const P = require('../patch');

const KEY_NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const STAFF = 'gesStaffV4';
const CLOCK_SKEW_MS = 10 * 60 * 1000;
const ONLY_ADMIN = 'Only an Admin of Manpower can confirm that someone left for vacation.';

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The staff list, whether it is stored as data or as text. */
function staffOf(doc) {
  const entry = doc && isObj(doc.keys) ? doc.keys[STAFF] : null;
  if (!isObj(entry)) return [];
  let list = entry.j;
  if (!('j' in entry)) { try { list = JSON.parse(entry.s); } catch { list = null; } }
  return Array.isArray(list) ? list.filter(isObj) : [];
}

const touchesStaff = op => op.p[0] === 'keys' && (op.p.length === 1 || op.p[1] === STAFF);

/** Who confirmed, without the date it belongs to. */
function confirmation(s) {
  if (!s || !isObj(s.vacLeft)) return null;
  const { start, ...who } = s.vacLeft;
  return JSON.stringify(Object.keys(who).sort().map(k => [k, who[k]]));
}

/** May someone who is not an Admin save this? The whole save is compared, however it is written. */
function departureProblem(ops, doc, today) {
  const before = new Map();
  for (const s of staffOf(doc)) before.set(String(s.id), (before.get(String(s.id)) || []).concat(s));
  const scratch = { keys: {} };
  if (doc && isObj(doc.keys) && STAFF in doc.keys) scratch.keys[STAFF] = P.clone(doc.keys[STAFF]);
  P.apply(scratch, ops.filter(touchesStaff));
  for (const s of staffOf(scratch)) {
    const old = before.get(String(s.id)) || [];
    if (Leave.hasLeft(s)) {
      if (!old.some(Leave.hasLeft)) return ONLY_ADMIN;
      // moving it to a day still to come would start that vacation without a confirmation
      if (s.vacationStart > today && !old.some(o => o.vacationStart === s.vacationStart)) return ONLY_ADMIN;
    }
    if (isObj(s.vacLeft)) {
      const now = confirmation(s);
      const kept = old.some(o => confirmation(o) === now);
      const dateCorrected = now === '[]' && old.some(o => Leave.hasLeft(o) && !isObj(o.vacLeft)); // left before the rule
      if (!kept && !dateCorrected) return ONLY_ADMIN;
    }
  }
  return null;
}

const checked = new WeakMap(); // the ops of one save -> {doc, problem}: compared once, not for every op

function checkPermission(role, op, ctx = {}) {
  const notEditor = editorsMayChangeAll(role);
  if (notEditor || role === 'admin' || !touchesStaff(op)) return notEditor;
  const ops = ctx.ops || [op];
  let result = checked.get(ops);
  if (!result || result.doc !== ctx.doc) {
    result = { doc: ctx.doc, problem: departureProblem(ops, ctx.doc, new Date().toISOString().slice(0, 10)) };
    checked.set(ops, result);
  }
  return result.problem;
}

/** Writes the real Admin and time onto each confirmation. */
function prepareOps(role, user, ops) {
  let changed = false;
  const now = Date.now();
  const out = ops.map(op => {
    const p = op.p;
    const confirms = role === 'admin' && user && op.o === 's' && p.length === 5 && p[1] === STAFF && p[4] === 'vacLeft' && isObj(op.v) && 'by' in op.v;
    if (!confirms) return op;
    const t = Date.parse(op.v.at);
    const v = {
      start: op.v.start, by: user.name || user.username, byUser: user.username,
      at: Number.isFinite(t) && Math.abs(t - now) <= CLOCK_SKEW_MS ? op.v.at : new Date(now).toISOString(),
    };
    if (Object.keys(op.v).length !== 4 || Object.keys(v).some(k => v[k] !== op.v[k])) changed = true;
    return Object.assign({}, op, { v });
  });
  return { ops: out, changed };
}

/** Accepts the desktop program's app_data.json: {app, saved, data: {key: text}} */
function importDocument(file) {
  if (file && typeof file === 'object' && file.data && typeof file.data === 'object' && !Array.isArray(file.data)) {
    const keys = Object.keys(file.data);
    if (!keys.length) throw new UserError('This Manpower data file is empty.');
    const bad = keys.find(k => !KEY_NAME.test(k));
    if (bad) throw new UserError(`This file contains an unexpected entry: ${bad.slice(0, 40)}`);
    return KV.toDoc(file.data);
  }
  if (file && Array.isArray(file.staff)) {
    throw new UserError('This is a Manpower backup file. Restore it inside the Manpower app (Settings > Restore) instead.');
  }
  throw new UserError('This is not the GES Manpower app_data.json file.');
}

module.exports = defineApp({
  id: 'manpower',
  perCamp: true, // a separate set of data per camp (see domain/camps.js)
  name: 'GES Manpower',
  description: 'Staff list, transfers and resignations, vacation plan, monthly timesheet and salary.',
  icon: 'ti-users-group',
  color: '#059669',
  path: '/manpower/',
  textMode: 'markup',
  seedFile: 'manpower.json',
  files: {
    workbook: { maxBytes: 40 * 1024 * 1024, writeRole: 'operator', label: 'Timesheet workbook (.xlsx)' },
  },
  isRootKey: k => k === 'keys',
  checkPermission,
  prepareOps,
  importDocument,
  staffOf,
});
