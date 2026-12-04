/*
 * GES Manpower: more of the portal's own screens (after manpower.js; the app's code is unchanged).
 *
 *  - Pay: Viewers do not see salaries or the Timesheet (the server does not send them either).
 *  - Employee numbers: a warning before saving one that is missing or already used.
 *  - Checks page: visa expiry (expired, 30 and 60 days, Excel) and data to check. Admins and
 *    Operators may mark a warning "Not important" (gesCheckIgnore): hidden for everyone until
 *    the data it is about changes, and listed under Hidden with "Show again".
 *  - Vacation clash: each department may have a limit of people away at the same time
 *    (Settings > Departments, saved under gesVacLimits); booking over it asks first.
 *  - Leave every 1 or 2 years (staff.leaveEvery): the next due date is worked out from the
 *    joining date, and again from each return.
 *  - Change many people at once: Select in the Staff List.
 *  - This Week page: away, coming back, late, leaving, joining, visas, too many away.
 */
/* global staff, filtered, viewMode, DEPTS, ALLOCS, STATUS_LIST, DEPT_COL, profId, currentPage, esc, today, tsFmt, toast,
   getById, isInMain, inMovement, vacState, onLeaveToday, addHist, saveData, apply, updateStats, fillDropdowns, setView,
   open2, close2, addDays, daysBetween, tsEmpKey, tsNorm, tsAfterChange, glList, getEl, XW, xwSave, rpHeader, rpTableHead,
   rpSign, rpD, RP */
(function () {
  'use strict';
  var App = window.GESApp;
  var LIMITS_KEY = 'gesVacLimits';
  var VISA_SOON = 30, VISA_LATER = 60, WEEK = 7, CLASH_AHEAD = 14, OPEN_LEAVE_DAYS = 30, MAX_CHECK_DAYS = 400;

  function $(id) { return document.getElementById(id); }
  function people(n) { return n + (n === 1 ? ' person' : ' people'); }
  var roleKnown = false; // until the data arrives nobody is treated as a Viewer
  function canEdit() { return roleKnown && App.canEdit(); }
  function hidesPay() { return roleKnown && !App.seesPay(); }
  function day(d) { return d ? tsFmt(d) : ''; }
  function byName(a, b) { return String(a.name || '').localeCompare(String(b.name || '')); }
  function current() { return staff.filter(isInMain); }
  function who(s) { return [s.empNo, s.dept, s.position].filter(Boolean).join(' · '); }
  function isDate(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || ''); }

  /** The same date n years later (29 February becomes the 28th). */
  function addYears(iso, n) {
    var y = Number(iso.slice(0, 4)) + n, m = iso.slice(5, 7), d = iso.slice(8, 10);
    var leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    if (m === '02' && d === '29' && !leap) d = '28';
    return y + '-' + m + '-' + d;
  }

  // ================================================================== a small window of our own
  var box = document.createElement('div');
  box.className = 'modal-overlay';
  box.id = 'mpxModal';
  box.innerHTML = '<div class="modal modal-sm"><div class="modal-head" style="background:#1a3c5e"><h3 id="mpxTitle"></h3>' +
    '<button class="modal-close-btn" type="button" data-mpx-close>✕</button></div><div class="modal-body" id="mpxBody"></div>' +
    '<div class="modal-foot"><button class="btn btn-white" type="button" data-mpx-close>Cancel</button><button class="btn btn-green" type="button" id="mpxOk">Save</button></div></div>';
  document.body.appendChild(box);
  box.addEventListener('click', function (e) { if (e.target.closest('[data-mpx-close]')) close2('mpxModal'); });
  function dialog(title, html, okText, ok) {
    $('mpxTitle').textContent = title;
    $('mpxBody').innerHTML = html;
    var b = $('mpxOk');
    b.textContent = okText;
    b.onclick = ok;
    open2('mpxModal');
  }

  // ================================================================== 1. pay: Admins and Operators only
  function hidePay() {
    if (!hidesPay()) return;
    window.tsSalaryCell = function () { return ''; };
    window.tsSalaryProfile = function () { return ''; };
    var tab = $('tab-timesheet');
    if (tab) tab.hidden = true;
    if (currentPage === 'timesheet') window.showPage('main');
  }
  /** The table's SALARY column, for people who do not see pay. */
  function dropPayColumn(table) {
    var heads = [].slice.call(table.querySelectorAll('thead th'));
    var at = heads.findIndex(function (th) { return th.textContent.trim() === 'SALARY'; });
    if (at < 0) return;
    heads[at].remove();
    // rows have no salary cell (tsSalaryCell gives nothing), so nothing else moves
  }

  // ================================================================== 2. employee numbers and data to check
  function numberOf(v) { return tsEmpKey(v) || String(v || '').trim().toUpperCase(); }
  /** Others on the list with this employee number. */
  function sameNumber(empNo, id) {
    var k = numberOf(empNo);
    return k ? current().filter(function (x) { return String(x.id) !== String(id) && numberOf(x.empNo) === k; }) : [];
  }

  // ---- warnings marked "Not important" (saved for everyone under gesCheckIgnore: {key: {by, at, title, name}})
  // A key holds the data the warning is about, so the warning comes back when that data changes.
  var IGNORE_KEY = 'gesCheckIgnore';
  function ignored() {
    var v = null;
    try { v = JSON.parse(localStorage.getItem(IGNORE_KEY) || 'null'); } catch (e) { v = null; }
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  }
  function isIgnored(key) { return Object.prototype.hasOwnProperty.call(ignored(), key); }
  function warnKey(kind, s, data) { return kind + '|' + s.id + '|' + String(data === undefined ? '' : data); }
  /** Saves the list, keeping only warnings that still exist (the rest would never show again). */
  function saveIgnored(map) {
    var live = {};
    rawProblems().forEach(function (g) { g.rows.forEach(function (r) { live[r.key] = 1; }); });
    rawVisas().forEach(function (x) { live[x.key] = 1; });
    var clean = {};
    Object.keys(map).forEach(function (k) { if (live[k]) clean[k] = map[k]; });
    localStorage.setItem(IGNORE_KEY, JSON.stringify(clean));
  }

  /** Everything that looks wrong, in groups: [{id, title, why, rows: [{s, text, key}]}] */
  function rawProblems() {
    var list = current(), groups = [];
    function group(id, title, why, rows) { if (rows.length) groups.push({ id: id, title: title, why: why, rows: rows }); }

    var byNo = {};
    list.forEach(function (s) { var k = numberOf(s.empNo); if (k) (byNo[k] = byNo[k] || []).push(s); });
    group('dup', 'Same employee number', 'The Duty Board and the timesheet find people by their number, so each number must belong to one person.',
      Object.keys(byNo).filter(function (k) { return byNo[k].length > 1; }).reduce(function (rows, k) {
        return rows.concat(byNo[k].map(function (s) {
          var others = byNo[k].filter(function (x) { return x !== s; });
          return { s: s, text: 'No. ' + s.empNo + ' — also ' + others.map(function (x) { return x.name; }).join(', '), key: warnKey('dup', s, k + '/' + others.map(function (x) { return x.id; }).sort().join(',')) };
        }));
      }, []));
    group('noNo', 'No employee number', 'Without it, the Duty Board and the timesheet cannot find the person.',
      list.filter(function (s) { return !String(s.empNo || '').trim(); }).map(function (s) { return { s: s, text: '', key: warnKey('noNo', s) }; }));

    var byNm = {};
    list.forEach(function (s) { var k = tsNorm(s.name); if (k) (byNm[k] = byNm[k] || []).push(s); });
    group('dupName', 'Same name twice', 'Maybe the same person entered twice. If they are two people, nothing needs to change.',
      Object.keys(byNm).filter(function (k) { return byNm[k].length > 1; }).reduce(function (rows, k) {
        return rows.concat(byNm[k].map(function (s) {
          return { s: s, text: 'No. ' + (s.empNo || '—'), key: warnKey('dupName', s, k + '/' + byNm[k].map(function (x) { return x.id; }).sort().join(',')) };
        }));
      }, []));

    group('noJoin', 'No joining date', 'The timesheet and the vacation due date need it.',
      list.filter(function (s) { return !isDate(s.joiningDate); }).map(function (s) { return { s: s, text: '', key: warnKey('noJoin', s) }; }));
    group('noDept', 'Department not in the list', 'The department is empty or was removed in Settings.',
      list.filter(function (s) { return !s.dept || DEPTS.indexOf(s.dept) < 0; }).map(function (s) { return { s: s, text: s.dept ? '"' + s.dept + '"' : 'empty', key: warnKey('noDept', s, s.dept) }; }));
    group('noPos', 'No position', '', list.filter(function (s) { return !String(s.position || '').trim(); }).map(function (s) { return { s: s, text: '', key: warnKey('noPos', s) }; }));
    group('dates', 'Dates in the wrong order', 'One of these dates was probably typed wrong.',
      list.reduce(function (rows, s) {
        if (isDate(s.vacationStart) && isDate(s.vacationEnd) && s.vacationEnd < s.vacationStart) rows.push({ s: s, text: 'Leave ends ' + day(s.vacationEnd) + ', before it starts ' + day(s.vacationStart), key: warnKey('leaveDates', s, s.vacationStart + '/' + s.vacationEnd) });
        if (isDate(s.joiningDate) && isDate(s.lastWorkDay) && s.lastWorkDay < s.joiningDate) rows.push({ s: s, text: 'Last working day ' + day(s.lastWorkDay) + ', before joining ' + day(s.joiningDate), key: warnKey('lastDay', s, s.joiningDate + '/' + s.lastWorkDay) });
        if (isDate(s.joiningDate) && s.joiningDate > addDays(today(), 366)) rows.push({ s: s, text: 'Joins on ' + day(s.joiningDate) + ', more than a year from now', key: warnKey('farJoin', s, s.joiningDate) });
        return rows;
      }, []));
    return groups;
  }
  /** The warnings still to look at (not marked "Not important"). */
  function problems() {
    return rawProblems().map(function (g) {
      return Object.assign({}, g, { rows: g.rows.filter(function (r) { return !isIgnored(r.key); }) });
    }).filter(function (g) { return g.rows.length; });
  }
  function problemCount() { return problems().reduce(function (n, g) { return n + g.rows.length; }, 0); }

  // ================================================================== 3. visa expiry
  /** Every visa expired or within VISA_LATER days: [{s, d, key}] */
  function rawVisas() {
    var t = today();
    return current().filter(function (s) { return isDate(s.visaExpiry); }).map(function (s) {
      return { s: s, d: daysBetween(t, s.visaExpiry), key: warnKey('visa', s, s.visaExpiry) };
    }).filter(function (x) { return x.d <= VISA_LATER; });
  }
  /** all: also the ones marked "Not important" (the Excel list is the full report). */
  function visaGroups(all) {
    var g = { expired: [], soon: [], later: [], none: current().filter(function (s) { return !isDate(s.visaExpiry); }).length };
    rawVisas().forEach(function (x) {
      if (!all && isIgnored(x.key)) return;
      g[x.d < 0 ? 'expired' : x.d <= VISA_SOON ? 'soon' : 'later'].push(x);
    });
    ['expired', 'soon', 'later'].forEach(function (k) { g[k].sort(function (a, b) { return a.d - b.d; }); });
    return g;
  }
  function visaText(d) { return d < 0 ? 'expired ' + (-d) + (d === -1 ? ' day' : ' days') + ' ago' : d === 0 ? 'expires today' : 'in ' + d + (d === 1 ? ' day' : ' days'); }

  function exportVisas() {
    var g = visaGroups(true), rows = [].concat(
      g.expired.map(function (x) { return [x, 'Expired', 'F5B7B1', '922B21']; }),
      g.soon.map(function (x) { return [x, 'Within ' + VISA_SOON + ' days', 'FDEBD0', '935116']; }),
      g.later.map(function (x) { return [x, 'Within ' + VISA_LATER + ' days', 'FEF9E7', '7D6608']; }));
    if (!rows.length) { toast('No visa expires within ' + VISA_LATER + ' days.', 'info'); return; }
    var camp = localStorage.getItem('gesCampName') || 'GES Manpower', B = XW.book('Visa Expiry');
    var S = B.sheet('Visa expiry', { tab: '922B21', grid: false, portrait: false, onePage: true, footer: camp + ' — Visa expiry' });
    var W = [5, 9, 30, 14, 22, 18, 13, 20, 18];
    W.forEach(function (w, i) { S.width(i + 1, w); });
    rpHeader(S, 'VISA EXPIRY', 'visas expired or expiring within ' + VISA_LATER + ' days', W.length);
    rpTableHead(S, 6, 1, ['#', 'EMP#', 'NAME', 'NATIONALITY', 'POSITION', 'DEPARTMENT', 'VISA EXPIRY', 'DAYS', 'STATE']);
    rows.forEach(function (row, i) {
      var x = row[0], s = x.s, r = 7 + i, z = i % 2 ? 'F7F9FB' : 'FFFFFF', b = { border: true, borderColor: RP.line, fill: z };
      S.set(r, 1, i + 1, { h: 'center', border: true, borderColor: RP.line, fill: z, color: RP.grey });
      S.set(r, 2, /^\d+$/.test(s.empNo || '') ? Number(s.empNo) : (s.empNo || ''), { b: true, h: 'center', border: true, borderColor: RP.line, fill: z, color: RP.navy });
      S.set(r, 3, s.name, { b: true, border: true, borderColor: RP.line, fill: z });
      S.set(r, 4, s.nationality || '', b); S.set(r, 5, s.position || '', b); S.set(r, 6, s.dept || '', b);
      S.set(r, 7, rpD(s.visaExpiry), { fmt: 'date', h: 'center', border: true, borderColor: RP.line, fill: z, b: true });
      S.set(r, 8, visaText(x.d), { h: 'center', border: true, borderColor: RP.line, fill: z, color: row[3] });
      S.set(r, 9, row[1], { b: true, h: 'center', border: true, borderColor: RP.line, fill: row[2], color: row[3] });
    });
    S.opt.filter = 'A6:I' + (6 + rows.length);
    rpSign(S, 9 + rows.length, W.length);
    xwSave(B, camp.replace(/[^a-zA-Z0-9]+/g, '_') + '_Visa_Expiry_' + today() + '.xlsx').then(function () { toast('Visa expiry list downloaded (Excel).', 'success'); });
  }

  // ================================================================== 4. vacation clash per department
  function limits() {
    var v = null;
    try { v = JSON.parse(localStorage.getItem(LIMITS_KEY) || 'null'); } catch (e) { v = null; }
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  }
  function limitOf(dept) { var n = Number(limits()[dept]); return Number.isInteger(n) && n > 0 ? n : 0; }
  function saveLimits(map) {
    var clean = {};
    Object.keys(map).forEach(function (d) { var n = Number(map[d]); if (DEPTS.indexOf(d) >= 0 && Number.isInteger(n) && n > 0) clean[d] = n; });
    localStorage.setItem(LIMITS_KEY, JSON.stringify(clean));
  }
  /** Is this person booked away on that day (planned, waiting, on leave)? Someone late back is away until today. */
  function awayOn(s, d) {
    if (!s.onVacation || !isDate(s.vacationStart) || s.vacationStart > d) return false;
    if (!isDate(s.vacationEnd) || s.vacationEnd >= d) return true;
    return vacState(s) === 'overdue' && d <= today();
  }
  function awayIn(dept, d, exceptId) {
    return current().filter(function (x) { return x.dept === dept && String(x.id) !== String(exceptId) && awayOn(x, d); });
  }
  /**
   * Days on which more of the department would be away than its limit.
   * @returns {null|{limit, first, last, days, most, names}}
   */
  function clash(dept, from, to, exceptId) {
    var limit = limitOf(dept);
    if (!limit || !isDate(from)) return null;
    var end = isDate(to) && to >= from ? to : addDays(from, OPEN_LEAVE_DAYS - 1);
    var out = null, names = {};
    for (var d = from, i = 0; d <= end && i < MAX_CHECK_DAYS; d = addDays(d, 1), i++) {
      var others = awayIn(dept, d, exceptId);
      if (others.length + (exceptId === undefined ? 0 : 1) <= limit) continue;
      out = out || { limit: limit, first: d, days: 0, most: 0 };
      out.last = d; out.days++;
      out.most = Math.max(out.most, others.length + (exceptId === undefined ? 0 : 1));
      others.forEach(function (x) { names[x.name] = 1; });
    }
    if (out) out.names = Object.keys(names).sort();
    return out;
  }
  function clashText(dept, c) {
    return 'Up to ' + c.most + ' people of ' + dept + ' would be away (limit ' + c.limit + '), on ' + c.days + (c.days === 1 ? ' day' : ' days') +
      ' between ' + day(c.first) + ' and ' + day(c.last) + '. Also away: ' + c.names.join(', ') + '.';
  }

  /** The booking window: a warning that follows the dates, and a question before saving over the limit. */
  function bookingPerson() { return $('aVStart') && $('actModal').classList.contains('open') ? getById(profId) : null; }
  function showBookingClash() {
    var s = bookingPerson(), note = $('mpxClash');
    if (!s || !note) return null;
    var c = clash(s.dept, $('aVStart').value, $('aVEnd').value, s.id);
    note.hidden = !c;
    note.textContent = c ? '⚠️ ' + clashText(s.dept, c) : '';
    return c;
  }
  function watchBooking() {
    if (!$('aVStart') || $('mpxClash')) return;
    var note = document.createElement('div');
    note.id = 'mpxClash';
    note.className = 'mpx-warn';
    note.hidden = true;
    $('actFields').appendChild(note);
    ['aVStart', 'aVEnd'].forEach(function (id) { $(id).addEventListener('input', showBookingClash); $(id).addEventListener('change', showBookingClash); });
    showBookingClash();
  }
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || !(e.target.closest && e.target.closest('#actBtn'))) return;
    var s = bookingPerson();
    var c = s && showBookingClash();
    if (c && !confirm(clashText(s.dept, c) + '\n\nBook this vacation anyway?')) { e.preventDefault(); e.stopPropagation(); }
  }, true);

  /** Settings > Departments: "Most away at once" on each department. */
  var lastDepts = null;
  function decorateDepts() {
    var map = limits(), changed = false;
    // a department renamed: one name went away and one came, so the limit moves with it
    if (lastDepts) {
      var gone = lastDepts.filter(function (d) { return DEPTS.indexOf(d) < 0; });
      var came = DEPTS.filter(function (d) { return lastDepts.indexOf(d) < 0; });
      if (gone.length === 1 && came.length === 1 && map[gone[0]] && canEdit()) { map[came[0]] = map[gone[0]]; delete map[gone[0]]; changed = true; }
    }
    lastDepts = DEPTS.slice();
    if (changed) saveLimits(map);
    [].forEach.call(document.querySelectorAll('#deptChips .mp-row'), function (row) {
      if (row.querySelector('.mpx-lim')) return;
      var d = row.dataset.value, lab = document.createElement('label');
      lab.className = 'mpx-lim';
      lab.title = 'The Vacation booking warns when more people of this department would be away at the same time. Empty = not checked.';
      lab.innerHTML = '<span>Most away</span><input type="number" min="1" max="99" step="1" inputmode="numeric" placeholder="—" aria-label="Most people of ' + esc(d) + ' away at the same time"' +
        ' value="' + (limitOf(d) || '') + '"' + (canEdit() ? '' : ' disabled') + '>';
      var input = lab.querySelector('input');
      input.addEventListener('change', function () {
        var v = input.value.trim(), n = Number(v);
        if (v && (!Number.isInteger(n) || n < 1 || n > 99)) { toast('Enter 1 to 99, or leave it empty.', 'error'); input.value = limitOf(d) || ''; return; }
        var m = limits();
        if (v) m[d] = n; else delete m[d];
        saveLimits(m);
        toast(v ? d + ': warn when more than ' + n + ' are away at once.' : d + ': not checked.', 'success');
      });
      row.insertBefore(lab, row.querySelector('[data-do="rename"]'));
    });
  }

  // ================================================================== 5. leave every 1 or 2 years
  function every(s) { var n = Number(s && s.leaveEvery); return n === 1 || n === 2 ? n : 0; }
  function everyText(n) { return n === 1 ? 'every year' : n === 2 ? 'every 2 years' : ''; }
  /** The day the person last came back to work (the return step saves it; older ones are in the history). */
  function lastReturn(s) {
    if (isDate(s.lastReturnDate)) return s.lastReturnDate;
    var h = (s.history || []).filter(function (x) { return x && x.type === 'Returned' && !/cancel/i.test(x.detail || '') && isDate(x.date); });
    return h.length ? h[h.length - 1].date : '';
  }
  /**
   * The next due date from the rule, plus 1 or 2 years from the latest of: the last return, the day
   * back from a leave that is booked or running now; or else from the joining date.
   */
  function ruleDue(s) {
    var n = every(s), back = [lastReturn(s)];
    if (s.onVacation && isDate(s.vacationEnd)) back.push(addDays(s.vacationEnd, 1));
    var base = back.filter(isDate).sort().pop() || (isDate(s.joiningDate) ? s.joiningDate : '');
    return n && base ? addYears(base, n) : '';
  }
  function setRuleDue(s, why) {
    var due = ruleDue(s);
    if (!due || due === s.vacationDue) return false;
    addHist(s, 'Note', 'Vacation-due date set to ' + due + ' (' + why + '; was ' + (s.vacationDue || '(none)') + ').', today());
    s.vacationDue = due;
    return true;
  }
  function setEvery(s, n, note) {
    if (every(s) === n) return false;
    var before = everyText(every(s)) || 'not set';
    if (n) s.leaveEvery = n; else delete s.leaveEvery;
    addHist(s, 'Updated', 'Leave ' + (everyText(n) || 'rule removed') + ' (was ' + before + ')' + (note ? '\n' + note : ''), today());
    return true;
  }

  // the staff window: a "Leave every" box next to Vacation Due
  (function addLeaveBox() {
    var due = $('eVacDue'), fg = due && due.closest('.fg');
    if (!fg) return;
    var el = document.createElement('div');
    el.className = 'fg';
    el.innerHTML = '<label>Leave every</label><select id="eLeaveEvery"><option value="">Not set</option><option value="1">Every year</option><option value="2">Every 2 years</option></select>' +
      '<small class="mpx-hint">Sets the next Vacation Due from the joining date, and again after each return.</small>';
    fg.after(el);
  })();
  var formDue = '';
  var appAdd = window.openAdd, appEdit = window.openEdit;
  window.openAdd = function () { appAdd.apply(this, arguments); if ($('eLeaveEvery')) $('eLeaveEvery').value = ''; formDue = ''; };
  window.openEdit = function (id) {
    appEdit.apply(this, arguments);
    var s = getById(id);
    if ($('eLeaveEvery')) $('eLeaveEvery').value = s ? String(every(s) || '') : '';
    formDue = s ? s.vacationDue || '' : '';
  };

  var appSave = window.saveStaff;
  window.saveStaff = function () {
    var id = getEl('eId'), empNo = getEl('eEmp').trim(), name = getEl('eName').trim();
    if (name && getEl('eDept')) {
      if (!empNo && !confirm('There is no employee number.\n\nThe Duty Board and the timesheet find people by it. Save without it?')) { $('eEmp').focus(); return; }
      var same = sameNumber(empNo, id);
      if (same.length && !confirm('Employee number ' + empNo + ' already belongs to:\n' + same.map(function (x) { return '• ' + x.name + (x.dept ? ' (' + x.dept + ')' : ''); }).join('\n') +
        '\n\nEach number should belong to one person. Save anyway?')) { $('eEmp').focus(); return; }
    }
    var count = staff.length, n = Number(($('eLeaveEvery') || {}).value) || 0, dueTyped = getEl('eVacDue');
    appSave.apply(this, arguments);
    if ($('staffModal').classList.contains('open')) return; // not saved: the app said why
    var s = id ? getById(Number(id)) : (staff.length > count ? staff[staff.length - 1] : null);
    if (!s) return;
    var ruleChanged = setEvery(s, n);
    // the rule decides the date, unless a date was typed in this window
    var dueChanged = (ruleChanged || !s.vacationDue) && dueTyped === formDue && setRuleDue(s, 'leave ' + everyText(n));
    if (ruleChanged || dueChanged) { saveData(); apply(); updateStats(); }
  };

  // after each return to work, the next due date
  var returning = null;
  var appReturn = window.returnVacation, appAsk = window.tsAskDate;
  window.returnVacation = function (id) {
    returning = id;
    try { return appReturn.apply(this, arguments); } finally { returning = null; }
  };
  window.tsAskDate = function (o) {
    var id = returning;
    if (id !== null && o && typeof o.ok === 'function') {
      var ok = o.ok;
      o = Object.assign({}, o, {
        ok: function (d) {
          ok.apply(this, arguments);
          var s = getById(id);
          if (s && every(s) && s.lastReturnDate === d && setRuleDue(s, 'leave ' + everyText(every(s)) + ', counted from the return on ' + d)) {
            saveData(); updateStats();
            toast('Next vacation due: ' + day(s.vacationDue) + '.', 'success');
          }
        }
      });
    }
    return appAsk.call(this, o);
  };

  // the profile shows the rule
  var appProfile = window.openProfile;
  window.openProfile = function (id) {
    appProfile.apply(this, arguments);
    var s = getById(id), grid = $('profDetails');
    if (!s || !grid || grid.querySelector('.mpx-every')) return;
    var el = document.createElement('div');
    el.className = 'pf-item mpx-every';
    el.innerHTML = '<div class="pf-label">Leave</div><div class="pf-value">' + (every(s) ? esc(everyText(every(s))) : '<span style="color:#aaa">not set</span>') + '</div>';
    grid.appendChild(el);
  };

  // ================================================================== 6. change many people at once
  var selecting = false, chosen = {};
  function chosenStaff() { return staff.filter(function (s) { return chosen[s.id]; }); }
  function pruneChosen() { Object.keys(chosen).forEach(function (id) { if (!staff.some(function (s) { return String(s.id) === id && isInMain(s); })) delete chosen[id]; }); }

  var bar = document.createElement('div');
  bar.id = 'mpxBulk';
  bar.hidden = true;
  bar.innerHTML = '<b id="mpxBulkN"></b><span class="mpx-bulk-btns">' +
    '<button type="button" class="btn btn-white btn-sm" data-bulk="dept">Department</button>' +
    '<button type="button" class="btn btn-white btn-sm" data-bulk="allocation">Allocation</button>' +
    '<button type="button" class="btn btn-white btn-sm" data-bulk="status">Status</button>' +
    '<button type="button" class="btn btn-white btn-sm" data-bulk="position">Position</button>' +
    '<button type="button" class="btn btn-white btn-sm" data-bulk="leaveEvery">Leave every</button>' +
    '<button type="button" class="btn btn-white btn-sm" data-bulk="export">Export Excel</button></span>' +
    '<span class="mpx-bulk-end"><button type="button" class="btn btn-white btn-sm" data-bulk="none">Clear</button>' +
    '<button type="button" class="btn btn-blue btn-sm" data-bulk="done">Done</button></span>';
  document.body.appendChild(bar);

  function showBar() {
    var n = chosenStaff().length;
    bar.hidden = !selecting || currentPage !== 'main';
    $('mpxBulkN').textContent = n ? people(n) + ' selected' : 'Tick the people to change';
    [].forEach.call(bar.querySelectorAll('.mpx-bulk-btns button'), function (b) { b.disabled = !n; });
    var sel = $('mpxSelBtn');
    if (sel) sel.classList.toggle('active', selecting);
  }
  function startSelecting(on) {
    selecting = on;
    if (!on) chosen = {};
    if (on && viewMode !== 'table') setView('table'); else window.render();
    showBar();
  }

  var FIELDS = {
    dept: { label: 'Department', list: function () { return DEPTS; } },
    allocation: { label: 'Allocation', list: function () { return ALLOCS; } },
    status: { label: 'Status', list: function () { return STATUS_LIST; } },
    position: { label: 'Position', list: function () { return glList('pos'); } },
    leaveEvery: { label: 'Leave every', list: function () { return ['1', '2', '']; }, text: function (v) { return everyText(Number(v)) || 'Not set'; } }
  };
  function bulkChange(field) {
    var list = chosenStaff(), f = FIELDS[field];
    if (!list.length) return;
    var options = f.list().map(function (v) { return '<option value="' + esc(v) + '">' + esc(f.text ? f.text(v) : v) + '</option>'; }).join('');
    dialog('Change ' + f.label.toLowerCase() + ' — ' + people(list.length),
      '<div class="fg"><label>New ' + esc(f.label.toLowerCase()) + '</label><select id="mpxVal"><option value="" disabled selected>Choose…</option>' + options + '</select></div>' +
      (field === 'leaveEvery' ? '<p class="mpx-hint">A Vacation Due date is worked out only for people who have none yet; after each return it is worked out again.</p>' : '') +
      '<div class="fg" style="margin-top:9px"><label>History note (optional)</label><textarea id="mpxNote" rows="2" placeholder="Why the change"></textarea></div>' +
      '<p class="mpx-hint">' + esc(list.map(function (s) { return s.name; }).join(', ')) + '</p>',
      'Change ' + list.length,
      function () {
        var sel = $('mpxVal');
        if (sel.selectedIndex < 1) { toast('Choose the new ' + f.label.toLowerCase() + '.', 'error'); return; }
        var v = sel.value, note = $('mpxNote').value.trim(), n = 0, t = today();
        list.forEach(function (s) {
          if (field === 'leaveEvery') {
            if (setEvery(s, Number(v) || 0, note + (note ? ' ' : '') + '(changed for ' + people(list.length) + ' at once)')) { n++; if (!s.vacationDue) setRuleDue(s, 'leave ' + everyText(Number(v))); }
            return;
          }
          var old = s[field] || '';
          if (old === v) return;
          s[field] = v;
          addHist(s, 'Updated', f.label + ': ' + (old || '—') + '→' + v + ' (changed for ' + people(list.length) + ' at once)' + (note ? '\n' + note : ''), t);
          n++;
        });
        close2('mpxModal');
        if (!n) { toast('Nothing to change: they all have it already.', 'info'); return; }
        saveData(); fillDropdowns(); apply(); updateStats();
        if (typeof tsAfterChange === 'function') tsAfterChange();
        toast(f.label + ' changed for ' + people(n) + '.', 'success');
      });
  }

  function exportChosen() {
    var list = chosenStaff().sort(byName);
    if (!list.length) return;
    var camp = localStorage.getItem('gesCampName') || 'GES Manpower', B = XW.book('Staff');
    var S = B.sheet('Staff', { tab: '1A3C5E', grid: false, portrait: false, onePage: false, footer: camp + ' — Staff' });
    var heads = ['#', 'EMP#', 'NAME', 'NATIONALITY', 'POSITION', 'DEPARTMENT', 'ALLOCATION', 'STATUS', 'ROOM', 'JOINED', 'VISA EXPIRY', 'PHONE', 'LEAVE'];
    [5, 9, 30, 14, 22, 18, 16, 12, 9, 12, 12, 16, 13].forEach(function (w, i) { S.width(i + 1, w); });
    rpHeader(S, 'STAFF LIST', people(list.length), heads.length);
    rpTableHead(S, 6, 1, heads);
    list.forEach(function (s, i) {
      var r = 7 + i, z = i % 2 ? 'F7F9FB' : 'FFFFFF', b = { border: true, borderColor: RP.line, fill: z }, dt = { fmt: 'date', h: 'center', border: true, borderColor: RP.line, fill: z };
      S.set(r, 1, i + 1, { h: 'center', border: true, borderColor: RP.line, fill: z, color: RP.grey });
      S.set(r, 2, /^\d+$/.test(s.empNo || '') ? Number(s.empNo) : (s.empNo || ''), { b: true, h: 'center', border: true, borderColor: RP.line, fill: z, color: RP.navy });
      S.set(r, 3, s.name, { b: true, border: true, borderColor: RP.line, fill: z });
      [s.nationality, s.position, s.dept, s.allocation, s.status, s.room].forEach(function (v, k) { S.set(r, 4 + k, v || '', b); });
      S.set(r, 10, isDate(s.joiningDate) ? rpD(s.joiningDate) : '', dt);
      S.set(r, 11, isDate(s.visaExpiry) ? rpD(s.visaExpiry) : '', dt);
      S.set(r, 12, s.phone || '', b);
      S.set(r, 13, everyText(every(s)), b);
    });
    S.opt.filter = 'A6:M' + (6 + list.length);
    xwSave(B, camp.replace(/[^a-zA-Z0-9]+/g, '_') + '_Staff_' + today() + '.xlsx').then(function () { toast('Staff list downloaded (Excel).', 'success'); });
  }

  bar.addEventListener('click', function (e) {
    var b = e.target.closest('[data-bulk]');
    if (!b) return;
    var what = b.dataset.bulk;
    if (what === 'done') startSelecting(false);
    else if (what === 'none') { chosen = {}; window.render(); showBar(); }
    else if (what === 'export') exportChosen();
    else bulkChange(what);
  });

  /** The Staff List table: no salary for Viewers; tick boxes while selecting. */
  var appTable = window.renderTable;
  window.renderTable = function () {
    appTable.apply(this, arguments);
    var table = document.querySelector('#mainOut table');
    if (!table) { showBar(); return; }
    if (hidesPay()) dropPayColumn(table);
    if (selecting) {
      pruneChosen();
      var rows = table.querySelectorAll('tbody tr'), all = filtered.length && filtered.every(function (s) { return chosen[s.id]; });
      [].forEach.call(rows, function (tr, i) {
        var s = filtered[i], td = tr.cells[0];
        if (!s || !td) return;
        td.innerHTML = '<input type="checkbox" class="mpx-tick" data-id="' + esc(s.id) + '" aria-label="Select ' + esc(s.name) + '"' + (chosen[s.id] ? ' checked' : '') + '>';
        tr.classList.toggle('mpx-chosen', !!chosen[s.id]);
      });
      var th = table.querySelector('thead th');
      if (th) {
        th.removeAttribute('onclick');
        th.innerHTML = '<input type="checkbox" class="mpx-tick-all" aria-label="Select everyone shown"' + (all ? ' checked' : '') + '>';
      }
    }
    showBar();
  };
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.classList.contains('mpx-tick')) {
      if (t.checked) chosen[t.dataset.id] = true; else delete chosen[t.dataset.id];
      t.closest('tr').classList.toggle('mpx-chosen', t.checked);
      showBar();
    } else if (t.classList.contains('mpx-tick-all')) {
      filtered.forEach(function (s) { if (t.checked) chosen[s.id] = true; else delete chosen[s.id]; });
      window.render();
    }
  });

  // ================================================================== new pages: This Week and Checks
  function addPage(id, label, before) {
    var tab = document.createElement('div');
    tab.className = 'nav-tab';
    tab.id = 'tab-' + id;
    tab.textContent = label;
    tab.setAttribute('onclick', "showPage('" + id + "')");
    $('tab-' + before).before(tab);
    var page = document.createElement('div');
    page.className = 'page-section';
    page.id = 'page-' + id;
    page.innerHTML = '<div class="content mpx-page" id="mpx-' + id + '"></div>';
    $('page-' + before).before(page);
  }
  addPage('week', '📅 This Week', 'timesheet');
  addPage('checks', '🔔 Checks', 'timesheet');

  /** One person; with a warning key, Admins and Operators may mark it "Not important". */
  function personRow(s, text, cls, key, title) {
    var row = '<button type="button" class="mpx-row' + (cls ? ' ' + cls : '') + '" data-person="' + esc(s.id) + '"><span><b>' + esc(s.name) + '</b><small>' + esc(who(s)) + '</small></span>' +
      '<em>' + esc(text || '') + '</em></button>';
    if (!key || !canEdit()) return row;
    return '<div class="mpx-line">' + row + '<button type="button" class="btn btn-white btn-sm mpx-hide" data-hide="' + esc(key) + '" data-title="' + esc(title || '') + '" data-name="' + esc(s.name) +
      '" title="Not important: hide this warning for everyone. It comes back if the data changes.">Not important</button></div>';
  }

  // ---- "Not important" and "Show again"
  function hideWarning(key, title, name) {
    if (!canEdit()) return;
    var me = App.user() || {}, map = ignored();
    map[key] = { by: me.name || me.username || '', at: new Date().toISOString(), title: title, name: name };
    saveIgnored(map);
    updateStats();
    toast('Hidden: ' + name + ' — ' + title + '. It is listed under "Hidden" at the bottom of Checks.', 'success');
  }
  function showWarning(key) {
    if (!canEdit()) return;
    var map = ignored();
    delete map[key];
    saveIgnored(map);
    updateStats();
    toast('The warning is shown again.', 'success');
  }
  document.addEventListener('click', function (e) {
    var h = e.target.closest && e.target.closest('[data-hide], [data-unhide]');
    if (!h) return;
    if (h.dataset.hide) hideWarning(h.dataset.hide, h.dataset.title, h.dataset.name);
    else showWarning(h.dataset.unhide);
  });
  /** The warnings marked "Not important" that still exist. */
  function hiddenWarnings() {
    var map = ignored(), out = [];
    rawProblems().forEach(function (g) { g.rows.forEach(function (r) { if (map[r.key]) out.push({ s: r.s, title: g.title, text: r.text, key: r.key, by: map[r.key] }); }); });
    rawVisas().forEach(function (x) { if (map[x.key]) out.push({ s: x.s, title: 'Visa', text: day(x.s.visaExpiry) + ' — ' + visaText(x.d), key: x.key, by: map[x.key] }); });
    return out.sort(function (a, b) { return byName(a.s, b.s); });
  }
  function card(title, count, why, body, tone, id) {
    return '<section class="mpx-card' + (tone ? ' mpx-' + tone : '') + '"' + (id ? ' id="' + id + '"' : '') + '><h3>' + title + (count === null ? '' : ' <span>' + count + '</span>') + '</h3>' +
      (why ? '<p class="mpx-why">' + why + '</p>' : '') + body + '</section>';
  }
  document.addEventListener('click', function (e) {
    var r = e.target.closest && e.target.closest('[data-person]');
    if (r) window.openProfile(Number(r.dataset.person));
  });

  // ---- This Week
  var weekDept = '';
  function renderWeek() {
    var out = $('mpx-week'), t = today(), end = addDays(t, WEEK - 1);
    var list = current().filter(function (s) { return !weekDept || s.dept === weekDept; }).sort(byName);
    var inWeek = function (d) { return isDate(d) && d >= t && d <= end; };
    function block(title, rows, why, tone) { return card(title, rows.length, why, rows.length ? rows.join('') : '<p class="mpx-none">Nobody.</p>', tone); }

    var away = list.filter(onLeaveToday).map(function (s) {
      return personRow(s, vacState(s) === 'overdue' ? 'should have been back ' + day(addDays(s.vacationEnd, 1)) : s.vacationEnd ? 'back ' + day(addDays(s.vacationEnd, 1)) : 'no return date', vacState(s) === 'overdue' ? 'mpx-bad' : '');
    });
    var late = list.filter(function (s) { return vacState(s) === 'overdue'; }).map(function (s) { return personRow(s, 'leave ended ' + day(s.vacationEnd) + ', ' + daysBetween(s.vacationEnd, t) + ' days ago', 'mpx-bad'); });
    var back = list.filter(function (s) { return onLeaveToday(s) && isDate(s.vacationEnd) && inWeek(addDays(s.vacationEnd, 1)); })
      .sort(function (a, b) { return a.vacationEnd < b.vacationEnd ? -1 : 1; }).map(function (s) { return personRow(s, 'first day back ' + day(addDays(s.vacationEnd, 1))); });
    var going = list.filter(function (s) { var v = vacState(s); return (v === 'planned' && inWeek(s.vacationStart)) || v === 'waiting'; })
      .sort(function (a, b) { return a.vacationStart < b.vacationStart ? -1 : 1; })
      .map(function (s) { return personRow(s, vacState(s) === 'waiting' ? 'booked from ' + day(s.vacationStart) + ' — departure not confirmed' : 'leaves ' + day(s.vacationStart) + (s.vacationEnd ? ' → ' + day(s.vacationEnd) : ''), vacState(s) === 'waiting' ? 'mpx-warnrow' : ''); });
    var leaving = list.filter(function (s) { return inMovement(s) && inWeek(s.lastWorkDay || s.checkOutDate); })
      .map(function (s) { return personRow(s, (s.movementType || 'Leaving') + ' — last day ' + day(s.lastWorkDay || s.checkOutDate)); });
    var joining = list.filter(function (s) { return inWeek(s.joiningDate); }).map(function (s) { return personRow(s, 'joins ' + day(s.joiningDate)); });
    var visas = list.filter(function (s) { return isDate(s.visaExpiry) && s.visaExpiry <= end && !isIgnored(warnKey('visa', s, s.visaExpiry)); })
      .sort(function (a, b) { return a.visaExpiry < b.visaExpiry ? -1 : 1; })
      .map(function (s) { return personRow(s, 'visa ' + visaText(daysBetween(t, s.visaExpiry)), s.visaExpiry < t ? 'mpx-bad' : ''); });

    var crowd = DEPTS.filter(function (d) { return (!weekDept || d === weekDept) && limitOf(d); }).map(function (d) {
      var c = clash(d, t, addDays(t, CLASH_AHEAD - 1));
      return c ? '<div class="mpx-row mpx-static mpx-bad"><span><b>' + esc(d) + '</b><small>limit ' + c.limit + ' away at once</small></span><em>' + c.most + ' away on ' + c.days + (c.days === 1 ? ' day' : ' days') + ', from ' + esc(day(c.first)) + ': ' + esc(c.names.join(', ')) + '</em></div>' : '';
    }).filter(Boolean);

    out.innerHTML = '<div class="mpx-head"><div><h2>This week</h2><p>' + esc(day(t)) + ' to ' + esc(day(end)) + '</p></div>' +
      '<label class="mpx-filter">Department <select id="mpxWeekDept"><option value="">All departments</option>' +
      DEPTS.map(function (d) { return '<option' + (d === weekDept ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('') + '</select></label></div>' +
      '<div class="mpx-grid">' +
      block('Away today', away, '', '') +
      block('Not back on time', late, 'Their leave has ended but their return is not recorded. Record it with ↩️ Back from vacation.', late.length ? 'red' : '') +
      block('Coming back this week', back, '', '') +
      block('Going on leave this week', going, '', going.length ? 'amber' : '') +
      block('Last working day this week', leaving, '', '') +
      block('Joining this week', joining, '', '') +
      block('Visa expired or expiring this week', visas, '', visas.length ? 'red' : '') +
      card('Too many away (next ' + CLASH_AHEAD + ' days)', crowd.length, DEPTS.some(limitOf) ? '' : 'No department has a limit yet. Set "Most away" in Settings → Departments.',
        crowd.length ? crowd.join('') : '<p class="mpx-none">No department is over its limit.</p>', crowd.length ? 'red' : '') +
      '</div>';
    $('mpxWeekDept').onchange = function () { weekDept = this.value; renderWeek(); };
  }

  // ---- Checks: visa expiry and data to check
  function renderChecks() {
    var out = $('mpx-checks'), v = visaGroups(), groups = problems(), hidden = hiddenWarnings(), edit = canEdit();
    var visaRows = function (list) { return list.map(function (x) { return personRow(x.s, day(x.s.visaExpiry) + ' — ' + visaText(x.d), x.d < 0 ? 'mpx-bad' : '', x.key, 'Visa'); }).join('') || '<p class="mpx-none">Nobody.</p>'; };
    var hiddenRows = hidden.map(function (h) {
      var when = h.by && h.by.at ? day(String(h.by.at).slice(0, 10)) : '';
      return '<div class="mpx-line">' + personRow(h.s, h.title + (h.text ? ': ' + h.text : '') + (h.by && h.by.by ? ' — hidden by ' + h.by.by + (when ? ' on ' + when : '') : '')) +
        (edit ? '<button type="button" class="btn btn-white btn-sm mpx-hide" data-unhide="' + esc(h.key) + '">Show again</button>' : '') + '</div>';
    }).join('');
    out.innerHTML = '<div class="mpx-head"><div><h2>Checks</h2><p>People on the list now. Click a person to open their profile and correct it.</p></div>' +
      '<button type="button" class="btn btn-blue" id="mpxVisaXls">⬇ Visa list (Excel)</button></div>' +
      '<h3 class="mpx-sub" id="mpxVisa">🛂 Visa expiry</h3><div class="mpx-grid">' +
      card('Expired', v.expired.length, '', visaRows(v.expired), v.expired.length ? 'red' : '') +
      card('Within ' + VISA_SOON + ' days', v.soon.length, '', visaRows(v.soon), v.soon.length ? 'amber' : '') +
      card(VISA_SOON + 1 + ' to ' + VISA_LATER + ' days', v.later.length, '', visaRows(v.later), '') +
      '</div>' + (v.none ? '<p class="mpx-why">No visa expiry date: ' + people(v.none) + '.</p>' : '') +
      '<h3 class="mpx-sub" id="mpxData">🧹 Data to check</h3>' +
      (groups.length ? '<div class="mpx-grid">' + groups.map(function (g) {
        return card(esc(g.title), g.rows.length, esc(g.why), g.rows.map(function (r) { return personRow(r.s, r.text, '', r.key, g.title); }).join(''), g.id === 'dup' || g.id === 'dates' ? 'red' : 'amber');
      }).join('') + '</div>' : '<p class="mpx-ok">✓ Nothing to check.</p>') +
      (hidden.length ? '<details class="mpx-hidden"><summary>Hidden — marked "Not important" (' + hidden.length + ')</summary>' +
        '<p class="mpx-why">Hidden for everyone. A warning comes back by itself if the data it is about changes.</p>' + hiddenRows + '</details>' : '');
    $('mpxVisaXls').onclick = exportVisas;
  }

  var appShow = window.showPage;
  window.showPage = function (p) {
    appShow.apply(this, arguments);
    if (currentPage !== p) return; // not left (unsaved settings)
    if (p === 'week') renderWeek();
    if (p === 'checks') renderChecks();
    if (p !== 'main' && selecting) startSelecting(false);
    showBar();
  };
  function refreshPage() {
    if (currentPage === 'week') renderWeek();
    if (currentPage === 'checks') renderChecks();
  }

  // ---- the top bar: visas and data to check
  var appStats = window.updateStats;
  window.updateStats = function () {
    appStats.apply(this, arguments);
    var strip = $('statStrip');
    if (!strip) return;
    var v = visaGroups(), nv = v.expired.length + v.soon.length, np = problemCount(), html = '';
    if (nv) html += '<div class="stat-item mpx-stat" data-mpx-go="mpxVisa" title="Visas expired or expiring within ' + VISA_SOON + ' days"><span class="stat-num" style="color:#ffb3a7">' + nv + '</span><span class="stat-label">Visa ≤ ' + VISA_SOON + ' days</span></div>';
    if (np) html += '<div class="stat-item mpx-stat" data-mpx-go="mpxData" title="Missing or doubtful data"><span class="stat-num" style="color:#ffe08a">' + np + '</span><span class="stat-label">To check</span></div>';
    strip.insertAdjacentHTML('beforeend', html);
    var tab = $('tab-checks'), mark = tab.querySelector('.mp-tab-n');
    if (!mark) { mark = document.createElement('span'); mark.className = 'mp-tab-n'; tab.appendChild(mark); }
    mark.textContent = nv + np;
    mark.hidden = !(nv + np);
    refreshPage();
  };
  document.addEventListener('click', function (e) {
    var go = e.target.closest && e.target.closest('[data-mpx-go]');
    if (!go) return;
    window.showPage('checks');
    var el = $(go.dataset.mpxGo);
    if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  // ---- open windows: watch the vacation booking; Settings departments get their limit box
  var appOpen = window.open2;
  window.open2 = function (id) {
    appOpen.apply(this, arguments);
    if (id === 'actModal') watchBooking();
  };
  var appDepts = window.renderDeptChips;
  window.renderDeptChips = function () { appDepts.apply(this, arguments); decorateDepts(); };

  // ================================================================== start, once the role is known
  App.ready.then(function () {
    roleKnown = true;
    hidePay();
    if (canEdit()) {
      var views = $('vt') && $('vt').parentNode;
      if (views) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'view-btn';
        b.id = 'mpxSelBtn';
        b.textContent = '☑ Select';
        b.title = 'Tick several people and change them at once';
        b.onclick = function () { startSelecting(!selecting); };
        views.insertBefore(b, views.firstChild);
      }
    }
    if (document.querySelector('#deptChips .mp-row')) decorateDepts();
  });
})();
