'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Dining = require('../../src/domain/dining');
const apps = require('../../src/domain/apps');

const dining = apps.get('dining');

test('dining: days and meals are in camp time (UAE, UTC+4)', () => {
  assert.deepEqual(Dining.localParts(new Date('2026-11-27T19:59:00Z')), { day: '2026-11-27', hour: 23, minute: 59 });
  assert.deepEqual(Dining.localParts(new Date('2026-11-27T20:00:00Z')), { day: '2026-11-28', hour: 0, minute: 0 });
  const s = Dining.settingsOf({});
  assert.equal(Dining.mealOf(10, s), 'Breakfast');
  assert.equal(Dining.mealOf(11, s), 'Lunch');
  assert.equal(Dining.mealOf(16, s), 'Lunch');
  assert.equal(Dining.mealOf(17, s), 'Dinner');
  assert.equal(Dining.slotOf('Lunch', s), 'Lunch');
  assert.equal(Dining.slotOf('Lunch', Dining.settingsOf({ settings: { entryRule: 'day' } })), 'Day');
});

test('dining: settings are checked; anything invalid falls back to the defaults', () => {
  const pick = s => ({ entryRule: s.entryRule, lunchFrom: s.lunchFrom, dinnerFrom: s.dinnerFrom, allowUnregistered: s.allowUnregistered });
  assert.deepEqual(pick(Dining.settingsOf({ settings: { entryRule: 'x', lunchFrom: 18, dinnerFrom: 12, allowUnregistered: 'no' } })),
    { entryRule: 'meal', lunchFrom: 11, dinnerFrom: 17, allowUnregistered: true });
  assert.deepEqual(pick(Dining.settingsOf({ settings: { entryRule: 'day', lunchFrom: 12, dinnerFrom: 18, allowUnregistered: false } })),
    { entryRule: 'day', lunchFrom: 12, dinnerFrom: 18, allowUnregistered: false });
  const d = Dining.settingsOf({});
  assert.deepEqual(d.halls.map(h => h.id), ['Senior', 'Junior', 'Worker1', 'Worker2', 'Worker3', 'Worker4', 'Worker5']);
  assert.deepEqual(d.meals.map(m => [m.id, m.from, m.to]), [['Breakfast', '05:00', '11:00'], ['Lunch', '11:00', '17:00'], ['Dinner', '17:00', '23:59']]);
  assert.equal(d.closedBetween, false);
  assert.deepEqual(d.card, { title: '', size: 'medium', prefix: 'MH' });
});

test('dining settings: meals with minutes, names that can change, and an extra meal', () => {
  const meals = [
    { id: 'Dinner', name: 'Asha', from: '18:30', to: '21:00' },
    { id: 'Breakfast', name: 'Breakfast', from: '05:30', to: '09:30' },
    { id: 'Suhoor', name: 'Suhoor', from: '03:00', to: '04:30' },
    { id: 'Lunch', name: 'Ghada', from: '12:00', to: '15:00' },
  ];
  const s = Dining.settingsOf({ settings: { meals, closedBetween: true } });
  assert.deepEqual(s.meals.map(m => m.id), ['Suhoor', 'Breakfast', 'Lunch', 'Dinner'], 'in time order');
  const at = (h, m) => Dining.mealAt(h * 60 + m, s);
  assert.equal(at(1, 0), 'Suhoor', 'before the first meal: the first meal');
  assert.equal(at(5, 29), 'Suhoor');
  assert.equal(at(5, 30), 'Breakfast');
  assert.equal(at(14, 0), 'Lunch');
  assert.equal(at(23, 0), 'Dinner');
  assert.equal(Dining.mealName('Lunch', s), 'Ghada', 'the id stays; the name is the Admin\'s');
  assert.equal(Dining.slotOf(Dining.mealAt(13 * 60, s), s), 'Lunch', 'renaming never changes the one-entry key');
  assert.equal(Dining.serving(9 * 60 + 30, s), true, 'the end minute is included');
  assert.equal(Dining.serving(10 * 60, s), false);
  assert.equal(Dining.nextMeal(10 * 60, s).name, 'Ghada');
  assert.equal(Dining.nextMeal(22 * 60, s), null);
  assert.equal(s.closedBetween, true);
  // unusable meal lists fall back to the meals from the lunch / dinner hours
  for (const bad of [
    [{ id: 'A', name: 'A', from: '10:00', to: '09:00' }],
    [{ id: 'A', name: 'A', from: '08:00', to: '12:00' }, { id: 'B', name: 'B', from: '11:00', to: '13:00' }],
    [{ id: 'Day', name: 'Day', from: '08:00', to: '09:00' }],
    [{ id: 'A', name: '', from: '08:00', to: '09:00' }],
    Array.from({ length: 7 }, (x, i) => ({ id: 'M' + i, name: 'M' + i, from: `0${i}:00`, to: `0${i}:30` })),
  ]) assert.deepEqual(Dining.settingsOf({ settings: { meals: bad } }).meals.map(m => m.id), ['Breakfast', 'Lunch', 'Dinner']);
});

test('dining settings: halls are renamed, added or switched off; their ids never change', () => {
  const halls = [
    { id: 'Senior', label: 'Officers Mess', short: 'OFF', sub: '', color: '#123456' },
    { id: 'Junior', label: 'Junior Mess', short: 'Jr', sub: '', color: 'red', off: true },
    { id: 'Hall8', label: 'New Hall', short: '', sub: 'Tent' },
    { id: 'bad id!', label: 'X' },
  ];
  const s = Dining.settingsOf({ settings: { halls } });
  assert.deepEqual(s.halls.map(h => h.id), ['Senior', 'Junior', 'Hall8']);
  assert.equal(s.halls[1].color, '#6b7280', 'a bad colour is replaced');
  assert.equal(s.halls[2].short, 'New Hall');
  assert.equal(Dining.hallLabel('Senior', s), 'Officers Mess');
  assert.equal(Dining.isOpenHall('Senior', s), true);
  assert.equal(Dining.isOpenHall('Junior', s), false, 'switched off: not at the gates');
  assert.equal(Dining.isKnownHall('Junior', s), true, 'but its records can still be shown');
  assert.equal(Dining.isKnownHall('Worker3', s), true, 'built-in halls stay known for old records');
  assert.equal(Dining.hallLabel('Worker3', s), 'Worker 3');
  assert.equal(Dining.isKnownHall('Nope', s), false);
  // every hall off = unusable: the built-in halls
  assert.equal(Dining.settingsOf({ settings: { halls: [{ id: 'Senior', label: 'S', off: true }] } }).halls.length, 7);
});

test('dining settings: card prefix for new cards; the MH cards always stay', () => {
  assert.deepEqual(Dining.settingsOf({ settings: { card: { prefix: 'gv', size: 'large', title: ' Camp ' } } }).card, { prefix: 'GV', size: 'large', title: 'Camp' });
  assert.equal(Dining.settingsOf({ settings: { card: { prefix: 'G1', size: 'huge' } } }).card.prefix, 'MH');
  const codes = Dining.cardCodes({ nextBarcode: 1003, cardPools: { GV: 2, MH: 9, 'x!': 3 } });
  assert.equal(codes.length, 1004);
  assert.deepEqual(codes.slice(-3), ['MH01002', 'GV00001', 'GV00002']);
});

test('dining: barcodes are compared without spaces and case; junk is refused', () => {
  assert.equal(Dining.normBarcode(' mh00012 '), 'MH00012');
  assert.equal(Dining.normBarcode(''), '');
  assert.equal(Dining.normBarcode('<script>'), '');
  assert.equal(Dining.normBarcode('x'.repeat(65)), '');
  assert.equal(Dining.poolCode(7), 'MH00007');
  assert.equal(Dining.poolNumber('MH01234'), 1234);
  const doc = { people: [{ id: 'a', barcode: 'MH00001' }, { id: 'b', barcode: 'mh00002' }] };
  assert.equal(Dining.findPerson(doc, 'MH00002').id, 'b');
  assert.equal(Dining.findPerson(doc, 'MH00009'), null);
});

test('dining: an NFC tag finds the person it is linked to, whatever separators the phone uses', () => {
  assert.equal(Dining.normNfc('04:a2:3b:91'), '04A23B91');
  assert.equal(Dining.normNfc('04-A2 3B'), '04A23B');
  assert.equal(Dining.normNfc('x!'), '');
  const doc = { people: [{ id: 'a', barcode: 'MH00001', nfc: '04A23B91' }, { id: 'b', barcode: 'MH00002' }] };
  assert.equal(Dining.findPerson(doc, '04:A2:3B:91').id, 'a');
  assert.equal(Dining.findPerson(doc, 'MH00001').id, 'a');
  assert.equal(Dining.findPerson(doc, '04A23B92'), null);
  const r = Dining.fromLegacyBackup({ people: [{ id: 1, name: 'A', category: 'Senior', barcode: 'MH00001', nfc: '04:a2' }], entryLog: [] });
  assert.equal(r.doc.people[0].nfc, '04A2', 'a backup of this app keeps the tags');
});

test('dining: an old app backup becomes the setup and scan records, nothing lost', () => {
  const t = Date.parse('2026-11-20T04:30:00Z'); // 08:30 in camp
  const r = Dining.fromLegacyBackup({
    version: 1,
    barcodePool: [{ barcode: 'MH00001', assigned: true, personId: 1 }, { barcode: 'MH01200', assigned: false, personId: null }],
    people: [
      { id: 1, name: 'Ali', company: 'ACME', room: 'B-1', category: 'Worker', barcode: 'MH00001', allowed: true },
      { id: 2, name: 'Duplicate card', category: 'Senior', barcode: 'MH00001', allowed: true },
      { id: 3, name: 'Blocked', category: 'Junior', barcode: 'MH00003', allowed: false },
    ],
    companies: ['ACME', 'ACME', 'Beta'],
    entryLog: [
      { id: t, barcode: 'MH00001', name: 'Ali', company: 'ACME', mess: 'Worker', status: 'allowed', note: 'Allowed', time: t, scannedBy: 'Security 1' },
      { id: t + 1, barcode: 'X9', name: 'Unknown', company: '', mess: 'Senior', status: 'denied', note: 'Manually denied', time: t + 1, scannedBy: 'Security 2' },
      { barcode: 'MH00001', status: 'weird', time: t },
    ],
  });
  assert.equal(r.doc.nextBarcode, 1201);
  assert.deepEqual(r.doc.people.map(p => [p.id, p.hall, p.allowed]), [['1', 'Worker1', true], ['3', 'Junior', false]]);
  assert.deepEqual(r.doc.companies, ['ACME', 'Beta']);
  assert.equal(r.scans.length, 2);
  assert.deepEqual([r.scans[0].day, r.scans[0].meal, r.scans[0].hall, r.scans[0].scannedByName], ['2026-11-20', 'Breakfast', 'Worker1', 'Security 1']);
  assert.equal(r.scans[0].legacyKey, `MH00001_${t}_Worker_allowed`, 'same duplicate check as the old app');
  assert.equal(r.scans[1].name, '', '"Unknown" is not a name');
  assert.equal(Dining.fromLegacyBackup({ hello: 1 }), null);
});

test('dining: only Admins change the setup; guards and viewers cannot', () => {
  const op = { o: 's', p: ['people', { id: 'a' }, 'allowed'], v: true };
  assert.equal(dining.checkPermission('admin', op), null);
  assert.match(dining.checkPermission('operator', op), /Only an Admin/);
  assert.match(dining.checkPermission('viewer', op), /only view/);
  assert.equal(dining.isRootKey('people'), true);
  assert.equal(dining.isRootKey('scans'), false, 'scans are never part of the document');
  assert.throws(() => dining.importDocument({ foo: 1 }), /not a Dining Halls/);
  assert.equal(dining.importDocument({ people: [], entryLog: [] }).nextBarcode, 1001);
});
