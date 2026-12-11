'use strict';
/* The film on the 3D renderer (opt-in with ?tree=demo3d). app.js hands over its timing, drawing helpers and flora logic through
   `env`; this file owns the pack loader, the camera path, growth and wind of the 3D wood, the sprite stage and the page glue. */
window.Film3D = (() => {
  const RAD = Math.PI / 180;
  const GAINS = [[0.68, 0.71, 0.78], [0.97, 0.97, 0.99], [1.13, 1.11, 1.04]];   // same three lighting tiers as the flat atlases
  const LAG = 12;                       // a chain whose line is still being drawn at its beat gets its wood this many frames behind the line's tip
  const STUB = 0.3;                     // share of each primary limb's guide line that is drawn from frame 60
  const NOMINAL = [44, 57, 41];         // the mean drawn size (stage px) of a leaf, flower and fruit node: the size of a node with scale 1
  const WIND_DIR = [0.8192, 0, 0.5736]; // world direction of the sway (x, y, z)
  let E = null, R = null, P = null, cv = null, ctx = null, glcv = null;
  // flora sets (leaf and flower atlases): the index, and at most eight sets resident on the GPU (a tree's year names at most seven; the two birds have slots of their own)
  const FL = { sets: {}, lists: [[], []], gpu: [null, null, null, null, null, null, null, null], used: new Set(), busy: null, loads: 0, last: 0, bmp: new Map(), pre: { cur: [], next: [] } };
  // the birds (birds3d.js): shared by every tree. on: loaded and drawn; mix: the soundtrack file label the page plays; items: the state of each at the last frame drawn
  const BD = { want: false, on: false, mix: '', D: null, busy: false, err: '', scale: 1, items: [], loupe: true, rs: {}, lp: [] };
  const st = {
    pendingList: [], held: [null, null], bound: [null, null], own: null, clip: true, probe: false, overBark: 0,
    mode: 'photo', sun: [-35, 40, 0.5], user: 0, yawAbs: null, drag: false, lastX: 0, yaw: 0, pitch: 0, zoom: 1,
    spr: [], sprBuf: new Float32Array(19 * 2048), model: null, pending: false, timing: null, boxes: null, lookNow: '', anim: false,
    lastPolys: null, marks: true, list: [], good: new Set(), bad: new Set(), loop: 0, pinned: false, want: null, lastF: -1, idxLoop: -1,
  };

  /* ───────────────────────── camera path ───────────────────────── */
  // Frame plan on the 40-frame beat grid (160 frames = one bar):
  //   0-2240      sway: 4 degrees either way, four slow cycles over the film (period 640 frames = 16 beats)
  //   960-1920    one full turn (beats 24-48), smoother-step so it starts and ends at rest
  //   2240-2400   the sway fades out; yaw is exactly 0 from frame 2400 to the seam
  const SWAY_DEG = 4;
  const smoother = t => { t = Math.min(1, Math.max(0, t)); return t * t * t * (t * (t * 6 - 15) + 10); };
  function yawPath(f) {
    const th = (f / E.FRAMES) * 2 * Math.PI;
    const env = f < 2240 ? 1 : f >= 2400 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * (f - 2240) / 160);
    const sway = E.REDUCED ? 0 : SWAY_DEG * Math.sin(th * 4) * env;
    return sway + 360 * smoother((f - 960) / 960);
  }
  const wrap180 = a => { a = ((a % 360) + 360) % 360; return a > 180 ? a - 360 : a; };
  function camFor(f) {
    const yaw = (st.yawAbs !== null ? st.yawAbs : yawPath(f) + st.user) + E.S.plx * 14;
    return { yaw, pitch: E.S.ply * 6 };
  }

  /* ───────────────────────── growth timing (same windows as the flat film) ───────────────────────── */
  function growthWindows(maxGen) {
    const G = E.GROW_EDGES, n = maxGen - 1, last = G.length - 1, out = {};
    if (n < 1) return out;
    if (n <= last) { for (let k = 0; k < n; k++) out[k + 2] = [G[k], G[k + 1]]; return out; }
    const groups = Array.from({ length: last }, () => []);
    for (let k = 0; k < n; k++) groups[Math.floor(k * last / n)].push(k + 2);
    groups.forEach((gs, w) => { const a = G[w], d = (G[w + 1] - a) / gs.length; gs.forEach((g, j) => { out[g] = [a + j * d, a + (j + 1) * d]; }); });
    return out;
  }
  // timing of one tree's chains; `ctx` is its renderer context (dense polylines)
  function compileTiming(pack, ctx, year) {
    const ch = pack.chains, byId = {};
    const tm = ch.map((c, i) => {
      const t = { id: c.id, gen: c.gen, role: c.role, parent: c.parent, startF: 0, endF: 0, depth: 0, primary: false, retStart: 0, retEnd: 0, len: ctx.dense[i].total };
      byId[c.id] = t; return t;
    });
    const trunks = tm.filter(t => t.role === 'trunk'), tot = trunks.reduce((s, t) => s + t.len, 0) || 1;
    let acc = 0;
    const [t0, t1] = E.TRUNK_GROW;
    trunks.forEach(t => { t.startF = t0 + (t1 - t0) * acc / tot; acc += t.len; t.endF = t0 + (t1 - t0) * acc / tot; });
    let maxGen = 2;
    tm.forEach(t => { if (t.role !== 'trunk' && t.gen > maxGen) maxGen = t.gen; });
    const win = growthWindows(maxGen), G = E.GROW_EDGES, lastWin = [G[G.length - 2], G[G.length - 1]];
    tm.forEach(t => {
      const par = t.parent ? byId[t.parent] : null;
      t.depth = par ? par.depth + 1 : 0;
      t.primary = !!par && par.role === 'trunk';
      if (t.role === 'trunk') { if (par) par.stemmed = true; return; }
      const w = win[Math.max(2, t.gen)] || lastWin;
      t.startF = Math.max(w[0], par ? par.endF : 0);
      t.endF = Math.max(w[1], t.startF + 1);
      // the film's own year: the last generation arrives in steps on the glass hits (frames 300 to 316), not as one window
      if (year.legacy && t.startF === G[G.length - 2]) { t.startF = Math.max(E.GLASS_STEPS[Math.floor(E.hash(tm.indexOf(t), 91) * E.GLASS_STEPS.length)], par ? par.endF : 0); t.endF = Math.max(G[G.length - 1], t.startF + 1); }
    });
    // a tree whose winter is whole keeps every chain; a pruned winter keeps the pack's winter stage
    const wset = year.winter.state === 'whole' ? new Set(ch.map(c => c.id)) : new Set(pack.stages.winter), wl = tm.filter(t => wset.has(t.id));
    const levels = [...new Set(wl.map(t => t.depth))].sort((a, b) => b - a);
    const span = (E.RETRACT[1] - E.RETRACT[0]) / Math.max(1, levels.length);
    wl.forEach(t => { t.winter = true; t.retStart = E.RETRACT[0] + levels.indexOf(t.depth) * span; t.retEnd = t.retStart + span; });
    return { tm, winterIdx: tm.map((t, i) => (wset.has(t.id) ? i : -1)).filter(i => i >= 0) };
  }
  // fraction of chain ci that exists at frame f (the guide line; the wood uses f - LAG)
  function reveal(ci, f) {
    const t = st.timing[ci];
    if (t.role === 'trunk') return E.clamp((f - t.startF) / (t.endF - t.startF));
    if (t.primary) {
      const s = STUB;
      if (f < E.GROW_EDGES[0]) return s * E.clamp((f - 60) / 20);
      return s + (1 - s) * E.sm((f - t.startF) / (t.endF - t.startF));
    }
    if (f < E.GROW_EDGES[0]) return 0;
    return E.sm((f - t.startF) / (t.endF - t.startF));
  }

  /* ───────────────────────── wind ───────────────────────── */
  // Cantilever sway of the whole crown as a displacement field of rest height, so joints stay joined and depth moves for real.
  function windFn(f, pf) {
    const we = E.wenv(f);
    const slow = we * 0.011 * E.windRange(pf, 0.85, 0, 8), fast = we * 0.011 * E.windRange(pf, 0.85, 8, 30);
    const out = [0, 0, 0];
    const fn = y => {
      const h = Math.max(0, (y - 0.08) / 0.84);
      const s = 0.84 * 1.15 * (slow * h * h * h + fast * h * h * h * h);
      out[0] = s * WIND_DIR[0]; out[1] = 0; out[2] = s * WIND_DIR[2];
      return out;
    };
    fn.k = [slow, fast, WIND_DIR[0], WIND_DIR[2]];     // the same displacement as uniforms, for the wood mesh's vertex shader
    return fn;
  }

  /* ───────────────────────── what exists at frame f ───────────────────────── */
  // bark: the trunk wears the TRUNK slot's ring and every other limb the BRANCH slot's. The trunk beats (f80-160) and the branch
  // beats (f320-480) audition exactly the looks listed in the pack's slots.T and slots.B, in that order, the last being the pack's own.
  const barkList = role => (st.own ? [ownBark()] : (role === 0 ? P.slots.T : P.slots.B).filter(id => P.looks[id]));
  const ownBark = () => P.slots.B[P.slots.B.length - 1];
  /* every tree but demo3d: the wood, leaves and flowers are the tree's own species at every frame, and the hits of the soundtrack bring
     batches of its own pieces instead of flipping candidates. st.own is the schedule of the tree on show (null: demo3d, which auditions). */
  const ownFor = id => id !== 'demo3d';
  // the percussive hits of out/audio/audio_events.json: trunk and branch cuts, then the tumblers, ticks and flower cuts (arps stand in where a span holds few)
  const HIT = { trunk: [], branch: [], perc: [], arp: [] };
  async function loadHits() {
    const r = await fetch('out/audio/audio_events.json' + E.VER, { cache: 'no-store' });
    if (!r.ok) throw new Error('missing');
    const ev = (await r.json()).events, uniq = a => [...new Set(a)].sort((x, y) => x - y), pick = fn => uniq(ev.filter(fn).map(e => e.frame));
    HIT.trunk = pick(e => e.type === 'cut' && e.roulette === 'trunk');
    HIT.branch = pick(e => e.type === 'cut' && e.roulette === 'branch');
    HIT.perc = pick(e => e.type === 'shuffle_tick' || e.type === 'pin_tumbler' || (e.type === 'cut' && e.roulette === 'flower'));
    HIT.arp = pick(e => e.type === 'arp');
    if (!HIT.trunk.length || !HIT.branch.length || !HIT.perc.length) throw new Error('empty');
  }
  // the hits inside the span [a, b] of an organ's arrival: the percussive ones, with the plucked arps added when fewer than six
  function passHits(a, b) {
    const p = HIT.perc.filter(h => h >= a && h <= b);
    const h = p.length >= 6 ? p : uniq2(p.concat(HIT.arp.filter(x => x >= a && x <= b)));
    return h.length ? h : [a];
  }
  const uniq2 = a => [...new Set(a)].sort((x, y) => x - y);
  // The order the tree builds in: by depth (generation along the parents), then boughs in the order their parents stand, then by the distance
  // along the parent where the chain leaves it. Pieces take the rank of the chain that bears them, then their place along it.
  function ownSchedule(pack, tm) {
    const ch = pack.chains, n = ch.length, at = {};
    ch.forEach((c, i) => { at[c.id] = i; });
    const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const att = ch.map(c => {                                 // where the chain leaves its parent, as a share of the parent's length
      if (!c.parent || at[c.parent] === undefined) return 0;
      const p = ch[at[c.parent]].pts3, q = c.pts3[0];
      let tot = 0, best = Infinity, at0 = 0;
      for (let j = 1; j < p.length; j++) {
        const a = p[j - 1], b = p[j], s = d3(a, b), ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const u = s > 0 ? Math.min(1, Math.max(0, ((q[0] - a[0]) * ab[0] + (q[1] - a[1]) * ab[1] + (q[2] - a[2]) * ab[2]) / (s * s))) : 0;
        const d = d3([a[0] + u * ab[0], a[1] + u * ab[1], a[2] + u * ab[2]], q);
        if (d < best) { best = d; at0 = tot + u * s; }
        tot += s;
      }
      return tot > 0 ? at0 / tot : 0;
    });
    const rank = new Array(n).fill(0), pr = i => (ch[i].parent && at[ch[i].parent] !== undefined ? rank[at[ch[i].parent]] : 0);
    let r = 0;
    for (let d = 0, md = Math.max(...tm.map(t => t.depth)); d <= md; d++) {
      const lv = []; tm.forEach((t, i) => { if (t.depth === d) lv.push(i); });
      lv.sort((a, b) => pr(a) - pr(b) || att[a] - att[b] || a - b).forEach(i => { rank[i] = r++; });
    }
    // the limbs arrive in equal batches on the branch hits, whole, in that order
    const limbs = tm.map((t, i) => i).filter(i => tm[i].role !== 'trunk').sort((a, b) => rank[a] - rank[b]), ownF = new Array(n).fill(0);
    limbs.forEach((ci, pos) => { ownF[ci] = HIT.branch[Math.floor(pos * HIT.branch.length / limbs.length)]; });
    // the trunk: where each trunk chain begins along the trunk (a stem begins where it leaves its parent), and the trunk's length
    const acc = new Array(n).fill(-1);
    let L = 0;
    tm.forEach((t, i) => {
      if (t.role !== 'trunk') return;
      const p = t.parent && at[t.parent] !== undefined && tm[at[t.parent]].role === 'trunk' ? at[t.parent] : -1;
      acc[i] = p >= 0 ? acc[p] + att[i] * tm[p].len : 0;
      L = Math.max(L, acc[i] + t.len);
    });
    const byId = {}; ch.forEach((c, i) => { byId[c.id] = rank[i]; });
    return { th: HIT.trunk.slice(), bh: HIT.branch.slice(), ownF, acc, L, rank, byId };
  }
  // the share of the trunk's length that carries bark at frame f: after hit k of N, k/N of it from the ground
  const trunkCover = (S, f) => { let k = 0; while (k < S.th.length && S.th[k] <= f) k++; return k / S.th.length * S.L; };
  // ?audition=age (prototype, any 3D tree): the trunk beat (80-160) and the branch beat (320-480) audition ages of the tree's own wood instead of other
  // looks. Cut i of n is the share s = (i + 1) / n of the way to the final tree: the trunk's radius follows 0.18 + 0.82 s^1.3 and its height
  // 0.3 + 0.7 s^0.8 of the final (thin and short first, the steps clearly visible, the last cut the tree's own); in the branch beat the limbs have
  // the same radius curve and the generations of the crown that exist grow with s, the last cut being the whole crown. The bark is the tree's own
  // and is looked up by the surface point's place in the rest picture, so a thinner stem shows a narrower strip of the same plate at the same scale.
  const AGE = /[?&]audition=age\b/.test(location.search);
  // ?wood=mesh (prototype): while the whole tree stands, the thick chains are drawn from the light wood mesh of the tree and only the thin ones as ribbons
  const MESH_ASK = /[?&]wood=mesh\b/.test(location.search);
  let meshOn = MESH_ASK;
  async function fetchMesh(id, nChains) {
    try {
      const rj = await fetch(`packs/${id}/_work/wood_mesh/wood_mesh.json` + E.VER, { cache: 'no-store' }), rb = await fetch(`packs/${id}/_work/wood_mesh/wood_mesh.bin` + E.VER, { cache: 'no-store' });
      if (!rj.ok || !rb.ok) return null;
      const json = await rj.json(), buf = await rb.arrayBuffer();
      const ok = json.version === 1 && json.tree === id && Array.isArray(json.layout) && Array.isArray(json.surface_chains) && json.surface_chains.every(ci => ci >= 0 && ci < nChains) &&
        ['positions', 'normals', 'chain', 'arc', 'indices'].every(n => json.layout.some(l => l.name === n && l.offset + l.bytes <= buf.byteLength));
      return ok ? { json, buf } : null;
    } catch (e) { return null; }
  }
  const ageAt = f => {
    if (!AGE) return null;
    const trunk = f >= 80 && f < 160, br = f >= 320 && f < 480;
    if (!trunk && !br) return null;
    const durs = trunk ? E.TR_D : E.BR_D, i = E.seg(f - (trunk ? 80 : 320), durs, durs).i, s = (i + 1) / durs.length;
    return { trunk, i, s, rs: 0.18 + 0.82 * Math.pow(s, 1.3), h: 0.3 + 0.7 * Math.pow(s, 0.8) };
  };
  const ageWood = (ag, out) => {
    const tm = st.timing, gmax = 2 + Math.floor(ag.s * (Math.max(...tm.map(t => t.gen)) - 2));
    let rest = ag.trunk ? ag.h * tm.reduce((a, t) => a + (t.role === 'trunk' ? t.len : 0), 0) : Infinity;
    tm.forEach((t, i) => {
      if (t.role === 'trunk') {
        const fr = E.clamp(rest / (t.len || 1)); rest -= t.len;
        if (fr > 0) out.push({ ci: i, frac: fr, rs: ag.trunk ? ag.rs : 1 });
      } else if (!ag.trunk && t.gen <= gmax) out.push({ ci: i, frac: 1, rs: ag.rs });
    });
  };
  function barkAt(f, role) {       // role 0 trunk, 1 branch
    const L = barkList(role), durs = role === 0 ? E.TR_D : E.BR_D, f0 = role === 0 ? 80 : 320;
    if (!AGE && new Set(L).size > 1 && E.lay[role].shown === null && f >= f0 && f < f0 + (role === 0 ? 80 : 160)) {
      const beat = E.seg(f - f0, durs, durs).i;
      // the film's own year: every cut is a different look, going round the list, the last cut landing on the tree's own look
      if (st.year.legacy) { const own = E.effSp(role, null); return E.hitCycle(L, L.includes(own) ? own : L[L.length - 1], beat, durs.length); }
      return L[Math.min(L.length - 1, Math.floor(beat * L.length / durs.length))];
    }
    const id = E.effSp(role, null);
    return P.looks[id] ? id : ownBark();
  }
  const winterId = () => P.slots.W[P.slots.W.length - 1];
  const wholeWinter = () => st.year.winter.state === 'whole';
  // until the branches' beat only the trunk shows its ring
  const ringsFor = f => (st.force ? st.force.slice(0, 2) : f < 2200 || wholeWinter() ? [barkAt(f, 0), barkAt(f < 320 ? 320 : f, f < 320 ? 0 : 1)] : [winterId(), winterId()]);
  const lookFor = f => ringsFor(f)[1];
  const tierFor = id => (st.forceTier || (id === ownBark() || id === winterId() ? R.tier : 'small'));
  // the rings of the audition passage the frame is in (the film's own year): the trunk's from the loop's tail to 164, the branches' to 484
  const passRings = f => (!st.year.legacy ? [] : f < 164 || (f >= 2420 && !st.ex) ? barkList(0) : f < 484 ? [ringsFor(f)[0], ...barkList(1)] : []);
  // the rings kept for frame f: the pair it shows, the pair the next beat shows (a trunk or branch audition changes look every 20 frames; elsewhere 150 frames ahead), its passage
  const nextRings = f => ringsFor(st.ex && f + 150 >= E.FRAMES ? f : (f + (f >= 60 && f < 480 ? 24 : 150)) % E.FRAMES);
  const keepRings = f => [...ringsFor(f), ...nextRings(f), ...passRings(f)].filter((id, i, a) => id && a.indexOf(id) === i);
  // The ring budget of a frame. The page's own is 94 MB at the small tier (a phone) and 262 MB at the full one. The trunk's four auditioned looks at the small tier are
  // 4 x 29.5 MB: more than a phone's budget, so the passage could never be resident there and the film waited for it for good. A frame's rings may therefore take up to four
  // small rings' worth (120 MB). What still does not fit (the winter ring and the four at the loop's tail, at either tier) is neither kept nor waited for: fitRings takes the
  // rings in their order of need (the pair on show first), so a ring that cannot come never holds the place of one the frame shows.
  const ringsBytes = ids => ids.reduce((a, id) => a + R.ringBytes(id, tierFor(id)), 0);
  const budgetFor = ids => Math.max(R.tier === 'small' ? 94e6 : 262e6, Math.min(ringsBytes(ids), 120e6));
  const fitRings = ids => { const cap = budgetFor(ids); let used = 0; return ids.filter(id => { const b = R.ringBytes(id, tierFor(id)); if (used + b > cap) return false; used += b; return true; }); };
  // The guide of a chain (its drawn line) comes before its photographic texture, never with it. A chain whose line is complete by the beat of
  // its look (trunk at 80, branches at 320) waits for it: the line and the marks fade out just before the beat and the whole chain's wood
  // arrives on the beat. A chain whose line is still being drawn at its beat gets its wood along the line, LAG frames behind its tip: the
  // line shows only ahead of the wood, from the wood's front to the tip, and the tail is gone before the front reaches it.
  // The trunk stands alone until the branches' beat and ends in a hard straight cut, square to its own axis: no cap, no dome, no fade.
  // A trunk chain that carries further trunk chains (stems) is not cut: its stems cover its top.
  const beatOf = ci => (st.timing[ci].role === 'trunk' ? 80 : st.own ? st.own.ownF[ci] : 320);
  const runs = ci => st.timing[ci].endF > beatOf(ci);
  // a library tree: a trunk chain carries its bark over the share of the trunk the hits so far have given it, from the ground; a limb arrives whole on its hit
  const ownTrunk = ci => !!st.own && st.timing[ci].role === 'trunk';
  const woodFrac = (ci, f) => (ownTrunk(ci) ? E.clamp((trunkCover(st.own, f) - st.own.acc[ci]) / (st.timing[ci].len || 1)) : f < 80 || f < beatOf(ci) ? 0 : runs(ci) ? reveal(ci, f - LAG) : 1);
  function guideSeg(ci, f) {      // the line of chain ci at frame f: the shares of its length it covers and its opacity, or null
    const l = reveal(ci, f);
    if (l <= 0) return null;
    if (ownTrunk(ci)) { const w = woodFrac(ci, f); return w < l ? { from: w, to: l, alpha: 1 } : null; }   // the line stays where the bark has not come yet
    if (!runs(ci)) { const a = f < beatOf(ci) ? E.beatAlpha(f, beatOf(ci)) : 0; return a > 0.004 ? { from: 0, to: l, alpha: a } : null; }
    const w = woodFrac(ci, f);
    return w < l ? { from: w, to: l, alpha: 1 } : null;
  }
  // opacity of the marks of the guide: the trunk's (height tick, axis, seed dot) and the crown's (angle arcs and labels, height mark)
  function markAlphas(f) {
    const tr = E.beatAlpha(f, 80), cr = E.beatAlpha(f, 320);
    // the arcs measure the primary limbs and go with the earliest of their beats (a stem that is a trunk chain takes its texture at 80)
    const lim = !st.topLimbs.length ? cr : Math.min(...st.topLimbs.map(ci => E.beatAlpha(f, beatOf(ci))));
    return {
      h1: f >= 40 && f < 480 ? 0.9 * tr : 0, arcs: f >= 160 && f < 480 ? 0.92 * lim : 0,
      height: st.hm && f >= 60 && f < 480 ? 0.8 * E.sm(E.clamp((f - 60) / 30)) * cr : 0, axis: tr,
    };
  }
  function frameModel(f) {
    const N = P.chains.length, W = E.W;
    const m = { wood: [], woodAlpha: 1, lines: [], stage: 'wood' };
    const ag = ageAt(f);
    if (ag) ageWood(ag, m.wood);
    else if (f < 2200 || wholeWinter()) {
      for (let i = 0; i < N; i++) {
        const fr = f < 480 ? woodFrac(i, f) : 1;
        if (fr > 0) m.wood.push({ ci: i, frac: fr });
      }
    } else {
      st.winterIdx.forEach(i => m.wood.push({ ci: i, frac: 1 }));
    }
    if (f >= 2200) {
      m.stage = 'winter';
      m.woodAlpha = E.textureOutAlpha(f);
    }
    if (f < 480) {
      for (let i = 0; i < N; i++) { if (ag && ag.trunk && st.timing[i].role !== 'trunk') continue; const s = guideSeg(i, f); if (s) m.lines.push({ ci: i, frac: s.to, from: s.from, alpha: s.alpha }); }
    }
    // the whole tree stands: every chain at full length and full radius (not the age audition, not a winter subset). Only then the wood mesh may stand for the thick chains.
    m.whole = !ag && m.wood.length === N && m.wood.every(w => w.frac >= 1 - 1e-9 && !w.rs);
    return m;
  }
  // every guide drawing of the tree against its texture at frame f, from the functions the drawing uses: { part, guide, tex } with the opacity of
  // each (a line counts as on its texture only where it lies within the wood's length). guideOrder (app.js) takes the largest min(guide, tex).
  function guideParts(f) {
    const m = frameModel(f), len = new Map(m.wood.map(w => [w.ci, w.frac])), A = markAlphas(f), out = [];
    m.lines.forEach(l => out.push({ part: 'line ' + P.chains[l.ci].id, guide: Math.min(l.frac, len.get(l.ci) || 0) - l.from > 1e-4 ? l.alpha : 0, tex: m.woodAlpha }));
    const wood = cis => (cis.some(ci => len.get(ci) > 0) ? m.woodAlpha : 0), all = st.timing.map((t, i) => i);
    const trunk = all.filter(i => st.timing[i].role === 'trunk'), crown = all.filter(i => st.timing[i].role !== 'trunk');
    out.push({ part: 'height tick', guide: A.h1, tex: wood(trunk) }, { part: 'angle marks', guide: A.arcs, tex: wood(st.topLimbs) },
      { part: 'height mark', guide: A.height, tex: wood(crown) }, { part: 'axis and seed dot', guide: A.axis, tex: wood(trunk) });
    return out;
  }

  /* ───────────────────────── sprites (leaves, petals) ───────────────────────── */
  // Called by app.js's pushSprite in this mode: x, y, z are world coordinates; airMix 0 means perched on the wood (moves with the wind).
  // row is the code from rowCode: set index in the kind's list * 8 + life-cycle row.
  // scene: the sprite has let go of the tree, so x, y, z are in the scene (camera-aligned) frame and are not turned with the tree.
  // land: it lies on the ground (the carpet). stx, sty: stretch vector along its motion (screen, y up).
  // does a loose fruit of this set have a true size on this tree: the tree's scale (its height in m), the fruit's real length and its extent in the cell
  // A loose piece (flower, petal, leaf, fruit; in the air, on the ground, in the gust) has its true size: the set's loose_cm on the tree's scale, as
  // large as the same piece hanging. A set without a real size or a tree without a height (the demo) keeps the sizes its callers give.
  const looseTrue = set => !!(st.pieceK > 0 && set && set.loose_cm > 0 && set.loose_ext);
  const looseRow = (kind, row) => looseTrue(FL.sets[E.SP[kind === 0 ? 'L' : kind === 1 ? 'F' : 'R'][row >> 3]]);
  const looseExt = (set, r, c) => { const le = set.loose_ext; return le ? (Array.isArray(le[0]) ? (le[r - 1] || [])[c] : le[c]) || 0 : 0; };
  function sprite(kind, row, cell, x, y, z, airMix, size, rot, sx, sy, alpha, shade, ox, oy, scene, land, stx, sty) {
    if (st.cap) { if (land) st.cap.push([kind, row, cell, x, y, z, airMix, size, rot, sx, sy, alpha, shade, ox, oy]); return; }
    if (st.kinds && !st.kinds[kind]) return;      // measurement aid (setKinds): a hidden kind is not drawn
    if (land && st.gustOn) return;                // from the gust's first frame the carpet is drawn by the gust
    const list = E.SP[kind === 0 ? 'L' : kind === 1 ? 'F' : 'R'], id = list[row >> 3];
    let set = FL.sets[id];
    if (!set) return;
    FL.used.add(id);
    let g = FL.gpu.findIndex(q => q && q.id === id && q.state === 'ready');
    if (g < 0) {                                  // not resident yet: any ready set of the same kind stands in
      g = FL.gpu.findIndex(q => q && q.state === 'ready' && FL.sets[q.id].slot === set.slot);
      if (g < 0) return;
      set = FL.sets[FL.gpu[g].id];
    }
    FL.gpu[g].last = performance.now(); st.nSpr[kind]++;
    let r = row & 7, c = cell;
    if (set.layout !== 'species6') r = set.row;
    else if (kind === 1 && r === 5 && c === 1) { r = 4; c = 0; }            // flat-film half-open bud
    // a pack with a design height draws every piece at its real size: (piece_cm / 100) / height_m of the tree's drawn height. The nominal
    // node size of its kind stands for the real extent of the piece (so nodes keep their relative sizes); a loose cell (loose_cols of a
    // flower set, loose_row of the others) keeps the node's own loose size (fallSz), as on a tree without a design height; a set without
    // sizes keeps the nominal size.
    if (st.pieceK) {
      const loose = set.loose_cols ? set.loose_cols.includes(c) : set.loose_row === r - 1;
      const pc = loose ? 0 : Array.isArray(set.piece_cm) ? set.piece_cm[r - 1] : set.piece_cm;
      if (pc > 0) size = pc * st.pieceK * size / NOMINAL[kind];
      // a loose fruit keeps the size one fruit has in its hanging piece: its real length (loose_cm) on the tree's scale, drawn as the hanging
      // rows are drawn (hang_fill), the cell being as many cm wide as the fruit's opaque length in it (loose_ext) is of the cell; the node's own
      // share of the nominal size carries over from the sprig (the caller passes the node's size)
      else if (loose && looseTrue(set) && looseExt(set, r, c) > 0) size = set.loose_cm * set.hang_fill * st.pieceK * (set.cell / looseExt(set, r, c)) * size / NOMINAL[kind];
    }
    // a pendulous piece hangs from its anchor whatever way the art is drawn: it turns on the screen so that the line from the anchor to the
    // centre of the cell points down (gravity is the screen's, so it stays down as the tree turns); a mirrored piece turns the other way
    if (set.hang === 'pendulous' && !scene && !land && set.anchors && set.anchors.cols && set.anchors.cols[c]) {
      const a = set.anchors.cols[c];
      let phi = Math.atan2(0.5 - a[1], 0.5 - a[0]);
      if (sx < 0) phi = Math.PI - phi;
      rot += Math.PI / 2 - phi;
    }
    const A = set.anchors;
    if (A) {
      const arr = kind !== 1 && r === 6 && A.fall ? A.fall : A.cols, a = arr && arr[c];
      if (a) {
        const ax = a[0] - 0.5, ay = a[1] - 0.5, loose = kind !== 1 ? r === 6 : c >= 3, k = loose ? 0 : airMix;
        ox = ax + (0 - ax) * k; oy = ay + (0 - ay) * k;
      }
    }
    st.spr.push([g * 36 + (r - 1) * 6 + c, 0, 0, x, y, z, airMix, size, rot, sx, sy, alpha, shade, ox, oy, scene ? 1 : 0, land ? 1 : 0, stx || 0, sty || 0]);
  }
  function packSprites(yaw, pitch, wind) {
    const L = st.spr, W = E.W;
    if (st.sprBuf.length < L.length * 19) st.sprBuf = new Float32Array(L.length * 19 * 2);
    const cp = [0, 0, 0], dv = [0, 0, 0], order = [];
    for (let i = 0; i < L.length; i++) {
      const s = L[i];
      if (s[15]) { cp[0] = s[3]; cp[1] = s[4]; cp[2] = s[5]; }
      else {
        R.toCam([s[3], s[4], Math.min(s[5], 0.66)], yaw, pitch, cp);
        const k = 1 - s[6];
        if (k > 0.001) { const d = wind(s[4]); R.toCam(d, yaw, pitch, dv, true); cp[0] += dv[0] * k; cp[1] += dv[1] * k; cp[2] += dv[2] * k; }
      }
      order.push([cp[2], cp[0], cp[1], i]);
    }
    order.sort((a, b) => a[0] - b[0] || a[3] - b[3]);
    // A light being shown (setSun's fourth argument): the crown is also lit as one form, so its side towards the sun is bright and
    // its far side dark. The form is the box of the pieces on the tree in this frame (not the gust's pieces, not what lies on the ground).
    const SL = st.sunL; let lit = false, cx = 0, cy = 0, cz = 0, rx = 1, ry = 1, rz = 1;
    if (SL) {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9, n = 0;
      for (const q of order) {
        const s = L[q[3]]; if (s[15] || s[16]) continue;
        n++; if (q[1] < x0) x0 = q[1]; if (q[1] > x1) x1 = q[1]; if (q[2] < y0) y0 = q[2]; if (q[2] > y1) y1 = q[2]; if (q[0] < z0) z0 = q[0]; if (q[0] > z1) z1 = q[0];
      }
      if (n > 8) { lit = true; cx = (x0 + x1) / 2; cy = (y0 + y1) / 2; cz = (z0 + z1) / 2; rx = Math.max(1e-3, (x1 - x0) / 2); ry = Math.max(1e-3, (y1 - y0) / 2); rz = Math.max(1e-3, (z1 - z0) / 2); }
    }
    let o = 0, hero = -1;
    const keys = st.rvKeys, picks = keys && keys.length ? {} : null;   // the reveal loupe's pieces: where each stands in the sorted list
    const B = st.sprBuf;
    for (const q of order) {
      const s = L[q[3]], t = s[12]; let g = GAINS[t] || GAINS[1], gk = 1;
      if (SL) {
        if (t !== (t | 0)) { const lo = Math.max(0, Math.min(2, Math.floor(t))), hi = Math.min(2, lo + 1), m = Math.max(0, Math.min(1, t - lo)), a = GAINS[lo], b = GAINS[hi]; g = [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m, a[2] + (b[2] - a[2]) * m]; }
        if (lit && !s[15] && !s[16]) {
          const nx = (q[1] - cx) / rx, ny = (q[2] - cy) / ry, nz = (q[0] - cz) / rz, m = Math.hypot(nx, ny, nz) || 1;
          const h = 0.5 + 0.5 * (nx * SL[0] + ny * SL[1] + nz * SL[2]) / m;                 // 1 facing the sun, 0 facing away
          gk = 0.75 + (0.28 + h * h - 0.75) * (0.35 + 0.65 * Math.min(1, m));               // the heart of the crown changes least
          gk = 1 + (gk - 1) * st.sunW;
        }
      }
      B[o] = q[1]; B[o + 1] = q[2]; B[o + 2] = (s[15] >= 2 ? q[0] : Math.min(q[0], 0.68)) + 0.02 * (1 - s[6]);   // 2, 3 (the hero leaf): a piece of the gust's pinhole camera keeps its true depth
      if (s[15] === 3) hero = o / 19;
      if (picks) for (let k = 0; k < keys.length; k++) if (s[3] === keys[k].x0 && s[4] === keys[k].y0 && s[5] === keys[k].z0) picks[k] = o / 19;
      B[o + 3] = s[7] / W; B[o + 4] = s[8]; B[o + 5] = s[9]; B[o + 6] = s[10];
      B[o + 7] = s[13]; B[o + 8] = s[14]; B[o + 9] = s[17] || 0; B[o + 10] = s[18] || 0;
      B[o + 11] = s[0]; B[o + 12] = 0; B[o + 13] = 0; B[o + 14] = 0;
      B[o + 15] = g[0] * gk; B[o + 16] = g[1] * gk; B[o + 17] = g[2] * gk; B[o + 18] = s[11];
      o += 19;
    }
    return { data: B, n: order.length, hero, picks };
  }

  // A fallen organ keeps the place it let go of: the tree-frame position of its node, turned by the film's own yaw at its release
  // frame (never the drag offset), is its scene-frame start. Cached on the node; the object reads everything else from the node.
  function releaseNode(n) {
    if (n.scn) return n.scn;
    const o = [0, 0, 0];
    R.toCam([n.x0, n.y0, n.z0], yawPath(n.rel), 0, o);
    n.scn = Object.assign(Object.create(n), { x0: o[0], z0: o[2] });
    return n.scn;
  }

  /* ───────────────────────── the birds ───────────────────────── */
  // Both birds go into the sprite list as scene-frame sprites whose positions this function computes from the plan: a perched bird is
  // placed at its limb's point by the same camera turn and wind displacement the wood gets, so it moves with its branch; the depth sort
  // is the leaves' own (a bird sits a little toward the camera of its limb). Positions of take-off and landing legs that must not depend
  // on the drag are taken at the film's own yaw (the `fixed` points, cached in the plan).
  const bcp = [0, 0, 0], bdv = [0, 0, 0];
  function pushBirds(f, wind) {
    BD.items = []; BD.flower = null; BD.rs = {};
    const plan = st.birdPlan;
    if (!BD.on || !plan) return;
    if (plan.flower) { R.toCam(plan.flower, st.yaw, st.pitch, bcp); BD.flower = { x: +(bcp[0] * E.W).toFixed(1), y: +((1 - bcp[1]) * E.W).toFixed(1) }; }
    const cands = plan.cands, ty = st.yaw * RAD, tcos = Math.cos(ty), tsin = Math.sin(ty);
    const fy = yawPath(f) * RAD, fcos = Math.cos(fy), fsin = Math.sin(fy);
    const env = {
      foot(ci, o) {
        const c = cands[ci];
        R.toCam([c.x, c.y, c.z], st.yaw, st.pitch, bcp); R.toCam(wind(c.y), st.yaw, st.pitch, bdv, true);
        o.x = bcp[0] + bdv[0]; o.y = bcp[1] + bdv[1]; o.z = bcp[2] + bdv[2];
        return o;
      },
      tangent(ci, o) {                    // the limb's direction on screen (x right, y up) at the drag's yaw
        const c = cands[ci];
        o.x = c.tx * tcos + c.tz * tsin; o.y = c.ty; o.z = c.tz * tcos - c.tx * tsin;
        return o;
      },
      tangentFilm(ci, o) {                // the same at the film's own yaw
        const c = cands[ci];
        o.x = c.tx * fcos + c.tz * fsin; o.y = c.ty; o.z = c.tz * fcos - c.tx * fsin;
        return o;
      },
      fixed(ci, t, o) {
        const key = ci * 4096 + t;
        let q = plan.fixed.get(key);
        if (!q) {
          const c = cands[ci];
          R.toCam([c.x, c.y, c.z], yawPath(t), 0, bcp); R.toCam(windFn(t, t)(c.y), yawPath(t), 0, bdv, true);
          q = { x: bcp[0] + bdv[0], y: bcp[1] + bdv[1], z: bcp[2] + bdv[2] };
          plan.fixed.set(key, q);
        }
        o.x = q.x; o.y = q.y; o.z = q.z;
        return o;
      },
    };
    Birds3D.IDS.forEach((id, i) => {
      const r = BD.rs[id] = Birds3D.stateAt(plan, id, f, env, BD.D);
      if (!r) { BD.items.push({ id, state: 'off', x: null, y: null, facing: 0, cell: -1, perch: -1, open: false }); return; }
      BD.items.push({ id, state: r.state, x: +(r.x * E.W).toFixed(2), y: +((1 - r.y) * E.W).toFixed(2), z: +r.z.toFixed(4), facing: r.sx < 0 ? -1 : 1, cell: r.cell, perch: r.perch, open: r.open, limbZ: r.limbZ === null ? null : +r.limbZ.toFixed(4), limbDeg: r.limbDeg === undefined ? null : +r.limbDeg.toFixed(1), rotDeg: +(r.rot * 180 / Math.PI).toFixed(1), thick: r.thick === undefined ? null : +r.thick.toFixed(2) });
      if (!R.floraReady(Birds3D.SLOT0 + i)) return;
      st.spr.push([(Birds3D.SLOT0 + i) * 36 + r.cell, 0, 0, r.x, r.y, r.z, 1, r.size * E.W, r.rot, r.sx, 1, 1, 1, r.ox, r.oy, 1, 0, 0, 0]);
    });
  }
  function birdsState() {
    return { on: BD.on, mix: BD.on ? BD.mix : '', flower: BD.flower, error: BD.err, bytes: BD.D ? BD.D.bytes : 0, list: BD.items.map(b => Object.assign({}, b)),
      loupe: { on: BD.loupe, active: BD.lp.map(q => ({ id: q.id, part: q.part, label: q.label, alpha: +q.a.toFixed(3), x: +q.x0.toFixed(1), y: +q.y0.toFixed(1), side: +q.s.toFixed(1), birdX: +q.bx.toFixed(1), birdY: +q.by.toFixed(1), mag: +q.mag.toFixed(2), win: q.win.map(v => +v.toFixed(5)), z: +q.z.toFixed(4), drawn: q.drawn, skipped: !!q.skip })) },
      size: st.birdPlan ? { heightM: st.birdPlan.size.heightM, heightAssumed: st.birdPlan.size.assumed, heightUnits: +st.birdPlan.size.heightU.toFixed(4), scale: st.birdPlan.size.scale, lengthCm: st.birdPlan.size.lengthCm, lengthStage: { we: +(st.birdPlan.len.we * E.W).toFixed(2), tit: +(st.birdPlan.len.tit * E.W).toFixed(2) }, speedMs: st.birdPlan.size.speedMs } : null };
  }
  // The inset of a singing bird (see Birds3D.loupesAt): its marks on the 2D layer, over the picture the second renderer pass drew into the square.
  // Cyan corner brackets and one label line, as the page's other marks; the bird has a small bracket and a thin leader joins the two.
  function drawLoupe(q, sc) {
    const c2 = E.ctx, { C } = E, tk = (s, m) => Math.min(m, 0.16 * s);
    c2.save(); c2.scale(sc, sc); c2.lineWidth = E.LW; c2.lineCap = 'round'; c2.lineJoin = 'round'; c2.setLineDash([]);
    c2.strokeStyle = C.cyan; c2.globalAlpha = q.a;
    const corners = (x, y, s, l) => {
      c2.beginPath();
      c2.moveTo(x, y + l); c2.lineTo(x, y); c2.lineTo(x + l, y);
      c2.moveTo(x + s - l, y); c2.lineTo(x + s, y); c2.lineTo(x + s, y + l);
      c2.moveTo(x, y + s - l); c2.lineTo(x, y + s); c2.lineTo(x + l, y + s);
      c2.moveTo(x + s - l, y + s); c2.lineTo(x + s, y + s); c2.lineTo(x + s, y + s - l);
      c2.stroke();
    };
    corners(q.bx - q.bs / 2, q.by - q.bs / 2, q.bs, tk(q.bs, 6));
    if (q.lead) { c2.globalAlpha = 0.55 * q.a; c2.beginPath(); c2.moveTo(q.lead[0], q.lead[1]); c2.lineTo(q.lead[2], q.lead[3]); c2.stroke(); c2.globalAlpha = q.a; }
    if (!q.skip) {
      corners(q.x0, q.y0, q.s, tk(q.s, 20));
      c2.fillStyle = C.cyan; c2.font = `${q.font}px ui-monospace, SFMono-Regular, Menlo, monospace`; c2.textAlign = 'left'; c2.textBaseline = 'bottom';
      c2.fillText(q.label, q.x0, q.y0 - 0.4 * q.font);
    }
    c2.restore();
  }

  /* ───────────────────────── the reveal loupe ───────────────────────── */
  // The birds' inset is used twice more in the year: when a tree's leaves begin to arrive and when its flowers (catkins) do, on ONE piece of that
  // stage's first batch: the same square (corner brackets, a small bracket on the piece, a leader line, the long lens with the crown soft behind it).
  // The piece is chosen from the tree alone, the same on every load: of the first batch (the pieces that arrive on the stage's first hit) one that
  // faces the lens at every frame shown, stands near the front of the crown with no other piece in front of it and crown behind it. The inset comes
  // in with that hit and is gone before the stage's last batch arrives (two beats to a bar between), so the rest after each stage stays clean.
  // Wide stage: it takes a corner no bird's inset, caption, audition bracket or other reveal holds at the same time. Narrow stage: one inset at a
  // time, the bird's first, so a reveal shows only in the part of its window that no bird's inset takes. All of it is a pure function of the
  // tree and the frame: a jump to a frame equals stepping to it.
  const RV = { plans: new WeakMap(), ramp: Birds3D.LOUPE.ramp, share: 2 / 3, cap: 1.2, side0: 176, cell0: 341, ext0: 230, min: 32 };
  const rvCrown = () => !!(st.year && st.year.flower && st.year.flower.style === 'crown');
  const rvArr = (kind, n) => (kind === 'leaf' ? n.growF : rvCrown() ? n.popF : n.showF);          // the frame a piece arrives
  const rvSet = kind => FL.sets[E.SP[kind === 'leaf' ? 'L' : 'F'][0]] || null;                      // the tree's own set of the kind
  // the share of its full size a piece has f frames into its arrival (as app.js draws it)
  const rvPop = (kind, f, a) => {
    const u = E.clamp((f - a) / 14, 0, 1);
    return kind === 'leaf' ? E.sm(u) : (u < 0.45 ? E.lerp(0.70, 0.95, u / 0.45) : E.lerp(0.85, 1, (u - 0.45) / 0.55));
  };
  // a piece's drawn size, share of the stage (the real size of its set on a tree with a height, else the node's own)
  const rvSizeFrac = (kind, n) => {
    const set = rvSet(kind), pc = set ? (Array.isArray(set.piece_cm) ? set.piece_cm[0] : set.piece_cm) : 0;
    return (st.pieceK > 0 && pc > 0 ? pc * st.pieceK * n.sz / NOMINAL[kind === 'leaf' ? 0 : 1] : n.sz) / E.W;
  };
  // the largest stretch of [a, b] (at least RV.min frames) that none of the intervals in `blocks` covers, else null
  const rvFree = (a, b, blocks) => {
    let spans = [[a, b]];
    for (const [p, q] of blocks) spans = spans.flatMap(([s, e]) => (q <= s || p >= e ? [[s, e]] : [[s, Math.min(e, p)], [Math.max(s, q), e]].filter(v => v[1] > v[0])));
    spans.sort((u, v) => (v[1] - v[0]) - (u[1] - u[0]));
    return spans.length && spans[0][1] - spans[0][0] >= RV.min ? spans[0] : null;
  };
  function revealPlan(flora) {
    let plan = RV.plans.get(flora);
    if (plan) return plan;
    plan = [];
    RV.plans.set(flora, plan);
    const Y = st.year, lists = { leaf: flora.leafNodes || [], flower: flora.flowerNodes || [] }, cp = [0, 0, 0];
    if (!Y || (!lists.leaf.length && !lists.flower.length)) return plan;
    const birdWin = ((st.birdPlan && st.birdPlan.loupes) || []).map(e => ({ a0: e.a0, b1: e.b1, slots: e.slots }));
    const items = [], seenAt = {};
    const segs = [];                                       // the wood in the picture at the plan's frames' yaw: [x0, y0, z0, x1, y1, z1, half width] per segment of each limb, the limbs wide enough to hide a piece
    for (const c of P.chains) {
      const ps = c.pts3.map(p => { R.toCam([p[0], p[1], Math.min(p[2], 0.66)], yawPath(700), 0, cp); return [cp[0], cp[1], cp[2]]; });
      for (let i = 0; i + 1 < ps.length; i++) { const h = ((c.w && c.w[i] || 0) + (c.w && c.w[i + 1] || 0)) / 4; if (h >= 0.003) segs.push([ps[i][0], ps[i][1], ps[i][2], ps[i + 1][0], ps[i + 1][1], ps[i + 1][2], h]); }
    }
    for (const kind of ['leaf', 'flower']) {
      const nodes = lists[kind];
      if (!nodes.length || (kind === 'flower' && !Y.flower)) continue;
      const arrs = nodes.filter(n => !n.isLast).map(n => rvArr(kind, n)).filter(Number.isFinite);
      if (!arrs.length) continue;
      let first = Infinity, last = -Infinity;
      for (const v of arrs) { if (v < first) first = v; if (v > last) last = v; }
      const out = first + Math.max(80, Math.min(120, last - first - 6)), mid = (first + out) >> 1, late = out - 8, ym = yawPath(mid);
      const camOf = (n, yaw) => { R.toCam([n.x0, n.y0, Math.min(n.z0, 0.66)], yaw, 0, cp); return [cp[0], cp[1], cp[2]]; };
      // everything on the tree at the last frame shown: where it stands in the picture and how large it is
      const seen = [];
      for (const k of ['leaf', 'flower']) for (const n of lists[k]) {
        const a = rvArr(k, n);
        if (Number.isFinite(a) && a <= late && n.rel > late) { const c = camOf(n, ym); seen.push({ n, x: c[0], y: c[1], z: c[2], r: 0.38 * rvSizeFrac(k, n) }); }
      }
      seenAt[kind] = { seen, mid, ym };
      const batch = nodes.filter(n => !n.isLast && rvArr(kind, n) <= first + (st.own ? 0 : 8));
      const yaws = []; for (let f = first; f <= out; f += 8) yaws.push(yawPath(f) * RAD);
      const cands = [];
      for (const n of batch) {
        if (n.rel <= out + 30) continue;
        let facing = Infinity;
        for (const y of yaws) facing = Math.min(facing, Math.abs(n.nz * Math.cos(y) - n.nx * Math.sin(y)));
        if (facing < 0.7) continue;
        const c = camOf(n, ym), r = 0.38 * rvSizeFrac(kind, n);
        let hid = 0, behind = 0, hidw = 0, nearer = 0;
        for (const q of seen) {
          if (q.n === n) continue;
          const d = Math.hypot(q.x - c[0], q.y - c[1]);
          if (q.z > c[2]) { nearer++; if (d < r + 0.6 * q.r) hid++; } else if (d < 3 * r) behind++;
        }
        // wood in front of it: a limb (its segment in the picture, as wide as the limb) nearer than the piece and over the middle of it
        for (const sg of segs) {
          if (Math.max(sg[2], sg[5]) <= c[2]) continue;
          const vx = sg[3] - sg[0], vy = sg[4] - sg[1], L2 = vx * vx + vy * vy, u = L2 > 0 ? E.clamp(((c[0] - sg[0]) * vx + (c[1] - sg[1]) * vy) / L2, 0, 1) : 0;
          if (Math.hypot(c[0] - (sg[0] + u * vx), c[1] - (sg[1] + u * vy)) < 0.5 * r + sg[6]) { hidw++; break; }
        }
        cands.push({ n, x: c[0], y: c[1], z: c[2], facing, hid, behind, hidw, front: seen.length ? 1 - nearer / seen.length : 1 });
      }
      // the rule, relaxed one clause at a time only when no piece meets it: unobstructed with crown behind it, in the picture's middle; then without the crown behind; then the least obstructed
      const inside = c => c.y > 0.2 && c.x > 0.15 && c.x < 0.85;
      const tiers = [c => c.hid === 0 && c.hidw === 0 && c.behind >= 6 && inside(c), c => c.hid === 0 && c.hidw === 0 && inside(c), c => c.hid === 0 && c.hidw === 0, c => c.hid === 0, () => true];
      let pool = [], tier = 0;
      for (; tier < tiers.length; tier++) { pool = cands.filter(tiers[tier]); if (pool.length) break; }
      if (!pool.length) continue;
      if (tier === tiers.length - 1) { const m = Math.min(...pool.map(c => c.hid + c.hidw)); pool = pool.filter(c => c.hid + c.hidw === m); }
      pool.sort((p, q) => q.z - p.z || q.facing - p.facing || p.n.i - q.n.i);
      const best = pool[0];
      items.push({ kind, name: kind === 'leaf' ? 'LEAF' : (Y.flower.kind === 'catkin' ? 'CATKIN' : 'FLOWER'), node: best.n, arr: rvArr(kind, best.n), first, last, out, a0: first, b1: out,
        batch: batch.length, eligible: cands.length, tier, hid: best.hid, hidw: best.hidw, behind: best.behind, front: +best.front.toFixed(3), facing: +best.facing.toFixed(3), z: +best.z.toFixed(4), x: +best.x.toFixed(4), y: +best.y.toFixed(4) });
    }
    items.sort((p, q) => p.a0 - q.a0 || (p.kind === 'leaf' ? -1 : 1));
    // the places: the crown's cover where each reveal shows (pieces on the tree at its last frame, and the wood)
    for (const it of items) {
      const { seen, mid, ym } = seenAt[it.kind], G = 64, CS = 1024 / G, zm = E.pushIn(mid), yc = 1 - 560 / E.W;
      const scr = (x, y) => [((x - (0.5 - 0.5 / zm)) * zm) * 1024, (1 - (y - (yc - yc / zm)) * zm) * 1024], m = new Uint8Array(G * G);
      const mark = (x, y, r) => {
        const p = scr(x, y), R2 = r * zm * 1024;
        const gx0 = Math.max(0, Math.floor((p[0] - R2) / CS)), gx1 = Math.min(G - 1, Math.floor((p[0] + R2) / CS)), gy0 = Math.max(0, Math.floor((p[1] - R2) / CS)), gy1 = Math.min(G - 1, Math.floor((p[1] + R2) / CS));
        for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) { const dx = (gx + 0.5) * CS - p[0], dy = (gy + 0.5) * CS - p[1]; if (dx * dx + dy * dy <= R2 * R2) m[gx + G * gy] = 1; }
        const cx = Math.floor(p[0] / CS), cy = Math.floor(p[1] / CS);
        if (cx >= 0 && cx < G && cy >= 0 && cy < G) m[cx + G * cy] = 1;
      };
      for (const q of seen) mark(q.x, q.y, q.r);
      for (const c of P.chains) for (const p of c.pts3) { R.toCam([p[0], p[1], Math.min(p[2], 0.66)], ym, 0, cp); mark(cp[0], cp[1], 0.006); }
      const S = new Float64Array((G + 1) * (G + 1));
      for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) S[(gy + 1) * (G + 1) + gx + 1] = m[gx + G * gy] + S[gy * (G + 1) + gx + 1] + S[(gy + 1) * (G + 1) + gx] - S[gy * (G + 1) + gx];
      const cover = (x0, y0, x1, y1) => {
        const a = E.clamp(Math.floor(x0 / CS), 0, G), b = E.clamp(Math.ceil(x1 / CS), 0, G), c = E.clamp(Math.floor(y0 / CS), 0, G), d = E.clamp(Math.ceil(y1 / CS), 0, G);
        return (S[d * (G + 1) + b] - S[d * (G + 1) + a] - S[c * (G + 1) + b] + S[c * (G + 1) + a]) / Math.max(1, (b - a) * (d - c));
      };
      const takenA = plan.filter(p => p.win.a).map(p => p.win.a), takenB = plan.filter(p => p.win.b).map(p => p.win.b), len = it.b1 - it.a0;
      // the earliest start from the first hit on (up to 200 frames on) at which the whole length is free of the blocks
      const place = blocks => { for (let s = it.a0; s <= it.a0 + 200; s += 4) if (!blocks.some(([p, q]) => p < s + len && q > s)) return [s, s + len]; return null; };
      it.win = { a: place(takenA), b: place(birdWin.map(e => [e.a0, e.b1]).concat(takenB)) };
      it.slots = {}; it.rect = {};
      const pt = scr(it.x, it.y), ticks = [];
      for (const q of st.brackets || []) {
        if (q.f[1] <= it.a0 || q.f[0] >= it.b1 || !q.box) continue;
        const [x0, y0, x1, y1] = q.box, l = 20;
        ticks.push([x0, y0, x0 + l, y0 + l], [x1 - l, y0, x1, y0 + l], [x0, y1 - l, x0 + l, y1], [x1 - l, y1 - l, x1, y1]);
      }
      for (const cl of ['a', 'b']) {
        const w = it.win[cl];
        if (!w) continue;
        const rects = [];
        for (const e of birdWin) if (e.a0 < w[1] && e.b1 > w[0] && e.slots && e.slots[cl] && e.slots[cl].rect) rects.push(e.slots[cl].rect);
        for (const p of plan) if (p.win[cl] && p.win[cl][0] < w[1] && p.win[cl][1] > w[0] && p.slots[cl]) rects.push(p.slots[cl].rect);
        it.slots[cl] = Birds3D.placeInset(cl, { name: it.name + ' x16', k: it.kind === 'leaf' ? 0 : 1, cover, pts: [pt], ticks, rects });
      }
      plan.push(it);
    }
    return plan;
  }
  // The reveal insets showing at frame f, shaped as the birds' (Birds3D.loupesAt) with the renderer's focus: the piece's place in the sorted sprite
  // list. The view comes from the sprite itself (the wind has moved it), the size from the sprite less the pop it is drawn with.
  function revealsAt(f, flora, sprites, view) {
    const out = [], plan = revealPlan(flora);
    if (!plan.length || !sprites.picks) return out;
    const lay = Birds3D.layoutOf(view.w), cl = lay.cl, zm = view.zoom, per = st.birdPlan ? st.birdPlan.size.unitsPerM : 0;
    plan.forEach((it, k) => {
      const w = it.win[cl], slot = it.slots[cl], i = sprites.picks[k];
      if (!w || !slot || i === undefined || f < w[0] || f >= w[1]) return;
      const a = Math.min(E.sm((f - w[0]) / RV.ramp), E.sm((w[1] - f) / RV.ramp));
      const pop = rvPop(it.kind, f, it.arr);
      if (!(a > 0) || pop < 0.05) return;
      const D = sprites.data, o = i * 19, size = D[o + 3] / pop, rot = D[o + 4], sx = D[o + 5] / pop, sy = D[o + 6] / pop, c = Math.cos(rot), s = Math.sin(rot);
      const lx = -D[o + 7] * size * sx, ly = -D[o + 8] * size * sy;                                   // the cell's centre from the anchor (the sprite shader's own)
      const cxs = D[o] + (lx * c - ly * s), cys = D[o + 1] - (lx * s + ly * c);
      const m = D[o + 11] % 36, set = FL.gpu[Math.floor(D[o + 11] / 36)] ? FL.sets[FL.gpu[Math.floor(D[o + 11] / 36)].id] : null, cell = (set && set.cell) || RV.cell0;
      const ext = (set && set.ext_px && set.ext_px[Math.floor(m / 6)]) || RV.ext0, art = (ext / cell) * size * Math.max(Math.abs(sx), Math.abs(sy));   // the art's long side, stage units
      const wwFill = art / RV.share, wwCap = size * Math.abs(sx) * RV.side0 / (RV.cap * cell), ww = Math.max(wwFill, wwCap);                           // the piece fills two thirds, never past 1.2 of its atlas
      const mag = lay.frac / (ww * zm), bs = Math.max(10, 1.15 * art * zm * 1024), g = Birds3D.insetAt(slot, cxs, cys, bs, lay.frac * 1024, mag, zm, a);
      const q = mag < 10 ? Math.round(mag * 10) / 10 : Math.round(mag);
      out.push({ id: it.kind, part: it.name, reveal: true, k: 0, a, name: it.name, label: it.name + ' x' + (mag < 10 ? q.toFixed(1) : q), mag, z: D[o + 2], focus: i, perch: [],
        wFullM: per > 0 ? ww / per : 0, x0: g.cx - g.s / 2, y0: g.cy - g.s / 2, s: g.s, bx: g.bx, by: g.by, bs, win: g.win, lead: g.lead, font: lay.font,
        drawn: { sizeStage: +(size * E.W).toFixed(2), artStage: +(art * E.W).toFixed(2), cell, extPx: ext, atlasRatio760: +(size * Math.abs(sx) * RV.side0 / ww / cell).toFixed(3) } });
    });
    return out;
  }
  // test aid: the plan of the tree on show (perch chosen per bar, with the cover estimate, and the notes)
  function birdsPlan() {
    const plan = st.birdPlan;
    if (!plan) return null;
    const out = { candidates: plan.cands.length, planMs: +plan.ms.toFixed(1), separation: { lengths: +plan.sep.lengths.toFixed(2), frame: plan.sep.frame }, flowerGap: plan.flowerGap === Infinity ? null : +plan.flowerGap.toFixed(2), size: { heightM: plan.size.heightM, assumed: plan.size.assumed, lengthStage: { we: +(plan.len.we * E.W).toFixed(2), tit: +(plan.len.tit * E.W).toFixed(2) } }, loupes: plan.loupes.map(e => ({ id: e.id, a0: e.a0, b1: e.b1, a: { x: Math.round(e.slots.a.x0), y: Math.round(e.slots.a.y0), crown: +e.slots.a.crown.toFixed(3) }, b: { x: Math.round(e.slots.b.x0), y: Math.round(e.slots.b.y0), crown: +e.slots.b.crown.toFixed(3) } })), birds: {} };
    Birds3D.IDS.forEach(id => {
      const b = plan.birds[id];
      out.birds[id] = { route: b.route, holds: b.holds.map(h => ({ perch: h.c, t0: h.t0, t1: h.t1, facing: h.F, level: h.lv })), spans: b.spans.map((s, k) => { const h = b.holds.find(q => q.t0 <= s.first && s.first < q.t1) || b.holds[0]; return { first: s.first, last: s.last, perch: h.c, facing: h.F, cover: +b.info[k].cover.toFixed(3), wood: +(b.info[k].wood || 0).toFixed(3), fit: b.info[k].fit !== false, why: b.info[k].why || null, level: b.info[k].lv, hop: b.info[k].hop }; }),
        hops: b.holds.length - 1,
        notes: b.notes.map(n => ({ frame: n.frame, dur: n.dur_frames, span: b.spans.findIndex(s => n.frame >= s.first && n.frame < s.last) })) };
    });
    return out;
  }

  /* ───────────────────────── the gust (frames 2176 to 2330) ───────────────────────── */
  // The carpet that lay on the ground after the fall (it ends at 2165) is lifted by a wind front while the tree still stands in bark,
  // swirled round the trunk, carried past the viewer and out of the frame by about 2330; the ground is bare well before 2400 (gust3d.js,
  // closed form: the same frame gives the same picture whatever was drawn before). Its items are the settled sprites of the carpet,
  // captured once per tree and flora choice from the film's own fall logic one frame before the first item moves.
  const GUST = { start: 2176, frontDur: 88, end: 2330, from: 2168, stretch: 40, stretchMax: 0.5 };
  // The ending's camera: the gust's pieces are seen through a pinhole camera (gust3d.js makeCamera), the main view has a depth of field and the hero leaf is carried
  // to the lens and out (buildHero). The camera's scale is the tree's own: stage units per metre from its height
  // (the pack's stated height, else 5 m taken, as for the birds).
  // the frame at which the tree's last piece lets go: when the focus is back on the tree (it lands at 2400)
  const lastRel = () => Gust3D.HERO_T.rel;
  function camScale() {
    if (st.hm && st.hm.m > 0) return (st.hm.y1 - st.hm.y0) / st.hm.m;
    let y1 = 0; P.chains.forEach(c => c.pts3.forEach(p => { y1 = Math.max(y1, p[1]); }));
    return (y1 - (1 - E.GY / E.W)) / 5;
  }
  /* ───────────────────────── the main lens ─────────────────────────
     The main view of the tree is photographed on a plate: a thin lens of focal length f on a format W wide, the stage filling the format, at f/N, focused on the foreground
     (the near face of the crown at the tree's turn: its flowers and leaves are sharp) and pulled to the piece a tracking inset follows while the inset shows, but never across
     the two major hits (focusOf); the trunk is never blurred by the plate (the lock in
     camDof). Framing is the stage's, as ever: the tree keeps its size and place (the main view has always been orthographic,
     so the lens adds no perspective; the blur is what it contributes). The circle of every drawn thing is the thin-lens circle of its depth (gust3d.js makeCamera):
     c / W = f^2 / (N (s - f)) |d - s| / d / W, which at whole-tree framing is  |d - s| W / (N Wstage^2)  per metre of depth: independent of f, set by the format W and the aperture.
     ?lens=0|1|2|3: 0 the film as it was (the old ending camera: 50 mm on 36 mm, f/4 and per tree, focus on the tree's plane, depth of field in 2176 to 2346 only); 1 to 3 the plates
     (the format derived per tree, see lensCam) at f/4.0. LENS_BACK is the one place that scales the softness. */
  let LENS = (() => { const v = new URLSearchParams(location.search).get('lens'); return v === null ? 0 : Math.max(0, Math.min(3, +v | 0)); })();
  const LENS_K = [0, 0.0206, 0.0412, 0.0618], LENS_N = 4.0, LENS_CAP = 0.065, LENS_FRONT = 0.88, LENS_OFF = 2480;
  let lensN = LENS_N;                       // the aperture in force (the visitor's control steps it); the plate the control switches on: the address's, else plate 2
  const LENS_PLATE = LENS || 2, HAND_MS = 330;
  let lensC = null;
  // the front and back planes of the crown as a function of the tree's turn: the LENS_FRONT quantile of the wood's depth in the camera's frame (front) and the 1 - LENS_FRONT one
  // (back), a table every 6 degrees from the wood's points, read by linear interpolation: no search per frame, nothing that jitters. dz: their mean separation over a turn (stage units)
  function lensTable() {
    const pts = []; let n = 0; P.chains.forEach(c => { n += c.pts3.length; });
    const st0 = Math.max(1, Math.floor(n / 4000));
    let k = 0; P.chains.forEach(c => c.pts3.forEach(p => { if (k++ % st0 === 0) pts.push(p); }));
    const fr = new Float32Array(60), bk = new Float32Array(60), a = new Float32Array(pts.length);
    let dz = 0;
    for (let i = 0; i < 60; i++) {
      const c = Math.cos(i * 6 * Math.PI / 180), s = Math.sin(i * 6 * Math.PI / 180);
      for (let j = 0; j < pts.length; j++) a[j] = pts[j][2] * c - (pts[j][0] - Tree3D.AX) * s;
      a.sort(); fr[i] = a[Math.min(a.length - 1, Math.floor(LENS_FRONT * a.length))]; bk[i] = a[Math.floor((1 - LENS_FRONT) * a.length)];
      dz += (fr[i] - bk[i]) / 60;
    }
    return { fr, bk, dz };
  }
  // The plate is the one number that scales the softness: its width is LENS_K[LENS] of the stage's width in metres (the same plate relative to the framed scene on every tree: a
  // tree twice as big is taken on a plate twice as wide), on a lens of 1.389 W, which keeps the camera's 39.6 degree field of view of the ending, at f/4.0. With LENS_K as it
  // is a mid-sized tree (the maple, stage 8 m) has the back of its crown blurred by 0.28, 0.56 and 0.84 percent of the frame: plates 0.165, 0.33 and 0.49 m wide.
  function lensCam() {
    if (lensC && lensC.hm === st.hm && lensC.P === P) return lensC.cam;
    const upm = camScale(), t = LENS ? lensTable() : null;
    lensC = { hm: st.hm, P, t, cam: null };
    if (!LENS) { lensC.cam = Gust3D.makeCamera({ upm }); return lensC.cam; }
    const W = LENS_K[LENS] / upm;
    lensC.cam = Gust3D.makeCamera({ upm, sensor: W, focal: Gust3D.ZL * W, N: lensN, cap: LENS_CAP });
    return lensC.cam;
  }
  // the lens in plain numbers: format and focal length in mm, distance from the lens to the focus in m, crown depth in m, field of view in degrees
  function lensInfo() {
    const cam = lensCam(), t = lensC.t, tf = LENS ? treeFocus() : { s: cam.distM, z: 0 };
    return { lens: LENS, hand: !!(st.hand && st.hand.pt), N: cam.N, formatMm: cam.sensor * 1000, focalMm: cam.f * 1000, fovDeg: 2 * Math.atan(0.5 / cam.zL) * 180 / Math.PI, focusM: tf.s, focusZ: tf.z, frontZ: t ? frontZ(st.yaw) : 0, treeM: 1 / cam.upm, dzM: t ? t.dz / cam.upm : 0, backPct: t ? 100 * cam.sensor * (t.dz / cam.upm) / (cam.N * (1 / cam.upm) * (1 / cam.upm)) : 0, cap: cam.cap || 0 };
  }
  function frontZ(yaw) {
    const u = (((yaw % 360) + 360) % 360) / 6, i = Math.floor(u), t = u - i, T = lensC.t.fr;
    return T[i % 60] + (T[(i + 1) % 60] - T[i % 60]) * t;
  }
  // The focus of a plate (LENS 1 to 3) at frame f, as a stage depth. It rests on the foreground (frontZ). While a tracking inset shows (a singing bird on its branch, the leaf
  // or the flower of a reveal: BD.lp of this frame) it is pulled to the piece the inset follows, by the inset's own ramp; two insets at once share it. No pull crosses the two
  // major hits of the leaves and the flowers (the soundtrack's locks at 800 and 1120), where the foreground must be sharp: a pull is given up over frames 48 to 24 before a
  // hit, there is none until 60 frames after it and it is whole again 160 after. The focus is back on the foreground over the 40 frames before the gust's camera takes it.
  // A pure function of the frame, as the insets are.
  const FOCUS_HITS = [800, 1120];
  function natFocus(f) {
    lensCam();
    const front = frontZ(st.yaw);
    let sw = 0, sz = 0;
    for (const q of BD.lp) { const a = E.clamp(q.a), e = a * a * (3 - 2 * a); sw += e; sz += e * q.z; }
    if (sw <= 0) return front;
    const sm = x => { x = E.clamp(x); return x * x * (3 - 2 * x); };
    let w = Math.min(1, sw) * sm((Gust3D.HERO_T.dofOn - f) / 40);
    for (const t of FOCUS_HITS) { const d = f - t; w *= d < 0 ? sm(-d / 24 - 1) : 1 - sm(1 - (d - 60) / 100); }
    return front + (sz / sw - front) * w;
  }
  // the focus that rests on the tree: metres from the lens and the stage depth of the plane (LENS 0: the tree's own plane; a plate: focusOf of the frame on show)
  function treeFocus() {
    const cam = lensCam(), z = LENS ? (st.focusZ === undefined ? frontZ(st.yaw) : st.focusZ) : 0;
    return { s: (cam.zL - z) * cam.mPerU, z };
  }
  /* The visitor's lens. lensSet switches the plate on and off at run time (the address's ?lens= only says where it starts); lensSetN is the aperture. A place pointed at
     (lensFocusAt) takes the focus to the depth of the wood or the organ there, found from the tree's own geometry as it is projected at the turn on show: the focus then
     rests on that point of the tree (so it stays on it as the tree turns), reached over HAND_MS. While it is held the trunk is not locked sharp. lensFocusFilm gives the
     focus back to the film's own rule over the same time. */
  const hcp = [0, 0, 0];
  const handDepth = pt => R.toCam(pt, st.yaw, st.pitch, hcp)[2];
  function focusOf(f) {
    const nat = natFocus(f), h = st.hand;
    if (!h) return nat;
    const w0 = window.__EXPORT3D && window.__EXPORT3D.busy ? 1 : (performance.now() - h.t0) / HAND_MS, w = w0 >= 1 ? 1 : w0 <= 0 ? 0 : w0 * w0 * (3 - 2 * w0);
    if (w >= 1 && !h.pt) { st.hand = null; return nat; }
    const tgt = h.pt ? handDepth(h.pt) : nat;
    return h.z0 + (tgt - h.z0) * w;
  }
  function lensSet(on) {
    const v = on ? LENS_PLATE : 0;
    if (v === LENS) return LENS;
    LENS = v; lensC = null; st.hand = null; st.focusZ = undefined; gst.key = '';
    E.S.dirty = true; return LENS;
  }
  function lensSetN(n) {
    lensN = Math.max(0.7, Math.min(32, +n || LENS_N));
    if (lensC && lensC.cam && LENS) lensC.cam.N = lensN;
    E.S.dirty = true; return lensN;
  }
  // what is at (nx, ny), the place on the stage as shares of its width and height from the top left: { z (depth in the camera's frame, larger is nearer), pt (the place in the
  // tree's frame), kind, d (screen distance of the hit, stage units) } or null. Wood: the polyline of each chain as far as it has grown, with its width; organs: the sprites
  // of the tree (not those in the air or on the ground), by their size; the nearest to the viewer of what is hit.
  function lensPick(nx, ny) {
    const V = st.view;
    if (!LENS || !V || !P || !P.chains) return null;
    const sx = V.win[0] + nx * V.win[2], sy = V.win[1] + (1 - ny) * V.win[3], mn = 0.012 * V.win[2];
    let best = null;
    const a = [0, 0, 0], b = [0, 0, 0], dv = [0, 0, 0], pt = [0, 0, 0];
    const hit = (z, p, kind, d) => { if (!best || z > best.z) best = { z, pt: [p[0], p[1], p[2]], kind, d }; };
    const proj = (p, out, wk) => { R.toCam(p, V.yaw, V.pitch, out); if (wk > 0.001) { R.toCam(V.wind(p[1]), V.yaw, V.pitch, dv, true); out[0] += dv[0] * wk; out[1] += dv[1] * wk; } return out; };
    for (const s of st.spr) {
      if (s[15] || s[16] || s[11] < 0.1) continue;
      pt[0] = s[3]; pt[1] = s[4]; pt[2] = Math.min(s[5], 0.66);
      proj(pt, a, 1 - s[6]);
      const d = Math.hypot(a[0] - sx, a[1] - sy);
      if (d < Math.max(0.3 * s[7] / E.W, mn)) hit(a[2], pt, 'organ', d);
    }
    for (const it of V.wood) {
      const dn = R.dense[it.ci];
      if (!dn) continue;
      const target = it.frac * dn.total;
      if (target <= 0) continue;
      let pa = null, wa = 0;
      const seg = (p0, p1, w) => {
        const r = Math.max(0.5 * w * (it.rs || 1), mn);
        proj(p0, a, 1); proj(p1, b, 1);
        const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey;
        const t = l2 > 1e-14 ? Math.max(0, Math.min(1, ((sx - a[0]) * ex + (sy - a[1]) * ey) / l2)) : 0;
        const d = Math.hypot(a[0] + ex * t - sx, a[1] + ey * t - sy);
        if (d < r) { pt[0] = p0[0] + (p1[0] - p0[0]) * t; pt[1] = p0[1] + (p1[1] - p0[1]) * t; pt[2] = p0[2] + (p1[2] - p0[2]) * t; hit(handDepth(pt), pt, 'wood', d); }
      };
      for (let i = 0; i < dn.p.length; i++) {
        if (dn.cum[i] > target + 1e-12) {
          if (pa && i > 0) { const u = (target - dn.cum[i - 1]) / (dn.cum[i] - dn.cum[i - 1]), q = dn.p[i - 1], r = dn.p[i]; seg(pa, [q[0] + u * (r[0] - q[0]), q[1] + u * (r[1] - q[1]), q[2] + u * (r[2] - q[2])], wa); }
          pa = null; break;
        }
        if (pa) seg(pa, dn.p[i], (wa + dn.w[i]) / 2);
        pa = dn.p[i]; wa = dn.w[i];
      }
    }
    return best;
  }
  function lensFocusAt(nx, ny) {
    const h = lensPick(nx, ny);
    if (!h) return null;
    st.hand = { pt: h.pt, z0: st.focusZ === undefined ? frontZ(st.yaw) : st.focusZ, t0: performance.now() };
    E.S.dirty = true;
    return { z: handDepth(h.pt), kind: h.kind, d: h.d };
  }
  function lensFocusFilm() {
    if (!st.hand || !LENS) return false;
    st.hand = { pt: null, z0: st.focusZ === undefined ? frontZ(st.yaw) : st.focusZ, t0: performance.now() };
    E.S.dirty = true; return true;
  }
  const lensState = () => ({ on: LENS > 0, plate: LENS, N: lensN, hand: !!(st.hand && st.hand.pt) });
  const gst = { key: '', g: null, o: null, items: [], cfg: null, cam: null, hero: null, heroIdx: -1, ho: {} };
  function ensureGust() {
    const key = [st.packId, E.effSp(2, null), E.effSp(3, null), E.SP.L.join(), E.SP.F.join(), E.SP.R.join()].join('|');
    if (gst.key === key) return;
    // the carpet of the frame before the gust, whatever frame the page entered at (the picture depends on the frame alone)
    const flora = E.activeFlora(E.resolvePhotoState(GUST.from - 1, 0).bName || E.chimName(1));
    let cap = null;
    st.cap = [];
    try { E.collectFlora(GUST.from - 1, GUST.from - 1, 0, flora, { cx: 0, cy: 0, zoom: 1, leanSlow: 0, leanFast: 0 }); }
    finally { cap = st.cap; st.cap = null; }
    gst.key = key;
    gst.items = cap.map(c => ({ kind: c[0], row: c[1], cell: c[2], x: c[3], y: c[4], z: c[5], size: c[7], rot: c[8], sx: c[9], sy: c[10], alpha: c[11], shade: c[12], ox: c[13], oy: c[14] }));
    const tr = P.chains.find(c => c.role === 'trunk'), maxSz = gst.items.reduce((m, c) => (c.kind === 2 ? m : Math.max(m, c.size)), 0) / E.W;
    gst.cam = lensCam(); gst.hero = null; gst.heroIdx = -1;
    gst.cfg = Object.assign({}, GUST, { ground: gst.items.reduce((m, c) => Math.min(m, c.y), 1), axisX: Tree3D.AX, axisZ: 0, trunkR: (tr.w[0] || 0.07) / 2,
      cx: 0.5, halfW: 0.5, top: 1, bottom: 0, margin: Math.max(0.09, 1.136 * maxSz * 2.5), windSide: -1, cam: gst.cam });
    const list = gst.items.map((c, i) => ({ x: c.x, y: c.y, z: c.z, rot: c.rot, kind: c.kind === 1 ? 'petal' : 'leaf', seed: (i * 2654435761) >>> 1 }));
    gst.g = buildGust(list, gst.cfg);
    // the hero: the leaf of the carpet (a tree that carries none: its largest piece) the front reaches nearest to the hero's lift (frame 2200), carried by its own path instead of the swirl
    let best = 1e9;
    const hasLeaf = gst.items.some(c => c.kind === 0), big = gst.items.reduce((m, c) => Math.max(m, c.size), 0);
    gst.heroKind = hasLeaf ? 0 : -1;
    gst.items.forEach((c, i) => { const d = Math.abs(gst.g.ts[i] - Gust3D.HERO_T.a); if ((hasLeaf ? c.kind === 0 : c.size === big) && d < best) { best = d; gst.heroIdx = i; } });
    if (gst.heroIdx >= 0) { list[gst.heroIdx].fixed = true; gst.g = buildGust(list, gst.cfg); }
    gst.o = gst.g.alloc(true);
  }
  // the hero's sprite and the pieces of the pinhole camera: x, y are the screen place, z the true depth (flag 2 in the sprite list keeps it), size the rest size times the perspective factor
  function pushCamSprite(c, x, y, z, size, rot, sx, sy, a, stx, sty, flag) {
    const n0 = st.spr.length;
    sprite(c.kind, c.row, c.cell, x, y, z, 1, size, rot, sx, sy, a, c.shade, c.ox, c.oy, 1, 0, stx, sty);
    if (st.spr.length > n0) { st.spr[n0][15] = flag || 2; return st.spr[n0]; }
    return null;
  }
  function pushHero(f, c) {
    if (!gst.hero) {                       // its rest size on the stage as the sprite pipeline draws it, once
      const e = pushCamSprite(c, c.x, c.y, c.z, c.size, c.rot, c.sx, c.sy, c.alpha, 0, 0);
      if (!e) return;
      const quad = e[7] / E.W; st.spr.pop();
      // the leaf's length in its cell (the set's loose_extent_px) sets the quad that shows it 0.30 of the stage wide at the bell, never more than half the stage (1:1 at 760 px)
      const set = FL.sets[E.SP[c.kind === 0 ? 'L' : c.kind === 1 ? 'F' : 'R'][c.row >> 3]], rr = set && set.layout !== 'species6' ? set.row : (c.row & 7);
      const ext = set ? looseExt(set, rr, c.cell) : 0, fill = ext > 0 ? ext / set.cell : 0;
      gst.heroFill = fill;
      gst.hero = Gust3D.buildHero(gst.cam, { sx: c.x, sy: c.y, z0: c.z, rot0: c.rot, sqx0: c.sx, sqy0: c.sy, quad }, fill > 0 ? { hero: { Q: Math.min(0.5, 0.30 / fill) }, tree: treeFocus } : { tree: treeFocus });
      // the aperture: the tree is as soft at the bell on every tree (its circle 0.062 of the stage wide, f/4 on the apricot), never wider than f/1.2
      if (!LENS) { gst.cam.N = 4; gst.cam.N = Math.max(1.2, Math.min(4, 4 * gst.cam.coc(gst.cam.distM, gst.hero.holdDistM) / 0.062)); }
    }
    const h = gst.hero.at(f, gst.ho);
    if (h.on < 0 || h.alpha <= 0) return;
    pushCamSprite(c, h.sx, h.sy, h.z, c.size * h.k, h.spin, h.sqx, h.sqy, h.alpha * c.alpha, 0, 0, h.on > 0 ? 3 : 2);   // flying: flag 3, a layer of its own in the depth of field
  }
  // read-only numbers of the camera at frame f (null before the gust has been built)
  function gustCam(f) {
    if (!gst.cam) return null;
    const c = gst.cam, h = gst.hero, it = gst.items[gst.heroIdx], p = h ? Object.assign({}, h.at(f, {})) : null, fa = h ? h.focusAt(f) : null;
    return { heroKind: gst.heroKind, heroFill: gst.heroFill, Q: h ? h.H.Q : null, zL: c.zL, distM: c.distM, mPerU: c.mPerU, upm: c.upm, focalMm: c.f * 1000, N: c.N, xc: c.xc, yc: c.yc, heroIdx: gst.heroIdx, heroRest: it ? { x: it.x, y: it.y, z: it.z, size: it.size } : null,
      krh: h ? h.krh : null, holdDistM: h ? h.holdDistM : null, hero: p, focusM: fa ? fa.s : c.distM, focusZ: fa ? fa.z : 0, zoom: st.zoom, lastRel: lastRel() };
  }
  // the main view's depth of field: focus on the tree (sharp as ever), pulled to the hero and back (gust3d.js buildHero), the aperture of the camera; none outside the passage
  function camDof(f) {
    const T = Gust3D.HERO_T;
    if (LENS ? f >= LENS_OFF || !P || !P.chains : !st.gustOn || f < T.dofOn || f >= T.dofOff) return null;
    const cam = st.gustOn && gst.cam ? gst.cam : lensCam();
    const fa = !st.hand && st.gustOn && gst.hero ? gst.hero.focusAt(f) : null, tf = fa ? null : treeFocus();
    const sM = fa ? fa.s : tf.s, d = cam.gather(sM, fa ? fa.z : tf.z), h = st.gustOn && gst.hero && gst.hero.at(f, gst.ho);
    // the hero leaf is blurred as a layer: radius, as a share of the stage width, from its own distance
    if (h && h.on > 0) d.heroR = 0.5 * Math.min(cam.coc((cam.zL - h.z) * cam.mPerU, sM), d.cap);
    if (LENS && !fa && !st.hand) d.lock = true;   // a plate with the focus on the tree or pulled to a tracked piece: the trunk stays sharp (not while the gust's camera holds the hero leaf, nor while the visitor's focus is held)
    return d;
  }
  // how sharp the tree is in the camera's focus (1 sharp .. 0 as soft as the hold's blur): the 2D layer's hairline of the ground fades with it, so nothing razor sharp lies behind the soft tree
  function treeSharp(f) {
    const T = Gust3D.HERO_T;
    if (!gst.cam || !st.gustOn || f < T.dofOn || f >= T.dofOff || !gst.hero || st.hand) return 1;
    const fa = gst.hero.focusAt(f);
    if (!fa) return 1;
    const c = gst.cam.coc(treeFocus().s, fa.s) * 760;               // the circle in px of a 760 canvas (a share of the stage, so the fade is the same at any size)
    return 1 - Math.min(1, c / 3) * Math.min(1, c / 3) * (3 - 2 * Math.min(1, c / 3));
  }
  function pushGust(f) {
    const g = gst.g, o = gst.o, it = gst.items;
    g.at(f, o);
    for (let i = 0; i < it.length; i++) {
      const c = it[i], a = o.alpha[i] * c.alpha;
      if (i === gst.heroIdx) { pushHero(f, c); continue; }
      if (gst.hero && f >= Gust3D.HERO_T.b - 8 && f <= Gust3D.HERO_T.e && gst.hero.at(f, gst.ho).z - o.z[i] < 0.05 && gst.ho.on > 0) continue;   // nothing passes in front of the hero leaf while it holds
      if (a <= 0.004) continue;
      const l = o.lift[i], sp = Math.hypot(o.vx[i], o.vy[i]), k = sp > 1e-7 ? Math.min(GUST.stretchMax, sp * GUST.stretch) * l / sp : 0;
      const flutter = (c.sx < 0 ? -1 : 1) * (0.3 + 0.7 * Math.abs(Math.cos(o.spin[i] * 0.9 + i)));
      pushCamSprite(c, o.sx[i], o.sy[i], o.z[i], c.size * o.size[i], o.spin[i], c.sx + (flutter - c.sx) * l, c.sy + (1 - c.sy) * l, a, o.vx[i] * k, o.vy[i] * k);
    }
  }

  /* ───────────────────────── the last flower ───────────────────────── */
  // One flower stays perched through the fall, the wind and the winter pruning, lets go at 2280 and lands on the bare ground at 2400, the
  // film's closing beat (app.js compileFloraSet, section 3). Flowers grow on the twigs, which the winter stage no longer has, so the
  // chosen flower is welded to a point on the outer half of a winter limb whose pruning has not begun by 2280. The point is chosen so
  // that the film's own yaw over the last second (2280 to 2400) keeps it in front of the trunk's depth and clear of the trunk's width.
  // The flower node nearest that point (middle layer first) is moved there; its index is returned.
  function lastFlowerPoint(pack, timing) {
    const wset = new Set(timing.filter(t => t.winter).map(t => t.id)), o = [0, 0, 0], yaws = [2280, 2320, 2360, 2400].map(yawPath);
    const late = new Set(timing.filter(t => wset.has(t.id) && t.retStart >= 2280).map(t => t.id));
    let y0 = 1, y1 = 0;
    pack.chains.forEach(c => { if (wset.has(c.id)) c.pts3.forEach(p => { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }); });
    const score = (p, strict) => {
      let dx = 0;
      for (const yw of yaws) {
        R.toCam(p, yw, 0, o);
        if (strict && (o[2] < 0.04 || Math.abs(o[0] - 0.5) < 0.07)) return Infinity;
        dx += Math.abs(o[0] - 0.5);
      }
      return Math.abs(dx / yaws.length - 0.16) * 2 + Math.abs((p[1] - y0) / Math.max(1e-6, y1 - y0) - 0.6);
    };
    let bp = null, bc = null, bd = Infinity;
    for (const [strict, needLate] of [[true, true], [false, true], [true, false], [false, false]]) {
      pack.chains.forEach(c => {
        if (!wset.has(c.id) || c.role === 'trunk' || (needLate && !late.has(c.id))) return;
        for (let i = Math.floor(c.pts3.length * 0.5); i < c.pts3.length; i++) { const d = score(c.pts3[i], strict); if (d < bd) { bd = d; bp = c.pts3[i]; bc = c.id; } }
      });
      if (bp) break;
    }
    return bp ? { point: bp, chain: bc } : null;
  }
  function lastFlowerIndex(nodes) {
    if (!nodes.length) return -1;
    const q = lastFlowerPoint(P, st.timing);
    if (!q) return -1;
    const bp = q.point, bc = q.chain;
    let best = -1, nd = Infinity;
    nodes.forEach((n, i) => { const d = Math.hypot(n.x - bp[0], n.y - bp[1], n.z - bp[2]) + (n.layer === 0 ? 0 : 0.2); if (d < nd) { nd = d; best = i; } });
    Object.assign(nodes[best], { x: bp[0], y: bp[1], z: bp[2], chain: bc });
    return best;
  }
  // runs fn with the camera yaw the film had at frame `rel` (the pose a piece has at the moment it lets go)
  function atRelease(rel, fn) {
    const y = st.yaw; st.yaw = yawPath(rel);
    try { return fn(); } finally { st.yaw = y; }
  }
  // a slight tremble of the flower that is still on the tree while the gust passes, 0 outside the gust
  function tremble(f) {
    if (f <= GUST.start || f >= GUST.end) return 0;
    const s = Math.sin(Math.PI * (f - GUST.start) / (GUST.end - GUST.start));
    return 0.4 * s * s;
  }

  // view-dependent pose of an organ: its normal and tangent turned by the camera yaw (flat packs have one fixed view)
  function viewNode(n, isLeaf) {
    const y = st.yaw * RAD, c = Math.cos(y), s = Math.sin(y);
    const nx = n.nx * c + n.nz * s, nz = n.nz * c - n.nx * s;
    const tz = n.tz || 0, tx = n.tx * c + tz * s;
    const anz = Math.abs(nz);
    const viewMode = anz > 0.62 ? 0 : (anz > 0.36 ? 1 : 2);
    const variant = E.hash(n.i, 26) < 0.5 ? 0 : 1;
    // the light the leaf and flower pictures are chosen by: the film's fixed one; while a light is being shown (setSun's fourth argument) the movable sun's, by its weight, without steps
    const nf = nx * -0.46 + n.ny * 0.76 + nz * 0.46, L = st.sunL; let tier = nf < 0.16 ? 0 : (nf < 0.60 ? 1 : 2);
    if (L) tier += (Math.max(0, Math.min(2, (nx * L[0] + n.ny * L[1] + nz * L[2] - 0.05) / 0.36)) - tier) * st.sunW;
    return { nx, ny: n.ny, nz, tx, ty: n.ty, viewMode, viewCell: isLeaf ? viewMode * 2 + variant : viewMode, shadeTier: tier, flip: n.flip, i: n.i };
  }


  /* ───────────────────────── flora sets ───────────────────────── */
  // index format: {version, sets: [{id, title, binomial, kind: 'leaf'|'flower', file, layout: 'species6'|'legacy', grid, cell, anchors, row}]}
  // anchors (species6): {cols: [6 x [x, y]], fall: [6 x [x, y]]} in pixels of a cell: the attachment point of each column (rows 1-5)
  // and the centre of mass of each single fallen leaf (row 6 of a leaf set).
  async function loadFloraIndex() {
    const q = new URLSearchParams(location.search).get('flora');
    const url = q && /^[A-Za-z0-9_\/.\-]+\.json$/.test(q) ? q : 'flora/index.json';
    const r = await fetch(url + E.VER);
    if (!r.ok) throw new Error('missing flora index');
    const idx = await r.json(), dir = url.slice(0, url.lastIndexOf('/') + 1);
    FL.sets = {}; FL.lists = [[], [], []];
    const SLOT = { leaf: 0, flower: 1, catkin: 1, fruit: 2 };
    for (const s of idx.sets || []) {
      if (!s || !/^[A-Za-z0-9_-]+$/.test(s.id || '') || !(s.kind in SLOT)) continue;
      const lay = typeof s.layout === 'string' ? s.layout : (s.layout && s.layout.row ? 'legacy' : 'species6');
      // anchors: fractions of a cell, keyed view0..view5 (the six columns of rows 1-5) and fall0..fall5 (row 6 of a leaf set);
      // a flower set has view0..view2 for its clusters and fall3..fall5 for its loose petals (columns 4-6)
      let an = null;
      if (s.anchors && s.layout !== 'legacy') {
        const g = n => (Array.isArray(s.anchors[n]) ? s.anchors[n] : null);
        const leafLike = s.kind === 'leaf' || s.kind === 'fruit';
        an = leafLike ? { cols: [0, 1, 2, 3, 4, 5].map(i => g('view' + i)), fall: [0, 1, 2, 3, 4, 5].map(i => g('fall' + i)) }
          : { cols: [g('view0'), g('view1'), g('view2'), g('fall3'), g('fall4'), g('fall5')] };
      }
      FL.sets[s.id] = { id: s.id, title: s.title || s.id, binomial: s.binomial || '', kind: s.kind, slot: SLOT[s.kind], hang: s.hang || 'free', url: dir + s.file, layout: lay,
        piece_cm: Array.isArray(s.piece_cm) ? s.piece_cm.map(v => +v || 0) : (+s.piece_cm > 0 ? +s.piece_cm : null),
        loose_cols: Array.isArray(s.loose_cols) ? s.loose_cols : null, loose_row: Number.isInteger(s.loose_row) ? s.loose_row : null,
        loose_cm: +s.loose_cm > 0 ? +s.loose_cm : 0, loose_ext: Array.isArray(s.loose_extent_px) ? s.loose_extent_px.map(v => (Array.isArray(v) ? v.map(w => +w || 0) : +v || 0)) : null, hang_fill: +s.hang_fill > 0 ? +s.hang_fill : 1,
        row: s.row || 1, cell: s.cell || 341, anchors: an,
        ext_px: s.piece_basis && Array.isArray(s.piece_basis.extent_px) ? s.piece_basis.extent_px.map(v => +v || 0) : null };
      FL.lists[SLOT[s.kind]].push(s.id);
    }
    if (!FL.lists[0].length || !FL.lists[1].length) throw new Error('flora index has no leaf or no flower set');
  }
  // The lists a tree offers: leaves, flowers (and catkins), fruit; each with the tree's own default set first (index 0 = in tune),
  // then the rest of the index in order. A tree whose year has no flower offers none; one without fruit offers none.
  function floraLists(pack, year, own) {
    const fl = pack.flora || {}, fs = pack.meta.flora_sets || {};
    const defs = [year.leaf.set || fs.leaf || fl.leaves, year.legacy ? fl.flowers : (year.flower ? year.flower.set || fs.flower : null), year.fruit ? year.fruit.set || fs.fruit : null];
    return defs.map((def, k) => {
      if (k === 1 && !year.legacy && !year.flower) return [];
      if (k === 2 && !year.fruit) return [];
      // a library tree: its own set and no other (a set the index lacks leaves the organ undrawn, and no set of another species stands in)
      if (own && def && FL.sets[def] && FL.sets[def].slot === k) return [def];
      if (own && !year.legacy) return [];
      // the pack's default first, then the single-species sets, then the legacy rows, each in index order
      const ids = FL.lists[k].slice().sort((a, b) => (FL.sets[a].layout === 'species6' ? 0 : 1) - (FL.sets[b].layout === 'species6' ? 0 : 1)), d = ids.indexOf(def);
      if (d > 0) { ids.splice(d, 1); ids.unshift(def); }
      return ids;
    });
  }
  // A year whose flower or fruit set the index lacks has no such organ: no nodes, no caption, no stand-in. The first organ and the last
  // piece fall back to the leaf.
  function trimYear(year, [, Fs, Rs]) {
    if (year.legacy) return year;
    const y = Object.assign({}, year);
    if (y.flower && !Fs.length) y.flower = null;
    if (y.fruit && !Rs.length) y.fruit = null;
    if (y.first === 'flower' && !y.flower) y.first = 'leaf';
    const has = t => t === 'leaf' || (t === 'flower' || t === 'catkin' ? !!y.flower : t === 'fruit' ? !!y.fruit : false);
    if (!has(y.last.type)) y.last = { type: 'leaf', set: y.leaf.set };
    y.winter = Object.assign({}, y.winter, { keeps: y.winter.keeps.filter(has) });
    return y;
  }
  // 3D film life-cycle rows: code the app passes to sprite(): set index * 8 + row; rows 1-3 of a set are arrangements picked by node
  function rowCode(kind, name, r, i) {
    const list = E.SP[kind === 0 ? 'L' : kind === 1 ? 'F' : 'R'], idx = Math.max(0, list.indexOf(name));
    return idx * 8 + (kind === 2 ? r : r === 1 ? 1 + ((i || 0) % 3) : r);
  }
  // the demo's sets in the order auditioned: the next two of the list, then the default (a library tree has one set per organ: only the default)
  function audition(k) {
    const list = E.SP[k === 0 ? 'L' : 'F'];
    return list.slice(1, 3).concat([list[0]]).filter(Boolean);
  }
  // does the set hang from its attach point (pendulous) rather than lie along the twig
  const hangs = name => !!(FL.sets[name] && FL.sets[name].hang === 'pendulous');
  // Every set a tree's year names is decoded when the tree is loaded (and the next tree's before the seam), so that a set meets the
  // frame loop already decoded: only its cells are left to go up. `tag` is 'cur' or 'next'; a bitmap nobody lists any more is closed.
  function prefetchSets(tag, ids) {
    FL.pre[tag] = ids;
    const wanted = id => FL.pre.cur.includes(id) || FL.pre.next.includes(id);
    (async () => {
      if (FL.busy) await FL.busy;
      FL.bmp.forEach((b, id) => { if (!wanted(id)) { if (b.close) b.close(); FL.bmp.delete(id); } });
      for (const id of ids) {
        if (FL.bmp.has(id) || !FL.sets[id]) continue;
        try {
          const r = await fetch(FL.sets[id].url + E.VER);
          if (!r.ok) continue;
          const b = await createImageBitmap(await r.blob());
          if (wanted(id) && !FL.bmp.has(id)) FL.bmp.set(id, b); else if (b.close) b.close();
        } catch (e) { /* the set is then decoded when first wanted */ }
      }
    })();
  }
  // Keep the sets this frame draws (and the ones about to be drawn) resident. One decode and upload at a time, off the frame:
  // the bitmap decodes off the main thread (or is already decoded) and the cells go up a few per animation frame; until then a ready set of the same kind stands in.
  function manageFlora(f) {
    const Y = st.year, need = [...FL.used];
    const lk = ids => ids.forEach(id => { if (id && !need.includes(id)) need.push(id); });
    const Ls = E.SP.L, Fs = E.SP.F, lockL = E.effSp(2, null), lockF = E.effSp(3, null);
    const wl = Y.win.leaf[0], wf = Y.win.flower[0];
    const leafEnd = Y.leaf.hold > 0 || (!Y.legacy && Y.last.type === 'leaf') ? 2480 : 2200;
    const flEnd = !Y.legacy && ((Y.flower && Y.flower.hold > 0) || Y.last.type === 'flower') ? 2480 : 1920;
    // an export goes through the film once: the tree's own sets are held while they are still drawn, every other set is freed after its window
    const own = [];
    if (st.ex && !Y.legacy) { if (f < leafEnd) own.push(E.SP.L[0]); if (Y.flower && f < flEnd) own.push(E.SP.F[0]); if (Y.fruit && f < 2520) own.push(E.SP.R[0]); lk(own.filter(Boolean)); }
    if (f >= wl - 160 && f < wl + 160) { lk(audition(0)); lk([lockL]); }
    else if (f >= wl + 160 && f < leafEnd) lk([lockL]);
    if (Y.flower || Y.legacy) {
      if (f >= wf - 160 && f < wf + 140) { lk(audition(1)); lk([lockF]); }
      else if (f >= wf + 140 && f < flEnd) lk([lockF]);
      if (Y.legacy && ((f >= 480 && f < 800) || (f >= 1240 && f < 1780))) lk(audition(1));        // the flower sets from the end of the branches' beat (before the leaf hits begin), and the sets the crown's flowers take on the three species_flip hits
    }
    // fruit: its set is wanted from just before the first fruit shows to the end of the bare tree
    if (Y.fruit && f >= Y.fruit.on - 30 && f < 2520) lk([E.SP.R[0]]);
    if (E.lay[2].shown !== null) lk([Ls[E.lay[2].shown]]);
    if (E.lay[3].shown !== null) lk([Fs[E.lay[3].shown]]);
    FL.need = need;
    if (st.ex) {
      FL.gpu.forEach((q, k) => { if (q && q.state === 'ready' && !need.includes(q.id)) { R.floraFree(k); FL.gpu[k] = null; } });
      FL.bmp.forEach((b, id) => { if (!need.includes(id)) { if (b.close) b.close(); FL.bmp.delete(id); } });
    }
    if (FL.busy) return;
    const resident = id => FL.gpu.some(q => q && q.id === id && q.state !== 'error');
    const warmIds = st.year.legacy || st.ex ? [] : [E.SP.L[0], E.SP.F[0], E.SP.R[0], ...FL.pre.cur].filter((id, i, o) => id && FL.sets[id] && o.indexOf(id) === i);
    let miss = need.find(id => FL.sets[id] && !resident(id)), protect = need;
    // the tree's own sets come before its auditions: when one of them is missing it may take the slot of a set that is only auditioned
    if (miss && warmIds.includes(miss)) protect = warmIds.concat([E.effSp(2, null), E.effSp(3, null)]);
    // a set this frame draws may take the slot of any set it does not draw
    if (miss && FL.used.has(miss)) protect = [...FL.used];
    if (!miss) {
      // a tree with a year of its own has its own sets resident from the moment it is loaded, wherever the film is sought to, so that
      // none loads while it plays: they take a free slot or one nobody wants, and never push out a set that is wanted
      miss = warmIds.find(id => !resident(id));
      if (!miss) return;
      protect = need.concat(warmIds);
    }
    let k = FL.gpu.findIndex(q => !q);
    if (k < 0) {
      const free = FL.gpu.map((q, i) => i).filter(i => !protect.includes(FL.gpu[i].id) && FL.gpu[i].state !== 'loading');
      if (!free.length) return;
      k = free.sort((a, b) => FL.gpu[a].last - FL.gpu[b].last)[0];
    }
    const set = FL.sets[miss], slot = FL.gpu[k] = { id: miss, state: 'loading', last: performance.now() };
    if (k >= 0) R.floraFree(k);
    const t0 = performance.now();
    FL.busy = (async () => {
      try {
        const cached = FL.bmp.get(miss);
        let bmp = cached;
        if (!bmp) {
          const r = await fetch(set.url + E.VER);
          if (!r.ok) throw new Error('missing ' + set.url);
          bmp = await createImageBitmap(await r.blob());
        }
        const ok = await R.floraLoad(k, bmp);
        if (!cached && bmp.close) bmp.close();
        slot.state = ok ? 'ready' : 'error'; slot.ms = performance.now() - t0; FL.loads++;
      } catch (e) { slot.state = 'error'; slot.error = String(e && e.message || e); }
      FL.busy = null; E.S.dirty = true;
    })();
  }

  /* ───────────────────────── projection helpers for the 2D overlay ───────────────────────── */
  // pixel position (1024 space) of a world point that moves with the wood
  function proj(x, y, z, wind, out) {
    const cp = [0, 0, 0], dv = [0, 0, 0];
    R.toCam([x, y, z], st.yaw, st.pitch, cp);
    const d = wind(y); R.toCam(d, st.yaw, st.pitch, dv, true);
    out.x = (cp[0] + dv[0]) * E.W; out.y = (1 - (cp[1] + dv[1])) * E.W; out.z = cp[2] + dv[2];
    return out;
  }
  // pixels at which the 2D overlay (holding only the guide lines at the moment it is asked) lies over the wood drawn in the 3D canvas
  function overlapPx(gl, cv2) {
    const n = cv2.width, sc = document.createElement('canvas'); sc.width = sc.height = n;
    const x = sc.getContext('2d'); x.drawImage(gl, 0, 0, n, n);
    const a = x.getImageData(0, 0, n, n).data, b = cv2.getContext('2d').getImageData(0, 0, n, n).data;
    let c = 0;
    for (let i = 3; i < a.length; i += 4) if (a[i] > 200 && b[i] > 16) c++;
    return c;
  }
  function polyPx(list, wind) {
    return R.build(list, st.yaw, st.pitch, wind, 'only').polys;
  }
  // The page at rest on frame 0 (S.rest, app.js): 1 while it rests, then down to 0 over a quarter of a second of the film's first frames.
  // Never in an export, in the skeleton mode or in a windowed view.
  function restAlpha(f) {
    if (st.mode === 'skeleton' || st.win || (window.__EXPORT3D && window.__EXPORT3D.busy)) return 0;
    const now = performance.now();
    if (E.S.rest && f === 0) { st.restT = now; return 1; }
    return st.restT && E.S.playing && f < 30 ? Math.max(0, 1 - (now - st.restT) / 260) : 0;
  }

  /* ───────────────────────── render ───────────────────────── */
  function render(f, pf) {
    const { S, C, W, ctx: c2 } = E;
    const sc = cv.width / W;
    c2.setTransform(1, 0, 0, 1, 0, 0); c2.globalAlpha = 1; c2.globalCompositeOperation = 'source-over'; c2.setLineDash([]);
    c2.clearRect(0, 0, cv.width, cv.height);
    if (!S.ready) return;
    // the loop's forward wrap (a short step across the seam) moves to the next tree; during the ending the next tree is made ready
    const fwd = st.lastF >= 2400 && f < 200 && (f - st.lastF + E.FRAMES) % E.FRAMES <= 90;
    st.lastF = f;
    if (fwd) onSeam();
    seamTick(f);
    const size = cv.width;
    if (glcv.width !== size) { glcv.width = glcv.height = size; }
    const now = performance.now(), F = f < 2200 ? E.forceN(now) : 0;
    E.hud.label = ''; E.hud.bin = ''; E.hud.aud = false; E.hud.brk = null;

    const cm = camFor(f);
    st.yaw = cm.yaw; st.pitch = cm.pitch; st.zoom = E.pushIn(f);
    const wind = windFn(f, pf); st.windK = wind.k;
    const ps = E.resolvePhotoState(f, F);
    const flora = E.activeFlora(ps.bName || E.chimName(1));
    st.gustOn = f >= GUST.from;
    if (st.gustOn) ensureGust();
    st.spr.length = 0; FL.used.clear(); st.nSpr = [0, 0, 0];
    E.collectFlora(f, pf, F, flora, { cx: 0, cy: 0, zoom: st.zoom, leanSlow: 0, leanFast: 0 });
    if (st.gustOn && gst.g) pushGust(f);
    pushBirds(f, wind);
    E.hudFor(f, ps.aud);
    manageFlora(f);

    // ring residency: the pair this frame shows and the pair the next beat shows (a trunk or branch audition changes look every
    // 20 frames; elsewhere the pair 150 frames ahead). The film's own year cuts every 5 frames, so every look of the passage the frame is in
    // (or 60 frames from) stays resident through it: the trunk's from the loop's tail to frame 164, the branches' to 484 (at most four rings
    // of the small tier; a ring not in this set is freed for the next one).
    // At frame 2480 on the wood is no longer drawn, so no ring is needed (the next tree's first ring may take the room).
    const bare = f >= 2480;
    const pass = bare ? [] : passRings(f);
    const [wT, wB] = bare ? [null, null] : ringsFor(f), nx = nextRings(f), all = [wT, wB, ...nx, ...pass].filter((id, i, a) => id && a.indexOf(id) === i), keep = fitRings(all);
    R.budget = budgetFor(all);
    if (st.ex) R.release(keep);
    keep.forEach(id => R.ensure(id, keep, tierFor(id)));
    // an auditioned look appears only when its ring is complete; until then the ring that was showing stays (and the frame is pending)
    const sT = bare ? null : R.slotFor(wT) || R.slotFor(st.held[0]), sB = bare ? null : R.slotFor(wB) || R.slotFor(st.held[1]);
    if (!bare) { if (R.slotFor(wT)) st.held[0] = wT; if (R.slotFor(wB)) st.held[1] = wB; }
    st.bound = [sT ? sT.look : null, sB ? sB.look : null];
    st.pending = !bare && !(R.slotFor(wT) && R.slotFor(wB));
    // what this frame still waits for: its rings and the flora sets it draws (a stand-in may be on screen meanwhile)
    st.pendingList = [];
    if (!bare && !R.slotFor(wT)) st.pendingList.push('ring:' + wT);
    if (!bare && !R.slotFor(wB) && wB !== wT) st.pendingList.push('ring:' + wB);
    FL.used.forEach(id => { if (!FL.gpu.some(q => q && q.id === id && q.state === 'ready')) st.pendingList.push('flora:' + id); });
    if (BD.busy) st.pendingList.push('birds');
    else if (BD.on) Birds3D.IDS.forEach((id, i) => { if (!R.floraReady(Birds3D.SLOT0 + i)) st.pendingList.push('birds:' + id); });
    if (st.switching) st.pendingList.push('tree');
    const slot = sT || sB || R.anySlot(), slotB = sB || slot;
    st.lookNow = wB;

    const model = frameModel(f);
    st.model = model;
    const mesh = meshOn && model.whole && st.mode !== 'skeleton' && model.woodAlpha > 0 ? R.meshOf(P) : null;
    st.meshUsed = !!mesh;
    const wlist = st.mode === 'skeleton' ? [] : mesh ? model.wood.filter(w => !mesh.surf[w.ci]) : model.wood;
    const geo = R.build(wlist, st.yaw, st.pitch, wind, false);
    // the camera push-in is a window on the stage: zoom about the point the flat film zooms about
    const z = st.zoom, xc = 0.5, yc = 1 - 560 / W;
    const win = st.win || [xc - xc / z, yc - yc / z, 1 / z, 1 / z];
    const photo = st.mode === 'photo';
    st.rvKeys = revealPlan(flora).map(it => it.node);
    const sprites = photo ? packSprites(st.yaw, st.pitch, wind) : { data: st.sprBuf, n: 0 };
    { const vw = st.view || (st.view = {}); vw.yaw = st.yaw; vw.pitch = st.pitch; vw.wind = wind; vw.win = win; vw.wood = model.wood; }   // what lensPick projects with: the turn, wind and window of the picture on show
    // the loupe: while a bird sings, a live second pass through a narrowed view into a square of the same canvas (opaque, so the 2D layer's
    // marks under it are cleared before its own are drawn). It is a cutaway: whatever of the tree is nearer to the viewer than the bird
    // (flower, leaf and fruit pieces, loose pieces, wood but the bird's own perch) is left out, so the bird is seen whole on its perch.
    BD.lp = BD.on && BD.loupe && !st.win && f < 2300 && st.birdPlan ? Birds3D.loupesAt(st.birdPlan, f, BD.rs, { zoom: z, w: cv.clientWidth || 760 }) : [];
    // the same inset on one leaf and one flower as their stage is revealed (see revealsAt)
    if (BD.loupe && !st.win && f < 2300) for (const q of revealsAt(f, flora, sprites, { zoom: z, w: cv.clientWidth || 760 })) BD.lp.push(q);
    st.focusZ = LENS && P && P.chains ? focusOf(f) : undefined;   // the insets of the frame are known before the main view is drawn: its focus follows the piece they track
    R.draw({ size, win, yaw: st.yaw, pitch: st.pitch, mode: st.mode, slot, slotB, geo: model.woodAlpha > 0 ? geo : { n: 0 }, mesh, windK: wind.k, sun: st.sun, alpha: model.woodAlpha, sprites, dofMain: camDof(f) });
    for (const q of BD.lp) {
      const side = Math.round(q.s * sc);
      if (side < 12) { q.skip = true; continue; }
      const bx = Math.round(q.x0 * sc), by = Math.round(q.y0 * sc);
      q.x0 = bx / sc; q.y0 = by / sc; q.s = side / sc;
      c2.clearRect(bx, by, side, side);
      // depth of field: ?dof=N is the f-number of the lens the inset is taken with (default 1.2; 0 leaves the inset sharp throughout)
      if (BD.dof === undefined) { const v = new URLSearchParams(location.search).get('dof'); BD.dof = v === null ? 1.2 : Math.max(0, parseFloat(v) || 0); }
      R.draw({ size: side, box: [bx, size - by - side, side], bg: [16 / 255, 17 / 255, 18 / 255], win: q.win, cut: q.z + 2e-4, perch: q.perch, focus: q.focus, dof: BD.dof > 0 && st.birdPlan ? Birds3D.lens(st.birdPlan, q, BD.dof, side) : null, yaw: st.yaw, pitch: st.pitch, mode: st.mode, slot, slotB, geo: model.woodAlpha > 0 ? geo : { n: 0 }, mesh, windK: wind.k, sun: st.sun, alpha: model.woodAlpha, sprites });
    }

    // ── 2D overlay: guide line, markers, arrows, datum, bracket, all from the projected 3D polylines
    const rA = restAlpha(f);
    c2.save();
    c2.scale(sc, sc);
    c2.translate(512, 560); c2.scale(z, z); c2.translate(-512, -560);
    c2.lineWidth = E.LW; c2.lineCap = 'round'; c2.lineJoin = 'round';
    const guideZone = !!st.own && f < 172 && st.mode !== 'skeleton', clipG = guideZone && st.clip;
    const lines = st.mode === 'skeleton' ? model.wood.map(w => ({ ci: w.ci, frac: 1, from: 0, alpha: 0.9 })) : model.lines;
    if (lines.length) {
      const polys = polyPx(lines, wind), byCi = new Map(lines.map(l => [l.ci, l]));
      c2.strokeStyle = C.ink;
      // a line from `from` (a share of its length) on: the stroke that runs ahead of its wood
      // exact: the stroke starts on the line at `from` itself, not at the vertex before it (a trunk's own bark front lies between vertices)
      const trace = (p, from, exact) => {
        let i0 = 0, sx = null, sy = 0;
        if (from > 0.0005) {
          let tot = 0, acc = 0;
          for (let i = 1; i < p.n; i++) tot += Math.hypot(p.P[i * 3] - p.P[i * 3 - 3], p.P[i * 3 + 1] - p.P[i * 3 - 2], p.P[i * 3 + 2] - p.P[i * 3 - 1]);
          for (let i = 1; i < p.n; i++) {
            const seg = Math.hypot(p.P[i * 3] - p.P[i * 3 - 3], p.P[i * 3 + 1] - p.P[i * 3 - 2], p.P[i * 3 + 2] - p.P[i * 3 - 1]);
            acc += seg; i0 = i - 1;
            if (acc >= from * tot) { if (exact && seg > 0) { const u = (from * tot - (acc - seg)) / seg; sx = (p.P[i0 * 3] + (p.P[i * 3] - p.P[i0 * 3]) * u) * W; sy = (1 - (p.P[i0 * 3 + 1] + (p.P[i * 3 + 1] - p.P[i0 * 3 + 1]) * u)) * W; } break; }
          }
        }
        if (sx !== null) c2.moveTo(sx, sy); else c2.moveTo(p.P[i0 * 3] * W, (1 - p.P[i0 * 3 + 1]) * W);
        for (let i = i0 + 1; i < p.n; i++) c2.lineTo(p.P[i * 3] * W, (1 - p.P[i * 3 + 1]) * W);
      };
      if (st.mode === 'skeleton') {
        // one path: the joints do not darken
        c2.globalAlpha = 0.9;
        c2.beginPath(); polys.forEach(p => trace(p, 0)); c2.stroke();
      } else {
        for (const p of polys) {
          const l = byCi.get(p.ci);
          if (!l || l.alpha <= 0.004) continue;
          c2.globalAlpha = l.alpha; c2.beginPath(); trace(p, l.from / l.frac, clipG && st.timing[p.ci].role === 'trunk'); c2.stroke();
        }
      }
      c2.globalAlpha = 1;
      if (guideZone) {
        // a guide line is never drawn over standing bark: the overlay holds only the lines here, and what the wood covers is taken out of it
        if (clipG) { c2.save(); c2.setTransform(1, 0, 0, 1, 0, 0); c2.globalCompositeOperation = 'destination-out'; c2.drawImage(glcv, 0, 0); c2.restore(); }
        if (st.probe) st.overBark = overlapPx(glcv, cv);
      }
    }
    // at rest before the film: the whole skeleton of the tree in the guide's own line, as one path (the joints do not darken)
    if (rA > 0.004 && P && P.chains) {
      c2.strokeStyle = C.ink; c2.globalAlpha = 0.6 * rA; c2.beginPath();
      for (const p of polyPx(P.chains.map((q, ci) => ({ ci, frac: 1, from: 0 })), wind)) {
        c2.moveTo(p.P[0] * W, (1 - p.P[1]) * W);
        for (let i = 1; i < p.n; i++) c2.lineTo(p.P[i * 3] * W, (1 - p.P[i * 3 + 1]) * W);
      }
      c2.stroke(); c2.globalAlpha = 1;
    }
    if (f >= 40 && f < 480 && st.marks) { drawAngleMarkers(f, wind); if (st.hm) drawHeightMark(f, wind); }
    st.arrows = { cyan: 0, coral: 0, coralFull: 0, leafFull: 0 };
    if (f >= 330 && f < 1300 && st.marks) drawArrows(f, F, flora, wind);
    c2.restore();

    c2.save(); c2.scale(sc, sc);
    c2.lineWidth = E.LW; c2.lineCap = 'round'; c2.lineJoin = 'round';
    c2.strokeStyle = C.hair; c2.globalAlpha = (st.mode === 'skeleton' ? 1 : Math.max(E.frameInOut(f), rA)) * treeSharp(f); c2.beginPath(); c2.moveTo(0.06 * W, E.GY); c2.lineTo(0.94 * W, E.GY); c2.stroke(); c2.globalAlpha = 1;
    // the dashed centre axis and the seed dot are part of the drawing: they go before the trunk's texture comes in and return after it has left
    const axA = st.mode === 'skeleton' ? 1 : markAlphas(f).axis;
    const axH = f < 10 ? f / 10 : f >= 2540 ? 1 - (f - 2540) / 20 : 1, top = 0.06 * W;
    if (axH > 0 && axA > 0.004) {
      c2.setLineDash([7, 9]); c2.strokeStyle = C.hair; c2.globalAlpha = axA;
      c2.beginPath(); c2.moveTo(E.AX, E.GY); c2.lineTo(E.AX, E.GY - (E.GY - top) * axH); c2.stroke(); c2.setLineDash([]); c2.globalAlpha = 1;
    }
    if (st.marks && st.mode !== 'skeleton') {
      const dA = E.dotAlpha(f);
      if (dA > 0.004) { c2.globalAlpha = dA; c2.fillStyle = C.coral; c2.beginPath(); c2.arc(E.AX, E.GY, 5, 0, 6.2832); c2.fill(); c2.globalAlpha = 1; }
    }
    if (E.hud.brk && st.marks) E.bracket(E.hud.brk);
    c2.restore();
    for (const q of BD.lp) drawLoupe(q, sc);
  }

  // Angle labels and height marker (f60-480), measured on the projected trunk and the two largest primary limbs
  function drawAngleMarkers(f, wind) {
    const { C, W, GY, LW, clamp, sm, lerp } = E, c2 = E.ctx;
    const trunkI = st.timing.findIndex(t => t.role === 'trunk');
    if (trunkI < 0) return;
    // the height tick is the trunk's mark and goes with its guide before its texture's beat; the angle arcs and the fork's labels belong
    // to the branches' drawing and go with it before theirs
    const A = markAlphas(f);
    if (A.h1 <= 0.004 && A.arcs <= 0.004) return;
    const full = ci => polyPx([{ ci, frac: 1 }], wind)[0];
    const tp = full(trunkI), np = tp.n;
    const forkRaw = [tp.P[(np - 1) * 3] * W, (1 - tp.P[(np - 1) * 3 + 1]) * W], base = [tp.P[0] * W, (1 - tp.P[1]) * W];
    c2.save(); c2.lineWidth = LW; c2.lineCap = 'round'; c2.lineJoin = 'round'; c2.setLineDash([]);
    const hU = clamp((f - 40) / 20), yTick = lerp(GY, forkRaw[1], sm(hU)), xTick = lerp(base[0], forkRaw[0], sm(hU));
    const hAlpha = A.h1;
    if (hAlpha > 0.004) {
      c2.strokeStyle = C.cyan; c2.globalAlpha = hAlpha;
      c2.beginPath(); c2.moveTo(xTick - 18, yTick); c2.lineTo(xTick + 18, yTick); c2.stroke();
      if (hU >= 0.85) {
        const hPct = Math.round(((GY - forkRaw[1]) / W) * 100);
        c2.fillStyle = C.cyan; c2.globalAlpha = hAlpha * sm((hU - 0.85) / 0.15);
        c2.font = '12px ui-monospace, SFMono-Regular, Menlo, monospace'; c2.textAlign = 'left'; c2.textBaseline = 'middle';
        c2.fillText(`H₁ ${hPct}%`, xTick + 24, yTick);
      }
    }
    if (A.arcs > 0.004) {
      const aU = sm(clamp((f - 160) / 40)), aAlpha = A.arcs;
      st.topLimbs.forEach((ci, idx) => {
        const r = 36 + (idx % 2) * 14, pl = full(ci);
        // first point of the limb's drawn line at distance r from the fork
        let tx = forkRaw[0], ty = forkRaw[1] - r;
        let px = pl.P[0] * W, py = (1 - pl.P[1]) * W;
        for (let i = 1; i < pl.n; i++) {
          const qx = pl.P[i * 3] * W, qy = (1 - pl.P[i * 3 + 1]) * W;
          if (Math.hypot(qx - forkRaw[0], qy - forkRaw[1]) >= r) {
            const ax = px - forkRaw[0], ay = py - forkRaw[1], vx = qx - px, vy = qy - py;
            const A = vx * vx + vy * vy, B = 2 * (ax * vx + ay * vy), Cc = ax * ax + ay * ay - r * r;
            const t = A > 0 ? clamp((-B + Math.sqrt(Math.max(0, B * B - 4 * A * Cc))) / (2 * A)) : 0;
            tx = px + vx * t; ty = py + vy * t; break;
          }
          px = qx; py = qy;
        }
        const ang = Math.atan2(ty - forkRaw[1], tx - forkRaw[0]), curAng = lerp(-Math.PI / 2, ang, aU), ccw = ang < -Math.PI / 2;
        c2.strokeStyle = C.cyan; c2.globalAlpha = aAlpha;
        c2.beginPath(); c2.arc(forkRaw[0], forkRaw[1], r, -Math.PI / 2, curAng, ccw); c2.stroke();
        const ex = forkRaw[0] + Math.cos(curAng) * r, ey = forkRaw[1] + Math.sin(curAng) * r;
        c2.fillStyle = C.cyan; c2.beginPath(); c2.arc(ex, ey, 2.2, 0, 6.2832); c2.fill();
        if (aU > 0.35) {
          const deg = Math.round(Math.abs(ang - (-Math.PI / 2)) * 180 / Math.PI), midAng = lerp(-Math.PI / 2, ang, 0.55);
          c2.fillStyle = C.cyan; c2.globalAlpha = aAlpha * sm((aU - 0.35) / 0.65);
          c2.font = '12px ui-monospace, SFMono-Regular, Menlo, monospace';
          c2.textAlign = Math.cos(midAng) < 0 ? 'right' : 'left'; c2.textBaseline = 'middle';
          c2.fillText(`${deg}°`, forkRaw[0] + Math.cos(midAng) * (r + 16), forkRaw[1] + Math.sin(midAng) * (r + 16));
        }
      });
    }
    c2.globalAlpha = 1; c2.restore();
  }

  // The height of the tree as a dimension line, in the style of the guide: a thin vertical line left of the crown from the ground to the
  // top of the wood, a short extension tick and an arrowhead at each end, the height in metres beside it. It belongs to the guide beats
  // (frames 60 to 480) and goes with the guide.
  function drawHeightMark(f, wind) {
    const { C, clamp, sm } = E, c2 = E.ctx, h = st.hm, a = [], b = [];
    proj(h.x, h.y0, 0, wind, a); proj(h.x, h.y1, 0, wind, b);
    const al = markAlphas(f).height;
    if (al <= 0.01) return;
    const x = (a.x + b.x) / 2, yb = a.y, yt = yb + (b.y - yb) * sm(clamp((f - 60) / 30));
    c2.save(); c2.lineWidth = E.LW; c2.lineCap = 'round'; c2.lineJoin = 'round'; c2.setLineDash([]);
    c2.strokeStyle = C.ink; c2.fillStyle = C.ink; c2.globalAlpha = al;
    c2.beginPath();
    c2.moveTo(x, yb); c2.lineTo(x, yt);                                   // the line
    c2.moveTo(x - 6, yb); c2.lineTo(x + 14, yb);                          // extension tick at the ground
    c2.moveTo(x - 6, yt); c2.lineTo(x + 14, yt);                          // extension tick at the top
    c2.moveTo(x - 3, yb - 9); c2.lineTo(x, yb); c2.lineTo(x + 3, yb - 9);  // arrowheads
    c2.moveTo(x - 3, yt + 9); c2.lineTo(x, yt); c2.lineTo(x + 3, yt + 9);
    c2.stroke();
    // the label is set at the caption's type size on the page (11 px), whatever the canvas is scaled to
    const k = E.W / Math.max(1, c2.canvas.clientWidth || E.W);
    c2.font = `${11 * k}px ui-monospace, SFMono-Regular, Menlo, monospace`; c2.textAlign = 'left'; c2.textBaseline = 'middle';
    c2.globalAlpha = al * sm(clamp((f - 80) / 20));
    c2.fillText(`${h.m.toFixed(1)} m`, x + 16 * k, (yb + yt) / 2);
    c2.restore();
  }

  // An arrow retracts over 14 frames from the moment its own node's organ first shows: a leaf from the growth pop (or from the
  // first leaf frame when the leaves are forced), a flower from its first frame (the start of its window for a crown; a flower that is
  // already forced to show has none). Which window an arrow belongs to is the organ's: the first organ's arrows come early, the second's
  // late. No arrow outlives the last organ that appears.
  function drawArrows(f, F, flora, wind) {
    const { C, sm } = E, c2 = E.ctx, { leafNodes, flowerNodes } = flora, pt = {};
    c2.save(); c2.lineWidth = E.LW; c2.lineCap = 'round'; c2.lineJoin = 'round'; c2.setLineDash([]);
    const arrowAng = n => {
      const y = st.yaw * RAD, c = Math.cos(y), s = Math.sin(y), tx = n.tx * c + (n.tz || 0) * s;
      return Math.atan2(-n.ty, tx);
    };
    const leafForced = E.lay[2].shown !== null || F >= 3, flowerForced = E.lay[3].shown !== null || F >= 4;
    const lOn = E.kindOnset(flora, 0), fOn = E.kindOnset(flora, 1), lSh = E.arrowShare(flora, 0), fSh = E.arrowShare(flora, 1);
    for (const n of leafNodes) {
      const frac = E.arrowFrac(f, n, 0, leafForced, lOn, lSh);
      if (frac <= 0.02) continue;
      st.arrows.cyan++; if (frac > 0.98) st.arrows.leafFull++;
      proj(n.x0, n.y0, n.z0, wind, pt);
      E.strokeVectorArrow(pt.x, pt.y, arrowAng(n), (17 + (n.gen === 5 ? 5 : 0)) * frac, 5.5 * Math.min(1, frac * 1.4), C.cyan, 0.92 * (0.45 + 0.55 * frac));
    }
    c2.lineWidth = 1.65;
    for (const n of flowerNodes) {
      const frac = E.arrowFrac(f, n, 1, flowerForced, fOn, fSh);
      if (frac <= 0.02) continue;
      st.arrows.coral++; if (frac > 0.98) st.arrows.coralFull++;
      proj(n.x0, n.y0, n.z0, wind, pt);
      E.strokeVectorArrow(pt.x, pt.y, arrowAng(n), 22 * frac, 6.8 * Math.min(1, frac * 1.4), E.bloomColor(), 0.92 * (0.55 + 0.45 * frac));
    }
    c2.globalAlpha = 1; c2.restore();
  }

  /* ───────────────────────── loading ───────────────────────── */
  // organs -> the node records the flora logic expects (one fixed view in flat packs; here normals are made up per organ and turned by the yaw)
  // `salt` keeps the three kinds' hashes apart (leaves 0, flowers 500, fruit 1000). A piece with a heading (`dir`, E2 packs) is laid along
  // it; an E1 organ's heading is its screen angle and its depth part is made up.
  function organNodes(pack, list, salt) {
    const gen = {}; pack.chains.forEach(c => { gen[c.id] = c.gen; });
    const sizes = list.map(o => o.size).filter(v => v > 0).sort((a, b) => a - b), med = sizes.length ? sizes[sizes.length >> 1] : 0;
    return list.map((o, i) => {
      const h = k => E.hash(i, k + salt);
      const dir = Array.isArray(o.dir) && Math.hypot(o.dir[0], o.dir[1]) > 1e-6 ? o.dir : null, ang = dir ? Math.atan2(dir[1], dir[0]) : o.angle;
      const dx = Math.cos(ang), dy = -Math.sin(ang);
      const sgn = h(97) < 0.5 ? -1 : 1, nz = sgn * (0.25 + 0.7 * h(98));
      let nx = dx * 0.65, ny = dy * 0.65 + 0.35;
      const m = Math.hypot(nx, ny, nz); nx /= m; ny /= m;
      return { id: i, layer: o.layer, gen: gen[o.chain] || 8, chain: o.chain, z: o.z, x: o.x, y: o.y, ang, tx: dx, ty: dy, tz: dir ? dir[2] : (h(99) - 0.5) * 0.8, nx, ny, nz: nz / m,
        scale: (0.85 + h(95) * 0.35) * (med && o.size > 0 ? E.clamp(o.size / med, 0.7, 1.4) : 1), flip: h(96) < 0.5 ? 1 : -1, born: o.born, s: o.s };
    });
  }
  // the three lists of pieces of a tree: E1 packs have leaves and flowers; an E2 pack's pieces are `organs.items` (all on the middle plane)
  function organLists(pack) {
    const O = pack.organs, items = pack.meta.species && Array.isArray(O.items) ? O.items : null;
    if (!items) return { leaves: O.leaves, flowers: O.flowers, fruits: [] };
    const rec = o => ({ x: o.x, y: o.y, z: o.z, layer: 0, angle: 0, chain: o.chain, dir: o.dir, born: o.born, s: o.s, size: o.size });
    const by = fn => items.filter(fn).map(rec);
    return { leaves: by(o => o.t === 'leaf'), flowers: by(o => o.t === 'flower' || o.t === 'catkin'), fruits: by(o => o.t === 'fruit') };
  }
  const IDRE = /^[A-Za-z0-9_-]+$/;
  const heroOf = pack => pack.slots.B[pack.slots.B.length - 1];
  const validPack = p => !!(p && p.meta && p.meta.kind === 'full3d' && Array.isArray(p.chains) && p.chains.length && p.fork && p.stages && p.stages.trunk && p.stages.winter &&
    p.tiers && p.tiers.full && p.slots && ['T', 'B', 'W'].every(k => Array.isArray(p.slots[k]) && p.slots[k].length) && p.looks && p.looks[heroOf(p)] && p.organs && p.organs.leaves && p.organs.flowers);
  async function fetchTree(id, fresh) {
    let pack;
    try {
      const r = await fetch(`packs/${id}/tree_data.json` + E.VER, fresh ? { cache: 'no-store' } : undefined);
      if (!r.ok) throw new Error('missing');
      pack = await r.json();
    } catch (e) { return [null, `TREE '${id}' HAS NOT BEEN GENERATED YET`]; }
    if (!validPack(pack)) return [null, `TREE '${id}' IS NOT A COMPLETE 3D PACK`];
    if (MESH_ASK) pack.woodMesh = await fetchMesh(id, pack.chains.length);
    return [pack, ''];
  }
  // Everything that belongs to one tree, made without touching the tree on show: the renderer's context, timing, overlay boxes, flora
  // nodes and the lists the four slots spin through. applyBundle puts it on show.
  function buildBundle(pack, id) {
    pack.base = `packs/${id}/`;
    const own = ownFor(id), year0 = E.buildYear(pack.meta.year), rc = R.makeCtx(pack), timing = compileTiming(pack, rc, year0);
    if (pack.woodMesh) { try { R.meshLoad(pack, rc, pack.woodMesh.json, pack.woodMesh.buf); } catch (e) { R.meshFree(pack); } pack.woodMesh = null; }
    // the two primary limbs with the largest subtree length
    const sub = {}; pack.chains.forEach(c => { sub[c.id] = 0; });
    for (let i = pack.chains.length - 1; i >= 0; i--) { const c = pack.chains[i]; sub[c.id] += rc.dense[i].total; if (c.parent) sub[c.parent] += sub[c.id]; }
    const topLimbs = timing.tm.map((t, i) => (t.primary ? i : -1)).filter(i => i >= 0).sort((a, b) => sub[pack.chains[b].id] - sub[pack.chains[a].id]).slice(0, 2);
    // overlay boxes (stage at yaw 0)
    const px = p => [p[0] * E.W, (1 - p[1]) * E.W], ext = pts => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; pts.forEach(p => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }); return [x0, y0, x1, y1]; };
    const tr = pack.chains.find(c => c.role === 'trunk'), tb = ext(tr.pts3.map(px)), all = [];
    pack.chains.filter(c => c.gen > 1).forEach(c => c.pts3.forEach(p => all.push(px(p))));
    const org = organLists(pack), bb = ext(all);
    const box = list => (list.length ? ext(list.map(o => px([o.x, o.y]))) : bb);
    const lb = box(org.leaves), fb = box(org.flowers.length ? org.flowers : org.fruits);
    const boxes = [[tb[0] - 70, px(tr.pts3[tr.pts3.length - 1])[1] - 30, tb[2] + 70, E.GY + 20], [bb[0] - 18, bb[1] - 18, bb[2] + 18, E.GY + 20],
      [lb[0] - 36, lb[1] - 36, lb[2] + 36, lb[3] + 36], [fb[0] - 34, fb[1] - 34, fb[2] + 34, fb[3] + 34]];
    // barks the slots may spin through: the pack's own wood, then the ring looks in meta.barks that are ok and present
    const hero = heroOf(pack);
    const barks = own ? [] : (Array.isArray(pack.meta.barks) ? pack.meta.barks : []).map(b => (typeof b === 'string' ? { look: b } : b))
      .filter(b => b && (b.look || b.id) && b.ok !== false).map(b => Object.assign({}, b, { look: b.look || b.id })).filter(b => pack.looks[b.look] && b.look !== hero);
    // a library tree has one name through the film: its index entry's binomial (the pack's own species name when the entry has none)
    const idxRow = st.list.find(p => p.id === id), ownBin = own ? String((idxRow && idxRow.binomial) || (pack.meta.species && pack.meta.species.binomial) || '') : '';
    const labels = {}, binom = {};
    labels[id] = String(pack.meta.title || id).toUpperCase();
    labels[hero] = String(pack.meta.title || 'WOOD').toUpperCase(); binom[hero] = (own && ownBin) || pack.meta.binomial || (own ? (pack.meta.own_bark && pack.meta.own_bark.binomial) || (pack.meta.species && pack.meta.species.binomial) || '' : '');
    barks.forEach(b => { labels[b.look] = String(b.title || b.look.replace(/^wood_/, '')).toUpperCase(); binom[b.look] = (own && ownBin) || b.binomial || ''; });
    const lists3 = floraLists(pack, year0, own), year = trimYear(year0, lists3), [Ls, Fs, Rs] = lists3;
    // a set that serves several species names them all in the index: the caption names the tree's own species only (pack meta.species)
    const ownSp = pack.meta.species && pack.meta.species.binomial ? String(pack.meta.species.binomial) : '';
    [...Ls, ...Fs, ...Rs].forEach(k => { labels[k] = FL.sets[k].title.toUpperCase(); const b = FL.sets[k].binomial; binom[k] = own && ownBin ? ownBin : ownSp && b.includes(ownSp) ? ownSp : b; });
    const leafNodes = organNodes(pack, org.leaves, 0), flowerNodes = organNodes(pack, org.flowers, 500), fruitNodes = organNodes(pack, org.fruits, 1000);
    // the height mark: left of the crown, ground to the top of the wood
    const species = pack.meta.species || null;
    let hm = null;
    if (species && species.height_m > 0) {
      let x0 = 1, y1 = 0;
      pack.chains.forEach(c => c.pts3.forEach(p => { x0 = Math.min(x0, p[0]); y1 = Math.max(y1, p[1]); }));
      hm = { x: x0 - 0.045, y0: 1 - E.GY / E.W, y1, m: +species.height_m };
    }
    // where the birds perch on this tree and when (a pure function of the tree, planned once)
    // the birds' size: each one's length in cm over the tree's height in metres (the pack's own, else the index row's, else 5 m taken) times
    // the tree's drawn height
    let hY0 = 1 - E.GY / E.W, hY1 = 0;
    pack.chains.forEach(c => c.pts3.forEach(p => { hY1 = Math.max(hY1, p[1]); }));
    const row = st.list.find(p => p.id === id), heightM = species && species.height_m > 0 ? +species.height_m : row && row.height_m > 0 ? +row.height_m : 0;
    const brackets = [];                         // the audition brackets this tree draws while the birds sing (not the ones a viewer holds)
    if (year.aud && year.aud.leaf) brackets.push({ f: year.aud.leaf, box: boxes[2] });
    if (year.aud && year.aud.flower && year.flower) brackets.push({ f: year.aud.flower, box: boxes[3] });
    brackets.push({ f: [2200, 2310], box: boxes[1] });
    const birds = BD.on ? Birds3D.plan({ chains: pack.chains, fork: pack.fork, leaves: leafNodes, flowers: flowerNodes.concat(fruitNodes) }, BD.D,
      { yawAt: yawPath, zoomAt: E.pushIn, flower: (q => (q ? q.point : null))(lastFlowerPoint(pack, timing.tm)), brackets }, { heightM, heightU: hY1 - hY0, scale: BD.scale }) : null;
    const setIds = year.legacy ? [] : [...new Set([Ls[0], Fs[0], Rs[0]])].filter(s => s && FL.sets[s]);
    pack.agePx = (hY1 - hY0) * E.W / (100 * (heightM || 5));   // stage px of one centimetre of the tree (5 m taken when no height is known), for the ages' diameter caption
    const speciesN = species && ownBin ? Object.assign({}, species, { binomial: ownBin }) : species;
    return { id, pack, rc, year, species: speciesN, hm, timing: timing.tm, winterIdx: timing.winterIdx, topLimbs, boxes, hero, birds, setIds, own: own ? ownSchedule(pack, timing.tm) : null,
      lists: { B: [hero, ...barks.map(b => b.look)], L: Ls, F: Fs, R: Rs, labels, binom },
      leafNodes, flowerNodes, fruitNodes, brackets };
  }
  // the control hint under the layers and the reset tooltip: a library tree has no spinning candidates to hold or to reset
  function setHint(own) { const rb = document.getElementById('resetBtn'); if (rb) rb.title = own ? 'Reset axis and timeline (R)' : 'Reset chimera, axis and timeline (R)'; const h = document.querySelector('.hint'); if (h) h.textContent = (own ? '' : 'HOLD 1–4 TO SPIN, RELEASE TO LOCK · ') + 'DRAG THE TREE TO TURN IT · DOUBLE-CLICK OR R RESETS'; }
  // Puts a bundle on show. `fresh`: the slots go back to the tree's own defaults (a new tree); the caller then rebuilds the flora nodes.
  function applyBundle(b, fresh) {
    P = b.pack; st.packId = b.id; st.own = b.own; R.useCtx(b.rc); st.birdPlan = b.birds; st.brackets = b.brackets; st.boxes = b.boxes;
    st.year = b.year; E.setYear(b.year); st.hm = b.hm; E.setSpecies(b.species, b.own ? b.year : null);
    setHint(!!b.own);
    st.pieceK = b.hm ? (b.hm.y1 - b.hm.y0) * E.W / (100 * b.hm.m) : 0;   // stage px of one centimetre of a piece
    st.timing = b.timing; st.winterIdx = b.winterIdx; st.topLimbs = b.topLimbs;
    st.held = [null, null]; st.bound = [null, null];
    st.hand = null;
    E.setT({ leaf_nodes: b.leafNodes, flower_nodes: b.flowerNodes, fruit_nodes: b.fruitNodes, meta: { single_species: true } });
    E.setBoxes(...b.boxes);
    E.setLists(Object.assign({ fresh: !!fresh }, b.lists));
    E.setTree(b.id);
    prefetchSets('cur', b.setIds); FL.pre.next = [];
  }

  /* ───────────────────────── the library and the tree on show ───────────────────────── */
  // Interface (also on window.__HDR): trees(), setTree(id, {pin, now}), pinTree(on), getState().tree = {id, loop, pinned, next}, and a
  // 'hdr:tree' event on window with that same object whenever the tree on show or the pin changes.
  // Unless pinned, the film moves to the next offered tree at each forward wrap of the loop. That tree is fetched and its first ring
  // loaded during the ending, once the wood is no longer drawn (frame 2480 on); the swap happens at frame 0 only if it is ready.
  const sm = { id: null, bundle: null, state: 'idle', token: 0 };    // the preload of the tree that comes next
  const wait = [];                                                    // promises of setTree calls not yet shown
  async function refreshIndex() {
    const qs = new URLSearchParams(location.search), q = qs.get('index') || qs.get('packs');
    const url = q && /^[A-Za-z0-9_\/.\-]+\.json$/.test(q) ? q : 'packs/index.json';
    let idx = null;
    try { const r = await fetch(url + E.VER, { cache: 'no-store' }); idx = r.ok ? await r.json() : null; } catch (e) { idx = null; }
    const entries = ((idx && idx.packs) || []).filter(p => p && p.offered && p.kind === 'full3d' && typeof p.id === 'string' && IDRE.test(p.id));
    // a listed pack counts as offered only when its tree_data.json loads
    await Promise.all(entries.map(async p => { if (!st.good.has(p.id) && (await fetchTree(p.id, true))[0]) st.good.add(p.id); }));
    st.list = entries.filter(p => st.good.has(p.id));
    st.bad.clear();
  }
  function successor(id) {
    const L = st.list;
    if (L.length < 2) return null;
    const i = L.findIndex(p => p.id === id);
    for (let k = 1; k <= L.length; k++) {
      const c = L[(i + k + L.length) % L.length].id;
      if (c !== id && !st.bad.has(c)) return c;
    }
    return null;
  }
  const targetId = () => (st.want ? (st.want !== st.packId ? st.want : null) : (st.pinned ? null : successor(st.packId)));
  const treeState = () => ({ id: st.packId, loop: st.loop, pinned: st.pinned, next: st.want || (st.pinned ? st.packId : (successor(st.packId) || st.packId)) });
  const emitTree = () => window.dispatchEvent(new CustomEvent('hdr:tree', { detail: treeState() }));
  function settleWaiters() {
    for (let i = wait.length - 1; i >= 0; i--) if (wait[i].id === st.packId || wait[i].id !== st.want) { const w = wait.splice(i, 1)[0]; w.res(w.id === st.packId); }
  }
  function cancelPreload() {
    sm.token++;
    if (sm.bundle) R.disposePack(sm.bundle.pack);
    sm.id = null; sm.bundle = null; sm.state = 'idle'; FL.pre.next = [];
  }
  function startPreload(id) {
    const my = ++sm.token;
    sm.id = id; sm.state = 'loading'; sm.bundle = null;
    (async () => {
      const [pack, err] = await fetchTree(id, true);
      if (sm.token !== my) return;
      if (err) { sm.state = 'failed'; return; }
      const b = buildBundle(pack, id);
      sm.bundle = b; prefetchSets('next', b.setIds);
      R.slotFor(heroOf(P));                                   // the ring the current tree starts on stays the youngest, the winter ring goes first
      await R.ensure(b.hero, [b.hero], R.tier, b.rc);
      if (sm.token !== my) return;
      sm.state = R.slots.some(q => q.pack === pack && q.look === b.hero && q.state === 'ready') ? 'ready' : 'failed';
    })().catch(() => { if (sm.token === my) sm.state = 'failed'; });
  }
  // called every frame: during the ending the next tree is fetched and its first ring loaded
  function seamTick(f) {
    if (st.switching) return;
    if (f >= 2440 && st.idxLoop !== st.loop) { st.idxLoop = st.loop; refreshIndex().catch(() => {}); }
    if (f < 2470) { if (sm.state !== 'idle') cancelPreload(); return; }
    if (f < 2480) return;
    const t = targetId();
    if (!t) { if (sm.state !== 'idle') cancelPreload(); return; }
    if (sm.id !== t) { if (sm.state !== 'idle') cancelPreload(); startPreload(t); return; }
    if (sm.state === 'failed') {                               // not complete: leave it out and take the one after it
      if (st.want === t) { st.want = null; settleWaiters(); } else st.bad.add(t);
      cancelPreload();
    }
  }
  // the loop's forward wrap: the next tree goes on show if it is ready, otherwise the same tree plays again
  function onSeam() {
    st.loop++;
    const t = targetId();
    if (t && sm.id === t && sm.state === 'ready' && sm.bundle) {
      const b = sm.bundle, old = P;
      sm.id = null; sm.bundle = null; sm.state = 'idle'; sm.token++;
      applyBundle(b, true);
      R.disposePack(old);
      E.buildFloraNodes();
      gst.key = '';
      if (st.want === b.id) st.want = null;
      settleWaiters(); emitTree();
    } else if (sm.state !== 'idle') cancelPreload();
  }
  // swap at once (paused, or asked for): the film stays on its frame
  async function swapNow(id) {
    const ld = document.getElementById('loading');
    st.switching = true;
    try {
      const [pack, err] = await fetchTree(id, true);
      if (err) { st.good.delete(id); st.list = st.list.filter(p => p.id !== id); if (st.want === id) st.want = null; settleWaiters(); return false; }
      E.S.ready = false; ld.textContent = 'LOADING TREE…'; ld.classList.remove('done');
      cancelPreload();
      const b = buildBundle(pack, id), old = P;
      applyBundle(b, true);
      R.disposePack(old);
      E.buildFloraNodes();
      gst.key = '';
      const f = E.S.frame < 0 ? 0 : E.S.frame, look = f >= 2480 ? heroOf(P) : lookFor(f);
      if (look) await R.ensure(look, [look]);
      if (R.error) { ld.textContent = 'THE 3D TREE FAILED TO LOAD'; return false; }
      st.loop++;
      if (st.want === id) st.want = null;
      E.S.ready = true; ld.classList.add('done'); E.S.dirty = true;
      settleWaiters(); emitTree();
      return true;
    } finally { st.switching = false; }
  }
  let swapChain = Promise.resolve();
  function setTree(id, o) {
    o = o || {};
    if (typeof id !== 'string' || !st.list.some(p => p.id === id)) return Promise.resolve(false);
    const pinChanged = o.pin !== undefined && !!o.pin !== st.pinned;
    if (o.pin !== undefined) st.pinned = !!o.pin;
    const now = o.now === undefined ? !E.S.playing : !!o.now;
    if (id === st.packId) {
      st.want = null; if (sm.state !== 'idle') cancelPreload(); settleWaiters();
      if (pinChanged) emitTree();
      return Promise.resolve(true);
    }
    if (now) {
      st.want = null;
      const run = swapChain.then(() => (id === st.packId ? true : swapNow(id)));
      swapChain = run.catch(() => {});
      return run;
    }
    st.want = id;
    settleWaiters();
    if (pinChanged) emitTree();
    return new Promise(res => { wait.push({ id, res }); });
  }
  function pinTree(on) {
    const v = !!on;
    if (v !== st.pinned) { st.pinned = v; if (sm.state !== 'idle' && targetId() !== sm.id) cancelPreload(); emitTree(); }
    return treeState();
  }

  async function boot(env) {
    E = env; cv = E.cv; ctx = E.ctx;
    st.pinned = new URLSearchParams(location.search).get('pin') === '1';
    const stage = document.getElementById('stage');
    glcv = document.createElement('canvas'); glcv.id = 'gl'; glcv.width = glcv.height = cv.width; glcv.setAttribute('aria-hidden', 'true');
    stage.insertBefore(glcv, cv); stage.classList.add('s3d');
    try { R = Tree3D.create(glcv); } catch (e) { return 'THIS BROWSER CANNOT DRAW THE 3D TREE: ' + String(e.message || e).slice(0, 80); }
    try { await loadFloraIndex(); } catch (e) { return 'FLORA SETS ARE MISSING'; }
    { try { await loadHits(); } catch (e) { return 'THE SOUNDTRACK HIT LIST IS MISSING'; } }
    // the birds: index, score and the two atlases, once for every tree; a failure leaves the film as it was
    if (E.BIRDS) {
      BD.want = true; BD.busy = true; BD.mix = E.BIRDS;
      const bs = parseFloat(new URLSearchParams(location.search).get('birdscale'));
      BD.scale = bs > 0 ? Math.min(8, bs) : 1;
      BD.loupe = new URLSearchParams(location.search).get('loupe') !== '0';
      try { BD.D = await Birds3D.load(R, 'birds/', E.VER); BD.on = true; } catch (e) { BD.err = String(e && e.message || e); BD.on = false; BD.mix = ''; }
      BD.busy = false;
    }
    await refreshIndex();
    // the address names the tree to start on; an unknown or incomplete one falls back to demo3d
    let id = st.good.has(E.PACK) || !st.list.length ? E.PACK : 'demo3d', [pack, err] = await fetchTree(id);
    if (err && id !== 'demo3d') { id = 'demo3d'; [pack, err] = await fetchTree(id); }
    if (err) return err;
    R.tier = cv.getBoundingClientRect().width < 500 && pack.tiers.small ? 'small' : 'full';
    R.budget = R.tier === 'small' ? 94e6 : 262e6;
    applyBundle(buildBundle(pack, id), false);
    buildUI();
    // first look resident before the film opens
    await R.ensure(lookFor(0), [lookFor(0)]);
    if (R.error) return 'THE 3D TREE FAILED TO LOAD: ' + R.error.slice(0, 80);
    return '';
  }

  /* ───────────────────────── page glue ───────────────────────── */
  function setMode(name) {
    if (!(name in Tree3D.MODES)) return st.mode;
    st.mode = name; E.S.dirty = true;
    return st.mode;
  }
  function buildUI() {
    document.body.classList.add('v3d');
    // the four slots keep their names; the tree block mounts itself from picker3d.js
    setHint(!!st.own);
    const cap = document.querySelector('.cast'); if (cap) cap.hidden = true;
    cv.addEventListener('pointerdown', e => { st.drag = true; st.lastX = e.clientX; cv.setPointerCapture(e.pointerId); e.preventDefault(); });
    cv.addEventListener('pointermove', e => {
      if (!st.drag) return;
      const r = cv.getBoundingClientRect();
      st.user += (e.clientX - st.lastX) / r.width * 270; st.lastX = e.clientX; E.S.dirty = true;
    });
    const up = () => { if (st.drag) { st.drag = false; st.user = wrap180(st.user); } };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.style.cursor = 'grab';
  }
  // eases the drag offset back to the film's own path after release; returns true while it moves
  function step(dt) {
    const hm = st.hand && performance.now() - st.hand.t0 < HAND_MS + 40;
    if (hm) E.S.dirty = true;
    if (st.drag || st.user === 0) return !!hm;
    st.user *= Math.exp(-dt / 0.45);
    if (Math.abs(st.user) < 0.05) st.user = 0;
    E.S.dirty = true;
    return true;
  }
  const api = {
    boot, render, step, viewNode, birdsState, birdsPlan, sprite, releaseNode, rowCode, audition, hangs, lastFlowerIndex, atRelease, tremble, guideParts, lastRel, gustCam, lensInfo,
    // the chains of the crown whose line has begun at frame f (a generation appearing)
    started: f => st.timing.reduce((a, t) => a + (t.role !== 'trunk' && f >= t.startF ? 1 : 0), 0),
    treeId: () => st.packId, marksOn: () => st.marks,
    // read-only facts for the rules print (rules3d.js). arrivals(): the frame each part of the tree on show arrives, by the film's own timing:
    // a[i], b[i] for chain i (a tree that auditions: the window of its line; any other tree: the hit that brings its wood, a trunk chain from the
    // first hit that covers it to the one that completes it), leaves[i], flowers[i] the frame piece i of the lists the film draws arrives.
    arrivals() {
      const S = st.own, tm = st.timing, fl = E.activeFlora(E.chimName(1));
      if (!tm || !fl) return null;
      const a = [], b = [];
      tm.forEach((t, i) => {
        if (!S) { a.push(t.startF); b.push(t.endF); return; }
        if (t.role === 'trunk') {
          const N = S.th.length, k0 = Math.min(N, Math.floor(S.acc[i] / S.L * N) + 1), k1 = Math.max(k0, Math.min(N, Math.ceil((S.acc[i] + t.len) / S.L * N - 1e-9)));
          a.push(S.th[k0 - 1]); b.push(S.th[k1 - 1]);
        } else { a.push(S.ownF[i]); b.push(S.ownF[i]); }
      });
      let ymax = 0;
      for (const c of P.chains) for (const p of c.pts3) if (p[1] > ymax) ymax = p[1];
      for (const n of (fl.leafNodes || [])) if (n.y0 > ymax) ymax = n.y0;
      for (const n of (fl.flowerNodes || [])) if (n.y0 > ymax) ymax = n.y0;
      return { id: st.packId, own: !!S, a, b, len: tm.map(t => t.len), top: (1 - ymax) * E.W, leaves: (fl.leafNodes || []).map(n => n.growF), flowers: (fl.flowerNodes || []).map(n => (n.ownF !== undefined ? n.ownF : rvArr('flower', n))), pop: 14 };
    },
    // what else stands on the stage and when, stage px (1024 wide, y down): {cl, f0, f1, r} an inset with its label for the layout class cl
    // ('a' wide, 'b' narrow; '*' both) over the frames [f0, f1), r = [x0, y0, x1, y1] as planned for the class's nominal stage. An inset also
    // gives c, its square's centre, and lab, its label's length in characters: on a stage of another width the square is another share of
    // the stage and the label, set in css px, another size (Birds3D.layoutOf).
    insetPlans() {
      const out = [], bp = st.birdPlan, fl = E.activeFlora(E.chimName(1));
      if (bp && bp.loupes) for (const e of bp.loupes) for (const cl of ['a', 'b']) if (e.slots && e.slots[cl]) out.push({ cl, f0: e.a0, f1: e.b1, r: e.slots[cl].rect.slice(), c: [e.slots[cl].cx, e.slots[cl].cy], lab: e.name.length + 5 });
      for (const it of revealPlan(fl)) for (const cl of ['a', 'b']) if (it.win && it.win[cl] && it.slots[cl]) out.push({ cl, f0: it.win[cl][0], f1: it.win[cl][1], r: it.slots[cl].rect.slice(), c: [it.slots[cl].cx, it.slots[cl].cy], lab: it.name.length + 5 });
      for (const q of st.brackets || []) if (q.box) out.push({ cl: '*', f0: q.f[0], f1: q.f[1], r: q.box.slice() });
      // the trunk's and the branches' brackets (the audition windows of the first two stages)
      if (st.boxes) out.push({ cl: '*', f0: 80, f1: 168, r: st.boxes[0].slice() }, { cl: '*', f0: 320, f1: 480, r: st.boxes[1].slice() });
      return out;
    },
    // where the small source bracket and the leader of each inset can reach, by the plans alone (no frame is drawn): {cl, kind, f0, f1, top, cy}, stage px,
    // y down. top: the highest edge the bracket can take (the bird's bracket over every perch of the tree at every turn, a reveal's over the piece it
    // follows); cy: the square's centre height. The leader runs between the two, so nothing of it stands above the smaller of top and cy.
    sourceMarks() {
      const out = [], bp = st.birdPlan, fl = E.activeFlora(E.chimName(1)), W = E.W;
      if (bp && bp.loupes) for (const e of bp.loupes) {
        const Ls = bp.len[e.id]; let ym = Infinity;
        for (const c of bp.cands) { R.toCam([c.x, c.y, c.z], 0, 0, bcp); ym = Math.min(ym, (1 - (bcp[1] + Birds3D.BODY_Y * Ls)) * W); }
        for (const cl of ['a', 'b']) if (e.slots && e.slots[cl]) out.push({ cl, kind: 'bird', f0: e.a0, f1: e.b1, top: ym - 0.9 * Ls * W * 1.05 - 4, cy: e.slots[cl].cy });
      }
      for (const it of revealPlan(fl)) for (const cl of ['a', 'b']) if (it.win && it.win[cl] && it.slots[cl]) out.push({ cl, kind: it.kind, f0: it.win[cl][0], f1: it.win[cl][1], top: (1 - it.y) * W - 64 - 4, cy: it.slots[cl].cy });
      return out;
    },
    // ?audition=age: the step of the cut the frame is in ('T3', 'B12'; '' elsewhere) and the caption's diameter of the trunk (or of the largest limb) in cm
    ageKey: f => { const ag = ageAt(f); return ag ? (ag.trunk ? 'T' : 'B') + ag.i : ''; },
    ageLabel: f => {
      const ag = ageAt(f); if (!ag || !P.agePx) return '';
      const ci = ag.trunk ? st.timing.findIndex(t => t.role === 'trunk') : st.topLimbs[0], cm = R.dense[ci].w[0] * ag.rs * E.W / P.agePx;
      return '⌀ ' + (cm < 10 ? cm.toFixed(1) : Math.round(cm)) + ' CM';
    },
    // every look and set of the audition passage the frame is in is resident: playback waits for this after a seek, so no hit is missed
    passageReady: f => {
      if (!st.year.legacy || f >= 2480) return true;
      const sets = f >= 480 && f < 800 ? audition(0).concat(audition(1)) : f >= 800 && f < 1100 ? audition(1) : [];
      // every ring of the passage where the frame can keep them all; where it cannot, the pair the frame shows (the film must never wait for what cannot come)
      const keep = fitRings(keepRings(f)), pr = passRings(f), need = pr.every(id => keep.includes(id)) ? pr : ringsFor(f);
      return need.every(id => R.slotFor(id)) && sets.every(id => FL.gpu.some(q => q && q.id === id && q.state === 'ready'));
    },
    trees: () => st.list.map(p => Object.assign({}, p)), setTree, pinTree, treeState,
    // test and export aid: measuring marks, arrows, axis dot and corner brackets on the 2D layer on or off (guide lines and ground line stay)
    setMarks(on) { st.marks = on === undefined ? true : !!on; E.S.dirty = true; return st.marks; },
    // the inset of a singing bird on or off (on by default; ?loupe=0 starts it off)
    setLoupe(on) { BD.loupe = on === undefined ? true : !!on; E.S.dirty = true; return BD.loupe; },
    // test aid: the reveal loupe's plan for the tree on show: per stage the piece chosen, its frames (wide stage a, narrow stage b) and its places
    reveals(raw) {
      if (raw) return { P: st.birdPlan, rs: BD.rs, zoom: st.zoom };          // the bird plan and the birds' states of the frame on show, for a test that runs the loupe code in the page
      const fl = E.activeFlora(E.chimName(1));
      return revealPlan(fl).map(it => ({ kind: it.kind, name: it.name, piece: it.node.i, arrives: it.arr, firstHit: it.first, lastBatch: it.last, in: it.a0, out: it.b1, win: it.win, slots: { a: it.slots.a && { x: Math.round(it.slots.a.x0), y: Math.round(it.slots.a.y0), cost: +it.slots.a.cost.toFixed(3) }, b: it.slots.b && { x: Math.round(it.slots.b.x0), y: Math.round(it.slots.b.y0), cost: +it.slots.b.cost.toFixed(3) } },
        batch: it.batch, eligible: it.eligible, tier: it.tier, hid: it.hid, hidw: it.hidw, front: it.front, behind: it.behind, facing: it.facing, z: it.z, x: it.x, y: it.y }));
    },
    // The bark tier of the page ('full' | 'small'), changed after load: the rings of the old tier are freed and the film's own look and the winter
    // look come in at the new one (full costs about 85 MB more than small for each of them). Returns the tier now in use.
    setTier(t) {
      if ((t !== 'full' && t !== 'small') || !P || !P.tiers || !P.tiers[t]) return R.tier;
      R.tier = t; R.budget = t === 'small' ? 94e6 : 262e6; R.dispose(); st.held = [null, null]; E.S.dirty = true;
      return R.tier;
    },
    // A mode for an export, which goes once through the film from frame 0 to 2559 and plays nothing: o.samples sets the sample count of the
    // picture's own framebuffer (0 = one sample), o.tier the bark tier. While it is on, a ring or flora set is freed when its last frame
    // has passed and the loop's tail is not loaded for a next lap. Off restores the samples and the tier; the film then loads what it wants.
    exportMode(on, o) {
      if (on) {
        if (st.ex) return true;
        o = o || {}; st.ex = { tier: R.tier, samples: R.samples() };
        if (o.samples !== undefined) R.setSamples(o.samples);
        if (o.tier) api.setTier(o.tier);
      } else if (st.ex) {
        const e = st.ex; st.ex = null;
        R.setSamples(e.samples);
        if (R.tier !== e.tier) api.setTier(e.tier);
        prefetchSets('cur', FL.pre.cur); E.S.dirty = true;
      }
      return !!st.ex;
    },
    addBark(id, from) {                    // test aid: a second bark that reuses another ring's files
      P.looks[id] = P.looks[from]; E.SP.B.push(id); E.LABEL3[id] = id.toUpperCase(); E.syncUI(); E.S.dirty = true;
    },
    setYaw(d) { st.yawAbs = d === null || d === undefined ? null : +d; E.S.dirty = true; },
    // ?wood=mesh: the thick wood drawn from the light mesh while the whole tree stands; setWoodMesh(false) goes back to ribbons on a page that asked for it
    setWoodMesh(on) { meshOn = !!on && MESH_ASK; E.S.dirty = true; return meshOn; },
    meshWhole(f) { return frameModel(f).whole; },
    // is the tree on show on its own schedule (every tree but demo3d); the frame at which each piece of a kind (0 leaf, 1 flower) arrives, by the hit of its batch
    // (raws: the pieces as the flora logic reads them, with the chain that bears each and its place along it)
    own() { return !!st.own; },
    // guide pixels over wood at frame f (a library tree, frames before 172): the lines are drawn alone and counted against the 3D canvas; clip(false) gives the drawing as it was before the guide was kept off the bark
    lineOverBark(f) { if (!st.own || f >= 172) return 0; const k = st.lastF; st.probe = true; st.overBark = 0; try { render(f, f); } finally { st.probe = false; st.lastF = k; } return st.overBark; },
    clip(on) { st.clip = !!on; E.S.dirty = true; },
    // does a loose piece of this kind in this row code (set of the list) have a true size now: the caller then passes the node's own size
    looseSized: looseRow,   // does a loose piece of this kind in this row code have a true size: the caller then passes the node's own size
    // measurement aid: the pieces of an organ kind (0 leaf, 1 flower, 2 fruit) in the sprite list of the last drawing: how many hang on the tree
    // (rows 1-5), fall (the loose row, in the air) or lie (the loose row, landed), and their drawn size in canvas px (the size the sprite is given)
    sprStats(kind) {
      const o = { hang: 0, fall: 0, land: 0, sizes: [], objs: [], total: 0, pieceK: st.pieceK, W: E.W, cv: cv.width };
      for (const q of st.spr) {
        const g = Math.floor(q[0] / 36), id = FL.gpu[g] && FL.gpu[g].id, set = id && FL.sets[id];
        if (!set || set.slot !== kind) continue;
        const r = Math.floor((q[0] % 36) / 6) + 1, c = q[0] % 6, px = q[7] / E.W * cv.width;
        const loose = set.loose_cols ? set.loose_cols.includes(c) : set.loose_row === r - 1;
        o.total++; o.sizes.push(+px.toFixed(1));
        if (loose) { const e = looseExt(set, r, c) || set.cell; o.objs.push(+(px * e / set.cell).toFixed(2)); }
        if (loose && q[16]) o.land++; else if (loose) o.fall++; else o.hang++;
      }
      o.sizes.sort((u, v) => u - v);
      o.objs.sort((u, v) => u - v); o.objMed = o.objs[o.objs.length >> 1] || 0; delete o.objs;
      o.min = o.sizes[0] || 0; o.med = o.sizes[o.sizes.length >> 1] || 0; o.max = o.sizes[o.sizes.length - 1] || 0; delete o.sizes;
      return o;
    },
    // rel: the frame each piece lets go; a piece never arrives later than 14 frames (its pop) before that, on the last hit that allows it
    ownFrames(kind, raws, rel) {
      const Y = st.year, S = st.own, span = kind === 0 ? (Y.legacy ? [640, 800] : Y.leaf.on) : (Y.legacy ? [960, 1079] : Y.flower.on), hits = passHits(span[0], span[1]);
      const rk = o => (S.byId[o.chain] === undefined ? -1 : S.byId[o.chain]);
      const order = raws.map((_, i) => i).sort((a, b) => rk(raws[a]) - rk(raws[b]) || (raws[a].s || 0) - (raws[b].s || 0) || a - b), out = new Array(raws.length);
      order.forEach((i, pos) => {
        const h = hits[Math.floor(pos * hits.length / raws.length)];
        if (!rel || h + 14 <= rel[i]) { out[i] = h; return; }
        let k = hits.length - 1;
        while (k > 0 && hits[k] + 14 > rel[i]) k--;
        out[i] = hits[k];
      });
      return out;
    },
    ownHits(a, b) { return passHits(a, b); },
    ownState() { return st.own ? { th: st.own.th, bh: st.own.bh, ownF: st.own.ownF.slice(), rank: st.own.rank.slice(), L: st.own.L, acc: st.own.acc.slice(), len: st.timing.map(t => t.len), role: st.timing.map(t => t.role) } : null; },
    setWindow(x0, y0, w) { st.win = x0 === null || x0 === undefined ? null : [x0, y0, w, w]; E.S.dirty = true; },
    // measurement aid: which organ kinds are drawn, [leaf, flower, fruit] as 0/1 (null: all)
    setKinds(m) { st.kinds = m ? m.map(v => !!v) : null; E.S.dirty = true; return st.kinds; },
    // the visitor's lens (controls3d.js): on or off, the aperture, the focus put on a place pointed at or given back to the film's own rule
    lensSet, lensSetN, lensFocusAt, lensFocusFilm, lensPick, lensState,
    // setSun(azimuth°, elevation°, strength, leaves): the wood follows at once. `leaves` is the weight, 0 to 1 (true: 1), of the movable sun on the leaf, flower and fruit
    // pieces: 1 they are lit by it (their own facing, and the crown as one form), 0 or false they keep the film's fixed light, between the two a mix
    setMode, setSun(az, el, k, leaves) {
      st.sun = [+az, +el, k === undefined ? st.sun[2] : +k];
      if (leaves !== undefined) { const w = leaves === true ? 1 : Math.max(0, Math.min(1, +leaves || 0)), a = st.sun[0] * RAD, e = st.sun[1] * RAD; st.sunW = w; st.sunL = w > 0 ? [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)] : null; }
      E.S.dirty = true; return st.sun.slice();
    },
    resetView() { st.user = 0; st.yawAbs = null; },
    // Resolves true once a frame has been drawn with nothing missing (false after 30 s). The frame is drawn again each round, so
    // what it needs is known from that frame, not from an earlier one.
    async settled() {
      const t0 = performance.now(), raf = () => new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
      for (;;) {
        E.S.dirty = true; await raf();
        await Promise.all(R.slots.map(q => q.promise));
        if (!st.pendingList.length && !FL.busy && !BD.busy) return true;
        if (performance.now() - t0 > 30000) return false;
        await new Promise(res => setTimeout(res, 30));
      }
    },
    get pendingList() { return st.pendingList.slice(); },
    // test aid: draw the given looks on the trunk and the crown whatever the frame says (null clears); tier 'full' | 'small' | null
    forceRings(t, b, tier) { st.force = t ? [t, b || t] : null; st.forceTier = tier || null; st.held = [null, null]; R.slots.map(q => q.look).forEach(id => R.drop(id)); E.S.dirty = true; },
    // the looks drawn on the trunk and on the crown in the last frame
    get bound() { return st.bound.slice(); },
    barkAt,
    viewState() { return { yaw: +st.yaw.toFixed(3), yawAbs: st.yawAbs === null ? null : +st.yawAbs.toFixed(3), userYaw: +st.user.toFixed(3), mode: st.mode, pitch: +st.pitch.toFixed(3) }; },
    snapshot(size) { return R.read(size || glcv.width); },
    get info() {
      const sl = R.slots.filter(s => s.state === 'ready');
      return { yaw: +st.yaw.toFixed(3), pitch: +st.pitch.toFixed(3), mode: st.mode, sun: st.sun.slice(), tier: R.tier, look: st.lookNow, pending: st.pending, error: R.error || '',
        slots: R.slots.map(s => ({ look: s.look, state: s.state, ms: Math.round(s.ms || 0), mb: +((s.bytes || 0) / 1048576).toFixed(1) })), texMB: +(sl.reduce((a, s) => a + s.bytes, 0) / 1048576).toFixed(1),
        atlasMB: +(R.floraBytes() / 1048576).toFixed(1), birdsMB: +((BD.D ? BD.D.bytes : 0) / 1048576).toFixed(1), residentMB: +((R.residentBytes() + R.floraBytes()) / 1048576).toFixed(1), packs: [...new Set(R.slots.map(q => q.pack && q.pack.meta && q.pack.meta.title))].filter(Boolean), arrows: st.arrows, nSpr: st.nSpr, sets: FL.gpu.map(q => q ? q.id + ':' + q.state : '-'), setLoads: FL.loads, tree: st.packId, frameMs: R.stats.frameMs, quads: R.stats.quads, sprites: R.stats.sprites, userYaw: +st.user.toFixed(2), pieceK: +(st.pieceK || 0).toFixed(4),
        woodMesh: { asked: MESH_ASK, on: meshOn, loaded: !!R.meshOf(P), used: !!st.meshUsed, windK: st.windK, tris: R.stats.meshTris || 0, bytes: R.meshBytes() } };
    },
    yawPath,
    get lookFor() { return lookFor; },
    get glCanvas() { return glcv; },
  };
  return api;
})();
