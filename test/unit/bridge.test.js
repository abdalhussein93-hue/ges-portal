'use strict';
/** The browser's save engine (public/shared/bridge.js), run with a pretend page and server. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Patch = require('../../src/domain/patch');

const CODE = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'shared', 'bridge.js'), 'utf8');
const tick = () => new Promise(r => setImmediate(r));
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };

/** A page with the data {a: 1}; patch(body) answers each save, changes() each "what is new?". */
async function page({ patch, changes, live = true }) {
  const p = { doc: { a: 1 }, saves: [], reloads: 0, alerts: [], events: {}, listeners: {}, added: [] };
  const api = (method, url, body) => {
    if (url === '/api/me') return Promise.resolve({ username: 'me', apps: { costing: 'operator' } });
    if (url === '/api/apps') return Promise.resolve([{ id: 'costing' }]);
    if (url.endsWith('/data')) return Promise.resolve({ rev: 1, doc: { a: 1 } });
    if (url.includes('/changes')) return Promise.resolve().then(changes);
    p.saves.push(body.ops);
    return Promise.resolve().then(() => patch(body, p.saves.length));
  };
  const window = {
    GVCPatch: Patch, addEventListener: (n, f) => { p.listeners[n] = f; },
    GESPortal: { api, withCamp: u => u, chooseCamp: () => Promise.resolve(null), displayName: x => x,
      mount() {}, onBeforeLeave() {}, setViewOnly() {}, setLive() {}, setOnline() {}, notice() {}, toast() {}, cover() {} },
  };
  class EventSource { addEventListener(n, f) { p.events[n] = f; } }
  vm.runInNewContext(CODE, {
    window, EventSource, console, Promise, JSON, Date, Math, Object,
    document: { readyState: 'complete', addEventListener() {}, visibilityState: 'visible' },
    location: { reload: () => { p.reloads++; } }, alert: m => p.alerts.push(m),
    setInterval() {}, clearTimeout() {}, setTimeout: f => { p.timer = f; },
  });
  const adapter = live ? { getLive: () => p.doc, applyLive: ops => Patch.apply(p.doc, ops), onAdded: ops => p.added.push(...ops) } : {};
  p.engine = window.GESBridge.create('costing', adapter);
  await settle();
  return p;
}
const ok = (rev, more) => Object.assign({ rev, missed: [], reload: false, conflicts: 0 }, more);

test('bridge: when the server asks for a reload, the page really reloads', async () => {
  const p = await page({ patch: () => ok(2, { reload: true }) });
  p.doc.a = 2; p.engine.save();
  await settle();
  assert.equal(p.reloads, 1);
});

test('bridge: what is typed while such a save is on its way is saved before the reload', async () => {
  for (const live of [true, false]) {
    let p = null;
    p = await page({ live, patch: (body, n) => {
      assert.equal(p.reloads, 0);
      if (n === 1) { p.doc.b = 'typed meanwhile'; p.engine.save(live ? null : Patch.clone(p.doc)); return ok(2, { reload: true, missed: null }); }
      return ok(3);
    } });
    p.doc.a = 2; p.engine.save(live ? null : Patch.clone(p.doc));
    await settle();
    assert.deepEqual(p.saves, [[{ o: 's', p: ['a'], v: 2 }], [{ o: 's', p: ['b'], v: 'typed meanwhile' }]], 'each change is sent once');
    assert.equal(p.reloads, 1);
  }
});

test('bridge: a refused change reloads the page, and is not sent again', async () => {
  let p = null;
  p = await page({ patch: () => { p.doc.b = 1; p.engine.save(); throw Object.assign(new Error('Day is confirmed'), { status: 403, data: { denied: true } }); } });
  p.doc.a = 2; p.engine.save();
  await settle();
  assert.equal(p.reloads, 1);
  assert.equal(p.saves.length, 1);
  assert.match(p.alerts[0], /NOT saved[\s\S]*Day is confirmed/);
  let asked = false;
  p.listeners.beforeunload({ preventDefault: () => { asked = true; } });
  assert.equal(asked, false, 'nothing stops the reload');
});

test('bridge: the page reloads when all data was replaced by an import', async () => {
  const p = await page({ patch: () => ok(2), changes: () => ({ rev: 9, reload: true }) });
  p.events.change({ data: JSON.stringify({ rev: 9, by: 'x', clientId: 'other' }) });
  await settle();
  assert.equal(p.reloads, 1);
});

test('bridge: a connection problem never loses the change or reloads', async () => {
  let p = null;
  p = await page({ patch: (body, n) => { if (n === 1) throw new Error('offline'); return ok(2); } });
  p.doc.a = 2; p.engine.save();
  await settle();
  assert.deepEqual([p.saves.length, p.reloads], [1, 0]);
  p.timer();
  await settle();
  assert.deepEqual(p.saves[1], [{ o: 's', p: ['a'], v: 2 }]);
  assert.equal(p.reloads, 0);
});

test('bridge: records the server adds are applied without a reload and never sent back', async () => {
  const p = await page({ patch: (body, n) => ok(n + 1, n === 1 ? { added: [{ o: 's', p: ['log'], v: ['who and when'] }] } : {}) });
  p.doc.a = 2; p.engine.save();
  await settle();
  assert.deepEqual([p.doc.log, p.added.length, p.reloads], [['who and when'], 1, 0]);
  p.doc.a = 3; p.engine.save();
  await settle();
  assert.deepEqual(p.saves[1], [{ o: 's', p: ['a'], v: 3 }]);
});