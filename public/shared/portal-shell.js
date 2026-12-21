/*
 * The frame of the portal's own pages (home and administration): the sidebar with every system,
 * the administration links, the account links, and the menu button on phones.
 *
 *   <aside class="side" id="side"></aside><div class="scrim" id="scrim"></div>
 *   <button class="menu-btn" id="menuBtn">…</button>
 *   GESShell.mount('home') -> Promise<{me, apps}>    loads the account and systems, draws the sidebar
 *   GESShell.setCurrent('camps')                     marks a link: home, users, camps, backups, activity
 *   GESShell.icon('camp')                            line icon (a system id or one of EXTRA below)
 *   GESShell.SHORT                                   short system names
 *   GESShell.ACTIONS                                 activity log texts: {action: [text, group]}
 *
 * Needs portal-bar.js (GESPortal) and portal-shell.css.
 */
(function () {
  'use strict';
  var Portal = window.GESPortal, esc = Portal.esc;

  var PATHS = {
    // systems
    camp: '<path d="M3 21h18"/><path d="M5 21V8l7-4 7 4v13"/><path d="M9 21v-6h6v6"/><path d="M9 10h.01M15 10h.01"/>',
    manpower: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2c2.8.3 5 2.6 5 5.8"/>',
    costing: '<path d="M4 4h16v16H4z"/><path d="M8 15l3-3 2 2 4-5"/><path d="M8 8h.01"/>',
    duty: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="M12 14v3l2 1"/>',
    dining: '<path d="M7 3v8a2 2 0 0 1-2 2v8"/><path d="M4 3v5a3 3 0 0 0 6 0V3"/><path d="M17 21V3c-2.2 1.3-3.5 4-3.5 7.5 0 2 1.2 3.5 3.5 3.5"/>',
    petty: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6.5 9.5v.01M17.5 14.5v.01"/>',
    menu: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3.5"/>',
    menucost: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8.5 7h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01"/>',
    parcel: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9M8 5.2l8 4.6"/>',
    assets: '<path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2"/><path d="M8 8v8M11 8v8M14 8v8M17 8v8"/>',
    rooms: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
    // everything else
    home: '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/><path d="M10 20v-5h4v5"/>',
    users: '<circle cx="12" cy="8" r="3.6"/><path d="M5 20c0-3.9 3.1-7 7-7s7 3.1 7 7"/>',
    camps: '<path d="M12 4L3 20h18z"/><path d="M12 11l-4.5 9M12 11l4.5 9"/>',
    backups: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    activity: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2.5 2.5"/>',
    out: '<path d="M10 4H5v16h5"/><path d="M14 8l4 4-4 4M18 12H9"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    alert: '<path d="M12 4L2.5 20h19z"/><path d="M12 10v4M12 17h.01"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    restore: '<path d="M4 5v5h5"/><path d="M4.5 10A8 8 0 1 1 4 13"/>',
    download: '<path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5M4 20h16"/>',
    upload: '<path d="M12 16V5M7.5 9L12 4.5 16.5 9M4 20h16"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/>',
    pause: '<circle cx="12" cy="12" r="8.5"/><path d="M10 9v6M14 9v6"/>',
    play: '<circle cx="12" cy="12" r="8.5"/><path d="M10.5 9l4.5 3-4.5 3z"/>',
    refresh: '<path d="M20 5v5h-5"/><path d="M19.5 10A8 8 0 1 0 20 13"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>'
  };
  function icon(id) {
    return PATHS[id] ? '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + PATHS[id] + '</svg>' : '';
  }

  var SHORT = { camp: 'Camp Management', manpower: 'Manpower', costing: 'Daily Costing', duty: 'Duty Board', dining: 'Dining Halls', petty: 'Petty Cash', menu: 'Menu', menucost: 'Menu Costing', parcel: 'Parcel Orders', assets: 'Assets', rooms: 'Room Finder' };

  /** {action: [text after the person's name, group]}  groups: signin, security, people, data */
  var ACTIONS = {
    'login': ['signed in', 'signin'], 'logout': ['signed out', 'signin'],
    'login-failed': ['failed sign-in', 'security'], 'login-disabled': ['tried to sign in to a disabled account', 'security'],
    'login-device': ['was refused: the account is linked to another device', 'security'], 'device-link': ['linked their device', 'signin'],
    'change-denied': ['change blocked', 'security'], 'change-conflict': ['change partly lost (someone changed the same record)', 'security'],
    'emergency-admin': ['emergency admin account reset', 'security'], 'reset-admin': ['admin reset on the server', 'security'],
    'create-first-admin': ['first admin created', 'security'], 'change-password': ['changed their own password', 'people'],
    'user-create': ['created a user', 'people'], 'user-update': ['changed a user', 'people'], 'user-delete': ['deleted a user', 'people'],
    'camp-add': ['added a camp', 'people'], 'camp-delete': ['deleted a camp', 'people'], 'camp-restore': ['restored a camp', 'people'],
    'import': ['imported data (replaced all)', 'data'], 'export': ['downloaded the current data', 'data'],
    'backup-create': ['made a backup', 'data'], 'backup-download': ['downloaded a backup', 'data'], 'file-upload': ['uploaded a file', 'data'],
    'dining-release': ['let people in again', 'data'], 'dining-import': ['brought in dining backups', 'data'],
    'menu-approve': ['approved a menu week', 'data'], 'menu-return': ['returned a menu week', 'data'], 'menu-main': ['marked the main courses of a menu', 'data'],
    'menu-import': ['brought in menus from Excel', 'data'], 'menu-dish': ['changed the name of a dish', 'data'],
    'menucost-approve': ['approved a recipe', 'data'], 'menucost-return': ['returned a recipe', 'data'], 'menucost-recipe': ['stopped or restarted a recipe', 'data'],
    'menucost-price': ['changed a material', 'data'], 'menucost-link': ['linked materials to Daily Costing', 'data'], 'menucost-dish': ['linked dishes to recipes', 'data'],
    'menucost-download': ['downloaded costs and prices', 'data'], 'menucost-share': ['changed how many people take a dish', 'data'], 'menucost-people': ['changed the number of C2 people', 'data'], 'menucost-import': ['brought in recipes from the old program', 'data'],
    'parcel-order': ['changed parcel orders', 'data'], 'parcel-link': ['linked company names for parcel orders', 'data'], 'parcel-halls': ['chose the food categories of dining halls', 'data'], 'parcel-recount': ['compared a meal with the camp of now', 'data'], 'parcel-download': ['downloaded parcel orders', 'data'],
    'assets-item': ['added or changed an asset', 'data'], 'assets-retire': ['retired or brought back an asset', 'data'], 'assets-move': ['recorded a transfer, receiving or damage', 'data'], 'assets-cancel': ['cancelled an asset movement', 'data'], 'assets-setup': ['changed the asset Setup', 'data'], 'assets-import': ['brought in the asset register from Excel', 'data'], 'assets-count': ['opened, closed or cancelled an asset count', 'data'], 'assets-count-line': ['counted an asset', 'data'],
    'rooms-map': ['put a new layout picture in Room Finder', 'data'], 'rooms-place': ['drew or moved a room on the Room Finder map', 'data'], 'rooms-unplace': ['removed a room from the Room Finder map', 'data'],
    'rooms-mark': ['drew or changed a landmark on the Room Finder map', 'data'], 'rooms-unmark': ['removed a landmark from the Room Finder map', 'data'], 'rooms-open': ['opened or closed the Room Finder search to everyone', 'data'],
    'rooms-path': ['drew a walkway on the Room Finder map', 'data'], 'rooms-unpath': ['removed a walkway from the Room Finder map', 'data'], 'rooms-scale': ['set the scale of the Room Finder map', 'data'],
    'rooms-parts': ['made the phone copies of the Room Finder map', 'data'], 'rooms-home': ['set where the Room Finder map opens', 'data'],
    'rooms-geo': ['set the GPS points of the Room Finder map', 'data'],
    'dining-backup': ['downloaded a dining backup', 'data'], 'dining-export': ['downloaded dining records', 'data']
  };

  var ADMIN_LINKS = [
    ['users', 'Users', '#a78bfa'], ['camps', 'Camps', '#34d399'],
    ['backups', 'Backups & import', '#38bdf8'], ['activity', 'Activity log', '#fbbf24']
  ];

  function $(id) { return document.getElementById(id); }
  var current = null;

  function link(href, key, label, color, extra) {
    return '<a href="' + esc(href) + '" data-nav="' + esc(key) + '"><span class="ico" style="--c:' + esc(color) + '">' + icon(key) + '</span>' +
      '<span class="nm">' + esc(label) + '</span>' + (extra || '') + '</a>';
  }

  function system(a) {
    var label = SHORT[a.id] || a.name;
    var extra = (a.online ? '<span class="on" title="' + a.online + ' online"></span>' : '') +
      '<span class="rl">' + (a.role ? esc(Portal.roleLabel(a.id, a.role)) : 'No access') + '</span>';
    if (a.role) return link(a.path, a.id, label, a.color, extra);
    return '<span class="locked" title="Ask a portal admin for access"><span class="ico" style="--c:' + esc(a.color) + '">' + icon(a.id) + '</span>' +
      '<span class="nm">' + esc(label) + '</span>' + extra + '</span>';
  }

  function draw(me, apps) {
    var camps = me ? me.camps || [] : [];
    $('side').innerHTML =
      '<div class="brand"><img src="/favicon.ico" alt=""><div><b>GES Operations Portal</b><span>Global Emirates Services</span></div></div>' +
      '<div class="nav-sec">Home</div><nav class="nav" aria-label="Home">' + link('/', 'home', me && me.isAdmin ? 'Operations overview' : 'Home', '#60a5fa') + '</nav>' +
      '<div class="nav-sec">Systems</div><nav class="nav" aria-label="Systems">' + (apps ? apps.map(system).join('') : '<span class="wait">Loading…</span>') + '</nav>' +
      (me && me.isAdmin ? '<div class="nav-sec">Administration</div><nav class="nav" aria-label="Administration">' +
        ADMIN_LINKS.map(function (x) { return link('/admin#' + x[0], x[0], x[1], x[2]); }).join('') + '</nav>' : '') +
      '<div class="nav-sec">Account</div><nav class="nav" aria-label="Account">' + link('/login?change=1&self=1', 'key', 'Change password', '#94a3b8') +
        '<button type="button" id="shellLogout"><span class="ico" style="--c:#f87171">' + icon('out') + '</span><span class="nm">Sign out</span></button></nav>' +
      '<div class="side-foot">' + (me ? 'Signed in as <b>' + esc(me.name || me.username) + '</b>' + (me.isAdmin ? ' · portal admin' : '') + '<br>' +
        (camps.length ? camps.map(function (c) { return '<span class="camp-chip">' + esc(c.name) + '</span>'; }).join('') : 'No camp yet') : '') + '</div>';
    $('shellLogout').onclick = function () {
      Portal.api('POST', '/api/logout', {}).catch(function () { }).then(function () { location.href = '/login'; });
    };
    mark();
  }

  function mark() {
    document.querySelectorAll('#side [data-nav]').forEach(function (a) {
      var on = a.dataset.nav === current;
      a.classList.toggle('cur', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }
  function setCurrent(key) { current = key; mark(); }

  // the sidebar slides in on phones
  function menu(open) { $('side').classList.toggle('open', open); $('scrim').classList.toggle('open', open); }

  function mount(key) {
    current = key;
    draw(null, null);
    $('menuBtn').onclick = function () { menu(true); };
    $('scrim').onclick = function () { menu(false); };
    $('side').addEventListener('click', function (e) { if (e.target.closest('a')) menu(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') menu(false); });
    return Promise.all([Portal.api('GET', '/api/me'), Portal.api('GET', '/api/apps')]).then(function (r) {
      draw(r[0], r[1]);
      return { me: r[0], apps: r[1] };
    });
  }

  window.GESShell = { mount: mount, setCurrent: setCurrent, icon: icon, SHORT: SHORT, ACTIONS: ACTIONS };
})();
