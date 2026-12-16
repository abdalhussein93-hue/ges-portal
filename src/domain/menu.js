/*
 * The weekly food menus - dates, rows, dish names and comparing two versions of a week.
 *
 * Shared by the server (Node.js) and the Menu page (served as /shared/menu-core.js).
 *
 * The document:
 *   version  1
 *   dishes   {d1: {name, into?}}         every dish has an id that never changes (costing will use it);
 *                                        into: this name was merged into that dish
 *   apart    ["d1 d2"]                   similar names an Admin said are different dishes
 *   weeks    {"c2_2026-12-12": {
 *              menu, start, ver          ver goes up with every change of the draft or its status
 *              rows                      the approved menu (null: never approved yet)
 *              approved {by, byUser, at}
 *              draft {rows, status: draft|submitted|returned, note?, from?, by, byUser, at}
 *              log [{id, what: sent|recalled|returned|approved|imported, by, byUser, at, note?, changes?}]
 *            }}
 * A row is {id, meal, label, d: [7 cells], main?}; a cell is a dish id, null (empty) or "^" (joined with the
 * cell above, like a merged cell in Excel). "Text rows" are the same rows with dish names, '' for empty.
 * main: the line is a main course of lunch or dinner (conti | italian | arabic | indian), or 'none' (not one,
 * even if its name says so). Only an Admin sets it (MenuService.setMain); a line without it is a main
 * course when its name says so (C2: CONTINENTAL, ITALIAN, ARABIC, INDIAN; not the VEG lines). See mainOf().
 * A week starts on Saturday. A week belongs to the month of its Tuesday (the month most of its days are in).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GVCMenu = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MENUS = Object.freeze([
    { id: 'c2', name: 'C2', labels: true }, // this menu names its lines (EGGS, SOUP, INDIAN ...)
    { id: 'senior', name: 'Senior', labels: false },
    { id: 'junior', name: 'Junior', labels: false },
    { id: 'labour', name: 'Labour', labels: false },
  ]);
  const MEALS = Object.freeze([
    { id: 'breakfast', name: 'Breakfast' }, { id: 'lunch', name: 'Lunch' }, { id: 'dinner', name: 'Dinner' },
  ]);
  const DAYS = Object.freeze(['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);
  const MONTHS = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
  const JOIN = '^';
  const MAX_NAME = 90, MAX_ROWS = 120, ROTATION_DAYS = 14;
  const DAY_MS = 86400000;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const ROW_ID = /^[a-z0-9]{1,24}$/;
  // what the standard PDF fonts can print
  const PRINTABLE = /^[\x20-\x7E -ÿ–—‘’“”•…‹›]*$/;

  const menuOf = id => MENUS.find(m => m.id === id) || null;
  const mealIndex = id => MEALS.findIndex(m => m.id === id);

  // ------------------------------------------------------------------ dates (always YYYY-MM-DD, no time zones)
  function isDate(s) {
    return typeof s === 'string' && DATE.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
  }
  function addDays(day, n) { return new Date(Date.parse(day + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10); }
  /** The Saturday that starts the week of this day. */
  function weekStart(day) { return addDays(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 1) % 7)); }
  function isWeekStart(day) { return isDate(day) && weekStart(day) === day; }
  function dayIndex(start, day) { return Math.round((Date.parse(day + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / DAY_MS); }
  function monthOf(start) { return addDays(start, 3).slice(0, 7); }
  /** The weeks of a month, in order: ["2026-11-28", ...] */
  function weeksOfMonth(month) {
    const out = [];
    for (let s = weekStart(month + '-01'); monthOf(s) <= month; s = addDays(s, 7)) if (monthOf(s) === month) out.push(s);
    return out;
  }
  function weekNumber(start) { return weeksOfMonth(monthOf(start)).indexOf(start) + 1; }
  function addMonths(month, n) {
    const i = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + n;
    return Math.floor(i / 12) + '-' + String(i % 12 + 1).padStart(2, '0');
  }
  function monthName(month) { return MONTHS[Number(month.slice(5)) - 1] + ' ' + month.slice(0, 4); }
  /** "28 Nov", or "28 Nov 2026" with the year. */
  function dateText(day, year) { return Number(day.slice(8)) + ' ' + MONTHS[Number(day.slice(5, 7)) - 1].slice(0, 3) + (year ? ' ' + day.slice(0, 4) : ''); }
  function weekText(start) { return dateText(start) + ' – ' + dateText(addDays(start, 6), true); }
  function weekKey(menu, start) { return menu + '_' + start; }

  // ------------------------------------------------------------------ names
  /** A dish name or line name as it is stored: capital letters, single spaces. */
  function cleanName(s) { return String(s == null ? '' : s).replace(/[\u0000-\u001F ]/g, ' ').replace(/</g, '‹').replace(/>/g, '›').replace(/\s+/g, ' ').trim().toUpperCase(); }
  function nameProblem(name) {
    if (name.length > MAX_NAME) return '"' + name.slice(0, 40) + '…" is too long (at most ' + MAX_NAME + ' characters).';
    if (!PRINTABLE.test(name)) return '"' + name.slice(0, 40) + '": write names in English letters, so they print correctly.';
    return null;
  }
  /** The dish an id stands for now (names that were merged lead to the dish they were merged into). */
  function resolveDish(dishes, id) {
    for (let i = 0; i < 50 && dishes[id] && dishes[id].into; i++) id = dishes[id].into;
    return id;
  }
  function dishName(dishes, id) {
    const d = dishes[resolveDish(dishes, id)];
    return d ? d.name : '';
  }
  /** {NAME: id}; a merged name gives the dish it was merged into. */
  function dishIndex(dishes) {
    const out = new Map();
    for (const id of Object.keys(dishes)) if (dishes[id].into) out.set(dishes[id].name, resolveDish(dishes, id));
    for (const id of Object.keys(dishes)) if (!dishes[id].into) out.set(dishes[id].name, id); // a real dish always wins
    return out;
  }

  /** How many letters differ, up to `max` + 1. */
  function distance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      let best = i;
      for (let j = 1; j <= b.length; j++) {
        row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (row[j] < best) best = row[j];
      }
      if (best > max) return max + 1;
      prev = row;
    }
    return prev[b.length];
  }
  /** A name without spaces and signs, to compare names: "DAL & RASAM" and "DAL AND RASAM" are the same. */
  function bareName(name) { return name.replace(/&/g, ' AND ').replace(/\bW\b/g, 'WITH').replace(/[^A-Z0-9]/g, ''); }
  /** Do two names look like the same dish written twice? (names as stored, see cleanName) */
  function closeNames(nameA, nameB) {
    const a = bareName(nameA), b = bareName(nameB);
    return a === b || (Math.min(a.length, b.length) > 5 && distance(a, b, 2) <= 2);
  }
  function pairKey(a, b) { return a < b ? a + ' ' + b : b + ' ' + a; }
  /** Dishes whose names look like the same dish written twice: [[idA, idB], ...]. `list`: [{id, name}] */
  function similarPairs(list, apart) {
    const known = new Set(apart || []), out = [];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (!known.has(pairKey(a.id, b.id)) && closeNames(a.name, b.name)) out.push([a.id, b.id]);
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ main courses
  /** fill: the background of the line; ink: its letters. The same on the screen, in Excel and in PDF. */
  const CUISINES = Object.freeze([
    { id: 'conti', name: 'Continental', fill: '#dbeafe', ink: '#1e3a8a' },
    { id: 'italian', name: 'Italian', fill: '#dcfce7', ink: '#14532d' },
    { id: 'arabic', name: 'Arabic', fill: '#ffedd5', ink: '#7c2d12' },
    { id: 'indian', name: 'Indian', fill: '#f3e8ff', ink: '#581c87' },
  ].map(Object.freeze));
  const MAIN_MEALS = Object.freeze(['lunch', 'dinner']);
  const isCuisine = id => CUISINES.some(c => c.id === id);
  const isMainValue = v => isCuisine(v) || v === 'none';
  /** The cuisine a line's name stands for, or null ("ITALIAN&CONTY VEG" and other VEG lines are not main courses). */
  function cuisineOfLabel(label) {
    const s = String(label || '').toUpperCase();
    if (!s || /\bVEG/.test(s)) return null;
    if (/CONTI/.test(s)) return 'conti';
    if (/ITALI|ITALINE/.test(s)) return 'italian';
    if (/ARAB/.test(s)) return 'arabic';
    if (/INDIA/.test(s)) return 'indian';
    return null;
  }
  /** The cuisine of a main course line, or null when it is not one (also every breakfast line). */
  function mainOf(row) {
    if (!row || MAIN_MEALS.indexOf(row.meal) < 0) return null;
    if (row.main === 'none') return null;
    if (isCuisine(row.main)) return row.main;
    return cuisineOfLabel(row.label);
  }
  function cuisineOf(id) { return CUISINES.find(x => x.id === id) || null; }
  function cuisineName(id) { const c = cuisineOf(id); return c ? c.name : ''; }

  // ------------------------------------------------------------------ rows
  /** Rows with dish ids -> text rows. */
  function toText(rows, dishes) {
    return (rows || []).map(r => Object.assign({ id: r.id, meal: r.meal, label: r.label || '', d: r.d.map(c => (c === JOIN ? JOIN : c ? dishName(dishes, c) : '')) },
      isMainValue(r.main) ? { main: r.main } : {}));
  }

  /**
   * Checks and tidies text rows sent by a browser: names cleaned, meals in order, joins that have
   * nothing above them emptied.
   * @returns {{rows?: object[], problem?: string}}
   */
  function cleanRows(input) {
    if (!Array.isArray(input)) return { problem: 'The menu has no rows.' };
    if (input.length > MAX_ROWS) return { problem: 'A week can have at most ' + MAX_ROWS + ' lines.' };
    const ids = new Set(), rows = [];
    for (const r of input) {
      if (!r || typeof r !== 'object' || mealIndex(r.meal) < 0 || !Array.isArray(r.d) || r.d.length !== 7) return { problem: 'A line of this menu is not valid.' };
      if (typeof r.id !== 'string' || !ROW_ID.test(r.id) || ids.has(r.id)) return { problem: 'A line of this menu has no valid id.' };
      ids.add(r.id);
      const row = { id: r.id, meal: r.meal, label: cleanName(r.label), d: r.d.map(c => (c === JOIN ? JOIN : cleanName(c))) };
      if (isMainValue(r.main)) row.main = r.main; // the server keeps its own value anyway (MenuService.saveDraft)
      for (const name of [row.label].concat(row.d)) { const bad = nameProblem(name); if (bad) return { problem: bad }; }
      rows.push(row);
    }
    rows.sort((a, b) => mealIndex(a.meal) - mealIndex(b.meal)); // keeps the order inside a meal
    rows.forEach((r, i) => {
      const above = i && rows[i - 1].meal === r.meal ? rows[i - 1] : null;
      r.d = r.d.map((c, j) => (c === JOIN && (!above || !above.d[j]) ? '' : c));
    });
    return { rows };
  }

  function sameRows(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  /**
   * What changed between two versions of a week (text rows), for the person who approves and for the history.
   * @returns {object[]} {kind: 'dish', meal, label, day, from, to} | {kind: 'label', meal, from, to} | {kind: 'order', meal}
   */
  function diffRows(before, after) {
    const out = [], was = new Map(before.map(r => [r.id, r])), now = new Map(after.map(r => [r.id, r]));
    const cells = (r, from, to) => { for (let i = 0; i < 7; i++) if (from[i] !== to[i]) out.push({ kind: 'dish', meal: r.meal, label: r.label, day: i, from: from[i], to: to[i] }); };
    const none = ['', '', '', '', '', '', ''];
    const onlyName = r => !!r.label && !r.d.some(Boolean); // a line added or removed without dishes
    for (const meal of MEALS) {
      for (const r of after.filter(x => x.meal === meal.id)) {
        const old = was.get(r.id);
        if (old ? old.label !== r.label : onlyName(r)) out.push({ kind: 'label', meal: r.meal, from: old ? old.label : '', to: r.label });
        cells(r, old ? old.d : none, r.d);
      }
      for (const r of before.filter(x => x.meal === meal.id && !now.has(x.id))) {
        if (onlyName(r)) out.push({ kind: 'label', meal: r.meal, from: r.label, to: '' });
        cells(r, r.d, none);
      }
      const kept = list => list.filter(x => x.meal === meal.id && was.has(x.id) && now.has(x.id)).map(x => x.id).join();
      if (kept(before) !== kept(after)) out.push({ kind: 'order', meal: meal.id });
    }
    return out;
  }

  /**
   * How many rows each cell of a column covers when shown: 1, more (cells joined below it), or 0 (joined).
   * @param {(i: number) => boolean} joined  is cell i joined with the one above it?
   */
  function spans(count, joined) {
    const out = new Array(count).fill(1);
    for (let i = 1, head = 0; i < count; i++) {
      if (joined(i)) { out[i] = 0; out[head]++; } else head = i;
    }
    return out;
  }
  /** Spans of day `day` of one meal's rows, and of their names (the same name on following lines is one name). */
  function daySpans(rows, day) { return spans(rows.length, i => rows[i].d[day] === JOIN); }
  function labelSpans(rows) { return spans(rows.length, i => !!rows[i].label && rows[i].label === rows[i - 1].label); }

  /** The menu of a week as it should be shown: its meals with their rows. */
  function meals(rows) { return MEALS.map(m => ({ id: m.id, name: m.name, rows: rows.filter(r => r.meal === m.id) })).filter(m => m.rows.length); }

  return {
    MENUS, MEALS, DAYS, MONTHS, JOIN, PRINTABLE, MAX_ROWS, ROTATION_DAYS, menuOf, isDate, addDays, weekStart, isWeekStart, dayIndex, monthOf, weeksOfMonth,
    weekNumber, addMonths, monthName, dateText, weekText, weekKey, cleanName, nameProblem, resolveDish, dishName, dishIndex, pairKey, bareName, closeNames,
    similarPairs, toText, cleanRows, sameRows, diffRows, daySpans, labelSpans, meals,
    CUISINES, MAIN_MEALS, isCuisine, isMainValue, cuisineOfLabel, mainOf, cuisineOf, cuisineName,
  };
});
