/*
 * Room Finder - the page. The rules are in /find-files/rooms-core.js (GESRooms), the map in map-view.js,
 * the search in room-search.js. Every change is a step on the server (/api/rooms/...); the page only shows and asks.
 *
 *   Find    everyone: type a room number, the map shows it and the way from where you are
 *   Draw    Editor and Admin: pick a room of Camp Management and draw its box on the map; landmarks and walkways too
 *   Setup   Admin: the layout picture, the scale, the open search for people who are not signed in (/find/<camp>/)
 *           and its posters
 */
(function () {
  'use strict';
  var R = window.GESRooms, P = window.GVCPatch, Portal = window.GESPortal, Page = window.GESMenuPage, esc = Portal.esc;
  var ask = Page.ask, tell = Page.tell;
  var MAX_SIDE = 6000, KEEP_BYTES = 10 * 1024 * 1024;
  function $(id) { return document.getElementById(id); }

  var D = null, me = null, role = 'viewer', camp = null, rooms = [];
  var S = { tab: 'find', block: '', filter: '', pick: null, hand: false, working: false, scale: null };
  var canDraw = function () { return role === 'operator' || role === 'admin'; };
  var isAdmin = function () { return role === 'admin'; };

  // ------------------------------------------------------------------ data and the server
  var engine = window.GESBridge.create('rooms', {
    startsEmpty: true,
    getLive: function () { return D || {}; },
    applyLive: function (ops) { if (!D) D = {}; P.apply(D, ops); },
    rerender: function () { draw(); },
    isBusy: function () { return Page.dialog.open || S.working; }
  });
  var server = Page.steps('/api/rooms/', engine, { state: S, draw: function () { draw(); } });
  function act(name, body, done) { return server.step(Portal.withCamp(name), body, done); }

  var phoneQuery = window.matchMedia('(max-width: 760px)');
  var map = window.GESMapView.create($('map'), {
    onTap: tapped, onDraw: drawn,
    // on a phone the room card covers the bottom of the map
    padBottom: function () { return phoneQuery.matches && S.tab === 'find' && !$('card').hidden ? $('card').offsetHeight + 20 : 0; }
  });
  var search = window.GESRoomSearch.create({ input: $('q'), results: $('results'), card: $('card'), map: map });

  engine.ready.then(function (r) {
    me = r.me; role = r.role || 'viewer'; D = r.doc || null; camp = r.camp;
    $('who').textContent = camp.name + ' · ' + (me.name || me.username) + ' · ' + Portal.roleLabel('rooms', role);
    if (!mapInfo() && isAdmin()) S.tab = 'setup';
    $('app').hidden = false;
    loadRooms().then(function () {
      draw();
      var asked = /[#&]r=([^&]+)/.exec(location.hash);
      if (asked && S.tab === 'find') search.find(decodeURIComponent(asked[1]));
    });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') loadRooms().then(draw); });
  }, function (e) { if (e && e.status) tell('Room Finder could not be opened', e.message); });

  /** The rooms of this camp in Camp Management (they change there). */
  function loadRooms() {
    return Portal.api('GET', Portal.withCamp('/api/rooms/rooms')).then(function (d) { rooms = d.rooms || []; }, function () { });
  }

  function mapInfo() { return D && D.map ? D.map : null; }
  function placesOf() { return (D && D.places) || {}; }
  function marksOf() { return (D && D.marks) || {}; }
  function roomKey(b, r) { return b + '\u0000' + r; }
  /** The rooms on the map with their number and block, as the search shows them. */
  function joined() {
    var byKey = {}, out = [];
    rooms.forEach(function (x) { byKey[roomKey(x.b, x.r)] = x; });
    Object.keys(placesOf()).forEach(function (id) {
      var p = placesOf()[id], room = byKey[roomKey(p.b, p.r)];
      if (room) out.push({ id: id, b: p.b, block: room.block, r: p.r, n: room.n, x: p.x, y: p.y, w: p.w, h: p.h });
    });
    return out;
  }
  function marks() {
    return Object.keys(marksOf()).map(function (id) { var m = marksOf()[id]; return { id: id, name: m.name, x: m.x, y: m.y, w: m.w, h: m.h, kind: m.kind }; })
      .sort(function (a, b) { return R.natural(a.name, b.name); });
  }
  /** A place as a box on the map: a building, or a QR spot (a point). */
  function markBox(m, extra) { return { id: m.id, x: m.x, y: m.y, w: m.w, h: m.h, kind: (R.isSpot(m) ? 'spot' : 'mark') + (extra || ''), label: m.name }; }
  function paths() { var ps = (D && D.paths) || {}; return Object.keys(ps).map(function (id) { return { id: id, pts: ps[id].pts }; }); }
  function scale() { return R.scaleOf(D); }
  /** A distance on the picture in pixels (x and y are parts of the picture). */
  function pixels(a, b) { var m = mapInfo(); return Math.sqrt(Math.pow((a[0] - b[0]) * m.w, 2) + Math.pow((a[1] - b[1]) * m.h, 2)); }
  function placeOf(b, r) {
    var ps = placesOf();
    for (var id in ps) if (Object.prototype.hasOwnProperty.call(ps, id) && ps[id].b === b && ps[id].r === r) return id;
    return null;
  }

  // ------------------------------------------------------------------ drawing the page
  var shownPicture = '';
  function draw() {
    if (!me) return;
    if (S.tab === 'draw' && !canDraw()) S.tab = 'find';
    if (S.tab === 'setup' && !isAdmin()) S.tab = 'find';
    var tab = function (id, label) { return '<button type="button" data-tab="' + id + '"' + (S.tab === id ? ' class="on" aria-current="page"' : '') + '>' + label + '</button>'; };
    $('tabs').innerHTML = tab('find', 'Find') + (canDraw() ? tab('draw', 'Draw') : '') + (isAdmin() ? tab('setup', 'Setup') : '');
    $('findPanel').hidden = S.tab !== 'find';
    $('drawPanel').hidden = S.tab !== 'draw';
    $('setupPanel').hidden = S.tab !== 'setup';
    document.body.dataset.tab = S.tab;

    var m = mapInfo(), url = m ? Portal.withCamp('/api/rooms/map') + '&v=' + m.ver : '';
    map.setHome(R.homeOf(D));
    if (url + (m && m.parts ? '#parts' : '') !== shownPicture) {
      shownPicture = url + (m && m.parts ? '#parts' : '');
      map.setPicture(url, m ? m.w : 0, m ? m.h : 0, m && m.parts ? { levels: R.mapLevels(m.w, m.h), tile: R.TILE,
        url: function (name) { return Portal.withCamp('/api/rooms/part') + '&v=' + m.ver + '&name=' + encodeURIComponent(name); } } : null);
    }
    if (!m) map.setEmptyText(isAdmin() ? 'There is no layout picture yet. Put one on the Setup page.' : 'There is no layout picture yet. An Admin of Room Finder puts it first.');

    var list = joined();
    map.setShowAll(S.tab !== 'find'); // Find: only the places and the room shown, fast on phones
    if (S.tab === 'find') {
      map.setMode('pan');
      map.setLines([]);
      search.setData({ places: list, marks: marks(), paths: paths(), mPerWidth: scale(), map: m });
      $('findInfo').textContent = rooms.length ? list.length + ' of ' + rooms.length + ' rooms are on the map.' : '';
      return;
    }
    map.setRoute(null);
    map.setHere(null);
    if (S.tab === 'draw') { drawPanel(list); return; }
    map.setMode('pan');
    map.setBoxes(list.map(function (p) { return { id: p.id, x: p.x, y: p.y, w: p.w, h: p.h, kind: 'room', label: p.n }; })
      .concat(marks().map(function (k) { return markBox(k); })));
    map.setLines(paths().map(function (p) { return { id: p.id, pts: p.pts, kind: 'path' }; })
      .concat(S.scale && S.scale.pts.length ? [{ id: 'scale', pts: S.scale.pts.length === 1 ? [S.scale.pts[0], S.scale.pts[0]] : S.scale.pts, kind: 'draft' }] : []));
    drawSetup(list);
  }
  $('tabs').onclick = function (e) {
    var b = e.target.closest('[data-tab]'); if (!b) return;
    S.tab = b.dataset.tab; S.pick = null; S.scale = null; S.geo = null; search.clear();
    if (S.tab === 'draw') loadRooms().then(draw); else draw();
  };

  // ------------------------------------------------------------------ Draw
  function blocks() {
    var seen = {}, out = [];
    rooms.forEach(function (x) { if (!seen[x.b]) { seen[x.b] = { b: x.b, name: x.block, all: 0, done: 0 }; out.push(seen[x.b]); } seen[x.b].all++; if (placeOf(x.b, x.r)) seen[x.b].done++; });
    return out;
  }
  function pickedRoom() { return S.pick && S.pick.type === 'room' ? rooms.filter(function (x) { return x.b === S.pick.b && x.r === S.pick.r; })[0] || null : null; }
  /** While a room or a place waits for its box, one finger (or the mouse) draws; else it moves the map. */
  function wantsBox() {
    if (!S.pick || S.hand || !mapInfo()) return false;
    if (S.pick.type === 'room') return S.pick.redraw || !placeOf(S.pick.b, S.pick.r);
    if (wantsSpot()) return false;
    return S.pick.type === 'newmark' || !!S.pick.redraw;
  }
  /** While a QR spot waits for its point, a tap puts it (the map still moves). */
  function wantsSpot() {
    if (!S.pick || !mapInfo()) return false;
    if (S.pick.type === 'newmark') return S.pick.kind === 'spot';
    return S.pick.type === 'mark' && !!S.pick.redraw && R.isSpot(marksOf()[S.pick.id]);
  }

  function drawPanel(list) {
    var bl = blocks();
    if (!S.block && bl.length) S.block = bl[0].b;
    $('block').innerHTML = bl.map(function (x) {
      return '<option value="' + esc(x.b) + '"' + (x.b === S.block ? ' selected' : '') + '>' + esc(x.name) + ' · ' + x.done + ' of ' + x.all + '</option>';
    }).join('') || '<option>No rooms in Camp Management for this camp</option>';
    var total = rooms.length, done = list.length;
    var drawing = wantsBox();
    map.setMode(drawing ? 'draw' : 'pan');
    $('mode').innerHTML = !mapInfo() ? '<p class="rf-warn">Put the layout picture first (Setup).</p>' :
      '<div class="rf-progress"><b>' + done + ' of ' + total + '</b> rooms on the map<span style="--p:' + (total ? Math.round(done * 100 / total) : 0) + '%"></span></div>' +
      '<div class="rf-hand"><button type="button" class="btn sm' + (!S.hand ? ' main' : '') + '" data-hand="0">▭ Draw</button><button type="button" class="btn sm' + (S.hand ? ' main' : '') + '" data-hand="1">✋ Move the map</button></div>';

    // the picked room or place
    var room = pickedRoom(), h = '';
    if (room) {
      var pid = placeOf(room.b, room.r);
      h = '<div class="rf-pick"><small>' + esc(room.block) + '</small><b>' + esc(room.n) + '</b>' +
        (drawing ? '<p>Drag on the map over this room to draw its box.' + (S.pick.redraw ? '' : ' Then the next room is picked.') + '</p>' : pid ? '<p>On the map.</p>' : '') +
        '<div class="rf-acts">' + (pid && !S.pick.redraw ? '<button type="button" class="btn sm" data-do="redraw">Draw again</button><button type="button" class="btn sm bad" data-do="unplace">Remove from the map</button>' : '') +
        (S.pick.redraw ? '<button type="button" class="btn sm" data-do="stop">Cancel</button>' : '') +
        '<button type="button" class="btn sm" data-do="skip">Next room →</button></div></div>';
    } else if (S.pick && S.pick.type === 'newpath') {
      var np = S.pick.pts.length;
      h = '<div class="rf-pick path"><small>Walkway</small><b>' + (S.pick.id ? 'Drawing it again' : 'New walkway') + ' · ' + np + ' point' + (np === 1 ? '' : 's') + '</b>' +
        '<p>Tap along the middle of the road or walkway, point by point (at every turn). Start or end on another walkway to join them.</p>' +
        '<div class="rf-acts">' + (np >= 2 ? '<button type="button" class="btn sm main" data-do="psave">Save the walkway</button>' : '') +
        (np ? '<button type="button" class="btn sm" data-do="pundo">Undo the last point</button>' : '') +
        '<button type="button" class="btn sm" data-do="stop">Cancel</button></div></div>';
    } else if (S.pick && S.pick.type === 'path') {
      if (!((D && D.paths) || {})[S.pick.id]) S.pick = null;
      else h = '<div class="rf-pick path"><small>Walkway</small><b>' + ((D.paths[S.pick.id].pts || []).length) + ' points</b>' +
        '<div class="rf-acts"><button type="button" class="btn sm" data-do="predraw">Draw again</button><button type="button" class="btn sm bad" data-do="unpath">Remove</button>' +
        '<button type="button" class="btn sm" data-do="stop">Close</button></div></div>';
    } else if (S.pick && (S.pick.type === 'mark' || S.pick.type === 'newmark')) {
      var mk = S.pick.type === 'mark' ? marksOf()[S.pick.id] : null;
      var spot = mk ? R.isSpot(mk) : S.pick.kind === 'spot', tapping = wantsSpot();
      if (S.pick.type === 'mark' && !mk) S.pick = null;
      else h = '<div class="rf-pick mark' + (spot ? ' spot' : '') + '"><small>' + (spot ? 'QR spot' : 'Place') + '</small><b>' + esc(mk ? mk.name : S.pick.name) + '</b>' +
        (drawing ? '<p>Drag on the map over this place to draw its box.</p>' : '') +
        (tapping ? '<p>Tap the map where the poster will hang.</p>' : '') +
        (spot && mk && !S.pick.redraw ? '<p>A poster hangs here: the way to a room starts at this point. People do not find it in the search.</p>' : '') +
        '<div class="rf-acts">' + (mk && !S.pick.redraw ? '<button type="button" class="btn sm" data-do="mredraw">' + (spot ? 'Move it' : 'Draw again') + '</button><button type="button" class="btn sm" data-do="mrename">Rename</button>' +
          (spot ? '<button type="button" class="btn sm" data-do="mposter">Poster ↗</button>' : '') + '<button type="button" class="btn sm bad" data-do="unmark">Remove</button>' : '') +
        '<button type="button" class="btn sm" data-do="stop">' + (drawing || tapping ? 'Cancel' : 'Close') + '</button></div></div>';
    }
    if (!h) h = '<p class="hint">' + (mapInfo() ? 'Pick a room in the list (or tap a box on the map), then drag on the map over it.' : '') + '</p>';
    $('pick').innerHTML = h;

    // the rooms of the block
    var f = R.key(S.filter);
    var shown = rooms.filter(function (x) { return x.b === S.block && (!f || R.key(x.n).indexOf(f) >= 0); });
    $('roomList').innerHTML = shown.map(function (x) {
      var on = !!placeOf(x.b, x.r), cur = room && room.b === x.b && room.r === x.r;
      return '<button type="button" role="listitem" class="rf-item' + (on ? ' done' : '') + (cur ? ' cur' : '') + '" data-room="' + esc(x.r) + '"><b>' + esc(x.n) + '</b><span>' + (on ? '✓ on the map' : 'not on the map') + '</span></button>';
    }).join('') || '<p class="hint">No rooms.</p>';
    var ms = marks();
    $('markList').innerHTML = ms.map(function (m) {
      return '<button type="button" class="rf-item done' + (S.pick && S.pick.id === m.id ? ' cur' : '') + '" data-mark="' + esc(m.id) + '"><b>' + esc(m.name) + '</b><span>' + (R.isSpot(m) ? '▣ QR spot' : '✓ place') + '</span></button>';
    }).join('') + (mapInfo() ? '<button type="button" class="btn sm" data-do="newmark">+ Add a place</button>' : '');
    var ws = paths();
    $('pathList').innerHTML = mapInfo() ? '<p class="hint">' + (ws.length ? ws.length + ' walkway' + (ws.length === 1 ? '' : 's') + ' on the map. Tap one on the map to change it.' : 'No walkways yet: the way to a room is then a straight line.') + '</p>' +
      '<button type="button" class="btn sm" data-do="newpath">+ Draw a walkway</button>' : '';

    // walkways: the picked one and the one being drawn stand out
    var drafting = S.pick && S.pick.type === 'newpath';
    map.setLines(ws.filter(function (p) { return !(drafting && p.id === S.pick.id); }).map(function (p) {
      return { id: p.id, pts: p.pts, kind: 'path' + (S.pick && S.pick.type === 'path' && S.pick.id === p.id ? ' picked' : '') };
    }).concat(drafting && S.pick.pts.length ? [{ id: 'draft', pts: S.pick.pts.length === 1 ? [S.pick.pts[0], S.pick.pts[0]] : S.pick.pts, kind: 'draft' }] : []));

    // the boxes: the picked one stands out
    var pickedId = room ? placeOf(room.b, room.r) : S.pick && S.pick.id;
    map.setBoxes(list.map(function (p) { return { id: p.id, x: p.x, y: p.y, w: p.w, h: p.h, kind: 'room' + (p.id === pickedId ? ' picked' : ''), label: p.n }; })
      .concat(ms.map(function (m) { return markBox(m, m.id === pickedId ? ' picked' : ''); })));
  }

  function pickRoom(b, r, redraw) {
    S.pick = { type: 'room', b: b, r: r, redraw: !!redraw };
    S.block = b;
    draw();
    var pid = placeOf(b, r), p = pid && placesOf()[pid];
    if (p && !redraw) map.focus(p, ''); else map.clearFocus();
  }
  /** The next room of the block that is not on the map yet (after the one given). */
  function nextRoom(after) {
    var list = rooms.filter(function (x) { return x.b === S.block; }), start = 0;
    if (after) list.forEach(function (x, i) { if (x.b === after.b && x.r === after.r) start = i + 1; });
    var order = list.slice(start).concat(list.slice(0, start));
    for (var i = 0; i < order.length; i++) if (!placeOf(order[i].b, order[i].r)) return order[i];
    return null;
  }

  $('drawPanel').addEventListener('click', function (e) {
    var t = e.target.closest('[data-room],[data-mark],[data-do],[data-hand]');
    if (!t || S.working) return;
    if (t.dataset.hand !== undefined) { S.hand = t.dataset.hand === '1'; draw(); return; }
    if (t.dataset.room !== undefined) { pickRoom(S.block, t.dataset.room); return; }
    if (t.dataset.mark !== undefined) { S.pick = { type: 'mark', id: t.dataset.mark }; draw(); var mk = marksOf()[t.dataset.mark]; if (mk) map.focus(mk, ''); return; }
    var room = pickedRoom(), d = t.dataset.do;
    if (d === 'redraw' && room) pickRoom(room.b, room.r, true);
    else if (d === 'stop') { S.pick = null; map.clearFocus(); draw(); }
    else if (d === 'skip' && room) { var n = nextRoom(room); if (n) pickRoom(n.b, n.r); else { S.pick = null; draw(); } }
    else if (d === 'unplace' && room) {
      ask({ title: 'Remove ' + room.n + ' from the map?', html: '<p>Its box is taken off the map. The room stays in Camp Management, and you can draw it again.</p>', ok: 'Remove', danger: true }).then(function (yes) {
        if (yes) act('unplace', { id: placeOf(room.b, room.r) }, room.n + ' is off the map').then(function () { S.pick = null; map.clearFocus(); draw(); });
      });
    } else if (d === 'newmark') {
      askPlace().then(function (v) { if (v) { S.pick = { type: 'newmark', name: v.name, kind: v.kind }; S.hand = false; map.clearFocus(); draw(); } });
    } else if (d === 'mposter') {
      var mp = marksOf()[S.pick.id];
      if (mp) openPoster(S.pick.id, mp.name);
    } else if (d === 'newpath') { S.pick = { type: 'newpath', pts: [] }; map.clearFocus(); draw(); }
    else if (d === 'predraw') { S.pick = { type: 'newpath', id: S.pick.id, pts: [] }; draw(); }
    else if (d === 'pundo') { S.pick.pts.pop(); draw(); }
    else if (d === 'psave') {
      var pk = S.pick;
      act('path', pk.id ? { id: pk.id, pts: pk.pts } : { pts: pk.pts }, 'The walkway is saved').then(function (r) { if (r) { S.pick = null; draw(); } });
    } else if (d === 'unpath') {
      var wid = S.pick.id;
      ask({ title: 'Remove this walkway?', html: '<p>The way to rooms no longer follows it. You can draw it again later.</p>', ok: 'Remove', danger: true }).then(function (yes) {
        if (yes) act('unpath', { id: wid }, 'Removed').then(function () { S.pick = null; draw(); });
      });
    } else if (d === 'mredraw') { S.pick.redraw = true; S.hand = false; map.clearFocus(); draw(); }
    else if (d === 'mrename') {
      var mk = marksOf()[S.pick.id];
      askName('Rename the place', mk ? mk.name : '').then(function (name) { if (name) act('mark', { id: S.pick.id, name: name }, 'Saved'); });
    } else if (d === 'unmark') {
      var m2 = marksOf()[S.pick.id];
      ask({ title: 'Remove "' + (m2 ? m2.name : '') + '" from the map?', html: '<p>You can draw it again later.</p>', ok: 'Remove', danger: true }).then(function (yes) {
        if (yes) act('unmark', { id: S.pick.id }, 'Removed').then(function () { S.pick = null; map.clearFocus(); draw(); });
      });
    }
  });
  $('block').onchange = function () { S.block = this.value; S.pick = null; map.clearFocus(); draw(); };
  $('filter').oninput = function () { S.filter = this.value; draw(); };

  /** A new place: its kind (a building people look for, or a QR spot for a poster) and its name. */
  function askPlace() {
    return ask({
      title: 'Add a place', ok: 'Next',
      html: '<fieldset class="rf-kinds"><legend>What is it?</legend>' +
        '<label><input type="radio" name="markKind" value="place" checked><span><b>A place people look for</b><small>Gym, mosque, clinic, dining hall… Found in the search; you draw its box.</small></span></label>' +
        '<label><input type="radio" name="markKind" value="spot"><span><b>A QR spot</b><small>Where a poster hangs. Not in the search; the way starts there. You tap one point.</small></span></label></fieldset>' +
        '<label class="rf-field">Name <input id="markName" maxlength="60" placeholder="e.g. Gym, Block A entrance"></label>',
      onOpen: function () { $('markName').focus(); },
      value: function () {
        var v = $('markName').value.trim(), bad = R.nameProblem(v);
        if (bad) return '!' + bad;
        var k = document.querySelector('input[name="markKind"]:checked');
        return { name: v, kind: k && k.value === 'spot' ? 'spot' : 'place' };
      }
    });
  }
  function openPoster(id, name) {
    window.open('poster.html?camp=' + encodeURIComponent(camp.id) + (id ? '&from=' + encodeURIComponent(id) + '&at=' + encodeURIComponent(name || '') : ''), '_blank', 'noopener');
  }

  function askName(title, value) {
    return ask({
      title: title, ok: 'OK',
      html: '<label class="rf-field">Name <input id="markName" maxlength="60" value="' + esc(value) + '" placeholder="e.g. Main gate, Senior dining hall"></label>',
      onOpen: function () { $('markName').focus(); $('markName').select(); },
      value: function () { var v = $('markName').value.trim(), bad = R.nameProblem(v); return bad ? '!' + bad : v; }
    });
  }

  /** A box was drawn on the map. */
  function drawn(box) {
    if (S.tab !== 'draw' || !wantsBox()) return;
    if (!R.cleanBox(box)) { Portal.toast('That box is too small. Zoom in and drag over the whole room.'); return; }
    var pick = S.pick;
    if (pick.type === 'room') {
      var room = pickedRoom(), pid = placeOf(pick.b, pick.r);
      act('place', pid ? { id: pid, box: box } : { b: pick.b, r: pick.r, box: box }, room ? room.n + ' is on the map' : 'Saved').then(function (r) {
        if (!r) return;
        if (pick.redraw) { S.pick = { type: 'room', b: pick.b, r: pick.r }; draw(); return; }
        var n = nextRoom(pick);
        if (n) pickRoom(n.b, n.r); else { S.pick = null; draw(); Portal.toast('Every room of this block is on the map'); }
      });
    } else {
      act('mark', pick.type === 'newmark' ? { name: pick.name, box: box } : { id: pick.id, box: box }, 'Saved').then(function (r) {
        if (r) { S.pick = { type: 'mark', id: r.id }; draw(); }
      });
    }
  }
  /** The end or turn of a walkway near a point (so walkways join), or the point itself. */
  function snap(pt) {
    var best = pt, d = Math.max(mapInfo().w, mapInfo().h) * 0.006;
    paths().forEach(function (p) { p.pts.forEach(function (q) { var e = pixels(q, pt); if (e < d) { d = e; best = q.slice(); } }); });
    return best;
  }
  /** How far a point is from a walkway, in pixels. */
  function offPath(pt, p) {
    var best = Infinity;
    for (var i = 1; i < p.pts.length; i++) {
      var a = p.pts[i - 1], b = p.pts[i], m = mapInfo();
      var ax = a[0] * m.w, ay = a[1] * m.h, bx = b[0] * m.w, by = b[1] * m.h, px = pt[0] * m.w, py = pt[1] * m.h;
      var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
      best = Math.min(best, Math.hypot(px - ax - t * dx, py - ay - t * dy));
    }
    return best;
  }
  /** A tap on the map: on Find it shows the room; on Draw it picks it or adds a point to a walkway; on Setup it measures. */
  function tapped(x, y) {
    if (S.tab === 'find') { search.tapAt(x, y); return; }
    if (S.tab === 'setup') { if (S.scale) scaleTap([x, y]); else if (S.geo && !S.geo.pt) geoTap([x, y]); return; }
    if (wantsSpot()) {
      var pk = S.pick;
      act('mark', pk.type === 'newmark' ? { name: pk.name, kind: 'spot', at: [x, y] } : { id: pk.id, at: [x, y] }, 'Saved').then(function (r) {
        if (r) { S.pick = { type: 'mark', id: r.id }; draw(); }
      });
      return;
    }
    if (S.pick && S.pick.type === 'newpath') {
      if (S.pick.pts.length >= R.MAX_PATH_POINTS) { Portal.toast('A walkway can have at most ' + R.MAX_PATH_POINTS + ' points. Save it and draw the next one.'); return; }
      S.pick.pts.push(snap([x, y]));
      draw();
      return;
    }
    if (wantsBox()) return;
    var best = null, area = Infinity;
    joined().map(function (p) { return { type: 'room', p: p }; }).concat(marks().map(function (m) { return { type: 'mark', p: m }; })).forEach(function (c) {
      var p = c.p;
      if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h && p.w * p.h < area) { best = c; area = p.w * p.h; }
    });
    if (!best) {
      var near = null, d = Math.max(mapInfo().w, mapInfo().h) * 0.01;
      paths().forEach(function (p) { var e = offPath([x, y], p); if (e < d) { d = e; near = p; } });
      if (near) { S.pick = { type: 'path', id: near.id }; draw(); }
      return;
    }
    if (best.type === 'room') pickRoom(best.p.b, best.p.r);
    else { S.pick = { type: 'mark', id: best.p.id }; draw(); }
  }

  // ------------------------------------------------------------------ Setup (Admin)
  function drawSetup(list) {
    var m = mapInfo(), open = R.isOpen(D), link = location.origin + '/find/' + encodeURIComponent(camp.id) + '/';
    $('setupPanel').innerHTML =
      '<div class="card"><h2>Layout picture</h2>' +
      (m ? '<p><b>' + esc(m.fileName) + '</b><br>' + m.w + ' × ' + m.h + ' pixels · put by ' + esc(m.by) + ', ' + esc(Page.when(m.at)) + '</p>' : '<p>No picture yet.</p>') +
      '<p>A PNG, JPEG or WebP picture of the camp layout. From AutoCAD or a PDF, export it as a picture first. A very large picture is made smaller here (at most ' + MAX_SIDE + ' pixels), so the map opens fast on phones.' +
      (m ? ' The boxes stay where they are, so use a picture of the same layout, cut the same way.' : '') + '</p>' +
      '<label class="btn main rf-file">' + (m ? 'Put a new picture…' : 'Choose the picture…') + '<input type="file" id="mapFile" accept="image/png,image/jpeg,image/webp"></label></div>' +
      '<div class="card"><h2>Open search</h2><p>' + (open ? 'Anyone with this address can search the map without signing in. They see room numbers and places only, never who lives in a room.' :
        'Closed: only people signed in to the portal can search the map.') + '</p>' +
      (open ? '<div class="rf-link"><input readonly id="openLink" value="' + esc(link) + '" aria-label="Address of the open search"><button type="button" class="btn sm" id="copyLink">Copy</button></div>' : '') +
      '<button type="button" class="btn ' + (open ? 'bad' : 'main') + '" id="openBtn">' + (open ? 'Close the open search' : 'Open the search to everyone') + '</button></div>' +
      (m ? phoneCard() + homeCard() + scaleCard() + geoCard() + postersCard(open) : '') +
      '<div class="card"><h2>Progress</h2><p>' + list.length + ' of ' + rooms.length + ' rooms, ' + marks().length + ' places and ' + paths().length + ' walkways are on the map.</p></div>';
    if ($('scaleBtn')) $('scaleBtn').onclick = function () { S.scale = S.scale ? null : { pts: [] }; S.geo = null; draw(); };
    if ($('geoAdd')) $('geoAdd').onclick = function () { S.geo = S.geo ? null : { pt: null }; S.scale = null; draw(); };
    $('setupPanel').querySelectorAll('[data-geo-del]').forEach(function (b) {
      b.onclick = function () {
        var pts = R.geoOf(D), i = Number(b.dataset.geoDel);
        ask({ title: 'Remove point ' + (i + 1) + '?', html: '<p>' + (pts.length - 1 >= 2 ? 'Phones then place themselves from the other points.' : 'With fewer than 2 points, phones cannot show where they are.') + '</p>', ok: 'Remove', danger: true }).then(function (yes) {
          if (yes) act('geo', { pts: pts.filter(function (p, k) { return k !== i; }) }, 'Removed');
        });
      };
    });
    if ($('partsBtn')) $('partsBtn').onclick = function () { makeParts(); };
    if ($('homeBtn')) $('homeBtn').onclick = function () {
      var v = map.view();
      if (!v || v.w < 0.05 || v.h < 0.05) { tell('Show a larger part', 'Zoom out a little, so the map shows the whole camp, then try again.'); return; }
      act('home', { home: v }, 'The map opens here now');
    };
    if ($('homeAll')) $('homeAll').onclick = function () { act('home', { home: null }, 'The map opens on the whole picture now'); };
    $('setupPanel').querySelectorAll('[data-poster]').forEach(function (b) {
      b.onclick = function () {
        var k = b.dataset.poster, mk = k ? marksOf()[k] : null;
        openPoster(k, mk ? mk.name : '');
      };
    });
    $('mapFile').onchange = function () { var f = this.files && this.files[0]; this.value = ''; if (f) putPicture(f); };
    $('openBtn').onclick = function () {
      var to = !open;
      ask({ title: to ? 'Open the search to everyone?' : 'Close the open search?', ok: to ? 'Open' : 'Close', danger: !to,
        html: '<p>' + (to ? 'Anyone with the address ' + esc(link) + ' can then see the map, the room numbers and the places, without signing in. Never who lives in a room.' : 'The address stops working; people signed in to the portal can still search.') + '</p>' }).then(function (yes) {
        if (yes) act('open', { open: to }, to ? 'The search is open' : 'The search is closed');
      });
    };
    if ($('copyLink')) $('copyLink').onclick = function () {
      $('openLink').select();
      (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(function () { Portal.toast('Address copied'); }, function () { document.execCommand('copy'); Portal.toast('Address copied'); });
    };
  }

  /** Phone copies: smaller copies and tiles of the picture, so a phone never opens the whole picture. */
  function phoneCard() {
    var m = mapInfo(), done = m.parts === true, n = R.mapParts(m.w, m.h).length;
    return '<div class="card"><h2>Phone copies</h2><p>' + (done ? 'Made: phones open a light copy of the map and load only the part in sight, as sharp as needed.' :
      '<b>Not made yet:</b> phones open the whole picture (' + m.w + ' × ' + m.h + '), which is slow and heavy for them.') +
      ' This makes ' + n + ' smaller pictures from the layout, in this browser. The layout picture itself does not change.</p>' +
      '<button type="button" class="btn ' + (done ? '' : 'main') + '" id="partsBtn">' + (done ? 'Make them again' : 'Make the phone copies') + '</button></div>';
  }
  /** Where the map opens: the camp, not the empty paper around it. */
  function homeCard() {
    var h = R.homeOf(D);
    return '<div class="card"><h2>Where the map opens</h2><p>' + (h ? 'Set: the map opens on a part of the picture.' : 'The map opens on the whole picture.') +
      ' Move and zoom the map so it shows the camp only (not the white paper and the title), then press the button.</p>' +
      '<div class="rf-row"><button type="button" class="btn main" id="homeBtn">Open the map here</button>' +
      (h ? '<button type="button" class="btn" id="homeAll">Whole picture</button>' : '') + '</div></div>';
  }
  /**
   * Makes the phone copies in this browser (it can open the picture; a server would need a picture library) and puts
   * them on the server one by one; at the end the map uses them. If it stops half-way, nothing changes for anyone.
   */
  function makeParts() {
    var m = mapInfo();
    if (!m || S.working) return;
    S.working = true;
    var all = R.mapParts(m.w, m.h), levels = R.mapLevels(m.w, m.h), T = R.TILE, img = new Image(), i = 0;
    var stop = function (e) { S.working = false; tell('The phone copies were not made', e && e.message ? e.message : 'There is no connection to the server. Please try again.'); };
    Portal.toast('Opening the layout picture…', 10000);
    img.onerror = function () { stop(new Error('The layout picture could not be opened in this browser.')); };
    img.onload = function () {
      var next = function () {
        if (i >= all.length) {
          S.working = false;
          act('parts', { ver: m.ver }, 'The phone copies are made');
          return;
        }
        var p = all[i++], L = levels[p.level], kx = m.w / L.w, ky = m.h / L.h;
        var sx = p.level ? p.col * T : 0, sy = p.level ? p.row * T : 0;
        var c = document.createElement('canvas'); c.width = p.w; c.height = p.h;
        var g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, p.w, p.h);
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, sx * kx, sy * ky, p.w * kx, p.h * ky, 0, 0, p.w, p.h);
        if (i % 4 === 1) Portal.toast('Making the phone copies… ' + i + ' of ' + all.length, 10000);
        toPicture(c).then(function (blob) {
          return fetch(Portal.withCamp('/api/rooms/part') + '&v=' + m.ver + '&name=' + encodeURIComponent(p.name),
            { method: 'PUT', credentials: 'same-origin', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } })
            .then(function (r) { return r.json().catch(function () { return null; }).then(function (d) { if (!r.ok) throw new Error((d && d.error) || 'Server error ' + r.status); }); });
        }).then(next, stop);
      };
      next();
    };
    img.src = Portal.withCamp('/api/rooms/map') + '&v=' + m.ver;
  }
  /** A canvas as WebP (or JPEG where the browser cannot make WebP). */
  function toPicture(c) {
    return new Promise(function (resolve, reject) {
      c.toBlob(function (b) {
        if (b && b.type === 'image/webp') return resolve(b);
        c.toBlob(function (j) { if (j) resolve(j); else reject(new Error('This browser could not make the copies. Try Chrome or Edge on a computer.')); }, 'image/jpeg', 0.88);
      }, 'image/webp', 0.88);
    });
  }

  /** The scale: tap the two ends of something you know the length of, then write its length. */
  function scaleCard() {
    var sc = scale(), on = !!S.scale;
    return '<div class="card"><h2>Scale (for distances)</h2><p>' + (sc ? 'Set: the map is ' + Math.round(sc) + ' m across. ' : 'Not set: the way to a room is shown without metres. ') +
      'To set it, tap the two ends of something whose length you know (a road, a block), then write its length.</p>' +
      (on ? '<p class="rf-warn">' + (['Tap the first end on the map.', 'Now tap the other end on the map.', 'Write its length.'][Math.min(2, S.scale.pts.length)]) + '</p>' : '') +
      '<button type="button" class="btn ' + (on ? '' : 'main') + '" id="scaleBtn">' + (on ? 'Cancel' : sc ? 'Set it again' : 'Set the scale') + '</button></div>';
  }
  function scaleTap(pt) {
    S.scale.pts.push(pt);
    if (S.scale.pts.length < 2) { draw(); return; }
    var a = S.scale.pts[0], b = S.scale.pts[1], px = pixels(a, b);
    draw();
    if (px < 5) { S.scale = null; draw(); tell('Too short', 'Tap two ends further apart.'); return; }
    ask({
      title: 'How long is this line?', ok: 'Save',
      html: '<label class="rf-field">Length in metres <input id="scaleM" type="number" min="1" step="any" inputmode="decimal" placeholder="e.g. 100"></label>',
      onOpen: function () { $('scaleM').focus(); },
      value: function () { var v = Number($('scaleM').value); return v > 0 ? v : '!Write the length in metres.'; }
    }).then(function (metres) {
      S.scale = null;
      draw();
      if (metres) act('scale', { mPerWidth: metres / (px / mapInfo().w) }, 'The scale is saved');
    });
  }
  /**
   * Location on the map (GPS): at 2 or 3 places far apart (corners of the camp, the gate), tap the place on the map,
   * then give its GPS place: stand there with a phone, or copy it from Google Maps. Phones then show where they are.
   */
  function geoCard() {
    var pts = R.geoOf(D), m = mapInfo(), fit = R.geoFit(pts, m.w, m.h), on = !!S.geo;
    return '<div class="card"><h2>Location on the map (GPS)</h2><p>' +
      (fit ? '<b>Set</b> with ' + pts.length + ' points' + (pts.length > 2 ? ' (they agree within about ' + fit.error + ' m)' : '') + ': on the open search, phones can show where they are, live, and the way starts there.' :
        'Not set: phones cannot show where they are on the map.') +
      ' Give 2 or 3 points far apart (corners of the camp, the gate): tap the place on the map, then give its GPS place. A third point makes it more exact.</p>' +
      (pts.length ? '<div class="rf-list">' + pts.map(function (p, i) {
        return '<div class="rf-item"><b>Point ' + (i + 1) + '</b><span>' + p.lat.toFixed(6) + ', ' + p.lng.toFixed(6) + ' <button type="button" class="btn sm bad" data-geo-del="' + i + '">Remove</button></span></div>';
      }).join('') + '</div>' : '') +
      (on ? '<p class="rf-warn">' + (S.geo.pt ? 'Now give its GPS place.' : 'Tap the place on the map (zoom in to be exact).') + '</p>' : '') +
      (pts.length < R.MAX_GEO_POINTS ? '<button type="button" class="btn ' + (on ? '' : 'main') + '" id="geoAdd">' + (on ? 'Cancel' : '+ Add a point') + '</button>' : '') + '</div>';
  }
  function geoTap(pt) {
    S.geo.pt = pt;
    draw();
    map.setHere(pt, 'Point ' + (R.geoOf(D).length + 1));
    var phone = window.isSecureContext && navigator.geolocation;
    ask({
      title: 'GPS place of this point', ok: 'Save',
      html: '<p>Stand at this place with your phone and press <b>I am standing here</b>, or in Google Maps press and hold the same place and copy the numbers (e.g. 25.0712, 55.3070).</p>' +
        (phone ? '<button type="button" class="btn main" id="geoHere" style="margin-bottom:10px">📍 I am standing here</button><p class="hint" id="geoHereInfo"></p>' : '') +
        '<label class="rf-field">Latitude, longitude <input id="geoLL" inputmode="decimal" autocomplete="off" placeholder="e.g. 25.0712, 55.3070"></label>',
      onOpen: function () {
        if (!phone) { $('geoLL').focus(); return; }
        $('geoHere').onclick = function () {
          $('geoHereInfo').textContent = 'Finding where you are…';
          navigator.geolocation.getCurrentPosition(function (pos) {
            var c = pos.coords;
            $('geoLL').value = c.latitude.toFixed(7) + ', ' + c.longitude.toFixed(7);
            $('geoHereInfo').textContent = 'Found (±' + Math.round(c.accuracy) + ' m).' + (c.accuracy > 20 ? ' Not very exact: wait a little in the open and press again.' : '');
          }, function (err) {
            $('geoHereInfo').textContent = err && err.code === 1 ? 'Allow location for this page, then press again.' : 'Your place could not be found. Try in the open.';
          }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
        };
      },
      value: function () {
        var v = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec($('geoLL').value);
        var p = v && R.cleanGeoPoint({ x: pt[0], y: pt[1], lat: Number(v[1]), lng: Number(v[2]) });
        return p || '!Write the latitude and longitude, e.g. 25.0712, 55.3070.';
      }
    }).then(function (p) {
      S.geo = null;
      map.setHere(null);
      draw();
      if (p) act('geo', { pts: R.geoOf(D).concat([p]) }, 'The point is saved');
    });
  }

  /** Posters with a QR code: one for each place, so the way starts where the poster hangs. */
  function postersCard(open) {
    var ms = marks();
    return '<div class="card"><h2>Posters</h2><p>A poster with a QR code to print. Choose where it will hang, so the way to a room starts there.' +
      (open ? '' : ' <b>The open search is closed:</b> open it before hanging posters.') + '</p><div class="rf-list">' +
      ms.map(function (k) { return '<button type="button" class="rf-item" data-poster="' + esc(k.id) + '"><b>' + esc(k.name) + '</b><span>' + (R.isSpot(k) ? 'QR spot · ' : '') + 'Poster ↗</span></button>'; }).join('') +
      '<button type="button" class="rf-item" data-poster=""><b>No place</b><span>Poster ↗</span></button></div>' +
      '<p class="hint">' + (ms.length ? 'To hang a poster somewhere new, add a QR spot on the Draw page (+ Add a place).' : 'Add places or QR spots (Draw page, + Add a place) to make a poster for each of them.') + '</p></div>';
  }

  /** Makes a very large picture smaller in the browser, then puts it on the server. */
  function putPicture(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { tell('This picture cannot be used', 'Choose a PNG, JPEG or WebP picture of the layout.'); return; }
    if (S.working) return;
    S.working = true;
    Portal.toast('Reading the picture…', 8000);
    var url = URL.createObjectURL(file), img = new Image();
    img.onerror = function () { URL.revokeObjectURL(url); S.working = false; tell('This picture cannot be used', 'The browser could not open it. Export the layout again as PNG or JPEG.'); };
    img.onload = function () {
      var w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, MAX_SIDE / Math.max(w, h));
      var ready = k === 1 && file.size <= KEEP_BYTES ? Promise.resolve(file) : shrink(img, Math.round(w * k), Math.round(h * k));
      ready.then(function (blob) {
        URL.revokeObjectURL(url);
        Portal.toast('Saving the picture (' + (blob.size / 1048576).toFixed(1) + ' MB)…', 15000);
        return fetch(Portal.withCamp('/api/rooms/map') + '&fileName=' + encodeURIComponent(file.name), { method: 'PUT', credentials: 'same-origin', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } })
          .then(function (r) { return r.json().catch(function () { return null; }).then(function (d) { if (!r.ok) throw new Error((d && d.error) || 'Server error ' + r.status); return d; }); });
      }).then(function (d) {
        return server.seen(d.rev).then(function () { S.working = false; Portal.toast('The layout picture is saved'); draw(); makeParts(); });
      }).catch(function (e) {
        S.working = false;
        tell('The picture was not saved', e && e.message ? e.message : 'There is no connection to the server. Please try again.');
      });
    };
    img.src = url;
  }
  function shrink(img, w, h) {
    return new Promise(function (resolve, reject) {
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      var g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, w, h);
      c.toBlob(function (b) {
        if (b && b.type === 'image/webp') return resolve(b);
        c.toBlob(function (j) { if (j) resolve(j); else reject(new Error('The picture is too large for this browser. Export it smaller (at most ' + MAX_SIDE + ' pixels wide).')); }, 'image/jpeg', 0.9);
      }, 'image/webp', 0.9);
    });
  }
})();
