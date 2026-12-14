/*
 * Parcel Orders - what goes into a downloaded file, as plain tables. /shared/table-files.js turns them into
 * Excel (with formulas) or PDF.
 *
 * A company has a line "All" and then one for each food category; the total at the end adds up the "All" lines.
 *   GESParcelReport.day(view, camp, pdf)    sections: one for each meal of the day   (view: GET /api/parcel/day)
 *   GESParcelReport.month(data, camp, pdf)  sections: totals, parcels by day, below zero   (data: GET /api/parcel/month)
 *     the last argument `pdf` is true for a PDF: its letters are Latin only, so a reason written in Arabic is
 *     only in the Excel file, and the PDF says so
 *   GESParcelReport.dayText(day)       "Tue 10 Mar 2026"
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../../src/domain/parcel'));
  else root.GESParcelReport = factory(root.GVCParcel);
})(typeof self !== 'undefined' ? self : this, function (Parcel) {
  'use strict';

  var RULE = 'Left = people in the camp - parcels - people who came in. Below zero needs attention. GES staff are not counted.';
  var fmtDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  var fmtMonth = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  function dayText(day) { return fmtDay.format(new Date(day + 'T00:00:00Z')).replace(',', ''); }
  function monthText(month) { return fmtMonth.format(new Date(month + '-01T00:00:00Z')); }

  function column(title, width, type) { return { title: title, width: width, type: type || 'int' }; }
  /** A total under a column, added up by Excel itself. */
  function total(rows, c) {
    var last = rows.length - 1; // the total row itself is added to the list later
    return { v: rows.reduce(function (n, r) { var x = r.cells[c]; return n + (Number(x !== null && typeof x === 'object' ? x.v : x) || 0); }, 0), f: function (at) { return 'SUM(' + at(0, c) + ':' + at(last, c) + ')'; } };
  }
  function totalRow(rows, columns) {
    return { kind: 'total', cells: columns.map(function (c, i) { return i === 0 ? 'Total' : c.type === 'text' ? null : total(rows, i); }) };
  }
  var ALL = 'All';
  function valueOf(x) { return Number(x !== null && typeof x === 'object' ? x.v : x) || 0; }
  /** The total of a table with "All" lines (the category is column 1): only those lines are added up. */
  function totalOfAll(rows, columns, empty) {
    var last = rows.length - 1;
    return { kind: 'total', cells: columns.map(function (c, i) {
      if (i === 0) return 'Total';
      if (c.type === 'text' || empty.indexOf(i) >= 0) return null;
      return { v: rows.reduce(function (n, r) { return n + (r.cells[1] === ALL ? valueOf(r.cells[i]) : 0); }, 0), f: function (at) { return 'SUMIF(' + at(0, 1) + ':' + at(last, 1) + ',"' + ALL + '",' + at(0, i) + ':' + at(last, i) + ')'; } };
    }) };
  }
  /** A number of an "All" line: the lines under it, from row `from` to `to`. */
  function under(v, from, to, c) { return to < from ? v : { v: v, f: function (at) { return 'SUM(' + at(from, c) + ':' + at(to, c) + ')'; } }; }
  function reasonOf(r, pdf) { return !r.why ? '' : pdf && /[^\u0000-\u00ff\u2013-\u201d]/.test(r.why) ? 'The reason is in the Excel file.' : 'Reason: ' + r.why; }
  function joined(a, b) { return [a, b].filter(Boolean).join(' '); }
  function otherLines(m) {
    var o = m.other, out = [];
    if (o.unlinked.length) out.push('Came in, company not recognised: ' + o.unlinked.map(function (u) { return u.name + ' ' + u.n; }).join(', ') + '.');
    if (o.halls.length) out.push('Came in through a hall without a food category: ' + o.halls.reduce(function (n, h) { return n + h.n; }, 0) + '.');
    if (o.noCompany) out.push('Came in with a card that has no company: ' + o.noCompany + '.');
    if (o.campNone) out.push('People in the camp without a company: ' + o.campNone + '.');
    return out;
  }

  // ------------------------------------------------------------------ one day
  /** The lines of a company; `at` is the row of its "All" line. Columns: company, category, camp, parcels, came in, left, note. */
  function companyRows(r, known, start, pdf) {
    var rows = [], texts = {}, next = start + 1;
    Parcel.problems(r).forEach(function (b) { texts[b.name] = b.text; });
    r.parts.forEach(function (p) {
      var first = next, last = next + p.lines.length - 1, name = Parcel.partName(p);
      p.lines.forEach(function (l, i) {
        var left = i || p.left === null ? null : { v: p.left, bad: p.left < 0, mark: p.left < 0, f: function (at) {
          var refs = function (c) { var out = []; for (var k = first; k <= last; k++) out.push(at(k, c)); return out; };
          return refs(2).join('+') + '-' + refs(3).join('-') + '-' + at(first, 4);
        } };
        rows.push({ kind: 'row', cells: [{ v: r.name }, l.cat, known ? l.camp : null, l.parcel, i ? 'with ' + p.lines[0].cat : p.hall ? p.dining : 'no hall', left, i ? '' : texts[name] || ''] });
        next++;
      });
    });
    if (r.elsewhere) rows.push({ kind: 'row', cells: [{ v: r.name }, 'Other halls', null, null, r.elsewhere, null, ''] });
    var end = start + rows.length, some = r.parts.some(function (p) { return p.left !== null && p.left < 0; });
    var all = r.left === null ? null : { v: r.left, bad: r.left < 0, mark: r.below, f: function (at) { return at(start, 2) + '-' + at(start, 3) + '-' + at(start, 4); } };
    return [{ kind: 'total', cells: [{ v: r.name }, ALL, known ? under(r.campTotal, start + 1, end, 2) : null, under(r.parcelTotal, start + 1, end, 3), under(r.dining, start + 1, end, 4), all, joined(some ? '' : Parcel.explain(r), reasonOf(r, pdf))] }].concat(rows);
  }
  function mealSection(view, m, camp, pdf) {
    var columns = [column('Company', 30, 'text'), column('Category', 17, 'text'), column('Camp', 9), column('Parcels', 10), column('Came in', 14), column('Left', 9), column('Note', 48, 'text')], rows = [];
    m.rows.forEach(function (r) { rows = rows.concat(companyRows(r, m.campKnown, rows.length, pdf)); });
    var lines = [camp + '   |   ' + dayText(view.day) + '   |   ' + m.name, RULE];
    if (!m.campKnown) lines.push('The people in the camp were not kept for this meal, so nothing is compared.');
    else if (m.kept) lines.push('People in the camp when the meal ended.');
    if (rows.length) rows.push(totalOfAll(rows, columns, m.campKnown ? [] : [2, 5]));
    return { name: m.name, title: 'Parcel Orders - ' + m.name, lines: lines.concat(otherLines(m)), columns: columns, rows: rows, filter: true };
  }
  function day(view, camp, pdf) { return view.meals.map(function (m) { return mealSection(view, m, camp, pdf); }); }

  // ------------------------------------------------------------------ one month
  function month(data, camp, pdf) {
    var sum = Parcel.month(data.list, data.categories), head = camp + '   |   ' + monthText(data.month), names = {}, out = [];
    data.meals.forEach(function (m) { names[m.id] = m.name; });
    var meals = data.meals.filter(function (m) { return sum.companies.some(function (c) { return c.meals[m.id]; }); });
    var all = meals.length + 2, columns = [column('Company', 30, 'text'), column('Category', 17, 'text')].concat(meals.map(function (m) { return column(m.name, 11); }), [column('All parcels', 12), column('Came in', 14), column('Meals below zero', 12)]), rows = [];
    var across = function (v, k) { return meals.length ? { v: v, f: function (at) { return 'SUM(' + at(k, 2) + ':' + at(k, all - 1) + ')'; } } : v; };
    var minus = function (n) { return { v: n, bad: n > 0, mark: n > 0 }; };
    sum.companies.forEach(function (c) {
      var start = rows.length, list = [], k = start + 1;
      c.parts.forEach(function (p) {
        p.lines.forEach(function (l, i) {
          list.push({ kind: 'row', cells: [{ v: c.name }, l.cat].concat(meals.map(function (m) { return l.meals[m.id] || 0; }), [across(l.parcel, k), i ? 'with ' + p.lines[0].cat : p.hall ? p.dining : 'no hall', i ? null : minus(p.below)]) });
          k++;
        });
      });
      if (c.elsewhere) list.push({ kind: 'row', cells: [{ v: c.name }, 'Other halls'].concat(meals.map(function () { return null; }), [null, c.elsewhere, null]) });
      var end = start + list.length;
      rows = rows.concat({ kind: 'total', cells: [{ v: c.name }, ALL].concat(meals.map(function (m, i) { return under(c.meals[m.id] || 0, start + 1, end, 2 + i); }), [across(c.parcel, start), under(c.dining, start + 1, end, all + 1), minus(c.below)]) }, list);
    });
    if (rows.length) rows.push(totalOfAll(rows, columns, []));
    out.push({ name: 'Month', title: 'Parcel Orders - ' + monthText(data.month), lines: [head, 'Parcels by meal and by food category, and the people who came in. Meals below zero: of the company, or of one of its categories.'], columns: columns, rows: rows, filter: true });

    var last = Number(Parcel.lastDayOf(data.month).slice(8)), days = [];
    for (var d = 1; d <= last; d++) days.push(data.month + '-' + (d < 10 ? '0' : '') + d);
    var dayColumns = [column('Company', 24, 'text')].concat(days.map(function (x) { return column(String(Number(x.slice(8))), 5); }), [column('Total', 8)]);
    var dayRows = sum.companies.filter(function (c) { return c.parcel; }).map(function (c, i) {
      return { kind: 'row', cells: [{ v: c.name }].concat(days.map(function (x) { return c.days[x] || null; }), [{ v: c.parcel, f: function (at) { return 'SUM(' + at(i, 1) + ':' + at(i, last) + ')'; } }]) };
    });
    if (dayRows.length) dayRows.push(totalRow(dayRows, dayColumns));
    out.push({ name: 'By day', title: 'Parcels by day - ' + monthText(data.month), lines: [head, 'All parcels of a day, every meal together.'], columns: dayColumns, rows: dayRows, fit: true });

    var bad = [];
    sum.below.forEach(function (x) {
      Parcel.problems(x.row).forEach(function (b) {
        bad.push({ kind: 'row', cells: [dayText(x.day), names[x.meal] || x.meal, { v: x.row.name }, b.name || ALL, b.camp, b.parcel, b.dining, { v: b.left, bad: true, mark: true }, joined(b.text, reasonOf(x.row, pdf))] });
      });
    });
    out.push({ name: 'Below zero', title: 'Below zero - ' + monthText(data.month), lines: [head, bad.length ? RULE : 'No company was below zero in this month.'],
      columns: [column('Day', 18, 'text'), column('Meal', 12, 'text'), column('Company', 30, 'text'), column('Category', 17, 'text'), column('Camp', 9), column('Parcels', 9), column('Came in', 9), column('Left', 9), column('Note', 50, 'text')], rows: bad });
    return out;
  }

  return { day: day, month: month, dayText: dayText, monthText: monthText };
});
