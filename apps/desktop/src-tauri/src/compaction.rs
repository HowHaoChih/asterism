//! Frees disk space on request (`compact_storage`): removes cached responses nobody used for a
//! while, temp files left behind by interrupted writes, and snapshots beyond the rotation limit.
//!
//! Only regular files with names the app generates are removed. `state.json` and
//! `state.corrupt.json` are never touched. Links inside the data folder are neither followed nor
//! removed, and a file whose age is unknown, or in the future, is kept.
//!
//! The webview reaches this only through [`crate::storage::JsonStore::compact`], whose lock keeps
//! it away from running writes. The window geometry is written without that lock, which is one
//! reason why young temp files are kept.

use std::fs::{self, Metadata};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};

use crate::backup::{self, BackupError};
use crate::storage::{
    epoch_ms, is_cache_file_name, is_plain_dir, temp_target, CacheIndex, BACKUP_DIR, CACHE_DIR,
    STALE_TEMP_AGE, STATE_FILE,
};
use crate::window_state::STATE_FILE as WINDOW_STATE_FILE;

pub const DEFAULT_MAX_AGE_DAYS: u32 = 30;
/// Zero would remove responses that are still in use.
pub const MIN_MAX_AGE_DAYS: u32 = 1;
pub const MAX_MAX_AGE_DAYS: u32 = 365;

const DAY: Duration = Duration::from_secs(24 * 60 * 60);

/// What a compaction removed and what is left. Holds only numbers, no path, file name or content,
/// so it can be pasted into a public issue.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StorageCompactionReport {
    /// The age limit in use, after clamping.
    pub max_age_days: u32,
    pub removed_cache_files: usize,
    pub removed_temp_files: usize,
    pub pruned_backup_files: usize,
    /// Size of all removed files.
    pub freed_bytes: u64,
    pub remaining_cache_bytes: u64,
    /// Snapshots that can be listed for a restore.
    pub remaining_backup_count: usize,
}

pub fn clamp_max_age_days(requested: Option<u32>) -> u32 {
    requested.unwrap_or(DEFAULT_MAX_AGE_DAYS).clamp(MIN_MAX_AGE_DAYS, MAX_MAX_AGE_DAYS)
}

/// Removes files and keeps count. A file that cannot be removed, for example because a virus
/// scanner holds it open, stays where it is and does not stop the rest.
#[derive(Default)]
struct Remover {
    freed_bytes: u64,
    failed: usize,
    last_failure: Option<ErrorKind>,
}

impl Remover {
    /// Returns whether this call removed the file.
    fn remove(&mut self, path: &Path, size: u64) -> bool {
        match fs::remove_file(path) {
            Ok(()) => {
                self.freed_bytes = self.freed_bytes.saturating_add(size);
                true
            }
            Err(e) => {
                self.note_failure(e.kind());
                false
            }
        }
    }

    /// Like [`Self::remove`], if the file is still a regular one that `is_expired`. The folder
    /// listing it was found in can be outdated.
    fn remove_expired(&mut self, path: &Path, is_expired: impl Fn(&Metadata) -> bool) -> bool {
        match fs::symlink_metadata(path) {
            Ok(meta) => meta.is_file() && is_expired(&meta) && self.remove(path, meta.len()),
            Err(e) => {
                self.note_failure(e.kind());
                false
            }
        }
    }

    fn note_failure(&mut self, kind: ErrorKind) {
        // Somebody else removed it, which is just as well.
        if kind != ErrorKind::NotFound {
            self.failed += 1;
            self.last_failure = Some(kind);
        }
    }
}

/// `None` for a time that is unknown or after `now`.
fn age_of(meta: &Metadata, now: SystemTime) -> Option<Duration> {
    now.duration_since(meta.modified().ok()?).ok()
}

struct FoundFile {
    name: String,
    path: PathBuf,
    meta: Metadata,
}

/// Lists the regular files of a folder. The list is complete before anything is removed, since
/// removing files while reading a folder can make the system skip others. A missing folder, and
/// anything else in its place, has none.
fn regular_files(dir: &Path) -> std::io::Result<Vec<FoundFile>> {
    let mut files = Vec::new();
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(files),
        Err(e) => return Err(e),
    };
    for entry in entries {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else { continue };
        // Does not follow links.
        match entry.metadata() {
            Ok(meta) if meta.is_file() => files.push(FoundFile { name, path: entry.path(), meta }),
            Ok(_) => {}
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    }
    Ok(files)
}

/// Removes the temp files among `files` that belong to a document accepted by `is_ours`.
fn remove_temps(
    files: &[FoundFile],
    now: SystemTime,
    remover: &mut Remover,
    is_ours: impl Fn(&str) -> bool,
) -> usize {
    let is_stale = |meta: &Metadata| age_of(meta, now).is_some_and(|age| age >= STALE_TEMP_AGE);
    files
        .iter()
        .filter(|file| temp_target(&file.name).is_some_and(&is_ours) && is_stale(&file.meta))
        .filter(|file| remover.remove_expired(&file.path, is_stale))
        .count()
}

/// Compacts the files under `root`, as of `now`. `index` is the bookkeeping of the cache, if it is
/// loaded; it stays in step even when an error ends the work early.
///
/// `root` itself may be a link, since the OS or the user chose where it is. The caller holds the
/// store lock.
pub(crate) fn compact(
    root: &Path,
    max_age_days: Option<u32>,
    now: SystemTime,
    mut index: Option<&mut CacheIndex>,
) -> Result<StorageCompactionReport, BackupError> {
    let max_age_days = clamp_max_age_days(max_age_days);
    let max_age = DAY * max_age_days;
    let mut report = StorageCompactionReport { max_age_days, ..StorageCompactionReport::default() };
    let mut remover = Remover::default();

    report.removed_temp_files += remove_temps(&regular_files(root)?, now, &mut remover, |target| {
        [STATE_FILE, WINDOW_STATE_FILE].contains(&target)
    });

    let cache_dir = root.join(CACHE_DIR);
    if is_plain_dir(&cache_dir)? {
        let files = regular_files(&cache_dir)?;
        report.removed_temp_files += remove_temps(&files, now, &mut remover, is_cache_file_name);
        let is_expired = |meta: &Metadata| age_of(meta, now).is_some_and(|age| age > max_age);
        let oldest_kept = epoch_ms(now).saturating_sub(u64::from(max_age_days) * DAY.as_millis() as u64);
        for file in files.iter().filter(|file| is_cache_file_name(&file.name)) {
            // A use is not always recorded in the file, so the bookkeeping has a say too.
            let used_lately =
                index.as_ref().and_then(|i| i.last_used(&file.name)).is_some_and(|used| used >= oldest_kept);
            if !used_lately && is_expired(&file.meta) && remover.remove_expired(&file.path, is_expired) {
                report.removed_cache_files += 1;
                if let Some(index) = index.as_mut() {
                    index.remove(&file.name);
                }
            } else {
                report.remaining_cache_bytes = report.remaining_cache_bytes.saturating_add(file.meta.len());
            }
        }
    }

    let backup_dir = root.join(BACKUP_DIR);
    if is_plain_dir(&backup_dir)? {
        report.removed_temp_files +=
            remove_temps(&regular_files(&backup_dir)?, now, &mut remover, |target| {
                backup::validate_backup_id(target).is_ok()
            });
        backup::prune_backups(&backup_dir, epoch_ms(now), |path, size| {
            report.pruned_backup_files += usize::from(remover.remove(path, size));
        })?;
        report.remaining_backup_count = backup::list_backups(&backup_dir)?.len();
    }

    report.freed_bytes = remover.freed_bytes;
    if let Some(kind) = remover.last_failure {
        crate::log_warning(
            "storage",
            "storage_compaction_incomplete",
            format_args!("compaction could not remove {} files: {kind}", remover.failed),
        );
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backup::{BackupEntry, MAX_BACKUPS, MAX_BACKUP_BYTES};
    use crate::storage::{state_envelope, CacheLimits, JsonStore};
    use serde_json::{json, Value};
    use std::fs::File;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tempfile::TempDir;

    const CACHED: &str = "0123456789abcdef.json";
    const OTHER_CACHED: &str = "fedcba9876543210.json";
    const SNAPSHOT_MS: u64 = 1_700_000_000_000;
    const HOUR: Duration = Duration::from_secs(60 * 60);
    const MINUTE: Duration = Duration::from_secs(60);

    fn store_in(dir: &TempDir) -> JsonStore {
        JsonStore::new(dir.path().to_path_buf())
    }

    fn set_modified(path: &Path, time: SystemTime) {
        File::options().write(true).open(path).unwrap().set_modified(time).unwrap();
    }

    /// Writes `len` bytes to `name` below the data folder, last changed `age` ago.
    fn plant(dir: &TempDir, name: &str, len: usize, age: Duration) -> PathBuf {
        let path = dir.path().join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, vec![b'x'; len]).unwrap();
        set_modified(&path, SystemTime::now() - age);
        path
    }

    fn snapshot_name(n: u64) -> String {
        format!("state-backup-{}.json", SNAPSHOT_MS + n)
    }

    /// Plants `content` as the snapshot number `n`; higher numbers are newer.
    fn plant_snapshot(dir: &TempDir, n: u64, content: &[u8]) -> PathBuf {
        let path = plant(dir, &format!("backups/{}", snapshot_name(n)), 0, Duration::ZERO);
        fs::write(&path, content).unwrap();
        path
    }

    fn ids(store: &JsonStore) -> Vec<String> {
        store.list_backups().unwrap().into_iter().map(|entry: BackupEntry| entry.id).collect()
    }

    fn nothing_removed(max_age_days: u32) -> StorageCompactionReport {
        StorageCompactionReport { max_age_days, ..StorageCompactionReport::default() }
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

    // --- age limit ---

    #[test]
    fn the_age_limit_defaults_to_thirty_days() {
        assert_eq!(clamp_max_age_days(None), 30);
        assert_eq!(store_in(&tempfile::tempdir().unwrap()).compact(None), Ok(nothing_removed(30)));
    }

    #[test]
    fn the_age_limit_is_clamped() {
        for (requested, used) in [(0, 1), (1, 1), (2, 2), (364, 364), (365, 365), (366, 365), (u32::MAX, 365)] {
            assert_eq!(clamp_max_age_days(Some(requested)), used, "{requested}");
        }
    }

    #[test]
    fn redteam_an_age_limit_of_zero_keeps_what_was_used_today() {
        let dir = tempfile::tempdir().unwrap();
        let hot = plant(&dir, &format!("cache/{CACHED}"), 10, 23 * HOUR);
        let cold = plant(&dir, &format!("cache/{OTHER_CACHED}"), 10, 25 * HOUR);
        let report = store_in(&dir).compact(Some(0)).unwrap();
        assert_eq!((report.max_age_days, report.removed_cache_files), (1, 1));
        assert!(hot.exists() && !cold.exists());
    }

    #[test]
    fn redteam_a_huge_age_limit_does_not_overflow() {
        let dir = tempfile::tempdir().unwrap();
        let kept = plant(&dir, &format!("cache/{CACHED}"), 10, 364 * DAY);
        let removed = plant(&dir, &format!("cache/{OTHER_CACHED}"), 10, 366 * DAY);
        let report = store_in(&dir).compact(Some(u32::MAX)).unwrap();
        assert_eq!((report.max_age_days, report.removed_cache_files), (365, 1));
        assert!(kept.exists() && !removed.exists());
    }

    // --- cache ---

    #[test]
    fn expired_responses_go_and_recent_ones_stay() {
        let dir = tempfile::tempdir().unwrap();
        let recent = plant(&dir, &format!("cache/{CACHED}"), 7, 29 * DAY);
        let expired = plant(&dir, &format!("cache/{OTHER_CACHED}"), 11, 31 * DAY);
        let expected = StorageCompactionReport {
            removed_cache_files: 1,
            freed_bytes: 11,
            remaining_cache_bytes: 7,
            ..nothing_removed(30)
        };
        assert_eq!(store_in(&dir).compact(None), Ok(expected));
        assert!(recent.exists() && !expired.exists());
    }

    #[test]
    fn a_response_exactly_at_the_limit_stays() {
        let dir = tempfile::tempdir().unwrap();
        let now = SystemTime::UNIX_EPOCH + 20_000 * DAY;
        let path = plant(&dir, &format!("cache/{CACHED}"), 5, Duration::ZERO);
        set_modified(&path, now - 30 * DAY);
        assert_eq!(compact(dir.path(), None, now, None).unwrap().removed_cache_files, 0);
        assert_eq!(compact(dir.path(), None, now + MINUTE, None).unwrap().removed_cache_files, 1);
    }

    #[test]
    fn a_response_from_the_future_stays() {
        let dir = tempfile::tempdir().unwrap();
        let path = plant(&dir, &format!("cache/{CACHED}"), 5, Duration::ZERO);
        set_modified(&path, SystemTime::now() + 400 * DAY);
        assert_eq!(store_in(&dir).compact(Some(1)).unwrap().removed_cache_files, 0);
        assert!(path.exists());
    }

    #[test]
    fn a_response_read_just_now_stays_even_if_its_file_looks_old() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.set_cache("key", &json!({ "body": 1 })).unwrap();
        let file = fs::read_dir(dir.path().join(CACHE_DIR)).unwrap().next().unwrap().unwrap().path();
        set_modified(&file, SystemTime::now() - 100 * DAY);
        assert_eq!(store.compact(None).unwrap().removed_cache_files, 0);
        assert!(store.get_cache("key").unwrap().is_some());
    }

    #[test]
    fn the_cache_bookkeeping_follows_a_compaction() {
        let dir = tempfile::tempdir().unwrap();
        for n in 0..4 {
            plant(&dir, &format!("cache/{n:016x}.json"), 10, 40 * DAY);
        }
        let limits = CacheLimits { max_entries: 4, max_total_bytes: 10_000, max_entry_bytes: 1_000 };
        let store = JsonStore::with_cache_limits(dir.path().to_path_buf(), limits);
        // Loads the bookkeeping, and evicts one entry to make room.
        store.set_cache("a", &json!({})).unwrap();
        assert_eq!(store.compact(None).unwrap().removed_cache_files, 3);
        // Entries that were still counted would push "a" out here.
        for key in ["b", "c", "d"] {
            store.set_cache(key, &json!({})).unwrap();
        }
        for key in ["a", "b", "c", "d"] {
            assert!(store.get_cache(key).unwrap().is_some(), "{key}");
        }
    }

    #[test]
    fn a_removed_response_is_a_miss_and_can_be_stored_again() {
        let dir = tempfile::tempdir().unwrap();
        store_in(&dir).set_cache("key", &json!({ "body": 1 })).unwrap();
        let file = fs::read_dir(dir.path().join(CACHE_DIR)).unwrap().next().unwrap().unwrap().path();
        set_modified(&file, SystemTime::now() - 100 * DAY);
        let store = store_in(&dir);
        assert_eq!(store.compact(None).unwrap().removed_cache_files, 1);
        assert_eq!(store.get_cache("key"), Ok(None));
        store.set_cache("key", &json!({ "body": 2 })).unwrap();
        assert_eq!(store.get_cache("key"), Ok(Some(json!({ "body": 2 }))));
    }

    #[test]
    fn foreign_files_and_folders_in_the_cache_stay() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["readme.txt", "0123.json", "0123456789ABCDEF.json", "0123456789abcdef.json.bak"] {
            plant(&dir, &format!("cache/{name}"), 10, 400 * DAY);
        }
        plant(&dir, &format!("cache/nested/{CACHED}"), 10, 400 * DAY);
        // Not `CACHED`, which is a name from the list above where case is ignored.
        fs::create_dir(dir.path().join("cache").join(OTHER_CACHED)).unwrap();
        assert_eq!(store_in(&dir).compact(Some(1)), Ok(nothing_removed(1)));
        assert_eq!(fs::read_dir(dir.path().join(CACHE_DIR)).unwrap().count(), 6);
    }

    // --- temp files ---

    fn temp_names() -> [String; 4] {
        [
            ".state.json.1.tmp".to_string(),
            ".window-state.json.22.tmp".to_string(),
            format!("backups/.{}.1.tmp", snapshot_name(0)),
            format!("cache/.{CACHED}.1.tmp"),
        ]
    }

    #[test]
    fn orphaned_temp_files_go_from_every_folder() {
        let dir = tempfile::tempdir().unwrap();
        let paths = temp_names().map(|name| plant(&dir, &name, 5, 61 * MINUTE));
        let expected =
            StorageCompactionReport { removed_temp_files: 4, freed_bytes: 20, ..nothing_removed(30) };
        assert_eq!(store_in(&dir).compact(None), Ok(expected));
        assert!(paths.iter().all(|path| !path.exists()));
    }

    #[test]
    fn young_temp_files_stay() {
        let dir = tempfile::tempdir().unwrap();
        let paths = temp_names().map(|name| plant(&dir, &name, 5, 59 * MINUTE));
        assert_eq!(store_in(&dir).compact(Some(1)), Ok(nothing_removed(1)));
        assert!(paths.iter().all(|path| path.exists()));
    }

    #[test]
    fn temp_files_from_the_future_stay() {
        let dir = tempfile::tempdir().unwrap();
        for name in temp_names() {
            let path = plant(&dir, &name, 5, Duration::ZERO);
            set_modified(&path, SystemTime::now() + 2 * HOUR);
        }
        assert_eq!(store_in(&dir).compact(None).unwrap().removed_temp_files, 0);
    }

    #[test]
    fn foreign_temp_files_stay() {
        let dir = tempfile::tempdir().unwrap();
        let mut paths = Vec::new();
        for name in ["a.tmp", ".other.json.1.tmp", ".state.json.tmp", ".state.json.x.tmp", "state.json.1.tmp"] {
            for folder in ["", "backups/", "cache/"] {
                paths.push(plant(&dir, &format!("{folder}{name}"), 5, 400 * DAY));
            }
        }
        assert_eq!(store_in(&dir).compact(None), Ok(nothing_removed(30)));
        assert!(paths.iter().all(|path| path.exists()));
    }

    // --- backups ---

    #[test]
    fn surplus_snapshots_go_oldest_first() {
        let dir = tempfile::tempdir().unwrap();
        for n in 0..8 {
            plant_snapshot(&dir, n, b"{}");
        }
        let store = store_in(&dir);
        let expected = StorageCompactionReport {
            pruned_backup_files: 3,
            freed_bytes: 6,
            remaining_backup_count: MAX_BACKUPS,
            ..nothing_removed(30)
        };
        assert_eq!(store.compact(None), Ok(expected));
        assert_eq!(ids(&store), [7, 6, 5, 4, 3].map(snapshot_name));
    }

    #[test]
    fn snapshots_within_the_limit_stay_however_old() {
        let dir = tempfile::tempdir().unwrap();
        for n in 0..MAX_BACKUPS as u64 {
            let path = plant_snapshot(&dir, n, b"{}");
            set_modified(&path, SystemTime::now() - 1000 * DAY);
        }
        let report = store_in(&dir).compact(Some(1)).unwrap();
        assert_eq!((report.pruned_backup_files, report.remaining_backup_count), (0, MAX_BACKUPS));
    }

    #[test]
    fn redteam_damaged_snapshots_do_not_push_out_the_last_good_one() {
        let dir = tempfile::tempdir().unwrap();
        plant_snapshot(&dir, 0, b"{}");
        plant_snapshot(&dir, 1, br#"{"good":true}"#);
        for n in 2..8 {
            plant_snapshot(&dir, n, b"{ damaged");
        }
        let store = store_in(&dir);
        assert_eq!(store.compact(None).unwrap().pruned_backup_files, 3);
        assert_eq!(ids(&store), [7, 6, 5, 4, 1].map(snapshot_name));
    }

    #[test]
    fn nothing_is_pruned_when_no_snapshot_is_good() {
        let dir = tempfile::tempdir().unwrap();
        for n in 0..8 {
            plant_snapshot(&dir, n, b"{ damaged");
        }
        let report = store_in(&dir).compact(None).unwrap();
        assert_eq!((report.pruned_backup_files, report.remaining_backup_count), (0, 8));
    }

    #[test]
    fn redteam_snapshots_from_the_future_do_not_push_out_the_latest_one() {
        let dir = tempfile::tempdir().unwrap();
        plant_snapshot(&dir, 0, b"{}");
        for n in 1..=6 {
            plant_snapshot(&dir, 90_000_000_000_000 + n, b"{}");
        }
        let store = store_in(&dir);
        assert_eq!(store.compact(None).unwrap().pruned_backup_files, 2);
        assert!(ids(&store).contains(&snapshot_name(0)));
    }

    #[test]
    fn foreign_empty_and_oversized_backup_files_stay() {
        let dir = tempfile::tempdir().unwrap();
        let foreign = plant(&dir, "backups/notes.json", 5, 400 * DAY);
        let empty = plant_snapshot(&dir, 0, b"");
        let oversized = plant_snapshot(&dir, 1, b"");
        // Sparse, so it takes no real space.
        File::options().write(true).open(&oversized).unwrap().set_len(MAX_BACKUP_BYTES + 1).unwrap();
        for n in 2..8 {
            plant_snapshot(&dir, n, b"{}");
        }
        assert_eq!(store_in(&dir).compact(None).unwrap().pruned_backup_files, 1);
        assert!([foreign, empty, oversized].iter().all(|path| path.exists()));
    }

    // --- missing and unusual folders ---

    #[test]
    fn a_missing_data_folder_is_fine_and_is_not_created() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("missing");
        assert_eq!(JsonStore::new(root.clone()).compact(None), Ok(nothing_removed(30)));
        assert!(!root.exists());
    }

    #[test]
    fn missing_and_empty_subfolders_are_fine() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(store_in(&dir).compact(None), Ok(nothing_removed(30)));
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
        fs::create_dir(dir.path().join(CACHE_DIR)).unwrap();
        fs::create_dir(dir.path().join(BACKUP_DIR)).unwrap();
        assert_eq!(store_in(&dir).compact(None), Ok(nothing_removed(30)));
    }

    #[test]
    fn files_in_place_of_folders_stay() {
        let dir = tempfile::tempdir().unwrap();
        let paths = [CACHE_DIR, BACKUP_DIR].map(|name| plant(&dir, name, 5, 400 * DAY));
        assert_eq!(store_in(&dir).compact(None), Ok(nothing_removed(30)));
        assert!(paths.iter().all(|path| path.exists()));
    }

    // --- links ---

    #[test]
    fn redteam_linked_folders_are_not_entered() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        plant(&outside, CACHED, 10, 400 * DAY);
        plant(&outside, &format!(".{CACHED}.1.tmp"), 10, 400 * DAY);
        plant(&outside, &format!(".{}.1.tmp", snapshot_name(0)), 10, 400 * DAY);
        for n in 0..8 {
            fs::write(outside.path().join(snapshot_name(n)), b"{}").unwrap();
        }
        link_dir(outside.path(), &dir.path().join(CACHE_DIR));
        link_dir(outside.path(), &dir.path().join(BACKUP_DIR));
        assert_eq!(store_in(&dir).compact(Some(1)), Ok(nothing_removed(1)));
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 11);
        assert!(fs::symlink_metadata(dir.path().join(CACHE_DIR)).is_ok(), "the link itself stays too");
    }

    #[test]
    fn redteam_links_named_like_our_files_are_not_followed() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let target = plant(&outside, "target", 10, 400 * DAY);
        fs::create_dir(dir.path().join(CACHE_DIR)).unwrap();
        fs::create_dir(dir.path().join(BACKUP_DIR)).unwrap();
        let mut names = temp_names().to_vec();
        names.push(format!("cache/{CACHED}"));
        names.extend((0..8).map(|n| format!("backups/{}", snapshot_name(n))));
        for name in &names {
            if !link_file(&target, &dir.path().join(name)) {
                return;
            }
        }
        assert_eq!(store_in(&dir).compact(Some(1)), Ok(nothing_removed(1)));
        assert_eq!(fs::read(&target).unwrap(), b"xxxxxxxxxx");
        for name in &names {
            assert!(fs::symlink_metadata(dir.path().join(name)).unwrap().is_symlink(), "{name}");
        }
    }

    #[test]
    fn redteam_junctions_named_like_our_files_are_not_followed() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        plant(&outside, CACHED, 10, 400 * DAY);
        fs::create_dir(dir.path().join(CACHE_DIR)).unwrap();
        link_dir(outside.path(), &dir.path().join("cache").join(CACHED));
        link_dir(outside.path(), &dir.path().join(".state.json.1.tmp"));
        assert_eq!(store_in(&dir).compact(Some(1)), Ok(nothing_removed(1)));
        assert!(outside.path().join(CACHED).exists());
    }

    // --- state ---

    #[test]
    fn the_state_and_its_revision_stay_as_they_are() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state(&state_envelope(&json!({ "stars": ["a/b"] }), 41, 7)).unwrap();
        let corrupt = plant(&dir, "state.corrupt.json", 9, 400 * DAY);
        let state = dir.path().join(STATE_FILE);
        set_modified(&state, SystemTime::now() - 400 * DAY);
        let before = (fs::read(&state).unwrap(), fs::metadata(&state).unwrap().modified().unwrap());
        plant(&dir, ".state.json.1.tmp", 5, DAY);
        assert_eq!(store.compact(Some(1)).unwrap().removed_temp_files, 1);
        assert_eq!((fs::read(&state).unwrap(), fs::metadata(&state).unwrap().modified().unwrap()), before);
        assert_eq!(store.load_stored_state().unwrap().unwrap().revision, 41);
        assert!(corrupt.exists());
        // Conflicts are still noticed.
        assert!(store.save_state_checked(&state_envelope(&json!({}), 40, 8), Some(40)).is_err());
        store.save_state_checked(&state_envelope(&json!({}), 42, 8), Some(41)).unwrap();
    }

    #[test]
    fn a_damaged_state_is_left_for_the_next_load() {
        let dir = tempfile::tempdir().unwrap();
        let state = plant(&dir, STATE_FILE, 9, 400 * DAY);
        assert_eq!(store_in(&dir).compact(Some(1)), Ok(nothing_removed(1)));
        assert_eq!(fs::read(state).unwrap(), b"xxxxxxxxx");
    }

    // --- report ---

    #[test]
    fn the_report_matches_the_health_report_and_a_second_run_finds_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.set_cache("key", &json!({ "body": 1 })).unwrap();
        plant(&dir, &format!("cache/{CACHED}"), 10, 40 * DAY);
        for n in 0..7 {
            plant_snapshot(&dir, n, b"{}");
        }
        for name in temp_names() {
            plant(&dir, &name, 5, DAY);
        }
        let first = store.compact(None).unwrap();
        assert_eq!((first.removed_cache_files, first.removed_temp_files, first.pruned_backup_files), (1, 4, 2));
        assert_eq!(first.freed_bytes, 10 + 4 * 5 + 2 * 2);
        let health = store.health().unwrap();
        assert_eq!(first.remaining_cache_bytes, health.cache_total_bytes);
        assert_eq!(first.remaining_backup_count, health.backup_count);
        assert_eq!(health.temp_file_count, 0);
        let unchanged = StorageCompactionReport {
            remaining_cache_bytes: first.remaining_cache_bytes,
            remaining_backup_count: first.remaining_backup_count,
            ..nothing_removed(30)
        };
        assert_eq!(store.compact(None), Ok(unchanged));
    }

    #[test]
    fn the_report_has_exactly_the_documented_fields() {
        let report = StorageCompactionReport {
            max_age_days: 30,
            removed_cache_files: 1,
            removed_temp_files: 2,
            pruned_backup_files: 3,
            freed_bytes: 4,
            remaining_cache_bytes: 5,
            remaining_backup_count: 6,
        };
        let value = serde_json::to_value(&report).unwrap();
        assert_eq!(
            value,
            json!({
                "maxAgeDays": 30,
                "removedCacheFiles": 1,
                "removedTempFiles": 2,
                "prunedBackupFiles": 3,
                "freedBytes": 4,
                "remainingCacheBytes": 5,
                "remainingBackupCount": 6,
            })
        );
        assert_eq!(serde_json::from_value::<StorageCompactionReport>(value).unwrap(), report);
    }

    #[test]
    fn redteam_the_report_reveals_neither_paths_nor_stored_data() {
        let home = tempfile::tempdir().unwrap();
        let store = JsonStore::new(home.path().join("alice").join("dev.asterism.desktop"));
        store.save_state(&json!({ "token": "ghp_secret_value", "notes": "private" })).unwrap();
        store.create_backup().unwrap();
        store.set_cache("https://api.github.com/?token=ghp_secret_value", &json!({ "body": "private" })).unwrap();
        let report = store.compact(None).unwrap();
        assert!(report.remaining_cache_bytes > 0 && report.remaining_backup_count == 1);
        let Value::Object(fields) = serde_json::to_value(&report).unwrap() else { panic!("not an object") };
        assert!(fields.values().all(Value::is_u64), "{fields:?}");
        let text = serde_json::to_string(&report).unwrap().to_lowercase();
        let home_name = home.path().file_name().unwrap().to_str().unwrap().to_lowercase();
        for private in [home_name.as_str(), "alice", "ghp_", "token", "secret", "github", "/", "\\"] {
            assert!(!text.contains(private), "{private}");
        }
    }

    /// Decides whether files in a folder can be removed. Returns false where that has no effect, as
    /// for root.
    #[cfg(unix)]
    fn set_locked(folder: &Path, locked: bool) -> bool {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(folder, fs::Permissions::from_mode(if locked { 0o500 } else { 0o700 })).unwrap();
        !locked || File::create(folder.join("probe")).is_err()
    }

    #[test]
    fn a_file_that_cannot_be_removed_is_kept_in_the_count() {
        let dir = tempfile::tempdir().unwrap();
        let stuck = plant(&dir, &format!("cache/{CACHED}"), 10, 40 * DAY);
        #[cfg(windows)]
        let holder = {
            use std::os::windows::fs::OpenOptionsExt;
            // Others may read, but not delete.
            File::options().read(true).share_mode(1).open(&stuck).unwrap()
        };
        #[cfg(unix)]
        if !set_locked(stuck.parent().unwrap(), true) {
            return;
        }
        let store = store_in(&dir);
        let expected = StorageCompactionReport { remaining_cache_bytes: 10, ..nothing_removed(30) };
        assert_eq!(store.compact(None), Ok(expected));
        let events = crate::diagnostics::recent_errors();
        assert!(events.iter().any(|event| event.code == "storage_compaction_incomplete"));

        #[cfg(windows)]
        drop(holder);
        #[cfg(unix)]
        set_locked(stuck.parent().unwrap(), false);
        assert_eq!(store.compact(None).unwrap().removed_cache_files, 1);
    }

    // --- concurrency ---

    #[test]
    fn concurrent_reads_writes_and_compactions_lose_nothing() {
        const ROUNDS: u64 = 25;
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state_envelope(&json!({ "n": 0 }), 1, 1).unwrap();
        for n in 0..50 {
            plant(&dir, &format!("cache/{n:016x}.json"), 10, 40 * DAY);
        }
        for name in temp_names() {
            plant(&dir, &name, 5, DAY);
        }
        let (removed_cache, removed_temps) = (AtomicUsize::new(0), AtomicUsize::new(0));
        std::thread::scope(|scope| {
            scope.spawn(|| {
                for n in 1..=ROUNDS {
                    let state = state_envelope(&json!({ "n": n }), n + 1, n + 1);
                    store.save_state_checked(&state, Some(n)).unwrap();
                }
            });
            for writer in 0..2 {
                let store = &store;
                scope.spawn(move || {
                    for n in 0..ROUNDS {
                        let (key, entry) = (format!("{writer}-{n}"), json!({ "body": n }));
                        store.set_cache(&key, &entry).unwrap();
                        assert_eq!(store.get_cache(&key), Ok(Some(entry)), "{key}");
                    }
                });
            }
            scope.spawn(|| {
                for _ in 0..ROUNDS {
                    let state = store.load_stored_state().unwrap().unwrap();
                    assert_eq!(state.state["n"].as_u64().unwrap() + 1, state.revision);
                    store.create_backup().unwrap();
                }
            });
            for _ in 0..2 {
                scope.spawn(|| {
                    for _ in 0..ROUNDS {
                        let report = store.compact(Some(1)).unwrap();
                        removed_cache.fetch_add(report.removed_cache_files, Ordering::Relaxed);
                        removed_temps.fetch_add(report.removed_temp_files, Ordering::Relaxed);
                        assert!(report.remaining_backup_count <= MAX_BACKUPS);
                    }
                });
            }
        });
        // Every expired response was counted by exactly one compaction. Saves, backups and the cache
        // sweep their own leftovers too, so only the window geometry's is certain to be counted.
        assert_eq!(removed_cache.into_inner(), 50);
        assert!((1..=4).contains(&removed_temps.into_inner()));
        let state = store.load_stored_state().unwrap().unwrap();
        assert_eq!((state.revision, &state.state), (ROUNDS + 1, &json!({ "n": ROUNDS })));
        let health = store.health().unwrap();
        assert_eq!((health.cache_entry_count, health.temp_file_count), (2 * ROUNDS as usize, 0));
        assert!(!health.has_corrupt_state);
    }

    #[test]
    fn compaction_never_disturbs_a_window_geometry_write() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        let target = dir.path().join(WINDOW_STATE_FILE);
        std::thread::scope(|scope| {
            // Written without the store lock, like the real geometry.
            let writer = scope.spawn(|| {
                for n in 0..40 {
                    crate::storage::atomic_write(&target, format!("{{\"n\":{n}}}").as_bytes()).unwrap();
                }
            });
            while !writer.is_finished() {
                assert_eq!(store.compact(Some(0)).unwrap().removed_temp_files, 0);
            }
        });
        assert_eq!(fs::read(target).unwrap(), b"{\"n\":39}");
    }

    #[test]
    fn concurrent_restores_and_compactions_never_lower_the_revision() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.save_state_envelope(&json!({ "n": 1 }), 10, 10).unwrap();
        std::thread::scope(|scope| {
            let compactor = scope.spawn(|| {
                for _ in 0..40 {
                    store.compact(Some(1)).unwrap();
                }
            });
            let mut last = 10;
            for _ in 0..10 {
                let id = store.create_backup().unwrap().id;
                let revision = store.restore_backup(&id).unwrap().revision;
                assert!(revision > last);
                last = revision;
            }
            compactor.join().unwrap();
        });
        assert_eq!(store.load_stored_state().unwrap().unwrap().state, json!({ "n": 1 }));
    }
}
