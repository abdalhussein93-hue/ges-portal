'use strict';
/**
 * Every step of Menu Costing: recipes (draft, send, approve or return), materials and their prices,
 * dishes and their recipes, the number of C2 people, the import of the old desktop program, recipe
 * details (method, allergens, portion), the portion guide, and replacing recipes from a recipe book.
 *
 * Each step runs on the newest data, one at a time (DocumentService.applyChange), and is either saved
 * completely or not at all. A step on a recipe carries the `ver` the person was looking at; if the
 * recipe changed meanwhile, the step is refused. The Menu and Daily Costing are only read.
 */
const crypto = require('crypto');
const Menu = require('../domain/menu');
const Cost = require('../domain/menu-cost');
const Dining = require('../domain/dining');
const Check = require('../domain/recipe-check');
const { cleanOps } = require('../domain/operations');
const { UserError } = require('../domain/apps/common');

const KEY = 'menucost', MENU = 'menu', DAILY = 'costing', PARCEL = 'parcel';
/** What can be downloaded (see menu-costing-report.js on the page). */
const FILES = ['cost', 'summary', 'recipes', 'materials', 'dishes'], MAX_WEEKS = 6;
const MAX_NOTE = 1000, MAX_LINKS = 1000, MAX_OWN = 100000, MAX_SIZE = 100000, MAX_UNITS = 6;
const MENU_DAYS_BACK = 120; // older menu weeks are not sent to the page
const MAX_IMPORT_RECIPES = 1000;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => (isObj(o) && typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);
const newId = () => crypto.randomBytes(8).toString('hex');
const set = (p, v) => ({ o: 's', p, v });
const del = p => ({ o: 'd', p });
/** The next free id of a list: m1, m2, ... */
function numbering(list, letter) {
  let next = Object.keys(list || {}).reduce((m, id) => Math.max(m, Number(id.slice(1)) || 0), 0) + 1;
  return () => `${letter}${next++}`;
}
const sameName = s => Cost.tidy(s).toUpperCase();

class NothingToSave extends Error {
  constructor(result) { super('nothing to save'); this.result = result; }
}

class MenuCostService {
  /** @param {{documents, live, audit, now?}} deps */
  constructor({ documents, live, audit, now = () => new Date() }) {
    Object.assign(this, { documents, live, audit, now });
  }

  today() { return Dining.localParts(this.now()).day; }
  stamp(user) { return { by: user.name || user.username, byUser: user.username, at: this.now().toISOString() }; }

  /** Saves one step. `build(doc)` returns {ops, result} (or throws a UserError) on the newest data. */
  async save(user, build) {
    let result;
    const { rev } = this.documents.get(KEY);
    try {
      const saved = await this.documents.applyChange(KEY, user.username, rev, current => {
        const doc = isObj(current) ? current : { materials: {}, recipes: {}, dishes: {}, shares: {}, people: {} };
        const step = build(doc);
        result = step.result || {};
        if (!step.ops.length) throw new NothingToSave(result);
        const first = current ? [] : [set(['version'], 1), set(['materials'], {}), set(['recipes'], {}), set(['dishes'], {}), set(['shares'], {}), set(['people'], {})];
        return cleanOps(first.concat(step.ops), 'markup').ops;
      });
      this.live.broadcast(KEY, 'change', { rev: saved.rev, by: user.username, clientId: '' });
      return Object.assign({ rev: saved.rev }, result);
    } catch (err) {
      if (err instanceof NothingToSave) return Object.assign({ rev }, err.result);
      throw err;
    }
  }
  record(user, action, details) { return this.audit.record({ username: user.username, appId: KEY, action, details }); }

  // ------------------------------------------------------------------ what is read from the other systems
  /** Daily Costing's items (food only needs these fields), budget, and the Menu. */
  sources() {
    const daily = this.documents.get(DAILY), menu = this.documents.get(MENU), d = isObj(daily.doc) ? daily.doc : {}, m = isObj(menu.doc) ? menu.doc : {};
    return {
      stamp: `${menu.rev}.${daily.rev}`,
      items: (Array.isArray(d.items) ? d.items : []).filter(isObj).map(i => ({ id: i.id, desc: i.desc || '', pack: i.pack || '', cat: i.cat || '', cost: i.cost, prices: i.prices })),
      budget: { months: Object.fromEntries(Object.entries(isObj(d.budget) && isObj(d.budget.months) ? d.budget.months : {}).filter(x => isObj(x[1])).map(([k, v]) => [k, { cats: v.cats, days: v.days }])) },
      dishes: isObj(m.dishes) ? m.dishes : {},
      weeks: isObj(m.weeks) ? m.weeks : {},
    };
  }
  /** The same for the page, without old weeks and the menu's history. `have`: the stamp the page already has. */
  forPage(have) {
    const s = this.sources();
    if (have === s.stamp) return { stamp: s.stamp, same: true };
    const from = Menu.addDays(this.today(), -MENU_DAYS_BACK), weeks = {};
    for (const [k, w] of Object.entries(s.weeks)) {
      if (w.start < from) continue;
      weeks[k] = { menu: w.menu, start: w.start, rows: w.rows || null };
      if (w.draft) weeks[k].draft = { rows: w.draft.rows, status: w.draft.status };
    }
    return Object.assign(s, { weeks });
  }
  calculator() {
    const { doc } = this.documents.get(KEY), s = this.sources();
    return { doc: isObj(doc) ? doc : {}, sources: s, calc: Cost.calculator(isObj(doc) ? doc : {}, s) };
  }

  /**
   * The cost of a menu week for the person who approves it: before and after its draft.
   * @returns {{ready: boolean, target, before?, after?}} before / after: {average, days: [cost], dishes, unknown: [names]}
   */
  menuWeek({ menu, start }) {
    if (!Menu.menuOf(menu) || !Menu.isWeekStart(start)) throw new UserError('This menu week is not valid.');
    const { doc, sources, calc } = this.calculator();
    const w = own(sources.weeks, Menu.weekKey(menu, start));
    if (!w) throw new UserError('This week is not in the menu any more.', 404);
    if (!isObj(doc.recipes) || !Object.keys(doc.recipes).length) return { ready: false };
    const brief = rows => {
      if (!rows || !rows.length) return null;
      const c = calc.week(menu, rows, start);
      return { average: c.average, days: c.days.map(d => d.cost), dishes: c.dishes, unknown: c.unknown.map(id => Menu.dishName(sources.dishes, id)) };
    };
    const from = !w.rows && w.draft && w.draft.from ? own(sources.weeks, w.draft.from) : null;
    return {
      ready: true, target: Cost.targetOn(sources.budget, menu, start),
      before: brief(w.rows || (from && (from.rows || (from.draft && from.draft.rows)))), after: brief(w.draft && w.draft.rows),
    };
  }

  // ------------------------------------------------------------------ recipes
  recipe(doc, { id, ver }) {
    const r = own(doc.recipes, id);
    if (!r) throw new UserError('This recipe is not in the list any more. The page will show the latest recipes.', 409);
    if (ver !== r.ver) throw new UserError('Someone else changed this recipe just now. The page will show the latest one, please check it.', 409);
    return r;
  }
  logOp(id, r, record) {
    const log = Array.isArray(r.log) ? r.log : [], v = Object.assign({ id: newId() }, record);
    return { o: 'ai', p: ['recipes', id, 'log'], v, at: log.length, after: log.length ? log[log.length - 1].id : null };
  }
  /** A recipe name is used once, whether approved or still a draft. */
  checkName(doc, name, id) {
    const bare = Menu.bareName(name);
    for (const [k, r] of Object.entries(doc.recipes || {})) {
      if (k === id || r.off) continue;
      if ([r.name, r.draft && r.draft.name].some(n => n && Menu.bareName(n) === bare)) throw new UserError(`There is already a recipe "${r.name}".`);
    }
  }

  /** Chef or Admin: keeps a recipe (new when `id` is empty) as a draft. */
  saveRecipe(user, body) {
    return this.save(user, doc => {
      const { recipe, problem } = Cost.cleanRecipe(body, doc.materials);
      if (problem) throw new UserError(problem);
      const draft = Object.assign({}, recipe, { status: 'draft' }, this.stamp(user));
      if (!body.id) {
        this.checkName(doc, recipe.name, null);
        const id = numbering(doc.recipes, 'r')();
        return { ops: [set(['recipes', id], { name: recipe.name, yield: recipe.yield, lines: null, ver: 1, draft, log: [] })], result: { id, ver: 1 } };
      }
      const r = this.recipe(doc, body);
      if (r.draft && r.draft.status === 'submitted') throw new UserError('This recipe is waiting for approval. Take it back first to change it.', 409);
      this.checkName(doc, recipe.name, body.id);
      const bare = x => JSON.stringify([x.name, x.yield, x.lines]);
      if (r.draft ? bare(r.draft) === bare(recipe) : bare(r) === bare(recipe)) return { ops: [], result: { id: body.id, ver: r.ver } };
      const ver = r.ver + 1;
      if (r.lines && bare(r) === bare(recipe)) return { ops: [set(['recipes', body.id, 'ver'], ver), del(['recipes', body.id, 'draft'])], result: { id: body.id, ver } };
      if (r.draft && r.draft.note) Object.assign(draft, { status: r.draft.status, note: r.draft.note });
      return { ops: [set(['recipes', body.id, 'ver'], ver), set(['recipes', body.id, 'draft'], draft)], result: { id: body.id, ver } };
    });
  }

  send(user, body) {
    return this.save(user, doc => {
      const r = this.recipe(doc, body);
      if (!r.draft) throw new UserError('Nothing was changed in this recipe.');
      if (r.draft.status === 'submitted') throw new UserError('This recipe was already sent.', 409);
      const draft = Object.assign({}, r.draft, this.stamp(user), { status: 'submitted' }), ver = r.ver + 1;
      delete draft.note;
      return { ops: [set(['recipes', body.id, 'ver'], ver), set(['recipes', body.id, 'draft'], draft), this.logOp(body.id, r, Object.assign({ what: 'sent' }, this.stamp(user)))], result: { ver } };
    });
  }

  recall(user, body) {
    return this.save(user, doc => {
      const r = this.recipe(doc, body), ver = r.ver + 1;
      if (!r.draft || r.draft.status !== 'submitted') throw new UserError('This recipe is not waiting for approval.', 409);
      return { ops: [set(['recipes', body.id, 'ver'], ver), set(['recipes', body.id, 'draft', 'status'], 'draft'), this.logOp(body.id, r, Object.assign({ what: 'recalled' }, this.stamp(user)))], result: { ver } };
    });
  }

  discard(user, body) {
    return this.save(user, doc => {
      const r = this.recipe(doc, body), ver = r.ver + 1;
      if (!r.draft) throw new UserError('This recipe has no draft.', 409);
      if (r.draft.status === 'submitted') throw new UserError('This recipe is waiting for approval. Take it back first.', 409);
      if (!r.lines) return { ops: [del(['recipes', body.id])], result: { removed: true } };
      return { ops: [set(['recipes', body.id, 'ver'], ver), del(['recipes', body.id, 'draft'])], result: { ver } };
    });
  }

  /** Admin: approves a sent recipe (costs use it from now on) or returns it with the reason. */
  async decide(user, body) {
    const approve = body.approve === true, note = String(body.note || '').trim().slice(0, MAX_NOTE);
    if (!approve && !note) throw new UserError('Write the reason for returning this recipe.');
    let name;
    const result = await this.save(user, doc => {
      const r = this.recipe(doc, body), id = body.id, ver = r.ver + 1, stamp = this.stamp(user);
      if (!r.draft || r.draft.status !== 'submitted') throw new UserError('This recipe is not waiting for approval any more.', 409);
      name = r.draft.name;
      if (!approve) {
        return { ops: [set(['recipes', id, 'ver'], ver), set(['recipes', id, 'draft'], Object.assign({}, r.draft, { status: 'returned', note })), this.logOp(id, r, Object.assign({ what: 'returned', note }, stamp))], result: { ver } };
      }
      // checked again: a material or another recipe may have changed since it was sent
      const { recipe, problem } = Cost.cleanRecipe(r.draft, doc.materials);
      if (problem) throw new UserError(`This recipe cannot be approved: ${problem}`);
      this.checkName(doc, recipe.name, id);
      const calc = Cost.calculator(doc, this.sources()), day = this.today();
      const changes = Cost.diffRecipe(r.lines ? r : null, recipe, doc.materials);
      const cost = { from: r.lines ? calc.recipe(r, day).cost : null, to: calc.recipe(recipe, day).cost };
      return {
        ops: [set(['recipes', id, 'ver'], ver), set(['recipes', id, 'name'], recipe.name), set(['recipes', id, 'yield'], recipe.yield), set(['recipes', id, 'lines'], recipe.lines),
          set(['recipes', id, 'approved'], stamp), del(['recipes', id, 'draft']),
          this.logOp(id, r, Object.assign({ what: 'approved', sentBy: r.draft.by, changes, cost }, note ? { note } : {}, stamp))],
        result: { ver },
      };
    });
    await this.record(user, approve ? 'menucost-approve' : 'menucost-return', { recipe: name });
    return result;
  }

  /** Admin: stops using an approved recipe, or brings it back. It is never deleted. */
  async switchOff(user, body) {
    const off = body.off === true;
    let name;
    const result = await this.save(user, doc => {
      const r = this.recipe(doc, body), ver = r.ver + 1;
      name = r.name;
      if (!r.lines || r.draft) throw new UserError('Finish or delete the draft of this recipe first.');
      if (!!r.off === off) return { ops: [], result: { ver: r.ver } };
      if (!off) this.checkName(doc, r.name, body.id);
      return { ops: [set(['recipes', body.id, 'ver'], ver), off ? set(['recipes', body.id, 'off'], true) : del(['recipes', body.id, 'off']), this.logOp(body.id, r, Object.assign({ what: off ? 'off' : 'on' }, this.stamp(user)))], result: { ver } };
    });
    await this.record(user, 'menucost-recipe', { recipe: name, off });
    return result;
  }

  // ------------------------------------------------------------------ materials and their prices
  /**
   * Chef or Admin: adds a material; Admin: changes one. Only an Admin gives a price or other units,
   * because they change costs. The unit of a material never changes: recipes are counted in it.
   */
  async saveMaterial(user, role, body) {
    const name = Cost.tidy(body.name).slice(0, 90), unit = Cost.unitName(body.unit).slice(0, 30);
    if (!name || Menu.nameProblem(Menu.cleanName(name))) throw new UserError('Enter the name of the material, in English letters.');
    const price = body.own === undefined || body.own === null || body.own === '' ? null : Number(body.own);
    if (price !== null && !(price >= 0 && price <= MAX_OWN)) throw new UserError('The price is not valid.');
    const units = (Array.isArray(body.units) ? body.units : []).map(u => ({ name: Cost.tidy(u && u.name).toLowerCase().slice(0, 30), size: Number(u && u.size) }));
    if (units.length > MAX_UNITS || units.some(u => !u.name || !(u.size > 0 && u.size <= MAX_SIZE)) || new Set(units.map(u => u.name)).size !== units.length) throw new UserError('The other units of this material are not valid.');
    let before = null;
    const result = await this.save(user, doc => {
      const other = Object.entries(doc.materials || {}).find(([k, m]) => k !== body.id && sameName(m.name) === sameName(name));
      if (other) throw new UserError(`"${other[1].name}" is already in the list.`);
      if (!body.id) {
        if (!unit) throw new UserError('Choose the unit.');
        const id = numbering(doc.materials, 'm')(), m = { name, unit, units: role === 'admin' ? units : [] };
        if (role === 'admin' && price) m.own = price;
        return { ops: [set(['materials', id], Object.assign(m, { added: this.stamp(user) }))], result: { id } };
      }
      const m = own(doc.materials, body.id);
      if (!m) throw new UserError('This material is not in the list any more.', 409);
      before = { name: m.name, own: m.own || 0 };
      const inUse = new Set();
      for (const r of Object.values(doc.recipes || {})) for (const v of [r, r.draft]) for (const l of (v && v.lines) || []) if (l.m === body.id) inUse.add(l.u);
      const next = Object.assign({}, m, { name, units });
      if (price) next.own = price; else delete next.own;
      const lost = [...inUse].find(u => !Cost.unitSize(next, u));
      if (lost) throw new UserError(`"${lost}" is used in a recipe, so it cannot be removed.`);
      return { ops: JSON.stringify(next) === JSON.stringify(m) ? [] : [set(['materials', body.id], next)], result: { id: body.id } };
    });
    if (before) await this.record(user, 'menucost-price', { material: name, from: before.own, to: price || 0 });
    return result;
  }

  /** Admin: takes prices from Daily Costing: links [{id, item, size}]; `item` empty removes the link. */
  async linkMaterials(user, { links }) {
    if (!Array.isArray(links) || !links.length || links.length > MAX_LINKS) throw new UserError('Choose at least one material.');
    const items = new Map(this.sources().items.map(i => [i.id, i])), done = [];
    const result = await this.save(user, doc => {
      const ops = [], stamp = this.stamp(user);
      for (const x of links) {
        const m = own(doc.materials, x && x.id);
        if (!m) throw new UserError('A material is not in the list any more.', 409);
        if (!x.item) { if (m.link) { ops.push(del(['materials', x.id, 'link'])); done.push(`${m.name}: none`); } continue; }
        const item = items.get(x.item), size = Number(x.size);
        if (!item) throw new UserError(`${m.name}: this item is not in Daily Costing any more.`, 409);
        if (!(size > 0 && size <= MAX_SIZE)) throw new UserError(`${m.name}: enter how many ${m.unit} the price of "${item.desc}" buys.`);
        ops.push(set(['materials', x.id, 'link'], Object.assign({ item: item.id, size }, stamp)));
        done.push(`${m.name}: ${item.desc} / ${size}`);
      }
      return { ops, result: { count: ops.length } };
    });
    if (done.length) await this.record(user, 'menucost-link', { count: done.length, links: done.slice(0, 40).join('; ').slice(0, 2000) });
    return result;
  }

  // ------------------------------------------------------------------ dishes and people
  /** Admin: which recipes a dish of the menu uses: links [{dish, recipes}]; recipes null: find it by name again. */
  async linkDishes(user, { links }) {
    if (!Array.isArray(links) || !links.length || links.length > MAX_LINKS) throw new UserError('Choose at least one dish.');
    const { dishes } = this.sources(), done = [];
    const result = await this.save(user, doc => {
      const ops = [], stamp = this.stamp(user);
      for (const x of links) {
        if (!isObj(x) || !own(dishes, x.dish)) throw new UserError('A dish is not in the menu any more.', 409);
        const id = Menu.resolveDish(dishes, x.dish), name = Menu.dishName(dishes, id);
        if (x.recipes === null) { if (own(doc.dishes, id)) { ops.push(del(['dishes', id])); done.push(`${name}: by name`); } continue; }
        const list = Array.isArray(x.recipes) ? [...new Set(x.recipes)] : null;
        if (!list || list.length > Cost.MAX_PARTS) throw new UserError(`${name}: choose at most ${Cost.MAX_PARTS} recipes.`);
        for (const r of list) { const y = own(doc.recipes, r); if (!y || !y.lines || y.off) throw new UserError(`${name}: choose approved recipes only.`); }
        ops.push(set(['dishes', id], Object.assign({ r: list }, stamp)));
        done.push(`${name}: ${list.map(r => doc.recipes[r].name).join(' + ') || 'no cost'}`);
      }
      return { ops, result: { count: ops.length } };
    });
    if (done.length) await this.record(user, 'menucost-dish', { count: done.length, links: done.slice(0, 40).join('; ').slice(0, 2000) });
    return result;
  }

  /** Admin: how many of 100 people on a menu take a dish: shares [{dish, p}]; 100: everyone. */
  async setShares(user, { menu, shares }) {
    if (!Menu.menuOf(menu)) throw new UserError('Choose the menu.');
    if (!Array.isArray(shares) || !shares.length || shares.length > MAX_LINKS) throw new UserError('Change at least one percentage.');
    const { dishes } = this.sources(), done = [];
    const result = await this.save(user, doc => {
      const now = Object.assign({}, doc.shares && doc.shares[menu]), stamp = this.stamp(user);
      for (const x of shares) {
        if (!isObj(x) || !own(dishes, x.dish)) throw new UserError('A dish is not in the menu any more.', 409);
        const id = Menu.resolveDish(dishes, x.dish), name = Menu.dishName(dishes, id);
        if (!Number.isInteger(x.p) || x.p < 1 || x.p > 100) throw new UserError(`${name}: enter a whole number from 1 to 100.`);
        if ((own(now, id) ? now[id].p : 100) === x.p) continue;
        now[id] = Object.assign({ p: x.p }, stamp); // 100 is kept too: it wins over the share of a dish joined with this one
        done.push(`${name}: ${x.p}%`);
      }
      return { ops: !done.length ? [] : doc.shares ? [set(['shares', menu], now)] : [set(['shares'], { [menu]: now })], result: { count: done.length } };
    });
    if (done.length) await this.record(user, 'menucost-share', { menu: Menu.menuOf(menu).name, count: done.length, shares: done.slice(0, 40).join('; ').slice(0, 2000) });
    return result;
  }

  /** Admin: how many of the Seniors eat the C2 menu, from a day on. */
  async setPeople(user, { from, n }) {
    const count = Number(n);
    if (!Menu.isDate(from)) throw new UserError('Choose the date.');
    if (n === '' || n === null || !Number.isInteger(count) || count < 0 || count > 100000) throw new UserError('Enter how many people (a whole number).');
    const result = await this.save(user, doc => ({
      ops: [isObj(doc.people) && isObj(doc.people.c2) ? set(['people', 'c2', from], Object.assign({ n: count }, this.stamp(user))) : set(['people'], { c2: { [from]: Object.assign({ n: count }, this.stamp(user)) } })],
    }));
    await this.record(user, 'menucost-people', { from, n: count });
    return result;
  }

  /** Chef or Admin: keeps in the activity log who downloaded costs and prices. The file itself is made on the page. */
  async recordDownload(user, { format, what, menus, weeks, recipe }) {
    const only = (list, ok, max) => Array.isArray(list) && list.length <= max && list.every(ok);
    const good = ['Excel', 'PDF'].includes(format) && only(what, w => FILES.includes(w), FILES.length) && what.length && only(menus, m => Menu.menuOf(m), Menu.MENUS.length) && only(weeks, w => Menu.isWeekStart(w), MAX_WEEKS);
    if (!good) throw new UserError('This download is not valid. Please reload the page.');
    const { doc } = this.documents.get(KEY), r = recipe ? own(doc && doc.recipes, recipe) : null;
    await this.record(user, 'menucost-download', Object.assign({ format, what: what.join(', ') }, r ? { recipe: r.name } : {}, menus.length ? { menus: menus.map(m => Menu.menuOf(m).name).join(', '), weeks: weeks.join(', ') } : {}));
    return { ok: true };
  }

  // ------------------------------------------------------------------ Recipe Check (domain/recipe-check.js)
  /** The period and the source of people, checked. */
  checkPeriod({ from, to, source }) {
    if (!Menu.isDate(from) || !Menu.isDate(to) || from > to) throw new UserError('Choose the first and the last day.');
    if (to > this.today()) throw new UserError('The last day cannot be after today.');
    if (Menu.dayIndex(from, to) >= Check.MAX_DAYS) throw new UserError(`Choose at most ${Check.MAX_DAYS} days.`);
    if (!Check.SOURCES.includes(source)) throw new UserError('Choose where the number of people comes from.');
    return { from, to, source };
  }
  /** What the check reads from the other systems; `mc`: Menu Costing's document. */
  checkData(mc, source) {
    const read = key => (this.documents.has(key) && isObj(this.documents.get(key).doc) ? this.documents.get(key).doc : {});
    const daily = read(DAILY), menu = read(MENU), parcel = read(PARCEL);
    const people = source === 'camp' ? Check.campPeople(parcel) : Check.budgetPeople(mc, daily.budget);
    return { mc, daily, menu, people, since: parcel.since || null };
  }
  /** Chef or Admin: the recipes next to the real use of a period. */
  check(body) {
    const p = this.checkPeriod(body), { doc } = this.documents.get(KEY), data = this.checkData(isObj(doc) ? doc : {}, p.source);
    const result = Check.check(data, p);
    return Object.assign(result, { source: p.source, since: data.since, unknownCategories: data.people.unknown ? [...data.people.unknown] : [],
      limits: { min: Check.MIN_DAYS, close: Check.CLOSE, low: Check.LOW, high: Check.HIGH } });
  }
  /**
   * Admin: turns the factors of the chosen items into recipe drafts waiting for approval. Everything is worked out
   * again here on the newest data; the page only says which items.
   */
  async calibrate(user, body) {
    const p = this.checkPeriod(body), ids = Array.isArray(body.items) ? [...new Set(body.items.filter(x => typeof x === 'string'))] : [];
    if (!ids.length || ids.length > MAX_LINKS) throw new UserError('Choose at least one item.');
    let names = [], busy = [];
    const result = await this.save(user, doc => {
      const r = Check.check(this.checkData(doc, p.source), p);
      if (!r.ready) throw new UserError(`At least ${Check.MIN_DAYS} confirmed days are needed. This period has ${r.counted}.`);
      for (const id of ids) {
        const x = r.items.find(i => i.id === id);
        if (!x || x.status !== 'change') throw new UserError(`${x ? x.desc : 'An item'} has no change to make any more. The page will show the latest figures.`, 409);
      }
      const plan = Check.proposeDrafts(doc, r, ids), stamp = this.stamp(user), ops = [];
      busy = plan.busy;
      if (!plan.drafts.length) throw new UserError(busy.length ? `These recipes already have a draft open, finish it first: ${busy.slice(0, 8).join(', ')}.` : 'There is nothing to change.');
      const source = p.source === 'camp' ? 'Camp Management' : 'the Budget';
      for (const d of plan.drafts) {
        const r0 = doc.recipes[d.id], { recipe, problem } = Cost.cleanRecipe({ name: r0.name, yield: r0.yield, lines: d.lines }, doc.materials);
        if (problem) throw new UserError(`${r0.name}: ${problem}`);
        const note = `Recipe Check ${p.from} to ${p.to}, people from ${source}`;
        ops.push(set(['recipes', d.id, 'ver'], r0.ver + 1),
          set(['recipes', d.id, 'draft'], Object.assign({}, recipe, { status: 'submitted', check: { from: p.from, to: p.to, source: p.source } }, stamp)),
          this.logOp(d.id, r0, Object.assign({ what: 'calibrated', note, changes: Cost.diffRecipe(r0, recipe, doc.materials) }, stamp)));
      }
      names = plan.drafts.map(d => d.name);
      return { ops, result: { count: plan.drafts.length, busy } };
    });
    await this.record(user, 'menucost-calibrate', { from: p.from, to: p.to, source: p.source, items: ids.length, recipes: names.slice(0, 60).join(', ').slice(0, 2000) });
    return result;
  }

  // ------------------------------------------------------------------ the old desktop program
  /** Admin: brings in its backup file. Recipes and materials that are already here are never changed. */
  async importOld(user, { file, fileName }) {
    const old = Cost.readOldProgram(file);
    if (!old || !old.recipes.length) throw new UserError('This is not a backup file of the Kitchen Costing Console (use its "Export backup" button).');
    const result = await this.save(user, doc => {
      const ops = [], stamp = this.stamp(user), counts = { recipes: 0, materials: 0, kept: 0 };
      const nextM = numbering(doc.materials, 'm'), nextR = numbering(doc.recipes, 'r');
      const ids = new Map(Object.entries(doc.materials || {}).map(([id, m]) => [sameName(m.name), { id, m }]));
      for (const x of old.materials) {
        if (ids.has(sameName(x.name))) continue;
        const id = nextM(), m = { name: x.name, unit: x.unit, units: x.units, added: stamp };
        if (x.own) m.own = x.own;
        ids.set(sameName(x.name), { id, m });
        ops.push(set(['materials', id], m));
        counts.materials++;
      }
      const here = new Set([].concat(...Object.values(doc.recipes || {}).map(r => [r.name, r.draft && r.draft.name])).filter(Boolean).map(Menu.bareName));
      for (const x of old.recipes) {
        if (here.has(Menu.bareName(x.name))) { counts.kept++; continue; }
        here.add(Menu.bareName(x.name));
        const lines = x.lines.map((l, i) => {
          const { id, m } = ids.get(sameName(l.name));
          if (!Cost.unitSize(m, l.u)) throw new UserError(`${x.name}: "${m.name}" here has no unit "${l.u}". Add it on the Materials page first.`);
          return { id: `i${i + 1}`, m: id, q: l.q, u: l.u };
        });
        ops.push(set(['recipes', nextR()], { name: x.name, yield: x.yield, lines, approved: stamp, ver: 1, log: [Object.assign({ id: newId(), what: 'imported' }, stamp)] }));
        counts.recipes++;
      }
      return { ops, result: counts };
    });
    await this.record(user, 'menucost-import', { fileName: String(fileName || '').slice(0, 200), recipes: result.recipes, materials: result.materials });
    return result;
  }

  /**
   * Admin: brings in recipes read from an Excel file (the page reads it: recipe-sheet.js).
   *   recipes      [{name, yield, lines: [{name, q, u}]}]   materials by name
   *   newMaterials [{name, unit}]   materials the file adds; any other unknown name is refused
   *   approve      true: the recipes are approved with this import; false: they wait for approval
   * A recipe whose name is already here (approved or a draft) is never changed: it is counted in `kept`.
   */
  async importRecipes(user, { recipes, newMaterials, approve, fileName }) {
    if (!Array.isArray(recipes) || !recipes.length || recipes.length > MAX_IMPORT_RECIPES) throw new UserError('No recipes were found in the file.');
    const adding = Array.isArray(newMaterials) ? newMaterials : [];
    if (adding.length > MAX_IMPORT_RECIPES) throw new UserError('The file has too many new materials.');
    const result = await this.save(user, doc => {
      const ops = [], stamp = this.stamp(user), counts = { recipes: 0, materials: 0, kept: 0 };
      const materials = Object.assign({}, doc.materials || {}), ids = new Map(Object.entries(materials).map(([id, m]) => [sameName(m.name), id]));
      const nextM = numbering(doc.materials, 'm'), nextR = numbering(doc.recipes, 'r');
      for (const x of adding) {
        const name = Cost.tidy(x && x.name).slice(0, 90), unit = Cost.unitName(x && x.unit).slice(0, 30);
        if (!name || Menu.nameProblem(Menu.cleanName(name))) throw new UserError(`"${name}" is not a valid name for a material.`);
        if (ids.has(sameName(name))) continue;
        if (!unit) throw new UserError(`${name}: write its unit.`);
        const id = nextM(), m = { name, unit, units: [], added: stamp };
        materials[id] = m;
        ids.set(sameName(name), id);
        ops.push(set(['materials', id], m));
        counts.materials++;
      }
      const here = new Set([].concat(...Object.values(doc.recipes || {}).filter(r => !r.off).map(r => [r.name, r.draft && r.draft.name])).filter(Boolean).map(Menu.bareName));
      for (const x of recipes) {
        const title = Menu.cleanName(x && x.name) || 'A recipe';
        if (here.has(Menu.bareName(title))) { counts.kept++; continue; }
        const lines = (Array.isArray(x.lines) ? x.lines : []).map((l, i) => {
          const m = ids.get(sameName(l && l.name));
          if (!m) throw new UserError(`${title}: "${Cost.tidy(l && l.name)}" is not a material here.`);
          return { id: `i${i + 1}`, m, q: l.q, u: Cost.unitName(l.u) };
        });
        const { recipe, problem } = Cost.cleanRecipe({ name: x.name, yield: x.yield, lines }, materials);
        if (problem) throw new UserError(`${title}: ${problem}`);
        here.add(Menu.bareName(recipe.name));
        const log = [Object.assign({ id: newId(), what: approve ? 'excel' : 'sent', file: true }, stamp)];
        ops.push(set(['recipes', nextR()], approve
          ? Object.assign({}, recipe, { approved: stamp, ver: 1, log })
          : { name: recipe.name, yield: recipe.yield, lines: null, ver: 1, draft: Object.assign({}, recipe, { status: 'submitted' }, stamp), log }));
        counts.recipes++;
      }
      return { ops, result: counts };
    });
    await this.record(user, 'menucost-import', { fileName: String(fileName || '').slice(0, 200), from: 'excel', approved: approve === true, recipes: result.recipes, materials: result.materials });
    return result;
  }

  // ------------------------------------------------------------------ recipe details and the portion guide
  /**
   * Chef or Admin: how a recipe is made, its allergens and its portion. They change no cost, so they
   * need no approval and the recipe's `ver` stays: a change is kept in its history and the audit.
   */
  async saveInfo(user, body) {
    let name;
    const result = await this.save(user, doc => {
      const r = own(doc.recipes, body.id);
      if (!r) throw new UserError('This recipe is not in the list any more.', 409);
      name = r.name;
      const { info, problem } = Cost.cleanInfo(body, r.draft || r, doc.materials, Cost.guideOf(doc));
      if (problem) throw new UserError(problem);
      if (JSON.stringify(info) === JSON.stringify(r.info || null)) return { ops: [], result: {} };
      return { ops: [set(['recipes', body.id, 'info'], info), this.logOp(body.id, r, Object.assign({ what: 'info' }, this.stamp(user)))], result: {} };
    });
    await this.record(user, 'menucost-info', { recipe: name });
    return result;
  }

  /** Admin: the portions per person that recipes are compared with. */
  async saveGuide(user, body) {
    const { guide, problem } = Cost.cleanGuide(body);
    if (problem) throw new UserError(problem);
    const result = await this.save(user, doc => {
      if (JSON.stringify(Cost.guideOf(doc)) === JSON.stringify(guide)) return { ops: [], result: {} };
      return { ops: [set(['guide'], Object.assign({}, guide, this.stamp(user)))], result: {} };
    });
    await this.record(user, 'menucost-guide', { lines: guide.rows.length, notes: guide.notes.length });
    return result;
  }

  /**
   * Admin: puts the recipes of a recipe book (recipe-book.js on the page) in place of old recipes, in one step.
   *   recipes    [{name, yield, lines: [{name, q, u}], info: {method, allergens, portion, check: {g, name}|null}, share}]
   *   materials  every material of the file: [{name, m}] one that is here already (its id), or
   *              [{name, unit, item?, size?}] a new one, with the Daily Costing item that gives its price
   *   off        [{id, by}] old recipes that stop being used, and the name of the new recipe that replaces each
   * The new recipes are approved. Old recipes are switched off, never deleted, and a dish linked to one is
   * linked to the recipe that replaces it. A dish of the Labour menu that uses a new recipe and has no share
   * of its own gets the share of the recipe (80: those who eat meat and eggs). Daily Costing and the Menu are only read.
   */
  async replaceRecipes(user, { recipes, materials, off, fileName }) {
    if (!Array.isArray(recipes) || !recipes.length || recipes.length > MAX_IMPORT_RECIPES) throw new UserError('No recipes were found in the file.');
    if (!Array.isArray(materials) || !materials.length || materials.length > MAX_IMPORT_RECIPES) throw new UserError('The materials of the file are missing.');
    const stopping = Array.isArray(off) ? off : [];
    if (stopping.length > MAX_IMPORT_RECIPES) throw new UserError('Too many old recipes were chosen.');
    const src = this.sources(), items = new Map(src.items.map(i => [i.id, i])), file = String(fileName || '').slice(0, 200);
    const result = await this.save(user, doc => {
      const stamp = this.stamp(user), ops = [], counts = { recipes: 0, off: 0, materials: 0, linked: 0, dishes: 0, shares: 0 };
      const all = Object.assign({}, doc.materials || {}), guide = Cost.guideOf(doc);
      const nextM = numbering(doc.materials, 'm'), nextR = numbering(doc.recipes, 'r');

      // 1. every material of the file: one that is here, or a new one with its Daily Costing item
      const ofFile = new Map();
      for (const x of materials) {
        const key = sameName(x && x.name);
        if (!key || ofFile.has(key)) throw new UserError('A material of the file has no name or is there twice.');
        if (x.m) {
          if (!own(all, x.m)) throw new UserError(`${Cost.tidy(x.name)}: the material chosen for it is not in the list any more.`, 409);
          ofFile.set(key, x.m);
          continue;
        }
        const name = Cost.tidy(x.name).slice(0, 90), unit = Cost.unitName(x.unit).slice(0, 30);
        if (!name || Menu.nameProblem(Menu.cleanName(name))) throw new UserError(`"${name}" is not a valid name for a material.`);
        if (!unit) throw new UserError(`${name}: write its unit.`);
        const here = Object.keys(all).find(id => sameName(all[id].name) === sameName(name));
        if (here) throw new UserError(`${name} is already a material here: choose it instead of a new one.`, 409);
        const m = { name, unit, units: [], added: stamp };
        if (x.item) {
          const item = items.get(x.item), size = Number(x.size);
          if (!item) throw new UserError(`${name}: its item is not in Daily Costing any more.`, 409);
          if (!(size > 0 && size <= MAX_SIZE)) throw new UserError(`${name}: enter how many ${unit} the price of "${item.desc}" buys.`);
          m.link = Object.assign({ item: item.id, size }, stamp);
          counts.linked++;
        }
        const id = nextM();
        all[id] = m;
        ofFile.set(key, id);
        ops.push(set(['materials', id], m));
        counts.materials++;
      }

      // 2. the old recipes that stop being used
      const stops = new Map(); // old id -> bare name of the recipe that replaces it
      for (const o of stopping) {
        const r = own(doc.recipes, o && o.id);
        if (!r) throw new UserError('An old recipe is not in the list any more. Choose the file again.', 409);
        if (r.draft) throw new UserError(`${r.name} has a draft (${r.draft.status === 'submitted' ? 'waiting for approval' : 'not sent'}). Approve or delete it first.`, 409);
        if (!r.off) stops.set(o.id, Menu.bareName(Menu.cleanName(o.by)));
      }
      const used = new Map();
      for (const [id, r] of Object.entries(doc.recipes || {})) {
        if (r.off || stops.has(id)) continue;
        for (const n of [r.name, r.draft && r.draft.name]) if (n) used.set(Menu.bareName(n), r.name);
      }

      // 3. the new recipes, approved, with their details
      const fresh = new Map(), names = new Map(), shareOf = new Map();
      for (const x of recipes) {
        const title = Menu.cleanName(x && x.name) || 'A recipe';
        const lines = (Array.isArray(x.lines) ? x.lines : []).map((l, i) => {
          const m = ofFile.get(sameName(l && l.name));
          if (!m) throw new UserError(`${title}: "${Cost.tidy(l && l.name)}" is not in the materials of the file.`);
          return { id: `i${i + 1}`, m, q: l.q, u: Cost.unitName(l.u) };
        });
        const { recipe, problem } = Cost.cleanRecipe({ name: x.name, yield: x.yield, lines }, all);
        if (problem) throw new UserError(`${title}: ${problem}`);
        const bare = Menu.bareName(recipe.name);
        if (fresh.has(bare)) throw new UserError(`${recipe.name} is in the file twice.`);
        if (used.has(bare)) throw new UserError(`There is already a recipe "${used.get(bare)}". Tick it to be replaced, or rename the new one.`, 409);
        const given = isObj(x.info) ? x.info : {}, check = isObj(given.check) && given.check.name ? { g: given.check.g, m: ofFile.get(sameName(given.check.name)) } : null;
        const { info, problem: bad } = Cost.cleanInfo(Object.assign({}, given, { check }), recipe, all, guide);
        if (bad) throw new UserError(`${recipe.name}: ${bad}`);
        const share = x.share === null || x.share === undefined || x.share === '' ? 100 : Number(x.share);
        if (!Number.isInteger(share) || share < 1 || share > 100) throw new UserError(`${recipe.name}: the share must be a whole number from 1 to 100.`);
        const id = nextR();
        ops.push(set(['recipes', id], Object.assign({}, recipe, { info, approved: stamp, ver: 1, log: [Object.assign({ id: newId(), what: 'book', file }, stamp)] })));
        fresh.set(bare, id);
        names.set(id, recipe.name);
        if (share < 100) shareOf.set(id, share);
        counts.recipes++;
      }
      for (const [id, by] of stops) {
        if (!fresh.has(by)) throw new UserError(`${doc.recipes[id].name}: the recipe that replaces it is not in the file.`);
        const r = doc.recipes[id];
        ops.push(set(['recipes', id, 'ver'], r.ver + 1), set(['recipes', id, 'off'], true),
          this.logOp(id, r, Object.assign({ what: 'off', note: `Replaced by ${names.get(fresh.get(by))}${file ? ` (${file})` : ''}` }, stamp)));
        counts.off++;
      }

      // 4. dishes linked to an old recipe use the new one
      const links = new Map();
      for (const [dish, link] of Object.entries(doc.dishes || {})) {
        if (!isObj(link) || !Array.isArray(link.r) || !link.r.some(r => stops.has(r))) continue;
        const r = [...new Set(link.r.map(x => (stops.has(x) ? fresh.get(stops.get(x)) : x)))];
        links.set(dish, r);
        ops.push(set(['dishes', dish], Object.assign({}, link, { r }, stamp)));
        counts.dishes++;
      }

      // 5. shares on the Labour menu, for its dishes from this week on that have none
      if (shareOf.size) {
        const dishes = src.dishes, joined = new Map(), now = Menu.weekStart(this.today());
        for (const id of Object.keys(dishes)) { const to = Menu.resolveDish(dishes, id); if (!joined.has(to)) joined.set(to, []); joined.get(to).push(dishes[id].name); }
        const onMenu = new Set();
        for (const w of Object.values(src.weeks)) {
          if (!isObj(w) || w.menu !== 'labour' || w.start < now) continue;
          for (const row of [].concat(w.rows || [], (w.draft && w.draft.rows) || [])) for (const c of row.d || []) if (c && c !== Menu.JOIN) onMenu.add(Menu.resolveDish(dishes, c));
        }
        const shares = Object.assign({}, doc.shares && doc.shares.labour);
        for (const dish of onMenu) {
          if (own(shares, dish)) continue;
          const link = links.get(dish) || (own(doc.dishes, dish) && doc.dishes[dish].r);
          const r = link ? (link.length === 1 ? link[0] : null) : (joined.get(dish) || []).map(n => fresh.get(Menu.bareName(n))).find(Boolean);
          if (r && shareOf.has(r)) { shares[dish] = Object.assign({ p: shareOf.get(r) }, stamp); counts.shares++; }
        }
        if (counts.shares) ops.push(isObj(doc.shares) ? set(['shares', 'labour'], shares) : set(['shares'], { labour: shares }));
      }
      return { ops, result: counts };
    });
    const done = Object.assign({}, result);
    delete done.rev;
    await this.record(user, 'menucost-replace', Object.assign({ fileName: file }, done));
    return result;
  }

  // ------------------------------------------------------------------ deleting, to start again
  /**
   * Admin: deletes recipes, materials (with their price and link) and the choices made for dishes (which
   * recipes a dish uses, and how many people take it). Each is 'all' or a list of ids.
   *   {recipes, materials, dishes, confirm}   confirm must be "DELETE"
   * A full copy of Menu Costing is stored first (Backups page). Dish names belong to the Menu and stay;
   * Daily Costing and the Menu are only read. A material still used by a recipe that stays is not deleted.
   */
  async remove(user, body) {
    if (!isObj(body) || String(body.confirm || '').trim() !== 'DELETE') throw new UserError('Type DELETE to confirm.');
    const pick = (v, what) => {
      if (v === 'all') return 'all';
      if (v === undefined || v === null) return [];
      if (!Array.isArray(v) || v.length > MAX_IMPORT_RECIPES * 4 || v.some(x => typeof x !== 'string')) throw new UserError(`The ${what} to delete are not valid.`);
      return [...new Set(v)];
    };
    const want = { recipes: pick(body.recipes, 'recipes'), materials: pick(body.materials, 'materials'), dishes: pick(body.dishes, 'dishes') };
    const names = { recipes: [], materials: [] };
    const plan = doc => {
      const recipes = doc.recipes || {}, materials = doc.materials || {}, links = doc.dishes || {}, shares = isObj(doc.shares) ? doc.shares : {};
      const ids = (kind, list) => {
        if (want[kind] === 'all') return Object.keys(list);
        for (const id of want[kind]) if (!own(list, id)) throw new UserError(`Something you ticked is not in the list any more. Open the page again.`, 409);
        return want[kind];
      };
      const rIds = ids('recipes', recipes), mIds = ids('materials', materials), gone = new Set(rIds);
      const dishIds = want.dishes === 'all' ? [...new Set(Object.keys(links).concat(...Object.values(shares).filter(isObj).map(Object.keys)))] : want.dishes;
      const ops = [], counts = { recipes: rIds.length, materials: mIds.length, dishes: 0, shares: 0, unlinked: 0 };
      // a material that a recipe still uses stays, so no recipe loses a line without being told
      const goneM = new Set(mIds);
      for (const [id, r] of Object.entries(recipes)) {
        if (gone.has(id)) continue;
        const l = [].concat(r.lines || [], (r.draft && r.draft.lines) || []).find(x => goneM.has(x.m));
        if (l) throw new UserError(`${materials[l.m].name} is used by the recipe ${r.name}. Delete that recipe too, or take the material out of it first.`, 409);
      }
      if (want.recipes === 'all') { if (rIds.length) ops.push(set(['recipes'], {})); } else rIds.forEach(id => ops.push(del(['recipes', id])));
      if (want.materials === 'all') { if (mIds.length) ops.push(set(['materials'], {})); } else mIds.forEach(id => ops.push(del(['materials', id])));
      // the choices for dishes
      const dropped = new Set(dishIds);
      if (want.dishes === 'all') {
        counts.dishes = Object.keys(links).length;
        counts.shares = Object.values(shares).filter(isObj).reduce((n, s) => n + Object.keys(s).length, 0);
        if (counts.dishes) ops.push(set(['dishes'], {}));
        if (Object.keys(shares).length) ops.push(set(['shares'], {}));
      } else {
        for (const id of dishIds) {
          if (own(links, id)) { ops.push(del(['dishes', id])); counts.dishes++; }
          for (const [menu, s] of Object.entries(shares)) if (isObj(s) && own(s, id)) { ops.push(del(['shares', menu, id])); counts.shares++; }
        }
      }
      // a dish that keeps its choice but loses a recipe: without the deleted ones, or found by its name again
      if (gone.size) {
        for (const [dish, link] of Object.entries(links)) {
          if (dropped.has(dish) || !isObj(link) || !Array.isArray(link.r) || !link.r.some(r => gone.has(r))) continue;
          const r = link.r.filter(x => !gone.has(x));
          ops.push(r.length ? set(['dishes', dish], Object.assign({}, link, { r }, this.stamp(user))) : del(['dishes', dish]));
          counts.unlinked++;
        }
      }
      if (!ops.length) throw new UserError('Tick what to delete first.');
      names.recipes = rIds.map(id => recipes[id].name);
      names.materials = mIds.map(id => materials[id].name);
      return { ops, counts };
    };
    const now = this.documents.get(KEY).doc;
    plan(isObj(now) ? now : {}); // refuse before a copy is made
    const what = ['recipes', 'materials', 'dishes'].filter(k => want[k] === 'all' || want[k].length).join(', ');
    const copy = await this.documents.snapshotNow(KEY, user.username, `Before delete in Menu Costing: ${what}`);
    const result = await this.save(user, doc => { const p = plan(doc); return { ops: p.ops, result: Object.assign({ backup: copy.id }, p.counts) }; });
    const list = n => (n.length > 60 ? n.slice(0, 60).join(', ') + ` and ${n.length - 60} more` : n.join(', '));
    const done = Object.assign({}, result);
    delete done.rev;
    await this.record(user, 'menucost-delete', Object.assign(done, { all: ['recipes', 'materials', 'dishes'].filter(k => want[k] === 'all').join(', ') || 'no',
      recipeNames: list(names.recipes), materialNames: list(names.materials) }));
    return result;
  }
}

/** Numbers for the portal admin's home page. `day`: today in camp time. */
function menuCostNumbers(doc, menuDoc, dailyDoc, day) {
  if (!isObj(doc) || !isObj(doc.recipes) || !Object.keys(doc.recipes).length) return null;
  const dishes = (menuDoc && menuDoc.dishes) || {}, weeks = (menuDoc && menuDoc.weeks) || {}, budget = dailyDoc && dailyDoc.budget;
  const calc = Cost.calculator(doc, { dishes, items: (dailyDoc && dailyDoc.items) || [] }), start = Menu.weekStart(day), unknown = new Set();
  const menus = Menu.MENUS.map(m => {
    const w = weeks[Menu.weekKey(m.id, start)];
    if (!w || !w.rows) return null;
    const c = calc.week(m.id, w.rows, start);
    c.unknown.forEach(id => unknown.add(id));
    return { name: m.name, average: c.average, target: Cost.targetOn(budget, m.id, day), gaps: c.gaps, dishes: c.dishes };
  }).filter(Boolean);
  return { recipes: Object.values(doc.recipes).filter(r => r.lines && !r.off).length, waiting: Object.values(doc.recipes).filter(r => r.draft && r.draft.status === 'submitted').length, unknown: unknown.size, menus };
}

module.exports = { MenuCostService, menuCostNumbers };
