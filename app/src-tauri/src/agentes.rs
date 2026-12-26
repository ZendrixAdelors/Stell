//! Agentes de otras marcas: cuáles hay, si tienen sesión y su clave cifrada.
//! La clave se cifra con la cuenta de Windows (DPAPI) y nunca vuelve a la interfaz ni a Claude.

use crate::{memory_dir, testing, text, valid_id, Core, CREATE_NO_WINDOW};
use tauri::{AppHandle, Emitter, Manager, State};
use std::{
    io::{BufRead, BufReader, Read, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB},
};

#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Agent {
    pub id: String,
    pub name: String,
    /// Programa que se ejecuta; en los agregados a mano puede llevar opciones.
    pub command: String,
    /// Variable de entorno en la que espera su clave.
    pub env: String,
    #[serde(default)]
    pub login: String,
    #[serde(default)]
    pub install: String,
    #[serde(default)]
    pub own: bool,
}

fn preset(id: &str, name: &str, command: &str, env: &str, login: &str, install: &str) -> Agent {
    let s = String::from;
    Agent { id: s(id), name: s(name), command: s(command), env: s(env), login: s(login), install: s(install), own: false }
}

fn list_file() -> PathBuf {
    memory_dir().join("agentes.json")
}

pub fn all() -> Vec<Agent> {
    let mut v = vec![
        preset("codex", "Codex", "codex", "CODEX_API_KEY", "codex login", "npm install -g @openai/codex"),
        preset("antigravity", "Antigravity", "agy", "GEMINI_API_KEY", "agy login", "irm https://antigravity.google/cli/install.ps1 | iex"),
        preset("opencode", "OpenCode", "opencode run", "OPENCODE_API_KEY", "opencode auth login", "npm install -g @opencode/cli"),
        preset("local", "Modelo local", "local", "", "", ""),
    ];
    let saved = std::fs::read_to_string(list_file()).unwrap_or_default();
    let saved: Vec<Agent> = serde_json::from_str(saved.trim_start_matches('\u{feff}')).unwrap_or_default();
    v.extend(saved.into_iter().filter(|a| valid_id(&a.id) && valid_env(&a.env)).map(|a| Agent { own: true, ..a }));
    v
}

fn valid_env(s: &str) -> bool {
    s.is_empty() || (s.len() < 60 && s.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_') && s.contains("KEY") | s.contains("TOKEN"))
}

/// Busca un programa en el PATH y en las carpetas donde se instalan estos agentes.
pub fn find(program: &str) -> Option<PathBuf> {
    let p = Path::new(program);
    if p.is_absolute() {
        return p.is_file().then(|| p.into());
    }
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|v| std::env::split_paths(&v).collect()).unwrap_or_default();
    for (var, rest) in [("LOCALAPPDATA", "agy\\bin"), ("APPDATA", "npm")] {
        dirs.extend(std::env::var_os(var).map(|d| Path::new(&d).join(rest)));
    }
    dirs.iter().flat_map(|d| ["exe", "cmd"].map(|x| d.join(format!("{program}.{x}")))).find(|f| f.is_file())
}

/// Separa «programa opciones»; respeta un programa entre comillas.
fn split(command: &str) -> (String, Vec<String>) {
    let c = command.trim();
    if let Some((a, b)) = c.strip_prefix('"').and_then(|r| r.split_once('"')) {
        return (a.into(), b.split_whitespace().map(Into::into).collect());
    }
    let mut w = c.split_whitespace().map(String::from);
    (w.next().unwrap_or_default(), w.collect())
}

pub fn exe(a: &Agent) -> Option<PathBuf> {
    if a.id == "local" && !a.own {
        return crate::local::engine().and_then(|_| std::env::current_exe().ok());
    }
    find(&split(&a.command).0)
}

// ---------- Claves ----------

fn key_file(id: &str) -> PathBuf {
    // Fuera de la memoria, para que nunca viaje en su respaldo.
    let base = if testing() { memory_dir() } else { PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default()).join("Adelors") };
    base.join("claves").join(format!("{id}.clave"))
}

fn dpapi(data: &[u8], lock: bool) -> Result<Vec<u8>, String> {
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
        let mut out: CRYPT_INTEGER_BLOB = std::mem::zeroed();
        let ok = if lock {
            CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        } else {
            CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        };
        if ok == 0 {
            return Err("Windows no pudo cifrar o descifrar la clave".into());
        }
        let bytes = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
        let v = bytes.to_vec();
        bytes.fill(0);
        LocalFree(out.pbData as _);
        Ok(v)
    }
}

/// Clave en claro, solo para dársela al programa de ese agente al abrirlo.
pub fn key(id: &str) -> Option<String> {
    String::from_utf8(dpapi(&std::fs::read(key_file(id)).ok()?, false).ok()?).ok()
}

/// Antigravity solo usa la clave si su configuración lo indica.
fn provider(a: &Agent, on: bool) -> Result<(), String> {
    if a.id != "antigravity" || a.own || testing() {
        return Ok(());
    }
    let file = PathBuf::from(std::env::var_os("USERPROFILE").unwrap_or_default()).join(".gemini\\antigravity-cli\\settings.json");
    let old = std::fs::read_to_string(&file).unwrap_or_default();
    if old.is_empty() && !on {
        return Ok(());
    }
    let mut v: serde_json::Value = if old.trim().is_empty() { serde_json::json!({}) } else { serde_json::from_str(old.trim_start_matches('\u{feff}')).map_err(|_| "No entiendo la configuración de Antigravity; no la cambié")? };
    let m = v.as_object_mut().ok_or("No entiendo la configuración de Antigravity; no la cambié")?;
    if on {
        m.insert("modelProvider".into(), "gemini".into());
    } else if m.get("modelProvider").is_some_and(|p| p == "gemini") {
        m.remove("modelProvider");
    }
    std::fs::create_dir_all(file.parent().unwrap()).map_err(text)?;
    std::fs::write(file, serde_json::to_string_pretty(&v).map_err(text)?).map_err(text)
}

// ---------- Órdenes de la interfaz ----------

#[tauri::command(async)]
pub fn agents() -> Vec<serde_json::Value> {
    all()
        .into_iter()
        .map(|a| {
            let path = exe(&a);
            // Los dos responden 0 si hay una sesión iniciada.
            let check: Option<&[&str]> = match a.id.as_str() {
                "codex" if !a.own => Some(&["login", "status"]),
                "antigravity" if !a.own => Some(&["login", "--status"]),
                _ => None,
            };
            let logged = path.as_ref().zip(check).map(|(p, args)| {
                Command::new(p).args(args).creation_flags(CREATE_NO_WINDOW).stdin(Stdio::null()).output().is_ok_and(|o| o.status.success())
            });
            serde_json::json!({ "id": a.id, "name": a.name, "command": a.command, "env": a.env, "login": a.login, "install": a.install,
                "own": a.own, "level": level(&a, &roles()), "folder": if a.id == "local" { crate::local::folder().to_string_lossy().into_owned() } else { String::new() }, "installed": path.is_some(), "logged": logged, "key": key_file(&a.id).is_file() })
        })
        .collect()
}

#[tauri::command]
pub fn agent_key(id: String, key: String) -> Result<(), String> {
    let a = all().into_iter().find(|a| a.id == id).ok_or("No conozco ese agente")?;
    let file = key_file(&a.id);
    let key = key.trim();
    if key.is_empty() {
        if file.exists() {
            std::fs::remove_file(file).map_err(text)?;
        }
        return provider(&a, false);
    }
    if a.env.is_empty() || key.len() > 4000 || key.chars().any(char::is_control) {
        return Err("Esa clave no parece válida".into());
    }
    std::fs::create_dir_all(file.parent().unwrap()).map_err(text)?;
    std::fs::write(file, dpapi(key.as_bytes(), true)?).map_err(text)?;
    let mut r = rests();
    r.remove(&a.id);
    let _ = std::fs::write(memory_dir().join("equipo.json"), serde_json::to_string(&r).map_err(text)?);
    provider(&a, true)
}

#[tauri::command]
pub fn agent_add(name: String, command: String, env: String) -> Result<(), String> {
    let clean = |s: &str| s.trim().replace(['\r', '\n'], " ");
    let (name, command, env) = (clean(&name), clean(&command), clean(&env).to_uppercase());
    if name.is_empty() || name.chars().count() > 40 || command.is_empty() {
        return Err("Escribe el nombre y el comando".into());
    }
    if !valid_env(&env) {
        return Err("La variable debe parecerse a OPENAI_API_KEY".into());
    }
    let mut v = all();
    let id = crate::slug(&name);
    if v.iter().any(|a| a.id == id) {
        return Err("Ya hay un agente con ese nombre".into());
    }
    v.push(Agent { id, name, command, env, login: String::new(), install: String::new(), own: true });
    save(&v)
}

#[tauri::command]
pub fn agent_remove(id: String) -> Result<(), String> {
    let mut v = all();
    if !v.iter().any(|a| a.id == id && a.own) {
        return Err("Ese agente no se puede quitar".into());
    }
    v.retain(|a| a.id != id);
    save(&v)?;
    let _ = std::fs::remove_file(key_file(&id));
    Ok(())
}

fn save(v: &[Agent]) -> Result<(), String> {
    std::fs::create_dir_all(memory_dir()).map_err(text)?;
    let own: Vec<_> = v.iter().filter(|a| a.own).collect();
    std::fs::write(list_file(), serde_json::to_string_pretty(&own).map_err(text)?).map_err(text)
}

// ---------- Quién dirige y quiénes ayudan ----------

#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Roles {
    pub orquestador: String,
    /// Agentes instalados que no deben recibir tareas.
    #[serde(default)]
    pub sin: Vec<String>,
    /// Nivel elegido a mano: "sub", "agente" o "apoyo".
    #[serde(default)]
    pub niveles: std::collections::BTreeMap<String, String>,
    /// Carpeta de los modelos locales; vacía es la de siempre.
    #[serde(default)]
    pub modelos: String,
}

/// Quién va primero. Lo pesado empieza por el suborquestador y no baja a los de apoyo, que son lentos y simples.
pub fn level(a: &Agent, r: &Roles) -> String {
    let auto = if a.own { "agente" } else { match a.id.as_str() { "codex" => "sub", "opencode" | "local" => "apoyo", _ => "agente" } };
    r.niveles.get(&a.id).filter(|n| ["sub", "agente", "apoyo"].contains(&n.as_str())).cloned().unwrap_or(auto.into())
}

fn ranks(heavy: bool) -> &'static [&'static str] {
    if heavy { &["sub", "agente"] } else { &["agente", "sub", "apoyo"] }
}

#[tauri::command]
pub fn roles() -> Roles {
    let s = std::fs::read_to_string(memory_dir().join("orquesta.json")).unwrap_or_default();
    serde_json::from_str(s.trim_start_matches('\u{feff}')).unwrap_or(Roles { orquestador: "claude".into(), sin: vec![], niveles: Default::default(), modelos: String::new() })
}

#[tauri::command]
pub fn roles_save(roles: Roles) -> Result<(), String> {
    if roles.orquestador != "claude" && !all().iter().any(|a| a.id == roles.orquestador && exe(a).is_some()) {
        return Err("Ese agente no está instalado".into());
    }
    std::fs::create_dir_all(memory_dir()).map_err(text)?;
    std::fs::write(memory_dir().join("orquesta.json"), serde_json::to_string_pretty(&roles).map_err(text)?).map_err(text)
}

/// Cómo reparte trabajo quien dirige, para gastar primero la cuota de los demás.
pub fn helpers(boss: &str) -> String {
    let me = std::env::current_exe().map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default();
    let off = roles().sin;
    let r = roles();
    let v: Vec<(String, String)> = all().into_iter().filter(|a| a.id != boss && !off.contains(&a.id) && exe(a).is_some()).map(|a| (level(&a, &r), a.name)).collect();
    let who = |n: &str| v.iter().filter(|x| x.0 == n).map(|x| x.1.as_str()).collect::<Vec<_>>().join(", ");
    let mut s = String::from("\n## Repartir una tarea grande\nLo breve hazlo tú. Reparte solo si hay piezas que puedan avanzar a la vez, con los agentes que hagan falta para avanzar rápido. No hay un máximo, pero cada uno gasta: ninguno sin una pieza clara.\n1. Divide por piezas que encajen. Un componente de Angular: uno el HTML y el CSS, otro la lógica, otro las pruebas.\n2. Escribe antes el contrato: nombres exactos de clases, propiedades, eventos, tipos, servicios y estilos que comparten. Así cada uno anticipa lo que hará el otro sin esperarlo.\n3. Cada archivo tiene un solo dueño. Si una pieza necesita otra terminada, va después.\n4. Al volver, revisa dónde se unen las piezas y pruébalo. Si algo se cruza, manda solo esa corrección, ya ordenada, sin repetir lo demás.\n");
    if v.is_empty() {
        s += "Usa tus subagentes en un mismo mensaje. Dale a cada uno el plan completo, el contrato y sus archivos, y elige `model: sonnet`, o `haiku` si es simple. No hay agentes de otras marcas instalados: si el usuario quiere gastar menos de tu cuota, dile que puede instalarlos en Configuración, Agentes. No los instales por tu cuenta.\n";
        return s;
    }
    let test = if testing() { "--prueba " } else { "" };
    s + &format!(
        "\nPrimero gastan los demás: cada agente externo usa su propia cuota, así que van antes que tus subagentes. Stell sigue este orden y releva al que se queda sin cuota o demora:\n- Tareas normales: agentes ({}), suborquestador ({}), apoyo ({}).\n- Tareas pesadas, con `\"peso\":\"pesada\"`: suborquestador, luego agentes. Son las que exigen criterio, pero no el tuyo.\n- Tú: planificar, decidir lo difícil, unir y revisar. Tus subagentes, solo si nadie más pudo.\nUsa Bash en la carpeta del proyecto, con `run_in_background: true` si son varias tareas; te avisará al terminar, no lo consultes mientras tanto:\n```\n\"{me}\" {test}--agente equipo <<'FIN'\n{{\"objetivo\":\"\",\"contrato\":\"\",\"tareas\":[{{\"nombre\":\"\",\"rol\":\"\",\"hace\":\"\",\"archivos\":[],\"despues\":[],\"peso\":\"normal\",\"listo_cuando\":\"\"}}]}}\nFIN\n```\nPara un solo encargo, sin `tareas`: `{{\"objetivo\":\"\",\"contexto\":\"\",\"archivos\":[],\"peso\":\"normal\",\"listo_cuando\":\"\"}}`, con timeout de 600000.\nEl plan debe entenderse solo y ser corto: decisiones tomadas y rutas exactas. Sale a otras empresas, así que no incluyas claves ni datos personales. Si termina con código {NOBODY}, haz lo que falte con tus subagentes y el mismo contrato. Nunca intentes leer sus claves.\n",
        who("agente"), who("sub"), who("apoyo")
    )
}

/// Conversación con un orquestador que no es Claude. Su respuesta llega a la interfaz con el mismo formato.
#[tauri::command]
pub fn crew_ask(app: AppHandle, core: State<Core>, project: String, chat: String, agent: String, history: String, message: String) -> Result<(), String> {
    let all = crate::projects();
    let p = all.iter().find(|p| p.id == project).ok_or("Ese proyecto ya no está en la lista")?;
    let rules = std::fs::read_to_string(crate::context_for(p, &all, &agent, &format!("otro-{project}"), false, "")?).map_err(text)?;
    let order = format!("{rules}\n## Conversación reciente\n{history}\n## Mensaje nuevo del usuario\n{message}\n");
    let mut cmd = Command::new(std::env::current_exe().map_err(text)?);
    if testing() {
        cmd.arg("--prueba");
    }
    let mut child = cmd
        .args(["--agente", &agent])
        .current_dir(&p.path)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(text)?;
    crate::voz::tie(&child);
    let (mut i, o, mut e) = (child.stdin.take().unwrap(), child.stdout.take().unwrap(), child.stderr.take().unwrap());
    std::thread::spawn(move || i.write_all(order.as_bytes()));
    let errors = std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = e.read_to_end(&mut b);
        String::from_utf8_lossy(&b).into_owned()
    });
    if let Some(mut old) = core.crew.lock().unwrap().insert(chat.clone(), child) {
        let _ = old.kill();
    }
    std::thread::spawn(move || {
        let tell = |v: serde_json::Value| drop(app.emit_to("main", "claude", (&chat, v.to_string())));
        let (mut r, mut line, mut any) = (BufReader::new(o), Vec::new(), false);
        while matches!(r.read_until(b'\n', &mut line), Ok(n) if n > 0) {
            let t = String::from_utf8_lossy(&line).replace('\r', "");
            any |= !t.trim().is_empty();
            tell(serde_json::json!({ "type": "stream_event", "event": { "delta": { "type": "text_delta", "text": t } } }));
            line.clear();
        }
        tell(serde_json::json!({ "type": "stream_event", "event": { "type": "content_block_stop" } }));
        let child = app.state::<Core>().crew.lock().unwrap().remove(&chat);
        let ok = child.is_some_and(|mut c| c.wait().is_ok_and(|s| s.success()));
        let errors = errors.join().unwrap_or_default();
        let tail: String = errors.trim().chars().rev().take(600).collect::<Vec<_>>().into_iter().rev().collect();
        let why = if tail.is_empty() { "El agente terminó sin responder.".to_string() } else { tail };
        tell(serde_json::json!({ "type": "result", "is_error": !ok && !any, "result": if ok || any { String::new() } else { why } }));
    });
    Ok(())
}

#[tauri::command]
pub fn crew_stop(core: State<Core>, chat: String) {
    if let Some(c) = core.crew.lock().unwrap().get_mut(&chat) {
        let _ = c.kill();
    }
}

// ---------- Encargos: Stell.exe --agente codex "tarea" ----------

/// Claude delega con esta orden y así la clave llega al agente sin pasar por la conversación.
pub fn run(id: &str, words: &[String]) -> i32 {
    match if id == "equipo" { team(words) } else { task(id, words) } {
        Ok(code) => code,
        Err(e) => {
            let _ = writeln!(std::io::stderr(), "{e}");
            1
        }
    }
}

fn task(id: &str, words: &[String]) -> Result<i32, String> {
    let (a, path) = if id == "claude" {
        (preset("claude", "Claude", "claude", "", "", ""), crate::claude_exe())
    } else {
        let a = all().into_iter().find(|a| a.id == id).ok_or(format!("No conozco el agente «{id}»"))?;
        let path = exe(&a).ok_or(format!("{} no está instalado", a.name))?;
        (a, path)
    };
    let order = brief(words)?;
    if a.id == "local" && !a.own {
        return crate::local::run(&order);
    }
    let (mut cmd, feed) = prepare(&a, &path, order, &[]);
    let mut child = cmd.spawn().map_err(|e| format!("No pude abrir {}: {e}", a.name))?;
    crate::voz::tie(&child); // si se cancela el encargo, el agente termina también
    if let (Some(t), Some(mut i)) = (feed, child.stdin.take()) {
        i.write_all(t.as_bytes()).map_err(text)?;
    }
    child.wait().map(|s| s.code().unwrap_or(1)).map_err(text)
}

fn brief(words: &[String]) -> Result<String, String> {
    let mut order = words.join(" ");
    if order.trim().is_empty() {
        let mut b = Vec::new();
        std::io::stdin().read_to_end(&mut b).map_err(text)?;
        order = String::from_utf8_lossy(&b).into_owned();
    }
    if order.trim().is_empty() { Err("Falta la tarea".into()) } else { Ok(order) }
}

/// Programa listo para ejecutar y, si lo recibe por la entrada, el encargo.
fn prepare(a: &Agent, path: &Path, order: String, files: &[String]) -> (Command, Option<String>) {
    let mut cmd = Command::new(path);
    let mut feed = None;
    match a.id.as_str() {
        "local" if !a.own => {
            if testing() {
                cmd.arg("--prueba");
            }
            cmd.args(["--agente", "local"]).env("STELL_ARCHIVOS", serde_json::to_string(files).unwrap_or_default());
            feed = Some(order);
        }
        "claude" => {
            cmd.args(["-p", "--permission-mode", "acceptEdits"]);
            feed = Some(order);
        }
        "codex" if !a.own => {
            cmd.args(["exec", "--skip-git-repo-check", "--sandbox", "workspace-write", "-"]);
            feed = Some(order);
        }
        "antigravity" if !a.own => {
            cmd.args(["-p", &order]);
        }
        _ => {
            cmd.args(split(&a.command).1).arg(order.replace(['\r', '\n'], " "));
        }
    }
    if let Some(k) = key(&a.id) {
        cmd.env(&a.env, k);
    }
    cmd.creation_flags(CREATE_NO_WINDOW).stdin(if feed.is_some() { Stdio::piped() } else { Stdio::null() });
    (cmd, feed)
}

// ---------- Equipo: gastan primero su propia cuota ----------

/// Código con el que termina si ningún agente externo pudo con el encargo.
pub const NOBODY: i32 = 75;

/// Hasta cuándo saltarse a cada agente que se quedó sin cuota o sin sesión.
fn rests() -> std::collections::HashMap<String, u64> {
    serde_json::from_str(&std::fs::read_to_string(memory_dir().join("equipo.json")).unwrap_or_default()).unwrap_or_default()
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

pub fn tail(s: &str, n: usize) -> String {
    let s = s.trim();
    s.chars().skip(s.chars().count().saturating_sub(n)).collect()
}

/// Minutos de descanso según el motivo del fallo; cero si fue otra cosa.
fn rest_for(why: &str) -> u64 {
    let w = why.to_lowercase();
    let any = |v: &[&str]| v.iter().any(|x| w.contains(x));
    if any(&["rate limit", "too many requests", "error 429", "status 429"]) && !any(&["quota", "usage limit"]) {
        2 // pidió ir más despacio, no se quedó sin cuota
    } else if any(&["quota", "usage limit", "limit reached", "hit your limit", "resource_exhausted", "insufficient_quota", "out of credits"]) {
        60
    } else if any(&["not logged in", "authentication required", "unauthorized", "please log in", "please sign in", "invalid api key"]) {
        10
    } else {
        0
    }
}

/// Lo ejecuta y espera. Devuelve si salió bien, su respuesta y sus avisos.
fn attempt(a: &Agent, path: &Path, order: String, files: &[String], until: std::time::Instant) -> Result<(bool, String, String), String> {
    let (mut cmd, feed) = prepare(a, path, order, files);
    let mut child = cmd.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(text)?;
    crate::voz::tie(&child);
    if let (Some(t), Some(mut i)) = (feed, child.stdin.take()) {
        std::thread::spawn(move || i.write_all(t.as_bytes()));
    }
    fn all(mut r: impl Read + Send + 'static) -> std::thread::JoinHandle<String> {
        std::thread::spawn(move || {
            let mut b = Vec::new();
            let _ = r.read_to_end(&mut b);
            String::from_utf8_lossy(&b).into_owned()
        })
    }
    let (o, e) = (all(child.stdout.take().unwrap()), all(child.stderr.take().unwrap()));
    let ok = loop {
        if let Some(s) = child.try_wait().map_err(text)? {
            break s.success();
        }
        if std::time::Instant::now() > until {
            let _ = child.kill();
            return Err("demoraba demasiado y lo detuve".into());
        }
        std::thread::sleep(std::time::Duration::from_millis(150));
    };
    Ok((ok, o.join().unwrap_or_default(), e.join().unwrap_or_default()))
}

/// Agentes externos que pueden recibir encargos, con su programa.
pub fn crew() -> Vec<(Agent, PathBuf)> {
    let r = roles();
    all().into_iter().filter(|a| a.id != r.orquestador && !r.sin.contains(&a.id)).filter_map(|a| exe(&a).map(|p| (a, p))).collect()
}

/// Memoria libre del equipo, en MB.
fn free_ram() -> u64 {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    unsafe {
        let mut m: MEMORYSTATUSEX = std::mem::zeroed();
        m.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        GlobalMemoryStatusEx(&mut m);
        m.ullAvailPhys / 1_048_576
    }
}

/// Un encargo para pasar entre agentes.
pub struct Work<'a> {
    pub base: &'a str,
    pub files: &'a [String],
    pub heavy: bool,
}

/// Pasa el encargo de un agente a otro hasta que uno lo termine. Reparte entre los menos ocupados.
pub fn relay(crew: &[(Agent, PathBuf)], work: &Work, until: std::time::Instant, tell: &(dyn Fn(String) + Sync)) -> Result<(String, String), String> {
    static LOAD: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
    static NOTE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let (mut tried, mut left, mut whys) = (Vec::new(), String::new(), Vec::new());
    let (r, base) = (roles(), work.base);
    let order_of = |a: &Agent| ranks(work.heavy).iter().position(|x| *x == level(a, &r));
    let crew: Vec<_> = crew.iter().filter(|(a, _)| order_of(a).is_some()).collect();
    loop {
        let resting = rests();
        let free: Vec<_> = crew.iter().copied().filter(|(a, _)| !tried.contains(&a.id)).filter(|(a, _)| resting.get(&a.id).is_none_or(|t| *t <= now())).collect();
        if free.is_empty() {
            whys.extend(crew.iter().filter(|(a, _)| !tried.contains(&a.id)).map(|(a, _)| format!("{} descansa por falta de cuota o sesión", a.name)));
            return Err(if whys.is_empty() { "no hay agentes externos para esto".into() } else { whys.join("; ") });
        }
        if std::time::Instant::now() > until {
            return Err("se acabó el tiempo".into());
        }
        let pick = {
            let mut load = LOAD.lock().unwrap();
            let busy = |id: &str| load.iter().filter(|x| *x == id).count();
            // Primero el nivel; dentro del nivel, el menos ocupado. El único freno es la memoria de la PC.
            let best = free.iter().min_by_key(|(a, _)| (order_of(a), busy(&a.id))).copied();
            let best = best.filter(|(a, _)| if a.id == "local" { busy("local") == 0 } else { load.is_empty() || free_ram() > 1500 });
            if let Some((a, _)) = best {
                load.push(a.id.clone());
            }
            best
        };
        let Some((a, path)) = pick else {
            tell("En cola".into());
            std::thread::sleep(std::time::Duration::from_millis(200));
            continue;
        };
        tell(format!("{} trabajando", a.name));
        let order = if left.is_empty() { base.to_string() } else { format!("{base}\n\nOtro agente empezó y no pudo terminar. Revisa lo que ya hay y continúa desde ahí. Lo último que dijo:\n{left}") };
        // Los de apoyo son lentos: si demoran, los detiene y sigue el próximo.
        let slow = std::time::Duration::from_secs(if level(a, &r) == "apoyo" { 5 * 60 } else { 20 * 60 });
        let r = attempt(a, path, order, work.files, until.min(std::time::Instant::now() + slow));
        {
            let mut load = LOAD.lock().unwrap();
            if let Some(i) = load.iter().position(|x| *x == a.id) {
                load.remove(i);
            }
        }
        tried.push(a.id.clone());
        let (ok, out, err) = match r {
            Ok(x) => x,
            Err(e) => {
                whys.push(format!("{}: {e}", a.name));
                continue;
            }
        };
        if ok && !out.trim().is_empty() {
            let denied = if err.to_lowercase().contains("denied") { format!("\n[Aviso de permisos: {}]", tail(&err, 300).replace(['\r', '\n'], " ")) } else { String::new() };
            return Ok((a.name.clone(), out + &denied));
        }
        let why = tail(&format!("{out}\n{err}"), 1500);
        whys.push(format!("{}: {}", a.name, tail(&why, 250).replace(['\r', '\n'], " ")));
        let minutes = rest_for(&why);
        if minutes > 0 {
            let _one = NOTE.lock().unwrap();
            let mut all = rests();
            all.insert(a.id.clone(), now() + minutes * 60);
            let _ = std::fs::write(memory_dir().join("equipo.json"), serde_json::to_string(&all).map_err(text)?);
        }
        if !out.trim().is_empty() {
            left = tail(&out, 1200);
        }
    }
}

/// Un encargo suelto, o un plan para varios agentes si trae «tareas».
fn team(words: &[String]) -> Result<i32, String> {
    let order = brief(words)?;
    // El encargo va compacto y siempre en JSON.
    let task = match serde_json::from_str::<serde_json::Value>(order.trim()) {
        Ok(v) if v.is_object() => v,
        _ => serde_json::json!({ "objetivo": order.trim() }),
    };
    let here = std::env::current_dir().unwrap_or_default();
    let project = crate::projects().into_iter().filter(|p| here.starts_with(&p.path)).max_by_key(|p| p.path.len());
    // Solo la memoria del proyecto: lo personal no sale hacia otras empresas.
    let memory = project.map(|p| crate::memoria::project_memory(&p.id)).unwrap_or_default();
    if task.get("tareas").is_some() {
        let plan = serde_json::from_value(task).map_err(|e| format!("El plan no se entiende: {e}"))?;
        return crate::plan::run(plan, &memory, &here);
    }
    let base = format!(
        "Eres parte del equipo de Stell. Trabaja en la carpeta actual y termina este encargo sin pedir confirmación. No publiques, no envíes nada y no borres lo que no te pidan.\n\nEncargo (JSON):\n{task}\n\nContexto resumido del proyecto:\n{memory}\n\nAl terminar responde en español, en menos de 150 palabras: qué archivos cambiaste, cómo lo comprobaste y qué falta."
    );
    let until = std::time::Instant::now() + std::time::Duration::from_secs(9 * 60);
    let files: Vec<String> = task.get("archivos").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
    let work = Work { base: &base, files: &files, heavy: task.get("peso").is_some_and(|p| p == "pesada") };
    match relay(&crew(), &work, until, &|_| ()) {
        Ok((who, said)) => {
            println!("[{who} terminó]\n{}", tail(&said, 3500));
            Ok(0)
        }
        Err(e) => {
            println!("[Ningún agente externo pudo terminar: {e}. Hazlo tú, con tus subagentes si conviene]");
            Ok(NOBODY)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_when_to_rest() {
        assert_eq!(rest_for("Error: You've hit your usage limit. Try again later"), 60);
        assert_eq!(rest_for("RESOURCE_EXHAUSTED: quota exceeded"), 60);
        assert_eq!(rest_for("authentication required"), 10);
        assert_eq!(rest_for("429 Too Many Requests: rate limit"), 2);
        assert_eq!(rest_for("rate limit: weekly quota exhausted"), 60);
        assert_eq!(rest_for("src/pago.ts:42: test failed"), 0);
    }
}
