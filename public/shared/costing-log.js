/*
 * Daily Costing: the Consumption Log with the price of every item.
 *
 *   - Under each item's name (the column that stays on screen): its price for the month and the unit,
 *     "start → end from <date>" when the price changed during the month, "no price" when it has none.
 *   - The category line shows the category's cost for the month; Total and Cost stay at the end.
 *   - "Show cost": each day shows what was used × that day's price instead of the quantity.
 *   - The Excel file gets the price, the cost of each item and the cost of each category.
 * Nothing here saves data; quantities and prices are read with the app's own functions.
 * Loaded in <head>; it replaces the app's drawLog() and exportLogXls() once the app's script has run.
 */
(function () {
  'use strict';
  /* global db, state, priceFor, dayKey, dayConsQty, dayOverLimit, daysInMonth, monthLabel, money, qfmt, esc, cur, fmtDMY,
            logRows, groupByCat, packBits, packHTML, dayTotalCons, download, toast */

  function $(s) { return document.querySelector(s); }

  /** The item's price in a month: {start, end, changes: [dates in the month], none}. */
  function priceInfo(it, mk) {
    var dim = daysInMonth(mk), start = priceFor(it, dayKey(mk, '1')), end = priceFor(it, dayKey(mk, String(dim)));
    var changes = Object.keys(it.prices || {}).filter(function (k) { return k.slice(0, 7) === mk && k.length === 10; }).sort();
    return { start: start, end: end, changes: changes, none: !start && !end };
  }
  function unit(it) { var b = packBits(it.pack); return b.unit ? ' / ' + b.unit : ''; }
  function priceHtml(it, mk) {
    var p = priceInfo(it, mk);
    if (p.none) return '<div class="lg-price lg-none">no price</div>';
    if (Math.abs(p.end - p.start) > 1e-9) {
      var last = p.changes[p.changes.length - 1];
      return '<div class="lg-price lg-changed" title="' + esc(p.changes.length + ' price change' + (p.changes.length > 1 ? 's' : '') + ' this month') + '">' +
        money(p.start) + ' → <b>' + money(p.end) + '</b> ' + esc(cur()) + esc(unit(it)) + (last ? ' <span>from ' + esc(fmtDMY(last).slice(0, 6)) + '</span>' : '') + '</div>';
    }
    return '<div class="lg-price">' + money(p.end) + ' ' + esc(cur()) + esc(unit(it)) + '</div>';
  }
  /** One item's month: cells by day, quantity and cost. */
  function itemMonth(it, mk) {
    var dim = daysInMonth(mk), days = [], qty = 0, cost = 0;
    for (var d = 1; d <= dim; d++) {
      var q = dayConsQty(mk, String(d), it.id), c = q ? q * priceFor(it, dayKey(mk, String(d))) : 0;
      days.push({ q: q, c: c }); qty += q; cost += c;
    }
    return { days: days, qty: qty, cost: cost };
  }

  function drawLog() {
    var mk = state.month, dim = daysInMonth(mk), list = logRows(), asCost = !!state.logCost;
    $('#logCount').textContent = list.length + ' item' + (list.length !== 1 ? 's' : '') + ' · ' + monthLabel(mk);
    var head = '<thead><tr><th class="stickL">Item' + (asCost ? ' <span class="lg-mode">cost (' + esc(cur()) + ') per day</span>' : '') + '</th>';
    for (var d = 1; d <= dim; d++) head += '<th class="dcell' + (dayTotalCons(mk, d) === 0 ? ' dzero' : '') + '">' + d + '</th>';
    head += '<th class="tcol">Total</th><th class="tcol">Cost (' + esc(cur()) + ')</th></tr></thead>';
    var body = '<tbody>';
    if (!list.length) body += '<tr><td class="stickL" colspan="' + (dim + 3) + '"><div class="empty"><div class="em-ic">📅</div>No consumption recorded yet for ' + esc(monthLabel(mk)) + '.</div></td></tr>';
    groupByCat(list).forEach(function (grp) {
      var rows = '', catCost = 0;
      grp.items.forEach(function (it) {
        var m = itemMonth(it, mk), cells = '';
        catCost += m.cost;
        m.days.forEach(function (x, i) {
          var over = x.q && dayOverLimit(mk, i + 1, it.id);
          cells += '<td class="dcell ' + (x.q ? 'has' : '') + ' ' + (over ? 'over' : '') + '">' + (x.q ? (asCost ? money(x.c) : qfmt(x.q)) : '·') + '</td>';
        });
        rows += '<tr><td class="stickL"><div class="desc">' + esc(it.desc) + '</div><span class="ref">' + esc(it.ref) + '</span> ' + packHTML(it.pack) + priceHtml(it, mk) + '</td>' +
          cells + '<td class="tcol num">' + qfmt(m.qty) + '</td><td class="tcol num">' + money(m.cost) + '</td></tr>';
      });
      body += '<tr class="cat-row"><td class="stickL">' + esc(grp.cat) + '</td>' + new Array(dim + 2).join('<td></td>') +
        '<td class="tcol lg-catcost">' + money(catCost) + '</td></tr>' + rows;
    });
    $('#logTable').innerHTML = head + body + '</tbody>';
  }

  function exportLogXls() {
    var mk = state.month, dim = daysInMonth(mk), list = logRows();
    if (!list.length) { toast('No consumption to export', 'warn'); return; }
    var days = '';
    for (var d = 1; d <= dim; d++) days += '<th>' + d + '</th>';
    var rows = '', grand = 0;
    groupByCat(list).forEach(function (grp) {
      var part = '', catCost = 0;
      grp.items.forEach(function (it) {
        var m = itemMonth(it, mk), p = priceInfo(it, mk), cells = '';
        catCost += m.cost;
        m.days.forEach(function (x) { cells += '<td class="R">' + (x.q ? qfmt(x.q) : '') + '</td>'; });
        var price = p.none ? 'no price' : Math.abs(p.end - p.start) > 1e-9 ? money(p.start) + ' → ' + money(p.end) : money(p.end);
        part += '<tr><td>' + esc(it.ref) + '</td><td class="L">' + esc(it.desc) + '</td><td class="L">' + esc(it.pack) + '</td><td class="R">' + price + '</td>' +
          cells + '<td class="R"><b>' + qfmt(m.qty) + '</b></td><td class="R"><b>' + money(m.cost) + '</b></td></tr>';
      });
      grand += catCost;
      rows += '<tr class="cat"><td colspan="' + (dim + 5) + '">' + esc(grp.cat) + '</td><td class="R">' + money(catCost) + '</td></tr>' + part;
    });
    rows += '<tr class="cat"><td colspan="' + (dim + 5) + '">TOTAL</td><td class="R">' + money(grand) + '</td></tr>';
    var doc = '<html><head><meta charset="utf-8"><style>body{font-family:Arial}table{border-collapse:collapse;font-size:10px}' +
      'th{background:#1b2230;color:#fff;padding:4px;border:1px solid #999}td{padding:2px 5px;border:1px solid #ccc}.L{text-align:left}.R{text-align:right}' +
      '.cat td{background:#efece5;font-weight:bold}h3{margin:0 0 2px}</style></head><body><h3>GLOBAL EMIRATES SERVICES CO L.L.C</h3>' +
      '<div>Daily Consumption Log — ' + esc(monthLabel(mk)) + '</div><br><table border="1"><thead><tr><th>Ref</th><th class="L">Description</th><th class="L">Packing</th>' +
      '<th>Price (' + esc(cur()) + ')</th>' + days + '<th>Total Qty</th><th>Cost (' + esc(cur()) + ')</th></tr></thead><tbody>' + rows + '</tbody></table></body></html>';
    download('GES_consumption_log_' + mk + '.xls', '﻿' + doc, 'application/vnd.ms-excel');
    toast('Consumption log exported', 'ok');
  }

  function install() {
    window.drawLog = drawLog;
    window.exportLogXls = exportLogXls;
    var view = window.viewLog;
    window.viewLog = function () {
      view.apply(this, arguments);
      var all = document.getElementById('logAll'), lbl = all && all.closest('label');
      if (!lbl) return;
      lbl.insertAdjacentHTML('afterend', '<label class="btn ghost sm" style="cursor:pointer"><input type="checkbox" id="logCost"' + (state.logCost ? ' checked' : '') +
        ' style="margin-right:6px;vertical-align:-1px">Show cost</label>');
      $('#logCost').onchange = function (e) { state.logCost = e.target.checked; drawLog(); };
      $('#logXls').onclick = exportLogXls;
    };
  }
  document.addEventListener('DOMContentLoaded', function () {
    try { install(); }
    catch (e) { console.error(e); window.GESPortal && window.GESPortal.notice('lgfail', 'The prices of the Consumption Log could not start: ' + e.message, { kind: 'error' }); }
  });
})();
