/*
 * The open search of the camp map (/find/<camp>/): no sign-in, only room numbers, places and walkways, never who
 * lives in a room.
 *   /find/<camp>/?from=k1      the person stands at landmark k1 (the place of the poster they scanned)
 *   /find/<camp>/?r=B1-10      opens that room
 * With the map's GPS points set by an Admin, the ◎ button shows the phone's place live, and the way starts there.
 */
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  var camp = (location.pathname.split('/')[2] || '').toLowerCase();
  var ask = new URLSearchParams(location.search);
  var map = window.GESMapView.create($('map'), {
    showAll: false, // only the places and the room shown: fast on phones
    onTap: function (x, y) { search.tapAt(x, y); },
    // moving the map folds the card to one line, so more of the map is in sight
    onMove: function () { if (!$('card').hidden) $('card').classList.add('mini'); },
    padBottom: function () { return $('card').hidden ? 0 : $('card').offsetHeight + 20; },
    padTop: function () { var top = document.querySelector('.fd-top'); return top.getBoundingClientRect().bottom; }
  });
  map.setEmptyText('Loading the map…');
  var geo = null; // the fit of the map's GPS points (set by an Admin), or null
  var search = window.GESRoomSearch.create({
    input: $('q'), results: $('results'), card: $('card'), map: map, from: ask.get('from'),
    // on a phone a tap beside the room is often by chance: it folds the card, it does not lose the way
    onMiss: function () { $('card').classList.add('mini'); },
    onShow: function (p) { $('card').classList.remove('mini'); document.body.classList.toggle('carded', !!p); },
    canLocate: function () { return !!geo; },
    onFrom: function (from) { if (from === 'gps') locate.start(); else locate.stop(); }
  });

  function toast(text) {
    var t = document.querySelector('.fd-toast') || document.body.appendChild(document.createElement('div'));
    t.className = 'fd-toast'; t.setAttribute('role', 'status'); t.textContent = text; t.hidden = false;
    clearTimeout(toast.timer); toast.timer = setTimeout(function () { t.hidden = true; }, 4500);
  }

  /**
   * The phone's place, followed live (GPS) while the button is on. Only on this phone: the place is never sent
   * anywhere. The way to the room shown starts there and follows as the person walks.
   */
  var locate = (function () {
    var watch = null, first = true, last = null, btn = $('locate');
    function set(state) { btn.classList.toggle('on', state === 'on'); btn.classList.toggle('busy', state === 'busy'); btn.setAttribute('aria-pressed', state ? 'true' : 'false'); }
    function stop() {
      if (watch === null) return;
      navigator.geolocation.clearWatch(watch); watch = null; last = null;
      set('');
      search.setGps(null);
      if (search.from() === 'gps') search.setFrom(null);
    }
    function start() {
      if (watch !== null || !geo) return;
      first = true; set('busy');
      watch = navigator.geolocation.watchPosition(function (pos) {
        var c = pos.coords, pt = window.GESRooms.geoPoint(geo, c.latitude, c.longitude);
        if (pt[0] < -0.05 || pt[0] > 1.05 || pt[1] < -0.05 || pt[1] > 1.05) {
          toast('You seem to be outside the camp, so you are not on the map.'); stop(); return;
        }
        // a step smaller than a metre or two only shakes the dot
        if (last && Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 0.0004) return;
        last = pt;
        set('on');
        if (search.from() !== 'gps') search.setFrom('gps');
        search.setGps({ pt: pt, acc: c.accuracy });
        if (first) { first = false; if (!document.body.classList.contains('carded')) map.showAround(pt, 0.2); }
      }, function (err) {
        toast(err && err.code === 1 ? 'Allow location for this page in your phone, then tap the button again.' : 'Your place could not be found. Try in the open, away from buildings.');
        stop();
      }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 30000 });
    }
    btn.onclick = function () { if (watch === null) start(); else stop(); };
    return { start: start, stop: stop, offer: function (on) { btn.hidden = !on; } };
  })();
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
    geo = d.geo && window.isSecureContext && navigator.geolocation ? d.geo : null;
    locate.offer(!!geo);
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
