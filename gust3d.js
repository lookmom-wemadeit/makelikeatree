/* gust3d.js - closed-form wind gust that lifts the fallen carpet, swirls it round the trunk,
   brings it toward the viewer and carries it out of the frame.

   Conventions found in the film (app.js, tree3d.js, film3d.js), all in the SCENE (camera-aligned) frame
   -----------------------------------------------------------------------------------------------------
   - Stage units: x in 0..1 across the visible frame at zoom 1 (zoom is exactly 1 from frame 2400 on),
     y in 0..1 UP (y = 1 - row/W; the ground datum is y = 0.08, fallen sprites rest at y = 0.055..0.105),
     z toward the viewer is POSITIVE (tree layers sit near z = -0.36 .. +0.36, near-camera passes go to ~0.9).
   - The camera is orthographic: z never changes a sprite's screen position, only its depth test; nearness
     has to be shown by the size multiplier (this module outputs one).
   - The trunk axis is x = AX = 0.5, z = 0 (tree3d.js: AX = 0.5); the tree is turned about it by the camera
     yaw (toCam: x' = AX + dx*cos + z*sin, z' = z*cos - dx*sin). Yaw is exactly 0 from frame 2400, but this
     module works in the scene frame anyway: "toward the camera" is +z whatever the yaw. If a renderer keeps
     tree-frame positions it must turn them into the scene frame the same way before calling buildGust, and
     use the scene-frame output as is (no yaw applied to it).
   - Sun, shading and other scene-fixed things live in the camera frame too, so the outputs need no rotation.
   - Film clock: 60 fps, 90 BPM, bar = 160 frames, beat = 40 frames, loop = 2560 frames (frame 2560 = 0).
   - Falls land with the carpet densest under the crown near the axis (x ~ 0.5 +- 0.2, z spread +-0.36).

   API (camera, hero and focus: see makeCamera and buildHero below; cfg.cam, a pinhole camera, is required: items are then world positions and `at` also fills o.sx o.sy, the screen place)
   ---
   const g = buildGust(items, cfg);       // items: [{x, y, z, seed?, kind?, rot?}], kind 'leaf'|'petal'|'dust' (or 0|1|2)
   const o = g.alloc(true);               // output arrays (true: also velocity), reusable
   g.at(frame, o);                        // fills o.x o.y o.z o.spin o.size o.alpha o.lift (+ o.vx o.vy o.vz per frame)
   g.activeRange   // [first frame anything moves, last frame anything moves]
   g.stats()       // counts, timing, exit mix
   g.ts, g.te      // per-item first-motion and exit-complete frames (Float32Array), for renderers that want to cull

   Outputs per item i (the state at frame f is a pure function of (f, item, cfg); no history, no random at run time):
     x, y, z   world position (y up, z toward the viewer); sx, sy the screen place through the camera
     spin      sprite rotation in radians (tumbles with the swirl, so it follows speed)
     size      size factor since rest, by perspective: (zL - z0) / (zL - z)
     alpha     opacity multiplier: 1, fading only at the lens; 0 once the item has left the frame for good
     lift      0 lying on the ground .. 1 flying (smooth); a renderer blends its resting pose (squash) with it
     vx vy vz  velocity per frame (symmetric difference of the closed form), only when o.vx exists
   Before its start frame an item is returned bit-exactly at its rest position (spin = rest rot, size = alpha = 1).
*/
(function (root) {
  'use strict';
  const TAU = Math.PI * 2, PI = Math.PI;
  const EPS = 0.3;           // swirl asymmetry: slower in front of the trunk, faster behind it
  const KF = 1.55;           // depth stretch of the swirl in front (opens toward the camera)

  const DEFAULTS = {
    start: 2400,             // the gust front arrives (bar 15 starts here: 2400 = 15 * 160)
    frontDur: 64,            // the front sweeps the frame in 64 frames (0.4 bar)
    end: 2540,               // everything is out of the frame by here (2560 = loop point)
    ground: 0.055,           // lowest y an item may reach
    axisX: 0.5, axisZ: 0, trunkR: 0.035,
    cx: 0.5, halfW: 0.5, top: 1.0, bottom: 0,   // visible frame in scene units
    windSide: -1,            // side the front enters from: -1 left, +1 right ('left'|'right' accepted)
    strength: 1,             // scales lift height, wobble, hop and tumble (0.5 .. 1.5 sensible)
    margin: 0.09,            // exit margin outside the frame (sprite half size at the largest multiplier)
    arcBudget: 2.1,          // arc length (scene units) one item may swirl through: wide items turn less
    seed: 20261209,
    cam: null,               // the pinhole camera of the pieces (makeCamera), required: positions are world positions, outputs carry the screen position and size factor
    kf: KF,                  // depth stretch of the swirl in front
  };

  const smooth = x => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  function hsh(a, b) {
    let h = Math.imul(a ^ 0x9E3779B9, 0x85EBCA6B) ^ Math.imul(b + 0x7F4A7C15, 0xC2B2AE35);
    h ^= h >>> 15; h = Math.imul(h, 0x2C1B3C6D); h ^= h >>> 12; h = Math.imul(h, 0x297A2D39); h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
  }
  function invKepler(phi) {   // psi with psi - EPS sin(psi) = phi (monotone, so Newton is safe)
    let p = phi;
    for (let k = 0; k < 24; k++) p -= (p - EPS * Math.sin(p) - phi) / (1 - EPS * Math.cos(p));
    return p;
  }


  /* ───────────────── the pinhole camera of the gust (cfg.cam), the hero leaf and the focus ─────────────────
     The film's own picture is orthographic. The gust may carry a pinhole camera for its pieces: the lens sits on the stage axis (xc, yc), zL stage units
     in front of the tree's plane (z = 0), and a point (X, Y, Z) of the scene shows at xc + (X - xc) zL/(zL - Z), yc + (Y - yc) zL/(zL - Z), in size
     zL/(zL - Z) times its real size. The resting carpet is today's picture: a piece's rest picture is taken as its pinhole picture at its own rest depth z0
     (world offset (X - xc) = (x - xc)(zL - z0)/zL), so at rest it shows exactly where and how large today's carpet shows it and no size or place jumps when it
     lifts; a piece's size factor since rest is (zL - z0)/(zL - Z).
     Real terms: stage units per metre = the tree's drawn height in stage units over its height in metres (upm); the lens is the film's frame taken as a
     50 mm lens on a 36 mm sensor filling the stage width (as the loupe's lens, birds3d.js), which puts it (50/36) stage widths from the tree. */
  const SENSOR = 0.036, FOCAL = 0.05;
  function makeCamera(o) {
    const upm = o.upm, fmm = o.focal || FOCAL;                // stage widths from the tree: focal length over format width (50 / 36 = 1.389)
    const sensor = o.sensor || SENSOR;                      // the film format's width in metres (the stage width fills it)
    const cam = { upm, mPerU: 1 / upm, zL: fmm / sensor, xc: o.xc === undefined ? 0.5 : o.xc, yc: o.yc === undefined ? 0.453125 : o.yc, f: fmm, sensor, N: o.N || 4, cap: o.cap, dFade: o.dFade || 0.09, dMin: o.dMin || 0.03 };
    const zL = cam.zL;
    cam.distM = zL / upm;                                  // metres from the lens to the tree's plane
    cam.worldOf = (x, y, z, out) => { const k = (zL - z) / zL; out[0] = cam.xc + (x - cam.xc) * k; out[1] = cam.yc + (y - cam.yc) * k; return out; };
    cam.screenOf = (X, Y, Z, out) => { const k = zL / (zL - Z); out[0] = cam.xc + (X - cam.xc) * k; out[1] = cam.yc + (Y - cam.yc) * k; out[2] = k; return out; };
    // blur circle of a point at distance dM metres with the lens focused at sM metres, as a share of the stage width (the sensor's width):
    // c = f^2 / (N (s - f)) |d - s| / d, over the sensor width (a focus nearer than 2 f is not a lens's to give: s - f is taken as f at least, where the circle is far past its cap anyway)
    cam.coc = (dM, sM) => (cam.f * cam.f / (cam.N * Math.max(sM - cam.f, cam.f))) * Math.abs(dM - sM) / dM / cam.sensor;
    // the constants the renderer's gather pass takes: diameter (share of the width) = k |dz| / d with dz in metres nearer than the focal plane, and its cap
    cam.gather = (sM, zf) => ({ k: cam.f * cam.f / (cam.N * Math.max(sM - cam.f, cam.f) * cam.sensor), s: sM, mPerU: cam.mPerU, zf, cap: cam.cap || 0.18 * Math.pow(1.2 / cam.N, 0.7) });
    return cam;
  }
  const sm5 = x => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (6 * x - 15) + 10));
  const lerpf = (a, b, t) => a + (b - a) * t;
  // The timeline of the ending on the music's grid (bar = 160 frames, beat = 40): the chord change and the reversed swell at 2200 lift the hero leaf; its approach
  // takes the two beats before the bell (the roll of ice ticks 2204 to 2238 and the beat after it); on the bell (A6, 2280) the focus arrives on the leaf, which is at its
  // nearest and most open there, and it holds one beat (2280 to 2320); from 2320 it is swept out past the lens (gone by 2340) while the focus returns to the tree, sharp
  // again by 2344, when the tree's last piece lets go; it takes 56 frames to the ground (2400, the piano). The focus travels late and fast (2268 to 2280).
  const HERO_T = { a: 2200, b: 2280, c: 2320, e: 2340, pull0: 2268, pull1: 2280, back0: 2320, back1: 2344, rel: 2344, land: 2400, dofOn: 2176, dofOff: 2346 };
  const HERO_DEFAULTS = { Q: 0.5, holdX: 0.54, holdY: 0.47, N: 4, turn0: -1.15, turn1: 0.55, rotHold: 0.35, outX: 1.15, outY: 0.55, outK: 2.4, bow: 0.10 };

  // The hero: one resting piece (screen rest sx, sy, depth z0, spin rot0, squash sqx0, sqy0, quad = its stage size at rest), carried to a hold in front
  // of the lens and out past it. Closed form of the frame alone. at(f, out) writes: sx sy (screen centre), z (scene depth), k (size factor since rest),
  // spin, sqx, sqy (squash across and along the piece: its turn), alpha, on (0 before it lets go: the renderer draws the resting piece; 1 while carried;
  // -1 once it is gone). focusAt(f) gives the focus distance in metres and the depth plane in focus, or null while the focus rests on the tree.
  function buildHero(cam, rest, cfg) {
    const T = Object.assign({}, HERO_T, cfg && cfg.t), H = Object.assign({}, HERO_DEFAULTS, cfg && cfg.hero);
    const zL = cam.zL, zr = zL - rest.z0, krh = H.Q / rest.quad;           // size factor at the hold: the quad shows H.Q of the stage width
    const lnK = Math.log(krh), dirx = H.holdX >= rest.sx ? 1 : -1;
    const dr = H.rotHold, tw = Math.PI * 2;
    let rh = ((-rest.rot0 + (H.rotFace || 0.35)) % tw + tw) % tw; if (rh > Math.PI) rh -= tw;   // the shortest way to the held pose, then one whole extra turn
    const rotH = rest.rot0 + rh + tw * dirx * -1;
    const sgn = rest.sqx0 < 0 ? -1 : 1, ax = Math.abs(rest.sqx0), sgy = rest.sqy0 < 0 ? -1 : 1, ay = Math.abs(rest.sqy0);
    const zOf = kr => zL - zr / kr;
    const holdZ = zOf(krh);
    function pose(f, o) {
      let kr, sx, sy, spin, phi, l = 1;
      if (f <= T.a) { o.on = 0; o.sx = rest.sx; o.sy = rest.sy; o.k = 1; o.z = rest.z0; o.spin = rest.rot0; o.sqx = rest.sqx0; o.sqy = rest.sqy0; o.alpha = 1; return o; }
      if (f >= T.e) { o.on = -1; o.alpha = 0; o.k = 1; o.sx = o.sy = 0; o.z = 0; o.spin = 0; o.sqx = o.sqy = 1; return o; }
      o.on = 1;
      if (f < T.b) {                                                          // the approach: slow lift, then toward the lens, size growing evenly in its logarithm
        const s = (f - T.a) / (T.b - T.a), e = sm5(s), ey = e * (2 - e);
        kr = Math.exp(lnK * e);
        sx = rest.sx + (H.holdX - rest.sx) * e + H.bow * dirx * -1 * Math.sin(Math.PI * e);
        sy = rest.sy + (H.holdY - rest.sy) * ey;
        spin = rest.rot0 + (rotH - rest.rot0) * e; phi = H.turn0 * (1 - e); l = sm5(s / 0.35);   // the turn ends face-on, at the bell
      } else if (f <= T.c) {                                                  // the hold: a slow breath of size and place, the turn from one side across the face
        const h = (f - T.b) / (T.c - T.b), bell = 0.5 - 0.5 * Math.cos(2 * Math.PI * h), t = sm5(h);
        kr = krh * (1 - 0.04 * bell);                                       // nearest at the bell, then a slow recoil
        sx = H.holdX + 0.015 * bell; sy = H.holdY - 0.01 * bell;
        spin = rotH + dr * t; phi = H.turn1 * t;
      } else {                                                                // swept out past the lens: accelerating, growing, leaving the frame to the upper right
        const s = (f - T.c) / (T.e - T.c), p = s * s;
        kr = krh * Math.exp(p * Math.log(H.outK));
        sx = H.holdX + p * H.outX; sy = H.holdY + p * H.outY;
        spin = rotH + dr + 0.9 * p; phi = H.turn1 + 0.25 * p;
      }
      const c = Math.cos(phi);
      o.k = kr; o.z = zOf(kr); o.sx = sx; o.sy = sy; o.spin = spin;
      o.sqx = sgn * (ax + (1 - ax) * l); o.sqy = sgy * (ay + (c - ay) * l); o.alpha = 1;   // the turn is about the leaf's long axis, which lies along x of its cell: it squashes the width (sqy)
      return o;
    }
    // the diopter (1 / metres) of the focus: on the tree; pulled to the hero's distance over [pull0, pull1]; on the hero while it holds; kept there while
    // it leaves; pulled back over [back0, back1] (smooth in diopters, the turn of a focus ring)
    const tree = (cfg && cfg.tree) || (() => ({ s: cam.distM, z: 0 })), tmp = {};   // tree(): the focus (metres, stage depth) that rests on the tree, a function of the tree's turn
    const sHold = () => (zL - holdZ) * cam.mPerU;
    function focusAt(f) {
      if (f < T.pull0 || f >= T.back1) return null;
      const dTree = 1 / tree().s;
      let dio;
      if (f < T.pull1) { pose(T.pull1, tmp); dio = lerpf(dTree, 1 / ((zL - tmp.z) * cam.mPerU), sm5((f - T.pull0) / (T.pull1 - T.pull0))); }
      else if (f <= T.c) { pose(f, tmp); dio = 1 / ((zL - tmp.z) * cam.mPerU); }
      else { pose(T.c, tmp); dio = lerpf(1 / ((zL - tmp.z) * cam.mPerU), dTree, sm5((f - T.back0) / (T.back1 - T.back0))); }
      const sM = 1 / dio;
      return { s: sM, z: zL - sM * cam.upm };
    }
    return { at: pose, focusAt, krh, holdZ, holdDistM: sHold(), rotH, T, H };
  }

  function buildGust(items, userCfg) {
    const cfg = Object.assign({}, DEFAULTS, userCfg || {});
    const ws = cfg.windSide === 'left' ? -1 : cfg.windSide === 'right' ? 1 : (cfg.windSide < 0 ? -1 : 1);
    const dir = -ws;                         // downwind direction along x
    const n = items.length, st = cfg.strength, cam = cfg.cam, KFv = cfg.kf, wo = [0, 0];
    const AX = cfg.axisX, AZ = cfg.axisZ, GROUND = cfg.ground;
    const f32 = () => new Float32Array(n);
    const X0 = f32(), Y0 = f32(), Z0 = f32(), SP0 = f32(), TS = f32(), TE = f32(), INVD = f32(), SKF = f32(), S0 = f32();
    const GO = f32(), PSI0 = f32(), PHI = f32(), R0 = f32(), RE = f32(), H = f32(), AB = f32(), HA = f32(), NH = f32();
    const AW = f32(), WW = f32(), PW = f32(), RW = f32(), WR = f32(), PR = f32(), WB = f32(), PB = f32();
    const SX0 = f32(), SY0 = f32(), TUMB = f32(), FLW = f32(), FLP = f32(), KIND = new Uint8Array(n);
    const exitType = new Uint8Array(n);      // 0 downwind side, 1 upwind side, 2 top
    let minTs = Infinity, maxTe = -Infinity, inTrunk = 0;
    const counts = [0, 0, 0], exits = [0, 0, 0];

    for (let i = 0; i < n; i++) {
      const it = items[i];
      const k = it.kind === 'petal' || it.kind === 1 ? 1 : (it.kind === 'dust' || it.kind === 2 ? 2 : 0);
      KIND[i] = k; counts[k]++;
      const seed = ((it.seed !== undefined ? it.seed : i * 7919 + 13) | 0) ^ (cfg.seed | 0);
      const r = j => hsh(seed, j);
      const x = it.x, y = it.y, z = it.z;
      SX0[i] = x; SY0[i] = y;
      let xw, yw;
      cam.worldOf(x, y, z, wo); xw = wo[0]; yw = wo[1];
      X0[i] = xw; Y0[i] = yw; Z0[i] = z;
      SP0[i] = it.rot !== undefined ? it.rot : r(1) * TAU;
      const dx = xw - AX, dz = z - AZ, rho = Math.hypot(dx, dz);
      if (rho < cfg.trunkR) inTrunk++;
      R0[i] = rho;
      const phi0 = Math.atan2(dir * dx, dz);
      PSI0[i] = invKepler(phi0);

      // when the front reaches this item: a slanted, ragged front (slow lobes), petals a little earlier
      let u = ((x - cfg.cx) * dir + cfg.halfW) / (2 * cfg.halfW);
      u += 0.05 * Math.sin(9 * dz + 3.1 + r(2) * 0.8) + 0.07 * (r(3) - 0.5) + 0.10 * dz;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      let ts = cfg.start + u * cfg.frontDur + r(4) * 6 - (k ? 7 : 0) * (0.5 + r(5));
      if (ts < cfg.start - 8) ts = cfg.start - 8;
      // flight time: early items get a long swirl, late ones a short one (all out by cfg.end)
      const Dfull = cfg.end - 3 - ts;
      // exit times are spread over the whole window (a little ordered by the front, mostly by chance) so the carpet leaves as a stream
      const w = (0.3 * u + 0.7 * r(6)) * (k === 1 ? 0.92 : 1);
      let D = cfg.start + 62 + (cfg.end - 3 - cfg.start - 62) * Math.min(1, w * 1.12) - ts;
      D = Math.max(64, Math.min(D, Dfull));
      TS[i] = ts; TE[i] = ts + D; INVD[i] = 1 / D;
      const sk = (k === 1 ? 16 : 24) + 22 * r(7);                 // frames spent skittering on the ground
      SKF[i] = Math.min(0.3, sk / D); S0[i] = SKF[i] * 0.85;
      if (it.fixed) { TS[i] = 1e9; TE[i] = 1e9; } else { if (ts < minTs) minTs = ts; if (ts + D > maxTe) maxTe = ts + D; }   // fixed: the item rests, another path carries it

      // exit side
      const q = r(8);
      const pTop = k === 1 ? 0.34 : (k === 2 ? 0.30 : 0.24), pUp = k === 1 ? 0.18 : 0.20;
      const et = q < pTop ? 2 : (q < pTop + pUp ? 1 : 0);
      exitType[i] = et; exits[et]++;
      let phiEnd;
      if (et === 0) phiEnd = (0.30 + 0.25 * r(9)) * PI;
      else if (et === 1) phiEnd = -(0.30 + 0.25 * r(9)) * PI;
      else phiEnd = (r(9) - 0.5) * 0.9 * PI;
      const psiEnd = invKepler(phiEnd);

      // radius: opens from the rest radius to a final radius that clears the frame at the exit angle
      let Rend;
      if (et === 2) Rend = R0[i] + 0.12 + 0.3 * r(10);
      else {
        const sx = dir * Math.sign(Math.sin(phiEnd));
        const need = (cfg.halfW + cfg.margin * 1.4 + sx * (cfg.cx - AX)) / Math.abs(Math.sin(phiEnd));
        Rend = Math.max(need * 1.08, R0[i] * 1.25 + 0.02);
      }
      RE[i] = Rend;

      // turns: one to two where the arc length allows it (angular momentum: wide items turn less), never a fast whip
      let P = (psiEnd - PSI0[i]) % TAU; if (P < 0) P += TAU;
      const Rbar = R0[i] + 0.4 * (Rend - R0[i]), budget = cfg.arcBudget * Math.min(1.25, st) * Math.min(1, D / 100);
      if (D >= 82 && (P + TAU) * Rbar <= budget) P += TAU;
      if (P < 0.45 * PI && (P + TAU) * Rbar <= budget * 1.3) P += TAU;
      PHI[i] = P;

      // height: petals lift higher, top exits clear the frame
      AB[i] = (0.03 + 0.07 * r(11)) * st;
      if (et === 2) H[i] = Math.max(0, (cfg.top + cfg.margin * 1.6 - yw)) * 1.1;
      else H[i] = Math.max(AB[i] * 1.4, ((k === 1 ? 0.25 + 0.6 * Math.pow(r(12), 1.4) : 0.10 + 0.65 * Math.pow(r(12), 1.6))) * st);
      GO[i] = 0.42 + 0.26 * r(27);
      HA[i] = (0.005 + 0.011 * r(13)) * st; NH[i] = 1.5 + 1.5 * r(14);

      // low-frequency wobbles (periods 45..95 frames), amplitude zero at both ends of the flight
      AW[i] = (0.10 + 0.14 * r(15)) * st; WW[i] = TAU * D / (45 + 50 * r(16)); PW[i] = r(17) * TAU;
      RW[i] = (0.08 + 0.10 * r(18)) * Math.min(st, 1.4); WR[i] = TAU * D / (50 + 45 * r(19)); PR[i] = r(20) * TAU;
      WB[i] = TAU * D / (40 + 50 * r(21)); PB[i] = r(22) * TAU;
      const sgn = r(23) < 0.5 ? -1 : 1;
      TUMB[i] = sgn * st * (k === 0 ? 0.9 + 1.0 * r(24) : (k === 1 ? 0.5 + 0.7 * r(24) : 0.15 + 0.2 * r(24)));
      FLW[i] = (k === 0 ? 0.9 : 0.5) * st * (0.5 + r(25)); FLP[i] = r(26) * TAU;
    }

    // closed-form evaluator for item i at frame f; writes the global scratch below
    const sc = { x: 0, y: 0, z: 0, spin: 0, size: 1, alpha: 1, lift: 0, sx: 0, sy: 0 };
    const dirC = dir;
    let swX = 0, swZ = 0;
    // the whole vortex axis sways slowly (one shared motion, felt more the wider an item swings)
    const swayAt = f => { const u = f - cfg.start; swX = 0.05 * st * Math.sin(TAU * u / 97 + 0.7); swZ = 0.04 * st * Math.sin(TAU * u / 131 + 2.1); };
    function ev(i, f) {
      let s = (f - TS[i]) * INVD[i];
      if (s <= 0) {
        sc.x = X0[i]; sc.y = Y0[i]; sc.z = Z0[i]; sc.spin = SP0[i]; sc.size = 1; sc.alpha = 1; sc.lift = 0; sc.sx = SX0[i]; sc.sy = SY0[i]; return;
      }
      let done = false;
      if (s >= 1) { s = 1; done = true; }
      const a = s * s * (2.3 - 1.3 * s);                                 // angular progress: slow start, no whip at the end
      const sm1 = s * (1 - s), env = 16 * sm1 * sm1;
      const psi = PSI0[i] + PHI[i] * a;
      const phi = psi - EPS * Math.sin(psi) + AW[i] * Math.sin(WW[i] * s + PW[i]) * env;
      const sl = (a - GO[i]) / (1 - GO[i]); const g = 0.3 * a + (sl <= 0 ? 0 : sl >= 1 ? 0.7 : 0.7 * sl * sl * (3 - 2 * sl));   // helix widens gently, then opens to carry off at the end
      const R = R0[i] + (RE[i] - R0[i]) * g * (1 + RW[i] * Math.sin(WR[i] * s + PR[i]) * env);
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const km = s >= 0.5 ? 1 : (s * 2) * (s * 2) * (3 - 4 * s);   // depth stretch grows in over the first half
      const K = 1 + (KFv - 1) * 0.5 * (1 + cp) * km;
      sc.x = AX + dirC * R * sp + swX * g;
      sc.z = AZ + K * R * cp + swZ * g;
      let e = (s - S0[i]) / (1 - S0[i]); e = e <= 0 ? 0 : e;
      e = e * e;
      let y = Y0[i] + e * (H[i] + AB[i] * Math.sin(WB[i] * s + PB[i]) * env);
      const sk = SKF[i];
      if (s < sk) { const h = Math.sin(PI * s / sk), b = Math.sin(PI * NH[i] * s / sk); y += HA[i] * h * h * b * b; }
      sc.y = y;
      const zz = sc.z, z0 = Z0[i];
      const d = cam.zL - zz, kk = cam.zL / d;                          // the pinhole: the screen place, the size factor since rest, a fade only at the lens
      sc.sx = cam.xc + (sc.x - cam.xc) * kk; sc.sy = cam.yc + (y - cam.yc) * kk;
      const sz = (cam.zL - z0) / d, al = smooth((d - cam.dMin) / (cam.dFade - cam.dMin));
      sc.size = sz; sc.alpha = done ? 0 : al;
      sc.spin = SP0[i] + TUMB[i] * (PHI[i] * a + 4 * e) + FLW[i] * 0.35 * Math.sin(WB[i] * s * 1.7 + FLP[i]) * env;
      const l = s / (SKF[i] + 0.12); sc.lift = l >= 1 ? 1 : l * l * (3 - 2 * l);
    }

    function alloc(withVel) {
      const o = { x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), spin: new Float32Array(n),
        size: new Float32Array(n), alpha: new Float32Array(n), lift: new Float32Array(n) };
      o.sx = new Float32Array(n); o.sy = new Float32Array(n);
      if (withVel) { o.vx = new Float32Array(n); o.vy = new Float32Array(n); o.vz = new Float32Array(n); }
      return o;
    }

    // Fills out for frame f (any number, any order). Returns how many items are currently in flight or skittering.
    function at(f, out) {
      const ox = out.x, oy = out.y, oz = out.z, os = out.spin, oz2 = out.size, oa = out.alpha, ol = out.lift;
      const vx = out.vx, vy = out.vy, vz = out.vz, osx = out.sx, osy = out.sy;
      let moving = 0;
      swayAt(f); const sx0 = swX, sz0 = swZ;
      swayAt(f + 0.5); const sxp = swX, szp = swZ;
      swayAt(f - 0.5); const sxm = swX, szm = swZ;
      for (let i = 0; i < n; i++) {
        if (f <= TS[i]) {
          ox[i] = X0[i]; oy[i] = Y0[i]; oz[i] = Z0[i]; os[i] = SP0[i]; oz2[i] = 1; oa[i] = 1; ol[i] = 0;
          osx[i] = SX0[i]; osy[i] = SY0[i];
          if (vx) { vx[i] = 0; vy[i] = 0; vz[i] = 0; }
          continue;
        }
        swX = sx0; swZ = sz0; ev(i, f);
        ox[i] = sc.x; oy[i] = sc.y; oz[i] = sc.z; os[i] = sc.spin; oz2[i] = sc.size; oa[i] = sc.alpha; ol[i] = sc.lift;
        osx[i] = sc.sx; osy[i] = sc.sy;
        if (f < TE[i]) moving++;
        if (vx) {
          if (f >= TE[i]) { vx[i] = 0; vy[i] = 0; vz[i] = 0; continue; }
          swX = sxp; swZ = szp; ev(i, f + 0.5); const ax = sc.sx, ay = sc.sy, az = sc.z;
          swX = sxm; swZ = szm; ev(i, f - 0.5);
          vx[i] = ax - sc.sx; vy[i] = ay - sc.sy; vz[i] = az - sc.z;   // the stretch follows the motion on the screen
        }
      }
      return moving;
    }

    function stats() {
      return {
        count: n, leaves: counts[0], petals: counts[1], dust: counts[2],
        exitDownwind: exits[0], exitUpwind: exits[1], exitTop: exits[2],
        restInsideTrunk: inTrunk, activeRange: [minTs, maxTe],
        frontStart: cfg.start, frontEnd: cfg.start + cfg.frontDur, end: cfg.end, windDir: dir,
      };
    }

    return { at, alloc, stats, activeRange: [Math.floor(minTs), Math.ceil(maxTe)], ts: TS, te: TE, exitType, kind: KIND, cfg, count: n };
  }

  const api = { buildGust, DEFAULTS, makeCamera, buildHero, HERO_T, HERO_DEFAULTS, ZL: FOCAL / SENSOR };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.buildGust = buildGust; root.Gust3D = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
