/* rules3d.js: the rule in force, shown under the stage on the page and printed on the stage in the exported film.
   The film (film3d.js) says when each chain, leaf site and flower site of the tree on show arrives (Film3D.arrivals()). The trace of the
   tree's grammar (packs/<id>/rules_trace.json) says which production made each of them, at which derivation
   step, and at which place of that production's successor. This file joins the two by index, once per tree, into a table of 2,560 rows:
   the production on show, the step, the module being carried out, the tape's position and the opacity. Drawing is a lookup in that table.

   Shape: one to three lines of small mono type in a top corner of the stage square, over the empty ground above the crown.
     RULE 3 OF 10 · STEP 4 OF 8 · ×12 · SEED 107 · ALSO 5 8     the production, the step that emitted the part, the firings of that
                                                                  production at that step, the seed; the others arriving within the beat
     S(n,len)  if n == 3  p 0.55                                predecessor, condition, probability as the grammar states them
     -> ... F(len/3) T(ta) [ +(a) N(5) W(1) ] ...                the successor as a tape; the module that makes the part on show sits at
                                                                  a fixed mark in the accent colour, what is done is dimmer, what is to come muted
   The production shown is one that made wood or sites arriving at that moment (the largest share; the others by number). For one beat
   (40 frames) after its last change of text a print is not replaced and its text does not change, also when the parts it made have
   finished; within that beat it can only end, once nothing has arrived for QUIET frames (so the last print of a stretch may stand a
   little under a beat). Its header (the step, the others) is taken at the start of an episode and again at most once a beat while the
   production's own parts arrive; the others are those arriving within the beat that starts there, and the step is that of its heaviest
   part in that beat. A print replaced by another is cut over at full strength; it fades only in from nothing and out to nothing.
   Nothing is shown while nothing arrives. A tree without a trace shows nothing.

   On the page the rule stands in a strip under the stage's floor (#ruleStrip) and does not go: the latest production shown at or before
   the frame stays at full strength until the next one, and before the first the tree's axiom stands there. The print on the stage, with
   its fades and its place in the top band, is drawn only while a film is exported, which has no page around it.

   window.Rules3D = { on(), setOn(bool), draw(f, ctx, W), info(f), ready() }. ?rules=0 in the address starts it off. */
(function () {
  'use strict';
  const FRAMES = 2560, BEAT = 40, POP = 14, QUIET = 24, FADE_IN = 8, FADE_OUT = 12;
  const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
  let enabled = !/[?&]rules=0(&|$)/.test(location.search);
  const cache = new Map();                 // tree id -> { state: 'loading' | 'none' | 'ready' | 'wait', T, tries }
  let tokens = null;                       // the page's colours, read once
  const colours = () => {
    if (tokens) return tokens;
    const cs = getComputedStyle(document.documentElement), g = (n, d) => (cs.getPropertyValue(n) || d).trim() || d;
    tokens = { ink: g('--ink', '#eeeae4'), muted: g('--muted', '#a7a8a6'), cyan: g('--cyan', '#5bd4ff') };
    return tokens;
  };
  const smooth = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

  /* ───────── a production, read for display ───────── */
  function parseRule(text) {
    const at = text.indexOf(' -> ');
    let left = at < 0 ? text : text.slice(0, at);
    const succ = at < 0 ? '' : text.slice(at + 4), w = left.indexOf(' where ');
    if (w >= 0) left = left.slice(0, w);
    const head = left.split(':').map(s => s.trim());
    const toks = [], starts = [];
    let i = 0, len = 0;
    while (i < succ.length) {
      if (/\s/.test(succ[i])) { i++; continue; }
      const s0 = i; i++;
      if (succ[i] === '(') { let d = 1, j = i + 1; while (d && j < succ.length) { if (succ[j] === '(') d++; else if (succ[j] === ')') d--; j++; } i = j; }
      const t = succ.slice(s0, i);
      starts.push(len); toks.push(t); len += t.length + 1;
    }
    const cond = head[1] || '', wt = head[2] || '';
    return { head: head[0] + (cond ? '  if ' + cond : '') + (wt ? '  p ' + wt : ''), tape: toks.join(' '), starts, toks };
  }

  /* ───────── the table of a tree ───────── */
  function build(trace, arr, plans) {
    const nProd = trace.prod.length, rules = trace.prod.map(parseRule);
    // the axiom is shown as one more rule (number nProd + 1 inside) for the parts the trace credits to it and to no production
    const AX = typeof trace.axiom === 'string' && trace.axiom ? nProd + 1 : 0, nAll = nProd + (AX ? 1 : 0);
    if (AX) { const ar = parseRule('x -> ' + trace.axiom); ar.head = 'axiom'; rules.push(ar); }
    const parts = [];                      // arrival start, end, production, step, module place, weight
    const push = (a, b, p, s, m, w) => { if (p > 0 && Number.isFinite(a)) parts.push({ a: Math.round(a), e: Math.round(Math.max(a, b)) + POP, p, s, m, w }); };
    const C = trace.chains, nc = C.p.length;
    let lenSum = 0;
    for (let i = 0; i < nc; i++) lenSum += arr.len[i] || 0;
    lenSum = lenSum || 1;
    for (let i = 0; i < nc; i++) {
      let p = C.p[i], st = C.s[i];
      // a chain the axiom opens but a production grew further: show that production
      if (p === 0) { const code = C.x[i] && C.x[i].find(v => v > 63); if (code !== undefined) { p = code >> 6; st = code & 63; } else p = AX; }
      push(arr.a[i], arr.b[i], p, st, C.m[i], (arr.len[i] || 0) / lenSum);
    }
    const sites = (tr, frames) => {
      const n = frames.length;
      for (let i = 0; i < n; i++) { const r = tr.t[tr.i.charCodeAt(i) - 256]; push(frames[i], frames[i], r[0] || AX, r[1], r[2], 1 / n); }
    };
    sites(trace.leaves, arr.leaves); sites(trace.flowers, arr.flowers);
    // weight of each production at each frame (a difference array per production), and who is active
    const D = new Float64Array((nAll + 1) * (FRAMES + 1));
    for (const q of parts) { const a = Math.min(FRAMES, Math.max(0, q.a)), e = Math.min(FRAMES, q.e); D[q.p * (FRAMES + 1) + a] += q.w; D[q.p * (FRAMES + 1) + e] -= q.w; }
    const W = new Float32Array((nAll + 1) * FRAMES);
    for (let p = 1; p <= nAll; p++) { let s = 0; for (let f = 0; f < FRAMES; f++) { s += D[p * (FRAMES + 1) + f]; W[p * FRAMES + f] = s > 1e-7 ? s : 0; } }
    const byProd = Array.from({ length: nAll + 1 }, () => []);
    parts.forEach(q => byProd[q.p].push(q));
    byProd.forEach(l => l.sort((x, y) => x.a - y.a));
    // the part that is being carried out at frame f within production p: the latest arrival still in its window, the heaviest of a tie
    const markOf = (p, f) => {
      const l = byProd[p]; let lo = 0, hi = l.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (l[mid].a <= f) lo = mid + 1; else hi = mid; }
      let best = null;
      for (let i = lo - 1; i >= 0; i--) {
        const q = l[i];
        if (best && q.a < best.a) break;
        if (q.e > f && (!best || q.w > best.w)) best = q;
      }
      return best;
    };
    const prodAt = new Int16Array(FRAMES).fill(-1), stepAt = new Int8Array(FRAMES), tokAt = new Int16Array(FRAMES), colAt = new Float32Array(FRAMES), alphaAt = new Float32Array(FRAMES);
    const headAt = new Array(FRAMES).fill(null);
    const eps = [], changes = [];
    let cur = 0, since = -1e9, lastActive = -1e9, ep = null, mk = null, col = 0, lastHead = null, keyEp = null, keyAt = -1e9, keyInst = '', shStep = 0, shAlso = '';
    for (let f = 0; f < FRAMES; f++) {
      let best = 0, bw = 0;
      for (let p = 1; p <= nAll; p++) { const w = W[p * FRAMES + f]; if (w > bw) { bw = w; best = p; } }
      const curW = cur ? W[cur * FRAMES + f] : 0;
      if (cur && curW > 0) lastActive = f;
      let next = cur;
      if (!cur) { if (best) next = best; }
      else if (f - keyAt < BEAT) { if (curW <= 0 && !best && f - lastActive >= QUIET) next = 0; }   // a print stands its beat, finished parts or not
      else if (curW > 0) { if (best && best !== cur && bw > 1.25 * curW) next = best; }
      else if (best) next = best;                                   // the part it made has finished: the next one comes
      else if (f - lastActive >= QUIET) next = 0;                    // nothing has arrived for a while: it goes
      if (next !== cur) {
        const from = cur;
        if (ep) { ep.f1 = f; ep.out = next === 0; ep = null; }
        cur = next; since = f; keyAt = f; mk = null;
        if (cur) { ep = { f0: f, f1: FRAMES, p: cur, in: from === 0, out: true }; eps.push(ep); lastActive = f; }
        changes.push([f, cur]);
      }
      if (!cur) { keyEp = null; continue; }
      const m = markOf(cur, f) || mk;
      if (m) {
        if (m !== mk) { mk = m; }
      }
      if (!mk) continue;
      const rl = rules[cur - 1], target = rl.starts[Math.min(mk.m, rl.starts.length - 1)] || 0;
      col = f === since || ep === null ? target : col + (target - col) * 0.3;
      if (Math.abs(target - col) < 0.02) col = target;
      prodAt[f] = cur; stepAt[f] = mk.s; tokAt[f] = Math.min(mk.m, rl.starts.length - 1); colAt[f] = col;
      // the others that arrive now, by number only; what the header shows is taken once an episode and then at most once a beat
      const inst = [];
      for (let p = 1; p <= nAll; p++) if (p !== cur && W[p * FRAMES + f] > 0) inst.push(p);
      const key = mk.s + ':' + inst.join(',');
      if (keyEp !== ep || (key !== keyInst && f - keyAt >= BEAT && curW > 0)) {
        const f1 = Math.min(FRAMES, f + BEAT), o = [];
        for (let p = 1; p <= nAll; p++) { if (p === cur) continue; let sum = 0; for (let g = f; g < f1; g++) sum += W[p * FRAMES + g]; if (sum > 0) o.push([p, sum]); }
        o.sort((x, y) => y[1] - x[1]);
        let bq = null;
        for (const q of byProd[cur]) if (q.a < f1 && q.e > f && (!bq || q.w > bq.w)) bq = q;
        shStep = (bq || mk).s;
        shAlso = o.length ? ' · ALSO ' + o.slice(0, 3).map(x => (x[0] === AX ? 'AX' : x[0])).join(' ') + (o.length > 3 ? ' +' + (o.length - 3) : '') : '';
        keyEp = ep; keyAt = f; keyInst = key;
        const fired = trace.steps[shStep - 1] ? trace.steps[shStep - 1].f[cur - 1] : 0;
        // the header in the lengths it can be shown in, the longest first
        lastHead = cur === AX ? [`AXIOM · SEED ${trace.seed}${shAlso}`, `AXIOM · SEED ${trace.seed}`, 'AXIOM']
          : [`RULE ${cur} OF ${nProd} · STEP ${shStep} OF ${trace.generations} · ×${fired} · SEED ${trace.seed}${shAlso}`, `RULE ${cur} OF ${nProd} · STEP ${shStep} OF ${trace.generations} · ×${fired}`,
            `RULE ${cur}/${nProd} · STEP ${shStep}/${trace.generations} · ×${fired}`, `RULE ${cur}/${nProd} STEP ${shStep}`, `RULE ${cur}/${nProd}`];
      }
      stepAt[f] = shStep; headAt[f] = lastHead;
    }
    // opacity: in over FADE_IN frames from the start of an episode, out over the last FADE_OUT frames of it (its end is the quiet time after the last arrival)
    for (const e of eps) {
      for (let f = e.f0; f < e.f1; f++) {
        if (prodAt[f] !== e.p) continue;
        alphaAt[f] = Math.min(e.in ? smooth((f - e.f0 + 1) / FADE_IN) : 1, e.out ? smooth((e.f1 - f) / FADE_OUT) : 1);
      }
    }
    // the latest frame at or before each frame on which a production stood (the strip under the stage keeps that one on show); -1 before the first
    const lastAt = new Int16Array(FRAMES);
    for (let f = 0, la = -1; f < FRAMES; f++) { if (prodAt[f] >= 0) la = f; lastAt[f] = la; }
    const axHead = AX ? [`AXIOM · SEED ${trace.seed} · ${nProd} RULES · ${trace.generations} STEPS`, `AXIOM · SEED ${trace.seed}`, 'AXIOM'] : null;
    return { prodAt, stepAt, tokAt, colAt, alphaAt, headAt, lastAt, ax: AX, axHead, rules, eps, changes, nProd: nAll, W, trace, parts: parts.length, top: arr.top, plans, place: {} };
  }

  /* ───────── where it stands ───────── */
  // The type in css px by the stage's width (the stage is 1024 units wide), in the stage's top band, over the empty ground above the crown.
  // Every episode (a stretch of frames in which one production is shown) gets its place once: the widest free stretch of that band, the left
  // end of the band when it is free, once the insets and audition brackets planned for those frames (Film3D.insetPlans) are taken out.
  // The insets change their arrangement at another width than the type changes its size (Birds3D.layoutOf: wide above a stage of 400 css px;
  // the type: 560), and their squares and labels are sized by the stage's real width, so each is taken as it is drawn at this width.
  function layout(T, cw, ctx) {
    const cl = cw >= 560 ? 'a' : 'b', key = cl + ':' + Math.round(cw);
    if (T.place.key === key) return T.place;
    const k = 1024 / cw, fpx = cl === 'a' ? 10 : 9, fs = fpx * k, lh = fs * (cl === 'a' ? 1.4 : 1.2);
    ctx.font = fs + 'px ' + MONO;
    const chw = ctx.measureText('MMMMMMMMMM').width / 10;
    const mx = 10 * k, my = (cl === 'a' ? 8 : 5) * k, full = Math.max(24, Math.min(cl === 'a' ? 84 : 64, Math.floor((1024 - 2 * mx) / chw)));
    // lines: three where the crown's top leaves the room, else two
    const room = T.top - 26;
    const lines = my + 3 * lh + 2 * k <= room ? 3 : my + 2 * lh <= T.top - k ? 2 : 1;
    const bh = lines * lh, pad = 8 * k, top0 = my - pad, minCols = cl === 'a' ? 44 : 30;
    const lay = window.Birds3D && window.Birds3D.layoutOf ? window.Birds3D.layoutOf(cw) : null, icl = lay ? lay.cl : cl;
    // what stands in the band, and when: an inset with its label; an audition bracket's two upper corner ticks
    const obst = [];
    for (const q of T.plans) {
      if (q.cl !== icl && q.cl !== '*') continue;
      let rs = [q.r];
      if (q.cl === '*') rs = [[q.r[0] - 1, q.r[1] - 1, q.r[0] + 21, q.r[1] + 21], [q.r[2] - 21, q.r[1] - 1, q.r[2] + 1, q.r[1] + 21]];
      else if (lay && q.c) {
        // the planned place joined with the square and the label as drawn here: side lay.frac of the stage about c, the label above it from its left edge
        const h = lay.frac * 512, x0 = q.c[0] - h, y0 = q.c[1] - h;
        rs = [[Math.min(q.r[0], x0), Math.min(q.r[1], y0 - 1.4 * lay.font), Math.max(q.r[2], x0 + Math.max(2 * h, q.lab * 0.62 * lay.font)), Math.max(q.r[3], y0 + 2 * h)]];
      }
      for (const r of rs) if (r[3] > top0 && r[1] < my + bh + pad) obst.push({ f0: q.f0 - 2, f1: q.f1 + 2, x0: r[0] - pad, x1: r[2] + pad, y0: r[1], y1: r[3] });
    }
    // the widest free stretch of the band for an episode with n lines (the left end when it holds the whole line): [x, columns]
    const stretch = (e, n) => {
      const bot = my + n * lh + pad;
      let free = [[mx, 1024 - mx]];
      for (const o of obst) if (o.f0 < e.f1 && o.f1 > e.f0 && o.y0 < bot && o.y1 > top0) free = free.flatMap(([u, v]) => (o.x1 <= u || o.x0 >= v ? [[u, v]] : [[u, o.x0], [o.x1, v]].filter(w => w[1] > w[0])));
      const best = free.find(v => v[0] <= mx + 1 && v[1] - v[0] >= full * chw) || free.slice().sort((u, v) => (v[1] - v[0]) - (u[1] - u[0]))[0];
      return best ? [best[0], Math.min(full, Math.floor((best[1] - best[0]) / chw))] : [mx, 0];
    };
    const xAt = new Float32Array(FRAMES), colsAt = new Uint8Array(FRAMES), linesAt = new Uint8Array(FRAMES).fill(lines), squeezed = [], headerOnly = [];
    for (const e of T.eps) {
      let n = lines, r = stretch(e, n);
      // under the width that reads, the header line alone, where the band of one line is freer
      if (r[1] < minCols && n > 1) { n = 1; r = stretch(e, 1); headerOnly.push([e.f0, e.f1, r[1]]); }
      if (r[1] < (n === 1 ? 10 : minCols)) squeezed.push([e.f0, e.f1, r[1], n]);
      xAt.fill(r[0], e.f0, e.f1); colsAt.fill(r[1], e.f0, e.f1); linesAt.fill(n, e.f0, e.f1);
    }
    T.place = { key, cl, icl, k, fs, lh, chw, mx, my, full, lines, bh, xAt, colsAt, linesAt, squeezed, headerOnly, room, minCols, obst: obst.length };
    return T.place;
  }

  /* ───────── trace loading ───────── */
  function ensure(id) {
    let c = cache.get(id);
    if (c) return c;
    c = { state: 'loading', T: null, tries: 0 };
    cache.set(id, c);
    fetch(`packs/${id}/rules_trace.json?v=20261210rt2`).then(r => (r.ok ? r.json() : null)).then(j => {
      c.trace = j && j.v === 1 && j.tree === id && Array.isArray(j.prod) && j.chains ? j : null;
      c.state = c.trace ? 'wait' : 'none';
      redraw();
    }).catch(() => { c.state = 'none'; });
    return c;
  }
  function join(c, id) {
    const F = window.Film3D, arr = F && F.arrivals && F.arrivals();
    if (!arr || arr.id !== id) return;
    const t = c.trace, okN = arr.a.length === t.chains.p.length && arr.leaves.length === t.leaves.i.length && arr.flowers.length === t.flowers.i.length;
    if (!okN) { if (++c.tries > 90) c.state = 'none'; return; }
    c.T = build(t, arr, F.insetPlans ? F.insetPlans() : []);
    c.state = 'ready';
  }
  function redraw() {
    try { const H = window.__HDR; if (H && H.getState && H.setFrame) { const s = H.getState(); if (!s.playing) H.setFrame(s.frame); } } catch (e) { /* the page draws the next frame itself */ }
  }

  /* ───────── the strip under the stage ───────── */
  // The same three lines as the print: the header in the longest form the strip's width holds, the production's head, the successor as a
  // tape with the module that made the latest part at a mark MARK columns in. It is written only where it changed.
  const MARK = 11;
  let strip = null;                        // the strip's elements, found once (false: the page has none)
  function stripEls() {
    if (strip !== null) return strip;
    const g = i => document.getElementById(i), box = g('ruleStrip'), tape = g('rsTape');
    strip = box && tape ? { box, head: g('rsHead'), prod: g('rsProd'), tape, done: tape.children[0], cur: tape.children[1], todo: tape.children[2], T: null, rule: -2, tok: -2, ax: null, hk: null, x: '', cols: 0 } : false;
    if (strip) addEventListener('resize', () => { strip.cols = 0; });
    return strip;
  }
  // T: the table of the tree on show (null: none, or the print is off); keep: its trace is still on its way, so the strip holds its room
  function paintStrip(T, f, keep) {
    const s = stripEls();
    if (!s) return;
    const show = !!T || keep;
    if (s.box.hidden === show) s.box.hidden = !show;
    const g = T ? T.lastAt[f] : -1, ri = !T ? -1 : g < 0 ? T.ax - 1 : T.prodAt[g] - 1;
    if (s.T !== T || ri < 0) { s.T = T; s.rule = -2; s.tok = -2; s.hk = null; }
    if (ri < 0) { if (s.x !== 'none') { s.x = 'none'; s.head.textContent = s.prod.textContent = s.done.textContent = s.cur.textContent = s.todo.textContent = ''; } return; }
    if (!s.cols) {
      const cs = getComputedStyle(s.box), m = document.createElement('canvas').getContext('2d');
      m.font = cs.fontSize + ' ' + cs.fontFamily;
      s.cols = Math.max(12, Math.floor(s.box.clientWidth / (m.measureText('MMMMMMMMMM').width / 10))); s.hk = null;
    }
    const rl = T.rules[ri], hv = g < 0 ? T.axHead : T.headAt[g];
    let h = hv[hv.length - 1];
    for (const v of hv) if (v.length <= s.cols) { h = v; break; }
    if (h !== s.hk) { s.hk = h; s.head.textContent = h; }
    if (ri !== s.rule) { s.rule = ri; s.tok = -2; s.prod.textContent = rl.head; }
    if ((g < 0) !== s.ax) { s.ax = g < 0; s.box.classList.toggle('rs-ax', s.ax); }
    const tk = g < 0 ? -1 : T.tokAt[g];
    if (tk !== s.tok) {
      s.tok = tk;
      const ts = tk < 0 ? 0 : rl.starts[tk], te = tk < 0 ? 0 : ts + rl.toks[tk].length;
      s.done.textContent = rl.tape.slice(0, ts); s.cur.textContent = rl.tape.slice(ts, te); s.todo.textContent = rl.tape.slice(te);
    }
    const x = (g < 0 ? 0 : MARK - T.colAt[g]).toFixed(2);
    if (x !== s.x) { s.x = x; s.tape.style.transform = 'translateX(' + x + 'ch)'; }
  }

  /* ───────── drawing ───────── */
  function draw(f, ctx, W) {
    const F = window.Film3D, id = enabled && F && F.treeId && (!F.marksOn || F.marksOn()) ? F.treeId() : null;
    let T = null, wait = false;
    if (id) {
      const c = ensure(id);
      if (c.state === 'wait') join(c, id);
      if (c.state === 'ready') T = c.T; else wait = c.state !== 'none';
    }
    f = ((f | 0) % FRAMES + FRAMES) % FRAMES;
    if (!(window.__EXPORT3D && window.__EXPORT3D.busy)) { paintStrip(T, f, wait); return; }
    if (!T) return;
    const a = T.alphaAt[f];
    if (!(a > 0.004) || T.prodAt[f] < 0) return;
    const cv = ctx.canvas, cw = cv.clientWidth || W, L = layout(T, cw, ctx), col = colours(), rl = T.rules[T.prodAt[f] - 1];
    const sc = cv.width / W, x0 = L.xAt[f], y0 = L.my, ncol = L.colsAt[f];
    if (ncol < 12) return;
    ctx.save();
    ctx.setTransform(sc, 0, 0, sc, 0, 0);
    ctx.font = L.fs + 'px ' + MONO; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.setLineDash([]);
    const base = i => y0 + i * L.lh + L.fs * 1.0, cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
    ctx.globalAlpha = a;
    ctx.fillStyle = col.ink; { const hv = T.headAt[f]; let h = hv[hv.length - 1]; for (const v of hv) if (v.length <= ncol) { h = v; break; } ctx.fillText(cut(h, ncol), x0, base(0)); }
    if (L.linesAt[f] === 1) { ctx.restore(); return; }
    // line 2: the production's head (three lines) or the head and the tape's start (two lines)
    const headCols = L.lines === 3 ? Math.min(rl.head.length, ncol) : Math.min(rl.head.length, Math.floor(ncol * 0.42));
    ctx.fillStyle = col.muted; ctx.fillText(cut(rl.head, headCols), x0, base(1));
    // the tape
    const tl = L.lines === 3 ? 2 : 1, c0 = L.lines === 3 ? 0 : headCols + 4, arrow = L.lines === 3 ? 3 : 0, n = ncol - c0 - arrow;
    const tx = x0 + (c0 + arrow) * L.chw, ty = base(tl), mark = Math.min(11, n >> 1), off = T.colAt[f];
    const tape = rl.tape, tk = T.tokAt[f], ts = rl.starts[tk], te = ts + rl.toks[tk].length;
    const first = Math.ceil(off - mark) - 1, last = first + n + 2;      // the characters on view: index i stands at column mark + i - off
    ctx.save();
    ctx.beginPath(); ctx.rect(tx, ty - L.fs * 1.05, n * L.chw, L.lh); ctx.clip();
    const seg = (i0, i1, style, alpha) => {
      i0 = Math.max(i0, first, 0); i1 = Math.min(i1, last, tape.length);
      if (i1 <= i0) return;
      ctx.globalAlpha = a * alpha; ctx.fillStyle = style;
      ctx.fillText(tape.slice(i0, i1), tx + (mark + i0 - off) * L.chw, ty);
    };
    seg(0, ts, col.muted, 0.38); seg(ts, te, col.cyan, 1); seg(te, tape.length, col.muted, 0.88);
    ctx.globalAlpha = a * 0.7; ctx.strokeStyle = col.cyan; ctx.lineWidth = Math.max(1, L.k * 0.8);
    const mxp = tx + mark * L.chw - L.chw * 0.12;
    ctx.beginPath(); ctx.moveTo(mxp, ty - L.fs * 0.95); ctx.lineTo(mxp, ty + L.fs * 0.28); ctx.stroke();
    ctx.restore();
    if (L.lines === 3) { ctx.fillStyle = col.muted; ctx.fillText('->', x0, ty); }
    else { ctx.fillStyle = col.muted; ctx.fillText('->', x0 + (headCols + 1) * L.chw, ty); }
    ctx.restore();
  }

  window.Rules3D = {
    on: () => enabled,
    setOn(v) { const b = v === undefined ? true : !!v; if (b !== enabled) { enabled = b; redraw(); } return enabled; },
    draw,
    ready: () => { const F = window.Film3D, c = F && F.treeId && cache.get(F.treeId()); return !!c && c.state === 'ready'; },
    // a read-out of the table at frame f of the tree on show (tests, checks): what is shown, why, and where
    info(f, id) {
      const F = window.Film3D, c = cache.get(id || (F && F.treeId && F.treeId()));
      if (!c || !c.T) return null;
      const T = c.T; f = ((f | 0) % FRAMES + FRAMES) % FRAMES;
      const p = T.prodAt[f], w = [];
      for (let q = 1; q <= T.nProd; q++) if (T.W[q * FRAMES + f] > 0) w.push([q, +T.W[q * FRAMES + f].toFixed(4)]);
      return { f, prod: p, step: T.stepAt[f], token: T.tokAt[f], col: +T.colAt[f].toFixed(2), alpha: +T.alphaAt[f].toFixed(3), head: T.headAt[f] ? T.headAt[f][0] : '', arriving: w,
        x: T.place.xAt ? +T.place.xAt[f].toFixed(1) : null, cols: T.place.colsAt ? T.place.colsAt[f] : null };
    },
    // lay the print out for a stage of css width cw without drawing (checks): lines, columns, the episodes squeezed below the width that reads
    measure(id, cw) {
      const F = window.Film3D, c = cache.get(id || (F && F.treeId && F.treeId()));
      if (!c || !c.T) return null;
      const L = layout(c.T, cw, document.createElement('canvas').getContext('2d'));
      return { key: L.key, lines: L.lines, full: L.full, fs: +L.fs.toFixed(2), room: +L.room.toFixed(1), obst: L.obst, squeezed: L.squeezed, headerOnly: L.headerOnly, episodes: c.T.eps.length };
    },
    // the reach of the insets' source brackets and leaders (Film3D.sourceMarks) against the print's lines, for a stage of css width cw: each mark's height
    // above the print's lowest line in the frames both stand; margin < 0 would be a meeting
    sources(id, cw) {
      const F = window.Film3D, c = cache.get(id || (F && F.treeId && F.treeId()));
      if (!c || !c.T || !F.sourceMarks) return null;
      const L = layout(c.T, cw, document.createElement('canvas').getContext('2d')), out = [];
      for (const q of F.sourceMarks()) {
        if (q.cl !== L.icl) continue;
        let low = null;
        for (const e of c.T.eps) if (e.f0 < q.f1 && e.f1 > q.f0) { const b = L.my + L.linesAt[e.f0] * L.lh; low = low === null ? b : Math.max(low, b); }
        if (low !== null) out.push({ kind: q.kind, f0: q.f0, f1: q.f1, top: +q.top.toFixed(1), cy: +q.cy.toFixed(1), low: +low.toFixed(1), margin: +(Math.min(q.top, q.cy) - low).toFixed(1) });
      }
      return { key: L.key, marks: out, minMargin: out.length ? Math.min(...out.map(v => v.margin)) : null };
    },
    table(id) { const F = window.Film3D, c = cache.get(id || (F && F.treeId && F.treeId())); return c && c.T ? { changes: c.T.changes, episodes: c.T.eps.map(e => [e.f0, e.f1, e.p]), parts: c.T.parts, layout: c.T.place.key ? { key: c.T.place.key, lines: c.T.place.lines, full: c.T.place.full, fs: +c.T.place.fs.toFixed(2), squeezed: c.T.place.squeezed, headerOnly: c.T.place.headerOnly, minCols: c.T.place.minCols, room: +c.T.place.room.toFixed(1), obst: c.T.place.obst } : null } : null; },
  };
})();
