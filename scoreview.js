/* scoreview.js: the music of the film as one drawing, on the same 16-bar axis as the page's rule.
 *
 * Reads view.json and strip.webp from the folder base/<id>/. Draws, in the page's own tokens:
 *   the spectrogram as ink (density, not colour); each animal phrase as a contour from its notes; the room the band
 *   leaves it as the film's corner brackets (the carve is the ink thinning inside); the solo bar; the locks as
 *   hairlines; the tree's answers as rings; the percussive hits as ticks, grouped by passage; the bars 01-16.
 *
 * Cost: the static drawing is made once per width, on its own canvas (on load and on resize).
 * Per animation frame the film's frame number is read; the overlay (playhead and, while a phrase sounds, its
 * contour and bracket) is redrawn only when that number changes: one clear and a dozen strokes. The overlay canvas
 * is the only one touched.
 *
 *   ScoreView.mount(el, { id, base, labels, getFrame, setFrame }) -> Promise<{ destroy, resize }>
 *   On the film page it mounts itself into #scoreStrip when the address has ?score=1.
 */
(function () {
  'use strict';
  const FRAMES = 2560, BAR = 160, F_LO = 60, F_HI = 12000, LN = Math.log(F_HI / F_LO);
  const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const PASSAGE = { trunk: 'TRUNK', branch: 'BRANCH', leaf_audition: 'LEAF', flower: 'FLOWER', flower_fall: 'FALL', fruit_fall: 'FRUIT', last_detach: 'DETACH' };
  const hz2t = hz => 1 - Math.log(hz / F_LO) / LN;                    // 0 at the top (12 kHz), 1 at the bottom (60 Hz)

  const css = (n, d) => (getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d);
  const rgb = h => { h = h.replace('#', ''); return [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16)); };

  function mount(root, o) {
    o = o || {};
    const id = o.id || 'present', base = (o.base || 'music/view/') + id + '/';
    const hdr = () => window.__HDR;
    let own = 0;                                                         // a playhead of its own when there is no film
    const getFrame = o.getFrame || (() => (hdr() ? hdr().getState().frame : own));
    const setFrame = o.setFrame || (f => { if (hdr()) hdr().setFrame(f); else own = f; });
    const labels = o.labels !== false;
    let alive = true, view, img, G, ctxT, base2d, cvB, cvT, wrap, raf = 0, shown = -1, litShown = -2, pending = null, ro, lastW = 0;

    const P = {                                                          // the page's tokens
      bg: css('--bg', '#101112'), ink: css('--ink', '#eeeae4'), muted: css('--muted', '#a7a8a6'), rule: css('--rule', '#303234'),
      cyan: css('--cyan', '#5bd4ff'), coral: css('--coral', '#ff5a52'), bar4: '#4a4648',
    };

    return Promise.all([
      fetch(base + 'view.json').then(r => r.json()),
      new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = base + 'strip.webp'; }),
    ]).then(([v, im]) => {
      if (!alive) return null;
      view = v; img = im;
      wrap = document.createElement('div'); wrap.className = 'sv';
      cvB = document.createElement('canvas'); cvB.className = 'sv-base';
      cvT = document.createElement('canvas'); cvT.className = 'sv-top';
      cvT.tabIndex = 0; cvT.setAttribute('role', 'slider'); cvT.setAttribute('aria-label', 'Score timeline');
      cvT.setAttribute('aria-valuemin', 0); cvT.setAttribute('aria-valuemax', FRAMES - 1); cvT.setAttribute('aria-valuenow', 0);
      wrap.append(cvB, cvT); root.replaceChildren(wrap);
      base2d = cvB.getContext('2d'); ctxT = cvT.getContext('2d');
      layout(); bind();
      ro = new ResizeObserver(() => { if (Math.abs(root.clientWidth - lastW) > 0.5) layout(); });
      ro.observe(root);
      raf = requestAnimationFrame(tick);
      return { destroy, resize: layout, view };
    });

    // ── geometry: one column per film frame across the width, as the page's rule ──
    function layout() {
      const W = Math.max(200, Math.round(root.clientWidth)); lastW = root.clientWidth;
      const narrow = W < 560, dpr = Math.min(3, window.devicePixelRatio || 1);
      const T = labels ? 15 : 0;
      const Pl = o.plotHeight || Math.round(Math.max(narrow ? 120 : 150, Math.min(o.maxPlot || 340, W * (narrow ? 0.34 : 0.26))));
      const vy = T + Pl + 7, vh = 12, hy = vy + vh + 8, hh = 9, ly = hy + hh + 5;
      const H = ly + 2 * 11 + 2;
      G = { W, H, T, Pl, vy, vh, hy, hh, ly, dpr, narrow, fs: narrow ? 9 : 10 };
      for (const c of [cvB, cvT]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + 'px'; c.style.height = H + 'px'; }
      wrap.style.height = H + 'px';
      drawBase(); shown = -1; litShown = -2; paint(getFrame());
    }
    function X(f) { return f / FRAMES * G.W; }
    function Y(hz) { return G.T + hz2t(hz) * G.Pl; }

    // ── the static drawing ──
    function ink() {                                                     // the strip as ink: the level is the ink's opacity; columns box-filtered to the device pixels
      const w = Math.round(G.W * G.dpr), sc = document.createElement('canvas'); sc.width = img.naturalWidth; sc.height = img.naturalHeight;
      const s = sc.getContext('2d', { willReadFrequently: true }); s.drawImage(img, 0, 0);
      const src = s.getImageData(0, 0, sc.width, sc.height).data, sw = sc.width, sh = sc.height;
      const out = new ImageData(w, sh), d = out.data, [r, g, b] = rgb(P.ink), k = sw / w;
      for (let x = 0; x < w; x++) {
        const a0 = x * k, a1 = (x + 1) * k, c0 = Math.floor(a0), c1 = Math.min(sw - 1, Math.ceil(a1) - 1);
        for (let y = 0; y < sh; y++) {
          let sum = 0, wt = 0;
          for (let c = c0; c <= c1; c++) { const ww = Math.min(a1, c + 1) - Math.max(a0, c); sum += src[(y * sw + c) * 4] * ww; wt += ww; }
          const o4 = (y * w + x) * 4; d[o4] = r; d[o4 + 1] = g; d[o4 + 2] = b; d[o4 + 3] = Math.round(0.92 * sum / wt);
        }
      }
      const c = document.createElement('canvas'); c.width = w; c.height = sh; c.getContext('2d').putImageData(out, 0, 0);
      return c;
    }

    function corners(c, x0, y0, x1, y1, l) {                             // the film's corner brackets
      c.beginPath();
      c.moveTo(x0, y0 + l); c.lineTo(x0, y0); c.lineTo(x0 + l, y0);
      c.moveTo(x1 - l, y0); c.lineTo(x1, y0); c.lineTo(x1, y0 + l);
      c.moveTo(x0, y1 - l); c.lineTo(x0, y1); c.lineTo(x0 + l, y1);
      c.moveTo(x1 - l, y1); c.lineTo(x1, y1); c.lineTo(x1, y1 - l);
      c.stroke();
    }
    function contour(c, ph) {
      c.beginPath();
      for (const n of ph.notes) { n.contour.forEach((p, i) => (i ? c.lineTo(X(p[0]), Y(p[1])) : c.moveTo(X(p[0]), Y(p[1])))); }
      c.stroke();
    }
    function room(ph) { return ph.room ? [ph.room.carve[0], ph.room.carve[1], ph.room.carve_band[0], ph.room.carve_band[1]] : null; }

    function text(c, s, x, y, col, al) {
      c.fillStyle = col; c.textAlign = al || 'left'; c.textBaseline = 'alphabetic'; c.fillText(s, x, y);
    }

    function drawBase() {
      const c = base2d, { W, H, T, Pl, dpr } = G;
      c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
      c.fillStyle = P.bg; c.fillRect(0, 0, W, H);
      // ink
      c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
      c.drawImage(ink(), 0, T, W, Pl);
      // bars: hairlines through the plot, as the page's rule (every fourth a little stronger)
      c.lineWidth = 1; c.font = `${G.fs - 1}px ${MONO}`;
      for (let b = 0; b < 16; b++) {
        const x = Math.round(b * BAR / FRAMES * W) + 0.5;
        c.strokeStyle = b % 4 === 0 ? P.bar4 : P.rule; c.globalAlpha = 1;
        c.beginPath(); c.moveTo(x, T); c.lineTo(x, T + Pl); c.stroke();
        if (labels) text(c, String(b + 1).padStart(2, '0'), x + 3, T - 4, P.muted);
      }
      c.strokeStyle = P.rule; c.beginPath(); c.moveTo(0, T + Pl + 0.5); c.lineTo(W, T + Pl + 0.5); c.moveTo(0, T - 0.5); c.lineTo(W, T - 0.5); c.stroke();
      // frequency scale: 250, 1k, 4k (and 12k top, 60 bottom are the edges)
      c.font = `${G.fs - 1}px ${MONO}`;
      for (const [hz, t] of [[250, '250'], [1000, '1K'], [4000, '4K']]) {
        const y = Math.round(Y(hz)) + 0.5, tw = c.measureText(t).width;
        c.strokeStyle = P.muted; c.globalAlpha = 0.7; c.beginPath(); c.moveTo(0, y); c.lineTo(5, y); c.stroke(); c.globalAlpha = 1;
        c.fillStyle = P.bg; c.fillRect(7, y - 5, tw + 4, 10); text(c, t, 9, y + 3, P.muted);
      }
      // the solo bar: a rule across the head of the bar and its name
      if (view.solo) {
        const x0 = X(view.solo.from), x1 = X(view.solo.to);
        c.strokeStyle = P.ink; c.globalAlpha = 0.9; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x0, T + 1); c.lineTo(x1, T + 1); c.stroke(); c.globalAlpha = 1; c.lineWidth = 1;
        const nm = G.narrow ? 'SOLO' : 'SOLO · ' + (view.phrases.find(p => p.bird === view.solo.bird) || {}).name;
        c.font = `${G.fs}px ${MONO}`; const tw = c.measureText(nm).width + 4;
        c.fillStyle = P.bg; c.fillRect(x0 + 2, T + 3, tw, G.fs + 3); text(c, nm, x0 + 4, T + 3 + G.fs, P.ink);
      }
      // locks: full-height hairlines
      for (const f of view.locks) {                                      // a ground-coloured gap either side, so the hairline reads on ink and on ground
        const x = Math.round(X(f)) + 0.5, y1 = T + Pl + G.vh + 14;
        c.strokeStyle = P.bg; c.lineWidth = 3; c.beginPath(); c.moveTo(x, T); c.lineTo(x, y1); c.stroke();
        c.strokeStyle = P.ink; c.lineWidth = 1; c.beginPath(); c.moveTo(x, T); c.lineTo(x, y1); c.stroke();
      }
      // the rooms: corner brackets, as the film's auditions
      c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = P.cyan; c.lineWidth = 1; c.globalAlpha = 0.85;
      for (const ph of view.phrases) {
        const r = room(ph); if (!r) continue;
        const x0 = X(r[0]), x1 = X(r[1]), y0 = Y(r[3]), y1 = Y(r[2]);
        corners(c, x0, y0, x1, y1, Math.min(7, 0.3 * (x1 - x0), 0.3 * (y1 - y0)));
      }
      c.globalAlpha = 1;
      // the animal's phrases as contours; the white-eye solid, the tit dashed
      c.lineWidth = 1.5;
      for (const ph of view.phrases) {
        c.strokeStyle = P.coral; c.setLineDash(ph.bird === 'tit' ? [3, 2] : []); contour(c, ph);
      }
      c.setLineDash([]);
      // names, once per animal, above the first bracket
      c.font = `${G.fs}px ${MONO}`;
      const seen = {};
      for (const ph of view.phrases) {
        if (seen[ph.bird]) continue; seen[ph.bird] = 1;
        const r = room(ph) || [ph.start, ph.end, ph.band[0], ph.band[1]];
        const nm = ph.name, tw = c.measureText(nm).width;
        let x = Math.min(X(r[0]), G.W - tw - 6), y = Math.max(T + 2 * G.fs, Y(r[3]) - 4);
        if (view.solo && ph.bird === view.solo.bird) y = Math.max(y, T + 3 * G.fs + 3);
        c.fillStyle = P.bg; c.fillRect(x - 2, y - G.fs, tw + 4, G.fs + 3); text(c, nm, x, y, P.coral);
      }
      // the voice row: each phrase's span and the tree's answers after it
      const vy = G.vy + G.vh / 2;
      c.lineWidth = 1.5; c.strokeStyle = P.coral;
      for (const ph of view.phrases) {
        c.setLineDash(ph.bird === 'tit' ? [3, 2] : []); c.beginPath(); c.moveTo(X(ph.start), vy); c.lineTo(Math.max(X(ph.end), X(ph.start) + 2), vy); c.stroke();
        c.setLineDash([]);
      }
      c.lineWidth = 1; c.strokeStyle = P.ink; c.fillStyle = P.bg;
      for (const ph of view.phrases) for (const a of ph.answers) {
        c.beginPath(); c.arc(X(a.frame), vy, 2.3, 0, 6.2832); c.fill(); c.stroke();
      }
      c.fillStyle = P.muted; c.font = `${G.fs - 1}px ${MONO}`;
      // the hits: a tick for every step of the picture, in groups by passage
      c.strokeStyle = P.ink; c.lineWidth = 1; c.globalAlpha = 0.9; c.beginPath();
      for (const h of view.hits) { const x = Math.round(X(h.frame)) + 0.5; c.moveTo(x, G.hy); c.lineTo(x, G.hy + G.hh); }
      c.stroke(); c.globalAlpha = 1;
      const lanes = [-1e9, -1e9]; c.font = `${G.fs - 1}px ${MONO}`;
      const ps = Object.entries(view.passages).sort((a, b) => a[1].from - b[1].from);
      for (const [k, p] of ps) {
        const nm = PASSAGE[k] || k.toUpperCase(), tw = c.measureText(nm).width, x0 = X(p.from), x1 = Math.max(X(p.to), x0 + 1);
        const lane = lanes.findIndex(e => e + 6 < x0); if (lane < 0 && G.narrow) { /* no room for the name at this width */ }
        const ln = lane < 0 ? -1 : lane;
        c.strokeStyle = P.muted; c.globalAlpha = 0.8; c.beginPath(); c.moveTo(x0, G.hy + G.hh + 3.5); c.lineTo(x1, G.hy + G.hh + 3.5); c.stroke(); c.globalAlpha = 1;
        if (ln >= 0) {
          const tx = Math.min(x0, G.W - tw - 1); text(c, nm, tx, G.ly + 8 + ln * 11, P.muted);
          lanes[ln] = tx + tw;
        }
      }
      c.fillStyle = P.muted; c.font = `${G.fs - 1}px ${MONO}`;
    }

    // ── per frame: the playhead and the phrase that sounds ──
    function litIndex(f) {
      for (let i = 0; i < view.phrases.length; i++) {
        const p = view.phrases[i], r = room(p);
        if (f >= (r ? r[0] : p.start) && f < (r ? r[1] : p.end + 10)) return i;
      }
      return -1;
    }
    function paint(f) {
      const c = ctxT, { W, H, dpr } = G;
      c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
      const li = litIndex(f); litShown = li;
      if (li >= 0) {
        const ph = view.phrases[li], r = room(ph);
        c.lineCap = 'round'; c.lineJoin = 'round';
        if (r) { c.strokeStyle = P.cyan; c.lineWidth = 1.5; corners(c, X(r[0]), Y(r[3]), X(r[1]), Y(r[2]), Math.min(7, 0.3 * (X(r[1]) - X(r[0])), 0.3 * (Y(r[2]) - Y(r[3])))); }
        c.strokeStyle = P.ink; c.lineWidth = 2; contour(c, ph);
        const nm = ph.name, tx = Math.min(X(r ? r[0] : ph.start), W - 60);
        c.font = `${G.fs}px ${MONO}`; const tw = c.measureText(nm).width;
        const ty = Y(r ? r[3] : ph.band[1]) - 4; c.fillStyle = P.bg; c.fillRect(tx - 2, ty - G.fs, tw + 4, G.fs + 3); text(c, nm, tx, ty, P.ink);
      }
      const x = Math.round(f / FRAMES * W * dpr) / dpr;
      c.strokeStyle = P.cyan; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H - 2); c.stroke();
      cvT.setAttribute('aria-valuenow', Math.round(f)); shown = f;
    }
    function tick() {
      if (!alive) return;
      raf = requestAnimationFrame(tick);
      if (pending !== null) { setFrame(pending); pending = null; }
      const f = getFrame();
      if (f !== shown) paint(f);
    }

    // ── pointer: a click or drag moves the film ──
    function bind() {
      const at = e => { const r = cvT.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (FRAMES - 1); };
      let down = false;
      cvT.addEventListener('pointerdown', e => { down = true; cvT.setPointerCapture(e.pointerId); pending = at(e); cvT.focus({ preventScroll: true }); });
      cvT.addEventListener('pointermove', e => { if (down) pending = at(e); });
      const up = () => { down = false; };
      cvT.addEventListener('pointerup', up); cvT.addEventListener('pointercancel', up);
      cvT.addEventListener('keydown', e => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return;
        e.preventDefault(); e.stopPropagation(); pending = Math.max(0, Math.min(FRAMES - 1, getFrame() + d * (e.shiftKey ? BAR : 10)));
      });
    }
    function destroy() { alive = false; cancelAnimationFrame(raf); if (ro) ro.disconnect(); root.replaceChildren(); }
  }

  window.ScoreView = { mount };

  // the film page: only with ?score=1, into #scoreStrip
  const q = new URLSearchParams(location.search);
  const slot = document.getElementById('scoreStrip');
  if (slot && q.get('score') === '1') {
    slot.hidden = false;
    mount(slot.querySelector('.score-view'), { id: 'present', base: 'music/view/', labels: false, maxPlot: 130 }).then(h => {
      const info = document.getElementById('scoreInfo');
      if (h && info) info.textContent = 'THE SOUNDTRACK PLAYING · CORAL LINES ARE THE BIRDS · ' + (h.view.phrases.some(p => p.room) ? 'BRACKETS ARE THE ROOM LEFT THEM · ' : 'NO ROOM IS LEFT THEM · ') + 'TICKS ARE STEPS OF THE PICTURE';
    });
  }
})();
