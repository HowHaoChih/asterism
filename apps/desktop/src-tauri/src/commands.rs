//! Command inventory for the build-time app manifest and capability tests.

pub const SHARED_COMMANDS: &[&str] = &[
    "desktop_bootstrap",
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
    "compact_storage",
    "get_storage_health",
    "export_markdown_vault",
    "export_diagnostics_report",
    "secret_get",
    "secret_set",
    "secret_clear",
    "desktop_open_external_url",
    "desktop_notify_signals",
    "desktop_runtime_info",
];

pub const DESKTOP_COMMANDS: &[&str] = &[
    "desktop_ollama_models",
    "open_backups_folder",
    "open_export_folder",
    "get_sync_folder_status",
    "configure_sync_folder",
    "read_sync_folder",
    "write_sync_folder",
    "desktop_set_window_badge",
    "desktop_set_window_theme",
    "desktop_set_tray_summary",
    "desktop_open_data_dir",
    "desktop_set_global_shortcut",
];

pub fn commands_for(target_os: &str) -> Vec<&'static str> {
    let mut commands = SHARED_COMMANDS.to_vec();
    match target_os {
        "android" => commands.push("take_pending_share_intent"),
        "ios" => {}
        _ => commands.extend_from_slice(DESKTOP_COMMANDS),
    }
    if target_os == "macos" {
        commands.push("pick_sync_folder");
    }
    commands
}
