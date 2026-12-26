// Estado del equipo: una lectura cada dos segundos, solo si se está viendo.
(() => {
  const net = [], size = n => n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' kB', gb = n => (n / 2 ** 30).toFixed(n < 2 ** 33 ? 1 : 0);
  function meter(id, pct, text, more = '') {
    const e = $(id), i = e.querySelector('i'); e.querySelector('b').textContent = text;
    i.setAttribute('aria-valuenow', Math.round(pct)); i.setAttribute('aria-valuetext', text); i.style.setProperty('--v', pct / 100);
    e.style.setProperty('--l', pct >= 95 ? 'var(--err)' : pct >= 85 ? 'var(--warn)' : ''); e.title = [more, pct >= 95 ? 'casi al límite' : pct >= 85 ? 'uso alto' : ''].filter(Boolean).join(', ');
  }
  async function read() {
    if (document.hidden || !$('panel').offsetWidth || await win.isMinimized()) return;
    const s = await invoke('stats');
    meter('mcpu', s.cpu, Math.round(s.cpu) + ' %');
    meter('mram', s.ram / s.ramAll * 100, `${gb(s.ram)} GB`, `${gb(s.ram)} de ${gb(s.ramAll)} GB en uso`);
    meter('mdisk', s.disk / s.diskAll * 100, `${gb(s.diskAll - s.disk)} GB`, `${gb(s.diskAll - s.disk)} GB libres de ${gb(s.diskAll)} GB en C:`);
    net.push(s.down); if (net.length > 60) net.shift();
    const top = Math.max(1e5, ...net), y = v => (19 - v / top * 17).toFixed(1), x = i => i + 60 - net.length;
    const line = net.map((v, i) => (i ? 'L' : 'M') + (x(i) - .5) + ' ' + y(v)).join('');
    const [fill, stroke] = $('mnet').querySelectorAll('path'); stroke.setAttribute('d', line); fill.setAttribute('d', line + `V20H${x(0) - .5}Z`);
    $('mnet').querySelector('b').textContent = '↓ ' + size(s.down); $('mnet').title = `Descarga ${size(s.down)}, subida ${size(s.up)}. Máximo reciente: ${size(Math.max(...net))}`;
  }
  read().catch(() => {}); setInterval(() => read().catch(() => {}), 2000);
})();
