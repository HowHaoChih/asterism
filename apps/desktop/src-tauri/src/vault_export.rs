//! Writes a notes vault (`INDEX.md`, `topics/*.md`, `repos/*.md`) as a folder of Markdown files
//! under `<app data dir>/exports/` (`export_markdown_vault`).
//!
//! The webview chooses the relative paths and the content, so both are untrusted. Every file is
//! checked before the first one is written. The files go to a staging folder that is renamed at
//! the end, so an export is either complete or absent.

use std::collections::{BTreeSet, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::storage::{epoch_ms, is_plain_dir, now_ms};
use crate::{diagnostics, opener, AppState};

pub const MAX_FILES: usize = 4_000;
pub const MAX_FILE_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_TOTAL_BYTES: u64 = 32 * 1024 * 1024;
/// Longest relative path, in characters.
pub const MAX_PATH_CHARS: usize = 180;
/// Most path segments, the file name included.
pub const MAX_PATH_DEPTH: usize = 3;

/// Folder inside the app data dir that holds every export.
pub const EXPORT_DIR: &str = "exports";
const DEFAULT_VAULT_NAME: &str = "asterism-vault";
const MAX_VAULT_NAME_LEN: usize = 48;
/// Longest file or folder name most file systems accept, in bytes.
const MAX_SEGMENT_BYTES: usize = 255;
/// Exports of one vault within one second that still get a name of their own.
const MAX_NAME_ATTEMPTS: u32 = 99;

const STAGING_PREFIX: &str = ".vault-";
const STAGING_SUFFIX: &str = ".tmp";
/// A staging folder this old was left behind by a crash.
const STALE_STAGING_MS: u64 = 60 * 60 * 1000;

/// Windows keeps these names for devices, with any extension and in any folder.
const RESERVED_NAMES: &[&str] = &["con", "prn", "aux", "nul", "conin$", "conout$"];

/// Serialises exports, so two of them cannot pick the same folder name.
static WRITER: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultFileInput {
    pub relative_path: String,
    pub content: String,
}

/// Holds no absolute path, so it reveals neither the data folder nor the account name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultExportResult {
    /// Name of the new folder inside `exports/`.
    pub folder_name: String,
    pub file_count: usize,
    pub total_bytes: u64,
}

/// The messages never contain a path, a file name or content.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VaultExportError {
    Empty,
    TooManyFiles,
    FileTooLarge,
    TooLarge,
    InvalidPath,
    DuplicatePath,
    SymlinkRejected,
    Io(ErrorKind),
}

impl VaultExportError {
    /// Stable code for the webview, which shows its own translated text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Empty => "vault_empty",
            Self::TooManyFiles => "vault_too_many_files",
            Self::FileTooLarge => "vault_file_too_large",
            Self::TooLarge => "vault_too_large",
            Self::InvalidPath => "vault_invalid_path",
            Self::DuplicatePath => "vault_duplicate_path",
            Self::SymlinkRejected => "vault_link_refused",
            Self::Io(_) => "vault_io",
        }
    }
}

impl std::fmt::Display for VaultExportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Empty => f.write_str("the vault has no files"),
            Self::TooManyFiles => write!(f, "the vault has more than {MAX_FILES} files"),
            Self::FileTooLarge => f.write_str("a file exceeds the size limit"),
            Self::TooLarge => f.write_str("the vault exceeds the total size limit"),
            Self::InvalidPath => f.write_str("a file has a path that is not allowed"),
            Self::DuplicatePath => f.write_str("two files have the same path, ignoring case"),
            Self::SymlinkRejected => f.write_str("symbolic links are not allowed"),
            Self::Io(kind) => write!(f, "vault export I/O failed: {kind}"),
        }
    }
}

impl std::error::Error for VaultExportError {}

impl From<std::io::Error> for VaultExportError {
    /// Keeps only the kind: a custom message could contain a path.
    fn from(error: std::io::Error) -> Self {
        Self::Io(error.kind())
    }
}

pub(crate) fn is_reserved_name(segment: &str) -> bool {
    let stem = segment.split('.').next().unwrap_or_default().trim_end().to_lowercase();
    if RESERVED_NAMES.contains(&stem.as_str()) {
        return true;
    }
    let port = stem.strip_prefix("com").or_else(|| stem.strip_prefix("lpt"));
    // Windows also takes superscript digits for port numbers.
    port.is_some_and(|port| {
        let mut chars = port.chars();
        matches!((chars.next(), chars.next()), (Some('1'..='9' | '¹' | '²' | '³'), None))
    })
}

/// Whether `segment` is a file or folder name that means the same on every platform.
fn is_safe_segment(segment: &str) -> bool {
    let forbidden = |c: char| {
        // ":" also covers drive letters and NTFS alternate streams.
        c.is_control()
            || opener::is_invisible(c)
            || matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
    };
    !segment.is_empty()
        && segment.len() <= MAX_SEGMENT_BYTES
        // Covers ".", ".." and hidden files.
        && !segment.starts_with('.')
        // Windows drops trailing dots and spaces, which would make two names one.
        && !segment.ends_with('.')
        && !segment.starts_with(char::is_whitespace)
        && !segment.ends_with(char::is_whitespace)
        && !segment.contains(forbidden)
        && !is_reserved_name(segment)
}

/// Splits a relative path into checked segments. An absolute path fails on its empty first
/// segment or on its drive letter.
fn parse_relative_path(path: &str) -> Result<Vec<&str>, VaultExportError> {
    // At most four bytes per character: a huge path is refused without walking through it.
    if path.len() > MAX_PATH_CHARS * 4 || path.chars().count() > MAX_PATH_CHARS {
        return Err(VaultExportError::InvalidPath);
    }
    let segments: Vec<&str> = path.split('/').take(MAX_PATH_DEPTH + 1).collect();
    let is_markdown = path.rsplit_once('.').is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("md"));
    if segments.len() > MAX_PATH_DEPTH || !is_markdown || !segments.iter().all(|s| is_safe_segment(s)) {
        return Err(VaultExportError::InvalidPath);
    }
    Ok(segments)
}

/// A vault that passed every check.
struct CheckedVault<'a> {
    files: Vec<(PathBuf, &'a [u8])>,
    /// Every folder the files need, parents first.
    folders: BTreeSet<PathBuf>,
    total_bytes: u64,
}

fn check_vault(files: &[VaultFileInput]) -> Result<CheckedVault<'_>, VaultExportError> {
    if files.is_empty() {
        return Err(VaultExportError::Empty);
    }
    if files.len() > MAX_FILES {
        return Err(VaultExportError::TooManyFiles);
    }
    let mut checked =
        CheckedVault { files: Vec::with_capacity(files.len()), folders: BTreeSet::new(), total_bytes: 0 };
    let mut file_keys = HashSet::new();
    let mut folder_keys = HashSet::new();
    for file in files {
        if file.content.len() > MAX_FILE_BYTES {
            return Err(VaultExportError::FileTooLarge);
        }
        checked.total_bytes = checked.total_bytes.saturating_add(file.content.len() as u64);
        if checked.total_bytes > MAX_TOTAL_BYTES {
            return Err(VaultExportError::TooLarge);
        }

        let segments = parse_relative_path(&file.relative_path)?;
        let mut path = PathBuf::new();
        let mut key = String::new();
        for (index, segment) in segments.iter().enumerate() {
            if index > 0 {
                folder_keys.insert(key.clone());
                checked.folders.insert(path.clone());
                key.push('/');
            }
            path.push(segment);
            key.push_str(&segment.to_lowercase());
        }
        if !file_keys.insert(key) {
            return Err(VaultExportError::DuplicatePath);
        }
        checked.files.push((path, file.content.as_bytes()));
    }
    // "a.md" cannot be a file and the folder of "a.md/b.md" at once.
    if !file_keys.is_disjoint(&folder_keys) {
        return Err(VaultExportError::DuplicatePath);
    }
    Ok(checked)
}

/// Reduces a title to ASCII letters, digits, `-` and `_`.
fn safe_vault_name(name: Option<&str>) -> String {
    let mut safe = String::new();
    for c in name.unwrap_or_default().chars() {
        if safe.len() >= MAX_VAULT_NAME_LEN {
            break;
        }
        if c.is_ascii_alphanumeric() || c == '_' {
            safe.push(c);
        } else if !safe.is_empty() && !safe.ends_with('-') {
            safe.push('-');
        }
    }
    let safe = safe.trim_matches(['-', '_']);
    if safe.is_empty() { DEFAULT_VAULT_NAME.to_string() } else { safe.to_string() }
}

/// Formats a time as `20261224-103000Z`, in UTC.
fn utc_stamp(unix_ms: u64) -> String {
    let seconds = unix_ms / 1000;
    let (days, time) = (seconds / 86_400, seconds % 86_400);
    // Gregorian date from a day count, in years that start in March so leap days come last.
    let shifted = days + 719_468;
    let (era, day_of_era) = (shifted / 146_097, shifted % 146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 { shifted_month + 3 } else { shifted_month - 9 };
    let year = era * 400 + year_of_era + u64::from(month <= 2);
    let (hour, minute, second) = (time / 3600, time / 60 % 60, time % 60);
    format!("{year:04}{month:02}{day:02}-{hour:02}{minute:02}{second:02}Z")
}

/// Whether anything, even a dangling link, is at `path`.
fn is_taken(path: &Path) -> std::io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

/// Refuses a link or junction in place of a folder, which would lead the export elsewhere.
fn require_plain_dir(path: &Path) -> Result<(), VaultExportError> {
    if is_plain_dir(path)? {
        return Ok(());
    }
    if fs::symlink_metadata(path)?.file_type().is_symlink() {
        return Err(VaultExportError::SymlinkRejected);
    }
    Err(VaultExportError::Io(ErrorKind::NotADirectory))
}

/// Creates `exports/` if needed. `root` itself may be a link, since the OS or the user chose where
/// the data folder is; nothing below it may.
fn prepare_export_dir(root: &Path) -> Result<PathBuf, VaultExportError> {
    let exports = root.join(EXPORT_DIR);
    if !is_taken(&exports)? {
        fs::create_dir_all(root)?;
        fs::create_dir(&exports)?;
    }
    require_plain_dir(&exports)?;
    Ok(exports)
}

/// Removes staging folders of exports that crashed: they hold notes nobody would find.
fn sweep_stale_staging(exports: &Path, now_unix_ms: u64) {
    let Ok(entries) = fs::read_dir(exports) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let is_staging =
            name.to_str().is_some_and(|n| n.starts_with(STAGING_PREFIX) && n.ends_with(STAGING_SUFFIX));
        // Does not follow links, and neither does `remove_dir_all`.
        let Ok(meta) = entry.metadata() else { continue };
        let modified = meta.modified().map_or(u64::MAX, epoch_ms);
        if is_staging && meta.is_dir() && now_unix_ms.saturating_sub(modified) > STALE_STAGING_MS {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

/// The unfinished export. Dropping it removes whatever has been written.
struct Staging(PathBuf);

impl Staging {
    fn create(exports: &Path, now_unix_ms: u64) -> Result<Self, VaultExportError> {
        for attempt in 0..MAX_NAME_ATTEMPTS {
            let pid = std::process::id();
            let path = exports.join(format!("{STAGING_PREFIX}{pid}-{now_unix_ms}-{attempt}{STAGING_SUFFIX}"));
            // Fails on anything already there, links included.
            match fs::create_dir(&path) {
                Ok(()) => return Ok(Self(path)),
                Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
                Err(e) => return Err(e.into()),
            }
        }
        Err(VaultExportError::Io(ErrorKind::AlreadyExists))
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        // Already renamed after a success.
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Never writes over a file: names that differ here can still be one to the file system, as with
/// composed and decomposed accents on macOS.
///
/// Not synced to disk: thousands of syncs take minutes, and the notes are still in the app.
fn write_new_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    OpenOptions::new().write(true).create_new(true).open(path)?.write_all(bytes)
}

/// On Windows a virus scanner or the search index can hold a new file open for a moment, which
/// blocks renaming its folder.
fn rename_with_retry(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut delay = Duration::from_millis(50);
    loop {
        match fs::rename(from, to) {
            Err(e)
                if cfg!(windows)
                    && matches!(e.kind(), ErrorKind::PermissionDenied | ErrorKind::ResourceBusy)
                    && delay < Duration::from_secs(1) =>
            {
                std::thread::sleep(delay);
                delay *= 2;
            }
            result => return result,
        }
    }
}

/// Picks a folder name that is not in use, adding `-2`, `-3`, ... when needed.
fn free_folder_name(exports: &Path, base: &str) -> Result<String, VaultExportError> {
    for attempt in 1..=MAX_NAME_ATTEMPTS {
        let name = if attempt == 1 { base.to_string() } else { format!("{base}-{attempt}") };
        if !is_taken(&exports.join(&name))? {
            return Ok(name);
        }
    }
    Err(VaultExportError::Io(ErrorKind::AlreadyExists))
}

fn lock_writer() -> MutexGuard<'static, ()> {
    // The lock guards no data, so a panic in another thread leaves nothing to repair.
    WRITER.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Writes the vault to a new folder in `<root>/exports/`.
pub fn export_vault(
    root: &Path,
    vault_name: Option<&str>,
    files: &[VaultFileInput],
    now_unix_ms: u64,
) -> Result<VaultExportResult, VaultExportError> {
    export_vault_with(root, vault_name, files, now_unix_ms, write_new_file)
}

/// [`export_vault`] with a replaceable write, so that tests can make one fail.
fn export_vault_with(
    root: &Path,
    vault_name: Option<&str>,
    files: &[VaultFileInput],
    now_unix_ms: u64,
    mut write: impl FnMut(&Path, &[u8]) -> std::io::Result<()>,
) -> Result<VaultExportResult, VaultExportError> {
    // Nothing touches the disk before the whole vault has passed.
    let vault = check_vault(files)?;
    let base = format!("{}-{}", safe_vault_name(vault_name), utc_stamp(now_unix_ms));

    let _guard = lock_writer();
    let exports = prepare_export_dir(root)?;
    sweep_stale_staging(&exports, now_unix_ms);
    let staging = Staging::create(&exports, now_unix_ms)?;
    for folder in &vault.folders {
        // Spellings that differ only in case are one folder on some file systems.
        fs::create_dir_all(staging.0.join(folder))?;
    }
    for (path, bytes) in &vault.files {
        let target = staging.0.join(path);
        if let Some(parent) = target.parent() {
            require_plain_dir(parent)?;
        }
        write(&target, bytes)?;
    }

    // Writing can take a while, so `exports/` may have been replaced since the first check.
    require_plain_dir(&exports)?;
    let folder_name = free_folder_name(&exports, &base)?;
    rename_with_retry(&staging.0, &exports.join(&folder_name))?;
    Ok(VaultExportResult { folder_name, file_count: vault.files.len(), total_bytes: vault.total_bytes })
}

/// Records the error and returns it as `<code>: <message>`, like the backup errors.
fn describe_error(error: &VaultExportError) -> String {
    diagnostics::record_error("vault_export", error.code(), &error.to_string());
    format!("{}: {error}", error.code())
}

/// Writes a notes vault to a new folder inside the app's own `exports/` folder. The webview
/// chooses a title and relative paths, never where the folder is.
#[tauri::command]
pub async fn export_markdown_vault(
    state: State<'_, AppState>,
    vault_name: Option<String>,
    files: Vec<VaultFileInput>,
) -> Result<VaultExportResult, String> {
    let root = state.store.root().to_path_buf();
    // Thousands of files would hold up the async workers.
    let task = tauri::async_runtime::spawn_blocking(move || {
        export_vault(&root, vault_name.as_deref(), &files, now_ms())
    });
    let result = task.await.unwrap_or(Err(VaultExportError::Io(ErrorKind::Other)));
    result.map_err(|error| describe_error(&error))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::TempDir;

    /// 2026-12-24 10:30:00 UTC.
    const NOW: u64 = 1_798_108_200_000;

    fn file(path: &str, content: &str) -> VaultFileInput {
        VaultFileInput { relative_path: path.to_string(), content: content.to_string() }
    }

    fn sample() -> Vec<VaultFileInput> {
        vec![
            file("INDEX.md", "# 索引\n"),
            file("topics/rust.md", "# Rust\n"),
            file("repos/rust-lang--rust.md", "---\nrepo: rust\n---\n"),
        ]
    }

    fn export(dir: &TempDir, files: &[VaultFileInput]) -> Result<VaultExportResult, VaultExportError> {
        export_vault(dir.path(), Some("My vault"), files, NOW)
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> =
            fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }

    /// The vault is refused and the data folder stays untouched.
    fn assert_refused(files: &[VaultFileInput], expected: VaultExportError) {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(export(&dir, files).unwrap_err(), expected);
        assert!(names(dir.path()).is_empty(), "a refused export left something behind");
    }

    fn assert_paths_refused(paths: &[&str]) {
        for path in paths {
            assert_eq!(parse_relative_path(path), Err(VaultExportError::InvalidPath), "{path:?}");
            // A valid file before it must not be written either.
            assert_refused(&[file("INDEX.md", "x"), file(path, "x")], VaultExportError::InvalidPath);
        }
    }

    /// Links a folder. Windows uses a junction, which needs no extra rights.
    fn link_dir(target: &Path, link: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        {
            let mut mklink = std::process::Command::new("cmd");
            let made = mklink.args(["/C", "mklink", "/J"]).arg(link).arg(target).output().unwrap();
            assert!(made.status.success());
        }
    }

    // --- writing ---

    #[test]
    fn writes_every_file_into_its_folder() {
        let dir = tempfile::tempdir().unwrap();
        let files = sample();
        let result = export(&dir, &files).unwrap();
        assert_eq!(result.folder_name, "My-vault-20261224-103000Z");
        assert_eq!(result.file_count, 3);
        assert_eq!(result.total_bytes, files.iter().map(|f| f.content.len() as u64).sum::<u64>());
        let exports = dir.path().join(EXPORT_DIR);
        assert_eq!(names(&exports), [result.folder_name.as_str()], "no staging folder may stay");
        for f in &files {
            let written = fs::read_to_string(exports.join(&result.folder_name).join(&f.relative_path));
            assert_eq!(written.unwrap(), f.content);
        }
    }

    #[test]
    fn creates_a_missing_data_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("not").join("there");
        let result = export_vault(&root, None, &sample(), NOW).unwrap();
        assert!(root.join(EXPORT_DIR).join(result.folder_name).join("INDEX.md").is_file());
    }

    #[test]
    fn exports_of_the_same_second_get_a_suffix_and_keep_the_first() {
        let dir = tempfile::tempdir().unwrap();
        let folders: Vec<String> =
            ["one", "two", "three"].map(|text| export(&dir, &[file("a.md", text)]).unwrap().folder_name).into();
        let base = "My-vault-20261224-103000Z";
        assert_eq!(folders, [base.to_string(), format!("{base}-2"), format!("{base}-3")]);
        let first = dir.path().join(EXPORT_DIR).join(base).join("a.md");
        assert_eq!(fs::read_to_string(first).unwrap(), "one");
    }

    #[test]
    fn a_file_or_empty_folder_with_the_name_is_not_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let exports = dir.path().join(EXPORT_DIR);
        let base = "My-vault-20261224-103000Z";
        fs::create_dir_all(exports.join(base)).unwrap();
        fs::write(exports.join(format!("{base}-2")), "mine").unwrap();
        assert_eq!(export(&dir, &sample()).unwrap().folder_name, format!("{base}-3"));
        assert!(names(&exports.join(base)).is_empty());
        assert_eq!(fs::read_to_string(exports.join(format!("{base}-2"))).unwrap(), "mine");
    }

    #[test]
    fn running_out_of_folder_names_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let base = "x";
        for attempt in 1..=MAX_NAME_ATTEMPTS {
            let name = if attempt == 1 { base.to_string() } else { format!("{base}-{attempt}") };
            fs::create_dir(dir.path().join(name)).unwrap();
        }
        assert_eq!(free_folder_name(dir.path(), base), Err(VaultExportError::Io(ErrorKind::AlreadyExists)));
    }

    #[test]
    fn concurrent_exports_never_share_a_folder() {
        let dir = tempfile::tempdir().unwrap();
        let folders: HashSet<String> = std::thread::scope(|scope| {
            let runs: Vec<_> = (0..8).map(|_| scope.spawn(|| export(&dir, &sample()).unwrap())).collect();
            runs.into_iter().map(|run| run.join().unwrap().folder_name).collect()
        });
        assert_eq!(folders.len(), 8);
        assert_eq!(names(&dir.path().join(EXPORT_DIR)).len(), 8);
    }

    #[test]
    fn long_paths_can_be_written() {
        let dir = tempfile::tempdir().unwrap();
        let path = format!("repos/{}.md", "a".repeat(MAX_PATH_CHARS - "repos/.md".len()));
        let result = export(&dir, &[file(&path, "x")]).unwrap();
        assert!(dir.path().join(EXPORT_DIR).join(result.folder_name).join(path).is_file());
    }

    // --- paths ---

    #[test]
    fn accepts_the_paths_of_a_vault() {
        for path in ["INDEX.md", "topics/rust.md", "repos/vercel--next.js.md", "a/b/c.md", "README.MD", "主題/筆記.md"] {
            assert!(parse_relative_path(path).is_ok(), "{path}");
        }
    }

    #[test]
    fn redteam_refuses_path_traversal() {
        assert_paths_refused(&["../x.md", "topics/../../x.md", "a/..", "./x.md", "a/./x.md", "..md", ".../x.md"]);
    }

    #[test]
    fn redteam_refuses_absolute_paths() {
        assert_paths_refused(&["/etc/passwd.md", "//server/share/x.md", "C:/x.md", "C:x.md", "c:\\x.md", "\\\\?\\C:\\x.md"]);
    }

    #[test]
    fn redteam_refuses_backslashes() {
        assert_paths_refused(&["a\\b.md", "..\\x.md", "topics\\..\\..\\x.md", "\\x.md"]);
    }

    #[test]
    fn redteam_refuses_control_and_invisible_characters() {
        assert_paths_refused(&["a\0.md", "a.md\0", "a\n.md", "a\u{7f}.md", "a\u{85}.md", "a\u{202e}dm.md", "a\u{200b}.md"]);
    }

    #[test]
    fn redteam_refuses_empty_segments() {
        assert_paths_refused(&["", "/", "a//b.md", "a.md/", "topics/"]);
    }

    #[test]
    fn redteam_refuses_other_extensions() {
        assert_paths_refused(&["x", "x.txt", "x.md.exe", "x.markdown", "md", "a.md/run", ".md", "topics/.md", "x.md "]);
    }

    #[test]
    fn redteam_refuses_windows_device_names() {
        assert_paths_refused(&[
            "CON.md", "con.md", "nul.md", "Prn.md", "aux.md", "COM1.md", "com9.md", "LPT1.md", "lpt9.md",
            "nul.tar.md", "topics/CON.md", "con/x.md", "a/NUL/x.md", "CON .md", "COM¹.md", "conin$.md",
        ]);
    }

    #[test]
    fn names_that_only_resemble_devices_are_accepted() {
        for path in ["console.md", "com.md", "com10.md", "lpt.md", "null.md", "my-con.md", "_con.md"] {
            assert!(parse_relative_path(path).is_ok(), "{path}");
        }
    }

    #[test]
    fn redteam_refuses_characters_windows_does_not_allow() {
        assert_paths_refused(&["a*.md", "a?.md", "a\".md", "a<b.md", "a>b.md", "a|b.md", "x.md:stream.md"]);
    }

    #[test]
    fn redteam_refuses_names_windows_would_change() {
        assert_paths_refused(&["topics./x.md", "topics /x.md", " x.md", "a/ x.md", "\u{3000}/x.md"]);
    }

    #[test]
    fn redteam_refuses_hidden_names() {
        assert_paths_refused(&[".hidden.md", ".obsidian/x.md", ".git/hooks/x.md"]);
    }

    #[test]
    fn redteam_refuses_paths_that_are_too_deep() {
        assert_paths_refused(&["a/b/c/d.md", &format!("{}x.md", "a/".repeat(80))]);
    }

    #[test]
    fn redteam_refuses_paths_that_are_too_long() {
        let path = |chars: usize, c: &str| format!("{}.md", c.repeat(chars - 3));
        assert!(parse_relative_path(&path(MAX_PATH_CHARS, "a")).is_ok());
        assert_paths_refused(&[
            &path(MAX_PATH_CHARS + 1, "a"),
            &path(1024 * 1024, "a"),
            // Few enough characters, but a longer name than file systems accept.
            &path(MAX_PATH_CHARS, "筆"),
        ]);
    }

    // --- collisions ---

    #[test]
    fn redteam_refuses_paths_that_differ_only_in_case() {
        for (a, b) in [("a.md", "a.md"), ("INDEX.md", "index.MD"), ("Topics/Rust.md", "topics/rust.md"), ("É.md", "é.md")] {
            assert_refused(&[file(a, "1"), file(b, "2")], VaultExportError::DuplicatePath);
        }
    }

    #[test]
    fn redteam_refuses_a_file_that_is_also_a_folder() {
        for (a, b) in [("a.md", "A.md/b.md"), ("a.md/b.md", "a.md")] {
            assert_refused(&[file(a, "1"), file(b, "2")], VaultExportError::DuplicatePath);
        }
    }

    #[test]
    fn the_same_name_in_two_folders_is_fine() {
        let dir = tempfile::tempdir().unwrap();
        let files = [file("topics/a.md", "1"), file("repos/a.md", "2"), file("Topics/b.md", "3")];
        assert_eq!(export(&dir, &files).unwrap().file_count, 3);
    }

    // --- limits ---

    #[test]
    fn refuses_an_empty_vault() {
        assert_refused(&[], VaultExportError::Empty);
    }

    #[test]
    fn redteam_refuses_too_many_files() {
        let mut files: Vec<_> = (0..MAX_FILES).map(|i| file(&format!("repos/{i}.md"), "")).collect();
        assert!(check_vault(&files).is_ok());
        files.push(file("one-more.md", ""));
        assert_refused(&files, VaultExportError::TooManyFiles);
    }

    #[test]
    fn redteam_refuses_an_oversized_file() {
        let mut big = file("big.md", &"x".repeat(MAX_FILE_BYTES));
        assert!(check_vault(std::slice::from_ref(&big)).is_ok());
        big.content.push('x');
        assert_refused(&[file("INDEX.md", "x"), big], VaultExportError::FileTooLarge);
    }

    #[test]
    fn the_size_limit_counts_bytes_not_characters() {
        let wide = file("wide.md", &"筆".repeat(MAX_FILE_BYTES / 3 + 1));
        assert_refused(&[wide], VaultExportError::FileTooLarge);
    }

    #[test]
    fn redteam_refuses_an_oversized_vault() {
        let chunk = "x".repeat(MAX_FILE_BYTES);
        let count = MAX_TOTAL_BYTES as usize / MAX_FILE_BYTES;
        let mut files: Vec<_> = (0..count).map(|i| file(&format!("{i}.md"), &chunk)).collect();
        assert_eq!(check_vault(&files).unwrap().total_bytes, MAX_TOTAL_BYTES);
        files.push(file("one-more.md", "x"));
        assert_refused(&files, VaultExportError::TooLarge);
    }

    // --- links ---

    #[test]
    fn redteam_refuses_a_linked_export_folder() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        link_dir(outside.path(), &dir.path().join(EXPORT_DIR));
        assert_eq!(export(&dir, &sample()), Err(VaultExportError::SymlinkRejected));
        assert!(names(outside.path()).is_empty());
    }

    #[test]
    fn redteam_refuses_a_dangling_export_link() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let target = outside.path().join("gone");
        fs::create_dir(&target).unwrap();
        link_dir(&target, &dir.path().join(EXPORT_DIR));
        fs::remove_dir(&target).unwrap();
        assert_eq!(export(&dir, &sample()), Err(VaultExportError::SymlinkRejected));
        assert!(!target.exists());
    }

    #[test]
    fn redteam_never_writes_through_a_link_with_the_name_of_the_export() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let exports = dir.path().join(EXPORT_DIR);
        fs::create_dir(&exports).unwrap();
        link_dir(outside.path(), &exports.join("My-vault-20261224-103000Z"));
        assert_eq!(export(&dir, &sample()).unwrap().folder_name, "My-vault-20261224-103000Z-2");
        assert!(names(outside.path()).is_empty());
    }

    #[test]
    fn redteam_never_writes_through_a_link_with_the_name_of_the_staging_folder() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let exports = dir.path().join(EXPORT_DIR);
        fs::create_dir(&exports).unwrap();
        let planted = format!("{STAGING_PREFIX}{}-{NOW}-0{STAGING_SUFFIX}", std::process::id());
        link_dir(outside.path(), &exports.join(planted));
        assert!(export(&dir, &sample()).is_ok());
        assert!(names(outside.path()).is_empty());
    }

    #[test]
    fn redteam_refuses_a_folder_replaced_by_a_link_while_writing() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let result = export_vault_with(dir.path(), None, &sample(), NOW, |path, bytes| {
            if path.ends_with("INDEX.md") {
                let topics = path.with_file_name("topics");
                fs::remove_dir(&topics)?;
                link_dir(outside.path(), &topics);
            }
            write_new_file(path, bytes)
        });
        assert_eq!(result, Err(VaultExportError::SymlinkRejected));
        assert!(names(outside.path()).is_empty());
        assert!(names(&dir.path().join(EXPORT_DIR)).is_empty());
    }

    #[test]
    fn a_linked_data_folder_still_works() {
        let real = tempfile::tempdir().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("data");
        link_dir(real.path(), &root);
        let result = export_vault(&root, None, &sample(), NOW).unwrap();
        assert!(real.path().join(EXPORT_DIR).join(result.folder_name).is_dir());
    }

    // --- failures ---

    #[test]
    fn a_failed_write_removes_everything_written_so_far() {
        let dir = tempfile::tempdir().unwrap();
        let mut written = 0;
        let result = export_vault_with(dir.path(), None, &sample(), NOW, |path, bytes| {
            if written == 2 {
                return Err(std::io::Error::new(ErrorKind::StorageFull, "/home/ann/secret"));
            }
            written += 1;
            write_new_file(path, bytes)
        });
        assert_eq!(result, Err(VaultExportError::Io(ErrorKind::StorageFull)));
        assert_eq!(written, 2);
        assert!(names(&dir.path().join(EXPORT_DIR)).is_empty());
    }

    #[test]
    fn a_file_in_place_of_the_export_folder_is_an_error_and_stays() {
        let dir = tempfile::tempdir().unwrap();
        let blocker = dir.path().join(EXPORT_DIR);
        fs::write(&blocker, "mine").unwrap();
        assert_eq!(export(&dir, &sample()), Err(VaultExportError::Io(ErrorKind::NotADirectory)));
        assert_eq!(fs::read_to_string(blocker).unwrap(), "mine");
    }

    #[test]
    fn an_existing_file_is_never_written_over() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.md");
        write_new_file(&path, b"first").unwrap();
        assert_eq!(write_new_file(&path, b"second").unwrap_err().kind(), ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&path).unwrap(), b"first");
    }

    #[test]
    fn staging_folders_of_a_crash_are_removed_once_old() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("keep.md"), "x").unwrap();
        let crashed = dir.path().join(".vault-1-2-0.tmp");
        fs::create_dir(&crashed).unwrap();
        fs::write(crashed.join("note.md"), "private").unwrap();
        fs::create_dir(dir.path().join("my-vault")).unwrap();
        link_dir(outside.path(), &dir.path().join(".vault-linked.tmp"));

        sweep_stale_staging(dir.path(), now_ms());
        assert!(crashed.exists(), "it may belong to an export that is still running");
        sweep_stale_staging(dir.path(), now_ms() + 2 * STALE_STAGING_MS);
        assert_eq!(names(dir.path()), [".vault-linked.tmp", "my-vault"]);
        assert_eq!(names(outside.path()), ["keep.md"]);
    }

    // --- names ---

    #[test]
    fn redteam_vault_names_are_reduced_to_safe_characters() {
        for (name, expected) in [
            (None, DEFAULT_VAULT_NAME),
            (Some(""), DEFAULT_VAULT_NAME),
            (Some("知識庫"), DEFAULT_VAULT_NAME),
            (Some("../../"), DEFAULT_VAULT_NAME),
            (Some("--__--"), DEFAULT_VAULT_NAME),
            (Some("../../etc/passwd"), "etc-passwd"),
            (Some("C:\\Windows\\x"), "C-Windows-x"),
            (Some("Asterism 知識庫"), "Asterism"),
            (Some("a\0b\n c_d"), "a-b-c_d"),
        ] {
            assert_eq!(safe_vault_name(name), expected, "{name:?}");
        }
        assert_eq!(safe_vault_name(Some(&"x".repeat(1024 * 1024))).len(), MAX_VAULT_NAME_LEN);
    }

    #[test]
    fn redteam_a_hostile_vault_name_stays_inside_the_export_folder() {
        for name in ["../../x", "/abs", "CON", "a/b", "..", "\\\\server\\share"] {
            let dir = tempfile::tempdir().unwrap();
            let result = export_vault(dir.path(), Some(name), &sample(), NOW).unwrap();
            assert_eq!(names(dir.path()), [EXPORT_DIR], "{name}");
            assert_eq!(names(&dir.path().join(EXPORT_DIR)), [result.folder_name.as_str()], "{name}");
        }
    }

    #[test]
    fn timestamps_are_utc_calendar_dates() {
        for (seconds, expected) in [
            (0, "19700101-000000Z"),
            (951_782_399, "20000228-235959Z"),
            (951_782_400, "20000229-000000Z"),
            (1_798_108_200, "20261224-103000Z"),
            (1_798_761_599, "20261231-235959Z"),
            (4_107_542_400, "21000301-000000Z"),
        ] {
            assert_eq!(utc_stamp(seconds * 1000), expected);
        }
    }

    // --- answers ---

    #[test]
    fn the_result_has_exactly_the_documented_fields_and_no_path() {
        let dir = tempfile::tempdir().unwrap();
        let result = serde_json::to_value(export(&dir, &[file("a.md", "123")]).unwrap()).unwrap();
        assert_eq!(
            result,
            json!({ "folderName": "My-vault-20261224-103000Z", "fileCount": 1, "totalBytes": 3 })
        );
        let text = result.to_string();
        assert!(!text.contains(['/', '\\']), "{text}");
        assert!(!text.contains(dir.path().file_name().unwrap().to_str().unwrap()), "{text}");
        if let Some(home) = std::env::home_dir() {
            assert!(!text.contains(home.file_name().unwrap().to_str().unwrap()), "{text}");
        }
    }

    #[test]
    fn the_input_is_read_in_camel_case() {
        let input: VaultFileInput =
            serde_json::from_value(json!({ "relativePath": "a.md", "content": "x" })).unwrap();
        assert_eq!(input, file("a.md", "x"));
    }

    #[test]
    fn redteam_errors_are_recorded_without_paths_or_content() {
        let dir = tempfile::tempdir().unwrap();
        let hostile = [file("../ghp_secret_path.md", "ghp_secret_content")];
        let error = describe_error(&export(&dir, &hostile).unwrap_err());
        assert_eq!(error, "vault_invalid_path: a file has a path that is not allowed");
        let events = diagnostics::recent_errors();
        let event = events.iter().rfind(|event| event.subsystem == "vault_export").unwrap();
        assert_eq!((event.code, event.message.as_str()), ("vault_invalid_path", "a file has a path that is not allowed"));

        let io = std::io::Error::other("/home/ann/notes ghp_secret");
        assert_eq!(describe_error(&io.into()), "vault_io: vault export I/O failed: other error");
    }
}
