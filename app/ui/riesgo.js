// Qué acciones pueden dañar la computadora o su seguridad. En esas Stell pregunta siempre,
// aunque trabaje sin pedir permiso. Es una red de seguridad: no reemplaza al criterio de Claude.
const riesgo = (() => {
  const path = s => String(s || '').replace(/\\+/g, '/').replace(/(^|[\s"'=(])\/([a-z])\//gi, '$1$2:/').replace(/%(systemroot|windir)%|\$env:(systemroot|windir)/gi, 'c:/windows').replace(/%programfiles%|\$env:programfiles/gi, 'c:/program files').replace(/%userprofile%|\$env:userprofile|\$home\b|~(?=\/)/gi, 'c:/users/yo').toLowerCase();
  const SYSTEM = /\bc:\/(windows|program files( \(x86\))?|programdata|boot|recovery|system volume information)(\/|\b)|\/\.ssh(\/|\b)|\/start menu\/programs\/startup|\/drivers\/etc\/hosts|\/\.claude\/settings|\/\.gitconfig\b/;
  const RULES = [
    [/\breg(\.exe)?\s+(add|delete|import|restore|load)\b|\b(set|new|remove|rename)-item(property)?\b[^|;&\n]*\b(hklm|hkcu|hkcr|registry):|\bregedit\b/, 'Cambia el registro de Windows'],
    [/\b(format(\.com)?\s+[a-z]:|format-volume|diskpart|clear-disk|initialize-disk|remove-partition|bcdedit|bootrec|mkfs)/, 'Puede borrar un disco o impedir que Windows arranque'],
    [/\b(set|add)-mppreference\b|\bnetsh\s+(adv)?firewall\b|\b(set|new|remove|disable)-netfirewall|\bset-executionpolicy\b/, 'Cambia la seguridad de Windows'],
    [/\bnet(\.exe)?\s+(user|localgroup)\s+\S|\b(new|remove|set|disable|enable)-localuser\b|\badd-localgroupmember\b/, 'Cambia las cuentas de Windows'],
    [/\b(takeown|icacls|cacls)\b|\bset-acl\b/, 'Cambia permisos de archivos'],
    [/\bsc(\.exe)?\s+(delete|config|create|stop)\b|\b(stop|set|remove|new)-service\b|\bnet(\.exe)?\s+stop\b/, 'Cambia un servicio de Windows'],
    [/\bschtasks(\.exe)?\b[^|;&\n]*\/(create|delete|change)|\bregister-scheduledtask\b/, 'Programa tareas que se ejecutan solas'],
    [/\b(vssadmin|wbadmin)\b[^|;&\n]*\bdelete\b|\bdisable-computerrestore\b/, 'Borra copias de seguridad de Windows'],
    [/\b(shutdown|restart-computer|stop-computer|logoff)\b/, 'Apaga o reinicia la computadora'],
    [/\b(dism|pnputil)\b[^|;&\n]*\/|\b(enable|disable)-windowsoptionalfeature\b/, 'Cambia componentes o controladores de Windows'],
    [/\b(winget|choco|scoop)\s+(install|uninstall|upgrade|remove)\b|\bmsiexec\b|\buninstall-package\b|\bremove-appxpackage\b/, 'Instala o quita programas'],
    [/\b(irm|iwr|curl|wget|invoke-webrequest|invoke-restmethod)\b[^\n;]*\|\s*(iex|invoke-expression|sh|bash|cmd|powershell)\b|\b(iex|invoke-expression)\b/, 'Ejecuta un programa bajado de internet'],
    [/\s-e(nc|ncodedcommand)?\s+[a-z0-9+/=]{40,}/, 'Lleva una orden oculta']
  ];
  const inside = (p, root) => p === root || p.startsWith(root + '/');
  /** `home`: carpeta del proyecto abierto ('' en General). `safe`: otras carpetas donde se puede borrar. Devuelve el motivo o ''. */
  function check(tool, input = {}, home = '', safe = []) {
    const root = path(home).replace(/\/$/, ''), free = [root, ...safe.map(x => path(x).replace(/\/$/, ''))].filter(Boolean);
    if (/^(Edit|Write|NotebookEdit)$/.test(tool)) return SYSTEM.test(path(input.file_path || input.notebook_path)) ? 'Cambia un archivo de Windows o de tu seguridad' : '';
    if (!/^(Bash|PowerShell)$/.test(tool)) return '';
    const c = path(input.command); for (const [re, why] of RULES) if (re.test(c)) return why;
    if (SYSTEM.test(c) && writes(c)) return 'Cambia archivos de Windows o de tu seguridad';
    const away = /\bcd\s+(["']?)([^"'&|;\n]+)\1/.exec(c), from = away ? away[2].trim().replace(/\/$/, '') : '', lost = from && (/^[a-z]:/.test(from) ? !free.some(f => inside(from, f)) : /^[/~$]|\.\./.test(from));
    for (const part of c.split(/&&|\|\||[;\n|]/)) {
      const m = /\b(rm|del|erase|rmdir|rd|ri|remove-item)\b(.*)/.exec(part); if (!m) continue; const args = m[2];
      if (!/(^|\s)-[a-z]*r[a-z]*\b|--recursive|\s\/s\b|\*/.test(args)) continue;
      const to = (args.match(/"[^"]+"|'[^']+'|[^\s"']+/g) || []).map(x => x.replace(/^["']|["']$/g, '').replace(/\/$/, '')).filter(x => x && !/^(-|\/[a-z]$|\d?>)/.test(x));
      for (const t of to) {
        const abs = /^[a-z]:/.test(t), whole = t.replace(/\/\*(\.\*)?$/, '');
        if (abs ? !free.some(f => inside(whole, f)) || free.includes(whole) : !root && !from || lost || /^[/~$]/.test(t) || /(^|\/)\.\.(\/|$)/.test(t) || /^(\.|\*|\.\/\*?|\*\.\*)$/.test(t)) return 'Borra una carpeta completa o archivos fuera del proyecto';
      }
    }
    return '';
  }
  /** ¿Escribe en algún archivo, o solo mira? */
  const writes = c => /(^|[^<>=-])>{1,2}(?!\s*(\/dev\/null|\$null|nul\b|&))|\b(cp|mv|rm|del|erase|rmdir|rd|tee|copy|move|xcopy|robocopy|mkdir|sed\s+-i|(set|add|clear)-content|out-file|(new|copy|move|remove|rename)-item)\b/.test(c);
  return { check };
})();
if (typeof module !== 'undefined') module.exports = riesgo;
