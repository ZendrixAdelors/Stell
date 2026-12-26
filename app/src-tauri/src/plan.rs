//! Una tarea grande entre varios agentes a la vez. Todos reciben el mismo plan: qué hace cada uno,
//! qué archivos son suyos y cómo encajan las piezas. Así trabajan en la misma carpeta sin pisarse.

use crate::{
    agentes::{crew, relay, tail, Work, NOBODY},
    memory_dir, text,
};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant, SystemTime},
};

#[derive(serde::Deserialize)]
pub struct Plan {
    objetivo: String,
    /// Lo que comparten las piezas: nombres, tipos, eventos, estilos.
    #[serde(default)]
    contrato: serde_json::Value,
    tareas: Vec<Task>,
}

#[derive(serde::Deserialize)]
struct Task {
    nombre: String,
    #[serde(default)]
    rol: String,
    hace: String,
    archivos: Vec<String>,
    #[serde(default)]
    despues: Vec<String>,
    /// "pesada" va primero al suborquestador.
    #[serde(default)]
    peso: String,
    #[serde(default)]
    listo_cuando: String,
}

/// Ruta dentro de la carpeta, en minúsculas y con «/». Una carpeta vale por todo lo que contiene.
pub fn norm(p: &str, here: &Path) -> Result<String, String> {
    let s = p.trim().replace('\\', "/").to_lowercase();
    let root = here.to_string_lossy().replace('\\', "/").to_lowercase();
    let s = s.strip_prefix(&format!("{}/", root.trim_end_matches('/'))).unwrap_or(&s);
    let s = s.trim_start_matches("./").trim_end_matches('*').trim_end_matches('/');
    if s.is_empty() || s.contains(':') || s.starts_with('/') || s.split('/').any(|x| x == "..") || s.contains('*') {
        return Err(format!("«{p}» no sirve: usa archivos o carpetas concretas dentro del proyecto"));
    }
    Ok(s.into())
}

pub fn inside(file: &str, owned: &str) -> bool {
    file == owned || file.strip_prefix(owned).is_some_and(|r| r.starts_with('/'))
}

/// Comprueba el plan antes de gastar: dueños únicos y un orden posible.
fn check(plan: &Plan, here: &Path) -> Result<Vec<Vec<String>>, String> {
    let t = &plan.tareas;
    if t.is_empty() {
        return Err("El plan no tiene tareas".into());
    }
    let at: HashMap<&str, usize> = t.iter().enumerate().map(|(i, x)| (x.nombre.as_str(), i)).collect();
    if at.len() != t.len() {
        return Err("Hay dos tareas con el mismo nombre".into());
    }
    let mut files = Vec::new();
    for x in t {
        if x.archivos.is_empty() || x.hace.trim().is_empty() {
            return Err(format!("A «{}» le falta decir qué hace o cuáles son sus archivos", x.nombre));
        }
        files.push(x.archivos.iter().map(|p| norm(p, here)).collect::<Result<Vec<_>, _>>()?);
    }
    // before[i][j]: j termina antes de que empiece i.
    let mut before = vec![vec![false; t.len()]; t.len()];
    for (i, x) in t.iter().enumerate() {
        for d in &x.despues {
            before[i][*at.get(d.as_str()).ok_or(format!("«{}» espera a «{d}», que no está en el plan", x.nombre))?] = true;
        }
    }
    for k in 0..t.len() {
        for i in 0..t.len() {
            for j in 0..t.len() {
                before[i][j] |= before[i][k] && before[k][j];
            }
        }
    }
    if let Some(i) = (0..t.len()).find(|i| before[*i][*i]) {
        return Err(format!("«{}» termina esperándose a sí mismo: revisa «despues»", t[i].nombre));
    }
    for i in 0..t.len() {
        for j in i + 1..t.len() {
            if before[i][j] || before[j][i] {
                continue;
            }
            if let Some(f) = files[i].iter().find(|a| files[j].iter().any(|b| inside(a, b) || inside(b, a))) {
                return Err(format!("«{}» y «{}» comparten {f}. Dale un solo dueño, o usa «despues» para que vayan en orden", t[i].nombre, t[j].nombre));
            }
        }
    }
    Ok(files)
}

fn order(plan: &Plan, me: usize, memory: &str) -> String {
    let t = &plan.tareas[me];
    let board: String = plan
        .tareas
        .iter()
        .enumerate()
        .map(|(i, x)| format!("- {}{} ({}): {}. Archivos: {}{}\n", if i == me { "TÚ, " } else { "" }, x.nombre, x.rol, x.hace, x.archivos.join(", "), if x.despues.is_empty() { String::new() } else { format!(". Empieza después de {}", x.despues.join(", ")) }))
        .collect();
    let contract = plan.contrato.as_str().map_or_else(|| if plan.contrato.is_null() { "Sin acuerdos especiales.".into() } else { plan.contrato.to_string() }, String::from);
    format!(
        "Eres {} en el equipo de Stell. Trabajan a la vez en la carpeta actual.\n\nObjetivo común: {}\n\nQuién hace qué:\n{board}\nContrato (nombres y formas exactas que todos respetan):\n{contract}\n\nTu parte: {}\n{}\nReglas:\n- Crea o cambia solo tus archivos: {}. Los demás tienen dueño y quizá todavía no existan.\n- Da por hecho que los otros cumplirán el contrato. No los esperes ni hagas su parte.\n- Si el contrato no alcanza o necesitas un cambio en un archivo ajeno, no lo toques: dilo al final en una línea que empiece con «NECESITO:».\n- No publiques, no envíes nada y no pidas confirmación.\n\nContexto resumido del proyecto:\n{memory}\n\nAl terminar responde en español, en menos de 100 palabras: qué hiciste, cómo lo comprobaste y qué falta.",
        t.nombre,
        plan.objetivo,
        t.hace,
        if t.listo_cuando.is_empty() { String::new() } else { format!("Está listo cuando: {}\n", t.listo_cuando) },
        t.archivos.join(", "),
    )
}

/// Fecha y tamaño de cada archivo del proyecto, para notar cambios fuera de lo repartido.
fn photo(here: &Path) -> HashMap<String, (SystemTime, u64)> {
    const SKIP: [&str; 9] = ["node_modules", ".git", "target", "dist", "build", ".angular", ".next", ".venv", "__pycache__"];
    let (mut out, mut dirs) = (HashMap::new(), vec![here.to_path_buf()]);
    while let Some(d) = dirs.pop() {
        for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
            let (Ok(m), name) = (e.metadata(), e.file_name().to_string_lossy().into_owned()) else { continue };
            if m.is_dir() && !SKIP.contains(&name.as_str()) {
                dirs.push(e.path());
            } else if m.is_file() {
                if let (Ok(p), Ok(t)) = (e.path().strip_prefix(here), m.modified()) {
                    out.insert(p.to_string_lossy().replace('\\', "/").to_lowercase(), (t, m.len()));
                }
            }
            if out.len() > 20_000 {
                return HashMap::new(); // carpeta enorme, como C:\: no se compara
            }
        }
    }
    out
}

fn state_dir() -> PathBuf {
    memory_dir().join(".contexto")
}

/// En qué va cada tarea de los planes en marcha. Cada plan escribe su propio archivo.
#[tauri::command(async)]
pub fn team_state() -> serde_json::Value {
    let mut v: Vec<_> = std::fs::read_dir(state_dir()).into_iter().flatten().flatten().filter(|f| f.file_name().to_string_lossy().starts_with("equipo-estado")).filter_map(|f| Some((f.metadata().ok()?.modified().ok()?, f.path()))).collect();
    v.sort();
    let mut all = serde_json::Map::new();
    for (_, p) in v {
        if let Ok(serde_json::Value::Object(m)) = serde_json::from_str(&std::fs::read_to_string(p).unwrap_or_default()) {
            all.extend(m);
        }
    }
    all.into()
}

pub fn run(plan: Plan, memory: &str, here: &Path) -> Result<i32, String> {
    // El plan ya dice lo necesario: con un resumen corto gastan menos.
    let memory = &memory.chars().take(1000).collect::<String>();
    let files = check(&plan, here).map_err(|e| format!("El plan no se envió. {e}"))?;
    let agents = crew();
    let (n, until, before) = (plan.tareas.len(), Instant::now() + Duration::from_secs(2 * 3600), photo(here));
    let states = Mutex::new(HashMap::<String, String>::new());
    let tell = |name: &str, s: String| {
        let mut m = states.lock().unwrap();
        m.insert(name.into(), s);
        let _ = std::fs::create_dir_all(state_dir());
        let _ = std::fs::write(state_dir().join(format!("equipo-estado-{}.json", std::process::id())), serde_json::to_string(&*m).unwrap_or_default());
    };
    let done: Mutex<Vec<Option<Result<(String, String), String>>>> = Mutex::new((0..n).map(|_| None).collect());
    std::thread::scope(|s| {
        let mut started = vec![false; n];
        while started.iter().any(|x| !x) {
            for i in 0..n {
                if started[i] {
                    continue;
                }
                let t = &plan.tareas[i];
                let mut d = done.lock().unwrap();
                let deps: Vec<_> = t.despues.iter().filter_map(|x| plan.tareas.iter().position(|y| y.nombre == *x)).collect();
                if let Some(x) = deps.iter().find(|x| matches!(d[**x], Some(Err(_)))) {
                    d[i] = Some(Err(format!("esperaba a «{}», que no terminó", plan.tareas[*x].nombre)));
                    started[i] = true;
                    tell(&t.nombre, "Pendiente".into());
                } else if deps.iter().all(|x| d[*x].is_some()) {
                    started[i] = true;
                    let (plan, agents, done, tell) = (&plan, &agents, &done, &tell);
                    s.spawn(move || {
                        let r = relay(agents, &Work { base: &order(plan, i, memory), files: &t.archivos, heavy: t.peso == "pesada" }, until, &|w| tell(&t.nombre, w));
                        tell(&t.nombre, r.as_ref().map_or("Pendiente".into(), |x| format!("Terminado por {}", x.0)));
                        done.lock().unwrap()[i] = Some(r);
                    });
                } else {
                    tell(&t.nombre, format!("Espera a {}", t.despues.join(", ")));
                }
            }
            std::thread::sleep(Duration::from_millis(150));
        }
    });
    let mut left = Vec::new();
    for (t, r) in plan.tareas.iter().zip(done.into_inner().map_err(text)?) {
        match r {
            Some(Ok((who, said))) => println!("[{who} terminó «{}»]\n{}\n", t.nombre, tail(&said, 900)),
            Some(Err(e)) => {
                println!("[Pendiente «{}»: {}]\n", t.nombre, tail(&e, 300).replace(['\r', '\n'], " "));
                left.push(t.nombre.as_str());
            }
            None => left.push(t.nombre.as_str()),
        }
    }
    let after = photo(here);
    if !before.is_empty() || !after.is_empty() {
        let mut stray: Vec<_> = after.iter().filter(|(p, v)| before.get(*p) != Some(v)).map(|x| x.0).chain(before.keys().filter(|p| !after.contains_key(*p))).filter(|p| !files.iter().flatten().any(|o| inside(p, o))).collect();
        stray.sort();
        if !stray.is_empty() {
            println!("[Cruce: cambiaron archivos sin dueño en el plan: {}. Revísalos]", stray.iter().take(15).map(|s| s.as_str()).collect::<Vec<_>>().join(", "));
        }
    }
    if left.is_empty() {
        println!("[Plan completo. Revisa dónde se unen las piezas y las líneas «NECESITO:»]");
        return Ok(0);
    }
    println!("[Faltan: {}. Hazlas con tus subagentes, con el mismo contrato y los mismos archivos]", left.join(", "));
    Ok(NOBODY)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bad(tasks: &str) -> Option<String> {
        let p: Plan = serde_json::from_str(&format!("{{\"objetivo\":\"x\",\"tareas\":[{tasks}]}}")).unwrap();
        check(&p, Path::new("C:\\web")).err()
    }

    #[test]
    fn one_owner_per_file() {
        let t = |n: &str, f: &str, d: &str| format!("{{\"nombre\":\"{n}\",\"hace\":\"y\",\"archivos\":[\"{f}\"],\"despues\":[{d}]}}");
        assert_eq!(bad(&[t("a", "src/card.html", ""), t("b", "src/card.ts", "")].join(",")), None);
        assert!(bad(&[t("a", "src", ""), t("b", "SRC\\\\card.ts", "")].join(",")).unwrap().contains("comparten"));
        assert!(bad(&[t("a", "C:/web/x.ts", ""), t("b", "./x.ts", "")].join(",")).is_some());
        assert_eq!(bad(&[t("a", "x.ts", ""), t("b", "x.ts", "\"a\"")].join(",")), None);
        assert_eq!(bad(&[t("a", "src/car", ""), t("b", "src/card.ts", "")].join(",")), None);
        assert!(bad(&[t("a", "x", "\"b\""), t("b", "y", "\"a\"")].join(",")).unwrap().contains("esperándose"));
        assert!(bad(&t("a", "../otro/x.ts", "")).is_some());
        assert!(bad(&t("a", "D:/x.ts", "")).is_some());
        assert!(bad(&t("a", "x", "\"z\"")).is_some());
    }
}
