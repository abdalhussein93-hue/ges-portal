'use strict';
/**
 * Parcel Orders: the parcels each company orders for each meal, compared with the people in Camp
 * Management and the people who entered the dining halls. See domain/parcel.js for the rules and the document.
 *
 *   Admin                 everything: also past days, linking company names, the food category of each hall, counting a meal's people again
 *   Catering Supervisor   (operator) enters the orders of today and the coming days
 *   Viewer                looks and downloads only
 *
 * The browser never writes this document itself: every step is a request the server checks and
 * records (services/parcel.js). The page gets the orders from there too, one day or month at a time,
 * so years of orders are never sent to it.
 */
const { defineApp, UserError } = require('./common');
const Parcel = require('../parcel');

const ROOT_KEYS = new Set(['version', 'since', 'links', 'halls', 'days']);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkPermission() { return 'Orders are changed with the buttons of the Parcel Orders page only. Please reload the page.'; }

function filterDoc(doc) { const out = Object.assign({}, doc); delete out.days; return out; }
function filterOps(ops) { return ops.filter(op => op.p[0] !== 'days'); }

const orderOk = o => isObj(o) && typeof o.name === 'string' && isObj(o.n) && Object.values(o.n).every(n => Number.isInteger(n) && n >= 0);
const dayOk = ([day, d]) => Parcel.isDay(day) && isObj(d) && isObj(d.meals) && Object.values(d.meals).every(m => isObj(m) && Object.values(m).every(orderOk));

const hallsOk = h => h === undefined || (isObj(h) && Object.values(h).every(c => Array.isArray(c) && c.every(x => typeof x === 'string')));

/** A copy of this app's data made on the Backups page. */
function importDocument(file) {
  if (!isObj(file) || !isObj(file.days) || !isObj(file.links) || !Parcel.isDay(file.since) || !hallsOk(file.halls) || !Object.entries(file.days).every(dayOk)) {
    throw new UserError('This is not a backup of Parcel Orders.');
  }
  return Object.assign({ version: 1, since: file.since, links: file.links, days: file.days }, file.halls ? { halls: file.halls } : {});
}

module.exports = defineApp({
  id: 'parcel',
  perCamp: true, // each camp has its own orders (see domain/camps.js)
  name: 'Parcel Orders',
  description: 'Parcels ordered by each company for each meal, compared with the camp and the dining halls.',
  icon: 'ti-package',
  color: '#9a3412',
  path: '/parcel-orders/',
  roles: Object.freeze({ viewer: 'Viewer', operator: 'Catering Supervisor', admin: 'Admin' }),
  textMode: 'markup',
  isRootKey: k => ROOT_KEYS.has(k),
  checkPermission,
  filterDoc,
  filterOps,
  importDocument,
});
