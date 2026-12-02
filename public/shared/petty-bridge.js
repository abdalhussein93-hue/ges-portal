/*
 * Connects Petty Cash to the portal server.
 *
 * The program already supports running as a desktop program: it loads and saves its whole ledger
 * through window.desktopStorage. This file provides that object, backed by the server, so the
 * program's own code is unchanged. Loaded in <head>, before the program's script.
 *
 * - RELOAD mode: the ledger lives inside the program, so when someone else changes it the page
 *   reloads as soon as the user pauses (never while typing or editing an entry).
 * - Each camp has its own cash box (the portal asks which camp first).
 * - The cashier (Operator) cannot record "Money returned", undo it or restore a backup: the built
 *   page asks GESPetty.isAdmin(), and the server refuses it anyway.
 * - Nothing is kept in this browser's storage (shared PCs).
 */
(function () {
  'use strict';

  // the program's old browser-only copies: never kept on a shared PC
  try { ['pettyCashLedger_v2', 'pettyCashClaims_v2', 'pettyCashSeq_v2'].forEach(function (k) { localStorage.removeItem(k); }); } catch (e) { /* storage blocked */ }

  function userIsBusy() {
    var a = document.activeElement;
    if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return true;
    var cancel = document.getElementById('cancelEdit'); // an entry is being edited
    return !!(cancel && !cancel.hidden);
  }

  var engine = window.GESBridge.create('petty', { isBusy: userIsBusy });

  var role = null;
  window.GESPetty = { isAdmin: function () { return role === 'admin'; } };
  engine.ready.then(function (r) {
    role = r.role;
    if (role !== 'viewer') return;
    var css = document.createElement('style'); // viewers only look
    css.textContent = '#entryForm,#formHeading,#restoreBtn,.row-actions,.claim-actions{display:none!important}' +
      'section.card:has(#entryForm){display:none!important}';
    (document.head || document.documentElement).appendChild(css);
  }, function () { });

  function today() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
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
        // empty server: only an Admin gets here (the bridge stops others) and starts a new ledger
        return { ok: true, data: r.doc ? JSON.stringify(r.doc) : null };
      });
    },
    saveData: function (payload) {
      var doc;
      try { doc = JSON.parse(payload); } catch (e) { return Promise.resolve({ ok: false }); }
      engine.save(doc);
      return Promise.resolve({ ok: true });
    },
    autoBackup: function () { return Promise.resolve({ ok: true }); }, // the server keeps every change and its backups
    exportBackup: function (json, name) {
      download(name || 'PettyCash-Backup-' + today() + '.json', json);
      return Promise.resolve({ ok: true, file: 'your Downloads folder (' + (name || 'backup') + ')' });
    },
    // before an Admin restores a backup, the current ledger is downloaded as a safety copy
    safetyBackup: function (json) {
      var name = 'PettyCash-before-restore-' + today() + '.json';
      download(name, json);
      return Promise.resolve({ ok: true, file: 'your Downloads folder (' + name + ')' });
    },
    getDataPath: function () {
      return engine.ready.then(function (r) {
        return { dataFile: 'Saved on the portal server' + (r.camp && r.camp.name ? ' (' + r.camp.name + ')' : ''), backupDir: 'kept on the portal server' };
      });
    }
  };
  // no importBackup: "Restore from backup" uses the browser's file picker
})();
