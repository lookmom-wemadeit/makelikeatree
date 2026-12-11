/* picker3d.js: the tree block of the 3D film: the common name, binomial and kind of L-system of the tree on show, and its rules.
   Needs window.__HDR (trees(), getState().tree, the 'hdr:tree' event). It also writes the page header's name of the tree (#treeName, document.title).
   Reads: the top-level `kinds` block ({id, title}) of packs/index.json (or of the file named by ?index=<relative .json path>); per pack,
   packs/<id>/tree_data.json: meta.lsystem (else the top-level lsystem) = {preset, seed, generations, axiom, productions[], params{}, counts{segments, tips}}. */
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

  const S = { el: null, kindMap: {}, data: new Map(), tok: 0, open: false };   // open: the rules are unfolded (they start folded; the choice holds from tree to tree)

  /* ── the index's kinds block ── */
  function indexUrl() {
    const q = new URLSearchParams(location.search).get('index');
    return q && /^[A-Za-z0-9_][A-Za-z0-9_\/.\-]*\.json$/.test(q) && !q.includes('..') && !q.includes('//') ? q : 'packs/index.json';
  }
  async function loadKinds() {
    try {
      const r = await fetch(indexUrl(), { cache: 'no-store' });
      const idx = r.ok ? await r.json() : null;
      (idx && Array.isArray(idx.kinds) ? idx.kinds : []).forEach(k => { if (k && typeof k.id === 'string') S.kindMap[k.id] = k; });
    } catch (e) { S.kindMap = {}; }
  }
  const kindTitle = k => (S.kindMap[k] && S.kindMap[k].title) || k;

  /* ── what one pack tells: its rules and its binomial ── */
  function loadPack(id) {
    if (S.data.has(id)) return S.data.get(id);
    const p = (async () => {
      try {
        const r = await fetch(`packs/${id}/tree_data.json`);
        if (!r.ok) return null;
        const t = await r.json();
        const m = t.meta || {}, sp = m.species || null;
        return { ls: m.lsystem || t.lsystem || null, binomial: (m.own_bark && m.own_bark.binomial) || m.binomial || (sp && sp.binomial) || '' };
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
    const t = H().getState().tree, el = S.el;
    if (!t || !el) return;
    const tok = ++S.tok;
    const e = (H().trees() || []).find(x => x.id === t.id) || { title: t.id };
    const title = e.title || t.id;
    const kind = e.kind_of_lsystem ? kindTitle(e.kind_of_lsystem) : '';
    const bin = s => String(s || '').replace(/ x /g, ' × ');
    const head = (b) => {
      const hn = document.getElementById('treeName');    // the page header names the tree on show: common name, then binomial
      if (hn) hn.replaceChildren(h('span', { class: 'tn-c', text: title }), ...(b ? [h('i', { class: 'tn-b', text: b })] : []));
      el.name.textContent = title;
      el.sub.replaceChildren(...[b ? h('i', { text: b }) : null, b && kind ? ' · ' : '', kind].filter(x => x));
    };
    head(bin(e.binomial));
    document.title = `Make Like a Tree · ${title}`;
    const d = await loadPack(t.id);
    if (S.tok !== tok) return;
    if (!e.binomial && d && d.binomial) head(bin(d.binomial));
    renderRules(el.rules, title, d && d.ls, e.seed);
  }

  function mount() {
    const rules = h('div', { class: 'tg-rules', hidden: true });
    const name = h('h3', { class: 'tg-t' }), sub = h('p', { class: 'tg-c mono' });
    const sec = h('section', { id: 'treeRules', class: 'ti', 'aria-label': 'The tree on show' }, h('div', { class: 'ti-h' }, name, sub), rules);
    const after = document.querySelector('.director .hint') || document.getElementById('layers');
    after.parentNode.insertBefore(sec, after.nextSibling);
    S.el = { sec, name, sub, rules };
    addEventListener('hdr:tree', sync);
    sync();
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
    await loadKinds();
    mount();
  }
  start();
})();
