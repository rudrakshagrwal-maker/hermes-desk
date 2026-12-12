#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;

#[tauri::command]
fn next_painting(previous: Option<String>) -> Option<(String, String)> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use rand::seq::SliceRandom;
    use std::{fs, path::PathBuf};

    // Only directory entries supply paths. The renderer can only exclude a name.
    let mut dir = app_data()?;
    if !dir.is_absolute()
        || previous
            .as_ref()
            .is_some_and(|name| name.contains("..") || name.contains(['/', '\\', ':']))
    {
        return None;
    }
    for part in ["Orca-RA", "backgrounds", "blurred"] {
        dir.push(part);
        if !fs::symlink_metadata(&dir).ok()?.is_dir() {
            return None;
        }
    }
    let mut files: Vec<_> = fs::read_dir(&dir).ok()?.flatten().collect();
    files.shuffle(&mut rand::rng());
    // Keep the current painting only when it is the sole readable image.
    files.sort_by_key(|file| file.file_name().to_str() == previous.as_deref());
    files.into_iter().find_map(|file| {
        let name = file.file_name().into_string().ok()?;
        let ext = name.rsplit_once('.')?.1;
        if name.contains("..")
            || !(ext.eq_ignore_ascii_case("jpg") || ext.eq_ignore_ascii_case("jpeg"))
            || !file.file_type().ok()?.is_file()
            || file.metadata().ok()?.len() > 8_000_000
        {
            return None;
        }
        let bytes = fs::read(file.path()).ok()?;
        bytes
            .starts_with(&[0xff, 0xd8, 0xff])
            .then(|| (name, STANDARD.encode(bytes)))
    })
}

/// Per-user application data: %APPDATA% on Windows, ~/Library/Application Support on macOS.
#[cfg(target_os = "macos")]
fn app_data() -> Option<std::path::PathBuf> {
    let mut dir = std::path::PathBuf::from(std::env::var_os("HOME")?);
    dir.push("Library");
    dir.push("Application Support");
    Some(dir)
}

#[cfg(not(target_os = "macos"))]
fn app_data() -> Option<std::path::PathBuf> {
    Some(std::path::PathBuf::from(std::env::var_os("APPDATA")?))
}

fn main() {
    tauri::Builder::default()
        .manage(engine::Engine::default())
        .invoke_handler(tauri::generate_handler![
            next_painting,
            engine::rpc,
            engine::rest,
            engine::transcribe_local,
            engine::answer_clarification
        ])
        .run(tauri::generate_context!())
        .expect("Hermes Desk could not open its window");
}
