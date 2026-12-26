// Archivos adjuntos y comandos con barra del cuadro de escritura.
const attach = (() => {
  const urls = new Map, base = p => p.split(/[\\/]/).pop(), PIC = /\.(png|jpe?g|gif|webp|bmp)$/i, SOUND = /\.(mp3|wav|m4a|ogg|opus|oga|flac|aac|webm|mp4|mov|wma)$/i;
  const box = $('files');
  function draw() {
    const fs = cur?.files || []; box.hidden = !fs.length;
    box.replaceChildren(...fs.map(f => {
      const e = document.createElement('span'); e.className = 'fi' + (f.bad ? ' bad' : f.busy ? ' busy' : ''); e.title = f.bad || f.path || f.name;
      e.innerHTML = `${f.url ? `<img src="${f.url}" alt="">` : ''}<b>${esc(f.name)}</b>${f.bad ? `<small>${esc(f.bad)}</small>` : f.busy ? `<small>${esc(f.busy)}</small>` : ''}<button type="button" aria-label="Quitar ${esc(f.name)}">×</button>`;
      e.querySelector('button').onclick = () => { f.owner.files = f.owner.files.filter(x => x !== f); draw(); input.focus(); }; return e;
    }));
  }
  function put(c, name, work) {
    const f = { name, owner: c, busy: 'Preparando' }; c.files = [...c.files || [], f]; draw();
    f.ready = work(f).catch(x => { f.bad = String(x?.message || x); }).finally(() => { f.busy = ''; draw(); }); return f;
  }
  const store = (c, name, data) => invoke('attach_save', data, { headers: { 'x-chat': c.id, 'x-name': new TextEncoder().encode(name).join(',') } });
  const b64 = b => new Promise((ok, no) => { const r = new FileReader; r.onload = () => ok(r.result.split(',')[1]); r.onerror = () => no(r.error); r.readAsDataURL(b); });
  /** Reduce la foto a lo que Claude aprovecha, para gastar menos. */
  async function picture(f, blob) {
    const i = await createImageBitmap(blob), s = Math.min(1, 1568 / Math.max(i.width, i.height)), k = document.createElement('canvas'); k.width = Math.max(1, Math.round(i.width * s)); k.height = Math.max(1, Math.round(i.height * s)); k.getContext('2d').drawImage(i, 0, 0, k.width, k.height); i.close();
    const make = (t, q) => new Promise(r => k.toBlob(r, t, q)); let b = await make('image/png'); if (b.size > 3e6) { const g = k.getContext('2d'); g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, k.width, k.height); b = await make('image/jpeg', .88); }
    f.image = { type: 'image', source: { type: 'base64', media_type: b.type, data: await b64(b) } }; f.url = URL.createObjectURL(b); urls.set(f.path, f.url);
  }
  /** Pasa el audio a texto en esta computadora; Claude no recibe sonido. */
  async function sound(c, f, blob) {
    f.busy = 'Escuchando'; draw(); let a; const x = new OfflineAudioContext(1, 1, 16000);
    try { a = await x.decodeAudioData(await blob.arrayBuffer()); } catch { throw 'No pude abrir este audio'; }
    const said = [], step = 16000 * 28, all = new Float32Array(a.length); for (let k = 0; k < a.numberOfChannels; k++) { const d = a.getChannelData(k); for (let i = 0; i < d.length; i++) all[i] += d[i] / a.numberOfChannels; }
    const port = await invoke('ear_start');
    for (let i = 0; i < all.length; i += step) {
      if (!c.files?.includes(f) && !f.sent) return; if (all.length > step) { f.busy = `Escuchando ${Math.round(i / all.length * 100)} %`; draw(); }
      const d = new FormData; d.append('file', wav(all.subarray(i, i + step)), 'a.wav'); d.append('response_format', 'json'); d.append('temperature', '0');
      const r = await fetch(`http://127.0.0.1:${port}/inference`, { method: 'POST', body: d, signal: AbortSignal.timeout(120000) }); if (!r.ok) throw 'No pude transcribir este audio'; const t = oido.tidy((await r.json()).text || ''); if (t) said.push(t);
    }
    f.text = said.join('\n') || '(No se oye ninguna voz)'; f.words = await store(c, f.name + '.txt', new TextEncoder().encode(f.text));
  }
  function wav(s) {
    const v = new DataView(new ArrayBuffer(44 + s.length * 2)), w = (o, t) => [...t].forEach((x, i) => v.setUint8(o + i, x.charCodeAt(0)));
    w(0, 'RIFF'); v.setUint32(4, 36 + s.length * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, s.length * 2, true);
    for (let i = 0; i < s.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s[i])) * 32767, true); return new Blob([v], { type: 'audio/wav' });
  }
  const study = (c, f, blob) => PIC.test(f.name) ? picture(f, blob) : SOUND.test(f.name) ? sound(c, f, blob) : null;
  function add(files) {
    const c = cur; for (const b of files) put(c, b.name || 'imagen.png', async f => { if (b.size > 2e8) throw 'Pesa más de 200 MB'; f.path = await store(c, f.name, await b.arrayBuffer()); f.name = base(f.path); await study(c, f, b); }); input.focus();
  }
  async function clipboard() {
    const c = cur; let ps; try { ps = await invoke('attach_clipboard', { chat: c.id }); } catch (x) { return tell(x); }
    if (!ps.length) return tell('No hay ninguna imagen ni archivo copiado. Haz una captura con Windows + Shift + S y vuelve a pulsar Alt+V.');
    for (const p of ps) put(c, base(p), async f => { f.path = p; if (PIC.test(p) || SOUND.test(p)) await study(c, f, new Blob([await invoke('attach_read', { path: p })])); }); input.focus();
  }
  let calm = 0; function tell(t) { $('hint').textContent = t; $('hint').hidden = false; clearTimeout(calm); calm = setTimeout(() => { $('hint').hidden = true; }, 7000); }
  /** Saca los adjuntos del cuadro para enviarlos. */
  function take(c) { const fs = (c.files || []).filter(f => !f.bad); fs.forEach(f => { f.sent = true; }); c.files = (c.files || []).filter(f => f.bad); draw(); return fs; }
  const back = (c, fs) => { fs.forEach(f => { f.sent = false; }); c.files = [...fs, ...c.files || []]; draw(); };
  const lines = fs => fs.filter(f => !f.bad && f.path).map(f => `[Adjunto: ${f.words || f.path}]`).join('\n');
  /** Lo que recibe Claude: las rutas, lo que dice cada audio y las fotos. */
  function pack(text, fs, pics) {
    const ok = fs.filter(f => !f.bad && f.path), more = ok.map(f => f.text ? `[Audio adjunto: ${f.path}. Transcripción completa en ${f.words}]\n${f.text.length > 6000 ? f.text.slice(0, 1500) + '\n[…]' : f.text}` : `[${f.image && pics ? 'Imagen adjunta, ya la ves aquí' : 'Archivo adjunto, ábrelo con tus herramientas'}: ${f.path}]`);
    const t = [text, ...more].filter(Boolean).join('\n'), im = pics ? ok.filter(f => f.image).map(f => f.image) : []; return im.length ? [...im, { type: 'text', text: t }] : t;
  }
  /** Muestra un mensaje tuyo con sus adjuntos como fichas. */
  function show(e, t) {
    const ps = [], rest = t.replace(/^\[Adjunto: (.+)\]$/gm, (_, p) => { ps.push(p); return ''; }).trimEnd(); e.textContent = rest; if (!ps.length) return;
    const d = document.createElement('div'); d.className = 'sent'; d.innerHTML = ps.map(p => urls.has(p) ? `<img src="${urls.get(p)}" alt="${esc(base(p))}" title="${esc(p)}">` : `<span class="fi" title="${esc(p)}"><b>${esc(base(p))}</b></span>`).join(''); e.append(d);
  }
  $('clip').onclick = () => $('fpick').click(); $('fpick').onchange = () => { add([...$('fpick').files]); $('fpick').value = ''; };
  input.addEventListener('paste', e => { const d = e.clipboardData, fs = [...d.files]; if (!fs.length || d.getData('text/plain')) return; e.preventDefault(); add(fs); });
  addEventListener('keydown', e => { if (e.altKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'v' && !$('ps').contains(e.target) && !$('set').contains(e.target)) { e.preventDefault(); if (!e.repeat) clipboard(); } });
  const carries = e => [...e.dataTransfer?.types || []].includes('Files');
  addEventListener('dragover', e => { if (carries(e)) { e.preventDefault(); $('f').classList.add('drop'); } }); addEventListener('dragleave', e => { if (!e.relatedTarget) $('f').classList.remove('drop'); });
  addEventListener('drop', e => { $('f').classList.remove('drop'); if (carries(e)) { e.preventDefault(); add([...e.dataTransfer.files]); } });
  return { draw, take, back, lines, pack, show, tell };
})();

// ---------- Comandos con barra ----------
const slash = (() => {
  // Los que atiende Stell. `consola`: Claude solo los permite en su propia ventana de texto.
  const own = {
    nuevo: ['Empezar un chat nuevo', () => fresh()], clear: ['Empezar un chat nuevo', () => fresh()], resume: ['Buscar otro chat', () => find(true)],
    microfono: ['Encender o apagar el micrófono', () => $('v1').click()], voice: ['Configuración de voz', () => settings('voz')],
    bienvenida: ['Repetir la configuración inicial', () => hola.open()],
    respaldo: ['Memoria, documentos y proyectos en GitHub', () => settings('respaldo')],
    memory: ['Ver la memoria de Stell', () => settings('memoria')], permissions: ['Elegir si pregunto antes de actuar', () => settings('permisos')],
    adjuntar: ['Adjuntar un archivo', () => $('clip').click()], consola: ['Mostrar u ocultar la consola', () => consoles.toggle()],
    borrar: ['Borrar este chat, sin perder el recuerdo', () => erase(cur.id)],
    login: ['Iniciar sesión en Claude', () => consoles.run('claude auth login\r')]
  };
  const CONSOLE = { chrome: 'Conectar con Chrome', plugin: 'Complementos', hooks: 'Automatizaciones', ide: 'Conectar un editor', status: 'Estado de Claude Code', skills: 'Ver las skills', help: 'Ayuda de Claude Code' };
  for (const k in CONSOLE) own[k] = [CONSOLE[k] + ' · abre una consola', () => inConsole('/' + k)];
  const ES = { compact: 'Resumir la conversación para liberar contexto', context: 'Ver en qué se usa el contexto', usage: 'Ver cuánto uso queda', model: 'Cambiar de modelo: haiku, sonnet, opus o auto', effort: 'Cuánto piensa: /effort low, medium o high', init: 'Crear el CLAUDE.md del proyecto', 'code-review': 'Revisar los cambios del código', 'security-review': 'Revisar la seguridad del código', simplify: 'Simplificar el código', 'deep-research': 'Investigar un tema a fondo', goal: 'Fijar una meta y trabajar hasta cumplirla', loop: 'Repetir una tarea cada cierto tiempo', mcp: 'Ver los conectores', fast: 'Modo rápido', recap: 'Resumen de lo hecho', debug: 'Buscar la causa de un error', verify: 'Comprobar que un cambio funciona', agents: 'Ver los agentes', doctor: 'Revisar la instalación de Claude' };
  const HIDE = /^(_|workflow-|heapdump|claude-approvals|auto-mode|autocompact$|color$|focus$|extra-usage|import$|rename$|output-style)/;
  let theirs = keep('barra') || Object.keys(ES), hits = [], at = 0;
  const names = () => [...Object.keys(own), ...Object.keys(ES).filter(k => theirs.includes(k)), ...theirs.filter(k => !ES[k] && !own[k] && !HIDE.test(k)).sort()];
  const learn = l => { if (Array.isArray(l) && l.length) { theirs = l; keep('barra', l); } };
  async function inConsole(line) { const k = await consoles.make('claude', 'Claude'); attach.tell(`Cuando Claude termine de abrir, escribo ${line}. Pulsa Enter en la consola para usarlo.`); await new Promise(r => setTimeout(r, 4000)); if (consoles.all.has(k.id)) invoke('pty_write', { id: k.id, data: line }).catch(() => {}); }
  /** ¿El texto es un comando? Una ruta como /c/carpeta no lo es. */
  const parse = t => /^\/([a-z][\w:-]*)(?:\s+([\s\S]*))?$/i.exec(t);
  /** Atiende el comando. Devuelve 'claude' si hay que mandárselo a Claude, true si ya está y false si no es un comando. */
  function run(t) {
    const m = parse(t); if (!m) return false; const k = m[1].toLowerCase(); if (k === 'model' && /^auto/i.test(m[2] || '')) { cur.pick = { ...cur.pick, model: null }; attach.tell('Este chat vuelve a elegir el modelo solo.'); return true; } if (own[k]) { own[k][1](); return true; }
    if (!theirs.includes(m[1])) { attach.tell(`No conozco el comando /${m[1]}. Escribe / para ver la lista.`); return 'unknown'; }
    if (crew.boss() !== 'claude') { attach.tell('Ese comando solo funciona cuando dirige Claude.'); return 'unknown'; } return 'claude';
  }
  const shut = () => { $('cmds').hidden = true; hits = []; };
  function draw() {
    const m = /^\/([\w:-]*)$/.exec(input.value); if (!m || $('f').classList.contains('hear')) return shut(); const q = fold(m[1]), n = names(); hits = [...n.filter(k => k.startsWith(q)), ...n.filter(k => !k.startsWith(q) && (k.includes(q) || q.length > 2 && fold(own[k]?.[0] || ES[k] || '').includes(q)))]; at = 0; if (!hits.length) return shut();
    $('cmds').replaceChildren(...hits.map((k, i) => { const li = document.createElement('li'); li.setAttribute('role', 'option'); li.innerHTML = `<b>/${esc(k)}</b><small>${esc(own[k]?.[0] || ES[k] || 'Comando de Claude')}</small>`; li.onmousemove = () => pick(i); li.onclick = () => use(k, true); return li; })); $('cmds').hidden = false; pick(0);
  }
  function pick(i) { at = i; [...$('cmds').children].forEach((e, k) => { e.setAttribute('aria-selected', k === i); if (k === i) e.scrollIntoView({ block: 'nearest' }); }); }
  function use(k, go) { const args = /^(model|effort|goal|loop|deep-research)$/.test(k); input.value = '/' + k + (args || !go ? ' ' : ''); grow(); shut(); input.focus(); if (go && !args) $('f').requestSubmit(); }
  input.addEventListener('input', draw); input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) shut(); }, 150));
  input.addEventListener('keydown', e => {
    if ($('cmds').hidden || e.isComposing) return; const n = hits.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') pick((at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n); else if (e.key === 'Tab') use(hits[at], false); else if (e.key === 'Enter' && !e.shiftKey) use(hits[at], true); else if (e.key === 'Escape') shut(); else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);
  return { run, learn, shut };
})();
