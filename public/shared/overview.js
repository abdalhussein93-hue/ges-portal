/*
 * Operations overview: the portal admin's home page.
 *   GESOverview.start(apps)   draws it in #overview, with the camp choice and refresh in #ovBar
 *
 * Every number comes from GET /api/admin/summary (src/services/summary.js), read again every minute.
 * The camp choice applies to everything except "Needs your attention", people and activity,
 * which are always about the whole portal (their headings say so).
 */
(function () {
  'use strict';
  var Portal = window.GESPortal, Shell = window.GESShell;
  var esc = Portal.esc, icon = Shell.icon;
  var box = document.getElementById('overview'), bar = document.getElementById('ovBar');

  var S = {
    data: null, apps: [],
    camp: '',          // '' = all camps
    allTodo: false,    // the whole "needs your attention" list is shown
    loading: false, failed: false,
    tips: []           // what each chart column says: {title, rows: [[value, label, colour]]}
  };
  var TODO_SHOWN = 4, PEOPLE_SHOWN = 12, ACTIVITY_SHOWN = 8, MANY_FAILED = 5;
  var BLUE = '#2a78d6', ORANGE = '#eb6834';
  var HALLS = { Senior: 'Senior Mess', Junior: 'Junior Mess', Worker1: 'Worker 1', Worker2: 'Worker 2', Worker3: 'Worker 3', Worker4: 'Worker 4', Worker5: 'Worker 5' };
  var MARK = {
    'confirmed': ['ok', 'Confirmed', '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.5"/>'],
    'waiting': ['wait', 'Waiting for Chef', '<circle cx="12" cy="12" r="9"/><path d="M12 16.5V8M8.5 11L12 7.5l3.5 3.5"/>'],
    'returned': ['back', 'Returned', '<circle cx="12" cy="12" r="9"/><path d="M16 12H8.5M11.5 8.5L8 12l3.5 3.5"/>'],
    'in progress': ['mid', 'In progress', '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'],
    'not started': ['no', 'Not started', '<circle cx="12" cy="12" r="9"/><path d="M8.5 12h7"/>']
  };

  // ------------------------------------------------------------------ small helpers
  var TZ = 'Asia/Dubai';
  var fmtTime = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  var fmtDate = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short' });
  var fmtWeekday = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short' });
  var fmtLong = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
  function dayDate(day) { return new Date(day + 'T12:00:00Z'); } // noon: the same day in every time zone near camp time
  function num(x) { return Number(x || 0).toLocaleString('en-US'); }
  function aed(x) {
    var n = Number(x || 0);
    return (n < 0 ? '-AED ' : 'AED ') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function plural(n, one, many) { return num(n) + ' ' + (n === 1 ? one : many || one + 's'); }
  function sum(list, key) { return list.reduce(function (n, x) { return n + (x[key] || 0); }, 0); }
  /** Whole percent, but never 100% while one is free, or 0% while one is used. */
  function percent(part, whole) {
    if (!whole || !part) return 0;
    return part === whole ? 100 : Math.min(99, Math.max(1, Math.round(part / whole * 100)));
  }
  function mark(status) {
    var m = MARK[status];
    return '<svg class="st-' + m[0] + '" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' + m[2] + '</svg>';
  }
  function campName(id) { var c = S.data.camps.find(function (x) { return x.id === id; }); return c ? c.name : id; }
  function dataName(key) {
    var p = String(key || '').split('~');
    return p[0] ? (Shell.SHORT[p[0]] || p[0]) + (p[1] ? ' · ' + campName(p[1]) : '') : '';
  }
  function href(appId, campId) {
    var a = S.apps.find(function (x) { return x.id === appId; });
    return (a ? a.path : '/') + (campId && a && a.perCamp ? '?camp=' + encodeURIComponent(campId) : '');
  }
  /** The camps shown now. */
  function shown() { return S.data.camps.filter(function (c) { return !S.camp || c.id === S.camp; }); }
  /** One system's numbers for the camps shown (camps that use it): [{id, name, d}] */
  function numbers(appId) {
    return shown().filter(function (c) { return c[appId]; }).map(function (c) { return { id: c.id, name: c.name, d: c[appId] }; });
  }
  /** Adds up the camps' 7-day lists: [{day, <keys>}] */
  function addTrends(list, keys) {
    return list[0].d.trend.map(function (x, i) {
      var out = { day: x.day };
      keys.forEach(function (k) { out[k] = list.reduce(function (n, c) { return n + c.d.trend[i][k]; }, 0); });
      return out;
    });
  }
  function rows(list) {
    return '<dl class="ov-rows">' + list.map(function (r) {
      var cls = r[2] ? ' class="warn"' : '';
      return '<div><dt' + cls + '>' + esc(r[0]) + '</dt><dd' + cls + '>' + esc(r[1]) + '</dd></div>';
    }).join('') + '</dl>';
  }

  // ------------------------------------------------------------------ header: camp choice, time, refresh
  function drawBar() {
    var camps = S.data ? S.data.camps : [];
    bar.innerHTML = (camps.length > 1 ? '<div class="ov-pills" role="group" aria-label="Camp">' +
      [{ id: '', name: 'All camps' }].concat(camps).map(function (c) {
        return '<button type="button" data-key="camp:' + esc(c.id) + '" data-camp="' + esc(c.id) + '" aria-pressed="' + (c.id === S.camp) + '">' + esc(c.name) + '</button>';
      }).join('') + '</div>' : '') +
      (S.data ? '<span class="ov-state' + (S.failed ? ' old' : '') + '"><i></i>' + (S.failed ? 'Could not refresh. These numbers are from ' : 'Updated ') + esc(fmtTime.format(new Date(S.data.at))) + '</span>' +
        '<button type="button" class="ov-refresh" data-key="refresh" id="ovRefresh"' + (S.loading ? ' disabled' : '') + '>' + icon('refresh') + 'Refresh</button>' : '');
    bar.hidden = !S.data;
  }

  // ------------------------------------------------------------------ beds
  function hero() {
    var list = numbers('camp').filter(function (c) { return c.d.beds; });
    var one = S.camp ? campName(S.camp) : S.data.camps.length === 1 ? S.data.camps[0].name : '';
    var h = '<section class="ov-hero"><div class="top"><h2>Beds occupied now' + (one ? ' · ' + esc(one) : ' · all camps') + '</h2>' +
      '<a class="ov-open" data-key="open:camp" href="' + esc(href('camp')) + '">Open Camp Management</a></div>';
    if (!list.length) return h + '<div class="ov-figure"><p><b>No beds yet</b><br>Add blocks and rooms in Camp Management.</p></div></section>';
    var all = list.map(function (c) { return c.d; });
    var beds = sum(all, 'beds'), occ = sum(all, 'occupied'), res = sum(all, 'reserved'), vac = sum(all, 'vacant');
    var parts = [['occ', 'Occupied', occ], ['res', 'Reserved', res], ['vac', 'Vacant', vac], ['oth', 'Other', beds - occ - res - vac]];
    var transfers = sum(all, 'transfers');
    return h + '<div class="ov-figure"><strong>' + percent(occ, beds) + '%</strong><p><b>' + num(vac) + '</b> ' + (vac === 1 ? 'bed is' : 'beds are') + ' vacant<br>' +
        num(occ) + ' of ' + plural(beds, 'bed') + ' occupied, in ' + plural(sum(all, 'blocks'), 'block') + '</p></div>' +
      '<div class="ov-split" aria-hidden="true">' + parts.map(function (p) { return p[2] ? '<i class="k-' + p[0] + '" style="flex-grow:' + p[2] + '"></i>' : ''; }).join('') + '</div>' +
      '<div class="ov-parts">' + parts.map(function (p) {
        return p[0] === 'oth' && !p[2] ? '' : '<div><span><i class="k-' + p[0] + '"></i>' + p[1] + '</span><b>' + num(p[2]) + '</b></div>';
      }).join('') + '</div>' +
      '<div class="ov-today"><span>Recorded today:</span><span><b>' + num(sum(all, 'checkIns')) + '</b> check-in' + (sum(all, 'checkIns') === 1 ? '' : 's') + '</span>' +
        '<span><b>' + num(sum(all, 'checkOuts')) + '</b> check-out' + (sum(all, 'checkOuts') === 1 ? '' : 's') + '</span>' +
        (transfers ? '<span><b>' + num(transfers) + '</b> transfer' + (transfers === 1 ? '' : 's') + '</span>' : '') + '</div></section>';
  }

  // ------------------------------------------------------------------ what needs the admin (always the whole portal)
  function todo() {
    var out = [], p = S.data.portal;
    function add(level, ic, title, text, link, go) { out.push({ level: level, ic: ic, title: title, text: text, href: link, go: go }); }
    (S.data.hiddenBlocks || []).forEach(function (h) {
      add('red', 'alert', plural(h.blocks, 'block') + ' nobody can see', plural(h.beds, 'bed') + ' (' + num(h.occupied) + ' occupied) belong to "' + h.name + '", which is ' +
        (h.deletedCampId ? 'deleted' : 'not in the camp list') + '.', '/admin#camps', h.deletedCampId ? 'Restore' : 'Check');
    });
    if (p.failedLogins) add(p.failedLogins >= MANY_FAILED ? 'red' : 'amber', 'key', plural(p.failedLogins, 'failed sign-in'), 'In the last 24 hours', '/admin#activity', 'See who');
    if (p.conflicts) add('red', 'alert', plural(p.conflicts, 'time') + ' a change was partly lost', 'Two people changed the same record, last 24 hours', '/admin#activity', 'See');
    S.data.camps.forEach(function (c) {
      if (c.camp && c.camp.pendingApprovals) add('amber', 'camp', plural(c.camp.pendingApprovals, 'request') + ' to approve', 'Camp Management · ' + c.name, href('camp'), 'Review');
      var en = c.camp && c.camp.entries;
      if (en && en.unconfirmed && en.oldest && Date.parse(S.data.at) - Date.parse(en.oldest) > 12 * 3600000) {
        add('amber', 'camp', plural(en.unconfirmed, 'check in/out entry', 'check in/out entries') + ' not confirmed', 'Waiting more than 12 hours · Camp Management · ' + c.name, href('camp'), 'Open');
      }
      if (c.manpower && c.manpower.toConfirm) add('amber', 'manpower', plural(c.manpower.toConfirm, 'departure') + ' to confirm', 'Vacation should have started · Manpower · ' + c.name, href('manpower', c.id), 'Confirm');
      if (c.costing && c.costing.pendingRequests) add('amber', 'costing', plural(c.costing.pendingRequests, 'change request'), 'Daily Costing · ' + c.name, href('costing', c.id), 'Review');
      if (c.costing && c.costing.lateChef) add('amber', 'costing', plural(c.costing.lateChef, 'day') + ' still waiting for the Chef', 'From yesterday or earlier · Daily Costing · ' + c.name, href('costing', c.id), 'Open');
      if (c.costing && c.costing.yesterday === 'in progress') add('amber', 'costing', 'Yesterday was not sent to the Chef', 'Daily Costing · ' + c.name, href('costing', c.id), 'Open');
      if (c.petty && c.petty.balance < 0) add('red', 'petty', 'Petty cash balance below zero', aed(c.petty.balance) + ' · Petty Cash · ' + c.name, href('petty', c.id), 'Check');
      if (c.costing && c.costing.yesterday === 'returned') add('amber', 'costing', 'Yesterday was returned, not sent again', 'Daily Costing · ' + c.name, href('costing', c.id), 'Open');
    });
    S.data.camps.forEach(function (c) {
      if (!c.menu) return;
      if (c.menu.waiting) add('amber', 'menu', plural(c.menu.waiting, 'menu week') + ' to approve', 'Sent by the Executive Chef · Menu · ' + c.name, href('menu'), 'Review');
      if (c.menu.nextSoon && c.menu.nextMissing.length) add('amber', 'menu', 'Next week\'s menu is not approved yet', c.menu.nextMissing.join(', ') + ' · from ' + fmtDate.format(dayDate(c.menu.nextStart)) + ' · Menu · ' + c.name, href('menu'), 'Open');
    });
    S.data.camps.forEach(function (c) {
      if (c.menucost && c.menucost.waiting) add('amber', 'menucost', plural(c.menucost.waiting, 'recipe') + ' to approve', 'Sent by the Executive Chef · Menu Costing · ' + c.name, href('menucost'), 'Review');
    });
    S.data.camps.forEach(function (c) {
      if (!c.parcel) return;
      var below = c.parcel.below;
      if (below.length) add('red', 'parcel', 'Parcels: companies below zero', below.map(function (b) { return b.meal + (b.day === c.parcel.today ? ' today: ' : ' yesterday: ') + b.companies; }).join(', ') + ' · more parcels and entries than people · Parcel Orders · ' + c.name, href('parcel', c.id), 'Check');
      if (c.parcel.unlinked) add('amber', 'parcel', plural(c.parcel.unlinked, 'company name') + ' not recognised', 'Written differently in Dining Halls and Camp Management · Parcel Orders · ' + c.name, href('parcel', c.id), 'Link');
    });
    if (p.blockedChanges) add('amber', 'shield', plural(p.blockedChanges, 'blocked change'), 'Stopped by the permission rules, last 24 hours', '/admin#activity', 'See');
    if (p.tempPasswords) add('amber', 'users', plural(p.tempPasswords, 'account') + ' with a temporary password', (p.tempPasswords === 1 ? 'This person has' : 'These people have') + ' not chosen their own yet', '/admin#users', 'See who');
    var red = out.filter(function (x) { return x.level === 'red'; });
    return red.concat(out.filter(function (x) { return x.level !== 'red'; }));
  }

  function attention() {
    var list = todo(), red = list.some(function (x) { return x.level === 'red'; });
    var h = '<section class="ov-card ov-todo"><div class="ov-head"><div><h2>Needs your attention</h2><p class="sub">All camps and the portal</p></div>' +
      (list.length ? '<span class="count' + (red ? ' red' : '') + '">' + list.length + '</span>' : '') + '</div>';
    if (!list.length) {
      return h + '<div class="ov-clear"><span class="ic">' + icon('shield') + '</span><b>All clear</b><span>Nothing is waiting for you right now.</span></div></section>';
    }
    return h + '<ul class="ov-list' + (S.allTodo ? ' all' : '') + '">' + (S.allTodo ? list : list.slice(0, TODO_SHOWN)).map(function (x, i) {
      return '<li><a class="' + x.level + '" data-key="todo:' + i + '" href="' + esc(x.href) + '"><span class="ic">' + icon(x.ic) + '</span><span><b>' +
        (x.level === 'red' ? '<span class="sr">Important: </span>' : '') + esc(x.title) + '</b><small>' + esc(x.text) + '</small></span><span class="go">' + esc(x.go) + ' →</span></a></li>';
    }).join('') + '</ul>' + (list.length > TODO_SHOWN ? '<button type="button" class="ov-more" data-key="more" id="ovMore" aria-expanded="' + S.allTodo + '">' +
      (S.allTodo ? 'Show fewer' : 'Show ' + (list.length - TODO_SHOWN) + ' more') + '</button>' : '') + '</section>';
  }

  // ------------------------------------------------------------------ one card for each system
  function system(id, list, inner) {
    var a = S.apps.find(function (x) { return x.id === id; });
    if (!a) return '';
    var camp = S.camp || (list.length === 1 ? list[0].id : '');
    return '<a class="ov-card ov-sys" data-key="open:' + id + '" href="' + esc(href(id, camp)) + '" style="--c:' + esc(a.color) + '">' +
      '<div class="name"><span class="ic">' + icon(id) + '</span><span>' + esc(Shell.SHORT[id] || a.name) + '</span><em aria-hidden="true">→</em></div>' +
      (list.length ? inner(list.map(function (c) { return c.d; }), list) : '<div class="label none">Not set up' + (S.camp ? ' for this camp' : '') + ' yet</div>') + '</a>';
  }
  function value(v, label, word) { return '<div class="value' + (word ? ' word' : '') + '">' + esc(v) + '</div><div class="label">' + esc(label) + '</div>'; }

  function systems() {
    return system('dining', numbers('dining'), function (all) {
      // meal ids in time order, with the names the Admins gave them (Dining Halls settings)
      var ids = [], names = {};
      all.forEach(function (d) {
        (d.meals || [{ id: 'Breakfast', name: 'Breakfast' }, { id: 'Lunch', name: 'Lunch' }, { id: 'Dinner', name: 'Dinner' }]).forEach(function (m) {
          if (ids.indexOf(m.id) < 0) { ids.push(m.id); names[m.id] = m.name; }
        });
      });
      var meals = ids.map(function (m) { return [names[m], num(all.reduce(function (n, d) { return n + (d.byMeal[m] || 0); }, 0))]; });
      var now = all.every(function (d) { return d.meal === all[0].meal; }) ? ' · now: ' + (all[0].mealName || all[0].meal) : '';
      var refused = sum(all, 'denied');
      return value(num(sum(all, 'total')), 'meals scanned today' + now) + rows(meals.concat(refused ? [['Refused scans', num(refused), true]] : []));
    }) +
    system('costing', numbers('costing'), function (all, list) {
      var waiting = sum(all, 'pendingRequests');
      var chef = sum(all, 'waitingChef');
      var more = (chef ? [['Days waiting for the Chef', num(chef)]] : []).concat(waiting ? [['Change requests', num(waiting), true]] : []);
      if (all.length > 1) {
        var done = all.filter(function (d) { return d.today === 'confirmed'; }).length;
        return value(done + ' of ' + all.length, 'camps confirmed today') +
          rows(list.map(function (c) { return [c.name, MARK[c.d.today][1]]; }).concat(more));
      }
      var d = all[0];
      return value(MARK[d.today][1], d.today === 'confirmed' && d.confirmedBy ? 'today, by ' + d.confirmedBy : 'today\'s entry', true) +
        rows([['Items entered today', num(d.itemsToday)], ['Yesterday', MARK[d.yesterday][1]],
          ['Last confirmed day', d.lastConfirmed ? fmtDate.format(dayDate(d.lastConfirmed)) : 'None']].concat(more));
    }) +
    system('manpower', numbers('manpower'), function (all) {
      return value(num(sum(all, 'mainList')), 'staff on the Main List') +
        rows([['On leave today', num(sum(all, 'onLeave'))]].concat(sum(all, 'toConfirm') ? [['Departures to confirm', num(sum(all, 'toConfirm')), true]] : [],
          [['Leaving', num(sum(all, 'leaving'))], ['All records', num(sum(all, 'total'))]]));
    }) +
    system('duty', numbers('duty'), function (all, list) {
      return value(num(sum(all, 'staff')), 'staff on the Duty Board') +
        rows([['Departments', num(sum(all, 'depts'))]].concat(list.length > 1 ? list.map(function (c) { return [c.name, plural(c.d.staff, 'person', 'people')]; }) : []));
    }) +
    system('petty', numbers('petty'), function (all, list) {
      var balance = sum(all, 'balance');
      var waiting = sum(all, 'waitingMoney');
      return value(aed(balance), 'cash on hand' + (list.length > 1 ? ', all camps' : '')) +
        rows([['Not yet reimbursed', aed(sum(all, 'awaiting'))], ['Claims to submit', num(sum(all, 'toSubmit'))]]
          .concat(waiting ? [['Sent, waiting for the money', plural(waiting, 'claim') + ' · ' + aed(sum(all, 'waitingAmount')), true]] : [])
          .concat(list.length > 1 ? list.map(function (c) { return [c.name, aed(c.d.balance), c.d.balance < 0]; }) : []));
    }) +
    system('menu', numbers('menu'), function (all) {
      var m = all[0]; // one camp only
      return value(m.thisWeek + ' of ' + m.menus, 'menus approved for this week') +
        rows([['Next week, from ' + fmtDate.format(dayDate(m.nextStart)), m.nextWeek + ' of ' + m.menus, m.nextSoon && m.nextMissing.length > 0]]
          .concat(m.waiting ? [['Weeks to approve', num(m.waiting), true]] : []).concat(m.drafts ? [['Drafts', num(m.drafts)]] : []));
    }) +
    system('menucost', numbers('menucost'), function (all) {
      var m = all[0]; // one camp only
      return value(num(m.recipes), 'recipes' + (m.menus.length ? ' · cost per person a day:' : '')) +
        rows(m.menus.map(function (x) { return [x.name, (x.gaps ? 'at least ' : '') + x.average.toFixed(2), x.target > 0 && x.average > x.target]; })
          .concat(m.unknown ? [['Dishes without a full cost', num(m.unknown), true]] : []).concat(m.waiting ? [['Recipes to approve', num(m.waiting), true]] : []));
    }) +
    system('parcel', numbers('parcel'), function (all) {
      var below = all.reduce(function (n, d) { return n + d.meals.reduce(function (k, m) { return k + m.below; }, 0); }, 0), names = [], by = {};
      all.forEach(function (d) { d.meals.forEach(function (m) { if (!by[m.name]) { by[m.name] = 0; names.push(m.name); } by[m.name] += m.parcel; }); });
      return value(num(sum(all, 'parcels')), 'parcels ordered today') +
        rows(names.map(function (n) { return [n, num(by[n])]; }).concat(below ? [['Companies below zero', num(below), true]] : []));
    });
  }

  // ------------------------------------------------------------------ charts
  /** Round numbers from 0 up to at least `max`, four steps or fewer. */
  function ticks(max) {
    var step = Math.pow(10, Math.max(0, Math.floor(Math.log10(max / 4))));
    while (max / step > 4) step = max / (step * 2) <= 4 ? step * 2 : max / (step * 5) <= 4 ? step * 5 : step * 10;
    var out = [0];
    while (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
    return out;
  }
  function compact(n, top) { return top >= 10000 ? (n ? n / 1000 + 'K' : '0') : num(n); }

  /**
   * Columns for the last 7 days, with a tooltip on each day and the same numbers in a table.
   * @param {string} id       unique on the page (keeps the open table and keyboard place after a refresh)
   * @param {object[]} days   [{day, <key>}]
   * @param {Array} series    [[key, label, colour]], one or two
   */
  function columns(id, days, series, empty) {
    var max = Math.max.apply(null, days.map(function (d) { return Math.max.apply(null, series.map(function (s) { return d[s[0]]; })); }));
    var h = series.length > 1 ? '<div class="ov-legend">' + series.map(function (s) { return '<span><i style="background:' + s[2] + '"></i>' + esc(s[1]) + '</span>'; }).join('') + '</div>' : '';
    if (!max) return h + '<div class="ov-empty">' + esc(empty) + '</div>';
    var t = ticks(max), top = t[t.length - 1], last = days.length - 1;
    var best = days.findIndex(function (d) { return d[series[0][0]] === max; }); // one series: name the highest day and today
    h += '<div class="plot" role="group" aria-label="Last 7 days">' + t.map(function (v) {
      return '<div class="tick' + (v ? '' : ' zero') + '" style="bottom:' + (v / top * 100) + '%" aria-hidden="true"><span>' + compact(v, top) + '</span></div>';
    }).join('') + '<div class="cols">' + days.map(function (d, i) {
      var date = dayDate(d.day);
      var tip = { title: (i === last ? 'Today so far, ' : '') + fmtLong.format(date), rows: series.map(function (s) { return [num(d[s[0]]), s[1], s[2]]; }) };
      S.tips.push(tip);
      return '<div class="col' + (i === last ? ' now' : '') + '" tabindex="0" role="img" data-key="' + id + ':' + d.day + '" data-tip="' + (S.tips.length - 1) + '" aria-label="' +
        esc(tip.title + ': ' + tip.rows.map(function (r) { return r[0] + ' ' + r[1]; }).join(', ')) + '">' +
        series.map(function (s, k) {
          var v = d[s[0]], label = series.length === 1 && v && (i === last || i === best);
          return v || label ? '<i' + (k ? ' class="two"' : '') + ' style="height:' + (v / top * 100) + '%">' + (label ? '<b>' + num(v) + '</b>' : '') + '</i>' : '';
        }).join('') + '<span class="day" aria-hidden="true">' + (i === last ? 'Today' : esc(fmtWeekday.format(date))) + '<br>' + esc(fmtDate.format(date).split(' ')[0]) + '</span></div>';
    }).join('') + '</div></div>';
    return h;
  }
  function table(id, days, series) {
    return '<details class="ov-nums" data-open="' + id + '"><summary data-key="' + id + ':table">Show the numbers</summary><table><thead><tr><th scope="col">Day</th>' +
      series.map(function (s) { return '<th scope="col">' + esc(s[1]) + '</th>'; }).join('') + '</tr></thead><tbody>' + days.map(function (d, i) {
        return '<tr><td>' + esc(fmtWeekday.format(dayDate(d.day)) + ' ' + fmtDate.format(dayDate(d.day))) + (i === days.length - 1 ? ' (today so far)' : '') + '</td>' +
          series.map(function (s) { return '<td>' + num(d[s[0]]) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></details>';
  }

  function mealsChart() {
    var list = numbers('dining');
    if (!list.length) return '';
    var days = addTrends(list, ['meals']), series = [['meals', 'Meals scanned', BLUE]], halls = {};
    var label = Object.assign({}, HALLS), order = Object.keys(HALLS);
    list.forEach(function (c) {
      Object.keys(c.d.byHall).forEach(function (k) { halls[k] = (halls[k] || 0) + c.d.byHall[k]; });
      (c.d.halls || []).forEach(function (h) { label[h.id] = h.label; if (order.indexOf(h.id) < 0) order.push(h.id); }); // names from Dining Halls settings
    });
    var names = Object.keys(halls).sort(function (a, b) {
      var x = order.indexOf(a), y = order.indexOf(b);
      return (x < 0 ? 99 : x) - (y < 0 ? 99 : y);
    });
    return '<section class="ov-card ov-chart"><div class="ov-head"><div><h2>Meals scanned</h2><p class="sub">Dining Halls, last 7 days</p></div></div>' +
      columns('meals', days, series, 'No meals scanned in the last 7 days.') +
      (names.length ? '<div class="ov-halls"><span>Today by hall:</span>' + names.map(function (k) { return '<span>' + esc(label[k] || k) + ' <b>' + num(halls[k]) + '</b></span>'; }).join('') + '</div>' : '') +
      table('meals', days, series) + '</section>';
  }

  function movesChart() {
    var list = numbers('camp').filter(function (c) { return c.d.blocks; });
    if (!list.length) return '';
    var days = addTrends(list, ['checkIns', 'checkOuts']);
    var series = [['checkIns', 'Check-ins', BLUE], ['checkOuts', 'Check-outs', ORANGE]];
    return '<section class="ov-card ov-chart"><div class="ov-head"><div><h2>Check-ins and check-outs</h2><p class="sub">Camp Management, last 7 days</p></div></div>' +
      columns('moves', days, series, 'No check-ins or check-outs in the last 7 days.') +
      '<p class="ov-note">These are History Log records. One Quick Entry counts as one record, even for several beds.</p>' +
      table('moves', days, series) + '</section>';
  }

  function costingWeek() {
    var list = numbers('costing');
    if (!list.length) return '';
    return '<section class="ov-card ov-cost"><div class="ov-head"><div><h2>Daily Costing entries</h2><p class="sub">Was each of the last 7 days entered, sent to the Chef and confirmed?</p></div>' +
      '<div class="ov-legend">' + Object.keys(MARK).map(function (k) { return '<span>' + mark(k) + MARK[k][1] + '</span>'; }).join('') + '</div></div>' +
      list.map(function (c) {
        return (list.length > 1 ? '<h3 class="camp-name">' + esc(c.name) + '</h3>' : '') + '<div class="week">' + c.d.trend.map(function (x, i) {
          var d = dayDate(x.day), now = i === c.d.trend.length - 1;
          return '<div class="' + MARK[x.status][0] + (now ? ' now' : '') + '" role="img" aria-label="' + esc(fmtLong.format(d) + ': ' + MARK[x.status][1]) + '">' + mark(x.status) +
            '<b>' + (now ? 'Today' : esc(fmtWeekday.format(d))) + '</b>' + esc(fmtDate.format(d)) + '<span class="word"><br>' + MARK[x.status][1] + '</span></div>';
        }).join('') + '</div>';
      }).join('') + '</section>';
  }

  // ------------------------------------------------------------------ blocks, people, activity
  function blocks() {
    var list = numbers('camp');
    return '<section class="ov-card ov-blocks"><div class="ov-head"><div><h2>Occupancy by block</h2><p class="sub">How full each block is now, and how many beds are left</p></div></div>' +
      '<div class="ov-legend"><span><i style="background:' + BLUE + '"></i>Occupied</span><span><i style="background:' + ORANGE + '"></i>Reserved</span><span><i class="track"></i>Other beds</span></div>' +
      (list.map(function (c) {
        return '<div class="camp-row"><h3>' + esc(c.name) + '</h3><span>' + (c.d.beds ? '<b>' + percent(c.d.occupied, c.d.beds) + '%</b> · ' + num(c.d.occupied) + ' of ' + num(c.d.beds) : 'No beds yet') + '</span></div>' +
          c.d.blockList.map(function (b) {
            var p = percent(b.occupied, b.beds);
            return '<div class="block"><span class="nm">' + esc(b.name) + '</span>' + (b.beds
              ? '<span class="bar" aria-hidden="true">' + (b.occupied ? '<i style="width:' + (b.occupied / b.beds * 100) + '%"></i>' : '') +
                (b.reserved ? '<i class="res" style="width:' + (b.reserved / b.beds * 100) + '%"></i>' : '') + '</span><span class="p">' + p + '%</span>' +
                '<span class="v">' + (b.occupied === b.beds ? 'Full' : '<b>' + num(b.vacant) + '</b> vacant' + (b.reserved ? ' · ' + num(b.reserved) + ' reserved' : '')) + '</span>'
              : '<span class="bar" aria-hidden="true"></span><span class="p">—</span><span class="v">No beds yet</span>') + '</div>';
          }).join('');
      }).join('') || '<div class="ov-empty">Camp Management is not set up yet.</div>') + '</section>';
  }

  function people() {
    var p = S.data.portal, more = p.online.length - PEOPLE_SHOWN;
    return '<section class="ov-card"><div class="ov-head"><div><h2>Working now' + (p.online.length ? ': ' + num(p.online.length) : '') + '</h2><p class="sub">Whole portal · ' +
        plural(p.users, 'active account') + ' · ' + plural(p.signIns, 'sign-in') + ' in the last 24 hours</p></div><a class="ov-link" data-key="users" href="/admin#users">Users →</a></div>' +
      '<div class="ov-people">' + (p.online.slice(0, PEOPLE_SHOWN).map(function (n) { return '<span><i></i>' + esc(n) + '</span>'; }).join('') || '<p>Nobody has a system open right now.</p>') +
        (more > 0 ? '<span>+' + more + ' more</span>' : '') + '</div></section>';
  }

  function activity() {
    var today = fmtDate.format(new Date(S.data.at));
    return '<section class="ov-card"><div class="ov-head"><div><h2>Latest activity</h2><p class="sub">Whole portal</p></div><a class="ov-link" data-key="activity" href="/admin#activity">Full log →</a></div>' +
      '<ul class="ov-acts">' + (S.data.recent.slice(0, ACTIVITY_SHOWN).map(function (a) {
        var act = Shell.ACTIONS[a.action] || [a.action, ''], at = new Date(a.at), day = fmtDate.format(at), where = dataName(a.appId);
        return '<li><i class="' + esc(act[1]) + '"></i><div><b>' + esc(a.username || 'System') + '</b> ' + esc(act[0]) + (where ? '<small>' + esc(where) + '</small>' : '') + '</div>' +
          '<time>' + (day === today ? '' : esc(day) + ' ') + esc(fmtTime.format(at)) + '</time></li>';
      }).join('') || '<li><i></i><div>No activity yet.</div></li>') + '</ul></section>';
  }

  // ------------------------------------------------------------------ drawing (keeps the keyboard place and open tables)
  function draw() {
    var focus = document.activeElement && document.activeElement.getAttribute('data-key');
    var open = [].map.call(box.querySelectorAll('details[open]'), function (d) { return d.dataset.open; });
    hideTip();
    S.tips = [];
    if (S.camp && !S.data.camps.some(function (c) { return c.id === S.camp; })) S.camp = ''; // the camp was deleted
    drawBar();
    box.innerHTML = hero() + attention() + systems() + mealsChart() + movesChart() + costingWeek() + blocks() +
      '<div class="ov-side">' + people() + activity() + '</div>';
    var charts = box.querySelectorAll('.ov-chart');
    if (charts.length === 1) charts[0].style.gridColumn = '1/-1';
    box.hidden = false;
    open.forEach(function (id) { var d = box.querySelector('details[data-open="' + id + '"]'); if (d) d.open = true; });
    restoreFocus(focus);
  }
  function restoreFocus(key) {
    if (!key) return;
    var el = [].find.call(document.querySelectorAll('#ovBar [data-key], #overview [data-key]'), function (x) { return x.getAttribute('data-key') === key; });
    if (el && el !== document.activeElement) el.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ tooltip (mouse, touch and keyboard)
  var tip = document.createElement('div');
  tip.className = 'ov-tip';
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true'); // each column already says the same to screen readers
  document.body.appendChild(tip);
  var tipOn = null; // the column the tooltip is about
  function hideTip() { tip.hidden = true; tipOn = null; }
  function placeTip() {
    var c = tipOn.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, c.left + c.width / 2 - w / 2)) + 'px';
    tip.style.top = (c.top - h - 8 < 8 ? c.bottom + 44 : c.top - h - 8) + 'px';
  }
  function showTip(e) {
    var col = e.target.closest && e.target.closest('[data-tip]');
    if (!col) { hideTip(); return; }
    var t = S.tips[col.dataset.tip];
    tip.textContent = '';
    var title = document.createElement('div');
    title.textContent = t.title;
    tip.appendChild(title);
    t.rows.forEach(function (r) {
      var row = document.createElement('div'), key = document.createElement('i'), val = document.createElement('b');
      row.className = 'r';
      key.style.background = r[2];
      val.textContent = r[0];
      row.appendChild(key); row.appendChild(val); row.appendChild(document.createTextNode(r[1]));
      tip.appendChild(row);
    });
    tip.hidden = false;
    tipOn = col;
    placeTip();
  }
  box.addEventListener('pointerover', showTip);
  box.addEventListener('pointerleave', hideTip);
  box.addEventListener('focusin', showTip);
  box.addEventListener('focusout', hideTip);
  window.addEventListener('scroll', function () { // moving to a column with the keyboard can scroll the page
    if (tipOn && tipOn === document.activeElement) placeTip(); else hideTip();
  }, { passive: true });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hideTip(); });

  // ------------------------------------------------------------------ actions and loading
  bar.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'ovRefresh') { load(); return; }
    S.camp = b.dataset.camp;
    draw();
  });
  box.addEventListener('click', function (e) {
    if (e.target.closest('#ovMore')) { S.allTodo = !S.allTodo; draw(); }
    if (e.target.closest('#ovRetry')) load();
  });

  function load() {
    if (S.loading) return;
    S.loading = true;
    var focus = document.activeElement && document.activeElement.getAttribute('data-key');
    if (S.data) drawBar();
    Portal.api('GET', '/api/admin/summary').then(function (data) {
      var first = !S.data;
      S.loading = false; S.failed = false; S.data = data;
      draw();
      box.classList.toggle('first', first);
    }, function (e) {
      S.loading = false;
      if (e && (e.status === 401 || e.status === 403)) return;
      S.failed = true;
      if (S.data) { drawBar(); return; } // keep the last numbers, and say how old they are
      box.hidden = false;
      box.innerHTML = '<section class="ov-card ov-fail" role="alert"><h2>The overview could not be loaded</h2><p>' + esc((e && e.message) || 'Cannot reach the server.') +
        ' You can still open every system from the menu.</p><button type="button" id="ovRetry">Try again</button></section>';
    }).then(function () { restoreFocus(focus); });
  }

  window.GESOverview = {
    start: function (apps) {
      S.apps = apps;
      load();
      setInterval(function () { if (document.visibilityState === 'visible') load(); }, 60000);
      document.addEventListener('visibilitychange', function () { // back to this tab: fresh numbers at once
        if (document.visibilityState === 'visible' && S.data && Date.now() - new Date(S.data.at).getTime() > 60000) load();
      });
    }
  };
})();
