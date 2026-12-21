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
    padBottom: function () { return $('card').hidden ? 0 : $('card').offsetHeight + 20; },
    padTop: function () { var top = document.querySelector('.fd-top'); return top.getBoundingClientRect().bottom; }
  });
  map.setEmptyText('Loading the map…');
  var search = window.GESRoomSearch.create({
    input: $('q'), results: $('results'), card: $('card'), map: map, from: ask.get('from'),
    onShow: function (p) { document.body.classList.toggle('carded', !!p); }
  });

  fetch('/api/find/' + encodeURIComponent(camp), { credentials: 'omit' }).then(function (r) {
    return r.json().catch(function () { return null; }).then(function (d) {
      if (!r.ok) throw new Error((d && d.error) || 'The map could not be opened.');
      return d;
    });
  }).then(function (d) {
    $('campName').textContent = d.camp.name;
    document.title = 'Find a room · ' + d.camp.name;
    map.setPicture('/api/find/' + encodeURIComponent(camp) + '/map?v=' + d.map.ver, d.map.w, d.map.h);
    search.setData(d);
    $('q').disabled = false;
    if (ask.get('r')) search.find(ask.get('r'));
  }).catch(function (e) {
    map.setEmptyText(e && e.message ? e.message : 'There is no connection to the server. Please try again.');
  });
})();
