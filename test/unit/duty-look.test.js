'use strict';
/** Duty Board screen helpers: coverage only inside a task's hours, block labels, night hours. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../../public/shared/duty-look.js');

const h = x => x * 60;
const duty = (task, s, e) => ({ task, m: { s: h(s), e: h(e) } });

describe('duty look: coverage', () => {
  const duties = [duty('Breakfast', 4, 9), duty('Breakfast', 5, 9), duty('Lunch', 10, 15), duty('Wash', 4, 9), duty('Wash', 18, 23)];
  const tasks = [{ name: 'Breakfast', min: 2 }, { name: 'Lunch', min: 2 }, { name: 'Wash', min: 1 }];
  const spans = L.taskSpans(duties);

  it('a task is worked from its first duty to its last', () => {
    assert.deepEqual(spans.Breakfast, { s: h(4), e: h(9) });
    assert.deepEqual(spans.Wash, { s: h(4), e: h(23) });
  });

  it('a minimum counts only during the task hours', () => {
    assert.deepEqual(L.slotInfo(h(20), duties, tasks, spans).short.map(x => x.name), []); // Breakfast/Lunch are not worked at 20:00
    assert.deepEqual(L.slotInfo(h(12), duties, tasks, spans).short.map(x => x.name), ['Lunch', 'Wash']); // 1 of 2 on Lunch; Wash has a break
    assert.deepEqual(L.slotInfo(h(4.5), duties, tasks, spans).short.map(x => x.name), ['Breakfast']); // only one until 05:00
    assert.deepEqual(L.slotInfo(h(6), duties, tasks, spans).short, []);
  });

  it('counts the people on duty', () => {
    const c = L.slotInfo(h(6), duties, tasks, spans);
    assert.equal(c.tot, 3);
    assert.deepEqual(c.by, { Breakfast: 2, Wash: 1 });
    assert.equal(L.slotInfo(h(2), duties, tasks, spans).tot, 0);
  });
});

describe('duty look: timeline', () => {
  it('chooses how much text fits', () => {
    assert.equal(L.labelMode(40), 'narrow');
    assert.equal(L.labelMode(64), 'narrow'); // one hour at the usual zoom
    assert.equal(L.labelMode(120), 'mid');
    assert.equal(L.labelMode(300), 'full');
  });
  it('short times', () => {
    assert.equal(L.shortTime('04:00', '05:00'), '4–5');
    assert.equal(L.shortTime('16:30', '17:00'), '16:30–17');
  });
  it('night hours 22:00–06:00 on the timeline', () => {
    assert.deepEqual(L.nightRuns(2, 21), [[0, 4], [20, 21]]); // 02–06, then 22–23
    assert.deepEqual(L.nightRuns(6, 16), []);
    assert.deepEqual(L.nightRuns(0, 24), [[0, 6], [22, 24]]);
  });
  it('the colours are all different', () => {
    assert.equal(new Set(L.PALETTE).size, L.PALETTE.length);
  });
});
