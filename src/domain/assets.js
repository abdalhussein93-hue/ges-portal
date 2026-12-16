/*
 * Assets - the asset register of the company: lists of assets, and the transfers, receiving and damage
 * that change how many of each are in stock. The same rules as the Excel "Master Asset Register".
 *
 * Shared by the server (Node.js) and the page (served as /shared/assets-core.js).
 *
 * The document:
 *   version  1
 *   groups   ["Camp Areas", ...]                       the cards of the home page, in this order
 *   lists    {L1: {name, code, category, desc, group, off?}}
 *                                                      code: the middle of the asset IDs (GES-KUT-001)
 *   sites    {S1: {name, notes, off?}}                where assets are transferred to
 *   words    {damageTypes: [...], damageActions: [...]}
 *   items    {a1: {list, tag, desc, make, serial, regLoc, loc, custodian, reg, found,
 *                  seen, cond, tagSt, serialOk, locOk, custOk, exc, act, owner, target, remarks,
 *                  added: {by, byUser, at}, ver, off?: {by, byUser, at, why}}}
 *                                                      reg: qty per register; found: qty found (counted)
 *   counts   physical verification: see below (openCount ...)
 *   moves    {m1: {k, date, item, qty, party, by, to, doc, type, action, notes,
 *                  added: {by, byUser, at}, off?: {by, byUser, at, why}}}
 *                                                      k: transfer | receive | damage
 *                                                      party: the site (transfer) or who it came from (receive)
 *
 * Nothing is ever deleted: an item that is gone is retired (off) and a wrong movement is cancelled (off),
 * both with who did it and why. Stock:
 *   in      = qty found (or qty per register when not counted) + received
 *   current = in - transferred - damaged
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GESAssets = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_TEXT = 200, MAX_NOTE = 1000, MAX_QTY = 10000000, MAX_LISTS = 200, MAX_SITES = 500, MAX_WORDS = 60;
  var KINDS = Object.freeze({
    transfer: { name: 'Transfer', many: 'Transfers', party: 'To Site', by: 'Handed Over By', to: 'Received By', doc: 'Doc Ref / DN', out: true },
    receive: { name: 'Receiving', many: 'Receiving', party: 'Received From (supplier / site)', by: 'Delivered By (driver)', to: 'Received By', doc: 'Delivery Note No.', out: false },
    damage: { name: 'Damage', many: 'Damage', party: null, by: 'Reported By', to: null, doc: 'Report No.', out: true },
  });
  /** The choices of the verification columns (as in the Excel). */
  var CHOICES = Object.freeze({
    seen: ['Yes', 'No'],
    cond: ['Good', 'Fair', 'Damaged', 'Obsolete', 'Not in use'],
    tagSt: ['OK', 'Missing', 'Damaged', 'Replaced'],
    serialOk: ['Yes', 'No', 'N/A'], locOk: ['Yes', 'No', 'N/A'], custOk: ['Yes', 'No', 'N/A'],
    exc: ['None', 'Not Found', 'Unrecorded Asset', 'Location Mismatch', 'Custodian Mismatch', 'Tag Issue', 'Serial Mismatch', 'Quantity Difference', 'Damaged', 'Obsolete'],
    act: ['None', 'Investigate', 'Update Register', 'Retag', 'Transfer Record', 'Repair', 'Dispose', 'Capitalize / Add to Register'],
  });
  /** The columns of an item: [key, title, kind]. kind: text | qty | choice | date. */
  var FIELDS = Object.freeze([
    ['desc', 'Asset Description', 'text'], ['make', 'Make / Model', 'text'], ['serial', 'Serial No.', 'text'],
    ['regLoc', 'Register Location', 'text'], ['loc', 'Physical Location', 'text'], ['custodian', 'Department / Custodian', 'text'],
    ['reg', 'Qty per Register', 'qty'], ['found', 'Qty Found', 'qty'], ['seen', 'Physically Seen?', 'choice'], ['cond', 'Condition', 'choice'],
    ['tagSt', 'Tag Status', 'choice'], ['serialOk', 'Serial No. Match?', 'choice'], ['locOk', 'Location Match?', 'choice'],
    ['custOk', 'Custodian Confirmed?', 'choice'], ['exc', 'Exception Type', 'choice'], ['act', 'Action Required', 'choice'],
    ['owner', 'Owner', 'text'], ['target', 'Target Date', 'date'], ['remarks', 'Remarks / Evidence', 'note'],
  ]);
  var DEFAULT = Object.freeze({
    groups: ['Camp Areas', 'Kitchen & Dining', 'Containers', 'Shipments', 'Vehicles', 'Other'],
    damageTypes: ['Broken', 'Not Working', 'Missing / Lost', 'Worn Out', 'Burnt', 'Expired', 'Other'],
    damageActions: ['Pending Decision', 'Repair', 'Dispose / Scrap', 'Write-off', 'Return to Supplier', 'Keep for Spare Parts'],
  });

  // ------------------------------------------------------------------ small helpers
  var isObj = function (v) { return v !== null && typeof v === 'object' && !Array.isArray(v); };
  function own(o, k) { return isObj(o) && typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null; }
  /** One line of text: no control characters, single spaces. */
  function tidy(s, max) {
    var t = String(s === null || s === undefined ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    return max ? t.slice(0, max) : t;
  }
  function note(s) { return String(s === null || s === undefined ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_NOTE); }
  var same = function (s) { return tidy(s).toUpperCase(); };
  function round(n) { return Math.round(n * 1000) / 1000; }
  /** A quantity typed by a person: null when empty, NaN when not a number. */
  function qtyOf(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
    return isFinite(n) ? n : NaN;
  }
  function isDay(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === s;
  }
  var TAG = /^[A-Z0-9][A-Z0-9./-]{1,39}$/;
  function cleanTag(s) { return tidy(s).toUpperCase().replace(/\s+/g, ''); }
  function tagOf(code, n) { return 'GES-' + code + '-' + String(n).padStart(3, '0'); }
  function listOf(doc, id) { return own(doc && doc.lists, id); }
  function itemList(doc) { return Object.keys((doc && doc.items) || {}).map(function (id) { return { id: id, v: doc.items[id] }; }); }

  // ------------------------------------------------------------------ stock
  /**
   * Every item's numbers. Cancelled movements are not counted.
   * @returns {Object<string, {base, received, transferred, damaged, in, current, status, check, last}>}
   *   status: as the Excel; check: true for what must be looked at (⚠ in the Excel)
   */
  function stock(doc) {
    var out = {}, items = (doc && doc.items) || {}, tags = {};
    Object.keys(items).forEach(function (id) {
      var it = items[id];
      if (!it.off) { var t = same(it.tag); tags[t] = (tags[t] || 0) + 1; }
      out[id] = { base: null, received: 0, transferred: 0, damaged: 0, in: null, current: null, status: '', check: false, last: '' };
    });
    Object.keys((doc && doc.moves) || {}).forEach(function (id) {
      var m = doc.moves[id], s = out[m.item], it = items[m.item];
      if (!s || m.off) return;
      if (m.date > s.last) s.last = m.date;
      if (it.verified && m.date <= it.verified.date) return; // already in the quantity counted on that day
      if (m.k === 'receive') s.received = round(s.received + m.qty);
      else if (m.k === 'transfer') s.transferred = round(s.transferred + m.qty);
      else if (m.k === 'damage') s.damaged = round(s.damaged + m.qty);
    });
    Object.keys(items).forEach(function (id) {
      var it = items[id], s = out[id];
      // counted online: the quantity found on the cut-off day; before that (and from the Excel): Qty Found or Qty per Register
      s.base = it.verified ? it.verified.found : typeof it.found === 'number' ? it.found : typeof it.reg === 'number' ? it.reg : null;
      s.in = s.base === null && !s.received ? null : round((s.base || 0) + s.received);
      s.current = s.in === null ? null : round(s.in - s.transferred - s.damaged);
      s.status = statusOf(it, s, tags);
      s.check = s.status.charAt(0) === '⚠' || (!it.off && it.exc === 'Not Found');
    });
    return out;
  }
  function statusOf(it, s, tags) {
    if (it.off) return 'Retired';
    if (!it.tag) return '⚠ No Asset ID';
    if (tags[same(it.tag)] > 1) return '⚠ Duplicate ID';
    if (s.in === null) return 'Qty missing';
    if (s.current < 0) return '⚠ Over-issued';
    if (s.in === 0) return 'Zero qty';
    if (s.current === 0) return 'Fully Moved';
    if (s.transferred + s.damaged === 0) return 'In Stock';
    return s.damaged > 0 ? 'Partly Damaged' : 'Partially Moved';
  }

  /** The next free asset ID of a list: GES-<code>-<one more than the highest number used>. */
  function nextTag(doc, listId) {
    var l = listOf(doc, listId);
    if (!l) return '';
    var prefix = 'GES-' + l.code + '-', top = 0;
    itemList(doc).forEach(function (x) {
      var t = same(x.v.tag);
      if (t.indexOf(prefix) === 0 && /^\d+$/.test(t.slice(prefix.length))) top = Math.max(top, Number(t.slice(prefix.length)));
    });
    return tagOf(l.code, top + 1);
  }
  /** The item with this asset ID (retired ones too), or null. */
  function findTag(doc, tag) {
    var t = cleanTag(tag);
    if (!t) return null;
    var hit = itemList(doc).filter(function (x) { return same(x.v.tag) === t; });
    return (hit.filter(function (x) { return !x.v.off; })[0] || hit[0] || null);
  }
  /** What a scanned code means: an asset ID, or the address on a QR label (…/assets/#a=GES-KUT-001). */
  function tagFromCode(text) {
    var s = String(text || '').trim(), m = s.match(/[#?&]a=([^&#\s]+)/);
    return cleanTag(m ? decodeURIComponent(m[1]) : s);
  }
  /** The next document number for a kind: one more than the highest number at the end of the ones used. */
  function nextDoc(doc, kind) {
    var prefix = { transfer: 'TR-', receive: 'DN-', damage: 'DR-' }[kind] || '', top = 0;
    Object.keys((doc && doc.moves) || {}).forEach(function (id) {
      var m = doc.moves[id], hit = m.k === kind ? String(m.doc || '').match(/(\d+)\s*$/) : null;
      if (hit) top = Math.max(top, Number(hit[1]));
    });
    return prefix + String(top + 1).padStart(4, '0');
  }

  // ------------------------------------------------------------------ checking what people send
  /** A list (lists of assets): {list} or {problem}. */
  function cleanList(input, doc, id) {
    var name = tidy(input && input.name, 60), code = tidy(input && input.code, 6).toUpperCase(), group = tidy(input && input.group, 40);
    if (!name) return { problem: 'Enter the name of the list.' };
    if (!/^[A-Z0-9]{2,6}$/.test(code)) return { problem: 'The ID code is 2 to 6 letters or numbers (KUT, MH, KSA).' };
    var lists = (doc && doc.lists) || {};
    for (var k in lists) {
      if (k === id) continue;
      if (same(lists[k].name) === same(name)) return { problem: 'There is already a list called ' + lists[k].name + '.' };
      if (lists[k].code === code) return { problem: 'The ID code ' + code + ' is used by the list ' + lists[k].name + '.' };
    }
    var groups = (doc && doc.groups) || DEFAULT.groups;
    if (group && groups.indexOf(group) < 0) return { problem: 'Choose a group of the home page.' };
    return { list: { name: name, code: code, category: tidy(input.category, 60) || name.toUpperCase(), desc: tidy(input.desc, MAX_TEXT), group: group || groups[groups.length - 1] || 'Other' } };
  }
  function cleanSite(input, doc, id) {
    var name = tidy(input && input.name, 80);
    if (!name) return { problem: 'Enter the name of the site.' };
    var sites = (doc && doc.sites) || {};
    for (var k in sites) if (k !== id && same(sites[k].name) === same(name)) return { problem: 'There is already a site called ' + sites[k].name + '.' };
    return { site: { name: name, notes: tidy(input.notes, MAX_TEXT) } };
  }
  /** A list of words (damage types, groups): no empty or repeated ones. */
  function cleanWords(list, title) {
    if (!Array.isArray(list)) return { problem: 'The ' + title + ' are not valid.' };
    var out = [], seen = {};
    for (var i = 0; i < list.length; i++) {
      var w = tidy(list[i], 40);
      if (!w || seen[same(w)]) continue;
      seen[same(w)] = true; out.push(w);
    }
    if (!out.length) return { problem: 'Keep at least one of the ' + title + '.' };
    if (out.length > MAX_WORDS) return { problem: 'There can be at most ' + MAX_WORDS + ' ' + title + '.' };
    return { words: out };
  }

  /**
   * An item as a person typed it: {item} (the fields only, without list, tag, stamps) or {problem}.
   */
  function cleanItem(input) {
    var out = {};
    for (var i = 0; i < FIELDS.length; i++) {
      var f = FIELDS[i], key = f[0], v = input ? input[key] : null;
      if (f[2] === 'qty') {
        var q = qtyOf(v);
        if (q !== null && (isNaN(q) || q < 0 || q > MAX_QTY)) return { problem: f[1] + ' must be a number, 0 or more.' };
        out[key] = q === null ? null : round(q);
      } else if (f[2] === 'choice') {
        var c = tidy(v, 40);
        if (c && CHOICES[key].indexOf(c) < 0) {
          var hit = CHOICES[key].filter(function (x) { return same(x) === same(c); })[0];
          if (!hit) return { problem: f[1] + ': choose from the list.' };
          c = hit;
        }
        out[key] = c;
      } else if (f[2] === 'date') {
        var d = tidy(v, 10);
        if (d && !isDay(d)) return { problem: f[1] + ' is not a date.' };
        out[key] = d;
      } else out[key] = f[2] === 'note' ? note(v) : tidy(v, MAX_TEXT);
    }
    if (!out.desc) return { problem: 'Enter the description of the asset.' };
    return { item: out };
  }

  /**
   * The lines of one movement document (several items, one date, one site ...), checked against the stock.
   * input: {k, date, party, by, to, doc, type, action, notes, lines: [{item, qty}]}
   * @returns {{moves: [...]}|{problem}}  moves without `added`
   */
  function cleanMoves(input, doc, today, stockNow) {
    var kind = input && KINDS[input.k] ? input.k : null, K = KINDS[kind];
    if (!kind) return { problem: 'This kind of movement is not valid.' };
    var date = tidy(input.date, 10);
    if (!isDay(date)) return { problem: 'Enter the date.' };
    if (today && date > today) return { problem: 'The date cannot be in the future.' };
    var party = tidy(input.party, 80), by = tidy(input.by, 80), to = tidy(input.to, 80), docNo = tidy(input.doc, 40);
    var type = tidy(input.type, 40), action = tidy(input.action, 40), notes = tidy(input.notes, MAX_TEXT);
    if (!docNo) return { problem: 'Enter the ' + K.doc + '.' };
    if (kind === 'transfer') {
      var site = Object.keys((doc && doc.sites) || {}).map(function (k) { return doc.sites[k]; }).filter(function (s) { return !s.off && same(s.name) === same(party); })[0];
      if (!site) return { problem: 'Choose the site it goes to (an Admin adds new sites in Setup).' };
      party = site.name;
    }
    if (kind === 'receive' && !party) return { problem: 'Enter who it came from (supplier or site).' };
    if (kind === 'damage') {
      var words = (doc && doc.words) || DEFAULT;
      if ((words.damageTypes || []).indexOf(type) < 0) return { problem: 'Choose the damage type.' };
      if (action && (words.damageActions || []).indexOf(action) < 0) return { problem: 'Choose the action from the list.' };
    }
    if (!Array.isArray(input.lines) || !input.lines.length) return { problem: 'Add at least one item.' };
    if (input.lines.length > 200) return { problem: 'One document can have at most 200 lines.' };
    var s = stockNow || stock(doc), taking = {}, moves = [];
    for (var i = 0; i < input.lines.length; i++) {
      var l = input.lines[i], it = own(doc && doc.items, l && l.item), q = qtyOf(l && l.qty);
      if (!it) return { problem: 'Line ' + (i + 1) + ': choose an item.' };
      if (it.off) return { problem: it.tag + ' is retired.' };
      if (it.verified && date <= it.verified.date) return { problem: it.tag + ' was counted with the register of ' + it.verified.date + ', so what happened until then is in that count. Use a later date.' };
      if (q === null || isNaN(q) || q <= 0 || q > MAX_QTY) return { problem: it.tag + ': enter a quantity above 0.' };
      if (K.out) {
        taking[l.item] = round((taking[l.item] || 0) + q);
        var have = s[l.item] ? s[l.item].current : null;
        if (have === null) return { problem: it.tag + ' has no quantity in the register yet: enter Qty per Register or Qty Found first.' };
        if (taking[l.item] > have) return { problem: it.tag + ': only ' + have + ' in stock, so ' + taking[l.item] + ' cannot be ' + (kind === 'transfer' ? 'transferred' : 'written as damaged') + '.' };
      }
      moves.push({ k: kind, date: date, item: l.item, qty: round(q), party: K.party ? party : '', by: by, to: K.to ? to : '', doc: docNo, type: kind === 'damage' ? type : '', action: kind === 'damage' ? action : '', notes: notes });
    }
    return { moves: moves };
  }

  // ------------------------------------------------------------------ physical verification (counts)
  /*
   * counts: {c1: {date, cutoff, site, dept, verifier, lists: [listId] (none: every list), loc, status: open|closed|cancelled,
   *               scope: [itemId], lines: {itemId: line}, opened, closed?, cancelled?: {by, byUser, at, why}}}
   * line: {found, seen, cond, tagSt, serialOk, locOk, custOk, exc, act, loc, remarks, by: {by, byUser, at}}
   * Closing writes every line on its item (the verification columns, and verified: {count, date: cutoff, found}):
   * from then on the stock of the item is what was found, plus the movements dated after the cut-off.
   * Items of the scope that were not counted get "Not Found" (their quantity is not changed: they are to be looked for).
   */
  var LINE_FIELDS = ['seen', 'cond', 'tagSt', 'serialOk', 'locOk', 'custOk', 'exc', 'act'];
  function openCount(doc) {
    var c = (doc && doc.counts) || {};
    for (var id in c) if (c[id].status === 'open') return { id: id, v: c[id] };
    return null;
  }
  function lastCutoff(doc) {
    var c = (doc && doc.counts) || {}, top = '';
    for (var id in c) if (c[id].status === 'closed' && c[id].cutoff > top) top = c[id].cutoff;
    return top;
  }
  /** The head of a new count: {head} or {problem}. */
  function cleanCountHead(input, doc, today) {
    var date = tidy(input && input.date, 10), cutoff = tidy(input && input.cutoff, 10) || date;
    if (!isDay(date)) return { problem: 'Enter the verification date.' };
    if (today && date > today) return { problem: 'The verification date cannot be in the future.' };
    if (!isDay(cutoff) || cutoff > date) return { problem: 'The register cut-off date is the verification date or a day before it.' };
    var last = lastCutoff(doc);
    if (last && cutoff <= last) return { problem: 'The last closed count has the cut-off ' + last + ': a new count needs a later cut-off date.' };
    var verifier = tidy(input.verifier, 80);
    if (!verifier) return { problem: 'Enter who verifies (the verifier).' };
    var lists = Array.isArray(input.lists) ? input.lists.map(String).filter(function (l, i, all) { return all.indexOf(l) === i; }) : [];
    for (var i = 0; i < lists.length; i++) if (!listOf(doc, lists[i])) return { problem: 'A chosen list is not in the register.' };
    var head = { date: date, cutoff: cutoff, site: tidy(input.site, 80) || 'GES CAMP', dept: tidy(input.dept, 80), verifier: verifier, lists: lists, loc: tidy(input.loc, 80) };
    var scope = countScope(doc, head);
    if (!scope.length) return { problem: 'No assets match these lists and location.' };
    return { head: head, scope: scope };
  }
  /** The assets a count is about: not retired, in the chosen lists, at the chosen physical location (if any). */
  function countScope(doc, head) {
    return itemList(doc).filter(function (x) {
      var it = x.v;
      if (it.off || (head.lists.length && head.lists.indexOf(it.list) < 0)) return false;
      return !head.loc || same(it.loc || it.regLoc) === same(head.loc);
    }).sort(function (a, b) { return a.v.tag < b.v.tag ? -1 : a.v.tag > b.v.tag ? 1 : 0; }).map(function (x) { return x.id; });
  }
  /** One counted asset as a person typed it: {line} (without `by`) or {problem}. */
  function cleanCountLine(input) {
    var seen = tidy(input && input.seen, 10) || 'Yes', q = qtyOf(input && input.found);
    if (seen === 'No' && q === null) q = 0;
    if (q === null || isNaN(q) || q < 0 || q > MAX_QTY) return { problem: 'Enter the quantity found (0 or more).' };
    var line = { found: round(q), seen: seen };
    for (var i = 0; i < LINE_FIELDS.length; i++) {
      var key = LINE_FIELDS[i], v = i === 0 ? seen : tidy(input[key], 40);
      if (v && CHOICES[key].indexOf(v) < 0) {
        var hit = CHOICES[key].filter(function (x) { return same(x) === same(v); })[0];
        if (!hit) return { problem: FIELDS.filter(function (f) { return f[0] === key; })[0][1] + ': choose from the list.' };
        v = hit;
      }
      line[key] = v;
    }
    if (line.seen === 'No' && line.found > 0) return { problem: 'Physically Seen is No, so the quantity found is 0.' };
    line.loc = tidy(input.loc, MAX_TEXT);
    line.remarks = note(input.remarks);
    return { line: line };
  }
  /** "OK as registered": what is expected, all matching. */
  function okLine(it, expected) {
    return { found: expected === null || expected < 0 ? 0 : expected, seen: 'Yes', cond: it.cond && it.cond !== 'Damaged' ? it.cond : 'Good', tagSt: 'OK', serialOk: it.serial ? 'Yes' : 'N/A', locOk: 'Yes', custOk: it.custodian ? 'Yes' : 'N/A', exc: 'None', act: 'None', loc: '', remarks: '' };
  }
  /**
   * The rows of a count: the scope, then assets counted outside it ("extra").
   * row: {id, it, expected (stock now), line|null, extra, diff (found - expected), problem (a difference or an exception)}
   */
  function countRows(doc, countId, s) {
    var c = own(doc && doc.counts, countId);
    if (!c) return [];
    s = s || stock(doc);
    var seen = {}, rows = [];
    var add = function (id, extra) {
      var it = own(doc.items, id);
      if (!it || seen[id]) return;
      seen[id] = true;
      var line = own(c.lines, id), expected = c.status === 'closed' && line && typeof line.expected === 'number' ? line.expected : s[id] ? s[id].current : null;
      if (c.status === 'closed' && line && line.expected === null) expected = null;
      var diff = line ? round(line.found - (expected || 0)) : null;
      rows.push({ id: id, it: it, expected: expected, line: line, extra: extra, diff: diff,
        problem: !!line && (diff !== 0 || (line.exc && line.exc !== 'None') || line.seen === 'No' || line.tagSt === 'Missing' || line.tagSt === 'Damaged' || line.cond === 'Damaged') });
    };
    (c.scope || []).forEach(function (id) { add(id, false); });
    Object.keys(c.lines || {}).forEach(function (id) { add(id, true); });
    return rows;
  }
  /**
   * What closing a count does: the items with their new values, the quantity changes, and the assets not counted.
   * @returns {{items: Object<string, item>, changes: [{id, from, to}], notFound: [id], counted: number}}
   */
  function closePlan(doc, countId, stamp) {
    var c = own(doc && doc.counts, countId), s = stock(doc), out = { items: {}, changes: [], notFound: [], counted: 0, expected: {} };
    if (!c) return out;
    var after = Object.assign({}, doc.items);
    Object.keys(c.lines || {}).forEach(function (id) {
      var it = own(doc.items, id), l = c.lines[id];
      if (!it) return;
      out.counted++;
      out.expected[id] = s[id] ? s[id].current : null;
      var next = Object.assign({}, it, { found: l.found, ver: (it.ver || 0) + 1, changed: stamp, verified: { count: countId, date: c.cutoff, found: l.found } });
      LINE_FIELDS.forEach(function (k) { next[k] = l[k]; });
      if (l.loc) next.loc = l.loc;
      if (l.remarks) next.remarks = l.remarks;
      after[id] = next; out.items[id] = next;
    });
    (c.scope || []).forEach(function (id) {
      var it = own(doc.items, id);
      if (!it || own(c.lines, id) || it.off) return;
      out.notFound.push(id);
      out.items[id] = after[id] = Object.assign({}, it, { seen: 'No', exc: 'Not Found', act: 'Investigate', ver: (it.ver || 0) + 1, changed: stamp });
    });
    var s2 = stock(Object.assign({}, doc, { items: after }));
    Object.keys(out.items).forEach(function (id) {
      var from = s[id] ? s[id].current : null, to = s2[id] ? s2[id].current : null;
      if (from !== to) out.changes.push({ id: id, from: from, to: to });
    });
    return out;
  }

  // ------------------------------------------------------------------ what the pages show
  /** Numbers of each list: {listId: {items, qty, check, transferred, damaged, received}}, and `all`. */
  function totals(doc, s) {
    s = s || stock(doc);
    var out = { all: { items: 0, qty: 0, check: 0, transferred: 0, damaged: 0, received: 0 } };
    Object.keys((doc && doc.lists) || {}).forEach(function (id) { out[id] = { items: 0, qty: 0, check: 0, transferred: 0, damaged: 0, received: 0 }; });
    itemList(doc).forEach(function (x) {
      var t = out[x.v.list], n = s[x.id];
      if (!t || x.v.off) return;
      [t, out.all].forEach(function (o) {
        o.items++; o.qty = round(o.qty + (n.current || 0)); if (n.check) o.check++;
        o.transferred = round(o.transferred + n.transferred); o.damaged = round(o.damaged + n.damaged); o.received = round(o.received + n.received);
      });
    });
    return out;
  }
  /** The lines of one document (a Transfer Note ...): moves of that kind with that number, oldest first. */
  function docLines(doc, kind, docNo) {
    return Object.keys((doc && doc.moves) || {}).map(function (id) { return { id: id, v: doc.moves[id] }; })
      .filter(function (x) { return x.v.k === kind && !x.v.off && same(x.v.doc) === same(docNo); })
      .sort(function (a, b) { return a.v.date < b.v.date ? -1 : a.v.date > b.v.date ? 1 : (Number(a.id.slice(1)) || 0) - (Number(b.id.slice(1)) || 0); });
  }

  // ------------------------------------------------------------------ the Excel register (read on the page)
  function cellText(v) {
    if (v && typeof v === 'object' && !(v instanceof Date)) v = 'result' in v ? v.result : Array.isArray(v.richText) ? v.richText.map(function (t) { return t.text; }).join('') : 'text' in v ? v.text : null;
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return v === null || v === undefined ? '' : String(v).trim();
  }
  function cellDay(v) {
    if (v && typeof v === 'object' && 'result' in v) v = v.result;
    if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
    if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
    var s = cellText(v), m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (m) s = m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
    return isDay(s.slice(0, 10)) ? s.slice(0, 10) : '';
  }
  var LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  var ITEM_COLS = { B: 'tag', C: 'desc', E: 'make', F: 'serial', G: 'regLoc', H: 'loc', I: 'custodian', J: 'reg', K: 'found', L: 'seen', M: 'cond', N: 'tagSt', O: 'serialOk', P: 'locOk', Q: 'custOk', R: 'exc', S: 'act', T: 'owner', U: 'target', V: 'remarks' };
  var MOVE_SHEETS = { Transfers: 'transfer', Receiving: 'receive', Damage: 'damage' };

  /**
   * Reads the "GES Camp - Master Asset Register" workbook (ExcelJS). Nothing is guessed: what cannot be
   * read is a problem with its sheet and row.
   * @returns {{groups, lists: [{name, code, category, desc, group}], sites: [{name, notes}], words,
   *   items: [{list (name), tag, ...fields}], moves: [{k, date, list, tag, qty, party, by, to, doc, type, action, notes}],
   *   problems: [{sheet, row, text}]}}
   */
  function readRegister(book) {
    var out = { groups: [], lists: [], sites: [], words: { damageTypes: [], damageActions: [] }, items: [], moves: [], problems: [] };
    var say = function (sheet, row, text) { out.problems.push({ sheet: sheet, row: row, text: text }); };
    var setup = book.getWorksheet('Setup');
    if (!setup || cellText(setup.getCell('A5').value) !== 'List (sheet tab name)') { say('Setup', 0, 'This is not the GES Camp Master Asset Register: it has no Setup sheet with the lists.'); return out; }
    for (var r = 6; r <= setup.rowCount; r++) {
      var name = cellText(setup.getCell('A' + r).value);
      if (name) out.lists.push({ name: name, code: cellText(setup.getCell('B' + r).value).toUpperCase(), category: cellText(setup.getCell('C' + r).value), desc: cellText(setup.getCell('D' + r).value), group: cellText(setup.getCell('I' + r).value) });
      var site = cellText(setup.getCell('J' + r).value);
      if (site) out.sites.push({ name: site, notes: cellText(setup.getCell('K' + r).value) });
      var t = cellText(setup.getCell('M' + r).value), a = cellText(setup.getCell('O' + r).value), g = cellText(setup.getCell('Q' + r).value);
      if (t) out.words.damageTypes.push(t);
      if (a) out.words.damageActions.push(a);
      if (g) out.groups.push(g);
    }
    out.lists.forEach(function (l) {
      var sheet = book.getWorksheet(l.name);
      if (!sheet) { say(l.name, 0, 'The sheet of this list is missing.'); return; }
      for (var r = 6; r <= sheet.rowCount; r++) {
        var row = sheet.getRow(r), it = { list: l.name, row: r };
        Object.keys(ITEM_COLS).forEach(function (c) {
          var key = ITEM_COLS[c], v = row.getCell(LETTERS.indexOf(c) + 1).value;
          it[key] = key === 'target' ? cellDay(v) : cellText(v);
        });
        if (!it.desc) continue;
        out.items.push(it);
      }
    });
    Object.keys(MOVE_SHEETS).forEach(function (name) {
      var sheet = book.getWorksheet(name), kind = MOVE_SHEETS[name];
      if (!sheet) return;
      for (var r = 5; r <= sheet.rowCount; r++) {
        var row = sheet.getRow(r), list = cellText(row.getCell(3).value), pick = cellText(row.getCell(4).value), qty = cellText(row.getCell(9).value);
        if (!list && !pick) continue;
        var tag = cellText(row.getCell(5).value) || pick.split(' | ')[0];
        var m = { k: kind, row: r, sheet: name, date: cellDay(row.getCell(2).value), list: list, tag: cleanTag(tag), qty: qty, doc: cellText(row.getCell(13).value), notes: cellText(row.getCell(14).value) };
        if (kind === 'damage') { m.type = cellText(row.getCell(10).value); m.action = cellText(row.getCell(11).value); m.by = cellText(row.getCell(12).value); }
        else { m.party = cellText(row.getCell(10).value); m.by = cellText(row.getCell(11).value); m.to = cellText(row.getCell(12).value); }
        out.moves.push(m);
      }
    });
    return out;
  }

  /**
   * The register read from the Excel, checked and turned into a document (the server does this again).
   * Rows that cannot be used are left out and said in `problems`; nothing is guessed.
   * @returns {{doc, problems: [{sheet, row, text}], counts: {lists, items, moves, sites}}}
   */
  function buildRegister(file, stampOf) {
    var problems = [].concat((file && file.problems) || []), say = function (sheet, row, text) { problems.push({ sheet: sheet, row: row, text: text }); };
    var stampAt = stampOf || {};
    var groups = cleanWords([].concat((file && file.groups) || [], DEFAULT.groups), 'groups').words || DEFAULT.groups.slice();
    var words = {
      damageTypes: cleanWords([].concat((file && file.words && file.words.damageTypes) || [], DEFAULT.damageTypes), 'damage types').words,
      damageActions: cleanWords([].concat((file && file.words && file.words.damageActions) || [], DEFAULT.damageActions), 'damage actions').words,
    };
    var doc = { version: 1, groups: groups, lists: {}, sites: {}, words: words, items: {}, moves: {}, counts: {} };
    var listByName = {}, n = 0;
    ((file && file.lists) || []).slice(0, MAX_LISTS).forEach(function (l) {
      var c = cleanList(l, doc);
      if (c.problem) { say('Setup', 0, tidy(l && l.name, 60) + ': ' + c.problem); return; }
      var id = 'L' + (++n);
      doc.lists[id] = c.list; listByName[same(c.list.name)] = id;
    });
    n = 0;
    ((file && file.sites) || []).slice(0, MAX_SITES).forEach(function (s) {
      var c = cleanSite(s, doc);
      if (!c.problem) doc.sites['S' + (++n)] = c.site;
    });
    n = 0;
    var byTag = {};
    ((file && file.items) || []).forEach(function (x) {
      var listId = listByName[same(x.list)], c = cleanItem(x), tag = cleanTag(x.tag);
      if (!listId) { say(x.list, x.row, 'The list is not in Setup.'); return; }
      if (c.problem) { say(x.list, x.row, c.problem); return; }
      if (tag && !TAG.test(tag)) { say(x.list, x.row, '"' + tag + '" is not a valid asset ID.'); return; }
      if (tag && byTag[tag]) { say(x.list, x.row, tag + ' is used twice; only the first is brought in.'); return; }
      var id = 'a' + (++n);
      doc.items[id] = Object.assign({ list: listId, tag: tag }, c.item, { added: stampAt, ver: 1 });
      if (tag) byTag[tag] = id;
    });
    n = 0;
    var s = stock(doc), moves = ((file && file.moves) || []).slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    moves.forEach(function (m) {
      var id = byTag[cleanTag(m.tag)], q = qtyOf(m.qty), where = m.sheet || KINDS[m.k].many;
      if (!KINDS[m.k]) return;
      if (!id) { say(where, m.row, (m.tag || 'This line') + ': the item is not in the register.'); return; }
      if (q === null || isNaN(q) || q <= 0) { say(where, m.row, m.tag + ': the quantity is not a number above 0.'); return; }
      if (!isDay(m.date)) { say(where, m.row, m.tag + ': the date cannot be read.'); return; }
      if (doc.lists[doc.items[id].list] && m.list && same(doc.lists[doc.items[id].list].name) !== same(m.list)) { say(where, m.row, m.tag + ' is not in the list ' + m.list + '.'); return; }
      var party = tidy(m.party, 80);
      if (m.k === 'transfer' && party && !Object.keys(doc.sites).some(function (k) { return same(doc.sites[k].name) === same(party); })) doc.sites['S' + (Object.keys(doc.sites).length + 1)] = { name: party, notes: 'Added by the import' };
      if (m.k === 'damage' && m.type && words.damageTypes.indexOf(tidy(m.type, 40)) < 0) words.damageTypes.push(tidy(m.type, 40));
      if (m.k === 'damage' && m.action && words.damageActions.indexOf(tidy(m.action, 40)) < 0) words.damageActions.push(tidy(m.action, 40));
      var move = { k: m.k, date: m.date, item: id, qty: round(q), party: KINDS[m.k].party ? party : '', by: tidy(m.by, 80), to: KINDS[m.k].to ? tidy(m.to, 80) : '', doc: tidy(m.doc, 40), type: m.k === 'damage' ? tidy(m.type, 40) : '', action: m.k === 'damage' ? tidy(m.action, 40) : '', notes: tidy(m.notes, MAX_TEXT), added: stampAt };
      if (KINDS[m.k].out && s[id].current !== null && move.qty > s[id].current) say(where, m.row, m.tag + ': more than was in stock (' + s[id].current + '); brought in as it is, so the item shows ⚠ Over-issued.');
      doc.moves['m' + (++n)] = move;
      if (s[id].current !== null) s[id].current = round(s[id].current + (KINDS[m.k].out ? -move.qty : move.qty));
    });
    return { doc: doc, problems: problems, counts: { lists: Object.keys(doc.lists).length, items: Object.keys(doc.items).length, moves: Object.keys(doc.moves).length, sites: Object.keys(doc.sites).length } };
  }

  // ------------------------------------------------------------------ barcode (Code 128, code set B)
  /** Bar and space widths of the 107 symbols (value 0-102, start A/B/C 103-105, stop 106). */
  var C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
    '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
    '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
    '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
    '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
    '114131 311141 411131 211412 211214 211232 2331112').split(' ');
  /**
   * The widths of a Code 128 barcode (bar, space, bar ... ; in modules), without the quiet zones.
   * Only the printable ASCII characters (space to ~) can be written.
   */
  function code128(text) {
    var s = String(text), values = [104], sum = 104;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 32 || c > 126) throw new Error('A barcode can only have the letters A-Z, numbers and signs.');
      values.push(c - 32);
      sum += (c - 32) * (i + 1);
    }
    values.push(sum % 103, 106);
    var widths = [];
    values.forEach(function (v) { C128[v].split('').forEach(function (w) { widths.push(Number(w)); }); });
    return widths;
  }

  return {
    KINDS: KINDS, CHOICES: CHOICES, FIELDS: FIELDS, DEFAULT: DEFAULT, MAX_LISTS: MAX_LISTS, MAX_SITES: MAX_SITES, TAG: TAG,
    tidy: tidy, same: same, qtyOf: qtyOf, isDay: isDay, cleanTag: cleanTag, tagOf: tagOf,
    stock: stock, nextTag: nextTag, findTag: findTag, tagFromCode: tagFromCode, nextDoc: nextDoc,
    cleanList: cleanList, cleanSite: cleanSite, cleanWords: cleanWords, cleanItem: cleanItem, cleanMoves: cleanMoves,
    totals: totals, docLines: docLines,
    LINE_FIELDS: LINE_FIELDS, openCount: openCount, lastCutoff: lastCutoff, cleanCountHead: cleanCountHead, countScope: countScope,
    cleanCountLine: cleanCountLine, okLine: okLine, countRows: countRows, closePlan: closePlan, readRegister: readRegister, buildRegister: buildRegister, code128: code128,
  };
});
