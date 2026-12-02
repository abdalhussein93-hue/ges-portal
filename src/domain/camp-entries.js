/*
 * Camp Management: the supervisor confirms that the check in/out entry is finished.
 *
 * Each camp has a list of confirmations in campData._entry[camp name]:
 *   {id, at, by, byUser, note, counts: {in, out, transfer, other}, pending}
 * (the server writes at, by and byUser). A check in/out log record is "new" when it was entered after
 * the last confirmation, whatever date it is for. A change the Admin approves later still counts from when
 * it was entered: the supervisor already confirmed it, and the confirmation lists what was waiting.
 *
 * Shared by the server (Node.js) and the browser (served as /shared/camp-entries.js).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GESEntries = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  /** Before the first confirmation, everything from 2 December 2026 (UAE time) is new. */
  const START = '2026-12-01T20:00:00.000Z';
  const SECTION = '_entry';
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

  /** When a record was entered (records without that time: when it was approved). */
  function entryTime(e) { return (isObj(e) && (e.ts || e.approvedAt)) || ''; }

  function kind(e) {
    const a = isObj(e) ? e.action : '';
    return a === 'Check In' ? 'in' : a === 'Check Out' ? 'out' : a === 'Transfer' ? 'transfer' : 'other';
  }

  function counts(list) {
    const out = { in: 0, out: 0, transfer: 0, other: 0 };
    for (const e of list) out[kind(e)]++;
    return out;
  }

  /** The confirmations of a camp, oldest first. */
  function checks(campData, camp) {
    const all = isObj(campData) && isObj(campData[SECTION]) ? campData[SECTION][camp] : null;
    return Array.isArray(all) ? all.filter(c => isObj(c) && typeof c.at === 'string') : [];
  }

  /** Records that reached the log after `from` and up to `to` (newest first). */
  function between(records, from, to) {
    return records.filter(e => { const t = entryTime(e); return t > from && (!to || t <= to); })
      .sort((a, b) => (entryTime(a) < entryTime(b) ? 1 : -1));
  }

  /** What is not confirmed yet: {list, since, last}. */
  function unconfirmed(records, list) {
    const last = list[list.length - 1] || null;
    const since = last ? last.at : START;
    return { list: between(records, since), since, last };
  }

  /** The records a confirmation covered. */
  function covered(records, list, i) {
    return between(records, i ? list[i - 1].at : START, list[i].at);
  }

  return { START, SECTION, entryTime, kind, counts, checks, between, unconfirmed, covered };
});