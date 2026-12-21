/*
 * The camp map: a picture that can be moved and zoomed (mouse wheel, drag, two fingers, the + and - buttons),
 * with boxes drawn on it. Used by the Room Finder page (/rooms/) and the open search (/find/<camp>/).
 *
 *   var map = GESMapView.create(element, {onTap: function (x, y) {}, onDraw: function (box) {}})
 *   map.setPicture(url, width, height, parts)   parts (optional): {levels: GESRooms.mapLevels(w, h), tile, url(name)}:
 *                                           a small copy is shown first and only the tiles in sight are loaded,
 *                                           as sharp as the screen needs (a phone never opens the whole picture)
 *   map.setHome({x, y, w, h} | null)        the part the map opens on (and ⤢ goes back to)
 *   map.view()                              the part of the picture in sight now, {x, y, w, h}
 *   map.showAround([x, y], part)            zooms to a point, showing `part` of the picture's width
 *   map.setBoxes([{id, x, y, w, h, kind, label}])    kind: 'room', 'mark' (a place), 'spot' (a QR spot: not drawn)
 *   map.setShowAll(bool)                    false: only places and the room shown are drawn (option showAll too)
 *   map.focus(box, label)                   map.clearFocus()       map.fit()
 *   map.setLines([{id, pts: [[x, y]], kind}])   walkways ('path', 'path picked', 'draft')
 *   map.setRoute({head, main, tail} | null)     the way to a room, drawn over everything
 *   map.setHere([x, y] | null, label)           the "You are here" dot
 *   map.frame([[x, y], ...])                    shows all these points
 *   map.setMode('pan' | 'draw')
 * Every place is in parts of the picture (0 to 1), as in domain/rooms.js.
 * options.padBottom(): the height covered at the bottom (a card over the map), kept clear when showing things.
 * options.padTop(): the same at the top (a search box over the map).
 * options.onMove(): a finger (or the mouse) starts moving or zooming the map.
 */
(function () {
  'use strict';
  var SVG = 'http://www.w3.org/2000/svg';
  var TAP_PX = 7, TAP_MS = 450, MAX_SCALE = 4;

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function el(tag, cls, parent) { var x = document.createElement(tag); if (cls) x.className = cls; if (parent) parent.appendChild(x); return x; }
  function svg(tag, attrs, parent) {
    var x = document.createElementNS(SVG, tag);
    Object.keys(attrs || {}).forEach(function (k) { x.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(x);
    return x;
  }

  function create(root, options) {
    var o = options || {};
    root.classList.add('mv');
    root.innerHTML = '';
    var layer = el('div', 'mv-layer', root);
    var img = el('img', 'mv-img', layer);
    img.alt = 'Camp layout';
    img.draggable = false;
    var tilesBox = el('div', 'mv-tiles', layer);
    var over = svg('svg', { class: 'mv-over', preserveAspectRatio: 'none' }, layer);
    var gBoxes = svg('g', {}, over);
    var draft = svg('rect', { class: 'mv-draft' }, over);
    // Walkways and the way to a room are drawn on a layer the size of the screen, not on the picture: moving or
    // zooming then only moves a few points, and the phone never paints the (very large) picture again.
    var screen = svg('svg', { class: 'mv-screen', 'aria-hidden': 'true' }, root);
    var gLines = svg('g', { class: 'mv-lines' }, screen), gRoute = svg('g', { class: 'mv-route' }, screen);
    var placed = []; // [{el, pts} | {el, at}]: what render() puts on the screen
    var pin = el('div', 'mv-pin', root);
    pin.hidden = true;
    pin.innerHTML = '<span class="mv-pin-label"></span><span class="mv-pin-dot" aria-hidden="true"></span>';
    var here = el('div', 'mv-here', root);
    here.hidden = true;
    here.innerHTML = '<span class="mv-here-dot" aria-hidden="true"></span><span class="mv-here-label"></span>';
    var hereAt = null, lines = [], routeNow = null;
    var tools = el('div', 'mv-tools', root);
    tools.innerHTML = '<button type="button" data-z="in" aria-label="Zoom in">+</button><button type="button" data-z="out" aria-label="Zoom out">−</button><button type="button" data-z="fit" aria-label="Show the whole map">⤢</button>';
    var empty = el('div', 'mv-empty', root);

    var W = 0, H = 0, s = 1, tx = 0, ty = 0, fitScale = 1, mode = 'pan', home = null;
    var parts = null, tiles = {}, tileTimer = 0, showAll = o.showAll !== false;
    var boxes = [], focused = null, anim = 0;

    function size() { return { w: root.clientWidth || 1, h: root.clientHeight || 1 }; }
    function minScale() { return fitScale * 0.7; }
    // fingers and the mouse send moves faster than the screen shows them: the map is painted once a frame
    var painting = 0;
    function render() { if (!painting) painting = requestAnimationFrame(paint); }
    function paint() {
      painting = 0;
      layer.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')';
      placeLines();
      if (parts && !tileTimer) tileTimer = setTimeout(function () { tileTimer = 0; placeTiles(); }, 160);
      if (focused) {
        var px = tx + (focused.x + focused.w / 2) * W * s, py = ty + focused.y * H * s;
        pin.style.transform = 'translate(' + px + 'px,' + py + 'px)';
      }
      if (hereAt) here.style.transform = 'translate(' + (tx + hereAt[0] * W * s) + 'px,' + (ty + hereAt[1] * H * s) + 'px)';
    }
    function padBottom() { return o.padBottom ? Math.max(0, o.padBottom() || 0) : 0; }
    function padTop() { return o.padTop ? Math.max(0, o.padTop() || 0) : 0; }
    /** The part of the map not covered by the search on top and the card below. */
    function uncovered() { var full = size(), t = padTop(); return { top: t, w: full.w, h: Math.max(80, full.h - t - padBottom()) }; }
    /** Keeps some of the picture in sight, in the part of the map not covered. */
    function keepInside() {
      var v = uncovered(), mw = W * s, mh = H * s, m = 60;
      tx = mw + m < v.w ? (v.w - mw) / 2 : clamp(tx, v.w - mw - m, m);
      ty = mh + m < v.h ? v.top + (v.h - mh) / 2 : clamp(ty, v.top + v.h - mh - m, v.top + m);
    }
    function zoomAt(factor, cx, cy) {
      if (!W) return;
      var ns = clamp(s * factor, minScale(), MAX_SCALE);
      tx = cx - (cx - tx) * (ns / s);
      ty = cy - (cy - ty) * (ns / s);
      s = ns;
      keepInside();
      render();
    }
    /** Shows the part the map opens on (set by an Admin), or the whole picture. */
    function fit() {
      if (!W) return;
      var v = size();
      fitScale = Math.min(v.w / W, v.h / H) * 0.98;
      var b = home || { x: 0, y: 0, w: 1, h: 1 };
      var whole = Math.min(v.w / (b.w * W), v.h / (b.h * H)), fill = Math.max(v.w / (b.w * W), v.h / (b.h * H));
      // a wide camp on a tall phone would be a thin strip: there it opens between "all of it" and "filling the screen"
      var crosswise = (v.w > v.h) !== (b.w * W > b.h * H);
      s = clamp((crosswise ? Math.sqrt(whole * fill) : whole) * 0.98, fitScale, MAX_SCALE);
      tx = v.w / 2 - (b.x + b.w / 2) * W * s; ty = v.h / 2 - (b.y + b.h / 2) * H * s;
      render();
    }

    // ------------------------------------------------------------------ tiles: only what is in sight, as sharp as needed
    function placeTiles() {
      if (!parts || !W) return;
      var levels = parts.levels, T = parts.tile, dpr = Math.min(window.devicePixelRatio || 1, 2), need = s * W * dpr;
      var li = levels.length - 1;
      for (var i = 0; i < levels.length; i++) if (levels[i].w >= need * 0.85) { li = i; break; }
      var want = {};
      if (li > 0) {
        var L = levels[li], fx = L.w / W, fy = L.h / H, v = size();
        var x0 = Math.max(0, -tx / s), x1 = Math.min(W, (v.w - tx) / s), y0 = Math.max(0, -ty / s), y1 = Math.min(H, (v.h - ty) / s);
        if (x1 > x0 && y1 > y0) {
          var c0 = Math.floor(x0 * fx / T), c1 = Math.min(L.cols - 1, Math.floor(x1 * fx / T)), r0 = Math.floor(y0 * fy / T), r1 = Math.min(L.rows - 1, Math.floor(y1 * fy / T));
          for (var r = r0; r <= r1; r++) for (var c = c0; c <= c1; c++) want[li + '-' + c + '-' + r] = { c: c, r: r, L: L, fx: fx, fy: fy };
        }
      }
      Object.keys(tiles).forEach(function (n) { if (!want[n]) { tilesBox.removeChild(tiles[n]); delete tiles[n]; } });
      Object.keys(want).forEach(function (n) {
        if (tiles[n]) return;
        var t = want[n], pw = Math.min(T, t.L.w - t.c * T), ph = Math.min(T, t.L.h - t.r * T);
        var im = document.createElement('img');
        im.className = 'mv-tile'; im.alt = ''; im.draggable = false; im.decoding = 'async';
        // a hair larger than its place, so no thin gaps show between tiles
        im.style.cssText = 'left:' + (t.c * T / t.fx) + 'px;top:' + (t.r * T / t.fy) + 'px;width:' + (pw / t.fx + 0.6) + 'px;height:' + (ph / t.fy + 0.6) + 'px';
        im.src = parts.url(n);
        tilesBox.appendChild(im);
        tiles[n] = im;
      });
    }
    function clearTiles() { clearTimeout(tileTimer); tileTimer = 0; tiles = {}; tilesBox.innerHTML = ''; }
    /** Moves smoothly to a scale and a point of the picture (in parts) shown at the middle of the part not covered. */
    function flyTo(ns, fx, fy) {
      cancelAnimationFrame(anim);
      var v = uncovered(), my = v.top + v.h / 2;
      var s0 = s, cx0 = (v.w / 2 - tx) / (W * s), cy0 = (my - ty) / (H * s), t0 = performance.now(), ms = 420;
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      (function step(now) {
        var k = reduce ? 1 : clamp((now - t0) / ms, 0, 1), e = 1 - Math.pow(1 - k, 3);
        s = Math.exp(Math.log(s0) + (Math.log(ns) - Math.log(s0)) * e);
        var cx = cx0 + (fx - cx0) * e, cy = cy0 + (fy - cy0) * e;
        tx = v.w / 2 - cx * W * s; ty = my - cy * H * s;
        render();
        if (k < 1) anim = requestAnimationFrame(step);
      })(t0);
    }

    function clear(g) { while (g.firstChild) g.removeChild(g.firstChild); }
    /** Puts the walkways and the way where the picture is now on the screen. */
    function placeLines() {
      var k = W * s, m = H * s;
      for (var i = 0; i < placed.length; i++) {
        var it = placed[i];
        if (it.pts) {
          var out = '';
          for (var j = 0; j < it.pts.length; j++) out += (j ? ' ' : '') + (tx + it.pts[j][0] * k).toFixed(1) + ',' + (ty + it.pts[j][1] * m).toFixed(1);
          it.el.setAttribute('points', out);
        } else {
          it.el.setAttribute('cx', (tx + it.at[0] * k).toFixed(1));
          it.el.setAttribute('cy', (ty + it.at[1] * m).toFixed(1));
        }
      }
    }
    function line(pts, cls, parent) { placed.push({ el: svg('polyline', { class: cls || '' }, parent), pts: pts }); }
    function drawLines() {
      clear(gLines);
      placed = placed.filter(function (it) { return gRoute.contains(it.el); });
      lines.forEach(function (l) {
        if (!l.pts || !l.pts.length) return;
        var g = svg('g', { class: 'mv-line ' + (l.kind || 'path'), 'data-id': l.id || '' }, gLines);
        line(l.pts, '', g);
        if (/draft|picked/.test(l.kind || '')) l.pts.forEach(function (p) { placed.push({ el: svg('circle', { r: 5 }, g), at: p }); });
      });
      placeLines();
    }
    function drawRoute() {
      clear(gRoute);
      placed = placed.filter(function (it) { return gLines.contains(it.el); });
      if (routeNow) {
        [['head', 'mv-leg'], ['tail', 'mv-leg'], ['main', routeNow.direct ? 'mv-leg' : 'mv-way']].forEach(function (k) {
          var pts = routeNow[k[0]];
          if (!pts || pts.length < 2) return;
          if (k[1] === 'mv-way') line(pts, 'mv-way-casing', gRoute);
          line(pts, k[1], gRoute);
          if (k[1] === 'mv-way') line(pts, 'mv-flow', gRoute);
        });
      }
      placeLines();
    }
    /** The way and the room blink for a short while; they stop at once when the map is touched. */
    var flashTimer = 0;
    function flash() {
      clearTimeout(flashTimer);
      root.classList.add('mv-flashing');
      flashTimer = setTimeout(stopFlash, 3200);
    }
    function stopFlash() { clearTimeout(flashTimer); root.classList.remove('mv-flashing'); }
    /**
     * The boxes on the picture. With showAll off (the search) only the places and the room shown are drawn: the room
     * numbers are on the picture already, and hundreds of boxes make moving the map slow on a phone. A tap still
     * finds every room (the search checks the boxes itself). QR spots ('spot') are drawn only with showAll.
     */
    function drawBoxes() {
      clear(gBoxes);
      boxes.forEach(function (b) {
        var kind = String(b.kind || 'room').split(' ')[0];
        if (!showAll && kind !== 'mark' && !(focused && focused.id === b.id && kind !== 'spot')) return;
        var g = svg('g', { class: 'mv-box ' + (b.kind || 'room') + (focused && focused.id === b.id ? ' on' : ''), 'data-id': b.id }, gBoxes);
        svg('rect', { x: b.x * W, y: b.y * H, width: b.w * W, height: b.h * H }, g);
        if (b.label && kind === 'spot') {
          // a spot is only a point: its name stands above it
          var fs = Math.max(14, W * 0.009), ts = svg('text', { x: (b.x + b.w / 2) * W, y: b.y * H - fs * 0.8, 'font-size': fs }, g);
          ts.textContent = b.label;
        } else if (b.label) {
          var t = svg('text', { x: (b.x + b.w / 2) * W, y: (b.y + b.h / 2) * H, 'font-size': Math.max(4, Math.min(b.h * H * 0.55, b.w * W * 0.9 / Math.max(2, b.label.length) * 1.7)) }, g);
          t.textContent = b.label;
        }
      });
    }
    function drawAll() { drawLines(); drawBoxes(); drawRoute(); }

    // ------------------------------------------------------------------ mouse, fingers and keys
    var pointers = {}, gesture = null;
    function local(e) { var r = root.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    function toPicture(p) { return { x: (p.x - tx) / (W * s), y: (p.y - ty) / (H * s) }; }
    function count() { return Object.keys(pointers).length; }
    function pinchInfo() {
      var ps = Object.keys(pointers).map(function (k) { return pointers[k]; });
      return { d: Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) || 1, x: (ps[0].x + ps[1].x) / 2, y: (ps[0].y + ps[1].y) / 2 };
    }
    function hideDraft() { draft.setAttribute('width', 0); draft.setAttribute('height', 0); }

    root.addEventListener('pointerdown', function (e) {
      if (!W || e.target.closest('.mv-tools') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      cancelAnimationFrame(anim);
      stopFlash();
      root.setPointerCapture(e.pointerId);
      pointers[e.pointerId] = local(e);
      if (count() === 2) { hideDraft(); var p = pinchInfo(); gesture = { kind: 'pinch', d: p.d, x: p.x, y: p.y }; if (o.onMove) o.onMove(); return; }
      if (count() > 2) return;
      var at = pointers[e.pointerId];
      gesture = { kind: mode === 'draw' ? 'draw' : 'pan', x: at.x, y: at.y, sx: at.x, sy: at.y, t: performance.now(), moved: false, start: toPicture(at) };
    });
    root.addEventListener('pointermove', function (e) {
      if (!pointers[e.pointerId] || !gesture) return;
      var at = pointers[e.pointerId] = local(e);
      if (gesture.kind === 'pinch' && count() === 2) {
        var p = pinchInfo();
        tx += p.x - gesture.x; ty += p.y - gesture.y;
        zoomAt(p.d / gesture.d, p.x, p.y);
        gesture.d = p.d; gesture.x = p.x; gesture.y = p.y;
        return;
      }
      if (!gesture.moved && Math.hypot(at.x - gesture.sx, at.y - gesture.sy) > TAP_PX) {
        gesture.moved = true;
        if (gesture.kind === 'pan' && o.onMove) o.onMove();
      }
      if (gesture.kind === 'pan') {
        tx += at.x - gesture.x; ty += at.y - gesture.y; gesture.x = at.x; gesture.y = at.y;
        keepInside(); render();
      } else if (gesture.kind === 'draw' && gesture.moved) {
        var a = gesture.start, b = toPicture(at);
        var x0 = clamp(Math.min(a.x, b.x), 0, 1), y0 = clamp(Math.min(a.y, b.y), 0, 1), x1 = clamp(Math.max(a.x, b.x), 0, 1), y1 = clamp(Math.max(a.y, b.y), 0, 1);
        gesture.box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        draft.setAttribute('x', x0 * W); draft.setAttribute('y', y0 * H); draft.setAttribute('width', (x1 - x0) * W); draft.setAttribute('height', (y1 - y0) * H);
      }
    });
    function end(e) {
      if (!pointers[e.pointerId]) return;
      delete pointers[e.pointerId];
      var g = gesture;
      if (count() === 1 && g && g.kind === 'pinch') {
        // one finger stays: it moves the map; it does not draw
        var left = pointers[Object.keys(pointers)[0]];
        gesture = { kind: 'pan', x: left.x, y: left.y, sx: left.x, sy: left.y, t: 0, moved: true };
        return;
      }
      if (count() > 0) return;
      gesture = null;
      if (!g || g.kind === 'pinch' || e.type === 'pointercancel') { hideDraft(); return; }
      if (g.kind === 'draw' && g.moved && g.box) {
        hideDraft();
        if (o.onDraw) o.onDraw(g.box);
        return;
      }
      hideDraft();
      if (!g.moved && performance.now() - g.t < TAP_MS && o.onTap) {
        var p = toPicture({ x: g.sx, y: g.sy });
        if (p.x >= 0 && p.y >= 0 && p.x <= 1 && p.y <= 1) o.onTap(p.x, p.y);
      }
    }
    // older browsers without overflow: clip: never let the box itself scroll (the map is moved by tx, ty only)
    root.addEventListener('scroll', function () { if (root.scrollLeft || root.scrollTop) { root.scrollLeft = 0; root.scrollTop = 0; } });
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
    root.addEventListener('wheel', function (e) {
      if (!W) return;
      e.preventDefault();
      var p = local(e), dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(Math.exp(-dy * 0.0016), p.x, p.y);
    }, { passive: false });
    root.addEventListener('dblclick', function (e) { if (mode === 'pan' && W) { var p = local(e); zoomAt(2, p.x, p.y); } });
    tools.addEventListener('click', function (e) {
      var b = e.target.closest('[data-z]'); if (!b) return;
      var v = size();
      if (b.dataset.z === 'fit') fit(); else zoomAt(b.dataset.z === 'in' ? 1.6 : 1 / 1.6, v.w / 2, v.h / 2);
    });
    if (window.ResizeObserver) {
      var last = size();
      new ResizeObserver(function () {
        var v = size(); if (!W || (v.w === last.w && v.h === last.h)) return;
        // shown for the first time (the page was opened hidden, so it had no size): fit the picture
        if (last.w < 50 || last.h < 50) { last = v; fit(); return; }
        var cx = (last.w / 2 - tx) / (W * s), cy = (last.h / 2 - ty) / (H * s);
        fitScale = Math.min(v.w / W, v.h / H) * 0.98;
        tx = v.w / 2 - cx * W * s; ty = v.h / 2 - cy * H * s; last = v;
        keepInside(); render();
      }).observe(root);
    }

    return {
      setPicture: function (url, w, h, p) {
        clearTiles();
        parts = p && p.levels && p.levels.length ? p : null;
        if (!url) { W = H = 0; img.removeAttribute('src'); layer.hidden = true; screen.style.display = 'none'; empty.hidden = false; return; }
        if (parts) url = parts.url('0-0-0'); // the small copy; tiles come on top when zoomed in
        W = w; H = h; layer.hidden = false; screen.style.display = ''; empty.hidden = true;
        layer.style.width = w + 'px'; layer.style.height = h + 'px';
        over.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
        over.setAttribute('width', w); over.setAttribute('height', h);
        root.classList.add('loading');
        img.onload = function () { root.classList.remove('loading'); };
        img.onerror = function () { root.classList.remove('loading'); empty.hidden = false; empty.textContent = 'The map picture could not be loaded. Check the connection and reload the page.'; };
        if (img.getAttribute('src') !== url) img.src = url;
        drawAll(); fit();
      },
      setEmptyText: function (t) { empty.textContent = t; },
      setHome: function (b) { home = b && b.w > 0 && b.h > 0 ? b : null; },
      /** The part of the picture in sight now ({x, y, w, h}), or null. */
      view: function () {
        if (!W) return null;
        var v = size(), x0 = Math.max(0, -tx / s / W), y0 = Math.max(0, -ty / s / H);
        var x1 = Math.min(1, (v.w - tx) / s / W), y1 = Math.min(1, (v.h - ty) / s / H);
        return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
      },
      showAround: function (pt, part) {
        if (!W || !pt) return;
        var v = uncovered(), ns = clamp(v.w / (Math.max(0.02, part || 0.3) * W), fitScale, MAX_SCALE);
        flyTo(ns, pt[0], pt[1]);
      },
      setBoxes: function (list) { boxes = list || []; if (W) drawBoxes(); },
      /** Draw every box (drawing pages) or only the places and the room shown (the search, fast on phones). */
      setShowAll: function (on) { on = on !== false; if (on !== showAll) { showAll = on; if (W) drawBoxes(); } },
      setLines: function (list) { lines = list || []; if (W) drawLines(); },
      /** The way to a room; quiet: only moved a little (the phone walked), so it does not flash. */
      setRoute: function (r, quiet) { routeNow = r || null; if (W) drawRoute(); if (routeNow && !quiet) flash(); },
      setHere: function (pt, label) {
        hereAt = pt || null;
        here.hidden = !hereAt;
        here.querySelector('.mv-here-label').textContent = label || '';
        render();
      },
      setMode: function (m) { mode = m === 'draw' ? 'draw' : 'pan'; root.classList.toggle('drawing', mode === 'draw'); hideDraft(); },
      /** Shows a box near the middle, close enough to read, with a pin and its label. */
      focus: function (box, label, keepView) {
        if (!W || !box) return;
        focused = box;
        drawBoxes();
        pin.hidden = false;
        pin.querySelector('.mv-pin-label').textContent = label || '';
        flash();
        if (keepView) { render(); return; }
        var v = uncovered(), bw = Math.max(box.w * W, 1), bh = Math.max(box.h * H, 1);
        var ns = clamp(Math.min(v.w / (bw * 6), v.h / (bh * 6)), fitScale, MAX_SCALE);
        flyTo(ns, box.x + box.w / 2, box.y + box.h / 2);
      },
      /** Shows all the points (parts of the picture), with room around them for the pin and the labels. */
      frame: function (pts) {
        if (!W || !pts || !pts.length) return;
        var x0 = 1, y0 = 1, x1 = 0, y1 = 0;
        pts.forEach(function (p) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); });
        // room around the points (screen pixels): the pin and its label above, the "You are here" label on the right
        var M = { top: 70, bottom: 34, left: 30, right: 120 };
        var v = uncovered(), room = { w: Math.max(80, v.w - M.left - M.right), h: Math.max(60, v.h - M.top - M.bottom) };
        var bw = Math.max((x1 - x0) * W, 40), bh = Math.max((y1 - y0) * H, 40);
        var ns = clamp(Math.min(room.w / bw, room.h / bh), fitScale, MAX_SCALE);
        flyTo(ns, (x0 + x1) / 2 + (M.right - M.left) / 2 / (W * ns), (y0 + y1) / 2 - (M.top - M.bottom) / 2 / (H * ns));
      },
      clearFocus: function () { focused = null; pin.hidden = true; stopFlash(); drawBoxes(); },
      fit: fit,
      hasPicture: function () { return !!W; }
    };
  }

  window.GESMapView = { create: create };
})();
