'use strict';
/**
 * Every step of the weekly menus: draft, send, approve or return, next month, Excel import, dish names.
 *
 * Each step runs on the newest data, one at a time (DocumentService.applyChange), and is either saved
 * completely or not at all. A step on a week carries the `ver` the person was looking at: if the week
 * changed meanwhile, the step is refused, so nobody approves or overwrites something they have not seen.
 */
const crypto = require('crypto');
const Menu = require('../domain/menu');
const Dining = require('../domain/dining');
const { cleanOps } = require('../domain/operations');
const { UserError } = require('../domain/apps/common');

const KEY = 'menu';
const MAX_NOTE = 1000;
const MAX_IMPORT_WEEKS = 80;
const MONTHS_AHEAD = 3;
const NEXT_SOON_DAYS = 3; // from Wednesday the home page warns when next week is not approved

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const newId = () => crypto.randomBytes(8).toString('hex');
const set = (p, v) => ({ o: 's', p, v });
const del = p => ({ o: 'd', p });

/**
 * Only an Admin marks the main courses (MenuService.setMain), so a saved draft keeps the marks the
 * lines have here, whatever the browser sent. A new line has none.
 */
function keepMains(rows, saved) {
  const had = new Map((Array.isArray(saved) ? saved : []).map(r => [r.id, r.main]));
  for (const r of rows) {
    const main = had.get(r.id);
    if (Menu.isMainValue(main)) r.main = main; else delete r.main;
  }
  return rows;
}

class NothingToSave extends Error {
  constructor(result) { super('nothing to save'); this.result = result; }
}

/** Gives names their dish ids; names not seen before become new dishes. */
class DishBook {
  constructor(doc) {
    this.dishes = isObj(doc.dishes) ? doc.dishes : {};
    this.index = Menu.dishIndex(this.dishes);
    this.next = Object.keys(this.dishes).reduce((m, id) => Math.max(m, Number(id.slice(1)) || 0), 0) + 1;
    this.added = {};
  }
  idOf(name) {
    if (!this.index.has(name)) {
      const id = `d${this.next++}`;
      this.index.set(name, id);
      this.added[id] = { name };
    }
    return this.index.get(name);
  }
  rows(textRows) {
    return textRows.map(r => Object.assign({ id: r.id, meal: r.meal, label: r.label, d: r.d.map(c => (c === Menu.JOIN ? c : c ? this.idOf(c) : null)) },
      Menu.isMainValue(r.main) ? { main: r.main } : {}));
  }
  ops() { return Object.entries(this.added).map(([id, v]) => set(['dishes', id], v)); }
  all() { return Object.assign({}, this.dishes, this.added); }
}

class MenuService {
  /** @param {{documents, live, audit, now?}} deps */
  constructor({ documents, live, audit, now = () => new Date() }) {
    Object.assign(this, { documents, live, audit, now });
  }

  today() { return Dining.localParts(this.now()).day; }
  stamp(user) { return { by: user.name || user.username, byUser: user.username, at: this.now().toISOString() }; }

  /**
   * Saves one step. `build(doc)` returns {ops, result} (or throws a UserError) on the newest data.
   * @returns {Promise<object>} result + {rev}
   */
  async save(user, build) {
    let result;
    const { rev } = this.documents.get(KEY);
    try {
      const saved = await this.documents.applyChange(KEY, user.username, rev, current => {
        const doc = isObj(current) ? current : { dishes: {}, weeks: {} };
        const step = build(doc);
        result = step.result || {};
        if (!step.ops.length) throw new NothingToSave(result);
        const first = current ? [] : [set(['version'], 1), set(['dishes'], {}), set(['apart'], []), set(['weeks'], {})];
        return cleanOps(first.concat(step.ops), 'markup').ops;
      });
      this.live.broadcast(KEY, 'change', { rev: saved.rev, by: user.username, clientId: '' });
      return Object.assign({ rev: saved.rev }, result);
    } catch (err) {
      if (err instanceof NothingToSave) return Object.assign({ rev }, err.result);
      throw err;
    }
  }

  /** The week a step is about, checked against what the person saw. */
  week(doc, { menu, start, ver }) {
    if (!Menu.menuOf(menu) || !Menu.isWeekStart(start)) throw new UserError('This menu week is not valid.');
    const key = Menu.weekKey(menu, start);
    const week = isObj(doc.weeks) && Object.prototype.hasOwnProperty.call(doc.weeks, key) ? doc.weeks[key] : null;
    if (!week) throw new UserError('This week is not in the menu any more. The page will show the latest menu.', 409);
    if (ver !== week.ver) throw new UserError('Someone else changed this week just now. The page will show the latest menu, please check it.', 409);
    return { key, week, label: `${Menu.menuOf(menu).name}, ${Menu.weekText(start)}` };
  }

  /** The version a draft is compared with: the approved menu, or the week a new one was copied from. */
  baseRows(doc, week) {
    if (week.rows) return week.rows;
    const from = week.draft && week.draft.from && doc.weeks[week.draft.from];
    return from ? from.rows || (from.draft && from.draft.rows) || [] : [];
  }
  changes(doc, week, dishes = doc.dishes) { return Menu.diffRows(Menu.toText(this.baseRows(doc, week), dishes), Menu.toText(week.draft.rows, dishes)); }
  logOp(key, week, record) {
    const log = Array.isArray(week.log) ? week.log : [];
    const v = Object.assign({ id: newId() }, record);
    return Array.isArray(week.log) ? { o: 'ai', p: ['weeks', key, 'log'], v, at: log.length, after: log.length ? log[log.length - 1].id : null }
      : set(['weeks', key, 'log'], [v]);
  }

  /** Chef or Admin: keeps the week being edited as a draft. `rows` are text rows. */
  saveDraft(user, role, body) {
    const { rows, problem } = Menu.cleanRows(body.rows);
    if (problem) throw new UserError(problem);
    return this.save(user, doc => {
      const { key, week } = this.week(doc, body);
      if (role !== 'admin' && Menu.addDays(week.start, 6) < this.today()) throw new UserError('This week has already passed, so only an Admin can change it.', 403);
      if (week.draft && week.draft.status === 'submitted') throw new UserError('This week is waiting for approval. Take it back first to change it.', 409);
      keepMains(rows, (week.draft && week.draft.rows) || this.baseRows(doc, week));
      const book = new DishBook(doc);
      const withIds = book.rows(rows);
      const dishes = book.all();
      const same = (a) => Menu.sameRows(Menu.toText(a, dishes), rows);
      const ver = week.ver + 1;
      const draft = week.draft || null;
      if (draft ? same(draft.rows) : same(week.rows)) return { ops: [], result: { ver: week.ver } };
      if (week.rows && same(week.rows)) { // everything was put back: there is no draft any more
        return { ops: [set(['weeks', key, 'ver'], ver), del(['weeks', key, 'draft'])], result: { ver } };
      }
      const next = Object.assign({ rows: withIds, status: draft ? draft.status : 'draft' },
        draft && draft.note ? { note: draft.note } : {}, draft && draft.from ? { from: draft.from } : {}, this.stamp(user));
      return { ops: book.ops().concat(set(['weeks', key, 'ver'], ver), set(['weeks', key, 'draft'], next)), result: { ver } };
    });
  }

  /** Chef or Admin: sends the draft to the Admin. */
  send(user, body) {
    return this.save(user, doc => {
      const { key, week } = this.week(doc, body);
      if (!week.draft) throw new UserError('Nothing was changed in this week.');
      if (week.draft.status === 'submitted') throw new UserError('This week was already sent.', 409);
      if (!week.draft.rows.some(r => r.d.some(c => c && c !== Menu.JOIN))) throw new UserError('This week has no dishes yet.');
      const draft = Object.assign({}, week.draft, this.stamp(user), { status: 'submitted' });
      delete draft.note;
      const ver = week.ver + 1;
      return {
        ops: [set(['weeks', key, 'ver'], ver), set(['weeks', key, 'draft'], draft), this.logOp(key, week, Object.assign({ what: 'sent', count: this.changes(doc, week).length }, this.stamp(user)))],
        result: { ver },
      };
    });
  }

  /** Chef or Admin: takes a sent week back to change it again. */
  recall(user, body) {
    return this.save(user, doc => {
      const { key, week } = this.week(doc, body);
      if (!week.draft || week.draft.status !== 'submitted') throw new UserError('This week is not waiting for approval.', 409);
      const ver = week.ver + 1;
      return {
        ops: [set(['weeks', key, 'ver'], ver), set(['weeks', key, 'draft', 'status'], 'draft'), this.logOp(key, week, Object.assign({ what: 'recalled' }, this.stamp(user)))],
        result: { ver },
      };
    });
  }

  /** Chef or Admin: drops a draft. A new week that was never approved disappears (it can be made again). */
  discard(user, body) {
    return this.save(user, doc => {
      const { key, week } = this.week(doc, body);
      if (!week.draft) throw new UserError('This week has no draft.', 409);
      if (week.draft.status === 'submitted') throw new UserError('This week is waiting for approval. Take it back first.', 409);
      if (!week.rows) return { ops: [del(['weeks', key])], result: { removed: true } };
      const ver = week.ver + 1;
      return { ops: [set(['weeks', key, 'ver'], ver), del(['weeks', key, 'draft'])], result: { ver } };
    });
  }

  /** Admin: approves a sent week (it becomes the menu everyone sees) or returns it with the reason. */
  async decide(user, body) {
    const approve = body.approve === true;
    const note = String(body.note || '').trim().slice(0, MAX_NOTE);
    if (!approve && !note) throw new UserError('Write the reason for returning this week.');
    let label;
    const r = await this.save(user, doc => {
      const found = this.week(doc, body);
      const { key, week } = found;
      label = found.label;
      if (!week.draft || week.draft.status !== 'submitted') throw new UserError('This week is not waiting for approval any more.', 409);
      const ver = week.ver + 1, stamp = this.stamp(user);
      if (!approve) {
        return {
          ops: [set(['weeks', key, 'ver'], ver), set(['weeks', key, 'draft'], Object.assign({}, week.draft, { status: 'returned', note })),
            this.logOp(key, week, Object.assign({ what: 'returned', note }, stamp))],
          result: { ver },
        };
      }
      const changes = this.changes(doc, week);
      return {
        ops: [set(['weeks', key, 'ver'], ver), set(['weeks', key, 'rows'], week.draft.rows), set(['weeks', key, 'approved'], stamp), del(['weeks', key, 'draft']),
          this.logOp(key, week, Object.assign({ what: 'approved', sentBy: week.draft.by, isNew: !week.rows, changes }, note ? { note } : {}, stamp))],
        result: { ver, count: changes.length },
      };
    });
    await this.audit.record({ username: user.username, appId: KEY, action: approve ? 'menu-approve' : 'menu-return', details: { week: label } });
    return r;
  }

  /**
   * Admin: marks a lunch or dinner line as a main course of a cuisine, or `main: ''` takes the mark off
   * (the line follows its name again), or 'none' (not a main course, whatever its name says).
   * It changes how the menu is shown, not its dishes, so it needs no approval: the approved menu and
   * the draft both get it. `ahead: true` marks the same line (same id and meal) in the later weeks of
   * this menu too; weeks made by "Make next month" copy their lines, so they keep it.
   */
  async setMain(user, body) {
    const main = body.main === '' || body.main == null ? '' : body.main;
    if (main && !Menu.isMainValue(main)) throw new UserError('Choose Continental, Italian, Arabic or Indian.');
    let label, weeks = 0;
    const r = await this.save(user, doc => {
      const found = this.week(doc, body);
      label = found.label;
      const line = (found.week.draft && found.week.draft.rows || []).concat(found.week.rows || []).find(x => x.id === body.row);
      if (!line) throw new UserError('This line is not in the week any more. The page will show the latest menu.', 409);
      if (Menu.MAIN_MEALS.indexOf(line.meal) < 0) throw new UserError('Only lunch and dinner lines can be main courses.');
      const ops = [], keys = [found.key];
      let ver = found.week.ver;
      if (body.ahead === true) {
        for (const [key, w] of Object.entries(isObj(doc.weeks) ? doc.weeks : {})) {
          if (key !== found.key && isObj(w) && w.menu === found.week.menu && w.start > found.week.start) keys.push(key);
        }
      }
      for (const key of keys) {
        const w = doc.weeks[key];
        let touched = false;
        for (const part of [['rows'], ['draft', 'rows']]) {
          const list = part.length === 1 ? w.rows : w.draft && w.draft.rows;
          if (!Array.isArray(list)) continue;
          list.forEach((x, i) => {
            if (!x || x.id !== line.id || x.meal !== line.meal || (x.main || '') === main) return;
            ops.push(main ? set(['weeks', key].concat(part, [i, 'main']), main) : del(['weeks', key].concat(part, [i, 'main'])));
            touched = true;
          });
        }
        if (!touched) continue;
        ops.push(set(['weeks', key, 'ver'], w.ver + 1));
        weeks++;
        if (key === found.key) ver = w.ver + 1;
      }
      return { ops, result: { ver, weeks } };
    });
    if (weeks) await this.audit.record({ username: user.username, appId: KEY, action: 'menu-main', details: { week: label, line: String(body.row).slice(0, 40), main: main || 'by its name', weeks } });
    return r;
  }

  /**
   * Chef or Admin: makes the missing weeks of a month as drafts. The menus repeat every two weeks,
   * so each new week starts as a copy of the week 14 days before it. `missing` in the result lists the
   * weeks that have nothing to copy from.
   */
  addMonth(user, { month, menus }) {
    if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new UserError('This month is not valid.');
    const now = this.today().slice(0, 7);
    if (month < now) throw new UserError('This month has already passed.');
    if (month > Menu.addMonths(now, MONTHS_AHEAD)) throw new UserError(`Menus can be made up to ${MONTHS_AHEAD} months ahead.`);
    const wanted = Menu.MENUS.filter(m => Array.isArray(menus) && menus.includes(m.id));
    if (!wanted.length) throw new UserError('Choose at least one menu.');
    return this.save(user, doc => {
      const ops = [], made = {}, missing = [];
      for (const m of wanted) {
        for (const start of Menu.weeksOfMonth(month)) {
          const key = Menu.weekKey(m.id, start);
          if ((isObj(doc.weeks) && doc.weeks[key]) || Menu.addDays(start, 6) < this.today()) continue;
          const from = Menu.weekKey(m.id, Menu.addDays(start, -Menu.ROTATION_DAYS));
          const source = made[from] || (isObj(doc.weeks) && doc.weeks[from]);
          if (!source) { missing.push(`${m.name} ${Menu.dateText(start)}`); continue; }
          made[key] = {
            menu: m.id, start, ver: 1, rows: null, log: [],
            draft: Object.assign({ rows: source.rows || source.draft.rows, status: 'draft', from }, this.stamp(user)),
          };
          ops.push(set(['weeks', key], made[key]));
        }
      }
      if (missing.length && !ops.length) throw new UserError(`There is no menu 14 days before to copy from: ${missing.join(', ')}. Make the month before it first.`);
      return { ops, result: { created: ops.length, missing } };
    });
  }

  /**
   * Admin: brings in weeks read from Excel files. A new week is approved directly; a week that is
   * already here and different becomes a draft to approve; nothing is overwritten.
   */
  async importWeeks(user, { weeks, fileName }) {
    if (!Array.isArray(weeks) || !weeks.length || weeks.length > MAX_IMPORT_WEEKS) throw new UserError('No menu weeks were found in the file.');
    const clean = weeks.map(w => {
      if (!isObj(w) || !Menu.menuOf(w.menu) || !Menu.isWeekStart(w.start)) throw new UserError('A week in the file is not valid.');
      const { rows, problem } = Menu.cleanRows(w.rows);
      if (problem) throw new UserError(`${Menu.menuOf(w.menu).name}, ${Menu.weekText(w.start)}: ${problem}`);
      if (!rows.length) throw new UserError(`${Menu.menuOf(w.menu).name}, ${Menu.weekText(w.start)} is empty.`);
      return { menu: w.menu, start: w.start, key: Menu.weekKey(w.menu, w.start), rows };
    });
    if (new Set(clean.map(w => w.key)).size !== clean.length) throw new UserError('The same week is in the files twice. Bring in one file at a time.');
    const result = await this.save(user, doc => {
      const book = new DishBook(doc), stamp = this.stamp(user), ops = [];
      const counts = { added: 0, drafts: 0, same: 0, busy: 0 };
      for (const w of clean) {
        const old = isObj(doc.weeks) ? doc.weeks[w.key] : null;
        if (old && old.draft) { counts.busy++; continue; }
        const rows = book.rows(w.rows);
        if (!old) {
          counts.added++;
          ops.push(set(['weeks', w.key], { menu: w.menu, start: w.start, ver: 1, rows, approved: stamp, log: [Object.assign({ id: newId(), what: 'imported' }, stamp)] }));
        } else if (Menu.sameRows(Menu.toText(old.rows, book.all()), Menu.toText(rows, book.all()))) counts.same++;
        else {
          counts.drafts++;
          ops.push(set(['weeks', w.key, 'ver'], old.ver + 1), set(['weeks', w.key, 'draft'], Object.assign({ rows, status: 'draft' }, stamp)));
        }
      }
      return { ops: ops.length ? book.ops().concat(ops) : [], result: Object.assign({ dishes: ops.length ? Object.keys(book.added).length : 0 }, counts) };
    });
    await this.audit.record({ username: user.username, appId: KEY, action: 'menu-import', details: { fileName: String(fileName || '').slice(0, 200), added: result.added, drafts: result.drafts } });
    return result;
  }

  mustDish(doc, id) {
    const d = typeof id === 'string' && isObj(doc.dishes) && Object.prototype.hasOwnProperty.call(doc.dishes, id) ? doc.dishes[id] : null;
    if (!d || d.into) throw new UserError('This dish is not in the list any more.', 409);
    return d;
  }

  /** Admin: corrects the name of a dish everywhere it is used. */
  async renameDish(user, { id, name }) {
    const to = Menu.cleanName(name);
    if (!to || to === Menu.JOIN) throw new UserError('Enter the name of the dish.');
    const bad = Menu.nameProblem(to);
    if (bad) throw new UserError(bad);
    let from;
    const r = await this.save(user, doc => {
      from = this.mustDish(doc, id).name;
      const other = Menu.dishIndex(doc.dishes).get(to);
      if (other && other !== id) throw new UserError(`"${to}" is already another dish. Join the two dishes instead.`);
      return { ops: from === to ? [] : [set(['dishes', id, 'name'], to)] };
    });
    if (from !== to) await this.audit.record({ username: user.username, appId: KEY, action: 'menu-dish', details: { from, to } });
    return r;
  }

  /** Admin: two names are the same dish. `from` shows as `into` everywhere; its name still finds the dish. */
  async mergeDish(user, { from, into }) {
    let names;
    const r = await this.save(user, doc => {
      names = { from: this.mustDish(doc, from).name, to: this.mustDish(doc, into).name };
      if (from === into) throw new UserError('Choose two different dishes.');
      return { ops: [set(['dishes', from, 'into'], into)] };
    });
    await this.audit.record({ username: user.username, appId: KEY, action: 'menu-dish', details: names });
    return r;
  }

  /** Admin: undoes a join; the dish gets its own name back wherever it was not changed since. */
  async splitDish(user, { id }) {
    let names;
    const r = await this.save(user, doc => {
      const d = typeof id === 'string' && isObj(doc.dishes) && Object.prototype.hasOwnProperty.call(doc.dishes, id) ? doc.dishes[id] : null;
      if (!d || !d.into) throw new UserError('This dish is not joined with another one any more.', 409);
      if (Object.values(doc.dishes).some(x => !x.into && x.name === d.name)) throw new UserError(`"${d.name}" is already another dish.`);
      names = { from: Menu.dishName(doc.dishes, id), to: d.name };
      return { ops: [del(['dishes', id, 'into'])] };
    });
    await this.audit.record({ username: user.username, appId: KEY, action: 'menu-dish', details: names });
    return r;
  }

  /** Admin: these similar names are two different dishes; stop asking. */
  keepApart(user, { a, b }) {
    return this.save(user, doc => {
      this.mustDish(doc, a); this.mustDish(doc, b);
      const key = Menu.pairKey(a, b), list = Array.isArray(doc.apart) ? doc.apart : [];
      if (a === b || list.includes(key)) return { ops: [] };
      return { ops: [Array.isArray(doc.apart) ? { o: 'pi', p: ['apart'], v: key, at: list.length } : set(['apart'], [key])] };
    });
  }
}

/** The menu's numbers for the portal admin's home page. `day`: today in camp time. */
function menuNumbers(doc, day) {
  if (!isObj(doc) || !isObj(doc.weeks) || !Object.keys(doc.weeks).length) return null;
  const weeks = Object.values(doc.weeks), thisWeek = Menu.weekStart(day), nextWeek = Menu.addDays(thisWeek, 7);
  const ready = start => Menu.MENUS.filter(m => { const w = doc.weeks[Menu.weekKey(m.id, start)]; return w && w.rows; }).map(m => m.name);
  return {
    waiting: weeks.filter(w => w.draft && w.draft.status === 'submitted').length,
    drafts: weeks.filter(w => w.draft && w.draft.status !== 'submitted').length,
    menus: Menu.MENUS.length,
    thisWeek: ready(thisWeek).length,
    nextWeek: ready(nextWeek).length,
    nextStart: nextWeek,
    nextSoon: Menu.dayIndex(day, nextWeek) <= NEXT_SOON_DAYS,
    nextMissing: Menu.MENUS.map(m => m.name).filter(n => !ready(nextWeek).includes(n)),
  };
}

module.exports = { MenuService, menuNumbers };
