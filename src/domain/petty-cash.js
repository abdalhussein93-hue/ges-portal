'use strict';
/**
 * Petty Cash: the cash box of one camp.
 *
 * Document (the desktop program's own format): {v, entries, claims, seq}
 *   entries  [{id, seq, date 'YYYY-MM-DD', amount > 0, type 'in'|'out', description,
 *             category?, invoiceNo?, trn?, driver?, stream, claimKey?}]
 *            stream 'reimbursement' = the money returned for a claim (added by "Money returned")
 *   claims   {'<YYYY-MM>-H1|regular': {status 'open'|'submitted'|'reimbursed', submittedDate,
 *             reimbursedDate, reimbEntryId}}  one claim per half month and kind (regular / driver food)
 *
 * The claim rules below are the same as the program's (periodKeyOf, catOf, streamOf, claimKeyOf).
 */

const STATUSES = new Set(['open', 'submitted', 'reimbursed']);
const CATS = new Set(['registered', 'non_registered', 'petrol', 'driver_food']);
const MAX_AMOUNT = 10000000;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function periodKeyOf(date) { return date.slice(0, 7) + '-' + (parseInt(date.slice(8, 10), 10) <= 15 ? 'H1' : 'H2'); }
function catOf(e) {
  if (e.category && CATS.has(e.category)) return e.category;
  if (e.driver || e.stream === 'driver') return 'driver_food';
  return null;
}
function streamOf(e) { return catOf(e) === 'driver_food' ? 'driver' : 'regular'; }
function claimKeyOf(e) { return periodKeyOf(e.date) + '|' + streamOf(e); }
function statusOf(claims, key) {
  const c = isObj(claims) ? claims[key] : null;
  return c && STATUSES.has(c.status) ? c.status : 'open';
}

/** null if the record is a valid entry, else what is wrong with it. */
function entryProblem(e) {
  if (!isObj(e)) return 'is not a record';
  if (typeof e.id !== 'string' || !e.id) return 'has no id';
  if (typeof e.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(e.date) || isNaN(Date.parse(e.date + 'T00:00:00Z'))) return 'has no valid date';
  if (e.date < '2000-01-01' || e.date > '2100-12-31') return 'has a date out of range';
  if (typeof e.amount !== 'number' || !isFinite(e.amount) || e.amount <= 0 || e.amount > MAX_AMOUNT) return 'has no valid amount';
  if (e.type !== 'in' && e.type !== 'out') return 'is neither money in nor money out';
  if (typeof e.description !== 'string' || !e.description.trim()) return 'has no description';
  if (e.description.length > 500) return 'has a description that is too long';
  return null;
}
function claimProblem(c) {
  if (!isObj(c)) return 'is not a record';
  if (c.status !== undefined && !STATUSES.has(c.status)) return 'has an unknown status';
  return null;
}

/** Money in the box, and the claims (as the program groups them). */
function claimList(doc) {
  const groups = new Map();
  for (const e of (doc && Array.isArray(doc.entries) ? doc.entries : [])) {
    if (!isObj(e) || e.type !== 'out' || typeof e.date !== 'string' || typeof e.amount !== 'number') continue;
    const k = claimKeyOf(e);
    const g = groups.get(k) || { key: k, total: 0, count: 0 };
    g.total += e.amount; g.count++;
    groups.set(k, g);
  }
  return [...groups.values()].map(g => Object.assign(g, { status: statusOf(doc.claims, g.key) }));
}

/** For the Operations overview. */
function numbers(doc) {
  if (!doc || !Array.isArray(doc.entries)) return null;
  const money = n => Math.round(n * 100) / 100;
  let balance = 0, last = null;
  for (const e of doc.entries) {
    if (!isObj(e) || typeof e.amount !== 'number') continue;
    balance += e.type === 'in' ? e.amount : -e.amount;
    if (typeof e.date === 'string' && (!last || e.date > last)) last = e.date;
  }
  const claims = claimList(doc);
  const waiting = claims.filter(c => c.status === 'submitted');
  return {
    balance: money(balance),
    awaiting: money(claims.filter(c => c.status !== 'reimbursed').reduce((n, c) => n + c.total, 0)),
    toSubmit: claims.filter(c => c.status === 'open').length,
    waitingMoney: waiting.length,
    waitingAmount: money(waiting.reduce((n, c) => n + c.total, 0)),
    entries: doc.entries.length,
    lastDate: last,
  };
}

/** The desktop program's app_data.json or one of its backup files -> a document. Throws Error(message). */
function fromFile(file) {
  const o = Array.isArray(file) ? { entries: file } : file;
  if (!isObj(o) || !Array.isArray(o.entries)) throw new Error('This is not a Petty Cash data or backup file (it has no entries).');
  const ids = new Set();
  o.entries.forEach((e, i) => {
    const bad = entryProblem(e);
    if (bad) throw new Error(`Entry ${i + 1} in this file ${bad}, so nothing was imported.`);
    if (ids.has(e.id)) throw new Error(`Two entries in this file have the same id (${e.id}).`);
    ids.add(e.id);
  });
  const claims = isObj(o.claims) ? o.claims : {};
  for (const [k, c] of Object.entries(claims)) {
    const bad = claimProblem(c);
    if (bad) throw new Error(`The claim ${k} in this file ${bad}.`);
  }
  const maxSeq = o.entries.reduce((m, e) => Math.max(m, Number(e.seq) || 0), 0);
  return { v: 2, entries: o.entries, claims, seq: Math.max(Number(o.seq) || 0, maxSeq) };
}

module.exports = { periodKeyOf, catOf, streamOf, claimKeyOf, statusOf, entryProblem, claimProblem, claimList, numbers, fromFile };
