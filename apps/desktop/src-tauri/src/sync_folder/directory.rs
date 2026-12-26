//! The shared directory stays anchored during every operation. Unix uses directory-relative I/O;
//! Windows holds non-delete-shared handles on each component while using pathname operations.

use std::fs::File;
use std::io;
use std::path::Path;

use super::{Result, CHANGED, INVALID_FILE, INVALID_PATH, IO, MAX_ENTRIES, MISSING, TOO_LARGE};

pub(super) fn path_error(error: io::Error) -> &'static str {
    match error.kind() {
        io::ErrorKind::NotFound => MISSING,
        io::ErrorKind::PermissionDenied => IO,
        _ => INVALID_PATH,
    }
}

#[cfg(unix)]
mod platform {
    use super::*;
    use rustix::fs::{self, AtFlags, Dir, FileType, Mode, OFlags};
    use std::io::Write;
    use std::path::Component;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static TEMP_ID: AtomicU64 = AtomicU64::new(0);

    pub struct Directory(File);

    impl Directory {
        pub fn open(path: &Path) -> io::Result<Self> {
            let flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
            let mut dir = fs::open("/", flags, Mode::empty())?;
            for component in path.components() {
                if let Component::Normal(name) = component {
                    dir = fs::openat(&dir, name, flags, Mode::empty())?;
                }
            }
            Ok(Self(dir.into()))
        }

        pub fn still_bound(&self, path: &Path) -> Result<bool> {
            let current = Self::open(path).map_err(|_| CHANGED)?;
            let original = fs::fstat(&self.0).map_err(|_| IO)?;
            let current = fs::fstat(&current.0).map_err(|_| IO)?;
            Ok((original.st_dev, original.st_ino) == (current.st_dev, current.st_ino))
        }

        pub fn for_names(&self, mut visit: impl FnMut(&str) -> Result<()>) -> Result<()> {
            let entries = Dir::read_from(&self.0).map_err(|_| IO)?;
            for (index, entry) in entries.enumerate() {
                if index == MAX_ENTRIES {
                    return Err(TOO_LARGE);
                }
                let entry = entry.map_err(|_| IO)?;
                if let Ok(name) = entry.file_name().to_str() {
                    visit(name)?;
                }
            }
            Ok(())
        }

        pub fn read(&self, name: &str) -> Result<Option<File>> {
            let before = match fs::statat(&self.0, name, AtFlags::SYMLINK_NOFOLLOW) {
                Ok(stat) => stat,
                Err(rustix::io::Errno::NOENT) => return Ok(None),
                Err(_) => return Err(IO),
            };
            if FileType::from_raw_mode(before.st_mode) != FileType::RegularFile
                || before.st_nlink != 1
            {
                return Err(INVALID_FILE);
            }
            let handle = fs::openat(
                &self.0,
                name,
                OFlags::RDONLY | OFlags::NONBLOCK | OFlags::NOFOLLOW | OFlags::CLOEXEC,
                Mode::empty(),
            )
            .map_err(|_| CHANGED)?;
            let after = fs::fstat(&handle).map_err(|_| IO)?;
            if FileType::from_raw_mode(after.st_mode) != FileType::RegularFile
                || after.st_nlink != 1
                || (before.st_dev, before.st_ino) != (after.st_dev, after.st_ino)
            {
                return Err(CHANGED);
            }
            Ok(Some(handle.into()))
        }

        pub fn stage(&self, bytes: &[u8]) -> Result<Stage<'_>> {
            let id = TEMP_ID.fetch_add(1, Ordering::Relaxed);
            let tick = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| IO)?
                .as_nanos();
            let name = format!(".asterism-sync-{}-{tick:x}-{id:x}.tmp", std::process::id());
            let file = fs::openat(
                &self.0,
                name.as_str(),
                OFlags::CREATE | OFlags::EXCL | OFlags::WRONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
                Mode::RUSR | Mode::WUSR,
            )
            .map_err(|_| IO)?;
            let mut stage = Stage {
                dir: &self.0,
                name,
                file: file.into(),
            };
            stage
                .file
                .write_all(bytes)
                .and_then(|()| stage.file.sync_all())
                .map_err(|_| IO)?;
            Ok(stage)
        }
    }

    pub struct Stage<'a> {
        dir: &'a File,
        name: String,
        file: File,
    }

    impl Stage<'_> {
        fn still_ours(&self) -> bool {
            fs::statat(self.dir, self.name.as_str(), AtFlags::SYMLINK_NOFOLLOW)
                .ok()
                .zip(fs::fstat(&self.file).ok())
                .is_some_and(|(entry, file)| {
                    entry.st_nlink == 1
                        && (entry.st_dev, entry.st_ino) == (file.st_dev, file.st_ino)
                })
        }

        pub fn replace(&mut self, name: &str) -> Result<()> {
            if !self.still_ours() {
                return Err(CHANGED);
            }
            fs::renameat(self.dir, self.name.as_str(), self.dir, name).map_err(|_| IO)?;
            // Some cloud mounts do not support a directory fsync.
            let _ = self.dir.sync_all();
            Ok(())
        }
    }

    impl Drop for Stage<'_> {
        fn drop(&mut self) {
            if self.still_ours() {
                let _ = fs::unlinkat(self.dir, self.name.as_str(), AtFlags::empty());
            }
        }
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::fs::{self, OpenOptions};
    use std::io::Write;
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use std::path::{Component, PathBuf};
    use windows_sys::Win32::Storage::FileSystem::{
        FileAttributeTagInfo, GetFileInformationByHandle, GetFileInformationByHandleEx,
        BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_TAG_INFO,
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
        FILE_SHARE_WRITE,
    };

    // NTFS mount points and symlinks are name surrogates. OneDrive's cloud tags are not.
    const NAME_SURROGATE: u32 = 0x2000_0000;

    fn checked_handle(path: &Path, directory: bool) -> io::Result<File> {
        let file = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
            .open(path)?;
        let mut tag = FILE_ATTRIBUTE_TAG_INFO::default();
        // The output buffer matches the requested Win32 information class.
        let ok = unsafe {
            GetFileInformationByHandleEx(
                file.as_raw_handle(),
                FileAttributeTagInfo,
                (&raw mut tag).cast(),
                std::mem::size_of_val(&tag) as u32,
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        if tag.ReparseTag & NAME_SURROGATE != 0
            || (tag.FileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) != directory
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "redirect or wrong file type",
            ));
        }
        Ok(file)
    }

    pub struct Directory {
        path: PathBuf,
        _pinned: Vec<File>,
    }

    impl Directory {
        pub fn open(path: &Path) -> io::Result<Self> {
            let mut pinned = Vec::new();
            let mut current = PathBuf::new();
            for component in path.components() {
                current.push(component.as_os_str());
                if matches!(component, Component::Normal(_)) {
                    pinned.push(checked_handle(&current, true)?);
                }
            }
            Ok(Self {
                path: current,
                _pinned: pinned,
            })
        }

        pub fn still_bound(&self, _path: &Path) -> Result<bool> {
            // Each component is still open without FILE_SHARE_DELETE.
            Ok(true)
        }

        pub fn for_names(&self, mut visit: impl FnMut(&str) -> Result<()>) -> Result<()> {
            for (index, entry) in fs::read_dir(&self.path).map_err(|_| IO)?.enumerate() {
                if index == MAX_ENTRIES {
                    return Err(TOO_LARGE);
                }
                if let Some(name) = entry.map_err(|_| IO)?.file_name().to_str() {
                    visit(name)?;
                }
            }
            Ok(())
        }

        pub fn read(&self, name: &str) -> Result<Option<File>> {
            let path = self.path.join(name);
            let pin = match checked_handle(&path, false) {
                Ok(file) => file,
                Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
                Err(error) if error.kind() == io::ErrorKind::InvalidInput => {
                    return Err(INVALID_FILE)
                }
                Err(_) => return Err(IO),
            };
            let mut info = BY_HANDLE_FILE_INFORMATION::default();
            // The pin prevents replacement while the ordinary open lets cloud files hydrate.
            if unsafe { GetFileInformationByHandle(pin.as_raw_handle(), &raw mut info) } == 0 {
                return Err(IO);
            }
            if info.nNumberOfLinks != 1 {
                return Err(INVALID_FILE);
            }
            File::open(path).map(Some).map_err(|_| CHANGED)
        }

        pub fn stage(&self, bytes: &[u8]) -> Result<Stage<'_>> {
            let mut file = tempfile::Builder::new()
                .prefix(".asterism-sync-")
                .suffix(".tmp")
                .rand_bytes(24)
                .tempfile_in(&self.path)
                .map_err(|_| IO)?;
            file.write_all(bytes)
                .and_then(|()| file.as_file().sync_all())
                .map_err(|_| IO)?;
            Ok(Stage {
                dir: &self.path,
                file: file.into_temp_path(),
            })
        }
    }

    pub struct Stage<'a> {
        dir: &'a Path,
        file: tempfile::TempPath,
    }

    impl Stage<'_> {
        pub fn replace(&mut self, name: &str) -> Result<()> {
            fs::rename(&self.file, self.dir.join(name)).map_err(|_| IO)
        }
    }
}

pub(super) use platform::Directory;
