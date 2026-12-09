/*
 * Connects the Daily Costing & Stock app to the portal server.
 *
 * The app already knows how to run as a desktop program: it calls window.desktopStorage to
 * load and save its data. This file provides that object, backed by the server, so the
 * app's own code is unchanged. Loaded in <head>, before the app's script.
 *
 * LIVE mode: changes by others are applied straight into the app's data (the global `db`)
 * and the current screen is redrawn.
 */
(function () {
  'use strict';
  var P = window.GVCPatch;
  var IDLE_MS = 4000;

  function userIsBusy() {
    var modal = document.getElementById('modalBg');
    if (modal && modal.classList.contains('show')) return true;
    var a = document.activeElement;
    if (!a || !/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) || !a.closest('#content')) return false;
    // The cursor stays in a day list, the search box or an amount long after the person finished with it.
    // There it counts only while they use the page, or while an amount they typed is not saved yet.
    if (a.closest('.controls, #dTable')) return unsavedInput === a || Date.now() - engine.state.lastInput < IDLE_MS;
    return true;
  }
  var unsavedInput = null; // an amount is saved when the person leaves its box or presses Enter ("change")
  document.addEventListener('input', function (e) { if (e.target.closest && e.target.closest('#dTable')) unsavedInput = e.target; }, true);
  document.addEventListener('change', function (e) { if (e.target === unsavedInput) unsavedInput = null; }, true);
  document.addEventListener('focusout', function (e) { if (e.target === unsavedInput) unsavedInput = null; }, true);

  /* global db, migrate */
  var AMOUNTS = ['cons', 'received'];
  var APPROVAL = ['dayLocks', 'dayReviews', 'dayRequests'];
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o || {}, k); }

  /**
   * What the Executive Chef's page saves: the amounts and the approval sections, and everything else
   * as the server has it. (When it loads, the app fills in missing fields of items and settings. The
   * Chef may not change those, so sending them would make the server refuse the Chef's whole save.)
   */
  function chefData() {
    var known = engine.state.known, out = Object.assign({}, known), months = Object.assign({}, known.months);
    APPROVAL.forEach(function (k) { if (has(db, k)) out[k] = db[k]; });
    Object.keys(db.months || {}).forEach(function (mk) {
      var mine = db.months[mk];
      if (!has(months, mk)) {
        if (AMOUNTS.some(function (s) { return Object.keys(mine[s] || {}).length; })) months[mk] = mine;
        return;
      }
      months[mk] = Object.assign({}, months[mk]);
      AMOUNTS.forEach(function (s) { if (has(mine, s)) months[mk][s] = mine[s]; });
    });
    if (known.months || Object.keys(months).length) out.months = months;
    return out;
  }

  /** Undoes, on this page, anything the Chef may not change (it is never saved). Amounts are kept. */
  function undoOthers() {
    var known = engine.state.known;
    Object.keys(db).forEach(function (k) { if (k !== 'months' && APPROVAL.indexOf(k) < 0 && !has(known, k)) delete db[k]; });
    Object.keys(known).forEach(function (k) { if (k !== 'months' && APPROVAL.indexOf(k) < 0) db[k] = P.clone(known[k]); });
    Object.keys(db.months || {}).forEach(function (mk) {
      var mine = db.months[mk], saved = (known.months || {})[mk];
      if (!saved) return;
      Object.keys(mine).forEach(function (s) { if (AMOUNTS.indexOf(s) < 0 && !has(saved, s)) delete mine[s]; });
      Object.keys(saved).forEach(function (s) { if (AMOUNTS.indexOf(s) < 0) mine[s] = P.clone(saved[s]); });
    });
    migrate();
  }

  var engine = window.GESBridge.create('costing', {
    // `db` is the app's own data object (declared by the app's script; may be replaced by its Restore)
    getLive: function () { return engine.state.role === 'chef' ? chefData() : db; },
    onAdded: function (ops) { if (window.GESApp.onAdded) window.GESApp.onAdded(ops); }, // costing-days.js
    applyLive: function (ops) {
      P.apply(db, ops);
      if (window.GESApp.onLive) window.GESApp.onLive(); // costing-days.js: badges and messages at once, even while the person types
    },
    rerender: function () {
      if (typeof render !== 'function') return;
      var list = document.querySelector('#content .tablescroll');
      var top = list ? list.scrollTop : 0, left = list ? list.scrollLeft : 0, y = window.scrollY;
      var a = document.activeElement, cell = a && a.dataset && (a.dataset.q || a.dataset.recv), kind = a && a.dataset && a.dataset.q ? 'q' : 'recv';
      render(); // eslint-disable-line no-undef
      if (cell) { // and keep the cursor in the same amount
        var again = [].find.call(document.querySelectorAll('#dTable input'), function (i) { return i.dataset[kind] === cell; });
        if (again && !again.disabled) again.focus({ preventScroll: true });
      }
      list = document.querySelector('#content .tablescroll');
      if (list) { list.scrollTop = top; list.scrollLeft = left; } // stay where the person was reading
      window.scrollTo(window.scrollX, y);
    },
    isBusy: userIsBusy
  });

  function download(name, content) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }

  window.desktopStorage = {
    isDesktop: true,
    loadData: function () {
      return engine.ready.then(function (r) {
        return { ok: true, data: r.doc ? JSON.stringify(r.doc) : null }; // null: the app starts with its built-in catalogue
      });
    },
    saveData: function () {
      engine.save(null); // LIVE mode reads the app's current data itself
      return Promise.resolve({ ok: true });
    },
    autoBackup: function () { return Promise.resolve({ ok: true }); }, // the server keeps backups
    exportBackup: function (json, name) {
      download(name || 'Costing_Backup.json', json);
      return Promise.resolve({ ok: true, file: name });
    },
    getDataPath: function () { return Promise.resolve({ dataFile: 'Saved on the portal server', backupDir: 'Kept on the portal server' }); }
  };

  /** Used by the "Clear day" button (see tools/build-apps.js), costing-days.js and the Prices page add-ons. */
  window.GESApp = {
    isAppAdmin: engine.isAppAdmin, verifyOwnPassword: engine.verifyOwnPassword, ready: engine.ready, undoOthers: undoOthers,
    /** The Executive Chef sees the Prices page but cannot set prices (the server refuses it too). */
    pricesReadOnly: function () { return engine.state.role === 'chef'; }
  };
})();
