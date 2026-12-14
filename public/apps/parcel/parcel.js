/*
 * Parcel Orders - the page.
 *
 *   Order          the Catering Supervisor types the parcels of each company for one meal
 *   Compare        people in the camp - parcels - people who came in, for each company and food category, live while the gates scan
 *   Month          the totals of a month
 *   Company names  (Admin) links names of Dining Halls that are written differently in Camp Management
 *   Halls          (Admin) which food categories eat in which hall
 *
 * The server puts the numbers together (GET /api/parcel/day) and checks every step. The sync engine
 * (bridge.js) is used for the camp, the role and the live events; the orders themselves are read again
 * when something changes. What is typed and not saved is kept in S.form while the page is drawn again.
 * Rules shared with the server: /shared/parcel-core.js (src/domain/parcel.js).
 */
(function () {
  'use strict';
  var Portal = window.GESPortal, Parcel = window.GVCParcel, Page = window.GESMenuPage, Report = window.GESParcelReport, esc = Portal.esc;
  var ask = Page.ask, tell = Page.tell, plural = Page.plural, when = Page.when, dayText = Report.dayText;
  var REFRESH_MS = 60000, SCAN_MS = 2000;

  var me = null, role = null, camp = null;
  var V = null;                 // the day that is shown, from the server
  var S = {
    tab: 'order', day: '', meal: '', month: '',
    form: {},                   // typed and not saved: {company key: {n: {category: text}, why, was}}
    monthData: null, names: null, allNames: false, working: false
  };

  // ------------------------------------------------------------------ small helpers
  function $(id) { return document.getElementById(id); }
  function isAdmin() { return role === 'admin'; }
  function num(n) { return Number(n).toLocaleString('en-US').replace('-', '−'); }
  function button(attr, label, cls) { return '<button type="button" class="btn ' + (cls || '') + '" ' + attr + '>' + label + '</button>'; }
  function page(html) { $('page').innerHTML = html; }
  function api(path) { return Portal.api('GET', Portal.withCamp('/api/parcel/' + path)); }
  function meal() { return V.meals.find(function (m) { return m.id === S.meal; }) || V.meals[0]; }
  function cut(o, k) { return Object.prototype.hasOwnProperty.call(o || {}, k) ? o[k] : undefined; }
  function parcelText(n) {
    if (!n) return 'no order';
    var cats = Object.keys(n).filter(function (c) { return n[c]; });
    return cats.length ? num(Parcel.sum(n)) + ' (' + cats.map(function (c) { return c + ' ' + n[c]; }).join(', ') + ')' : '0';
  }

  // ------------------------------------------------------------------ data and the server
  var doc = {};
  var engine = window.GESBridge.create('parcel', {
    startsEmpty: true,
    getLive: function () { return doc; },
    applyLive: function () { /* the numbers are read from the server again, see load() */ },
    rerender: function () { load(); },
    events: { scan: function () { soon(); } }
  });
  var server = Page.steps('/api/parcel/', engine, { state: S, draw: function () { } });
  /** One step on the server, then the newest numbers. Resolves null if it was refused. */
  function step(path, body, done) {
    return server.step(Portal.withCamp(path), body, done).then(function (r) { return load().then(function () { return r; }); });
  }

  var asked = 0, scanTimer = null;
  /** Reads what this tab shows again. Only the newest answer counts. */
  function load() {
    var mine = ++asked;
    var day = api('day' + (S.day ? '?day=' + S.day : '')).then(function (v) { if (mine === asked) { V = v; if (!S.meal || !V.meals.some(function (m) { return m.id === S.meal; })) S.meal = mealNow(); } });
    var more = S.tab === 'month' ? api('month' + (S.month ? '?month=' + S.month : '')).then(function (d) { if (mine === asked) S.monthData = d; })
      : S.tab === 'names' ? api('names').then(function (d) { if (mine === asked) S.names = d; }) : null;
    return Promise.all([day, more]).then(function () { if (mine === asked) draw(); }, function (e) {
      if (e && e.status && e.status !== 401 && mine === asked) Portal.toast(e.message, 6000); // no connection: the bar shows it, and the next refresh tries again
    });
  }
  /** Scans can come many times a second at lunch. */
  function soon() { if (!scanTimer) scanTimer = setTimeout(function () { scanTimer = null; load(); }, SCAN_MS); }
  /** The meal served now, else the next one, else the last one of the day. */
  function mealNow() {
    var by = function (phase) { return V.meals.find(function (m) { return m.phase === phase; }); };
    return (by('now') || by('coming') || V.meals[V.meals.length - 1]).id;
  }

  engine.ready.then(function (r) {
    me = r.me; role = r.role; camp = r.camp;
    if (role === 'viewer') S.tab = 'compare';
    $('who').textContent = camp.name + ' · ' + (me.name || me.username) + ' · ' + Portal.roleLabel('parcel', role);
    return load().then(function () {
      if (!V) { tell('Parcel Orders could not be opened', 'The server did not answer. Please reload the page.'); return; }
      $('app').hidden = false;
      setInterval(function () { if (!document.hidden) load(); }, REFRESH_MS);
      window.addEventListener('focus', function () { load(); });
      window.addEventListener('beforeunload', function (e) { if (changedKeys().length) { e.preventDefault(); e.returnValue = ''; } });
    });
  });

  // ------------------------------------------------------------------ drawing
  function draw() {
    if (!V) return;
    drawTabs();
    var a = document.activeElement, at = a && a.dataset && a.dataset.f && $('page').contains(a) ? { f: a.dataset.f, start: a.selectionStart, end: a.selectionEnd } : null;
    var sheet = document.querySelector('.sheet'), left = sheet ? sheet.scrollLeft : 0;
    ({ order: drawOrder, compare: drawCompare, month: drawMonth, names: drawNames, halls: drawHalls })[S.tab]();
    sheet = document.querySelector('.sheet');
    if (sheet) sheet.scrollLeft = left;
    if (at) { // the person is typing: the cursor stays where it was
      var b = Array.from($('page').querySelectorAll('[data-f]')).find(function (x) { return x.dataset.f === at.f; });
      if (b) { b.focus({ preventScroll: true }); try { b.setSelectionRange(at.start, at.end); } catch (e) { /* not a text box */ } }
    }
  }
  function unlinkedNow() { var s = {}; V.meals.forEach(function (m) { m.other.unlinked.forEach(function (u) { s[Parcel.key(u.name)] = 1; }); }); return Object.keys(s).length; }
  /** Halls without a food category that people came in through today: {hall id: people} */
  function openHalls() { var s = {}; V.meals.forEach(function (m) { m.other.halls.forEach(function (h) { s[h.hall] = (s[h.hall] || 0) + h.n; }); }); return s; }
  function hallName(id) { var h = V.halls.find(function (x) { return x.id === id; }); return h ? h.label : id || 'an unknown hall'; }
  function drawTabs() {
    var below = V.meals.reduce(function (n, m) { return n + m.totals.below; }, 0);
    var tab = function (id, label, n, bad) { return '<button type="button" data-tab="' + id + '"' + (S.tab === id ? ' class="on" aria-current="page"' : '') + '>' + label + (n ? '<span class="n' + (bad ? ' bad' : '') + '">' + n + '</span>' : '') + '</button>'; };
    $('tabs').innerHTML = (role === 'viewer' ? '' : tab('order', 'Order')) + tab('compare', 'Compare', below, true) + tab('month', 'Month') + (isAdmin() ? tab('names', 'Company names', unlinkedNow()) + tab('halls', 'Halls', Object.keys(openHalls()).length) : '');
  }
  function toolbar(more) {
    return '<div class="bar"><div class="month">' + button('data-day="-1" aria-label="The day before"', '‹') + '<input type="date" id="day" aria-label="Day" value="' + V.day + '">' + button('data-day="1" aria-label="The next day"', '›') + '</div>' +
      (V.day === V.today ? '' : button('data-day="0"', 'Today')) +
      '<div class="pills" role="group" aria-label="Meal">' + V.meals.map(function (m) {
        var on = m.id === S.meal, note = { coming: 'not started', now: 'served now', over: 'over' }[m.phase];
        return '<button type="button" data-meal="' + esc(m.id) + '" aria-pressed="' + on + '"' + (on ? ' class="on"' : '') + '>' + esc(m.name) + (m.totals.below ? '<span class="n" title="Companies below zero">' + m.totals.below + '</span>' : '') +
          '<small>' + (m.from ? m.from + '–' + m.to + ' · ' : '') + note + '</small></button>';
      }).join('') + '</div><div class="push">' + (more || '') + (V.log.length ? button('data-do="log"', 'Changes') : '') + '</div></div>';
  }
  function noPeople() { return V.companies.length ? '' : '<div class="empty-page"><b>There are no companies yet</b>The companies come from Camp Management: people in beds of ' + esc(camp.name) + ' with a company.</div>'; }

  // ------------------------------------------------------------------ the order
  /** The companies that can be ordered for: the ones of the comparison, and for a day without kept people the ones of now. */
  function orderRows(m) {
    var rows = m.rows.slice(), seen = {};
    rows.forEach(function (r) { seen[r.key] = 1; });
    if (!m.campKnown) V.companies.forEach(function (c) { if (!seen[c.key]) rows.push({ key: c.key, name: c.name, camp: {}, campTotal: 0, entered: false, parcel: {}, parcelTotal: 0, why: '', by: '', at: null }); });
    return rows.sort(function (a, b) { return a.name.localeCompare(b.name, 'en', { numeric: true }); });
  }
  function orderCategories(rows) {
    var used = {};
    rows.forEach(function (r) { [r.camp, r.parcel].forEach(function (n) { Object.keys(n).forEach(function (c) { used[c] = 1; }); }); });
    var list = V.categories.filter(function (c) { return used[c]; }).concat(Object.keys(used).filter(function (c) { return V.categories.indexOf(c) < 0; }));
    return list.length ? list : V.categories;
  }
  /** What a box shows: typed, else saved (a saved order shows 0 where nobody takes a parcel), else empty. */
  function boxText(r, c) {
    var f = S.form[r.key], typed = f && cut(f.n, c);
    if (typed !== undefined) return typed;
    return r.entered ? (r.parcel[c] ? String(r.parcel[c]) : r.camp[c] ? '0' : '') : '';
  }
  /** The order of a row as it is on the screen: {n (null: no order), bad: not a whole number, over, why, changed} */
  function rowOrder(r, cats, known) {
    var n = {}, some = false, bad = false, f = S.form[r.key];
    cats.forEach(function (c) {
      var t = boxText(r, c).trim();
      if (t === '') return;
      some = true;
      if (!/^\d{1,4}$/.test(t) || Number(t) > Parcel.MAX_PARCELS) bad = true; else if (Number(t)) n[c] = Number(t);
    });
    var why = Parcel.tidy(f && f.why !== undefined ? f.why : r.why);
    var same = some === r.entered && JSON.stringify(Object.entries(n).sort()) === JSON.stringify(Object.entries(r.parcel).sort()) && why === (r.why || '');
    return { n: some ? n : null, bad: bad, over: known && some && !bad ? Parcel.overOrder(n, r.camp) : [], why: why, changed: !!f && !same };
  }
  function changedKeys() {
    if (!V || !Object.keys(S.form).length) return [];
    var m = meal(), rows = orderRows(m), cats = orderCategories(rows);
    return rows.filter(function (r) { var o = rowOrder(r, cats, m.campKnown); return o.changed || o.bad; }).map(function (r) { return r.key; });
  }
  function rowHtml(r, cats, known) {
    var o = rowOrder(r, cats, known), over = {}, f = S.form[r.key];
    o.over.forEach(function (x) { over[x.cat] = x; });
    var boxes = cats.map(function (c) {
      var people = r.camp[c] || 0, t = boxText(r, c), typed = f && cut(f.n, c) !== undefined;
      return '<td class="in"><span class="cell"><input class="q' + (people || !known ? '' : ' none') + (typed && o.changed ? ' changed' : '') + (over[c] || (t.trim() && !/^\d+$/.test(t.trim())) ? ' over' : '') + '" inputmode="numeric" maxlength="4" autocomplete="off" placeholder=" " data-f="q|' + esc(r.key) + '|' + esc(c) + '" data-key="' + esc(r.key) + '" data-cat="' + esc(c) + '" aria-label="' + esc(r.name + ', ' + c) + '" value="' + esc(t) + '"><small>' + (known && people ? 'of ' + num(people) : '') + '</small></span></td>';
    }).join('');
    var note = '';
    if (o.bad) note += '<span class="over-text">Enter whole numbers only</span>';
    if (o.over.length) note += '<span class="over-text">' + (over[''] ? 'More than the ' + num(over[''].camp) + ' people of this company' : o.over.map(function (x) { return 'More ' + esc(x.cat) + ' than the ' + num(x.camp) + ' in the camp'; }).join('; ')) + '</span>';
    if (o.over.length || o.why) note += '<input class="why' + (o.over.length && !Parcel.reasonOk(o.why) ? ' need' : '') + '" maxlength="' + Parcel.MAX_REASON + '" data-f="why|' + esc(r.key) + '" data-key="' + esc(r.key) + '" aria-label="' + esc('Reason, ' + r.name) + '" placeholder="Write the reason" value="' + esc(f && f.why !== undefined ? f.why : r.why) + '">';
    if (f && (f.was || null) !== (r.at || null)) note += '<span class="other">' + (r.entered ? esc(r.by) + ' saved ' + esc(parcelText(r.parcel)) : 'This order was taken out') + ' meanwhile</span>';
    else if (r.entered && !o.changed) note += '<small>' + esc(r.by) + ', ' + esc(when(r.at)) + '</small>';
    return '<td>' + esc(r.name) + '</td><td' + (known ? '>' + num(r.campTotal) : ' class="zero">?') + '</td>' + boxes + '<td class="strong' + (o.n ? '' : ' zero') + '">' + (o.n ? num(Parcel.sum(o.n)) : '–') + '</td><td class="text">' + note + '</td>';
  }
  function saveBar(rows, cats, known) {
    var n = 0, total = 0, entered = 0;
    rows.forEach(function (r) { var o = rowOrder(r, cats, known); if (o.changed || o.bad) n++; if (o.n) { entered++; total += Parcel.sum(o.n); } });
    return '<span><b>' + plural(total, 'parcel') + '</b> · ' + entered + ' of ' + plural(rows.length, 'company', 'companies') + ' entered</span>' +
      (n ? '<span class="saved">' + plural(n, 'change') + ' not saved</span>' + button('data-do="undo"', 'Undo') + button('data-do="save"', 'Save', 'ok') : '');
  }
  function drawOrder() {
    var m = meal(), problem = V.problem || (m.gone ? 'This meal is not in the settings of Dining Halls any more.' : ''), rows = orderRows(m), cats = orderCategories(rows);
    var none = noPeople();
    if (none) { page(toolbar() + none); return; }
    if (problem) { page(toolbar() + '<div class="state none"><b>' + esc(dayText(V.day)) + '</b><span>' + esc(problem) + ' Open <b>Compare</b> to see the orders.</span></div>'); return; }
    var copy = m.last && rows.some(function (r) { return !r.entered; }) ? button('data-do="copy"', 'Same as ' + esc(dayText(m.last.day).slice(0, 10))) : '';
    page(toolbar(copy) +
      (V.day < V.today ? '<div class="state submitted"><b>This day is over.</b><span>You can change it because you are an Admin. Every change is kept in the history.</span></div>' : '') +
      '<div class="sheet"><table class="grid order"><thead><tr><th>Company</th><th>In the camp</th>' + cats.map(function (c) { return '<th>' + esc(c) + '<small>parcels</small></th>'; }).join('') + '<th>Parcels</th><th class="text">Note</th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr data-row="' + esc(r.key) + '">' + rowHtml(r, cats, m.campKnown) + '</tr>'; }).join('') + '</tbody></table></div>' +
      '<div class="savebar" id="savebar">' + saveBar(rows, cats, m.campKnown) + '</div>' +
      '<p class="hint">Type the parcels only. Type 0 when a company takes none. “In the camp” comes from Camp Management (Food Categories).</p>');
  }
  /** After typing: only this row and the bottom bar are drawn again, and the cursor stays. */
  function typed(input) {
    var m = meal(), rows = orderRows(m), cats = orderCategories(rows), r = rows.find(function (x) { return x.key === input.dataset.key; });
    var f = S.form[r.key] || (S.form[r.key] = { n: {}, was: r.at || null });
    if (input.dataset.cat !== undefined) f.n[input.dataset.cat] = input.value; else f.why = input.value;
    var start = input.selectionStart, id = input.dataset.f, tr = input.closest('tr');
    tr.innerHTML = rowHtml(r, cats, m.campKnown);
    var again = Array.from(tr.querySelectorAll('[data-f]')).find(function (x) { return x.dataset.f === id; });
    if (again) { again.focus({ preventScroll: true }); again.setSelectionRange(start, start); }
    $('savebar').innerHTML = saveBar(rows, cats, m.campKnown);
  }
  function copyLast() {
    var m = meal(), n = 0, skipped = 0;
    orderRows(m).forEach(function (r) {
      var was = cut(m.last.orders, r.key);
      if (!was || r.entered || S.form[r.key]) { if (was) skipped++; return; }
      var f = { n: {}, was: null };
      Object.keys(r.camp).forEach(function (c) { f.n[c] = '0'; });
      Object.keys(was).forEach(function (c) { f.n[c] = String(was[c]); });
      S.form[r.key] = f; n++;
    });
    draw();
    Portal.toast(n ? plural(n, 'company', 'companies') + ' filled in from ' + dayText(m.last.day) + (skipped ? '. ' + skipped + ' already entered, left as they are' : '') + '. Check them, then press Save.' : 'Every company of that day is already entered.', 6000);
  }
  /** Saves what was typed. Resolves true when nothing is left unsaved. */
  function save() {
    var m = meal(), rows = orderRows(m), cats = orderCategories(rows), orders = [], stop = null;
    rows.forEach(function (r) {
      var o = rowOrder(r, cats, m.campKnown);
      if (!o.changed && !o.bad) return;
      if (!stop && o.bad) stop = { r: r, text: 'Enter whole numbers only.' };
      if (!stop && o.over.length && !Parcel.reasonOk(o.why)) stop = { r: r, text: 'The order is larger than the company. Write the reason next to it, then save again.', why: true };
      orders.push({ key: r.key, n: o.n, why: o.why, was: S.form[r.key].was });
    });
    if (stop) {
      return tell(stop.r.name, stop.text).then(function () {
        var b = Array.from($('page').querySelectorAll(stop.why ? 'input.why' : 'input.over')).find(function (x) { return x.dataset.key === stop.r.key; });
        if (b) b.focus();
        return false;
      });
    }
    if (!orders.length) { S.form = {}; draw(); return Promise.resolve(true); }
    return step('orders', { day: V.day, meal: m.id, orders: orders }, plural(orders.length, 'order') + ' saved').then(function (r) {
      if (r) { S.form = {}; draw(); return true; }
      // refused: what was typed stays, next to what is saved now
      orderRows(meal()).forEach(function (x) { if (S.form[x.key]) S.form[x.key].was = x.at || null; });
      draw();
      return false;
    });
  }
  /** Before leaving the meal that is shown. Resolves true when the page may change. */
  function leave() {
    var n = changedKeys().length;
    if (!n) { S.form = {}; return Promise.resolve(true); }
    return ask({ title: 'Save the order first?', html: '<p>' + plural(n, 'change') + ' of ' + esc(meal().name) + ', ' + esc(dayText(V.day)) + ' not saved yet.</p>', ok: ['Save', 'Do not save'], value: function (i) { return { save: i === 0 }; } }).then(function (a) {
      if (!a) return false;
      if (a.save) return save();
      S.form = {};
      return true;
    });
  }
  function go(change) { return leave().then(function (ok) { if (!ok) { draw(); return; } Object.assign(S, change); return load(); }); }

  // ------------------------------------------------------------------ the comparison
  function cell(n, cls) { return '<td class="' + (cls || '') + (n ? '' : ' zero') + '">' + (n === null ? '?' : num(n)) + '</td>'; }
  function reasonOf(r) { return r.why ? '<b>Reason:</b> ' + esc(r.why) : ''; }
  function noteOf(r) { return esc(Parcel.explain(r)) + ' ' + reasonOf(r); }
  /** A company: one line for all of it, then one for each food category. Categories of the same hall share "came in" and "left". */
  function companyRows(r, known) {
    var lines = [], texts = {}, unknown = '<td class="zero" title="No hall is chosen for this category">no hall</td>';
    r.parts.forEach(function (p) { p.lines.forEach(function (l, i) { lines.push({ p: p, l: l, first: i === 0 }); }); });
    Parcel.problems(r).forEach(function (b) { texts[b.name] = b.text; });
    var one = lines.length < 2 && !r.elsewhere, only = one && lines[0], span = one ? 1 : 1 + lines.length + (r.elsewhere ? 1 : 0);
    var minus = function (n) { return n !== null && n < 0 ? ' bad' : ''; };
    var name = '<td class="co' + (r.below ? ' bad' : '') + '" rowspan="' + span + '"><button type="button" class="name" data-company="' + esc(r.key) + '">' + esc(r.name) + '</button></td>';
    var h = '<tr class="first' + minus(r.left) + (r.over.length && !r.below ? ' warn' : '') + '">' + name + '<td class="cat">' + (only ? esc(only.l.cat) : 'All') + '</td>' + cell(known ? r.campTotal : null, 'strong') +
      (r.entered ? cell(r.parcelTotal, 'strong') : '<td class="zero" title="No order entered">–</td>') + (only && !only.p.hall && !r.dining ? unknown : cell(r.dining, 'strong')) + cell(r.left, 'left strong') +
      '<td class="text">' + (one || !r.parts.some(function (p) { return p.left < 0; }) ? noteOf(r) : reasonOf(r)) + '</td></tr>';
    if (one) return h;
    lines.forEach(function (x) {
      var p = x.p, share = p.lines.length > 1 ? ' rowspan="' + p.lines.length + '"' : '', both = share ? '<small>together</small>' : '';
      h += '<tr class="sub' + minus(p.left) + '"><td class="cat">' + esc(x.l.cat) + '</td>' + cell(known ? x.l.camp : null) + (r.entered ? cell(x.l.parcel) : '<td class="zero">–</td>');
      if (x.first) {
        h += (p.hall ? '<td' + share + (p.dining ? '' : ' class="zero"') + '>' + num(p.dining) + both + '</td><td' + share + ' class="left' + (p.left ? '' : ' zero') + '">' + (p.left === null ? '?' : num(p.left)) + both + '</td>'
          : unknown + (p.left === null ? '<td class="zero">?</td>' : cell(p.left, 'left'))) + '<td class="text"' + share + '>' + esc(texts[Parcel.partName(p)] || '') + '</td>';
      }
      h += '</tr>';
    });
    if (r.elsewhere) h += '<tr class="sub"><td class="cat">Other halls</td><td></td><td></td>' + cell(r.elsewhere) + '<td></td><td class="text">These halls have no food category</td></tr>';
    return h;
  }
  function drawCompare() {
    var m = meal(), t = m.totals, o = m.other, none = noPeople();
    if (none && !m.rows.length) { page(toolbar() + none); return; }
    var box = function (label, value, small, cls) { return '<div class="box ' + (cls || '') + '"><span>' + label + '</span><b>' + value + '</b><small>' + (small || '&nbsp;') + '</small></div>'; };
    var worst = function (r) { return r.parts.reduce(function (n, p) { return Math.min(n, p.left || 0); }, Math.min(r.left || 0, 0)); };
    var rows = m.rows.slice().sort(function (a, b) { return worst(a) - worst(b); }); // below zero first, the rest by name
    var people = !m.campKnown ? 'not kept for this meal' : m.kept ? (m.keptBy ? 'counted again by ' + esc(m.keptBy) : 'when the meal ended') : 'now';
    var h = toolbar(isAdmin() && m.phase === 'over' && !m.gone ? button('data-do="recount"', 'Use the camp of now') : '');
    h += '<div class="boxes">' + box('In the camp', m.campKnown ? num(t.camp) : '?', people) + box('Parcels ordered', num(t.parcel), t.entered + ' of ' + plural(m.rows.length, 'company', 'companies') + ' entered') +
      box('Came in', num(t.dining), m.phase === 'coming' ? 'not started yet' : m.phase === 'now' ? 'so far, live' : 'all halls') + box('Left', t.left === null ? '?' : num(t.left), 'camp − parcels − came in') +
      box('Below zero', num(t.below), t.below ? 'companies with a problem' : m.campKnown ? 'all companies are fine' : 'cannot be checked', t.below ? 'bad' : 'good') + '</div>';
    if (!m.campKnown) h += '<div class="state submitted"><b>Nothing is compared for this meal.</b><span>The people in the camp are kept from ' + (V.since ? esc(dayText(V.since)) : 'the day of the first order') + ' on.' + (isAdmin() && !m.gone ? ' “Use the camp of now” compares it with the people of today.' : '') + '</span></div>';
    h += '<div class="sheet"><table class="grid parts"><thead><tr><th>Company</th><th class="cat">Category</th><th>In the camp</th><th>Parcels</th><th>Came in</th><th>Left</th><th class="text">Note</th></tr></thead><tbody>' + rows.map(function (r) { return companyRows(r, m.campKnown); }).join('') +
      '</tbody><tfoot><tr><td>Total</td><td></td>' + cell(m.campKnown ? t.camp : null) + cell(t.parcel) + cell(t.dining) + cell(t.left) + '<td></td></tr></tfoot></table></div>';
    var notes = [];
    if (o.unlinked.length) notes.push('<span class="bad">' + num(o.unlinked.reduce(function (n, u) { return n + u.n; }, 0)) + ' came in with a company name that is not in Camp Management: ' + o.unlinked.map(function (u) { return esc(u.name) + ' (' + u.n + ')'; }).join(', ') + '. ' + (isAdmin() ? button('data-tab="names"', 'Link the names', 'sm') : 'An Admin can link the names.') + '</span>');
    if (o.halls.length) notes.push('<span class="bad">Came in through a hall without a food category: ' + o.halls.map(function (x) { return esc(hallName(x.hall)) + ' (' + num(x.n) + ')'; }).join(', ') + '. ' + (isAdmin() ? button('data-tab="halls"', 'Choose the category', 'sm') : 'An Admin can choose the category.') + '</span>');
    if (m.rows.length) notes.push('<span>The category of the people who came in is the hall of their card.' + sharedHalls() + '</span>');
    if (o.noCompany) notes.push('<span><b>' + num(o.noCompany) + '</b> came in with a card that has no company.</span>');
    if (o.campNone) notes.push('<span><b>' + num(o.campNone) + '</b> people in the camp have no company.</span>');
    if (o.own) notes.push('<span><b>' + num(o.own) + '</b> GES staff came in. GES is not compared, like on the Food Categories page.</span>');
    if (o.ignored) notes.push('<span><b>' + num(o.ignored) + '</b> came in from names that are never compared (chosen by an Admin).</span>');
    page(h + (notes.length ? '<div class="notes">' + notes.join('') + '</div>' : ''));
  }
  /** " Senior and Super Senior eat in the same hall, ..." */
  function sharedHalls() {
    var cats = {};
    V.halls.forEach(function (h) { cats[h.id] = h.cats; });
    return Parcel.groupCategories(cats, V.categories).list.filter(function (g) { return g.cats.length > 1; }).map(function (g) { return ' <b>' + esc(g.cats.join(' + ')) + '</b> eat in the same hall, so who came in and what is left are counted together.'; }).join('');
  }
  function logHtml(list, withName) {
    return '<ul class="log">' + list.map(function (x) {
      var m = V.meals.find(function (y) { return y.id === x.meal; });
      return '<li><b>' + esc((withName ? x.name + ', ' : '') + (m ? m.name : x.meal)) + '</b>: ' + esc(parcelText(x.from)) + ' → <b>' + esc(parcelText(x.to)) + '</b>' + (x.why ? '<br>Reason: ' + esc(x.why) : '') + '<small>' + esc(x.by) + ', ' + esc(when(x.at)) + '</small></li>';
    }).join('') + '</ul>';
  }
  function showCompany(key) {
    var m = meal(), r = m.rows.find(function (x) { return x.key === key; }), log = V.log.filter(function (x) { return x.meal === m.id && Parcel.key(x.name) === key; });
    ask({
      title: r.name, cancel: null, ok: 'Close', wide: true,
      html: '<p>' + esc(m.name + ', ' + dayText(V.day)) + '</p><div class="sheet"><table class="grid parts"><thead><tr><th>Company</th><th class="cat">Category</th><th>In the camp</th><th>Parcels</th><th>Came in</th><th>Left</th><th class="text">Note</th></tr></thead><tbody>' + companyRows(r, m.campKnown) + '</tbody></table></div>' +
        (log.length ? '<h3>Changes of this order</h3>' + logHtml(log) : '')
    });
  }
  function recount() {
    var m = meal();
    ask({ title: 'Use the camp of now?', ok: 'Use the camp of now', html: '<p>' + esc(m.name + ', ' + dayText(V.day)) + ' will be compared with the people who are in Camp Management now' + (m.kept ? ', instead of the ones kept on ' + esc(when(m.kept)) : '') + '.</p><p>Do this when Camp Management was corrected after the meal. It is written in the activity log.</p>' }).then(function (ok) {
      if (ok) step('recount', { day: V.day, meal: m.id }, 'Compared with the camp of now');
    });
  }

  // ------------------------------------------------------------------ the month
  /** The month of a company: all of it, then each food category. */
  function monthRows(c, meals) {
    var lines = [];
    c.parts.forEach(function (p) { p.lines.forEach(function (l, i) { lines.push({ p: p, l: l, first: i === 0 }); }); });
    var one = lines.length < 2 && !c.elsewhere, span = one ? 1 : 1 + lines.length + (c.elsewhere ? 1 : 0);
    var numbers = function (x, cls) { return meals.map(function (m) { return cell(x.meals[m.id] || 0, cls); }).join('') + cell(x.parcel, 'strong'); };
    var h = '<tr class="first"><td class="co" rowspan="' + span + '">' + esc(c.name) + '</td><td class="cat">' + (one && lines[0] ? esc(lines[0].l.cat) : 'All') + '</td>' + numbers(c, 'strong') + cell(c.dining, 'strong') + cell(c.below, 'strong' + (c.below ? ' minus' : '')) + '</tr>';
    if (one) return h;
    lines.forEach(function (x) {
      var p = x.p, share = p.lines.length > 1 ? ' rowspan="' + p.lines.length + '"' : '', both = share ? '<small>together</small>' : '';
      h += '<tr class="sub"><td class="cat">' + esc(x.l.cat) + '</td>' + numbers(x.l);
      if (x.first) h += (p.hall ? '<td' + share + (p.dining ? '' : ' class="zero"') + '>' + num(p.dining) + both + '</td>' : '<td class="zero">no hall</td>') + '<td' + share + ' class="' + (p.below ? 'minus' : 'zero') + '">' + num(p.below) + '</td>';
      h += '</tr>';
    });
    if (c.elsewhere) h += '<tr class="sub"><td class="cat">Other halls</td>' + meals.map(function () { return '<td></td>'; }).join('') + '<td></td>' + cell(c.elsewhere) + '<td></td></tr>';
    return h;
  }
  function drawMonth() {
    var d = S.monthData;
    if (!d) return;
    var sum = Parcel.month(d.list, d.categories), names = {};
    d.meals.forEach(function (m) { names[m.id] = m.name; });
    var meals = d.meals.filter(function (m) { return sum.companies.some(function (c) { return c.meals[m.id]; }); });
    var h = '<div class="bar"><div class="month">' + button('data-month="-1" aria-label="The month before"', '‹') + '<span>' + esc(Report.monthText(d.month)) + '</span>' + button('data-month="1" aria-label="The next month"' + (d.month >= d.today.slice(0, 7) ? ' disabled' : ''), '›') + '</div></div>';
    if (!sum.companies.length) { page(h + '<div class="empty-page"><b>Nothing in this month</b>There are no orders and nobody came in.</div>'); return; }
    var box = function (label, value, small, cls) { return '<div class="box ' + (cls || '') + '"><span>' + label + '</span><b>' + value + '</b><small>' + small + '</small></div>'; };
    h += '<div class="boxes">' + box('Parcels ordered', num(sum.totals.parcel), 'the whole month') + box('Came in', num(sum.totals.dining), 'companies of the camp') + box('Below zero', num(sum.totals.below), 'times, a company in a meal', sum.totals.below ? 'bad' : 'good') + '</div>';
    h += '<div class="sheet"><table class="grid parts"><thead><tr><th>Company</th><th class="cat">Category</th>' + meals.map(function (m) { return '<th>' + esc(m.name) + '<small>parcels</small></th>'; }).join('') + '<th>All parcels</th><th>Came in</th><th>Meals below zero</th></tr></thead><tbody>' + sum.companies.map(function (c) { return monthRows(c, meals); }).join('') +
      '</tbody><tfoot><tr><td>Total</td><td></td>' + meals.map(function (m) { return cell(sum.companies.reduce(function (n, c) { return n + (c.meals[m.id] || 0); }, 0)); }).join('') + cell(sum.totals.parcel) + cell(sum.totals.dining) + cell(sum.totals.below) + '</tr></tfoot></table></div>';
    if (sum.below.length) {
      h += '<h2 class="part">Below zero</h2><div class="sheet"><table class="grid"><thead><tr><th>Company</th><th class="cat">Category</th><th>Day</th><th>Meal</th><th>In the camp</th><th>Parcels</th><th>Came in</th><th>Left</th><th class="text">Note</th></tr></thead><tbody>' + sum.below.slice().reverse().map(function (x) {
        return Parcel.problems(x.row).map(function (b) {
          return '<tr class="bad"><td><button type="button" class="name" data-open="' + x.day + '" data-in="' + esc(x.meal) + '">' + esc(x.row.name) + '</button></td><td class="cat">' + esc(b.name || 'All') + '</td><td>' + esc(dayText(x.day)) + '</td><td>' + esc(names[x.meal] || x.meal) + '</td>' + cell(b.camp) + cell(b.parcel) + cell(b.dining) + cell(b.left, 'left') + '<td class="text">' + esc(b.text) + ' ' + reasonOf(x.row) + '</td></tr>';
        }).join('');
      }).join('') + '</tbody></table></div>';
    }
    page(h + '<p class="hint">Excel / PDF also has the parcels of every day.</p>');
  }

  // ------------------------------------------------------------------ company names (Admin)
  function drawNames() {
    var d = S.names;
    if (!d) return;
    var todo = d.names.filter(function (n) { return !n.same && !n.link; }), list = S.allNames ? d.names : todo;
    var option = function (value, label, on) { return '<option value="' + esc(value) + '"' + (on ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    page('<div class="card"><h2>Company names of Dining Halls</h2><p>A company must have the same name in Dining Halls and in Camp Management to be compared. When it is written differently, choose the company here once. It also corrects the days before.</p>' +
      '<div class="bar"><div class="pills" role="group" aria-label="Names"><button type="button" data-names=""' + (S.allNames ? '' : ' class="on"') + '>Not recognised (' + todo.length + ')</button><button type="button" data-names="1"' + (S.allNames ? ' class="on"' : '') + '>All names (' + d.names.length + ')</button></div></div>' +
      (list.length ? '<div class="sheet"><table class="grid names"><thead><tr><th>In Dining Halls</th><th>People</th><th>Came in<small>last 30 days</small></th><th class="text">In Camp Management</th></tr></thead><tbody>' + list.map(function (n) {
        var to = n.link ? n.link.to : null;
        return '<tr' + (n.same || n.link ? '' : ' class="warn"') + '><td>' + esc(n.name) + '</td>' + cell(n.people) + cell(n.entries) + '<td class="text"><select data-link="' + esc(n.name) + '" aria-label="' + esc('Company of ' + n.name) + '">' +
          option('-', n.same ? '✓ The same name' : 'Choose the company…', to === null) + d.companies.filter(function (c) { return !n.same || c.key !== n.key; }).map(function (c) { return option('=' + c.key, c.name, to === c.key); }).join('') +
          (to && !d.companies.some(function (c) { return c.key === to; }) ? option('=' + to, n.link.toName + ' (not in the camp now)', true) : '') + option('=', 'Never compare this name', to === '') + '</select></td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="empty-page"><b>Every name is recognised</b>There is nothing to do here.</div>') + '</div>');
  }

  // ------------------------------------------------------------------ halls (Admin)
  function drawHalls() {
    var open = openHalls(), cats = V.categories.filter(function (c) { return c !== Parcel.NOT_SET; }), list = V.halls.filter(function (h) { return !h.gone || open[h.id]; });
    var used = {};
    V.meals.forEach(function (m) { m.rows.forEach(function (r) { Object.keys(r.camp).forEach(function (c) { used[c] = 1; }); }); });
    var left = cats.filter(function (c) { return used[c] && !V.halls.some(function (h) { return !h.gone && h.cats.indexOf(c) >= 0; }); });
    page('<div class="card"><h2>Who eats in which hall</h2><p>A card works only in its own hall, so the hall tells the food category of the people who came in. Tick the categories of each hall. Several halls can have the same category. Categories that share a hall are counted together. It also corrects the days before.</p>' +
      (left.length ? '<div class="state submitted"><b>No hall yet: ' + esc(left.join(', ')) + '.</b><span>Nobody can see who came in of this category until a hall is ticked.</span></div>' : '') +
      (cats.length ? '<div class="sheet"><table class="grid halls"><thead><tr><th>Dining hall</th>' + cats.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '<th class="text">Note</th></tr></thead><tbody>' + list.map(function (h) {
        return '<tr' + (open[h.id] ? ' class="warn"' : '') + '><td>' + esc(h.label) + '</td>' + cats.map(function (c) {
          return '<td><label><input type="checkbox" data-hall="' + esc(h.id) + '" data-cat="' + esc(c) + '" aria-label="' + esc(h.label + ': ' + c) + '"' + (h.cats.indexOf(c) >= 0 ? ' checked' : '') + '></label></td>';
        }).join('') + '<td class="text">' + (open[h.id] ? num(open[h.id]) + ' came in on ' + esc(dayText(V.day)) + ', choose the category' : h.off ? 'Switched off in Dining Halls' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : noPeople()) + '</div>');
  }
  function saveHall(id, cat, on) {
    var h = V.halls.find(function (x) { return x.id === id; }), halls = {};
    halls[id] = V.categories.filter(function (c) { return c === cat ? on : h.cats.indexOf(c) >= 0; });
    step('halls', { halls: halls }, 'Saved').then(function () { draw(); });
  }

  // ------------------------------------------------------------------ Excel / PDF
  function askDownload() {
    if (changedKeys().length) { tell('Save the order first', 'Some parcels are not saved yet, so they would be missing in the file.'); return; }
    var month = S.tab === 'month' && S.monthData ? S.monthData.month : V.day.slice(0, 7), opt = function (v, label, on) { return '<label class="opt"><input type="radio" name="what" value="' + v + '"' + (on ? ' checked' : '') + '>' + esc(label) + '</label>'; };
    ask({
      title: 'Excel / PDF', ok: ['Excel', 'PDF'],
      html: '<div class="pick">' + opt('day', 'The day: ' + dayText(V.day) + ', every meal', S.tab !== 'month') + opt('month', 'The month: ' + Report.monthText(month), S.tab === 'month') + '</div>',
      value: function (i) { return { excel: i === 0, month: $('dlgBody').querySelector('input:checked').value === 'month' }; }
    }).then(function (a) { if (a) makeFile(a, month); });
  }
  function makeFile(a, month) {
    document.body.style.cursor = 'progress';
    var from = a.month ? api('month?month=' + month) : Promise.resolve(V), at = a.month ? month : V.day;
    Promise.all([from, a.excel ? Page.loadExcel() : null]).then(function (got) {
      var sections = (a.month ? Report.month : Report.day)(got[0], camp.name, !a.excel), note = 'Made by ' + (me.name || me.username) + ', ' + when(new Date().toISOString()), name = 'Parcel Orders ' + camp.name + ' ' + at;
      return Promise.resolve(a.excel ? window.GESTableFiles.excel(got[1], sections, note, 'brown').xlsx.writeBuffer() : window.GESTableFiles.pdf(sections, note, name, 'brown')).then(function (data) {
        // written in the activity log first: a file is never given without it
        return server.post(Portal.withCamp('download'), { format: a.excel ? 'Excel' : 'PDF', what: a.month ? 'month' : 'day', when: at }).then(function () {
          Page.download(name + (a.excel ? '.xlsx' : '.pdf'), data, a.excel ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf');
          Portal.toast('Downloaded: ' + name);
        });
      });
    }).catch(function (e) { if (e.status !== 401) tell('The file was not made', e.message || 'Please try again.'); }).then(function () { document.body.style.cursor = ''; });
  }

  // ------------------------------------------------------------------ clicks and typing
  var DO = {
    save: save, copy: copyLast, recount: recount, undo: function () { S.form = {}; draw(); },
    log: function () { ask({ title: 'Changes of ' + dayText(V.day), html: logHtml(V.log, true), ok: 'Close', cancel: null, wide: true }); }
  };
  function showTab(tab) { go({ tab: tab }).then(function () { window.scrollTo(0, 0); }); }
  $('tabs').onclick = function (e) { var b = e.target.closest('[data-tab]'); if (b && b.dataset.tab !== S.tab) showTab(b.dataset.tab); };
  $('download').onclick = askDownload;
  $('page').addEventListener('click', function (e) {
    var b = e.target.closest('button'), x = b && b.dataset;
    if (!b) return;
    if (x.do) DO[x.do]();
    else if (x.tab) showTab(x.tab);
    else if (x.meal) { if (x.meal !== S.meal) go({ meal: x.meal }); }
    else if (x.day) go({ day: x.day === '0' ? '' : Parcel.addDays(V.day, Number(x.day)), meal: x.day === '0' ? '' : S.meal });
    else if (x.month) go({ month: Parcel.addMonths(S.monthData.month, Number(x.month)) });
    else if (x.company) showCompany(x.company);
    else if (x.open) go({ tab: 'compare', day: x.open, meal: x.in });
    else if ('names' in x) { S.allNames = !!x.names; draw(); }
  });
  $('page').addEventListener('input', function (e) { if (e.target.matches('input.q,input.why')) typed(e.target); });
  $('page').addEventListener('change', function (e) {
    if (e.target.id === 'day') { if (Parcel.isDay(e.target.value)) go({ day: e.target.value }); else e.target.value = V.day; }
    if (e.target.dataset.hall) saveHall(e.target.dataset.hall, e.target.dataset.cat, e.target.checked);
    if (e.target.dataset.link) { var v = e.target.value; step('links', { links: [{ name: e.target.dataset.link, to: v === '-' ? null : v.slice(1) }] }, 'Saved'); }
  });
  $('page').addEventListener('keydown', function (e) { // Enter and the arrows go to the same box of the next company
    if (!e.target.matches('input.q') || ['Enter', 'ArrowDown', 'ArrowUp'].indexOf(e.key) < 0) return;
    e.preventDefault();
    var list = Array.from($('page').querySelectorAll('input.q')).filter(function (x) { return x.dataset.cat === e.target.dataset.cat; }), next = list[list.indexOf(e.target) + (e.key === 'ArrowUp' || e.shiftKey ? -1 : 1)];
    if (next) { next.focus(); next.select(); }
  });
})();
