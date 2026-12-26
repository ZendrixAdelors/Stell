//! Oído (Whisper) y voz (Piper). Los dos trabajan en esta computadora, sin internet ni tokens.

use crate::{testing, memory_dir, text, Core, CREATE_NO_WINDOW};
use std::{
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::PathBuf,
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    time::{Duration, Instant},
};
use tauri::{ipc::Response, State};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};

pub struct Ear {
    child: Child,
    port: u16,
}

pub struct Mouth {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    count: u64,
}

/// Si Stell se cierra de golpe, Windows cierra también estos programas.
pub fn tie(child: &Child) {
    static JOB: std::sync::OnceLock<isize> = std::sync::OnceLock::new();
    unsafe {
        let job = *JOB.get_or_init(|| {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as _, std::mem::size_of_val(&info) as u32);
            job as isize
        });
        AssignProcessToJobObject(job as _, child.as_raw_handle() as _);
    }
}

fn folder(name: &str) -> Result<PathBuf, String> {
    let near = if testing() && memory_dir().join("voz").join(name).is_dir() { memory_dir().join("voz").join(name) } else { std::env::current_exe().map_err(text)?.with_file_name("voz").join(name) };
    [near, PathBuf::from("C:\\Claude_Core\\voz").join(name)].into_iter().find(|p| p.is_dir()).ok_or("Falta descargar mi voz. Escribe /bienvenida para hacerlo".into())
}

/// Abre el oído y devuelve su puerto. Solo atiende a esta computadora.
#[tauri::command(async)]
pub fn ear_start(core: State<Core>) -> Result<u16, String> {
    let mut ear = core.ear.lock().unwrap();
    if let Some(e) = ear.as_mut() {
        if matches!(e.child.try_wait(), Ok(None)) {
            return Ok(e.port);
        }
    }
    let dir = folder("whisper")?;
    let port = TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map_err(text)?.port();
    let mut child = Command::new(dir.join("whisper-server.exe"))
        .args(["-m", "modelo.bin", "--host", "127.0.0.1", "--port", &port.to_string(), "-l", "es", "-nf", "-sns", "-nlp"])
        .current_dir(&dir)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("No pude abrir el reconocimiento de voz: {e}"))?;
    tie(&child);
    let start = Instant::now();
    while TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(200)).is_err() {
        if !matches!(child.try_wait(), Ok(None)) || start.elapsed() > Duration::from_secs(60) {
            let _ = child.kill();
            return Err("El reconocimiento de voz no pudo empezar".into());
        }
        std::thread::sleep(Duration::from_millis(60));
    }
    *ear = Some(Ear { child, port });
    Ok(port)
}

/// Libera la memoria del oído y de la voz.
#[tauri::command(async)]
pub fn voice_rest(core: State<Core>) {
    if let Some(mut e) = core.ear.lock().unwrap().take() {
        let _ = e.child.kill();
    }
    if let Some(mut m) = core.mouth.lock().unwrap().take() {
        let _ = m.child.kill();
    }
}

fn open_mouth() -> Result<Mouth, String> {
    let dir = folder("piper")?;
    let mut child = Command::new(dir.join("piper.exe"))
        .args(["-m", "voz.onnx", "--json-input", "-q", "--length_scale", "1.0", "--noise_w", "0.6", "--sentence_silence", "0.12"])
        .current_dir(&dir)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("No pude abrir la voz: {e}"))?;
    tie(&child);
    let stdin = child.stdin.take().ok_or("sin entrada")?;
    let stdout = BufReader::new(child.stdout.take().ok_or("sin salida")?);
    Ok(Mouth { child, stdin, stdout, count: 0 })
}

/// Convierte una frase en audio.
#[tauri::command(async)]
pub fn say(core: State<Core>, text: String) -> Result<Response, String> {
    let mut mouth = core.mouth.lock().unwrap();
    if !mouth.as_mut().is_some_and(|m| matches!(m.child.try_wait(), Ok(None))) {
        *mouth = Some(open_mouth()?);
    }
    let m = mouth.as_mut().unwrap();
    m.count += 1;
    let file = std::env::temp_dir().join(format!("adelors-{}-{}.wav", std::process::id(), m.count));
    let order = serde_json::json!({ "text": text.chars().take(600).collect::<String>(), "output_file": file });
    let mut line = String::new();
    let done = writeln!(m.stdin, "{order}").and_then(|_| m.stdin.flush()).and_then(|_| m.stdout.read_line(&mut line));
    let wav = std::fs::read(&file);
    let _ = std::fs::remove_file(&file);
    if !matches!(done, Ok(n) if n > 0) {
        *mouth = None;
        return Err("La voz se cerró".into());
    }
    wav.map(Response::new).map_err(|e| e.to_string())
}

// ---------- Ajustes ----------

/// `voz.json`, en la memoria, para que se pueda editar a mano.
fn config_file() -> Result<PathBuf, String> {
    let file = memory_dir().join("voz.json");
    if !file.exists() {
        std::fs::create_dir_all(memory_dir()).map_err(text)?;
        std::fs::write(&file, include_str!("../../voz.json")).map_err(text)?;
    }
    Ok(file)
}

#[tauri::command]
pub fn voice_config() -> Result<serde_json::Value, String> {
    let s = std::fs::read_to_string(config_file()?).map_err(text)?;
    serde_json::from_str(s.trim_start_matches('\u{feff}')).map_err(|e| format!("voz.json tiene un error: {e}"))
}

/// Cambia solo las opciones indicadas; el resto del archivo queda igual.
#[tauri::command]
pub fn voice_save(changes: serde_json::Map<String, serde_json::Value>) -> Result<(), String> {
    let mut all = voice_config()?;
    let map = all.as_object_mut().ok_or("voz.json debe ser un objeto")?;
    for (k, v) in changes {
        if ["trato", "siempre_activo", "leer_respuestas", "seguir_conversacion", "espera_segundos", "voz"].contains(&k.as_str()) {
            map.insert(k, v);
        }
    }
    std::fs::write(config_file()?, serde_json::to_string_pretty(&all).map_err(text)?).map_err(text)
}

#[tauri::command]
pub fn voice_edit() -> Result<(), String> {
    Command::new("notepad.exe").arg(config_file()?).spawn().map(|_| ()).map_err(text)
}
