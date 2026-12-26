//! Copia de la memoria en un repositorio privado de GitHub, para tenerla en otra computadora.
//! La sesión la maneja Git (Git Credential Manager): Stell no ve ni guarda la contraseña.

use crate::{memory_dir, testing, text, CREATE_NO_WINDOW};
use std::{
    io::Read,
    path::Path,
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};

static ONE: Mutex<()> = Mutex::new(());

fn git(args: &[&str], ask: bool) -> Result<String, String> {
    git_in(&memory_dir(), args, ask)
}

/// `ask` permite que Git abra el navegador para iniciar sesión.
pub fn git_in(dir: &Path, args: &[&str], ask: bool) -> Result<String, String> {
    let exe = crate::agentes::find("git").ok_or("Falta instalar Git")?;
    let mut cmd = Command::new(exe);
    cmd.args(["-c", "safe.directory=*", "-c", "user.name=Stell", "-c", "user.email=stell@localhost", "-c", "core.autocrlf=false"]);
    cmd.env("LC_ALL", "C").env("GIT_TERMINAL_PROMPT", "0").env("GCM_INTERACTIVE", if ask { "auto" } else { "never" });
    let mut child = cmd
        .args(args)
        .current_dir(dir)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(text)?;
    fn all(mut r: impl Read + Send + 'static) -> std::thread::JoinHandle<String> {
        std::thread::spawn(move || {
            let mut b = Vec::new();
            let _ = r.read_to_end(&mut b);
            String::from_utf8_lossy(&b).trim().to_string()
        })
    }
    let (o, e) = (all(child.stdout.take().unwrap()), all(child.stderr.take().unwrap()));
    let t = Instant::now();
    let ok = loop {
        if let Some(s) = child.try_wait().map_err(text)? {
            break s.success();
        }
        if t.elapsed() > Duration::from_secs(if ask { 600 } else { 90 }) {
            let _ = child.kill();
            return Err("GitHub tardó demasiado en responder".into());
        }
        std::thread::sleep(Duration::from_millis(80));
    };
    let (o, e) = (o.join().unwrap_or_default(), e.join().unwrap_or_default());
    if ok { Ok(o) } else { Err(if e.is_empty() { "Git no pudo terminar".into() } else { e.lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" ").chars().take(300).collect() }) }
}

pub fn remote() -> Option<String> {
    memory_dir().join(".git").is_dir().then(|| git(&["remote", "get-url", "origin"], false).ok()).flatten()
}

pub fn valid(url: &str) -> bool {
    let name = |s: &str| !s.is_empty() && !s.starts_with(['.', '-']) && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    testing() || url.strip_prefix("https://github.com/").is_some_and(|r| r.split('/').count() == 2 && r.split('/').all(name))
}

/// Si se puede leer sin iniciar sesión, es público.
pub fn public(url: &str) -> bool {
    !testing() && git(&["-c", "credential.helper=", "ls-remote", url], false).is_ok()
}

fn commit() -> Result<(), String> {
    std::fs::write(memory_dir().join(".gitignore"), ".contexto/\nadjuntos/\nchats/.papelera/\n*.tmp\n*.anterior.md\nequipo.json\n.respaldos/\n").map_err(text)?;
    // Un chat se toma entero de un lado: mezclar líneas rompería el archivo.
    std::fs::write(memory_dir().join(".gitattributes"), "* -text\n*.json -merge\n").map_err(text)?;
    Ok(())
}

/// Guarda, trae lo de otras computadoras y sube lo de esta. `first`: ante un choque gana lo que ya estaba en GitHub.
pub fn carry(dir: &Path, title: &str, first: bool, ask: bool) -> Result<(), String> {
    git_in(dir, &["add", "-A"], false)?;
    if git_in(dir, &["diff", "--cached", "--quiet"], false).is_err() {
        git_in(dir, &["commit", "-q", "-m", title], false)?;
    }
    git_in(dir, &["fetch", "-q", "origin"], ask)?;
    if git_in(dir, &["rev-parse", "--verify", "-q", "origin/main"], false).is_ok() {
        if git_in(dir, &["rev-parse", "--verify", "-q", "HEAD"], false).is_err() {
            return git_in(dir, &["checkout", "-q", "-B", "main", "origin/main"], false).map(drop);
        }
        let side = if first { "theirs" } else { "ours" };
        if let Err(e) = git_in(dir, &["merge", "-q", "--no-edit", "--allow-unrelated-histories", "-X", side, "origin/main"], false) {
            let _ = git_in(dir, &["merge", "--abort"], false);
            return Err(format!("No pude unir lo de aquí con lo de GitHub: {e}"));
        }
    } else if git_in(dir, &["rev-parse", "--verify", "-q", "HEAD"], false).is_err() {
        return Ok(()); // los dos vacíos
    }
    git_in(dir, &["push", "-q", "-u", "origin", "HEAD:main"], ask)?;
    // No basta con que Git diga que subió: GitHub debe tener exactamente lo de aquí.
    let there = git_in(dir, &["ls-remote", "origin", "refs/heads/main"], false)?;
    if there.split_whitespace().next() != Some(git_in(dir, &["rev-parse", "HEAD"], false)?.as_str()) {
        return Err("Lo que quedó en GitHub no coincide con lo de esta computadora".into());
    }
    Ok(())
}

/// Por qué falló una copia, para saber qué decirle al usuario.
fn cause(e: &str) -> &'static str {
    let e = e.to_lowercase();
    let any = |v: &[&str]| v.iter().any(|x| e.contains(x));
    if any(&["could not resolve host", "failed to connect", "couldn't connect", "timed out", "tardó demasiado", "network is unreachable", "connection was reset", "recv failure", "ssl"]) {
        "internet"
    } else if any(&["público"]) {
        "publico"
    } else if any(&["authentication failed", "could not read username", "could not read password", "terminal prompts", "interactivity", "error: 401", "error: 403", "invalid username", "permission to"]) {
        "cuenta"
    } else if any(&["repository not found", "not found", "does not appear to be a git repository", "does not exist"]) {
        "repo"
    } else {
        "otro"
    }
}

/// Estado de las cuentas y del repositorio. `error` es el de la última copia, si falló.
#[tauri::command(async)]
pub fn backup_health(error: Option<String>) -> serde_json::Value {
    let url = remote();
    let account = git(&["credential-manager", "github", "list"], false).ok().and_then(|s| s.lines().next().map(|l| l.trim().to_string())).filter(|s| !s.is_empty());
    let error = error.or_else(|| url.as_ref().and_then(|u| if public(u) { Some("Ese repositorio es público".into()) } else { git(&["ls-remote", "-q", "origin", "HEAD"], false).err() }));
    serde_json::json!({ "url": url, "account": account, "cause": error.as_deref().map(cause), "error": error, "claude": crate::claude_status() })
}

/// Baja la copia a una carpeta temporal y comprueba que se pueda leer. Es lo que pasaría en otra computadora.
#[tauri::command(async)]
pub fn backup_prove() -> Result<usize, String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let url = remote().ok_or("La memoria no está conectada a GitHub")?;
    let to = std::env::temp_dir().join(format!("stell-comprobar-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&to);
    let done = (|| {
        git(&["clone", "-q", "--depth", "1", &url, &to.to_string_lossy()], false)?;
        let list = git_in(&to, &["-c", "core.quotepath=false", "ls-files"], false)?;
        let mut n = 0;
        for f in list.lines() {
            let b = std::fs::read(to.join(f)).map_err(|_| format!("Falta {f} en la copia"))?;
            if f.ends_with(".json") && serde_json::from_slice::<serde_json::Value>(&b).is_err() {
                return Err(format!("{f} está dañado en la copia"));
            }
            n += 1;
        }
        if n == 0 { Err("La copia está vacía".into()) } else { Ok(n) }
    })();
    let _ = std::fs::remove_dir_all(&to);
    done
}

fn sync(url: &str, first: bool, ask: bool) -> Result<(), String> {
    if public(url) {
        return Err("Ese repositorio es público. Cámbialo a privado en GitHub antes de copiar tu memoria".into());
    }
    commit()?;
    carry(&memory_dir(), "Memoria de Stell", first, ask)?;
    tidy()
}

// ---------- Archivo: lo antiguo se queda en el respaldo ----------

const DAYS: u64 = 30;

fn shelf() -> std::path::PathBuf {
    memory_dir().join("chats").join("archivados.json")
}

pub fn archived() -> Vec<serde_json::Value> {
    serde_json::from_str(&std::fs::read_to_string(shelf()).unwrap_or_default()).unwrap_or_default()
}

fn shelve(v: &[serde_json::Value]) -> Result<(), String> {
    std::fs::write(shelf(), serde_json::to_string(v).map_err(text)?).map_err(text)
}

/// Los chats sin uso en 30 días y ya subidos salen de la carpeta. Su recuerdo se queda para buscarlos.
fn tidy() -> Result<(), String> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    let mut all = archived();
    let mut out = Vec::new();
    for c in crate::memoria::chat_list() {
        let (Some(p), Some(i), Some(at)) = (c["project"].as_str(), c["id"].as_str(), c["updated"].as_u64()) else { continue };
        let path = format!("chats/{p}/{i}.json");
        if c["pending"].as_u64() != Some(0) || now.saturating_sub(at) < DAYS * 86_400_000 || !memory_dir().join(&path).is_file() {
            continue;
        }
        // Solo si lo que hay en GitHub es exactamente lo de aquí.
        let same = |r: &str| git(&["rev-parse", &format!("{r}:{path}")], false).ok();
        if same("origin/main").is_some_and(|h| git(&["hash-object", &path], false).is_ok_and(|x| x == h)) {
            all.retain(|a| a["id"] != c["id"]);
            all.push(c.clone());
            out.push(path);
        }
    }
    if out.is_empty() {
        return Ok(());
    }
    shelve(&all)?;
    for path in out {
        git(&["update-index", "--skip-worktree", &path], false)?;
        std::fs::remove_file(memory_dir().join(&path)).map_err(text)?;
    }
    Ok(())
}

fn old_dir(url: &str) -> std::path::PathBuf {
    memory_dir().join(".respaldos").join(format!("{}.git", crate::repos::name(url)))
}

/// Pasa la memoria a un repositorio limpio. El anterior queda conectado para buscar lo archivado.
#[tauri::command(async)]
pub fn backup_renew(url: String) -> Result<(), String> {
    let new = crate::repos::clean(&url)?;
    {
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        let old = remote().ok_or("Primero conecta la memoria")?;
        let mut r = crate::repos::load();
        if new == old || r.memorias.contains(&new) || r.documentos.contains(&new) {
            return Err("Ese repositorio ya está en uso. Crea uno vacío".into());
        }
        if public(&new) {
            return Err("Ese repositorio es público. Cámbialo a privado en GitHub antes de copiar tu memoria".into());
        }
        if !git(&["ls-remote", &new], true)?.is_empty() {
            return Err("Ese repositorio ya tiene archivos. Crea uno vacío".into());
        }
        sync(&old, false, true)?; // que no quede nada sin subir al anterior
        let all: Vec<_> = archived().into_iter().map(|mut a| { if a["repo"].is_null() { a["repo"] = old.clone().into(); } a }).collect();
        shelve(&all)?;
        let keep = old_dir(&old);
        std::fs::create_dir_all(keep.parent().unwrap()).map_err(text)?;
        std::fs::rename(memory_dir().join(".git"), &keep).map_err(|e| format!("No pude apartar el historial anterior: {e}"))?;
        let _ = git_in(&keep, &["config", "core.bare", "true"], false);
        r.memorias.push(old);
        crate::repos::save(&r)?;
    }
    backup_connect(new)
}

/// Trae un chat archivado de vuelta a la carpeta.
pub fn bring(project: &str, id: &str) -> Result<(), String> {
    let path = format!("chats/{project}/{id}.json");
    if memory_dir().join(&path).is_file() || !archived().iter().any(|a| a["id"] == id) {
        return Ok(());
    }
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    // Quedó en un repositorio de memoria anterior.
    if let Some(url) = archived().iter().find(|a| a["id"] == id).and_then(|a| a["repo"].as_str().map(String::from)) {
        let old = old_dir(&url);
        if !old.is_dir() {
            std::fs::create_dir_all(old.parent().unwrap()).map_err(text)?;
            git(&["clone", "-q", "--bare", &url, &old.to_string_lossy()], true)?;
        }
        let s = git_in(&old, &["show", &format!("main:{path}")], false)?;
        std::fs::create_dir_all(memory_dir().join(&path).parent().unwrap()).map_err(text)?;
        std::fs::write(memory_dir().join(&path), s).map_err(text)?;
        return shelve(&archived().into_iter().filter(|a| a["id"] != id).collect::<Vec<_>>());
    }
    git(&["update-index", "--no-skip-worktree", &path], false)?;
    git(&["checkout", "HEAD", "--", &path], false)?;
    shelve(&archived().into_iter().filter(|a| a["id"] != id).collect::<Vec<_>>())
}

#[tauri::command(async)]
pub fn backup_state() -> serde_json::Value {
    let url = remote();
    let at = url.as_ref().and_then(|_| git(&["log", "-1", "--format=%ct", "origin/main"], false).ok()).and_then(|s| s.parse::<u64>().ok());
    serde_json::json!({ "url": url, "at": at.map(|s| s * 1000) })
}

/// Conecta el repositorio. En una computadora nueva, así se recupera la memoria.
#[tauri::command(async)]
pub fn backup_connect(url: String) -> Result<(), String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let url = url.trim().trim_end_matches('/').trim_end_matches(".git").to_string();
    if !valid(&url) {
        return Err("Pega el enlace del repositorio, por ejemplo https://github.com/tu-usuario/stell-memoria".into());
    }
    std::fs::create_dir_all(memory_dir()).map_err(text)?;
    if !memory_dir().join(".git").is_dir() {
        git(&["init", "-q", "-b", "main"], false)?;
    }
    let _ = git(&["remote", "remove", "origin"], false);
    git(&["remote", "add", "origin", &url], false)?;
    let done = sync(&url, true, true);
    if done.is_err() {
        let _ = git(&["remote", "remove", "origin"], false);
    }
    done
}

#[tauri::command(async)]
pub fn backup_sync() -> Result<(), String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    remote().map_or(Ok(()), |url| sync(&url, false, false))
}

#[tauri::command]
pub fn backup_new(name: Option<String>) -> Result<(), String> {
    let name = name.filter(|n| n.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).unwrap_or("stell-memoria".into());
    // El usuario crea el repositorio en la página de GitHub, ya con privado elegido.
    Command::new("explorer.exe").arg(format!("https://github.com/new?name={name}&visibility=private")).spawn().map(drop).map_err(text)
}

/// Deja de copiar. No borra nada, ni aquí ni en GitHub.
#[tauri::command(async)]
pub fn backup_off() -> Result<(), String> {
    git(&["remote", "remove", "origin"], false).map(drop)
}

#[cfg(test)]
mod tests {
    #[test]
    fn explains_failures() {
        for (e, c) in [
            ("fatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com", "internet"),
            ("remote: Repository not found. fatal: repository 'https://github.com/a/b/' not found", "repo"),
            ("fatal: Cannot prompt because user interactivity has been disabled. fatal: could not read Username for 'https://github.com'", "cuenta"),
            ("Ese repositorio es público. Cámbialo", "publico"),
        ] {
            assert_eq!(super::cause(e), c, "{e}");
        }
    }

    #[test]
    fn only_plain_github_links() {
        for u in ["https://github.com/ana/stell-memoria", "https://github.com/a_b/c.d"] {
            assert!(super::valid(u));
        }
        for u in ["https://x:clave@github.com/a/b", "https://github.com.malo.com/a/b", "https://github.com/a", "https://github.com/a/b/c", "https://github.com/a/--upload-pack=x", "ext::sh -c x"] {
            assert!(!super::valid(u), "{u}");
        }
    }
}
