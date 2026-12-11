#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;

fn main() {
    tauri::Builder::default()
        .manage(engine::Engine::default())
        .invoke_handler(tauri::generate_handler![
            engine::rpc,
            engine::rest,
            engine::transcribe_local,
            engine::answer_clarification
        ])
        .run(tauri::generate_context!())
        .expect("Hermes Desk could not open its window");
}
