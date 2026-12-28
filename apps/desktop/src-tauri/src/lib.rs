//! Asterism's Tauri v2 shell. Native HTTP, storage, secrets, backups, diagnostics, notifications
//! and link handling are shared by desktop and mobile. The desktop shell adds window geometry,
//! theming, the tray, single-instance handling, global shortcuts and file manager integration.

// Release builds abort on panic, so one unchecked shortcut would take down the whole app.
#![cfg_attr(
    not(test),
    deny(
        clippy::expect_used,
        clippy::indexing_slicing,
        clippy::panic,
        clippy::print_stderr,
        clippy::print_stdout,
        clippy::string_slice,
        clippy::todo,
        clippy::unimplemented,
        clippy::unwrap_used,
    )
)]

#[cfg(any(target_os = "android", test))]
mod android_secrets;
pub mod backup;
#[cfg(desktop)]
pub mod badge;
#[cfg(test)]
mod commands;
pub mod compaction;
pub mod diagnostics;
#[cfg(desktop)]
pub mod export_folder;
#[cfg(desktop)]
mod sync_folder;
pub mod follow_config;
pub mod graphql_allowlist;
pub mod http;
pub mod notifications;
pub mod opener;
pub mod secrets;
pub mod security;
pub mod share_intent;
#[cfg(desktop)]
pub mod shortcut;
pub mod storage;
#[cfg(desktop)]
pub mod theme;
#[cfg(desktop)]
pub mod tray;
pub mod vault_export;
#[cfg(desktop)]
pub mod window_state;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};
#[cfg(any(desktop, test))]
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{Manager, State};

use backup::{BackupEntry, BackupError};
use compaction::StorageCompactionReport;
use diagnostics::track;
use follow_config::{FollowConfigSummary, ParsedFollowConfig};
use secrets::SecretBackend;
use storage::{JsonStore, RestoredState};

#[cfg(desktop)]
const OLLAMA_TAGS_TIMEOUT: Duration = Duration::from_millis(800);
#[cfg(desktop)]
const NATIVE_RUNTIME: &str = "desktop-native";
#[cfg(mobile)]
const NATIVE_RUNTIME: &str = "mobile-native";

const MAX_REQUEST_ID_BYTES: usize = 128;
const REQUEST_CANCELLED: &str = "Request cancelled.";

/// Logs a warning to stderr and adds it to the diagnostics report. `eprintln!` panics when the
/// write fails, which happens when the terminal or pipe the app was started from is gone.
pub(crate) fn log_warning(subsystem: &'static str, code: &'static str, message: std::fmt::Arguments<'_>) {
    diagnostics::record_error(subsystem, code, &message.to_string());
    write_warning(&mut std::io::stderr(), message);
}

fn write_warning(out: &mut dyn std::io::Write, message: std::fmt::Arguments<'_>) {
    let _ = writeln!(out, "warning: {message}");
}

/// Ends a launch that cannot continue, without the crash that a panic would be.
fn fail_startup(error: &dyn std::fmt::Display) -> ! {
    log_warning("app", "startup_failed", format_args!("Asterism could not start: {error}"));
    std::process::exit(1)
}

pub struct AppState {
    store: JsonStore,
    secrets: Box<dyn SecretBackend>,
    config_dir: Option<PathBuf>,
    /// In-flight native HTTP requests, keyed by the request id sent from the webview so a
    /// cancelled request can be aborted natively.
    inflight: Mutex<HashMap<String, tokio::task::AbortHandle>>,
}

fn inflight_requests(state: &AppState) -> MutexGuard<'_, HashMap<String, tokio::task::AbortHandle>> {
    state.inflight.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

type HttpTask = tauri::async_runtime::JoinHandle<Result<http::NativeHttpResponse, String>>;

/// Forgets a request when its command ends, however it ends.
struct InflightEntry<'a> {
    state: &'a AppState,
    id: String,
}

impl Drop for InflightEntry<'_> {
    fn drop(&mut self) {
        inflight_requests(self.state).remove(&self.id);
    }
}

/// Starts a request and registers it for `desktop_http_cancel`. An id that is already in use is
/// refused: it would replace the other request's handle and make that one impossible to cancel.
fn start_request(
    state: &AppState,
    id: String,
    spawn: impl FnOnce() -> HttpTask,
) -> Result<(HttpTask, InflightEntry<'_>), String> {
    if id.is_empty() || id.len() > MAX_REQUEST_ID_BYTES {
        return Err("Invalid request id.".to_string());
    }
    let mut inflight = inflight_requests(state);
    if inflight.contains_key(&id) {
        return Err("Request id is already in use.".to_string());
    }
    let task = spawn();
    inflight.insert(id.clone(), task.inner().abort_handle());
    drop(inflight);
    Ok((task, InflightEntry { state, id }))
}

/// Aborts a running request. Its entry goes away when its command ends.
fn cancel_request(state: &AppState, id: &str) -> bool {
    match inflight_requests(state).get(id) {
        Some(handle) if !handle.is_finished() => {
            handle.abort();
            true
        }
        _ => false,
    }
}

/// Error text for a request task that did not finish. A panic message is not passed on, since
/// it can quote the data being processed.
fn describe_task_failure(error: &tauri::Error) -> String {
    match error {
        tauri::Error::JoinError(e) if e.is_cancelled() => REQUEST_CANCELLED.to_string(),
        _ => "Native request failed: internal error.".to_string(),
    }
}

impl AppState {
    fn follow_config(&self) -> (ParsedFollowConfig, Option<PathBuf>) {
        let cwd = std::env::current_dir().ok();
        let paths = follow_config::candidate_paths(self.config_dir.as_deref(), cwd.as_deref());
        // First pass with the base allowlist so `api_key_env` names become readable.
        let base_env = security::read_env_allowlist(&[]);
        let (first, _) = follow_config::read_follow_config(&paths, &base_env);
        let env = security::read_env_allowlist(&first.referenced_env_vars);
        follow_config::read_follow_config(&paths, &env)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapPayload {
    available: bool,
    runtime: &'static str,
    platform: &'static str,
    version: &'static str,
    detected_env_vars: Vec<String>,
    has_github_token: bool,
    follow_config: Option<FollowConfigSummary>,
    follow_config_path: Option<String>,
    ollama_models: Vec<String>,
    data_dir: String,
    secret_store: &'static str,
    tray_available: bool,
    global_shortcut: Option<String>,
}

#[cfg(desktop)]
async fn discover_ollama_models(env: &security::EnvMap) -> Vec<String> {
    let base = security::ollama_base_url(env);
    let Ok(client) = reqwest::Client::builder()
        .timeout(OLLAMA_TAGS_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
    else {
        return vec![];
    };
    let Ok(mut resp) = client.get(format!("{base}/api/tags")).send().await else {
        return vec![];
    };
    if !resp.status().is_success() {
        return vec![];
    }
    // Whatever listens on the port is not necessarily Ollama, so the size is not trusted.
    let mut bytes: Vec<u8> = Vec::new();
    loop {
        match resp.chunk().await {
            Ok(Some(chunk)) if bytes.len() + chunk.len() <= security::MAX_RESPONSE_BYTES => {
                bytes.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            _ => return vec![],
        }
    }
    let Ok(data) = serde_json::from_slice::<Value>(&bytes) else { return vec![] };
    let mut names: Vec<String> = Vec::new();
    for m in data.get("models").and_then(Value::as_array).into_iter().flatten() {
        let name = m
            .get("name")
            .and_then(Value::as_str)
            .or_else(|| m.get("model").and_then(Value::as_str))
            .unwrap_or("");
        if !name.is_empty() && !names.iter().any(|n| n == name) {
            names.push(name.to_string());
        }
    }
    names
}

#[tauri::command]
async fn desktop_bootstrap(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<BootstrapPayload, String> {
    let (parsed, path) = state.follow_config();
    let env = security::read_env_allowlist(&parsed.referenced_env_vars);
    let follow = parsed.summary;
    let detected_env_vars = security::allowed_llm_env_vars(follow.as_ref())
        .into_iter()
        .filter(|name| !security::env_get(&env, name).is_empty())
        .collect();
    let has_github_token = !security::github_token(&env).is_empty();
    #[cfg(desktop)]
    let ollama_models = discover_ollama_models(&env).await;
    #[cfg(mobile)]
    let ollama_models = Vec::new();

    let (tray_available, global_shortcut) = native_controls(&app);
    Ok(BootstrapPayload {
        available: true,
        runtime: NATIVE_RUNTIME,
        platform: std::env::consts::OS,
        version: env!("CARGO_PKG_VERSION"),
        detected_env_vars,
        has_github_token,
        follow_config: follow,
        follow_config_path: path.map(|p| p.display().to_string()),
        ollama_models,
        data_dir: state.store.root().display().to_string(),
        secret_store: secrets::STORE_KIND,
        tray_available,
        global_shortcut,
    })
}

#[cfg(desktop)]
#[tauri::command]
async fn desktop_ollama_models() -> Result<Vec<String>, String> {
    let env = security::read_env_allowlist(&[]);
    Ok(discover_ollama_models(&env).await)
}

#[tauri::command]
async fn desktop_http_request(
    state: State<'_, AppState>,
    req: http::NativeHttpRequest,
    request_id: Option<String>,
) -> Result<http::NativeHttpResponse, String> {
    let result = run_http_request(&state, req, request_id).await;
    if let Some((code, message)) = result.as_ref().err().and_then(|e| http_failure_event(e)) {
        diagnostics::record_error("http", code, message);
    }
    result
}

/// Code and text of a failed request for the diagnostics report. The error itself can name a
/// host, a header or an environment variable the user chose, so it is only sorted into a group.
/// `None` for a request the webview cancelled.
fn http_failure_event(error: &str) -> Option<(&'static str, &'static str)> {
    if error == REQUEST_CANCELLED {
        return None;
    }
    let is_upstream = error.starts_with("Native upstream error: ");
    Some(if error.contains("resolved to a blocked") {
        ("http_blocked_address", "The host name points to a blocked address.")
    } else if is_upstream && error.contains("DNS resolution") {
        ("http_dns_failed", "The host name could not be resolved.")
    } else if is_upstream {
        ("http_network_failed", "The connection failed or timed out.")
    } else {
        ("http_not_completed", "The request was refused or could not be completed.")
    })
}

async fn run_http_request(
    state: &AppState,
    req: http::NativeHttpRequest,
    request_id: Option<String>,
) -> Result<http::NativeHttpResponse, String> {
    let needs_follow = req.auth.as_ref().map(|a| a.kind) == Some(security::AuthKind::Llm);
    let (follow, env) = if needs_follow {
        let (parsed, _) = state.follow_config();
        let env = security::read_env_allowlist(&parsed.referenced_env_vars);
        (parsed.summary, env)
    } else {
        (None, security::read_env_allowlist(&[]))
    };
    let prepared = http::prepare(req, follow.as_ref(), &env)?;
    let resolver = security::system_dns_resolver();

    // The request runs in its own task so the webview can abort it through
    // `desktop_http_cancel` while it is still in flight.
    let spawn = move || {
        tauri::async_runtime::spawn(async move { http::execute(prepared, &env, &resolver).await })
    };
    let (task, _entry) = match request_id {
        Some(id) => {
            let (task, entry) = start_request(state, id, spawn)?;
            (task, Some(entry))
        }
        None => (spawn(), None),
    };
    task.await.unwrap_or_else(|e| Err(describe_task_failure(&e)))
}

/// Aborts an in-flight native HTTP request. Returns false when the request already finished.
#[tauri::command]
async fn desktop_http_cancel(state: State<'_, AppState>, request_id: String) -> Result<bool, String> {
    Ok(cancel_request(&state, &request_id))
}

#[tauri::command]
async fn storage_load_state(state: State<'_, AppState>) -> Result<Option<Value>, String> {
    track("storage", "state_load_failed", state.store.load_state())
}

#[tauri::command]
async fn storage_save_state(
    state: State<'_, AppState>,
    value: Value,
    expected_revision: Option<u64>,
) -> Result<(), String> {
    // `expected_revision` is optional so older webviews keep their unconditional write.
    track("storage", "state_save_failed", state.store.save_state_checked(&value, expected_revision))
}

#[tauri::command]
async fn storage_get_cache(state: State<'_, AppState>, key: String) -> Result<Option<Value>, String> {
    track("storage", "cache_read_failed", state.store.get_cache(&key))
}

#[tauri::command]
async fn storage_set_cache(state: State<'_, AppState>, key: String, entry: Value) -> Result<(), String> {
    track("storage", "cache_write_failed", state.store.set_cache(&key, &entry))
}

/// Removes cached responses unused for `max_age_days` (30 by default, 1 to 365), leftover temp
/// files and surplus snapshots. The saved state is not touched.
#[tauri::command]
async fn compact_storage(
    state: State<'_, AppState>,
    max_age_days: Option<u32>,
) -> Result<StorageCompactionReport, String> {
    run_compaction(&state, max_age_days)
}

fn run_compaction(state: &AppState, max_age_days: Option<u32>) -> Result<StorageCompactionReport, String> {
    track("storage", "storage_compaction_failed", state.store.compact(max_age_days))
}

/// Records the error and returns it as `<code>: <message>`, like the shortcut errors.
fn describe_backup_error(error: BackupError) -> String {
    diagnostics::record_error("backup", error.code(), &error.to_string());
    format!("{}: {error}", error.code())
}

/// Lists the local state snapshots, newest first.
#[tauri::command]
async fn list_state_backups(state: State<'_, AppState>) -> Result<Vec<BackupEntry>, String> {
    state.store.list_backups().map_err(describe_backup_error)
}

/// Reads one snapshot, so the webview can show what a restore would change. It holds nothing that
/// `storage_load_state` would not return after that restore.
#[tauri::command]
async fn read_state_backup(state: State<'_, AppState>, id: String) -> Result<Value, String> {
    state.store.read_backup(&id).map_err(describe_backup_error)
}

/// Snapshots the saved state now.
#[tauri::command]
async fn create_state_backup(state: State<'_, AppState>) -> Result<BackupEntry, String> {
    state.store.create_backup().map_err(describe_backup_error)
}

/// Replaces the saved state with a snapshot. The webview must load the state again afterwards;
/// until then its saves are refused as conflicts.
#[tauri::command]
async fn restore_state_backup(state: State<'_, AppState>, id: String) -> Result<RestoredState, String> {
    state.store.restore_backup(&id).map_err(describe_backup_error)
}

/// Opens the app's own `backups/` folder in the system file manager. Takes no path from the
/// webview and refuses symlinks, junctions, or non-directory targets.
#[cfg(desktop)]
#[tauri::command]
async fn open_backups_folder(state: State<'_, AppState>) -> Result<(), String> {
    let backups_dir = state.store.root().join(storage::BACKUP_DIR);
    let task = tauri::async_runtime::spawn_blocking(move || {
        backup::open_backups_dir_with(&backups_dir, |dir| {
            tauri_plugin_opener::open_path(dir, None::<&str>).map_err(std::io::Error::other)
        })
    });
    match task.await {
        Ok(result) => result.map_err(describe_backup_error),
        Err(_) => Err(describe_backup_error(BackupError::Io("task failed".to_string()))),
    }
}

#[tauri::command]
async fn secret_get(state: State<'_, AppState>, key: String) -> Result<String, String> {
    track("secrets", "secret_read_failed", secrets::get_secret(state.secrets.as_ref(), &key))
}

#[tauri::command]
async fn secret_set(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    track("secrets", "secret_write_failed", secrets::set_secret(state.secrets.as_ref(), &key, &value))
}

#[tauri::command]
async fn secret_clear(state: State<'_, AppState>, key: String) -> Result<(), String> {
    track("secrets", "secret_clear_failed", secrets::clear_secret(state.secrets.as_ref(), &key))
}

#[cfg(desktop)]
#[tauri::command]
async fn desktop_set_window_badge(window: tauri::WebviewWindow, count: u32) -> Result<(), String> {
    tray::set_unread(window.app_handle(), count);
    let result = window
        .set_title(&badge::format_window_title(count))
        .map_err(|e| format!("set window title failed: {e}"));
    track("window", "window_title_failed", result)
}

/// Opens an `http`/`https` link in the default browser; every other input is refused.
#[tauri::command]
async fn desktop_open_external_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    opener::open_external(&app, &url)
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let data_dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&data_dir)?;
    let config_dir = app.path().app_config_dir().ok();
    app.manage(AppState {
        store: JsonStore::new(data_dir),
        #[cfg(target_os = "android")]
        secrets: Box::new(android_secrets::AndroidBackend(
            app.state::<tauri_plugin_asterism_keystore::Keystore<tauri::Wry>>()
                .0
                .clone(),
        )),
        #[cfg(not(target_os = "android"))]
        secrets: secrets::platform_backend(),
        config_dir,
        inflight: Mutex::new(HashMap::new()),
    });
    #[cfg(desktop)]
    setup_desktop(app);
    Ok(())
}

#[cfg(desktop)]
fn native_controls(app: &tauri::AppHandle) -> (bool, Option<String>) {
    (tray::is_available(), shortcut::current(app))
}

#[cfg(mobile)]
fn native_controls(_app: &tauri::AppHandle) -> (bool, Option<String>) {
    (false, None)
}

#[cfg(desktop)]
fn setup_desktop(app: &tauri::App) {
    if let Some(window) = app.get_webview_window(window_state::MAIN_WINDOW_LABEL) {
        if let Err(e) = window.set_theme(Some(theme::STARTUP_THEME)) {
            log_warning(
                "window",
                "window_theme_failed",
                format_args!("could not set the startup theme: {e}"),
            );
        }
    }
    // Restores the main window's size, position, and maximized state.
    window_state::restore(app, app.state::<AppState>().store.root().to_path_buf());
    tray::show_main_window(app.handle());
    // Tracks whether a real quit is under way, so closing the window can be
    // told apart from the user asking to quit.
    app.manage(tray::AppQuittingState::new());
    tray::init(app.handle());
    #[cfg(target_os = "macos")]
    notifications::init_macos();
    shortcut::init(app.handle());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(desktop)]
    let context = desktop_context(context);

    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_asterism_keystore::init());
    // A second launch exits before creating a window or touching stored state.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        tray::show_main_window(app);
    }));
    // The dialog plugin can make window.confirm async. Await its result before accepting consent.
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_plugin_dialog::init());

    // macOS uses UserNotifications directly. Neither plugin has webview grants.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.plugin(tauri_plugin_notification::init());
    let builder = builder
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .setup(|app| {
            // Tauri panics when this hook returns an error.
            setup(app).unwrap_or_else(|e| fail_startup(&e));
            #[cfg(target_os = "android")]
            share_intent::android::init(app.handle());
            Ok(())
        });
    #[cfg(desktop)]
    let builder = builder.on_window_event(|window, event| {
        window_state::on_window_event(window, event);
        tray::on_window_event(window, event);
    });

    builder
        .invoke_handler(tauri::generate_handler![
            desktop_bootstrap,
            #[cfg(desktop)]
            desktop_ollama_models,
            desktop_http_request,
            desktop_http_cancel,
            storage_load_state,
            storage_save_state,
            storage_get_cache,
            storage_set_cache,
            list_state_backups,
            read_state_backup,
            create_state_backup,
            restore_state_backup,
            #[cfg(desktop)]
            open_backups_folder,
            compact_storage,
            diagnostics::get_storage_health,
            vault_export::export_markdown_vault,
            #[cfg(desktop)]
            export_folder::open_export_folder,
            #[cfg(desktop)]
            sync_folder::get_sync_folder_status,
            #[cfg(desktop)]
            sync_folder::configure_sync_folder,
            #[cfg(target_os = "macos")]
            sync_folder::pick_sync_folder,
            #[cfg(desktop)]
            sync_folder::read_sync_folder,
            #[cfg(desktop)]
            sync_folder::write_sync_folder,
            diagnostics::export_diagnostics_report,
            secret_get,
            secret_set,
            secret_clear,
            #[cfg(desktop)]
            desktop_set_window_badge,
            desktop_open_external_url,
            notifications::desktop_notify_signals,
            #[cfg(target_os = "android")]
            share_intent::android::take_pending_share_intent,
            #[cfg(desktop)]
            theme::desktop_set_window_theme,
            #[cfg(desktop)]
            tray::desktop_set_tray_summary,
            #[cfg(desktop)]
            diagnostics::desktop_open_data_dir,
            #[cfg(desktop)]
            shortcut::desktop_set_global_shortcut,
            diagnostics::desktop_runtime_info,
        ])
        .build(context)
        .unwrap_or_else(|e| fail_startup(&e))
        .run(on_run_event);
}

#[cfg(desktop)]
fn desktop_context(mut context: tauri::Context<tauri::Wry>) -> tauri::Context<tauri::Wry> {
    // The main window is created before `setup` runs, so its theme has to be in the config
    // already for the very first frame to have a dark title bar. It also starts hidden: `setup`
    // shows it once the saved geometry is applied, so it never jumps across the screen.
    for window in &mut context.config_mut().app.windows {
        window.theme = Some(theme::STARTUP_THEME);
        window.visible = false;
    }
    context
}

#[cfg(desktop)]
fn on_run_event(app: &tauri::AppHandle, event: tauri::RunEvent) {
    // A window hidden from the tray comes back when the Dock icon is clicked.
    #[cfg(target_os = "macos")]
    if let tauri::RunEvent::Reopen { .. } = event {
        tray::show_main_window(app);
    }
    // An OS-level quit (Cmd+Q, the taskbar context menu) must not be absorbed
    // by the close-to-tray behaviour.
    if let tauri::RunEvent::ExitRequested { .. } = event {
        if let Some(state) = app.try_state::<tray::AppQuittingState>() {
            state.begin_quit();
        }
        window_state::save_on_exit(app);
    }
    // Covers quit paths that never emit CloseRequested (for example Cmd+Q).
    if let tauri::RunEvent::Exit = event {
        if let Some(keeper) = app.try_state::<window_state::WindowStateKeeper>() {
            keeper.flush();
        }
    }
}

#[cfg(mobile)]
fn on_run_event(_app: &tauri::AppHandle, _event: tauri::RunEvent) {}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_state(dir: &std::path::Path) -> AppState {
        AppState {
            store: JsonStore::new(dir.to_path_buf()),
            #[cfg(target_os = "android")]
            secrets: Box::new(secrets::MobileFallbackSecretBackend::default()),
            #[cfg(not(target_os = "android"))]
            secrets: secrets::platform_backend(),
            config_dir: None,
            inflight: Mutex::new(HashMap::new()),
        }
    }

    fn hanging_task() -> HttpTask {
        tauri::async_runtime::spawn(async {
            tokio::time::sleep(Duration::from_secs(30)).await;
            Err("not cancelled".to_string())
        })
    }

    #[test]
    fn cancelling_a_request_aborts_the_native_task() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let (task, entry) = start_request(&state, "req-1".to_string(), hanging_task).unwrap();
        assert!(cancel_request(&state, "req-1"));

        let outcome = tauri::async_runtime::block_on(task);
        assert_eq!(describe_task_failure(&outcome.unwrap_err()), "Request cancelled.");
        assert!(!cancel_request(&state, "req-1"), "it has already ended");
        drop(entry);
        assert!(inflight_requests(&state).is_empty());
    }

    #[test]
    fn cancelling_an_unknown_request_is_a_no_op() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        for id in ["missing", "", "\0", &"x".repeat(1024 * 1024)] {
            assert!(!cancel_request(&state, id));
        }
    }

    #[test]
    fn a_request_id_in_use_is_refused_and_the_first_request_stays_cancellable() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let (_task, entry) = start_request(&state, "same".to_string(), hanging_task).unwrap();
        let second = start_request(&state, "same".to_string(), || panic!("must not start"));
        assert!(second.is_err());
        drop(second);
        assert!(cancel_request(&state, "same"));
        drop(entry);
        let (task, _entry) = start_request(&state, "same".to_string(), hanging_task).unwrap();
        task.abort();
    }

    #[test]
    fn invalid_request_ids_are_refused_before_anything_starts() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        for id in [String::new(), "x".repeat(MAX_REQUEST_ID_BYTES + 1)] {
            assert!(start_request(&state, id, || panic!("must not start")).is_err());
        }
        assert!(inflight_requests(&state).is_empty());
    }

    #[test]
    fn a_poisoned_request_table_keeps_working() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        std::thread::scope(|scope| {
            let holder = scope.spawn(|| {
                let _guard = inflight_requests(&state);
                panic!("poison the lock");
            });
            assert!(holder.join().is_err());
        });
        assert!(state.inflight.is_poisoned());
        let (_task, _entry) = start_request(&state, "after".to_string(), hanging_task).unwrap();
        assert!(cancel_request(&state, "after"));
    }

    #[test]
    fn backup_errors_carry_a_code_but_no_path() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let error = describe_backup_error(state.store.restore_backup("../x").unwrap_err());
        assert_eq!(error, "backup_invalid_id: invalid backup id");
        std::fs::write(dir.path().join("backups"), "not a folder").unwrap();
        let error = describe_backup_error(state.store.list_backups().unwrap_err());
        assert!(error.starts_with("backup_io: "), "{error}");
        assert!(!error.contains(dir.path().file_name().unwrap().to_str().unwrap()), "{error}");
    }

    #[test]
    fn a_failed_compaction_is_reported_without_a_path() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("ghp_secret_folder");
        std::fs::write(&root, "not a folder").unwrap();
        let error = run_compaction(&test_state(&root), None).unwrap_err();
        assert!(error.starts_with("storage compaction failed: "), "{error}");
        let events = diagnostics::recent_errors();
        let event = events.iter().find(|event| event.code == "storage_compaction_failed").unwrap();
        for text in [&error, &event.message] {
            assert!(!text.contains("ghp_"), "{text}");
            assert!(!text.contains(dir.path().file_name().unwrap().to_str().unwrap()), "{text}");
        }
    }

    /// The quoted names in the `COMMANDS` list of `build.rs`.
    #[test]
    fn every_declared_command_is_granted_and_nothing_else() {
        for (targets, config, platforms, desktop) in [
            (
                &["linux", "windows", "macos"][..],
                include_str!("../capabilities/desktop.json"),
                serde_json::json!(["linux", "windows", "macOS"]),
                true,
            ),
            (
                &["android", "ios"][..],
                include_str!("../capabilities/mobile.json"),
                serde_json::json!(["android", "iOS"]),
                false,
            ),
        ] {
            let share: Value = serde_json::from_str(include_str!("../capabilities/android-share.json")).unwrap();
            assert_eq!(share["platforms"], serde_json::json!(["android"]));
            assert_eq!(share["windows"], serde_json::json!(["main"]));
            let picker: Value = serde_json::from_str(include_str!("../capabilities/macos-sync-folder.json")).unwrap();
            assert_eq!(picker["platforms"], serde_json::json!(["macOS"]));
            assert_eq!(picker["windows"], serde_json::json!(["main"]));
            assert_eq!(picker["permissions"], serde_json::json!(["allow-pick-sync-folder"]));
            let capability: Value = serde_json::from_str(config).unwrap();
            assert_eq!(capability["platforms"], platforms);
            assert_eq!(capability["windows"], serde_json::json!(["main"]));
            let granted: Vec<_> =
                capability["permissions"].as_array().unwrap().iter().map(|p| p.as_str().unwrap()).collect();

            for target in targets {
                let mut granted = granted.clone();
                let android = *target == "android";
                if android {
                    granted.extend(share["permissions"].as_array().unwrap().iter().map(|p| p.as_str().unwrap()));
                }
                let macos = *target == "macos";
                if macos {
                    granted.push(picker["permissions"][0].as_str().unwrap());
                }
                let mut expected: Vec<_> = commands::commands_for(target)
                    .iter()
                    .map(|name| format!("allow-{}", name.replace('_', "-")))
                    .collect();
                assert_eq!(expected.len(), 21 + usize::from(android) + usize::from(macos) + 12 * usize::from(desktop));
                if desktop || android {
                    expected.extend(["core:event:allow-listen", "core:event:allow-unlisten"].map(String::from));
                }
                granted.sort_unstable();
                expected.sort_unstable();
                assert_eq!(granted, expected, "{target}");
            }
        }
    }

    #[test]
    fn the_documentation_lists_every_command() {
        let docs = [
            ("SECURITY.md", include_str!("../../../../SECURITY.md")),
            ("architecture.md", include_str!("../../../../docs/architecture.md")),
            ("README.md", include_str!("../../README.md")),
        ];
        for (file, text) in docs {
            assert!(text.contains("21 shared commands") && text.contains("12 desktop-only commands"), "{file}");
            for name in commands::commands_for("macos").into_iter().chain(["take_pending_share_intent"]) {
                assert!(text.contains(&format!("`{name}`")), "{file} does not mention {name}");
            }
        }
    }

    #[test]
    fn redteam_failed_requests_are_recorded_without_their_details() {
        for (error, code) in [
            ("Native upstream error: DNS resolution failed for 'nas.corp': no such host", "http_dns_failed"),
            ("Native upstream error: DNS resolution returned no addresses for 'nas.corp'.", "http_dns_failed"),
            (
                "Native upstream error: Target host 'nas.corp' resolved to a blocked private, loopback, or metadata IP address.",
                "http_blocked_address",
            ),
            ("Native upstream error: error sending request for url (https://nas.corp/x)", "http_network_failed"),
            ("Environment variable 'NAS.CORP_KEY' is not permitted.", "http_not_completed"),
            ("", "http_not_completed"),
        ] {
            let (found, message) = http_failure_event(error).unwrap();
            assert_eq!(found, code, "{error}");
            assert!(!message.to_lowercase().contains("nas"), "{message}");
        }
        assert_eq!(http_failure_event("Request cancelled."), None);
    }

    #[test]
    fn the_dns_errors_are_still_worded_as_the_report_expects() {
        let resolver: security::DnsResolver = std::sync::Arc::new(|_: &str| Box::pin(async { Ok(vec![]) }));
        let url = url::Url::parse("https://nas.example/").unwrap();
        let env = security::EnvMap::new();
        let check = security::validate_target_with_dns(&url, None, &env, &resolver);
        let error = tauri::async_runtime::block_on(check).unwrap_err();
        let (code, _) = http_failure_event(&format!("Native upstream error: {error}")).unwrap();
        assert_eq!(code, "http_dns_failed");
    }

    #[test]
    fn a_panic_message_never_reaches_the_webview() {
        let task: HttpTask = tauri::async_runtime::spawn(async { panic!("ghp_secret_value") });
        let error = tauri::async_runtime::block_on(task).unwrap_err();
        assert_eq!(describe_task_failure(&error), "Native request failed: internal error.");
    }

    #[test]
    fn logging_survives_a_closed_stderr() {
        struct Closed;
        impl std::io::Write for Closed {
            fn write(&mut self, _: &[u8]) -> std::io::Result<usize> {
                Err(std::io::ErrorKind::BrokenPipe.into())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Err(std::io::ErrorKind::BrokenPipe.into())
            }
        }
        write_warning(&mut Closed, format_args!("lost"));
        let mut out = Vec::new();
        write_warning(&mut out, format_args!("disk {}", "full"));
        assert_eq!(out, b"warning: disk full\n");
    }

    /// Runs Ollama discovery against a loopback server that answers with `body`.
    #[cfg(desktop)]
    fn discover_from(body: Vec<u8>) -> Vec<String> {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let host = listener.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            if let Ok((mut socket, _)) = listener.accept() {
                let _ = socket.read(&mut [0u8; 4096]);
                let _ = socket.write_all(b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n");
                let _ = socket.write_all(&body);
            }
        });
        let env = security::EnvMap::from([("OLLAMA_HOST".to_string(), host)]);
        tauri::async_runtime::block_on(discover_ollama_models(&env))
    }

    #[cfg(desktop)]
    #[test]
    fn ollama_discovery_ignores_hostile_answers() {
        let models = br#"{"models":[{"name":"a"},{"name":"a"},{"model":"b"},{"name":7},null]}"#;
        assert_eq!(discover_from(models.to_vec()), ["a", "b"]);
        assert!(discover_from(b"\xff\xfe not json".to_vec()).is_empty());
        let mut oversized = br#"{"models":[{"name":"a"}]}"#.to_vec();
        oversized.resize(security::MAX_RESPONSE_BYTES + 1, b' ');
        assert!(discover_from(oversized).is_empty());
    }
}
