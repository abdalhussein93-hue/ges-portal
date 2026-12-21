/*
 * The open search of the camp map (/find/<camp>/): no sign-in, only room numbers and places, never who
 * lives in a room. /find/<camp>/?r=B1-10 opens that room.
 */
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  var camp = (location.pathname.split('/')[2] || '').toLowerCase();
  var map = window.GESMapView.create($('map'), { onTap: function (x, y) { search.tapAt(x, y); } });
  map.setEmptyText('Loading the map…');
  var search = window.GESRoomSearch.create({ input: $('q'), results: $('results'), card: $('card'), map: map });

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
    var asked = new URLSearchParams(location.search).get('r');
    if (asked) search.find(asked); else $('q').focus();
  }).catch(function (e) {
    map.setEmptyText(e && e.message ? e.message : 'There is no connection to the server. Please try again.');
  });
})();
