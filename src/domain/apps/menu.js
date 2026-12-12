'use strict';
/**
 * Menu: the weekly food menus of Global Village (C2, Senior, Junior, Labour). See domain/menu.js.
 *
 *   Admin            approves a week or returns it, brings in Excel files, tidies dish names; can edit too
 *   Executive Chef   changes a week as a draft and sends it for approval
 *   Viewer           sees approved menus only (never drafts or the history)
 *
 * The browser never writes this document itself: every step is a request the server checks and
 * records (services/menu.js), so an approval cannot be skipped.
 */
const { defineApp, UserError } = require('./common');
const { PRIMARY } = require('../camps');
const Menu = require('../menu');

const ROOT_KEYS = new Set(['version', 'dishes', 'apart', 'weeks']);
const PRIVATE = new Set(['draft', 'log', 'ver']); // parts of a week that viewers do not receive
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkPermission(role) {
  return role === 'admin' || role === 'chef' ? 'The menu is changed with the buttons of the Menu page only. Please reload the page.' : 'Your account can only view this app.';
}

function publicWeek(w) {
  if (!isObj(w)) return w;
  const out = {};
  for (const k of Object.keys(w)) if (!PRIVATE.has(k)) out[k] = w[k];
  return out;
}
const publicWeeks = weeks => Object.fromEntries(Object.entries(isObj(weeks) ? weeks : {}).map(([k, w]) => [k, publicWeek(w)]));

function filterDoc(doc, role) {
  return role === 'viewer' && isObj(doc) ? Object.assign({}, doc, { weeks: publicWeeks(doc.weeks) }) : doc;
}
function filterOps(ops, role) {
  if (role !== 'viewer') return ops;
  return ops.filter(op => !(op.p[0] === 'weeks' && PRIVATE.has(op.p[2]))).map(op => {
    if (op.p[0] !== 'weeks' || op.o !== 's' || op.p.length > 2) return op;
    return Object.assign({}, op, { v: op.p.length === 1 ? publicWeeks(op.v) : publicWeek(op.v) });
  });
}

/** A copy of this app's data made on the Backups page. (Excel files are brought in on the Menu page.) */
function importDocument(file) {
  const ok = isObj(file) && isObj(file.dishes) && isObj(file.weeks) &&
    Object.entries(file.weeks).every(([k, w]) => isObj(w) && Menu.menuOf(w.menu) && Menu.isWeekStart(w.start) && k === Menu.weekKey(w.menu, w.start));
  if (!ok) throw new UserError('This is not a backup of the Menu system. To bring in an Excel menu, open Menu → Import.');
  const doc = { version: 1, dishes: {}, apart: [], weeks: {} };
  for (const k of ROOT_KEYS) if (k in file) doc[k] = file[k];
  return doc;
}

module.exports = defineApp({
  id: 'menu',
  onlyCamp: PRIMARY, // one camp for now; its data key is the same if it becomes a per-camp app later
  name: 'Menu',
  description: 'Weekly food menus of C2, Senior, Junior and Labour: changes approved week by week, ready to print in Excel and PDF.',
  icon: 'ti-clipboard-list',
  color: '#be123c',
  path: '/menu/',
  roles: Object.freeze({ viewer: 'Viewer', chef: 'Executive Chef', admin: 'Admin' }),
  textMode: 'markup',
  isRootKey: k => ROOT_KEYS.has(k),
  checkPermission,
  filterDoc,
  filterOps,
  importDocument,
});
