/*
 * Camp Management: the supervisor confirms that the check in/out entry is finished, and everyone
 * sees what is new since then (rules: src/domain/camp-entries.js, the server checks them).
 *
 *  - A bar at the top of the Dashboard and the Check In/Out Log: confirmed, or how many entries are new.
 *  - "See them": every record since the last confirmation, with who entered it and for which date.
 *  - "History": each confirmation, what it covered, and an Excel download.
 *  - New log records get the name of the person who entered them.
 * Loaded after camp-sync.js; it wraps a few of the app's own functions.
 */
/* global campData, currentCamp, campHist, accessLevel, showPwModal, approvalQueue, BLOCKS_META, refreshData, XLSX, GESEntries */
(function () {
  'use strict';
  var E = window.GESEntries;
  var OLD_HOURS = 12; // the Operations overview reminds the Admin after this long
  var LABEL = { in: 'Check-ins', out: 'Check-outs', transfer: 'Transfers', other: 'Other' };
  var ONE = { in: 'check-in', out: 'check-out', transfer: 'transfer', other: 'other change' };
  var CHIP = { in: 'chip-green', out: 'chip-red', transfer: 'chip-purple', other: 'chip-orange' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function me() { return (window.GESCamp && window.GESCamp.me()) || {}; }
  function myName() { var m = me(); return m.name || m.username || ''; }
  function when(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }
  function day(ymd) { return ymd ? new Date(ymd + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : ''; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
  function countText(c) {
    return ['in', 'out', 'transfer', 'other'].filter(function (k) { return c[k]; }).map(function (k) { return plural(c[k], ONE[k], k === 'other' ? 'other changes' : null); }).join(' · ') || 'nothing new';
  }
  function canConfirm() { return accessLevel === 'operator' || accessLevel === 'admin'; }

  /** This camp: its confirmations, what is new, what waits for an Admin. */
  function state() {
    var list = E.checks(campData, currentCamp);
    var recs = campHist(currentCamp);
    var u = E.unconfirmed(recs, list);
    var pending = (Array.isArray(approvalQueue) ? approvalQueue : []).filter(function (r) {
      return r && r.status === 'pending' && (r.changes || []).some(function (c) { return c && BLOCKS_META[c.bk]; });
    }).length;
    var oldest = u.list.length ? E.entryTime(u.list[u.list.length - 1]) : '';
    return { list: list, recs: recs, fresh: u.list, since: u.since, last: u.last, pending: pending, old: oldest && Date.now() - Date.parse(oldest) > OLD_HOURS * 3600000 };
  }

  // ================================================================== the bar
  function barHtml() {
    var s = state(), n = s.fresh.length;
    var lastText = s.last ? 'Last confirmed by <b>' + esc(s.last.by) + '</b> · ' + esc(when(s.last.at)) : 'Not confirmed yet since ' + esc(day('2026-12-02'));
    var pend = s.pending ? '<span class="ce-chip">⏳ ' + plural(s.pending, 'change') + ' waiting for Admin approval</span>' : '';
    var buttons = '<button type="button" class="btn btn-ghost btn-sm" data-ce="history"><i class="ti ti-history"></i> History</button>' +
      (n ? '<button type="button" class="btn btn-outline btn-sm" data-ce="new"><i class="ti ti-list-details"></i> See them</button>' : '') +
      (window.GESCamp && me().apps && me().apps.camp !== 'viewer' ? '<button type="button" class="btn btn-green btn-sm" data-ce="confirm"><i class="ti ti-circle-check"></i> Confirm entry</button>' : '');
    if (!n) {
      return '<div class="ce-bar ok" role="status"><span class="ce-ic"><i class="ti ti-circle-check"></i></span><div class="ce-txt"><b>' +
        (s.last ? 'Entry confirmed' : 'No new entries') + '</b><span>' + lastText + (s.last ? ' · nothing new since then' : '') + '</span></div>' + pend + buttons + '</div>';
    }
    return '<div class="ce-bar ' + (s.old ? 'late' : 'new') + '" role="status"><span class="ce-ic"><i class="ti ti-' + (s.old ? 'alert-triangle' : 'pencil') + '"></i></span><div class="ce-txt"><b>' +
      plural(n, 'new entry', 'new entries') + ' not confirmed yet</b><span>' + esc(countText(E.counts(s.fresh))) + ' · ' + lastText + '</span></div>' + pend + buttons + '</div>';
  }
  /** Redraws the bars already on the page (after this person's own entries, which redraw nothing else). */
  var redraw = null;
  function refreshBars() {
    clearTimeout(redraw);
    redraw = setTimeout(function () {
      ['page-dashboard', 'page-history'].forEach(function (id) {
        var page = document.getElementById(id);
        if (page && page.querySelector('.ce-bar')) try { addBar(id); } catch (e) { console.error(e); }
      });
    }, 300);
  }
  function addBar(pageId) {
    var page = document.getElementById(pageId);
    if (!page) return;
    var old = page.querySelector('.ce-bar');
    if (old) old.remove();
    page.insertAdjacentHTML('afterbegin', barHtml());
  }
  ['renderDashboard', 'renderHistory'].forEach(function (fn) {
    var app = window[fn];
    if (typeof app !== 'function') return;
    window[fn] = function () {
      var r = app.apply(this, arguments);
      try { addBar(fn === 'renderDashboard' ? 'page-dashboard' : 'page-history'); } catch (e) { console.error(e); }
      return r;
    };
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-ce]');
    if (!b) return;
    var act = b.getAttribute('data-ce');
    if (act === 'confirm') askConfirm();
    else if (act === 'new') showList('new');
    else if (act === 'history') showList('history');
    else if (act === 'close') close();
    else if (act === 'excel') excel();
    else if (act === 'show') toggleRow(b);
  });

  // ================================================================== who entered a record
  // also after a save: an Operator's change may have gone to Approvals instead
  var appSave = window.saveData;
  if (typeof appSave === 'function') window.saveData = function () { var r = appSave.apply(this, arguments); refreshBars(); return r; };
  var appAdd = window.addHistEntry;
  if (typeof appAdd === 'function') {
    window.addHistEntry = function (e) {
      var m = me();
      if (e && typeof e === 'object' && m.username) { e.enteredBy = myName(); e.enteredByUser = m.username; }
      var r = appAdd.apply(this, arguments);
      refreshBars();
      return r;
    };
  }

  // ================================================================== windows
  var box = null;
  function open(html) {
    close();
    box = document.createElement('div');
    box.className = 'ce-ov';
    box.innerHTML = '<div class="ce-win" role="dialog" aria-modal="true" aria-labelledby="ceTitle">' + html + '</div>';
    document.body.appendChild(box);
    box.addEventListener('mousedown', function (e) { if (e.target === box) close(); });
    var f = box.querySelector('textarea') || box.querySelector('.ce-foot [data-ce=close]'); // the note first
    if (f) f.focus();
  }
  function close() { if (box) { box.remove(); box = null; } }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && box) close(); });

  function head(title, sub) {
    return '<div class="ce-head"><div><h3 id="ceTitle">' + title + '</h3>' + (sub ? '<p>' + sub + '</p>' : '') + '</div>' +
      '<button type="button" class="ce-x" data-ce="close" aria-label="Close"><i class="ti ti-x"></i></button></div>';
  }
  function totals(c) {
    return '<div class="ce-tot">' + ['in', 'out', 'transfer', 'other'].map(function (k) {
      return '<div class="' + k + '"><b>' + c[k] + '</b><span>' + LABEL[k] + '</span></div>';
    }).join('') + '</div>';
  }
  function rows(list) {
    if (!list.length) return '<div class="ce-none">No entries.</div>';
    return '<div class="ce-scroll"><table class="dtbl ce-tbl"><thead><tr><th>Entered</th><th>Action</th><th>Name</th><th>Room</th><th>Company</th><th>For date</th><th>Entered by</th></tr></thead><tbody>' +
      list.map(function (e) {
        var t = E.entryTime(e), k = E.kind(e), other = e.date && t && e.date !== t.slice(0, 10);
        var who = e.enteredBy || e.requestedBy || '—';
        return '<tr><td class="nw">' + esc(when(t)) + '</td><td><span class="chip ' + CHIP[k] + '">' + esc(e.action || '—') + '</span></td>' +
          '<td><b>' + esc(e.name || '—') + '</b>' + (e.badge && e.badge !== '—' ? '<small>' + esc(e.badge) + '</small>' : '') + '</td>' +
          '<td class="nw">' + esc([e.block, e.room].filter(Boolean).join(' · ')) + (e.bed && e.bed !== '—' ? ' · bed ' + esc(e.bed) : '') + '</td>' +
          '<td>' + esc(e.company || '—') + '</td>' +
          '<td class="nw' + (other ? ' ce-other' : '') + '">' + esc(day(e.date) || '—') + (other ? '<small>entered later</small>' : '') + '</td>' +
          '<td>' + esc(who) + (e.approvedBy ? '<small>approved by ' + esc(e.approvedBy) + '</small>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function showList(tab) {
    var s = state();
    var tabs = '<div class="ce-tabs" role="tablist"><button type="button" role="tab" aria-selected="' + (tab === 'new') + '" data-tab="new">New since the last confirmation <span>' + s.fresh.length + '</span></button>' +
      '<button type="button" role="tab" aria-selected="' + (tab === 'history') + '" data-tab="history">History <span>' + s.list.length + '</span></button></div>';
    var body;
    if (tab === 'new') {
      body = totals(E.counts(s.fresh)) + (s.pending ? '<p class="ce-note">⏳ ' + plural(s.pending, 'change') + ' are waiting for Admin approval. They are added here once approved.</p>' : '') + rows(s.fresh);
    } else {
      body = !s.list.length ? '<div class="ce-none">No confirmations yet in ' + esc(currentCamp) + '.</div>'
        : '<div class="ce-scroll"><table class="dtbl ce-tbl"><thead><tr><th>Confirmed</th><th>By</th><th>Covered</th><th>Note</th><th></th></tr></thead><tbody>' +
          s.list.map(function (c, i) { return { c: c, i: i }; }).reverse().map(function (x) {
            var cov = E.covered(s.recs, s.list, x.i);
            return '<tr><td class="nw"><b>' + esc(when(x.c.at)) + '</b></td><td>' + esc(x.c.by || '—') + '</td><td>' + esc(countText(E.counts(cov))) + '</td>' +
              '<td>' + esc(x.c.note || '') + '</td><td><button type="button" class="btn btn-ghost btn-sm" data-ce="show" data-i="' + x.i + '"' + (cov.length ? '' : ' disabled') + '>Show</button></td></tr>' +
              '<tr class="ce-sub" data-for="' + x.i + '" hidden><td colspan="5"></td></tr>';
          }).join('') + '</tbody></table></div>';
    }
    open(head('Check in / out entries · ' + esc(currentCamp), s.last ? 'Last confirmed by ' + esc(s.last.by) + ' · ' + esc(when(s.last.at)) : 'Nothing confirmed yet') + tabs +
      '<div class="ce-body">' + body + '</div><div class="ce-foot">' +
      (s.list.length ? '<button type="button" class="btn btn-outline btn-sm" data-ce="excel"><i class="ti ti-file-spreadsheet"></i> Excel</button>' : '') +
      '<span class="ce-grow"></span><button type="button" class="btn btn-ghost" data-ce="close">Close</button>' +
      (tab === 'new' && s.fresh.length ? '<button type="button" class="btn btn-green" data-ce="confirm"><i class="ti ti-circle-check"></i> Confirm entry</button>' : '') + '</div>');
    box.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { showList(b.getAttribute('data-tab')); }; });
  }
  function toggleRow(b) {
    var s = state(), i = Number(b.getAttribute('data-i')), row = box.querySelector('.ce-sub[data-for="' + i + '"]');
    if (!row) return;
    if (row.hidden) row.firstChild.innerHTML = rows(E.covered(s.recs, s.list, i));
    row.hidden = !row.hidden;
    b.textContent = row.hidden ? 'Show' : 'Hide';
  }

  function askConfirm() {
    if (!canConfirm()) { showPwModal('operator'); return; }
    var s = state(), c = E.counts(s.fresh);
    open(head('Confirm the entry · ' + esc(currentCamp), 'Tell the Admin that you finished entering. You can keep entering afterwards.') +
      '<div class="ce-body">' + totals(c) +
      (s.fresh.length ? '<p class="ce-note">' + plural(s.fresh.length, 'entry', 'entries') + ' since ' + (s.last ? 'the last confirmation (' + esc(when(s.last.at)) + ')' : esc(day('2026-12-02'))) + '.</p>'
        : '<p class="ce-note">Nothing new since the last confirmation. You can still confirm, for example when there was no movement today.</p>') +
      (s.pending ? '<p class="ce-note warn">⏳ ' + plural(s.pending, 'change') + (s.pending === 1 ? ' is' : ' are') + ' still waiting for Admin approval.</p>' : '') +
      '<label class="ce-lbl" for="ceNote">Note <span>(optional)</span></label>' +
      '<textarea id="ceNote" rows="3" maxlength="500" placeholder="e.g. All of today\'s arrivals and departures are entered"></textarea></div>' +
      '<div class="ce-foot"><span class="ce-grow"></span><button type="button" class="btn btn-ghost" data-ce="close">Cancel</button>' +
      '<button type="button" class="btn btn-green" id="ceGo"><i class="ti ti-circle-check"></i> Confirm entry</button></div>');
    document.getElementById('ceGo').onclick = function () {
      if (!canConfirm()) { close(); showPwModal('operator'); return; }
      var m = me(), now = state();
      if (!campData[E.SECTION] || typeof campData[E.SECTION] !== 'object') campData[E.SECTION] = {};
      var list = campData[E.SECTION][currentCamp];
      if (!Array.isArray(list)) list = campData[E.SECTION][currentCamp] = [];
      list.push({
        id: 'EC' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        at: new Date().toISOString(), by: myName(), byUser: m.username,
        note: document.getElementById('ceNote').value.trim().slice(0, 500),
        counts: E.counts(now.fresh), pending: now.pending
      });
      close();
      window.saveData();
      if (typeof refreshData === 'function') refreshData(true);
      if (window.GESPortal) window.GESPortal.toast('Entry confirmed for ' + currentCamp, 4000);
    };
  }

  // ================================================================== Excel
  function excel() {
    var s = state();
    var head1 = ['Confirmed', 'By', 'Check-ins', 'Check-outs', 'Transfers', 'Other', 'Note'];
    var rows1 = s.list.map(function (c, i) {
      var n = E.counts(E.covered(s.recs, s.list, i));
      return [when(c.at), c.by || '', n.in, n.out, n.transfer, n.other, c.note || ''];
    }).reverse();
    var head2 = ['Confirmation', 'Entered', 'Action', 'Name', 'Badge', 'Block', 'Room', 'Bed', 'Company', 'For date', 'Entered by', 'Approved by'];
    var rows2 = [];
    s.list.forEach(function (c, i) {
      E.covered(s.recs, s.list, i).forEach(function (e) {
        rows2.push([when(c.at), when(E.entryTime(e)), e.action || '', e.name || '', e.badge || '', e.block || '', e.room || '', e.bed || '', e.company || '', e.date || '', e.enteredBy || e.requestedBy || '', e.approvedBy || '']);
      });
    });
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head1].concat(rows1)), 'Confirmations');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head2].concat(rows2)), 'Entries');
    XLSX.writeFile(wb, 'Entry_Confirmations_' + String(currentCamp).replace(/[^A-Za-z0-9]+/g, '_') + '_' + new Date().toISOString().slice(0, 10) + '.xlsx');
  }
})();
