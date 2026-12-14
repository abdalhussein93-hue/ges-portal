/*
 * Parcel Orders - what goes into a downloaded file, as plain tables. /shared/table-files.js turns them into
 * Excel (with formulas) or PDF.
 *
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
  function totalRow(rows, columns, texts) {
    return { kind: 'total', cells: columns.map(function (c, i) { return i === 0 ? 'Total' : c.type === 'text' || (texts || []).indexOf(i) >= 0 ? null : total(rows, i); }) };
  }
  /** The categories that were ordered, in the order of Camp Management. */
  function usedCategories(list, categories) {
    var used = {};
    list.forEach(function (r) { Object.keys(r.parcel).forEach(function (c) { used[c] = true; }); });
    return categories.filter(function (c) { return used[c]; }).concat(Object.keys(used).filter(function (c) { return categories.indexOf(c) < 0; }));
  }
  function noteOf(r, pdf) {
    var why = !r.why ? '' : pdf && /[^\u0000-\u00ff\u2013-\u201d]/.test(r.why) ? 'The reason is in the Excel file.' : 'Reason: ' + r.why;
    return [Parcel.explain(r), why].filter(Boolean).join(' ');
  }
  function otherLines(m) {
    var o = m.other, out = [];
    if (o.unlinked.length) out.push('Came in, company not recognised: ' + o.unlinked.map(function (u) { return u.name + ' ' + u.n; }).join(', ') + '.');
    if (o.noCompany) out.push('Came in with a card that has no company: ' + o.noCompany + '.');
    if (o.campNone) out.push('People in the camp without a company: ' + o.campNone + '.');
    return out;
  }

  // ------------------------------------------------------------------ one day
  function mealSection(view, m, camp, pdf) {
    var cats = usedCategories(m.rows, view.categories), before = cats.length + 2; // the column of all parcels
    var columns = [column('Company', 30, 'text'), column('Camp', 9)].concat(cats.map(function (c) { return column(c, 10); }), [column('Parcels', 10), column('Came in', 10), column('Left', 9), column('Note', 44, 'text')]);
    var rows = m.rows.map(function (r, i) {
      var left = r.left === null ? null : { v: r.left, bad: r.left < 0, mark: r.left < 0, f: function (at) { return at(i, 1) + '-' + at(i, before) + '-' + at(i, before + 1); } };
      return { kind: 'row', cells: [{ v: r.name }, m.campKnown ? r.campTotal : null].concat(cats.map(function (c) { return r.parcel[c] || 0; }), [
        cats.length ? { v: r.parcelTotal, f: function (at) { return 'SUM(' + at(i, 2) + ':' + at(i, before - 1) + ')'; } } : r.parcelTotal,
        r.dining, left, noteOf(r, pdf)]) };
    });
    var lines = [camp + '   |   ' + dayText(view.day) + '   |   ' + m.name, RULE];
    if (!m.campKnown) lines.push('The people in the camp were not kept for this meal, so nothing is compared.');
    else if (m.kept) lines.push('People in the camp when the meal ended.');
    if (rows.length) rows.push(totalRow(rows, columns, m.campKnown ? [] : [1, before + 2]));
    return { name: m.name, title: 'Parcel Orders - ' + m.name, lines: lines.concat(otherLines(m)), columns: columns, rows: rows, fit: true };
  }
  function day(view, camp, pdf) { return view.meals.map(function (m) { return mealSection(view, m, camp, pdf); }); }

  // ------------------------------------------------------------------ one month
  function month(data, camp, pdf) {
    var sum = Parcel.month(data.list), head = camp + '   |   ' + monthText(data.month), names = {}, out = [];
    data.meals.forEach(function (m) { names[m.id] = m.name; });
    var meals = data.meals.filter(function (m) { return sum.companies.some(function (c) { return c.meals[m.id]; }); });
    var cats = usedCategories(sum.companies.map(function (c) { return { parcel: c.cats }; }), data.categories);

    var columns = [column('Company', 30, 'text')].concat(meals.map(function (m) { return column(m.name, 11); }), [column('All parcels', 12)], cats.map(function (c) { return column(c, 11); }), [column('Came in', 11), column('Meals below zero', 12)]);
    var rows = sum.companies.map(function (c, i) {
      return { kind: 'row', cells: [{ v: c.name }].concat(meals.map(function (m) { return c.meals[m.id] || 0; }), [
        meals.length ? { v: c.parcel, f: function (at) { return 'SUM(' + at(i, 1) + ':' + at(i, meals.length) + ')'; } } : c.parcel],
      cats.map(function (k) { return c.cats[k] || 0; }), [c.dining, { v: c.below, bad: c.below > 0, mark: c.below > 0 }]) };
    });
    if (rows.length) rows.push(totalRow(rows, columns));
    out.push({ name: 'Month', title: 'Parcel Orders - ' + monthText(data.month), lines: [head, 'Parcels by meal and by food category, and the people who came in.'], columns: columns, rows: rows, fit: true });

    var last = Number(Parcel.lastDayOf(data.month).slice(8)), days = [];
    for (var d = 1; d <= last; d++) days.push(data.month + '-' + (d < 10 ? '0' : '') + d);
    var dayColumns = [column('Company', 24, 'text')].concat(days.map(function (x) { return column(String(Number(x.slice(8))), 5); }), [column('Total', 8)]);
    var dayRows = sum.companies.filter(function (c) { return c.parcel; }).map(function (c, i) {
      return { kind: 'row', cells: [{ v: c.name }].concat(days.map(function (x) { return c.days[x] || null; }), [{ v: c.parcel, f: function (at) { return 'SUM(' + at(i, 1) + ':' + at(i, last) + ')'; } }]) };
    });
    if (dayRows.length) dayRows.push(totalRow(dayRows, dayColumns));
    out.push({ name: 'By day', title: 'Parcels by day - ' + monthText(data.month), lines: [head, 'All parcels of a day, every meal together.'], columns: dayColumns, rows: dayRows, fit: true });

    var bad = sum.below.map(function (x) {
      var r = x.row;
      return { kind: 'row', cells: [dayText(x.day), names[x.meal] || x.meal, { v: r.name }, r.campTotal, r.parcelTotal, r.dining, { v: r.left, bad: true, mark: true }, noteOf(r, pdf)] };
    });
    out.push({ name: 'Below zero', title: 'Below zero - ' + monthText(data.month), lines: [head, bad.length ? RULE : 'No company was below zero in this month.'],
      columns: [column('Day', 18, 'text'), column('Meal', 12, 'text'), column('Company', 30, 'text'), column('Camp', 9), column('Parcels', 9), column('Came in', 9), column('Left', 9), column('Note', 50, 'text')], rows: bad });
    return out;
  }

  return { day: day, month: month, dayText: dayText, monthText: monthText };
});
