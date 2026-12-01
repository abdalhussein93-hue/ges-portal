'use strict';
/** Manpower, Vacation Due: a date is saved when it is finished, never while it is typed. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', '..', 'public', ...p), 'utf8').replace(/\r\n/g, '\n');
const PAGE = read('apps', 'manpower', 'index.html');
const SRC = read('shared', 'manpower.js');

/** The due date part of manpower.js, with a pretend page and one person. */
function page() {
  const from = SRC.indexOf("  var LAST_DAY = "), to = SRC.indexOf('  // every other date: only 4 digits');
  assert.ok(from > 0 && to > from);
  const p = { person: { id: 1, name: 'A', vacationDue: '2026-05-31', history: [] }, on: {}, toasts: [], asked: [], answer: false, saves: 0 };
  const context = {
    staff: [p.person], profId: null, currentPage: 'vacation', esc: x => String(x), tsFmt: d => d, today: () => '2026-12-01',
    $: () => ({ classList: { contains: () => false } }), getById: () => p.person, daysUntil: () => 5, dueState: () => 'soon',
    addHist: (s, type, detail) => s.history.push(detail), saveData: () => { p.saves++; }, updateStats() {}, openProfile() {},
    toast: m => p.toasts.push(m), confirm: m => { p.asked.push(m); return p.answer; }, setTimeout: (f, ms, ...a) => f(...a),
    window: { renderDueList() {}, renderVacation() {} },
    document: { querySelector: () => null, querySelectorAll: () => [], addEventListener: (name, f) => { (p.on[name] = p.on[name] || []).push(f); } },
  };
  vm.runInNewContext(SRC.slice(from, to), context);
  p.box = { value: '2026-05-31', dataset: { id: '1' }, validity: { badInput: false }, classList: { contains: c => c === 'mp-due' } };
  p.fire = (name, more) => (p.on[name] || []).forEach(f => f(Object.assign({ target: p.box, preventDefault() {} }, more)));
  /** Types like a person: each key, and the date the browser reports after it. */
  p.type = values => values.forEach(v => { p.fire('keydown', { key: '1' }); p.box.value = v; p.fire('input'); p.fire('change'); });
  return p;
}
const YEAR = ['0002-11-19', '0020-11-19', '0202-11-19', '2026-11-19']; // what the browser reports while 2026 is typed

test('due date: nothing is saved while the year is typed; Enter saves once', () => {
  const p = page();
  p.type(YEAR);
  assert.deepEqual([p.person.vacationDue, p.saves, p.person.history.length], ['2026-05-31', 0, 0]);
  p.fire('keydown', { key: 'Enter' });
  assert.deepEqual([p.person.vacationDue, p.saves, p.person.history.length], ['2026-11-19', 1, 1]);
  p.fire('focusout');
  assert.equal(p.saves, 1, 'leaving the box does not save it again');
});

test('due date: leaving the box saves it; a date from the calendar is saved at once', () => {
  let p = page();
  p.type(YEAR);
  p.fire('focusout');
  assert.deepEqual([p.person.vacationDue, p.saves], ['2026-11-19', 1]);
  p = page();
  p.fire('pointerdown');
  p.box.value = '2027-01-02';
  p.fire('change');
  assert.deepEqual([p.person.vacationDue, p.saves], ['2027-01-02', 1]);
});

test('due date: wrong or incomplete dates are never saved', () => {
  for (const [value, badInput] of [['0002-11-19', false], ['1999-12-31', false], ['2101-01-01', false], ['', true]]) {
    for (const leave of [{ name: 'keydown', key: 'Enter' }, { name: 'focusout' }]) {
      const p = page();
      p.fire('keydown', { key: '1' });
      p.box.value = value; p.box.validity.badInput = badInput;
      p.fire(leave.name, leave);
      assert.deepEqual([p.person.vacationDue, p.saves, p.toasts.length], ['2026-05-31', 0, 1], `${value} ${leave.name}`);
      if (leave.name === 'focusout') assert.equal(p.box.value, '2026-05-31', 'the old date is shown again');
    }
  }
});

test('due date: removing one asks first; Escape undoes', () => {
  const p = page();
  p.box.value = '';
  p.fire('focusout');
  assert.deepEqual([p.asked.length, p.person.vacationDue, p.box.value], [1, '2026-05-31', '2026-05-31']);
  p.answer = true; p.box.value = '';
  p.fire('focusout');
  assert.equal(p.person.vacationDue, '');
  const q = page();
  q.type(YEAR);
  q.fire('keydown', { key: 'Escape' });
  assert.deepEqual([q.box.value, q.saves], ['2026-05-31', 0]);
});

test('due date: the page uses the new box', () => {
  assert.equal(PAGE.includes('onchange="setDue('), false, 'no date box saves while typing');
  assert.equal(PAGE.split('mpDueBox(s)').length - 1, 1);
});