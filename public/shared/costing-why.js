/*
 * Daily Costing: the page "Why the cost changed" (Admin only).
 *
 * Compares a day with the day before (or the same day a week before), or a month with the month before
 * (on the same days), and explains the change in words: more or fewer people, prices, and more or less
 * used for each person; then by group, by category (the cleaning category split in its parts), the items
 * that changed it most, the unusual days of the month and what is missing in the data.
 * The numbers come from costing-insight.js. Nothing here saves data. The page and its menu link are shown
 * only to an Admin of the app (the other roles can already see these figures on Cost by Category and
 * Reports; this page only explains them). Loaded in <head>, after costing-insight.js.
 */
(function () {
  'use strict';
  /* global db, state, render, go, item, priceFor, money, qfmt, esc, cur, monthLabel, daysInMonth, download, toast, TITLES, updateAlertBadge */
  var I = window.GESCostInsight;
  var role = null;
  var TOP_ITEMS = 15;

  function $(s) { return document.querySelector(s); }
  function isAdmin() { return role === 'admin'; }
  function signed(n) { return (n > 0.005 ? '+' : n < -0.005 ? '−' : '') + money(Math.abs(n)); }
  function tone(n) { return n > 0.005 ? 'why-up' : n < -0.005 ? 'why-down' : 'why-flat'; }
  function pctOf(a, b) { return a > 0 ? (b / a - 1) * 100 : null; }
  function pctText(p) { return p == null ? '' : (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p).toFixed(1) + '%'; }
  function keyOf(it) { return I.catKey(db, it); }
  function itemName(id) { var it = item(id); return it ? it.desc : id; }
  function dateText(x) {
    var t = new Date(Date.UTC(Number(x.mk.slice(0, 4)), Number(x.mk.slice(5, 7)) - 1, x.d));
    return t.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  function periodText(days) {
    if (days.length === 1) return dateText(days[0]);
    var a = days[0], b = days[days.length - 1];
    return a.d + '–' + b.d + ' ' + monthLabel(a.mk);
  }

  // ------------------------------------------------------------------ what is asked
  function ask() {
    var w = state.why || (state.why = {});
    if (w.mode !== 'month') w.mode = 'day';
    if (!w.mk) w.mk = state.month;
    var dim = I.daysIn(w.mk);
    if (!w.d) { // the first time: the day chosen in the app, or the last day with something entered before it
      var last = I.lastDayUsed(db, w.mk);
      w.d = Math.min(Number(state.day) || 1, dim);
      if (last && last < w.d) w.d = last;
    }
    if (w.d > dim) w.d = dim;
    if (w.vs !== 'week') w.vs = 'prev';
    if (w.same !== false) w.same = true;
    return w;
  }
  function result() {
    var w = ask();
    var r = I.compare(db, { mode: w.mode, mk: w.mk, d: w.d, vs: w.vs, same: w.same }, priceFor, keyOf);
    r.label = { a: periodText(r.a), b: periodText(r.b) };
    r.text = I.explain(r, { money: money, qty: qfmt, name: itemName, label: r.label });
    return r;
  }

  // ------------------------------------------------------------------ page
  function viewWhy() {
    if (!db) return;
    if (!isAdmin()) { $('#content').innerHTML = '<div class="tablecard why-empty">Only an Admin can open this page.</div>'; return; }
    var w = ask();
    $('#topActions').innerHTML = '<button class="btn sm" id="whyPrint">🖨 Print</button><button class="btn sm" id="whyXls">⬇ Excel</button>';
    var iso = w.mk + '-' + String(w.d).padStart(2, '0');
    $('#content').innerHTML =
      '<div class="controls why-controls">' +
        '<div class="why-seg"><button class="btn sm ' + (w.mode === 'day' ? 'primary' : 'ghost') + '" data-whymode="day">A day</button>' +
          '<button class="btn sm ' + (w.mode === 'month' ? 'primary' : 'ghost') + '" data-whymode="month">A month</button></div>' +
        (w.mode === 'day'
          ? '<input type="date" class="dt" id="whyDay" value="' + esc(iso) + '">' +
            '<select class="sel" id="whyVs"><option value="prev"' + (w.vs === 'prev' ? ' selected' : '') + '>compared with the day before</option>' +
              '<option value="week"' + (w.vs === 'week' ? ' selected' : '') + '>compared with the same day last week</option></select>'
          : '<input type="month" class="dt" id="whyMonth" value="' + esc(w.mk) + '">' +
            '<label class="why-check"><input type="checkbox" id="whySame"' + (w.same ? ' checked' : '') + '> only the days entered so far</label>') +
      '</div><div id="whyBody"></div>';
    [].forEach.call(document.querySelectorAll('[data-whymode]'), function (b) {
      b.onclick = function () { w.mode = b.dataset.whymode; viewWhy(); };
    });
    var day = $('#whyDay');
    if (day) day.onchange = function () {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day.value)) return;
      w.mk = day.value.slice(0, 7); w.d = Number(day.value.slice(8)); drawWhy();
    };
    var vs = $('#whyVs');
    if (vs) vs.onchange = function () { w.vs = vs.value; drawWhy(); };
    var mon = $('#whyMonth');
    if (mon) mon.onchange = function () { if (mon.value) { w.mk = mon.value; drawWhy(); } };
    var same = $('#whySame');
    if (same) same.onchange = function () { w.same = same.checked; drawWhy(); };
    $('#whyPrint').onclick = function () { output('print'); };
    $('#whyXls').onclick = function () { output('excel'); };
    drawWhy();
  }

  function drawWhy() {
    var host = $('#whyBody');
    if (!host) return;
    var r = result(), s = r.all, c = '<small>' + esc(cur()) + '</small>';
    var h = '<div class="why-answer why-' + r.text.tone + '"><div class="why-head">' + esc(r.text.head) + '</div>' +
      (r.text.lines.length ? '<ul>' + r.text.lines.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' : '') + '</div>';
    if (r.checks.emptyA || r.checks.emptyB) { host.innerHTML = h + checksHtml(r) + unusualHtml(r); wire(); return; }

    function stat(k, v, sub, cls) { return '<div class="stat why-stat ' + (cls || '') + '"><div class="k">' + k + '</div><div class="v">' + v + '</div>' + (sub ? '<div class="why-sub">' + sub + '</div>' : '') + '</div>'; }
    h += '<div class="stats why-stats">' +
      stat(esc(r.label.a), money(s.a) + c, s.known ? qfmt(s.na) + ' people · ' + money(s.perA) + ' a person' : 'people not entered') +
      stat(esc(r.label.b), money(s.b) + c, s.known ? qfmt(s.nb) + ' people · ' + money(s.perB) + ' a person' : 'people not entered') +
      stat('Change', '<span class="' + tone(s.diff) + '">' + signed(s.diff) + '</span>' + c, '<span class="' + tone(s.diff) + '">' + pctText(s.pct) + '</span>', s.diff > 0.005 ? 'why-bad' : s.diff < -0.005 ? 'why-good' : '') +
      (s.known ? stat('Cost per person', '<span class="' + tone(s.perB - s.perA) + '">' + signed(s.perB - s.perA) + '</span>' + c, pctText(pctOf(s.perA, s.perB))) : '') +
      '</div>';

    // where the change comes from
    var parts = [['More or fewer people', s.people, s.known ? qfmt(s.na) + ' → ' + qfmt(s.nb) + ' people' : 'people not entered for every day'],
      ['Prices', s.price, 'the same quantities at the new prices'],
      [s.known ? 'Used for each person' : 'Quantities used', s.usage, s.known ? 'more or less used per person, new or stopped items' : 'includes the effect of more or fewer people']];
    var max = Math.max.apply(null, [0.01].concat(parts.map(function (p) { return Math.abs(p[1]); })));
    h += '<div class="section-h">Where the change comes from</div><div class="tablecard why-parts">' +
      parts.map(function (p) {
        return '<div class="why-bar"><span class="why-bl">' + esc(p[0]) + '<small>' + esc(p[2]) + '</small></span>' +
          '<div class="why-track"><div class="why-mid"></div><div class="why-fill ' + tone(p[1]) + '" style="' + (p[1] >= 0 ? 'left:50%' : 'right:50%') + ';width:' + (Math.abs(p[1]) / max * 50).toFixed(1) + '%"></div></div>' +
          '<span class="why-bv ' + tone(p[1]) + '">' + signed(p[1]) + '</span></div>';
      }).join('') +
      '<div class="why-bar why-total"><span class="why-bl">Total change</span><div></div><span class="why-bv ' + tone(s.diff) + '">' + signed(s.diff) + '</span></div></div>';

    // by group
    h += '<div class="section-h">By group</div><div class="tablecard"><div class="tablescroll"><table class="why-tbl"><thead><tr>' +
      '<th>Group</th><th class="t-r">' + esc(r.label.a) + '</th><th class="t-r">' + esc(r.label.b) + '</th><th class="t-r">Change</th>' +
      '<th class="t-r">People</th><th class="t-r">Per person</th><th class="t-r">People effect</th><th class="t-r">Prices</th><th class="t-r">Used per person</th></tr></thead><tbody>' +
      r.groups.filter(function (g) { return g.a || g.b; }).sort(function (x, y) { return Math.abs(y.diff) - Math.abs(x.diff); }).map(function (g) {
        return '<tr><td><b>' + esc(g.name) + '</b></td><td class="t-r num">' + money(g.a) + '</td><td class="t-r num">' + money(g.b) + '</td>' +
          '<td class="t-r amt ' + tone(g.diff) + '">' + signed(g.diff) + '<div class="why-small">' + pctText(g.pct) + '</div></td>' +
          '<td class="t-r num">' + (g.known ? qfmt(g.na) + ' → ' + qfmt(g.nb) : '<span class="why-muted" title="This group\'s name is not a category of the Budget page, or its people are not entered for every day">not known</span>') + '</td>' +
          '<td class="t-r num">' + (g.known ? money(g.perA) + ' → ' + money(g.perB) : '—') + '</td>' +
          '<td class="t-r ' + tone(g.people) + '">' + (g.known ? signed(g.people) : '—') + '</td>' +
          '<td class="t-r ' + tone(g.price) + '">' + signed(g.price) + '</td>' +
          '<td class="t-r ' + tone(g.usage) + '">' + signed(g.usage) + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';

    // by category
    h += '<div class="section-h">By category</div><div class="tablecard"><div class="tablescroll"><table class="why-tbl"><thead><tr>' +
      '<th>Category</th><th class="t-r">' + esc(r.label.a) + '</th><th class="t-r">' + esc(r.label.b) + '</th><th class="t-r">Change</th>' +
      '<th class="t-r">People effect</th><th class="t-r">Prices</th><th class="t-r">Used per person</th></tr></thead><tbody>' +
      r.cats.map(function (x) {
        return '<tr><td>' + esc(x.cat) + '</td><td class="t-r num">' + money(x.a) + '</td><td class="t-r num">' + money(x.b) + '</td>' +
          '<td class="t-r amt ' + tone(x.diff) + '">' + signed(x.diff) + '</td><td class="t-r ' + tone(x.people) + '">' + (s.known ? signed(x.people) : '—') + '</td>' +
          '<td class="t-r ' + tone(x.price) + '">' + signed(x.price) + '</td><td class="t-r ' + tone(x.usage) + '">' + signed(x.usage) + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';

    // items
    var rows = s.rows.filter(function (x) { return Math.abs(x.diff) > 0.005 || Math.abs(x.price) > 0.005; })
      .sort(function (x, y) { return (Math.abs(y.price) + Math.abs(y.usage)) - (Math.abs(x.price) + Math.abs(x.usage)); });
    var shown = state.whyAll ? rows : rows.slice(0, TOP_ITEMS);
    h += '<div class="section-h">The items that changed the cost most</div><div class="tablecard"><div class="tablescroll"><table class="why-tbl"><thead><tr>' +
      '<th>Item</th><th class="t-r">Used</th>' + (s.known ? '<th class="t-r">Used per person</th>' : '') + '<th class="t-r">Average price</th>' +
      '<th class="t-r">Price effect</th><th class="t-r">Usage effect</th><th class="t-r">Change</th></tr></thead><tbody>' +
      (shown.length ? shown.map(function (x) {
        var it = item(x.id), note = x.kind === 'new' ? ' <span class="why-tag">not used before</span>' : x.kind === 'gone' ? ' <span class="why-tag">not used now</span>' : '';
        return '<tr><td><span class="desc">' + esc(it ? it.desc : x.id) + '</span>' + note + '<div class="why-small">' + esc(x.cat) + (it && it.pack ? ' · ' + esc(it.pack) : '') + '</div></td>' +
          '<td class="t-r num">' + qfmt(x.qa) + ' → ' + qfmt(x.qb) + '</td>' +
          (s.known ? '<td class="t-r num">' + qfmt(round(x.perA)) + ' → ' + qfmt(round(x.perB)) + '</td>' : '') +
          '<td class="t-r num">' + (x.qa ? money(x.pa) : '—') + ' → ' + (x.qb ? money(x.pb) : '—') + (x.kind === 'both' && Math.abs(x.pb - x.pa) > 1e-9 ? '<div class="why-small ' + tone(x.pb - x.pa) + '">' + pctText(pctOf(x.pa, x.pb)) + '</div>' : '') + '</td>' +
          '<td class="t-r ' + tone(x.price) + '">' + (Math.abs(x.price) > 0.005 ? signed(x.price) : '—') + '</td>' +
          '<td class="t-r ' + tone(x.usage) + '">' + (Math.abs(x.usage) > 0.005 ? signed(x.usage) : '—') + '</td>' +
          '<td class="t-r amt ' + tone(x.diff) + '">' + signed(x.diff) + '</td></tr>';
      }).join('') : '<tr><td colspan="7" class="why-muted">No item changed.</td></tr>') +
      '</tbody></table></div></div>' +
      (rows.length > TOP_ITEMS ? '<button class="btn ghost sm" id="whyAll">' + (state.whyAll ? 'Show the top ' + TOP_ITEMS + ' only' : 'Show all ' + rows.length + ' items') + '</button>' : '');
    if (s.known) h += '<div class="why-note">The usage effect of an item is what changed beyond the number of people: with ' + pctText(pctOf(s.na, s.nb)) + ' people, an item used ' + pctText(pctOf(s.na, s.nb)) + ' more has no usage effect.</div>';

    host.innerHTML = h + unusualHtml(r) + checksHtml(r);
    wire();
  }
  function round(n) { return n == null ? 0 : Math.round(n * 1000) / 1000; }

  function unusualHtml(r) {
    var mk = r.q.mk, list = I.unusualDays(db, mk, priceFor).slice(0, 6);
    var h = '<div class="section-h">Unusual days in ' + esc(monthLabel(mk)) + '</div>';
    if (!list.length) return h + '<div class="tablecard why-empty">No day of the month is far from the usual cost' + '.</div>';
    return h + '<div class="tablecard"><table class="why-tbl"><thead><tr><th>Day</th><th class="t-r">Cost</th><th class="t-r">People</th><th class="t-r">Per person</th><th class="t-r">Against a usual day</th><th></th></tr></thead><tbody>' +
      list.map(function (x) {
        return '<tr><td>' + esc(dateText({ mk: mk, d: x.d })) + '</td><td class="t-r num">' + money(x.cost) + '</td><td class="t-r num">' + (x.people ? qfmt(x.people) : '—') + '</td>' +
          '<td class="t-r num">' + (x.per != null ? money(x.per) : '—') + '</td>' +
          '<td class="t-r ' + tone(x.vs) + '">' + pctText(x.vs) + (x.by === 'person' ? ' a person' : ' a day') + '</td>' +
          '<td class="t-r"><button class="btn ghost sm" data-whyday="' + x.d + '">Explain</button></td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function checksHtml(r) {
    var out = [];
    if (r.checks.noPeople.length) {
      out.push('No people entered on the Budget page for ' + r.checks.noPeople.length + ' day' + (r.checks.noPeople.length > 1 ? 's' : '') + ' with food used: ' +
        r.checks.noPeople.slice(0, 8).map(function (k) { return dateText({ mk: k.slice(0, 7), d: Number(k.slice(8)) }); }).join(', ') + (r.checks.noPeople.length > 8 ? ', …' : '') + '.');
    }
    if (r.checks.zeroPrice.length) {
      out.push(r.checks.zeroPrice.length + ' item' + (r.checks.zeroPrice.length > 1 ? 's were' : ' was') + ' used without a price, so ' + (r.checks.zeroPrice.length > 1 ? 'they cost' : 'it costs') + ' 0: ' +
        r.checks.zeroPrice.slice(0, 8).map(itemName).join(', ') + (r.checks.zeroPrice.length > 8 ? ', …' : '') + '.');
    }
    var clean = I.cleaningItems(db);
    if (clean.none) out.push(clean.none + ' cleaning item' + (clean.none > 1 ? 's are' : ' is') + ' not sorted yet (Cost by Category → Sort cleaning items).');
    if (!out.length) return '<div class="why-ok">✓ The data looks complete: people entered for every day and every item has a price.</div>';
    return '<div class="section-h">Check the data</div><div class="why-checks">' + out.map(function (t) { return '<div>⚠ ' + esc(t) + '</div>'; }).join('') + '</div>';
  }

  function wire() {
    var all = $('#whyAll');
    if (all) all.onclick = function () { state.whyAll = !state.whyAll; drawWhy(); };
    [].forEach.call(document.querySelectorAll('[data-whyday]'), function (b) {
      b.onclick = function () { var w = ask(); w.mode = 'day'; w.d = Number(b.dataset.whyday); w.vs = 'prev'; viewWhy(); window.scrollTo(0, 0); };
    });
  }

  // ------------------------------------------------------------------ Excel / Print
  function docHtml() {
    var r = result(), s = r.all;
    function td(v, cls) { return '<td class="' + (cls || 'R') + '">' + v + '</td>'; }
    var t = '<h3>GLOBAL EMIRATES SERVICES CO L.L.C</h3><div class="sub">Why the cost changed — ' + esc(r.label.b) + ' compared with ' + esc(r.label.a) + '</div>' +
      '<p class="head">' + esc(r.text.head) + '</p>' + (r.text.lines.length ? '<ul>' + r.text.lines.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' : '');
    if (!r.checks.emptyA && !r.checks.emptyB) {
      t += '<h4>Where the change comes from (' + esc(cur()) + ')</h4><table border="1" cellspacing="0" cellpadding="4"><tbody>' +
        '<tr>' + td(esc(r.label.a), 'L') + td(money(s.a)) + '</tr><tr>' + td(esc(r.label.b), 'L') + td(money(s.b)) + '</tr>' +
        '<tr>' + td('More or fewer people', 'L') + td(s.known ? signed(s.people) : 'not known') + '</tr>' +
        '<tr>' + td('Prices', 'L') + td(signed(s.price)) + '</tr>' +
        '<tr>' + td(s.known ? 'Used for each person' : 'Quantities used', 'L') + td(signed(s.usage)) + '</tr>' +
        '<tr class="tot">' + td('TOTAL CHANGE', 'L') + td(signed(s.diff)) + '</tr></tbody></table>' +
        '<h4>By group</h4><table border="1" cellspacing="0" cellpadding="4"><thead><tr><th class="L">Group</th><th>' + esc(r.label.a) + '</th><th>' + esc(r.label.b) + '</th><th>Change</th><th>People</th><th>People effect</th><th>Prices</th><th>Used per person</th></tr></thead><tbody>' +
        r.groups.filter(function (g) { return g.a || g.b; }).map(function (g) {
          return '<tr>' + td(esc(g.name), 'L') + td(money(g.a)) + td(money(g.b)) + td(signed(g.diff)) + td(g.known ? qfmt(g.na) + ' → ' + qfmt(g.nb) : 'not known') +
            td(g.known ? signed(g.people) : '') + td(signed(g.price)) + td(signed(g.usage)) + '</tr>';
        }).join('') + '</tbody></table>' +
        '<h4>By category</h4><table border="1" cellspacing="0" cellpadding="4"><thead><tr><th class="L">Category</th><th>' + esc(r.label.a) + '</th><th>' + esc(r.label.b) + '</th><th>Change</th><th>People effect</th><th>Prices</th><th>Used per person</th></tr></thead><tbody>' +
        r.cats.map(function (x) { return '<tr>' + td(esc(x.cat), 'L') + td(money(x.a)) + td(money(x.b)) + td(signed(x.diff)) + td(s.known ? signed(x.people) : '') + td(signed(x.price)) + td(signed(x.usage)) + '</tr>'; }).join('') + '</tbody></table>' +
        '<h4>Items</h4><table border="1" cellspacing="0" cellpadding="4"><thead><tr><th>Ref</th><th class="L">Item</th><th class="L">Category</th><th>Used</th><th>Average price</th><th>Price effect</th><th>Usage effect</th><th>Change</th></tr></thead><tbody>' +
        s.rows.filter(function (x) { return Math.abs(x.diff) > 0.005 || Math.abs(x.price) > 0.005; }).sort(function (x, y) { return Math.abs(y.diff) - Math.abs(x.diff); }).map(function (x) {
          var it = item(x.id);
          return '<tr>' + td(esc(it ? it.ref : ''), 'C') + td(esc(it ? it.desc : x.id), 'L') + td(esc(x.cat), 'L') + td(qfmt(x.qa) + ' → ' + qfmt(x.qb)) +
            td((x.qa ? money(x.pa) : '—') + ' → ' + (x.qb ? money(x.pb) : '—')) + td(signed(x.price)) + td(signed(x.usage)) + td(signed(x.diff)) + '</tr>';
        }).join('') + '</tbody></table>';
    }
    var style = '<style>body{font-family:Arial,Helvetica,sans-serif;color:#1b2230;margin:24px}h3{margin:0}.sub{color:#555;font-size:13px}.head{font-weight:bold;font-size:14px;color:#b86a1c}' +
      'table{border-collapse:collapse;font-size:11px;margin-bottom:8px}th{background:#1b2230;color:#fff;padding:5px;font-size:10px}td{padding:3px 6px;border:1px solid #ccc}' +
      '.L{text-align:left}.R{text-align:right}.C{text-align:center}.tot td{background:#fdf1e3;font-weight:bold}h4{margin:16px 0 4px}li{margin:3px 0;font-size:12px}' +
      '@media print{@page{size:landscape;margin:10mm}body{margin:0}}</style>';
    return { r: r, html: '<html><head><meta charset="utf-8"><title>Why the cost changed</title>' + style + '</head><body>' + t +
      '<div class="sub" style="margin-top:14px">Generated ' + esc(new Date().toLocaleString('en')) + '</div></body></html>' };
  }
  function output(mode) {
    if (!isAdmin()) return;
    var d = docHtml(), w = ask();
    if (mode === 'excel') {
      var tag = w.mode === 'day' ? w.mk + '-' + String(w.d).padStart(2, '0') : w.mk;
      download('GES_why_cost_changed_' + tag + '.xls', '﻿' + d.html, 'application/vnd.ms-excel');
      toast('Excel file downloaded', 'ok');
      return;
    }
    var win = window.open('', '_blank');
    if (!win) { toast('Allow pop-ups to print', 'warn'); return; }
    win.document.write(d.html); win.document.close(); win.focus();
    setTimeout(function () { try { win.print(); } catch (e) { /* the person closed it */ } }, 350);
  }

  // ------------------------------------------------------------------ install
  function showLink() {
    var a = document.querySelector('#nav a[data-view="why"]');
    if (a) a.classList.toggle('why-hidden', !isAdmin());
  }
  function install() {
    TITLES.why = ['Why the cost changed', 'People, prices and usage — what made the cost go up or down'];
    var after = document.querySelector('#nav a[data-view="costcat"]');
    if (after) {
      after.insertAdjacentHTML('afterend', '<a data-view="why" class="why-hidden"><span class="ic">🔍</span> Why the cost changed</a>');
      document.querySelector('#nav a[data-view="why"]').onclick = function () { go('why'); };
    }
    showLink();
    var inner = window.render;
    window.render = function () {
      if (state.view !== 'why') return inner.apply(this, arguments);
      if (!isAdmin() && role !== null) { go('daily'); return; }
      $('#vTitle').textContent = TITLES.why[0]; $('#vCrumb').textContent = TITLES.why[1];
      $('#topActions').innerHTML = '';
      viewWhy();
      updateAlertBadge();
    };
  }

  window.GESApp.ready.then(function (r) {
    role = r.role;
    showLink();
    if (state && state.view === 'why') render();
  });
  document.addEventListener('DOMContentLoaded', function () {
    try { install(); }
    catch (e) { console.error(e); window.GESPortal && window.GESPortal.notice('whyfail', 'The page "Why the cost changed" could not start: ' + e.message, { kind: 'error' }); }
  });
})();
