# Stell

<img src="logo/logo-10.svg" width="120" alt="Logo de Stell: una estrella con halo">

Una asistente que vive en tu computadora con Windows. Conversa contigo por voz o por texto, abre consolas reales, programa y reparte tareas grandes entre varios agentes. Recuerda lo que hablan aunque cambies de chat, de cuenta o de computadora.

## Instalar

### Opción 1: descargar y abrir
1. Descarga [Stell.exe](https://github.com/ZendrixAdelors/Stell/releases/latest/download/Stell.exe).
2. Ábrelo. Windows puede avisar que no conoce al autor, porque el programa todavía no está firmado: elige «Más información» y «Ejecutar de todas formas».
3. Sigue la bienvenida. Stell se copia a tus programas, te ayuda a iniciar sesión, baja su voz y te pregunta cómo llamarte.

### Opción 2: pedírselo a Claude
En la pestaña Code de la aplicación de Claude, escribe:

> Instala Stell desde https://github.com/ZendrixAdelors/Stell

Claude seguirá las instrucciones de [CLAUDE.md](CLAUDE.md).

### Qué necesitas
- Windows 10 u 11 de 64 bits.
- Una cuenta de Claude con acceso a Claude Code. También puede dirigir Codex o Antigravity, con menos funciones.
- Espacio libre: 10 MB para Stell y 300 MB para la voz ligera, o unos 2 GB para la más precisa, que necesita una tarjeta NVIDIA. La voz es opcional.
- Git. Si falta, la bienvenida lo instala.

## Qué puede hacer y qué no

| Puede | No hace |
|---|---|
| Crear y cambiar tus proyectos, y deshacer sus cambios | Escribir ni ver tus contraseñas |
| Usar PowerShell y tus archivos | Guardar claves en la memoria |
| Recordar lo hablado y buscarlo después | Cambiar la seguridad de Windows sin preguntarte |
| Repartir trabajo entre Claude, Codex, Antigravity y modelos locales | Pagar ni publicar por su cuenta |

Stell se abre como administradora y, por defecto, trabaja sin pedir permiso en cada paso. Pregunta antes de lo que puede dañar la computadora. Ese filtro ayuda, pero no es infalible: si prefieres aprobar cada acción, elige «Preguntarte siempre».

## Dónde guarda las cosas
- **Memoria y chats:** en `C:\Stell_Memoria`. No dependen de tu cuenta de Claude.
- **Copia en GitHub, opcional:** un repositorio privado para la memoria, otros para documentos y uno por proyecto. Stell se niega a copiar tu memoria a un repositorio público.
- **Límites de GitHub:** recomienda no pasar de 1 GB por repositorio y no acepta archivos de más de 100 MB. Stell avisa a los 800 MB y puede pasar la memoria a uno nuevo.
- **API keys:** cifradas con tu cuenta de Windows.
- **Voz:** el audio se procesa en tu computadora.

Lo que conversas se envía al asistente que elijas para dirigir. Lo que Stell encarga a otros agentes sale hacia sus empresas.

## Para desarrollar
Hace falta Rust, Node.js y Visual Studio Build Tools con C++.

```powershell
cd app
npm install
npm run build
```

El resultado queda en `app\src-tauri\target\release\stell.exe`.

- `app/ui`: la interfaz, en HTML, CSS y JavaScript.
- `app/src-tauri/src`: la parte de Windows, en Rust.
- `stell.exe --prueba --sin-admin` abre una copia aislada, con su propia memoria en la carpeta temporal.
- Para publicar una versión, sube una etiqueta como `v0.7.0`. GitHub compila el ejecutable y lo deja en [Releases](https://github.com/ZendrixAdelors/Stell/releases).

## Con qué está hecha
Tauri, [Claude Code](https://code.claude.com), [xterm.js](https://xtermjs.org), [whisper.cpp](https://github.com/ggml-org/whisper.cpp) y [Piper](https://github.com/rhasspy/piper).
