// Núcleo de luz. En reposo no dibuja, así no gasta procesador.
const ring = (() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const all = [...document.querySelectorAll('#ring,#core')].map(c => c.getContext('2d'));
  let mode = 'rest', amp = 0, raf = 0, lv = 0;
  function draw(now) {
    const t = calm ? 1 : now / 1000, want = { think: .4, talk: 1, hear: .25 + lv }[mode] || 0;
    const ask = mode === 'ask', col = ask ? '#ffd98a' : mode === 'hear' ? '#9df2b8' : '#b9ecff';
    amp += (want - amp) * (calm ? 1 : .13);
    for (const g of all) { const z = g.canvas.width / 176; g.setTransform(z, 0, 0, z, 0, 0);
    g.clearRect(0, 0, 176, 176); g.save(); g.translate(88, 88); g.strokeStyle = col; g.lineCap = 'round';
    for (let i = 0; i < 60; i++) {
      const a = i / 60 * Math.PI * 2;
      const p = mode === 'think' ? Math.pow((Math.sin(a - t * 4) + 1) / 2, 4) * 2 : Math.abs(Math.sin(i * 1.7 + t * 6) * Math.cos(i * .6 - t * 4));
      const l = 5 + amp * 17 * p, c = Math.cos(a), s = Math.sin(a);
      g.globalAlpha = .55 + .45 * Math.min(1, amp * p); g.lineWidth = 2.4;
      g.beginPath(); g.moveTo(c * 58, s * 58); g.lineTo(c * (58 + l), s * (58 + l)); g.stroke();
    }
    g.globalAlpha = 1; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, 48, 0, 7); g.stroke();
    // La estrella de Stell: dos caras y un halo partido, que late con la voz.
    const k = 1 + amp * .1 * (1 + Math.sin(t * 7)), H = 42 * k, R = 28 * k, slip = mode !== 'rest' && Math.sin(t * 9) > .93 ? 4 : 0;
    const half = d => { g.beginPath(); g.moveTo(0, -H); g.quadraticCurveTo(d * 5, -8, d * R, 0); g.quadraticCurveTo(d * 5, 8, 0, H); g.fill(); };
    for (const [y, h, dx] of [[-60, 46, 0], [-14, 7, slip], [-7, 11, 0], [4, 6, -slip], [10, 50, 0]]) { g.save(); g.beginPath(); g.rect(-60, y, 120, h + .3); g.clip(); g.translate(dx, 0); g.fillStyle = '#fff'; half(-1); g.fillStyle = ask ? '#ffc861' : mode === 'hear' ? '#9df2b8' : '#a9b8ff'; half(1); g.restore(); }
    g.lineWidth = 4.5; g.lineCap = 'butt'; for (const [a, b, c] of [[.35, 1.3, '#4fe3ff'], [1.5, 3.5, '#fff'], [3.9, 5.7, '#5b78ff']]) { g.strokeStyle = c; g.beginPath(); g.ellipse(0, -34 - amp * 2, 26, 6.5, -.15, a, b); g.stroke(); }
    g.restore(); }
    raf = !calm && !document.hidden && (want || amp > .005) ? requestAnimationFrame(draw) : 0;
  }
  const set = m => { mode = m; if (!raf) raf = requestAnimationFrame(draw); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) set(mode); });
  set('rest');
  return { set, level: v => { lv = v; } };
})();
