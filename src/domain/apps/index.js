'use strict';
/** The apps available in the portal, in the order shown on the home page. */
const APPS = [require('./camp'), require('./manpower'), require('./costing'), require('./duty'), require('./dining'), require('./petty'), require('./menu'), require('./menucost'), require('./parcel'), require('./assets'), require('./rooms')];
const BY_ID = new Map(APPS.map(a => [a.id, a]));

module.exports = {
  list: () => APPS,
  get: id => BY_ID.get(id) || null,
  ids: () => APPS.map(a => a.id),
};
