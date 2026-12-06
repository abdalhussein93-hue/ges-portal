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
  /* global S, renderBoard, renderStats, renderTaskList, covPeak, covGaps, covShort, winStart, winEnd, pxPerMin, dutyMins, toHHMM, escapeHtml */

  // ------------------------------------------------------------------ pure helpers (unit tested)
  /** Clearly different task colours, in an order where neighbours never look alike. */
  var PALETTE = ['#2563EB', '#DC2626', '#16A34A', '#F59E0B', '#7C3AED', '#0891B2', '#DB2777', '#65A30D',
    '#EA580C', '#1E3A8A', '#0D9488', '#A16207', '#9333EA', '#475569'];
  /**
   * The hours each task is worked: from its first duty to its last (minutes on the timeline).
   * duties: [{task, m: {s, e}}]. A task's minimum is only checked inside these hours.
   */
  function taskSpans(duties) {
    var out = {};
    duties.forEach(function (d) {
      var x = out[d.task];
      if (!x) out[d.task] = { s: d.m.s, e: d.m.e };
      else { x.s = Math.min(x.s, d.m.s); x.e = Math.max(x.e, d.m.e); }
    });
    return out;
  }
  /** Who is on duty at minute t0, and which tasks are below their minimum while they are worked. */
  function slotInfo(t0, duties, tasks, spans) {
    var by = {}, tot = 0;
    duties.forEach(function (d) { if (t0 >= d.m.s && t0 < d.m.e) { tot++; by[d.task] = (by[d.task] || 0) + 1; } });
    var short = [];
    tasks.forEach(function (t) {
      var sp = spans[t.name];
      if (!(t.min > 0) || !sp || t0 < sp.s || t0 >= sp.e) return;
      if ((by[t.name] || 0) < t.min) short.push({ name: t.name, have: by[t.name] || 0, need: t.min });
    });
    return { t0: t0, tot: tot, by: by, short: short };
  }
  /** How much text a duty block of this width can show. */
  function labelMode(px) { return px < 92 ? 'narrow' : px < 160 ? 'mid' : 'full'; }
  /** "04:00","05:30" -> "4–5:30" for narrow blocks. */
  function shortTime(a, b) {
    var f = function (x) { var p = x.split(':'); return String(Number(p[0])) + (p[1] === '00' ? '' : ':' + p[1]); };
    return f(a) + '–' + f(b);
  }
  /** The hour columns (0-based on the timeline) that are night (22:00–06:00), as [from, to) runs. */
  function nightRuns(startHour, span) {
    var runs = [], cur = null;
    for (var h = 0; h < span; h++) {
      var c = (startHour + h) % 24, night = c >= 22 || c < 6;
      if (night && !cur) cur = [h, h + 1];
      else if (night) cur[1] = h + 1;
      else if (cur) { runs.push(cur); cur = null; }
    }
    if (cur) runs.push(cur);
    return runs;
  }
  if (typeof module !== 'undefined' && module.exports) { // the unit tests (Node)
    module.exports = { PALETTE: PALETTE, taskSpans: taskSpans, slotInfo: slotInfo, labelMode: labelMode, shortTime: shortTime, nightRuns: nightRuns };
    return;
  }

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

  // ------------------------------------------------------------------ coverage bars (replaces the app's renderCoverage)
  /*
   * The app checked every task's minimum all day long, so a morning-only task made the whole evening
   * "short" and the bar was amber everywhere. Here a minimum counts only between the task's first
   * and last duty of the day. The app's own figures (covPeak, covGaps, covShort) are kept up to date.
   */
  var tip = $('tip');
  function coverage(trackW) {
    var ct = $('covTrack');
    ct.style.width = trackW + 'px'; ct.innerHTML = '';
    var step = Number(S.config.snap) || 15, n = Math.ceil(S.config.span * 60 / step), ws = winStart(), duties = [];
    S.staff.forEach(function (st) {
      (st.duties || []).forEach(function (d) { if (!S.config.hidden[d.task]) duties.push({ task: d.task, m: dutyMins(d) }); });
    });
    var spans = taskSpans(duties), data = [], peak = 0, gaps = 0, short = 0;
    for (var i = 0; i < n; i++) {
      var c = slotInfo(ws + i * step, duties, S.tasks, spans);
      data.push(c);
      peak = Math.max(peak, c.tot);
      if (!c.tot) gaps++;
      if (c.short.length) short++;
    }
    covPeak = peak; covGaps = gaps; covShort = short;
    var mx = Math.max(peak, 1);
    data.forEach(function (c) {
      var bar = el('div', 'covbar' + (!c.tot ? ' gap' : c.short.length ? ' short' : ''));
      bar.style.height = (!c.tot ? 6 : 8 + (c.tot / mx) * 52) + 'px';
      bar.onmousemove = function (ev) { covTip(ev, c, step); };
      bar.onmouseleave = function () { tip.style.display = 'none'; };
      ct.appendChild(bar);
    });
    // how many people at most in each hour, above the bars
    var per = Math.round(60 / step) || 1, zoom = Number(S.config.zoom);
    for (var h = 0; h * per < data.length; h++) {
      var most = 0, bad = false, none = true;
      data.slice(h * per, (h + 1) * per).forEach(function (c) { most = Math.max(most, c.tot); if (c.short.length) bad = true; if (c.tot) none = false; });
      var lab = el('span', 'dl-covnum' + (none ? ' dl-cn-gap' : bad ? ' dl-cn-short' : ''), String(most));
      lab.style.left = (h * zoom + zoom / 2) + 'px';
      ct.appendChild(lab);
    }
  }
  function covTip(ev, c, step) {
    var rows = Object.keys(c.by).sort(function (a, b) { return c.by[b] - c.by[a]; }).map(function (k) {
      var s = c.short.find(function (x) { return x.name === k; });
      return '<div class="r"><span' + (s ? ' style="color:#B45309"' : '') + '>' + escapeHtml(k) + (s ? ' — needs ' + s.need : '') + '</span><b>' + c.by[k] + '</b></div>';
    }).join('');
    c.short.forEach(function (s) { if (!s.have) rows += '<div class="r"><span style="color:#B45309">' + escapeHtml(s.name) + ' — needs ' + s.need + '</span><b>0</b></div>'; });
    if (!rows) rows = '<div class="r"><span style="color:var(--danger)">Nobody on duty</span></div>';
    tip.innerHTML = '<div class="h">' + toHHMM(c.t0) + '–' + toHHMM(c.t0 + step) + ' · ' + c.tot + ' on duty</div>' + rows;
    tip.style.display = 'block';
    tip.style.left = Math.min(ev.clientX + 14, innerWidth - tip.offsetWidth - 8) + 'px';
    tip.style.top = (ev.clientY - 10 - tip.offsetHeight) + 'px';
  }
  if (typeof window.renderCoverage === 'function') window.renderCoverage = function (trackW) { coverage(trackW); };

  // ------------------------------------------------------------------ the timeline: labels, now, night, hover
  function decorateTimeline() {
    var zoom = Number(S.config.zoom), runs = nightRuns(Number(S.config.start) || 0, Number(S.config.span) || 24);
    var nf = document.querySelector('#rulerTrack .nowflag'), nowX = nf ? parseFloat(nf.style.left) : null;
    document.querySelectorAll('#lanes > .lane > .track').forEach(function (tr) {
      var layer = document.createDocumentFragment();
      runs.forEach(function (r) {
        var nd = el('div', 'dl-night'); nd.style.left = (r[0] * zoom) + 'px'; nd.style.width = ((r[1] - r[0]) * zoom) + 'px'; layer.appendChild(nd);
      });
      if (nowX != null && !isNaN(nowX)) {
        var past = el('div', 'dl-past'); past.style.width = nowX + 'px'; layer.appendChild(past);
        var nl = el('div', 'dl-nowl'); nl.style.left = nowX + 'px'; layer.appendChild(nl);
      }
      tr.insertBefore(layer, tr.firstChild); // under the duties
      tr.querySelectorAll('.blk').forEach(function (b) {
        var bt = b.querySelector('.bt'), bh = b.querySelector('.bh');
        if (!bh) return;
        var m = /(\d\d:\d\d)\s*[–-]\s*(\d\d:\d\d)/.exec(bh.textContent);
        if (!m) return;
        var task = bt ? bt.textContent : '';
        b.dataset.task = task;
        b.title = task + '\n' + bh.textContent.trim();
        if (b.classList.contains('gd-ghost')) return; // someone away: keep "covered by …"
        var mode = labelMode(parseFloat(b.style.width) || b.offsetWidth);
        b.classList.add('dl-' + mode);
        if (mode === 'narrow') bh.textContent = shortTime(m[1], m[2]);
        else if (mode === 'mid') bh.textContent = m[1] + '–' + m[2];
        var mm = dutyMins({ start: m[1], end: m[2] });
        if (mm.e > winEnd()) { b.classList.add('dl-cut'); b.appendChild(el('span', 'dl-cont', '→ ' + m[2])); b.title += '\nGoes on after the end of the timeline'; }
      });
    });
  }
  // hover a duty: the same task lights up, the rest fades
  var lanesEl = $('lanes');
  if (lanesEl) {
    lanesEl.addEventListener('mouseover', function (e) {
      var b = e.target.closest && e.target.closest('.blk[data-task]');
      if (!b || b.classList.contains('dl-same')) return;
      lanesEl.querySelectorAll('.dl-same').forEach(function (x) { x.classList.remove('dl-same'); });
      lanesEl.querySelectorAll('.blk[data-task]').forEach(function (x) { if (x.dataset.task === b.dataset.task) x.classList.add('dl-same'); });
      lanesEl.classList.add('dl-hl');
    });
    lanesEl.addEventListener('mouseout', function (e) {
      var b = e.target.closest && e.target.closest('.blk[data-task]');
      if (!b || (e.relatedTarget && b.contains(e.relatedTarget))) return;
      lanesEl.classList.remove('dl-hl');
      lanesEl.querySelectorAll('.dl-same').forEach(function (x) { x.classList.remove('dl-same'); });
    });
  }

  // ------------------------------------------------------------------ Tasks window: distinct colours
  var taskAdd = $('taskAdd');
  if (taskAdd) {
    var hint = document.querySelector('#taskScrim .hint');
    if (hint) hint.innerHTML = 'Add, rename, recolour or remove task types. Set a <b>Min</b> (people needed on duty): the coverage bar turns amber when a task has fewer people than that <b>during its working hours</b> (from its first duty to its last). Leave Min at 0 for no target.';
    var sug = el('button', 'btn-ghost dl-sugcol', '🎨 Suggest clearly different colours');
    sug.type = 'button';
    sug.title = 'Give every task a colour that is easy to tell apart. You can still change any colour afterwards.';
    taskAdd.after(sug);
    sug.onclick = function () {
      if (!(window.GESDuty && window.GESDuty.canEdit())) return;
      if (!confirm('Give the ' + S.tasks.length + ' tasks clearly different colours?\n\nYou can still change any colour by hand afterwards. The colours are saved when you press Done.')) return;
      S.tasks.forEach(function (t, i) { t.color = PALETTE[i % PALETTE.length]; });
      renderTaskList();
    };
  }

  var rb = renderBoard, rs = renderStats;
  renderBoard = function () { rb.apply(this, arguments); safely(tidyBoard); safely(decorateTimeline); safely(drawCoverage); };
  renderStats = function () { rs.apply(this, arguments); safely(drawCoverage); };
  // No render() here: the roster may still be loading. The app's next drawing uses the wrappers above.
  document.body.classList.add('dl');
})();
