// Paletas y resaltado. Una sola lista de reglas colorea la consola y las salidas que muestra Claude.
const color = (() => {
  const ansi = (black, red, green, yellow, blue, magenta, cyan, white, brightBlack) => ({ black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed: red, brightGreen: green, brightYellow: yellow, brightBlue: blue, brightMagenta: magenta, brightCyan: cyan, brightWhite: '#ffffff' });
  // text: texto normal · me: lo que escribes tú · ai: Stell · el resto, cada tipo de dato
  const PALETTES = {
    Aurora: { text: '#eef2ff', me: '#ffc9a3', ai: '#8fe9ff', head: '#d3b8ff', label: '#a9b6e8', ip: '#6ff0d2', mask: '#93a5dd', path: '#8cc4ff', url: '#7fd6ff', num: '#ffd98a', str: '#f5b5e0', ok: '#9df2b8', warn: '#ffcf70', err: '#ff9aac', dim: '#8b97c9' },
    Neón: { text: '#f4f0ff', me: '#ff9df0', ai: '#5cf5ff', head: '#ff8ad8', label: '#b7a8f5', ip: '#5dffb0', mask: '#a497e0', path: '#6fbcff', url: '#5cf5ff', num: '#f6ff7a', str: '#ffb36b', ok: '#7dffa0', warn: '#ffd84d', err: '#ff8099', dim: '#9488c9' },
    Brasa: { text: '#fff4e8', me: '#a9dcff', ai: '#ffc37a', head: '#ff9f7d', label: '#d6b9a4', ip: '#ffd766', mask: '#c4a896', path: '#9fd0ff', url: '#8fdcf0', num: '#ffe39c', str: '#f0b6c4', ok: '#bfe88f', warn: '#ffc34d', err: '#ff9488', dim: '#b39c8e' },
    Hielo: { text: '#f2f8ff', me: '#d9c7ff', ai: '#a8ecff', head: '#ffffff', label: '#a5bdd6', ip: '#8ff0ff', mask: '#92abc7', path: '#a9cdff', url: '#9adfff', num: '#d5e8ff', str: '#c6d3ff', ok: '#a7f0d0', warn: '#f7dc9a', err: '#ffa8b5', dim: '#8ba1bb' }
  };
  let name = localStorage.getItem('palette'); if (!PALETTES[name]) name = 'Aurora';
  let on = localStorage.getItem('highlight') !== 'no';
  const now = () => PALETTES[name];
  const theme = () => { const p = now(); return { background: '#00000000', foreground: p.text, cursor: p.ai, selectionBackground: p.ai + '55', ...ansi('#5a6494', p.err, p.ok, p.warn, p.path, p.head, p.ai, p.text, p.dim) }; };

  // ---------- Reglas ----------
  const word = s => `(?<![\\p{L}\\d_])(?:${s})(?![\\p{L}\\d_])`;
  const RULES = [
    ['url', 'https?://[^\\s"\'<>]+'],
    ['str', '"[^"]{1,200}"'],
    ['ip', word('[0-9a-f]{2}(?:[-:][0-9a-f]{2}){5}')],
    ['ip', '(?<![\\w:])(?:(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:)+:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?|::1)(?:%\\d+)?(?![\\w:])'],
    ['mask', word('255(?:\\.\\d{1,3}){3}')],
    ['ip', '(?<![\\d.])(?:\\d{1,3}\\.){3}\\d{1,3}(?:[:/]\\d{1,5})?(?![\\d.]*\\d)'],
    ['path', '(?<![\\p{L}\\d])[a-z]:\\\\[^\\s"\'|<>:*?]*|\\\\\\\\[\\w.-]+\\\\[^\\s"\'|<>:*?]+'],
    ['err', word('errors?|errores|failed|failure|falló|fallid[oa]s?|denegad[oa]|denied|no se (?:pudo|puede|reconoce|encuentra|encontró)|exception|excepción|desconectad[oa]s?|inaccesible|unreachable|perdidos')],
    ['warn', word('advertencia|warning|aviso|tiempo de espera agotado|timeout|detenid[oa]|stopped')],
    ['ok', word('ok|listo|correctamente|success(?:ful(?:ly)?)?|passed|running|conectad[oa]|completad[oa]|éxito')],
    ['num', word('\\d{1,4}[-/]\\d{1,2}[-/]\\d{2,4}|\\d{1,2}:\\d{2}(?::\\d{2})?')],
    ['num', '(?<![\\p{L}\\d_.])\\d+(?:[.,]\\d+)*\\s?(?:%|(?:ms|[kmgt]i?b|bytes|seg|min)(?![\\p{L}\\d]))']
  ];
  const re = new RegExp(RULES.map(r => `(${r[1]})`).join('|'), 'giu');
  /** Tramos [inicio, largo, tipo] de una línea, sin superponerse. */
  function tokens(s) {
    const t = []; let from = 0, m;
    if ((m = /^PS ([^>]+)>/.exec(s))) { t.push([0, 2, 'ai'], [3, m[1].length, 'path'], [m[0].length - 1, 1, 'ai']); from = m[0].length; }
    else if (/^[\s\-=_─]+$/.test(s) && /[-=_─]{3}/.test(s)) return [[0, s.length, 'dim']];
    else if ((m = /^(\s*)(\p{L}.*?)((?:\s?\.){2,}\s*:)/u.exec(s))) { const a = m[1].length, b = m[2].length; t.push([a, b, 'label'], [a + b, m[3].length, 'dim']); from = m[0].length; }
    else if ((m = /^(\s*)(\p{L}[\p{L}\d_ .()-]*?)(\s+:)(?=\s|$)/u.exec(s))) { const a = m[1].length, b = m[2].length; t.push([a, b, 'label'], [a + b, m[3].length, 'dim']); from = m[0].length; }
    else if (/^\p{L}[^:]{3,}:\s*$/u.test(s)) return [[0, s.length, 'head']];
    re.lastIndex = from;
    while ((m = re.exec(s))) t.push([m.index, m[0].length, RULES[m.slice(1).findIndex(x => x !== undefined)][0]]);
    return t;
  }
  const safe = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  /** Lo mismo, para texto dentro de la conversación. */
  const html = text => !on ? safe(text) : text.split('\n').map(s => {
    let i = 0, o = ''; for (const [a, l, k] of tokens(s)) { o += safe(s.slice(i, a)) + `<i class="k-${k}">${safe(s.substr(a, l))}</i>`; i = a + l; } return o + safe(s.slice(i));
  }).join('\n');

  // ---------- Consola: pinta por encima, sin modificar la salida ----------
  const all = new Set, redo = () => all.forEach(f => f());
  const wipe = r => { r.decos.forEach(d => d.dispose()); r.mark.dispose(); };
  function attach(term) {
  let timer = 0, rows = [];
  function scan() {
    timer = 0; const b = term.buffer.active; if (b.type !== 'normal') return;
    const top = b.viewportY, known = new Map;
    rows = rows.filter(r => { const l = r.mark.line, keep = !r.mark.isDisposed && l >= top - 300 && l <= top + term.rows + 300 && !known.has(l); if (keep) known.set(l, r); else wipe(r); return keep; });
    if (!on) return;
    for (let y = top; y < Math.min(b.length, top + term.rows); y++) {
      const line = b.getLine(y); if (!line) continue;
      let s = '', free = ''; const at = []; let cell;
      for (let x = 0; x < line.length; x++) { cell = line.getCell(x, cell); if (!cell || !cell.getWidth()) continue; const c = cell.getChars() || ' '; for (let i = 0; i < c.length; i++) { at.push(x); free += cell.isFgDefault() ? 1 : 0; } s += c; }
      s = s.trimEnd(); const key = s + free.slice(0, s.length), old = known.get(y);
      if (old) { if (old.key === key) continue; wipe(old); rows.splice(rows.indexOf(old), 1); }
      if (!s) continue;
      const mark = term.registerMarker(y - b.baseY - b.cursorY); if (!mark) continue;
      const p = now(), decos = [];
      for (const [a, l, k] of tokens(s)) {
        if (free.slice(a, a + l).includes('0')) continue; // PowerShell ya le puso color
        const d = term.registerDecoration({ marker: mark, x: at[a], width: at[a + l - 1] - at[a] + 1, foregroundColor: p[k] }); if (d) decos.push(d);
      }
      rows.push({ mark, key, decos });
    }
  }
  const later = () => { if (!timer) timer = setTimeout(scan, 30); };
  const mine = () => { rows.forEach(wipe); rows = []; term.options.theme = theme(); later(); };
  all.add(mine); term.options.theme = theme(); term.onRender(later); term.onScroll(later); return () => all.delete(mine);
  }

  // ---------- Ajustes ----------
  const vars = () => Object.entries(now()).forEach(([k, v]) => document.documentElement.style.setProperty('--' + k, v));
  const box = document.getElementById('pal');
  for (const k in PALETTES) {
    const b = document.createElement('button'), p = PALETTES[k];
    b.innerHTML = `<span>${['ai', 'me', 'ip', 'num', 'err'].map(c => `<i style="background:${p[c]}"></i>`).join('')}</span>${k}`;
    b.setAttribute('aria-pressed', k === name);
    b.onclick = () => { name = k; localStorage.setItem('palette', k); [...box.children].forEach(o => o.setAttribute('aria-pressed', o === b)); vars(); redo(); };
    box.append(b);
  }
  const sw = document.getElementById('c3'); sw.checked = on;
  sw.onchange = () => { on = sw.checked; localStorage.setItem('highlight', on ? 'si' : 'no'); redo(); };
  vars();
  return { attach, html, tokens };
})();
