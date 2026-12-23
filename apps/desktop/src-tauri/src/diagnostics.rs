//! Local diagnostics: opening the data folder (`desktop_open_data_dir`), the runtime facts shown
//! in Settings and pasted into bug reports (`desktop_runtime_info`), and the size and condition of
//! the stored files (`get_storage_health`).

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::storage::StorageHealthReport;
use crate::{shortcut, tray, AppState};

/// Read-only facts about the running app. Meant to be shared in public issues: no environment
/// variables, tokens, or keys, and the data folder does not reveal the user's name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopRuntimeInfo {
    app_version: &'static str,
    /// `windows`, `macos`, or `linux`.
    platform: &'static str,
    /// `x86_64`, `aarch64`, ...
    arch: &'static str,
    /// The data folder with the home folder shortened to `~`. For display only.
    data_dir_display: String,
    tray_available: bool,
    global_shortcut: Option<String>,
}

/// Replaces an account name when the path is in a profile other than the current user's.
const USER_PLACEHOLDER: &str = "<user>";

/// Whether `path` is written the Windows way, so `\` separates and case is ignored.
fn is_windows_path(path: &str) -> bool {
    path.starts_with('\\') || matches!(path.as_bytes(), [drive, b':', ..] if drive.is_ascii_alphabetic())
}

fn is_separator(c: char, windows: bool) -> bool {
    c == '/' || (windows && c == '\\')
}

/// Splits off the first path component, skipping any separators before it.
fn next_component(path: &str, windows: bool) -> Option<(&str, &str)> {
    let path = path.trim_start_matches(|c| is_separator(c, windows));
    let end = path.find(|c| is_separator(c, windows)).unwrap_or(path.len());
    (end > 0).then(|| path.split_at(end))
}

/// Removes `prefix` from `path` by whole components, so `/home/alice` never matches
/// `/home/alice2`. An empty prefix or a bare root matches nothing.
fn strip_folder<'a>(path: &'a str, prefix: &str) -> Option<&'a str> {
    let windows = is_windows_path(path);
    if windows != is_windows_path(prefix) || (!windows && !(path.starts_with('/') && prefix.starts_with('/'))) {
        return None;
    }
    let (mut rest, mut wanted, mut depth) = (path, prefix, 0);
    while let Some((want, wanted_rest)) = next_component(wanted, windows) {
        let (got, path_rest) = next_component(rest, windows)?;
        let same = got == want || (windows && got.to_lowercase() == want.to_lowercase());
        if !same {
            return None;
        }
        (rest, wanted, depth) = (path_rest, wanted_rest, depth + 1);
    }
    let is_root = depth == 0 || (windows && depth == 1);
    (!is_root).then_some(rest)
}

/// Finds the account name in the standard profile locations (`C:\Users\<name>`,
/// `/Users/<name>`, `/home/<name>`). Returns the text before the name and the text after it.
fn split_at_account_name(path: &str) -> Option<(&str, &str)> {
    let windows = is_windows_path(path);
    let mut rest = path;
    if windows {
        let (drive, after) = next_component(path, windows)?;
        if !drive.ends_with(':') {
            return None;
        }
        rest = after;
    } else if !path.starts_with('/') {
        return None;
    }
    let (mut folder, mut after) = next_component(rest, windows)?;
    // Fedora Atomic keeps the real home folders in /var/home.
    if !windows && folder == "var" {
        (folder, after) = next_component(after, windows)?;
        if folder != "home" {
            return None;
        }
    }
    let is_profile_root =
        folder.eq_ignore_ascii_case("users") || (!windows && folder.eq_ignore_ascii_case("home"));
    if !is_profile_root {
        return None;
    }
    let (name, after) = next_component(after, windows)?;
    // Folders shared by every account, not somebody's name.
    if ["public", "shared"].iter().any(|shared| name.eq_ignore_ascii_case(shared)) {
        return None;
    }
    let before = path.strip_suffix(after)?.strip_suffix(name)?;
    Some((before, after))
}

/// Hides the account name in `path`, for text that ends up in public bug reports.
///
/// - Inside `home_dir`: `~\...` or `~/...`, keeping the separators of the input.
/// - `home_dir` unknown, but in a standard profile location: also `~`.
/// - In a profile other than `home_dir`: the name becomes `<user>`. It is not `~`, which would
///   point the reader at the wrong folder.
/// - Anything else is returned unchanged.
///
/// Works on text alone, so the result does not depend on the platform it runs on.
pub fn redact_user_home_path(path: &str, home_dir: Option<&str>) -> String {
    let plain = |path| str::strip_prefix(path, r"\\?\").unwrap_or(path);
    let target = plain(path);
    // A home folder that is missing, relative, or a bare root cannot be shortened to "~".
    let home = home_dir.map(plain).filter(|home| strip_folder(home, home).is_some());

    let inside = match home {
        Some(home) => strip_folder(target, home),
        None => split_at_account_name(target).map(|(_, rest)| rest),
    };
    if let Some(rest) = inside {
        let windows = is_windows_path(target);
        let tail = rest.trim_start_matches(|c| is_separator(c, windows));
        return match rest.chars().next() {
            Some(separator) if !tail.is_empty() => format!("~{separator}{tail}"),
            _ => "~".to_string(),
        };
    }
    match split_at_account_name(target) {
        Some((before, rest)) => format!("{before}{USER_PLACEHOLDER}{rest}"),
        None => path.to_string(),
    }
}

fn runtime_info(
    data_dir: &Path,
    home: Option<&Path>,
    tray_available: bool,
    global_shortcut: Option<String>,
) -> DesktopRuntimeInfo {
    DesktopRuntimeInfo {
        app_version: env!("CARGO_PKG_VERSION"),
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        data_dir_display: redact_user_home_path(
            &data_dir.to_string_lossy(),
            home.map(Path::to_string_lossy).as_deref(),
        ),
        tray_available,
        global_shortcut,
    }
}

/// Creates the data folder if needed and returns its normalized absolute path.
fn prepare_data_dir(root: &Path) -> Result<PathBuf, String> {
    if !root.is_absolute() {
        return Err("The data folder location is not valid.".to_string());
    }
    // Rebuilding from components drops doubled and mixed separators. `canonicalize` would
    // return a `\\?\` path on Windows, which Explorer does not open reliably.
    let dir: PathBuf = root.components().collect();
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create the data folder: {e}"))?;
    Ok(dir)
}

/// Opens the app's own data folder in the system file manager and returns its path. Takes no
/// path from the webview, so it cannot be pointed anywhere else.
#[tauri::command]
pub async fn desktop_open_data_dir(app: AppHandle) -> Result<String, String> {
    let state = app
        .try_state::<AppState>()
        .ok_or("Asterism is still starting. Try again in a moment.")?;
    let dir = prepare_data_dir(state.store.root())?;
    tauri_plugin_opener::open_path(&dir, None::<&str>)
        .map_err(|e| format!("Could not open the data folder: {e}"))?;
    Ok(dir.display().to_string())
}

/// Returns facts for the "about and diagnostics" section. Reads only.
// Async on purpose: `shortcut::current` must not be called on the main thread.
#[tauri::command]
pub async fn desktop_runtime_info(app: AppHandle) -> DesktopRuntimeInfo {
    let data_dir = app
        .try_state::<AppState>()
        .map(|state| state.store.root().to_path_buf())
        .unwrap_or_default();
    let home = app.path().home_dir().ok();
    runtime_info(&data_dir, home.as_deref(), tray::is_available(), shortcut::current(&app))
}

/// Returns file counts and sizes of the local storage. Reads only, and never file content.
#[tauri::command]
pub async fn get_storage_health(state: State<'_, AppState>) -> Result<StorageHealthReport, String> {
    state.store.health()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn runtime_info_has_exactly_the_documented_fields() {
        let info = runtime_info(Path::new("data"), None, true, Some("Alt+Shift+A".into()));
        assert_eq!(
            serde_json::to_value(info).unwrap(),
            json!({
                "appVersion": env!("CARGO_PKG_VERSION"),
                "platform": std::env::consts::OS,
                "arch": std::env::consts::ARCH,
                "dataDirDisplay": "data",
                "trayAvailable": true,
                "globalShortcut": "Alt+Shift+A",
            })
        );
    }

    #[test]
    fn a_missing_shortcut_is_null() {
        let info = serde_json::to_value(runtime_info(Path::new("data"), None, false, None)).unwrap();
        assert_eq!(info["globalShortcut"], json!(null));
        assert_eq!(info["trayAvailable"], json!(false));
    }

    #[test]
    fn runtime_info_does_not_reveal_the_home_folder() {
        let home = tempfile::tempdir().unwrap();
        let data_dir = home.path().join("AppData").join("dev.asterism.desktop");
        let info = runtime_info(&data_dir, Some(home.path()), true, None);
        let expected = Path::new("~").join("AppData").join("dev.asterism.desktop");
        assert_eq!(info.data_dir_display, expected.display().to_string());
        let home_name = home.path().file_name().unwrap().to_str().unwrap();
        assert!(!serde_json::to_string(&info).unwrap().contains(home_name));
    }

    /// Checks `(path, home, expected)` rows.
    fn check(rows: &[(&str, Option<&str>, &str)]) {
        for (path, home, expected) in rows {
            assert_eq!(redact_user_home_path(path, *home), *expected, "{path:?} in {home:?}");
        }
    }

    #[test]
    fn redacts_the_windows_home_folder() {
        check(&[(
            r"C:\Users\ann\AppData\Roaming\dev.asterism.desktop",
            Some(r"C:\Users\ann"),
            r"~\AppData\Roaming\dev.asterism.desktop",
        )]);
    }

    #[test]
    fn windows_paths_ignore_case() {
        check(&[
            (r"c:\users\ANN\Data", Some(r"C:\Users\ann"), r"~\Data"),
            (r"C:\USERS\ÉMILE\Data", Some(r"C:\Users\émile"), r"~\Data"),
        ]);
    }

    #[test]
    fn windows_paths_accept_either_separator() {
        check(&[
            ("C:/Users/ann/data", Some(r"C:\Users\ann"), "~/data"),
            (r"C:\Users\ann\data", Some("C:/Users/ann"), r"~\data"),
            (r"C:\\Users\\ann\\data", Some(r"C:\Users\ann"), r"~\data"),
        ]);
    }

    #[test]
    fn windows_verbatim_paths_are_redacted() {
        check(&[
            (r"\\?\C:\Users\ann\data", Some(r"C:\Users\ann"), r"~\data"),
            (r"C:\Users\ann\data", Some(r"\\?\C:\Users\ann"), r"~\data"),
            (r"\\?\C:\Users\ann\data", None, r"~\data"),
        ]);
    }

    #[test]
    fn redacts_the_macos_home_folder() {
        check(&[(
            "/Users/ann/Library/Application Support/dev.asterism.desktop",
            Some("/Users/ann"),
            "~/Library/Application Support/dev.asterism.desktop",
        )]);
    }

    #[test]
    fn redacts_the_linux_home_folder() {
        check(&[
            ("/home/ann/.local/share/app", Some("/home/ann"), "~/.local/share/app"),
            ("/var/home/ann/.local/share/app", Some("/home/ann"), "/var/home/<user>/.local/share/app"),
        ]);
    }

    #[test]
    fn redacts_home_folders_in_unusual_places() {
        check(&[
            ("/srv/people/ann/data", Some("/srv/people/ann"), "~/data"),
            (r"D:\Profiles\ann\data", Some(r"D:\Profiles\ann"), r"~\data"),
            (r"\\corp\homes\ann\data", Some(r"\\corp\homes\ann"), r"~\data"),
            ("/root/data", Some("/root"), "~/data"),
        ]);
    }

    #[test]
    fn a_longer_name_with_the_same_start_is_another_folder() {
        check(&[
            ("/home/alice2/data", Some("/home/alice"), "/home/<user>/data"),
            ("/Users/alice2/data", Some("/Users/alice"), "/Users/<user>/data"),
            (r"C:\Users\alice2\data", Some(r"C:\Users\alice"), r"C:\Users\<user>\data"),
            ("/srv/alice2/data", Some("/srv/alice"), "/srv/alice2/data"),
        ]);
    }

    #[test]
    fn a_shorter_name_with_the_same_start_is_another_folder() {
        check(&[
            ("/home/alice/data", Some("/home/alice2"), "/home/<user>/data"),
            ("/srv/people", Some("/srv/people/ann"), "/srv/people"),
        ]);
    }

    #[test]
    fn the_home_folder_itself_is_a_tilde() {
        check(&[
            ("/home/ann", Some("/home/ann"), "~"),
            ("/home/ann/", Some("/home/ann"), "~"),
            (r"C:\Users\ann\", Some(r"C:\Users\ann"), "~"),
            ("/Users/ann", None, "~"),
        ]);
    }

    #[test]
    fn trailing_separators_on_the_home_folder_do_not_matter() {
        check(&[
            ("/home/ann/data", Some("/home/ann/"), "~/data"),
            (r"C:\Users\ann\data", Some(r"C:\Users\ann\\"), r"~\data"),
        ]);
    }

    #[test]
    fn standard_locations_are_redacted_without_a_home_folder() {
        check(&[
            (r"C:\Users\ann\data", None, r"~\data"),
            (r"d:\users\ann\data", None, r"~\data"),
            ("/Users/ann/data", None, "~/data"),
            ("/home/ann/data", None, "~/data"),
            ("/var/home/ann/data", None, "~/data"),
        ]);
    }

    #[test]
    fn an_unusable_home_folder_counts_as_unknown() {
        for home in ["", "/", "//", r"C:\", "C:", r"\", "home/ann", "."] {
            assert_eq!(redact_user_home_path("/home/ann/data", Some(home)), "~/data", "{home:?}");
            assert_eq!(redact_user_home_path(r"C:\Users\ann\x", Some(home)), r"~\x", "{home:?}");
            assert_eq!(redact_user_home_path("/opt/data", Some(home)), "/opt/data", "{home:?}");
            assert_eq!(redact_user_home_path(r"C:\data", Some(home)), r"C:\data", "{home:?}");
        }
    }

    #[test]
    fn empty_and_relative_paths_are_unchanged() {
        for path in ["", ".", "data", "home/ann/data", "Users/ann", "/", r"C:\", "C:", r"\", r"\\?\"] {
            for home in [None, Some(""), Some("/home/ann"), Some(r"C:\Users\ann")] {
                assert_eq!(redact_user_home_path(path, home), path, "{path:?} in {home:?}");
            }
        }
    }

    #[test]
    fn paths_without_an_account_name_are_unchanged() {
        for path in [
            "/opt/asterism/data",
            "/home",
            "/Users/",
            "/var/lib/ann",
            "/data/home/x",
            "/homes/x",
            "/Users/Shared/data",
            r"C:\Users",
            r"C:\Users\Public\data",
            r"D:\asterism\Users\x",
        ] {
            for home in [None, Some("/home/ann"), Some(r"C:\Users\ann")] {
                assert_eq!(redact_user_home_path(path, home), path, "{path:?} in {home:?}");
            }
        }
    }

    #[test]
    fn posix_paths_are_case_sensitive_and_keep_backslashes() {
        check(&[
            ("/srv/Ann/data", Some("/srv/ann"), "/srv/Ann/data"),
            (r"/home/ann\x/data", Some("/home/ann"), "/home/<user>/data"),
            (r"/home/ann/a\b", Some("/home/ann"), r"~/a\b"),
        ]);
    }

    #[test]
    fn only_the_leading_home_folder_is_replaced() {
        check(&[("/home/ann/backup/home/ann", Some("/home/ann"), "~/backup/home/ann")]);
    }

    #[test]
    fn names_with_spaces_and_wide_characters_are_redacted() {
        check(&[
            (r"C:\Users\王 小明\資料", Some(r"C:\Users\王 小明"), r"~\資料"),
            ("/Users/🌟 ann/data", None, "~/data"),
            ("/home/星星/data", Some("/home/星"), "/home/<user>/data"),
        ]);
    }

    #[test]
    fn preparing_the_data_folder_returns_the_real_path() {
        let home = tempfile::tempdir().unwrap();
        let dir = prepare_data_dir(&home.path().join("data")).unwrap();
        assert!(dir.is_dir());
        assert!(dir.starts_with(home.path()));
    }

    #[test]
    fn prepare_data_dir_creates_the_folder_and_is_repeatable() {
        let base = tempfile::tempdir().unwrap();
        let root = base.path().join("nested").join("data");
        assert_eq!(prepare_data_dir(&root), Ok(root.clone()));
        assert!(root.is_dir());
        assert_eq!(prepare_data_dir(&root), Ok(root));
    }

    #[test]
    fn prepare_data_dir_normalizes_separators() {
        let base = tempfile::tempdir().unwrap();
        let messy = PathBuf::from(format!("{}//data/", base.path().display()));
        let dir = prepare_data_dir(&messy).unwrap();
        assert_eq!(dir.display().to_string(), base.path().join("data").display().to_string());
    }

    #[test]
    fn prepare_data_dir_refuses_relative_paths_and_files() {
        assert!(prepare_data_dir(Path::new("data")).is_err());
        assert!(prepare_data_dir(Path::new("")).is_err());
        let base = tempfile::tempdir().unwrap();
        let file = base.path().join("file");
        fs::write(&file, b"x").unwrap();
        assert!(prepare_data_dir(&file).is_err());
    }
}
