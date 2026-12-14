/*
 * Parcel Orders - the rules. Shared by the server and the page (served as /shared/parcel-core.js).
 *
 * For one meal of one day, and for each company:
 *     left = people in Camp Management - parcels ordered - people who entered a dining hall
 * "left" can never really be below zero: then somebody took a parcel and also came in, the order is
 * larger than the company, or Camp Management is not up to date. Such a company needs attention.
 *
 * The document of one camp (written by the server only, see services/parcel.js):
 *   { version, since: day of the first order,
 *     links: { <name in Dining Halls, as key()>: {name, to: <company key>, toName} },   to '' = never compared
 *     days: { 'YYYY-MM-DD': {
 *       meals: { <meal id>: { <company key>: {name, n: {category: parcels}, why, by, byUser, at} } },
 *       camp:  { <meal id>: {at, n: {company: {category: people}}, none: people without a company} },
 *       log:   [ {id, at, by, meal, name, from, to, why} ] } } }
 *   camp: the people of Camp Management, kept when the meal ends, so a report never changes later.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GVCParcel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** The company's own staff: not counted on the Food Categories page, so not counted here. */
  const OWN_COMPANY = 'GES';
  const NOT_SET = '(not set)';
  const MAX_PARCELS = 5000;
  const MIN_REASON = 3, MAX_REASON = 200;
  const MAX_DAYS_AHEAD = 31;
  const DAY_MS = 86400000;

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const own = (o, k) => (isObj(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
  const tidy = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  /** The same company however it is typed: "Alpha  co" and "ALPHA CO". */
  const key = name => tidy(name).toUpperCase();
  const sum = n => Object.values(n || {}).reduce((t, x) => t + (Number(x) || 0), 0);

  // ------------------------------------------------------------------ days
  function isDay(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const t = Date.parse(s + 'T00:00:00Z');
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
  }
  function addDays(day, n) { return new Date(Date.parse(day + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10); }
  function isMonth(s) { return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s); }
  function addMonths(month, n) {
    const d = new Date(month + '-01T00:00:00Z');
    d.setUTCMonth(d.getUTCMonth() + n);
    return d.toISOString().slice(0, 7);
  }
  function lastDayOf(month) { return addDays(addMonths(month, 1) + '-01', -1); }
  const minutesOf = hhmm => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  /** 'coming', 'now' or 'over': a meal {from, to} of `day`, when it is `minutes` after midnight of `today`. */
  function phase(meal, day, today, minutes) {
    if (day !== today) return day > today ? 'coming' : 'over';
    return minutes < minutesOf(meal.from) ? 'coming' : minutes <= minutesOf(meal.to) ? 'now' : 'over';
  }
  /** Why this person cannot change the orders of a day, or null. */
  function dayProblem(role, day, today) {
    if (role !== 'admin' && role !== 'operator') return 'Your account can only look at the orders.';
    if (!isDay(day)) return 'Choose a valid day.';
    if (day > addDays(today, MAX_DAYS_AHEAD)) return `Orders can be entered up to ${MAX_DAYS_AHEAD} days ahead.`;
    if (day < today && role !== 'admin') return 'This day is over. Only an Admin of Parcel Orders can change it.';
    return null;
  }

  // ------------------------------------------------------------------ people in Camp Management
  /**
   * The people of one camp by company and food category, counted like its Food Categories page:
   * occupied beds only, without the company's own staff.
   * @param {object} doc           Camp Management's data
   * @param {(bk) => boolean} mine  is this block in the camp?
   * @returns {{n: {company: {category: people}}, none: number, categories: string[]}}
   */
  function countPeople(doc, mine) {
    const n = {}, names = new Map(), used = new Set();
    let none = 0;
    const data = isObj(doc) && isObj(doc.campData) ? doc.campData : {};
    for (const bk of Object.keys(data)) {
      if (bk.charAt(0) === '_' || !isObj(data[bk]) || !isObj(data[bk].rooms) || !mine(bk)) continue;
      for (const room of Object.values(data[bk].rooms)) {
        for (const bed of (room && Array.isArray(room.beds) ? room.beds : [])) {
          if (!bed || bed.status !== 'occupied') continue;
          const k = key(bed.company);
          if (k === OWN_COMPANY) continue;
          if (!k) { none++; continue; }
          if (!names.has(k)) { names.set(k, tidy(bed.company)); n[names.get(k)] = {}; }
          const cat = tidy(bed.food) || NOT_SET, c = n[names.get(k)];
          c[cat] = (own(c, cat) || 0) + 1;
          used.add(cat);
        }
      }
    }
    const listed = (isObj(doc) && Array.isArray(doc.foodCategories) ? doc.foodCategories : []).map(tidy).filter(Boolean);
    const extra = [...used].filter(c => !listed.includes(c) && c !== NOT_SET).sort();
    return { n, none, categories: [...new Set(listed)].concat(extra, used.has(NOT_SET) ? [NOT_SET] : []) };
  }

  // ------------------------------------------------------------------ orders
  /** Parcels as saved: {category: whole number above 0}; or {problem}. `categories`: the ones that may be used. */
  function cleanParcels(input, categories) {
    if (!isObj(input)) return { problem: 'The order is not valid.' };
    const n = {};
    for (const [cat, v] of Object.entries(input)) {
      if (!categories.includes(cat)) return { problem: `"${tidy(cat).slice(0, 40)}" is not a food category of this camp.` };
      if (!Number.isInteger(v) || v < 0 || v > MAX_PARCELS) return { problem: `Enter a whole number from 0 to ${MAX_PARCELS}.` };
      if (v) n[cat] = v;
    }
    return { n };
  }
  /** Where an order is larger than the company: [{cat, order, camp}]; cat '' is the total. */
  function overOrder(n, camp) {
    const out = Object.keys(n).filter(c => n[c] > (own(camp, c) || 0)).map(c => ({ cat: c, order: n[c], camp: own(camp, c) || 0 }));
    if (sum(n) > sum(camp)) out.unshift({ cat: '', order: sum(n), camp: sum(camp) });
    return out;
  }
  function cleanReason(s) { return tidy(s).slice(0, MAX_REASON); }
  function reasonOk(s) { return cleanReason(s).length >= MIN_REASON; }

  // ------------------------------------------------------------------ the comparison
  /**
   * One meal of one day.
   * @param {object} x
   *   camp    {n, none} people of Camp Management, or null when they are not known for that meal
   *   orders  {company key: {name, n, why, by, at}}
   *   dining  [{company, n}] people who entered, by the company written in Dining Halls
   *   links   names of Dining Halls that are written differently in Camp Management
   * @returns {{rows, totals, campKnown, other: {noCompany, own, ignored, unlinked: [{name, n}], campNone}}}
   *   rows: [{key, name, camp, campTotal, entered, parcel, parcelTotal, dining, left, over, why, by, at}],
   *   by name; left is null when the people of Camp Management are not known
   */
  function compare({ camp, orders, dining, links }) {
    const known = !!camp, rows = new Map();
    const row = (k, name) => {
      if (!rows.has(k)) rows.set(k, { key: k, name, camp: {}, campTotal: 0, entered: false, parcel: {}, parcelTotal: 0, dining: 0, left: null, over: [], why: '', by: '', at: null });
      return rows.get(k);
    };
    for (const [name, n] of Object.entries((camp && camp.n) || {})) Object.assign(row(key(name), name), { camp: n, campTotal: sum(n) });
    for (const [k, o] of Object.entries(orders || {})) {
      Object.assign(row(k, o.name), { entered: true, parcel: o.n, parcelTotal: sum(o.n), why: o.why || '', by: o.by || '', at: o.at || null });
    }
    const other = { noCompany: 0, own: 0, ignored: 0, unlinked: [], campNone: (camp && camp.none) || 0 }, unlinked = new Map();
    for (const d of dining || []) {
      const k = key(d.company), link = own(links, k);
      if (!k) other.noCompany += d.n;
      else if (link && link.to === '') other.ignored += d.n;
      else if (link) row(link.to, link.toName).dining += d.n;
      else if (k === OWN_COMPANY) other.own += d.n;
      else if (rows.has(k)) rows.get(k).dining += d.n;
      else if (unlinked.has(k)) unlinked.get(k).n += d.n;
      else unlinked.set(k, { name: tidy(d.company), n: d.n });
    }
    // without the people of Camp Management nobody can say which names are unknown
    if (known) other.unlinked = [...unlinked.values()].sort((a, b) => b.n - a.n);
    else for (const [k, u] of unlinked) row(k, u.name).dining += u.n;
    const list = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    const totals = { camp: 0, parcel: 0, dining: 0, left: known ? 0 : null, below: 0, entered: 0 };
    for (const r of list) {
      if (known) { r.left = r.campTotal - r.parcelTotal - r.dining; r.over = overOrder(r.parcel, r.camp); totals.left += r.left; if (r.left < 0) totals.below++; }
      totals.camp += r.campTotal; totals.parcel += r.parcelTotal; totals.dining += r.dining;
      if (r.entered) totals.entered++;
    }
    return { rows: list, totals, campKnown: known, other };
  }

  /** What to look at when a company is below zero, in plain words; '' when nothing is wrong. */
  function explain(r) {
    if (r.left === null) return '';
    if (r.parcelTotal > r.campTotal) return 'The order is larger than the company.';
    if (r.left < 0 && r.dining > r.campTotal) return 'More people came in than Camp Management has.';
    if (r.left < 0) return `${-r.left} took a parcel and also came in, or Camp Management is not up to date.`;
    const cats = r.over.filter(o => o.cat);
    return cats.length ? cats.map(o => `${o.cat}: ${o.order} ordered, ${o.camp} in the camp`).join('; ') + '.' : '';
  }

  // ------------------------------------------------------------------ the month
  /**
   * Adds up the meals of a month: [{day, meal, rows}] (rows of compare()).
   * @returns {{companies: [{key, name, meals: {id: parcels}, cats: {category: parcels}, days: {day: parcels}, parcel, dining, below}],
   *            below: [{day, meal, row}], totals: {parcel, dining, below}}}  only companies with a parcel, an entry or a problem
   */
  function month(list) {
    const by = new Map(), below = [], totals = { parcel: 0, dining: 0, below: 0 };
    for (const x of list) {
      for (const r of x.rows) {
        if (!r.parcelTotal && !r.dining && !(r.left < 0)) continue;
        if (!by.has(r.key)) by.set(r.key, { key: r.key, name: r.name, meals: {}, cats: {}, days: {}, parcel: 0, dining: 0, below: 0 });
        const c = by.get(r.key);
        c.meals[x.meal] = (c.meals[x.meal] || 0) + r.parcelTotal;
        for (const [cat, n] of Object.entries(r.parcel)) c.cats[cat] = (own(c.cats, cat) || 0) + n;
        c.days[x.day] = (c.days[x.day] || 0) + r.parcelTotal;
        c.parcel += r.parcelTotal; c.dining += r.dining;
        totals.parcel += r.parcelTotal; totals.dining += r.dining;
        if (r.left !== null && r.left < 0) { c.below++; totals.below++; below.push({ day: x.day, meal: x.meal, row: r }); }
      }
    }
    return { companies: [...by.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })), below, totals };
  }

  return {
    OWN_COMPANY, NOT_SET, MAX_PARCELS, MAX_REASON, MAX_DAYS_AHEAD,
    tidy, key, sum, isDay, addDays, isMonth, addMonths, lastDayOf, phase, dayProblem,
    countPeople, cleanParcels, overOrder, cleanReason, reasonOk, compare, explain, month,
  };
});
