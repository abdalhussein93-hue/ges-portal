/*
 * Daily Costing: the numbers behind "Why the cost changed" (costing-why.js) and the cleaning split of
 * Cost by Category (costing-clean.js). No screen here, so it is tested on its own (test/unit/costing-insight.test.js).
 *
 * Why the cost changed — two periods are compared (a day with another day, or a month with the month before).
 * The change in cost is split into three parts that always add up to the change exactly:
 *   people   more or fewer people fed: the first period's cost × (people now ÷ people then − 1)
 *   prices   the same quantities at the new prices: quantity now × (average price now − average price then)
 *   usage    what is left: more or less used for each person (and items that were not used in both periods)
 * People are the per-person counts of the Budget page (db.budget); a day without them uses the Man-days
 * (months[mk].manday). Without people the people part cannot be told apart, so it stays in "usage".
 *
 * Cleaning split — the items of the one category "HOUSE KEEPING LAUNDRY AND KITCHEN CLEANING DISPOSABLE ITEMS"
 * are each put in Housekeeping, Laundry, Kitchen Cleaning or Disposable. An Admin's choice is kept in
 * db.cleanSplit = {items: {itemId: 'house'|'laundry'|'kitchen'|'dispos'}}; an item without one is placed by
 * its name (a guess, shown as such), or stays "Not sorted yet".
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GESCostInsight = factory();
})(this, function () {
  'use strict';

  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function num(v) { v = Number(v); return isFinite(v) && v > 0 ? v : 0; }
  var EPS = 1e-9;

  // ------------------------------------------------------------------ cleaning split
  var PARTS = [
    { id: 'house', name: 'Housekeeping' },
    { id: 'laundry', name: 'Laundry' },
    { id: 'kitchen', name: 'Kitchen Cleaning' },
    { id: 'dispos', name: 'Disposable' }
  ];
  var UNSORTED = 'Not sorted yet';
  // first match wins: laundry and kitchen words before the general ones
  var RULES = [
    ['laundry', /LAUNDRY|SOFTENER|STARCH|WASHING POWDER|DETERGENT POWDER|STAIN REMOVER|IRON/],
    ['kitchen', /DISH|DEGREAS|OVEN|GRILL|SANITI[SZ]|STEEL WOOL|SCOUR|SCRUB|SPONGE|POT |KITCHEN|RINSE|CHLORINE TEST|PROBE WIPE|SANTAB|FOOD SAFE|DESCAL|STEEL POLISH/],
    ['dispos', /PLATE|CUP|SPOON|FORK|KNIFE|CUTLERY|FOIL|CLING|CONTAINER|FOOD CONT|BAG|NAPKIN|STRAW|LID|BOWL|CHOPSTICK|APRON|CAP|GLOVE|BOX|WRAP|BUTTER PAPER|TOOTH ?PICK|HAIR ?NET|STIRRER|SKEWER|PAPER|TRAY|MASK/],
    ['house', /FLOOR|TOILET|GLASS CLEAN|AIR FRESH|MOP|BROOM|DUST|HAND WASH|SOAP|BIN|BRUSH|PHENYL|WIPER|CARPET|FURNITURE|INSECT|NAPHTHALENE|PLUNGER|DETTOL|DISINFECT|MULTI ?CLEAN|DISPENSER|TISSUE|BLEACH|CLOROX|HARPIC|DETERGENT|BUCKET|GARBAGE|TRASH|URINAL|ODONIL|CLEANER|TORK|SPRAY BOTTLE/]
  ];
  function partName(id) { for (var i = 0; i < PARTS.length; i++) if (PARTS[i].id === id) return PARTS[i].name; return UNSORTED; }
  function isPart(id) { return PARTS.some(function (p) { return p.id === id; }); }
  /** The one category that is split. */
  function isCleaningCat(cat) {
    var c = String(cat || '').toUpperCase();
    return /HOUSE\s*KEEP/.test(c) && /LAUNDRY|DISPOS|CLEAN/.test(c);
  }
  /** Where an item's name suggests it goes, or null. */
  function suggest(desc) {
    var d = ' ' + String(desc || '').toUpperCase().replace(/\s+/g, ' ') + ' ';
    for (var i = 0; i < RULES.length; i++) if (RULES[i][1].test(d)) return RULES[i][0];
    return null;
  }
  function saved(db) { return db && isObj(db.cleanSplit) && isObj(db.cleanSplit.items) ? db.cleanSplit.items : {}; }
  /** {id, how: 'saved'|'guess'|'none'} for an item of the cleaning category, null for any other item. */
  function placeOf(db, it) {
    if (!it || !isCleaningCat(it.cat)) return null;
    var s = saved(db)[it.id];
    if (isPart(s)) return { id: s, how: 'saved' };
    var g = suggest(it.desc);
    return g ? { id: g, how: 'guess' } : { id: null, how: 'none' };
  }
  /** The category an item is counted in: its own, or for a cleaning item the part it is in. */
  function catKey(db, it) {
    var p = placeOf(db, it);
    if (!p) return it ? it.cat : '';
    return p.id ? partName(p.id) : UNSORTED;
  }
  /**
   * The categories in the app's order, the cleaning category replaced by its parts.
   * @returns {{key: string, sub: boolean, parent?: string}[]}  "Not sorted yet" only when `used` has it
   */
  function catList(db, used) {
    var out = [];
    (db && Array.isArray(db.categories) ? db.categories : []).forEach(function (c) {
      if (!isCleaningCat(c)) { out.push({ key: c, sub: false }); return; }
      PARTS.forEach(function (p) { out.push({ key: p.name, sub: true, parent: c }); });
      if (used && used[UNSORTED]) out.push({ key: UNSORTED, sub: true, parent: c });
    });
    return out;
  }
  /** How the cleaning items are placed now: {items: [{it, place}], saved, guess, none}. */
  function cleaningItems(db) {
    var list = (db && Array.isArray(db.items) ? db.items : []).filter(function (it) { return isCleaningCat(it.cat); });
    var out = { items: [], saved: 0, guess: 0, none: 0 };
    list.forEach(function (it) { var p = placeOf(db, it); out[p.how]++; out.items.push({ it: it, place: p }); });
    return out;
  }

  // ------------------------------------------------------------------ dates
  function daysIn(mk) { var p = mk.split('-'); return new Date(Date.UTC(Number(p[0]), Number(p[1]), 0)).getUTCDate(); }
  function monthBefore(mk) {
    var y = Number(mk.slice(0, 4)), m = Number(mk.slice(5, 7)) - 1;
    if (m < 1) { m = 12; y--; }
    return y + '-' + String(m).padStart(2, '0');
  }
  /** The day `delta` days away: {mk, d}. */
  function shift(mk, d, delta) {
    var t = new Date(Date.UTC(Number(mk.slice(0, 4)), Number(mk.slice(5, 7)) - 1, Number(d) + delta));
    return { mk: t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0'), d: t.getUTCDate() };
  }
  function range(mk, from, to) { var a = []; for (var d = from; d <= to; d++) a.push({ mk: mk, d: d }); return a; }

  // ------------------------------------------------------------------ reading the data
  function monthOf(db, mk) { return db && isObj(db.months) && isObj(db.months[mk]) ? db.months[mk] : null; }
  /** A day's section in a month ("5" or "05"). */
  function dayIn(section, d) {
    if (!isObj(section)) return null;
    if (isObj(section[String(d)])) return section[String(d)];
    var two = String(d).padStart(2, '0');
    return isObj(section[two]) ? section[two] : null;
  }
  function consRow(db, mk, d) { var m = monthOf(db, mk); return m ? dayIn(m.cons, d) : null; }
  function hasCons(db, mk, d) {
    var row = consRow(db, mk, d);
    if (!row) return false;
    return Object.keys(row).some(function (id) { var g = row[id]; return isObj(g) && Object.keys(g).some(function (k) { return num(g[k]); }); });
  }
  /** The last day of a month with something used, or 0. */
  function lastDayUsed(db, mk) { for (var d = daysIn(mk); d >= 1; d--) if (hasCons(db, mk, d)) return d; return 0; }

  function budgetMonth(db, mk) {
    var b = db && isObj(db.budget) && isObj(db.budget.months) ? db.budget.months[mk] : null;
    return isObj(b) ? b : null;
  }
  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z]/g, ''); }
  var SAME = { worker: 'labour', workers: 'labour', labor: 'labour' };
  function sameName(a, b) { a = norm(a); b = norm(b); a = SAME[a] || a; b = SAME[b] || b; return !!a && a === b; }
  /**
   * People fed on a day: the per-person counts of the Budget page; without them, the Man-days.
   * @returns {{total: number, byGroup: Object<string, number>, from: 'budget'|'mandays'|null}}
   *   byGroup: only the groups whose name is also a Budget category (Senior, Junior, Worker = Labour, ...)
   */
  function peopleOn(db, mk, d) {
    var groups = db && Array.isArray(db.groups) ? db.groups : [];
    var out = { total: 0, byGroup: {}, from: null };
    var b = budgetMonth(db, mk), counts = b && isObj(b.days) ? dayIn(b.days, d) : null;
    if (counts && Array.isArray(b.cats)) {
      b.cats.forEach(function (c) {
        if (!c || c.kind === 'auto' || c.kind === 'unit') return;
        var n = num(counts[c.id]);
        if (!n) return;
        out.total += n;
        groups.forEach(function (g) { if (sameName(g.name, c.name)) out.byGroup[g.id] = (out.byGroup[g.id] || 0) + n; });
      });
      if (out.total) { out.from = 'budget'; return out; }
    }
    var m = monthOf(db, mk), md = m ? dayIn(m.manday, d) : null;
    if (md) {
      groups.forEach(function (g) { var n = num(md[g.id]); if (n) { out.total += n; out.byGroup[g.id] = n; } });
      if (out.total) out.from = 'mandays';
    }
    return out;
  }

  /**
   * Everything used in a period.
   * @param {{mk: string, d: number}[]} days
   * @param {function} priceFor  the app's priceFor(item, 'YYYY-MM-DD')
   * @param {function} [keyOf]   the category an item counts in (default: catKey)
   */
  function facts(db, days, priceFor, keyOf) {
    keyOf = keyOf || function (it) { return catKey(db, it); };
    var items = {}, groups = {}, byId = {};
    (db.items || []).forEach(function (it) { byId[it.id] = it; });
    var out = { cost: 0, people: 0, days: days.length, daysUsed: 0, noPeople: [], zeroPrice: {}, items: items, groups: groups, peopleByGroup: {}, groupKnown: {} };
    var gl = Array.isArray(db.groups) ? db.groups : [];
    gl.forEach(function (g) { groups[g.id] = {}; out.peopleByGroup[g.id] = 0; out.groupKnown[g.id] = true; });
    days.forEach(function (x) {
      var row = consRow(db, x.mk, x.d), used = false, key = x.mk + '-' + String(x.d).padStart(2, '0');
      if (row) {
        Object.keys(row).forEach(function (id) {
          var it = byId[id], g = row[id];
          if (!it || !isObj(g)) return;
          var p = Number(priceFor(it, key)) || 0;
          gl.forEach(function (gr) {
            var q = num(g[gr.id]);
            if (!q) return;
            used = true;
            var c = q * p;
            var a = items[id] || (items[id] = { q: 0, c: 0, cat: keyOf(it) });
            a.q += q; a.c += c;
            var b = groups[gr.id][id] || (groups[gr.id][id] = { q: 0, c: 0, cat: a.cat });
            b.q += q; b.c += c;
            out.cost += c;
            if (!p) out.zeroPrice[id] = true;
          });
        });
      }
      var ppl = peopleOn(db, x.mk, x.d);
      if (used) out.daysUsed++;
      if (used && !ppl.total) out.noPeople.push(key);
      out.people += ppl.total;
      gl.forEach(function (gr) {
        if (ppl.byGroup[gr.id]) out.peopleByGroup[gr.id] += ppl.byGroup[gr.id];
        else if (used && groupUsed(row, gr.id)) out.groupKnown[gr.id] = false;
      });
    });
    gl.forEach(function (gr) { if (!out.peopleByGroup[gr.id]) out.groupKnown[gr.id] = false; });
    return out;
  }
  function groupUsed(row, gid) { return !!row && Object.keys(row).some(function (id) { return isObj(row[id]) && num(row[id][gid]); }); }

  /**
   * Splits the change from `a` to `b` (maps itemId -> {q, c, cat}) into people, prices and usage.
   * @param {number} na  people in the first period (0 = not known)
   * @param {number} nb  people in the second period
   */
  function split(a, b, na, nb) {
    var ca = 0, cb = 0, ids = {};
    Object.keys(a).forEach(function (id) { ids[id] = 1; ca += a[id].c; });
    Object.keys(b).forEach(function (id) { ids[id] = 1; cb += b[id].c; });
    var known = na > 0 && nb > 0, ratio = known ? nb / na : 1;
    var rows = Object.keys(ids).map(function (id) {
      var x = a[id] || { q: 0, c: 0 }, y = b[id] || { q: 0, c: 0 };
      var pa = x.q ? x.c / x.q : 0, pb = y.q ? y.c / y.q : 0, both = x.q > 0 && y.q > 0;
      var price = both ? y.q * (pb - pa) : 0;
      var qty = both ? pa * (y.q - x.q) : y.c - x.c;
      var people = x.c * (ratio - 1);
      return {
        id: id, cat: (y.q ? y.cat : x.cat) || (b[id] || a[id]).cat,
        qa: x.q, qb: y.q, ca: x.c, cb: y.c, pa: pa, pb: pb,
        kind: both ? 'both' : y.q ? 'new' : 'gone',
        diff: y.c - x.c, price: price, people: people, usage: qty - people,
        perA: known ? x.q / na : null, perB: known ? y.q / nb : null
      };
    });
    var price = 0, people = 0, usage = 0;
    rows.forEach(function (r) { price += r.price; people += r.people; usage += r.usage; });
    return {
      a: ca, b: cb, diff: cb - ca, pct: ca > EPS ? (cb - ca) / ca * 100 : null,
      na: na, nb: nb, known: known,
      perA: known ? ca / na : null, perB: known ? cb / nb : null,
      price: price, people: people, usage: usage, rows: rows
    };
  }
  /** The same split added up by category. */
  function byCat(s) {
    var cats = {};
    s.rows.forEach(function (r) {
      var c = cats[r.cat] || (cats[r.cat] = { cat: r.cat, a: 0, b: 0, diff: 0, price: 0, people: 0, usage: 0 });
      c.a += r.ca; c.b += r.cb; c.diff += r.diff; c.price += r.price; c.people += r.people; c.usage += r.usage;
    });
    return Object.keys(cats).map(function (k) { return cats[k]; }).sort(function (x, y) { return Math.abs(y.diff) - Math.abs(x.diff); });
  }

  /**
   * The whole comparison.
   * @param {{mode: 'day'|'month', mk: string, d?: number, vs?: 'prev'|'week', same?: boolean}} q
   *   day: day d of mk with the day before (vs 'prev') or the same day a week before (vs 'week')
   *   month: mk with the month before; `same` (default true) compares only the days 1..n that mk has so far
   */
  function periods(db, q) {
    if (q.mode === 'day') {
      var d = Number(q.d), back = shift(q.mk, d, q.vs === 'week' ? -7 : -1);
      return { a: [back], b: [{ mk: q.mk, d: d }] };
    }
    var prev = monthBefore(q.mk), n = daysIn(q.mk);
    if (q.same !== false) n = lastDayUsed(db, q.mk) || n;
    var whole = n >= daysIn(q.mk);
    return { a: range(prev, 1, whole ? daysIn(prev) : Math.min(n, daysIn(prev))), b: range(q.mk, 1, n), whole: whole };
  }
  function compare(db, q, priceFor, keyOf) {
    var p = periods(db, q);
    var A = facts(db, p.a, priceFor, keyOf), B = facts(db, p.b, priceFor, keyOf);
    var all = split(A.items, B.items, A.people, B.people);
    var groups = (db.groups || []).map(function (g) {
      var na = A.groupKnown[g.id] ? A.peopleByGroup[g.id] : 0, nb = B.groupKnown[g.id] ? B.peopleByGroup[g.id] : 0;
      var s = split(A.groups[g.id] || {}, B.groups[g.id] || {}, na, nb);
      s.id = g.id; s.name = g.name;
      return s;
    });
    var zero = {};
    Object.keys(A.zeroPrice).concat(Object.keys(B.zeroPrice)).forEach(function (id) { zero[id] = 1; });
    return {
      q: q, a: p.a, b: p.b, whole: p.whole, A: A, B: B, all: all, cats: byCat(all), groups: groups,
      checks: { noPeople: A.noPeople.concat(B.noPeople), zeroPrice: Object.keys(zero), emptyA: !A.daysUsed, emptyB: !B.daysUsed }
    };
  }

  /**
   * Days of a month that cost much more (or less) than usual: per person when the people are known,
   * otherwise the whole day. Usual = the median of the month's days.
   * @returns {{d, cost, people, per, vs: number}[]}  vs: how far from usual, in % (+ = more)
   */
  function unusualDays(db, mk, priceFor, limit) {
    var list = [];
    for (var d = 1; d <= daysIn(mk); d++) {
      if (!hasCons(db, mk, d)) continue;
      var f = facts(db, [{ mk: mk, d: d }], priceFor, function () { return ''; });
      list.push({ d: d, cost: f.cost, people: f.people, per: f.people ? f.cost / f.people : null });
    }
    var withPeople = list.filter(function (x) { return x.per != null; });
    var usePer = withPeople.length >= Math.max(3, list.length / 2);
    var base = median((usePer ? withPeople : list).map(function (x) { return usePer ? x.per : x.cost; }));
    if (!base) return [];
    var out = (usePer ? withPeople : list).map(function (x) {
      return { d: x.d, cost: x.cost, people: x.people, per: x.per, by: usePer ? 'person' : 'day', vs: ((usePer ? x.per : x.cost) / base - 1) * 100 };
    }).filter(function (x) { return Math.abs(x.vs) >= (limit || 20); });
    return out.sort(function (x, y) { return Math.abs(y.vs) - Math.abs(x.vs); });
  }
  function median(a) {
    if (!a.length) return 0;
    a = a.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  // ------------------------------------------------------------------ the answer in words
  /**
   * The explanation as short sentences, biggest reason first.
   * @param {object} r  compare()
   * @param {{money: function, qty: function, name: function(itemId): string, label: {a: string, b: string}}} f
   * @returns {{head: string, tone: 'up'|'down'|'flat', lines: string[]}}
   */
  function explain(r, f) {
    var s = r.all, m = f.money, signed = function (n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + m(Math.abs(n)); };
    var pctT = function (p) { return p == null ? '' : ' (' + (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p).toFixed(1) + '%)'; };
    if (r.checks.emptyA && r.checks.emptyB) return { head: 'Nothing was used in either period.', tone: 'flat', lines: [] };
    if (r.checks.emptyB) return { head: 'Nothing has been entered for ' + f.label.b + ' yet.', tone: 'flat', lines: [] };
    if (r.checks.emptyA) return { head: 'Nothing was entered for ' + f.label.a + ', so there is nothing to compare with.', tone: 'flat', lines: [] };
    var tone = s.diff > 0.005 ? 'up' : s.diff < -0.005 ? 'down' : 'flat';
    var head = tone === 'flat'
      ? 'The cost did not change: ' + m(s.b) + ' in ' + f.label.b + ' and in ' + f.label.a + '.'
      : 'The cost went ' + (tone === 'up' ? 'up' : 'down') + ' by ' + m(Math.abs(s.diff)) + pctT(s.pct) + ': ' + m(s.b) + ' in ' + f.label.b + ' against ' + m(s.a) + ' in ' + f.label.a + '.';
    var lines = [];
    if (s.known) {
      var pp = s.perA ? (s.perB / s.perA - 1) * 100 : null;
      lines.push({ v: Infinity, t: 'Cost per person: ' + m(s.perA) + ' → ' + m(s.perB) + pctT(pp) + '.' });
    }
    var top = function (key, sign, n) {
      return s.rows.filter(function (x) { return x[key] * sign > 0.005; }).sort(function (x, y) { return Math.abs(y[key]) - Math.abs(x[key]); }).slice(0, n || 3);
    };
    var dir = function (v) { return v >= 0 ? 1 : -1; };
    if (s.known && Math.abs(s.people) > 0.005) {
      lines.push({ v: Math.abs(s.people), t: (s.nb > s.na ? 'More' : 'Fewer') + ' people: ' + f.qty(s.nb) + ' instead of ' + f.qty(s.na) +
        ' (' + (s.nb > s.na ? '+' : '−') + f.qty(Math.abs(s.nb - s.na)) + '). That ' + (s.people > 0 ? 'adds ' : 'saves ') + m(Math.abs(s.people)) + '.' });
    }
    if (Math.abs(s.price) > 0.005) {
      var tp = top('price', dir(s.price)).map(function (x) {
        var pc = x.pa ? (x.pb / x.pa - 1) * 100 : null;
        return f.name(x.id) + pctT(pc) + ' ' + signed(x.price);
      });
      lines.push({ v: Math.abs(s.price), t: 'Prices: ' + signed(s.price) + ' for the same quantities' + (tp.length ? ', mainly ' + tp.join(', ') : '') + '.' });
    }
    if (Math.abs(s.usage) > 0.005) {
      var cat = byCat(s).filter(function (c) { return c.usage * dir(s.usage) > 0.005; }).sort(function (x, y) { return Math.abs(y.usage) - Math.abs(x.usage); })[0];
      var tu = top('usage', dir(s.usage)).map(function (x) {
        if (x.kind === 'new') return f.name(x.id) + ' (not used before) ' + signed(x.usage);
        if (x.kind === 'gone') return f.name(x.id) + ' (not used now) ' + signed(x.usage);
        return f.name(x.id) + ' ' + (s.known ? f.qty(x.perB) + ' a person instead of ' + f.qty(x.perA) : f.qty(x.qb) + ' instead of ' + f.qty(x.qa)) + ' ' + signed(x.usage);
      });
      lines.push({ v: Math.abs(s.usage), t: (s.known ? (s.usage > 0 ? 'More' : 'Less') + ' used for each person: ' : (s.usage > 0 ? 'More' : 'Less') + ' used: ') + signed(s.usage) +
        (cat ? ', mostly ' + cat.cat + ' (' + signed(cat.usage) + ')' : '') + (tu.length ? '. Biggest: ' + tu.join(', ') : '') + '.' });
    }
    if (!s.known) lines.push({ v: -1, t: 'The number of people is not entered for every day (Budget page), so the effect of more or fewer people cannot be separated: it is counted in "used".' });
    lines.sort(function (x, y) { return y.v - x.v; });
    return { head: head, tone: tone, lines: lines.map(function (x) { return x.t; }) };
  }

  return {
    PARTS: PARTS, UNSORTED: UNSORTED, isCleaningCat: isCleaningCat, suggest: suggest, placeOf: placeOf, catKey: catKey,
    catList: catList, cleaningItems: cleaningItems, partName: partName, isPart: isPart,
    daysIn: daysIn, monthBefore: monthBefore, shift: shift, lastDayUsed: lastDayUsed, peopleOn: peopleOn,
    facts: facts, split: split, byCat: byCat, periods: periods, compare: compare, unusualDays: unusualDays, explain: explain
  };
});
