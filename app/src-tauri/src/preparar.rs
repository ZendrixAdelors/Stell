//! Primera vez en una computadora: Stell se copia a su sitio, trae su voz y crea una memoria vacía.
//! También funciona sin ventana, con `Stell.exe --instalar`, para que Claude la instale por ti.

use crate::{memory_dir, testing, text, CREATE_NO_WINDOW};
use std::{
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Emitter};

/// Un archivo que se baja de su sitio oficial. Si su huella no coincide, no se usa.
struct Item {
    url: &'static str,
    size: u64,
    sha: &'static str,
    to: &'static str,
    zip: bool,
}

const fn item(url: &'static str, size: u64, sha: &'static str, to: &'static str, zip: bool) -> Item {
    Item { url, size, sha, to, zip }
}

/// Con tarjeta NVIDIA: el reconocimiento más preciso.
const EAR_GPU: [Item; 2] = [
    item("https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cuda-12.4.0-x64.zip", 735_571_214, "34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039", "whisper", true),
    item("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin", 574_041_195, "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2", "whisper/modelo.bin", false),
];
/// Sin tarjeta NVIDIA: uno más liviano que corre en el procesador.
const EAR_CPU: [Item; 2] = [
    item("https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip", 9_168_428, "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b", "whisper", true),
    item("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin", 190_085_487, "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb", "whisper/modelo.bin", false),
];
const MOUTH: [Item; 3] = [
    item("https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip", 22_477_236, "f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea", "piper", true),
    item("https://huggingface.co/rhasspy/piper-voices/resolve/main/es/es_MX/claude/high/es_MX-claude-high.onnx", 63_122_309, "3ef40a71ea63852cd8ab7e6fa7d2ecdcfa67a0b47c9c48e3f10e02ee02083ea0", "piper/voz.onnx", false),
    item("https://huggingface.co/rhasspy/piper-voices/resolve/main/es/es_MX/claude/high/es_MX-claude-high.onnx.json", 4_963, "1afc81f703c0e4cb3b4d7c0dca096b8b54a98806807f0170cf5eb5557723c12d", "piper/voz.onnx.json", false),
];

const MARK: &str = ".nueva";

fn quiet(program: &str) -> Command {
    let mut c = Command::new(program);
    c.creation_flags(CREATE_NO_WINDOW).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    c
}

fn has_nvidia() -> bool {
    quiet("nvidia-smi.exe").arg("-L").status().is_ok_and(|s| s.success())
}

/// Carpeta donde está este ejecutable.
fn here() -> PathBuf {
    std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).unwrap_or_default()
}

fn voice_dir(base: &Path) -> PathBuf {
    if testing() { memory_dir().join("voz") } else { base.join("voz") }
}

fn has_voice(base: &Path) -> (bool, bool) {
    let v = voice_dir(base);
    (v.join("whisper/whisper-server.exe").is_file() && v.join("whisper/modelo.bin").is_file(), v.join("piper/piper.exe").is_file() && v.join("piper/voz.onnx").is_file())
}

/// Sitio definitivo: la carpeta de programas del usuario.
fn home() -> PathBuf {
    PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default()).join("Programs").join("Stell")
}

/// ¿Se abrió desde Descargas o una carpeta de paso, sin estar instalada?
fn loose() -> bool {
    let (h, b) = (here(), has_voice(&here()));
    h != home() && !b.0 && !b.1 && !h.join("app").is_dir()
}

/// Crea la memoria vacía si no hay ninguna.
pub fn seed() {
    let dir = memory_dir();
    if dir.join("identidad.md").exists() {
        return;
    }
    let who = include_str!("../../identidad.md").replace("{memoria}", &dir.to_string_lossy());
    let _ = std::fs::create_dir_all(dir.join("resumen"));
    let _ = std::fs::write(dir.join("identidad.md"), who);
    if !dir.join("INDICE.md").exists() {
        let _ = std::fs::write(dir.join("INDICE.md"), "# Índice de memoria\n\n");
    }
    let _ = std::fs::write(dir.join(MARK), "");
}

#[tauri::command(async)]
pub fn setup_state() -> serde_json::Value {
    let gpu = has_nvidia();
    let (ear, mouth) = has_voice(&here());
    let near = PathBuf::from("C:\\Claude_Core\\voz");
    let old = !testing() && near.join("whisper").is_dir() && near.join("piper").is_dir();
    let ear_mb = (if gpu { &EAR_GPU } else { &EAR_CPU }).iter().map(|i| i.size).sum::<u64>() / 1_000_000;
    serde_json::json!({
        "nueva": memory_dir().join(MARK).exists(), "suelta": loose(), "sitio": home(), "oido": ear || old, "boca": mouth || old, "nvidia": gpu,
        "oidoMB": ear_mb, "bocaMB": MOUTH.iter().map(|i| i.size).sum::<u64>() / 1_000_000,
        "git": crate::agentes::find("git").is_some(), "claude": crate::claude_status(), "memoria": memory_dir(),
    })
}

#[tauri::command]
pub fn setup_done() {
    let _ = std::fs::remove_file(memory_dir().join(MARK));
}

static STOP: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn setup_stop() {
    STOP.store(true, Ordering::Relaxed);
}

fn fingerprint(f: &Path) -> Option<String> {
    let o = Command::new("certutil.exe").args(["-hashfile", &f.to_string_lossy(), "SHA256"]).creation_flags(CREATE_NO_WINDOW).stdin(Stdio::null()).output().ok()?;
    String::from_utf8_lossy(&o.stdout).lines().map(|l| l.trim().replace(' ', "").to_lowercase()).find(|l| l.len() == 64 && l.chars().all(|c| c.is_ascii_hexdigit()))
}

/// Baja un archivo, lo comprueba y lo deja en su sitio. Si se cortó antes, continúa.
fn fetch(it: &Item, voice: &Path, tell: &dyn Fn(u64)) -> Result<(), String> {
    let part = voice.join(".bajando").join(it.sha);
    std::fs::create_dir_all(part.parent().unwrap()).map_err(|e| format!("No pude escribir en {}: {e}", voice.display()))?;
    let size = |p: &Path| std::fs::metadata(p).map_or(0, |m| m.len());
    if size(&part) != it.size {
        let mut child = quiet("curl.exe").args(["-L", "--fail", "--retry", "5", "--retry-delay", "2", "-C", "-", "-o"]).arg(&part).arg(it.url).spawn().map_err(text)?;
        crate::voz::tie(&child);
        let ok = loop {
            if let Some(s) = child.try_wait().map_err(text)? {
                break s.success();
            }
            if STOP.load(Ordering::Relaxed) {
                let _ = child.kill();
                return Err("Descarga detenida".into());
            }
            tell(size(&part));
            std::thread::sleep(Duration::from_millis(400));
        };
        if !ok {
            return Err("Se cortó la descarga. Vuelve a intentarlo y continúa donde quedó".into());
        }
    }
    if fingerprint(&part).as_deref() != Some(it.sha) {
        let _ = std::fs::remove_file(&part);
        return Err("Un archivo llegó dañado o cambió en su sitio oficial, así que no lo usé".into());
    }
    let to = voice.join(it.to);
    if !it.zip {
        std::fs::create_dir_all(to.parent().unwrap()).map_err(text)?;
        return std::fs::rename(&part, to).map_err(text);
    }
    let open = voice.join(".bajando").join("abierto");
    let _ = std::fs::remove_dir_all(&open);
    std::fs::create_dir_all(&open).map_err(text)?;
    let tar = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or("C:\\Windows".into())).join("System32").join("tar.exe");
    if !quiet(&tar.to_string_lossy()).arg("-xf").arg(&part).arg("-C").arg(&open).status().is_ok_and(|s| s.success()) {
        return Err("No pude abrir un archivo descargado".into());
    }
    // Vienen dentro de una carpeta; de whisper solo hace falta el servidor y sus bibliotecas.
    let inner = std::fs::read_dir(&open).map_err(text)?.flatten().next().ok_or("El archivo llegó vacío")?.path();
    std::fs::create_dir_all(&to).map_err(text)?;
    for e in std::fs::read_dir(inner).map_err(text)?.flatten() {
        let n = e.file_name().to_string_lossy().to_lowercase();
        if it.to == "whisper" && !(n == "whisper-server.exe" || n == "whisper.dll" || n.starts_with("ggml") || n.starts_with("cublas") || n.starts_with("cudart")) {
            continue;
        }
        let dest = to.join(e.file_name());
        if dest.is_dir() {
            let _ = std::fs::remove_dir_all(&dest);
        }
        std::fs::rename(e.path(), dest).map_err(text)?;
    }
    let _ = std::fs::remove_dir_all(&open);
    std::fs::remove_file(part).map_err(text)
}

fn voice(base: &Path, ear: bool, mouth: bool, light: bool, tell: &dyn Fn(u64, u64)) -> Result<(), String> {
    STOP.store(false, Ordering::Relaxed);
    let dir = voice_dir(base);
    let have = has_voice(base);
    let mut all: Vec<&Item> = Vec::new();
    if mouth && !have.1 {
        all.extend(&MOUTH);
    }
    if ear && !have.0 {
        all.extend(if has_nvidia() && !light { &EAR_GPU } else { &EAR_CPU });
    }
    let total: u64 = all.iter().map(|i| i.size).sum();
    let mut done = 0;
    for it in all {
        fetch(it, &dir, &|n| tell(done + n, total))?;
        done += it.size;
        tell(done, total);
    }
    let _ = std::fs::remove_dir_all(dir.join(".bajando"));
    Ok(())
}

/// Descarga la voz y va avisando cuánto lleva.
#[tauri::command(async)]
pub fn setup_voice(app: AppHandle, ear: bool, mouth: bool, light: bool) -> Result<(), String> {
    voice(&here(), ear, mouth, light, &|a, b| drop(app.emit_to("main", "preparar", (a, b))))
}

/// Copia Stell a su sitio y crea sus accesos directos.
fn install() -> Result<PathBuf, String> {
    let (to, me) = (home(), std::env::current_exe().map_err(text)?);
    std::fs::create_dir_all(&to).map_err(text)?;
    let exe = to.join("Stell.exe");
    if me != exe {
        // Una versión abierta no se puede reemplazar, pero sí apartar.
        if exe.exists() {
            let _ = std::fs::remove_file(to.join("Stell.anterior.exe"));
            std::fs::rename(&exe, to.join("Stell.anterior.exe")).map_err(text)?;
        }
        std::fs::copy(&me, &exe).map_err(text)?;
    }
    let q = |p: &Path| p.to_string_lossy().replace('\'', "''");
    let link = format!(
        "$s=New-Object -ComObject WScript.Shell; foreach($d in [Environment]::GetFolderPath('Desktop'),[Environment]::GetFolderPath('Programs')){{ $l=$s.CreateShortcut((Join-Path $d 'Stell.lnk')); $l.TargetPath='{}'; $l.WorkingDirectory='{}'; $l.Save() }}",
        q(&exe),
        q(&to)
    );
    let _ = quiet("powershell.exe").args(["-NoProfile", "-Command", &link]).status();
    Ok(exe)
}

/// Desde la bienvenida: instala, abre la copia instalada y cierra esta.
#[tauri::command(async)]
pub fn setup_install(app: AppHandle) -> Result<(), String> {
    let exe = install()?;
    // Espera a que esta se cierre: solo puede haber una abierta.
    let go = format!("Start-Sleep 2; Start-Process '{}'", exe.to_string_lossy().replace('\'', "''"));
    quiet("powershell.exe").args(["-NoProfile", "-Command", &go]).spawn().map_err(text)?;
    app.exit(0);
    Ok(())
}

/// `Stell.exe --instalar [--sin-voz | --voz-ligera]`: todo sin ventana, contando cada paso.
pub fn run(args: &[String]) -> i32 {
    let has = |a: &str| args.iter().any(|x| x == a);
    let r = (|| {
        let exe = install()?;
        println!("Stell quedó en {}", exe.display());
        if !has("--sin-voz") {
            println!("Bajando la voz de sus sitios oficiales. Puede tardar varios minutos.");
            let last = std::cell::Cell::new(0);
            voice(&home(), true, true, has("--voz-ligera"), &|a, b| {
                let p = a * 100 / b.max(1);
                if p >= last.get() + 10 {
                    last.set(p - p % 10);
                    println!("{} % de {} MB", last.get(), b / 1_000_000);
                }
            })?;
        }
        Ok::<_, String>(exe)
    })();
    match r {
        Ok(_) => {
            println!("Falta Claude Code: {}", if crate::claude_status() == "missing" { "sí, instálalo con: winget install -e --id Anthropic.ClaudeCode" } else { "no" });
            println!("Falta Git: {}", if crate::agentes::find("git").is_none() { "sí, instálalo con: winget install -e --id Git.Git" } else { "no" });
            println!("Listo. Abre «Stell» desde el escritorio: ahí se inicia sesión y se elige cómo trabajar.");
            0
        }
        Err(e) => {
            println!("No pude terminar: {e}");
            1
        }
    }
}
