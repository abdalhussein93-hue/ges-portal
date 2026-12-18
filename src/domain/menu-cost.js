/*
 * Menu Costing - units, prices, recipes, and what a week of the menu costs per person.
 *
 * Shared by the server (Node.js) and the pages (served as /shared/menu-cost-core.js, after menu-core.js).
 *
 * The document:
 *   version    1
 *   materials  {m1: {name, unit,            the unit its price and recipes are counted in: kg, ltr, pc, portion ...
 *                    units: [{name, size}], other units recipes may use: 1 CAN = 0.8 (kg)
 *                    own?,                  a price per unit typed here, used only while there is no link
 *                    link?: {item, size, by, byUser, at}}}
 *                                           the Daily Costing item that gives the price, and how many units
 *                                           that price buys (a bag of 15 kg: 15)
 *   recipes    {r1: {name, yield, lines,    the approved recipe (lines null: never approved yet)
 *                    approved, ver, off?, draft {name, yield, lines, status, note?, by, byUser, at}, log}}
 *                                           yield: how many people these quantities are for
 *                                           lines: [{id, m, q, u}]  material, quantity, unit
 *                    info? {method: [steps], allergens: [..], portion, check?: {g, m}}
 *                                           how it is made; check: its main material is compared with
 *                                           line g of the portion guide. Not part of the cost or approval.
 *   guide?     {rows: [{id, name, min, max, unit: g|ml|pc, note}], notes: [..]}  portions per person
 *                                           (DEFAULT_GUIDE until an Admin writes one)
 *   dishes     {d1: {r: ["r1"], by, at}}    menu dish -> its recipes (several are added up; none: no cost).
 *                                           A dish without an entry uses the recipe with the same name.
 *   shares     {labour: {d1: {p: 50}}}  how many of 100 people on that menu take the dish; without an entry: all
 *   people     {c2: {"2026-12-12": {n}}}    how many of the Seniors in the Budget eat the C2 menu, from that day on
 *
 * Nothing is ever counted as zero silently: what has no recipe or no price is returned as a problem.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./menu'));
  else root.GVCMenuCost = factory(root.GVCMenu);
})(typeof self !== 'undefined' ? self : this, function (Menu) {
  'use strict';

  const MAX_LINES = 60, MAX_YIELD = 100000, MAX_QTY = 1000000, MAX_PARTS = 4;
  const LOOK_BACK_DAYS = 31; // a day without people in the Budget takes the count of the nearest day before
  const LINE_ID = /^[a-z0-9]{1,24}$/;
  /** The Budget category (Daily Costing) that gives each menu its people and its money per person. */
  const BUDGET_CAT = Object.freeze({ c2: 'senior', senior: 'senior', junior: 'junior', labour: 'labour' });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const own = (o, k) => (isObj(o) && typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);
  const positive = v => { const n = Number(v); return isFinite(n) && n > 0 ? n : 0; };
  const round = n => Number(Number(n).toPrecision(10));

  // ------------------------------------------------------------------ units
  const MEASURES = {
    KG: ['kg', 1], KGS: ['kg', 1], G: ['kg', 0.001], GM: ['kg', 0.001], GMS: ['kg', 0.001], LB: ['kg', 0.45359], LBS: ['kg', 0.45359],
    L: ['ltr', 1], LT: ['ltr', 1], LTR: ['ltr', 1], LTRS: ['ltr', 1], LITER: ['ltr', 1], LITRE: ['ltr', 1], ML: ['ltr', 0.001],
    PC: ['pc', 1], PCS: ['pc', 1], NO: ['pc', 1], NOS: ['pc', 1],
  };
  /** "CTN × 4 CAN × 5 LTR" -> ["CTN", "X", 4, "CAN", "X", 5, "LTR"] */
  function words(text) {
    return (String(text == null ? '' : text).toUpperCase().replace(/(\d),(\d{3})(?!\d)/g, '$1$2').replace(/[×*]/g, ' X ').match(/\d+(?:\.\d+)?|[A-Z]+/g) || [])
      .map(w => (/^\d/.test(w) ? Number(w) : w));
  }
  /**
   * What one pack holds: "BAG × 15 KG" -> {unit: 'kg', size: 15}; null when the text does not say it.
   * Weight and volume win over counting: "CTN × 2 PCS × 5 KG" is 10 kg.
   */
  function parsePack(text) {
    const list = words(text), found = list.filter(w => MEASURES[w]).map(w => MEASURES[w]);
    const m = found.filter(x => x[0] !== 'pc').pop() || found.pop();
    if (!m) return null;
    const size = list.filter(w => typeof w === 'number').reduce((a, b) => a * b, 1) * m[1];
    return size > 0 ? { unit: m[0], size: round(size) } : null;
  }
  /** A size written in a name: "TOMATO PASTE 800 GMS" -> 0.8 kg. Names with more than one size say nothing certain. */
  function sizeInName(name) {
    const p = parsePack(name);
    return p && p.unit !== 'pc' && words(name).filter(w => typeof w === 'number' && w !== 1).length <= 1 && words(name).some(w => typeof w === 'number') ? p : null;
  }
  const tidy = s => String(s == null ? '' : s).replace(/[×*]/g, ' x ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  /** A unit as it is stored: "KG" and "Kgs" are kg, "L" is ltr, "CAN" is can. */
  function unitName(text) {
    const w = words(text);
    return w.length === 1 && MEASURES[w[0]] && MEASURES[w[0]][1] === 1 ? MEASURES[w[0]][0] : tidy(text).toLowerCase();
  }
  /** The units a recipe may use for a material, with how many of its own unit each one is. */
  function unitsOf(material) {
    const out = [{ name: material.unit, size: 1 }];
    if (material.unit === 'kg') out.push({ name: 'g', size: 0.001 });
    if (material.unit === 'ltr') out.push({ name: 'ml', size: 0.001 });
    return out.concat(Array.isArray(material.units) ? material.units : []);
  }
  function unitSize(material, unit) { const u = unitsOf(material).find(x => x.name === unit); return u ? u.size : 0; }

  // ------------------------------------------------------------------ prices
  /** The price of a Daily Costing item on a day: the same rule as its own priceFor(). */
  function itemPrice(item, day) {
    const p = item && item.prices, keys = isObj(p) ? Object.keys(p).sort() : [];
    if (!keys.length) return positive(item && item.cost);
    let v = null;
    for (const k of keys) if (k <= day) v = p[k];
    return positive(v === null ? p[keys[0]] : v);
  }
  /**
   * The price of one unit of a material on a day.
   * @returns {{price: number, from: 'daily'|'own'|'none', lost?: true}} lost: its Daily Costing item is gone
   */
  function materialPrice(material, items, day) {
    let lost = false;
    if (material.link) {
      const item = items.get(material.link.item), price = item ? itemPrice(item, day) / positive(material.link.size) : 0;
      if (price > 0 && isFinite(price)) return { price, from: 'daily' };
      lost = true;
    }
    const price = positive(material.own);
    return Object.assign({ price, from: price ? 'own' : 'none' }, lost ? { lost } : {});
  }

  // ------------------------------------------------------------------ recipes
  /**
   * What a recipe costs per person on a day.
   * @param {{materials: object, items: Map}} data
   * @param {{yield: number, lines: object[]}} recipe
   * @returns {{cost, lines: [{id, name, q, u, price, cost, from}], missing: [names], own: [names]}}
   *   missing: materials with no price; own: materials that use an old price instead of Daily Costing's
   */
  function recipeCost(data, recipe, day) {
    const missing = [], old = [];
    let total = 0;
    const lines = (recipe.lines || []).map(l => {
      const m = own(data.materials, l.m), size = m ? unitSize(m, l.u) : 0;
      const p = m && size ? materialPrice(m, data.items, day) : { price: 0, from: 'none' };
      const name = m ? m.name : '?', cost = l.q * size * p.price;
      if (p.from === 'none') missing.push(name); else if (p.from === 'own') old.push(name);
      total += cost;
      return { id: l.id, m: l.m, name, q: l.q, u: l.u, price: p.price * size, cost, from: p.from };
    });
    return { cost: total / (positive(recipe.yield) || 1), lines, missing: [...new Set(missing)], own: [...new Set(old)] };
  }

  /** Checks a recipe sent by a browser. @returns {{recipe?: object, problem?: string}} */
  function cleanRecipe(input, materials) {
    const name = Menu.cleanName(input && input.name), people = Number(input && input.yield);
    if (!name || name === Menu.JOIN) return { problem: 'Enter the name of the recipe.' };
    const bad = Menu.nameProblem(name);
    if (bad) return { problem: bad };
    if (!Number.isInteger(people) || people < 1 || people > MAX_YIELD) return { problem: 'Enter for how many people this recipe is (a whole number).' };
    if (!Array.isArray(input.lines) || !input.lines.length) return { problem: 'Add at least one material.' };
    if (input.lines.length > MAX_LINES) return { problem: 'A recipe can have at most ' + MAX_LINES + ' materials.' };
    const ids = new Set(), lines = [];
    for (const l of input.lines) {
      const m = isObj(l) ? own(materials, l.m) : null;
      if (!m) return { problem: 'Choose a material from the list in every line.' };
      if (typeof l.id !== 'string' || !LINE_ID.test(l.id) || ids.has(l.id)) return { problem: 'A line of this recipe is not valid.' };
      const q = Number(l.q);
      if (!(q > 0) || q > MAX_QTY) return { problem: m.name + ': enter the quantity.' };
      if (!unitSize(m, l.u)) return { problem: m.name + ': choose its unit.' };
      ids.add(l.id);
      lines.push({ id: l.id, m: l.m, q: round(q), u: l.u });
    }
    return { recipe: { name, yield: people, lines } };
  }

  /** What changed between two versions of a recipe: [{what: 'name'|'yield'|'line', m?, from, to}] ('' = not there). */
  function diffRecipe(before, after, materials) {
    const out = [], a = before || { name: '', yield: '', lines: [] }, nameOf = l => (own(materials, l.m) || { name: '?' }).name;
    const amount = l => l.q + ' ' + l.u;
    if (a.name !== after.name) out.push({ what: 'name', from: a.name, to: after.name });
    if (a.yield !== after.yield) out.push({ what: 'yield', from: a.yield, to: after.yield });
    const was = new Map((a.lines || []).map(l => [l.id, l])), now = new Set(after.lines.map(l => l.id));
    for (const l of after.lines) {
      const o = was.get(l.id);
      if (o && o.m !== l.m) { out.push({ what: 'line', m: nameOf(o), from: amount(o), to: '' }, { what: 'line', m: nameOf(l), from: '', to: amount(l) }); continue; }
      if (!o || amount(o) !== amount(l)) out.push({ what: 'line', m: nameOf(l), from: o ? amount(o) : '', to: amount(l) });
    }
    for (const l of a.lines || []) if (!now.has(l.id)) out.push({ what: 'line', m: nameOf(l), from: amount(l), to: '' });
    return out;
  }

  // ------------------------------------------------------------------ dishes -> recipes
  /** Recipes that can be used: {bare name: id} of the approved ones. */
  function recipeIndex(recipes) {
    const out = new Map();
    for (const id of Object.keys(recipes || {})) { const r = recipes[id]; if (r.lines && !r.off && !out.has(Menu.bareName(r.name))) out.set(Menu.bareName(r.name), id); }
    return out;
  }
  /**
   * How the dishes of the menu find their recipes.
   * @param {object} doc  this app's document
   * @param {object} menuDishes  the Menu document's `dishes`
   * @returns {(dishId) => {recipes: string[], how: 'link'|'name'|'none'}}  how 'link' with no recipes: no cost on purpose
   */
  function dishFinder(doc, menuDishes) {
    const index = recipeIndex(doc.recipes), names = new Map(), cache = new Map();
    for (const id of Object.keys(menuDishes || {})) { // a dish is also found by the names that were joined with it
      const to = Menu.resolveDish(menuDishes, id);
      if (!names.has(to)) names.set(to, []);
      if (id === to) names.get(to).unshift(menuDishes[id].name); else names.get(to).push(menuDishes[id].name);
    }
    return dishId => {
      const id = Menu.resolveDish(menuDishes || {}, dishId);
      if (!cache.has(id)) {
        const link = own(doc.dishes, id), usable = link && link.r.every(r => { const x = own(doc.recipes, r); return x && x.lines && !x.off; });
        const same = (names.get(id) || []).map(n => index.get(Menu.bareName(n))).find(Boolean);
        cache.set(id, usable ? { recipes: link.r, how: 'link' } : same ? { recipes: [same], how: 'name' } : { recipes: [], how: 'none' });
      }
      return cache.get(id);
    };
  }
  /** Recipes whose name looks like this dish written in another way. Numbers must be the same: CHICKEN is not CHICKEN 65. */
  function similarRecipes(recipes, name) {
    const numbers = s => s.replace(/\D+/g, ' ').trim();
    return Object.keys(recipes || {}).filter(id => recipes[id].lines && !recipes[id].off && numbers(name) === numbers(recipes[id].name) && Menu.closeNames(name, recipes[id].name));
  }

  /** {"labour d1": 50}. A dish that was joined with another one hands its share over, unless that one has its own. */
  function shareIndex(doc, menuDishes) {
    const out = new Map(), all = (doc && doc.shares) || {};
    for (const menu of Object.keys(all)) {
      for (const id of Object.keys(all[menu])) {
        const to = Menu.resolveDish(menuDishes || {}, id), key = menu + ' ' + to;
        if (id === to || !out.has(key)) out.set(key, all[menu][id].p);
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ what a menu costs
  /**
   * Everything needed to cost menus, prepared once.
   * @param {object} doc  this app's document
   * @param {{dishes: object, items: object[], budget?: object}} from  the Menu's dishes, Daily Costing's items and budget
   */
  function calculator(doc, from) {
    const data = { materials: (doc && doc.materials) || {}, items: new Map((from.items || []).map(i => [i.id, i])) };
    const recipes = (doc && doc.recipes) || {}, find = dishFinder(doc || {}, from.dishes), cache = new Map(), shares = shareIndex(doc, from.dishes);

    /** The part of the people on a menu who take a dish: 1 is everyone. */
    function share(menu, dishId) {
      const p = shares.get(menu + ' ' + Menu.resolveDish(from.dishes || {}, dishId));
      return p === undefined ? 1 : p / 100;
    }

    /** One dish per person on a day: {cost, known, how, recipes, missing, own}. known: false when the cost is not complete. */
    function dish(dishId, day) {
      const id = Menu.resolveDish(from.dishes || {}, dishId), key = id + ' ' + day;
      if (!cache.has(key)) {
        const f = find(id), parts = f.recipes.map(r => recipeCost(data, recipes[r], day));
        const missing = [...new Set([].concat(...parts.map(p => p.missing)))], empty = f.recipes.some(r => !recipes[r].lines.length);
        cache.set(key, {
          id, cost: parts.reduce((s, p) => s + p.cost, 0), how: f.how, recipes: f.recipes, missing, empty,
          own: [...new Set([].concat(...parts.map(p => p.own)))], known: f.how !== 'none' && !missing.length && !empty,
        });
      }
      return cache.get(key);
    }

    /**
     * A week of one menu (rows with dish ids). Every dish of a day is counted once for each line it is on,
     * for the part of the people who take it.
     * @returns {{days: [{date, cost, dishes, unknown: [dishIds]}], average, dishes, unknown: [dishIds], own: [names]}}
     *   average: per person a day, over the days that have dishes
     */
    function week(menu, rows, start) {
      const unknown = new Set(), old = new Set();
      const days = Menu.DAYS.map((_, i) => {
        const date = Menu.addDays(start, i), out = { date, cost: 0, dishes: 0, unknown: [], meals: {} };
        for (const r of rows || []) {
          const c = r.d[i];
          if (!c || c === Menu.JOIN) continue;
          const x = dish(c, date), cost = x.cost * share(menu, c);
          out.dishes++;
          out.cost += cost;
          out.meals[r.meal] = (out.meals[r.meal] || 0) + cost;
          x.own.forEach(n => old.add(n));
          if (!x.known) { out.unknown.push(x.id); unknown.add(x.id); }
        }
        return out;
      });
      const used = days.filter(d => d.dishes);
      return {
        days, dishes: used.reduce((s, d) => s + d.dishes, 0), gaps: used.reduce((s, d) => s + d.unknown.length, 0), unknown: [...unknown], own: [...old],
        average: used.length ? used.reduce((s, d) => s + d.cost, 0) / used.length : 0,
      };
    }

    return { dish, share, week, find, recipe: (r, day) => recipeCost(data, r, day), price: (m, day) => materialPrice(m, data.items, day), items: data.items };
  }

  // ------------------------------------------------------------------ people and budget (from Daily Costing)
  const budgetMonths = budget => (isObj(budget) && isObj(budget.months) ? budget.months : {});
  /** The money per person a day for a menu: the Budget's rate of that month, or of the last month before it. */
  function targetOn(budget, menu, day) {
    const months = budgetMonths(budget), key = Object.keys(months).filter(k => k <= day.slice(0, 7) && Array.isArray(months[k].cats) && months[k].cats.length).sort().pop();
    const cat = key ? months[key].cats.find(c => c.id === BUDGET_CAT[menu]) : null;
    return cat ? positive(cat.rate) : 0;
  }
  function countIn(budget, cat, day) {
    const m = budgetMonths(budget)[day.slice(0, 7)], d = m && isObj(m.days) ? m.days[String(Number(day.slice(8)))] : null;
    return isObj(d) ? positive(d[cat]) : 0;
  }
  /** How many of the Seniors eat the C2 menu on a day; null: never entered. */
  function c2People(doc, day) {
    const list = doc && isObj(doc.people) && isObj(doc.people.c2) ? doc.people.c2 : {}, key = Object.keys(list).filter(k => k <= day).sort().pop();
    return key ? Number(list[key].n) || 0 : null;
  }
  /** @returns {{n: number|null, from: string|null}} people of a menu on a day; from: the day before that the count was taken from */
  function peopleOn(doc, budget, menu, day) {
    const c2 = c2People(doc, day);
    if (menu === 'c2') return { n: c2, from: null };
    for (let i = 0; i <= LOOK_BACK_DAYS; i++) {
      const d = Menu.addDays(day, -i), n = countIn(budget, BUDGET_CAT[menu], d);
      if (n) return { n: menu === 'senior' ? Math.max(0, n - (c2 || 0)) : n, from: i ? d : null };
    }
    return { n: null, from: null };
  }

  // ------------------------------------------------------------------ what the page and the downloaded files show
  /**
   * The cost of a week next to its people and its budget.
   * @returns {{week, people: [{n, from}], target: [rate], limit, over, counted, total, allowed}}
   *   limit: the rate of the first day; counted: the people of every day are known, so total and allowed (AED) are right
   */
  function weekSummary(doc, budget, calc, menu, rows, start) {
    const week = calc.week(menu, rows, start);
    const people = week.days.map(d => peopleOn(doc, budget, menu, d.date)), target = week.days.map(d => targetOn(budget, menu, d.date));
    const sum = f => week.days.reduce((s, d, i) => s + (d.dishes ? f(d, i) * (people[i].n || 0) : 0), 0);
    const total = sum(d => d.cost), limit = target[0];
    return { week, people, target, limit, over: limit > 0 && week.average > limit, total, allowed: sum((d, i) => target[i]), counted: total > 0 && week.days.every((d, i) => !d.dishes || people[i].n !== null) };
  }

  const byName = (a, b) => (a.name.toUpperCase() < b.name.toUpperCase() ? -1 : 1);
  /**
   * Every dish on the menus from this week on (all weeks when there are none), the most used first:
   * what calculator.dish() says, and {name, n: times, on: {menu: 1}}.
   */
  function dishList(calc, from, day) {
    const used = {}, now = Menu.weekStart(day), all = Object.values(from.weeks || {}), coming = all.filter(w => w.start >= now);
    for (const w of coming.length ? coming : all) {
      for (const r of w.rows || (w.draft && w.draft.rows) || []) {
        for (const c of r.d) {
          if (!c || c === Menu.JOIN) continue;
          const id = Menu.resolveDish(from.dishes, c), u = used[id] = used[id] || { n: 0, on: {} };
          u.n++; u.on[w.menu] = 1;
        }
      }
    }
    return Object.keys(used).map(id => Object.assign({ name: Menu.dishName(from.dishes, id) }, used[id], calc.dish(id, day))).sort((a, b) => b.n - a.n || byName(a, b));
  }
  /** Every material: {id, name, v: material, used: in how many recipes (drafts too), price: calculator.price()} */
  function materialList(doc, calc, day) {
    const used = {}, all = (doc && doc.materials) || {};
    for (const r of Object.values((doc && doc.recipes) || {})) {
      if (r.off) continue;
      const here = new Set([r, r.draft].flatMap(v => (v && v.lines) || []).map(l => l.m));
      for (const m of here) used[m] = (used[m] || 0) + 1;
    }
    return Object.keys(all).map(id => ({ id, name: all[id].name, v: all[id], used: used[id] || 0, price: calc.price(all[id], day) })).sort(byName);
  }

  // ------------------------------------------------------------------ suggestions: material -> Daily Costing item
  const SAME_WORD = {
    CHILLI: 'CHILI', CHILLY: 'CHILI', YOGURT: 'YOGHURT', YOGHOURT: 'YOGHURT', MONG: 'MOONG', MUNG: 'MOONG', CHANNA: 'CHANA', BRINJAL: 'EGGPLANT',
    BHINDI: 'OKRA', RAJMA: 'KIDNEY', PUMKIN: 'PUMPKIN', PEA: 'PEAS', GRAM: 'CHANA', MACARONI: 'PASTA', TEABAG: 'TEA', CHIKEN: 'CHICKEN', LEAF: 'LEAVES', EGYPTION: 'EGYPTIAN',
  };
  const NO_MEANING = new Set(['AND', 'THE', 'OF', 'IN', 'WITH', 'FROZEN', 'FRESH', 'GRADE', 'PIECES', 'X', 'CAN', 'TIN', 'PKT', 'BTL', 'BAG', 'CTN', 'BOUGHT', 'PORTION', 'A']);
  /** Another form of the same food: potato powder is not potato, beans in a tin are not dry beans. */
  const FORM = /\b(FROZEN|TIN|CANNED|POWDER|JUICE|PASTE|SEEDS?|SAUCE|PICKLE|DRY|DRIED)\b/g;
  const formsOf = s => new Set(String(s).toUpperCase().match(FORM) || []);
  function meaning(name) {
    const list = words(String(name).replace(/EGG PLANT/gi, 'EGGPLANT')).filter(w => typeof w === 'string' && !MEASURES[w] && !NO_MEANING.has(w));
    return new Set(list.map(w => SAME_WORD[w] || (w.length > 3 && w.endsWith('S') && !w.endsWith('SS') ? w.slice(0, -1) : w)).map(w => SAME_WORD[w] || w));
  }
  /**
   * Which Daily Costing item could give the price of a material.
   * @returns {{item, size: number, sure: boolean}|null} size 0: the pack does not say it; sure: the name
   *   is the same or nearly, and the price is close to the old one
   */
  function suggestItem(material, items, day) {
    const mine = meaning(material.name), myForms = formsOf(material.name);
    let best = null;
    for (const item of items) {
      if (/HOUSE ?KEEPING|UNIFORM/i.test(item.cat || '')) continue;
      const theirs = meaning(item.desc), common = [...mine].filter(w => theirs.has(w)).length;
      if (!common) continue;
      const exact = Menu.bareName(Menu.cleanName(material.name)) === Menu.bareName(Menu.cleanName(item.desc));
      const name = exact ? 1 : 0.98 * 2 * common / (mine.size + theirs.size);
      const pack = parsePack(item.pack), size = pack && pack.unit === material.unit ? pack.size : 0;
      const price = size ? itemPrice(item, day) / size : 0, ratio = price && positive(material.own) ? price / material.own : 0;
      const close = ratio > 0.6 && ratio < 1.7;
      const other = [...formsOf(item.desc)].filter(w => !myForms.has(w)), big = other.some(w => w !== 'FROZEN' && w !== 'DRY');
      const score = name + (size ? 0.08 : 0) + (close ? 0.12 : 0) - (big ? 0.25 : other.length ? 0.04 : 0);
      if (name >= 0.5 && (!best || score > best.score)) best = { item, size, sure: close && name >= 0.75 && !big, score };
    }
    return best && { item: best.item, size: best.size, sure: best.sure };
  }

  // ------------------------------------------------------------------ recipe details and the portion guide
  /** The allergens a recipe is marked with (those of this kitchen's menus). */
  const ALLERGENS = Object.freeze(['gluten', 'milk', 'egg', 'fish', 'soy', 'mustard', 'nuts']);
  const MAX_STEPS = 40, MAX_STEP = 500, MAX_PORTION = 120, MAX_GUIDE = 30, MAX_GUIDE_NOTES = 12, MAX_GUIDE_NOTE = 300, MAX_GUIDE_NAME = 80;
  /** A unit of the guide, the unit of the material it is compared with, and how many of it one of that unit is. */
  const GUIDE_UNITS = Object.freeze({ g: ['kg', 1000], ml: ['ltr', 1000], pc: ['pc', 1] });
  /** A recipe is outside the guide when it is more than 5 % below its lowest or above its highest portion. */
  const PORTION_SLACK = 0.05;
  const GUIDE_ROW = /^g[0-9]{1,4}$/;
  /** Shown until an Admin writes the guide: the portions per person of the Labour recipe book (December 2026). */
  const DEFAULT_GUIDE = Object.freeze({
    rows: [
      { id: 'g1', name: 'Chicken on the bone, raw', min: 180, max: 200, unit: 'g', note: '' },
      { id: 'g2', name: 'Fish fillet, raw', min: 180, max: 180, unit: 'g', note: '' },
      { id: 'g3', name: 'Minced meat, raw', min: 110, max: 110, unit: 'g', note: '' },
      { id: 'g4', name: 'Liver, raw', min: 130, max: 130, unit: 'g', note: '' },
      { id: 'g5', name: 'Vegetable or pulse dish, cooked', min: 150, max: 200, unit: 'g', note: '' },
      { id: 'g6', name: 'Dal or sambar, cooked', min: 150, max: 150, unit: 'ml', note: '' },
      { id: 'g7', name: 'Plain rice, dry', min: 150, max: 150, unit: 'g', note: 'all types together' },
      { id: 'g8', name: 'Chapati', min: 2, max: 2, unit: 'pc', note: '' },
      { id: 'g9', name: 'Tea', min: 150, max: 150, unit: 'ml', note: '' },
    ],
    notes: [
      'Weights: vegetables before peeling, meat cleaned, pulses dry.',
      'For another number of people: quantity x people / 1000. For example 200 vegetarians = quantity x 0.2.',
      'Garlic-ginger paste: half garlic and half ginger by weight.',
      'Frying oil: "fill" is what goes in the fryer; only "used" (what the food takes) is in the recipe and its cost.',
      'Try every recipe on 50 people first (quantity / 20) and correct it before approving it.',
    ],
  });
  /** Text that prints correctly: English letters, digits and common signs. */
  const PLAIN = /^[\x20-\x7E\u2013\u2014\u00D7\u00F7\u00B0]*$/;
  function plainText(s, max) { return String(s == null ? '' : s).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max); }

  function guideOf(doc) { return isObj(doc) && isObj(doc.guide) && Array.isArray(doc.guide.rows) ? doc.guide : DEFAULT_GUIDE; }
  /** "180–200 g", "2 pieces", "150 g (all types together)" */
  function guideText(row) {
    const n = v => String(round(v)), amount = row.min === row.max ? n(row.min) : n(row.min) + '–' + n(row.max);
    const unit = row.unit === 'pc' ? (row.max === 1 ? ' piece' : ' pieces') : ' ' + row.unit;
    return amount + unit + (row.note ? ' (' + row.note + ')' : '');
  }
  /** Checks the guide an Admin wrote. @returns {{guide?: {rows, notes}, problem?: string}} */
  function cleanGuide(input) {
    const rows = isObj(input) && Array.isArray(input.rows) ? input.rows : null;
    if (!rows || !rows.length) return { problem: 'Write at least one line of the portion guide.' };
    if (rows.length > MAX_GUIDE) return { problem: 'The portion guide can have at most ' + MAX_GUIDE + ' lines.' };
    const ids = new Set(), out = [];
    let next = rows.reduce((m, r) => Math.max(m, isObj(r) && GUIDE_ROW.test(r.id) ? Number(r.id.slice(1)) : 0), 0) + 1;
    for (const r of rows) {
      const name = plainText(isObj(r) && r.name, MAX_GUIDE_NAME), note = plainText(isObj(r) && r.note, MAX_GUIDE_NAME);
      if (!name) return { problem: 'Every line of the guide needs a name.' };
      if (!PLAIN.test(name + note)) return { problem: '"' + name.slice(0, 40) + '": write it in English letters, so it prints correctly.' };
      const min = Number(r.min), max = r.max === '' || r.max === null || r.max === undefined ? min : Number(r.max);
      if (!(min > 0) || !(max >= min) || max > MAX_QTY) return { problem: name + ': write the portion as a number above 0 (and the highest one not below the lowest).' };
      if (!GUIDE_UNITS[r.unit]) return { problem: name + ': the unit must be g, ml or pc.' };
      let id = GUIDE_ROW.test(r.id) && !ids.has(r.id) ? r.id : null;
      if (!id) { id = 'g' + next; next++; }
      ids.add(id);
      out.push({ id, name, min: round(min), max: round(max), unit: r.unit, note });
    }
    const notes = (isObj(input) && Array.isArray(input.notes) ? input.notes : []).map(n => plainText(n, MAX_GUIDE_NOTE)).filter(Boolean);
    if (notes.length > MAX_GUIDE_NOTES) return { problem: 'The guide can have at most ' + MAX_GUIDE_NOTES + ' notes.' };
    if (notes.some(n => !PLAIN.test(n))) return { problem: 'Write the notes in English letters, so they print correctly.' };
    return { guide: { rows: out, notes } };
  }
  /**
   * Checks the details of a recipe: how it is made, its allergens, its portion, and the material compared
   * with the portion guide. They do not change any cost.
   * @param {{method: string[], allergens: string[], portion: string, check: {g, m}|null}} input
   * @param {{lines: object[]}} recipe  the recipe as it is used now (or its draft)
   * @returns {{info?: object, problem?: string}}
   */
  function cleanInfo(input, recipe, materials, guide) {
    if (!isObj(input)) return { problem: 'The details of the recipe are missing.' };
    const steps = (Array.isArray(input.method) ? input.method : []).map(s => plainText(s, MAX_STEP + 1).replace(/^\d+\s*[.)]\s*/, '')).filter(Boolean);
    if (steps.length > MAX_STEPS) return { problem: 'Write at most ' + MAX_STEPS + ' steps.' };
    if (steps.some(s => s.length > MAX_STEP)) return { problem: 'A step can have at most ' + MAX_STEP + ' characters.' };
    const portion = plainText(input.portion, MAX_PORTION + 1);
    if (portion.length > MAX_PORTION) return { problem: 'The portion can have at most ' + MAX_PORTION + ' characters.' };
    if (!PLAIN.test(steps.join(' ') + portion)) return { problem: 'Write the method and the portion in English letters, so they print correctly.' };
    const given = Array.isArray(input.allergens) ? input.allergens : [];
    if (given.some(a => ALLERGENS.indexOf(a) < 0)) return { problem: 'An allergen is not in the list.' };
    const info = { method: steps, allergens: ALLERGENS.filter(a => given.indexOf(a) >= 0), portion };
    if (isObj(input.check) && (input.check.g || input.check.m)) {
      const row = (guide.rows || []).find(r => r.id === input.check.g), m = own(materials, input.check.m);
      if (!row) return { problem: 'Choose a line of the portion guide.' };
      if (!m || !(recipe.lines || []).some(l => l.m === input.check.m)) return { problem: 'Choose the main material from the materials of this recipe.' };
      if (m.unit !== GUIDE_UNITS[row.unit][0]) return { problem: m.name + ' is counted in ' + m.unit + ', so it cannot be compared with a portion in ' + row.unit + '.' };
      info.check = { g: row.id, m: input.check.m };
    }
    return { info };
  }
  /**
   * How much of its main material a recipe gives one person, next to the portion guide.
   * @returns {{per, unit, row, ok, low, high}|null} null: the recipe is not compared with the guide
   */
  function portionCheck(recipe, materials, guide) {
    const check = recipe && isObj(recipe.info) && recipe.info.check, row = check && (guide.rows || []).find(r => r.id === check.g), m = check && own(materials, check.m);
    if (!row || !m || !GUIDE_UNITS[row.unit] || m.unit !== GUIDE_UNITS[row.unit][0] || !positive(recipe.yield)) return null;
    const total = (recipe.lines || []).filter(l => l.m === check.m).reduce((s, l) => s + l.q * unitSize(m, l.u), 0);
    const per = round(Math.round(total * GUIDE_UNITS[row.unit][1] / recipe.yield * 10) / 10);
    const low = per < row.min * (1 - PORTION_SLACK), high = per > row.max * (1 + PORTION_SLACK);
    return { per, unit: row.unit, row, ok: !low && !high, low, high };
  }

  // ------------------------------------------------------------------ the old Kitchen Costing Console
  /**
   * Reads a backup file of the desktop program ("Export backup").
   * A price per can or packet is turned into a price per kg when the name or unit says the size, so
   * recipes written in kg are costed correctly (the old program multiplied kg by the price of a packet).
   * A recipe that was never finished (empty, or a material without a quantity) is left out: its cost would be wrong.
   * @returns {{materials: object[], recipes: object[], notes: string[]}} materials: {name, unit, units, own};
   *   recipes: {name, yield, lines: [{name of the material, q, u}]}
   */
  function readOldProgram(file) {
    if (!isObj(file) || !Array.isArray(file.prices) || !isObj(file.recipes)) return null;
    const notes = [], materials = [], byName = new Map();
    for (const p of file.prices.slice(0, 2000)) {
      const name = tidy(p && p.name).slice(0, 90);
      if (!name || byName.has(name.toUpperCase())) continue;
      const text = tidy(p.unit), simple = unitName(text), pack = parsePack(text), inName = sizeInName(name);
      const price = positive(p.packQty) ? positive(p.packPrice) / positive(p.packQty) : 0;
      const m = { name, unit: simple || 'kg', units: [], own: price };
      const size = pack && pack.unit !== 'pc' && pack.size !== 1 ? pack : ['kg', 'ltr'].includes(simple) ? null : inName;
      if (size) { m.unit = size.unit; m.units = [{ name: simple, size: size.size }]; m.own = price / size.size; }
      m.own = round(m.own);
      materials.push(m);
      byName.set(name.toUpperCase(), m);
    }
    const recipes = [], order = Object.keys(file.recipes).slice(0, 3000), names = new Set();
    for (const raw of order) {
      const name = Menu.cleanName(raw), list = Array.isArray(file.recipes[raw]) ? file.recipes[raw] : [];
      if (!name || Menu.nameProblem(name) || names.has(name)) { notes.push((name || '(no name)').slice(0, 60) + ': this recipe is there twice or its name cannot be used'); continue; }
      names.add(name);
      const open = list.filter(x => !positive(x && x.qty)).length;
      if (!list.length || open) { notes.push(name + ': not brought in, ' + (open ? open + (open === 1 ? ' material has' : ' materials have') + ' no quantity' : 'it is empty')); continue; }
      const lines = [];
      for (const x of list.slice(0, MAX_LINES)) {
        const m = byName.get(tidy(x && x.ing).slice(0, 90).toUpperCase()), q = positive(x && x.qty), u = unitName(x && x.unit);
        if (!m) { notes.push(name + ': "' + tidy(x && x.ing).slice(0, 60) + '" has no price line, left out'); continue; }
        if (unitSize(m, u)) { lines.push({ name: m.name, q: round(q), u }); continue; }
        notes.push(name + ': ' + m.name + ' is written in "' + u + '" but its price is per ' + m.unit + '. Taken as ' + m.unit + ', please check');
        lines.push({ name: m.name, q: round(q), u: m.unit });
      }
      if (!lines.length) { notes.push(name + ': not brought in, it has no materials'); continue; }
      recipes.push({ name, yield: Math.min(MAX_YIELD, Math.round(positive(isObj(file.recipeYields) && file.recipeYields[raw])) || 1000), lines });
    }
    return { materials, recipes, notes };
  }

  return {
    MAX_LINES, MAX_PARTS, MAX_YIELD, BUDGET_CAT, parsePack, sizeInName, unitName, unitsOf, unitSize, itemPrice, materialPrice, recipeCost, cleanRecipe, diffRecipe,
    recipeIndex, dishFinder, similarRecipes, calculator, targetOn, c2People, peopleOn, weekSummary, dishList, materialList, suggestItem, readOldProgram, tidy,
    ALLERGENS, GUIDE_UNITS, DEFAULT_GUIDE, guideOf, guideText, cleanGuide, cleanInfo, portionCheck,
  };
});
