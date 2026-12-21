/*
 * The open search of the camp map (/find/<camp>/): no sign-in, only room numbers, places and walkways, never who
 * lives in a room.
 *   /find/<camp>/?from=k1      the person stands at landmark k1 (the place of the poster they scanned)
 *   /find/<camp>/?r=B1-10      opens that room
 */
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  var camp = (location.pathname.split('/')[2] || '').toLowerCase();
  var ask = new URLSearchParams(location.search);
  var map = window.GESMapView.create($('map'), {
    onTap: function (x, y) { search.tapAt(x, y); },
    // moving the map folds the card to one line, so more of the map is in sight
    onMove: function () { if (!$('card').hidden) $('card').classList.add('mini'); },
    padBottom: function () { return $('card').hidden ? 0 : $('card').offsetHeight + 20; },
    padTop: function () { var top = document.querySelector('.fd-top'); return top.getBoundingClientRect().bottom; }
  });
  map.setEmptyText('Loading the map…');
  var search = window.GESRoomSearch.create({
    input: $('q'), results: $('results'), card: $('card'), map: map, from: ask.get('from'),
    // on a phone a tap beside the room is often by chance: it folds the card, it does not lose the way
    onMiss: function () { $('card').classList.add('mini'); },
    onShow: function (p) { $('card').classList.remove('mini'); document.body.classList.toggle('carded', !!p); }
  });
  // a tap on the folded card opens it again
  $('card').addEventListener('click', function (e) {
    if (this.classList.contains('mini') && !e.target.closest('.rs-close')) this.classList.remove('mini');
  });

  fetch('/api/find/' + encodeURIComponent(camp), { credentials: 'omit' }).then(function (r) {
    return r.json().catch(function () { return null; }).then(function (d) {
      if (!r.ok) throw new Error((d && d.error) || 'The map could not be opened.');
      return d;
    });
  }).then(function (d) {
    $('campName').textContent = d.camp.name;
    document.title = 'Find a room · ' + d.camp.name;
    var base = '/api/find/' + encodeURIComponent(camp);
    // the phone copies, once an Admin made them: a phone never opens the whole (very large) picture
    var parts = d.map.parts ? { levels: window.GESRooms.mapLevels(d.map.w, d.map.h), tile: window.GESRooms.TILE,
      url: function (name) { return base + '/part/' + name + '?v=' + d.map.ver; } } : null;
    map.setHome(d.home);
    map.setPicture(base + '/map?v=' + d.map.ver, d.map.w, d.map.h, parts);
    search.setData(d);
    $('q').disabled = false;
    if (ask.get('r')) search.find(ask.get('r'));
    else if (search.here()) map.showAround(search.here(), 0.3); // a scanned poster: start where the person stands
  }).catch(function (e) {
    map.setEmptyText(e && e.message ? e.message : 'There is no connection to the server. Please try again.');
  });
})();
