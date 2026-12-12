/* picker3d.js: the current tree's name below the timeline and in the tab, and its folded rules in #treeRules.
   Needs window.__HDR (trees(), getState().tree, the 'hdr:tree' event).
   Reads, per pack, packs/<id>/tree_data.json: meta.lsystem (else the top-level lsystem) = {preset, seed, generations, axiom, productions[], params{}, counts{segments, tips}}. */
(() => {
  'use strict';
  const CUT = 120;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const H = () => window.__HDR;
  const fmtInt = n => (typeof n === 'number' ? n.toLocaleString('en-US') : String(n));
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v === false || v === null || v === undefined) continue;
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v === true ? '' : v);
    }
    kids.forEach(c => { if (c !== null && c !== undefined && c !== false) e.append(c); });
    return e;
  }

  const S = { el: null, data: new Map(), tok: 0, open: false };   // open: the rules are unfolded (they start folded; the choice holds from tree to tree)

  /* ── the rules of one pack ── */
  function loadPack(id) {
    if (S.data.has(id)) return S.data.get(id);
    const p = (async () => {
      try {
        const r = await fetch(`packs/${id}/tree_data.json`);
        if (!r.ok) return null;
        const t = await r.json();
        return (t.meta && t.meta.lsystem) || t.lsystem || null;
      } catch (e) { return null; }
    })();
    S.data.set(id, p);
    return p;
  }

  function ruleRow(i, text) {
    const code = h('code', { class: 'tg-code' });
    const row = h('div', { class: 'tg-rule' }, h('span', { class: 'tg-i mono', text: String(i + 1) }), code);
    if (text.length <= CUT) { code.textContent = text; return row; }
    let full = false;
    const more = h('button', { type: 'button', class: 'tg-more', 'aria-expanded': 'false' });
    const paint = () => { code.textContent = full ? text : text.slice(0, CUT).trimEnd() + '…'; more.setAttribute('aria-expanded', String(full)); more.textContent = full ? 'CUT SHORT' : `ALL ${fmtInt(text.length)} CHARACTERS`; code.classList.toggle('full', full); };
    more.addEventListener('click', () => { full = !full; paint(); });
    paint();
    row.append(more);
    return row;
  }
  const pv = v => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));

  function renderRules(host, title, ls, seedOf) {
    host.textContent = '';
    const has = !!(ls && (ls.axiom || (ls.productions && ls.productions.length)));
    host.hidden = !has;
    if (!has) return;
    const gens = ls.generations !== undefined ? `${ls.generations} GENERATIONS` : '';
    const det = h('details', { class: 'tg-det', open: S.open });
    det.addEventListener('toggle', () => { S.open = det.open; });
    det.append(h('summary', { class: 'tg-for mono', text: ['RULES OF ' + title, ls.preset ? 'PRESET ' + ls.preset : '', gens].filter(Boolean).join(' · ') }));
    if (ls.axiom !== undefined) det.append(h('div', { class: 'tg-rule' }, h('span', { class: 'tg-i mono', text: 'AXIOM' }), h('code', { class: 'tg-code', text: String(ls.axiom) })));
    const pr = Array.isArray(ls.productions) ? ls.productions : [];
    if (pr.length) {
      det.append(h('p', { class: 'tg-sub mono', text: `PRODUCTIONS · ${pr.length}` }));
      pr.forEach((t, i) => det.append(ruleRow(i, String(t))));
    }
    const ps = ls.params && typeof ls.params === 'object' ? Object.entries(ls.params) : [];
    if (ps.length) {
      det.append(h('p', { class: 'tg-sub mono', text: 'PARAMETERS' }));
      const dl = h('dl', { class: 'tg-par' });
      ps.forEach(([k, v]) => dl.append(h('div', null, h('dt', { text: k }), h('dd', { text: pv(v) }))));
      det.append(dl);
    }
    const c = ls.counts || {}, seed = ls.seed !== undefined ? ls.seed : seedOf;
    const bits = [seed !== undefined && seed !== '' ? 'SEED ' + seed : '', typeof c.segments === 'number' ? fmtInt(c.segments) + ' SEGMENTS' : '', typeof c.tips === 'number' ? fmtInt(c.tips) + ' TIPS' : ''].filter(Boolean);
    if (bits.length) det.append(h('p', { class: 'tg-foc mono', text: title + ' · ' + bits.join(' · ') }));
    host.append(det);
  }

  /* ── the tree on show ── */
  async function sync() {
    const t = H().getState().tree, host = S.el;
    if (!t || !host) return;
    const tok = ++S.tok;
    const e = (H().trees() || []).find(x => x.id === t.id) || { title: t.id };
    const title = e.title || t.id;
    document.title = `Make Like a Tree · ${title}`;
    const name = document.getElementById('treeName');
    if (name && name.textContent !== title) name.textContent = title;
    host.textContent = '';
    host.hidden = true;
    const ls = await loadPack(t.id);
    if (S.tok !== tok) return;
    renderRules(host, title, ls, e.seed);
  }

  async function start() {
    for (let i = 0; i < 600; i++) {
      const hd = H();
      if (hd && hd.error) return;
      if (hd && hd.ready && document.getElementById('gl') && typeof hd.trees === 'function' && hd.getState().tree) break;
      await sleep(100);
    }
    const hd = H();
    if (!hd || !hd.ready || typeof hd.trees !== 'function' || !hd.getState().tree) return;
    S.el = document.getElementById('treeRules');
    if (!S.el) return;
    addEventListener('hdr:tree', sync);
    sync();
  }
  start();
})();
