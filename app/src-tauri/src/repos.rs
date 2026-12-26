//! Respaldo en varios repositorios: la memoria, los documentos y el código de cada proyecto.
//! La lista vive en la memoria, así que en otra computadora Stell sabe dónde está todo.

use crate::{
    copia::{self, git_in, public, valid},
    memory_dir, testing, text,
};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::Mutex,
};

/// GitHub recomienda no pasar de 1 GB por repositorio y no acepta archivos de más de 100 MB.
const FULL: u64 = 1_000;
const WARN: u64 = 800;
const BIG: u64 = 95 * 1024 * 1024;

#[derive(Default, serde::Serialize, serde::Deserialize)]
pub struct Repos {
    #[serde(default)]
    pub documentos: Vec<String>,
    /// Repositorios de memoria anteriores, ya llenos. Siguen sirviendo para buscar.
    #[serde(default)]
    pub memorias: Vec<String>,
    #[serde(default)]
    pub proyectos: BTreeMap<String, String>,
}

static ONE: Mutex<()> = Mutex::new(());

pub fn load() -> Repos {
    serde_json::from_str(&std::fs::read_to_string(memory_dir().join("repos.json")).unwrap_or_default()).unwrap_or_default()
}

pub fn save(r: &Repos) -> Result<(), String> {
    std::fs::write(memory_dir().join("repos.json"), serde_json::to_string_pretty(r).map_err(text)?).map_err(text)
}

pub fn docs_dir() -> PathBuf {
    if testing() { std::env::temp_dir().join("stell-documentos") } else { PathBuf::from("C:\\Stell_Documentos") }
}

pub fn clean(url: &str) -> Result<String, String> {
    let u = url.trim().trim_start_matches("git remote add origin ").trim().trim_end_matches('/').trim_end_matches(".git").to_string();
    if valid(&u) { Ok(u) } else { Err("Pega el enlace del repositorio, por ejemplo https://github.com/tu-usuario/mis-documentos".into()) }
}

pub fn name(url: &str) -> String {
    url.rsplit('/').next().unwrap_or("repo").to_string()
}

pub fn doc_path(url: &str) -> PathBuf {
    docs_dir().join(name(url))
}

/// Tamaño en MB de lo guardado en el repositorio.
pub fn size(dir: &Path) -> u64 {
    let s = git_in(dir, &["count-objects", "-v"], false).unwrap_or_default();
    s.lines().filter(|l| l.starts_with("size:") || l.starts_with("size-pack:")).filter_map(|l| l.split(' ').nth(1)?.parse::<u64>().ok()).sum::<u64>() / 1024
}

/// Deja fuera los archivos que GitHub rechazaría y devuelve cuáles son.
fn skip_big(dir: &Path) -> Result<Vec<String>, String> {
    let list = git_in(dir, &["-c", "core.quotepath=false", "ls-files", "-o", "-m", "--exclude-per-directory=.gitignore"], false)?;
    let mut big: Vec<String> = list.lines().filter(|f| std::fs::metadata(dir.join(f)).is_ok_and(|m| m.len() > BIG)).map(String::from).collect();
    big.sort();
    big.dedup();
    let info = dir.join(".git").join("info");
    std::fs::create_dir_all(&info).map_err(text)?;
    std::fs::write(info.join("exclude"), big.iter().map(|f| format!("/{}\n", f.replace('[', "\\[").replace('*', "\\*"))).collect::<String>()).map_err(text)?;
    Ok(big)
}

fn sync_docs(url: &str, first: bool, ask: bool) -> Result<Vec<String>, String> {
    let dir = doc_path(url);
    if public(url) {
        return Err(format!("«{}» es público. Cámbialo a privado en GitHub antes de subir documentos", name(url)));
    }
    if size(&dir) >= FULL {
        return Err(format!("«{}» está lleno. Conecta otro repositorio para los documentos nuevos", name(url)));
    }
    let big = skip_big(&dir)?;
    copia::carry(&dir, "Documentos", first, ask)?;
    Ok(big)
}

#[tauri::command(async)]
pub fn docs_add(url: String) -> Result<Vec<String>, String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let url = clean(&url)?;
    let mut r = load();
    if copia::remote().as_deref() == Some(&url) || r.memorias.contains(&url) {
        return Err("Ese repositorio ya guarda la memoria. Usa otro para documentos".into());
    }
    if r.documentos.iter().any(|u| *u != url && name(u).eq_ignore_ascii_case(&name(&url))) {
        return Err("Ya hay otro repositorio con ese nombre".into());
    }
    let dir = doc_path(&url);
    std::fs::create_dir_all(&dir).map_err(text)?;
    if !dir.join(".git").is_dir() {
        git_in(&dir, &["init", "-q", "-b", "main"], false)?;
        git_in(&dir, &["remote", "add", "origin", &url], false)?;
    }
    let big = sync_docs(&url, true, true)?;
    if !r.documentos.contains(&url) {
        r.documentos.push(url);
        save(&r)?;
    }
    Ok(big)
}

/// Sube y trae los documentos que ya están en este equipo.
#[tauri::command(async)]
pub fn docs_sync() -> Result<Vec<String>, String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let (mut big, mut bad) = (Vec::new(), Vec::new());
    for u in load().documentos.iter().filter(|u| doc_path(u).join(".git").is_dir()) {
        match sync_docs(u, false, false) {
            Ok(b) => big.extend(b),
            Err(e) => bad.push(e),
        }
    }
    if bad.is_empty() { Ok(big) } else { Err(bad.join(". ")) }
}

/// Lo quita de la lista. No borra nada, ni aquí ni en GitHub.
#[tauri::command]
pub fn docs_forget(url: String) -> Result<(), String> {
    let mut r = load();
    r.documentos.retain(|u| *u != url);
    save(&r)
}

// ---------- Proyectos ----------

fn origin(dir: &Path) -> Option<String> {
    dir.join(".git").exists().then(|| git_in(dir, &["remote", "get-url", "origin"], false).ok()).flatten()
}

fn project(id: &str) -> Result<crate::Project, String> {
    if id == "general" {
        return Err("«General» es todo el disco: elige un proyecto".into());
    }
    crate::projects().into_iter().find(|p| p.id == id).ok_or("Ese proyecto ya no está en la lista".into())
}

const IGNORE: &str = "node_modules/\ndist/\nbuild/\ntarget/\n.angular/\n.next/\n.venv/\n__pycache__/\n*.log\n.env\n.env.*\n!.env.example\n*.pem\n*.key\n";

fn push_project(dir: &Path, ask: bool) -> Result<Vec<String>, String> {
    let big = skip_big(dir)?;
    git_in(dir, &["add", "-A"], false)?;
    let staged = git_in(dir, &["-c", "core.quotepath=false", "diff", "--cached", "--name-only", "--diff-filter=AM"], false)?;
    // Un archivo de claves nunca sube, aunque el proyecto no lo ignore.
    let secret: Vec<&str> = staged.lines().filter(|f| { let n = f.rsplit('/').next().unwrap_or(f).to_lowercase(); (n.starts_with(".env") && !n.ends_with("example")) || n.ends_with(".pem") || n.ends_with(".key") || n == "id_rsa" || n == "id_ed25519" }).collect();
    if !secret.is_empty() {
        git_in(dir, &["reset", "-q"], false)?;
        return Err(format!("No subí nada: {} parece tener claves. Agrégalo a .gitignore", secret.join(", ")));
    }
    if git_in(dir, &["diff", "--cached", "--quiet"], false).is_err() {
        git_in(dir, &["commit", "-q", "-m", "Copia desde Stell"], false)?;
    }
    git_in(dir, &["push", "-q", "-u", "origin", "HEAD"], ask).map_err(|e| if e.contains("rejected") || e.contains("fetch first") || e.contains("failed to push") { "En GitHub hay cambios que no están aquí. Pídeme unirlos antes de subir".into() } else { e })?;
    Ok(big)
}

#[tauri::command(async)]
pub fn project_link(id: String, url: String) -> Result<Vec<String>, String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let (p, url) = (project(&id)?, clean(&url)?);
    let dir = PathBuf::from(&p.path);
    if !dir.is_dir() {
        return Err("La carpeta de ese proyecto no está en este equipo".into());
    }
    if origin(&dir).is_some_and(|o| clean(&o).ok().as_deref() != Some(&url)) {
        return Err("Ese proyecto ya usa otro repositorio. Cámbialo desde la consola si quieres reemplazarlo".into());
    }
    if public(&url) {
        return Err("Ese repositorio es público y cualquiera vería tu código. Cámbialo a privado en GitHub".into());
    }
    if !dir.join(".git").exists() {
        git_in(&dir, &["init", "-q", "-b", "main"], false)?;
    }
    if !dir.join(".gitignore").exists() {
        std::fs::write(dir.join(".gitignore"), IGNORE).map_err(text)?;
    }
    if origin(&dir).is_none() {
        git_in(&dir, &["remote", "add", "origin", &url], false)?;
    }
    let big = push_project(&dir, true)?;
    let mut r = load();
    r.proyectos.insert(id, url);
    save(&r)?;
    Ok(big)
}

#[tauri::command(async)]
pub fn project_push(id: String) -> Result<Vec<String>, String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    push_project(Path::new(&project(&id)?.path), true)
}

/// Trae el código en una computadora donde todavía no está.
#[tauri::command(async)]
pub fn project_fetch(id: String) -> Result<(), String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let p = project(&id)?;
    let url = load().proyectos.get(&id).cloned().ok_or("Ese proyecto no tiene repositorio")?;
    let dir = PathBuf::from(&p.path);
    if std::fs::read_dir(&dir).is_ok_and(|mut d| d.next().is_some()) {
        return Err("La carpeta ya tiene archivos".into());
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("No pude crear {}: {e}", p.path))?;
    git_in(&dir, &["clone", "-q", &url, "."], true).map(drop)
}

/// Todo lo respaldado, para la configuración.
#[tauri::command(async)]
pub fn repos_state() -> serde_json::Value {
    let mut r = load();
    let mut new = false;
    let projects: Vec<_> = crate::projects().into_iter().filter(|p| p.id != "general").map(|p| {
        let dir = PathBuf::from(&p.path);
        // Si el proyecto ya tenía repositorio, queda anotado solo.
        if let Some(u) = origin(&dir).and_then(|o| clean(&o).ok()) {
            new |= r.proyectos.insert(p.id.clone(), u.clone()) != Some(u);
        }
        let here = dir.is_dir() && std::fs::read_dir(&dir).is_ok_and(|mut d| d.next().is_some());
        let url = r.proyectos.get(&p.id);
        let left = if here && url.is_some() {
            git_in(&dir, &["status", "--porcelain"], false).map_or(0, |s| s.lines().count()) + git_in(&dir, &["rev-list", "--count", "@{u}..HEAD"], false).ok().and_then(|n| n.parse().ok()).unwrap_or(0)
        } else { 0 };
        serde_json::json!({ "id": p.id, "name": p.name, "path": p.path, "url": url, "here": here, "left": left })
    }).collect();
    if new {
        let _ = save(&r);
    }
    let docs: Vec<_> = r.documentos.iter().map(|u| {
        let d = doc_path(u);
        serde_json::json!({ "url": u, "name": name(u), "path": d, "here": d.join(".git").is_dir(), "mb": size(&d), "full": FULL, "warn": WARN })
    }).collect();
    serde_json::json!({ "documentos": docs, "proyectos": projects, "memorias": r.memorias, "memoria": size(&memory_dir()), "full": FULL, "warn": WARN })
}

/// Lo que Stell debe saber de sus repositorios al empezar un chat.
pub fn context() -> String {
    let r = load();
    let mut s = String::new();
    if !r.documentos.is_empty() {
        s += &format!("\n## Documentos\nLos archivos del usuario que deban conservarse van en estas carpetas, que se copian solas a GitHub: {}. Guarda ahí informes, plantillas, imágenes y documentos que crees para él, y busca ahí por nombre cuando los pida.", r.documentos.iter().map(|u| format!("`{}`", doc_path(u).display())).collect::<Vec<_>>().join(", "));
        let gone: Vec<_> = r.documentos.iter().filter(|u| !doc_path(u).join(".git").is_dir()).map(|u| name(u)).collect();
        if !gone.is_empty() {
            s += &format!(" En este equipo faltan {}: se traen en Configuración, Respaldo.", gone.join(", "));
        }
        s += " Nada de claves ni archivos de más de 95 MB.\n";
    }
    if !r.proyectos.is_empty() {
        s += &format!("\n## Código en GitHub\n{}\nCuando el usuario pida guardar o subir un proyecto, haz commit y push en su carpeta. Nunca subas `.env` ni claves.\n", r.proyectos.iter().map(|(k, u)| format!("- {k}: {u}")).collect::<Vec<_>>().join("\n"));
    }
    s
}
