/*
 * Menu - the page "Name tags": the cards of a day of an approved menu, or cards typed for an event, to
 * print or to save as PDF. The drawing is in name-tags.js. Nothing here changes a menu: corrected names
 * and the typed cards are kept in this browser only.
 *
 *   window.GESNameTagsPage.create({rows(menu, start), menu(), draw()}) -> {html(day), opened(), click(button), busy()}
 */
(function () {
  'use strict';
  var Menu = window.GVCMenu, Tags = window.GESNameTags, Page = window.GESMenuPage, Portal = window.GESPortal, esc = Portal.esc;
  var KEPT = 'menu.nametags', MAX_COPIES = 50, MAX_OWN = 200;
  function $(id) { return document.getElementById(id); }

  function create(app) {
    var art = null, loading = null, failed = false;
    var kept = read();              // {names: {dish: name}, kinds: {dish: kind}, own: [{id, kind, name}]}
    var S = { menu: '', meal: 'lunch', off: {}, copies: {} };
    var cards = [];                 // the cards on the screen

    function read() {
      var k = null;
      try { k = JSON.parse(localStorage.getItem(KEPT)); } catch (e) { /* storage blocked, or not ours */ }
      var isMap = function (x) { return !!x && typeof x === 'object' && !Array.isArray(x); };
      return { names: k && isMap(k.names) ? k.names : {}, kinds: k && isMap(k.kinds) ? k.kinds : {}, own: k && Array.isArray(k.own) ? k.own.filter(function (c) { return c && typeof c.name === 'string' && typeof c.kind === 'string'; }) : [] };
    }
    function keep() { try { localStorage.setItem(KEPT, JSON.stringify(kept)); } catch (e) { /* the cards still work until the page is closed */ } }

    /** Loads the fonts and the logo once. */
    function load() {
      if (art || loading) return;
      var get = function (f) { return fetch(f).then(function (r) { if (!r.ok) throw new Error(f); return r.arrayBuffer(); }).then(function (b) { return new Uint8Array(b); }); };
      failed = false;
      loading = Promise.all([get('caladea-bold.ttf'), get('carlito-bold.ttf'), get('name-tag-logo.png'), document.fonts.load('700 20px Caladea'), document.fonts.load('700 9px Carlito')]).then(function (f) {
        art = Tags.art({ name: f[0], kind: f[1], logo: f[2] });
      }).catch(function () { failed = true; }).then(function () { loading = null; app.draw(); });
    }

    // ---------------------------------------------------------------- the cards
    /** One card: what was found, and what is written on it now. */
    function card(key, dish, kind, name) {
      return { key: key, dish: dish, kind: dish && kept.kinds['=' + dish] || kind, name: dish && kept.names['=' + dish] || name, firstKind: kind, firstName: name };
    }
    function collect(day) {
      if (S.menu === 'own') return kept.own.map(function (c) { return card('own ' + c.id, null, c.kind, c.name); });
      var start = Menu.weekStart(day), rows = app.rows(S.menu, start);
      return !rows ? null : Tags.cardsOf(S.menu, rows, Menu.dayIndex(start, day), S.meal).map(function (c) { return card([S.menu, day, c.dish].join(' '), c.dish, c.kind, c.name); });
    }
    function copies(c) { return S.off[c.key] ? 0 : S.copies[c.key] || 1; }
    /** Every card as often as it is printed. */
    function chosen() { var list = []; cards.forEach(function (c) { for (var i = copies(c); i > 0; i--) list.push(c); }); return list; }
    function countText() { var n = chosen().length; return n ? Page.plural(n, 'card') + ', ' + Page.plural(Math.ceil(n / Tags.ON_PAGE), 'page') : 'No cards chosen'; }

    function html(day) {
      if (!S.menu) S.menu = app.menu();
      cards = collect(day) || [];
      var none = !collect(day), own = S.menu === 'own', i = Menu.dayIndex(Menu.weekStart(day), day), today = Page.today();
      var pill = function (attr, id, label, on) { return '<button type="button" data-' + attr + '="' + id + '" aria-pressed="' + on + '"' + (on ? ' class="on"' : '') + '>' + esc(label) + '</button>'; };
      var h = '<div class="bar"><div class="pills" role="group" aria-label="Menu">' + Menu.MENUS.map(function (m) { return pill('tagmenu', m.id, m.name, S.menu === m.id); }).join('') + pill('tagmenu', 'own', 'My own cards', own) + '</div>';
      if (!own) {
        h += '<button type="button" class="btn" data-day="-1" aria-label="The day before">‹</button><div class="month"><span>' + Menu.DAYS[i] + ', ' + Menu.dateText(day, true) + '</span></div><button type="button" class="btn" data-day="1" aria-label="The next day">›</button>' +
          (day !== today ? '<button type="button" class="btn" data-day="0">Today</button>' : '<span class="tag approved">Today</span>') +
          '<div class="pills" role="group" aria-label="Meal">' + Menu.MEALS.map(function (m) { return pill('tagmeal', m.id, m.name, S.meal === m.id); }).join('') + pill('tagmeal', 'all', 'All day', !S.meal) + '</div>';
      }
      h += '<div class="push tag-acts"><b id="tagCount">' + countText() + '</b><button type="button" class="btn" data-tag="pdf">⤓ PDF</button><button type="button" class="btn main" data-tag="print">Print</button></div></div>';
      if (own) {
        h += '<div class="card"><h2>Cards for an event</h2><p>One name in each line. They stay in this browser until you remove them.</p><div class="own-tags">' +
          '<label>Small line above the name<input type="text" id="ownKind" maxlength="' + Tags.MAX_KIND + '" placeholder="Salad" autocomplete="off"></label>' +
          '<label>Names<textarea id="ownNames" rows="4" placeholder="Tabbouleh&#10;Greek Salad"></textarea></label>' +
          '<div><button type="button" class="btn main" data-tag="add">＋ Add the cards</button>' + (cards.length ? ' <button type="button" class="btn bad" data-tag="clear">Remove all</button>' : '') + '</div></div></div>';
      }
      if (none) return h + '<div class="empty-page"><b>No approved menu for this day yet</b>' + esc(Menu.menuOf(S.menu).name + ', ' + Menu.weekText(Menu.weekStart(day))) + '</div>';
      if (!cards.length) return h + (own ? '' : '<div class="empty-page"><b>Nothing to eat here</b>This menu has no dishes for this meal.</div>');
      if (!art) return h + '<div class="empty-page">' + (failed ? '<b>The cards could not be loaded</b>Check the connection.<br><button type="button" class="btn main" data-tag="again">Try again</button>' : 'Preparing the cards…') + '</div>';
      return h + '<p class="hint">Change a name or the small line above it by typing under the card. It changes the card only, not the menu. ' +
        '<button type="button" class="btn sm" data-tag="all">Choose all</button> <button type="button" class="btn sm" data-tag="none">Choose none</button></p>' +
        '<div class="tags-grid">' + cards.map(function (c, k) {
          return '<section class="name-tag' + (copies(c) ? '' : ' off') + '" data-k="' + k + '"><div class="look">' + look(c) + '</div><div class="edit">' +
            '<input type="text" data-part="kind" maxlength="' + Tags.MAX_KIND + '" value="' + esc(c.kind) + '" aria-label="Small line above the name" autocomplete="off">' +
            '<input type="text" data-part="name" maxlength="' + Tags.MAX_NAME + '" value="' + esc(c.name) + '" aria-label="Name" autocomplete="off">' +
            '<div class="foot"><label><input type="checkbox" data-part="on"' + (copies(c) ? ' checked' : '') + '> Print</label><label>Copies <input type="number" data-part="copies" min="1" max="' + MAX_COPIES + '" value="' + (S.copies[c.key] || 1) + '"></label>' +
            (own ? '<button type="button" class="btn sm bad" data-tag="remove" data-k="' + k + '">Remove</button>' : '') + '</div></div></section>';
        }).join('') + '</div>';
    }
    function look(c) { var bad = Tags.problem(c); return bad ? '<p class="bad">' + esc(bad) + '</p>' : Tags.svg(c, art); }

    // ---------------------------------------------------------------- typing
    $('page').addEventListener('input', function (ev) {
      var box = ev.target.closest('.name-tag'), part = ev.target.dataset.part;
      if (!box || !part) return;
      var c = cards[Number(box.dataset.k)], v = ev.target.value;
      if (part === 'copies') {
        S.copies[c.key] = Math.min(MAX_COPIES, Math.max(1, Math.round(Number(v)) || 1));
      } else if (part === 'on') {
        S.off[c.key] = !ev.target.checked;
        box.classList.toggle('off', !ev.target.checked);
      } else {
        write(c, part, v.replace(/\s+/g, ' ').trim());
        box.querySelector('.look').innerHTML = look(c);
      }
      $('tagCount').textContent = countText();
    });
    $('page').addEventListener('change', function (ev) { // leaving a field shows what is really used
      var box = ev.target.closest('.name-tag'), part = ev.target.dataset.part;
      if (!box || (part !== 'kind' && part !== 'name' && part !== 'copies')) return;
      var c = cards[Number(box.dataset.k)];
      ev.target.value = part === 'copies' ? S.copies[c.key] || 1 : c[part];
    });
    /** An empty field brings back the text of the menu. */
    function write(c, part, text) {
      var first = part === 'kind' ? c.firstKind : c.firstName;
      c[part] = text || first;
      if (!c.dish) {
        kept.own.forEach(function (o) { if ('own ' + o.id === c.key) o[part] = c[part]; });
      } else {
        var map = part === 'kind' ? kept.kinds : kept.names;
        if (c[part] === first) delete map['=' + c.dish]; else map['=' + c.dish] = c[part];
      }
      keep();
    }

    // ---------------------------------------------------------------- buttons
    function title() { return 'Name tags - ' + (S.menu === 'own' ? 'own cards' : Menu.menuOf(S.menu).name + ' ' + (S.meal ? Menu.MEALS.find(function (m) { return m.id === S.meal; }).name.toLowerCase() : 'all day')); }
    /** The cards to print, or null after saying why not. */
    function ready() {
      var list = chosen(), bad = list.map(Tags.problem).filter(Boolean)[0];
      if (!list.length || bad || !art) { Page.tell('Nothing was printed', bad || (list.length ? 'The cards are still loading.' : 'Choose at least one card.')); return null; }
      return list;
    }
    var ACTIONS = {
      pdf: function (day) {
        var list = ready(), name = title() + (S.menu === 'own' ? '' : ' - ' + Menu.dateText(day, true));
        if (list) Tags.pdf(list, art, name).then(function (b) { Page.download(name + '.pdf', b, 'application/pdf'); Portal.toast('Downloaded: ' + name); }).catch(function (e) { Page.tell('The file was not made', e.message); });
      },
      print: function () {
        var list = ready(), sheet = document.createElement('div'), paper = document.createElement('style');
        if (!list) return;
        sheet.id = 'tagSheet';
        sheet.innerHTML = Tags.pages(list).map(function (p) { return Tags.pageSvg(p, art); }).join('');
        paper.textContent = '@page{size:A4 portrait;margin:0}'; // only while the cards are printed
        document.head.appendChild(paper);
        document.body.appendChild(sheet);
        document.body.classList.add('print-tags');
        window.addEventListener('afterprint', function () { document.body.classList.remove('print-tags'); sheet.remove(); paper.remove(); }, { once: true });
        // the logo must be there before the printer asks for it
        var logo = new Image();
        logo.src = 'name-tag-logo.png';
        logo.decode().catch(function () { /* print anyway */ }).then(function () { window.print(); });
      },
      all: function () { cards.forEach(function (c) { delete S.off[c.key]; }); app.draw(); },
      none: function () { cards.forEach(function (c) { S.off[c.key] = true; }); app.draw(); },
      again: function () { load(); app.draw(); },
      add: function () {
        var kind = $('ownKind').value.replace(/\s+/g, ' ').trim(), names = $('ownNames').value.split('\n').map(function (s) { return s.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
        var bad = names.map(function (n) { return Tags.problem({ kind: kind, name: n }); }).filter(Boolean)[0];
        if (!names.length || bad) { Page.tell('No cards were added', bad || 'Write at least one name.'); return; }
        if (kept.own.length + names.length > MAX_OWN) { Page.tell('No cards were added', 'There can be at most ' + MAX_OWN + ' cards. Remove the old ones first.'); return; }
        names.forEach(function (n) { kept.own.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), kind: kind, name: n }); });
        keep(); app.draw(); $('ownKind').focus();
      },
      remove: function (day, b) { var key = cards[Number(b.dataset.k)].key; kept.own = kept.own.filter(function (o) { return 'own ' + o.id !== key; }); keep(); app.draw(); },
      clear: function () {
        Page.ask({ title: 'Remove all your own cards?', html: '<p>' + esc(Page.plural(kept.own.length, 'card')) + ' will be removed from this browser.</p>', ok: 'Remove', danger: true })
          .then(function (yes) { if (yes) { kept.own = []; keep(); app.draw(); } });
      }
    };
    /** @returns {boolean} true when the button belongs to this page */
    function click(b, day) {
      var x = b.dataset;
      if (x.tag) ACTIONS[x.tag](day, b);
      else if (x.tagmenu) { S.menu = x.tagmenu; app.draw(); } else if (x.tagmeal) { S.meal = x.tagmeal === 'all' ? '' : x.tagmeal; app.draw(); } else return false;
      return true;
    }
    /** Somebody is typing here: a change of a menu must not draw the page again now. */
    function busy() { var a = document.activeElement; return document.body.classList.contains('print-tags') || (!!a && !!a.closest('.name-tag, .own-tags') && /^(INPUT|TEXTAREA)$/.test(a.tagName)); }

    return { html: html, opened: load, click: click, busy: busy };
  }

  window.GESNameTagsPage = { create: create };
})();
