//! Desktop-local folder binding and bounded I/O for the shared Gist snapshot format.

mod directory;

use directory::Directory;
use serde::{de, Deserialize, Deserializer, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

use crate::{backup, AppState};

const FILE: &str = "asterism-sync-v1.json";
const STEM: &str = "asterism-sync-v1";
const SETTINGS: &str = "sync-folder.local.json";
const MAX_BYTES: usize = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES: usize = 16 * 1024 * 1024;
const MAX_CONFLICTS: usize = 12;
const MAX_ENTRIES: usize = 20_000;
const INVALID_PATH: &str = "sync_folder_invalid_path";
const INVALID_FILE: &str = "sync_folder_invalid_file";
const MISSING: &str = "sync_folder_missing";
const TOO_LARGE: &str = "sync_folder_too_large";
const SENSITIVE: &str = "sync_folder_sensitive";
const IO: &str = "sync_folder_io";
const CHANGED: &str = "sync_folder_changed";

// Tauri runs a single instance. Serialize IPC across its blocking worker threads.
static SERIAL: Mutex<()> = Mutex::new(());
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Binding {
    path: PathBuf,
    id: String,
    automatic: bool,
    synced_at: Option<u64>,
    base: Option<Value>,
    merged: Vec<[u8; 32]>,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Change {
    Bind { path: PathBuf },
    Automatic { enabled: bool },
    Clear,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    path: Option<PathBuf>,
    automatic: bool,
    exists: bool,
    file: Option<FileStatus>,
    conflicts: usize,
    pending_conflicts: usize,
    synced_at: Option<u64>,
    problem: Option<&'static str>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct FileStatus {
    bytes: u64,
    modified_at: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    revision: String,
    base_revision: String,
    main: Option<String>,
    conflicts: Vec<String>,
    base: Option<Value>,
}

struct Files {
    main: Option<String>,
    pending: Vec<String>,
    digests: Vec<[u8; 32]>,
}

fn now_ms(time: SystemTime) -> Option<u64> {
    time.duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis()
        .try_into()
        .ok()
}

fn validate_path(path: &Path, app_dir: &Path) -> Result<()> {
    let mut parts = path.components();
    #[cfg(windows)]
    if !matches!(parts.next(), Some(Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_)))
    {
        return Err(INVALID_PATH);
    }
    if parts.next() != Some(Component::RootDir) || path.starts_with(app_dir) {
        return Err(INVALID_PATH);
    }
    let mut names = parts
        .map(|part| match part {
            Component::Normal(name) => name.to_str().ok_or(INVALID_PATH),
            _ => Err(INVALID_PATH),
        })
        .peekable();
    let first = names.next().ok_or(INVALID_PATH)??;
    let first_lower = first.to_ascii_lowercase();
    #[cfg(unix)]
    if matches!(
        first_lower.as_str(),
        "bin"
            | "boot"
            | "dev"
            | "etc"
            | "lib"
            | "lib32"
            | "lib64"
            | "proc"
            | "root"
            | "run"
            | "sbin"
            | "sys"
            | "usr"
            | "var"
            | "private"
            | "system"
            | "library"
            | "applications"
            | "opt"
            | "srv"
    ) {
        return Err(INVALID_PATH);
    }
    #[cfg(windows)]
    if matches!(
        first_lower.as_str(),
        "windows"
            | "windows.old"
            | "program files"
            | "program files (x86)"
            | "programdata"
            | "system volume information"
            | "$recycle.bin"
            | "recovery"
            | "perflogs"
            | "config.msi"
    ) {
        return Err(INVALID_PATH);
    }
    if matches!(
        first_lower.as_str(),
        "home" | "users" | "volumes" | "media" | "mnt" | "tmp"
    ) && names.peek().is_none()
    {
        return Err(INVALID_PATH);
    }
    for name in std::iter::once(Ok(first)).chain(names) {
        let name = name?;
        if name.chars().any(char::is_control)
            || matches!(
                name.to_ascii_lowercase().as_str(),
                ".ssh"
                    | ".gnupg"
                    | ".aws"
                    | ".config"
                    | ".local"
                    | ".kube"
                    | "appdata"
                    | "keychains"
            )
        {
            return Err(INVALID_PATH);
        }
        #[cfg(windows)]
        if name.contains([':', '<', '>', '"', '|', '?', '*'])
            || name.ends_with(['.', ' '])
            || crate::vault_export::is_reserved_name(name)
        {
            return Err(INVALID_PATH);
        }
    }
    Ok(())
}

/// Reject duplicate object keys before they can hide an earlier credential field.
struct UniqueJson(Value);

impl<'de> Deserialize<'de> for UniqueJson {
    fn deserialize<D: Deserializer<'de>>(decoder: D) -> std::result::Result<Self, D::Error> {
        struct JsonVisitor;
        impl<'de> de::Visitor<'de> for JsonVisitor {
            type Value = Value;

            fn expecting(&self, fmt: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                fmt.write_str("JSON with unique keys")
            }

            fn visit_map<A: de::MapAccess<'de>>(
                self,
                mut input: A,
            ) -> std::result::Result<Value, A::Error> {
                let mut map = serde_json::Map::new();
                while let Some((key, UniqueJson(value))) = input.next_entry()? {
                    if map.insert(key, value).is_some() {
                        return Err(de::Error::custom(INVALID_FILE));
                    }
                }
                Ok(Value::Object(map))
            }

            fn visit_seq<A: de::SeqAccess<'de>>(
                self,
                mut input: A,
            ) -> std::result::Result<Value, A::Error> {
                let mut rows = Vec::new();
                while let Some(UniqueJson(value)) = input.next_element()? {
                    rows.push(value);
                }
                Ok(Value::Array(rows))
            }

            fn visit_bool<E: de::Error>(self, value: bool) -> std::result::Result<Value, E> {
                Ok(value.into())
            }
            fn visit_i64<E: de::Error>(self, value: i64) -> std::result::Result<Value, E> {
                Ok(value.into())
            }
            fn visit_u64<E: de::Error>(self, value: u64) -> std::result::Result<Value, E> {
                Ok(value.into())
            }
            fn visit_f64<E: de::Error>(self, value: f64) -> std::result::Result<Value, E> {
                Ok(value.into())
            }
            fn visit_str<E: de::Error>(self, value: &str) -> std::result::Result<Value, E> {
                Ok(value.into())
            }
            fn visit_unit<E: de::Error>(self) -> std::result::Result<Value, E> {
                Ok(Value::Null)
            }
        }
        decoder.deserialize_any(JsonVisitor).map(Self)
    }
}

fn known_credential(text: &str) -> bool {
    const PREFIXES: &[&str] = &[
        "ghp_",
        "gho_",
        "ghu_",
        "ghs_",
        "ghr_",
        "github_pat_",
        "sk-",
        "gsk_",
        "xai-",
        "AIza",
        "AKIA",
    ];
    text.split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '_' | '-'))
        .any(|word| {
            PREFIXES.iter().any(|prefix| {
                word.strip_prefix(prefix)
                    .is_some_and(|suffix| suffix.len() >= 16)
            })
        })
}

fn payload(text: &str) -> Result<Value> {
    if text.len() > MAX_BYTES {
        return Err(TOO_LARGE);
    }
    let UniqueJson(data) = serde_json::from_str(text).map_err(|_| INVALID_FILE)?;
    let mut nodes = vec![&data];
    while let Some(node) = nodes.pop() {
        match node {
            Value::Object(map) => {
                for (key, value) in map {
                    if known_credential(key)
                        || backup::is_sensitive_key(key)
                        || matches!(
                            key.to_ascii_lowercase()
                                .replace(['_', '-', ' '], "")
                                .as_str(),
                            "token"
                                | "secret"
                                | "credential"
                                | "credentials"
                                | "syncfolder"
                                | "syncfolderpath"
                        )
                    {
                        return Err(SENSITIVE);
                    }
                    nodes.push(value);
                }
            }
            Value::Array(items) => nodes.extend(items),
            Value::String(text) if known_credential(text) => return Err(SENSITIVE),
            _ => {}
        }
    }
    let object = data.as_object().ok_or(INVALID_FILE)?;
    const FIELDS: &[&str] = &[
        "schemaVersion",
        "updatedAt",
        "device",
        "tastemakers",
        "removedTastemakers",
        "excludedTastemakers",
        "decisions",
        "decisionAnnotations",
        "tasteMemory",
        "collections",
        "usageStatus",
        "smartLists",
        "savedViews",
        "starHistory",
        "removedCollections",
        "removedSavedViews",
        "decisionRemovedAt",
        "tagRemovedAt",
        "collectionMemberRemovedAt",
        "curationRules",
        "readingQueue",
        "smartCollections",
        "preferences",
    ];
    if data.get("schemaVersion").and_then(Value::as_u64) != Some(1)
        || !data.get("decisions").is_some_and(Value::is_array)
        || !data.get("tastemakers").is_some_and(Value::is_array)
        || !data.get("tasteMemory").is_some_and(Value::is_object)
        || object.keys().any(|key| !FIELDS.contains(&key.as_str()))
    {
        return Err(INVALID_FILE);
    }
    Ok(data)
}

fn binding(root: &Path) -> Result<Option<Binding>> {
    match File::open(root.join(SETTINGS)) {
        Ok(file) => serde_json::from_reader(file.take((MAX_BYTES + 8192) as u64)).map_err(|_| IO),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(IO),
    }
}

fn save_binding(root: &Path, binding: Option<&Binding>) -> Result<()> {
    fs::create_dir_all(root).map_err(|_| IO)?;
    let mut file = tempfile::NamedTempFile::new_in(root).map_err(|_| IO)?;
    serde_json::to_writer(&mut file, &binding).map_err(|_| IO)?;
    file.as_file().sync_all().map_err(|_| IO)?;
    file.persist(root.join(SETTINGS)).map_err(|_| IO)?;
    Ok(())
}

fn open(binding: &Binding, root: &Path) -> Result<Directory> {
    open_path(&binding.path, root)
}

fn open_path(path: &Path, root: &Path) -> Result<Directory> {
    validate_path(path, root)?;
    let dir = Directory::open(path).map_err(directory::path_error)?;
    #[cfg(windows)]
    {
        // Resolve case and legacy 8.3 aliases only after pinning every component.
        let real = path.canonicalize().map_err(directory::path_error)?;
        let text = real
            .to_str()
            .and_then(|s| s.strip_prefix(r"\\?\"))
            .ok_or(INVALID_PATH)?;
        let target = Path::new(text);
        let local = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
        let local = local.to_str().ok_or(INVALID_PATH)?;
        let local = local.strip_prefix(r"\\?\").unwrap_or(local);
        let local = local.to_ascii_lowercase();
        let target_lower = text.to_ascii_lowercase();
        validate_path(target, Path::new(&local))?;
        if Path::new(&target_lower).starts_with(Path::new(&local)) {
            return Err(INVALID_PATH);
        }
    }
    Ok(dir)
}

fn conflict_name(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    if name.chars().any(char::is_control) || name.contains([':', '\\', '/']) {
        return false;
    }
    let Some(suffix) = name
        .strip_prefix(STEM)
        .and_then(|name| name.strip_suffix(".json"))
    else {
        return false;
    };
    // Dropbox, Syncthing, and the machine-name suffix OneDrive uses on JSON files.
    suffix.contains("conflicted copy")
        || suffix.starts_with(".sync-conflict-")
        || suffix
            .strip_prefix('-')
            .is_some_and(|device| !device.is_empty())
}

fn conflict_names(dir: &Directory) -> Result<Vec<String>> {
    let mut conflicts = Vec::new();
    dir.for_names(|name| {
        if name.eq_ignore_ascii_case(".asterism-sync-v1.json.icloud") {
            return Err(MISSING);
        }
        if conflict_name(name) {
            if conflicts.len() == MAX_CONFLICTS {
                return Err(TOO_LARGE);
            }
            conflicts.push(name.to_owned());
        }
        Ok(())
    })?;
    conflicts.sort_unstable();
    Ok(conflicts)
}

fn read_text(file: File) -> Result<String> {
    let mut text = String::new();
    file.take((MAX_BYTES + 1) as u64)
        .read_to_string(&mut text)
        .map_err(|_| INVALID_FILE)?;
    if text.len() > MAX_BYTES {
        return Err(TOO_LARGE);
    }
    Ok(text)
}

fn files(dir: &Directory, merged: &[[u8; 32]]) -> Result<Files> {
    let main = dir.read(FILE)?.map(read_text).transpose()?;
    let mut bytes = main.as_ref().map_or(0, String::len);
    let mut pending = Vec::new();
    let mut digests = Vec::new();
    for name in conflict_names(dir)? {
        let text = read_text(dir.read(&name)?.ok_or(CHANGED)?)?;
        bytes += text.len();
        if bytes > MAX_TOTAL_BYTES {
            return Err(TOO_LARGE);
        }
        let hash: [u8; 32] = Sha256::digest(text.as_bytes()).into();
        if !merged.contains(&hash) && !digests.contains(&hash) {
            pending.push(text);
        }
        digests.push(hash);
    }
    Ok(Files {
        main,
        pending,
        digests,
    })
}

fn revision(id: &str, files: &Files) -> String {
    let mut hash = Sha256::new();
    hash.update(id);
    if let Some(main) = &files.main {
        hash.update([1]);
        hash.update(Sha256::digest(main.as_bytes()));
    }
    hash.update([0]);
    for digest in &files.digests {
        hash.update(digest);
    }
    hash.finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn status(root: &Path, binding: Option<&Binding>) -> Status {
    let mut status = Status {
        path: None,
        automatic: false,
        exists: false,
        file: None,
        conflicts: 0,
        pending_conflicts: 0,
        synced_at: None,
        problem: None,
    };
    if let Some(binding) = binding {
        status.path = Some(binding.path.clone());
        status.automatic = binding.automatic;
        status.synced_at = binding.synced_at;
        let scanned = (|| {
            let dir = open(binding, root)?;
            status.exists = true;
            status.file = dir
                .read(FILE)?
                .map(|file| {
                    let meta = file.metadata().map_err(|_| IO)?;
                    Ok::<_, &str>(FileStatus {
                        bytes: meta.len(),
                        modified_at: meta.modified().ok().and_then(now_ms),
                    })
                })
                .transpose()?;
            status.conflicts = conflict_names(&dir)?.len();
            status.pending_conflicts = if binding.merged.is_empty() || status.conflicts == 0 {
                status.conflicts
            } else {
                files(&dir, &binding.merged)?.pending.len()
            };
            Ok(())
        })();
        status.problem = scanned.err();
    }
    status
}

fn configure(root: &Path, change: Change) -> Result<Status> {
    let current = match change {
        Change::Clear => None,
        Change::Bind { path } => {
            open_path(&path, root)?;
            let previous = binding(root)?;
            if let Some(previous) = previous.filter(|previous| previous.path == path) {
                return Ok(status(root, Some(&previous)));
            }
            // A random identifier prevents an in-flight result from a prior binding being reused.
            let temp = tempfile::Builder::new()
                .prefix("sync-")
                .rand_bytes(24)
                .tempfile()
                .map_err(|_| IO)?;
            let id = temp
                .path()
                .file_name()
                .and_then(|s| s.to_str())
                .ok_or(IO)?
                .to_owned();
            Some(Binding {
                path,
                id,
                automatic: false,
                synced_at: None,
                base: None,
                merged: Vec::new(),
            })
        }
        Change::Automatic { enabled } => {
            let mut current = binding(root)?.ok_or(MISSING)?;
            current.automatic = enabled;
            Some(current)
        }
    };
    save_binding(root, current.as_ref())?;
    Ok(status(root, current.as_ref()))
}

fn snapshot(root: &Path, include_conflicts: bool) -> Result<Snapshot> {
    let binding = binding(root)?.ok_or(MISSING)?;
    let files = files(&open(&binding, root)?, &binding.merged)?;
    for text in files
        .main
        .iter()
        .chain(files.pending.iter().filter(|_| include_conflicts))
    {
        payload(text)?;
    }
    // Unlike the file revision, this changes with this device's committed base, including when
    // the shared file did not have to be replaced. It exposes neither the path nor the snapshot.
    let base_revision = Sha256::digest(
        serde_json::to_vec(&(&binding.id, binding.synced_at, &binding.base)).map_err(|_| IO)?,
    );
    Ok(Snapshot {
        revision: revision(&binding.id, &files),
        base_revision: base_revision
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect(),
        main: files.main,
        conflicts: if include_conflicts {
            files.pending
        } else {
            Vec::new()
        },
        base: binding.base,
    })
}

fn write(
    root: &Path,
    expected: &str,
    content: &str,
    keep_main: bool,
    merge_conflicts: bool,
) -> Result<Status> {
    let data = payload(content)?;
    let encoded = data.to_string();
    let content = encoded.as_str();
    let mut binding = binding(root)?.ok_or(MISSING)?;
    let dir = open(&binding, root)?;
    // Stage and fsync before re-reading the files, so replacement follows the last check.
    let previous = dir.read(FILE)?.map(read_text).transpose()?;
    let stage = (!keep_main && previous.as_deref() != Some(content))
        .then(|| dir.stage(content.as_bytes()))
        .transpose()?;
    let current = files(&dir, &binding.merged)?;
    if revision(&binding.id, &current) != expected || !dir.still_bound(&binding.path)? {
        return Err(CHANGED);
    }
    if let Some(text) = &current.main {
        payload(text)?;
    }
    if merge_conflicts {
        for text in &current.pending {
            payload(text)?;
        }
    }
    if keep_main && current.main.is_none() {
        return Err(CHANGED);
    }
    if !keep_main && current.main.as_deref() != Some(content) {
        let mut stage = stage.ok_or(CHANGED)?;
        stage.replace(FILE)?;
    }
    binding.base = Some(data);
    binding.synced_at = now_ms(SystemTime::now());
    if merge_conflicts {
        binding.merged = current.digests;
    }
    save_binding(root, Some(&binding))?;
    Ok(status(root, Some(&binding)))
}

async fn blocking<T: Send + 'static>(
    state: State<'_, AppState>,
    task: impl FnOnce(&Path) -> Result<T> + Send + 'static,
) -> Result<T> {
    let root = state.store.root().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SERIAL.lock().map_err(|_| IO)?;
        task(&root)
    })
    .await
    .map_err(|_| IO)?
}

#[tauri::command]
pub async fn get_sync_folder_status(state: State<'_, AppState>) -> Result<Status> {
    blocking(state, |root| Ok(status(root, binding(root)?.as_ref()))).await
}

#[tauri::command]
pub async fn configure_sync_folder(state: State<'_, AppState>, change: Change) -> Result<Status> {
    blocking(state, |root| configure(root, change)).await
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn pick_sync_folder(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<PathBuf>> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;

    const UNAVAILABLE: &str = "sync_folder_picker_unavailable";
    static PICKER: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _picker = PICKER.try_lock().map_err(|_| UNAVAILABLE)?;
    // The Rust builder does not grant filesystem or asset scopes.
    let mut dialog = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_can_create_directories(false);
    if let Ok(home) = window.path().home_dir() {
        dialog = dialog.set_directory(home);
    }
    let (send, receive) = tokio::sync::oneshot::channel();
    dialog.pick_folder(move |picked| {
        let _ = send.send(picked);
    });
    let Some(picked) = receive.await.map_err(|_| UNAVAILABLE)? else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|_| INVALID_PATH)?;
    blocking(state, move |root| {
        open_path(&path, root)?;
        Ok(Some(path))
    })
    .await
}

#[tauri::command]
pub async fn read_sync_folder(
    state: State<'_, AppState>,
    include_conflicts: bool,
) -> Result<Snapshot> {
    blocking(state, move |root| snapshot(root, include_conflicts)).await
}

#[tauri::command]
pub async fn write_sync_folder(
    state: State<'_, AppState>,
    expected: String,
    content: String,
    keep_main: bool,
    merge_conflicts: bool,
) -> Result<Status> {
    blocking(state, move |root| {
        write(root, &expected, &content, keep_main, merge_conflicts)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    const DATA: &str =
        r#"{"decisions":[],"device":"first","schemaVersion":1,"tasteMemory":{},"tastemakers":[]}"#;
    const COPY: &str =
        r#"{"decisions":[],"device":"second","schemaVersion":1,"tasteMemory":{},"tastemakers":[]}"#;

    struct Fixture {
        _temp: TempDir,
        config: PathBuf,
        share: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            // The OS temporary directory can live inside a refused system path on Windows/macOS.
            let temp = tempfile::tempdir_in(std::env::current_dir().unwrap()).unwrap();
            let config = temp.path().join("local");
            let share = temp.path().join("cloud");
            fs::create_dir(&share).unwrap();
            let result = configure(
                &config,
                Change::Bind {
                    path: share.clone(),
                },
            )
            .unwrap();
            assert!(result.exists);
            Self {
                _temp: temp,
                config,
                share,
            }
        }
    }

    #[test]
    fn validates_deep_candidate_without_binding_then_round_trips_after_explicit_bind() {
        let f = Fixture::new();
        let candidate = f
            .share
            .join("Library/Mobile Documents/com~apple~CloudDocs/測試/Deep Folder");
        assert_eq!(open_path(&candidate, &f.config).err(), Some(MISSING));
        fs::create_dir_all(&candidate).unwrap();
        open_path(&candidate, &f.config).unwrap();
        assert_eq!(binding(&f.config).unwrap().unwrap().path, f.share);
        assert_eq!(fs::read_dir(&candidate).unwrap().count(), 0);

        let bound = configure(&f.config, Change::Bind { path: candidate.clone() }).unwrap();
        assert_eq!(bound.path.as_deref(), Some(candidate.as_path()));
        assert!(!bound.automatic);
        let empty = snapshot(&f.config, false).unwrap();
        write(&f.config, &empty.revision, DATA, false, false).unwrap();
        let round_trip = snapshot(&f.config, false).unwrap();
        assert_eq!(
            payload(round_trip.main.as_deref().unwrap()).unwrap(),
            payload(DATA).unwrap()
        );
    }

    #[test]
    fn rejects_roots_sensitive_and_parent_paths() {
        let f = Fixture::new();
        let root = f.share.ancestors().last().unwrap();
        assert_eq!(validate_path(root, &f.config), Err(INVALID_PATH));
        for bad in [
            PathBuf::from("relative/cloud"),
            f.share.join("..").join("cloud"),
            f.share.join(".ssh"),
            f.config.join("child"),
        ] {
            assert_eq!(validate_path(&bad, &f.config), Err(INVALID_PATH), "{bad:?}");
        }
        #[cfg(unix)]
        for bad in ["/etc/ssl", "/private/var/folders/asterism-test", "/tmp"] {
            assert_eq!(validate_path(Path::new(bad), &f.config), Err(INVALID_PATH));
        }
        #[cfg(windows)]
        for bad in [
            r"C:\WINDOWS\System32",
            r"C:\Cloud\bad:stream",
            r"C:\Cloud\name. ",
            r"\\host\share\folder",
        ] {
            assert_eq!(
                validate_path(Path::new(bad), &f.config),
                Err(INVALID_PATH),
                "{bad}"
            );
        }
    }

    fn link_dir(target: &Path, name: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, name).unwrap();
        #[cfg(windows)]
        assert!(std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(name)
            .arg(target)
            .output()
            .unwrap()
            .status
            .success());
    }

    #[test]
    fn refuses_linked_ancestors_and_revalidates_a_replaced_binding() {
        let f = Fixture::new();
        let target = f._temp.path().join("elsewhere");
        fs::rename(&f.share, &target).unwrap();
        fs::create_dir(target.join("child")).unwrap();
        link_dir(&target, &f.share);
        assert_eq!(
            open_path(&f.share.join("child"), &f.config).err(),
            Some(INVALID_PATH)
        );
        assert_eq!(snapshot(&f.config, true).unwrap_err(), INVALID_PATH);
        assert_eq!(
            configure(
                &f.config,
                Change::Bind {
                    path: f.share.join("child")
                }
            )
            .unwrap_err(),
            INVALID_PATH
        );
        assert!(!target.join(FILE).exists());
    }

    #[test]
    fn refuses_hardlinked_snapshot_and_never_changes_its_target() {
        let f = Fixture::new();
        let target = f._temp.path().join("outside.json");
        fs::write(&target, DATA).unwrap();
        let expected = snapshot(&f.config, true).unwrap().revision;
        fs::hard_link(&target, f.share.join(FILE)).unwrap();
        assert_eq!(snapshot(&f.config, true).unwrap_err(), INVALID_FILE);
        assert_eq!(
            write(&f.config, &expected, COPY, false, true).unwrap_err(),
            INVALID_FILE
        );
        assert_eq!(fs::read_to_string(target).unwrap(), DATA);
    }

    #[test]
    fn refuses_nested_credential_fields_before_creating_a_snapshot() {
        let f = Fixture::new();
        let expected = snapshot(&f.config, true).unwrap().revision;
        for key in [
            "token",
            "GitHub_Token",
            "llm-api-key",
            "secret",
            "client_secret",
            "syncFolderPath",
        ] {
            let mut doc: Value = serde_json::from_str(DATA).unwrap();
            doc["decisionAnnotations"] = serde_json::json!([{"extra": [{ (key): ["private"] }]}]);
            assert_eq!(
                write(&f.config, &expected, &doc.to_string(), false, true).unwrap_err(),
                SENSITIVE
            );
        }
        let duplicate = DATA.replacen("{", r#"{"decisions":[{"token":"hidden"}],"#, 1);
        assert_eq!(
            write(&f.config, &expected, &duplicate, false, true).unwrap_err(),
            INVALID_FILE
        );
        let secret = format!("gh{}_{}", "p", "Ab9X".repeat(10));
        let leaked = DATA.replace("first", &secret);
        assert_eq!(
            write(&f.config, &expected, &leaked, false, true).unwrap_err(),
            SENSITIVE
        );
        assert_eq!(fs::read_dir(&f.share).unwrap().count(), 0);
    }

    #[test]
    fn atomically_replaces_a_snapshot_and_rejects_an_old_revision() {
        let f = Fixture::new();
        let empty = snapshot(&f.config, true).unwrap();
        let written = write(&f.config, &empty.revision, DATA, false, true).unwrap();
        assert_eq!(written.file.unwrap().bytes, DATA.len() as u64);
        assert!(written.synced_at.is_some());
        assert_eq!(
            write(&f.config, &empty.revision, COPY, false, true).unwrap_err(),
            CHANGED
        );
        assert_eq!(fs::read_to_string(f.share.join(FILE)).unwrap(), DATA);
        let full = snapshot(&f.config, true).unwrap();
        write(&f.config, &full.revision, COPY, false, true).unwrap();
        assert_eq!(fs::read_to_string(f.share.join(FILE)).unwrap(), COPY);
        assert_eq!(fs::read_dir(&f.share).unwrap().count(), 1);
        let unbound = configure(&f.config, Change::Clear).unwrap();
        assert!(unbound.path.is_none());
        assert_eq!(fs::read_to_string(f.share.join(FILE)).unwrap(), COPY);
    }

    #[test]
    fn base_revision_changes_only_when_this_binding_advances() {
        let f = Fixture::new();
        let empty = snapshot(&f.config, true).unwrap();
        write(&f.config, &empty.revision, DATA, false, true).unwrap();
        let first = snapshot(&f.config, true).unwrap();
        assert_ne!(first.base_revision, empty.base_revision);

        fs::write(f.share.join(FILE), COPY).unwrap();
        let changed = snapshot(&f.config, true).unwrap();
        assert_ne!(changed.revision, first.revision);
        assert_eq!(changed.base_revision, first.base_revision);

        write(&f.config, &changed.revision, COPY, true, true).unwrap();
        let accepted = snapshot(&f.config, true).unwrap();
        assert_eq!(accepted.revision, changed.revision);
        assert_ne!(accepted.base_revision, changed.base_revision);
    }

    #[test]
    fn conflict_copies_are_opt_in_and_marked_by_content_only_after_commit() {
        let f = Fixture::new();
        let names = [
            "asterism-sync-v1 (Kim's conflicted copy).json",
            "asterism-sync-v1.sync-conflict-20261226-123000-PC.json",
            "asterism-sync-v1-LAPTOP.json",
        ];
        for name in names {
            fs::write(f.share.join(name), COPY).unwrap();
        }
        fs::write(f.share.join("another conflicted copy.json"), "unrelated").unwrap();
        let before = snapshot(&f.config, false).unwrap();
        assert!(before.conflicts.is_empty());
        let read = snapshot(&f.config, true).unwrap();
        assert_eq!(read.conflicts, [COPY]);
        assert_eq!(read.revision, before.revision);
        let current = write(&f.config, &read.revision, DATA, false, true).unwrap();
        assert_eq!(current.conflicts, 3);
        assert_eq!(current.pending_conflicts, 0);
        for name in names {
            assert_eq!(fs::read_to_string(f.share.join(name)).unwrap(), COPY);
        }
        assert!(snapshot(&f.config, true).unwrap().conflicts.is_empty());
        let path = f.share.join(names[0]);
        fs::write(&path, DATA).unwrap();
        assert_eq!(
            write(&f.config, &read.revision, COPY, false, true).unwrap_err(),
            CHANGED
        );
        assert_eq!(snapshot(&f.config, true).unwrap().conflicts, [DATA]);
    }

    #[test]
    fn a_rebind_invalidates_inflight_writes_and_settings_are_local() {
        let f = Fixture::new();
        let previous = snapshot(&f.config, true).unwrap();
        configure(&f.config, Change::Automatic { enabled: true }).unwrap();
        assert!(binding(&f.config).unwrap().unwrap().automatic);
        let another = f._temp.path().join("other");
        fs::create_dir(&another).unwrap();
        let status = configure(
            &f.config,
            Change::Bind {
                path: another.clone(),
            },
        )
        .unwrap();
        assert!(!status.automatic);
        assert_eq!(
            write(&f.config, &previous.revision, DATA, false, true).unwrap_err(),
            CHANGED
        );
        assert_eq!(fs::read_dir(&another).unwrap().count(), 0);
        assert!(f.config.join(SETTINGS).is_file());
    }
}
