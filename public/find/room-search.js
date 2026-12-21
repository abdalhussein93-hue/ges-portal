/*
 * Searching the camp map: the box where a room number is typed, the list of matches, and the card of the
 * room that is shown, with the way to it. Used by the Room Finder page (/rooms/) and the open search (/find/<camp>/).
 *
 *   var search = GESRoomSearch.create({input, results, card, map, from})   map: a GESMapView, from: a landmark id
 *     onShow(place | null): a place is shown (or none); onMiss(): a tap beside every box (default: close the card)
 *   search.setData({places: [{id, b, block, r, n, x, y, w, h}], marks: [{id, name, x, y, w, h}],
 *                   paths: [{id, pts}], mPerWidth, map: {w, h}})
 *   search.show(placeId)     search.tapAt(x, y)     search.find(text)     search.setFrom(markId | 'gps')     search.here()
 *   search.setGps({pt: [x, y], acc} | null)   the phone's place; options canLocate() (offer "My location"),
 *                                             onFrom(from) (the start was changed, e.g. to 'gps')
 * QR spots (places of kind "spot") can be where the way starts, but are not drawn, searched or tapped.
 * "From" is where the person stands (the place of the poster they scanned, or one they pick): the way to the
 * room starts there and follows the walkways.
 */
(function () {
  'use strict';
  var R = window.GESRooms;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function centre(b) { return [b.x + b.w / 2, b.y + b.h / 2]; }

  function create(o) {
    var places = [], marks = [], net = null, mPerWidth = 0, mapW = 1, mapH = 1, shown = null, timer = 0, from = o.from || null;
    var gps = null; // the phone's place on the map: {pt: [x, y], acc: metres} (from = GPS)
    var GPS = 'gps';
    var notSpot = function (m) { return !R.isSpot(m); };

    function boxes() {
      return places.map(function (p) { return { id: p.id, x: p.x, y: p.y, w: p.w, h: p.h, kind: 'room', label: p.n }; })
        .concat(marks.map(function (m) { return { id: m.id, x: m.x, y: m.y, w: m.w, h: m.h, kind: R.isSpot(m) ? 'spot' : 'mark', label: m.name }; }));
    }
    /** Where the way starts: the place picked (or scanned), or the phone's place. */
    function start() {
      if (from === GPS) return gps ? gps.pt : null;
      var m = from && mark(from);
      return m ? centre(m) : null;
    }
    function setData(d) {
      places = (d && d.places) || [];
      marks = (d && d.marks) || [];
      mPerWidth = (d && d.mPerWidth) || 0;
      var size = d && d.map;
      mapW = size && size.w || 1; mapH = size && size.h || 1;
      net = size && size.w && d.paths && d.paths.length ? R.buildNetwork(d.paths, size.w, size.h) : null;
      if (o.showPaths) o.map.setLines((d.paths || []).map(function (p) { return { id: p.id, pts: p.pts, kind: 'path' }; }));
      o.map.setBoxes(boxes());
      if (from && from !== GPS && !mark(from)) from = null;
      showHere();
      if (shown && !find(shown)) clear();
      if (o.input.value && !o.results.hidden) list(o.input.value);
    }
    function find(id) {
      for (var i = 0; i < places.length; i++) if (places[i].id === id) return places[i];
      return mark(id);
    }
    function mark(id) {
      for (var j = 0; j < marks.length; j++) if (marks[j].id === id) return marks[j];
      return null;
    }
    function showHere() {
      var pt = start();
      o.map.setHere(pt, pt ? (from === GPS && gps && gps.acc ? 'You are here (±' + Math.round(gps.acc) + ' m)' : 'You are here') : '');
    }

    function list(text) {
      var q = String(text || '').trim();
      if (!q) { o.results.innerHTML = ''; o.results.hidden = true; return []; }
      var found = R.search(places, q, 12);
      var key = R.key(q), hitMarks = marks.filter(function (m) { return notSpot(m) && key && R.key(m.name).indexOf(key) >= 0; }).slice(0, 5);
      if (!found.length && !hitMarks.length) {
        o.results.innerHTML = '<p class="rs-none">No room <b>' + esc(q) + '</b> on the map. Check the number, or ask the camp office.</p>';
      } else {
        o.results.innerHTML = found.map(function (p) {
          return '<button type="button" class="rs-hit" data-id="' + esc(p.id) + '"><b>' + esc(p.n) + '</b><span>' + esc(p.block) + '</span></button>';
        }).join('') + hitMarks.map(function (m) {
          return '<button type="button" class="rs-hit mark" data-id="' + esc(m.id) + '"><b>' + esc(m.name) + '</b><span>Place</span></button>';
        }).join('');
      }
      o.results.hidden = false;
      return found.concat(hitMarks);
    }

    /** The card: the room, where the person stands, and how far it is. */
    function drawCard(p, way) {
      var isRoom = !!p.b, label = isRoom ? p.n : p.name;
      var near = isRoom ? R.nearestMark(p, marks.filter(notSpot)) : null;
      var choices = marks.filter(function (m) { return m.id !== p.id; })
        .sort(function (a, b) { return R.natural(a.name, b.name); });
      if (o.canLocate && o.canLocate()) choices.unshift({ id: GPS, name: '📍 My location (live)' });
      var walk = way ? R.walkText(way.length, mPerWidth) : '';
      var waiting = from === GPS && !gps;
      o.card.innerHTML =
        '<div class="rs-card-head"><div class="rs-card-main"><b>' + esc(label) + '</b>' +
        '<span>' + (isRoom ? esc(p.block) + (near && !way ? ' · near ' + esc(near.name) : '') : 'Place') + '</span>' +
        (walk ? '<span class="rs-sum">' + esc(walk.split(' · ')[0]) + '</span>' : '') + '</div>' +
        '<button type="button" class="rs-close" aria-label="Close">×</button></div>' +
        (choices.length ? '<div class="rs-way"><label class="rs-from"><span class="rs-from-dot" aria-hidden="true"></span><span class="rs-sr">I am at</span>' +
          '<select class="rs-from-pick"><option value="">Where are you now?</option>' + choices.map(function (m) {
            return '<option value="' + esc(m.id) + '"' + (m.id === from ? ' selected' : '') + '>' + esc(m.name) + '</option>';
          }).join('') + '</select></label>' +
          (way ? '<div class="rs-walk">' + (walk ? '<b>' + esc(walk) + '</b>' : '') + (way.direct ? '<span>Straight line: the walkways are not on the map yet.</span>' : '<span>Follow the blue line</span>') + '</div>' :
            '<div class="rs-walk"><span>' + (waiting ? 'Finding where you are…' : 'Choose where you are to see the way.') + '</span></div>') + '</div>' : '');
      o.card.hidden = false;
    }

    function wayTo(p) {
      var a = from !== p.id ? start() : null;
      return a ? R.route(net || { nodes: [], edges: [], w: mapW, h: mapH }, a, centre(p)) : null;
    }
    function show(id) {
      var p = find(id);
      if (!p) return;
      shown = id;
      clearTimeout(timer);
      var label = p.b ? p.n : p.name;
      var way = wayTo(p);
      drawCard(p, way);
      o.map.setRoute(way);
      o.results.hidden = true;
      if (document.activeElement === o.input) o.input.blur();
      // first the page sets itself out around the card, then the map shows the room in the space left
      if (o.onShow) o.onShow(p);
      if (way) {
        o.map.focus(p, label, true);
        o.map.frame(way.head.concat(way.main, way.tail, [[p.x, p.y], [p.x + p.w, p.y + p.h]]));
      } else {
        o.map.focus(p, label);
      }
    }
    function clear() {
      shown = null;
      o.card.hidden = true;
      o.map.clearFocus();
      o.map.setRoute(null);
      if (o.onShow) o.onShow(null);
    }
    function setFrom(id) {
      from = id === GPS || (id && mark(id)) ? id : null;
      showHere();
      if (shown) show(shown);
      if (o.onFrom) o.onFrom(from);
    }
    /**
     * The phone's place on the map moved ({pt, acc} or null). While the way starts there, the dot and the way follow
     * it quietly: the map is not moved and nothing flashes.
     */
    function setGps(g) {
      var first = !gps && g;
      gps = g || null;
      if (from !== GPS) return;
      showHere();
      if (!shown) return;
      if (first) { show(shown); return; }
      var p = find(shown), way = p && wayTo(p);
      if (!p) return;
      drawCard(p, way);
      o.map.setRoute(way, true);
    }

    /** A tap on the map shows the smallest box under the finger (QR spots are not shown). */
    function tapAt(x, y) {
      var best = null, area = Infinity;
      places.concat(marks.filter(notSpot)).forEach(function (p) {
        if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h && p.w * p.h < area) { best = p; area = p.w * p.h; }
      });
      if (best) show(best.id);
      else if (shown) { if (o.onMiss) o.onMiss(); else clear(); }
    }

    o.input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { list(o.input.value); }, 120);
    });
    o.input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var hits = list(o.input.value);
        if (hits.length) show(hits[0].id);
      } else if (e.key === 'Escape') { o.input.value = ''; list(''); }
    });
    o.input.addEventListener('focus', function () { if (o.input.value) list(o.input.value); });
    o.results.addEventListener('click', function (e) { var b = e.target.closest('[data-id]'); if (b) show(b.dataset.id); });
    o.card.addEventListener('click', function (e) { if (e.target.closest('.rs-close')) clear(); });
    o.card.addEventListener('change', function (e) { if (e.target.matches('.rs-from-pick')) setFrom(e.target.value); });

    return {
      setData: setData, show: show, clear: clear, tapAt: tapAt, setFrom: setFrom, setGps: setGps,
      from: function () { return from; },
      /** Where the person stands ([x, y] of the picture), or null. */
      here: start,
      /** Shows the room typed (e.g. from the address), if it is on the map. */
      find: function (text) { o.input.value = text; var hits = list(text); if (hits.length) show(hits[0].id); return hits.length > 0; }
    };
  }

  window.GESRoomSearch = { create: create };
})();
