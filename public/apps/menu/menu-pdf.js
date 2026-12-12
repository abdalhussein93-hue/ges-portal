/*
 * Menu - PDF files ready to print (A4 sideways), written without any library.
 *
 *   GESMenuPdf.write(weeks) -> Uint8Array      weeks: [{menu, start, rows}] with text rows
 *
 * Uses the standard Helvetica fonts every PDF reader has, so nothing is embedded. Each week starts on
 * a new page; a meal is never cut in two unless it is longer than a page; the letters are as large as
 * the page allows.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../../src/domain/menu'));
  else root.GESMenuPdf = factory(root.GVCMenu);
})(typeof self !== 'undefined' ? self : this, function (Menu) {
  'use strict';

  var COMPANY = 'GLOBAL EMIRATES SERVICES CO. LLC';
  var W = 841.89, H = 595.28, MARGIN = 22, FOOTER = 14;
  var HEAD = 22 + 18 + 26; // company, title, days
  var SIZES = [9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6], COMFORT = 7; // below COMFORT only when one line would not fit
  var NAVY = '0.090 0.212 0.365', BLUE = '0.267 0.447 0.769', PALE = '0.898 0.922 0.945', SOFT = '0.961 0.969 0.980', LINE = '0.72 0.76 0.80', INK = '0.10 0.13 0.19', WHITE = '1 1 1';

  // widths of the letters (1/1000 of the size) from the Helvetica metrics, for characters 32-126
  var REGULAR = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
    667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333,
    556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
  var BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975,
    722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333,
    556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
  // characters outside Latin-1 that the fonts have, with their codes
  var EXTRA = { '…': 0x85, '‹': 0x8B, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '›': 0x9B };

  function code(ch) {
    var n = ch.charCodeAt(0);
    return EXTRA[ch] || ((n >= 32 && n < 127) || (n >= 160 && n < 256) ? n : 63);
  }
  function hex(s) { return '<' + Array.from(s).map(function (ch) { return code(ch).toString(16).padStart(2, '0'); }).join('') + '>'; }
  function widthOf(s, size, bold) {
    var table = bold ? BOLD : REGULAR, n = 0;
    for (var i = 0; i < s.length; i++) n += table[s.charCodeAt(i) - 32] || 780; // accents and signs: the widest letter
    return n * size / 1000;
  }
  /** Breaks a text into lines that fit. */
  function wrap(s, size, bold, width) {
    var lines = [], line = '';
    s.split(' ').forEach(function (word) {
      while (widthOf(word, size, bold) > width) { // one very long word
        var k = word.length - 1;
        while (k > 1 && widthOf(word.slice(0, k), size, bold) > width) k--;
        var slash = word.lastIndexOf('/', k - 1); // TEA/COFFEE/ | ESPRESSO
        if (slash > 0) k = slash + 1;
        if (line) { lines.push(line); line = ''; }
        lines.push(word.slice(0, k)); word = word.slice(k);
      }
      var next = line ? line + ' ' + word : word;
      if (line && widthOf(next, size, bold) > width) { lines.push(line); line = word; } else line = next;
    });
    if (line) lines.push(line);
    return lines;
  }

  // ------------------------------------------------------------------ drawing
  function n(x) { return (Math.round(x * 100) / 100).toString(); }
  function Page() { this.out = []; }
  /** y is measured from the top of the page. */
  Page.prototype.box = function (x, y, w, h, color) { this.out.push(color + ' rg ' + n(x) + ' ' + n(H - y - h) + ' ' + n(w) + ' ' + n(h) + ' re f'); };
  Page.prototype.frame = function (x, y, w, h) { this.out.push(LINE + ' RG 0.5 w ' + n(x) + ' ' + n(H - y - h) + ' ' + n(w) + ' ' + n(h) + ' re S'); };
  Page.prototype.text = function (s, x, y, size, color, bold) { this.out.push('BT /' + (bold ? 'B' : 'R') + ' ' + n(size) + ' Tf ' + color + ' rg ' + n(x) + ' ' + n(H - y) + ' Td ' + hex(s) + ' Tj ET'); };
  /** Lines of text in the middle of a box. */
  Page.prototype.middle = function (lines, x, y, w, h, size, color, bold) {
    var step = size * 1.15, top = y + (h - step * lines.length) / 2;
    for (var i = 0; i < lines.length; i++) this.text(lines[i], x + (w - widthOf(lines[i], size, bold)) / 2, top + step * i + size * 0.87, size, color, bold);
  };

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
      if (grid.label) cell(i, m.labelSpans[i], m.labels[i], MARGIN, grid.label, m.size * 0.88, NAVY, SOFT);
      for (var d = 0; d < 7; d++) cell(i, m.spans[d][i], m.cells[i][d], MARGIN + grid.label + d * grid.day, grid.day, m.size, INK);
    });
  }

  // ------------------------------------------------------------------ the file
  function build(contents, title) {
    var parts = ['%PDF-1.4\n%âãÏÓ\n'], at = [], length = parts[0].length;
    var add = function (s) { parts.push(s); length += s.length; };
    var object = function (id, body) { at[id] = length; add(id + ' 0 obj\n' + body + '\nendobj\n'); };
    var pageId = function (i) { return 6 + i * 2; };
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, '<< /Type /Pages /Count ' + contents.length + ' /Kids [' + contents.map(function (_, i) { return pageId(i) + ' 0 R'; }).join(' ') + '] >>');
    object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    object(5, '<< /Title ' + hex(title) + ' /Producer ' + hex('GES Operations Portal') + ' >>');
    contents.forEach(function (c, i) {
      object(pageId(i), '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /Font << /R 3 0 R /B 4 0 R >> >> /Contents ' + (pageId(i) + 1) + ' 0 R >>');
      object(pageId(i) + 1, '<< /Length ' + c.length + ' >>\nstream\n' + c + '\nendstream');
    });
    var count = 6 + contents.length * 2, start = length;
    add('xref\n0 ' + count + '\n0000000000 65535 f \n' + at.slice(1).map(function (o) { return String(o).padStart(10, '0') + ' 00000 n \n'; }).join(''));
    add('trailer\n<< /Size ' + count + ' /Root 1 0 R /Info 5 0 R >>\nstartxref\n' + start + '\n%%EOF\n');
    return Uint8Array.from(parts.join(''), function (ch) { return ch.charCodeAt(0); }); // every character is one byte
  }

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
        var no = 'Page ' + (i + 1) + ' of ' + pages.length;
        page.text(no, W - MARGIN - widthOf(no, 7, false), H - MARGIN + 4, 7, INK, false);
        contents.push(page.out.join('\n'));
      });
    });
    return build(contents, title || 'Menu');
  }

  return { write: write, wrap: wrap };
});
