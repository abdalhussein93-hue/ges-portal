'use strict';
/**
 * Assets: the asset register of the company, with transfers, receiving and damage. See domain/assets.js
 * for the rules and the document.
 *
 *   Admin         everything: lists, sites and choices (Setup), cancels a movement, retires an item, imports the Excel
 *   Store Keeper  (operator) adds and changes items, records transfers, receiving and damage, prints notes and labels
 *   Viewer        looks, scans, and downloads only
 *
 * One register for the whole company (not one per camp). The browser never writes this document itself:
 * every step is a request the server checks and records (services/assets.js).
 */
const { defineApp, UserError } = require('./common');
const Assets = require('../assets');

const ROOT_KEYS = new Set(['version', 'groups', 'lists', 'sites', 'words', 'items', 'moves', 'counts']);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkPermission() { return 'The asset register is changed with the buttons of the Assets page only. Please reload the page.'; }

/** A copy of this app's data made on the Backups page. (The Excel register is brought in on the page.) */
function importDocument(file) {
  const ok = isObj(file) && isObj(file.lists) && isObj(file.items) && isObj(file.moves) && Array.isArray(file.groups) &&
    Object.values(file.items).every(i => isObj(i) && typeof i.list === 'string' && typeof i.desc === 'string') &&
    Object.values(file.moves).every(m => isObj(m) && Assets.KINDS[m.k] && typeof m.item === 'string' && typeof m.qty === 'number');
  if (!ok) throw new UserError('This is not a backup of Assets. To bring in the Excel register, open Assets → Import.');
  const doc = { version: 1, groups: [], lists: {}, sites: {}, words: { damageTypes: [], damageActions: [] }, items: {}, moves: {}, counts: {} };
  for (const k of ROOT_KEYS) if (k in file) doc[k] = file[k];
  return doc;
}

module.exports = defineApp({
  id: 'assets',
  name: 'Assets',
  description: 'The asset register: every list, transfers, receiving and damage, notes, and QR labels to scan.',
  icon: 'ti-barcode',
  color: '#1d4ed8',
  path: '/assets/',
  roles: Object.freeze({ viewer: 'Viewer', operator: 'Store Keeper', admin: 'Admin' }),
  textMode: 'markup',
  isRootKey: k => ROOT_KEYS.has(k),
  checkPermission,
  importDocument,
});
