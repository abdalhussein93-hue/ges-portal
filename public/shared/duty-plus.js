/*
 * Duty Board - the portal's additions. Loaded after the app's own script; it wraps the app's
 * functions (render, openDuty, renderOff, ...) instead of rewriting the app.
 *
 *  Days        The board shows a chosen day (or the "standard day"). A person's duties on a day are
 *              their standard duties, unless that day has a change of its own:
 *                dept.changes[YYYY-MM-DD][staffId] = [duties]      (the whole list for that day)
 *              People who are off (Off days page), on vacation (Manpower) or gone are not counted.
 *  Rules       Warnings for clashes, long days, short rest, long weeks and no day off:
 *                dept.rules = {normalDay, maxDay, normalWeek, minRest, maxStreak}   (0 = not checked)
 *  Manpower    Staff can be added from Manpower; the employee number links them. Vacations and
 *              departures come from Manpower (read only, GET /api/duty/people).
 *  Planning    Week view, drag and resize on the timeline, copy a person's duties to others,
 *              repeat last month's weekly days off, and "Find cover" for someone who is away.
 *
 * Safety: while the board shows a day, the app's screens are drawn with that day's duties put in
 * place for a moment (withDay) and put back before anything can be saved - nothing here calls the
 * app's save() inside withDay. The day being looked at is personal and is never saved.
 */
(function () {
  'use strict';
  /* global S, ROOT, view, render, renderBoard, renderAreas, renderOff, renderLegend, renderStats, renderSummary,
     renderStaffList, openDuty, fillSelects, updDur, buildPrint, exportXlsx, deptCoverage, setView, save, uid,
     escapeHtml, toMin, toHHMM, dur, dutyMins, winStart, winEnd, pxPerMin, contrast, ymOf, daysInMonth,
     dateStr, weekdayOf, monthLabel, renderDeptPills, buildDeptSheets, sanSheet */
  var Portal = window.GESPortal;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return escapeHtml(s == null ? '' : s); };

  var RULES = { normalDay: 8, maxDay: 10, normalWeek: 48, minRest: 8, maxStreak: 6 };
  var RULE_TEXT = {
    normalDay: ['Normal hours a day', 'More than this is shown as overtime.'],
    maxDay: ['Most hours a day', 'More than this is a red warning.'],
    normalWeek: ['Most hours a week (Mon–Sun)', ''],
    minRest: ['Least rest between days (hours)', 'From the last duty of one day to the first duty of the next.'],
    maxStreak: ['Most working days in a row', 'Days without a day off, leave or vacation.']
  };

  var state = {
    day: today(),                     // null = the standard day
    mp: { has: false, today: today(), byEmp: new Map(), list: [] }
  };
  var canEdit = function () { return !!(window.GESDuty && window.GESDuty.canEdit()); };

  // ------------------------------------------------------------------ dates
  function p2(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  function today() { return ymd(new Date()); }
  function parse(D) { var p = D.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function addDays(D, n) { var d = parse(D); d.setDate(d.getDate() + n); return ymd(d); }
  function dayNo(D) { var p = D.split('-').map(Number); return Math.round(Date.UTC(p[0], p[1] - 1, p[2]) / 864e5); }
  function weekStart(D) { return addDays(D, -((parse(D).getDay() + 6) % 7)); }
  function label(D, long) {
    return parse(D).toLocaleDateString('en-GB', long ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' });
  }
  function fmtH(h) { return (Math.round(h * 10) / 10) + ' h'; }

  // ------------------------------------------------------------------ Manpower
  function personOf(s) {
    var n = s && s.empNo ? String(s.empNo).trim() : '';
    return n ? state.mp.byEmp.get(n) || null : null;
  }
  /** The Manpower vacation on day D, or null. Before the departure is confirmed the person is still here. */
  function vacationOn(p, D) {
    var v = p && p.vacation;
    if (!v || D < v.start) return null;
    var t = state.mp.today;
    if (v.end && D > v.end) return v.state === 'overdue' && D <= t ? v : null; // not back yet
    if (v.state === 'waiting' && D <= t) return null;
    return v.state === 'none' ? null : v;
  }
  function vacText(v) { return 'Vacation ' + label(v.start) + (v.end ? ' – ' + label(v.end) : '') + ' (Manpower)'; }
  function goneOn(p, D) {
    var l = p && p.leaving;
    if (!l) return false;
    return l.lastDay ? D > l.lastDay : (l.gone && D >= state.mp.today);
  }
  function leavingText(l) { return l.type + (l.lastDay ? ', last day ' + label(l.lastDay) : ''); }

  function loadPeople() {
    return Portal.api('GET', Portal.withCamp('/api/duty/people')).then(function (r) {
      var by = new Map();
      (r.people || []).forEach(function (p) { if (p.empNo) by.set(p.empNo, p); });
      state.mp = { has: !!r.manpower, today: r.today || today(), byEmp: by, list: r.people || [] };
      if (!busy()) render();
    }, function () { /* Manpower is extra information: the board works without it */ });
  }
  function busy() {
    if (document.querySelector('.scrim.on')) return true;
    var a = document.activeElement;
    return !!(a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName));
  }

  // ------------------------------------------------------------------ a person's day
  /** Why someone does not work on day D: {code: OFF|LV|LEFT|HALF, text, from}, or null. */
  function offOf(dep, s, D) {
    if (!D) return null;
    var p = personOf(s);
    if (goneOn(p, D)) return { code: 'LEFT', text: 'Left the company (' + leavingText(p.leaving) + ')', from: 'manpower' };
    var v = s.off && s.off[D];
    if (v === 'OFF') return { code: 'OFF', text: 'Day off', from: 'roster' };
    if (v === 'LV') return { code: 'LV', text: 'On leave', from: 'roster' };
    var vac = vacationOn(p, D);
    if (vac) return { code: 'LV', text: vacText(vac), from: 'manpower' };
    if (v === 'HALF') return { code: 'HALF', text: 'Half day off', from: 'roster' };
    return null;
  }
  function away(o) { return !!o && o.code !== 'HALF'; }
  function changeOf(dep, s, D) {
    var c = D && dep.changes && dep.changes[D];
    return c && Array.isArray(c[s.id]) ? c[s.id] : null;
  }
  /** The duties planned for a person on day D (standard, or the day's change). */
  function dayDuties(dep, s, D) { return changeOf(dep, s, D) || s.duties || []; }
  /** The duties a person really works on day D (none when away). D = null: the standard day. */
  function workDuties(dep, s, D) {
    if (!D) return s.duties || [];
    return away(offOf(dep, s, D)) ? [] : dayDuties(dep, s, D);
  }

  /** Runs fn with each person's duties of day D in place, then puts the real ones back. Never saves. */
  function withDayAt(deps, D, fn) {
    if (!D) return fn();
    var kept = [];
    deps.forEach(function (dep) {
      (dep.staff || []).forEach(function (s) { kept.push([s, s.duties]); s.duties = workDuties(dep, s, D); });
    });
    try { return fn(); } finally { kept.forEach(function (k) { k[0].duties = k[1]; }); }
  }
  function withDay(fn) { return withDayAt([S], state.day, fn); }

  /** The list to change for a person on day D: the day's change, made from the standard if needed. */
  function editableDay(s, D) {
    var all = S.changes || (S.changes = {});
    var day = all[D] || (all[D] = {});
    if (!Array.isArray(day[s.id])) day[s.id] = (s.duties || []).map(function (d) { return { id: d.id, task: d.task, start: d.start, end: d.end }; });
    return day[s.id];
  }
  function sig(list) { return list.map(function (d) { return d.task + '|' + d.start + '|' + d.end; }).sort().join(';'); }
  /** Drops changes of day D that are the same as the standard (only for people this page knows). */
  function tidy(dep, D) {
    var c = dep.changes && dep.changes[D];
    if (!c) return;
    Object.keys(c).forEach(function (id) {
      var s = dep.staff.find(function (x) { return x.id === id; });
      if (s && Array.isArray(c[id]) && sig(c[id]) === sig(s.duties || [])) delete c[id];
    });
    if (!Object.keys(c).length) delete dep.changes[D];
    if (!Object.keys(dep.changes).length) delete dep.changes;
  }
  function changedPeople(dep, D) {
    var c = D && dep.changes && dep.changes[D];
    return c ? dep.staff.filter(function (s) { return Array.isArray(c[s.id]); }) : [];
  }

  // ------------------------------------------------------------------ rules
  function rulesOf(dep) {
    var r = Object.assign({}, RULES);
    Object.keys(RULES).forEach(function (k) { var v = dep.rules && Number(dep.rules[k]); if (Number.isFinite(v) && v >= 0) r[k] = v; });
    return r;
  }
  /** Duties as absolute minutes, placed on the dept's board window, sorted by start. */
  function spans(dep, list, D) {
    var base = D ? dayNo(D) * 1440 : 0, ws = dep.config.start * 60;
    return list.map(function (d) {
      var s0 = toMin(d.start);
      while (s0 < ws) s0 += 1440;
      return { s: base + s0, e: base + s0 + dur(d), d: d };
    }).sort(function (a, b) { return a.s - b.s; });
  }
  function hoursOf(list) { return list.reduce(function (a, d) { return a + dur(d); }, 0) / 60; }
  function lastEnd(sp) { return sp.reduce(function (a, x) { return Math.max(a, x.e); }, -Infinity); }

  /**
   * Warnings for one person on day D (null = standard day): [{lvl: 'red'|'amber', t, ids?}].
   * `list` replaces their duties of day D (to check a change before it is saved).
   */
  function checks(dep, s, D, list) {
    var R = rulesOf(dep), out = [];
    var work = function (X) { return list && X === D ? list : workDuties(dep, s, X); };
    var mine = work(D), sp = spans(dep, mine, D);
    var p = personOf(s);
    if (D && p && p.vacation && p.vacation.state === 'waiting' && D >= p.vacation.start && D <= state.mp.today) {
      out.push({ lvl: 'amber', t: 'Vacation booked from ' + label(p.vacation.start) + ', but Manpower has not confirmed that they left' });
    }
    if (D && p && p.leaving && !goneOn(p, D)) out.push({ lvl: 'amber', t: 'Leaving the company: ' + leavingText(p.leaving) });
    var end = -Infinity, prev = null;
    sp.forEach(function (x) {
      if (x.s < end && prev) out.push({ lvl: 'red', t: 'Two duties at the same time: ' + prev.d.task + ' ' + prev.d.start + '–' + prev.d.end + ' and ' + x.d.task + ' ' + x.d.start + '–' + x.d.end, ids: [prev.d.id, x.d.id] });
      if (x.e > end) { end = x.e; prev = x; }
    });
    var h = hoursOf(mine);
    if (R.maxDay && h > R.maxDay) out.push({ lvl: 'red', t: fmtH(h) + ' on duty, over the ' + R.maxDay + ' h limit' });
    else if (R.normalDay && h > R.normalDay) out.push({ lvl: 'amber', t: 'Overtime: ' + fmtH(h - R.normalDay) + ' (' + fmtH(h) + ' on duty)' });
    var o = offOf(dep, s, D);
    if (o && o.code === 'HALF' && R.normalDay && h > R.normalDay / 2) out.push({ lvl: 'amber', t: 'Half day off, but ' + fmtH(h) + ' on duty' });
    if (R.minRest && sp.length) {
      var gap;
      if (D) {
        var y = spans(dep, work(addDays(D, -1)), addDays(D, -1));
        if (y.length) gap = (sp[0].s - lastEnd(y)) / 60;
      } else gap = (sp[0].s + 1440 - lastEnd(sp)) / 60;
      if (gap !== undefined && gap < R.minRest) {
        out.push({ lvl: 'red', t: gap <= 0 ? 'The last duty of the day before runs into the first duty of this day' : 'Only ' + fmtH(gap) + ' rest between days (at least ' + R.minRest + ' h)' });
      }
      // while a change is being made, also the rest before the next day (on the board the next day shows it)
      if (list && D) {
        var nx = spans(dep, work(addDays(D, 1)), addDays(D, 1));
        var after = nx.length ? (nx[0].s - lastEnd(sp)) / 60 : Infinity;
        if (after < R.minRest) out.push({ lvl: 'red', t: after <= 0 ? 'This day runs into the first duty of the next day' : 'Only ' + fmtH(after) + ' rest before the next day (at least ' + R.minRest + ' h)' });
      }
    }
    if (D && R.normalWeek && mine.length) {
      var w0 = weekStart(D), tot = 0;
      for (var k = 0; k < 7; k++) tot += hoursOf(work(addDays(w0, k)));
      if (tot > R.normalWeek) out.push({ lvl: 'amber', t: fmtH(tot) + ' this week (Mon–Sun), over ' + R.normalWeek + ' h' });
    }
    if (D && R.maxStreak && mine.length) {
      var LOOK = 31, back = 0, fwd = 0;
      while (back < LOOK && work(addDays(D, -(back + 1))).length) back++;
      while (fwd < LOOK && work(addDays(D, fwd + 1)).length) fwd++;
      var n = back + fwd + 1, more = back === LOOK || fwd === LOOK; // stopped looking: at least n
      if (n > R.maxStreak) out.push({ lvl: 'amber', t: (more ? 'More than ' + (n - 1) : n) + ' working days in a row without a day off (most ' + R.maxStreak + ')' });
    }
    return out;
  }
  function worst(list) { return list.some(function (w) { return w.lvl === 'red'; }) ? 'red' : list.length ? 'amber' : ''; }

  // ------------------------------------------------------------------ small helpers
  function el(tag, cls, html) { var x = document.createElement(tag); if (cls) x.className = cls; if (html != null) x.innerHTML = html; return x; }
  function modal(id, html, wide) {
    var sc = $(id);
    if (!sc) { sc = el('div', 'scrim'); sc.id = id; document.body.appendChild(sc); }
    sc.innerHTML = '<div class="modal' + (wide ? ' gd-wide' : ' sm') + '">' + html + '</div>';
    sc.classList.add('on');
    return sc;
  }
  function close(id) { var sc = $(id); if (sc) sc.classList.remove('on'); }
  function safely(fn) { try { fn(); } catch (e) { console.error('[duty-plus]', e); } }
  function staffById(id) { return S.staff.find(function (x) { return x.id === id; }) || null; }
  function chips(dep, list) {
    return list.slice().sort(function (a, b) { return toMin(a.start) - toMin(b.start); }).map(function (d) {
      var t = dep.tasks.find(function (x) { return x.name === d.task; }), c = t ? t.color : '#888';
      return '<span class="gd-chip" style="background:' + c + ';color:' + contrast(c) + '">' + esc(d.task) + ' ' + d.start + '–' + d.end + '</span>';
    }).join(' ');
  }

  // ------------------------------------------------------------------ the app's screens, drawn for the day
  var orig = {
    render: render, renderBoard: renderBoard, renderAreas: renderAreas, renderOff: renderOff, renderLegend: renderLegend,
    renderStats: renderStats, renderSummary: renderSummary, renderStaffList: renderStaffList, openDuty: openDuty,
    buildPrint: buildPrint, exportXlsx: exportXlsx, setView: setView
  };

  render = function () {
    if (view !== 'week') { orig.render(); safely(afterRender); return; }
    $('siteInput').value = S.config.site || '';
    safely(renderWeek);
    renderLegend(); renderStats(); renderDeptPills(); save();
    safely(afterRender);
  };
  renderBoard = function () { withDay(orig.renderBoard); safely(decorateBoard); };
  renderAreas = function () { withDay(orig.renderAreas); safely(decorateAreas); };
  renderLegend = function () { withDay(orig.renderLegend); };
  renderStats = function () { withDay(orig.renderStats); safely(decorateStats); };
  renderSummary = function () {
    withDay(orig.renderSummary);
    $('sumHint').textContent = 'Hours each person is on duty, split by task — ' + (state.day ? label(state.day, true) : 'standard day') + '.';
  };
  renderOff = function () { orig.renderOff(); safely(decorateOff); };
  renderStaffList = function () { orig.renderStaffList(); safely(decorateStaffList); };
  buildPrint = function (mode) {
    withDayAt(mode === 'all' ? ROOT.depts : [S], state.day, function () { orig.buildPrint(mode); });
    var what = state.day ? 'Roster for ' + label(state.day, true) : 'Standard day roster';
    document.querySelectorAll('#printRoot .pr-head .sub').forEach(function (x) { x.textContent = (x.textContent ? x.textContent + ' · ' : '') + what; });
  };
  /** The app's Excel export, for the day shown (the question is asked before anything is put in place). */
  exportXlsx = function () {
    var XL = window.XLSX;
    var cur = confirm('Export the CURRENT department only?\n\nOK = current department  (“' + S.name + '”)\nCancel = ALL departments in one file');
    var what = state.day ? '-' + state.day : '-Standard';
    withDayAt(cur ? [S] : ROOT.depts, state.day, function () {
      var wb = XL.utils.book_new();
      if (cur) buildDeptSheets(XL, wb, S, '');
      else ROOT.depts.forEach(function (d, i) { buildDeptSheets(XL, wb, d, (d.name || ('Dept' + (i + 1))) + ' '); });
      wb.Workbook = { CalcPr: { fullCalcOnLoad: true } };
      XL.writeFile(wb, (cur ? 'Duty-Roster-' + sanSheet(S.name) : 'Duty-Roster-AllDepartments') + what + '.xlsx');
    });
  };
  $('xlsxBtn').onclick = function () { exportXlsx(); }; // the app gave this button the old function itself
  setView = function (v) {
    orig.setView(v);
    $('gdWeek').style.display = v === 'week' ? '' : 'none';
    $('tabWeek').classList.toggle('on', v === 'week');
    if (v === 'week' && !state.day) { state.day = today(); render(); }
  };

  function afterRender() {
    var D = state.day, inWeek = view === 'week';
    document.body.classList.toggle('gd-edit', canEdit());
    $('gdDaybar').style.display = view === 'off' ? 'none' : '';
    $('gdStd').classList.toggle('on', !D);
    $('gdStd').style.display = inWeek ? 'none' : '';
    $('gdDate').value = D || '';
    $('gdDate').disabled = !D;
    var info = $('gdInfo');
    if (!D) { info.textContent = 'Every day that has no change of its own'; info.onclick = null; info.className = 'gd-info'; return; }
    var off = S.staff.filter(function (s) { return away(offOf(S, s, D)); }).length;
    var ch = changedPeople(S, D).length;
    info.innerHTML = esc(label(D, true)) + (D === today() ? ' · <b>today</b>' : '') + ' · ' + off + ' away' +
      (ch ? ' · ' + (canEdit() ? '<a href="#" id="gdUndoAll" title="Go back to the standard duties on this day">' + ch + ' changed</a>' : ch + ' changed') : '');
    var u = $('gdUndoAll');
    if (u) u.onclick = function (e) { e.preventDefault(); undoDay(null); };
  }

  // ------------------------------------------------------------------ timeline
  /** The duties the board draws for a person (same order and filters as the app's renderBoard). */
  function drawn(list) {
    var ws = winStart(), we = winEnd();
    return list.filter(function (d) {
      if (S.config.hidden[d.task]) return false;
      var m = dutyMins(d), x0 = Math.max(m.s, ws), x1 = Math.min(m.e, we);
      return !(x1 <= ws || x0 >= we);
    });
  }
  function blockBox(d) {
    var m = dutyMins(d), ws = winStart(), we = winEnd(), x0 = Math.max(m.s, ws), x1 = Math.min(m.e, we);
    return { left: (x0 - ws) * pxPerMin(), width: Math.max((x1 - x0) * pxPerMin(), 14) };
  }
  /**
   * Who covers this duty on day D: someone with a duty ADDED for that day (not in their standard
   * duties) of the same task that spans the whole time. Their own normal shifts are not cover.
   */
  function coveredBy(s, d, D) {
    var a = dutyMins(d), one = function (x) { return x.task + '|' + x.start + '|' + x.end; };
    var who = S.staff.find(function (o) {
      if (o === s) return false;
      var std = new Set((o.duties || []).map(one));
      return workDuties(S, o, D).some(function (x) { var b = dutyMins(x); return x.task === d.task && b.s <= a.s && b.e >= a.e && !std.has(one(x)); });
    });
    return who || null;
  }

  function decorateBoard() {
    var lanes = document.querySelectorAll('#lanes > .lane');
    if (lanes.length !== S.staff.length) return;
    var D = state.day, edit = canEdit();
    if (D !== today()) document.querySelectorAll('#rulerTrack .nowflag, #rulerTrack .tick.now').forEach(function (x) { x.remove(); });
    S.staff.forEach(function (s, i) {
      var lane = lanes[i], nc = lane.querySelector('.namecell'), tr = lane.querySelector('.track');
      lane.dataset.staff = s.id;
      var mine = workDuties(S, s, D), blks = tr.querySelectorAll('.blk'), vis = drawn(mine);
      var warns = checks(S, s, D), clash = new Set();
      warns.forEach(function (w) { (w.ids || []).forEach(function (id) { clash.add(id); }); });
      if (blks.length === vis.length) vis.forEach(function (d, k) {
        blks[k].dataset.duty = d.id; blks[k].dataset.staff = s.id;
        if (clash.has(d.id)) blks[k].classList.add('gd-clash');
      });

      var tags = [], o = offOf(S, s, D), p = personOf(s);
      if (o) tags.push('<span class="gd-tag gd-' + o.code + '" title="' + esc(o.text) + '">' + ({ OFF: 'OFF', LV: 'LEAVE', LEFT: 'LEFT', HALF: '½ OFF' })[o.code] + '</span>');
      if (D && changeOf(S, s, D)) tags.push('<button type="button" class="gd-tag gd-changed" data-gdundo="' + s.id + '" title="Duties changed for this day only' + (edit ? ' — click to go back to the standard duties' : '') + '">changed' + (edit ? ' ↺' : '') + '</button>');
      if (warns.length) tags.push('<button type="button" class="gd-tag gd-w-' + worst(warns) + '" data-gdwarn="' + s.id + '" title="' + esc(warns.map(function (w) { return w.t; }).join('\n')) + '">⚠ ' + warns.length + '</button>');
      if (state.mp.has && !p) tags.push('<span class="gd-tag gd-nolink" title="No matching employee number in Manpower">not in Manpower</span>');
      var planned = D ? dayDuties(S, s, D) : [];
      if (away(o) && planned.length && edit) tags.push('<button type="button" class="gd-tag gd-cover" data-gdcover="' + s.id + '">Find cover</button>');
      var nm = nc.querySelector('.nmwrap'), pos = nc.querySelector('.pos');
      var sub = el('span', 'gd-sub', (s.position ? '<span class="gd-pos">' + esc(s.position) + '</span>' : '') + tags.join(''));
      if (pos) pos.remove();
      if (sub.innerHTML) nm.appendChild(sub);

      if (edit) {
        var rb = nc.querySelector('.rowbtns');
        if (rb) { var cp = el('button', null, '⧉'); cp.type = 'button'; cp.title = 'Copy these duties to other people'; cp.dataset.gdcopy = s.id; rb.insertBefore(cp, rb.lastChild); }
      }
      if (away(o)) {
        lane.classList.add('gd-away');
        drawn(planned).forEach(function (d) {
          var bx = blockBox(d), g = el('div', 'blk gd-ghost'), by = coveredBy(s, d, D);
          g.style.left = bx.left + 'px'; g.style.width = bx.width + 'px';
          g.innerHTML = '<span class="bt">' + esc(d.task) + '</span><span class="bh mono">' + d.start + '–' + d.end + (by ? ' · covered by ' + esc(by.name) : ' · not covered') + '</span>';
          if (by) g.classList.add('gd-covered');
          tr.appendChild(g);
        });
        tr.appendChild(el('div', 'gd-awaylbl', esc(o.text)));
      }
    });
  }

  function decorateStats() {
    var D = state.day, n = 0, warnPeople = 0;
    S.staff.forEach(function (s) {
      if (away(offOf(S, s, D))) n++;
      if (checks(S, s, D).length) warnPeople++;
    });
    $('gdStAway').textContent = D ? n : '—';
    var w = $('gdStWarn');
    w.textContent = warnPeople;
    w.parentNode.classList.toggle('gd-hot', warnPeople > 0);
  }

  function decorateAreas() {
    var D = state.day, g = $('areaGrid');
    if (!D || !g) return;
    var aw = S.staff.map(function (s) { return [s, offOf(S, s, D)]; }).filter(function (x) { return away(x[1]); });
    if (!aw.length) return;
    var card = el('div', 'zonecard gd-awaycard', '<div class="zonehead"><span>Away on this day</span><span class="zc">' + aw.length + '</span></div><div class="zonebody">' +
      aw.map(function (x) { return '<div class="assignrow"><div style="flex:1;min-width:0"><div class="an">' + esc(x[0].name) + '</div><div class="apos">' + esc(x[1].text) + '</div></div></div>'; }).join('') + '</div>');
    g.insertBefore(card, g.firstChild);
  }

  // lane buttons
  $('lanes').addEventListener('click', function (e) {
    var b = e.target.closest('[data-gdundo],[data-gdwarn],[data-gdcover],[data-gdcopy]');
    if (!b) return;
    e.stopPropagation();
    if (b.dataset.gdundo) undoDay(b.dataset.gdundo);
    else if (b.dataset.gdwarn) showWarnings(b.dataset.gdwarn);
    else if (b.dataset.gdcover) openCover(b.dataset.gdcover);
    else if (b.dataset.gdcopy) openCopy(b.dataset.gdcopy);
  }, true);

  function undoDay(staffId) {
    var D = state.day;
    if (!D || !canEdit()) return;
    var list = staffId ? [staffById(staffId)].filter(Boolean) : changedPeople(S, D);
    if (!list.length) return;
    var who = list.length === 1 ? list[0].name : list.length + ' people';
    if (!confirm('Go back to the standard duties for ' + who + ' on ' + label(D, true) + '?\n\nThe changes made for this day are removed.')) return;
    list.forEach(function (s) { if (S.changes && S.changes[D]) delete S.changes[D][s.id]; });
    tidy(S, D);
    render();
  }

  function showWarnings(staffId) {
    var D = state.day, rows = [];
    S.staff.forEach(function (s) {
      if (staffId && s.id !== staffId) return;
      var w = checks(S, s, D);
      if (w.length) rows.push('<div class="gd-wrow"><b>' + esc(s.name) + '</b>' + w.map(function (x) { return '<div class="gd-w gd-w-' + x.lvl + '">' + esc(x.t) + '</div>'; }).join('') + '</div>');
    });
    var R = rulesOf(S);
    modal('gdWarnScrim', '<h3>Warnings — ' + esc(D ? label(D, true) : 'standard day') + '</h3>' +
      '<p class="hint">Limits of “' + esc(S.name) + '”: normal ' + R.normalDay + ' h a day, most ' + R.maxDay + ' h a day, ' + R.normalWeek + ' h a week, ' + R.minRest + ' h rest, ' + R.maxStreak + ' days in a row. Change them with <b>Rules</b>.</p>' +
      '<div class="gd-wlist">' + (rows.join('') || '<div class="empty">No warnings.</div>') + '</div>' +
      '<div class="mact"><button class="btn-signal" id="gdWarnClose">Close</button></div>', true);
    $('gdWarnClose').onclick = function () { close('gdWarnScrim'); };
  }

  // ------------------------------------------------------------------ add / edit a duty
  var editing = null; // {staffId, dutyId, day}
  (function addScopeToDutyWindow() {
    var frm = document.querySelector('#dutyScrim .frm');
    frm.appendChild(el('div', 'gd-scope', '<div class="gd-scopeopts" id="gdScopeOpts"><label><input type="radio" name="gdScope" value="day"> <span id="gdScopeDay">Only this day</span></label>' +
      '<label><input type="radio" name="gdScope" value="std"> Every day (standard roster)</label></div><div class="gd-scopenote" id="gdScopeNote"></div>'));
    frm.appendChild(el('div', 'gd-mwarn', '')).id = 'gdDutyWarn';
    ['fStaff', 'fTask', 'fStart', 'fEnd'].forEach(function (id) { $(id).addEventListener('input', dutyWarnings); $(id).addEventListener('change', dutyWarnings); });
    document.querySelectorAll('input[name=gdScope]').forEach(function (r) { r.addEventListener('change', dutyWarnings); });
    $('dutySave').onclick = saveDuty;
    $('dutyDel').onclick = deleteDuty;
  })();
  function scopeIsDay() { var r = document.querySelector('input[name=gdScope]:checked'); return !!state.day && (!r || r.value === 'day'); }

  openDuty = function (staffId, dutyId, presetStart) {
    var D = state.day;
    if (!dutyId && !canEdit()) return; // view only: nothing to add
    if (!S.tasks.length) { alert('Add a task first (Tasks button).'); return; }
    var s = staffById(staffId);
    if (!dutyId && !presetStart && s && away(offOf(S, s, D))) s = S.staff.find(function (x) { return !away(offOf(S, x, D)); }) || s; // "+ Add duty": first person at work
    if (!s) { alert('Add staff first (Staff button).'); return; }
    var o = offOf(S, s, D);
    if (!dutyId && away(o)) { alert(s.name + ' is away on ' + label(D, true) + ': ' + o.text + '.' + (o.from === 'roster' ? '\n\nChange it on the Off days page first.' : '')); return; }
    var d = dutyId ? dayDuties(S, s, D).find(function (x) { return x.id === dutyId; }) : null;
    if (dutyId && !d) { render(); return; } // changed meanwhile
    fillSelects();
    editing = { staffId: s.id, dutyId: dutyId || null, day: D };
    $('dutyTitle').textContent = (dutyId ? 'Edit duty' : 'Add duty') + (D ? ' — ' + label(D) : ' — standard day');
    $('dutyDel').style.display = dutyId && canEdit() ? 'block' : 'none';
    $('dutySave').style.display = canEdit() ? '' : 'none';
    $('fStaff').value = s.id;
    if (d) { $('fTask').value = d.task; $('fStart').value = d.start; $('fEnd').value = d.end; }
    else { var ps = presetStart || toHHMM(winStart()); $('fStart').value = ps; $('fEnd').value = toHHMM(toMin(ps) + 60); $('fTask').value = S.tasks[0].name; }
    var hasChange = !!(D && changeOf(S, s, D));
    $('gdScopeOpts').style.display = D ? '' : 'none';
    $('gdScopeDay').textContent = 'Only ' + (D ? label(D, true) : '');
    document.querySelector('input[name=gdScope][value=day]').checked = true;
    document.querySelector('input[name=gdScope][value=std]').disabled = hasChange;
    $('gdScopeNote').textContent = !D ? 'Standard roster: used on every day that has no change of its own.'
      : hasChange ? s.name + ' already has a change on this day, so this edit is for this day only. Use “Standard day” to change the standard roster.' : '';
    updDur();
    dutyWarnings();
    $('dutyScrim').classList.add('on');
  };

  function dutyWarnings() {
    var box = $('gdDutyWarn');
    if (!editing) { box.innerHTML = ''; return; }
    var D = editing.day, s = staffById($('fStaff').value), start = $('fStart').value, end = $('fEnd').value;
    if (!s || !start || !end) { box.innerHTML = ''; return; }
    if (D && (editing.staffId !== s.id || !editing.dutyId) && away(offOf(S, s, D))) { box.innerHTML = '<div class="gd-w gd-w-red">' + esc(s.name) + ' is away on this day: ' + esc(offOf(S, s, D).text) + '</div>'; return; }
    var base = (scopeIsDay() ? dayDuties(S, s, D) : s.duties).filter(function (x) { return !(editing.dutyId && x.id === editing.dutyId); });
    var list = base.concat([{ id: '__new', task: $('fTask').value, start: start, end: end }]);
    var w = checks(S, s, scopeIsDay() ? D : null, list);
    if (start === end) w.unshift({ lvl: 'red', t: 'The start and end time are the same.' });
    box.innerHTML = w.map(function (x) { return '<div class="gd-w gd-w-' + x.lvl + '">' + esc(x.t) + '</div>'; }).join('');
  }

  /** Changes one duty (or adds it when dutyId is null). Returns a message when it cannot. */
  function changeDuty(c) {
    var src = staffById(c.srcId), tgt = staffById(c.tgtId), D = c.useDay ? state.day : null;
    if (!src || !tgt) return 'This person was removed meanwhile.';
    if (state.day && (src !== tgt || !c.dutyId) && away(offOf(S, tgt, state.day))) return tgt.name + ' is away on ' + label(state.day, true) + ': ' + offOf(S, tgt, state.day).text + '.';
    var listOf = function (x) { return D ? editableDay(x, D) : x.duties; };
    if (c.dutyId) {
      var sl = listOf(src), d = sl.find(function (x) { return x.id === c.dutyId; });
      if (!d) return 'This duty was changed by someone else meanwhile. Please check it again.';
      if (src !== tgt) {
        sl.splice(sl.indexOf(d), 1);
        var tl = listOf(tgt);
        tl.push({ id: tl.some(function (x) { return x.id === d.id; }) ? uid() : d.id, task: c.task, start: c.start, end: c.end });
      } else { d.task = c.task; d.start = c.start; d.end = c.end; }
    } else listOf(tgt).push({ id: uid(), task: c.task, start: c.start, end: c.end });
    if (D) tidy(S, D);
    return null;
  }

  function saveDuty() {
    if (!canEdit() || !editing) { close('dutyScrim'); return; }
    var start = $('fStart').value, end = $('fEnd').value;
    if (!start || !end) return;
    if (start === end) { alert('The start and end time are the same.'); return; }
    var problem = changeDuty({ srcId: editing.staffId, dutyId: editing.dutyId, tgtId: $('fStaff').value, task: $('fTask').value, start: start, end: end, useDay: scopeIsDay() });
    if (problem) { alert(problem); return; }
    close('dutyScrim');
    editing = null;
    render();
  }
  function deleteDuty() {
    if (!canEdit() || !editing || !editing.dutyId) return;
    var s = staffById(editing.staffId), D = scopeIsDay() ? state.day : null;
    if (s) {
      var list = D ? editableDay(s, D) : s.duties, i = list.findIndex(function (x) { return x.id === editing.dutyId; });
      if (i >= 0) list.splice(i, 1);
      if (D) tidy(S, D);
    }
    close('dutyScrim');
    editing = null;
    render();
  }

  // ------------------------------------------------------------------ day bar, week tab, extra controls
  (function addControls() {
    var tabs = document.querySelector('header .tabs');
    var wk = el('button', 'tab', 'Week'); wk.id = 'tabWeek'; wk.type = 'button';
    $('tabBoard').after(wk);
    wk.onclick = function () { setView('week'); };
    var bar = el('div', 'gd-daybar', '<button type="button" id="gdStd" class="gd-std" title="The roster used on every day without a change of its own">Standard day</button>' +
      '<button type="button" id="gdPrev" title="Previous">◀</button><input type="date" id="gdDate" class="mono" aria-label="Day"><button type="button" id="gdNext" title="Next">▶</button>' +
      '<button type="button" id="gdToday">Today</button><span class="gd-info" id="gdInfo"></span>');
    bar.id = 'gdDaybar';
    tabs.after(bar);
    var step = function (n) { state.day = addDays(state.day || today(), view === 'week' ? n * 7 : n); render(); };
    $('gdPrev').onclick = function () { step(-1); };
    $('gdNext').onclick = function () { step(1); };
    $('gdToday').onclick = function () { state.day = today(); render(); };
    $('gdStd').onclick = function () { state.day = state.day ? null : today(); render(); };
    $('gdDate').onchange = function () { if (/^\d{4}-\d{2}-\d{2}$/.test(this.value)) { state.day = this.value; render(); } };

    var rules = el('button', 'btn-ghost', 'Rules'); rules.id = 'gdRulesBtn'; rules.type = 'button';
    $('tasksBtn').after(rules);
    rules.onclick = openRules;

    var week = el('div', 'gd-weekwrap'); week.id = 'gdWeek'; week.style.display = 'none';
    $('stage').appendChild(week);
    week.addEventListener('click', function (e) {
      var c = e.target.closest('[data-gdday]');
      if (!c) return;
      state.day = c.dataset.gdday;
      setView('board');
    });

    var mini = document.querySelector('#side .mini');
    mini.appendChild(el('div', 'stat', '<span>Away on this day</span><b id="gdStAway">—</b>'));
    var ws = el('div', 'stat gd-statlink', '<span>People with warnings</span><b id="gdStWarn">0</b>');
    ws.title = 'Show the warnings';
    ws.onclick = function () { showWarnings(null); };
    mini.appendChild(ws);

    var offbar = document.querySelector('#offwrap .offbar');
    var rep = el('button', 'btn-ghost', 'Repeat last month’s weekly days off'); rep.type = 'button'; rep.id = 'gdRepeatOff';
    offbar.insertBefore(rep, $('offSummary'));
    rep.onclick = repeatWeeklyOff;

    var hdr = document.querySelector('#staffScrim .staffhdr');
    var mp = el('div', 'gd-mpbar', '<span id="gdMpInfo"></span><span class="gd-mpbtns"><button type="button" class="btn-ghost" id="gdMpAdd">+ Add from Manpower</button>' +
      '<button type="button" class="btn-ghost" id="gdMpSync">Update details from Manpower</button></span>');
    hdr.parentNode.insertBefore(mp, hdr);
    $('gdMpAdd').onclick = openPicker;
    $('gdMpSync').onclick = syncFromManpower;
  })();

  // ------------------------------------------------------------------ week view
  function renderWeek() {
    var D = state.day || today(), w0 = weekStart(D), days = [], t = today(), R = rulesOf(S);
    for (var k = 0; k < 7; k++) days.push(addDays(w0, k));
    var h = '<div class="gd-weekbar"><b>' + esc(S.name) + ' — week of ' + esc(label(days[0])) + ' to ' + esc(label(days[6])) + '</b>' +
      '<span class="gd-legend"><span class="gd-k gd-OFF">OFF</span><span class="gd-k gd-LV">LEAVE</span><span class="gd-k gd-changed">changed for the day</span>' +
      '<span class="gd-k gd-w-red">warning</span> Click a day to open it on the timeline.</span></div>';
    h += '<div class="gd-weekscroll"><table class="gd-week"><thead><tr><th class="gd-wname">Staff</th>';
    days.forEach(function (x) { h += '<th class="' + (x === t ? 'gd-today' : '') + (x === state.day ? ' gd-sel' : '') + '" data-gdday="' + x + '">' + esc(label(x)) + '</th>'; });
    h += '<th>Week</th></tr></thead><tbody>';
    var dayTot = days.map(function () { return { people: 0, hours: 0 }; });
    S.staff.forEach(function (s) {
      var week = 0;
      h += '<tr><td class="gd-wname"><b>' + esc(s.name) + '</b>' + (s.position ? '<small>' + esc(s.position) + '</small>' : '') + '</td>';
      days.forEach(function (x, i) {
        var o = offOf(S, s, x), list = workDuties(S, s, x), hrs = hoursOf(list), w = checks(S, s, x);
        week += hrs;
        if (list.length) { dayTot[i].people++; dayTot[i].hours += hrs; }
        var cls = ['gd-cell'];
        if (away(o)) cls.push('gd-' + o.code);
        if (changeOf(S, s, x)) cls.push('gd-changed');
        if (w.length) cls.push('gd-w-' + worst(w));
        var body = away(o) ? '<span class="gd-offlbl">' + ({ OFF: 'OFF', LV: 'LEAVE', LEFT: 'LEFT' })[o.code] + '</span>'
          : (o && o.code === 'HALF' ? '<span class="gd-tag gd-HALF">½ OFF</span> ' : '') + (chips(S, list) || '<span class="gd-none">—</span>') + (hrs ? '<div class="gd-hrs">' + fmtH(hrs) + '</div>' : '');
        var tip = (o ? o.text + '\n' : '') + w.map(function (z) { return '⚠ ' + z.t; }).join('\n');
        h += '<td class="' + cls.join(' ') + '" data-gdday="' + x + '" title="' + esc(tip) + '">' + body + '</td>';
      });
      h += '<td class="gd-wtot' + (R.normalWeek && week > R.normalWeek ? ' gd-over' : '') + '">' + fmtH(week) + '</td></tr>';
    });
    h += '</tbody><tfoot><tr><td class="gd-wname">On duty</td>' + dayTot.map(function (x) { return '<td>' + x.people + ' people · ' + fmtH(x.hours) + '</td>'; }).join('') + '<td></td></tr>';
    h += '<tr><td class="gd-wname">Not covered</td>' + days.map(function (x) {
      var c = withDayAt([S], x, function () { return deptCoverage(S); }), gh = c.gaps * S.config.snap / 60;
      return '<td class="' + (gh ? 'gd-gap' : '') + '">' + (gh ? fmtH(gh) : '—') + '</td>';
    }).join('') + '<td></td></tr></tfoot></table></div>';
    if (!S.staff.length) h = '<div class="empty">No staff yet — use “Staff” to add people.</div>';
    $('gdWeek').innerHTML = h;
  }

  // ------------------------------------------------------------------ drag and resize on the timeline
  var drag = null;
  $('lanes').addEventListener('pointerdown', function (e) {
    var b = e.target.closest('.blk');
    if (!b || e.button !== 0 || b.classList.contains('gd-ghost') || !b.dataset.duty || !canEdit()) return;
    var r = b.getBoundingClientRect();
    var mode = e.clientX - r.left < 7 ? 'start' : r.right - e.clientX < 7 ? 'end' : 'move';
    drag = { b: b, mode: mode, x0: e.clientX, y0: e.clientY, left: b.offsetLeft, width: b.offsetWidth, moved: false, lane: b.closest('.lane'), target: b.closest('.lane'), delta: 0 };
    try { b.setPointerCapture(e.pointerId); } catch (err) { /* old browser */ }
  });
  document.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.moved && Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
    drag.moved = true;
    var b = drag.b, step = S.config.snap * pxPerMin();
    var sdx = Math.round(dx / step) * step;
    drag.delta = Math.round(sdx / pxPerMin());
    b.classList.add('gd-dragging');
    if (drag.mode === 'move') {
      b.style.left = (drag.left + sdx) + 'px';
      var under = document.elementFromPoint(e.clientX, e.clientY), lane = under && under.closest('#lanes > .lane');
      if (lane) drag.target = lane;
      document.querySelectorAll('.gd-droplane').forEach(function (x) { x.classList.remove('gd-droplane'); });
      if (drag.target !== drag.lane) drag.target.classList.add('gd-droplane');
      b.style.transform = 'translateY(' + (drag.target.offsetTop - drag.lane.offsetTop) + 'px)';
    } else if (drag.mode === 'end') {
      b.style.width = Math.max(step, drag.width + sdx) + 'px';
    } else {
      var nw = drag.width - sdx;
      if (nw >= step) { b.style.left = (drag.left + sdx) + 'px'; b.style.width = nw + 'px'; }
    }
    var t = newTimes(drag), tip = $('tip');
    if (t) {
      tip.innerHTML = '<div class="h">' + t.start + '–' + t.end + '</div>' + (drag.target !== drag.lane ? '<div class="r"><span>to ' + esc((staffById(drag.target.dataset.staff) || {}).name || '') + '</span></div>' : '');
      tip.style.display = 'block'; tip.style.left = (e.clientX + 14) + 'px'; tip.style.top = (e.clientY - 44) + 'px';
    }
  });
  /** The duty being dragged and its new start and end (from its real times, not the drawn block). */
  function newTimes(dg) {
    var s = staffById(dg.b.dataset.staff), d = s && dayDuties(S, s, state.day).find(function (x) { return x.id === dg.b.dataset.duty; });
    if (!d) return null;
    var a = toMin(d.start), len = dur(d), snap = S.config.snap, k = dg.delta;
    if (dg.mode === 'move') return { d: d, start: toHHMM(a + k), end: toHHMM(a + len + k) };
    if (dg.mode === 'end') return { d: d, start: d.start, end: toHHMM(a + Math.max(snap, len + k)) };
    k = Math.min(k, len - snap);
    return { d: d, start: toHHMM(a + k), end: d.end };
  }
  document.addEventListener('pointerup', function () {
    if (!drag) return;
    var dg = drag;
    drag = null;
    $('tip').style.display = 'none';
    document.querySelectorAll('.gd-droplane').forEach(function (x) { x.classList.remove('gd-droplane'); });
    if (!dg.moved) return; // a click: the app opens the duty
    var stop = function (ev) { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener('click', stop, true);
    setTimeout(function () { window.removeEventListener('click', stop, true); }, 0);
    var t = newTimes(dg);
    if (!t) { render(); return; }
    var problem = changeDuty({ srcId: dg.b.dataset.staff, dutyId: t.d.id, tgtId: dg.target.dataset.staff || dg.b.dataset.staff, task: t.d.task, start: t.start, end: t.end, useDay: !!state.day });
    if (problem) alert(problem);
    render();
  });

  // ------------------------------------------------------------------ copy a person's duties to others
  function openCopy(staffId) {
    var D = state.day, src = staffById(staffId);
    if (!src || !canEdit()) return;
    var list = D ? dayDuties(S, src, D) : src.duties;
    if (!list.length) { alert(src.name + ' has no duties to copy.'); return; }
    var others = S.staff.filter(function (x) { return x !== src; });
    var rows = others.map(function (x) {
      var o = offOf(S, x, D);
      return '<label class="gd-pick' + (away(o) ? ' gd-dis' : '') + '"><input type="checkbox" value="' + x.id + '"' + (away(o) ? ' disabled' : '') + '> <b>' + esc(x.name) + '</b>' +
        '<small>' + (away(o) ? esc(o.text) : (workDuties(S, x, D).length ? chips(S, workDuties(S, x, D)) : 'no duties')) + '</small></label>';
    }).join('');
    var sc = modal('gdCopyScrim', '<h3>Copy ' + esc(src.name) + '’s duties</h3>' +
      '<p class="hint">' + chips(S, list) + '<br>The people you tick get exactly these duties ' + (D ? '<b>on ' + esc(label(D, true)) + ' only</b>' : '<b>in the standard roster</b>') + '; their own duties ' + (D ? 'on that day ' : '') + 'are replaced.</p>' +
      '<div class="gd-picklist">' + (rows || '<div class="empty">No one else in this department.</div>') + '</div>' +
      '<div class="mact"><button class="btn-ghost" id="gdCopyCancel">Cancel</button><button class="btn-signal" id="gdCopyOk">Copy</button></div>', true);
    $('gdCopyCancel').onclick = function () { close('gdCopyScrim'); };
    $('gdCopyOk').onclick = function () {
      var ids = Array.prototype.map.call(sc.querySelectorAll('input:checked'), function (x) { return x.value; });
      if (!ids.length) { alert('Tick at least one person.'); return; }
      ids.forEach(function (id) {
        var t = staffById(id);
        if (!t) return;
        var tl = D ? editableDay(t, D) : t.duties;
        tl.splice.apply(tl, [0, tl.length].concat(list.map(function (d) { return { id: uid(), task: d.task, start: d.start, end: d.end }; })));
      });
      if (D) tidy(S, D);
      close('gdCopyScrim');
      render();
    };
  }

  // ------------------------------------------------------------------ repeat last month's weekly days off
  function repeatWeeklyOff() {
    if (!canEdit()) return;
    var ym = S.config.offMonth, p = ym.split('-').map(Number), prev = ymOf(new Date(p[0], p[1] - 2, 1)), n = daysInMonth(ym), add = [], who = [];
    var WEEK = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
    S.staff.forEach(function (s) {
      var count = [0, 0, 0, 0, 0, 0, 0], d;
      for (d = 1; d <= daysInMonth(prev); d++) if ((s.off || {})[dateStr(prev, d)] === 'OFF') count[weekdayOf(prev, d)]++;
      var wds = count.map(function (c, i) { return c >= 2 ? i : -1; }).filter(function (i) { return i >= 0; });
      if (!wds.length) return;
      var mine = 0, p = personOf(s);
      for (d = 1; d <= n; d++) {
        var D = dateStr(ym, d);
        if (wds.indexOf(weekdayOf(ym, d)) < 0 || (s.off || {})[D]) continue;
        if (vacationOn(p, D) || goneOn(p, D)) continue; // away anyway (Manpower)
        add.push([s, D]); mine++;
      }
      if (mine) who.push(s.name + ' (' + wds.map(function (i) { return WEEK[i]; }).join(', ') + ')');
    });
    if (!add.length) { alert('Nothing to add.\n\nNobody had a weekly day off in ' + monthLabel(prev) + ' (the same weekday off at least twice), or those days are already filled in ' + monthLabel(ym) + '.'); return; }
    if (!confirm('Add ' + add.length + ' days off in ' + monthLabel(ym) + '?\n\n' + who.slice(0, 15).join('\n') + (who.length > 15 ? '\n… and ' + (who.length - 15) + ' more' : '') +
      '\n\nDays that are already marked (off, half, leave) and Manpower vacations are not changed.')) return;
    add.forEach(function (x) { if (!x[0].off) x[0].off = {}; x[0].off[x[1]] = 'OFF'; });
    renderOff();
    save();
  }

  // ------------------------------------------------------------------ find cover
  function openCover(staffId) {
    var D = state.day, s = staffById(staffId);
    if (!D || !s || !canEdit()) return;
    var o = offOf(S, s, D), need = dayDuties(S, s, D).slice().sort(function (a, b) { return toMin(a.start) - toMin(b.start); });
    var weekHours = function (x) { var w0 = weekStart(D), t = 0; for (var k = 0; k < 7; k++) t += hoursOf(workDuties(S, x, addDays(w0, k))); return t; };
    var html = '<h3>Find cover for ' + esc(s.name) + ' — ' + esc(label(D, true)) + '</h3><p class="hint">' + esc(o ? o.text : '') +
      '. People shown are at work that day and free at that time; fewest hours this week first. Assigning adds the duty for this day only.</p>';
    need.forEach(function (d, i) {
      var by = coveredBy(s, d, D);
      var cands = S.staff.filter(function (x) {
        if (x === s || away(offOf(S, x, D))) return false;
        var a = dutyMins(d);
        return !workDuties(S, x, D).some(function (y) { var b = dutyMins(y); return b.s < a.e && a.s < b.e; });
      }).map(function (x) {
        var list = workDuties(S, x, D).concat([{ id: '__c', task: d.task, start: d.start, end: d.end }]);
        return { x: x, w: checks(S, x, D, list), day: hoursOf(list), week: weekHours(x) + dur(d) / 60 };
      }).sort(function (a, b) { return (a.w.length ? 1 : 0) - (b.w.length ? 1 : 0) || a.week - b.week; }).slice(0, 8);
      html += '<div class="gd-need"><div class="gd-needhd">' + chips(S, [d]) + (by ? ' <span class="gd-ok">covered by ' + esc(by.name) + '</span>' : '') + '</div>';
      html += cands.length ? cands.map(function (c) {
        return '<div class="gd-cand"><div><b>' + esc(c.x.name) + '</b><small>' + fmtH(c.day) + ' that day · ' + fmtH(c.week) + ' this week</small>' +
          c.w.map(function (w) { return '<div class="gd-w gd-w-' + w.lvl + '">' + esc(w.t) + '</div>'; }).join('') + '</div>' +
          '<button type="button" class="btn-signal" data-gdassign="' + i + '|' + c.x.id + '">Assign</button></div>';
      }).join('') : '<div class="empty">Nobody at work is free at this time.</div>';
      html += '</div>';
    });
    var sc = modal('gdCoverScrim', html + '<div class="mact"><button class="btn-ghost" id="gdCoverClose">Close</button></div>', true);
    $('gdCoverClose').onclick = function () { close('gdCoverScrim'); };
    sc.querySelectorAll('[data-gdassign]').forEach(function (b) {
      b.onclick = function () {
        var parts = b.dataset.gdassign.split('|'), d = need[Number(parts[0])], t = staffById(parts[1]);
        if (!d || !t) return;
        var problem = changeDuty({ srcId: t.id, dutyId: null, tgtId: t.id, task: d.task, start: d.start, end: d.end, useDay: true });
        if (problem) { alert(problem); return; }
        render();
        openCover(staffId); // shows the duty as covered
      };
    });
  }

  // ------------------------------------------------------------------ rules window
  function openRules() {
    var R = rulesOf(S), edit = canEdit();
    var rows = Object.keys(RULES).map(function (k) {
      return '<div class="gd-rule"><label for="gdR_' + k + '">' + RULE_TEXT[k][0] + '<small>' + RULE_TEXT[k][1] + '</small></label>' +
        '<input class="in mono" type="number" min="0" max="' + (k === 'normalWeek' ? 168 : k === 'maxStreak' ? 31 : 24) + '" step="' + (k === 'maxStreak' ? 1 : 0.5) + '" id="gdR_' + k + '" value="' + R[k] + '"' + (edit ? '' : ' disabled') + '></div>';
    }).join('');
    modal('gdRulesScrim', '<h3>Rules — ' + esc(S.name) + '</h3><p class="hint">The board warns when a roster breaks these limits. It only warns: it never stops a change. Set 0 to stop checking one. These are the company’s own limits; check them against your contracts.</p>' +
      '<div class="frm">' + rows + '</div><div class="mact"><button class="btn-ghost" id="gdRulesCancel">' + (edit ? 'Cancel' : 'Close') + '</button>' +
      (edit ? '<button class="btn-ghost" id="gdRulesReset">Defaults</button><button class="btn-signal" id="gdRulesOk">Save</button>' : '') + '</div>');
    $('gdRulesCancel').onclick = function () { close('gdRulesScrim'); };
    if (!edit) return;
    $('gdRulesReset').onclick = function () { Object.keys(RULES).forEach(function (k) { $('gdR_' + k).value = RULES[k]; }); };
    $('gdRulesOk').onclick = function () {
      var r = {};
      for (var k in RULES) {
        var v = Number($('gdR_' + k).value);
        if (!Number.isFinite(v) || v < 0) { alert(RULE_TEXT[k][0] + ': enter 0 or more.'); return; }
        r[k] = v;
      }
      if (r.maxDay && r.normalDay && r.maxDay < r.normalDay) { alert('“Most hours a day” cannot be less than “Normal hours a day”.'); return; }
      S.rules = r;
      close('gdRulesScrim');
      render();
    };
  }

  // ------------------------------------------------------------------ Manpower in the staff window and the Off days page
  function decorateStaffList() {
    var info = $('gdMpInfo'), rows = document.querySelectorAll('#staffList .staffrow'), edit = canEdit();
    $('gdMpAdd').style.display = edit && state.mp.has ? '' : 'none';
    $('gdMpSync').style.display = edit && state.mp.has ? '' : 'none';
    if (!state.mp.has) { info.textContent = 'No Manpower data for this camp, so people cannot be linked.'; return; }
    var linked = 0;
    S.staff.forEach(function (s, i) {
      var p = personOf(s), r = rows[i];
      if (p) linked++;
      if (!r) return;
      var idx = r.querySelector('.sidx');
      idx.classList.toggle('gd-linked', !!p);
      idx.title = p ? 'Linked to Manpower: ' + p.name + ' (' + p.empNo + ')' + (p.dept ? ', ' + p.dept : '') : 'Not in Manpower (no matching employee number)';
    });
    info.textContent = linked + ' of ' + S.staff.length + ' linked to Manpower by employee number';
  }

  function openPicker() {
    if (!canEdit() || !state.mp.has) return;
    var here = new Set(S.staff.map(function (s) { return String(s.empNo || '').trim(); }).filter(Boolean));
    var elsewhere = new Map();
    ROOT.depts.forEach(function (d) { if (d !== S) d.staff.forEach(function (s) { var n = String(s.empNo || '').trim(); if (n) elsewhere.set(n, d.name); }); });
    var depts = Array.from(new Set(state.mp.list.map(function (p) { return p.dept; }).filter(Boolean))).sort();
    var guess = depts.find(function (d) { return d.toLowerCase() === String(S.name).toLowerCase(); }) || '';
    var sc = modal('gdPickScrim', '<h3>Add staff from Manpower</h3><p class="hint">Tick the people to add to “' + esc(S.name) + '”. Their employee number links them, so vacations and departures show on the board.</p>' +
      '<div class="gd-pickbar"><input class="in" id="gdPickQ" placeholder="Search name, number or position"><select class="in" id="gdPickDept"><option value="">All departments</option>' +
      depts.map(function (d) { return '<option' + (d === guess ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('') + '</select></div>' +
      '<div class="gd-pickall"><label><input type="checkbox" id="gdPickAll"> <b>Select all</b> <span id="gdPickAllN"></span></label>' +
        '<button type="button" class="btn-ghost" id="gdPickNone">Clear</button></div>' +
      '<div class="gd-picklist" id="gdPickList"></div><div class="mact"><button class="btn-ghost" id="gdPickCancel">Cancel</button><button class="btn-signal" id="gdPickOk">Add</button></div>', true);
    var picked = new Set(), shown = [];
    /** People "Select all" can tick: the ones shown that are not here already. */
    function free(list) { return list.filter(function (p) { return !(p.empNo && here.has(p.empNo)); }); }
    function count() {
      $('gdPickOk').textContent = picked.size ? 'Add ' + picked.size : 'Add';
      var f = free(shown), on = f.filter(function (p) { return picked.has(String(p.id)); }).length, all = $('gdPickAll');
      all.checked = f.length > 0 && on === f.length;
      all.indeterminate = on > 0 && on < f.length;
      all.disabled = !f.length;
      $('gdPickAllN').textContent = '(' + f.length + ' shown' + (picked.size ? ' · ' + picked.size + ' ticked' : '') + ')';
    }
    function draw() {
      var q = $('gdPickQ').value.trim().toLowerCase(), dep = $('gdPickDept').value;
      var list = state.mp.list.filter(function (p) {
        if (p.leaving && p.leaving.gone) return false;
        if (dep && p.dept !== dep) return false;
        return !q || (p.name + ' ' + p.empNo + ' ' + p.position).toLowerCase().indexOf(q) >= 0;
      });
      shown = list.slice(0, 400);
      $('gdPickList').innerHTML = shown.map(function (p) {
        var isHere = p.empNo && here.has(p.empNo), notes = [];
        if (p.dept) notes.push(esc(p.dept));
        if (p.position) notes.push(esc(p.position));
        if (elsewhere.has(p.empNo)) notes.push('also in ' + esc(elsewhere.get(p.empNo)));
        if (p.vacation && p.vacation.state !== 'none') notes.push('vacation ' + esc(label(p.vacation.start)) + (p.vacation.end ? '–' + esc(label(p.vacation.end)) : ''));
        if (p.leaving) notes.push('<span class="gd-warnc">' + esc(leavingText(p.leaving)) + '</span>');
        if (!p.empNo) notes.push('<span class="gd-warnc">no employee number: will not be linked</span>');
        return '<label class="gd-pick' + (isHere ? ' gd-dis' : '') + '"><input type="checkbox" data-id="' + esc(p.id) + '"' + (isHere ? ' disabled checked' : picked.has(String(p.id)) ? ' checked' : '') + '> <b>' + esc(p.name) + '</b>' +
          (p.empNo ? ' <span class="mono gd-emp">' + esc(p.empNo) + '</span>' : '') + (isHere ? ' <i>already here</i>' : '') + '<small>' + notes.join(' · ') + '</small></label>';
      }).join('') || '<div class="empty">Nobody found.</div>';
      count();
    }
    $('gdPickQ').oninput = draw; $('gdPickDept').onchange = draw;
    $('gdPickList').addEventListener('change', function (e) {
      var id = e.target.dataset.id;
      if (!id) return;
      if (e.target.checked) picked.add(id); else picked.delete(id);
      count();
    });
    $('gdPickAll').onchange = function () {
      var on = this.checked;
      free(shown).forEach(function (p) { if (on) picked.add(String(p.id)); else picked.delete(String(p.id)); });
      draw();
    };
    $('gdPickNone').onclick = function () { picked.clear(); draw(); };
    $('gdPickCancel').onclick = function () { close('gdPickScrim'); };
    $('gdPickOk').onclick = function () {
      if (!picked.size) { alert('Tick at least one person.'); return; }
      state.mp.list.forEach(function (p) {
        if (!picked.has(String(p.id)) || (p.empNo && here.has(p.empNo))) return;
        S.staff.push({ id: uid(), name: p.name, position: p.position, empNo: p.empNo, phone: p.phone, duties: [], off: {} });
      });
      close('gdPickScrim');
      renderStaffList();
      save();
    };
    sc.querySelector('#gdPickQ').focus();
    draw();
  }

  function syncFromManpower() {
    if (!canEdit()) return;
    var todo = [];
    S.staff.forEach(function (s) {
      var p = personOf(s);
      if (!p) return;
      var ch = {};
      ['name', 'position', 'phone'].forEach(function (k) { if (p[k] && p[k] !== (s[k] || '')) ch[k] = p[k]; });
      if (Object.keys(ch).length) todo.push([s, ch]);
    });
    if (!todo.length) { alert('Everyone who is linked already has the same name, position and phone as in Manpower.'); return; }
    var lines = todo.slice(0, 20).map(function (x) { return (x[0].name || '(no name)') + ': ' + Object.keys(x[1]).map(function (k) { return k + ' → ' + x[1][k]; }).join(', '); });
    if (!confirm('Update ' + todo.length + ' people with their details from Manpower?\n\n' + lines.join('\n') + (todo.length > 20 ? '\n…' : ''))) return;
    todo.forEach(function (x) { Object.assign(x[0], x[1]); });
    renderStaffList();
    save();
  }

  /** Off days page: Manpower vacations and departures are shown in the days nobody filled in. */
  function decorateOff() {
    if (!state.mp.has) return;
    var extra = 0;
    document.querySelectorAll('#offgrid td.offcell').forEach(function (c) {
      var s = staffById(c.dataset.s), D = c.dataset.d;
      if (!s || (s.off && s.off[D] && s.off[D] !== 'W')) return;
      var p = personOf(s), gone = goneOn(p, D), vac = !gone && vacationOn(p, D);
      if (!gone && !vac) return;
      extra++;
      c.className = 'offcell gd-mp ' + (gone ? 'gd-mpleft' : 'st-LV');
      c.textContent = gone ? '–' : 'L';
      c.title = D + ' · ' + (gone ? 'Left the company (' + leavingText(p.leaving) + ')' : vacText(vac)) + ' — change it in Manpower';
      c.onclick = function () { alert(s.name + ' on ' + label(D, true) + ':\n' + c.title.split(' · ')[1]); };
    });
    if (!extra) return;
    document.querySelectorAll('#offgrid tbody tr').forEach(function (tr) {
      var cells = tr.querySelectorAll('td.offcell'), n = 0;
      cells.forEach(function (c) { if (!/st-W/.test(c.className)) n++; });
      var cnt = tr.querySelector('td.offcount');
      if (cnt) cnt.textContent = n;
    });
    // footer: "Off / day" label, then one cell per day
    var foot = document.querySelectorAll('#offgrid tfoot td.offcount'), rows = document.querySelectorAll('#offgrid tbody tr');
    for (var i = 1; i < foot.length; i++) {
      var n = 0;
      rows.forEach(function (tr) { var c = tr.querySelectorAll('td.offcell')[i - 1]; if (c && !/st-W/.test(c.className)) n++; });
      foot[i].textContent = n;
    }
    $('offSummary').textContent += ' · ' + extra + ' from Manpower';
  }

  // ------------------------------------------------------------------ start
  window.GESDuty.ready.then(function () {
    document.body.classList.toggle('gd-edit', canEdit());
    $('gdRepeatOff').style.display = canEdit() ? '' : 'none';
    loadPeople();
    setInterval(function () { if (!document.hidden) loadPeople(); }, 5 * 60 * 1000);
  }, function () { });
})();
