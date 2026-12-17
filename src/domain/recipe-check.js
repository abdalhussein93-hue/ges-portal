'use strict';
/**
 * Recipe Check: what the recipes say the kitchen should use, next to what Daily Costing says it used.
 *
 * For every day of a period that the Chef confirmed in Daily Costing, and for every Daily Costing group
 * (Senior, Junior, Worker), the menus that group eats are taken:
 *     should use = Σ dishes of the day × the recipe per person × the share who take the dish × people
 *     used       = the consumption of that group that day
 * Both are added up per Daily Costing item (a material counts through its link: 1 item unit = size material units).
 * The factor used / should use tells how far the recipes are from the real use; the Admin can turn it into
 * recipe drafts (proposeDrafts), which wait for approval like any other change.
 *
 * Nothing is guessed: a day whose menu or people are not known is left out and counted in `skipped`.
 */
const Menu = require('./menu');
const Cost = require('./menu-cost');

const MAX_DAYS = 92, MIN_DAYS = 14;
const CLOSE = 0.10;          // within ±10 %: the recipes are right
const LOW = 0.5, HIGH = 2;   // outside: something else is wrong (a link, a unit, a yield): check, never changed by itself
const SOURCES = Object.freeze(['camp', 'budget']);

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => (isObj(o) && typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const num = v => { const n = Number(v); return isFinite(n) && n > 0 ? n : 0; };
const pad = d => String(Number(d)).padStart(2, '0');
const round3 = n => Number(Number(n).toPrecision(3));

// ------------------------------------------------------------------ who eats which menu
/** A Daily Costing group -> the menus it eats: "Senior" -> c2 + senior; "Worker" / "Labour" -> labour. */
function menusOfGroup(name) {
  const s = String(name || '').toLowerCase();
  if (/junior/.test(s)) return ['junior'];
  if (/worker|labou?r/.test(s)) return ['labour'];
  if (/senior/.test(s)) return ['c2', 'senior'];
  return [];
}
/** A Camp Management food category -> its menu: "Super Senior" -> c2, "Worker" -> labour; null: none. */
function menuOfCategory(name) {
  const s = String(name || '').toLowerCase();
  if (/super\s*senior/.test(s)) return 'c2';
  if (/junior/.test(s)) return 'junior';
  if (/worker|labou?r/.test(s)) return 'labour';
  if (/senior/.test(s)) return 'senior';
  return null;
}

/**
 * People per menu on a day from the counts Parcel Orders keeps of Camp Management (one per meal, kept when the
 * meal ends): the average of the day's meals.
 * @param {object} parcelDoc  @returns {(menu, day) => number|null}  plus .unknown: categories that have no menu
 */
function campPeople(parcelDoc) {
  const days = isObj(parcelDoc) && isObj(parcelDoc.days) ? parcelDoc.days : {}, cache = new Map(), unknown = new Set();
  const of = day => {
    if (cache.has(day)) return cache.get(day);
    const meals = Object.values(isObj(own(days, day)) && isObj(days[day].camp) ? days[day].camp : {}).filter(m => isObj(m) && isObj(m.n));
    let out = null;
    if (meals.length) {
      out = { c2: 0, senior: 0, junior: 0, labour: 0 };
      for (const m of meals) {
        for (const company of Object.values(m.n)) {
          for (const [cat, n] of Object.entries(isObj(company) ? company : {})) {
            const menu = menuOfCategory(cat);
            if (menu) out[menu] += num(n) / meals.length; else if (num(n)) unknown.add(cat);
          }
        }
      }
      for (const k of Object.keys(out)) out[k] = Math.round(out[k]);
    }
    cache.set(day, out);
    return out;
  };
  const fn = (menu, day) => { const d = of(day); return d ? d[menu] : null; };
  fn.unknown = unknown;
  return fn;
}
/** People per menu on a day from the Budget of Daily Costing (the same rule as the menu cost); C2 not entered: 0. */
function budgetPeople(mcDoc, budget) {
  return (menu, day) => {
    if (menu === 'c2') { const c2 = Cost.c2People(mcDoc, day); return c2 === null ? 0 : c2; }
    return Cost.peopleOn(mcDoc, budget, menu, day).n;
  };
}

// ------------------------------------------------------------------ the check
function daysOf(from, to) {
  const out = [];
  for (let d = from; d <= to && out.length <= MAX_DAYS; d = Menu.addDays(d, 1)) out.push(d);
  return out;
}
/** The consumption of a day: {itemId: {groupId: qty}}, whatever its day key looks like. */
function useOf(daily, day) {
  const month = isObj(daily.months) ? daily.months[day.slice(0, 7)] : null, cons = month && isObj(month.cons) ? month.cons : {};
  const out = {};
  for (const k of Object.keys(cons)) if (pad(k) === day.slice(8) && isObj(cons[k])) Object.assign(out, cons[k]);
  return out;
}

/**
 * @param {{mc: object, menu: {dishes, weeks}, daily: object, people: (menu, day) => number|null}} data
 *   mc: Menu Costing's document; daily: Daily Costing's document
 * @param {{from: string, to: string}} period
 * @returns {{days, counted, ready, need, skipped: {notConfirmed, noUse, noMenu, noPeople}, groups: [{id, name, menus, days}],
 *   items: [...], unlinked: [...], notInRecipes: [...], coverage}}
 */
function check(data, { from, to }) {
  const mc = isObj(data.mc) ? data.mc : {}, daily = isObj(data.daily) ? data.daily : {}, menu = isObj(data.menu) ? data.menu : {};
  const items = new Map((Array.isArray(daily.items) ? daily.items : []).filter(isObj).map(i => [i.id, i]));
  const materials = isObj(mc.materials) ? mc.materials : {}, recipes = isObj(mc.recipes) ? mc.recipes : {};
  const dishes = isObj(menu.dishes) ? menu.dishes : {}, weeks = isObj(menu.weeks) ? menu.weeks : {};
  const calc = Cost.calculator(mc, { dishes, items: [...items.values()] });
  const locks = isObj(daily.dayLocks) ? daily.dayLocks : {};
  const groups = (Array.isArray(daily.groups) ? daily.groups : []).filter(g => isObj(g) && typeof g.id === 'string')
    .map(g => ({ id: g.id, name: String(g.name || g.id), menus: menusOfGroup(g.name), days: 0 }));

  /** What one person eating a dish uses: Map(material -> qty in its unit), and the recipes it uses. */
  const perDish = new Map();
  const dishUse = dishId => {
    const id = Menu.resolveDish(dishes, dishId);
    if (!perDish.has(id)) {
      const use = new Map(), used = [];
      for (const rid of calc.find(id).recipes) {
        const r = own(recipes, rid), people = r && num(r.yield);
        if (!r || !r.lines || r.off || !people) continue;
        used.push(rid);
        for (const l of r.lines) {
          const m = own(materials, l.m), size = m ? Cost.unitSize(m, l.u) : 0;
          if (size) use.set(l.m, (use.get(l.m) || 0) + l.q * size / people);
        }
      }
      perDish.set(id, { use, recipes: used });
    }
    return perDish.get(id);
  };

  const skipped = { notConfirmed: 0, noUse: 0, noMenu: 0, noPeople: 0 };
  const should = new Map(), used = new Map(), served = new Map(); // material -> qty; item -> qty; material -> Set(recipe)
  const groupItems = new Map(); // item -> {group: {used, should}}
  const counted = new Set(), all = daysOf(from, to);
  for (const day of all) {
    if (!own(locks, day)) { skipped.notConfirmed++; continue; }
    const use = useOf(daily, day);
    if (!Object.keys(use).length) { skipped.noUse++; continue; }
    const start = Menu.weekStart(day), i = Menu.dayIndex(start, day);
    for (const g of groups) {
      if (!g.menus.length) continue;
      const plan = g.menus.map(m => ({ m, w: own(weeks, Menu.weekKey(m, start)), n: data.people(m, day) }));
      if (plan.some(p => !p.w || !Array.isArray(p.w.rows))) { skipped.noMenu++; continue; }
      if (plan.some(p => p.n === null || p.n === undefined)) { skipped.noPeople++; continue; }
      g.days++;
      counted.add(day);
      const mine = new Map();
      for (const p of plan) {
        if (!p.n) continue;
        for (const row of p.w.rows) {
          const c = row.d && row.d[i];
          if (!c || c === Menu.JOIN) continue;
          const x = dishUse(c), times = p.n * calc.share(p.m, c);
          for (const [m, q] of x.use) {
            mine.set(m, (mine.get(m) || 0) + q * times);
            if (!served.has(m)) served.set(m, new Set());
            x.recipes.forEach(r => { if (recipes[r].lines.some(l => l.m === m)) served.get(m).add(r); });
          }
        }
      }
      for (const [m, q] of mine) should.set(m, (should.get(m) || 0) + q);
      for (const [iid, byGroup] of Object.entries(use)) {
        const q = num(isObj(byGroup) ? byGroup[g.id] : 0);
        if (!q) continue;
        used.set(iid, (used.get(iid) || 0) + q);
        const per = groupItems.get(iid) || {};
        per[g.id] = per[g.id] || { used: 0, should: 0 };
        per[g.id].used += q;
        groupItems.set(iid, per);
      }
      for (const [m, q] of mine) { // the same per group, in item units
        const link = materials[m].link;
        if (!link || !items.has(link.item) || !num(link.size)) continue;
        const per = groupItems.get(link.item) || {};
        per[g.id] = per[g.id] || { used: 0, should: 0 };
        per[g.id].should += q / num(link.size);
        groupItems.set(link.item, per);
      }
    }
  }

  // ---- per Daily Costing item
  const priceOf = item => Cost.itemPrice(item, to);
  const byItem = new Map(), unlinked = [];
  for (const [m, q] of should) {
    const mat = materials[m], link = mat.link, item = link && items.get(link.item);
    if (!item || !num(link.size)) { unlinked.push({ id: m, name: mat.name, unit: mat.unit, should: q, recipes: served.has(m) ? served.get(m).size : 0 }); continue; }
    const x = byItem.get(item.id) || { should: 0, materials: [], recipes: new Set() };
    x.should += q / num(link.size);
    x.materials.push({ id: m, name: mat.name, unit: mat.unit, size: num(link.size) });
    (served.get(m) || new Set()).forEach(r => x.recipes.add(r));
    byItem.set(item.id, x);
  }
  const food = item => !/HOUSE ?KEEPING|UNIFORM|LAUNDRY|DISPOS/i.test(item.cat || '');
  let usedValue = 0, checkedValue = 0;
  const notInRecipes = [];
  for (const [iid, q] of used) {
    const item = items.get(iid);
    if (!item || !food(item)) continue;
    const value = q * priceOf(item);
    usedValue += value;
    if (byItem.has(iid)) checkedValue += value;
    else notInRecipes.push({ id: iid, desc: item.desc, pack: item.pack || '', used: q, value });
  }
  const list = [...byItem].map(([iid, x]) => {
    const item = items.get(iid), u = used.get(iid) || 0, factor = x.should > 0 ? u / x.should : 0, price = priceOf(item);
    const status = factor >= 1 - CLOSE && factor <= 1 + CLOSE ? 'ok' : factor >= LOW && factor <= HIGH ? 'change' : 'check';
    const per = groupItems.get(iid) || {};
    return {
      id: iid, desc: item.desc, pack: item.pack || '', used: u, should: x.should, factor, status, price,
      value: (u - x.should) * price, materials: x.materials, recipes: [...x.recipes].map(r => ({ id: r, name: recipes[r].name })).sort((a, b) => (a.name < b.name ? -1 : 1)),
      groups: groups.filter(g => per[g.id]).map(g => ({ id: g.id, name: g.name, used: per[g.id].used, should: per[g.id].should })),
    };
  }).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));

  return {
    from, to, days: all.length, counted: counted.size, ready: counted.size >= MIN_DAYS, need: Math.max(0, MIN_DAYS - counted.size), skipped,
    groups: groups.map(g => ({ id: g.id, name: g.name, menus: g.menus, days: g.days })),
    items: list, unlinked: unlinked.sort((a, b) => b.recipes - a.recipes || (a.name < b.name ? -1 : 1)),
    notInRecipes: notInRecipes.sort((a, b) => b.value - a.value), coverage: usedValue ? checkedValue / usedValue : 0,
  };
}

/**
 * The recipe drafts that bring the chosen items to their real use: every recipe served in the period that uses a
 * material of one of these items gets that line × the factor (3 significant digits). Only items marked "change".
 * @returns {{drafts: [{id, name, yield, lines, changes: [{m, from, to}]}], busy: [names]}}  busy: a draft is already open
 */
function proposeDrafts(mc, result, itemIds) {
  const want = new Set(itemIds), recipes = isObj(mc.recipes) ? mc.recipes : {}, factorOf = new Map(), touched = new Set();
  for (const x of result.items) {
    if (!want.has(x.id) || x.status !== 'change') continue;
    x.materials.forEach(m => factorOf.set(m.id, x.factor));
    x.recipes.forEach(r => touched.add(r.id));
  }
  const drafts = [], busy = [];
  for (const id of touched) {
    const r = own(recipes, id);
    if (!r || !r.lines || r.off) continue;
    if (r.draft) { busy.push(r.name); continue; }
    const changes = [];
    const lines = r.lines.map(l => {
      if (!factorOf.has(l.m)) return l;
      const q = round3(l.q * factorOf.get(l.m));
      if (q === l.q || !(q > 0)) return l;
      changes.push({ m: l.m, from: l.q, to: q, u: l.u });
      return Object.assign({}, l, { q });
    });
    if (changes.length) drafts.push({ id, name: r.name, yield: r.yield, lines, changes });
  }
  return { drafts: drafts.sort((a, b) => (a.name < b.name ? -1 : 1)), busy: busy.sort() };
}

module.exports = { MAX_DAYS, MIN_DAYS, CLOSE, LOW, HIGH, SOURCES, menusOfGroup, menuOfCategory, campPeople, budgetPeople, check, proposeDrafts };
