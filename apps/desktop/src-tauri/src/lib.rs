use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

#[derive(Serialize)]
struct DesktopInfo {
    platform: &'static str,
    arch: &'static str,
    version: &'static str,
}

fn sanitize_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || c == '.' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "note.md".to_string()
    } else if trimmed.ends_with(".md") {
        trimmed.to_string()
    } else {
        format!("{trimmed}.md")
    }
}

#[tauri::command]
fn get_desktop_info() -> DesktopInfo {
    DesktopInfo {
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        version: env!("CARGO_PKG_VERSION"),
    }
}

/// Safely exports a Markdown note into the application's dedicated local exports folder
/// (strictly prevents path traversal outside app data directory).
#[tauri::command]
fn export_note_local_file(
    app: tauri::AppHandle,
    file_name: String,
    markdown_content: String,
) -> Result<String, String> {
    let base_dir: PathBuf = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Cannot resolve app data dir: {e}"))?
        .join("exports");

    fs::create_dir_all(&base_dir).map_err(|e| format!("Cannot create exports dir: {e}"))?;
    let safe_name = sanitize_filename(&file_name);
    let target_path = base_dir.join(safe_name);

    fs::write(&target_path, markdown_content.as_bytes())
        .map_err(|e| format!("Failed writing export file: {e}"))?;

    Ok(target_path.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_desktop_info,
            export_note_local_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running NoteFlow Desktop application");
}
