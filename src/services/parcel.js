'use strict';
/**
 * Parcel Orders: saves the orders, and puts them next to the people in Camp Management and the people
 * who entered the dining halls (rules: domain/parcel.js). Camp Management and Dining Halls are only read.
 *
 * Each step runs on the newest data, one at a time (DocumentService.applyChange), and is either saved
 * completely or not at all. An order carries the `at` of the order the person was looking at (`was`);
 * if somebody else changed it meanwhile, the step is refused.
 *
 * People move in and out of the camp, so the people of a meal are kept when the meal ends (keepPeople,
 * run every minute by the server): the comparison of a past day never changes by itself.
 */
const crypto = require('crypto');
const Parcel = require('../domain/parcel');
const Camps = require('../domain/camps');
const Dining = require('../domain/dining');
const Scope = require('../domain/camp-scope');
const { cleanOps } = require('../domain/operations');
const { UserError } = require('../domain/apps/common');

const APP_ID = 'parcel';
const MAX_ROWS = 1000, MAX_LINKS = 500;
const LATE_DAYS = 7;       // after the server was off: the people of the last days are still kept, with the time it was done
const LOOK_BACK_DAYS = 14; // "the same as last time" looks this far back

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => (isObj(o) && typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const newId = () => crypto.randomBytes(8).toString('hex');
const set = (p, v) => ({ o: 's', p, v });
const del = p => ({ o: 'd', p });

class NothingToSave extends Error {
  constructor(result) { super('nothing to save'); this.result = result; }
}

class ParcelService {
  /** @param {{documents, camps, scans, live, audit, now?}} deps */
  constructor({ documents, camps, scans, live, audit, now = () => new Date() }) {
    Object.assign(this, { documents, camps, scans, live, audit, now });
  }

  key(campId) { return Camps.docKey(APP_ID, campId); }
  doc(campId) { const k = this.key(campId); return (this.documents.has(k) && this.documents.get(k).doc) || null; }
  diningSettings(campId) {
    const k = Camps.docKey('dining', campId);
    return Dining.settingsOf(this.documents.has(k) ? this.documents.get(k).doc : null);
  }
  /** The halls of Dining Halls with their food categories: [{id, label, off, gone, cats}]; gone: only past scans have it. */
  halls(campId, doc, people) {
    const now = this.diningSettings(campId).halls, all = now.concat(Dining.HALLS.filter(h => !now.some(x => x.id === h.id)).map(h => Object.assign({ gone: true }, h)));
    const cats = Parcel.hallCategories(all, (people && people.categories) || [], doc && doc.halls);
    return all.map(h => ({ id: h.id, label: h.label, off: !!h.off, gone: !!h.gone, cats: cats[h.id] }));
  }
  clock() {
    const at = this.now(), { day, hour, minute } = Dining.localParts(at);
    return { at: at.toISOString(), today: day, minutes: hour * 60 + minute };
  }
  stamp(user) { return { by: user.name || user.username, byUser: user.username, at: this.now().toISOString() }; }

  /** The people in the camp now, or null when Camp Management has no data. */
  people(campId) {
    const { doc } = this.documents.get('camp'), camp = this.camps.get(campId);
    return doc && camp ? Parcel.countPeople(doc, bk => Scope.blockCamp(doc, bk) === camp.name) : null;
  }
  /** The people a meal is compared with: the ones kept when it ended, else the ones in the camp now; null: not known any more. */
  peopleOf(doc, people, day, meal, today) {
    const kept = own(own(own(doc && doc.days, day), 'camp'), meal);
    return kept || (day >= today && people ? { n: people.n, none: people.none } : null);
  }

  /** Saves one step. `build(doc)` returns {ops, result} (or throws a UserError) on the newest data. */
  async save(campId, username, build) {
    const key = this.key(campId), { rev } = this.documents.get(key);
    let result;
    try {
      const saved = await this.documents.applyChange(key, username, rev, current => {
        const doc = isObj(current) ? current : { links: {}, days: {} };
        const step = build(doc);
        result = step.result || {};
        if (!step.ops.length) throw new NothingToSave(result);
        const first = current ? [] : [set(['version'], 1), set(['since'], this.clock().today), set(['links'], {}), set(['days'], {})];
        return cleanOps(first.concat(step.ops), 'markup').ops;
      });
      this.live.broadcast(key, 'change', { rev: saved.rev, by: username, clientId: '' });
      return Object.assign({ rev: saved.rev }, result);
    } catch (err) {
      if (err instanceof NothingToSave) return Object.assign({ rev }, err.result);
      throw err;
    }
  }
  record(campId, user, action, details) { return this.audit.record({ username: user.username, appId: this.key(campId), action, details }); }

  /** The ops that make sure a day (and its part for a meal) exists before something is written in it. */
  openDay(doc, day, part, meal) {
    const d = own(doc.days, day);
    if (!d) return [set(['days', day], { meals: {}, camp: {}, log: [] }), ...(part === 'meals' ? [set(['days', day, 'meals', meal], {})] : [])];
    return part === 'meals' && !own(d.meals, meal) ? [set(['days', day, 'meals', meal], {})] : [];
  }

  // ------------------------------------------------------------------ orders
  /**
   * Catering Supervisor (today and later) or Admin: the orders of one meal.
   * @param {{day, meal, orders: [{key, n: {category: parcels}|null, why, was}]}} body   n null: the order is taken out
   */
  async saveOrders(campId, user, role, { day, meal, orders }) {
    const { today } = this.clock(), problem = Parcel.dayProblem(role, day, today);
    if (problem) throw new UserError(problem, role === 'viewer' ? 403 : 400);
    const theMeal = this.diningSettings(campId).meals.find(m => m.id === meal);
    if (!theMeal) throw new UserError('This meal is not in the settings of Dining Halls.');
    if (!Array.isArray(orders) || !orders.length || orders.length > MAX_ROWS || !orders.every(isObj)) throw new UserError('Change at least one order.');
    if (new Set(orders.map(o => o.key)).size !== orders.length) throw new UserError('A company is in the list twice. Please reload the page.');
    const people = this.people(campId);
    if (!people) throw new UserError('Camp Management has no data yet, so there are no companies.', 409);
    const done = [];
    const result = await this.save(campId, user.username, doc => {
      const ops = this.openDay(doc, day, 'meals', meal), stamp = this.stamp(user), path = ['days', day, 'meals', meal];
      const dayNow = own(doc.days, day), saved = own(dayNow && dayNow.meals, meal) || {}, log = (dayNow && dayNow.log) || [];
      const compared = this.peopleOf(doc, people, day, meal, today);
      const names = new Map(Object.keys(people.n).concat(Object.keys((compared && compared.n) || {})).map(n => [Parcel.key(n), n]));
      let after = log.length ? log[log.length - 1].id : null, at = log.length;
      for (const o of orders) {
        const was = own(saved, o.key), name = names.get(o.key) || (was && was.name);
        if (!name) throw new UserError('A company of this order is not in the camp any more. Please check the list again.', 409);
        if ((o.was || null) !== ((was && was.at) || null)) throw new UserError(`${name}: ${was ? `${was.by} changed this order` : 'this order was taken out'} just now. Please check it, then save again.`, 409);
        let next = null;
        if (o.n !== null) {
          const inCamp = (compared && own(compared.n, name)) || {};
          const { n, problem: bad } = Parcel.cleanParcels(o.n, people.categories.concat(Object.keys(inCamp), Object.keys((was && was.n) || {})));
          if (bad) throw new UserError(`${name}: ${bad}`);
          const why = Parcel.cleanReason(o.why);
          if (compared && Parcel.overOrder(n, inCamp).length && !Parcel.reasonOk(why)) throw new UserError(`${name}: the order is larger than the company. Write the reason.`);
          next = Object.assign({ name, n }, why ? { why } : {}, stamp);
        }
        const bare = x => (x ? JSON.stringify([Object.entries(x.n).sort(), x.why || '']) : '');
        if (bare(was) === bare(next)) continue;
        ops.push(next ? set(path.concat(o.key), next) : del(path.concat(o.key)));
        const record = Object.assign({ id: newId(), meal, name, from: was ? was.n : null, to: next ? next.n : null }, next && next.why ? { why: next.why } : {}, stamp);
        ops.push({ o: 'ai', p: ['days', day, 'log'], v: record, at: at++, after });
        after = record.id;
        done.push(`${name}: ${was ? Parcel.sum(was.n) : '-'} → ${next ? Parcel.sum(next.n) : '-'}`);
      }
      return { ops: done.length ? ops : [], result: { count: done.length } };
    });
    if (done.length) await this.record(campId, user, 'parcel-order', { day, meal: theMeal.name, count: done.length, orders: done.slice(0, 40).join('; ').slice(0, 2000) });
    return result;
  }

  // ------------------------------------------------------------------ Admin
  /** Links names of Dining Halls to companies of the camp: links [{name, to}]; to '' = never compared, null = no link. */
  async linkNames(campId, user, { links }) {
    if (!Array.isArray(links) || !links.length || links.length > MAX_LINKS || !links.every(isObj)) throw new UserError('Choose at least one name.');
    const people = this.people(campId), names = new Map(Object.keys((people && people.n) || {}).map(n => [Parcel.key(n), n])), done = [];
    const result = await this.save(campId, user.username, doc => {
      const ops = [], stamp = this.stamp(user);
      for (const x of links) {
        const name = Parcel.tidy(x.name), k = Parcel.key(name), was = own(doc.links, k);
        if (!name || name.length > 200) throw new UserError('This name is not valid.');
        if (x.to === null) { if (was) { ops.push(del(['links', k])); done.push(`${name}: no link`); } continue; }
        if (typeof x.to !== 'string' || (x.to && !names.has(x.to))) throw new UserError(`${name}: choose a company of the camp.`);
        if (was && was.to === x.to) continue;
        ops.push(set(['links', k], Object.assign({ name, to: x.to, toName: names.get(x.to) || '' }, stamp)));
        done.push(`${name}: ${names.get(x.to) || 'not compared'}`);
      }
      return { ops, result: { count: done.length } };
    });
    if (done.length) await this.record(campId, user, 'parcel-link', { count: done.length, links: done.slice(0, 40).join('; ').slice(0, 2000) });
    return result;
  }

  /** Chooses the food categories that eat in a hall: halls {hall id: [categories]}. */
  async setHalls(campId, user, { halls }) {
    if (!isObj(halls) || !Object.keys(halls).length) throw new UserError('Choose at least one hall.');
    const people = this.people(campId), categories = (people && people.categories) || [], done = [];
    const result = await this.save(campId, user.username, doc => {
      const next = Object.assign({}, doc.halls), list = this.halls(campId, doc, people);
      for (const [id, cats] of Object.entries(halls)) {
        const hall = list.find(h => h.id === id);
        if (!hall) throw new UserError('This hall is not in the settings of Dining Halls.');
        if (!Array.isArray(cats) || new Set(cats).size !== cats.length || !cats.every(c => categories.includes(c) || hall.cats.includes(c))) throw new UserError(`${hall.label}: choose food categories of this camp.`);
        if (own(next, id) && JSON.stringify(next[id]) === JSON.stringify(cats)) continue;
        next[id] = cats;
        done.push(`${hall.label}: ${cats.join(' + ') || 'no food category'}`);
      }
      return { ops: done.length ? [set(['halls'], next)] : [], result: { count: done.length } };
    });
    if (done.length) await this.record(campId, user, 'parcel-halls', { count: done.length, halls: done.join('; ').slice(0, 2000) });
    return result;
  }

  /** Camp Management was corrected after the meal: compares the meal with the people who are in the camp now. */
  async countAgain(campId, user, { day, meal }) {
    const { today, minutes } = this.clock(), m = this.diningSettings(campId).meals.find(x => x.id === meal), people = this.people(campId);
    if (!Parcel.isDay(day) || !m || !people) throw new UserError('Choose a valid day and meal.');
    if (Parcel.phase(m, day, today, minutes) !== 'over') throw new UserError('This meal is not over yet: it already uses the people who are in the camp now.');
    const result = await this.save(campId, user.username, doc => ({ ops: this.openDay(doc, day).concat(set(['days', day, 'camp', meal], Object.assign({ n: people.n, none: people.none }, this.stamp(user)))) }));
    await this.record(campId, user, 'parcel-recount', { day, meal: m.name, people: Object.values(people.n).reduce((n, c) => n + Parcel.sum(c), 0) });
    return result;
  }

  // ------------------------------------------------------------------ keeping the people of a meal
  /** Keeps the people of every meal that is over, in every camp that uses Parcel Orders. @returns {Promise<number>} meals kept */
  async keepPeople() {
    let kept = 0;
    for (const { id } of this.camps.list()) {
      const doc = this.doc(id), people = doc && this.people(id);
      if (!people) continue;
      const { today, minutes, at } = this.clock(), meals = this.diningSettings(id).meals;
      const missing = d => {
        const out = [];
        for (let day = Parcel.addDays(today, -LATE_DAYS); day <= today; day = Parcel.addDays(day, 1)) {
          if (day < d.since) continue;
          for (const m of meals) if (Parcel.phase(m, day, today, minutes) === 'over' && !own(own(own(d.days, day), 'camp'), m.id)) out.push({ day, meal: m.id });
        }
        return out;
      };
      if (!missing(doc).length) continue;
      await this.save(id, 'system', current => {
        const list = missing(current), opened = new Set();
        const ops = [].concat(...list.map(x => {
          const first = opened.has(x.day) ? [] : this.openDay(current, x.day);
          opened.add(x.day);
          return first.concat(set(['days', x.day, 'camp', x.meal], { n: people.n, none: people.none, at }));
        }));
        kept += list.length;
        return { ops };
      });
    }
    return kept;
  }

  // ------------------------------------------------------------------ reading
  /** One meal next to the camp and the dining halls. `entries`: rows of scans.companyMeals for that meal. */
  mealView(doc, people, halls, day, meal, entries, today) {
    return Parcel.compare({
      camp: this.peopleOf(doc, people, day, meal, today), orders: own(own(own(doc && doc.days, day), 'meals'), meal), dining: entries, links: (doc && doc.links) || {},
      halls: Object.fromEntries(halls.map(h => [h.id, h.cats])), categories: (people && people.categories) || [],
    });
  }

  /** Everything the page shows about one day. */
  async day(campId, role, asked) {
    const { at, today, minutes } = this.clock(), day = asked || today;
    if (!Parcel.isDay(day)) throw new UserError('Choose a valid day.');
    const doc = this.doc(campId), people = this.people(campId), meals = this.diningSettings(campId).meals;
    const rows = await this.scans.companyMeals(campId, day, day), d = own(doc && doc.days, day), halls = this.halls(campId, doc, people);
    // a meal that was taken out of the settings is still shown on the days that have it
    const old = [...new Set(Object.keys((d && d.meals) || {}).concat(rows.map(r => r.meal)))].filter(id => !meals.some(m => m.id === id)).map(id => ({ id, name: id, gone: true }));
    return {
      at, today, day, role, since: (doc && doc.since) || null,
      problem: Parcel.dayProblem(role, day, today),
      companies: Object.keys((people && people.n) || {}).map(name => ({ key: Parcel.key(name), name })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })),
      categories: (people && people.categories) || [],
      halls,
      meals: meals.concat(old).map(m => Object.assign({ id: m.id, name: m.name, from: m.from, to: m.to, gone: m.gone }, {
        phase: m.gone ? 'over' : Parcel.phase(m, day, today, minutes),
        kept: own(own(d && d.camp, m.id), 'at') || null, keptBy: own(own(d && d.camp, m.id), 'by') || '',
        last: this.lastOrders(doc, day, m.id),
      }, this.mealView(doc, people, halls, day, m.id, rows.filter(r => r.meal === m.id), today))),
      log: ((d && d.log) || []).slice().reverse(),
    };
  }
  /** The newest day before `day` that has orders for this meal: {day, orders: {key: {category: parcels}}} */
  lastOrders(doc, day, meal) {
    for (let i = 1; i <= LOOK_BACK_DAYS; i++) {
      const before = Parcel.addDays(day, -i), orders = own(own(own(doc && doc.days, before), 'meals'), meal);
      if (orders && Object.keys(orders).length) return { day: before, orders: Object.fromEntries(Object.entries(orders).map(([k, o]) => [k, o.n])) };
    }
    return null;
  }

  /** Every meal of a month (up to today) that has orders, entries or kept people. */
  async month(campId, asked) {
    const { at, today } = this.clock(), month = asked || today.slice(0, 7);
    if (!Parcel.isMonth(month)) throw new UserError('Choose a valid month.');
    const doc = this.doc(campId), people = this.people(campId), meals = this.diningSettings(campId).meals;
    const first = `${month}-01`, end = Parcel.lastDayOf(month), last = end < today ? end : today, list = [], ids = new Set(meals.map(m => m.id));
    const byMeal = new Map(), halls = this.halls(campId, doc, people);
    if (first <= last) for (const r of await this.scans.companyMeals(campId, first, last)) {
      const k = `${r.day} ${r.meal}`;
      if (!byMeal.has(k)) byMeal.set(k, []);
      byMeal.get(k).push(r);
      ids.add(r.meal);
    }
    for (let day = first; day <= last; day = Parcel.addDays(day, 1)) {
      const d = own(doc && doc.days, day) || {};
      Object.keys(d.meals || {}).forEach(id => ids.add(id));
      for (const meal of ids) {
        const entries = byMeal.get(`${day} ${meal}`) || [], orders = own(d.meals, meal);
        if (!entries.length && !(orders && Object.keys(orders).length)) continue;
        const v = this.mealView(doc, people, halls, day, meal, entries, today);
        list.push({ day, meal, campKnown: v.campKnown, other: v.other, rows: v.rows.filter(r => r.parcelTotal || r.dining || r.entered) });
      }
    }
    return { at, today, month, categories: (people && people.categories) || [], meals: [...ids].map(id => ({ id, name: Dining.mealName(id, { meals }) })), list };
  }

  /** Every company name written in Dining Halls (people, the company list and the entries of the last month), for linking. */
  async names(campId) {
    const { today } = this.clock(), doc = this.doc(campId), k = Camps.docKey('dining', campId);
    const dining = (this.documents.has(k) && this.documents.get(k).doc) || {}, out = new Map();
    const add = (name, field, n) => {
      const id = Parcel.key(name);
      if (!id || id === Parcel.OWN_COMPANY) return;
      if (!out.has(id)) out.set(id, { key: id, name: Parcel.tidy(name), people: 0, entries: 0 });
      out.get(id)[field] += n;
    };
    for (const c of Array.isArray(dining.companies) ? dining.companies : []) add(c, 'people', 0);
    for (const p of Array.isArray(dining.people) ? dining.people : []) if (p) add(p.company, 'people', 1);
    for (const r of await this.scans.companyMeals(campId, Parcel.addDays(today, -30), today)) add(r.company, 'entries', r.n);
    for (const l of Object.values((doc && doc.links) || {})) add(l.name, 'people', 0);
    const people = this.people(campId), here = new Set(Object.keys((people && people.n) || {}).map(Parcel.key));
    return {
      companies: Object.keys((people && people.n) || {}).map(name => ({ key: Parcel.key(name), name })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })),
      names: [...out.values()].map(x => Object.assign(x, { same: here.has(x.key), link: own(doc && doc.links, x.key) || null })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })),
    };
  }

  /** Numbers for the portal admin's home page; null until the first order. */
  async numbers(campId) {
    const doc = this.doc(campId), people = doc && this.people(campId);
    if (!people) return null;
    const { today, minutes } = this.clock(), yesterday = Parcel.addDays(today, -1), meals = this.diningSettings(campId).meals;
    const rows = await this.scans.companyMeals(campId, yesterday, today), halls = this.halls(campId, doc, people), below = [], unlinked = new Set(), list = [];
    for (const day of [yesterday, today]) {
      for (const m of meals) {
        const v = this.mealView(doc, people, halls, day, m.id, rows.filter(r => r.day === day && r.meal === m.id), today);
        if (v.totals.below) below.push({ day, meal: m.name, companies: v.totals.below });
        v.other.unlinked.forEach(u => unlinked.add(Parcel.key(u.name)));
        if (day === today) list.push({ id: m.id, name: m.name, phase: Parcel.phase(m, day, today, minutes), parcel: v.totals.parcel, dining: v.totals.dining, entered: v.totals.entered, below: v.totals.below });
      }
    }
    return { today, parcels: list.reduce((n, m) => n + m.parcel, 0), meals: list, below, unlinked: unlinked.size };
  }

  /** Keeps in the activity log who downloaded what. The file itself is made on the page. */
  async recordDownload(campId, user, { format, what, when }) {
    if (!['Excel', 'PDF'].includes(format) || !['day', 'month'].includes(what) || !(what === 'day' ? Parcel.isDay(when) : Parcel.isMonth(when))) throw new UserError('This download is not valid. Please reload the page.');
    await this.record(campId, user, 'parcel-download', { format, what, when });
    return { ok: true };
  }
}

module.exports = { ParcelService };
