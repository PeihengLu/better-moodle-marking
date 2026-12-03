use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, State, Theme};

struct PendingOpenFile(Mutex<Option<String>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FolderPdfEntry {
    path: String,
    name: String,
    relative_path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScanFolderResult {
    folder_path: String,
    files: Vec<FolderPdfEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DirEntryInfo {
    name: String,
    is_dir: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MultipartFilePart {
    field: String,
    file_path: String,
    filename: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HttpFetchRequest {
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    multipart_fields: Option<HashMap<String, String>>,
    multipart_files: Option<Vec<MultipartFilePart>>,
    save_to_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HttpFetchResponse {
    status: u16,
    ok: bool,
    text: String,
}

fn collect_pdfs_recursive(root: &Path, current: &Path, out: &mut Vec<FolderPdfEntry>) {
    let entries = match fs::read_dir(current) {
        Ok(e) => e,
        Err(_) => return,
    };
    let mut items: Vec<_> = entries.filter_map(|e| e.ok()).collect();
    items.sort_by(|a, b| {
        a.file_name()
            .to_string_lossy()
            .to_lowercase()
            .cmp(&b.file_name().to_string_lossy().to_lowercase())
    });

    for entry in items {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            collect_pdfs_recursive(root, &path, out);
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("pdf"))
            .unwrap_or(false)
        {
            let rel = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            out.push(FolderPdfEntry {
                path: path.to_string_lossy().to_string(),
                name,
                relative_path: rel,
            });
        }
    }
}

#[tauri::command]
fn scan_folder(folder_path: String) -> Result<ScanFolderResult, String> {
    let root = PathBuf::from(&folder_path);
    let mut files = Vec::new();
    if root.exists() {
        collect_pdfs_recursive(&root, &root, &mut files);
    }
    Ok(ScanFolderResult { folder_path, files })
}

#[tauri::command]
fn read_file_bytes(file_path: String) -> Result<tauri::ipc::Response, String> {
    let data = fs::read(&file_path).map_err(|e| format!("Failed to read {file_path}: {e}"))?;
    Ok(tauri::ipc::Response::new(data))
}

fn decode_hex_utf8(hex: &str) -> Result<String, String> {
    if hex.len() % 2 != 0 {
        return Err("Invalid hex path header".to_string());
    }
    let mut bytes = Vec::with_capacity(hex.len() / 2);
    let raw = hex.as_bytes();
    for i in (0..raw.len()).step_by(2) {
        let hi = (raw[i] as char)
            .to_digit(16)
            .ok_or_else(|| "Invalid hex char".to_string())?;
        let lo = (raw[i + 1] as char)
            .to_digit(16)
            .ok_or_else(|| "Invalid hex char".to_string())?;
        bytes.push(((hi << 4) | lo) as u8);
    }
    String::from_utf8(bytes).map_err(|e| format!("Invalid UTF-8 path: {e}"))
}

#[tauri::command]
fn write_file_bytes(request: tauri::ipc::Request<'_>) -> Result<bool, String> {
    let encoded_path = request
        .headers()
        .get("x-file-path")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "Missing x-file-path header".to_string())?;
    let file_path = decode_hex_utf8(encoded_path)?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(raw) => raw.as_slice(),
        _ => return Err("Expected raw binary payload".to_string()),
    };
    let path = PathBuf::from(&file_path);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create dir: {e}"))?;
    }
    fs::write(&path, bytes).map_err(|e| format!("Failed to write {file_path}: {e}"))?;
    Ok(true)
}

#[tauri::command]
fn read_text_file(file_path: String) -> Result<String, String> {
    fs::read_to_string(&file_path).map_err(|e| format!("Failed to read {file_path}: {e}"))
}

#[tauri::command]
fn list_dir_entries(dir_path: String) -> Result<Vec<DirEntryInfo>, String> {
    let entries = fs::read_dir(&dir_path).map_err(|e| format!("Failed to read dir {dir_path}: {e}"))?;
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        out.push(DirEntryInfo { name, is_dir });
    }
    Ok(out)
}

#[tauri::command]
fn mkdir_all(dir_path: String) -> Result<(), String> {
    fs::create_dir_all(&dir_path).map_err(|e| format!("Failed to create dir {dir_path}: {e}"))
}

#[tauri::command]
fn remove_path(target_path: String) -> Result<(), String> {
    let path = PathBuf::from(&target_path);
    if !path.exists() {
        return Ok(());
    }
    if path.is_dir() {
        fs::remove_dir_all(&path).map_err(|e| format!("Failed to remove dir {target_path}: {e}"))
    } else {
        fs::remove_file(&path).map_err(|e| format!("Failed to remove file {target_path}: {e}"))
    }
}

#[tauri::command]
fn path_exists(target_path: String) -> bool {
    Path::new(&target_path).exists()
}

fn unique_dest_path(dest_dir: &Path, filename: &str) -> PathBuf {
    let candidate = dest_dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let p = Path::new(filename);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
    let ext = p.extension().and_then(|e| e.to_str());
    for i in 1..10000 {
        let name = match ext {
            Some(e) => format!("{stem}_{i}.{e}"),
            None => format!("{stem}_{i}"),
        };
        let next = dest_dir.join(name);
        if !next.exists() {
            return next;
        }
    }
    candidate
}

#[tauri::command]
fn unzip_and_flatten(zip_path: String, dest_dir: String) -> Result<usize, String> {
    let file = fs::File::open(&zip_path).map_err(|e| format!("Failed to open zip: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Invalid zip archive: {e}"))?;
    let dest = PathBuf::from(&dest_dir);
    fs::create_dir_all(&dest).map_err(|e| format!("Failed to create dest dir: {e}"))?;

    let mut extracted = 0usize;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| format!("Zip entry error: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let raw_name = entry.name().to_string();
        if raw_name.contains("__MACOSX") {
            continue;
        }
        let base_name = match Path::new(&raw_name).file_name().and_then(|n| n.to_str()) {
            Some(n) if !n.starts_with('.') && !n.is_empty() => n.to_string(),
            _ => continue,
        };
        let out_path = unique_dest_path(&dest, &base_name);
        let mut out_file = fs::File::create(&out_path)
            .map_err(|e| format!("Failed to create extracted file: {e}"))?;
        io::copy(&mut entry, &mut out_file)
            .map_err(|e| format!("Failed to extract file: {e}"))?;
        extracted += 1;
    }

    let _ = fs::remove_file(&zip_path);
    Ok(extracted)
}

#[tauri::command]
fn reveal_in_file_manager(file_path: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(&file_path)
            .spawn()
            .map_err(|e| format!("Failed to reveal in Finder: {e}"))?;
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", file_path.replace('/', "\\")))
            .spawn()
            .map_err(|e| format!("Failed to reveal in Explorer: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        let parent = Path::new(&file_path)
            .parent()
            .unwrap_or_else(|| Path::new(&file_path));
        std::process::Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|e| format!("Failed to reveal file: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn set_theme_source(window: tauri::WebviewWindow, source: String) -> Result<(), String> {
    let theme = match source.as_str() {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    };
    window
        .set_theme(theme)
        .map_err(|e| format!("Failed to set theme: {e}"))
}

#[tauri::command]
fn get_default_marking_dir() -> String {
    dirs::document_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("marking")
        .to_string_lossy()
        .to_string()
}

fn config_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config dir: {e}"))?;
    Ok(dir.join("moodle-config.json"))
}

fn legacy_config_candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(cfg_base) = dirs::config_dir() {
        out.push(cfg_base.join("Better Moodle Marking").join("moodle-config.json"));
        out.push(cfg_base.join("MarkPDF").join("moodle-config.json"));
    }
    out
}

#[tauri::command]
fn moodle_load_config(app: AppHandle) -> Result<Value, String> {
    let primary = config_file_path(&app)?;
    let mut data = Map::new();

    let source_path = if primary.exists() {
        Some(primary)
    } else {
        legacy_config_candidates().into_iter().find(|p| p.exists())
    };

    if let Some(p) = source_path {
        if let Ok(raw) = fs::read_to_string(p) {
            if let Ok(Value::Object(obj)) = serde_json::from_str::<Value>(&raw) {
                data = obj;
            }
        }
    }

    if !data.contains_key("baseUrl") {
        data.insert("baseUrl".into(), Value::String(String::new()));
    }
    if !data.contains_key("mobileToken") {
        data.insert("mobileToken".into(), Value::String(String::new()));
    }
    if !data.contains_key("attendanceToken") {
        data.insert("attendanceToken".into(), Value::String(String::new()));
    }
    let has_marking_dir = data
        .get("markingRootDir")
        .and_then(|v| v.as_str())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    if !has_marking_dir {
        data.insert(
            "markingRootDir".into(),
            Value::String(get_default_marking_dir()),
        );
    }

    Ok(Value::Object(data))
}

#[tauri::command]
fn moodle_save_config(app: AppHandle, patch: Value) -> Result<Value, String> {
    let mut current = match moodle_load_config(app.clone())? {
        Value::Object(m) => m,
        _ => Map::new(),
    };

    if let Value::Object(patch_map) = patch {
        for (k, v) in patch_map {
            current.insert(k, v);
        }
    }

    let path = config_file_path(&app)?;
    let json = serde_json::to_string_pretty(&Value::Object(current.clone()))
        .map_err(|e| format!("Failed to serialize config: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Failed to write config: {e}"))?;
    Ok(Value::Object(current))
}

#[tauri::command]
async fn http_fetch(req: HttpFetchRequest) -> Result<HttpFetchResponse, String> {
    let client = reqwest::Client::builder()
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let method = req.method.unwrap_or_else(|| "GET".to_string()).to_uppercase();
    let mut builder = match method.as_str() {
        "POST" => client.post(&req.url),
        "PUT" => client.put(&req.url),
        "DELETE" => client.delete(&req.url),
        _ => client.get(&req.url),
    };

    if let Some(headers) = req.headers {
        for (k, v) in headers {
            builder = builder.header(&k, &v);
        }
    }

    if req.multipart_fields.is_some() || req.multipart_files.is_some() {
        let mut form = reqwest::multipart::Form::new();
        if let Some(fields) = req.multipart_fields {
            for (k, v) in fields {
                form = form.text(k, v);
            }
        }
        if let Some(files) = req.multipart_files {
            for f in files {
                let bytes = fs::read(&f.file_path)
                    .map_err(|e| format!("Failed to read upload file {}: {e}", f.file_path))?;
                let part = reqwest::multipart::Part::bytes(bytes)
                    .file_name(f.filename)
                    .mime_str("application/pdf")
                    .map_err(|e| format!("Invalid MIME: {e}"))?;
                form = form.part(f.field, part);
            }
        }
        builder = builder.multipart(form);
    } else if let Some(body) = req.body {
        builder = builder.body(body);
    }

    let resp = builder
        .send()
        .await
        .map_err(|e| format!("Network request failed: {e}"))?;

    let status = resp.status().as_u16();
    let ok = resp.status().is_success();

    if let Some(save_path) = req.save_to_path {
        if !ok {
            let err_text = resp.text().await.unwrap_or_default();
            return Ok(HttpFetchResponse {
                status,
                ok,
                text: err_text,
            });
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Failed to read response bytes: {e}"))?;
        let p = PathBuf::from(&save_path);
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Failed to create dir: {e}"))?;
        }
        fs::write(&p, &bytes).map_err(|e| format!("Failed to save file {save_path}: {e}"))?;
        return Ok(HttpFetchResponse {
            status,
            ok,
            text: String::new(),
        });
    }

    let text = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read response text: {e}"))?;
    Ok(HttpFetchResponse { status, ok, text })
}

#[tauri::command]
fn get_initial_open_file(state: State<'_, PendingOpenFile>) -> Option<String> {
    state.0.lock().ok().and_then(|mut g| g.take())
}

fn build_app_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let settings_item = MenuItem::with_id(app, "open-settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
    let updates_item = MenuItem::with_id(app, "check-updates", "Check for Updates…", true, None::<&str>)?;

    let open_file = MenuItem::with_id(app, "open-file", "Open PDF…", true, Some("CmdOrCtrl+O"))?;
    let open_folder = MenuItem::with_id(app, "open-folder", "Set Marking Folder…", true, Some("CmdOrCtrl+Shift+O"))?;
    let save = MenuItem::with_id(app, "save", "Save", true, Some("CmdOrCtrl+S"))?;
    let save_as = MenuItem::with_id(app, "save-as", "Save As…", true, Some("CmdOrCtrl+Shift+S"))?;
    let prev_file = MenuItem::with_id(app, "prev-file", "Previous PDF", true, Some("CmdOrCtrl+["))?;
    let next_file = MenuItem::with_id(app, "next-file", "Next PDF", true, Some("CmdOrCtrl+]"))?;

    let undo = MenuItem::with_id(app, "undo", "Undo", true, Some("CmdOrCtrl+Z"))?;
    let redo = MenuItem::with_id(app, "redo", "Redo", true, Some("CmdOrCtrl+Shift+Z"))?;

    let zoom_in = MenuItem::with_id(app, "zoom-in", "Zoom In", true, Some("CmdOrCtrl+="))?;
    let zoom_out = MenuItem::with_id(app, "zoom-out", "Zoom Out", true, Some("CmdOrCtrl+-"))?;
    let zoom_reset = MenuItem::with_id(app, "zoom-reset", "Actual Size", true, Some("CmdOrCtrl+0"))?;
    let toggle_sidebar = MenuItem::with_id(app, "toggle-sidebar", "Toggle Sidebar", true, Some("CmdOrCtrl+\\"))?;
    let toggle_theme = MenuItem::with_id(app, "toggle-theme", "Cycle Theme", true, Some("CmdOrCtrl+Shift+T"))?;

    #[cfg(target_os = "macos")]
    let app_submenu = Submenu::with_items(
        app,
        "Better Moodle Marking",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &settings_item,
            &updates_item,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;

    #[cfg(target_os = "macos")]
    let file_submenu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &open_file,
            &open_folder,
            &PredefinedMenuItem::separator(app)?,
            &save,
            &save_as,
            &PredefinedMenuItem::separator(app)?,
            &prev_file,
            &next_file,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;

    #[cfg(not(target_os = "macos"))]
    let file_submenu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &open_file,
            &open_folder,
            &PredefinedMenuItem::separator(app)?,
            &save,
            &save_as,
            &PredefinedMenuItem::separator(app)?,
            &prev_file,
            &next_file,
            &PredefinedMenuItem::separator(app)?,
            &settings_item,
            &updates_item,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;

    let edit_submenu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &undo,
            &redo,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;

    let view_submenu = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &zoom_in,
            &zoom_out,
            &zoom_reset,
            &PredefinedMenuItem::separator(app)?,
            &toggle_sidebar,
            &toggle_theme,
        ],
    )?;

    #[cfg(target_os = "macos")]
    {
        Menu::with_items(app, &[&app_submenu, &file_submenu, &edit_submenu, &view_submenu])
    }
    #[cfg(not(target_os = "macos"))]
    {
        Menu::with_items(app, &[&file_submenu, &edit_submenu, &view_submenu])
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_file = std::env::args()
        .skip(1)
        .find(|a| a.to_lowercase().ends_with(".pdf") && Path::new(a).exists());

    let app = tauri::Builder::default()
        .manage(PendingOpenFile(Mutex::new(initial_file)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let menu = build_app_menu(app.handle())?;
            app.set_menu(menu)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            let _ = app.emit("menu:action", id.to_string());
        })
        .invoke_handler(tauri::generate_handler![
            scan_folder,
            read_file_bytes,
            write_file_bytes,
            read_text_file,
            list_dir_entries,
            mkdir_all,
            remove_path,
            path_exists,
            unzip_and_flatten,
            reveal_in_file_manager,
            set_theme_source,
            get_default_marking_dir,
            moodle_load_config,
            moodle_save_config,
            http_fetch,
            get_initial_open_file,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    if path
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.eq_ignore_ascii_case("pdf"))
                        .unwrap_or(false)
                    {
                        let p = path.to_string_lossy().to_string();
                        if let Some(state) = app_handle.try_state::<PendingOpenFile>() {
                            if let Ok(mut guard) = state.0.lock() {
                                *guard = Some(p.clone());
                            }
                        }
                        let _ = app_handle.emit("app:open-file-path", p);
                    }
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app_handle, event);
    });
}
