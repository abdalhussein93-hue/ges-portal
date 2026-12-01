/*
 * GES Manpower: the portal's own screens. Loaded at the end of the page, after the app's functions
 * and before its data.
 *
 *  - Staff Movement: newest first.
 *  - Vacation: on the first day an Admin confirms that the person left (rule: src/domain/leave.js).
 *    The server refuses a confirmation from anyone else (src/domain/apps/manpower.js).
 *  - Vacation Due: a date is saved when it is finished (Enter, or leaving the box), not while typing.
 *  - Settings: sections, clear lists and one Save. The app's own functions still do the work.
 *
 * The page calls the mp... functions; the calls are added by tools/manpower/edits.js.
 */
/* global staff, DEPTS, DEPT_COL, ALLOCS, STATUS_LIST, profId, currentPage, esc, today, tsFmt, toast, getById,
   isInMain, vacState, vacStaff, addHist, saveData, apply, updateStats, openAction, openProfile, close2, deptCounts,
   tsAskDate, tsAfterChange, updateCampName, deptStaffCount, allocStaffCount, glList, glCount, glSuggest, daysUntil, dueState, GESLeave */
(function () {
  'use strict';
  var Portal = window.GESPortal;
  function $(id) { return document.getElementById(id); }
  function isAdmin() { return window.GESApp.isAppAdmin(); }
  function people(n) { return n + (n === 1 ? ' person' : ' people'); }

  // ================================================================== staff movement: newest first
  var MOVES = { Resigned: 1, Terminated: 1, Transferred: 1, 'Other Location': 1, 'Visa Issue': 1 };

  /** A date as YYYY-MM-DD ("2026-11-30", "30/11/2026", "30-11-2026"), or '' */
  function iso(v) {
    v = String(v || '').trim();
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
    return m ? m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0') : '';
  }
  function lastMove(s) {
    var list = (s.history || []).filter(function (h) { return h && MOVES[h.type]; });
    return list[list.length - 1] || null;
  }
  /** When the movement happened; old records may have it only in their history or other dates. */
  function moveDate(s) {
    var h = lastMove(s);
    return iso(s.movementDate) || iso(h && h.date) || iso(s.lastWorkDay) || iso(s.checkOutDate) || iso(s.autoRemovedDate);
  }
  /** Newest date first; on the same day, the one entered last; records without a date at the end. */
  function newestFirst(list) {
    return list.map(function (s, i) {
      var h = lastMove(s);
      return { s: s, i: i, date: moveDate(s), entered: Number(h && h.id) || 0 };
    }).sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return b.entered - a.entered || a.i - b.i;
    }).map(function (x) { return x.s; });
  }
  window.mpMoveDate = moveDate;
  window.mpNewestFirst = newestFirst;
  window.mpDay = function (d) { return d ? tsFmt(d) : ''; };

  // ================================================================== vacation: an Admin confirms the departure
  window.mpLeaveChip = function (s) {
    switch (vacState(s)) {
      case 'planned': return '<span class="vac-chip mp-planned">📅 Leave from ' + esc(tsFmt(s.vacationStart)) + '</span>';
      case 'waiting': return '<span class="vac-chip mp-waiting">⏳ Confirm departure</span>';
      case 'active': case 'overdue': return '<span class="vac-chip">🏖️ On Leave' + (s.vacationEnd ? ' · ' + esc(s.vacationEnd) : '') + '</span>';
      default: return '';
    }
  };
  /** Who confirmed, in the person's details. */
  window.mpLeftBy = function (s) {
    return GESLeave.isConfirmed(s) && s.vacLeft.by ? '<br><small>Departure confirmed by ' + esc(s.vacLeft.by) + (s.vacLeft.at ? ' on ' + esc(tsFmt(String(s.vacLeft.at).slice(0, 10))) : '') + '</small>' : '';
  };
  /** The profile's vacation button while the person is booked but not away. Returns false otherwise. */
  window.mpLeaveButton = function (button, s, id) {
    var st = vacState(s);
    if (st !== 'planned' && st !== 'waiting') return false;
    var confirm = st === 'waiting' && isAdmin();
    button.textContent = confirm ? '✔ Confirm departure' : '🏖️ Edit Leave';
    button.className = 'btn btn-sm ' + (confirm ? 'btn-green' : 'btn-teal');
    button.onclick = function () { close2('profileModal'); if (confirm) confirmDeparture(id); else openAction(id, 'vacation'); };
    return true;
  };

  /** Saves the dates of a booking (the app's own dialog calls this before it writes its history). */
  window.mpBookLeave = function (s, start, end, note) {
    // not taken: otherwise the timesheet would count the old dates as vacation
    if (vacState(s) === 'waiting' && s.vacationStart !== start) {
      addHist(s, 'Returned', 'Leave booking cancelled: did not leave on ' + s.vacationStart + '.', today());
    }
    GESLeave.book(s, start, end, note, today());
  };
  window.mpAfterBooking = function (id) { if (isAdmin()) confirmDeparture(id); };

  function confirmDeparture(id) {
    var s = getById(id);
    if (!s || vacState(s) !== 'waiting') return;
    if (!isAdmin()) { toast('Only an Admin can confirm that someone left.', 'error'); return; }
    var planned = s.vacationStart;
    tsAskDate({
      title: '✔ Confirm departure: ' + s.name, color: '#00838f', okText: '✔ Yes, they left',
      html: '<div style="font-size:13px">Did <b>' + esc(s.name) + '</b> leave for vacation? Booked: <b>' + tsFmt(planned) + '</b> → <b>' +
        (s.vacationEnd ? tsFmt(s.vacationEnd) : 'open') + '</b></div>',
      label: 'FIRST DAY OF LEAVE (the real date)', value: planned,
      hint: function (d) {
        return !d ? '' : '📋 Timesheet: <b style="color:#0e6655">V</b> from ' + tsFmt(d) + (s.vacationEnd ? ' to ' + tsFmt(s.vacationEnd) : '') + '. Days before it are not vacation.' +
          (d !== planned ? '<br>The booked first day (' + tsFmt(planned) + ') is replaced.' : '');
      },
      ok: function (d) {
        if (vacState(s) !== 'waiting' || s.vacationStart !== planned) { toast('This booking has changed. Please check it again.', 'warning'); return; }
        var me = window.GESApp.user() || {}, name = me.name || me.username || 'Admin';
        s.vacationStart = d;
        s.vacLeft = { start: d, by: name, byUser: me.username, at: new Date().toISOString() };
        s._vacStarted = true;
        // the timesheet reads the first two dates of this text
        addHist(s, 'Vacation', 'Left for vacation ' + d + (s.vacationEnd ? ' → ' + s.vacationEnd : '') + (d !== planned ? '\nBooked from ' + planned + '.' : '') + '\nDeparture confirmed.', today());
        s.history[s.history.length - 1].by = name;
        saveData(); apply(); updateStats();
        if (currentPage === 'vacation') window.renderVacation();
        if (profId === id && $('profileModal').classList.contains('open')) openProfile(id);
        tsAfterChange();
        toast(s.name + ' is on leave from ' + tsFmt(d) + '.', 'success');
      }
    });
    // a departure is in the past or today, and not after the last day
    var input = $('tsAskD'), button = $('tsAskOk'), go = button.onclick;
    input.max = today();
    button.onclick = function () {
      if (input.value > today()) { toast('This day has not come yet. To postpone the leave, use Change dates.', 'error'); return; }
      if (s.vacationEnd && input.value > s.vacationEnd) { toast('This is after the last day of leave. Use Change dates first.', 'error'); return; }
      go();
    };
  }
  window.mpConfirmDeparture = confirmDeparture;

  /** The list at the top of the Vacation Plan. */
  window.mpRenderWaiting = function (all) {
    var box = $('vpWaiting');
    if (!box) return;
    var list = all.filter(function (s) { return vacState(s) === 'waiting'; })
      .sort(function (a, b) { return a.vacationStart < b.vacationStart ? -1 : a.vacationStart > b.vacationStart ? 1 : 0; });
    if (!list.length) { box.innerHTML = ''; return; }
    var admin = isAdmin();
    box.innerHTML = '<section class="mp-wait"><h3>Confirm departure <span>' + list.length + '</span></h3><p>' +
      (admin ? 'Their vacation should have started. Confirm who left. Until then they count as working.'
        : 'Their vacation should have started. An Admin must confirm who left. Until then they count as working.') + '</p>' +
      list.map(function (s) {
        return '<div class="mp-wait-row"><div><b>' + esc(s.name) + '</b><small>' + esc([s.empNo, s.dept, s.position].filter(Boolean).join(' · ')) + '</small></div>' +
          '<div class="mp-wait-date">' + esc(tsFmt(s.vacationStart)) + ' → ' + esc(s.vacationEnd ? tsFmt(s.vacationEnd) : 'open') + '</div>' +
          '<div class="mp-wait-btns">' + (admin ? '<button class="btn btn-green" data-leave="confirm" data-id="' + esc(s.id) + '">✔ They left</button>' : '') +
          '<button class="btn btn-white" data-leave="dates" data-id="' + esc(s.id) + '">Change dates</button>' +
          '<button class="btn btn-white" data-leave="cancel" data-id="' + esc(s.id) + '">Not going</button></div></div>';
      }).join('') + '</section>';
  };
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-leave]');
    if (!b) return;
    var s = staff.find(function (x) { return String(x.id) === b.dataset.id; });
    if (!s) return;
    if (b.dataset.leave === 'confirm') confirmDeparture(s.id);
    else if (b.dataset.leave === 'dates') openAction(s.id, 'vacation');
    else window.cancelVacation(s.id);
  });

  // the number on the Vacation Plan tab
  var told = false;
  function showWaitingCount() {
    var tab = $('tab-vacation'), n = vacStaff().filter(function (s) { return vacState(s) === 'waiting'; }).length;
    if (!tab) return;
    var mark = tab.querySelector('.mp-tab-n');
    if (!mark) { mark = document.createElement('span'); mark.className = 'mp-tab-n'; tab.appendChild(mark); }
    mark.textContent = n;
    mark.hidden = !n;
    mark.title = people(n) + ' to confirm';
    if (n && !told && isAdmin()) Portal.toast(people(n) + ' to confirm in the Vacation Plan', 7000);
    told = true;
  }
  var appStats = window.updateStats;
  window.updateStats = function () { appStats.apply(this, arguments); showWaitingCount(); };

  // a page left open overnight: show the new day's vacations
  var day = today();
  setInterval(function () {
    if (today() === day) return;
    if (document.querySelector('.modal-overlay.open')) return; // try again in a minute
    day = today();
    told = false;
    updateStats(); apply();
    if (currentPage === 'vacation') window.renderVacation();
  }, 60000);

  // ================================================================== vacation due dates
  // A date box reports a change as soon as it holds any date: typing the "2" of 2026 is already year 0002.
  // So a typed date waits for Enter or for leaving the box; one picked in the calendar is saved at once.
  var LAST_DAY = '2100-12-31'; // with a last day, the browser allows only 4 digits for the year

  function yearFrom(v, first) {
    return /^\d{4}-\d{2}-\d{2}$/.test(v) && Number(v.slice(0, 4)) >= first && v <= LAST_DAY;
  }
  function dueText(v) { return yearFrom(v, 2000) ? tsFmt(v) : ''; }

  window.mpDueBox = function (s) {
    return '<input type="date" class="mp-due" data-id="' + esc(s.id) + '" value="' + esc(s.vacationDue) + '" min="2000-01-01" max="' + LAST_DAY + '" aria-label="Vacation due date of ' + esc(s.name) +
      '" title="Type the date, then press Enter"><small class="mp-due-text">' + esc(dueText(s.vacationDue)) + '</small>';
  };
  /** Instead of the status, when the saved date cannot be right. */
  window.mpDueProblem = function (s) {
    return yearFrom(s.vacationDue, 2000) ? '' : '<span class="badge mp-due-wrong">⚠️ Check the date</span>';
  };

  var keepRows = false; // redraw the page around the list, but not its rows
  var appDueList = window.renderDueList;
  window.renderDueList = function () { if (!keepRows) appDueList.apply(this, arguments); };

  /** Replaces the app's setDue: same data, but the rows stay where they are while dates are entered. */
  window.setDue = function (id, val) {
    var s = getById(id);
    if (!s || (s.vacationDue || '') === (val || '')) return;
    var before = s.vacationDue || '(none)';
    s.vacationDue = val || '';
    addHist(s, 'Note', 'Vacation-due date ' + (val ? 'set to ' + val : 'cleared') + ' (was ' + before + ').', today());
    saveData();
    updateStats();
    keepRows = !!val; // a removed date takes the person off the list
    try { window.renderVacation(); } finally { keepRows = false; }
    if (val) showDueRow(s);
    if (profId === id && $('profileModal').classList.contains('open')) openProfile(id);
  };

  /** Updates one row in place (the same colours and days as the app's list). */
  function showDueRow(s) {
    var row = document.querySelector('#vpDueBody [data-due-row="' + s.id + '"]');
    if (!row) return;
    var d = daysUntil(s.vacationDue), st = dueState(s), late = st === 'overdue', soon = st === 'soon';
    row.querySelector('.mp-due-status').innerHTML = '<span class="badge" style="' +
      (late ? 'background:#fde8e8;color:#c0392b">⏰ Overdue ' + Math.abs(d) + 'd' : soon ? 'background:#fff3cd;color:#856404">⚠️ Due in ' + d + 'd' : 'background:#e8f4ea;color:#1e7e34">' + d + 'd') + '</span>';
    row.style.background = late ? '#fdf2f2' : soon ? '#fffdf3' : '';
    var text = row.querySelector('.mp-due-text');
    text.textContent = '✓ Saved: ' + dueText(s.vacationDue);
    text.classList.add('ok');
  }

  function dueOf(input) { return staff.find(function (x) { return String(x.id) === input.dataset.id; }); }
  function undoDue(input) {
    var s = dueOf(input);
    input.value = s ? s.vacationDue || '' : '';
    input.dataset.typed = '';
    showTyped(input);
  }
  function showTyped(input) {
    var text = input.nextElementSibling;
    if (!text) return;
    text.classList.remove('ok');
    text.textContent = dueText(input.value);
  }

  /** @returns {boolean} false if the date cannot be saved; stay: leave what was typed, to correct it */
  function saveDue(input, stay) {
    var s = dueOf(input), v = input.value, incomplete = !!(input.validity && input.validity.badInput);
    if (!s) return true;
    if (!incomplete && v === (s.vacationDue || '')) { input.dataset.typed = ''; return true; }
    if (incomplete || (v && !yearFrom(v, 2000))) {
      toast(incomplete ? 'The date is not complete' + (stay ? '.' : ', so it was not changed.') : 'Check the year (2000 to 2100).' + (stay ? '' : ' The date was not changed.'), 'error');
      if (!stay) undoDue(input);
      return false;
    }
    if (!v && !confirm('Remove the vacation due date of ' + s.name + '? They will no longer be in this list.')) { undoDue(input); return false; }
    input.dataset.typed = '';
    window.setDue(s.id, v);
    return true;
  }

  function isDue(e) { return e.target.classList && e.target.classList.contains('mp-due'); }
  document.addEventListener('pointerdown', function (e) { if (isDue(e)) e.target.dataset.typed = ''; }, true); // maybe the calendar
  document.addEventListener('keydown', function (e) {
    if (!isDue(e)) return;
    var input = e.target;
    if (e.key === 'Escape') { undoDue(input); return; }
    if (e.key === 'Enter') {
      e.preventDefault(); // not the calendar
      var boxes = [].slice.call(document.querySelectorAll('#vpDueBody .mp-due')), next = boxes[boxes.indexOf(input) + 1];
      if (!saveDue(input, true)) return;
      if (next && next.isConnected) next.focus();
      return;
    }
    if (e.key !== 'Tab' && e.key !== 'Shift') input.dataset.typed = '1';
  }, true);
  document.addEventListener('input', function (e) { if (isDue(e)) showTyped(e.target); });
  document.addEventListener('change', function (e) { if (isDue(e) && !e.target.dataset.typed) saveDue(e.target, false); });
  // after the focus has moved, so a click on a button next to the date still works
  document.addEventListener('focusout', function (e) { if (isDue(e)) setTimeout(saveDue, 0, e.target, false); });

  // every other date: only 4 digits for the year, and no impossible year
  function limitYears(box) {
    [].forEach.call(box.querySelectorAll('input[type=date]:not([max])'), function (i) { i.max = LAST_DAY; });
  }
  /** Stops a Save or Confirm if a date in its window has an impossible year. */
  function wrongYear(box) {
    var wrong = [].find.call(box.querySelectorAll('input[type=date]'), function (i) { return i.value && !yearFrom(i.value, 1950); });
    if (!wrong) return false;
    var label = wrong.parentNode.querySelector('label');
    toast('Check the year' + (label ? ' in "' + label.textContent.replace(/\*/g, '').trim() + '"' : '') + '.', 'error');
    wrong.focus();
    return true;
  }
  var appOpen = window.open2, appSaveStaff = window.saveStaff;
  window.open2 = function (id) { appOpen.apply(this, arguments); limitYears($(id)); };
  window.saveStaff = function () { if (!wrongYear($('staffModal'))) appSaveStaff.apply(this, arguments); };
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('#actBtn, #tsAskOk');
    if (b && wrongYear(b.closest('.modal-overlay'))) { e.preventDefault(); e.stopPropagation(); }
  }, true);

  // ================================================================== settings
  var ICONS = {
    sliders: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    pen: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>',
    layers: '<path d="M12 4l9 5-9 5-9-5z"/><path d="M3 14l9 5 9-5"/>',
    tag: '<path d="M4 4h8l8 8-8 8-8-8z"/><path d="M8.5 8.5h.01"/>',
    pin: '<path d="M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17"/>',
    badge: '<rect x="5" y="4" width="14" height="16" rx="2"/><circle cx="12" cy="10" r="2.5"/><path d="M8.5 17c.5-2 2-3 3.5-3s3 1 3.5 3"/>',
    disk: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'
  };
  var page = $('page-settings'), nav = $('mpSetNav'), bar = $('mpSaveBar');
  var cards = [].slice.call(page.querySelectorAll('[data-set]'));
  var shownSet = 'general', searched = {};
  var SEARCH_FROM = 8; // lists longer than this get a search box

  function showSet(id) {
    shownSet = id;
    cards.forEach(function (c) { c.hidden = c.dataset.set !== id; });
    [].forEach.call(nav.children, function (b) {
      var on = b.dataset.go === id;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
      if (on) nav.scrollLeft = b.offsetLeft - nav.offsetLeft - 8; // on phones the sections scroll sideways
    });
  }
  nav.innerHTML = cards.map(function (c) {
    return '<button type="button" data-go="' + c.dataset.set + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[c.dataset.icon] + '</svg><span>' + esc(c.dataset.title) + '</span><em></em></button>';
  }).join('');
  nav.addEventListener('click', function (e) {
    var b = e.target.closest('[data-go]');
    if (b) showSet(b.dataset.go);
  });
  function navCount(id, n, check) {
    var em = nav.querySelector('[data-go="' + id + '"] em');
    em.textContent = check ? check + ' to check' : n;
    em.classList.toggle('check', !!check);
  }

  /**
   * One of the lists.
   * @param {Array} items [{value, count, extra?, colour?, counted?, keep?}]  keep: why it cannot be removed
   */
  function drawList(id, boxId, items) {
    var box = $(boxId), old = box.querySelector('input[type=search]'), typing = old && document.activeElement === old;
    box.innerHTML = (items.length > SEARCH_FROM ? '<input type="search" class="mp-find" placeholder="Search ' + items.length + ' items" aria-label="Search">' : '') +
      '<div class="mp-rows">' + items.map(function (x) {
        return '<div class="mp-row" data-value="' + esc(x.value) + '">' + (x.colour ? '<i style="background:' + esc(x.colour) + '"></i>' : '') +
          '<div class="nm"><b>' + esc(x.value) + '</b><small>' + esc(people(x.count) + (x.extra ? ' · ' + x.extra : '')) + '</small></div>' +
          (x.counted === undefined ? '' : '<label class="mp-switch small"><input type="checkbox" data-do="count"' + (x.counted ? ' checked' : '') + '><i aria-hidden="true"></i><span>Counted</span></label>') +
          '<button type="button" class="btn btn-white btn-sm" data-do="rename" aria-label="Rename ' + esc(x.value) + '">Rename</button>' +
          '<button type="button" class="btn btn-white btn-sm mp-del" data-do="remove" aria-label="Remove ' + esc(x.value) + '"' + (x.keep ? ' disabled title="' + esc(x.keep) + '"' : '') + '>Remove</button></div>';
      }).join('') + '</div><p class="mp-none" hidden>Nothing found.</p>';
    navCount(id, items.length);
    var find = box.querySelector('.mp-find');
    if (!find) { searched[id] = ''; return; }
    find.value = searched[id] || '';
    find.oninput = function () {
      searched[id] = find.value;
      var q = find.value.trim().toLowerCase(), n = 0;
      [].forEach.call(box.querySelectorAll('.mp-row'), function (r) {
        r.hidden = r.dataset.value.toLowerCase().indexOf(q) < 0;
        if (!r.hidden) n++;
      });
      box.querySelector('.mp-none').hidden = n > 0;
    };
    find.oninput();
    if (typing) find.focus();
  }

  window.renderDeptChips = function () {
    drawList('departments', 'deptChips', DEPTS.map(function (d) {
      var n = deptStaffCount(d);
      return { value: d, count: n, colour: DEPT_COL[d] || '#888', counted: deptCounts(d), keep: n ? 'Move its staff to another department first' : DEPTS.length < 2 ? 'At least one department is needed' : '' };
    }));
  };
  window.renderAllocChips = function () {
    drawList('allocations', 'allocChips', ALLOCS.map(function (a) {
      var n = allocStaffCount(a);
      return { value: a, count: n, keep: n ? 'Change the allocation of its staff first' : ALLOCS.length < 2 ? 'At least one allocation is needed' : '' };
    }));
  };
  window.renderStatusChips = function () {
    drawList('statuses', 'statusChips', STATUS_LIST.map(function (st) {
      var all = staff.filter(function (s) { return s.status === st; });
      var here = all.filter(isInMain).length, left = all.length - here;
      return {
        value: st, count: here, extra: left ? left + ' who left' : '',
        keep: st === 'Active' ? 'Active is always needed' : here ? 'Change the status of its staff first' : left ? 'People who left still have it, so it would come back' : ''
      };
    }));
  };
  window.glRenderSettings = function () {
    ['nat', 'pos'].forEach(function (t) {
      drawList(t, 'glChips_' + t, glList(t).map(function (v) {
        var n = glCount(t, v);
        return { value: v, count: n, keep: n ? 'Some staff have it. Rename it, or change those staff first' : '' };
      }));
      var groups = glSuggest(t);
      if (groups.length) navCount(t, 0, groups.length);
      $('glFix_' + t).innerHTML = !groups.length ? '' : '<div class="mp-fix"><h4>Possibly the same, written differently</h4><p>Choose the correct one, and all staff are updated. You are asked first.</p>' +
        groups.map(function (g, gi) {
          return '<div class="mp-fix-row">' + g.map(function (v) {
            return '<button type="button" class="btn btn-white" data-fix="' + t + '" data-group="' + gi + '" data-value="' + esc(v) + '">Use <b>' + esc(v) + '</b> (' + glCount(t, v) + ')</button>';
          }).join('') + '<button type="button" class="btn mp-link" data-fix="' + t + '" data-group="' + gi + '">Not the same</button></div>';
        }).join('') + '</div>';
    });
  };

  var LISTS = {
    deptChips: { rename: function (v) { window.renameDept(v); }, remove: function (v) { window.delDept(v); } },
    allocChips: { rename: function (v) { window.renameAlloc(v); }, remove: function (v) { window.delAlloc(v); } },
    statusChips: { rename: function (v) { window.renameStatusType(v); }, remove: function (v) { window.delStatusType(v); } },
    glChips_nat: { rename: function (v) { window.glRename('nat', v); }, remove: function (v) { window.glDelete('nat', v); } },
    glChips_pos: { rename: function (v) { window.glRename('pos', v); }, remove: function (v) { window.glDelete('pos', v); } }
  };
  page.addEventListener('click', function (e) {
    var fix = e.target.closest('[data-fix]');
    if (fix) {
      if (fix.dataset.value === undefined) window.glIgnoreGroup(fix.dataset.fix, Number(fix.dataset.group));
      else window.glMergeGroup(fix.dataset.fix, Number(fix.dataset.group), fix.dataset.value);
      return;
    }
    var b = e.target.closest('button[data-do]');
    if (b) LISTS[b.closest('.mp-list').id][b.dataset.do](b.closest('.mp-row').dataset.value);
  });
  page.addEventListener('change', function (e) {
    if (e.target.dataset.do === 'count') window.toggleDeptCount(e.target.closest('.mp-row').dataset.value, e.target.checked);
  });

  // one Save for everything that is typed
  var fields = [].slice.call(page.querySelectorAll('[data-save]')), saved = {};
  function unsaved() { return fields.some(function (f) { return f.value !== saved[f.id]; }); }
  function showBar() { bar.hidden = !unsaved(); }
  function remember() { fields.forEach(function (f) { saved[f.id] = f.value; }); showBar(); }
  fields.forEach(function (f) { f.addEventListener('input', showBar); });

  var appLoad = window.loadSettings;
  window.loadSettings = function () { appLoad.apply(this, arguments); remember(); showSet(shownSet); };

  $('mpDiscard').onclick = function () { fields.forEach(function (f) { f.value = saved[f.id]; }); showBar(); };
  $('mpSave').onclick = function () {
    var days = Number($('settNotice').value), name = $('settCampName').value.trim();
    if (!name) { showSet('general'); $('settCampName').focus(); toast('Enter the camp name.', 'error'); return; }
    if (!Number.isInteger(days) || days < 1 || days > 90) { showSet('general'); $('settNotice').focus(); toast('The notice period is 1 to 90 days.', 'error'); return; }
    if (name !== saved.settCampName) { localStorage.setItem('gesCampName', name); updateCampName(name); }
    window.saveSett();
    window.loadSettings();
  };
  var appShow = window.showPage;
  window.showPage = function (p) {
    if (currentPage === 'settings' && p !== 'settings' && unsaved()) {
      if (!confirm('Your settings changes are not saved. Leave without saving?')) return;
      $('mpDiscard').onclick();
    }
    appShow.apply(this, arguments);
  };
  showSet(shownSet);
})();
