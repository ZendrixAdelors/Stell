// Vidrio líquido: el fondo de pantalla real, alineado con la ventana, y una lente por panel.
const glass = (() => {
  const $ = i => document.getElementById(i), W = window.__TAURI__.window, win = W.getCurrentWindow(), { invoke } = window.__TAURI__.core;
  const saved = JSON.parse(localStorage.getItem('glass') || 'null');
  const opt = Object.assign({ clear: 50, blur: 4, curve: 130, tint: '13,17,52', src: 'real', fast: true, lite: matchMedia('(prefers-reduced-transparency: reduce)').matches }, saved);
  const NS = 'http://www.w3.org/2000/svg', root = document.documentElement;
  let n = 0, wall = null, pos = null;

  // ---- fondo: lo que hay detrás de verdad, o una foto
  const store = (mode, f) => new Promise((ok, no) => {
    const q = indexedDB.open('adelors', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('f'); q.onerror = no;
    q.onsuccess = () => { const t = q.result.transaction('f', mode), r = f(t.objectStore('f')); t.oncomplete = () => { q.result.close(); ok(r.result); }; t.onerror = no; };
  });
  function lake(g, w, h) { // respaldo si no hay ninguna foto
    const a = g.createLinearGradient(0, 0, 0, h);
    [[0, '#0b1038'], [.35, '#2f2f7d'], [.55, '#7a56a8'], [.62, '#d98aa6'], [.63, '#4a3a80'], [1, '#0a0c30']].forEach(s => a.addColorStop(...s));
    g.fillStyle = a; g.fillRect(0, 0, w, h);
  }
  async function photo() {
    const m = await W.currentMonitor(); if (!m) return;
    const key = 'foto' + [m.position.x, m.position.y, m.size.width, m.size.height].join();
    if (wall && wall.key === key) return;
    const w = m.size.width, h = m.size.height, c = $('scene'), g = c.getContext('2d', { alpha: false });
    try {
      let p; const mine = await store('readonly', s => s.get('foto')).catch(() => null);
      p = await createImageBitmap(mine || new Blob([await invoke('wallpaper')]));
      if (opt.src !== 'photo') return p.close();
      const k = Math.max(w / p.width, h / p.height); c.width = w; c.height = h; g.imageSmoothingQuality = 'high';
      g.drawImage(p, (w - p.width * k) / 2, (h - p.height * k) / 2, p.width * k, p.height * k); p.close();
    } catch { if (opt.src !== 'photo') return; c.width = w; c.height = h; lake(g, w, h); }
    wall = { key, w, h, k: 1, x: m.position.x, y: m.position.y };
  }
  // Rust envía cada cuadro solo cuando cambia algo detrás.
  let turn = 0;
  // La imagen va directa al lienzo; mover la ventana solo lo desplaza, sin volver a dibujar.
  function frame(b) {
    const [x, y, w, h, k, px, py] = new Int32Array(b, 0, 7), c = $('scene');
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    c.getContext('2d', { alpha: false }).putImageData(new ImageData(new Uint8ClampedArray(b, 28), w, h), 0, 0);
    wall = { key: 'real', x, y, w, h, k }; pos = pos || { x: px, y: py }; paint();
  }
  function paint() {
    if (!wall || !pos) return; const e = $('scene').style, s = devicePixelRatio;
    e.width = wall.w * wall.k / s + 'px'; e.height = wall.h * wall.k / s + 'px'; e.transform = `translate(${(wall.x - pos.x) / s}px,${(wall.y - pos.y) / s}px)`;
  }
  async function source() {
    const me = ++turn; wall = null;
    if (opt.lite || opt.src === 'photo') { invoke('behind_stop'); if (opt.lite) return; pos = await win.outerPosition(); await photo(); return paint(); }
    const out = new window.__TAURI__.core.Channel();
    out.onmessage = b => { if (me === turn) try { frame(b); } finally { invoke('behind_ready'); } };
    try { await invoke('behind_start', { out, live: opt.fast }); } catch (e) { console.warn(e); opt.src = 'photo'; sync(); source(); }
  }

  // ---- lente
  function lens(e) {
    const w = e.offsetWidth, h = e.offsetHeight, old = e._f; if (!w || !h) return;
    const drop = css => { e.style.backdropFilter = css; old && old.remove(); e._f = null; };
    if (opt.lite) return drop('none');
    if (!opt.curve) return drop(`blur(${opt.blur}px) saturate(1.35)`);
    const k = .5, X = Math.ceil(w * k), Y = Math.ceil(h * k), r = Math.min(parseFloat(getComputedStyle(e).borderTopLeftRadius) || 0, w / 2, h / 2), band = Math.min(42, h / 2.2, w / 2.2);
    const c = document.createElement('canvas'); c.width = X; c.height = Y;
    const g = c.getContext('2d'), im = g.createImageData(X, Y), D = im.data;
    for (let y = 0, i = 0; y < Y; y++) for (let x = 0; x < X; x++, i += 4) {
      const px = (x + .5) / k - w / 2, py = (y + .5) / k - h / 2, qx = Math.abs(px) - w / 2 + r, qy = Math.abs(py) - h / 2 + r;
      let nx = 0, ny = 0, d;
      if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy) || 1; nx = qx / l; ny = qy / l; d = r - l; }
      else if (qx > qy) { nx = 1; d = r - qx; } else { ny = 1; d = r - qy; }
      const t = Math.max(0, Math.min(1, 1 - d / band)), m = 1 - Math.sqrt(1 - t * t);
      D[i] = 128 - 127 * nx * Math.sign(px) * m; D[i + 1] = 128 - 127 * ny * Math.sign(py) * m; D[i + 2] = 128; D[i + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    const id = 'g' + (++n), f = document.createElementNS(NS, 'filter'); f.id = id;
    for (const [a, v] of Object.entries({ filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB', x: 0, y: 0, width: w, height: h })) f.setAttribute(a, v);
    f.innerHTML = `<feImage href="${c.toDataURL()}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/><feDisplacementMap in="SourceGraphic" in2="m" scale="${opt.curve}" xChannelSelector="R" yChannelSelector="G"/>`;
    $('defs').append(f); e.style.backdropFilter = `blur(${opt.blur}px) url(#${id}) saturate(1.35)`; old && old.remove(); e._f = f;
  }
  const seen = new Set, queue = new Set; let qt = 0;
  const flush = () => { queue.forEach(lens); queue.clear(); };
  const ro = new ResizeObserver(es => { es.forEach(e => queue.add(e.target)); clearTimeout(qt); qt = setTimeout(flush, 50); });
  const add = e => { seen.add(e); ro.observe(e); };
  const remove = e => { seen.delete(e); ro.unobserve(e); e._f && e._f.remove(); };

  function apply() {
    root.style.setProperty('--tint', opt.tint);
    root.style.setProperty('--a', opt.lite ? .94 : 1 - opt.clear / 100);
    $('back').hidden = opt.lite;
    seen.forEach(lens); localStorage.setItem('glass', JSON.stringify(opt));
  }
  // ---- ajustes
  [['r1', 'clear'], ['r2', 'blur'], ['r3', 'curve']].forEach(([i, k]) => { $(i).value = opt[k]; $(i).oninput = () => { opt[k] = +$(i).value; apply(); }; });
  function sync() {
    $('s1').setAttribute('aria-pressed', opt.src === 'real'); $('s2').setAttribute('aria-pressed', opt.src === 'photo');
    $('liveRow').hidden = opt.src !== 'real'; $('pick').hidden = opt.src !== 'photo'; $('c1').checked = opt.fast; $('c2').checked = opt.lite;
    localStorage.setItem('glass', JSON.stringify(opt));
  }
  $('s1').onclick = () => { opt.src = 'real'; sync(); source(); };
  $('s2').onclick = () => { opt.src = 'photo'; sync(); source(); };
  $('c1').onchange = () => { opt.fast = $('c1').checked; sync(); source(); };
  $('c2').onchange = () => { opt.lite = $('c2').checked; apply(); sync(); source(); };
  $('pick').onclick = () => $('file').click();
  $('file').onchange = async () => { const f = $('file').files[0]; $('file').value = ''; if (!f) return; await store('readwrite', s => s.put(f, 'foto')); source(); };
  [['13,17,52', 'Índigo'], ['58,24,96', 'Violeta'], ['6,48,72', 'Océano'], ['24,26,32', 'Grafito']].forEach(([c, t]) => {
    const b = document.createElement('button'); b.style.background = `rgb(${c})`; b.title = t; b.setAttribute('aria-label', t); b.setAttribute('aria-pressed', c === opt.tint);
    b.onclick = () => { opt.tint = c; [...$('sw').children].forEach(o => o.setAttribute('aria-pressed', o === b)); apply(); }; $('sw').append(b);
  });
  document.querySelectorAll('.glass').forEach(add); apply();
  sync(); source();
  const refit = () => { paint(); if (opt.src === 'photo' && !opt.lite) photo().then(paint); };
  win.onMoved(e => { pos = e.payload; refit(); });
  addEventListener('resize', refit);
  // Oculta o minimizada: suelta la imagen. Al volver, la pide otra vez.
  window.__TAURI__.event.listen('doze', e => { if (e.payload) { turn++; wall = null; $('scene').width = $('scene').height = 1; invoke('behind_stop'); } else source(); });
  return { add, remove };
})();
