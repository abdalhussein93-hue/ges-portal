/*
 * Menu Costing - a recipe book in Excel: recipes with their materials, how each is made, its allergens and
 * portion, which replace the old recipes in one step (MenuCostService.replaceRecipes).
 *
 *   GESRecipeBook.write(ExcelJS, book)        -> workbook     book: {title, recipes, materials} as read() gives them
 *   GESRecipeBook.read(workbook, guide)       -> {recipes, materials, problems}
 *     recipes:   [{name, yield, lines: [{name, q, u}], info: {method, allergens, portion, check: {g, name}|null}, share, row}]
 *     materials: [{name, unit, about}]      every material the recipes use
 *     problems:  [{sheet, row, text}]       a book with problems is not used at all: nothing is guessed
 *   guide: the portion guide of Menu Costing (Cost.guideOf); "Portion guide line" is one of its names.
 *
 * No prices: the prices come from Daily Costing, through the materials.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../../src/domain/menu'), require('../../../src/domain/menu-cost'));
  else root.GESRecipeBook = factory(root.GVCMenu, root.GVCMenuCost);
})(typeof self !== 'undefined' ? self : this, function (Menu, Cost) {
  'use strict';

  var MARK = 'RECIPE BOOK';
  var RECIPES = ['Recipe', 'For people', 'Material', 'Quantity', 'Unit'];
  var DETAILS = ['Recipe', 'Portion per person', 'Allergens', 'Share of people (%)', 'Portion guide line', 'Main material', 'Method'];
  var MATERIALS = ['Material', 'Unit', 'What it is'];

  function text(cell) {
    var v = cell.value;
    if (v && typeof v === 'object') v = 'result' in v ? v.result : Array.isArray(v.richText) ? v.richText.map(function (t) { return t.text; }).join('') : v.text;
    return v === null || v === undefined ? '' : String(v).trim();
  }
  var same = function (s) { return Cost.tidy(s).toUpperCase(); };
  function headOk(sheet, head) { return !!sheet && head.every(function (h, i) { return text(sheet.getCell(1, i + 1)) === h; }); }

  // ------------------------------------------------------------------ reading
  function read(workbook, guide) {
    var out = { recipes: [], materials: [], problems: [] };
    var say = function (sheet, row, t) { out.problems.push({ sheet: sheet, row: row, text: t }); };
    var cover = workbook.getWorksheet('Recipe book'), rs = workbook.getWorksheet('Recipes'), ds = workbook.getWorksheet('Details'), ms = workbook.getWorksheet('Materials');
    if (!cover || text(cover.getCell(1, 1)) !== MARK || !headOk(rs, RECIPES) || !headOk(ds, DETAILS) || !headOk(ms, MATERIALS)) {
      say('', 0, 'This is not a recipe book file: it needs the sheets "Recipe book", "Recipes", "Details" and "Materials".');
      return out;
    }

    // materials
    var mats = {};
    for (var r = 2; r <= ms.rowCount; r++) {
      var mName = Cost.tidy(text(ms.getCell(r, 1))), mUnit = Cost.unitName(text(ms.getCell(r, 2)));
      if (!mName && !mUnit) continue;
      if (!mName || mName.length > 90 || Menu.nameProblem(Menu.cleanName(mName))) { say('Materials', r, (mName || 'A material') + ': write a name in English letters (at most 90).'); continue; }
      if (!mUnit) { say('Materials', r, mName + ': write its unit (kg, ltr or pc).'); continue; }
      if (mats[same(mName)]) { say('Materials', r, mName + ' is in the list twice.'); continue; }
      mats[same(mName)] = { name: mName, unit: mUnit, about: Cost.tidy(text(ms.getCell(r, 3))).slice(0, 200), used: false };
    }

    // recipes and their lines
    var current = null, names = {};
    for (r = 2; r <= rs.rowCount; r++) {
      var name = text(rs.getCell(r, 1)), people = text(rs.getCell(r, 2)), mat = Cost.tidy(text(rs.getCell(r, 3))), qText = text(rs.getCell(r, 4)), unit = Cost.unitName(text(rs.getCell(r, 5)));
      if (name) {
        current = { name: Menu.cleanName(name), yield: Number(people), lines: [], info: { method: [], allergens: [], portion: '', check: null }, share: 100, row: r };
        var bad = Menu.nameProblem(current.name);
        if (bad) say('Recipes', r, bad);
        if (!Number.isInteger(current.yield) || current.yield < 1 || current.yield > Cost.MAX_YIELD) say('Recipes', r, current.name + ': "For people" must be a whole number.');
        if (names[Menu.bareName(current.name)]) say('Recipes', r, current.name + ' is in the file twice.');
        names[Menu.bareName(current.name)] = current;
        out.recipes.push(current);
      }
      if (!mat && !qText) continue;
      if (!current) { say('Recipes', r, 'A material without a recipe name above it.'); continue; }
      var m = mats[same(mat)], q = Number(qText);
      if (!m) { say('Recipes', r, current.name + ': "' + mat + '" is not on the sheet "Materials".'); continue; }
      if (!(q > 0) || q > 1000000) { say('Recipes', r, current.name + ': the quantity of ' + m.name + ' must be a number above 0.'); continue; }
      if (!Cost.unitSize({ unit: m.unit, units: [] }, unit || m.unit)) { say('Recipes', r, current.name + ': ' + m.name + ' is counted in ' + m.unit + ', not in "' + unit + '".'); continue; }
      m.used = true;
      current.lines.push({ name: m.name, q: q, u: unit || m.unit });
    }
    out.recipes.forEach(function (x) {
      if (!x.lines.length) say('Recipes', x.row, x.name + ' has no materials.');
      if (x.lines.length > Cost.MAX_LINES) say('Recipes', x.row, x.name + ': a recipe can have at most ' + Cost.MAX_LINES + ' materials.');
    });

    // details
    var rows = (guide && guide.rows) || [], seen = {};
    for (r = 2; r <= ds.rowCount; r++) {
      var dName = Menu.cleanName(text(ds.getCell(r, 1)));
      if (!dName) continue;
      var x = names[Menu.bareName(dName)];
      if (!x) { say('Details', r, dName + ' is not on the sheet "Recipes".'); continue; }
      if (seen[x.name]) { say('Details', r, x.name + ' has details twice.'); continue; }
      seen[x.name] = true;
      x.info.portion = Cost.tidy(text(ds.getCell(r, 2)));
      var al = text(ds.getCell(r, 3)).split(/[,;\n]+/).map(function (a) { return a.trim().toLowerCase(); }).filter(Boolean);
      var odd = al.filter(function (a) { return Cost.ALLERGENS.indexOf(a) < 0; });
      if (odd.length) say('Details', r, x.name + ': "' + odd.join(', ') + '" is not an allergen of the list (' + Cost.ALLERGENS.join(', ') + ').');
      x.info.allergens = al.filter(function (a) { return Cost.ALLERGENS.indexOf(a) >= 0; });
      var shareText = text(ds.getCell(r, 4));
      if (shareText) {
        var share = Number(shareText.replace('%', ''));
        if (!Number.isInteger(share) || share < 1 || share > 100) say('Details', r, x.name + ': the share must be a whole number from 1 to 100.'); else x.share = share;
      }
      var gName = text(ds.getCell(r, 5)), main = Cost.tidy(text(ds.getCell(r, 6)));
      if (gName || main) {
        var g = rows.filter(function (row) { return row.name.toUpperCase() === gName.toUpperCase(); })[0];
        if (!g) say('Details', r, x.name + ': "' + gName + '" is not a line of the portion guide.');
        else if (!x.lines.some(function (l) { return same(l.name) === same(main); })) say('Details', r, x.name + ': the main material "' + main + '" is not in its recipe.');
        else x.info.check = { g: g.id, name: main };
      }
      x.info.method = text(ds.getCell(r, 7)).split(/\r?\n/).map(function (s) { return Cost.tidy(s).replace(/^\d+\s*[.)]\s*/, ''); }).filter(Boolean);
    }
    out.recipes.forEach(function (x) { if (!seen[x.name]) say('Details', 0, x.name + ' has no line on the sheet "Details".'); });
    Object.keys(mats).forEach(function (k) { if (mats[k].used) out.materials.push({ name: mats[k].name, unit: mats[k].unit, about: mats[k].about }); });
    out.recipes = out.recipes.map(function (x) { return { name: x.name, yield: x.yield, lines: x.lines, info: x.info, share: x.share, row: x.row }; });
    return out;
  }

  // ------------------------------------------------------------------ writing
  var BROWN = 'FF7C2D12', PALE = 'FFFBEFE3', LINE = 'FFD6DCE3';
  function box(cell) { var s = { style: 'thin', color: { argb: LINE } }; cell.border = { top: s, left: s, bottom: s, right: s }; }
  function head(sheet, titles, widths) {
    widths.forEach(function (w, i) { sheet.getColumn(i + 1).width = w; });
    var row = sheet.getRow(1);
    titles.forEach(function (t, i) { var c = row.getCell(i + 1); c.value = t; c.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BROWN } }; box(c); });
  }
  /** book: {title, notes: [lines], recipes, materials} with guide line names in info.check.guide */
  function write(ExcelJS, book) {
    var wb = new ExcelJS.Workbook();
    wb.creator = 'GES Operations Portal';
    var cover = wb.addWorksheet('Recipe book');
    cover.getColumn(1).width = 110;
    [MARK, book.title || '', ''].concat(book.notes || []).forEach(function (t, i) { var c = cover.getCell(i + 1, 1); c.value = t; c.font = { name: 'Arial', size: i ? 10 : 13, bold: i < 2, color: { argb: i ? 'FF1A2030' : BROWN } }; });

    var rs = wb.addWorksheet('Recipes', { views: [{ state: 'frozen', ySplit: 1 }] }), r = 2;
    head(rs, RECIPES, [36, 11, 40, 11, 8]);
    book.recipes.forEach(function (x) {
      x.lines.forEach(function (l, i) {
        var row = rs.getRow(r++);
        row.values = [i ? null : x.name, i ? null : x.yield, l.name, l.q, l.u];
        for (var c = 1; c <= 5; c++) { var cell = row.getCell(c); cell.font = { name: 'Arial', size: 10, bold: c === 1 }; box(cell); if (!i) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PALE } }; }
      });
    });

    var ds = wb.addWorksheet('Details', { views: [{ state: 'frozen', ySplit: 1 }] });
    head(ds, DETAILS, [36, 30, 22, 12, 30, 30, 110]);
    book.recipes.forEach(function (x, i) {
      var row = ds.getRow(i + 2), c = x.info.check;
      row.values = [x.name, x.info.portion || null, x.info.allergens.map(function (a) { return a[0].toUpperCase() + a.slice(1); }).join(', ') || null, x.share < 100 ? x.share : null,
        c ? c.guide : null, c ? c.name : null, x.info.method.map(function (s, k) { return (k + 1) + '. ' + s; }).join('\n') || null];
      for (var k = 1; k <= 7; k++) { var cell = row.getCell(k); cell.font = { name: 'Arial', size: 10, bold: k === 1 }; cell.alignment = { vertical: 'top', wrapText: k === 7 || k === 2 }; box(cell); }
    });

    var ms = wb.addWorksheet('Materials', { views: [{ state: 'frozen', ySplit: 1 }] });
    head(ms, MATERIALS, [40, 8, 70]);
    book.materials.forEach(function (m, i) { var row = ms.getRow(i + 2); row.values = [m.name, m.unit, m.about || null]; for (var k = 1; k <= 3; k++) { row.getCell(k).font = { name: 'Arial', size: 10 }; box(row.getCell(k)); } });
    return wb;
  }

  return { read: read, write: write, MARK: MARK };
});
