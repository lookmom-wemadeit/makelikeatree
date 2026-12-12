/* Step through the offered trees in playback order, without moving the playhead. */
(() => {
  'use strict';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const $ = id => document.getElementById(id);
  const busy = () => !!(window.__EXPORT3D && window.__EXPORT3D.busy);

  async function start() {
    for (let i = 0; i < 600; i++) {
      const H = window.__HDR;
      if (H && H.error) return;
      if (H && H.ready) break;
      await sleep(100);
    }
    const H = window.__HDR, prev = $('dmPrev'), next = $('dmNext');
    if (!H || !H.ready || H.trees().length < 2) return;

    const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let swapping = false, pending = 0;
    async function stepTree(delta) {
      if (busy()) return;
      pending += delta;
      if (swapping) return;
      swapping = true;
      try {
        // Combine taps received during a load, then count from the newly displayed tree.
        while (pending && !busy()) {
          const trees = H.trees(), id = H.getState().tree.id;
          const i = trees.findIndex(tree => tree.id === id);
          if (i < 0 || trees.length < 2) break;
          const target = (i + pending % trees.length + trees.length) % trees.length;
          pending = 0;
          if (target !== i && await H.setTree(trees[target].id, { now: true }) && !REDUCED && !busy()) H.play();
        }
      } finally {
        swapping = false;
        pending = 0;
      }
    }

    prev.hidden = next.hidden = false;
    prev.addEventListener('click', () => stepTree(-1));
    next.addEventListener('click', () => stepTree(1));
    addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
      switch (e.key) {
        case 'n': case 'N': stepTree(1); break;
        case 'p': case 'P': stepTree(-1); break;
      }
    });
  }
  start();
})();
