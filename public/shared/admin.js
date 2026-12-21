/*
 * Administration (portal admins): users, camps, backups and import, activity log.
 * The address shows the page: /admin#users, #camps, #backups, #activity.
 * The server checks every action; this page only makes them easy to do.
 */
(function () {
  'use strict';
  var Portal = window.GESPortal, Shell = window.GESShell;
  var esc = Portal.esc, api = Portal.api, icon = Shell.icon;
  var $ = function (id) { return document.getElementById(id); };
  var each = function (root, sel, fn) { [].forEach.call(root.querySelectorAll(sel), fn); };

  var PAGES = {
    users: ['Users', 'Who can sign in, and what each person can see and do.'],
    camps: ['Camps', 'The camps used by every system.'],
    backups: ['Backups and import', 'Copies of the data, and bringing data in from a desktop program.'],
    activity: ['Activity log', 'Sign-ins, account changes, blocked changes, imports and downloads.']
  };
  var FIRST_CAMP = 'gv';
  /** The choices for a person in one system: [['', 'No access'], ['viewer', 'Viewer'], ...] */
  function rolesOf(a) { return [['', 'No access']].concat(a.roles.map(function (r) { return [r, Portal.roleLabel(a.id, r)]; })); }
  var TINY = { camp: 'Camp', manpower: 'Manpower', costing: 'Costing', duty: 'Duty', dining: 'Dining', petty: 'Petty Cash', menu: 'Menu', menucost: 'Menu Cost', parcel: 'Parcels', assets: 'Assets', rooms: 'Rooms' };
  /** What each role can do in each system (shown while choosing, and in the guide). */
  var CAN = {
    camp: {
      viewer: 'Sees everything except Location Profit.',
      operator: 'Check in and out, reservations, resident details, bathrooms and housekeeping. Bed changes may need Admin approval.',
      admin: 'Everything: blocks, rooms, companies, approvals and Location Profit.'
    },
    manpower: { viewer: 'Sees the staff list and reports.', operator: 'Adds and changes staff, leave and timesheets.', admin: 'Everything, and confirms who left for vacation.' },
    costing: {
      viewer: 'Sees stock, consumption and reports.',
      operator: 'Enters each day and sends it to the Chef; cannot confirm it. Also changes items, prices, budgets and settings.',
      chef: 'Changes the amounts of days waiting for approval, then confirms or returns them. Changes nothing else.',
      admin: 'Everything: confirms, returns, changes and unlocks days, and decides change requests.'
    },
    duty: { viewer: 'Sees the departments ticked below.', operator: 'Manages the departments ticked below.', admin: 'Manages every department.' },
    dining: { viewer: 'Sees records and meal reports.', operator: 'Gate guard: scans cards.', admin: 'Everything: people, cards, settings, reports and backups.' },
    petty: {
      viewer: 'Sees the balance, ledger and claims.',
      operator: 'Enters expenses and top-ups, and marks claims as submitted. Cannot change a closed claim.',
      admin: 'Everything: records the money returned for a claim, undoes it, and restores backups.'
    },
    menu: {
      viewer: 'Sees and prints the approved menus.',
      chef: 'Changes a week and sends it for approval. Nobody else sees it until an Admin approves.',
      admin: 'Everything: approves or returns weeks, brings in Excel files, and tidies dish names.'
    },
    menucost: {
      chef: 'Sees costs and prices. Changes recipes and sends them for approval: costs change only after an Admin approves.',
      admin: 'Everything: approves recipes, links materials to the prices of Daily Costing, and dishes to recipes.'
    },
    parcel: {
      viewer: 'Sees and downloads the orders and the comparison.',
      operator: 'Enters the parcels of each company for today and the coming days.',
      admin: 'Everything: also changes past days, and links company names of Dining Halls to Camp Management.'
    },
    assets: {
      viewer: 'Sees the asset register, scans labels and downloads.',
      operator: 'Adds and changes assets, records transfers, receiving and damage, prints notes and labels.',
      admin: 'Everything: lists, sites and choices, cancels movements, retires assets, and brings in the Excel register.'
    },
    rooms: {
      viewer: 'Searches the camp map for a room.',
      operator: 'Draws rooms and landmarks on the camp map, moves and removes them.',
      admin: 'Everything: puts the layout picture, and opens or closes the search to people who are not signed in.'
    }
  };

  var S = {
    me: null, apps: [], camps: [], deleted: [], users: [],
    depts: [], deptsFailed: [],   // Duty Board departments: [{id, name, campId}]; camps that could not be read
    summary: null, page: 'users', quick: 'all', audit: [], auditShown: 100
  };

  // ------------------------------------------------------------------ small helpers
  var TZ = 'Asia/Dubai';
  var fmtFull = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  var fmtTime = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  var fmtDay = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  function when(iso) { return iso ? fmtFull.format(new Date(iso)) : '—'; }
  function ago(iso) {
    if (!iso) return 'Never';
    var m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 2) return 'Just now';
    if (m < 60) return m + ' min ago';
    if (m < 1440) return Math.round(m / 60) + ' h ago';
    if (m < 43200) { var d = Math.round(m / 1440); return d + (d === 1 ? ' day ago' : ' days ago'); }
    return when(iso);
  }
  function num(x) { return Number(x || 0).toLocaleString('en-US'); }
  function fileSize(bytes) { return bytes < 1048576 ? num(Math.max(1, Math.round(bytes / 1024))) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB'; }
  function plural(n, one, many) { return num(n) + ' ' + (n === 1 ? one : many || one + 's'); }
  function find(list, id) { return list.find(function (x) { return x.id === id; }) || null; }
  function appOf(id) { return find(S.apps, id); }
  function campName(id) { var c = find(S.camps, id) || find(S.deleted, id); return c ? c.name : id; }
  /** 'duty' -> Duty Board; 'duty~al-farah' -> Duty Board · AL FARAH */
  function dataName(key) {
    if (!key) return '';
    var p = String(key).split('~');
    return (Shell.SHORT[p[0]] || p[0]) + (p[1] ? ' · ' + campName(p[1]) : '');
  }
  function initials(u) {
    var parts = String(u.name || u.username).split(/[\s._-]+/).filter(Boolean);
    return ((parts[0] || '?').charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : '')).toUpperCase();
  }
  function avatar(u) {
    var h = 0;
    for (var i = 0; i < u.username.length; i++) h = (h * 31 + u.username.charCodeAt(i)) % 360;
    return '<span class="av' + (u.online ? ' on' : '') + '" style="--h:' + h + '" aria-hidden="true">' + esc(initials(u)) + '</span>';
  }
  function options(list, first) {
    return (first ? '<option value="">' + esc(first) + '</option>' : '') + list.map(function (x) {
      return '<option value="' + esc(x.id) + '">' + esc(Shell.SHORT[x.id] || x.name) + '</option>';
    }).join('');
  }
  /** Fills a <select> and keeps what was chosen. */
  function fill(id, html) { var el = $(id), keep = el.value; el.innerHTML = html; if (keep) el.value = keep; if (el.selectedIndex < 0) el.selectedIndex = 0; }
  function sameSet(a, b) { return a.length === b.length && a.every(function (x) { return b.indexOf(x) >= 0; }); }
  function sameRoles(a, b) { return sameSet(Object.keys(a), Object.keys(b)) && Object.keys(a).every(function (k) { return a[k] === b[k]; }); }
  function anyDialogOpen() { return !!document.querySelector('dialog[open]'); }

  // ------------------------------------------------------------------ questions and messages
  /**
   * Shows a message or a question. `html` must already be escaped.
   * @param {{title, html, ok, cancel, danger, large, sticky, onOpen, value}} o
   *   cancel: null = only one button; sticky: Escape does not close it; value: what OK returns
   * @returns {Promise<any>} true (or value()) for OK, false otherwise
   */
  function ask(o) {
    return new Promise(function (resolve) {
      var d = $('ask'), answer = false, done = false;
      // Cleans up at once: the browser's own "close" event comes a moment later, maybe after the next question opened.
      function finish() {
        if (done) return;
        done = true;
        if (d.open) d.close();
        $('askBody').innerHTML = ''; // a shown password does not stay in the page
        resolve(answer);
      }
      d.className = 'box' + (o.large ? ' large' : '');
      $('askTitle').textContent = o.title;
      $('askBody').innerHTML = o.html || '';
      $('askFoot').innerHTML = (o.cancel === null ? '' : '<button type="button" class="btn ghost" data-x="no">' + esc(o.cancel || 'Cancel') + '</button>') +
        '<button type="button" class="btn ' + (o.danger ? 'solid-red' : 'blue') + '" data-x="yes">' + esc(o.ok || 'OK') + '</button>';
      function yes() { answer = o.value ? o.value() : true; if (answer || !o.value) finish(); }
      $('askFoot').onclick = function (e) {
        var b = e.target.closest('[data-x]');
        if (!b) return;
        if (b.dataset.x === 'yes') yes(); else finish();
      };
      d.onkeydown = function (e) {
        if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); yes(); }
        // without this, the browser closes the window on the second Escape, even a sticky one
        if (e.key === 'Escape') { e.preventDefault(); if (!o.sticky) finish(); }
      };
      d.oncancel = function (e) { e.preventDefault(); if (!o.sticky) finish(); };
      d.onclose = function () { if (!d.open) finish(); };
      d.showModal();
      // a risky action starts on Cancel, so pressing Enter by mistake does nothing
      var start = $('askBody').querySelector('input') || $('askFoot').querySelector(o.danger ? '[data-x=no]' : '[data-x=yes]');
      if (start) start.focus();
      if (o.onOpen) o.onOpen();
    });
  }
  function tell(title, text) { return ask({ title: title, html: '<p>' + esc(text) + '</p>', ok: 'OK', cancel: null }); }

  function showPassword(username, password, title) {
    return ask({
      title: title, ok: 'I have saved it', cancel: null, sticky: true,
      html: '<p>Give this to the person privately. <b>It is shown only once.</b> They choose their own password when they sign in.</p>' +
        '<div class="secret"><span>Username</span><code>' + esc(username) + '</code><span>Temporary password</span><code>' + esc(password) + '</code></div>' +
        '<button type="button" class="btn ghost sm" id="copySecret">' + icon('copy') + 'Copy sign-in details</button>',
      onOpen: function () {
        var b = $('copySecret');
        b.onclick = function () {
          var text = 'GES Operations Portal: ' + location.origin + '\nUsername: ' + username + '\nTemporary password: ' + password;
          var done = navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('no clipboard'));
          done.then(function () { b.textContent = 'Copied'; }, function () { b.textContent = 'Could not copy: select the text above'; });
        };
      }
    });
  }

  function showGuide() {
    ask({
      title: 'What each role can do', large: true, ok: 'Close', cancel: null,
      html: '<table class="guide"><thead><tr><th>System</th><th>Viewer</th><th>Operator</th><th>Admin</th></tr></thead><tbody>' +
        S.apps.map(function (a) {
          var c = CAN[a.id] || {};
          function text(r) { return esc((c[r] || '—').replace('ticked below', 'ticked for them')); }
          return '<tr><th scope="row">' + esc(Shell.SHORT[a.id] || a.name) + '</th>' + ['viewer', 'operator', 'admin'].map(function (r) {
            if (r !== 'operator' || a.roles.indexOf('chef') < 0) return '<td data-l="' + Portal.ROLE_LABEL[r] + '">' + text(r) + '</td>';
            return '<td data-l="' + Portal.ROLE_LABEL[r] + '">' + ['operator', 'chef'].filter(function (x) { return a.roles.indexOf(x) >= 0; }).map(function (x) { return '<p><b>' + esc(Portal.roleLabel(a.id, x)) + ':</b> ' + text(x) + '</p>'; }).join('') + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody></table>' +
        '<p style="margin-top:12px">A person only sees the camps ticked for them, and has the same role in all of those camps. ' +
        '<b>Portal admins</b> are Admin in every system and every camp, and manage these pages.</p>'
    });
  }

  // ------------------------------------------------------------------ loading
  function showLoadError(e) {
    if (e && e.status === 401) return;
    $('loadError').hidden = false;
    $('loadError').innerHTML = '<span><b>Some of this page could not be loaded.</b> ' + esc((e && e.message) || 'Cannot reach the server.') + '</span>' +
      '<button type="button" class="btn red sm" id="retry">Try again</button>';
    $('retry').onclick = function () { location.reload(); };
  }

  function loadUsers() {
    return api('GET', '/api/admin/users').then(function (list) {
      var changed = JSON.stringify(list) !== JSON.stringify(S.users);
      S.users = list;
      if (changed) { renderUsers(); renderCamps(); }
    });
  }

  function loadCamps() {
    return Promise.all([api('GET', '/api/admin/camps'), api('GET', '/api/admin/camps/deleted')]).then(function (r) {
      S.camps = r[0];
      S.deleted = r[1];
      fill('uCamp', options(S.camps, 'All camps'));
      fill('bkCamp', options(S.camps));
      fill('impCamp', options(S.camps));
    });
  }

  function loadDepts() {
    var failed = [];
    return Promise.all(S.camps.map(function (c) {
      return api('GET', '/api/apps/duty/data?camp=' + encodeURIComponent(c.id)).then(function (d) {
        return ((d.doc && d.doc.depts) || []).map(function (x) { return { id: x.id, name: x.name, campId: c.id }; });
      }, function () { failed.push(c.id); return []; });
    })).then(function (lists) { S.depts = [].concat.apply([], lists); S.deptsFailed = failed; });
  }

  /** The camps' numbers (optional: the page works without them). */
  function loadSummary() {
    return api('GET', '/api/admin/summary').then(function (s) { S.summary = s; }, function () { S.summary = null; }).then(renderCamps);
  }

  function reloadCamps() {
    return loadCamps().then(loadDepts).then(function () { renderUsers(); renderCamps(); return Promise.all([loadUsers(), loadSummary()]); });
  }

  // ================================================================== USERS
  /** Camps in use that this person has. */
  function activeCamps(u) { return (u.camps || []).filter(function (id) { return find(S.camps, id); }); }
  function userDepts(u) { return ((u.scopes || {}).duty || {}).depts || []; }
  /** Portal admins and the security at the gates may use any device, unless an admin chose otherwise (as src/domain/devices.js). */
  function openByDefault(isAdmin, apps) {
    var ids = Object.keys(apps);
    return isAdmin || (ids.length === 1 && ids[0] === 'dining' && apps.dining === 'operator');
  }
  var REFUSED_DAYS = 7;
  /** Someone with the right password was refused on another device in the last days. */
  function refusedLately(u) { return !u.disabled && !u.anyDevice && !!u.deviceRefused && Date.now() - new Date(u.deviceRefused.at).getTime() < REFUSED_DAYS * 86400000; }

  function needsDepts(role) { return role === 'operator' || role === 'viewer'; }

  /** Why this person cannot work yet. */
  function problems(u) {
    if (u.isAdmin || u.disabled) return [];
    var out = [];
    if (!Object.keys(u.apps).length) out.push('No system');
    if (!activeCamps(u).length) out.push('No camp');
    if (needsDepts(u.apps.duty) && !S.deptsFailed.length && !userDepts(u).some(function (id) { return find(S.depts, id); })) out.push('No Duty department');
    return out;
  }

  var QUICK = [
    ['all', 'All accounts', function () { return true; }],
    ['online', 'In a system now', function (u) { return u.online; }],
    ['admins', 'Portal admins', function (u) { return u.isAdmin; }],
    ['attention', 'Need attention', function (u) { return problems(u).length > 0; }],
    ['refused', 'Tried another device', refusedLately],
    ['temp', 'Temporary password', function (u) { return u.mustChange && !u.disabled; }],
    ['disabled', 'Disabled', function (u) { return u.disabled; }]
  ];

  function statusChips(u) {
    if (u.disabled) return '<span class="chip">Disabled</span>';
    return (u.online ? '<span class="chip ok">Online</span>' : '<span class="chip">Offline</span>') +
      (u.mustChange ? '<span class="chip warn">Temporary password</span>' : '') +
      (refusedLately(u) ? '<span class="chip bad">Tried another device</span>' : '');
  }

  function userRow(u) {
    var camps = activeCamps(u);
    var bad = problems(u);
    var roles = S.apps.filter(function (a) { return u.apps[a.id]; }).map(function (a) {
      return '<span class="chip r-' + esc(u.apps[a.id]) + '" title="' + esc(a.name) + '">' + icon(a.id) + esc(TINY[a.id] || a.name) + ' · ' + esc(Portal.roleLabel(a.id, u.apps[a.id])) + '</span>';
    }).join('');
    return '<tr data-u="' + esc(u.username) + '">' +
      '<td><div class="person">' + avatar(u) + '<div><b>' + esc(u.name || u.username) + (u.username === S.me.username ? ' (you)' : '') + '</b><small>' + esc(u.username) + '</small></div></div></td>' +
      '<td data-l="Camps"><div class="chips">' + (u.isAdmin ? '<span class="chip full">All camps</span>'
        : camps.map(function (id) { return '<span class="chip">' + esc(campName(id)) + '</span>'; }).join('')) +
        (bad.indexOf('No camp') >= 0 ? '<span class="chip bad">No camp</span>' : '') + '</div></td>' +
      '<td data-l="Systems"><div class="chips">' + (u.isAdmin ? '<span class="chip full">' + icon('shield') + 'Portal admin: everything</span>' : roles) +
        bad.filter(function (x) { return x !== 'No camp'; }).map(function (x) { return '<span class="chip bad">' + esc(x) + '</span>'; }).join('') + '</div></td>' +
      '<td data-l="Status"><div class="chips">' + statusChips(u) + '</div></td>' +
      '<td data-l="Last sign-in" class="nowrap" title="' + esc(when(u.lastLoginAt)) + '">' + esc(ago(u.lastLoginAt)) + '</td>' +
      '<td><button type="button" class="btn ghost sm" data-edit aria-label="Manage ' + esc(u.name || u.username) + '">Manage</button></td></tr>';
  }

  function renderUsers() {
    if (!S.me) return;
    $('userStats').innerHTML = QUICK.map(function (q) {
      var n = S.users.filter(q[2]).length;
      return '<button type="button" class="stat' + ((q[0] === 'attention' || q[0] === 'refused') && n ? ' warn' : '') + '" data-q="' + q[0] + '" aria-pressed="' + (S.quick === q[0]) + '"><b>' + num(n) + '</b><span>' + q[1] + '</span></button>';
    }).join('');
    var text = $('uSearch').value.trim().toLowerCase(), camp = $('uCamp').value, app = $('uApp').value;
    var quick = QUICK.find(function (q) { return q[0] === S.quick; })[2];
    var list = S.users.filter(function (u) {
      if (!quick(u)) return false;
      if (text && (u.username + ' ' + (u.name || '')).toLowerCase().indexOf(text) < 0) return false;
      if (camp && !u.isAdmin && (u.camps || []).indexOf(camp) < 0) return false;
      return !app || !!u.apps[app];
    });
    $('userRows').innerHTML = list.map(userRow).join('') || '<tr><td colspan="6" class="empty">Nobody matches. Change the search or the filters.</td></tr>';
    $('userCount').textContent = list.length === S.users.length ? plural(list.length, 'account') : 'Showing ' + num(list.length) + ' of ' + plural(S.users.length, 'account');
  }

  $('userStats').addEventListener('click', function (e) {
    var b = e.target.closest('[data-q]');
    if (!b) return;
    S.quick = b.dataset.q;
    renderUsers();
    $('userStats').querySelector('[data-q="' + S.quick + '"]').focus();
  });
  $('uSearch').oninput = $('uCamp').onchange = $('uApp').onchange = renderUsers;
  $('guideBtn').onclick = showGuide;
  $('userRows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-u]');
    if (!tr || (window.getSelection && String(window.getSelection()))) return; // selecting text is not a click
    var u = S.users.find(function (x) { return x.username === tr.dataset.u; });
    if (u) openEditor(u);
  });

  // ------------------------------------------------------------------ add / edit a user
  var ed = null; // {user: object|null (new), start: what the form held when it opened}

  function check(name, id, label, on) {
    return '<label class="ck"><input type="checkbox" name="' + name + '" value="' + esc(id) + '"' + (on ? ' checked' : '') + '><span>' + esc(label) + '</span></label>';
  }

  function deptBox(mine) {
    var h = '<div class="depts" id="deptBox" hidden><h4>Duty Board departments</h4>' +
      S.camps.map(function (c) {
        var list = S.depts.filter(function (d) { return d.campId === c.id; });
        if (!list.length) return '';
        return '<div data-camp="' + esc(c.id) + '"><h5>' + esc(c.name) + '</h5><div class="pickbox">' +
          list.map(function (d) { return check('dept', d.id, d.name, mine.indexOf(d.id) >= 0); }).join('') + '</div></div>';
      }).join('') + '<div class="note" id="deptNote"></div>';
    if (S.deptsFailed.length) {
      h += '<div class="note warn">The departments of ' + esc(S.deptsFailed.map(campName).join(', ')) + ' could not be loaded. The ones this person already has there are kept.</div>';
    }
    return h + '</div>';
  }

  /** "One device" or "any device", and the device this person has now. */
  function deviceSection(u, self) {
    var d = u && u.device, refused = u && refusedLately(u) ? u.deviceRefused : null;
    return '<fieldset class="sec"><legend>Devices</legend><div class="pickbox">' +
        '<label class="ck"><input type="radio" name="device" value="one"><span>One device only<small>The first browser they sign in from. Any other is refused</small></span></label>' +
        '<label class="ck"><input type="radio" name="device" value="any"><span>Any device<small>As many phones and computers as they like</small></span></label></div>' +
      (!u || u.anyDevice ? '' : d ? '<div class="note">Linked to <b>' + esc(d.name) + '</b> since ' + esc(when(d.linkedAt)) + '.</div>'
        : '<div class="note">No device yet: the next one they sign in from is linked.</div>') +
      (refused ? '<div class="note warn">Refused on ' + esc(refused.name) + ', ' + esc(when(refused.at)) + '. If that was really them, allow a new device.</div>' : '') +
      (d && !u.anyDevice && !self ? '<div class="acct" style="margin-top:10px"><button type="button" class="btn ghost sm" data-act="device">' + icon('refresh') + 'Allow a new device</button></div>' : '') +
      '</fieldset>';
  }

  function openEditor(u) {
    var self = !!u && u.username === S.me.username;
    var roles = u ? u.apps : {};
    var camps = u ? activeCamps(u) : S.camps.length === 1 ? [S.camps[0].id] : [];
    $('edTitle').textContent = u ? u.name || u.username : 'Add a user';
    $('edSub').textContent = u ? u.username + (self ? ' (you)' : '') + ' · last sign-in: ' + ago(u.lastLoginAt).toLowerCase() : 'A temporary password is created when you save.';
    $('edAv').innerHTML = u ? esc(initials(u)) : icon('plus');
    $('edSave').textContent = u ? 'Save changes' : 'Create user';
    $('edErr').textContent = '';

    $('edBody').innerHTML =
      '<section class="sec"><h3>Details</h3><div class="two">' +
        '<label>Full name<input type="text" id="fName" maxlength="80" value="' + esc(u ? u.name : '') + '" placeholder="e.g. Ahmed Khan"></label>' +
        '<label>Username<input type="text" id="fUser" maxlength="32" autocapitalize="none" spellcheck="false" placeholder="e.g. ahmed.k" value="' + esc(u ? u.username : '') + '"' + (u ? ' readonly' : '') + '></label>' +
      '</div>' + (u ? '' : '<div class="note">Username: 3 to 32 small letters, numbers, dots, dashes or underscores. It cannot be changed later.</div>') + '</section>' +

      '<fieldset class="sec"><legend>Type of account</legend><div class="pickbox">' +
        '<label class="ck"><input type="radio" name="kind" value="member"' + (u && u.isAdmin ? '' : ' checked') + (self ? ' disabled' : '') + '><span>Team member<small>Only the camps and systems you choose</small></span></label>' +
        '<label class="ck"><input type="radio" name="kind" value="admin"' + (u && u.isAdmin ? ' checked' : '') + (self ? ' disabled' : '') + '><span>Portal admin<small>Everything, in every camp, and these pages</small></span></label>' +
      '</div>' + (self ? '<div class="note">You cannot change your own admin rights.</div>' : '') +
      '<div class="note warn" id="demoteNote" hidden>This person is Admin in every system today. Check their camps and roles below before you save.</div></fieldset>' +

      '<div id="memberPart">' +
        '<fieldset class="sec"><legend>Camps</legend><p class="sub">They only see the camps you tick, in every system.</p><div class="pickbox" id="fCamps">' +
          S.camps.map(function (c) { return check('camp', c.id, c.name, camps.indexOf(c.id) >= 0); }).join('') + '</div></fieldset>' +
        '<section class="sec"><h3>Systems and roles</h3><p class="sub">The role is the same in all their camps.</p>' +
          S.apps.map(function (a) {
            var role = roles[a.id] || '';
            return '<div class="sys" data-app="' + esc(a.id) + '" role="radiogroup" aria-label="' + esc(a.name) + '"><span class="ico" style="--c:' + esc(a.color) + '">' + icon(a.id) + '</span>' +
              '<b>' + esc(a.name) + '<small></small></b><div class="seg' + (a.roles.length > 3 ? ' five' : '') + '">' + rolesOf(a).map(function (r) {
                return '<label class="s-' + (r[0] || 'none') + '"><input type="radio" name="role-' + esc(a.id) + '" value="' + r[0] + '"' + (r[0] === role ? ' checked' : '') + '><span>' + r[1] + '</span></label>';
              }).join('') + '</div>' + (a.id === 'duty' ? deptBox(u ? userDepts(u) : []) : '') + '</div>';
          }).join('') + '<div class="note warn" id="accessNote" hidden></div></section>' +
      '</div>' +

      deviceSection(u, self) +
      (!u ? '' : '<section class="sec"><h3>Sign-in and account</h3><div class="chips" style="margin-bottom:11px">' + statusChips(u) + '</div>' +
        (self ? '<div class="acct"><a class="btn ghost sm" href="/login?change=1&amp;self=1">' + icon('key') + 'Change my password</a></div><div class="note">You cannot disable or delete your own account.</div>'
          : '<div class="acct"><button type="button" class="btn ghost sm" data-act="reset">' + icon('key') + 'New temporary password</button>' +
            '<button type="button" class="btn ghost sm" data-act="toggle">' + (u.disabled ? icon('play') + 'Enable account' : icon('pause') + 'Disable account') + '</button>' +
            '<button type="button" class="btn red sm" data-act="delete">' + icon('trash') + 'Delete account</button></div>' +
            '<div class="note">Disable blocks sign-in but keeps the account and its access, so you can turn it back on.</div>') + '</section>');

    // the device choice follows the role until an admin chooses something else
    ed = { user: u, deviceChosen: !!u && u.anyDevice !== openByDefault(u.isAdmin, u.apps) };
    if (u) setDevice(u.anyDevice);
    refreshEditor();
    ed.start = readEditor();
    $('editor').showModal();
    $('edBody').scrollTop = 0;
    $(u ? 'edClose' : 'fName').focus();
  }

  function setDevice(any) { $('edBody').querySelector('input[name="device"][value="' + (any ? 'any' : 'one') + '"]').checked = true; }

  function picked(name) {
    var out = [];
    each($('edBody'), 'input[name="' + name + '"]:checked', function (c) { if (out.indexOf(c.value) < 0) out.push(c.value); });
    return out;
  }
  function readEditor() {
    var apps = {};
    S.apps.forEach(function (a) {
      var r = $('edBody').querySelector('input[name="role-' + a.id + '"]:checked');
      if (r && r.value) apps[a.id] = r.value;
    });
    return { username: $('fUser').value.trim().toLowerCase(), name: $('fName').value.trim(), isAdmin: picked('kind')[0] === 'admin', apps: apps, camps: picked('camp'), depts: picked('dept'), anyDevice: picked('device')[0] === 'any' };
  }
  function isDirty() { return !!ed && !!ed.start && JSON.stringify(readEditor()) !== JSON.stringify(ed.start); }

  /** Shows what the current choices mean. */
  function refreshEditor() {
    var v = readEditor(), u = ed.user;
    if (!ed.deviceChosen) setDevice(openByDefault(v.isAdmin, v.apps));
    $('memberPart').hidden = v.isAdmin;
    $('demoteNote').hidden = !(u && u.isAdmin && !v.isAdmin);
    each($('edBody'), '.sys', function (row) {
      var id = row.dataset.app, role = v.apps[id];
      row.querySelector('b small').textContent = role ? (CAN[id] || {})[role] || '' : 'This person does not see it.';
    });
    var box = $('deptBox');
    if (box) {
      box.hidden = !needsDepts(v.apps.duty);
      var shown = 0, ticked = 0;
      each(box, '[data-camp]', function (g) {
        g.hidden = v.camps.indexOf(g.dataset.camp) < 0;
        if (g.hidden) return;
        shown += g.querySelectorAll('input').length;
        ticked += g.querySelectorAll('input:checked').length;
      });
      $('deptNote').textContent = !v.camps.length ? 'Tick a camp first to see its departments.'
        : !shown ? (S.deptsFailed.length ? '' : 'The camps you ticked have no Duty Board departments yet.')
          : !ticked ? 'Tick at least one department, otherwise they see nothing in Duty Board.' : '';
    }
    var hasRole = Object.keys(v.apps).length > 0;
    var note = v.isAdmin ? '' : hasRole && !v.camps.length ? 'No camp is ticked, so this person would see nothing.'
      : !hasRole ? 'No system is chosen yet, so this person can sign in but cannot open anything.' : '';
    $('accessNote').textContent = note;
    $('accessNote').hidden = !note;
  }

  $('edBody').addEventListener('change', function (e) {
    if (e.target.name === 'dept') { // the same department can be listed under two camps: keep both ticks equal
      each($('edBody'), 'input[name="dept"]', function (c) { if (c.value === e.target.value) c.checked = e.target.checked; });
    }
    if (e.target.name === 'device') ed.deviceChosen = true;
    $('edErr').textContent = '';
    refreshEditor();
  });

  function closeEditor() { ed = null; $('editor').close(); $('edBody').innerHTML = ''; }
  function tryClose() {
    if ($('edSave').disabled) return; // saving
    if (!isDirty()) { closeEditor(); return; }
    ask({ title: 'Close without saving?', html: '<p>Your changes to this person have not been saved.</p>', ok: 'Close without saving', cancel: 'Keep editing', danger: true })
      .then(function (yes) { if (yes) closeEditor(); });
  }
  $('edClose').onclick = $('edCancel').onclick = tryClose;
  $('editor').addEventListener('cancel', function (e) { e.preventDefault(); tryClose(); });
  $('editor').addEventListener('keydown', function (e) { // otherwise a second Escape closes it without asking
    if (e.key === 'Escape') { e.preventDefault(); tryClose(); }
  });
  $('editor').addEventListener('close', function () { // the browser closed it by itself
    if (ed && !$('editor').open) { ed = null; $('edBody').innerHTML = ''; }
  });

  /** What changed, as the server expects it (nothing the admin did not touch). */
  function changesOf(u, v) {
    var out = {};
    if (v.name !== (u.name || '')) out.name = v.name;
    if (v.isAdmin !== u.isAdmin) out.isAdmin = v.isAdmin;
    if (v.anyDevice !== u.anyDevice) out.anyDevice = v.anyDevice;
    if (v.isAdmin) return out;
    if (u.isAdmin || !sameRoles(v.apps, u.apps)) out.apps = v.apps;
    // keep what is not on this screen: deleted camps (so "Restore" gives them back) and
    // departments of camps that are deleted or could not be loaded
    var camps = v.camps.concat((u.camps || []).filter(function (id) { return !find(S.camps, id); }));
    if (!sameSet(camps, u.camps || [])) out.camps = camps;
    var depts = v.depts.concat(userDepts(u).filter(function (id) { return !find(S.depts, id); }));
    if (!sameSet(depts, userDepts(u))) out.scopes = Object.assign({}, u.scopes || {}, { duty: { depts: depts } });
    return out;
  }

  function busy(on) {
    $('edSave').disabled = $('edCancel').disabled = $('edClose').disabled = on;
    each($('edBody'), '[data-act]', function (b) { b.disabled = on; });
  }
  function failed(e) { busy(false); $('edErr').textContent = e.message; }
  /** After a successful change: close, refresh the list, say so. */
  function finished(text) {
    busy(false);
    closeEditor();
    Portal.toast(text, 5000);
    return loadUsers().catch(showLoadError);
  }

  $('edForm').onsubmit = function (e) {
    e.preventDefault();
    if (!ed || $('edSave').disabled) return;
    var u = ed.user, v = readEditor();
    $('edErr').textContent = '';
    if (!u) return createUser(v);

    var changes = changesOf(u, v);
    if (!Object.keys(changes).length) { closeEditor(); return; }
    var who = u.name || u.username, question = Promise.resolve(true);
    if (changes.isAdmin === true) {
      question = ask({ title: 'Make ' + who + ' a portal admin?', html: '<p>They will be Admin in every system and every camp, and can manage users, camps and backups.</p>', ok: 'Make portal admin', danger: true });
    } else if (changes.isAdmin === false) {
      question = ask({ title: 'Remove admin rights from ' + who + '?', html: '<p>They will only have the camps and roles chosen here.</p>', ok: 'Remove admin rights', danger: true });
    } else if (!v.isAdmin && Object.keys(v.apps).length && !v.camps.length) {
      question = ask({ title: 'Save without a camp?', html: '<p>' + esc(who) + ' will see nothing in any system until you tick a camp.</p>', ok: 'Save without a camp', danger: true });
    }
    question.then(function (yes) {
      if (!yes) return;
      busy(true);
      api('POST', '/api/admin/users/' + encodeURIComponent(u.username), changes).then(function (r) {
        finished(who + ' saved.' + (r.signedOut ? ' They were signed out and need to sign in again.' : ''));
      }, failed);
    });
  };

  function createUser(v) {
    if (!/^[a-z0-9._-]{3,32}$/.test(v.username)) {
      $('edErr').textContent = 'Enter a username: 3 to 32 small letters, numbers, dots, dashes or underscores.';
      $('fUser').focus();
      return;
    }
    if (!v.isAdmin && Object.keys(v.apps).length && !v.camps.length) {
      $('edErr').textContent = 'Tick at least one camp: without a camp the person sees nothing.';
      var first = $('fCamps').querySelector('input'); if (first) first.focus();
      return;
    }
    var question = !v.isAdmin ? Promise.resolve(true) : ask({
      title: 'Create a portal admin?', ok: 'Create portal admin', danger: true,
      html: '<p>' + esc(v.name || v.username) + ' will be Admin in every system and every camp, and can manage users, camps and backups.</p>'
    });
    question.then(function (yes) {
      if (!yes) return;
      busy(true);
      api('POST', '/api/admin/users', {
        username: v.username, name: v.name, isAdmin: v.isAdmin, anyDevice: v.anyDevice,
        apps: v.isAdmin ? {} : v.apps, camps: v.isAdmin ? [] : v.camps, scopes: v.isAdmin ? {} : { duty: { depts: v.depts } }
      }).then(function (r) {
        finished(v.username + ' created.');
        showPassword(r.user.username, r.tempPassword, 'User created');
      }, failed);
    });
  }

  // new password, disable / enable, delete: done at once, so unsaved changes must be dealt with first
  $('edBody').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b || !ed || !ed.user) return;
    if (isDirty()) { $('edErr').textContent = 'Save your changes, or cancel them, first.'; return; }
    var u = ed.user, who = u.name || u.username, url = '/api/admin/users/' + encodeURIComponent(u.username);
    if (b.dataset.act === 'reset') {
      ask({ title: 'New temporary password for ' + who + '?', html: '<p>Their current password stops working and they are signed out.</p>', ok: 'Create new password', danger: true }).then(function (yes) {
        if (!yes) return;
        busy(true);
        api('POST', url, { resetPassword: true }).then(function (r) {
          finished('New password created for ' + who + '.');
          showPassword(u.username, r.tempPassword, 'New temporary password');
        }, failed);
      });
    } else if (b.dataset.act === 'device') {
      ask({ title: 'Allow a new device for ' + who + '?', html: '<p>They are signed out, and <b>' + esc(u.device.name) + '</b> is no longer linked.</p><p>The next device that signs in with their password becomes theirs, so do this only when they are ready to sign in. If someone else may know the password, create a new one too.</p>', ok: 'Allow a new device', danger: true }).then(function (yes) {
        if (!yes) return;
        busy(true);
        api('POST', url, { newDevice: true }).then(function () { finished(who + ' can now sign in from a new device.'); }, failed);
      });
    } else if (b.dataset.act === 'toggle') {
      (u.disabled ? Promise.resolve(true) : ask({ title: 'Disable ' + who + '?', html: '<p>They are signed out and cannot sign in until you enable the account again. Nothing is deleted.</p>', ok: 'Disable account', danger: true })).then(function (yes) {
        if (!yes) return;
        busy(true);
        api('POST', url, { disabled: !u.disabled }).then(function () { finished(who + (u.disabled ? ' can sign in again.' : ' is disabled.')); }, failed);
      });
    } else if (b.dataset.act === 'delete') {
      ask({ title: 'Delete ' + who + '?', html: '<p>The account <b>' + esc(u.username) + '</b> is deleted for good. This cannot be undone. The work they did stays.</p><p>To only stop them signing in, use Disable instead.</p>', ok: 'Delete account', danger: true }).then(function (yes) {
        if (!yes) return;
        busy(true);
        api('DELETE', url).then(function () { finished(who + ' was deleted.'); }, failed);
      });
    }
  });

  // ================================================================== CAMPS
  function campCard(c) {
    var s = S.summary && find(S.summary.camps, c.id);
    var people = S.users.filter(function (u) { return !u.isAdmin && (u.camps || []).indexOf(c.id) >= 0; }).length;
    var k = s && s.camp;
    var values = !s ? {} : {
      camp: k && k.blocks ? plural(k.blocks, 'block') + ', ' + plural(k.beds, 'bed') : '',
      manpower: s.manpower ? plural(s.manpower.mainList, 'person', 'people') + ' on the Main List' : '',
      costing: s.costing ? (s.costing.lastConfirmed ? 'Last confirmed ' + s.costing.lastConfirmed : 'Set up') : '',
      duty: s.duty ? plural(s.duty.depts, 'department') : '',
      dining: s.dining ? plural(s.dining.total, 'meal') + ' today' : '',
      petty: s.petty ? 'Balance AED ' + s.petty.balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '',
      menu: s.menu ? s.menu.thisWeek + ' of ' + s.menu.menus + ' menus this week' : '',
      menucost: s.menucost ? plural(s.menucost.recipes, 'recipe') : '',
      parcel: s.parcel ? plural(s.parcel.parcels, 'parcel') + ' today' : ''
    };
    return '<article class="camp"><div class="camp-h">' + icon('camps') + '<div><h2>' + esc(c.name) + '</h2><small>' + plural(people, 'person has', 'people have') + ' access, plus portal admins</small></div></div>' +
      '<div class="camp-b">' + S.apps.filter(function (a) { return !a.onlyCamp || a.onlyCamp === c.id; }).map(function (a) {
        var v = values[a.id];
        return '<div class="kv" style="--c:' + esc(a.color) + '">' + icon(a.id) + '<span>' + esc(Shell.SHORT[a.id] || a.name) + '</span>' +
          '<em' + (v ? ' class="set"' : '') + '>' + esc(v || (s ? (a.id === 'camp' ? 'No blocks yet' : 'Not set up') : '—')) + '</em></div>';
      }).join('') + '</div>' +
      '<div class="camp-f"><button type="button" class="btn ghost sm" data-people="' + esc(c.id) + '">' + icon('users') + 'See people</button>' +
      (c.id === FIRST_CAMP ? '<p>First camp: cannot be deleted</p>' : '<button type="button" class="btn red sm" data-del="' + esc(c.id) + '">' + icon('trash') + 'Delete</button>') + '</div></article>';
  }

  function renderCamps() {
    if (!S.me) return;
    var hidden = (S.summary && S.summary.hiddenBlocks) || [];
    $('hiddenBlocks').innerHTML = hidden.map(function (h) {
      return '<div class="banner bad" role="alert"><span><b>' + plural(h.blocks, 'block') + ' (' + plural(h.beds, 'bed') + ', ' + num(h.occupied) + ' occupied)</b> in Camp Management belong to "' +
        esc(h.name) + '", which is ' + (h.deletedCampId ? 'deleted' : 'not in this list') + '. Nobody can see them.</span>' +
        (h.deletedCampId ? '<button type="button" class="btn red sm" data-restore="' + esc(h.deletedCampId) + '">' + icon('restore') + 'Restore ' + esc(h.name) + '</button>' : '') + '</div>';
    }).join('');
    $('campCards').innerHTML = S.camps.map(campCard).join('');
    $('deletedPanel').hidden = !S.deleted.length;
    $('deletedRows').innerHTML = S.deleted.map(function (c) {
      return '<tr><td><b>' + esc(c.name) + '</b></td><td data-l="Deleted">' + esc(when(c.deletedAt)) + '</td><td data-l="By">' + esc(c.deletedBy || '—') + '</td>' +
        '<td><button type="button" class="btn ghost sm" data-restore="' + esc(c.id) + '">' + icon('restore') + 'Restore</button></td></tr>';
    }).join('');
  }

  function addCamp() {
    ask({
      title: 'Add a camp', ok: 'Add camp',
      html: '<p>It appears in every system. In Manpower, Daily Costing, Duty Board, Dining Halls and Petty Cash it starts empty. Menu and Menu Costing are for Global Village only.</p>' +
        '<label class="full">Camp name<input type="text" id="newCamp" maxlength="60" placeholder="e.g. DYCC"></label>',
      value: function () { var v = $('newCamp').value.trim(); if (!v) $('newCamp').focus(); return v; }
    }).then(function (name) {
      if (!name) return;
      api('POST', '/api/admin/camps', { name: name }).then(function (c) {
        Portal.toast(c.name + ' added. Now give it to the people who need it, on the Users page.', 6000);
        return reloadCamps().catch(showLoadError);
      }, function (e) { tell('The camp was not added', e.message); });
    });
  }

  $('p-camps').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.people) {
      S.quick = 'all';
      $('uSearch').value = ''; $('uApp').value = ''; $('uCamp').value = b.dataset.people;
      renderUsers();
      location.hash = 'users';
    } else if (b.dataset.del) {
      var c = find(S.camps, b.dataset.del);
      if (!c) return;
      ask({
        title: 'Delete ' + c.name + '?', ok: 'Delete camp', danger: true,
        html: '<p>The camp disappears from every system and for everyone. <b>Nothing is erased:</b> Restore brings it back with its data and the same people.</p>' +
          '<p>A camp that still has blocks in Camp Management cannot be deleted. Move or delete its blocks first.</p>'
      }).then(function (yes) {
        if (!yes) return;
        api('DELETE', '/api/admin/camps/' + encodeURIComponent(c.id)).then(function () {
          Portal.toast(c.name + ' deleted. Its data is kept.', 5000);
          return reloadCamps().catch(showLoadError);
        }, function (err) { tell(c.name + ' was not deleted', err.message); });
      });
    } else if (b.dataset.restore) {
      var id = b.dataset.restore, name = campName(id);
      ask({ title: 'Restore ' + name + '?', html: '<p>The camp comes back with all its data, for the same people as before.</p>', ok: 'Restore camp' }).then(function (yes) {
        if (!yes) return;
        api('POST', '/api/admin/camps/' + encodeURIComponent(id) + '/restore', {}).then(function () {
          Portal.toast(name + ' restored.', 5000);
          return reloadCamps().catch(showLoadError);
        }, function (err) { tell(name + ' was not restored', err.message); });
      });
    }
  });

  // ================================================================== BACKUPS AND IMPORT
  var KIND = { daily: ['Start of day', ''], 'pre-import': ['Before import', 'warn'], manual: ['Made by hand', 'ok'] };
  /** The chosen system and camp: {q: '?camp=…', name}. Shows the camp choice only where it matters. */
  function target(prefix) {
    var app = $(prefix + 'App').value, camp = $(prefix + 'Camp').value;
    var def = appOf(app), perCamp = !!(def && def.perCamp);
    $(prefix + 'CampF').hidden = !perCamp;
    var note = $(prefix + 'Dining');
    note.hidden = app !== 'dining';
    $(prefix + 'DiningLink').href = '/dining/?camp=' + encodeURIComponent(camp);
    return { path: '/api/admin/apps/' + encodeURIComponent(app), q: perCamp ? '?camp=' + encodeURIComponent(camp) : '', name: dataName(perCamp && camp !== FIRST_CAMP ? app + '~' + camp : app) + (perCamp && camp === FIRST_CAMP ? ' · ' + campName(camp) : '') };
  }
  var backupRequest = 0;
  function loadBackups() {
    if (!S.apps.length || !S.camps.length) return Promise.resolve();
    var t = target('bk'), request = ++backupRequest;
    $('bkExport').href = t.path + '/export' + t.q;
    return api('GET', t.path + '/snapshots' + t.q).then(function (list) {
      if (request !== backupRequest) return; // another system was chosen meanwhile
      $('bkRows').innerHTML = list.map(function (b) {
        var k = KIND[b.kind] || [b.kind, ''];
        return '<tr><td class="nowrap"><b>' + esc(when(b.createdAt)) + '</b></td><td data-l="Type"><span><span class="chip ' + k[1] + '">' + esc(k[0]) + '</span></span></td>' +
          '<td data-l="Note">' + esc(b.label || '—') + '</td><td data-l="By">' + esc(b.createdBy) + '</td><td data-l="Revision" class="num">' + num(b.rev) + '</td>' +
          '<td data-l="Size" class="num">' + fileSize(b.sizeBytes) + '</td>' +
          '<td><a class="btn ghost sm" href="' + esc(t.path + '/snapshots/' + b.id + t.q) + '">' + icon('download') + 'Download</a></td></tr>';
      }).join('') || '<tr><td colspan="7" class="empty">No backups of ' + esc(t.name) + ' yet. The first one is made with the first change of the day.</td></tr>';
    }, function (e) {
      if (request === backupRequest) $('bkRows').innerHTML = '<tr><td colspan="7" class="empty">' + esc(e.message) + '</td></tr>';
    });
  }
  $('bkApp').onchange = $('bkCamp').onchange = loadBackups;
  $('impApp').onchange = $('impCamp').onchange = function () { target('imp'); impMessage(''); };
  $('impFile').onchange = function () { impMessage(''); };
  $('bkNow').onclick = function () {
    var t = target('bk');
    $('bkNow').disabled = true;
    api('POST', t.path + '/snapshots' + t.q, { label: 'Manual backup' }).then(function () {
      Portal.toast('Backup of ' + t.name + ' saved.', 4000);
      return loadBackups();
    }, function (e) { return tell('The backup was not made', e.message); }).then(function () { $('bkNow').disabled = false; });
  };

  function impMessage(text, kind) { $('impMsg').textContent = text; $('impMsg').className = 'form-msg ' + (kind || ''); }
  $('impBtn').onclick = function () {
    var t = target('imp'), f = $('impFile').files[0];
    if (!f) { impMessage('Choose the file first.', 'bad'); return; }
    $('impBtn').disabled = true;
    f.text().then(function (text) {
      var file;
      try { file = JSON.parse(text); } catch (e) { throw new Error('This file is not valid JSON.'); }
      return ask({
        title: 'Replace all data of ' + t.name + '?', ok: 'Replace all data', danger: true,
        html: '<p>Everything in <b>' + esc(t.name) + '</b> is replaced with <b>' + esc(f.name) + '</b>.</p><p>The current data is backed up first. Everyone using it reloads.</p>'
      }).then(function (yes) {
        if (!yes) return;
        impMessage('Importing…');
        return api('POST', t.path + '/import' + t.q, { file: file, fileName: f.name }).then(function (r) {
          impMessage('Imported into ' + t.name + ' (revision ' + r.rev + '). The data from before is in the backups above.', 'ok');
          $('impFile').value = '';
          loadBackups();
          reloadCamps().catch(showLoadError);
        });
      });
    }).catch(function (e) { impMessage(e.message, 'bad'); }).then(function () { $('impBtn').disabled = false; });
  };

  // ================================================================== ACTIVITY
  var CHANGED = { name: 'name', isAdmin: 'admin rights', apps: 'roles', scopes: 'departments', camps: 'camps', disabled: 'enabled / disabled', password: 'new temporary password', anyDevice: 'one or any device', newDevice: 'allowed a new device' };
  /** The details of an event in plain words. */
  function detailText(a) {
    var d = a.details || {};
    switch (a.action) {
      case 'user-create': return d.target + (d.isAdmin ? ' (portal admin)' : '') +
        (!d.isAdmin && d.apps && Object.keys(d.apps).length ? ': ' + Object.keys(d.apps).map(function (k) { return (Shell.SHORT[k] || k) + ' ' + Portal.roleLabel(k, d.apps[k]); }).join(', ') : '');
      case 'user-update': return d.target + ((d.changed || []).length ? ': ' + d.changed.map(function (k) { return CHANGED[k] || k; }).join(', ') : '');
      case 'login-device': case 'device-link': return d.device || '';
      case 'change-denied': return d.reason || '';
      case 'change-conflict': return plural(d.lost || 0, 'change') + ' could not be saved';
      case 'import': return (d.fileName || '') + (d.rev ? ' (revision ' + d.rev + ')' : '');
      case 'export': return d.rev ? 'Revision ' + d.rev : '';
      case 'backup-create': case 'backup-download': return d.id ? 'Backup ' + d.id : '';
      case 'file-upload': return d.fileName || d.name || '';
      case 'camp-add': case 'camp-delete': case 'camp-restore': return d.name || d.id || '';
      case 'dining-export': case 'dining-backup': return d.from === 'all' ? 'All dates' : d.from + ' to ' + d.to;
      case 'dining-import': return plural(d.files || 0, 'file') + ', ' + plural(d.added || 0, 'new record');
      case 'dining-release': return (d.hall === 'all' ? 'All dining halls' : d.hall) + ', ' + d.day + ' (' + plural(d.entries || 0, 'entry', 'entries') + ')';
      default: return d.target || Object.keys(d).map(function (k) { return k + ': ' + (typeof d[k] === 'object' ? JSON.stringify(d[k]) : d[k]); }).join(', ');
    }
  }
  function actionOf(a) { return Shell.ACTIONS[a.action] || [a.action, '']; }

  function loadActivity() {
    return api('GET', '/api/admin/audit').then(function (list) { S.audit = list; renderActivity(); }, function (e) {
      $('actRows').innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
    });
  }
  function renderActivity() {
    var text = $('aSearch').value.trim().toLowerCase(), group = $('aGroup').value, app = $('aApp').value;
    var list = S.audit.filter(function (a) {
      if (group && actionOf(a)[1] !== group) return false;
      if (app && String(a.appId || '').split('~')[0] !== app) return false;
      return !text || [a.username, actionOf(a)[0], detailText(a), dataName(a.appId), a.ip].join(' ').toLowerCase().indexOf(text) >= 0;
    });
    var day = '';
    $('actRows').innerHTML = list.slice(0, S.auditShown).map(function (a) {
      var at = new Date(a.at), d = fmtDay.format(at), head = '';
      if (d !== day) { day = d; head = '<div class="day">' + esc(d) + '</div>'; }
      var more = [detailText(a), a.ip ? 'IP ' + a.ip : ''].filter(Boolean).join(' · ');
      return head + '<div class="ev"><time>' + esc(fmtTime.format(at)) + '</time><i class="' + esc(actionOf(a)[1]) + '"></i>' +
        '<div><b>' + esc(a.username || 'System') + '</b> ' + esc(actionOf(a)[0]) + (more ? '<p>' + esc(more) + '</p>' : '') + '</div>' +
        '<span class="where">' + esc(dataName(a.appId)) + '</span></div>';
    }).join('') || '<div class="empty">No activity matches. Change the search or the filters.</div>';
    $('actMore').hidden = list.length <= S.auditShown;
    $('actCount').textContent = plural(list.length, 'event') + (list.length === S.audit.length ? '' : ' of ' + num(S.audit.length)) +
      '. This page shows the latest 500; older ones stay in the database.';
  }
  function filterActivity() { S.auditShown = 100; renderActivity(); }
  $('aSearch').oninput = $('aGroup').onchange = $('aApp').onchange = filterActivity;
  $('actMore').onclick = function () { S.auditShown += 100; renderActivity(); };

  // ================================================================== PAGES
  var HEAD_BUTTON = {
    users: ['plus', 'Add user', function () { openEditor(null); }],
    camps: ['plus', 'Add camp', addCamp],
    activity: ['refresh', 'Refresh', loadActivity]
  };
  function showPage() {
    var want = location.hash.slice(1);
    S.page = Object.prototype.hasOwnProperty.call(PAGES, want) ? want : 'users';
    Object.keys(PAGES).forEach(function (k) { $('p-' + k).hidden = k !== S.page; });
    $('pageTitle').textContent = PAGES[S.page][0];
    $('pageSub').textContent = PAGES[S.page][1];
    document.title = PAGES[S.page][0] + ' - GES Operations Portal';
    Shell.setCurrent(S.page);
    var b = S.me && HEAD_BUTTON[S.page];
    $('headAct').innerHTML = b ? '<button type="button" class="btn white">' + icon(b[0]) + esc(b[1]) + '</button>' : '';
    if (b) $('headAct').firstChild.onclick = function () { b[2](); };
    window.scrollTo(0, 0);
    if (!S.me) return;
    if (S.page === 'camps') loadSummary();
    if (S.page === 'backups') { target('imp'); loadBackups(); }
    if (S.page === 'activity') loadActivity();
  }
  window.addEventListener('hashchange', showPage);

  $('searchIcon').innerHTML = $('actSearchIcon').innerHTML = icon('search');
  $('edClose').innerHTML = icon('close');
  $('bkExport').innerHTML = icon('download') + 'Download current data';
  $('bkNow').innerHTML = icon('backups') + 'Back up now';
  $('impBtn').innerHTML = icon('upload') + 'Import and replace';
  showPage();

  Shell.mount(S.page).then(function (r) {
    S.apps = r.apps;
    fill('uApp', options(S.apps, 'All systems'));
    fill('aApp', options(S.apps, 'All systems'));
    fill('bkApp', options(S.apps));
    fill('impApp', options(S.apps));
    return loadCamps().then(loadDepts).then(function () {
      S.me = r.me;
      return loadUsers();
    }).then(function () {
      renderUsers();
      renderCamps();
      showPage();
    });
  }).catch(showLoadError);

  // who is online changes by itself: refresh quietly, never while a window is open
  setInterval(function () {
    if (S.me && S.page === 'users' && document.visibilityState === 'visible' && !anyDialogOpen()) loadUsers().catch(function () { /* next time */ });
  }, 60000);
})();
