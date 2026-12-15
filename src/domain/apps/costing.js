'use strict';
/**
 * Daily Costing & Stock.
 * Document: the app's own data object {v, items, categories, groups, costCenters, targets,
 * settings, months, priceChanges} plus the portal's day approval sections:
 *   dayReviews   {"YYYY-MM-DD": {status, round, note?, log, edits}}  a day sent for approval
 *                  status  submitted (waiting for the Chef) | returned | confirmed
 *                  round   1 the first time the day is sent, 2 the second time, ...
 *                  note    why the day was returned
 *                  log     [{id, what: sent|returned|confirmed|unlocked, round, by, byUser, at, note?}]
 *                  edits   [{id, round, s, i, g?, from, to, by, byUser, at}]  amounts changed while waiting
 *   dayLocks     {"YYYY-MM-DD": {by, byUser, at, round?}}  days whose entry was confirmed
 *   dayRequests  [{id, day, by, byUser, at, reason, status, changes:[{s, i, g?, from, to}], ...}]
 *                changes to a confirmed day, asked for by a Store Keeper or Chef; an Admin decides
 * and the Budget page's own section (public/shared/costing-budget.js), changed only by an Admin:
 *   budget       {months: {"YYYY-MM": {cats, days, extras, asabDaily?}}}
 *                cats    [{id, name, kind: person|unit|auto, rate, of?: [cat ids], note?}]  the month's rates
 *                days    {"1": {catId: count}}  people (or units) per day
 *                extras  [{id, name, count, how: pct|price, of?: cat id, value}]  added once for the month
 * and Cost by Category's cleaning split (public/shared/costing-clean.js), changed only by an Admin:
 *   cleanSplit   {items: {itemId: house|laundry|kitchen|dispos}}  the part each cleaning item is counted in
 *
 * Who does what (the role "operator" is called Store Keeper in this app):
 *   Store Keeper  enters a day, sends it to the Chef (its amounts are then locked), never confirms
 *   Chef          changes the amounts of a day that is waiting, then confirms or returns it; nothing else
 *   Admin         everything, also when the Chef is away; the only one who unlocks days and decides requests
 * The browser only asks (status, note, lock). The server writes round, log and edits itself.
 *
 * A day's entry ("amounts") is months[YYYY-MM].cons[d][itemId][groupId] (consumption) and
 * months[YYYY-MM].received[d][itemId] (goods received); d is the day number ("5", sometimes "05").
 */
const crypto = require('crypto');
const { defineApp, UserError } = require('./common');
const P = require('../patch');

const ROOT_KEY = /^[A-Za-z][A-Za-z0-9_]{0,60}$/;
const DAY_KEY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const SECTIONS = Object.freeze(['cons', 'received']);
const MONTH_SECTIONS = Object.freeze(['opening', 'received', 'cons', 'manday']); // every month has these (the app needs them)
const ROLES = Object.freeze({ viewer: 'Viewer', operator: 'Store Keeper', chef: 'Executive Chef', admin: 'Admin' });
const MAX_NOTE = 1000;
const DECIDED = new Set(['approved', 'rejected']);
const ID = /^[A-Za-z0-9_.:-]{1,64}$/;            // request ids
const KEY = /^[^\u0000-\u001f]{1,100}$/;          // item / group ids, as the app made them
const MAX_CHANGES = 3000;
const MAX_QTY = 1e9;
const CLOCK_SKEW_MS = 10 * 60 * 1000;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** A day number as two digits, however it was written ("5", "05", "005"). */
const pad = d => (/^\d+$/.test(String(d)) ? String(Number(d)).padStart(2, '0') : String(d));

/** Same value, whatever the key order, and empty objects count as missing. */
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (!isObj(v)) return v;
  const out = {};
  for (const k of Object.keys(v).sort()) {
    const c = canon(v[k]);
    if (c !== undefined && !(isObj(c) && !Object.keys(c).length)) out[k] = c;
  }
  return out;
}
const same = (a, b) => JSON.stringify(canon(a) ?? null) === JSON.stringify(canon(b) ?? null);

function locks(doc) { return doc && isObj(doc.dayLocks) ? doc.dayLocks : {}; }
function requests(doc) { return doc && Array.isArray(doc.dayRequests) ? doc.dayRequests : []; }
function reviews(doc) { return doc && isObj(doc.dayReviews) ? doc.dayReviews : {}; }
function reviewOf(doc, key) { return hasOwn(reviews(doc), key) && isObj(reviews(doc)[key]) ? reviews(doc)[key] : null; }

/** A real calendar day, written YYYY-MM-DD. */
function isRealDay(key) {
  return typeof key === 'string' && DAY_KEY.test(key) && new Date(`${key}T00:00:00Z`).toISOString().slice(0, 10) === key;
}

/** @returns {'open'|'submitted'|'returned'|'confirmed'} the lock always decides "confirmed" */
function dayState(doc, key) {
  if (hasOwn(locks(doc), key)) return 'confirmed';
  const r = reviewOf(doc, key);
  return r && (r.status === 'submitted' || r.status === 'returned') ? r.status : 'open';
}
function findRequest(doc, seg) { return isObj(seg) ? requests(doc).find(r => r && r.id === seg.id) || null : null; }

/** The key a day uses inside a month section ("5" or "05"); a new day uses "5", like the app. */
function dayKeyIn(section, dd) {
  if (isObj(section)) for (const k of Object.keys(section)) if (pad(k) === dd) return k;
  return String(Number(dd));
}
function dayIn(section, dd) {
  if (!isObj(section)) return undefined;
  for (const k of Object.keys(section)) if (pad(k) === dd) return section[k];
  return undefined;
}

/** The current value of one changed cell. */
function cellValue(month, c, dd) {
  const day = dayIn(month && month[c.s], dd);
  const row = isObj(day) ? day[c.i] : undefined;
  if (c.s === 'received') return Number(row) || 0;
  return (isObj(row) && Number(row[c.g])) || 0;
}

/** Writes the requested cells into a month object, the way the app's own setDayCons / setDayRecv do. */
function applyChanges(month, req) {
  const dd = req.day.slice(8);
  for (const c of req.changes) {
    if (!isObj(month[c.s])) month[c.s] = {};
    const sec = month[c.s];
    const key = dayKeyIn(sec, dd);
    if (c.s === 'received') {
      if (c.to) { if (!isObj(sec[key])) sec[key] = {}; sec[key][c.i] = c.to; }
      else if (isObj(sec[key])) delete sec[key][c.i];
    } else if (c.to) {
      if (!isObj(sec[key])) sec[key] = {};
      if (!isObj(sec[key][c.i])) sec[key][c.i] = {};
      sec[key][c.i][c.g] = c.to;
    } else if (isObj(sec[key]) && isObj(sec[key][c.i])) delete sec[key][c.i][c.g];
  }
  return month;
}

/** Everything recorded for one day, whatever its key looks like ("5" and "05" are the same day). */
function amountsOf(section, dd) {
  if (!isObj(section)) return [];
  return Object.keys(section).sort().filter(k => pad(k) === dd).map(k => canon(section[k])).filter(v => !same(v, {}) && v !== undefined);
}

/**
 * What a change under `months` touches.
 * @returns {{days: string[], other: boolean, unknown: boolean}} days: whose amounts change;
 *   other: something else changes too (opening stock, man-days, ...); unknown: treat it as every day
 */
function touched(doc, op) {
  const p = op.p;
  if (p.length >= 4) return SECTIONS.includes(p[2]) ? { days: [`${p[1]}-${pad(p[3])}`], other: false, unknown: false } : { days: [], other: true, unknown: false };
  if (p.length === 3 && !SECTIONS.includes(p[2])) return { days: [], other: true, unknown: false };
  if (op.o !== 's' && op.o !== 'd') return { days: [], other: true, unknown: true };
  // a whole section, month or all months are replaced or deleted: compare before and after
  let old = doc && doc.months;
  for (const seg of p.slice(1)) old = isObj(old) ? old[seg] : undefined;
  const asMonths = v => (p.length === 1 ? (isObj(v) ? v : {}) : { [p[1]]: p.length === 2 ? v : { [p[2]]: v } });
  const before = asMonths(old), after = asMonths(op.o === 's' ? op.v : undefined);
  const days = new Set();
  let other = op.o === 'd' || !isObj(op.v);
  for (const mk of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = isObj(before[mk]) ? before[mk] : {}, b = isObj(after[mk]) ? after[mk] : {};
    for (const sec of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!SECTIONS.includes(sec)) { if (!same(a[sec], b[sec])) other = true; continue; }
      const keys = v => (isObj(v) ? Object.keys(v).map(pad) : []);
      for (const dd of new Set([...keys(a[sec]), ...keys(b[sec])])) {
        if (JSON.stringify(amountsOf(a[sec], dd)) !== JSON.stringify(amountsOf(b[sec], dd))) days.add(`${mk}-${dd}`);
      }
    }
  }
  return { days: [...days], other, unknown: false };
}

/** Store Keeper: the amounts of a day that was sent or confirmed are locked. */
function amountsProblem(op, doc) {
  const t = touched(doc, op);
  const days = t.unknown ? [...Object.keys(locks(doc)), ...Object.keys(reviews(doc))] : t.days;
  const confirmed = days.find(d => dayState(doc, d) === 'confirmed');
  if (confirmed) return `Day ${dayLabel(confirmed)} is confirmed. To change it, use "Request a change" so an Admin can approve it.`;
  const sent = days.find(d => dayState(doc, d) === 'submitted');
  if (sent) return `Day ${dayLabel(sent)} is waiting for the Executive Chef, so its amounts are locked. Ask the Chef to return it.`;
  return null;
}

/** Chef: only the amounts of days that are waiting for approval. */
function chefAmountsProblem(op, doc) {
  const t = touched(doc, op);
  const wrong = t.days.find(d => dayState(doc, d) !== 'submitted');
  if (wrong) {
    return dayState(doc, wrong) === 'confirmed'
      ? `Day ${dayLabel(wrong)} is confirmed. To change it, use "Request a change" so an Admin can approve it.`
      : `Day ${dayLabel(wrong)} is not waiting for your approval, so you cannot change it.`;
  }
  const monthExists = isObj(doc && doc.months) && isObj(doc.months[op.p[1]]);
  const completeMonth = op.p.length !== 2 || (isObj(op.v) && MONTH_SECTIONS.every(s => isObj(op.v[s])));
  if (t.other || t.unknown || !completeMonth || (!t.days.length && !monthExists)) return CHEF_ONLY;
  return null;
}
const CHEF_ONLY = 'The Executive Chef can only change the amounts of a day that is waiting for approval. Ask an Admin.';
function dayLabel(key) {
  const [y, m, d] = key.split('-');
  return `${Number(d)}/${Number(m)}/${y}`;
}

const already = key => `Day ${dayLabel(key)} was already sent, returned or confirmed. The page will reload.`;

/** What a browser may ask for in dayReviews: a new status, and the reason with it. */
function isReviewAction(op) {
  const p = op.p;
  if (p[0] !== 'dayReviews' || op.o !== 's') return false;
  if (p.length === 2) return isObj(op.v) && Object.keys(op.v).length === 1 && hasOwn(op.v, 'status');
  return p.length === 3 && (p[2] === 'status' || p[2] === 'note');
}
/** An Admin's "Restore" or "Reset" inside the app replaces the records themselves: nothing is added to them. */
function isRestore(ops) { return ops.some(op => op.p[0] === 'dayReviews' && !isReviewAction(op)); }

function noteFor(ops, key) {
  const op = ops.find(o => o.o === 's' && o.p[0] === 'dayReviews' && o.p.length === 3 && o.p[1] === key && o.p[2] === 'note');
  return op && typeof op.v === 'string' ? op.v.trim().slice(0, MAX_NOTE) : '';
}
function statusAsked(op) {
  if (!isReviewAction(op) || op.p[2] === 'note') return null;
  return op.p.length === 2 ? op.v.status : op.v;
}

/** Sending a day to the Chef, and returning it. (Confirming is lockRule.) */
function reviewRule(role, op, ctx, deny) {
  const ops = ctx.ops || [op];
  if (role === 'admin' && isRestore(ops)) return null;
  if (!isReviewAction(op)) return deny('change the approval records');
  const key = op.p[1], { doc } = ctx;
  if (!isRealDay(key)) return 'This day is not valid.';
  if (op.p[2] === 'note') {
    return ops.some(o => o.p[1] === key && statusAsked(o) === 'returned') ? null : deny('change the approval records');
  }
  const to = statusAsked(op), from = dayState(doc, key);
  if ((op.p.length === 2) === !!reviewOf(doc, key)) return already(key);
  if (to === 'submitted') {
    if (role === 'chef') return 'The Store Keeper sends a day for approval.';
    return from === 'open' || from === 'returned' ? null : already(key);
  }
  if (to === 'returned') {
    if (role === 'operator') return deny('return a day');
    if (from !== 'submitted' || ops.some(o => o.p[0] === 'dayLocks' && o.p[1] === key)) return already(key);
    return noteFor(ops, key) ? null : 'Write the reason for returning the day.';
  }
  return deny('set this status');
}

/** The Chef confirms a day that is waiting; only an Admin confirms any other day, or unlocks one. */
function lockRule(role, op, ctx) {
  const p = op.p, { doc } = ctx;
  if (role === 'operator') return 'Only the Executive Chef or an Admin can confirm or unlock a day. Use "Send to Chef" when the entry is finished.';
  const confirming = op.o === 's' && p.length === 2;
  const review = confirming ? reviewOf(doc, p[1]) : null;
  const round = confirming && isObj(op.v) ? op.v.round : undefined;
  if (role === 'admin') {
    if (confirming && dayState(doc, p[1]) === 'submitted' && typeof round === 'number' && round !== review.round) return sentAgain(p[1]);
    return null;
  }
  if (!confirming) return 'Only an Admin can unlock or change a confirmed day.';
  if (!isRealDay(p[1])) return 'This day is not valid.';
  if (dayState(doc, p[1]) !== 'submitted') return `Day ${dayLabel(p[1])} is not waiting for your approval. The page will reload.`;
  if (round !== review.round) return sentAgain(p[1]); // never confirm amounts the Chef has not seen
  const sent = (Array.isArray(review.log) ? review.log : []).filter(x => isObj(x) && x.what === 'sent').pop();
  if (!ctx.user || (sent && sent.byUser === ctx.user.username)) return 'You sent this day yourself, so an Admin or another Chef must confirm it.';
  return null;
}
const sentAgain = key => `Day ${dayLabel(key)} was returned and sent again after you opened it. The page will reload: please check the new amounts.`;
/** Checks a change request a Store Keeper or Chef sends; the error message is shown to them. */
function requestProblem(v, doc) {
  if (!isObj(v) || typeof v.id !== 'string' || !ID.test(v.id)) return 'This change request is not valid.';
  if (typeof v.day !== 'string' || !DAY_KEY.test(v.day)) return 'This change request has no valid day.';
  if (!hasOwn(locks(doc), v.day)) return `Day ${dayLabel(v.day)} is not confirmed: change it directly. Please reload the page.`;
  if (!Array.isArray(v.changes) || !v.changes.length) return 'This change request has no changes.';
  if (v.changes.length > MAX_CHANGES) return 'This change request has too many changes.';
  for (const c of v.changes) {
    if (!isObj(c) || !SECTIONS.includes(c.s) || typeof c.i !== 'string' || !KEY.test(c.i)) return 'This change request contains an invalid line.';
    if (c.s === 'cons' && (typeof c.g !== 'string' || !KEY.test(c.g))) return 'This change request contains an invalid line.';
    if (typeof c.to !== 'number' || !Number.isFinite(c.to) || c.to < 0 || c.to > MAX_QTY) return 'This change request contains an invalid quantity.';
  }
  return null;
}

/** What a Store Keeper or Chef may do with change requests: send new ones, withdraw / mark as read their own. */
function requestRule(op, ctx, deny) {
  const p = op.p;
  if (p.length === 1) return op.o === 'ai' ? requestProblem(op.v, ctx.doc) : deny('replace or delete change requests');
  const req = findRequest(ctx.doc, p[1]);
  if (!req) return deny('change this change request');
  if (!ctx.user || req.byUser !== ctx.user.username) return deny("change another person's change request");
  if (p.length !== 3 || op.o !== 's') return deny('change change requests');
  if (p[2] === 'seen' && op.v === true) return null;
  if (req.status === 'pending' && ((p[2] === 'status' && op.v === 'withdrawn') || p[2] === 'decidedAt')) return null;
  return deny('approve or reject change requests');
}

/**
 * Who may make this change (the rules are at the top of this file).
 * @param {{doc?: object, user?: object, ops?: object[]}} [ctx]
 */
function checkPermission(role, op, ctx = {}) {
  const p = op.p;
  const deny = what => `The ${ROLES[role]} cannot ${what}. Ask an Admin.`;
  if (role === 'admin') {
    // a request can be decided once, and only while it is waiting
    if (p[0] === 'dayRequests' && p.length === 3 && p[2] === 'status' && DECIDED.has(op.v)) {
      const req = findRequest(ctx.doc, p[1]);
      if (!req || req.status !== 'pending') return 'This change request was already withdrawn or decided. The page will reload.';
    }
    if (p[0] === 'dayReviews') return reviewRule(role, op, ctx, deny);
    if (p[0] === 'dayLocks') return lockRule(role, op, ctx);
    return null;
  }
  if (role !== 'operator' && role !== 'chef') return 'Your account can only view this app.';
  switch (p[0]) {
    case 'dayReviews': return reviewRule(role, op, ctx, deny);
    case 'dayLocks': return lockRule(role, op, ctx);
    case 'dayRequests': return requestRule(op, ctx, deny);
    case 'months': return role === 'chef' ? chefAmountsProblem(op, ctx.doc) : amountsProblem(op, ctx.doc);
    case 'budget': return deny('change the budget');
    case 'cleanSplit': return deny('sort the cleaning items');
    default: return role === 'chef' ? CHEF_ONLY : null;
  }
}

/** Everyone receives the approval sections, even before they are first used. */
function filterDoc(doc) {
  if (!doc || (isObj(doc.dayLocks) && isObj(doc.dayReviews) && Array.isArray(doc.dayRequests))) return doc;
  return Object.assign({}, doc, {
    dayLocks: isObj(doc.dayLocks) ? doc.dayLocks : {},
    dayReviews: isObj(doc.dayReviews) ? doc.dayReviews : {},
    dayRequests: Array.isArray(doc.dayRequests) ? doc.dayRequests : [],
  });
}
/** A browser's own time is kept when it is plausible, so its copy stays the same as the server's. */
function stampTime(at, now) {
  const t = typeof at === 'string' ? Date.parse(at) : NaN;
  return Number.isFinite(t) && Math.abs(t - now) <= CLOCK_SKEW_MS ? at : new Date(now).toISOString();
}

/**
 * Writes the real account and time onto confirmations, requests and decisions, records the
 * current figures in each request ("from"), and makes sure an approved request is applied.
 * Also adds the approval history (reviewRecords).
 * @returns {{ops: object[], changed: boolean, added: object[]}}
 *   changed: the browser's copy now differs (it reloads); added: what the browser must apply too
 */
function prepareOps(role, user, ops, doc) {
  const who = (user && (user.name || user.username)) || 'unknown';
  const username = user && user.username;
  const now = Date.now();
  let changed = false;
  const out = [];
  const after = [];
  const swap = (op, v) => { if (!same(v, op.v)) changed = true; out.push(Object.assign({}, op, { v })); };
  const lockStamp = v => Object.assign({ by: who, byUser: username, at: stampTime(isObj(v) && v.at, now) },
    isObj(v) && Number.isInteger(v.round) && v.round > 0 ? { round: v.round } : {});

  // data saved before this feature does not have these sections yet: create them first
  if (!isObj(doc && doc.dayReviews) && ops.some(op => op.p[0] === 'dayReviews' && op.p.length > 1)) out.push({ o: 's', p: ['dayReviews'], v: {} });
  if (!isObj(doc && doc.dayLocks) && ops.some(op => op.p[0] === 'dayLocks' && op.p.length > 1)) out.push({ o: 's', p: ['dayLocks'], v: {} });
  if (!Array.isArray(doc && doc.dayRequests) && ops.some(op => op.p[0] === 'dayRequests' && op.o === 'ai')) out.push({ o: 's', p: ['dayRequests'], v: [] });

  for (const op of ops) {
    const p = op.p;
    if (p[0] === 'dayLocks' && op.o === 's' && p.length === 2) { swap(op, lockStamp(op.v)); continue; }
    if (p[0] === 'dayLocks' && op.o === 's' && p.length === 1 && isObj(op.v)) {
      const v = {};
      for (const k of Object.keys(op.v)) v[k] = hasOwn(locks(doc), k) ? locks(doc)[k] : lockStamp(op.v[k]);
      swap(op, v);
      continue;
    }
    if (p[0] === 'dayRequests' && op.o === 'ai' && p.length === 1 && isObj(op.v) && role !== 'admin') { // checked by requestProblem
      const month = doc && isObj(doc.months) ? doc.months[op.v.day.slice(0, 7)] : undefined;
      const dd = op.v.day.slice(8);
      const v = {
        id: op.v.id, day: op.v.day, by: who, byUser: username, at: stampTime(op.v.at, now),
        reason: typeof op.v.reason === 'string' ? op.v.reason.slice(0, 1000) : '',
        status: 'pending', seen: true,
        changes: op.v.changes.map(c => Object.assign({ s: c.s, i: c.i }, c.s === 'cons' ? { g: c.g } : {},
          { from: cellValue(month, c, dd), to: c.to })),
      };
      swap(op, v);
      continue;
    }
    out.push(op);
    if (role === 'admin' && p[0] === 'dayRequests' && p.length === 3 && op.o === 's' && p[2] === 'status' && DECIDED.has(op.v)) {
      const sent = ops.find(o => o.o === 's' && o.p.length === 3 && o.p[0] === 'dayRequests' && o.p[2] === 'decidedBy' && same(o.p[1], p[1]));
      if (!sent || sent.v !== who) changed = true;
      after.push({ o: 's', p: [p[0], p[1], 'decidedBy'], v: who });
      const req = findRequest(doc, p[1]);
      if (op.v === 'approved' && req) after.push(...approvalOps(req, doc, ops));
    }
  }
  const applyOps = after.filter(o => o.p[0] === 'months');
  if (applyOps.length) changed = true;
  const added = isRestore(ops) ? [] : reviewRecords({ by: who, byUser: username, at: new Date(now).toISOString() }, ops, doc);
  return { ops: out.concat(after, added), changed, added };
}

/** Every amount recorded for a day: Map('["cons","item","group"]' -> number). */
function cellsOf(month, dd) {
  const out = new Map();
  for (const s of SECTIONS) {
    const day = dayIn(month && month[s], dd);
    for (const [i, row] of Object.entries(isObj(day) ? day : {})) {
      if (s === 'received') out.set(JSON.stringify([s, i]), Number(row) || 0);
      else for (const [g, n] of Object.entries(isObj(row) ? row : {})) out.set(JSON.stringify([s, i, g]), Number(n) || 0);
    }
  }
  return out;
}

/** The amounts this save changes in days that are waiting for approval: [{key, s, i, g?, from, to}] */
function waitingEdits(ops, doc) {
  const waiting = Object.keys(reviews(doc)).filter(k => dayState(doc, k) === 'submitted');
  const monthOps = ops.filter(op => op.p[0] === 'months');
  if (!waiting.length || !monthOps.length || !isObj(doc.months)) return [];
  const out = [];
  for (const mk of new Set(waiting.map(k => k.slice(0, 7)))) {
    const mine = monthOps.filter(op => op.p.length === 1 || op.p[1] === mk);
    if (!mine.length) continue;
    const scratch = { months: isObj(doc.months[mk]) ? { [mk]: P.clone(doc.months[mk]) } : {} };
    P.apply(scratch, mine);
    for (const key of waiting.filter(k => k.startsWith(mk))) {
      const before = cellsOf(doc.months[mk], key.slice(8)), after = cellsOf(isObj(scratch.months) && scratch.months[mk], key.slice(8));
      for (const cell of new Set([...before.keys(), ...after.keys()])) {
        const from = before.get(cell) || 0, to = after.get(cell) || 0;
        if (from === to) continue;
        const [s, i, g] = JSON.parse(cell);
        out.push(Object.assign({ key, s, i }, s === 'cons' ? { g } : {}, { from, to }));
      }
    }
  }
  return out;
}

/** The approval history this save adds: changed amounts, and days sent, returned, confirmed or unlocked. */
function reviewRecords(stamp, ops, doc) {
  const out = [];
  const lastId = {}; // '<day> <list>' -> id of the newest record, so new ones go to the end
  const add = (key, list, record) => {
    const review = reviewOf(doc, key);
    const existing = review && Array.isArray(review[list]) ? review[list] : null;
    const v = Object.assign({ id: crypto.randomBytes(8).toString('hex') }, record, stamp);
    const place = `${key} ${list}`;
    if (!hasOwn(lastId, place)) {
      if (!existing) out.push({ o: 's', p: ['dayReviews', key, list], v: [] });
      lastId[place] = existing && existing.length ? existing[existing.length - 1].id : null;
    }
    out.push({ o: 'ai', p: ['dayReviews', key, list], v, at: 1e6, after: lastId[place] });
    lastId[place] = v.id;
  };
  const set = (key, field, v) => out.push({ o: 's', p: ['dayReviews', key, field], v });
  const dropNote = (key, review) => { if (review && 'note' in review) out.push({ o: 'd', p: ['dayReviews', key, 'note'] }); };

  for (const e of waitingEdits(ops, doc)) {
    const { key, ...change } = e;
    add(key, 'edits', Object.assign({ round: reviewOf(doc, key).round }, change));
  }
  for (const op of ops) {
    const key = op.p[1];
    const review = typeof key === 'string' ? reviewOf(doc, key) : null;
    const round = (review && review.round) || 0;
    const asked = statusAsked(op);
    if (asked === 'submitted') {
      set(key, 'round', round + 1);
      dropNote(key, review);
      add(key, 'log', { what: 'sent', round: round + 1 });
      if (!review) set(key, 'edits', []);
    } else if (asked === 'returned') {
      add(key, 'log', { what: 'returned', round, note: noteFor(ops, key) });
    } else if (op.p[0] === 'dayLocks' && op.p.length === 2 && op.o === 's' && review && dayState(doc, key) !== 'confirmed') {
      set(key, 'status', 'confirmed');
      dropNote(key, review);
      add(key, 'log', { what: 'confirmed', round });
    } else if (op.p[0] === 'dayLocks' && op.p.length === 2 && op.o === 'd' && dayState(doc, key) === 'confirmed') {
      // an unlocked day goes back to the Store Keeper, who sends it again
      if (!isObj(doc.dayReviews) && !out.some(o => o.p.length === 1)) out.push({ o: 's', p: ['dayReviews'], v: {} });
      if (!review) out.push({ o: 's', p: ['dayReviews', key], v: { status: 'returned', round: 0 } });
      else set(key, 'status', 'returned');
      set(key, 'note', UNLOCKED);
      add(key, 'log', { what: 'unlocked', round });
    }
  }
  return out;
}
const UNLOCKED = 'An Admin unlocked this day.';

/**
 * The approved figures must end up in the month, whatever the Admin's browser sent with the
 * decision. Returns only what is still missing (usually nothing: the browser applies them too).
 */
function approvalOps(req, doc, sentOps) {
  const mk = req.day.slice(0, 7);
  const scratch = { months: {} };
  if (doc && isObj(doc.months) && isObj(doc.months[mk])) scratch.months[mk] = P.clone(doc.months[mk]);
  P.apply(scratch, sentOps.filter(o => o.p[0] === 'months' && (o.p.length === 1 || o.p[1] === mk)));
  const month = isObj(scratch.months) ? scratch.months[mk] : undefined;
  if (!isObj(month)) return [{ o: 's', p: ['months', mk], v: applyChanges({ opening: {}, received: {}, cons: {}, manday: {} }, req) }];
  const wanted = applyChanges(P.clone(month), req);
  return P.diff(month, wanted).map(o => Object.assign({}, o, { p: ['months', mk].concat(o.p) }));
}

/** Accepts the desktop program's app_data.json or a backup made with "Export JSON" (same format). */
function importDocument(file) {
  if (!file || typeof file !== 'object' || !Array.isArray(file.items) || !Array.isArray(file.groups)) {
    throw new UserError('This is not a Daily Costing data or backup file (it has no items / groups).');
  }
  const bad = Object.keys(file).find(k => !ROOT_KEY.test(k));
  if (bad) throw new UserError(`This file contains an unexpected section: ${bad.slice(0, 40)}`);
  return file;
}

module.exports = defineApp({
  id: 'costing',
  perCamp: true, // a separate set of data per camp (see domain/camps.js)
  name: 'Daily Costing & Stock',
  description: 'Kitchen stock, daily consumption, monthly prices, man-days, budget per cost centre and alerts.',
  icon: 'ti-tools-kitchen-2',
  color: '#d97706',
  path: '/costing/',
  roles: ROLES,
  textMode: 'markup',
  isRootKey: k => ROOT_KEY.test(k),
  checkPermission,
  prepareOps,
  filterDoc,
  importDocument,
  applyChanges,
  dayState,
});
