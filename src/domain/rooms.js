/*
 * Room Finder - the rules, used by the server and by the pages (/find-files/rooms-core.js).
 *
 * Document of one camp (key: Camps.docKey('rooms', campId)):
 *   { version: 1,
 *     map:      {w, h, ver, fileName, at, by} | null    the layout picture (the file itself is in app_files, name "map")
 *     places:   {p1: {b, r, x, y, w, h, at, by}}        a room of Camp Management (block b, room r) drawn on the map
 *     marks:    {k1: {name, x, y, w, h, at, by}}        a landmark ("Main gate", "Sr. Dining Hall") drawn on the map
 *     settings: {open: true|false} }                    open: anyone may search the map at /find without signing in
 *                                                       (closed until an Admin opens it)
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

  return {
    MIN_BOX: MIN_BOX, MAX_MAP_BYTES: MAX_MAP_BYTES, MAX_MAP_SIDE: MAX_MAP_SIDE, DEFAULT_CAMP_NAME: DEFAULT_CAMP_NAME,
    key: key, cleanBox: cleanBox, nameProblem: nameProblem, campRooms: campRooms, natural: natural,
    search: search, nearestMark: nearestMark, imageInfo: imageInfo, isOpen: isOpen
  };
});
