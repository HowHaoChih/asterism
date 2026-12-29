//! Native `StoragePort`: structured JSON documents under the OS app data directory.
//!
//! Layout (`<app_data_dir>/`):
//! - `state.json`            — the persisted `AsterismState`
//! - `state.corrupt.json`    — the last unreadable `state.json`, kept for manual recovery
//! - `backups/`              — rotating snapshots of `state.json` (see [`crate::backup`])
//! - `cache/<fnv64>.json`    — one `{ key, entry }` document per HTTP cache key
//!
//! The cache is bounded by entry count, total size and entry size ([`CacheLimits`]); the least
//! recently used entries go first. A file's modification time records its last use, so the
//! order survives restarts without a separate index file.
//!
//! Every write goes to a sibling temp file, is fsynced, then atomically renamed over the
//! target, so a crash never leaves a half-written document. A process-wide mutex serialises
//! writers. Pure Rust, no C/SQLite toolchain needed on Windows.
//!
//! A save first snapshots the state it replaces when the last snapshot is a day old, or when the
//! new state is less than half the size. A restore gets a higher revision than any state seen in
//! this session, so a webview that still holds older data runs into a conflict instead of saving
//! over it.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;

use crate::backup::{self, BackupEntry, BackupError};
use crate::compaction::{self, StorageCompactionReport};

pub(crate) const STATE_FILE: &str = "state.json";
pub(crate) const WINDOW_STATE_FILE: &str = "window-state.json";
const CORRUPT_STATE_FILE: &str = "state.corrupt.json";
pub(crate) const CACHE_DIR: &str = "cache";
pub(crate) const BACKUP_DIR: &str = "backups";
/// A save snapshots the previous state when the newest snapshot is at least this old.
const AUTO_BACKUP_INTERVAL_MS: u64 = 24 * 60 * 60 * 1000;
/// A save that drops most of the state only waits this long, so that switching back and forth
/// between a large and a small state cannot rotate out all older snapshots at once.
const SHRINK_BACKUP_INTERVAL_MS: u64 = 60 * 1000;
/// Smaller states are not worth protecting from shrinking.
const SHRINK_MIN_BYTES: u64 = 4096;
/// Largest integer the webview can count with exactly (`Number.MAX_SAFE_INTEGER`).
const MAX_REVISION: u64 = (1 << 53) - 1;
/// Envelope marker written by the webview storage port (mirrors `STATE_ENVELOPE_VERSION`).
pub const STATE_ENVELOPE_VERSION: i64 = 1;
/// Key holding the envelope marker inside a stored state document.
pub const STATE_ENVELOPE_KEY: &str = "__asterismEnvelope";
/// Hard cap on a single document to keep a runaway webview from filling the disk.
pub const MAX_DOCUMENT_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_CACHE_KEY_LEN: usize = 4096;
/// Largest number of cached responses kept on disk.
pub const MAX_CACHE_ENTRIES: usize = 2_000;
/// Largest total size of the cached responses.
pub const MAX_CACHE_TOTAL_BYTES: u64 = 128 * 1024 * 1024;
/// Largest single cached response; core itself caches at most 256 Ki characters of body.
pub const MAX_CACHE_ENTRY_BYTES: usize = 4 * 1024 * 1024;
/// A cache hit rewrites the file's modification time at most this often.
const CACHE_TOUCH_INTERVAL_MS: u64 = 60_000;
/// Temp files older than this were left by a crash; younger ones may still be in use.
pub(crate) const STALE_TEMP_AGE: Duration = Duration::from_secs(60 * 60);
/// Prefix of the error string returned when a checked save finds a newer stored revision.
/// The webview maps it to a machine-readable `storage_conflict` code.
pub const STORAGE_CONFLICT_PREFIX: &str = "storage_conflict";

/// Disk budget of the HTTP cache.
#[derive(Debug, Clone, Copy)]
pub struct CacheLimits {
    pub max_entries: usize,
    pub max_total_bytes: u64,
    pub max_entry_bytes: usize,
}

impl Default for CacheLimits {
    fn default() -> Self {
        Self {
            max_entries: MAX_CACHE_ENTRIES,
            max_total_bytes: MAX_CACHE_TOTAL_BYTES,
            max_entry_bytes: MAX_CACHE_ENTRY_BYTES,
        }
    }
}

pub struct JsonStore {
    root: PathBuf,
    limits: CacheLimits,
    /// Serialises writers and guards the cache bookkeeping.
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    /// Read from disk on first use, then kept in sync.
    cache: Option<CacheIndex>,
    swept_state_temps: bool,
    /// Highest revision and save time read or written so far. The webview may still hold them
    /// after `state.json` was damaged or deleted.
    seen: Version,
}

#[derive(Debug, Clone, Copy, Default)]
struct Version {
    revision: u64,
    saved_at: u64,
}

impl Inner {
    fn observe(&mut self, doc: &Value) {
        // Not `unwrap_state`, which copies the whole state.
        if !is_envelope(doc) {
            return;
        }
        self.seen.revision = self.seen.revision.max(as_u64(doc.get("revision")));
        self.seen.saved_at = self.seen.saved_at.max(as_u64(doc.get("savedAt")));
    }
}

/// Result of a restore.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoredState {
    /// Snapshot of the replaced state, which undoes the restore. `None` if there was none.
    pub undo: Option<BackupEntry>,
    /// Revision given to the restored state.
    pub revision: u64,
}

/// Size and condition of the stored files. Holds only numbers and flags, no path, file name or
/// content, so it can be pasted into a public issue.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageHealthReport {
    pub state_exists: bool,
    pub state_bytes: u64,
    /// Revision of the saved state. `None` until the state was read or saved in this session, and
    /// for a state without one.
    pub state_revision: Option<u64>,
    /// An unreadable state was set aside earlier. The current state may be fine.
    pub has_corrupt_state: bool,
    /// Snapshots that can be listed for a restore, and their size.
    pub backup_count: usize,
    pub backup_total_bytes: u64,
    pub max_backups: usize,
    pub cache_entry_count: usize,
    pub cache_total_bytes: u64,
    pub cache_max_entries: usize,
    pub cache_max_bytes: u64,
    /// Temp files of interrupted writes. The window geometry is written without the store lock, so
    /// a write of it that is still running counts for a moment.
    pub temp_file_count: usize,
}

/// Size of a regular file, `None` when there is none. Links are not followed and count as none.
fn regular_file_size(path: &Path) -> std::io::Result<Option<u64>> {
    match fs::symlink_metadata(path) {
        Ok(meta) => Ok(meta.is_file().then_some(meta.len())),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Calls `visit` with the name and size of each regular file in `dir`. A missing folder has none,
/// and links in it are skipped.
fn visit_files(dir: &Path, mut visit: impl FnMut(&str, u64)) -> std::io::Result<()> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    for entry in entries {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else { continue };
        // Does not follow links. A file that vanished in the meantime does not count.
        match entry.metadata() {
            Ok(meta) if meta.is_file() => visit(&name, meta.len()),
            Ok(_) => {}
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

/// Whether `path` itself is a folder, not a link to one.
pub(crate) fn is_plain_dir(path: &Path) -> std::io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) => Ok(meta.is_dir()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

/// Measures the files under `root` without changing any. Links inside `root` are never followed;
/// `root` itself may be one, since the OS or the user chose where it is.
///
/// A missing file or folder counts as empty. One that cannot be read is an error, because zeros
/// would look like an empty store.
pub fn storage_health(root: &Path, limits: &CacheLimits) -> Result<StorageHealthReport, BackupError> {
    let mut report = StorageHealthReport {
        max_backups: backup::MAX_BACKUPS,
        cache_max_entries: limits.max_entries,
        cache_max_bytes: limits.max_total_bytes,
        ..StorageHealthReport::default()
    };
    let state = regular_file_size(&root.join(STATE_FILE))?;
    report.state_exists = state.is_some();
    report.state_bytes = state.unwrap_or(0);
    report.has_corrupt_state = regular_file_size(&root.join(CORRUPT_STATE_FILE))?.is_some();

    let mut temps = 0;
    visit_files(root, |name, _| {
        let target = temp_target(name);
        temps += usize::from(target.is_some_and(|t| [STATE_FILE, WINDOW_STATE_FILE].contains(&t)));
    })?;

    let backup_dir = root.join(BACKUP_DIR);
    if is_plain_dir(&backup_dir)? {
        for entry in backup::list_backups(&backup_dir)? {
            report.backup_count += 1;
            report.backup_total_bytes = report.backup_total_bytes.saturating_add(entry.size_bytes);
        }
        visit_files(&backup_dir, |name, _| {
            let target = temp_target(name);
            temps += usize::from(target.is_some_and(|t| backup::validate_backup_id(t).is_ok()));
        })?;
    }

    let cache_dir = root.join(CACHE_DIR);
    if is_plain_dir(&cache_dir)? {
        visit_files(&cache_dir, |name, size| {
            if is_cache_file_name(name) {
                report.cache_entry_count += 1;
                report.cache_total_bytes = report.cache_total_bytes.saturating_add(size);
            } else if temp_target(name).is_some_and(is_cache_file_name) {
                temps += 1;
            }
        })?;
    }
    report.temp_file_count = temps;
    Ok(report)
}

struct CachedFile {
    size: u64,
    /// Orders entries by last use: milliseconds since the epoch, strictly increasing.
    used: u64,
    /// The last use recorded in the file's modification time.
    persisted: u64,
}

#[derive(Default)]
pub(crate) struct CacheIndex {
    files: HashMap<String, CachedFile>,
    total_bytes: u64,
    last_tick: u64,
}

impl CacheIndex {
    /// Lists the cache directory and removes temp files left by a crash. Files that do not
    /// look like cache documents are neither counted nor deleted.
    fn load(dir: &Path) -> std::io::Result<Self> {
        let mut index = Self::default();
        let entries = match fs::read_dir(dir) {
            Ok(entries) => entries,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(index),
            Err(e) => return Err(e),
        };
        for entry in entries {
            let entry = entry?;
            let Ok(name) = entry.file_name().into_string() else { continue };
            // A file that vanished in the meantime needs no bookkeeping.
            let Ok(meta) = entry.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            if is_cache_file_name(&name) {
                // A date in the future (the clock was wrong) says nothing about the last use, so
                // the entry counts as the oldest. Clamping it to now would make it look like the
                // newest one again after every restart.
                let modified = meta.modified().map(epoch_ms).unwrap_or(0);
                let used = if modified > now_ms() { 0 } else { modified };
                index.insert(name, meta.len(), used);
            } else if temp_target(&name).is_some_and(is_cache_file_name) {
                remove_stale_temp(&entry.path(), &meta);
            }
        }
        // The first use after loading must rank above files written in this same millisecond.
        index.last_tick = now_ms();
        Ok(index)
    }

    fn insert(&mut self, name: String, size: u64, used: u64) {
        self.remove(&name);
        self.total_bytes = self.total_bytes.saturating_add(size);
        self.files.insert(name, CachedFile { size, used, persisted: used });
    }

    /// Milliseconds since the epoch; 0 when it is unknown.
    pub(crate) fn last_used(&self, name: &str) -> Option<u64> {
        self.files.get(name).map(|file| file.used)
    }

    pub(crate) fn remove(&mut self, name: &str) {
        if let Some(old) = self.files.remove(name) {
            self.total_bytes = self.total_bytes.saturating_sub(old.size);
        }
    }

    fn next_tick(&mut self) -> u64 {
        self.last_tick = now_ms().max(self.last_tick.saturating_add(1));
        self.last_tick
    }

    /// Deletes the least recently used files until `name` fits with `size` bytes. Frees 10%
    /// extra so that a full cache does not evict on every single write.
    fn make_room(&mut self, dir: &Path, name: &str, size: u64, limits: &CacheLimits) {
        let replaced = self.files.get(name).map(|f| f.size);
        let mut count = self.files.len() + usize::from(replaced.is_none());
        let mut total = self.total_bytes.saturating_sub(replaced.unwrap_or(0)).saturating_add(size);
        if count <= limits.max_entries && total <= limits.max_total_bytes {
            return;
        }
        let target_count = limits.max_entries - limits.max_entries / 10;
        let target_total = limits.max_total_bytes - limits.max_total_bytes / 10;
        let mut victims: Vec<(u64, String)> = self
            .files
            .iter()
            .filter(|(n, _)| n.as_str() != name)
            .map(|(n, f)| (f.used, n.clone()))
            .collect();
        victims.sort_unstable();
        for (_, victim) in victims {
            if count <= target_count && total <= target_total {
                break;
            }
            // A file that cannot be deleted (locked by a scanner) stays counted; the next
            // candidate goes instead.
            if remove_if_present(&dir.join(&victim)).is_ok() {
                count -= 1;
                total = total.saturating_sub(self.files.get(&victim).map_or(0, |f| f.size));
                self.remove(&victim);
            }
        }
    }
}

pub(crate) fn epoch_ms(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| u64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

pub(crate) fn now_ms() -> u64 {
    epoch_ms(SystemTime::now())
}

pub(crate) fn is_cache_file_name(name: &str) -> bool {
    name.strip_suffix(".json").is_some_and(|stem| {
        stem.len() == 16 && stem.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    })
}

/// The document a temp file of [`atomic_write`] (`.{name}.{pid}.tmp`) was written for.
pub(crate) fn temp_target(name: &str) -> Option<&str> {
    let (target, pid) = name.strip_prefix('.')?.strip_suffix(".tmp")?.rsplit_once('.')?;
    (!pid.is_empty() && pid.bytes().all(|b| b.is_ascii_digit())).then_some(target)
}

fn remove_stale_temp(path: &Path, meta: &fs::Metadata) {
    let age = meta.modified().ok().and_then(|m| m.elapsed().ok());
    if age.is_some_and(|age| age >= STALE_TEMP_AGE) {
        let _ = fs::remove_file(path);
    }
}

fn remove_if_present(path: &Path) -> std::io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// What a document file holds.
enum Document {
    Missing,
    Valid(Value),
    /// Not JSON, or larger than anything this module writes.
    Corrupt,
}

/// A persisted state snapshot together with the revision metadata used to decide which of
/// two copies (native vs webview) is newer.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredState {
    /// The persisted application state.
    pub state: Value,
    /// Monotonic revision counter; legacy documents report 0.
    pub revision: u64,
    /// Wall-clock save time in milliseconds; legacy documents report 0.
    pub saved_at: u64,
    /// True when the document was stored inside the revision envelope.
    pub enveloped: bool,
}

fn as_u64(value: Option<&Value>) -> u64 {
    value
        .and_then(Value::as_u64)
        .or_else(|| value.and_then(Value::as_f64).map(|v| v.max(0.0) as u64))
        .unwrap_or(0)
}

fn is_envelope(doc: &Value) -> bool {
    doc.get(STATE_ENVELOPE_KEY).and_then(Value::as_i64) == Some(STATE_ENVELOPE_VERSION)
}

/// Gives a snapshot a new version, wrapping a legacy raw state in an envelope.
fn with_version(mut doc: Value, version: Version) -> Result<Value, BackupError> {
    let Some(fields) = doc.as_object_mut() else { return Err(BackupError::InvalidJson) };
    if !fields.contains_key(STATE_ENVELOPE_KEY) {
        return Ok(state_envelope(&doc, version.revision, version.saved_at));
    }
    fields.insert("revision".to_string(), version.revision.into());
    fields.insert("savedAt".to_string(), version.saved_at.into());
    // Wrapping an unknown envelope in another one would bury the state inside it.
    if !is_envelope(&doc) || !doc.get("state").is_some_and(Value::is_object) {
        return Err(BackupError::UnsupportedState);
    }
    Ok(doc)
}

/// The Gist IDs the webview accepts (`GIST_ID_RE`); it drops any other link.
fn is_gist_id(id: &str) -> bool {
    (6..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// Takes the permission to write to a Gist out of a state from a snapshot. It may have been
/// withdrawn since, and nothing here can tell whose sign-in it was for. The link and what was last
/// seen stay, so that the webview can compare again and ask. Mirrors `revokeStoredGistPermission`
/// in `apps/web/src/store/gistSyncMeta.ts`; both are tested with `shared/gist-restore-cases.json`.
fn revoke_gist_permission(state: &mut Value) {
    let mut linked = false;
    if let Some(config) = state.get_mut("config").and_then(Value::as_object_mut) {
        if let Some(auto) = config.get_mut("autoGistSync") {
            *auto = false.into();
        }
        if let Some(link) = config.get_mut("gistSync").and_then(Value::as_object_mut) {
            linked = link.get("gistId").and_then(Value::as_str).is_some_and(is_gist_id);
            link.remove("etag");
            link.insert("writeVerified".to_string(), false.into());
            link.insert("reviewRequired".to_string(), true.into());
        }
    }
    let items = state.pointer_mut("/syncQueue/items").and_then(Value::as_array_mut);
    let Some(items) = items else { return };
    let is_upload = |item: &Value| item.get("kind").and_then(Value::as_str) == Some("push_gist");
    if linked {
        items.retain(|item| !is_upload(item));
        return;
    }
    // Without a link the upload may have created a Gist. The webview has to see that to guard
    // against a second one, so it stays as a given-up operation, which is never sent.
    for item in items.iter_mut().filter(|item| is_upload(item)).filter_map(Value::as_object_mut) {
        item.insert("status".to_string(), "dead_letter".into());
        item.remove("nextRetryAt");
    }
}

/// Reads a stored document, accepting both the revision envelope and legacy raw state.
pub fn unwrap_state(doc: &Value) -> Option<StoredState> {
    let obj = doc.as_object()?;
    if is_envelope(doc) {
        let state = obj.get("state")?.clone();
        if !state.is_object() {
            return None;
        }
        return Some(StoredState {
            state,
            revision: as_u64(obj.get("revision")),
            saved_at: as_u64(obj.get("savedAt")),
            enveloped: true,
        });
    }
    if !doc.is_object() {
        return None;
    }
    Some(StoredState {
        state: doc.clone(),
        revision: 0,
        saved_at: 0,
        enveloped: false,
    })
}

/// Builds the envelope document written to `state.json`.
pub fn state_envelope(state: &Value, revision: u64, saved_at: u64) -> Value {
    serde_json::json!({
        STATE_ENVELOPE_KEY: STATE_ENVELOPE_VERSION,
        "revision": revision,
        "savedAt": saved_at,
        "state": state,
    })
}

/// True when `candidate` is newer than `current` (mirrors the webview port's ordering).
pub fn is_newer(candidate: &StoredState, current: &StoredState) -> bool {
    if candidate.saved_at != current.saved_at {
        return candidate.saved_at > current.saved_at;
    }
    if candidate.revision != current.revision {
        return candidate.revision > current.revision;
    }
    candidate.enveloped && !current.enveloped
}

fn fnv1a64(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in input.as_bytes() {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

pub fn atomic_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = path.parent().ok_or_else(|| std::io::Error::other("path has no parent"))?;
    fs::create_dir_all(dir)?;
    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("doc");
    let tmp = dir.join(format!(".{file_name}.{}.tmp", std::process::id()));
    let write = || {
        let mut f = File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        // std::fs::rename replaces the destination atomically on Unix and uses
        // MoveFileExW(MOVEFILE_REPLACE_EXISTING) on Windows.
        fs::rename(&tmp, path)
    };
    // A full disk must not also keep the partial temp file.
    write().inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })
}

impl JsonStore {
    pub fn new(root: PathBuf) -> Self {
        Self::with_cache_limits(root, CacheLimits::default())
    }

    pub fn with_cache_limits(root: PathBuf, limits: CacheLimits) -> Self {
        Self { root, limits, inner: Mutex::new(Inner::default()) }
    }

    /// A panic in another thread must not disable storage for the rest of the session: writes
    /// are atomic, so only the bookkeeping has to be rebuilt.
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|poisoned| {
            self.inner.clear_poison();
            let mut inner = poisoned.into_inner();
            // Forgetting the versions could let a stale webview save over a restored state.
            *inner = Inner { seen: inner.seen, ..Inner::default() };
            inner
        })
    }

    fn cache_dir(&self) -> PathBuf {
        self.root.join(CACHE_DIR)
    }

    fn cache_index<'a>(&self, inner: &'a mut Inner) -> Result<&'a mut CacheIndex, String> {
        let index = match inner.cache.take() {
            Some(index) => index,
            None => CacheIndex::load(&self.cache_dir())
                .map_err(|e| format!("cache listing failed: {e}"))?,
        };
        Ok(inner.cache.insert(index))
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn read_document(path: &Path, max_bytes: usize) -> Result<Document, String> {
        let read = || -> std::io::Result<Vec<u8>> {
            let mut bytes = Vec::new();
            File::open(path)?.take(max_bytes as u64 + 1).read_to_end(&mut bytes)?;
            Ok(bytes)
        };
        match read() {
            Ok(bytes) if bytes.len() > max_bytes => Ok(Document::Corrupt),
            Ok(bytes) => Ok(serde_json::from_slice(&bytes).map_or(Document::Corrupt, Document::Valid)),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(Document::Missing),
            Err(e) => Err(format!("storage read failed: {e}")),
        }
    }

    /// Reads `state.json`. An unreadable document counts as missing rather than bricking
    /// startup, and is set aside so the next save does not destroy it. The caller holds the lock.
    fn read_state_locked(&self, inner: &mut Inner) -> Result<Option<Value>, String> {
        let path = self.root.join(STATE_FILE);
        match Self::read_document(&path, MAX_DOCUMENT_BYTES)? {
            Document::Valid(v) if v.is_object() => {
                inner.observe(&v);
                Ok(Some(v))
            }
            Document::Missing => Ok(None),
            _ => {
                if let Err(e) = fs::rename(&path, self.root.join(CORRUPT_STATE_FILE)) {
                    crate::log_warning(
                        "storage",
                        "state_set_aside_failed",
                        format_args!("could not set the corrupt state file aside: {e}"),
                    );
                }
                Ok(None)
            }
        }
    }

    /// Writes the state document after `check` (run inside the same lock) accepts the current
    /// on-disk document.
    fn write_state<F>(&self, value: &Value, check: F) -> Result<(), String>
    where
        F: FnOnce(Option<&Value>) -> Result<(), String>,
    {
        let bytes = serde_json::to_vec(value).map_err(|e| format!("serialize failed: {e}"))?;
        if bytes.len() > MAX_DOCUMENT_BYTES {
            return Err("document exceeds storage size limit".into());
        }
        let mut inner = self.lock();
        if !std::mem::replace(&mut inner.swept_state_temps, true) {
            self.sweep_state_temps();
        }
        let current = self.read_state_locked(&mut inner)?;
        check(current.as_ref())?;
        if let Some(current) = &current {
            // The user's save matters more than a snapshot of the state before it.
            if let Err(e) = self.auto_backup(current, bytes.len() as u64, now_ms()) {
                crate::log_warning(
                    "backup",
                    "auto_backup_failed",
                    format_args!("automatic state backup failed: {e}"),
                );
            }
        }
        atomic_write(&self.root.join(STATE_FILE), &bytes).map_err(|e| format!("storage write failed: {e}"))?;
        inner.observe(value);
        Ok(())
    }

    fn backup_dir(&self) -> PathBuf {
        self.root.join(BACKUP_DIR)
    }

    /// Snapshots `current` before a save of `new_len` bytes replaces it, if one is due. The
    /// caller holds the lock.
    fn auto_backup(&self, current: &Value, new_len: u64, now: u64) -> Result<(), BackupError> {
        // Snapshots from the future (the clock was wrong) say nothing about the last one.
        let last = backup::list_backups(&self.backup_dir())?
            .into_iter()
            .map(|entry| entry.created_unix_ms)
            .find(|&created| created <= now);
        let age = last.map_or(u64::MAX, |created| now.saturating_sub(created));
        if age < SHRINK_BACKUP_INTERVAL_MS {
            return Ok(());
        }
        if age < AUTO_BACKUP_INTERVAL_MS {
            let old_len = fs::metadata(self.root.join(STATE_FILE))?.len();
            if old_len < SHRINK_MIN_BYTES || new_len >= old_len / 2 {
                return Ok(());
            }
        }
        self.backup_document(current, now).map(|_| ())
    }

    fn backup_document(&self, doc: &Value, now: u64) -> Result<BackupEntry, BackupError> {
        let bytes = serde_json::to_vec(doc).map_err(|_| BackupError::InvalidJson)?;
        backup::create_backup(&self.backup_dir(), &bytes, now)
    }

    /// Lists the state snapshots, newest first.
    pub fn list_backups(&self) -> Result<Vec<BackupEntry>, BackupError> {
        let _guard = self.lock();
        backup::list_backups(&self.backup_dir())
    }

    /// Reads a snapshot without changing anything, so a restore can be previewed.
    pub fn read_backup(&self, id: &str) -> Result<Value, BackupError> {
        let _guard = self.lock();
        backup::read_backup_document(&self.backup_dir(), id)
    }

    /// Snapshots the saved state now.
    pub fn create_backup(&self) -> Result<BackupEntry, BackupError> {
        let mut inner = self.lock();
        let current = self.read_state_locked(&mut inner).map_err(BackupError::Io)?;
        self.backup_document(&current.ok_or(BackupError::NoState)?, now_ms())
    }

    /// Replaces the saved state with a snapshot, after a snapshot of the current one. The
    /// restored state gets a higher revision and a later save time than any state seen before:
    /// the revision makes saves based on older data conflict, and the save time makes the next
    /// load prefer it to the webview's mirror. Any error leaves a readable state as it was.
    /// The snapshot keeps its Gist permission, but the restored state does not get it.
    pub fn restore_backup(&self, id: &str) -> Result<RestoredState, BackupError> {
        backup::validate_backup_id(id)?;
        let mut inner = self.lock();
        // Records the current version. A damaged state is set aside rather than overwritten.
        self.read_state_locked(&mut inner).map_err(BackupError::Io)?;
        let (seen, now) = (inner.seen, now_ms());
        let mut version = Version { revision: 0, saved_at: now.max(seen.saved_at.saturating_add(1)) };
        let prepare = |_, doc: Value| {
            let restored = if is_envelope(&doc) { as_u64(doc.get("revision")) } else { 0 };
            version.revision = seen.revision.max(restored).saturating_add(1);
            if version.revision > MAX_REVISION {
                // The webview could not count on from here, which would disable its checks.
                return Err(BackupError::UnsupportedState);
            }
            let mut doc = with_version(doc, version)?;
            if let Some(state) = doc.get_mut("state") {
                revoke_gist_permission(state);
            }
            serde_json::to_vec(&doc).map_err(|_| BackupError::InvalidJson)
        };
        let state_file = self.root.join(STATE_FILE);
        let undo = backup::restore_backup_with(&self.backup_dir(), &state_file, id, now, prepare)?;
        inner.seen = version;
        Ok(RestoredState { undo, revision: version.revision })
    }

    /// Measures the stored files. The lock keeps a running write from counting as a leftover.
    pub fn health(&self) -> Result<StorageHealthReport, String> {
        let inner = self.lock();
        // `BackupError` carries only the kind of an I/O error, never a path.
        let mut report = storage_health(&self.root, &self.limits)
            .map_err(|e| format!("storage health check failed: {e}"))?;
        // Already known, so the state (up to 64 MB) is not parsed again just for this number.
        report.state_revision =
            (report.state_exists && inner.seen.revision > 0).then_some(inner.seen.revision);
        Ok(report)
    }

    /// Frees disk space, see [`compaction`]. The lock keeps running writes safe.
    pub fn compact(&self, max_age_days: Option<u32>) -> Result<StorageCompactionReport, String> {
        let mut inner = self.lock();
        compaction::compact(&self.root, max_age_days, SystemTime::now(), inner.cache.as_mut())
            .map_err(|e| format!("storage compaction failed: {e}"))
    }

    /// Every crash leaves a temp file under a new process id, each as large as the state.
    fn sweep_state_temps(&self) {
        for entry in fs::read_dir(&self.root).into_iter().flatten().flatten() {
            let name = entry.file_name();
            if name.to_str().and_then(temp_target) == Some(STATE_FILE) {
                if let Ok(meta) = entry.metadata() {
                    remove_stale_temp(&entry.path(), &meta);
                }
            }
        }
    }

    /// Like `save_state`, but refuses the write (compare-and-swap) when the stored document's
    /// revision is newer than `expected_revision` (the revision the caller last read or wrote).
    /// `None` keeps the legacy unconditional behaviour. Legacy/absent documents count as 0.
    pub fn save_state_checked(
        &self,
        state: &Value,
        expected_revision: Option<u64>,
    ) -> Result<(), String> {
        if !state.is_object() {
            return Err("state must be a JSON object".into());
        }
        let incoming = unwrap_state(state).filter(|s| s.enveloped).map(|s| s.revision);
        self.write_state(state, |current| {
            let stored = current.and_then(unwrap_state).map(|s| s.revision).unwrap_or(0);
            if let Some(expected) = expected_revision {
                if stored > expected {
                    return Err(format!(
                        "{STORAGE_CONFLICT_PREFIX}: stored revision {stored} is newer than expected {expected}"
                    ));
                }
            }
            // The stored revision must never go backwards, whatever the caller expected.
            if let Some(revision) = incoming {
                if revision < stored {
                    return Err(format!(
                        "{STORAGE_CONFLICT_PREFIX}: stored revision {stored} is newer than incoming {revision}"
                    ));
                }
            }
            Ok(())
        })
    }

    pub fn load_state(&self) -> Result<Option<Value>, String> {
        self.read_state_locked(&mut self.lock())
    }

    /// Loads the persisted state together with its revision metadata.
    pub fn load_stored_state(&self) -> Result<Option<StoredState>, String> {
        Ok(self.load_state()?.as_ref().and_then(unwrap_state))
    }

    /// Stores a state document. Both the revision envelope and legacy raw state documents are
    /// accepted and stored verbatim, so older installs keep working unchanged.
    pub fn save_state(&self, state: &Value) -> Result<(), String> {
        if !state.is_object() {
            return Err("state must be a JSON object".into());
        }
        self.write_state(state, |_| Ok(()))
    }

    /// Stores the state inside the revision envelope.
    pub fn save_state_envelope(&self, state: &Value, revision: u64, saved_at: u64) -> Result<(), String> {
        if !state.is_object() {
            return Err("state must be a JSON object".into());
        }
        let envelope = state_envelope(state, revision, saved_at);
        self.write_state(&envelope, |_| Ok(()))
    }

    pub fn get_cache(&self, key: &str) -> Result<Option<Value>, String> {
        validate_cache_key(key)?;
        let name = cache_file_name(key);
        let path = self.cache_dir().join(&name);
        let mut inner = self.lock();
        match Self::read_document(&path, self.limits.max_entry_bytes)? {
            Document::Valid(mut doc) => {
                // Guard against (astronomically unlikely) hash collisions.
                if doc.get("key").and_then(Value::as_str) == Some(key) {
                    let entry = doc.get_mut("entry").map(Value::take).filter(Value::is_object);
                    if entry.is_some() {
                        self.touch(&mut inner, &name, &path);
                        return Ok(entry);
                    }
                } else if doc.get("key").is_some_and(Value::is_string) {
                    return Ok(None);
                }
            }
            Document::Missing => {
                if let Some(index) = inner.cache.as_mut() {
                    index.remove(&name);
                }
                return Ok(None);
            }
            Document::Corrupt => {}
        }
        // Damaged: remove it so the next response takes its place.
        if remove_if_present(&path).is_ok() {
            if let Some(index) = inner.cache.as_mut() {
                index.remove(&name);
            }
        }
        Ok(None)
    }

    /// Marks an entry as just used. Best effort: a failure only makes eviction less precise.
    fn touch(&self, inner: &mut Inner, name: &str, path: &Path) {
        let Ok(index) = self.cache_index(inner) else { return };
        let tick = index.next_tick();
        let Some(file) = index.files.get_mut(name) else { return };
        file.used = tick;
        if tick.saturating_sub(file.persisted) >= CACHE_TOUCH_INTERVAL_MS {
            file.persisted = tick;
            let _ = File::options()
                .write(true)
                .open(path)
                .and_then(|f| f.set_modified(SystemTime::now()));
        }
    }

    /// Stores a response, evicting the least recently used ones when the cache is full. An
    /// entry above the size limit is not cached, which is not an error: it is a later miss.
    pub fn set_cache(&self, key: &str, entry: &Value) -> Result<(), String> {
        validate_cache_key(key)?;
        if !entry.is_object() {
            return Err("cache entry must be a JSON object".into());
        }
        let doc = serde_json::json!({ "key": key, "entry": entry });
        let bytes = serde_json::to_vec(&doc).map_err(|e| format!("serialize failed: {e}"))?;
        let size = bytes.len() as u64;
        let name = cache_file_name(key);
        let dir = self.cache_dir();
        let path = dir.join(&name);
        let mut inner = self.lock();
        let index = self.cache_index(&mut inner)?;
        if bytes.len() > self.limits.max_entry_bytes || size > self.limits.max_total_bytes {
            // The previous response for this key is outdated now.
            remove_if_present(&path).map_err(|e| format!("storage write failed: {e}"))?;
            index.remove(&name);
            return Ok(());
        }
        index.make_room(&dir, &name, size, &self.limits);
        atomic_write(&path, &bytes).map_err(|e| format!("storage write failed: {e}"))?;
        let tick = index.next_tick();
        index.insert(name, size, tick);
        Ok(())
    }
}

fn cache_file_name(key: &str) -> String {
    format!("{:016x}.json", fnv1a64(key))
}

fn validate_cache_key(key: &str) -> Result<(), String> {
    if key.is_empty() || key.len() > MAX_CACHE_KEY_LEN {
        return Err("invalid cache key".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn state_roundtrip_and_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let store = JsonStore::new(dir.path().to_path_buf());
        assert_eq!(store.load_state().unwrap(), None);
        store.save_state(&json!({ "version": 2, "repos": [] })).unwrap();
        assert_eq!(store.load_state().unwrap(), Some(json!({ "version": 2, "repos": [] })));
        store.save_state(&json!({ "version": 2, "repos": ["a/b"] })).unwrap();
        assert_eq!(store.load_state().unwrap().unwrap()["repos"][0], "a/b");
        // No temp files left behind.
        let leftovers: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn rejects_non_object_state() {
        let dir = tempfile::tempdir().unwrap();
        let store = JsonStore::new(dir.path().to_path_buf());
        assert!(store.save_state(&json!([1, 2, 3])).is_err());
    }

    #[test]
    fn corrupt_state_reads_as_none() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(STATE_FILE), b"{not json").unwrap();
        let store = JsonStore::new(dir.path().to_path_buf());
        assert_eq!(store.load_state().unwrap(), None);
    }

    #[test]
    fn cache_roundtrip_with_long_url_keys() {
        let dir = tempfile::tempdir().unwrap();
        let store = JsonStore::new(dir.path().to_path_buf());
        let key = format!("https://api.github.com/users/octo/starred?per_page=100&page=1&x={}", "q".repeat(600));
        assert_eq!(store.get_cache(&key).unwrap(), None);
        let entry = json!({ "etag": "W/\"abc\"", "body": [1], "savedAt": "2026-01-01T00:00:00Z" });
        store.set_cache(&key, &entry).unwrap();
        assert_eq!(store.get_cache(&key).unwrap(), Some(entry));
        assert_eq!(store.get_cache("https://api.github.com/other").unwrap(), None);
        assert!(store.get_cache("").is_err());
    }

    #[test]
    fn envelope_roundtrip_and_legacy_compatibility() {
        let dir = tempfile::tempdir().unwrap();
        let store = JsonStore::new(dir.path().to_path_buf());
        let state = json!({ "version": 2, "config": { "mode": "demo" }, "repos": {} });

        // Legacy raw documents are still readable.
        store.save_state(&state).unwrap();
        let stored = store.load_stored_state().unwrap().unwrap();
        assert_eq!(stored.state, state);
        assert!(!stored.enveloped);
        assert_eq!(stored.revision, 0);
        assert_eq!(stored.saved_at, 0);

        // Enveloped documents round-trip with their revision metadata.
        store.save_state_envelope(&state, 7, 1_700_000_000_000).unwrap();
        let stored = store.load_stored_state().unwrap().unwrap();
        assert!(stored.enveloped);
        assert_eq!(stored.revision, 7);
        assert_eq!(stored.saved_at, 1_700_000_000_000);
        assert_eq!(stored.state, state);
    }

    #[test]
    fn newer_envelope_wins_over_a_stale_copy() {
        let state = json!({ "version": 2, "config": {}, "repos": {} });
        let older = unwrap_state(&state_envelope(&state, 1, 100)).unwrap();
        let newer = unwrap_state(&state_envelope(&state, 2, 200)).unwrap();
        assert!(is_newer(&newer, &older));
        assert!(!is_newer(&older, &newer));
        // On a tie the explicitly revisioned envelope wins over a legacy raw document.
        let legacy = unwrap_state(&state).unwrap();
        assert!(is_newer(&older, &legacy));
    }

    #[test]
    fn checked_save_refuses_a_stale_writer_and_keeps_the_newer_document() {
        let dir = tempfile::tempdir().unwrap();
        let store = JsonStore::new(dir.path().to_path_buf());
        let v1 = state_envelope(&json!({ "me": "A-v1" }), 1, 100);
        let v2 = state_envelope(&json!({ "me": "A-v2" }), 2, 200);
        let stale = state_envelope(&json!({ "me": "B-stale" }), 2, 300);
        store.save_state_checked(&v1, Some(0)).unwrap();
        store.save_state_checked(&v2, Some(1)).unwrap();
        // Window B still believes revision 1 is current.
        let err = store.save_state_checked(&stale, Some(1)).unwrap_err();
        assert!(err.starts_with(STORAGE_CONFLICT_PREFIX), "{err}");
        assert_eq!(store.load_stored_state().unwrap().unwrap().state["me"], "A-v2");
        // After catching up it may write again; None stays unconditional (legacy callers).
        store.save_state_checked(&stale, Some(2)).unwrap();
        assert_eq!(store.load_stored_state().unwrap().unwrap().state["me"], "B-stale");
        // Even an unconditional checked save may never lower the stored revision.
        let err = store.save_state_checked(&v1, None).unwrap_err();
        assert!(err.starts_with(STORAGE_CONFLICT_PREFIX), "{err}");
        let err = store.save_state_checked(&v1, Some(2)).unwrap_err();
        assert!(err.starts_with(STORAGE_CONFLICT_PREFIX), "{err}");
        assert_eq!(store.load_stored_state().unwrap().unwrap().state["me"], "B-stale");
    }

    #[test]
    fn checked_save_treats_missing_and_legacy_documents_as_revision_zero() {
        let dir = tempfile::tempdir().unwrap();
        let store = JsonStore::new(dir.path().to_path_buf());
        let env = state_envelope(&json!({ "me": "x" }), 1, 1);
        store.save_state_checked(&env, Some(0)).unwrap();
        let legacy_dir = tempfile::tempdir().unwrap();
        let legacy = JsonStore::new(legacy_dir.path().to_path_buf());
        legacy.save_state(&json!({ "version": 2 })).unwrap();
        legacy.save_state_checked(&env, Some(0)).unwrap();
    }

    #[test]
    fn concurrent_writers_never_corrupt_state() {
        let dir = tempfile::tempdir().unwrap();
        let store = std::sync::Arc::new(JsonStore::new(dir.path().to_path_buf()));
        let handles: Vec<_> = (0..8)
            .map(|i| {
                let s = store.clone();
                std::thread::spawn(move || {
                    for j in 0..10 {
                        s.save_state(&json!({ "writer": i, "n": j })).unwrap();
                    }
                })
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        let state = store.load_state().unwrap().unwrap();
        assert!(state.get("writer").is_some());
    }

    // --- Cache limits, eviction and self-healing ---

    fn limited(dir: &Path, max_entries: usize, max_total_bytes: u64, max_entry_bytes: usize) -> JsonStore {
        let limits = CacheLimits { max_entries, max_total_bytes, max_entry_bytes };
        JsonStore::with_cache_limits(dir.to_path_buf(), limits)
    }

    fn entry_of(len: usize) -> Value {
        json!({ "body": "x".repeat(len) })
    }

    fn cache_file(dir: &Path, key: &str) -> PathBuf {
        dir.join(CACHE_DIR).join(cache_file_name(key))
    }

    fn set_age(path: &Path, age: Duration) {
        let file = File::options().write(true).open(path).unwrap();
        file.set_modified(SystemTime::now() - age).unwrap();
    }

    /// Number and total size of all files in the cache directory.
    fn usage(dir: &Path) -> (usize, u64) {
        fs::read_dir(dir.join(CACHE_DIR))
            .unwrap()
            .map(|e| e.unwrap().metadata().unwrap().len())
            .fold((0, 0), |(n, total), len| (n + 1, total + len))
    }

    fn cached(store: &JsonStore, key: &str) -> bool {
        store.get_cache(key).unwrap().is_some()
    }

    const HOUR: Duration = Duration::from_secs(3600);

    #[test]
    fn default_limits_bound_the_cache_directory() {
        let limits = CacheLimits::default();
        assert_eq!(limits.max_entries, 2_000);
        assert_eq!(limits.max_total_bytes, 128 * 1024 * 1024);
        assert_eq!(limits.max_entry_bytes, 4 * 1024 * 1024);
    }

    #[test]
    fn entry_count_never_exceeds_the_limit() {
        let dir = tempfile::tempdir().unwrap();
        let store = limited(dir.path(), 10, 1 << 20, 1 << 16);
        for i in 0..60 {
            store.set_cache(&format!("k{i}"), &entry_of(10)).unwrap();
            assert!(usage(dir.path()).0 <= 10, "after {i}");
            assert!(cached(&store, &format!("k{i}")), "the entry just written survives");
        }
    }

    #[test]
    fn total_size_never_exceeds_the_limit() {
        let dir = tempfile::tempdir().unwrap();
        let store = limited(dir.path(), 1000, 5_000, 4_000);
        for i in 0..60 {
            store.set_cache(&format!("k{i}"), &entry_of(i * 37 % 3_000)).unwrap();
            assert!(usage(dir.path()).1 <= 5_000, "after {i}");
            assert!(cached(&store, &format!("k{i}")));
        }
    }

    #[test]
    fn the_least_recently_used_entry_is_evicted_first() {
        let dir = tempfile::tempdir().unwrap();
        let store = limited(dir.path(), 3, 1 << 20, 1 << 16);
        for key in ["a", "b", "c"] {
            store.set_cache(key, &entry_of(1)).unwrap();
        }
        assert!(cached(&store, "a")); // now "b" is the oldest
        store.set_cache("d", &entry_of(1)).unwrap();
        assert!(!cached(&store, "b"));
        assert!(cached(&store, "a") && cached(&store, "c") && cached(&store, "d"));
    }

    #[test]
    fn eviction_order_survives_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let store = limited(dir.path(), 3, 1 << 20, 1 << 16);
        for (key, age) in [("a", 1), ("b", 3), ("c", 2)] {
            store.set_cache(key, &entry_of(1)).unwrap();
            set_age(&cache_file(dir.path(), key), HOUR * age);
        }
        let reopened = limited(dir.path(), 3, 1 << 20, 1 << 16);
        reopened.set_cache("d", &entry_of(1)).unwrap();
        assert!(!cached(&reopened, "b"));
        assert!(cached(&reopened, "a") && cached(&reopened, "c"));
    }

    #[test]
    fn a_cache_hit_is_recorded_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        limited(dir.path(), 3, 1 << 20, 1 << 16).set_cache("a", &entry_of(1)).unwrap();
        let path = cache_file(dir.path(), "a");
        set_age(&path, HOUR * 5);
        assert!(cached(&limited(dir.path(), 3, 1 << 20, 1 << 16), "a"));
        let age = fs::metadata(&path).unwrap().modified().unwrap().elapsed().unwrap_or_default();
        assert!(age < HOUR, "{age:?}");
    }

    #[test]
    fn an_oversized_existing_cache_is_trimmed_by_the_next_write() {
        let dir = tempfile::tempdir().unwrap();
        let unbounded = limited(dir.path(), 1000, 1 << 30, 1 << 20);
        for i in 0..50 {
            unbounded.set_cache(&format!("k{i}"), &entry_of(100)).unwrap();
        }
        let store = limited(dir.path(), 10, 1 << 20, 1 << 16);
        store.set_cache("new", &entry_of(1)).unwrap();
        assert!(usage(dir.path()).0 <= 10);
        assert!(cached(&store, "new"));
    }

    #[test]
    fn a_modification_time_in_the_future_does_not_protect_an_entry() {
        let dir = tempfile::tempdir().unwrap();
        limited(dir.path(), 2, 1 << 20, 1 << 16).set_cache("future", &entry_of(1)).unwrap();
        let file = File::options().write(true).open(cache_file(dir.path(), "future")).unwrap();
        file.set_modified(SystemTime::now() + HOUR * 24 * 365).unwrap();
        drop(file);
        let store = limited(dir.path(), 2, 1 << 20, 1 << 16);
        store.set_cache("a", &entry_of(1)).unwrap();
        store.set_cache("b", &entry_of(1)).unwrap();
        assert!(!cached(&store, "future"));
        assert!(cached(&store, "a") && cached(&store, "b"));
    }

    #[test]
    fn a_modification_time_in_the_future_ranks_below_older_entries_after_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let store = limited(dir.path(), 2, 1 << 20, 1 << 16);
        for key in ["future", "old"] {
            store.set_cache(key, &entry_of(1)).unwrap();
        }
        set_age(&cache_file(dir.path(), "old"), HOUR * 5);
        let file = File::options().write(true).open(cache_file(dir.path(), "future")).unwrap();
        file.set_modified(SystemTime::now() + HOUR * 24 * 365).unwrap();
        drop(file);
        let reopened = limited(dir.path(), 2, 1 << 20, 1 << 16);
        reopened.set_cache("new", &entry_of(1)).unwrap();
        assert!(!cached(&reopened, "future"));
        assert!(cached(&reopened, "old") && cached(&reopened, "new"));
    }

    #[test]
    fn a_use_after_loading_ranks_above_every_loaded_entry() {
        let dir = tempfile::tempdir().unwrap();
        limited(dir.path(), 2, 1 << 20, 1 << 16).set_cache("a", &entry_of(1)).unwrap();
        let mut index = CacheIndex::load(dir.path().join(CACHE_DIR).as_path()).unwrap();
        let newest = index.files.values().map(|f| f.used).max().unwrap();
        assert!(newest > 0 && index.last_tick >= newest);
        assert!(index.next_tick() > newest);
    }

    #[test]
    fn an_oversized_entry_is_skipped_and_drops_the_outdated_one() {
        let dir = tempfile::tempdir().unwrap();
        let store = limited(dir.path(), 10, 1 << 20, 500);
        store.set_cache("a", &entry_of(10)).unwrap();
        store.set_cache("other", &entry_of(10)).unwrap();
        store.set_cache("a", &entry_of(501)).unwrap();
        assert!(!cached(&store, "a"));
        assert!(cached(&store, "other"));
        assert_eq!(usage(dir.path()).0, 1);
    }

    #[test]
    fn overwriting_a_key_does_not_count_twice() {
        let dir = tempfile::tempdir().unwrap();
        let store = limited(dir.path(), 2, 2_000, 1_500);
        store.set_cache("keep", &entry_of(100)).unwrap();
        for _ in 0..50 {
            store.set_cache("a", &entry_of(1_000)).unwrap();
        }
        assert!(cached(&store, "keep") && cached(&store, "a"));
        let tracked = store.lock().cache.as_ref().map(|i| (i.files.len(), i.total_bytes));
        assert_eq!(tracked, Some(usage(dir.path())));
    }

    #[test]
    fn corrupt_cache_files_are_removed_and_can_be_rewritten() {
        let dir = tempfile::tempdir().unwrap();
        let store = JsonStore::new(dir.path().to_path_buf());
        let path = cache_file(dir.path(), "a");
        let damaged: [&[u8]; 6] =
            [b"", b"{\"key\":\"a\",\"ent", b"\0\0\0\0", b"\xff\xfe", b"[]", b"{\"key\":\"a\",\"entry\":1}"];
        for bytes in damaged {
            store.set_cache("a", &entry_of(1)).unwrap();
            fs::write(&path, bytes).unwrap();
            assert_eq!(store.get_cache("a").unwrap(), None, "{bytes:?}");
            assert!(!path.exists(), "{bytes:?}");
        }
        store.set_cache("a", &entry_of(1)).unwrap();
        assert!(cached(&store, "a"));
    }

    #[test]
    fn a_deeply_nested_cache_file_is_a_miss_not_a_crash() {
        let dir = tempfile::tempdir().unwrap();
        let store = JsonStore::new(dir.path().to_path_buf());
        store.set_cache("a", &entry_of(1)).unwrap();
        fs::write(cache_file(dir.path(), "a"), "[".repeat(1_000_000)).unwrap();
        assert_eq!(store.get_cache("a").unwrap(), None);
    }

    #[test]
    fn an_oversized_cache_file_is_removed_without_being_returned() {
        let dir = tempfile::tempdir().unwrap();
        JsonStore::new(dir.path().to_path_buf()).set_cache("a", &entry_of(5_000)).unwrap();
        let store = limited(dir.path(), 10, 1 << 20, 1_000);
        assert_eq!(store.get_cache("a").unwrap(), None);
        assert!(!cache_file(dir.path(), "a").exists());
    }

    #[test]
    fn a_hash_collision_is_a_miss_and_keeps_the_other_entry() {
        let dir = tempfile::tempdir().unwrap();
        let store = JsonStore::new(dir.path().to_path_buf());
        store.set_cache("a", &entry_of(1)).unwrap();
        let path = cache_file(dir.path(), "a");
        fs::write(&path, br#"{"key":"b","entry":{}}"#).unwrap();
        assert_eq!(store.get_cache("a").unwrap(), None);
        assert!(path.exists());
    }

    #[test]
    fn a_cache_deleted_while_running_is_rebuilt() {
        let dir = tempfile::tempdir().unwrap();
        let store = limited(dir.path(), 3, 1 << 20, 1 << 16);
        for key in ["a", "b", "c"] {
            store.set_cache(key, &entry_of(1)).unwrap();
        }
        fs::remove_dir_all(dir.path().join(CACHE_DIR)).unwrap();
        assert!(!cached(&store, "a"));
        for key in ["d", "e", "f"] {
            store.set_cache(key, &entry_of(1)).unwrap();
        }
        assert!(cached(&store, "d") && cached(&store, "e") && cached(&store, "f"));
    }

    #[test]
    fn foreign_files_in_the_cache_directory_are_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let cache = dir.path().join(CACHE_DIR);
        fs::create_dir_all(cache.join("0123456789abcdef.json")).unwrap();
        for name in ["notes.txt", "0123.json", "FEDCBA9876543210.json", ".notes.txt.tmp"] {
            fs::write(cache.join(name), b"x").unwrap();
            set_age(&cache.join(name), HOUR * 99);
        }
        let store = limited(dir.path(), 1, 1 << 20, 1 << 16);
        for i in 0..5 {
            store.set_cache(&format!("k{i}"), &entry_of(1)).unwrap();
        }
        assert_eq!(usage(dir.path()).0, 5 + 1);
    }

    #[test]
    fn temp_files_left_by_a_crash_are_swept_once_old() {
        let dir = tempfile::tempdir().unwrap();
        let cache = dir.path().join(CACHE_DIR);
        fs::create_dir_all(&cache).unwrap();
        let old_cache = cache.join(".0123456789abcdef.json.1.tmp");
        let new_cache = cache.join(".0123456789abcdef.json.2.tmp");
        let old_state = dir.path().join(".state.json.1.tmp");
        let new_state = dir.path().join(".state.json.2.tmp");
        let foreign = dir.path().join(".window-state.json.1.tmp");
        for path in [&old_cache, &new_cache, &old_state, &new_state, &foreign] {
            fs::write(path, b"partial").unwrap();
        }
        for path in [&old_cache, &old_state, &foreign] {
            set_age(path, HOUR * 2);
        }
        let store = JsonStore::new(dir.path().to_path_buf());
        store.set_cache("a", &entry_of(1)).unwrap();
        store.save_state(&json!({ "version": 2 })).unwrap();
        assert!(!old_cache.exists() && !old_state.exists());
        assert!(new_cache.exists() && new_state.exists() && foreign.exists());
    }

    #[test]
    fn a_failed_write_leaves_no_temp_file() {
        let dir = tempfile::tempdir().unwrap();
        // A non-empty directory in place of the target makes the final rename fail.
        let target = dir.path().join("doc.json");
        fs::create_dir_all(target.join("child")).unwrap();
        assert!(atomic_write(&target, b"{}").is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_failed_cache_write_is_an_error_and_storage_keeps_working() {
        let dir = tempfile::tempdir().unwrap();
        let store = JsonStore::new(dir.path().to_path_buf());
        let blocker = cache_file(dir.path(), "a");
        fs::create_dir_all(blocker.join("child")).unwrap();
        assert!(store.set_cache("a", &entry_of(1)).is_err());
        fs::remove_dir_all(&blocker).unwrap();
        store.set_cache("a", &entry_of(1)).unwrap();
        assert!(cached(&store, "a"));
    }

    #[test]
    fn a_corrupt_state_file_is_set_aside_and_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let store = JsonStore::new(dir.path().to_path_buf());
        let backup = dir.path().join(CORRUPT_STATE_FILE);
        for damaged in ["{\"repos\":", "[1]"] {
            fs::write(dir.path().join(STATE_FILE), damaged).unwrap();
            assert_eq!(store.load_state().unwrap(), None);
            assert_eq!(fs::read_to_string(&backup).unwrap(), damaged);
        }
        // Saving without loading first keeps the damaged document as well.
        fs::write(dir.path().join(STATE_FILE), "{broken").unwrap();
        store.save_state_checked(&json!({ "version": 2 }), Some(0)).unwrap();
        assert_eq!(fs::read_to_string(&backup).unwrap(), "{broken");
        assert_eq!(store.load_state().unwrap(), Some(json!({ "version": 2 })));
    }

    #[test]
    fn cache_eviction_never_touches_the_state() {
        let dir = tempfile::tempdir().unwrap();
        let store = limited(dir.path(), 1, 200, 200);
        let state = json!({ "version": 2, "big": "x".repeat(10_000) });
        store.save_state(&state).unwrap();
        for i in 0..20 {
            store.set_cache(&format!("k{i}"), &entry_of(50)).unwrap();
        }
        assert_eq!(store.load_state().unwrap(), Some(state));
    }

    #[test]
    fn a_poisoned_lock_does_not_disable_storage() {
        let dir = tempfile::tempdir().unwrap();
        let store = std::sync::Arc::new(JsonStore::new(dir.path().to_path_buf()));
        store.set_cache("a", &entry_of(1)).unwrap();
        let other = store.clone();
        let panicked = std::thread::spawn(move || {
            let _guard = other.inner.lock().unwrap();
            panic!("poison the lock");
        });
        assert!(panicked.join().is_err());
        assert!(cached(&store, "a"));
        store.save_state(&json!({ "version": 2 })).unwrap();
        assert!(!store.inner.is_poisoned());
    }

    #[test]
    fn concurrent_cache_users_stay_within_the_limits() {
        let dir = tempfile::tempdir().unwrap();
        let store = limited(dir.path(), 8, 4_000, 1_000);
        std::thread::scope(|scope| {
            for t in 0..6 {
                let store = &store;
                scope.spawn(move || {
                    for i in 0..30 {
                        store.set_cache(&format!("k{}", (t * 7 + i) % 20), &entry_of(i * 10)).unwrap();
                        store.get_cache(&format!("k{}", i % 20)).unwrap();
                    }
                });
            }
        });
        let on_disk = usage(dir.path());
        assert!(on_disk.0 <= 8 && on_disk.1 <= 4_000, "{on_disk:?}");
        let tracked = store.lock().cache.as_ref().map(|i| (i.files.len(), i.total_bytes));
        assert_eq!(tracked, Some(on_disk));
    }

    // --- Snapshots and restore ---

    const DAY: u64 = AUTO_BACKUP_INTERVAL_MS;

    fn store_in(dir: &tempfile::TempDir) -> JsonStore {
        JsonStore::new(dir.path().to_path_buf())
    }

    fn versioned(name: &str, revision: u64) -> Value {
        state_envelope(&json!({ "version": 2, "me": name }), revision, revision * 10)
    }

    /// Plants a snapshot that looks as if it was made `age` milliseconds ago.
    fn plant_backup(dir: &Path, doc: &Value, age: u64) -> String {
        let bytes = serde_json::to_vec(doc).unwrap();
        backup::create_backup(&dir.join(BACKUP_DIR), &bytes, now_ms() - age).unwrap().id
    }

    fn backup_doc(dir: &Path, id: &str) -> Value {
        serde_json::from_slice(&backup::read_backup(&dir.join(BACKUP_DIR), id).unwrap()).unwrap()
    }

    fn stored(store: &JsonStore) -> StoredState {
        store.load_stored_state().unwrap().unwrap()
    }

    #[test]
    fn a_requested_backup_holds_the_saved_state() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        assert_eq!(store.create_backup(), Err(BackupError::NoState));
        assert!(!dir.path().join(BACKUP_DIR).exists());
        store.save_state(&versioned("a", 3)).unwrap();
        let entry = store.create_backup().unwrap();
        assert_eq!(store.list_backups().unwrap(), std::slice::from_ref(&entry));
        assert_eq!(backup_doc(dir.path(), &entry.id), versioned("a", 3));
    }

    #[test]
    fn a_damaged_state_is_set_aside_not_backed_up() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(STATE_FILE), "{broken").unwrap();
        assert_eq!(store_in(&dir).create_backup(), Err(BackupError::NoState));
        assert_eq!(fs::read_to_string(dir.path().join(CORRUPT_STATE_FILE)).unwrap(), "{broken");
    }

    #[test]
    fn frequent_saves_make_one_automatic_backup() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state(&versioned("s1", 1)).unwrap();
        assert!(store.list_backups().unwrap().is_empty(), "there was nothing to keep yet");
        for i in 2..20 {
            store.save_state(&versioned(&format!("s{i}"), i)).unwrap();
        }
        let backups = store.list_backups().unwrap();
        assert_eq!(backups.len(), 1);
        assert_eq!(backup_doc(dir.path(), &backups[0].id), versioned("s1", 1));
    }

    #[test]
    fn a_save_backs_up_the_previous_state_once_a_day() {
        for (age, expected) in [(DAY - 60_000, 1), (DAY, 2)] {
            let dir = tempfile::tempdir().unwrap();
            let store = store_in(&dir);
            fs::write(dir.path().join(STATE_FILE), versioned("previous", 1).to_string()).unwrap();
            plant_backup(dir.path(), &versioned("old", 1), age);
            store.save_state_checked(&versioned("new", 2), Some(1)).unwrap();
            let backups = store.list_backups().unwrap();
            assert_eq!(backups.len(), expected, "{age}");
            if expected == 2 {
                assert_eq!(backup_doc(dir.path(), &backups[0].id), versioned("previous", 1));
            }
        }
    }

    #[test]
    fn losing_most_of_the_state_is_backed_up_early() {
        let big = json!({ "version": 2, "notes": "x".repeat(10_000) });
        let slightly_smaller = json!({ "version": 2, "notes": "x".repeat(6_000) });
        let wiped = json!({ "version": 2 });
        let hour = 60 * 60 * 1000;
        for (new, age, expected) in [(&wiped, hour, 2), (&slightly_smaller, hour, 1), (&wiped, 0, 1)] {
            let dir = tempfile::tempdir().unwrap();
            let store = store_in(&dir);
            fs::write(dir.path().join(STATE_FILE), big.to_string()).unwrap();
            plant_backup(dir.path(), &json!({ "n": 1 }), age);
            store.save_state(new).unwrap();
            let backups = store.list_backups().unwrap();
            assert_eq!(backups.len(), expected);
            if expected == 2 {
                assert_eq!(backup_doc(dir.path(), &backups[0].id), big);
            }
        }
    }

    #[test]
    fn a_backup_from_the_future_does_not_cause_a_backup_per_save() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        let backups = dir.path().join(BACKUP_DIR);
        let future = backup::create_backup(&backups, b"{}", now_ms() + 30 * DAY).unwrap();
        for i in 1..10 {
            store.save_state(&versioned("a", i)).unwrap();
        }
        let ids: Vec<_> = store.list_backups().unwrap().into_iter().map(|e| e.id).collect();
        assert_eq!(ids.len(), 2);
        assert_eq!(ids[0], future.id);
    }

    #[test]
    fn a_refused_save_makes_no_backup() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state(&versioned("a", 5)).unwrap();
        assert!(store.save_state_checked(&versioned("b", 5), Some(4)).is_err());
        assert!(store.list_backups().unwrap().is_empty());
    }

    #[test]
    fn a_failing_backup_does_not_block_saving() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        fs::write(dir.path().join(BACKUP_DIR), "not a folder").unwrap();
        store.save_state(&versioned("a", 1)).unwrap();
        store.save_state(&versioned("b", 2)).unwrap();
        assert_eq!(stored(&store).state["me"], "b");
        assert!(matches!(store.create_backup(), Err(BackupError::Io(_))));
    }

    #[test]
    fn a_restore_brings_the_state_back_and_can_be_undone() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state(&versioned("good", 1)).unwrap();
        let good = store.create_backup().unwrap();
        store.save_state(&versioned("bad", 2)).unwrap();

        let restored = store.restore_backup(&good.id).unwrap();
        assert_eq!((stored(&store).state["me"].as_str(), stored(&store).revision), (Some("good"), 3));
        let undo = restored.undo.unwrap();
        assert_eq!(backup_doc(dir.path(), &undo.id), versioned("bad", 2));

        // A new store reads the same files, as after a restart.
        let restarted = store_in(&dir);
        assert_eq!(restarted.restore_backup(&undo.id).unwrap().revision, 4);
        assert_eq!(stored(&restarted).state["me"], "bad");
    }

    /// `shared/gist-restore-cases.json`; the web tests start the app from the same results.
    fn gist_cases() -> Vec<(String, Value, Value)> {
        let doc: Value = serde_json::from_str(include_str!("../../../../shared/gist-restore-cases.json")).unwrap();
        let case = |c: &Value| (c["name"].as_str().unwrap().to_string(), c["snapshot"].clone(), c["restored"].clone());
        doc["cases"].as_array().unwrap().iter().map(case).collect()
    }

    #[test]
    fn a_restore_writes_no_gist_permission() {
        for (name, snapshot, expected) in gist_cases() {
            for enveloped in [true, false] {
                let dir = tempfile::tempdir().unwrap();
                let store = store_in(&dir);
                store.save_state(&versioned("current", 5)).unwrap();
                let doc = if enveloped { state_envelope(&snapshot, 3, 30) } else { snapshot.clone() };
                let id = plant_backup(dir.path(), &doc, 1000);
                let backup_file = dir.path().join(BACKUP_DIR).join(&id);
                let original = fs::read(&backup_file).unwrap();

                store.restore_backup(&id).unwrap();
                // The file itself, before any webview has read it.
                let on_disk: Value = serde_json::from_slice(&fs::read(dir.path().join(STATE_FILE)).unwrap()).unwrap();
                assert_eq!(on_disk["state"], expected, "{name}, enveloped: {enveloped}");
                assert_eq!(on_disk["revision"], 6);
                assert_eq!(fs::read(&backup_file).unwrap(), original, "{name}");
                assert_eq!(stored(&store_in(&dir)).state, expected, "{name}, after a restart");
            }
        }
    }

    #[test]
    fn undoing_a_restore_brings_no_gist_permission_back_either() {
        for (name, current, expected) in gist_cases() {
            let dir = tempfile::tempdir().unwrap();
            let store = store_in(&dir);
            store.save_state(&state_envelope(&current, 5, 50)).unwrap();
            let id = plant_backup(dir.path(), &versioned("snapshot", 3), 1000);
            let undo = store.restore_backup(&id).unwrap().undo.unwrap();
            // The protective snapshot is a true copy.
            assert_eq!(backup_doc(dir.path(), &undo.id), state_envelope(&current, 5, 50), "{name}");
            store.restore_backup(&undo.id).unwrap();
            assert_eq!(stored(&store).state, expected, "{name}");
        }
    }

    #[test]
    fn saving_and_loading_keep_the_gist_permission() {
        for (name, state, _) in gist_cases() {
            let dir = tempfile::tempdir().unwrap();
            store_in(&dir).save_state_checked(&state_envelope(&state, 1, 10), Some(0)).unwrap();
            assert_eq!(stored(&store_in(&dir)).state, state, "{name}");
            // Nor does making a snapshot change anything.
            let entry = store_in(&dir).create_backup().unwrap();
            assert_eq!(backup_doc(dir.path(), &entry.id)["state"], state, "{name}");
            assert_eq!(stored(&store_in(&dir)).state, state, "{name}");
        }
    }

    #[test]
    fn a_failed_restore_leaves_the_gist_permission_of_the_saved_state() {
        let (_, state, _) = gist_cases().remove(0);
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state(&state_envelope(&state, 5, 50)).unwrap();
        let before = fs::read(dir.path().join(STATE_FILE)).unwrap();
        let id = plant_backup(dir.path(), &state_envelope(&state, MAX_REVISION, 10), 1000);
        assert_eq!(store.restore_backup(&id), Err(BackupError::UnsupportedState));
        assert_eq!(fs::read(dir.path().join(STATE_FILE)).unwrap(), before);
    }

    #[test]
    fn unusual_gist_data_is_restored_without_permission() {
        let upload = json!({ "id": "x", "kind": "push_gist", "status": "pending" });
        for (state, expected) in [
            (json!({ "version": 2 }), json!({ "version": 2 })),
            (json!({ "config": null, "syncQueue": [] }), json!({ "config": null, "syncQueue": [] })),
            (
                json!({ "config": { "gistSync": "x", "autoGistSync": true }, "syncQueue": { "items": [null, 1, "push_gist"] } }),
                json!({ "config": { "gistSync": "x", "autoGistSync": false }, "syncQueue": { "items": [null, 1, "push_gist"] } }),
            ),
            // The webview drops a link with such an ID, so the upload must stay visible to it.
            (
                json!({ "config": { "gistSync": { "gistId": "../x" } }, "syncQueue": { "items": [upload] } }),
                json!({
                    "config": {
                        "gistSync": { "gistId": "../x", "writeVerified": false, "reviewRequired": true },
                    },
                    "syncQueue": { "items": [{ "id": "x", "kind": "push_gist", "status": "dead_letter" }] },
                }),
            ),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let id = plant_backup(dir.path(), &state, 1000);
            store_in(&dir).restore_backup(&id).unwrap();
            assert_eq!(stored(&store_in(&dir)).state, expected);
        }
    }

    #[test]
    fn the_restored_revision_exceeds_both_revisions() {
        for (current, snapshot, expected) in [(7, 3, 8), (3, 7, 8), (5, 5, 6)] {
            let dir = tempfile::tempdir().unwrap();
            let store = store_in(&dir);
            store.save_state(&versioned("current", current)).unwrap();
            let id = plant_backup(dir.path(), &versioned("snapshot", snapshot), 1000);
            assert_eq!(store.restore_backup(&id).unwrap().revision, expected);
            assert_eq!(stored(&store).revision, expected);
        }
    }

    #[test]
    fn a_stale_webview_cannot_save_over_a_restored_state() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state_checked(&versioned("old", 1), Some(0)).unwrap();
        let id = store.create_backup().unwrap().id;
        store.save_state_checked(&versioned("webview", 2), Some(1)).unwrap();
        let revision = store.restore_backup(&id).unwrap().revision;

        let err = store.save_state_checked(&versioned("webview", 3), Some(2)).unwrap_err();
        assert!(err.starts_with(STORAGE_CONFLICT_PREFIX), "{err}");
        assert_eq!(stored(&store).state["me"], "old");
        // Once it has loaded the restored state it can save again.
        store.save_state_checked(&versioned("next", revision + 1), Some(revision)).unwrap();
        assert_eq!(stored(&store).state["me"], "next");
    }

    #[test]
    fn a_stale_webview_is_refused_even_if_the_state_was_damaged_or_deleted() {
        for damage in [None, Some("{broken")] {
            let dir = tempfile::tempdir().unwrap();
            let store = std::sync::Arc::new(store_in(&dir));
            let id = plant_backup(dir.path(), &versioned("snapshot", 4), 1000);
            store.save_state(&versioned("webview", 50)).unwrap();
            let state_file = dir.path().join(STATE_FILE);
            match damage {
                Some(text) => fs::write(&state_file, text).unwrap(),
                None => fs::remove_file(&state_file).unwrap(),
            }
            // A panic elsewhere must not make the store forget the revision either.
            let other = store.clone();
            let panicked = std::thread::spawn(move || {
                let _guard = other.inner.lock().unwrap();
                panic!("poison the lock");
            });
            assert!(panicked.join().is_err());

            let restored = store.restore_backup(&id).unwrap();
            assert_eq!(restored, RestoredState { undo: None, revision: 51 });
            assert!(store.save_state_checked(&versioned("webview", 51), Some(50)).is_err());
            assert_eq!(stored(&store).state["me"], "snapshot");
            assert_eq!(dir.path().join(CORRUPT_STATE_FILE).exists(), damage.is_some());
        }
    }

    #[test]
    fn a_restored_state_is_newer_than_every_older_copy() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        let id = plant_backup(dir.path(), &versioned("snapshot", 1), 1000);
        // Saved while the clock was ahead.
        let ahead = state_envelope(&json!({ "version": 2 }), 9, now_ms() + DAY);
        store.save_state(&ahead).unwrap();
        store.restore_backup(&id).unwrap();
        assert!(is_newer(&stored(&store), &unwrap_state(&ahead).unwrap()));
    }

    #[test]
    fn a_legacy_backup_is_restored_into_an_envelope() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        // A `revision` in a raw state is application data, not metadata.
        let legacy = json!({ "version": 2, "repos": {}, "revision": 900 });
        let id = plant_backup(dir.path(), &legacy, 1000);
        store.save_state(&versioned("current", 6)).unwrap();
        assert_eq!(store.restore_backup(&id).unwrap().revision, 7);
        let restored = stored(&store);
        assert!(restored.enveloped);
        assert_eq!(restored.state, legacy);
    }

    #[test]
    fn a_failed_restore_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state(&versioned("current", 6)).unwrap();
        let mut future_format = versioned("x", 1);
        future_format[STATE_ENVELOPE_KEY] = json!(2);
        let cases = [
            (plant_backup(dir.path(), &future_format, 5000), BackupError::UnsupportedState),
            (
                plant_backup(dir.path(), &json!({ STATE_ENVELOPE_KEY: 1, "state": 7 }), 4000),
                BackupError::UnsupportedState,
            ),
            (plant_backup(dir.path(), &versioned("x", MAX_REVISION), 3000), BackupError::UnsupportedState),
            ("state-backup-1700000000000.json".to_string(), BackupError::NotFound),
            ("../state.json".to_string(), BackupError::InvalidId),
        ];
        let damaged = plant_backup(dir.path(), &json!({}), 2000);
        fs::write(dir.path().join(BACKUP_DIR).join(&damaged), "{\"token\":").unwrap();
        let before = store.list_backups().unwrap();
        for (id, expected) in cases.into_iter().chain([(damaged, BackupError::InvalidJson)]) {
            assert_eq!(store.restore_backup(&id), Err(expected), "{id}");
        }
        assert_eq!(store.load_state().unwrap(), Some(versioned("current", 6)));
        assert_eq!(store.list_backups().unwrap(), before);
        // The failures did not use up a revision.
        store.save_state_checked(&versioned("next", 7), Some(6)).unwrap();
    }

    #[test]
    fn a_restore_waits_for_the_store_lock() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state(&versioned("current", 1)).unwrap();
        let id = plant_backup(dir.path(), &versioned("snapshot", 1), 1000);
        std::thread::scope(|scope| {
            let guard = store.lock();
            let restore = scope.spawn(|| store.restore_backup(&id));
            std::thread::sleep(Duration::from_millis(100));
            assert!(!restore.is_finished());
            let on_disk = fs::read_to_string(dir.path().join(STATE_FILE)).unwrap();
            assert_eq!(on_disk, versioned("current", 1).to_string());
            drop(guard);
            assert_eq!(restore.join().unwrap().unwrap().revision, 2);
        });
    }

    #[test]
    fn concurrent_saves_and_restores_never_lower_the_revision() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state(&versioned("start", 1)).unwrap();
        std::thread::scope(|scope| {
            for t in 0..3 {
                let store = &store;
                scope.spawn(move || {
                    for _ in 0..15 {
                        let base = stored(store).revision;
                        // A conflict is fine: another thread was faster.
                        let _ = store.save_state_checked(&versioned(&format!("w{t}"), base + 1), Some(base));
                        assert!(stored(store).revision >= base);
                    }
                });
            }
            scope.spawn(|| {
                for _ in 0..10 {
                    let before = stored(&store).revision;
                    let id = store.create_backup().unwrap().id;
                    let restored = store.restore_backup(&id).unwrap();
                    assert!(restored.revision > before);
                    assert!(stored(&store).revision >= restored.revision);
                }
            });
        });
        assert_eq!(store.list_backups().unwrap().len(), backup::MAX_BACKUPS);
    }

    #[test]
    fn a_restore_serializes_in_camel_case_without_paths() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state(&versioned("a", 1)).unwrap();
        let id = store.create_backup().unwrap().id;
        let restored = serde_json::to_value(store.restore_backup(&id).unwrap()).unwrap();
        assert_eq!(restored["revision"], 2);
        assert!(restored["undo"]["createdUnixMs"].is_u64());
        let user_dir = dir.path().file_name().unwrap().to_str().unwrap();
        assert!(!restored.to_string().contains(user_dir));
    }

    // --- health report ---

    const SNAPSHOT: &str = "state-backup-1700000000000.json";
    const CACHED: &str = "0123456789abcdef.json";

    fn health(dir: &tempfile::TempDir) -> StorageHealthReport {
        storage_health(dir.path(), &CacheLimits::default()).unwrap()
    }

    /// The report of an empty store.
    fn empty_report() -> StorageHealthReport {
        StorageHealthReport {
            max_backups: backup::MAX_BACKUPS,
            cache_max_entries: MAX_CACHE_ENTRIES,
            cache_max_bytes: MAX_CACHE_TOTAL_BYTES,
            ..StorageHealthReport::default()
        }
    }

    /// Writes `len` bytes to `path` below the data folder.
    fn plant(dir: &tempfile::TempDir, path: &str, len: usize) {
        let path = dir.path().join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, vec![b'x'; len]).unwrap();
    }

    /// Returns false where Windows refuses to create file links without extra rights.
    fn link_file(target: &Path, link: &Path) -> bool {
        #[cfg(unix)]
        return std::os::unix::fs::symlink(target, link).map(|()| true).unwrap();
        #[cfg(windows)]
        return std::os::windows::fs::symlink_file(target, link).is_ok();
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

    #[test]
    fn health_of_an_empty_folder_is_zero() {
        assert_eq!(health(&tempfile::tempdir().unwrap()), empty_report());
    }

    #[test]
    fn health_of_a_missing_folder_is_zero_and_creates_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("missing");
        assert_eq!(storage_health(&root, &CacheLimits::default()), Ok(empty_report()));
        assert!(!root.exists());
    }

    #[test]
    fn health_measures_the_saved_state() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state(&json!({ "n": 1 })).unwrap();
        let expected = StorageHealthReport { state_exists: true, state_bytes: 7, ..empty_report() };
        assert_eq!(store.health(), Ok(expected));
    }

    #[test]
    fn health_reports_the_revision_of_a_state_seen_in_this_session() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        assert_eq!(store.health().unwrap().state_revision, None);
        store.save_state_envelope(&json!({ "n": 1 }), 7, 1).unwrap();
        assert_eq!(store.health().unwrap().state_revision, Some(7));

        let reopened = store_in(&dir);
        assert_eq!(reopened.health().unwrap().state_revision, None);
        reopened.load_state().unwrap();
        assert_eq!(reopened.health().unwrap().state_revision, Some(7));

        let id = reopened.create_backup().unwrap().id;
        let restored = reopened.restore_backup(&id).unwrap();
        assert_eq!(reopened.health().unwrap().state_revision, Some(restored.revision));

        fs::remove_file(dir.path().join(STATE_FILE)).unwrap();
        assert_eq!(reopened.health().unwrap().state_revision, None);
    }

    #[test]
    fn reading_a_snapshot_returns_it_as_saved_and_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state_envelope(&json!({ "n": 1 }), 3, 5).unwrap();
        let id = store.create_backup().unwrap().id;
        store.save_state_envelope(&json!({ "n": 2 }), 4, 6).unwrap();
        let (health, backups) = (store.health(), store.list_backups());

        assert_eq!(store.read_backup(&id), Ok(state_envelope(&json!({ "n": 1 }), 3, 5)));
        assert_eq!(store.load_state(), Ok(Some(state_envelope(&json!({ "n": 2 }), 4, 6))));
        assert_eq!((store.health(), store.list_backups()), (health, backups));
    }

    #[test]
    fn reading_a_snapshot_refuses_bad_ids_and_damaged_content() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state(&json!({ "n": 1 })).unwrap();
        assert_eq!(store.read_backup("../state.json"), Err(BackupError::InvalidId));
        assert_eq!(store.read_backup(SNAPSHOT), Err(BackupError::NotFound));
        plant(&dir, &format!("backups/{SNAPSHOT}"), 9);
        assert_eq!(store.read_backup(SNAPSHOT), Err(BackupError::InvalidJson));
    }

    #[test]
    fn health_reports_an_empty_state_file_as_existing() {
        let dir = tempfile::tempdir().unwrap();
        plant(&dir, STATE_FILE, 0);
        assert_eq!(health(&dir), StorageHealthReport { state_exists: true, ..empty_report() });
    }

    #[test]
    fn health_does_not_take_a_folder_for_a_state_file() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join(STATE_FILE)).unwrap();
        fs::create_dir(dir.path().join(CORRUPT_STATE_FILE)).unwrap();
        assert_eq!(health(&dir), empty_report());
    }

    #[test]
    fn health_flags_a_state_that_was_set_aside() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        plant(&dir, STATE_FILE, 9);
        assert!(!store.health().unwrap().has_corrupt_state);
        assert_eq!(store.load_state(), Ok(None));
        assert_eq!(store.health(), Ok(StorageHealthReport { has_corrupt_state: true, ..empty_report() }));
    }

    #[test]
    fn health_keeps_the_corrupt_flag_after_a_new_save() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        plant(&dir, STATE_FILE, 9);
        store.save_state(&json!({})).unwrap();
        let report = store.health().unwrap();
        assert!(report.state_exists && report.has_corrupt_state);
    }

    #[test]
    fn health_counts_what_the_backup_list_shows() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state(&json!({ "n": 1 })).unwrap();
        for _ in 0..backup::MAX_BACKUPS + 2 {
            store.create_backup().unwrap();
        }
        let listed = store.list_backups().unwrap();
        let report = store.health().unwrap();
        assert_eq!(report.backup_count, backup::MAX_BACKUPS);
        assert_eq!(report.backup_count, listed.len());
        assert_eq!(report.backup_total_bytes, listed.iter().map(|b| b.size_bytes).sum::<u64>());
    }

    #[test]
    fn health_ignores_foreign_and_empty_backup_files() {
        let dir = tempfile::tempdir().unwrap();
        plant(&dir, "backups/notes.json", 50);
        plant(&dir, "backups/state-backup-1.json", 50);
        plant(&dir, &format!("backups/{SNAPSHOT}"), 0);
        fs::create_dir(dir.path().join("backups/state-backup-1700000000001.json")).unwrap();
        assert_eq!(health(&dir), empty_report());
    }

    #[test]
    fn health_measures_the_cache() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        for key in ["a", "b", "c"] {
            store.set_cache(key, &json!({ "body": key })).unwrap();
        }
        let report = store.health().unwrap();
        let on_disk: u64 =
            fs::read_dir(dir.path().join(CACHE_DIR)).unwrap().map(|e| e.unwrap().metadata().unwrap().len()).sum();
        assert_eq!((report.cache_entry_count, report.cache_total_bytes), (3, on_disk));
    }

    #[test]
    fn health_ignores_foreign_cache_files() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["readme.txt", "0123.json", "0123456789ABCDEF.json", "0123456789abcdef.json.bak"] {
            plant(&dir, &format!("cache/{name}"), 10);
        }
        plant(&dir, &format!("cache/nested/{CACHED}"), 10);
        assert_eq!(health(&dir), empty_report());
    }

    #[test]
    fn health_reports_the_limits_in_use() {
        let dir = tempfile::tempdir().unwrap();
        let limits = CacheLimits { max_entries: 3, max_total_bytes: 99, max_entry_bytes: 9 };
        let report = JsonStore::with_cache_limits(dir.path().to_path_buf(), limits).health().unwrap();
        assert_eq!((report.cache_max_entries, report.cache_max_bytes), (3, 99));
        assert_eq!(report.max_backups, 5);
    }

    #[test]
    fn health_reports_a_cache_above_its_limits_as_it_is() {
        let dir = tempfile::tempdir().unwrap();
        plant(&dir, &format!("cache/{CACHED}"), 10);
        plant(&dir, "cache/fedcba9876543210.json", 10);
        let limits = CacheLimits { max_entries: 1, max_total_bytes: 5, max_entry_bytes: 5 };
        let report = storage_health(dir.path(), &limits).unwrap();
        assert_eq!((report.cache_entry_count, report.cache_total_bytes), (2, 20));
    }

    #[test]
    fn health_counts_leftover_temp_files_in_every_folder() {
        let dir = tempfile::tempdir().unwrap();
        plant(&dir, ".state.json.1.tmp", 5);
        plant(&dir, ".state.json.22.tmp", 5);
        plant(&dir, ".window-state.json.1.tmp", 5);
        plant(&dir, &format!("backups/.{SNAPSHOT}.1.tmp"), 5);
        plant(&dir, &format!("cache/.{CACHED}.1.tmp"), 5);
        assert_eq!(health(&dir), StorageHealthReport { temp_file_count: 5, ..empty_report() });
    }

    #[test]
    fn health_ignores_foreign_temp_files() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["a.tmp", ".other.json.1.tmp", ".state.json.tmp", ".state.json.x.tmp", "state.json.1.tmp"] {
            plant(&dir, name, 5);
            plant(&dir, &format!("backups/{name}"), 5);
            plant(&dir, &format!("cache/{name}"), 5);
        }
        fs::create_dir(dir.path().join(".state.json.1.tmp")).unwrap();
        assert_eq!(health(&dir), empty_report());
    }

    #[test]
    fn health_changes_no_file() {
        let dir = tempfile::tempdir().unwrap();
        let old = SystemTime::now() - 2 * STALE_TEMP_AGE;
        let files = [
            STATE_FILE.to_string(),
            ".state.json.1.tmp".to_string(),
            format!("backups/.{SNAPSHOT}.1.tmp"),
            format!("cache/{CACHED}"),
            format!("cache/.{CACHED}.1.tmp"),
        ];
        for name in &files {
            plant(&dir, name, 5);
            File::options().write(true).open(dir.path().join(name)).unwrap().set_modified(old).unwrap();
        }
        let before = store_in(&dir).health().unwrap();
        assert_eq!(before.temp_file_count, 3);
        assert_eq!(store_in(&dir).health(), Ok(before));
        for name in &files {
            let path = dir.path().join(name);
            assert_eq!(fs::read(&path).unwrap(), b"xxxxx", "{name}");
            assert_eq!(epoch_ms(fs::metadata(&path).unwrap().modified().unwrap()), epoch_ms(old), "{name}");
        }
    }

    #[test]
    fn health_skips_linked_files() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        plant(&outside, "target", 1000);
        fs::create_dir(dir.path().join(BACKUP_DIR)).unwrap();
        fs::create_dir(dir.path().join(CACHE_DIR)).unwrap();
        for name in [
            STATE_FILE.to_string(),
            CORRUPT_STATE_FILE.to_string(),
            ".state.json.1.tmp".to_string(),
            format!("backups/{SNAPSHOT}"),
            format!("backups/.{SNAPSHOT}.1.tmp"),
            format!("cache/{CACHED}"),
            format!("cache/.{CACHED}.1.tmp"),
        ] {
            if !link_file(&outside.path().join("target"), &dir.path().join(name)) {
                return;
            }
        }
        assert_eq!(health(&dir), empty_report());
    }

    #[test]
    fn health_skips_dangling_links() {
        let dir = tempfile::tempdir().unwrap();
        for name in [STATE_FILE, CORRUPT_STATE_FILE, BACKUP_DIR, CACHE_DIR] {
            if !link_file(&dir.path().join("nowhere"), &dir.path().join(name)) {
                return;
            }
        }
        assert_eq!(health(&dir), empty_report());
    }

    #[test]
    fn health_does_not_enter_linked_folders() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        plant(&outside, SNAPSHOT, 10);
        plant(&outside, CACHED, 10);
        plant(&outside, &format!(".{CACHED}.1.tmp"), 10);
        link_dir(outside.path(), &dir.path().join(BACKUP_DIR));
        link_dir(outside.path(), &dir.path().join(CACHE_DIR));
        assert_eq!(health(&dir), empty_report());
    }

    #[test]
    fn health_works_when_the_data_folder_itself_is_a_link() {
        let real = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        plant(&real, STATE_FILE, 10);
        let root = other.path().join("data");
        link_dir(real.path(), &root);
        let report = storage_health(&root, &CacheLimits::default()).unwrap();
        assert_eq!(report.state_bytes, 10);
    }

    #[test]
    fn health_treats_files_in_place_of_folders_as_empty() {
        let dir = tempfile::tempdir().unwrap();
        plant(&dir, BACKUP_DIR, 10);
        plant(&dir, CACHE_DIR, 10);
        assert_eq!(health(&dir), empty_report());
    }

    #[test]
    fn health_errors_carry_no_path() {
        let dir = tempfile::tempdir().unwrap();
        plant(&dir, "ghp_secret_folder", 1);
        // Listing a file fails everywhere, but Windows reports a path below one as missing.
        let error = JsonStore::new(dir.path().join("ghp_secret_folder")).health().unwrap_err();
        assert!(error.starts_with("storage health check failed: "), "{error}");
        assert!(!error.contains("ghp_"), "{error}");
        assert!(!error.contains(dir.path().file_name().unwrap().to_str().unwrap()), "{error}");
    }

    #[test]
    fn health_json_has_only_the_documented_numbers_and_flags() {
        let dir = tempfile::tempdir().unwrap();
        plant(&dir, STATE_FILE, 10);
        plant(&dir, CORRUPT_STATE_FILE, 10);
        plant(&dir, &format!("backups/{SNAPSHOT}"), 20);
        plant(&dir, &format!("cache/{CACHED}"), 30);
        plant(&dir, ".state.json.1.tmp", 10);
        assert_eq!(
            serde_json::to_value(health(&dir)).unwrap(),
            json!({
                "stateExists": true,
                "stateRevision": null,
                "stateBytes": 10,
                "hasCorruptState": true,
                "backupCount": 1,
                "backupTotalBytes": 20,
                "maxBackups": 5,
                "cacheEntryCount": 1,
                "cacheTotalBytes": 30,
                "cacheMaxEntries": 2000,
                "cacheMaxBytes": 134_217_728,
                "tempFileCount": 1,
            })
        );
    }

    #[test]
    fn health_json_reveals_neither_the_home_folder_nor_stored_data() {
        let home = tempfile::tempdir().unwrap();
        let store = JsonStore::new(home.path().join("alice").join("dev.asterism.desktop"));
        store.save_state(&json!({ "token": "ghp_secret_value", "notes": "private" })).unwrap();
        store.create_backup().unwrap();
        store.set_cache("https://api.github.com/?token=ghp_secret_value", &json!({ "body": "private" })).unwrap();
        let report = store.health().unwrap();
        assert_eq!((report.backup_count, report.cache_entry_count), (1, 1));
        let text = serde_json::to_string(&report).unwrap().to_lowercase();
        let home_name = home.path().file_name().unwrap().to_str().unwrap().to_lowercase();
        for private in [home_name.as_str(), "alice", "ghp_", "token", "secret", "private", "github", "/", "\\"] {
            assert!(!text.contains(private), "{private}");
        }
    }

    #[test]
    fn health_waits_for_a_running_write() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        std::thread::scope(|scope| {
            let writer = scope.spawn(|| {
                for n in 0..30 {
                    store.save_state(&json!({ "n": n })).unwrap();
                }
            });
            while !writer.is_finished() {
                assert_eq!(store.health().unwrap().temp_file_count, 0);
            }
        });
        assert!(store.health().unwrap().state_exists);
    }
}
