/*
 * Daily Costing: approving each day's entry, and change requests for confirmed days.
 *
 *  - The Store Keeper (role "operator") enters a day and clicks "Send to Chef": its amounts are then
 *    locked for them.
 *  - The Executive Chef changes any amount (the server records each change), then clicks
 *    "Approve & confirm", or returns the day to the Store Keeper with a reason.
 *  - A confirmed day is locked for both. To change it they click "Request a change", edit the
 *    amounts in a draft (nothing is saved), and send it to the Admin with a reason.
 *  - An Admin can do all of this, edits confirmed days directly, unlocks days, and approves (the
 *    amounts are written into the day) or rejects each request.
 * The server enforces all of this and writes the history (src/domain/apps/costing.js); this file is
 * the screen part. Loaded in <head> after costing-bridge.js; it wraps a few of the app's own
 * functions once the app's script has run.
 */(function () {
  'use strict';
  /* global db, state, render, save, showModal, closeModal, toast, esc, item, priceFor, dayKey, monthLabel, ensureMonth */
  var me = null, role = null;
  var ORIG = {};
  var draft = null;          // {mk, day, cons:{item:{group:qty}}, received:{item:qty}} while requesting a change
  var lastStatus = null;     // request id -> status, and lastDays: day -> status, to tell people about news
  var lastDays = null;
  var shown = { key: '', round: undefined }; // the day and round whose amounts are on the screen
  // screens where the Chef could only change things they may not change
  // (Prices is shown to the Chef read-only: see GESApp.pricesReadOnly in costing-bridge.js)
  var NOT_FOR_CHEF = ['items', 'mandays', 'budget', 'settings'];

  function pad(d) { return String(d).padStart(2, '0'); }
  function keyOf(mk, day) { return mk + '-' + pad(day); }
  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function locks() { return db && isObj(db.dayLocks) ? db.dayLocks : {}; }
  function requests() { return db && Array.isArray(db.dayRequests) ? db.dayRequests : []; }
  function lockOf(mk, day) { return locks()[keyOf(mk, day)] || null; }
  function isAdmin() { return role === 'admin'; }
  function isChef() { return role === 'chef'; }
  function canEdit() { return role === 'admin' || role === 'operator' || role === 'chef'; }
  function canRequest() { return role === 'operator' || role === 'chef'; }
  function canApprove() { return role === 'admin' || role === 'chef'; }
  function reviews() { return db && isObj(db.dayReviews) ? db.dayReviews : {}; }
  function reviewOf(key) { return isObj(reviews()[key]) ? reviews()[key] : null; }
  /** 'open', 'submitted' (waiting for the Chef), 'returned' or 'confirmed' - the same as the server's dayState(). */
  function stateOf(key) {
    if (locks()[key]) return 'confirmed';
    var r = reviewOf(key);
    return r && (r.status === 'submitted' || r.status === 'returned') ? r.status : 'open';
  }
  function daysWith(status) { return Object.keys(reviews()).filter(function (k) { return stateOf(k) === status; }).sort(); }
  function lastLog(r, what) {
    var list = (r && Array.isArray(r.log) ? r.log : []).filter(function (x) { return x.what === what; });
    return list[list.length - 1] || null;
  }
  function byWhen(x) { return x ? 'by ' + esc(x.by || '') + ' · ' + esc(when(x.at)) : ''; }
  /** One line for each amount changed in a round: what was sent, what it is now, and who changed it last. */
  function roundEdits(r, round) {
    var by = {}, order = [];
    (r && Array.isArray(r.edits) ? r.edits : []).forEach(function (e) {
      if (e.round !== round) return;
      var id = JSON.stringify([e.s, e.i, e.g || '']);
      if (!by[id]) { by[id] = { s: e.s, i: e.i, g: e.g, from: e.from }; order.push(id); }
      by[id].to = e.to; by[id].by = e.by; by[id].at = e.at;
    });
    return order.map(function (id) { return by[id]; }).filter(function (e) { return e.from !== e.to; });
  }
  function who() { return me ? (me.name || me.username) : ''; }
  function inDraft(mk, day) { return !!draft && draft.mk === mk && String(draft.day) === String(day); }
  function dayIn(section, dd) {
    if (!isObj(section)) return undefined;
    for (var k in section) if (Object.prototype.hasOwnProperty.call(section, k) && pad(k) === dd) return section[k];
    return undefined;
  }
  function dayKeyIn(section, dd) {
    if (isObj(section)) for (var k in section) if (Object.prototype.hasOwnProperty.call(section, k) && pad(k) === dd) return k;
    return String(Number(dd));
  }
  function niceDay(key) {
    var p = key.split('-');
    return 'Day ' + Number(p[2]) + ', ' + monthLabel(p[0] + '-' + p[1]);
  }
  function when(iso) {
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function qty(n) { return (Math.round(Number(n) * 1000) / 1000).toLocaleString('en-US'); }
  function money2(n) { return Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function uid() { return 'dr' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  /* ------------------------------------------------------------------ the request draft */
  function startDraft() {
    var m = (db.months || {})[state.month] || {};
    var dd = pad(state.day);
    var cons = clone(dayIn(m.cons, dd)) || {}, received = clone(dayIn(m.received, dd)) || {};
    // base: the figures when the draft started; only cells the person changes from these are sent
    draft = { mk: state.month, day: String(state.day), cons: cons, received: received, base: { cons: clone(cons), received: clone(received) } };
    window.drawDaily();
    toast('Change request: edit the figures, then send it to the Admin', 'ok');
  }
  function dropDraft(say) {
    if (!draft) return;
    draft = null;
    if (say) toast('Unsent change request discarded', 'warn');
  }

  /**
   * The cells the person changed in the draft, in the format the server checks.
   * "from" is the figure saved now (it may have changed since the draft started, e.g. an Admin
   * approved another request); cells the person did not touch are never sent.
   */
  function draftChanges() {
    var m = (db.months || {})[draft.mk] || {};
    var dd = pad(draft.day);
    var out = [];
    var keys = function (a, b) { var k = {}; Object.keys(a || {}).concat(Object.keys(b || {})).forEach(function (x) { k[x] = 1; }); return Object.keys(k); };
    keys(draft.base.cons, draft.cons).forEach(function (i) {
      var a = isObj(draft.base.cons[i]) ? draft.base.cons[i] : {}, b = isObj(draft.cons[i]) ? draft.cons[i] : {};
      keys(a, b).forEach(function (g) {
        var to = Number(b[g]) || 0;
        if ((Number(a[g]) || 0) === to) return;
        var c = { s: 'cons', i: i, g: g, from: 0, to: to };
        c.from = currentValue(m, c, dd);
        if (c.from !== to) out.push(c);
      });
    });
    keys(draft.base.received, draft.received).forEach(function (i) {
      var to = Number(draft.received[i]) || 0;
      if ((Number(draft.base.received[i]) || 0) === to) return;
      var c = { s: 'received', i: i, from: 0, to: to };
      c.from = currentValue(m, c, dd);
      if (c.from !== to) out.push(c);
    });
    return out;
  }

  /** Writes requested cells into a month, exactly like the server does (src/domain/apps/costing.js). */
  function applyChanges(month, req) {
    var dd = req.day.slice(8);
    req.changes.forEach(function (c) {
      if (!isObj(month[c.s])) month[c.s] = {};
      var sec = month[c.s];
      var key = dayKeyIn(sec, dd);
      if (c.s === 'received') {
        if (c.to) { if (!isObj(sec[key])) sec[key] = {}; sec[key][c.i] = c.to; }
        else if (isObj(sec[key])) delete sec[key][c.i];
      } else if (c.to) {
        if (!isObj(sec[key])) sec[key] = {};
        if (!isObj(sec[key][c.i])) sec[key][c.i] = {};
        sec[key][c.i][c.g] = c.to;
      } else if (isObj(sec[key]) && isObj(sec[key][c.i])) delete sec[key][c.i][c.g];
    });
  }

  /* ------------------------------------------------------------------ change list (table) */
  function groupName(id) {
    var g = (db.groups || []).find(function (x) { return x.id === id; });
    return g ? g.name : id;
  }
  /** who: the amounts the Chef or an Admin changed while the day was waiting (shows who changed each one) */
  function changesTable(req, liveFrom, who) {
    var m = (db.months || {})[req.day.slice(0, 7)] || {};
    var dd = req.day.slice(8);
    var total = 0;
    var rows = req.changes.map(function (c) {
      var it = item(c.i);
      var price = it ? priceFor(it, req.day) : 0;
      var nowVal = liveFrom ? currentValue(m, c, dd) : c.from;
      var changedSince = liveFrom && nowVal !== c.from;
      if (c.s === 'cons') total += (c.to - c.from) * price;
      return '<tr><td>' + esc(it ? it.desc : c.i) + (it && it.ref ? ' <span class="dr-ref">' + esc(it.ref) + '</span>' : '') + '</td>' +
        '<td>' + (c.s === 'received' ? '<span class="dr-recv">Received</span>' : esc(groupName(c.g))) + '</td>' +
        '<td class="t-r">' + qty(c.from) + (changedSince ? ' <span class="dr-warn" title="Now ' + qty(nowVal) + '">⚠ now ' + qty(nowVal) + '</span>' : '') + '</td>' +
        '<td class="t-r"><b>' + qty(c.to) + '</b></td>' +
        '<td class="t-r ' + (c.to > c.from ? 'dr-up' : 'dr-down') + '">' + (c.to > c.from ? '+' : '') + qty(c.to - c.from) + '</td>' +
        (who ? '<td>' + esc(c.by || '') + '<br><span class="dr-ref">' + esc(when(c.at)) + '</span></td>' : '') + '</tr>';
    }).join('');
    return '<table class="mini dr-table"><thead><tr><th>Item</th><th>Group</th><th class="t-r">' + (who ? 'Sent' : 'Was') + '</th><th class="t-r">' + (who ? 'Changed to' : 'New') + '</th><th class="t-r">Diff</th>' + (who ? '<th>Changed by</th>' : '') + '</tr></thead><tbody>' + rows + '</tbody>' +
      '<tfoot><tr class="tot"><td colspan="4" class="t-r">Consumption cost impact</td><td class="t-r"><b>' + (total > 0 ? '+' : '') + money2(total) + '</b></td>' + (who ? '<td></td>' : '') + '</tr></tfoot></table>';
  }
  function currentValue(month, c, dd) {
    var day = dayIn(month[c.s], dd);
    var row = isObj(day) ? day[c.i] : undefined;
    if (c.s === 'received') return Number(row) || 0;
    return (isObj(row) && Number(row[c.g])) || 0;
  }

  /* ------------------------------------------------------------------ actions */
  /** Are the amounts on the screen those of the round that is waiting now? */
  function upToDate() {
    var key = keyOf(state.month, state.day), r = reviewOf(key);
    return shown.key === key && (stateOf(key) !== 'submitted' || shown.round === r.round);
  }

  /** The totals of a day, shown before it is sent or confirmed. */
  function daySummary(mk, day) {
    var m = (db.months || {})[mk] || {};
    var dd = pad(day);
    var cons = dayIn(m.cons, dd) || {}, recv = dayIn(m.received, dd) || {};
    var lines = 0, cost = 0;
    Object.keys(cons).forEach(function (i) {
      var it = item(i);
      Object.keys(cons[i] || {}).forEach(function (g) { var q = Number(cons[i][g]) || 0; if (q) { lines++; if (it) cost += q * priceFor(it, dayKey(mk, day)); } });
    });
    var recvLines = Object.keys(recv).filter(function (i) { return Number(recv[i]); }).length;
    return '<div class="dr-sum"><div><b>' + lines + '</b><span>consumption entries</span></div><div><b>' + money2(cost) + '</b><span>consumption cost</span></div><div><b>' + recvLines + '</b><span>items received</span></div></div>' +
      (lines || recvLines ? '' : '<p class="dr-note warn">⚠ Nothing is recorded for this day.</p>');
  }
  /** A question with a Cancel button; `go` runs once, and only if the day is still as it was. */
  function askDay(key, title, sub, body, label, kind, go) {
    var before = stateOf(key), round = (reviewOf(key) || {}).round;
    showModal('<h3>' + title + '</h3><div class="msub">' + sub + '</div>' + (body ? '<div class="body">' + body + '</div>' : '') +
      '<div class="actions"><button class="btn ghost" id="drCancel">Cancel</button><button class="btn ' + kind + '" id="drGo">' + label + '</button></div>');
    document.getElementById('drCancel').onclick = closeModal;
    document.getElementById('drGo').onclick = function () {
      if (stateOf(key) !== before || (reviewOf(key) || {}).round !== round) {
        closeModal(); render();
        toast('This day has just changed. Please check it again.', 'warn');
        return;
      }
      go();
    };
  }
  function saved(text) { ORIG.save(); closeModal(); render(); toast(text, 'ok'); }

  function sendDay() {
    var key = keyOf(state.month, state.day);
    askDay(key, 'Send ' + esc(niceDay(key)) + ' to the Executive Chef?', 'Send it when the entry for this day is complete.',
      daySummary(state.month, state.day) + '<p class="dr-note">' + (isAdmin() ? 'The Store Keeper cannot change this day while it waits.' :
        'You cannot change this day while it waits. The Chef checks it, can change the amounts, and confirms it or returns it to you.') + '</p>',
      '📤 Send to Chef', 'primary', function () {
        if (!isObj(db.dayReviews)) db.dayReviews = {};
        if (reviewOf(key)) db.dayReviews[key].status = 'submitted'; else db.dayReviews[key] = { status: 'submitted' };
        saved(niceDay(key) + ' sent to the Chef');
      });
  }

  function confirmDay() {
    var key = keyOf(state.month, state.day), r = reviewOf(key), waiting = stateOf(key) === 'submitted';
    if (!upToDate()) {
      render();
      toast('This day was sent again. Please check the new amounts.', 'warn');
      return;
    }
    var round = shown.round; // the server checks it too: never confirm amounts that were not on the screen
    var n = waiting ? roundEdits(r, r.round).length : 0;
    askDay(key, (waiting ? 'Approve and confirm ' : 'Confirm ') + esc(niceDay(key)) + '?',
      waiting ? 'Sent ' + byWhen(lastLog(r, 'sent')) : 'This day was not sent for approval. As Admin, you can still confirm it.',
      daySummary(state.month, state.day) + (n ? '<p class="dr-note"><b>' + n + '</b> amount' + (n > 1 ? 's were' : ' was') + ' changed after the day was sent.</p>' : '') +
        '<p class="dr-note">After this, only an Admin can change the amounts or unlock the day. Others can send the Admin a change request.</p>',
      '✔ ' + (waiting ? 'Approve &amp; confirm' : 'Confirm day'), 'primary', function () {
        if (!isObj(db.dayLocks)) db.dayLocks = {};
        db.dayLocks[key] = { by: who(), byUser: me.username, at: new Date().toISOString() };
        if (waiting && round) db.dayLocks[key].round = round;
        saved(niceDay(key) + ' confirmed');
      });
  }

  function returnDay() {
    var key = keyOf(state.month, state.day), r = reviewOf(key);
    askDay(key, 'Return ' + esc(niceDay(key)) + ' to the Store Keeper?', 'Sent ' + byWhen(lastLog(r, 'sent')) + '. They correct it and send it again.',
      '<label class="dr-label" for="drNote">What needs correcting? <span>(required)</span></label>' +
        '<textarea id="drNote" class="dr-text" rows="3" maxlength="1000" placeholder="e.g. Please check the rice quantity for Senior lunch"></textarea>',
      '↩ Return day', 'danger', function () {
        var note = document.getElementById('drNote').value.trim();
        if (!note) { toast('Please write what needs correcting', 'warn'); document.getElementById('drNote').focus(); return; }
        db.dayReviews[key].status = 'returned';
        db.dayReviews[key].note = note;
        saved(niceDay(key) + ' returned to the Store Keeper');
      });
    document.getElementById('drNote').focus();
  }

  function unlockDay() {
    var key = keyOf(state.month, state.day);
    askDay(key, 'Unlock ' + esc(niceDay(key)) + '?', 'The Store Keeper can change this day again, and must send it to the Chef once more.', '',
      '🔓 Unlock day', 'danger', function () {
        delete db.dayLocks[key];
        saved(niceDay(key) + ' unlocked');
      });
  }

  /* ------------------------------------------------------------------ approval list and history of a day */
  var WHAT = { sent: '📤 Sent to the Chef', returned: '↩ Returned to the Store Keeper', confirmed: '✔ Confirmed', unlocked: '🔓 Unlocked' };
  function openHistory(key) {
    var r = reviewOf(key) || {}, log = Array.isArray(r.log) ? r.log : [], body = '';
    for (var n = r.round || 0; n >= 0; n--) {
      var steps = log.filter(function (x) { return x.round === n; });
      var edits = roundEdits(r, n);
      if (!steps.length && !edits.length) continue;
      body += '<div class="dr-card"><div class="dr-sec">' + (n ? 'Round ' + n : 'Before the first approval') + '</div>' + steps.map(function (x) {
        return '<div class="dr-step"><b>' + (WHAT[x.what] || esc(x.what)) + '</b> <span class="dr-meta">' + byWhen(x) + '</span>' +
          (x.note ? '<div class="dr-reason">“' + esc(x.note) + '”</div>' : '') + '</div>';
      }).join('') + (edits.length ? changesTable({ day: key, changes: edits }, false, true) : n ? '<p class="dr-empty">No amounts were changed in this round.</p>' : '') + '</div>';
    }
    showModal('<h3>' + esc(niceDay(key)) + ': approval history</h3><div class="msub">Amounts changed by the Chef or an Admin while the day was waiting for approval.</div>' +
      '<div class="body dr-list">' + (body || '<p class="dr-empty">No history yet.</p>') + '</div>' +
      '<div class="actions"><button class="btn primary" id="drClose">Close</button></div>');
    document.getElementById('drClose').onclick = closeModal;
  }

  function openApprovals() {
    function section(title, keys, empty) {
      return '<div class="dr-sec">' + title + (keys.length ? ' (' + keys.length + ')' : '') + '</div>' + (keys.map(function (key) {
        var r = reviewOf(key), st = stateOf(key), n = roundEdits(r, r.round).length;
        var last = lastLog(r, st === 'submitted' ? 'sent' : st === 'confirmed' ? 'confirmed' : 'returned');
        if (st === 'returned') { var un = lastLog(r, 'unlocked'); if (un && (!last || un.at > last.at)) last = un; }
        return '<div class="dr-card dr-row"><div class="dr-txt"><b>' + esc(niceDay(key)) + '</b><span>' + (last ? WHAT[last.what] + ' ' + byWhen(last) : '') +
          (n ? ' · ' + n + ' amount' + (n > 1 ? 's' : '') + ' changed' : '') + '</span>' + (st === 'returned' && r.note ? '<span class="dr-reason">“' + esc(r.note) + '”</span>' : '') +
          '</div><button class="btn ' + (st === 'submitted' && canApprove() || st === 'returned' && role === 'operator' ? 'primary' : 'ghost') + ' sm" data-day="' + esc(key) + '">Open</button></div>';
      }).join('') || '<p class="dr-empty">' + empty + '</p>');
    }
    showModal('<h3>Chef approval</h3><div class="msub">The Store Keeper enters each day and sends it. The Executive Chef checks and confirms it.</div>' +
      '<div class="body dr-list">' + section('Waiting for the Chef', daysWith('submitted'), 'No day is waiting.') +
      section('Returned to the Store Keeper', daysWith('returned'), 'No day was returned.') +
      section('Last confirmed', daysWith('confirmed').reverse().slice(0, 10), 'No day has been through this approval yet.') +
      '</div><div class="actions"><button class="btn primary" id="drClose">Close</button></div>');
    document.getElementById('drClose').onclick = closeModal;
    document.querySelectorAll('.dr-row [data-day]').forEach(function (b) {
      b.onclick = function () {
        var key = b.getAttribute('data-day');
        state.month = key.slice(0, 7); state.day = String(Number(key.slice(8)));
        closeModal(); go('daily');
      };
    });
  }
  function sendDraft() {
    var changes = draftChanges();
    if (!changes.length) { toast('You have not changed anything yet', 'warn'); return; }
    var key = keyOf(draft.mk, draft.day);
    var preview = { day: key, changes: changes };
    showModal('<h3>Send change request — ' + esc(niceDay(key)) + '</h3>' +
      '<div class="msub">An Admin will approve or reject it. Nothing changes until then.</div>' +
      '<div class="body" style="max-height:46vh;overflow:auto">' + changesTable(preview, false) + '</div>' +
      '<div class="body"><label class="dr-label" for="drReason">Reason for the change <span>(required)</span></label>' +
      '<textarea id="drReason" class="dr-text" rows="3" maxlength="1000" placeholder="e.g. Wrong quantity typed for Senior breakfast"></textarea></div>' +
      '<div class="actions"><button class="btn ghost" id="drCancel">Back</button><button class="btn primary" id="drDoSend">Send to Admin</button></div>');
    document.getElementById('drCancel').onclick = closeModal;
    document.getElementById('drReason').focus();
    document.getElementById('drDoSend').onclick = function () {
      var reason = document.getElementById('drReason').value.trim();
      if (!reason) { toast('Please write the reason for the change', 'warn'); document.getElementById('drReason').focus(); return; }
      if (!isObj(db.dayLocks) || !lockOf(draft.mk, draft.day)) { toast('This day is no longer confirmed: change it directly', 'warn'); closeModal(); dropDraft(false); render(); return; }
      if (!Array.isArray(db.dayRequests)) db.dayRequests = [];
      db.dayRequests.push({
        id: uid(), day: key, by: who(), byUser: me.username, at: new Date().toISOString(),
        reason: reason, status: 'pending', seen: true, changes: draftChanges()
      });
      draft = null;
      ORIG.save(); closeModal(); render();
      toast('Change request sent to the Admin', 'ok');
    };
  }

  function decide(req, approve) {
    if (approve) {
      var m = (db.months || {})[req.day.slice(0, 7)] || {};
      var dd = req.day.slice(8);
      var moved = req.changes.filter(function (c) { return currentValue(m, c, dd) !== c.from; }).length;
      if (moved && !confirm(moved + ' of these figures changed after the request was sent (marked ⚠).\n\nApprove anyway? The requested "New" figures will be written into the day.')) return;
      applyChanges(ensureMonth(req.day.slice(0, 7)), req);
      req.status = 'approved';
      req.decidedAt = new Date().toISOString();
      req.decidedBy = who();
      ORIG.save(); render(); openPanel();
      toast('Approved — ' + niceDay(req.day) + ' updated', 'ok');
      return;
    }
    showModal('<h3>Reject change request</h3><div class="msub">' + esc(req.by) + ' — ' + esc(niceDay(req.day)) + '</div>' +
      '<div class="body"><label class="dr-label" for="drNote">Reason <span>(shown to ' + esc(req.by) + ')</span></label>' +
      '<textarea id="drNote" class="dr-text" rows="3" maxlength="1000"></textarea></div>' +
      '<div class="actions"><button class="btn ghost" id="drCancel">Back</button><button class="btn danger" id="drDoReject">Reject</button></div>');
    document.getElementById('drCancel').onclick = openPanel;
    document.getElementById('drDoReject').onclick = function () {
      req.status = 'rejected';
      req.note = document.getElementById('drNote').value.trim().slice(0, 1000);
      req.decidedAt = new Date().toISOString();
      req.decidedBy = who();
      ORIG.save(); render(); openPanel();
      toast('Request rejected', 'ok');
    };
  }

  function withdraw(req) {
    if (!confirm('Withdraw this change request?')) return;
    req.status = 'withdrawn';
    req.decidedAt = new Date().toISOString();
    ORIG.save(); render(); openPanel();
  }

  /* ------------------------------------------------------------------ requests panel */
  var STATUS = { pending: ['⏳ Waiting for Admin', 'p'], approved: ['✔ Approved', 'a'], rejected: ['✖ Rejected', 'r'], withdrawn: ['Withdrawn', 'w'] };
  function visible() {
    var list = requests().slice().reverse();
    return isAdmin() ? list : list.filter(function (r) { return me && r.byUser === me.username; });
  }
  function openPanel(onlyDay) {
    var list = visible().filter(function (r) { return !onlyDay || r.day === onlyDay; });
    var pending = list.filter(function (r) { return r.status === 'pending'; });
    var done = list.filter(function (r) { return r.status !== 'pending'; }).slice(0, 30);
    function card(r) {
      var st = STATUS[r.status] || [r.status, 'w'];
      var mine = me && r.byUser === me.username;
      return '<div class="dr-card" data-id="' + esc(r.id) + '"><div class="dr-head"><b>' + esc(niceDay(r.day)) + '</b>' +
        '<span class="dr-st dr-' + st[1] + '">' + st[0] + '</span><span class="dr-meta">' + esc(r.by) + ' · ' + esc(when(r.at)) + '</span></div>' +
        '<div class="dr-reason">“' + esc(r.reason || '') + '”</div>' +
        changesTable(r, r.status === 'pending') +
        (r.status !== 'pending' && r.decidedBy ? '<div class="dr-meta">' + (r.status === 'withdrawn' ? 'Withdrawn' : 'Decided by ' + esc(r.decidedBy)) + ' · ' + esc(when(r.decidedAt)) + (r.note ? ' — “' + esc(r.note) + '”' : '') + '</div>' : '') +
        (r.status === 'pending' && isAdmin() ? '<div class="dr-btns"><button class="btn danger sm" data-act="reject">✖ Reject</button><button class="btn primary sm" data-act="approve">✔ Approve</button></div>' : '') +
        (r.status === 'pending' && canRequest() && mine ? '<div class="dr-btns"><button class="btn ghost sm" data-act="withdraw">Withdraw</button></div>' : '') +
        '</div>';
    }
    showModal('<h3>' + (isAdmin() ? 'Day change requests' : 'My change requests') + (onlyDay ? ' — ' + esc(niceDay(onlyDay)) : '') + '</h3>' +
      '<div class="msub">' + (isAdmin() ? 'The Store Keeper or Chef asks to change a day that was already confirmed. Approving writes the new figures into the day.' : 'Changes you asked for on confirmed days, and the Admin’s answer.') + '</div>' +
      '<div class="body dr-list">' +
      (pending.length ? '<div class="dr-sec">Waiting (' + pending.length + ')</div>' + pending.map(card).join('') : '<p class="dr-empty">No requests waiting.</p>') +
      (done.length ? '<div class="dr-sec">Decided</div>' + done.map(card).join('') : '') +
      '</div><div class="actions"><button class="btn primary" id="drClose">Close</button></div>');
    document.getElementById('drClose').onclick = closeModal;
    document.querySelectorAll('.dr-card [data-act]').forEach(function (b) {
      b.onclick = function () {
        var id = b.closest('.dr-card').getAttribute('data-id');
        var r = requests().find(function (x) { return x.id === id; });
        if (!r || r.status !== 'pending') { toast('This request was already decided', 'warn'); openPanel(onlyDay); return; }
        var act = b.getAttribute('data-act');
        if (act === 'withdraw') withdraw(r); else decide(r, act === 'approve');
      };
    });
    // the person has now seen the answers to their requests
    if (!isAdmin() && canEdit()) {
      var unseen = requests().filter(function (r) { return me && r.byUser === me.username && r.status !== 'pending' && r.seen !== true; });
      if (unseen.length) { unseen.forEach(function (r) { r.seen = true; }); ORIG.save(); updateBadge(); }
    }
  }

  /* ------------------------------------------------------------------ screen */
  function afterDraw() {
    if (state.view !== 'daily') return;
    var card = document.querySelector('#content .tablecard');
    if (!card) return;
    var bar = document.getElementById('drBar');
    if (!bar) { bar = document.createElement('div'); bar.id = 'drBar'; card.parentNode.insertBefore(bar, card); }
    var key = keyOf(state.month, state.day);
    var lock = lockOf(state.month, state.day), st = stateOf(key), r = reviewOf(key);
    var drafting = inDraft(state.month, state.day);
    var name = esc(niceDay(key));
    var waiting = requests().filter(function (q) { return q.day === key && q.status === 'pending' && (isAdmin() || (me && q.byUser === me.username)); }).length;
    var edits = r ? roundEdits(r, r.round) : [];
    var chips = (waiting ? '<button class="dr-chip dr-p" data-do="waiting">⏳ ' + waiting + ' change request' + (waiting > 1 ? 's' : '') + ' waiting</button>' : '') +
      (r ? '<button class="dr-chip ' + (edits.length ? 'dr-c' : 'dr-w') + '" data-do="history">' + (edits.length ? '✏️ ' + edits.length + ' amount' + (edits.length > 1 ? 's' : '') + ' changed' : '🕘 History') + '</button>' : '');
    function button(act, kind, label) { return '<button class="btn ' + kind + ' sm" data-do="' + act + '">' + label + '</button>'; }
    function show(cls, ic, title, text, buttons) {
      bar.className = 'dr-bar ' + cls;
      bar.innerHTML = '<span class="dr-ic">' + ic + '</span><div class="dr-txt"><b>' + title + '</b>' + text + '</div>' + (drafting ? '' : chips) + (buttons || '');
    }
    function line(text) { return '<span>' + text + '</span>'; }

    if (drafting) {
      var n = draftChanges().length;
      show('dr-draft', '✏️', 'Change request for ' + name, line('Edit the figures below. Nothing is saved until an Admin approves. ' + n + ' figure' + (n !== 1 ? 's' : '') + ' changed.'),
        button('cancelDraft', 'ghost', 'Cancel') + '<button class="btn primary sm" data-do="send"' + (n ? '' : ' disabled') + '>Send to Admin…</button>');
    } else if (st === 'confirmed') {
      show('dr-locked', '🔒', name + ' is confirmed', line(byWhen(lock) + (isAdmin() ? ' · as Admin, your changes here are saved directly.' : canRequest() ? ' · to correct something, request a change.' : '')),
        (canRequest() ? button('request', 'primary', '✏️ Request a change') : '') + (isAdmin() ? button('unlock', 'ghost', '🔓 Unlock day') : ''));
    } else if (st === 'submitted') {
      show('dr-wait', '👨‍🍳', name + ': waiting for the Executive Chef', line('Sent ' + byWhen(lastLog(r, 'sent')) +
        (canApprove() ? ' · check the amounts and change any that are wrong, then confirm or return the day.' : role === 'operator' ? ' · you cannot change the amounts while the day waits.' : '')),
        canApprove() ? button('return', 'ghost', '↩ Return') + button('confirm', 'primary', '✔ Approve &amp; confirm') : '');
    } else {
      var can = role === 'operator' || isAdmin();
      var buttons = can ? button('submit', isAdmin() ? 'ghost' : 'primary', '📤 Send to Chef' + (st === 'returned' ? ' again' : '')) + (isAdmin() ? button('confirm', 'primary', '✔ Confirm day') : '') : '';
      if (st === 'returned') {
        show('dr-back', '↩', name + ' was returned to the Store Keeper', (r.note ? '<span class="dr-reason">“' + esc(r.note) + '”</span>' : '') +
          line(can ? 'Correct the amounts, then send the day again.' : 'The Store Keeper corrects it and sends it again.'), buttons);
      } else {
        show('dr-open', '📝', name + ': not sent yet', line(can ? 'When the entry for this day is finished, send it to the Executive Chef.' : 'The Store Keeper is still entering this day.'), buttons);
      }
    }
    var actions = {
      waiting: function () { openPanel(key); }, history: function () { openHistory(key); },
      cancelDraft: function () { dropDraft(false); window.drawDaily(); }, send: sendDraft, request: startDraft,
      unlock: unlockDay, 'return': returnDay, confirm: confirmDay, submit: sendDay
    };
    bar.onclick = function (e) {
      var b = e.target.closest('[data-do]');
      if (b && !b.disabled) actions[b.getAttribute('data-do')]();
    };

    // amounts are read-only when this person may not change them
    var locked = !drafting && !isAdmin() && (isChef() ? st !== 'submitted' : st === 'confirmed' || st === 'submitted');
    var changed = {};
    if (!drafting) edits.forEach(function (e) { changed[e.s === 'received' ? 'r ' + e.i : 'c ' + e.i + '|' + e.g] = e; });
    document.querySelectorAll('#dTable .dr-was').forEach(function (x) { x.remove(); });
    document.querySelectorAll('#dTable input').forEach(function (inp) {
      inp.disabled = locked;
      inp.classList.toggle('dr-ro', locked);
      // an amount changed after the day was sent: show what was sent
      var e = changed[inp.dataset.recv !== undefined ? 'r ' + inp.dataset.recv : 'c ' + inp.dataset.q];
      var mark = !!e && (Number(inp.value) || 0) === e.to;
      inp.classList.toggle('dr-edited', mark);
      if (!mark) { inp.removeAttribute('title'); return; }
      inp.title = 'Sent: ' + qty(e.from) + '. Changed by ' + (e.by || '') + ', ' + when(e.at);
      var was = document.createElement('span');
      was.className = 'dr-was';
      was.textContent = 'sent ' + qty(e.from);
      inp.parentNode.appendChild(was);
    });
    var clear = document.getElementById('clearDay');
    if (clear) clear.style.display = locked || isChef() ? 'none' : '';
  }

  /** Marks each day's state in the day picker. */
  var DAY_MARK = { confirmed: '  ✔ confirmed', submitted: '  ⏳ waiting for Chef', returned: '  ↩ returned' };
  function markDayOptions() {
    var pick = document.getElementById('dayPick');
    if (!pick) return;
    Array.prototype.forEach.call(pick.options, function (o) {
      o.textContent = 'Day ' + o.value + (DAY_MARK[stateOf(keyOf(state.month, o.value))] || '');
    });
  }
  function ensureNav() {
    if (document.getElementById('drNav')) return;
    var nav = document.getElementById('nav');
    var daily = nav && nav.querySelector('a[data-view="daily"]');
    if (!daily) return;
    function add(id, label, badge, open) {
      var a = document.createElement('a');
      a.id = id;
      a.innerHTML = label + ' <span class="nav-badge hide" id="' + badge + '">0</span>';
      a.onclick = function () {
        document.getElementById('side').classList.remove('open');
        document.getElementById('scrim').classList.remove('show');
        open();
      };
      nav.insertBefore(a, daily.nextSibling);
    }
    add('drNav', '<span class="ic">📝</span> Change requests', 'drBadge', function () { openPanel(); });
    add('drNavA', '<span class="ic">👨‍🍳</span> Chef approval', 'drBadgeA', openApprovals);
    if (!isChef()) return;
    // the Chef does not see the screens they cannot use, or a heading with nothing under it
    document.body.classList.add('dr-chef');
    var heading = null, visible = 0;
    Array.prototype.slice.call(nav.children).concat(null).forEach(function (x) {
      if (!x || x.classList.contains('lbl')) {
        if (heading && !visible) heading.style.display = 'none';
        heading = x; visible = 0;
      } else if (NOT_FOR_CHEF.indexOf(x.dataset.view) >= 0) x.style.display = 'none';
      else visible++;
    });
  }
  function badge(id, n) {
    var b = document.getElementById(id);
    if (!b) return;
    b.textContent = n;
    b.classList.toggle('hide', !n);
  }
  function updateBadge() {
    ensureNav();
    badge('drBadge', isAdmin()
      ? requests().filter(function (r) { return r.status === 'pending'; }).length
      : requests().filter(function (r) { return me && r.byUser === me.username && (r.status === 'pending' || (r.status !== 'withdrawn' && r.seen !== true)); }).length);
    badge('drBadgeA', canApprove() ? daysWith('submitted').length : role === 'operator' ? daysWith('returned').length : 0);
  }
  /** Tells people about days sent, returned and confirmed by others. */
  function noticeDays() {
    // a moment later, so the general "Updated by" message does not cover it
    function tell(text) { setTimeout(function () { window.GESPortal.toast(text, 7000); }, 100); }
    var now = {};
    Object.keys(reviews()).forEach(function (k) { now[k] = stateOf(k) + ' ' + (reviews()[k].round || 0); });
    if (lastDays) {
      Object.keys(now).forEach(function (k) {
        if (now[k] === lastDays[k] || (lastDays[k] || '').split(' ')[0] === stateOf(k)) return;
        var st = stateOf(k), log = reviews()[k].log, last = Array.isArray(log) ? log[log.length - 1] : null;
        if (!last || !me || last.byUser === me.username) return;
        if (st === 'submitted' && canApprove()) tell(niceDay(k) + ' is waiting for your approval (sent by ' + last.by + ')', 7000);
        if (st === 'returned' && role === 'operator') tell(niceDay(k) + (last.what === 'unlocked' ? ' was unlocked by ' : ' was returned by ') + last.by);
        if (st === 'confirmed' && role === 'operator') tell(niceDay(k) + ' was confirmed by ' + last.by);
      });
    }
    lastDays = now;
  }  /** Tells people about new requests (Admin) and answers to their own (Store Keeper, Chef). */
  function noticeChanges() {
    var now = {};
    requests().forEach(function (r) { now[r.id] = r.status; });
    if (lastStatus) {
      requests().forEach(function (r) {
        var before = lastStatus[r.id];
        if (isAdmin() && !before && r.status === 'pending' && me && r.byUser !== me.username) toast('New change request from ' + r.by + ' — ' + niceDay(r.day));
        if (!isAdmin() && me && r.byUser === me.username && before === 'pending' && (r.status === 'approved' || r.status === 'rejected')) {
          toast('Your change request for ' + niceDay(r.day) + ' was ' + r.status, r.status === 'approved' ? 'ok' : 'warn');
        }
      });
    }
    lastStatus = now;
  }

  function addStyles() {
    var css = document.createElement('style');
    css.textContent = [
      '.dr-bar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;border-radius:12px;padding:10px 14px;margin:0 0 12px;border:1px solid var(--line);background:var(--card);box-shadow:var(--shadow)}',
      '.dr-bar .dr-ic{font-size:20px}',
      '.dr-bar .dr-txt{flex:1;min-width:200px;display:flex;flex-direction:column}',
      '.dr-bar .dr-txt span{color:var(--muted);font-size:12.5px}',
      '.dr-open{border-color:#f3d7b5;background:var(--accent-soft)}',
      '.dr-locked{border-color:#b9dccb;background:var(--good-soft)}',
      '.dr-wait{border-color:#9dbfe3;background:var(--blue-soft)}',
      '.dr-back{border-color:#f0b9a8;background:var(--warn-soft)}',
      '.dr-bar .dr-reason{font-style:italic;color:inherit;margin:2px 0}',
      '.dr-c{background:#fde68a;color:#78350f}',
      'button.dr-chip{border:0;font-family:inherit;cursor:pointer;min-height:32px}',
      'input.dr-edited{border-color:#d97706!important;background:#fef3c7!important;color:#78350f!important;font-weight:700}',
      '.dr-was{display:block;font-size:10.5px;line-height:1.3;color:#92400e;white-space:nowrap;text-align:center}',
      '.dr-step{margin:0 0 7px}',
      '.dr-row{display:flex;align-items:center;gap:12px}.dr-row .dr-txt{flex:1;min-width:0;display:flex;flex-direction:column}.dr-row .dr-txt span{color:var(--muted);font-size:12.5px;overflow-wrap:anywhere}',
      '#drNavA{cursor:pointer}',
      '.dr-chef [data-open],.dr-chef [data-lim],.dr-chef [data-per]{pointer-events:none;background:#f3f2ee!important;color:var(--muted)!important}',
      // a long category list made the page, and so every pop-up window, wider than a phone
      '.controls .sel,.controls .dt{max-width:100%;min-width:0}',
      '@media(max-width:700px){#dTable th:nth-child(2),#dTable th:nth-child(3),#dTable tr[data-id] td:nth-child(2),#dTable tr[data-id] td:nth-child(3){display:none}#dTable th,#dTable td{padding-left:7px;padding-right:7px}}',
      '@media(max-width:700px){.dr-bar .btn,.dr-bar .dr-chip{flex:1 1 auto;min-height:42px;justify-content:center}.dr-list{overflow:auto}.dr-card{overflow-x:auto}}',
      '.dr-draft{border-color:#9dbfe3;background:var(--blue-soft)}',
      '.dr-chip{border-radius:999px;padding:5px 11px;font-size:12px;font-weight:700}',
      '.dr-p{background:#fff3cd;color:#8a5a00}.dr-a{background:var(--good-soft);color:var(--good)}.dr-r{background:var(--warn-soft);color:var(--warn)}.dr-w{background:#eef0f3;color:var(--muted)}',
      'input.dr-ro{background:#f3f2ee!important;color:var(--muted)!important;cursor:not-allowed}',
      '.dr-sum{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:6px 0 10px}',
      '.dr-sum div{background:var(--paper);border:1px solid var(--line);border-radius:10px;padding:10px;text-align:center}',
      '.dr-sum b{display:block;font-size:18px}.dr-sum span{font-size:11.5px;color:var(--muted)}',
      '.dr-note{font-size:13px;color:var(--muted);margin-top:6px}.dr-note.warn{color:var(--warn)}',
      '.dr-label{display:block;font-weight:600;font-size:13px;margin:8px 0 6px}.dr-label span{color:var(--muted);font-weight:400}',
      '.dr-text{width:100%;border:1px solid var(--line);border-radius:10px;padding:9px 10px;font:inherit;resize:vertical}',
      '.dr-list{max-height:62vh;overflow:auto}',
      '.dr-sec{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);font-weight:700;margin:6px 0}',
      '.dr-card{border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:10px;background:var(--card)}',
      '.dr-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}',
      '.dr-st{border-radius:999px;padding:2px 9px;font-size:11.5px;font-weight:700}',
      '.dr-meta{color:var(--muted);font-size:12px}',
      '.dr-reason{font-style:italic;margin:2px 0 8px}',
      '.dr-btns{display:flex;justify-content:flex-end;gap:8px;margin-top:8px}',
      '.dr-table{width:100%}.dr-ref{color:var(--muted);font-size:11px}.dr-recv{color:var(--blue);font-weight:600}',
      '.dr-up{color:var(--warn)}.dr-down{color:var(--good)}.dr-warn{color:var(--warn);font-size:11px}',
      '.dr-empty{color:var(--muted)}',
      '#drNav{cursor:pointer}'
    ].join('\n');
    document.head.appendChild(css);
  }

  /* ------------------------------------------------------------------ install */
  function install() {
    ['dayCons', 'setDayCons', 'dayRecv', 'setDayRecv', 'drawDaily', 'viewDaily', 'render', 'save', 'go'].forEach(function (n) {
      if (typeof window[n] !== 'function') throw new Error('Daily Costing changed: ' + n + ' is missing');
      ORIG[n] = window[n];
    });
    // while a change request is being written, the day's figures are read from / written to the draft
    window.dayCons = function (mk, day, itemId, grpId) {
      if (inDraft(mk, day)) return ((draft.cons[itemId] || {})[grpId]) || 0;
      return ORIG.dayCons.apply(this, arguments);
    };
    window.setDayCons = function (mk, day, itemId, grpId, val) {
      if (!inDraft(mk, day)) return ORIG.setDayCons.apply(this, arguments);
      if (!isObj(draft.cons[itemId])) draft.cons[itemId] = {};
      if (val) draft.cons[itemId][grpId] = val; else delete draft.cons[itemId][grpId];
      setTimeout(afterDraw, 0);
    };
    window.dayRecv = function (mk, day, itemId) {
      if (inDraft(mk, day)) return draft.received[itemId] || 0;
      return ORIG.dayRecv.apply(this, arguments);
    };
    window.setDayRecv = function (mk, day, itemId, val) {
      if (!inDraft(mk, day)) return ORIG.setDayRecv.apply(this, arguments);
      if (val) draft.received[itemId] = val; else delete draft.received[itemId];
      setTimeout(afterDraw, 0);
    };
    window.drawDaily = function () {
      ORIG.drawDaily.apply(this, arguments);
      var key = keyOf(state.month, state.day);
      shown = { key: key, round: (reviewOf(key) || {}).round };
      afterDraw();
    };
    // outside Daily Entry the Chef changes nothing: undo it here (the server would refuse it anyway)
    window.save = function () {
      if (!isChef() || state.view === 'daily') return ORIG.save.apply(this, arguments);
      window.GESApp.undoOthers();
      setTimeout(function () { closeModal(); render(); toast('The Executive Chef can only change the amounts of a waiting day', 'warn'); }, 0);
    };
    // others changed something. Only the badges and messages: the amounts and the approval buttons are
    // redrawn together (render), so nobody approves amounts that are not on the screen
    window.GESApp.onLive = function () { if (ORIG.drawn) { updateBadge(); noticeChanges(); noticeDays(); } };
    // the server added records to our save (who changed what): show them without redrawing the table
    window.GESApp.onAdded = function (ops) {
      updateBadge(); markDayOptions(); noticeDays();
      if (state.view !== 'daily') return;
      if (ops.some(function (o) { return o.p[2] === 'round'; })) window.drawDaily();
      else if (upToDate()) afterDraw(); // otherwise the list is older than the approval buttons would be: wait for render()
    };
    window.viewDaily = function () {
      if (draft && (draft.mk !== state.month || String(draft.day) !== String(state.day))) dropDraft(true);
      ORIG.viewDaily.apply(this, arguments);
      markDayOptions();
    };
    window.render = function () {
      if (isChef() && NOT_FOR_CHEF.indexOf(state.view) >= 0) { ORIG.go('daily'); return; }
      if (draft && state.view !== 'daily') dropDraft(true);
      // the Admin unlocked the day, or approved meanwhile: the draft is no longer needed
      if (draft && !lockOf(draft.mk, draft.day)) dropDraft(true);
      ORIG.render.apply(this, arguments);
      ORIG.drawn = true;
      updateBadge();
      noticeChanges();
      noticeDays();
    };
  }

  window.GESApp.ready.then(function (r) {
    me = r.me; role = r.role;
  });
  document.addEventListener('DOMContentLoaded', function () {
    try { install(); addStyles(); }
    catch (e) { console.error(e); window.GESPortal && window.GESPortal.notice('drfail', 'Day confirmation could not start: ' + e.message, { kind: 'error' }); }
  });
})();
