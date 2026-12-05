/*
 * Daily Costing: loading a supplier price list on the Prices page, safely.
 *
 * "Load price file" now also reads the Excel price list (.xlsx) and CSV. Nothing is saved here: the
 * prices are put into the page's "new price" column, and the person still uses the app's own
 * "Review & approve" (with its date) to save them.
 *   - Items are matched by item code; leading zeros and spaces do not matter ("6020101058" is
 *     "06020101058"). Items not in the file keep their price; file rows we do not use are ignored.
 *   - Empty, 0 or unreadable prices are skipped.
 *   - Only changes smaller than the limit (30 % unless changed) are loaded by themselves.
 *   - Everything else is listed under "Check these" with both packings. Price lists often give the
 *     price of a whole carton ("CTN 24 TIN X 425 GMS") while the app counts single tins: the
 *     price of one piece is then suggested. The person chooses for each: keep, file price, per
 *     piece, or a price they type.
 * A JSON price file still goes to the app's own loader. Loaded in <head>; it replaces the app's
 * importPrices() once the app's script has run.
 */
(function () {
  'use strict';
  /* global db, state, item, priceFor, normRef, money, qfmt, esc, toast, showModal, closeModal, drawPrices, monthLabel */
  var DEFAULT_LIMIT = 30;

  // ------------------------------------------------------------------ reading .xlsx (zip + XML)
  function u16(b, i) { return b[i] | (b[i + 1] << 8); }
  function u32(b, i) { return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0; }
  /** The files inside a zip: {name: async () => text}. */
  function unzip(buf) {
    var b = new Uint8Array(buf), end = -1;
    for (var i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(b, i) === 0x06054b50) { end = i; break; }
    if (end < 0) throw new Error('This is not an Excel (.xlsx) file.');
    var count = u16(b, end + 10), at = u32(b, end + 16), files = {};
    for (var n = 0; n < count; n++) {
      if (u32(b, at) !== 0x02014b50) throw new Error('The Excel file is damaged.');
      var method = u16(b, at + 10), size = u32(b, at + 20), nameLen = u16(b, at + 28);
      var extraLen = u16(b, at + 30), commentLen = u16(b, at + 32), local = u32(b, at + 42);
      var name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + nameLen));
      files[name] = reader(b, local, size, method);
      at += 46 + nameLen + extraLen + commentLen;
    }
    return files;
  }
  function reader(b, local, size, method) {
    return function () {
      var start = local + 30 + u16(b, local + 26) + u16(b, local + 28), data = b.subarray(start, start + size);
      if (method === 0) return Promise.resolve(new TextDecoder().decode(data));
      if (method !== 8) return Promise.reject(new Error('This Excel file uses a format the page cannot read. Save it again as .xlsx.'));
      if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('This browser cannot open Excel files. Use Chrome or Edge.'));
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
  }
  function xml(text) { return new DOMParser().parseFromString(text, 'application/xml'); }
  function tags(node, name) { return Array.prototype.slice.call(node.getElementsByTagName(name)); }
  function colIndex(ref) {
    var letters = String(ref).replace(/\d+$/, ''), n = 0;
    for (var i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
    return n - 1;
  }
  /** The first sheet of an .xlsx as rows of text cells. */
  async function readXlsx(buf) {
    var files = unzip(buf);
    var wb = files['xl/workbook.xml'];
    if (!wb) throw new Error('This is not an Excel (.xlsx) file.');
    var book = xml(await wb()), first = tags(book, 'sheet')[0];
    if (!first) throw new Error('The Excel file has no sheet.');
    var rid = first.getAttribute('r:id') || first.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    var target = 'xl/worksheets/sheet1.xml';
    if (files['xl/_rels/workbook.xml.rels']) {
      tags(xml(await files['xl/_rels/workbook.xml.rels']()), 'Relationship').forEach(function (r) {
        if (r.getAttribute('Id') === rid) {
          var t = r.getAttribute('Target');
          target = t.charAt(0) === '/' ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
        }
      });
    }
    var shared = [];
    if (files['xl/sharedStrings.xml']) {
      shared = tags(xml(await files['xl/sharedStrings.xml']()), 'si').map(function (si) {
        return tags(si, 't').filter(function (t) { return !t.closest || !t.closest('rPh'); }).map(function (t) { return t.textContent; }).join('');
      });
    }
    if (!files[target]) throw new Error('The Excel file has no readable sheet.');
    var sheet = xml(await files[target]()), rows = [];
    tags(sheet, 'row').forEach(function (r) {
      var row = [];
      tags(r, 'c').forEach(function (c) {
        var t = c.getAttribute('t'), v = tags(c, 'v')[0], text;
        if (t === 's') text = v ? shared[Number(v.textContent)] : '';
        else if (t === 'inlineStr') text = tags(c, 't').map(function (x) { return x.textContent; }).join('');
        else text = v ? v.textContent : '';
        row[colIndex(c.getAttribute('r'))] = text == null ? '' : String(text);
      });
      rows.push(row);
    });
    return rows;
  }
  function readCsv(text) {
    return text.split(/\r?\n/).map(function (line) {
      var out = [], cur = '', q = false;
      for (var i = 0; i < line.length; i++) {
        var ch = line[i];
        if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
        else if (ch === '"') q = true;
        else if (ch === ',') { out.push(cur); cur = ''; }
        else cur += ch;
      }
      out.push(cur);
      return out;
    });
  }

  // ------------------------------------------------------------------ the price list
  function clean(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function codeKey(ref) { return normRef(ref).replace(/^0+/, ''); }
  function round4(n) { return Math.round(n * 10000) / 10000; }
  /** The column numbers of the code, price, description and packing, from the heading row. */
  function columns(rows) {
    for (var r = 0; r < Math.min(rows.length, 15); r++) {
      var row = rows[r] || [], cols = { head: r, ref: -1, price: -1, desc: -1, pack: [] };
      row.forEach(function (cell, i) {
        var h = clean(cell).toLowerCase();
        if (!h) return;
        if (cols.ref < 0 && /(item\s*ref|item\s*code|^ref|^code|item\s*no)/.test(h)) cols.ref = i;
        else if (/(price|cost|rate)/.test(h)) cols.price = i; // the last price heading wins ("Avg cost")
        else if (cols.desc < 0 && /desc/.test(h)) cols.desc = i;
        else if (/pack|unit|uom/.test(h)) cols.pack.push(i);
      });
      if (cols.ref >= 0 && cols.price >= 0) {
        // a packing heading over two columns ("Packing" | blank): take the blank one beside it too
        cols.pack.slice().forEach(function (i) { if (i + 1 !== cols.price && i + 1 !== cols.ref && i + 1 !== cols.desc && !clean(row[i + 1])) cols.pack.push(i + 1); });
        return cols;
      }
    }
    return null;
  }
  /** {key: {ref, desc, pack, price}} plus what could not be used. */
  function priceList(rows) {
    var cols = columns(rows);
    if (!cols) throw new Error('The file needs a heading row with the item code (e.g. "Item Ref") and the price (e.g. "Avg cost").');
    var list = {}, skipped = [], conflicts = [], rowsRead = 0;
    for (var r = cols.head + 1; r < rows.length; r++) {
      var row = rows[r] || [], key = codeKey(row[cols.ref]);
      if (!key) continue;
      rowsRead++;
      var raw = clean(row[cols.price]).replace(/,/g, ''), price = Number(raw);
      var entry = {
        ref: clean(row[cols.ref]), desc: cols.desc >= 0 ? clean(row[cols.desc]) : '',
        pack: cols.pack.map(function (i) { return clean(row[i]); }).filter(function (s, i, all) { return s && all.indexOf(s) === i; }).join(' '), // "KG" | "KG" -> "KG"
        price: round4(price)
      };
      if (!raw || !isFinite(price) || price <= 0) { skipped.push(entry); continue; }
      if (list[key] && Math.abs(list[key].price - entry.price) > 1e-9) conflicts.push([list[key], entry]);
      if (!list[key]) list[key] = entry;
    }
    return { list: list, skipped: skipped, conflicts: conflicts, rowsRead: rowsRead };
  }

  /** "CTN 24 TIN X 425 GMS" -> 24: how many pieces the file's price is for (1 when it is not a pack). */
  function piecesIn(pack) {
    var s = clean(pack).toUpperCase().replace(/(\d),(\d{3})/g, '$1$2');
    var m = s.match(/^(?:CTN|C\/S|CS|CASE|BOX|OUT|OUTER|DOZ|BAG|PACK)\s*(\d+(?:\.\d+)?)\s*(X\s*)?([A-Z]+)/);
    // "BAG 25 KG" is one bag of 25 kg, not 25 pieces
    var n = m && !(!m[2] && /^(KG|KGS|G|GM|GMS|GRM|GRMS|L|LT|LTR|LTRS|ML|OZ|LB|LBS|GAL|GLN)$/.test(m[3])) ? Number(m[1]) : 1;
    return n > 1 && n <= 5000 ? n : 1;
  }
  /** How far apart two prices are, as a ratio (1 = the same). */
  function apart(a, b) { return a > 0 && b > 0 ? Math.max(a, b) / Math.min(a, b) : Infinity; }
  function pct(oldP, newP) { return oldP > 0 ? (newP - oldP) / oldP * 100 : Infinity; }
  function monthBefore(mk) {
    var y = Number(mk.slice(0, 4)), m = Number(mk.slice(5, 7)) - 1;
    if (m < 1) { m = 12; y--; }
    return y + '-' + String(m).padStart(2, '0');
  }
  function pctText(p) { return isFinite(p) ? (p > 0 ? '+' : '') + Math.round(p) + '%' : 'new'; }

  /** Compares the list with the items' prices for the month on the page. */
  function compare(read, limit) {
    var mk = state.priceMonth, prev = monthBefore(mk), out = { auto: [], check: [], same: 0, missing: [], prev: prev };
    db.items.forEach(function (it) {
      var k = codeKey(it.ref), f = k ? read.list[k] : null;
      if (!f) { out.missing.push(it); return; }
      var oldP = priceFor(it, mk), newP = f.price;
      if (Math.abs(newP - oldP) < 1e-9) { out.same++; return; }
      var row = { it: it, f: f, oldP: oldP, newP: newP, pct: pct(oldP, newP) };
      if (oldP > 0 && Math.abs(row.pct) < limit) { out.auto.push(row); return; }
      var n = piecesIn(f.pack);
      if (n > 1) {
        var each = round4(newP / n);
        // only when the price of one piece is nearer the price now than the carton price is
        if (!(oldP > 0) || apart(each, oldP) < apart(newP, oldP)) { row.each = each; row.n = n; row.eachPct = pct(oldP, each); }
      }
      // a price chosen for the month before (e.g. November, loading December): offered, and chosen at first
      var prevP = priceFor(it, prev), setThen = Object.keys(it.prices || {}).some(function (k) { return k.slice(0, 7) === prev; });
      if (setThen && prevP > 0 && Math.abs(prevP - oldP) > 1e-9) { row.prevP = prevP; row.def = 'prev'; }
      out.check.push(row);
    });
    return out;
  }

  // ------------------------------------------------------------------ the screen
  var current = null; // {name, read, limit, result, choice: {itemId: 'keep'|'file'|'each'|number}}

  function packText(s) { return s ? esc(s) : '<span class="px-muted">—</span>'; }
  function changeCell(p) {
    return '<span class="' + (p > 0 ? 'px-up' : p < 0 ? 'px-down' : '') + '">' + pctText(p) + '</span>';
  }

  function openReview() {
    var c = current, r = c.result, mk = state.priceMonth;
    var checkRows = r.check.map(function (x) {
      var ch = choiceOf(x), typed = typeof ch === 'number';
      return '<tr data-px="' + esc(x.it.id) + '">' +
        '<td class="L"><b>' + esc(x.it.desc) + '</b><br><span class="ref">' + esc(x.it.ref) + '</span></td>' +
        '<td class="L px-pack"><span class="px-lbl">System</span> ' + packText(x.it.pack) + '<br><span class="px-lbl">File</span> ' + packText(x.f.pack) + '</td>' +
        '<td class="t-r">' + (x.oldP > 0 ? money(x.oldP) : '<span class="px-muted">no price</span>') + '</td>' +
        '<td class="t-r">' + money(x.newP) + '<br>' + changeCell(x.pct) + '</td>' +
        '<td class="t-r">' + (x.each != null ? money(x.each) + '<br><span class="px-muted">÷ ' + qfmt(x.n) + '</span> ' + changeCell(x.eachPct) : '<span class="px-muted">—</span>') + '</td>' +
        '<td class="L"><select class="sel px-choice">' +
          '<option value="keep"' + (ch === 'keep' ? ' selected' : '') + '>Keep the price now</option>' +
          (x.prevP != null ? '<option value="prev"' + (ch === 'prev' ? ' selected' : '') + '>Same as ' + esc(monthLabel(r.prev).split(' ')[0]) + ': ' + money(x.prevP) + '</option>' : '') +
          '<option value="file"' + (ch === 'file' ? ' selected' : '') + '>Use file price ' + money(x.newP) + '</option>' +
          (x.each != null ? '<option value="each"' + (ch === 'each' ? ' selected' : '') + '>Use per piece ' + money(x.each) + '</option>' : '') +
          '<option value="type"' + (typed ? ' selected' : '') + '>Type a price…</option></select>' +
          '<input class="qty-in px-typed" type="number" min="0" step="any" placeholder="price"' + (typed ? ' value="' + ch + '"' : ' hidden') + '></td></tr>';
    }).join('');
    var nEach = r.check.filter(eachFits).length;
    var nPrev = r.check.filter(function (x) { return x.prevP != null; }).length;
    var html = '<h3>Price file: ' + esc(c.name) + '</h3>' +
      '<div class="msub">Compared with the prices of <b>' + esc(monthLabel(mk)) + '</b>. Nothing is saved yet: the prices you load go into the “New price” column, ' +
      'then use <b>Review &amp; approve</b> and choose the date.</div>' +
      '<div class="body">' +
      '<div class="px-sum">' +
        sumBox('Your items in the file', r.auto.length + r.check.length + r.same) +
        sumBox('Same price', r.same) +
        sumBox('Load now (change under ' + c.limit + '%)', r.auto.length, 'good') +
        sumBox('Check these', r.check.length, r.check.length ? 'warn' : '') +
        sumBox('Not in the file (kept)', r.missing.length) +
      '</div>' +
      '<div class="px-limit">Load by itself when the change is less than <input class="qty-in" id="pxLimit" type="number" min="1" max="1000" step="1" value="' + c.limit + '"> %' +
        (c.read.skipped.length ? ' · <span class="px-muted">' + c.read.skipped.length + ' file rows without a price skipped</span>' : '') +
        (c.read.conflicts.length ? ' · <span class="px-up">' + c.read.conflicts.length + ' codes appear twice with different prices: the first is used</span>' : '') + '</div>' +
      (r.check.length
        ? '<div class="px-h">Check these: a big change, or no price now. Nothing is loaded for them unless you choose it.' +
          (nPrev ? ' ' + nPrev + ' got their own price in ' + esc(monthLabel(r.prev)) + ': that price is chosen for them.' : '') +
          (nEach ? ' <button class="btn ghost sm" id="pxEach">Use “per piece” for the ' + nEach + ' cartons within ' + c.limit + '%</button>' : '') + '</div>' +
          '<div class="px-scroll"><table class="mini px-table"><thead><tr><th class="L">Item</th><th class="L">Packing</th><th class="t-r">Price now</th>' +
          '<th class="t-r">File price</th><th class="t-r">Per piece</th><th class="L">Use</th></tr></thead><tbody>' + checkRows + '</tbody></table></div>'
        : '<div class="px-h">No big changes: every changed price is within ' + c.limit + '%.</div>') +
      (r.missing.length ? '<details class="px-missing"><summary>' + r.missing.length + ' of your items are not in the file (their prices stay)</summary><div>' +
        r.missing.map(function (it) { return esc(it.desc) + ' <span class="ref">' + esc(it.ref) + '</span>'; }).join('<br>') + '</div></details>' : '') +
      '</div><div class="actions"><button class="btn ghost" id="pxCancel">Cancel</button><button class="btn primary" id="pxLoad"></button></div>';
    showModal(html);
    $('#modal').classList.add('px-wide');
    countLoad();

    $('#pxCancel').onclick = function () { current = null; closeModal(); };
    $('#pxLimit').onchange = function () {
      var v = Math.max(1, Math.min(1000, Number(this.value) || DEFAULT_LIMIT));
      c.limit = v; c.result = compare(c.read, v); c.choice = {}; openReview();
    };
    var each = $('#pxEach');
    if (each) each.onclick = function () {
      r.check.forEach(function (x) { if (eachFits(x)) c.choice[x.it.id] = 'each'; });
      openReview();
    };
    [].forEach.call(document.querySelectorAll('#modal [data-px]'), function (tr) {
      var sel = tr.querySelector('.px-choice'), inp = tr.querySelector('.px-typed'), id = tr.dataset.px;
      sel.onchange = function () {
        inp.hidden = sel.value !== 'type';
        if (sel.value === 'type') { c.choice[id] = Number(inp.value) > 0 ? Number(inp.value) : 'keep'; inp.focus(); }
        else c.choice[id] = sel.value;
        countLoad();
      };
      inp.onchange = function () { var v = Number(inp.value); c.choice[id] = v > 0 ? round4(v) : 'keep'; countLoad(); };
    });
    $('#pxLoad').onclick = load;
  }
  /** What is chosen for a row: the person's choice, else the month before's price, else keep. */
  function choiceOf(x) { var ch = current.choice[x.it.id]; return ch != null ? ch : x.def || 'keep'; }
  /** A carton whose price per piece is within the limit, and nothing chosen for it yet. */
  function eachFits(x) { return x.each != null && x.oldP > 0 && Math.abs(x.eachPct) < current.limit && current.choice[x.it.id] == null && !x.def; }
  function sumBox(k, v, kind) { return '<div class="px-box ' + (kind || '') + '"><b>' + v + '</b><span>' + k + '</span></div>'; }
  function $(s) { return document.querySelector(s); }

  /** The prices that will go into the "New price" column: {itemId: price}. */
  function chosen() {
    var c = current, out = {};
    c.result.auto.forEach(function (x) { out[x.it.id] = x.newP; });
    c.result.check.forEach(function (x) {
      var ch = choiceOf(x);
      if (ch === 'prev' && x.prevP != null) out[x.it.id] = x.prevP;
      else if (ch === 'file') out[x.it.id] = x.newP;
      else if (ch === 'each' && x.each != null) out[x.it.id] = x.each;
      else if (typeof ch === 'number' && ch > 0) out[x.it.id] = ch;
    });
    Object.keys(out).forEach(function (id) { if (Math.abs(out[id] - priceFor(item(id), state.priceMonth)) < 1e-9) delete out[id]; });
    return out;
  }
  function countLoad() {
    var n = Object.keys(chosen()).length, b = $('#pxLoad');
    if (!b) return;
    b.textContent = n ? 'Load ' + n + ' price' + (n !== 1 ? 's' : '') + ' for review' : 'Nothing to load';
    b.disabled = !n;
  }
  function load() {
    var prices = chosen(), n = Object.keys(prices).length;
    if (!n) return;
    state.priceEdits = state.priceEdits || {};
    Object.keys(prices).forEach(function (id) { state.priceEdits[id] = prices[id]; });
    state.priceChangedOnly = true;
    current = null; closeModal();
    var box = document.getElementById('pChanged'); if (box) box.checked = true;
    drawPrices();
    toast(n + ' new price' + (n !== 1 ? 's' : '') + ' loaded — check them, then click “Review & approve”', 'ok');
  }

  // ------------------------------------------------------------------ install
  async function importFile(e, original) {
    var input = e.target, f = input.files && input.files[0];
    if (!f) return;
    var name = f.name.toLowerCase();
    if (/\.json$/.test(name)) return original.call(this, e);
    try {
      if (/\.xls$/.test(name)) throw new Error('This is an old Excel file (.xls). Open it in Excel and save it as .xlsx.');
      var rows = /\.(csv|txt)$/.test(name) ? readCsv(await f.text()) : await readXlsx(await f.arrayBuffer());
      var read = priceList(rows);
      if (!Object.keys(read.list).length) throw new Error('No item codes with a price were found in the file.');
      current = { name: f.name, read: read, limit: DEFAULT_LIMIT, choice: {} };
      current.result = compare(read, current.limit);
      openReview();
    } catch (err) {
      console.error(err);
      toast(err.message || 'The price file could not be read', 'warn');
    } finally { input.value = ''; }
  }

  function install() {
    var original = window.importPrices;
    window.importPrices = function (e) { return importFile.call(this, e, original); };
    var view = window.viewPrices;
    window.viewPrices = function () {
      view.apply(this, arguments);
      var input = document.getElementById('pFile');
      if (input) { input.accept = '.xlsx,.csv,.json,.txt'; input.onchange = window.importPrices; }
      var b = document.getElementById('pImport');
      if (b) b.title = 'Excel (.xlsx) or CSV price list: item code and price';
    };
    var close = window.closeModal;
    window.closeModal = function () { var m = document.getElementById('modal'); if (m) m.classList.remove('px-wide'); return close.apply(this, arguments); };
  }
  if (typeof module !== 'undefined' && module.exports) { // the unit tests (Node)
    module.exports = { piecesIn: piecesIn, columns: columns, readCsv: readCsv, apart: apart };
    return;
  }
  document.addEventListener('DOMContentLoaded', function () {
    try { install(); }
    catch (e) { console.error(e); window.GESPortal && window.GESPortal.notice('pxfail', 'Loading price files could not start: ' + e.message, { kind: 'error' }); }
  });
})();
