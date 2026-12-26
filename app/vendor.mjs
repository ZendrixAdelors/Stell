// Copia xterm.js a la interfaz, para que la aplicación no cargue nada de internet.
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('ui/vendor', { recursive: true });
for (const [a, b] of [
  ['@xterm/xterm/lib/xterm.js', 'xterm.js'],
  ['@xterm/xterm/css/xterm.css', 'xterm.css'],
  ['@xterm/addon-fit/lib/addon-fit.js', 'addon-fit.js'],
]) copyFileSync(`node_modules/${a}`, `ui/vendor/${b}`);
