/*
 * Camp Management - "Add many rooms" on a block page (Admins; the server refuses it for others).
 *
 * Example: Block M, prefix "M-", rooms 1 to 150, 6 beds each, Worker -> M-001 ... M-150 (900 beds).
 * Several groups can be added at once (1-100 with 6 beds, 101-150 with 4). A preview shows what
 * will be added before anything is saved. A room number that already exists is skipped: existing
 * rooms and their residents are never changed.
 * Loaded after the app's script (it uses the app's campData, BLOCKS_META, renderBlock, saveData).
 */
(function () {
  'use strict';
  /* global campData, BLOCKS_META, renderBlock, saveData, isAdmin, showPwModal */
  var MAX_ROOMS = 1000, MAX_BEDS = 20;
  var CATEGORIES = ['Worker', 'Junior', 'Senior', 'Management', 'Office'];

  // ------------------------------------------------------------------ pure helpers (unit tested)
  function bed() {
    return { status: 'vacant', name: '', badge: '', company: '', position: '', checkin: '', checkout: '', notes: '',
      nationality: '', mobile: '', checktime: '', contractEnd: '', food: '' };
  }
  function num(v) { var n = Number(String(v == null ? '' : v).trim()); return String(v == null ? '' : v).trim() === '' ? null : n; }
  /** The room number: prefix + number, padded to the width of the biggest number in the batch (1..150 -> 001). */
  function roomId(prefix, n, width) { return (String(prefix || '') + String(n).padStart(width, '0')).toUpperCase(); }
  /**
   * The rooms a set of groups makes.
   * groups: [{from, to, beds, category, L, W, size, unitType, perUnit}]
   * existing: room numbers already in the block.
   * Returns {rooms: [{id, room}], skipped: [id], errors: [text], beds}
   */
  function plan(prefix, groups, existing) {
    var errors = [], rooms = [], skipped = [], seen = {}, have = {}, beds = 0, width = 1;
    (existing || []).forEach(function (id) { have[String(id).toUpperCase()] = 1; });
    if (!String(prefix || '').trim()) errors.push('Type the room prefix, e.g. "M-".');
    if (!groups.length) errors.push('Add at least one group of rooms.');
    groups.forEach(function (g) { var t = num(g.to); if (Number.isInteger(t) && t > 0) width = Math.max(width, String(t).length); });
    var total = 0;
    groups.forEach(function (g, gi) {
      var at = 'Group ' + (gi + 1) + ': ';
      var from = num(g.from), to = num(g.to), cap = num(g.beds), L = num(g.L), W = num(g.W), size = num(g.size), per = num(g.perUnit);
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) { errors.push(at + '"from" and "to" must be whole numbers, from ≤ to.'); return; }
      if (!Number.isInteger(cap) || cap < 0 || cap > MAX_BEDS) { errors.push(at + 'beds per room must be 0 to ' + MAX_BEDS + '.'); return; }
      if (CATEGORIES.indexOf(g.category) < 0) { errors.push(at + 'choose a category.'); return; }
      if ((L != null && !(L > 0)) || (W != null && !(W > 0)) || (size != null && !(size > 0))) { errors.push(at + 'sizes must be more than 0, or left empty.'); return; }
      if (per != null && !(Number.isInteger(per) && per > 0)) { errors.push(at + 'rooms per unit must be a whole number, or left empty.'); return; }
      total += to - from + 1;
      if (total > MAX_ROOMS) return;
      var sqm = size != null ? size : (L != null && W != null ? Math.round(L * W * 100) / 100 : null);
      for (var n = from, i = 0; n <= to; n++, i++) {
        var id = roomId(prefix, n, width);
        if (seen[id]) { errors.push(at + id + ' is also in another group.'); return; }
        seen[id] = 1;
        if (have[id]) { skipped.push(id); continue; }
        var r = { number: id, category: g.category, capacity: cap, beds: [] };
        for (var b = 0; b < cap; b++) r.beds.push(bed());
        if (L != null) r.L = L;
        if (W != null) r.W = W;
        if (sqm != null) r.size = sqm;
        var ut = String(g.unitType || '').trim();
        if (ut) r.unit = per ? ut + ' ' + (Math.floor(i / per) + 1) : ut;
        rooms.push({ id: id, room: r });
        beds += cap;
      }
    });
    if (total > MAX_ROOMS) errors.push('At most ' + MAX_ROOMS + ' rooms at a time (' + total + ' asked).');
    return { rooms: errors.length ? [] : rooms, skipped: skipped, errors: errors, beds: errors.length ? 0 : beds };
  }

  if (typeof module !== 'undefined' && module.exports) { // the unit tests (Node)
    module.exports = { plan: plan, roomId: roomId, CATEGORIES: CATEGORIES, MAX_ROOMS: MAX_ROOMS };
    return;
  }

  // ------------------------------------------------------------------ the window
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var block = null;

  var box = document.createElement('div');
  box.className = 'modal-overlay hidden';
  box.id = 'crModal';
  box.innerHTML =
    '<div class="modal cr-modal" role="dialog" aria-labelledby="crTitle">' +
      '<h3 id="crTitle"><i class="ti ti-building-plus" style="color:var(--blue)"></i> Add many rooms</h3>' +
      '<div class="modal-sub" id="crSub"></div>' +
      '<div class="cr-top"><div class="form-row"><label class="form-lbl" for="crPrefix">Room prefix</label><input id="crPrefix" class="form-ctrl" maxlength="12" placeholder="e.g. M-"></div>' +
        '<div class="cr-hint">Rooms are numbered prefix + number. <b>1 to 150</b> gives <b>M-001 … M-150</b>; <b>101 to 150</b> gives <b>M-101 … M-150</b>.</div></div>' +
      '<div class="cr-tablewrap"><table class="cr-table"><thead><tr><th>From</th><th>To</th><th>Beds / room</th><th>Category</th><th>L (m)</th><th>W (m)</th><th>Size m²</th><th>Unit type</th><th>Rooms / unit</th><th></th></tr></thead><tbody id="crRows"></tbody></table></div>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="crAddGroup"><i class="ti ti-plus"></i> Another group (different beds or size)</button>' +
      '<div class="cr-preview" id="crPreview"></div>' +
      '<div class="modal-btns"><button type="button" class="btn btn-ghost btn-sm" id="crCancel">Cancel</button><button type="button" class="btn btn-blue btn-sm" id="crOk">Add rooms</button></div>' +
    '</div>';
  document.body.appendChild(box);

  function groupRow(g) {
    g = g || {};
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td><input class="form-ctrl" data-k="from" type="number" min="0" value="' + esc(g.from != null ? g.from : 1) + '"></td>' +
      '<td><input class="form-ctrl" data-k="to" type="number" min="0" value="' + esc(g.to != null ? g.to : '') + '" placeholder="150"></td>' +
      '<td><input class="form-ctrl" data-k="beds" type="number" min="0" max="' + MAX_BEDS + '" value="' + esc(g.beds != null ? g.beds : 6) + '"></td>' +
      '<td><select class="form-ctrl" data-k="category">' + CATEGORIES.map(function (c) { return '<option' + (c === (g.category || 'Worker') ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></td>' +
      '<td><input class="form-ctrl" data-k="L" type="number" min="0" step="any" placeholder="opt."></td>' +
      '<td><input class="form-ctrl" data-k="W" type="number" min="0" step="any" placeholder="opt."></td>' +
      '<td><input class="form-ctrl" data-k="size" type="number" min="0" step="any" placeholder="L×W"></td>' +
      '<td><input class="form-ctrl" data-k="unitType" maxlength="30" placeholder="e.g. Caravan"></td>' +
      '<td><input class="form-ctrl" data-k="perUnit" type="number" min="1" placeholder="opt."></td>' +
      '<td><button type="button" class="btn btn-ghost btn-sm cr-x" title="Remove this group">✕</button></td>';
    tr.querySelector('.cr-x').onclick = function () { tr.remove(); if (!$('crRows').children.length) $('crRows').appendChild(groupRow()); preview(); };
    return tr;
  }
  function read() {
    return Array.prototype.map.call($('crRows').children, function (tr) {
      var g = {};
      tr.querySelectorAll('[data-k]').forEach(function (x) { g[x.dataset.k] = x.value; });
      return g;
    });
  }
  var current = null;
  function preview() {
    var rooms = (campData[block] && campData[block].rooms) || {};
    current = plan($('crPrefix').value, read(), Object.keys(rooms));
    var p = $('crPreview'), ok = $('crOk');
    if (current.errors.length) {
      p.className = 'cr-preview cr-bad';
      p.innerHTML = current.errors.map(function (e) { return '<div>⚠ ' + esc(e) + '</div>'; }).join('');
      ok.disabled = true; ok.textContent = 'Add rooms';
      return;
    }
    var n = current.rooms.length, first = n ? current.rooms[0].id : '', last = n ? current.rooms[n - 1].id : '';
    var byCat = {};
    current.rooms.forEach(function (x) { var k = x.room.category + ' · ' + x.room.capacity + 'x1'; byCat[k] = (byCat[k] || 0) + 1; });
    p.className = 'cr-preview' + (n ? ' cr-good' : '');
    p.innerHTML = (n ? '<div class="cr-big"><b>' + n + '</b> new room' + (n !== 1 ? 's' : '') + ' · <b>' + current.beds + '</b> beds' +
        (n ? ' · <span class="cr-mono">' + esc(first) + (n > 1 ? ' … ' + esc(last) : '') + '</span>' : '') + '</div>' +
        '<div class="cr-cats">' + Object.keys(byCat).map(function (k) { return '<span>' + esc(k) + ': ' + byCat[k] + '</span>'; }).join('') + '</div>'
      : '<div>Nothing new to add.</div>') +
      (current.skipped.length ? '<div class="cr-skip">Already in this block, not changed: ' + current.skipped.length + ' (' +
        esc(current.skipped.slice(0, 6).join(', ')) + (current.skipped.length > 6 ? ', …' : '') + ')</div>' : '');
    ok.disabled = !n;
    ok.textContent = n ? 'Add ' + n + ' room' + (n !== 1 ? 's' : '') : 'Add rooms';
  }
  function open(bk) {
    if (!isAdmin()) { showPwModal('admin'); return; }
    block = bk;
    var meta = BLOCKS_META[bk] || {};
    $('crSub').textContent = (meta.name || bk) + ' · ' + Object.keys((campData[bk] && campData[bk].rooms) || {}).length + ' rooms now';
    $('crPrefix').value = bk + '-';
    $('crRows').innerHTML = '';
    $('crRows').appendChild(groupRow({ beds: meta.defaultCap || 6 }));
    box.classList.remove('hidden');
    preview();
    var to = $('crRows').querySelector('[data-k="to"]');
    if (to) to.focus();
  }
  function close() { box.classList.add('hidden'); }
  $('crAddGroup').onclick = function () {
    var g = read(), last = g[g.length - 1] || {}, next = Number(last.to) > 0 ? Number(last.to) + 1 : 1;
    $('crRows').appendChild(groupRow({ from: next, beds: last.beds, category: last.category }));
    preview();
  };
  $('crCancel').onclick = close;
  box.addEventListener('input', preview);
  box.addEventListener('change', preview);
  box.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  $('crOk').onclick = function () {
    preview();
    if (!current || current.errors.length || !current.rooms.length) return;
    if (!isAdmin()) { showPwModal('admin'); return; }
    var n = current.rooms.length;
    if (!confirm('Add ' + n + ' new rooms (' + current.beds + ' beds) to ' + ((BLOCKS_META[block] || {}).name || block) + '?\n\n' +
      current.rooms[0].id + (n > 1 ? ' … ' + current.rooms[n - 1].id : '') + (current.skipped.length ? '\n' + current.skipped.length + ' room numbers already exist and are not changed.' : ''))) return;
    if (!campData[block]) campData[block] = { rooms: {} };
    var rooms = campData[block].rooms;
    current.rooms.forEach(function (x) { if (!rooms[x.id]) rooms[x.id] = x.room; }); // never over an existing room
    saveData();
    close();
    renderBlock(block);
    alert('✓ ' + n + ' rooms added to ' + ((BLOCKS_META[block] || {}).name || block) + '.');
  };

  // ------------------------------------------------------------------ the button on each block page
  var draw = window.renderBlock;
  window.renderBlock = function (bk) {
    var r = draw.apply(this, arguments);
    try {
      var one = document.querySelector('button[onclick="openAddRoom(\'' + bk + '\')"]');
      if (one && !one.nextElementSibling?.classList.contains('cr-open')) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'btn btn-blue btn-sm cr-open';
        b.innerHTML = '<i class="ti ti-building-plus"></i> Add many rooms';
        b.title = 'Add a whole range of rooms at once, e.g. M-001 to M-150 with 6 beds';
        b.onclick = function () { open(bk); };
        one.after(b);
      }
    } catch (e) { console.error('[camp-rooms]', e); }
    return r;
  };
  window.GVCRooms = { open: open };
})();
