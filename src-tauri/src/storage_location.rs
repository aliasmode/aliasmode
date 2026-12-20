use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

pub const POINTER_FILE: &str = "storage-location.json";
const POINTER_VERSION: u8 = 1;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StorageLocationConfig {
    pub version: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtimes_dir: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedStoragePaths {
    pub default_data_dir: PathBuf,
    pub data_dir: PathBuf,
    pub runtimes_dir: Option<PathBuf>,
    pub custom_data_dir: bool,
    pub custom_runtimes_dir: bool,
    pub warning: Option<String>,
}

fn non_empty_trimmed(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

fn normalize_comparable(path: &Path) -> PathBuf {
    fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

fn same_directory(left: &Path, right: &Path) -> bool {
    let a = normalize_comparable(left);
    let b = normalize_comparable(right);
    #[cfg(any(windows, target_os = "macos"))]
    {
        a.to_string_lossy()
            .eq_ignore_ascii_case(&b.to_string_lossy())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        a == b
    }
}

fn probe_directory_writable(dir: &Path) -> Result<(), String> {
    let probe = dir.join(format!(
        ".aliasmode-storage-probe-{}-{}",
        std::process::id(),
        rand::random::<u32>()
    ));
    let result = (|| -> std::io::Result<()> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&probe)?;
        file.write_all(b"ok")?;
        Ok(())
    })();
    let _ = fs::remove_file(&probe);
    result.map_err(|error| error.to_string())
}

fn validate_startup_dir(path: &Path, create_if_missing: bool) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("path is not absolute".to_owned());
    }
    if path.exists() {
        if !path.is_dir() {
            return Err("path is not a directory".to_owned());
        }
    } else if create_if_missing {
        fs::create_dir_all(path).map_err(|error| error.to_string())?;
    } else {
        return Err("directory does not exist".to_owned());
    }
    probe_directory_writable(path)
}

fn read_pointer_config(default_data_dir: &Path) -> Result<Option<StorageLocationConfig>, String> {
    let pointer_path = default_data_dir.join(POINTER_FILE);
    let bytes = match fs::read(&pointer_path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(format!(
                "Could not read {}: {error}. Using default storage location.",
                POINTER_FILE
            ))
        }
    };
    let config: StorageLocationConfig = serde_json::from_slice(&bytes).map_err(|_| {
        format!(
            "Stored {} is invalid. Using default storage location.",
            POINTER_FILE
        )
    })?;
    if config.version != POINTER_VERSION {
        return Err(format!(
            "Unsupported {} version ({}). Using default storage location.",
            POINTER_FILE, config.version
        ));
    }
    Ok(Some(config))
}

fn append_warning(existing: &mut Option<String>, next: String) {
    match existing {
        Some(current) => {
            current.push(' ');
            current.push_str(&next);
        }
        None => *existing = Some(next),
    }
}

pub fn resolve_storage_paths(default_data_dir: &Path) -> ResolvedStoragePaths {
    let env_data_dir = std::env::var("ALIASMODE_DATA_DIR").ok();
    let env_runtimes_dir = std::env::var("ALIASMODE_RUNTIMES_DIR").ok();
    resolve_storage_paths_with_env(
        default_data_dir,
        env_data_dir.as_deref(),
        env_runtimes_dir.as_deref(),
    )
}

pub fn resolve_storage_paths_with_env(
    default_data_dir: &Path,
    env_data_dir: Option<&str>,
    env_runtimes_dir: Option<&str>,
) -> ResolvedStoragePaths {
    let mut warning: Option<String> = None;
    let config = match read_pointer_config(default_data_dir) {
        Ok(config) => config,
        Err(message) => {
            append_warning(&mut warning, message);
            None
        }
    };

    let (data_candidate, data_from_env) = match non_empty_trimmed(env_data_dir) {
        Some(path) => (Some(PathBuf::from(path)), true),
        None => (
            config
                .as_ref()
                .and_then(|cfg| non_empty_trimmed(cfg.data_dir.as_deref()))
                .map(PathBuf::from),
            false,
        ),
    };

    let (data_dir, custom_data_dir) = match data_candidate {
        Some(candidate) => {
            if same_directory(&candidate, default_data_dir) {
                (default_data_dir.to_path_buf(), false)
            } else {
                match validate_startup_dir(&candidate, data_from_env) {
                    Ok(()) => (candidate, true),
                    Err(reason) => {
                        append_warning(
                            &mut warning,
                            format!(
                                "Configured data directory \"{}\" is unavailable ({reason}). Using default directory instead.",
                                candidate.display()
                            ),
                        );
                        (default_data_dir.to_path_buf(), false)
                    }
                }
            }
        }
        None => (default_data_dir.to_path_buf(), false),
    };

    let default_runtimes = data_dir.join("runtimes");
    let (runtimes_candidate, runtimes_from_env) = match non_empty_trimmed(env_runtimes_dir) {
        Some(path) => (Some(PathBuf::from(path)), true),
        None => (
            config
                .as_ref()
                .and_then(|cfg| non_empty_trimmed(cfg.runtimes_dir.as_deref()))
                .map(PathBuf::from),
            false,
        ),
    };

    let (runtimes_dir, custom_runtimes_dir) = match runtimes_candidate {
        Some(candidate) => {
            if same_directory(&candidate, &default_runtimes) {
                (None, false)
            } else {
                match validate_startup_dir(&candidate, runtimes_from_env) {
                    Ok(()) => (Some(candidate), true),
                    Err(reason) => {
                        append_warning(
                            &mut warning,
                            format!(
                                "Configured browser runtimes directory \"{}\" is unavailable ({reason}). Using default runtimes directory instead.",
                                candidate.display()
                            ),
                        );
                        (None, false)
                    }
                }
            }
        }
        None => (None, false),
    };

    ResolvedStoragePaths {
        default_data_dir: default_data_dir.to_path_buf(),
        data_dir,
        runtimes_dir,
        custom_data_dir,
        custom_runtimes_dir,
        warning,
    }
}

#[cfg(test)]
mod tests {
    use super::{resolve_storage_paths_with_env, POINTER_FILE};
    use std::fs;

    #[test]
    fn defaults_when_pointer_file_is_absent() {
        let default_dir = tempfile::tempdir().unwrap();
        let resolved = resolve_storage_paths_with_env(default_dir.path(), None, None);
        assert_eq!(resolved.default_data_dir, default_dir.path());
        assert_eq!(resolved.data_dir, default_dir.path());
        assert_eq!(resolved.runtimes_dir, None);
        assert!(!resolved.custom_data_dir);
        assert!(!resolved.custom_runtimes_dir);
        assert_eq!(resolved.warning, None);
    }

    #[test]
    fn resolves_configured_custom_data_and_runtimes_dirs() {
        let default_dir = tempfile::tempdir().unwrap();
        let custom_data = tempfile::tempdir().unwrap();
        let custom_runtimes = tempfile::tempdir().unwrap();
        fs::write(
            default_dir.path().join(POINTER_FILE),
            serde_json::json!({
                "version": 1,
                "dataDir": custom_data.path(),
                "runtimesDir": custom_runtimes.path(),
            })
            .to_string(),
        )
        .unwrap();

        let resolved = resolve_storage_paths_with_env(default_dir.path(), None, None);
        assert_eq!(resolved.data_dir, custom_data.path());
        assert_eq!(
            resolved.runtimes_dir.as_deref(),
            Some(custom_runtimes.path())
        );
        assert!(resolved.custom_data_dir);
        assert!(resolved.custom_runtimes_dir);
        assert_eq!(resolved.warning, None);
    }

    #[test]
    fn falls_back_with_warning_when_configured_custom_dir_is_missing() {
        let default_dir = tempfile::tempdir().unwrap();
        let missing_data = default_dir.path().join("missing-drive-data");
        let missing_runtimes = default_dir.path().join("missing-drive-runtimes");
        fs::write(
            default_dir.path().join(POINTER_FILE),
            serde_json::json!({
                "version": 1,
                "dataDir": missing_data,
                "runtimesDir": missing_runtimes,
            })
            .to_string(),
        )
        .unwrap();

        let resolved = resolve_storage_paths_with_env(default_dir.path(), None, None);
        assert_eq!(resolved.data_dir, default_dir.path());
        assert_eq!(resolved.runtimes_dir, None);
        assert!(!resolved.custom_data_dir);
        assert!(!resolved.custom_runtimes_dir);
        assert!(!missing_data.exists());
        assert!(!missing_runtimes.exists());
        let warning = resolved.warning.expect("fallback warning expected");
        assert!(warning.contains("missing-drive-data"));
        assert!(warning.contains("missing-drive-runtimes"));
    }

    #[test]
    fn falls_back_when_pointer_is_corrupt_or_relative() {
        let default_dir = tempfile::tempdir().unwrap();
        fs::write(default_dir.path().join(POINTER_FILE), b"{not-json").unwrap();
        let corrupt = resolve_storage_paths_with_env(default_dir.path(), None, None);
        assert_eq!(corrupt.data_dir, default_dir.path());
        assert!(corrupt.warning.is_some());

        fs::write(
            default_dir.path().join(POINTER_FILE),
            br#"{"version":1,"dataDir":"relative/path"}"#,
        )
        .unwrap();
        let relative = resolve_storage_paths_with_env(default_dir.path(), None, None);
        assert_eq!(relative.data_dir, default_dir.path());
        assert!(!relative.custom_data_dir);
        assert!(relative
            .warning
            .as_deref()
            .unwrap()
            .contains("not absolute"));
    }

    #[test]
    fn env_overrides_take_precedence_and_create_valid_target() {
        let default_dir = tempfile::tempdir().unwrap();
        let env_base = tempfile::tempdir().unwrap();
        let env_data = env_base.path().join("env-data");
        let env_runtimes = env_base.path().join("env-runtimes");

        let resolved = resolve_storage_paths_with_env(
            default_dir.path(),
            Some(env_data.to_str().unwrap()),
            Some(env_runtimes.to_str().unwrap()),
        );
        assert_eq!(resolved.data_dir, env_data);
        assert_eq!(
            resolved.runtimes_dir.as_deref(),
            Some(env_runtimes.as_path())
        );
        assert!(resolved.custom_data_dir);
        assert!(resolved.custom_runtimes_dir);
        assert!(env_data.is_dir());
        assert!(env_runtimes.is_dir());
        assert_eq!(resolved.warning, None);
    }

    #[test]
    fn falls_back_when_configured_path_is_a_regular_file() {
        let default_dir = tempfile::tempdir().unwrap();
        let file_path = default_dir.path().join("not-a-dir");
        fs::write(&file_path, b"hello").unwrap();
        fs::write(
            default_dir.path().join(POINTER_FILE),
            serde_json::json!({
                "version": 1,
                "dataDir": file_path,
            })
            .to_string(),
        )
        .unwrap();

        let resolved = resolve_storage_paths_with_env(default_dir.path(), None, None);
        assert_eq!(resolved.data_dir, default_dir.path());
        assert!(!resolved.custom_data_dir);
        assert!(resolved
            .warning
            .as_deref()
            .unwrap()
            .contains("not a directory"));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn falls_back_when_configured_dir_is_unwritable() {
        use std::os::unix::fs::PermissionsExt;

        let default_dir = tempfile::tempdir().unwrap();
        let readonly_dir = tempfile::tempdir().unwrap();
        fs::set_permissions(readonly_dir.path(), fs::Permissions::from_mode(0o555)).unwrap();

        fs::write(
            default_dir.path().join(POINTER_FILE),
            serde_json::json!({
                "version": 1,
                "dataDir": readonly_dir.path(),
            })
            .to_string(),
        )
        .unwrap();

        let resolved = resolve_storage_paths_with_env(default_dir.path(), None, None);
        // Restore permissions before tempdir drops.
        let _ = fs::set_permissions(readonly_dir.path(), fs::Permissions::from_mode(0o755));

        if unsafe { libc::geteuid() } != 0 {
            assert_eq!(resolved.data_dir, default_dir.path());
            assert!(!resolved.custom_data_dir);
            assert!(resolved.warning.is_some());
        }
    }
}
