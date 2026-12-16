//! Resolves the directory that holds profiles, browser downloads, logs and the database.
//!
//! A copy of AliasMode is portable when a `data` directory, or a `portable` or
//! `portable.txt` marker file, sits next to the executable. The app then keeps its
//! state beside itself so the whole folder can be moved to another computer.

use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

/// Returns the data directory for this run and makes sure it exists.
///
/// Portable mode wins over the operating system application data directory.
pub fn resolve(app: &AppHandle) -> Result<PathBuf, String> {
    let data_dir = match resolve_from_exe()? {
        Some(data_dir) => data_dir,
        None => app
            .path()
            .app_data_dir()
            .map_err(|error| format!("could not locate the AliasMode data directory: {error}"))?,
    };
    fs::create_dir_all(&data_dir).map_err(|error| {
        format!(
            "could not create the AliasMode data directory {}: {error}",
            data_dir.display()
        )
    })?;
    Ok(data_dir)
}

/// Returns the portable data directory next to the running executable, if the copy is portable.
pub fn resolve_from_exe() -> Result<Option<PathBuf>, String> {
    let executable = std::env::current_exe()
        .map_err(|error| format!("could not locate the AliasMode executable: {error}"))?;
    let directory = executable
        .parent()
        .ok_or_else(|| "the AliasMode installation directory is unavailable".to_owned())?;
    portable_data_dir(directory).map_err(|error| {
        format!(
            "could not create the portable AliasMode data directory in {}: {error}",
            directory.display()
        )
    })
}

fn portable_data_dir(executable_dir: &Path) -> io::Result<Option<PathBuf>> {
    let data_dir = executable_dir.join("data");
    let portable = data_dir.is_dir()
        || executable_dir.join("portable").is_file()
        || executable_dir.join("portable.txt").is_file();
    if !portable {
        return Ok(None);
    }
    fs::create_dir_all(&data_dir)?;
    Ok(Some(data_dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temporary_directory() -> tempfile::TempDir {
        tempfile::tempdir().expect("temporary directory")
    }

    #[test]
    fn keeps_the_default_data_directory_without_a_marker() {
        let directory = temporary_directory();
        assert_eq!(portable_data_dir(directory.path()).unwrap(), None);
        assert!(!directory.path().join("data").exists());
    }

    #[test]
    fn uses_an_existing_data_directory() {
        let directory = temporary_directory();
        fs::create_dir(directory.path().join("data")).unwrap();
        assert_eq!(
            portable_data_dir(directory.path()).unwrap(),
            Some(directory.path().join("data"))
        );
    }

    #[test]
    fn a_marker_file_creates_the_data_directory() {
        for marker in ["portable", "portable.txt"] {
            let directory = temporary_directory();
            fs::write(directory.path().join(marker), "").unwrap();
            let data_dir = portable_data_dir(directory.path()).unwrap().unwrap();
            assert_eq!(data_dir, directory.path().join("data"));
            assert!(data_dir.is_dir());
        }
    }

    #[test]
    fn a_data_file_does_not_enable_portable_mode() {
        let directory = temporary_directory();
        fs::write(directory.path().join("data"), "").unwrap();
        assert_eq!(portable_data_dir(directory.path()).unwrap(), None);
    }
}
