/*
 * Daily Costing: Cost by Category with the cleaning category split in Housekeeping, Laundry,
 * Kitchen Cleaning and Disposable.
 *
 *   - Every table, the Print and the Excel of Cost by Category show the four parts (under the name of the
 *     category) instead of the one line "HOUSE KEEPING LAUNDRY AND KITCHEN CLEANING DISPOSABLE ITEMS".
 *   - "Cleaning & disposables — used vs budget": what was used of each part against the Budget page's
 *     Housekeeping, Laundry, Kitchen Cleaning and Disposable (for the day, or the month).
 *   - An Admin sorts the items ("Sort cleaning items"); until then an item is placed by its name (a guess,
 *     shown as such) or is "Not sorted yet". Saved in db.cleanSplit (only an Admin: see src/domain/apps/costing.js).
 * The rules are in costing-insight.js. Loaded in <head>; it replaces the app's Cost by Category functions
 * once the app's script has run. Quantities and prices are never changed here.
 */
(function () {
  'use strict';
  /* global db, state, save, item, priceFor, dayKey, dayCons, dayConsQty, daysInMonth, monthLabel, money, esc, cur, toast, showModal, closeModal, render */
  var I = window.GESCostInsight;
  var role = null;

  function $(s) { return document.querySelector(s); }
  function isAdmin() { return role === 'admin'; }
  function keyOf(it) { return I.catKey(db, it); }

  // ------------------------------------------------------------------ the sums, by category or cleaning part
  function dayByCat(mk, day) {
    var cats = {}, gTot = {}, grand = 0;
    db.items.forEach(function (it) {
      var price = priceFor(it, dayKey(mk, day)), k = keyOf(it);
      db.groups.forEach(function (g) {
        var q = dayCons(mk, day, it.id, g.id);
        if (!q) return;
        var amt = q * price, c = cats[k] || (cats[k] = { _t: 0 });
        c[g.id] = (c[g.id] || 0) + amt; c._t += amt;
        gTot[g.id] = (gTot[g.id] || 0) + amt; grand += amt;
      });
    });
    return { cats: cats, gTot: gTot, grand: grand };
  }
  function monthGrid(mk) {
    var dim = daysInMonth(mk), grid = [], catTot = {}, grand = 0;
    for (var d = 1; d <= dim; d++) {
      var byCat = {}, dt = 0;
      db.items.forEach(function (it) {
        var q = dayConsQty(mk, String(d), it.id);
        if (!q) return;
        var amt = q * priceFor(it, dayKey(mk, String(d))), k = keyOf(it);
        byCat[k] = (byCat[k] || 0) + amt; dt += amt; catTot[k] = (catTot[k] || 0) + amt;
      });
      grid.push({ day: d, byCat: byCat, total: dt }); grand += dt;
    }
    return { dim: dim, grid: grid, catTot: catTot, grand: grand };
  }
  function monthByCatGroup(mk) {
    var dim = daysInMonth(mk), cats = {}, gTot = {}, grand = 0;
    db.items.forEach(function (it) {
      var k = keyOf(it);
      db.groups.forEach(function (g) {
        var amt = 0;
        for (var d = 1; d <= dim; d++) { var q = dayCons(mk, String(d), it.id, g.id); if (q) amt += q * priceFor(it, dayKey(mk, String(d))); }
        if (!amt) return;
        var c = cats[k] || (cats[k] = { _t: 0 });
        c[g.id] = (c[g.id] || 0) + amt; c._t += amt;
        gTot[g.id] = (gTot[g.id] || 0) + amt; grand += amt;
      });
    });
    return { cats: cats, gTot: gTot, grand: grand };
  }

  // ------------------------------------------------------------------ against the budget
  var BUDGET_NAME = { house: /house\s*keep/i, laundry: /laundry/i, kitchen: /kitchen/i, dispos: /dispos/i };
  /** The Budget page's category for a cleaning part (same id, or the same kind of name), or null. */
  function budgetCat(m, part) {
    var cats = m && Array.isArray(m.cats) ? m.cats : [];
    for (var i = 0; i < cats.length; i++) if (cats[i].id === part) return cats[i];
    for (var j = 0; j < cats.length; j++) if (BUDGET_NAME[part].test(cats[j].name || '')) return cats[j];
    return null;
  }
  /** [{part, name, used, budget (null = no such budget category)}] for a day (day given) or the month. */
  function vsBudget(mk, day, used) {
    var B = window.GESBudget, m = B ? B.monthOf(mk) : null;
    return I.PARTS.map(function (p) {
      var c = m ? budgetCat(m, p.id) : null, b = null;
      if (c) b = day ? B.dayCost(m, c, Number(day)) : B.monthCost(m, c, daysInMonth(mk));
      return { part: p.id, name: p.name, used: used[p.name] || 0, budget: b };
    });
  }
  function budgetHtml(mk, day, used) {
    var rows = vsBudget(mk, day, used);
    if (!rows.some(function (r) { return r.used || r.budget; })) return '';
    var tu = 0, tb = 0;
    var h = '<div class="section-h" style="margin-top:18px">Cleaning &amp; disposables — used vs budget <span style="color:var(--muted);font-weight:400">(' +
      (day ? 'day ' + esc(day) : esc(monthLabel(mk))) + ' · ' + esc(cur()) + ')</span></div>' +
      '<div class="tablecard"><div class="tablescroll"><table class="cl-bud"><thead><tr><th style="text-align:left">Part</th><th style="text-align:right">Used</th>' +
      '<th style="text-align:right">Budget</th><th style="text-align:right">Under (+) / Over (−)</th><th style="text-align:right">Used of budget</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      tu += r.used; if (r.budget != null) tb += r.budget;
      var v = r.budget == null ? null : r.budget - r.used;
      h += '<tr><td>' + esc(r.name) + '</td><td style="text-align:right">' + (r.used ? money(r.used) : '–') + '</td>' +
        '<td style="text-align:right">' + (r.budget == null ? '<span class="cl-muted" title="The Budget page has no ' + esc(r.name) + ' category">no budget</span>' : money(r.budget)) + '</td>' +
        '<td style="text-align:right" class="' + (v == null ? '' : v < -0.005 ? 'cl-over' : 'cl-under') + '">' + (v == null || (!r.used && !r.budget) ? '–' : (v < 0 ? '−' : '+') + money(Math.abs(v))) + '</td>' +
        '<td style="text-align:right">' + (r.budget ? Math.round(r.used / r.budget * 100) + '%' : '–') + '</td></tr>';
    });
    var tv = tb - tu;
    h += '<tr class="tot"><td><b>TOTAL</b></td><td style="text-align:right"><b>' + money(tu) + '</b></td><td style="text-align:right"><b>' + money(tb) + '</b></td>' +
      '<td style="text-align:right" class="' + (tv < -0.005 ? 'cl-over' : 'cl-under') + '"><b>' + (tv < 0 ? '−' : '+') + money(Math.abs(tv)) + '</b></td>' +
      '<td style="text-align:right"><b>' + (tb ? Math.round(tu / tb * 100) + '%' : '–') + '</b></td></tr></tbody></table></div></div>';
    if (used[I.UNSORTED]) h += '<div class="cl-note">' + money(used[I.UNSORTED]) + ' of cleaning items that are not sorted yet is not in this table.</div>';
    if (!window.GESBudget) h += '<div class="cl-note">The Budget page is not loaded, so the budget is not shown.</div>';
    return h;
  }

  // ------------------------------------------------------------------ the page
  /** The lines of a table: each category, and the cleaning category as a heading with its parts. */
  function lines(used) {
    var out = [], list = I.catList(db, used), seen = {};
    list.forEach(function (c) {
      if (c.sub && !seen[c.parent]) { seen[c.parent] = true; out.push({ head: c.parent }); }
      out.push(c);
    });
    return out;
  }
  function partsTotal(row, used) {
    return I.catList(db, used).filter(function (c) { return c.sub; }).reduce(function (s, c) { return s + ((row(c.key)) || 0); }, 0);
  }
  function notice() {
    var c = I.cleaningItems(db);
    if (!c.guess && !c.none) return '';
    var parts = [];
    if (c.guess) parts.push(c.guess + ' placed by a guess from the name');
    if (c.none) parts.push(c.none + ' not sorted yet');
    return '<div class="cl-notice">⚠ Cleaning items: ' + esc(parts.join(', ')) + '. ' +
      (isAdmin() ? 'Check them with <b>Sort cleaning items</b>.' : 'An Admin can check them.') + '</div>';
  }

  function drawCostCat() {
    var mk = state.month, day = state.day, box = $('#ccBody');
    if (!box) return;
    var h = notice();
    if (state.ccTab === 'day') {
      var r = dayByCat(mk, day), L = lines(r.cats);
      h += '<div class="section-h">Cost by Category — Day ' + esc(day) + ', ' + esc(monthLabel(mk)) + ' <span style="color:var(--muted);font-weight:400">(what was used · ' + esc(cur()) + ')</span></div>' +
        groupTable(L, r.cats, r.gTot, r.grand);
      var used = {}; Object.keys(r.cats).forEach(function (k) { used[k] = r.cats[k]._t; });
      h += budgetHtml(mk, day, used);
    } else {
      var g = monthGrid(mk), L2 = lines(g.catTot), cols = L2.filter(function (c) { return !c.head; });
      h += '<div class="section-h">Daily Spend by Category — ' + esc(monthLabel(mk)) + ' <span style="color:var(--muted);font-weight:400">(what was used · ' + esc(cur()) + ')</span></div>' +
        '<div class="tablecard"><div class="tablescroll"><table class="cl-grid"><thead><tr><th style="text-align:left">Day</th>';
      cols.forEach(function (c) { h += '<th style="text-align:right"' + (c.sub ? ' class="cl-subh" title="' + esc(c.parent) + '"' : '') + '>' + esc(c.key) + (c.sub ? '<small>cleaning</small>' : '') + '</th>'; });
      h += '<th style="text-align:right">Day Total</th></tr></thead><tbody>';
      g.grid.forEach(function (row) {
        h += '<tr><td>' + row.day + '</td>';
        cols.forEach(function (c) { var v = row.byCat[c.key] || 0; h += '<td style="text-align:right"' + (c.sub ? ' class="cl-sub"' : '') + '>' + (v ? money(v) : '') + '</td>'; });
        h += '<td style="text-align:right"><b>' + (row.total ? money(row.total) : '') + '</b></td></tr>';
      });
      h += '<tr class="tot"><td><b>TOTAL</b></td>';
      cols.forEach(function (c) { h += '<td style="text-align:right"><b>' + (g.catTot[c.key] ? money(g.catTot[c.key]) : '–') + '</b></td>'; });
      h += '<td style="text-align:right"><b>' + money(g.grand) + '</b></td></tr></tbody></table></div></div>';
      var gs = monthByCatGroup(mk);
      h += '<div class="section-h" style="margin-top:18px">Month totals by group</div>' + groupTable(lines(gs.cats), gs.cats, gs.gTot, gs.grand);
      h += budgetHtml(mk, null, g.catTot);
    }
    box.innerHTML = h;
    addSortButton();
  }
  function groupTable(L, cats, gTot, grand) {
    var h = '<div class="tablecard"><div class="tablescroll"><table class="cl-tbl"><thead><tr><th style="text-align:left">Category</th>';
    db.groups.forEach(function (g) { h += '<th style="text-align:right">' + esc(g.name) + '</th>'; });
    h += '<th style="text-align:right">Total</th></tr></thead><tbody>';
    L.forEach(function (c) {
      if (c.head) {
        h += '<tr class="cl-head"><td>' + esc(c.head) + '</td>';
        db.groups.forEach(function (g) { var v = partsTotal(function (k) { return cats[k] && cats[k][g.id]; }, cats); h += '<td style="text-align:right">' + (v ? money(v) : '–') + '</td>'; });
        var t = partsTotal(function (k) { return cats[k] && cats[k]._t; }, cats);
        h += '<td style="text-align:right"><b>' + (t ? money(t) : '–') + '</b></td></tr>';
        return;
      }
      var row = cats[c.key], tt = row ? row._t : 0;
      h += '<tr' + (c.sub ? ' class="cl-sub"' : '') + '><td>' + (c.sub ? '<span class="cl-ind">↳</span> ' : '') + esc(c.key) + '</td>';
      db.groups.forEach(function (g) { var v = (row && row[g.id]) || 0; h += '<td style="text-align:right">' + (v ? money(v) : '–') + '</td>'; });
      h += '<td style="text-align:right"><b>' + (tt ? money(tt) : '–') + '</b></td></tr>';
    });
    h += '<tr class="tot"><td><b>TOTAL</b></td>';
    db.groups.forEach(function (g) { h += '<td style="text-align:right"><b>' + (gTot[g.id] ? money(gTot[g.id]) : '–') + '</b></td>'; });
    return h + '<td style="text-align:right"><b>' + money(grand) + '</b></td></tr></tbody></table></div></div>';
  }

  // ------------------------------------------------------------------ Print / Excel (same layout as the app's)
  function docTable(L, cats, gTot, grand) {
    var t = '<table border="1" cellspacing="0" cellpadding="4"><thead><tr><th class="L">Category</th>';
    db.groups.forEach(function (g) { t += '<th class="R">' + esc(g.name) + ' (' + esc(cur()) + ')</th>'; });
    t += '<th class="R">Total (' + esc(cur()) + ')</th></tr></thead><tbody>';
    L.forEach(function (c) {
      if (c.head) {
        t += '<tr class="hd"><td class="L">' + esc(c.head) + '</td>';
        db.groups.forEach(function (g) { var v = partsTotal(function (k) { return cats[k] && cats[k][g.id]; }, cats); t += '<td class="R">' + (v ? money(v) : '') + '</td>'; });
        var tt0 = partsTotal(function (k) { return cats[k] && cats[k]._t; }, cats);
        t += '<td class="R"><b>' + (tt0 ? money(tt0) : '') + '</b></td></tr>';
        return;
      }
      var row = cats[c.key], tt = row ? row._t : 0;
      t += '<tr><td class="L">' + (c.sub ? '&nbsp;&nbsp;&nbsp;↳ ' : '') + esc(c.key) + '</td>';
      db.groups.forEach(function (g) { var v = (row && row[g.id]) || 0; t += '<td class="R">' + (v ? money(v) : '') + '</td>'; });
      t += '<td class="R"><b>' + (tt ? money(tt) : '') + '</b></td></tr>';
    });
    t += '<tr class="tot"><td class="L">TOTAL</td>';
    db.groups.forEach(function (g) { t += '<td class="R">' + money(gTot[g.id] || 0) + '</td>'; });
    return t + '<td class="R">' + money(grand) + '</td></tr></tbody></table>';
  }
  function docBudget(mk, day, used) {
    var rows = vsBudget(mk, day, used);
    if (!rows.some(function (r) { return r.used || r.budget; })) return '';
    return '<h4>Cleaning &amp; disposables — used vs budget</h4><table border="1" cellspacing="0" cellpadding="4"><thead><tr><th class="L">Part</th><th class="R">Used</th><th class="R">Budget</th><th class="R">Under (+) / Over (−)</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var v = r.budget == null ? null : r.budget - r.used;
        return '<tr><td class="L">' + esc(r.name) + '</td><td class="R">' + money(r.used) + '</td><td class="R">' + (r.budget == null ? 'no budget' : money(r.budget)) + '</td>' +
          '<td class="R">' + (v == null ? '' : (v < 0 ? '−' : '+') + money(Math.abs(v))) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  function buildCostCatDoc() {
    var mk = state.month, day = state.day, style = window.ccDocStyle().replace('</style>', '.hd td{background:#eef2f7;font-weight:bold}</style>'), title, body;
    if (state.ccTab === 'day') {
      var r = dayByCat(mk, day), used = {};
      Object.keys(r.cats).forEach(function (k) { used[k] = r.cats[k]._t; });
      title = 'Cost by Category — Day ' + day + ', ' + monthLabel(mk);
      body = docTable(lines(r.cats), r.cats, r.gTot, r.grand) + docBudget(mk, day, used);
    } else {
      var g = monthGrid(mk), cols = lines(g.catTot).filter(function (c) { return !c.head; });
      title = 'Daily Spend by Category — ' + monthLabel(mk);
      var t = '<table border="1" cellspacing="0" cellpadding="4"><thead><tr><th class="C">Day</th>';
      cols.forEach(function (c) { t += '<th class="R">' + esc(c.key) + '</th>'; });
      t += '<th class="R">Day Total</th></tr></thead><tbody>';
      g.grid.forEach(function (row) {
        t += '<tr><td class="C">' + row.day + '</td>';
        cols.forEach(function (c) { var v = row.byCat[c.key] || 0; t += '<td class="R">' + (v ? money(v) : '') + '</td>'; });
        t += '<td class="R"><b>' + (row.total ? money(row.total) : '') + '</b></td></tr>';
      });
      t += '<tr class="tot"><td class="C">TOTAL</td>';
      cols.forEach(function (c) { t += '<td class="R">' + money(g.catTot[c.key] || 0) + '</td>'; });
      t += '<td class="R">' + money(g.grand) + '</td></tr></tbody></table>';
      var gs = monthByCatGroup(mk);
      body = t + '<h4>Month totals by group</h4>' + docTable(lines(gs.cats), gs.cats, gs.gTot, gs.grand) + docBudget(mk, null, g.catTot);
    }
    return '<html><head><meta charset="utf-8"><title>' + esc(title) + '</title>' + style + '</head><body><div class="co">GLOBAL EMIRATES SERVICES CO L.L.C</div>' +
      '<div class="sub">Cost by Category — Consumption</div><div class="date">' + esc(title) + '</div>' + body +
      '<div class="sub" style="margin-top:16px">Generated ' + esc(new Date().toLocaleString('en')) + '</div></body></html>';
  }

  // ------------------------------------------------------------------ sorting the items (Admin)
  function addSortButton() {
    var bar = $('#topActions');
    if (!bar || !isAdmin() || $('#clSort') || state.view !== 'costcat') return;
    bar.insertAdjacentHTML('afterbegin', '<button class="btn sm" id="clSort">🧹 Sort cleaning items</button>');
    $('#clSort').onclick = openSort;
  }
  var draft = null;
  function openSort() {
    if (!isAdmin()) return;
    var c = I.cleaningItems(db);
    if (!c.items.length) { toast('There is no cleaning category with items', 'warn'); return; }
    draft = {};
    c.items.forEach(function (x) { draft[x.it.id] = x.place.id || ''; });
    drawSort();
  }
  function drawSort() {
    var c = I.cleaningItems(db), filter = state.clFilter || 'all';
    var list = c.items.filter(function (x) { return filter === 'all' || (filter === 'check' ? x.place.how !== 'saved' : (draft[x.it.id] || '') === filter); })
      .sort(function (a, b) { return String(a.it.desc).localeCompare(String(b.it.desc)); });
    var counts = { '': 0 }; I.PARTS.forEach(function (p) { counts[p.id] = 0; });
    Object.keys(draft).forEach(function (id) { counts[draft[id] || '']++; });
    var opts = [['all', 'All items (' + c.items.length + ')'], ['check', 'Not checked yet (' + (c.guess + c.none) + ')']]
      .concat(I.PARTS.map(function (p) { return [p.id, p.name + ' (' + counts[p.id] + ')']; }), [['', I.UNSORTED + ' (' + counts[''] + ')']]);
    showModal('<h3>Sort cleaning items</h3><div class="msub">Put each item of the cleaning category in its part. ' +
      '<span class="cl-tag">guess</span> = placed by its name, not checked yet. Nothing is saved until you press Save.</div>' +
      '<div class="body"><div class="cl-filter"><select class="sel" id="clFilter">' + opts.map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === filter ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
      }).join('') + '</select></div><div class="cl-list"><table class="mini"><thead><tr><th class="L">Item</th><th class="L">Part</th></tr></thead><tbody>' +
      (list.length ? list.map(function (x) {
        var v = draft[x.it.id] || '';
        return '<tr><td class="L"><span class="desc">' + esc(x.it.desc) + '</span> ' + (x.place.how === 'guess' ? '<span class="cl-tag">guess</span>' : x.place.how === 'none' ? '<span class="cl-tag cl-none">not sorted</span>' : '') +
          '<div class="cl-small">' + esc(x.it.ref || '') + (x.it.pack ? ' · ' + esc(x.it.pack) : '') + '</div></td>' +
          '<td class="L"><select class="sel cl-pick" data-cl="' + esc(x.it.id) + '">' +
            I.PARTS.map(function (p) { return '<option value="' + p.id + '"' + (v === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') +
            '<option value=""' + (v ? '' : ' selected') + '>' + esc(I.UNSORTED) + '</option></select></td></tr>';
      }).join('') : '<tr><td colspan="2" class="L cl-muted">No items here.</td></tr>') + '</tbody></table></div></div>' +
      '<div class="actions"><button class="btn ghost" id="clCancel">Cancel</button><button class="btn primary" id="clSave">Save</button></div>');
    $('#clFilter').onchange = function () { state.clFilter = this.value; drawSort(); };
    [].forEach.call(document.querySelectorAll('[data-cl]'), function (s) { s.onchange = function () { draft[s.dataset.cl] = s.value; }; });
    $('#clCancel').onclick = function () { draft = null; closeModal(); };
    $('#clSave').onclick = saveSort;
  }
  function saveSort() {
    if (!isAdmin() || !draft) return;
    var items = {};
    Object.keys(draft).forEach(function (id) { if (I.isPart(draft[id])) items[id] = draft[id]; });
    // items of other categories (or removed items) keep nothing; their old choices are dropped
    db.cleanSplit = { items: items };
    save();
    draft = null;
    closeModal();
    toast('Cleaning items saved', 'ok');
    render();
  }

  // ------------------------------------------------------------------ install
  function install() {
    window.ccDayByCat = dayByCat;
    window.ccMonthGrid = monthGrid;
    window.ccMonthByCatGroup = monthByCatGroup;
    window.drawCostCat = drawCostCat;
    window.buildCostCatDoc = buildCostCatDoc;
    var view = window.viewCostCat;
    window.viewCostCat = function () { view.apply(this, arguments); addSortButton(); };
  }
  window.GESApp.ready.then(function (r) {
    role = r.role;
    if (state && state.view === 'costcat') render();
  });
  document.addEventListener('DOMContentLoaded', function () {
    try { install(); }
    catch (e) { console.error(e); window.GESPortal && window.GESPortal.notice('clfail', 'The cleaning split could not start: ' + e.message, { kind: 'error' }); }
  });
})();
