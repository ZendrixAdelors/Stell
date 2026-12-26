// Cuida tu trabajo: vigila las copias en GitHub y guarda un punto de regreso antes de cada cambio.
const cuidado = (() => {
  // ---------- Copias ----------
  const MIN = 6e4, DAY = 864e5;
  const SAY = {
    internet: ['No llego a GitHub. Tus cambios están guardados aquí y los subiré cuando vuelva.', 'no llego a GitHub hace rato. Tus cambios están guardados en esta computadora y los subiré apenas vuelva.'],
    cuenta: ['GitHub no aceptó tu cuenta. Vuelve a iniciar sesión para seguir copiando tu memoria.', 'GitHub falló. Revisa tu cuenta: necesito que vuelvas a iniciar sesión.'],
    repo: ['No encuentro el repositorio de tu memoria. Revisa que exista y que tu cuenta tenga permiso.', 'GitHub falló. No encuentro el repositorio de la memoria; revisa tu cuenta.'],
    publico: ['El repositorio de tu memoria está público. Dejé de copiar hasta que lo pongas privado.', 'el repositorio de la memoria está público. Dejé de copiar hasta que lo pongas en privado.'],
    otro: ['No pude copiar tu memoria a GitHub.', 'no pude copiar la memoria a GitHub. Dale una mirada cuando puedas.'],
    claude: ['Tu sesión de Claude se cerró. Sin ella no puedo responderte.', 'tu sesión de Claude se cerró. Entra de nuevo para que pueda responderte.'],
    vieja: ['Tu memoria lleva más de un día sin copiarse a GitHub.', 'la memoria lleva más de un día sin copiarse a GitHub. Revísalo, por favor.']
  };
  let trouble = null, next = 0, fails = 0, busy = null, told = {}, last = keep('copiaBien') || 0, proved = keep('copiaProbada') || 0;
  /** En pantalla siempre; por voz, una vez y luego cada seis horas mientras siga. */
  function warn(kind, detail) {
    const [text, voice] = SAY[kind], e = $('alerta'); e.innerHTML = `${esc(text)}<div class="row"><button class="pill go">Revisar</button><button class="pill">Reintentar</button></div>`; e.title = detail || ''; e.hidden = false;
    const [a, b] = e.querySelectorAll('button'); a.onclick = () => kind === 'claude' ? status() : settings('respaldo'); b.onclick = () => kind === 'claude' ? health() : copy(true);
    if (Date.now() - (told[kind] || 0) > 6 * 36e5) { told[kind] = Date.now(); voz.alert(voice); }
  }
  const calm = () => { $('alerta').hidden = true; };
  /** Copia ahora. Si falla, busca la causa, avisa y vuelve a intentar sola. */
  function copy(byHand = false) { return busy ||= run(byHand).finally(() => { busy = null; }); }
  async function run(byHand) {
    if (byHand) $('hls').textContent = 'Comprobando…';
    try {
      await invoke('backup_sync'); const was = trouble; last = Date.now(); keep('copiaBien', last); trouble = null; fails = 0; next = 0;
      if (was) { calm(); if (told[was.kind]) voz.alert('GitHub volvió a funcionar y ya guardé todo.'); told = {}; attach.tell('GitHub volvió a funcionar y ya guardé todo.'); }
      showCopy();
    } catch (x) {
      const h = await invoke('backup_health', { error: String(x) }).catch(() => ({ cause: 'otro' })), kind = h.cause || 'otro'; fails++; trouble = { kind, error: String(x), since: trouble?.kind === kind ? trouble.since : Date.now() };
      next = Date.now() + Math.min(10, 2 ** (fails - 1)) * MIN; showCopy('No pude copiar. ' + SAY[kind][0]);
      // Un corte breve de internet no merece interrumpirte.
      if (byHand || kind !== 'internet' && (kind !== 'otro' || fails > 1) || Date.now() - trouble.since > 30 * MIN) warn(kind, trouble.error);
    }
    if (byHand || !$('p-respaldo').hidden) show();
  }
  async function health() { const s = await invoke('claude_status').catch(() => 'ok'); if (s === 'login') warn('claude'); else if (!trouble) calm(); return s; }
  const when = t => t ? new Date(t).toLocaleString('es', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : 'nunca';
  async function show() {
    const h = await invoke('backup_health', { error: trouble?.error || null }).catch(() => ({}));
    $('hls').textContent = [h.claude === 'ok' ? 'Claude: sesión iniciada' : h.claude === 'login' ? 'Claude: falta iniciar sesión' : 'Claude: sin instalar', !h.url ? 'GitHub: memoria sin conectar. Está solo en esta computadora' : h.cause ? 'GitHub: ' + SAY[h.cause][0] : `GitHub: funciona${h.account ? ` con ${h.account}` : ''}`, ...(h.url ? [`Última copia: ${when(last)}`, proved ? `Última prueba de recuperación: ${when(proved)}` : 'Aún sin prueba de recuperación'] : [])].join('\n');
  }
  $('hls').style.whiteSpace = 'pre-line';
  /** Una vez al día baja la copia y comprueba que se pueda leer. */
  async function prove() { try { const n = await invoke('backup_prove'); proved = Date.now(); keep('copiaProbada', proved); return n; } catch (x) { if (!trouble) { trouble = { kind: 'otro', error: String(x), since: Date.now() }; warn('otro', String(x)); } } }
  $('hlgo').onclick = async () => { if (!(await invoke('backup_state').catch(() => ({}))).url) return show(); await copy(true); if (!trouble) { $('hls').textContent = 'Bajando la copia para comprobar que se pueda recuperar…'; await prove(); } show(); };
  let hour = 0;
  async function beat() {
    if (Date.now() - hour > 36e5) { hour = Date.now(); health(); }
    if (!(await invoke('backup_state').catch(() => ({}))).url || Date.now() < next) return; const dirty = index.some(x => x.updated > last);
    if (trouble || dirty && Date.now() - last > 5 * MIN || Date.now() - last > 6 * 36e5) await copy();
    if (!trouble && Date.now() - proved > DAY) await prove();
    if (trouble && last && Date.now() - last > DAY) warn('vieja', trouble.error);
  }
  /** Al abrir sube lo pendiente y luego revisa cada minuto. */
  async function start() { setInterval(beat, MIN); if ((await invoke('backup_state').catch(() => ({}))).url) copy(); }

  // ---------- Riesgos ----------
  const home = c => c.p === 'general' ? '' : list.find(p => p.id === c.p)?.path || '', plainPath = s => String(s || '').replace(/\\+/g, '/').replace(/(^|[\s"'=(])\/([a-z])\//gi, '$1$2:/').toLowerCase();
  const roots = () => list.filter(p => p.id !== 'general').map(p => p.path);
  const risk = (c, r) => riesgo.check(r.tool_name, r.input, home(c), [...roots().filter(x => x !== home(c)), ...(room?.documentos || []).map(d => d.path)]);

  // ---------- Puntos de regreso ----------
  const owner = file => { const f = plainPath(file); return list.filter(p => p.id !== 'general' && (f + '/').startsWith(plainPath(p.path).replace(/\/$/, '') + '/')).sort((a, b) => b.path.length - a.path.length)[0]; };
  /** Antes de una acción que cambia archivos guarda cómo estaba todo, una vez por pedido tuyo. */
  async function before(c, r) {
    if (!/^(Edit|Write|NotebookEdit|Bash|PowerShell)$/.test(r.tool_name)) return; const t = c.turn ||= { points: new Map, files: new Map }, why = [...c.past].reverse().find(x => x[0] === 'me')?.[1] || 'Cambio';
    const file = r.input?.file_path || r.input?.notebook_path, ps = new Set;
    if (file) { const p = owner(file); if (p) ps.add(p.id); else { const k = plainPath(file); if (!t.files.has(k) && !/stell_memoria|\/appdata\/local\/temp\//.test(k)) t.files.set(k, invoke('file_keep', { path: file }).catch(() => null)); await t.files.get(k); } }
    else { const cmd = plainPath(r.input?.command); if (c.p !== 'general') ps.add(c.p); list.forEach(p => { if (p.id !== 'general' && cmd.includes(plainPath(p.path))) ps.add(p.id); }); }
    await Promise.all([...ps].map(id => { if (!t.points.has(id)) t.points.set(id, invoke('point_save', { id, why: why.slice(0, 100) }).catch(x => { attach.tell(`No pude guardar un punto de regreso: ${x}.`); return null; })); return t.points.get(id); }));
  }
  /** Al terminar muestra qué cambió y pide tu visto bueno. */
  async function after(c) {
    const t = c.turn; if (!t || t.done) return; const got = [];
    for (const [id, p] of t.points) { const point = await p; if (!point) continue; const l = await invoke('point_diff', { id, point }).catch(() => []); if (l.length) got.push({ id, point, l, name: list.find(x => x.id === id)?.name || id }); }
    const loose = (await Promise.all(t.files.values())).filter(Boolean); if (c.turn !== t || t.done || c.gone || !got.length && !loose.length) return;
    t.card?.remove(); const n = got.reduce((k, g) => k + g.l.length, 0) + loose.length, KIND = { A: '+', M: '~', D: '−' };
    const e = t.card = add(c, 'ask did', `<b>${n === 1 ? 'Cambió 1 archivo' : `Cambiaron ${n} archivos`}${got.length ? ' en ' + esc(got.map(g => g.name).join(' y ')) : ''}</b><ul hidden>${[...got.flatMap(g => g.l.map(([k, f]) => `<li>${KIND[k] || '~'} ${esc(f)}</li>`)), ...loose.map(f => `<li>${f.copy ? '~' : '+'} ${esc(f.from)}</li>`)].slice(0, 200).join('')}</ul><div class="row"><button class="pill go">Quedó bien</button><button class="pill">Volver a como estaba</button><button class="pill">Ver archivos</button></div>`);
    const [ok, back, see] = e.querySelectorAll('button'), end = x => { t.done = true; e.querySelector('.row').outerHTML = `<small>${esc(x)}</small>`; };
    see.onclick = () => { const u = e.querySelector('ul'); u.hidden = !u.hidden; see.textContent = u.hidden ? 'Ver archivos' : 'Ocultar archivos'; };
    t.accept = async () => {
      ok.disabled = back.disabled = true; const v = await invoke('repos_state').catch(() => null), up = got.filter(g => v?.proyectos.find(p => p.id === g.id)?.url), bad = []; if (up.length) ok.textContent = 'Subiendo…';
      for (const g of up) try { await invoke('project_push', { id: g.id }); } catch (x) { bad.push(`${g.name}: ${x}`); }
      end(bad.length ? `Aprobado, pero no pude subirlo. ${bad.join('. ')}` : up.length ? 'Aprobado y subido a GitHub.' : 'Aprobado.');
    };
    t.undo = async () => {
      if (c.mode !== 'rest' || [...c.agents.values()].some(a => !a.done)) return attach.tell('Espera a que termine o pulsa Detener.'); ok.disabled = back.disabled = true;
      try { for (const g of got) await invoke('point_back', { id: g.id, point: g.point }); for (const f of loose) await invoke('file_back', { from: f.from, copy: f.copy }); end('Listo, todo volvió a como estaba.'); note(c, 'z', '(Deshice esos cambios: los archivos volvieron a como estaban.)'); c.clean = true; if (c.up) rest(c); return true; }
      catch (x) { ok.disabled = back.disabled = false; attach.tell('No pude volver del todo: ' + x); }
    };
    ok.onclick = t.accept; back.onclick = t.undo; c.log.scrollTop = 1e7;
  }
  /** «Quedó bien» y «vuelve como estaba» se atienden aquí mismo, sin gastar tokens. */
  function word(c, v, voice) {
    const t = c.turn, p = fold(v).replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim(); if (t?.card && !t.done && c.mode === 'rest' && p.length < 60) {
      const yes = /^(si |ok |vale |listo )?(quedo bien|apruebo|aprobado|apruebalo|lo apruebo|esta aprobado)( gracias)?$/.test(p), no = /^(no )?(vuelve|regresa|dejalo|deja todo|ponlo|vuelvelo)( todo)?( a)? como estaba$|^(deshaz|deshacer|revierte)( todo| eso| los cambios| el cambio| lo que hiciste)?$/.test(p);
      if (yes || no) { say(c, v); (yes ? t.accept() : t.undo()).then(() => { if (voice) { voz.feed(yes ? 'Perfecto, queda aprobado.\n' : 'Listo, todo volvió a como estaba.\n'); voz.end(); } }); return true; }
    }
    c.turn = null; return false;
  }
  /** Puntos anteriores de un proyecto, en Configuración. */
  async function points(li, p) {
    const old = li.querySelector('.pts'); if (old) { old.remove(); li.classList.remove('open'); return; } const l = await invoke('point_list', { id: p.id }).catch(() => []), u = document.createElement('ul'); u.className = 'pts'; li.classList.add('open'); li.append(u);
    if (!l.length) { u.textContent = 'Todavía no hay puntos de regreso.'; return; }
    u.append(...l.map(x => { const i = document.createElement('li'), b = document.createElement('button'); i.innerHTML = `<span><b>${esc(x.why)}</b><small>${esc(when(x.at))}</small></span>`; b.type = 'button'; b.className = 'pill'; b.textContent = 'Volver aquí'; b.onclick = async () => { if (b.dataset.sure) { b.disabled = true; try { const n = await invoke('point_back', { id: p.id, point: x.id }); b.textContent = `Listo, ${n} archivos`; } catch (e) { b.textContent = 'No pude'; b.title = String(e); } } else { b.dataset.sure = 1; b.textContent = '¿Seguro?'; } }; i.append(b); return i; }));
  }
  return { copy, show, start, risk, before, after, word, points, trouble: () => trouble };
})();
