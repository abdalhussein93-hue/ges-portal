/*
 * What the Menu and Menu Costing pages have in common: questions in a window, dates, and steps on the server.
 * Both pages have the same <dialog id="dlg"> in their HTML and use /shared/menu-look.css.
 */
(function () {
  'use strict';
  var Portal = window.GESPortal, esc = Portal.esc;
  var SEEN_MS = 6000;
  function $(id) { return document.getElementById(id); }

  var fmtDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' });
  var fmtWhen = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

  var dlg = $('dlg');
  /**
   * Asks in a window. o: {title, html, ok, danger, wide, cancel (null: only one button), value(): what to
   * return (a string starting with "!" is a problem to show)}. Resolves null when cancelled.
   */
  function ask(o) {
    return new Promise(function (resolve) {
      var answer = null;
      dlg.className = o.wide ? 'wide' : '';
      $('dlgTitle').textContent = o.title;
      $('dlgBody').innerHTML = o.html;
      $('dlgFoot').innerHTML = '<span id="dlgBad" role="alert" style="color:var(--red);margin-right:auto"></span>' +
        (o.cancel === null ? '' : '<button type="button" class="btn" data-x="no">' + esc(o.cancel || 'Cancel') + '</button>') +
        (o.ok ? [].concat(o.ok).map(function (t, i) { return '<button type="button" class="btn ' + (o.danger ? 'bad' : 'main') + '" data-x="' + i + '">' + esc(t) + '</button>'; }).join('') : '');
      $('dlgFoot').onclick = function (e) {
        var b = e.target.closest('[data-x]');
        if (!b) return;
        if (b.dataset.x !== 'no') {
          var v = o.value ? o.value(Number(b.dataset.x)) : true;
          if (typeof v === 'string' && v.charAt(0) === '!') { $('dlgBad').textContent = v.slice(1); return; }
          answer = v;
        }
        dlg.close();
      };
      $('dlgForm').onsubmit = function (e) { e.preventDefault(); var b = $('dlgFoot').querySelector('[data-x="0"]'); if (b) b.click(); };
      dlg.onclose = function () { resolve(answer); };
      dlg.showModal();
      if (o.onOpen) o.onOpen();
    });
  }
  function tell(title, message) { return ask({ title: title, html: '<p>' + esc(message) + '</p>', ok: 'OK', cancel: null }); }

  /**
   * Steps on the server for one page.
   * @param {string} base  e.g. "/api/menu/"
   * @param {object} engine  the page's sync engine (bridge.js)
   * @param {{state: object, draw: function}} page  state.working is true while a step runs
   */
  function steps(base, engine, page) {
    /** Waits until this page has seen a revision (its own saves come back as live changes). */
    function seen(rev) {
      return new Promise(function (resolve) {
        var until = Date.now() + SEEN_MS;
        (function look() { if (engine.state.rev >= rev || Date.now() > until) resolve(); else setTimeout(look, 40); })();
      });
    }
    function post(path, body) { return Portal.api('POST', base + path, body); }
    /** One step on the server; the page is drawn again with the result. Resolves null if it was refused. */
    function step(path, body, done) {
      if (page.state.working) return Promise.resolve(null);
      page.state.working = true;
      document.body.style.cursor = 'progress';
      return post(path, body).then(function (r) {
        return seen(r.rev).then(function () { if (done) Portal.toast(typeof done === 'function' ? done(r) : done); return r; });
      }, function (e) {
        if (e.status === 401) return null;
        return tell('This was not done', e.status ? e.message : 'There is no connection to the server. Please try again.').then(function () { return null; });
      }).then(function (r) {
        page.state.working = false;
        document.body.style.cursor = '';
        page.draw();
        return r;
      });
    }
    return { seen: seen, post: post, step: step };
  }

  // ------------------------------------------------------------------ Excel and PDF files
  var excelJs = null;
  /** The Excel library is large, so it is loaded the first time it is needed. */
  function loadExcel() {
    if (!excelJs) {
      excelJs = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = '/shared/exceljs-min.js';
        s.onload = function () { resolve(window.ExcelJS); };
        s.onerror = function () { excelJs = null; s.remove(); reject(new Error('The Excel part of this page could not be loaded. Check the connection and try again.')); };
        document.head.appendChild(s);
      });
    }
    return excelJs;
  }
  function download(name, data, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: type }));
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  window.GESMenuPage = {
    ask: ask, tell: tell, loadExcel: loadExcel, download: download, steps: steps, dialog: dlg,
    plural: function (n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); },
    today: function () { return fmtDay.format(new Date()); },
    when: function (iso) { return iso ? fmtWhen.format(new Date(iso)) : ''; }
  };
})();
