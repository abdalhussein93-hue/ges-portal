/*
 * Manpower: has this person left for vacation?
 *
 * A booked vacation no longer starts by itself. When its first day comes, the person is "waiting"
 * (still counted as here) until an Admin confirms that they left. That is stored on the person as
 *   vacLeft: {start, by, byUser, at}   start = the vacationStart it belongs to, so another booking
 *                                      (other dates) always needs its own confirmation
 * Vacations that began before CONFIRM_FROM had already started by themselves and stay as they are,
 * unless they were booked after this rule (vacAsk).
 *
 * Shared by the server (Node.js) and the browser (served as /shared/leave.js).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GESLeave = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const CONFIRM_FROM = '2026-12-02';

  function isConfirmed(s) { return !!(s && s.vacLeft && typeof s.vacLeft === 'object' && s.vacLeft.start && s.vacLeft.start === s.vacationStart); }

  /** The departure is settled: confirmed, or started before the rule. (The first day may still be to come.) */
  function hasLeft(s) {
    return !!(s && s.onVacation && s.vacationStart) && (isConfirmed(s) || (s.vacationStart < CONFIRM_FROM && !s.vacAsk));
  }

  /** 'none' | 'planned' | 'waiting' (an Admin must confirm) | 'active' | 'overdue' (not back yet); today = YYYY-MM-DD */
  function state(s, today) {
    if (!s || !s.onVacation || !s.vacationStart) return 'none';
    if (s.vacationStart > today) return 'planned';
    if (!hasLeft(s)) return 'waiting';
    return s.vacationEnd && s.vacationEnd < today ? 'overdue' : 'active';
  }

  function isAway(s, today) { const v = state(s, today); return v === 'active' || v === 'overdue'; }

  /** Writes new or changed dates on a person; what was confirmed stays only while they are away. */
  function book(s, start, end, note, today) {
    const away = isAway(s, today), confirmed = isConfirmed(s);
    s.onVacation = true; s.vacationStart = start; s.vacationEnd = end; s.vacationNote = note;
    if (away && start <= today) {
      if (confirmed) s.vacLeft.start = start;
      else if (start >= CONFIRM_FROM) s.vacLeft = { start: start }; // left before the rule, date corrected
    } else {
      delete s.vacLeft;
      s.vacAsk = true;
    }
  }

  /** After a return or a cancelled booking. */
  function clear(s) { delete s.vacLeft; delete s.vacAsk; }

  return { CONFIRM_FROM, isConfirmed, hasLeft, state, isAway, book, clear };
});