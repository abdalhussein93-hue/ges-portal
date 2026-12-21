'use strict';
/**
 * Every step of Room Finder: the layout picture, rooms and landmarks drawn on it, and the search.
 *
 * Each step runs on the newest data, one at a time (DocumentService.applyChange), and is either saved
 * completely or not at all. A room can only be drawn if it is a room of this camp in Camp Management.
 * A new layout picture keeps the one before it (file "map-before"), and a backup of the drawn boxes is
 * made first, so nothing is lost when the picture is replaced.
 */
const Rooms = require('../domain/rooms');
const Camps = require('../domain/camps');
const { cleanOps } = require('../domain/operations');
const { UserError } = require('../domain/apps/common');

const APP = 'rooms', MAP = 'map', MAP_BEFORE = 'map-before', PART = 'part:'; // a phone copy: "part:<ver>:<name>"
const MAX_PLACES = 20000, MAX_MARKS = 500, MAX_PATHS = 3000;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => (isObj(o) && typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);
const set = (p, v) => ({ o: 's', p, v });
const del = p => ({ o: 'd', p });
/** The next free id of a list: p1, p2, ... */
function numbering(list, letter) {
  let next = Object.keys(list || {}).reduce((m, id) => Math.max(m, Number(id.slice(letter.length)) || 0), 0) + 1;
  return () => `${letter}${next++}`;
}
function emptyDoc() { return { version: 1, map: null, places: {}, marks: {}, paths: {}, settings: {} }; }

class NothingToSave extends Error {
  constructor(result) { super('nothing to save'); this.result = result; }
}

class RoomsService {
  /** @param {{documents, files, camps, live, audit, now?}} deps */
  constructor({ documents, files, camps, live, audit, now = () => new Date() }) {
    Object.assign(this, { documents, files, camps, live, audit, now });
  }

  key(campId) { return Camps.docKey(APP, campId); }
  stamp(user) { return { by: user.name || user.username, byUser: user.username, at: this.now().toISOString() }; }
  record(user, campId, action, details, ip) { return this.audit.record({ username: user.username, appId: this.key(campId), action, details, ip }); }

  /** The camp, or a 404 for a camp that does not exist (any more). */
  camp(campId) {
    const c = this.camps.get(campId);
    if (!c || c.deletedAt) throw new UserError('There is no such camp.', 404);
    return c;
  }

  /** The rooms of the camp in Camp Management (no people). */
  campRooms(campId) {
    const { doc } = this.documents.get('camp');
    return Rooms.campRooms(doc, this.camp(campId).name);
  }

  doc(campId) {
    this.camp(campId);
    const { doc } = this.documents.get(this.key(campId));
    return isObj(doc) ? doc : emptyDoc();
  }

  /** Saves one step. `build(doc)` returns {ops, result} (or throws a UserError) on the newest data. */
  async save(user, campId, build) {
    this.camp(campId);
    const key = this.key(campId);
    let result;
    const { rev } = this.documents.get(key);
    try {
      const saved = await this.documents.applyChange(key, user.username, rev, current => {
        const fresh = !isObj(current) || !isObj(current.places);
        const doc = fresh ? emptyDoc() : current;
        const step = build(doc);
        result = step.result || {};
        if (!step.ops.length) throw new NothingToSave(result);
        const first = fresh ? Object.entries(emptyDoc()).map(([k, v]) => set([k], v)) : [];
        return cleanOps(first.concat(step.ops), 'markup').ops;
      });
      this.live.broadcast(key, 'change', { rev: saved.rev, by: user.username, clientId: '' });
      return Object.assign({ rev: saved.rev }, result);
    } catch (err) {
      if (err instanceof NothingToSave) return Object.assign({ rev }, err.result);
      throw err;
    }
  }

  // ------------------------------------------------------------------ the layout picture
  /**
   * Puts a new layout picture (PNG, JPEG or WebP). The picture before it is kept as "map-before", and the
   * boxes drawn on it stay: they are parts of the picture, so a new picture of the same layout fits them.
   */
  async setMap(user, campId, content, fileName, ip) {
    this.camp(campId);
    if (!content || !content.length) throw new UserError('The picture is empty.');
    if (content.length > Rooms.MAX_MAP_BYTES) throw new UserError('The picture is too large (at most 15 MB). The page makes it smaller first: please choose it again.', 413);
    const info = Rooms.imageInfo(content);
    if (!info) throw new UserError('This is not a picture the map can use. Choose a PNG, JPEG or WebP picture of the layout.');
    if (!(info.w > 0 && info.h > 0) || info.w > Rooms.MAX_MAP_SIDE || info.h > Rooms.MAX_MAP_SIDE) {
      throw new UserError(`The picture must be at most ${Rooms.MAX_MAP_SIDE} pixels wide and high.`);
    }
    const key = this.key(campId), before = this.doc(campId);
    if (before.map && Object.keys(before.places || {}).length) {
      await this.documents.snapshotNow(key, user.username, 'Before a new layout picture in Room Finder');
    }
    const old = await this.files.get(key, MAP);
    if (old) await this.files.put({ appId: key, name: MAP_BEFORE, fileName: old.fileName, savedLabel: old.savedLabel, content: old.content, username: user.username });
    const name = String(fileName || 'layout').slice(0, 120);
    await this.files.put({ appId: key, name: MAP, fileName: name, savedLabel: info.type, content, username: user.username });
    const result = await this.save(user, campId, doc => {
      const ver = ((doc.map && doc.map.ver) || 0) + 1;
      return { ops: [set(['map'], Object.assign({ w: info.w, h: info.h, type: info.type, ver, fileName: name, bytes: content.length }, this.stamp(user)))], result: { ver, w: info.w, h: info.h } };
    });
    await this.record(user, campId, 'rooms-map', { fileName: name, bytes: content.length, w: info.w, h: info.h }, ip);
    // the phone copies of the pictures before are copies only (the picture itself is kept): they can go
    await this.files.removeStartingWith(key, PART);
    return result;
  }

  /** The layout picture: {content, type, ver} or null. */
  async mapFile(campId) {
    const doc = this.doc(campId);
    if (!doc.map) return null;
    const file = await this.files.get(this.key(campId), MAP);
    return file ? { content: file.content, type: doc.map.type || file.savedLabel || 'application/octet-stream', ver: doc.map.ver } : null;
  }

  /** The picture of this version, or a 409 when a newer one was put meanwhile. */
  currentMap(campId, ver) {
    const doc = this.doc(campId);
    if (!doc.map) throw new UserError('Put the layout picture first.', 409);
    if (Number(ver) !== doc.map.ver) throw new UserError('The layout picture was changed meanwhile. Reload the page and make the phone copies again.', 409);
    return doc.map;
  }

  /** One phone copy of the picture (made in the Admin's browser, see Rooms.mapParts). */
  async putPart(user, campId, ver, name, content) {
    const map = this.currentMap(campId, ver);
    const part = Rooms.mapPart(map.w, map.h, name);
    if (!part) throw new UserError('This is not a part of the layout picture.');
    if (!content || !content.length) throw new UserError('The part is empty.');
    if (content.length > Rooms.MAX_PART_BYTES) throw new UserError('This part of the picture is too large.', 413);
    const info = Rooms.imageInfo(content);
    if (!info || Math.abs(info.w - part.w) > 1 || Math.abs(info.h - part.h) > 1) throw new UserError(`Part ${name} must be a ${part.w} x ${part.h} picture.`);
    await this.files.put({ appId: this.key(campId), name: `${PART}${ver}:${name}`, fileName: name, savedLabel: info.type, content, username: user.username });
    return { name };
  }

  /** All parts are there: the map uses them from now on. */
  async finishParts(user, campId, input, ip) {
    const map = this.currentMap(campId, input.ver);
    const have = new Set(await this.files.names(this.key(campId), `${PART}${map.ver}:`));
    const missing = Rooms.mapParts(map.w, map.h).filter(p => !have.has(`${PART}${map.ver}:${p.name}`));
    if (missing.length) throw new UserError(`${missing.length} parts of the picture are missing. Make the phone copies again.`, 409);
    const result = await this.save(user, campId, doc => {
      if (!doc.map || doc.map.ver !== map.ver) throw new UserError('The layout picture was changed meanwhile.', 409);
      return { ops: doc.map.parts === true ? [] : [set(['map', 'parts'], true)], result: { parts: have.size } };
    });
    await this.record(user, campId, 'rooms-parts', { ver: map.ver, parts: have.size }, ip);
    return result;
  }

  /** A phone copy, while it belongs to the picture shown: {content, type, ver} or null. */
  async partFile(campId, name) {
    const doc = this.doc(campId);
    if (!doc.map || doc.map.parts !== true || !Rooms.mapPart(doc.map.w, doc.map.h, name)) return null;
    const file = await this.files.get(this.key(campId), `${PART}${doc.map.ver}:${name}`);
    return file ? { content: file.content, type: file.savedLabel || 'application/octet-stream', ver: doc.map.ver } : null;
  }

  /**
   * The GPS points of the map ({pts: [{x, y, lat, lng}]}, the whole list, 0 to 8 points). With 2 or more, phones can
   * show where they are; they must be at least 30 m apart.
   */
  async setGeo(user, campId, input, ip) {
    if (!Array.isArray(input.pts) || input.pts.length > Rooms.MAX_GEO_POINTS) throw new UserError(`Give 0 to ${Rooms.MAX_GEO_POINTS} points.`);
    const pts = input.pts.map(Rooms.cleanGeoPoint);
    if (pts.some(p => !p)) throw new UserError('Each point needs its place on the map and a GPS place (latitude, longitude).');
    let error = null;
    const result = await this.save(user, campId, doc => {
      if (!doc.map) throw new UserError('Put the layout picture first.', 409);
      if (pts.length >= 2) {
        const fit = Rooms.geoFit(pts, doc.map.w, doc.map.h);
        if (!fit) throw new UserError(`The points must be at least ${Rooms.GEO_MIN_SPAN_M} m apart: stand at places far from each other.`);
        error = fit.error;
      }
      const value = { pts };
      return { ops: [isObj(doc.settings) ? set(['settings', 'geo'], value) : set(['settings'], { geo: value })], result: { points: pts.length, error } };
    });
    await this.record(user, campId, 'rooms-geo', { points: pts.length, error }, ip);
    return result;
  }

  /** Where the map opens ({x, y, w, h} of the picture), or null for the whole picture. */
  async setHome(user, campId, input, ip) {
    let home = null;
    if (input.home) {
      home = Rooms.cleanBox(input.home);
      if (!home || home.w < 0.05 || home.h < 0.05) throw new UserError('Show a larger part of the map first.');
    }
    const result = await this.save(user, campId, doc => {
      if (!doc.map) throw new UserError('Put the layout picture first.', 409);
      if (!home) return { ops: isObj(doc.settings) && doc.settings.home ? [del(['settings', 'home'])] : [], result: { home: null } };
      return { ops: [isObj(doc.settings) ? set(['settings', 'home'], home) : set(['settings'], { home })], result: { home } };
    });
    await this.record(user, campId, 'rooms-home', { home }, ip);
    return result;
  }

  // ------------------------------------------------------------------ rooms on the map
  /** Draws a room ({b, r, box}) or moves it ({id, box}). A room is on the map once. */
  async placeRoom(user, campId, input, ip) {
    const box = Rooms.cleanBox(input.box);
    if (!box) throw new UserError('Draw the box of the room on the map.');
    let name = '';
    const result = await this.save(user, campId, doc => {
      if (!doc.map) throw new UserError('Put the layout picture first.', 409);
      const id = input.id ? String(input.id) : null;
      const before = id ? own(doc.places, id) : null;
      if (id && !before) throw new UserError('This room is not on the map any more.', 404);
      const b = before ? before.b : String(input.b || ''), r = before ? before.r : String(input.r || '');
      const room = this.campRooms(campId).find(x => x.b === b && x.r === r);
      if (!room) throw new UserError('This room is not in Camp Management for this camp.', 404);
      name = `${room.block} ${room.n}`;
      const twin = Object.keys(doc.places).find(k => k !== id && doc.places[k].b === b && doc.places[k].r === r);
      if (twin) throw new UserError(`${room.n} is already on the map. Move it instead of drawing it again.`, 409);
      if (!before && Object.keys(doc.places).length >= MAX_PLACES) throw new UserError('The map has too many rooms.');
      const pid = id || numbering(doc.places, 'p')();
      return { ops: [set(['places', pid], Object.assign({ b, r }, box, this.stamp(user)))], result: { id: pid } };
    });
    await this.record(user, campId, 'rooms-place', { room: name, moved: !!input.id }, ip);
    return result;
  }

  async removePlace(user, campId, input, ip) {
    let name = '';
    const result = await this.save(user, campId, doc => {
      const p = own(doc.places, String(input.id || ''));
      if (!p) throw new UserError('This room is not on the map any more.', 404);
      name = `${p.b} ${p.r}`;
      return { ops: [del(['places', String(input.id)])], result: {} };
    });
    await this.record(user, campId, 'rooms-unplace', { room: name }, ip);
    return result;
  }

  // ------------------------------------------------------------------ landmarks
  /** Draws a landmark ({name, box}) or changes one ({id, name?, box?}). */
  async saveMark(user, campId, input, ip) {
    let saved = '';
    const result = await this.save(user, campId, doc => {
      if (!doc.map) throw new UserError('Put the layout picture first.', 409);
      const id = input.id ? String(input.id) : null, before = id ? own(doc.marks, id) : null;
      if (id && !before) throw new UserError('This place is not on the map any more.', 404);
      const name = String(input.name === undefined && before ? before.name : input.name || '').trim();
      const problem = Rooms.nameProblem(name);
      if (problem) throw new UserError(problem);
      // a QR spot is a point; a place is a box. A place keeps its kind when it is renamed or moved.
      const spot = input.kind === undefined && before ? Rooms.isSpot(before) : input.kind === 'spot';
      if (input.kind !== undefined && input.kind !== 'spot' && input.kind !== 'place') throw new UserError('A place is a "place" or a QR "spot".');
      let box;
      if (spot && input.at !== undefined) box = Rooms.spotBox(input.at);
      else if (input.box !== undefined) box = spot ? null : Rooms.cleanBox(input.box);
      else box = before && Rooms.isSpot(before) === spot ? Rooms.cleanBox(before) : null;
      if (!box) throw new UserError(spot ? 'Tap the QR spot on the map.' : 'Draw the box of the place on the map.');
      const same = Object.keys(doc.marks || {}).find(k => k !== id && Rooms.key(doc.marks[k].name) === Rooms.key(name));
      if (same) throw new UserError(`"${doc.marks[same].name}" is already on the map.`, 409);
      if (!before && Object.keys(doc.marks || {}).length >= MAX_MARKS) throw new UserError('The map has too many places.');
      const mid = id || numbering(doc.marks, 'k')();
      saved = name;
      const ops = isObj(doc.marks) ? [] : [set(['marks'], {})];
      ops.push(set(['marks', mid], Object.assign({ name }, box, spot ? { kind: 'spot' } : {}, this.stamp(user))));
      return { ops, result: { id: mid } };
    });
    await this.record(user, campId, 'rooms-mark', { name: saved, moved: !!input.id, spot: input.kind === 'spot' || undefined }, ip);
    return result;
  }

  async removeMark(user, campId, input, ip) {
    let name = '';
    const result = await this.save(user, campId, doc => {
      const m = own(doc.marks, String(input.id || ''));
      if (!m) throw new UserError('This place is not on the map any more.', 404);
      name = m.name;
      return { ops: [del(['marks', String(input.id)])], result: {} };
    });
    await this.record(user, campId, 'rooms-unmark', { name }, ip);
    return result;
  }

  // ------------------------------------------------------------------ walkways and the scale
  /** Draws a walkway ({pts}) or draws one again ({id, pts}). */
  async savePath(user, campId, input, ip) {
    const pts = Rooms.cleanPath(input.pts);
    if (!pts) throw new UserError(`A walkway needs 2 to ${Rooms.MAX_PATH_POINTS} points on the map.`);
    const result = await this.save(user, campId, doc => {
      if (!doc.map) throw new UserError('Put the layout picture first.', 409);
      const id = input.id ? String(input.id) : null;
      if (id && !own(doc.paths, id)) throw new UserError('This walkway is not on the map any more.', 404);
      if (!id && Object.keys(doc.paths || {}).length >= MAX_PATHS) throw new UserError('The map has too many walkways.');
      const wid = id || numbering(doc.paths, 'w')();
      const ops = isObj(doc.paths) ? [] : [set(['paths'], {})];
      ops.push(set(['paths', wid], Object.assign({ pts }, this.stamp(user))));
      return { ops, result: { id: wid } };
    });
    await this.record(user, campId, 'rooms-path', { points: pts.length, moved: !!input.id }, ip);
    return result;
  }

  async removePath(user, campId, input, ip) {
    const result = await this.save(user, campId, doc => {
      if (!own(doc.paths, String(input.id || ''))) throw new UserError('This walkway is not on the map any more.', 404);
      return { ops: [del(['paths', String(input.id)])], result: {} };
    });
    await this.record(user, campId, 'rooms-unpath', {}, ip);
    return result;
  }

  /** The scale of the map: metres across the whole picture. */
  async setScale(user, campId, input, ip) {
    const mPerWidth = Rooms.cleanScale(input.mPerWidth);
    if (mPerWidth === null) throw new UserError('The scale must be between 1 and 100000 metres across the map.');
    const result = await this.save(user, campId, doc => {
      if (!doc.map) throw new UserError('Put the layout picture first.', 409);
      return { ops: [isObj(doc.settings) ? set(['settings', 'mPerWidth'], mPerWidth) : set(['settings'], { mPerWidth })], result: { mPerWidth } };
    });
    await this.record(user, campId, 'rooms-scale', { mPerWidth }, ip);
    return result;
  }

  /** Open (or close) the search at /find to people who are not signed in. */
  async setOpen(user, campId, input, ip) {
    const open = input.open === true;
    const result = await this.save(user, campId, doc => {
      if (Rooms.isOpen(doc) === open) return { ops: [], result: { open } };
      return { ops: [isObj(doc.settings) ? set(['settings', 'open'], open) : set(['settings'], { open })], result: { open } };
    });
    await this.record(user, campId, 'rooms-open', { open }, ip);
    return result;
  }

  // ------------------------------------------------------------------ what the search shows
  /**
   * The map as the search shows it: the picture's size, the rooms with their block and number, the landmarks.
   * Rooms that were deleted in Camp Management are left out. Never who lives in a room.
   */
  view(campId) {
    const doc = this.doc(campId), byKey = new Map(this.campRooms(campId).map(x => [`${x.b}\u0000${x.r}`, x]));
    const places = [];
    for (const [id, p] of Object.entries(doc.places || {})) {
      const room = byKey.get(`${p.b}\u0000${p.r}`);
      if (room) places.push({ id, b: p.b, block: room.block, r: p.r, n: room.n, x: p.x, y: p.y, w: p.w, h: p.h });
    }
    const marks = Object.entries(doc.marks || {}).map(([id, m]) => Object.assign({ id, name: m.name, x: m.x, y: m.y, w: m.w, h: m.h }, Rooms.isSpot(m) ? { kind: 'spot' } : {}));
    const paths = Object.entries(doc.paths || {}).map(([id, p]) => ({ id, pts: p.pts }));
    const c = this.camp(campId);
    return { camp: { id: c.id, name: c.name }, open: Rooms.isOpen(doc), map: doc.map ? { w: doc.map.w, h: doc.map.h, ver: doc.map.ver, parts: doc.map.parts === true } : null,
      places, marks, paths, mPerWidth: Rooms.scaleOf(doc), home: Rooms.homeOf(doc), geo: this.geoView(doc) };
  }

  /** What a phone needs to show where it is: the fit of the GPS points (not the points), or null. */
  geoView(doc) {
    const fit = doc.map ? Rooms.geoFit(Rooms.geoOf(doc), doc.map.w, doc.map.h) : null;
    return fit ? { lat0: fit.lat0, lng0: fit.lng0, a: fit.a, b: fit.b, w: fit.w, h: fit.h, error: fit.error } : null;
  }

  /** For /find: the view, only while the Admin keeps the search open. */
  openView(campId) {
    const c = this.camps.get(campId);
    if (!c || c.deletedAt) throw new UserError('There is no such camp.', 404);
    const doc = this.doc(campId);
    if (!doc.map || !Rooms.isOpen(doc)) throw new UserError('The room map of this camp is not open. Sign in to the portal to search it.', 404);
    return this.view(campId);
  }
}

module.exports = { RoomsService };
