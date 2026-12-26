// Lo que se decide a partir del texto oído. Sin micrófono ni ventana, para poder probarlo solo.
const oido = (() => {
  const flat = s => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '').replace(/h/g, '').replace(/rr/g, 'r').replace(/dd/g, 'd').replace(/z/g, 's');
  function far(a, b) {
    const d = [...Array(b.length + 1).keys()];
    for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } }
    return d[b.length];
  }
  const like = (a, b) => 1 - far(a, b) / Math.max(a.length, b.length, 1);
  /** Busca el nombre al empezar la frase, después de los saludos. Devuelve { hit, rest, hello }. */
  function name(text, names, hellos) {
    const w = text.trim().split(/\s+/).filter(Boolean), f = w.map(flat), hs = hellos.map(h => h.split(/\s+/).map(flat)).sort((a, b) => b.length - a.length); let i = 0;
    for (let go = true; go && i < w.length;) { go = false; if (!f[i]) { i++; go = true; continue; } for (const h of hs) if (h.length && h.every((x, k) => f[i + k] === x)) { i += h.length; go = true; break; } }
    const ns = [...new Set(names.map(flat))].filter(x => x.length > 3); let best = 0, len = 0;
    for (let k = 1; k <= 3 && i + k <= w.length; k++) {
      const t = f.slice(i, i + k).join(''); if (t.length < 4) continue;
      // Un nombre corto se parece a muchas palabras («este», «estilo»): ahí tiene que coincidir entero.
      const s = Math.max(...ns.map(n => n.length < 7 && t !== n ? 0 : like(t, n))); if (s >= (k > 1 ? .86 : .7) && s > best) { best = s; len = k; }
    }
    // Dicho muy junto se oye como una sola palabra: «Oyestell».
    if (!len) if (w.length) { const k = 1, t = f[0]; const s = t.length < 7 ? 0 : Math.max(0, ...hs.flatMap(h => ns.map(n => t.endsWith(n) ? like(t, h.join('') + n) : 0))); if (s >= .7) { best = s; len = k; i = 0; } }
    return { hit: !!len, rest: len ? w.slice(i + len).join(' ').replace(/^[\s,.;:!¡]+/, '') : text.trim(), hello: !len && i >= w.length };
  }
  const STOP = /^(para|parate|detente|alto|espera|silencio|callate|basta|deten|ya para|ya basta|para ya|un momento)$/;
  const plain = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ\s]/g, '').replace(/\s+/g, ' ').trim();
  const CLOSE = /^(ok|okay|okey|vale|listo|lista|bien|muy bien|esta bien|perfecto|genial|gracias|muchas gracias|ya|si|excelente|entendido|bueno|chevere|de acuerdo|no gracias|nada mas|eso es todo|por ahora|todo bien|stell|estel|stella| )+$/;
  /** Frases que el reconocimiento suele inventar con un ruido corto. */
  const ghost = t => /^(que pasa|que es|gracias|amen|que|a|ah|eh|mm+|hola|adios|si|no se)$/.test(plain(t)) && !/^s[ií]\W*$/i.test(t.trim());
  /** Frase de cierre: «ok, listo, gracias». */
  const closing = t => { const p = plain(t); return !!p && p.length < 60 && CLOSE.test(p); };
  const stop = t => STOP.test(plain(t));
  /** Quita repeticiones y frases que el reconocimiento inventa cuando no hay voz. */
  function tidy(t) {
    t = t.replace(/\s+/g, ' ').replace(/\[[^\]]*\]|\([^)]*\)|♪/g, '').trim(); const p = t.match(/[^.!?…]+[.!?…]*/g) || [], o = [];
    for (const s of p) if (plain(s) !== plain(o.at(-1) || '')) o.push(s.trim());
    t = o.join(' ').trim(); if (!plain(t) || /amara\.?\s?org|subt[ií]tulos (realizados|por|de)|suscr[ií]bete|gracias por ver/i.test(t)) return ''; return t;
  }
  /** ¿Lo oído es la propia voz de Stell saliendo por los parlantes? */
  function echo(t, said) { const a = plain(t).split(' ').filter(x => x.length > 2), b = new Set(plain(said).split(' ')); return a.length > 1 && a.filter(x => b.has(x)).length / a.length >= .7; }
  return { name, stop, closing, ghost, tidy, echo, plain };
})();
if (typeof module !== 'undefined') module.exports = oido;
