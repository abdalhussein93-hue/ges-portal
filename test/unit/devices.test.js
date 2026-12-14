'use strict';
/** One device per account: who is limited, and the name of a device. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mayUseAnyDevice, deviceName } = require('../../src/domain/devices');

test('portal admins and gate guards may use any device, everyone else one', () => {
  assert.equal(mayUseAnyDevice({ isAdmin: true, apps: {} }), true);
  assert.equal(mayUseAnyDevice({ apps: { dining: 'operator' } }), true);
  assert.equal(mayUseAnyDevice({ apps: { dining: 'operator', camp: 'viewer' } }), false, 'a guard who also sees another system');
  assert.equal(mayUseAnyDevice({ apps: { dining: 'admin' } }), false);
  assert.equal(mayUseAnyDevice({ apps: {} }), false);
});

test('what an admin chose wins', () => {
  assert.equal(mayUseAnyDevice({ isAdmin: true, apps: {}, anyDevice: false }), false);
  assert.equal(mayUseAnyDevice({ apps: { camp: 'viewer' }, anyDevice: true }), true);
  assert.equal(mayUseAnyDevice({ apps: { camp: 'viewer' }, anyDevice: null }), false);
});

test('the name of a device', () => {
  const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
  assert.equal(deviceName(win), 'Chrome on Windows');
  assert.equal(deviceName(win + ' Edg/140.0.0.0'), 'Edge on Windows');
  assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'), 'Safari on iPhone');
  assert.equal(deviceName('Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36'), 'Samsung Internet on Android');
  assert.equal(deviceName(undefined), 'Unknown device');
});
