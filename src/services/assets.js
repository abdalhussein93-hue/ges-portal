'use strict';
/**
 * Every step of Assets: items, movements (transfer, receiving, damage), cancelling and retiring,
 * the Setup lists, and the import of the Excel register.
 *
 * Each step runs on the newest data, one at a time (DocumentService.applyChange), and is either saved
 * completely or not at all. A change of an item carries the `ver` the person was looking at; if the
 * item changed meanwhile, the step is refused. Nothing is deleted: items are retired, movements cancelled.
 */
const Assets = require('../domain/assets');
const Dining = require('../domain/dining');
const { cleanOps } = require('../domain/operations');
const { UserError } = require('../domain/apps/common');

const KEY = 'assets';
const MAX_IMPORT_ITEMS = 20000, MAX_IMPORT_MOVES = 50000;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => (isObj(o) && typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);
const set = (p, v) => ({ o: 's', p, v });
/** The next free id of a list: a1, a2, ... */
function numbering(list, letter) {
  let next = Object.keys(list || {}).reduce((m, id) => Math.max(m, Number(id.slice(letter.length)) || 0), 0) + 1;
  return () => `${letter}${next++}`;
}
function emptyDoc() {
  return { version: 1, groups: Assets.DEFAULT.groups.slice(), lists: {}, sites: {}, words: { damageTypes: Assets.DEFAULT.damageTypes.slice(), damageActions: Assets.DEFAULT.damageActions.slice() }, items: {}, moves: {}, counts: {} };
}

class NothingToSave extends Error {
  constructor(result) { super('nothing to save'); this.result = result; }
}

class AssetsService {
  /** @param {{documents, live, audit, now?}} deps */
  constructor({ documents, live, audit, now = () => new Date() }) {
    Object.assign(this, { documents, live, audit, now });
  }

  today() { return Dining.localParts(this.now()).day; }
  stamp(user) { return { by: user.name || user.username, byUser: user.username, at: this.now().toISOString() }; }
  record(user, action, details) { return this.audit.record({ username: user.username, appId: KEY, action, details }); }

  /** Saves one step. `build(doc)` returns {ops, result} (or throws a UserError) on the newest data. */
  async save(user, build) {
    let result;
    const { rev } = this.documents.get(KEY);
    try {
      const saved = await this.documents.applyChange(KEY, user.username, rev, current => {
        const fresh = !isObj(current) || !isObj(current.items);
        const doc = fresh ? emptyDoc() : current;
        const step = build(doc);
        result = step.result || {};
        if (!step.ops.length) throw new NothingToSave(result);
        const first = fresh ? Object.entries(emptyDoc()).map(([k, v]) => set([k], v)) : [];
        return cleanOps(first.concat(step.ops), 'markup').ops;
      });
      this.live.broadcast(KEY, 'change', { rev: saved.rev, by: user.username, clientId: '' });
      return Object.assign({ rev: saved.rev }, result);
    } catch (err) {
      if (err instanceof NothingToSave) return Object.assign({ rev }, err.result);
      throw err;
    }
  }

  // ------------------------------------------------------------------ items
  /**
   * Adds an item ({list, ...fields}, the asset ID is given by the list) or changes one ({id, ver, ...fields}).
   * Only an Admin moves an item to another list or types its asset ID.
   */
  async saveItem(user, role, input) {
    const { item, problem } = Assets.cleanItem(input);
    if (problem) throw new UserError(problem);
    let tagged = '';
    const result = await this.save(user, doc => {
      const id = input.id ? String(input.id) : null, before = id ? own(doc.items, id) : null;
      if (id && !before) throw new UserError('This item is not in the register any more.', 404);
      if (before && Number(input.ver) !== before.ver) throw new UserError('Someone else changed this item meanwhile. It is shown again: please check and save once more.', 409);
      if (before && before.off) throw new UserError('This item is retired. An Admin can bring it back first.', 409);
      if (before && before.verified && item.found !== before.found) throw new UserError(`Qty Found comes from the count of ${before.verified.date}. A new count changes it (Count page).`);
      const listId = input.list !== undefined ? String(input.list) : before && before.list;
      const list = own(doc.lists, listId);
      if (!list || list.off) throw new UserError('Choose the list of the asset.');
      if (before && listId !== before.list && role !== 'admin') throw new UserError('Only an Admin moves an item to another list.', 403);
      let tag = before ? before.tag : '';
      const typed = Assets.cleanTag(input.tag);
      if (typed && typed !== tag) {
        if (role !== 'admin') throw new UserError('Only an Admin changes an asset ID.', 403);
        if (!Assets.TAG.test(typed)) throw new UserError('An asset ID is letters, numbers and - only (GES-KUT-001).');
        tag = typed;
      }
      if (!tag) tag = Assets.nextTag(doc, listId);
      const other = Assets.findTag(doc, tag);
      if (other && other.id !== id) throw new UserError(`The asset ID ${tag} is already used by ${other.v.desc}.`, 409);
      tagged = tag;
      const now = this.stamp(user);
      if (!before) {
        const newId = numbering(doc.items, 'a')();
        return { ops: [set(['items', newId], Object.assign({ list: listId, tag }, item, { added: now, ver: 1 }))], result: { id: newId, tag, ver: 1 } };
      }
      const next = Object.assign({}, before, { list: listId, tag }, item, { ver: before.ver + 1, changed: now });
      const same = Assets.FIELDS.every(f => before[f[0]] === next[f[0]]) && before.list === next.list && before.tag === next.tag;
      return { ops: same ? [] : [set(['items', id], next)], result: { id, tag, ver: same ? before.ver : next.ver } };
    });
    await this.record(user, 'assets-item', { tag: tagged, item: item.desc.slice(0, 120), added: !input.id });
    return result;
  }

  /** Admin: retires an item (it is kept with its history) or brings it back: {id, ver, off, why}. */
  async retireItem(user, { id, ver, off, why }) {
    const reason = Assets.tidy(why, 300);
    if (off && !reason) throw new UserError('Write why this item is retired.');
    let tag = '';
    const result = await this.save(user, doc => {
      const before = own(doc.items, String(id));
      if (!before) throw new UserError('This item is not in the register any more.', 404);
      if (Number(ver) !== before.ver) throw new UserError('Someone else changed this item meanwhile. Please look again.', 409);
      if (!!before.off === !!off) return { ops: [], result: { ver: before.ver } };
      tag = before.tag;
      const holder = off ? null : Assets.findTag(doc, before.tag);
      if (holder && holder.id !== String(id) && !holder.v.off) throw new UserError(`The asset ID ${before.tag} is used by another item now.`, 409);
      const next = Object.assign({}, before, { ver: before.ver + 1 });
      if (off) next.off = Object.assign(this.stamp(user), { why: reason }); else delete next.off;
      return { ops: [set(['items', String(id)], next)], result: { ver: next.ver } };
    });
    if (tag) await this.record(user, 'assets-retire', { tag, off: !!off, why: reason });
    return result;
  }

  // ------------------------------------------------------------------ movements
  /** One document: several lines with one date, site and number. See Assets.cleanMoves. */
  async addMoves(user, input) {
    let summary = '';
    const result = await this.save(user, doc => {
      const { moves, problem } = Assets.cleanMoves(input, doc, this.today());
      if (problem) throw new UserError(problem);
      const next = numbering(doc.moves, 'm'), now = this.stamp(user), ids = [];
      const ops = moves.map(m => { const id = next(); ids.push(id); return set(['moves', id], Object.assign(m, { added: now })); });
      summary = `${Assets.KINDS[moves[0].k].name} ${moves[0].doc}: ${moves.map(m => `${doc.items[m.item].tag} × ${m.qty}`).join(', ')}`.slice(0, 1500);
      return { ops, result: { ids, doc: moves[0].doc } };
    });
    await this.record(user, 'assets-move', { what: summary });
    return result;
  }

  /** Admin: cancels a movement that was wrong (it is kept, crossed out): {id, why}. */
  async cancelMove(user, { id, why }) {
    const reason = Assets.tidy(why, 300);
    if (!reason) throw new UserError('Write why this movement is cancelled.');
    let what = '';
    const result = await this.save(user, doc => {
      const m = own(doc.moves, String(id));
      if (!m) throw new UserError('This movement is not in the register.', 404);
      if (m.off) return { ops: [], result: {} };
      const it = own(doc.items, m.item);
      if (m.k === 'receive' && !(it && it.verified && m.date <= it.verified.date)) {
        const s = Assets.stock(doc)[m.item];
        if (s && s.current !== null && s.current - m.qty < 0) throw new UserError(`${it ? it.tag : 'This item'}: ${s.current} in stock now, so this receiving of ${m.qty} cannot be cancelled. Cancel the transfers or damage that used it first.`, 409);
      }
      what = `${Assets.KINDS[m.k].name} ${m.doc}: ${it ? it.tag : m.item} × ${m.qty}`;
      return { ops: [set(['moves', String(id), 'off'], Object.assign(this.stamp(user), { why: reason }))], result: {} };
    });
    if (what) await this.record(user, 'assets-cancel', { what, why: reason });
    return result;
  }

  // ------------------------------------------------------------------ Setup (Admin)
  /** A list of assets: {id?, name, code, category, desc, group, off?}. The code of a list with items stays. */
  async saveList(user, input) {
    let name = '';
    const result = await this.save(user, doc => {
      const id = input.id ? String(input.id) : null, before = id ? own(doc.lists, id) : null;
      if (id && !before) throw new UserError('This list is not there any more.', 404);
      if (!id && Object.keys(doc.lists).length >= Assets.MAX_LISTS) throw new UserError(`There can be at most ${Assets.MAX_LISTS} lists.`);
      const { list, problem } = Assets.cleanList(input, doc, id);
      if (problem) throw new UserError(problem);
      const used = id && Object.values(doc.items).some(i => i.list === id);
      if (before && used && list.code !== before.code) throw new UserError(`The ID code stays ${before.code}: the list has items with asset IDs that use it.`);
      if (input.off && used && Object.entries(doc.items).some(([k, i]) => i.list === id && !i.off)) throw new UserError('Only a list without items (or with retired items only) can be hidden.');
      name = list.name;
      const next = Object.assign({}, list, input.off ? { off: true } : {});
      if (before && JSON.stringify(before) === JSON.stringify(next)) return { ops: [], result: { id } };
      const newId = id || numbering(doc.lists, 'L')();
      return { ops: [set(['lists', newId], next)], result: { id: newId } };
    });
    await this.record(user, 'assets-setup', { what: `list ${name}` });
    return result;
  }
  async saveSite(user, input) {
    let name = '';
    const result = await this.save(user, doc => {
      const id = input.id ? String(input.id) : null, before = id ? own(doc.sites, id) : null;
      if (id && !before) throw new UserError('This site is not there any more.', 404);
      if (!id && Object.keys(doc.sites).length >= Assets.MAX_SITES) throw new UserError(`There can be at most ${Assets.MAX_SITES} sites.`);
      const { site, problem } = Assets.cleanSite(input, doc, id);
      if (problem) throw new UserError(problem);
      if (before && Assets.same(before.name) !== Assets.same(site.name) && Object.values(doc.moves).some(m => m.k === 'transfer' && Assets.same(m.party) === Assets.same(before.name))) {
        throw new UserError(`${before.name} is on transfers already, so its name stays. Add a new site instead.`);
      }
      name = site.name;
      const next = Object.assign({}, site, input.off ? { off: true } : {});
      if (before && JSON.stringify(before) === JSON.stringify(next)) return { ops: [], result: { id } };
      const newId = id || numbering(doc.sites, 'S')();
      return { ops: [set(['sites', newId], next)], result: { id: newId } };
    });
    await this.record(user, 'assets-setup', { what: `site ${name}` });
    return result;
  }
  /** The home page groups and the damage choices: {groups?, damageTypes?, damageActions?}. */
  async saveWords(user, input) {
    const result = await this.save(user, doc => {
      const ops = [];
      if (input.groups !== undefined) {
        const { words, problem } = Assets.cleanWords(input.groups, 'groups');
        if (problem) throw new UserError(problem);
        const missing = [...new Set(Object.values(doc.lists).filter(l => !l.off).map(l => l.group))].filter(g => !words.includes(g));
        if (missing.length) throw new UserError(`The group ${missing[0]} has lists: move them to another group first.`);
        if (JSON.stringify(words) !== JSON.stringify(doc.groups)) ops.push(set(['groups'], words));
      }
      for (const [key, title] of [['damageTypes', 'damage types'], ['damageActions', 'damage actions']]) {
        if (input[key] === undefined) continue;
        const { words, problem } = Assets.cleanWords(input[key], title);
        if (problem) throw new UserError(problem);
        if (JSON.stringify(words) !== JSON.stringify(doc.words && doc.words[key])) ops.push(set(['words', key], words));
      }
      return { ops, result: {} };
    });
    await this.record(user, 'assets-setup', { what: 'groups and damage choices' });
    return result;
  }

  // ------------------------------------------------------------------ physical verification
  /** Sets one count (the `counts` part is made when the register has none yet). */
  static putCount(doc, id, count) { return isObj(doc.counts) ? set(['counts', id], count) : set(['counts'], { [id]: count }); }

  /** Admin: starts a count (only one is open at a time). */
  async openCount(user, input) {
    let head = null;
    const result = await this.save(user, doc => {
      if (Assets.openCount(doc)) throw new UserError('A count is open already: close or cancel it first.', 409);
      const c = Assets.cleanCountHead(input, doc, this.today());
      if (c.problem) throw new UserError(c.problem);
      head = c.head;
      const id = numbering(doc.counts, 'c')();
      return { ops: [AssetsService.putCount(doc, id, Object.assign({}, c.head, { status: 'open', scope: c.scope, lines: {}, opened: this.stamp(user) }))], result: { id, scope: c.scope.length } };
    });
    await this.record(user, 'assets-count', { what: `opened the count of ${head.date} (${result.scope} assets)`, verifier: head.verifier });
    return result;
  }

  /** One counted asset: {count, item, ...line} — or {count, item, clear: true} to take a line back while the count is open. */
  async countLine(user, input) {
    let tag = '', what = '';
    const result = await this.save(user, doc => {
      const c = own(doc.counts, String(input.count)), it = own(doc.items, String(input.item));
      if (!c) throw new UserError('This count is not there.', 404);
      if (c.status !== 'open') throw new UserError('This count is closed: nothing can be changed in it.', 409);
      if (!it) throw new UserError('This asset is not in the register.', 404);
      if (it.off) throw new UserError(`${it.tag} is retired.`);
      tag = it.tag;
      const path = ['counts', String(input.count), 'lines', String(input.item)];
      if (input.clear) {
        if (!own(c.lines, String(input.item))) return { ops: [], result: {} };
        what = 'taken back';
        return { ops: [{ o: 'd', p: path }], result: {} };
      }
      const { line, problem } = Assets.cleanCountLine(input);
      if (problem) throw new UserError(`${it.tag}: ${problem}`);
      what = `found ${line.found}${line.exc && line.exc !== 'None' ? ' · ' + line.exc : ''}`;
      return { ops: [set(path, Object.assign(line, { by: this.stamp(user) }))], result: {} };
    });
    await this.record(user, 'assets-count-line', { tag, what });
    return result;
  }

  /** Admin: closes a count. Every line is written on its asset; assets not counted get "Not Found". */
  async closeCount(user, { count }) {
    let summary = null;
    const result = await this.save(user, doc => {
      const id = String(count), c = own(doc.counts, id);
      if (!c) throw new UserError('This count is not there.', 404);
      if (c.status !== 'open') throw new UserError('This count is not open.', 409);
      if (!Object.keys(c.lines || {}).length) throw new UserError('Nothing was counted yet. Count the assets, or cancel the count.');
      const now = this.stamp(user), plan = Assets.closePlan(doc, id, now);
      const lines = {};
      Object.keys(c.lines).forEach(k => { lines[k] = Object.assign({}, c.lines[k], { expected: k in plan.expected ? plan.expected[k] : null }); });
      summary = { counted: plan.counted, notFound: plan.notFound.length, changed: plan.changes.length };
      const ops = Object.entries(plan.items).map(([k, v]) => set(['items', k], v));
      ops.push(set(['counts', id], Object.assign({}, c, { status: 'closed', lines, notFound: plan.notFound, closed: Object.assign(now, summary) })));
      return { ops, result: summary };
    });
    await this.record(user, 'assets-count', Object.assign({ what: `closed count ${count}` }, summary));
    return result;
  }

  /** Admin: cancels an open count; nothing is written on the assets, the count is kept with the reason. */
  async cancelCount(user, { count, why }) {
    const reason = Assets.tidy(why, 300);
    if (!reason) throw new UserError('Write why the count is cancelled.');
    const result = await this.save(user, doc => {
      const id = String(count), c = own(doc.counts, id);
      if (!c) throw new UserError('This count is not there.', 404);
      if (c.status !== 'open') throw new UserError('This count is not open.', 409);
      return { ops: [set(['counts', id, 'status'], 'cancelled'), set(['counts', id, 'cancelled'], Object.assign(this.stamp(user), { why: reason }))], result: {} };
    });
    await this.record(user, 'assets-count', { what: `cancelled count ${count}`, why: reason });
    return result;
  }

  // ------------------------------------------------------------------ the Excel register
  /**
   * Admin: brings in the Excel register (read on the page with Assets.readRegister), into an empty register only,
   * so nothing can be brought in twice.
   */
  async importRegister(user, { file, fileName }) {
    if (!isObj(file) || !Array.isArray(file.lists) || !Array.isArray(file.items) || !Array.isArray(file.moves)) throw new UserError('This file could not be read.');
    if (file.items.length > MAX_IMPORT_ITEMS || file.moves.length > MAX_IMPORT_MOVES) throw new UserError('This file is too big.');
    let counts = null, problems = [];
    const result = await this.save(user, doc => {
      if (Object.keys(doc.items).length || Object.keys(doc.moves).length) throw new UserError('The register has items already. The Excel is brought in once only, into an empty register.', 409);
      const built = Assets.buildRegister(file, this.stamp(user));
      if (!built.counts.items) throw new UserError('No items were found in this file.');
      counts = built.counts; problems = built.problems;
      return { ops: Object.entries(built.doc).map(([k, v]) => set([k], v)), result: { counts, problems: problems.slice(0, 200) } };
    });
    await this.record(user, 'assets-import', { fileName: String(fileName || '').slice(0, 200), counts, leftOut: problems.length });
    return result;
  }
}

module.exports = { AssetsService };
