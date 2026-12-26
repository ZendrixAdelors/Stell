#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Stell: ventana propia, PowerShell por dentro (ConPTY) y Claude Code como cerebro.

mod adjuntos;
mod agentes;
mod copia;
mod fuera;
mod local;
mod memoria;
mod plan;
mod preparar;
mod puntos;
mod repos;
mod voz;

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering::SeqCst},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{
    ipc::{Channel, Response},
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, RunEvent, State, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use windows_sys::Win32::{
    Foundation::{FILETIME, HWND, RECT},
    Graphics::{
        Dwm::DwmFlush,
        Gdi::{
            BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, GetDC, GetMonitorInfoW,
            MonitorFromWindow, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, CAPTUREBLT, DIB_RGB_COLORS,
            HBITMAP, HDC, HGDIOBJ, MONITORINFO, MONITOR_DEFAULTTONEAREST, SRCCOPY,
        },
    },
    NetworkManagement::IpHelper::{FreeMibTable, GetIfTable2, MIB_IF_TABLE2},
    Storage::FileSystem::GetDiskFreeSpaceExW,
    System::{
        SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
        Threading::GetSystemTimes,
    },
    UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LWIN, VK_RWIN, VK_SHIFT, VK_SNAPSHOT},
        Shell::{IsUserAnAdmin, ShellExecuteW},
        WindowsAndMessaging::{
            GetWindowDisplayAffinity, GetWindowRect, IsIconic, IsWindowVisible, SetWindowDisplayAffinity,
            SystemParametersInfoW, SPI_GETDESKWALLPAPER, SW_SHOWNORMAL, WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
        },
    },
};

const START_DIR: &str = "C:\\";

fn testing() -> bool {
    std::env::args().any(|a| a == "--prueba")
}

/// Con `--prueba` todo se guarda aparte, para no mezclarlo con la memoria de verdad.
fn memory_dir() -> PathBuf {
    if testing() { std::env::temp_dir().join("adelors-prueba") } else { PathBuf::from("C:\\Stell_Memoria") }
}

fn projects_dir() -> PathBuf {
    if testing() { memory_dir().join("carpetas") } else { PathBuf::from("C:\\Proyectos") }
}
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct Pty {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

struct Brain {
    child: Child,
    stdin: ChildStdin,
}

/// Control del hilo que copia lo que hay detrás. Cada arranque sube `turn` y termina el anterior.
#[derive(Default)]
struct Behind {
    turn: AtomicU64,
    ready: AtomicBool,
}

struct Sample {
    at: Instant,
    idle: u64,
    total: u64,
    down: u64,
    up: u64,
}

#[derive(Default)]
struct Core {
    /// Consolas abiertas, por número.
    ptys: Mutex<HashMap<u32, Pty>>,
    /// Una conversación con Claude por proyecto.
    brains: Mutex<HashMap<String, Brain>>,
    /// Respuesta en curso de otro orquestador, por proyecto.
    crew: Mutex<HashMap<String, Child>>,
    ear: Mutex<Option<voz::Ear>>,
    mouth: Mutex<Option<voz::Mouth>>,
    behind: Arc<Behind>,
    stats: Mutex<Option<Sample>>,
}

fn text<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn is_admin() -> bool {
    unsafe { IsUserAnAdmin() != 0 }
}

/// Se vuelve a abrir como administrador. Devuelve false si el usuario no aceptó.
fn relaunch_as_admin() -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    let (verb, file) = (wide("runas"), wide(&exe.to_string_lossy()));
    let r = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    r as isize > 32
}

fn claude_exe() -> PathBuf {
    let candidates = [
        ("LOCALAPPDATA", "Microsoft\\WinGet\\Links\\claude.exe"),
        ("LOCALAPPDATA", "Microsoft\\WinGet\\Packages\\Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe\\claude.exe"),
        ("USERPROFILE", ".local\\bin\\claude.exe"),
    ];
    for (var, rest) in candidates {
        if let Ok(base) = std::env::var(var) {
            let p = Path::new(&base).join(rest);
            if p.exists() {
                return p;
            }
        }
    }
    PathBuf::from("claude")
}

// ---------- Consolas ----------

/// Abre una consola. `kind`: "powershell", "claude" o el id de otro agente.
#[tauri::command]
fn pty_start(app: AppHandle, core: State<Core>, id: u32, kind: String, dir: String, session: Option<String>, resume: bool, out: Channel<Response>, rows: u16, cols: u16) -> Result<(), String> {
    let mut cmd = CommandBuilder::new("powershell.exe");
    cmd.arg("-NoLogo");
    let program = match kind.as_str() {
        "powershell" => None,
        "claude" => Some(claude_exe()),
        other => {
            let a = agentes::all().into_iter().find(|a| a.id == other).ok_or("No conozco ese agente")?;
            if let Some(k) = agentes::key(&a.id) {
                cmd.env(&a.env, k);
            }
            Some(agentes::exe(&a).ok_or(format!("{} no está instalado", a.name))?)
        }
    };
    if let Some(p) = program {
        let run = format!("& '{}'", p.to_string_lossy().replace('\'', "''"));
        // Cada consola de Claude tiene su sesión: al reabrir Stell sigue donde quedó.
        let line = match session.filter(|s| kind == "claude" && s.len() == 36 && s.chars().all(|c| c.is_ascii_hexdigit() || c == '-')) {
            Some(s) if resume => format!("{run} --resume {s}; if ($LASTEXITCODE) {{ {run} --session-id {s} }}"),
            Some(s) => format!("{run} --session-id {s}"),
            None => run,
        };
        cmd.args(["-NoExit", "-Command", &line]);
    }
    cmd.cwd(if Path::new(&dir).is_dir() { &dir } else { START_DIR });
    let size = PtySize { rows, cols, pixel_width: 0, pixel_height: 0 };
    let pair = native_pty_system().openpty(size).map_err(text)?;
    let mut child = pair.slave.spawn_command(cmd).map_err(text)?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(text)?;
    let writer = pair.master.take_writer().map_err(text)?;
    core.ptys.lock().unwrap().insert(id, Pty { master: pair.master, writer, killer: child.clone_killer() });
    thread::spawn(move || {
        let mut buf = [0u8; 8192];
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 || out.send(Response::new(buf[..n].to_vec())).is_err() {
                break;
            }
        }
    });
    thread::spawn(move || {
        let _ = child.wait();
        app.state::<Core>().ptys.lock().unwrap().remove(&id);
        let _ = app.emit_to("main", "pty-end", id);
    });
    Ok(())
}

#[tauri::command]
fn pty_write(core: State<Core>, id: u32, data: String) -> Result<(), String> {
    let mut ptys = core.ptys.lock().unwrap();
    let pty = ptys.get_mut(&id).ok_or("Esa consola ya se cerró")?;
    pty.writer.write_all(data.as_bytes()).and_then(|_| pty.writer.flush()).map_err(text)
}

#[tauri::command]
fn pty_resize(core: State<Core>, id: u32, rows: u16, cols: u16) -> Result<(), String> {
    match core.ptys.lock().unwrap().get(&id) {
        Some(p) => p.master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }).map_err(text),
        None => Ok(()),
    }
}

#[tauri::command]
fn pty_close(core: State<Core>, id: u32) {
    let pty = core.ptys.lock().unwrap().remove(&id);
    if let Some(mut p) = pty {
        let _ = p.killer.kill();
    }
}

// ---------- Claude ----------

/// Identidad de Stell más el proyecto abierto y la lista de los demás.
fn context_for(project: &Project, all: &[Project], boss: &str, chat: &str, keep: bool, recent: &str) -> Result<PathBuf, String> {
    let dir = memory_dir().join(".contexto");
    std::fs::create_dir_all(&dir).map_err(text)?;
    let file = dir.join(format!("{chat}.md"));
    // Al retomar un chat va el mismo texto, para que Claude aproveche su caché y gaste menos.
    if keep && file.exists() {
        return Ok(file);
    }
    let mut s = std::fs::read_to_string(memory_dir().join("identidad.md")).unwrap_or_default();
    s += &format!(
        "\n## Proyecto abierto\nEsta conversación es del proyecto «{}», en `{}`. Trabaja ahí salvo que el usuario indique otra cosa.\n",
        project.name, project.path
    );
    s += "\n## Equipo y herramientas\nWindows 11. Bash es Git Bash: usa rutas como `C:/carpeta`; para PowerShell, `powershell -NoProfile -Command`. Busca con `grep` y lee solo la parte que necesites. Pide a la vez lo que no dependa entre sí. Lee un archivo antes de cambiarlo y comprueba el resultado antes de decir que está listo. Si la carpeta tiene `CLAUDE.md` o `AGENTS.md`, léelo antes de trabajar en su código.\n";
    s += &format!("\n## Recordar\nTu memoria está en `{}`. Lo de siempre ya viene abajo, comprimido. Si preguntan por algo que no está ahí, búscalo antes de decir que no lo sabes:\n1. `grep -ril palabra recuerdos` y abre solo el recuerdo que sirva. Hay uno por chat, con palabras clave.\n2. Si falta un detalle, `grep -rhoiE '.{{0,200}}palabra.{{0,200}}' chats`. No abras un chat entero.\n3. Si el chat está archivado, `git show HEAD:chats/proyecto/id.json | grep -oiE ...`.\nLos subagentes solo ayudan: pásales el contexto que necesiten. No leen ni guardan memoria.\n", memory_dir().display());
    let name: String = voz::voice_config().ok().and_then(|v| v["trato"].as_str().map(|t| t.replace(['\r', '\n'], " ").chars().take(40).collect())).unwrap_or_default();
    if !name.trim().is_empty() {
        s += &format!("\n## Trato\nEl trato del usuario es «{}», pero úsalo poco: como mucho en una de cada cuatro respuestas, nunca en dos seguidas. El resto del tiempo háblale como a un amigo, aunque antes en esta conversación lo hayas repetido.\n", name.trim());
    }
    s += "\n## Cómo responder\nHabla como en una conversación, natural y breve, con la personalidad de arriba. Di lo importante en una a tres frases. No uses listas, tablas ni detalles técnicos salvo que los pida o hagan falta para decidir.\n";
    s += "\n## Mensajes por voz\nLos que empiezan con [Dictado] llegaron por micrófono y pueden traer alguna palabra mal oída; «add errors», «Adeles» y parecidas son tu nombre. Interprétalos por el contexto. Tu respuesta se lee en voz alta mientras la escribes, así que evita símbolos, rutas largas y código si no son necesarios.\nLos que empiezan con [Dictado sin nombre] se oyeron justo después de tu respuesta, sin que dijera tu nombre. Decide primero si te habla a ti. Si contesta lo que preguntaste, sigue el tema o te pide algo, responde normal. Si habla con otra persona, suena a un video o no tiene relación con lo que conversaban, responde exactamente [silencio], sin nada más y sin usar herramientas.\n";
    s += "\n## Permisos\nPuedes actuar sin pedir confirmación en cada paso, también para cambiar proyectos. La ventana pregunta sola antes de lo que pueda dañar la computadora: registro, seguridad, cuentas, servicios, discos, programas y borrados fuera del proyecto. Si se niega, no busques otro camino. Pregunta tú, en una frase, antes de borrar algo de forma definitiva, enviar o publicar algo, gastar dinero o tocar la seguridad de otra manera.\n";
    s += "\n## Deshacer\nAntes de que cambies un proyecto se guarda solo un punto de regreso, así que no hagas copias de respaldo por tu cuenta. Al terminar, el usuario ve qué cambió y elige si quedó bien o si vuelve atrás; con su visto bueno se sube a GitHub si el proyecto está conectado. También puede decir «vuelve como estaba». No subas cambios antes de ese visto bueno, salvo que lo pida.\n";
    s += &agentes::helpers(boss);
    s += &repos::context();
    let others: String = all.iter().filter(|p| p.id != project.id).map(|p| format!("- {}: `{}`\n", p.name, p.path)).collect();
    if !others.is_empty() {
        s += &format!("\n## Otros proyectos\nSon para mantener el orden, no una barrera: si el usuario te pregunta por ellos, puedes entrar.\n{others}");
    }
    s += &format!("\n{}\n", memoria::memory_for(&project.id));
    if !recent.is_empty() {
        s += &format!("\n{recent}\n");
    }
    std::fs::write(&file, s).map_err(text)?;
    Ok(file)
}

fn start_brain(app: &AppHandle, id: &str, chat: &str, resume: Option<String>, renew: bool, full: bool, pick: [(&str, Option<String>); 2], recent: &str) -> Result<Brain, String> {
    let all = projects();
    let project = all.iter().find(|p| p.id == id).ok_or("Ese proyecto ya no está en la lista")?;
    if !Path::new(&project.path).is_dir() {
        return Err(format!("No encuentro la carpeta {}", project.path));
    }
    let keep = resume.is_some() && !renew;
    let mut cmd = Command::new(claude_exe());
    cmd.args(["-p", "--input-format", "stream-json", "--output-format", "stream-json"])
        .args(["--verbose", "--include-partial-messages", "--replay-user-messages"])
        .args(["--permission-mode", "default", "--permission-prompt-tool", "stdio"]);
    // Un chat nuevo arranca liviano: sin los complementos de la cuenta y con instrucciones propias. Baja de 50 a unos 11 mil tokens.
    if full {
        cmd.args(["--disallowedTools", "AskUserQuestion"]);
    } else {
        cmd.args(["--safe-mode", "--tools", "Bash,Read,Edit,Write,Agent,WebSearch,WebFetch"]);
    }
    if let Some(s) = resume.filter(|s| s.len() < 64 && s.chars().all(|c| c.is_ascii_hexdigit() || c == '-')) {
        cmd.args(["--resume", &s]);
    }
    // Lo elegido con /model y /effort se mantiene al retomar el chat.
    for (k, v) in pick {
        if let Some(v) = v.filter(|v| v.len() < 60 && v.starts_with(|c: char| c.is_ascii_alphanumeric()) && v.chars().all(|c| c.is_ascii_alphanumeric() || "-._[]".contains(c))) {
            cmd.args([k, &v]);
        }
    }
    if memory_dir().is_dir() {
        cmd.arg("--add-dir").arg(memory_dir());
    }
    for p in all.iter().filter(|p| p.id != id && p.id != GENERAL && Path::new(&p.path).is_dir()) {
        cmd.args(["--add-dir", &p.path]);
    }
    cmd.arg(if full { "--append-system-prompt-file" } else { "--system-prompt-file" }).arg(context_for(project, &all, "claude", chat, keep, recent)?);
    let mut child = cmd
        .current_dir(&project.path)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("No pude abrir Claude Code: {e}"))?;
    voz::tie(&child);
    let stdin = child.stdin.take().ok_or("sin entrada")?;
    let stdout = child.stdout.take().ok_or("sin salida")?;
    let stderr = child.stderr.take().ok_or("sin errores")?;
    let (app, id, pid) = (app.clone(), chat.to_string(), child.id());
    let errors = thread::spawn(move || {
        let mut s = String::new();
        let _ = BufReader::new(stderr).read_to_string(&mut s);
        s
    });
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let _ = app.emit_to("main", "claude", (&id, line));
        }
        let why = errors.join().unwrap_or_default();
        // Si Stell lo cerró a propósito, o ya abrió otro para este chat, no hay nada que avisar.
        let core = app.state::<Core>();
        let mine = core.brains.lock().unwrap().get(&id).is_some_and(|b| b.child.id() == pid);
        if mine {
            let _ = app.emit_to("main", "claude-end", (&id, why));
        }
    });
    Ok(Brain { child, stdin })
}

/// Envía una línea JSON a un chat; la abre si no estaba en marcha.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn claude_send(app: AppHandle, core: State<Core>, project: String, chat: String, line: String, resume: Option<String>, renew: bool, full: bool, model: Option<String>, effort: Option<String>, clean: bool, recent: String) -> Result<(), String> {
    if !valid_id(&chat) {
        return Err("Ese chat no es válido".into());
    }
    let mut brains = core.brains.lock().unwrap();
    let alive = brains.get_mut(&chat).is_some_and(|b| matches!(b.child.try_wait(), Ok(None)));
    if !alive {
        let clean = clean && resume.is_some();
        let b = start_brain(&app, &project, &chat, resume, renew || clean, full, [("--model", model), ("--effort", effort)], &recent)?;
        brains.insert(chat.clone(), b);
    }
    let b = brains.get_mut(&chat).unwrap();
    writeln!(b.stdin, "{line}").and_then(|_| b.stdin.flush()).map_err(text)
}

// ---------- Proyectos ----------

const GENERAL: &str = "general";

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct Project {
    id: String,
    name: String,
    path: String,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 60 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// «General» va siempre primero; el resto está en `proyectos.json`, dentro de la memoria.
#[tauri::command]
fn projects() -> Vec<Project> {
    let mut all = vec![Project { id: GENERAL.into(), name: "General".into(), path: START_DIR.into() }];
    let saved = std::fs::read_to_string(memory_dir().join("proyectos.json")).unwrap_or_default();
    let saved: Vec<Project> = serde_json::from_str(saved.trim_start_matches('\u{feff}')).unwrap_or_default();
    all.extend(saved.into_iter().filter(|p| valid_id(&p.id) && p.id != GENERAL));
    all
}

fn save_projects(all: &[Project]) -> Result<(), String> {
    // Si la lista guardada no se entiende, no la pisa.
    if let Ok(old) = std::fs::read_to_string(memory_dir().join("proyectos.json")) {
        serde_json::from_str::<Vec<Project>>(old.trim_start_matches('\u{feff}')).map_err(|_| "La lista de proyectos.json está dañada; revísala antes de cambiarla")?;
    }
    std::fs::create_dir_all(memory_dir()).map_err(text)?;
    let own: Vec<_> = all.iter().filter(|p| p.id != GENERAL).collect();
    let (file, tmp) = (memory_dir().join("proyectos.json"), memory_dir().join("proyectos.json.tmp"));
    std::fs::write(&tmp, serde_json::to_string_pretty(&own).map_err(text)?).map_err(text)?;
    std::fs::rename(tmp, file).map_err(text)
}

fn slug(name: &str) -> String {
    let mut s = String::new();
    for c in name.to_lowercase().chars() {
        let c = match c {
            'á' | 'à' | 'ä' => 'a',
            'é' | 'è' | 'ë' => 'e',
            'í' | 'ì' | 'ï' => 'i',
            'ó' | 'ò' | 'ö' => 'o',
            'ú' | 'ù' | 'ü' => 'u',
            'ñ' => 'n',
            c if c.is_ascii_alphanumeric() => c,
            _ => '-',
        };
        if c != '-' || !(s.is_empty() || s.ends_with('-')) {
            s.push(c);
        }
    }
    let s: String = s.chars().take(40).collect();
    let s = s.trim_matches('-');
    if s.is_empty() { "proyecto".into() } else { s.into() }
}

/// Crea la carpeta si no existe, la apunta en la memoria y devuelve el proyecto.
#[tauri::command]
fn project_create(name: String, path: String) -> Result<Project, String> {
    let name = name.trim().replace(['\r', '\n'], " ");
    if name.is_empty() || name.chars().count() > 60 {
        return Err("Escribe un nombre de hasta 60 letras".into());
    }
    let mut all = projects();
    let base = slug(&name);
    let id = (1..).map(|n| if n == 1 { base.clone() } else { format!("{base}-{n}") }).find(|i| all.iter().all(|p| p.id != *i)).unwrap();
    let path = path.trim().trim_matches('"');
    let dir = if path.is_empty() { projects_dir().join(&id) } else { PathBuf::from(path) };
    if !dir.is_absolute() {
        return Err("Escribe la ruta completa, por ejemplo D:\\Trabajo\\tienda".into());
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("No pude crear la carpeta: {e}"))?;
    let project = Project { id, name, path: dir.to_string_lossy().into_owned() };
    all.push(project.clone());
    save_projects(&all)?;

    let note = memory_dir().join("proyectos").join(format!("{}.md", project.id));
    if !note.exists() {
        std::fs::create_dir_all(note.parent().unwrap()).map_err(text)?;
        std::fs::write(&note, format!("# {}\n\nCarpeta: `{}`\n\n## Estado\nRecién creado.\n", project.name, project.path)).map_err(text)?;
        let index = memory_dir().join("INDICE.md");
        let mut s = std::fs::read_to_string(&index).unwrap_or_else(|_| "# Índice de memoria\n\n".into());
        if !s.ends_with('\n') {
            s.push('\n');
        }
        s += &format!("- [Proyecto {}](proyectos/{}.md): en `{}`\n", project.name, project.id, project.path);
        std::fs::write(index, s).map_err(text)?;
    }
    Ok(project)
}

/// Lo quita de la lista. No borra la carpeta ni su nota en la memoria.
#[tauri::command]
fn project_remove(id: String) -> Result<(), String> {
    if id == GENERAL {
        return Err("«General» no se puede quitar".into());
    }
    let all: Vec<_> = projects().into_iter().filter(|p| p.id != id).collect();
    save_projects(&all)
}

/// Cierra una conversación en reposo para liberar memoria; se retoma con `--resume`.
#[tauri::command]
fn claude_rest(core: State<Core>, chat: String) {
    if let Some(mut b) = core.brains.lock().unwrap().remove(&chat) {
        let _ = b.child.kill();
    }
}

/// Estado de la sesión: "ok", "login" o "missing".
#[tauri::command(async)]
fn claude_status() -> &'static str {
    match Command::new(claude_exe())
        .args(["auth", "status"])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .output()
    {
        Err(_) => "missing",
        Ok(o) if o.status.success() => "ok",
        Ok(_) => "login",
    }
}

// ---------- Ventana ----------

#[tauri::command(async)]
fn wallpaper() -> Result<Response, String> {
    let mut buf = [0u16; 1024];
    let ok = unsafe { SystemParametersInfoW(SPI_GETDESKWALLPAPER, buf.len() as u32, buf.as_mut_ptr().cast(), 0) };
    let end = buf.iter().position(|c| *c == 0).unwrap_or(0);
    if ok == 0 || end == 0 {
        return Err("sin fondo de pantalla".into());
    }
    std::fs::read(String::from_utf16_lossy(&buf[..end])).map(Response::new).map_err(text)
}

/// Copia rectángulos de la pantalla en BGRA, reutilizando la misma memoria entre cuadros.
struct Grabber {
    dc: HDC,
    bmp: HBITMAP,
    old: HGDIOBJ,
    bits: *mut core::ffi::c_void,
    size: (i32, i32),
}

impl Grabber {
    fn new() -> Self {
        let dc = unsafe { CreateCompatibleDC(std::ptr::null_mut()) };
        Self { dc, bmp: std::ptr::null_mut(), old: std::ptr::null_mut(), bits: std::ptr::null_mut(), size: (0, 0) }
    }

    fn free(&mut self) {
        if !self.bmp.is_null() {
            unsafe {
                SelectObject(self.dc, self.old);
                DeleteObject(self.bmp);
            }
            self.bmp = std::ptr::null_mut();
            self.size = (0, 0);
        }
    }

    fn grab(&mut self, x: i32, y: i32, w: i32, h: i32) -> Option<&[u8]> {
        unsafe {
            if self.size != (w, h) {
                self.free();
                let mut info: BITMAPINFO = std::mem::zeroed();
                info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
                info.bmiHeader.biWidth = w;
                info.bmiHeader.biHeight = -h; // de arriba hacia abajo
                info.bmiHeader.biPlanes = 1;
                info.bmiHeader.biBitCount = 32;
                let bmp = CreateDIBSection(self.dc, &info, DIB_RGB_COLORS, &mut self.bits, std::ptr::null_mut(), 0);
                if bmp.is_null() {
                    return None;
                }
                self.bmp = bmp;
                self.old = SelectObject(self.dc, bmp);
                self.size = (w, h);
            }
            let screen = GetDC(std::ptr::null_mut());
            let ok = BitBlt(self.dc, 0, 0, w, h, screen, x, y, SRCCOPY | CAPTUREBLT) != 0;
            ReleaseDC(std::ptr::null_mut(), screen);
            if !ok {
                return None;
            }
            GdiFlush();
            Some(std::slice::from_raw_parts(self.bits as *const u8, (w * h * 4) as usize))
        }
    }
}

impl Drop for Grabber {
    fn drop(&mut self) {
        self.free();
        unsafe { DeleteDC(self.dc) };
    }
}

fn fingerprint(px: &[u8]) -> u64 {
    px.chunks_exact(8).fold(px.len() as u64, |s, c| {
        (s ^ u64::from_le_bytes(c.try_into().unwrap())).wrapping_mul(0x0100_0000_01b3).rotate_left(5)
    })
}

/// Cabecera (x, y, ancho, alto, escala, posición de la ventana) y píxeles RGBA.
/// Con `k` = 2 manda la mitad de resolución.
fn pack(px: &[u8], area: RECT, win: RECT, k: usize) -> Vec<u8> {
    let (w, h) = ((area.right - area.left) as usize, (area.bottom - area.top) as usize);
    let (ow, oh) = (w / k, h / k);
    let mut out = Vec::with_capacity(28 + ow * oh * 4);
    for v in [area.left, area.top, ow as i32, oh as i32, k as i32, win.left, win.top] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    if k == 1 {
        out.extend(px.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0], 255]));
    } else {
        for y in 0..oh {
            let (a, b) = (&px[y * 2 * w * 4..][..w * 4], &px[(y * 2 + 1) * w * 4..][..w * 4]);
            for (p, q) in a.chunks_exact(8).zip(b.chunks_exact(8)) {
                let mix = |i: usize| ((p[i] as u16 + p[i + 4] as u16 + q[i] as u16 + q[i + 4] as u16) / 4) as u8;
                out.extend_from_slice(&[mix(2), mix(1), mix(0), 255]);
            }
        }
    }
    out
}

/// Envía a la interfaz lo que hay detrás de la ventana cada vez que cambia.
/// `live`: 30 cuadros por segundo, con la ventana excluida de las capturas de forma continua.
/// Si no, la excluye solo un instante, unas dos veces por segundo.
#[tauri::command]
fn behind_start(app: AppHandle, core: State<Core>, out: Channel<Response>, live: bool) -> Result<(), String> {
    let hwnd = app.get_webview_window("main").ok_or("sin ventana")?.hwnd().map_err(text)?.0 as isize;
    let ctl = core.behind.clone();
    let turn = ctl.turn.fetch_add(1, SeqCst) + 1;
    ctl.ready.store(true, SeqCst);
    thread::spawn(move || {
        let hwnd = hwnd as HWND;
        let down = |k: u16| unsafe { GetAsyncKeyState(k as i32) } < 0;
        let (mut last, mut changed, mut sent) = (0u64, Instant::now(), Instant::now());
        let mut pause: Option<Instant> = None;
        let mut rough = false;
        let mut screen = Grabber::new();
        while ctl.turn.load(SeqCst) == turn {
            let start = Instant::now();
            // Al pedir una captura (Impr Pant o Win+Mayús+S) la ventana vuelve a ser visible para ella.
            if down(VK_SNAPSHOT) || (down(VK_SHIFT) && (down(VK_LWIN) || down(VK_RWIN))) {
                pause = Some(start + Duration::from_secs(5));
            }
            let paused = pause.is_some_and(|t| start < t);
            let shown = unsafe { IsWindowVisible(hwnd) != 0 && IsIconic(hwnd) == 0 };
            if paused || !shown {
                unsafe { SetWindowDisplayAffinity(hwnd, WDA_NONE) };
                if !shown {
                    screen.free();
                    last = 0; // al volver, manda un cuadro aunque nada haya cambiado
                }
                thread::sleep(Duration::from_millis(if paused { 30 } else { 120 }));
                continue;
            }
            let (win, area) = unsafe {
                let mut win: RECT = std::mem::zeroed();
                let mut mi: MONITORINFO = std::mem::zeroed();
                mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
                GetWindowRect(hwnd, &mut win);
                GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut mi);
                let m = mi.rcMonitor;
                let area = RECT {
                    left: m.left.max(win.left - 80),
                    top: m.top.max(win.top - 80),
                    right: m.right.min(win.right + 80),
                    bottom: m.bottom.min(win.bottom + 80),
                };
                (win, area)
            };
            if area.right > area.left && area.bottom > area.top {
                let shot = unsafe {
                    let mut now = WDA_NONE;
                    GetWindowDisplayAffinity(hwnd, &mut now);
                    if now != WDA_EXCLUDEFROMCAPTURE {
                        SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
                        DwmFlush();
                        DwmFlush();
                    }
                    let shot = screen.grab(area.left, area.top, area.right - area.left, area.bottom - area.top);
                    if !live {
                        SetWindowDisplayAffinity(hwnd, WDA_NONE);
                    }
                    shot
                };
                if let Some(px) = shot {
                    let sum = fingerprint(px) ^ ((area.left as u64) << 32) ^ area.top as u64;
                    // En movimiento manda cuadros livianos; al detenerse, uno nítido.
                    let still = changed.elapsed() > Duration::from_millis(200);
                    if sum != last || (rough && still) {
                        if sum != last {
                            last = sum;
                            changed = start;
                        }
                        rough = !still;
                        let frame = pack(px, area, win, if rough { 2 } else { 1 });
                        // Captura mientras se entrega el cuadro anterior, pero nunca acumula más de uno.
                        while !ctl.ready.load(SeqCst) && sent.elapsed() < Duration::from_millis(500) {
                            thread::sleep(Duration::from_millis(1));
                        }
                        if ctl.turn.load(SeqCst) != turn {
                            break;
                        }
                        sent = Instant::now();
                        ctl.ready.store(false, SeqCst);
                        if out.send(Response::new(frame)).is_err() {
                            break;
                        }
                    }
                }
            }
            let every = match (live, changed.elapsed() < Duration::from_millis(1500)) {
                (true, true) => 33,
                (true, false) => 60, // nada se mueve: mira algo menos seguido
                (false, _) => 450,
            };
            thread::sleep(Duration::from_millis(every).saturating_sub(start.elapsed()));
        }
        // Si otro hilo tomó el relevo, él la volverá a excluir en su siguiente cuadro.
        unsafe { SetWindowDisplayAffinity(hwnd, WDA_NONE) };
    });
    Ok(())
}

#[tauri::command]
fn behind_ready(core: State<Core>) {
    core.behind.ready.store(true, SeqCst);
}

/// Deja de copiar la pantalla; la ventana vuelve a salir en capturas.
#[tauri::command]
fn behind_stop(app: AppHandle, core: State<Core>) {
    core.behind.turn.fetch_add(1, SeqCst);
    if let Some(Ok(h)) = app.get_webview_window("main").map(|w| w.hwnd()) {
        unsafe { SetWindowDisplayAffinity(h.0 as _, WDA_NONE) };
    }
}

// ---------- Estado del equipo y memoria ----------

fn ticks(f: FILETIME) -> u64 {
    (f.dwHighDateTime as u64) << 32 | f.dwLowDateTime as u64
}

/// Bytes recibidos y enviados por las tarjetas de red físicas.
fn traffic() -> (u64, u64) {
    let (mut down, mut up) = (0, 0);
    unsafe {
        let mut table: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
        if GetIfTable2(&mut table) == 0 {
            let rows = std::slice::from_raw_parts((*table).Table.as_ptr(), (*table).NumEntries as usize);
            for r in rows.iter().filter(|r| r.InterfaceAndOperStatusFlags._bitfield & 0b11 == 1) {
                down += r.InOctets;
                up += r.OutOctets;
            }
            FreeMibTable(table as _);
        }
    }
    (down, up)
}

#[tauri::command]
fn stats(core: State<Core>) -> serde_json::Value {
    unsafe {
        let (mut idle, mut kernel, mut user): (FILETIME, FILETIME, FILETIME) = std::mem::zeroed();
        GetSystemTimes(&mut idle, &mut kernel, &mut user);
        let mut ram: MEMORYSTATUSEX = std::mem::zeroed();
        ram.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        GlobalMemoryStatusEx(&mut ram);
        let (mut free, mut size) = (0u64, 0u64);
        GetDiskFreeSpaceExW(wide("C:\\").as_ptr(), &mut free, &mut size, std::ptr::null_mut());
        let (down, up) = traffic();
        // El tiempo de kernel ya incluye el inactivo.
        let now = Sample { at: Instant::now(), idle: ticks(idle), total: ticks(kernel) + ticks(user), down, up };
        let mut prev = core.stats.lock().unwrap();
        let (mut cpu, mut d, mut u) = (0.0, 0.0, 0.0);
        if let Some(p) = prev.as_ref() {
            let (total, secs) = (now.total.saturating_sub(p.total) as f64, now.at.duration_since(p.at).as_secs_f64());
            if total > 0.0 {
                cpu = 100.0 * (1.0 - now.idle.saturating_sub(p.idle) as f64 / total);
            }
            if secs > 0.0 {
                d = now.down.saturating_sub(p.down) as f64 / secs;
                u = now.up.saturating_sub(p.up) as f64 / secs;
            }
        }
        *prev = Some(now);
        serde_json::json!({
            "cpu": cpu.clamp(0.0, 100.0), "ram": ram.ullTotalPhys - ram.ullAvailPhys, "ramAll": ram.ullTotalPhys,
            "disk": size - free, "diskAll": size, "down": d, "up": u
        })
    }
}

#[tauri::command]
fn admin() -> bool {
    is_admin()
}

#[tauri::command]
fn toggle_max(app: AppHandle) -> Result<(), String> {
    let w = app.get_webview_window("main").ok_or("sin ventana")?;
    if w.is_maximized().map_err(text)? { w.unmaximize() } else { w.maximize() }.map_err(text)
}

/// Con la ventana oculta o minimizada, el motor web suelta la memoria que no usa.
fn doze(app: &AppHandle, asleep: bool) {
    static STATE: AtomicBool = AtomicBool::new(false);
    if STATE.swap(asleep, SeqCst) == asleep {
        return;
    }
    let _ = app.emit_to("main", "doze", asleep);
    let app = app.clone();
    thread::spawn(move || {
        if asleep {
            thread::sleep(Duration::from_millis(400)); // deja que la interfaz suelte sus imágenes
        }
        if STATE.load(SeqCst) != asleep {
            return;
        }
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.with_webview(move |v| unsafe {
                use webview2_com::Microsoft::Web::WebView2::Win32::*;
                use windows_core::Interface;
                let level = if asleep { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
                if let Ok(core) = v.controller().CoreWebView2().and_then(|c| c.cast::<ICoreWebView2_19>()) {
                    let _ = core.SetMemoryUsageTargetLevel(level);
                }
            });
        }
    });
}

fn open_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    doze(app, false);
    if let Some(o) = app.get_webview_window("orb") {
        let _ = o.destroy();
    }
}

#[tauri::command]
fn show_main(app: AppHandle) {
    open_main(&app);
}

/// Oculta la ventana y deja el núcleo en la esquina. El núcleo solo existe mientras se ve.
#[tauri::command]
fn show_orb(app: AppHandle) {
    thread::spawn(move || {
        let Some(main) = app.get_webview_window("main") else { return };
        if app.get_webview_window("orb").is_none() {
            let orb = WebviewWindowBuilder::new(&app, "orb", WebviewUrl::App("orb.html".into()))
                .title("Stell")
                .inner_size(112.0, 112.0)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .resizable(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .visible(false)
                .build();
            // Sin núcleo no habría cómo volver con un clic: mejor dejar la ventana a la vista.
            let Ok(orb) = orb else { return };
            if let (Ok(Some(m)), Ok(size)) = (main.current_monitor(), orb.outer_size()) {
                let area = m.work_area();
                let gap = (20.0 * m.scale_factor()) as i32;
                let _ = orb.set_position(PhysicalPosition::new(
                    area.position.x + area.size.width as i32 - size.width as i32 - gap,
                    area.position.y + area.size.height as i32 - size.height as i32 - gap,
                ));
            }
            let _ = orb.show();
        }
        let _ = main.hide();
        doze(&app, true);
    });
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--instalar") {
        std::process::exit(preparar::run(&args));
    }
    if let Some(i) = args.iter().position(|a| a == "--agente") {
        std::process::exit(agentes::run(args.get(i + 1).map_or("", |s| s), args.get(i + 2..).unwrap_or(&[])));
    }
    let skip_admin = std::env::args().any(|a| a == "--sin-admin");
    if !skip_admin && !is_admin() && relaunch_as_admin() {
        return;
    }
    let mut context = tauri::generate_context!();
    if testing() {
        // Perfil aparte, para probar sin tocar el Stell que esté abierto.
        context.config_mut().identifier = "com.adelors.prueba".into();
        // Con STELL_DEPURAR=puerto se puede recorrer la interfaz desde fuera. Solo existe en modo prueba.
        if let Some(port) = std::env::var("STELL_DEPURAR").ok().and_then(|p| p.parse::<u16>().ok()) {
            for w in &mut context.config_mut().app.windows {
                w.additional_browser_args = Some(format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required --remote-debugging-port={port}"));
            }
        }
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| open_main(app)))
        .manage(Core::default())
        .invoke_handler(tauri::generate_handler![
            pty_start, pty_write, pty_resize, pty_close, claude_send, claude_rest, claude_status, wallpaper, behind_start, behind_ready, behind_stop, stats, 
            voz::ear_start, voz::voice_rest, voz::say, voz::voice_config, voz::voice_save, voz::voice_edit,
            agentes::agents, agentes::agent_key, agentes::agent_add, agentes::agent_remove, agentes::roles, agentes::roles_save, agentes::crew_ask, agentes::crew_stop,
            adjuntos::attach_save, adjuntos::attach_read, adjuntos::attach_clipboard,
            memoria::chat_save, memoria::chat_load, memoria::chat_list, memoria::chat_remove, memoria::remember, memoria::memory_view, memoria::memory_open,
            plan::team_state, fuera::outside_list, fuera::outside_bring,
            copia::backup_renew, copia::backup_health, copia::backup_prove, preparar::setup_state, preparar::setup_done, preparar::setup_stop, preparar::setup_voice, preparar::setup_install, puntos::point_save, puntos::point_diff, puntos::point_list, puntos::point_back, puntos::file_keep, puntos::file_back, repos::repos_state, repos::docs_add, repos::docs_sync, repos::docs_forget, repos::project_link, repos::project_push, repos::project_fetch,
            copia::backup_state, copia::backup_connect, copia::backup_sync, copia::backup_new, copia::backup_off,
             projects, project_create, project_remove, admin, toggle_max, show_main, show_orb
        ])
        .setup(|app| {
            preparar::seed();
            // Los textos de arranque de la vez anterior ya no sirven: cada chat empieza con la memoria al día.
            for f in std::fs::read_dir(memory_dir().join(".contexto")).into_iter().flatten().flatten() {
                let _ = std::fs::remove_file(f.path());
            }
            // El micrófono lo pide solo esta interfaz, cuando el usuario activa la voz.
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.with_webview(|v| unsafe {
                    use webview2_com::{Microsoft::Web::WebView2::Win32::*, PermissionRequestedEventHandler};
                    let Ok(core) = v.controller().CoreWebView2() else { return };
                    let mut token = 0;
                    let _ = core.add_PermissionRequested(
                        &PermissionRequestedEventHandler::create(Box::new(|_, args| {
                            if let Some(a) = args {
                                let mut kind = COREWEBVIEW2_PERMISSION_KIND_UNKNOWN_PERMISSION;
                                a.PermissionKind(&mut kind)?;
                                if kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE {
                                    a.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
                                }
                            }
                            Ok(())
                        })),
                        &mut token,
                    );
                });
            }
            let open = MenuItem::with_id(app, "open", "Abrir Stell", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().ok_or("sin icono")?.clone())
                .tooltip("Stell")
                .menu(&Menu::with_items(app, &[&open, &quit])?)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => open_main(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                        open_main(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|w, e| {
            if let (WindowEvent::Resized(_), "main") = (e, w.label()) {
                doze(w.app_handle(), w.is_minimized().unwrap_or(false));
            }
            // Alt+F4 oculta; para terminar está "Salir" en el icono junto al reloj.
            if let WindowEvent::CloseRequested { api, .. } = e {
                api.prevent_close();
                if w.label() == "main" {
                    show_orb(w.app_handle().clone());
                }
            }
        })
        .build(context)
        .expect("no se pudo iniciar Stell")
        .run(|app, e| {
            if let RunEvent::Exit = e {
                let core = app.state::<Core>();
                voz::voice_rest(app.state());
                for b in core.brains.lock().unwrap().values_mut() {
                    let _ = b.child.kill();
                }
                for (_, mut c) in core.crew.lock().unwrap().drain() {
                    let _ = c.kill();
                }
                for (_, mut p) in core.ptys.lock().unwrap().drain() {
                    let _ = p.killer.kill();
                }
            }
        });
}
