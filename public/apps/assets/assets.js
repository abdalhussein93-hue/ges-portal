/*
 * Assets - the page. The rules are in /shared/assets-core.js (GESAssets), the files in assets-print.js.
 * Every change is a step on the server (/api/assets/...); the page only shows and asks.
 */
(function () {
  'use strict';
  var A = window.GESAssets, F = window.GESAssetPrint, P = window.GVCPatch, Portal = window.GESPortal, Page = window.GESMenuPage, esc = Portal.esc;
  var ask = Page.ask, tell = Page.tell, plural = Page.plural;
  var XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', PDF = 'application/pdf';
  var SHOW = 300;
  function $(id) { return document.getElementById(id); }

  var D = null, me = null, role = 'viewer', ST = {};
  var S = { tab: 'home', list: '', status: '', q: '', show: SHOW, working: false, docKind: '', docQ: '',
    move: null, labels: { list: '', q: '', picked: {}, paper: 'a4' } };
  var canEdit = function () { return role === 'operator' || role === 'admin'; };
  var isAdmin = function () { return role === 'admin'; };
  var fmt = function (n) { return n === null || n === undefined || n === '' ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 3 }); };
  var today = function () { return Page.today(); };
  function list(o) { return Object.keys(o || {}).map(function (id) { return { id: id, v: o[id] }; }); }
  function items() { return (D && D.items) || {}; }
  function lists() { return (D && D.lists) || {}; }
  function listName(id) { return (lists()[id] || {}).name || ''; }
  function button(attr, label, cls) { return '<button type="button" class="btn ' + (cls || '') + '" ' + attr + '>' + label + '</button>'; }
  function page(html) { $('page').innerHTML = html; }
  function opt(value, label, on) { return '<option value="' + esc(value) + '"' + (on ? ' selected' : '') + '>' + esc(label) + '</option>'; }
  function isEmpty() { return !list(items()).length; }

  // ------------------------------------------------------------------ data and the server
  var engine = window.GESBridge.create('assets', {
    getLive: function () { return D || {}; },
    applyLive: function (ops) { if (!D) D = {}; P.apply(D, ops); },
    rerender: function () { draw(); },
    isBusy: function () { return Page.dialog.open || S.working || typing(); }
  });
  function typing() { var a = document.activeElement; return !!(a && $('page').contains(a) && a.matches('input:not([type=search]):not([type=checkbox]),select,textarea')); }
  var server = Page.steps('/api/assets/', engine, { state: S, draw: function () { draw(); } });
  var step = server.step;

  engine.ready.then(function (r) {
    me = r.me; role = r.role || 'viewer'; D = r.doc || null;
    $('who').textContent = 'Global Village · ' + (me.name || me.username) + ' · ' + Portal.roleLabel('assets', role);
    if (isEmpty() && isAdmin()) S.tab = 'import';
    $('app').hidden = false;
    draw();
    openFromAddress();
    window.addEventListener('hashchange', openFromAddress);
    window.addEventListener('beforeunload', function (e) { if (S.move && S.move.lines.length) { e.preventDefault(); e.returnValue = ''; } });
  }, function (e) { if (e && e.status) tell('Assets could not be opened', e.message); });

  /** A QR label opens /assets/#a=GES-KUT-001: show that asset. */
  function openFromAddress() {
    var tag = A.tagFromCode(location.hash);
    if (!tag || !/[#&]a=/.test(location.hash)) return;
    history.replaceState(null, '', location.pathname + location.search);
    var hit = A.findTag(D, tag);
    if (hit) showItem(hit.id); else tell('Not in the register', 'There is no asset with the ID ' + tag + '.');
  }

  // ------------------------------------------------------------------ drawing
  function drawTabs() {
    var tab = function (id, label, n) { return '<button type="button" data-tab="' + id + '"' + (S.tab === id ? ' class="on" aria-current="page"' : '') + '>' + label + (n ? '<span class="n">' + n + '</span>' : '') + '</button>'; };
    var check = ST.__totals ? ST.__totals.all.check : 0;
    $('tabs').innerHTML = tab('home', 'Home') + tab('register', 'Register', check) + tab('moves', 'Movements') + tab('labels', 'Labels') + tab('scan', 'Scan') +
      (isAdmin() ? tab('setup', 'Setup') + tab('import', 'Import') : '');
  }
  function draw() {
    if (!me) return;
    ST = A.stock(D || {});
    ST.__totals = A.totals(D || {}, ST);
    if (S.tab !== 'scan') stopScanner();
    drawTabs();
    var box = document.querySelector('.table'), at = box ? box.scrollTop : 0;
    ({ home: drawHome, register: drawRegister, moves: drawMoves, labels: drawLabels, scan: drawScan, setup: drawSetup, import: drawImport })[S.tab]();
    box = document.querySelector('.table');
    if (box && at) box.scrollTop = at;
  }
  function show(tab, change) { S.tab = tab; Object.assign(S, change || {}); S.show = SHOW; draw(); window.scrollTo(0, 0); }
  $('tabs').onclick = function (e) { var b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); };
  function statusClass(s) {
    return s === 'In Stock' ? 'ok' : s === 'Partially Moved' || s === 'Partly Damaged' ? 'part' : s === 'Fully Moved' || s === 'Zero qty' ? 'out' : s === 'Retired' ? 'off' : s === 'Qty missing' ? 'warn' : s.charAt(0) === '⚠' ? 'bad' : '';
  }
  function status(id) { var s = ST[id] ? ST[id].status : ''; return '<span class="st ' + statusClass(s) + '">' + esc(s) + '</span>'; }

  // ------------------------------------------------------------------ home
  function drawHome() {
    var t = ST.__totals.all;
    if (isEmpty()) {
      page('<div class="empty-page"><b>The asset register is empty</b>' + (isAdmin() ? 'Bring in the Excel register once on the Import page; from then on this page is the register.' + '<br>' + button('data-tab-go="import"', 'Import the Excel register', 'main') : 'An Admin brings in the Excel register first.') + '</div>');
      return;
    }
    var kpi = function (n, label, go, cls) { return '<button type="button" class="kpi ' + (cls || '') + '" data-go=\'' + JSON.stringify(go) + '\'><b>' + fmt(n) + '</b><span>' + label + '</span></button>'; };
    var h = '<div class="kpis">' + kpi(t.items, 'Assets', { status: '' }) + kpi(t.qty, 'Current quantity', { status: '' }, 'good') + kpi(t.transferred, 'Transferred', { status: 'moved' }) +
      kpi(t.damaged, 'Damaged', { status: 'damaged' }) + kpi(t.received, 'Received', { status: '' }) + kpi(t.check, '⚠ To check', { status: 'check' }, t.check ? 'warn' : 'good') + '</div>';
    h += '<div class="quick">' + button('data-tab-go="scan"', '⌁ Scan a label', 'scan') +
      (canEdit() ? button('data-new="transfer"', '⇄ New transfer') + button('data-new="receive"', '⤓ Receiving') + button('data-new="damage"', '⚠ Report damage') + button('data-do="add"', '+ Add an asset') : '') +
      button('data-tab-go="labels"', '▦ Print labels') + '</div>';
    var groups = (D.groups || []).slice();
    list(lists()).forEach(function (l) { if (groups.indexOf(l.v.group) < 0) groups.push(l.v.group); });
    groups.forEach(function (g, gi) {
      var here = list(lists()).filter(function (l) { return l.v.group === g && !l.v.off; });
      if (!here.length) return;
      h += '<section class="group"><h2>' + esc(g) + '</h2><div class="lists">' + here.map(function (l) {
        var x = ST.__totals[l.id] || { items: 0, qty: 0, check: 0, transferred: 0 };
        return '<button type="button" class="list-card g' + (gi % 6) + '" data-list="' + l.id + '">' + (x.check ? '<span class="check">⚠ ' + x.check + '</span>' : '') +
          '<b>' + esc(l.v.name) + '</b><small>GES-' + esc(l.v.code) + '</small><div class="nums"><span><em>' + fmt(x.items) + '</em> assets</span><span><em>' + fmt(x.qty) + '</em> in stock</span>' +
          (x.transferred ? '<span><em>' + fmt(x.transferred) + '</em> moved</span>' : '') + '</div></button>';
      }).join('') + '</div></section>';
    });
    page(h);
  }

  // ------------------------------------------------------------------ the register
  var STATUS_FILTERS = [['', 'Every status'], ['check', '⚠ To check'], ['In Stock', 'In Stock'], ['moved', 'Moved (part or all)'], ['damaged', 'Damaged (part)'], ['Fully Moved', 'Fully Moved'], ['Zero qty', 'Zero qty'], ['Qty missing', 'Qty missing'], ['Retired', 'Retired']];
  function rowsOfRegister() {
    var q = A.same(S.q);
    return list(items()).filter(function (x) {
      var it = x.v, s = ST[x.id];
      if (S.list && it.list !== S.list) return false;
      if (S.status === 'Retired') { if (!it.off) return false; } else if (it.off) return false;
      if (S.status === 'check' && !s.check) return false;
      if (S.status === 'moved' && !s.transferred) return false;
      if (S.status === 'damaged' && !s.damaged) return false;
      if (S.status && ['check', 'moved', 'damaged', 'Retired'].indexOf(S.status) < 0 && s.status !== S.status) return false;
      return !q || A.same([it.tag, it.desc, it.make, it.serial, it.loc, it.regLoc, it.custodian, it.remarks].join(' ')).indexOf(q) >= 0;
    }).sort(function (a, b) {
      var la = listName(a.v.list), lb = listName(b.v.list);
      return la < lb ? -1 : la > lb ? 1 : a.v.tag < b.v.tag ? -1 : a.v.tag > b.v.tag ? 1 : 0;
    });
  }
  function listSelect(attr, value, all) {
    return '<select ' + attr + '>' + (all ? opt('', all, !value) : '') + list(lists()).filter(function (l) { return !l.v.off || l.id === value; })
      .sort(function (a, b) { return a.v.name < b.v.name ? -1 : 1; }).map(function (l) { return opt(l.id, l.v.name + ' (' + l.v.code + ')', l.id === value); }).join('') + '</select>';
  }
  function drawRegister() {
    var rows = rowsOfRegister(), shown = rows.slice(0, S.show);
    var h = '<div class="filters">' + listSelect('data-f="list" aria-label="List"', S.list, 'Every list') +
      '<select data-f="status" aria-label="Status">' + STATUS_FILTERS.map(function (f) { return opt(f[0], f[1], f[0] === S.status); }).join('') + '</select>' +
      '<input type="search" class="search" data-f="q" placeholder="Search ID, description, serial, location…" aria-label="Search" value="' + esc(S.q) + '">' +
      '<span class="hint">' + plural(rows.length, 'asset') + '</span>' +
      '<span class="push" style="margin-left:auto;display:flex;gap:8px">' + (canEdit() ? button('data-do="add"', '+ Add an asset', 'main') : '') + '</span></div>';
    if (!rows.length) { page(h + '<div class="empty-page"><b>No assets</b>' + (isEmpty() ? 'The register is empty.' : 'Nothing matches the search.') + '</div>'); return; }
    h += '<div class="table"><table><thead><tr><th>Asset ID</th><th>Description</th><th class="hide-m">List</th><th class="hide-m">Location</th><th class="r hide-m">In</th><th class="r hide-m">Moved</th><th class="r hide-m">Damaged</th><th class="r">Current</th><th>Status</th></tr></thead><tbody>' +
      shown.map(function (x) {
        var it = x.v, s = ST[x.id];
        return '<tr data-item="' + x.id + '"' + (it.off ? ' class="off"' : '') + '><td class="tagc">' + esc(it.tag || '—') + '</td><td>' + esc(it.desc) + (it.make || it.serial ? '<small>' + esc([it.make, it.serial && 'S/N ' + it.serial].filter(Boolean).join(' · ')) + '</small>' : '') + '</td>' +
          '<td class="hide-m">' + esc(listName(it.list)) + '</td><td class="hide-m">' + esc(it.loc || it.regLoc || '') + '</td><td class="r hide-m">' + fmt(s.in) + '</td><td class="r hide-m">' + (s.transferred ? fmt(s.transferred) : '') + '</td>' +
          '<td class="r hide-m">' + (s.damaged ? fmt(s.damaged) : '') + '</td><td class="r"><b>' + fmt(s.current) + '</b></td><td>' + status(x.id) + '</td></tr>';
      }).join('') + '</tbody></table>' + (rows.length > shown.length ? '<div class="more">' + button('data-do="more"', 'Show ' + Math.min(SHOW, rows.length - shown.length) + ' more of ' + (rows.length - shown.length)) + '</div>' : '') + '</div>';
    page(h);
  }

  // ------------------------------------------------------------------ one asset
  function qrSvg(text, size) {
    var q = F.qrOf(text), n = q.size + 4, d = '';
    for (var r = 0; r < q.size; r++) for (var c = 0; c < q.size; c++) if (q.dark(r, c)) d += 'M' + (c + 2) + ' ' + (r + 2) + 'h1v1h-1z';
    return '<svg class="qr" viewBox="0 0 ' + n + ' ' + n + '" width="' + size + '" height="' + size + '" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="' + n + '" height="' + n + '" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
  }
  function barSvg(text) {
    var w = A.code128(text), total = w.reduce(function (s, k) { return s + k; }, 0) + 20, x = 10, d = '';
    w.forEach(function (k, i) { if (i % 2 === 0) d += 'M' + x + ' 0h' + k + 'v30h-' + k + 'z'; x += k; });
    return '<svg class="b" viewBox="0 0 ' + total + ' 30" preserveAspectRatio="none" role="img" aria-label="Barcode"><path d="' + d + '" fill="#000"/></svg>';
  }
  function address() { return location.origin + '/assets/#a='; }
  function moveText(m) {
    var K = A.KINDS[m.k];
    return m.k === 'transfer' ? 'Transferred ' + fmt(m.qty) + ' to ' + m.party : m.k === 'receive' ? 'Received ' + fmt(m.qty) + ' from ' + m.party : 'Damaged ' + fmt(m.qty) + ' · ' + m.type + (m.action ? ' → ' + m.action : '') + (K ? '' : '');
  }
  function showItem(id) {
    var it = items()[id];
    if (!it) return;
    var s = ST[id] || A.stock(D)[id], moves = list(D.moves).filter(function (x) { return x.v.item === id; })
      .sort(function (a, b) { return a.v.date > b.v.date ? -1 : a.v.date < b.v.date ? 1 : (Number(b.id.slice(1)) - Number(a.id.slice(1))); });
    var facts = A.FIELDS.filter(function (f) { return f[0] !== 'desc' && it[f[0]] !== '' && it[f[0]] !== null && it[f[0]] !== undefined; })
      .map(function (f) { return '<div><small>' + esc(f[1]) + '</small><span>' + esc(f[2] === 'qty' ? fmt(it[f[0]]) : it[f[0]]) + '</span></div>'; }).join('');
    var h = '<div class="asset-head">' + (it.tag ? qrSvg(address() + encodeURIComponent(it.tag), 92) : '') + '<div><h3>' + esc(it.tag || 'No asset ID') + '</h3><p>' + esc(it.desc) + '</p>' + status(id) + ' <span class="tag">' + esc(listName(it.list)) + '</span></div></div>' +
      (it.off ? '<p class="warn" style="color:var(--red)"><b>Retired</b> by ' + esc(it.off.by) + ', ' + esc(Page.when(it.off.at)) + ': ' + esc(it.off.why) + '</p>' : '') +
      '<div class="nums4"><div><b>' + fmt(s.in) + '</b><span>In (register + received)</span></div><div><b>' + fmt(s.transferred) + '</b><span>Transferred</span></div><div><b>' + fmt(s.damaged) + '</b><span>Damaged</span></div><div class="cur"><b>' + fmt(s.current) + '</b><span>Current</span></div></div>' +
      '<div class="facts">' + facts + '</div>' +
      '<div class="acts" style="margin-bottom:12px">' + (canEdit() && !it.off ? button('data-act="edit"', '✎ Change') + button('data-act="transfer"', '⇄ Transfer') + button('data-act="receive"', '⤓ Receive') + button('data-act="damage"', '⚠ Damage') : '') +
      (it.tag ? button('data-act="label"', '▦ Label') : '') + (isAdmin() ? button('data-act="retire"', it.off ? 'Bring back' : 'Retire', it.off ? '' : 'bad') : '') + '</div>' +
      '<h4 style="color:var(--navy);margin-bottom:6px">History</h4>' + (moves.length ? '<ul class="timeline">' + moves.map(function (x) {
        var m = x.v;
        return '<li class="' + m.k + (m.off ? ' off' : '') + '"><b>' + esc(moveText(m)) + '</b> · ' + esc(m.date) + ' · ' + esc(A.KINDS[m.k].doc) + ' ' + esc(m.doc) +
          '<small>' + esc([m.by && A.KINDS[m.k].by + ': ' + m.by, m.to && 'Received by: ' + m.to, m.notes].filter(Boolean).join(' · ')) + '</small>' +
          '<small>Entered by ' + esc(m.added ? m.added.by + ', ' + Page.when(m.added.at) : '') + '</small>' +
          (m.off ? '<small style="color:var(--red)">Cancelled by ' + esc(m.off.by) + ': ' + esc(m.off.why) + '</small>' : isAdmin() ? '<button type="button" class="btn sm bad" data-cancel="' + x.id + '">Cancel this</button>' : '') + '</li>';
      }).join('') + '</ul>' : '<p class="hint">No transfers, receiving or damage yet.</p>') +
      (it.added ? '<p class="hint">Added by ' + esc(it.added.by) + ', ' + esc(Page.when(it.added.at)) + (it.changed ? ' · changed by ' + esc(it.changed.by) + ', ' + esc(Page.when(it.changed.at)) : '') + '</p>' : '');
    var chosen = null;
    $('dlgBody').onclick = function (e) {
      var b = e.target.closest('[data-act],[data-cancel]');
      if (!b) return;
      chosen = b.dataset.act ? { act: b.dataset.act } : { cancel: b.dataset.cancel };
      Page.dialog.close();
    };
    ask({ title: it.tag || 'Asset', html: h, wide: true, cancel: 'Close' }).then(function () {
      $('dlgBody').onclick = null;
      if (!chosen) return;
      if (chosen.cancel) return cancelMove(chosen.cancel, id);
      var a = chosen.act;
      if (a === 'edit') return editItem(id);
      if (a === 'label') { S.labels.picked = {}; S.labels.picked[id] = 1; return show('labels'); }
      if (a === 'retire') return retireItem(id);
      newMove(a, id);
    });
  }

  function choiceSelect(key, value) {
    return '<select name="' + key + '">' + opt('', '—', !value) + A.CHOICES[key].map(function (c) { return opt(c, c, c === value); }).join('') + '</select>';
  }
  /** Add (id empty) or change an asset. */
  function editItem(id, listId) {
    var it = id ? items()[id] : { list: listId || S.list || '' };
    var h = '<div class="form-grid"><label>List' + listSelect('name="list"' + (id && !isAdmin() ? ' disabled' : ''), it.list, id ? '' : 'Choose the list') + '</label>' +
      '<label>Asset ID<input type="text" name="tag" value="' + esc(it.tag || '') + '"' + (isAdmin() ? '' : ' readonly') + ' placeholder="Given automatically"></label>' +
      A.FIELDS.map(function (f) {
        var v = it[f[0]], key = f[0];
        if (f[2] === 'choice') return '<label>' + esc(f[1]) + choiceSelect(key, v) + '</label>';
        if (f[2] === 'note') return '<label class="wide">' + esc(f[1]) + '<textarea name="' + key + '">' + esc(v || '') + '</textarea></label>';
        if (f[2] === 'date') return '<label>' + esc(f[1]) + '<input type="date" name="' + key + '" value="' + esc(v || '') + '"></label>';
        if (f[2] === 'qty') return '<label>' + esc(f[1]) + '<input type="text" inputmode="decimal" name="' + key + '" value="' + (v === null || v === undefined ? '' : v) + '"></label>';
        return '<label' + (key === 'desc' ? ' class="wide"' : '') + '>' + esc(f[1]) + '<input type="text" name="' + key + '" maxlength="200" value="' + esc(v || '') + '"></label>';
      }).join('') + '</div>' +
      (id ? '' : '<p class="hint">The Asset ID is given by the list (GES-CODE-001, 002 …). The current quantity is counted from Qty Found (or Qty per Register) and the movements.</p>');
    ask({ title: id ? 'Change ' + it.tag : 'Add an asset', html: h, wide: true, ok: id ? 'Save' : 'Add', value: function () {
      var body = {}, form = $('dlgBody');
      form.querySelectorAll('[name]').forEach(function (el) { body[el.name] = el.value; });
      if (id) { body.id = id; body.ver = it.ver; if (!isAdmin()) delete body.list; }
      if (!body.list && !id) return '!Choose the list.';
      if (!isAdmin()) delete body.tag;
      var c = A.cleanItem(body);
      return c.problem ? '!' + c.problem : body;
    } }).then(function (body) {
      if (!body) return;
      step('item', body, function (r) { return (id ? 'Saved: ' : 'Added: ') + r.tag; }).then(function (r) { if (r && !id) showItem(r.id); });
    });
  }
  function retireItem(id) {
    var it = items()[id];
    if (it.off) { step('retire', { id: id, ver: it.ver, off: false }, 'Brought back: ' + it.tag); return; }
    ask({ title: 'Retire ' + it.tag, danger: true, ok: 'Retire', html: '<p>The asset stays in the register with its history, shown as retired. It is left out of the totals.</p><label class="field">Why<input type="text" id="why" maxlength="300"></label>',
      value: function () { var w = $('why').value.trim(); return w ? w : '!Write why.'; } })
      .then(function (why) { if (why) step('retire', { id: id, ver: it.ver, off: true, why: why }, 'Retired: ' + it.tag); });
  }
  function cancelMove(moveId, itemId) {
    var m = D.moves[moveId], it = items()[m.item] || {};
    ask({ title: 'Cancel this ' + A.KINDS[m.k].name.toLowerCase(), danger: true, ok: 'Cancel it', cancel: 'Keep it',
      html: '<p><b>' + esc(it.tag) + '</b>: ' + esc(moveText(m)) + ' (' + esc(m.doc) + ', ' + esc(m.date) + ').</p><p>It stays in the history, crossed out, and is not counted any more.</p><label class="field">Why<input type="text" id="why" maxlength="300"></label>',
      value: function () { var w = $('why').value.trim(); return w ? w : '!Write why.'; } })
      .then(function (why) { if (why) step('cancel', { id: moveId, why: why }, 'Cancelled').then(function (r) { if (r && itemId) showItem(itemId); }); else if (itemId) showItem(itemId); });
  }

  // ------------------------------------------------------------------ movements
  function newMove(kind, itemId) {
    if (!S.move || S.move.k !== kind || !S.move.lines.length) S.move = { k: kind, date: today(), doc: A.nextDoc(D, kind), party: '', by: me.name || '', to: '', type: '', action: '', notes: '', lines: [], list: '' };
    if (itemId && !S.move.lines.some(function (l) { return l.item === itemId; })) S.move.lines.push({ item: itemId, qty: kind === 'receive' ? '' : '1' });
    show('moves');
  }
  function docsOf() {
    var by = {};
    list(D && D.moves).forEach(function (x) {
      var m = x.v, k = m.k + '|' + A.same(m.doc);
      if (!by[k]) by[k] = { k: m.k, doc: m.doc, date: m.date, party: m.party || m.type, lines: 0, qty: 0, off: 0, by: m.by };
      if (m.off) { by[k].off++; return; }
      by[k].lines++; by[k].qty += m.qty;
      if (m.date > by[k].date) by[k].date = m.date;
    });
    return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return a.date > b.date ? -1 : a.date < b.date ? 1 : 0; });
  }
  function drawMoves() {
    var h = '';
    if (canEdit()) {
      if (!S.move) S.move = { k: 'transfer', date: today(), doc: A.nextDoc(D || {}, 'transfer'), party: '', by: me.name || '', to: '', type: '', action: '', notes: '', lines: [], list: '' };
      h += moveForm();
    }
    var q = A.same(S.docQ), docs = docsOf().filter(function (d) { return (!S.docKind || d.k === S.docKind) && (!q || A.same(d.doc + ' ' + d.party + ' ' + d.by).indexOf(q) >= 0); });
    h += '<div class="card"><h2>Documents</h2><div class="filters"><div class="pills">' + [['', 'All'], ['transfer', 'Transfers'], ['receive', 'Receiving'], ['damage', 'Damage']].map(function (k) {
      return '<button type="button" data-dockind="' + k[0] + '"' + (S.docKind === k[0] ? ' class="on"' : '') + '>' + k[1] + '</button>';
    }).join('') + '</div><input type="search" class="search" data-f="docQ" placeholder="Search number, site, name…" value="' + esc(S.docQ) + '"></div>' +
      (docs.length ? '<div class="table" style="max-height:520px"><table><thead><tr><th>Date</th><th>Kind</th><th>Number</th><th>Site / from / type</th><th class="r">Lines</th><th class="r">Qty</th><th></th></tr></thead><tbody>' +
        docs.slice(0, 400).map(function (d) {
          return '<tr data-doc="' + esc(d.k + '|' + d.doc) + '"><td>' + esc(d.date) + '</td><td>' + esc(A.KINDS[d.k].name) + '</td><td class="tagc">' + esc(d.doc || '(no number)') + '</td><td>' + esc(d.party || '') + '</td>' +
            '<td class="r">' + d.lines + (d.off ? ' <small>+' + d.off + ' cancelled</small>' : '') + '</td><td class="r">' + fmt(d.qty) + '</td><td class="r">' + (d.lines && d.doc ? button('data-note="' + esc(d.k + '|' + d.doc) + '"', 'Note PDF', 'sm') : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<p class="hint">No documents yet.</p>') + '</div>';
    page(h);
  }
  function moveForm() {
    var m = S.move, K = A.KINDS[m.k], words = D.words || A.DEFAULT, s = ST;
    var sites = list(D.sites).filter(function (x) { return !x.v.off; }).sort(function (a, b) { return a.v.name < b.v.name ? -1 : 1; });
    var field = function (label, html, wide) { return '<label' + (wide ? ' class="wide"' : '') + '>' + label + html + '</label>'; };
    var text = function (key, max) { return '<input type="text" data-m="' + key + '" maxlength="' + (max || 80) + '" value="' + esc(m[key] || '') + '">'; };
    var h = '<div class="card"><div class="bar"><h2 style="margin:0">New</h2><div class="pills kind-pills">' + Object.keys(A.KINDS).map(function (k) {
      return '<button type="button" data-kind="' + k + '"' + (m.k === k ? ' class="on ' + k + '"' : '') + '>' + A.KINDS[k].name + '</button>';
    }).join('') + '</div></div><fieldset class="part"><legend>' + K.name + ' document</legend><div class="form-grid">' +
      field('Date', '<input type="date" data-m="date" max="' + today() + '" value="' + esc(m.date) + '">') + field(K.doc, text('doc', 40));
    if (m.k === 'transfer') h += field('To Site', '<select data-m="party">' + opt('', 'Choose the site', !m.party) + sites.map(function (x) { return opt(x.v.name, x.v.name, x.v.name === m.party); }).join('') + '</select>');
    if (m.k === 'receive') h += field(K.party, text('party'));
    if (m.k === 'damage') {
      h += field('Damage Type', '<select data-m="type">' + opt('', 'Choose', !m.type) + (words.damageTypes || []).map(function (w) { return opt(w, w, w === m.type); }).join('') + '</select>') +
        field('Action', '<select data-m="action">' + opt('', 'Choose', !m.action) + (words.damageActions || []).map(function (w) { return opt(w, w, w === m.action); }).join('') + '</select>');
    }
    h += field(K.by, text('by')) + (K.to ? field(K.to, text('to')) : '') + field('Notes', text('notes', 200), true) + '</div></fieldset>';
    // the items
    var names = list(items()).filter(function (x) { return !x.v.off && x.v.tag && (!m.list || x.v.list === m.list); });
    $('itemNames').innerHTML = names.slice(0, 3000).map(function (x) { return '<option value="' + esc(x.v.tag + ' · ' + x.v.desc) + '">' + esc(fmt(ST[x.id].current) + ' in stock') + '</option>'; }).join('');
    h += '<fieldset class="part"><legend>Items</legend><div class="adder"><label class="field" style="flex:0 1 220px">List' + listSelect('data-m="list"', m.list, 'Every list') + '</label>' +
      '<label class="field">Asset (type the ID or name)<input type="text" id="pick" list="itemNames" autocomplete="off" placeholder="GES-KUT-001 or a name"></label>' +
      button('data-do="addline"', '+ Add', 'main') + button('data-do="scanadd"', '⌁ Scan to add') + '</div>';
    if (m.lines.length) {
      h += '<div class="table" style="max-height:none"><table class="lines"><thead><tr><th>Asset ID</th><th>Description</th><th class="r">In stock</th><th class="r">Qty</th><th></th></tr></thead><tbody>' + m.lines.map(function (l, i) {
        var it = items()[l.item] || {}, have = s[l.item] ? s[l.item].current : null, q = A.qtyOf(l.qty), over = K.out && q > 0 && have !== null && q > have;
        return '<tr><td class="tagc">' + esc(it.tag) + '</td><td>' + esc(it.desc) + '<small>' + esc(listName(it.list)) + '</small></td><td class="r">' + fmt(have) + '</td>' +
          '<td class="r"><input type="text" inputmode="decimal" data-line="' + i + '" value="' + esc(l.qty) + '"' + (over || (l.qty !== '' && !(q > 0)) ? ' class="bad"' : '') + ' aria-label="Quantity"></td>' +
          '<td class="r"><button type="button" class="x" data-drop="' + i + '" aria-label="Remove">×</button></td></tr>';
      }).join('') + '</tbody></table></div>';
    } else h += '<p class="hint">Add the assets of this document: choose them, or scan their labels.</p>';
    h += '<div class="bar" style="margin-top:12px"><span class="hint" id="moveProblem" style="color:var(--red)"></span><span class="push">' + (m.lines.length ? button('data-do="clearmove"', 'Clear') : '') +
      button('data-do="savemove"', 'Save', '') + button('data-do="savemove-print"', 'Save and print the note', 'main') + '</span></div></fieldset></div>';
    return h;
  }
  function addLine(id) {
    var m = S.move, it = items()[id];
    if (!it || it.off) return false;
    var line = m.lines.filter(function (l) { return l.item === id; })[0];
    if (line) line.qty = String((A.qtyOf(line.qty) || 0) + 1); else m.lines.push({ item: id, qty: '1' });
    return true;
  }
  function moveBody() {
    var m = S.move;
    return { k: m.k, date: m.date, doc: m.doc, party: m.party, by: m.by, to: m.to, type: m.type, action: m.action, notes: m.notes, lines: m.lines.map(function (l) { return { item: l.item, qty: l.qty }; }) };
  }
  function saveMove(print) {
    var body = moveBody(), c = A.cleanMoves(body, D, today(), ST);
    if (c.problem) { $('moveProblem').textContent = c.problem; return; }
    var kind = body.k, docNo = c.moves[0].doc;
    step('moves', body, function (r) { return 'Saved: ' + A.KINDS[kind].name + ' ' + r.doc + ' (' + plural(body.lines.length, 'line') + ')'; }).then(function (r) {
      if (!r) return;
      S.move = null; draw();
      if (print) printNote(kind, docNo);
    });
  }
  var logo = null;
  function getLogo() {
    if (!logo) logo = fetch('logo.png', { credentials: 'same-origin' }).then(function (r) { if (!r.ok) throw new Error('no logo'); return r.arrayBuffer(); })
      .then(function (b) { return F.readPng(new Uint8Array(b)); }).catch(function () { logo = null; return null; });
    return logo;
  }
  function printNote(kind, docNo) {
    getLogo().then(function (l) {
      var bytes = F.note(D, kind, docNo, l);
      Page.download(F.NOTES[kind].file + ' ' + docNo.replace(/[\\/:*?"<>|]+/g, '-') + '.pdf', bytes, PDF);
    }).catch(function (e) { tell('The note was not made', e.message); });
  }

  // ------------------------------------------------------------------ labels
  function drawLabels() {
    var L = S.labels, q = A.same(L.q);
    var rows = list(items()).filter(function (x) { return !x.v.off && x.v.tag && (!L.list || x.v.list === L.list) && (!q || A.same(x.v.tag + ' ' + x.v.desc + ' ' + (x.v.loc || '')).indexOf(q) >= 0); })
      .sort(function (a, b) { return a.v.tag < b.v.tag ? -1 : 1; });
    var picked = Object.keys(L.picked).filter(function (id) { return items()[id] && !items()[id].off; }), count = picked.reduce(function (n, id) { return n + (Number(L.picked[id]) || 1); }, 0);
    var first = items()[picked[0]] || (rows[0] && rows[0].v);
    var h = '<div class="card"><h2>QR labels</h2><p>Each label has a <b>QR code</b> that opens the asset from any phone camera, and a <b>barcode</b> that the Scan page reads (also on iPhone) and USB scanners. Stick it where it is easy to see.</p>' +
      (first ? '<div class="label-preview"><div class="lbl">' + qrSvg(address() + encodeURIComponent(first.tag), 88).replace('class="qr"', 'class="q"') + '<div class="t"><small>GES CAMP · ASSET</small><b>' + esc(first.tag) + '</b><span>' + esc(first.desc) + '</span><em>' + esc(listName(first.list)) + '</em></div>' + barSvg(first.tag) + '</div>' +
        '<div><p class="hint" style="margin-top:0">Label 70 × 37 mm.</p><label class="field">Paper<select data-l="paper">' + opt('a4', 'A4 sticker sheet, 3 × 8 = 24 labels (70 × 37 mm)', L.paper === 'a4') + opt('roll', 'Label printer, one 70 × 37 mm label a page', L.paper === 'roll') + '</select></label>' +
        '<div class="bar" style="margin-top:10px">' + button('data-do="printlabels"' + (count ? '' : ' disabled'), '▦ Print ' + plural(count, 'label') + ' (PDF)', 'main') + (picked.length ? button('data-do="clearlabels"', 'Clear the choice') : '') + '</div></div></div>' : '') + '</div>';
    h += '<div class="filters">' + listSelect('data-l="list" aria-label="List"', L.list, 'Every list') + '<input type="search" class="search" data-l="q" placeholder="Search ID or description…" value="' + esc(L.q) + '">' +
      button('data-do="pickall"', 'Choose all ' + rows.length + ' shown') + '<span class="hint">' + plural(picked.length, 'asset') + ' chosen</span></div>';
    h += '<div class="table"><table><thead><tr><th></th><th>Asset ID</th><th>Description</th><th class="hide-m">List</th><th class="r">Current</th><th class="r">Copies</th></tr></thead><tbody>' + rows.slice(0, S.show).map(function (x) {
      var on = !!L.picked[x.id];
      return '<tr data-pick="' + x.id + '"><td><input type="checkbox" class="chk" data-pick-box="' + x.id + '"' + (on ? ' checked' : '') + ' aria-label="Choose"></td><td class="tagc">' + esc(x.v.tag) + '</td><td>' + esc(x.v.desc) + '</td><td class="hide-m">' + esc(listName(x.v.list)) + '</td><td class="r">' + fmt(ST[x.id].current) + '</td>' +
        '<td class="r copies">' + (on ? '<input type="number" min="1" max="500" data-copies="' + x.id + '" value="' + esc(L.picked[x.id]) + '" aria-label="Copies">' : '') + '</td></tr>';
    }).join('') + '</tbody></table>' + (rows.length > S.show ? '<div class="more">' + button('data-do="more"', 'Show more') + '</div>' : '') + '</div>';
    page(h);
  }
  function printLabels() {
    var L = S.labels, picks = Object.keys(L.picked).filter(function (id) { return items()[id] && !items()[id].off; }).sort(function (a, b) { return items()[a].tag < items()[b].tag ? -1 : 1; })
      .map(function (id) { return { item: id, copies: L.picked[id] }; });
    try {
      var bytes = F.labels(D, picks, L.paper, address());
      Page.download('Asset labels - ' + today() + '.pdf', bytes, PDF);
      Portal.toast('Labels made: open the PDF and print at 100% (actual size).', 6000);
    } catch (e) { tell('The labels were not made', e.message); }
  }

  // ------------------------------------------------------------------ the scanner
  var cam = null;
  var quaggaLoad = null;
  function loadQuagga() {
    if (window.Quagga) return Promise.resolve(window.Quagga);
    if (!quaggaLoad) quaggaLoad = new Promise(function (resolve, reject) {
      var s = document.createElement('script'); s.src = 'vendor/quagga.min.js';
      s.onload = function () { resolve(window.Quagga); }; s.onerror = function () { quaggaLoad = null; reject(new Error('The barcode reader could not be loaded.')); };
      document.head.appendChild(s);
    });
    return quaggaLoad;
  }
  /**
   * Starts the camera in `box` (.camera). onItem(id) is called for every label of the register that is read;
   * codes that are not asset IDs are left out, so a wrong read never opens a wrong asset.
   */
  function startScanner(box, onItem) {
    stopScanner();
    var c = cam = { box: box, timer: null, stream: null, quagga: false, last: '', lastAt: 0, seen: '', seenAt: 0 };
    var msg = function (t) { var el = box.querySelector('.msg'); if (el) el.textContent = t; };
    var found = function (text, sure) {
      if (cam !== c) return;
      var hit = A.findTag(D, A.tagFromCode(text)), now = Date.now();
      if (!hit) return;
      if (!sure) { if (c.seen !== hit.id || now - c.seenAt > 1500) { c.seen = hit.id; c.seenAt = now; return; } } // the barcode reader must read it twice
      if (hit.id === c.last && now - c.lastAt < 2500) return;
      c.last = hit.id; c.lastAt = now;
      box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash');
      if (navigator.vibrate) navigator.vibrate(80);
      onItem(hit.id);
    };
    var fail = function (err) {
      var name = err && err.name;
      msg(name === 'NotAllowedError' ? 'The camera is blocked. Tap the lock icon next to the address, allow the Camera, then try again.' : name === 'NotFoundError' ? 'No camera was found on this device. Type the asset ID below instead.' : 'The camera could not start: ' + ((err && err.message) || err));
      stopScanner();
    };
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg('This browser cannot use the camera here. Type the asset ID below, or use Chrome / Safari.'); return; }
    msg('Starting the camera…');
    var quagga = function () {
      loadQuagga().then(function (Q) {
        if (cam !== c) return;
        Q.init({ inputStream: { name: 'Live', type: 'LiveStream', target: box.querySelector('.qview'), constraints: { facingMode: 'environment', width: { ideal: 1280 } } }, decoder: { readers: ['code_128_reader'] }, locate: true, frequency: 12 }, function (err) {
          if (err) { fail(err); return; }
          if (cam !== c) { try { Q.stop(); } catch (e) { /* stopped */ } return; }
          c.quagga = true;
          Q.onDetected(function (d) { if (d && d.codeResult) found(d.codeResult.code, false); });
          Q.start();
          msg('Point the camera at the barcode of the label.');
        });
      }, fail);
    };
    if (!('BarcodeDetector' in window)) { quagga(); return; }
    window.BarcodeDetector.getSupportedFormats().then(function (formats) {
      var use = ['qr_code', 'code_128'].filter(function (f) { return formats.indexOf(f) >= 0; });
      if (!use.length) { quagga(); return; }
      var detector = new window.BarcodeDetector({ formats: use });
      return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false }).then(function (stream) {
        if (cam !== c) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
        c.stream = stream;
        var v = box.querySelector('video'); v.hidden = false; v.srcObject = stream;
        return v.play().then(function () {
          msg('Point the camera at the QR code or the barcode of the label.');
          var busy = false;
          c.timer = setInterval(function () {
            if (busy || v.readyState < 2) return;
            busy = true;
            detector.detect(v).then(function (codes) { codes.forEach(function (x) { found(x.rawValue, true); }); }).catch(function () { }).then(function () { busy = false; });
          }, 180);
        });
      });
    }).catch(fail);
  }
  function stopScanner() {
    var c = cam;
    if (!c) return;
    cam = null;
    clearInterval(c.timer);
    if (c.stream) c.stream.getTracks().forEach(function (t) { t.stop(); });
    if (c.quagga) { try { window.Quagga.offDetected(); window.Quagga.stop(); } catch (e) { /* stopped */ } }
    var v = c.box.querySelector('video'); if (v) v.srcObject = null;
  }
  function cameraHtml() { return '<div class="camera"><video playsinline muted hidden></video><div class="qview" id="interactive"></div><div class="aim"></div><div class="msg"></div></div>'; }
  function drawScan() {
    page('<div class="scan-box">' + cameraHtml() + '<form class="manual" id="manual"><input type="text" id="typed" placeholder="Or type / scan the asset ID" autocomplete="off" autocapitalize="characters" aria-label="Asset ID"><button class="btn main">Open</button></form>' +
      '<p class="hint">Phone: allow the camera. A USB barcode scanner types into the box above. The phone\'s own camera app also opens the asset from the QR code.</p></div>');
    var box = document.querySelector('.camera');
    var run = function () { startScanner(box, function (id) { stopScanner(); showItem(id); waitDialog(function () { if (S.tab === 'scan') run(); }); }); };
    run();
    $('typed').focus();
  }
  function waitDialog(then) { var t = setInterval(function () { if (!Page.dialog.open) { clearInterval(t); then(); } }, 250); }
  /** Scans one label after another into the movement being made. */
  function scanToMove() {
    var added = 0;
    ask({ title: 'Scan to add', html: cameraHtml() + '<p class="hint" id="scanned">Scan the labels one after another; each scan adds 1.</p>', ok: 'Done', cancel: null,
      onOpen: function () {
        startScanner(document.querySelector('#dlgBody .camera'), function (id) {
          if (addLine(id)) { added++; $('scanned').textContent = 'Added ' + items()[id].tag + ' · ' + plural(added, 'scan') + ' so far.'; }
        });
      } }).then(function () { stopScanner(); draw(); });
  }

  // ------------------------------------------------------------------ Setup (Admin)
  function drawSetup() {
    var count = {};
    list(items()).forEach(function (x) { if (!x.v.off) count[x.v.list] = (count[x.v.list] || 0) + 1; });
    var ls = list(lists()).sort(function (a, b) { return (D.groups || []).indexOf(a.v.group) - (D.groups || []).indexOf(b.v.group) || (a.v.name < b.v.name ? -1 : 1); });
    var ss = list(D && D.sites).sort(function (a, b) { return a.v.name < b.v.name ? -1 : 1; });
    var words = (D && D.words) || A.DEFAULT;
    page('<div class="card"><div class="bar"><h2 style="margin:0">Lists</h2><span class="push">' + button('data-do="addlist"', '+ Add a list', 'main') + '</span></div>' +
      '<div class="table" style="max-height:420px"><table><thead><tr><th>List</th><th>ID code</th><th>Category</th><th>Group</th><th class="r">Assets</th><th></th></tr></thead><tbody>' + ls.map(function (l) {
        return '<tr data-editlist="' + l.id + '"' + (l.v.off ? ' class="off"' : '') + '><td><b>' + esc(l.v.name) + '</b>' + (l.v.off ? ' <small>hidden</small>' : '') + '</td><td class="tagc">' + esc(l.v.code) + '</td><td>' + esc(l.v.category) + '</td><td>' + esc(l.v.group) + '</td><td class="r">' + fmt(count[l.id] || 0) + '</td><td class="r">' + button('', 'Change', 'sm') + '</td></tr>';
      }).join('') + '</tbody></table></div></div>' +
      '<div class="card"><div class="bar"><h2 style="margin:0">Sites (transfers go to)</h2><span class="push">' + button('data-do="addsite"', '+ Add a site', 'main') + '</span></div>' +
      '<div class="table" style="max-height:360px"><table><thead><tr><th>Site</th><th>Notes</th><th></th></tr></thead><tbody>' + ss.map(function (s) {
        return '<tr data-editsite="' + s.id + '"' + (s.v.off ? ' class="off"' : '') + '><td><b>' + esc(s.v.name) + '</b>' + (s.v.off ? ' <small>hidden</small>' : '') + '</td><td>' + esc(s.v.notes) + '</td><td class="r">' + button('', 'Change', 'sm') + '</td></tr>';
      }).join('') + '</tbody></table></div></div>' +
      '<div class="card"><div class="bar"><h2 style="margin:0">Choices</h2><span class="push">' + button('data-do="words"', 'Change the choices') + '</span></div>' +
      '<p><b>Groups of the home page:</b> ' + esc((D && D.groups || []).join(' · ')) + '</p><p><b>Damage types:</b> ' + esc((words.damageTypes || []).join(' · ')) + '</p><p><b>Damage actions:</b> ' + esc((words.damageActions || []).join(' · ')) + '</p></div>');
  }
  function editList(id) {
    var l = id ? lists()[id] : { name: '', code: '', category: '', desc: '', group: (D.groups || [])[0] };
    var h = '<div class="form-grid"><label>Name of the list<input type="text" name="name" maxlength="60" value="' + esc(l.name) + '"></label><label>ID code (GES-<b>CODE</b>-001)<input type="text" name="code" maxlength="6" value="' + esc(l.code) + '" style="text-transform:uppercase"></label>' +
      '<label>Category<input type="text" name="category" maxlength="60" value="' + esc(l.category) + '"></label><label>Group<select name="group">' + (D.groups || []).map(function (g) { return opt(g, g, g === l.group); }).join('') + '</select></label>' +
      '<label class="wide">Description<input type="text" name="desc" maxlength="200" value="' + esc(l.desc) + '"></label>' + (id ? '<label class="opt wide" style="flex-direction:row"><input type="checkbox" name="off"' + (l.off ? ' checked' : '') + '> Hide this list (only when it has no assets)</label>' : '') + '</div>';
    ask({ title: id ? 'Change the list ' + l.name : 'Add a list', html: h, wide: true, ok: 'Save', value: function () {
      var b = { id: id || '' };
      $('dlgBody').querySelectorAll('[name]').forEach(function (el) { b[el.name] = el.type === 'checkbox' ? el.checked : el.value; });
      var c = A.cleanList(b, D, id);
      return c.problem ? '!' + c.problem : b;
    } }).then(function (b) { if (b) step('list', b, 'Saved: ' + b.name); });
  }
  function editSite(id) {
    var s = id ? D.sites[id] : { name: '', notes: '' };
    ask({ title: id ? 'Change the site' : 'Add a site', ok: 'Save', html: '<div class="form-grid"><label class="wide">Site<input type="text" name="name" maxlength="80" value="' + esc(s.name) + '"></label><label class="wide">Notes<input type="text" name="notes" maxlength="200" value="' + esc(s.notes) + '"></label>' +
      (id ? '<label class="opt wide" style="flex-direction:row"><input type="checkbox" name="off"' + (s.off ? ' checked' : '') + '> Hide it from new transfers</label>' : '') + '</div>',
      value: function () { var b = { id: id || '' }; $('dlgBody').querySelectorAll('[name]').forEach(function (el) { b[el.name] = el.type === 'checkbox' ? el.checked : el.value; }); var c = A.cleanSite(b, D, id); return c.problem ? '!' + c.problem : b; } })
      .then(function (b) { if (b) step('site', b, 'Saved: ' + b.name); });
  }
  function editWords() {
    var words = D.words || A.DEFAULT, area = function (name, v) { return '<textarea name="' + name + '" rows="7">' + esc((v || []).join('\n')) + '</textarea>'; };
    ask({ title: 'Choices', wide: true, ok: 'Save', html: '<p class="hint">One on each line.</p><div class="form-grid"><label>Groups of the home page' + area('groups', D.groups) + '</label><label>Damage types' + area('damageTypes', words.damageTypes) + '</label><label>Damage actions' + area('damageActions', words.damageActions) + '</label></div>',
      value: function () { var b = {}; $('dlgBody').querySelectorAll('textarea').forEach(function (el) { b[el.name] = el.value.split('\n'); }); return b; } })
      .then(function (b) { if (b) step('words', b, 'Saved'); });
  }

  // ------------------------------------------------------------------ Import (Admin, once)
  var reading = null;
  function drawImport() {
    if (!isEmpty()) {
      var m = list(D.moves).length;
      page('<div class="card"><h2>The register is online</h2><p>' + plural(list(items()).length, 'asset') + ', ' + plural(m, 'movement') + '. This page is now the register: changes are made here, and the Excel is downloaded at any time with ⤓ Excel at the top.</p>' +
        '<p class="hint">The Excel is brought in once only, so nothing can be counted twice.</p></div>');
      return;
    }
    page('<div class="card"><h2>Bring in the Excel register (once)</h2><p>Choose the file <b>GES Camp - Master Asset Register</b>. It is read on this computer first: you see what will be brought in, and what cannot be, before anything is saved.</p>' +
      '<label class="btn main file"><input type="file" id="regFile" accept=".xlsx"><span>Choose the Excel file…</span></label></div><div id="preview"></div>');
    $('regFile').onchange = function () { var f = this.files[0]; if (f) readRegisterFile(f); };
  }
  function readRegisterFile(file) {
    $('preview').innerHTML = '<p class="hint">Reading ' + esc(file.name) + '…</p>';
    Page.loadExcel().then(function (ExcelJS) {
      return file.arrayBuffer().then(function (b) { var book = new ExcelJS.Workbook(); return book.xlsx.load(b).then(function () { return book; }); });
    }).then(function (book) {
      var read = A.readRegister(book), built = A.buildRegister(JSON.parse(JSON.stringify(read)), {});
      reading = { file: read, name: file.name };
      var c = built.counts, p = built.problems, kinds = { transfer: 0, receive: 0, damage: 0 };
      list(built.doc.moves).forEach(function (x) { kinds[x.v.k]++; });
      $('preview').innerHTML = '<div class="card"><h2>What will be brought in</h2><div class="kpis">' +
        [[c.lists, 'lists'], [c.items, 'assets'], [kinds.transfer, 'transfers'], [kinds.receive, 'receiving'], [kinds.damage, 'damage'], [c.sites, 'sites']].map(function (k) { return '<div class="kpi"><b>' + fmt(k[0]) + '</b><span>' + k[1] + '</span></div>'; }).join('') + '</div>' +
        (p.length ? '<p class="warn">' + plural(p.length, 'line is', 'lines are') + ' left out or need a look:</p><div class="changes"><table>' + p.slice(0, 200).map(function (x) { return '<tr><td>' + esc(x.sheet) + (x.row ? ' row ' + x.row : '') + '</td><td>' + esc(x.text) + '</td></tr>'; }).join('') + '</table></div>' : '<p>Everything can be brought in.</p>') +
        (c.items ? '<div class="bar" style="margin-top:12px">' + button('data-do="import"', 'Bring in ' + plural(c.items, 'asset'), 'main') + '</div>' : '') + '</div>';
    }).catch(function (e) { $('preview').innerHTML = ''; tell('The file could not be read', e.message); });
  }
  function importNow() {
    if (!reading) return;
    ask({ title: 'Bring in the register', ok: 'Bring it in', html: '<p>The register is filled from <b>' + esc(reading.name) + '</b>. This is done once; after that the register is kept on this page.</p>' }).then(function (ok) {
      if (!ok) return;
      step('import', { file: reading.file, fileName: reading.name }).then(function (r) {
        if (!r) return;
        reading = null;
        tell('The register is online', plural(r.counts.items, 'asset') + ', ' + plural(r.counts.moves, 'movement') + ', ' + plural(r.counts.lists, 'list') + ' and ' + plural(r.counts.sites, 'site') + ' were brought in.' + (r.problems.length ? ' ' + plural(r.problems.length, 'line was', 'lines were') + ' left out or marked, as shown before.' : '')).then(function () { show('home'); });
      });
    });
  }

  // ------------------------------------------------------------------ the Excel file
  $('download').onclick = function () {
    if (isEmpty()) { tell('Nothing to download', 'The register is empty.'); return; }
    Page.loadExcel().then(function (ExcelJS) { return F.excel(ExcelJS, D).xlsx.writeBuffer(); })
      .then(function (b) { Page.download('GES Asset Register - ' + today() + '.xlsx', b, XLSX); Portal.toast('Downloaded'); }, function (e) { tell('The file was not made', e.message); });
  };

  // ------------------------------------------------------------------ what is clicked and typed
  $('page').addEventListener('click', function (e) {
    var t = e.target, b;
    if ((b = t.closest('[data-tab-go]'))) return show(b.dataset.tabGo);
    if ((b = t.closest('[data-go]'))) return show('register', Object.assign({ list: '', q: '' }, JSON.parse(b.dataset.go)));
    if ((b = t.closest('[data-list]'))) return show('register', { list: b.dataset.list, status: '', q: '' });
    if ((b = t.closest('[data-new]'))) return newMove(b.dataset.new);
    if ((b = t.closest('[data-kind]'))) { S.move = null; return newMove(b.dataset.kind); }
    if ((b = t.closest('[data-dockind]'))) { S.docKind = b.dataset.dockind; return draw(); }
    if ((b = t.closest('[data-note]'))) { var p = b.dataset.note.split('|'); return printNote(p[0], p.slice(1).join('|')); }
    if ((b = t.closest('[data-drop]'))) { S.move.lines.splice(Number(b.dataset.drop), 1); return draw(); }
    if ((b = t.closest('[data-pick-box]'))) { var id = b.dataset.pickBox; if (b.checked) S.labels.picked[id] = 1; else delete S.labels.picked[id]; return draw(); }
    if (t.closest('input,select,textarea,label')) return;
    if ((b = t.closest('[data-editlist]'))) return editList(b.dataset.editlist);
    if ((b = t.closest('[data-editsite]'))) return editSite(b.dataset.editsite);
    if ((b = t.closest('[data-item]'))) return showItem(b.dataset.item);
    if ((b = t.closest('[data-doc]'))) return showDoc(b.dataset.doc);
    if ((b = t.closest('[data-pick]'))) { var pid = b.dataset.pick; if (S.labels.picked[pid]) delete S.labels.picked[pid]; else S.labels.picked[pid] = 1; return draw(); }
    if (!(b = t.closest('[data-do]'))) return;
    var d = b.dataset.do;
    if (d === 'add') return editItem('', S.list);
    if (d === 'more') { S.show += SHOW; return draw(); }
    if (d === 'addline') {
      var v = $('pick').value, hit = A.findTag(D, v.split(' · ')[0]) || list(items()).filter(function (x) { return !x.v.off && A.same(x.v.desc) === A.same(v); }).map(function (x) { return { id: x.id }; })[0];
      if (!hit) { $('moveProblem').textContent = v ? 'No asset "' + v + '" in the register.' : 'Type or choose an asset first.'; return; }
      if (!addLine(hit.id)) { $('moveProblem').textContent = 'This asset is retired.'; return; }
      draw(); var p2 = $('pick'); if (p2) p2.focus(); return;
    }
    if (d === 'scanadd') return scanToMove();
    if (d === 'clearmove') { S.move = null; return draw(); }
    if (d === 'savemove') return saveMove(false);
    if (d === 'savemove-print') return saveMove(true);
    if (d === 'printlabels') return printLabels();
    if (d === 'clearlabels') { S.labels.picked = {}; return draw(); }
    if (d === 'pickall') {
      var L = S.labels, q = A.same(L.q);
      list(items()).forEach(function (x) { if (!x.v.off && x.v.tag && (!L.list || x.v.list === L.list) && (!q || A.same(x.v.tag + ' ' + x.v.desc + ' ' + (x.v.loc || '')).indexOf(q) >= 0)) L.picked[x.id] = L.picked[x.id] || 1; });
      return draw();
    }
    if (d === 'addlist') return editList('');
    if (d === 'addsite') return editSite('');
    if (d === 'words') return editWords();
    if (d === 'import') return importNow();
  });
  var timer = null;
  $('page').addEventListener('input', function (e) {
    var t = e.target;
    if (t.dataset.f) { S[t.dataset.f] = t.value; S.show = SHOW; clearTimeout(timer); timer = setTimeout(function () { keepFocus(draw); }, t.tagName === 'SELECT' ? 0 : 220); return; }
    if (t.dataset.l) { S.labels[t.dataset.l] = t.value; S.show = SHOW; clearTimeout(timer); timer = setTimeout(function () { keepFocus(draw); }, t.tagName === 'SELECT' ? 0 : 220); return; }
    if (t.dataset.m) { S.move[t.dataset.m] = t.value; if (t.dataset.m === 'list') draw(); return; }
    if (t.dataset.line) { S.move.lines[Number(t.dataset.line)].qty = t.value; var q = A.qtyOf(t.value), it = S.move.lines[Number(t.dataset.line)], have = ST[it.item] ? ST[it.item].current : null; t.classList.toggle('bad', t.value !== '' && (!(q > 0) || (A.KINDS[S.move.k].out && have !== null && q > have))); return; }
    if (t.dataset.copies) { S.labels.picked[t.dataset.copies] = Math.max(1, Math.min(500, Math.floor(Number(t.value) || 1))); var c = Object.keys(S.labels.picked).reduce(function (n, k) { return n + S.labels.picked[k]; }, 0), pb = document.querySelector('[data-do="printlabels"]'); if (pb) pb.textContent = '▦ Print ' + plural(c, 'label') + ' (PDF)'; }
  });
  $('page').addEventListener('change', function (e) { var t = e.target; if (t.dataset.m === 'date' || t.dataset.m === 'party') S.move[t.dataset.m] = t.value; });
  $('page').addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.id === 'pick') { e.preventDefault(); var b = document.querySelector('[data-do="addline"]'); if (b) b.click(); } });
  $('page').addEventListener('submit', function (e) {
    if (e.target.id !== 'manual') return;
    e.preventDefault();
    var v = $('typed').value, hit = A.findTag(D, A.tagFromCode(v));
    if (!hit) { Portal.toast('No asset ' + A.tagFromCode(v) + ' in the register', 4000); $('typed').select(); return; }
    $('typed').value = '';
    stopScanner(); showItem(hit.id); waitDialog(function () { if (S.tab === 'scan') draw(); });
  });
  function keepFocus(fn) {
    var a = document.activeElement, key = a && (a.dataset.f || a.dataset.l), at = a && a.selectionStart;
    fn();
    if (!key) return;
    var el = document.querySelector('[data-f="' + key + '"],[data-l="' + key + '"]');
    if (el) { el.focus(); if (el.setSelectionRange && at !== null && el.type === 'search') el.setSelectionRange(at, at); }
  }
  function showDoc(key) {
    var k = key.split('|')[0], docNo = key.slice(k.length + 1), lines = list(D.moves).filter(function (x) { return x.v.k === k && A.same(x.v.doc) === A.same(docNo); });
    var first = lines[0] && lines[0].v, chosen = null;
    if (!first) return;
    var h = '<p><b>' + esc(A.KINDS[k].name) + ' ' + esc(docNo || '(no number)') + '</b> · ' + esc(first.date) + (first.party ? ' · ' + esc(first.party) : '') + '</p><div class="table" style="max-height:50vh"><table><thead><tr><th>Asset ID</th><th>Description</th><th class="r">Qty</th><th></th></tr></thead><tbody>' +
      lines.map(function (x) {
        var it = items()[x.v.item] || {};
        return '<tr' + (x.v.off ? ' class="off"' : '') + '><td class="tagc">' + esc(it.tag) + '</td><td>' + esc(it.desc) + (x.v.off ? '<small>Cancelled: ' + esc(x.v.off.why) + '</small>' : '') + '</td><td class="r">' + fmt(x.v.qty) + '</td><td class="r">' +
          button('data-open="' + x.v.item + '"', 'Open', 'sm') + (isAdmin() && !x.v.off ? ' ' + button('data-cancel="' + x.id + '"', 'Cancel', 'sm bad') : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    $('dlgBody').onclick = function (e) { var b = e.target.closest('[data-open],[data-cancel]'); if (!b) return; chosen = b.dataset; Page.dialog.close(); };
    ask({ title: A.KINDS[k].name + ' ' + docNo, html: h, wide: true, cancel: 'Close', ok: docNo && lines.some(function (x) { return !x.v.off; }) ? 'Print the note' : null }).then(function (ok) {
      $('dlgBody').onclick = null;
      if (chosen && chosen.open) return showItem(chosen.open);
      if (chosen && chosen.cancel) return cancelMove(chosen.cancel);
      if (ok) printNote(k, docNo);
    });
  }
})();
