'use strict';
/* Export for the 3D film page (any ?tree=<id>): the two controls beside PLAY and RESET.
   FILM: one click makes the whole film, 2,560 frames with the tree's sound, square, at the largest size this browser's video encoder accepts
   (2160 x 2160 at 60 fps first; ?film=wide makes the 16:9 frame, 3840 x 2160 first), and saves it: into the file chosen in the browser's save dialog where it has one, otherwise as a download.
   GLB: the tree's own GLB file.
   Rendering is offline and frame-exact: for every output frame the film frame is set through window.__HDR, the stage's canvases are
   composited on the ground colour into an export canvas (the page's square picture; centred in the 16:9 frame with ?film=wide), and the pixels go straight to the
   encoder: at most a few frames wait for it (encodeQueueSize), each frame is closed as soon as it is handed over, and the file is written as it is made.
   The page is driven through setRenderSize (canvases drawn at the export size), setMarks and pinTree, and restored afterwards.
   Encoder: H.264 through WebCodecs and mp4-muxer (vendor/). Sound: the file the page itself plays (getState().soundtrack), decoded offline
   and encoded as AAC; nothing is played aloud. */
(() => {
  if (!new URLSearchParams(location.search).get('tree')) return;

  const FILM_FRAMES = 2560, FILM_FPS = 60;
  // the film's sizes, largest first: height and frame rate. The film is square, the page's own picture (2160 x 2160 first); ?film=wide makes the 16:9 frame with the
  // picture centred in it. The first size the encoder passes is the one FILM makes.
  const FILM_SIZES = [[2160, 60], [2160, 30], [1440, 60], [1080, 60], [720, 60]];
  const FILM_WIDE = new URLSearchParams(location.search).get('film') === 'wide';
  const wideOf = s => Math.round(s * 16 / 9 / 2) * 2;
  const filmW = s => (FILM_WIDE ? wideOf(s) : s);
  const VQ = (document.currentScript && document.currentScript.src.split('?')[1]) || '';
  const fmtBytes = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // The export must not wait on timers or animation frames: in a tab that is not in front a browser runs timers about once a
  // second and withholds animation frames, and a film would take many minutes instead of well under one.
  // tick: one turn of the event loop, not a timer
  const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
  // dequeued: resolves when the encoder has taken something off its queue (its own event); the timer only guards against a missed
  // event, and is all there is where the event does not exist
  const dequeued = enc => new Promise(r => {
    if (!('ondequeue' in enc)) { setTimeout(r, 2); return; }
    let t = 0;
    const go = () => { enc.removeEventListener('dequeue', go); clearTimeout(t); r(); };
    enc.addEventListener('dequeue', go); t = setTimeout(go, 250);
  });
  const $ = s => document.querySelector(s);

  /* ───────────────────────── video encoder ───────────────────────── */
  let liveEncoders = 0;                  // encoders opened and not yet closed (checked by the cancel test)
  let queueMax = 0;                      // the most frames seen waiting for the video encoder in the last export (read by the memory test)
  const h264Level = (w, h, fps) => {
    const mbs = Math.ceil(w / 16) * Math.ceil(h / 16), rate = mbs * fps;
    if (mbs <= 3600 && rate <= 108000) return 0x1f;
    if (mbs <= 5120 && rate <= 216000) return 0x20;
    if (mbs <= 8192 && rate <= 245760) return 0x28;
    if (mbs <= 8704 && rate <= 522240) return 0x2a;
    if (mbs <= 36864 && rate <= 983040) return 0x33;
    return 0x34;
  };
  // bits per pixel per frame: the page's flat tree drawing needs little at UHD, so those sizes use half
  const bppFor = h => (h > 1500 ? 0.1 : 0.2);
  async function h264Config(size, fps, w) {
    w = w || size;
    const lv = h264Level(w, size, fps).toString(16).padStart(2, '0');
    for (const prof of ['6400', '4d00', '4200']) {
      const cfg = { codec: 'avc1.' + prof + lv, width: w, height: size, bitrate: Math.round(w * size * fps * bppFor(size)), framerate: fps, latencyMode: 'quality', avc: { format: 'avc' } };
      try { const r = await VideoEncoder.isConfigSupported(cfg); if (r && r.supported) return cfg; } catch (e) { /* next */ }
    }
    return null;
  }


  /* AAC for FILM: the soundtrack file the page plays (one loop, birds included), decoded offline (nothing plays) */
  const AUDIO = { rate: 48000, loop: 2048000, mix: null, mp3Delay: 1105, aacPriming: 2112 };
  // The AAC description an encoder hands over is either the AudioSpecificConfig itself (Chrome) or a whole ES_Descriptor with
  // that config inside it (Safari). The muxer wraps what it is given in a descriptor of its own, so a whole descriptor would end
  // up nested and players would find no sound they can decode: only the config goes on.
  function ascOf(desc) {
    const u = desc instanceof ArrayBuffer ? new Uint8Array(desc) : new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength);
    if (u[0] !== 0x03) return u;
    const len = i => { let n = 0, b; do { b = u[i++]; n = (n << 7) | (b & 127); } while (b & 128); return [n, i]; };
    let [n, i] = len(1);
    const fl = u[i + 2]; i += 3;
    if (fl & 0x80) i += 2;
    if (fl & 0x40) i += 1 + u[i];
    if (fl & 0x20) i += 2;
    if (u[i] !== 0x04) return u;
    [n, i] = len(i + 1); i += 13;
    if (u[i] !== 0x05) return u;
    [n, i] = len(i + 1);
    return u.slice(i, i + n);
  }
  function ascMeta(m) {
    const dc = m && m.decoderConfig;
    return dc && dc.description ? { ...m, decoderConfig: { ...dc, description: ascOf(dc.description) } } : m;
  }
  const AAC_CFG = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 };
  async function loadMix(url) {
    if (AUDIO.mix && AUDIO.mix.url === url) return AUDIO.mix;
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const r = await fetch(url); if (!r.ok) throw new Error('the soundtrack could not be fetched');
    const music = await new Ctx(2, 1, AUDIO.rate).decodeAudioData(await r.arrayBuffer());
    const L = new Float32Array(AUDIO.loop), R = new Float32Array(AUDIO.loop);
    // the mp3 encoder delay is kept by this decoder; the loop is the samples after it
    const skip = Math.max(0, Math.min(AUDIO.mp3Delay, music.length - AUDIO.loop)), n = Math.min(AUDIO.loop, music.length - skip);
    const a = music.getChannelData(0), c = music.numberOfChannels > 1 ? music.getChannelData(1) : a;
    for (let i = 0; i < n; i++) { L[i] = a[i + skip]; R[i] = c[i + skip]; }
    return (AUDIO.mix = { url, L, R, decoded: music.length, skip });
  }
  // The file is written as it is made, into the page's private file store, so a long film holds only a few MB of it in memory.
  const SINK_NAME = 'hdr-export.mp4';
  async function openSink() {
    try {
      if (!(navigator.storage && navigator.storage.getDirectory)) return null;
      const dir = await navigator.storage.getDirectory();
      try { await dir.removeEntry(SINK_NAME); } catch (e) { /* none yet */ }
      const fh = await dir.getFileHandle(SINK_NAME, { create: true });
      if (!fh.createWritable) return null;
      return { fh, ws: await fh.createWritable(), chain: Promise.resolve(), pending: 0, failed: null };
    } catch (e) { return null; }
  }
  async function dropSink() { try { await (await navigator.storage.getDirectory()).removeEntry(SINK_NAME); } catch (e) { /* none */ } }
  // the file the person chose in the save dialog is written to directly (showSaveFilePicker)
  async function destSink(dest) { return { fh: dest.fh, ws: await dest.fh.createWritable(), chain: Promise.resolve(), pending: 0, failed: null, picked: true }; }
  // an export that stopped: the unfinished write is thrown away; a file made empty in the chosen folder is removed where the browser allows it
  function sinkAbort(sink) { sink.ws.abort().catch(() => {}).then(() => (sink.picked ? (sink.fh.remove ? sink.fh.remove().catch(() => {}) : null) : dropSink())); }
  async function mp4Encoder(canvas, size, fps, audio, w, sink) {
    w = w || size;
    const cfg = await h264Config(size, fps, w);
    if (!cfg) throw new Error('no H.264 configuration');
    const target = sink ? new Mp4Muxer.StreamTarget({ chunked: true, chunkSize: 4 * 1048576, onData: (data, position) => {
      const n = data.byteLength, own = data.slice(); sink.pending += n;   // an exact copy: the muxer's chunk is a view into a larger buffer it goes on using
      sink.chain = sink.chain.then(() => sink.ws.write({ type: 'write', position, data: own })).then(() => { sink.pending -= n; }, e => { sink.failed = e; sink.pending -= n; });
    } }) : new Mp4Muxer.ArrayBufferTarget();
    const muxer = new Mp4Muxer.Muxer({ target, video: { codec: 'avc', width: w, height: size, frameRate: fps },
      audio: audio ? { codec: 'aac', numberOfChannels: 2, sampleRate: AUDIO.rate } : undefined, fastStart: sink ? false : 'in-memory' });
    let err = null, aerr = null, chunks = 0, closed = false, achunks = 0, ai = 0, clipped = 0, peak = 0;
    const enc = new VideoEncoder({ output: (c, m) => { chunks++; muxer.addVideoChunk(c, m); }, error: e => { err = e; } });
    enc.configure(cfg); liveEncoders++; queueMax = 0;
    let aenc = null;
    if (audio) {
      aenc = new AudioEncoder({ output: (c, m) => { achunks++; muxer.addAudioChunk(c, ascMeta(m)); }, error: e => { aerr = e; } });
      aenc.configure(AAC_CFG); liveEncoders++;
    }
    const dur = Math.round(1e6 / fps), gop = fps * 2, BLOCK = 1024;
    const close = () => {
      if (closed) return; closed = true;
      liveEncoders--; try { enc.close(); } catch (e) { /* already closed */ }
      if (aenc) { liveEncoders--; try { aenc.close(); } catch (e) { /* already closed */ } }
    };
    // feeds the audio encoder up to time t (seconds of the clip)
    async function pump(t, all) {
      if (!aenc) return;
      const end = all ? audio.length : Math.min(audio.length, Math.floor(t * AUDIO.rate));
      while (ai + (all ? 1 : BLOCK) <= end) {
        if (aerr) throw aerr;
        while (aenc.encodeQueueSize > 8) { await dequeued(aenc); if (aerr) throw aerr; }
        const n = Math.min(BLOCK, end - ai), d = new Float32Array(n * 2);
        for (let k = 0; k < n; k++) {
          const j = (audio.start + ai + k) % AUDIO.loop;
          let l = audio.L[j], r = audio.R[j];
          const m = Math.max(Math.abs(l), Math.abs(r)); if (m > peak) peak = m;
          if (m > 1) { clipped++; l = Math.max(-1, Math.min(1, l)); r = Math.max(-1, Math.min(1, r)); }
          d[k] = l; d[n + k] = r;
        }
        const ad = new AudioData({ format: 'f32-planar', sampleRate: AUDIO.rate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(ai / AUDIO.rate * 1e6), data: d });
        aenc.encode(ad); ad.close(); ai += n;
      }
    }
    return {
      label: 'MP4 · ' + 'H.264' + (audio ? ' + AAC' : ''), ext: 'mp4', mime: 'video/mp4', codec: cfg.codec, bitrate: cfg.bitrate,
      get audioInfo() { return audio ? { samples: ai, chunks: achunks, clipped, peak: +peak.toFixed(4), stem: audio.stem } : null; },
      async add(i) {
        if (err) throw err;
        if (enc.encodeQueueSize > queueMax) queueMax = enc.encodeQueueSize;
        while (enc.encodeQueueSize > (size > 1500 ? 1 : 3)) { await dequeued(enc); if (err) throw err; }
        while (sink && sink.pending > 16e6) { await sink.chain; }
        if (sink && sink.failed) throw sink.failed;
        const vf = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps), duration: dur });
        enc.encode(vf, { keyFrame: i % gop === 0 }); vf.close();
        await pump((i + 1) / fps);
      },
      async finish() {
        await pump(0, true);
        await enc.flush(); if (err) throw err;
        if (aenc) { await aenc.flush(); if (aerr) throw aerr; }
        close(); muxer.finalize();
        if (sink) {
          await sink.chain; if (sink.failed) throw sink.failed;
          await sink.ws.close();
          const f = await sink.fh.getFile();
          return { blob: f.slice(0, f.size, 'video/mp4'), chunks, streamed: true };
        }
        return { blob: new Blob([target.buffer], { type: 'video/mp4' }), chunks };
      },
      abort() { close(); if (sink) sinkAbort(sink); },
    };
  }

  // mp4-muxer is only fetched when a video export is first needed
  let muxerLoad = null;
  const loadMuxer = () => {
    if (typeof Mp4Muxer !== 'undefined') return Promise.resolve(true);
    return muxerLoad || (muxerLoad = new Promise(res => {
      const s = document.createElement('script'); s.src = 'vendor/mp4-muxer.js' + (VQ ? '?' + VQ : '');
      s.onload = () => res(typeof Mp4Muxer !== 'undefined'); s.onerror = () => res(false); document.head.append(s);
    }));
  };

  /* ───────────────────────── what this browser can do ───────────────────────── */
  const routes = { done: false, h264: false, aac: false, aacNote: '', note: '' };
  let probing = null;
  const probeRoutes = () => probing || (probing = probeRoutes0());
  async function probeRoutes0() {
    if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined' && await loadMuxer()) {
      try {
        const cfg = await h264Config(128, 30);
        if (cfg) {
          // a real two-frame encode: isConfigSupported alone is not trusted
          const c = document.createElement('canvas'); c.width = c.height = 128;
          const x = c.getContext('2d'); x.fillStyle = '#336'; x.fillRect(0, 0, 128, 128);
          let err = null, n = 0;
          const enc = new VideoEncoder({ output: () => { n++; }, error: e => { err = e; } });
          enc.configure(cfg);
          for (let i = 0; i < 2; i++) { x.fillRect(i * 9, 0, 40, 40); const f = new VideoFrame(c, { timestamp: i * 33333 }); enc.encode(f, { keyFrame: i === 0 }); f.close(); }
          await enc.flush(); enc.close();
          routes.h264 = !err && n > 0;
          if (err) routes.note = String(err.message || err);
        }
      } catch (e) { routes.note = String(e.message || e); }
    }
    if (routes.h264 && typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
      try {
        const s = await AudioEncoder.isConfigSupported(AAC_CFG);
        if (s && s.supported) {
          // a real encode of a few blocks, as for video
          let err = null, n = 0; const frames = 4096, d = new Float32Array(frames * 2);
          for (let i = 0; i < frames; i++) { d[i] = d[frames + i] = Math.sin(i * 0.05) * 0.3; }
          const enc = new AudioEncoder({ output: () => { n++; }, error: e => { err = e; } });
          enc.configure(AAC_CFG);
          for (let k = 0; k < 3; k++) { const ad = new AudioData({ format: 'f32-planar', sampleRate: AUDIO.rate, numberOfFrames: frames, numberOfChannels: 2, timestamp: k * Math.round(frames / AUDIO.rate * 1e6), data: d }); enc.encode(ad); ad.close(); }
          await enc.flush(); enc.close();
          routes.aac = !err && n > 0;
          if (err) routes.aacNote = String(err.message || err);
        } else routes.aacNote = 'AAC configuration not supported';
      } catch (e) { routes.aacNote = String(e.message || e); }
    } else if (routes.h264) routes.aacNote = 'AudioEncoder is missing';
    routes.done = true;
    return routes;
  }

  // the film's sizes this encoder accepts, largest first; the first one is what FILM makes
  const F = { opts: null, failed: {}, url: null, name: '' };
  const fkey = c => `${c.w}x${c.size}@${c.fps}`;
  async function filmProbe() {
    if (F.opts) return F.opts;
    await probeRoutes();
    const o = [];
    if (routes.h264) for (const [h, fps] of FILM_SIZES) { const w = filmW(h), cfg = await h264Config(h, fps, w); if (cfg) o.push({ size: h, fps, w, cfg }); }
    F.opts = o; return o;
  }
  const filmList = () => (F.opts || []).filter(c => !F.failed[fkey(c)]);
  // a real two-frame encode at the size: the configuration check alone is not trusted
  async function filmTest(c) {
    let err = null, n = 0, enc = null, cvx = null;
    try {
      cvx = document.createElement('canvas'); cvx.width = c.w; cvx.height = c.size;
      const x = cvx.getContext('2d'); if (!x || cvx.width !== c.w) return false;
      x.fillStyle = '#336'; x.fillRect(0, 0, c.w, c.size);
      enc = new VideoEncoder({ output: () => { n++; }, error: e => { err = e; } }); enc.configure(c.cfg);
      for (let i = 0; i < 2; i++) { x.fillRect(i * 9, 0, 40, 40); const f = new VideoFrame(cvx, { timestamp: i * 33333 }); enc.encode(f, { keyFrame: i === 0 }); f.close(); }
      await enc.flush();
      return !err && n > 0;
    } catch (e) { return false; } finally { try { enc && enc.close(); } catch (e) { /* closed */ } if (cvx) cvx.width = cvx.height = 0; }
  }
  const sizeText = c => `${c.w}×${c.size}`;
  const filmFile = c => `${curTree() || 'tree'}-film-${c.w}x${c.size}-${c.fps}fps.mp4`;
  const canPick = () => typeof window.showSaveFilePicker === 'function';

  /* ───────────────────────── page access ───────────────────────── */
  const ui = { busy: false, cancel: false };
  let H = null, glcv = null, cv = null, bg = '#101112', hair = '#383234', last = null;
  const el = {};
  function readStyle() {
    const cs = getComputedStyle(document.documentElement);
    bg = (cs.getPropertyValue('--bg') || bg).trim() || bg; hair = (cs.getPropertyValue('--hair') || hair).trim() || hair;
  }

  // one picture: ground colour, the 3D layer, then the 2D layer (marks are switched with setMarks; guide and ground lines stay).
  // W wider than size: the square picture is centred on the ground colour. hud: the corner label the page sets in the DOM is drawn too.
  function compose(ctx, size, W, hud) {
    W = W || size; const x0 = Math.round((W - size) / 2);
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, size);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(glcv, x0, 0, size, size);
    ctx.drawImage(cv, x0, 0, size, size);
    if (hud) drawHud(ctx, size, x0);
  }
  function drawHud(ctx, size, x0) {
    const lab = $('#hudLabel'), bin = $('#hudBin'), stage = $('#stage'), box = $('.hud'); if (!lab || !bin || !stage) return;
    const a = box ? parseFloat(getComputedStyle(box).opacity) : 1; if (!(a > 0.004)) return;   // the page fades the corner label in and out with the tree
    const k = size / (stage.clientWidth || 684), ls = getComputedStyle(lab), bs = getComputedStyle(bin), dot = getComputedStyle($('.hud-dot'));
    const fs = parseFloat(ls.fontSize) * k, y = size - 10 * k - fs / 2;
    let x = x0 + 10 * k;
    ctx.save(); ctx.textBaseline = 'middle'; ctx.globalAlpha = a;
    ctx.fillStyle = dot.backgroundColor; ctx.beginPath(); ctx.arc(x + 3.5 * k, y, 3.5 * k, 0, 6.2832); ctx.fill(); x += (7 + 8) * k;
    const put = (t, st, sp) => {
      ctx.font = `${st.fontWeight} ${parseFloat(st.fontSize) * k}px ${st.fontFamily}`; ctx.fillStyle = st.color;
      if ('letterSpacing' in ctx) ctx.letterSpacing = (sp * k) + 'px';
      t = t.toUpperCase(); ctx.fillText(t, x, y); x += ctx.measureText(t).width + 8 * k;
    };
    put(lab.textContent, ls, parseFloat(ls.letterSpacing) || 2); put(bin.textContent, bs, parseFloat(bs.letterSpacing) || 1.5);
    ctx.restore();
  }

  // arrival: resolves when the browser reports a finished request (a picture has come), or after a quarter second (longer in a
  // tab that is not in front, where timers are slowed); so a wait for pictures costs one redraw per arrival, never a busy loop
  const arrival = () => new Promise(r => {
    let po = null, t = 0;
    const go = () => { if (po) po.disconnect(); clearTimeout(t); r(); };
    try { po = new PerformanceObserver(go); po.observe({ type: 'resource' }); } catch (e) { po = null; }
    t = setTimeout(go, 250);
  });
  // What H.settled() does, for a tab that is not in front: no animation frames come there, so the frame is drawn again directly
  // (setFrame draws at once) until nothing it needs is missing: once after each arrival, with a short pause for the picture to be
  // decoded. False after 30 s.
  async function settleHidden(f, wf) {
    const t0 = performance.now();
    for (let round = 0; ; round++) {
      if (round) await arrival();
      for (const t1 = performance.now(); performance.now() - t1 < 24;) await tick();   // decoding; a bounded wait, not a timer
      if (wf === undefined) H.setFrame(f); else H.setFrame(f, wf);
      if (H.ready) return true;
      if (performance.now() - t0 > 30000) return false;
    }
  }
  // settled, whether the tab is in front or not, and also when it stops being in front during the wait
  function settle(f, wf) {
    if (document.hidden) return settleHidden(f, wf);
    return new Promise((res, rej) => {
      const off = () => document.removeEventListener('visibilitychange', onVis);
      const onVis = () => { if (document.hidden) { off(); settleHidden(f, wf).then(res, rej); } };
      document.addEventListener('visibilitychange', onVis);
      H.settled().then(v => { off(); res(v); }, e => { off(); rej(e); });
    });
  }

  // Sets the film frame, yaw and the wind frame (a separate wind clock); waits until the page has what it needs.
  async function present(f, yaw, first, wf) {
    H.setYaw(yaw);                       // before setFrame: setFrame draws synchronously
    if (wf === undefined) H.setFrame(f); else H.setFrame(f, wf);
    if (first || !H.ready) { if (!(await settle(f, wf))) throw new Error('the page did not settle on frame ' + f); }
  }

  // The plan of one film: how many output frames, their film frame.
  function plan(o) {
    const from = o.from || 0, fps = o.fps || FILM_FPS, step = FILM_FPS / fps, total = o.count || Math.ceil((FILM_FRAMES - from) / step);
    return { total, fps, from, at: i => (from + Math.round(i * step)) % FILM_FRAMES };
  }

  /* ───────────────────────── the export ───────────────────────── */
  async function run(o) {
    if (ui.busy) throw new Error('an export is already running');
    o = Object.assign({ size: 2160, fps: FILM_FPS, wide: true, sound: true, hud: true }, o || {});
    await probeRoutes();
    if (!routes.h264) throw new Error('this browser cannot encode video');
    ui.busy = true; ui.cancel = false; setBusy(true);
    const t0 = performance.now(), st0 = H.getState(), f0 = st0.frame, wasPlaying = st0.playing;
    const ts = st0.tree, tree = (ts && typeof ts === 'object' ? ts.id : ts) || curTree() || 'tree';
    const pinFn = typeof H.pinTree === 'function', wasPinned = !!(ts && ts.pinned);
    if (pinFn && !wasPinned) H.pinTree(true);   // the tree must not change at the loop seam during an export
    const absYaw = st0.view.yawAbs;       // what to hand back to setYaw to restore the view
    readStyle();                          // the ground colour of the tree on show
    const size = o.size;
    let P = null;
    const W = o.wide ? wideOf(size) : size;
    const xc = document.createElement('canvas'); xc.width = W; xc.height = size;
    const ctx = xc.getContext('2d');
    const peak = { texMB: 0, atlasMB: 0, heapMB: 0 };
    const sample = () => {
      const t = H.tree3d; if (t) { peak.texMB = Math.max(peak.texMB, t.texMB || 0); peak.atlasMB = Math.max(peak.atlasMB, t.atlasMB || 0); }
      if (performance.memory) peak.heapMB = Math.max(peak.heapMB, performance.memory.usedJSHeapSize / 1048576);
    };
    let enc = null, result = null, error = null, sink = null, exMode = false;
    const check = () => {
      if (ui.cancel) { const e = new Error('cancelled'); e.cancelled = true; throw e; }
      if (curTree() !== tree) throw new Error('the tree changed during the export');
      if (lost) throw new Error('the graphics context was lost (memory)');
    };
    let lost = false; const onLost = () => { lost = true; }; glcv.addEventListener('webglcontextlost', onLost);
    try {
      H.setMarks(true);
      const captureSize = H.setRenderSize(size);
      if (captureSize !== size) throw new Error(`the page drew at ${captureSize} px, not ${size}`);
      // the film goes once from frame 0 to its end: looks are freed after their last frame, one sample at 1920 and above, the full bark tier from 1440
      if (window.Film3D && Film3D.exportMode) {
        exMode = true; Film3D.exportMode(true, { samples: o.samples !== undefined ? o.samples : size >= 1920 ? 0 : undefined, tier: o.tier !== undefined ? o.tier : size >= 1440 ? 'full' : undefined });
      }
      P = plan(o);
      let audio = null, soundNote = '';
      if (o.sound) {
        if (!routes.aac) soundNote = routes.aacNote || 'no AAC route';
        else {
          progress('DECODING THE SOUNDTRACK', 0);
          const file = st0.soundtrack || 'out/audio/hundred_day_red.mp3';
          const m = await loadMix(file);
          audio = { L: m.L, R: m.R, file, start: (Math.round(P.from / FILM_FPS * AUDIO.rate) + AUDIO.aacPriming) % AUDIO.loop, length: Math.round(P.total / P.fps * AUDIO.rate) };
        }
      }
      sink = o.dest ? await destSink(o.dest) : (o.stream !== false ? await openSink() : null);
      enc = await mp4Encoder(xc, size, P.fps, audio, W, sink);
      const tFrames = performance.now();
      for (let i = 0; i < P.total; i++) {
        check();
        await present(P.at(i), null, i === 0);
        if (i === 0 && glcv.width !== size) throw new Error(`the 3D layer drew at ${glcv.width} px, not ${size}`);
        compose(ctx, size, W, o.hud);
        await enc.add(i);
        if (i % 8 === 0) {
          sample();
          const el_ = (performance.now() - tFrames) / 1000, left = i > 0 ? Math.max(0, Math.round(el_ / i * (P.total - i))) : -1;
          progress(`FRAME ${i + 1}/${P.total}` + (left >= 0 ? ` · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} LEFT` : ''), (i + 1) / P.total); await tick();
        }
      }
      check(); sample(); progress('FINISHING', 1);
      const r = await enc.finish();
      const part = P.total < Math.ceil(FILM_FRAMES * P.fps / FILM_FPS) || P.from;
      const base = `${tree}-film-${W}x${size}-${P.fps}fps${part ? '-f' + P.from + '+' + P.total : ''}.mp4`;
      const name = sink && sink.picked ? sink.fh.name : base;
      result = { name, blob: r.blob, bytes: r.blob.size, mime: r.blob.type, frames: P.total, fps: P.fps, size, width: W, encoder: enc.label, chunks: r.chunks,
        codec: enc.codec, tree, captureSize, canvases: { gl: glcv.width, cv: cv.width },
        sound: !!audio, soundtrack: audio ? audio.file : '', audio: enc.audioInfo || null, soundNote, wallMs: Math.round(performance.now() - t0), renderMs: Math.round(performance.now() - tFrames), peak, streamed: !!sink, picked: !!(sink && sink.picked),
        from: P.from };
    } catch (e) { error = e; } finally {
      glcv.removeEventListener('webglcontextlost', onLost);
      xc.width = xc.height = 0;
      if (enc && error) enc.abort(); else if (sink && error) sinkAbort(sink);
      // restore the page: render size, marks, frame, yaw, play state
      try {
        if (exMode) Film3D.exportMode(false);
        H.setRenderSize(null);
        H.setMarks(true);
        H.setYaw(absYaw); H.setFrame(f0);
        await settle(f0);
        if (wasPlaying && !H.getState().playing) H.togglePlay();
      } catch (e) { error = error || e; }
      if (pinFn && !wasPinned) H.pinTree(false);
      ui.busy = false; setBusy(false);
      loadPackExports();
    }
    if (error) {
      if (error.cancelled) { last = { cancelled: true, wallMs: Math.round(performance.now() - t0) }; deliver(null, 'CANCELLED · THE PAGE IS BACK WHERE IT WAS'); return last; }
      throw error;
    }
    last = result; deliver(result);
    return result;
  }

  /* ───────────────────────── the GLB ───────────────────────── */
  const pack = { id: '', glb: null, cache: {}, known: false };
  const curTree = () => (H.tree3d && H.tree3d.tree) || '';
  const glbBlock = d => (d && d.exports && d.exports.glb && typeof d.exports.glb === 'object' && Object.keys(d.exports.glb).length ? d.exports.glb : null);
  async function getJSON(url) { try { const r = await fetch(url); return r.ok ? await r.json() : null; } catch (e) { return null; } }
  // the pack's own 3D files: the block in its tree_data.json, else the one its glb/ folder lists
  async function loadPackExports() {
    if (ui.busy) return;                 // an export pins its tree; the control is refreshed when it ends
    const id = curTree();
    if (!id) return;
    if (!(id in pack.cache)) {
      const d = await getJSON(`packs/${id}/tree_data.json`);
      pack.cache[id] = glbBlock(d) || glbBlock(await getJSON(`packs/${id}/glb/exports_glb.json`));
    }
    if (curTree() !== id) return;
    pack.id = id; pack.glb = pack.cache[id]; pack.known = true;
    drawCtl();
  }
  // the GLB control: the tree's own file (the bloom one, all organs), or a plain "none" where the pack has no glb/
  function drawCtl() {
    const a = el.glb; if (!a) return;
    const g = pack.glb, key = g ? (g.bloom && g.bloom.file ? 'bloom' : Object.keys(g).find(k => g[k] && g[k].file)) : null;
    if (key) {
      const v = g[key];
      a.href = `packs/${pack.id}/${v.file}`; a.download = `${pack.id}-${v.file.split('/').pop()}`; a.removeAttribute('aria-disabled'); a.textContent = 'GLB';
      a.title = `${pack.id}: ${key} GLB` + (typeof v.bytes === 'number' ? ' · ' + fmtBytes(v.bytes) : '');
    } else {
      a.removeAttribute('href'); a.removeAttribute('download'); a.setAttribute('aria-disabled', 'true');
      a.textContent = pack.known ? 'NO GLB' : 'GLB'; a.title = pack.known ? 'This tree has no GLB file' : 'Looking for the tree’s GLB';
    }
  }

  /* ───────────────────────── the controls ───────────────────────── */
  // the one status line under the header: what is happening, what was made, where it went; link: a way to save the film again
  function say(text, link) {
    const s = el.status; if (!s) return;
    s.textContent = text;
    if (link && F.url) { const a = document.createElement('a'); a.href = F.url; a.download = F.name; a.textContent = link; s.append(a); }
  }
  function dropUrl() { if (F.url) { URL.revokeObjectURL(F.url); F.url = null; } if (last && last.blob) last.blob = null; }
  function setBusy(b) {
    document.querySelectorAll('#stage, .rule-wrap, #layers').forEach(n => { if (b) n.setAttribute('inert', ''); else n.removeAttribute('inert'); });
    ['#playBtn', '#resetBtn'].forEach(s => { const n = $(s); if (n) n.disabled = b; });
    if (b) { dropUrl(); el.film.textContent = 'FILM 0 %'; el.film.setAttribute('aria-pressed', 'true'); }
    else { el.film.removeAttribute('aria-pressed'); filmSync(); }
  }
  function progress(text, frac) {
    if (el.film) el.film.textContent = ui.cancel ? 'CANCELLING…' : `FILM ${Math.round(frac * 100)} %`;
    say(ui.cancel ? 'CANCELLING…' : text);
  }
  const esc = s => String(s).toUpperCase();
  // the end of a film: where it went, and what it is
  function deliver(r, msg) {
    if (!r) { say(msg + ' · NOTHING WAS SAVED'); return; }
    const secs = (r.wallMs / 1000).toFixed(1);
    const meta = `${fmtBytes(r.bytes)} · ${r.width}×${r.size} · ${r.fps} FPS · ${r.frames} FRAMES · ${r.sound ? 'WITH SOUND' : 'NO SOUND' + (r.soundNote ? ' (' + esc(r.soundNote) + ')' : '')} · MADE IN ${secs} S`;
    if (r.picked) { say(`SAVED: ${esc(r.name)} IS IN THE FOLDER YOU CHOSE · ${meta}`); return; }
    // no save dialog: the browser is asked to download it, and the file stays in the page in case the browser declined
    F.url = URL.createObjectURL(r.blob); F.name = r.name;
    const a = document.createElement('a'); a.href = F.url; a.download = r.name; a.hidden = true; document.body.append(a); a.click(); a.remove();
    say(`THE BROWSER WAS ASKED TO DOWNLOAD ${esc(r.name)}: LOOK IN ITS DOWNLOADS FOLDER · ${meta} · IF NOTHING ARRIVED: `, 'SAVE AGAIN');
  }
  const noFilmText = () => (routes.h264 ? 'NO FILM SIZE WORKS IN THIS BROWSER · THE GLB STILL WORKS' : 'THIS BROWSER CANNOT ENCODE VIDEO (WEBCODECS), SO THE FILM IS NOT AVAILABLE HERE. THE GLB STILL WORKS.');
  // the FILM button: what it will make, or that it cannot
  function filmSync() {
    const b = el.film; if (!b || ui.busy) return;
    if (!F.opts) { b.title = 'Checking what the video encoder can do'; return; }
    const c = filmList()[0];
    if (!c) {
      b.textContent = 'NO FILM'; b.setAttribute('aria-disabled', 'true'); b.title = 'This browser cannot make the film';
      if (!el.status.textContent) say(noFilmText());
      return;
    }
    const mb = (c.cfg.bitrate + (routes.aac ? 192000 : 0)) * (FILM_FRAMES / FILM_FPS) / 8 / 1048576;
    b.textContent = 'FILM'; b.removeAttribute('aria-disabled');
    b.title = `The whole film with sound, saved as a file: ${sizeText(c)} · ${c.fps} fps · H.264 · about ${Math.round(mb)} MB`;
  }
  // one click: ask where to save (where the browser can), make the film at the largest size the encoder passes, save it; a click while it runs cancels
  async function filmGo() {
    if (ui.busy) { ui.cancel = true; el.film.textContent = 'CANCELLING…'; say('CANCELLING…'); return; }
    if (F.starting) return;
    F.starting = true;
    try {
      await filmProbe();
      if (!filmList().length) { filmSync(); say(noFilmText()); return; }
      // the destination first, while the click still counts (a save dialog needs it); a cancelled dialog starts nothing
      let dest = null;
      if (canPick()) {
        try { const fh = await window.showSaveFilePicker({ suggestedName: filmFile(filmList()[0]), types: [{ description: 'MP4 film', accept: { 'video/mp4': ['.mp4'] } }] }); dest = { fh, name: fh.name }; }
        catch (e) { if (e && e.name === 'AbortError') { say('NO FILE WAS CHOSEN · NOTHING WAS STARTED · NOTHING WAS SAVED'); return; } dest = null; }
      }
      say('CHECKING THE ENCODER');
      let c = null;
      for (const q of filmList()) { if (await filmTest(q)) { c = q; break; } F.failed[fkey(q)] = 1; }
      if (!c) { filmSync(); say('THE ENCODER FAILED AT EVERY SIZE · NOTHING WAS STARTED · NOTHING WAS SAVED'); return; }
      F.starting = false;
      try { await run({ size: c.size, fps: c.fps, wide: FILM_WIDE, sound: !!routes.aac, hud: true, dest }); }
      catch (e) {
        // short of memory or a refused size: this one is struck out and the next smaller one is used by the next press; the page is already back
        F.failed[fkey(c)] = 1; filmSync();
        const next = filmList()[0];
        say(`THE FILM FAILED AT ${sizeText(c)} · ${c.fps}: ${esc(String(e && e.message || e).slice(0, 70))} · NOTHING WAS SAVED` + (next ? ` · PRESS FILM AGAIN: IT WILL MAKE ${sizeText(next)} · ${next.fps}` : ''));
      }
    } finally { F.starting = false; }
  }
  function build() {
    const f = $('#filmBtn'), g = $('#glbBtn'), s = $('#xStatus'); if (!f || !g || !s) return false;
    Object.assign(el, { film: f, glb: g, status: s });
    f.hidden = false; g.hidden = false;
    f.addEventListener('click', e => {
      if (f.getAttribute('aria-disabled') === 'true') { say(noFilmText()); return; }
      filmGo().catch(err => say('THE FILM FAILED: ' + esc(String(err && err.message || err).slice(0, 80)) + ' · NOTHING WAS SAVED'));
    });
    g.addEventListener('click', e => {
      if (!g.getAttribute('href') || g.getAttribute('aria-disabled') === 'true') { e.preventDefault(); return; }
      say(`GLB REQUESTED AS ${esc(g.download)} · THE BROWSER SAVES IT IN ITS DOWNLOADS FOLDER`);
    });
    addEventListener('pagehide', () => { dropUrl(); dropSink(); });
    // while a film runs the page is not played with: Escape cancels, other keys do nothing
    addEventListener('keydown', e => {
      if (!ui.busy || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') ui.cancel = true;
      e.stopImmediatePropagation(); e.preventDefault();
    }, true);
    return true;
  }

  /* ───────────────────────── start ───────────────────────── */
  async function start() {
    for (let i = 0; i < 600; i++) {
      if (window.__HDR && window.__HDR.error) return;
      if (window.__HDR && window.__HDR.ready && $('#layers') && $('#gl') && $('#cv')) break;
      await sleep(100);
    }
    if (!window.__HDR || !window.__HDR.ready) return;
    H = window.__HDR; glcv = $('#gl'); cv = $('#cv'); readStyle();
    if (!build()) return;
    addEventListener('hdr:tree', () => { pack.known = false; pack.glb = null; if (!ui.busy) { dropUrl(); dropSink(); say(''); } drawCtl(); loadPackExports(); });
    loadPackExports(); filmProbe().then(filmSync);
    window.__EXPORT3D = {
      get ready() { return !!el.film; }, get busy() { return ui.busy; }, get last() { return last; }, get liveEncoders() { return liveEncoders; }, get queueMax() { return queueMax; },
      get routes() { return { h264: routes.h264, aac: routes.aac, aacNote: routes.aacNote, note: routes.note }; },
      get sizes() { return (F.opts || []).map(c => ({ w: c.w, size: c.size, fps: c.fps, failed: !!F.failed[fkey(c)] })); },
      run, cancel() { ui.cancel = true; }, probeRoutes, filmProbe, film: filmGo, ascOf,
    };
  }
  start();
})();
