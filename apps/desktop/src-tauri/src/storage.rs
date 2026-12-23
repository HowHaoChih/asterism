//! Native `StoragePort`: structured JSON documents under the OS app data directory.
//!
//! Layout (`<app_data_dir>/`):
//! - `state.json`            — the persisted `AsterismState`
//! - `state.corrupt.json`    — the last unreadable `state.json`, kept for manual recovery
//! - `cache/<fnv64>.json`    — one `{ key, entry }` document per HTTP cache key
//!
//! The cache is bounded by entry count, total size and entry size ([`CacheLimits`]); the least
//! recently used entries go first. A file's modification time records its last use, so the
//! order survives restarts without a separate index file.
//!
//! Every write goes to a sibling temp file, is fsynced, then atomically renamed over the
//! target, so a crash never leaves a half-written document. A process-wide mutex serialises
//! writers. Pure Rust, no C/SQLite toolchain needed on Windows.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::Value;

const STATE_FILE: &str = "state.json";
const CORRUPT_STATE_FILE: &str = "state.corrupt.json";
const CACHE_DIR: &str = "cache";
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
const STALE_TEMP_AGE: Duration = Duration::from_secs(60 * 60);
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
}

struct CachedFile {
    size: u64,
    /// Orders entries by last use: milliseconds since the epoch, strictly increasing.
    used: u64,
    /// The last use recorded in the file's modification time.
    persisted: u64,
}

#[derive(Default)]
struct CacheIndex {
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

    fn remove(&mut self, name: &str) {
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

fn epoch_ms(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| u64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

fn now_ms() -> u64 {
    epoch_ms(SystemTime::now())
}

fn is_cache_file_name(name: &str) -> bool {
    name.strip_suffix(".json").is_some_and(|stem| {
        stem.len() == 16 && stem.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    })
}

/// The document a temp file of [`atomic_write`] (`.{name}.{pid}.tmp`) was written for.
fn temp_target(name: &str) -> Option<&str> {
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

/// Reads a stored document, accepting both the revision envelope and legacy raw state.
pub fn unwrap_state(doc: &Value) -> Option<StoredState> {
    let obj = doc.as_object()?;
    if obj.get(STATE_ENVELOPE_KEY).and_then(Value::as_i64) == Some(STATE_ENVELOPE_VERSION) {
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
            *inner = Inner::default();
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
    fn read_state_locked(&self) -> Result<Option<Value>, String> {
        let path = self.root.join(STATE_FILE);
        match Self::read_document(&path, MAX_DOCUMENT_BYTES)? {
            Document::Valid(v) if v.is_object() => Ok(Some(v)),
            Document::Missing => Ok(None),
            _ => {
                if let Err(e) = fs::rename(&path, self.root.join(CORRUPT_STATE_FILE)) {
                    crate::log_warning(format_args!("could not set the corrupt state file aside: {e}"));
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
        let current = self.read_state_locked()?;
        check(current.as_ref())?;
        atomic_write(&self.root.join(STATE_FILE), &bytes).map_err(|e| format!("storage write failed: {e}"))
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
        let _guard = self.lock();
        self.read_state_locked()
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
}
