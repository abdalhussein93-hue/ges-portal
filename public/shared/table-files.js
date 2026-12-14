/*
 * Turns tables into files ready to print, A4 sideways (Menu Costing: menu-costing-report.js, Parcel Orders:
 * parcel-report.js).
 *
 *   GESTableFiles.excel(ExcelJS, sections, note, theme) -> workbook     one sheet for each section
 *   GESTableFiles.pdf(sections, note, title, theme)     -> Uint8Array   each section starts on a new page
 *   sections: [{name, title, lines: [text], columns: [{title, width, type}], rows: [{kind, cells}], fit, filter}]
 *     kind: 'row', 'band' (a heading) or 'total'; a cell: a value, or {v, sub, f (Excel formula), type, mark, bad}
 *   note: the small text at the bottom of every page, e.g. who made the file and when
 *   theme: 'teal' (default) or 'brown'
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./pdf-file'));
  else root.GESTableFiles = factory(root.GESPdf);
})(typeof self !== 'undefined' ? self : this, function (Pdf) {
  'use strict';

  var COMPANY = 'GLOBAL EMIRATES SERVICES CO. LLC';
  var FORMAT = { money: '#,##0.00', price: '#,##0.00##', qty: '#,##0.0###', int: '#,##0' };
  var DIGITS = { money: [2, 2], price: [2, 4], qty: [0, 4], int: [0, 0] };

  function cellOf(c) { return c !== null && typeof c === 'object' ? c : { v: c }; }
  /** A whole quantity is written without decimals: Excel would show 60 as "60." */
  function formatOf(cell, column) { var t = typeOf(cell, column); return FORMAT[t === 'qty' && cell.v % 1 === 0 ? 'int' : t] || FORMAT.money; }
  function typeOf(cell, column) { return cell.type || column.type; }
  function isNumber(cell) { return typeof cell.v === 'number'; }
  function textOf(cell) { return cell.v === null || cell.v === undefined ? '' : cell.v + (cell.sub ? ' (' + cell.sub + ')' : ''); }
  /** A column of numbers is written on the right, also its title. */
  function onRight(column) { return column.type !== 'text'; }

  // ------------------------------------------------------------------ Excel
  /** dark: the title, band: headings inside a table, pale: column titles and totals. */
  var THEMES = { teal: ['115E59', '2F8F86', 'E2EFED'], brown: ['7C2D12', 'B45309', 'FBEFE3'] };
  function themeOf(name) { return THEMES[name] || THEMES.teal; }
  var X = { mark: 'FFFEF3C7', line: 'FFB8C2CC', ink: 'FF1A2030', white: 'FFFFFFFF', red: 'FFB91C1C' };
  /** The width of a column in points, and how many lines a text needs in it. */
  function points(letters) { return (letters * 7 + 5) * 0.75; }
  function linesOf(text, letters, bold) { return Pdf.wrap(text, 9, bold, points(letters) - 5).length; }
  function paint(cell, color) { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } }; }
  function write(cell, size, color, bold) { cell.font = { name: 'Arial', size: size, bold: !!bold, color: { argb: color } }; }

  // A4 sideways inside the margins, in points. A week may be printed up to a quarter smaller when that saves a page.
  var PRINT = { width: 798, height: 530, shrink: 1.25 };
  /** On how many pages a sheet is printed (0: as many as it needs). */
  function printPages(s, heights) {
    if (!s.fit) return 0;
    var width = s.columns.reduce(function (n, c) { return n + points(c.width); }, 0), scale = Math.min(1, PRINT.width / width);
    return Math.ceil(heights * scale / PRINT.height / PRINT.shrink);
  }

  function sheetOf(book, s, note, T) {
    var count = s.columns.length, name = s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), top = 2 + s.lines.length; // the line of the column titles is top + 1
    var sheet = book.addWorksheet(name, {
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, printTitlesRow: (top + 1) + ':' + (top + 1), margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.5, header: 0.15, footer: 0.2 } },
      headerFooter: { oddFooter: '&L&8' + note.replace(/&/g, '&&') + '&R&8Page &P of &N' },
      views: [{ state: 'frozen', xSplit: 1, ySplit: top + 1 }]
    });
    s.columns.forEach(function (c, i) { sheet.getColumn(i + 1).width = c.width; });
    var band = function (r, text, size, height, color, ink) {
      sheet.mergeCells(r, 1, r, count);
      var c = sheet.getCell(r, 1);
      c.value = text; write(c, size, ink, color === T.dark); paint(c, color);
      c.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
      sheet.getRow(r).height = height;
    };
    band(1, COMPANY, 12, 20, T.dark, X.white);
    band(2, s.title, 13, 22, T.dark, X.white);
    var letters = s.columns.reduce(function (n, c) { return n + c.width; }, 0);
    s.lines.forEach(function (t, i) { band(3 + i, t, 9, 12 * linesOf(t, letters, false) + 5, T.pale, X.ink); });
    var first = top + 2, at = function (r, c) { return sheet.getColumn(c + 1).letter + (first + r); };
    var edge = { style: 'thin', color: { argb: X.line } };
    s.columns.forEach(function (c, i) {
      var cell = sheet.getCell(top + 1, i + 1);
      cell.value = c.title; write(cell, 9, T.dark, true); paint(cell, T.pale);
      cell.alignment = { horizontal: onRight(c) ? 'right' : 'left', vertical: 'middle', wrapText: true };
      cell.border = { top: edge, left: edge, bottom: edge, right: edge };
    });
    sheet.getRow(top + 1).height = 26;
    var heights = 0;
    s.rows.forEach(function (r, k) {
      var lines = 1;
      s.columns.forEach(function (c, i) {
        var x = cellOf(r.cells[i] === undefined ? null : r.cells[i]), cell = sheet.getCell(first + k, i + 1), strong = r.kind !== 'row';
        if (isNumber(x)) { cell.value = x.f ? { formula: x.f(at), result: x.v } : x.v; cell.numFmt = formatOf(x, c); } else if (textOf(x)) cell.value = textOf(x);
        write(cell, 9, r.kind === 'band' ? X.white : x.bad ? X.red : X.ink, strong);
        cell.alignment = { horizontal: isNumber(x) ? 'right' : 'left', vertical: 'middle', wrapText: r.kind !== 'band' };
        if (r.kind === 'band') paint(cell, T.band); else if (x.mark) paint(cell, X.mark); else if (r.kind === 'total') paint(cell, T.pale);
        cell.border = { top: edge, left: edge, bottom: edge, right: edge };
        if (!isNumber(x) && r.kind !== 'band') lines = Math.max(lines, linesOf(textOf(x), c.width, strong));
      });
      sheet.getRow(first + k).height = 4 + 12 * lines;
      heights += 4 + 12 * lines;
    });
    sheet.pageSetup.fitToHeight = printPages(s, heights + 85); // 85: the lines above the table
    if (s.filter && s.rows.length) sheet.autoFilter = { from: { row: top + 1, column: 1 }, to: { row: top + s.rows.length + 1, column: count } };
  }
  function excel(ExcelJS, sections, note, theme) {
    var book = new ExcelJS.Workbook(), c = themeOf(theme).map(function (x) { return 'FF' + x; }), T = { dark: c[0], band: c[1], pale: c[2] };
    book.creator = 'GES Operations Portal';
    sections.forEach(function (s) { sheetOf(book, s, note, T); });
    return book;
  }

  // ------------------------------------------------------------------ PDF
  function pdfColor(hex) { return [0, 2, 4].map(function (i) { return (parseInt(hex.substr(i, 2), 16) / 255).toFixed(3); }).join(' '); }
  var P = { mark: '0.996 0.953 0.780', ink: '0.10 0.13 0.19', white: '1 1 1', red: '0.73 0.11 0.11' };
  var MARGIN = 22, FOOTER = 14, PAD = 3, FULL = Pdf.W - 2 * MARGIN, BOTTOM = Pdf.H - MARGIN - FOOTER;
  var SIZES = [8, 7.5, 7, 6.5, 6]; // a section with `fit` is written smaller when that saves a page

  function shown(cell, column) {
    if (!isNumber(cell)) return textOf(cell);
    var d = DIGITS[typeOf(cell, column)] || DIGITS.money;
    return cell.v.toLocaleString('en-US', { minimumFractionDigits: d[0], maximumFractionDigits: d[1] });
  }
  /** The lines of text of every cell of a row, and its height. A band's text may run over the empty cells after it. */
  function measure(s, row, widths, size) {
    var strong = row.kind !== 'row', most = 1;
    var cells = s.columns.map(function (c, i) {
      var x = cellOf(row.cells[i] === undefined ? null : row.cells[i]), t = shown(x, c), room = widths[i];
      for (var k = i + 1; row.kind === 'band' && k < s.columns.length && !textOf(cellOf(row.cells[k] === undefined ? null : row.cells[k])); k++) room += widths[k];
      var lines = !t ? [] : isNumber(x) ? [t] : Pdf.wrap(t, size, strong, room - 2 * PAD);
      most = Math.max(most, lines.length);
      return { x: x, lines: lines };
    });
    return { row: row, cells: cells, strong: strong, h: most * size * 1.15 + 4 };
  }
  /** Splits a section into pages: a band always stays with the line after it. */
  function paginate(rows, room) {
    var pages = [[]], used = 0;
    rows.forEach(function (m, i) {
      var need = m.h + (m.row.kind === 'band' && rows[i + 1] ? rows[i + 1].h : 0);
      if (used && used + need > room) { pages.push([]); used = 0; }
      pages[pages.length - 1].push(m);
      used += m.h;
    });
    return pages;
  }
  function plan(s, size) {
    var letters = s.columns.reduce(function (n, c) { return n + c.width; }, 0), widths = s.columns.map(function (c) { return FULL * c.width / letters; });
    var lines = [].concat.apply([], s.lines.map(function (t) { return Pdf.wrap(t, 8, false, FULL - 2 * PAD); }));
    var titles = measure(s, { kind: 'total', cells: s.columns.map(function (c) { return c.title; }) }, widths, size);
    var head = 38 + lines.length * 10 + 4;
    var rows = s.rows.map(function (r) { return measure(s, r, widths, size); });
    return { size: size, widths: widths, lines: lines, titles: titles, head: head, pages: paginate(rows, BOTTOM - MARGIN - head - titles.h) };
  }
  function drawRow(page, s, p, m, y, T) {
    var x = MARGIN, band = m.row.kind === 'band';
    if (band) page.box(MARGIN, y, FULL, m.h, T.band);
    m.cells.forEach(function (c, i) {
      var w = p.widths[i], back = c.x.mark && !band ? P.mark : m.row.kind === 'total' ? T.pale : null, right = isNumber(c.x) || (m === p.titles && onRight(s.columns[i]));
      if (back) page.box(x, y, w, m.h, back);
      if (!band) page.frame(x, y, w, m.h);
      var top = y + (m.h - c.lines.length * p.size * 1.15) / 2;
      c.lines.forEach(function (t, k) {
        page.text(t, right ? x + w - PAD - Pdf.widthOf(t, p.size, m.strong) : x + PAD, top + k * p.size * 1.15 + p.size * 0.87, p.size, band ? P.white : c.x.bad ? P.red : P.ink, m.strong);
      });
      x += w;
    });
  }
  function pdf(sections, note, title, theme) {
    var contents = [], c = themeOf(theme).map(pdfColor), T = { dark: c[0], band: c[1], pale: c[2] };
    sections.forEach(function (s) {
      var tries = (s.fit ? SIZES : [8]).map(function (size) { return plan(s, size); });
      var fewest = Math.min.apply(null, tries.map(function (t) { return t.pages.length; })), p = tries.filter(function (t) { return t.pages.length === fewest; })[0];
      p.pages.forEach(function (rows, n) {
        var page = new Pdf.Page(), y = MARGIN;
        page.box(MARGIN, y, FULL, 36, T.dark);
        page.text(COMPANY, MARGIN + 8, y + 13, 8.5, P.white, true);
        page.text(s.title, MARGIN + 8, y + 28, 12.5, P.white, true);
        p.lines.forEach(function (t, i) { page.text(t, MARGIN + PAD, y + 38 + i * 10 + 9, 8, P.ink, false); });
        y += p.head;
        drawRow(page, s, p, p.titles, y, T);
        y += p.titles.h;
        rows.forEach(function (m) { drawRow(page, s, p, m, y, T); y += m.h; });
        var no = 'Page ' + (n + 1) + ' of ' + p.pages.length;
        page.text(s.title + '   |   ' + note, MARGIN, Pdf.H - MARGIN + 4, 7, P.ink, false);
        page.text(no, Pdf.W - MARGIN - Pdf.widthOf(no, 7, false), Pdf.H - MARGIN + 4, 7, P.ink, false);
        contents.push(page.out.join('\n'));
      });
    });
    return Pdf.build(contents, title);
  }

  return { excel: excel, pdf: pdf };
});
