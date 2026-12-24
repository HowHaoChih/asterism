//! Opens one finished notes vault in the system file manager (`open_export_folder`).
//!
//! The webview names a folder that `export_markdown_vault` created and never sees where it is.
//! [`resolve_export_folder_path`] accepts only a real folder directly inside
//! `<app data dir>/exports/`. The path then goes to the file manager as a single argument, so no
//! shell ever parses it.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use tauri::State;

use crate::vault_export::{is_reserved_name, EXPORT_DIR};
use crate::{diagnostics, AppState};

/// Longest accepted folder name. The names the export picks are far shorter.
pub const MAX_FOLDER_NAME_LEN: usize = 128;

#[cfg(target_os = "windows")]
const FILE_MANAGER: &str = "explorer.exe";
#[cfg(target_os = "macos")]
const FILE_MANAGER: &str = "open";
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
const FILE_MANAGER: &str = "xdg-open";

/// The messages never contain a path or the name that was asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
enum OpenFolderError {
    InvalidName,
    Missing,
    NotAFolder,
    LinkRefused,
    Outside,
    Io(ErrorKind),
    Launch(ErrorKind),
}

impl OpenFolderError {
    /// Stable code for the webview, which shows its own translated text.
    fn code(&self) -> &'static str {
        match self {
            Self::InvalidName => "export_folder_invalid_name",
            Self::Missing => "export_folder_missing",
            Self::NotAFolder => "export_folder_not_a_folder",
            Self::LinkRefused => "export_folder_link_refused",
            Self::Outside => "export_folder_outside",
            Self::Io(_) => "export_folder_io",
            Self::Launch(_) => "export_folder_launch_failed",
        }
    }
}

impl std::fmt::Display for OpenFolderError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidName => f.write_str("the folder name is not allowed"),
            Self::Missing => f.write_str("the export folder does not exist"),
            Self::NotAFolder => f.write_str("the export is not a folder"),
            Self::LinkRefused => f.write_str("symbolic links are not allowed"),
            Self::Outside => f.write_str("the folder is outside the exports folder"),
            Self::Io(kind) => write!(f, "the export folder could not be read: {kind}"),
            Self::Launch(kind) => write!(f, "the file manager could not be started: {kind}"),
        }
    }
}

impl From<std::io::Error> for OpenFolderError {
    /// Keeps only the kind: a custom message could contain a path.
    fn from(error: std::io::Error) -> Self {
        match error.kind() {
            ErrorKind::NotFound => Self::Missing,
            kind => Self::Io(kind),
        }
    }
}

/// Whether `name` is one plain folder name: ASCII letters, digits, `.`, `_` and `-` only.
fn is_valid_folder_name(name: &str) -> bool {
    (1..=MAX_FOLDER_NAME_LEN).contains(&name.len())
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        // Covers "." and hidden folders, such as the staging folder of a running export.
        && !name.starts_with('.')
        // Windows drops a trailing dot, which would make two names one.
        && !name.ends_with('.')
        && !name.contains("..")
        && !is_reserved_name(name)
}

/// Accepts a real folder only. Junctions count as links.
fn require_real_dir(path: &Path) -> Result<(), OpenFolderError> {
    let file_type = fs::symlink_metadata(path)?.file_type();
    if file_type.is_symlink() {
        return Err(OpenFolderError::LinkRefused);
    }
    if file_type.is_dir() { Ok(()) } else { Err(OpenFolderError::NotAFolder) }
}

fn resolve(app_data_dir: &Path, folder_name: &str) -> Result<PathBuf, OpenFolderError> {
    if !is_valid_folder_name(folder_name) {
        return Err(OpenFolderError::InvalidName);
    }
    // The data folder itself may be a link, since the OS or the user chose where it is.
    let exports = app_data_dir.join(EXPORT_DIR);
    require_real_dir(&exports)?;
    let target = exports.join(folder_name);
    require_real_dir(&target)?;
    // Checked again on the final paths, in case something was swapped since.
    let target = target.canonicalize()?;
    if target.parent() != Some(exports.canonicalize()?.as_path()) {
        return Err(OpenFolderError::Outside);
    }
    Ok(target)
}

/// Finds the folder `folder_name` directly inside `<app_data_dir>/exports/` and returns its
/// canonical path. Opens nothing. A refusal is recorded and returned as `<code>: <message>`.
pub fn resolve_export_folder_path(app_data_dir: &Path, folder_name: &str) -> Result<PathBuf, String> {
    resolve(app_data_dir, folder_name).map_err(|error| describe_error(&error))
}

fn describe_error(error: &OpenFolderError) -> String {
    diagnostics::record_error("export_folder", error.code(), &error.to_string());
    format!("{}: {error}", error.code())
}

/// Turns the `\\?\C:\...` form that `canonicalize` returns on Windows into `C:\...`. Explorer does
/// not understand the long form and would show the Documents folder instead.
fn without_verbatim_prefix(path: &Path) -> PathBuf {
    let Some(rest) = path.to_str().and_then(|text| text.strip_prefix(r"\\?\")) else {
        return path.to_path_buf();
    };
    match rest.strip_prefix(r"UNC\") {
        Some(share) => PathBuf::from(format!(r"\\{share}")),
        None => PathBuf::from(rest),
    }
}

/// The file manager with the folder as its only argument.
fn file_manager_command(dir: &Path) -> Command {
    let mut command = Command::new(FILE_MANAGER);
    command.arg(without_verbatim_prefix(dir));
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    command
}

fn launch_file_manager(dir: &Path) -> std::io::Result<()> {
    let mut child = file_manager_command(dir).spawn()?;
    // Unix keeps a finished process around until somebody waits for it. The exit code says
    // nothing useful: Explorer returns 1 even when it worked.
    let _ = std::thread::Builder::new().spawn(move || child.wait());
    Ok(())
}

/// Resolves the folder and hands it to `launch`, which tests replace so that no window opens.
fn open_with(
    app_data_dir: &Path,
    folder_name: &str,
    launch: impl FnOnce(&Path) -> std::io::Result<()>,
) -> Result<(), String> {
    let dir = resolve_export_folder_path(app_data_dir, folder_name)?;
    launch(&dir).map_err(|error| describe_error(&OpenFolderError::Launch(error.kind())))
}

/// Opens one exported vault in Explorer, Finder or the Linux file manager. The webview passes the
/// folder name that `export_markdown_vault` returned, never a path.
#[tauri::command]
pub async fn open_export_folder(state: State<'_, AppState>, folder_name: String) -> Result<(), String> {
    let root = state.store.root().to_path_buf();
    let task = tauri::async_runtime::spawn_blocking(move || {
        open_with(&root, &folder_name, launch_file_manager)
    });
    task.await.unwrap_or_else(|_| Err(describe_error(&OpenFolderError::Io(ErrorKind::Other))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault_export::{export_vault, VaultFileInput};
    use std::cell::RefCell;
    use std::ffi::OsStr;
    use tempfile::TempDir;

    const NAME: &str = "My-vault-20261224-103000Z";

    /// A data folder that holds one export called [`NAME`].
    fn data_dir() -> TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(EXPORT_DIR).join(NAME)).unwrap();
        dir
    }

    /// Links a folder. Windows uses a junction, which needs no extra rights.
    fn link_dir(target: &Path, link: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        {
            let mut mklink = Command::new("cmd");
            let made = mklink.args(["/C", "mklink", "/J"]).arg(link).arg(target).output().unwrap();
            assert!(made.status.success());
        }
    }

    fn assert_names_refused(names: &[&str]) {
        let dir = data_dir();
        for name in names {
            assert_eq!(resolve(dir.path(), name), Err(OpenFolderError::InvalidName), "{name:?}");
        }
    }

    /// The text names neither the data folder, the export nor the account.
    fn assert_no_private_text(text: &str, dir: &TempDir) {
        let temp_name = dir.path().file_name().unwrap().to_str().unwrap();
        assert!(!text.contains(temp_name), "{text}");
        assert!(!text.contains(NAME), "{text}");
        assert!(!text.contains(['/', '\\']), "{text}");
        if let Some(home) = std::env::home_dir() {
            assert!(!text.contains(home.to_str().unwrap()), "{text}");
        }
    }

    // --- resolving ---

    #[test]
    fn resolves_an_export_to_its_canonical_path() {
        let dir = data_dir();
        let expected = dir.path().join(EXPORT_DIR).join(NAME).canonicalize().unwrap();
        assert_eq!(resolve_export_folder_path(dir.path(), NAME), Ok(expected));
    }

    #[test]
    fn resolves_the_folder_a_real_export_returned() {
        let dir = tempfile::tempdir().unwrap();
        let files = [VaultFileInput { relative_path: "INDEX.md".into(), content: "x".into() }];
        // The second one gets a "-2" suffix, and the longest title gives the longest name.
        for title in ["Notes", "Notes", "CON", "知識庫", &"x".repeat(200)] {
            let name = export_vault(dir.path(), Some(title), &files, 1_798_108_200_000).unwrap().folder_name;
            let path = resolve_export_folder_path(dir.path(), &name).unwrap();
            assert!(path.join("INDEX.md").is_file(), "{name}");
        }
    }

    #[test]
    fn accepts_every_allowed_character() {
        for name in ["a", "Z", "7", "_", "-", "a.b", "A_b-C.9", "-rf", "v1.2.3"] {
            assert!(is_valid_folder_name(name), "{name}");
        }
    }

    #[test]
    fn a_linked_data_folder_still_works() {
        let real = data_dir();
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("data");
        link_dir(real.path(), &root);
        let expected = real.path().join(EXPORT_DIR).join(NAME).canonicalize().unwrap();
        assert_eq!(resolve(&root, NAME), Ok(expected));
    }

    // --- names ---

    #[test]
    fn redteam_refuses_an_empty_name() {
        // It would open the exports folder itself.
        assert_names_refused(&["", " ", "\t"]);
    }

    #[test]
    fn redteam_refuses_a_name_that_is_too_long() {
        assert!(is_valid_folder_name(&"a".repeat(MAX_FOLDER_NAME_LEN)));
        assert_names_refused(&[&"a".repeat(MAX_FOLDER_NAME_LEN + 1), &"a".repeat(1024 * 1024)]);
    }

    #[test]
    fn redteam_refuses_dot_names() {
        assert_names_refused(&[".", "..", "...", "a..b", "a.."]);
    }

    #[test]
    fn redteam_refuses_forward_slashes() {
        assert_names_refused(&["/", "a/b", "../x", "a/../..", "/etc", "//server/share", &format!("{NAME}/")]);
    }

    #[test]
    fn redteam_refuses_backslashes() {
        assert_names_refused(&["\\", "a\\b", "..\\x", "\\\\server\\share", "\\\\?\\C:\\x", &format!("{NAME}\\")]);
    }

    #[test]
    fn redteam_refuses_colons() {
        assert_names_refused(&["C:", "C:x", "C:\\Windows", "shell:startup", "file:x", &format!("{NAME}:stream")]);
    }

    #[test]
    fn redteam_refuses_nul_bytes() {
        assert_names_refused(&["\0", "a\0", "\0a", &format!("{NAME}\0.exe")]);
    }

    #[test]
    fn redteam_refuses_control_characters() {
        let controls: Vec<String> = (0u8..0x20).chain([0x7f]).map(|b| format!("a{}b", char::from(b))).collect();
        assert_names_refused(&controls.iter().map(String::as_str).collect::<Vec<_>>());
    }

    #[test]
    fn redteam_refuses_hidden_folders() {
        assert_names_refused(&[".git", ".hidden", ".vault-1-2-0.tmp"]);
    }

    #[test]
    fn redteam_refuses_names_windows_would_change() {
        assert_names_refused(&["a.", "a ", " a", &format!("{NAME}."), &format!("{NAME} ")]);
    }

    #[test]
    fn redteam_refuses_text_outside_ascii() {
        assert_names_refused(&["知識庫", "é", "a\u{202e}b", "a\u{200b}", "ａ", "a\u{2215}b", "a\u{ff0e}\u{ff0e}"]);
    }

    #[test]
    fn redteam_refuses_shell_syntax() {
        assert_names_refused(&[
            "a&calc", "a|b", "a;b", "$(id)", "`id`", "%TEMP%", "a\"b", "a'b", "a>b", "a<b", "a^b", "a*", "a?",
            "a,b", "~", "a b", "!x", "a=b", "(a)", "@a",
        ]);
    }

    #[test]
    fn redteam_refuses_windows_device_names() {
        assert_names_refused(&["CON", "PRN", "AUX", "NUL", "con", "Nul", "aUx"]);
    }

    #[test]
    fn redteam_refuses_every_windows_port_name() {
        for port in 1..=9 {
            assert_names_refused(&[&format!("COM{port}"), &format!("lpt{port}")]);
        }
    }

    #[test]
    fn redteam_refuses_device_names_with_an_extension() {
        assert_names_refused(&["CON.txt", "nul.tar.gz", "com1.x", "LPT9.vault"]);
    }

    #[test]
    fn names_that_only_resemble_devices_are_accepted() {
        for name in ["console", "com", "com10", "lpt0x", "null", "my-con", "con-1", "auxiliary"] {
            assert!(is_valid_folder_name(name), "{name}");
        }
    }

    // --- what is on disk ---

    #[test]
    fn a_missing_export_is_refused() {
        let dir = data_dir();
        assert_eq!(resolve(dir.path(), "gone"), Err(OpenFolderError::Missing));
    }

    #[test]
    fn a_missing_exports_folder_is_refused_and_not_created() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(resolve(dir.path(), NAME), Err(OpenFolderError::Missing));
        assert!(!dir.path().join(EXPORT_DIR).exists());
    }

    #[test]
    fn redteam_refuses_a_file_in_place_of_the_export() {
        // Opening it would run it with its default program.
        let dir = data_dir();
        fs::write(dir.path().join(EXPORT_DIR).join("run.bat"), "calc").unwrap();
        assert_eq!(resolve(dir.path(), "run.bat"), Err(OpenFolderError::NotAFolder));
    }

    #[test]
    fn redteam_refuses_a_file_in_place_of_the_exports_folder() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(EXPORT_DIR), "x").unwrap();
        assert_eq!(resolve(dir.path(), NAME), Err(OpenFolderError::NotAFolder));
    }

    #[test]
    fn redteam_refuses_a_linked_exports_folder() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::create_dir(outside.path().join(NAME)).unwrap();
        link_dir(outside.path(), &dir.path().join(EXPORT_DIR));
        assert_eq!(resolve(dir.path(), NAME), Err(OpenFolderError::LinkRefused));
    }

    #[test]
    fn redteam_refuses_a_linked_export() {
        let dir = data_dir();
        let outside = tempfile::tempdir().unwrap();
        link_dir(outside.path(), &dir.path().join(EXPORT_DIR).join("linked"));
        assert_eq!(resolve(dir.path(), "linked"), Err(OpenFolderError::LinkRefused));
    }

    #[test]
    fn redteam_refuses_a_link_to_another_export() {
        let dir = data_dir();
        let exports = dir.path().join(EXPORT_DIR);
        link_dir(&exports.join(NAME), &exports.join("alias"));
        assert_eq!(resolve(dir.path(), "alias"), Err(OpenFolderError::LinkRefused));
    }

    #[test]
    fn redteam_refuses_a_dangling_link() {
        let dir = data_dir();
        let outside = tempfile::tempdir().unwrap();
        let target = outside.path().join("gone");
        fs::create_dir(&target).unwrap();
        link_dir(&target, &dir.path().join(EXPORT_DIR).join("linked"));
        fs::remove_dir(&target).unwrap();
        assert_eq!(resolve(dir.path(), "linked"), Err(OpenFolderError::LinkRefused));
    }

    #[cfg(unix)]
    #[test]
    fn redteam_refuses_a_link_to_a_file() {
        let dir = data_dir();
        let link = dir.path().join(EXPORT_DIR).join("linked");
        std::os::unix::fs::symlink("/bin/sh", link).unwrap();
        assert_eq!(resolve(dir.path(), "linked"), Err(OpenFolderError::LinkRefused));
    }

    // --- launching ---

    #[test]
    fn the_launcher_gets_the_resolved_folder_once() {
        let dir = data_dir();
        let opened = RefCell::new(Vec::new());
        let result = open_with(dir.path(), NAME, |path| {
            opened.borrow_mut().push(path.to_path_buf());
            Ok(())
        });
        assert_eq!(result, Ok(()));
        assert_eq!(opened.into_inner(), [resolve(dir.path(), NAME).unwrap()]);
    }

    #[test]
    fn redteam_a_refused_folder_never_reaches_the_launcher() {
        let dir = data_dir();
        for name in ["", "..", "../..", "C:\\Windows", "CON", "gone", "a&calc"] {
            assert!(open_with(dir.path(), name, |_| panic!("must not open")).is_err(), "{name:?}");
        }
    }

    #[test]
    fn redteam_the_file_manager_gets_the_path_as_one_argument_without_a_shell() {
        let parent = tempfile::tempdir().unwrap();
        // Characters that a shell would act on, in a parent folder the name check does not see.
        let root = parent.path().join("Ann & Bob $(id) %TEMP%");
        fs::create_dir_all(root.join(EXPORT_DIR).join(NAME)).unwrap();
        let path = resolve(&root, NAME).unwrap();
        let command = file_manager_command(&path);
        let program = if cfg!(windows) {
            "explorer.exe"
        } else if cfg!(target_os = "macos") {
            "open"
        } else {
            "xdg-open"
        };
        assert_eq!(command.get_program(), program);
        let args: Vec<&OsStr> = command.get_args().collect();
        assert_eq!(args, [without_verbatim_prefix(&path).as_os_str()]);
        assert!(Path::new(args[0]).is_absolute(), "an absolute path cannot be read as an option");
        assert_eq!(Path::new(args[0]).canonicalize().unwrap(), path, "it is still the same folder");
    }

    #[test]
    fn explorer_gets_paths_without_the_verbatim_prefix() {
        for (path, expected) in [
            (r"\\?\C:\Users\ann\exports\x", r"C:\Users\ann\exports\x"),
            (r"\\?\UNC\nas\home\exports\x", r"\\nas\home\exports\x"),
            (r"C:\exports\x", r"C:\exports\x"),
            ("/home/ann/exports/x", "/home/ann/exports/x"),
        ] {
            assert_eq!(without_verbatim_prefix(Path::new(path)), PathBuf::from(expected));
        }
    }

    // --- answers ---

    #[test]
    fn redteam_refusals_contain_no_path_or_name() {
        let dir = data_dir();
        let exports = dir.path().join(EXPORT_DIR);
        fs::write(exports.join("ghp_secret_file"), "x").unwrap();
        link_dir(dir.path(), &exports.join("ghp_secret_link"));
        for (name, expected) in [
            ("../ghp_secret", "export_folder_invalid_name: the folder name is not allowed"),
            ("ghp_secret_gone", "export_folder_missing: the export folder does not exist"),
            ("ghp_secret_file", "export_folder_not_a_folder: the export is not a folder"),
            ("ghp_secret_link", "export_folder_link_refused: symbolic links are not allowed"),
        ] {
            let error = resolve_export_folder_path(dir.path(), name).unwrap_err();
            assert_eq!(error, expected);
            assert_no_private_text(&error, &dir);
        }
    }

    #[test]
    fn redteam_a_failed_launch_is_reported_without_the_path() {
        let dir = data_dir();
        let error = open_with(dir.path(), NAME, |path| {
            Err(std::io::Error::new(ErrorKind::PermissionDenied, format!("{} ghp_secret", path.display())))
        });
        let error = error.unwrap_err();
        assert_eq!(error, "export_folder_launch_failed: the file manager could not be started: permission denied");
        assert_no_private_text(&error, &dir);
    }

    #[test]
    fn redteam_every_error_is_recorded_without_private_text() {
        let dir = data_dir();
        let io = || std::io::Error::other(format!("{} /home/ann ghp_secret", dir.path().display()));
        let errors = [
            OpenFolderError::InvalidName,
            OpenFolderError::Missing,
            OpenFolderError::NotAFolder,
            OpenFolderError::LinkRefused,
            OpenFolderError::Outside,
            OpenFolderError::from(io()),
            OpenFolderError::Launch(io().kind()),
        ];
        for error in errors {
            let text = describe_error(&error);
            assert_no_private_text(&text, &dir);
            let events = diagnostics::recent_errors();
            let recorded = events
                .iter()
                .any(|e| e.subsystem == "export_folder" && text == format!("{}: {}", e.code, e.message));
            assert!(recorded, "{text}");
        }
    }
}
