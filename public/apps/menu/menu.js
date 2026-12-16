/*
 * Menu - the page.
 *
 * The weekly menus of Global Village. Reading goes through the portal's sync engine (bridge.js, LIVE
 * mode), so everyone sees an approval straight away. Every change is a request to /api/menu/...,
 * which the server checks and records; this page never saves the document itself.
 * Rules shared with the server: /shared/menu-core.js (src/domain/menu.js).
 */
(function () {
  'use strict';
  var P = window.GVCPatch, Portal = window.GESPortal, Menu = window.GVCMenu, Page = window.GESMenuPage, esc = window.GESPortal.esc;
  var ask = Page.ask, tell = Page.tell, plural = Page.plural, today = Page.today, when = Page.when, dlg = Page.dialog, loadExcel = Page.loadExcel, download = Page.download;
  var SAVE_MS = 1200, RETRY_MS = 5000, MONTHS_AHEAD = 3;
  var STATUS = { approved: 'Approved', draft: 'Draft', submitted: 'Waiting for approval', returned: 'Returned' };

  var D = null;            // the menus, kept up to date by the sync engine
  var me = null, role = null;
  var S = {
    tab: 'week', menu: readLocal('menu.last') || 'c2', start: null, day: null,
    draft: false,          // the draft of this week is shown instead of the approved menu
    edit: null,            // {menu, start, ver, rows, dirty, saving, failed, timer}
    working: false, dishSearch: '', files: null,
    marking: false,        // the Admin is marking the main courses (a column of choices on the right)
    mainAhead: true        // ... and the same lines of the later weeks too
  };

  // ------------------------------------------------------------------ small helpers
  function $(id) { return document.getElementById(id); }
  function readLocal(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function writeLocal(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } }
  function isAdmin() { return role === 'admin'; }
  function canEdit() { return role === 'admin' || role === 'chef'; }
  function dayText(start, i) { return Menu.DAYS[i].slice(0, 3) + ' ' + Menu.dateText(Menu.addDays(start, i)); }
  function dishes() { return (D && D.dishes) || {}; }
  function weeks() { return (D && D.weeks) || {}; }
  function weekAt(menu, start) { return weeks()[Menu.weekKey(menu, start)] || null; }
  function text(rows) { return Menu.toText(rows, dishes()); }
  /** approved, draft, submitted, returned or '' (nothing there). */
  function statusOf(w) { return !w ? '' : w.draft ? w.draft.status : w.rows ? 'approved' : ''; }
  function newRowId() { return 'n' + Math.random().toString(36).slice(2, 14); }
  /** The week a draft is compared with (the same rule as the server). */
  function baseOf(w) {
    if (w.rows) return { rows: w.rows, label: 'the approved menu' };
    var from = w.draft && w.draft.from && weeks()[w.draft.from];
    return from ? { rows: from.rows || (from.draft && from.draft.rows) || [], label: 'the week of ' + Menu.weekText(from.start) } : { rows: [], label: 'an empty week' };
  }
  function changesOf(w) { return Menu.diffRows(text(baseOf(w).rows), text(w.draft.rows)); }

  var tags = window.GESNameTagsPage.create({
    rows: function (menu, start) { var w = weekAt(menu, start); return w && w.rows ? text(w.rows) : null; }, // approved only
    menu: function () { return S.menu; }, draw: function () { draw(); }
  });

  // ------------------------------------------------------------------ the server
  var engine = window.GESBridge.create('menu', {
    getLive: function () { return D || {}; },
    applyLive: function (ops) { if (!D) D = {}; P.apply(D, ops); },
    rerender: function () { draw(); },
    isBusy: function () { return !!S.edit || dlg.open || S.working || tags.busy(); }
  });

  var server = Page.steps('/api/menu/', engine, { state: S, draw: function () { draw(); } });
  var seen = server.seen, post = server.post, step = server.step;
  /** What a step needs to know about the week on the screen. */
  function target(w) { return { menu: w.menu, start: w.start, ver: w.ver }; }

  engine.ready.then(function (r) {
    me = r.me; role = r.role; D = r.doc || null;
    if (!Menu.menuOf(S.menu)) S.menu = 'c2';
    S.day = today();
    S.start = Menu.weekStart(S.day);
    if (!D) S.tab = 'import';
    $('who').textContent = 'Global Village · ' + (me.name || me.username) + ' · ' + Portal.roleLabel('menu', role);
    $('app').hidden = false;
    draw();
    // after the engine has set its own: an edited week must reach the server before leaving
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', guardLeaving); else guardLeaving();
  }, function () { });
  function guardLeaving() {
    Portal.onBeforeLeave(flushEdit);
    window.addEventListener('beforeunload', function (e) {
      if (S.edit && (S.edit.dirty || S.edit.saving)) { saveEdit(); e.preventDefault(); e.returnValue = ''; }
    });
  }

  // ------------------------------------------------------------------ drawing
  function waiting() { return Object.keys(weeks()).map(function (k) { return weeks()[k]; }).filter(function (w) { return statusOf(w) === 'submitted'; }).length; }
  function draw() {
    if (S.edit) return; // the week being edited keeps its place; it is drawn when editing ends
    var n = canEdit() ? waiting() : 0;
    var tabs = [['week', 'Weekly menu'], ['day', 'Daily menu'], ['tags', 'Name tags']];
    if (canEdit()) tabs.push(['approvals', 'Drafts & approvals' + (n ? '<span class="n">' + n + '</span>' : '')]);
    if (isAdmin()) tabs.push(['dishes', 'Dishes'], ['import', 'Import Excel']);
    $('tabs').innerHTML = tabs.map(function (t) { return '<button type="button" data-tab="' + t[0] + '"' + (S.tab === t[0] ? ' class="on" aria-current="page"' : '') + '>' + t[1] + '</button>'; }).join('');
    var sheet = document.querySelector('.sheet'), at = sheet ? [sheet.scrollTop, sheet.scrollLeft] : null;
    ({ week: drawWeek, day: drawDay, tags: drawTags, approvals: drawApprovals, dishes: drawDishes, import: drawImport })[S.tab]();
    sheet = document.querySelector('.sheet');
    if (sheet && at) { sheet.scrollTop = at[0]; sheet.scrollLeft = at[1]; }
  }
  $('tabs').onclick = function (e) {
    var b = e.target.closest('[data-tab]');
    if (b) leaveEdit().then(function () { S.tab = b.dataset.tab; draw(); });
  };
  function page(html) { $('page').innerHTML = html; }
  function go(menu, start, draft) {
    return leaveEdit().then(function () {
      S.tab = 'week'; S.menu = menu; S.start = start; S.draft = !!draft;
      writeLocal('menu.last', menu);
      draw();
      var sheet = document.querySelector('.sheet');
      if (sheet) sheet.scrollTop = 0;
    });
  }

  // ------------------------------------------------------------------ the weekly menu
  function toolbar() {
    var month = Menu.monthOf(S.start);
    return '<div class="bar"><div class="pills" role="group" aria-label="Menu">' + Menu.MENUS.map(function (m) {
      return '<button type="button" data-menu="' + m.id + '" aria-pressed="' + (m.id === S.menu) + '"' + (m.id === S.menu ? ' class="on"' : '') + '>' + esc(m.name) + '</button>';
    }).join('') + '</div>' +
      '<div class="month"><button type="button" class="btn" data-month="-1" aria-label="The month before">‹</button><span>' + Menu.monthName(month) + '</span><button type="button" class="btn" data-month="1" aria-label="The next month">›</button></div>' +
      '<div class="pills" role="group" aria-label="Week">' + Menu.weeksOfMonth(month).map(function (s, i) {
        var w = weekAt(S.menu, s), st = statusOf(w), on = s === S.start;
        return '<button type="button" data-week="' + s + '" aria-pressed="' + on + '"' + (on ? ' class="on"' : '') + ' title="' + esc(st ? STATUS[st] : 'No menu yet') + '"><span class="dot ' + st + '"></span>Week ' + (i + 1) +
          (s === Menu.weekStart(today()) ? ' (now)' : '') + '<small>' + esc(Menu.dateText(s) + ' – ' + Menu.dateText(Menu.addDays(s, 6))) + '</small></button>';
      }).join('') + '</div>' +
      '<div class="push">' + (canEdit() ? '<button type="button" class="btn" data-do="month">＋ Make next month</button>' : '') +
        '<button type="button" class="btn main" data-do="download">⤓ Excel / PDF</button></div></div>';
  }

  function stateStrip(w, showDraft) {
    var st = statusOf(w), d = w && w.draft, buttons = '', h;
    var b = function (act, label, cls) { return '<button type="button" class="btn ' + (cls || '') + '" data-do="' + act + '">' + label + '</button>'; };
    var past = Menu.addDays(S.start, 6) < today();
    if (!w || (!w.rows && !d)) return '';
    var history = (isAdmin() ? b('mark', S.marking ? '✓ Done marking' : '★ Mark main courses', S.marking ? 'main' : '') : '') +
      (canEdit() && w.log && w.log.length ? b('history', 'History') : '');
    if (!showDraft) {
      if (canEdit() && !d && (!past || isAdmin())) buttons += b('edit', '✎ Edit this week');
      if (canEdit() && d) buttons += b('draft', st === 'submitted' ? 'See the changes' : 'Open the draft', 'main');
      h = '<b>✓ Approved menu</b>' + (w.approved ? '<span>by ' + esc(w.approved.by) + ', ' + esc(when(w.approved.at)) + '</span>' : '') +
        (d ? '<span class="tag ' + st + '">' + (st === 'submitted' ? 'Changes are waiting for approval' : st === 'returned' ? 'Changes were returned' : 'There is a draft with changes') + '</span>' : '');
      return '<div class="state">' + h + '<div class="push">' + history + buttons + '</div></div>';
    }
    if (st === 'submitted') {
      h = '<b>⏳ Waiting for approval</b><span>sent by ' + esc(d.by) + ', ' + esc(when(d.at)) + '</span>';
      buttons = b('recall', 'Take it back') + (isAdmin() ? b('return', '↩ Return', 'bad') + b('approve', '✓ Approve this week', 'ok') : '');
    } else {
      h = st === 'returned' ? '<b>↩ Returned:</b><span>' + esc(d.note || '') + '</span>' : '<b>✎ Draft</b><span>by ' + esc(d.by) + ', ' + esc(when(d.at)) + '. Viewers do not see it.</span>';
      buttons = b('discard', 'Delete draft', 'bad') + b('edit', '✎ Edit', isAdmin() ? '' : '') + (isAdmin() ? b('approve', '✓ Approve now', 'ok') : b('send', 'Send for approval', 'main'));
    }
    return '<div class="state ' + st + '">' + h + '<div class="push">' + history + (w.rows ? b('approved', 'See the approved menu') : '') + buttons + '</div></div>';
  }

  function changeText(c) {
    if (c.kind === 'order') return 'The order of the lines changed';
    if (c.kind === 'label') return side('from', c.from) + ' → ' + side('to', c.to) + ' <small>(name of the line)</small>';
    return side('from', c.from) + ' → ' + side('to', c.to);
  }
  function side(cls, v) { return v === Menu.JOIN ? '<span class="none">joined with the one above</span>' : v ? '<span class="' + cls + '">' + esc(v) + '</span>' : '<span class="none">empty</span>'; }
  function changesTable(list, start) {
    return '<table>' + list.map(function (c) {
      var meal = Menu.MEALS.find(function (m) { return m.id === c.meal; }).name;
      return '<tr><td>' + (c.kind === 'dish' ? esc(dayText(start, c.day)) : '') + '</td><td>' + esc(meal) + (c.label ? ' · ' + esc(c.label) : '') + '</td><td>' + changeText(c) + '</td></tr>';
    }).join('') + '</table>';
  }
  function changesCard(w, list) {
    var base = baseOf(w);
    return '<div class="card"><h2>' + (list.length ? plural(list.length, 'change') + ' compared with ' + esc(base.label) : 'No changes: the same as ' + esc(base.label)) + '</h2>' + costLine(w) +
      (list.length ? '<div class="changes">' + changesTable(list, w.start) + '</div>' : '') + '</div>';
  }

  /**
   * What the changes do to the cost per person, for people who also have a role in Menu Costing.
   * It is filled in when the server answers: the menu never waits for it.
   */
  function costLine(w) { return me.apps && me.apps.menucost ? '<p class="cost" data-cost="' + Menu.weekKey(w.menu, w.start) + '" hidden></p>' : ''; }
  function showCost(w) {
    if (!document.querySelector('[data-cost]')) return;
    Portal.api('GET', '/api/menucost/week?menu=' + w.menu + '&start=' + w.start).then(function (c) {
      if (!c.ready || !c.after) return;
      var money = function (n) { return n.toFixed(2); }, diff = c.before ? c.after.average - c.before.average : 0, over = c.target > 0 && c.after.average > c.target;
      var h = '<b>Cost per person a day:</b> ' + (c.before ? money(c.before.average) + ' → ' : '') + '<b>' + money(c.after.average) + ' AED</b>' + (c.before ? ' (' + (diff < 0 ? '−' : '+') + money(Math.abs(diff)) + ')' : '') +
        (c.target ? ', budget ' + money(c.target) + (over ? ' <span class="tag returned">Over the budget</span>' : '') : '') +
        (c.after.unknown.length ? '<br><small>Not complete, the real cost is higher. No full cost yet: ' + esc(c.after.unknown.slice(0, 8).join(', ')) + (c.after.unknown.length > 8 ? ' and ' + (c.after.unknown.length - 8) + ' more' : '') + '</small>' : '');
      document.querySelectorAll('[data-cost="' + Menu.weekKey(w.menu, w.start) + '"]').forEach(function (el) { el.innerHTML = h; el.hidden = false; });
    }, function () { /* the menu works without the cost */ });
  }

  function headRow(menu, start, acts) {
    var now = today();
    return '<colgroup>' + (menu.labels ? '<col class="lab">' : '') + '<col span="7">' + (acts ? '<col class="act">' : '') + '</colgroup><thead><tr>' + (menu.labels ? '<th></th>' : '') + Menu.DAYS.map(function (d, i) {
      var date = Menu.addDays(start, i);
      return '<th scope="col"' + (date === now ? ' class="today"' : '') + '>' + d.toUpperCase() + '<small>' + Menu.dateText(date, true) + '</small></th>';
    }).join('') + (acts ? '<th></th>' : '') + '</tr></thead>';
  }
  // ------------------------------------------------------------------ main courses
  /** The colours of the cuisines, from the shared rules (the Excel and PDF files use the same). */
  (function () {
    var css = Menu.CUISINES.map(function (c) {
      return '.week tr.m-' + c.id + ' td,.week tr.m-' + c.id + ' th[scope=row],.mains .k-' + c.id + ',.daymenu li.m-' + c.id + '{background:' + c.fill + ';color:' + c.ink + '}';
    }).join('\n');
    var tag = document.createElement('style');
    tag.textContent = css;
    document.head.appendChild(tag);
  })();
  /** The cuisines that have a main course in these rows, as a small key above the table. */
  function mainsKey(rows) {
    var used = {};
    rows.forEach(function (r) { var m = Menu.mainOf(r); if (m) used[m] = true; });
    var list = Menu.CUISINES.filter(function (c) { return used[c.id]; });
    return list.length ? '<div class="mains"><b>Main courses:</b>' + list.map(function (c) { return '<span class="k-' + c.id + '">' + esc(c.name) + '</span>'; }).join('') + '</div>' : '';
  }
  /** The Admin's choice of cuisine for one line (lunch and dinner only). */
  function mainPicker(menu, r) {
    if (Menu.MAIN_MEALS.indexOf(r.meal) < 0) return '<td class="pick"></td>';
    var named = Menu.cuisineOfLabel(r.label), now = Menu.isMainValue(r.main) ? r.main : '';
    var opts = [['', menu.labels ? 'By its name' + (named ? ' (' + Menu.cuisineName(named) + ')' : '') : '—']].concat(Menu.CUISINES.map(function (c) { return [c.id, c.name]; }));
    if (menu.labels) opts.push(['none', 'Not a main course']);
    return '<td class="pick"><select data-main="' + esc(r.id) + '" aria-label="Main course of this line">' + opts.map(function (o) {
      return '<option value="' + o[0] + '"' + (o[0] === now ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('') + '</select></td>';
  }
  function markingCard() {
    var menu = Menu.menuOf(S.menu);
    return '<div class="card marking"><b>Mark the main courses</b> Choose the cuisine of each lunch and dinner main course line, in the column on the right. ' +
      (menu.labels ? 'Lines named CONTINENTAL, ITALIAN, ARABIC or INDIAN are marked by their name already. ' : '') +
      'It changes only the colours, not the dishes, so it needs no approval.' +
      '<label><input type="checkbox" id="mainAhead"' + (S.mainAhead ? ' checked' : '') + '> Also mark the same line in the later weeks of ' + esc(menu.name) + '</label></div>';
  }
  function setMain(select) {
    var w = weekAt(S.menu, S.start);
    if (!w) return;
    var main = select.value, name = main === '' ? 'by its name' : main === 'none' ? 'not a main course' : Menu.cuisineName(main);
    step('main', { menu: w.menu, start: w.start, ver: w.ver, row: select.dataset.main, main: main, ahead: S.mainAhead }, function (r) {
      return 'Marked ' + name + (r.weeks > 1 ? ' in ' + r.weeks + ' weeks' : '');
    });
  }

  /** The week as a table. `changed`: {rowId: {day: text before}}; `marking`: the Admin chooses the main courses. */
  function weekTable(menu, start, rows, changed, marking) {
    var cols = 7 + (menu.labels ? 1 : 0) + (marking ? 1 : 0), now = Menu.dayIndex(start, today());
    return mainsKey(rows) + '<div class="sheet"><table class="week' + (marking ? ' marking' : '') + '">' + headRow(menu, start, marking) + '<tbody>' + Menu.meals(rows).map(function (meal) {
      var labels = Menu.labelSpans(meal.rows), spans = Menu.DAYS.map(function (_, d) { return Menu.daySpans(meal.rows, d); });
      return '<tr class="meal"><th colspan="' + cols + '"><span>' + meal.name.toUpperCase() + '</span></th></tr>' + meal.rows.map(function (r, i) {
        var main = Menu.mainOf(r);
        return '<tr' + (main ? ' class="main m-' + main + '" title="Main course: ' + esc(Menu.cuisineName(main)) + '"' : '') + '>' +
          (menu.labels && labels[i] ? '<th scope="row"' + (labels[i] > 1 ? ' rowspan="' + labels[i] + '"' : '') + '>' + esc(r.label) + '</th>' : '') + r.d.map(function (c, d) {
          if (!spans[d][i]) return '';
          var was = changed && changed[r.id] && d in changed[r.id] ? changed[r.id][d] : null;
          var cls = (d === now ? 'today ' : '') + (was !== null ? 'changed' : '');
          return '<td' + (cls.trim() ? ' class="' + cls.trim() + '"' : '') + (spans[d][i] > 1 ? ' rowspan="' + spans[d][i] + '"' : '') + '>' + (was ? '<s>' + esc(was === Menu.JOIN ? '(joined)' : was) + '</s>' : '') + esc(c) + '</td>';
        }).join('') + (marking ? mainPicker(menu, r) : '') + '</tr>';
      }).join('');
    }).join('') + '</tbody></table></div>';
  }

  function drawWeek() {
    var menu = Menu.menuOf(S.menu), w = weekAt(S.menu, S.start);
    var d = canEdit() && w ? w.draft : null;
    var showDraft = !!d && (S.draft || !w.rows);
    var h = toolbar() + stateStrip(w, showDraft);
    if (!w || (!w.rows && !showDraft)) {
      h += '<div class="empty-page"><b>No ' + (w && w.draft ? 'approved ' : '') + 'menu for this week yet</b>' + esc(menu.name + ', ' + Menu.weekText(S.start)) +
        (canEdit() ? '<br><button type="button" class="btn main" data-do="month">＋ Make the menus of a month</button>' : '<br>It will show here as soon as it is approved.') + '</div>';
    } else if (showDraft) {
      var list = changesOf(w), base = {}, before = text(baseOf(w).rows);
      before.forEach(function (r) { base[r.id] = r; });
      var changed = {};
      text(d.rows).forEach(function (r) {
        r.d.forEach(function (c, i) { var was = base[r.id] ? base[r.id].d[i] : ''; if (was !== c) (changed[r.id] = changed[r.id] || {})[i] = was; });
      });
      h += (S.marking ? markingCard() : '') + changesCard(w, list) + weekTable(menu, S.start, text(d.rows), changed, S.marking);
    } else h += (S.marking ? markingCard() : '') + weekTable(menu, S.start, text(w.rows), null, S.marking);
    page(h);
    if (showDraft) showCost(w);
  }

  function moveMonth(n) {
    var month = Menu.addMonths(Menu.monthOf(S.start), n), list = Menu.weeksOfMonth(month);
    var now = Menu.weekStart(today());
    go(S.menu, list.indexOf(now) >= 0 ? now : list[0], S.draft);
  }

  // ------------------------------------------------------------------ editing a week
  function dishList() {
    var d = dishes();
    return Object.keys(d).filter(function (id) { return !d[id].into; }).map(function (id) { return { id: id, name: d[id].name }; }).sort(function (a, b) { return a.name < b.name ? -1 : 1; });
  }
  function startEdit() {
    var w = weekAt(S.menu, S.start);
    if (!w || S.edit) return;
    S.edit = { menu: S.menu, start: S.start, ver: w.ver, rows: text(w.draft ? w.draft.rows : w.rows), dirty: false, saving: null, failed: false, timer: null };
    $('dishes').innerHTML = dishList().map(function (x) { return '<option value="' + esc(x.name) + '"></option>'; }).join('');
    drawEdit();
  }
  function savedText() {
    var e = S.edit;
    return e.failed ? '⚠ Not saved yet: no connection, trying again…' : e.dirty || e.saving ? 'Saving…' : e.rev ? '✓ Saved as a draft' : 'Your changes are saved by themselves, as a draft';
  }
  function showSaved() { var x = $('saved'); if (x && S.edit) x.textContent = savedText(); }
  function drawEdit() {
    var e = S.edit, menu = Menu.menuOf(e.menu), cols = 7 + (menu.labels ? 1 : 0), sheet = document.querySelector('.sheet');
    var at = sheet ? [sheet.scrollTop, sheet.scrollLeft] : [0, 0];
    $('page').innerHTML = '<div class="state draft"><b>✎ Editing ' + esc(menu.name + ', ' + Menu.weekText(e.start)) + '</b><span class="saved" id="saved" role="status"></span>' +
      '<div class="push"><button type="button" class="btn" data-do="done">Done for now</button><button type="button" class="btn ' + (isAdmin() ? 'ok' : 'main') + '" data-do="' + (isAdmin() ? 'done-approve">✓ Approve now' : 'done-send">Send for approval') + '</button></div></div>' +
      '<p class="hint">Click a box and type: choose a dish from the list, or write a new one. Enter goes down, Tab goes right. Write <b>^</b> to join a box with the one above it.</p>' +
      '<div class="sheet"><table class="week edit">' + headRow(menu, e.start, true) + '<tbody>' + Menu.MEALS.map(function (meal) {
        var rows = e.rows.filter(function (r) { return r.meal === meal.id; });
        return '<tr class="meal"><th colspan="' + (cols + 1) + '"><span>' + meal.name.toUpperCase() + '</span></th></tr>' + rows.map(function (r, i) {
          return '<tr data-row="' + r.id + '">' + (menu.labels ? '<th scope="row" class="c" tabindex="0" data-c="-1">' + cellHtml(r.label) + '</th>' : '') +
            r.d.map(function (c, d) { return '<td class="c" tabindex="0" data-c="' + d + '">' + cellHtml(c) + '</td>'; }).join('') +
            '<td class="acts"><button type="button" data-act="up" title="Move up" aria-label="Move this line up"' + (i ? '' : ' disabled') + '>↑</button> <button type="button" data-act="down" title="Move down" aria-label="Move this line down"' + (i < rows.length - 1 ? '' : ' disabled') +
            '>↓</button> <button type="button" class="x" data-act="remove" title="Remove this line" aria-label="Remove this line">✕</button></td></tr>';
        }).join('') + '<tr class="add"><td colspan="' + (cols + 1) + '"><button type="button" class="btn sm" data-add="' + meal.id + '">＋ Add a line to ' + meal.name.toLowerCase() + '</button></td></tr>';
      }).join('') + '</tbody></table></div>';
    sheet = document.querySelector('.sheet');
    sheet.scrollTop = at[0]; sheet.scrollLeft = at[1];
    showSaved();
  }
  function cellHtml(v) { return v === Menu.JOIN ? '<span class="join">↑ joined</span>' : v ? esc(v) : '<span class="empty">—</span>'; }
  function rowOf(td) { var id = td.closest('tr').dataset.row; return S.edit.rows.find(function (r) { return r.id === id; }); }
  function valueOf(row, c) { return c < 0 ? row.label : row.d[c]; }

  var open = null; // the box being typed in: {td, input, row, c}
  function openCell(td) {
    if (!S.edit || (open && open.td === td)) return;
    if (open && !closeCell(true)) return;
    var row = rowOf(td), c = Number(td.dataset.c);
    td.classList.add('on');
    td.innerHTML = '<input' + (c >= 0 ? ' list="dishes"' : '') + ' maxlength="90" autocomplete="off" aria-label="' + (c < 0 ? 'Name of this line' : 'Dish') + '">';
    open = { td: td, input: td.firstChild, row: row, c: c };
    open.input.value = valueOf(row, c);
    open.input.focus();
    open.input.select();
  }
  /** Takes what was typed. Returns false when it cannot be used (the box stays open). */
  function closeCell(keep) {
    if (!open) return true;
    var o = open, v = Menu.cleanName(o.input.value), old = valueOf(o.row, o.c);
    if (keep && v !== old) {
      var above = S.edit.rows.filter(function (r) { return r.meal === o.row.meal; });
      above = above[above.indexOf(o.row) - 1];
      var bad = Menu.nameProblem(v) || (v === Menu.JOIN && (o.c < 0 || !above || !above.d[o.c]) ? 'There is nothing above this box to join it with.' : '');
      if (bad) { Portal.toast(bad, 5000); o.input.focus(); return false; }
    } else v = old;
    open = null;
    o.td.classList.remove('on');
    o.td.innerHTML = cellHtml(v);
    if (v !== old) {
      if (o.c < 0) o.row.label = v; else o.row.d[o.c] = v;
      edited();
      if (o.c >= 0 && v && v !== Menu.JOIN) checkNew(v);
    }
    return true;
  }
  var told = {};
  /** A name that is not in the list yet may be a spelling mistake: say so once. */
  function checkNew(name) {
    if (told[name] || Menu.dishIndex(dishes()).has(name)) return;
    told[name] = true;
    var like = dishList().filter(function (x) { return Menu.similarPairs([{ id: '', name: name }, x], []).length; }).map(function (x) { return x.name; });
    Portal.toast(like.length ? 'New dish: ' + name + '. Did you mean ' + like.slice(0, 3).join(' or ') + '?' : 'New dish added: ' + name, like.length ? 8000 : 3500);
  }
  function edited() {
    S.edit.dirty = true;
    showSaved();
    clearTimeout(S.edit.timer);
    S.edit.timer = setTimeout(saveEdit, SAVE_MS);
  }

  /** Saves the draft now. One request at a time; a failed save is tried again until it works. */
  function saveEdit() {
    var e = S.edit;
    if (!e || e.saving || !e.dirty) return;
    clearTimeout(e.timer);
    e.dirty = false;
    e.saving = post('draft', { menu: e.menu, start: e.start, ver: e.ver, rows: Menu.cleanRows(e.rows).rows || e.rows }).then(function (r) {
      e.ver = r.ver; e.rev = r.rev; e.failed = false; e.saving = null;
    }, function (err) {
      e.saving = null;
      e.dirty = true;
      if (err.status === 401) { e.failed = true; return null; } // the sign-in page opens
      if (err.status === 409) return conflict(e, err);
      if (err.status === 400 || err.status === 403 || err.status === 413) { e.dirty = false; return tell('This week was not saved', err.message); }
      e.failed = true;
      e.timer = setTimeout(saveEdit, RETRY_MS);
      return null;
    }).then(function () {
      if (S.edit === e) showSaved();
      if (!e.dirty && !e.saving) { var w = waiters; waiters = []; w.forEach(function (f) { f(); }); } else if (!e.failed) saveEdit();
    });
  }
  /** Someone else changed the same week while it was being edited: the person decides which one stays. */
  function conflict(e, err) {
    return Portal.api('GET', '/api/apps/menu/data').then(function (d) {
      var now = d.doc && d.doc.weeks[Menu.weekKey(e.menu, e.start)];
      var open = now && !(now.draft && now.draft.status === 'submitted');
      return ask({
        title: 'Someone else changed this week', cancel: open ? 'Use their version' : 'OK', ok: open ? 'Keep my version' : null,
        html: '<p>' + esc(err.message) + '</p>' + (open ? '<p><b>Keep my version</b> saves what is on your screen as the draft. <b>Use their version</b> drops your last changes.</p>' : '<p>Your last changes in this week could not be saved.</p>')
      }).then(function (keep) {
        if (keep) { e.ver = now.ver; return; }
        e.dirty = false;
        e.dropped = true;
      });
    }, function () { e.failed = true; e.timer = setTimeout(saveEdit, RETRY_MS); }).then(function () {
      if (e.dropped && S.edit === e) { S.edit = null; open = null; draw(); }
    });
  }
  var waiters = [];
  /** Resolves when everything typed is on the server. */
  function flushEdit() {
    if (!S.edit) return Promise.resolve();
    closeCell(true);
    if (!S.edit.dirty && !S.edit.saving) return Promise.resolve();
    return new Promise(function (resolve) { waiters.push(resolve); saveEdit(); });
  }
  /** Ends editing (everything is saved first). */
  function leaveEdit() {
    if (!S.edit) return Promise.resolve();
    var e = S.edit;
    if (open && !closeCell(true)) return new Promise(function () { }); // what was typed cannot be used: stay here
    return flushEdit().then(function () { return e.rev ? seen(e.rev) : null; }).then(function () { S.edit = null; open = null; S.draft = true; });
  }

  // Opened here and not by the browser's own click, which would unselect the old name: typing must replace it
  $('page').addEventListener('mousedown', function (ev) {
    var td = S.edit && ev.button === 0 && ev.target.closest('.week.edit .c');
    if (!td || (open && open.td === td)) return;
    ev.preventDefault();
    openCell(td);
  });
  $('page').addEventListener('focusin', function (ev) {
    if (S.edit && ev.target.matches('.week.edit .c')) openCell(ev.target);
  });
  $('page').addEventListener('focusout', function (ev) {
    if (open && ev.target === open.input) { var o = open; setTimeout(function () { if (open === o && document.activeElement !== o.input && document.hasFocus()) closeCell(true); }, 0); }
  });
  $('page').addEventListener('keydown', function (ev) {
    if (!open || ev.target !== open.input) return;
    var td = open.td, tr = td.parentNode, next = null;
    if (ev.key === 'Escape') { closeCell(false); return; }
    if (ev.key === 'Enter') {
      for (var r = ev.shiftKey ? tr.previousElementSibling : tr.nextElementSibling; r && !next; r = ev.shiftKey ? r.previousElementSibling : r.nextElementSibling) next = r.dataset.row ? r.querySelector('[data-c="' + td.dataset.c + '"]') : null;
    } else if (ev.key === 'Tab') {
      var all = Array.from(document.querySelectorAll('.week.edit .c'));
      next = all[all.indexOf(td) + (ev.shiftKey ? -1 : 1)] || null;
    } else return;
    ev.preventDefault();
    if (closeCell(true) && next) openCell(next);
  });

  function rowAction(button) {
    var e = S.edit, row = rowOf(button), list = e.rows.filter(function (r) { return r.meal === row.meal; }), i = list.indexOf(row);
    if (!closeCell(true)) return;
    if (button.dataset.act === 'remove') {
      var full = row.d.filter(function (c) { return c && c !== Menu.JOIN; }).length;
      (full ? ask({ title: 'Remove this line?', danger: true, ok: 'Remove the line', html: '<p>' + esc((row.label ? row.label + ': ' : '') + row.d.filter(Boolean).join(', ')) + '</p>' }) : Promise.resolve(true)).then(function (yes) {
        if (!yes) return;
        e.rows.splice(e.rows.indexOf(row), 1);
        e.rows = Menu.cleanRows(e.rows).rows || e.rows;
        edited(); drawEdit();
      });
      return;
    }
    var other = list[i + (button.dataset.act === 'up' ? -1 : 1)];
    var a = e.rows.indexOf(row), b = e.rows.indexOf(other);
    e.rows[a] = other; e.rows[b] = row;
    e.rows = Menu.cleanRows(e.rows).rows || e.rows;
    edited(); drawEdit();
  }
  function addLine(meal) {
    if (!closeCell(true)) return;
    if (S.edit.rows.length >= Menu.MAX_ROWS) { Portal.toast('A week can have at most ' + Menu.MAX_ROWS + ' lines.'); return; }
    var row = { id: newRowId(), meal: meal, label: '', d: ['', '', '', '', '', '', ''] };
    S.edit.rows.push(row);
    S.edit.rows = Menu.cleanRows(S.edit.rows).rows || S.edit.rows;
    edited(); drawEdit();
    var td = document.querySelector('tr[data-row="' + row.id + '"] .c');
    td.scrollIntoView({ block: 'center' });
    openCell(td);
  }

  // ------------------------------------------------------------------ sending and approving
  function approve(w) {
    var list = changesOf(w), label = Menu.menuOf(w.menu).name + ', ' + Menu.weekText(w.start);
    return ask({
      title: 'Approve ' + label + '?', ok: '✓ Approve', wide: true,
      html: '<p>' + (list.length ? plural(list.length, 'change') + ' compared with ' + esc(baseOf(w).label) + '. ' : 'It is the same as ' + esc(baseOf(w).label) + '. ') + 'Everyone will see this menu straight away.</p>' + costLine(w) +
        (list.length ? '<div class="changes">' + changesTable(list, w.start) + '</div>' : ''),
      onOpen: function () { showCost(w); }
    }).then(function (yes) {
      if (!yes) return null;
      var send = w.draft.status === 'submitted' ? Promise.resolve(w) : step('send', target(w));
      return send.then(function (r) { return r && step('decide', Object.assign(target(w), { ver: r.ver, approve: true }), label + ' is approved'); });
    }).then(function (r) { if (r) { S.draft = false; draw(); } });
  }
  function giveBack(w) {
    return ask({
      title: 'Return this week to the Chef', ok: '↩ Return', danger: true,
      html: '<p><label for="why">What should be changed?</label></p><textarea id="why" maxlength="1000"></textarea>',
      value: function () { return $('why').value.trim() || '!Write the reason first.'; }, onOpen: function () { $('why').focus(); }
    }).then(function (note) { return note && step('decide', Object.assign(target(w), { approve: false, note: note }), 'Returned to the Chef'); });
  }
  function discard(w) {
    return ask({
      title: 'Delete this draft?', danger: true, ok: 'Delete the draft',
      html: '<p>' + (w.rows ? 'The approved menu of this week stays as it is. Only the changes in the draft are dropped.' : 'This week was never approved, so it will have no menu. You can make it again with “Make next month”.') + '</p>'
    }).then(function (yes) { return yes && step('discard', target(w), 'The draft is deleted'); });
  }
  function showHistory(w) {
    var WHAT = { sent: 'Sent for approval', recalled: 'Taken back', returned: 'Returned', approved: 'Approved', imported: 'Brought in from Excel' };
    ask({
      title: 'History: ' + Menu.menuOf(w.menu).name + ', ' + Menu.weekText(w.start), wide: true, ok: 'Close', cancel: null,
      html: w.log.slice().reverse().map(function (x) {
        var n = x.changes ? x.changes.length : 0;
        return '<div class="hist"><b>' + esc(WHAT[x.what] || x.what) + '</b> by ' + esc(x.by) + ' <small>' + esc(when(x.at)) + '</small>' +
          (x.sentBy && x.sentBy !== x.by ? '<br><small>Prepared by ' + esc(x.sentBy) + '</small>' : '') + (x.note ? '<br>“' + esc(x.note) + '”' : '') +
          (n ? '<details><summary>' + plural(n, 'change') + '</summary><div class="changes">' + changesTable(x.changes, w.start) + '</div></details>' : '') + '</div>';
      }).join('')
    });
  }

  function askMonth() {
    var now = today().slice(0, 7), months = [];
    for (var i = 0; i <= MONTHS_AHEAD; i++) months.push(Menu.addMonths(now, i));
    var missing = function (m) { return Menu.MENUS.reduce(function (n, x) { return n + Menu.weeksOfMonth(m).filter(function (s) { return !weekAt(x.id, s) && Menu.addDays(s, 6) >= today(); }).length; }, 0); };
    var first = months.find(missing) || months[1];
    ask({
      title: 'Make the menus of a month', ok: 'Make the drafts',
      html: '<p>Each new week starts as a copy of the week 14 days before it (your menus repeat every two weeks). They are drafts: change what you like, then send each week for approval. Weeks that already have a menu are not touched.</p>' +
        '<fieldset><legend>Month</legend><select id="mMonth" aria-label="Month">' + months.map(function (m) { var n = missing(m); return '<option value="' + m + '"' + (m === first ? ' selected' : '') + '>' + Menu.monthName(m) + (n ? ' (' + plural(n, 'week') + ' to make)' : ' (complete)') + '</option>'; }).join('') + '</select></fieldset>' +
        '<fieldset><legend>Menus</legend>' + Menu.MENUS.map(function (m) { return '<label class="opt"><input type="checkbox" name="mMenu" value="' + m.id + '" checked> ' + esc(m.name) + '</label>'; }).join('') + '</fieldset>',
      value: function () {
        var menus = Array.from(document.querySelectorAll('[name=mMenu]:checked')).map(function (x) { return x.value; });
        return menus.length ? { month: $('mMonth').value, menus: menus } : '!Choose at least one menu.';
      }
    }).then(function (v) {
      if (!v) return;
      step('month', v, function (r) { return r.created ? plural(r.created, 'draft week') + ' made for ' + Menu.monthName(v.month) : 'Every week of ' + Menu.monthName(v.month) + ' already has a menu'; })
        .then(function (r) {
          if (!r) return null;
          return go(v.menus.indexOf(S.menu) >= 0 ? S.menu : v.menus[0], Menu.weeksOfMonth(v.month)[0], true).then(function () {
            return r.missing.length ? tell('Some weeks could not be made', 'There is no menu 14 days before them to copy from: ' + r.missing.join(', ') + '.') : null;
          });
        });
    });
  }

  // ------------------------------------------------------------------ Excel and PDF
  function askDownload() {
    var menu = Menu.menuOf(S.menu), month = Menu.monthOf(S.start);
    var opt = function (name, value, label, on) { return '<label class="opt"><input type="radio" name="' + name + '" value="' + value + '"' + (on ? ' checked' : '') + '> ' + esc(label) + '</label>'; };
    ask({
      title: 'Excel or PDF, ready to print (A4)', ok: ['PDF', 'Excel'],
      html: '<fieldset><legend>Menu</legend>' + opt('fMenu', 'one', menu.name, true) + opt('fMenu', 'all', 'All menus (' + Menu.MENUS.map(function (m) { return m.name; }).join(', ') + ')') + '</fieldset>' +
        '<fieldset><legend>Dates</legend>' + opt('fTime', 'week', 'Week ' + Menu.weekNumber(S.start) + ': ' + Menu.weekText(S.start), true) + opt('fTime', 'month', 'The whole month of ' + Menu.monthName(month)) + '</fieldset>' +
        '<p class="hint">Approved menus only.</p>',
      value: function (button) {
        var all = document.querySelector('[name=fMenu]:checked').value === 'all', whole = document.querySelector('[name=fTime]:checked').value === 'month';
        var list = [], left = [];
        (all ? Menu.MENUS : [menu]).forEach(function (m) {
          (whole ? Menu.weeksOfMonth(month) : [S.start]).forEach(function (s) {
            var w = weekAt(m.id, s);
            if (w && w.rows) list.push({ menu: m.id, start: s, rows: text(w.rows) }); else left.push(m.name + ' ' + Menu.dateText(s));
          });
        });
        if (!list.length) return '!There is no approved menu for this choice yet.';
        return { excel: button === 1, list: list, left: left, name: (all ? 'All menus' : menu.name + ' menu') + ' - ' + (whole ? Menu.monthName(month) : Menu.weekText(S.start).replace('–', 'to')) };
      }
    }).then(function (v) {
      if (!v) return null;
      var after = function () { Portal.toast(v.left.length ? 'Left out, not approved yet: ' + v.left.join(', ') : 'Downloaded: ' + v.name, v.left.length ? 9000 : 3500); };
      if (!v.excel) { download(v.name + '.pdf', window.GESMenuPdf.write(v.list, v.name), 'application/pdf'); return after(); }
      return loadExcel().then(function (E) { return window.GESMenuExcel.write(E, v.list).xlsx.writeBuffer(); })
        .then(function (b) { download(v.name + '.xlsx', b, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); after(); });
    }).catch(function (e) { tell('The file was not made', e.message); });
  }

  // ------------------------------------------------------------------ the daily menu
  function drawDay() {
    var start = Menu.weekStart(S.day), i = Menu.dayIndex(start, S.day);
    page('<div class="bar"><button type="button" class="btn" data-day="-1" aria-label="The day before">‹</button><div class="month"><span>' + Menu.DAYS[i] + ', ' + Menu.dateText(S.day, true) + '</span></div>' +
      '<button type="button" class="btn" data-day="1" aria-label="The next day">›</button>' + (S.day !== today() ? '<button type="button" class="btn" data-day="0">Today</button>' : '<span class="tag approved">Today</span>') + '</div>' +
      '<div class="days daymenu">' + Menu.MENUS.map(function (m) {
        var w = weekAt(m.id, start);
        return '<section class="day-card"><h2>' + esc(m.name) + '</h2>' + (w && w.rows ? Menu.meals(text(w.rows)).map(function (meal) {
          var list = meal.rows.filter(function (r) { return r.d[i] && r.d[i] !== Menu.JOIN; });
          return '<h3>' + meal.name + '</h3><ul>' + (list.map(function (r) {
            var main = Menu.mainOf(r);
            return '<li' + (main ? ' class="m-' + main + '"' : '') + '>' + (r.label ? '<small>' + esc(r.label) + '</small>' : main ? '<small>' + esc(Menu.cuisineName(main)) + '</small>' : '') + esc(r.d[i]) + '</li>';
          }).join('') || '<li>—</li>') + '</ul>';
        }).join('') : '<p>No approved menu for this day yet.</p>') + '</section>';
      }).join('') + '</div>');
  }

  // ------------------------------------------------------------------ the name tags next to the food (name-tags-page.js)
  function drawTags() { tags.opened(); page(tags.html(S.day)); }

  // ------------------------------------------------------------------ drafts and approvals
  function drawApprovals() {
    var all = Object.keys(weeks()).map(function (k) { return weeks()[k]; }).filter(function (w) { return w.draft; })
      .sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : a.menu < b.menu ? -1 : 1; });
    var group = function (title, sub, status, extra) {
      var list = all.filter(function (w) { return w.draft.status === status; });
      if (!list.length) return '';
      return '<div class="card"><div class="bar" style="margin:0"><h2>' + title + ' (' + list.length + ')</h2>' + (extra ? '<div class="push">' + extra + '</div>' : '') + '</div><p>' + sub + '</p><table class="list"><tr><th>Menu</th><th>Week</th><th>Changes</th><th>By</th><th></th></tr>' + list.map(function (w) {
        var n = changesOf(w).length;
        return '<tr><td><b>' + esc(Menu.menuOf(w.menu).name) + '</b></td><td>' + esc(Menu.weekText(w.start)) + (w.rows ? '' : ' <span class="tag">New week</span>') + '</td><td>' + (n ? plural(n, 'change') : 'None') + '</td><td>' + esc(w.draft.by) + '<br><small>' + esc(when(w.draft.at)) + '</small>' +
          (w.draft.note ? '<br><small style="color:var(--red)">“' + esc(w.draft.note) + '”</small>' : '') + '</td><td class="r"><button type="button" class="btn sm ' + (status === 'submitted' && isAdmin() ? 'main' : '') + '" data-open="' + w.menu + '" data-start="' + w.start + '">' + (status === 'submitted' && isAdmin() ? 'Review' : 'Open') + '</button></td></tr>';
      }).join('') + '</table></div>';
    };
    var h = group('Waiting for approval', isAdmin() ? 'Open a week, check its changes, then approve or return it.' : 'An Admin has to approve these weeks. Until then everyone sees the menu that was approved before.', 'submitted') +
      group('Returned', 'An Admin asked for changes. Change the week and send it again.', 'returned') +
      group('Drafts', 'Not sent yet. Viewers do not see them.', 'draft', isAdmin() ? '' : '<button type="button" class="btn main" data-do="send-all">Send all for approval</button>');
    page(h || '<div class="empty-page"><b>Nothing is waiting</b>Weeks being changed, and weeks waiting for approval, show here.</div>');
  }
  function sendAll() {
    var list = Object.keys(weeks()).map(function (k) { return weeks()[k]; }).filter(function (w) { return statusOf(w) === 'draft'; });
    ask({ title: 'Send ' + plural(list.length, 'week') + ' for approval?', ok: 'Send', html: '<p>' + list.map(function (w) { return esc(Menu.menuOf(w.menu).name + ', ' + Menu.weekText(w.start)); }).join('<br>') + '</p>' }).then(function (yes) {
      if (!yes) return;
      var sent = 0;
      list.reduce(function (p, w) { return p.then(function (ok) { return ok && step('send', target(w)).then(function (r) { if (r) sent++; return r; }); }); }, Promise.resolve(true))
        .then(function () { if (sent) Portal.toast(plural(sent, 'week') + ' sent for approval'); });
    });
  }

  // ------------------------------------------------------------------ dishes (Admin)
  function usage() {
    var out = {}, d = dishes();
    Object.keys(weeks()).forEach(function (k) {
      var w = weeks()[k], here = {};
      [w.rows, w.draft && w.draft.rows].forEach(function (rows) { (rows || []).forEach(function (r) { r.d.forEach(function (c) { if (c && c !== Menu.JOIN) here[Menu.resolveDish(d, c)] = 1; }); }); });
      Object.keys(here).forEach(function (id) { var u = out[id] = out[id] || { weeks: 0, menus: {} }; u.weeks++; u.menus[w.menu] = 1; });
    });
    return out;
  }
  function dishRows(list, used) {
    var q = Menu.cleanName(S.dishSearch), d = dishes();
    var joined = {};
    Object.keys(d).forEach(function (id) { if (d[id].into) { var to = Menu.resolveDish(d, id); (joined[to] = joined[to] || []).push(id); } });
    return list.filter(function (x) { return !q || x.name.indexOf(q) >= 0 || (joined[x.id] || []).some(function (id) { return d[id].name.indexOf(q) >= 0; }); }).map(function (x) {
      var u = used[x.id];
      return '<tr><td><b>' + esc(x.name) + '</b>' + (joined[x.id] || []).map(function (id) { return '<br><small>also written ' + esc(d[id].name) + ' <button type="button" class="btn sm" data-split="' + id + '">Separate</button></small>'; }).join('') + '</td><td>' +
        (u ? Menu.MENUS.filter(function (m) { return u.menus[m.id]; }).map(function (m) { return m.name; }).join(', ') : '—') + '</td><td>' + (u ? plural(u.weeks, 'week') : 'Not used') + '</td><td class="r"><button type="button" class="btn sm" data-rename="' + x.id + '">Rename</button> <button type="button" class="btn sm" data-join="' + x.id + '">Same as…</button></td></tr>';
    }).join('') || '<tr><td colspan="4">No dish with this name.</td></tr>';
  }
  function drawDishes() {
    var list = dishList(), used = usage(), d = dishes(), pairs = Menu.similarPairs(list, (D && D.apart) || []);
    page((pairs.length ? '<div class="card"><h2>Similar names (' + pairs.length + ')</h2><p>Is it one dish written in two ways? Choose the right name: it changes in every menu. You can separate them again later. Doing this now gives a correct cost for each dish later.</p><table class="list">' + pairs.map(function (p) {
      var a = d[p[0]].name, b = d[p[1]].name;
      var use = function (into, from, name) { return '<button type="button" class="btn sm" data-into="' + into + '" data-from="' + from + '">Use ' + esc(name) + '</button>'; };
      return '<tr><td><b>' + esc(a) + '</b> <small>' + plural((used[p[0]] || { weeks: 0 }).weeks, 'week') + '</small></td><td><b>' + esc(b) + '</b> <small>' + plural((used[p[1]] || { weeks: 0 }).weeks, 'week') + '</small></td><td class="r">' + use(p[0], p[1], a) + ' ' + use(p[1], p[0], b) + ' <button type="button" class="btn sm" data-apart="' + p[0] + '" data-with="' + p[1] + '">Different dishes</button></td></tr>';
    }).join('') + '</table></div>' : '') +
      '<div class="card"><div class="bar"><h2>All dishes (' + list.length + ')</h2><div class="push"><input type="search" class="search" id="dishSearch" placeholder="Search a dish" aria-label="Search a dish" value="' + esc(S.dishSearch) + '"></div></div>' +
      '<table class="list"><thead><tr><th>Dish</th><th>Menus</th><th>Used in</th><th></th></tr></thead><tbody id="dishRows">' + dishRows(list, used) + '</tbody></table></div>');
    $('dishSearch').oninput = function () { S.dishSearch = this.value; $('dishRows').innerHTML = dishRows(list, used); };
  }
  function renameDish(id) {
    var name = dishes()[id].name;
    ask({
      title: 'Rename a dish', ok: 'Rename', html: '<p>The name changes in every menu, also in the weeks that are already approved.</p><input type="text" id="dName" maxlength="90" aria-label="Name" value="' + esc(name) + '">',
      value: function () { var v = Menu.cleanName($('dName').value); return v ? (Menu.nameProblem(v) ? '!' + Menu.nameProblem(v) : { id: id, name: v }) : '!Enter the name of the dish.'; }, onOpen: function () { $('dName').select(); }
    }).then(function (v) { if (v && v.name !== name) step('dish', v, name + ' is now ' + v.name); });
  }
  function joinDish(id) {
    var name = dishes()[id].name;
    $('dishes').innerHTML = dishList().filter(function (x) { return x.id !== id; }).map(function (x) { return '<option value="' + esc(x.name) + '"></option>'; }).join('');
    ask({
      title: name + ' is the same dish as…', ok: 'Join them', html: '<p>Every menu will show the name you choose instead of <b>' + esc(name) + '</b>. You can separate them again later.</p><input type="text" id="dInto" list="dishes" autocomplete="off" aria-label="The right name" placeholder="Choose from the list">',
      value: function () { var into = Menu.dishIndex(dishes()).get(Menu.cleanName($('dInto').value)); return into && into !== id ? { from: id, into: into } : '!Choose another dish from the list.'; }, onOpen: function () { $('dInto').focus(); }
    }).then(function (v) { if (v) step('dish-merge', v, name + ' is joined with ' + dishes()[v.into].name); });
  }

  // ------------------------------------------------------------------ Excel import (Admin)
  function drawImport() {
    var f = S.files, h = '<div class="card"><h2>Import menus from Excel</h2><p>Choose the menu files (C2, Senior, Junior and Labour sheets). Nothing is saved until you press Import. A menu that is already here is never overwritten: a different week becomes a draft for you to approve.</p>' +
      '<label class="file btn main"><input type="file" id="files" accept=".xlsx" multiple><span>Choose Excel files…</span></label></div>';
    if (f) {
      var ready = f.weeks.filter(function (w) { return w.how !== 'same' && w.how !== 'busy'; }).length;
      var HOW = { new: ['approved', 'New: approved by you with this import'], draft: ['draft', 'Different from the menu here: becomes a draft'], same: ['', 'Already here, the same'], busy: ['returned', 'Left out: this week has an open draft'] };
      h += '<div class="card"><div class="bar"><h2>' + esc(f.names.join(', ')) + '</h2><div class="push"><button type="button" class="btn" data-do="import-cancel">Cancel</button><button type="button" class="btn ok" data-do="import"' + (ready ? '' : ' disabled') + '>Import ' + plural(ready, 'week') + '</button></div></div>' +
        (f.notes.length ? '<p class="warn"><b>These lines were not understood and are not imported:</b><br>' + f.notes.map(function (n) { return esc(n.sheet + (n.row ? ', row ' + n.row : '') + ': ' + n.text); }).join('<br>') + '</p>' : '<p>Every line of the files was understood.</p>') +
        '<table class="list"><tr><th>Menu</th><th>Week</th><th>Lines</th><th>Dishes</th><th></th></tr>' + f.weeks.map(function (w) {
          return '<tr><td><b>' + esc(Menu.menuOf(w.menu).name) + '</b></td><td>' + esc(Menu.weekText(w.start)) + '</td><td>' + Menu.MEALS.map(function (m) { return m.name + ' ' + w.rows.filter(function (r) { return r.meal === m.id; }).length; }).join(', ') + '</td><td>' +
            w.rows.reduce(function (n, r) { return n + r.d.filter(function (c) { return c && c !== Menu.JOIN; }).length; }, 0) + '</td><td><span class="tag ' + HOW[w.how][0] + '">' + HOW[w.how][1] + '</span></td></tr>';
        }).join('') + '</table></div>';
    }
    page(h);
    $('files').onchange = function () { readFiles(Array.from(this.files)); };
  }
  function readFiles(files) {
    if (!files.length) return;
    Portal.toast('Reading…');
    loadExcel().then(function (E) {
      return Promise.all(files.map(function (file) {
        return file.arrayBuffer().then(function (b) { var book = new E.Workbook(); return book.xlsx.load(b).then(function () { return window.GESMenuExcel.read(book); }); })
          .catch(function () { throw new Error(file.name + ' could not be read. It must be an Excel file (.xlsx).'); });
      }));
    }).then(function (list) {
      var out = { names: files.map(function (f) { return f.name; }), weeks: [], notes: [] }, keys = {};
      list.forEach(function (r) { out.weeks = out.weeks.concat(r.weeks); out.notes = out.notes.concat(r.notes); });
      if (!out.weeks.length) throw new Error('No menu weeks were found. The sheets must be named C2, Senior, Junior or Labour.');
      out.weeks.forEach(function (w) {
        var k = Menu.weekKey(w.menu, w.start), old = weeks()[k];
        if (keys[k]) throw new Error('The week of ' + Menu.weekText(w.start) + ' is in these files twice for ' + Menu.menuOf(w.menu).name + '.');
        keys[k] = true;
        w.how = !old ? 'new' : old.draft ? 'busy' : Menu.sameRows(text(old.rows), w.rows) ? 'same' : 'draft';
      });
      S.files = out;
      draw();
    }).catch(function (e) { S.files = null; draw(); tell('These files cannot be imported', e.message); });
  }
  function runImport() {
    var f = S.files;
    step('import', { fileName: f.names.join(', '), weeks: f.weeks.map(function (w) { return { menu: w.menu, start: w.start, rows: w.rows }; }) }).then(function (r) {
      if (!r) return null;
      S.files = null;
      return tell('Import finished', plural(r.added, 'new week') + ' approved, ' + plural(r.drafts, 'draft') + ' to check, ' + r.same + ' already here' + (r.busy ? ', ' + r.busy + ' left out (open draft)' : '') + '. ' + plural(r.dishes, 'new dish', 'new dishes') + '.')
        .then(function () { if (r.drafts) { S.tab = 'approvals'; draw(); } else go(S.menu, S.start, false); });
    });
  }

  // ------------------------------------------------------------------ clicks
  var ACTIONS = {
    month: askMonth, download: askDownload, edit: startEdit, 'send-all': sendAll, import: runImport,
    'import-cancel': function () { S.files = null; draw(); },
    draft: function () { S.draft = true; draw(); }, approved: function () { S.draft = false; draw(); },
    history: showHistory, approve: approve, return: giveBack, discard: discard,
    mark: function () { S.marking = !S.marking; draw(); },
    send: function (w) { step('send', target(w), 'Sent for approval'); },
    recall: function (w) { step('recall', target(w), 'You can change this week again'); },
    done: function () { leaveEdit().then(draw); },
    'done-send': function () { leaveEdit().then(function () { draw(); var w = weekAt(S.menu, S.start); if (w && w.draft) ACTIONS.send(w); else Portal.toast('Nothing was changed in this week'); }); },
    'done-approve': function () { leaveEdit().then(function () { draw(); var w = weekAt(S.menu, S.start); if (w && w.draft) approve(w); else Portal.toast('Nothing was changed in this week'); }); }
  };
  $('page').addEventListener('click', function (ev) {
    var b = ev.target.closest('button');
    if (!b) return;
    var x = b.dataset;
    if (tags.click(b, S.day)) return;
    if (x.do) ACTIONS[x.do](weekAt(S.menu, S.start));
    else if (x.menu) go(x.menu, S.start, S.draft);
    else if (x.week) go(S.menu, x.week, S.draft);
    else if (x.month) moveMonth(Number(x.month));
    else if (x.day) { S.day = x.day === '0' ? today() : Menu.addDays(S.day, Number(x.day)); draw(); }
    else if (x.open) go(x.open, x.start, true);
    else if (x.act) rowAction(b);
    else if (x.add) addLine(x.add);
    else if (x.rename) renameDish(x.rename);
    else if (x.join) joinDish(x.join);
    else if (x.split) step('dish-split', { id: x.split }, 'Separated');
    else if (x.into) step('dish-merge', { from: x.from, into: x.into }, 'One dish now: ' + dishes()[x.into].name);
    else if (x.apart) step('dish-apart', { a: x.apart, b: x.with }, 'Kept as two dishes');
  });
  $('page').addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.id === 'mainAhead') S.mainAhead = t.checked;
    else if (t.dataset && t.dataset.main) setMain(t);
  });
})();
