/*
 * GES Operations Portal - the small bar shown in the bottom-right corner of every app:
 * live status, who is online, switching apps, account menu. Also notices and a covering
 * message for start-up problems.
 *
 *   GESPortal.mount({appId, me})
 *   GESPortal.setLive(true|false)        GESPortal.setOnline([{username, name}])
 *   GESPortal.setViewOnly(true|false)    "View only" mark on the bar (view-only accounts)
 *   GESPortal.notice(id, text, {kind, action: {label, run}})   GESPortal.clearNotice(id)
 *   GESPortal.toast(text)                GESPortal.cover(html|null)
 *   GESPortal.api(method, url, body)     fetch helper (signs in again on 401)
 *   GESPortal.roleLabel(appId, role)     the role's name in that system (Daily Costing: Store Keeper, ...)
 *   GESPortal.chooseCamp(appId, me, perCamp) -> Promise<camp|null>   the camp this page works on
 *   GESPortal.withCamp(url)              adds ?camp=<id> for apps with data per camp
 */
(function () {
  'use strict';
  var ROLE_LABEL = { admin: 'Admin', operator: 'Operator', viewer: 'Viewer' };
  // systems that use their own role names (the same as `roles` in src/domain/apps)
  var APP_ROLE_LABEL = { costing: { operator: 'Store Keeper', chef: 'Executive Chef' }, petty: { operator: 'Cashier' }, menu: { chef: 'Executive Chef' }, menucost: { chef: 'Executive Chef' }, parcel: { operator: 'Catering Supervisor' }, assets: { operator: 'Store Keeper' }, rooms: { operator: 'Editor' } };
  function roleLabel(appId, role) { return (APP_ROLE_LABEL[appId] || {})[role] || ROLE_LABEL[role] || role; }
  var VIEW_ONLY_TEXT = 'View only - changes you make on this page are not saved.';
  var state = { appId: null, me: null, apps: [], live: false, online: [], viewOnly: false, camp: null };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function el(tag, cls, html) { var x = document.createElement(tag); if (cls) x.className = cls; if (html != null) x.innerHTML = html; return x; }

  function goLogin() { location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search); }

  /** fetch wrapper: JSON in/out, errors carry .status and .data */
  function api(method, url, body, options) {
    var opts = { method: method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    if (options && options.keepalive && opts.body && opts.body.length < 60000) opts.keepalive = true;
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (data) {
        if (r.status === 401) goLogin();
        if (r.status === 403 && data && data.mustChange) location.href = '/login?change=1';
        if (!r.ok) {
          var e = new Error((data && data.error) || ('Server error ' + r.status));
          e.status = r.status; e.data = data;
          throw e;
        }
        return data;
      });
    });
  }

  var CSS = [
    '.gesp{position:fixed;right:14px;bottom:14px;z-index:2147483000;display:flex;align-items:center;gap:8px;font:13px/1.35 "Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif;color:#0f172a}',
    '.gesp *{box-sizing:border-box}',
    '.gesp-home{display:flex;align-items:center;gap:6px;background:#fff;color:#0f172a;border:1px solid #cbd5e1;border-radius:999px;padding:7px 13px;box-shadow:0 8px 24px rgba(2,6,23,.18);font:inherit;font-weight:700;text-decoration:none;cursor:pointer;white-space:nowrap}',
    '.gesp-home:hover{background:#f1f5f9}',
    '.gesp-home:focus-visible{outline:3px solid #60a5fa;outline-offset:2px}',
    '.gesp-home .gesp-hi{font-size:15px;line-height:1}',
    '.gesp-home.busy{opacity:.6;cursor:progress}',
    '.gesp-pill{display:flex;align-items:center;gap:8px;background:#0f172a;color:#fff;border-radius:999px;padding:6px 8px 6px 12px;box-shadow:0 8px 24px rgba(2,6,23,.3);cursor:pointer;user-select:none;border:0;font:inherit}',
    '.gesp-pill:focus-visible{outline:3px solid #60a5fa;outline-offset:2px}',
    '.gesp-app{font-weight:700;white-space:nowrap;max-width:180px;overflow:hidden;text-overflow:ellipsis}',
    '.gesp-dotapp{width:10px;height:10px;border-radius:3px;flex:none}',
    '.gesp-live{display:flex;align-items:center;gap:5px;background:rgba(255,255,255,.12);border-radius:999px;padding:3px 9px;font-size:11.5px;font-weight:600;white-space:nowrap}',
    '.gesp-dot{width:8px;height:8px;border-radius:50%;background:#ef4444}',
    '.gesp-live.on .gesp-dot{background:#22c55e;box-shadow:0 0 0 3px rgba(34,197,94,.25)}',
    '.gesp-view{background:#dbeafe;color:#1e3a8a;border-radius:999px;padding:3px 9px;font-size:11.5px;font-weight:700;white-space:nowrap}',
    '.gesp-menu{position:absolute;right:0;bottom:calc(100% + 8px);width:290px;max-width:calc(100vw - 28px);background:#fff;border:1px solid #e2e8f0;border-radius:12px;box-shadow:0 18px 40px rgba(2,6,23,.25);padding:8px;display:none;max-height:calc(100vh - 90px);overflow:auto}',
    '.gesp.open .gesp-menu{display:block}',
    '.gesp-who{padding:8px 10px 10px;border-bottom:1px solid #e2e8f0;margin-bottom:6px}',
    '.gesp-who b{display:block;font-size:14px}',
    '.gesp-who span{color:#64748b;font-size:12px}',
    '.gesp-sec{font-size:10.5px;letter-spacing:.6px;text-transform:uppercase;color:#94a3b8;font-weight:700;padding:8px 10px 4px}',
    '.gesp-item{display:flex;align-items:center;gap:9px;width:100%;padding:8px 10px;border-radius:8px;text-decoration:none;color:#0f172a;background:none;border:0;font:inherit;cursor:pointer;text-align:left}',
    '.gesp-item:hover,.gesp-item:focus-visible{background:#f1f5f9;outline:none}',
    '.gesp-item.cur{background:#eff6ff}',
    '.gesp-item .gesp-role{margin-left:auto;font-size:11px;color:#64748b}',
    '.gesp-online{padding:8px 10px;font-size:12px;color:#475569;border-top:1px solid #e2e8f0;margin-top:6px}',
    '.gesp-notices{position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:2147483001;display:flex;flex-direction:column;gap:6px;align-items:center;pointer-events:none;width:max-content;max-width:calc(100vw - 24px);font:13px/1.35 "Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif}',
    '.gesp-notice{pointer-events:auto;display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:10px;box-shadow:0 8px 22px rgba(2,6,23,.18);background:#fffbeb;color:#92400e;border:1px solid #fcd34d}',
    '.gesp-notice.info{background:#eff6ff;color:#1e3a8a;border-color:#bfdbfe}',
    '.gesp-notice.error{background:#fef2f2;color:#991b1b;border-color:#fecaca}',
    '.gesp-notice button{border:0;border-radius:7px;padding:5px 10px;font:inherit;font-weight:700;cursor:pointer;background:#0f172a;color:#fff}',
    '.gesp-toast{position:fixed;right:14px;bottom:64px;z-index:2147483001;background:#0f172a;color:#fff;padding:9px 13px;border-radius:10px;font:12.5px "Segoe UI",system-ui,sans-serif;box-shadow:0 10px 28px rgba(2,6,23,.3);opacity:0;transform:translateY(6px);transition:all .25s;pointer-events:none;max-width:320px}',
    '.gesp-toast.show{opacity:1;transform:none}',
    '.gesp-cover{position:fixed;inset:0;z-index:2147483002;background:rgba(241,245,249,.96);display:flex;align-items:center;justify-content:center;padding:24px;font:15px/1.5 "Segoe UI",system-ui,sans-serif;color:#334155;text-align:center}',
    '.gesp-cover a,.gesp-cover button{display:inline-block;margin-top:14px;padding:9px 16px;border-radius:9px;background:#1d4ed8;color:#fff;text-decoration:none;border:0;font:inherit;font-weight:700;cursor:pointer}',
    '.gesp-idle{position:fixed;inset:0;z-index:2147483003;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:16px;font:14px/1.5 "Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif;color:#0f172a}',
    '.gesp-idle-card{background:#fff;border-radius:14px;box-shadow:0 24px 60px rgba(2,6,23,.4);padding:24px;width:min(400px,100%);text-align:center}',
    '.gesp-idle-card h2{margin:0 0 6px;font-size:18px}',
    '.gesp-idle-card p{margin:0 0 16px;color:#475569}',
    '.gesp-idle-card b.n{display:block;font-size:40px;line-height:1.1;color:#b45309;margin-bottom:6px;font-variant-numeric:tabular-nums}',
    '.gesp-idle-card button{width:100%;min-height:44px;border:0;border-radius:10px;background:#1d4ed8;color:#fff;font:inherit;font-weight:700;cursor:pointer}',
    '.gesp-idle-card button:focus-visible{outline:3px solid #93c5fd;outline-offset:2px}',
    '@media print{.gesp,.gesp-notices,.gesp-toast,.gesp-idle{display:none!important}}',
    '@media (max-width:640px){.gesp-app{max-width:90px}.gesp-live .gesp-txt{display:none}.gesp-home{padding:7px 10px}.gesp-home .gesp-ht{display:none}}'
  ].join('\n');

  var root, home, pill, menu, noticesBox, toastEl, toastTimer;

  function ensureStyles() {
    if (document.getElementById('gesp-css')) return;
    var s = el('style'); s.id = 'gesp-css'; s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  function currentApp() { return state.apps.find(function (a) { return a.id === state.appId; }) || null; }

  function renderPill() {
    if (!pill) return;
    var app = currentApp();
    pill.innerHTML = '<span class="gesp-dotapp" style="background:' + esc(app ? app.color : '#64748b') + '"></span>' +
      '<span class="gesp-app">' + esc(app ? app.name : 'GES Portal') + (state.camp ? ' · ' + esc(state.camp.name) : '') + '</span>' +
      (state.viewOnly ? '<span class="gesp-view">👁 View only</span>' : '') +
      '<span class="gesp-live' + (state.live ? ' on' : '') + '"><span class="gesp-dot"></span><span class="gesp-txt">' +
      (state.live ? 'Live · ' + state.online.length : 'Offline') + '</span></span>';
    pill.title = (state.viewOnly ? VIEW_ONLY_TEXT + '\n' : '') +
      (state.live ? 'Connected. Online now: ' + state.online.map(function (u) { return u.name || u.username; }).join(', ')
        : 'Not connected to the server. Your changes are kept and saved when the connection is back.');
  }

  function renderMenu() {
    if (!menu || !state.me) return;
    var me = state.me, app = currentApp();
    var h = '<div class="gesp-who"><b>' + esc(me.name || me.username) + '</b><span>' + esc(me.username) +
      (app && me.apps[app.id] ? ' · ' + roleLabel(app.id, me.apps[app.id]) + ' in ' + esc(app.name) : '') + '</span></div>';
    h += '<div class="gesp-sec">Apps</div><a class="gesp-item" href="/">⌂ All apps</a>';
    state.apps.forEach(function (a) {
      if (!me.apps[a.id]) return;
      h += '<a class="gesp-item' + (a.id === state.appId ? ' cur' : '') + '" href="' + esc(a.path) + '">' +
        '<span class="gesp-dotapp" style="background:' + esc(a.color) + '"></span>' + esc(a.name) +
        '<span class="gesp-role">' + roleLabel(a.id, me.apps[a.id]) + '</span></a>';
    });
    var camps = (me.camps || []);
    if (state.camp && camps.length > 1) {
      h += '<div class="gesp-sec">Camp</div>' + camps.map(function (c) {
        return '<a class="gesp-item' + (c.id === state.camp.id ? ' cur' : '') + '" href="' + esc(location.pathname) + '?camp=' + encodeURIComponent(c.id) + '">🏕 ' + esc(c.name) + '</a>';
      }).join('');
    }
    h += '<div class="gesp-sec">Account</div>';
    if (me.isAdmin) h += '<a class="gesp-item" href="/admin">⚙ Users, backups &amp; activity</a>';
    h += '<a class="gesp-item" href="/login?change=1&amp;self=1">🔑 Change my password</a>' +
      '<button class="gesp-item" type="button" data-gesp="logout">⎋ Sign out</button>';
    h += '<div class="gesp-online"><b>Online in this app (' + state.online.length + '):</b><br>' +
      (state.online.map(function (u) { return esc(u.name || u.username); }).join(', ') || '—') + '</div>';
    menu.innerHTML = h;
  }

  function mount(options) {
    state.appId = options.appId || null;
    state.me = options.me;
    ensureStyles();
    if (!root) {
      root = el('div', 'gesp');
      pill = el('button', 'gesp-pill'); pill.type = 'button'; pill.setAttribute('aria-haspopup', 'true');
      menu = el('div', 'gesp-menu'); menu.setAttribute('role', 'menu');
      // always in sight: back to the portal's dashboard (saves anything waiting first)
      home = el('a', 'gesp-home', '<span class="gesp-hi" aria-hidden="true">⌂</span><span class="gesp-ht">Dashboard</span>');
      home.href = '/'; home.title = 'Back to the dashboard'; home.setAttribute('aria-label', 'Back to the dashboard');
      home.addEventListener('click', function (e) {
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; // new tab: nothing is left
        e.preventDefault();
        goHome();
      });
      root.appendChild(menu); root.appendChild(home); root.appendChild(pill);
      document.body.appendChild(root);
      pill.addEventListener('click', function (e) { e.stopPropagation(); root.classList.toggle('open'); renderMenu(); });
      document.addEventListener('click', function (e) { if (!root.contains(e.target)) root.classList.remove('open'); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') root.classList.remove('open'); });
      menu.addEventListener('click', function (e) {
        var b = e.target.closest('[data-gesp="logout"]');
        if (b) signOut();
      });
    }
    renderPill();
    return api('GET', '/api/apps').then(function (apps) { state.apps = apps; renderPill(); renderMenu(); }).catch(function () { });
  }

  /** Set by the sync layer so signing out waits for pending saves. */
  var beforeLeave = function () { return Promise.resolve(); };
  function onBeforeLeave(fn) { beforeLeave = fn; }
  /*
   * Leaving the page on purpose (Dashboard, Sign out): nothing typed may be lost.
   * 1. the box being typed in is closed, so the app takes its value now;
   * 2. a short wait: the apps hand a change to the saver a moment later (Daily Costing 120 ms,
   *    Manpower 150 ms) - leaving before that would leave the change behind;
   * 3. the saver's promise: it resolves only when everything is on the server (it keeps
   *    waiting while there is no connection).
   */
  var HAND_OVER_MS = 300;
  var leaving = false;
  function leaveSaved(message) {
    var a = document.activeElement;
    if (a && a !== document.body && typeof a.blur === 'function') a.blur();
    var slow = setTimeout(function () { toast(message, 8000); }, 900);
    return new Promise(function (res) { setTimeout(res, HAND_OVER_MS); })
      .then(function () { return beforeLeave(); })
      .catch(function () { })
      .then(function () { clearTimeout(slow); });
  }
  function goHome() {
    if (leaving) return;
    leaving = true;
    home.classList.add('busy'); home.setAttribute('aria-busy', 'true');
    leaveSaved('Saving your changes first - you go to the dashboard as soon as they are saved.')
      .then(function () { location.href = '/'; });
  }
  function signOut() {
    if (leaving) return;
    leaving = true;
    leaveSaved('Saving your changes first - you are signed out as soon as they are saved.')
      .then(function () { return api('POST', '/api/logout', {}).catch(function () { }); })
      .then(function () { location.href = '/login'; });
  }

  function setLive(on) { state.live = !!on; renderPill(); }
  /**
   * View-only accounts: a "View only" mark on the bar (it covers nothing) and the explanation
   * once, as a message that goes away by itself.
   */
  function setViewOnly(on) {
    var was = state.viewOnly;
    state.viewOnly = !!on;
    renderPill();
    if (on && !was) toast(VIEW_ONLY_TEXT, 6000);
  }
  function setOnline(list) { state.online = list || []; renderPill(); if (root && root.classList.contains('open')) renderMenu(); }

  function notice(id, text, opts) {
    opts = opts || {};
    if (!noticesBox) { noticesBox = el('div', 'gesp-notices'); document.body.appendChild(noticesBox); }
    var n = document.getElementById('gesp-n-' + id);
    if (!n) { n = el('div'); n.id = 'gesp-n-' + id; noticesBox.appendChild(n); }
    n.className = 'gesp-notice ' + (opts.kind || 'warn');
    n.setAttribute('role', 'status');
    n.innerHTML = '<span>' + esc(text) + '</span>';
    if (opts.action) {
      var b = el('button', null, esc(opts.action.label)); b.type = 'button';
      b.addEventListener('click', opts.action.run);
      n.appendChild(b);
    }
  }
  function clearNotice(id) { var n = document.getElementById('gesp-n-' + id); if (n) n.remove(); }

  function toast(text, ms) {
    ensureStyles();
    if (!toastEl) { toastEl = el('div', 'gesp-toast'); toastEl.setAttribute('role', 'status'); document.body.appendChild(toastEl); }
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, ms || 3500);
  }

  function cover(html) {
    ensureStyles();
    var c = document.getElementById('gesp-cover');
    if (!html) { if (c) c.remove(); return; }
    if (!c) { c = el('div', 'gesp-cover'); c.id = 'gesp-cover'; (document.body || document.documentElement).appendChild(c); }
    c.innerHTML = '<div>' + html + '</div>';
  }

  // ------------------------------------------------------------------ camps
  function readLocal(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function writeLocal(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } }

  /**
   * The camp this page works on, for an app with a separate set of data per camp:
   * ?camp=<id> in the address, else the camp used last time, else the only camp - else the person
   * picks one. Resolves null for apps that hold every camp in one set of data (Camp Management).
   * Never resolves while a message or the camp list is shown instead of the app.
   */
  function chooseCamp(appId, me, perCamp) {
    if (!perCamp) return Promise.resolve(null);
    var list = (me && me.camps) || [];
    if (!list.length) {
      cover('No camp has been given to you yet.<br>Ask a portal admin to tick your camp on the Users page.<br><a href="/">Back to all apps</a>');
      return new Promise(function () { });
    }
    var byId = function (id) { return list.find(function (c) { return c.id === id; }) || null; };
    var asked = new URLSearchParams(location.search).get('camp');
    var camp = byId(asked) || (asked ? null : byId(readLocal('ges.camp.' + appId))) || (list.length === 1 ? list[0] : null);
    if (!camp) {
      cover((asked ? 'You do not have access to that camp.<br><br>' : '') + '<b>Choose the camp</b><br>' + list.map(function (c) {
        return '<a href="' + esc(location.pathname) + '?camp=' + encodeURIComponent(c.id) + '">🏕 ' + esc(c.name) + '</a>';
      }).join(' ') + '<br><a href="/" style="background:#64748b">Back to all apps</a>');
      return new Promise(function () { });
    }
    state.camp = camp;
    writeLocal('ges.camp.' + appId, camp.id);
    if (asked !== camp.id) {
      var q = new URLSearchParams(location.search); q.set('camp', camp.id);
      try { history.replaceState(null, '', location.pathname + '?' + q.toString() + location.hash); } catch (e) { /* not allowed */ }
    }
    renderPill();
    return Promise.resolve(camp);
  }

  /** Adds ?camp=<id> (the page's camp) to an API address. */
  function withCamp(url) {
    if (!state.camp) return url;
    return url + (url.indexOf('?') < 0 ? '?' : '&') + 'camp=' + encodeURIComponent(state.camp.id);
  }

  // ------------------------------------------------------------------ automatic sign-out
  /*
   * After some minutes without using any page of the portal (mouse, keyboard, touch, scrolling,
   * counted across all open tabs) the person is signed out: a warning comes one minute before,
   * and anything waiting to be saved is saved first. The limit comes from the server (/api/me),
   * which has the same rule and allows a little longer, so the page always signs out first.
   * Requests a page makes by itself (live updates) do not count as use.
   */
  var IDLE_KEY = 'ges.lastActive';       // shared by the tabs: the time of the last use
  var WARN_MS = 60 * 1000, PING_MS = 60 * 1000, CHECK_MS = 1000;
  var idle = { limitMs: 0, last: 0, lastPing: 0, unsent: false, box: null, leaving: false };

  function lastUse() { return Math.max(idle.last, Number(readLocal(IDLE_KEY)) || 0); }
  function tellServer() {
    idle.unsent = false;
    idle.lastPing = Date.now();
    api('POST', '/api/me/active', {}).catch(function () { /* sent again with the next use */ });
  }
  var lastXY = '';
  function used(e) {
    if (idle.leaving) return;
    if (e && e.type === 'pointermove') { // only a real move (pages that redraw under a still mouse do not count)
      var xy = e.screenX + ',' + e.screenY;
      if (xy === lastXY) return;
      lastXY = xy;
    }
    var now = Date.now();
    if (now - idle.last < 1000) return; // mouse moves come many times a second
    idle.last = now;
    writeLocal(IDLE_KEY, String(now));
    idle.unsent = true;
    if (now - idle.lastPing >= PING_MS) tellServer();
    hideIdleWarning();
  }
  function showIdleWarning(seconds) {
    ensureStyles();
    if (!idle.box) {
      idle.box = el('div', 'gesp-idle');
      idle.box.setAttribute('role', 'alertdialog');
      idle.box.setAttribute('aria-modal', 'true');
      idle.box.setAttribute('aria-labelledby', 'gesp-idle-h');
      idle.box.innerHTML = '<div class="gesp-idle-card"><h2 id="gesp-idle-h">Are you still there?</h2>' +
        '<p>You have not used the portal for a while. For safety you will be signed out in</p><b class="n" aria-live="polite"></b>' +
        '<p>Everything you saved is kept.</p><button type="button">Stay signed in</button></div>';
      idle.box.querySelector('button').addEventListener('click', function () { used(); });
      document.body.appendChild(idle.box);
      idle.box.querySelector('button').focus();
      beforeLeave().catch(function () { }); // save anything waiting now, not at the last second
    }
    idle.box.querySelector('.n').textContent = seconds + ' s';
  }
  function hideIdleWarning() {
    if (idle.box) { idle.box.remove(); idle.box = null; }
  }
  function idleSignOut() {
    idle.leaving = true;
    showIdleWarning(0);
    var card = idle.box.querySelector('.gesp-idle-card');
    card.innerHTML = '<h2>Signing out…</h2><p>Saving your last changes first.</p>';
    var back = location.pathname + location.search;
    // never leave while something is still waiting to be saved (e.g. no connection right now)
    beforeLeave().catch(function () { }).then(function () {
      return api('POST', '/api/logout', {}).catch(function () { });
    }).then(function () {
      location.href = '/login?idle=1&next=' + encodeURIComponent(back);
    });
  }
  function checkIdle() {
    if (idle.leaving) return;
    var now = Date.now(), quiet = now - lastUse();
    if (idle.unsent && now - idle.lastPing >= PING_MS) tellServer();
    if (quiet >= idle.limitMs) idleSignOut();
    else if (quiet >= idle.limitMs - WARN_MS) showIdleWarning(Math.ceil((idle.limitMs - quiet) / 1000));
    else hideIdleWarning();
  }
  function startIdleTimer(info) {
    if (!info || !(info.minutes > 0) || idle.limitMs) return;
    idle.limitMs = info.minutes * 60 * 1000;
    // the server knows when this session was last used (e.g. just signed in): never count from earlier
    idle.last = Math.max(lastUse(), Date.now() - (info.idleSeconds || 0) * 1000);
    // (no 'scroll': pages also scroll by themselves)
    ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'].forEach(function (ev) {
      window.addEventListener(ev, used, { capture: true, passive: true });
    });
    setInterval(checkIdle, CHECK_MS); // also closes this tab's warning when another tab is used
  }
  api('GET', '/api/me').then(function (me) { startIdleTimer(me && me.idle); }, function () { });

  function displayName(username) {
    var o = state.online.find(function (u) { return u.username === username; });
    return (o && o.name) || username;
  }

  window.GESPortal = {
    mount: mount, setLive: setLive, setOnline: setOnline, setViewOnly: setViewOnly, notice: notice, clearNotice: clearNotice,
    toast: toast, cover: cover, api: api, esc: esc, displayName: displayName, onBeforeLeave: onBeforeLeave,
    goLogin: goLogin, ROLE_LABEL: ROLE_LABEL, roleLabel: roleLabel, chooseCamp: chooseCamp, withCamp: withCamp,
    camp: function () { return state.camp; }
  };
})();
