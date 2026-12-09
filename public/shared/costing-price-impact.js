/*
 * Daily Costing: the Prices page with the live cost impact of price changes.
 *
 * Cost impact of a month = for every day, the quantity used × (that day's price − last month's
 * price). It is worked out from the data as it is now, so it stays right when days are entered or
 * corrected after the prices were approved (the "Recent price changes" cards keep the figure from
 * the moment they were approved).
 *
 *   - Summary: food cost, the same quantities at last month's prices, the cost impact and its share,
 *     items up / down, impact by category, and the items with the biggest impact.
 *   - Table: last month's price, the price now and its change, the new price box (unchanged), the
 *     quantity used, the month's impact, and what a new price would add if approved.
 *     Show (all / changed / up / down / used / waiting) and Sort (category / impact / % / name).
 *   - Clicking an item opens its price history: every price with its date, and month by month the
 *     price, the quantity used and the cost.
 *   - The Excel / Print of the Prices page gets the cost impact by category and by item.
 * Nothing here saves data: new prices are still saved only with "Review & approve".
 * Loaded in <head>; it replaces the app's drawPrices() once the app's script has run.
 */
(function () {
  'use strict';
  /* global db, state, item, priceFor, dayKey, dayConsQty, monthConsQty, filtItems, money, qfmt, esc, cur, monthLabel,
            showModal, drawPriceBar, fmtDMY */
  var TOP = 8;

  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function $(s) { return document.querySelector(s); }
  function monthBefore(mk) {
    var y = Number(mk.slice(0, 4)), m = Number(mk.slice(5, 7)) - 1;
    if (m < 1) { m = 12; y--; }
    return y + '-' + String(m).padStart(2, '0');
  }
  function pct(a, b) { return a > 0 ? (b - a) / a * 100 : (b > 0 ? Infinity : 0); }
  function pctText(p) { return !isFinite(p) ? 'new' : (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p).toFixed(Math.abs(p) < 10 ? 1 : 0) + '%'; }
  function signed(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n)); }
  function tone(n) { return n > 1e-9 ? 'pi-up' : n < -1e-9 ? 'pi-down' : 'pi-flat'; }

  // ------------------------------------------------------------------ the numbers
  /** Everything about one item in a month. */
  function itemFacts(it, mk, prev) {
    var mo = db.months[mk], last = priceFor(it, prev), now = priceFor(it, mk), qty = 0, cost = 0, impact = 0;
    if (mo && isObj(mo.cons)) {
      Object.keys(mo.cons).forEach(function (d) {
        var q = dayConsQty(mk, d, it.id);
        if (!q) return;
        var p = priceFor(it, dayKey(mk, d));
        qty += q; cost += q * p; impact += q * (p - last);
      });
    }
    var setIn = Object.keys(it.prices || {}).filter(function (k) { return k.slice(0, 7) === mk; }).sort();
    return { it: it, last: last, now: now, change: now - last, pct: pct(last, now), qty: qty, cost: cost, impact: impact,
      changed: Math.abs(now - last) > 1e-9 || setIn.length > 0, since: setIn.length ? setIn[setIn.length - 1] : null };
  }
  /** The whole month: per item, per category, and totals. */
  function monthFacts(mk) {
    var prev = monthBefore(mk), rows = db.items.map(function (it) { return itemFacts(it, mk, prev); });
    var t = { cost: 0, impact: 0, up: 0, down: 0, changed: 0, used: 0, byCat: {} };
    rows.forEach(function (r) {
      t.cost += r.cost; t.impact += r.impact;
      if (r.qty) t.used++;
      if (r.changed) t.changed++;
      if (r.change > 1e-9) t.up++; else if (r.change < -1e-9) t.down++;
      var c = t.byCat[r.it.cat] || (t.byCat[r.it.cat] = { cat: r.it.cat, cost: 0, impact: 0, up: 0, down: 0 });
      c.cost += r.cost; c.impact += r.impact;
      if (r.change > 1e-9) c.up++; else if (r.change < -1e-9) c.down++;
    });
    return { mk: mk, prev: prev, rows: rows, t: t };
  }

  // ------------------------------------------------------------------ the summary
  function drawSummary(f) {
    var host = $('#piDash');
    if (!host) return;
    if (state.piHide) {
      host.innerHTML = '<button class="btn ghost sm" id="piShow">Show the cost impact summary</button>';
      $('#piShow').onclick = function () { state.piHide = false; window.drawPrices(); };
      return;
    }
    var t = f.t, base = t.cost - t.impact, share = base > 0 ? t.impact / base * 100 : 0, c = '<small>' + esc(cur()) + '</small>';
    var prevName = monthLabel(f.prev).split(' ')[0];
    function stat(k, v, sub, cls) {
      return '<div class="stat pi-stat ' + (cls || '') + '"><div class="k">' + k + '</div><div class="v">' + v + '</div>' + (sub ? '<div class="pi-sub">' + sub + '</div>' : '') + '</div>';
    }
    var cats = Object.keys(t.byCat).map(function (k) { return t.byCat[k]; }).filter(function (x) { return Math.abs(x.impact) > 0.005; })
      .sort(function (a, b) { return Math.abs(b.impact) - Math.abs(a.impact); });
    var maxCat = Math.max.apply(null, [1].concat(cats.map(function (x) { return Math.abs(x.impact); })));
    var top = f.rows.filter(function (r) { return Math.abs(r.impact) > 0.005; }).sort(function (a, b) { return Math.abs(b.impact) - Math.abs(a.impact); }).slice(0, TOP);

    host.innerHTML =
      '<div class="pi-head"><div class="section-h" style="margin:0">Cost impact of price changes — ' + esc(monthLabel(f.mk)) + '</div>' +
        '<button class="btn ghost sm" id="piHide">Hide</button></div>' +
      '<div class="pi-why">What the food used in ' + esc(monthLabel(f.mk)) + ' cost because prices changed since the end of ' + esc(monthLabel(f.prev)) +
        ': quantity used each day × (that day’s price − ' + esc(prevName) + '’s price). It follows every correction of the days.</div>' +
      '<div class="stats pi-stats">' +
        stat('Food cost this month', money(t.cost) + c, 'at the prices of each day') +
        stat('At ' + esc(prevName) + ' prices', money(base) + c, 'the same quantities') +
        stat('Cost impact', '<span class="' + tone(t.impact) + '">' + signed(t.impact) + '</span>' + c,
          base > 0 ? '<span class="' + tone(t.impact) + '">' + pctText(share) + '</span> of the food cost' : '', t.impact > 0.005 ? 'pi-bad' : t.impact < -0.005 ? 'pi-good' : '') +
        stat('Prices changed', String(t.up + t.down), '<span class="pi-up">▲ ' + t.up + ' up</span> · <span class="pi-down">▼ ' + t.down + ' down</span>') +
      '</div>' +
      '<div class="pi-grid">' +
        '<div class="tablecard pi-card"><div class="pi-card-h">Impact by category</div>' +
          (cats.length ? cats.map(function (x) {
            var w = (Math.abs(x.impact) / maxCat * 100).toFixed(1);
            return '<div class="pi-bar"><span class="pi-bl" title="' + esc(x.cat) + '">' + esc(x.cat) + '</span>' +
              '<div class="pi-track"><div class="pi-fill ' + tone(x.impact) + '" style="width:' + w + '%"></div></div>' +
              '<span class="pi-bv ' + tone(x.impact) + '">' + signed(x.impact) + '</span></div>';
          }).join('') : '<div class="pi-empty">No cost impact this month.</div>') +
        '</div>' +
        '<div class="tablecard pi-card"><div class="pi-card-h">Biggest impact — items</div>' +
          (top.length ? '<table class="pi-top"><tbody>' + top.map(function (r) {
            return '<tr><td><a href="#" class="pi-item" data-hist="' + esc(r.it.id) + '">' + esc(r.it.desc) + '</a>' +
              '<div class="pi-small">' + money(r.last) + ' → ' + money(r.now) + ' <span class="' + tone(r.change) + '">' + pctText(r.pct) + '</span> · used ' + qfmt(r.qty) + '</div></td>' +
              '<td class="t-r ' + tone(r.impact) + ' pi-strong">' + signed(r.impact) + '</td></tr>';
          }).join('') + '</tbody></table>' : '<div class="pi-empty">No item has a cost impact this month.</div>') +
        '</div>' +
      '</div>';
    $('#piHide').onclick = function () { state.piHide = true; window.drawPrices(); };
  }

  // ------------------------------------------------------------------ the table
  var SHOW = { all: 'All items', changed: 'Price changed this month', up: 'Price went up', down: 'Price went down', used: 'Used this month', pending: 'Waiting new prices' };
  var SORT = { cat: 'By category', impact: 'Biggest cost impact', pct: 'Biggest % change', name: 'Name A–Z' };

  /** Executive Chef: sees prices and their impact, sets no prices. */
  function readOnly() { return !!(window.GESApp && window.GESApp.pricesReadOnly && window.GESApp.pricesReadOnly()); }
  /** Read-only: no new-price boxes, no "If approved", no Review & approve bar, no price file. */
  function hideEditing() {
    ['pBar', 'pImport', 'pReset'].forEach(function (id) { var el = document.getElementById(id); if (el) el.remove(); });
    var opt = document.querySelector('#piShow option[value="pending"]');
    if (opt) opt.remove();
  }

  function pending(it) { if (readOnly()) return null; return state.priceEdits && Object.prototype.hasOwnProperty.call(state.priceEdits, it.id) ? Number(state.priceEdits[it.id]) || 0 : null; }

  function drawPrices() {
    var mk = state.priceMonth, f = monthFacts(mk), byId = {}, ro = readOnly();
    f.rows.forEach(function (r) { byId[r.it.id] = r; });
    drawSummary(f);
    var show = state.piShow || 'all', sort = state.piSort || 'cat';
    if (state.priceChangedOnly) show = 'pending';
    if (ro && show === 'pending') show = 'all';
    if (ro) hideEditing();
    var rows = filtItems(state.priceCat || 'ALL').map(function (it) {
      var r = byId[it.id], np = pending(it);
      var w = np != null && Math.abs(np - r.now) > 1e-9 ? np : null;
      return Object.assign({}, r, { np: w, ifApproved: w != null ? (w - r.now) * r.qty : 0 });
    }).filter(function (r) {
      if (show === 'changed') return r.changed;
      if (show === 'up') return r.change > 1e-9;
      if (show === 'down') return r.change < -1e-9;
      if (show === 'used') return r.qty > 0;
      if (show === 'pending') return r.np != null;
      return true;
    });
    if (sort === 'impact') rows.sort(function (a, b) { return Math.abs(b.impact + b.ifApproved) - Math.abs(a.impact + a.ifApproved); });
    else if (sort === 'pct') rows.sort(function (a, b) { return Math.abs(isFinite(b.pct) ? b.pct : 1e9) - Math.abs(isFinite(a.pct) ? a.pct : 1e9); });
    else if (sort === 'name') rows.sort(function (a, b) { return String(a.it.desc).localeCompare(String(b.it.desc)); });

    var cnt = $('#pCount');
    if (cnt) cnt.textContent = rows.length + ' item' + (rows.length !== 1 ? 's' : '');
    var prevName = monthLabel(f.prev).split(' ')[0], name = monthLabel(mk).split(' ')[0];
    var head = '<thead><tr><th>Item</th><th class="t-r">' + esc(prevName) + ' price</th><th class="t-r">Price ' + esc(name) + '</th>' +
      '<th class="t-r">Change</th>' + (ro ? '' : '<th class="t-r" style="color:var(--blue)">New price</th>') + '<th class="t-r">Used in ' + esc(name) + '</th>' +
      '<th class="t-r" title="Quantity used each day × (that day’s price − ' + esc(prevName) + '’s price)">Cost impact</th>' +
      (ro ? '' : '<th class="t-r" title="(new price − price now) × quantity used this month">If approved</th>') + '</tr></thead>';
    var cols = ro ? 6 : 8;
    function line(r) {
      return '<tr data-id="' + esc(r.it.id) + '" class="' + (r.np != null ? 'prow-ch' : '') + '">' +
        '<td><a href="#" class="pi-item desc" data-hist="' + esc(r.it.id) + '">' + esc(r.it.desc) + '</a><span class="ref">' + esc(r.it.ref) + '</span>' +
          (r.since ? ' <span class="pi-since" title="Price set from this date">from ' + esc(fmtDMY(r.since)) + '</span>' : '') + '</td>' +
        '<td class="t-r num pi-muted">' + money(r.last) + '</td>' +
        '<td class="t-r cost-cell">' + money(r.now) + '</td>' +
        '<td class="t-r ' + tone(r.change) + '">' + (Math.abs(r.change) > 1e-9 ? signed(r.change) + '<div class="pi-small">' + pctText(r.pct) + '</div>' : '<span class="pi-muted">—</span>') + '</td>' +
        (ro ? '' : '<td class="t-r"><input class="qty-in ' + (r.np != null ? 'filled' : '') + '" type="number" min="0" step="any" value="' + (r.np != null ? r.np : r.now) + '" data-pp="' + esc(r.it.id) + '" style="width:94px;text-align:right"></td>') +
        '<td class="t-r num">' + (r.qty ? qfmt(r.qty) : '<span class="pi-muted">·</span>') + '</td>' +
        '<td class="t-r amt ' + tone(r.impact) + '">' + (Math.abs(r.impact) > 0.005 ? signed(r.impact) : '<span class="pi-muted">—</span>') + '</td>' +
        (ro ? '' : '<td class="t-r amt ' + tone(r.ifApproved) + '">' + (r.np != null ? (r.qty ? signed(r.ifApproved) : '<span class="pi-muted">not used</span>') : '') + '</td>') + '</tr>';
    }
    var body = '<tbody>';
    if (!rows.length) body += '<tr><td colspan="' + cols + '"><div class="empty"><div class="em-ic">🏷️</div>No items match.</div></td></tr>';
    else if (sort === 'cat') {
      var byCat = {}, order = [];
      rows.forEach(function (r) { if (!byCat[r.it.cat]) { byCat[r.it.cat] = []; order.push(r.it.cat); } byCat[r.it.cat].push(r); });
      order.forEach(function (cat) {
        var imp = byCat[cat].reduce(function (s, r) { return s + r.impact; }, 0);
        body += '<tr class="cat-row"><td colspan="' + (cols - 2) + '">' + esc(cat) + '</td><td class="t-r ' + tone(imp) + '">' + (Math.abs(imp) > 0.005 ? signed(imp) : '') + '</td>' + (ro ? '' : '<td></td>') + '</tr>';
        byCat[cat].forEach(function (r) { body += line(r); });
      });
    } else rows.forEach(function (r) { body += line(r); });
    var sumImp = rows.reduce(function (s, r) { return s + r.impact; }, 0), sumIf = rows.reduce(function (s, r) { return s + r.ifApproved; }, 0);
    if (rows.length) {
      body += '<tr class="tot-row"><td>Total of the items shown</td>' + new Array(cols - (ro ? 2 : 3) + 1).join('<td></td>') +
        '<td class="t-r amt ' + tone(sumImp) + '">' + signed(sumImp) + '</td>' +
        (ro ? '' : '<td class="t-r amt ' + tone(sumIf) + '">' + (Math.abs(sumIf) > 0.005 ? signed(sumIf) : '') + '</td>') + '</tr>';
    }
    $('#pTable').innerHTML = head + body + '</tbody>';
    if (ro) return;

    [].forEach.call(document.querySelectorAll('#pTable [data-pp]'), function (inp) {
      inp.onchange = function () {
        var id = inp.dataset.pp, now = priceFor(item(id), mk), v = Math.max(0, Number(inp.value) || 0);
        state.priceEdits = state.priceEdits || {};
        if (Math.abs(v - now) < 1e-9) delete state.priceEdits[id]; else state.priceEdits[id] = v;
        window.drawPrices();
      };
    });
    drawPriceBar();
  }

  // ------------------------------------------------------------------ price history of one item
  function monthsAround(mk) {
    var set = {};
    Object.keys(db.months || {}).forEach(function (k) { set[k] = 1; }); // the months that have data
    set[mk] = 1;
    return Object.keys(set).filter(function (k) { return k <= mk; }).sort().slice(-8);
  }
  function openHistory(id) {
    var it = item(id);
    if (!it) return;
    var mk = state.priceMonth, keys = Object.keys(it.prices || {}).sort(), prevP = null;
    var list = keys.map(function (k) {
      var p = Number(it.prices[k]) || 0, ch = prevP == null ? null : p - prevP, pc = prevP == null ? null : pct(prevP, p);
      prevP = p;
      return '<tr><td class="L">' + esc(k.length === 7 ? monthLabel(k) : fmtDMY(k)) + '</td><td class="t-r">' + money(p) + '</td>' +
        '<td class="t-r ' + (ch == null ? '' : tone(ch)) + '">' + (ch == null ? '<span class="pi-muted">first price</span>' : signed(ch) + ' (' + pctText(pc) + ')') + '</td></tr>';
    }).reverse().join('');
    var months = monthsAround(mk), pts = [];
    var rows = months.map(function (m) {
      var p = priceFor(it, m), q = monthConsQty(m, id), f = itemFacts(it, m, monthBefore(m));
      pts.push(p);
      return '<tr><td class="L">' + esc(monthLabel(m)) + '</td><td class="t-r">' + money(p) + '</td><td class="t-r">' + (q ? qfmt(q) : '·') + '</td>' +
        '<td class="t-r">' + (f.cost ? money(f.cost) : '·') + '</td><td class="t-r ' + tone(f.impact) + '">' + (Math.abs(f.impact) > 0.005 ? signed(f.impact) : '·') + '</td></tr>';
    }).reverse().join('');
    showModal('<h3>' + esc(it.desc) + '</h3><div class="msub">' + esc(it.ref) + (it.pack ? ' · ' + esc(it.pack) : '') + ' · ' + esc(it.cat) + '</div>' +
      '<div class="body">' + spark(pts, months) +
      '<div class="pi-card-h" style="margin-top:6px">Month by month</div>' +
      '<table class="mini pi-hist"><thead><tr><th class="L">Month</th><th class="t-r">Price (end of month)</th><th class="t-r">Used</th><th class="t-r">Cost</th><th class="t-r">Cost impact</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="pi-card-h" style="margin-top:14px">Every price set</div>' +
      '<table class="mini pi-hist"><thead><tr><th class="L">From</th><th class="t-r">Price</th><th class="t-r">Change</th></tr></thead><tbody>' +
        (list || '<tr><td colspan="3" class="pi-muted">No price history.</td></tr>') + '</tbody></table></div>' +
      '<div class="actions"><button class="btn primary" onclick="closeModal()">Close</button></div>');
  }
  /** A small line of the price at the end of each month. */
  function spark(pts, months) {
    if (pts.length < 2) return '';
    var w = 440, h = 70, min = Math.min.apply(null, pts), max = Math.max.apply(null, pts), span = max - min || 1;
    var xy = pts.map(function (p, i) { return [10 + i * (w - 20) / (pts.length - 1), h - 14 - (p - min) / span * (h - 28)]; });
    return '<svg class="pi-spark" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Price by month">' +
      '<polyline fill="none" stroke="var(--accent)" stroke-width="2.5" points="' + xy.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + '"/>' +
      xy.map(function (p, i) {
        return '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="3.5" fill="var(--accent)"><title>' + esc(monthLabel(months[i])) + ': ' + money(pts[i]) + '</title></circle>' +
          '<text x="' + p[0].toFixed(1) + '" y="' + (h - 2) + '" text-anchor="middle" font-size="9" fill="#8a8f98">' + esc(monthLabel(months[i]).slice(0, 3)) + '</text>';
      }).join('') + '</svg>';
  }

  // ------------------------------------------------------------------ Excel / Print
  function impactDoc(mk) {
    var f = monthFacts(mk), t = f.t, base = t.cost - t.impact, prevName = monthLabel(f.prev);
    var cats = Object.keys(t.byCat).map(function (k) { return t.byCat[k]; }).filter(function (x) { return Math.abs(x.impact) > 0.005; })
      .sort(function (a, b) { return b.impact - a.impact; });
    var items = f.rows.filter(function (r) { return Math.abs(r.impact) > 0.005; }).sort(function (a, b) { return b.impact - a.impact; });
    return '<h4>Cost impact of price changes — ' + esc(monthLabel(mk)) + ' (compared with the prices of ' + esc(prevName) + ')</h4>' +
      '<table border="1" cellspacing="0" cellpadding="4"><tbody>' +
        '<tr><td class="L">Food cost this month</td><td class="R">' + money(t.cost) + '</td></tr>' +
        '<tr><td class="L">The same quantities at ' + esc(prevName) + ' prices</td><td class="R">' + money(base) + '</td></tr>' +
        '<tr class="tot"><td class="L">COST IMPACT</td><td class="R">' + signed(t.impact) + (base > 0 ? ' (' + pctText(t.impact / base * 100) + ')' : '') + '</td></tr>' +
        '<tr><td class="L">Prices up / down</td><td class="R">' + t.up + ' / ' + t.down + '</td></tr></tbody></table>' +
      (cats.length ? '<table border="1" cellspacing="0" cellpadding="4"><thead><tr><th class="L">Category</th><th class="R">Food cost</th><th class="R">Cost impact</th></tr></thead><tbody>' +
        cats.map(function (x) { return '<tr><td class="L">' + esc(x.cat) + '</td><td class="R">' + money(x.cost) + '</td><td class="R">' + signed(x.impact) + '</td></tr>'; }).join('') + '</tbody></table>' : '') +
      (items.length ? '<table border="1" cellspacing="0" cellpadding="4"><thead><tr><th>Ref</th><th class="L">Item</th><th class="R">' + esc(prevName) + ' price</th><th class="R">Price now</th><th class="R">Change</th><th class="R">Used</th><th class="R">Cost impact</th></tr></thead><tbody>' +
        items.map(function (r) {
          return '<tr><td>' + esc(r.it.ref) + '</td><td class="L">' + esc(r.it.desc) + '</td><td class="R">' + money(r.last) + '</td><td class="R">' + money(r.now) + '</td>' +
            '<td class="R">' + pctText(r.pct) + '</td><td class="R">' + qfmt(r.qty) + '</td><td class="R">' + signed(r.impact) + '</td></tr>';
        }).join('') + '<tr class="tot"><td colspan="6" class="R">TOTAL COST IMPACT</td><td class="R">' + signed(t.impact) + '</td></tr></tbody></table>' : '');
  }

  // ------------------------------------------------------------------ install
  function install() {
    window.drawPrices = drawPrices;
    var view = window.viewPrices;
    window.viewPrices = function () {
      view.apply(this, arguments);
      var controls = document.querySelector('#content .controls'), card = document.querySelector('#content .tablecard');
      if (!controls || !card) return;
      var sel = function (id, opts, val) {
        return '<select class="sel" id="' + id + '">' + Object.keys(opts).map(function (k) {
          return '<option value="' + k + '"' + (k === val ? ' selected' : '') + '>' + opts[k] + '</option>';
        }).join('') + '</select>';
      };
      var changed = document.getElementById('pChanged'), lbl = changed && changed.closest('label');
      if (lbl) lbl.remove(); // "changed only" becomes Show: "Waiting new prices"
      if (state.priceChangedOnly) { state.piShow = 'pending'; state.priceChangedOnly = false; }
      controls.querySelector('#pCount').insertAdjacentHTML('beforebegin',
        '<span class="pi-lbl">Show</span>' + sel('piShow', SHOW, state.piShow || 'all') + '<span class="pi-lbl">Sort</span>' + sel('piSort', SORT, state.piSort || 'cat'));
      $('#piShow').onchange = function () { state.piShow = this.value; drawPrices(); };
      $('#piSort').onchange = function () { state.piSort = this.value; drawPrices(); };
      card.insertAdjacentHTML('beforebegin', '<div id="piDash"></div>');
      drawPrices();
    };
    // the price-file loader asks for "changed only": show the waiting new prices
    var draw = window.drawPrices;
    window.drawPrices = function () {
      if (state.priceChangedOnly) {
        state.piShow = 'pending'; state.priceChangedOnly = false;
        var s = document.getElementById('piShow'); if (s) s.value = 'pending';
      }
      return draw.apply(this, arguments);
    };
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('[data-hist]');
      if (!a) return;
      e.preventDefault();
      openHistory(a.dataset.hist);
    });
    var doc = window.buildPriceDoc;
    window.buildPriceDoc = function (mk) {
      var html = doc.apply(this, arguments), at = html.indexOf('<h4>Full price list');
      return at < 0 ? html : html.slice(0, at) + impactDoc(mk) + html.slice(at);
    };
  }
  document.addEventListener('DOMContentLoaded', function () {
    try { install(); }
    catch (e) { console.error(e); window.GESPortal && window.GESPortal.notice('pifail', 'The cost impact could not start: ' + e.message, { kind: 'error' }); }
  });
})();
