const COMMANDS: &[&str] = &[
    "desktop_bootstrap",
    "desktop_ollama_models",
    "desktop_http_request",
    "desktop_http_cancel",
    "storage_load_state",
    "storage_save_state",
    "storage_get_cache",
    "storage_set_cache",
    "list_state_backups",
    "read_state_backup",
    "create_state_backup",
    "restore_state_backup",
    "open_backups_folder",
    "compact_storage",
    "get_storage_health",
    "export_markdown_vault",
    "open_export_folder",
    "get_sync_folder_status",
    "configure_sync_folder",
    "read_sync_folder",
    "write_sync_folder",
    "export_diagnostics_report",
    "secret_get",
    "secret_set",
    "secret_clear",
    "desktop_set_window_badge",
    "desktop_open_external_url",
    "desktop_notify_signals",
    "desktop_set_window_theme",
    "desktop_set_tray_summary",
    "desktop_open_data_dir",
    "desktop_set_global_shortcut",
    "desktop_runtime_info",
];

fn main() {
    // Declaring the app manifest makes every custom command opt-in: a window can only
    // invoke the commands its capability file explicitly allows.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run tauri-build");
}
