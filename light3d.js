'use strict';
/* A movable light for the film. It is off until it is switched on: by the visitor's control (controls3d.js, through window.Light3D) or, as a test, by ?light=1.
   Switched on by the control, the sun stays where it is placed by hand (Light3D.place(azimuth, elevation) or the pad beside the controls). Under ?light=1 the
   pointer over the picture also places the sun (across is its azimuth, up is its elevation) and, left alone, the sun follows its own path through the film, the
   same for a given frame, so a film made from the page shows it. At each lock of the soundtrack (the reveals at frames 160, 480, 800 and the loudest at 1120) the
   light opens to the film's own full light, whatever the sun or the pointer is doing (not for a sun placed by hand, which stays where it was put), and stays there
   longest on the fourth. The wood is lit continuously; leaves and flowers by their own facing and by the side of the crown they are on. Switched off, the film's
   own light is put back as it was. Uses Film3D.setSun only. */
(() => {
  const q = new URLSearchParams(location.search).get('light');
  const TEST = !!q && q !== '0';
  const STRENGTH = 0.95;                       // how far the light darkens what faces away from it (the film's own is 0.5)
  const PERIOD = 640;                          // frames for the sun to go across and back: 16 beats
  const FILM = [-35, 40, 0.5];                 // the film's own light: azimuth, elevation, strength
  const LOCKS = [[160, 40], [480, 40], [800, 40], [1120, 200]];   // [frame of the lock, frames the full light is held]
  const RISE = 24, FALL = 100, FRAMES = 2560;
  const AZ = 85, EL0 = 8, EL1 = 78;            // the reach of the hand: azimuth ± AZ degrees, elevation EL0 to EL1
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const sm = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  // the sun's own path: from side to side, in front and highest as the fourth lock arrives
  const path = f => { const u = 2 * Math.PI * (f - 1120) / PERIOD, c = Math.cos(u); return [78 * Math.sin(u), 20 + 40 * c * c]; };
  // how far the light is opened to the film's full light at frame f: 1 from a lock through its hold, rising before and falling after
  const open = f => {
    let w = 0;
    for (const [t, hold] of LOCKS) { const d = ((f - t) % FRAMES + FRAMES) % FRAMES, e = d > FRAMES / 2 ? d - FRAMES : d; w = Math.max(w, e < 0 ? sm(1 + e / RISE) : e <= hold ? 1 : sm(1 - (e - hold) / FALL)); }
    return w;
  };
  const filming = () => !!(window.__EXPORT3D && window.__EXPORT3D.busy);

  let active = TEST, hand = null, padHeld = false, cur = FILM.slice(0, 2), over = false, leftAt = -1e9, last = '', F = null, H = null;
  // the sun at (az, el) on frame f, opened to the film's light by open(f); a sun placed by hand is never opened
  const put = (az, el, f) => {
    cur = [az, el];
    const w = padHeld ? 0 : open(f), a = az + (FILM[0] - az) * w, e = el + (FILM[1] - el) * w, k = STRENGTH + (FILM[2] - STRENGTH) * w, key = [a.toFixed(2), e.toFixed(2), k.toFixed(3), w.toFixed(3)].join();
    if (key !== last) { last = key; F.setSun(a, e, k, 1 - w); }
  };
  const clampAz = v => Math.max(-AZ, Math.min(AZ, v)), clampEl = v => Math.max(EL0, Math.min(EL1, v));

  window.Light3D = {
    on: () => active,
    // where the hand's sun is (azimuth°, elevation°); the sun now shown (before it opens to the film's light) when none is placed
    pos: () => (hand || cur).slice(),
    range: { az: AZ, el0: EL0, el1: EL1 },
    film: FILM.slice(0, 2),
    setOn(on) {
      on = !!on;
      if (on === active) return active;
      active = on;
      if (!F) return active;
      if (on) { if (!hand) hand = FILM.slice(0, 2); padHeld = true; cur = hand.slice(); last = ''; put(hand[0], hand[1], H.getState().frame); }
      else { padHeld = false; last = ''; cur = FILM.slice(0, 2); F.setSun(FILM[0], FILM[1], FILM[2], 0); }
      return active;
    },
    // place the sun by hand: it stays there (switching the light on if it is off)
    place(az, el) {
      hand = [clampAz(+az), clampEl(+el)]; padHeld = true;
      if (!active) this.setOn(true);
      else if (F && !filming()) put(hand[0], hand[1], H.getState().frame);
      return hand.slice();
    },
  };

  async function start() {
    for (let i = 0; i < 600 && !(window.__HDR && window.__HDR.ready && window.Film3D); i++) await sleep(100);
    H = window.__HDR; F = window.Film3D;
    const cv = document.getElementById('cv');
    if (!H || !H.ready || !F || !cv) return;
    cur = path(H.getState().frame);
    cv.addEventListener('pointermove', e => {
      if (!TEST || e.pointerType === 'touch' || e.buttons) return;           // a finger or a held button turns the tree
      const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      hand = [(Math.max(0, Math.min(1, x)) - 0.5) * 170, 78 - 70 * Math.max(0, Math.min(1, y))]; over = true;
    });
    cv.addEventListener('pointerleave', () => { over = false; leftAt = performance.now(); });

    // a film is made frame by frame through setFrame: there the sun is where the hand put it, else exactly on its path
    const setFrame = H.setFrame.bind(H);
    H.setFrame = (f, wf) => { if (active && filming()) { const p = padHeld ? hand : path(f); put(p[0], p[1], f); } return setFrame(f, wf); };

    const loop = () => {
      requestAnimationFrame(loop);
      if (!active || filming()) return;
      const f = H.getState().frame, held = hand && (padHeld || over || performance.now() - leftAt < 1200);   // the hand's light stays a moment after the pointer leaves
      const want = held ? hand : path(f), k = held ? (padHeld ? 0.35 : 0.25) : 0.08;
      put(cur[0] + (want[0] - cur[0]) * k, cur[1] + (want[1] - cur[1]) * k, f);
    };
    loop();
  }
  start();
})();
