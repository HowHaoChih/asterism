//! Rotating local snapshots of the persisted state, with a restore that can be undone.
//!
//! Layout (`<backup_dir>/`):
//! - `state-backup-<unix ms>.json`      — one snapshot
//! - `state-backup-<unix ms>-<n>.json`  — a further snapshot from the same millisecond
//!
//! The file name is the only source of a snapshot's age. File system timestamps differ in
//! resolution between platforms and change when a folder is copied, so they are never read.
//!
//! Every write goes to a sibling temp file, is fsynced, then renamed, so a crash leaves either
//! the old file or the new one. Rotation only removes files whose names this module generates.
//! Symbolic links (and Windows junctions) are never followed, and errors carry neither paths nor
//! file content.
//!
//! Everything takes plain directories and the current time as arguments. The webview reaches it
//! only through [`crate::storage::JsonStore`], whose lock keeps saves away from a running backup
//! or restore.

use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use serde::Serialize;
use serde_json::Value;

/// Number of snapshots kept after a successful backup.
pub const MAX_BACKUPS: usize = 5;
/// Largest snapshot; the same limit as [`crate::storage::MAX_DOCUMENT_BYTES`].
pub const MAX_BACKUP_BYTES: u64 = 64 * 1024 * 1024;
pub const BACKUP_PREFIX: &str = "state-backup-";
pub const BACKUP_EXT: &str = ".json";

/// Last sequence number handed out within one millisecond.
const MAX_SEQUENCE: u32 = 999;

/// Serialises everything that changes a backup directory, so two backups cannot pick the same
/// name and cleanup cannot remove a temp file that is still being written.
static WRITER: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    /// File name of the snapshot, as accepted by [`validate_backup_id`].
    pub id: String,
    pub size_bytes: u64,
    pub created_unix_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BackupError {
    InvalidId,
    NotFound,
    TooLarge,
    /// Empty, truncated, not UTF-8, not JSON, or JSON that is not an object.
    InvalidJson,
    /// The state is wrapped in metadata this version cannot carry on from.
    UnsupportedState,
    /// There is no saved state to back up.
    NoState,
    /// The snapshot payload contains a sensitive credential field with a non-empty value.
    SensitiveData,
    SymlinkRejected,
    /// A short description of the failure, without paths or file content.
    Io(String),
}

impl BackupError {
    /// Stable code for the webview, which shows its own translated text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidId => "backup_invalid_id",
            Self::NotFound => "backup_not_found",
            Self::TooLarge => "backup_too_large",
            Self::InvalidJson => "backup_invalid_data",
            Self::UnsupportedState => "backup_unsupported",
            Self::NoState => "backup_no_state",
            Self::SensitiveData => "backup_sensitive_data",
            Self::SymlinkRejected => "backup_link_refused",
            Self::Io(_) => "backup_io",
        }
    }
}

impl std::fmt::Display for BackupError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidId => f.write_str("invalid backup id"),
            Self::NotFound => f.write_str("backup not found"),
            Self::TooLarge => f.write_str("backup exceeds the size limit"),
            Self::InvalidJson => f.write_str("backup is not a JSON object"),
            Self::UnsupportedState => f.write_str("state metadata is not supported"),
            Self::NoState => f.write_str("there is no saved state to back up"),
            Self::SensitiveData => f.write_str("backup contains sensitive credential fields"),
            Self::SymlinkRejected => f.write_str("symbolic links are not allowed"),
            Self::Io(reason) => write!(f, "backup I/O failed: {reason}"),
        }
    }
}

impl std::error::Error for BackupError {}

impl From<std::io::Error> for BackupError {
    /// Keeps only the kind: a custom message could contain a path.
    fn from(error: std::io::Error) -> Self {
        Self::Io(error.kind().to_string())
    }
}

/// Position of a snapshot in time: milliseconds, then the sequence number within them.
type Stamp = (u64, u32);

fn is_digits(text: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit())
}

/// Parses `^state-backup-[0-9]{13,17}(?:-[0-9]{1,4})?\.json$`.
fn parse_backup_id(id: &str) -> Option<Stamp> {
    let stem = id.strip_prefix(BACKUP_PREFIX)?.strip_suffix(BACKUP_EXT)?;
    let (millis, sequence) = match stem.split_once('-') {
        Some((millis, sequence)) if is_digits(sequence, 1, 4) => (millis, sequence.parse().ok()?),
        Some(_) => return None,
        None => (stem, 0),
    };
    if !is_digits(millis, 13, 17) {
        return None;
    }
    Some((millis.parse().ok()?, sequence))
}

/// Accepts only names this module generates, which rules out separators, `..`, NUL, control
/// characters and leading dots.
pub fn validate_backup_id(id: &str) -> Result<(), BackupError> {
    parse_backup_id(id).map(|_| ()).ok_or(BackupError::InvalidId)
}

fn format_backup_id(now_unix_ms: u64, sequence: u32) -> String {
    match sequence {
        0 => format!("{BACKUP_PREFIX}{now_unix_ms:013}{BACKUP_EXT}"),
        n => format!("{BACKUP_PREFIX}{now_unix_ms:013}-{n}{BACKUP_EXT}"),
    }
}

/// The document a temp file (`.{name}.{pid}.tmp`) was written for.
fn temp_target(name: &str) -> Option<&str> {
    let (target, pid) = name.strip_prefix('.')?.strip_suffix(".tmp")?.rsplit_once('.')?;
    is_digits(pid, 1, 10).then_some(target)
}

fn check_size(bytes: u64) -> Result<(), BackupError> {
    if bytes > MAX_BACKUP_BYTES {
        return Err(BackupError::TooLarge);
    }
    Ok(())
}

/// Checks that the app could load `bytes` as a state document. It parses into a [`Value`] like
/// storage does: a cheaper syntax check would pass numbers and nesting that loading refuses.
fn parse_payload(bytes: &[u8]) -> Result<Value, BackupError> {
    check_size(bytes.len() as u64)?;
    match serde_json::from_slice::<Value>(bytes) {
        Ok(value @ Value::Object(_)) => Ok(value),
        _ => Err(BackupError::InvalidJson),
    }
}

fn check_payload(bytes: &[u8]) -> Result<(), BackupError> {
    parse_payload(bytes).map(|_| ())
}

/// Metadata of the path itself, `None` when nothing is there. Links are refused.
fn inspect(path: &Path) -> Result<Option<Metadata>, BackupError> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => Err(BackupError::SymlinkRejected),
        Ok(meta) => Ok(Some(meta)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// Returns whether the backup directory exists.
fn check_backup_dir(backup_dir: &Path) -> Result<bool, BackupError> {
    match inspect(backup_dir)? {
        Some(meta) if !meta.is_dir() => Err(io_error(ErrorKind::NotADirectory.into())),
        meta => Ok(meta.is_some()),
    }
}

fn io_error(error: std::io::Error) -> BackupError {
    error.into()
}

/// Reads a regular file, `None` when nothing is there.
fn read_limited(path: &Path) -> Result<Option<Vec<u8>>, BackupError> {
    let Some(meta) = inspect(path)? else { return Ok(None) };
    if !meta.is_file() {
        return Err(BackupError::Io("not a regular file".to_string()));
    }
    check_size(meta.len())?;
    let mut bytes = Vec::new();
    // The file may have grown since its size was checked.
    File::open(path)?.take(MAX_BACKUP_BYTES + 1).read_to_end(&mut bytes)?;
    check_size(bytes.len() as u64)?;
    Ok(Some(bytes))
}

/// Like [`crate::storage::atomic_write`], but never writes through a link planted at the temp
/// path.
fn write_atomic(dir: &Path, file_name: &str, bytes: &[u8]) -> Result<(), BackupError> {
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".{file_name}.{}.tmp", std::process::id()));
    // Removes a leftover or a link itself, not what the link points to.
    remove_if_present(&tmp)?;
    let mut file = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
    let written = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    written.and_then(|()| fs::rename(&tmp, dir.join(file_name))).inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })?;
    sync_dir(dir);
    Ok(())
}

/// Makes a rename survive a power loss. Best effort: not every file system supports it.
#[cfg(unix)]
fn sync_dir(dir: &Path) {
    let _ = File::open(dir).and_then(|d| d.sync_all());
}

/// Windows has no equivalent that works without extra privileges.
#[cfg(not(unix))]
fn sync_dir(_dir: &Path) {}

fn remove_if_present(path: &Path) -> std::io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Picks the name of a new snapshot. It counts on from the highest number in use instead of
/// filling gaps: rotation frees the lowest names first, and a new snapshot that reused one would
/// sort as the oldest.
fn next_backup_id(backup_dir: &Path, now_unix_ms: u64) -> Result<String, BackupError> {
    let mut sequence = 0;
    for entry in fs::read_dir(backup_dir)? {
        let name = entry?.file_name();
        // Links and folders count too, so their names are never written over.
        if let Some((millis, used)) = name.to_str().and_then(parse_backup_id) {
            if millis == now_unix_ms {
                sequence = sequence.max(used + 1);
            }
        }
    }
    if sequence > MAX_SEQUENCE {
        return Err(BackupError::Io("too many backups in one millisecond".to_string()));
    }
    let id = format_backup_id(now_unix_ms, sequence);
    // A clock beyond 17 digits is broken; its snapshot could never be listed again.
    validate_backup_id(&id)?;
    Ok(id)
}

fn lock_writer() -> MutexGuard<'static, ()> {
    // The lock guards no data, so a panic in another thread leaves nothing to repair.
    WRITER.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Writes a snapshot of an already checked payload, without rotating.
fn write_backup(backup_dir: &Path, payload: &[u8], now_unix_ms: u64) -> Result<BackupEntry, BackupError> {
    fs::create_dir_all(backup_dir)?;
    let id = next_backup_id(backup_dir, now_unix_ms)?;
    write_atomic(backup_dir, &id, payload)?;
    Ok(BackupEntry { id, size_bytes: payload.len() as u64, created_unix_ms: now_unix_ms })
}

/// Removes temp files a crash left behind for documents accepted by `is_ours`.
fn remove_temp_files(dir: &Path, is_ours: impl Fn(&str) -> bool) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        if name.to_str().and_then(temp_target).is_some_and(&is_ours) && entry.file_type()?.is_file() {
            remove_if_present(&entry.path())?;
        }
    }
    Ok(())
}

/// The oldest of `backups` (newest first) beyond [`MAX_BACKUPS`]. `keep_id` is never among them.
fn beyond_limit(backups: Vec<BackupEntry>, keep_id: &str) -> impl Iterator<Item = BackupEntry> + '_ {
    backups.into_iter().filter(move |entry| entry.id != keep_id).skip(MAX_BACKUPS - 1)
}

/// Removes the oldest snapshots beyond [`MAX_BACKUPS`]. `newest_id` always stays: after the clock
/// was set back, the snapshot just written can carry the oldest timestamp.
fn rotate(backup_dir: &Path, newest_id: &str) -> Result<(), BackupError> {
    for entry in beyond_limit(list_backups(backup_dir)?, newest_id) {
        remove_if_present(&backup_dir.join(&entry.id))?;
    }
    remove_temp_files(backup_dir, |target| parse_backup_id(target).is_some())?;
    Ok(())
}

/// Passes the path and size of each snapshot beyond [`MAX_BACKUPS`] to `remove`. There are some
/// only if an earlier rotation failed or files were copied into the folder.
///
/// The newest snapshot that can be restored always stays, even behind damaged ones or ones from
/// the future (the clock was wrong). If none can be restored, nothing is removed.
pub(crate) fn prune_backups(
    backup_dir: &Path,
    now_unix_ms: u64,
    mut remove: impl FnMut(&Path, u64),
) -> Result<(), BackupError> {
    let _writer = lock_writer();
    let backups = list_backups(backup_dir)?;
    if backups.len() <= MAX_BACKUPS {
        return Ok(());
    }
    let is_usable = |entry: &&BackupEntry| {
        read_backup(backup_dir, &entry.id).is_ok_and(|bytes| check_payload(&bytes).is_ok())
    };
    let (past, future): (Vec<_>, Vec<_>) =
        backups.iter().partition(|entry| entry.created_unix_ms <= now_unix_ms);
    let Some(keep_id) = past.into_iter().chain(future).find(is_usable).map(|entry| entry.id.clone()) else {
        return Ok(());
    };
    for entry in beyond_limit(backups, &keep_id) {
        remove(&backup_dir.join(&entry.id), entry.size_bytes);
    }
    Ok(())
}

/// The snapshot or restore itself has succeeded by the time this runs, so a failed cleanup is
/// logged rather than returned. The next backup tries again.
fn log_cleanup(result: Result<(), BackupError>) {
    if let Err(e) = result {
        crate::log_warning("backup", "backup_cleanup_failed", format_args!("backup cleanup failed: {e}"));
    }
}

/// Normalized object keys (lowercased, `_` and `-` removed) that must never hold a non-empty
/// credential string inside a state snapshot.
const SENSITIVE_CREDENTIAL_KEYS: &[&str] = &[
    "apikey",
    "llmapikey",
    "githubtoken",
    "ghtoken",
    "accesstoken",
    "refreshtoken",
    "idtoken",
    "authtoken",
    "bearertoken",
    "clientsecret",
    "privatekey",
    "password",
    "passwd",
    "authorization",
    "proxyauthorization",
    "cookie",
    "setcookie",
    "sessiontoken",
    "secretkey",
    "signingkey",
    "webhooksecret",
];

pub(crate) fn is_sensitive_key(key: &str) -> bool {
    let normalized: String = key
        .chars()
        .filter(|c| *c != '_' && *c != '-')
        .flat_map(char::to_lowercase)
        .collect();
    SENSITIVE_CREDENTIAL_KEYS.contains(&normalized.as_str())
}

/// Returns `true` when any nested object contains a known credential key mapped to a non-empty
/// string value. Empty strings, nulls, and metadata names such as `apiKeyEnv` are allowed.
pub fn contains_sensitive_credential_field(value: &Value) -> bool {
    let mut stack = vec![value];
    while let Some(node) = stack.pop() {
        match node {
            Value::Object(map) => {
                for (key, val) in map {
                    if is_sensitive_key(key) && val.as_str().is_some_and(|s| !s.trim().is_empty()) {
                        return true;
                    }
                    stack.push(val);
                }
            }
            Value::Array(items) => stack.extend(items),
            _ => {}
        }
    }
    false
}

/// Ensures `backup_dir` exists and is a real directory (not a file, symlink, or junction), then
/// returns its normalized path for the system file manager.
#[cfg(desktop)]
pub fn prepare_backups_dir(backup_dir: &Path) -> Result<std::path::PathBuf, BackupError> {
    if !backup_dir.is_absolute() {
        return Err(BackupError::Io("invalid backup directory".to_string()));
    }
    if !check_backup_dir(backup_dir)? {
        fs::create_dir_all(backup_dir)?;
    }
    // Re-check after creation and normalize separators without introducing a Windows `\\?\` prefix.
    if !check_backup_dir(backup_dir)? {
        return Err(BackupError::Io("backup directory could not be created".to_string()));
    }
    Ok(backup_dir.components().collect())
}

/// Prepares `backup_dir` and hands it to `launch`. Tests pass a stub launcher so no window opens.
#[cfg(desktop)]
pub fn open_backups_dir_with(
    backup_dir: &Path,
    launch: impl FnOnce(&Path) -> std::io::Result<()>,
) -> Result<(), BackupError> {
    let dir = prepare_backups_dir(backup_dir)?;
    launch(&dir).map_err(BackupError::from)
}

/// Stores `payload` as a new snapshot and rotates out the oldest ones.
pub fn create_backup(
    backup_dir: &Path,
    payload: &[u8],
    now_unix_ms: u64,
) -> Result<BackupEntry, BackupError> {
    let parsed = parse_payload(payload)?;
    if contains_sensitive_credential_field(&parsed) {
        return Err(BackupError::SensitiveData);
    }
    let _writer = lock_writer();
    check_backup_dir(backup_dir)?;
    let entry = write_backup(backup_dir, payload, now_unix_ms)?;
    log_cleanup(rotate(backup_dir, &entry.id));
    Ok(entry)
}

/// Lists the snapshots, newest first. Links, folders, foreign names, and files that are empty or
/// too large to restore are left out; the content is only checked by a restore.
pub fn list_backups(backup_dir: &Path) -> Result<Vec<BackupEntry>, BackupError> {
    if !check_backup_dir(backup_dir)? {
        return Ok(Vec::new());
    }
    let mut found: Vec<(Stamp, BackupEntry)> = Vec::new();
    for entry in fs::read_dir(backup_dir)? {
        let entry = entry?;
        let Ok(id) = entry.file_name().into_string() else { continue };
        let Some(stamp) = parse_backup_id(&id) else { continue };
        // Does not follow links.
        let meta = match fs::symlink_metadata(entry.path()) {
            Ok(meta) => meta,
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(e) => return Err(e.into()),
        };
        if meta.is_file() && (1..=MAX_BACKUP_BYTES).contains(&meta.len()) {
            found.push((stamp, BackupEntry { id, size_bytes: meta.len(), created_unix_ms: stamp.0 }));
        }
    }
    // The id settles names that differ only in leading zeros.
    found.sort_by(|(a, x), (b, y)| (b, &y.id).cmp(&(a, &x.id)));
    Ok(found.into_iter().map(|(_, entry)| entry).collect())
}

/// Reads one snapshot. The content is returned as stored; [`restore_backup_atomic`] checks it.
pub fn read_backup(backup_dir: &Path, id: &str) -> Result<Vec<u8>, BackupError> {
    validate_backup_id(id)?;
    if !check_backup_dir(backup_dir)? {
        return Err(BackupError::NotFound);
    }
    read_limited(&backup_dir.join(id))?.ok_or(BackupError::NotFound)
}

/// Reads one snapshot as a document, applying the same content checks as a restore.
pub fn read_backup_document(backup_dir: &Path, id: &str) -> Result<Value, BackupError> {
    parse_payload(&read_backup(backup_dir, id)?)
}

/// Replaces `state_file` with a snapshot. The current state is backed up first, and that entry is
/// returned so the restore can be undone; `None` means there was no usable state to keep.
///
/// Any error leaves `state_file` as it was.
pub fn restore_backup_atomic(
    backup_dir: &Path,
    state_file: &Path,
    id: &str,
    now_unix_ms: u64,
) -> Result<Option<BackupEntry>, BackupError> {
    restore_backup_with(backup_dir, state_file, id, now_unix_ms, |bytes, _| Ok(bytes))
}

/// Like [`restore_backup_atomic`], but writes what `prepare` makes of the snapshot. It gets the
/// snapshot's bytes and the same document parsed, and an error from it ends the restore before
/// anything is written.
pub fn restore_backup_with(
    backup_dir: &Path,
    state_file: &Path,
    id: &str,
    now_unix_ms: u64,
    prepare: impl FnOnce(Vec<u8>, Value) -> Result<Vec<u8>, BackupError>,
) -> Result<Option<BackupEntry>, BackupError> {
    validate_backup_id(id)?;
    let (Some(state_dir), Some(state_name)) =
        (state_file.parent(), state_file.file_name().and_then(|name| name.to_str()))
    else {
        return Err(BackupError::Io("invalid state file path".to_string()));
    };

    let _writer = lock_writer();
    let bytes = read_backup(backup_dir, id)?;
    let document = parse_payload(&bytes)?;
    let restored = prepare(bytes, document)?;
    // Loading refuses a larger document, even if only the preparation made it so.
    check_size(restored.len() as u64)?;

    // A state that cannot be read, or is too large to back up, ends the restore here: it may be
    // intact, and replacing it could not be undone.
    let current = read_limited(state_file)?.filter(|bytes| check_payload(bytes).is_ok());
    let protective = match current {
        Some(bytes) => Some(write_backup(backup_dir, &bytes, now_unix_ms)?),
        None => None,
    };
    write_atomic(state_dir, state_name, &restored)?;

    // Rotation waits until the state is replaced, since it may remove the snapshot being restored.
    log_cleanup(rotate(backup_dir, protective.as_ref().map_or(id, |entry| &entry.id)));
    log_cleanup(remove_temp_files(state_dir, |target| target == state_name).map_err(io_error));
    Ok(protective)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use tempfile::TempDir;

    const T: u64 = 1_700_000_000_000;

    struct Fixture {
        root: TempDir,
        backups: PathBuf,
        state: PathBuf,
    }

    fn fixture() -> Fixture {
        let root = tempfile::tempdir().unwrap();
        let backups = root.path().join("backups");
        let state = root.path().join("state.json");
        Fixture { root, backups, state }
    }

    fn doc(n: u64) -> Vec<u8> {
        format!("{{\"n\":{n}}}").into_bytes()
    }

    fn ids(dir: &Path) -> Vec<String> {
        list_backups(dir).unwrap().into_iter().map(|e| e.id).collect()
    }

    fn file_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> =
            fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }

    fn plant(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
        fs::create_dir_all(dir).unwrap();
        let path = dir.join(name);
        fs::write(&path, bytes).unwrap();
        path
    }

    /// Creates a sparse file one byte over the limit.
    fn plant_oversized(path: &Path) {
        File::create(path).unwrap().set_len(MAX_BACKUP_BYTES + 1).unwrap();
    }

    /// Returns false where the platform refuses to create file links, as Windows does without
    /// developer mode or administrator rights.
    fn link_file(target: &Path, link: &Path) -> bool {
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(target, link).unwrap();
            true
        }
        #[cfg(windows)]
        {
            std::os::windows::fs::symlink_file(target, link).is_ok()
        }
    }

    /// Links a directory. Windows uses a junction, which needs no special rights.
    fn link_dir(target: &Path, link: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        {
            let made = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(link)
                .arg(target)
                .output()
                .unwrap();
            assert!(made.status.success());
        }
    }

    // --- ids ---

    #[test]
    fn accepts_generated_ids() {
        for id in [
            "state-backup-1700000000000.json",
            "state-backup-17000000000000000.json",
            "state-backup-1700000000000-1.json",
            "state-backup-1700000000000-9999.json",
        ] {
            assert_eq!(validate_backup_id(id), Ok(()), "{id}");
        }
    }

    #[track_caller]
    fn assert_invalid(ids: &[&str]) {
        let f = fixture();
        create_backup(&f.backups, &doc(1), T).unwrap();
        fs::write(&f.state, doc(2)).unwrap();
        for id in ids {
            assert_eq!(validate_backup_id(id), Err(BackupError::InvalidId), "{id:?}");
            assert_eq!(read_backup(&f.backups, id), Err(BackupError::InvalidId), "{id:?}");
            let restored = restore_backup_atomic(&f.backups, &f.state, id, T + 1);
            assert_eq!(restored, Err(BackupError::InvalidId), "{id:?}");
        }
        assert_eq!(fs::read(&f.state).unwrap(), doc(2));
        assert_eq!(ids_len(&f), 1);
    }

    fn ids_len(f: &Fixture) -> usize {
        ids(&f.backups).len()
    }

    #[test]
    fn rejects_path_traversal() {
        assert_invalid(&[
            "..",
            "../state.json",
            "..\\state.json",
            "../state-backup-1700000000000.json",
            "state-backup-../1700000000000.json",
            "state-backup-1700000000000/../../state.json",
        ]);
    }

    #[test]
    fn rejects_separators_and_absolute_paths() {
        assert_invalid(&[
            "a/b",
            "a\\b",
            "/state-backup-1700000000000.json",
            "./state-backup-1700000000000.json",
            "C:\\state-backup-1700000000000.json",
            "C:state-backup-1700000000000.json",
            "\\\\host\\share\\state-backup-1700000000000.json",
        ]);
    }

    #[test]
    fn rejects_nul_and_control_characters() {
        assert_invalid(&[
            "state-backup-1700000000000.json\0",
            "state-backup-1700000000000\0.json",
            "state-backup-1700000000000.json\n",
            "\tstate-backup-1700000000000.json",
            "state-backup-1700000000000\r.json",
        ]);
    }

    #[test]
    fn rejects_other_extensions_and_alternate_streams() {
        assert_invalid(&[
            "state-backup-1700000000000.json.json",
            "state-backup-1700000000000.json.exe",
            "state-backup-1700000000000.tmp",
            "state-backup-1700000000000",
            "state-backup-1700000000000.JSON",
            "state-backup-1700000000000.json:stream",
            "state-backup-1700000000000.json.",
            "state-backup-1700000000000.json ",
        ]);
    }

    #[test]
    fn rejects_empty_dotted_and_foreign_names() {
        assert_invalid(&[
            "",
            ".",
            ".json",
            ".state-backup-1700000000000.json",
            "state.json",
            "STATE-BACKUP-1700000000000.json",
            "xstate-backup-1700000000000.json",
        ]);
    }

    #[test]
    fn rejects_timestamps_of_the_wrong_shape() {
        assert_invalid(&[
            "state-backup-.json",
            "state-backup-170000000000.json",
            "state-backup-170000000000000000.json",
            "state-backup-+700000000000.json",
            "state-backup-17000000000x0.json",
            // Digits, but not ASCII ones.
            "state-backup-１７０００００００００００.json",
        ]);
    }

    #[test]
    fn rejects_sequences_of_the_wrong_shape() {
        assert_invalid(&[
            "state-backup-1700000000000-.json",
            "state-backup-1700000000000--1.json",
            "state-backup-1700000000000-+1.json",
            "state-backup-1700000000000-12345.json",
            "state-backup-1700000000000-1-2.json",
            "state-backup-1700000000000-a.json",
        ]);
    }

    // --- create ---

    #[test]
    fn creates_a_snapshot_and_its_directory() {
        let f = fixture();
        let nested = f.backups.join("nested");
        let entry = create_backup(&nested, &doc(1), T).unwrap();
        assert_eq!(entry.id, "state-backup-1700000000000.json");
        assert_eq!(entry.size_bytes, doc(1).len() as u64);
        assert_eq!(entry.created_unix_ms, T);
        assert_eq!(list_backups(&nested).unwrap(), [entry]);
        assert_eq!(file_names(&nested), ["state-backup-1700000000000.json"]);
    }

    #[test]
    fn keeps_the_payload_byte_for_byte() {
        let f = fixture();
        let payload = " {\"筆記\": \"星★\",\r\n \"n\": 1.50} \n".as_bytes();
        let entry = create_backup(&f.backups, payload, T).unwrap();
        assert_eq!(read_backup(&f.backups, &entry.id).unwrap(), payload);
    }

    #[test]
    fn small_clocks_are_padded_to_a_valid_id() {
        let f = fixture();
        let entry = create_backup(&f.backups, &doc(1), 0).unwrap();
        assert_eq!(entry.id, "state-backup-0000000000000.json");
        assert_eq!(list_backups(&f.backups).unwrap(), [entry]);
    }

    #[test]
    fn a_clock_that_does_not_fit_an_id_is_refused() {
        let f = fixture();
        assert_eq!(create_backup(&f.backups, &doc(1), u64::MAX), Err(BackupError::InvalidId));
        assert!(file_names(&f.backups).is_empty());
    }

    #[track_caller]
    fn assert_payload_refused(payload: &[u8], expected: BackupError) {
        let f = fixture();
        assert_eq!(create_backup(&f.backups, payload, T), Err(expected));
        assert!(!f.backups.exists());
    }

    #[test]
    fn refuses_an_empty_payload() {
        assert_payload_refused(b"", BackupError::InvalidJson);
        assert_payload_refused(b" \n", BackupError::InvalidJson);
    }

    #[test]
    fn refuses_truncated_or_malformed_json() {
        for payload in ["{", "{\"a\":1", "{\"a\":}", "{} trailing", "{}{}", "not json", "\u{feff}{}"] {
            assert_payload_refused(payload.as_bytes(), BackupError::InvalidJson);
        }
        assert_payload_refused(&[0; 32], BackupError::InvalidJson);
    }

    #[test]
    fn refuses_json_that_is_not_an_object() {
        for payload in ["[]", "null", "1", "true", "\"{}\"", "[{}]"] {
            assert_payload_refused(payload.as_bytes(), BackupError::InvalidJson);
        }
    }

    #[test]
    fn refuses_invalid_utf8() {
        assert_payload_refused(b"{\"a\":\"\xff\xfe\"}", BackupError::InvalidJson);
    }

    #[test]
    fn refuses_json_the_app_could_not_load() {
        let nested = format!("{{\"a\":{}{}}}", "[".repeat(500), "]".repeat(500));
        assert_payload_refused(nested.as_bytes(), BackupError::InvalidJson);
        assert_payload_refused(b"{\"a\":1e999}", BackupError::InvalidJson);
    }

    #[test]
    fn refuses_an_oversized_payload() {
        assert_payload_refused(&vec![b' '; MAX_BACKUP_BYTES as usize + 1], BackupError::TooLarge);
        assert_eq!(check_size(MAX_BACKUP_BYTES), Ok(()));
    }

    // --- sequence numbers ---

    #[test]
    fn snapshots_of_one_millisecond_are_numbered() {
        let f = fixture();
        for n in 0..3 {
            create_backup(&f.backups, &doc(n), T).unwrap();
        }
        assert_eq!(
            ids(&f.backups),
            [
                "state-backup-1700000000000-2.json",
                "state-backup-1700000000000-1.json",
                "state-backup-1700000000000.json",
            ]
        );
        assert_eq!(read_backup(&f.backups, "state-backup-1700000000000.json").unwrap(), doc(0));
    }

    #[test]
    fn rotation_within_one_millisecond_keeps_the_latest() {
        let f = fixture();
        // Past -9, so that ordering the numbers as text would show.
        for n in 0..13 {
            let entry = create_backup(&f.backups, &doc(n), T).unwrap();
            assert_eq!(ids(&f.backups).first(), Some(&entry.id));
        }
        let kept: Vec<_> = ids(&f.backups).iter().map(|id| read_backup(&f.backups, id).unwrap()).collect();
        assert_eq!(kept, [doc(12), doc(11), doc(10), doc(9), doc(8)]);
    }

    #[test]
    fn running_out_of_sequence_numbers_is_an_error() {
        let f = fixture();
        plant(&f.backups, "state-backup-1700000000000-998.json", &doc(1));
        let last = create_backup(&f.backups, &doc(2), T).unwrap();
        assert_eq!(last.id, "state-backup-1700000000000-999.json");
        assert!(matches!(create_backup(&f.backups, &doc(3), T), Err(BackupError::Io(_))));
        assert_eq!(read_backup(&f.backups, &last.id).unwrap(), doc(2));
        assert!(create_backup(&f.backups, &doc(3), T + 1).is_ok());
    }

    #[test]
    fn a_folder_with_a_backup_name_is_not_replaced() {
        let f = fixture();
        let folder = f.backups.join("state-backup-1700000000000.json");
        fs::create_dir_all(&folder).unwrap();
        let entry = create_backup(&f.backups, &doc(1), T).unwrap();
        assert_eq!(entry.id, "state-backup-1700000000000-1.json");
        assert_eq!(ids(&f.backups), [entry.id]);
        assert!(folder.is_dir());
        let read = read_backup(&f.backups, "state-backup-1700000000000.json");
        assert!(matches!(read, Err(BackupError::Io(_))));
    }

    #[test]
    fn concurrent_backups_never_share_a_name() {
        let f = fixture();
        let mut made: Vec<String> = std::thread::scope(|scope| {
            let threads: Vec<_> = (0..8)
                .map(|n| {
                    let dir = &f.backups;
                    scope.spawn(move || create_backup(dir, &doc(n), T).unwrap().id)
                })
                .collect();
            threads.into_iter().map(|t| t.join().unwrap()).collect()
        });
        made.sort();
        made.dedup();
        assert_eq!(made.len(), 8);
        assert_eq!(ids_len(&f), MAX_BACKUPS);
    }

    // --- rotation and listing ---

    #[test]
    fn keeps_only_the_newest_backups() {
        let f = fixture();
        for n in 0..8 {
            create_backup(&f.backups, &doc(n), T + n).unwrap();
        }
        let times: Vec<u64> = list_backups(&f.backups).unwrap().iter().map(|e| e.created_unix_ms).collect();
        assert_eq!(times, [T + 7, T + 6, T + 5, T + 4, T + 3]);
        assert_eq!(file_names(&f.backups).len(), MAX_BACKUPS);
    }

    #[test]
    fn a_backup_made_after_the_clock_was_set_back_survives() {
        let f = fixture();
        for n in 0..5 {
            create_backup(&f.backups, &doc(n), T + n).unwrap();
        }
        let entry = create_backup(&f.backups, &doc(9), T - 1000).unwrap();
        assert_eq!(read_backup(&f.backups, &entry.id).unwrap(), doc(9));
        let times: Vec<u64> = list_backups(&f.backups).unwrap().iter().map(|e| e.created_unix_ms).collect();
        assert_eq!(times, [T + 4, T + 3, T + 2, T + 1, T - 1000]);
    }

    #[test]
    fn listing_follows_names_not_modification_times() {
        let f = fixture();
        // Written newest first, and with timestamps of different lengths.
        for name in [
            "state-backup-17000000000000.json",
            "state-backup-1700000000000-10.json",
            "state-backup-1700000000000-9.json",
            "state-backup-1700000000000.json",
            "state-backup-0001699999999999.json",
        ] {
            plant(&f.backups, name, &doc(1));
        }
        assert_eq!(
            ids(&f.backups),
            [
                "state-backup-17000000000000.json",
                "state-backup-1700000000000-10.json",
                "state-backup-1700000000000-9.json",
                "state-backup-1700000000000.json",
                "state-backup-0001699999999999.json",
            ]
        );
    }

    #[test]
    fn a_missing_directory_lists_nothing_and_is_not_created() {
        let f = fixture();
        assert_eq!(list_backups(&f.backups), Ok(vec![]));
        let read = read_backup(&f.backups, "state-backup-1700000000000.json");
        assert_eq!(read, Err(BackupError::NotFound));
        assert!(!f.backups.exists());
    }

    #[test]
    fn a_file_in_place_of_the_directory_is_an_error() {
        let f = fixture();
        fs::write(&f.backups, b"x").unwrap();
        assert!(matches!(list_backups(&f.backups), Err(BackupError::Io(_))));
        assert!(matches!(create_backup(&f.backups, &doc(1), T), Err(BackupError::Io(_))));
        assert_eq!(fs::read(&f.backups).unwrap(), b"x");
    }

    #[test]
    fn foreign_files_are_neither_listed_nor_removed() {
        let f = fixture();
        let foreign = [
            "state.json",
            "notes.txt",
            "state-backup-1.json",
            "state-backup-1600000000000.json.bak",
            "my-state-backup-1600000000000.json",
            ".hidden.tmp",
            "report.tmp",
            ".state.json.1.tmp",
            ".state-backup-1600000000000.json.x.tmp",
        ];
        for name in foreign {
            plant(&f.backups, name, b"mine");
        }
        for n in 0..7 {
            create_backup(&f.backups, &doc(n), T + n).unwrap();
        }
        assert_eq!(ids_len(&f), MAX_BACKUPS);
        for name in foreign {
            assert_eq!(fs::read(f.backups.join(name)).unwrap(), b"mine", "{name}");
        }
    }

    #[test]
    fn unrestorable_files_do_not_push_out_good_backups() {
        let f = fixture();
        for n in 0..4 {
            create_backup(&f.backups, &doc(n), T + n).unwrap();
        }
        let empty = plant(&f.backups, "state-backup-1700000001000.json", b"");
        let oversized = f.backups.join("state-backup-1700000001001.json");
        plant_oversized(&oversized);
        create_backup(&f.backups, &doc(4), T + 4).unwrap();
        assert_eq!(ids_len(&f), MAX_BACKUPS);
        assert!(f.backups.join("state-backup-1700000000000.json").exists());
        assert!(empty.exists() && oversized.exists());
    }

    #[test]
    fn temp_files_left_by_a_crash_are_removed() {
        let f = fixture();
        let own = format!(".state-backup-1700000000000.json.{}.tmp", std::process::id());
        plant(&f.backups, &own, b"partial");
        plant(&f.backups, ".state-backup-1600000000000-3.json.42.tmp", b"partial");
        let entry = create_backup(&f.backups, &doc(1), T).unwrap();
        assert_eq!(file_names(&f.backups), [entry.id]);
    }

    // --- read ---

    #[test]
    fn reading_an_unknown_backup_is_not_found() {
        let f = fixture();
        create_backup(&f.backups, &doc(1), T).unwrap();
        let read = read_backup(&f.backups, "state-backup-1700000000001.json");
        assert_eq!(read, Err(BackupError::NotFound));
    }

    #[test]
    fn an_oversized_backup_is_neither_read_nor_restored() {
        let f = fixture();
        let id = "state-backup-1700000000000.json";
        fs::create_dir_all(&f.backups).unwrap();
        plant_oversized(&f.backups.join(id));
        fs::write(&f.state, doc(1)).unwrap();
        assert_eq!(read_backup(&f.backups, id), Err(BackupError::TooLarge));
        let restored = restore_backup_atomic(&f.backups, &f.state, id, T + 1);
        assert_eq!(restored, Err(BackupError::TooLarge));
        assert_eq!(fs::read(&f.state).unwrap(), doc(1));
    }

    // --- restore ---

    #[test]
    fn restore_replaces_the_state_and_backs_up_the_current_one() {
        let f = fixture();
        let old = create_backup(&f.backups, &doc(1), T).unwrap();
        fs::write(&f.state, doc(2)).unwrap();
        let protective = restore_backup_atomic(&f.backups, &f.state, &old.id, T + 1).unwrap().unwrap();
        assert_eq!(fs::read(&f.state).unwrap(), doc(1));
        assert_eq!(protective.created_unix_ms, T + 1);
        assert_eq!(read_backup(&f.backups, &protective.id).unwrap(), doc(2));
        assert_eq!(file_names(f.root.path()), ["backups", "state.json"]);
    }

    #[test]
    fn a_restore_can_be_undone() {
        let f = fixture();
        let old = create_backup(&f.backups, &doc(1), T).unwrap();
        fs::write(&f.state, doc(2)).unwrap();
        // The same millisecond throughout.
        let undo = restore_backup_atomic(&f.backups, &f.state, &old.id, T).unwrap().unwrap();
        let redo = restore_backup_atomic(&f.backups, &f.state, &undo.id, T).unwrap().unwrap();
        assert_eq!(fs::read(&f.state).unwrap(), doc(2));
        assert_eq!(read_backup(&f.backups, &redo.id).unwrap(), doc(1));
    }

    #[test]
    fn restore_creates_a_missing_state_file() {
        let f = fixture();
        let old = create_backup(&f.backups, &doc(1), T).unwrap();
        let state = f.root.path().join("fresh").join("state.json");
        assert_eq!(restore_backup_atomic(&f.backups, &state, &old.id, T + 1), Ok(None));
        assert_eq!(fs::read(&state).unwrap(), doc(1));
        assert_eq!(ids(&f.backups), [old.id]);
    }

    #[test]
    fn restore_repairs_a_corrupt_state_without_backing_it_up() {
        for corrupt in [&b"{\"n\":"[..], b"", b"[]"] {
            let f = fixture();
            let old = create_backup(&f.backups, &doc(1), T).unwrap();
            fs::write(&f.state, corrupt).unwrap();
            assert_eq!(restore_backup_atomic(&f.backups, &f.state, &old.id, T + 1), Ok(None));
            assert_eq!(fs::read(&f.state).unwrap(), doc(1));
            assert_eq!(ids(&f.backups), [old.id]);
        }
    }

    #[test]
    fn a_damaged_backup_leaves_the_state_alone() {
        let f = fixture();
        let id = "state-backup-1700000000000.json";
        fs::write(&f.state, doc(2)).unwrap();
        for damaged in [&b"{\"n\":1"[..], b"", b"[1]", b"{\"n\":\"\xff\"}"] {
            plant(&f.backups, id, damaged);
            let restored = restore_backup_atomic(&f.backups, &f.state, id, T + 1);
            assert_eq!(restored, Err(BackupError::InvalidJson));
            assert_eq!(fs::read(&f.state).unwrap(), doc(2));
            assert_eq!(file_names(&f.backups), [id]);
        }
    }

    #[test]
    fn restoring_an_unknown_backup_leaves_the_state_alone() {
        let f = fixture();
        fs::write(&f.state, doc(2)).unwrap();
        let id = "state-backup-1700000000000.json";
        let restored = restore_backup_atomic(&f.backups, &f.state, id, T);
        assert_eq!(restored, Err(BackupError::NotFound));
        assert_eq!(fs::read(&f.state).unwrap(), doc(2));
        assert!(!f.backups.exists());
    }

    #[test]
    fn the_oldest_backup_can_be_restored_from_a_full_directory() {
        let f = fixture();
        for n in 0..5 {
            create_backup(&f.backups, &doc(n), T + n).unwrap();
        }
        fs::write(&f.state, doc(9)).unwrap();
        let oldest = ids(&f.backups).pop().unwrap();
        let protective = restore_backup_atomic(&f.backups, &f.state, &oldest, T + 9).unwrap().unwrap();
        assert_eq!(fs::read(&f.state).unwrap(), doc(0));
        assert_eq!(ids_len(&f), MAX_BACKUPS);
        assert_eq!(ids(&f.backups).first(), Some(&protective.id));
    }

    #[test]
    fn a_state_that_cannot_be_backed_up_is_not_replaced() {
        let f = fixture();
        let old = create_backup(&f.backups, &doc(1), T).unwrap();
        plant_oversized(&f.state);
        let restored = restore_backup_atomic(&f.backups, &f.state, &old.id, T + 1);
        assert_eq!(restored, Err(BackupError::TooLarge));
        assert_eq!(fs::metadata(&f.state).unwrap().len(), MAX_BACKUP_BYTES + 1);

        fs::remove_file(&f.state).unwrap();
        fs::create_dir(&f.state).unwrap();
        let restored = restore_backup_atomic(&f.backups, &f.state, &old.id, T + 1);
        assert!(matches!(restored, Err(BackupError::Io(_))));
        assert!(f.state.is_dir());
    }

    #[test]
    fn a_failed_protective_backup_stops_the_restore() {
        let f = fixture();
        let old = create_backup(&f.backups, &doc(1), T).unwrap();
        fs::write(&f.state, doc(2)).unwrap();
        plant(&f.backups, "state-backup-1700000000001-999.json", &doc(3));
        let restored = restore_backup_atomic(&f.backups, &f.state, &old.id, T + 1);
        assert!(matches!(restored, Err(BackupError::Io(_))));
        assert_eq!(fs::read(&f.state).unwrap(), doc(2));
    }

    #[test]
    fn restore_removes_temp_files_of_both_directories() {
        let f = fixture();
        let old = create_backup(&f.backups, &doc(1), T).unwrap();
        plant(&f.backups, ".state-backup-1600000000000.json.42.tmp", b"partial");
        plant(f.root.path(), ".state.json.42.tmp", b"partial");
        plant(f.root.path(), ".window-state.json.42.tmp", b"other");
        restore_backup_atomic(&f.backups, &f.state, &old.id, T + 1).unwrap();
        assert_eq!(file_names(&f.backups), [old.id]);
        assert_eq!(file_names(f.root.path()), [".window-state.json.42.tmp", "backups", "state.json"]);
    }

    #[test]
    fn a_state_path_without_a_file_name_is_refused() {
        let f = fixture();
        let old = create_backup(&f.backups, &doc(1), T).unwrap();
        for path in [Path::new(""), Path::new("/"), &f.root.path().join("..")] {
            let restored = restore_backup_atomic(&f.backups, path, &old.id, T);
            assert!(matches!(restored, Err(BackupError::Io(_))));
        }
    }

    // --- links ---

    #[test]
    fn a_linked_backup_directory_is_refused() {
        let f = fixture();
        let real = f.root.path().join("real");
        let entry = create_backup(&real, &doc(1), T).unwrap();
        link_dir(&real, &f.backups);
        fs::write(&f.state, doc(2)).unwrap();
        let refused = BackupError::SymlinkRejected;
        assert_eq!(list_backups(&f.backups), Err(refused.clone()));
        assert_eq!(read_backup(&f.backups, &entry.id), Err(refused.clone()));
        assert_eq!(create_backup(&f.backups, &doc(3), T + 1), Err(refused.clone()));
        assert_eq!(restore_backup_atomic(&f.backups, &f.state, &entry.id, T + 1), Err(refused));
        assert_eq!(file_names(&real), [entry.id]);
        assert_eq!(fs::read(&f.state).unwrap(), doc(2));
    }

    #[test]
    fn a_directory_link_with_a_backup_name_is_never_followed() {
        let f = fixture();
        let outside = f.root.path().join("outside");
        plant(&outside, "keep.txt", b"keep");
        fs::create_dir_all(&f.backups).unwrap();
        let id = "state-backup-1700000000000.json";
        link_dir(&outside, &f.backups.join(id));
        assert_eq!(ids_len(&f), 0);
        assert_eq!(read_backup(&f.backups, id), Err(BackupError::SymlinkRejected));
        for n in 0..7 {
            create_backup(&f.backups, &doc(n), T + n).unwrap();
        }
        assert_eq!(ids_len(&f), MAX_BACKUPS);
        assert!(fs::symlink_metadata(f.backups.join(id)).is_ok());
        assert_eq!(fs::read(outside.join("keep.txt")).unwrap(), b"keep");
    }

    #[test]
    fn a_file_link_with_a_backup_name_is_never_followed() {
        let f = fixture();
        fs::create_dir_all(&f.backups).unwrap();
        let secret = plant(f.root.path(), "secret.json", &doc(7));
        fs::write(&f.state, doc(2)).unwrap();
        let id = "state-backup-1700000000000.json";
        if !link_file(&secret, &f.backups.join(id)) {
            return;
        }
        assert_eq!(ids_len(&f), 0);
        assert_eq!(read_backup(&f.backups, id), Err(BackupError::SymlinkRejected));
        let restored = restore_backup_atomic(&f.backups, &f.state, id, T + 1);
        assert_eq!(restored, Err(BackupError::SymlinkRejected));
        assert_eq!(fs::read(&f.state).unwrap(), doc(2));
        assert_eq!(fs::read(&secret).unwrap(), doc(7));
    }

    #[test]
    fn a_linked_state_file_is_refused() {
        let f = fixture();
        let old = create_backup(&f.backups, &doc(1), T).unwrap();
        let outside = f.root.path().join("outside");
        fs::create_dir(&outside).unwrap();
        // A directory link, so the check also runs on Windows without extra rights.
        link_dir(&outside, &f.state);
        let restored = restore_backup_atomic(&f.backups, &f.state, &old.id, T + 1);
        assert_eq!(restored, Err(BackupError::SymlinkRejected));
        assert!(fs::symlink_metadata(&f.state).unwrap().file_type().is_symlink());
        assert_eq!(ids(&f.backups), [old.id]);
    }

    #[test]
    fn a_link_planted_at_the_temp_path_is_not_written_through() {
        let f = fixture();
        fs::create_dir_all(&f.backups).unwrap();
        let victim = plant(f.root.path(), "victim.txt", b"keep");
        let tmp = f.backups.join(format!(".state-backup-{T}.json.{}.tmp", std::process::id()));
        if !link_file(&victim, &tmp) {
            return;
        }
        let entry = create_backup(&f.backups, &doc(1), T).unwrap();
        assert_eq!(fs::read(&victim).unwrap(), b"keep");
        assert_eq!(file_names(&f.backups), [entry.id]);
    }

    // --- errors and contract ---

    #[test]
    fn errors_reveal_neither_paths_nor_content() {
        let f = fixture();
        fs::write(&f.backups, b"x").unwrap();
        let user_dir = f.root.path().file_name().unwrap().to_str().unwrap().to_string();
        let errors = [
            create_backup(&f.backups, b"{\"token\":\"hunter2\"}", T).unwrap_err(),
            create_backup(&f.backups, b"{\"token\":hunter2}", T).unwrap_err(),
            read_backup(&f.backups, "../hunter2").unwrap_err(),
            std::io::Error::other(format!("{user_dir} hunter2")).into(),
        ];
        for error in errors {
            let text = format!("{error} {error:?}");
            assert!(!text.contains("hunter2") && !text.contains(&user_dir), "{text}");
        }
    }

    #[test]
    fn entries_serialize_in_camel_case() {
        let entry = BackupEntry { id: "x".to_string(), size_bytes: 1, created_unix_ms: 2 };
        let expected = serde_json::json!({ "id": "x", "sizeBytes": 1, "createdUnixMs": 2 });
        assert_eq!(serde_json::to_value(entry).unwrap(), expected);
    }

    #[test]
    fn the_size_limit_matches_storage() {
        assert_eq!(MAX_BACKUP_BYTES, crate::storage::MAX_DOCUMENT_BYTES as u64);
    }

    // --- sensitive credential guard & open backups dir ---

    #[test]
    fn refuses_sensitive_credential_fields_without_echoing_them() {
        for payload in [
            r#"{"githubToken":"ghp_secret123"}"#,
            r#"{"nested":{"api_key":"sk-secret123"}}"#,
            r#"{"items":[{"Authorization":"Bearer abc"}]}"#,
            r#"{"config":{"client-secret":"shh"}}"#,
            r#"{"password":"hunter2"}"#,
            r#"{"privateKey":"-----BEGIN KEY-----"}"#,
        ] {
            let f = fixture();
            let err = create_backup(&f.backups, payload.as_bytes(), T).unwrap_err();
            assert_eq!(err, BackupError::SensitiveData, "{payload}");
            assert_eq!(err.code(), "backup_sensitive_data");
            assert!(!err.to_string().contains("secret123"));
            assert!(!err.to_string().contains("hunter2"));
            assert!(!f.backups.exists());
        }
    }

    #[test]
    fn allows_empty_sensitive_fields_and_env_var_names() {
        for payload in [
            r#"{"apiKey":"","password":null,"githubToken":"   "}"#,
            r#"{"llm":{"apiKeyEnv":"OPENAI_API_KEY","maxTokens":1024}}"#,
            r#"{"notes":"discussed apiKey rotation in README"}"#,
        ] {
            let f = fixture();
            assert!(create_backup(&f.backups, payload.as_bytes(), T).is_ok(), "{payload}");
        }
    }

    #[cfg(desktop)]
    #[test]
    fn prepare_and_open_backups_dir_creates_folder_and_refuses_links() {
        let f = fixture();
        let opened = std::cell::RefCell::new(Vec::new());
        open_backups_dir_with(&f.backups, |path| {
            opened.borrow_mut().push(path.to_path_buf());
            Ok(())
        })
        .unwrap();
        assert!(f.backups.is_dir());
        assert_eq!(opened.into_inner(), [f.backups.components().collect::<PathBuf>()]);

        let linked = fixture();
        let outside = linked.root.path().join("outside");
        fs::create_dir(&outside).unwrap();
        link_dir(&outside, &linked.backups);
        let err = open_backups_dir_with(&linked.backups, |_| panic!("must not open")).unwrap_err();
        assert_eq!(err, BackupError::SymlinkRejected);

        let as_file = fixture();
        fs::write(&as_file.backups, b"not a dir").unwrap();
        let err = open_backups_dir_with(&as_file.backups, |_| panic!("must not open")).unwrap_err();
        assert!(matches!(err, BackupError::Io(_)));
    }
}
