// Voz: escuchar, entender y hablar. Todo ocurre en esta computadora.
const voz = (() => {
  let cfg = {}, editing = false; const hush = 'Escríbele a Stell', sleep = ms => new Promise(r => setTimeout(r, ms));
  // El trato aparece solo de vez en cuando, para que no suene repetitivo.
  let turn = 0; const called = () => (cfg.trato || '').trim(), fill = (t, always) => t.replace(/,?\s*\{trato\}/g, called() && (always || turn++ % 4 === 3) ? ', ' + called() : '');
  let lastly = ''; const any = a => { const o = a.filter(x => x !== lastly); return lastly = o[Math.floor(Math.random() * o.length)] || a[0]; }, fail = x => { drop(); add(cur, 'err', esc(x?.message || x)); };

  // ---------- Hablar: una frase tras otra, preparando la siguiente mientras suena la actual ----------
  const synth = window.speechSynthesis, spanish = () => synth.getVoices().filter(v => /^es/i.test(v.lang));
  let own = {}, play = null, q = [], gen = 0, busy = false, src = null, open = false, said = '', raw = '', spent = 0, wake = null;
  function prepare(raw) {
    const text = decir.text(raw, own);
    const v = spanish().find(v => v.name.includes(cfg.voz)); if (v) return Promise.resolve({ text, v });
    return invoke('say', { text }).then(b => { play ||= new AudioContext({ latencyHint: 'playback' }); return play.decodeAudioData(b); }).catch(() => ({ text, v: spanish()[0] }));
  }
  function sound(s) {
    return new Promise(ok => {
      if (s.v !== undefined || s.text) { const u = new SpeechSynthesisUtterance(s.text); u.voice = s.v || null; u.lang = s.v?.lang || 'es-ES'; u.rate = 1.08; u.onend = u.onerror = ok; src = { stop() { synth.cancel(); ok(); } }; return synth.speak(u); }
      play.resume(); const n = play.createBufferSource(); n.buffer = s; n.connect(play.destination); n.onended = ok; src = n; n.start();
    });
  }
  async function run() {
    const me = gen; busy = true; let next = null; glow('talk');
    while (me === gen) {
      if (!next && !q.length) { if (!open) break; await new Promise(r => { wake = r; setTimeout(r, 400); }); continue; }
      const text = next?.text ?? q[0], ready = next?.p ?? prepare(q.shift()); next = null; if (q.length) { const t = q.shift(); next = { text: t, p: prepare(t) }; }
      const s = await ready; if (me !== gen) return;
      // Si estás hablando, espera a que termines.
      for (let i = 0; i < 40 && me === gen && seg && !seg.skip && !seg.done && total - seg.last < 7; i++) await sleep(100); if (me !== gen) return;
      said = (said + ' ' + text).slice(-1200); await sound(s);
    }
    if (me !== gen) return; busy = false; src = null; calm(); if (cfg.siempre_activo && cfg.seguir_conversacion && !seg && follow >= 0) { follow = total + 80; isle(); }
  }
  const calm = () => glow(seg && seg.kind !== 'guard' ? 'hear' : '');
  const push = t => { t = t.replace(/\s+/g, ' ').trim(); if (!/[\p{L}\d]/u.test(decir.text(t))) return; q.push(t); wake?.(); if (!busy) run(); };
  function speak(t) { quiet(); said = ''; push(t); }
  function quiet() { gen++; q = []; raw = ''; open = false; wake?.(); const was = busy; busy = false; try { src?.stop(); } catch { /* ya terminó */ } src = null; if (was) calm(); return was; }
  /** Va leyendo la respuesta mientras Claude la escribe. */
  function feed(t) {
    if (!cfg.leer_respuestas || !open) return; raw += t;
    if ((raw.match(/```/g) || []).length % 2) return; const [list, tail] = decir.cut(raw); raw = tail;
    for (const x of list) { if (spent > 700) { if (spent < 1e6) { spent = 1e6; push('El resto está en pantalla.'); } continue; } spent += x.length; push(x); }
  }
  function beep() { play ||= new AudioContext({ latencyHint: 'playback' }); play.resume(); const o = play.createOscillator(), g = play.createGain(), t = play.currentTime; o.frequency.setValueAtTime(660, t); o.frequency.setValueAtTime(990, t + .07); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.1, t + .015); g.gain.exponentialRampToValueAtTime(.0001, t + .2); o.connect(g).connect(play.destination); o.start(t); o.stop(t + .21); }

  // ---------- Micrófono: el motor de la ventana quita el eco y el ruido, y sube la voz baja ----------
  let heard = '', mic = null, opening = null, tape = [], total = 0, floor = .002, streak = 0, seg = null, follow = 0, shut = 0;
  const from = () => total - tape.length;
  function hearing() {
    clearTimeout(shut); if (mic) return Promise.resolve();
    return opening ||= (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
        const ac = new AudioContext({ sampleRate: 16000 }); await ac.audioWorklet.addModule('oreja.js'); await ac.resume();
        const node = new AudioWorkletNode(ac, 'oreja', { numberOfOutputs: 0 }); node.port.onmessage = e => frame(e.data); ac.createMediaStreamSource(stream).connect(node);
        mic = { stream, ac }; stream.getTracks()[0].onended = () => { close(); if (cfg.siempre_activo) setTimeout(() => hearing().catch(() => {}), 3000); };
      } catch (e) { throw e.name === 'NotAllowedError' ? 'Windows no me deja usar el micrófono. Actívalo en Configuración, Privacidad, Micrófono.' : e.name === 'NotFoundError' ? 'No encuentro ningún micrófono.' : 'No pude abrir el micrófono: ' + e.message; } finally { opening = null; }
    })();
  }
  function close() { if (!mic) return; mic.stream.getTracks().forEach(t => t.stop()); mic.ac.close(); mic = null; tape = []; }
  /** Suelta el micrófono y la memoria cuando ya no hacen falta. */
  function rest() { clearTimeout(shut); if (cfg.siempre_activo) return; shut = setTimeout(() => { if (seg || busy) return rest(); close(); shut = setTimeout(() => { port = null; invoke('voice_rest'); }, 12e4); }, 1e4); }

  // ---------- Reconocimiento ----------
  let port = null, line = Promise.resolve();
  const ear = () => port ||= invoke('ear_start').then(async p => { await ask(p, new Float32Array(8000)).catch(() => {}); return p; }).catch(e => { port = null; throw e; });
  // Palabras que conviene reconocer: vocabulario de voz.json y nombres de tus proyectos.
  const hint = () => `Hola, Stell. ¿Cómo está todo? Hablamos de ${[...(cfg.vocabulario || ['framework', 'backend', 'commit', 'tokens', 'PowerShell', 'Codex', 'Antigravity']), ...list.filter(p => p.id !== 'general').map(p => p.name)].slice(0, 30).join(', ')}.`;
  async function ask(p, pcm) {
    // Un segundo de casi silencio a cada lado evita que invente palabras; el volumen se iguala.
    let top = 0; for (const v of pcm) top = Math.max(top, Math.abs(v)); const k = Math.min(40, .6 / (top || 1)), n = pcm.length + 32000, b = new DataView(new ArrayBuffer(44 + n * 2));
    [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']].forEach(([o, s]) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt())));
    b.setUint32(4, 36 + n * 2, true); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 16000, true); b.setUint32(28, 32000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); b.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const j = i - 16000, v = j >= 0 && j < pcm.length ? pcm[j] * k : (Math.random() - .5) * .0006; b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true); }
    const f = new FormData(); f.append('file', new Blob([b], { type: 'audio/wav' }), 'a.wav'); f.append('response_format', 'json'); f.append('temperature', '0'); f.append('prompt', hint()); f.append('audio_ctx', String(Math.min(1500, Math.ceil(n / 320) + 400)));
    const r = await fetch(`http://127.0.0.1:${p}/inference`, { method: 'POST', body: f, signal: AbortSignal.timeout(60000) }); return oido.tidy((await r.json()).text || '');
  }
  function hear(a, b) {
    a = Math.max(0, a - from()); const s = tape.slice(a, b - from()), pcm = new Float32Array(s.length * 1600); s.forEach((x, i) => pcm.set(x, i * 1600));
    const job = line.then(async () => { const p = await ear(); try { return await ask(p, pcm); } catch { port = null; return ask(await ear(), pcm); } }); line = job.catch(() => {}); return job;
  }

  // ---------- Seguir la voz ----------
  function frame(x) {
    let e = 0; for (const v of x) e += v * v; const level = Math.sqrt(e / x.length); tape.push(x); total++;
    const loud = level > Math.max(.0025, floor * 2.6); floor = level < floor ? floor * .7 + level * .3 : Math.min(.02, floor * 1.006 + .000002); streak = loud ? streak + 1 : 0;
    const keep = seg ? total - seg.from : 8; if (tape.length > Math.min(3000, keep)) tape.splice(0, tape.length - Math.min(3000, keep));
    if (seg && loud) { seg.last = total; seg.voiced++; }
    if (seg && seg.kind !== 'guard') { meter(level); return capture(); }
    if (!cfg.siempre_activo) return;
    if (!seg) { if (streak >= 2) { seg = { kind: 'guard', from: Math.max(from(), total - 7), last: total, voiced: 2, soft: !busy && total < follow }; if (seg.soft) follow = total + 80; } else if (follow > 0 && total === follow) { follow = 0; isle(); } return; }
    const still = total - seg.last;
    if (seg.skip) { if (still >= 6) seg = null; }
    else if (!seg.wait && (still >= 5 || total - seg.from >= 28) && seg.last !== seg.tried) { if (seg.voiced < 3 && still >= 5) seg = null; else guard(seg); }
    else if (!seg.wait && still >= 15) seg = null;
  }
  const meter = v => { const l = Math.min(1, v * 9); ring.level(l); $('mic').style.setProperty('--lv', l.toFixed(2)); };
  /** ¿Me llamaste? Se decide con el comienzo de la frase, y ese mismo audio sirve para el pedido completo. */
  async function guard(s) {
    s.wait = true; s.tried = s.last; let t; try { t = await hear(s.from, total); } catch (x) { seg = null; cfg.siempre_activo = $('v1').checked = false; close(); return fail(x); }
    heard = t; s.wait = false; if (seg !== s) return; const n = oido.name(t, cfg.palabras || [], cfg.saludos || []);
    if (busy && oido.echo(t, said) && !n.hit) { s.skip = true; return; }
    if (n.hit || busy && oido.stop(t) && !oido.plain(said).includes(oido.plain(t)) || s.soft && !busy && t && !(s.voiced < 9 && oido.ghost(t))) { s.kind = 'catch'; s.seen = 0; s.named = n.hit; s.soft = s.soft && !n.hit; quiet(); begin(); if (!s.soft) beep(); return; }
    if (!n.hello) s.skip = true;
  }
  function begin() { follow = 0; before = input.value; input.value = ''; input.placeholder = 'Te escucho…'; $('f').classList.add('hear'); glow('hear'); }
  let before = '';
  function drop() { if ($('f').classList.contains('hear')) { $('f').classList.remove('hear'); input.value = before; before = ''; input.placeholder = hush; grow(); } seg = null; held = false; if (aura === 'hear') glow(''); meter(0); rest(); }
  const order = (s, t) => { const n = oido.name(t, cfg.palabras || [], cfg.saludos || []); return n.hit ? n.rest : t; };
  async function capture() {
    const s = seg, still = total - s.last; if (busy) { s.last = total; if (s.hint) { s.from = s.seen = total; s.text = ''; } return; }
    if (s.kind === 'hold') { if (s.end && total >= s.end) finish(s); }
    else if (still >= (s.hint ? 80 : Math.max(10, (cfg.espera_segundos || 3) * 10)) || total - s.from >= 2900) return finish(s);
    // Texto en vivo: se actualiza cada vez que hay voz nueva.
    if (!s.wait && !s.done && s.last !== s.seen && total - (s.at || s.from) >= 18) {
      s.wait = true; const last = s.last; s.at = total; let t = ''; try { t = await hear(s.from, total); } catch { /* se intenta al final */ } s.wait = false; if (seg !== s || s.done) return;
      s.seen = last; s.text = t; const o = order(s, t); input.value = o; grow();
      if (s.kind === 'catch' && !o && !s.hint && total - s.last >= 8) { s.hint = true; push(fill(any(cfg.saludo_al_llamarlo || ['Dime.', 'Aquí estoy, ¿qué necesitas?', 'Te escucho{trato}.', '¿Sí? Cuéntame.', 'Dígame{trato}.']))); } else if (o) s.hint = false;
    }
  }
  async function finish(s) {
    if (s.done) return; s.done = true; let t = s.text || '';
    if (s.voiced < 2 && s.kind === 'hold') t = ''; else if (s.seen !== s.last || !s.text) try { $('now').textContent = 'Entendiendo'; t = await hear(s.from, Math.min(total, s.last + 5)); } catch (x) { return fail(x); }
    if (seg !== s) return; const o = order(s, t); drop();
    if (!o) { if (!s.hint && !s.soft) speak(fill('No te escuché bien{trato}.')); return; }
    if (oido.stop(o)) { if (cur.mode !== 'rest' && cur.mode !== 'ask') $('stop').click(); follow = cfg.siempre_activo ? total + 80 : 0; return; }
    // «Ok, listo» sin pregunta de por medio es un cierre: no hace falta gastar tokens.
    if (s.soft && !/\?\s*$/.test(said) && oido.closing(o)) { follow = -1; return speak(fill(any(cfg.cierres || ['Genial. Aquí estoy si me necesitas.', 'Perfecto, me avisas cualquier cosa.', '¡Listo! ¿Qué más hacemos?', 'Bien{trato}, quedo atenta.']))); }
    talkTo(cur, o, true, s.soft); if (cfg.leer_respuestas) { said = ''; spent = 0; if (!s.soft) push(fill(any(cfg.respuestas || ['Ya voy con eso.']))); open = true; if (!busy) run(); }
  }

  // ---------- Mantener presionado ----------
  let timer = 0, held = false, byKey = false;
  async function down(key) {
    if (held) return; quiet(); if (seg) drop(); held = true; byKey = key; begin(); input.placeholder = 'Un momento…'; ear().catch(fail);
    try { await hearing(); } catch (x) { return fail(x); } if (!held) return drop();
    input.placeholder = 'Te escucho…'; seg = { kind: 'hold', from: Math.max(from(), total - 5), last: total, voiced: 0, seen: total };
  }
  function up() { if (!held) return; held = false; if (seg?.kind === 'hold') seg.end = total + 3; else drop(); }
  input.addEventListener('keydown', e => {
    if (e.code !== 'Space' || e.ctrlKey || e.altKey || e.shiftKey) return; if (e.repeat || held) return e.preventDefault();
    const v = input.value, a = input.selectionStart, b = input.selectionEnd; clearTimeout(timer); timer = setTimeout(() => { input.value = v; input.setSelectionRange(a, b); down(true); }, 320);
  });
  input.addEventListener('keydown', e => { if (e.code !== 'Space') clearTimeout(timer); });
  addEventListener('keyup', e => { if (e.code === 'Space') { clearTimeout(timer); if (byKey) up(); } });
  addEventListener('blur', () => { clearTimeout(timer); up(); });
  $('mic').onpointerdown = e => { $('mic').setPointerCapture(e.pointerId); down(false); }; $('mic').onpointerup = $('mic').onpointercancel = up;
  $('mic').onkeydown = e => { if ((e.code === 'Space' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); down(true); } }; $('mic').onkeyup = e => { if (e.key === 'Enter') up(); };
  addEventListener('keydown', e => { if (e.key === 'Escape') { quiet(); follow = 0; if (seg && seg.kind !== 'guard') drop(); } });

  // ---------- Ajustes ----------
  const store = o => { Object.assign(cfg, o); return invoke('voice_save', { changes: o }).catch(fail); };
  async function always(on) { if (on) { try { await hearing(); await ear(); } catch (x) { cfg.siempre_activo = $('v1').checked = false; fail(x); } } else { if (seg?.kind === 'guard') seg = null; follow = 0; rest(); } }
  $('v1').onchange = () => { const on = $('v1').checked; store({ siempre_activo: on }); always(on); };
  $('v2').onchange = () => store({ leer_respuestas: $('v2').checked });
  $('v7').onchange = () => store({ seguir_conversacion: $('v7').checked });
  $('v8').oninput = () => { $('v8n').textContent = $('v8').value.replace('.', ',') + ' s'; }; $('v8').onchange = () => store({ espera_segundos: +$('v8').value });
  $('v3').onchange = async () => { await store({ trato: $('v3').value.trim() }); chats.forEach(c => { c.renew = true; if (c.up && c.mode === 'rest') { c.up = false; invoke('claude_rest', { chat: c.id }); } }); };
  const test = () => { follow = -1; speak(fill('Hola{trato}. Así sueno cuando conversamos. ¿Vemos ese framework?', true)); rest(); };
  $('v4').onchange = () => { store({ voz: $('v4').value }); test(); }; $('v5').onclick = test; $('v6').onclick = () => { editing = true; invoke('voice_edit'); };
  const names = () => { const o = (v, t) => { const e = document.createElement('option'); e.value = v; e.textContent = t; e.selected = v === cfg.voz; return e; }; $('v4').replaceChildren(o('Natural', 'Natural'), ...spanish().map(v => { const n = v.name.replace(/^Microsoft /, '').replace(/ - .*| Desktop.*/, ''); return o(n, n + ' (Windows)'); })); };
  synth.onvoiceschanged = names;
  async function load() {
    try { cfg = await invoke('voice_config'); } catch (x) { return add(cur || chat('general'), 'err', esc(x)); }
    own = Object.fromEntries(Object.entries(cfg.pronunciacion || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
    $('v1').checked = !!cfg.siempre_activo; $('v2').checked = !!cfg.leer_respuestas; $('v7').checked = !!cfg.seguir_conversacion; $('v8').value = cfg.espera_segundos || 3; $('v8').oninput(); $('v3').value = cfg.trato || ''; names(); always(!!cfg.siempre_activo);
  }
  addEventListener('focus', () => { if (editing) { editing = false; load(); } }); load();
  return {
    feed, end: () => { feed('\n'); open = false; wake?.(); if (follow < 0) follow = 0; }, quiet, waiting: () => follow > total,
    /** Avisa algo importante aunque no estén conversando. */
    alert: t => { if (cfg.leer_respuestas !== false) push((called() ? called().replace(/^./, x => x.toUpperCase()) + ', ' : '') + t); },
    need: () => { invoke('show_main'); if (cfg.leer_respuestas) push(fill('Necesito tu permiso{trato}. Está en pantalla.')); },
    frame, state: () => ({ seg, busy, follow, total, said, heard, q: q.length, floor, mic: !!mic })
  };
})();
