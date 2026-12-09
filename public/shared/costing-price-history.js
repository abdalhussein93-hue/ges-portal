/**
 * Daily Costing: the Prices page's "Price changes (history)".
 *
 * Replaces the app's flat list of the 24 newest approvals with:
 *  - approvals grouped by month (newest first, foldable), with "Show older months", so nothing is hidden;
 *  - per approval: the date it applies from, when it was saved, items up / down, the cost impact
 *    at approval (as saved) and now (the same rule on today's quantities, so it follows corrections);
 *  - a warning on approvals with a big change (30% or more) or a big impact (AED 1,000 or more);
 *  - filters: month, item search, cost up / down / with warnings;
 *  - a better "View" (search, sort, change %, impact now, Excel of the one approval);
 *  - a safer Delete: says what will happen, and keeps the price of a NEWER approval that changed the
 *    same item on the same date (the app's Delete wrote this approval's old price over it).
 *
 * Saving is unchanged: the data (db.priceChanges, item.prices) keeps its shape and Edit is the app's.
 * Loaded in <head>; replaces the app's drawPriceHistory / showPriceBatch / deletePriceBatch once the
 * app's script has run.
 */
(function () {
  'use strict';
  /* global db, state, item, priceFor, money, qfmt, esc, toast, showModal, closeModal, save, cur, monthLabel,
     fmtDMY, monthConsQtyFrom, newestMonth, drawPrices, download */
  var BIG_PCT = 30, BIG_AED = 1000, MONTHS_STEP = 6;

  // ------------------------------------------------------------------ pure helpers (unit tested)
  /** The date key an approval wrote its prices under. */
  function keyOf(b) { return (b && (b.effDate || b.month)) || ''; }
  /** The first day of the month the approval counts usage from. */
  function fromDay(b) { var k = keyOf(b); return k.length === 10 ? (Number(k.slice(8, 10)) || 1) : 1; }
  function pct(oldP, newP) { return oldP > 0 ? (newP - oldP) / oldP * 100 : null; }
  /** Is one change worth a second look? A big % change or a big cost impact. */
  function isBig(c, nowImpact) {
    var p = pct(Number(c.old) || 0, Number(c.new) || 0);
    return (p != null && Math.abs(p) >= BIG_PCT) || Math.abs(Number(c.impact) || 0) >= BIG_AED || Math.abs(Number(nowImpact) || 0) >= BIG_AED;
  }
  /**
   * The items of approval `idx` that a NEWER approval also changed on the same date key: deleting
   * `idx` must leave their price alone (it belongs to the newer approval).
   */
  function conflictIds(list, idx) {
    var b = list[idx], out = {};
    if (!b) return out;
    var mine = {};
    (b.changes || []).forEach(function (c) { mine[c.id] = 1; });
    list.forEach(function (o, i) {
      if (i === idx || keyOf(o) !== keyOf(b) || String(o.when || '') <= String(b.when || '')) return;
      (o.changes || []).forEach(function (c) { if (mine[c.id]) out[c.id] = 1; });
    });
    return out;
  }
  /** What deleting approval `idx` does to the prices (no changes made): restore, remove, keep. */
  function deletePlan(list, idx, priceAt) {
    var b = list[idx], key = keyOf(b), skip = conflictIds(list, idx), plan = [];
    (b && b.changes || []).forEach(function (c) {
      var at = priceAt(c.id, key);
      if (skip[c.id]) plan.push({ c: c, act: 'keep' });
      else if (at === c.new) plan.push({ c: c, act: 'remove' }); // the price goes back to the one before
      else plan.push({ c: c, act: 'set' }); // as the app did: put the old price back on that date
    });
    return plan;
  }

  if (typeof module !== 'undefined' && module.exports) { // the unit tests (Node)
    module.exports = { keyOf: keyOf, fromDay: fromDay, pct: pct, isBig: isBig, conflictIds: conflictIds, deletePlan: deletePlan, BIG_PCT: BIG_PCT, BIG_AED: BIG_AED };
    return;
  }

  // ------------------------------------------------------------------ numbers of one approval
  var $ = function (s) { return document.querySelector(s); };
  function list() { return db.priceChanges || []; }
  function signed(v) { return (v > 0.005 ? '+' : '') + money(v); }
  function tone(v) { return v > 0.005 ? 'ph-up' : v < -0.005 ? 'ph-down' : 'ph-flat'; }
  function pctText(p) { return p == null ? 'new' : (p > 0 ? '+' : '') + (Math.abs(p) >= 10 ? p.toFixed(0) : p.toFixed(1)) + '%'; }
  function when(b) {
    var d = new Date(b.when);
    return isNaN(d) ? '' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function facts(b) {
    var fd = fromDay(b), rows = (b.changes || []).map(function (c) {
      var o = Number(c.old) || 0, n = Number(c.new) || 0, d = n - o, q = monthConsQtyFrom(b.month, c.id, fd), now = d * q;
      return { c: c, d: d, pct: pct(o, n), qty: q, impact: Number(c.impact) || 0, now: now, big: isBig(c, now) };
    });
    var t = { up: 0, down: 0, big: 0, impact: 0, now: 0 };
    rows.forEach(function (r) {
      if (r.d > 1e-9) t.up++; else if (r.d < -1e-9) t.down++;
      if (r.big) t.big++;
      t.impact += r.impact; t.now += r.now;
    });
    return { rows: rows, t: t };
  }
  function matches(c, q) { return !q || (String(c.desc || '') + ' ' + String(c.ref || '')).toLowerCase().indexOf(q) >= 0; }

  // ------------------------------------------------------------------ the list
  function drawPriceHistory() {
    var host = $('#pHist');
    if (!host) return;
    var all = list();
    if (!all.length) {
      host.innerHTML = '<div class="tablecard"><div class="empty" style="padding:22px"><div class="em-ic">🕑</div>No price changes recorded yet.</div></div>';
      return;
    }
    var f = state.ph = state.ph || { month: '', q: '', dir: 'all', open: {}, months: MONTHS_STEP };
    var q = String(f.q || '').trim().toLowerCase();
    var byMonth = {};
    all.forEach(function (b, idx) {
      if (f.month && b.month !== f.month) return;
      if (q && !(b.changes || []).some(function (c) { return matches(c, q); })) return;
      var x = facts(b);
      if (f.dir === 'up' && !(x.t.impact > 0.005)) return;
      if (f.dir === 'down' && !(x.t.impact < -0.005)) return;
      if (f.dir === 'big' && !x.t.big) return;
      (byMonth[b.month] = byMonth[b.month] || []).push({ b: b, idx: idx, x: x });
    });
    var months = Object.keys(byMonth).sort().reverse(), shown = months.slice(0, f.months || MONTHS_STEP);
    var filtering = !!(f.month || q || f.dir !== 'all');
    var monthsAll = Object.keys(all.reduce(function (o, b) { o[b.month] = 1; return o; }, {})).sort().reverse();

    var html = '<div class="ph-tools">' +
      '<select class="sel" id="phMonth"><option value="">All months</option>' + monthsAll.map(function (m) {
        return '<option value="' + esc(m) + '"' + (m === f.month ? ' selected' : '') + '>' + esc(monthLabel(m)) + '</option>';
      }).join('') + '</select>' +
      '<div class="ph-search"><input id="phQ" placeholder="Find an item in the history…" value="' + esc(f.q || '') + '"></div>' +
      '<select class="sel" id="phDir">' + [['all', 'All approvals'], ['up', 'Cost went up'], ['down', 'Cost went down'], ['big', 'With warnings']].map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === f.dir ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select>' +
      '<span class="count">' + months.reduce(function (a, m) { return a + byMonth[m].length; }, 0) + ' of ' + all.length + ' approvals</span>' +
      (filtering ? '<button class="btn ghost sm" id="phClear">Clear filters</button>' : '') +
      '</div>';

    if (!months.length) html += '<div class="tablecard"><div class="empty" style="padding:22px">No approvals match.</div></div>';
    shown.forEach(function (m, mi) {
      var g = byMonth[m], tot = { n: 0, up: 0, down: 0, impact: 0, now: 0, big: 0 };
      g.forEach(function (e) { tot.n += e.x.rows.length; tot.up += e.x.t.up; tot.down += e.x.t.down; tot.impact += e.x.t.impact; tot.now += e.x.t.now; tot.big += e.x.t.big; });
      var open = filtering || (f.open[m] != null ? f.open[m] : mi === 0);
      html += '<div class="ph-month' + (open ? ' open' : '') + '">' +
        '<button class="ph-mh" data-phm="' + esc(m) + '" aria-expanded="' + open + '">' +
          '<span class="ph-caret">' + (open ? '▾' : '▸') + '</span>' +
          '<span class="ph-mname">' + esc(monthLabel(m)) + '</span>' +
          '<span class="ph-msub">' + g.length + ' approval' + (g.length !== 1 ? 's' : '') + ' · ' + tot.n + ' price change' + (tot.n !== 1 ? 's' : '') +
            ' · <span class="ph-up">▲ ' + tot.up + '</span> <span class="ph-down">▼ ' + tot.down + '</span>' +
            (tot.big ? ' · <span class="ph-warn">⚠ ' + tot.big + ' to check</span>' : '') + '</span>' +
          '<span class="ph-mtot"><span class="ph-l">At approval</span><b class="' + tone(tot.impact) + '">' + signed(tot.impact) + '</b></span>' +
          '<span class="ph-mtot"><span class="ph-l">Now</span><b class="' + tone(tot.now) + '">' + signed(tot.now) + '</b></span>' +
        '</button>';
      if (open) html += '<div class="ph-batches">' + g.map(function (e) { return rowHtml(e, q); }).join('') + '</div>';
      html += '</div>';
    });
    if (months.length > shown.length) {
      var left = months.length - shown.length;
      html += '<button class="btn ghost ph-more" id="phMore">Show older months (' + left + ' more)</button>';
    }
    host.innerHTML = html;

    $('#phMonth').onchange = function () { f.month = this.value; drawPriceHistory(); };
    $('#phDir').onchange = function () { f.dir = this.value; drawPriceHistory(); };
    var qi = $('#phQ'), timer = null;
    qi.oninput = function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        f.q = qi.value; drawPriceHistory();
        var again = $('#phQ'); if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
      }, 250);
    };
    var clear = $('#phClear');
    if (clear) clear.onclick = function () { f.month = ''; f.q = ''; f.dir = 'all'; drawPriceHistory(); };
    var more = $('#phMore');
    if (more) more.onclick = function () { f.months = (f.months || MONTHS_STEP) + MONTHS_STEP; drawPriceHistory(); };
  }
  function rowHtml(e, q) {
    var b = e.b, t = e.x.t, n = e.x.rows.length, differs = Math.abs(t.now - t.impact) > 0.005;
    var hits = q ? e.x.rows.filter(function (r) { return matches(r.c, q); }) : [];
    return '<div class="ph-row' + (t.big ? ' ph-flag' : '') + '">' +
      '<div class="ph-main">' +
        '<div><b>From ' + esc(fmtDMY(b.effDate || b.month + '-01')) + '</b> · ' + n + ' item' + (n !== 1 ? 's' : '') +
          ' <span class="ph-chip ph-up">▲ ' + t.up + '</span><span class="ph-chip ph-down">▼ ' + t.down + '</span>' +
          (t.big ? '<span class="ph-chip ph-warn" title="A change of ' + BIG_PCT + '% or more, or an impact of ' + BIG_AED + ' or more">⚠ ' + t.big + ' to check</span>' : '') + '</div>' +
        '<div class="ref">Saved ' + esc(when(b)) + '</div>' +
        (hits.length ? '<div class="ph-hits">' + hits.slice(0, 4).map(function (r) {
          return '<span>' + esc(r.c.desc) + ' <b>' + money(r.c.old) + ' → ' + money(r.c.new) + '</b> <span class="' + tone(r.d) + '">' + pctText(r.pct) + '</span></span>';
        }).join('') + (hits.length > 4 ? '<span class="ph-muted">+' + (hits.length - 4) + ' more</span>' : '') + '</div>' : '') +
      '</div>' +
      '<div class="ph-imp"><div class="ph-l">At approval</div><b class="' + tone(t.impact) + '">' + signed(t.impact) + '</b></div>' +
      '<div class="ph-imp"><div class="ph-l">Now</div><b class="' + tone(t.now) + '"' + (differs ? ' title="The days were corrected after the approval"' : '') + '>' + signed(t.now) + (differs ? ' *' : '') + '</b></div>' +
      '<div class="ph-btns"><button class="btn ghost sm" data-phv="' + e.idx + '">View</button>' +
        (readOnly() ? '' : '<button class="btn ghost sm" data-phe="' + e.idx + '">Edit</button><button class="btn ghost sm" data-phd="' + e.idx + '">Delete</button>') + '</div>' +
    '</div>';
  }

  // ------------------------------------------------------------------ one approval
  function showPriceBatch(idx) {
    var b = list()[idx];
    if (!b) return;
    var x = facts(b), t = x.t, v = { q: '', sort: 'impact', big: false };
    showModal('<h3>Price changes — ' + esc(monthLabel(b.month)) + '</h3>' +
      '<div class="msub">Applies from <b>' + esc(fmtDMY(b.effDate || b.month + '-01')) + '</b> · saved ' + esc(when(b)) + '</div>' +
      '<div class="body"><div class="ph-stats">' +
        '<div><span class="ph-l">Items</span><b>' + x.rows.length + '</b><small><span class="ph-up">▲ ' + t.up + '</span> · <span class="ph-down">▼ ' + t.down + '</span></small></div>' +
        '<div><span class="ph-l">Impact at approval</span><b class="' + tone(t.impact) + '">' + signed(t.impact) + '</b><small>' + esc(cur()) + '</small></div>' +
        '<div><span class="ph-l">Impact now</span><b class="' + tone(t.now) + '">' + signed(t.now) + '</b><small>on today’s quantities</small></div>' +
        '<div' + (t.big ? ' class="ph-sbad"' : '') + '><span class="ph-l">To check</span><b>' + t.big + '</b><small>≥ ' + BIG_PCT + '% or ≥ ' + BIG_AED + ' impact</small></div>' +
      '</div>' +
      '<div class="ph-vtools"><div class="ph-search"><input id="phvQ" placeholder="Search item…"></div>' +
        '<select class="sel" id="phvSort"><option value="impact">Biggest impact</option><option value="pct">Biggest change %</option><option value="name">Name</option><option value="saved">As saved</option></select>' +
        '<label class="ph-chk"><input type="checkbox" id="phvBig"> only to check</label><span class="count" id="phvCount"></span></div>' +
      '<div style="max-height:50vh;overflow:auto"><table class="mini ph-vt"><thead><tr><th class="L">Item</th><th class="t-r">Old</th><th class="t-r">New</th><th class="t-r">Change</th>' +
        '<th class="t-r">Used</th><th class="t-r">Impact at approval</th><th class="t-r">Impact now</th></tr></thead><tbody id="phvRows"></tbody>' +
        '<tfoot><tr class="tot"><td colspan="5" class="t-r"><b>Total</b></td><td class="t-r"><b id="phvT1"></b></td><td class="t-r"><b id="phvT2"></b></td></tr></tfoot></table></div></div>' +
      '<div class="actions"><button class="btn ghost" id="phvXls">⬇ Excel</button><button class="btn primary" onclick="closeModal()">Close</button></div>');
    var modal = document.getElementById('modal'); if (modal) modal.classList.add('px-wide');
    function draw() {
      var q = v.q.trim().toLowerCase();
      var rows = x.rows.filter(function (r) { return matches(r.c, q) && (!v.big || r.big); });
      if (v.sort === 'impact') rows.sort(function (a, c) { return Math.abs(c.now) - Math.abs(a.now) || Math.abs(c.impact) - Math.abs(a.impact); });
      else if (v.sort === 'pct') rows.sort(function (a, c) { return Math.abs(c.pct == null ? 1e9 : c.pct) - Math.abs(a.pct == null ? 1e9 : a.pct); });
      else if (v.sort === 'name') rows.sort(function (a, c) { return String(a.c.desc).localeCompare(String(c.c.desc)); });
      var s1 = 0, s2 = 0;
      $('#phvRows').innerHTML = rows.map(function (r) {
        s1 += r.impact; s2 += r.now;
        return '<tr class="' + (r.big ? 'ph-bigrow' : '') + '"><td class="L">' + esc(r.c.desc) + (r.big ? ' <span class="ph-chip ph-warn">⚠ check</span>' : '') + '<br><span class="ref">' + esc(r.c.ref) + '</span></td>' +
          '<td class="t-r">' + money(r.c.old) + '</td><td class="t-r"><b>' + money(r.c.new) + '</b></td>' +
          '<td class="t-r ' + tone(r.d) + '">' + signed(r.d) + '<br><small>' + pctText(r.pct) + '</small></td>' +
          '<td class="t-r">' + (r.qty ? qfmt(r.qty) : '·') + '</td>' +
          '<td class="t-r ' + tone(r.impact) + '">' + (Math.abs(r.impact) > 0.005 ? signed(r.impact) : '—') + '</td>' +
          '<td class="t-r ' + tone(r.now) + '">' + (Math.abs(r.now) > 0.005 ? signed(r.now) : '—') + '</td></tr>';
      }).join('') || '<tr><td colspan="7" class="ph-muted" style="padding:14px">No items match.</td></tr>';
      $('#phvT1').textContent = cur() + ' ' + signed(s1);
      $('#phvT2').textContent = cur() + ' ' + signed(s2);
      $('#phvCount').textContent = rows.length + ' of ' + x.rows.length;
    }
    $('#phvQ').oninput = function () { v.q = this.value; draw(); };
    $('#phvSort').onchange = function () { v.sort = this.value; draw(); };
    $('#phvBig').onchange = function () { v.big = this.checked; draw(); };
    $('#phvXls').onclick = function () { batchExcel(b, x); };
    draw();
  }
  function batchExcel(b, x) {
    var body = x.rows.map(function (r, i) {
      return '<tr><td class="C">' + (i + 1) + '</td><td>' + esc(r.c.ref) + '</td><td class="L">' + esc(r.c.desc) + '</td><td class="R">' + money(r.c.old) + '</td><td class="R">' + money(r.c.new) + '</td>' +
        '<td class="R">' + signed(r.d) + '</td><td class="R">' + pctText(r.pct) + '</td><td class="R">' + (r.qty ? qfmt(r.qty) : '') + '</td>' +
        '<td class="R">' + signed(r.impact) + '</td><td class="R">' + signed(r.now) + '</td><td class="C">' + (r.big ? 'CHECK' : '') + '</td></tr>';
    }).join('');
    var doc = '<html><head><meta charset="utf-8"><style>body{font-family:Arial,Helvetica,sans-serif}table{border-collapse:collapse;font-size:11px}th{background:#1b2230;color:#fff;padding:5px}td{padding:3px 6px;border:1px solid #ccc}.L{text-align:left}.R{text-align:right}.C{text-align:center}.tot td{background:#fdf1e3;font-weight:bold}</style></head><body>' +
      '<b>GLOBAL EMIRATES SERVICES CO L.L.C</b><br>Price change — ' + esc(monthLabel(b.month)) + ', applies from ' + esc(fmtDMY(b.effDate || b.month + '-01')) + ' (saved ' + esc(when(b)) + ')<br><br>' +
      '<table border="1" cellspacing="0" cellpadding="4"><thead><tr><th>S.No</th><th>Ref</th><th>Item</th><th>Old</th><th>New</th><th>Change</th><th>Change %</th><th>Used</th><th>Impact at approval</th><th>Impact now</th><th>Check</th></tr></thead><tbody>' + body +
      '<tr class="tot"><td colspan="8" class="R">TOTAL COST IMPACT</td><td class="R">' + signed(x.t.impact) + '</td><td class="R">' + signed(x.t.now) + '</td><td></td></tr></tbody></table></body></html>';
    download('GES_price_change_' + (b.effDate || b.month) + '.xls', '﻿' + doc, 'application/vnd.ms-excel');
    toast('Excel file downloaded', 'ok');
  }

  // ------------------------------------------------------------------ a safer delete
  function priceAt(id, key) { var it = item(id); return it && it.prices ? it.prices[key] : undefined; }
  /** Executive Chef: sees the history, changes nothing (see GESApp.pricesReadOnly). */
  function readOnly() { return !!(window.GESApp && window.GESApp.pricesReadOnly && window.GESApp.pricesReadOnly()); }
  function deletePriceBatch(idx) {
    var all = list(), b = all[idx];
    if (!b || readOnly()) return;
    var plan = deletePlan(all, idx, priceAt), keep = plan.filter(function (p) { return p.act === 'keep'; }), x = facts(b);
    showModal('<h3>Delete this price change?</h3>' +
      '<div class="msub">' + esc(monthLabel(b.month)) + ' · applies from <b>' + esc(fmtDMY(b.effDate || b.month + '-01')) + '</b> · saved ' + esc(when(b)) + '</div>' +
      '<div class="body"><ul class="ph-list">' +
        '<li><b>' + (plan.length - keep.length) + '</b> item' + (plan.length - keep.length !== 1 ? 's go' : ' goes') + ' back to the price before this change.</li>' +
        '<li>The cost impact of <b class="' + tone(x.t.now) + '">' + esc(cur()) + ' ' + signed(x.t.now) + '</b> goes away.</li>' +
        (keep.length ? '<li class="ph-warnline">⚠ <b>' + keep.length + '</b> item' + (keep.length !== 1 ? 's were' : ' was') + ' changed again by a newer approval on the same date. ' +
          (keep.length !== 1 ? 'Their prices are' : 'Its price is') + ' kept: ' + keep.slice(0, 6).map(function (p) { return esc(p.c.desc); }).join(', ') + (keep.length > 6 ? '…' : '') + '</li>' : '') +
        '<li>This cannot be undone here: to bring it back, approve the prices again.</li></ul></div>' +
      '<div class="actions"><button class="btn ghost" onclick="closeModal()">Cancel</button><button class="btn danger" id="phDel">Delete &amp; restore old prices</button></div>');
    $('#phDel').onclick = function () {
      var key = keyOf(b), at = list().indexOf(b);
      if (at < 0) { closeModal(); return; }
      plan.forEach(function (p) {
        var it = item(p.c.id);
        if (!it || p.act === 'keep') return;
        it.prices = it.prices || {};
        if (p.act === 'remove') delete it.prices[key]; else it.prices[key] = p.c.old;
      });
      db.priceChanges.splice(at, 1);
      var nm = newestMonth();
      db.items.forEach(function (it) { it.cost = priceFor(it, nm); });
      save(); closeModal();
      toast('Change deleted — old prices restored' + (keep.length ? ' (' + keep.length + ' kept for a newer approval)' : ''), 'ok');
      if (state.view === 'prices') { drawPrices(); drawPriceHistory(); }
    };
  }

  // ------------------------------------------------------------------ install
  function install() {
    window.drawPriceHistory = drawPriceHistory;
    window.showPriceBatch = showPriceBatch;
    window.deletePriceBatch = deletePriceBatch;
    document.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-phm],[data-phv],[data-phe],[data-phd]');
      if (!t || !t.closest('#pHist')) return;
      var f = state.ph;
      if (t.dataset.phm) {
        var m = t.dataset.phm, cur0 = t.getAttribute('aria-expanded') === 'true';
        f.open[m] = !cur0; drawPriceHistory();
      } else if (t.dataset.phv) showPriceBatch(+t.dataset.phv);
      else if (t.dataset.phe) { if (!readOnly()) window.editPriceBatch(+t.dataset.phe); }
      else if (t.dataset.phd) deletePriceBatch(+t.dataset.phd);
    });
    // the heading above the list
    var view = window.viewPrices;
    window.viewPrices = function () {
      view.apply(this, arguments);
      var h = document.querySelector('#pHist') && document.querySelector('#pHist').previousElementSibling;
      if (h && h.classList.contains('section-h')) h.textContent = 'Price changes (history)';
    };
  }
  document.addEventListener('DOMContentLoaded', function () {
    try { install(); }
    catch (e) { console.error(e); window.GESPortal && window.GESPortal.notice('phfail', 'The price history could not start: ' + e.message, { kind: 'error' }); }
  });
})();
