/*
 * Menu - Excel files: reading the company's menu workbooks, and writing menus ready to print.
 *
 *   GESMenuExcel.read(workbook)            -> {weeks, notes}     workbook: a loaded ExcelJS workbook
 *   GESMenuExcel.write(ExcelJS, weeks)     -> workbook
 *
 * A week to write: {menu, start, rows} with text rows (see src/domain/menu.js).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../../src/domain/menu'));
  else root.GESMenuExcel = factory(root.GVCMenu);
})(typeof self !== 'undefined' ? self : this, function (Menu) {
  'use strict';

  var COMPANY = 'GLOBAL EMIRATES SERVICES CO. LLC';

  // ------------------------------------------------------------------ reading
  var DAY = /^(SATURDAY|SUNDAY|MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY)$/;
  var MEAL = /^(BREAKFAST|LUNCH|DINNER)$/;
  var TITLE = /^(GES CAMP MANU|GES CAMP MENU|GLOBAL EMIRATES SERVICES\b.*|.*\bMENU\b.*\|.*)$/;
  var TEXT_DATE = /^(\d{1,2})-([A-Z]{3})-(\d{4})$/;
  var KEY_TITLE = 'MAIN COURSES:';

  /** What a cell shows: a date as YYYY-MM-DD, anything else as tidy text. */
  function cellText(cell) {
    var v = cell.value;
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('result' in v || 'formula' in v || 'sharedFormula' in v) v = v.result;
      else if (Array.isArray(v.richText)) v = v.richText.map(function (t) { return t.text; }).join('');
      else if ('text' in v) v = v.text && v.text.richText ? v.text.richText.map(function (t) { return t.text; }).join('') : v.text;
    }
    if (v instanceof Date) return isNaN(v) ? '' : v.toISOString().slice(0, 10);
    var s = v == null || typeof v === 'object' ? '' : Menu.cleanName(v);
    var m = TEXT_DATE.exec(s);
    var month = m ? Menu.MONTHS.findIndex(function (n) { return n.slice(0, 3).toUpperCase() === m[2]; }) : -1;
    return month < 0 ? s : m[3] + '-' + String(month + 1).padStart(2, '0') + '-' + m[1].padStart(2, '0');
  }

  /** One line of a sheet: [{text, joined: joined with the cell above, side: joined with the cell on its left}] */
  function readLine(sheet, r, columns) {
    var row = sheet.getRow(r), out = [];
    for (var c = 1; c <= columns; c++) {
      var cell = row.getCell(c), master = cell.isMerged ? cell.master : cell;
      out.push({ text: cellText(master), joined: master.row < r, side: master.col < c });
    }
    return out;
  }

  function menuOfSheet(name) {
    var n = String(name).trim().toUpperCase();
    return Menu.MENUS.find(function (m) { return n.split(/[^A-Z0-9]+/)[0] === m.name.toUpperCase(); }) || null;
  }

  function readSheet(sheet, menu, notes) {
    var weeks = [], week = null, meal = null, first = 0;
    var columns = Math.min(sheet.columnCount, 30);
    var say = function (r, text) { notes.push({ sheet: sheet.name, row: r, text: text }); };
    // "WEEK 1", the day names and the dates come in any order above a week
    var part = function (what, r) {
      if (!week || week.rows.length || week[what]) { week = { menu: menu.id, rows: [], row: r }; weeks.push(week); meal = null; }
      week[what] = true;
      return week;
    };
    for (var r = 1; r <= sheet.rowCount; r++) {
      var line = readLine(sheet, r, columns);
      var texts = line.filter(function (x) { return x.text && !x.side; }).map(function (x) { return x.text; });
      if (!texts.length) continue;
      var dayAt = line.findIndex(function (x) { return x.text === 'SATURDAY'; });
      if (texts.filter(function (t) { return DAY.test(t); }).length >= 3) { if (dayAt >= 0) first = dayAt; if (week && week.rows.length) part('days', r); continue; }
      if (texts.filter(Menu.isDate).length >= 3) {
        var at = line.findIndex(function (x) { return Menu.isDate(x.text); });
        var w = part('dated', r);
        w.start = line[at].text;
        w.dates = line.slice(at, at + 7).map(function (x) { return x.text; });
        continue;
      }
      if (texts.length === 1 && /^WEEK\s*\d*$/.test(texts[0])) { part('named', r); continue; }
      if (texts.length === 1 && MEAL.test(texts[0])) { if (week) meal = texts[0].toLowerCase(); continue; }
      if (texts.length === 1 && TITLE.test(texts[0])) continue;
      if (texts[0] === KEY_TITLE) continue; // the colour key under a week this portal wrote
      if (!week || !meal) { say(r, texts.join(' | ')); continue; }
      var rest = line.slice(first + 7).filter(function (x) { return x.text && !x.side; });
      if (rest.length) say(r, 'Outside the 7 days: ' + rest.map(function (x) { return x.text; }).join(' | '));
      var label = first > 0 ? line[first - 1].text : '';
      if (label && !menu.labels) { say(r, 'Before the first day: ' + label); label = ''; }
      var cells = [];
      for (var i = 0; i < 7; i++) {
        var x = line[first + i] || { text: '' };
        cells.push(x.joined && x.text ? Menu.JOIN : x.text);
      }
      if (!label && !cells.some(Boolean)) continue;
      week.rows.push({ id: meal.charAt(0) + week.rows.filter(function (o) { return o.meal === meal; }).length, meal: meal, label: label, d: cells });
    }
    return weeks.filter(function (x) {
      if (!x.rows.length && !x.dated) return false;
      if (!x.start) say(x.row, 'A week without dates was left out.');
      else if (!x.rows.length) say(x.row, 'The week of ' + x.start + ' has no dishes.');
      else if (!Menu.isWeekStart(x.start) || x.dates.some(function (d, i) { return d !== Menu.addDays(x.start, i); })) {
        say(x.row, 'The week of ' + x.start + ' was left out: its dates must go from Saturday to Friday.');
      } else return true;
      return false;
    }).map(function (x) { return { menu: x.menu, start: x.start, rows: Menu.cleanRows(x.rows).rows || x.rows }; });
  }

  /**
   * The menu weeks in a workbook. `notes` lists every line that was not understood, so nothing is
   * left out without saying so: [{sheet, row, text}]
   */
  function read(workbook) {
    var weeks = [], notes = [];
    workbook.worksheets.forEach(function (sheet) {
      var menu = menuOfSheet(sheet.name);
      if (menu) weeks = weeks.concat(readSheet(sheet, menu, notes));
      else notes.push({ sheet: sheet.name, row: 0, text: 'This sheet was left out: its name does not start with ' + Menu.MENUS.map(function (m) { return m.name; }).join(', ') + '.' });
    });
    return { weeks: weeks, notes: notes };
  }

  // ------------------------------------------------------------------ writing
  var NAVY = 'FF17365D', BLUE = 'FF4472C4', PALE = 'FFE5EBF1', LINE = 'FFB8C2CC', WHITE = 'FFFFFFFF';
  var LABEL_WIDTH = 15, DAY_WIDTH = 22, ROW_HEIGHT = 18, LINE_CHARS = 18, LABEL_CHARS = 14;
  // A4 sideways, in points, inside the margins; Excel prints a little larger than it measures, so some is kept free
  var SPARE = 0.93, PAGE_WIDTH = (842 - 2 * 21.6) * SPARE, PAGE_HEIGHT = (595 - 2 * 28.8) * SPARE;
  var HEAD_HEIGHT = 24 + 20 + 16 + 16, MOST_SHRINK = 1.35;
  function columnPoints(chars) { return (chars * 7 + 5) * 0.75; }

  function fill(cell, color) { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } }; }
  function font(cell, size, color, bold) { cell.font = { name: 'Arial', size: size, bold: bold !== false, color: { argb: color || 'FF1A2030' } }; }
  function center(cell) { cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; }
  function border(cell) {
    var side = { style: 'thin', color: { argb: LINE } };
    cell.border = { top: side, left: side, bottom: side, right: side };
  }
  function longest(list) { return list.reduce(function (n, s) { return Math.max(n, s === Menu.JOIN ? 0 : s.length); }, 0); }

  function rowHeight(row) { return ROW_HEIGHT + 12 * Math.max(0, Math.ceil(longest(row.d) / LINE_CHARS) - 1, Math.ceil(row.label.length / LABEL_CHARS) - 1); }
  /**
   * How to print a week: the scale (percent) and the meals that start a new page. A meal stays on one
   * page; the print is made a little smaller when that saves a page.
   */
  function printPlan(meals, width) {
    var plan = function (shrink) {
      var scale = Math.floor(99 * Math.min(1, PAGE_WIDTH / width) / shrink), room = PAGE_HEIGHT * 100 / scale - HEAD_HEIGHT, used = 0, breaks = [];
      meals.forEach(function (meal, i) {
        var need = meal.rows.reduce(function (n, r) { return n + rowHeight(r); }, 20);
        if (used && used + need > room) { breaks.push(i); used = 0; }
        used += need;
      });
      return { scale: scale, breaks: breaks };
    };
    var fewest = plan(MOST_SHRINK).breaks.length, shrink = 1;
    while (plan(shrink).breaks.length > fewest) shrink += 0.01;
    return plan(shrink);
  }

  function argb(hex) { return 'FF' + hex.slice(1).toUpperCase(); }
  /** Under the week, what the colours mean: one cell for each cuisine that has a main course. Returns the next row. */
  function writeKey(sheet, r, rows, off) {
    var used = Menu.CUISINES.filter(function (c) { return rows.some(function (x) { return Menu.mainOf(x) === c.id; }); });
    if (!used.length) return r;
    r++; // one empty line between the menu and the key
    var title = sheet.getCell(r, 1);
    title.value = KEY_TITLE; font(title, 8, NAVY); title.alignment = { horizontal: 'right', vertical: 'middle' };
    used.forEach(function (c, i) {
      var cell = sheet.getCell(r, 2 + i);
      cell.value = c.name.toUpperCase();
      font(cell, 8, argb(c.ink)); fill(cell, argb(c.fill)); center(cell); border(cell);
    });
    sheet.getRow(r).height = 16;
    return r + 1;
  }

  function writeWeek(book, week) {
    var menu = Menu.menuOf(week.menu), off = menu.labels ? 1 : 0, last = off + 7;
    var month = Menu.monthOf(week.start), no = Menu.weekNumber(week.start);
    var meals = Menu.meals(week.rows), print = printPlan(meals, off * columnPoints(LABEL_WIDTH) + 7 * columnPoints(DAY_WIDTH));
    var sheet = book.addWorksheet(menu.name + ' ' + Menu.monthName(month).slice(0, 3) + ' W' + no, {
      pageSetup: {
        paperSize: 9, orientation: 'landscape', scale: print.scale, horizontalCentered: true, printTitlesRow: '1:4',
        margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.15, footer: 0.15 },
      },
      headerFooter: { oddFooter: '&L&8' + menu.name + ' menu, ' + Menu.weekText(week.start) + '&R&8Page &P of &N' },
      views: [{ state: 'frozen', xSplit: off, ySplit: 4 }],
    });
    for (var c = 1; c <= last; c++) sheet.getColumn(c).width = c <= off ? LABEL_WIDTH : DAY_WIDTH;

    var band = function (r, text, size, height, color) {
      sheet.mergeCells(r, 1, r, last);
      var cell = sheet.getCell(r, 1);
      cell.value = text; font(cell, size, WHITE); center(cell); fill(cell, color);
      sheet.getRow(r).height = height;
    };
    band(1, COMPANY, 14, 24, NAVY);
    band(2, (menu.name + ' menu  |  ' + Menu.monthName(month) + '  |  Week ' + no + '  |  ' + Menu.weekText(week.start)).toUpperCase(), 11, 20, NAVY);
    for (var i = 0; i <= 7; i++) {
      if (!i && !off) continue;
      var name = sheet.getCell(3, i + off), date = sheet.getCell(4, i + off);
      if (i) {
        name.value = Menu.DAYS[i - 1].toUpperCase();
        date.value = new Date(Menu.addDays(week.start, i - 1) + 'T00:00:00Z');
        date.numFmt = 'dd-mmm-yyyy';
      }
      [name, date].forEach(function (cell) { fill(cell, PALE); center(cell); border(cell); });
      font(name, 10); font(date, 9, null, false);
    }
    sheet.getRow(3).height = sheet.getRow(4).height = 16;

    var r = 5;
    meals.forEach(function (meal, k) {
      if (print.breaks.indexOf(k) >= 0) sheet.getRow(r - 1).addPageBreak();
      band(r++, meal.name.toUpperCase(), 11, 20, BLUE);
      var top = r;
      meal.rows.forEach(function (x) {
        var main = Menu.cuisineOf(Menu.mainOf(x));
        sheet.getRow(r).height = rowHeight(x);
        for (var c = 1; c <= last; c++) {
          var cell = sheet.getCell(r, c), text = c <= off ? x.label : x.d[c - 1 - off];
          if (text && text !== Menu.JOIN) cell.value = text;
          font(cell, c <= off ? 8 : 9, main ? argb(main.ink) : c <= off ? NAVY : null); center(cell); border(cell);
          if (main) fill(cell, argb(main.fill));
          else if (c <= off) fill(cell, 'FFF5F7FA');
        }
        r++;
      });
      var merge = function (spans, col) {
        spans.forEach(function (n, k) { if (n > 1) sheet.mergeCells(top + k, col, top + k + n - 1, col); });
      };
      if (off) merge(Menu.labelSpans(meal.rows), 1);
      for (var d = 0; d < 7; d++) merge(Menu.daySpans(meal.rows, d), d + 1 + off);
    });
    r = writeKey(sheet, r, week.rows, off);
    sheet.pageSetup.printArea = 'A1:' + sheet.getColumn(last).letter + (r - 1);
  }

  /** One sheet for each week, each ready to print on A4. */
  function write(ExcelJS, weeks) {
    var book = new ExcelJS.Workbook();
    book.creator = 'GES Operations Portal';
    weeks.forEach(function (w) { writeWeek(book, w); });
    return book;
  }

  return { read: read, write: write, COMPANY: COMPANY };
});
