'use strict';
/**
 * Which accounts may be used from one device only. A "device" is one browser on one phone or computer:
 * it keeps a long random key in a cookie that pages cannot read.
 */

/** Only a Dining Halls gate guard: the gate phone stays signed in between meals. */
function isGateGuardOnly(user) {
  if (!user || user.isAdmin) return false;
  const roles = Object.entries(user.apps || {}).filter(([, role]) => role);
  return roles.length === 1 && roles[0][0] === 'dining' && roles[0][1] === 'operator';
}

/** Portal admins and the security at the gates are not limited, unless an admin chooses otherwise. */
function openByDefault(user) { return !!user.isAdmin || isGateGuardOnly(user); }

/** May this person sign in from any device? */
function mayUseAnyDevice(user) {
  return typeof user.anyDevice === 'boolean' ? user.anyDevice : openByDefault(user);
}

const BROWSERS = [[/Edg(e|A|iOS)?\//, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'], [/Chrome\/|CriOS\//, 'Chrome'], [/Safari\//, 'Safari']];
const SYSTEMS = [[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'],
  [/CrOS/, 'ChromeOS'], [/Macintosh|Mac OS X/, 'Mac'], [/Linux/, 'Linux']];

/** 'Chrome on Windows' - only to recognise a device in the list, never to decide. */
function deviceName(userAgent) {
  const ua = String(userAgent || '');
  const of = list => (list.find(([pattern]) => pattern.test(ua)) || [])[1];
  const browser = of(BROWSERS), system = of(SYSTEMS);
  return browser && system ? `${browser} on ${system}` : browser || system || 'Unknown device';
}

module.exports = { isGateGuardOnly, openByDefault, mayUseAnyDevice, deviceName };
