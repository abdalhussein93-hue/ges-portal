/*
 * PDF files (A4 sideways), written without any library. Used by the Menu and Menu Costing pages.
 *
 *   var page = new GESPdf.Page(); page.box(...); page.text(...);   y is measured from the top of the page
 *   GESPdf.build([page.out.join('\n'), ...], title) -> Uint8Array
 *
 *   GESPdf.file(objects, info)    for other papers and fonts (name-tags.js of the Menu)
 * build() uses the standard Helvetica fonts every PDF reader has, so nothing is embedded.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GESPdf = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var W = 841.89, H = 595.28, LINE = '0.72 0.76 0.80';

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
  /** The letters with the codes 32 to 255, for the widths of a font of our own. */
  function letters() {
    var list = [], i;
    for (i = 32; i < 256; i++) list.push(i < 127 || i >= 160 ? String.fromCharCode(i) : ' ');
    Object.keys(EXTRA).forEach(function (ch) { list[EXTRA[ch] - 32] = ch; });
    return list;
  }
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

  // ------------------------------------------------------------------ the file
  /** Puts numbered objects together into a file: the first is the catalog, `info` is the number of the one with the title. */
  function file(objects, info) {
    var parts = ['%PDF-1.4\n%âãÏÓ\n'], at = [], length = parts[0].length, count = objects.length + 1;
    var add = function (s) { parts.push(s); length += s.length; };
    objects.forEach(function (body, i) { at.push(length); add((i + 1) + ' 0 obj\n' + body + '\nendobj\n'); });
    var start = length;
    add('xref\n0 ' + count + '\n0000000000 65535 f \n' + at.map(function (o) { return String(o).padStart(10, '0') + ' 00000 n \n'; }).join(''));
    add('trailer\n<< /Size ' + count + ' /Root 1 0 R /Info ' + info + ' 0 R >>\nstartxref\n' + start + '\n%%EOF\n');
    var text = parts.join(''), bytes = new Uint8Array(text.length);
    for (var i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i); // every character is one byte
    return bytes;
  }
  /** A file of pages (A4 sideways) with the Helvetica fonts. */
  function build(contents, title) {
    var pageId = function (i) { return 6 + i * 2; };
    var objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Count ' + contents.length + ' /Kids [' + contents.map(function (_, i) { return pageId(i) + ' 0 R'; }).join(' ') + '] >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
      '<< /Title ' + hex(title) + ' /Producer ' + hex('GES Operations Portal') + ' >>'
    ];
    contents.forEach(function (c, i) {
      objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /Font << /R 3 0 R /B 4 0 R >> >> /Contents ' + (pageId(i) + 1) + ' 0 R >>');
      objects.push('<< /Length ' + c.length + ' >>\nstream\n' + c + '\nendstream');
    });
    return file(objects, 5);
  }

  return { W: W, H: H, Page: Page, widthOf: widthOf, wrap: wrap, build: build, file: file, hex: hex, letters: letters };
});
