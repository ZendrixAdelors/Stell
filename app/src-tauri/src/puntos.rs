//! Puntos de regreso: antes de que Stell cambie un proyecto se guarda cómo estaba, para poder volver.
//! Viven aparte, fuera del proyecto: no tocan su Git ni suben a GitHub.

use crate::{copia::git_in, memory_dir, testing, text, valid_id};
use std::path::{Path, PathBuf};

const SKIP: [&str; 10] = ["node_modules", "dist", "build", "target", ".angular", ".next", ".venv", "__pycache__", ".git", ".cache"];
const BIG: u64 = 50 * 1024 * 1024;
const MANY: usize = 30_000;

fn base() -> PathBuf {
    if testing() { memory_dir().join("puntos") } else { PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default()).join("Adelors").join("puntos") }
}

struct Place {
    dir: PathBuf,
    store: PathBuf,
}

fn place(id: &str) -> Result<Place, String> {
    if !valid_id(id) || id == "general" {
        return Err("Ese proyecto no guarda puntos de regreso".into());
    }
    let p = crate::projects().into_iter().find(|p| p.id == id).ok_or("Ese proyecto ya no está en la lista")?;
    let dir = PathBuf::from(p.path);
    if !dir.is_dir() || dir.parent().is_none() {
        return Err("La carpeta de ese proyecto no está disponible".into());
    }
    Ok(Place { dir, store: base().join(id) })
}

impl Place {
    fn git(&self, args: &[&str]) -> Result<String, String> {
        let (g, w) = (self.store.to_string_lossy().into_owned(), self.dir.to_string_lossy().into_owned());
        let mut a = vec!["--git-dir", &g, "--work-tree", &w, "-c", "core.quotepath=false", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=NUL", "-c", "core.longpaths=true"];
        a.extend(args);
        git_in(&self.dir, &a, false)
    }

    /// Archivos demasiado grandes para guardarlos cada vez, y si el proyecto cabe.
    fn survey(&self) -> Result<Vec<String>, String> {
        let (mut big, mut n, mut dirs) = (Vec::new(), 0, vec![self.dir.clone()]);
        while let Some(d) = dirs.pop() {
            for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
                let Ok(m) = e.metadata() else { continue };
                if m.is_dir() {
                    if !SKIP.contains(&e.file_name().to_string_lossy().as_ref()) {
                        dirs.push(e.path());
                    }
                    continue;
                }
                n += 1;
                if m.len() > BIG {
                    if let Ok(p) = e.path().strip_prefix(&self.dir) {
                        big.push(p.to_string_lossy().replace('\\', "/"));
                    }
                }
            }
            if n > MANY {
                return Err("el proyecto tiene demasiados archivos".into());
            }
        }
        Ok(big)
    }

    /// Prepara el estado actual para compararlo o guardarlo.
    fn stage(&self) -> Result<(), String> {
        if !self.store.join("HEAD").is_file() {
            std::fs::create_dir_all(&self.store).map_err(text)?;
            self.git(&["init", "-q", "-b", "main"])?;
        }
        let big = self.survey()?;
        let info = self.store.join("info");
        std::fs::create_dir_all(&info).map_err(text)?;
        let skip: String = SKIP.iter().map(|s| format!("{s}/\n")).chain(big.iter().map(|b| format!("/{}\n", b.replace('[', "\\[").replace('*', "\\*")))).collect();
        std::fs::write(info.join("exclude"), skip).map_err(text)?;
        // Byte por byte: sin convertir finales de línea ni pasar por filtros.
        std::fs::write(info.join("attributes"), "* -text -filter -ident\n").map_err(text)?;
        self.git(&["add", "-A"])?;
        // El .env suele estar ignorado, pero aquí no sale de la PC y perderlo duele.
        for e in std::fs::read_dir(&self.dir).into_iter().flatten().flatten() {
            let n = e.file_name().to_string_lossy().into_owned();
            if n.starts_with(".env") && e.path().is_file() {
                self.git(&["add", "-f", "--", &n])?;
            }
        }
        Ok(())
    }

    fn save(&self, why: &str) -> Result<String, String> {
        self.stage()?;
        if self.git(&["rev-parse", "-q", "--verify", "HEAD"]).is_err() || self.git(&["diff", "--cached", "--quiet", "HEAD"]).is_err() {
            self.git(&["commit", "-q", "--allow-empty", "-m", &why.chars().take(120).collect::<String>().replace(['\r', '\n'], " ")])?;
        }
        self.git(&["rev-parse", "HEAD"])
    }
}

fn valid_point(p: &str) -> Result<&str, String> {
    if p.len() == 40 && p.chars().all(|c| c.is_ascii_hexdigit()) { Ok(p) } else { Err("Ese punto no es válido".into()) }
}

static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Guarda cómo está el proyecto. Si nada cambió desde el último punto, devuelve ese mismo.
#[tauri::command(async)]
pub fn point_save(id: String, why: String) -> Result<String, String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    place(&id)?.save(&why)
}

/// Qué cambió desde ese punto: tipo (A, M o D) y archivo.
#[tauri::command(async)]
pub fn point_diff(id: String, point: String) -> Result<Vec<(String, String)>, String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let p = place(&id)?;
    p.stage()?;
    let s = p.git(&["diff", "--cached", "--no-renames", "--name-status", valid_point(&point)?])?;
    Ok(s.lines().filter_map(|l| l.split_once('\t')).map(|(a, b)| (a.into(), b.into())).collect())
}

#[tauri::command(async)]
pub fn point_list(id: String) -> Result<Vec<serde_json::Value>, String> {
    let p = place(&id)?;
    if !p.store.join("HEAD").is_file() {
        return Ok(vec![]);
    }
    let s = p.git(&["log", "-15", "--format=%H%x09%ct%x09%s"]).unwrap_or_default();
    Ok(s.lines()
        .filter_map(|l| {
            let mut x = l.splitn(3, '\t');
            Some(serde_json::json!({ "id": x.next()?, "at": x.next()?.parse::<u64>().ok()? * 1000, "why": x.next()? }))
        })
        .collect())
}

/// Deja el proyecto como estaba. Antes guarda lo de ahora, así que también se puede deshacer.
#[tauri::command(async)]
pub fn point_back(id: String, point: String) -> Result<usize, String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let (p, point) = (place(&id)?, valid_point(&point)?.to_string());
    let now = p.save("Antes de volver atrás")?;
    let changes = p.git(&["diff", "--no-renames", "--name-status", &point, &now])?;
    let changes: Vec<_> = changes.lines().filter_map(|l| l.split_once('\t')).collect();
    for (kind, file) in &changes {
        if *kind == "A" {
            let f = p.dir.join(file);
            std::fs::remove_file(&f).map_err(|e| format!("No pude quitar {file}: {e}"))?;
            // Carpetas que quedaron vacías.
            let mut d = f.parent();
            while let Some(x) = d.filter(|x| *x != p.dir && x.starts_with(&p.dir)) {
                if std::fs::remove_dir(x).is_err() {
                    break;
                }
                d = x.parent();
            }
        }
    }
    let list: Vec<&str> = changes.iter().filter(|c| c.0 != "A").map(|c| c.1).collect();
    for some in list.chunks(100) {
        let mut a = vec!["--literal-pathspecs", "checkout", "-q", &point, "--"];
        a.extend(some);
        p.git(&a)?;
    }
    p.save("Volvió a un punto anterior")?;
    Ok(changes.len())
}

/// Copia un archivo suelto, fuera de los proyectos, antes de cambiarlo.
#[tauri::command(async)]
pub fn file_keep(path: String) -> Result<serde_json::Value, String> {
    let f = Path::new(&path);
    if !f.is_absolute() {
        return Err("Falta la ruta completa".into());
    }
    if !f.exists() {
        return Ok(serde_json::json!({ "from": path, "copy": null }));
    }
    if std::fs::metadata(f).map_err(text)?.len() > BIG {
        return Err("el archivo es muy grande".into());
    }
    let ns = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let to = base().join("sueltos").join(format!("{ns}-{}", f.file_name().unwrap_or_default().to_string_lossy()));
    std::fs::create_dir_all(to.parent().unwrap()).map_err(text)?;
    std::fs::copy(f, &to).map_err(text)?;
    Ok(serde_json::json!({ "from": path, "copy": to }))
}

#[tauri::command(async)]
pub fn file_back(from: String, copy: Option<String>) -> Result<(), String> {
    match copy {
        Some(c) if Path::new(&c).starts_with(base().join("sueltos")) => std::fs::copy(c, from).map(drop).map_err(text),
        Some(_) => Err("Esa copia no es válida".into()),
        None if Path::new(&from).is_file() => std::fs::remove_file(from).map_err(text),
        None => Ok(()),
    }
}
