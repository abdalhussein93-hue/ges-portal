/*
 * Menu - PDF files ready to print (A4 sideways), drawn with /shared/pdf-file.js.
 *
 *   GESMenuPdf.write(weeks) -> Uint8Array      weeks: [{menu, start, rows}] with text rows
 *
 * Each week starts on a new page; a meal is never cut in two unless it is longer than a page; the letters are as large as
 * the page allows.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../../src/domain/menu'), require('../../shared/pdf-file'));
  else root.GESMenuPdf = factory(root.GVCMenu, root.GESPdf);
})(typeof self !== 'undefined' ? self : this, function (Menu, Pdf) {
  'use strict';

  var COMPANY = 'GLOBAL EMIRATES SERVICES CO. LLC';
  var W = Pdf.W, H = Pdf.H, Page = Pdf.Page, widthOf = Pdf.widthOf, wrap = Pdf.wrap;
  var MARGIN = 22, FOOTER = 14;
  var HEAD = 22 + 18 + 26; // company, title, days
  var SIZES = [9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6], COMFORT = 7; // below COMFORT only when one line would not fit
  var NAVY = '0.090 0.212 0.365', BLUE = '0.267 0.447 0.769', PALE = '0.898 0.922 0.945', SOFT = '0.961 0.969 0.980', INK = '0.10 0.13 0.19', WHITE = '1 1 1';

  /** Heights of the lines of one meal, when written in this size. */
  function measure(meal, menu, size, grid) {
    var line = size * 1.15, pad = 3.4;
    var cells = meal.rows.map(function (r) { return r.d.map(function (c) { return c && c !== Menu.JOIN ? wrap(c, size, true, grid.day - 5) : []; }); });
    var labels = meal.rows.map(function (r) { return menu.labels && r.label ? wrap(r.label, size * 0.88, true, grid.label - 5) : []; });
    var spans = [];
    for (var d = 0; d < 7; d++) spans.push(Menu.daySpans(meal.rows, d));
    var labelSpans = Menu.labelSpans(meal.rows);
    var heights = meal.rows.map(function (r, i) {
      var most = 1;
      for (var k = 0; k < 7; k++) if (spans[k][i] === 1) most = Math.max(most, cells[i][k].length);
      if (labelSpans[i] === 1) most = Math.max(most, labels[i].length * 0.88);
      return most * line + pad;
    });
    // joined cells need enough lines under them too
    for (var i = 0; i < meal.rows.length; i++) {
      for (var j = 0; j < 7; j++) {
        if (spans[j][i] < 2) continue;
        var have = heights.slice(i, i + spans[j][i]).reduce(function (a, b) { return a + b; }, 0);
        heights[i] += Math.max(0, cells[i][j].length * line + pad - have);
      }
    }
    var band = size * 1.15 + 5;
    return { meal: meal, cells: cells, labels: labels, spans: spans, labelSpans: labelSpans, heights: heights, band: band, size: size, height: heights.reduce(function (a, b) { return a + b; }, band) };
  }
  /** A meal longer than a page is continued on the next one (joined cells are written again there). */
  function split(meal, room, again) {
    var parts = [], rows = [], used = 0, band = again(meal).band;
    meal.rows.forEach(function (r, i) {
      var h = again({ rows: [r] }).heights[0];
      if (rows.length && band + used + h > room) {
        parts.push(rows); used = 0;
        var above = meal.rows.slice(0, i);
        rows = [Object.assign({}, r, { d: r.d.map(function (c, d) { return c === Menu.JOIN ? (above.filter(function (x) { return x.d[d] !== Menu.JOIN; }).pop() || { d: [] }).d[d] || '' : c; }) })];
      } else rows.push(r);
      used += h;
    });
    parts.push(rows);
    return parts.map(function (p, i) { return { id: meal.id, name: meal.name + (i ? ' (continued)' : ''), rows: p }; });
  }

  /** The pages of one week in this size: [[measured meals], ...] */
  function layout(week, menu, size, grid) {
    var room = H - 2 * MARGIN - FOOTER - HEAD, pages = [[]], used = 0;
    var again = function (meal) { return measure(meal, menu, size, grid); };
    Menu.meals(week.rows).forEach(function (meal) {
      var one = again(meal);
      (one.height > room ? split(meal, room, again).map(again) : [one]).forEach(function (m) {
        if (used && used + m.height > room) { pages.push([]); used = 0; }
        pages[pages.length - 1].push(m);
        used += m.height;
      });
    });
    return pages;
  }
  /** The largest letters that need the fewest pages. */
  function bestLayout(week, menu, grid) {
    var tries = SIZES.map(function (s) { return { size: s, pages: layout(week, menu, s, grid) }; });
    var fewest = Math.min.apply(null, tries.filter(function (t) { return t.size >= COMFORT; }).map(function (t) { return t.pages.length; }));
    return tries.find(function (t) { return t.pages.length <= fewest; }).pages;
  }

  function drawHead(page, week, menu, grid) {
    var full = W - 2 * MARGIN, y = MARGIN, title = menu.name + ' menu   |   ' + Menu.monthName(Menu.monthOf(week.start)) + '   |   Week ' + Menu.weekNumber(week.start) + '   |   ' + Menu.weekText(week.start);
    page.box(MARGIN, y, full, 40, NAVY);
    page.middle([COMPANY], MARGIN, y, full, 22, 13, WHITE, true);
    page.middle([title.toUpperCase()], MARGIN, y + 21, full, 16, 9.5, WHITE, true);
    y += 40;
    page.box(MARGIN, y, full, 26, PALE);
    if (grid.label) page.frame(MARGIN, y, grid.label, 26);
    for (var i = 0; i < 7; i++) {
      var x = MARGIN + grid.label + i * grid.day;
      page.middle([Menu.DAYS[i].toUpperCase()], x, y + 2, grid.day, 12, 8.5, NAVY, true);
      page.middle([Menu.dateText(Menu.addDays(week.start, i), true)], x, y + 13, grid.day, 11, 7.5, INK, false);
      page.frame(x, y, grid.day, 26);
    }
    return y + 26;
  }
  function drawMeal(page, m, y, grid) {
    page.box(MARGIN, y, W - 2 * MARGIN, m.band, BLUE);
    page.middle([m.meal.name.toUpperCase()], MARGIN, y, W - 2 * MARGIN, m.band, m.size + 0.5, WHITE, true);
    y += m.band;
    var cell = function (i, span, lines, x, w, size, color, back) {
      if (!span) return;
      var top = m.heights.slice(0, i).reduce(function (a, b) { return a + b; }, y), h = m.heights.slice(i, i + span).reduce(function (a, b) { return a + b; }, 0);
      if (back) page.box(x, top, w, h, back);
      page.middle(lines, x, top, w, h, size, color, true);
      page.frame(x, top, w, h);
    };
    m.meal.rows.forEach(function (r, i) {
      var main = Menu.cuisineOf(Menu.mainOf(r)), ink = main ? rgb(main.ink) : null, back = main ? rgb(main.fill) : null;
      if (grid.label) cell(i, m.labelSpans[i], m.labels[i], MARGIN, grid.label, m.size * 0.88, ink || NAVY, back || SOFT);
      for (var d = 0; d < 7; d++) cell(i, m.spans[d][i], m.cells[i][d], MARGIN + grid.label + d * grid.day, grid.day, m.size, ink || INK, back);
    });
  }

  /** '#1e3a8a' -> '0.118 0.227 0.541', the colour as the PDF writes it. */
  function rgb(hex) {
    return [1, 3, 5].map(function (i) { return (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3); }).join(' ');
  }
  /** What the colours mean, in the middle of the footer of each page of a week that has main courses. */
  function drawKey(page, rows) {
    var used = Menu.CUISINES.filter(function (c) { return rows.some(function (x) { return Menu.mainOf(x) === c.id; }); });
    if (!used.length) return;
    var size = 7, pad = 5, title = 'Main courses:';
    var widths = used.map(function (c) { return widthOf(c.name, size, true) + 2 * pad; });
    var total = widthOf(title, size, true) + 4 + widths.reduce(function (a, b) { return a + b + 3; }, 0);
    var x = (W - total) / 2, y = H - MARGIN + 1;
    page.text(title, x, y + 3, size, NAVY, true);
    x += widthOf(title, size, true) + 4;
    used.forEach(function (c, i) {
      page.box(x, y - 3, widths[i], 10, rgb(c.fill));
      page.text(c.name, x + pad, y + 3, size, rgb(c.ink), true);
      x += widths[i] + 3;
    });
  }

  // ------------------------------------------------------------------ the file
  function write(weeks, title) {
    var contents = [];
    weeks.forEach(function (week) {
      var menu = Menu.menuOf(week.menu), label = menu.labels ? 78 : 0;
      var grid = { label: label, day: (W - 2 * MARGIN - label) / 7 };
      var pages = bestLayout(week, menu, grid);
      pages.forEach(function (meals, i) {
        var page = new Page(), y = drawHead(page, week, menu, grid);
        meals.forEach(function (m) { drawMeal(page, m, y, grid); y += m.height; });
        page.text(menu.name + ' menu, ' + Menu.weekText(week.start), MARGIN, H - MARGIN + 4, 7, INK, false);
        drawKey(page, week.rows);
        var no = 'Page ' + (i + 1) + ' of ' + pages.length;
        page.text(no, W - MARGIN - widthOf(no, 7, false), H - MARGIN + 4, 7, INK, false);
        contents.push(page.out.join('\n'));
      });
    });
    return Pdf.build(contents, title || 'Menu');
  }

  return { write: write, wrap: wrap };
});
