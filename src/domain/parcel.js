/*
 * Parcel Orders - the rules. Shared by the server and the page (served as /shared/parcel-core.js).
 *
 * For one meal of one day, for each company, and for each of its food categories:
 *     left = people in Camp Management - parcels ordered - people who entered a dining hall
 * A person enters only the hall of their card, so the hall tells the food category (see hallCategories).
 * Categories that eat in the same hall are compared together.
 * "left" can never really be below zero: then somebody took a parcel and also came in, the order is
 * larger than the company, or Camp Management is not up to date. Such a company needs attention.
 *
 * The document of one camp (written by the server only, see services/parcel.js):
 *   { version, since: day of the first order,
 *     links: { <name in Dining Halls, as key()>: {name, to: <company key>, toName} },   to '' = never compared
 *     halls: { <hall id>: [food categories] },   chosen by an Admin; a hall that is not here: by its name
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

  // ------------------------------------------------------------------ halls and food categories
  const words = s => tidy(s).toLowerCase().replace(/\d+/g, ' ').replace(/\b(dining|mess|hall|halls)\b/g, ' ').replace(/\blabou?rs?\b/g, 'worker').replace(/\bworkers\b/g, 'worker').replace(/\s+/g, ' ').trim();
  /**
   * The food categories that eat in each hall: what an Admin chose, else by the hall's name ("Worker 2": Worker).
   * A category without a hall of its name eats with the one it is called after: "Super Senior" in "Senior".
   * @param {[{id, label}]} halls   @param {string[]} categories   @param {object} saved  {hall id: [categories]}
   * @returns {{<hall id>: string[]}}
   */
  function hallCategories(halls, categories, saved) {
    const out = {}, listed = categories.map(c => ({ c, w: words(c) })).filter(x => x.w && x.c !== NOT_SET);
    for (const h of halls) {
      const names = [words(h.label), words(h.id)], hit = listed.find(x => x.w === names[0]) || listed.find(x => x.w === names[1]);
      out[h.id] = hit ? [hit.c] : [];
    }
    const taken = new Set(Object.values(out).flat());
    for (const x of listed) {
      if (taken.has(x.c)) continue;
      const host = listed.find(y => taken.has(y.c) && x.w.endsWith(' ' + y.w));
      if (host) for (const id of Object.keys(out)) if (out[id].includes(host.c)) out[id] = out[id].concat(x.c);
    }
    for (const h of halls) { const s = own(saved, h.id); if (Array.isArray(s)) out[h.id] = s.slice(); }
    return out;
  }
  /** Categories that share a hall belong together: [{cats, hall: do they have a hall?}], and the group of each category and hall. */
  function groupCategories(halls, categories) {
    let list = [];
    for (const cats of Object.values(halls)) {
      if (!cats.length) continue;
      const same = list.filter(g => g.cats.some(c => cats.includes(c)));
      list = list.filter(g => !same.includes(g)).concat({ cats: [...new Set([].concat(...same.map(g => g.cats), cats))], hall: true });
    }
    for (const c of categories) if (!list.some(g => g.cats.includes(c))) list.push({ cats: [c], hall: false });
    const place = c => { const i = categories.indexOf(c); return i < 0 ? categories.length : i; };
    for (const g of list) g.cats.sort((a, b) => place(a) - place(b));
    list.sort((a, b) => place(a.cats[0]) - place(b.cats[0]));
    return { list, ofCat: c => list.findIndex(g => g.cats.includes(c)), ofHall: id => { const cats = own(halls, id) || []; return cats.length ? list.findIndex(g => g.cats.includes(cats[0])) : -1; } };
  }

  // ------------------------------------------------------------------ the comparison
  /**
   * One meal of one day.
   * @param {object} x
   *   camp    {n, none} people of Camp Management, or null when they are not known for that meal
   *   orders  {company key: {name, n, why, by, at}}
   *   dining  [{company, hall, n}] people who entered, by the company written in Dining Halls and by hall
   *   links   names of Dining Halls that are written differently in Camp Management
   *   halls   {hall id: [food categories]}, see hallCategories
   *   categories  the food categories in the order of Camp Management
   * @returns {{rows, totals, campKnown, other: {noCompany, own, ignored, unlinked: [{name, n}], campNone, halls: [{hall, n}]}}}
   *   rows: [{key, name, camp, campTotal, entered, parcel, parcelTotal, dining, left, below, parts, elsewhere, over, why, by, at}],
   *   by name; left is null when the people of Camp Management are not known; below: the company or one of its categories
   *   parts: [{cats: every category of the group, hall, lines: [{cat, camp, parcel}], camp, parcel, dining, left}]
   *   elsewhere: people who came in through a hall without a food category (other.halls); they count for the company only
   */
  function compare({ camp, orders, dining, links, halls, categories }) {
    const known = !!camp, rows = new Map();
    const row = (k, name) => {
      if (!rows.has(k)) rows.set(k, { key: k, name, camp: {}, campTotal: 0, entered: false, parcel: {}, parcelTotal: 0, dining: 0, left: null, below: false, parts: [], elsewhere: 0, over: [], why: '', by: '', at: null });
      return rows.get(k);
    };
    for (const [name, n] of Object.entries((camp && camp.n) || {})) Object.assign(row(key(name), name), { camp: n, campTotal: sum(n) });
    for (const [k, o] of Object.entries(orders || {})) {
      Object.assign(row(k, o.name), { entered: true, parcel: o.n, parcelTotal: sum(o.n), why: o.why || '', by: o.by || '', at: o.at || null });
    }
    const used = [...rows.values()].flatMap(r => Object.keys(r.camp).concat(Object.keys(r.parcel)));
    const groups = groupCategories(halls || {}, [...new Set((categories || []).concat(used))]);
    const entries = new Map(), noHall = new Map();
    const enter = (r, d) => {
      const g = groups.ofHall(d.hall);
      r.dining += d.n;
      if (g < 0) { r.elsewhere += d.n; noHall.set(d.hall, (noHall.get(d.hall) || 0) + d.n); return; }
      if (!entries.has(r)) entries.set(r, {});
      entries.get(r)[g] = (entries.get(r)[g] || 0) + d.n;
    };
    const other = { noCompany: 0, own: 0, ignored: 0, unlinked: [], campNone: (camp && camp.none) || 0, halls: [] }, unlinked = new Map();
    for (const d of dining || []) {
      const k = key(d.company), link = own(links, k);
      if (!k) other.noCompany += d.n;
      else if (link && link.to === '') other.ignored += d.n;
      else if (link) enter(row(link.to, link.toName), d);
      else if (k === OWN_COMPANY) other.own += d.n;
      else if (rows.has(k)) enter(rows.get(k), d);
      else if (unlinked.has(k)) unlinked.get(k).list.push(d);
      else unlinked.set(k, { name: tidy(d.company), list: [d] });
    }
    // without the people of Camp Management nobody can say which names are unknown
    if (known) other.unlinked = [...unlinked.values()].map(u => ({ name: u.name, n: u.list.reduce((n, d) => n + d.n, 0) })).sort((a, b) => b.n - a.n);
    else for (const [k, u] of unlinked) u.list.forEach(d => enter(row(k, u.name), d));
    other.halls = [...noHall].map(([hall, n]) => ({ hall: hall || '', n }));
    const list = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    const totals = { camp: 0, parcel: 0, dining: 0, left: known ? 0 : null, below: 0, entered: 0 };
    for (const r of list) {
      r.parts = partsOf(r, groups, entries.get(r) || {}, known);
      if (known) {
        r.left = r.campTotal - r.parcelTotal - r.dining; r.over = overOrder(r.parcel, r.camp); totals.left += r.left;
        r.below = r.left < 0 || r.parts.some(p => p.left !== null && p.left < 0);
        if (r.below) totals.below++;
      }
      totals.camp += r.campTotal; totals.parcel += r.parcelTotal; totals.dining += r.dining;
      if (r.entered) totals.entered++;
    }
    return { rows: list, totals, campKnown: known, other };
  }
  /** A company by food category: only the categories it has, ordered for or came in with. */
  function partsOf(r, groups, entries, known) {
    const out = [];
    groups.list.forEach((g, i) => {
      const lines = g.cats.map(cat => ({ cat, camp: own(r.camp, cat) || 0, parcel: own(r.parcel, cat) || 0 })).filter(l => l.camp || l.parcel), dining = entries[i] || 0;
      if (!lines.length && !dining) return;
      const p = { cats: g.cats, hall: g.hall, lines: lines.length ? lines : [{ cat: g.cats.join(' + '), camp: 0, parcel: 0 }], camp: 0, parcel: 0, dining, left: null };
      for (const l of lines) { p.camp += l.camp; p.parcel += l.parcel; }
      const left = p.camp - p.parcel - dining;
      if (known && (g.hall || left < 0)) p.left = left; // without a hall nobody knows who came in
      out.push(p);
    });
    return out;
  }
  function partName(p) { return p.lines.map(l => l.cat).join(' + '); }

  /** What is below zero in a company: its categories, or the whole company (name ''): [{name, camp, parcel, dining, left, text}]. */
  function problems(r) {
    if (!r.below) return [];
    const bad = r.parts.filter(p => p.left !== null && p.left < 0).map(p => ({ name: partName(p), camp: p.camp, parcel: p.parcel, dining: p.dining, left: p.left }));
    if (!bad.length) bad.push({ name: '', camp: r.campTotal, parcel: r.parcelTotal, dining: r.dining, left: r.left });
    return bad.map(b => Object.assign(b, { text: b.parcel > b.camp ? `${b.parcel} parcels ordered, ${b.camp} in the camp.`
      : b.dining > b.camp ? `${b.dining} came in, ${b.camp} in the camp.`
        : `${-b.left} took a parcel and also came in, or Camp Management is not up to date.` }));
  }
  /** What to look at in a company, in plain words; '' when nothing is wrong. */
  function explain(r) {
    const bad = problems(r);
    if (bad.length) return bad.map(b => (b.name ? b.name + ': ' : '') + b.text).join(' ');
    const cats = r.over.filter(o => o.cat);
    return cats.length ? cats.map(o => `${o.cat}: ${o.order} ordered, ${o.camp} in the camp`).join('; ') + '.' : '';
  }

  // ------------------------------------------------------------------ the month
  /**
   * Adds up the meals of a month: [{day, meal, rows}] (rows of compare()).
   * @returns {{companies: [{key, name, meals: {id: parcels}, days: {day: parcels}, parcel, dining, below, elsewhere, parts}],
   *            below: [{day, meal, row}], totals: {parcel, dining, below}}}  only companies with a parcel, an entry or a problem
   *   parts: [{cats, hall, dining, below, lines: [{cat, meals: {id: parcels}, parcel}]}], in the order of `categories`
   *   below: how many meals were below zero (of the company: itself or one of its categories)
   */
  function month(list, categories) {
    const by = new Map(), below = [], totals = { parcel: 0, dining: 0, below: 0 }, order = categories || [];
    const place = c => { const i = order.indexOf(c); return i < 0 ? order.length : i; };
    for (const x of list) {
      for (const r of x.rows) {
        if (!r.parcelTotal && !r.dining && !r.below) continue;
        if (!by.has(r.key)) by.set(r.key, { key: r.key, name: r.name, meals: {}, days: {}, parcel: 0, dining: 0, below: 0, elsewhere: 0, parts: [] });
        const c = by.get(r.key);
        c.meals[x.meal] = (c.meals[x.meal] || 0) + r.parcelTotal;
        c.days[x.day] = (c.days[x.day] || 0) + r.parcelTotal;
        c.parcel += r.parcelTotal; c.dining += r.dining; c.elsewhere += r.elsewhere;
        for (const p of r.parts) {
          if (!p.parcel && !p.dining && !(p.left < 0)) continue;
          let m = c.parts.find(y => y.cats.join('|') === p.cats.join('|'));
          if (!m) c.parts.push(m = { cats: p.cats, hall: p.hall, dining: 0, below: 0, lines: [] });
          m.dining += p.dining;
          if (p.left !== null && p.left < 0) m.below++;
          for (const l of p.lines) {
            if (!l.camp && !l.parcel) continue;
            let line = m.lines.find(y => y.cat === l.cat);
            if (!line) m.lines.push(line = { cat: l.cat, meals: {}, parcel: 0 });
            line.meals[x.meal] = (line.meals[x.meal] || 0) + l.parcel;
            line.parcel += l.parcel;
          }
        }
        totals.parcel += r.parcelTotal; totals.dining += r.dining;
        if (r.below) { c.below++; totals.below++; below.push({ day: x.day, meal: x.meal, row: r }); }
      }
    }
    for (const c of by.values()) {
      for (const p of c.parts) {
        if (!p.lines.length) p.lines.push({ cat: p.cats.join(' + '), meals: {}, parcel: 0 });
        p.lines.sort((a, b) => place(a.cat) - place(b.cat));
      }
      c.parts.sort((a, b) => place(a.cats[0]) - place(b.cats[0]));
    }
    return { companies: [...by.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })), below, totals };
  }

  return {
    OWN_COMPANY, NOT_SET, MAX_PARCELS, MAX_REASON, MAX_DAYS_AHEAD,
    tidy, key, sum, isDay, addDays, isMonth, addMonths, lastDayOf, phase, dayProblem,
    countPeople, cleanParcels, overOrder, cleanReason, reasonOk,
    hallCategories, groupCategories, compare, partName, problems, explain, month,
  };
});
