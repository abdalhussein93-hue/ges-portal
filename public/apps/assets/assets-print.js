/*
 * Assets - the files: notes (Transfer, Delivery, Damage) and labels as PDF, and the register as Excel.
 *
 *   GESAssetPrint.note(doc, kind, docNo, logo)          -> Uint8Array (PDF, A4)
 *   GESAssetPrint.labels(doc, picks, paper, address)     -> Uint8Array (PDF)   picks: [{item, copies}]
 *      paper: 'a4' (3 x 8 stickers of 70 x 37 mm) | 'roll' (one 70 x 37 mm label a page, for a label printer)
 *      address: the start of the address in the QR code (https://.../assets/#a=)
 *   GESAssetPrint.excel(ExcelJS, doc)                    -> workbook
 *   GESAssetPrint.readPng(bytes)                         -> logo {w, h, data} (a plain RGB picture)
 *
 * The PDFs are written here without a library (the Helvetica fonts every reader has); the QR code comes
 * from vendor/qrcode.js (MIT licence) and the barcode (Code 128) from the shared rules.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../../src/domain/assets'), require('../../shared/pdf-file'), require('./vendor/qrcode'));
  else root.GESAssetPrint = factory(root.GESAssets, root.GESPdf, root.qrcode);
})(typeof self !== 'undefined' ? self : this, function (A, Pdf, qrcode) {
  'use strict';

  var MM = 72 / 25.4, A4W = 595.28, A4H = 841.89;
  var INK = '0.10 0.13 0.19', MUTED = '0.36 0.40 0.46', NAVY = '0.09 0.21 0.36', PALE = '0.90 0.92 0.95', LINE = '0.72 0.76 0.80', WHITE = '1 1 1', BLACK = '0 0 0';

  // ------------------------------------------------------------------ drawing on a page of any size
  function n(x) { return (Math.round(x * 100) / 100).toString(); }
  function Sheet(w, h) { this.w = w; this.h = h; this.out = []; }
  Sheet.prototype.box = function (x, y, w, h, color) { this.out.push(color + ' rg ' + n(x) + ' ' + n(this.h - y - h) + ' ' + n(w) + ' ' + n(h) + ' re f'); };
  Sheet.prototype.frame = function (x, y, w, h, color, width) { this.out.push((color || LINE) + ' RG ' + n(width || 0.6) + ' w ' + n(x) + ' ' + n(this.h - y - h) + ' ' + n(w) + ' ' + n(h) + ' re S'); };
  Sheet.prototype.line = function (x1, y1, x2, y2, color, width) { this.out.push((color || LINE) + ' RG ' + n(width || 0.6) + ' w ' + n(x1) + ' ' + n(this.h - y1) + ' m ' + n(x2) + ' ' + n(this.h - y2) + ' l S'); };
  /** y: the base line of the text, from the top. */
  Sheet.prototype.text = function (s, x, y, size, color, bold) { this.out.push('BT /' + (bold ? 'B' : 'R') + ' ' + n(size) + ' Tf ' + (color || INK) + ' rg ' + n(x) + ' ' + n(this.h - y) + ' Td ' + Pdf.hex(String(s)) + ' Tj ET'); };
  Sheet.prototype.right = function (s, x, y, size, color, bold) { this.text(s, x - Pdf.widthOf(String(s), size, bold), y, size, color, bold); };
  Sheet.prototype.center = function (s, x, y, size, color, bold) { this.text(s, x - Pdf.widthOf(String(s), size, bold) / 2, y, size, color, bold); };
  /** A text that must fit a width: smaller letters first, then cut with … */
  Sheet.prototype.fit = function (s, x, y, size, width, color, bold, min) {
    var t = String(s), z = size;
    while (z > (min || size * 0.7) && Pdf.widthOf(t, z, bold) > width) z -= 0.25;
    while (t.length > 1 && Pdf.widthOf(t, z, bold) > width) t = t.slice(0, -2) + '…';
    this.text(t, x, y, z, color, bold);
  };
  Sheet.prototype.image = function (x, y, w, h) { this.out.push('q ' + n(w) + ' 0 0 ' + n(h) + ' ' + n(x) + ' ' + n(this.h - y - h) + ' cm /L Do Q'); };

  /** The file: pages of one size, the two fonts, and the logo when it is given. */
  function build(sheets, title, logo) {
    var objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Count ' + sheets.length + ' /Kids [' + sheets.map(function (_, i) { return (7 + i * 2) + ' 0 R'; }).join(' ') + '] >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
      '<< /Title ' + Pdf.hex(title) + ' /Producer ' + Pdf.hex('GES Operations Portal') + ' >>',
      logo ? '<< /Type /XObject /Subtype /Image /Width ' + logo.w + ' /Height ' + logo.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /Columns ' + logo.w + ' >> /Length ' + logo.data.length + ' >>\nstream\n' + logo.data + '\nendstream' : '<< >>',
    ];
    sheets.forEach(function (s, i) {
      var content = s.out.join('\n');
      objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + n(s.w) + ' ' + n(s.h) + '] /Resources << /Font << /R 3 0 R /B 4 0 R >>' + (logo ? ' /XObject << /L 6 0 R >>' : '') + ' >> /Contents ' + (8 + i * 2) + ' 0 R >>');
      objects.push('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
    });
    return Pdf.file(objects, 5);
  }

  /** The logo of the notes: the IDAT parts of a plain RGB PNG (as the Menu's name tags). */
  function readPng(bytes) {
    var v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), p = 8, parts = [];
    while (p < bytes.length) {
      var length = v.getUint32(p), type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
      if (type === 'IDAT') parts.push(bytes.subarray(p + 8, p + 8 + length));
      p += 12 + length;
    }
    if (bytes[24] !== 8 || bytes[25] !== 2 || bytes[28] !== 0) throw new Error('The logo must be a plain RGB picture.');
    var all = new Uint8Array(parts.reduce(function (s, x) { return s + x.length; }, 0)), at = 0, data = '';
    parts.forEach(function (x) { all.set(x, at); at += x.length; });
    for (var i = 0; i < all.length; i += 8192) data += String.fromCharCode.apply(null, all.subarray(i, i + 8192));
    return { w: v.getUint32(16), h: v.getUint32(20), data: data };
  }

  function qty(x) { return x === null || x === undefined || x === '' ? '' : Number(x).toLocaleString('en-US', { maximumFractionDigits: 3 }); }
  function dayText(d) {
    if (!d) return '';
    var m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], p = d.split('-');
    return Number(p[2]) + ' ' + m[Number(p[1]) - 1] + ' ' + p[0];
  }

  // ------------------------------------------------------------------ notes
  var NOTES = {
    transfer: { title: 'FORM FOR PROPERTY OR MATERIAL - OUT GOING', file: 'Transfer Note', fields: [['From', function () { return 'GES Camp'; }], ['To Site', function (m) { return m.party; }], ['Handed Over By', function (m) { return m.by; }], ['Received By', function (m) { return m.to; }]], sign: ['Handed Over By', 'Received By', 'Location Manager'] },
    receive: { title: 'GOODS RECEIVED - DELIVERY NOTE', file: 'Delivery Note', fields: [['Received From', function (m) { return m.party; }], ['Delivered By', function (m) { return m.by; }], ['Received By', function (m) { return m.to; }], ['Received At', function () { return 'GES Camp'; }]], sign: ['Delivered By', 'Received By', 'Store Keeper'] },
    damage: { title: 'DAMAGED / UNSERVICEABLE ASSETS REPORT', file: 'Damage Note', fields: [['Reported By', function (m) { return m.by; }], ['Location', function () { return 'GES Camp'; }]], sign: ['Reported By', 'Checked By', 'Location Manager'] },
  };
  /** One note for every line of a document number. */
  function note(doc, kind, docNo, logo) {
    var N = NOTES[kind], lines = A.docLines(doc, kind, docNo);
    if (!N || !lines.length) throw new Error('There is no ' + (A.KINDS[kind] ? A.KINDS[kind].name.toLowerCase() : '') + ' with the number ' + docNo + '.');
    var first = lines[0].v, M = 14 * MM, W = A4W - 2 * M, pages = [], rowH = 20;
    var cols = kind === 'damage'
      ? [['#', 22, 'r'], ['Asset ID', 82], ['Description', 0], ['Damage Type', 78], ['Action', 82], ['Qty', 40, 'r']]
      : [['#', 22, 'r'], ['Asset ID', 86], ['Description', 0], ['List', 92], ['Location', 92], ['Qty', 40, 'r']];
    var fixed = cols.reduce(function (s, c) { return s + c[1]; }, 0);
    cols.forEach(function (c) { if (!c[1]) c[1] = W - fixed; });
    var perPage = 22, chunks = [];
    for (var i = 0; i < lines.length; i += perPage) chunks.push(lines.slice(i, i + perPage));
    chunks.forEach(function (chunk, pi) {
      var s = new Sheet(A4W, A4H), y = M;
      // head: logo, company, title
      if (logo) s.image(M, y, 38 * MM, 38 * MM * logo.h / logo.w);
      s.right('GLOBAL EMIRATES SERVICES CO. LLC', A4W - M, y + 14, 12, NAVY, true);
      s.right('GES Camp · Asset Register', A4W - M, y + 30, 9.5, MUTED);
      y += logo ? Math.max(38 * MM * logo.h / logo.w, 40) + 10 : 50;
      s.box(M, y, W, 28, NAVY);
      s.center(N.title, A4W / 2, y + 18.5, 12.5, WHITE, true);
      y += 38;
      // the fields of the document
      var fields = [[A.KINDS[kind].doc.replace(' / DN', ''), first.doc], ['Date', dayText(first.date)]].concat(N.fields.map(function (f) { return [f[0], f[1](first) || '']; }));
      if (kind === 'damage') fields.push(['Lines', String(lines.length)]);
      var half = W / 2, fy = y;
      fields.forEach(function (f, k) {
        var x = M + (k % 2) * half, yy = fy + Math.floor(k / 2) * 24;
        s.frame(x, yy, half, 24);
        s.box(x + 0.3, yy + 0.3, 92, 23.4, PALE);
        s.text(f[0], x + 6, yy + 15.5, 8.5, MUTED, true);
        s.fit(f[1], x + 98, yy + 15.5, 10, half - 104, INK, true);
      });
      y = fy + Math.ceil(fields.length / 2) * 24 + 14;
      // the table
      var x0 = M;
      s.box(M, y, W, rowH, NAVY);
      cols.forEach(function (c) {
        if (c[2] === 'r') s.right(c[0], x0 + c[1] - 5, y + 13.5, 8.5, WHITE, true); else s.text(c[0], x0 + 5, y + 13.5, 8.5, WHITE, true);
        x0 += c[1];
      });
      y += rowH;
      chunk.forEach(function (x, r) {
        var m = x.v, it = doc.items[m.item] || {}, list = doc.lists[it.list] || {}, k = pi * perPage + r + 1;
        var cells = kind === 'damage' ? [String(k), it.tag || '', it.desc || '', m.type || '', m.action || '', qty(m.qty)] : [String(k), it.tag || '', it.desc || '', list.name || '', it.loc || '', qty(m.qty)];
        if (r % 2) s.box(M, y, W, rowH, '0.97 0.98 0.99');
        var xx = M;
        cols.forEach(function (c, ci) {
          if (c[2] === 'r') s.right(cells[ci], xx + c[1] - 5, y + 13.5, 9, INK, ci === cols.length - 1);
          else s.fit(cells[ci], xx + 5, y + 13.5, 9, c[1] - 10, INK, ci === 1);
          xx += c[1];
        });
        s.line(M, y + rowH, M + W, y + rowH, '0.85 0.88 0.91', 0.5);
        y += rowH;
      });
      s.frame(M, y - rowH * (chunk.length + 1), W, rowH * (chunk.length + 1));
      if (pi === chunks.length - 1) {
        var total = lines.reduce(function (t, x) { return t + x.v.qty; }, 0);
        s.right('Total quantity: ' + qty(total), M + W - 5, y + 15, 10, INK, true);
        y += 26;
        if (first.notes) { s.text('Notes:', M, y + 10, 9, MUTED, true); s.fit(first.notes, M + 38, y + 10, 9, W - 40, INK); y += 20; }
        // signatures
        var sy = Math.max(y + 16, A4H - M - 112), sw = (W - 16) / 3;
        N.sign.forEach(function (t, k) {
          var sx = M + k * (sw + 8);
          s.box(sx, sy, sw, 20, PALE);
          s.text(t, sx + 6, sy + 13.5, 9, NAVY, true);
          s.frame(sx, sy, sw, 92);
          ['Name', 'Signature', 'Date'].forEach(function (l, j) { s.text(l + ':', sx + 6, sy + 40 + j * 22, 8.5, MUTED); s.line(sx + 52, sy + 42 + j * 22, sx + sw - 8, sy + 42 + j * 22, '0.8 0.83 0.87', 0.5); });
          if (k === 0 && kind !== 'damage' && first.by) s.text(first.by, sx + 54, sy + 39, 9, INK, true);
          if (k === 1 && kind !== 'damage' && first.to) s.text(first.to, sx + 54, sy + 39, 9, INK, true);
          if (k === 0 && kind === 'damage' && first.by) s.text(first.by, sx + 54, sy + 39, 9, INK, true);
        });
      }
      s.text(N.file + ' ' + first.doc + (chunks.length > 1 ? '  ·  page ' + (pi + 1) + ' of ' + chunks.length : ''), M, A4H - M + 22, 8, MUTED);
      s.right('Printed from the GES Operations Portal', A4W - M, A4H - M + 22, 8, MUTED);
      pages.push(s);
    });
    return build(pages, N.file + ' ' + first.doc, logo);
  }

  // ------------------------------------------------------------------ labels
  var LABEL_W = 70 * MM, LABEL_H = 37 * MM;
  /** The QR code's dark squares: {size, dark(row, col)}. */
  function qrOf(text) {
    var q = qrcode(0, 'M');
    q.addData(text, 'Byte');
    q.make();
    return { size: q.getModuleCount(), dark: function (r, c) { return q.isDark(r, c); } };
  }
  function drawQr(s, text, x, y, size) {
    var q = qrOf(text), quiet = 2, cell = size / (q.size + quiet * 2), out = [];
    for (var r = 0; r < q.size; r++) {
      var c = 0;
      while (c < q.size) {
        if (!q.dark(r, c)) { c++; continue; }
        var start = c;
        while (c < q.size && q.dark(r, c)) c++;
        out.push(n(x + (start + quiet) * cell) + ' ' + n(s.h - y - (r + quiet + 1) * cell) + ' ' + n((c - start) * cell + 0.01) + ' ' + n(cell + 0.01) + ' re');
      }
    }
    s.out.push(BLACK + ' rg ' + out.join(' ') + ' f');
  }
  function drawBarcode(s, text, x, y, w, h) {
    var widths = A.code128(text), modules = widths.reduce(function (t, k) { return t + k; }, 0) + 20, unit = w / modules, at = x + 10 * unit, out = [];
    widths.forEach(function (k, i) { if (i % 2 === 0) out.push(n(at) + ' ' + n(s.h - y - h) + ' ' + n(k * unit) + ' ' + n(h) + ' re'); at += k * unit; });
    s.out.push(BLACK + ' rg ' + out.join(' ') + ' f');
  }
  /** One label at (x, y): QR on the left, the asset on the right, the barcode below. */
  function drawLabel(s, x, y, it, list, address) {
    var p = 2.6 * MM, qr = 22 * MM;
    s.box(x, y, LABEL_W, LABEL_H, WHITE);
    drawQr(s, address + encodeURIComponent(it.tag), x + p - 1, y + p - 1, qr);
    var tx = x + p + qr + 1.5 * MM, tw = LABEL_W - (tx - x) - p;
    s.fit('GES CAMP · ASSET', tx, y + p + 6.5, 6.5, tw, MUTED, true);
    s.fit(it.tag, tx, y + p + 18, 12, tw, INK, true, 7);
    var desc = Pdf.wrap(it.desc || '', 7.2, false, tw);
    desc.slice(0, 3).forEach(function (l, i) { s.fit(i === 2 && desc.length > 3 ? l + ' …' : l, tx, y + p + 28.5 + i * 8.6, 7.2, tw, INK); });
    s.fit(list ? list.name : '', tx, y + p + qr - 1, 6.3, tw, MUTED);
    drawBarcode(s, it.tag, x + p, y + p + qr + 1.2 * MM, LABEL_W - 2 * p, LABEL_H - 2 * p - qr - 1.2 * MM);
  }
  function labels(doc, picks, paper, address) {
    var todo = [];
    (picks || []).forEach(function (p) {
      var it = doc.items && doc.items[p.item];
      if (!it || !it.tag) return;
      var copies = Math.max(1, Math.min(500, Math.floor(Number(p.copies) || 1)));
      for (var i = 0; i < copies; i++) todo.push(it);
    });
    if (!todo.length) throw new Error('Choose at least one item that has an asset ID.');
    var pages = [], s;
    if (paper === 'roll') {
      todo.forEach(function (it) { s = new Sheet(LABEL_W, LABEL_H); drawLabel(s, 0, 0, it, doc.lists[it.list], address); pages.push(s); });
    } else {
      var top = (A4H - 8 * LABEL_H) / 2;
      todo.forEach(function (it, i) {
        if (i % 24 === 0) { s = new Sheet(A4W, A4H); pages.push(s); }
        var k = i % 24;
        drawLabel(s, (k % 3) * LABEL_W, top + Math.floor(k / 3) * LABEL_H, it, doc.lists[it.list], address);
      });
    }
    return build(pages, 'Asset labels');
  }

  // ------------------------------------------------------------------ the register as Excel
  var NAVY_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17365D' } };
  function head(sheet, titles, widths) {
    sheet.addRow(titles);
    sheet.getRow(1).eachCell(function (c) { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = NAVY_FILL; c.alignment = { vertical: 'middle', wrapText: true }; });
    sheet.getRow(1).height = 30;
    widths.forEach(function (w, i) { sheet.getColumn(i + 1).width = w; });
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: titles.length } };
  }
  function excel(ExcelJS, doc) {
    var book = new ExcelJS.Workbook(), s = A.stock(doc), t = A.totals(doc, s);
    book.creator = 'GES Operations Portal';
    var lists = Object.keys(doc.lists || {}).map(function (id) { return { id: id, v: doc.lists[id] }; });
    var sum = book.addWorksheet('Summary');
    head(sum, ['Group', 'List', 'ID Code', 'Items', 'Current Qty', 'Received', 'Transferred', 'Damaged', 'To check'], [18, 26, 10, 10, 13, 12, 13, 12, 10]);
    (doc.groups || []).forEach(function (g) {
      lists.filter(function (l) { return l.v.group === g && !l.v.off; }).forEach(function (l) { var x = t[l.id]; sum.addRow([g, l.v.name, l.v.code, x.items, x.qty, x.received, x.transferred, x.damaged, x.check]); });
    });
    sum.addRow(['', 'ALL LISTS', '', t.all.items, t.all.qty, t.all.received, t.all.transferred, t.all.damaged, t.all.check]).font = { bold: true };

    var reg = book.addWorksheet('Register');
    var titles = ['List', 'Asset ID'].concat(A.FIELDS.map(function (f) { return f[1]; }), ['Qty In (register + received)', 'Transferred', 'Damaged', 'Current Qty', 'Stock Status', 'Last Movement']);
    head(reg, titles, [20, 15, 34, 16, 14, 18, 22, 18, 10, 10, 10, 11, 11, 11, 11, 12, 16, 18, 14, 12, 30, 12, 11, 10, 11, 15, 13]);
    var items = Object.keys(doc.items || {}).map(function (id) { return { id: id, v: doc.items[id] }; });
    items.sort(function (a, b) { var la = (doc.lists[a.v.list] || {}).name || '', lb = (doc.lists[b.v.list] || {}).name || ''; return la < lb ? -1 : la > lb ? 1 : (a.v.tag < b.v.tag ? -1 : 1); });
    items.forEach(function (x) {
      var it = x.v, k = s[x.id];
      var row = reg.addRow([(doc.lists[it.list] || {}).name || '', it.tag].concat(A.FIELDS.map(function (f) { var v = it[f[0]]; return v === null || v === undefined ? '' : v; }), [k.in === null ? '' : k.in, k.transferred, k.damaged, k.current === null ? '' : k.current, k.status, k.last]));
      if (it.off) row.font = { color: { argb: 'FF9CA3AF' }, strike: true };
      else if (k.check) row.getCell(titles.length - 1).font = { bold: true, color: { argb: 'FFB91C1C' } };
    });
    Object.keys(A.KINDS).forEach(function (kind) {
      var K = A.KINDS[kind], sheet = book.addWorksheet(K.many);
      var cols = ['Date', 'List', 'Asset ID', 'Description', kind === 'damage' ? 'Qty Damaged' : kind === 'receive' ? 'Qty Received' : 'Qty Moved'];
      if (K.party) cols.push(K.party);
      if (kind === 'damage') cols.push('Damage Type', 'Action');
      cols.push(K.by);
      if (K.to) cols.push(K.to);
      cols.push(K.doc, 'Notes', 'Entered By', 'Cancelled');
      head(sheet, cols, cols.map(function (c) { return c === 'Description' ? 34 : c === 'Notes' || c === 'Cancelled' ? 30 : 15; }));
      Object.keys(doc.moves || {}).map(function (id) { return doc.moves[id]; }).filter(function (m) { return m.k === kind; })
        .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; })
        .forEach(function (m) {
          var it = doc.items[m.item] || {}, v = [m.date, (doc.lists[it.list] || {}).name || '', it.tag || '', it.desc || '', m.qty];
          if (K.party) v.push(m.party);
          if (kind === 'damage') v.push(m.type, m.action);
          v.push(m.by);
          if (K.to) v.push(m.to);
          v.push(m.doc, m.notes, m.added ? m.added.by : '', m.off ? m.off.by + ': ' + m.off.why : '');
          var row = sheet.addRow(v);
          if (m.off) row.font = { color: { argb: 'FF9CA3AF' }, strike: true };
        });
    });
    var sites = book.addWorksheet('Sites');
    head(sites, ['Site', 'Notes'], [34, 50]);
    Object.keys(doc.sites || {}).forEach(function (id) { if (!doc.sites[id].off) sites.addRow([doc.sites[id].name, doc.sites[id].notes]); });
    return book;
  }

  return { note: note, labels: labels, excel: excel, readPng: readPng, qrOf: qrOf, NOTES: NOTES, LABEL_W: LABEL_W, LABEL_H: LABEL_H };
});
