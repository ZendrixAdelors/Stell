const $ = i => document.getElementById(i), T = window.__TAURI__, { invoke, Channel } = T.core;
const win = T.window.getCurrentWindow();
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- Varios chats por proyecto, guardados en la memoria de Stell ----------
let cur = null, list = [], index = []; const chats = new Map;
const keep = (k, v) => v === undefined ? JSON.parse(localStorage.getItem(k) || 'null') : localStorage.setItem(k, JSON.stringify(v));
const uid = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
/** Prepara un chat en pantalla. `id` es del chat y `p` del proyecto. */
function chat(d) {
  let c = chats.get(d.id); if (c) return c;
  const log = document.createElement('div'), crew = document.createElement('div');
  log.className = 'log'; log.tabIndex = 0; log.setAttribute('aria-live', 'polite'); log.hidden = true; $('logs').append(log);
  crew.className = 'crew'; crew.hidden = true; crew.style.display = 'none'; $('crews').append(crew);
  c = { id: d.id, p: d.project, title: d.title || '', named: !!d.named, created: d.created || Date.now(), updated: d.updated || Date.now(), past: d.past || [], info: { model: d.info?.model }, mine: [], log, crew, live: null, raw: '', asks: [], calls: new Map, agents: new Map, mode: 'rest', who: '', draft: '', session: keep('enlace') !== false && d.info?.sid || null, clean: true, memAt: Date.now() };
  c.mem = c.past.length - (index.find(x => x.id === c.id)?.pending || 0); chats.set(c.id, c);
  c.past.slice(-80).forEach(([k, t]) => k === 'me' ? say(c, t, false) : (c.live = null, text(c, t), c.live = null));
  return c;
}
// Guarda lo hablado (no las salidas de comandos) en C:\Stell_Memoria\chats.
function save(c) { clearTimeout(c.sv); c.sv = setTimeout(() => saveNow(c), 300); }
async function saveNow(c) {
  clearTimeout(c.sv); if (!c.past.length || c.gone) return;
  const d = { id: c.id, project: c.p, title: c.title || 'Chat nuevo', named: c.named, created: c.created, updated: c.updated, past: c.past.map(([k, t]) => [k, t.slice(0, 20000)]), info: { model: c.info.model || null, sid: c.session } };
  const row = { id: c.id, project: c.p, title: d.title, updated: c.updated }; index = [row, ...index.filter(x => x.id !== c.id)].sort((a, b) => b.updated - a.updated); side();
  try { await invoke('chat_save', { chat: d }); c.bad = false; } catch (x) { if (!c.bad) add(c, 'err', 'No pude guardar este chat: ' + esc(x)); c.bad = true; }
}
const note = (c, k, t) => { c.past.push([k, t]); c.updated = Date.now(); if (!c.title && k === 'me') c.title = t.replace(/\s+/g, ' ').trim().slice(0, 48); save(c); };
function forget(c) { c.gone = true; clearTimeout(c.sv); c.asks.slice().forEach(a => a.drop()); invoke('claude_rest', { chat: c.id }); invoke('crew_stop', { chat: c.id }); clearAgents(c); c.log.remove(); c.crew.remove(); chats.delete(c.id); }

// ---------- Memoria comprimida: otro agente resume en paralelo lo hablado ----------
const EVERY = 6e4; let filing = 0; const jobs = new Set;
const track = f => { const p = f.finally(() => jobs.delete(p)); jobs.add(p); return p; };
/** Un chat que empieza espera el resumen en curso, para no arrancar con recuerdos viejos. */
const settled = () => jobs.size ? Promise.race([Promise.allSettled([...jobs]), new Promise(r => setTimeout(r, 15000))]) : Promise.resolve();
const today = () => new Date().toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });
const recall = c => track(resume(c));
async function resume(c) {
  if (c.rem || c.gone || c.mode !== 'rest' || c.past.length <= c.mem) return; c.rem = true; c.memAt = Date.now(); filing++; side(); await saveNow(c);
  try { const r = await invoke('remember', { project: c.p, id: c.id, agent: crew.boss(), today: today() }); c.mem = r.done; c.memErr = ''; if (r.title && !c.named) { c.title = r.title; c.named = true; await saveNow(c); } }
  catch (x) { c.memErr = String(x); }
  c.rem = false; filing--; side(); if (!$('p-memoria').hidden) showMemory();
}
// Cada minuto, solo si se habló algo nuevo.
setInterval(() => chats.forEach(c => { if (!c.rem && c.mode === 'rest' && c.past.length > c.mem && Date.now() - Math.max(c.memAt, c.free || 0) > (c.memErr ? 5 * EVERY : EVERY)) recall(c); }), 1e4);
// Lo que quedó sin resumir al cerrar Stell se resume al volver.
async function catchUp() { for (const x of index.filter(x => x.pending > 0).slice(0, 5)) { if (chats.has(x.id)) { await recall(chats.get(x.id)); continue; } filing++; side(); try { await track(invoke('remember', { project: x.project, id: x.id, agent: crew.boss(), today: today() })); x.pending = 0; } catch { /* se intenta la próxima vez */ } filing--; side(); } }
/** Al empezar solo viaja la memoria comprimida y esto: los últimos mensajes, en unos 480 tokens como mucho. */
function recent(c, past) {
  let out = [], room = 820; for (const [k, t] of past.slice(-6).reverse()) { const who = k === 'me' ? 'Usuario: ' : 'Tú: ', x = t.replace(/\s+/g, ' ').trim(), y = x.length > 320 ? x.slice(0, 220) + ' … ' + x.slice(-90) : x; if (y.length + who.length > room) break; room -= y.length + who.length; out.unshift(who + y); }
  return out.length ? `[Lo último de este chat. Completo en chats/${c.p}/${c.id}.json]\n${out.join('\n')}\n` : '';
}
async function showMemory() {
  const v = await invoke('memory_view', { project: cur.p }).catch(x => ({ text: String(x) })), p = list.find(x => x.id === cur.p)?.name;
  $('memt').textContent = v.text.replace(/^## .*\n/, '').replace(/^### /gm, ''); $('memn').textContent = `${p}: ${(v.tokens || 0).toLocaleString('es')} de ${(v.limit || 1500).toLocaleString('es')} tokens`; $('memb').style.setProperty('--v', (v.tokens || 0) / (v.limit || 1500));
  $('mems').textContent = filing ? 'Comprimiendo lo hablado…' : cur.memErr ? cur.memErr + '. Lo intento de nuevo en unos minutos.' : v.at ? 'Actualizada ' + new Date(v.at).toLocaleString('es', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : 'Todavía no hay resumen de este proyecto.'; $('memgo').disabled = !!filing || cur.past.length <= cur.mem;
}

// ---------- Estado ----------
const NAMES = { think: 'Trabajando', talk: 'Respondiendo', ask: 'Necesita tu permiso' };
let shown = '';
function mode(c, m) {
  if (m !== 'rest' && c.mode === 'rest') { c.t0 = Date.now(); c.now = ''; } if (m === 'rest') c.free = Date.now();
  c.mode = m; const all = [...chats.values()].map(x => x.mode), top = ['ask', 'talk', 'think'].find(x => all.includes(x)) || 'rest';
  if (top !== shown) { shown = top; glow(); }
  if (c === cur) face(); side(); isle();
}
// Lo que hace la voz manda sobre el estado de Claude: escuchando o hablando.
let aura = '';
function glow(a = aura) { aura = a; const m = aura || shown || 'rest'; ring.set(m); T.event.emitTo('orb', 'mode', m); isle(); }
T.event.listen('orb-ready', () => glow());
function face() { // todo lo que depende del proyecto abierto
  $('stop').hidden = cur.mode === 'rest'; $('hero').hidden = !!cur.log.childElementCount; $('crews').hidden = cur.crew.hidden; usage();
}

// ---------- Barra superior: qué está pasando en cualquier proyecto ----------
const span = t => { const s = Math.floor((Date.now() - t) / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
let beatIsle = 0;
function isle() {
  const on = [...chats.values()].filter(c => c.mode !== 'rest'), ask = on.find(c => c.mode === 'ask'), c = ask || on.find(x => x === cur) || on[0], name = c && c !== cur ? (c.p === cur.p ? c.title : list.find(p => p.id === c.p)?.name) + ': ' : '';
  if (aura === 'hear') { $('isle').className = 'hear'; $('now').textContent = 'Te escucho'; $('clock').textContent = ''; return; }
  if (!c && typeof voz !== 'undefined' && voz.waiting()) { $('isle').className = 'hear'; $('now').textContent = 'Puedes seguir hablando'; $('clock').textContent = ''; return; }
  $('isle').className = ask ? 'ask' : c ? 'busy' : '';
  const t = (ask ? name + 'necesita tu permiso' : c ? name + (c.mode === 'talk' ? 'respondiendo' : c.now || 'pensando') + (on.length > 1 ? ` y ${on.length - 1} más` : '') : 'listo').replace(/^./, x => x.toUpperCase());
  if ($('now').textContent !== t) $('now').textContent = t;
  $('clock').textContent = c ? span(c.t0) : new Date().toLocaleString('es', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  clearTimeout(beatIsle); beatIsle = setTimeout(isle, c ? 1000 : 60000 - Date.now() % 60000 + 50);
}

// ---------- Uso de Claude: datos que entrega Claude Code, sin gastar tokens ----------
let plan = keep('plan') || {};
const nice = m => (m || '').replace(/^claude-/, '').replace(/-(\d+)-(\d+).*$/, ' $1.$2').replace(/-(\d+)$/, ' $1').replace(/^./, x => x.toUpperCase());
const miles = n => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + ' M' : Math.round(n / 1000) + ' mil';
function left(id, pct, note, more) {
  const e = $(id), i = e.querySelector('i'), has = pct !== undefined && pct !== null && !isNaN(pct); if (has) pct = Math.max(0, Math.min(100, pct));
  e.querySelector('b').textContent = has ? `queda ${Math.round(pct)} %` : 'sin datos'; e.querySelector('span').innerHTML = `${e.querySelector('span').firstChild.textContent}${note ? `<small>${esc(note)}</small>` : ''}`;
  i.style.setProperty('--v', has ? pct / 100 : 0); i.setAttribute('aria-valuenow', Math.round(pct || 0)); e.style.setProperty('--l', has && pct <= 10 ? 'var(--err)' : has && pct <= 25 ? 'var(--warn)' : ''); e.title = more || '';
}
function usage() {
  if (!cur) return; const i = cur.info, w = i.room;
  $('model').textContent = nice(i.model);
  left('uctx', w ? 100 - i.ctx / w * 100 : null, i.ctx ? miles(i.ctx) : '', w ? `${miles(i.ctx)} de ${miles(w)} tokens usados en esta conversación. Al llenarse, Claude la resume y sigue.` : 'Aparece después del primer mensaje');
  for (const [id, k, day] of [['u5h', 'five_hour', false], ['u7d', 'seven_day', true]]) {
    const x = plan[k], at = x && x.at ? new Date(x.at) : null, over = at && at < Date.now();
    $(id).hidden = plan.none === true;
    left(id, x ? over ? 100 : 100 - x.used : null, at && !over ? 'hasta ' + at.toLocaleString('es', day ? { weekday: 'short' } : { hour: '2-digit', minute: '2-digit' }) : '', at && !over ? `Se renueva ${at.toLocaleString('es', { weekday: 'long', hour: '2-digit', minute: '2-digit' })}` : '');
  }
}
let asked = 0;
async function askUsage(c) { asked = Date.now(); if (!c.up && linked() && c.past.length) await connect(c); if (!c.up) c.peek = 2; ['get_usage', 'get_context_usage'].forEach(k => send(c, { type: 'control_request', request_id: k, request: { subtype: k } }).catch(() => {})); }
function gotUsage(c, r) {
  if (c.peek && !--c.peek && c.mode === 'rest') { c.up = false; invoke('claude_rest', { chat: c.id }); }
  const d = r.response; if (r.subtype !== 'success' || !d) return;
  if (r.request_id === 'get_usage') {
    plan = { none: d.rate_limits_available === false };
    for (const k of ['five_hour', 'seven_day']) { const x = d.rate_limits?.[k]; if (x) plan[k] = { used: x.utilization_precise ?? x.utilization, at: x.resets_at }; }
    keep('plan', plan);
  } else if (r.request_id === 'get_context_usage') {
    const free = (d.categories || []).find(x => x.kind === 'free')?.tokens; c.info.ctx = d.totalTokens; c.info.room = free !== undefined ? d.totalTokens + free : d.maxTokens; if (d.model) c.info.model = d.model; save(c);
  }
  usage();
}
// Una conversación sin uso durante cinco minutos se cierra para liberar memoria; al escribir, sigue donde quedó.
setInterval(() => chats.forEach(c => { if (c.up && !(c === cur && linked()) && c.mode === 'rest' && Date.now() - (c.free || 0) > 3e5 && ![...c.agents.values()].some(a => !a.done)) { c.up = false; invoke('claude_rest', { chat: c.id }); } }), 3e4);

// Tras una hora sin uso, el chat sigue desde la memoria comprimida: releerlo entero gastaría mucho más.
setInterval(() => chats.forEach(c => { if (c.session && c.talked && c.mode === 'rest' && Date.now() - (c.free || 0) > 36e5 && c.past.length <= c.mem) { c.clean = true; c.talked = false; c.info.ctx = 0; rest(c).then(() => { if (c === cur) { usage(); connect(c); } }); } }), 6e4);

// ---------- Conversación ----------
const low = c => c.log.scrollHeight - c.log.scrollTop - c.log.clientHeight < 60;
function add(c, cls, html = '') {
  const end = low(c), e = document.createElement(cls === 'cmd' ? 'details' : 'div');
  e.className = cls === 'z' && c.who !== 'z' ? 'z first' : cls; if (cls === 'me' || cls === 'z') c.who = cls;
  e.innerHTML = html; c.log.append(e); if (end) c.log.scrollTop = 1e7; if (c === cur) $('hero').hidden = true; return e;
}
function say(c, t, store = true) { c.live = null; attach.show(add(c, 'me'), t); c.log.scrollTop = 1e7; if (store) note(c, 'me', t); }
const md = s => esc(s).split(/```[^\n]*\n?/).map((p, i) => i % 2 ? `<pre>${color.html(plain(p.replace(/\n$/, '')))}</pre>` : p.replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/^#{1,4} (.+)$/gm, '<b>$1</b>')).join('');
const plain = s => s.replace(/&(lt|gt|quot|amp);/g, (_, k) => ({ lt: '<', gt: '>', quot: '"', amp: '&' }[k]));
const brief = (name, i = {}) => i.command || (i.file_path ? `${{ Read: 'leer', Edit: 'editar', Write: 'escribir' }[name] || name} ${i.file_path}` : i.pattern ? `buscar ${i.pattern}` : i.url || i.query || i.description || name);
const flat = c => typeof c === 'string' ? c : (c || []).map(x => x.text || '').join('\n');
let n = 0;
function text(c, s) { if (!c.live) { c.live = add(c, 'z'); c.raw = ''; } c.raw += s; const end = low(c); c.live.innerHTML = md(c.raw); if (end) c.log.scrollTop = 1e7; }
// ---------- Los mismos chats en la aplicación de Claude ----------
const linked = () => keep('enlace') !== false && crew.boss() === 'claude';
/** Deja el chat abierto a la vista en Claude, para poder seguirlo desde ahí o desde el celular. */
async function connect(c) {
  if (!linked() || c.up || !c.past.length || c.mode !== 'rest') return; await settled(); if (c !== cur || c.up || c.gone || c.mode !== 'rest') return;
  c.peek = 0; c.recent = recent(c, c.past); await send(c, { type: 'control_request', request_id: 'get_context_usage', request: { subtype: 'get_context_usage' } }).catch(() => {});
}
/** Cierra el proceso del chat para que el próximo empiece al día. */
async function rest(c) { c.up = false; c.peek = 0; c.peeking = false; await invoke('claude_rest', { chat: c.id }); }
const typed = m => { const b = m.message?.content, t = typeof b === 'string' ? b : Array.isArray(b) && !b.some(x => x.type === 'tool_result') ? b.filter(x => x.type === 'text').map(x => x.text).join('\n') : ''; return m.isMeta || m.isSynthetic ? '' : t.trim(); };
/** Un mensaje escrito en la aplicación de Claude aparece también aquí. */
function heard(c, m) {
  const t = typed(m); if (!t || /^(<|\/clear\b|\[Request interrupted)/.test(t)) return; const i = c.mine.indexOf(t); if (i >= 0) return c.mine.splice(0, i + 1);
  c.voice = false; c.soft = false; c.talked = true; c.turn = null; say(c, t); if (c.mode === 'rest') mode(c, 'think');
}
/** Primero se enlaza, después se limpia y al final va el mensaje: Claude rechaza el enlace si se limpia a la vez. */
function send(c, o) {
  if (o.type === 'user') { c.mine = [...c.mine, typed(o)].slice(-20); c.talked = true; }
  if (c.up) return (c.gate || Promise.resolve()).then(() => line(c, o));
  c.up = true; c.peeking = !!c.peek; const clean = !c.peeking && !!c.session && c.clean, link = !c.peeking && linked() && c.past.length > 0; c.skip = false; if (!clean && !link) { c.gate = null; return line(c, o); }
  return (c.gate = (async () => {
    if (link) { const ok = new Promise(r => { c.onlink = r; setTimeout(r, 8000); }); await line(c, { type: 'control_request', request_id: 'enlace', request: { subtype: 'remote_control', enabled: true, name: c.title || 'Stell' } }, clean); if (clean) await ok; }
    if (clean) { c.skip = true; if (o.type !== 'user') c.talked = false; await line(c, { type: 'user', message: { role: 'user', content: '/clear' } }, clean); }
  })()).then(() => line(c, o));
}
function line(c, o, clean = false) { c.free = c.free || Date.now(); const renew = !!c.renew; c.renew = false; return invoke('claude_send', { project: c.p, chat: c.id, line: JSON.stringify(o), resume: c.peeking ? null : c.session || null, renew, clean, recent: c.recent || '', full: keep('completo') === true, model: c.using || null, effort: c.pick?.effort || null }); }

// ---------- Agentes: un panel por cada uno ----------
// Seis colores que se distinguen entre sí; el nombre siempre acompaña al color.
const HUES = ['#3987e5', '#199e70', '#d95926', '#9085e9', '#c98500', '#d55181'];
const ROLES = [[/back|servidor|api|datos/i, 0], [/front|interfaz/i, 1], [/segur|devops|infra/i, 2], [/qa|calidad|revis/i, 3], [/test|prueb/i, 4], [/diseñ|design|ux|ui\b/i, 5]];
function hue(c, role) { const used = [...c.agents.values()].map(a => a.color), want = HUES[(ROLES.find(([x]) => x.test(role)) || [])[1]]; return want && !used.includes(want) ? want : HUES.find(h => !used.includes(h)) || '#8b97c9'; }
let tick = 0;
function grid(c = cur) {
  if (!c) return; const e = c.crew, t = [...e.children], k = t.length, w = e.clientWidth || innerWidth * .5; if (!k) return;
  const cols = k < 2 || w < 420 ? 1 : k === 2 && w < 700 ? 1 : k < 5 || w < 760 ? 2 : 3, rem = k % cols, u = cols === 3 ? 6 : cols;
  e.style.gridTemplateColumns = `repeat(${u},minmax(0,1fr))`;
  t.forEach((x, i) => x.style.gridColumn = 'span ' + (i >= k - rem ? u / rem : u / cols));
}
const clock = a => { const s = Math.floor((Date.now() - a.t0) / 1000); a.time.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const beat = () => { let busy = false; chats.forEach(c => c.agents.forEach(a => { if (!a.done) { busy = true; clock(a); } })); if (!busy) { clearInterval(tick); tick = 0; } };
function big(c, a, on = !a.e.classList.contains('big')) { c.agents.forEach(x => { x.e.classList.remove('big'); x.btn.textContent = 'Ampliar'; }); a.e.classList.toggle('big', on); c.crew.classList.toggle('one', on); a.btn.textContent = on ? 'Volver' : 'Ampliar'; }
function agent(c, id, i) {
  if (![...c.agents.values()].some(a => !a.done)) clearAgents(c);
  const e = document.createElement('article'), [name, ...rest] = (i.description || i.subagent_type || 'Agente').split(':'), role = name.trim(), task = rest.join(':').trim() || i.subagent_type || '';
  e.className = 'glass tile';
  e.innerHTML = `<header><h2>${esc(role)}</h2><button>Ampliar</button></header><p>${esc(task)}</p><ol></ol><footer><span>Empezando</span><span>0:00</span></footer>`;
  const [st, time] = e.querySelectorAll('footer span'), a = { e, role, task, color: hue(c, role), ol: e.querySelector('ol'), btn: e.querySelector('button'), st, time, t0: Date.now(), steps: new Map, done: false };
  e.style.setProperty('--c', a.color); a.btn.onclick = () => big(c, a);
  c.agents.set(id, a); c.crew.hidden = false; c.crew.append(e); if (c === cur) face(); glass.add(e); grid(c); side();
  if (!tick) tick = setInterval(beat, 1000);
}
/** Plan en equipo: abre un panel por tarea y muestra en qué va cada una. */
function squad(c, id, o) {
  if (o[1] !== 'equipo') return false; let p; try { p = JSON.parse(o[2].slice(o[2].indexOf('{'), o[2].lastIndexOf('}') + 1)); } catch { return false; }
  if (!Array.isArray(p.tareas) || !p.tareas.length) return false; const ids = new Map;
  for (const t of p.tareas) { const k = `${id}/${t.nombre}`; agent(c, k, { description: `${[t.nombre, t.rol].filter(Boolean).join(' · ').replace(/:/g, ' ')}: ${t.hace || ''}` }); ids.set(t.nombre, k); for (const f of t.archivos || []) { const li = document.createElement('li'); li.textContent = li.title = f; c.agents.get(k)?.ol.append(li); } }
  const see = async () => { const s = await invoke('team_state').catch(() => null); for (const [n, k] of ids) { const a = c.agents.get(k), x = s?.[n]; if (!a || a.done || !x) continue; if (/^Terminado|^Pendiente/.test(x)) { agentDone(a, x[0] === 'T'); a.st.textContent = x; } else a.st.textContent = a.now = x; } side(); const q = c.squads.get(id); if (q?.away && [...ids.values()].every(k => c.agents.get(k)?.done !== false)) { clearInterval(q.timer); c.squads.delete(id); } };
  (c.squads ||= new Map).set(id, { ids, timer: setInterval(see, 1500) }); return true;
}
function squadDone(c, id, said) {
  const q = c.squads.get(id); if (/running in background|background with ID/i.test(said)) { q.away = true; return; } // sigue trabajando; los paneles se actualizan solos
  clearInterval(q.timer); c.squads.delete(id);
  for (const [n, k] of q.ids) { const a = c.agents.get(k); if (!a) continue; const who = new RegExp(`\\[(.{1,40}) terminó «${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}»\\]`).exec(said); agentDone(a, !!who); a.st.textContent = who ? `Terminado por ${who[1]}` : 'Pendiente'; }
}
function agentStep(a, b) {
  if (b.type === 'tool_use') { const li = document.createElement('li'); li.textContent = li.title = a.now = brief(b.name, b.input); a.ol.append(li); a.ol.scrollTop = 1e7; a.steps.set(b.id, li); }
  else if (b.type === 'tool_result') a.steps.get(b.tool_use_id)?.classList.add('d');
  const k = a.ol.querySelectorAll('.d').length; a.st.textContent = `${k} ${k === 1 ? 'paso listo' : 'pasos listos'}`; side();
}
function agentDone(a, ok = true) { if (a.done) return; clock(a); a.done = true; a.e.classList.toggle('ok', ok); a.st.textContent = ok ? 'Terminado' : 'Detenido'; if (ok) a.ol.querySelectorAll('li').forEach(l => l.classList.add('d')); side(); }
function clearAgents(c) { c.agents.forEach(a => { glass.remove(a.e); a.e.remove(); }); c.agents.clear(); c.crew.hidden = true; c.crew.classList.remove('one'); if (c === cur) face(); side(); }

// ---------- Columna: proyectos y agentes ----------
const FOLDER = '<span class="fold" aria-hidden="true"><svg viewBox="0 0 18 18"><path class="a" d="M2 5a2 2 0 0 1 2-2h2.600c.5 0 1 .2 1.400.6L9.200 5H14a2 2 0 0 1 2 2v4H2z"/><path class="b" d="M2 8.500A1.500 1.500 0 0 1 3.500 7h11A1.500 1.500 0 0 1 16 8.500V13a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/></svg></span>';
const item = (tag, cls, icon, name, sub) => { const e = document.createElement(tag); e.className = 'it ' + cls; e.innerHTML = `${icon}<span><b>${esc(name)}</b><small>${esc(sub)}</small></span>`; return e; };
let sq = 0; const side = () => { if (!sq) sq = requestAnimationFrame(() => { sq = 0; drawAgents(); drawStates(); drawChats(); }); };
function drawAgents() {
  if (!cur) return; const ul = document.createDocumentFragment(), row = e => { const li = document.createElement('li'); li.append(e); ul.append(li); };
  row(item('div', cur.mode === 'ask' ? 'ask' : cur.mode === 'rest' ? '' : 'busy', '<span class="av boss"></span>', 'Stell', cur.mode === 'ask' ? NAMES.ask : (crew.boss() === 'claude' ? 'Orquestadora · ' : `Con ${crew.name(crew.boss())} · `) + (NAMES[cur.mode] || 'Disponible')));
  cur.agents.forEach(a => {
    if (a.done) return; // aquí solo se ven los que están trabajando
    const e = item('button', a.done ? 'done' : 'busy', `<span class="av">${esc(a.role[0] || 'A')}</span>`, a.role, a.done ? a.st.textContent : a.now || a.task || 'Empezando');
    e.style.setProperty('--c', a.color); e.title = a.task; e.onclick = () => big(cur, a); row(e);
  });
  consoles.all.forEach(k => { if (k.kind === 'powershell' || k.state === 'idle') return; const e = item('button', k.state === 'busy' ? 'busy' : k.state === 'ready' ? 'ask' : '', `<span class="av">${esc(k.name[0])}</span>`, k.name, 'Consola · ' + consoles.STATE[k.state]); e.style.setProperty('--c', '#8b97c9'); e.onclick = () => consoles.pick(k); row(e); });
  if (filing) { const e = item('div', 'busy', '<span class="av">M</span>', 'Memory', 'Creando la memoria de Stell'); e.style.setProperty('--c', '#8b97c9'); row(e); }
  const old = $('alist'), at = [...old.querySelectorAll('button')].indexOf(document.activeElement); old.replaceChildren(ul); if (at >= 0) old.querySelectorAll('button')[at]?.focus();
}
function drawStates() {
  $('plist').querySelectorAll('.it').forEach(e => {
    const all = [...chats.values()].filter(c => c.p === e.dataset.id && c.mode !== 'rest'), c = all.find(x => x.mode === 'ask') || all[0], k = all.reduce((n, x) => n + [...x.agents.values()].filter(a => !a.done).length, 0), busy = !!c;
    e.classList.toggle('ask', !!busy && c.mode === 'ask'); e.classList.toggle('busy', !!busy && c.mode !== 'ask'); e.setAttribute('aria-current', !!cur && e.dataset.id === cur.p);
    e.querySelector('small').textContent = busy ? NAMES[c.mode] + (k && c.mode !== 'ask' ? ` · ${k} ${k === 1 ? 'agente' : 'agentes'}` : '') : e.title;
  });
}
function drawProjects() {
  $('plist').replaceChildren(...list.map(p => {
    const li = document.createElement('li'), e = item('button', '', FOLDER, p.name, p.path); e.dataset.id = p.id; e.title = p.path; e.onclick = () => open(p.id); li.append(e);
    if (p.id !== 'general') {
      const d = document.createElement('button'); d.className = 'del'; d.textContent = '×'; d.setAttribute('aria-label', `Quitar ${p.name} de la lista`); d.title = 'Quitar de la lista. La carpeta no se borra.';
      const calm = () => { d.className = 'del'; d.textContent = '×'; };
      d.onblur = d.onmouseleave = calm;
      d.onclick = async () => {
        if (!d.classList.contains('sure')) { d.className = 'del sure'; d.textContent = 'Quitar'; return; }
        try { await invoke('project_remove', { id: p.id }); } catch (x) { return add(cur, 'err', esc(x)); }
        list = await invoke('projects'); const mine = cur.p === p.id; if (mine) await open('general'); [...chats.values()].filter(c => c.p === p.id).forEach(forget); drawProjects(); side();
      };
      li.append(d);
    }
    return li;
  })); drawStates();
}
const BIN = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2.500 4h9M5.500 4V2.500h3V4M3.700 4l.6 7.500h5.400l.6-7.500M6 6.300v3M8 6.300v3"/></svg>';
/** Borra un chat y conserva su recuerdo: antes de irse, Memory guarda lo que faltaba. */
async function erase(id) {
  const c = chats.get(id); if (c && c.mode !== 'rest') return attach.tell('Ese chat está trabajando. Detenlo antes de borrarlo.');
  if (c) await saveNow(c); const x = index.find(y => y.id === id); if (!x) { if (c === cur) attach.tell('Este chat todavía está vacío.'); return; }
  const left = c ? c.past.length > c.mem : x.pending > 0; index = index.filter(y => y !== x);
  if (c) { c.mem = c.past.length; c.gone = true; if (c === cur) await open(x.project); forget(c); } side();
  if (left) { filing++; side(); try { await track(invoke('remember', { project: x.project, id, agent: crew.boss(), today: today() })); } catch { attach.tell('Borré el chat, pero Memory no pudo guardar lo último que se habló.'); } filing--; }
  try { await invoke('chat_remove', { project: x.project, id }); } catch (e) { index = await invoke('chat_list').catch(() => index); attach.tell('No pude borrar el chat: ' + e); } side();
}
function drawChats() {
  if (!cur) return; const mine = index.filter(x => x.project === cur.p), rows = mine.some(x => x.id === cur.id) ? mine : [{ id: cur.id, project: cur.p, title: 'Chat nuevo' }, ...mine];
  const old = $('clist'), key = document.activeElement?.closest?.('#clist') && document.activeElement.dataset.k; if (old.querySelector('.sure')) return;
  old.replaceChildren(...rows.map(x => {
    const li = document.createElement('li'), c = chats.get(x.id), busy = c && c.mode !== 'rest', b = document.createElement('button');
    b.className = 'ch' + (busy ? c.mode === 'ask' ? ' ask' : ' busy' : ''); b.dataset.k = x.id; b.title = x.title; b.setAttribute('aria-current', x.id === cur.id); b.innerHTML = `<b>${esc(x.title)}</b><small>${busy ? { ask: 'Permiso', talk: 'Responde', think: 'Trabaja' }[c.mode] : ago(x.updated)}</small>`; b.onclick = () => open(x.project, x.id); li.append(b);
    if (x.updated) {
      const d = document.createElement('button'); d.className = 'del'; d.dataset.k = 'x' + x.id; d.innerHTML = BIN; d.setAttribute('aria-label', `Borrar el chat ${x.title}`); d.title = 'Borrar el chat. Lo que recuerdo de él se queda.';
      d.className = 'del bin'; d.onblur = d.onmouseleave = () => { d.className = 'del bin'; d.innerHTML = BIN; };
      d.onclick = () => { if (!d.classList.contains('sure')) { d.className = 'del bin sure'; d.textContent = 'Borrar'; return; } d.className = 'del bin'; erase(x.id); };
      li.append(d);
    }
    return li;
  })); if (key) old.querySelector(`[data-k="${key}"]`)?.focus();
}
const ago = t => { if (!t) return ''; const m = (Date.now() - t) / 6e4, d = new Date(t); return m < 1 ? 'ahora' : m < 60 ? Math.floor(m) + ' min' : d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('es', { day: 'numeric', month: 'short' }); };
let going = 0;
/** Abre un proyecto en su último chat, o en el que se indique. `null` empieza uno nuevo. */
async function open(id, which) {
  const me = ++going, p = list.find(x => x.id === id) || list[0], h = new Date().getHours(), last = keep('ultimo') || {}, has = i => index.some(x => x.id === i && x.project === p.id);
  const want = which !== undefined ? which : has(last[p.id]) ? last[p.id] : index.find(x => x.project === p.id)?.id;
  let d = null; if (want && !chats.has(want)) try { d = await invoke('chat_load', { project: p.id, id: want }); } catch (x) { if (cur) return add(cur, 'err', esc(x)); }
  if (me !== going) return; const c = chats.get(want) || chat(d || { id: uid(), project: p.id });
  if (cur && cur !== c) { cur.draft = input.value; cur.log.hidden = true; cur.crew.style.display = 'none'; const old = cur; if (!old.past.length && old.mode === 'rest') forget(old); else if (old.past.length > old.mem) recall(old); }
  cur = c; c.log.hidden = false; c.crew.style.display = ''; keep('open', p.id); keep('ultimo', { ...last, [p.id]: c.id });
  input.value = c.draft; grow(); attach.draw(); slash.shut(); $('hi').textContent = h < 6 || h > 19 ? 'Buenas noches' : h < 13 ? 'Buenos días' : 'Buenas tardes'; $('where').textContent = p.id === 'general' ? '¿En qué trabajamos?' : `¿Qué hacemos en ${p.name}?`;
  $('ideas').replaceChildren(...(p.id === 'general' ? [...(keep('respaldo') ? [] : ['/respaldo']), '¿Qué recuerdas de mis proyectos?', 'Revisa cómo está mi computadora', 'Ayúdame a ordenar una carpeta'] : ['Resume cómo está este proyecto', 'Revisa el código con varios agentes', 'Anota en la memoria lo que falta']).map(t => { const b = document.createElement('button'); b.textContent = t === '/respaldo' ? 'Conectar mi respaldo en GitHub' : t; b.onclick = t === '/respaldo' ? () => settings('respaldo') : () => { input.value = t; grow(); input.focus(); }; return b; }));
  $('go').textContent = 'Ir a ' + p.path; $('go').title = 'Lleva PowerShell a la carpeta de este proyecto'; $('go').onclick = () => consoles.run(`Set-Location -LiteralPath '${p.path.replace(/'/g, "''")}'\r`);
  c.log.scrollTop = 1e7; face(); grid(); side(); if (document.body.classList.contains('narrow')) panel(false); input.focus(); setTimeout(() => { if (c === cur) connect(c); }, 1500);
}
const form = on => { $('np').hidden = !on; $('new').setAttribute('aria-expanded', on); $('nh').className = ''; $('nh').textContent = 'Si la dejas vacía, la creo en C:\\Proyectos.'; if (on) $('nn').focus(); else { $('nn').value = $('nr').value = ''; } };
$('new').onclick = () => form($('np').hidden); $('nx').onclick = () => form(false);
$('np').onkeydown = e => { if (e.key === 'Escape') { form(false); $('new').focus(); } };
$('np').onsubmit = async e => {
  e.preventDefault();
  try { const p = await invoke('project_create', { name: $('nn').value, path: $('nr').value }); list = await invoke('projects'); form(false); drawProjects(); open(p.id); }
  catch (x) { $('nh').className = 'bad'; $('nh').textContent = x; }
};

// ---------- Permisos ----------
// Por defecto trabaja sin preguntar; se cambia en Configuración.
const free = () => keep('permisos') !== 'preguntar';
for (const b of $('perm').children) { const sync = () => [...$('perm').children].forEach(x => x.setAttribute('aria-pressed', (x.value === 'preguntar') !== free())); b.onclick = () => { keep('permisos', b.value); sync(); if (free()) chats.forEach(c => c.asks.slice().forEach(a => { if (!a.risk) a(true); })); }; sync(); }
invoke('admin').then(a => { $('adm').textContent = a ? 'Stell está abierto como administrador: puede cambiar cualquier cosa de este equipo.' : 'Stell está abierto sin permisos de administrador.'; });
function permit(c, m) {
  const r = m.request, why = cuidado.risk(c, r); if (free() && !why) return cuidado.before(c, r).then(() => send(c, { type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { behavior: 'allow', updatedInput: r.input } } }));
  const e = add(c, 'ask', `${why ? `<small>${esc(why)}. Por eso te pregunto.</small>` : ''}<b>${esc(({ PowerShell: 'Quiere ejecutar un comando', Bash: 'Quiere ejecutar un comando', Write: 'Quiere escribir un archivo', Edit: 'Quiere cambiar un archivo', Read: 'Quiere leer un archivo', WebFetch: 'Quiere abrir una página', WebSearch: 'Quiere buscar en internet' })[r.tool_name] || 'Quiere usar ' + r.tool_name)}</b><pre>${color.html(String(r.input?.command || r.input?.file_path || JSON.stringify(r.input, null, 2)))}</pre><div class="row"><button class="pill go">Permitir [S]</button><button class="pill">No [N]</button></div>`);
  const end = ok => {
    if (!c.asks.includes(end)) return; c.asks = c.asks.filter(x => x !== end);
    e.querySelector('.row').outerHTML = `<div>${ok ? 'Permitido por ti.' : 'Rechazado por ti.'}</div>`; mode(c, c.asks.length ? 'ask' : 'think');
    (ok ? cuidado.before(c, r) : Promise.resolve()).then(() => send(c, { type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: ok ? { behavior: 'allow', updatedInput: r.input } : { behavior: 'deny', message: 'El usuario no lo permitió.' } } }));
  };
  end.id = m.request_id; end.risk = !!why; end.drop = () => { c.asks = c.asks.filter(x => x !== end); e.querySelector('.row')?.remove(); };
  c.asks.push(end); const [y, no] = e.querySelectorAll('button'); y.onclick = () => end(true); no.onclick = () => end(false); c.log.scrollTop = 1e7; mode(c, 'ask'); if (c.voice) voz.need();
}

// ---------- Mensajes de Claude Code ----------
// Sin decir su nombre, primero decide si le hablabas a ella; si no, responde [silencio] y no se muestra nada.
function hush(c, t) {
  if (c.soft) { c.held = (c.held || '') + t; const h = c.held.trimStart().toLowerCase(); if ('[silencio]'.startsWith(h) || h.startsWith('[silencio]')) return; t = c.held; c.soft = false; }
  text(c, t); if (c.voice) voz.feed(t);
}
function dropSoft(c) { const e = [...c.log.querySelectorAll('.me')].at(-1); e?.remove(); const i = c.past.findLastIndex(x => x[0] === 'me'); if (i >= 0) c.past.splice(i, 1); c.soft = false; c.who = ''; if (c.lent?.length) attach.back(c, c.lent); c.lent = null; save(c); if (c === cur) face(); }
function receive(c, m) {
  if (m.type === 'control_response' && m.response?.request_id === 'enlace') { c.linkErr = m.response.subtype === 'success' ? '' : m.response.error || 'Claude no aceptó el enlace'; c.onlink?.(); showLink(); return; }
  if (m.type === 'result' && c.skip) { c.skip = false; return; } // fin de «/clear»
  if (m.type === 'user' && !m.parent_tool_use_id && !c.skip) heard(c, m);
  if (m.type === 'control_response') return gotUsage(c, m.response || {});
  if (m.type === 'control_request' && m.request?.subtype === 'can_use_tool') return permit(c, m);
  if (m.type === 'control_cancel_request') { c.asks.find(a => a.id === m.request_id)?.drop(); if (!c.asks.length && c.mode === 'ask') mode(c, 'think'); return; }
  if (m.type === 'stream_event') { const d = m.event?.delta; if (d?.type === 'text_delta' && !m.parent_tool_use_id) { if (c.mode !== 'talk' && !c.asks.length) mode(c, 'talk'); hush(c, d.text); } else if (m.event?.type === 'content_block_stop' && !m.parent_tool_use_id) { if (c.live && c.raw.trim()) note(c, 'z', c.raw); c.live = null; if (c.voice) voz.feed('\n'); } return; }
  if (m.type === 'system' && m.subtype === 'init') { c.session = m.session_id; c.clean = false; c.retry = null; c.info.model = m.model; slash.learn(m.slash_commands); save(c); if (c === cur) usage(); return; }
  if (m.type === 'system' && m.subtype === 'compact_boundary') { c.live = null; text(c, 'Listo, resumí la conversación para liberar espacio.'); note(c, 'z', c.raw); c.live = null; return; }
  if (m.type === 'system' && m.subtype === 'task_notification') { const a = c.agents.get(m.tool_use_id); if (a) agentDone(a, m.status !== 'failed' && m.status !== 'stopped'); return; }
  if (m.type === 'assistant' || m.type === 'user') {
    const a = c.agents.get(m.parent_tool_use_id), blocks = Array.isArray(m.message?.content) ? m.message.content : [], u = m.message?.usage;
    // Los comandos con barra responden de una vez, sin ir escribiendo.
    if (c.slash && m.message?.model === '<synthetic>') { const t = flat(blocks.filter(b => b.type === 'text')), k = /^\/(model|effort)\s+([\w.[\]-]+)/.exec(c.slash); if (t.trim()) { if (k && /^Set /.test(t)) { c.pick = { ...c.pick, [k[1]]: k[2] }; if (k[1] === 'model') c.using = k[2]; } c.live = null; text(c, t); note(c, 'z', t); c.live = null; } return; }
    if (u && !m.parent_tool_use_id) { const t = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); if (t) { c.info.ctx = t; if (c === cur) usage(); } }
    for (const b of blocks) {
      if (m.parent_tool_use_id) { if (a) agentStep(a, b); continue; }
      if (b.type === 'tool_use') { c.live = null; models.touched(c, b.name, b.input); if (!c.asks.length) mode(c, 'think'); c.now = b.name === 'Agent' || b.name === 'Task' ? 'coordinando agentes' : brief(b.name, b.input); isle(); const o = /--agente\s+([a-z0-9-]+)\s*([\s\S]*)/.exec(b.input?.command || ''); if (b.name === 'Agent' || b.name === 'Task') agent(c, b.id, b.input); else if (o && squad(c, b.id, o)) { /* un panel por cada uno */ } else if (o) agent(c, b.id, { description: `${o[1] === 'equipo' ? 'Equipo' : crew.name(o[1])}: ${(/"objetivo"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(o[2])?.[1] || o[2].replace(/<<\s*\S+|["']/g, '')).trim().slice(0, 200)}` }); else c.calls.set(b.id, add(c, 'cmd', `<summary>${color.html(brief(b.name, b.input))}</summary>`)); }
      if (b.type === 'tool_result') {
        if (c.squads?.has(b.tool_use_id)) { squadDone(c, b.tool_use_id, flat(b.content)); continue; }
        const g = c.agents.get(b.tool_use_id); if (g) { const who = /\[(.{1,40}) terminó\]/.exec(flat(b.content)); if (who && g.role === 'Equipo') { g.role = who[1]; g.e.querySelector('h2').textContent = who[1]; } if (m.tool_use_result?.status !== 'async_launched') agentDone(g, !b.is_error); }
        else c.calls.get(b.tool_use_id)?.insertAdjacentHTML('beforeend', `<pre>${color.html(flat(b.content).slice(0, 6000)) || 'Sin salida'}</pre>`);
      }
    }
    return;
  }
  if (m.type === 'result') {
    c.live = null; c.slash = ''; if (c.soft) dropSoft(c); c.lent = null; save(c); cuidado.after(c); if (!m.is_error && crew.boss() === 'claude') askUsage(c); if (c.voice) { if (m.is_error) voz.feed('No pude terminar. El detalle está en pantalla.\n'); c.voice = false; voz.end(); }
    const login = m.is_error && /log ?in|auth/i.test(m.result || ''); if (m.is_error && !login) add(c, 'err', esc(m.result || 'Claude no pudo terminar.')); mode(c, 'rest'); if (login) status();
  }
}
T.event.listen('claude', e => { const [id, line] = e.payload, c = chats.get(id); if (!c) return; let m; try { m = JSON.parse(line); } catch { return; } receive(c, m); });
T.event.listen('claude-end', e => {
  const [id, why] = e.payload, c = chats.get(id); if (!c) return;
  c.asks.slice().forEach(a => a.drop()); c.squads?.forEach(q => clearInterval(q.timer)); c.squads?.clear(); c.agents.forEach(a => agentDone(a, false)); c.live = null; c.up = false; c.slash = '';
  if (/no conversation found/i.test(why)) { // en otra computadora: sigue desde la memoria
    c.session = null; c.clean = false; c.skip = false; save(c); const o = c.retry; c.retry = null; if (o) { mode(c, 'think'); return send(c, o).catch(x => { add(c, 'err', esc(x)); mode(c, 'rest'); }); } setTimeout(() => connect(c), 300);
  }
  else if (why.trim()) add(c, 'err', esc(why.trim()));
  if (c.voice) { c.voice = false; voz.end(); } mode(c, 'rest');
});

// Un solo aviso, para todos los proyectos.
let out = false; // al iniciar sesión, quizá con otra cuenta, cada chat sigue desde la memoria
async function status() {
  const s = await invoke('claude_status'), e = $('note'); e.hidden = s === 'ok'; if (s === 'ok') { if (out) { out = false; chats.forEach(c => { c.session = null; }); } if (cur && Date.now() - asked > 3e5) askUsage(cur); return; }
  out = true; e.innerHTML = s === 'missing' ? 'Falta instalar Claude Code. Sin él puedo abrir PowerShell, pero no responderte.' : 'Para responderte necesito que inicies sesión en Claude. Se abrirá la página oficial en tu navegador.<div class="row"><button class="pill go">Iniciar sesión</button><button class="pill">Ya inicié sesión</button></div>';
  const [a, b] = e.querySelectorAll('button'); if (a) { a.onclick = () => consoles.run('claude auth login\r'); b.onclick = status; }
}

const input = $('in'), grow = () => { input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px'; };
input.oninput = grow;
input.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('f').requestSubmit(); } };
$('f').onsubmit = e => {
  e.preventDefault(); const v = input.value.trim(); if (!v && !cur.files?.some(f => !f.bad)) return;
  const k = slash.run(v); if (k === 'unknown') return; if (k === 'claude' && cur.mode !== 'rest') return attach.tell('Espera a que termine para usar ese comando.');
  input.value = ''; grow(); slash.shut(); if (k !== true) talkTo(cur, v, false, false, k === 'claude');
};
async function talkTo(c, v, voice = false, soft = false, command = false) {
  if (!command && cuidado.word(c, v, voice)) return;
  if (c.lead && c.lead !== crew.boss()) c.clean = true; c.lead = crew.boss(); if (c.up && c.peeking) await rest(c);
  const other = crew.boss() !== 'claude'; if (other && c.mode !== 'rest') { add(c, 'err', 'Espera a que termine o pulsa Detener.'); return; }
  // Un comando va solo; lo último del chat viaja con el mensaje que siga.
  const cold = other || !c.up && (!c.session || c.clean), before = cold ? recent(c, c.past) : '', files = command ? [] : attach.take(c); c.recent = before; c.slash = command ? v : '';
  if (!voice) voz.quiet(); c.peek = 0; c.voice = voice; c.soft = soft; c.held = ''; c.lent = files; mode(c, 'think');
  if (files.some(f => f.busy)) { c.now = 'preparando los archivos'; isle(); await Promise.all(files.map(f => f.ready)); if (c.gone) return; if (c.mode === 'rest') return attach.back(c, files); }
  const bad = files.filter(f => f.bad); if (bad.length) { mode(c, 'rest'); c.lent = null; if (v && !input.value && c === cur) { input.value = v; grow(); } attach.back(c, files); return attach.tell(`No pude preparar ${bad[0].name}: ${bad[0].bad}. Quítalo o vuelve a intentarlo.`); }
  say(c, [v, attach.lines(files)].filter(Boolean).join('\n'));
  const model = other || command ? null : models.choose(c, v, files);
  const said = attach.pack((before && !other ? before + '[Mensaje nuevo]\n' : '') + (soft ? '[Dictado sin nombre] ' : voice ? '[Dictado] ' : '') + v, files, !other);
  return (before ? settled() : Promise.resolve()).then(() => c.gone ? null : other ? invoke('crew_ask', { project: c.p, chat: c.id, agent: crew.boss(), history: before, message: said }) : (model ? models.apply(c, model) : Promise.resolve()).then(() => send(c, c.retry = { type: 'user', message: { role: 'user', content: said } }))).catch(x => { add(c, 'err', esc(x)); mode(c, 'rest'); });
}
$('stop').onclick = () => { const c = cur; voz.quiet(); if (c.lent?.some(f => f.busy)) return mode(c, 'rest'); if (crew.boss() !== 'claude') return invoke('crew_stop', { chat: c.id }); c.asks.slice().forEach(a => a(false)); send(c, { type: 'control_request', request_id: 'stop-' + (++n), request: { subtype: 'interrupt' } }); };

// ---------- Ventana ----------
$('min').onclick = () => win.minimize();
$('max').onclick = () => invoke('toggle_max');
$('close').onclick = () => invoke('show_orb');
const panel = on => { document.body.classList.toggle('noside', !on); $('side').setAttribute('aria-expanded', on); requestAnimationFrame(() => grid()); };
$('side').onclick = () => { const on = document.body.classList.contains('noside'); panel(on); if (innerWidth >= 960) keep('side', on); };
function settings(tab) {
  const on = tab !== false; $('set').hidden = !on; $('look').setAttribute('aria-expanded', on); if (!on) return; if (typeof tab === 'string') keep('ajuste', tab); const t = keep('ajuste') || 'voz';
  $('setn').querySelectorAll('button').forEach(b => b.setAttribute('aria-selected', b.value === t)); document.querySelectorAll('.pane').forEach(p => { p.hidden = p.id !== 'p-' + t; }); $('setb').scrollTop = 0; if (t === 'agentes') crew.load(); if (t === 'respaldo') { showCopy(); showRepos(); cuidado.show(); } if (t === 'memoria') showMemory();
}
$('look').onclick = () => settings($('set').hidden ? true : false); $('setx').onclick = () => settings(false);
$('setn').querySelectorAll('button').forEach(b => { b.onclick = () => settings(b.value); });
$('setn').onkeydown = e => { const b = [...$('setn').querySelectorAll('button')], i = b.indexOf(document.activeElement), d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (d && i >= 0) { e.preventDefault(); const n = b[(i + d + b.length) % b.length]; n.focus(); n.click(); } };
let slim = null;
const shape = () => { const s = innerWidth < 960; if (s !== slim) { slim = s; document.body.classList.toggle('narrow', s); panel(!s && keep('side') !== false); } grid(); setPs(ph); };
let ph = +localStorage.getItem('ps') || 260;
function setPs(v) { ph = v; $('ps').style.setProperty('--ps', Math.max(60, Math.min(innerHeight - 260, v)) + 'px'); }
$('split').onpointerdown = e => { $('split').setPointerCapture(e.pointerId); const y = e.clientY, h = $('ps').offsetHeight; $('split').onpointermove = m => setPs(h + y - m.clientY); $('split').onpointerup = $('split').onpointercancel = () => { $('split').onpointermove = null; localStorage.setItem('ps', ph); }; };
$('split').onkeydown = e => { if (e.key === 'ArrowUp') setPs(ph + 20); if (e.key === 'ArrowDown') setPs(ph - 20); };
addEventListener('resize', shape); shape();
addEventListener('pointerdown', e => { if (!$('set').hidden && !$('set').contains(e.target) && !$('look').contains(e.target)) settings(false); });
addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('set').hidden) return settings(false);
  if (e.ctrlKey && e.key === 'n' && !$('ps').contains(e.target)) { e.preventDefault(); return fresh(); }
  if (e.ctrlKey && e.key === 'j') { e.preventDefault(); return consoles.toggle(); }
  if (/^(INPUT|BUTTON)$/.test(e.target?.tagName || '') && e.key !== 's' && e.key !== 'n' || e.target?.tagName === 'INPUT') return;
  if (e.ctrlKey || e.altKey || e.metaKey || (e.target instanceof Node && $('ps').contains(e.target))) return;
  const k = e.key.toLowerCase();
  if (cur?.asks.length && !input.value && (k === 's' || k === 'n')) { e.preventDefault(); cur.asks[0](k === 's'); }
});
// ---------- Buscador: Ctrl+K o la barra superior ----------
let hits = [], at = 0;
const fold = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const deeds = () => [
  ...list.map(p => [p.name, p.path, () => open(p.id)]),
  ['Empezar un chat nuevo', 'Ctrl+N', fresh],
  ...index.map(x => [x.title, 'Chat de ' + (list.find(p => p.id === x.project)?.name || x.project), () => open(x.project, x.id)]).filter((_, i) => list.some(p => p.id === index[i].project)),
  ['Adjuntar un archivo', 'Alt+V pega lo copiado', () => $('clip').click()],
  ['Crear proyecto', 'Proyectos', () => { panel(true); form(true); }],
  ['Llevar la consola a este proyecto', 'Consola', () => $('go').click()],
  ['Mostrar u ocultar la consola', 'Ctrl+J', () => consoles.toggle()],
  ['Abrir otra consola', 'PowerShell', () => consoles.make()],
  ['Abrir Claude en una consola', 'Agente', () => consoles.make('claude', 'Claude')],
  ['Actualizar mi uso de Claude', 'Claude', () => askUsage(cur)],
  ...[['Voz', 'voz'], ['Modelo', 'modelo'], ['Memoria', 'memoria'], ['Respaldo en GitHub', 'respaldo'], ['Permisos', 'permisos'], ['Agentes y API keys', 'agentes'], ['Apariencia', 'apariencia']].map(([t, k]) => [t, 'Configuración', () => settings(k)]),
  ['Ocultar o mostrar la columna', 'Vista', () => $('side').click()]
];
/** El chat anterior queda en la lista y sigue trabajando si estaba en algo. */
const fresh = () => cur.past.length ? open(cur.p, null) : input.focus();
$('cnew').onclick = () => fresh();
$('memgo').onclick = () => { recall(cur); showMemory(); }; // Copia privada en GitHub: al conectar y, si hay cambios, cada cinco minutos.
let copied = 0;
async function showCopy(msg) {
  const v = await invoke('backup_state').catch(() => ({})); keep('respaldo', !!v.url); $('cpf').hidden = $('cpnew').hidden = !!v.url; $('cpon').hidden = !v.url;
  $('cps').textContent = msg || (v.url ? `${v.url.replace('https://github.com/', '')}${v.at ? ' · última copia ' + new Date(v.at).toLocaleString('es', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : ''}` : 'Guarda tu memoria y tus chats en un repositorio privado, para tenerlos en otra computadora'); return v;
}
const copyNow = () => cuidado.copy();
// Documentos y código. Lo que falte en este equipo se puede traer.
const leftOut = l => l?.length ? ` GitHub no acepta archivos de más de 95 MB: dejé fuera ${l.slice(0, 3).join(', ')}.` : '';
let room = null;
async function showRepos(note = {}) {
  const v = await invoke('repos_state').catch(() => null); if (!v) return; room = v; const pill = (t, f, go) => { const b = document.createElement('button'); b.className = 'pill' + (go ? ' go' : ''); b.type = 'button'; b.textContent = t; b.onclick = f; return b; };
  const row = (name, sub, warn, ...bs) => { const li = document.createElement('li'); li.innerHTML = `<span><b>${esc(name)}</b><small class="${warn ? 'warn' : ''}">${esc(sub)}</small></span>`; li.append(...bs); return li; }, busy = (li, t) => { li.querySelector('small').textContent = t; li.querySelectorAll('button').forEach(b => { b.disabled = true; }); };
  const act = async (b, t, f, key) => { const li = b.closest('li'); busy(li, t); try { showRepos({ [key]: 'Listo.' + leftOut(await f()) }); } catch (x) { showRepos({ [key]: String(x) }); } };
  if (note.docs) $('dcs').textContent = note.docs;
  $('dcl').replaceChildren(...v.documentos.map(d => row(d.name, note[d.url] || (!d.here ? 'No está en este equipo' : d.mb >= d.warn ? `Casi lleno: ${d.mb} de ${d.full} MB. Conecta otro para lo nuevo` : `${d.path} · ${d.mb} de ${d.full} MB`), !d.here || d.mb >= d.warn, ...(d.here ? [] : [pill('Traer', e => act(e.target, 'Trayendo…', () => invoke('docs_add', { url: d.url }), d.url), true)]), pill('Quitar', async () => { await invoke('docs_forget', { url: d.url }); showRepos(); }))));
  $('prl').replaceChildren(...v.proyectos.map(p => {
    if (!p.url) { const li = row(p.name, note[p.id] || 'Sin repositorio', !!note[p.id]), f = document.createElement('form'); f.innerHTML = '<input placeholder="Enlace del repositorio" spellcheck="false" autocomplete="off"><button class="pill go">Conectar</button>'; f.firstChild.setAttribute('aria-label', 'Repositorio de ' + p.name); if (p.here) li.append(pill('Puntos', e => cuidado.points(e.target.closest('li'), p))); f.onsubmit = e => { e.preventDefault(); act(f, 'Subiendo. Si GitHub te pide entrar, hazlo en la ventana que se abre…', () => invoke('project_link', { id: p.id, url: f.firstChild.value }), p.id); }; li.append(f); return li; }
    return row(p.name, note[p.id] || (!p.here ? 'El código no está en este equipo' : p.left ? `${p.left} ${p.left === 1 ? 'cambio' : 'cambios'} sin subir` : 'Al día') + ' · ' + p.url.replace('https://github.com/', ''), !p.here || !!note[p.id], ...(p.here ? [pill('Puntos', e => cuidado.points(e.target.closest('li'), p))] : []), ...(p.here ? p.left ? [pill('Subir', e => act(e.target, 'Subiendo…', () => invoke('project_push', { id: p.id }), p.id), true)] : [] : [pill('Traer', e => act(e.target, 'Trayendo…', () => invoke('project_fetch', { id: p.id }), p.id), true)]));
  })); if (!v.proyectos.length) $('prs').textContent = 'Cuando crees un proyecto, aquí podrás conectar su repositorio';
  $('cprenew').hidden = v.memoria < v.warn; if (v.memoria >= v.warn) $('cps').textContent = `Me estoy quedando sin espacio: ${v.memoria} de ${v.full} MB. Crea un repositorio limpio y pásame ahí`;
}
$('dcnew').onclick = () => T.core.invoke('backup_new', { name: 'stell-documentos' });
$('dcf').onsubmit = async e => { e.preventDefault(); $('dcs').textContent = 'Conectando. Si GitHub te pide entrar, hazlo en la ventana que se abre…'; try { const l = await invoke('docs_add', { url: $('dcu').value }); $('dcu').value = ''; showRepos({ docs: 'Conectado.' + leftOut(l) }); chats.forEach(c => { c.renew = true; }); } catch (x) { $('dcs').textContent = String(x); } };
$('cprenew').onclick = () => { $('cpf').hidden = false; $('cpf').dataset.renew = '1'; invoke('backup_new'); };
// Documentos: cada cinco minutos. Y avisa a tiempo si algún repositorio se está llenando.
let docsAt = Date.now(), warned = keep('lleno') || '';
setInterval(async () => {
  if (Date.now() - docsAt < 3e5) return; docsAt = Date.now(); try { await invoke('docs_sync'); } catch { /* se ve en Configuración */ }
  const v = await invoke('repos_state').catch(() => null); if (!v) return; const full = [v.memoria >= v.warn && 'el de la memoria', ...v.documentos.filter(d => d.mb >= d.warn).map(d => d.name)].filter(Boolean).join(' y '), k = full + new Date().toDateString();
  if (full && k !== warned) { warned = k; keep('lleno', k); attach.tell(`Se está llenando ${full}. En Configuración, Respaldo, puedes conectar un repositorio limpio.`); }
}, 6e4);
$('cpnew').onclick = () => invoke('backup_new'); $('cpgo').onclick = () => { showCopy('Copiando…'); copyNow(); }; $('cpoff').onclick = async () => { await invoke('backup_off').catch(() => {}); showCopy(); };
$('cpf').onsubmit = async e => { e.preventDefault(); showCopy('Conectando. Si GitHub te pide entrar, hazlo en la ventana que se abre…'); try { await Promise.all([...chats.values()].map(saveNow)); await invoke($('cpf').dataset.renew ? 'backup_renew' : 'backup_connect', { url: $('cpu').value }); delete $('cpf').dataset.renew; showRepos(); index = await invoke('chat_list'); list = await invoke('projects'); drawProjects(); side(); showMemory(); showCopy(); } catch (x) { showCopy(String(x)); } };
$('memf').checked = keep('completo') === true; $('memf').onchange = () => { keep('completo', $('memf').checked); chats.forEach(c => { c.clean = true; if (c.up && c.mode === 'rest') rest(c); }); };
const showLink = () => { $('lks').textContent = keep('enlace') === false ? 'Tus chats se quedan solo en Stell' : cur?.linkErr ? 'No pude enlazar: ' + cur.linkErr : 'Los ves y los sigues desde la aplicación de Claude, la web o el celular, mientras Stell esté abierta. Quien entre a tu cuenta de Claude podría dar órdenes a esta computadora'; };
$('lk').checked = keep('enlace') !== false; showLink();
$('lk').onchange = () => { keep('enlace', $('lk').checked); showLink(); if ($('lk').checked) return chats.forEach(c => { if (c.mode === 'rest') rest(c).then(() => connect(c)); }); chats.forEach(c => { if (c.up && !c.peeking) send(c, { type: 'control_request', request_id: 'enlace', request: { subtype: 'remote_control', enabled: false } }).catch(() => {}); }); };
// Chats hechos en la aplicación de Claude: se copian aquí y Memory los resume.
$('otb').onclick = async () => {
  const ul = $('otl'); if (!ul.hidden) { ul.hidden = true; return; } ul.hidden = false; ul.textContent = 'Buscando…'; const l = await invoke('outside_list').catch(() => []);
  ul.replaceChildren(...l.map(x => { const li = document.createElement('li'), b = document.createElement('button'); b.className = 'ch'; b.title = x.cwd; b.innerHTML = `<b>${esc(x.title)}</b><small>${ago(x.at)}</small>`; b.onclick = async () => { b.disabled = true; b.lastChild.textContent = 'Trayendo…'; try { const r = await invoke('outside_bring', { id: x.id }), old = chats.get(r.id); if (old) forget(old); index = await invoke('chat_list'); await open(r.project, r.id); settings(false); recall(cur); } catch (e) { b.disabled = false; b.lastChild.textContent = String(e); } }; li.append(b); return li; })); if (!l.length) ul.textContent = 'No encontré chats de Claude en esta computadora.';
};
$('memo').onclick = () => invoke('memory_open');
function find(on) { $('find').hidden = !on; if (on) { $('q').value = ''; look(); $('q').focus(); } }
function look() {
  const t = fold($('q').value.trim()); hits = deeds().filter(([a, b]) => fold(a + ' ' + b).includes(t)); at = 0;
  $('hits').replaceChildren(...hits.map(([a, b, f], i) => { const li = document.createElement('li'); li.id = 'h' + i; li.setAttribute('role', 'option'); li.innerHTML = `<b>${esc(a)}</b><small>${esc(b)}</small>`; li.onmousemove = () => pick(i); li.onclick = () => { find(false); f(); }; return li; })); pick(0);
}
function pick(i) { at = i; [...$('hits').children].forEach((e, k) => { e.setAttribute('aria-selected', k === i); if (k === i) e.scrollIntoView({ block: 'nearest' }); }); $('q').setAttribute('aria-activedescendant', 'h' + i); }
$('q').oninput = look;
$('q').onkeydown = e => {
  if (e.key === 'Escape') { find(false); input.focus(); } else if (e.key === 'Enter' && hits[at]) { find(false); hits[at][2](); }
  else if (/^Arrow(Up|Down)$/.test(e.key) && hits.length) pick((at + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length); else return; e.preventDefault();
};
$('isle').onclick = () => { const c = [...chats.values()].find(x => x.mode === 'ask' && x !== cur); if (c) open(c.p, c.id); else find($('find').hidden); };
addEventListener('pointerdown', e => { if (!$('find').hidden && !$('find').contains(e.target) && !$('isle').contains(e.target)) find(false); });
addEventListener('keydown', e => { if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); find($('find').hidden); } }, true);

(async () => {
  list = await invoke('projects');
  // Lo que las versiones anteriores guardaban en la ventana pasa a la memoria.
  for (const p of list) { const o = keep('chat:' + p.id); if (!o) continue; try { if (o.past?.length) { const first = o.past.find(x => x[0] === 'me')?.[1] || 'Chat anterior'; await invoke('chat_save', { chat: { id: uid(), project: p.id, title: first.replace(/\s+/g, ' ').trim().slice(0, 48), created: Date.now(), updated: Date.now(), past: o.past, info: {} } }); } localStorage.removeItem('chat:' + p.id); } catch { /* se intenta al volver a abrir */ } }
  index = await invoke('chat_list').catch(() => []); drawProjects(); await open(keep('open') || 'general'); isle(); await crew.load(); consoles.restore(); await status(); if (!out) catchUp(); showCopy(); cuidado.start(); hola.start();
})();
