/* HUNDRED-DAY RED · 百日紅 — 2,560-frame loop, 90 BPM, 60 fps.
   True 3-plane parallax architecture (BG / MID / FG):
   - Tree limbs separated across BG / MID / FG native-RGBA bark plates
   - Crisp uniform-width (1.5-unit) vector growth & bloom arrows
   - Individually placed, grown, turned & fallen leaf sprigs and flower clusters on BG / MID / FG
   - Weathered/dying winter tree audition (W1–W4) before draining back to the line drawing
   - Continuous autonomous studio camera parallax + C1-continuous z-weighted lean (zero z-crossing jump) */
(() => {
'use strict';

/* ───────────────────────── constants ───────────────────────── */
const W = 1024, FRAMES = 2560, BAR = 160, FPS = 60, DUR = FRAMES / FPS;
const C = { bg: '#101112', ink: '#eeeae4', cyan: '#5bd4ff', coral: '#ff5a52', hair: '#383234' };
const LW = 1.5;                       // uniform vector stroke width for every guide & arrow (1024-space)
// The rule of both films: the guide drawing of a part (its line and marks, the arrow of a site) has reached zero opacity before that part's
// photographic texture begins to appear. A guide that waits for the beat of its texture (the trunk's at 80, the crown's at 320) fades over
// GUIDE_FADE frames and is gone 2 frames before the beat (GUIDE_PRE ahead of it the fade begins); a site's arrow retracts over ARROW_OUT
// frames and is gone one frame before its piece shows. At the ending the whole tree (wood, pieces, ground line, caption) dissolves from TREE_OUT
// while the last piece falls and is gone at TEXTURE_OUT; the piece becomes the seed dot at 2400, which stands alone to the end (no guide returns).
const GUIDE_PRE = 10, GUIDE_FADE = 8, ARROW_OUT = 15, TREE_OUT = 2300, TEXTURE_OUT = 2392;
const beatAlpha = (f, beat) => 1 - sm((f - (beat - GUIDE_PRE)) / GUIDE_FADE);
// the frame at which the tree's last piece lets go (it lands on the seed dot at 2400): 2280; with ?gust=cam, when the camera's focus is back on the tree (film3d.js)
const lastRel = () => (typeof F3 !== 'undefined' && F3 && F3.lastRel ? F3.lastRel() : 2280);
const textureOutAlpha = f => (f < TREE_OUT ? 1 : 1 - sm((f - TREE_OUT) / (TEXTURE_OUT - TREE_OUT)));
const guideAlphaFlat = (f, trunk) => (f >= TREE_OUT ? 0 : beatAlpha(f, trunk ? 80 : 320));
// the seed dot: the trunk's guide until its texture, and from the end the last piece landed
const dotAlpha = f => (f >= TEXTURE_OUT ? sm((f - TEXTURE_OUT) / 8) : beatAlpha(f, 80));
// the ground line and the caption row come in over the first 30 frames and leave with the tree
const frameInOut = f => (f < TREE_OUT ? sm(Math.min(1, f / 30)) : 1 - sm(Math.min(1, (f - TREE_OUT) / (TEXTURE_OUT - TREE_OUT))));
// Fraction of the arrow of a leaf (kind 0) or a flower (kind 1) site that is out at frame f. The arrows go by kind: every arrow of a kind has
// retracted before the first piece of that kind in the tree's year shows (`onset`: the earliest growF / showF of the kind), staggered over a
// dozen frames so it reads as a sweep; the sites then stand bare until their pieces arrive. The arrows' start is moved earlier, inside the bare
// wood before them (from frame 330, the branches' texture), when their window before the onset would otherwise be shorter than a second at full opacity.
const ARROW_HOLD = 60, ARROW_EXT = [26, 24], ARROW_STAGGER = 12;
function kindOnset(flora, kind) {
  const key = kind === 0 ? 'leafOnset' : 'flowerOnset';
  if (flora[key] === undefined) {
    let m = Infinity;
    for (const n of (kind === 0 ? flora.leafNodes : flora.flowerNodes)) m = Math.min(m, kind === 0 ? n.growF : n.showF);
    flora[key] = m;
  }
  return flora[key];
}
// A kind with many sites shows the arrows of an even share of them (fixed per site by hash, so a jump and a play agree): at most ARROW_CAP of a kind.
const ARROW_CAP = 500;
function arrowShare(flora, kind) {
  const key = kind === 0 ? 'leafArrowShare' : 'flowerArrowShare';
  if (flora[key] === undefined) flora[key] = Math.min(1, ARROW_CAP / Math.max(1, (kind === 0 ? flora.leafNodes : flora.flowerNodes).length));
  return flora[key];
}
function arrowFrac(f, n, kind, forced, onset, share = 1) {
  if (share < 1 && hash(n.i, 170 + kind) >= share) return 0;
  if (kind === 1 && forced) return 0;
  if (kind === 0 && !Y.legacy && Y.first === 'flower') return 0;   // a tree that blooms on bare wood stands in its bloom untouched until the first piece lets go: no leaf-site marks drawn over it
  const v0 = (kind === 0 && forced ? Y.leaf.on[0] : onset) - 1 - (n.arrowF % ARROW_STAGGER);        // fully retracted here
  const early = n.arrowF < 780, rawLo = early ? 480 : 800, rawSpan = early ? 180 : 120;
  const latest = Math.max(350, onset - ARROW_STAGGER - ARROW_OUT - ARROW_HOLD - ARROW_EXT[kind]);   // the last start that still holds a second
  const lo = Math.max(330, Math.min(rawLo, latest - 20));
  const t0 = lo + Math.min(1, Math.max(0, (n.arrowF - rawLo) / rawSpan)) * (latest - lo);
  const ext = sm((f - t0) / ARROW_EXT[kind]);
  if (ext <= 0) return 0;
  return ext * (1 - sm((f - (v0 - ARROW_OUT + 1)) / (ARROW_OUT - 1)));
}
const GY = (1 - 0.08) * W;            // ground datum row (942 px)
const AX = 0.5 * W;                   // trunk base column (512 px)
const CAM_Y = 0.46;                   // optical horizon height (y-up)
// Pack id: letters, digits, underscore and hyphen only
// ?tree=demo3d opts in to the 3D renderer (film3d.js, tree3d.js); the default film is unchanged
const TREE3D = (() => { const t = new URLSearchParams(location.search).get('tree'); return !!t && /^[A-Za-z0-9_-]+$/.test(t); })();
const F3 = TREE3D ? window.Film3D : null;
// ?tree=<id> shows that 3D tree (an unknown or incomplete one falls back to demo3d); the older ?tree=demo3d&pack=<id> still names its pack
const PACK = (() => { const q = new URLSearchParams(location.search), t = q.get('tree'), p = q.get('pack'), ok = s => s && /^[A-Za-z0-9_-]+$/.test(s); return TREE3D ? (t === 'demo3d' && ok(p) ? p : t) : (ok(p) ? p : 'demo'); })();
const PL = `packs/${PACK}/plates_norm/`;
const VER = '?v=20261209v7c';
// 3D film: the birds are on unless ?birds=0; ?birds=<A|B><8|14|20> or B17 picks the soundtrack that has them mixed in (default B17: the birds a little above B14)
const BIRDS = (() => {
  if (!F3) return '';
  const q = new URLSearchParams(location.search).get('birds');
  if (q === '0') return '';
  return /^([AB](8|14|20)|B17)$/.test(q || '') ? q : 'B17';
})();
const SOUND_ORIG = 'out/audio/hundred_day_red.mp3';
let soundtrack = BIRDS ? `out/audio/birds/hundred_day_red_${BIRDS}.mp3` : SOUND_ORIG;

const SP = { T: ['T4', 'T1', 'T2', 'T3'], B: ['B3', 'B1', 'B2'], L: ['L3', 'L1', 'L2'], F: ['F4', 'F1', 'F2', 'F3'], R: [] };
const KEYS = ['T', 'B', 'L', 'F'];
const LAGER = 'Lagerstroemia indica × fauriei';
const BINOM = {
  T4: LAGER, T1: 'Prunus mume', T2: 'Betula utilis var. jacquemontii', T3: 'Pinus bungeana',
  B3: LAGER, B1: 'Prunus mume', B2: 'Acer palmatum ‘Sango-kaku’',
  L3: LAGER, L1: 'Ginkgo biloba', L2: 'Acer palmatum ‘Seiryu’',
  F4: LAGER, F1: 'Prunus × yedoensis', F2: 'Jacaranda mimosifolia', F3: 'Camellia japonica',
  W1: 'Deadwood snag · bleached heartwood',
  W2: 'Lichens & decay · aged Prunus',
  W3: 'Split heartwood · weathered snag',
  W4: 'Lagerstroemia · frosted skeleton',
};
const LEAF_ROW = { L3: 1, L1: 2, L2: 3 };
const FLOW_ROW = { F4: 1, F1: 2, F2: 3, F3: 4 };
// Row of a sprite call. Flat film: the species' own row (r given: a life-cycle row). 3D film: the code of (set, life-cycle row, node)
// that Film3D.sprite decodes; rows 1 to 3 of a set are three arrangements picked by node.
const lrow = (name, r, i) => (F3 ? F3.rowCode(0, name, r || 1, i || 0) : (r > 1 ? r : LEAF_ROW[name] || 1));
const frow = (name, r, i) => (F3 ? F3.rowCode(1, name, r || 1, i || 0) : (r > 1 ? r : FLOW_ROW[name] || 1));
const rrow = (name, r) => (F3 ? F3.rowCode(2, name, r || 1, 0) : 1);
const audList = k => (F3 ? F3.audition(k) : (k === 0 ? SP.L : FL_S));

// Audition schedules (frames per cut) and species order
const TR_D = [5, 5, 5, 5, 10, 10, 20, 20], TR_S = ['T4', 'T1', 'T2', 'T3'];
const BR_D = [5, 5, 5, 5, 5, 5, 5, 5, 10, 10, 10, 10, 20, 20, 40], BR_S = ['B3', 'B1', 'B2'];
const FL_D = [10, 10, 10, 10, 10, 10, 10, 10, 20, 20], FL_S = ['F2', 'F3', 'F4', 'F1'];
// The percussive hits of the leaf passage (shuffle ticks and pin tumblers together), and the cycle of an audition: on cut i of cnt the look is
// the one i - (cnt - 1) places from the tree's own in the list, so the cuts go round the list and the last one lands on the tree's own
const LEAF_HITS = [640, 650, 660, 665, 670, 675, 680, 690, 700, 710, 720, 730, 740, 750, 760, 770, 780, 790, 800];
const GLASS_STEPS = [300, 304, 308, 312, 316];
const hitCycle = (list, own, i, cnt) => { const n = list.length, j = Math.max(0, list.indexOf(own)); return list[(((j + i - (cnt - 1)) % n) + n) % n]; };
const WN_D = [8, 8, 8, 8, 12, 12, 16, 18, 18], WN_S = ['W1', 'W2', 'W3', 'W4'];
// Guide growth windows: one per generation, starting on the musical hits (generation 2 first)
const GROW_EDGES = [160, 200, 240, 260, 280, 290, 300, 318];
const TRUNK_GROW = [10, 60];
const RETRACT = [2480, 2556];
const BLEND_PX = 24;                  // a chain on a new plane takes that plane's depth over this length
// Camera parallax strength: horizontal shear and vertical scale per unit of depth, free-air shift for detached sprites
const PAR_X = 0.2, PAR_Y = 0.05, PAR_AIR = 70;
const FALL_STEPS = [2, 3, 4, 5, 7, 8, 9, 11, 13, 16, 17, 19, 23, 25, 27, 29, 31, 32, 37, 41, 43, 47];
const IV = 1000 / 6;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const AUTOPLAY = !REDUCED && new URLSearchParams(location.search).get('play') !== '0';

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const sm = t => { t = clamp(t); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const hash = (i, k) => { const s = Math.sin(i * 127.1 + k * 311.7 + 17.3) * 43758.5453; return s - Math.floor(s); };
const $ = id => document.getElementById(id);
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

/* ───────────────────────── state ───────────────────────── */
const cv = $('cv'), ctx = cv.getContext('2d');
const S = {
  ready: false, playing: false, scrub: false, vamp: false, vampBar: 0,
  clockT: 0, pf: 0, frame: 0, axis: 0.5, bv: 0, spring: false, drag: false,
  px: 0, py: 0, plx: 0, ply: 0,
  chim: [0, 0, 0, 0], dirty: true, missing: [], audioError: null,
  sprCount: [0, 0, 0], depthCount: [0, 0, 0],
};
let treeId3 = '';                      // 3D film: the tree on show
const LABEL3 = {};                     // 3D film: id -> short label of a tree, bark or flora set
const lay = [0, 1, 2, 3].map(() => ({ shown: null, spin: false, next: 0, dec: null }));
let holdUntil = 0, holdK = 0;
const audio = new Audio(soundtrack + VER);
audio.loop = true; audio.preload = 'auto';
let T = null;
let SINGLE = false;                   // pack has one wood species: trunk and branch layers are fixed
const plates = {}, mattes = {};
const cache = new Map();
const hud = { label: '', bin: '', aud: false, brk: null };

/* ───────────────────────── the year ───────────────────────── */
// The year of the tree on the page: when each organ opens, when the leaves colour and fall, what falls, what stays on the bare tree,
// whether the winter is pruned, what the last piece is. A pack without meta.year gets the crape myrtle's year (the constants of
// legacyYear, the frames the film always had); a pack with one gets that, read once by buildYear when the tree is applied.
const spanOf = (v, d) => (Array.isArray(v) && v.length >= 2 && Number.isFinite(+v[0]) && Number.isFinite(+v[1])
  ? [Math.round(+v[0]), Math.max(Math.round(+v[0]), Math.round(+v[1]))] : d);
function legacyYear() {
  return {
    legacy: true, first: 'leaf',
    win: { leaf: [640, 960], flower: [960, 1280] },          // the two windows of the middle: the first organ's, then the second's
    aud: { leaf: [640, 795], flower: [960, 1080] },          // the set auditions, from the start of the organ's own window
    leaf: { on: [640, 668], colour: [1920, 2026], fall: [1968, 2073], hold: 0 },
    flower: { kind: 'flower', style: 'crown', on: [1120, 1154], fall: [1280, 1740], land: 1858, hold: 0 },
    fruit: null,
    winter: { state: 'pruned', keeps: [] },
    last: { type: 'flower', set: null },
  };
}
function buildYear(my) {
  if (!my || typeof my !== 'object') return legacyYear();
  const L = legacyYear(), mw = my.winter || {}, keeps = Array.isArray(mw.keeps) ? mw.keeps : [];
  const first = my.first === 'flower' && my.flower ? 'flower' : 'leaf';
  const win = first === 'leaf' ? L.win : { leaf: [960, 1280], flower: [640, 960] };
  const lf = my.leaf || {}, lt = my.last && my.last.type === 'catkin' ? 'flower' : (my.last && my.last.type);
  const y = {
    legacy: false, first, win,
    aud: { leaf: [win.leaf[0], win.leaf[0] + 155], flower: [win.flower[0], win.flower[0] + 120] },
    leaf: { on: spanOf(lf.on, [win.leaf[0], win.leaf[0] + 30]), colour: spanOf(lf.colour, L.leaf.colour), fall: spanOf(lf.fall, L.leaf.fall), hold: keeps.includes('leaf') ? 0.4 : 0 },
    flower: null, fruit: null,
    winter: { state: mw.state === 'pruned' ? 'pruned' : 'whole', keeps },
    last: { type: ['flower', 'fruit', 'leaf'].includes(lt) ? lt : 'leaf', set: (my.last && my.last.set) || null },
  };
  if (my.flower) {
    const fl = my.flower, kind = fl.kind === 'catkin' ? 'catkin' : 'flower', on = spanOf(fl.on, [win.flower[0], win.flower[0] + 60]);
    const fall = spanOf(fl.fall, [on[1] + 150, on[1] + 400]);
    y.flower = { set: fl.set || null, kind, style: 'node', on, fall, land: Math.min(2150, fall[1] + 118), hold: keeps.includes(kind) ? 0.4 : 0 };
  }
  if (my.fruit) {
    const fr = my.fruit, on = Math.round(+fr.on) || 1100;
    const rp = Array.isArray(fr.ripe) && fr.ripe.length === 1 ? [fr.ripe[0], fr.ripe[0]] : fr.ripe;
    const fall = fr.fall ? spanOf(fr.fall, null) : null;
    y.fruit = { set: fr.set || null, on, ripe: spanOf(rp, [on + 60, on + 200]), fall, holds: !!fr.holds, wind: !!fr.wind, hold: fall ? (fr.holds ? 0.4 : 0) : 1 };
  }
  return y;
}
let Y = legacyYear();

/* ───────────────────────── loading & geometry ───────────────────────── */
const loadImg = (url, tries = 5) => new Promise(res => {
  const attempt = left => {
    const im = new Image(); im.decoding = 'async';
    im.onload = () => {
      if (im.decode) im.decode().then(() => res(im), () => res(im));
      else res(im);
    };
    im.onerror = () => {
      if (left > 1) setTimeout(() => attempt(left - 1), 120 * (tries - left + 1));
      else { S.missing.push(url); res(null); }
    };
    im.src = left === tries ? url : `${url}${url.includes('?') ? '&' : '?'}r=${tries - left}`;
  };
  attempt(tries);
});
async function loadPool(urls, concurrency = 6) {
  const out = new Array(urls.length);
  let next = 0;
  async function worker() {
    while (next < urls.length) {
      const idx = next++;
      out[idx] = await loadImg(urls[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker));
  return out;
}
const getLum = img => {
  const c = mk(W, W), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, W, W);
  const d = x.getImageData(0, 0, W, W).data, out = new Uint8Array(W * W);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4];
  return out;
};

let branches = [], byId = {}, byGen = {}, byLayer = { '-1': [], '0': [], '1': [] };
let winterInk = [], regions = {};
let skeletonSets = {};
let floraSets = {};
let trunkBox, branchBox, leafBox, flowerBox;
const activeFlora = bName => floraSets[bName] || floraSets.B3 || { leafNodes: [], flowerNodes: [], heroes: [] };
const compositeSkelCache = new Map();
function composeSkeleton(tName, bName) {
  const bSk = skeletonSets[bName] || skeletonSets.B3;
  if (!tName || tName === 'T4' || !skeletonSets[tName] || !bSk) return bSk;
  const key = tName + '|' + bName;
  if (compositeSkelCache.has(key)) return compositeSkelCache.get(key);
  const tSk = skeletonSets[tName];
  const tTr = tSk.branches.find(b => b.role === 'trunk');
  const bTr = bSk.branches.find(b => b.role === 'trunk');
  if (!tTr || !bTr) return bSk;
  const tEnd = tTr.pts[tTr.pts.length - 1];
  // Trunk chain from the trunk skeleton; each primary limb starts on that trunk's last point
  const raw = bSk.branches.map(b => {
    if (b === bTr) return { id: b.id, parent: null, gen: b.gen, layer: b.layer, role: 'trunk', pts: tTr.pts };
    if (b.parent === bTr.id) {
      const pts = b.pts.slice();
      pts[0] = [tEnd[0], tEnd[1]];
      return { id: b.id, parent: b.parent, gen: b.gen, layer: b.layer, role: b.role, pts };
    }
    return { id: b.id, parent: b.parent, gen: b.gen, layer: b.layer, role: b.role, pts: b.pts };
  });
  const comp = compileSkeleton(raw, bSk.winterInk.map(x => x.id), 'branch', [tEnd[0], tEnd[1]]);
  compositeSkelCache.set(key, comp);
  return comp;
}
function resolveSkeleton(f, ps) {
  if (ps.mode === 'winter') return skeletonSets[ps.wName] || skeletonSets.W4 || skeletonSets.B3;
  const tName = ps.tVis ? ps.tName : chimName(0);
  if (f < 160 && !ps.bVis) {
    return skeletonSets[tName] || skeletonSets.T4 || skeletonSets.B3;
  }
  const bName = ps.bName || chimName(1);
  return composeSkeleton(tName, bName);
}
let forkAnchors = {};
let FORK_XN = 0.5078, FORK_YN = 0.4365, FORK_X = FORK_XN * W, FORK_Y = (1 - FORK_YN) * W;
// Hinge of each depth plane (pixels), index = layer + 1; the middle plane hinges at the fork
const HX = [FORK_X, FORK_X, FORK_X], HY = [FORK_Y, FORK_Y, FORK_Y];
function setActiveFork(sp) {
  const fa = (sp && forkAnchors[sp]) || (sp && skeletonSets[sp] && skeletonSets[sp].fork) || (T && T.fork_anchor);
  if (fa && fa.length === 2) { FORK_XN = fa[0]; FORK_YN = fa[1]; FORK_X = FORK_XN * W; FORK_Y = (1 - FORK_YN) * W; }
  const ph = sp && T && T.plane_hinges && T.plane_hinges[sp];
  HX[1] = FORK_X; HY[1] = FORK_Y;
  [[0, 'bg'], [2, 'fg']].forEach(([i, k]) => {
    const h = ph && ph[k];
    HX[i] = h ? h[0] * W : FORK_X; HY[i] = h ? (1 - h[1]) * W : FORK_Y;
  });
}

function polyInfo(pts, closed) {
  const n = pts.length, cum = [0];
  for (let i = 1; i <= (closed ? n : n - 1); i++) {
    const a = pts[i - 1], b = pts[i % n];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  return { pts, cum, len: cum[cum.length - 1], closed };
}
// Appends a 3D-projected partial branch polyline to the current path (NEVER calls beginPath!)
function pathPartial3D(c, b, frac, cam) {
  const { pts, cum, len } = b.poly, n = pts.length, target = frac * len;
  const mixed = b.mixed;
  // Depth and hinge of the chain's own plane; the first BLEND_PX of a chain on a new plane blend from the state at its parent's end
  const at = (x, y, s) => projectChain(x / W, 1 - y / W, b.w0, b.layer, mixed ? clamp(s / BLEND_PX) : 1, cam);
  const p0 = at(pts[0][0], pts[0][1], 0);
  c.moveTo(p0.x, p0.y);
  for (let i = 1; i < n; i++) {
    if (cum[i] <= target) {
      const pt = at(pts[i][0], pts[i][1], cum[i]);
      c.lineTo(pt.x, pt.y);
    } else {
      const a = pts[i - 1], q = pts[i], f = (target - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
      const pt = at(a[0] + (q[0] - a[0]) * f, a[1] + (q[1] - a[1]) * f, target);
      c.lineTo(pt.x, pt.y);
      break;
    }
  }
}

// Copy of a pixel polyline with extra vertices where the walked length crosses each distance in ds
function insertAtDistances(pl, ds) {
  const out = [pl[0]];
  let cum = 0, di = 0;
  for (let i = 1; i < pl.length; i++) {
    const a = pl[i - 1], q = pl[i], sl = Math.hypot(q[0] - a[0], q[1] - a[1]);
    while (di < ds.length && ds[di] < cum + sl - 1e-6) {
      if (ds[di] > cum + 1e-6) { const t = (ds[di] - cum) / sl; out.push([a[0] + (q[0] - a[0]) * t, a[1] + (q[1] - a[1]) * t]); }
      di++;
    }
    out.push(q); cum += sl;
  }
  return out;
}

// Generation -> [start, end] frames. Generations 2..maxGen map one per window; extra generations share windows evenly.
function growthWindows(maxGen) {
  const n = maxGen - 1, last = GROW_EDGES.length - 1, out = {};
  if (n < 1) return out;
  if (n <= last) {
    for (let k = 0; k < n; k++) out[k + 2] = [GROW_EDGES[k], GROW_EDGES[k + 1]];
    return out;
  }
  const groups = Array.from({ length: last }, () => []);
  for (let k = 0; k < n; k++) groups[Math.floor(k * last / n)].push(k + 2);
  groups.forEach((gs, w) => {
    const a = GROW_EDGES[w], d = (GROW_EDGES[w + 1] - a) / gs.length;
    gs.forEach((g, j) => { out[g] = [a + j * d, a + (j + 1) * d]; });
  });
  return out;
}

function buildMasks() {
  // Fork-zone feather mattes for mixing alternate trunks (T1–T3) with branches (B1–B3)
  const grad = up => {
    const c = mk(W, W), x = c.getContext('2d'), g = x.createLinearGradient(0, (1 - 0.44) * W, 0, (1 - 0.36) * W);
    g.addColorStop(0, up ? '#fff' : 'rgba(255,255,255,0)'); g.addColorStop(1, up ? 'rgba(255,255,255,0)' : '#fff');
    x.fillStyle = g; x.fillRect(0, 0, W, W); return c;
  };
  regions.trunkLow = grad(false);
  const bu = grad(true);
  if (mattes.branch) {
    const lum = getLum(mattes.branch);
    const m = mk(W, W), x = m.getContext('2d'), im = x.createImageData(W, W);
    for (let p = 0; p < lum.length; p++) { const q = p * 4; im.data[q] = im.data[q + 1] = im.data[q + 2] = 255; im.data[q + 3] = lum[p]; }
    x.putImageData(im, 0, 0); x.globalCompositeOperation = 'destination-in'; x.drawImage(bu, 0, 0);
    regions.branchUp = m;
  } else regions.branchUp = bu;
}

function compileSkeleton(rawBranches, rawWinterIds, kind, fork) {
  const skById = {}, skByGen = {}, skByLayer = { '-1': [], '0': [], '1': [] };
  const compiled = rawBranches.map(b => {
    // The drawn polyline is the chain's points joined by straight segments
    let pl = b.pts.map(p => [p[0] * W, (1 - p[1]) * W]);
    const layer = b.layer !== undefined ? b.layer : 0;
    const parent = b.parent ? skById[b.parent] : null;
    // Plane weights (BG, MID, FG) at the chain's start: the state at its parent's end, or its own plane for a root
    const own = [0, 0, 0]; own[layer + 1] = 1;
    const w0 = parent ? parent.wEnd : own;
    const mixed = w0.some((v, i) => Math.abs(v - own[i]) > 1e-9);
    if (mixed) pl = insertAtDistances(pl, [BLEND_PX / 3, BLEND_PX * 2 / 3, BLEND_PX]);
    const depth = parent ? parent.depth + 1 : 0;
    const poly = polyInfo(pl, false);
    const uEnd = mixed ? clamp(poly.len / BLEND_PX) : 1;
    const item = Object.assign({}, b, {
      layer, w0, mixed, wEnd: w0.map((v, i) => lerp(v, own[i], uEnd)), depth, primary: !!parent && parent.role === 'trunk',
      poly, startF: GROW_EDGES[0], endF: GROW_EDGES[1], retStart: RETRACT[0], retEnd: RETRACT[1],
    });
    skById[item.id] = item;
    (skByGen[item.gen] = skByGen[item.gen] || []).push(item);
    (skByLayer[String(layer)] = skByLayer[String(layer)] || []).push(item);
    return item;
  });

  // Growth: trunk chains share frames 10-60 by length; every other chain grows in its generation's window,
  // and never before its parent is complete (parents are listed before children)
  const trunks = compiled.filter(b => b.role === 'trunk');
  const tTot = trunks.reduce((s, b) => s + b.poly.len, 0) || 1;
  let acc = 0;
  trunks.forEach(b => {
    b.startF = lerp(TRUNK_GROW[0], TRUNK_GROW[1], acc / tTot); acc += b.poly.len;
    b.endF = lerp(TRUNK_GROW[0], TRUNK_GROW[1], acc / tTot);
  });
  let maxGen = 2;
  compiled.forEach(b => { if (b.role !== 'trunk' && b.gen > maxGen) maxGen = b.gen; });
  const win = growthWindows(maxGen);
  const lastWin = [GROW_EDGES[GROW_EDGES.length - 2], GROW_EDGES[GROW_EDGES.length - 1]];
  compiled.forEach(b => {
    if (b.role === 'trunk') return;
    const w = win[Math.max(2, b.gen)] || lastWin;
    const parent = b.parent ? skById[b.parent] : null;
    b.startF = Math.max(w[0], parent ? parent.endF : 0);
    b.endF = Math.max(w[1], b.startF + 1);
    // the film's own year: the last generation arrives in steps on the glass hits (frames 300 to 316), not as one window
    if (Y.legacy && b.startF === GROW_EDGES[GROW_EDGES.length - 2]) { b.startF = Math.max(GLASS_STEPS[Math.floor(hash(compiled.indexOf(b), 91) * GLASS_STEPS.length)], parent ? parent.endF : 0); b.endF = Math.max(GROW_EDGES[GROW_EDGES.length - 1], b.startF + 1); }
  });

  // Retraction: the same structure in reverse. Deepest chains go first, one window per depth level,
  // so a parent never starts before all of its children are gone.
  const wIds = (rawWinterIds && rawWinterIds.length) ? rawWinterIds : compiled.filter(b => b.gen <= 6).map(b => b.id);
  const wSet = new Set(wIds);
  const wList = wIds.map(id => skById[id]).filter(Boolean);
  const levels = [...new Set(wList.map(b => b.depth))].sort((a, c) => c - a);
  const span = (RETRACT[1] - RETRACT[0]) / Math.max(1, levels.length);
  wList.forEach(b => {
    b.retStart = RETRACT[0] + levels.indexOf(b.depth) * span;
    b.retEnd = b.retStart + span;
  });

  return { kind: kind || 'branch', fork: fork || null, branches: compiled, byId: skById, byGen: skByGen, byLayer: skByLayer, winterInk: wList, wSet };
}

function buildGeometry() {
  forkAnchors = (T && T.fork_anchors) || {};
  setActiveFork('B3');
  skeletonSets = {};
  if (T.skeletons_by_tree && typeof T.skeletons_by_tree === 'object') {
    for (const [k, sk] of Object.entries(T.skeletons_by_tree)) {
      skeletonSets[k] = compileSkeleton(sk.branches || [], sk.winter_ink_ids || [], sk.kind, sk.fork);
    }
  }
  const hero = skeletonSets.B3 || compileSkeleton(T.branches || [], T.winter_ink_ids || [], 'branch');
  if (!skeletonSets.B3) skeletonSets.B3 = hero;
  branches = hero.branches;
  byId = hero.byId;
  byGen = hero.byGen;
  byLayer = hero.byLayer;
  winterInk = (skeletonSets.W4 && skeletonSets.W4.winterInk) || hero.winterInk;

  const extPts = pts => {
    let x0 = W, y0 = W, x1 = 0, y1 = 0;
    pts.forEach(p => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
    return [x0, y0, x1, y1];
  };
  const g1 = (branches.find(b => b.role === 'trunk') || branches[0]).poly.pts;
  const tb = extPts(g1);
  trunkBox = [tb[0] - 70, g1[g1.length - 1][1] - 30, tb[2] + 70, GY + 20];
  const allB = []; branches.filter(b => b.gen > 1).forEach(b => b.poly.pts.forEach(p => allB.push(p)));
  const bb = extPts(allB);
  branchBox = [bb[0] - 18, bb[1] - 18, bb[2] + 18, GY + 20];
  const lnPts = (T.leaf_nodes || []).map(n => [n.x * W, (1 - n.y) * W]);
  const fnPts = (T.flower_nodes || []).map(n => [n.x * W, (1 - n.y) * W]);
  const lb = extPts(lnPts.length ? lnPts : allB);
  const fb = extPts(fnPts.length ? fnPts : allB);
  leafBox = [lb[0] - 36, lb[1] - 36, lb[2] + 36, lb[3] + 36];
  flowerBox = [fb[0] - 34, fb[1] - 34, fb[2] + 34, fb[3] + 34];
}

/* ───────────────────────── razor-sharp full-resolution 6x6 multi-angle shaded atlases ───────────────────────── */
const ATLAS_SZ = 256, ATLAS_SC = 1.0;
// Each atlas has 3 pre-lit studio lighting tiers: [0]=cool recessed shadow, [1]=neutral mid, [2]=warm high-left key
let leafCells = [], flowerCells = [], fruitCells = [];

function buildSharpAtlas(img) {
  if (!img) return [];
  const cw = img.width / 6, ch = img.height / 6;
  const gains = [
    [0.68, 0.71, 0.78], // Tier 0: deep studio ambient shadow (underside / back-right / BG recess)
    [0.97, 0.97, 0.99], // Tier 1: neutral gallery midtone
    [1.13, 1.11, 1.04], // Tier 2: sunlit high-camera-left key light (matches the bark's lighting)
  ];
  const tiers = [new Array(36), new Array(36), new Array(36)];
  const tmp = mk(ATLAS_SZ, ATLAS_SZ), tx = tmp.getContext('2d', { willReadFrequently: true });
  tx.imageSmoothingEnabled = true; tx.imageSmoothingQuality = 'high';
  for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) {
    tx.clearRect(0, 0, ATLAS_SZ, ATLAS_SZ);
    tx.drawImage(img, c * cw, r * ch, cw, ch, 0, 0, ATLAS_SZ, ATLAS_SZ);
    const src = tx.getImageData(0, 0, ATLAS_SZ, ATLAS_SZ).data;
    for (let t = 0; t < 3; t++) {
      const k = mk(ATLAS_SZ, ATLAS_SZ), x = k.getContext('2d');
      const id = x.createImageData(ATLAS_SZ, ATLAS_SZ), d = id.data;
      const gr = gains[t][0], gg = gains[t][1], gb = gains[t][2];
      for (let p = 0; p < src.length; p += 4) {
        const a = src[p + 3];
        if (!a) continue;
        d[p]     = Math.min(255, (src[p]     * gr + 0.5) | 0);
        d[p + 1] = Math.min(255, (src[p + 1] * gg + 0.5) | 0);
        d[p + 2] = Math.min(255, (src[p + 2] * gb + 0.5) | 0);
        d[p + 3] = a;
      }
      x.putImageData(id, 0, 0);
      tiers[t][r * 6 + c] = k;
    }
  }
  return tiers;
}

const wrapPi = a => { while (a > Math.PI) a -= 6.28318530718; while (a < -Math.PI) a += 6.28318530718; return a; };

// Compute 3D normal-aware view cell (front / 3/4 / true side-profile), studio key-light tier (N·L),
// stem-rooted pivot (ox, oy), outward rotation, and live camera foreshortening!
function computeNormalPose(n, isLeaf, cam, windWobble, hang) {
  if (F3) n = F3.viewNode(n, isLeaf);   // 3D film: the organ's normal turned by the camera yaw
  const nx = n.nx, ny = n.ny, nz = n.nz;
  // Live camera view direction V(cam) for continuous 3D foreshortening as camera orbits
  const vx0 = cam.cx * 0.24, vy0 = cam.cy * 0.16, vz0 = 1.0;
  const vl = Math.hypot(vx0, vy0, vz0);
  const ndotv = clamp((nx * vx0 + ny * vy0 + nz * vz0) / vl, -1, 1);

  const angScreen = Math.atan2(-ny, nx);
  const tAng = Math.atan2(-n.ty, n.tx);
  const right = nx >= 0;

  let rot, sx, sy = 1, ox, oy;
  if (n.viewMode === 0) {
    // Front-facing view (cols 0-1 leaves, col 0 flowers): stem at bottom-center pointing up (-pi/2)
    rot = wrapPi(tAng + Math.PI / 2) * 0.65 + windWobble;
    const fsh = 0.80 + 0.20 * Math.abs(ndotv);
    sx = n.flip * fsh;
    ox = 0; oy = isLeaf ? 0.30 : 0.24;
  } else if (n.viewMode === 1) {
    // 3/4 oblique view (cols 2-3 leaves, col 1 flowers): stem at bottom-left pointing upper-right (-pi/4)
    const nativeAng = right ? -Math.PI / 4 : -3 * Math.PI / 4;
    rot = wrapPi(angScreen - nativeAng) * 0.78 + windWobble;
    const fsh = 0.82 + 0.18 * Math.abs(ndotv);
    sx = (right ? 1 : -1) * fsh;
    ox = -0.24; oy = 0.24;
  } else {
    // True side-profile view (cols 4-5 leaves, col 2 flowers): stem on left pointing right (0)
    const nativeAng = right ? 0 : Math.PI;
    rot = wrapPi(angScreen - nativeAng) * 0.88 + windWobble;
    const fsh = 0.88 + 0.12 * (1 - Math.abs(ndotv));
    sx = (right ? 1 : -1) * fsh;
    ox = -0.32; oy = 0.04;
  }
  if (hang) { rot = windWobble; sx = n.flip * (0.86 + 0.14 * Math.abs(ndotv)); ox = 0; oy = 0; }   // a pendulous piece hangs from its attach point
  return { cell: n.viewCell, shade: n.shadeTier, rot, sx, sy, ox, oy };
}

/* ───────────────────────── individual leaf & flower node builders ───────────────────────── */
function compileFloraSet(rawLeaves, rawFlowers, lastFlowerId, rawFruits) {
  // the last piece of a year read from a pack: one node of its kind, welded to a point of the bare tree before the nodes are made
  const lastRaw = Y.legacy ? null : pickLast(rawLeaves, rawFlowers, rawFruits);
  const lastLeaf = lastRaw && lastRaw.kind === 'leaf' ? lastRaw.idx : -1;
  const rkL = Y.legacy ? null : bornRank(rawLeaves);
  const tD = Math.max(8, Y.leaf.colour[1] - Y.leaf.colour[0] - 32), tA = tD * 42 / 74, tB = tD * 32 / 74;
  // 1. Individual Leaf Sprig Nodes across BG/MID/FG
  const lOrder = rawLeaves.map((_, i) => i).sort((a, b) => hash(a, 37) - hash(b, 37));
  const lLock = new Array(rawLeaves.length);
  const lRel = new Array(rawLeaves.length);
  // Release: the share of the leaves that has let go at fraction u of the span builds from single leaves to a peak near the end (no bursts, no
  // step). The film's own year spans 1760-2090 with the share u^3.5, so most leaves are still on the tree when the crown has turned; a pack's
  // year spans its own fall with u^2 and the last tenth tapering down. Outer and upper leaves tend to go first, the sheltered inner ones last,
  // through a score that is half hash, so the order is a lean and not a sweep.
  // Colour: a leaf turns at the earlier of its place in a crown-wide turn (the film's own year 1900-1990; a pack's year its own colour span, the
  // crimson done at its end), in the same order, and 48 frames before it lets go: the few early fallers turn alone, the crown stands in colour.
  const LEAF_FALL_P = Y.legacy ? 3.5 : 2, fA = Y.legacy ? 1760 : Y.leaf.fall[0], fB = Y.legacy ? 2090 : Y.leaf.fall[1];
  const cA = Y.legacy ? 1900 : Y.leaf.colour[0], cB = Y.legacy ? 1990 : Math.max(cA + 8, Y.leaf.colour[1] - 32);
  const fallAt = (() => {
    const M = 256, cum = new Float64Array(M + 1);
    for (let k = 1; k <= M; k++) {
      const u = (k - 0.5) / M, tp = Y.legacy || u < 0.9 ? 1 : 0.15 + 0.425 * (1 + Math.cos((u - 0.9) / 0.1 * Math.PI));
      cum[k] = cum[k - 1] + Math.pow(u, LEAF_FALL_P - 1) * tp;
    }
    return q => {
      const t = q * cum[M]; let k = 1;
      while (k < M && cum[k] < t) k++;
      return (k - 1 + (t - cum[k - 1]) / (cum[k] - cum[k - 1])) / M;
    };
  })();
  const outerUp = ni => { const n = rawLeaves[ni]; return 0.5 * clamp((n.y - 0.35) / 0.55) + 0.5 * clamp(Math.abs(n.x - 0.5) / 0.3); };
  const fOrder = rawLeaves.map((_, i) => i), fScore = rawLeaves.map((_, i) => 0.5 * (1 - outerUp(i)) + 0.5 * hash(i, 20));
  fOrder.sort((a, b) => fScore[a] - fScore[b] || a - b);
  const fRank = new Array(rawLeaves.length), lTurn = new Array(rawLeaves.length);
  fOrder.forEach((ni, r) => { fRank[ni] = r; });
  lOrder.forEach((ni, rank) => {
    const frac = rank / Math.max(1, rawLeaves.length), q = (fRank[ni] + 0.5) / rawLeaves.length;
    // Rhythmic leaf audition lock across f660–795
    lLock[ni] = Y.win.leaf[0] + 20 + Math.floor(frac * 135);
    if (Y.legacy) lLock[ni] = LEAF_HITS.find(h => h >= lLock[ni]) || lLock[ni];      // the film's own year: a leaf takes its own set on a hit
    lRel[ni] = fA + Math.floor((fB - fA) * fallAt(q));
    lTurn[ni] = cA + Math.floor((cB - cA) * q);
  });

  const leafNodes = rawLeaves.map((n, i) => {
    const isLast = i === lastLeaf, held = !isLast && Y.leaf.hold > 0 && hash(i, 63) < Y.leaf.hold, wr = held ? winterRel('leaf', i) : 0;
    const rel = isLast ? lastRel() : (held ? wr : lRel[i]);
    const flo = 0.068 + hash(i, 22) * 0.032;
    const baseV = 0.0044 + hash(i, 21) * 0.0044;
    // Curated ~18% of FG-layer leaves (~20 leaves across autumn) swing & flutter close to camera
    const fgSwoop = n.layer === 1 && !REDUCED && hash(i, 71) < 0.19;
    const fgPass = fgSwoop && hash(i, 72) < 0.72;
    const zPeak = fgSwoop
      ? (fgPass ? (0.64 + hash(i, 73) * 0.30) : (0.44 + hash(i, 73) * 0.14))
      : n.z;
    // Guaranteed landing / clean off-screen exit strictly BEFORE f=2162 (including slower delayed companion leaf a2=a-6!)
    const minV = fgPass
      ? (n.y + 0.16) / (0.90 * Math.max(36, 2158 - rel))
      : (n.y - flo + 0.025) / (0.88 * Math.max(36, 2152 - rel));
    const nx = n.nx ?? 0, ny = n.ny ?? 0.5, nz = n.nz ?? 0.85;
    const tx = n.tx ?? Math.cos(n.ang), ty = n.ty ?? -Math.sin(n.ang);
    const anz = Math.abs(nz);
    const viewMode = anz > 0.62 ? 0 : (anz > 0.36 ? 1 : 2);
    const variant = hash(i, 26) < 0.5 ? 0 : 1;
    const viewCell = viewMode * 2 + variant; // 0-1 front, 2-3 3/4 oblique, 4-5 true side profile
    // Studio key light from high camera-left L = (-0.46, +0.76, +0.46) + plane depth recess
    const ndotl = nx * -0.46 + ny * 0.76 + nz * 0.46 + (n.layer === -1 ? -0.18 : (n.layer === 1 ? 0.08 : 0));
    const shadeTier = ndotl < 0.16 ? 0 : (ndotl < 0.60 ? 1 : 2);
    return {
      i, x0: n.x, y0: n.y, z0: n.z, layer: n.layer, gen: n.gen, ang: n.ang,
      tx, ty, nx, ny, nz, viewMode, viewCell, shadeTier,
      scale: n.scale, flip: n.flip,
      arrowF: Y.first === 'leaf' ? 480 + Math.max(0, n.gen - 5) * 34 + Math.floor(hash(i, 15) * 40) : 800 + Math.floor(hash(i, 15) * 120),
      growF: Y.leaf.on[0] + Math.floor((rkL ? rkL[i] : hash(i, 16)) * (Y.leaf.on[1] - Y.leaf.on[0])),
      lockF: lLock[i],
      // a leaf that lets go has turned its autumn colour (gold, then crimson 32 frames on) before it does, the earliest fallers first; one that stays turns with the crown
      turnF: held || isLast ? Y.leaf.colour[0] + Math.floor((1 - clamp((n.y - 0.35) / 0.55)) * tA + hash(i, 17) * tB) : Math.max(lLock[i], Math.min(lTurn[i], rel - 48)),
      rel, flo, held: held && wr >= 1e9, isLast, v: Math.max(baseV, minV),
      dx: (hash(i, 28) - 0.5) * 0.001, amp: 0.011 + hash(i, 23) * 0.017, w: 0.058 + hash(i, 24) * 0.05,
      ph: hash(i, 25) * 6.28, cell: viewCell,
      fallCell1: Math.floor(hash(i, 31) * 6), fallCell2: Math.floor(hash(i, 32) * 6),
      rot0: n.ang * 0.35 + (hash(i, 27) - 0.5) * 0.45,
      spin: (hash(i, 29) - 0.5) * 0.22,
      // Organic botanical leaf size hierarchy (~3.5x range: tiny young shoots -> lush mature sprays)
      sz: (36 + hash(i, 30) * 16) * n.scale,
      fallSz: 20 + Math.pow(hash(i, 33), 1.35) * 24,
      fgSwoop, fgPass, zPeak,
      fgSweep: (hash(i, 74) - 0.5) * (fgPass ? 0.42 : 0.14),
      fgPend: 0.018 + hash(i, 75) * 0.022,
    };
  });
  // a library tree: each leaf arrives (with its own pop) on the hit of its batch, in the order the tree builds
  const OWN = !!F3 && F3.own();
  if (OWN) { const fr = F3.ownFrames(0, rawLeaves, leafNodes.map(n => n.rel)); leafNodes.forEach((n, i) => { n.growF = fr[i]; n.lockF = fr[i]; }); }
  const lastOf = k => (lastRaw && lastRaw.kind === k ? lastRaw.idx : -1);
  const cr = Y.flower && Y.flower.style === 'node'
    ? { flowerNodes: nodeFlowers(rawFlowers, lastOf('flower')), lastIdx: lastOf('flower') }
    : compileCrown(rawFlowers, lastFlowerId);
  if (OWN && cr.flowerNodes.length && (Y.legacy || Y.flower)) { const fr = F3.ownFrames(1, rawFlowers, cr.flowerNodes.map(n => n.rel)); cr.flowerNodes.forEach((n, i) => { n.showF = fr[i]; n.lockF = fr[i]; if (!(Y.flower && Y.flower.style === 'node')) n.ownF = fr[i]; }); }
  const fruitL = Y.fruit ? makeFruitNodes(rawFruits || [], lastOf('fruit')) : [];
  const lists = { leaf: leafNodes, flower: cr.flowerNodes, fruit: fruitL };
  let lastKind = 'flower', lastFlower = null;
  if (Y.legacy) lastFlower = cr.lastIdx >= 0 ? cr.flowerNodes[cr.lastIdx] : null;
  else if (lastRaw) { lastKind = lastRaw.kind; lastFlower = lists[lastKind][lastRaw.idx]; }
  return { leafNodes, flowerNodes: cr.flowerNodes, fruitNodes: fruitL, lastFlower, lastKind };
}

// the flowers of the crape myrtle's year: one crown, buds from 1080, popping at 1120..1154, the heavy drops of the hero pack
function compileCrown(rawFlowers, lastFlowerId) {
  // 2. Individual Flower Cluster Nodes across BG/MID/FG
  // Identify the lone continuous "last flower" on the MID plane (stays perched through autumn & winter until f=2280!)
  // Crown extent of the middle-plane flowers: anchors below are placed relative to it, not to a fixed tree shape
  const midF = rawFlowers.filter(n => n.layer === 0), extF = midF.length ? midF : rawFlowers;
  let cX0 = 1, cX1 = 0, cY0 = 1, cY1 = 0, cXs = 0;
  extF.forEach(n => { cX0 = Math.min(cX0, n.x); cX1 = Math.max(cX1, n.x); cY0 = Math.min(cY0, n.y); cY1 = Math.max(cY1, n.y); cXs += n.x; });
  const cXm = extF.length ? cXs / extF.length : 0.5, cYr = Math.max(0.05, cY1 - cY0);
  let lastIdx = rawFlowers.findIndex(n => n.id === lastFlowerId);
  if (lastIdx < 0 && rawFlowers.length) {
    let bestD = 9;
    rawFlowers.forEach((n, idx) => {
      if (n.layer !== 0) return;
      const d = Math.hypot(n.x - cXm, (n.y - (cY0 + 0.5 * cYr)) * 1.4);
      if (d < bestD) { bestD = d; lastIdx = idx; }
    });
    if (lastIdx < 0) lastIdx = 0;
  }
  // the 3D film keeps one flower on a node that survives the pruning to 2280 (F3 chooses it by the yaw of the last second)
  if (F3) lastIdx = F3.lastFlowerIndex(rawFlowers);

  // Pick 4 real perched MID flower nodes (excluding lastIdx) for heavy camellia prime-step plumb drops (steps 37, 41, 43, 47)
  // so they are already perched on the tree from f=960 and NEVER pop in out of nowhere!
  const heroStepByIdx = new Map();
  const usedHero = new Set([lastIdx]);
  [[0.10, 37], [0.45, 41], [0.70, 43], [0.95, 47]].forEach(([fx, s], k) => {
    const tx = cX0 + fx * (cX1 - cX0);
    let bestI = -1, bd = 9;
    rawFlowers.forEach((n, idx) => {
      if (usedHero.has(idx) || n.layer !== 0 || n.y <= cY0 + 0.1 * cYr) return;
      const d = Math.abs(n.x - tx);
      if (d < bd) { bd = d; bestI = idx; }
    });
    if (bestI >= 0) {
      usedHero.add(bestI);
      heroStepByIdx.set(bestI, { rel: 1280 + (s - 1) * 10, dur: 55, flo: 0.075 + k * 0.006, cell: k % 3 });
    }
  });

  const fOrder = rawFlowers.map((_, i) => i)
    .filter(i => i !== lastIdx && !heroStepByIdx.has(i))
    .sort((a, b) => hash(a, 3) - hash(b, 3));
  const fRel = new Array(rawFlowers.length).fill(1740);
  // Distribute 100% of non-hero, non-lastFlower blooms organically across ALL 22 prime-power steps (f1290..1740)
  // so every single flower detaches across all 4 species and falls cleanly to the ground (ZERO left stranded on tree!)
  const totalNorm = fOrder.length;
  for (let idx = 0; idx < totalNorm; idx++) {
    const stepIdx = Math.min(FALL_STEPS.length - 1, Math.floor((idx / Math.max(1, totalNorm)) * FALL_STEPS.length));
    fRel[fOrder[idx]] = 1280 + (FALL_STEPS[stepIdx] - 1) * 10;
  }

  const dFar = Math.max(0.05, ...rawFlowers.map(n => Math.hypot(n.x - cXm, (n.y - (cY0 + 0.6 * cYr)) * 1.2)));
  const flowerNodes = rawFlowers.map((n, i) => {
    const dist = Math.hypot(n.x - cXm, (n.y - (cY0 + 0.6 * cYr)) * 1.2);
    const isLast = i === lastIdx;
    const heroDrop = heroStepByIdx.get(i) || null;
    const rel = isLast ? lastRel() : (heroDrop ? heroDrop.rel : fRel[i]);
    const flo = heroDrop ? heroDrop.flo : (0.068 + hash(i, 6) * 0.028);
    // Curated ~26% of FG-layer flowers (~23 across 8s Fall) swing & flutter close to camera
    const fgSwoop = n.layer === 1 && !REDUCED && hash(i, 81) < 0.26;
    const fgPass = fgSwoop && hash(i, 82) < 0.72;
    const zPeak = fgSwoop
      ? (fgPass ? (0.62 + hash(i, 83) * 0.32) : (0.44 + hash(i, 83) * 0.14))
      : n.z;
    const baseV = 0.0038 + hash(i, 5) * 0.0032;
    // Guaranteed landing (or clean off-bottom exit for fgPass) strictly BEFORE groundFade begins at f=1870!
    const minV = isLast ? baseV : (
      fgPass
        ? (n.y + 0.16) / (0.90 * Math.max(36, 1858 - rel))
        : (n.y - flo) / Math.max(36, 1858 - rel)
    );
    const nx = n.nx ?? 0, ny = n.ny ?? 0.5, nz = n.nz ?? 0.85;
    const tx = n.tx ?? Math.cos(n.ang), ty = n.ty ?? -Math.sin(n.ang);
    const anz = Math.abs(nz);
    const viewMode = anz > 0.62 ? 0 : (anz > 0.36 ? 1 : 2);
    const viewCell = viewMode; // col 0 = front, col 1 = 3/4 oblique, col 2 = true side profile!
    const ndotl = nx * -0.46 + ny * 0.76 + nz * 0.46 + (n.layer === -1 ? -0.18 : (n.layer === 1 ? 0.08 : 0));
    const shadeTier = ndotl < 0.16 ? 0 : (ndotl < 0.60 ? 1 : 2);
    return {
      i, x0: n.x, y0: n.y, z0: isLast && !F3 ? 0.048 : n.z, layer: n.layer, gen: n.gen, ang: n.ang,
      tx, ty, nx, ny, nz, viewMode, viewCell, shadeTier,
      scale: n.scale, flip: n.flip, rel, flo, isLast, heroDrop,
      arrowF: 800 + Math.floor(hash(i, 41) * 120), showF: Y.win.flower[0],
      popF: 1119 + Math.floor(35 * (1 - clamp(dist / dFar))),             // the buds begin to open on the lock hit (frame 1120), farthest from the crown's centre first
      v: Math.max(baseV, minV),
      dx: (hash(i, 7) - 0.5) * 0.0009, amp: 0.011 + hash(i, 8) * 0.016, w: 0.06 + hash(i, 9) * 0.05,
      ph: hash(i, 10) * 6.28, rot0: n.ang * 0.28 + (hash(i, 11) - 0.5) * 0.55,
      spin: (hash(i, 12) - 0.5) * 0.22, h: hash(i, 13),
      treeCell: viewCell,                             // col 0 front, col 1 3/4, col 2 true side profile
      fallCell: 3 + Math.floor(hash(i, 18) * 3),      // cols 3-5: loose single falling petal/trumpet
      // Organic apical-dominance panicle size hierarchy (~3.5x range: small side florets -> bold hero crowns)
      sz: (48 + hash(i, 34) * 18) * n.scale,
      fallSz: 22 + Math.pow(hash(i, 35), 1.35) * 26,
      fgSwoop, fgPass, zPeak,
      fgSweep: (hash(i, 84) - 0.5) * (fgPass ? 0.40 : 0.14),
      fgPend: 0.018 + hash(i, 85) * 0.022,
    };
  });

  return { flowerNodes, lastIdx };
}

// Opening order inside a window: 0..1 by `born` (smaller opens earlier, then by arc fraction), null for a pack without phenology
function bornRank(raw) {
  if (!raw.length || !raw.some(n => n.born !== undefined)) return null;
  const ix = raw.map((_, i) => i).sort((a, b) => ((raw[a].born ?? 0) - (raw[b].born ?? 0)) || ((raw[a].s ?? 0) - (raw[b].s ?? 0)) || a - b);
  const out = new Array(raw.length);
  ix.forEach((k, r) => { out[k] = r / raw.length; });
  return out;
}
// the node of the last piece: the year's kind (else the first kind the tree has), welded to a point of the bare tree
function pickLast(rawLeaves, rawFlowers, rawFruits) {
  const by = { leaf: rawLeaves, flower: rawFlowers, fruit: rawFruits || [] };
  for (const kind of [Y.last.type, 'flower', 'fruit', 'leaf']) {
    if (!by[kind].length || !F3) continue;
    const idx = F3.lastFlowerIndex(by[kind]);
    if (idx >= 0) return { kind, idx };
  }
  return null;
}
// the set that draws the last piece
function lastSetFor(kind) {
  const list = kind === 'leaf' ? SP.L : kind === 'fruit' ? SP.R : SP.F;
  return Y.last.set && list.includes(Y.last.set) ? Y.last.set : (kind === 'fruit' ? SP.R[0] : chimName(kind === 'leaf' ? 2 : 3));
}
const hangOf = name => !!(F3 && name && F3.hangs(name));
// the fields every node of an E2 organ shares: pose, plane, lighting tier, flutter constants
function baseNode(n, i, salt, leafLike) {
  const nx = n.nx ?? 0, ny = n.ny ?? 0.5, nz = n.nz ?? 0.85;
  const tx = n.tx ?? Math.cos(n.ang), ty = n.ty ?? -Math.sin(n.ang);
  const anz = Math.abs(nz), viewMode = anz > 0.62 ? 0 : (anz > 0.36 ? 1 : 2);
  const viewCell = leafLike ? viewMode * 2 + (hash(i, 26) < 0.5 ? 0 : 1) : viewMode;
  const ndotl = nx * -0.46 + ny * 0.76 + nz * 0.46;
  return {
    i, x0: n.x, y0: n.y, z0: n.z, layer: n.layer || 0, gen: n.gen || 0, ang: n.ang, tx, ty, tz: n.tz || 0, nx, ny, nz, viewMode, viewCell,
    shadeTier: ndotl < 0.16 ? 0 : (ndotl < 0.60 ? 1 : 2), scale: n.scale, flip: n.flip, cell: viewCell, treeCell: viewCell,
    dx: (hash(i, 7 + salt) - 0.5) * 0.001, amp: 0.011 + hash(i, 8 + salt) * 0.016, w: 0.058 + hash(i, 9 + salt) * 0.05, ph: hash(i, 10 + salt) * 6.28,
    rot0: n.ang * 0.3 + (hash(i, 11 + salt) - 0.5) * 0.5, spin: (hash(i, 12 + salt) - 0.5) * 0.22, h: hash(i, 13 + salt),
    fgSwoop: false, fgPass: false, zPeak: n.z, fgSweep: 0, fgPend: 0,
  };
}
// flowers and catkins of an E2 year: each opens at its own frame inside `on` (older first), tries sets until its lock frame, then
// stays (held on the bare tree) or lets go inside `fall`
// When the kind held on the bare tree is also the kind of the last piece, its pieces let go one by one as the wind rises (2176 to 2270),
// so that exactly the last one is left to let go at 2280; kinds kept that are not the last piece's stay through the ending.
function winterRel(kind, i) {
  return Y.last && Y.last.type === kind && Y.winter.keeps.includes(kind) ? 2176 + Math.floor(hash(i, 73) * 94) : 1e9;
}
function nodeFlowers(raw, lastIdx) {
  const FY = Y.flower, rk = bornRank(raw), early = Y.first === 'flower', w0 = Y.win.flower[0];
  const order = raw.map((_, i) => i).sort((a, b) => hash(a, 3) - hash(b, 3));
  const lock = new Array(raw.length);
  order.forEach((ni, r) => { lock[ni] = w0 + 20 + Math.floor(r / Math.max(1, raw.length) * 100); });
  return raw.map((n, i) => {
    const b = baseNode(n, i, 500, false);
    const isLast = i === lastIdx, held = !isLast && FY.hold > 0 && hash(i, 64) < FY.hold, wr = held ? winterRel(FY.kind, i) : 0;
    const uf = clamp((rk ? rk[i] : hash(i, 65)) + (hash(i, 66) - 0.5) * 0.12);
    const rel = isLast ? lastRel() : (held ? wr : FY.fall[0] + Math.floor(uf * (FY.fall[1] - FY.fall[0])));
    const flo = 0.068 + hash(i, 6) * 0.028, baseV = 0.0038 + hash(i, 5) * 0.0032;
    const minV = isLast || (held && wr >= 1e9) ? baseV : (n.y - flo) / Math.max(36, FY.land - rel);
    return Object.assign(b, {
      rel, flo, isLast, held: held && wr >= 1e9, v: Math.max(baseV, minV),
      showF: FY.on[0] + Math.floor((rk ? rk[i] : hash(i, 41)) * (FY.on[1] - FY.on[0])), lockF: lock[i],
      arrowF: early ? 480 + Math.max(0, b.gen - 5) * 34 + Math.floor(hash(i, 15) * 40) : 800 + Math.floor(hash(i, 41) * 120),
      fallCell: 3 + Math.floor(hash(i, 18) * 3), sz: (48 + hash(i, 34) * 18) * n.scale, fallSz: 22 + Math.pow(hash(i, 35), 1.35) * 26,
    });
  });
}
// fruit: fruitlet at `on` (staggered over 30 frames, older first), unripe, turning, ripe over `ripe`; each drops as a single fruit, or stays on
// the tree when held. The drop is never a volley: it starts at fall[0] and runs over FRUIT_SPAN frames (shorter when the gust is near), one
// fruit at a time at first and more as it goes on (share dropped = (time / span)^1.67, older fruit first).
function makeFruitNodes(raw, lastIdx) {
  const R = Y.fruit, rk = bornRank(raw);
  const plan = R.fall ? fruitPlan(raw.length) : null;
  return raw.map((n, i) => {
    const b = baseNode(n, i, 700, true);
    const isLast = i === lastIdx, held = !isLast && R.hold > 0 && hash(i, 67) < R.hold, wr = held || !R.fall ? winterRel('fruit', i) : 0;
    const uf = clamp((rk ? rk[i] : hash(i, 65)) + (hash(i, 66) - 0.5) * 0.2);
    const rel = isLast ? lastRel() : (held || !R.fall ? wr : R.fall[0] + Math.floor(Math.pow(uf, 0.6) * plan.span));
    return Object.assign(b, {
      rel, isLast, held: (held || !R.fall) && wr >= 1e9, quiet: !!plan && !isLast && !held && hash(i, 64) >= plan.share, showF: R.on + Math.floor((rk ? rk[i] : hash(i, 41)) * 30), ripeJ: hash(i, 68) * 0.3 * (R.ripe[1] - R.ripe[0]),
      big: hash(i, 69) < 0.4, flo: 0.066 + hash(i, 6) * 0.03, g: 1.4e-4 * (0.9 + 0.2 * hash(i, 70)),
      fallCell: Math.floor(hash(i, 18) * 6), sz: (34 + hash(i, 71) * 14) * n.scale, fallSz: 24 + hash(i, 72) * 12, arrowF: 0,
    });
  });
}
// the picture row of a fruit at frame f: fruitlet (1), unripe (2), turning (3), ripe (4) or ripe large (5)
function fruitRowFor(n, f) {
  const R = Y.fruit, u = (f - R.ripe[0] - n.ripeJ) / Math.max(20, (R.ripe[1] - R.ripe[0]) * 0.7);
  if (u < 0) return f < R.on + (R.ripe[0] - R.on) * 0.5 ? 1 : 2;
  return u < 0.34 ? 2 : u < 0.67 ? 3 : (n.big ? 5 : 4);
}
// a fruit's fall: plumb and unhurried, in the slow motion of the petals and leaves around it. Constant acceleration from rest, a drift of a
// fruit's width at most, less than half a turn on the way down, one low soft bounce whose length fits the same acceleration, then it lies (mode 2)
function evalFruitFall(p, a) {
  const tf = Math.sqrt(2 * Math.max(0, p.y0 - p.flo) / p.g), t = Math.min(a, tf), sway = 0.003 * Math.sin(p.w * 0.4 * t + p.ph) * (1 - Math.exp(-t / 40));
  const x = p.x0 + p.dx * t * 0.4 + sway, rot = p.rot0 + p.spin * t * 0.22;
  if (a < tf) return { x, y: p.y0 - 0.5 * p.g * a * a, z: p.z0, rot, sx: p.flip || 1, sy: 1, mode: 1, airMix: sm(a / 24), shearW: 0.35 };
  const tb = a - tf, bounce = tb < 26 ? tb / 26 : 1;
  return { x, y: p.flo + (tb < 26 ? 0.012 * 4 * bounce * (1 - bounce) : 0), z: p.z0, rot: rot + 0.3 * Math.min(1, bounce), sx: p.flip || 1, sy: 1, mode: 2, airMix: 1, shearW: 0.35 };
}
// what falls is the single fruit of the set (its row 6), not the picture of the sprig, in the manner of its kind: a heavy fruit drops with one
// low soft bounce; a magnolia seed (on its thread) a little lighter; a maple samara comes down at a steady speed, turning slowly and
// steadily; a willow seed in its down drifts and swings. Size and cell are the same in the air and on the ground; the position stays where
// it landed (no skating).
const FRUIT_KIND = { maple_samaras: 'samara', willow_capsules: 'fluff', magnolia_follicles: 'seed' };
const FRUIT_CELLS = { ume_fruit: [0, 1, 2, 3], apple_fruit: [0, 1, 2, 3, 4], cherry_fruit: [0, 1, 2, 3, 5], oak_acorns: [0, 1, 2, 3, 4], maple_samaras: [0, 1, 2, 3, 4, 5], magnolia_follicles: [0, 2, 4], willow_capsules: [0, 1, 3, 5] };
const FRUIT_AIR = { drop: 85, seed: 100, samara: 175, fluff: 325 };   // frames in the air from the middle of the crown
const FRUIT_HAND = 20, FRUIT_SPAN = 540, FRUIT_SZ = { drop: 0.6, seed: 0.5, samara: 0.8, fluff: 0.7 };
const FRUIT_CAP = { drop: 10, seed: 10, samara: 30, fluff: 30 };    // pieces in the air at the peak of the rate, by kind
const fruitKind = () => FRUIT_KIND[SP.R[0]] || 'drop';
const fruitCellOf = (name, n) => { const L = FRUIT_CELLS[name] || [0, 1, 2, 3, 4, 5]; return L[Math.floor(hash(n.i, 18) * L.length)]; };
// a tree with a height and a set with a real loose size draws one fruit at that size whatever the sprig's own scale (film3d.js sprite): the node's
// size goes in; otherwise the older sizes stand (a share of the sprig's size in the air, the node's loose size on the ground)
const looseTrue = () => !!(F3 && F3.looseSized(2, rrow(SP.R[0], 6)));
// the size a loose leaf or flower is given: the node's own size, which the film turns into the piece's true size; a set without a real size (the demo) keeps the loose size it has
const looseOf = (kind, row, n, old) => (F3 && F3.looseSized(kind, row) ? n.sz : old);
const fruitSize = n => (looseTrue() ? n.sz : n.sz * FRUIT_SZ[fruitKind()]);
const landedSize = n => (looseTrue() ? n.sz : n.fallSz);
// the single fruit hangs below the attachment of a pendulous sprig, above it on an upright one
const fruitDy = (n, hang) => (hang ? -0.35 : 0.3) * n.sz / W;
// the drop runs over FRUIT_SPAN frames (shorter when the gust is near); of n fruit only so many fall in view that FRUIT_CAP are in the air at
// the peak of the rate (share dropped = (time / span)^1.67); the sprigs of the others go quietly in place at the time they would have fallen
function fruitPlan(n) {
  const R = Y.fruit, kind = fruitKind(), air = FRUIT_AIR[kind], span = Math.max(120, Math.min(FRUIT_SPAN, 2150 - R.fall[0] - air));
  return { span, share: Math.min(1, FRUIT_CAP[kind] * span / (1.67 * air * Math.max(1, n))) };
}
const FRUIT_FALL = {
  drop: { g: 1, hop: 0.006, hopF: 22, spin: 0.22, amp: 0.003 },
  seed: { g: 0.75, hop: 0.004, hopF: 20, spin: 0.1, amp: 0.006 },
  samara: { vt: 0.0032, ramp: 18, amp: 0.012, rev: 0.075 },
  fluff: { vt: 0.0017, ramp: 30, amp: 0.022, swing: 0.5 },
};
function evalFruitDrop(p, y0, a, kind) {
  const K = FRUIT_FALL[kind], h = Math.max(0, y0 - p.flo), v = K.vt ? K.vt * (0.9 + 0.2 * hash(p.i, 70)) : 0, g = K.vt ? 0 : p.g * K.g;
  const air = K.vt ? h / v + K.ramp : Math.sqrt(2 * h / g), t = Math.min(a, air), ph = p.ph;
  const y = K.vt ? Math.max(p.flo, y0 - v * (t - K.ramp * (1 - Math.exp(-t / K.ramp)))) : y0 - 0.5 * g * t * t;
  const x = p.x0 + p.dx * t * 0.4 + K.amp * Math.sin((K.vt && !K.rev ? 0.045 : p.w * 0.4) * t + ph) * (1 - Math.exp(-t / 40));
  let rot = p.rot0 + (K.spin ? p.spin * t * K.spin : 0), sx = p.flip || 1;
  if (K.rev) { rot = p.rot0 + (hash(p.i, 29) < 0.5 ? -1 : 1) * K.rev * t; sx *= 0.75 + 0.25 * Math.cos(0.16 * t + ph); }
  if (K.swing) rot = p.rot0 * 0.3 + K.swing * Math.sin(0.04 * t + ph);
  if (a < air) return { x, y, z: p.z0, rot, sx, sy: 1, mode: 1, airMix: sm(a / 24), shearW: 0.35 };
  const tb = a - air, b = K.hop && tb < K.hopF ? tb / K.hopF : 1;
  return { x, y: p.flo + (K.hop && tb < K.hopF ? K.hop * 4 * b * (1 - b) : 0), z: p.z0, rot, sx, sy: 1, mode: 2, airMix: 1, shearW: 0.35 };
}

function buildFloraNodes() {
  floraSets = {};
  const byBranch = T.flora_by_branch;
  if (byBranch && typeof byBranch === 'object') {
    for (const [sp, entry] of Object.entries(byBranch)) {
      floraSets[sp] = compileFloraSet(entry.leaf_nodes || [], entry.flower_nodes || [], entry.last_flower_id, entry.fruit_nodes);
    }
  }
  if (!floraSets.B3) {
    floraSets.B3 = compileFloraSet(T.leaf_nodes || [], T.flower_nodes || [], T.last_flower_id, T.fruit_nodes);
  }
}

/* ───────────────────────── wind: sum of thirty cosines ───────────────────────── */
// The frequencies are the first thirty zero heights of the zeta function, used only as mutually incommensurate values.
const WIND_F = [14.134725, 21.02204, 25.010858, 30.424876, 32.935062, 37.586178, 40.918719, 43.327073, 48.005151, 49.773832,
  52.970321, 56.446248, 59.347044, 60.831779, 65.112544, 67.079811, 69.546402, 72.067158, 75.704691, 77.14484,
  79.337375, 82.910381, 84.735493, 87.425275, 88.809111, 92.491899, 94.651344, 95.870634, 98.831194, 101.317851];
const WIND_PH = WIND_F.map((_, j) => hash(j, 77) * 6.2832);
function wenv(f) {
  if (f < 800) return 0.12;
  if (f < 1120) return 0.30;
  if (f < 1280) return lerp(0.30, 1.0, (f - 1120) / 160);
  if (f < 1880) return 1.0;
  if (f < 2100) return 0.72;
  if (f < 2240) return lerp(0.72, 0.08, (f - 2100) / 140);
  return 0.05;
}
function windRange(pf, y, j0, j1) {
  const d = S.axis - 0.5, ad = Math.abs(d), H = clamp((y - 0.08) / 0.8, 0.02, 1), t = pf / FPS;
  const hi = Math.min(j1, WIND_F.length);
  let s = 0;
  for (let j = j0; j < hi; j++) {
    let a = 1;
    if (ad > 1e-4) a = (j & 1) === 0 ? Math.pow(H, d * 6) * (1 + ad * 6) : Math.max(0, 1 - ad * 6);
    s += a * Math.cos(WIND_F[j] * 0.06 * t + WIND_PH[j]);
  }
  return s / Math.sqrt(Math.max(1, hi - j0) / 2);
}
function windAt(pf, y) { return windRange(pf, y, 0, WIND_F.length); }

/* ───────────────────────── continuous 3D camera & cantilever C1 z-projection ───────────────────────── */
const H_BEND = GY - 0.08 * W; // ground datum GY -> crown apex span (860.16 px)
const BEND_STRIPS = 16, BEND_SH = W / BEND_STRIPS; // exact 64 px integer rows -> zero vertical seam
// Dedicated per-plane scratch canvases (BG, MID, FG) so Metal/WebKit GPU queues never alias across layers
const bendBufs = [0, 1, 2].map(() => {
  const b = mk(W, W), x = b.getContext('2d');
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'low';
  return { b, x };
});

// Euler-Bernoulli cantilever deflection: stiff rooted hardwood trunk, progressively flexible crown!
// - Slow lean + axis drag scales as h^3 (mid-trunk: 1.1%, fork: 8.5%, top: 100%)
// - Fast gust shake scales as h^4 (mid-trunk: 0.2%, fork: 3.7%, top: 100%)
function bendRaw(y, cam, shearW = 1.0) {
  if (y >= GY) return 0;
  const h = (GY - y) / H_BEND;
  const h2 = h * h;
  return H_BEND * shearW * (cam.leanSlow * h2 * h + cam.leanFast * h2 * h2);
}

// Exact shared 64 px piecewise-linear secant used identically by drawBentImages, projectPoint, and drawAngleMarkers
// -> strictly 0.000 px drift between photographic wood pixels and attached flora/vectors across the whole axis range [0.15, 0.85]!
function bendX(y, cam, shearW = 1.0) {
  if (Math.abs(cam.leanSlow) + Math.abs(cam.leanFast) < 1e-5 || y >= W) return 0;
  if (y <= 0) return bendRaw(0, cam, shearW);
  const k = Math.floor(y / BEND_SH);
  const y0 = k * BEND_SH;
  const b0 = bendRaw(y0, cam, shearW);
  const b1 = bendRaw(y0 + BEND_SH, cam, shearW);
  return b0 + ((b1 - b0) / BEND_SH) * (y - y0);
}

function pushIn(f) {
  if (REDUCED) return 1;
  if (f >= 1120 && f < 1280) return lerp(1, 1.045, sm((f - 1120) / 160));
  if (f >= 1280 && f < 2200) return 1.045;
  if (f >= 2200 && f < 2400) return lerp(1.045, 1, sm((f - 2200) / 200));
  return 1;
}

function camState(f, pf) {
  // Slow sideways orbit with a gentle rise and fall. Integer cycles over 2,560 frames: 4 cycles
  // (640 frames = 4 bars) sideways, 2 cycles (1,280 frames) vertically, so the loop has no seam.
  const th = (f / FRAMES) * 6.28318530718;
  const autoX = REDUCED ? 0 : Math.sin(th * 4);
  const autoY = REDUCED ? 0 : 0.45 * Math.sin(th * 2 + 0.6);
  const d = S.axis - 0.5;
  const we = wenv(f);
  // Pointer takes over from the orbit: at full deflection the camera sits exactly on the pointer value
  return {
    cx: autoX * (1 - Math.abs(S.plx)) + S.plx,
    cy: autoY * (1 - Math.abs(S.ply)) + S.ply * 0.8,
    leanSlow: d * 0.42 + we * 0.011 * windRange(pf, 0.85, 0, 8),
    leanFast: we * 0.011 * windRange(pf, 0.85, 8, WIND_F.length),
    zoom: pushIn(f),
  };
}

// Hinged 3D projection with cantilever bend. Each depth plane is scaled and sheared about its own hinge
// (the plane's join with the middle plane), so wood, guide, leaves and arrows on one plane stay registered.
// - airMix = 0 (perched on the tree / guides / arrows): matches renderBentToBuf + applyPlaneTransform
// - airMix 0 -> 1 (detached leaf/petal in flight): moves continuously to free-air camera parallax around the fork
function projCore(xn, yn, z, hx, hy, shearW, airMix, cam, o) {
  const pTree = 1 + z * 0.028;
  const pMacro = z > 0.36 ? Math.pow((z - 0.36) / 0.58, 1.48) * 1.18 : 0;
  const p = pTree + pMacro * airMix;
  const pY = p * (1 + cam.cy * z * PAR_Y * (1 - airMix * 0.5));
  const parShear = cam.cx * z * PAR_X * (1 - airMix);
  const freeX = cam.cx * z * PAR_AIR * airMix;
  const freeY = cam.cy * z * 14 * airMix;
  const y = (1 - yn) * W;
  const fx = hx + bendX(hy, cam, 1.0) * (1 - airMix);
  const xb = xn * W + bendX(y, cam, shearW);
  const q = o || {};
  q.x = fx + p * (xb - fx) + parShear * (hy - y) + freeX; q.y = hy + pY * (y - hy) + freeY; q.p = p;
  return q;
}

function projectPoint(xn, yn, z, shearW, airMix, cam, layer) {
  const i = layer + 1;
  return projCore(xn, yn, lerp(layer * 0.36, z, airMix), lerp(HX[i], FORK_X, airMix), lerp(HY[i], FORK_Y, airMix), shearW, airMix, cam);
}

// Guide vertex on plane `layer`, blended u (0..1) from the plane weights w0 at the chain's start
function projectChain(xn, yn, w0, layer, u, cam) {
  let z = 0, hx = 0, hy = 0;
  for (let i = 0; i < 3; i++) {
    const w = lerp(w0[i], i === layer + 1 ? 1 : 0, u);
    z += w * (i - 1) * 0.36; hx += w * HX[i]; hy += w * HY[i];
  }
  return projCore(xn, yn, z, hx, hy, 1.0, 0.0, cam);
}

function applyPlaneTransform(c, layer, cam) {
  const zLayer = layer * 0.36, i = layer + 1;
  const pTree = 1 + zLayer * 0.028;
  const pY = pTree * (1 + cam.cy * zLayer * PAR_Y);
  const parShear = cam.cx * zLayer * PAR_X;
  const hx = HX[i] + bendX(HY[i], cam, 1.0), hy = HY[i];
  // Hinged parallax shear + depth scale about the plane's bent hinge (hx, hy): zero displacement there
  c.translate(hx, hy);
  c.transform(pTree, 0, -parShear, pY, 0, 0);
  c.translate(-hx, -hy);
}

// Render 1 or more 1024×1024 plates with exact cantilever horizontal bend across 16 integer-row clipped strips.
// Uses identity integer clip() + 5-arg drawImage(img, 0, 0, W, W) (NEVER 9-arg source subrects under skew)
// and dedicated per-plane buffers so Safari/WebKit CoreGraphics and Chrome Metal never flip or alias layers!
function drawBentImages(c, imgs, dx, dy, a, cam, planeIdx) {
  if (!imgs.length || a <= 0) return;
  if (Math.abs(cam.leanSlow) + Math.abs(cam.leanFast) < 1e-5) {
    c.globalAlpha = a;
    for (let j = 0; j < imgs.length; j++) c.drawImage(imgs[j], dx, dy, W, W);
    c.globalAlpha = 1;
    return;
  }
  const { b, x } = bendBufs[planeIdx];
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, W, W);
  for (let k = 0; k < BEND_STRIPS; k++) {
    const y0 = k * BEND_SH;
    const b0 = bendRaw(y0, cam, 1.0);
    const b1 = bendRaw(y0 + BEND_SH, cam, 1.0);
    x.save();
    x.beginPath();
    x.rect(0, y0, W, BEND_SH);
    x.clip();
    if (b0 !== 0 || b1 !== 0) {
      const slope = (b1 - b0) / BEND_SH;
      x.transform(1, 0, slope, 1, b0 - slope * y0, 0);
    }
    for (let j = 0; j < imgs.length; j++) x.drawImage(imgs[j], 0, 0, W, W);
    x.restore();
  }
  c.globalAlpha = a;
  c.drawImage(b, dx, dy, W, W);
  c.globalAlpha = 1;
}

/* ───────────────────────── timeline helpers ───────────────────────── */
function seg(t, durs, seq) {
  let acc = 0;
  for (let i = 0; i < durs.length; i++) {
    if (t < acc + durs[i]) return { i, name: seq[i % seq.length], left: acc + durs[i] - t, dur: durs[i] };
    acc += durs[i];
  }
  const i = durs.length - 1; return { i, name: seq[i % seq.length], left: 0, dur: durs[i] };
}
const chimName = k => SP[KEYS[k]][S.chim[k]];
// Perched crown species schedule during Phase 5 flower fall (synced to the 3 audio species_flip hits: 1400, 1520, 1640)
// The demo (the film's own year): on the three species_flip hits the crown's flowers take the audition's other sets in turn and are the tree's own after them
const flipSets = () => { const own = chimName(3), o = audList(1).filter(s => s !== own); return o.length ? o : [own]; };
const fallSp = f => (F3 ? (Y.legacy && f >= 1400 && f < 1760 ? flipSets()[(f < 1520 ? 0 : f < 1640 ? 1 : 2) % flipSets().length] : chimName(Y.flower ? 3 : 2)) : f < 1400 ? chimName(3) : f < 1520 ? 'F1' : f < 1640 ? 'F2' : f < 1760 ? 'F3' : chimName(3));
// The audition passages' sets, in one place for the drawing and the caption: the set a leaf (i: its index) or a flower shows
// at frame f while it is still auditioning, the set the caption names for the leaves, and the set of the crown's flowers on the flower cuts.
// The film's own year changes the leaves' sets on every hit of its leaf passage (LEAF_HITS).
const leafHits = f => { let n = 0; while (n < LEAF_HITS.length && LEAF_HITS[n] <= f) n++; return n; };
const leafSetAt = (f, i) => { const al = audList(0); return al[(REDUCED ? Math.floor((f - Y.win.leaf[0]) / 48) : (Y.legacy ? leafHits(f) : Math.floor((f - Y.win.leaf[0]) / 10)) + i) % al.length]; };
const flowerSetAt = (f, i) => { const al = audList(1); return al[(REDUCED ? Math.floor((f - Y.win.flower[0]) / 48) : Math.floor((f - Y.win.flower[0]) / 10) + i) % al.length]; };
const leafHudSet = f => { const al = audList(0); return al[(Y.legacy ? leafHits(f) : Math.floor((f - Y.aud.leaf[0]) / 12)) % al.length]; };
const crownSetAt = f => { const al = audList(1), own = al.includes(chimName(3)) ? chimName(3) : al[al.length - 1]; return hitCycle(al, own, seg(f - 960, FL_D, FL_D).i, FL_D.length); };
function forceN(now) {
  let n = 0;
  for (let k = 0; k < 4; k++) if (lay[k].shown !== null) n = Math.max(n, k + 1);
  if (now < holdUntil) n = Math.max(n, holdK + 1);
  return n;
}
const effSp = (k, filmName) => (lay[k].shown !== null ? SP[KEYS[k]][lay[k].shown] : filmName || chimName(k));

/* ───────────────────────── composition helpers ───────────────────────── */
const memo = (k, fn) => { let v = cache.get(k); if (v === undefined) { v = fn() || null; cache.set(k, v); } return v; };
const maskedPlate = (name, reg) => memo(name + '|' + reg, () => {
  const p = plates[name], m = regions[reg]; if (!p || !m) return null;
  const c = mk(W, W), x = c.getContext('2d'); x.drawImage(p, 0, 0, W, W);
  x.globalCompositeOperation = 'destination-in'; x.drawImage(m, 0, 0); return c;
});
/* ───────────────────────── 3-plane tree & winter plates ───────────────────────── */
function resolvePhotoState(f, F) {
  let aud = null, tName = chimName(0), bName = null, dx = 0, dy = 0;
  const tVis = f >= 80 || F >= 1, bVis = f >= 320 || F >= 2;
  if (f < 2200) {
    if (f >= 80 && f < 160) {
      const s = seg(f - 80, TR_D, TR_S); tName = F3 ? F3.barkAt(f, 0) : hitCycle(TR_S, chimName(0), s.i, TR_D.length); aud = ['trunk', tName];
      dx = REDUCED ? 0 : Math.round((hash(s.i, 31) - 0.5) * 2);
      dy = REDUCED ? 0 : Math.round((hash(s.i, 32) - 0.5) * 2);
    } else if (f >= 160 && f < 168) { dy = 1 - sm((f - 160) / 8); }
    tName = effSp(0, tName); if (lay[0].shown !== null) aud = ['trunk', tName];
    if (bVis) {
      bName = chimName(1);
      if (f >= 320 && f < 480) { const s = seg(f - 320, BR_D, BR_S); bName = F3 ? F3.barkAt(f, 1) : hitCycle(BR_S, chimName(1), s.i, BR_D.length); aud = ['branch', bName]; }
      bName = effSp(1, bName); if (lay[1].shown !== null) aud = ['branch', bName];
    }
    // HUD audition states for leaves & flowers
    for (const [o, ci] of [['leaf', 2], ['flower', 3]]) {
      if (o === 'flower' && !Y.flower) continue;
      const w0 = Y.win[o][0], a0 = Y.aud[o][0], a1 = Y.aud[o][1];
      if (lay[ci].shown !== null && f >= w0) aud = [o, effSp(ci, null)];
      else if (f >= a0 && f < a1) {
        if (o === 'leaf') aud = ['leaf', leafHudSet(f)];
        else aud = ['flower', crownSetAt(f)];
      }
    }
    return { mode: 'grow', tVis, bVis, tName, bName, dx, dy, aud };
  }
  // Bars 15–16 (f2200–2480): weathered dying winter tree audition (W1–W4) -> locked W4 -> drains into vector guide
  let wName = 'W4', wA = 1;
  if (f >= 2200 && f < 2310 && Y.winter.state === 'pruned') {
    const s = seg(f - 2200, WN_D, WN_S);
    wName = s.name; aud = ['winter', wName];
    dx = REDUCED ? 0 : Math.round((hash(s.i, 51) - 0.5) * 2);
    dy = REDUCED ? 0 : Math.round((hash(s.i, 52) - 0.5) * 2);
  } else if (f >= 2400) {
    wA = textureOutAlpha(f);
  }
  return { mode: 'winter', wName, wA, dx, dy, aud };
}

function drawTreeLayer(f, ps, layer, cam) {
  const pIdx = layer + 1; // 0 = BG, 1 = MID, 2 = FG
  ctx.save();
  applyPlaneTransform(ctx, layer, cam);

  // Pure 3-plane photographic switching across EVERY tree species & life-cycle state (all layers 100% sharp!)
  if (ps.mode === 'winter') {
    if (ps.wA > 0) {
      const suf = layer < 0 ? '_bg' : (layer > 0 ? '_fg' : '_mid');
      const key = plates[ps.wName + suf] ? (ps.wName + suf) : (layer === 0 ? ps.wName : null);
      if (key && plates[key]) drawBentImages(ctx, [plates[key]], ps.dx, ps.dy, ps.wA, cam, pIdx);
    }
    ctx.restore();
    return;
  }

  if (!ps.tVis) { ctx.restore(); return; }

  if (!ps.bVis) {
    if (layer === 0 && plates[ps.tName]) drawBentImages(ctx, [plates[ps.tName]], ps.dx, ps.dy, 1, cam, pIdx);
    ctx.restore();
    return;
  }

  const suf = layer < 0 ? '_bg' : (layer > 0 ? '_fg' : '_mid');
  const bKey = plates[ps.bName + suf] ? (ps.bName + suf) : (layer === 0 ? ps.bName : null);
  if (layer < 0) {
    if (bKey && plates[bKey]) drawBentImages(ctx, [plates[bKey]], 0, 0, 1, cam, pIdx);
  } else if (layer > 0) {
    if (bKey && plates[bKey]) drawBentImages(ctx, [plates[bKey]], 0, 0, 1, cam, pIdx);
  } else if (bKey) {
    if (ps.tName === 'T4') {
      if (plates[bKey]) drawBentImages(ctx, [plates[bKey]], 0, 0, 1, cam, pIdx);
    } else {
      const imgs = [];
      const bu = maskedPlate(bKey, 'branchUp'), tl = maskedPlate(ps.tName, 'trunkLow');
      if (bu) imgs.push(bu);
      if (tl) imgs.push(tl);
      drawBentImages(ctx, imgs, 0, 0, 1, cam, pIdx);
    }
  }
  ctx.restore();
}

/* ───────────────────────── vector technical drawing & instanced growth arrows ───────────────────────── */
// Fraction of a primary limb already drawn by the trunk skeleton's stub with the same id
function stubFrac(b, tSk) {
  const st = tSk && tSk.byId[b.id];
  if (!st || !(b.poly.len > 0)) return 0.25;
  return clamp(st.poly.len / b.poly.len, 0.02, 0.98);
}

function drawSkeletonLayer(f, layer, sk, cam, tSk) {
  if (!sk) return;
  ctx.save();
  ctx.lineWidth = LW; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash([]);

  // Trunk + generation-by-generation growth scaffold (f0-480). Every chain is projected on its own plane
  // and only grows once its parent is complete, so the drawing is connected at every frame and camera angle.
  if (f < 480) {
    // the guide of a part goes once the part's photographic texture is in (the trunk's at 80, the branches' at 320) and stays gone
    const la = layer === -1 ? 0.72 : (layer === 0 ? 0.96 : 1.0);
    const brs = sk.byLayer[String(layer)] || [];
    for (const trunkPass of [true, false]) {
      const a = guideAlphaFlat(f, trunkPass);
      if (a <= 0.004) continue;
      ctx.strokeStyle = C.ink; ctx.globalAlpha = a * la;
      ctx.beginPath();
      for (const b of brs) {
        if ((sk.kind === 'trunk' || b.role === 'trunk') !== trunkPass) continue;
        let p = 0;
        if (sk.kind === 'trunk') {
          if (b.gen === 1) p = clamp((f - 10) / 50);
          else if (b.gen === 2) p = clamp((f - 60) / 20);
          else p = f >= 80 ? clamp((f - 76) / 6) : 0;
        } else if (b.role === 'trunk') {
          p = clamp((f - b.startF) / (b.endF - b.startF));
        } else {
          const p0 = b.primary ? stubFrac(b, tSk) : 0;
          if (f < GROW_EDGES[0]) p = b.primary ? p0 * clamp((f - 60) / 20) : 0;
          else p = p0 + (1 - p0) * sm((f - b.startF) / (b.endF - b.startF));
        }
        if (p <= 0) continue;
        pathPartial3D(ctx, b, p, cam);
      }
      ctx.stroke();
    }
  }

  ctx.globalAlpha = 1;
  ctx.restore();
}

// The two primary limbs (children of the trunk) with the largest subtree length
function topLimbs(sk) {
  if (sk.topLimbs) return sk.topLimbs;
  const sub = {};
  for (let i = sk.branches.length - 1; i >= 0; i--) {
    const b = sk.branches[i];
    sub[b.id] = (sub[b.id] || 0) + b.poly.len;
    if (b.parent) sub[b.parent] = (sub[b.parent] || 0) + sub[b.id];
  }
  sk.topLimbs = sk.branches.filter(b => b.primary).sort((a, c) => sub[c.id] - sub[a.id]).slice(0, 2);
  return sk.topLimbs;
}

// Point where the limb's polyline (bent like the wood) first reaches distance r from the fork
function limbPointAtRadius(b, fork, r, cam) {
  const pts = b.poly.pts;
  let px = pts[0][0] + bendX(pts[0][1], cam, 1.0), py = pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const qx = pts[i][0] + bendX(pts[i][1], cam, 1.0), qy = pts[i][1];
    if (Math.hypot(qx - fork[0], qy - fork[1]) >= r) {
      const ax = px - fork[0], ay = py - fork[1], vx = qx - px, vy = qy - py;
      const A = vx * vx + vy * vy, B = 2 * (ax * vx + ay * vy), C = ax * ax + ay * ay - r * r;
      const t = A > 0 ? clamp((-B + Math.sqrt(Math.max(0, B * B - 4 * A * C))) / (2 * A)) : 0;
      return [px + vx * t, py + vy * t];
    }
    px = qx; py = qy;
  }
  return [px, py];
}

// Angle labels and height marker (f60-480), measured on the active skeleton's own trunk and primary limbs
function drawAngleMarkers(f, sk, cam) {
  if (f < 40 || f >= 480 || !sk) return;
  const trunk = sk.branches.find(b => b.role === 'trunk');
  if (!trunk) return;
  // the arcs and the fork's labels belong to the branches' drawing: they go with its guide
  const trunkA = guideAlphaFlat(f, true), fadeOut = guideAlphaFlat(f, false);
  if (trunkA <= 0.004 && fadeOut <= 0.004) return;
  const g1 = trunk.poly.pts, forkRaw = g1[g1.length - 1];
  const fork = [forkRaw[0] + bendX(forkRaw[1], cam, 1.0), forkRaw[1]];
  ctx.save();
  ctx.lineWidth = LW; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash([]);

  // 1. Trunk height tick & datum callout (rises with the trunk's line, f40..60; it is the trunk's mark and goes with its guide before the texture at 80)
  const hU = clamp((f - 40) / 20);
  if (trunkA > 0.004) {
    const yTick = lerp(GY, fork[1], sm(hU));
    const xTick = lerp(g1[0][0], forkRaw[0], sm(hU)) + bendX(yTick, cam, 1.0);
    const hAlpha = 0.90 * trunkA;
    ctx.strokeStyle = C.cyan; ctx.globalAlpha = hAlpha;
    ctx.beginPath(); ctx.moveTo(xTick - 18, yTick); ctx.lineTo(xTick + 18, yTick); ctx.stroke();
    if (hU >= 0.85) {
      const hPct = Math.round(((GY - fork[1]) / W) * 100);
      ctx.fillStyle = C.cyan; ctx.globalAlpha = hAlpha * sm((hU - 0.85) / 0.15);
      ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(`H₁ ${hPct}%`, xTick + 24, yTick);
    }
  }

  // 2. Fork angle arcs + degree labels on the two largest primary limbs (sweep f160..200, hold through f455, fade f455..480).
  //    Each arc ends on the limb's drawn line at the arc radius.
  if (f >= 160 && fadeOut > 0.004) {
    const aU = sm(clamp((f - 160) / 40));
    const aAlpha = (f < 320 ? 0.92 : 0.78) * fadeOut;
    topLimbs(sk).forEach((b, idx) => {
      const r = 36 + (idx % 2) * 14;
      const [tx, ty] = limbPointAtRadius(b, fork, r, cam);
      const ang = Math.atan2(ty - fork[1], tx - fork[0]);
      const curAng = lerp(-Math.PI / 2, ang, aU);
      const ccw = ang < -Math.PI / 2;
      ctx.strokeStyle = C.cyan; ctx.globalAlpha = aAlpha;
      ctx.beginPath(); ctx.arc(fork[0], fork[1], r, -Math.PI / 2, curAng, ccw); ctx.stroke();
      // Endpoint tick dot on arc
      const ex = fork[0] + Math.cos(curAng) * r, ey = fork[1] + Math.sin(curAng) * r;
      ctx.fillStyle = C.cyan; ctx.beginPath(); ctx.arc(ex, ey, 2.2, 0, 6.2832); ctx.fill();
      // Degree readout outside the midpoint of the arc
      if (aU > 0.35) {
        const deg = Math.round(Math.abs(ang - (-Math.PI / 2)) * 180 / Math.PI);
        const midAng = lerp(-Math.PI / 2, ang, 0.55);
        const lx = fork[0] + Math.cos(midAng) * (r + 16);
        const ly = fork[1] + Math.sin(midAng) * (r + 16);
        ctx.fillStyle = C.cyan; ctx.globalAlpha = aAlpha * sm((aU - 0.35) / 0.65);
        ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = Math.cos(midAng) < 0 ? 'right' : 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${deg}°`, lx, ly);
      }
    });
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

// Crisp uniform-width instanced CAD vector arrow (zero circular pads!)
function strokeVectorArrow(x, y, ang, len, headLen, color, alpha) {
  if (len < 2 || alpha <= 0.01) return;
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const x2 = x + ca * len, y2 = y + sa * len;
  const wing = 0.48; // ~27.5 deg crisp engineering arrowhead
  const hx1 = x2 - Math.cos(ang - wing) * headLen, hy1 = y2 - Math.sin(ang - wing) * headLen;
  const hx2 = x2 - Math.cos(ang + wing) * headLen, hy2 = y2 - Math.sin(ang + wing) * headLen;
  ctx.strokeStyle = color; ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(x, y); ctx.lineTo(x2, y2);
  ctx.moveTo(hx1, hy1); ctx.lineTo(x2, y2); ctx.lineTo(hx2, hy2);
  ctx.stroke();
}

// Bloom arrows are red only on a white ground; on any other ground they are drawn in the page's ink. The ground is the page's
// --bg token unless a render sets another (an export composites onto its own).
let groundOverride = null;
const groundWhite = new Map();
function bloomColor() {
  const g = groundOverride || getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || C.bg;
  let w = groundWhite.get(g);
  if (w === undefined) {
    const c = document.createElement('canvas'); c.width = c.height = 1;
    const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = g; x.fillRect(0, 0, 1, 1);
    const d = x.getImageData(0, 0, 1, 1).data; w = d[0] > 250 && d[1] > 250 && d[2] > 250 && d[3] === 255; groundWhite.set(g, w);
  }
  return w ? C.coral : C.ink;
}

function drawGrowthArrows(f, layer, flora, cam, F) {
  const { leafNodes, flowerNodes } = flora;
  const depthAlpha = layer === -1 ? 0.80 : (layer === 0 ? 0.92 : 1.0);
  ctx.save();
  ctx.lineWidth = LW; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash([]);

  // 1. Leaf Growth Arrows (Bars 4-5, f480-815): cyan instanced axillary arrows at each leaf node
  if (f >= 330 && f < Math.max(815, Y.leaf.on[1] + 1)) {
    for (let i = 0; i < leafNodes.length; i++) {
      const n = leafNodes[i];
      if (n.layer !== layer) continue;
      const frac = arrowFrac(f, n, 0, F >= 3 || lay[2].shown !== null, kindOnset(flora, 0), arrowShare(flora, 0));
      if (frac <= 0.02) continue;
      const pt = projectPoint(n.x0, n.y0, n.z0, 1.0, 0.0, cam, n.layer);
      const len = (17 + (n.gen === 5 ? 5 : 0)) * pt.p * frac;
      strokeVectorArrow(pt.x, pt.y, n.ang, len, 5.5 * pt.p * Math.min(1, frac * 1.4), C.cyan, depthAlpha * (0.45 + 0.55 * frac));
    }
  }

  // 2. Flower Bloom Arrows (Bars 6-7, f800-1165): crisp red/coral terminal arrows on TOP overlay layer
  //    so every single arrow reads clearly over the leaves before retracting as its panicle bursts!
  if (f >= 330 && f < 1165) {
    ctx.lineWidth = 1.65;
    for (let i = 0; i < flowerNodes.length; i++) {
      const n = flowerNodes[i];
      if (n.layer !== layer) continue;
      const frac = arrowFrac(f, n, 1, F >= 4 || lay[3].shown !== null, kindOnset(flora, 1), arrowShare(flora, 1));
      if (frac <= 0.02) continue;
      const pt = projectPoint(n.x0, n.y0, n.z0, 1.0, 0.0, cam, n.layer);
      const len = 22 * pt.p * frac;
      strokeVectorArrow(pt.x, pt.y, n.ang, len, 6.8 * pt.p * Math.min(1, frac * 1.4), bloomColor(), depthAlpha * (0.55 + 0.45 * frac));
    }
  }

  ctx.globalAlpha = 1;
  ctx.restore();
}

function bracket(b) {
  const [x0, y0, x1, y1] = b, l = 20;
  ctx.setLineDash([]); ctx.strokeStyle = C.cyan; ctx.lineWidth = LW; ctx.beginPath();
  ctx.moveTo(x0, y0 + l); ctx.lineTo(x0, y0); ctx.lineTo(x0 + l, y0);
  ctx.moveTo(x1 - l, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + l);
  ctx.moveTo(x0, y1 - l); ctx.lineTo(x0, y1); ctx.lineTo(x0 + l, y1);
  ctx.moveTo(x1 - l, y1); ctx.lineTo(x1, y1); ctx.lineTo(x1, y1 - l);
  ctx.stroke();
}

/* ───────────────────────── 3-plane razor-sharp individual leaves & flowers ───────────────────────── */
const qBG = [], qMID = [], qFG_tree = [], qFG_air = [];
const vampRows = new Map();

function blitAtlas(tiers, shade, row, cell, x, y, size, rot, sx, sy, ox, oy, a) {
  const cells = tiers && tiers[shade];
  const k = cells && cells[(row - 1) * 6 + cell];
  if (!k || a <= 0.005) return;
  const ds = size * ATLAS_SC;
  ctx.save(); ctx.translate(x, y); if (rot) ctx.rotate(rot); ctx.scale(sx, sy); ctx.globalAlpha = a;
  ctx.drawImage(k, -ds * (0.5 + ox), -ds * (0.5 + oy), ds, ds); ctx.restore();
}
function drawQueue(q) {
  for (let i = 0; i < q.length; i++) {
    const it = q[i];
    blitAtlas(it.tiers, it.shade, it.row, it.cell, it.x, it.y, it.size, it.rot, it.sx, it.sy, it.ox, it.oy, it.a);
  }
}

// 3D film: the next pushSprite is a fallen organ in the scene frame (not turned with the tree) / one lying on the ground
let sceneNext = 0, landNext = 0, endFade = 1, lastDraw = false;     // endFade: the tree dissolves at the ending, every piece with it but the last
function pushSprite(tiers, row, cell, xn, yn, z, shearW, airMix, baseSize, rot, sx, sy, alpha, planeHint, cam, shade = 1, ox = 0, oy = 0) {
  const sc3 = sceneNext, ld3 = landNext; sceneNext = landNext = 0;
  if (!lastDraw) alpha *= endFade;
  if (alpha <= 0.005) return;
  if (F3) { F3.sprite(tiers === leafCells ? 0 : tiers === fruitCells ? 2 : 1, row, cell, xn, yn, z, airMix, baseSize, rot, sx, sy, alpha, shade, ox, oy, sc3, ld3); return; }
  const pt = projectPoint(xn, yn, z, shearW, airMix, cam, Math.min(planeHint, 1));
  const sz = baseSize * pt.p;
  if (pt.x < -sz * 1.5 || pt.x > W + sz * 1.5 || pt.y < -sz * 1.5 || pt.y > W + sz * 1.5) return;
  const item = { tiers, shade, row, cell, x: pt.x, y: pt.y, size: sz, rot, sx, sy, ox, oy, a: alpha, z };
  if (planeHint < 0) qBG.push(item);
  else if (planeHint === 0) qMID.push(item);
  else if (planeHint === 1) qFG_tree.push(item);
  else qFG_air.push(item);
}

// Unified C1-continuous 3D falling trajectory shared identically by BOTH flowers AND autumn leaves!
function evalFalling3D(p, a, fd, f, pf, isLeaf) {
  const exitFd = p.fgPass ? (p.y0 + 0.15) / Math.max(1e-4, p.v * 0.90) : fd;
  const falling = a < exitFd;
  // Smoothly settle landed z to ground carpet range so neither BG nor FG appears floating above/off datum
  const zLand = F3 ? p.z0 : (p.layer < 0 ? -0.14 : (p.fgSwoop ? 0.16 : (p.layer > 0 ? 0.10 : 0.0)));   // 3D film: it lands where it fell, around the trunk
  // Smoothly transition from fork-hinged wood lock (airMix=0, shearW=1.0) -> free-air flight (airMix=1, shearW=0.35)
  const airMix = sm(a / 24);
  const shearW = lerp(1.0, 0.35, airMix);
  const d = S.axis - 0.5;

  if (falling) {
    const u = clamp(a / fd, 0, 1.65);
    const u1 = Math.min(1, u);
    const windVal = windAt(pf, Math.max(0.06, p.y0 - p.v * a));
    let x, y, z, rot = p.rot0, sx = p.flip || 1, sy = 1;

    if (p.fgSwoop) {
      // Near-camera thermal glide: starts at branch z0 (+0.36), rises smoothly toward camera (up to zPeak 0.94)
      if (p.fgPass) {
        z = lerp(p.z0, p.zPeak, sm(clamp(u * 0.95, 0, 1)));
      } else {
        const arch = Math.sin(u1 * Math.PI);
        z = lerp(p.z0, zLand, sm(u1)) + (p.zPeak - p.z0 * 0.5) * arch * 0.72;
      }
      const zFrac = clamp((z - p.z0) / Math.max(0.15, p.zPeak - p.z0));
      const swing = (p.amp + p.fgPend * zFrac) * Math.sin(p.w * 0.85 * a + p.ph) * (1 - Math.exp(-a / 22));
      const cross = p.fgSweep * Math.pow(u1, 1.35) + wenv(f) * (0.006 + 0.009 * zFrac) * windVal;
      y = p.y0 - p.v * (p.fgPass ? 0.90 : 1.0) * a + 0.008 * zFrac * Math.cos(p.w * 0.85 * a + p.ph);
      x = p.x0 + p.dx * a + swing + cross + d * 0.25 * zFrac * (Math.max(0.08, y) - 0.08);
      const bank = Math.cos(p.w * 0.85 * a + p.ph);
      rot = p.rot0 + p.spin * a * 0.45 + 0.52 * bank;
      const pitch = 0.13 * a + p.ph;
      sx = (p.flip || 1) * (0.28 + 0.72 * Math.abs(Math.cos(pitch)));
      sy = 0.82 + 0.18 * Math.abs(Math.sin(pitch * 0.7));
      return { x, y, z, shearW, airMix, rot, sx, sy, mode: 1, planeHint: 2 };
    }

    // Standard BG / MID / FG plane fall (identical physics for flowers & leaves!)
    const settle = sm(clamp((u1 - 0.62) / 0.38, 0, 1));
    z = lerp(p.z0, zLand, settle);
    y = p.y0 - p.v * a;
    x = p.x0 + p.dx * a + p.amp * Math.sin(p.w * a + p.ph) * (1 - Math.exp(-a / 25))
      + wenv(f) * 0.005 * windVal * (1 - u1);
    if (isLeaf) {
      rot = p.rot0 + p.spin * a * 0.65 + 0.45 * Math.sin(p.w * 1.4 * a + p.ph);
      sx = (p.flip || 1) * Math.max(0.30, Math.abs(Math.cos(0.14 * a + p.ph)));
    } else {
      rot = p.rot0 + p.spin * a;
    }
    return { x, y, z, shearW, airMix, rot, sx, sy, mode: 1, planeHint: p.layer > 0 ? 2 : p.layer };
  }

  // Landed on ground carpet (close-pass swoopers exit cleanly off bottom/sides)
  if (p.fgPass) return null;
  const x = p.x0 + p.dx * fd + (p.fgSwoop ? p.fgSweep : 0) + p.amp * Math.sin(p.w * fd + p.ph);
  const rot = isLeaf ? (p.rot0 + p.spin * fd * 0.35) : p.rot0;
  return { x, y: p.flo, z: zLand, shearW: 0.35, airMix: 1.0, rot, sx: p.flip || 1, sy: 0.55, mode: 2, planeHint: p.layer > 0 ? 2 : p.layer };
}

// 3D film: a tree with more attached pieces than the first tree (demo3d: 298 leaf, 371 flower, none of fruit) lets only an even share of them
// go, so the air and the ground carry about what that tree shows (a leaf piece lets go of two loose pieces, the others of one; at most
// FALL_CAP loose pieces of a kind and FALL_TOTAL in all). The share is picked by a hash of the piece, so it is the same every loop, by jump or
// by play; a piece outside it leaves the tree at its release frame without a loose piece. kind: 0 leaf, 1 flower, 2 fruit.
const FALL_CAP = [596, 371, 120], FALL_TOTAL = 970, FALL_PER = [2, 1, 1];
function fallShares(flora) {
  if (flora.fallShareFor !== flora.leafNodes) {
    const nodes = [flora.leafNodes, flora.flowerNodes, flora.fruitNodes || []];
    const sh = nodes.map((a, k) => (a.length ? Math.min(1, FALL_CAP[k] / (FALL_PER[k] * a.length)) : 1));
    const tot = nodes.reduce((s, a, k) => s + a.length * FALL_PER[k] * sh[k], 0), g = Math.min(1, FALL_TOTAL / Math.max(1, tot));
    flora.fallShare = sh.map(v => v * g); flora.fallShareFor = flora.leafNodes;
  }
  return flora.fallShare;
}
function letsGo(flora, kind, n) {
  if (!F3) return true;
  const sh = fallShares(flora)[kind];
  return sh >= 1 || hash(n.i, 160 + kind) < sh;
}

function collectFlora(f, pf, F, flora, cam) {
  const { leafNodes, flowerNodes, fruitNodes, lastFlower, lastKind } = flora;
  qBG.length = 0; qMID.length = 0; qFG_tree.length = 0; qFG_air.length = 0;
  const cnt = [0, 0, 0];
  S.sprCount = cnt;
  if (!leafCells.length || !flowerCells.length) return;   // (3D film: placeholders, the atlases live on the GPU)

  const vampFall = S.vamp && f >= 1280 && f < 1760;
  const leafOverride = lay[2].shown !== null;
  const flowerOverride = lay[3].shown !== null;
  // what stays on the bare tree is on it until the wood goes (2400..2480)
  const keepA = Y.winter.state === 'whole' ? (f < 2400 ? 1 : f < 2480 ? 1 - sm((f - 2400) / 80) : 0) : 1;

  /* ── 1. INDIVIDUALLY PLACED LEAVES (grow f640, audition -> lock f660–795, turn autumn f1920–2000, fall f1968–2165, carpet fade f2166–2198) ── */
  const leavesActive = (f >= Y.leaf.on[0] && f < (Y.leaf.hold > 0 || (!Y.legacy && Y.last.type === 'leaf') ? 2480 : 2200)) || (F >= 3 && f < 2200);   // 3D film: the carpet is the gust's from 2168 on
  const leafGroundFade = F3 || f < 2166 ? 1 : 1 - sm((f - 2166) / 32);
  if (leavesActive) {
    const lockedSp = effSp(2, null);
    for (let i = 0; i < leafNodes.length; i++) {
      const n = leafNodes[i];
      // Before f1968 or when forced early by director spin: perched on its exact branch node
      if (n.isLast && f >= lastRel()) continue;   // the last piece is the tumble of section 3 from its release
      const a = f - n.rel;
      if (a < 0) {
        // Growth pop during Bars 5-6 (f640-800)
        let pop = 1, row = lrow(lockedSp, 1, i);
        if (f < Math.max(n.growF + 14, n.lockF) && !leafOverride && F < 3) {
          if (f < n.growF) continue;
          pop = sm((f - n.growF) / 14);
          if (f < n.lockF) row = lrow(leafSetAt(f, n.i), 1, i);
        } else if (f >= n.turnF && !leafOverride) {
          // Organic individual autumn turn on the node: green (Row 1) -> gold/amber (Row 4) -> fiery crimson (Row 5)
          const dt = f - n.turnF;
          if (dt >= 32) row = lrow(lockedSp, 5, i);
          else if (dt >= 0) row = lrow(lockedSp, 4, i);
        }
        if (pop <= 0.01) continue;
        const w = windAt(pf, n.y0) * (0.45 + 0.75 * clamp((n.y0 - 0.40) / 0.50));
        // Stem base stays strictly welded to its exact wood twig pixel; wind bends rotationally around the petiole!
        const lhang = hangOf(lockedSp), pose = computeNormalPose(n, true, cam, 0.24 * w * wenv(f) + (lhang ? 0.07 * Math.sin(pf * 0.045 + n.ph) * (0.5 + wenv(f)) : 0), lhang);
        cnt[0]++;
        pushSprite(leafCells, row, pose.cell, n.x0, n.y0, n.z0, 1.0, 0.0, n.sz * pop, pose.rot, pose.sx * pop, pose.sy * pop, keepA, n.layer, cam, pose.shade, pose.ox, pose.oy);
      } else {
        // Detached! Breaks into 2 individual crisp autumn leaves (Row 6) falling all the way to ground carpet -> smooth fade f2166..2198!
        // 3D film: it falls in the scene frame from where it let go (the tree's own yaw at its release frame)
        if (!letsGo(flora, 0, n)) continue;
        const sn = F3 ? F3.releaseNode(n) : n;
        const fd = (n.y0 - n.flo) / n.v;
        const st1 = evalFalling3D(sn, a, fd, f, pf, true);
        if (st1) {
          const al1 = st1.mode === 2 ? leafGroundFade : 1;
          if (al1 > 0.01) {
            cnt[st1.mode]++;
            sceneNext = F3 ? 1 : 0; landNext = st1.mode === 2 ? 1 : 0;
            pushSprite(leafCells, lrow(lockedSp, 6, i), n.fallCell1, st1.x, st1.y, st1.z, st1.shearW, st1.airMix, looseOf(0, lrow(lockedSp, 6, i), n, n.fallSz), st1.rot, st1.sx, st1.sy, al1, st1.planeHint, cam);
          }
        }
        // Companion single leaf slightly offset in phase & velocity from the same sprig
        const a2 = a - 6;
        if (a2 >= 0) {
          const p2 = {
            x0: sn.x0 + (hash(i, 91) - 0.5) * 0.022, y0: n.y0 + (hash(i, 92) - 0.5) * 0.018,
            z0: sn.z0, layer: n.layer, flo: clamp(n.flo + (hash(i, 93) - 0.5) * 0.014, 0.055, 0.105),
            v: n.v * (0.90 + hash(i, 94) * 0.22), dx: -n.dx * 0.8, amp: n.amp * 1.15, w: n.w * 0.92,
            ph: n.ph + 2.1, rot0: n.rot0 + 1.1, spin: -n.spin * 0.9, flip: -n.flip,
            fgSwoop: false, fgPass: false, zPeak: sn.z0, fgSweep: 0, fgPend: 0,
          };
          const fd2 = (p2.y0 - p2.flo) / p2.v;
          const st2 = evalFalling3D(p2, a2, fd2, f, pf, true);
          if (st2) {
            const al2 = st2.mode === 2 ? leafGroundFade : 1;
            if (al2 > 0.01) {
              cnt[st2.mode]++;
              sceneNext = F3 ? 1 : 0; landNext = st2.mode === 2 ? 1 : 0;
              pushSprite(leafCells, lrow(lockedSp, 6, i), n.fallCell2, st2.x, st2.y, st2.z, st2.shearW, st2.airMix, looseOf(0, lrow(lockedSp, 6, i), n, n.fallSz) * 0.88, st2.rot, st2.sx, st2.sy, al2, st2.planeHint, cam);
            }
          }
        }
      }
    }
  }

  /* ── 2. INDIVIDUALLY PLACED FLOWERS (audition f960–1080, buds f1080–1120, bloom f1120–1160, fall f1280–1916) ── */
  // Perched flowers switch species on the tree (audio species_flip cues AND live F-control spins/chimera);
  // once detached & mid-flight (or landed), every flower latches its release species s.detRow and NEVER switches!
  const flowersActive = Y.flower && Y.flower.style === 'crown' && ((f >= 960 && f < 1916) || (F >= 4 && f < 1916) || (F3 && f >= 1916 && f < 2200));   // 3D film: the carpet is the gust's from 2168 on
  const groundFade = F3 || f < 1870 ? 1 : 1 - sm((f - 1870) / 44);
  const lockedFlowerRow = frow(chimName(3));
  if (!vampFall && vampRows.size) vampRows.clear();
  if (flowersActive) {
    let crownSp = chimName(3);
    if (flowerOverride) crownSp = effSp(3, null);
    else if (f >= 960 && f < 1080) crownSp = crownSetAt(f);
    else if (f >= 1280 && f < 1760) crownSp = fallSp(f);

    for (let i = 0; i < flowerNodes.length; i++) {
      const s = flowerNodes[i];
      if (s.isLast) continue; // Rendered continuously in Section 3 below (f960–2406, zero disappear/reappear!)
      if (vampFall && s.rel <= f) continue;
      const a = f - s.rel;
      if (a < 0 || f < 1280) {
        s.detRow = 0;
        if (s.ownF !== undefined && f < s.ownF) continue;
        // Perched on its exact BG/MID/FG branch pixel respecting its 3D surface normal (wind flexes rotationally around stem!)
        const w = windAt(pf, s.y0) * (0.45 + 0.75 * clamp((s.y0 - 0.40) / 0.50));
        const pose = computeNormalPose(s, false, cam, 0.26 * w * wenv(f));
        let row = frow(crownSp, 1, i), cell = pose.cell, pop = 1, sz = s.sz, ox = pose.ox, oy = pose.oy;
        if (s.ownF !== undefined && f < s.ownF + 14) pop = Math.min(pop, sm((f - s.ownF) / 14));
        if (!flowerOverride && F < 4) {
          if (f >= 1080 && f < 1120) {
            // Silent inhale: tight closed coral buds poised on tips
            row = frow(crownSp, F3 ? 4 : 5, i); cell = 0; sz = s.sz * (F3 ? 0.80 : 0.62); ox = 0; oy = 0.22;
          } else if (f >= 1120 && f < 1165) {
            const u = clamp((f - s.popF) / 14);
            if (u <= 0) { row = frow(crownSp, F3 ? 4 : 5, i); cell = 0; sz = s.sz * (F3 ? 0.80 : 0.62); ox = 0; oy = 0.22; }
            else if (u < 0.45) { row = frow(crownSp, F3 ? 4 : 5, i); cell = F3 ? 0 : 1; pop = lerp(0.70, 0.95, u / 0.45); ox = 0; oy = 0.18; }
            else { row = lockedFlowerRow; pop = lerp(0.85, 1.0, (u - 0.45) / 0.55); }
          }
        }
        cnt[0]++;
        if (F3 && !flowerOverride && F < 4 && f >= 1180 && a > -50) { row = frow(crownSp, 6, i); pop = 1; }   // spent, just before it lets go
        pushSprite(flowerCells, row, cell, s.x0, s.y0, s.z0, 1.0, 0.0, sz * pop, pose.rot, pose.sx * pop, pose.sy * pop, 1, s.layer, cam, pose.shade, ox, oy);
      } else if (s.heroDrop && !vampFall) {
        // Real perched flower node dropping plumb on prime steps 37, 41, 43, 47 — latches its release species permanently!
        const h = s.heroDrop, sn = F3 ? F3.releaseNode(s) : s;
        if (!s.detRow) s.detRow = frow(a < 8 ? crownSp : fallSp(s.rel), 1, i);
        const row = s.detRow;
        const w0 = windAt(s.rel, s.y0) * (0.45 + 0.75 * clamp((s.y0 - 0.40) / 0.50));
        const p0 = computeNormalPose(s, false, cam, 0.26 * w0 * wenv(s.rel));
        const airMix = sm(clamp(a / 14));
        const signX = p0.sx < 0 ? -1 : 1;
        let y, sx, sy, al = 1, landed = 0;
        if (a < h.dur) {
          y = s.y0 - (s.y0 - h.flo) * (a / h.dur) ** 2;
          sx = lerp(p0.sx, signX, airMix);
          sy = p0.sy;
          cnt[1]++;
        } else {
          y = h.flo;
          sx = signX * (a < h.dur + 2 ? 1.3 : 1.0);
          sy = a < h.dur + 2 ? 0.6 : 0.8;
          al = groundFade; landed = 1;
          if (al > 0.01) cnt[2]++;
        }
        if (al <= 0.01) continue;
        const sz = lerp(s.sz, Math.max(46, Math.min(68, s.sz * 0.9)), airMix);
        const rot = lerp(p0.rot, 0, airMix);
        const ox = lerp(p0.ox, 0, airMix);
        const oy = lerp(p0.oy, 0, airMix);
        sceneNext = F3 ? 1 : 0; landNext = landed;
        pushSprite(flowerCells, row, p0.cell, sn.x0, y, lerp(sn.z0, 0.04, airMix), lerp(1.0, 0.35, airMix), airMix, sz, rot, sx, sy, al, 0, cam, p0.shade, ox, oy);
      } else {
        // Detached! Falls on its BG / MID / FG depth plane — latches s.detRow on release and NEVER switches mid-flight or on ground!
        const fd = (s.y0 - s.flo) / s.v;
        const st = evalFalling3D(F3 ? F3.releaseNode(s) : s, a, fd, f, pf, false);
        if (!st) continue;
        if (!s.detRow) s.detRow = frow(a < 8 ? crownSp : fallSp(s.rel), 1, i);
        const row = s.detRow;
        if (st.mode === 1 && !s.fgSwoop) {
          if (row === 2) st.rot = 0.55 * Math.sin(s.w * a * 1.3 + s.ph);
          else if (row === 3) { st.rot = s.rot0 + s.spin * a * 0.6; st.sx = s.flip * Math.max(0.28, Math.abs(Math.cos(0.17 * a + s.ph))); }
        }
        const al = (st.mode === 2 || (s.fgPass && f >= 1870)) ? groundFade : 1;
        if (al <= 0.01) continue;
        cnt[st.mode]++;
        const cell = st.mode === 1 && hash(i, 49) < 0.28 && !(F3 && F3.looseSized(1, row)) ? s.treeCell : s.fallCell;   // a set with a true loose size lets go single pieces only: a whole sprig is never drawn falling
        sceneNext = F3 ? 1 : 0; landNext = st.mode === 2 ? 1 : 0;
        pushSprite(flowerCells, row, cell, st.x, st.y, st.z, st.shearW, st.airMix, looseOf(1, row, s, s.fallSz), st.rot, st.sx, st.sy, al, st.planeHint, cam);
      }
    }

    if (vampFall) vampRain(pf, flora, cam, cnt, flowerOverride);
  }

  /* ── 2b. FLOWERS AND CATKINS OF A YEAR READ FROM A PACK: each opens at its own frame, held ones stay on the bare tree ── */
  const FY = Y.flower;
  if (FY && FY.style === 'node' && flowerNodes.length && ((f >= FY.on[0] && f < 2480) || (F >= 4 && f < 2480))) {
    const lockedSet = effSp(3, null), w0 = Y.win.flower[0], forced = flowerOverride || F >= 4;
    for (let i = 0; i < flowerNodes.length; i++) {
      const s = flowerNodes[i];
      if (s.isLast && f >= lastRel()) continue;
      if (!forced && f < s.showF) continue;
      const a = f - s.rel;
      if (a < 0) {
        let set = lockedSet;
        if (!forced && f < s.lockF) set = flowerSetAt(f, s.i);
        if (keepA <= 0.01) continue;
        const hang = hangOf(set), u = forced ? 1 : clamp((f - s.showF) / 14);
        const w = windAt(pf, s.y0) * (0.45 + 0.75 * clamp((s.y0 - 0.40) / 0.50));
        const sway = hang ? 0.07 * Math.sin(pf * 0.045 + s.ph) * (0.5 + wenv(f)) : 0;
        const pose = computeNormalPose(s, false, cam, 0.26 * w * (F3 ? Math.max(wenv(f), F3.tremble(f)) : wenv(f)) + sway, hang);
        let row, cell = pose.cell, pop, ox = pose.ox, oy = pose.oy;
        if (u < 0.45) { row = frow(set, 4, i); cell = 0; pop = lerp(0.70, 0.95, u / 0.45); if (!hang) { ox = 0; oy = 0.18; } }
        else { row = frow(set, 1, i); pop = lerp(0.85, 1.0, (u - 0.45) / 0.55); }
        cnt[1]++;
        pushSprite(flowerCells, row, cell, s.x0, s.y0, s.z0, 1.0, 0.0, s.sz * pop, pose.rot, pose.sx * pop, pose.sy * pop, keepA, s.layer, cam, pose.shade, ox, oy);
      } else {
        if (!letsGo(flora, 1, s)) continue;
        const fd = (s.y0 - s.flo) / s.v;
        const st = evalFalling3D(F3 ? F3.releaseNode(s) : s, a, fd, f, pf, false);
        if (!st) continue;
        if (!s.detRow) s.detRow = frow(lockedSet, 1, i);
        const row = s.detRow;
        if (st.mode === 1) {
          if (row === 2) st.rot = 0.55 * Math.sin(s.w * a * 1.3 + s.ph);
          else if (row === 3) { st.rot = s.rot0 + s.spin * a * 0.6; st.sx = s.flip * Math.max(0.28, Math.abs(Math.cos(0.17 * a + s.ph))); }
        }
        cnt[st.mode]++;
        const cell = st.mode === 1 && hash(i, 49) < 0.28 && !(F3 && F3.looseSized(1, row)) ? s.treeCell : s.fallCell;   // a set with a true loose size lets go single pieces only: a whole sprig is never drawn falling
        sceneNext = F3 ? 1 : 0; landNext = st.mode === 2 ? 1 : 0;
        pushSprite(flowerCells, row, cell, st.x, st.y, st.z, st.shearW, st.airMix, looseOf(1, row, s, s.fallSz), st.rot, st.sx, st.sy, 1, st.planeHint, cam);
      }
    }
  }

  /* ── 2c. FRUIT: appears at fruit.on, ripens over fruit.ripe, drops heavily inside fruit.fall or hangs on the bare tree ── */
  const RY = Y.fruit;
  if (RY && fruitNodes && fruitNodes.length && f >= RY.on && f < 2520) {
    const setName = SP.R[0], hang = hangOf(setName);
    for (let i = 0; i < fruitNodes.length; i++) {
      const n = fruitNodes[i];
      if (f < n.showF) continue;
      if (n.isLast && f >= lastRel()) continue;
      const a = f - n.rel;
      if (a < 0) {
        if (keepA <= 0.01) continue;
        const pop = sm((f - n.showF) / 14) * (0.62 + 0.38 * clamp((f - RY.on) / Math.max(1, RY.ripe[1] - RY.on)));
        const w = windAt(pf, n.y0) * (0.45 + 0.75 * clamp((n.y0 - 0.40) / 0.50));
        const sway = hang ? 0.07 * Math.sin(pf * 0.045 + n.ph) * (0.5 + wenv(f)) : 0;
        const pose = computeNormalPose(n, true, cam, 0.24 * w * wenv(f) + sway, hang);
        cnt[0]++;
        let sprigA = keepA;
        if (!n.isLast && !n.quiet && a > -FRUIT_HAND) {
          // the sprig goes quietly as its fruit takes over: it fades out over the last FRUIT_HAND frames while the single fruit fades in on its place
          const u = sm((a + FRUIT_HAND) / FRUIT_HAND);
          sprigA = keepA * (1 - u);
          pushSprite(fruitCells, rrow(setName, 6), fruitCellOf(setName, n), n.x0, n.y0 + fruitDy(n, hang), n.z0, 1.0, 0.0, fruitSize(n), n.rot0, n.flip || 1, 1, keepA * u, n.layer, cam);
        }
        if (sprigA > 0.01) pushSprite(fruitCells, rrow(setName, fruitRowFor(n, f)), pose.cell, n.x0, n.y0, n.z0, 1.0, 0.0, n.sz * pop, pose.rot, pose.sx * pop, pose.sy * pop, sprigA, n.layer, cam, pose.shade, pose.ox, pose.oy);
      } else {
        if (n.quiet) {
          // a sprig whose fruit does not fall in view goes quietly: it fades out in place over 40 frames
          if (a < 40 && keepA > 0.01) {
            const pose = computeNormalPose(n, true, cam, 0, hang);
            cnt[0]++;
            pushSprite(fruitCells, rrow(setName, fruitRowFor(n, n.rel)), pose.cell, n.x0, n.y0, n.z0, 1.0, 0.0, n.sz, pose.rot, pose.sx, pose.sy, keepA * (1 - sm(a / 40)), n.layer, cam, pose.shade, pose.ox, pose.oy);
          }
          continue;
        }
        if (!letsGo(flora, 2, n)) continue;
        if (!n.isLast) {
          // the single fruit of the set falls from where the sprig hung, in the manner of its kind; it keeps its size to the ground
          const sn = F3 ? F3.releaseNode(n) : n, kd = evalFruitDrop(sn, sn.y0 + fruitDy(n, hang), a, fruitKind()), landD = kd.mode === 2;
          const alD = landD && !RY.wind ? (f < 2420 ? 1 : Math.max(0, 1 - (f - 2420) / 100)) : 1;
          if (alD <= 0.01) continue;
          cnt[kd.mode]++;
          sceneNext = F3 ? 1 : 0; landNext = landD && RY.wind ? 1 : 0;
          pushSprite(fruitCells, rrow(setName, 6), fruitCellOf(setName, n), kd.x, kd.y, kd.z, kd.shearW, kd.airMix, fruitSize(n), kd.rot, kd.sx, kd.sy, alD, 0, cam);
          continue;
        }
        const st = evalFruitFall(F3 ? F3.releaseNode(n) : n, a), landed = st.mode === 2;
        // a fruit that stays where it fell is not the gust's: it lies there and fades with the winter
        const al = landed && !RY.wind ? (f < 2420 ? 1 : Math.max(0, 1 - (f - 2420) / 100)) : 1;
        if (al <= 0.01) continue;
        cnt[st.mode]++;
        sceneNext = F3 ? 1 : 0; landNext = landed && RY.wind ? 1 : 0;
        pushSprite(fruitCells, rrow(setName, landed ? 6 : fruitRowFor(n, n.rel)), landed ? n.fallCell : n.viewCell, st.x, st.y, st.z, st.shearW, st.airMix, landed ? landedSize(n) : n.sz, st.rot, st.sx, st.sy, al, 0, cam);
      }
    }
  }

  /* ── 3. THE LAST FLOWER (f960–2406: welded to an actual MID branch pixel shared across B & W1–W4,
        stays continuously perched through bloom, flower fall, autumn, and winter audition,
        then detaches at f=2280 into a continuous 3D multi-angle aerodynamic tumble onto the seed dot) ── */
  const lastActive = lastFlower && (Y.legacy ? ((f >= 960 && f < 2406) || (F >= 4 && f < 2406)) : (f >= lastRel() && f < 2406));
  if (lastActive) {
    lastDraw = true;
    const s = lastFlower;
    let crownSp = chimName(3);
    if (flowerOverride) crownSp = effSp(3, null);
    else if (f >= 960 && f < 1080) crownSp = crownSetAt(f);
    else if (f >= 1280 && f < 1760) crownSp = fallSp(f);

    if (f < lastRel()) {
      s.detRow = 0;
      const w = windAt(pf, s.y0) * (0.45 + 0.75 * clamp((s.y0 - 0.40) / 0.50));
      const pose = computeNormalPose(s, false, cam, 0.26 * w * (F3 ? Math.max(wenv(f), F3.tremble(f)) : wenv(f)));
      let row = frow(crownSp, 1, 0), cell = pose.cell, pop = 1, sz = s.sz, ox = pose.ox, oy = pose.oy;
      if (!flowerOverride && F < 4) {
        if (f >= 1080 && f < 1120) {
          row = frow(crownSp, F3 ? 4 : 5, 0); cell = 0; sz = s.sz * (F3 ? 0.80 : 0.62); ox = 0; oy = 0.22;
        } else if (f >= 1120 && f < 1165) {
          const u = clamp((f - s.popF) / 14);
          if (u <= 0) { row = frow(crownSp, F3 ? 4 : 5, 0); cell = 0; sz = s.sz * (F3 ? 0.80 : 0.62); ox = 0; oy = 0.22; }
          else if (u < 0.45) { row = frow(crownSp, F3 ? 4 : 5, 0); cell = F3 ? 0 : 1; pop = lerp(0.70, 0.95, u / 0.45); ox = 0; oy = 0.18; }
          else { row = lockedFlowerRow; pop = lerp(0.85, 1.0, (u - 0.45) / 0.55); }
        }
      }
      cnt[0]++;
      pushSprite(flowerCells, row, cell, s.x0, s.y0, s.z0, 1.0, 0.0, sz * pop, pose.rot, pose.sx * pop, pose.sy * pop, 1, 0, cam, pose.shade, ox, oy);
    } else {
      const leafLike = lastKind !== 'flower', lcells = lastKind === 'leaf' ? leafCells : lastKind === 'fruit' ? fruitCells : flowerCells;
      if (!s.detRow) s.detRow = lastKind === 'leaf' ? lrow(lastSetFor('leaf'), 5, 0) : lastKind === 'fruit' ? rrow(lastSetFor('fruit'), 4) : frow(Y.legacy ? crownSp : lastSetFor('flower'), 1, 0);
      const lastRow = s.detRow;
      // Continuous C1 3D aerodynamic flutter & multi-angle tumble:
      // - Zero mirror pop: view sign crosses 0 ONLY while 100% on symmetric front view (cell 0, fixed sign0)!
      // - Zero view snap: stem-axis-aligned smooth crossfade across front (0) <-> 3/4 (1) <-> side (2)!
      // - Zero lighting pop: exact continuous linear blend between adjacent pre-lit studio tiers (0 <-> 1 <-> 2)!
      // 3D film: it lets go in the scene frame, from where the tree's own yaw at 2280 had it, and the wind tremble it had still counts
      const sn = F3 ? F3.releaseNode(s) : s;
      const w0 = windAt(lastRel(), s.y0) * (0.45 + 0.75 * clamp((s.y0 - 0.40) / 0.50));
      const wv0 = F3 ? Math.max(wenv(lastRel()), F3.tremble(lastRel())) : wenv(lastRel());
      const p0 = F3 ? F3.atRelease(lastRel(), () => computeNormalPose(s, leafLike, cam, 0.26 * w0 * wv0)) : computeNormalPose(s, leafLike, cam, 0.26 * w0 * wv0);
      const u = clamp((f - lastRel()) / (2400 - lastRel()));
      const airMix = sm(clamp(u * 8)); // smooth 15-frame release from wood pivot -> center of mass

      // Coupled aerodynamic banking glide: horizontal arcs slow descent on broadside swings & accelerate on edge turns
      const env = Math.sin(u * Math.PI); // 0 at u=0 (exact wood perch) and 0 at u=1 (exact seed dot)
      // 3D film (56 frames, 2344 to 2400): it starts slowly, falls on one clear sway to the left and the right and lands; the flat film keeps its longer glide
      const glidePhase = F3 ? u * 6.283185307 : u * 11.2;
      const swingX = F3 ? 0.085 * Math.sin(glidePhase) * Math.pow(env, 0.6)
        : (0.072 * Math.sin(glidePhase) + 0.024 * Math.sin(glidePhase * 1.9 + 0.6)) * Math.pow(env, 0.85);
      const dSwing = F3 ? 0.085 * 6.283185307 * Math.cos(glidePhase) * Math.pow(env, 0.6)
        : (0.072 * 11.2 * Math.cos(glidePhase) + 0.024 * 1.9 * 11.2 * Math.cos(glidePhase * 1.9 + 0.6)) * Math.pow(env, 0.85);
      const x = lerp(sn.x0, 0.5, sm(u)) + swingX;
      const liftPause = F3 ? 0 : 0.026 * Math.sin(glidePhase * 2) * env;
      const y = lerp(s.y0, 0.08, F3 ? u - 0.55 * Math.sin(6.283185307 * u) / 6.283185307 : Math.pow(u, 1.38)) + liftPause;
      const z = lerp(sn.z0, F3 ? 0.10 : 0.02, sm(clamp(u * 3))) + (F3 ? 0.05 : 0.09) * Math.sin(glidePhase * 0.85) * env;

      // Exact perched stem-axis & view tilt at u=0 so f=2279->2280 has ZERO snap
      const sign0 = p0.sx < 0 ? -1 : 1;
      const c0 = leafLike ? p0.cell >> 1 : p0.cell;
      const axis0 = p0.rot - Math.PI / 2 + sign0 * (c0 * Math.PI / 4);
      const tilt0 = sign0 * (c0 === 0 ? 0.0 : (c0 === 1 ? 0.5 : 1.0));
      const phi0 = Math.asin(clamp(tilt0, -1, 1));

      // Smooth 3D view tilt oscillating across [-1, +1] (side left <-> 3/4 left <-> front <-> 3/4 right <-> side right)
      const tumblePhase = phi0 + (F3 ? 5.4 * Math.pow(u, 1.1) : 10.6 * Math.pow(u, 1.15));
      const tilt = Math.sin(tumblePhase);
      const at = Math.abs(tilt);
      const tSign = tilt >= 0 ? 1 : -1;

      // Continuous world stem-axis orientation: smooth aerodynamic bank roll + graceful 3D tumble arc
      const bankAxis = Math.atan2(dSwing, 0.82) * 0.68 + 0.52 * Math.cos(tumblePhase) * env;
      const axis = axis0 + (bankAxis + 1.85 * Math.sin(u * Math.PI * 2.2) * env) * airMix;

      // Continuous foreshortening (smooth everywhere, never flips sign at non-zero width)
      const fshX = lerp(Math.abs(p0.sx), 0.84 + 0.16 * (1 - at), airMix);
      const fshY = lerp(p0.sy, 0.86 + 0.14 * Math.abs(Math.cos(tumblePhase * 0.65)), airMix);

      // Live studio directional lighting (high camera-left key L = (-0.46, 0.76, 0.46)) -> continuous lightF in [0, 2]
      const nxT = tilt * Math.cos(axis + Math.PI / 2);
      const nyT = Math.cos(tumblePhase * 0.7) * 0.45 + 0.45;
      const nzT = Math.sqrt(Math.max(0.04, 1 - tilt * tilt * 0.85));
      const nlT = Math.hypot(nxT, nyT, nzT) || 1;
      const ndotlT = (nxT * -0.46 + nyT * 0.76 + nzT * 0.46) / nlT;
      const lightTarget = clamp((ndotlT - 0.05) / 0.36, 0, 2);
      const lightF = lerp(p0.shade, lightTarget, sm(clamp(u * 6)));
      const shadeLo = Math.floor(lightF);
      const shadeHi = Math.min(2, shadeLo + 1);
      const shadeMix = lightF - shadeLo;

      // Stem-axis-aligned smooth view crossfade:
      // - Around tilt = 0 (at <= 0.10): 100% symmetric cell 0 with fixed sign0 -> ZERO mirror pop!
      // - Between 0<->1 (v in [0.20..0.80]) and 1<->2 (v in [1.20..1.80]): aligned smoothstep crossfade!
      const v = at * 2; // [0..2]
      const viewEntries = [];
      if (v <= 1) {
        const w1 = sm(clamp((v - 0.20) / 0.60));
        const w0 = 1 - w1;
        if (w0 > 0.005) viewEntries.push([0, sign0, w0]);
        if (w1 > 0.005) viewEntries.push([1, tSign, w1]);
      } else {
        const w2 = sm(clamp((v - 1.20) / 0.60));
        const w1 = 1 - w2;
        if (w1 > 0.005) viewEntries.push([1, tSign, w1]);
        if (w2 > 0.005) viewEntries.push([2, tSign, w2]);
      }

      const ox = lerp(p0.ox, 0, airMix);
      const oy = lerp(p0.oy, 0, airMix);
      const sc = 1 - sm(clamp((f - 2386) / 14));       // the piece shrinks into the seed dot as it lands (the dot is drawn from 2392)
      const sz = lerp(s.sz, 48, sm(clamp(u * 2.5)));
      if (sc > 0) {
        cnt[1]++;
        const shearW = lerp(1.0, 0.25, airMix);
        for (let ve = 0; ve < viewEntries.length; ve++) {
          const [vc, vsign, vw] = viewEntries[ve];
          const rotC = wrapPi(axis + Math.PI / 2 - vsign * (vc * Math.PI / 4));
          const cellAlpha = viewEntries.length === 1 ? 1.0 : Math.pow(vw, 0.65);
          // Exact pixel-matched continuous lighting blend between shadeLo and shadeHi
          sceneNext = F3 ? 1 : 0; pushSprite(lcells, lastRow, leafLike ? vc * 2 : vc, x, y, z, shearW, airMix, sz, rotC, vsign * fshX * sc, fshY * sc, cellAlpha, 0, cam, shadeLo, ox, oy);
          if (shadeMix > 0.01 && shadeHi !== shadeLo) {
            sceneNext = F3 ? 1 : 0; pushSprite(lcells, lastRow, leafLike ? vc * 2 : vc, x, y, z, shearW, airMix, sz, rotC, vsign * fshX * sc, fshY * sc, cellAlpha * shadeMix, 0, cam, shadeHi, ox, oy);
          }
        }
      }
    }
    lastDraw = false;
  }

  qBG.sort((a, b) => a.z - b.z);
  qMID.sort((a, b) => a.z - b.z);
  qFG_tree.sort((a, b) => a.z - b.z);
  qFG_air.sort((a, b) => a.z - b.z);
  S.depthCount = [qBG.length, qMID.length, qFG_tree.length + qFG_air.length];
}

function vampRain(pf, flora, cam, cnt, flowerOverride) {
  const { flowerNodes } = flora;
  const k1 = Math.floor(pf / 10);
  if (!flowerNodes.length) return;
  const minId = (k1 - 48) * 3;
  if (vampRows.size > 400) for (const k of vampRows.keys()) if (k < minId) vampRows.delete(k);
  for (let k = k1 - 45; k <= k1; k++) for (let j = 0; j < 3; j++) {
    const id = k * 3 + j, src = flowerNodes[Math.floor(hash(id, 41) * flowerNodes.length)];
    const fgSwoop = src.layer === 1 && !REDUCED && hash(id, 81) < 0.26;
    const fgPass = fgSwoop && hash(id, 82) < 0.72;
    const s = {
      x0: src.x0, y0: src.y0, z0: src.z0, layer: src.layer, rel: k * 10,
      v: 0.0033 + hash(id, 5) * 0.0026, flo: 0.07 + hash(id, 6) * 0.036,
      dx: (hash(id, 7) - 0.5) * 0.001, amp: 0.012 + hash(id, 8) * 0.018, w: 0.06 + hash(id, 9) * 0.05,
      ph: hash(id, 10) * 6.28, rot0: hash(id, 11) * 6.28, spin: (hash(id, 12) - 0.5) * 0.22,
      flip: hash(id, 13) < 0.5 ? 1 : -1, fgSwoop, fgPass,
      zPeak: fgSwoop ? (fgPass ? 0.64 + hash(id, 83) * 0.30 : 0.44 + hash(id, 83) * 0.14) : src.z0,
      fgSweep: (hash(id, 84) - 0.5) * (fgPass ? 0.40 : 0.14), fgPend: 0.018 + hash(id, 85) * 0.022,
    };
    const fd = (s.y0 - s.flo) / s.v, a = pf - s.rel;
    if (a < 0 || a > fd + 200) continue;
    const st = evalFalling3D(s, a, fd, pf, pf, false);
    if (!st) continue;
    let row = vampRows.get(id);
    if (!row) {
      const sp = (a < 8 && flowerOverride) ? effSp(3, null) : fallSp(s.rel);
      row = frow(sp, 1, id);
      vampRows.set(id, row);
    }
    cnt[st.mode]++;
    const al = a > fd + 150 ? 1 - (a - fd - 150) / 50 : 1;
    const cell = 3 + Math.floor(hash(id, 18) * 3);
    pushSprite(flowerCells, row, cell, st.x, st.y, st.z, st.shearW, st.airMix, 38, st.rot, st.sx, st.sy, al, st.planeHint, cam);
  }
}

/* ───────────────────────── master 3-plane render ───────────────────────── */
function render(f, pf) {
  endFade = textureOutAlpha(f);
  if (F3) { F3.render(f, pf); if (window.Rules3D) window.Rules3D.draw(f, ctx, W); return; }
  const sc = cv.width / W;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.setLineDash([]);
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, cv.width, cv.height);
  if (!S.ready) return;

  const now = performance.now(), F = f < 2200 ? forceN(now) : 0;
  hud.label = ''; hud.bin = ''; hud.aud = false; hud.brk = null;

  const cam = camState(f, pf);
  const ps = resolvePhotoState(f, F);
  const activeSp = ps.mode === 'winter' ? ps.wName : (ps.bName || chimName(1));
  setActiveFork(activeSp);
  const flora = activeFlora(ps.bName || chimName(1));
  collectFlora(f, pf, F, flora, cam);
  hudFor(f, ps.aud);

  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';

  // Unified camera zoom space across ALL 3 planes (BG -> MID -> FG)
  ctx.save();
  ctx.scale(sc, sc);
  ctx.translate(512, 560); ctx.scale(cam.zoom, cam.zoom); ctx.translate(-512, -560);

  // ── LAYER -1: BACKGROUND (rear wood -> BG individual leaves & terminal flowers)
  drawTreeLayer(f, ps, -1, cam);
  drawQueue(qBG);

  // ── LAYER 0: MIDGROUND (core trunk/limbs -> MID individual leaves & terminal flowers)
  drawTreeLayer(f, ps, 0, cam);
  drawQueue(qMID);

  // ── LAYER +1: FOREGROUND TREE (forward hero limbs -> FG perched leaves & terminal flowers)
  drawTreeLayer(f, ps, 1, cam);
  drawQueue(qFG_tree);

  // ── TOP ARCHITECTURAL OVERLAY LAYER:
  // 1. Vector guiding lines matching the EXACT active photographic tree on every switch (T1–T4, B1–B3, W1–W4)
  const sk = resolveSkeleton(f, ps);
  if (f < 480) {
    const tSk = skeletonSets[ps.tName];
    drawSkeletonLayer(f, -1, sk, cam, tSk);
    drawSkeletonLayer(f, 0, sk, cam, tSk);
    drawSkeletonLayer(f, 1, sk, cam, tSk);
  }
  // 2. Angle arcs, degree readouts & height markers cleanly ON TOP of all wood, flora & skeleton layers!
  if (f >= 40 && f < 480) {
    drawAngleMarkers(f, sk, cam);
  }
  // 3. Instanced cyan leaf arrows (f480–815) & red/coral flower arrows (f800–1165) cleanly ON TOP
  //    of all wood and leaf layers (in BG -> MID -> FG depth order); each is gone before its own piece begins to appear
  if (f >= 480 && f < 1165) {
    drawGrowthArrows(f, -1, flora, cam, F);
    drawGrowthArrows(f, 0, flora, cam, F);
    drawGrowthArrows(f, 1, flora, cam, F);
  }

  ctx.restore();

  // ── DRAFTING DATUM, CENTRE AXIS, SEED DOT, HUD BRACKETS
  ctx.save(); ctx.scale(sc, sc);
  ctx.lineWidth = LW; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = C.hair; ctx.globalAlpha = frameInOut(f); ctx.beginPath(); ctx.moveTo(0.06 * W, GY); ctx.lineTo(0.94 * W, GY); ctx.stroke(); ctx.globalAlpha = 1;
  // the dashed centre axis is part of the drawing: it goes when the trunk's texture is in, and returns with the drawing at the ending
  const axA = guideAlphaFlat(f, true);
  const axH = f < 10 ? f / 10 : f >= 2540 ? 1 - (f - 2540) / 20 : 1, top = 0.06 * W;
  if (axH > 0 && axA > 0.004) {
    const ax = S.axis * W;
    ctx.setLineDash([7, 9]); ctx.strokeStyle = S.axis === 0.5 ? C.hair : C.cyan; ctx.globalAlpha = axA;
    ctx.beginPath(); ctx.moveTo(ax, GY); ctx.lineTo(ax, GY - (GY - top) * axH); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
  }
  const dotA = dotAlpha(f);
  if (dotA > 0.004) {
    ctx.globalAlpha = dotA; ctx.fillStyle = C.coral; ctx.beginPath(); ctx.arc(AX, GY, 5, 0, 6.2832); ctx.fill(); ctx.globalAlpha = 1;
  }
  if (hud.brk) bracket(hud.brk);
  ctx.restore();

  // ── NEAR-CAMERA FOREGROUND BOKEH PASS (swings & flutters in front of tree and drafting plane)
  if (qFG_air.length) {
    ctx.save();
    ctx.scale(sc, sc);
    ctx.translate(512, 560); ctx.scale(cam.zoom, cam.zoom); ctx.translate(-512, -560);
    drawQueue(qFG_air);
    ctx.restore();
  }
}

/* ───────────────────────── HUD ───────────────────────── */
function hudFor(f, aud) {
  let label, bin = '', isAud = false;
  // a tree that leafs first has its second slot in the flower, or in the fruit when its flowers (catkins) come with the leaves
  const secFruit = !Y.legacy && Y.first === 'leaf' && !!Y.fruit && !(Y.flower && Y.flower.on[0] >= 800);
  const sp = n => (F3 ? BINOM[n] : (SINGLE && /^[TBW]/.test(n)) ? '' : BINOM[n]) || '';
  if (f < 160) label = '01 / TRUNK';
  else if (f < 480) label = '02 / BRANCH';
  else if (f < (Y.legacy ? 800 : 960)) label = Y.first === 'leaf' ? '03 / LEAF' : '03 / FLOWER';   // the first organ's slot, until the second organ's window opens
  else if (f < 1280) label = Y.first === 'leaf' ? (secFruit ? '04 / FRUIT' : Y.flower ? '04 / FLOWER' : (Y.fruit ? '04 / FRUIT' : '03 / LEAF')) : '04 / LEAF';
  else if (f < 1760) label = '05 / FALL';
  else if (f < 2200) label = '06 / TURN';
  else if (f < 2480) label = '07 / WINTER';
  else label = '01 / TRUNK';

  if (aud) {
    bin = (F3 && F3.ageLabel(f)) || sp(aud[1]); isAud = true;
    if (aud[0] === 'trunk') label = '01 / TRUNK';
    if (aud[0] === 'branch') label = '02 / BRANCH';
    const flowerFirst = !Y.legacy && Y.first === 'flower';   // the numbers count the stages in this tree's own order
    if (aud[0] === 'leaf') label = flowerFirst ? '04 / LEAF' : '03 / LEAF';
    if (aud[0] === 'flower') label = flowerFirst ? '03 / FLOWER' : '04 / FLOWER';
    if (aud[0] === 'winter') label = '07 / WINTER';
  }
  else if (f >= 160 && f < 320) bin = sp(chimName(0));
  else if (f >= 480 && f < 640) bin = sp(chimName(1));
  else if (f >= 800 && f < 960) bin = sp(chimName(Y.first === 'leaf' ? 2 : 3));
  else if (f >= 1080 && f < 1120 && Y.legacy) bin = '';
  else if (f >= 1120 && f < 1280) bin = secFruit ? sp(SP.R[0]) : sp(chimName(Y.first === 'leaf' ? (Y.flower ? 3 : 2) : 2));
  else if (f >= 1280 && f < 1760) bin = sp(fallSp(f));
  else if (f >= 1760 && f < 1920) bin = sp(chimName(Y.flower ? 3 : 2));
  else if (f >= 1920 && f < 2200) bin = SINGLE ? '' : LAGER;
  // a tree with one name through the film (every tree but the demo, which plays the chimera: F3.own() is its own timing) keeps it between the end of an audition and the next fixed window
  if (!bin && !isAud && F3 && F3.own() && f >= 160 && f < 1920) bin = sp(chimName(0));
  hud.label = label; hud.aud = isAud;
  const dl = S.axis - 0.5;
  hud.bin = bin + (Math.abs(dl) > 0.004 ? `${bin ? ' · ' : ''}<span class="off">LEAN ${dl > 0 ? '+' : '−'}${Math.abs(dl).toFixed(2)}</span>` : '');
  if (isAud) hud.brk = { trunk: trunkBox, branch: branchBox, leaf: leafBox, flower: flowerBox, winter: branchBox }[aud[0]] || null;
}

/* ───────────────────────── director controls ───────────────────────── */
let AC = null, sour = null;
function ac() {
  if (!AC) { const A = window.AudioContext || window.webkitAudioContext; if (A) AC = new A(); }
  if (AC && AC.state === 'suspended') AC.resume().catch(() => {});
  return AC;
}
function tone(fr, t0, dur, g, type) {
  const o = AC.createOscillator(), v = AC.createGain();
  o.type = type || 'sine'; o.frequency.value = fr;
  v.gain.setValueAtTime(0, t0); v.gain.linearRampToValueAtTime(g, t0 + 0.02); v.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(v); v.connect(AC.destination); o.start(t0); o.stop(t0 + dur + 0.05);
}
function click(freq, g) {
  if (!ac()) return;
  const n = AC.sampleRate * 0.012, b = AC.createBuffer(1, n, AC.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = AC.createBufferSource(), v = AC.createGain(); s.buffer = b; v.gain.value = g;
  s.connect(v); v.connect(AC.destination); s.start(); if (freq) tone(freq, AC.currentTime, 0.07, g * 0.6);
}
const SUS = [[233.08, 329.63, 196], [164.81, 196], [246.94, 277.18], [311.13, 349.23, 369.99]];
function lockChord(k, idx) {
  if (!ac()) return;
  const t = AC.currentTime;
  tone(73.42, t, 0.5, 0.18); tone(146.83, t, 1.4, 0.07); tone(220, t, 1.4, 0.06);
  if (idx === 0) tone(174.61, t, 1.4, 0.05);
  else tone(SUS[k][Math.min(idx - 1, SUS[k].length - 1)], t + 0.02, 1.6, 0.07, 'triangle');
}
function sourUpdate() {
  const ad = Math.abs(S.axis - 0.5);
  if (ad < 0.003 && !sour) return;
  if (!ac()) return;
  if (!sour) {
    const g = AC.createGain(); g.gain.value = 0; g.connect(AC.destination);
    const o1 = AC.createOscillator(), o2 = AC.createOscillator(); o1.type = o2.type = 'triangle'; o1.frequency.value = 146.83; o2.frequency.value = 220;
    o1.connect(g); o2.connect(g); o1.start(); o2.start(); sour = { g, o1, o2 };
  }
  sour.o1.frequency.value = 146.83 * (1 + (S.axis - 0.5) * 0.16); sour.o2.frequency.value = 220 * (1 - (S.axis - 0.5) * 0.22);
  sour.g.gain.value = Math.min(0.05, ad * 0.14);
}
function spinStart(k) {
  if (F3 && SP[KEYS[k]].length < 2) return;
  else if (SINGLE && k < 2) return;
  ac(); const L = lay[k];
  if (L.spin) return;
  L.spin = true; L.dec = null; if (L.shown === null) L.shown = S.chim[k]; L.next = performance.now() + IV; holdK = k; holdUntil = Infinity;
  syncUI(); S.dirty = true;
}
function spinStop(k) {
  const L = lay[k]; if (!L.spin) return;
  L.spin = false; L.dec = [250, 375, 560, 830]; L.next = performance.now() + L.dec.shift(); holdK = k; syncUI();
}
function stepLayers(now) {
  let act = false;
  for (let k = 0; k < 4; k++) {
    const L = lay[k]; if (L.shown === null) continue;
    act = true;
    while (L.shown !== null && now >= L.next) {
      const n = SP[KEYS[k]].length;
      if (L.spin) { L.shown = (L.shown + 1) % n; L.next += IV; click(0, 0.05); }
      else if (L.dec && L.dec.length) { L.shown = (L.shown + 1) % n; L.next = now + L.dec.shift(); click(0, 0.05); }
      else { S.chim[k] = L.shown; L.shown = null; L.dec = null; holdUntil = now + 2200; holdK = k; lockChord(k, S.chim[k]); syncUI(); }
    }
  }
  if (act) S.dirty = true;
}
function setChim(arr) {
  S.chim = arr.map((v, k) => (typeof v === 'string' ? Math.max(0, SP[KEYS[k]].indexOf(v)) : ((v % SP[KEYS[k]].length) + SP[KEYS[k]].length) % SP[KEYS[k]].length));
  S.dirty = true; syncUI();
}
function resetChim() { lay.forEach(l => { l.shown = null; l.spin = false; l.dec = null; }); holdUntil = 0; setChim([0, 0, 0, 0]); S.axis = 0.5; S.bv = 0; S.spring = false; S.px = S.py = S.plx = S.ply = 0; }

/* ───────────────────────── UI / clock ───────────────────────── */
const ui = { play: $('playBtn'), readout: $('readout'), playhead: $('playhead'), rule: $('rule'), ruleInfo: $('ruleInfo'), season: $('seasonName'), chim: $('chim'), label: $('hudLabel'), bin: $('hudBin') };
const SEASON = ['SEED', 'SEED', 'BRANCH', 'BRANCH', 'LEAF', 'LEAF', 'FLOWER', 'FLOWER', 'FALL I', 'FALL II', 'FALL III', 'FALL IV', 'STRIP', 'TURN & SHED', 'WEATHERED', 'WINTER', 'SEAM'];
// the species line under the page caption: common name, binomial and height of the tree on show (E2 packs only)
// plain: the year of a library tree (its trimmed year), which replaces the candidate counter: a tree that does not audition has none
let PLAIN = null;
function showSpecies(sp, plain) {
  const el = $('speciesLine');
  PLAIN = plain && sp ? { bin: String(sp.binomial || sp.common || '').toUpperCase() } : null;
  if (el) {
    el.hidden = !sp;
    if (sp) el.textContent = [sp.common, sp.binomial, sp.height_m > 0 ? `${(+sp.height_m).toFixed(1)} m tall` : ''].filter(Boolean).join(' · ');
  }
}
function applyPackMeta() {
  document.querySelectorAll('#layers .lay').forEach(b => {
    const fixed = F3 ? SP[KEYS[+b.dataset.layer]].length < 2 : SINGLE && +b.dataset.layer < 2;
    b.classList.toggle('fixed', fixed);
    b.setAttribute('aria-disabled', fixed ? 'true' : 'false');
  });
  const note = $('packNote');
  if (T.meta && T.meta.blueprint) { note.textContent = 'DRAWING PREVIEW · THIS TREE HAS NOT BEEN GENERATED YET'; note.hidden = false; }
  syncUI();
}
function syncUI() {
  const t = S.chim;
  if (F3) {
    const nm = id => LABEL3[id] || id;
    KEYS.forEach((K, k) => {
      const b = $('lay' + k), cur = SP[K][lay[k].shown !== null ? lay[k].shown : t[k]];
      b.textContent = SP[K].length < 2 ? 'FIXED' : nm(cur);
      if (k === 0 && $('treeName')) $('treeName').textContent = nm(treeId3);
      b.parentElement.classList.toggle('spin', lay[k].spin || lay[k].shown !== null);
    });
    if (PLAIN) { ui.chim.textContent = `${PLAIN.bin} · ALL FOUR LAYERS ITS OWN`; ui.chim.classList.remove('off'); return; }
    const nF = SP.F.length || 1, idx3 = t[2] * nF + t[3] + 1, sus3 = (t[2] !== 0) + (t[3] !== 0);
    ui.chim.textContent = `LEAF × FLOWER ${String(idx3).padStart(2, '0')}/${String(SP.L.length * nF).padStart(2, '0')} · ${sus3 === 0 ? 'IN TUNE' : `SUSPENDED ×${sus3}`}`;
    ui.chim.classList.toggle('off', sus3 > 0);
    return;
  }
  KEYS.forEach((K, k) => { const b = $('lay' + k); b.textContent = SINGLE && k < 2 ? 'FIXED' : SP[K][lay[k].shown !== null ? lay[k].shown : t[k]]; b.parentElement.classList.toggle('spin', lay[k].spin || lay[k].shown !== null); });
  if (SINGLE) {
    const idx1 = t[2] * 4 + t[3] + 1, sus1 = (t[2] !== 0) + (t[3] !== 0);
    ui.chim.textContent = `LEAF × FLOWER ${String(idx1).padStart(2, '0')}/12 · ${sus1 === 0 ? 'IN TUNE' : `SUSPENDED ×${sus1} · ${SP.L[t[2]]} ${SP.F[t[3]]}`}`;
    ui.chim.classList.toggle('off', sus1 > 0);
    return;
  }
  const idx = ((t[0] * 3 + t[1]) * 3 + t[2]) * 4 + t[3] + 1, sus = t.filter(v => v !== 0).length;
  ui.chim.textContent = `CHIMERA ${String(idx).padStart(3, '0')}/144 · ${sus === 0 ? 'IN TUNE · LAGERSTROEMIA' : `SUSPENDED ×${sus} · ${KEYS.map((K, k) => SP[K][t[k]]).join(' ')}`}`;
  ui.chim.classList.toggle('off', sus > 0);
}
function mmss(fr) { const s = fr / FPS; return `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`; }
function setPlayLabel() { ui.play.textContent = S.playing ? 'PAUSE' : 'PLAY · 42.7s'; ui.play.setAttribute('aria-pressed', S.playing); }
let lastHud = '', lastRead = '', lastBar = -1;
function updateUI(f) {
  const bar = Math.floor(f / BAR), r = `BAR ${String(bar + 1).padStart(2, '0')}/16 · ${mmss(f)} · F${String(f).padStart(4, '0')}`;
  if (r !== lastRead) { ui.readout.textContent = r; lastRead = r; }
  ui.playhead.style.left = (f / FRAMES * 100) + '%'; ui.rule.setAttribute('aria-valuenow', f);
  if (bar !== lastBar) { lastBar = bar; [...$('ticks').children].forEach((c, i) => c.classList.toggle('on', i === bar)); ui.season.textContent = SEASON[bar]; }
  const key = hud.label + '|' + hud.bin + '|' + hud.aud;
  if (key !== lastHud) { lastHud = key; ui.label.textContent = hud.label; ui.bin.innerHTML = hud.bin; ui.bin.classList.toggle('aud', hud.aud); }
  const hudA = frameInOut(f), hudEl = updateUI.hud || (updateUI.hud = document.querySelector('.hud'));
  if (hudEl && hudA !== updateUI.hudA) { updateUI.hudA = hudA; hudEl.style.opacity = hudA; }
  const narrow = F3 && innerWidth < 640;
  const v = S.vamp ? (narrow ? `VAMP · BAR ${String(S.vampBar + 1).padStart(2, '0')}` : `VAMP · BAR ${String(S.vampBar + 1).padStart(2, '0')} · HOLDING THE SEASON`) : (narrow ? 'DRAG TO SCRUB' : 'DRAG TO SCRUB · HOLD SPACE TO VAMP THE BAR');
  if (ui.ruleInfo.textContent !== v) { ui.ruleInfo.textContent = v; ui.ruleInfo.classList.toggle('vamp', S.vamp); }
}

let lastTs = 0, audioOK = false;
function frameNow() { return Math.floor((S.clockT % DUR) * FPS + 1e-6) % FRAMES; }
function tick(ts) {
  const dt = Math.min(0.1, (ts - (lastTs || ts)) / 1000); lastTs = ts;
  const now = performance.now();
  stepLayers(now);
  if (F3 && F3.step(dt)) S.dirty = true;
  if (S.spring && !S.drag) {
    const k = 90, c = 11;
    S.bv += (-k * (S.axis - 0.5) - c * S.bv) * dt; S.axis += S.bv * dt; S.dirty = true;
    if (Math.abs(S.axis - 0.5) < 0.0015 && Math.abs(S.bv) < 0.02) { S.axis = 0.5; S.bv = 0; S.spring = false; click(146.83, 0.2); }
  }
  if (!REDUCED && !F3) {
    const kPar = 1 - Math.exp(-6.5 * dt);
    const dxp = S.px - S.plx, dyp = S.py - S.ply;
    if (Math.abs(dxp) > 0.0008 || Math.abs(dyp) > 0.0008) { S.plx += dxp * kPar; S.ply += dyp * kPar; S.dirty = true; }
    else if (S.plx !== S.px || S.ply !== S.py) { S.plx = S.px; S.ply = S.py; S.dirty = true; }
  }
  if (S.hold && !S.playing) S.hold = false;
  else if (S.hold && F3.passageReady(S.frame)) { S.hold = false; startAudio(); }
  if (S.hold) S.dirty = true;
  const running = (S.playing && !S.hold) || S.vamp;
  if (running && !S.scrub) {
    if (S.playing && !audio.paused && audio.readyState >= 2) { S.clockT = audio.currentTime; audioOK = true; }
    else S.clockT += dt;
    if (S.vamp) {
      S.pf += dt * FPS;
      const b0 = S.vampBar * BAR / FPS, b1 = b0 + BAR / FPS;
      if (S.clockT >= b1 || S.clockT < b0) { S.clockT = b0 + ((S.clockT - b0) % (BAR / FPS) + BAR / FPS) % (BAR / FPS); if (S.playing && audio.readyState >= 2) audio.currentTime = S.clockT; }
    } else if (S.clockT >= DUR) S.clockT %= DUR;
  }
  const f = frameNow();
  if (!S.vamp) S.pf = S.windHold === null || S.windHold === undefined ? f : S.windHold;
  if (running || S.dirty || S.scrub || S.axis !== 0.5 || f !== S.frame) {
    S.frame = f; render(f, S.pf); updateUI(f); sourUpdate(); S.dirty = false;
  }
  syncStart();
  requestAnimationFrame(tick);
}
function seekFrame(f) {
  f = ((Math.floor(f) % FRAMES) + FRAMES) % FRAMES; S.clockT = f / FPS; S.frame = f; S.pf = f; S.windHold = null; S.dirty = true;
  if (audio.readyState >= 1) { try { audio.currentTime = S.clockT; } catch (e) {} }
  // the film's own year: playing resumes only when the looks and sets of the passage the frame is in are resident (see tick)
  if (S.playing && F3 && !F3.passageReady(f)) { S.hold = true; audio.pause(); }
}
function playAudio(t0) {
  const t = performance.now();
  const p = audio.play();
  if (!p) return;
  p.then(() => {
    S.autoTry = false; S.blocked = false; setSoundLabel();
    // the sound began late or from the wrong place (metadata not yet loaded): bring it to where the film is now
    const want = ((t0 + (performance.now() - t) / 1000) % DUR);
    if (S.playing && audio.readyState >= 1 && Math.abs(audio.currentTime - want) > 0.15) { try { audio.currentTime = want; S.clockT = want; } catch (e) {} }
  }, err => {
    S.audioError = String(err && err.message || err);
    // the page started the film by itself and the browser lets no sound start without a press: the film never runs silent, it goes back to its
    // first frame and waits behind the PLAY control in the middle of the stage, whose press starts picture and sound together
    if (S.autoTry && err && err.name === 'NotAllowedError') { S.autoTry = false; S.playing = false; S.hold = false; ui.sound.hidden = true; seekFrame(0); setPlayLabel(); showStart(); return; }
    S.autoTry = false; S.blocked = true; setSoundLabel();
  });
}
function startAudio() {
  S.windHold = null; S.clockT = S.frame / FPS;
  if (audio.readyState >= 1) { try { audio.currentTime = S.clockT; } catch (e) {} }
  if (S.soundOff) return;
  playAudio(S.clockT);
}
// sound after a refusal or a switch-off: it joins the film where the film is now (one clock: the film follows the sound once it runs)
function resumeSound() {
  if (S.soundOff) return;
  if (!S.playing || S.hold || !audio.paused) { S.blocked = false; setSoundLabel(); return; }
  if (audio.readyState >= 1) { try { audio.currentTime = S.clockT; } catch (e) {} }
  playAudio(S.clockT);
}
function setSoundLabel() {
  const b = ui.sound; if (!b) return;
  const on = !S.soundOff && !S.blocked;
  b.textContent = on ? 'SOUND ON' : 'SOUND OFF';
  b.setAttribute('aria-pressed', on);
  b.title = on ? 'Sound is on. Press to turn it off.' : 'Sound is off. Press for sound.';
  b.setAttribute('aria-label', on ? 'Sound on. Press to turn it off.' : 'Sound off. Press for sound.');
}
function buildSound() {
  const b = document.createElement('button');
  b.id = 'soundBtn'; b.type = 'button'; b.className = 'btn'; b.hidden = true;
  ui.play.after(b); ui.sound = b; setSoundLabel();
  b.addEventListener('click', () => {
    if (!S.soundOff && !S.blocked) { S.soundOff = true; audio.pause(); setSoundLabel(); return; }
    S.soundOff = false; S.blocked = false; setSoundLabel(); resumeSound();
  });
  // the browser refused sound: the first click, tap or key press anywhere turns it on
  ['pointerup', 'click', 'touchend', 'keydown'].forEach(ev => addEventListener(ev, e => {
    if (!S.blocked || S.soundOff || (e.target && e.target.closest && e.target.closest('#soundBtn'))) return;
    resumeSound();
  }, true));
  // the show waits while its tab is not in front (tab visibility only, not focus) and goes on from the same place; the sound keeps its state
  const visSync = (e) => {
    if (document.hidden || (e && e.type === 'pagehide')) {
      if (S.playing) { S.vis = true; S.playing = false; S.hold = false; audio.pause(); setPlayLabel(); }
    } else if (S.vis) {
      S.vis = false; S.playing = true; S.audioError = null; setPlayLabel();
      S.hold = !!F3 && !F3.passageReady(S.frame);
      if (!S.hold) startAudio();
    }
  };
  document.addEventListener('visibilitychange', visSync);
  addEventListener('pageshow', visSync);
  addEventListener('pagehide', visSync);
}
// the PLAY control in the middle of the stage, there whenever the film stands still. Whole, with its line about the sound, while the film waits
// for a press to begin (the browser refused sound to a film the page started by itself, or the person asks for reduced motion); a small mark
// otherwise (paused, ?play=0). It is away while the film runs, while a tree loads, during an export and until the page's own start has been tried
function showStart() { if (!S.playing) S.startWhole = true; }
function syncStart() {
  const show = S.ready && !S.error && !S.playing && !S.vis && (!AUTOPLAY || S.autoRan || S.noAuto) && !(window.__EXPORT3D && window.__EXPORT3D.busy);
  // the page at rest on its first frame: the renderer draws the tree's skeleton there (film3d.js, restAlpha), so the stage is not empty before the film
  const rest = show && S.frame === 0;
  if (rest !== !!S.rest) { S.rest = rest; S.dirty = true; }
  const key = show ? (S.startWhole ? 2 : 1) : 0;
  if (key === S.startKey) return;
  S.startKey = key;
  if (!ui.start) {
    if (!show) return;
    const b = document.createElement('button');
    b.id = 'startBtn'; b.type = 'button'; b.className = 'start';
    b.innerHTML = '<span class="start-tri" aria-hidden="true"></span><span class="start-t">PLAY</span><span class="start-s">WITH SOUND · 42.7s</span>';
    b.addEventListener('click', () => { if (!S.playing) togglePlay(); });
    $('stage').appendChild(b); ui.start = b;
  }
  ui.start.hidden = !show;
  ui.start.classList.toggle('mini', key === 1);
  ui.start.setAttribute('aria-label', key === 1 ? 'Play the film' : 'Play the film with sound');
}
function togglePlay() {
  S.noAuto = true; S.autoTry = false;
  S.startWhole = false;
  if (!S.playing && document.hidden) { S.vis = true; return false; }   // a film put back on while the tab is hidden (an export ending) waits for the tab
  S.vis = false;
  S.playing = !S.playing;
  S.audioError = null;
  if (S.playing) {
    ui.sound.hidden = false;
    S.hold = !!F3 && !F3.passageReady(S.frame);
    if (!S.hold) startAudio();
  } else { S.hold = false; audio.pause(); }
  setPlayLabel(); return S.playing;
}
// the film starts by itself, with its sound, once the first tree is drawn and the tab is in front (?play=0 and reduced motion keep it still);
// where the browser refuses the sound it waits for a press on the PLAY control in the middle of the stage instead (see playAudio)
async function autoplay() {
  if (!AUTOPLAY) { if (REDUCED && S.ready && !S.error && new URLSearchParams(location.search).get('play') !== '0') showStart(); return; }
  try {
    if (S.error || !S.ready) return;
    for (;;) {
      while (document.hidden) await new Promise(r => document.addEventListener('visibilitychange', r, { once: true }));
      if (F3) await F3.settled();
      if (!document.hidden) break;
    }
    if (S.noAuto || S.playing) return;
    togglePlay(); S.noAuto = false; S.autoTry = true;
  } finally { S.autoRan = true; }
}
function resize() {
  const r = cv.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1), n = S.renderSize || Math.max(256, Math.round(r.width * dpr));
  if (cv.width !== n) { cv.width = cv.height = n; S.dirty = true; }
}

/* ───────────────────────── input ───────────────────────── */
function bindInput() {
  ui.play.addEventListener('click', togglePlay);
  $('resetBtn').addEventListener('click', () => { resetChim(); seekFrame(0); });
  document.querySelectorAll('.lay').forEach(b => {
    const k = +b.dataset.layer;
    b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); spinStart(k); });
    const up = () => spinStop(k);
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
    b.addEventListener('contextmenu', e => e.preventDefault());
  });
  addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) { S.vamp = true; S.vampBar = Math.floor(S.frame / BAR); S.pf = S.frame; } return; }
    if (e.repeat) return;
    if (e.key >= '1' && e.key <= '4') spinStart(+e.key - 1);
    else if (e.key === 'r' || e.key === 'R') { resetChim(); }
  });
  addEventListener('keyup', e => {
    if (e.code === 'Space') { S.vamp = false; S.pf = S.frame; if (S.playing && audio.readyState >= 2) audio.currentTime = S.clockT; S.dirty = true; }
    else if (e.key >= '1' && e.key <= '4') spinStop(+e.key - 1);
  });
  addEventListener('blur', () => { S.vamp = false; for (let k = 0; k < 4; k++) spinStop(k); });
  const hit = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, px: e.clientX - r.left, w: r.width }; };
  cv.addEventListener('pointermove', e => {
    const h = hit(e);
    if (F3) return;
    if (!REDUCED) { S.px = clamp((h.x - 0.5) * 2, -1, 1); S.py = clamp((h.y - 0.5) * 2, -1, 1); }
    if (S.drag) { S.axis = clamp(h.x, 0.15, 0.85); S.dirty = true; }
    else cv.classList.toggle('axis-hot', Math.abs(h.px - S.axis * h.w) < 16);
  });
  cv.addEventListener('pointerleave', () => { S.px = 0; S.py = 0; });
  cv.addEventListener('pointerdown', e => {
    if (F3) return;
    const h = hit(e);
    if (Math.abs(h.px - S.axis * h.w) < (e.pointerType === 'touch' ? 28 : 16)) { S.drag = true; S.spring = false; cv.setPointerCapture(e.pointerId); ac(); e.preventDefault(); }
  });
  const rel = () => { if (!S.drag) return; S.drag = false; S.spring = true; S.bv = 0; };
  cv.addEventListener('pointerup', rel); cv.addEventListener('pointercancel', rel);
  $('stage').addEventListener('dblclick', () => resetChim());
  const tk = $('ticks'); for (let i = 0; i < 16; i++) { const s = document.createElement('span'); s.textContent = String(i + 1).padStart(2, '0'); tk.appendChild(s); }
  const scrubTo = e => { const r = ui.rule.getBoundingClientRect(); seekFrame(clamp((e.clientX - r.left) / r.width) * (FRAMES - 1)); };
  ui.rule.addEventListener('pointerdown', e => { S.scrub = true; ui.rule.setPointerCapture(e.pointerId); scrubTo(e); });
  ui.rule.addEventListener('pointermove', e => { if (S.scrub) scrubTo(e); });
  const end = () => { S.scrub = false; };
  ui.rule.addEventListener('pointerup', end); ui.rule.addEventListener('pointercancel', end);
  ui.rule.addEventListener('keydown', e => { if (e.key === 'ArrowRight') seekFrame(S.frame + 10); else if (e.key === 'ArrowLeft') seekFrame(S.frame - 10); });
  addEventListener('resize', resize);
}

/* ───────────────────────── boot ───────────────────────── */
// Pack picker: offered packs from packs/index.json; hidden with fewer than two
async function loadPicker() {
  let idx;
  try {
    const r = await fetch('packs/index.json' + VER);
    if (!r.ok) return;
    idx = await r.json();
  } catch (e) { return; }
  const list = ((idx && idx.packs) || []).filter(p => p && p.offered && /^[A-Za-z0-9_-]+$/.test(p.id));
  if (list.length < 2) return;
  const box = $('packs');
  list.forEach(p => {
    const a = document.createElement('a');
    a.className = 'pack' + (p.id === PACK ? ' cur' : '');
    a.href = `?pack=${p.id}`;
    if (p.id === PACK) a.setAttribute('aria-current', 'true');
    if (p.thumb === `packs/${p.id}/thumb.png`) {
      const th = document.createElement('img');
      th.alt = ''; th.width = 40; th.height = 40; th.decoding = 'async';
      th.addEventListener('error', () => th.remove());
      th.src = p.thumb + VER;
      a.append(th);
    }
    const t = document.createElement('span');
    t.className = 'pt'; t.textContent = String(p.title || p.id);
    const k = document.createElement('b');
    k.textContent = String(p.kind || '');
    a.append(t, k);
    box.append(a);
  });
  box.hidden = false;
}
function bootFail(msg) {
  S.error = msg;
  $('loading').textContent = msg;
}
async function boot() {
  resize(); bindInput(); syncUI(); setPlayLabel(); buildSound(); requestAnimationFrame(tick);
  if (F3) return boot3D();
  loadPicker();
  try {
    const r = await fetch(`packs/${PACK}/tree_data.json` + VER);
    if (!r.ok) throw new Error('missing');
    T = await r.json();
  } catch (e) { return bootFail(`TREE '${PACK}' HAS NOT BEEN GENERATED YET`); }
  SINGLE = !!(T.meta && T.meta.single_species);
  applyPackMeta();
  buildGeometry();
  const names = [
    ...SP.T,
    'B1_bg', 'B1_mid', 'B1_fg',
    'B2_bg', 'B2_mid', 'B2_fg',
    'B3_bg', 'B3_mid', 'B3_fg',
    'W1_bg', 'W1_mid', 'W1_fg',
    'W2_bg', 'W2_mid', 'W2_fg',
    'W3_bg', 'W3_mid', 'W3_fg',
    'W4_bg', 'W4_mid', 'W4_fg',
  ];
  const urls = [
    ...names.map(n => `${PL}${n}.png${VER}`),
    `${PL}atlas_leaves.png${VER}`,
    `${PL}atlas_flowers.png${VER}`,
    `${PL}matte_trunk.png${VER}`,
    `${PL}matte_branch.png${VER}`,
  ];
  const loaded = await loadPool(urls, 6);
  const gone = loaded.filter(im => !im).length;
  if (gone) return bootFail(`TREE '${PACK}' IS INCOMPLETE: ${gone} PLATE${gone === 1 ? '' : 'S'} MISSING`);
  names.forEach((n, i) => { plates[n] = loaded[i]; });
  const lfAt = loaded[names.length];
  const flAt = loaded[names.length + 1];
  mattes.trunk = loaded[names.length + 2];
  mattes.branch = loaded[names.length + 3];
  buildMasks();
  buildFloraNodes();
  leafCells = buildSharpAtlas(lfAt);
  flowerCells = buildSharpAtlas(flAt);
  S.ready = true; $('loading').classList.add('done'); S.dirty = true;
  buildCast();
}

async function boot3D() {
  SINGLE = true;                              // one wood: the trunk and branch layers are fixed
  const err = await F3.boot({
    cv, ctx, S, C, LW, W, FRAMES, FPS, GY, AX, GROW_EDGES, TRUNK_GROW, RETRACT, PACK, VER, REDUCED, hud,
    BIRDS, clamp, sm, lerp, hash, wenv, windRange, pushIn, hudFor, forceN, resolvePhotoState, collectFlora, activeFlora, chimName,
    strokeVectorArrow, bracket, bloomColor, arrowFrac, kindOnset, arrowShare, beatAlpha, dotAlpha, frameInOut, textureOutAlpha,
    SP, KEYS, BINOM, LABEL3, lay, effSp, seg, TR_D, BR_D, hitCycle, GLASS_STEPS, syncUI, buildFloraNodes: () => buildFloraNodes(), seekFrame, buildYear, setYear(y) { Y = y; }, setSpecies: showSpecies,
    setTree(id) { treeId3 = id; syncUI(); },
    setLists(o) {
      const keepL = SP.L[S.chim[2]], keepF = SP.F[S.chim[3]], keepB = SP.B[S.chim[1]];
      SP.T = o.B.slice(); SP.B = o.B; SP.L = o.L; SP.F = o.F; SP.R = o.R || [];
      Object.assign(LABEL3, o.labels); Object.assign(BINOM, o.binom);
      // a new tree starts on its own bark, leaves and flowers; the same tree keeps the choices made
      S.chim = o.fresh ? [0, 0, 0, 0] : [0, Math.max(0, SP.B.indexOf(keepB)), Math.max(0, SP.L.indexOf(keepL)), Math.max(0, SP.F.indexOf(keepF))];
      lay.forEach(l => { l.shown = null; l.spin = false; l.dec = null; });
      applyPackMeta(); syncUI(); S.dirty = true;
    },
    setT(t) { T = t; },
    setBoxes(a, b, c, d) { trunkBox = a; branchBox = b; leafBox = c; flowerBox = d; },
  });
  if (err) return bootFail(err);
  // the birds could not be loaded: the film goes on without them and with the original soundtrack
  if (BIRDS && !F3.birdsState().on) { soundtrack = SOUND_ORIG; audio.src = soundtrack + VER; }
  applyPackMeta();
  buildFloraNodes();
  leafCells = [0]; flowerCells = [1]; fruitCells = [2];         // placeholders: the atlases are on the GPU
  S.ready = true; $('loading').classList.add('done'); S.dirty = true;
}

function buildCast() {
  const items = [
    ['T4', 'Lagerstroemia trunk'], ['T1', 'Prunus mume'], ['T2', 'Betula utilis'], ['T3', 'Pinus bungeana'],
    ['B3_bg', 'Crape myrtle · BG limbs'], ['B3_mid', 'Crape myrtle · MID core'], ['B3_fg', 'Crape myrtle · FG limbs'],
    ['B1', 'Apricot spur wood'], ['B2', 'Coral-bark maple'],
    ['atlas_leaves', 'Individual leaf sprigs · 36 cells'], ['atlas_flowers', 'Individual flower clusters · 36 cells'],
    ['W1', 'Deadwood snag'], ['W2', 'Lichens & decay'], ['W3', 'Split heartwood'], ['W4', 'Frosted winter skeleton'],
  ];
  $('cast').innerHTML = items.map(([id, n], i) => `<figure><img loading="lazy" decoding="async" width="256" height="256" src="${PL}${id}.png${VER}" alt="${n}"><figcaption><b>${String(i + 1).padStart(2, '0')}</b>${id}<span>${n}</span></figcaption></figure>`).join('');
}

// The guide of a part against its texture at frame f, from the functions the drawing uses (nothing is drawn): the flat film's parts, or the
// 3D film's (chains, marks, axis), and the arrow of every leaf and flower site against the first frame of its piece.
function flatGuideParts(f) {
  const tex = beat => (f < beat ? 0 : textureOutAlpha(f)), tT = tex(80), cT = tex(320), gT = guideAlphaFlat(f, true), gC = guideAlphaFlat(f, false), line = f < 480;
  return [
    { part: 'trunk line', guide: line ? gT : 0, tex: tT }, { part: 'crown line', guide: line ? gC : 0, tex: cT },
    { part: 'height tick', guide: f >= 40 && f < 480 ? 0.9 * gT : 0, tex: tT }, { part: 'fork arcs', guide: f >= 160 && f < 480 ? 0.92 * gC : 0, tex: cT },
    { part: 'axis and seed dot', guide: gT, tex: tT },
  ];
}
function guideOrder(f, detail) {
  const parts = F3 ? F3.guideParts(f) : flatGuideParts(f), flora = activeFlora(resolvePhotoState(f, 0).bName || chimName(1));
  const arrow = fr => (fr > 0.02 ? 0.92 * (0.45 + 0.55 * fr) : 0);
  let max = 0, worst = '';
  for (const p of parts) { const v = Math.min(p.guide, p.tex); if (v > max) { max = v; worst = p.part; } }
  // the arrow of every site against its own piece, and by kind: the strongest arrow of the kind against the first piece of the kind
  const onset = [kindOnset(flora, 0), kindOnset(flora, 1)], share = [arrowShare(flora, 0), arrowShare(flora, 1)], aMax = [0, 0];
  flora.leafNodes.forEach(n => {
    const g = arrow(arrowFrac(f, n, 0, false, onset[0], share[0]));
    if (g > aMax[0]) aMax[0] = g;
    if (f >= n.growF && g > max) { max = g; worst = 'leaf site ' + n.i; }
  });
  flora.flowerNodes.forEach(n => {
    const g = arrow(arrowFrac(f, n, 1, false, onset[1], share[1]));
    if (g > aMax[1]) aMax[1] = g;
    if (f >= n.showF && g > max) { max = g; worst = 'flower site ' + n.i; }
  });
  // a guide pixel over the wood of the trunk passage and the first limbs (a library tree): counted on the drawn picture, not on the model
  const overBark = F3 && F3.lineOverBark ? F3.lineOverBark(f) : 0;
  if (overBark > 0 && max < 1) { max = 1; worst = 'guide over bark: ' + overBark + ' px'; }
  const kinds = { leaf: f >= onset[0] ? aMax[0] : 0, flower: f >= onset[1] ? aMax[1] : 0 };
  return detail ? { max, worst, parts: parts.length, kinds, onset, overBark } : max;
}

// What the audition shows at frame f, from the functions the drawing uses (nothing is drawn): the looks of the trunk and of the branches, the sets
// of the leaves and of the flowers on the tree, the generations of lines begun, the pieces released, the bracket and the winter look.
// It can be compared from one frame to the next at every percussive event.
function hitState(f) {
  const ps = resolvePhotoState(f, 0), flora = activeFlora(ps.bName || chimName(1)), tally = {};
  let leaves = 0, rel = 0, bloom = 0;
  for (const n of flora.leafNodes) {
    if (f >= n.rel) rel++;
    else if (f >= n.growF) { leaves++; const s = f < n.lockF ? leafSetAt(f, n.i) : effSp(2, null); tally[s] = (tally[s] || 0) + 1; }
  }
  for (const n of flora.flowerNodes) { if (f >= n.rel) rel++; else if (n.popF !== undefined && f > n.popF) bloom++; }
  for (const n of flora.fruitNodes || []) if (f >= n.rel) rel++;
  const crown = Y.flower && Y.flower.style === 'crown';
  const flower = !crown ? '' : f >= 960 && f < 1080 ? crownSetAt(f) : f >= 1280 && f < 1760 ? fallSp(f) : f >= 960 ? chimName(3) : '';
  const gens = F3 ? F3.started(f) : branches.reduce((a, b) => a + (b.role !== 'trunk' && f >= b.startF ? 1 : 0), 0);
  return { trunk: ps.tName || '', branch: f >= 320 ? ps.bName || '' : '', leaf: leaves + ' ' + Object.keys(tally).sort().map(k => k + ':' + tally[k]).join(','), flower, bloom, gens, released: rel,
    bracket: !!ps.aud, winter: f >= 2200 ? ps.wName || '' : '', age: F3 ? F3.ageKey(f) : '' };
}

/* ───────────────────────── test / automation surface ───────────────────────── */
window.__HDR = {
  hitState,
  // the leaves and flowers (not the last piece) that have arrived and not yet let go at frame f, with the tree's own batches readable from it
  pieces(f) { const fl = activeFlora(chimName(1)); return { leaves: fl.leafNodes.filter(n => f >= n.growF && f < n.rel).length, flowers: fl.flowerNodes.filter(n => f >= n.showF && f < n.rel).length, leafTotal: fl.leafNodes.length, flowerTotal: fl.flowerNodes.length }; },
  // each leaf's release and turn frames and whether it is the last piece or held through the winter
  get leafFall() { return activeFlora(chimName(1)).leafNodes.map(n => ({ rel: n.rel, turn: n.turnF, last: !!n.isLast, held: !!n.held, x: n.x0, y: n.y0 })); },
  get ready() { return S.ready && (!F3 || F3.pendingList.length === 0); },
  get error() { return S.error || ''; },
  // the seed dot in canvas pixels (centre and radius)
  get dot() { const k = cv.width / W; return { x: AX * k, y: GY * k, r: 5 * k }; },
  // setFrame(f, windFrame): an optional second clock drives the wind (leaf sway, gusts) while f drives everything else
  setFrame(f, wf) { S.noAuto = true; S.vis = false; S.playing = false; audio.pause(); setPlayLabel(); seekFrame(f); S.frame = -1; const fr = frameNow(); S.windHold = wf === undefined || wf === null ? null : +wf; S.pf = S.windHold === null ? fr : S.windHold; render(fr, S.pf); updateUI(fr); S.frame = fr; return fr; },
  setCam(px, py) { S.px = S.plx = clamp(px, -1, 1); S.py = S.ply = clamp(py, -1, 1); S.dirty = true; render(S.frame, S.pf); return camState(S.frame, S.pf); },
  getState() {
    const c = S.sprCount || [0, 0, 0], dp = S.depthCount || [0, 0, 0];
    const cam = camState(S.frame, S.pf);
    return { frame: S.frame, bar: Math.floor(S.frame / BAR) + 1, playing: S.playing, vamp: S.vamp, lean: +(S.axis - 0.5).toFixed(4), spring: S.spring,
      cam: { cx: +cam.cx.toFixed(4), cy: +cam.cy.toFixed(4), zoom: +cam.zoom.toFixed(4), lean: +(cam.leanSlow + cam.leanFast).toFixed(4), leanSlow: +cam.leanSlow.toFixed(4), leanFast: +cam.leanFast.toFixed(4) },
      soundtrack, birds: F3 ? F3.birdsState() : { on: false, mix: '', list: [] },
      audioClockActive: audioOK, audioPaused: audio.paused, audioCurrentTime: +audio.currentTime.toFixed(4), audioReadyState: audio.readyState, audioError: S.audioError,
      chimera: S.chim.slice(), species: S.chim.map((v, k) => (F3 && k < 2 && F3.bound[k] ? F3.bound[k] : SP[KEYS[k]][v])), looks: F3 ? { trunk: F3.bound[0], branch: F3.bound[1] } : null, spinning: lay.map(l => l.shown !== null),
      floraBranch: chimName(1), floraCounts: { leaves: activeFlora(chimName(1)).leafNodes.length, flowers: activeFlora(chimName(1)).flowerNodes.length, fruit: (activeFlora(chimName(1)).fruitNodes || []).length },
      hud: { label: hud.label, binomial: hud.bin.replace(/<[^>]+>/g, ''), audition: hud.aud },
      sprites: { tree: c[0], air: c[1], landed: c[2] }, depth: { bg: dp[0], mid: dp[1], fg: dp[2] }, missing: S.missing.slice(), pending: F3 ? F3.pendingList : [], view: F3 ? F3.viewState() : null, tree: F3 ? F3.treeState() : null };
  },
  seekFrame,
  setGround(c) { groundOverride = c || null; S.dirty = true; },
  // export aids: marks (measuring marks, arrows, axis dot, corner brackets) on or off in the 3D film; stage canvases at n x n pixels (null = by layout)
  setMarks(on) { return F3 ? F3.setMarks(on) : true; },
  setLoupe(on) { return F3 ? F3.setLoupe(on) : false; },
  reveals(raw) { return F3 ? F3.reveals(raw) : null; },
  setRenderSize(n) { S.renderSize = n ? Math.max(16, Math.round(+n)) : null; resize(); S.dirty = true; return cv.width; },
  // the tree interface (3D film): the offered trees, the one on show and what comes next
  trees() { return F3 ? F3.trees() : []; },
  setTree(id, o) { return F3 ? F3.setTree(id, o) : Promise.resolve(false); },
  pinTree(on) { return F3 ? F3.pinTree(on) : null; },
  setMuted(m) { audio.muted = !!m; },
  play() { if (!S.playing) togglePlay(); return S.playing; },   // the film runs on from where it stands (controls3d.js: a tree put on show by hand)
  setKinds(m) { return F3 ? F3.setKinds(m) : null; },
  birdsPlan() { return F3 ? F3.birdsPlan() : null; },
  setLean(l) { if (F3) return 0; S.drag = false; S.spring = false; S.bv = 0; S.axis = clamp(0.5 + l, 0.15, 0.85); S.dirty = true; return S.axis - 0.5; },
  releaseLean() { if (F3) return; S.spring = true; S.bv = 0; },
  setChimera(t, b, l, f) { setChim([t, b, l, f]); },
  resetChimera() { resetChim(); },
  spin(k, on) { on ? spinStart(k) : spinStop(k); },
  setVamp(on) { S.vamp = !!on; S.vampBar = Math.floor(S.frame / BAR); S.pf = S.frame; },
  togglePlay,
  get tree3d() { return F3 ? F3.info : null; },
  setYaw(d) { if (F3) F3.setYaw(d); },
  setMode(m) { return F3 ? F3.setMode(m) : ''; },
  setSun(az, el, k) { return F3 ? F3.setSun(az, el, k) : null; },
  setWindow(x, y, w) { if (F3) F3.setWindow(x, y, w); },
  settled() { return F3 ? F3.settled() : Promise.resolve(true); },
  // the largest over the parts of min(guide opacity, texture opacity) at frame f (0: no guide is on a texture); detail = true names the worst part
  guideOrder(f, detail) { return guideOrder(f, detail); },
  snapshot3d(n) { return F3 ? F3.snapshot(n) : null; },
};

boot().then(autoplay);
})();
