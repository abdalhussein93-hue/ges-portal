/*
 * Menu Costing - what goes into a downloaded file, as plain tables. /shared/table-files.js turns them
 * into Excel or PDF, so both always show the same numbers as the page.
 *
 *   GESCostReport.make({doc, sources, calc, day}, choice) -> {sections, left}
 *     choice: {what: ['cost', ...], menus: [ids], weeks: [starts], recipe: id or null}
 *     left:   names of weeks without an approved menu, which are not in the file
 *
 * A section: {name, title, lines: [text under the title], columns, rows, filter?, fit?}
 *   columns: {title, width (letters), type: 'text' | 'money' | 'price' | 'qty' | 'int'}
 *   rows:    {kind: 'row' | 'band' | 'total', cells}   band: a coloured line over the columns
 *   cell:    null, a text, a number, or {v, f?, mark?, sub?, bad?}
 *            f(at): the Excel formula of a total, at(row, column) gives a cell's address; rows and columns from 0
 *            mark: not complete; bad: over the budget
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../../src/domain/menu'), require('../../../src/domain/menu-cost'));
  else root.GESCostReport = factory(root.GVCMenu, root.GVCMenuCost);
})(typeof self !== 'undefined' ? self : this, function (Menu, Cost) {
  'use strict';

  /** Everything that can be downloaded, in the order of the file. */
  var WHAT = [
    { id: 'cost', name: 'Menu cost', text: 'each week, dish by dish' },
    { id: 'summary', name: 'Summary', text: 'one line for each menu and week, with the budget' },
    { id: 'recipes', name: 'Recipes', text: 'with their materials and costs' },
    { id: 'materials', name: 'Materials & prices', text: 'and where each price comes from' },
    { id: 'dishes', name: 'Dishes', text: 'recipe, cost and percentages' }
  ];
  var GAPS = 'Marked cells have no full cost yet (a recipe or a price is missing), so the real cost is higher.';

  function money(n) { return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
  function col(title, width, type) { return { title: title, width: width, type: type || 'text' }; }
  function pricesOf(day) { return 'Prices of ' + Menu.dateText(day, true); }
  function sumOf(rows, from, to, c) { var n = 0; for (var i = from; i <= to; i++) { var x = rows[i].cells[c]; n += (x && typeof x === 'object' ? x.v : x) || 0; } return n; }

  /** One week of a menu: two columns for each day, the dish and what it costs per person. */
  function weekSection(data, menu, start, rows) {
    var s = Cost.weekSummary(data.doc, data.sources.budget, data.calc, menu.id, rows, start), week = s.week, out = [], heads = [];
    var line = function (label, kind, cell) {
      var cells = [label];
      week.days.forEach(function (d, i) { cells.push(null, d.dishes ? cell(d, i) : null); });
      out.push({ kind: kind, cells: cells });
      return out.length - 1;
    };
    Menu.meals(rows).forEach(function (meal) {
      var from = out.length + 1, to = out.length + meal.rows.length, cells = [meal.name.toUpperCase()];
      heads.push(out.length);
      out.push({ kind: 'band', cells: cells });
      meal.rows.forEach(function (r) {
        var line = [menu.labels ? r.label : ''];
        r.d.forEach(function (c, i) {
          if (!c || c === Menu.JOIN) { line.push(null, null); return; }
          var x = data.calc.dish(c, week.days[i].date), part = data.calc.share(menu.id, c), gap = !x.known;
          line.push({ v: Menu.dishName(data.sources.dishes, c), sub: part < 1 ? Math.round(part * 100) + '%' : '', mark: gap }, { v: gap && !x.cost ? null : x.cost * part, mark: gap });
        });
        out.push({ kind: 'row', cells: line });
      });
      week.days.forEach(function (d, i) {
        var c = 2 + 2 * i;
        cells.push(null, d.dishes ? { v: sumOf(out, from, to, c), f: function (at) { return 'SUM(' + at(from, c) + ':' + at(to, c) + ')'; } } : null);
      });
    });
    var per = line('PER PERSON', 'total', function (d, i) {
      return { v: d.cost, mark: d.unknown.length > 0, f: function (at) { return heads.map(function (h) { return at(h, 2 + 2 * i); }).join('+'); } };
    });
    var budget = line('BUDGET', 'total', function (d, i) { return s.target[i] || null; });
    line('DIFFERENCE', 'total', function (d, i) {
      return s.target[i] ? { v: s.target[i] - d.cost, bad: s.target[i] < d.cost, f: function (at) { return at(budget, 2 + 2 * i) + '-' + at(per, 2 + 2 * i); } } : null;
    });
    var people = line('PEOPLE', 'total', function (d, i) { return s.people[i].n === null ? null : { v: s.people[i].n, type: 'int' }; });
    line('THE DAY, AED', 'total', function (d, i) {
      return s.people[i].n === null ? null : { v: d.cost * s.people[i].n, type: 'int', f: function (at) { return at(per, 2 + 2 * i) + '*' + at(people, 2 + 2 * i); } };
    });
    var columns = [col('', menu.labels ? 18 : 13)];
    week.days.forEach(function (d, i) { columns.push(col(Menu.DAYS[i].slice(0, 3).toUpperCase() + ' ' + Menu.dateText(d.date), 18), col('AED', 8, 'money')); });
    var late = s.people.filter(function (p) { return p.from; })[0];
    return {
      name: menu.name + ' ' + Menu.dateText(start), title: menu.name + ' menu cost, ' + Menu.weekText(start), fit: true, columns: columns, rows: out,
      lines: ['Cost per person a day: ' + (week.gaps ? 'at least ' : '') + money(week.average) + ' AED' + (s.limit ? '   |   Budget: ' + money(s.limit) + '   |   Difference: ' + money(s.limit - week.average) : '') +
        (s.counted ? '   |   The whole week: ' + Math.round(s.total).toLocaleString('en-US') + ' AED' : ''),
        'Each dish: AED per person with the price of that day. A % means that only this part of the people take it.' + (week.gaps ? ' ' + GAPS : '') + (late ? ' Days without people in the Budget use the last count before them.' : '')]
    };
  }

  function summarySection(data, list) {
    var rows = list.map(function (x) {
      var s = Cost.weekSummary(data.doc, data.sources.budget, data.calc, x.menu.id, x.rows, x.start);
      return { kind: 'row', cells: [x.menu.name, Menu.weekText(x.start), { v: s.week.average, mark: s.week.gaps > 0 }, s.limit || null, s.limit ? { v: s.limit - s.week.average, bad: s.over } : null,
        s.week.dishes, { v: s.week.gaps, mark: s.week.gaps > 0 }, s.counted ? { v: s.total, type: 'int' } : null, s.counted && s.allowed ? { v: s.allowed, type: 'int' } : null] };
    });
    var last = rows.length - 1, sum = function (c) { return { v: sumOf(rows, 0, last, c), type: 'int', f: function (at) { return 'SUM(' + at(0, c) + ':' + at(last, c) + ')'; } }; };
    if (last > 0) rows.push({ kind: 'total', cells: ['TOTAL', null, null, null, null, null, null, sum(7), sum(8)] });
    var noPeople = list.length && rows.some(function (r) { return r.kind === 'row' && r.cells[7] === null; });
    return {
      name: 'Summary', title: 'Menu cost summary', rows: rows,
      lines: ['AED per person a day, average of each week, with the price of each day.', rows.some(function (r) { return r.cells[6] && r.cells[6].v; }) ? GAPS : '', noPeople ? 'A week without a total has no number of people yet, and is not in the total.' : ''].filter(Boolean),
      columns: [col('Menu', 12), col('Week', 28), col('Per person a day', 15, 'money'), col('Budget', 12, 'money'), col('Difference', 12, 'money'), col('Lines', 9, 'int'), col('Without full cost', 15, 'int'), col('The week, AED', 15, 'int'), col('Budget, AED', 15, 'int')]
    };
  }

  function recipesOf(data, only) {
    return Object.keys(data.doc.recipes || {}).filter(function (id) { var r = data.doc.recipes[id]; return only ? id === only : r.lines && !r.off; })
      .map(function (id) { return { id: id, r: data.doc.recipes[id] }; }).filter(function (x) { return x.r.lines; })
      .sort(function (a, b) { return a.r.name < b.r.name ? -1 : 1; });
  }
  function recipeSections(data, only) {
    var list = recipesOf(data, only), materials = [], all = [];
    list.forEach(function (x) {
      var c = data.calc.recipe(x.r, data.day), first = materials.length + 1, last = materials.length + c.lines.length;
      all.push({ kind: 'row', cells: [x.r.name, x.r.yield, c.lines.length, { v: c.cost, mark: c.missing.length > 0 }, { v: c.cost * x.r.yield, mark: c.missing.length > 0 }, c.missing.join(', '), x.r.approved ? x.r.approved.by : '', x.r.approved ? x.r.approved.at.slice(0, 10) : ''] });
      materials.push({ kind: 'band', cells: [x.r.name, 'For ' + plural(x.r.yield, 'person', 'people') + ': ' + money(c.cost) + ' AED per person', null, null, null, { v: c.cost * x.r.yield, f: c.lines.length ? function (at) { return 'SUM(' + at(first, 5) + ':' + at(last, 5) + ')'; } : null }, null] });
      c.lines.forEach(function (l) {
        var row = materials.length;
        materials.push({ kind: 'row', cells: [x.r.name, l.name, l.q, l.u, l.from === 'none' ? { v: null, mark: true } : l.price,
          l.from === 'none' ? { v: null, mark: true } : { v: l.cost, f: function (at) { return at(row, 2) + '*' + at(row, 4); } }, { v: { daily: 'Daily Costing', own: 'Typed price', none: 'No price' }[l.from], mark: l.from === 'none' }] });
      });
    });
    var detail = {
      name: only ? 'Recipe' : 'Recipe materials', title: only && list.length ? 'Recipe: ' + list[0].r.name : 'Recipes with their materials', lines: [pricesOf(data.day) + ', in AED.'], rows: materials,
      columns: [col('Recipe', 30), col('Material', 34), col('Quantity', 11, 'qty'), col('Unit', 13), col('Price of a unit', 14, 'price'), col('Cost', 13, 'money'), col('Price from', 15)]
    };
    if (only) return [detail];
    return [{
      name: 'Recipes', title: 'Recipes', filter: true, lines: [plural(list.length, 'approved recipe') + '. ' + pricesOf(data.day) + ', in AED.'], rows: all,
      columns: [col('Recipe', 32), col('For people', 11, 'int'), col('Materials', 10, 'int'), col('Per person', 12, 'money'), col('Whole recipe', 14, 'money'), col('No price for', 26), col('Approved by', 18), col('On', 12)]
    }, detail];
  }

  function materialsSection(data) {
    var rows = Cost.materialList(data.doc, data.calc, data.day).map(function (m) {
      var link = m.price.from === 'daily' ? m.v.link : null, item = link ? data.calc.items.get(link.item) : null, none = m.price.from === 'none';
      return { kind: 'row', cells: [m.name, m.used, m.v.unit, none ? { v: null, mark: m.used > 0 } : m.price.price, { v: { daily: 'Daily Costing', own: 'Typed price', none: 'No price' }[m.price.from], mark: none && m.used > 0 },
        item ? item.desc : '', item ? item.pack : '', item ? Cost.itemPrice(item, data.day) : null, link ? link.size : null] };
    });
    return {
      name: 'Materials', title: 'Materials and prices', filter: true, lines: [pricesOf(data.day) + ', in AED. Pack price / units in it = price of a unit.'], rows: rows,
      columns: [col('Material', 32), col('In recipes', 10, 'int'), col('Unit', 10), col('Price of a unit', 14, 'price'), col('Price from', 14), col('Item in Daily Costing', 34), col('Pack', 20), col('Pack price', 11, 'price'), col('Units in it', 10, 'qty')]
    };
  }

  function dishesSection(data) {
    var rows = Cost.dishList(data.calc, data.sources, data.day).map(function (d) {
      var recipe = d.how === 'none' ? 'No recipe' : d.recipes.length ? d.recipes.map(function (r) { return data.doc.recipes[r].name; }).join(' + ') : 'No cost of its own';
      return { kind: 'row', cells: [d.name, { v: recipe, mark: d.how === 'none' || d.empty }, d.how === 'none' ? { v: null, mark: true } : { v: d.cost, mark: !d.known }]
        .concat(Menu.MENUS.map(function (m) { return d.on[m.id] ? { v: Math.round(data.calc.share(m.id, d.id) * 100), type: 'int' } : null; }), [d.n, d.empty ? 'Empty recipe' : d.missing.join(', ')]) };
    });
    return {
      name: 'Dishes', title: 'Dishes and their recipes', filter: true, rows: rows,
      lines: ['Dishes of this week and the coming weeks. ' + pricesOf(data.day) + ', AED for one person who takes the dish.', 'Under each menu: how many of 100 people take the dish. Empty: the dish is not on that menu.'],
      columns: [col('Dish', 34), col('Recipe', 34), col('Per person', 11, 'money')].concat(Menu.MENUS.map(function (m) { return col(m.name + ' %', 10, 'int'); }), [col('Times', 8, 'int'), col('No price for', 26)])
    };
  }

  function make(data, choice) {
    var list = [], left = [], sections = [], has = function (w) { return choice.what.indexOf(w) >= 0; };
    if (has('cost') || has('summary')) {
      choice.menus.forEach(function (id) {
        choice.weeks.forEach(function (start) {
          var menu = Menu.menuOf(id), w = data.sources.weeks[Menu.weekKey(id, start)];
          if (w && w.rows) list.push({ menu: menu, start: start, rows: w.rows }); else left.push(menu.name + ' ' + Menu.weekText(start));
        });
      });
    }
    if (has('summary') && list.length) sections.push(summarySection(data, list));
    if (has('cost')) list.forEach(function (x) { sections.push(weekSection(data, x.menu, x.start, x.rows)); });
    if (has('recipes')) sections = sections.concat(recipeSections(data, choice.recipe));
    if (has('materials')) sections.push(materialsSection(data));
    if (has('dishes')) sections.push(dishesSection(data));
    return { sections: sections, left: left };
  }

  return { make: make, WHAT: WHAT };
});
