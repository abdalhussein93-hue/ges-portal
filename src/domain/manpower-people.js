'use strict';
/**
 * The Manpower staff list as other apps may see it (the Duty Board picks its staff from it and
 * shows their vacations and departures).
 *
 * Only what a roster needs leaves Manpower: number, name, position, department, phone, the booked
 * vacation and the departure. Never salary, visa, room, nationality, notes or history.
 */
const Leave = require('./leave');

/** Movement types that mean the person is leaving the company (the Manpower app's MV_STATS). */
const MOVEMENTS = new Set(['Resigned', 'Terminated', 'Transferred', 'Other Location', 'Visa Issue']);

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = v => (v === null || v === undefined ? '' : String(v).trim());
const isDay = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** One person, reduced to what a roster needs. `today` = YYYY-MM-DD. */
function person(s, today) {
  const vacation = s.onVacation && isDay(s.vacationStart)
    ? { start: s.vacationStart, end: isDay(s.vacationEnd) ? s.vacationEnd : '', state: Leave.state(s, today) }
    : null;
  const lastDay = [s.lastWorkDay, s.checkOutDate, s.movementDate].find(isDay) || '';
  const leaving = MOVEMENTS.has(s.movementType)
    ? { type: s.movementType, lastDay, gone: s.inMainList === false }
    : null;
  return {
    id: s.id, empNo: text(s.empNo), name: text(s.name), position: text(s.position),
    dept: text(s.dept), phone: text(s.phone), vacation, leaving,
  };
}

/**
 * @param {object[]} staff  the Manpower staff list
 * @param {string} today    YYYY-MM-DD
 * @param {Set<string>|null} onlyEmpNos  null = everybody; otherwise only these employee numbers
 */
function peopleOf(staff, today, onlyEmpNos = null) {
  const out = [];
  for (const s of Array.isArray(staff) ? staff : []) {
    if (!isObj(s) || !text(s.name)) continue;
    const p = person(s, today);
    if (onlyEmpNos && !(p.empNo && onlyEmpNos.has(p.empNo))) continue;
    out.push(p);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

module.exports = { MOVEMENTS, person, peopleOf };
