//! Local diagnostics: opening the data folder (`desktop_open_data_dir`), the runtime facts shown
//! in Settings and pasted into bug reports (`desktop_runtime_info`), the size and condition of the
//! stored files (`get_storage_health`), and a report for public bug reports that adds the latest
//! failures (`export_diagnostics_report`).

use std::collections::VecDeque;
#[cfg(any(desktop, test))]
use std::fs;
use std::path::Path;
#[cfg(desktop)]
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::notifications::clean;
use crate::security::SECRET_REDACTION_PLACEHOLDER;
use crate::storage::{now_ms, StorageHealthReport};
use crate::{native_controls, opener, AppState, NATIVE_RUNTIME};

/// Read-only facts about the running app. Meant to be shared in public issues: no environment
/// variables, tokens, or keys, and the data folder does not reveal the user's name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopRuntimeInfo {
    app_version: &'static str,
    runtime: &'static str,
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

/// Number of events kept. A new event replaces the oldest one.
pub const MAX_RECENT_ERRORS: usize = 50;
/// Longest stored message, in characters.
pub const MAX_ERROR_MESSAGE_CHARS: usize = 240;
/// Longer input is cut before it is searched, so a huge error text costs little.
const MAX_ERROR_INPUT_CHARS: usize = 4096;

const URL_PLACEHOLDER: &str = "<url>";

/// Starts of well-known credentials that ordinary words do not contain, matched exactly.
const EXACT_SECRET_PREFIXES: &[&str] = &["AIza", "AKIA", "eyJ"];
/// Starts of well-known credentials, matched in any case.
const SECRET_PREFIXES: &[&str] =
    &["github_pat_", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "gsk_", "sk-", "xai-"];
/// An unbroken run of letters and digits at least this long is taken for a credential.
const MIN_OPAQUE_SECRET_LEN: usize = 32;

/// Folders whose subfolders are named after accounts.
const PROFILE_ROOTS: &[&str] = &["users", "home", "documents and settings"];

/// Copies `text`, replacing what `find` recognizes. `find` gets the character before the current
/// position and the text from there on, and returns a replacement and the text that follows it.
fn replace_matches<'a>(
    text: &'a str,
    find: impl Fn(Option<char>, &'a str) -> Option<(String, &'a str)>,
) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        match find(out.chars().next_back(), rest) {
            Some((replacement, after)) if after.len() < rest.len() => {
                out.push_str(&replacement);
                rest = after;
            }
            _ => {
                out.push(c);
                rest = rest.get(c.len_utf8()..).unwrap_or("");
            }
        }
    }
    out
}

fn starts_word(previous: Option<char>) -> bool {
    !previous.is_some_and(char::is_alphanumeric)
}

fn strip_prefix_ignore_case<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    let (start, rest) = text.split_at_checked(prefix.len())?;
    start.eq_ignore_ascii_case(prefix).then_some(rest)
}

/// Replaces a whole URL: its path and query can name a repository, a person or a private host.
fn match_url(previous: Option<char>, text: &str) -> Option<(String, &str)> {
    if !starts_word(previous) {
        return None;
    }
    let is_scheme_char = |c: char| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.');
    let after_scheme = text.trim_start_matches(is_scheme_char);
    let scheme = text.strip_suffix(after_scheme)?;
    // One letter is a Windows drive.
    if scheme.len() < 2 || !after_scheme.starts_with("://") {
        return None;
    }
    // A local path may contain spaces.
    let is_file = scheme.eq_ignore_ascii_case("file");
    let ends_url = |c: char| matches!(c, '"' | '<' | '>') || (c.is_whitespace() && !is_file);
    let end = text.find(ends_url).unwrap_or(text.len());
    let url = text.get(..end)?.trim_end_matches([')', ']', '\'', ',', ';', ':', '.']);
    Some((URL_PLACEHOLDER.to_string(), text.strip_prefix(url)?))
}

/// Skips `home` at the start of `text` and returns what follows, which may be the rest of a longer
/// folder name. Repeated separators, as in an escaped Windows path, count as one.
fn skip_home<'a>(text: &'a str, home: &str) -> Option<&'a str> {
    let windows = is_windows_path(home);
    let (mut rest, mut wanted) = (text, home);
    while let Some((component, wanted_rest)) = next_component(wanted, windows) {
        let trimmed = rest.trim_start_matches(|c| is_separator(c, windows));
        let needs_separator = wanted.starts_with(|c| is_separator(c, windows));
        if needs_separator != (trimmed.len() < rest.len()) {
            return None;
        }
        rest = trimmed;
        for expected in component.chars() {
            let c = rest.chars().next()?;
            if c != expected && !(windows && c.to_lowercase().eq(expected.to_lowercase())) {
                return None;
            }
            rest = rest.get(c.len_utf8()..)?;
        }
        wanted = wanted_rest;
    }
    Some(rest)
}

/// Hides the account name after `/home/`, `\Users\` and the like, wherever that is in a path.
/// The name reaches up to the next separator, since it can contain spaces.
fn match_account_name(text: &str) -> Option<(String, &str)> {
    let has_drive = matches!(text.as_bytes(), [drive, b':', ..] if drive.is_ascii_alphabetic());
    let path = if has_drive { text.get(2..)? } else { text };
    let folder = path.trim_start_matches(['/', '\\']);
    if folder.len() == path.len() {
        return None;
    }
    let after_folder = PROFILE_ROOTS.iter().find_map(|root| strip_prefix_ignore_case(folder, root))?;
    let name_start = after_folder.trim_start_matches(['/', '\\']);
    if name_start.len() == after_folder.len() {
        return None;
    }
    let ends_name = |c| matches!(c, '/' | '\\' | ':' | '"' | '<' | '>' | '|' | '*' | '?');
    let (name, after) = name_start.split_at(name_start.find(ends_name).unwrap_or(name_start.len()));
    if name.is_empty() || ["public", "shared"].iter().any(|shared| name.eq_ignore_ascii_case(shared)) {
        return None;
    }
    let before = text.strip_suffix(name_start)?;
    Some((format!("{before}{USER_PLACEHOLDER}"), after))
}

/// Hides home folders inside running text, where the end of a path is not marked. When in doubt it
/// hides too much. [`redact_user_home_path`] is the version for a single path.
fn redact_home_paths_in_text(text: &str, home_dir: Option<&str>) -> String {
    let home = home_dir
        .map(|home| home.strip_prefix(r"\\?\").unwrap_or(home))
        .filter(|home| strip_folder(home, home).is_some());
    replace_matches(text, |previous, rest| {
        let after_home = home.filter(|_| starts_word(previous)).and_then(|home| skip_home(rest, home));
        let next = after_home.and_then(|after| after.chars().next());
        let at_home = |after| Some(("~".to_string(), after));
        // "/home/ann smith" may be another account, so a space does not prove the name is over.
        if next.is_none_or(|c| matches!(c, '/' | '\\' | ':' | ';' | ',' | '"' | '\'' | '`' | ')' | ']' | '>')) {
            if let Some(found) = after_home.and_then(at_home) {
                return Some(found);
            }
        }
        match_account_name(rest).or_else(|| {
            let continues = next.is_some_and(|c| c.is_alphanumeric() || matches!(c, '_' | '-'));
            after_home.filter(|_| !continues).and_then(at_home)
        })
    })
}

fn match_secret(previous: Option<char>, text: &str) -> Option<(String, &str)> {
    let masked = |after| Some((SECRET_REDACTION_PLACEHOLDER.to_string(), after));
    let word_start = starts_word(previous);
    if word_start {
        if let Some(after) = strip_prefix_ignore_case(text, "bearer") {
            let token = after.trim_start_matches("%20").trim_start_matches([' ', ':', '=']);
            if token.len() < after.len() {
                let end = |c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ';');
                return masked(token.trim_start_matches(|c| !end(c)));
            }
        }
    }
    let known = EXACT_SECRET_PREFIXES.iter().any(|prefix| text.starts_with(prefix))
        || SECRET_PREFIXES.iter().any(|prefix| {
            // "disk-full" is not a key.
            (word_start || prefix.ends_with('_')) && strip_prefix_ignore_case(text, prefix).is_some()
        });
    if known {
        return masked(text.trim_start_matches(|c: char| {
            c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | '+' | '=')
        }));
    }
    if !word_start {
        return None;
    }
    let after = text.trim_start_matches(|c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '+' | '='));
    let run = text.strip_suffix(after)?;
    let opaque = run.len() >= MIN_OPAQUE_SECRET_LEN
        && run.contains(|c: char| c.is_ascii_digit())
        && run.contains(|c: char| c.is_ascii_alphabetic());
    if opaque { masked(after) } else { None }
}

/// Prepares an error text for a public bug report: one line without control or invisible
/// characters, URLs, home folders or credentials, cut to [`MAX_ERROR_MESSAGE_CHARS`].
fn sanitize_error_message(message: &str, home_dir: Option<&str>) -> String {
    // Invisible characters go first, since they could split a credential.
    let visible: String =
        message.chars().take(MAX_ERROR_INPUT_CHARS).filter(|&c| !opener::is_invisible(c)).collect();
    let text = clean(&visible, MAX_ERROR_INPUT_CHARS);
    let text = replace_matches(&text, match_url);
    let text = redact_home_paths_in_text(&text, home_dir);
    let text = replace_matches(&text, match_secret);
    // Cut last: half a credential would no longer be recognized.
    clean(&text, MAX_ERROR_MESSAGE_CHARS)
}

/// One failure. `subsystem` and `code` are fixed words from the source code; only `message` is
/// variable, and it is sanitized before it is stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticEvent {
    pub timestamp_unix_ms: u64,
    pub subsystem: &'static str,
    pub code: &'static str,
    pub message: String,
}

/// The latest failures, oldest first. Lives in memory only and is never written to disk.
#[derive(Debug, Default)]
pub struct DiagnosticsRingBuffer {
    events: Mutex<VecDeque<DiagnosticEvent>>,
}

impl DiagnosticsRingBuffer {
    pub const fn new() -> Self {
        Self { events: Mutex::new(VecDeque::new()) }
    }

    fn lock(&self) -> MutexGuard<'_, VecDeque<DiagnosticEvent>> {
        self.events.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Stores a sanitized copy of `message` and drops the oldest event when full.
    pub fn record(&self, subsystem: &'static str, code: &'static str, message: &str, home_dir: Option<&str>) {
        let message = sanitize_error_message(message, home_dir);
        let mut events = self.lock();
        while events.len() >= MAX_RECENT_ERRORS {
            events.pop_front();
        }
        events.push_back(DiagnosticEvent { timestamp_unix_ms: now_ms(), subsystem, code, message });
    }

    pub fn snapshot(&self) -> Vec<DiagnosticEvent> {
        self.lock().iter().cloned().collect()
    }
}

static RECENT_ERRORS: DiagnosticsRingBuffer = DiagnosticsRingBuffer::new();

/// Adds a failure to the diagnostics report. Text the user wrote or chose (notes, search terms,
/// host names) cannot be recognized by the sanitizer, so callers must not pass it.
pub(crate) fn record_error(subsystem: &'static str, code: &'static str, message: &str) {
    let home = std::env::home_dir();
    RECENT_ERRORS.record(subsystem, code, message, home.as_deref().map(Path::to_string_lossy).as_deref());
}

#[cfg(test)]
pub(crate) fn recent_errors() -> Vec<DiagnosticEvent> {
    RECENT_ERRORS.snapshot()
}

/// Records the error of a command, if any, and passes the result on unchanged.
pub(crate) fn track<T>(
    subsystem: &'static str,
    code: &'static str,
    result: Result<T, String>,
) -> Result<T, String> {
    result.inspect_err(|message| record_error(subsystem, code, message))
}

/// Everything a bug report needs, as JSON that can be pasted into a public issue.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsReport {
    generated_unix_ms: u64,
    app_version: &'static str,
    /// Rust target OS.
    os: &'static str,
    /// `x86_64`, `aarch64`, ...
    arch: &'static str,
    /// `None` when the files could not be measured; `recent_errors` then says why.
    storage_health: Option<StorageHealthReport>,
    /// Oldest first, at most [`MAX_RECENT_ERRORS`].
    recent_errors: Vec<DiagnosticEvent>,
}

fn diagnostics_report(
    storage_health: Option<StorageHealthReport>,
    errors: &DiagnosticsRingBuffer,
) -> DiagnosticsReport {
    DiagnosticsReport {
        generated_unix_ms: now_ms(),
        app_version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        storage_health,
        recent_errors: errors.snapshot(),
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
        runtime: NATIVE_RUNTIME,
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
#[cfg(desktop)]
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
#[cfg(desktop)]
#[tauri::command]
pub async fn desktop_open_data_dir(app: AppHandle) -> Result<String, String> {
    track("data_dir", "data_dir_open_failed", open_data_dir(&app))
}

#[cfg(desktop)]
fn open_data_dir(app: &AppHandle) -> Result<String, String> {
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
    let (tray_available, global_shortcut) = native_controls(&app);
    runtime_info(&data_dir, home.as_deref(), tray_available, global_shortcut)
}

/// Returns file counts and sizes of the local storage. Reads only, and never file content.
#[tauri::command]
pub async fn get_storage_health(state: State<'_, AppState>) -> Result<StorageHealthReport, String> {
    measure_storage(&state)
}

fn measure_storage(state: &AppState) -> Result<StorageHealthReport, String> {
    track("storage", "storage_health_failed", state.store.health())
}

/// Returns the report for a public bug report. Takes no arguments, writes nothing and sends
/// nothing. A part that is not available does not keep the rest from being exported.
#[tauri::command]
pub async fn export_diagnostics_report(app: AppHandle) -> DiagnosticsReport {
    let health = app.try_state::<AppState>().and_then(|state| measure_storage(&state).ok());
    diagnostics_report(health, &RECENT_ERRORS)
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
                "runtime": NATIVE_RUNTIME,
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

    #[cfg(desktop)]
    #[test]
    fn preparing_the_data_folder_returns_the_real_path() {
        let home = tempfile::tempdir().unwrap();
        let dir = prepare_data_dir(&home.path().join("data")).unwrap();
        assert!(dir.is_dir());
        assert!(dir.starts_with(home.path()));
    }

    #[cfg(desktop)]
    #[test]
    fn prepare_data_dir_creates_the_folder_and_is_repeatable() {
        let base = tempfile::tempdir().unwrap();
        let root = base.path().join("nested").join("data");
        assert_eq!(prepare_data_dir(&root), Ok(root.clone()));
        assert!(root.is_dir());
        assert_eq!(prepare_data_dir(&root), Ok(root));
    }

    #[cfg(desktop)]
    #[test]
    fn prepare_data_dir_normalizes_separators() {
        let base = tempfile::tempdir().unwrap();
        let messy = PathBuf::from(format!("{}//data/", base.path().display()));
        let dir = prepare_data_dir(&messy).unwrap();
        assert_eq!(dir.display().to_string(), base.path().join("data").display().to_string());
    }

    #[cfg(desktop)]
    #[test]
    fn prepare_data_dir_refuses_relative_paths_and_files() {
        assert!(prepare_data_dir(Path::new("data")).is_err());
        assert!(prepare_data_dir(Path::new("")).is_err());
        let base = tempfile::tempdir().unwrap();
        let file = base.path().join("file");
        fs::write(&file, b"x").unwrap();
        assert!(prepare_data_dir(&file).is_err());
    }

    const WIN_HOME: Option<&str> = Some(r"C:\Users\ann");

    /// Checks `(message, expected)` rows.
    fn check_messages(home: Option<&str>, rows: &[(&str, &str)]) {
        for (message, expected) in rows {
            assert_eq!(sanitize_error_message(message, home), *expected, "{message:?} in {home:?}");
        }
    }

    fn messages(buffer: &DiagnosticsRingBuffer) -> Vec<String> {
        buffer.snapshot().into_iter().map(|event| event.message).collect()
    }

    #[test]
    fn events_keep_their_fields_and_order() {
        let buffer = DiagnosticsRingBuffer::new();
        assert!(buffer.snapshot().is_empty());
        let before = now_ms();
        buffer.record("storage", "state_save_failed", "disk full", None);
        buffer.record("tray", "tray_init_failed", "no tray", None);
        let events = buffer.snapshot();
        assert_eq!((events[0].subsystem, events[0].code), ("storage", "state_save_failed"));
        assert_eq!(messages(&buffer), ["disk full", "no tray"]);
        assert!(events.iter().all(|e| (before..=now_ms()).contains(&e.timestamp_unix_ms)));
    }

    #[test]
    fn exactly_fifty_events_fit() {
        let buffer = DiagnosticsRingBuffer::new();
        for i in 0..MAX_RECENT_ERRORS {
            buffer.record("test", "test", &i.to_string(), None);
        }
        assert_eq!(MAX_RECENT_ERRORS, 50);
        assert_eq!(messages(&buffer), (0..50).map(|i| i.to_string()).collect::<Vec<_>>());
    }

    #[test]
    fn a_full_buffer_drops_the_oldest_events() {
        let buffer = DiagnosticsRingBuffer::new();
        for i in 0..173 {
            buffer.record("test", "test", &i.to_string(), None);
        }
        assert_eq!(messages(&buffer), (123..173).map(|i| i.to_string()).collect::<Vec<_>>());
    }

    #[test]
    fn a_snapshot_does_not_empty_or_follow_the_buffer() {
        let buffer = DiagnosticsRingBuffer::new();
        buffer.record("test", "test", "first", None);
        let snapshot = buffer.snapshot();
        buffer.record("test", "test", "second", None);
        assert_eq!(snapshot.len(), 1);
        assert_eq!(buffer.snapshot().len(), 2);
    }

    #[test]
    fn threads_can_record_and_read_at_the_same_time() {
        let buffer = DiagnosticsRingBuffer::new();
        std::thread::scope(|scope| {
            for thread in 0..8 {
                let buffer = &buffer;
                scope.spawn(move || {
                    for i in 0..200 {
                        buffer.record("test", "test", &format!("{thread} {i}"), None);
                        assert!(buffer.snapshot().len() <= MAX_RECENT_ERRORS);
                    }
                });
            }
        });
        let events = messages(&buffer);
        assert_eq!(events.len(), MAX_RECENT_ERRORS);
        // Events of one thread stay in order, and none is torn or repeated.
        for thread in 0..8 {
            let prefix = format!("{thread} ");
            let own: Vec<u32> =
                events.iter().filter_map(|e| e.strip_prefix(&prefix)).map(|i| i.parse().unwrap()).collect();
            assert!(own.windows(2).all(|pair| pair[0] < pair[1]), "{own:?}");
        }
    }

    #[test]
    fn a_poisoned_buffer_keeps_working() {
        let buffer = DiagnosticsRingBuffer::new();
        buffer.record("test", "test", "before", None);
        std::thread::scope(|scope| {
            let holder = scope.spawn(|| {
                let _guard = buffer.lock();
                panic!("poison the lock");
            });
            assert!(holder.join().is_err());
        });
        assert!(buffer.events.is_poisoned());
        buffer.record("test", "test", "after", None);
        assert_eq!(messages(&buffer), ["before", "after"]);
    }

    #[test]
    fn ordinary_messages_are_unchanged() {
        for message in [
            "",
            "backup cleanup failed: permission denied",
            "disk-full: task-1 is risk-free",
            "storage_conflict: stored revision 7 is newer than expected 6",
            "Slovakia, bearers and /opt/asterism/data",
            "could not read /home and C:\\Users\\Public\\data",
            "state-backup-1700000000000.json",
            "系統拒絕存取 (os error 5)",
        ] {
            check_messages(WIN_HOME, &[(message, message)]);
            check_messages(None, &[(message, message)]);
        }
    }

    #[test]
    fn messages_are_cut_to_240_characters() {
        let exact = "星".repeat(MAX_ERROR_MESSAGE_CHARS);
        assert_eq!(MAX_ERROR_MESSAGE_CHARS, 240);
        assert_eq!(sanitize_error_message(&exact, None), exact);
        let cut = sanitize_error_message(&format!("{exact}x"), None);
        assert_eq!(cut.chars().count(), MAX_ERROR_MESSAGE_CHARS);
        assert!(cut.ends_with('…'));
    }

    #[test]
    fn huge_messages_are_cut() {
        for unit in ["a", "/", r"\Users\", "x://", "sk-", "bearer ", "星 "] {
            let cut = sanitize_error_message(&unit.repeat(1_000_000), WIN_HOME);
            assert!(cut.chars().count() <= MAX_ERROR_MESSAGE_CHARS, "{unit:?}");
        }
    }

    #[test]
    fn messages_become_one_line_without_control_characters() {
        check_messages(None, &[("a\r\nb\tc\0d\u{1b}[31m\u{202e}e\u{200b}", "a  b cd[31me")]);
    }

    #[test]
    fn redteam_every_known_token_prefix_is_masked() {
        for prefix in ["ghp_", "github_pat_", "gho_", "ghu_", "ghs_", "ghr_", "sk-", "sk-proj-", "sk-ant-", "gsk_", "xai-", "AIza", "AKIA", "eyJ"] {
            let token = format!("{prefix}Ab1_x-Y9");
            for (message, expected) in [
                (token.clone(), "[REDACTED]".to_string()),
                (format!("bad key {token} given"), "bad key [REDACTED] given".to_string()),
                (format!("key='{token}'"), "key='[REDACTED]'".to_string()),
                (format!("{{\"key\":\"{token}\"}}"), "{\"key\":\"[REDACTED]\"}".to_string()),
                (format!("{token},{token}"), "[REDACTED],[REDACTED]".to_string()),
            ] {
                assert_eq!(sanitize_error_message(&message, None), expected, "{message:?}");
            }
        }
    }

    #[test]
    fn redteam_bearer_tokens_are_masked_in_any_spelling() {
        check_messages(
            None,
            &[
                ("Authorization: Bearer abc/d+e==", "Authorization: [REDACTED]"),
                ("bearer abc failed", "[REDACTED] failed"),
                ("BEARER   abc failed", "[REDACTED] failed"),
                ("Bearer: abc", "[REDACTED]"),
                ("Bearer\tabc", "[REDACTED]"),
                ("Bearer%20abc", "[REDACTED]"),
                ("{\"a\":\"Bearer abc\"}", "{\"a\":\"[REDACTED]\"}"),
                ("Bearer Bearer abc", "[REDACTED] abc"),
            ],
        );
    }

    #[test]
    fn redteam_tokens_glued_to_text_or_in_another_case_are_masked() {
        check_messages(
            None,
            &[
                ("tokenghp_abc", "token[REDACTED]"),
                ("GHP_ABC", "[REDACTED]"),
                ("SK-abc", "[REDACTED]"),
                ("x_sk-abc", "x_[REDACTED]"),
                ("keyAIzaabc", "key[REDACTED]"),
            ],
        );
    }

    #[test]
    fn redteam_invisible_characters_do_not_split_a_token() {
        check_messages(
            None,
            &[
                ("g\u{200b}hp_abc\u{200d}def", "[REDACTED]"),
                ("s\u{feff}k-abc\u{2060}def", "[REDACTED]"),
                ("Bea\0rer abc\u{202e}def", "[REDACTED]"),
            ],
        );
    }

    #[test]
    fn redteam_long_opaque_values_are_masked() {
        let hex = "0123456789abcdef0123456789abcdef01234567";
        check_messages(None, &[(&format!("token {hex} refused"), "token [REDACTED] refused")]);
        assert_eq!(sanitize_error_message(&hex[..31], None), hex[..31]);
    }

    #[test]
    fn redteam_a_token_at_the_cut_does_not_leak_its_start() {
        for padding in 200..=MAX_ERROR_MESSAGE_CHARS {
            let message = format!("{} ghp_SECRETSECRETSECRET", "x".repeat(padding));
            let result = sanitize_error_message(&message, None);
            assert!(!result.contains("ghp") && !result.contains("SECRET"), "{result}");
        }
    }

    #[test]
    fn redteam_the_home_folder_is_hidden_inside_text() {
        check_messages(
            WIN_HOME,
            &[
                (r"open C:\Users\ann\x failed", r"open ~\x failed"),
                (r"open 'c:/users/ANN' failed", "open '~' failed"),
                (r#"open "C:\\Users\\ann\\x""#, r#"open "~\\x""#),
                (r"path=\\?\C:\Users\ann\x", r"path=\\?\~\x"),
                (r"C:\Users\ann: denied, C:\Users\ann\y: denied", r"~: denied, ~\y: denied"),
            ],
        );
        check_messages(Some("/Users/ann"), &[("open /Users/ann/Library/x: denied", "open ~/Library/x: denied")]);
        check_messages(Some("/home/ann"), &[("(/home/ann/.local/x)", "(~/.local/x)")]);
        check_messages(Some("/root"), &[("open /root/x and /rooted", "open ~/x and /rooted")]);
        check_messages(Some(r"D:\Profiles\王 小明"), &[(r"open D:\Profiles\王 小明\x", r"open ~\x")]);
        check_messages(Some(r"\\corp\homes\ann"), &[(r"open \\corp\homes\ann\x", r"open ~\x")]);
    }

    #[test]
    fn redteam_account_names_are_hidden_without_a_known_home_folder() {
        for home in [None, Some(""), Some("/"), Some(r"C:\")] {
            check_messages(
                home,
                &[
                    (r"open C:\Users\ann\x failed", r"open C:\Users\<user>\x failed"),
                    ("open /Users/ann/x failed", "open /Users/<user>/x failed"),
                    ("open /home/ann/x failed", "open /home/<user>/x failed"),
                    ("/var/home/ann", "/var/home/<user>"),
                    ("/mnt/c/Users/ann/x", "/mnt/c/Users/<user>/x"),
                    (r"\\server\c$\Users\ann\x", r"\\server\c$\Users\<user>\x"),
                    (r"C:\Documents and Settings\ann\x", r"C:\Documents and Settings\<user>\x"),
                ],
            );
        }
    }

    #[test]
    fn redteam_other_accounts_are_hidden_too() {
        check_messages(
            WIN_HOME,
            &[
                (r"C:\Users\ann2\x", r"C:\Users\<user>\x"),
                (r"C:\Users\ann smith\x", r"C:\Users\<user>\x"),
                (r"C:\Users\ann.old\x", r"C:\Users\<user>\x"),
                (r"D:\Users\bob\x", r"D:\Users\<user>\x"),
                ("/home/bob smith/x", "/home/<user>/x"),
            ],
        );
    }

    #[test]
    fn redteam_urls_are_removed_entirely() {
        check_messages(
            None,
            &[
                (
                    "error sending request for url (https://api.github.com/users/octo/starred?page=2)",
                    "error sending request for url (<url>)",
                ),
                ("'http://user:pass@nas.local/x', then", "'<url>', then"),
                ("HTTPS://A.example/ws and wss://b.example", "<url> and <url>"),
                ("file:///C:/Users/ann smith/notes/x.md", "<url>"),
            ],
        );
    }

    #[test]
    fn sanitizing_twice_changes_nothing() {
        for message in [
            r"open C:\Users\ann\x and /home/bob/y with Bearer abc at https://x.example/y",
            "ghp_abc, sk-abc",
            &"long ghp_abc ".repeat(100),
        ] {
            let once = sanitize_error_message(message, WIN_HOME);
            assert_eq!(sanitize_error_message(&once, WIN_HOME), once);
        }
    }

    #[test]
    fn the_report_has_exactly_the_documented_fields() {
        let buffer = DiagnosticsRingBuffer::new();
        buffer.record("storage", "state_save_failed", "disk full", None);
        let report = diagnostics_report(Some(StorageHealthReport::default()), &buffer);
        let event = &report.recent_errors[0];
        assert_eq!(
            serde_json::to_value(&report).unwrap(),
            json!({
                "generatedUnixMs": report.generated_unix_ms,
                "appVersion": env!("CARGO_PKG_VERSION"),
                "os": std::env::consts::OS,
                "arch": std::env::consts::ARCH,
                "storageHealth": serde_json::to_value(StorageHealthReport::default()).unwrap(),
                "recentErrors": [{
                    "timestampUnixMs": event.timestamp_unix_ms,
                    "subsystem": "storage",
                    "code": "state_save_failed",
                    "message": "disk full",
                }],
            })
        );
        assert!(report.generated_unix_ms >= event.timestamp_unix_ms);
    }

    #[test]
    fn a_report_without_storage_health_is_still_complete() {
        let report = serde_json::to_value(diagnostics_report(None, &DiagnosticsRingBuffer::new())).unwrap();
        assert_eq!(report["storageHealth"], json!(null));
        assert_eq!(report["recentErrors"], json!([]));
    }

    #[test]
    fn redteam_the_exported_json_contains_nothing_sensitive() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("private-folder");
        fs::create_dir_all(root.join("cache")).unwrap();
        fs::write(root.join("state.json"), r#"{"notes":"my secret note","stars":["octo/hidden"]}"#).unwrap();
        fs::write(root.join("cache").join("ghp_file.json"), "cached").unwrap();
        let store = crate::storage::JsonStore::new(root);

        let buffer = DiagnosticsRingBuffer::new();
        for _ in 0..20 {
            buffer.record("test", "test", "Authorization: Bearer hunter2\n\"quoted\" \\ \u{0}", WIN_HOME);
            buffer.record("test", "test", r"C:\Users\ann\x ghp_hunter2 sk-hunter2 AIzahunter2", WIN_HOME);
            buffer.record("test", "test", "/home/bob/x AKIAhunter2 github_pat_hunter2", WIN_HOME);
            buffer.record("test", "test", "https://api.github.com/repos/octo/hidden", WIN_HOME);
        }
        let report = diagnostics_report(Some(store.health().unwrap()), &buffer);
        let text = serde_json::to_string_pretty(&report).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(parsed["recentErrors"].as_array().unwrap().len(), MAX_RECENT_ERRORS);
        assert_eq!(parsed["storageHealth"]["stateExists"], json!(true));

        let folder = dir.path().file_name().unwrap().to_str().unwrap();
        for leak in [
            folder, "private-folder", "secret note", "octo", "hidden", "hunter2", "ann", "bob", "ghp_", "github_pat_",
            "sk-", "AIza", "AKIA", "Bearer", "state.json", "https:",
        ] {
            assert!(!text.contains(leak), "{leak:?} in {text}");
        }
    }

    #[test]
    fn track_records_errors_and_passes_results_on() {
        assert_eq!(track("test", "test_track_ok", Ok(7)), Ok(7));
        let failure = r"open /home/bob/x: ghp_hunter2".to_string();
        assert_eq!(track::<()>("test", "test_track", Err(failure.clone())), Err(failure));
        // Other tests write to the same buffer.
        let events = RECENT_ERRORS.snapshot();
        assert!(events.iter().all(|event| event.code != "test_track_ok"));
        let event = events.iter().find(|event| event.code == "test_track").unwrap();
        assert_eq!(event.message, "open /home/<user>/x: [REDACTED]");
    }
}
