/*
 * Daily Costing: the Budget page (replaces the app's own "man-days × target" budget).
 *
 * Each month has its own rates (a new month starts with the rates of the month before), the number
 * of people (or units) per day, and extras added once for the month:
 *   - "Per person" / "Per unit" categories: count of the day × rate.
 *   - "Automatic" categories (Laundry, Housekeeping, ...): the day's counts of the categories they are
 *     based on × rate. Refreshment, for example, is based on Senior + Junior + ADNOC.
 *   - Extras: count × a % of a category's rate (extra meals), or count × a fixed price.
 * Each day's budget is compared with the food cost entered on the Daily Entry page (the same figure
 * as its "Total consumed"): on this page, and in the bar under the Daily Entry table.
 * Saved in db.budget (see src/domain/apps/costing.js). Only an Admin changes it: the server refuses
 * anyone else, so this page never writes db.budget for them. Loaded in <head>; it replaces the
 * app's viewBudget() once the app's script has run.
 */
(function () {
  'use strict';
  /* global db, state, render, save, toast, esc, money, qfmt, monthLabel, daysInMonth, download, cur, TITLES, item, priceFor, dayKey */
  var role = null;

  // the company's rates (December 2026 budget workbook); the first month saved starts with these
  var DEFAULT_CATS = [
    { id: 'senior', name: 'Senior', kind: 'person', rate: 17.8 },
    { id: 'junior', name: 'Junior', kind: 'person', rate: 12.53 },
    { id: 'labour', name: 'Labour', kind: 'person', rate: 7.31 },
    { id: 'parcel', name: 'Back charge / Parcel', kind: 'unit', rate: 1 },
    { id: 'site', name: 'Site Office', kind: 'person', rate: 3.18 },
    { id: 'adnoc', name: 'ADNOC', kind: 'person', rate: 29.82 },
    { id: 'asab', name: 'ASAB Parcel', kind: 'person', rate: 16 },
    { id: 'laundry', name: 'Laundry', kind: 'auto', rate: 0.05, of: ['senior', 'junior', 'labour', 'adnoc'] },
    { id: 'house', name: 'Housekeeping', kind: 'auto', rate: 0.16, of: ['senior', 'junior', 'labour', 'adnoc'] },
    { id: 'kitchen', name: 'Kitchen Cleaning', kind: 'auto', rate: 0.08, of: ['senior', 'junior', 'labour', 'adnoc'] },
    { id: 'refresh', name: 'Refreshment', kind: 'auto', rate: 1.51, of: ['senior', 'junior', 'adnoc'] },
    { id: 'dispos', name: 'Disposable', kind: 'auto', rate: 0.4, of: ['senior', 'junior', 'labour', 'adnoc'] }
  ];
  var DEFAULT_EXTRAS = [
    { id: 'xsenior', name: 'Extra meal Senior', how: 'pct', of: 'senior', value: 40, count: 0 },
    { id: 'xlabour', name: 'Extra meal Labour', how: 'pct', of: 'labour', value: 40, count: 0 }
  ];
  var KINDS = { person: 'Per person / day', unit: 'Per unit / day', auto: 'Automatic' };

  // ------------------------------------------------------------------ data
  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function num(v) { v = Number(v); return isFinite(v) && v > 0 ? v : 0; }
  function canEdit() { return role === 'admin'; }
  function newId(prefix) { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  function months() { return db && isObj(db.budget) && isObj(db.budget.months) ? db.budget.months : {}; }
  /**
   * Months saved before ASAB Parcel became a daily category get it, after the last category that is
   * entered (once: `asabDaily` marks a month that has it, so an Admin may still remove it). The old
   * monthly "ASAB Parcel" extra goes when nothing was entered in it, and gives its price.
   * Returns new lists; the month itself is not changed.
   */
  function withAsab(m) {
    var cats = Array.isArray(m.cats) ? m.cats : [], extras = Array.isArray(m.extras) ? m.extras : [];
    if (m.asabDaily || cats.some(function (c) { return c.id === 'asab'; })) return { cats: cats, extras: extras, changed: false };
    var old = extras.filter(function (e) { return e.id === 'asab'; })[0];
    var at = 0;
    cats.forEach(function (c, i) { if (c.kind !== 'auto') at = i + 1; });
    var asab = { id: 'asab', name: 'ASAB Parcel', kind: 'person', rate: old && old.how !== 'pct' && num(old.value) ? num(old.value) : 16 };
    return {
      cats: cats.slice(0, at).concat([asab], cats.slice(at)),
      extras: old && !num(old.count) ? extras.filter(function (e) { return e !== old; }) : extras,
      changed: true
    };
  }
  function shape(m) {
    var a = withAsab(m);
    return { cats: a.cats, days: isObj(m.days) ? m.days : {}, extras: a.extras };
  }
  /** The month before `mk` that has rates, or null. */
  function previousMonth(mk) {
    var all = months();
    var keys = Object.keys(all).filter(function (k) { return k < mk && isObj(all[k]) && Array.isArray(all[k].cats) && all[k].cats.length; }).sort();
    return keys.length ? keys[keys.length - 1] : null;
  }
  /** What a month without its own budget starts with: the rates and extras of the month before (counts empty). */
  function template(mk) {
    var prev = previousMonth(mk), src = prev ? shape(months()[prev]) : null;
    var extras = clone(src && src.extras.length ? src.extras : DEFAULT_EXTRAS);
    extras.forEach(function (e) { e.count = 0; });
    return { cats: clone(src ? src.cats : DEFAULT_CATS), days: {}, extras: extras, asabDaily: true };
  }
  /** The month to show (never written). */
  function monthOf(mk) { var m = months()[mk]; return isObj(m) ? shape(m) : template(mk); }
  /** The month to change (Admin only): created from the template the first time. */
  function editable(mk) {
    if (!isObj(db.budget)) db.budget = { months: {} };
    if (!isObj(db.budget.months)) db.budget.months = {};
    if (!isObj(db.budget.months[mk])) db.budget.months[mk] = template(mk);
    var m = db.budget.months[mk];
    if (!Array.isArray(m.cats)) m.cats = [];
    if (!isObj(m.days)) m.days = {};
    if (!Array.isArray(m.extras)) m.extras = [];
    var a = withAsab(m);
    if (a.changed) { m.cats = a.cats; m.extras = a.extras; }
    m.asabDaily = true;
    return m;
  }
  function store() { save(); } // the portal sends the change to the server (Admin only)

  // ------------------------------------------------------------------ sums
  function catOf(m, id) { for (var i = 0; i < m.cats.length; i++) if (m.cats[i].id === id) return m.cats[i]; return null; }
  function counted(m) { return m.cats.filter(function (c) { return c.kind !== 'auto'; }); }
  function autos(m) { return m.cats.filter(function (c) { return c.kind === 'auto'; }); }
  function countOn(m, d, id) { var day = m.days[String(d)]; return isObj(day) ? num(day[id]) : 0; }
  /** People (or units) a category is charged for on a day; an automatic one adds up the categories it is based on. */
  function catCount(m, cat, d) {
    if (cat.kind !== 'auto') return countOn(m, d, cat.id);
    return (Array.isArray(cat.of) ? cat.of : []).reduce(function (s, id) {
      var c = catOf(m, id);
      return s + (c && c.kind !== 'auto' ? countOn(m, d, id) : 0);
    }, 0);
  }
  function dayCost(m, cat, d) { return catCount(m, cat, d) * num(cat.rate); }
  function dayBudget(m, d) { return m.cats.reduce(function (s, c) { return s + dayCost(m, c, d); }, 0); }
  function monthCount(m, cat, dim) { var s = 0; for (var d = 1; d <= dim; d++) s += catCount(m, cat, d); return s; }
  function monthCost(m, cat, dim) { var s = 0; for (var d = 1; d <= dim; d++) s += dayCost(m, cat, d); return s; }
  function monthBudget(m, dim) { var s = 0; for (var d = 1; d <= dim; d++) s += dayBudget(m, d); return s; }
  function extraRate(m, e) {
    if (e.how !== 'pct') return num(e.value);
    var c = catOf(m, e.of);
    return num(e.value) / 100 * (c ? num(c.rate) : 0);
  }
  function extraAmount(m, e) { return num(e.count) * extraRate(m, e); }
  function extrasTotal(m) { return m.extras.reduce(function (s, e) { return s + extraAmount(m, e); }, 0); }
  /** The food cost entered on the Daily Entry page for a day (the same figure as its "Total consumed"). */
  function foodCost(mk, d) {
    var mo = db.months && db.months[mk], row = mo && isObj(mo.cons) ? mo.cons[String(d)] : null, s = 0;
    if (!isObj(row)) return 0;
    Object.keys(row).forEach(function (id) {
      var it = item(id), g = row[id], q = 0;
      if (!it || !isObj(g)) return;
      db.groups.forEach(function (gr) { q += num(g[gr.id]); });
      if (q) s += q * priceFor(it, dayKey(mk, d));
    });
    return s;
  }
  function monthFood(mk, dim) { var s = 0; for (var d = 1; d <= dim; d++) s += foodCost(mk, d); return s; }
  /** Budget − cost: + is under the budget, − is over it. */
  function diffText(v) { return (v < 0 ? '−' : '+') + money(Math.abs(v)); }
  function diffClass(v) { return v < 0 ? 'bud-over' : 'bud-under'; }
  function daysEntered(m, dim) {
    var n = 0;
    for (var d = 1; d <= dim; d++) if (counted(m).some(function (c) { return countOn(m, d, c.id); })) n++;
    return n;
  }
  function basedOnText(m, cat) {
    if (cat.kind !== 'auto') return KINDS[cat.kind] || KINDS.person;
    var names = (cat.of || []).map(function (id) { var c = catOf(m, id); return c && c.kind !== 'auto' ? c.name : null; }).filter(Boolean);
    return names.length ? '× (' + names.join(' + ') + ')' : 'not based on anything yet';
  }
  function extraText(m, e) {
    if (e.how !== 'pct') return '× ' + money(e.value) + ' ' + cur();
    var c = catOf(m, e.of);
    return qfmt(num(e.value)) + '% of ' + (c ? esc(c.name) + ' rate (' + money(c.rate) + ')' : 'a removed category');
  }

  // ------------------------------------------------------------------ dates
  function dateOf(mk, d) { var p = mk.split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, d); }
  function dayName(mk, d) { return dateOf(mk, d).toLocaleDateString('en', { weekday: 'long' }); }
  function shortDate(mk, d) { return dateOf(mk, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }); }

  // ------------------------------------------------------------------ page
  function $(s) { return document.querySelector(s); }
  function tab() { return state.budTab || 'log'; }

  function viewBudget() {
    if (!db) return; // the data is not loaded yet (the camp is being chosen)
    $('#topActions').innerHTML = '<button class="btn sm" id="budXls">⬇ Excel</button>';
    var mk = state.month, own = isObj(months()[mk]), prev = previousMonth(mk);
    var info = own ? '' : 'No budget saved for ' + esc(monthLabel(mk)) + ' yet. ' +
      (prev ? 'It starts with the rates of ' + esc(monthLabel(prev)) + '.' : 'It starts with the standard rates (see “Rates & extras”).');
    if (!canEdit()) info += (info ? ' ' : '') + 'Only an Admin can change the budget.';
    $('#content').innerHTML =
      '<div class="controls">' +
        '<input type="month" class="dt" id="monthPick" value="' + esc(mk) + '">' +
        '<div class="bud-tabs">' +
          [['log', 'Daily Log'], ['summary', 'Monthly Summary'], ['rates', 'Rates & extras']].map(function (t) {
            return '<button class="btn sm ' + (tab() === t[0] ? 'primary' : 'ghost') + '" data-budtab="' + t[0] + '">' + t[1] + '</button>';
          }).join('') +
        '</div>' +
        (info ? '<span class="count">' + info + '</span>' : '') +
      '</div>' +
      '<div id="budStats"></div><div id="budBody"></div>';
    $('#monthPick').onchange = function (e) { if (e.target.value) { state.month = e.target.value; render(); } };
    $('#budXls').onclick = exportXls;
    [].forEach.call(document.querySelectorAll('[data-budtab]'), function (b) {
      b.onclick = function () { state.budTab = b.dataset.budtab; render(); };
    });
    drawStats();
    if (tab() === 'summary') drawSummary();
    else if (tab() === 'rates') drawRates();
    else drawLog();
  }

  function drawStats() {
    var mk = state.month, m = monthOf(mk), dim = daysInMonth(mk);
    var bud = monthBudget(m, dim), ex = extrasTotal(m), n = daysEntered(m, dim), food = monthFood(mk, dim), diff = bud + ex - food;
    var c = '<small>' + esc(cur()) + '</small>';
    function stat(k, v, color, id, style) {
      return '<div class="stat"><span class="tag" style="background:' + color + '"></span><div class="k">' + k + '</div>' +
        '<div class="v" id="' + id + '"' + (style ? ' style="' + style + '"' : '') + '>' + v + '</div></div>';
    }
    $('#budStats').innerHTML = '<div class="stats">' +
      stat('Total budget (with extras)', money(bud + ex) + c, 'var(--accent)', 'bsTotal') +
      stat('Daily budget total', money(bud) + c, 'var(--blue)', 'bsDaily') +
      stat('Extras', money(ex) + c, 'var(--good)', 'bsExtras') +
      stat('Daily Entry cost', money(food) + c, 'var(--ink)', 'bsFood') +
      stat(diff < 0 ? 'Over budget' : 'Under budget', money(Math.abs(diff)) + c, diff < 0 ? 'var(--warn)' : 'var(--good)', 'bsDiff',
        'color:' + (diff < 0 ? 'var(--warn)' : 'var(--good)')) +
      stat('Days entered', n + ' / ' + dim, 'var(--muted-2)', 'bsDays') +
      '</div>';
  }

  // ---------------- Daily Log
  function drawLog() {
    var mk = state.month, m = monthOf(mk), dim = daysInMonth(mk), edit = canEdit();
    var cs = counted(m), as = autos(m);
    if (!m.cats.length) { $('#budBody').innerHTML = '<div class="tablecard bud-empty">No categories yet. Add them in “Rates &amp; extras”.</div>'; return; }
    var h = '<div class="bud-legend"><span class="bud-key bud-blue"></span>' + (edit ? 'Blue = you enter' : 'Blue = entered') +
      '<span class="bud-key bud-green"></span>Green = worked out automatically</div>' +
      '<div class="tablecard"><div class="tablescroll"><table class="bud-tbl" id="budLog"><thead><tr><th>#</th><th>Date</th><th>Day</th>';
    cs.forEach(function (c) { h += '<th class="t-r bud-hin">' + esc(c.name) + '<small>' + money(c.rate) + (c.kind === 'unit' ? ' / unit' : '') + '</small></th>'; });
    as.forEach(function (c) { h += '<th class="t-r bud-hauto" title="' + esc(c.name + ': ' + basedOnText(m, c) + ' × ' + money(c.rate)) + '">' + esc(c.name) + '<small>' + money(c.rate) + ' × people</small></th>'; });
    h += '<th class="t-r bud-hauto">Budget (' + esc(cur()) + ')</th>' +
      '<th class="t-r" title="The food cost entered on the Daily Entry page">Daily Entry cost<small>food consumed</small></th>' +
      '<th class="t-r">Under / Over<small>+ under · − over</small></th>' + (edit ? '<th></th>' : '') + '</tr></thead><tbody>';
    for (var d = 1; d <= dim; d++) {
      var we = dateOf(mk, d).getDay() === 5 ? ' class="bud-fri"' : '';
      h += '<tr' + we + '><td class="num bud-n">' + d + '</td><td class="num bud-date">' + esc(shortDate(mk, d)) + '</td><td>' + esc(dayName(mk, d)) + '</td>';
      cs.forEach(function (c) {
        var v = countOn(m, d, c.id);
        h += '<td class="t-r bud-cin">' + (edit
          ? '<input class="qty-in bud-in" type="number" min="0" step="any" value="' + (v || '') + '" data-bd="' + d + '" data-bc="' + esc(c.id) + '" placeholder="0">'
          : '<span class="num">' + (v ? qfmt(v) : '–') + '</span>') + '</td>';
      });
      as.forEach(function (c) { h += '<td class="t-r num bud-auto" data-k="a|' + d + '|' + esc(c.id) + '"></td>'; });
      h += '<td class="t-r amt bud-auto" data-k="b|' + d + '"></td><td class="t-r num" data-k="f|' + d + '"></td><td class="t-r num" data-k="v|' + d + '"></td>';
      if (edit) h += '<td>' + (d > 1 ? '<button class="rowact bud-copy" data-copy="' + d + '" title="Same counts as the day before">⧉</button>' : '') + '</td>';
      h += '</tr>';
    }
    h += '<tr class="tot-row"><td></td><td>TOTAL</td><td></td>';
    cs.forEach(function (c) { h += '<td class="t-r num" data-k="tc|' + esc(c.id) + '"></td>'; });
    as.forEach(function (c) { h += '<td class="t-r num" data-k="ta|' + esc(c.id) + '"></td>'; });
    h += '<td class="t-r amt" data-k="tb"></td><td class="t-r num" data-k="tf"></td><td class="t-r num" data-k="tv"></td>' + (edit ? '<td></td>' : '') + '</tr></tbody></table></div></div>';
    $('#budBody').innerHTML = h;
    fillNumbers();

    if (!edit) return;
    [].forEach.call(document.querySelectorAll('#budLog [data-bd]'), function (inp) {
      inp.onchange = function () {
        if (!canEdit()) return;
        var mm = editable(state.month), d = inp.dataset.bd, v = Math.max(0, Number(inp.value) || 0);
        if (v) { if (!isObj(mm.days[d])) mm.days[d] = {}; mm.days[d][inp.dataset.bc] = v; }
        else if (isObj(mm.days[d])) { delete mm.days[d][inp.dataset.bc]; if (!Object.keys(mm.days[d]).length) delete mm.days[d]; }
        inp.classList.toggle('filled', !!v);
        store(); fillNumbers();
      };
    });
    [].forEach.call(document.querySelectorAll('#budLog [data-copy]'), function (b) {
      b.onclick = function () {
        if (!canEdit()) return;
        var mm = editable(state.month), d = Number(b.dataset.copy), before = mm.days[String(d - 1)];
        if (!isObj(before) || !Object.keys(before).length) { toast('The day before has no counts', 'warn'); return; }
        mm.days[String(d)] = clone(before);
        store(); drawLog(); toast('Day ' + d + ': same counts as day ' + (d - 1), 'ok');
      };
    });
  }

  /** Writes every worked-out number on the page (after each change, without redrawing the inputs). */
  function fillNumbers() {
    var mk = state.month, m = monthOf(mk), dim = daysInMonth(mk);
    [].forEach.call(document.querySelectorAll('#budBody [data-k]'), function (el) {
      var k = el.dataset.k.split('|'), c = k[2] ? catOf(m, k[2]) : catOf(m, k[1]), v;
      if (k[0] === 'a') { v = c ? dayCost(m, c, Number(k[1])) : 0; el.textContent = v ? money(v) : '–'; }
      else if (k[0] === 'b') { v = dayBudget(m, Number(k[1])); el.textContent = v ? money(v) : '–'; }
      else if (k[0] === 'tc') el.textContent = c ? qfmt(monthCount(m, c, dim)) : '0';
      else if (k[0] === 'ta') el.textContent = c ? money(monthCost(m, c, dim)) : '0.00';
      else if (k[0] === 'tb') el.textContent = money(monthBudget(m, dim));
      else if (k[0] === 'f') { v = foodCost(mk, Number(k[1])); el.textContent = v ? money(v) : '–'; }
      else if (k[0] === 'tf') el.textContent = money(monthFood(mk, dim));
      else if (k[0] === 'v' || k[0] === 'tv') {
        var b = k[0] === 'v' ? dayBudget(m, Number(k[1])) : monthBudget(m, dim), f = k[0] === 'v' ? foodCost(mk, Number(k[1])) : monthFood(mk, dim);
        el.textContent = b || f ? diffText(b - f) : '–';
        el.classList.toggle('bud-over', (b || f) && b - f < 0);
        el.classList.toggle('bud-under', (b || f) && b - f >= 0);
      }
    });
    drawStats();
  }

  // ---------------- Monthly Summary
  function drawSummary() {
    var mk = state.month, m = monthOf(mk), dim = daysInMonth(mk), edit = canEdit();
    var bud = monthBudget(m, dim), ex = extrasTotal(m);
    var h = '<div class="section-h">Monthly summary — ' + esc(monthLabel(mk)) + '</div>' +
      '<div class="tablecard"><div class="tablescroll"><table class="bud-tbl"><thead><tr><th>Category</th><th>Charged for</th>' +
      '<th class="t-r">Total count</th><th class="t-r">Rate (' + esc(cur()) + ')</th><th class="t-r">Total cost (' + esc(cur()) + ')</th></tr></thead><tbody>';
    m.cats.forEach(function (c) {
      h += '<tr><td><span class="desc">' + esc(c.name) + '</span></td><td class="bud-muted">' + esc(basedOnText(m, c)) + '</td>' +
        '<td class="t-r num">' + qfmt(monthCount(m, c, dim)) + '</td><td class="t-r num">' + money(c.rate) + '</td>' +
        '<td class="t-r amt">' + money(monthCost(m, c, dim)) + '</td></tr>';
    });
    h += '<tr class="tot-row"><td>Total monthly budget</td><td></td><td></td><td></td><td class="t-r amt">' + money(bud) + '</td></tr></tbody></table></div></div>';

    h += '<div class="section-h">Extras for the month</div><div class="tablecard"><div class="tablescroll"><table class="bud-tbl" id="budExtras"><thead><tr>' +
      '<th>Extra</th><th class="t-r">Count</th><th>Price</th><th class="t-r">Amount (' + esc(cur()) + ')</th></tr></thead><tbody>';
    if (!m.extras.length) h += '<tr><td colspan="4" class="bud-muted">No extras. Add them in “Rates &amp; extras”.</td></tr>';
    m.extras.forEach(function (e) {
      var n = num(e.count);
      h += '<tr><td><span class="desc">' + esc(e.name) + '</span></td><td class="t-r bud-cin">' + (edit
        ? '<input class="qty-in bud-in ' + (n ? 'filled' : '') + '" type="number" min="0" step="any" value="' + (n || '') + '" data-xc="' + esc(e.id) + '" placeholder="0">'
        : '<span class="num">' + qfmt(n) + '</span>') + '</td>' +
        '<td class="bud-muted">' + extraText(m, e) + '</td><td class="t-r amt" data-xa="' + esc(e.id) + '">' + money(extraAmount(m, e)) + '</td></tr>';
    });
    h += '<tr class="tot-row"><td>Total extras</td><td></td><td></td><td class="t-r amt" id="budExTot">' + money(ex) + '</td></tr>' +
      '<tr class="grand-row"><td>TOTAL BUDGET (with extras)</td><td></td><td></td><td class="t-r amt" id="budGrand">' + money(bud + ex) + '</td></tr>' +
      '<tr><td>Daily Entry cost (food consumed this month)</td><td></td><td></td><td class="t-r amt">' + money(monthFood(mk, dim)) + '</td></tr>' +
      '<tr class="tot-row"><td>Under (+) / Over (−) budget</td><td></td><td></td><td class="t-r amt" id="budVsFood"></td></tr>' +
      '</tbody></table></div></div>';
    $('#budBody').innerHTML = h;
    function vsFood(total) {
      var el = $('#budVsFood'), v = total - monthFood(state.month, daysInMonth(state.month));
      el.textContent = diffText(v); el.className = 't-r amt ' + diffClass(v);
    }
    vsFood(bud + ex);

    if (!edit) return;
    [].forEach.call(document.querySelectorAll('#budExtras [data-xc]'), function (inp) {
      inp.onchange = function () {
        if (!canEdit()) return;
        var mm = editable(state.month), e = mm.extras.filter(function (x) { return x.id === inp.dataset.xc; })[0];
        if (!e) { render(); return; }
        e.count = Math.max(0, Number(inp.value) || 0);
        inp.classList.toggle('filled', !!e.count);
        store();
        var cell = document.querySelector('[data-xa="' + e.id + '"]');
        if (cell) cell.textContent = money(extraAmount(mm, e));
        var s = shape(mm);
        $('#budExTot').textContent = money(extrasTotal(s));
        var grand = monthBudget(s, daysInMonth(state.month)) + extrasTotal(s);
        $('#budGrand').textContent = money(grand);
        vsFood(grand);
        drawStats();
      };
    });
  }

  // ---------------- Rates & extras
  function drawRates() {
    var mk = state.month, m = monthOf(mk), edit = canEdit(), dis = edit ? '' : ' disabled';
    var cs = counted(m);
    var h = '<div class="bud-note">These are the rates for <b>' + esc(monthLabel(mk)) + '</b>. A new month starts with the rates of the month before; ' +
      'changing a rate here does not change other months.</div>' +
      '<div class="section-h">Rates</div><div class="tablecard"><div class="tablescroll"><table class="bud-tbl" id="budRates"><thead><tr>' +
      '<th>#</th><th>Category</th><th>Type</th><th class="t-r">Rate (' + esc(cur()) + ')</th><th>Automatic: based on</th><th>Note</th>' + (edit ? '<th></th>' : '') + '</tr></thead><tbody>';
    m.cats.forEach(function (c, i) {
      h += '<tr data-cat="' + esc(c.id) + '"><td class="num bud-n">' + (i + 1) + '</td>' +
        '<td><input class="bud-text" value="' + esc(c.name) + '" data-f="name"' + dis + '></td>' +
        '<td><select class="basesel" data-f="kind"' + dis + '>' + Object.keys(KINDS).map(function (k) {
          return '<option value="' + k + '"' + ((c.kind || 'person') === k ? ' selected' : '') + '>' + KINDS[k] + '</option>';
        }).join('') + '</select></td>' +
        '<td class="t-r"><input class="qty-in bud-in ' + (num(c.rate) ? 'filled' : '') + '" type="number" min="0" step="any" value="' + (num(c.rate) || '') + '" data-f="rate" placeholder="0"' + dis + '></td>' +
        '<td>' + (c.kind === 'auto' ? '<div class="bud-of">' + (cs.length ? cs.map(function (o) {
          return '<label><input type="checkbox" data-of="' + esc(o.id) + '"' + ((c.of || []).indexOf(o.id) >= 0 ? ' checked' : '') + dis + '> ' + esc(o.name) + '</label>';
        }).join('') : '<span class="bud-muted">Add a per-person category first</span>') + '</div>' : '<span class="bud-muted">—</span>') + '</td>' +
        '<td><input class="bud-text bud-notein" value="' + esc(c.note || '') + '" data-f="note" placeholder="' + (edit ? 'optional' : '') + '"' + dis + '></td>' +
        (edit ? '<td><button class="rowact" data-delcat title="Remove this category">✕</button></td>' : '') + '</tr>';
    });
    h += '</tbody></table></div></div>' + (edit ? '<button class="btn ghost sm" id="budAddCat" style="margin-top:10px">+ Add category</button>' : '');

    h += '<div class="section-h">Extras for the month</div><div class="tablecard"><div class="tablescroll"><table class="bud-tbl" id="budExRates"><thead><tr>' +
      '<th>Extra</th><th>Price is</th><th>Of the rate of</th><th class="t-r">% or price</th>' + (edit ? '<th></th>' : '') + '</tr></thead><tbody>';
    if (!m.extras.length) h += '<tr><td colspan="5" class="bud-muted">No extras.</td></tr>';
    m.extras.forEach(function (e) {
      var pct = e.how === 'pct';
      h += '<tr data-ex="' + esc(e.id) + '"><td><input class="bud-text" value="' + esc(e.name) + '" data-x="name"' + dis + '></td>' +
        '<td><select class="basesel" data-x="how"' + dis + '><option value="pct"' + (pct ? ' selected' : '') + '>A % of a category rate</option>' +
          '<option value="price"' + (pct ? '' : ' selected') + '>A fixed price</option></select></td>' +
        '<td>' + (pct ? '<select class="basesel" data-x="of"' + dis + '>' + cs.map(function (o) {
          return '<option value="' + esc(o.id) + '"' + (e.of === o.id ? ' selected' : '') + '>' + esc(o.name) + ' (' + money(o.rate) + ')</option>';
        }).join('') + (catOf(m, e.of) && catOf(m, e.of).kind !== 'auto' ? '' : '<option value="" selected>— choose —</option>') + '</select>' : '<span class="bud-muted">—</span>') + '</td>' +
        '<td class="t-r"><input class="qty-in bud-in ' + (num(e.value) ? 'filled' : '') + '" type="number" min="0" step="any" value="' + (num(e.value) || '') + '" data-x="value" placeholder="0"' + dis + '>' +
          '<span class="bud-unit">' + (pct ? '%' : esc(cur())) + '</span></td>' +
        (edit ? '<td><button class="rowact" data-delex title="Remove this extra">✕</button></td>' : '') + '</tr>';
    });
    h += '</tbody></table></div></div>' + (edit ? '<button class="btn ghost sm" id="budAddEx" style="margin-top:10px">+ Add extra</button>' : '');
    $('#budBody').innerHTML = h;
    if (edit) wireRates();
  }

  function wireRates() {
    function catRow(el) { var mm = editable(state.month); return catOf(mm, el.closest('[data-cat]').dataset.cat); }
    function exRow(el) { var mm = editable(state.month), id = el.closest('[data-ex]').dataset.ex; return mm.extras.filter(function (x) { return x.id === id; })[0]; }
    [].forEach.call(document.querySelectorAll('#budRates [data-f]'), function (inp) {
      inp.onchange = function () {
        if (!canEdit()) return;
        var c = catRow(inp), f = inp.dataset.f;
        if (!c) { render(); return; }
        if (f === 'name') { var n = inp.value.trim(); if (!n) { toast('Give the category a name', 'warn'); inp.value = c.name; return; } c.name = n; }
        else if (f === 'rate') { c.rate = Math.max(0, Number(inp.value) || 0); inp.classList.toggle('filled', !!c.rate); }
        else if (f === 'note') { if (inp.value.trim()) c.note = inp.value.trim(); else delete c.note; }
        else if (f === 'kind') {
          var mm = editable(state.month);
          if (inp.value === 'auto' && mm.cats.some(function (o) { return o.kind === 'auto' && (o.of || []).indexOf(c.id) >= 0; }) &&
              !confirm('Other automatic categories are based on ' + c.name + '. They will stop counting it. Continue?')) { inp.value = c.kind; return; }
          c.kind = inp.value;
          if (c.kind === 'auto') { if (!Array.isArray(c.of)) c.of = []; } else delete c.of;
        }
        store();
        if (f === 'kind' || f === 'name' || f === 'rate') drawRates(); // other rows show names, types and rates
      };
    });
    [].forEach.call(document.querySelectorAll('#budRates [data-of]'), function (box) {
      box.onchange = function () {
        if (!canEdit()) return;
        var c = catRow(box); if (!c) { render(); return; }
        var of = Array.isArray(c.of) ? c.of.slice() : [], id = box.dataset.of, at = of.indexOf(id);
        if (box.checked && at < 0) of.push(id);
        if (!box.checked && at >= 0) of.splice(at, 1);
        c.of = of; store();
      };
    });
    [].forEach.call(document.querySelectorAll('#budRates [data-delcat]'), function (b) {
      b.onclick = function () {
        if (!canEdit()) return;
        var mm = editable(state.month), c = catRow(b); if (!c) return;
        var used = Object.keys(mm.days).some(function (d) { return isObj(mm.days[d]) && num(mm.days[d][c.id]); });
        if (!confirm('Remove “' + c.name + '” from ' + monthLabel(state.month) + '?' + (used ? '\n\nIts counts for this month are removed too.' : ''))) return;
        mm.cats = mm.cats.filter(function (x) { return x.id !== c.id; });
        Object.keys(mm.days).forEach(function (d) { if (isObj(mm.days[d])) { delete mm.days[d][c.id]; if (!Object.keys(mm.days[d]).length) delete mm.days[d]; } });
        mm.cats.forEach(function (x) { if (Array.isArray(x.of)) x.of = x.of.filter(function (id) { return id !== c.id; }); });
        store(); drawRates(); drawStats();
      };
    });
    var add = $('#budAddCat');
    if (add) add.onclick = function () {
      if (!canEdit()) return;
      var mm = editable(state.month);
      mm.cats.push({ id: newId('c'), name: 'New category', kind: 'person', rate: 0 });
      store(); drawRates();
      var last = document.querySelector('#budRates tbody tr:last-child [data-f="name"]');
      if (last) { last.focus(); last.select(); }
    };

    [].forEach.call(document.querySelectorAll('#budExRates [data-x]'), function (inp) {
      inp.onchange = function () {
        if (!canEdit()) return;
        var e = exRow(inp), f = inp.dataset.x;
        if (!e) { render(); return; }
        if (f === 'name') { var n = inp.value.trim(); if (!n) { toast('Give the extra a name', 'warn'); inp.value = e.name; return; } e.name = n; }
        else if (f === 'value') { e.value = Math.max(0, Number(inp.value) || 0); inp.classList.toggle('filled', !!e.value); }
        else if (f === 'of') { if (inp.value) e.of = inp.value; else delete e.of; }
        else if (f === 'how') {
          e.how = inp.value === 'pct' ? 'pct' : 'price';
          if (e.how === 'pct' && !e.of) { var first = counted(editable(state.month))[0]; if (first) e.of = first.id; }
          if (e.how === 'price') delete e.of;
        }
        store();
        if (f === 'how') drawRates();
        drawStats();
      };
    });
    [].forEach.call(document.querySelectorAll('#budExRates [data-delex]'), function (b) {
      b.onclick = function () {
        if (!canEdit()) return;
        var mm = editable(state.month), e = exRow(b); if (!e) return;
        if (!confirm('Remove the extra “' + e.name + '” from ' + monthLabel(state.month) + '?')) return;
        mm.extras = mm.extras.filter(function (x) { return x.id !== e.id; });
        store(); drawRates(); drawStats();
      };
    });
    var addEx = $('#budAddEx');
    if (addEx) addEx.onclick = function () {
      if (!canEdit()) return;
      var mm = editable(state.month);
      mm.extras.push({ id: newId('x'), name: 'New extra', how: 'price', value: 0, count: 0 });
      store(); drawRates();
      var last = document.querySelector('#budExRates tbody tr:last-child [data-x="name"]');
      if (last) { last.focus(); last.select(); }
    };
  }

  // ------------------------------------------------------------------ Excel
  function exportXls() {
    var mk = state.month, m = monthOf(mk), dim = daysInMonth(mk), cs = counted(m), as = autos(m);
    var bud = monthBudget(m, dim), ex = extrasTotal(m), c3 = esc(cur());
    function td(v, cls) { return '<td class="' + (cls || 'R') + '">' + v + '</td>'; }
    var rates = m.cats.map(function (c, i) {
      return '<tr>' + td(i + 1) + td(esc(c.name), 'L') + td(money(c.rate)) + td(esc(basedOnText(m, c)), 'L') + td(esc(c.note || ''), 'L') + '</tr>';
    }).join('');
    var head = '<tr><th>#</th><th>Date</th><th>Day</th>' +
      cs.map(function (c) { return '<th class="in">' + esc(c.name) + '</th>'; }).join('') +
      as.map(function (c) { return '<th class="au">' + esc(c.name) + '</th>'; }).join('') + '<th class="au">Budget (' + c3 + ')</th>' +
      '<th>Daily Entry cost (' + c3 + ')</th><th>Under (+) / Over (−)</th></tr>';
    var rows = '', food = monthFood(mk, dim);
    for (var d = 1; d <= dim; d++) {
      var dayBud = dayBudget(m, d), f = foodCost(mk, d);
      rows += '<tr>' + td(d) + td(esc(shortDate(mk, d)) + ' ' + esc(mk.slice(0, 4)), 'L') + td(esc(dayName(mk, d)), 'L') +
        cs.map(function (c) { var v = countOn(m, d, c.id); return td(v ? qfmt(v) : ''); }).join('') +
        as.map(function (c) { return td(money(dayCost(m, c, d))); }).join('') + td(money(dayBud)) +
        td(money(f)) + td(dayBud || f ? diffText(dayBud - f) : '') + '</tr>';
    }
    rows += '<tr class="tot">' + td('') + td('TOTAL', 'L') + td('') +
      cs.map(function (c) { return td(qfmt(monthCount(m, c, dim))); }).join('') +
      as.map(function (c) { return td(money(monthCost(m, c, dim))); }).join('') + td(money(bud)) + td(money(food)) + td(diffText(bud - food)) + '</tr>';
    var sum = m.cats.map(function (c) {
      return '<tr>' + td(esc(c.name), 'L') + td(qfmt(monthCount(m, c, dim))) + td(money(c.rate)) + td(money(monthCost(m, c, dim))) + '</tr>';
    }).join('') + '<tr class="tot">' + td('Total monthly budget', 'L') + td('') + td('') + td(money(bud)) + '</tr>' +
      m.extras.map(function (e) {
        return '<tr>' + td(esc(e.name), 'L') + td(qfmt(num(e.count))) + td(money(extraRate(m, e))) + td(money(extraAmount(m, e))) + '</tr>';
      }).join('') +
      '<tr class="tot">' + td('Total extras', 'L') + td('') + td('') + td(money(ex)) + '</tr>' +
      '<tr class="grand">' + td('TOTAL BUDGET (with extras)', 'L') + td('') + td('') + td(money(bud + ex)) + '</tr>' +
      '<tr>' + td('Daily Entry cost (food consumed)', 'L') + td('') + td('') + td(money(food)) + '</tr>' +
      '<tr class="tot">' + td('Under (+) / Over (−) budget', 'L') + td('') + td('') + td(diffText(bud + ex - food)) + '</tr>';
    var doc = '<html><head><meta charset="utf-8"><style>body{font-family:Arial}table{border-collapse:collapse;font-size:11px}' +
      'th{background:#1b2230;color:#fff;padding:5px;border:1px solid #999}th.in{background:#1f4e8c}th.au{background:#2f7a55}' +
      'td{padding:3px 7px;border:1px solid #ccc}.L{text-align:left}.R{text-align:right}.tot td{background:#fdf1e3;font-weight:bold}' +
      '.grand td{background:#1b2230;color:#fff;font-weight:bold}h3{margin:0 0 2px}h4{margin:14px 0 4px}</style></head><body>' +
      '<h3>GLOBAL EMIRATES SERVICES CO L.L.C</h3><div>Budget — ' + esc(monthLabel(mk)) + '</div>' +
      '<h4>Rates</h4><table border="1"><thead><tr><th>#</th><th class="L">Category</th><th>Rate (' + c3 + ')</th><th class="L">Charged for</th><th class="L">Note</th></tr></thead><tbody>' + rates + '</tbody></table>' +
      '<h4>Daily Log</h4><table border="1"><thead>' + head + '</thead><tbody>' + rows + '</tbody></table>' +
      '<h4>Monthly Summary</h4><table border="1"><thead><tr><th class="L">Category</th><th>Total count</th><th>Rate (' + c3 + ')</th><th>Total cost (' + c3 + ')</th></tr></thead><tbody>' + sum + '</tbody></table>' +
      '</body></html>';
    download('GES_budget_' + mk + '.xls', '﻿' + doc, 'application/vnd.ms-excel');
    toast('Budget exported', 'ok');
  }

  // ------------------------------------------------------------------ Daily Entry
  /** Adds the day's budget and Under / Over to the bar under the Daily Entry table (for everyone, read-only). */
  function receiptBudget() {
    var bar = document.getElementById('receipt'), grand = bar && bar.querySelector('.grand');
    if (!grand || state.view !== 'daily') return;
    var mk = state.month, d = Number(state.day), bud = dayBudget(monthOf(mk), d), f = foodCost(mk, d), v = bud - f;
    var html = '<div class="sep"></div><div class="grp bud-rgrp" title="This day\'s budget from the Budget page"><span class="gn">Day budget</span><span class="gv">' +
      (bud ? money(bud) : '—') + '</span></div>';
    if (bud) {
      html += '<div class="grp bud-rgrp"><span class="gn">' + (v < 0 ? 'Over budget' : 'Under budget') + '</span>' +
        '<span class="gv ' + (v < 0 ? 'bud-rover' : 'bud-runder') + '">' + money(Math.abs(v)) + '</span></div>';
    }
    grand.insertAdjacentHTML('beforebegin', html);
  }

  // ------------------------------------------------------------------ install
  // read-only sums for Cost by Category (costing-clean.js: cleaning parts against their budget)
  window.GESBudget = { monthOf: monthOf, dayCost: dayCost, monthCost: monthCost };

  function install() {
    window.viewBudget = viewBudget;
    var receipt = window.updateReceipt;
    window.updateReceipt = function () { receipt.apply(this, arguments); receiptBudget(); };
    TITLES.budget = ['Budget', 'Rates × people per day, with the month’s extras'];
    // the old "cost centers & budget rules" belonged to the old budget: the rates are now on the Budget page
    var settings = window.viewSettings;
    window.viewSettings = function () {
      settings.apply(this, arguments);
      var list = document.getElementById('ccList'), card = list && list.closest('.tablecard');
      if (card) card.remove();
    };
  }

  var installed = false;
  window.GESApp.ready.then(function (r) {
    role = r.role;
    if (installed && state.view === 'budget') render(); // now with the Admin's inputs
  });
  document.addEventListener('DOMContentLoaded', function () {
    try { install(); installed = true; }
    catch (e) { console.error(e); window.GESPortal && window.GESPortal.notice('budfail', 'The Budget page could not start: ' + e.message, { kind: 'error' }); }
  });
})();
