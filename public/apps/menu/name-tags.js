/*
 * Menu - the name tags that stand next to the food: A4 upright, 8 cards on a page, with dashed lines to cut.
 * The measures are those of the company's Word file. A card is drawn once, as a list of shapes; the page, the
 * printer (both SVG) and the PDF draw the same list, so all three look the same.
 *
 *   GESNameTags.cardsOf(menu, rows, day, meal) -> [{dish, kind, name}]   rows as text (Menu.toText)
 *   art = GESNameTags.art({name, kind, logo})                            the bytes of the two fonts and the PNG logo
 *   GESNameTags.svg(card, art), .pageSvg(cards, art)                     text for the page
 *   GESNameTags.pdf(cards, art, title)                                   promise of a Uint8Array
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../../src/domain/menu'), require('../../shared/pdf-file'));
  else root.GESNameTags = factory(root.GVCMenu, root.GESPdf);
})(typeof self !== 'undefined' ? self : this, function (Menu, Pdf) {
  'use strict';

  // everything in points, from the corner of the page or of the card
  var PAGE_W = 595.28, PAGE_H = 841.89, LEFT = 31.9, TOP = 52.1, W = 266.25, H = 184.5, COLS = 2, ROWS = 4, ON_PAGE = COLS * ROWS;
  var PAPER = '#fffdf8', GOLD = '#b08a42', CUT = '#b9b2a4', KIND = '#8a6a2f', INK = '#1f1b16';
  var ROOM = 205, LOGO = { w: 52.5, h: 28.5 }, KIND_SIZE = 9, KIND_GAP = 2.25, NAME_SIZE = 20.5, SMALLEST = 10, LINE = 1.18;
  var MAX_NAME = 90, MAX_KIND = 40;

  // ------------------------------------------------------------------ what is written on the cards
  var SMALL = ['with', 'and', 'of', 'in', 'on', 'the'], CAPITALS = ['BBQ', 'KFC'];
  /** "OATS W MILK" -> "Oats with Milk": the menus are in capitals, a card is not. */
  function cardText(s) {
    var first = true;
    return s.replace(/(^|\s)W\/?(?=\s)/gi, '$1WITH').replace(/\sN\s/gi, ' & ')
      .replace(/\s*([/&])\s*/g, ' $1 ').replace(/\s*,\s*/g, ', ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').replace(/\s+/g, ' ').trim()
      .replace(/[A-Za-zÀ-ÖØ-öø-ÿ0-9'’]+/g, function (word) {
        var low = word.toLowerCase(), start = first;
        first = false;
        if (CAPITALS.indexOf(word.toUpperCase()) >= 0) return word.toUpperCase();
        return !start && SMALL.indexOf(low) >= 0 ? low : low.charAt(0).toUpperCase() + low.slice(1);
      });
  }
  /**
   * The cards of one day of an approved menu, each dish once.
   * @param {string} meal  breakfast, lunch, dinner..., or '' for the whole day
   */
  function cardsOf(menu, rows, day, meal) {
    var seen = {}, list = [], labels = Menu.menuOf(menu).labels;
    Menu.meals(rows).forEach(function (m) {
      if (meal && m.id !== meal) return;
      m.rows.forEach(function (r) {
        var dish = r.d[day];
        if (!dish || dish === Menu.JOIN || seen['=' + dish]) return;
        seen['=' + dish] = true;
        list.push({ dish: dish, kind: cardText((labels && r.label) || m.name), name: cardText(dish) });
      });
    });
    return list;
  }
  /** Why a card cannot be printed, or ''. */
  function problem(card) {
    if (!card.name) return 'A card has no name.';
    if (card.name.length > MAX_NAME || card.kind.length > MAX_KIND) return '"' + card.name.slice(0, 40) + '" is too long for a card.';
    return Menu.PRINTABLE.test(card.name) && Menu.PRINTABLE.test(card.kind) ? '' : '"' + card.name.slice(0, 40) + '": only English letters can be printed on the cards.';
  }

  // ------------------------------------------------------------------ fonts and logo
  /** Reads what is needed from a TrueType font: the width of every letter, and the numbers a PDF asks for. */
  function readFont(bytes) {
    var v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), at = {}, i;
    for (i = 0; i < v.getUint16(4); i++) at[String.fromCharCode.apply(null, bytes.subarray(12 + i * 16, 16 + i * 16))] = v.getUint32(20 + i * 16);
    var unit = 1000 / v.getUint16(at.head + 18), metrics = v.getUint16(at.hhea + 34), glyphs = {}, map = 0;
    for (i = 0; i < v.getUint16(at.cmap + 2); i++) {
      var sub = at.cmap + v.getUint32(at.cmap + 8 + i * 8);
      if (v.getUint16(at.cmap + 4 + i * 8) === 3 && v.getUint16(sub) === 4) map = sub;
    }
    if (!map) throw new Error('This font cannot be used.');
    var count = v.getUint16(map + 6) / 2, ends = map + 14, starts = ends + count * 2 + 2, deltas = starts + count * 2, offsets = deltas + count * 2;
    function glyph(n) {
      for (var k = 0; k < count; k++) {
        if (n > v.getUint16(ends + k * 2)) continue;
        var start = v.getUint16(starts + k * 2), offset = v.getUint16(offsets + k * 2), delta = v.getUint16(deltas + k * 2);
        if (n < start) return 0;
        if (!offset) return (n + delta) & 0xFFFF;
        var g = v.getUint16(offsets + k * 2 + offset + (n - start) * 2);
        return g ? (g + delta) & 0xFFFF : 0;
      }
      return 0;
    }
    function width(ch) {
      if (!(ch in glyphs)) glyphs[ch] = v.getUint16(at.hmtx + Math.min(glyph(ch.charCodeAt(0)), metrics - 1) * 4) * unit;
      return glyphs[ch];
    }
    var short = function (p) { return Math.round(v.getInt16(p) * unit); };
    return {
      bytes: bytes, width: width, ascent: short(at.hhea + 4), descent: short(at.hhea + 6), box: [36, 38, 40, 42].map(function (o) { return short(at.head + o); }),
      widthOf: function (s, size, gap) { return Array.from(s).reduce(function (n, ch) { return n + width(ch) * size / 1000 + (gap || 0); }, 0) - (s ? gap || 0 : 0); }
    };
  }
  /** The picture inside a PNG file (plain RGB, as our logo is saved). */
  function readPng(bytes) {
    var v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), parts = [], p = 8;
    while (p < bytes.length) {
      var length = v.getUint32(p), type = String.fromCharCode.apply(null, bytes.subarray(p + 4, p + 8));
      if (type === 'IDAT') parts.push(bytes.subarray(p + 8, p + 8 + length));
      p += 12 + length;
    }
    if (bytes[24] !== 8 || bytes[25] !== 2 || bytes[28] !== 0) throw new Error('The logo must be a plain RGB picture.');
    return { w: v.getUint32(16), h: v.getUint32(20), data: binary(join(parts)) };
  }
  function art(files) { return { name: readFont(files.name), kind: readFont(files.kind), logo: readPng(files.logo) }; }

  // ------------------------------------------------------------------ the drawing of one card
  function wrap(text, font, size) {
    var lines = [], line = '';
    text.split(' ').forEach(function (word) {
      var next = line ? line + ' ' + word : word;
      if (line && font.widthOf(next, size) > ROOM) { lines.push(line); line = word; } else line = next;
    });
    lines.push(line);
    return lines;
  }
  /** The name in two lines, or smaller letters in up to three when it is long. */
  function fit(text, font) {
    for (var size = NAME_SIZE; ; size -= 0.5) {
      var lines = wrap(text, font, size), widest = Math.max.apply(null, lines.map(function (l) { return font.widthOf(l, size); }));
      if (widest <= ROOM && lines.length <= (size >= 15 ? 2 : 3)) return { size: size, lines: lines };
      if (size <= SMALLEST) return { size: size * Math.min(1, ROOM / widest), lines: lines };
    }
  }
  /** Shapes of a card: {box}, {frame}, {line} as numbers, {logo}, {text}. y is the line the letters stand on. */
  function draw(card, a) {
    var name = fit(card.name, a.name), step = name.size * LINE, top = 48 - (name.lines.length - 1) * step / 2, mid = W / 2, shapes = [];
    var frame = function (inset, width) { shapes.push({ frame: [inset, inset, W - 2 * inset, H - 2 * inset], width: width, color: GOLD }); };
    var kind = card.kind.toUpperCase(), kindWidth = a.kind.widthOf(kind, KIND_SIZE, KIND_GAP), small = Math.min(1, ROOM / (kindWidth || 1));
    shapes.push({ box: [0, 0, W, H], color: PAPER });
    [[0, 0, W, 0], [0, H, W, H], [0, 0, 0, H], [W, 0, W, H]].forEach(function (l) { shapes.push({ line: l, width: 0.75, color: CUT, dash: true }); });
    frame(9.6, 1.5); frame(12.95, 0.75);
    shapes.push({ logo: [mid - LOGO.w / 2, top, LOGO.w, LOGO.h] });
    shapes.push({ text: kind, font: 'kind', size: KIND_SIZE * small, gap: KIND_GAP * small, x: mid - kindWidth * small / 2, y: top + 40.4, color: KIND });
    var y = top + 65.7;
    name.lines.forEach(function (l) { shapes.push({ text: l, font: 'name', size: name.size, gap: 0, x: mid - a.name.widthOf(l, name.size) / 2, y: y, color: INK }); y += step; });
    y += 17.6 - step; // the middle of the ornament
    [[-33.75, 0, -6.4, 0], [6.75, 0, 33.75, 0]].concat([[0, -4.1, 3.75, 0], [3.75, 0, 0, 4.1], [0, 4.1, -3.75, 0], [-3.75, 0, 0, -4.1]]).forEach(function (l, i) {
      shapes.push({ line: [mid + l[0], y + l[1], mid + l[2], y + l[3]], width: i < 2 ? 0.75 : 0.4, color: GOLD });
    });
    return shapes;
  }
  function place(i) { return { x: LEFT + (i % COLS) * W, y: TOP + Math.floor(i / COLS) * H }; }
  function pages(cards) { var list = []; for (var i = 0; i < cards.length; i += ON_PAGE) list.push(cards.slice(i, i + ON_PAGE)); return list; }

  // ------------------------------------------------------------------ SVG
  function n(x) { return String(Math.round(x * 100) / 100); }
  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function group(card, a) {
    return draw(card, a).map(function (s) {
      var rect = function (r) { return '<rect x="' + n(r[0]) + '" y="' + n(r[1]) + '" width="' + n(r[2]) + '" height="' + n(r[3]) + '"'; }, pen = ' stroke="' + s.color + '" stroke-width="' + s.width + '"';
      if (s.box) return rect(s.box) + ' fill="' + s.color + '"/>';
      if (s.frame) return rect(s.frame) + ' fill="none"' + pen + '/>';
      if (s.line) return '<line x1="' + n(s.line[0]) + '" y1="' + n(s.line[1]) + '" x2="' + n(s.line[2]) + '" y2="' + n(s.line[3]) + '"' + pen + (s.dash ? ' stroke-dasharray="4.1 3.4"' : '') + '/>';
      if (s.logo) return '<image href="name-tag-logo.png" x="' + n(s.logo[0]) + '" y="' + n(s.logo[1]) + '" width="' + s.logo[2] + '" height="' + s.logo[3] + '"/>';
      return '<text x="' + n(s.x) + '" y="' + n(s.y) + '" font-family="' + (s.font === 'name' ? 'Caladea' : 'Carlito') + '" font-weight="700" font-size="' + n(s.size) + '" letter-spacing="' + n(s.gap) + '" fill="' + s.color + '" style="font-kerning:none;font-variant-ligatures:none">' + esc(s.text) + '</text>';
    }).join('');
  }
  function svg(card, a) { return '<svg viewBox="-1 -1 ' + (W + 2) + ' ' + (H + 2) + '" role="img" aria-label="' + esc(card.kind + ': ' + card.name) + '">' + group(card, a) + '</svg>'; }
  function pageSvg(cards, a) {
    return '<svg viewBox="0 0 ' + PAGE_W + ' ' + PAGE_H + '">' + cards.map(function (c, i) { var p = place(i); return '<g transform="translate(' + n(p.x) + ' ' + n(p.y) + ')">' + group(c, a) + '</g>'; }).join('') + '</svg>';
  }

  // ------------------------------------------------------------------ PDF
  function join(parts) {
    var all = new Uint8Array(parts.reduce(function (s, p) { return s + p.length; }, 0)), at = 0;
    parts.forEach(function (p) { all.set(p, at); at += p.length; });
    return all;
  }
  function binary(bytes) { var s = ''; for (var i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return s; }
  /** Makes data smaller where the browser can; older browsers get a larger file. */
  function pack(bytes) {
    if (typeof CompressionStream === 'undefined') return Promise.resolve({ data: binary(bytes), filter: '' });
    return new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()
      .then(function (b) { return { data: binary(new Uint8Array(b)), filter: ' /Filter /FlateDecode' }; });
  }
  function rgb(color) { return [1, 3, 5].map(function (i) { return n(parseInt(color.substr(i, 2), 16) / 255); }).join(' '); }
  function contents(cards, a) {
    return cards.map(function (card, i) {
      var p = place(i), X = function (x) { return n(p.x + x); }, Y = function (y) { return n(PAGE_H - p.y - y); };
      var rect = function (r) { return X(r[0]) + ' ' + Y(r[1] + r[3]) + ' ' + n(r[2]) + ' ' + n(r[3]) + ' re '; };
      return draw(card, a).map(function (s) {
        if (s.box) return rgb(s.color) + ' rg ' + rect(s.box) + 'f';
        if (s.frame) return rgb(s.color) + ' RG ' + s.width + ' w ' + rect(s.frame) + 'S';
        if (s.line) return rgb(s.color) + ' RG ' + s.width + ' w ' + (s.dash ? '[4.1 3.4] 0 d ' : '') + X(s.line[0]) + ' ' + Y(s.line[1]) + ' m ' + X(s.line[2]) + ' ' + Y(s.line[3]) + ' l S' + (s.dash ? ' [] 0 d' : '');
        if (s.logo) return 'q ' + n(s.logo[2]) + ' 0 0 ' + n(s.logo[3]) + ' ' + X(s.logo[0]) + ' ' + Y(s.logo[1] + s.logo[3]) + ' cm /L Do Q';
        return 'BT /' + (s.font === 'name' ? 'N' : 'K') + ' ' + n(s.size) + ' Tf ' + n(s.gap) + ' Tc ' + rgb(s.color) + ' rg ' + X(s.x) + ' ' + Y(s.y) + ' Td ' + Pdf.hex(s.text) + ' Tj ET';
      }).join('\n');
    }).join('\n');
  }
  function stream(dict, data) { return '<< ' + dict + ' /Length ' + data.length + ' >>\nstream\n' + data + '\nendstream'; }
  function pdf(cards, a, title) {
    var list = pages(cards);
    return Promise.all([pack(a.name.bytes), pack(a.kind.bytes)]).then(function (fonts) {
      var font = function (name, f, descriptor) {
        return '<< /Type /Font /Subtype /TrueType /BaseFont /' + name + ' /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 255 /Widths [' +
          Pdf.letters().map(function (ch) { return Math.round(f.width(ch)); }).join(' ') + '] /FontDescriptor ' + descriptor + ' 0 R >>';
      };
      var about = function (name, f, file) {
        return '<< /Type /FontDescriptor /FontName /' + name + ' /Flags 32 /FontBBox [' + f.box.join(' ') + '] /ItalicAngle 0 /Ascent ' + f.ascent + ' /Descent ' + f.descent + ' /CapHeight 640 /StemV 140 /FontFile2 ' + file + ' 0 R >>';
      };
      var file = function (f, p) { return stream('/Length1 ' + f.bytes.length + p.filter, p.data); };
      var objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Count ' + list.length + ' /Kids [' + list.map(function (_, i) { return (11 + i * 2) + ' 0 R'; }).join(' ') + '] >>',
        '<< /Title ' + Pdf.hex(title) + ' /Producer ' + Pdf.hex('GES Operations Portal') + ' >>',
        font('Caladea-Bold', a.name, 5), about('Caladea-Bold', a.name, 6), file(a.name, fonts[0]),
        font('Carlito-Bold', a.kind, 8), about('Carlito-Bold', a.kind, 9), file(a.kind, fonts[1]),
        stream('/Type /XObject /Subtype /Image /Width ' + a.logo.w + ' /Height ' + a.logo.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /Columns ' + a.logo.w + ' >>', a.logo.data)
      ];
      list.forEach(function (cardsOfPage, i) {
        objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE_W + ' ' + PAGE_H + '] /Resources << /Font << /N 4 0 R /K 7 0 R >> /XObject << /L 10 0 R >> >> /Contents ' + (12 + i * 2) + ' 0 R >>');
        objects.push(stream('', contents(cardsOfPage, a)));
      });
      return Pdf.file(objects, 3);
    });
  }

  return { cardsOf: cardsOf, cardText: cardText, problem: problem, art: art, fit: fit, svg: svg, pageSvg: pageSvg, pages: pages, pdf: pdf, ON_PAGE: ON_PAGE, MAX_NAME: MAX_NAME, MAX_KIND: MAX_KIND };
});
