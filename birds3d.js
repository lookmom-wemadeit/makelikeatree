'use strict';
/* The two birds of the 3D film (white-eye `we`, tit `tit`): their sprites ride the film's sprite path as two further atlases, their
   times come from birds/score.json. Everything here is a closed form of the frame: the perches of a tree are chosen once from its own
   geometry (a pure function of the tree and the bird), and the state at frame f is computed from the plan alone, never from history.
   film3d.js hands over the camera pieces through `env`; this file knows nothing about the page.
   Coordinates: stage units as for every sprite (x 0..1 across, y 0..1 up, z toward the viewer, camera frame); tree frame for perches. */
window.Birds3D = (() => {
  const IDS = ['we', 'tit'], SLOT0 = 8;           // sprite atlas slots 8 and 9
  // Units: the birds are drawn at true size, so every constant is one of LENGTH (one bird length, bill tip to tail tip, per bird and per tree),
  // STAGE (stage units, the stage being 1 wide), FRAMES, M (metres of the tree), FRACTION. None is tuned to a fixed fraction of the stage.
  const DEFAULT_H = 5.0;                          // M: the height of a tree whose pack states none (taken over its own drawn height)
  const SPEED_MS = 3.0;                           // M/s: speed of a hop between perches (26 lengths/s white-eye, 21 tit); the flight takes 24 to 70 frames
  const BODY_Y = 0.36;                            // LENGTH: the body's centre above the mid-grip point
  let LS = 0.02, LSEP = 0.02;                     // STAGE: the length of the bird being planned; the longer of the two (the unit the two keep apart in)
  const FOOT_Y = 0.318;                           // CELLS: the mid-grip point below the cell centre (the measured value is in birds/index.json)
  const AX = 0.5, YC = 1 - 560 / 1024;            // STAGE: trunk axis; the row the push-in zooms about
  const F0 = 780, F1 = 2232, STEP = 4, NS = (F1 - F0) / STEP + 1, NF = F1 - F0 + 1;
  const TK = 14, LD = 28, LTK = 18, MINHOLD = 40;  // FRAMES: take-off, landing, leaving take-off and the shortest stay
  const ZB = 0.06;                                // LENGTH: a perched bird sits at least this far toward the camera of its limb's surface ...
  const ZLIMB = 0.6;                              // LENGTH: ... and, along a limb that runs toward the camera, as far again as half its length reaches
  const MAXCOVER = 0.25;                          // FRACTION of the body: no singing bar may have more hidden than this unless no perch of the tree does better
  const FLOWER_R = 0.027;                         // STAGE: the radius of a flower cluster of scale 1 (it is a real size, not a bird length)
  const FLOWER_GAP = 3.0, FLOWER_FROM = 2096;     // LENGTH clear beyond that radius; FRAMES: from here on no bird comes this near the flower that stays on the tree
  const SPACING = 0.5;                            // LENGTH: distance between candidate perch points along a limb
  const TRUNK_CLEAR = 0.05;                       // STAGE: about the trunk's half width, plus the level's `lat` in lengths, a perch keeps from the axis
  // how strictly a perch must show the bird; the planner takes the first level that leaves any candidate (cz STAGE depth, lat LENGTH, apart LENGTH)
  const APART = 3;                                // LENGTHS (the longer bird's, in life, all three axes): the two birds' perches are never closer than this at any frame both are on the tree
  const LEVELS = [{ cz: 0.0, lat: 0.6, apart: APART }, { cz: -0.02, lat: 0.3, apart: APART }, { cz: -0.05, lat: 0, apart: APART }, { cz: -0.05, lat: 0, apart: APART }];
  const VIS = { cz: -0.05, lat: 0, apart: APART };                   // outside the singing window the bird only has to be seen
  // what a perch has to give the feet: a limb whose screen direction is within ANG of the sprite's perch line (any width: a twig drawn as a
  // thin line is wood to sit on as much as a limb wider than the toes), and no nearer wood across the body (MAXWOOD) nor, outside the song, more
  // than MAXIDLE hidden by leaves (both FRACTIONS of the body); GRID is the spacing in FRAMES of the cover checks outside the song
  const TURN = 75 * Math.PI / 180;                // the most the sprite is turned to follow a limb the hand has turned
  const ANG = 12 * Math.PI / 180, MAXWOOD = 0.05, MAXIDLE = 0.5, GRID = 40;
  // the points of the body (LENGTH, about its centre) at which cover is judged: along the body and across it
  const BODY_PTS = (() => { const o = []; for (const x of [-0.4, -0.2, 0, 0.2, 0.4]) for (const y of [-0.14, 0, 0.14]) o.push([x, y]); return o; })();
  // the way out (STAGE: absolute places in the frame): height it leaves the frame at, the rise of the first and the height of the second control point (alternatives for a bird whose way crosses the flower)
  const LEAVE_ROUTES = [[0.32, 0.05, 0.04], [0.22, -0.1, 0.0], [0.5, 0.0, 0.0], [0.80, 0.12, 0.02]];
  // the loupe: the bird is this fraction of the inset's side long (47 of 176 px), the inset arrives and leaves over `ramp` FRAMES
  const GROUND_Y_PX = 0.92 * 1024, GROUND_CLEAR = 22;   // STAGE px (1024 wide): the ground line, and the css px above it that the carpet and the line's mark keep free of an inset
  const LOUPE = { target: 0.267, ramp: 8 };
  // css px of the stage, the inset, the label's font and the caption strip; hold: the stage width from which the label's type is that css size (below it
  // the type keeps its share of the stage: at 643 a label of 24 characters is as wide as the wide inset). A stage under NARROW takes the narrow arrangement.
  const LAYOUTS = { a: { w: 760, side: 176, font: 10, caption: 36, hold: 643 }, b: { w: 359, side: 100, font: 8, caption: 30, hold: 359 } }, NARROW = 480;
  const IDLE_PICK = [0, 0, 1, 1, 3, 3, 5, 6, 6, 7, 7, 8, 8, 2, 4];  // idle frames, the head-turn (2) and the preen (4) once each
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const smooth = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  const hash = (a, b) => { let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const seedOf = id => (id === 'we' ? 17 : 29);

  /* ───────────────────────── loading ───────────────────────── */
  // index, score and the two atlases (shared by every tree). R.floraLoad uploads a few cells per animation frame.
  async function load(R, base, ver) {
    const get = async u => { const r = await fetch(base + u + ver); if (!r.ok) throw new Error('missing ' + base + u); return r; };
    const [index, score] = await Promise.all([get('index.json').then(r => r.json()), get('score.json').then(r => r.json())]);
    const D = { index, score, film: {}, perch: {}, len: {}, cell: {}, name: {}, bytes: 0, ids: [] };
    for (let i = 0; i < IDS.length; i++) {
      const id = IDS[i], b = index.birds && index.birds[id], sc = score.birds && score.birds[id];
      if (!b || !b.film || !sc) throw new Error('no film entry for ' + id);
      const bmp = await createImageBitmap(await (await get(b.film.file)).blob());
      const cell = b.film.cell_px || 192;
      const ok = await R.floraLoad(SLOT0 + i, bmp, { size: cell, floor: 0.08 });
      if (bmp.close) bmp.close();
      if (!ok) throw new Error('atlas not uploaded: ' + id);
      D.film[id] = { open: b.film.beak_open_indexes.slice(), closed: b.film.beak_closed_indexes.slice(), cell };
      if (!b.length_cm || !(b.length_cm.value > 0) || !b.binomial) throw new Error('no length or name for ' + id);
      D.len[id] = b.length_cm.value; D.name[id] = String(b.binomial).toUpperCase();
      if (!(b.film.length_px && b.film.length_px.value > 0)) throw new Error('no drawn length for ' + id);
      D.cell[id] = b.film.length_px.value / cell;      // the bird's length as a fraction of its cell
      const pe = b.film.perch;
      if (!pe) throw new Error('no perch line for ' + id);
      const cells = {};
      Object.keys(pe.cells).forEach(k => { const q = pe.cells[k]; cells[k] = { ang: q.line_deg * Math.PI / 180, ox: (q.mid_px[0] - cell / 2) / cell, oy: (q.mid_px[1] - cell / 2) / cell }; });
      D.perch[id] = { ang: pe.line_deg.mean * Math.PI / 180, ox: pe.mid_grip_cell_offset[0], oy: pe.mid_grip_cell_offset[1], open: pe.toe_opening_px.mean, cells };
      D.bytes += R.floraSlotBytes(SLOT0 + i);
      D.ids.push(id);
    }
    return D;
  }

  /* ───────────────────────── perches ───────────────────────── */
  // Points on limbs of the outer and upper crown where the limb is closer to level than to upright. Any wood can be sat on, a twig drawn as a thin
  // line as well as a limb much wider than the toes (minW is only the width below which the wood is not drawn as a line at all). A tree of spurs,
  // whips or tiers may have too few such points, so each later pass loosens one limit (slope, width floor, height, distance from the axis; the
  // last also takes the trunk) until there are enough: the planner then picks the closest fit among them, as it always does.
  function candidates(geom, spacing) {
    const fy = geom.fork[1];
    const passes = [
      { slope: 1, minW: 0.001, minY: fy + 0.06, axis: 0.11, trunk: false },
      { slope: 0.5, minW: 0.0005, minY: fy + 0.03, axis: 0.08, trunk: false },
      { slope: 0.25, minW: 0.0002, minY: fy, axis: 0.05, trunk: false },
      { slope: 0, minW: 0, minY: -1, axis: 0, trunk: true },
    ];
    let out = [];
    for (const ps of passes) {
      out = [];
      geom.chains.forEach((ch, ci) => {
        if (ch.role === 'trunk' && !ps.trunk) return;
        const P = ch.pts3, W = ch.w;
        for (let i = 0; i + 1 < P.length; i++) {
          const a = P[i], b = P[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], h = Math.hypot(dx, dz);
          if (h <= ps.slope * Math.abs(dy) || (ps.slope === 0 && h + Math.abs(dy) === 0)) continue;
          const len = Math.hypot(h, dy), n = Math.max(1, Math.round(len / spacing));
          for (let k = 0; k < n; k++) {
            const t = (k + 0.5) / n, x = a[0] + dx * t, y = a[1] + dy * t, z = a[2] + dz * t, w = W[i] + (W[i + 1] - W[i]) * t;
            if (y < ps.minY || Math.hypot(x - AX, z) < ps.axis || w < ps.minW) continue;
            out.push({ x, y, z, r: w / 2, tx: dx / len, ty: dy / len, tz: dz / len, ci });
          }
        }
      });
      if (out.length >= 12) break;
    }
    return out;
  }

  // ---- the planner ----
  function makePlanner(geom, host, len, cellLen) {
    const Lmin = Math.min(...IDS.map(id => len[id]));
    const cands = candidates(geom, SPACING * Lmin);
    const T = { c: new Float64Array(NS), s: new Float64Array(NS), z: new Float64Array(NS) };
    for (let i = 0; i < NS; i++) {
      const yaw = host.yawAt(F0 + i * STEP) * Math.PI / 180;
      T.c[i] = Math.cos(yaw); T.s[i] = Math.sin(yaw); T.z[i] = host.zoomAt(F0 + i * STEP);
    }
    const si = f => clamp(Math.round((f - F0) / STEP), 0, NS - 1);
    // what can hide a bird: leaves and flower clusters (as sprites, by their depth) and every limb (opaque, by its near surface). A node is
    // [x, y, z, radius, offset to the near surface, kind, the share of the radius the inset's placement counts as covered (a leaf's disc is mostly gaps)]; limbs are sampled finely enough for the smaller bird's body to find them.
    const nodes = [];
    geom.leaves.forEach(n => nodes.push([n.x, n.y, n.z, 0.02 * (n.scale || 1), 0, 1, 0.55]));
    geom.flowers.forEach(n => nodes.push([n.x, n.y, n.z, FLOWER_R * (n.scale || 1), 0, 1, 0.85]));
    const wstep = Math.max(0.004, 0.17 * Lmin);
    geom.chains.forEach(ch => {
      for (let i = 0; i + 1 < ch.pts3.length; i++) {
        const a = ch.pts3[i], b = ch.pts3[i + 1], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / wstep));
        for (let k = 0; k < n; k++) {
          const t = k / n, w = (ch.w[i] + (ch.w[i + 1] - ch.w[i]) * t) / 2;
          nodes.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, w + 0.004, w, 1.6, 1]);
        }
      }
    });
    // the nodes in the camera frame at sample i, in a grid of cells (a point looks only at the cells about it)
    const NX = 30, NY = 26, GC = 0.05;
    const cellOf = (x, y) => clamp(Math.floor((x + 0.2) / GC), 0, NX - 1) + NX * clamp(Math.floor((y + 0.1) / GC), 0, NY - 1);
    const ncam = new Map();
    const nodeCam = i => {
      let q = ncam.get(i);
      if (q) return q;
      const n = nodes.length, c = T.c[i], s = T.s[i], cell = new Int32Array(n);
      q = { x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), r: new Float32Array(n), w: new Float32Array(n), start: new Int32Array(NX * NY + 1), idx: new Int32Array(n) };
      for (let j = 0; j < n; j++) {
        const d = nodes[j][0] - AX;
        q.x[j] = AX + d * c + nodes[j][2] * s; q.y[j] = nodes[j][1]; q.z[j] = nodes[j][2] * c - d * s + nodes[j][4]; q.r[j] = nodes[j][3]; q.w[j] = nodes[j][5];
        cell[j] = cellOf(q.x[j], q.y[j]); q.start[cell[j] + 1]++;
      }
      for (let k = 0; k < NX * NY; k++) q.start[k + 1] += q.start[k];
      const fill = q.start.slice(0, NX * NY);
      for (let j = 0; j < n; j++) q.idx[fill[cell[j]]++] = j;
      ncam.set(i, q); return q;
    };
    // camera-frame position of the centre line of candidate c at sample i (where the grips go)
    const at = (c, i, o) => { const d = c.x - AX; o.x = AX + d * T.c[i] + c.z * T.s[i]; o.z = c.z * T.c[i] - d * T.s[i]; o.y = c.y; return o; };
    const tmp = { x: 0, y: 0, z: 0 }, tmp2 = { x: 0, y: 0, z: 0 };
    // the bird being planned: perch line angle and toe opening (stage units); set by setBird
    const cur = { ang: -0.2, open: 0.0045 };
    // how far in front of its limb a perched bird is drawn at sample i: past the limb's surface and past the whole stretch of limb its sprite covers
    const zbAt = (c, i) => { const tx = c.tx * T.c[i] + c.tz * T.s[i], tz = c.tz * T.c[i] - c.tx * T.s[i]; return c.r + (ZB + ZLIMB * Math.min(1.5, Math.abs(tz) / Math.max(Math.abs(tx), 0.25))) * LS; };
    // a limb wider than the toes is sat on, not gripped through its middle: the feet go on its upper edge
    const liftAt = c => Math.max(0, c.r - 0.5 * cur.open);
    // the flower left on the tree (host.flower: a point in tree coordinates or null), in the camera frame at each sample
    const FLW = host.flower ? { x: new Float64Array(NS), xf: new Float64Array(NF), y: host.flower[1] } : null;
    // the camera at every frame (the simulations of the birds are taken frame by frame: a bird in flight covers a length in two)
    const TF = { c: new Float64Array(NF), s: new Float64Array(NF) };
    for (let n = 0; n < NF; n++) { const yw = host.yawAt(F0 + n) * Math.PI / 180; TF.c[n] = Math.cos(yw); TF.s[n] = Math.sin(yw); }
    if (FLW) for (let n = 0; n < NF; n++) FLW.xf[n] = AX + (host.flower[0] - AX) * TF.c[n] + host.flower[2] * TF.s[n];
    if (FLW) for (let i = 0; i < NS; i++) { const d = host.flower[0] - AX; FLW.x[i] = AX + d * T.c[i] + host.flower[2] * T.s[i]; }
    // the limb's direction on screen at sample i (degrees clockwise from the horizontal, y down), within a half turn
    const limbAng = (c, i) => {
      const tx = c.tx * T.c[i] + c.tz * T.s[i];
      let a = Math.atan2(-c.ty, tx);
      if (a > Math.PI / 2) a -= Math.PI; else if (a <= -Math.PI / 2) a += Math.PI;
      return a;
    };
    const wrap = a => { while (a > Math.PI / 2) a -= Math.PI; while (a <= -Math.PI / 2) a += Math.PI; return a; };
    const angFit = (c, i, F) => wrap(limbAng(c, i) - F * cur.ang);          // what the sprite has to turn to lie along the limb, facing F
    // can the feet hold this limb at sample i: its screen direction fits the perch line, whatever its width
    // (a limb that is nearly level on screen could be sat on facing either way, and a stretch of it that crosses level would turn the bird round:
    // the facing is fixed by the side of level the limb is on, with a dead zone of 3 degrees about level)
    const grips = (c, i) => {
      const phi = limbAng(c, i);
      if (Math.abs(phi) < 0.052) return false;
      return Math.abs(angFit(c, i, (phi < 0) === (cur.ang < 0) ? 1 : -1)) <= ANG;
    };
    // does candidate c show the bird at sample i under level lv; `other(i)` gives the other bird's {x, y} there or null
    const okAt = (c, i, lv, other) => {
      at(c, i, tmp);
      if (tmp.z < lv.cz || Math.abs(tmp.x - AX) < TRUNK_CLEAR + lv.lat * LS) return false;
      const zm = T.z[i], ux = (tmp.x - (0.5 - 0.5 / zm)) * zm, vy = (tmp.y - (YC - YC / zm)) * zm;
      if (ux < 0.06 || ux > 0.94 || vy < 0.05 || vy > 0.9) return false;
      if (!grips(c, i)) return false;
      if (other && lv.apart > 0) { const o = other(i); if (o && Math.hypot(o.x - tmp.x, o.y - tmp.y, o.z - tmp.z) < lv.apart * LSEP) return false; }
      if (FLW && F0 + i * STEP >= FLOWER_FROM && Math.hypot(FLW.x[i] - tmp.x, FLW.y - tmp.y) < FLOWER_R + (FLOWER_GAP + 0.3) * LS) return false;
      return true;
    };
    // why okAt fails at sample i (test aid): 'z' behind the trunk side, 'lat' near the trunk, 'frame' off the picture, 'level'/'angle' the limb's direction, 'apart', 'flower'
    const reason = (c, i, lv, other) => {
      at(c, i, tmp);
      if (tmp.z < lv.cz) return 'z'; if (Math.abs(tmp.x - AX) < TRUNK_CLEAR + lv.lat * LS) return 'lat';
      const zm = T.z[i], ux = (tmp.x - (0.5 - 0.5 / zm)) * zm, vy = (tmp.y - (YC - YC / zm)) * zm;
      if (ux < 0.06 || ux > 0.94 || vy < 0.05 || vy > 0.9) return 'frame';
      if (!grips(c, i)) return Math.abs(limbAng(c, i)) < 0.052 ? 'level' : 'angle';
      if (other && lv.apart > 0) { const o = other(i); if (o && Math.hypot(o.x - tmp.x, o.y - tmp.y, o.z - tmp.z) < lv.apart * LSEP) return 'apart'; }
      if (FLW && F0 + i * STEP >= FLOWER_FROM && Math.hypot(FLW.x[i] - tmp.x, FLW.y - tmp.y) < FLOWER_R + (FLOWER_GAP + 0.3) * LS) return 'flower';
      return '';
    };
    // is candidate c at least APART from the other bird at every sample of [a, b]
    const apartOk = (c, a, b, other) => {
      if (!other) return true;
      for (let i = si(a); i <= si(b); i++) { const o = other(i); if (o) { at(c, i, tmp); if (Math.hypot(o.x - tmp.x, o.y - tmp.y, o.z - tmp.z) < APART * LSEP) return false; } }
      return true;
    };
    const allOk = (c, a, b, lv, other) => { for (let i = si(a); i <= si(b); i++) if (!okAt(c, i, lv, other)) return false; return true; };
    const lastOk = (c, from, cap, lv, other) => {    // last frame (a sample) up to cap from which on c is seen continuously; -1 when not seen at `from`
      let i = si(from);
      if (!okAt(c, i, lv, other)) return -1;
      while (i < si(cap) && okAt(c, i + 1, lv, other)) i++;
      return F0 + i * STEP;
    };
    const firstBad = (c, a, b, lv, other) => { for (let i = si(a); i <= si(b); i++) if (!okAt(c, i, lv, other)) return F0 + i * STEP; return -1; };
    // What the bird is seen against, judged at BODY_PTS points over the body at a sample frame: `leaf` is the share of points that leaves and
    // flower clusters nearer the camera hide, `wood` the share that nearer limbs hide, `back` the share with leaves or flowers (limbs count
    // 0.35) behind it. A point looks at the nodes of the cells about it. Cached per perch and sample, per bird (its size differs).
    const fvs = {};
    let fv = new Map();
    const frameView = (k, i) => {
      const key = k * NS + i;
      let v = fv.get(key);
      if (v) return v;
      const c = cands[k], q = nodeCam(i); at(c, i, tmp2);
      const bx = tmp2.x, by = tmp2.y + (liftAt(c) / LS + BODY_Y) * LS, bz = tmp2.z + zbAt(c, i);
      let leaf = 0, back = 0, wood = 0;
      for (const p of BODY_PTS) {
        const x = bx + p[0] * LS, y = by + p[1] * LS, gx = clamp(Math.floor((x + 0.2) / GC), 0, NX - 1), gy = clamp(Math.floor((y + 0.1) / GC), 0, NY - 1);
        let l = 0, w = 0, b = 0;
        for (let yy = Math.max(0, gy - 1); yy <= Math.min(NY - 1, gy + 1); yy++) {
          for (let xx = Math.max(0, gx - 1); xx <= Math.min(NX - 1, gx + 1); xx++) {
            const cell = xx + NX * yy;
            for (let m = q.start[cell]; m < q.start[cell + 1]; m++) {
              const j = q.idx[m], isWood = q.w[j] > 1.2, rr = isWood ? q.r[j] : 0.85 * q.r[j], dx = q.x[j] - x, dy = q.y[j] - y;
              if (dx * dx + dy * dy >= rr * rr) continue;
              if (q.z[j] > bz) { if (isWood) w = 1; else l = 1; } else if (b < 1) b = Math.max(b, isWood ? 0.35 : 1);
            }
          }
        }
        leaf += l; wood += w; back += b;
      }
      const n = BODY_PTS.length;
      v = [leaf / n, back / n, wood / n]; fv.set(key, v); return v;
    };
    const view = (k, frames) => {
      let leaf = 0, back = 0, wood = 0;
      for (const f of frames) { const v = frameView(k, si(f)); leaf += v[0]; back += v[1]; wood += v[2]; }
      const n = frames.length;
      return { cover: leaf / n, clutter: back / n, wood: wood / n };
    };
    const cover = (k, frames) => view(k, frames).cover;
    // the frames of [a, b] outside the singing window [w0, w1], on a coarse grid
    const gridOut = (a, b, w0, w1) => { const o = []; for (let f = Math.ceil(a / GRID) * GRID; f <= b; f += GRID) if (f < w0 || f > w1) o.push(f); return o; };
    // perch k shown to the bird: the song window clear enough, the rest of the stretch not buried, no wood across the body anywhere; null if not
    const showOK = (k, a, b, w0, w1, win) => {
      const v = view(k, win);
      if (v.cover > MAXCOVER || v.wood > MAXWOOD) return null;
      const g = gridOut(a, b, w0, w1);
      if (g.length) { const o = view(k, g); if (o.cover > MAXIDLE || o.wood > MAXWOOD) return null; }
      return v;
    };
    // which way the bird faces on limb c over [a, b]: the facing whose perch line fits the limb best
    const facingOn = (k, wins) => {
      const c = cands[k]; let sp = 0, sm = 0;
      for (const [a, b] of wins) for (let i = si(a); i <= si(b); i++) { sp += Math.abs(angFit(c, i, 1)); sm += Math.abs(angFit(c, i, -1)); }
      return sp <= sm ? 1 : -1;
    };
    // a perch holds for [a, b] when the level is met through the singing window [w0, w1] and the bird is at least seen outside it
    const fits = (c, a, b, w0, w1, lv, other) => allOk(c, Math.max(a, w0), Math.min(b, w1), lv, other) && (a >= w0 || allOk(c, a, w0, VIS, other)) && (b <= w1 || allOk(c, w1, b, VIS, other));
    // plans for bird id: its length, its perch line and toe opening, its own cover cache
    const setBird = (id, pe) => { LS = len[id]; cur.ang = pe.ang; cur.open = pe.open * LS / cellLen[id] / 192; fv = fvs[id] || (fvs[id] = new Map()); };
    const release = () => { ncam.clear(); fv.clear(); Object.keys(fvs).forEach(k => fvs[k].clear()); };
    return { reason, apartOk, cands, nodes, T, TF, si, at, okAt, allOk, lastOk, firstBad, cover, view, showOK, gridOut, facingOn, limbAng, angFit, cur, zbAt, fits, flw: FLW, setBird, release };
  }

  // The perch for [from, to] with the lowest cost: what hides the bird, a busy backdrop, a limb that is not the thickness of the toes or
  // not along the perch line, being far from the viewer. The first level whose perches pass every limit (the limb, wood across the body,
  // leaves over the song and between songs) wins. When no perch of any level does, the closest fit is taken and marked `fit: false`; the
  // limits are not loosened.
  function pickFinal(pl, id, salt, from, to, coverFrames, other, pref, ban, strict = true) {
    const w0 = coverFrames[0] - 12, w1 = coverFrames[coverFrames.length - 1] + 12;
    const pk = { x: 0, y: 0, z: 0 };
    for (let L = 0; L < LEVELS.length; L++) {
      const lv = LEVELS[L];
      let best = -1, bc = Infinity, bv = null;
      for (let k = 0; k < pl.cands.length; k++) {
        const c = pl.cands[k];
        if ((ban && ban.has(k)) || !pl.fits(c, from, to, w0, w1, lv, other)) continue;
        const v = pl.showOK(k, from, to, w0, w1, coverFrames);
        if (!v) continue;
        const i = pl.si(coverFrames[0]), p = pl.at(c, i, pk);
        const fit = Math.min(Math.abs(pl.angFit(c, i, 1)), Math.abs(pl.angFit(c, i, -1))) / ANG;
        let cost = 1.6 * v.cover + 1.2 * v.clutter + 0.4 * fit
          + 0.3 * (p.z < 0.1 ? (0.1 - p.z) / 0.1 : 0) + 0.15 * hash(k * 7 + seedOf(id), salt);
        if (pref && Math.sign(p.x - AX) !== pref) cost += 0.25;
        if (cost < bc) { bc = cost; best = k; bv = v; }
      }
      if (best >= 0) return { c: best, lv: L, cost: bc, cover: bv.cover, wood: bv.wood, fit: true };
    }
    // the closest fit: fewest frames at which the perch fails its limits (the song frames counting ten times), plus what hides the bird
    const lv = LEVELS[3], n0 = coverFrames[0], n1 = coverFrames[coverFrames.length - 1];
    let best = -1, bc = Infinity, bv = null, why = null;
    for (let k = 0; k < pl.cands.length; k++) {
      if (ban && ban.has(k)) continue;
      if (strict && !pl.apartOk(pl.cands[k], from, to, other)) continue;
      let bad = 0;
      for (let i = pl.si(from); i <= pl.si(to) && bad < bc; i++) if (!pl.okAt(pl.cands[k], i, lv, other)) bad += (i * STEP + F0 >= n0 - 8 && i * STEP + F0 <= n1 + 10) ? 10 : 1;
      if (bad >= bc) continue;
      const v = pl.view(k, coverFrames), g = pl.gridOut(from, to, w0, w1), o = g.length ? pl.view(k, g) : { cover: 0, wood: 0 };
      const cost = bad + 40 * Math.max(0, v.cover - MAXCOVER) + 40 * Math.max(0, v.wood - MAXWOOD) + 10 * Math.max(0, o.cover - MAXIDLE) + 40 * Math.max(0, o.wood - MAXWOOD) + 0.1 * hash(k * 7 + seedOf(id), salt);
      if (cost < bc) { bc = cost; best = k; bv = v; why = { bad, win: [v.cover, v.wood], out: [o.cover, o.wood] }; }
    }
    if (why) { const rs = {}; for (let i = pl.si(from); i <= pl.si(to); i++) { const r = pl.reason(pl.cands[best], i, lv, other); if (r) rs[r] = (rs[r] || 0) + 1; } why.reasons = rs; }
    if (best < 0) return strict ? pickFinal(pl, id, salt, from, to, coverFrames, other, pref, ban, false) : { c: -1 };
    return { c: best, lv: LEVELS.length, cost: bc, cover: bv.cover, wood: bv.wood, fit: false, why: why && !strict ? Object.assign(why, { apartRelaxed: true }) : why };
  }

  function planBird(pl, id, sc, other, opt) {
    const shift = opt.shift, ban = opt.ban;
    pl.setBird(id, pl.perch[id]);
    const notes = sc.notes.slice().sort((a, b) => a.frame - b.frame), bars = sc.sings.bar_frames;
    const spans = bars.map(([a, b]) => {
      const ns = notes.filter(n => n.frame >= a && n.frame <= b);
      const first = ns[0].frame, last = Math.max(...ns.map(n => n.frame + n.dur_frames));
      return { bar: [a, b], first, last, a: first - 30, b: last + 20, notes: ns };
    });
    const leaveF = sc.leaves.takeoff_from_frame, offF = sc.leaves.off_tree_by_frame;
    spans[spans.length - 1].b = leaveF;
    const ar = sc.arrives, tIn = ar.flight_in_from_frame, tLand = ar.landing_from_frame, tPerch = ar.perched_from_frame;
    const covF = sp => { const o = []; for (let k = 0; k < 4; k++) o.push(Math.round(sp.first + (sp.last - sp.first) * k / 3)); return o; };
    const arriveSide = id === 'we' ? -1 : 1;
    const holds = [], info = [];
    const p0 = pickFinal(pl, id, 0, tPerch, spans[0].b, covF(spans[0]), other, arriveSide, ban[0]);
    holds.push({ c: p0.c, t0: tPerch, lv: p0.lv });
    info.push({ span: 0, cover: p0.cover, wood: p0.wood, fit: p0.fit, why: p0.why, lv: p0.lv, hop: false });
    const dist = (c1, f1, c2, f2) => { const a = pl.at(pl.cands[c1], pl.si(f1), { x: 0, y: 0, z: 0 }), b = pl.at(pl.cands[c2], pl.si(f2), { x: 0, y: 0, z: 0 }); return Math.hypot(a.x - b.x, a.y - b.y); };
    const moveLen = d => TK + clamp(Math.round(d / pl.stepU), 24, 70) + LD;
    for (let k = 1; k < spans.length; k++) {
      const sp = spans[k];
      let cur = holds[holds.length - 1], guard = 0, hopped = false;
      // the stay: the same perch for this bar when it is seen all the way and passes the level it was chosen under
      if (pl.fits(pl.cands[cur.c], cur.t0, sp.b, sp.first - 12, sp.last + 12, cur.lv >= 0 && cur.lv < LEVELS.length ? LEVELS[cur.lv] : VIS, other)) {
        const sh0 = pl.showOK(cur.c, cur.t0, sp.b, sp.first - 12, sp.last + 12, covF(sp));
        if (sh0) { info.push({ span: k, cover: sh0.cover, wood: sh0.wood, fit: true, lv: cur.lv, hop: false }); continue; }
        // does not pass: leave it for a perch that does; when the tree has none, the bird stays where it is
        const better = pickFinal(pl, id, k, sp.first - 40, sp.b, covF(sp), other, 0, new Set([cur.c]));
        if (!better.fit) { const v = pl.view(cur.c, covF(sp)); info.push({ span: k, cover: v.cover, wood: v.wood, fit: false, lv: cur.lv, hop: false }); continue; }
      }
      for (;;) {
        const Mnom = TK + 70 + LD;
        const finalStart = sp.first - 24 - 20 - Mnom;
        const tf = pl.firstBad(pl.cands[cur.c], cur.t0, sp.a, VIS, other);
        const lo = Math.max(cur.t0 + MINHOLD, spans[k - 1].last + 24);   // a bird that has sung leaves after its last note, not during it
        const interim = guard < 8 && tf >= 0 && tf - 24 < finalStart && Math.max(tf - 24, lo) + Mnom < finalStart;
        if (interim) {
          const th = Math.min(Math.max(Math.max(tf - 24, lo) + (shift[holds.length] || 0), lo), finalStart - Mnom - 1), from = th + TK + 24 + LD;
          let bi = -1, bs = -1;
          for (let q = 0; q < pl.cands.length; q++) {
            if (q === cur.c || (ban[holds.length] && ban[holds.length].has(q))) continue;
            const e = pl.lastOk(pl.cands[q], from, sp.a, VIS, other);
            if (e < 0) continue;
            const g = pl.gridOut(from, Math.min(e, sp.a), -1, -1);
            if (g.length) { const o = pl.view(q, g); if (o.cover > MAXIDLE || o.wood > MAXWOOD) continue; }
            const s = e - from + 25 * hash(q * 11 + seedOf(id), k + 40) - 0.4 * 1000 * dist(cur.c, th, q, from);
            if (s > bs) { bs = s; bi = q; }
          }
          if (bi < 0) { guard = 9; continue; }
          cur.t1 = th; cur.hopOut = { tk0: th, M: moveLen(dist(cur.c, th, bi, from)) };
          const nh = { c: bi, t0: th + cur.hopOut.M, lv: -1 };
          holds.push(nh); cur = nh; hopped = true; guard++;
          continue;
        }
        // the final hop of this gap, finished well before the first note of the bar
        const jit2 = Math.floor(hash(seedOf(id) * 3 + k, 6) * 20), sh = shift[holds.length] || 0, due = sp.first - 24 - jit2;
        // a perch that stops holding the bird before then (no time for an interim hop) is left as soon as it does
        let th = Math.max(tf >= 0 ? Math.min(due - 80 + sh, tf - 24) : due - 80 + sh, lo);
        const pick = pickFinal(pl, id, k, Math.min(th + TK + 24 + LD, sp.first - 24), sp.b, covF(sp), other, 0, new Set([cur.c, ...(ban[holds.length] || [])]));
        const d = dist(cur.c, th, pick.c, sp.a), M = moveLen(d);
        th = Math.min(Math.max(due - M + sh, lo), sp.first - 24 - M);
        if (tf >= 0) th = Math.min(th, Math.max(tf - 24, lo));
        if (th < lo) th = lo;
        cur.t1 = th; cur.hopOut = { tk0: th, M };
        holds.push({ c: pick.c, t0: th + M, lv: pick.lv });
        info.push({ span: k, cover: pick.cover, wood: pick.wood, fit: pick.fit, why: pick.why, lv: pick.lv, hop: true });
        break;
      }
    }
    holds[holds.length - 1].t1 = leaveF;
    // facing: the one whose perch line fits the limb best over the hold
    // (judged over the songs sung on the hold, or over the whole hold when it has none)
    holds.forEach((h, n) => {
      h.n = n;
      const w = spans.filter(sp => sp.first - 12 < h.t1 && sp.last + 12 > h.t0).map(sp => [Math.max(sp.first - 12, h.t0, F0), Math.min(sp.last + 12, h.t1, F1)]);
      h.F = pl.facingOn(h.c, w.length ? w : [[Math.max(h.t0, F0), Math.min(h.t1, F1)]]);
    });
    // timeline of segments
    const segs = [];
    segs.push({ k: 'in', t0: tIn, t1: tLand, h: 0 }, { k: 'land', t0: tLand, t1: tPerch, h: 0 });
    holds.forEach((h, n) => {
      segs.push({ k: 'hold', t0: h.t0, t1: h.t1, h: n });
      if (h.hopOut) {
        const o = h.hopOut, tk1 = o.tk0 + TK, tl = holds[n + 1].t0 - LD;
        segs.push({ k: 'take', t0: o.tk0, t1: tk1, h: n, to: n + 1 }, { k: 'fly', t0: tk1, t1: tl, h: n, to: n + 1 }, { k: 'land', t0: tl, t1: holds[n + 1].t0, h: n + 1, hop: true });
      }
    });
    segs.push({ k: 'take', t0: leaveF, t1: leaveF + LTK, h: holds.length - 1, leave: true }, { k: 'fly', t0: leaveF + LTK, t1: offF, h: holds.length - 1, leave: true });
    return { id, spans, holds, segs, info, arriveSide, tIn, offF, notes, route: opt.route || 0, perchOf: n => holds[n].c };
  }

  // Positions of a planned bird at each sample frame (film yaw, no wind): what the other bird has to keep clear of.
  function simulate(pl, host, id, bp, data) {
    const cs = pl.cands, cur = { c: 1, s: 0 };
    const env = {
      foot(ci, o) { const c = cs[ci], d = c.x - AX; o.x = AX + d * cur.c + c.z * cur.s; o.z = c.z * cur.c - d * cur.s; o.y = c.y; return o; },
      fixed(ci, t, o) { const y = host.yawAt(t) * Math.PI / 180, cc = Math.cos(y), ss = Math.sin(y), c = cs[ci], d = c.x - AX; o.x = AX + d * cc + c.z * ss; o.z = c.z * cc - d * ss; o.y = c.y; return o; },
      tangent(ci, o) { const c = cs[ci]; o.x = c.tx * cur.c + c.tz * cur.s; o.y = c.ty; o.z = c.tz * cur.c - c.tx * cur.s; return o; },
      tangentFilm(ci, o) { return this.tangent(ci, o); },
    };
    const fake = { birds: { [id]: bp }, cands: cs, len: pl.len, cell: pl.cell }, out = { x: new Float64Array(NF), y: new Float64Array(NF), z: new Float64Array(NF), on: new Uint8Array(NF), held: new Uint8Array(NF) };
    for (let n = Math.max(0, bp.tIn - F0); n < NF && F0 + n < bp.offF; n++) {
      cur.c = pl.TF.c[n]; cur.s = pl.TF.s[n];
      const r = stateAt(fake, id, F0 + n, env, data);
      if (r) { out.x[n] = r.x; out.y[n] = r.y; out.z[n] = r.limbZ === null ? r.z : r.limbZ; out.on[n] = 1; out.held[n] = r.state === 'perched' || r.state === 'singing' ? 1 : 0; }
    }
    const o = { x: 0, y: 0, z: 0 };
    out.fn = i => { const n = i * STEP; if (!out.on[n]) return null; o.x = out.x[n]; o.y = out.y[n]; o.z = out.z[n]; return o; };
    return out;
  }
  // first frame where two simulated birds are closer than `dist` (stage units); -1 when none
  function firstClose(a, b, dist) {
    for (let i = 0; i < NF; i++) if (a.on[i] && b.on[i] && Math.hypot(a.x[i] - b.x[i], a.y[i] - b.y[i], a.z && b.z ? a.z[i] - b.z[i] : 0) < dist) return i;
    return -1;
  }
  // closest approach of two simulations, in stage units
  function minDist(a, b) {
    let m = Infinity;
    for (let i = 0; i < NF; i++) if (a.on[i] && b.on[i]) { const d = Math.hypot(a.x[i] - b.x[i], a.y[i] - b.y[i], a.z && b.z ? a.z[i] - b.z[i] : 0); if (d < m) m = d; }
    return m;
  }
  // The plan of one bird kept clear of `other` (a simulation, or null) and of the flower: a hop that brings the birds within APART lengths is
  // moved in time, then given another destination; a way out that passes the flower is changed. The choices are a fixed sequence, so the
  // result is the same every time; the plan with the fewest faults (hidden bars, closeness) of those tried is kept.
  function planClear(pl, host, id, sc, other, data) {
    pl.setBird(id, pl.perch[id]);
    const opt = { shift: {}, ban: {} };
    const SHIFTS = [10, -10, 20, -20, 36, -36];
    const tried = {};
    let flw = null;
    if (pl.flw) { flw = { x: pl.flw.xf, y: new Float64Array(NF).fill(pl.flw.y), on: new Uint8Array(NF) }; for (let n = 0; n < NF; n++) flw.on[n] = F0 + n >= FLOWER_FROM ? 1 : 0; }
    const rate = (bp, sim) => {
      let excess = 0;
      bp.info.forEach(q => { excess += Math.max(0, q.cover - MAXCOVER); });
      return 6 * excess + 3 * Math.max(0, FLOWER_GAP - (flw ? (minDist(sim, flw) - FLOWER_R) / LS : 9)) + 2 * Math.max(0, APART - (other ? minDist(sim, other) / LSEP : 99)) + 0.01 * (opt.route || 0);
    };
    let bp = planBird(pl, id, sc, other && other.fn, opt), sim = simulate(pl, host, id, bp, data);
    let best = { bp, sim, score: rate(bp, sim) };
    for (let it = 0; it < 24 && (other || flw) && best.score > 0.02; it++) {
      let i = flw ? firstClose(sim, flw, FLOWER_R + FLOWER_GAP * LS) : -1;          // the flower first: it is the closing picture
      if (i < 0 && other) i = firstClose(sim, other, APART * LSEP);
      if (i < 0) break;
      const f = F0 + i;
      const seg = bp.segs.find(s => f >= s.t0 && f < s.t1);
      if (!seg) break;
      const key = seg.leave ? seg.h : seg.k === 'in' || (seg.k === 'land' && !seg.hop) ? 0 : (seg.k === 'take' || seg.k === 'fly') ? (seg.to === undefined ? -1 : seg.to) : seg.h;
      if (key < 0) break;
      const n = tried[key] = (tried[key] || 0) + 1;
      if (seg.leave && (opt.route || 0) < LEAVE_ROUTES.length - 1) opt.route = (opt.route || 0) + 1;
      else if (key > 0 && !seg.leave && n <= SHIFTS.length) opt.shift[key] = SHIFTS[n - 1];
      else { const dest = bp.holds[key].c; (opt.ban[key] || (opt.ban[key] = new Set())).add(dest); opt.shift[key] = 0; }
      bp = planBird(pl, id, sc, other && other.fn, opt); sim = simulate(pl, host, id, bp, data);
      const score = rate(bp, sim);
      if (score < best.score) best = { bp, sim, score };
    }
    return best;
  }

  // The plan of one tree: both birds. geom: {chains, fork, leaves, flowers} in tree coordinates; host: {yawAt(f), zoomAt(f), flower, brackets};
  // size: {heightM, heightU, scale}: the tree's height in metres (0: not stated, DEFAULT_H is taken) over its drawn height in stage units, and
  // the test multiplier of ?birdscale= (1 = true size). Each bird's drawn length is its length_cm / 100 / height in metres * the drawn height.
  function plan(geom, data, host, size) {
    const t0 = performance.now(), assumed = !(size.heightM > 0), hm = assumed ? DEFAULT_H : size.heightM, per = size.heightU / hm, scale = size.scale || 1, len = {};
    IDS.forEach(id => { len[id] = data.len[id] / 100 * per * scale; });
    LSEP = Math.max(len.we, len.tit);
    const pl = makePlanner(geom, host, len, data.cell);
    pl.perch = data.perch; pl.len = len; pl.cell = data.cell; pl.stepU = SPEED_MS / 60 * per;
    const bp = {}, out = { cands: pl.cands, birds: bp, pl, fixed: new Map(), flower: host.flower || null, len, cell: data.cell }, sc = data.score.birds;
    out.size = { heightM: hm, assumed, heightU: size.heightU, scale, lengthCm: Object.assign({}, data.len), lengthU: len, unitsPerM: per, speedMs: SPEED_MS, stepU: pl.stepU };
    // the tit first on its own, the white-eye keeps clear of it, then the tit keeps clear of the white-eye (twice over)
    let tit = planClear(pl, host, 'tit', sc.tit, null, data), we = planClear(pl, host, 'we', sc.we, tit.sim, data);
    for (let k = 0; k < 2; k++) {
      tit = planClear(pl, host, 'tit', sc.tit, we.sim, data);
      we = planClear(pl, host, 'we', sc.we, tit.sim, data);
    }
    tit = planClear(pl, host, 'tit', sc.tit, we.sim, data);
    bp.we = we.bp; bp.tit = tit.bp;
    let min = Infinity, at = 0;
    for (let q = 0; q < NF; q++) if (we.sim.on[q] && tit.sim.on[q]) { const d = Math.hypot(we.sim.x[q] - tit.sim.x[q], we.sim.y[q] - tit.sim.y[q], we.sim.z[q] - tit.sim.z[q]) / LSEP; if (d < min) { min = d; at = F0 + q; } }
    out.sep = { lengths: min, frame: at };       // in life (the three axes) in the longer bird's lengths
    // closest approach to the flower that stays on the tree, over the frames it matters (in the length of the bird that came)
    let fmin = Infinity;
    if (pl.flw) for (let q = 0; q < NF; q++) if (F0 + q >= FLOWER_FROM) for (const id of IDS) { const b = id === 'we' ? we.sim : tit.sim; if (b.on[q]) fmin = Math.min(fmin, (Math.hypot(b.x[q] - pl.flw.xf[q], b.y[q] - pl.flw.y) - FLOWER_R) / len[id]); }
    out.flowerGap = fmin;
    out.sims = { we: we.sim, tit: tit.sim };
    // the limb a perch is on and the two it grows from (never the trunk): the inset draws them whole
    const cix = new Map(geom.chains.map((c, i) => [c.id, i]));
    out.limbs = ci => { const l = []; for (let c = geom.chains[ci]; c && c.role !== 'trunk' && l.length < 3; c = geom.chains[cix.get(c.parent)]) l.push(cix.get(c.id)); return l; };
    out.loupes = loupePlan(pl, out, host, data);
    pl.release();
    out.ms = performance.now() - t0;
    return out;
  }

  /* ───────────────────────── the loupe ───────────────────────── */
  // While a bird sings, the film shows an inset of the bird enlarged. The square is placed once per song, from the plan alone: in empty ground
  // of the frame on the bird's side, never over the caption line, the audition brackets or either bird, and over the crown only where the tree
  // leaves no better place (the crown's share of the square, averaged over the song's frames, is the main cost). The song is the bar's notes;
  // the bars of the two birds alternate (white-eye 6, 8, 10, 12, tit 7, 9, 11, 13), so one inset shows at a time: the next arrives once the
  // last has gone. host.brackets: [{f: [from, to], box: [x0, y0, x1, y1]}] the audition brackets drawn in those frames (stage px, y down).
  function loupePlan(pl, out, host, D) {
    const G = 128, CS = 1024 / G, list = [], o = { x: 0, y: 0, z: 0 }, S = new Float64Array((G + 1) * (G + 1));
    IDS.forEach(id => out.birds[id].spans.forEach((sp, k) => list.push({ id, k, first: sp.first, last: sp.last, name: D.name[id] })));
    list.sort((p, q) => p.first - q.first);
    let prevEnd = -1e9;
    const scr = (x, y, zm) => [((x - (0.5 - 0.5 / zm)) * zm) * 1024, (1 - (y - (YC - YC / zm)) * zm) * 1024];
    list.forEach(e => {
      e.a0 = Math.max(e.first - 8 - LOUPE.ramp, prevEnd); e.b0 = e.last + 10; e.b1 = e.b0 + LOUPE.ramp; prevEnd = e.b1;
      const bp = out.birds[e.id], h = bp.holds.find(q => q.t0 <= e.first && e.first < q.t1) || bp.holds[0], c = pl.cands[h.c], L = out.len[e.id];
      const occ = new Float32Array(G * G), m = new Uint8Array(G * G), pts = [], oth = IDS.filter(q => q !== e.id).map(q => out.sims[q]);
      let nf = 0;
      for (let f = e.a0; f <= e.b1; f += 8) {
        const i = pl.si(f), zm = pl.T.z[i], cc = pl.T.c[i], ss = pl.T.s[i];
        pl.at(c, i, o); pts.push(scr(o.x, o.y + BODY_Y * L, zm));
        for (const s of oth) { const n = clamp(f - F0, 0, NF - 1); if (s.on[n]) pts.push(scr(s.x[n], s.y[n] + BODY_Y * L, zm)); }
        m.fill(0);
        for (const nd of pl.nodes) {
          const p = scr(AX + (nd[0] - AX) * cc + nd[2] * ss, nd[1], zm), R = nd[3] * zm * 1024 * nd[6];
          const gx0 = Math.max(0, Math.floor((p[0] - R) / CS)), gx1 = Math.min(G - 1, Math.floor((p[0] + R) / CS)), gy0 = Math.max(0, Math.floor((p[1] - R) / CS)), gy1 = Math.min(G - 1, Math.floor((p[1] + R) / CS));
          for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) { const dx = (gx + 0.5) * CS - p[0], dy = (gy + 0.5) * CS - p[1]; if (dx * dx + dy * dy <= R * R) m[gx + G * gy] = 1; }
          const cx = Math.floor(p[0] / CS), cy = Math.floor(p[1] / CS);
          if (cx >= 0 && cx < G && cy >= 0 && cy < G) m[cx + G * cy] = 1;
        }
        for (let k = 0; k < m.length; k++) occ[k] += m[k];
        nf++;
      }
      for (let k = 0; k < occ.length; k++) occ[k] /= nf;
      S.fill(0);
      for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) S[(gy + 1) * (G + 1) + gx + 1] = occ[gx + G * gy] + S[gy * (G + 1) + gx + 1] + S[(gy + 1) * (G + 1) + gx] - S[gy * (G + 1) + gx];
      const box = (x0, y0, x1, y1) => {
        const a = clamp(Math.floor(x0 / CS), 0, G), b = clamp(Math.ceil(x1 / CS), 0, G), c2 = clamp(Math.floor(y0 / CS), 0, G), d = clamp(Math.ceil(y1 / CS), 0, G);
        return (S[d * (G + 1) + b] - S[d * (G + 1) + a] - S[c2 * (G + 1) + b] + S[c2 * (G + 1) + a]) / Math.max(1, (b - a) * (d - c2));
      };
      const ticks = [];                                  // the corner ticks of the audition brackets drawn during the song
      (host.brackets || []).forEach(q => {
        if (q.f[1] <= e.a0 || q.f[0] >= e.b1 || !q.box) return;
        const [x0, y0, x1, y1] = q.box, l = 20;
        ticks.push([x0, y0, x0 + l, y0 + l], [x1 - l, y0, x1, y0 + l], [x0, y1 - l, x0 + l, y1], [x1 - l, y1 - l, x1, y1]);
      });
      const meet = (a, b, pad) => a[0] < b[2] + pad && a[2] > b[0] - pad && a[1] < b[3] + pad && a[3] > b[1] - pad;
      e.slots = {};
      for (const cl of ['a', 'b']) {
        const Ly = LAYOUTS[cl], up = 1024 / Ly.w, side = Ly.side * up, capH = Ly.caption * up, labH = (Ly.font + 7) * up, labW = (e.name.length + 5) * 0.62 * Ly.font * 1024 / Ly.hold, M = 8 * up, W = Math.max(side, labW);
        let best = null;
        for (let y0 = M + labH; y0 <= Math.min(1024 - M - capH, GROUND_Y_PX - GROUND_CLEAR * up) - side; y0 += 12) {
          for (let x0 = M; x0 <= 1024 - M - W; x0 += 12) {
            const r = [x0, y0 - labH, x0 + W, y0 + side], cx = x0 + side / 2, cy = y0 + side / 2;
            const crown = box(x0, y0, x0 + side, y0 + side);
            let cost = 40 * crown, near = Infinity;
            for (const p of pts) { near = Math.min(near, Math.hypot(cx - p[0], cy - p[1])); if (p[0] > r[0] - 26 && p[0] < r[2] + 26 && p[1] > r[1] - 26 && p[1] < r[3] + 26) cost += 100; }
            cost += 0.8 * near / 1024;
            if ((cx < 512) !== (pts[0][0] < 512)) cost += 0.4;
            for (const t of ticks) if (meet(r, t, 10)) { cost += 60; break; }
            cost += 0.01 * hash(Math.round(x0) * 7 + e.k, Math.round(y0));
            if (!best || cost < best.cost) best = { x0, y0, cx, cy, cost, crown, rect: r };
          }
        }
        e.slots[cl] = best;
      }
    });
    return list;
  }

  /* ───────────────────────── the state at a frame ───────────────────────── */
  const bez = (p0, p1, p2, p3, u, o) => {
    const v = 1 - u, a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, d = u * u * u;
    o.x = a * p0.x + b * p1.x + c * p2.x + d * p3.x; o.y = a * p0.y + b * p1.y + c * p2.y + d * p3.y;
    o.dx = 3 * v * v * (p1.x - p0.x) + 6 * v * u * (p2.x - p1.x) + 3 * u * u * (p3.x - p2.x);
    o.dy = 3 * v * v * (p1.y - p0.y) + 6 * v * u * (p2.y - p1.y) + 3 * u * u * (p3.y - p2.y);
    return o;
  };
  const sgn = (x, k) => Math.tanh(x / k);

  // env: { foot(c, out) feet point of candidate c now (camera frame, wind and drag included), tangent(c, out) the limb's direction now, tangentFilm(c, out) the same at the film's own yaw, fixed(c, f, out)
  //        the feet point at the film's own yaw at frame f }.   Returns the state of bird id at frame f: {state, x, y, z, sx, rot, set, idx, anchor, perch, open} or null.
  // Every offset below is in bird lengths (lenS = the bird's length on this tree, P.len[id]) except the depths 0.55 and 0.1 of a flight, which have to
  // clear the foliage about the perch whatever the bird's size, and the absolute places of the way in and out.
  function stateAt(P, id, f, env, D) {
    const B = P.birds[id], lenS = P.len[id], cs = lenS / P.cell[id], FO = FOOT_Y * cs;
    if (f < B.tIn || f >= B.offF) return null;
    let seg = null;
    for (const s of B.segs) if (f >= s.t0 && f < s.t1) { seg = s; break; }
    if (!seg) return null;
    const u = (f - seg.t0) / Math.max(1, seg.t1 - seg.t0), h = B.holds[seg.h];
    const tz = { x: 0, y: 0, z: 0 }, openU = D.perch[id].open * cs / 192;
    // a limb wider than the toes is sat on, not gripped through its middle: the feet go on its upper edge (along the limb's normal on the screen)
    const lifted = (n, o) => {
      const k = P.cands[B.holds[n].c].r - 0.5 * openU;
      if (k > 0) { const q = env.tangent(B.holds[n].c, tz), m = Math.hypot(q.x, q.y) || 1, s = q.x >= 0 ? 1 : -1; o.x -= s * q.y / m * k; o.y += s * q.x / m * k; }
      return o;
    };
    const live = n => lifted(n, env.foot(B.holds[n].c, { x: 0, y: 0, z: 0 }));
    // how far toward the camera of its limb's centre the bird on hold n is drawn: past the limb's surface and past the whole stretch of
    // limb under the sprite, so the limb it stands on never cuts it (leaves and flowers nearer the camera still may)
    const zbOf = n => { const c = B.holds[n].c, q = env.tangent(c, tz); return P.cands[c].r + (ZB + ZLIMB * Math.min(1.5, Math.abs(q.z) / Math.max(Math.abs(q.x), 0.25))) * lenS; };
    const fix = (n, t) => lifted(n, env.fixed(B.holds[n].c, t, { x: 0, y: 0, z: 0 }));
    const r = { state: '', x: 0, y: 0, z: 0, sx: 1, rot: 0, set: 0, idx: 0, anchor: 'feet', perch: h.c, open: false, limbZ: null };
    // the grips go on the limb's centre line (its upper edge on a wide limb) and the sprite turns about the mid-grip point until its perch line lies along the limb (at most ANG)
    const tg = { x: 0, y: 0, z: 0 };
    let rotN = -1, rotK = 0;
    const tilt = (n, k) => { rotN = n; rotK = k; return 0; };
    const bz = { x: 0, y: 0, dx: 0, dy: 0 };
    const flyPose = (t0, ph) => (Math.floor(f - t0) + ph) % 8;
    const bankOf = (dx, dy) => { const ax = Math.abs(dx); return -Math.sign(r.sx || 1) * 0.5 * Math.atan2(dy, Math.max(ax, 1e-6)) * Math.min(1, ax / (1.5 * lenS)); };
    const face = dx => sgn(dx, 0.9 * lenS);
    const phase = seedOf(id) % 8;
    switch (seg.k) {
      case 'hold': {
        const p = live(seg.h);
        r.x = p.x; r.y = p.y; r.z = p.z + zbOf(seg.h); r.limbZ = p.z; r.sx = h.F; tilt(seg.h, 1); r.state = 'perched';
        // singing window of the bar this frame belongs to
        let sp = null;
        for (const s of B.spans) if (f >= s.first - 8 && f < s.last + 10) { sp = s; break; }
        if (sp) {
          r.state = 'singing'; r.set = 0;
          let ni = -1;
          sp.notes.forEach((n, j) => { if (f >= n.frame) ni = j; });
          const n = ni >= 0 ? sp.notes[ni] : null, g = (n ? B.notes.indexOf(n) : -1);
          if (n && f < n.frame + n.dur_frames) { r.open = true; r.idx = D.film[id].open[(g + seedOf(id)) % D.film[id].open.length]; }
          else r.idx = D.film[id].closed[((g + 1) * 5 + seedOf(id)) % D.film[id].closed.length];
        } else {
          r.set = 1;
          let t = h.t0, k = 0;
          for (;;) {
            const len = 24 + Math.floor(hash(seedOf(id) * 131 + h.n, k) * 70);
            if (f < t + len || k > 400) { r.idx = IDLE_PICK[Math.floor(hash(seedOf(id) * 977 + h.n, k + 99) * IDLE_PICK.length)]; break; }
            t += len; k++;
          }
        }
        break;
      }
      case 'in': {
        const L = B.holds[0], pf = fix(0, seg.t1), F = L.F, d = -B.arriveSide;
        const S = { x: B.arriveSide < 0 ? -0.1 : 1.1, y: 0.30 + (id === 'we' ? 0.025 : -0.015) };    // across the open ground beside the trunk, then up
        const Pc = { x: pf.x - F * 1.1 * lenS, y: pf.y + 0.8 * lenS + FO };
        const ue = 1 - Math.pow(1 - u, 1.7);
        bez(S, { x: S.x + d * 0.40, y: S.y + 0.01 }, { x: Pc.x - F * 1.8 * lenS, y: Pc.y - 1.5 * lenS }, Pc, ue, bz);
        bz.y += 0.18 * lenS * Math.sin(u * 14 + phase);
        r.x = bz.x; r.y = bz.y; r.z = 0.55 + (pf.z + zbOf(0) + 0.1 - 0.55) * ue * ue;
        r.sx = face(bz.dx); r.rot = bankOf(bz.dx, bz.dy); r.set = 2; r.idx = flyPose(seg.t0, phase); r.anchor = 'core'; r.state = 'in';
        break;
      }
      case 'land': {
        const first = !seg.hop, pf = fix(seg.h, seg.t0), from = { x: pf.x - h.F * 1.1 * lenS, y: pf.y + 0.8 * lenS, z: pf.z + zbOf(seg.h) + 0.1 };
        const e = smooth(u), p = live(seg.h);
        r.x = from.x + (p.x - from.x) * e; r.y = from.y + (p.y - from.y) * e; r.z = from.z + (p.z + zbOf(seg.h) - from.z) * e;
        r.sx = h.F; tilt(seg.h, e); r.set = 3; r.idx = Math.min(8, Math.floor(u * 9)); r.state = first ? 'landing' : 'moving';
        break;
      }
      case 'take': {
        const p = live(seg.h), e = smooth(u);
        r.x = p.x + h.F * 0.5 * lenS * e; r.y = p.y + 0.66 * lenS * e; r.z = p.z + zbOf(seg.h) + 0.1 * e;
        r.sx = h.F; tilt(seg.h, 1 - e); r.set = 3; r.idx = 8 - Math.min(8, Math.floor(u * 9)); r.state = seg.leave ? 'leaving' : 'moving';
        break;
      }
      case 'fly': {
        const Fo = h.F, tk1 = seg.t0, pa = fix(seg.h, tk1);
        const S = { x: pa.x + Fo * 0.5 * lenS, y: pa.y + 0.66 * lenS + FO }, zS = pa.z + zbOf(seg.h) + 0.1;
        if (seg.leave) {
          const rt = LEAVE_ROUTES[B.route], E = { x: 1.2, y: rt[0] + (id === 'we' ? 0.02 : -0.01) }, ue = Math.pow(u, 1.35);   // out over the open ground, low by default
          bez(S, { x: S.x + Fo * 0.6 * lenS, y: S.y + rt[1] }, { x: Math.min(E.x - 0.35, Math.max(S.x + 0.1, 0.62)), y: E.y + rt[2] }, E, ue, bz);
          r.z = zS + (0.55 - zS) * Math.min(1, u * 3); r.state = 'leaving';
        } else {
          const hn = B.holds[seg.to], Fn = hn.F;
          // the landing starts at seg.t1; its start point is behind the new perch
          const pl0 = fix(seg.to, seg.t1), Pc = { x: pl0.x - Fn * 1.1 * lenS, y: pl0.y + 0.8 * lenS + FO }, zE = pl0.z + zbOf(seg.to) + 0.1;
          const ue = smooth(u) * 0.35 + u * 0.65, chord = Math.hypot(Pc.x - S.x, Pc.y - S.y);
          bez(S, { x: S.x + Fo * 1.2 * lenS, y: S.y + 0.75 * lenS }, { x: Pc.x - Fn * 1.2 * lenS, y: Pc.y + 0.45 * lenS }, Pc, ue, bz);
          bz.y += (0.66 * lenS + 0.08 * chord) * Math.sin(Math.PI * ue);
          r.z = zS + (zE - zS) * ue + (0.55 - Math.max(zS, zE)) * Math.sin(Math.PI * ue);
          r.state = 'moving'; r.perch = hn.c;
        }
        r.x = bz.x; r.y = bz.y; r.sx = face(bz.dx); r.rot = bankOf(bz.dx, bz.dy); r.set = 2; r.idx = flyPose(seg.t0, phase); r.anchor = 'core';
        break;
      }
    }
    r.cell = r.set * 9 + r.idx;
    r.size = cs;
    r.ox = 0; r.oy = 0;
    if (r.anchor === 'feet') {
      const pc = D.perch[id].cells[r.cell] || D.perch[id], hn = B.holds[rotN], q = env.tangent(hn.c, tg);
      r.ox = pc.ox; r.oy = pc.oy;
      // the angle the sprite's perch line has to turn to lie along the limb seen with the tangent t (the line has no direction: within a quarter turn)
      const fit = t => {
        let ph = Math.atan2(-t.y, t.x);
        if (ph > Math.PI / 2) ph -= Math.PI; else if (ph <= -Math.PI / 2) ph += Math.PI;
        let d = ph - hn.F * pc.ang;
        while (d > Math.PI / 2) d -= Math.PI; while (d <= -Math.PI / 2) d += Math.PI;
        return [ph, d];
      };
      const [phi, dl] = fit(q), dF = fit(env.tangentFilm(hn.c, tz))[1];
      // the film's own turn keeps the feet within ANG (the planner chose the perch for that); what a hand turn adds to the limb's direction the sprite follows whole, up to TURN, so the toes stay on the wood
      let hand = dl - dF;
      while (hand > Math.PI / 2) hand -= Math.PI; while (hand <= -Math.PI / 2) hand += Math.PI;
      r.limbDeg = phi * 180 / Math.PI; r.fitDeg = dl * 180 / Math.PI;
      r.rot = clamp(clamp(dF, -ANG, ANG) + hand, -TURN, TURN) * rotK;
      r.thick = 2 * P.cands[hn.c].r / openU;
    }
    return r;
  }

  // The insets showing at frame f: [{id, a, label, mag, x0, y0, s, bx, by, bs, win, lead, font}] in stage px (y down, the screen after the push-in)
  // and win = the narrowed view of the scene [x, y, w, w] (stage fractions, y up) that the renderer draws into the square. rs: the states of the
  // birds at this frame (stateAt); view: {zoom, w} the push-in now and the stage's width in css px. A pure function of the plan, the frame and
  // the bird's place: the square grows out of the small bracket about the bird and shrinks back into it over the ramp.
  function loupesAt(P, f, rs, view) {
    const out = [];
    if (!P.loupes) return out;
    const lay = layoutOf(view.w), frac = lay.frac, cl = lay.cl, zm = view.zoom;
    for (const e of P.loupes) {
      if (f < e.a0 || f >= e.b1) continue;
      const a = Math.min(smooth((f - e.a0) / LOUPE.ramp), smooth((e.b1 - f) / LOUPE.ramp)), r = rs[e.id];
      if (!(a > 0) || !r || (r.state !== 'singing' && r.state !== 'perched')) continue;
      const Ls = P.len[e.id], slot = e.slots[cl], mag = LOUPE.target * frac / Ls;
      const cxs = r.x, cys = r.y + BODY_Y * Ls;                                         // the body's centre in the scene
      const bs = 1.8 * Ls * zm * 1024, g = insetAt(slot, cxs, cys, bs, frac * 1024, mag, zm, a);
      const q = mag < 10 ? Math.round(mag * 10) / 10 : Math.round(mag);
      out.push({ id: e.id, k: e.k, a, name: e.name, label: e.name + ' x' + (mag < 10 ? q.toFixed(1) : q), mag, z: r.z, perch: P.limbs(P.cands[r.perch].ci), x0: g.cx - g.s / 2, y0: g.cy - g.s / 2, s: g.s, bx: g.bx, by: g.by, bs, win: g.win, lead: g.lead, font: lay.font });
    }
    return out;
  }

  // The stage's layout for a canvas css width w: the inset's css side, its share of the stage, the layout class ('a' wide, 'b' narrow), stage px per
  // css px and the label's type in stage px. The label's type is the class's css size on a stage of its `hold` width or wider and keeps that share
  // of the stage below it, so a label is never larger on the stage than the size its place was planned with.
  function layoutOf(w) {
    w = w > 0 ? w : 760;
    const css = clamp(0.2316 * w, 100, 176), cl = w >= NARROW ? 'a' : 'b', Ly = LAYOUTS[cl];
    return { css, frac: css / w, cl, up: 1024 / w, font: Ly.font * 1024 / Math.max(w, Ly.hold) };
  }
  // The square of an inset at ramp a (0 the small bracket, 1 the full square) about the point (cxs, cys) of the scene (stage fractions, y up), the stage
  // zoomed by zm: the bracket (bx, by, bs: stage px, y down), the square's centre, its side s and the narrowed view win [x, y, w, w] that it shows
  // at magnification mag (the square's share of the stage over the view's width, zoom taken out), the leader line between the two.
  function insetAt(slot, cxs, cys, bs, side, mag, zm, a) {
    const bx = ((cxs - (0.5 - 0.5 / zm)) * zm) * 1024, by = (1 - (cys - (YC - YC / zm)) * zm) * 1024;
    const cx = bx + (slot.cx - bx) * a, cy = by + (slot.cy - by) * a, s = bs + (side - bs) * a, ww = (s / 1024) / (mag * zm);
    let lead = null;
    const dx = bx - cx, dy = by - cy, dd = Math.hypot(dx, dy);
    if (dd > 1e-6) {
      const k0 = (s / 2) / (Math.max(Math.abs(dx), Math.abs(dy)) / dd), k1 = (bs / 2) / (Math.max(Math.abs(dx), Math.abs(dy)) / dd);
      if (dd > k0 + k1 + 4) lead = [cx + dx / dd * k0, cy + dy / dd * k0, bx - dx / dd * k1, by - dy / dd * k1];
    }
    return { bx, by, cx, cy, s, ww, win: [cxs - ww / 2, cys - ww / 2, ww, ww], lead };
  }
  // The place of an inset that is not a bird's, for layout class cl, from its spec o: name (the label's text), cover(x0, y0, x1, y1) the crown's share of a
  // box (stage px), pts [[x, y]] the points it must keep clear (the piece it shows), rects the squares taken at the same time ([x0, y0, x1, y1] with their
  // labels), ticks the audition brackets' corner ticks, side the share of the stage the first of the cost wants it on (the piece's x, stage px).
  // The same cost as a bird's inset: empty ground, never over the caption, the ground line, the ticks or another inset.
  function placeInset(cl, o) {
    const Ly = LAYOUTS[cl], up = 1024 / Ly.w, side = Ly.side * up, capH = Ly.caption * up, labH = (Ly.font + 7) * up, labW = (o.name.length + 5) * 0.62 * Ly.font * 1024 / Ly.hold, M = 8 * up, W = Math.max(side, labW);
    const meet = (a, b, pad) => a[0] < b[2] + pad && a[2] > b[0] - pad && a[1] < b[3] + pad && a[3] > b[1] - pad;
    let best = null;
    for (let y0 = M + labH; y0 <= Math.min(1024 - M - capH, GROUND_Y_PX - GROUND_CLEAR * up) - side; y0 += 12) {
      for (let x0 = M; x0 <= 1024 - M - W; x0 += 12) {
        const r = [x0, y0 - labH, x0 + W, y0 + side], cx = x0 + side / 2, cy = y0 + side / 2;
        let cost = 40 * o.cover(x0, y0, x0 + side, y0 + side), near = Infinity;
        for (const p of o.pts) { near = Math.min(near, Math.hypot(cx - p[0], cy - p[1])); if (p[0] > r[0] - 26 && p[0] < r[2] + 26 && p[1] > r[1] - 26 && p[1] < r[3] + 26) cost += 100; }
        cost += 0.8 * near / 1024;
        if ((cx < 512) !== (o.pts[0][0] < 512)) cost += 0.4;
        for (const t of o.ticks) if (meet(r, t, 10)) { cost += 60; break; }
        for (const q of o.rects) if (meet(r, q, 12)) { cost += 1000; break; }
        cost += 0.01 * hash(Math.round(x0) * 7 + o.k, Math.round(y0));
        if (!best || cost < best.cost) best = { x0, y0, cx, cy, cost, side, rect: r };
      }
    }
    return best;
  }

  /* ───────────────────────── the lens of the inset ───────────────────────── */
  // The inset is a long-lens picture of the bird at wide aperture. The film's own frame is taken as a 50 mm lens on a full-frame sensor (36 mm
  // wide) filling its width with the stage, which puts the camera s = 50/36 stage widths from the tree (the stage width in metres is 1 / unitsPerM);
  // the inset's field at the bird is its window's width in metres, and the focal length that gives that field at s is f = 0.036 s / (field + 0.036).
  // A point dz metres nearer than the bird (negative: farther) is at d = s - dz; its blur circle on the sensor is c = f/N * f/(s-f) * |dz|/d, and
  // in the inset (the sensor is the inset's width, so pixels per metre at the bird are side / field) that is  c_px = f * side * |dz| / (N * d * field).
  // returns {f, s, N, k, mPerU, cap}: k * side * |dz| / d is the blur diameter in pixels, cap its largest value as a share of the side.
  const SENSOR = 0.036, FILM_MM = 50;
  function lens(P, q, N, side) {
    const per = P.size.unitsPerM, mPerU = 1 / per, s = (FILM_MM / 1000 / SENSOR) * mPerU;
    // a bird's inset frames the bird's length at LOUPE.target of its width; any other (q.wFullM, the metres its full square shows) is framed as given
    const wFull = q.wFullM > 0 ? q.wFullM : P.size.lengthCm[q.id] / 100 / LOUPE.target, f = SENSOR * s / (wFull + SENSOR), field = q.win[2] * mPerU;
    return { f, s, N, mPerU, field, k: f / (N * field), cap: 0.18 * Math.pow(1.2 / N, 0.7) };
  }

  return { load, plan, stateAt, loupesAt, lens, layoutOf, insetAt, placeInset, LOUPE, IDS, SLOT0, FOOT_Y, BODY_Y };
})();
