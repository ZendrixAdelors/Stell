// Consolas reales, varias a la vez. Ninguna se abre hasta que la pides.
const consoles = (() => {
  const all = new Map; let now = null, count = 0, many = false;
  const STATE = { busy: 'Trabajando', ready: 'Lista para revisar', idle: 'En espera' };
  function state(k, s) { if (k.state === s) return; k.state = s; k.tab.dataset.s = s; k.tab.title = `${k.name}: ${STATE[s]}`; side(); }
  const seen = k => !$('ps').hidden && (many || k === now) && document.hasFocus();
  // Se anotan para volver a abrirlas la próxima vez, cada una en su carpeta.
  const jot = () => keep('consolas', [...all.values()].map(k => ({ kind: k.kind, name: k.base, dir: k.dir, session: k.session })).slice(0, 8));
  async function make(kind = 'powershell', name = 'PowerShell', old = null) {
    show(true); const p = list.find(x => x.id === cur.p), id = ++count, same = [...all.values()].filter(k => k.kind === kind).length;
    const e = document.createElement('div'), tab = document.createElement('div'); e.className = 'xt'; $('xterm').append(e);
    const k = { id, kind, name: same ? `${name} ${same + 1}` : name, e, tab, state: '', base: name, session: old?.session || (kind === 'claude' ? crypto.randomUUID() : null), dir: old?.dir || p?.path || 'C:\\' };
    tab.className = 'tab'; tab.innerHTML = `<button role="tab"><i></i>${esc(k.name)}</button><button class="tx" aria-label="Cerrar ${esc(k.name)}">×</button>`;
    tab.firstChild.onclick = () => pick(k); tab.lastChild.onclick = () => close(k); $('tabs').append(tab);
    const t = k.term = new Terminal({ allowTransparency: true, allowProposedApi: true, cursorBlink: false, fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: 14, scrollback: 3000 });
    k.fit = new FitAddon.FitAddon(); t.loadAddon(k.fit); t.open(e); k.off = color.attach(t); all.set(id, k); state(k, 'idle'); pick(k); jot();
    t.onData(data => { k.typed = Date.now(); invoke('pty_write', { id, data }).catch(() => {}); }); t.onResize(({ rows, cols }) => invoke('pty_resize', { id, rows, cols }));
    t.attachCustomKeyEventHandler(x => { // Ctrl+C copia si hay texto marcado
      if (x.type === 'keydown' && x.ctrlKey && x.key === 'c' && t.hasSelection()) { navigator.clipboard.writeText(t.getSelection()); t.clearSelection(); return false; } return true;
    });
    const out = new Channel(); out.onmessage = b => { t.write(new Uint8Array(b)); active(k); };
    try { await invoke('pty_start', { id, kind, dir: k.dir, session: k.session, resume: !!old, out, rows: t.rows, cols: t.cols }); } catch (x) { t.write('No se pudo abrir: ' + x); }
    return k;
  }
  // Escribe sola durante un rato: trabaja. Se calla: terminó o espera algo de ti.
  function active(k) {
    if (Date.now() - (k.typed || 0) > 700) { k.t0 ||= Date.now(); if (Date.now() - k.t0 > 1200) state(k, 'busy'); }
    clearTimeout(k.calm); k.calm = setTimeout(() => { k.t0 = 0; state(k, k.state === 'busy' && !seen(k) ? 'ready' : k.state === 'ready' ? 'ready' : 'idle'); }, 1800);
  }
  function pick(k, focus = true) { now = k; if (!k) return; show(true); if (k.state === 'ready') state(k, 'idle'); draw(); if (focus) k.term.focus(); }
  function close(k) { invoke('pty_close', { id: k.id }); gone(k); }
  function gone(k) { if (!all.delete(k.id)) return; clearTimeout(k.calm); k.off(); k.term.dispose(); k.e.remove(); k.tab.remove(); if (now === k) now = [...all.values()].at(-1) || null; jot(); if (!all.size) show(false); else draw(); side(); }
  function draw() {
    many = many && all.size > 1; $('xterm').classList.toggle('many', many); $('many').hidden = all.size < 2; $('many').setAttribute('aria-pressed', many);
    $('xterm').style.gridTemplateColumns = many ? `repeat(${all.size === 3 || all.size > 4 ? 3 : 2},minmax(0,1fr))` : '';
    all.forEach(k => { k.tab.firstChild.setAttribute('aria-selected', k === now); k.e.hidden = !many && k !== now; k.e.classList.toggle('on', many && k === now); }); fitAll();
  }
  let ft = 0; const fitAll = () => { clearTimeout(ft); ft = setTimeout(() => all.forEach(k => { if (k.e.offsetHeight > 20) k.fit.fit(); }), 60); }; new ResizeObserver(fitAll).observe($('ps'));
  async function restore() { const v = keep('consolas') || [], on = keep('consola'); for (const o of v) if (/^(powershell|claude)$/.test(o.kind) || crew.has(o.kind)) await make(o.kind, o.name, o); if (v.length) { show(!!on); input.focus(); } }
  function show(on) { $('ps').hidden = $('split').hidden = !on; $('tty').setAttribute('aria-expanded', on); if (on) fitAll(); }
  const toggle = () => { const on = $('ps').hidden; keep('consola', on); if (on && !all.size) return make(); show(on); if (on) { if (now?.state === 'ready') state(now, 'idle'); now?.term.focus(); } else input.focus(); };
  /** Escribe una orden en PowerShell; abre una consola si hace falta. */
  async function run(line) { let k = now?.kind === 'powershell' ? now : [...all.values()].find(x => x.kind === 'powershell'); if (!k) { k = await make(); await new Promise(r => setTimeout(r, 900)); } else pick(k); invoke('pty_write', { id: k.id, data: '\x1b' + line }); k.term.focus(); }
  T.event.listen('pty-end', e => { const k = all.get(e.payload); if (k) gone(k); });
  $('tty').onclick = toggle; $('hide').onclick = () => { keep('consola', false); show(false); }; $('many').onclick = () => { many = !many; draw(); now?.term.focus(); };
  $('cls').onclick = () => { if (now) { invoke('pty_write', { id: now.id, data: '\f' }); now.term.focus(); } };
  $('xterm').addEventListener('focusin', e => { const k = [...all.values()].find(x => x.e.contains(e.target)); if (k && k !== now) pick(k, false); });
  // Menú para elegir qué abrir
  const menu = on => { $('menu').hidden = !on; $('add').setAttribute('aria-expanded', on); };
  $('add').onclick = async () => {
    if (!$('menu').hidden) return menu(false); const row = (t, s, f) => { const b = document.createElement('button'); b.innerHTML = `<b>${esc(t)}</b><small>${esc(s)}</small>`; b.onclick = () => { menu(false); f(); }; return b; };
    $('menu').replaceChildren(row('PowerShell', 'Consola normal', () => make()), row('Claude Code', 'Agente en su propia consola', () => make('claude', 'Claude')), row('Otros agentes', 'Codex, Antigravity y más', () => settings('agentes'))); menu(true); $('menu').firstChild.focus();
    const a = await crew.load(); if (!$('menu').hidden) a.filter(x => x.installed).reverse().forEach(x => $('menu').children[1].after(row(x.name, x.key || x.logged ? 'Lista para usar' : 'Te pedirá iniciar sesión', () => make(x.id, x.name))));
  };
  $('menu').onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); menu(false); $('add').focus(); } };
  addEventListener('pointerdown', e => { if (!$('menu').contains(e.target) && !$('add').contains(e.target)) menu(false); });
  show(false); return { run, make, restore, toggle, pick, all, STATE, fit: fitAll };
})();
