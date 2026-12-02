'use strict';
/**
 * Petty Cash: the cash box of each camp (see domain/petty-cash.js for the document).
 *
 *   Admin     everything, and the only one who records "Money returned" for a claim (which puts
 *             the money back in the box) or undoes it, and who restores a backup
 *   Operator  the cashier: adds and changes expenses and top-ups, marks claims as submitted (and
 *             back); cannot change anything in a claim that is closed (money returned)
 *   Viewer    looks only
 *
 * A save is checked as a whole: the data after the change is compared with the data before.
 */
const { defineApp, UserError } = require('./common');
const Patch = require('../patch');
const Petty = require('../petty-cash');

const ROOT_KEYS = new Set(['v', 'entries', 'claims', 'seq']);
const OPERATOR_KEYS = new Set(['entries', 'claims', 'seq']);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function byId(list) {
  const m = new Map();
  for (const e of Array.isArray(list) ? list : []) if (isObj(e) && e.id !== undefined) m.set(e.id, e);
  return m;
}

/** What is wrong with this save, or null. `before` is the saved data, `after` the data with the change. */
function wholeChangeProblem(role, before, after) {
  if (after.entries !== undefined && !Array.isArray(after.entries)) return 'The ledger must be a list of entries.';
  if (after.claims !== undefined && !isObj(after.claims)) return 'The claims must be a list of claims.';
  if (after.seq !== undefined && (typeof after.seq !== 'number' || !isFinite(after.seq))) return 'The entry counter must be a number.';
  const was = byId(before.entries), now = byId(after.entries);
  if (now.size !== (after.entries || []).length) return 'Two entries have the same id.';
  const changed = [...new Set([...was.keys(), ...now.keys()])].filter(id => !same(was.get(id), now.get(id)));
  for (const id of changed) {
    const e = now.get(id);
    const bad = e && Petty.entryProblem(e);
    if (bad) return `This entry ${bad} (${String(e.description || id).slice(0, 60)}).`;
  }
  const claimKeys = new Set([...Object.keys(before.claims || {}), ...Object.keys(after.claims || {})]);
  const changedClaims = [...claimKeys].filter(k => !same((before.claims || {})[k], (after.claims || {})[k]));
  for (const k of changedClaims) {
    const c = (after.claims || {})[k];
    const bad = c !== undefined && Petty.claimProblem(c);
    if (bad) return `The claim ${k} ${bad}.`;
  }
  if (role === 'admin') return null;

  // the cashier
  const closed = (claims, e) => e.type === 'out' && Petty.statusOf(claims, Petty.claimKeyOf(e)) === 'reimbursed';
  for (const id of changed) {
    const a = was.get(id), b = now.get(id);
    if ((a && a.stream === 'reimbursement') || (b && b.stream === 'reimbursement')) {
      return 'Only an Admin of Petty Cash records or changes the money returned for a claim.';
    }
    if ((a && closed(before.claims, a)) || (b && closed(after.claims, b))) {
      const e = b || a;
      return `The claim for ${Petty.periodKeyOf(e.date)} is closed (money returned), so its expenses cannot be added, changed or deleted. Ask an Admin.`;
    }
  }
  for (const k of changedClaims) {
    const was = Petty.statusOf(before.claims, k), now = Petty.statusOf(after.claims, k);
    if (was === 'reimbursed' || now === 'reimbursed') return 'Only an Admin of Petty Cash records "Money returned" for a claim, or undoes it.';
    const c = (after.claims || {})[k] || {};
    if (c.reimbEntryId || c.reimbursedDate) return 'Only an Admin of Petty Cash records "Money returned" for a claim.';
  }
  return null;
}

/** The data after this save, worked out once per save (ctx is the same object for all its ops). */
const results = new WeakMap();
function checkWhole(role, ctx) {
  if (!results.has(ctx)) {
    const before = isObj(ctx.doc) ? ctx.doc : {};
    const after = Patch.clone(before);
    Patch.apply(after, ctx.ops || []);
    results.set(ctx, wholeChangeProblem(role, before, after));
  }
  return results.get(ctx);
}

function checkPermission(role, op, ctx = {}) {
  if (role !== 'admin' && role !== 'operator') return 'Your account can only view this app.';
  if (role === 'operator' && !OPERATOR_KEYS.has(op.p[0])) return 'Only an Admin of Petty Cash can change this.';
  if (role === 'operator' && op.p.length === 1 && op.p[0] !== 'seq' && (op.o === 's' || op.o === 'd') && ctx.doc && ctx.doc[op.p[0]] !== undefined) {
    return 'Only an Admin of Petty Cash can replace the whole ledger or all claims (restore a backup).';
  }
  return checkWhole(role, ctx);
}

function importDocument(file) {
  try {
    return Petty.fromFile(file);
  } catch (err) {
    throw new UserError(err.message);
  }
}

module.exports = defineApp({
  id: 'petty',
  perCamp: true, // a separate cash box per camp (see domain/camps.js)
  name: 'Petty Cash',
  description: 'The camp cash box: expenses and top-ups, balance on hand, and half-month reimbursement claims.',
  icon: 'ti-cash',
  color: '#0c6b5b',
  path: '/petty-cash/',
  textMode: 'markup',
  isRootKey: k => ROOT_KEYS.has(k),
  checkPermission,
  importDocument,
  wholeChangeProblem,
  ROOT_KEYS,
});
