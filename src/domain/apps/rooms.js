'use strict';
/**
 * Room Finder: the camp layout as a map, with every room of Camp Management drawn on it.
 * See domain/rooms.js for the document.
 *
 *   Admin    puts the layout picture, decides whether everyone may search it (/find), and does what an Editor does
 *   Editor   (operator) draws rooms and landmarks on the map, moves and removes them
 *   Viewer   searches the map
 *
 * One set of data per camp. The browser never writes the document itself: every step is a request the
 * server checks and records (services/rooms.js).
 */
const { defineApp, UserError } = require('./common');

const ROOT_KEYS = new Set(['version', 'map', 'places', 'marks', 'paths', 'settings']);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkPermission() { return 'Room Finder is changed with the buttons of its page only. Please reload the page.'; }

/** A copy of this app's data made on the Backups page. */
function importDocument(file) {
  const ok = isObj(file) && isObj(file.places) && Object.values(file.places).every(p => isObj(p) && typeof p.b === 'string' && typeof p.r === 'string');
  if (!ok) throw new UserError('This is not a backup of Room Finder.');
  const doc = { version: 1, map: null, places: {}, marks: {}, paths: {}, settings: {} };
  for (const k of ROOT_KEYS) if (k in file) doc[k] = file[k];
  return doc;
}

module.exports = defineApp({
  id: 'rooms',
  name: 'Room Finder',
  description: 'The camp layout as a map: type a room number and see where it is.',
  icon: 'ti-map-pin',
  color: '#0f766e',
  path: '/rooms/',
  roles: Object.freeze({ viewer: 'Viewer', operator: 'Editor', admin: 'Admin' }),
  textMode: 'markup',
  perCamp: true,
  isRootKey: k => ROOT_KEYS.has(k),
  checkPermission,
  importDocument,
});
