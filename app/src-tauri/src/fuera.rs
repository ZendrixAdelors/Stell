//! Trae a Stell conversaciones hechas en la aplicación de Claude, que las guarda en este equipo.

use crate::{memoria, text};
use std::{
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
};

struct Talk {
    id: String,
    title: String,
    cwd: String,
    at: u64,
    past: Vec<(String, String)>,
}

fn files() -> Vec<PathBuf> {
    let home = PathBuf::from(std::env::var_os("USERPROFILE").unwrap_or_default()).join(".claude\\projects");
    let dirs = std::fs::read_dir(home).into_iter().flatten().flatten();
    dirs.flat_map(|d| std::fs::read_dir(d.path()).into_iter().flatten().flatten())
        .map(|f| f.path())
        .filter(|p| p.extension().is_some_and(|x| x == "jsonl"))
        .collect()
}

/// Quita los avisos internos que la aplicación agrega a los mensajes.
fn clean(s: &str) -> String {
    let mut s = s.to_string();
    for tag in ["system-reminder", "command-name", "command-message", "command-args", "local-command-stdout", "ide_opened_file"] {
        while let Some(i) = s.find(&format!("<{tag}")) {
            let end = format!("</{tag}>");
            let j = s[i..].find(&end).map_or(s.len(), |j| i + j + end.len());
            s.replace_range(i..j, "");
        }
    }
    s.trim().to_string()
}

fn read(path: &Path, whole: bool) -> Option<Talk> {
    let id = path.file_stem()?.to_string_lossy().into_owned();
    let mut t = Talk { id, title: String::new(), cwd: String::new(), at: 0, past: vec![] };
    let mut desktop = false;
    for line in BufReader::new(std::fs::File::open(path).ok()?).split(b'\n').map_while(Result::ok) {
        // En la lista basta con el inicio y el título; lo demás se lee al traerla.
        if !whole && t.past.len() > 1 && !line.windows(8).any(|w| w == b"mTitle\":" || w == b"iTitle\":") {
            continue;
        }
        let Ok(v) = serde_json::from_slice::<serde_json::Value>(&line) else { continue };
        for (k, best) in [("customTitle", true), ("aiTitle", false)] {
            if let Some(s) = v[k].as_str().filter(|s| !s.is_empty()) {
                if best || t.title.is_empty() {
                    t.title = s.into();
                }
            }
        }
        desktop |= v["entrypoint"] == "claude-desktop";
        if let Some(s) = v["cwd"].as_str() {
            if t.cwd.is_empty() {
                t.cwd = s.into();
            }
        }
        let who = match v["type"].as_str() {
            Some("user") => "me",
            Some("assistant") => "z",
            _ => continue,
        };
        if v["isMeta"] == true || v["isSidechain"] == true || v["isCompactSummary"] == true || !v["toolUseResult"].is_null() {
            continue;
        }
        let c = &v["message"]["content"];
        let said = match c.as_str() {
            Some(s) => s.to_string(),
            None => c.as_array().into_iter().flatten().filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n"),
        };
        let said = clean(&said);
        if said.is_empty() || said.starts_with('<') || said.starts_with("[SYSTEM NOTIFICATION") || said.starts_with("This session is being continued") {
            continue;
        }
        match t.past.last_mut() {
            Some((w, s)) if w == who && who == "z" => *s += &format!("\n\n{said}"),
            _ => t.past.push((who.into(), said)),
        }
    }
    // Sin título son pruebas o encargos sueltos, no conversaciones de la aplicación.
    if !desktop || t.title.is_empty() || t.past.is_empty() || t.cwd.to_lowercase().contains("\\appdata\\local\\temp\\") {
        return None;
    }
    t.at = std::fs::metadata(path).ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
    Some(t)
}

#[tauri::command(async)]
pub fn outside_list() -> Vec<serde_json::Value> {
    let mut v: Vec<Talk> = files().iter().filter_map(|p| read(p, false)).collect();
    v.sort_by_key(|t| std::cmp::Reverse(t.at));
    v.into_iter().take(40).map(|t| serde_json::json!({ "id": t.id, "title": t.title, "cwd": t.cwd, "at": t.at })).collect()
}

/// Copia la conversación como un chat de Stell. Traerla otra vez la actualiza.
#[tauri::command(async)]
pub fn outside_bring(id: String) -> Result<serde_json::Value, String> {
    let path = files().into_iter().find(|p| p.file_stem().is_some_and(|s| s.to_string_lossy() == id)).ok_or("No encuentro esa conversación")?;
    let t = read(&path, true).ok_or("No pude leer esa conversación")?;
    let here = Path::new(&t.cwd);
    let project = crate::projects().into_iter().filter(|p| here.starts_with(&p.path)).max_by_key(|p| p.path.len()).map_or("general".into(), |p| p.id);
    let chat: String = format!("c{}", t.id.chars().filter(char::is_ascii_hexdigit).take(16).collect::<String>().to_lowercase());
    let v = serde_json::json!({ "id": chat, "project": project, "title": t.title, "named": true, "created": t.at, "updated": t.at, "past": t.past, "info": {} });
    memoria::chat_save(serde_json::from_value(v).map_err(text)?)?;
    Ok(serde_json::json!({ "id": chat, "project": project, "count": t.past.len() }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn drops_internal_notes() {
        assert_eq!(super::clean("<system-reminder>\nnota\n</system-reminder>\nhola <b>tú</b>"), "hola <b>tú</b>");
    }
}
