/*
 * Room Finder - the rules, used by the server and by the pages (/find-files/rooms-core.js).
 *
 * Document of one camp (key: Camps.docKey('rooms', campId)):
 *   { version: 1,
 *     map:      {w, h, ver, fileName, at, by, parts} | null    the layout picture (the file itself is in app_files,
 *                                                       name "map"); parts: true when its phone copies are made
 *                                                       (smaller copies and tiles, see mapLevels)
 *     places:   {p1: {b, r, x, y, w, h, at, by}}        a room of Camp Management (block b, room r) drawn on the map
 *     marks:    {k1: {name, x, y, w, h, kind?, at, by}} a place ("Main gate", "Gym") drawn on the map; kind "spot":
 *                                                       a QR spot, only a point where a poster hangs (see isSpot)
 *     paths:    {w1: {pts: [[x, y], ...], at, by}}      a walkway: the route to a room follows these lines
 *     settings: {open: true|false,                      open: anyone may search the map at /find without signing in
 *                                                       (closed until an Admin opens it)
 *                mPerWidth: 850,                        metres across the whole picture (for distances), if set
 *                home: {x, y, w, h},                    the part of the picture the map opens on (the camp, not
 *                                                       the empty paper around it), if set
 *                geo: {pts: [{x, y, lat, lng}]}} }      points of the picture with their GPS place, so a phone
 *                                                       can show where it is (see geoFit), if set
 * x, y, w, h are parts of the picture (0 to 1), so a sharper picture of the same layout keeps every box in place.
 * The rooms and their numbers come from Camp Management; the map never holds the names of the people in them.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GESRooms = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MIN_BOX = 0.0015;                        // smaller than this cannot be pointed at
  var MAX_MAP_BYTES = 15 * 1024 * 1024;
  var MAX_MAP_SIDE = 8000;
  var MAX_NAME = 60;
  var DEFAULT_CAMP_NAME = 'Global Village';    // Camp Management: a block with no camp written belongs here

  var isObj = function (v) { return v !== null && typeof v === 'object' && !Array.isArray(v); };

  /** What a person types and what is written match without spaces, dashes or case: "b1 10" = "B1-10". */
  function key(s) { return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, ''); }

  /** A box drawn on the map, or null if it is not one. */
  function cleanBox(b) {
    if (!isObj(b)) return null;
    var n = ['x', 'y', 'w', 'h'].map(function (k) { return Number(b[k]); });
    if (n.some(function (v) { return !isFinite(v); })) return null;
    var x = n[0], y = n[1], w = n[2], h = n[3];
    if (x < 0 || y < 0 || w < MIN_BOX || h < MIN_BOX || x + w > 1.0001 || y + h > 1.0001) return null;
    var r = function (v) { return Math.round(v * 1e6) / 1e6; };
    return { x: r(x), y: r(y), w: r(w), h: r(h) };
  }

  /** A landmark name people can read: 1-60 characters, nothing that could break a page. */
  function nameProblem(name) {
    var s = String(name == null ? '' : name).trim();
    if (!s) return 'Write the name of the place.';
    if (s.length > MAX_NAME) return 'A name can be at most ' + MAX_NAME + ' characters.';
    if (/[<>"'`\\\u0000-\u001f]/.test(s)) return 'A name cannot contain < > " \' ` or \\.';
    return null;
  }

  /**
   * The rooms of one camp in Camp Management, without the people in them.
   * @returns {{b, block, r, n, cat}[]}  b: block code, block: its name, r: room id, n: room number shown
   */
  function campRooms(campDoc, campName) {
    var out = [];
    var data = campDoc && isObj(campDoc.campData) ? campDoc.campData : {};
    var meta = campDoc && isObj(campDoc.BLOCKS_META) ? campDoc.BLOCKS_META : {};
    Object.keys(data).forEach(function (b) {
      if (b.charAt(0) === '_' || !isObj(data[b]) || !isObj(data[b].rooms)) return;
      var m = isObj(meta[b]) ? meta[b] : {};
      if ((m.camp || DEFAULT_CAMP_NAME) !== campName) return;
      var rooms = data[b].rooms;
      Object.keys(rooms).forEach(function (r) {
        var room = isObj(rooms[r]) ? rooms[r] : {};
        out.push({ b: b, block: String(m.name || ('Block ' + b)), r: r, n: String(room.number || r), cat: String(room.category || '') });
      });
    });
    return out.sort(function (a, c) { return natural(a.block, c.block) || natural(a.n, c.n); });
  }

  /** "B2" before "B10". */
  function natural(a, b) {
    return String(a).localeCompare(String(b), 'en', { numeric: true, sensitivity: 'base' });
  }

  /**
   * The places that match what was typed: the same room number first, then numbers that start with it,
   * then numbers that contain it. A block name alone ("Block B 3") finds the rooms of that block.
   * @param {{r, n, block}[]} list  places with their room number and block name
   * @returns the matches, best first (at most `max`)
   */
  function search(list, typed, max) {
    var q = key(typed);
    if (!q) return [];
    var scored = [];
    list.forEach(function (p) {
      var n = key(p.n), r = key(p.r), blk = key(p.block);
      var s = n === q || r === q ? 0 : n.indexOf(q) === 0 || r.indexOf(q) === 0 ? 1 : n.indexOf(q) >= 0 || r.indexOf(q) >= 0 ? 2 : blk === q ? 3 : -1;
      if (s >= 0) scored.push({ s: s, p: p });
    });
    scored.sort(function (a, b) { return a.s - b.s || natural(a.p.n, b.p.n); });
    return scored.slice(0, max || 12).map(function (x) { return x.p; });
  }

  /*
   * Places (marks) are of two kinds: a building or place people look for ("Gym", "Mosque"; kind left out), drawn as a
   * box and found by the search; or a QR spot (kind "spot"): only a point where a poster hangs ("Block A entrance"),
   * not drawn and not searched, but a scanned poster there starts the way at it.
   */
  var SPOT_SIZE = 0.004;
  function isSpot(m) { return !!(m && m.kind === 'spot'); }
  /** The small box kept for a QR spot at point pt ([x, y] of the picture), or null. */
  function spotBox(pt) {
    if (!Array.isArray(pt) || pt.length !== 2) return null;
    var x = Number(pt[0]), y = Number(pt[1]);
    if (!isFinite(x) || !isFinite(y) || x < 0 || y < 0 || x > 1 || y > 1) return null;
    var hx = Math.min(Math.max(x - SPOT_SIZE / 2, 0), 1 - SPOT_SIZE), hy = Math.min(Math.max(y - SPOT_SIZE / 2, 0), 1 - SPOT_SIZE);
    return cleanBox({ x: hx, y: hy, w: SPOT_SIZE, h: SPOT_SIZE });
  }

  /** The landmark closest to a box (by their centres), or null. */
  function nearestMark(box, marks) {
    var cx = box.x + box.w / 2, cy = box.y + box.h / 2, best = null, bestD = Infinity;
    (marks || []).forEach(function (m) {
      var d = Math.pow(m.x + m.w / 2 - cx, 2) + Math.pow(m.y + m.h / 2 - cy, 2);
      if (d < bestD) { bestD = d; best = m; }
    });
    return best;
  }

  /**
   * The kind and size of a picture from its first bytes (PNG, JPEG or WebP), or null.
   * @param {Uint8Array} b
   * @returns {{type: string, w: number, h: number}|null}
   */
  function imageInfo(b) {
    if (!b || b.length < 30) return null;
    var u16 = function (i) { return (b[i] << 8) | b[i + 1]; };
    var u32 = function (i) { return ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]; };
    var le16 = function (i) { return b[i] | (b[i + 1] << 8); };
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { type: 'image/png', w: u32(16), h: u32(20) };
    if (b[0] === 0xff && b[1] === 0xd8) {
      var i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        var mk = b[i + 1];
        if (mk === 0xd8 || mk === 0x01 || (mk >= 0xd0 && mk <= 0xd7) || mk === 0xff) { i += mk === 0xff ? 1 : 2; continue; }
        var len = u16(i + 2);
        // SOF0..SOF15 (not DHT C4, JPG C8, DAC CC) hold the size
        if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) return { type: 'image/jpeg', w: u16(i + 7), h: u16(i + 5) };
        i += 2 + len;
      }
      return null;
    }
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
      var kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
      if (kind === 'VP8X') return { type: 'image/webp', w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
      if (kind === 'VP8 ') return { type: 'image/webp', w: le16(26) & 0x3fff, h: le16(28) & 0x3fff };
      if (kind === 'VP8L') { var v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); return { type: 'image/webp', w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
    }
    return null;
  }

  /** Is the map open to everyone (/find)? Only after an Admin opens it. */
  function isOpen(doc) { return !!(doc && isObj(doc.settings) && doc.settings.open === true); }

  /** Metres across the whole picture, or 0 when the scale is not set. */
  function scaleOf(doc) {
    var v = doc && isObj(doc.settings) ? Number(doc.settings.mPerWidth) : 0;
    return isFinite(v) && v > 0 ? v : 0;
  }
  function cleanScale(v) {
    var n = Number(v);
    return isFinite(n) && n >= 1 && n <= 100000 ? Math.round(n * 100) / 100 : null;
  }

  // ------------------------------------------------------------------ walkways and the way to a room
  var MAX_PATH_POINTS = 300;

  /** A walkway drawn on the map: 2 to 300 points on the picture, or null. */
  function cleanPath(pts) {
    if (!Array.isArray(pts) || pts.length < 2 || pts.length > MAX_PATH_POINTS) return null;
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (!Array.isArray(p) || p.length !== 2) return null;
      var x = Number(p[0]), y = Number(p[1]);
      if (!isFinite(x) || !isFinite(y) || x < 0 || y < 0 || x > 1 || y > 1) return null;
      var q = [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6];
      if (!out.length || out[out.length - 1][0] !== q[0] || out[out.length - 1][1] !== q[1]) out.push(q);
    }
    return out.length >= 2 ? out : null;
  }

  function dist(a, b) { return Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1])); }
  /** The nearest point of segment ab to p: {t, pt, d}. */
  function project(p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    var t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    var pt = [a[0] + t * dx, a[1] + t * dy];
    return { t: t, pt: pt, d: dist(p, pt) };
  }
  /** Where segments ab and cd cross (inside both), or null. */
  function crossing(a, b, c, d) {
    var r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-12) return null;
    var t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
    return [a[0] + t * r[0], a[1] + t * r[1]];
  }

  /**
   * The walkways as one network. Work is done in pixels of the picture (w x h), so distances are true.
   * Ends that nearly touch are joined, a walkway that ends on another one joins it, and crossing walkways meet.
   * @param {{pts}[]} paths
   * @returns {{nodes: number[][], edges: number[][][], w, h}}  edges[i]: [[j, length], ...]
   */
  function buildNetwork(paths, w, h) {
    var tol = Math.max(w, h) * 0.006, nodes = [], segs = [];
    function nodeAt(p) {
      for (var i = 0; i < nodes.length; i++) if (dist(nodes[i], p) <= tol) return i;
      nodes.push(p);
      return nodes.length - 1;
    }
    (paths || []).forEach(function (path) {
      var ids = (path.pts || []).map(function (q) { return nodeAt([q[0] * w, q[1] * h]); });
      for (var i = 1; i < ids.length; i++) if (ids[i] !== ids[i - 1]) segs.push([ids[i - 1], ids[i]]);
    });
    var extra = segs.map(function () { return []; });
    for (var i = 0; i < segs.length; i++) {
      for (var j = i + 1; j < segs.length; j++) {
        var s1 = segs[i], s2 = segs[j];
        if (s1[0] === s2[0] || s1[0] === s2[1] || s1[1] === s2[0] || s1[1] === s2[1]) continue;
        var x = crossing(nodes[s1[0]], nodes[s1[1]], nodes[s2[0]], nodes[s2[1]]);
        if (x) { var k = nodeAt(x); extra[i].push(k); extra[j].push(k); }
      }
    }
    for (var n = 0; n < nodes.length; n++) {
      for (var g = 0; g < segs.length; g++) {
        if (segs[g][0] === n || segs[g][1] === n) continue;
        var pr = project(nodes[n], nodes[segs[g][0]], nodes[segs[g][1]]);
        if (pr.d <= tol && pr.t > 0 && pr.t < 1) extra[g].push(n);
      }
    }
    var edges = nodes.map(function () { return []; });
    var seen = {};
    function link(a, b) {
      if (a === b) return;
      var k = a < b ? a + ':' + b : b + ':' + a;
      if (seen[k]) return;
      seen[k] = 1;
      var l = dist(nodes[a], nodes[b]);
      edges[a].push([b, l]); edges[b].push([a, l]);
    }
    segs.forEach(function (s, idx) {
      var a = nodes[s[0]], b = nodes[s[1]];
      var on = [s[0]].concat(extra[idx], [s[1]]).map(function (id) { return { id: id, t: project(nodes[id], a, b).t }; });
      on.sort(function (p, q) { return p.t - q.t; });
      for (var m = 1; m < on.length; m++) link(on[m - 1].id, on[m].id);
    });
    // the parts of the network that are joined: part[i] is the same number for nodes that can reach each other
    var part = nodes.map(function () { return -1; }), parts = 0;
    for (var st = 0; st < nodes.length; st++) {
      if (part[st] !== -1) continue;
      var stack = [st]; part[st] = parts;
      while (stack.length) { var u = stack.pop(); edges[u].forEach(function (e) { if (part[e[0]] === -1) { part[e[0]] = parts; stack.push(e[0]); } }); }
      parts++;
    }
    return { nodes: nodes, edges: edges, w: w, h: h, part: part, parts: parts };
  }

  /**
   * The nearest points of the network to A and to B (pixels) on one joined part of it: the part where the two
   * together are nearest. So a short walkway that is not joined to the rest never stops the way.
   * @returns {{s, e}|null}  s, e: {a, b, pt, d}
   */
  function nearestPair(net, A, B) {
    var bestA = {}, bestB = {};
    net.edges.forEach(function (list, a) {
      list.forEach(function (e) {
        var b = e[0];
        if (b < a) return;
        var c = net.part ? net.part[a] : 0, pa = project(A, net.nodes[a], net.nodes[b]), pb = project(B, net.nodes[a], net.nodes[b]);
        if (!bestA[c] || pa.d < bestA[c].d) bestA[c] = { a: a, b: b, pt: pa.pt, d: pa.d };
        if (!bestB[c] || pb.d < bestB[c].d) bestB[c] = { a: a, b: b, pt: pb.pt, d: pb.d };
      });
    });
    var pick = null;
    Object.keys(bestA).forEach(function (c) { if (!pick || bestA[c].d + bestB[c].d < pick.s.d + pick.e.d) pick = { s: bestA[c], e: bestB[c] }; });
    return pick;
  }

  /**
   * The way from one point of the picture to another (parts 0..1), along the walkways.
   * @returns {{head: number[][], main: number[][], tail: number[][], length: number, direct: boolean}}
   *   head: from the start to the walkway, main: along the walkways, tail: from the walkway to the room.
   *   length is in parts of the picture's width. direct: there are no walkways, so the line goes straight.
   *   Both ends go to the same joined part of the walkways (see nearestPair), so a way is always found.
   */
  function route(net, from, to) {
    var w = net.w, h = net.h, A = [from[0] * w, from[1] * h], B = [to[0] * w, to[1] * h];
    var back = function (p) { return [Math.round(p[0] / w * 1e6) / 1e6, Math.round(p[1] / h * 1e6) / 1e6]; };
    var pair = nearestPair(net, A, B), s = pair && pair.s, e = pair && pair.e;
    if (!s || !e) return { head: [], main: [back(A), back(B)], tail: [], length: dist(A, B) / w, direct: true };
    var main;
    if ((s.a === e.a && s.b === e.b)) {
      main = [s.pt, e.pt];
    } else {
      // Dijkstra from the two ends of the start segment to the two ends of the end segment
      var n = net.nodes.length, best = new Array(n), prev = new Array(n), done = new Array(n);
      for (var i = 0; i < n; i++) { best[i] = Infinity; prev[i] = -1; }
      best[s.a] = dist(s.pt, net.nodes[s.a]); best[s.b] = Math.min(best[s.b], dist(s.pt, net.nodes[s.b]));
      var heap = [[best[s.a], s.a], [best[s.b], s.b]];
      var push = function (item) { heap.push(item); var c = heap.length - 1; while (c > 0) { var p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; var t = heap[p]; heap[p] = heap[c]; heap[c] = t; c = p; } };
      var pop = function () {
        var top = heap[0], last = heap.pop();
        if (heap.length) { heap[0] = last; var c = 0; for (;;) { var l = 2 * c + 1, r = l + 1, m = c; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === c) break; var t = heap[m]; heap[m] = heap[c]; heap[c] = t; c = m; } }
        return top;
      };
      heap.sort(function (x, y) { return x[0] - y[0]; });
      while (heap.length) {
        var cur = pop(), u = cur[1];
        if (done[u] || cur[0] > best[u]) continue;
        done[u] = true;
        net.edges[u].forEach(function (ed) {
          var v = ed[0], nd = best[u] + ed[1];
          if (nd < best[v]) { best[v] = nd; prev[v] = u; push([nd, v]); }
        });
      }
      var ea = best[e.a] + dist(net.nodes[e.a], e.pt), eb = best[e.b] + dist(net.nodes[e.b], e.pt);
      if (!isFinite(ea) && !isFinite(eb)) return { head: [], main: [back(A), back(B)], tail: [], length: dist(A, B) / w, direct: true };
      var last = ea <= eb ? e.a : e.b, chain = [];
      for (var k = last; k !== -1; k = prev[k]) chain.unshift(net.nodes[k]);
      main = [s.pt].concat(chain, [e.pt]);
    }
    var len = dist(A, s.pt) + dist(e.pt, B);
    for (var q = 1; q < main.length; q++) len += dist(main[q - 1], main[q]);
    return { head: [back(A), back(s.pt)], main: main.map(back), tail: [back(e.pt), back(B)], length: len / w, direct: false };
  }

  // ------------------------------------------------------------------ phone copies of the picture
  /*
   * A large picture (e.g. 6000 x 4241) is too heavy for a phone. So it is kept in levels: level 0 is one small copy
   * (at most BASE_SIDE pixels), each next level is twice as sharp, up to the picture itself. Levels after 0 are cut
   * into tiles of TILE pixels, and a phone only loads the tiles it shows, at the sharpness it needs.
   * Part names: "0-0-0" (level 0), "<level>-<column>-<row>".
   */
  var TILE = 1024, BASE_SIDE = 1600, MAX_PART_BYTES = 4 * 1024 * 1024;

  /** The levels of a picture of w x h: [{w, h, cols, rows}], smallest first. */
  function mapLevels(w, h) {
    var out = [], k = 0;
    while (k < 6) {
      var lw = Math.max(1, Math.round(w / Math.pow(2, k))), lh = Math.max(1, Math.round(h / Math.pow(2, k)));
      out.unshift({ w: lw, h: lh, cols: Math.ceil(lw / TILE), rows: Math.ceil(lh / TILE) });
      if (Math.max(lw, lh) <= BASE_SIDE) break;
      k++;
    }
    out[0].cols = 1; out[0].rows = 1; // level 0 is one picture
    return out;
  }
  /** Every part of a picture: [{name, level, col, row, w, h}] (w, h: its size in pixels). */
  function mapParts(w, h) {
    var out = [];
    mapLevels(w, h).forEach(function (L, level) {
      for (var r = 0; r < L.rows; r++) {
        for (var c = 0; c < L.cols; c++) {
          var pw = level ? Math.min(TILE, L.w - c * TILE) : L.w, ph = level ? Math.min(TILE, L.h - r * TILE) : L.h;
          out.push({ name: level + '-' + c + '-' + r, level: level, col: c, row: r, w: pw, h: ph });
        }
      }
    });
    return out;
  }
  /** The part of that name of a picture of w x h, or null. */
  function mapPart(w, h, name) {
    if (!/^\d{1,2}-\d{1,3}-\d{1,3}$/.test(String(name))) return null;
    var all = mapParts(w, h);
    for (var i = 0; i < all.length; i++) if (all[i].name === name) return all[i];
    return null;
  }
  /** Where the map opens: the part set by an Admin, or the whole picture. */
  function homeOf(doc) {
    var h = doc && isObj(doc.settings) ? cleanBox(doc.settings.home) : null;
    return h && h.w >= 0.05 && h.h >= 0.05 ? h : null;
  }

  // ------------------------------------------------------------------ the phone's place on the map (GPS)
  /*
   * An Admin ties the map to the ground once: at 2 or more points far apart, a point of the picture and its GPS place
   * (settings.geo.pts: [{x, y, lat, lng}]). From them the best fit of a turn, a size and a shift is found (least
   * squares), and a phone's GPS place becomes a point of the picture.
   */
  var MAX_GEO_POINTS = 8, GEO_MIN_SPAN_M = 30;
  function cleanGeoPoint(p) {
    if (!isObj(p)) return null;
    var x = Number(p.x), y = Number(p.y), lat = Number(p.lat), lng = Number(p.lng);
    if (![x, y, lat, lng].every(isFinite) || x < 0 || x > 1 || y < 0 || y > 1 || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    var r = function (v, k) { return Math.round(v * k) / k; };
    return { x: r(x, 1e6), y: r(y, 1e6), lat: r(lat, 1e7), lng: r(lng, 1e7) };
  }
  /** Metres east and south of (lat0, lng0): south, because the picture's y goes down. */
  function metres(lat, lng, lat0, lng0) {
    return [(lng - lng0) * Math.cos(lat0 * Math.PI / 180) * 111320, -(lat - lat0) * 110540];
  }
  /**
   * The fit of the points (see above) for a picture of w x h pixels, or null with fewer than 2 points or points too
   * close together. {lat0, lng0, a: [re, im], b: [re, im], error: metres (0 with 2 points)}: pixel = a * metres + b,
   * in complex numbers (a turns and sizes, b shifts).
   */
  function geoFit(pts, w, h) {
    var list = (pts || []).map(cleanGeoPoint).filter(Boolean);
    if (list.length < 2) return null;
    var lat0 = list[0].lat, lng0 = list[0].lng;
    var P = list.map(function (p) { return { m: metres(p.lat, p.lng, lat0, lng0), z: [p.x * w, p.y * h] }; });
    var span = 0;
    P.forEach(function (p) { P.forEach(function (q) { span = Math.max(span, Math.hypot(p.m[0] - q.m[0], p.m[1] - q.m[1])); }); });
    if (span < GEO_MIN_SPAN_M) return null;
    var n = P.length, mw = [0, 0], mz = [0, 0];
    P.forEach(function (p) { mw[0] += p.m[0] / n; mw[1] += p.m[1] / n; mz[0] += p.z[0] / n; mz[1] += p.z[1] / n; });
    var num = [0, 0], den = 0;
    P.forEach(function (p) {
      var dw = [p.m[0] - mw[0], p.m[1] - mw[1]], dz = [p.z[0] - mz[0], p.z[1] - mz[1]];
      // (dz) * conj(dw)
      num[0] += dz[0] * dw[0] + dz[1] * dw[1]; num[1] += dz[1] * dw[0] - dz[0] * dw[1];
      den += dw[0] * dw[0] + dw[1] * dw[1];
    });
    var a = [num[0] / den, num[1] / den], b = [mz[0] - (a[0] * mw[0] - a[1] * mw[1]), mz[1] - (a[0] * mw[1] + a[1] * mw[0])];
    var fit = { lat0: lat0, lng0: lng0, a: a, b: b, w: w, h: h, error: 0 };
    if (n > 2) {
      var k = Math.hypot(a[0], a[1]), sum = 0;   // pixels per metre
      P.forEach(function (p, i) { var q = geoPoint(fit, list[i].lat, list[i].lng); sum += Math.pow((q[0] * w - p.z[0]) / k, 2) + Math.pow((q[1] * h - p.z[1]) / k, 2); });
      fit.error = Math.round(Math.sqrt(sum / n) * 10) / 10;
    }
    return fit;
  }
  /** A GPS place as a point of the picture ([x, y], parts; may be outside 0..1 when off the map). */
  function geoPoint(fit, lat, lng) {
    var m = metres(lat, lng, fit.lat0, fit.lng0), a = fit.a, b = fit.b;
    return [(a[0] * m[0] - a[1] * m[1] + b[0]) / fit.w, (a[0] * m[1] + a[1] * m[0] + b[1]) / fit.h];
  }
  /** The GPS points of a camp's map. */
  function geoOf(doc) {
    var g = doc && isObj(doc.settings) && isObj(doc.settings.geo) && Array.isArray(doc.settings.geo.pts) ? doc.settings.geo.pts : [];
    return g.map(cleanGeoPoint).filter(Boolean);
  }

  /** "240 m · 3 min walk" for a length in parts of the picture's width, or '' without a scale. */
  function walkText(length, mPerWidth) {
    if (!(mPerWidth > 0)) return '';
    var m = length * mPerWidth, rounded = m < 100 ? Math.max(5, Math.round(m / 5) * 5) : Math.round(m / 10) * 10;
    return rounded + ' m · ' + Math.max(1, Math.ceil(m / 75)) + ' min walk';
  }

  return {
    MIN_BOX: MIN_BOX, MAX_MAP_BYTES: MAX_MAP_BYTES, MAX_MAP_SIDE: MAX_MAP_SIDE, DEFAULT_CAMP_NAME: DEFAULT_CAMP_NAME, MAX_PATH_POINTS: MAX_PATH_POINTS,
    key: key, cleanBox: cleanBox, nameProblem: nameProblem, campRooms: campRooms, natural: natural,
    search: search, nearestMark: nearestMark, imageInfo: imageInfo, isOpen: isOpen, scaleOf: scaleOf, cleanScale: cleanScale,
    cleanPath: cleanPath, buildNetwork: buildNetwork, route: route, walkText: walkText,
    isSpot: isSpot, spotBox: spotBox,
    MAX_GEO_POINTS: MAX_GEO_POINTS, GEO_MIN_SPAN_M: GEO_MIN_SPAN_M, cleanGeoPoint: cleanGeoPoint, geoFit: geoFit, geoPoint: geoPoint, geoOf: geoOf,
    TILE: TILE, MAX_PART_BYTES: MAX_PART_BYTES, mapLevels: mapLevels, mapParts: mapParts, mapPart: mapPart, homeOf: homeOf
  };
});
