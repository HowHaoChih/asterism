//! Native window theme (`desktop_set_window_theme`): keeps the OS title bar in step with the
//! theme picked in the UI.

use tauri::Theme;

/// Theme of the main window until the webview reports its own choice. Matches the dark
/// `backgroundColor` in `tauri.conf.json`, so a cold start never shows a light title bar.
pub const STARTUP_THEME: Theme = Theme::Dark;

/// Maps a theme name to the native theme. `system` is `None`: follow the OS setting.
/// Names are matched exactly; anything else is an error.
pub fn parse_window_theme(theme: &str) -> Result<Option<Theme>, String> {
    match theme {
        "dark" => Ok(Some(Theme::Dark)),
        "light" => Ok(Some(Theme::Light)),
        "system" => Ok(None),
        _ => Err("Unsupported window theme: expected \"dark\", \"light\", or \"system\".".to_string()),
    }
}

/// Applies the theme to the calling window's native frame. This also drives
/// `prefers-color-scheme` inside the webview.
#[tauri::command]
pub async fn desktop_set_window_theme(window: tauri::WebviewWindow, theme: String) -> Result<(), String> {
    let theme = parse_window_theme(&theme)?;
    let result = window.set_theme(theme).map_err(|e| format!("set window theme failed: {e}"));
    crate::diagnostics::track("window", "window_theme_failed", result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_dark() {
        assert_eq!(parse_window_theme("dark"), Ok(Some(Theme::Dark)));
    }

    #[test]
    fn parses_light() {
        assert_eq!(parse_window_theme("light"), Ok(Some(Theme::Light)));
    }

    #[test]
    fn system_clears_the_override() {
        assert_eq!(parse_window_theme("system"), Ok(None));
    }

    #[test]
    fn rejects_every_other_name() {
        for bad in ["", " ", "auto", "Dark", "LIGHT", " dark", "dark\n", "dark\0", "system;light"] {
            assert!(parse_window_theme(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn the_error_does_not_echo_the_input() {
        let err = parse_window_theme("<script>").unwrap_err();
        assert!(!err.contains("<script>"));
        assert!(err.contains("system"));
    }
}
