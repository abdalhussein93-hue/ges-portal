/*
 * Duty Board - a calmer, easier screen. Loaded last (after duty-plus.js); it only moves and relabels
 * the page's own controls, so every button keeps the function it had. Nothing here saves data.
 *
 *  - The top bar keeps the day, the views, "+ Add duty" and "Staff". The rest goes into "More ▾"
 *    (Summary, Tasks, Rules, Excel, Print, backups) and the timeline settings (start, hours, snap,
 *    zoom) into "⚙ View".
 *  - "Reset to sample" is removed: on the portal it would replace a department's real roster.
 *  - The footer says where the data is kept (the portal server, not this browser).
 *  - Coverage in plain words and hours: green = enough people, amber = below a task's minimum,
 *    red = nobody on duty. The sidebar counts hours instead of 15-minute slots.
 *  - Warning badges say "warning(s)".
 */
(function () {
  'use strict';
  /* global S, renderBoard, renderStats, covPeak, covGaps, covShort */
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, html) { var x = document.createElement(tag); if (cls) x.className = cls; if (html != null) x.innerHTML = html; return x; }
  function safely(fn) { try { fn(); } catch (e) { console.error('[duty-look]', e); } }
  function hours(slots) {
    var h = slots * ((S && S.config && Number(S.config.snap)) || 15) / 60;
    return (Math.round(h * 10) / 10) + ' h';
  }

  // ------------------------------------------------------------------ safety and wording
  var reset = $('resetBtn');
  if (reset) reset.remove();
  var foot = document.querySelector('.addrow > span');
  if (foot) { foot.textContent = '✓ Saved on the portal server automatically'; foot.className = 'dl-saved'; }

  // ------------------------------------------------------------------ a small menu
  function menu(id, label, title, items) {
    var wrap = el('div', 'dl-dd'), btn = el('button', 'btn-ghost dl-ddbtn', label), box = el('div', 'dl-ddbox');
    btn.type = 'button'; btn.id = id; btn.title = title;
    btn.setAttribute('aria-haspopup', 'true'); btn.setAttribute('aria-expanded', 'false');
    box.hidden = true;
    items.forEach(function (x) { if (x) box.appendChild(x); });
    wrap.appendChild(btn); wrap.appendChild(box);
    function show(on) {
      document.querySelectorAll('.dl-ddbox').forEach(function (b) { if (b !== box) { b.hidden = true; b.previousSibling.setAttribute('aria-expanded', 'false'); } });
      box.hidden = !on; btn.setAttribute('aria-expanded', String(on));
    }
    btn.onclick = function (e) { e.stopPropagation(); show(box.hidden); };
    return { wrap: wrap, box: box, show: show };
  }
  document.addEventListener('click', function (e) {
    document.querySelectorAll('.dl-ddbox').forEach(function (b) {
      if (b.hidden || b.contains(e.target)) return;
      b.hidden = true; b.previousSibling.setAttribute('aria-expanded', 'false');
    });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    document.querySelectorAll('.dl-ddbox').forEach(function (b) {
      if (b.hidden) return;
      b.hidden = true; b.previousSibling.setAttribute('aria-expanded', 'false'); b.previousSibling.focus();
    });
  });

  // ------------------------------------------------------------------ "More ▾"
  function item(id, icon, text, hint) {
    var b = $(id);
    if (!b) return null;
    b.classList.remove('btn-ghost');
    b.classList.add('dl-item');
    b.innerHTML = '<span class="dl-ic" aria-hidden="true">' + icon + '</span><span><b>' + text + '</b>' + (hint ? '<small>' + hint + '</small>' : '') + '</span>';
    return b;
  }
  function head(t) { return el('div', 'dl-dh', t); }
  var more = menu('dlMore', 'More ▾', 'Summary, tasks, rules, Excel, print and backups', [
    head('Roster'),
    item('sumBtn', '📊', 'Summary', 'Hours of each person by task'),
    item('tasksBtn', '🏷️', 'Tasks & areas', 'Task names, colours and minimum staff'),
    item('gdRulesBtn', '📏', 'Rules', 'Hours a day / week, rest, days in a row'),
    head('Export'),
    item('xlsxBtn', '📗', 'Export Excel', 'This department or all of them'),
    item('printBtn', '🖨️', 'Print / PDF', ''),
    head('Backup'),
    item('downloadBtn', '⬇️', 'Download backup', 'A copy of the roster as a file'),
    item('uploadBtn', '⬆️', 'Upload backup', 'Replaces the roster with a file')
  ]);
  more.box.addEventListener('click', function (e) { if (e.target.closest('.dl-item')) more.show(false); });
  var staff = $('staffBtn');
  if (staff) { staff.innerHTML = '👥 Staff'; staff.title = 'Add, edit or remove staff (also from Manpower)'; staff.after(more.wrap); }

  // ------------------------------------------------------------------ "⚙ View" (timeline settings)
  var ctrls = $('boardCtrls');
  if (ctrls) {
    var fields = Array.prototype.slice.call(ctrls.querySelectorAll('.field'));
    var names = { startHour: 'Day starts at (hour)', spanHours: 'Hours shown', snap: 'Times snap to', zoom: 'Zoom' };
    fields.forEach(function (f) {
      var inp = f.querySelector('input,select'), lab = f.querySelector('label');
      if (inp && lab && names[inp.id]) { lab.textContent = names[inp.id]; lab.htmlFor = inp.id; }
      f.classList.add('dl-field');
    });
    var view = menu('dlView', '⚙ View', 'Timeline settings: start hour, hours shown, snap and zoom', [head('Timeline view')].concat(fields));
    ctrls.insertBefore(view.wrap, ctrls.firstChild);
  }

  // ------------------------------------------------------------------ coverage and stats in words
  function relabel(id, text, tip) {
    var b = $(id);
    if (!b) return null;
    var s = b.previousElementSibling;
    if (s) s.textContent = text;
    if (tip) b.parentNode.title = tip;
    return b;
  }
  relabel('stPeak', 'Most on duty at once');
  relabel('stGaps', 'Nobody on duty', 'Time on the timeline with no one on duty');
  relabel('stShort', 'Below minimum staff', 'Time when a task has fewer people than its minimum (set in Tasks)');
  relabel('stHours', 'Total hours on duty');

  var covLabel = document.querySelector('.covlabel');
  function drawCoverage() {
    var gaps = typeof covGaps === 'number' ? covGaps : 0, short = typeof covShort === 'number' ? covShort : 0, peak = typeof covPeak === 'number' ? covPeak : 0;
    var g = $('stGaps'), sh = $('stShort');
    if (g) { g.textContent = gaps ? hours(gaps) : '0'; g.parentNode.classList.toggle('dl-bad', gaps > 0); }
    if (sh) { sh.textContent = short ? hours(short) : '0'; sh.parentNode.classList.toggle('dl-warn', short > 0); }
    if (covLabel) {
      covLabel.innerHTML = '<div class="dl-covh">Coverage</div>' +
        '<div class="dl-covl"><span><i class="dl-k dl-k-ok"></i>Enough</span><span><i class="dl-k dl-k-short"></i>Below min.</span><span><i class="dl-k dl-k-gap"></i>Nobody</span></div>' +
        '<div class="dl-covn"><span>Most on duty at once</span><em>' + peak + '</em>' +
          '<span>Below minimum staff</span><em class="' + (short ? 'dl-tw' : 'dl-tg') + '">' + (short ? hours(short) : '0') + '</em>' +
          '<span>Nobody on duty</span><em class="' + (gaps ? 'dl-tb' : 'dl-tg') + '">' + (gaps ? hours(gaps) : '0') + '</em></div>' +
        '<b id="covPeakLbl" hidden></b>';
    }
  }
  /** The warning badge stays short ("⚠ 2") so the job title keeps its room; the tooltip says what it is. */
  function tidyBoard() {
    document.querySelectorAll('[data-gdwarn]').forEach(function (b) {
      if (b.title.indexOf('click to see them') < 0) b.title = 'Warnings — click to see them:\n' + b.title;
    });
  }

  var rb = renderBoard, rs = renderStats;
  renderBoard = function () { rb.apply(this, arguments); safely(tidyBoard); safely(drawCoverage); };
  renderStats = function () { rs.apply(this, arguments); safely(drawCoverage); };
  // No render() here: the roster may still be loading. The app's next drawing uses the wrappers above.
  document.body.classList.add('dl');
})();
