/*
 * Menu Costing - the page.
 *
 * Recipes, materials and links come through the portal's sync engine (bridge.js, LIVE mode). The menus,
 * Daily Costing's items and its Budget come from /api/menucost/sources and are only read. Every change
 * is a request to /api/menucost/..., which the server checks and records.
 * Rules shared with the server: /shared/menu-cost-core.js (src/domain/menu-cost.js).
 */
(function () {
  'use strict';
  var P = window.GVCPatch, Portal = window.GESPortal, Menu = window.GVCMenu, Cost = window.GVCMenuCost, Page = window.GESMenuPage, GESCostReport = window.GESCostReport, GESTableFiles = window.GESTableFiles, esc = window.GESPortal.esc;
  var ask = Page.ask, tell = Page.tell, plural = Page.plural, today = Page.today, when = Page.when;
  var REFRESH_MS = 60000, DATA_MS = 120000;
  var STATUS = { draft: 'Draft', submitted: 'Waiting for approval', returned: 'Returned' };
  var MENU_STATE = { draft: 'a draft that was not sent yet', submitted: 'waiting for approval', returned: 'returned to the Chef' };

  var D = null;               // this app's document, kept up to date by the sync engine
  var X = null;               // what is read from the Menu and Daily Costing: {items, budget, dishes, weeks}
  var C = null;               // the calculator for D and X (made again when one of them changes)
  var me = null, role = null;
  var S = {
    tab: 'cost', menu: readLocal('menucost.menu') || 'labour', start: null, draft: false,
    dishes: 'todo', dishMenu: '', recipe: null, edit: null, materials: 'used', search: {}, ticks: {},
    shares: {},               // percentages typed on the Dishes page and not saved yet: {menu: {dishId: text}}
    file: null, working: false,
    book: null,               // a recipe book being checked before it replaces recipes (Import page)
    del: { recipes: {}, materials: {}, dishes: {} }, // ticked to be deleted (Admin)
    open: {}                  // which folding cards are open
  };

  // ------------------------------------------------------------------ small helpers
  function $(id) { return document.getElementById(id); }
  function readLocal(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function writeLocal(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } }
  function isAdmin() { return role === 'admin'; }
  function list(o) { return Object.keys(o || {}).map(function (id) { return { id: id, v: o[id] }; }); }
  function byName(a, b) { return a.name.toUpperCase() < b.name.toUpperCase() ? -1 : 1; }
  function money(n, digits) { return Number(n).toLocaleString('en-US', { minimumFractionDigits: digits === undefined ? 2 : digits, maximumFractionDigits: digits === undefined ? 2 : digits }); }
  /** A price per kg or per portion can be very small: show enough digits to mean something. */
  function price(n) { return money(n, n && n < 0.1 ? 4 : 2); }
  function qty(n) { return Number(n).toLocaleString('en-US', { maximumFractionDigits: 4 }); }
  function signed(n) { return (n < 0 ? '−' : '+') + money(Math.abs(n)); }
  function materials() { return (D && D.materials) || {}; }
  function recipes() { return (D && D.recipes) || {}; }
  function guide() { return Cost.guideOf(D); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function dishName(id) { return Menu.dishName(X.dishes, id); }
  function weekAt(menu, start) { return X.weeks[Menu.weekKey(menu, start)] || null; }
  function button(attr, label, cls, extra) { return '<button type="button" class="btn ' + (cls || '') + '" ' + attr + (extra || '') + '>' + label + '</button>'; }
  function searchBox(name, label) { return '<input type="search" class="search" data-search="' + name + '" placeholder="' + label + '" aria-label="' + label + '" value="' + esc(S.search[name] || '') + '">'; }
  function found(name, textOf) { var q = (S.search[name] || '').trim().toUpperCase(); return !q || textOf.toUpperCase().indexOf(q) >= 0; }
  function page(html) { $('page').innerHTML = html; }

  // ------------------------------------------------------------------ data and the server
  var engine = window.GESBridge.create('menucost', {
    getLive: function () { return D || {}; },
    applyLive: function (ops) { if (!D) D = {}; P.apply(D, ops); },
    rerender: function () { draw(); },
    isBusy: function () { return !!S.edit || Page.dialog.open || S.working || typing(); }
  });
  function typing() { var a = document.activeElement; return !!(a && $('page').contains(a) && a.matches('input:not([type=search]):not([type=checkbox]),select,textarea')); }
  var server = Page.steps('/api/menucost/', engine, { state: S, draw: function () { draw(); } });
  var step = server.step;

  var askedAt = 0;
  /** Reads the menus and prices again (nothing is sent when they did not change). */
  function readSources() {
    askedAt = Date.now();
    return Portal.api('GET', '/api/menucost/sources' + (X ? '?have=' + encodeURIComponent(X.stamp) : '')).then(function (r) {
      if (!r.same) { X = r; return true; }
      return false;
    });
  }
  function refresh() {
    if (!X || document.hidden || Date.now() - askedAt < REFRESH_MS) return;
    readSources().then(function (changed) { if (changed && !S.edit && !Page.dialog.open && !typing()) draw(); }, function () { /* the next time */ });
  }

  Promise.all([engine.ready, readSources()]).then(function (all) {
    var r = all[0];
    me = r.me; role = r.role; D = r.doc || null;
    if (!Menu.menuOf(S.menu)) S.menu = 'labour';
    S.start = Menu.weekStart(today());
    if (!list(recipes()).length) S.tab = isAdmin() ? 'import' : 'recipes';
    $('who').textContent = 'Global Village · ' + (me.name || me.username) + ' · ' + Portal.roleLabel('menucost', role);
    $('app').hidden = false;
    draw();
    setInterval(refresh, DATA_MS);
    window.addEventListener('focus', refresh);
    window.addEventListener('beforeunload', function (e) { if ((S.edit && S.edit.dirty) || Menu.MENUS.some(function (m) { return typedShares(m.id).length; })) { e.preventDefault(); e.returnValue = ''; } });
  }, function (e) { if (e && e.status) tell('Menu Costing could not be opened', e.message); });

  // ------------------------------------------------------------------ drawing
  /** Numbers on the tabs: what still has to be done. */
  function todo() {
    var waiting = list(recipes()).filter(function (r) { return r.v.draft && r.v.draft.status === 'submitted'; }).length;
    return { dishes: dishRows().filter(function (d) { return !d.known; }).length, recipes: waiting, materials: usedMaterials().filter(function (m) { return m.price.from !== 'daily'; }).length };
  }
  function drawTabs() {
    var n = list(recipes()).length ? todo() : { dishes: 0, recipes: 0, materials: 0 };
    var tab = function (id, label, count, quiet) { return '<button type="button" data-tab="' + id + '"' + (S.tab === id ? ' class="on" aria-current="page"' : '') + '>' + label + (count ? '<span class="n' + (quiet ? ' quiet' : '') + '">' + count + '</span>' : '') + '</button>'; };
    $('tabs').innerHTML = tab('cost', 'Menu cost') + tab('dishes', 'Dishes', n.dishes, true) + tab('recipes', 'Recipes', n.recipes) + tab('materials', 'Materials & prices', n.materials, true) + tab('check', 'Recipe check') + (isAdmin() ? tab('import', 'Import') : '');
  }
  function draw() {
    if (S.edit) return; // a recipe being changed keeps its place; it is drawn when editing ends
    C = Cost.calculator(D || {}, X);
    drawTabs();
    var sheet = document.querySelector('.sheet'), at = sheet ? [sheet.scrollTop, sheet.scrollLeft] : null;
    ({ cost: drawCost, dishes: drawDishes, recipes: drawRecipes, materials: drawMaterials, check: drawCheck, import: drawImport })[S.tab]();
    sheet = document.querySelector('.sheet');
    if (sheet && at) { sheet.scrollTop = at[0]; sheet.scrollLeft = at[1]; }
  }
  function show(tab, change) { return leaveEdit().then(function (ok) { if (!ok) return; S.tab = tab; S.recipe = null; Object.assign(S, change || {}); draw(); window.scrollTo(0, 0); }); }
  $('tabs').onclick = function (e) { var b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); };

  // ------------------------------------------------------------------ what a week costs
  function toolbar() {
    var month = Menu.monthOf(S.start);
    return '<div class="bar"><div class="pills" role="group" aria-label="Menu">' + Menu.MENUS.map(function (m) {
      return '<button type="button" data-menu="' + m.id + '" aria-pressed="' + (m.id === S.menu) + '"' + (m.id === S.menu ? ' class="on"' : '') + '>' + esc(m.name) + '</button>';
    }).join('') + '</div>' +
      '<div class="month">' + button('data-month="-1" aria-label="The month before"', '‹') + '<span>' + Menu.monthName(month) + '</span>' + button('data-month="1" aria-label="The next month"', '›') + '</div>' +
      '<div class="pills" role="group" aria-label="Week">' + Menu.weeksOfMonth(month).map(function (s, i) {
        var w = weekAt(S.menu, s), on = s === S.start, st = !w ? '' : w.draft ? w.draft.status : 'approved';
        return '<button type="button" data-week="' + s + '" aria-pressed="' + on + '"' + (on ? ' class="on"' : '') + '><span class="dot ' + st + '"></span>Week ' + (i + 1) + (s === Menu.weekStart(today()) ? ' (now)' : '') +
          '<small>' + esc(Menu.dateText(s) + ' – ' + Menu.dateText(Menu.addDays(s, 6))) + '</small></button>';
      }).join('') + '</div></div>';
  }
  function drawCost() {
    var w = weekAt(S.menu, S.start), menu = Menu.menuOf(S.menu);
    if (!w) { page(toolbar() + '<div class="empty-page"><b>No menu for this week</b>' + esc(menu.name + ', ' + Menu.weekText(S.start)) + '. The weeks come from the Menu system.</div>'); return; }
    if (!list(recipes()).length) { page(toolbar() + '<div class="empty-page"><b>There are no recipes yet</b>An Admin can bring them in from the old program on the Import page.</div>'); return; }
    var useDraft = !!w.draft && (S.draft || !w.rows), rows = useDraft ? w.draft.rows : w.rows;
    var sum = Cost.weekSummary(D, X.budget, C, S.menu, rows, S.start), week = sum.week, people = sum.people, target = sum.target, limit = sum.limit, over = sum.over, state = '';
    if (w.draft) {
      state = '<div class="state ' + w.draft.status + '"><b>' + (useDraft ? 'This is the menu with the changes' : 'This is the approved menu') + '</b><span>' + (w.rows ? 'This week has changes: ' : 'New week: ') + MENU_STATE[w.draft.status] + '.</span>' +
        (w.rows ? '<div class="push">' + button('data-do="draft"', useDraft ? 'Show the approved menu' : 'Show it with the changes') + '</div>' : '') + '</div>';
    }
    var box = function (label, value, note, cls) { return '<div class="box ' + (cls || '') + '"><span>' + label + '</span><b>' + value + '</b><small>' + (note || '&nbsp;') + '</small></div>'; };
    var h = toolbar() + state + '<div class="boxes">' +
      box('Cost per person a day', (week.gaps ? 'at least ' : '') + money(week.average), 'AED, average of the week', over ? 'bad' : week.gaps || !limit ? '' : 'good') +
      box('Budget per person a day', limit ? money(limit) : '—', limit ? 'AED, from the Budget of Daily Costing' : 'No rate in the Budget of Daily Costing') +
      box('Difference', limit ? signed(limit - week.average) : '—', !limit ? '' : over ? 'over the budget' : week.gaps ? 'left, before the missing costs' : 'left', over ? 'bad' : '') +
      box('The whole week', sum.counted ? money(sum.total, 0) : '—', sum.counted ? 'AED for ' + peopleText(people, week) + (sum.allowed ? ' · budget ' + money(sum.allowed, 0) : '') : S.menu === 'c2' ? 'Enter how many people eat C2' : 'No people in the Budget of Daily Costing') +
      '</div>';
    if (S.menu === 'c2' || S.menu === 'senior') {
      var c2 = Cost.c2People(D, S.start);
      h += '<p class="hint">' + (c2 === null ? 'The number of C2 people was not entered yet, so every Senior of the Budget is counted on the Senior menu.' : 'C2: ' + plural(c2, 'person', 'people') + '. The other Seniors of the Budget are counted on the Senior menu.') + (isAdmin() ? ' ' + button('data-do="people"', 'Change', 'sm') : '') + '</p>';
    }
    if (week.gaps) h += '<div class="state submitted"><b>' + week.gaps + ' of ' + week.dishes + ' lines have no full cost yet</b><span>They are marked below. The real cost is higher than shown.</span><div class="push">' + button('data-go="dishes"', 'Complete them') + '</div></div>';
    if (week.own.length) h += '<p class="hint">' + plural(week.own.length, 'material uses', 'materials use') + ' a price that was typed, not the price of Daily Costing: ' + esc(week.own.slice(0, 6).join(', ')) + (week.own.length > 6 ? '…' : '') + '. ' + button('data-go="materials"', 'See them', 'sm') + '</p>';
    var part = partDishes(rows);
    h += '<p class="hint">' + (part.length ? plural(part.length, 'dish is', 'dishes are') + ' counted for a part of the people only (the % in the table). The others are counted for everyone.' : 'Every dish is counted as if everyone takes it. Where people choose between dishes, enter how many take each one.') + (isAdmin() ? ' ' + button('data-do="shares"', 'Percentages', 'sm') : '') + '</p>';
    page(h + costTable(menu, week, rows, people, target));
  }
  /** The dishes of a week that only a part of the people take. */
  function partDishes(rows) {
    var ids = {};
    rows.forEach(function (r) { r.d.forEach(function (c) { if (c && c !== Menu.JOIN && C.share(S.menu, c) < 1) ids[Menu.resolveDish(X.dishes, c)] = 1; }); });
    return Object.keys(ids);
  }
  function percent(menu, id) { return Math.round(C.share(menu, id) * 100); }
  function peopleText(people, week) {
    var ns = people.filter(function (p, i) { return week.days[i].dishes; }).map(function (p) { return p.n || 0; }), min = Math.min.apply(null, ns), max = Math.max.apply(null, ns);
    return min === max ? plural(min, 'person', 'people') : min + ' to ' + max + ' people';
  }
  function costTable(menu, week, rows, people, target) {
    var lab = menu.labels, now = Menu.dayIndex(S.start, today()), td = function (i, cls, text) { return '<td class="' + cls + (i === now ? ' today' : '') + '">' + text + '</td>'; };
    var foot = function (label, cell) { return '<tr class="sum"><th scope="row" class="side">' + label + '</th>' + week.days.map(function (d, i) { return td(i, '', d.dishes ? cell(d, i) : '—'); }).join('') + '</tr>'; };
    var h = '<div class="sheet"><table class="week cost"><colgroup><col class="side"><col span="7"></colgroup><thead><tr><th></th>' + Menu.DAYS.map(function (d, i) {
      return '<th scope="col"' + (i === now ? ' class="today"' : '') + '>' + d.toUpperCase() + '<small>' + Menu.dateText(Menu.addDays(S.start, i), true) + '</small></th>';
    }).join('') + '</tr></thead><tbody>';
    Menu.meals(rows).forEach(function (meal) {
      var labels = Menu.labelSpans(meal.rows), spans = Menu.DAYS.map(function (_, d) { return Menu.daySpans(meal.rows, d); });
      h += '<tr class="meal"><th class="side"><span>' + meal.name.toUpperCase() + '</span></th>' + week.days.map(function (d) { return '<th>' + (d.dishes ? money(d.meals[meal.id] || 0) : '') + '</th>'; }).join('') + '</tr>';
      meal.rows.forEach(function (r, i) {
        h += '<tr>' + (lab ? (labels[i] ? '<th scope="row" class="side"' + (labels[i] > 1 ? ' rowspan="' + labels[i] + '"' : '') + '>' + esc(r.label) + '</th>' : '') : i ? '' : '<th class="side" rowspan="' + meal.rows.length + '"></th>') + r.d.map(function (c, d) {
          if (!spans[d][i]) return '';
          if (!c) return td(d, '', '');
          var x = C.dish(c, week.days[d].date), part = percent(menu.id, c), sum = money(x.cost * part / 100);
          return '<td class="dish' + (x.known ? '' : ' gap') + (d === now ? ' today' : '') + '"' + (spans[d][i] > 1 ? ' rowspan="' + spans[d][i] + '"' : '') + '><button type="button" data-dish="' + esc(x.id) + '" data-day="' + week.days[d].date + '">' + esc(dishName(c)) +
            '<small>' + (x.known ? sum : x.how === 'none' ? 'no recipe' : x.empty ? 'empty recipe' : sum + ' + no price') + (part < 100 ? ' <em>' + part + '%</em>' : '') + '</small></button></td>';
        }).join('') + '</tr>';
      });
    });
    return h + '</tbody><tfoot>' + foot('Per person', function (d) { return '<b>' + money(d.cost) + '</b>' + (d.unknown.length ? '<small>' + d.unknown.length + ' missing</small>' : ''); }) +
      foot('Budget', function (d, i) { return target[i] ? money(target[i]) : '—'; }) +
      foot('Difference', function (d, i) { var n = target[i] - d.cost; return target[i] ? '<span class="' + (n < 0 ? 'over' : 'under') + '">' + signed(n) + '</span>' : '—'; }) +
      foot('People', function (d, i) { return people[i].n === null ? '—' : people[i].n + (people[i].from ? '<small>as on ' + Menu.dateText(people[i].from) + '</small>' : ''); }) +
      foot('The day, AED', function (d, i) { return people[i].n === null ? '—' : money(d.cost * people[i].n, 0); }) + '</tfoot></table></div>';
  }
  function linesTable(cost, total) {
    return '<table class="list lines"><thead><tr><th>Material</th><th class="r">Quantity</th><th class="r">Price</th><th class="r">Cost, AED</th><th class="r">Share</th></tr></thead><tbody>' + cost.lines.map(function (l) {
      return '<tr' + (l.from === 'none' ? ' class="gap"' : '') + '><td>' + esc(l.name) + (l.from === 'own' ? ' <span class="tag">typed price</span>' : '') + '</td><td class="r">' + qty(l.q) + ' ' + esc(l.u) + '</td><td class="r">' + (l.from === 'none' ? '<b class="over">no price</b>' : price(l.price) + ' / ' + esc(l.u)) + '</td><td class="r">' + (l.from === 'none' ? '—' : money(l.cost)) + '</td><td class="r">' + (total ? Math.round(l.cost / total * 100) + '%' : '—') + '</td></tr>';
    }).join('') + '</tbody></table>';
  }
  function showDish(id, day) {
    var x = C.dish(id, day), name = dishName(id);
    var part = percent(S.menu, id), menu = Menu.menuOf(S.menu).name;
    var h = (isAdmin() ? '<p class="share"><label>How many of 100 people on the ' + esc(menu) + ' menu take it? <input type="text" inputmode="numeric" id="dShare" value="' + part + '"> %</label></p>' : '') +
      (part < 100 && x.recipes.length ? '<p>Counted in the ' + esc(menu) + ' menu: ' + part + '% of ' + money(x.cost) + ' = <b>' + money(x.cost * part / 100) + ' AED per person</b></p>' : '') + x.recipes.map(function (r) {
      var v = recipes()[r], c = C.recipe(v, day);
      return '<h3>' + esc(v.name) + ': ' + money(c.cost) + ' AED per person <small>recipe for ' + plural(v.yield, 'person', 'people') + '</small></h3>' + (v.lines.length ? linesTable(c, c.cost * v.yield) : '<p class="warn">This recipe has no materials yet.</p>');
    }).join('') + (x.recipes.length ? '' : x.how === 'link' ? '<p>An Admin decided that this dish has no cost of its own.</p>' : '<p class="warn">This dish has no recipe yet, so its cost is not in the total.</p>');
    ask({
      title: name + ', ' + Menu.dateText(day, true), html: h, wide: true, cancel: 'Close',
      ok: (isAdmin() ? ['Save %'] : []).concat(x.recipes.length ? ['Open the recipe'] : ['Make a recipe'], isAdmin() ? ['Choose its recipe…'] : []),
      value: function (i) {
        var act = (isAdmin() ? ['share', 'recipe', 'choose'] : ['recipe'])[i], p = act === 'share' ? shareOf($('dShare').value) : 0;
        return p === null ? '!' + SHARE_RULE : { act: act, p: p };
      }
    }).then(function (a) {
      if (!a) return;
      if (a.act === 'share') step('share', { menu: S.menu, shares: [{ dish: id, p: a.p }] }, 'Saved');
      else if (a.act === 'choose') chooseRecipe(id);
      else if (x.recipes.length) show('recipes', { recipe: x.recipes[0] });
      else show('recipes').then(function () { startEdit(null, name); });
    });
  }
  var SHARE_RULE = 'Enter a whole number from 1 to 100.';
  function shareOf(text) { var t = String(text).replace('%', '').trim(), n = Number(t); return /^\d{1,3}$/.test(t) && n >= 1 && n <= 100 ? n : null; }
  /** Percentages typed for a menu that are different from the saved ones: [{dish, text}] */
  function typedShares(menu) {
    var typed = S.shares[menu] || {};
    return Object.keys(typed).filter(function (id) { return shareOf(typed[id]) !== percent(menu, id); }).map(function (id) { return { dish: id, text: typed[id] }; });
  }
  function saveShares() {
    var menu = S.dishMenu, typed = typedShares(menu), bad = typed.filter(function (x) { return shareOf(x.text) === null; })[0];
    if (bad) { tell('Not saved yet', dishName(bad.dish) + ': ' + SHARE_RULE); return; }
    step('share', { menu: menu, shares: typed.map(function (x) { return { dish: x.dish, p: shareOf(x.text) }; }) }, function (r) { return plural(r.count, 'percentage') + ' saved'; }).then(function (r) { if (r) { delete S.shares[menu]; draw(); } });
  }
  function askPeople() {
    var c2 = Cost.c2People(D, S.start);
    ask({
      title: 'How many people eat the C2 menu?', ok: 'Save',
      html: '<p>They are part of the Seniors in the Budget of Daily Costing. The rest of the Seniors are counted on the Senior menu. The number stays until you enter another one.</p>' +
        '<p><label>People<input type="text" inputmode="numeric" id="pN" value="' + (c2 === null ? '' : c2) + '"></label></p><p><label>From<input type="date" id="pFrom" value="' + S.start + '"></label></p>',
      value: function () { var n = $('pN').value.trim(); return /^\d{1,5}$/.test(n) ? ($('pFrom').value ? { n: Number(n), from: $('pFrom').value } : '!Choose the date.') : '!Enter a whole number.'; }, onOpen: function () { $('pN').select(); }
    }).then(function (v) { if (v) step('people', v, 'Saved'); });
  }

  // ------------------------------------------------------------------ dishes and their recipes
  function dishRows() { return Cost.dishList(C, X, today()); }
  function recipeNames(ids) { return ids.map(function (r) { return recipes()[r].name; }).join(' + '); }
  function drawDishes() {
    var rows = dishRows().filter(function (d) { return !S.dishMenu || d.on[S.dishMenu]; }), open = rows.filter(function (d) { return !d.known; }), h = '', edits = !!S.dishMenu && isAdmin();
    var near = open.filter(function (d) { return d.how === 'none'; }).map(function (d) { return { d: d, r: Cost.similarRecipes(recipes(), d.name)[0] }; }).filter(function (x) { return x.r; });
    if (near.length && isAdmin()) {
      h += '<div class="card"><div class="bar"><h2>Probably the same dish (' + near.length + ')</h2><div class="push">' + button('data-do="link-dishes"', 'Use the ticked recipes', 'main') + '</div></div><p>The name in the menu and the name of the recipe are nearly the same. Tick the right ones.</p><table class="list"><thead><tr><th></th><th>Dish in the menu</th><th>Recipe</th><th class="r">Per person</th></tr></thead><tbody>' +
        near.map(function (x) { return '<tr><td><input type="checkbox" data-near="' + esc(x.d.id) + '" data-recipe="' + esc(x.r) + '" aria-label="' + esc(x.d.name) + '"></td><td><b>' + esc(x.d.name) + '</b></td><td>' + esc(recipes()[x.r].name) + '</td><td class="r">' + money(C.recipe(recipes()[x.r], today()).cost) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    }
    h += '<div class="card"><div class="bar"><div class="pills" role="group" aria-label="Show"><button type="button" data-dishes="todo"' + (S.dishes === 'todo' ? ' class="on"' : '') + '>Not complete (' + open.length + ')</button><button type="button" data-dishes="all"' + (S.dishes === 'all' ? ' class="on"' : '') + '>All dishes (' + rows.length + ')</button></div><div class="pills" role="group" aria-label="Menu">' + [{ id: '', name: 'All menus' }].concat(Menu.MENUS).map(function (m) { return '<button type="button" data-dish-menu="' + m.id + '"' + (S.dishMenu === m.id ? ' class="on"' : '') + '>' + esc(m.name) + '</button>'; }).join('') + '</div><div class="push">' + searchBox('dish', 'Search a dish') + delButton('dishes') + (edits ? button('data-do="save-shares"', 'Save percentages', 'main') : '') + '</div></div>' +
      '<p>Dishes of this week and the coming weeks. A dish takes the recipe with the same name; an Admin can choose another one.' + (S.dishMenu ? ' <b>Taken by</b>: how many of 100 people on the ' + esc(Menu.menuOf(S.dishMenu).name) + ' menu take it. For example, 4 kinds of rice where everyone takes one: 25 each.' : ' Choose a menu to see and change how many people take each dish.') + (isAdmin() ? ' A tick deletes the choices made for the dish (its recipes and percentages): it then takes the recipe with its name again.' : '') + '</p><table class="list"><thead><tr>' + delHead() + '<th>Dish</th><th>Menus</th><th>Times</th><th>Recipe</th><th class="r">Per person</th>' + (S.dishMenu ? '<th class="r">Taken by</th>' : '') + '<th></th></tr></thead><tbody id="rows"></tbody></table></div>';
    page(h);
    fill = function () {
      var shown = (S.dishes === 'all' ? rows : open).filter(function (d) { return found('dish', d.name + ' ' + recipeNames(d.recipes)); });
      $('rows').innerHTML = shown.map(function (d) {
        var how = d.how === 'none' ? '<span class="tag submitted">No recipe</span>' : !d.recipes.length ? '<span class="tag">No cost of its own</span>' : esc(recipeNames(d.recipes)) + (d.how === 'link' ? ' <span class="tag draft">chosen</span>' : '') +
          (d.empty ? ' <span class="tag submitted">Empty recipe</span>' : '') + (d.missing.length ? '<br><small class="over">No price: ' + esc(d.missing.join(', ')) + '</small>' : '');
        return '<tr>' + delCell('dishes', d.id, d.name, dishChoice(d.id)) + '<td><b>' + esc(d.name) + '</b></td><td>' + Menu.MENUS.filter(function (m) { return d.on[m.id]; }).map(function (m) { return m.name; }).join(', ') + '</td><td>' + d.n + '</td><td>' + how + '</td><td class="r">' + (d.how === 'none' ? '—' : money(d.cost)) + '</td>' + shareCell(d) + '<td class="r">' +
          (d.recipes.length ? button('data-open="' + d.recipes[0] + '"', 'Recipe', 'sm') : d.how === 'none' ? button('data-make="' + esc(d.name) + '"', 'Make a recipe', 'sm') : '') + (isAdmin() ? ' ' + button('data-choose="' + esc(d.id) + '"', 'Choose…', 'sm') : '') + '</td></tr>';
      }).join('') || '<tr><td colspan="8">' + (S.search.dish ? 'No dish with this name.' : 'Every dish has a full cost.') + '</td></tr>';
      if (edits) showUnsaved();
    };
    fill();
  }
  function shareCell(d) {
    if (!S.dishMenu) return '';
    var now = percent(S.dishMenu, d.id), typed = (S.shares[S.dishMenu] || {})[d.id];
    return '<td class="buys r">' + (isAdmin() ? '<input type="text" inputmode="numeric" data-share="' + esc(d.id) + '" aria-label="' + esc(d.name) + ', taken by %" value="' + esc(typed === undefined ? now : typed) + '"> %' : now + '%') + '</td>';
  }
  function showUnsaved() {
    var n = typedShares(S.dishMenu).length, b = document.querySelector('[data-do="save-shares"]');
    b.disabled = !n;
    b.textContent = n ? 'Save ' + plural(n, 'percentage') : 'Save percentages';
    document.querySelectorAll('[data-share]').forEach(function (i) { i.classList.toggle('bad', shareOf(i.value) === null); i.classList.toggle('new', shareOf(i.value) !== percent(S.dishMenu, i.dataset.share)); });
  }
  var fill = function () { };
  function approvedRecipes() { return list(recipes()).filter(function (r) { return r.v.lines && !r.v.off; }).map(function (r) { return { id: r.id, name: r.v.name }; }).sort(byName); }
  function chooseRecipe(id) {
    var all = approvedRecipes(), index = {}, now = C.find(id), boxes = [0, 1, 2, 3].slice(0, Cost.MAX_PARTS);
    all.forEach(function (r) { index[r.name] = r.id; });
    $('names').innerHTML = all.map(function (r) { return '<option value="' + esc(r.name) + '"></option>'; }).join('');
    ask({
      title: 'Recipe of ' + dishName(id), ok: ['Save', 'It has no cost of its own'].concat(D.dishes && D.dishes[id] ? ['Find it by name again'] : []),
      html: '<p>Choose the recipe from the list. When one line of the menu is more than one dish, for example “DAL &amp; RASAM”, choose each of them: their costs are added.</p>' + boxes.map(function (i) {
        return '<p><input type="text" list="names" autocomplete="off" data-part aria-label="Recipe ' + (i + 1) + '" placeholder="' + (i ? 'and (only if there is another one)' : 'Recipe') + '" value="' + esc(now.recipes[i] ? recipes()[now.recipes[i]].name : '') + '"></p>';
      }).join(''),
      value: function (i) {
        if (i === 2) return { r: null };
        if (i === 1) return { r: [] };
        var typed = Array.from(document.querySelectorAll('[data-part]')).map(function (x) { return Menu.cleanName(x.value); }).filter(Boolean), bad = typed.filter(function (n) { return !index[n]; })[0];
        return bad ? '!"' + bad + '" is not an approved recipe. Choose it from the list.' : typed.length ? { r: typed.map(function (n) { return index[n]; }) } : '!Choose a recipe.';
      }
    }).then(function (v) { if (v) step('dish', { links: [{ dish: id, recipes: v.r }] }, 'Saved'); });
  }

  // ------------------------------------------------------------------ recipes
  function dishesOf(id) { return dishRows().filter(function (d) { return d.recipes.indexOf(id) >= 0; }); }
  function drawRecipes() {
    if (S.recipe && recipes()[S.recipe]) { drawRecipe(S.recipe); return; }
    var all = list(recipes()), used = {}, day = today();
    dishRows().forEach(function (d) { d.recipes.forEach(function (r) { used[r] = (used[r] || 0) + 1; }); });
    var open = all.filter(function (r) { return r.v.draft; }).sort(function (a, b) { return a.v.draft.at < b.v.draft.at ? -1 : 1; }), h = '';
    if (open.length) {
      var fromCheck = open.filter(function (r) { return r.v.draft.status === 'submitted' && r.v.draft.check; }).length;
      h += '<div class="card"><div class="bar"><h2>Changes (' + open.length + ')</h2><div class="push">' + (isAdmin() && fromCheck ? button('data-do="approve-checked"', '✓ Approve the ' + plural(fromCheck, 'recipe') + ' from the Recipe Check', 'main') : '') + '</div></div><p>A change is used in the costs only after an Admin approves it.</p><table class="list"><thead><tr><th>Recipe</th><th>State</th><th>By</th><th class="r">Now</th><th class="r">After</th><th></th></tr></thead><tbody>' + open.map(function (r) {
        var d = r.v.draft;
        return '<tr><td><b>' + esc(d.name) + '</b>' + (r.v.lines ? '' : ' <span class="tag">New</span>') + (d.check ? ' <span class="tag draft">Recipe Check</span>' : '') + '</td><td><span class="tag ' + d.status + '">' + STATUS[d.status] + '</span>' + (d.note ? '<br><small class="over">“' + esc(d.note) + '”</small>' : '') + '</td><td>' + esc(d.by) + '<br><small>' + esc(when(d.at)) + '</small></td><td class="r">' + (r.v.lines ? money(C.recipe(r.v, day).cost) : '—') + '</td><td class="r">' + money(C.recipe(d, day).cost) + '</td><td class="r">' + button('data-open="' + r.id + '"', d.status === 'submitted' && isAdmin() ? 'Review' : 'Open', d.status === 'submitted' && isAdmin() ? 'sm main' : 'sm') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    }
    var G = guide(), rows = all.filter(function (r) { return r.v.lines; }).map(function (r) { return { id: r.id, name: r.v.name, v: r.v, c: C.recipe(r.v, day), p: r.v.off ? null : Cost.portionCheck(r.v, materials(), G) }; }).sort(byName);
    page(h + guideCard() + '<div class="card"><div class="bar"><h2>Recipes (' + rows.filter(function (r) { return !r.v.off; }).length + ')</h2><div class="push">' + searchBox('recipe', 'Search a recipe or a material') + delButton('recipes') + button('data-do="new-recipe"', '＋ New recipe', 'main') + '</div></div>' +
      '<table class="list"><thead><tr>' + delHead() + '<th>Recipe</th><th>For</th><th>Materials</th><th>On the menus</th><th class="r">Per person</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>');
    fill = function () {
      $('rows').innerHTML = rows.filter(function (r) { return found('recipe', r.name + ' ' + r.c.lines.map(function (l) { return l.name; }).join(' ')); }).map(function (r) {
        return '<tr>' + delCell('recipes', r.id, r.name) + '<td><b>' + esc(r.name) + '</b>' + (r.v.off ? ' <span class="tag returned">Not used any more</span>' : '') + (r.p && !r.p.ok ? ' <span class="tag submitted">Outside the portion guide</span>' : '') + '</td><td>' + plural(r.v.yield, 'person', 'people') + '</td><td>' + (r.c.lines.length || '<span class="tag submitted">Empty</span>') + (r.c.missing.length ? ' <small class="over">no price: ' + esc(r.c.missing.join(', ')) + '</small>' : '') + '</td><td>' + (used[r.id] ? plural(used[r.id], 'dish', 'dishes') : '—') + '</td><td class="r">' + money(r.c.cost) + '</td><td class="r">' + button('data-open="' + r.id + '"', 'Open', 'sm') + '</td></tr>';
      }).join('') || '<tr><td colspan="7">No recipe found.</td></tr>';
    };
    fill();
  }
  function changesTable(changes) {
    var side = function (cls, v) { return v === '' || v === null ? '<span class="none">—</span>' : '<span class="' + cls + '">' + esc(v) + '</span>'; };
    return '<div class="changes"><table>' + changes.map(function (c) { return '<tr><td>' + (c.what === 'name' ? 'Name' : c.what === 'yield' ? 'For how many people' : esc(c.m)) + '</td><td>' + side('from', c.from) + ' → ' + side('to', c.to) + '</td></tr>'; }).join('') + '</table></div>';
  }
  function drawRecipe(id) {
    var r = recipes()[id], d = r.draft, day = today(), v = d || r, c = C.recipe(v, day), old = r.lines ? C.recipe(r, day) : null, dishes = r.lines ? dishesOf(id) : [], acts = '';
    var b = function (act, label, cls) { return button('data-act="' + act + '"', label, cls); };
    if (r.log && r.log.length) acts += b('history', 'History');
    if (d && d.status === 'submitted') acts += b('recall', 'Take it back') + (isAdmin() ? b('return', '↩ Return', 'bad') + b('approve', '✓ Approve', 'ok') : '');
    else if (d) acts += b('discard', 'Delete draft', 'bad') + b('edit', '✎ Edit') + (isAdmin() ? b('approve', '✓ Approve now', 'ok') : b('send', 'Send for approval', 'main'));
    else if (r.off) acts += isAdmin() ? b('on', 'Use it again') : '';
    else acts += (isAdmin() ? b('off', 'Stop using it', 'bad') : '') + b('edit', '✎ Edit', 'main');
    var text = !d ? (r.off ? '<b>Not used any more</b>' : '<b>✓ Approved recipe</b><span>by ' + esc(r.approved.by) + ', ' + esc(when(r.approved.at)) + '</span>') :
      d.status === 'submitted' ? '<b>⏳ Waiting for approval</b><span>sent by ' + esc(d.by) + ', ' + esc(when(d.at)) + '</span>' : d.status === 'returned' ? '<b>↩ Returned:</b><span>' + esc(d.note || '') + '</span>' : '<b>✎ Draft</b><span>by ' + esc(d.by) + ', ' + esc(when(d.at)) + '. Not in the costs yet.</span>';
    page('<div class="bar">' + button('data-do="back"', '‹ All recipes') + '<h1>' + esc(v.name) + '</h1></div><div class="state ' + (d ? d.status : r.off ? 'none' : '') + '">' + text + '<div class="push">' + acts + '</div></div>' +
      '<div class="boxes"><div class="box"><span>Cost per person</span><b>' + money(c.cost) + '</b><small>AED, prices of today' + (d && old ? ' · now ' + money(old.cost) + ' (' + signed(c.cost - old.cost) + ')' : '') + '</small></div><div class="box"><span>This recipe is for</span><b>' + qty(v.yield) + '</b><small>people</small></div><div class="box"><span>The whole recipe</span><b>' + money(c.cost * v.yield, 0) + '</b><small>AED</small></div></div>' +
      (d && r.lines ? '<div class="card"><h2>Changes compared with the approved recipe</h2>' + changesTable(Cost.diffRecipe(r, d, materials())) + '</div>' : '') +
      (c.missing.length ? '<div class="state submitted"><b>No price yet:</b><span>' + esc(c.missing.join(', ')) + '. The real cost is higher.</span><div class="push">' + button('data-go="materials"', 'Materials & prices') + '</div></div>' : '') +
      '<div class="card">' + (v.lines.length ? linesTable(c, c.cost * v.yield) : '<p class="warn">This recipe has no materials yet. Press Edit to write it.</p>') + '</div>' + infoCard(id) +
      (r.lines ? '<p class="hint">' + (dishes.length ? 'Used by: ' + esc(dishes.map(function (x) { return x.name; }).join(', ')) : 'No dish of the coming menus uses this recipe.') + '</p>' : ''));
  }
  // ------------------------------------------------------------------ how a recipe is made, and the portion guide
  /** Approved recipes whose main material is outside the portion guide. */
  function outsideGuide() {
    var G = guide();
    return list(recipes()).filter(function (r) { return r.v.lines && !r.v.off; }).map(function (r) { return { id: r.id, name: r.v.name, p: Cost.portionCheck(r.v, materials(), G) }; }).filter(function (x) { return x.p && !x.p.ok; }).sort(byName);
  }
  function portionText(p, m) { return qty(p.per) + ' ' + esc(p.unit) + ' of ' + esc(m ? m.name : '?') + ' a person; the guide says ' + esc(Cost.guideText(p.row)); }
  function guideCard() {
    var G = guide(), out = outsideGuide();
    return '<details class="card guide" data-keep="guide"' + (S.open.guide ? ' open' : '') + '><summary><b>Portion guide, per person</b>' + (out.length ? ' <span class="tag submitted">' + plural(out.length, 'recipe') + ' outside it</span>' : '') + '</summary>' +
      '<table class="list"><thead><tr><th>Item</th><th>Portion</th></tr></thead><tbody>' + G.rows.map(function (r) { return '<tr><td>' + esc(r.name) + '</td><td>' + esc(Cost.guideText(r)) + '</td></tr>'; }).join('') + '</tbody></table>' +
      (G.notes.length ? '<ul class="notes">' + G.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>' : '') +
      (out.length ? '<p class="warn"><b>Outside the guide:</b> ' + out.map(function (x) { return esc(x.name) + ' (' + qty(x.p.per) + ' ' + esc(x.p.unit) + ')'; }).join(', ') + '</p>' : '') +
      '<p class="hint">A recipe is compared with the guide when its details name a line of the guide and its main material. More than 5 % below or above is outside.' + (G === Cost.DEFAULT_GUIDE ? ' This is the guide of the Labour recipe book.' : ' Changed by ' + esc(G.by) + ', ' + esc(when(G.at)) + '.') + '</p>' +
      (isAdmin() ? '<div class="bar">' + button('data-do="guide-edit"', '✎ Change the guide', 'sm') + '</div>' : '') + '</details>';
  }
  function infoCard(id) {
    var r = recipes()[id], info = r.info, h = '<div class="card info"><div class="bar"><h2>How it is made</h2><div class="push">' + button('data-act="info"', '✎ Method, allergens, portion', 'sm') + '</div></div>';
    if (!info) return h + '<p class="hint">No method, allergens or portion yet. They do not change the cost and need no approval.</p></div>';
    var p = r.lines ? Cost.portionCheck(r, materials(), guide()) : null;
    return h + '<div class="facts"><div><span>Portion per person</span><b>' + (info.portion ? esc(info.portion) : '—') + '</b>' +
      (p ? '<small class="' + (p.ok ? 'good' : 'over') + '">' + (p.ok ? '✓ ' : 'Outside the portion guide: ') + portionText(p, materials()[info.check.m]) + '</small>' : '') + '</div>' +
      '<div><span>Allergens</span><b>' + (info.allergens.length ? info.allergens.map(function (a) { return '<span class="tag al">' + cap(a) + '</span>'; }).join(' ') : 'None marked') + '</b></div></div>' +
      (info.method.length ? '<ol class="method">' + info.method.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' : '<p class="hint">No method yet.</p>') + '</div>';
  }
  function editInfo(id) {
    var r = recipes()[id], v = r.draft || r, info = r.info || { method: [], allergens: [], portion: '' }, check = info.check || {}, seen = {};
    var mats = v.lines.filter(function (l) { if (seen[l.m] || !materials()[l.m]) return false; return (seen[l.m] = true); }).map(function (l) { return { id: l.m, name: materials()[l.m].name }; });
    ask({
      title: r.name + ': method, allergens, portion', wide: true, ok: 'Save',
      html: '<p class="hint">These do not change the cost, so they are saved without an approval. Every change is kept in the history.</p>' +
        '<p><label>Portion per person<input type="text" id="iPortion" maxlength="120" value="' + esc(info.portion) + '" placeholder="For example: 180 g chicken on the bone, raw"></label></p>' +
        '<fieldset class="ticks"><legend>Allergens</legend>' + Cost.ALLERGENS.map(function (a) { return '<label><input type="checkbox" data-al="' + a + '"' + (info.allergens.indexOf(a) >= 0 ? ' checked' : '') + '> ' + cap(a) + '</label>'; }).join('') + '</fieldset>' +
        '<div class="fields"><label>Compare with the portion guide<select id="iGuide"><option value="">Not compared</option>' + guide().rows.map(function (g) { return '<option value="' + g.id + '"' + (check.g === g.id ? ' selected' : '') + '>' + esc(g.name + ': ' + Cost.guideText(g)) + '</option>'; }).join('') + '</select></label>' +
        '<label>Its main material<select id="iMain"><option value=""></option>' + mats.map(function (m) { return '<option value="' + m.id + '"' + (check.m === m.id ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('') + '</select></label></div>' +
        '<p><label>Method: one step on each line<textarea id="iMethod" rows="10" maxlength="20000">' + esc(info.method.join('\n')) + '</textarea></label></p>',
      value: function () {
        var g = $('iGuide').value, m = $('iMain').value;
        if (g && !m) return '!Choose its main material, or "Not compared".';
        var body = { id: id, portion: $('iPortion').value, method: $('iMethod').value.split('\n'), check: g ? { g: g, m: m } : null,
          allergens: Array.from(document.querySelectorAll('[data-al]:checked')).map(function (x) { return x.dataset.al; }) };
        var c = Cost.cleanInfo(body, v, materials(), guide());
        return c.problem ? '!' + c.problem : body;
      },
      onOpen: function () { $('iPortion').focus(); }
    }).then(function (b) { if (b) step('info', b, 'Saved'); });
  }
  /** Admin: the guide as lines "name | lowest | highest | unit | note". A line keeps its place when its name stays. */
  function editGuide() {
    var G = guide(), line = function (r) { return [r.name, r.min, r.max === r.min ? '' : r.max, r.unit, r.note].join(' | ').replace(/( \| )+$/, ''); };
    ask({
      title: 'Portion guide', wide: true, ok: 'Save',
      html: '<p>One line for each item: <b>name | lowest | highest | unit | note</b>. The unit is g, ml or pc; the highest and the note can be left empty.</p>' +
        '<textarea id="gRows" rows="11">' + esc(G.rows.map(line).join('\n')) + '</textarea><p><label>Notes, one on each line<textarea id="gNotes" rows="6">' + esc(G.notes.join('\n')) + '</textarea></label></p>' +
        '<p class="hint">Recipes are compared with a line by its place in the guide: renaming a line keeps it, deleting it stops the comparison of its recipes.</p>',
      value: function () {
        var lines = $('gRows').value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean), names = {};
        lines.forEach(function (s) { names[s.split('|')[0].trim().toUpperCase()] = 1; });
        var rows = lines.map(function (s, i) {
          var p = s.split('|').map(function (x) { return x.trim(); }), byName = G.rows.filter(function (r) { return r.name.toUpperCase() === p[0].toUpperCase(); })[0];
          var old = byName || (G.rows[i] && !names[G.rows[i].name.toUpperCase()] ? G.rows[i] : null);
          return { id: old ? old.id : '', name: p[0], min: p[1], max: p[2] || p[1], unit: (p[3] || '').toLowerCase(), note: p[4] || '' };
        });
        var c = Cost.cleanGuide({ rows: rows, notes: $('gNotes').value.split('\n') });
        return c.problem ? '!' + c.problem : c.guide;
      }
    }).then(function (g) { if (g) step('guide', g, 'The portion guide is saved'); });
  }
  document.addEventListener('toggle', function (ev) { var k = ev.target.dataset && ev.target.dataset.keep; if (k) S.open[k] = ev.target.open; }, true);

  function target(id) { return { id: id, ver: recipes()[id].ver }; }
  function approve(id) {
    var r = recipes()[id], d = r.draft, c = C.recipe(d, today()), old = r.lines ? C.recipe(r, today()).cost : null;
    return ask({
      title: 'Approve ' + d.name + '?', ok: '✓ Approve', wide: true,
      html: '<p>' + (old === null ? 'New recipe: ' + money(c.cost) + ' AED per person.' : 'Cost per person: ' + money(old) + ' → <b>' + money(c.cost) + ' AED</b> (' + signed(c.cost - old) + ').') + ' Every menu with this dish uses it straight away.</p>' + (c.missing.length ? '<p class="warn">No price yet: ' + esc(c.missing.join(', ')) + '</p>' : '') + changesTable(Cost.diffRecipe(r.lines ? r : null, d, materials()))
    }).then(function (yes) {
      if (!yes) return null;
      return (d.status === 'submitted' ? Promise.resolve(r) : step('send', target(id))).then(function (x) { return x && step('decide', { id: id, ver: x.ver, approve: true }, d.name + ' is approved'); });
    });
  }
  var WHAT = { sent: 'Sent for approval', recalled: 'Taken back', returned: 'Returned', approved: 'Approved', imported: 'Brought in from the old program', excel: 'Brought in from Excel and approved', off: 'Stopped', on: 'Used again', calibrated: 'Changed by the Recipe Check, waiting for approval',
    book: 'Brought in from a recipe book and approved', info: 'Method, allergens or portion changed' };
  var RECIPE = {
    edit: function (id) { startEdit(id); },
    info: editInfo,
    approve: approve,
    send: function (id) { step('send', target(id), 'Sent for approval'); },
    recall: function (id) { step('recall', target(id), 'You can change this recipe again'); },
    off: function (id) { ask({ title: 'Stop using this recipe?', ok: 'Stop using it', danger: true, html: '<p>Dishes that use it will show “no recipe”. It is not deleted: you can use it again later.</p>' }).then(function (y) { if (y) step('recipe-off', Object.assign(target(id), { off: true }), 'Stopped'); }); },
    on: function (id) { step('recipe-off', Object.assign(target(id), { off: false }), 'Used again'); },
    discard: function (id) { ask({ title: 'Delete this draft?', ok: 'Delete the draft', danger: true, html: '<p>' + (recipes()[id].lines ? 'The approved recipe stays as it is.' : 'This recipe was never approved, so it disappears.') + '</p>' }).then(function (y) { if (y) step('discard', target(id), 'The draft is deleted'); }); },
    return: function (id) {
      ask({ title: 'Return this recipe to the Chef', ok: '↩ Return', danger: true, html: '<p><label for="why">What should be changed?</label></p><textarea id="why" maxlength="1000"></textarea>', value: function () { return $('why').value.trim() || '!Write the reason first.'; }, onOpen: function () { $('why').focus(); } })
        .then(function (note) { if (note) step('decide', Object.assign(target(id), { approve: false, note: note }), 'Returned to the Chef'); });
    },
    history: function (id) {
      ask({
        title: 'History: ' + recipes()[id].name, wide: true, ok: 'Close', cancel: null,
        html: recipes()[id].log.slice().reverse().map(function (x) {
          return '<div class="hist"><b>' + esc(WHAT[x.what] || x.what) + '</b> by ' + esc(x.by) + ' <small>' + esc(when(x.at)) + '</small>' + (x.sentBy && x.sentBy !== x.by ? '<br><small>Prepared by ' + esc(x.sentBy) + '</small>' : '') + (x.note ? '<br>“' + esc(x.note) + '”' : '') +
            (x.cost ? '<br><small>Cost per person that day: ' + (x.cost.from === null ? '' : money(x.cost.from) + ' → ') + money(x.cost.to) + ' AED</small>' : '') + (x.changes && x.changes.length ? '<details><summary>' + plural(x.changes.length, 'change') + '</summary>' + changesTable(x.changes) + '</details>' : '') + '</div>';
        }).join('')
      });
    }
  };

  // ------------------------------------------------------------------ writing a recipe
  function newLine() { return { id: 'n' + Math.random().toString(36).slice(2, 14), m: '', name: '', q: '', u: '' }; }
  /** id: the recipe to change; without it a new one is made, called `name`. */
  function startEdit(id, name) {
    var r = id ? recipes()[id] : null, v = r ? r.draft || r : { name: name || '', yield: 100, lines: [] };
    S.tab = 'recipes'; S.recipe = id || null;
    S.edit = { id: id || null, ver: r ? r.ver : 0, name: v.name, yield: String(v.yield), dirty: false, lines: v.lines.map(function (l) { return { id: l.id, m: l.m, name: materials()[l.m] ? materials()[l.m].name : '', q: String(l.q), u: l.u }; }) };
    if (!S.edit.lines.length) S.edit.lines.push(newLine());
    drawTabs();
    drawEdit();
  }
  function materialList() { return list(materials()).map(function (m) { return { id: m.id, name: m.v.name }; }).sort(byName); }
  function materialByName(name) { var q = Cost.tidy(name).toUpperCase(); return materialList().filter(function (m) { return m.name.toUpperCase() === q; })[0] || null; }
  function drawEdit() {
    var e = S.edit;
    $('names').innerHTML = materialList().map(function (m) { return '<option value="' + esc(m.name) + '"></option>'; }).join('');
    page('<div class="state draft"><b>✎ ' + (e.id ? 'Editing ' + esc(e.name) : 'New recipe') + '</b><span>Press Save when you finish. The costs change only after an approval.</span><div class="push">' + button('data-do="cancel-edit"', 'Cancel') + button('data-do="save"', 'Save as a draft') +
      (isAdmin() ? button('data-do="save-approve"', '✓ Save and approve', 'ok') : button('data-do="save-send"', 'Send for approval', 'main')) + '</div></div>' +
      '<div class="card"><div class="fields"><label>Name of the recipe<input type="text" id="eName" maxlength="90" autocomplete="off" value="' + esc(e.name) + '"></label><label class="short">For how many people<input type="text" inputmode="numeric" id="eYield" value="' + esc(e.yield) + '"></label><div class="total">Cost per person <b id="eCost"></b></div></div>' +
      '<table class="list lines edit"><thead><tr><th>Material</th><th>Quantity</th><th>Unit</th><th class="r">Price</th><th class="r">Cost, AED</th><th></th></tr></thead><tbody id="eLines"></tbody></table><div class="bar add">' + button('data-do="add-line"', '＋ Add a material') + button('data-do="new-material"', 'A material that is not in the list…') + '</div></div>');
    drawLines();
  }
  function drawLines() {
    $('eLines').innerHTML = S.edit.lines.map(function (l) {
      var m = materials()[l.m];
      return '<tr data-line="' + l.id + '"><td><input type="text" list="names" autocomplete="off" data-f="name" aria-label="Material" placeholder="Choose from the list" value="' + esc(l.name) + '"></td><td><input type="text" inputmode="decimal" data-f="q" aria-label="Quantity" value="' + esc(l.q) + '"></td><td><select data-f="u" aria-label="Unit">' + (m ? Cost.unitsOf(m).map(function (u) { return '<option' + (u.name === l.u ? ' selected' : '') + '>' + esc(u.name) + '</option>'; }).join('') : '') + '</select></td><td class="r" data-price></td><td class="r" data-cost></td><td class="r">' + button('data-drop aria-label="Remove this material"', '✕', 'sm') + '</td></tr>';
    }).join('');
    showCosts();
  }
  /** The recipe on the screen, with numbers; lines without a material or quantity count as nothing yet. */
  function typed() {
    var e = S.edit;
    return { id: e.id || undefined, ver: e.ver, name: e.name, yield: Number(e.yield.replace(/,/g, '')), lines: e.lines.filter(function (l) { return l.name.trim() || l.q.trim(); }).map(function (l) { return { id: l.id, m: l.m, q: Number(l.q.replace(/,/g, '')), u: l.u }; }) };
  }
  function showCosts() {
    var t = typed(), c = C.recipe({ yield: t.yield, lines: t.lines.map(function (l) { return Object.assign({}, l, { q: l.q > 0 ? l.q : 0 }); }) }, today()), by = {};
    c.lines.forEach(function (l) { by[l.id] = l; });
    S.edit.lines.forEach(function (l) {
      var tr = document.querySelector('[data-line="' + l.id + '"]'), x = by[l.id], ok = x && l.m;
      tr.querySelector('[data-price]').innerHTML = !ok ? '' : x.from === 'none' ? '<b class="over">no price</b>' : price(x.price) + ' / ' + esc(l.u);
      tr.querySelector('[data-cost]').textContent = ok && x.from !== 'none' ? money(x.cost) : '';
      tr.classList.toggle('bad', !!l.name.trim() && !l.m);
    });
    $('eCost').textContent = t.yield > 0 ? money(c.cost) + ' AED' : '—';
  }
  $('page').addEventListener('input', function (ev) {
    var el = ev.target;
    if (el.dataset.search) { S.search[el.dataset.search] = el.value; fill(); return; }
    if (el.dataset.share) { (S.shares[S.dishMenu] = S.shares[S.dishMenu] || {})[el.dataset.share] = el.value; showUnsaved(); return; }
    if (!S.edit) { if (el.closest('[data-suggest]')) suggestPrice(el.closest('[data-suggest]')); return; }
    S.edit.dirty = true;
    if (el.id === 'eName') S.edit.name = el.value; else if (el.id === 'eYield') S.edit.yield = el.value.trim();
    var tr = el.closest('[data-line]');
    if (tr) {
      var l = S.edit.lines.filter(function (x) { return x.id === tr.dataset.line; })[0];
      l[el.dataset.f] = el.value;
      if (el.dataset.f === 'name') {
        var m = materialByName(el.value), was = l.m;
        l.m = m ? m.id : '';
        if (l.m !== was) {
          var units = m ? Cost.unitsOf(materials()[m.id]) : [], sel = tr.querySelector('select');
          if (!units.some(function (u) { return u.name === l.u; })) l.u = units.length ? units[0].name : '';
          sel.innerHTML = units.map(function (u) { return '<option' + (u.name === l.u ? ' selected' : '') + '>' + esc(u.name) + '</option>'; }).join('');
        }
      }
    }
    showCosts();
  });
  $('page').addEventListener('keydown', function (ev) {
    if (S.edit && ev.key === 'Enter' && ev.target.closest('[data-line]')) { ev.preventDefault(); addLine(); }
  });
  function addLine(m) {
    var last = S.edit.lines[S.edit.lines.length - 1], l = last && !last.name.trim() && !last.q.trim() ? last : newLine();
    if (l !== last) S.edit.lines.push(l);
    if (m) { l.m = m.id; l.name = m.name; l.u = m.unit; S.edit.dirty = true; }
    drawLines();
    document.querySelector('[data-line="' + l.id + '"] [data-f="' + (m ? 'q' : 'name') + '"]').focus();
  }
  /** Ends editing without saving (asks first when something was typed). Resolves false to stay. */
  function leaveEdit() {
    if (!S.edit) return Promise.resolve(true);
    return (S.edit.dirty ? ask({ title: 'Leave without saving?', ok: 'Leave without saving', cancel: 'Stay here', danger: true, html: '<p>Your changes in this recipe were not saved.</p>' }) : Promise.resolve(true)).then(function (ok) { if (ok) S.edit = null; return !!ok; });
  }
  function save(then) {
    var e = S.edit, body = typed(), problem = e.lines.some(function (l) { return l.name.trim() && !l.m; }) ? 'Choose every material from the list. The wrong ones are marked.' : Cost.cleanRecipe(body, materials()).problem;
    if (problem) return tell('Not saved yet', problem);
    return step('recipe', body).then(function (r) {
      if (!r) return null;
      S.edit = null; S.recipe = r.id;
      draw();
      var now = recipes()[r.id];
      if (!now || !now.draft) { Portal.toast('Nothing was changed'); return null; }
      if (then === 'send') return step('send', target(r.id), 'Sent for approval');
      if (then === 'approve') return approve(r.id);
      Portal.toast('Saved as a draft');
      return null;
    });
  }

  // ------------------------------------------------------------------ materials and prices
  function allMaterials() { return Cost.materialList(D, C, today()); }
  function usedMaterials() { return allMaterials().filter(function (m) { return m.used; }); }
  function itemText(i) { return i.desc + (i.pack ? ' [' + i.pack + ']' : ''); }
  function changeText(now, old) { if (!now || !old) return ''; var p = Math.round((now / old - 1) * 100); return '<span class="' + (Math.abs(p) > 40 ? 'over' : '') + '">' + (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p) + '%</span>'; }
  function drawMaterials() {
    var day = today(), used = usedMaterials(), h = '';
    var ideas = isAdmin() ? used.filter(function (m) { return !m.v.link; }).map(function (m) { return { m: m, s: Cost.suggestItem(m.v, X.items, day) }; }).filter(function (x) { return x.s; }) : [];
    ideas.sort(function (a, b) { return b.s.sure - a.s.sure || b.m.used - a.m.used || byName(a.m, b.m); });
    if (ideas.length) {
      h += '<div class="card"><div class="bar"><h2>Take the price from Daily Costing (' + ideas.length + ')</h2><div class="push">' + button('data-do="link-materials"', 'Link the ticked ones', 'main') + '</div></div><p>Check each item, and how many ' + 'kg, litres or pieces its price buys. The names and prices that fit are already ticked. After linking, a new price in Daily Costing changes the cost by itself.</p>' +
        '<div class="wide"><table class="list"><thead><tr><th></th><th>Material</th><th class="r">Price now</th><th>Item in Daily Costing</th><th class="r">Its price</th><th>It buys</th><th class="r">New price</th><th class="r">Change</th><th></th></tr></thead><tbody>' + ideas.map(function (x) {
          var m = x.m, i = x.s.item;
          return '<tr data-suggest="' + m.id + '" data-item="' + esc(i.id) + '"><td><input type="checkbox" aria-label="Link ' + esc(m.name) + '"' + ((m.id in S.ticks ? S.ticks[m.id] : x.s.sure) ? ' checked' : '') + '></td><td><b>' + esc(m.name) + '</b><br><small>in ' + plural(m.used, 'recipe') + '</small></td><td class="r">' + (m.v.own ? price(m.v.own) + ' / ' + esc(m.v.unit) : '—') + '</td><td>' + esc(itemText(i)) + '</td><td class="r">' + price(Cost.itemPrice(i, day)) + '</td><td class="buys"><input type="text" inputmode="decimal" data-size aria-label="How many ' + esc(m.v.unit) + '" value="' + (x.s.size || '') + '"> ' + esc(m.v.unit) + '</td><td class="r" data-new></td><td class="r" data-change></td><td class="r">' + button('data-link="' + m.id + '"', 'Another…', 'sm') + '</td></tr>';
        }).join('') + '</tbody></table></div></div>';
    }
    var all = allMaterials();
    var todoList = all.filter(function (m) { return m.used && m.price.from !== 'daily'; }), usedList = all.filter(function (m) { return m.used; });
    var pill = function (id, label, n) { return '<button type="button" data-materials="' + id + '"' + (S.materials === id ? ' class="on"' : '') + '>' + label + ' (' + n + ')</button>'; };
    page(h + '<div class="card"><div class="bar"><div class="pills" role="group" aria-label="Show">' + pill('used', 'In recipes', usedList.length) + pill('todo', 'Not from Daily Costing', todoList.length) + pill('all', 'All', all.length) + '</div><div class="push">' + searchBox('material', 'Search a material') + delButton('materials') + button('data-do="new-material"', '＋ New material') + '</div></div>' +
      '<div class="wide"><table class="list"><thead><tr>' + delHead() + '<th>Material</th><th>In recipes</th><th class="r">Price today</th><th>From</th><th></th></tr></thead><tbody id="rows"></tbody></table></div></div>');
    document.querySelectorAll('[data-suggest]').forEach(suggestPrice);
    fill = function () {
      $('rows').innerHTML = (S.materials === 'all' ? all : S.materials === 'todo' ? todoList : usedList).filter(function (m) { var i = m.v.link && C.items.get(m.v.link.item); return found('material', m.name + ' ' + (i ? i.desc : '')); }).map(function (m) {
        var i = m.v.link && C.items.get(m.v.link.item);
        var from = m.price.from === 'daily' ? esc(itemText(i)) + '<br><small>' + price(Cost.itemPrice(i, day)) + ' AED buys ' + qty(m.v.link.size) + ' ' + esc(m.v.unit) + '</small>' : m.price.from === 'own' ? '<span class="tag">Typed price</span>' : '<span class="tag submitted">No price</span>';
        return '<tr>' + delCell('materials', m.id, m.name) + '<td><b>' + esc(m.name) + '</b>' + (m.v.units && m.v.units.length ? '<br><small>' + m.v.units.map(function (u) { return '1 ' + esc(u.name) + ' = ' + qty(u.size) + ' ' + esc(m.v.unit); }).join(', ') + '</small>' : '') + '</td><td>' + (m.used || '—') + '</td><td class="r">' + (m.price.from === 'none' ? '—' : price(m.price.price) + ' / ' + esc(m.v.unit)) + '</td><td>' + from + (m.price.lost ? '<br><small class="over">Its item in Daily Costing is gone or has no price</small>' : '') + '</td><td class="r">' +
          (isAdmin() ? button('data-link="' + m.id + '"', m.v.link ? 'Change the link' : 'Link…', 'sm') + ' ' + button('data-material="' + m.id + '"', 'Edit', 'sm') : '') + '</td></tr>';
      }).join('') || '<tr><td colspan="6">No material found.</td></tr>';
    };
    fill();
  }
  /** Shows the new price of a suggested link, for the size typed in its line. */
  function suggestPrice(tr) {
    var m = materials()[tr.dataset.suggest], size = Number(tr.querySelector('[data-size]').value), p = size > 0 ? Cost.itemPrice(C.items.get(tr.dataset.item), today()) / size : 0;
    tr.querySelector('[data-new]').innerHTML = p ? '<b>' + price(p) + '</b> / ' + esc(m.unit) : '—';
    tr.querySelector('[data-change]').innerHTML = changeText(p, m.own);
  }
  $('page').addEventListener('change', function (ev) { var tr = ev.target.closest('[data-suggest]'); if (tr && ev.target.type === 'checkbox') S.ticks[tr.dataset.suggest] = ev.target.checked; });
  function linkTicked() {
    var links = [], bad = [];
    document.querySelectorAll('[data-suggest]').forEach(function (tr) {
      if (!tr.querySelector('[type=checkbox]').checked) return;
      var size = Number(tr.querySelector('[data-size]').value), m = materials()[tr.dataset.suggest];
      if (size > 0) links.push({ id: tr.dataset.suggest, item: tr.dataset.item, size: size }); else bad.push(m.name + ' (' + m.unit + ')');
    });
    if (bad.length) { tell('Not linked yet', 'Write how much the price buys for: ' + bad.join(', ')); return; }
    if (!links.length) { Portal.toast('Tick at least one material'); return; }
    ask({ title: 'Link ' + plural(links.length, 'material') + ' to Daily Costing?', ok: 'Link', html: '<p>Their prices come from Daily Costing from now on, and the menu costs change with them. You can change or remove each link later.</p>' })
      .then(function (y) { if (y) step('link', { links: links }, function (r) { return plural(r.count, 'material') + ' linked'; }); });
  }
  function linkOne(id) {
    var m = materials()[id], link = m.link || {}, idea = link.item ? null : Cost.suggestItem(m, X.items, today());
    var start = link.item ? C.items.get(link.item) : idea && idea.item, index = {};
    X.items.forEach(function (i) { var t = itemText(i); index[index[t] ? t + ' #' + i.id : t] = i; });
    var label = function (i) { return Object.keys(index).filter(function (t) { return index[t] === i; })[0] || ''; };
    $('names').innerHTML = Object.keys(index).sort().map(function (t) { return '<option value="' + esc(t) + '"></option>'; }).join('');
    var read = function () { return index[$('lItem').value] || null; };
    var look = function () {
      var i = read(), size = Number($('lSize').value), p = i ? Cost.itemPrice(i, today()) : 0;
      $('lNew').innerHTML = i ? 'Daily Costing: ' + price(p) + ' AED' + (size > 0 ? ' → <b>' + price(p / size) + ' AED per ' + esc(m.unit) + '</b>' + (m.own ? ', before ' + price(m.own) + ' ' + changeText(p / size, m.own) : '') : '') : 'Type a part of the name, then choose the item from the list.';
    };
    ask({
      title: 'Price of ' + m.name, ok: ['Save'].concat(m.link ? ['Remove the link'] : []),
      html: '<p><label>Item in Daily Costing<input type="text" id="lItem" list="names" autocomplete="off" value="' + esc(start ? label(start) : '') + '"></label></p><p><label>How many ' + esc(m.unit) + ' does its price buy?<input type="text" inputmode="decimal" id="lSize" value="' + (link.size || (idea && idea.size) || '') + '"></label></p><p id="lNew"></p>',
      value: function (b) { if (b === 1) return { id: id, item: null }; var i = read(), size = Number($('lSize').value); return !i ? '!Choose the item from the list.' : size > 0 ? { id: id, item: i.id, size: size } : '!Write how many ' + m.unit + ' its price buys.'; },
      onOpen: function () {
        $('lItem').oninput = function () { var i = read(), p = i && Cost.parsePack(i.pack); if (i) $('lSize').value = p && p.unit === m.unit ? p.size : ''; look(); };
        $('lSize').oninput = look;
        look();
      }
    }).then(function (v) { if (v) step('link', { links: [v] }, v.item ? 'The price comes from Daily Costing now' : 'The link is removed'); });
  }
  /** id: the material to change (Admin); without it a new one is added. Resolves the new material's id. */
  function editMaterial(id) {
    var m = id ? materials()[id] : { name: '', unit: 'kg', units: [] };
    var units = (m.units || []).map(function (u) { return u.name + ' = ' + u.size; }).join('\n');
    return ask({
      title: id ? 'Edit ' + m.name : 'New material', ok: 'Save',
      html: '<p><label>Name<input type="text" id="mName" maxlength="90" autocomplete="off" value="' + esc(m.name) + '"></label></p>' +
        (id ? '<p>Its price and recipes are counted in <b>' + esc(m.unit) + '</b>.</p>' : '<p><label>Counted in<select id="mUnit"><option>kg</option><option>ltr</option><option>pc</option><option>portion</option></select></label></p>') +
        (isAdmin() ? '<p><label>Typed price per ' + (id ? esc(m.unit) : 'unit') + ', AED (used only without a link to Daily Costing)<input type="text" inputmode="decimal" id="mOwn" value="' + (m.own || '') + '"></label></p><p><label>Other units for recipes, one on each line, for example: can = 0.8<textarea id="mUnits">' + esc(units) + '</textarea></label></p>' : '<p>An Admin gives it a price.</p>'),
      value: function () {
        var out = { id: id || undefined, name: $('mName').value.trim(), unit: id ? m.unit : $('mUnit').value }, bad = null;
        if (!out.name) return '!Enter the name.';
        if (isAdmin()) {
          out.own = $('mOwn').value.trim().replace(/,/g, '');
          out.units = $('mUnits').value.split('\n').filter(function (t) { return t.trim(); }).map(function (t) { var p = t.split('='), n = Number((p[1] || '').trim()); if (p.length !== 2 || !p[0].trim() || !(n > 0)) bad = t; return { name: p[0].trim(), size: n }; });
          if (bad) return '!Write a unit like this: can = 0.8';
          if (out.own && !(Number(out.own) >= 0)) return '!The price is not a number.';
        }
        return out;
      }, onOpen: function () { $('mName').focus(); }
    }).then(function (v) { return v && step('material', v, 'Saved').then(function (r) { return r && r.id; }); });
  }

  // ------------------------------------------------------------------ Excel and PDF
  var TICKED = { cost: ['cost', 'summary'], dishes: ['dishes'], recipes: ['recipes'], materials: ['materials'] };
  function askDownload() {
    var month = Menu.monthOf(S.start), menu = Menu.menuOf(S.menu), one = S.tab === 'recipes' && S.recipe && recipes()[S.recipe] && recipes()[S.recipe].lines ? S.recipe : null;
    var on = TICKED[S.tab] || GESCostReport.WHAT.map(function (w) { return w.id; });
    var radio = function (name, value, label, checked) { return '<label class="opt"><input type="radio" name="' + name + '" value="' + value + '"' + (checked ? ' checked' : '') + '> ' + esc(label) + '</label>'; };
    ask({
      title: 'Excel or PDF, ready to print (A4)', ok: ['PDF', 'Excel'],
      html: '<div class="pick">' + GESCostReport.WHAT.map(function (w) { return '<label class="opt"><input type="checkbox" name="what" value="' + w.id + '"' + (on.indexOf(w.id) >= 0 ? ' checked' : '') + '> <b>' + esc(w.name) + '</b> <small>' + esc(w.text) + '</small></label>'; }).join('') +
        '<button type="button" class="btn sm" id="pickAll">Choose everything</button></div>' +
        '<div class="pick two" id="pickWeeks"><div><b>Menus</b>' + radio('menus', 'one', menu.name, false) + radio('menus', 'all', 'All four menus', true) + '</div><div><b>Time</b>' + radio('time', 'week', Menu.weekText(S.start), false) + radio('time', 'month', 'All of ' + Menu.monthName(month), true) + '</div></div>' +
        (one ? '<div class="pick" id="pickRecipe"><b>Recipes</b>' + radio('recipe', 'one', 'Only ' + recipes()[one].name, true) + radio('recipe', 'all', 'All recipes', false) + '</div>' : '') +
        '<p>The files have prices in them: share them only with people who may see them. Only approved menus and recipes are included.</p>',
      value: function (i) {
        var picked = function (name) { return Array.from(document.querySelectorAll('#dlgBody [name=' + name + ']:checked')).map(function (x) { return x.value; }); };
        var what = picked('what'), all = picked('menus')[0] === 'all', whole = picked('time')[0] === 'month', weekly = what.indexOf('cost') >= 0 || what.indexOf('summary') >= 0;
        if (!what.length) return '!Choose at least one.';
        var choice = { what: what, menus: all ? Menu.MENUS.map(function (m) { return m.id; }) : [menu.id], weeks: whole ? Menu.weeksOfMonth(month) : [S.start], recipe: one && picked('recipe')[0] === 'one' ? one : null };
        var report = GESCostReport.make({ doc: D, sources: X, calc: C, day: today() }, choice);
        if (!report.sections.length) return '!There is no approved menu for this time.';
        var parts = what.length === GESCostReport.WHAT.length ? ['everything'] : GESCostReport.WHAT.filter(function (w) { return what.indexOf(w.id) >= 0; }).map(function (w) { return w.id === 'recipes' && choice.recipe ? recipes()[one].name.replace(/[^A-Z0-9 ]+/g, ' ') : w.name.toLowerCase(); });
        var time = weekly ? (all ? '' : menu.name + ' ') + (whole ? Menu.monthName(month) : Menu.weekText(S.start).replace('–', 'to')) : Menu.dateText(today(), true);
        return { excel: i === 1, report: report, name: 'Menu Costing - ' + parts.join(', ') + ' - ' + time, record: { format: i === 1 ? 'Excel' : 'PDF', what: what, recipe: choice.recipe, menus: weekly ? choice.menus : [], weeks: weekly ? choice.weeks : [] } };
      },
      onOpen: function () {
        var boxes = Array.from(document.querySelectorAll('#dlgBody [name=what]'));
        var look = function () {
          $('pickWeeks').hidden = !boxes.some(function (b) { return b.checked && (b.value === 'cost' || b.value === 'summary'); });
          if ($('pickRecipe')) $('pickRecipe').hidden = !boxes.some(function (b) { return b.checked && b.value === 'recipes'; });
        };
        boxes.forEach(function (b) { b.onchange = look; });
        $('pickAll').onclick = function () { boxes.forEach(function (b) { b.checked = true; }); var all = document.querySelector('#dlgBody [name=recipe][value=all]'); if (all) all.checked = true; look(); };
        look();
      }
    }).then(function (v) { if (v) saveFile(v); });
  }
  /** Every download is recorded first: the files have prices in them. */
  function saveFile(v) {
    var note = 'Downloaded by ' + (me.name || me.username) + ', ' + when(new Date().toISOString());
    document.body.style.cursor = 'progress';
    server.post('download', v.record).then(function () {
      if (!v.excel) { Page.download(v.name + '.pdf', GESTableFiles.pdf(v.report.sections, note, v.name), 'application/pdf'); return null; }
      return Page.loadExcel().then(function (E) { return GESTableFiles.excel(E, v.report.sections, note).xlsx.writeBuffer(); })
        .then(function (b) { Page.download(v.name + '.xlsx', b, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); });
    }).then(function () {
      var left = v.report.left;
      Portal.toast(left.length ? 'Downloaded. Left out, no approved menu: ' + left.slice(0, 4).join(', ') + (left.length > 4 ? ' and ' + (left.length - 4) + ' more' : '') : 'Downloaded: ' + v.name, left.length ? 9000 : 3500);
    }, function (e) { if (e.status !== 401) tell('The file was not made', e.message || 'Please try again.'); }).then(function () { document.body.style.cursor = ''; });
  }
  $('download').onclick = function () {
    if (!list(recipes()).length) { tell('Nothing to download yet', 'There are no recipes yet.'); return; }
    askDownload();
  };

  // ------------------------------------------------------------------ recipes from Excel (Admin): recipe-sheet.js
  var XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  /** Recipe names that are here, approved or waiting (a dish with one of these names needs no new recipe). */
  function recipeNamesHere() {
    var here = {};
    list(recipes()).forEach(function (r) { if (!r.v.off) [r.v.name, r.v.draft && r.v.draft.name].forEach(function (n) { if (n) here[Menu.bareName(n)] = true; }); });
    return here;
  }
  function noRecipeDishes() { var here = recipeNamesHere(); return dishRows().filter(function (d) { return d.how === 'none' && !here[Menu.bareName(d.name)]; }); }
  function materialsForSheet() { return list(materials()).map(function (m) { return { name: m.v.name, unit: m.v.unit, units: m.v.units || [] }; }); }
  /** The recipes of the file as this page would cost them (materials that are new have no price yet). */
  function sheetCost(x) {
    var ids = {};
    list(materials()).forEach(function (m) { ids[Cost.tidy(m.v.name).toUpperCase()] = m.id; });
    var lines = x.lines.filter(function (l) { return ids[Cost.tidy(l.name).toUpperCase()]; }).map(function (l, i) { return { id: 'i' + i, m: ids[Cost.tidy(l.name).toUpperCase()], q: l.q, u: l.u }; });
    var c = C.recipe({ yield: x.yield, lines: lines }, today());
    return { cost: c.cost, unknown: x.lines.length - lines.length + c.missing.length };
  }
  function recipeSheetCards() {
    var f = S.sheet, todoCount = noRecipeDishes().length, h;
    h = '<div class="card"><h2>Recipes from Excel</h2><p>1. Download the Excel of the dishes that have no recipe yet (' + plural(todoCount, 'dish', 'dishes') + '). Every dish has <b>suggested</b> materials for ' + GESRecipeSheet.PEOPLE + ' people: general kitchen quantities, not ours.<br>' +
      '2. The Executive Chef checks and corrects every recipe in the file.<br>3. Choose the corrected file here, check what it will bring in, and import it. A recipe with a name that is already here is never changed.</p>' +
      '<div class="bar">' + button('data-do="sheet-download"', '⤓ Excel for the dishes without a recipe', 'main', todoCount ? '' : ' disabled') +
      '<label class="file btn"><input type="file" id="sheetFile" accept=".xlsx"><span>Choose the corrected file…</span></label></div></div>';
    if (!f) return h;
    var bare = recipeNamesHere();
    var fresh = f.recipes.filter(function (x) { return !bare[Menu.bareName(x.name)]; }), kept = f.recipes.length - fresh.length;
    h += '<div class="card"><div class="bar"><h2>' + esc(f.name) + '</h2><div class="push">' + button('data-do="sheet-cancel"', 'Cancel') +
      (fresh.length ? button('data-do="sheet-wait"', 'Import, waiting for approval') + button('data-do="sheet-approve"', '✓ Import and approve', 'ok') : '') + '</div></div>' +
      '<p>' + plural(fresh.length, 'new recipe') + (kept ? ', ' + plural(kept, 'recipe') + ' already here (left as they are)' : '') + (f.newMaterials.length ? ', ' + plural(f.newMaterials.length, 'new material') + ': <b>' + esc(f.newMaterials.map(function (m) { return m.name + ' (' + m.unit + ')'; }).join(', ')) + '</b>. New materials have no price until an Admin links them on the Materials page.' : '') + '</p>' +
      (f.problems.length ? '<p class="warn"><b>Left out of the import (' + f.problems.length + '):</b><br>' + f.problems.map(function (p) { return esc((p.row ? 'Row ' + p.row + ': ' : '') + p.text); }).join('<br>') + '</p>' : '') +
      (fresh.length ? '<div class="changes" style="max-height:420px"><table class="list"><thead><tr><th>Recipe</th><th class="r">For people</th><th class="r">Materials</th><th class="r">Per person</th></tr></thead><tbody>' + fresh.map(function (x) {
        var c = sheetCost(x);
        return '<tr><td><b>' + esc(x.name) + '</b></td><td class="r">' + x.yield + '</td><td class="r">' + x.lines.length + '</td><td class="r">' + money(c.cost) + (c.unknown ? ' <small class="over">' + plural(c.unknown, 'material') + ' without a price</small>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '') + '</div>';
    return h;
  }
  function downloadRecipeSheet() {
    var dishes = noRecipeDishes().map(function (d) { return { name: d.name }; });
    Page.loadExcel().then(function (E) { return GESRecipeSheet.write(E, dishes, materialsForSheet()).xlsx.writeBuffer(); })
      .then(function (b) { Page.download('Recipes to check - ' + today() + '.xlsx', b, XLSX_TYPE); Portal.toast('Downloaded: ' + plural(dishes.length, 'dish', 'dishes')); }, function (e) { tell('The file was not made', e.message); });
  }
  function readRecipeSheet(file) {
    if (!file) return;
    Promise.all([Page.loadExcel(), file.arrayBuffer()]).then(function (x) { var book = new x[0].Workbook(); return book.xlsx.load(x[1]); }).then(function (book) {
      var r = GESRecipeSheet.read(book, materialsForSheet());
      if (!r.recipes.length) { S.sheet = null; draw(); tell('Nothing to import', r.problems.length ? r.problems.slice(0, 6).map(function (p) { return p.text; }).join(' ') : 'The file has no recipes with materials.'); return; }
      S.sheet = { name: file.name, recipes: r.recipes, newMaterials: r.newMaterials, problems: r.problems };
      draw();
    }, function () { S.sheet = null; draw(); tell('This file cannot be read', 'Choose the Excel file (.xlsx) that was downloaded here and corrected.'); });
  }
  function importRecipeSheet(approve) {
    var f = S.sheet, n = f.recipes.length;
    ask({
      title: approve ? 'Import and approve?' : 'Import, waiting for approval?', ok: approve ? '✓ Import and approve' : 'Import',
      html: '<p>' + (approve ? 'The new recipes are approved now and the costs use them straight away.' : 'The new recipes wait for approval on the Recipes page; the costs do not use them yet.') + '</p>' +
        (f.problems.length ? '<p class="warn">' + plural(f.problems.length, 'line') + ' of the file are left out (see the list).</p>' : '')
    }).then(function (yes) {
      if (!yes) return;
      step('import-recipes', { fileName: f.name, approve: approve, newMaterials: f.newMaterials, recipes: f.recipes.map(function (x) { return { name: x.name, yield: x.yield, lines: x.lines }; }) }).then(function (r) {
        if (!r) return;
        S.sheet = null;
        draw();
        tell('Import finished', plural(r.recipes, 'recipe') + (approve ? ' approved' : ' waiting for approval') + (r.materials ? ', ' + plural(r.materials, 'new material') : '') + (r.kept ? ', ' + plural(r.kept, 'recipe') + ' already here' : '') + ' (from ' + n + ' in the file).')
          .then(function () { show(approve ? 'dishes' : 'recipes'); });
      });
    });
  }

  // ------------------------------------------------------------------ replacing recipes from a recipe book (Admin): recipe-book.js
  function sameName(s) { return Cost.tidy(s).toUpperCase(); }
  /** Can the lines of the book that use this material be counted in the unit of material `m`? */
  function fits(m, unit) { return !!Cost.unitSize(m, unit); }
  function readBook(file) {
    if (!file) return;
    Promise.all([Page.loadExcel(), file.arrayBuffer()]).then(function (x) { var book = new x[0].Workbook(); return book.xlsx.load(x[1]); }).then(function (book) {
      var r = GESRecipeBook.read(book, guide());
      S.book = { name: file.name, recipes: r.recipes, problems: r.problems, mats: r.problems.length ? [] : planMaterials(r.materials), off: r.problems.length ? {} : planOff(r.recipes) };
      draw();
    }, function () { S.book = null; draw(); tell('This file cannot be read', 'Choose the recipe book (.xlsx).'); });
  }
  /** Each material of the book: the same material here, one that looks the same, or a new one priced by a Daily Costing item. */
  function planMaterials(list0) {
    var mine = list(materials()), day = today();
    return list0.map(function (x) {
      var ok = mine.filter(function (m) { return fits(m.v, x.unit); });
      var exact = ok.filter(function (m) { return sameName(m.v.name) === sameName(x.name); })[0];
      var near = ok.filter(function (m) { return m !== exact && Menu.closeNames(Menu.cleanName(m.v.name), Menu.cleanName(x.name)); }).sort(function (a, b) { return !!b.v.link - !!a.v.link; });
      var idea = Cost.suggestItem({ name: x.name, unit: x.unit }, X.items, day);
      return { name: x.name, unit: x.unit, about: x.about, near: near.map(function (m) { return m.id; }), clash: !exact && mine.some(function (m) { return sameName(m.v.name) === sameName(x.name); }),
        choice: exact ? exact.id : near.length ? near[0].id : 'new', item: idea ? idea.item.id : '', size: idea && idea.size ? String(idea.size) : '' };
    });
  }
  /** Old recipes the book replaces: the same name always; a name that looks the same when the Admin ticks it. {oldId: {by, must, on}} */
  function planOff(list0) {
    var out = {}, rs = recipes();
    list0.forEach(function (x) {
      var bare = Menu.bareName(x.name);
      Object.keys(rs).forEach(function (id) {
        var r = rs[id];
        if (r.off || out[id]) return;
        var must = [r.name, r.draft && r.draft.name].some(function (n) { return n && Menu.bareName(n) === bare; });
        if (must || (r.lines && Cost.similarRecipes(rs, x.name).indexOf(id) >= 0)) out[id] = { by: x.name, must: must, on: must };
      });
    });
    return out;
  }
  /** The price of one unit of a book material as it is planned. */
  function bookPrice(b, day) {
    if (b.choice !== 'new') { var m = materials()[b.choice]; return m ? C.price(m, day).price : 0; }
    var i = b.item && C.items.get(b.item), size = Number(b.size);
    return i && size > 0 ? Cost.itemPrice(i, day) / size : 0;
  }
  function bookCost(x, prices, units) {
    var missing = 0, cost = x.lines.reduce(function (s, l) { var p = prices[sameName(l.name)]; if (!p) missing++; return s + l.q * Cost.unitSize({ unit: units[sameName(l.name)], units: [] }, l.u) * (p || 0); }, 0);
    return { cost: cost / x.yield, missing: missing };
  }
  function bookCards() {
    var B = S.book, h = '<div class="card"><h2>Replace recipes from a recipe book</h2><p>A recipe book is an Excel file of recipes with their method, allergens and portion. It has no prices: every material takes its price from Daily Costing. ' +
      'Before anything changes you see each new recipe, the old recipes that stop being used, and where each material takes its price from. Old recipes are never deleted: they are switched off, and can be used again.</p>' +
      '<label class="file btn main"><input type="file" id="bookFile" accept=".xlsx"><span>Choose the recipe book…</span></label></div>';
    if (!B) return h;
    var head = '<div class="bar"><h2>' + esc(B.name) + '</h2><div class="push">' + button('data-do="book-cancel"', B.problems.length ? 'Close' : 'Cancel');
    if (B.problems.length) return h + '<div class="card">' + head + '</div></div><p class="warn"><b>This book cannot be used (' + plural(B.problems.length, 'problem') + '). Nothing was changed.</b><br>' + B.problems.slice(0, 40).map(function (p) { return esc((p.sheet ? p.sheet + (p.row ? ', row ' + p.row : '') + ': ' : '') + p.text); }).join('<br>') + '</p></div>';
    var day = today(), prices = {}, units = {}, all = list(materials()).sort(function (a, b) { return byName(a.v, b.v); });
    B.mats.forEach(function (b) { prices[sameName(b.name)] = bookPrice(b, day); units[sameName(b.name)] = b.choice === 'new' ? b.unit : (materials()[b.choice] || {}).unit; });
    var offs = Object.keys(B.off).filter(function (id) { return B.off[id].on; }), busy = offs.filter(function (id) { return recipes()[id] && recipes()[id].draft; });
    var fresh = B.mats.filter(function (b) { return b.choice === 'new'; }), noPrice = B.mats.filter(function (b) { return !prices[sameName(b.name)]; });
    var bad = B.mats.filter(function (b) { return b.choice === 'new' ? b.clash : !fits(materials()[b.choice] || { unit: '' }, b.unit); });
    var shares = B.recipes.filter(function (x) { return x.share < 100; }).length;
    h += '<div class="card">' + head + button('data-do="book-replace"', '✓ Replace ' + plural(B.recipes.length, 'recipe'), 'ok', busy.length || bad.length ? ' disabled' : '') + '</div></div>' +
      '<div class="boxes">' + [['New recipes', B.recipes.length, 'approved with this step'], ['Old recipes switched off', offs.length, 'kept, never deleted'], ['Materials', B.mats.length, (B.mats.length - fresh.length) + ' here already, ' + fresh.length + ' new'], ['Without a price', noPrice.length, noPrice.length ? 'link them later on Materials & prices' : 'all priced by Daily Costing']]
        .map(function (x, i) { return '<div class="box' + (i === 3 && x[1] ? ' bad' : '') + '"><span>' + x[0] + '</span><b>' + x[1] + '</b><small>' + x[2] + '</small></div>'; }).join('') + '</div>' +
      (shares ? '<p class="hint">' + plural(shares, 'recipe has', 'recipes have') + ' a share of people (80: meat and eggs, 20: vegetarian). Dishes of the Labour menu that use them, and have no share yet, get that share.</p>' : '') +
      (busy.length ? '<p class="warn">These old recipes have a draft. Approve or delete the draft first: ' + esc(busy.map(function (id) { return recipes()[id].name; }).join(', ')) + '.</p>' : '') +
      (bad.length ? '<p class="warn">Choose another material for: ' + esc(bad.map(function (b) { return b.name; }).join(', ')) + '.</p>' : '') +
      '<h3>Old recipes</h3>' + (Object.keys(B.off).length ? '<table class="list"><thead><tr><th></th><th>Old recipe</th><th>Replaced by</th><th class="r">Per person now</th></tr></thead><tbody>' + Object.keys(B.off).map(function (id) {
        var o = B.off[id], r = recipes()[id];
        return '<tr><td><input type="checkbox" data-boff="' + id + '"' + (o.on ? ' checked' : '') + (o.must ? ' disabled' : '') + ' aria-label="Switch off ' + esc(r.name) + '"></td><td><b>' + esc(r.name) + '</b>' + (r.draft ? ' <span class="tag submitted">has a draft</span>' : '') + (o.must ? '' : '<br><small>a name that looks the same: tick it to replace it</small>') + '</td><td>' + esc(o.by) + '</td><td class="r">' + (r.lines ? money(C.recipe(r, day).cost) : '—') + '</td></tr>';
      }).join('') + '</tbody></table>' : '<p>No recipe here has the name of a recipe of the book.</p>') +
      '<h3>Materials and their prices</h3><div class="wide"><table class="list"><thead><tr><th>Material of the book</th><th>Use in Menu Costing</th><th>Price from Daily Costing</th><th class="r">Price</th></tr></thead><tbody>' + B.mats.map(function (b, i) {
        var opts = '<option value="new"' + (b.choice === 'new' ? ' selected' : '') + '>New material: ' + esc(b.name) + ' (' + esc(b.unit) + ')</option>' +
          (b.near.length ? '<optgroup label="Looks the same">' + b.near.map(function (id) { return '<option value="' + id + '"' + (b.choice === id ? ' selected' : '') + '>' + esc(materials()[id].name) + '</option>'; }).join('') + '</optgroup>' : '') +
          '<optgroup label="All materials here">' + all.filter(function (m) { return fits(m.v, b.unit); }).map(function (m) { return '<option value="' + m.id + '"' + (b.choice === m.id && b.near.indexOf(m.id) < 0 ? ' selected' : '') + '>' + esc(m.v.name) + '</option>'; }).join('') + '</optgroup>';
        var p = prices[sameName(b.name)], from;
        if (b.choice !== 'new') { var m = materials()[b.choice], li = m && m.link && C.items.get(m.link.item); from = li ? esc(itemText(li)) + '<br><small>buys ' + qty(m.link.size) + ' ' + esc(m.unit) + '</small>' : '<span class="tag submitted">Not linked</span>'; }
        else {
          var it = b.item && C.items.get(b.item);
          from = '<input type="text" list="names" data-bitem="' + i + '" aria-label="Daily Costing item for ' + esc(b.name) + '" placeholder="Not linked: type to choose" value="' + esc(it ? itemText(it) : '') + '">' +
            ' <span class="buys">buys <input type="text" inputmode="decimal" data-bsize="' + i + '" aria-label="How many ' + esc(b.unit) + '" value="' + esc(b.size) + '"> ' + esc(b.unit) + '</span>' + (b.clash ? '<br><small class="over">A material with this name is here already, in another unit: choose one.</small>' : '');
        }
        return '<tr><td><b>' + esc(b.name) + '</b> <small>(' + esc(b.unit) + ')</small>' + (b.about ? '<br><small>' + esc(b.about) + '</small>' : '') + '</td><td><select data-bmat="' + i + '" aria-label="Material for ' + esc(b.name) + '">' + opts + '</select></td><td>' + from + '</td><td class="r">' + (p ? price(p) + ' / ' + esc(b.unit) : '<span class="tag submitted">No price</span>') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<h3>Recipes of the book</h3><div class="changes" style="max-height:420px"><table class="list"><thead><tr><th>Recipe</th><th class="r">For</th><th class="r">Materials</th><th>Allergens</th><th class="r">Share</th><th class="r">Per person</th></tr></thead><tbody>' + B.recipes.map(function (x) {
        var c = bookCost(x, prices, units);
        return '<tr><td><b>' + esc(x.name) + '</b>' + (x.info.portion ? '<br><small>' + esc(x.info.portion) + '</small>' : '') + '</td><td class="r">' + x.yield + '</td><td class="r">' + x.lines.length + '</td><td>' + esc(x.info.allergens.join(', ')) + '</td><td class="r">' + (x.share < 100 ? x.share + '%' : '') + '</td><td class="r">' + money(c.cost) + (c.missing ? ' <small class="over">' + plural(c.missing, 'material') + ' without a price</small>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
    return h;
  }
  function itemIndex() { var index = {}; X.items.forEach(function (i) { var t = itemText(i); index[index[t] ? t + ' #' + i.id : t] = i; }); return index; }
  function bindBook() {
    var input = $('bookFile');
    if (input) input.onchange = function () { readBook(this.files[0]); };
    if (S.book && S.book.mats.length) $('names').innerHTML = Object.keys(itemIndex()).sort().map(function (t) { return '<option value="' + esc(t) + '"></option>'; }).join('');
  }
  $('page').addEventListener('change', function (ev) {
    var t = ev.target, B = S.book, d = t.dataset;
    if (!B || !(d.bmat || d.bitem || d.bsize || d.boff)) return;
    if (d.boff) B.off[d.boff].on = t.checked;
    else if (d.bmat) B.mats[Number(d.bmat)].choice = t.value;
    else if (d.bitem) { var b = B.mats[Number(d.bitem)], i = itemIndex()[t.value], p = i && Cost.parsePack(i.pack); b.item = i ? i.id : ''; if (i) b.size = p && p.unit === b.unit ? String(p.size) : ''; }
    else B.mats[Number(d.bsize)].size = t.value.trim();
    draw();
  });
  function replaceFromBook() {
    var B = S.book, offs = Object.keys(B.off).filter(function (id) { return B.off[id].on; });
    var wrong = B.mats.filter(function (b) { return b.choice === 'new' && b.item && !(Number(b.size) > 0); });
    if (wrong.length) { tell('Write how much the price buys', 'For: ' + wrong.map(function (b) { return b.name + ' (' + b.unit + ')'; }).join(', ')); return; }
    var payload = {
      fileName: B.name, off: offs.map(function (id) { return { id: id, by: B.off[id].by }; }),
      materials: B.mats.map(function (b) { return b.choice !== 'new' ? { name: b.name, m: b.choice } : Object.assign({ name: b.name, unit: b.unit }, b.item ? { item: b.item, size: Number(b.size) } : {}); }),
      recipes: B.recipes.map(function (x) { return { name: x.name, yield: x.yield, lines: x.lines, info: x.info, share: x.share }; })
    };
    ask({
      title: 'Replace ' + plural(B.recipes.length, 'recipe') + '?', ok: '✓ Replace', wide: true,
      html: '<p>' + plural(B.recipes.length, 'new recipe is', 'new recipes are') + ' approved and the menu costs use them straight away. ' + plural(offs.length, 'old recipe is', 'old recipes are') + ' switched off: never deleted, each can be used again from its page. Dishes linked to an old recipe are linked to the new one.</p>' +
        '<p>' + plural(payload.materials.filter(function (m) { return !m.m; }).length, 'new material') + '. Daily Costing is only read: nothing in it changes.</p>'
    }).then(function (yes) {
      if (!yes) return;
      step('replace-recipes', payload).then(function (r) {
        if (!r) return;
        S.book = null;
        tell('Recipes replaced', plural(r.recipes, 'recipe') + ' approved, ' + plural(r.off, 'old recipe') + ' switched off, ' + plural(r.materials, 'new material') + ' (' + r.linked + ' priced by Daily Costing), ' + plural(r.dishes, 'dish link') + ' moved, ' + plural(r.shares, 'share') + ' set on the Labour menu.')
          .then(function () { show('recipes'); });
      });
    });
  }

  // ------------------------------------------------------------------ deleting (Admin): ticked lines, or everything to start again
  var DEL = { recipes: ['recipe', 'recipes'], materials: ['material', 'materials'], dishes: ['dish choice', 'dish choices'] };
  /** A dish has something to delete when an Admin chose its recipes or how many people take it. */
  function dishChoice(id) { return !!((D.dishes && D.dishes[id]) || Object.keys(D.shares || {}).some(function (m) { return D.shares[m] && D.shares[m][id]; })); }
  function delTicked(kind) { return Object.keys(S.del[kind]).filter(function (id) { return S.del[kind][id]; }); }
  function delCell(kind, id, name, can) { return isAdmin() ? '<td class="tick">' + (can === false ? '' : '<input type="checkbox" data-del="' + kind + '" data-id="' + esc(id) + '"' + (S.del[kind][id] ? ' checked' : '') + ' aria-label="Tick ' + esc(name) + ' to delete">') + '</td>' : ''; }
  function delHead() { return isAdmin() ? '<th class="tick"></th>' : ''; }
  function delButton(kind) { var n = delTicked(kind).length; return isAdmin() ? button('data-del-go="' + kind + '"', '🗑 Delete ticked' + (n ? ' (' + n + ')' : ''), 'danger', n ? '' : ' disabled') : ''; }
  function delTotals() {
    var shares = 0; Object.keys(D.shares || {}).forEach(function (m) { shares += Object.keys(D.shares[m] || {}).length; });
    return { recipes: list(recipes()).length, materials: list(materials()).length, dishes: Object.keys(D.dishes || {}).length, shares: shares };
  }
  function startAgainCard() {
    var t = delTotals();
    return '<div class="card danger-zone"><h2>Start again: delete everything</h2><p>Deletes what you tick from Menu Costing, so you can bring the recipes in again from a recipe book. ' +
      '<b>A full copy of Menu Costing is stored first</b> (Backups page of the portal), and every delete is in the activity log. Dish names come from the Menu and stay; Daily Costing, its items and prices, and the Menu are not touched.</p>' +
      '<div class="ticks-row">' + [['recipes', 'All recipes', t.recipes], ['dishes', 'All dish choices: which recipes a dish uses, and how many people take it', t.dishes + t.shares], ['materials', 'All materials and their prices (their links to Daily Costing)', t.materials]].map(function (x) {
        return '<label><input type="checkbox" data-wipe="' + x[0] + '"' + (x[2] ? '' : ' disabled') + '> ' + x[1] + ' <b>(' + x[2] + ')</b></label>';
      }).join('') + '</div><div class="bar">' + button('data-do="wipe"', '🗑 Delete the ticked lists…', 'danger') + '</div>' +
      '<p class="hint">To delete only some, tick them on the Recipes, Materials &amp; prices or Dishes page.</p></div>';
  }
  /** Asks for DELETE, then deletes. body: {recipes, materials, dishes} each 'all' or ids; lines: what it will delete, in words. */
  function deleteNow(body, lines) {
    ask({
      title: 'Delete for good?', ok: '🗑 Delete', danger: true, wide: true,
      html: '<p>This deletes:</p><ul>' + lines.map(function (l) { return '<li>' + l + '</li>'; }).join('') + '</ul>' +
        '<p>It cannot be undone on this page. A full copy of Menu Costing is stored first, and can be brought back from the Backups page of the portal.</p>' +
        '<p><label>Type <b>DELETE</b> to confirm<input type="text" id="delWord" autocomplete="off"></label></p>',
      value: function () { return $('delWord').value.trim() === 'DELETE' ? Object.assign({ confirm: 'DELETE' }, body) : '!Type DELETE, in capital letters.'; },
      onOpen: function () { $('delWord').focus(); }
    }).then(function (b) {
      if (!b) return;
      step('delete', b).then(function (r) {
        if (!r) return;
        S.del = { recipes: {}, materials: {}, dishes: {} };
        if (S.recipe && !recipes()[S.recipe]) S.recipe = null;
        draw();
        tell('Deleted', plural(r.recipes, 'recipe') + ', ' + plural(r.materials, 'material') + ', ' + plural(r.dishes, 'dish choice') + ' and ' + plural(r.shares, 'percentage') + ' deleted' +
          (r.unlinked ? '; ' + plural(r.unlinked, 'dish', 'dishes') + ' lost a recipe they used' : '') + '. The copy made before is backup number ' + r.backup + '.');
      });
    });
  }
  function deleteTicked(kind) {
    var ids = delTicked(kind), body = {};
    if (!ids.length) return;
    body[kind] = ids;
    var names = ids.map(function (id) { return kind === 'recipes' ? recipes()[id].name : kind === 'materials' ? materials()[id].name : dishName(id); });
    deleteNow(body, [plural(ids.length, DEL[kind][0], DEL[kind][1]) + ': ' + esc(names.slice(0, 30).join(', ')) + (names.length > 30 ? ' and ' + (names.length - 30) + ' more' : '')]);
  }
  function wipe() {
    var t = delTotals(), body = {}, lines = [];
    document.querySelectorAll('[data-wipe]:checked').forEach(function (x) { body[x.dataset.wipe] = 'all'; });
    if (!Object.keys(body).length) { tell('Nothing ticked', 'Tick what to delete first.'); return; }
    if (body.recipes) lines.push('all ' + plural(t.recipes, 'recipe') + ', approved, stopped and drafts');
    if (body.dishes) lines.push('all ' + plural(t.dishes, 'dish choice') + ' and ' + plural(t.shares, 'percentage') + ' of people');
    if (body.materials) lines.push('all ' + plural(t.materials, 'material') + ' with their prices');
    deleteNow(body, lines);
  }
  $('page').addEventListener('change', function (ev) {
    var t = ev.target;
    if (!t.dataset || !t.dataset.del) return;
    S.del[t.dataset.del][t.dataset.id] = t.checked;
    var b = document.querySelector('[data-del-go="' + t.dataset.del + '"]'), n = delTicked(t.dataset.del).length;
    if (b) { b.disabled = !n; b.textContent = '🗑 Delete ticked' + (n ? ' (' + n + ')' : ''); }
  });
  $('page').addEventListener('click', function (ev) { var b = ev.target.closest('[data-del-go]'); if (b) deleteTicked(b.dataset.delGo); });

  // ------------------------------------------------------------------ the old desktop program (Admin)
  function drawImport() {
    var f = S.file, here = list(recipes()).length;
    page(bookCards() + recipeSheetCards() + '<div class="card"><h2>Bring in the Kitchen Costing Console</h2><p>In the old program on your PC press <b>Export backup</b>, then choose that file here (kitchen-costing-….json). Its recipes are approved by you with this import. What is already here is never changed. Its menus are not needed: they come from the Menu system.</p>' +
      '<label class="file btn main"><input type="file" id="file" accept=".json"><span>Choose the backup file…</span></label></div>' +
      (f ? '<div class="card"><div class="bar"><h2>' + esc(f.name) + '</h2><div class="push">' + button('data-do="import-cancel"', 'Cancel') + button('data-do="import"', 'Import', 'ok') + '</div></div><p>' + plural(f.old.recipes.length, 'recipe') + ' and ' + plural(f.old.materials.length, 'material') + ' with their prices.' + (here ? ' Recipes that are already here are left as they are.' : '') + '</p>' +
        (f.old.notes.length ? '<p class="warn"><b>Please check these after the import:</b><br>' + f.old.notes.map(esc).join('<br>') + '</p>' : '') + '</div>' : '') + startAgainCard());
    $('sheetFile').onchange = function () { readRecipeSheet(this.files[0]); };
    bindBook();
    $('file').onchange = function () {
      var file = this.files[0];
      if (!file) return;
      file.text().then(function (t) {
        var data = null;
        try { data = JSON.parse(t); } catch (e) { /* not JSON */ }
        var old = Cost.readOldProgram(data);
        if (!old || !old.recipes.length) { S.file = null; draw(); tell('This file cannot be imported', 'It is not a backup file of the Kitchen Costing Console. Use its “Export backup” button.'); return; }
        S.file = { name: file.name, data: { prices: data.prices, recipes: data.recipes, recipeYields: data.recipeYields }, old: old };
        draw();
      });
    };
  }
  function runImport() {
    step('import', { fileName: S.file.name, file: S.file.data }).then(function (r) {
      if (!r) return;
      S.file = null;
      tell('Import finished', plural(r.recipes, 'recipe') + ' and ' + plural(r.materials, 'material') + ' brought in' + (r.kept ? ', ' + plural(r.kept, 'recipe') + ' already here' : '') + '. Next: link the materials to the prices of Daily Costing.').then(function () { show('materials'); });
    });
  }

  // ------------------------------------------------------------------ clicks
  var DO = {
    draft: function () { S.draft = !S.draft; draw(); }, people: askPeople, shares: function () { show('dishes', { dishes: 'all', dishMenu: S.menu }); }, 'save-shares': saveShares, back: function () { show('recipes'); },
    'new-recipe': function () { startEdit(null); }, 'add-line': function () { addLine(); }, save: function () { save(); }, 'save-send': function () { save('send'); }, 'save-approve': function () { save('approve'); },
    'cancel-edit': function () { leaveEdit().then(function (ok) { if (ok) draw(); }); },
    'new-material': function () {
      editMaterial(null).then(function (id) { if (id && S.edit && materials()[id]) { $('names').innerHTML = materialList().map(function (m) { return '<option value="' + esc(m.name) + '"></option>'; }).join(''); addLine(Object.assign({ id: id }, materials()[id])); } });
    },
    'link-materials': linkTicked,
    'link-dishes': function () {
      var links = Array.from(document.querySelectorAll('[data-near]:checked')).map(function (x) { return { dish: x.dataset.near, recipes: [x.dataset.recipe] }; });
      if (links.length) step('dish', { links: links }, function (r) { return plural(r.count, 'dish', 'dishes') + ' linked'; }); else Portal.toast('Tick at least one dish');
    },
    'check-run': function () { var K = S.check; if (K.from > K.to) { tell('Check the days', 'The first day is after the last day.'); return; } loadCheck(); },
    'check-all': function () { S.check.list.forEach(function (x) { S.check.ticks[x.id] = true; }); draw(); },
    'check-make': makeDrafts, 'approve-checked': approveChecked,
    import: runImport, 'import-cancel': function () { S.file = null; draw(); },
    'sheet-download': downloadRecipeSheet, 'sheet-cancel': function () { S.sheet = null; draw(); },
    'sheet-approve': function () { importRecipeSheet(true); }, 'sheet-wait': function () { importRecipeSheet(false); },
    'book-cancel': function () { S.book = null; draw(); }, 'book-replace': replaceFromBook, 'guide-edit': editGuide, wipe: wipe
  };
  // ------------------------------------------------------------------ Recipe Check (src/domain/recipe-check.js)
  var SOURCE = { camp: 'Camp Management', budget: 'Budget of Daily Costing' };
  var CHECK_STATE = { change: 'Change the recipes', check: 'Check first', ok: 'Right' };
  /** The period shown first: the last 4 weeks up to yesterday. */
  function checkState() {
    if (!S.check) { var to = Menu.addDays(today(), -1); S.check = { from: Menu.addDays(to, -27), to: to, source: readLocal('menucost.source') || 'camp', data: null, busy: false, failed: '', show: 'change', ticks: {} }; }
    return S.check;
  }
  function loadCheck() {
    var K = checkState();
    K.busy = true; K.failed = ''; draw();
    var stamp = recipeStamp();
    return Portal.api('GET', '/api/menucost/check?from=' + K.from + '&to=' + K.to + '&source=' + K.source).then(function (r) { K.data = r; K.ticks = {}; K.stamp = stamp; }, function (e) { K.data = null; K.failed = (e && e.message) || 'The check could not be made.'; })
      .then(function () { K.busy = false; draw(); });
  }
  /** Changes when a recipe or a material link changes, so an older check is not taken for the latest. */
  function recipeStamp() { return list(recipes()).map(function (r) { return r.id + ':' + r.v.ver; }).join() + '|' + list(materials()).map(function (m) { return m.id + ':' + (m.v.link ? m.v.link.item + m.v.link.size : ''); }).join(); }
  /** +32 % : the kitchen used 32 % more than the recipes say. */
  function factorText(x) { if (!x.should) return '—'; var p = Math.round((x.factor - 1) * 100); return x.factor === 0 ? 'nothing used' : (p > 0 ? '+' : p < 0 ? '−' : '±') + Math.abs(p) + '%'; }
  function whyCheck(x, L) {
    if (!x.used) return 'Nothing of it was used: it may be given under another item of Daily Costing.';
    return x.factor > L.high ? 'More than double: check its link (how many ' + esc(x.materials[0].unit) + ' one ' + esc(x.pack || 'unit') + ' is), the unit in the recipes, and “for how many people”.' :
      'Less than half: check its link, the unit in the recipes, and “for how many people”. It may also be given under another item.';
  }
  function itemQty(n, x) { return qty(Math.round(n * 100) / 100) + (x.pack ? ' <small>' + esc(x.pack) + '</small>' : ''); }
  function drawCheck() {
    var K = checkState(), R = K.data, h = '';
    h += '<div class="card"><div class="fields check-form"><label class="short">From<input type="date" id="kFrom" value="' + K.from + '" max="' + today() + '"></label><label class="short">To<input type="date" id="kTo" value="' + K.to + '" max="' + today() + '"></label>' +
      '<div class="src"><span>People per day from</span><div class="pills" role="group" aria-label="People per day from">' + Object.keys(SOURCE).map(function (k) { return '<button type="button" data-ksrc="' + k + '" aria-pressed="' + (K.source === k) + '"' + (K.source === k ? ' class="on"' : '') + '>' + SOURCE[k] + '</button>'; }).join('') + '</div></div>' +
      '<div class="push">' + button('data-do="check-run"', K.busy ? 'Checking…' : 'Check', 'main', K.busy ? ' disabled' : '') + '</div></div>' +
      '<p class="hint">For every day the Chef confirmed in Daily Costing: the dishes of the menu × the recipe per person × the people, next to what was really used. The difference shows which recipes have too much or too little.</p></div>';
    var out = outsideGuide();
    if (out.length) {
      h += '<div class="card"><div class="bar"><h2>Outside the portion guide (' + out.length + ')</h2><div class="push">' + button('data-go="recipes"', 'Portion guide') + '</div></div><p>The main material of these recipes, for one person, is more than 5 % away from the portion guide. This does not change anything by itself.</p>' +
        '<table class="list"><thead><tr><th>Recipe</th><th>Per person</th><th></th></tr></thead><tbody>' + out.map(function (x) {
          return '<tr><td><b>' + esc(x.name) + '</b></td><td><span class="' + (x.p.high ? 'over' : 'under') + '">' + portionText(x.p, materials()[recipes()[x.id].info.check.m]) + '</span></td><td class="r">' + button('data-open="' + x.id + '"', 'Open', 'sm') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    if (K.failed) h += '<div class="state returned"><b>Not checked</b><span>' + esc(K.failed) + '</span></div>';
    if (!R) { page(h + (K.busy || K.failed ? '' : '<div class="empty-page"><b>Choose the days and press Check</b>Nothing is changed by a check.</div>')); if (!R && !K.busy && !K.failed && !K.asked) { K.asked = true; loadCheck(); } return; }
    if (K.stamp !== recipeStamp()) h += '<div class="state submitted"><b>Recipes or links changed since this check.</b><span>Press Check to see the new figures before making drafts.</span><div class="push">' + button('data-do="check-run"', 'Check again', 'main') + '</div></div>';
    var L = R.limits, by = { change: [], check: [], ok: [] };
    R.items.forEach(function (x) { by[x.status].push(x); });
    var sk = R.skipped, why = [];
    if (sk.notConfirmed) why.push(plural(sk.notConfirmed, 'day is', 'days are') + ' not confirmed in Daily Costing yet');
    if (sk.noUse) why.push(plural(sk.noUse, 'confirmed day has', 'confirmed days have') + ' nothing used');
    if (sk.noMenu) why.push(sk.noMenu + ' times a group had no approved menu that week');
    if (sk.noPeople) why.push(sk.noPeople + ' times the number of people was not known' + (R.source === 'camp' ? ' (Camp Management counts are kept each day since ' + (R.since ? Menu.dateText(R.since) : 'Parcel Orders started') + '; the Budget may go further back)' : ''));
    var box = function (label, value, note, cls) { return '<div class="box ' + (cls || '') + '"><span>' + label + '</span><b>' + value + '</b><small>' + (note || '&nbsp;') + '</small></div>'; };
    h += '<div class="boxes">' + box('Days compared', R.counted + ' <small>of ' + R.days + '</small>', R.ready ? 'enough to change recipes' : plural(R.need, 'more confirmed day is', 'more confirmed days are') + ' needed', R.ready ? 'good' : 'bad') +
      box('Food use that can be compared', Math.round(R.coverage * 100) + '%', 'of its value; the rest is not linked to a recipe', R.coverage < 0.6 ? 'bad' : '') +
      box('Items to change', by.change.length, 'outside ±' + Math.round(L.close * 100) + '%', by.change.length ? 'bad' : 'good') + box('Items to check first', by.check.length, 'less than half or more than double') + '</div>';
    if (why.length) h += '<p class="hint">Left out: ' + esc(why.join('; ')) + '.</p>';
    if (R.unknownCategories.length) h += '<div class="state submitted"><b>Not counted:</b><span>the food categories ' + esc(R.unknownCategories.join(', ')) + ' of Camp Management have no menu.</span></div>';
    h += '<p class="hint">Groups of Daily Costing: ' + R.groups.map(function (g) { return '<b>' + esc(g.name) + '</b> → ' + (g.menus.length ? g.menus.map(function (m) { return Menu.menuOf(m).name; }).join(' + ') : 'no menu') + ' (' + plural(g.days, 'day') + ')'; }).join(' · ') + '</p>';
    var shown = K.show === 'all' ? R.items : by[K.show], edits = isAdmin() && R.ready && K.show === 'change' && K.stamp === recipeStamp();
    h += '<div class="card"><div class="bar"><div class="pills" role="group" aria-label="Show">' + ['change', 'check', 'ok', 'all'].map(function (k) {
      return '<button type="button" data-kshow="' + k + '"' + (K.show === k ? ' class="on"' : '') + '>' + (k === 'all' ? 'All' : CHECK_STATE[k]) + ' (' + (k === 'all' ? R.items.length : by[k].length) + ')</button>';
    }).join('') + '</div><div class="push">' + (edits && by.change.length ? button('data-do="check-all"', 'Tick all') + button('data-do="check-make"', 'Make recipe drafts', 'main') : '') + '</div></div>' +
      (K.show === 'change' ? '<p>' + (R.ready ? 'The quantity of the material is changed in every recipe served in these days, by the same %. The drafts wait for approval on the Recipes page; nothing is used before an Admin approves it.' : 'Recipes can be changed when at least ' + L.min + ' confirmed days are compared.') + '</p>' : K.show === 'check' ? '<p>These are too far off to be a recipe quantity. Fix the cause first; they are never changed from here.</p>' : '') +
      '<table class="list"><thead><tr>' + (edits ? '<th></th>' : '') + '<th>Item of Daily Costing</th><th class="r">Used</th><th class="r">Recipes say</th><th class="r">Difference</th><th class="r">AED</th><th>Recipes</th><th></th></tr></thead><tbody>' +
      (shown.map(function (x, i) {
        return '<tr' + (x.status === 'check' ? ' class="gap"' : '') + '>' + (edits ? '<td><input type="checkbox" data-ktick="' + esc(x.id) + '"' + (K.ticks[x.id] ? ' checked' : '') + ' aria-label="' + esc(x.desc) + '"></td>' : '') +
          '<td><b>' + esc(x.desc) + '</b><br><small>' + esc(x.materials.map(function (m) { return m.name; }).join(', ')) + '</small>' + (x.status === 'check' ? '<br><small class="over">' + whyCheck(x, L) + '</small>' : '') + '</td>' +
          '<td class="r">' + itemQty(x.used, x) + '</td><td class="r">' + itemQty(x.should, x) + '</td><td class="r"><b class="' + (x.factor > 1 ? 'over' : 'under') + '">' + factorText(x) + '</b></td><td class="r">' + (x.price ? signed(x.value) : '—') + '</td>' +
          '<td>' + x.recipes.length + '</td><td class="r">' + button('data-kitem="' + i + '"', 'Details', 'sm') + '</td></tr>';
      }).join('') || '<tr><td colspan="8">' + (K.show === 'change' ? 'No recipe needs a change in these days.' : 'None.') + '</td></tr>') + '</tbody></table></div>';
    if (R.unlinked.length) {
      h += '<div class="card"><div class="bar"><h2>In the recipes, but not linked to Daily Costing (' + R.unlinked.length + ')</h2><div class="push">' + (isAdmin() ? button('data-go="materials"', 'Link them') : '') + '</div></div><p>Their real use cannot be known until each one has its Daily Costing item.</p>' +
        '<table class="list"><thead><tr><th>Material</th><th class="r">Recipes say</th><th class="r">Recipes</th></tr></thead><tbody>' + R.unlinked.map(function (m) { return '<tr><td><b>' + esc(m.name) + '</b></td><td class="r">' + qty(Math.round(m.should * 100) / 100) + ' ' + esc(m.unit) + '</td><td class="r">' + m.recipes + '</td></tr>'; }).join('') + '</tbody></table></div>';
    }
    if (R.notInRecipes.length) {
      h += '<details class="card"><summary><b>Used in Daily Costing, but in no recipe of these menus (' + R.notInRecipes.length + ')</b></summary><p>Bread, drinks, fruit and other things given as they are, or materials not linked yet.</p>' +
        '<table class="list"><thead><tr><th>Item</th><th class="r">Used</th><th class="r">AED</th></tr></thead><tbody>' + R.notInRecipes.map(function (x) { return '<tr><td>' + esc(x.desc) + '</td><td class="r">' + itemQty(x.used, x) + '</td><td class="r">' + money(x.value) + '</td></tr>'; }).join('') + '</tbody></table></details>';
    }
    page(h);
    K.list = shown;
  }
  /** One item: its groups, materials and the recipe lines that would change. */
  function checkItem(x) {
    var rs = recipes(), mats = {};
    x.materials.forEach(function (m) { mats[m.id] = 1; });
    var after = function (q) { return Number((q * x.factor).toPrecision(3)); };
    ask({
      title: x.desc, wide: true, ok: 'Close', cancel: null,
      html: '<p>Used <b>' + itemQty(x.used, x) + '</b>, the recipes say <b>' + itemQty(x.should, x) + '</b>: ' + factorText(x) + '.' + (x.price ? ' ' + signed(x.value) + ' AED at today’s price.' : '') + '</p>' +
        '<h3>By group</h3><table class="list"><thead><tr><th>Group</th><th class="r">Used</th><th class="r">Recipes say</th><th class="r">Difference</th></tr></thead><tbody>' + x.groups.map(function (g) {
          return '<tr><td>' + esc(g.name) + '</td><td class="r">' + itemQty(g.used, x) + '</td><td class="r">' + itemQty(g.should, x) + '</td><td class="r">' + factorText({ should: g.should, factor: g.should ? g.used / g.should : 0 }) + '</td></tr>';
        }).join('') + '</tbody></table>' +
        '<h3>Linked materials</h3><p>' + x.materials.map(function (m) { return esc(m.name) + ' <small>(1 ' + esc(x.pack || 'unit') + ' = ' + qty(m.size) + ' ' + esc(m.unit) + ')</small>'; }).join(', ') + '</p>' +
        '<h3>Recipes served in these days (' + x.recipes.length + ')</h3><table class="list"><thead><tr><th>Recipe</th><th>Now</th>' + (x.status === 'change' ? '<th>After</th>' : '') + '</tr></thead><tbody>' + x.recipes.map(function (r) {
          var v = rs[r.id], lines = v && v.lines ? v.lines.filter(function (l) { return mats[l.m]; }) : [];
          return '<tr><td>' + esc(r.name) + (v && v.draft ? ' <span class="tag draft">has a draft</span>' : '') + '<br><small>for ' + (v ? plural(v.yield, 'person', 'people') : '?') + '</small></td><td>' + lines.map(function (l) { return qty(l.q) + ' ' + esc(l.u); }).join('<br>') + '</td>' +
            (x.status === 'change' ? '<td>' + lines.map(function (l) { return '<b>' + qty(after(l.q)) + ' ' + esc(l.u) + '</b>'; }).join('<br>') + '</td>' : '') + '</tr>';
        }).join('') + '</tbody></table>'
    });
  }
  function makeDrafts() {
    var K = S.check, R = K.data, ids = Object.keys(K.ticks).filter(function (k) { return K.ticks[k]; });
    if (!ids.length) { Portal.toast('Tick at least one item'); return; }
    var names = {}, busy = {};
    R.items.forEach(function (x) { if (ids.indexOf(x.id) >= 0) x.recipes.forEach(function (r) { var v = recipes()[r.id]; if (v && v.draft) busy[r.name] = 1; else names[r.name] = 1; }); });
    var n = Object.keys(names).length, b = Object.keys(busy);
    ask({
      title: 'Make recipe drafts?', ok: 'Make ' + plural(n, 'draft'), wide: true,
      html: '<p>' + plural(ids.length, 'item') + ', ' + plural(n, 'recipe') + ' (' + Menu.dateText(R.from) + ' – ' + Menu.dateText(R.to) + ', people from ' + esc(SOURCE[R.source]) + '). Each one waits for approval on the Recipes page, where you see every change before approving it.</p>' +
        (b.length ? '<p class="warn">Left as they are, because a draft is already open: ' + esc(b.join(', ')) + '.</p>' : '') + '<p><small>' + esc(Object.keys(names).sort().join(', ')) + '</small></p>'
    }).then(function (yes) {
      if (!yes) return;
      step('calibrate', { from: R.from, to: R.to, source: R.source, items: ids }, function (r) { return plural(r.count, 'recipe draft is', 'recipe drafts are') + ' waiting for approval'; }).then(function (r) { if (r) loadCheck(); });
    });
  }
  /** Admin: approves every draft that came from the Recipe Check, one after the other. */
  function approveChecked() {
    var ids = list(recipes()).filter(function (r) { return r.v.draft && r.v.draft.status === 'submitted' && r.v.draft.check; }).map(function (r) { return r.id; });
    if (!ids.length) return;
    ask({ title: 'Approve ' + plural(ids.length, 'recipe') + ' from the Recipe Check?', ok: '✓ Approve all', html: '<p>Every menu with these dishes uses the new quantities straight away. Each one is kept in the history of its recipe.</p>' }).then(function (yes) {
      if (!yes) return;
      var done = 0;
      ids.reduce(function (p, id) {
        return p.then(function (ok) { var r = recipes()[id]; if (!ok || !r || !r.draft || r.draft.status !== 'submitted') return ok; return step('decide', { id: id, ver: r.ver, approve: true }).then(function (x) { if (x) done++; return !!x; }); });
      }, Promise.resolve(true)).then(function () { Portal.toast(plural(done, 'recipe') + ' approved'); draw(); });
    });
  }
  $('page').addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.dataset.ktick) S.check.ticks[t.dataset.ktick] = t.checked;
    else if (t.id === 'kFrom' && t.value) S.check.from = t.value;
    else if (t.id === 'kTo' && t.value) S.check.to = t.value;
  });

  function go(menu, start) { S.menu = menu; S.start = start; writeLocal('menucost.menu', menu); draw(); }
  $('page').addEventListener('click', function (ev) {
    var cell = ev.target.closest('td.dish'), b = cell ? cell.querySelector('button') : ev.target.closest('button'); // the whole box of a dish works
    if (!b) return;
    var x = b.dataset;
    if (x.do) DO[x.do]();
    else if (x.act) RECIPE[x.act](S.recipe);
    else if (x.go) show(x.go);
    else if (x.menu) go(x.menu, S.start);
    else if (x.week) go(S.menu, x.week);
    else if (x.month) { var weeks = Menu.weeksOfMonth(Menu.addMonths(Menu.monthOf(S.start), Number(x.month))), now = Menu.weekStart(today()); go(S.menu, weeks.indexOf(now) >= 0 ? now : weeks[0]); }
    else if (x.dish) showDish(x.dish, x.day);
    else if (x.dishes) { S.dishes = x.dishes; draw(); }
    else if ('dishMenu' in x) { S.dishMenu = x.dishMenu; draw(); }
    else if (x.materials) { S.materials = x.materials; draw(); }
    else if (x.open) show('recipes', { recipe: x.open });
    else if (x.make) startEdit(null, x.make);
    else if (x.choose) chooseRecipe(x.choose);
    else if (x.link) linkOne(x.link);
    else if (x.material) editMaterial(x.material);
    else if (x.ksrc) { S.check.source = x.ksrc; writeLocal('menucost.source', x.ksrc); loadCheck(); }
    else if (x.kshow) { S.check.show = x.kshow; draw(); }
    else if (x.kitem) checkItem(S.check.list[Number(x.kitem)]);
    else if ('drop' in x) { S.edit.lines = S.edit.lines.filter(function (l) { return l.id !== b.closest('[data-line]').dataset.line; }); S.edit.dirty = true; if (!S.edit.lines.length) S.edit.lines.push(newLine()); drawLines(); }
  });
})();
