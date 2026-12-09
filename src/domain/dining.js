'use strict';
/**
 * Dining Halls Management - rules shared by the app definition, the scan service and the import.
 *
 * Setup document (saved like the other apps' data, changed only by Admins):
 *   { version, nextBarcode, cardPools, people: [{id, name, company, room, hall, barcode, allowed}], companies: [..],
 *     settings: {entryRule, lunchFrom, dinnerFrom, allowUnregistered, halls, meals, closedBetween, card} }
 *   Card barcodes are MH00001 ... MH(nextBarcode - 1), plus PREFIX00001 ... PREFIX(n) for each
 *   cardPools {PREFIX: n} (cards added after an Admin chose another prefix); a card belongs to the
 *   person who has its barcode.
 *   settings.halls  [{id, label, short, sub, color, off}]: the id never changes (people, scans and cards
 *                   point at it); an Admin renames a hall or switches it off (off = not at the gates).
 *   settings.meals  [{id, name, from 'HH:MM', to 'HH:MM'}]: the id never changes (it is the "one entry
 *                   per meal" key), so renaming a meal never lets anybody in twice.
 *                   A scan belongs to the last meal that has started (before the first: the first meal).
 *   closedBetween   true = scans outside every meal's from-to are refused.
 * Scans are not in the document: each one is a row in the dining_scans table.
 */

const TIME_ZONE = 'Asia/Dubai';
const HALLS = Object.freeze([
  { id: 'Senior', label: 'Senior Mess', short: 'Senior', sub: 'Officers', color: '#1a3a8f' },
  { id: 'Junior', label: 'Junior Mess', short: 'Junior', sub: 'Enlisted', color: '#8f6a00' },
  { id: 'Worker1', label: 'Worker 1', short: 'W1', sub: 'Mess hall', color: '#1a7a4a' },
  { id: 'Worker2', label: 'Worker 2', short: 'W2', sub: 'Mess hall', color: '#00695c' },
  { id: 'Worker3', label: 'Worker 3', short: 'W3', sub: 'Mess hall', color: '#558b2f' },
  { id: 'Worker4', label: 'Worker 4', short: 'W4', sub: 'Mess hall', color: '#283593' },
  { id: 'Worker5', label: 'Worker 5', short: 'W5', sub: 'Mess hall', color: '#ad1457' },
].map(h => Object.freeze(h)));
const HALL_IDS = new Set(HALLS.map(h => h.id));
const MEALS = Object.freeze(['Breakfast', 'Lunch', 'Dinner']);
const DEFAULT_SETTINGS = Object.freeze({ entryRule: 'meal', lunchFrom: 11, dinnerFrom: 17, allowUnregistered: true });
const FIRST_POOL = 1000; // the old app started with 1000 cards
const MAX_BARCODE = 64;
const MAX_HALLS = 30, MAX_MEALS = 6;
const ID_RE = /^[A-Za-z0-9_-]{1,24}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const PREFIX_RE = /^[A-Z]{1,4}$/;
const CARD_SIZES = Object.freeze(['small', 'medium', 'large']);

const PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Calendar day (YYYY-MM-DD), hour (0-23) and minute in camp time. */
function localParts(date) {
  const p = {};
  for (const x of PARTS.formatToParts(date)) p[x.type] = x.value;
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute) || 0 };
}

function text(v, max = 200) { return String(v == null ? '' : v).trim().slice(0, max); }
function hhmm(min) { return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`; }
/** 'HH:MM' -> minutes after midnight, or null. */
function toMinutes(s) {
  const m = HHMM_RE.exec(String(s == null ? '' : s));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** The Admin's hall list, checked; null if there is none or it is unusable (then the built-in halls). */
function cleanHalls(list) {
  if (!Array.isArray(list)) return null;
  const out = [], seen = new Set();
  for (const h of list) {
    if (!h || typeof h !== 'object') continue;
    const id = String(h.id == null ? '' : h.id), label = text(h.label, 40);
    if (!ID_RE.test(id) || seen.has(id) || !label) continue;
    seen.add(id);
    out.push({ id, label, short: text(h.short, 10) || label.slice(0, 10), sub: text(h.sub, 40), color: COLOR_RE.test(h.color) ? h.color : '#6b7280', off: h.off === true });
    if (out.length >= MAX_HALLS) break;
  }
  return out.some(h => !h.off) ? out : null;
}

/** The meals as they were before meal settings existed: lunch and dinner start on the hour. */
function defaultMeals(lunchFrom, dinnerFrom) {
  return [
    { id: 'Breakfast', name: 'Breakfast', from: '05:00', to: hhmm(lunchFrom * 60) },
    { id: 'Lunch', name: 'Lunch', from: hhmm(lunchFrom * 60), to: hhmm(dinnerFrom * 60) },
    { id: 'Dinner', name: 'Dinner', from: hhmm(dinnerFrom * 60), to: '23:59' },
  ];
}

/** The Admin's meals, checked and in time order; null if unusable (then the meals from lunchFrom / dinnerFrom). */
function cleanMeals(list) {
  if (!Array.isArray(list)) return null;
  const out = [], seen = new Set();
  for (const m of list) {
    if (!m || typeof m !== 'object') return null;
    const id = String(m.id == null ? '' : m.id), name = text(m.name, 30);
    const from = toMinutes(m.from), to = toMinutes(m.to);
    if (!ID_RE.test(id) || id === 'Day' || seen.has(id) || !name || from == null || to == null || to <= from) return null;
    seen.add(id);
    out.push({ id, name, from: hhmm(from), to: hhmm(to) });
  }
  if (!out.length || out.length > MAX_MEALS) return null;
  out.sort((a, b) => toMinutes(a.from) - toMinutes(b.from));
  for (let i = 1; i < out.length; i++) if (toMinutes(out[i].from) < toMinutes(out[i - 1].to)) return null; // overlapping
  return out;
}

function cleanCard(c) {
  c = c && typeof c === 'object' ? c : {};
  const prefix = String(c.prefix == null ? '' : c.prefix).trim().toUpperCase();
  return { title: text(c.title, 60), size: CARD_SIZES.includes(c.size) ? c.size : 'medium', prefix: PREFIX_RE.test(prefix) ? prefix : 'MH' };
}

function isDay(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

/** The settings with defaults filled in and anything invalid replaced. */
function settingsOf(doc) {
  const s = Object.assign({}, DEFAULT_SETTINGS, (doc && doc.settings) || {});
  const out = Object.assign({}, DEFAULT_SETTINGS);
  if (s.entryRule === 'day' || s.entryRule === 'meal') out.entryRule = s.entryRule;
  const lunch = Number(s.lunchFrom), dinner = Number(s.dinnerFrom);
  if (Number.isInteger(lunch) && Number.isInteger(dinner) && lunch >= 1 && lunch < dinner && dinner <= 23) {
    out.lunchFrom = lunch; out.dinnerFrom = dinner;
  }
  out.allowUnregistered = s.allowUnregistered !== false;
  out.halls = cleanHalls(s.halls) || HALLS.map(h => Object.assign({ off: false }, h));
  out.meals = cleanMeals(s.meals) || defaultMeals(out.lunchFrom, out.dinnerFrom);
  out.closedBetween = s.closedBetween === true;
  out.card = cleanCard(s.card);
  return out;
}

function mealsIn(settings) {
  return settings && Array.isArray(settings.meals) ? settings.meals
    : defaultMeals((settings && settings.lunchFrom) || DEFAULT_SETTINGS.lunchFrom, (settings && settings.dinnerFrom) || DEFAULT_SETTINGS.dinnerFrom);
}

/** The meal (its id) at this many minutes after midnight: the last one that has started, else the first. */
function mealAt(minutes, settings) {
  const list = mealsIn(settings);
  let meal = list[0];
  for (const m of list) if (toMinutes(m.from) <= minutes) meal = m;
  return meal.id;
}

/** Is a meal being served at this many minutes after midnight (from - to, both included)? */
function serving(minutes, settings) {
  return mealsIn(settings).some(m => toMinutes(m.from) <= minutes && minutes <= toMinutes(m.to));
}

/** The next meal to start after this time today, or null. */
function nextMeal(minutes, settings) {
  return mealsIn(settings).find(m => toMinutes(m.from) > minutes) || null;
}

/** The meal at the start of this hour (kept for older callers). */
function mealOf(hour, settings) {
  return mealAt(hour * 60, settings);
}

/** A meal's name (meal ids of deleted meals show as they are). */
function mealName(id, settings) {
  const m = mealsIn(settings).find(x => x.id === id);
  return m ? m.name : String(id == null ? '' : id);
}

/** Hall list from settingsOf(); hallInfo finds a hall even if it is not in the list any more. */
function hallInfo(id, settings) {
  const list = (settings && settings.halls) || HALLS;
  return list.find(h => h.id === id) || HALLS.find(h => h.id === id) || null;
}
/** A hall where people can be scanned now (in the list and not switched off). */
function isOpenHall(id, settings) {
  const h = ((settings && settings.halls) || HALLS).find(x => x.id === id);
  return !!h && h.off !== true;
}
/** A hall id that records may carry: in the list (on or off) or one of the built-in halls. */
function isKnownHall(id, settings) {
  return !!hallInfo(id, settings);
}
function hallLabel(id, settings) {
  const h = hallInfo(id, settings);
  return h ? h.label : String(id == null ? '' : id);
}

/** Every card number of the setup: the MH cards, then each other prefix's cards. */
function cardCodes(doc) {
  const out = [];
  const top = Math.max(FIRST_POOL, (Number(doc && doc.nextBarcode) || 0) - 1);
  for (let i = 1; i <= top; i++) out.push(poolCode(i));
  const pools = doc && doc.cardPools && typeof doc.cardPools === 'object' ? doc.cardPools : {};
  for (const prefix of Object.keys(pools).sort()) {
    const n = Math.min(Number(pools[prefix]) || 0, 99999);
    if (prefix === 'MH' || !PREFIX_RE.test(prefix)) continue;
    for (let i = 1; i <= n; i++) out.push(poolCode(i, prefix));
  }
  return out;
}

/** One entry per meal, or one per day. */
function slotOf(meal, settings) {
  return settings.entryRule === 'day' ? 'Day' : meal;
}

/** Barcode as stored and compared: no spaces, upper case. '' if it cannot be a barcode. */
function normBarcode(value) {
  const s = String(value == null ? '' : value).replace(/\s+/g, '').toUpperCase();
  if (!s || s.length > MAX_BARCODE || /[\u0000-\u001f<>"'`\\]/.test(s)) return '';
  return s;
}

function poolCode(n, prefix = 'MH') { return prefix + String(n).padStart(5, '0'); }
function poolNumber(code) {
  const m = /^MH(\d{1,9})$/.exec(normBarcode(code));
  return m ? Number(m[1]) : 0;
}

/**
 * NFC tag id as stored and compared: the tag's serial number without separators, upper case
 * ("04:a2:3b:91" -> "04A23B91"). '' if it cannot be one.
 */
function normNfc(value) {
  const s = String(value == null ? '' : value).replace(/[\s:\-]/g, '').toUpperCase();
  return /^[0-9A-Z]{4,40}$/.test(s) ? s : '';
}

const INDEX = new WeakMap(); // people array -> Map(card barcode / 'NFC:' + tag id -> person)
/**
 * The person holding this card, or null. `code` is a card barcode or an NFC tag id
 * (a tag may also carry the card's barcode as text).
 */
function findPerson(doc, code) {
  const people = doc && Array.isArray(doc.people) ? doc.people : [];
  let map = INDEX.get(people);
  if (!map) {
    map = new Map();
    for (const p of people) {
      const b = p && normBarcode(p.barcode);
      if (b && !map.has(b)) map.set(b, p);
      const n = p && normNfc(p.nfc);
      if (n && !map.has('NFC:' + n)) map.set('NFC:' + n, p);
    }
    INDEX.set(people, map);
  }
  const nfc = normNfc(code);
  return map.get(code) || (nfc && map.get('NFC:' + nfc)) || null;
}

/** The old app called the first worker hall "Worker". */
function legacyHall(name) {
  const s = String(name == null ? '' : name).trim();
  return s === 'Worker' ? 'Worker1' : s;
}

/**
 * Reads a backup file of the old offline app (mess_backup_YYYY-MM-DD.json):
 *   {barcodePool, people, companies, entryLog, entries}
 * @returns {{doc: object, scans: object[]}} the setup document and the scan records
 *   (rows ready for dining_scans; legacyKey matches the old app's own duplicate check)
 */
function fromLegacyBackup(file, settings = DEFAULT_SETTINGS) {
  if (!file || typeof file !== 'object' || (!Array.isArray(file.people) && !Array.isArray(file.entryLog))) {
    return null;
  }
  const people = [];
  const seenIds = new Set(), seenCards = new Set();
  for (const p of Array.isArray(file.people) ? file.people : []) {
    if (!p || typeof p !== 'object') continue;
    const barcode = normBarcode(p.barcode);
    let id = text(p.id, 40);
    if (!barcode || seenCards.has(barcode)) continue;
    if (!id || seenIds.has(id)) id = `p${people.length + 1}_${barcode}`;
    seenIds.add(id); seenCards.add(barcode);
    const person = { id, name: text(p.name), company: text(p.company), room: text(p.room, 40), hall: legacyHall(p.category || p.hall), barcode, allowed: p.allowed !== false };
    const nfc = normNfc(p.nfc);
    if (nfc) person.nfc = nfc;
    people.push(person);
  }
  let top = FIRST_POOL;
  for (const b of Array.isArray(file.barcodePool) ? file.barcodePool : []) top = Math.max(top, poolNumber(b && b.barcode));
  for (const p of people) top = Math.max(top, poolNumber(p.barcode));
  const companies = [...new Set((Array.isArray(file.companies) ? file.companies : []).map(c => text(c)).filter(Boolean))].sort();

  const scans = [];
  for (const e of Array.isArray(file.entryLog) ? file.entryLog : []) {
    if (!e || typeof e !== 'object') continue;
    const time = Number(e.time);
    const barcode = normBarcode(e.barcode);
    if (!Number.isFinite(time) || time <= 0 || !barcode || (e.status !== 'allowed' && e.status !== 'denied')) continue;
    const at = new Date(time);
    const { day, hour, minute } = localParts(at);
    const meal = mealAt(hour * 60 + minute, settings);
    const name = text(e.name);
    scans.push({
      at, day, meal, slot: meal, hall: legacyHall(e.mess), barcode, personId: null,
      name: name === 'Unknown' ? '' : name, company: text(e.company), room: '',
      status: e.status, reason: text(e.note), scannedBy: '', scannedByName: text(e.scannedBy, 80), method: e.method === 'nfc' ? 'nfc' : 'code',
      legacyKey: `${e.barcode}_${e.time}_${e.mess}_${e.status}`.slice(0, 300),
    });
  }
  const doc = { version: 1, nextBarcode: top + 1, people, companies, settings: Object.assign({}, DEFAULT_SETTINGS) };
  return { doc, scans };
}

module.exports = {
  TIME_ZONE, HALLS, HALL_IDS, MEALS, DEFAULT_SETTINGS, FIRST_POOL, MAX_HALLS, MAX_MEALS, CARD_SIZES,
  localParts, isDay, settingsOf, mealOf, mealAt, serving, nextMeal, mealName, slotOf, toMinutes,
  hallInfo, hallLabel, isOpenHall, isKnownHall, cardCodes,
  normBarcode, normNfc, poolCode, poolNumber, findPerson, legacyHall, fromLegacyBackup,
};
