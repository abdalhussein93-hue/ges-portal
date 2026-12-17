'use strict';
/** Recipe Check: the recipes next to the real use of Daily Costing (src/domain/recipe-check.js). Invented data only. */
const test = require('node:test');
const assert = require('node:assert/strict');
const Menu = require('../../src/domain/menu');
const RC = require('../../src/domain/recipe-check');

const START = '2026-11-28'; // a Saturday
const seven = v => Array(7).fill(v);
/** Two weeks of menus: labour eats DAL every day; the seniors eat TEA (C2) and DAL (Senior). */
function menu() {
  const dishes = { d1: { name: 'DAL' }, d2: { name: 'TEA' } }, weeks = {};
  for (const start of [START, Menu.addDays(START, 7)]) {
    weeks[Menu.weekKey('labour', start)] = { menu: 'labour', start, rows: [{ id: 'l0', meal: 'lunch', d: seven('d1') }] };
    weeks[Menu.weekKey('senior', start)] = { menu: 'senior', start, rows: [{ id: 'l0', meal: 'lunch', d: seven('d1') }] };
    weeks[Menu.weekKey('c2', start)] = { menu: 'c2', start, rows: [{ id: 'b0', meal: 'breakfast', d: seven('d2') }] };
  }
  return { dishes, weeks };
}
function mc() {
  return {
    materials: { m1: { name: 'Chana dal', unit: 'kg', link: { item: 'i1', size: 15 } }, m2: { name: 'Sugar', unit: 'kg', link: { item: 'i2', size: 1 } }, m3: { name: 'Salt', unit: 'kg' } },
    recipes: {
      r1: { name: 'DAL', yield: 100, lines: [{ id: 'a', m: 'm1', q: 10, u: 'kg' }, { id: 'b', m: 'm3', q: 1, u: 'kg' }], ver: 1 },
      r2: { name: 'TEA', yield: 100, lines: [{ id: 'a', m: 'm2', q: 2, u: 'kg' }], ver: 1 },
    },
    dishes: {}, shares: {}, people: {},
  };
}
/** 14 days: labour (Worker) used 36 kg of dal a day where the recipe says 30; the seniors used what the recipes say. */
function daily(days = 14) {
  const months = {}, dayLocks = {};
  for (let i = 0; i < days + 2; i++) {
    const day = Menu.addDays(START, i), m = months[day.slice(0, 7)] = months[day.slice(0, 7)] || { cons: {}, received: {}, opening: {}, manday: {} };
    // dal comes in bags of 15 kg: 36 kg = 2.4 bags; seniors: 50 people × 0.1 = 5 kg = 1/3 bag; C2: 10 × 0.02 = 0.2 kg sugar
    m.cons[String(Number(day.slice(8)))] = { i1: { g_wor: 2.4, g_sen: 5 / 15 }, i2: { g_sen: 0.2 }, i9: { g_wor: 4 } };
    if (i < days) dayLocks[day] = { by: 'Test' };
  }
  return {
    items: [{ id: 'i1', desc: 'CHANA DAL', pack: 'BAG X 15 KG', cat: 'DRY ITEMS', cost: 75 }, { id: 'i2', desc: 'SUGAR', pack: 'KG', cat: 'DRY ITEMS', cost: 3 }, { id: 'i9', desc: 'BREAD', pack: 'PC', cat: 'DRY ITEMS', cost: 1 }],
    groups: [{ id: 'g_sen', name: 'Senior' }, { id: 'g_jun', name: 'Junior' }, { id: 'g_wor', name: 'Worker' }],
    months, dayLocks,
  };
}
const people = { c2: 10, senior: 50, junior: 0, labour: 300 };
const fixed = (menu, day) => people[menu];
const period = { from: START, to: Menu.addDays(START, 15) };

test('who eats which menu', () => {
  assert.deepEqual(['Senior', 'Junior', 'Worker', 'Labour', 'Office'].map(RC.menusOfGroup), [['c2', 'senior'], ['junior'], ['labour'], ['labour'], []]);
  assert.deepEqual(['Super Senior', 'Senior', 'Junior', 'Worker', 'Guest'].map(RC.menuOfCategory), ['c2', 'senior', 'junior', 'labour', null]);
});

test('the recipes next to the real use', () => {
  const r = RC.check({ mc: mc(), menu: menu(), daily: daily(), people: fixed }, period);
  assert.equal(r.days, 16);
  assert.equal(r.counted, 14);
  assert.equal(r.ready, true);
  assert.equal(r.skipped.notConfirmed, 2, 'days not confirmed by the Chef are left out');
  const dal = r.items.find(x => x.id === 'i1'), sugar = r.items.find(x => x.id === 'i2');
  // should use a day: (300 + 50) × 10 / 100 = 35 kg = 35/15 bags; used 2.4 + 1/3 bags = 41 kg
  assert.ok(Math.abs(dal.should - 14 * 35 / 15) < 1e-9);
  assert.ok(Math.abs(dal.used - 14 * 41 / 15) < 1e-9);
  assert.ok(Math.abs(dal.factor - 41 / 35) < 1e-9);
  assert.equal(dal.status, 'change');
  assert.deepEqual(dal.recipes.map(x => x.name), ['DAL']);
  assert.deepEqual(dal.groups.map(g => [g.name, Math.round(g.used / g.should * 100)]), [['Senior', 100], ['Worker', 120]]);
  assert.equal(sugar.status, 'ok');
  assert.deepEqual(r.unlinked.map(m => [m.name, Math.round(m.should)]), [['Salt', 49]], 'salt has no Daily Costing item: its use cannot be known');
  assert.deepEqual(r.notInRecipes.map(x => x.desc), ['BREAD']);
  assert.ok(r.coverage > 0 && r.coverage < 1);
});

test('nothing is guessed: unknown people or menus leave the day out', () => {
  const none = RC.check({ mc: mc(), menu: menu(), daily: daily(), people: () => null }, period);
  assert.equal(none.counted, 0);
  assert.equal(none.ready, false);
  assert.equal(none.need, RC.MIN_DAYS);
  assert.equal(none.items.length, 0);
  const m = menu();
  delete m.weeks[Menu.weekKey('labour', Menu.addDays(START, 7))];
  const half = RC.check({ mc: mc(), menu: m, daily: daily(), people: fixed }, period);
  assert.deepEqual(half.groups.map(g => [g.name, g.days]), [['Senior', 14], ['Junior', 0], ['Worker', 7]]);
  assert.ok(half.skipped.noMenu > 0);
});

test('far off: checked first, never changed from here', () => {
  const d = daily();
  for (const m of Object.values(d.months)) for (const day of Object.values(m.cons)) day.i1.g_wor = 9; // 135 kg where the recipe says 30
  const r = RC.check({ mc: mc(), menu: menu(), daily: d, people: fixed }, period);
  assert.equal(r.items.find(x => x.id === 'i1').status, 'check');
  assert.deepEqual(RC.proposeDrafts(mc(), r, ['i1']).drafts, []);
});

test('the drafts: only the lines of the chosen items, 3 significant digits', () => {
  const doc = mc(), r = RC.check({ mc: doc, menu: menu(), daily: daily(), people: fixed }, period);
  const plan = RC.proposeDrafts(doc, r, ['i1', 'i2']);
  assert.equal(plan.drafts.length, 1, 'sugar is right: TEA is not changed');
  const dal = plan.drafts[0];
  assert.equal(dal.name, 'DAL');
  assert.deepEqual(dal.lines.map(l => [l.m, l.q]), [['m1', 11.7], ['m3', 1]]);
  assert.deepEqual(dal.changes, [{ m: 'm1', from: 10, to: 11.7, u: 'kg' }]);
  doc.recipes.r1.draft = { name: 'DAL', status: 'draft' };
  assert.deepEqual(RC.proposeDrafts(doc, r, ['i1']), { drafts: [], busy: ['DAL'] }, 'a recipe someone is changing is left alone');
});

test('people from Camp Management: the counts Parcel Orders keeps, average of the meals', () => {
  const day = START, parcel = { days: { [day]: { camp: {
    breakfast: { n: { 'NORTH STAR': { 'Super Senior': 4, Senior: 20, Worker: 100 }, 'WEST CO': { Worker: 50, Guest: 3 } } },
    dinner: { n: { 'NORTH STAR': { 'Super Senior': 6, Senior: 20, Worker: 110 }, 'WEST CO': { Worker: 50 } } },
  } } } };
  const fn = RC.campPeople(parcel);
  assert.deepEqual(['c2', 'senior', 'junior', 'labour'].map(m => fn(m, day)), [5, 20, 0, 155]);
  assert.equal(fn('labour', Menu.addDays(day, 1)), null, 'a day that was not kept is not known');
  assert.deepEqual([...fn.unknown], ['Guest']);
});

test('people from the Budget: C2 not entered counts as 0', () => {
  const budget = { months: { '2026-11': { cats: [], days: { 28: { senior: 60, labour: 300 } } } } };
  const fn = RC.budgetPeople(mc(), budget);
  assert.deepEqual(['c2', 'senior', 'labour', 'junior'].map(m => fn(m, START)), [0, 60, 300, null]);
});
