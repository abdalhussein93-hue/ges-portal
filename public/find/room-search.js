/*
 * Searching the camp map: the box where a room number is typed, the list of matches, and the card of the
 * room that is shown. Used by the Room Finder page (/rooms/) and the open search (/find/<camp>/).
 *
 *   var search = GESRoomSearch.create({input, results, card, map})   map: a GESMapView
 *   search.setData({places: [{id, b, block, r, n, x, y, w, h}], marks: [{id, name, x, y, w, h}]})
 *   search.show(placeId)     search.tapAt(x, y)     search.find(text)
 */
(function () {
  'use strict';
  var R = window.GESRooms;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  function create(o) {
    var places = [], marks = [], shown = null, timer = 0;

    function boxes() {
      return places.map(function (p) { return { id: p.id, x: p.x, y: p.y, w: p.w, h: p.h, kind: 'room', label: p.n }; })
        .concat(marks.map(function (m) { return { id: m.id, x: m.x, y: m.y, w: m.w, h: m.h, kind: 'mark', label: m.name }; }));
    }
    function setData(d) {
      places = (d && d.places) || [];
      marks = (d && d.marks) || [];
      o.map.setBoxes(boxes());
      if (shown && !find(shown)) clear();
      if (o.input.value && !o.results.hidden) list(o.input.value);
    }
    function find(id) {
      for (var i = 0; i < places.length; i++) if (places[i].id === id) return places[i];
      for (var j = 0; j < marks.length; j++) if (marks[j].id === id) return marks[j];
      return null;
    }

    function list(text) {
      var q = String(text || '').trim();
      if (!q) { o.results.innerHTML = ''; o.results.hidden = true; return []; }
      var found = R.search(places, q, 12);
      var key = R.key(q), hitMarks = marks.filter(function (m) { return key && R.key(m.name).indexOf(key) >= 0; }).slice(0, 5);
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

    function show(id) {
      var p = find(id);
      if (!p) return;
      shown = id;
      var isRoom = !!p.b;
      var label = isRoom ? p.n : p.name;
      o.map.focus(p, label);
      var near = isRoom ? R.nearestMark(p, marks) : null;
      o.card.innerHTML = '<div class="rs-card-main"><small>' + (isRoom ? 'Room' : 'Place') + '</small><b>' + esc(label) + '</b>' +
        (isRoom ? '<span>' + esc(p.block) + '</span>' : '') + (near ? '<span class="rs-near">Near: ' + esc(near.name) + '</span>' : '') + '</div>' +
        '<button type="button" class="rs-close" aria-label="Close">×</button>';
      o.card.hidden = false;
      o.results.hidden = true;
      if (document.activeElement === o.input) o.input.blur();
      if (o.onShow) o.onShow(p);
    }
    function clear() {
      shown = null;
      o.card.hidden = true;
      o.map.clearFocus();
      if (o.onShow) o.onShow(null);
    }

    /** A tap on the map shows the smallest box under the finger. */
    function tapAt(x, y) {
      var best = null, area = Infinity;
      places.concat(marks).forEach(function (p) {
        if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h && p.w * p.h < area) { best = p; area = p.w * p.h; }
      });
      if (best) show(best.id); else if (shown) clear();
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

    return {
      setData: setData, show: show, clear: clear, tapAt: tapAt,
      /** Shows the room typed (e.g. from the address), if it is on the map. */
      find: function (text) { o.input.value = text; var hits = list(text); if (hits.length) show(hits[0].id); return hits.length > 0; }
    };
  }

  window.GESRoomSearch = { create: create };
})();
