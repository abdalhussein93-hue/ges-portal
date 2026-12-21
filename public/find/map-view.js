/*
 * The camp map: a picture that can be moved and zoomed (mouse wheel, drag, two fingers, the + and - buttons),
 * with boxes drawn on it. Used by the Room Finder page (/rooms/) and the open search (/find/<camp>/).
 *
 *   var map = GESMapView.create(element, {onTap: function (x, y) {}, onDraw: function (box) {}})
 *   map.setPicture(url, width, height)      map.setBoxes([{id, x, y, w, h, kind, label}])
 *   map.focus(box, label)                   map.clearFocus()       map.fit()
 *   map.setMode('pan' | 'draw')
 * Every place is in parts of the picture (0 to 1), as in domain/rooms.js.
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
    var over = svg('svg', { class: 'mv-over', preserveAspectRatio: 'none' }, layer);
    var draft = svg('rect', { class: 'mv-draft' });
    var pin = el('div', 'mv-pin', root);
    pin.hidden = true;
    pin.innerHTML = '<span class="mv-pin-label"></span><span class="mv-pin-dot" aria-hidden="true"></span>';
    var tools = el('div', 'mv-tools', root);
    tools.innerHTML = '<button type="button" data-z="in" aria-label="Zoom in">+</button><button type="button" data-z="out" aria-label="Zoom out">−</button><button type="button" data-z="fit" aria-label="Show the whole map">⤢</button>';
    var empty = el('div', 'mv-empty', root);

    var W = 0, H = 0, s = 1, tx = 0, ty = 0, fitScale = 1, mode = 'pan';
    var boxes = [], focused = null, anim = 0;

    function size() { return { w: root.clientWidth || 1, h: root.clientHeight || 1 }; }
    function minScale() { return fitScale * 0.7; }
    function render() {
      layer.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')';
      root.style.setProperty('--mv-scale', String(s));
      if (focused) {
        var px = tx + (focused.x + focused.w / 2) * W * s, py = ty + focused.y * H * s;
        pin.style.transform = 'translate(' + px + 'px,' + py + 'px)';
      }
    }
    /** Keeps some of the picture in sight. */
    function keepInside() {
      var v = size(), mw = W * s, mh = H * s, m = 60;
      tx = mw + m < v.w ? (v.w - mw) / 2 : clamp(tx, v.w - mw - m, m);
      ty = mh + m < v.h ? (v.h - mh) / 2 : clamp(ty, v.h - mh - m, m);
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
    function fit() {
      if (!W) return;
      var v = size();
      fitScale = Math.min(v.w / W, v.h / H) * 0.98;
      s = fitScale;
      tx = (v.w - W * s) / 2; ty = (v.h - H * s) / 2;
      render();
    }
    /** Moves smoothly to a scale and a point of the picture (in parts) shown at the middle. */
    function flyTo(ns, fx, fy) {
      cancelAnimationFrame(anim);
      var v = size(), s0 = s, cx0 = (v.w / 2 - tx) / (W * s), cy0 = (v.h / 2 - ty) / (H * s), t0 = performance.now(), ms = 380;
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      (function step(now) {
        var k = reduce ? 1 : clamp((now - t0) / ms, 0, 1), e = 1 - Math.pow(1 - k, 3);
        s = Math.exp(Math.log(s0) + (Math.log(ns) - Math.log(s0)) * e);
        var cx = cx0 + (fx - cx0) * e, cy = cy0 + (fy - cy0) * e;
        tx = v.w / 2 - cx * W * s; ty = v.h / 2 - cy * H * s;
        render();
        if (k < 1) anim = requestAnimationFrame(step);
      })(t0);
    }

    function drawBoxes() {
      while (over.firstChild) over.removeChild(over.firstChild);
      boxes.forEach(function (b) {
        var g = svg('g', { class: 'mv-box ' + (b.kind || 'room') + (focused && focused.id === b.id ? ' on' : ''), 'data-id': b.id }, over);
        svg('rect', { x: b.x * W, y: b.y * H, width: b.w * W, height: b.h * H }, g);
        if (b.label) {
          var t = svg('text', { x: (b.x + b.w / 2) * W, y: (b.y + b.h / 2) * H, 'font-size': Math.max(4, Math.min(b.h * H * 0.55, b.w * W * 0.9 / Math.max(2, b.label.length) * 1.7)) }, g);
          t.textContent = b.label;
        }
      });
      over.appendChild(draft);
    }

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
      root.setPointerCapture(e.pointerId);
      pointers[e.pointerId] = local(e);
      if (count() === 2) { hideDraft(); var p = pinchInfo(); gesture = { kind: 'pinch', d: p.d, x: p.x, y: p.y }; return; }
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
      if (Math.hypot(at.x - gesture.sx, at.y - gesture.sy) > TAP_PX) gesture.moved = true;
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
        var cx = (last.w / 2 - tx) / (W * s), cy = (last.h / 2 - ty) / (H * s);
        fitScale = Math.min(v.w / W, v.h / H) * 0.98;
        tx = v.w / 2 - cx * W * s; ty = v.h / 2 - cy * H * s; last = v;
        keepInside(); render();
      }).observe(root);
    }

    return {
      setPicture: function (url, w, h) {
        if (!url) { W = H = 0; img.removeAttribute('src'); layer.hidden = true; empty.hidden = false; return; }
        W = w; H = h; layer.hidden = false; empty.hidden = true;
        layer.style.width = w + 'px'; layer.style.height = h + 'px';
        over.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
        over.setAttribute('width', w); over.setAttribute('height', h);
        root.classList.add('loading');
        img.onload = function () { root.classList.remove('loading'); };
        img.onerror = function () { root.classList.remove('loading'); empty.hidden = false; empty.textContent = 'The map picture could not be loaded. Check the connection and reload the page.'; };
        if (img.getAttribute('src') !== url) img.src = url;
        drawBoxes(); fit();
      },
      setEmptyText: function (t) { empty.textContent = t; },
      setBoxes: function (list) { boxes = list || []; if (W) drawBoxes(); },
      setMode: function (m) { mode = m === 'draw' ? 'draw' : 'pan'; root.classList.toggle('drawing', mode === 'draw'); hideDraft(); },
      /** Shows a box near the middle, close enough to read, with a pin and its label. */
      focus: function (box, label) {
        if (!W || !box) return;
        focused = box;
        drawBoxes();
        pin.hidden = false;
        pin.querySelector('.mv-pin-label').textContent = label || '';
        var v = size(), bw = Math.max(box.w * W, 1), bh = Math.max(box.h * H, 1);
        var ns = clamp(Math.min(v.w / (bw * 6), v.h / (bh * 6)), fitScale, MAX_SCALE);
        flyTo(ns, box.x + box.w / 2, box.y + box.h / 2);
      },
      clearFocus: function () { focused = null; pin.hidden = true; drawBoxes(); },
      fit: fit,
      hasPicture: function () { return !!W; }
    };
  }

  window.GESMapView = { create: create };
})();
