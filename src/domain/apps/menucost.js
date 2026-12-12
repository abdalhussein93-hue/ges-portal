'use strict';
/**
 * Menu Costing: recipes, and what each weekly menu costs per person. See domain/menu-cost.js.
 *
 *   Admin            approves recipes, links materials to Daily Costing and dishes to recipes, imports
 *   Executive Chef   changes recipes as drafts and sends them for approval
 *   (there is no Viewer: only these two see costs)
 *
 * It reads the Menu and Daily Costing and never changes them. The browser never writes this document
 * itself: every step is a request the server checks and records (services/menu-cost.js).
 */
const { defineApp, UserError } = require('./common');
const { PRIMARY } = require('../camps');

const ROOT_KEYS = new Set(['version', 'materials', 'recipes', 'dishes', 'shares', 'people']);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkPermission() { return 'Recipes and prices are changed with the buttons of the Menu Costing page only. Please reload the page.'; }

/** A copy of this app's data made on the Backups page. (The old desktop program's file is brought in on the page.) */
function importDocument(file) {
  const ok = isObj(file) && isObj(file.materials) && isObj(file.recipes) && Object.values(file.recipes).every(r => isObj(r) && typeof r.name === 'string');
  if (!ok) throw new UserError('This is not a backup of Menu Costing. To bring in the Kitchen Costing Console, open Menu Costing → Import.');
  const doc = { version: 1, materials: {}, recipes: {}, dishes: {}, shares: {}, people: {} };
  for (const k of ROOT_KEYS) if (k in file) doc[k] = file[k];
  return doc;
}

module.exports = defineApp({
  id: 'menucost',
  onlyCamp: PRIMARY,
  name: 'Menu Costing',
  description: 'Recipes, and what the weekly menus cost per person, with the prices of Daily Costing.',
  icon: 'ti-calculator',
  color: '#0f766e',
  path: '/menu-costing/',
  roles: Object.freeze({ chef: 'Executive Chef', admin: 'Admin' }),
  textMode: 'markup',
  isRootKey: k => ROOT_KEYS.has(k),
  checkPermission,
  importDocument,
});
