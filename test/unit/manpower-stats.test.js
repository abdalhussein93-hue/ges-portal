'use strict';
/** Manpower's top bar, run with the page's own code (public/apps/manpower/index.html). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PAGE = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'apps', 'manpower', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const code = PAGE.slice(PAGE.indexOf('\nfunction updateStats(){'), PAGE.indexOf('\nfunction filterDept(d){'));

/** The counters shown: {label: number}. Staff: {status, left?, leave?, movementType?} */
function bar(staff, statuses) {
  const strip = {};
  const page = {
    staff, STATUS_LIST: statuses, vacFilter: false, esc: x => x,
    document: { getElementById: () => strip },
    deptCounts: d => d !== 'Third Party', inMovement: s => !!s.movementType, isInMain: s => !s.left,
    onLeaveToday: s => !!s.leave, vacState: () => '', countsInMain: s => !s.leave,
  };
  vm.runInNewContext(`${code}\nupdateStats();`, page);
  return Object.fromEntries([...strip.innerHTML.matchAll(/stat-num"[^>]*>(\d+)<\/span><span class="stat-label">([^<]*)</g)].map(m => [m[2], Number(m[1])]));
}

test('manpower top bar: statuses with 0 people are hidden, nothing else changes', () => {
  const statuses = ['Active', 'Temporary', 'Additional', 'Saipem'];
  const staff = [
    { status: 'Temporary' }, { status: 'Temporary' }, { status: 'Saipem', leave: true },
    { status: 'Active', left: true, movementType: 'Transferred' }, { status: 'Active', dept: 'Third Party' },
  ];
  assert.deepEqual(bar(staff, statuses),
    { 'Main List': 2, Temporary: 2, Resigned: 0, Terminated: 0, Transferred: 1, 'On Vacation': 1, 'Third Party': 1 });
  assert.deepEqual(statuses, ['Active', 'Temporary', 'Additional', 'Saipem'], 'the list itself is untouched');
});

test('manpower top bar: a status comes back as soon as someone counts in it', () => {
  assert.equal(bar([{ status: 'Additional' }], ['Active', 'Additional']).Additional, 1);
  assert.equal('Active' in bar([{ status: 'Additional' }], ['Active', 'Additional']), false);
});