//! Archivos que el usuario manda en un chat. Se guardan en `adjuntos`, dentro de la memoria, y no suben a GitHub.

use crate::{memory_dir, text, valid_id, CREATE_NO_WINDOW};
use std::{
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use tauri::ipc::{InvokeBody, Request, Response};

const MAX: u64 = 200 * 1024 * 1024;

fn folder(chat: &str) -> Result<PathBuf, String> {
    if !valid_id(chat) {
        return Err("Ese chat no es válido".into());
    }
    let dir = memory_dir().join("adjuntos").join(chat);
    std::fs::create_dir_all(&dir).map_err(text)?;
    Ok(dir)
}

/// Deja un nombre que Windows acepte y que no salga de la carpeta.
fn clean(name: &str) -> String {
    let s: String = name.chars().map(|c| if c.is_control() || "<>:\"/\\|?*[]".contains(c) { '_' } else { c }).collect();
    let n = s.chars().count();
    let s: String = s.chars().skip(n.saturating_sub(100)).collect();
    let s = s.trim_matches(['.', ' ']);
    if s.is_empty() { "archivo".into() } else { s.into() }
}

fn free(dir: &Path, name: &str) -> PathBuf {
    let (stem, ext) = match name.rsplit_once('.') {
        Some((a, b)) if !a.is_empty() => (a, format!(".{b}")),
        _ => (name, String::new()),
    };
    (1..).map(|n| dir.join(if n == 1 { name.to_string() } else { format!("{stem}-{n}{ext}") })).find(|p| !p.exists()).unwrap()
}

/// Recibe los bytes tal cual; el nombre viene codificado en la cabecera.
#[tauri::command(async)]
pub fn attach_save(request: Request<'_>) -> Result<String, String> {
    let head = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let InvokeBody::Raw(data) = request.body() else { return Err("El archivo llegó en un formato inesperado".into()) };
    if data.len() as u64 > MAX {
        return Err("Pesa más de 200 MB".into());
    }
    let name: Vec<u8> = head("x-name").split(',').filter_map(|n| n.parse().ok()).collect();
    let file = free(&folder(&head("x-chat"))?, &clean(&String::from_utf8_lossy(&name)));
    std::fs::write(&file, data).map_err(text)?;
    Ok(file.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn attach_read(path: String) -> Result<Response, String> {
    let m = std::fs::metadata(&path).map_err(text)?;
    if !m.is_file() || m.len() > MAX {
        return Err("No es un archivo o pesa más de 200 MB".into());
    }
    std::fs::read(&path).map(Response::new).map_err(text)
}

/// Lo que hay copiado en Windows: archivos o una captura. La captura se guarda como imagen.
#[tauri::command(async)]
pub fn attach_clipboard(chat: String) -> Result<Vec<String>, String> {
    let shot = free(&folder(&chat)?, "captura.png");
    const SCRIPT: &str = "$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type -AssemblyName System.Windows.Forms,System.Drawing;\
        $f=[Windows.Forms.Clipboard]::GetFileDropList();if($f.Count){$f|%{$_}}\
        else{$i=[Windows.Forms.Clipboard]::GetImage();if($i){$i.Save($env:STELL_CAPTURA,[Drawing.Imaging.ImageFormat]::Png);$env:STELL_CAPTURA}}";
    let out = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-STA", "-Command", SCRIPT])
        .env("STELL_CAPTURA", &shot)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .output()
        .map_err(text)?;
    if !out.status.success() {
        return Err("No pude leer lo que copiaste".into());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim_start_matches('\u{feff}').lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect())
}

#[cfg(test)]
mod tests {
    #[test]
    fn names_stay_inside() {
        assert_eq!(super::clean("..\\..\\a:b.png"), "_.._a_b.png");
        assert_eq!(super::clean(" .. "), "archivo");
        assert_eq!(super::clean("Informe año 2026.pdf"), "Informe año 2026.pdf");
    }
}
