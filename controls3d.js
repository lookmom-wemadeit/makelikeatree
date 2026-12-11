/* controls3d.js: what a visitor can do with the 3D film beyond watching it: put the previous or next tree on show, place the sun by hand, take the picture
   through a lens (focus by pointing, an aperture), and switch the rules print on and off. Everything starts off: the film is as it was until a control is used.
   Needs window.__HDR, window.Film3D (the lens: lensSet, lensSetN, lensFocusAt, lensFocusFilm, lensState), window.Light3D (light3d.js) and, when it exists,
   window.Rules3D = { on(), setOn(bool) } (its control is hidden when it does not). The controls are the #demo block of the page; keys are named under it.
   While a film is being exported (window.__EXPORT3D.busy) they are held still, so a film shows one state from its first frame to its last. */
(() => {
  'use strict';
  const APS = [1.4, 2, 2.8, 4, 5.6, 8];                 // the f-numbers the aperture control steps through
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const $ = id => document.getElementById(id);
  const busy = () => !!(window.__EXPORT3D && window.__EXPORT3D.busy);
  const fmtN = n => 'F/' + (Math.abs(n - Math.round(n)) < 1e-6 ? String(Math.round(n)) : n.toFixed(1));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  async function start() {
    for (let i = 0; i < 600; i++) {
      const H = window.__HDR;
      if (H && H.error) return;
      if (H && H.ready && window.Film3D && typeof H.trees === 'function' && H.getState().tree && $('demo')) break;
      await sleep(100);
    }
    const H = window.__HDR, F = window.Film3D, box = $('demo'), cv = $('cv'), stage = $('stage');
    if (!H || !H.ready || !F || !F.lensState || !box || !cv) return;
    const el = { prev: $('dmPrev'), next: $('dmNext'), light: $('dmLight'), pad: $('dmPad'), padDot: $('dmPadDot'), padFilm: $('dmPadFilm'), padOut: $('dmPadOut'), lens: $('dmLens'), focus: $('dmFocus'),
      apMinus: $('dmApMinus'), apPlus: $('dmApPlus'), apVal: $('dmApVal'), rules: $('dmRules'), rulesCell: $('dmRulesCell'), hint: $('dmHint') };
    const Lt = () => window.Light3D, Ru = () => window.Rules3D;

    /* ── the tree on show: the offered trees in the picker's order, wrapping round; the film runs once the tree is there (not for a person who
       asks for reduced motion) ── */
    const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let swapping = false, pend = 0;
    async function stepTree(d) {
      if (busy()) return;
      if (swapping) { pend += d; return; }
      const L = H.trees() || [];
      if (L.length < 2) return;
      const cur = H.getState().tree.id, i = Math.max(0, L.findIndex(t => t.id === cur));
      swapping = true;
      try { if (await H.setTree(L[((i + d) % L.length + L.length) % L.length].id, { now: true }) && !REDUCED && !busy()) H.play(); }
      finally { swapping = false; }
      if (pend) { const p = pend; pend = 0; stepTree(Math.sign(p)); }
    }

    /* ── the light ── */
    const toggleLight = () => { if (!busy() && Lt()) Lt().setOn(!Lt().on()); };
    const padPlace = e => {
      const r = el.pad.getBoundingClientRect(), x = clamp((e.clientX - r.left) / r.width, 0, 1), y = clamp((e.clientY - r.top) / r.height, 0, 1), g = Lt().range;
      Lt().place((x - 0.5) * 2 * g.az, g.el1 - (g.el1 - g.el0) * y);
      sync();
    };
    el.pad.addEventListener('pointerdown', e => { if (busy() || !Lt()) return; e.preventDefault(); padPlace(e); el.pad.setPointerCapture(e.pointerId); });
    el.pad.addEventListener('pointermove', e => { if (el.pad.hasPointerCapture(e.pointerId) && !busy()) padPlace(e); });
    el.pad.addEventListener('keydown', e => {
      const k = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key];
      if (!k || busy() || !Lt()) return;
      e.preventDefault(); e.stopPropagation();
      const p = Lt().pos(); Lt().place(p[0] + k[0], p[1] + k[1]);
    });

    /* ── the lens ── */
    const lensOn = () => F.lensState().on;
    const toggleLens = () => { if (!busy()) F.lensSet(!lensOn()); };
    const filmFocus = () => { if (!busy() && lensOn()) F.lensFocusFilm(); };
    const stepAperture = d => {
      if (busy() || !lensOn()) return;
      const n = F.lensState().N, i = APS.reduce((b, v, j) => (Math.abs(v - n) < Math.abs(APS[b] - n) ? j : b), 0);
      F.lensSetN(APS[clamp(i + d, 0, APS.length - 1)]);
    };
    // pointing at the tree (a click or a tap that is not a drag) puts the focus there; a mark shows where for a moment
    const fx = document.createElement('span');
    fx.className = 'dm-fx'; fx.setAttribute('aria-hidden', 'true'); fx.hidden = true; stage.appendChild(fx);
    let fxTimer = 0, down = null;
    cv.addEventListener('pointerdown', e => { down = e.isPrimary && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() } : null; });
    cv.addEventListener('pointercancel', () => { down = null; });
    cv.addEventListener('pointerup', e => {
      const d = down; down = null;
      if (!d || d.id !== e.pointerId || busy() || !lensOn()) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 500) return;
      const r = cv.getBoundingClientRect(), got = F.lensFocusAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
      if (!got) return;
      fx.style.left = (e.clientX - r.left) + 'px'; fx.style.top = (e.clientY - r.top) + 'px'; fx.hidden = false;
      clearTimeout(fxTimer); fxTimer = setTimeout(() => { fx.hidden = true; }, 1100);
    });

    /* ── the rules print ── */
    const toggleRules = () => { if (!busy() && Ru()) Ru().setOn(!Ru().on()); };

    /* ── buttons and keys ── */
    el.prev.addEventListener('click', () => stepTree(-1));
    el.next.addEventListener('click', () => stepTree(1));
    el.light.addEventListener('click', toggleLight);
    el.lens.addEventListener('click', toggleLens);
    el.focus.addEventListener('click', filmFocus);
    el.apMinus.addEventListener('click', () => stepAperture(-1));
    el.apPlus.addEventListener('click', () => stepAperture(1));
    el.rules.addEventListener('click', toggleRules);
    addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
      switch (e.key) {
        case 'n': case 'N': stepTree(1); break;
        case 'p': case 'P': stepTree(-1); break;
        case 's': case 'S': toggleLight(); break;
        case 'l': case 'L': toggleLens(); break;
        case 'f': case 'F': filmFocus(); break;
        case '[': stepAperture(-1); break;
        case ']': stepAperture(1); break;
        case 'g': case 'G': toggleRules(); break;
        default: return;
      }
      sync();
    });

    /* ── what the controls show ── */
    const cache = new Map();
    const put = (node, key, val, fn) => { if (cache.get(key) !== val) { cache.set(key, val); fn(node, val); } };
    const txt = (n, v) => { n.textContent = v; };
    const press = (n, v) => { n.setAttribute('aria-pressed', String(v)); };
    const dis = (n, v) => { if (v) n.setAttribute('aria-disabled', 'true'); else n.removeAttribute('aria-disabled'); };
    const AZ = () => Lt().range;
    // refreshed at once after every use of a control or a key, and a few times a second for what changes by itself (an export starting, the focus arriving, a tree swap)
    function sync() {
      const b = busy(), trees = (H.trees() || []).length > 1, lt = Lt(), ls = F.lensState(), ru = Ru();
      const lOn = !!(lt && lt.on());
      put(el.prev, 'pd', b || !trees, dis); put(el.next, 'nd', b || !trees, dis);
      put(el.light, 'lt', 'LIGHT ' + (lOn ? 'ON' : 'OFF'), txt); put(el.light, 'lp', lOn, press); put(el.light, 'ld', b || !lt, dis);
      put(el.pad, 'pdis', b || !lt, dis);
      put(el.padDot, 'pdot', lOn, (n, v) => { n.hidden = !v; });
      if (lt) {
        const g = AZ(), pos = lt.pos(), f = lt.film;
        const x = (pos[0] / (2 * g.az) + 0.5) * 100, y = (g.el1 - pos[1]) / (g.el1 - g.el0) * 100;
        if (lOn) { put(el.padDot, 'px', x.toFixed(1) + ',' + y.toFixed(1), (n, v) => { const p = v.split(','); n.style.left = p[0] + '%'; n.style.top = p[1] + '%'; }); }
        put(el.padFilm, 'pf', f.join(), () => { el.padFilm.style.left = (f[0] / (2 * g.az) + 0.5) * 100 + '%'; el.padFilm.style.top = (g.el1 - f[1]) / (g.el1 - g.el0) * 100 + '%'; });
        put(el.padOut, 'po', lOn ? `AZ ${Math.round(pos[0])} · EL ${Math.round(pos[1])}` : 'FILM LIGHT', txt);
      }
      put(el.lens, 'ls', 'LENS ' + (ls.on ? 'ON' : 'OFF'), txt); put(el.lens, 'lsp', ls.on, press); put(el.lens, 'lsd', b, dis);
      put(el.focus, 'fs', ls.on && ls.hand ? 'FOCUS: HAND' : 'FOCUS: FILM', txt); put(el.focus, 'fsd', b || !ls.on || !ls.hand, dis);
      put(el.apVal, 'av', fmtN(ls.N), txt); put(el.apMinus, 'am', b || !ls.on || ls.N <= APS[0], dis); put(el.apPlus, 'ap', b || !ls.on || ls.N >= APS[APS.length - 1], dis);
      put(el.apVal, 'avd', !ls.on, (n, v) => n.classList.toggle('off', v));
      put(el.rulesCell, 'rc', !ru, (n, v) => { n.hidden = v; box.classList.toggle('norules', v); });
      if (ru) { const on = !!ru.on(); put(el.rules, 'rt', 'RULES ' + (on ? 'ON' : 'OFF'), txt); put(el.rules, 'rp', on, press); put(el.rules, 'rd', b, dis); }
      put(el.hint, 'h', (trees ? 'N NEXT TREE, P PREVIOUS · ' : '') + (lt ? 'S SUN, DRAG ITS PAD · ' : '') + 'L LENS, CLICK THE TREE TO FOCUS, F FILM’S FOCUS, [\u00a0]\u00a0APERTURE' + (ru ? ' · G RULES' : ''), txt);
    }
    box.hidden = false; el.hint.hidden = false;
    box.addEventListener('click', sync);
    sync(); setInterval(sync, 125);
  }
  start();
})();
