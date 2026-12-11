'use strict';
/* Tree renderer. One module, used by the film page.
   Geometry: every chain is a ribbon along its polyline with tube depth, plus ball joints at sharp bends
   so the skin is continuous; a chain's end is always a hard edge, never a ball. Colour comes from projecting the photographs of a look (a ring of eight views,
   or a single view) onto that surface; sprites (leaves, petals) are depth-tested against the same depth buffer. Plain WebGL2. */
window.Tree3D = (() => {
  const RAD = Math.PI / 180, AX = 0.5, GROUND_Y = 0.08, CAMERA_M = 8, M_PER_UNIT = 6 / 0.81, ZR = 1.4, PAD = 0.3;
  const FLOATS = 30;                       // per instance: c0 c1 (6), r0 r1 (2), T0 T1 (6), chain id (1), disp0 disp1 (6), parent tangent, joint, [parent radius, base distance 0, 1] (9)
  const RAINBOW = [[0.0, 0, 0, 0], [0.38, 135, 0, 0], [0.80, 255, 0, 0], [1.28, 255, 136, 0], [1.83, 255, 255, 0], [2.47, 135, 210, 15], [3.23, 0, 200, 0], [4.14, 0, 220, 160],
    [5.28, 0, 220, 255], [6.73, 60, 150, 255], [8.71, 0, 0, 255], [11.6, 140, 0, 255], [16.5, 255, 0, 255], [27.4, 255, 130, 200], [50.0, 255, 210, 230], [100.0, 255, 255, 255]];
  const MODES = { photo: 1, depth: 2, normals: 3, skeleton: 4 };
  const SPRITE_CELL = 256;
  const FLORA_SLOTS = 8;                   // sprite atlas slots 0-7 hold flora sets, 8 and up the birds
  // The next animation frame. In a tab that is not in front none comes, and a film export there must still be able to load a
  // look: the wait then ends with the next turn of the event loop, also when the tab leaves the front during the wait.
  const nextFrame = () => new Promise(r => {
    if (document.hidden) { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); return; }
    let id = 0;
    const go = () => { cancelAnimationFrame(id); document.removeEventListener('visibilitychange', vis); r(); };
    const vis = () => { if (document.hidden) go(); };
    document.addEventListener('visibilitychange', vis); id = requestAnimationFrame(go);
  });

  /* ───────────────────────── shaders ───────────────────────── */
  const VS = `#version 300 es
precision highp float;
in vec3 aC0; in vec3 aC1; in vec2 aRR; in vec3 aT0; in vec3 aT1; in float aId; in vec3 aD0; in vec3 aD1; in vec3 aTP; in vec3 aCP; in vec3 aBL;
uniform vec4 uWin; uniform float uPad;
flat out vec3 vTP; flat out vec3 vCP; flat out vec3 vBL; flat out vec3 vC0; flat out vec3 vC1; flat out vec3 vT0; flat out vec3 vT1; flat out vec2 vRR; flat out float vId; flat out vec3 vD0; flat out vec3 vD1;
vec2 enorm(vec3 T) { float m = length(T.xy); return m < 1e-6 ? vec2(1.0, 0.0) : vec2(T.y, -T.x) / m; }
void main() {
  float PAD = uPad / 2048.0;
  int i = gl_VertexID;
  vec2 pos;
  if (aRR.y < 0.0) {
    float R = aRR.x + PAD;
    pos = aC0.xy + vec2((i & 1) == 0 ? -R : R, i < 2 ? -R : R);
  } else {
    float sg = (i & 1) == 0 ? 1.0 : -1.0;
    vec2 n0 = enorm(aT0) * (aRR.x + PAD), n1 = enorm(aT1) * (aRR.y + PAD);
    pos = i < 2 ? aC0.xy + sg * n0 : aC1.xy + sg * n1;
  }
  gl_Position = vec4(((pos - uWin.xy) / uWin.zw) * 2.0 - 1.0, 0.0, 1.0);
  vC0 = aC0; vC1 = aC1; vT0 = aT0; vT1 = aT1; vRR = aRR; vId = aId; vD0 = aD0; vD1 = aD1; vTP = aTP; vCP = aCP; vBL = aBL;
}`;
  const JOIN_BAND = 3.0, JOIN_BACK = 0.3, JOIN_GRAIN = 0.9;
  const FS_HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray; precision highp sampler2DArrayShadow;
`;
  const FS_RIB_IN = `flat in vec3 vC0; flat in vec3 vC1; flat in vec3 vT0; flat in vec3 vT1; flat in vec2 vRR; flat in float vId; flat in vec3 vD0; flat in vec3 vD1; flat in vec3 vTP; flat in vec3 vCP; flat in vec3 vBL;
`;
  const FS_COMMON = `
uniform float uCut; uniform vec3 uPerch; uniform float uZR; uniform float uZP; uniform vec4 uWin; uniform vec2 uOrg; uniform float uSize; uniform int uMode; uniform int uPass; uniform float uPad; uniform float uAlpha; uniform float uZLock;
uniform float uYC; uniform float uYS; uniform float uPC; uniform float uPS; uniform float uFy;
uniform sampler2DArray uPhoto; uniform sampler2DArrayShadow uDepth; uniform sampler2D uChain;
uniform sampler2DArray uPhotoB; uniform sampler2DArrayShadow uDepthB; uniform sampler2D uChainB;
uniform vec2 uShiftB[8]; uniform float uDRB; uniform float uLodB; uniform int uTwo;
uniform vec2 uShift[8]; uniform float uVC[8]; uniform float uVS[8];
uniform int uKA; uniform float uHB; uniform float uLod; uniform int uSingle; uniform float uDR;
uniform vec3 uSun; uniform float uSunK;
uniform float uRS[16]; uniform vec3 uRC[16];
out vec4 o;
vec2 enorm(vec3 T) { float m = length(T.xy); return m < 1e-6 ? vec2(1.0, 0.0) : vec2(T.y, -T.x) / m; }
vec3 rainbow(float d) {
  if (d <= uRS[0]) return uRC[0];
  for (int i = 0; i < 15; i++) if (d <= uRS[i + 1]) return mix(uRC[i], uRC[i + 1], (d - uRS[i]) / (uRS[i + 1] - uRS[i]));
  return uRC[15];
}
// camera-space direction/point to world (inverse of pitch about the fork, then yaw about the trunk)
vec3 toWorld(vec3 c, bool pt) {
  float fy = pt ? uFy : 0.0, x = c.x - (pt ? 0.5 : 0.0);
  float yy = c.y - fy;
  float y = fy + yy * uPC + c.z * uPS, z = c.z * uPC - yy * uPS;
  float dx = x * uYC - z * uYS, zw = x * uYS + z * uYC;
  return vec3(dx + (pt ? 0.5 : 0.0), y, zw);
}
// does photograph k see this surface point squarely and unobstructed? col is its colour there.
// A single look has one photograph: it is projected straight through the tree and only its alpha decides.
bool seen(int k, int ring, vec3 Pw, vec3 nw, bool loose, out vec3 col, out float fac) {
  col = vec3(0.0); fac = 1.0;
  vec3 pk = Pw;
  float dr = ring == 0 ? uDR : uDRB; vec2 sh = ring == 0 ? uShift[k] : uShiftB[k];
  if (uSingle == 0) {
    float vc = uVC[k], vs = uVS[k], dx = Pw.x - 0.5;
    pk = vec3(0.5 + dx * vc + Pw.z * vs, Pw.y, Pw.z * vc - dx * vs);
    fac = nw.z * vc - nw.x * vs;
    if (fac < 0.01) return false;
  }
  if (pk.x < 0.0 || pk.x > 1.0 || pk.y < 0.0 || pk.y > 1.0) return false;
  if (uSingle == 0 && !loose) {
    // visibility by four hardware depth comparisons, each a bilinear 2x2 vote, set a texel apart: the occlusion edge is soft over about three texels,
    // so a one-view region does not end in a staircase and the plates' disagreement is not shown as a hard line
    float eps = 0.006 + 0.03 * (1.0 - fac), ref = clamp(0.5 - (pk.z + eps) / ${ZR.toFixed(1)}, 0.0, 1.0), vis = 0.0, ih = 1.0 / dr;
    for (int j = 0; j < 4; j++) {
      vec2 o2 = vec2((j & 1) == 0 ? -ih : ih, (j & 2) == 0 ? -ih : ih);
      vis += 0.25 * (ring == 0 ? texture(uDepth, vec4(pk.xy + o2, float(k), ref)) : texture(uDepthB, vec4(pk.xy + o2, float(k), ref)));
    }
    if (vis < 0.02) return false;
    fac *= vis;
  }
  vec3 uv = vec3(pk.x + sh.x, 1.0 - pk.y + sh.y, float(k));
  vec4 ph = ring == 0 ? textureLod(uPhoto, uv, uLod) : textureLod(uPhotoB, uv, uLodB);
  if (ph.a < 0.5) return false;
  col = ph.rgb / ph.a;
  return true;
}
// colour of the wood at a point as ring 0 (the trunk's bark) or ring 1 (the crown's bark) shows it
vec3 ringColor(int ring, vec3 Pw, vec3 nw, float id) {
  int kA = uKA, kB = uSingle == 1 ? uKA : ((uKA + 1) & 7);
  vec3 cA, cB; float fA, fB;
  bool sA = seen(kA, ring, Pw, nw, false, cA, fA), sB = uSingle == 1 ? false : seen(kB, ring, Pw, nw, false, cB, fB);
  float wA = sA ? (1.0 - uHB) * fA * fA : 0.0, wB = sB ? uHB * fB * fB : 0.0;
  vec3 col;
  if (wA + wB > 1e-5) {
    col = (wA * cA + wB * cB) / (wA + wB);
  } else if (sA || sB) {
    float u = sA ? fA : 0.0, v = sB ? fB : 0.0;
    col = (u * cA + v * cB) / (u + v);
  } else {
    bool got = false; col = vec3(0.0);
    for (int d = 1; d <= 3 && !got && uSingle == 0; d++) {
      int k1 = (kA - d + 8) & 7, k2 = (kB + d) & 7; vec3 c1, c2; float f1, f2;
      bool s1 = seen(k1, ring, Pw, nw, false, c1, f1), s2 = seen(k2, ring, Pw, nw, false, c2, f2);
      if (s1 || s2) { got = true; col = (s1 && (!s2 || f1 >= f2)) ? c1 : c2; }
    }
    if (!got) col = ring == 0 ? texelFetch(uChain, ivec2(int(id), 0), 0).rgb : texelFetch(uChainB, ivec2(int(id), 0), 0).rgb;
  }
  return col;
}
// the wood's colour at a point of the photographs without asking whether the surface is the one in front: the plates' own bark there
bool ringLoose(int ring, vec3 P, vec3 nw, out vec3 col) {
  int kA = uKA, kB = uSingle == 1 ? uKA : ((uKA + 1) & 7);
  vec3 cA, cB; float fA, fB;
  bool sA = seen(kA, ring, P, nw, true, cA, fA), sB = uSingle == 1 ? false : seen(kB, ring, P, nw, true, cB, fB);
  float wA = sA ? (1.0 - uHB) * fA * fA : 0.0, wB = sB ? uHB * fB * fB : 0.0;
  col = vec3(0.0);
  if (wA + wB > 1e-5) { col = (wA * cA + wB * cB) / (wA + wB); return true; }
  if (sA || sB) { float u = sA ? fA : 0.0, v = sB ? fB : 0.0; col = (u * cA + v * cB) / (u + v); return true; }
  return false;
}
float hash3(vec3 q) { q = fract(q * 0.3183099 + 0.1); q *= 17.0; return fract(q.x * q.y * q.z * (q.x + q.y + q.z)); }
// value noise on the wood's rest position: it rides with the tree, so a ragged edge does not swim while the view turns
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1,0,0)), f.x), mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x), mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
vec3 pack24(float x) { float v = floor(x * 16777215.0 + 0.5); float r = floor(v / 65536.0); float g = floor((v - r * 65536.0) / 256.0); return vec3(r, g, v - r * 65536.0 - g * 256.0) / 255.0; }
// the colour of the wood at rest position Pw (normal nw, shading normal nl): the photographs of the look projected on it, the per-chain fallbacks,
// the ring blend over a limb's first stretch and the parent's bark let in over the fork. id: the chain; pR: its parent's radius where it leaves one (0 else);
// dd0: the distance along the chain from its first point; Tw, Cw: the parent's tail direction and the chain's first point, at rest
vec4 woodShade(vec3 Pw, vec3 nw, vec3 nl, float id, float pR, float dd0, vec3 Tw, vec3 Cw) {
  vec3 col;
  float rk = texelFetch(uChain, ivec2(int(id), 0), 0).a;
  if (rk > 0.01 && rk < 0.1) col = texelFetch(uChain, ivec2(int(id), 0), 0).rgb;   // a thin chain: plain twig, the pack's twig colour
  else if (uTwo == 0) col = ringColor(0, Pw, nw, id);
  else if (rk > 0.9) col = ringColor(0, Pw, nw, id);
  else if (rk > 0.25) {
    float wb = pR > 0.0 ? smoothstep(0.0, 1.0, dd0 / (5.0 * pR)) : 1.0;
    col = wb <= 0.0 ? ringColor(0, Pw, nw, id) : (wb >= 1.0 ? ringColor(1, Pw, nw, id) : mix(ringColor(0, Pw, nw, id), ringColor(1, Pw, nw, id), wb));
  } else col = ringColor(1, Pw, nw, id);
  // the photographs paint a limb's bark apart from its parent's: the plate has a straight edge where the chain begins. Over the limb's first
  // stretch the parent's bark, read just below the fork and mirrored across it, is let in through a ragged edge, so the bark carries on up the limb
  float jm = 0.0;
  if (pR > 0.0 && !(rk > 0.01 && rk < 0.1) && uSingle == 0) {
    float dd = dd0, band = ${JOIN_BAND.toFixed(2)} * pR;
    if (dd < band) {
      float ap = max(dot(Pw - Cw, Tw), 0.0);
      vec3 Pb = Pw - Tw * (2.0 * ap + ${JOIN_BACK.toFixed(2)} * pR);
      int pring = (uTwo == 1 && rk < 0.25) ? 1 : 0;
      vec3 cb;
      if (ringLoose(pring, Pb, nw, cb)) {
        float w = 1.0 - smoothstep(0.0, 1.0, dd / band);
        float g = ${JOIN_GRAIN.toFixed(2)} * pR, nz = 0.6 * vnoise(Pw / g) + 0.4 * vnoise(Pw / (0.37 * g) + 7.3);
        nz = clamp((nz - 0.5) * 2.4 + 0.5, 0.0, 1.0);
        jm = clamp((1.3 * w - 0.15 - nz) / 0.12 + 0.5, 0.0, 1.0);
        col = mix(col, cb, jm);
      }
    }
  }
  float lam = max(dot(nl, uSun), 0.0);
  col *= mix(1.0, 0.22 + 1.08 * lam, uSunK);
  return vec4(clamp(col, 0.0, 1.0), 1.0) * uAlpha;
}
`;
  const FS = FS_HEAD + FS_RIB_IN + FS_COMMON + `
void main() {
  vec2 p = uWin.xy + (gl_FragCoord.xy - uOrg) / uSize * uWin.zw;
  if (p.y < ${GROUND_Y}) discard;
  bool ball = vRR.y < 0.0;
  vec3 n, dsp; float zs, rad, t = 0.0;
  if (ball) {
    vec2 q = (p - vC0.xy) / vRR.x; float L = length(q);
    if (L > 1.0 + (uPad / 2048.0) / vRR.x) discard;
    q *= min(1.0, 1.0 / max(L, 1e-9));
    // a joint only fills the footprint: its surface is the tube's own (miter tangent), so it joins the ribbons without a crease
    float m = length(vT0.xy); bool ok = m > 1e-6; float ms = ok ? m : 1.0;
    vec3 side = ok ? vec3(vT0.y, -vT0.x, 0.0) / ms : vec3(1.0, 0.0, 0.0);
    vec3 nc = ok ? vec3(-vT0.z * vT0.x, -vT0.z * vT0.y, m * m) / ms : vec3(0.0, 0.0, 1.0);
    float sb = clamp(dot(q, side.xy), -0.995, 0.995);
    n = normalize(sb * side + sqrt(1.0 - sb * sb) * nc); zs = vC0.z + vRR.x * n.z; dsp = vD0;
  } else {
    vec2 A = vC0.xy, B = vC1.xy, R0 = enorm(vT0) * vRR.x, R1 = enorm(vT1) * vRR.y, e = B - A;
    t = clamp(dot(p - A, e) / max(dot(e, e), 1e-14), 0.0, 1.0);
    vec2 mv = (1.0 - t) * R0 + t * R1;
    float s = dot(p - (A + t * e), mv) / max(dot(mv, mv), 1e-14);
    for (int i = 0; i < 3; i++) {
      mv = (1.0 - t) * R0 + t * R1;
      vec2 F = (1.0 - t) * A + t * B + s * mv - p, Pt = e + s * (R1 - R0);
      float det = Pt.x * mv.y - Pt.y * mv.x;
      if (abs(det) < 1e-14) det = 1e-14;
      float dt = (-F.x * mv.y + F.y * mv.x) / det, ds = (-Pt.x * F.y + Pt.y * F.x) / det;
      t = clamp(t + dt, 0.0, 1.0); s = clamp(s + ds, -1.0, 1.0);
    }
    s = clamp(s, -0.995, 0.995);
    vec3 a = (1.0 - t) * vT0 + t * vT1; a = a / max(length(a), 1e-12);
    float mm = length(a.xy); bool ok = mm > 1e-6; float ms = ok ? mm : 1.0;
    vec3 side = ok ? vec3(a.y, -a.x, 0.0) / ms : vec3(1.0, 0.0, 0.0);
    vec3 nc = ok ? vec3(-a.z * a.x, -a.z * a.y, mm * mm) / ms : vec3(0.0, 0.0, 1.0);
    n = s * side + sqrt(1.0 - s * s) * nc; n = n / max(length(n), 1e-12);
    rad = mix(vRR.x, vRR.y, t);
    zs = mix(vC0.z, vC1.z, t) + rad * n.z;
    dsp = mix(vD0, vD1, t);
  }
  // the cutaway: nothing nearer than uCut is drawn (1e9: the whole scene), but the limb the bird stands on (chain uPerch: it and the limbs it grows from, up to the trunk's foot; -1 none) is always drawn whole:
  // the part of it nearer than the cut is put just behind the bird, so it never covers the bird
  float zd = zs;
  if (zs > uCut) { if (abs(vId - uPerch.x) > 0.5 && abs(vId - uPerch.y) > 0.5 && abs(vId - uPerch.z) > 0.5) discard; zd = uCut - 0.002; }
  gl_FragDepth = 0.5 - zd / ${ZR.toFixed(1)};
  if (uPass == 1) { o = vec4(0.0); return; }
  // the depth pass of a depth of field: the surface's own depth, whatever the cut has done to the depth buffer; with a lock (uZLock, the main view's plate) the trunk is written at the focus, so it is never blurred
  if (uPass == 2) { float zo = uZLock > -50.0 && texelFetch(uChain, ivec2(int(vId), 0), 0).a > 0.9 ? uZLock : zs; o = vec4(pack24(clamp(0.5 - zo / uZP, 0.0, 1.0)), 1.0); return; }
  // depth view: the ramp spans the tree's own depth (red near, blue far), not the metres to the camera
  if (uMode == 2) { o = vec4(rainbow(mix(0.8, 7.5, clamp(0.5 - zs / (2.0 * uZR), 0.0, 1.0))) / 255.0, 1.0) * uAlpha; return; }
  // shading normal: near its base a child limb takes the normal of its parent's surface continued past the joint,
  // so the limb's edge does not show as a crease across the trunk (the photograph has none)
  vec3 nl = n;
  if (vBL.x > 0.0) {
    float w = smoothstep(0.0, 1.0, mix(vBL.y, vBL.z, t) / (2.5 * vBL.x));
    if (w < 1.0) {
      vec3 Tp = vTP / max(length(vTP), 1e-12); float m = length(Tp.xy); bool ok = m > 1e-6; float ms = ok ? m : 1.0;
      vec2 sd = ok ? vec2(Tp.y, -Tp.x) / ms : vec2(1.0, 0.0);
      float sp = clamp(dot(p - vCP.xy, sd) / vBL.x, -0.995, 0.995);
      vec3 nc = ok ? vec3(-Tp.z * Tp.x, -Tp.z * Tp.y, m * m) / ms : vec3(0.0, 0.0, 1.0);
      vec3 np = sp * vec3(sd, 0.0) + sqrt(1.0 - sp * sp) * nc;
      nl = normalize(mix(np, n, w));
    }
  }
  if (uMode == 3) { o = vec4((nl + 1.0) * 0.5, 1.0) * uAlpha; return; }
  // the photographs belong to the wood at rest: look the surface point up where it was before the wind moved it
  vec3 Pw = toWorld(vec3(p, zs) - dsp, true), nw = toWorld(n, false);
  vec3 Tw = vec3(0.0), Cw = vec3(0.0);
  if (vBL.x > 0.0) { Tw = toWorld(vTP / max(length(vTP), 1e-12), false); Cw = toWorld(vCP - dsp, true); }
  o = woodShade(Pw, nw, nl, vId, vBL.x, vBL.x > 0.0 ? mix(vBL.y, vBL.z, t) : 0.0, Tw, Cw);
}`;
  // The light wood mesh (?wood=mesh): the thick wood as one surface. Positions and normals are the tree at rest, in the stage's own axes; the camera turn
  // and the wind (the same function of rest height as the ribbons', from uWnd) are done here, the colour by the same woodShade as the ribbons'.
  const MVS = `#version 300 es
precision highp float;
in vec3 aPos; in vec3 aNrm; in float aChain; in float aArc;
uniform vec4 uWin; uniform float uYC; uniform float uYS; uniform float uPC; uniform float uPS; uniform float uFy; uniform vec4 uWnd;
out vec3 vRest; out vec3 vNc; out vec3 vNw; out float vZs; flat out float vChain; flat out float vArc;
vec3 cam(vec3 p, bool vc) {
  float ax = vc ? 0.0 : ${AX.toFixed(1)}, fy = vc ? 0.0 : uFy;
  float dx = p.x - ax;
  float x = ax + dx * uYC + p.z * uYS, y = p.y, z = p.z * uYC - dx * uYS;
  float y2 = fy + (y - fy) * uPC - z * uPS; z = z * uPC + (y - fy) * uPS; y = y2;
  return vec3(x, y, z);
}
void main() {
  float h = max(0.0, (aPos.y - ${GROUND_Y}) / 0.84);
  float s = 0.84 * 1.15 * (uWnd.x * h * h * h + uWnd.y * h * h * h * h);
  vec3 c = cam(aPos, false) + cam(vec3(s * uWnd.z, 0.0, s * uWnd.w), true);
  gl_Position = vec4(((c.xy - uWin.xy) / uWin.zw) * 2.0 - 1.0, 0.0, 1.0);
  vRest = aPos; vNw = aNrm; vNc = cam(aNrm, true); vZs = c.z; vChain = aChain; vArc = aArc;
}`;
  const MFS = FS_HEAD + `in vec3 vRest; in vec3 vNc; in vec3 vNw; in float vZs; flat in float vChain; flat in float vArc;
uniform sampler2D uMT;
` + FS_COMMON + `
void main() {
  vec2 p = uWin.xy + (gl_FragCoord.xy - uOrg) / uSize * uWin.zw;
  if (p.y < ${GROUND_Y}) discard;
  vec3 n = normalize(vNc), nw = normalize(vNw);
  float zs = vZs, vId = vChain, zd = zs;
  if (zs > uCut) { if (abs(vId - uPerch.x) > 0.5 && abs(vId - uPerch.y) > 0.5 && abs(vId - uPerch.z) > 0.5) discard; zd = uCut - 0.002; }
  gl_FragDepth = 0.5 - zd / ${ZR.toFixed(1)};
  if (uPass == 1) { o = vec4(0.0); return; }
  if (uPass == 2) { float zo = uZLock > -50.0 && texelFetch(uChain, ivec2(int(vId), 0), 0).a > 0.9 ? uZLock : zs; o = vec4(pack24(clamp(0.5 - zo / uZP, 0.0, 1.0)), 1.0); return; }
  if (uMode == 2) { o = vec4(rainbow(mix(0.8, 7.5, clamp(0.5 - zs / (2.0 * uZR), 0.0, 1.0))) / 255.0, 1.0) * uAlpha; return; }
  if (uMode == 3) { o = vec4((n + 1.0) * 0.5, 1.0) * uAlpha; return; }
  vec4 a = texelFetch(uMT, ivec2(int(vId), 0), 0), b = texelFetch(uMT, ivec2(int(vId), 1), 0);
  o = woodShade(vRest, nw, n, vId, a.w, a.w > 0.0 ? vArc * b.w : 0.0, a.xyz, b.xyz);
}`;
  const SVS = `#version 300 es
precision highp float;
in vec3 aPos; in vec4 aGeo; in vec4 aPose; in vec4 aCell; in vec4 aGain;
uniform vec4 uWin;
out vec2 vUV; flat out float vLayer; flat out vec4 vGain; flat out float vZ; flat out float vI;
void main() {
  int i = gl_VertexID;
  float u = float(i & 1), v = float(i >> 1);
  // aGeo: size (stage units), rot, sx, sy ; aPose: ox, oy, stretch vector (screen, y up: direction x length factor) ; aCell: layer ; aGain: rgb gain, alpha
  vec2 l = vec2(u - 0.5 - aPose.x, v - 0.5 - aPose.y) * aGeo.x * vec2(aGeo.z, aGeo.w);
  float c = cos(aGeo.y), s = sin(aGeo.y);
  vec2 r = vec2(l.x * c - l.y * s, l.x * s + l.y * c);
  vec2 d = vec2(r.x, -r.y);
  float kv = length(aPose.zw);
  if (kv > 1e-5) { vec2 vh = aPose.zw / kv; d += vh * (kv * dot(d, vh)); }
  vec2 pos = aPos.xy + d;
  gl_Position = vec4(((pos - uWin.xy) / uWin.zw) * 2.0 - 1.0, 0.0, 1.0);
  vUV = vec2(u, v); vLayer = aCell.x; vGain = aGain; vZ = aPos.z; vI = float(gl_InstanceID);
}`;
  const SFS = `#version 300 es
precision highp float; precision highp sampler2DArray;
in vec2 vUV; flat in float vLayer; flat in vec4 vGain; flat in float vZ; flat in float vI;
uniform sampler2DArray uA0; uniform sampler2DArray uA1; uniform sampler2DArray uA2; uniform sampler2DArray uA3; uniform sampler2DArray uA4; uniform sampler2DArray uA5; uniform sampler2DArray uA6; uniform sampler2DArray uA7; uniform sampler2DArray uA8; uniform sampler2DArray uA9;
uniform float uCut; uniform float uBird; uniform float uOnly; uniform float uZOut; uniform float uZP;
out vec4 o;
vec3 pack24(float x) { float v = floor(x * 16777215.0 + 0.5); float r = floor(v / 65536.0); float g = floor((v - r * 65536.0) / 256.0); return vec3(r, g, v - r * 65536.0 - g * 256.0) / 255.0; }
void main() {
  // vLayer = 36 * atlas slot + cell; the branch is uniform over a sprite, gradients are taken before it
  int sl = int(floor(vLayer / 36.0 + 0.001)); float ly = vLayer - float(sl) * 36.0;
  if (uOnly > 0.5 && uOnly < 1.5 && abs(vI - uBird) < 0.5) discard;   // the loupe's blur passes: the bird in focus apart from the rest (1 all but it, 2 it alone)
  if (uOnly > 1.5 && uOnly < 2.5 && abs(vI - uBird) > 0.5) discard;
  if (uOnly > 2.5 && uOnly < 3.5 && abs(vI - uBird) < 0.5) discard;   // the main view's layers: 3 all but the hero leaf, 4 the hero leaf alone (no cutaway)
  if (uOnly > 3.5 && abs(vI - uBird) > 0.5) discard;
  if (uOnly < 2.5 && uBird >= 0.0 && vI > uBird && sl < ${FLORA_SLOTS}) discard;   // the cutaway: the sprites are drawn far to near, so every piece after the bird's own is nearer than it and is left out
  vec2 gx = dFdx(vUV), gy = dFdy(vUV); vec3 uvl = vec3(vUV, ly); vec4 t;
  if (sl == 0) t = textureGrad(uA0, uvl, gx, gy);
  else if (sl == 1) t = textureGrad(uA1, uvl, gx, gy);
  else if (sl == 2) t = textureGrad(uA2, uvl, gx, gy);
  else if (sl == 3) t = textureGrad(uA3, uvl, gx, gy);
  else if (sl == 4) t = textureGrad(uA4, uvl, gx, gy);
  else if (sl == 5) t = textureGrad(uA5, uvl, gx, gy);
  else if (sl == 6) t = textureGrad(uA6, uvl, gx, gy);
  else if (sl == 7) t = textureGrad(uA7, uvl, gx, gy);
  else if (sl == 8) t = textureGrad(uA8, uvl, gx, gy);
  else t = textureGrad(uA9, uvl, gx, gy);
  float a = t.a * vGain.w;
  if (a < 0.02) discard;
  gl_FragDepth = 0.5 - vZ / ${ZR.toFixed(1)};
  if (uZOut > 0.5) { if (a < 0.4) discard; o = vec4(pack24(clamp(0.5 - vZ / uZP, 0.0, 1.0)), 1.0); return; }
  o = vec4(clamp(t.rgb * vGain.rgb, 0.0, 1.0) * vGain.w, a);
}`;

  function create(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 is not available in this browser');
    const compile = (vs, fs) => {
      const mkS = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      const p = gl.createProgram();
      gl.attachShader(p, mkS(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mkS(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const locs = {};
      p.u = n => (n in locs ? locs[n] : (locs[n] = gl.getUniformLocation(p, n)));
      return p;
    };
    const progMain = compile(VS, FS), progSprite = compile(SVS, SFS);
    const progMesh = compile(MVS, MFS);
    const R = { gl, pack: null, slots: [], budget: 270e6, epoch: 0, stats: { frameMs: 0, quads: 0, sprites: 0, texBytes: 0, loadMs: 0 }, tier: 'full' };

    // main instance layout
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const instBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    for (const [nm, sz, off] of [['aC0', 3, 0], ['aC1', 3, 3], ['aRR', 2, 6], ['aT0', 3, 8], ['aT1', 3, 11], ['aId', 1, 14], ['aD0', 3, 15], ['aD1', 3, 18], ['aTP', 3, 21], ['aCP', 3, 24], ['aBL', 3, 27]]) {
      const loc = gl.getAttribLocation(progMain, nm);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, FLOATS * 4, off * 4); gl.vertexAttribDivisor(loc, 1);
    }
    // sprite instance layout: pos (3), geo (4), pose (4), cell (4), gain (4)
    const svao = gl.createVertexArray(); gl.bindVertexArray(svao);
    const sprBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, sprBuf);
    for (const [nm, sz, off] of [['aPos', 3, 0], ['aGeo', 4, 3], ['aPose', 4, 7], ['aCell', 4, 11], ['aGain', 4, 15]]) {
      const loc = gl.getAttribLocation(progSprite, nm);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 19 * 4, off * 4); gl.vertexAttribDivisor(loc, 1);
    }
    gl.bindVertexArray(null);
    // dummies bound while a depth map is being written, so no sampled texture is also the framebuffer attachment
    const dummyArr = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, dummyArr); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 1, 1, 1);
    const depthCompare = t => {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    const dummyDepth = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, dummyDepth); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH_COMPONENT32F, 1, 1, 1); depthCompare(dummyDepth);
    const dummy2d = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, dummy2d); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
    const fbo = gl.createFramebuffer();
    // sprite atlases: slots 0-7 are the flora sets (a tree's year names at most seven, all kept resident), slots 8 and 9 the two birds; one 36-layer array each
    // (every cell its own layer so mip levels never cross cells; flora layers are 256 px, a slot may ask for another size)
    const FL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(() => ({ tex: null, ready: false, bytes: 0 }));

    /* ───────────────────────── geometry ───────────────────────── */
    function densify(pts, profile) {
      const seg = [];
      for (let i = 1; i < pts.length; i++) seg.push(Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
      const total = seg.reduce((a, b) => a + b, 0), vt = [0];
      seg.forEach(l => vt.push(vt[vt.length - 1] + l / total));
      const ts = [...new Set([...vt, ...profile.map(k => k[0])])].sort((a, b) => a - b);
      const kt = profile.map(k => k[0]), kw = profile.map(k => k[1]);
      const out = [], w = [];
      for (const t of ts) {
        let i = 0;
        for (let j = 0; j < seg.length; j++) if (vt[j] <= t + 1e-12) i = j;
        const u = (t - vt[i]) / (vt[i + 1] - vt[i]);
        out.push(pts[i].map((a, d) => a + u * (pts[i + 1][d] - a)));
        let v = kw[kw.length - 1];
        for (let i2 = 0; i2 < kt.length - 1; i2++) if (t <= kt[i2 + 1] + 1e-12) { v = kw[i2] + (kw[i2 + 1] - kw[i2]) * (t - kt[i2]) / (kt[i2 + 1] - kt[i2]); break; }
        w.push(v);
      }
      return [out, w];
    }
    // everything one tree's pack gives the drawing and the ring loader; a second tree can be prepared while the first is on show
    function makeCtx(pack) {
      const c = { pack, byId: {}, index: {} };
      pack.chains.forEach((ch, i) => { c.byId[ch.id] = ch; c.index[ch.id] = i; });
      c.dense = pack.chains.map(ch => {
        let p = ch.pts3.map(q => q.slice()), w = ch.w.slice();
        if (ch.wprofile) [p, w] = densify(p, ch.wprofile);
        const cum = [0];
        for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1], p[i][2] - p[i - 1][2]));
        return { p, w, cum, total: cum[cum.length - 1] };
      });
      c.parentTail = pack.chains.map(ch => { const q = ch.parent ? c.byId[ch.parent].pts3 : null; return q ? [q[q.length - 2], q[q.length - 1]] : null; });
      c.parentR = pack.chains.map(ch => (ch.parent ? c.dense[c.index[ch.parent]].w[c.dense[c.index[ch.parent]].w.length - 1] / 2 : 0));
      // a pack built with patch.side_limb: a chain whose first point is more than 1e-4 from its parent's last point is a side limb and leaves its parent by its own geometry
      const sideOn = !!(pack.patch && pack.patch.side_limb === true);
      c.side = pack.chains.map((ch, i) => {
        if (!sideOn || !ch.parent) return false;
        const s0 = c.dense[i].p[0], pp = c.dense[c.index[ch.parent]].p, e = pp[pp.length - 1];
        return Math.hypot(s0[0] - e[0], s0[1] - e[1], s0[2] - e[2]) > 1e-4;
      });
      c.hasChild = pack.chains.map(() => false);
      pack.chains.forEach(ch => { if (ch.parent) c.hasChild[c.index[ch.parent]] = true; });
      c.fy = pack.fork[1];
      // per chain: 255 the trunk, 128 a limb that leaves it, 8 a thin chain (plain twig colour), 0 the rest (read by the shader to choose the bark ring)
      const tc = pack.chains.find(ch => ch.role === 'trunk');
      c.trunkFlag = pack.chains.map(ch => (ch.thin ? 8 : tc && ch.id === tc.id ? 255 : (tc && ch.parent === tc.id ? 128 : 0)));
      // half-depth of the tree about its axis: how far any part can lie in front of or behind it, whatever the yaw
      let zr = 0.05; pack.chains.forEach(ch => ch.pts3.forEach(q => { zr = Math.max(zr, Math.hypot(q[0] - 0.5, q[2])); })); c.zr = zr * 1.04;
      const stage = {};
      stage.wood = pack.chains.map((ch, i) => ({ ci: i, frac: 1 }));
      stage.trunk = pack.stages.trunk.map(s => ({ ci: c.index[s.id], frac: s.frac }));
      const keep = new Set(pack.stages.winter);
      stage.winter = stage.wood.filter(s => keep.has(pack.chains[s.ci].id));
      c.stage = stage;
      return c;
    }
    function useCtx(c) {
      R.cur = c; R.pack = c.pack; R.byId = c.byId; R.index = c.index; R.dense = c.dense; R.parentTail = c.parentTail; R.parentR = c.parentR; R.side = c.side;
      R.hasChild = c.hasChild; R.fy = c.fy; R.trunkFlag = c.trunkFlag; R.zr = c.zr; R.stage = c.stage;
    }
    function prepare(pack) { const c = makeCtx(pack); useCtx(c); return c; }
    const cs = [0, 0, 0];
    function toCam(p, yaw, pitch, out, vec) {
      const c = Math.cos(yaw * RAD), s = Math.sin(yaw * RAD), dx = p[0] - (vec ? 0 : AX);
      let x = (vec ? 0 : AX) + dx * c + p[2] * s, y = p[1], z = p[2] * c - dx * s;
      if (pitch) {
        const cp = Math.cos(pitch * RAD), sp = Math.sin(pitch * RAD), fy = vec ? 0 : R.fy;
        const y2 = fy + (y - fy) * cp - z * sp; z = z * cp + (y - fy) * sp; y = y2;
      }
      out[0] = x; out[1] = y; out[2] = z;
      return out;
    }
    let ibuf = new Float32Array(FLOATS * 4096);
    const PX = new Float64Array(3 * 512), PD = new Float64Array(3 * 512), PW = new Float64Array(512), PT = new Float64Array(3 * 512), PU = new Float64Array(3 * 512), cumL = new Float64Array(512);
    // Instances for a list of {ci, frac}: ribbons plus ball joints. wind(y) -> [dx, dy, dz] (world displacement) or null.
    function build(list, yaw, pitch, wind, wantPolys) {
      let bound = 0;
      for (const it of list) bound += R.dense[it.ci].p.length * 2 + 2;
      if (ibuf.length < bound * FLOATS) ibuf = new Float32Array(bound * FLOATS * 2);
      const polys = wantPolys ? [] : null;
      let o = 0, nq = 0;
      const a = [0, 0, 0], b = [0, 0, 0], tp = [0, 0, 0], dv = [0, 0, 0];
      const camPt = (p, outP, outD) => {
        toCam(p, yaw, pitch, outP);
        if (wind) { const d = wind(p[1]); toCam(d, yaw, pitch, outD, true); outP[0] += outD[0]; outP[1] += outD[1]; outP[2] += outD[2]; } else { outD[0] = outD[1] = outD[2] = 0; }
      };
      for (const it of list) {
        const d = R.dense[it.ci], target = it.frac * d.total;
        if (target <= 0) continue;
        let n = 0;
        const put = (p, w) => {
          camPt(p, a, dv);
          PX[n * 3] = a[0]; PX[n * 3 + 1] = a[1]; PX[n * 3 + 2] = a[2]; PD[n * 3] = dv[0]; PD[n * 3 + 1] = dv[1]; PD[n * 3 + 2] = dv[2]; PW[n] = w / 2 * (it.rs || 1); n++;
        };
        let last = 0;
        for (let i = 0; i < d.p.length; i++) { if (d.cum[i] <= target + 1e-12) { put(d.p[i], d.w[i]); last = i; } else break; }
        if (last < d.p.length - 1 && target > d.cum[last] + 1e-9) {
          const u = (target - d.cum[last]) / (d.cum[last + 1] - d.cum[last]), p0 = d.p[last], p1 = d.p[last + 1];
          put([p0[0] + u * (p1[0] - p0[0]), p0[1] + u * (p1[1] - p0[1]), p0[2] + u * (p1[2] - p0[2])], d.w[last] + u * (d.w[last + 1] - d.w[last]));
        }
        if (n < 2) continue;
        if (polys) polys.push({ ci: it.ci, n, P: Float32Array.from(PX.subarray(0, n * 3)) });
        if (wantPolys === 'only') continue;
        // unit segment directions and miter tangents
        for (let i = 0; i < n - 1; i++) {
          const x = PX[i * 3 + 3] - PX[i * 3], y = PX[i * 3 + 4] - PX[i * 3 + 1], z = PX[i * 3 + 5] - PX[i * 3 + 2], m = Math.hypot(x, y, z);
          if (m > 1e-12) { PU[i * 3] = x / m; PU[i * 3 + 1] = y / m; PU[i * 3 + 2] = z / m; } else { PU[i * 3] = x; PU[i * 3 + 1] = y; PU[i * 3 + 2] = z; }
        }
        for (let i = 1; i < n - 1; i++) {
          const sx = PU[i * 3 - 3] + PU[i * 3], sy = PU[i * 3 - 2] + PU[i * 3 + 1], sz = PU[i * 3 - 1] + PU[i * 3 + 2], m = Math.hypot(sx, sy, sz);
          PT[i * 3] = m > 1e-12 ? sx / m : sx; PT[i * 3 + 1] = m > 1e-12 ? sy / m : sy; PT[i * 3 + 2] = m > 1e-12 ? sz / m : sz;
        }
        PT[(n - 1) * 3] = PU[(n - 2) * 3]; PT[(n - 1) * 3 + 1] = PU[(n - 2) * 3 + 1]; PT[(n - 1) * 3 + 2] = PU[(n - 2) * 3 + 2];
        const par = R.parentTail[it.ci];
        let pR = 0;
        if (par) {
          pR = R.parentR[it.ci];
          camPt(par[0], a, dv); camPt(par[1], b, dv);
          const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2], m = Math.hypot(x, y, z) || 1;
          PT[0] = x / m; PT[1] = y / m; PT[2] = z / m;
          // a side limb of a pack built for it (patch.side_limb) is cut square to its own first segment and carries its own start width: nothing of its parent's end is taken
          if (R.side[it.ci]) { PT[0] = PU[0]; PT[1] = PU[1]; PT[2] = PU[2]; pR = 0; }
        } else { PT[0] = 0; PT[1] = 1; PT[2] = 0; }
        cumL[0] = 0;
        for (let i = 0; i < n - 1; i++) cumL[i + 1] = cumL[i] + Math.hypot(PX[i * 3 + 3] - PX[i * 3], PX[i * 3 + 4] - PX[i * 3 + 1], PX[i * 3 + 5] - PX[i * 3 + 2]);
        for (let i = 0; i < n - 1; i++) {
          ibuf[o] = PX[i * 3]; ibuf[o + 1] = PX[i * 3 + 1]; ibuf[o + 2] = PX[i * 3 + 2];
          ibuf[o + 3] = PX[i * 3 + 3]; ibuf[o + 4] = PX[i * 3 + 4]; ibuf[o + 5] = PX[i * 3 + 5];
          ibuf[o + 6] = PW[i]; ibuf[o + 7] = PW[i + 1];
          ibuf[o + 8] = PT[i * 3]; ibuf[o + 9] = PT[i * 3 + 1]; ibuf[o + 10] = PT[i * 3 + 2];
          ibuf[o + 11] = PT[i * 3 + 3]; ibuf[o + 12] = PT[i * 3 + 4]; ibuf[o + 13] = PT[i * 3 + 5];
          ibuf[o + 14] = it.ci;
          ibuf[o + 15] = PD[i * 3]; ibuf[o + 16] = PD[i * 3 + 1]; ibuf[o + 17] = PD[i * 3 + 2];
          ibuf[o + 18] = PD[i * 3 + 3]; ibuf[o + 19] = PD[i * 3 + 4]; ibuf[o + 20] = PD[i * 3 + 5];
          if (pR > 0) {
            ibuf[o + 21] = PT[0]; ibuf[o + 22] = PT[1]; ibuf[o + 23] = PT[2]; ibuf[o + 24] = PX[0]; ibuf[o + 25] = PX[1]; ibuf[o + 26] = PX[2];
            ibuf[o + 27] = pR; ibuf[o + 28] = cumL[i]; ibuf[o + 29] = cumL[i + 1];
          } else { for (let j = 21; j < 30; j++) ibuf[o + j] = 0; }
          o += FLOATS; nq++;
        }
        // ball joints where the chain turns sharply, so the skin is continuous round the bend. No ball ever closes an end: every chain, whole or part grown,
        // ends in a hard edge square to its last segment. A bend closer to the end than its own radius gets no ball either: it would stand out past the end as a dome.
        for (let i = 1; i < n - 1; i++) {
          const c = PU[i * 3 - 3] * PU[i * 3] + PU[i * 3 - 2] * PU[i * 3 + 1] + PU[i * 3 - 1] * PU[i * 3 + 2];
          if (c >= 0.995 || cumL[n - 1] - cumL[i] < PW[i]) continue;
          ibuf[o] = PX[i * 3]; ibuf[o + 1] = PX[i * 3 + 1]; ibuf[o + 2] = PX[i * 3 + 2];
          ibuf[o + 3] = PX[i * 3]; ibuf[o + 4] = PX[i * 3 + 1]; ibuf[o + 5] = PX[i * 3 + 2];
          ibuf[o + 6] = PW[i]; ibuf[o + 7] = -1;
          ibuf[o + 8] = ibuf[o + 11] = PT[i * 3]; ibuf[o + 9] = ibuf[o + 12] = PT[i * 3 + 1]; ibuf[o + 10] = ibuf[o + 13] = PT[i * 3 + 2];
          ibuf[o + 14] = it.ci;
          ibuf[o + 15] = PD[i * 3]; ibuf[o + 16] = PD[i * 3 + 1]; ibuf[o + 17] = PD[i * 3 + 2];
          ibuf[o + 18] = PD[i * 3]; ibuf[o + 19] = PD[i * 3 + 1]; ibuf[o + 20] = PD[i * 3 + 2];
          for (let j = 21; j < 30; j++) ibuf[o + j] = 0;
          ibuf[o + 30] = ibuf[o + 31] = -1;
          o += FLOATS; nq++;
        }
      }
      return { data: ibuf, n: nq, polys };
    }

    /* ───────────────────────── GPU slots (a ring is eight photographs, a single look is one) ───────────────────────── */
    const newTex = (target, levels, fmt, w, h, layers, filter) => {
      const t = gl.createTexture(); gl.bindTexture(target, t);
      if (layers) gl.texStorage3D(target, levels, fmt, w, h, layers); else gl.texStorage2D(target, levels, fmt, w, h);
      gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter === gl.LINEAR_MIPMAP_LINEAR ? gl.LINEAR : filter);
      gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    // ring 0 (units 0-2) clothes the trunk, ring 1 (units 7-9) every other chain; the same slot may serve both
    function bindFor(slot, slotB) {
      const b = slotB || slot;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, slot ? slot.photo : dummyArr);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, slot ? slot.depth : dummyDepth);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, slot ? slot.chain : dummy2d);
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D_ARRAY, b ? b.photo : dummyArr);
      gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D_ARRAY, b ? b.depth : dummyDepth);
      gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, b ? b.chain : dummy2d);
    }
    function setUniforms(prog, o) {
      const U = n => prog.u(n), slot = o.slot, slotB = o.slotB || o.slot;
      gl.uniform4f(U('uWin'), o.win[0], o.win[1], o.win[2], o.win[3]);
      gl.uniform1f(U('uCut'), o.cut === undefined ? 1e9 : o.cut); { const pc = o.perch || []; gl.uniform3f(U('uPerch'), pc.length > 0 ? pc[0] : -1, pc.length > 1 ? pc[1] : -1, pc.length > 2 ? pc[2] : -1); } gl.uniform1f(U('uZR'), R.zr); gl.uniform1f(U('uPad'), PAD); gl.uniform1f(U('uSize'), o.size); gl.uniform2f(U('uOrg'), o.box ? o.box[0] : 0, o.box ? o.box[1] : 0); gl.uniform1i(U('uMode'), o.mode); gl.uniform1i(U('uPass'), o.pass || 0); gl.uniform1f(U('uZP'), o.zp || ZR);
      gl.uniform1f(U('uAlpha'), o.alpha === undefined ? 1 : o.alpha); gl.uniform1f(U('uZLock'), o.zLock === undefined ? -100 : o.zLock);
      gl.uniform1f(U('uYC'), Math.cos(o.yaw * RAD)); gl.uniform1f(U('uYS'), Math.sin(o.yaw * RAD));
      gl.uniform1f(U('uPC'), Math.cos(o.pitch * RAD)); gl.uniform1f(U('uPS'), Math.sin(o.pitch * RAD)); gl.uniform1f(U('uFy'), R.fy);
      gl.uniform1i(U('uPhoto'), 0); gl.uniform1i(U('uDepth'), 1); gl.uniform1i(U('uChain'), 2);
      gl.uniform1i(U('uPhotoB'), 7); gl.uniform1i(U('uDepthB'), 8); gl.uniform1i(U('uChainB'), 9); gl.uniform1i(U('uTwo'), slot && slotB && slot !== slotB ? 1 : 0);
      const shiftB = new Float32Array(16);
      if (slotB) slotB.shift.forEach((s, k) => { shiftB[k * 2] = s[0]; shiftB[k * 2 + 1] = s[1]; });
      gl.uniform2fv(U('uShiftB[0]'), shiftB); gl.uniform1f(U('uDRB'), slotB ? slotB.dres : 1);
      gl.uniform1f(U('uLodB'), slotB ? Math.max(0, Math.log2(slotB.cell * o.win[2] / o.size)) : 0);
      const nv = slot ? slot.nv : 8, shift = new Float32Array(16);
      if (slot) slot.shift.forEach((s, k) => { shift[k * 2] = s[0]; shift[k * 2 + 1] = s[1]; });
      gl.uniform2fv(U('uShift[0]'), shift);
      gl.uniform1fv(U('uVC[0]'), Array.from({ length: 8 }, (_, k) => Math.cos(k * 45 * RAD)));
      gl.uniform1fv(U('uVS[0]'), Array.from({ length: 8 }, (_, k) => Math.sin(k * 45 * RAD)));
      const yw = ((o.yaw % 360) + 360) % 360, kA = Math.floor(yw / 45) % 8, r = yw - kA * 45, H = Math.max(o.handover || 8, 1e-3);
      const x = Math.min(1, Math.max(0, (r - (22.5 - H / 2)) / H));
      gl.uniform1i(U('uKA'), nv === 1 ? 0 : kA); gl.uniform1f(U('uHB'), x * x * (3 - 2 * x));
      gl.uniform1i(U('uSingle'), nv === 1 ? 1 : 0); gl.uniform1f(U('uDR'), slot ? slot.dres : 1);
      gl.uniform1f(U('uLod'), slot ? Math.max(0, Math.log2(slot.cell * o.win[2] / o.size)) : 0);
      const az = o.sun[0] * RAD, el = o.sun[1] * RAD;
      gl.uniform3f(U('uSun'), Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)); gl.uniform1f(U('uSunK'), o.sun[2]);
      gl.uniform1fv(U('uRS[0]'), RAINBOW.map(r2 => r2[0])); gl.uniform3fv(U('uRC[0]'), RAINBOW.flatMap(r2 => [r2[1], r2[2], r2[3]]));
      { const wk = o.windK || [0, 0, 0, 0]; gl.uniform4f(U('uWnd'), wk[0], wk[1], wk[2], wk[3]); }
      gl.uniform1i(U('uMT'), 10);
    }
    // A dynamic buffer is allocated once and only grown; each frame's data goes in with bufferSubData (respecifying it with bufferData
    // every draw leaves one retired copy of the buffer behind per draw, until the compositor next idles)
    const upload = (buf, data) => {
      if (data.byteLength > buf.cap) { buf.cap = Math.max(data.byteLength, buf.cap * 2, 1 << 20); gl.bufferData(gl.ARRAY_BUFFER, buf.cap, gl.DYNAMIC_DRAW); }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    };
    const instUp = { cap: 0 }, sprUp = { cap: 0 };
    function drawInst(g) {
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
      upload(instUp, g.data.subarray(0, g.n * FLOATS));
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, g.n);
    }
    function renderDepthMaps(slot, list) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
      gl.useProgram(progMain); bindFor(null, null);
      for (let k = 0; k < slot.nv; k++) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, slot.depth, 0, k);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('depth framebuffer incomplete');
        gl.viewport(0, 0, slot.dres, slot.dres); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT);
        setUniforms(progMain, { slot: null, yaw: 45 * k, pitch: 0, mode: 1, pass: 1, win: [0, 0, 1, 1], size: slot.dres, sun: [0, 0, 0] });
        drawInst(build(list, 45 * k, 0, null, false));
      }
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, null, 0, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    const lookOf = (ctx, id) => ctx.pack.looks[id];
    function tierOf(ctx, name) { const t = ctx.pack.tiers; return t[name] || t.full; }
    function urlOf(ctx, look, k, tier) { return ctx.pack.base + tierOf(ctx, tier).dir + '/' + look.views[k].file; }
    async function loadSlot(slot, id, tier, ctx) {
      const t0 = performance.now(), look = lookOf(ctx, id), T = tierOf(ctx, tier), cell = T.cell, nv = look.views.length;
      const full = ctx.pack.tiers.full.cell;
      Object.assign(slot, { look: id, tier, state: 'loading', nv, cell, dres: cell >= 1000 ? 1024 : 512, single: look.kind === 'single', stage: look.stage });
      [slot.photo, slot.depth, slot.chain].forEach(t => t && gl.deleteTexture(t));
      slot.photo = newTex(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(cell)) + 1, gl.RGBA8, cell, cell, nv, gl.LINEAR_MIPMAP_LINEAR);
      slot.depth = newTex(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH_COMPONENT32F, slot.dres, slot.dres, nv, gl.LINEAR); depthCompare(slot.depth);
      slot.chain = newTex(gl.TEXTURE_2D, 1, gl.RGBA8, 1024, 1, 0, gl.NEAREST);
      slot.shift = look.views.map(v => [(v.shift ? v.shift[0] : 0) / full, (v.shift ? v.shift[1] : 0) / full]);
      slot.bytes = Math.round(cell * cell * 4 * nv * 4 / 3) + slot.dres * slot.dres * 4 * nv + 4096;
      const list = ctx.stage[look.stage];
      if (look.kind !== 'single') { const prev = R.cur; useCtx(ctx); try { renderDepthMaps(slot, list); } finally { useCtx(prev); } }
      const c = document.createElement('canvas'); c.width = c.height = cell;
      const x = c.getContext('2d', { willReadFrequently: true }), out = new Uint8Array(cell * cell * 4);
      const sums = new Float64Array(ctx.pack.chains.length * 4), camP = [0, 0, 0];
      const imgs = look.views.map((_, k) => { const im = new Image(); im.src = urlOf(ctx, look, k, tier); return im.decode().then(() => im, e => { throw new Error('missing view ' + im.src); }); });
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, slot.photo);
      const epoch = R.epoch, gone = () => R.epoch !== epoch || slot.look !== id;
      for (let k = 0; k < nv; k++) {
        const img = await imgs[k];
        if (gone()) return;
        // with a ring already on screen, one view per animation frame so the load never stalls a frame
        if (k > 0 && R.slots.some(q => q !== slot && q.state === 'ready')) { await nextFrame(); if (gone()) return; }
        x.clearRect(0, 0, cell, cell); x.drawImage(img, 0, 0, cell, cell);
        const d = x.getImageData(0, 0, cell, cell).data;
        for (const it of list) for (const p of ctx.dense[it.ci].p) {
          toCam(p, 45 * k, 0, camP);
          const px = Math.round(camP[0] * cell + slot.shift[k][0] * cell - 0.5), py = Math.round((1 - camP[1]) * cell + slot.shift[k][1] * cell - 0.5);
          if (px < 0 || py < 0 || px >= cell || py >= cell) continue;
          const i = (py * cell + px) * 4;
          if (d[i + 3] < 200) continue;
          const q = it.ci * 4; sums[q] += d[i]; sums[q + 1] += d[i + 1]; sums[q + 2] += d[i + 2]; sums[q + 3] += 1;
        }
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i + 3] / 255;
          out[i] = Math.round(d[i] * a); out[i + 1] = Math.round(d[i + 1] * a); out[i + 2] = Math.round(d[i + 2] * a); out[i + 3] = d[i + 3];
        }
        // frames are drawn between the awaits: bind this ring's array again before every upload
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, slot.photo);
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k, cell, cell, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
        img.src = '';
      }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, slot.photo);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      const cc = new Uint8Array(1024 * 4);
      const all = [0, 0, 0, 0];
      for (let i = 0; i < ctx.pack.chains.length; i++) for (let j = 0; j < 4; j++) all[j] += sums[i * 4 + j];
      const mean = all[3] ? [all[0] / all[3], all[1] / all[3], all[2] / all[3]] : [128, 128, 128];
      const twig = ctx.pack.meta && Array.isArray(ctx.pack.meta.twig_rgb) ? ctx.pack.meta.twig_rgb : mean;
      for (let i = 0; i < ctx.pack.chains.length; i++) {
        const n = sums[i * 4 + 3], thin = ctx.trunkFlag[i] === 8;
        for (let j = 0; j < 3; j++) cc[i * 4 + j] = Math.round(thin ? twig[j] : n ? sums[i * 4 + j] / n : mean[j]);
        cc[i * 4 + 3] = ctx.trunkFlag[i];
      }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, slot.chain); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, 1, gl.RGBA, gl.UNSIGNED_BYTE, cc);
      slot.state = 'ready'; slot.ms = performance.now() - t0; R.stats.loadMs = Math.round(slot.ms);
      R.stats.texBytes = R.slots.reduce((s, q) => s + (q.state === 'ready' ? q.bytes : 0), 0);
    }
    // Bytes a ring takes at a tier (photographs with mips, plus the depth maps).
    const ringBytes = (ctx, look, tier) => { const c = tierOf(ctx, tier).cell, d = c >= 1000 ? 1024 : 512, n = look.views.length; return Math.round(c * c * 4 * n * 4 / 3) + d * d * 4 * n + 4096; };
    R.ringBytes = (id, tier, ctx) => { ctx = ctx || R.cur; return ringBytes(ctx, lookOf(ctx, id), tier || R.tier); };
    R.residentBytes = () => R.slots.reduce((a, q) => a + (q.state === 'empty' ? 0 : (q.bytes || 0)), 0);
    // Make sure look `id` of tree `ctx` (default: the one on show) is resident at `tier` (default: the page's). `keep` lists looks of that
    // tree that must stay. Rings that do not fit R.budget are made room for by freeing rings not in `keep` (rings of another tree always
    // count as free), oldest use first; if none can go the call does nothing.
    R.ensure = (id, keep, tier, ctx) => {
      tier = tier || R.tier; ctx = ctx || R.cur;
      let s = R.slots.find(q => q.look === id && q.pack === ctx.pack);
      if (s) return s.promise;
      const need = ringBytes(ctx, lookOf(ctx, id), tier);
      const gone = new Set();
      for (;;) {
        const used = R.slots.reduce((a, q) => a + (gone.has(q) ? 0 : (q.bytes || 0)), 0);
        if (used + need <= R.budget) break;
        const free = R.slots.filter(q => !gone.has(q) && !(q.pack === ctx.pack && (keep || []).includes(q.look)) && q.state !== 'loading' && q.state !== 'empty').sort((a, b) => (a.used || 0) - (b.used || 0));
        if (!free.length) return Promise.resolve(null);
        gone.add(free[0]);
      }
      gone.forEach(q => { [q.photo, q.depth, q.chain].forEach(t => t && gl.deleteTexture(t)); R.slots.splice(R.slots.indexOf(q), 1); });
      s = { look: null, state: 'empty', bytes: need, pack: ctx.pack };
      R.slots.push(s);
      s.promise = loadSlot(s, id, tier, ctx).then(() => s, e => { s.state = 'error'; s.error = String(e && e.message || e); R.error = s.error; return null; });
      return s.promise;
    };
    R.slotFor = id => { const q = R.slots.find(q2 => q2.look === id && q2.pack === R.pack && q2.state === 'ready'); if (q) q.used = performance.now(); return q || null; };
    R.anySlot = () => R.slots.find(q => q.pack === R.pack && q.state === 'ready') || null;
    R.setTier = t => { R.tier = t; };
    const freeSlot = q => { [q.photo, q.depth, q.chain].forEach(t => t && gl.deleteTexture(t)); q.photo = q.depth = q.chain = null; };
    // frees every ring (a load still running notices the new epoch and stops)
    R.dispose = () => {
      R.epoch++;
      R.slots.forEach(freeSlot);
      R.slots.length = 0; R.error = null; R.stats.texBytes = 0;
    };
    // frees every ready ring of the tree on show that is not in `keep` (an export that goes through the film once frees a look when its last frame has passed)
    R.release = keep => {
      const gone = R.slots.filter(q => (q.state === 'ready' || q.state === 'error') && !(q.pack === R.pack && keep.includes(q.look)));
      gone.forEach(q => { freeSlot(q); R.slots.splice(R.slots.indexOf(q), 1); });
      R.stats.texBytes = R.slots.reduce((s, q) => s + (q.state === 'ready' ? q.bytes : 0), 0);
      return gone.length;
    };
    // frees the rings of one tree, finished or still loading
    R.disposePack = pack => {
      R.meshFree(pack);
      for (let i = R.slots.length - 1; i >= 0; i--) {
        const q = R.slots[i];
        if (q.pack !== pack) continue;
        q.look = null; freeSlot(q); R.slots.splice(i, 1);
      }
      R.stats.texBytes = R.slots.reduce((s2, q2) => s2 + (q2.state === 'ready' ? q2.bytes : 0), 0);
    };
    // frees one resident ring of the tree on show (when another tree's bark set replaces it)
    R.drop = id => {
      const i = R.slots.findIndex(q => q.look === id && q.pack === R.pack && q.state !== 'loading');
      if (i < 0) return false;
      const q = R.slots[i]; freeSlot(q); R.slots.splice(i, 1);
      R.stats.texBytes = R.slots.reduce((s2, q2) => s2 + (q2.state === 'ready' ? q2.bytes : 0), 0);
      return true;
    };

    /* ───────────────────────── the light wood mesh ───────────────────────── */
    // One mesh per tree: the thick chains as one surface, drawn by progMesh. Its per-vertex chain and arc, and a table
    // of what the shader needs of each chain (parent tail direction, parent radius, first point, length), give the colours the ribbons give.
    const meshes = new Map();
    R.meshFree = pack => {
      const m = meshes.get(pack);
      if (!m) return;
      m.bufs.forEach(b => gl.deleteBuffer(b)); gl.deleteVertexArray(m.vao); gl.deleteTexture(m.tab); meshes.delete(pack);
    };
    R.meshLoad = (pack, ctx, json, buf) => {
      R.meshFree(pack);
      const lay = {}; json.layout.forEach(l => { lay[l.name] = l; });
      const m = { json, n: json.triangles * 3, surf: new Uint8Array(pack.chains.length), bytes: 0, bufs: [] };
      json.surface_chains.forEach(ci => { m.surf[ci] = 1; });
      m.vao = gl.createVertexArray(); gl.bindVertexArray(m.vao);
      const mk = (target, name) => {
        const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, new Uint8Array(buf, lay[name].offset, lay[name].bytes), gl.STATIC_DRAW);
        m.bufs.push(b); m.bytes += lay[name].bytes; return b;
      };
      for (const [nm, name, sz, type] of [['aPos', 'positions', 3, gl.FLOAT], ['aNrm', 'normals', 3, gl.FLOAT], ['aChain', 'chain', 1, gl.UNSIGNED_SHORT], ['aArc', 'arc', 1, gl.FLOAT]]) {
        mk(gl.ARRAY_BUFFER, name);
        const loc = gl.getAttribLocation(progMesh, nm);
        gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, sz, type, false, 0, 0);
      }
      mk(gl.ELEMENT_ARRAY_BUFFER, 'indices');
      gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
      const nC = pack.chains.length, tab = new Float32Array(nC * 8);
      for (let ci = 0; ci < nC; ci++) {
        const par = ctx.parentTail[ci], d = ctx.dense[ci];
        let pR = 0, tx = 0, ty = 1, tz = 0;
        if (par) {
          pR = ctx.side[ci] ? 0 : ctx.parentR[ci];
          const x = par[1][0] - par[0][0], y = par[1][1] - par[0][1], z = par[1][2] - par[0][2], l = Math.hypot(x, y, z) || 1;
          tx = x / l; ty = y / l; tz = z / l;
        }
        tab.set([tx, ty, tz, pR], ci * 4); tab.set([d.p[0][0], d.p[0][1], d.p[0][2], d.total], nC * 4 + ci * 4);
      }
      m.tab = gl.createTexture(); gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, m.tab); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, nC, 2);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, nC, 2, gl.RGBA, gl.FLOAT, tab);
      m.bytes += tab.byteLength;
      meshes.set(pack, m);
      return m;
    };
    R.meshOf = pack => meshes.get(pack) || null;
    R.meshBytes = () => { let b = 0; meshes.forEach(m => { b += m.bytes; }); return b; };
    function drawMesh(o, P) {
      gl.useProgram(progMesh); bindFor(o.slot, o.slotB);
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, o.mesh.tab);
      setUniforms(progMesh, Object.assign({}, o, { mode: MODES[o.mode] || 1, box: [P.x, P.y, P.side], size: P.side, pass: P.z ? 2 : 0 }));
      gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
      gl.bindVertexArray(o.mesh.vao); gl.drawElements(gl.TRIANGLES, o.mesh.n, gl.UNSIGNED_INT, 0);
      gl.disable(gl.CULL_FACE);
      R.stats.meshTris = o.mesh.n / 3;
    }

    /* ───────────────────────── sprites ───────────────────────── */
    // Uploads one atlas image (6 x 6 cells) into resident slot k, a few cells per animation frame so no frame stalls.
    // fix: alpha below a floor is cut and the rest rescaled (the generated cells carry a pale fringe on partly transparent pixels).
    R.floraLoad = async (k, img, opts) => {
      const S = (opts && opts.size) || SPRITE_CELL, f = FL[k], token = (f.token = (f.token || 0) + 1);
      f.ready = false;
      if (f.tex) { gl.deleteTexture(f.tex); f.tex = null; }
      gl.activeTexture(gl.TEXTURE3);
      const tex = newTex(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(S)) + 1, gl.RGBA8, S, S, 36, gl.LINEAR_MIPMAP_LINEAR);
      f.tex = tex;
      const c = document.createElement('canvas'); c.width = c.height = S;
      const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
      const out = new Uint8Array(S * S * 4), cw = img.width / 6, ch = img.height / 6, lo = (opts && opts.floor) || 0.18;
      const per = (opts && opts.perFrame) || 4;
      for (let n = 0; n < 36; n++) {
        if (f.token !== token) return false;                 // superseded by a newer load into this slot
        const r = Math.floor(n / 6), q = n % 6;
        x.clearRect(0, 0, S, S); x.drawImage(img, q * cw, r * ch, cw, ch, 0, 0, S, S);
        const d = x.getImageData(0, 0, S, S).data;
        for (let i = 0; i < d.length; i += 4) {
          let a = d[i + 3] / 255; a = a <= lo ? 0 : Math.min(1, (a - lo) / (1 - lo) * 1.04);
          out[i] = Math.round(d[i] * a); out[i + 1] = Math.round(d[i + 1] * a); out[i + 2] = Math.round(d[i + 2] * a); out[i + 3] = Math.round(a * 255);
        }
        gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, n, S, S, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
        if (n % per === per - 1 && n < 35) await nextFrame();
      }
      if (f.token !== token) return false;
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      f.bytes = Math.round(S * S * 4 * 36 * 4 / 3); f.ready = true; f.cell = S;
      return true;
    };
    R.floraFree = k => { const f = FL[k]; f.token = (f.token || 0) + 1; f.ready = false; f.bytes = 0; if (f.tex) { gl.deleteTexture(f.tex); f.tex = null; } };
    R.floraReady = k => FL[k].ready;
    R.floraSlotBytes = k => FL[k].bytes;
    R.floraBytes = () => FL.reduce((a, f) => a + (f.ready ? f.bytes : 0), 0);

    /* ───────────────────────── frame ───────────────────────── */
    // o: {size, win, yaw, pitch, mode, slot, geo, sun, alpha, handover, sprites: {data, n}, box, bg}
    // box: [x, y, side] in canvas pixels (y from the bottom): the frame is drawn into that square only (size is then its side, bg its
    // opaque clear colour) and the rest of the canvas is kept; it is how the film draws a narrowed view of the same scene sharply.
    // The picture is drawn into a 4-sample framebuffer of our own and resolved into the canvas (a context made with antialias: true holds
    // memory of its own for every pass it draws, and the page's footprint then grows by a few MB with each frame drawn)
    const MS = { fbo: gl.createFramebuffer(), color: gl.createRenderbuffer(), depth: gl.createRenderbuffer(), w: 0, h: 0, n: 4, have: -1 };
    // samples of the framebuffer our own pass draws into: 4 for the page, 0 (one sample, no resolve cost) for a large export
    R.setSamples = n => { MS.n = n === 0 ? 0 : Math.max(1, Math.min(8, n | 0)); };
    R.samples = () => MS.n;
    const msFor = (w, h) => {
      if (MS.w === w && MS.h === h && MS.have === MS.n) return;
      gl.bindRenderbuffer(gl.RENDERBUFFER, MS.color); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, MS.n, gl.RGBA8, w, h);
      gl.bindRenderbuffer(gl.RENDERBUFFER, MS.depth); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, MS.n, gl.DEPTH_COMPONENT24, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, MS.fbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, MS.color);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, MS.depth);
      MS.w = w; MS.h = h; MS.have = MS.n;
    };
    // the loupe's depth of field (o.dof, see Birds3D.lens): the inset is drawn as three layers into textures of its own size: the scene without the
    // bird in focus (colour), that bird alone (colour with alpha), and the depth of every surface of the scene without it (packed into RGBA8).
    // A gather pass then blurs the scene by each surface's own distance from the focal plane, with a disc kernel, and lays the bird over the
    // blurred picture, so the bird's outline carries nothing of the background and the background never creeps over the bird.
    const POST_VS = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
    const POST_FS = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uA; uniform sampler2D uB; uniform sampler2D uZ;
uniform vec2 uOrg; uniform float uSide; uniform float uZf; uniform float uK; uniform float uS; uniform float uMU; uniform float uCap; uniform float uZP; uniform float uHR;
out vec4 o;
float zAt(ivec2 q) { vec3 b = floor(texelFetch(uZ, q, 0).rgb * 255.0 + 0.5); return (0.5 - (b.r * 65536.0 + b.g * 256.0 + b.b) / 16777215.0) * uZP; }
// the radius, in inset pixels, of the blur disc of a point at depth z: c = f/N * f/(s-f) * |d-s|/d of the lens, put into pixels (uK holds the constants)
float radOf(float z) { float dz = (z - uZf) * uMU;
#ifdef MAIN
  float d = max(uS - dz, 0.05);   // the main view: the true distance from the lens (pieces pass close to it)
#else
  float d = max(uS - dz, 0.5 * uS);
#endif
  float r = 0.5 * min(uK * abs(dz) / d, uCap);
#ifdef MAIN
  return r < 0.5 ? 0.0 : r;   // the main view: a blur circle under one pixel across is a sharp point
#else
  return r;
#endif
}
void main() {
  ivec2 ip = ivec2(floor(gl_FragCoord.xy - uOrg));
  ivec2 hi = ivec2(int(uSide) - 1);
  float zc = zAt(ip), rc = radOf(zc);
  ivec2 off = ivec2(uOrg);
  vec4 a0 = texelFetch(uA, ip + off, 0);
  float Rg = min(uCap * 0.5, rc * 1.25 + 1.5);
  float w0 = 1.0 / (3.14159265 * max(rc, 0.5) * max(rc, 0.5));
  vec4 acc = a0 * w0; float ws = w0;
  float ph = fract(52.9829189 * fract(dot(vec2(ip), vec2(0.06711056, 0.00583715)))) * 6.2831853;
#ifdef MAIN
  const int N = 80;
#else
  const int N = 56;
#endif
  for (int i = 0; i < N; i++) {
    float rr = Rg * sqrt((float(i) + 0.5) / float(N)), th = float(i) * 2.39996323 + ph;
    ivec2 q = clamp(ip + ivec2(floor(vec2(cos(th), sin(th)) * rr + 0.5)), ivec2(0), hi);
    float zi = zAt(q), ri = radOf(zi);
    float cov = clamp(ri - rr + 0.5, 0.0, 1.0);
    if (zi < zc - 0.002) cov *= smoothstep(0.5, 3.0, rc);   // a point behind a sharp one is hidden by it
    if (cov <= 0.0) continue;
    vec4 c = texelFetch(uA, q + off, 0);
    float lum = dot(c.rgb, vec3(0.299, 0.587, 0.114));
    float w = cov / (3.14159265 * max(ri, 0.5) * max(ri, 0.5)) * (1.0 + 2.0 * smoothstep(0.65, 1.0, lum));
    acc += c * w; ws += w;
  }
#ifdef MAIN
  // the main view: the scene without the hero leaf, blurred above; the hero leaf (layer uB, premultiplied) blurred by its own circle (radius uHR of the side, none: -1) and laid over it
  vec4 hb = vec4(0.0);
  if (uHR >= 0.0) {
    float RH = uHR * uSide;
    if (RH < 0.5) hb = texelFetch(uB, ip + off, 0);
    else {
      const int NH = 120;
      for (int i = 0; i < NH; i++) {
        float rr = RH * sqrt((float(i) + 0.5) / float(NH)), th = float(i) * 2.39996323 + ph;
        hb += texelFetch(uB, clamp(ip + ivec2(floor(vec2(cos(th), sin(th)) * rr + 0.5)), ivec2(0), hi) + off, 0);
      }
      hb /= float(NH);
    }
  }
  o = hb + (1.0 - hb.a) * (acc / ws);
#else
  vec4 b = texelFetch(uB, ip + off, 0);
  o = vec4(b.rgb + (1.0 - b.a) * (acc.rgb / ws), 1.0);
#endif
}`;
    const progPost = compile(POST_VS, POST_FS), progPostMain = compile(POST_VS, POST_FS.replace('#version 300 es', '#version 300 es\n#define MAIN 1'));
    const DF = { S: 0, cw: 0, ch: 0, ta: null, tb: null, tz: null, fa: gl.createFramebuffer(), fb: gl.createFramebuffer(), fz: gl.createFramebuffer(), zd: gl.createRenderbuffer(), vao: gl.createVertexArray() };
    // ta and tb are the size of the canvas: a multisampled framebuffer can only be resolved with the same rectangle on both sides, so the inset's layers
    // are resolved where they were drawn; tz (the depth layer, drawn with no samples) is the size of the inset
    const dofTargets = side => {
      const mk = (w, h) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); return t; };
      if (DF.cw !== canvas.width || DF.ch !== canvas.height) {
        for (const k of ['ta', 'tb']) if (DF[k]) gl.deleteTexture(DF[k]);
        DF.ta = mk(canvas.width, canvas.height); DF.tb = mk(canvas.width, canvas.height); DF.cw = canvas.width; DF.ch = canvas.height;
        gl.bindFramebuffer(gl.FRAMEBUFFER, DF.fa); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, DF.ta, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, DF.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, DF.tb, 0);
      }
      if (DF.S < side) {
        const S = Math.ceil(side / 32) * 32;
        if (DF.tz) gl.deleteTexture(DF.tz);
        DF.tz = mk(S, S); DF.S = S;
        gl.bindRenderbuffer(gl.RENDERBUFFER, DF.zd); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, S, S);
        gl.bindFramebuffer(gl.FRAMEBUFFER, DF.fz); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, DF.tz, 0);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, DF.zd);
      }
    };
    // one pass of the scene into a square at (x, y) of the bound framebuffer: P {x, y, side, clear: [r, g, b, a], wood, spr, only (0 all, 1 all but the bird, 2 the bird alone), z (depth pass)}
    const scenePass = (o, P, bi) => {
      gl.viewport(P.x, P.y, P.side, P.side); gl.enable(gl.SCISSOR_TEST); gl.scissor(P.x, P.y, P.side, P.side);
      gl.depthMask(true); gl.clearColor(P.clear[0], P.clear[1], P.clear[2], P.clear[3]);
      gl.clearDepth(1); gl.enable(gl.DEPTH_TEST); gl.depthFunc(P.lequal ? gl.LEQUAL : gl.LESS); gl.disable(gl.BLEND);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (P.wood && o.mode !== 'skeleton' && o.mesh) drawMesh(o, P);
      if (P.wood && o.mode !== 'skeleton' && o.geo && o.geo.n) {
        gl.useProgram(progMain); bindFor(o.slot, o.slotB);
        setUniforms(progMain, Object.assign({}, o, { mode: MODES[o.mode] || 1, box: [P.x, P.y, P.side], size: P.side, pass: P.z ? 2 : 0 }));
        drawInst(o.geo);
        R.stats.quads = o.geo.n;
      }
      if (P.spr && o.sprites && o.sprites.n) {
        gl.useProgram(progSprite); gl.bindVertexArray(svao);
        for (let k = 0; k < 10; k++) { gl.activeTexture(gl.TEXTURE3 + k); gl.bindTexture(gl.TEXTURE_2D_ARRAY, FL[k].ready ? FL[k].tex : dummyArr); gl.uniform1i(progSprite.u('uA' + k), 3 + k); }
        gl.uniform4f(progSprite.u('uWin'), o.win[0], o.win[1], o.win[2], o.win[3]);
        gl.uniform1f(progSprite.u('uZP'), o.zp || ZR); gl.uniform1f(progSprite.u('uBird'), bi); gl.uniform1f(progSprite.u('uOnly'), P.only || 0); gl.uniform1f(progSprite.u('uZOut'), P.z ? 1 : 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, sprBuf);
        if (!P.keep) upload(sprUp, o.sprites.data.subarray(0, o.sprites.n * 19));
        if (P.z) gl.depthMask(true); else { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, o.sprites.n);
        gl.depthMask(true); gl.disable(gl.BLEND);
        R.stats.sprites = o.sprites.n;
      }
    };
    // the index, in the sorted sprite list, of the piece the cut is about: o.focus when the caller names it (the reveal loupe's leaf or flower), else the
    // bird's sprite (atlas slot FLORA_SLOTS and up) at the cut's depth less its margin
    const birdIndex = o => {
      if (o.focus >= 0) return o.focus;
      const D = o.sprites.data; let best = 1e-5, bi = -1;
      for (let i = 0; i < o.sprites.n; i++) { const e = Math.abs(D[i * 19 + 2] - (o.cut - 2e-4)); if (e < best && D[i * 19 + 11] >= FLORA_SLOTS * 36) { best = e; bi = i; } }
      return bi;
    };
    // the gather pass of the depth of field into the canvas: layers ta (colour), tb (the bird's, loupe only), tz (depth, packed over zp stage units); d: {k, s, mPerU, cap}, zf the depth in focus
    const gather = (prog, X, Y, SD, d, zf, zp, hr) => {
      gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(X, Y, SD, SD); gl.enable(gl.SCISSOR_TEST); gl.scissor(X, Y, SD, SD);
      gl.useProgram(prog); gl.bindVertexArray(DF.vao);
      [DF.ta, DF.tb, DF.tz].forEach((t, k) => { gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, t); });
      const U = n => prog.u(n);
      gl.uniform1i(U('uA'), 0); gl.uniform1i(U('uB'), 1); gl.uniform1i(U('uZ'), 2);
      gl.uniform2f(U('uOrg'), X, Y); gl.uniform1f(U('uSide'), SD); gl.uniform1f(U('uZf'), zf); gl.uniform1f(U('uZP'), zp); gl.uniform1f(U('uHR'), hr);
      gl.uniform1f(U('uK'), d.k * SD); gl.uniform1f(U('uS'), d.s); gl.uniform1f(U('uMU'), d.mPerU); gl.uniform1f(U('uCap'), d.cap * SD);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.SCISSOR_TEST); gl.enable(gl.DEPTH_TEST);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindVertexArray(svao);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    };
    // the main view's depth of field (o.dofMain: {k, s, mPerU, cap, zf}, see Gust3D.makeCamera): the whole picture is drawn once into a layer and its depth
    // (packed over DOF_ZP stage units, wide enough for pieces at the lens) into another, and the same gather blurs every surface by its own circle of confusion
    // from the focus (zf: the stage depth in focus). Everything is in stage fractions (k * side, cap * side), so any canvas size gives the same picture.
    const DOF_ZP = 3.0;
    const drawDofMain = (o, t0) => {
      const SD = o.size, hi = o.sprites && o.sprites.hero >= 0 ? o.sprites.hero : -1;   // hi: the hero leaf's place in the sorted sprite list, drawn as a layer of its own
      dofTargets(SD);
      gl.disable(gl.SCISSOR_TEST); gl.bindFramebuffer(gl.FRAMEBUFFER, MS.fbo);
      scenePass(o, { x: 0, y: 0, side: SD, clear: [0, 0, 0, 0], wood: true, spr: true, only: hi >= 0 ? 3 : 0 }, hi);
      gl.disable(gl.SCISSOR_TEST); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, MS.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, DF.fa);
      gl.blitFramebuffer(0, 0, SD, SD, 0, 0, SD, SD, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      if (hi >= 0) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, MS.fbo);
        scenePass(o, { x: 0, y: 0, side: SD, clear: [0, 0, 0, 0], wood: false, spr: true, only: 4, keep: true }, hi);
        gl.disable(gl.SCISSOR_TEST); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, MS.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, DF.fb);
        gl.blitFramebuffer(0, 0, SD, SD, 0, 0, SD, SD, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, DF.fz);
      const mid = Math.floor(0.5 * 16777215 + 0.5);                       // the depth of an empty pixel: the tree's plane (z = 0)
      scenePass(Object.assign({}, o, { zp: DOF_ZP, zLock: o.dofMain.lock ? o.dofMain.zf : undefined }), { x: 0, y: 0, side: SD, clear: [Math.floor(mid / 65536) / 255, Math.floor((mid % 65536) / 256) / 255, (mid % 256) / 255, 1], wood: true, spr: true, only: hi >= 0 ? 3 : 0, z: true, keep: true, lequal: true }, hi);
      gather(progPostMain, 0, 0, SD, o.dofMain, o.dofMain.zf, DOF_ZP, hi >= 0 ? o.dofMain.heroR : -1);
      gl.finish();
      R.stats.frameMs = +(performance.now() - t0).toFixed(2); R.stats.dofMs = R.stats.frameMs;
    };
    R.draw = o => {
      const t0 = performance.now(), bx = o.box;
      if (!bx && (canvas.width !== o.size || canvas.height !== o.size)) { canvas.width = canvas.height = o.size; }
      msFor(canvas.width, canvas.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, MS.fbo);
      const bg = bx && o.bg ? [o.bg[0], o.bg[1], o.bg[2], 1] : [0, 0, 0, 0];
      const X = bx ? bx[0] : 0, Y = bx ? bx[1] : 0, SD = bx ? bx[2] : o.size;
      if (o.dofMain && !bx) { drawDofMain(o, t0); return; }
      let bi = -1;
      if (o.cut !== undefined && o.sprites && o.sprites.n) bi = birdIndex(o);
      if (o.dof && bx && bi >= 0) {
        // the layers: scene without the bird, bird alone, depth of the scene
        dofTargets(SD);
        const blitTo = fbo => { gl.disable(gl.SCISSOR_TEST); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, MS.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbo); gl.blitFramebuffer(X, Y, X + SD, Y + SD, X, Y, X + SD, Y + SD, gl.COLOR_BUFFER_BIT, gl.NEAREST); };
        scenePass(o, { x: X, y: Y, side: SD, clear: bg, wood: true, spr: true, only: 1 }, bi);
        blitTo(DF.fa);
       
        gl.bindFramebuffer(gl.FRAMEBUFFER, MS.fbo);
        scenePass(o, { x: X, y: Y, side: SD, clear: [0, 0, 0, 0], wood: false, spr: true, only: 2, keep: true }, bi);
        blitTo(DF.fb);
       
        gl.bindFramebuffer(gl.FRAMEBUFFER, DF.fz);
        scenePass(o, { x: 0, y: 0, side: SD, clear: [1, 1, 1, 1], wood: true, spr: true, only: 1, z: true, keep: true }, bi);
       
        gather(progPost, X, Y, SD, o.dof, o.cut - 2e-4, ZR, -1);
       
        gl.finish();
        R.stats.frameMs = +(performance.now() - t0).toFixed(2); R.stats.dofMs = R.stats.frameMs;
        return;
      }
      scenePass(o, { x: X, y: Y, side: SD, clear: bg, wood: true, spr: true, only: 0 }, bi);
      if (!bx) gl.disable(gl.SCISSOR_TEST);
      // resolve into the canvas
      gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND); gl.depthMask(true);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, MS.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(X, Y, X + SD, Y + SD, X, Y, X + SD, Y + SD, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.finish();
      R.stats.frameMs = +(performance.now() - t0).toFixed(2);
    };
    // pixels of the current drawing buffer, top row first
    R.read = (size) => {
      const px = new Uint8Array(size * size * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px;
    };
    R.prepare = prepare; R.makeCtx = makeCtx; R.useCtx = useCtx; R.build = build; R.toCam = toCam;
    return R;
  }
  return { create, RAD, AX, GROUND_Y, ZR, MODES };
})();
