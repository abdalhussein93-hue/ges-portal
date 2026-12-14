'use strict';
/**
 * The portal admin's summary on the home page: the main numbers of every app, per camp, plus what
 * is happening on the portal (who is online, failed sign-ins, blocked changes, latest activity).
 *
 * Read only: everything comes from the data already in memory, the dining scans table and the
 * activity log. Numbers are the same the apps show; nothing is estimated.
 */
const Camps = require('../domain/camps');
const Scope = require('../domain/camp-scope');
const Dining = require('../domain/dining');
const Leave = require('../domain/leave');
const Entries = require('../domain/camp-entries');
const Petty = require('../domain/petty-cash');
const { menuNumbers } = require('./menu');
const { menuCostNumbers } = require('./menu-cost');
const { MOVEMENTS } = require('../domain/manpower-people');
const { dayState } = require('../domain/apps/costing');

const ATTENTION = { 'login-failed': 'failedLogins', 'login-disabled': 'failedLogins', 'change-denied': 'blockedChanges', 'change-conflict': 'conflicts' };
const RECENT = 12;
const TREND_DAYS = 7;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Camp Management numbers for one camp (by name). */
function campNumbers(doc, name, day) {
  if (!doc) return null;
  const out = { blocks: 0, beds: 0, occupied: 0, reserved: 0, vacant: 0, checkIns: 0, checkOuts: 0, transfers: 0, pendingApprovals: 0 };
  const meta = isObj(doc.BLOCKS_META) ? doc.BLOCKS_META : {};
  const data = isObj(doc.campData) ? doc.campData : {};
  for (const bk of Object.keys(meta)) {
    if (Scope.blockCamp(doc, bk) !== name) continue;
    out.blocks++;
    const rooms = isObj(data[bk]) && isObj(data[bk].rooms) ? data[bk].rooms : {};
    for (const room of Object.values(rooms)) {
      for (const bed of (room && Array.isArray(room.beds) ? room.beds : [])) {
        const st = (bed && bed.status) || 'vacant';
        out.beds++;
        if (st === 'occupied') out.occupied++;
        else if (st === 'reserved') out.reserved++;
        else if (st === 'vacant') out.vacant++;
      }
    }
  }
  for (const e of Array.isArray(doc.historyLog) ? doc.historyLog : []) {
    if (!e || e.date !== day || Scope.recordCamp(doc, e) !== name) continue;
    if (e.action === 'Check In') out.checkIns++;
    else if (e.action === 'Check Out') out.checkOuts++;
    else if (e.action === 'Transfer') out.transfers++;
  }
  for (const r of Array.isArray(doc.approvals) ? doc.approvals : []) {
    if (r && r.status === 'pending' && Scope.requestCamps(doc, r).includes(name)) out.pendingApprovals++;
  }
  out.occupancy = out.beds ? Math.round(out.occupied / out.beds * 100) : 0;
  return out;
}

/** Each block of one camp (by name) with its beds: [{id, name, beds, occupied, reserved, vacant}], in name order. */
function blockNumbers(doc, name) {
  const meta = doc && isObj(doc.BLOCKS_META) ? doc.BLOCKS_META : {};
  const data = doc && isObj(doc.campData) ? doc.campData : {};
  const out = [];
  for (const bk of Object.keys(meta)) {
    if (Scope.blockCamp(doc, bk) !== name) continue;
    const b = { id: bk, name: String((meta[bk] && meta[bk].name) || bk), beds: 0, occupied: 0, reserved: 0, vacant: 0 };
    const rooms = isObj(data[bk]) && isObj(data[bk].rooms) ? data[bk].rooms : {};
    for (const room of Object.values(rooms)) {
      for (const bed of (room && Array.isArray(room.beds) ? room.beds : [])) {
        const st = (bed && bed.status) || 'vacant';
        b.beds++;
        if (st === 'occupied' || st === 'reserved' || st === 'vacant') b[st]++;
      }
    }
    out.push(b);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

/**
 * Check In / Check Out records of one camp on each day: [{day, checkIns, checkOuts}].
 * These are History Log records, not people: a Quick Entry for several beds is one record.
 */
function movementTrend(doc, name, days) {
  const by = new Map(days.map(day => [day, { day, checkIns: 0, checkOuts: 0 }]));
  for (const e of doc && Array.isArray(doc.historyLog) ? doc.historyLog : []) {
    const d = e && by.get(e.date);
    if (!d || (e.action !== 'Check In' && e.action !== 'Check Out') || Scope.recordCamp(doc, e) !== name) continue;
    if (e.action === 'Check In') d.checkIns++; else d.checkOuts++;
  }
  return [...by.values()];
}

/** Dining numbers from countsBetween rows: today's totals by hall and meal, and the allowed meals of each day. */
function diningNumbers(rows, days, mealIds = Dining.MEALS) {
  const today = days[days.length - 1];
  const out = { total: 0, denied: 0, byHall: {}, byMeal: Object.fromEntries(mealIds.map(m => [m, 0])) };
  const trend = new Map(days.map(day => [day, 0]));
  for (const r of rows) {
    if (r.status === 'allowed') {
      if (trend.has(r.day)) trend.set(r.day, trend.get(r.day) + r.n);
      if (r.day !== today) continue;
      out.total += r.n;
      out.byHall[r.hall] = (out.byHall[r.hall] || 0) + r.n;
      out.byMeal[r.meal] = (out.byMeal[r.meal] || 0) + r.n;
    } else if (r.day === today) out.denied += r.n;
  }
  out.trend = [...trend].map(([day, meals]) => ({ day, meals }));
  return out;
}

/**
 * The check in/out entry of one camp: how many records are not confirmed yet, since when, and the
 * last confirmation (see domain/camp-entries.js).
 */
function entryNumbers(doc, name) {
  if (!doc) return null;
  const records = (Array.isArray(doc.historyLog) ? doc.historyLog : []).filter(e => isObj(e) && Scope.recordCamp(doc, e) === name);
  const u = Entries.unconfirmed(records, Entries.checks(doc.campData, name));
  return {
    unconfirmed: u.list.length,
    oldest: u.list.length ? Entries.entryTime(u.list[u.list.length - 1]) : null,
    lastAt: u.last ? u.last.at : null, lastBy: u.last ? u.last.by || '' : null,
  };
}

/**
 * Manpower, counted exactly like the app's own "Main List" (updateStats / countsInMain):
 * departments switched off in its settings are not counted; people leaving count until their
 * notice ends (inMainList); people on leave today are left out unless the setting says otherwise.
 * toConfirm: their vacation should have started, but no Admin confirmed that they left (still counted).
 * `today` is the app's day (UTC date, as the app uses).
 */
function manpowerNumbers(doc, today) {
  const keys = doc && isObj(doc.keys) ? doc.keys : null;
  const staff = keys && keys.gesStaffV4 && Array.isArray(keys.gesStaffV4.j) ? keys.gesStaffV4.j : null;
  if (!staff) return null;
  const settings = keys.gesSettings && isObj(keys.gesSettings.j) ? keys.gesSettings.j : {};
  const deptOn = keys.gesDeptCount && isObj(keys.gesDeptCount.j) ? keys.gesDeptCount.j : {};
  const out = { total: staff.length, mainList: 0, onLeave: 0, leaving: 0, toConfirm: 0 };
  for (const s of staff) {
    if (!isObj(s) || deptOn[s.dept] === false) continue;
    const moving = !!(s.movementType && MOVEMENTS.has(s.movementType));
    if (moving) out.leaving++;
    if (moving && s.inMainList === false) continue;
    const onLeave = Leave.isAway(s, today);
    if (Leave.state(s, today) === 'waiting') out.toConfirm++;
    if (onLeave) out.onLeave++;
    if (!onLeave || settings.countVac === true) out.mainList++;
  }
  return out;
}

/**
 * Camp Management blocks whose camp is not one of the camps in use (deleted or unknown):
 * nobody can see them in the app. [{name, blocks, beds, occupied}]
 */
function hiddenBlocks(doc, activeNames) {
  if (!doc || !isObj(doc.BLOCKS_META)) return [];
  const active = new Set(activeNames);
  const by = new Map();
  for (const bk of Object.keys(doc.BLOCKS_META)) {
    const name = Scope.blockCamp(doc, bk);
    if (active.has(name)) continue;
    const g = by.get(name) || { name, blocks: 0, beds: 0, occupied: 0 };
    g.blocks++;
    const rooms = isObj(doc.campData) && isObj(doc.campData[bk]) && isObj(doc.campData[bk].rooms) ? Object.values(doc.campData[bk].rooms) : [];
    for (const r of rooms) for (const b of (r && Array.isArray(r.beds) ? r.beds : [])) { g.beds++; if (b && b.status === 'occupied') g.occupied++; }
    by.set(name, g);
  }
  return [...by.values()];
}

/** Items with figures entered on a day (consumption or received). */
function itemsEntered(doc, day) {
  const month = day.slice(0, 7), d = String(Number(day.slice(8)));
  const m = isObj(doc.months) ? doc.months[month] : null;
  const dayData = (section) => {
    const s = m && isObj(m[section]) ? m[section] : {};
    const k = Object.keys(s).find(x => String(Number(x)) === d);
    return k ? s[k] : null;
  };
  const filled = v => v !== null && v !== undefined && v !== '' && Number(v) !== 0;
  const cons = dayData('cons');
  const items = new Set();
  if (isObj(cons)) for (const [item, groups] of Object.entries(cons)) if (isObj(groups) && Object.values(groups).some(filled)) items.add(item);
  const recv = dayData('received');
  if (isObj(recv)) for (const [item, q] of Object.entries(recv)) if (filled(q)) items.add(item);
  return items.size;
}

function previousDay(day) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** The last `count` days, oldest first, ending with `day`. */
function lastDays(day, count) {
  const out = [day];
  while (out.length < count) out.unshift(previousDay(out[0]));
  return out;
}

/** A day's Daily Costing entry: confirmed, waiting (for the Chef), returned, in progress (has figures) or not started. */
function costingStatus(doc, day) {
  const state = dayState(doc, day);
  if (state === 'submitted') return 'waiting';
  if (state !== 'open') return state;
  return itemsEntered(doc, day) ? 'in progress' : 'not started';
}

/** Daily Costing: today's and yesterday's entry, change requests waiting, last confirmed day. */
function costingNumbers(doc, day) {
  if (!doc) return null;
  const locks = isObj(doc.dayLocks) ? doc.dayLocks : {};
  const lockedDays = Object.keys(locks).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  const today = locks[day];
  const waiting = Object.keys(isObj(doc.dayReviews) ? doc.dayReviews : {}).filter(k => dayState(doc, k) === 'submitted');
  return {
    today: costingStatus(doc, day),
    yesterday: costingStatus(doc, previousDay(day)),
    confirmedBy: today ? today.by || today.byUser || '' : '',
    itemsToday: itemsEntered(doc, day),
    pendingRequests: (Array.isArray(doc.dayRequests) ? doc.dayRequests : []).filter(r => r && r.status === 'pending').length,
    waitingChef: waiting.length,
    lateChef: waiting.filter(k => k < day).length, // from yesterday or earlier
    lastConfirmed: lockedDays.length ? lockedDays[lockedDays.length - 1] : null,
  };
}

/** Duty Board: departments and staff. */
function dutyNumbers(doc) {
  if (!doc || !Array.isArray(doc.depts)) return null;
  return { depts: doc.depts.length, staff: doc.depts.reduce((n, x) => n + (x && Array.isArray(x.staff) ? x.staff.length : 0), 0) };
}

class SummaryService {
  /** @param {{documents, camps, scans, parcel, users, audit, live, now?}} deps */
  constructor({ documents, camps, scans, parcel, users, audit, live, now = () => new Date() }) {
    Object.assign(this, { documents, camps, scans, parcel, users, audit, live, now });
  }

  doc(appId, campId) {
    const key = Camps.docKey(appId, campId);
    return this.documents.has(key) ? this.documents.get(key).doc : null;
  }

  async build() {
    const at = this.now();
    const { day, hour, minute } = Dining.localParts(at);
    const days = lastDays(day, TREND_DAYS);
    const campDoc = this.doc('camp', null);
    const camps = [];
    for (const c of this.camps.list()) {
      const diningDoc = this.doc('dining', c.id);
      const costingDoc = this.doc('costing', c.id);
      const ds = Dining.settingsOf(diningDoc);
      const meal = Dining.mealAt(hour * 60 + minute, ds);
      // names as the Admin set them in Dining Halls settings (the ids never change)
      const diningNames = { mealName: Dining.mealName(meal, ds), meals: ds.meals.map(m => ({ id: m.id, name: m.name })), halls: ds.halls.map(h => ({ id: h.id, label: h.label })) };
      camps.push({
        id: c.id, name: c.name,
        camp: campDoc && Object.assign(campNumbers(campDoc, c.name, day), {
          blockList: blockNumbers(campDoc, c.name), trend: movementTrend(campDoc, c.name, days), entries: entryNumbers(campDoc, c.name),
        }),
        dining: diningDoc && Object.assign({ meal }, diningNames, diningNumbers(await this.scans.countsBetween(c.id, days[0], day), days, ds.meals.map(m => m.id))),
        costing: costingDoc && Object.assign(costingNumbers(costingDoc, day), { trend: days.map(d => ({ day: d, status: costingStatus(costingDoc, d) })) }),
        manpower: manpowerNumbers(this.doc('manpower', c.id), at.toISOString().slice(0, 10)),
        duty: dutyNumbers(this.doc('duty', c.id)),
        petty: Petty.numbers(this.doc('petty', c.id)),
        menu: c.id === Camps.PRIMARY ? menuNumbers(this.doc('menu', null), day) : null,
        menucost: c.id === Camps.PRIMARY ? menuCostNumbers(this.doc('menucost', null), this.doc('menu', null), this.doc('costing', c.id), day) : null,
        parcel: await this.parcel.numbers(c.id),
      });
    }
    const users = await this.users.list();
    const online = this.live.onlineUsernames();
    const since = new Date(at.getTime() - 24 * 3600 * 1000);
    const counts = { failedLogins: 0, blockedChanges: 0, conflicts: 0, signIns: 0 };
    const recent = await this.audit.recent(500);
    for (const a of recent) {
      if (new Date(a.at) < since) continue;
      if (ATTENTION[a.action]) counts[ATTENTION[a.action]]++;
      if (a.action === 'login') counts.signIns++;
    }
    const deleted = new Map(this.camps.deleted().map(c => [c.name, c.id]));
    const hidden = hiddenBlocks(campDoc, this.camps.list().map(c => c.name))
      .map(h => Object.assign(h, { deletedCampId: deleted.get(h.name) || null }));
    return {
      at: at.toISOString(), day,
      camps,
      hiddenBlocks: hidden,
      portal: Object.assign({
        users: users.filter(u => !u.disabled).length,
        disabled: users.filter(u => u.disabled).length,
        tempPasswords: users.filter(u => u.mustChange && !u.disabled).length,
        online: users.filter(u => online.has(u.username)).map(u => u.name || u.username),
      }, counts),
      recent: recent.slice(0, RECENT).map(a => ({ at: a.at, username: a.username, appId: a.appId, action: a.action })),
    };
  }
}

module.exports = {
  SummaryService, campNumbers, blockNumbers, entryNumbers, movementTrend, diningNumbers, costingNumbers, costingStatus, lastDays,
  manpowerNumbers, dutyNumbers, hiddenBlocks,
};
