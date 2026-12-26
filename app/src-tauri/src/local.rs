//! Un modelo gratuito guardado en una carpeta, sin cuenta ni internet. Usa llama.cpp y solo ocupa
//! memoria mientras trabaja. No maneja herramientas: recibe sus archivos y los devuelve completos.

use crate::{agentes, memory_dir, testing, text, CREATE_NO_WINDOW};
use std::{
    io::{Read, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

pub fn folder() -> PathBuf {
    let r = agentes::roles();
    if !r.modelos.trim().is_empty() {
        return PathBuf::from(r.modelos.trim());
    }
    if testing() { memory_dir().join("modelos") } else { std::env::current_exe().unwrap_or_default().with_file_name("modelos") }
}

fn walk(dir: &Path, deep: u8, found: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() && deep > 0 {
            walk(&p, deep - 1, found);
        } else if p.is_file() {
            found.push(p);
        }
    }
}

/// El motor y el modelo que haya en la carpeta.
pub fn engine() -> Option<(PathBuf, PathBuf)> {
    let mut files = Vec::new();
    walk(&folder(), 2, &mut files);
    let name = |p: &Path| p.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    let exe = files.iter().find(|p| matches!(name(p).as_str(), "llama-server.exe" | "llama-server.cmd"))?.clone();
    let model = files.into_iter().find(|p| name(p).ends_with(".gguf") && !name(p).starts_with("mmproj") && !name(p).starts_with("mtp"))?;
    Some((exe, model))
}

fn curl(url: &str, body: Option<&str>, secs: u64) -> Option<String> {
    let mut c = Command::new("curl.exe");
    c.args(["-s", "-f", "--max-time", &secs.to_string()]);
    if body.is_some() {
        c.args(["-H", "Content-Type: application/json", "--data-binary", "@-"]);
    }
    let mut child = c.arg(url).creation_flags(CREATE_NO_WINDOW).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let mut i = child.stdin.take()?;
    let b = body.unwrap_or("").to_string();
    std::thread::spawn(move || i.write_all(b.as_bytes()));
    let mut out = Vec::new();
    child.stdout.take()?.read_to_end(&mut out).ok()?;
    child.wait().ok()?.success().then(|| String::from_utf8_lossy(&out).into_owned())
}

const OPEN: &str = "<<<ARCHIVO ";
const CLOSE: &str = "<<<FIN>>>";

/// Archivos completos dentro de la respuesta, y lo demás como comentario.
fn split(said: &str) -> (Vec<(String, String)>, String) {
    let (mut files, mut rest, mut s) = (Vec::new(), String::new(), said);
    while let Some(i) = s.find(OPEN) {
        rest += &s[..i];
        let after = &s[i + OPEN.len()..];
        let Some((path, body)) = after.split_once(">>>") else { break };
        // Sin cierre, el archivo quedó cortado: no se escribe.
        let Some((body, next)) = body.split_once(CLOSE) else {
            rest += &format!("\n[«{}» llegó cortado y no se guardó]", path.trim());
            s = "";
            break;
        };
        let mut b = body.trim_matches(['\r', '\n']).to_string();
        if b.starts_with("```") {
            b = b.split_once('\n').map_or(String::new(), |x| x.1.into());
            b = b.trim_end().trim_end_matches("```").trim_end().into();
        }
        files.push((path.trim().into(), b + "\n"));
        s = next;
    }
    rest += s;
    (files, rest.trim().into())
}

pub fn run(order: &str) -> Result<i32, String> {
    let (exe, model) = engine().ok_or("Falta el motor o el modelo en la carpeta de modelos")?;
    let here = std::env::current_dir().map_err(text)?;
    let mine: Vec<String> = serde_json::from_str(&std::env::var("STELL_ARCHIVOS").unwrap_or_default()).unwrap_or_default();
    let mut now = String::new();
    for f in &mine {
        if let Ok(s) = std::fs::read_to_string(here.join(f)) {
            now += &format!("{OPEN}{f}>>>\n{s}\n{CLOSE}\n");
        }
    }
    if now.len() > 18_000 {
        return Err("Esos archivos son demasiado largos para el modelo local".into());
    }
    let port = std::net::TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map_err(text)?.port();
    let mut server = Command::new(exe)
        .arg("-m")
        .arg(model)
        .args(["-c", "12288", "-np", "1", "--host", "127.0.0.1", "--port", &port.to_string()])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("No pude abrir el modelo local: {e}"))?;
    crate::voz::tie(&server);
    let (base, t) = (format!("http://127.0.0.1:{port}"), Instant::now());
    while curl(&format!("{base}/health"), None, 2).is_none() {
        if t.elapsed() > Duration::from_secs(90) || matches!(server.try_wait(), Ok(Some(_))) {
            let _ = server.kill();
            return Err("El modelo local no arrancó. Quizá no hay memoria libre".into());
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    let how = format!("No tienes herramientas. Para crear o cambiar un archivo, escríbelo completo así, sin explicaciones dentro:\n{OPEN}ruta/exacta>>>\ncontenido\n{CLOSE}\nSolo puedes escribir: {}. Después, en una o dos frases, di qué hiciste. Si no hay que escribir archivos, responde directamente.", if mine.is_empty() { "ninguno".into() } else { mine.join(", ") });
    let ask = format!("{order}\n\nTus archivos ahora:\n{}", if now.is_empty() { "Todavía no existen.".into() } else { now });
    let body = serde_json::json!({ "messages": [{ "role": "system", "content": how }, { "role": "user", "content": ask }], "temperature": 0.2, "max_tokens": 5000, "chat_template_kwargs": { "enable_thinking": false } });
    let r = curl(&format!("{base}/v1/chat/completions"), Some(&body.to_string()), 600);
    let _ = server.kill();
    let r: serde_json::Value = serde_json::from_str(&r.ok_or("El modelo local no respondió")?).map_err(text)?;
    let said = r["choices"][0]["message"]["content"].as_str().unwrap_or("");
    let (files, note) = split(said);
    let mut done = Vec::new();
    for (path, s) in files {
        // Nunca fuera de lo suyo.
        let ok = crate::plan::norm(&path, &here).is_ok_and(|p| mine.iter().any(|m| crate::plan::norm(m, &here).is_ok_and(|m| crate::plan::inside(&p, &m))));
        if !ok {
            println!("[No escribí «{path}»: no es uno de mis archivos]");
            continue;
        }
        let f = here.join(&path);
        std::fs::create_dir_all(f.parent().unwrap_or(&here)).map_err(text)?;
        std::fs::write(&f, s).map_err(text)?;
        done.push(path);
    }
    if !mine.is_empty() && done.is_empty() {
        return Err(format!("El modelo local no entregó sus archivos. Dijo: {}", agentes::tail(&note, 300)));
    }
    println!("{}\n{note}", if done.is_empty() { String::new() } else { format!("Escribí: {}", done.join(", ")) });
    Ok(0)
}

#[cfg(test)]
mod tests {
    #[test]
    fn takes_whole_files() {
        let (f, r) = super::split("Va:\n<<<ARCHIVO src/a.ts>>>\n```ts\nlet a = 1;\n```\n<<<FIN>>>\nListo.\n<<<ARCHIVO b.ts>>>\nlet b");
        assert_eq!(f, [("src/a.ts".to_string(), "let a = 1;\n".to_string())]);
        assert!(r.contains("Listo.") && r.contains("cortado"));
    }
}
