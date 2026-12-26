// Qué modelo usa cada chat. Se decide aquí, por palabras: no gasta tokens.
const models = (() => {
  const plain = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const CODE = /\b(program\w*|codigos?|codig\w+|code|script\w*|bugs?|debug\w*|depur\w+|compil\w+|refactor\w*|commits?|git|github|repositorio|repo|pull request|deploy\w*|desplieg\w+|desplegar|backend|frontend|api|apis|endpoint\w*|base de datos|sql|json|html|css|javascript|typescript|python|rust|java|php|react|node|npm|cargo|docker|framework|librerias?|algoritmo\w*|servidor|interfaz|disen\w+|maqueta\w*|landing|pagina web|sitio web|app|aplicacion|aplicativo|boton(es)?|formulario|desarroll\w+|implement\w+|codex|instalador|arquitectura|subagentes?|stack ?trace|exception)\b/;
  const FILE = /\.(jsx?|tsx?|mjs|cjs|py|rs|java|kt|cs|cpp|c|h|go|rb|php|html?|css|scss|vue|svelte|sql|sh|ps1|json|ya?ml|toml|xml|ipynb|swift|dart|lua)\b/i;
  // Frases que solo continúan lo anterior: no cambian el modo.
  const FOLLOW = /^(si|ok|okay|dale|va|vale|hazlo|sigue|continua|listo|perfecto|genial|bien|claro|de una|adelante|gracias|eso|no|ya)\b/;
  const o = { modo: 'auto', dia: 'haiku', codigo: 'opus', ...keep('modelos') }, NAME = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus' };
  const isCode = (t, files = []) => CODE.test(plain(t)) || FILE.test(t) || /```/.test(t) || files.some(f => FILE.test(f.path || f.name));
  /** Sube a programación apenas la detecta; baja tras tres mensajes seguidos de otra cosa. */
  function level(c, t, files) {
    if (isCode(t, files)) { c.level = 'codigo'; c.idle = 0; }
    else if (c.level === 'codigo' && !(FOLLOW.test(plain(t).trim()) && t.length < 60) && ++c.idle >= 3) { c.level = 'dia'; c.idle = 0; }
    return c.level ||= 'dia';
  }
  /** Modelo para el próximo mensaje de este chat. Lo elegido con /model manda sobre lo demás. */
  function choose(c, t, files) {
    if (!c.level) for (const [k, x] of c.past.slice(-8)) if (k === 'me') level(c, x);
    const was = c.level, now = level(c, t, files); if (c.pick?.model) return c.pick.model; if (o.modo !== 'auto') return o.modo;
    if (was !== now && (was || now === 'codigo') && o.dia !== o.codigo) attach.tell(now === 'codigo' ? `Modo programación activado: este chat usa ${NAME[o.codigo]}.` : `Volvemos al modo del día a día: este chat usa ${NAME[o.dia]}.`);
    return o[now];
  }
  /** Si termina tocando código sin que se notara al pedirlo, lo que sigue va con el modelo de programación. */
  const touched = (c, name, i) => { if ((name === 'Edit' || name === 'Write') && FILE.test(i?.file_path || '')) { c.level = 'codigo'; c.idle = 0; } };
  /** Cambia el modelo de una conversación abierta sin cortarla. */
  async function apply(c, m) { const old = c.using; c.using = m; if (c.up && old !== m) await send(c, { type: 'control_request', request_id: 'modelo-' + (++n), request: { subtype: 'set_model', model: m } }); }
  const opts = (e, v, l) => { e.replaceChildren(...l.map(([k, t]) => { const x = document.createElement('option'); x.value = k; x.textContent = t; x.selected = k === v; return x; })); };
  const three = [['haiku', 'Haiku, gasta menos'], ['sonnet', 'Sonnet, intermedio'], ['opus', 'Opus, el más capaz']];
  const sync = () => { $('mo2').hidden = $('mo3').hidden = o.modo !== 'auto'; };
  opts($('mo'), o.modo, [['auto', 'Automático'], ['haiku', 'Siempre Haiku'], ['sonnet', 'Siempre Sonnet'], ['opus', 'Siempre Opus']]); opts($('mod'), o.dia, three); opts($('moc'), o.codigo, three); sync();
  // Un cambio hecho a mano en Configuración vale para todos los chats.
  [['mo', 'modo'], ['mod', 'dia'], ['moc', 'codigo']].forEach(([i, k]) => { $(i).onchange = () => { o[k] = $(i).value; keep('modelos', o); chats.forEach(c => { if (c.pick) c.pick.model = null; }); sync(); }; });
  return { choose, touched, apply, isCode };
})();
