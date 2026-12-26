// La primera vez: presentarse, elegir con quién trabaja, bajar la voz y decidir dónde guarda la memoria.
const hola = (() => {
  const box = $('hola'), body = $('holab'), say = (t, bad) => { const e = body.querySelector('.hmsg'); if (e) { e.textContent = t; e.classList.toggle('bad', !!bad); } };
  let v = {}, at = 0, timer = 0, steps = [], loading = null;
  const pill = (t, f, go) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'pill' + (go ? ' go' : ''); b.textContent = t; b.onclick = f; return b; };
  const MB = n => n >= 1000 ? (n / 1000).toFixed(1).replace('.', ',') + ' GB' : n + ' MB';

  // ---------- Pasos ----------
  const place = {
    show: () => v.suelta, title: 'Te doy un lugar fijo', html: () => `<p>Ahora estoy en una carpeta de paso. Me copio a tus programas y creo un acceso en el escritorio.</p><p class="tip">${esc(v.sitio)}</p>`,
    next: 'Instalarme', async go() { say('Copiándome. Me cierro y vuelvo a abrirme sola…'); await invoke('setup_install'); return false; }, skip: 'Seguir sin instalar'
  };
  const name = {
    title: 'Hola, soy Stell', html: () => `<p>Vivo en tu computadora: converso contigo, abro consolas, programo y reparto tareas entre varios agentes.</p><label class="field">¿Cómo quieres que te llame?<input id="h1" maxlength="40" autocomplete="off" spellcheck="false" placeholder="Tu nombre o apodo"></label>
      <div class="two"><div><b>Puedo</b><ul><li>Crear y cambiar tus proyectos</li><li>Usar la consola y tus archivos</li><li>Recordar lo que hablamos</li><li>Deshacer mis cambios en un proyecto</li></ul></div><div><b>No hago</b><ul><li>Escribir tus contraseñas</li><li>Guardar claves en la memoria</li><li>Tocar la seguridad de Windows sin preguntarte</li><li>Pagar ni publicar por mi cuenta</li></ul></div></div>`,
    ready() { const i = $('h1'); i.value = keep('trato0') || ''; i.focus(); }, async go() { const t = $('h1').value.trim(); keep('trato0', t); await invoke('voice_save', { changes: { trato: t } }); return true; }
  };
  const boss = {
    title: '¿Con quién pienso?', html: () => '<p>Necesito la cuenta de un asistente de inteligencia artificial. Inicias sesión en su página oficial; yo no veo tu contraseña.</p><ul class="who" id="h2"></ul>',
    pick: keep('jefe0') || 'claude',
    async ready() { await this.draw(); clearInterval(timer); timer = setInterval(() => this.draw(), 4000); },
    async draw() {
      const [s, a] = await Promise.all([invoke('setup_state'), invoke('agents').catch(() => [])]); if (steps[at] !== this) return; v = { ...v, ...s };
      const rows = [{ id: 'claude', name: 'Claude', note: 'Recomendado: usa todo lo que sé hacer', state: v.claude === 'missing' || !v.git ? 'none' : v.claude === 'login' ? 'login' : 'ok', install: [!v.git && 'winget install -e --id Git.Git', v.claude === 'missing' && 'winget install -e --id Anthropic.ClaudeCode'].filter(Boolean).join('; ') + '\r', login: 'claude auth login\r' },
        ...a.filter(x => /^(codex|antigravity)$/.test(x.id)).map(x => ({ id: x.id, name: x.name, note: x.id === 'codex' ? 'De OpenAI, con tu cuenta de ChatGPT' : 'De Google, con tu cuenta de Google', state: !x.installed ? 'none' : x.logged === false && !x.key ? 'login' : 'ok', install: x.install + '\r', login: x.login + '\r' }))];
      this.rows = rows; const sig = JSON.stringify([rows.map(r => r.state), this.pick]); if (sig === this.sig && $('h2')?.childElementCount) return; this.sig = sig;
      $('h2').replaceChildren(...rows.map(r => {
        const li = document.createElement('li'), b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-pressed', r.id === this.pick); b.innerHTML = `<b>${esc(r.name)}</b><small>${esc(r.note)}</small><small class="${r.state === 'ok' ? 'ok' : 'warn'}">${{ ok: 'Listo', login: 'Falta iniciar sesión', none: 'Falta instalarlo' }[r.state]}</small>`; b.onclick = () => { this.pick = r.id; keep('jefe0', r.id); this.draw(); }; li.append(b);
        if (r.id === this.pick && r.state !== 'ok') li.append(pill(r.state === 'login' ? 'Iniciar sesión' : 'Instalar', () => { say(r.state === 'login' ? 'Se abre tu navegador. Vuelve cuando termines.' : 'Sigue la instalación en la consola de abajo.'); hide(true); consoles.run(r.state === 'login' ? r.login : r.install); }, true)); return li;
      }));
    },
    async go() { const r = this.rows?.find(x => x.id === this.pick); if (r?.state !== 'ok') { say(r?.state === 'login' ? `Inicia sesión en ${r.name} para continuar.` : `Instala ${r?.name || 'uno'} para continuar.`, true); return false; } await invoke('roles_save', { roles: { ...await invoke('roles'), orquestador: this.pick } }); await crew.load(); return true; },
    skip: 'Lo hago después'
  };
  const speak = {
    show: () => !v.oido || !v.boca, title: '¿Quieres que hablemos?', html: () => `<p>Mi voz y mi oído funcionan dentro de tu computadora: el audio no sale de aquí y no gasta tokens. Los bajo una sola vez.</p>
      ${v.boca ? '' : `<label class="opt"><span>Leerte mis respuestas<small>${MB(v.bocaMB)}</small></span><input type="checkbox" role="switch" id="h3" checked></label>`}${v.oido ? '' : `<label class="opt"><span>Escucharte<small>${MB(v.oidoMB)}${v.nvidia ? ', el más preciso, con tu tarjeta NVIDIA' : ', en versión ligera para tu procesador'}</small></span><input type="checkbox" role="switch" id="h4" checked></label>`}${v.nvidia && !v.oido ? '<label class="opt"><span>Usar la versión ligera<small>200 MB. Entiende un poco menos</small></span><input type="checkbox" role="switch" id="h5"></label>' : ''}<div class="hbar" hidden><i></i></div>`,
    next: 'Descargar', async go() {
      const ear = !!$('h4')?.checked, mouth = !!$('h3')?.checked; if (!ear && !mouth) return true; const bar = body.querySelector('.hbar'); bar.hidden = false; lock(true); say('Descargando…');
      loading = await T.event.listen('preparar', e => { const [a, b] = e.payload; bar.firstChild.style.width = `${a / b * 100}%`; say(`${MB(Math.round(a / 1e6))} de ${MB(Math.round(b / 1e6))}`); });
      try { await invoke('setup_voice', { ear, mouth, light: !!$('h5')?.checked }); return true; } catch (x) { say(String(x), true); return false; } finally { loading?.(); loading = null; lock(false); }
    }, skip: 'Solo escribir por ahora'
  };
  const care = {
    title: '¿Cuánta libertad me das?', html: () => '<div class="cards" id="h6"><button type="button" value="todo"><b>Trabajar sin interrumpirte</b><small>Solo pregunto antes de algo que pueda dañar tu computadora.</small></button><button type="button" value="preguntar"><b>Preguntarte siempre</b><small>Te muestro cada acción y espero tu sí.</small></button></div><p class="tip">Antes de cambiar un proyecto guardo cómo estaba, y puedes volver atrás. Me abro como administradora, por eso Windows te pide permiso al iniciarme.</p>',
    ready() { const now = () => keep('permisos') || 'todo', d = () => [...$('h6').children].forEach(b => b.setAttribute('aria-pressed', b.value === now())); $('h6').querySelectorAll('button').forEach(b => { b.onclick = () => { keep('permisos', b.value); d(); }; }); d(); }, async go() { return true; }
  };
  const keepIt = {
    title: '¿Dónde guardo mis recuerdos?', html: () => `<p>Siempre los guardo en esta computadora. Si quieres, también en un repositorio <b>privado</b> tuyo de GitHub, para recuperarlos en otra.</p><label class="field">Enlace del repositorio, si ya tienes uno<input id="h7" autocomplete="off" spellcheck="false" placeholder="https://github.com/tu-usuario/stell-memoria"></label><div class="row"></div>
      <p class="tip">Memoria, documentos y cada proyecto van en repositorios distintos. GitHub recomienda no pasar de 1 GB en cada uno y no acepta archivos de más de 100 MB. Te aviso a los 800 MB para pasar a uno nuevo.</p>`,
    ready() { body.querySelector('.row').append(pill('Crear uno en GitHub', () => invoke('backup_new', { name: 'stell-memoria' }))); },
    next: 'Conectar', async go() { const url = $('h7').value.trim(); if (!url) { say('Pega el enlace, o elige «Solo en esta computadora».', true); return false; } lock(true); say('Conectando. Si GitHub te pide entrar, hazlo en la ventana que se abre…'); try { await invoke('backup_connect', { url }); return true; } catch (x) { say(String(x), true); return false; } finally { lock(false); } },
    skip: 'Solo en esta computadora'
  };
  const ALL = [place, name, boss, speak, care, keepIt];

  // ---------- Ventana ----------
  const lock = on => box.querySelectorAll('.hfoot button').forEach(b => { b.disabled = on && !b.dataset.stop; });
  /** Se aparta mientras hace falta la consola. */
  function hide(on) { box.hidden = on; $('holav').hidden = !on; }
  $('holav').onclick = () => hide(false);
  function draw() {
    clearInterval(timer); const s = steps[at]; body.innerHTML = `<h2>${esc(s.title)}</h2>${s.html()}<p class="hmsg" role="status"></p>`; $('holan').textContent = `Paso ${at + 1} de ${steps.length}`;
    const f = $('holaf'), run = async skip => { const b = f.querySelector('.go'); if (b.disabled) return; b.disabled = true; try { if (skip || await s.go()) await step(); } catch (x) { say(String(x), true); } finally { b.disabled = false; } };
    f.replaceChildren(...(at ? [pill('Atrás', () => { invoke('setup_stop'); at--; draw(); })] : []), Object.assign(document.createElement('span'), { className: 'gap' }), ...(s.skip ? [pill(s.skip, () => { invoke('setup_stop'); run(true); })] : []), pill(s.next || 'Continuar', () => run(false), true)); s.ready?.();
  }
  async function step() { if (at < steps.length - 1) { at++; draw(); } else await finish(); }
  async function finish() { clearInterval(timer); await invoke('setup_done'); keep('bienvenida', true); body.innerHTML = '<h2>Todo listo</h2><p>Me reinicio un segundo con tu configuración…</p>'; $('holaf').replaceChildren(); setTimeout(() => location.reload(), 1200); }
  body.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); $('holaf').querySelector('.go')?.click(); } });
  async function open() { v = await invoke('setup_state'); steps = ALL.filter(s => !s.show || s.show()); at = 0; box.hidden = false; $('holav').hidden = true; draw(); }
  /** Solo sale sola si esta computadora no tenía memoria de Stell. */
  async function start() { const s = await invoke('setup_state').catch(() => ({})); if (s.nueva || s.suelta && !keep('bienvenida')) await open(); }
  return { open, start };
})();
