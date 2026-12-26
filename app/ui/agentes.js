// Agentes de otras marcas. Las claves se envían cifrar y no se pueden volver a ver.
const crew = (() => {
  let items = [], roles = keep('orquesta') || { orquestador: 'claude', sin: [] };
  const LEVEL = { sub: 'Suborquestador, para lo pesado', agente: 'Agente, para lo normal', apoyo: 'Apoyo, cuando no queda otro' };
  const boss = () => items.length && !items.some(a => a.id === roles.orquestador && a.installed) ? 'claude' : roles.orquestador;
  const status = a => a.id === 'local' ? a.installed ? ['ok', 'Listo, sin cuota ni internet'] : ['', 'Falta el motor o el modelo'] : !a.installed ? ['', 'Sin instalar'] : a.key ? ['ok', 'Con API key guardada'] : a.logged ? ['ok', 'Sesión iniciada'] : a.logged === false ? ['warn', 'Falta iniciar sesión o una API key'] : ['ok', 'Instalado'];
  const pill = (t, f, cls = '') => { const b = document.createElement('button'); b.className = 'pill ' + cls; b.textContent = t; b.onclick = f; return b; };
  async function load() { [items, roles] = await Promise.all([invoke('agents').catch(() => []), invoke('roles').catch(() => roles)]); keep('orquesta', roles); draw(); side(); return items; }
  const say = (li, t) => { li.querySelector('.msg').textContent = t; };
  /** Guarda quién dirige y quiénes ayudan; las conversaciones se reabren con el cambio. */
  async function assign(o) {
    roles = { ...roles, ...o }; keep('orquesta', roles); try { await invoke('roles_save', { roles }); } catch (x) { $('am').textContent = x; }
    chats.forEach(c => { c.renew = true; if (c.up && c.mode === 'rest') { c.up = false; invoke('claude_rest', { chat: c.id }); } }); draw(); side();
  }
  $('boss').onchange = () => assign({ orquestador: $('boss').value });
  function draw() {
    const opt = (v, t) => { const e = document.createElement('option'); e.value = v; e.textContent = t; e.selected = v === boss(); return e; };
    $('boss').replaceChildren(opt('claude', 'Claude'), ...items.filter(a => a.installed && a.id !== 'local').map(a => opt(a.id, a.name))); $('use').hidden = boss() !== 'claude'; $('bossn').hidden = boss() === 'claude';
    $('agl').replaceChildren(...items.map(a => {
      const li = document.createElement('li'), [c, t] = status(a); li.className = 'ag'; li.innerHTML = `<div class="agh"><b>${esc(a.name)}</b><small class="${c}">${t}</small></div>${a.installed && a.id !== boss() ? '<label class="opt"><span>Usar como subagente<small>Quien dirige puede encargarle tareas</small></span><input type="checkbox" role="switch"></label><label class="opt"><span>Nivel</span><select class="lv"></select></label>' : ''}<div class="row"></div><form class="kf" hidden><input type="password" aria-label="API key de ${esc(a.name)}" placeholder="Pega aquí tu API key" autocomplete="off" spellcheck="false"><button class="pill go">Guardar</button></form><small class="msg" role="status"></small>`;
      const row = li.querySelector('.row'), f = li.querySelector('form'), i = f.querySelector('input');
      const sub = li.querySelector('[role=switch]'); if (sub) { sub.checked = !roles.sin.includes(a.id); sub.onchange = () => assign({ sin: sub.checked ? roles.sin.filter(x => x !== a.id) : [...roles.sin, a.id] }); }
      const lv = li.querySelector('.lv'); if (lv) { lv.replaceChildren(...Object.entries(LEVEL).map(([k, t]) => { const e = document.createElement('option'); e.value = k; e.textContent = t; e.selected = k === a.level; return e; })); lv.onchange = () => { a.level = lv.value; assign({ niveles: { ...roles.niveles, [a.id]: lv.value } }); }; }
      if (a.id === 'local') { const g = document.createElement('form'); g.className = 'kf'; g.innerHTML = `<input aria-label="Carpeta de modelos" spellcheck="false"><button class="pill go">Usar carpeta</button>`; g.firstChild.value = a.folder; g.onsubmit = async e => { e.preventDefault(); await assign({ modelos: g.firstChild.value.trim() }); load(); }; row.before(g); if (!a.installed) say(li, 'Pon ahí llama-server.exe y un modelo .gguf'); return li; }
      if (!a.installed && a.install) row.append(pill('Instalar', () => { settings(false); consoles.run(a.install); }));
      if (a.installed) row.append(pill('Abrir', () => { settings(false); consoles.make(a.id, a.name); }));
      if (a.installed && a.logged === false && !a.key) row.append(pill('Iniciar sesión', () => { settings(false); consoles.run(a.login + '\r'); }));
      if (a.env) row.append(pill(a.key ? 'Cambiar API key' : 'Usar API key', () => { f.hidden = !f.hidden; if (!f.hidden) i.focus(); }));
      if (a.key) row.append(pill('Borrar API key', async () => { try { await invoke('agent_key', { id: a.id, key: '' }); load(); } catch (x) { say(li, x); } }));
      if (a.own) row.append(pill('Quitar', async () => { try { await invoke('agent_remove', { id: a.id }); load(); } catch (x) { say(li, x); } }));
      f.onsubmit = async e => { e.preventDefault(); const key = i.value; i.value = ''; if (!key.trim()) return; try { await invoke('agent_key', { id: a.id, key }); await load(); } catch (x) { say(li, x); } };
      return li;
    }));
  }
  $('af').onsubmit = async e => { e.preventDefault(); try { await invoke('agent_add', { name: $('a1').value, command: $('a2').value, env: $('a3').value }); $('a1').value = $('a2').value = $('a3').value = ''; $('am').textContent = 'Agregado. Ahora puedes guardar su API key.'; load(); } catch (x) { $('am').textContent = x; } };
  return { load, boss, has: id => items.some(a => a.id === id && a.installed), name: id => items.find(a => a.id === id)?.name || (id === 'claude' ? 'Claude' : id) };
})();
