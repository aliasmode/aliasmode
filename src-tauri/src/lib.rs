mod browser;
mod credentials;
mod releases;
mod runtime_descriptor;
mod shutdown;
mod sidecar;
mod storage_location;
mod tray;
mod update_attempt;
mod update_download;

use credentials::{credential_delete, credential_get, credential_set, CredentialOrigin};
use rand::random;
use std::{
    error::Error,
    ffi::{OsStr, OsString},
    fs, io,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicI32, Ordering},
        Arc,
    },
};
use tauri::{
    ipc::CapabilityBuilder,
    webview::{NewWindowResponse, PageLoadEvent},
    Manager, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_shell::ShellExt;

const IMPORT_RESTRICTION: &str = "Windows DPAPI protects persisted browser secrets, so this import works only for the same Windows machine and account. Persisted persona fields are preserved, but runtime or browser differences can change the account-visible fingerprint.";

const ALLOWED_EXTERNAL_URLS: [&str; 17] = [
    "https://aliasmode.com/support/",
    "https://aliasmode.com/supporters/",
    "https://aliasmode.com/terms/",
    "https://aliasmode.com/privacy/",
    "https://aliasmode.com/acceptable-use/",
    "https://nobleproxy.com/t/aliasmode",
    "https://t.me/aliasmode",
    "https://t.me/aliasmodeZH",
    "https://t.me/aliasmodeRU",
    "https://github.com/aliasmode/aliasmode",
    "https://xreacher.com/",
    "https://xreacher.com/?utm_source=aliasmode&utm_medium=app&utm_campaign=outreach&utm_content=profile-editor",
    "https://platform.openai.com/api-keys",
    "https://platform.claude.com/keys/api-keys",
    "https://aistudio.google.com/apikey",
    "https://openrouter.ai/settings/keys",
    "https://platform.deepseek.com/api_keys",
];

const WINDOWS_ACCEPTANCE_BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

fn windows_acceptance_browser_args(enabled: bool, debug_port: Option<&str>) -> Option<String> {
    if !enabled {
        return None;
    }
    let debug_port = debug_port.unwrap_or("0").parse::<u16>().ok()?;
    Some(format!(
        "{WINDOWS_ACCEPTANCE_BROWSER_ARGS} --remote-debugging-port={debug_port}"
    ))
}

fn allowed_external_url(url: &str) -> bool {
    ALLOWED_EXTERNAL_URLS.contains(&url)
        || proxy_offer_url(url)
        || stripe_checkout_url(url)
        || nobleproxy_handoff_url(url)
        || services_go_url(url)
}

/// A Visit button on the Services page opens aliasmode.com/go/<slug>, which counts the click and redirects.
/// Only lowercase letters, digits and hyphens in the slug, with no query and no fragment.
fn services_go_url(url: &str) -> bool {
    let Some(slug) = url.strip_prefix("https://aliasmode.com/go/") else {
        return false;
    };
    (1..=64).contains(&slug.len())
        && !slug.starts_with('-')
        && slug
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

/// "Manage on NobleProxy" opens the short-lived sign-in link that AliasMode Cloud got from NobleProxy.
/// Only this exact form: one `h` token of URL-safe characters, no other parameter and no fragment.
fn nobleproxy_handoff_url(url: &str) -> bool {
    let Some(token) = url.strip_prefix("https://nobleproxy.com/continue/aliasmode?h=") else {
        return false;
    };
    token.len() >= 20
        && token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

/// A wallet top-up by card opens the Stripe Checkout page that AliasMode Cloud created.
/// Only that host, with plain path and fragment characters, so no query can redirect elsewhere.
fn stripe_checkout_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://checkout.stripe.com/") else {
        return false;
    };
    (1..=2000).contains(&rest.len())
        && rest
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"/_-.#%=+~".contains(&byte))
}

/// The proxy offer link can name the button that was clicked, a quantity and the app language.
fn proxy_offer_url(url: &str) -> bool {
    let Some(query) = url.strip_prefix("https://nobleproxy.com/t/aliasmode?") else {
        return false;
    };
    query.split('&').all(|pair| {
        pair.split_once('=').is_some_and(|(key, value)| {
            matches!(key, "src" | "qty" | "lang")
                && (1..=32).contains(&value.len())
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
    })
}

#[allow(deprecated)]
fn open_external_url(app: &tauri::AppHandle, url: &str) {
    let _ = app.shell().open(url, None);
}

#[derive(Default)]
struct RevealRequested(AtomicBool);

fn boxed(error: impl Into<String>) -> Box<dyn Error> {
    io::Error::other(error.into()).into()
}

struct StartupCleanup<F: FnOnce()> {
    cleanup: Option<F>,
}

impl<F: FnOnce()> StartupCleanup<F> {
    fn new(cleanup: F) -> Self {
        Self {
            cleanup: Some(cleanup),
        }
    }

    fn disarm(&mut self) {
        let _ = self.cleanup.take();
    }
}

impl<F: FnOnce()> Drop for StartupCleanup<F> {
    fn drop(&mut self) {
        if let Some(cleanup) = self.cleanup.take() {
            cleanup();
        }
    }
}

fn background_requested<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    args.into_iter()
        .any(|arg| arg.as_ref() == OsStr::new("--background"))
}

fn packaged_node_package_version(root: &Path, package: &str) -> Result<String, Box<dyn Error>> {
    let manifest = package
        .split('/')
        .fold(root.join("node_modules"), |path, segment| {
            path.join(segment)
        })
        .join("package.json");
    let value: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest).map_err(|error| {
            boxed(format!(
                "packaged agent dependency is unavailable: {package}: {error}"
            ))
        })?)?;
    value
        .get("version")
        .and_then(|version| version.as_str())
        .map(str::to_owned)
        .ok_or_else(|| {
            boxed(format!(
                "packaged agent dependency has no version: {package}"
            ))
        })
}

fn configured_local_mode(data_dir: &Path) -> bool {
    fs::read(data_dir.join("config.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .is_some_and(|config| {
            config.get("version").and_then(|version| version.as_u64()) == Some(1)
                && config.get("mode").and_then(|mode| mode.as_str()) == Some("local")
        })
}

fn cli_compatible_windows_path(path: &Path) -> PathBuf {
    let text = path.as_os_str().to_string_lossy();
    text.strip_prefix(r"\\?\UNC\")
        .map(|path| PathBuf::from(format!(r"\\{path}")))
        .or_else(|| text.strip_prefix(r"\\?\").map(PathBuf::from))
        .unwrap_or_else(|| path.to_path_buf())
}

#[derive(Debug, PartialEq)]
struct CloakpitImportRequest {
    source: Option<PathBuf>,
    profile_root: Option<PathBuf>,
}

fn parse_cloakpit_import_args(
    args: impl IntoIterator<Item = OsString>,
) -> Result<Option<CloakpitImportRequest>, String> {
    let args: Vec<OsString> = args.into_iter().collect();
    let marker = OsString::from("--import-cloakpit");
    let Some(index) = args.iter().position(|arg| arg == &marker) else {
        return Ok(None);
    };
    if args[..index].iter().any(|arg| !arg.is_empty()) {
        return Err("--import-cloakpit cannot be combined with other arguments".to_owned());
    }
    let mut source = None;
    let mut profile_root = None;
    let mut cursor = index + 1;
    while cursor < args.len() {
        if args[cursor] == "--cloakpit-profile-root" {
            cursor += 1;
            let value = args
                .get(cursor)
                .filter(|value| !value.is_empty())
                .ok_or_else(|| "--cloakpit-profile-root requires a directory".to_owned())?;
            if profile_root.replace(PathBuf::from(value)).is_some() {
                return Err("--cloakpit-profile-root was provided more than once".to_owned());
            }
        } else if args[cursor].to_string_lossy().starts_with("--") {
            return Err(format!(
                "unknown import option: {}",
                args[cursor].to_string_lossy()
            ));
        } else if source.replace(PathBuf::from(&args[cursor])).is_some() {
            return Err("only one Cloakpit source directory can be imported".to_owned());
        }
        cursor += 1;
    }
    Ok(Some(CloakpitImportRequest {
        source,
        profile_root,
    }))
}

fn present_import_result(app: &tauri::AppHandle, ok: bool, message: &str) {
    app.dialog()
        .message(message)
        .title(if ok {
            "Cloakpit import complete"
        } else {
            "Cloakpit import failed"
        })
        .kind(if ok {
            MessageDialogKind::Info
        } else {
            MessageDialogKind::Error
        })
        .buttons(MessageDialogButtons::Ok)
        .blocking_show();
}

/// Brings the browser window of `pid` to the front on Windows. Firefox's own raise only restores
/// a minimized window, and Windows lets only the active app move another app's window forward;
/// this app is active while the user clicks "Bring to front".
#[tauri::command]
fn raise_window(pid: u32) {
    #[cfg(windows)]
    {
        use windows::core::BOOL;
        use windows::Win32::Foundation::{HWND, LPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetWindow, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
            SetForegroundWindow, ShowWindow, GW_OWNER, SW_RESTORE,
        };
        struct Search {
            pids: Vec<u32>,
            found: Option<HWND>,
        }
        // Windows lists top-level windows front to back, so the first match is the one last used.
        unsafe extern "system" fn visit(window: HWND, data: LPARAM) -> BOOL {
            // SAFETY: `data` points at the Search below for the whole EnumWindows call.
            let search = unsafe { &mut *(data.0 as *mut Search) };
            let mut owner = 0;
            unsafe { GetWindowThreadProcessId(window, Some(&mut owner as *mut u32)) };
            let owned = unsafe { GetWindow(window, GW_OWNER) }.is_ok();
            if search.pids.contains(&owner)
                && unsafe { IsWindowVisible(window) }.as_bool()
                && !owned
            {
                search.found = Some(window);
                return false.into();
            }
            true.into()
        }
        let mut search = Search {
            pids: with_children(pid),
            found: None,
        };
        // SAFETY: the callback reads `search` only during this call.
        let _ = unsafe { EnumWindows(Some(visit), LPARAM(&mut search as *mut Search as isize)) };
        if let Some(window) = search.found {
            // SAFETY: plain Win32 calls on a window handle that EnumWindows returned.
            unsafe {
                if IsIconic(window).as_bool() {
                    let _ = ShowWindow(window, SW_RESTORE);
                }
                let _ = SetForegroundWindow(window);
            }
        }
    }
    #[cfg(not(windows))]
    let _ = pid;
}

/// The process and its direct children: Firefox starts through a launcher, and the child owns the window.
#[cfg(windows)]
fn with_children(pid: u32) -> Vec<u32> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    let mut pids = vec![pid];
    // SAFETY: the snapshot is closed below, and the entry carries its size as the API asks.
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return pids;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut more = Process32FirstW(snapshot, &mut entry).is_ok();
        while more {
            if entry.th32ParentProcessID == pid {
                pids.push(entry.th32ProcessID);
            }
            more = Process32NextW(snapshot, &mut entry).is_ok();
        }
        let _ = CloseHandle(snapshot);
    }
    pids
}

/// Places the front window of each process beside and below the others on the app's screen.
/// tileWindows in window-fit.ts does the same for the other systems.
#[tauri::command]
fn tile_windows(window: tauri::WebviewWindow, pids: Vec<u32>) {
    #[cfg(windows)]
    {
        use windows::core::BOOL;
        use windows::Win32::Foundation::{HWND, LPARAM};
        use windows::Win32::Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetWindow, GetWindowThreadProcessId, IsWindowVisible, SetWindowPos,
            ShowWindow, GW_OWNER, HWND_TOP, SWP_NOACTIVATE, SW_RESTORE,
        };
        // Windows lists top-level windows front to back, so the first match is the one last used.
        unsafe extern "system" fn visit(window: HWND, data: LPARAM) -> BOOL {
            // SAFETY: `data` points at the list below for the whole EnumWindows call.
            let found = unsafe { &mut *(data.0 as *mut Vec<(Vec<u32>, Option<HWND>)>) };
            let mut owner = 0;
            unsafe { GetWindowThreadProcessId(window, Some(&mut owner as *mut u32)) };
            let owned = unsafe { GetWindow(window, GW_OWNER) }.is_ok();
            if unsafe { IsWindowVisible(window) }.as_bool() && !owned {
                if let Some(slot) = found
                    .iter_mut()
                    .find(|item| item.0.contains(&owner) && item.1.is_none())
                {
                    slot.1 = Some(window);
                }
            }
            true.into()
        }
        let Ok(app) = window.hwnd() else { return };
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        // SAFETY: plain Win32 calls on this app's own window and a sized struct.
        unsafe {
            let monitor = MonitorFromWindow(HWND(app.0), MONITOR_DEFAULTTONEAREST);
            if !GetMonitorInfoW(monitor, &mut info).as_bool() {
                return;
            }
        }
        let mut found: Vec<(Vec<u32>, Option<HWND>)> = pids
            .into_iter()
            .map(|pid| (with_children(pid), None))
            .collect();
        // SAFETY: the callback uses `found` only during this call.
        let _ = unsafe { EnumWindows(Some(visit), LPARAM(&mut found as *mut _ as isize)) };
        let windows: Vec<HWND> = found.into_iter().filter_map(|item| item.1).collect();
        let area = info.rcWork;
        let tiles = tile_places(
            windows.len() as i32,
            area.right - area.left,
            area.bottom - area.top,
        );
        for (window, (left, top, width, height)) in windows.into_iter().zip(tiles) {
            // SAFETY: plain Win32 calls on window handles that EnumWindows returned.
            unsafe {
                let _ = ShowWindow(window, SW_RESTORE);
                let _ = SetWindowPos(
                    window,
                    Some(HWND_TOP),
                    area.left + left,
                    area.top + top,
                    width,
                    height,
                    SWP_NOACTIVATE,
                );
            }
        }
    }
    #[cfg(not(windows))]
    let _ = (window, pids);
}

/// (left, top, width, height) of each window in an area of this size.
#[cfg(any(windows, test))]
fn tile_places(count: i32, area_width: i32, area_height: i32) -> Vec<(i32, i32, i32, i32)> {
    if count < 1 {
        return Vec::new();
    }
    let least = if area_width > 2 * area_height { 3 } else { 2 };
    let columns = count.min(((count as f64).sqrt().ceil() as i32).max(least));
    let rows = (count + columns - 1) / columns;
    let width = area_width.min((area_width / columns).max(500));
    let height = area_height.min((area_height / rows).max(400));
    let step = |index: i32, steps: i32, room: i32| {
        if steps > 1 {
            index * room / (steps - 1)
        } else {
            0
        }
    };
    (0..count)
        .map(|index| {
            (
                step(index % columns, columns, area_width - width),
                step(index / columns, rows, area_height - height),
                width,
                height,
            )
        })
        .collect()
}

#[tauri::command]
async fn pick_storage_directory(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    origin: tauri::State<'_, CredentialOrigin>,
    initial_dir: Option<String>,
    title: Option<String>,
) -> Result<Option<String>, String> {
    credentials::authorize(&window, &origin)?;
    let mut dialog = app
        .dialog()
        .file()
        .set_title(title.as_deref().unwrap_or("Choose storage folder"));
    if let Some(dir) = initial_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let path = PathBuf::from(dir);
        if path.is_dir() {
            dialog = dialog.set_directory(path);
        }
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    dialog.pick_folder(move |folder| {
        let _ = tx.send(folder);
    });
    let picked = rx
        .await
        .map_err(|_| "folder picker dialog did not return a result".to_owned())?;
    let Some(folder) = picked else {
        return Ok(None);
    };
    let path = folder
        .into_path()
        .map_err(|_| "selected folder path is unavailable".to_owned())?;
    Ok(Some(
        cli_compatible_windows_path(&path)
            .to_string_lossy()
            .into_owned(),
    ))
}

#[cfg(test)]
mod tests {
    #[test]
    fn tiles_fill_the_screen_and_stay_on_it() {
        assert_eq!(
            super::tile_places(2, 1600, 900),
            vec![(0, 0, 800, 900), (800, 0, 800, 900)]
        );
        assert!(super::tile_places(30, 1600, 900)
            .iter()
            .all(|(x, y, w, h)| x + w <= 1600 && y + h <= 900));
        assert!(super::tile_places(0, 1600, 900).is_empty());
    }

    use super::{
        allowed_external_url, background_requested, cli_compatible_windows_path,
        configured_local_mode, parse_cloakpit_import_args, windows_acceptance_browser_args,
        CloakpitImportRequest, StartupCleanup,
    };
    use std::{
        cell::Cell,
        ffi::OsString,
        fs,
        path::{Path, PathBuf},
    };

    #[test]
    fn startup_cleanup_runs_only_while_armed() {
        let cleaned = Cell::new(0);
        {
            let _guard = StartupCleanup::new(|| cleaned.set(cleaned.get() + 1));
        }
        assert_eq!(cleaned.get(), 1);

        {
            let mut guard = StartupCleanup::new(|| cleaned.set(cleaned.get() + 1));
            guard.disarm();
        }
        assert_eq!(cleaned.get(), 1);
    }

    #[test]
    fn recognizes_only_the_explicit_background_switch() {
        assert!(background_requested(["aliasmode.exe", "--background"]));
        assert!(!background_requested([
            "aliasmode.exe",
            "--background-worker"
        ]));
        assert!(!background_requested(["aliasmode.exe"]));
    }

    #[test]
    fn recognizes_configured_local_mode() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!configured_local_mode(dir.path()));
        fs::write(
            dir.path().join("config.json"),
            br#"{"version":1,"mode":"local","localAnalytics":false}"#,
        )
        .unwrap();
        assert!(configured_local_mode(dir.path()));
        fs::write(dir.path().join("config.json"), br#"{"mode":"local"}"#).unwrap();
        assert!(!configured_local_mode(dir.path()));
        fs::write(
            dir.path().join("config.json"),
            br#"{"version":1,"mode":"cloud"}"#,
        )
        .unwrap();
        assert!(!configured_local_mode(dir.path()));
    }

    #[test]
    fn allows_only_explicit_external_pages() {
        for url in [
            "https://aliasmode.com/support/",
            "https://aliasmode.com/supporters/",
            "https://aliasmode.com/terms/",
            "https://aliasmode.com/privacy/",
            "https://aliasmode.com/acceptable-use/",
            "https://nobleproxy.com/t/aliasmode",
            "https://t.me/aliasmode",
            "https://t.me/aliasmodeZH",
            "https://t.me/aliasmodeRU",
            "https://github.com/aliasmode/aliasmode",
            "https://xreacher.com/",
            "https://xreacher.com/?utm_source=aliasmode&utm_medium=app&utm_campaign=outreach&utm_content=profile-editor",
            "https://nobleproxy.com/t/aliasmode?src=sidebar-cart",
            "https://nobleproxy.com/t/aliasmode?src=proxies-no-proxy&qty=12",
            "https://nobleproxy.com/t/aliasmode?src=profile-dialog&lang=zh-CN",
            "https://nobleproxy.com/t/aliasmode?src=import-no-proxy&qty=3&lang=ru-RU",
            "https://checkout.stripe.com/c/pay/cs_test_a1B2c3D4e5#fidkdWxOYHwnPyd1blpxYHZxWjA0SmZ%2FPWBWfQ%3D%3D",
            "https://checkout.stripe.com/g/pay/cs_live_a1jR9tbRvftQTDnmkkEdu4o1ARCgIj9J3DTTo8l00zJaV7fDtKOBAig94s#fidkIqPtHjp%2FJquzcfcZx1PosH%2Bk1gj53e5bB%2FYEU9Qeax5zomqD%2BbPa6YlsAE%2BmL8aLtkhyX%3DK4spAcpw7fMm%2Bbs9vYnQYSD%2FwifHdJs%2BCcwEWQ5Ke%2Bl41LGRZa0Bt1%3DgVgfpLfu%2FzO89tc6XiCHUD%3DS5R5GSWN12T3%2B3Aqr9O%2FIhWPKNwrb%3DiJ2AdzHwM%2FZMNWNVJgF%3Da3J29nmKI%2BWnnH9Xl4iUX5%2BS5tRschFC3YGY%2F6XLgHVx7O5pQeG%2FCB%3D%3D",
            "https://nobleproxy.com/continue/aliasmode?h=Ab3_x-Yz09Ab3_x-Yz09",
            "https://nobleproxy.com/continue/aliasmode?h=hJ8kQ2mN5pR7sT9vW1xY3zA6bC8dE0fG",
            "https://aliasmode.com/go/nobleproxy",
            "https://platform.openai.com/api-keys",
            "https://platform.claude.com/keys/api-keys",
            "https://aistudio.google.com/apikey",
            "https://openrouter.ai/settings/keys",
            "https://platform.deepseek.com/api_keys",
            "https://aliasmode.com/go/sms-activate-2",
        ] {
            assert!(allowed_external_url(url));
        }
        for url in [
            "http://aliasmode.com/terms/",
            "https://cloud.aliasmode.com/terms/",
            "https://aliasmode.com/terms/extra",
            "https://aliasmode.com/terms/?continue=https://example.com",
            "https://example.com/terms/",
            "http://nobleproxy.com/t/aliasmode",
            "https://nobleproxy.com/t/aliasmode/",
            "https://nobleproxy.com/t/aliasmode?source=app",
            "https://nobleproxy.com/t/aliasmode?",
            "https://nobleproxy.com/t/aliasmode?src=",
            "https://nobleproxy.com/t/aliasmode?src=sidebar-cart&next=https://example.com",
            "https://nobleproxy.com/t/aliasmode?src=a%2Fb",
            "https://nobleproxy.com/t/aliasmode?src=sidebar-cart#fragment",
            "https://nobleproxy.com/t/aliasmode/?src=sidebar-cart",
            "https://nobleproxy.com/t/other?src=sidebar-cart",
            "https://nobleproxy.com/t/another-campaign",
            "https://example.com/t/aliasmode",
            "https://xreacher.com/?utm_source=aliasmode&utm_medium=app&utm_campaign=outreach&utm_content=profile-editor&profile=example",
            "https://checkout.stripe.com/",
            "http://checkout.stripe.com/c/pay/cs_test_a1",
            "https://checkout.stripe.com.example.com/c/pay/cs_test_a1",
            "https://checkout.stripe.com@example.com/c/pay/cs_test_a1",
            "https://checkout.stripe.com/c/pay/cs_test_a1?redirect=https://example.com",
            "https://checkout.stripe.com/c/pay/cs test",
            "https://checkout.stripe.com/c/pay/cs_test\\@example.com",
            "https://dashboard.stripe.com/c/pay/cs_test_a1",
            "https://stripe.com/c/pay/cs_test_a1",
            "https://nobleproxy.com/continue/aliasmode?h=",
            "https://nobleproxy.com/continue/aliasmode?h=Ab3_x-Yz09Ab3_x-Yz0",
            "https://nobleproxy.com/continue/aliasmode?h=Ab3_x-Yz09Ab3_x-Yz09&next=https://example.com",
            "https://nobleproxy.com/continue/aliasmode?h=Ab3_x-Yz09Ab3_x-Yz09#fragment",
            "https://nobleproxy.com/continue/aliasmode?next=x&h=Ab3_x-Yz09Ab3_x-Yz09",
            "https://nobleproxy.com/continue/aliasmode?h=Ab3_x-Yz09Ab3_x-Yz09%2F",
            "https://nobleproxy.com/continue/aliasmode?h=Ab3_x-Yz09.Ab3_x-Yz09",
            "https://nobleproxy.com/continue/aliasmode/?h=Ab3_x-Yz09Ab3_x-Yz09",
            "https://nobleproxy.com/continue/other?h=Ab3_x-Yz09Ab3_x-Yz09",
            "http://nobleproxy.com/continue/aliasmode?h=Ab3_x-Yz09Ab3_x-Yz09",
            "https://nobleproxy.com.example.com/continue/aliasmode?h=Ab3_x-Yz09Ab3_x-Yz09",
            "https://nobleproxy.com@example.com/continue/aliasmode?h=Ab3_x-Yz09Ab3_x-Yz09",
            "https://app.nobleproxy.com/continue/aliasmode?h=Ab3_x-Yz09Ab3_x-Yz09",
            "https://aliasmode.com/go/",
            "https://aliasmode.com/go/-nobleproxy",
            "https://aliasmode.com/go/NobleProxy",
            "https://aliasmode.com/go/nobleproxy/",
            "https://aliasmode.com/go/nobleproxy?next=https://example.com",
            "https://aliasmode.com/go/nobleproxy#fragment",
            "https://aliasmode.com/go/a%2Fb",
            "https://aliasmode.com/go/../terms/",
            "http://aliasmode.com/go/nobleproxy",
            "https://cloud.aliasmode.com/go/nobleproxy",
            "https://aliasmode.com.example.com/go/nobleproxy",
            "https://aliasmode.com@example.com/go/nobleproxy",
        ] {
            assert!(!allowed_external_url(url));
        }
    }

    #[test]
    fn enables_webview_debugging_only_for_acceptance() {
        assert_eq!(windows_acceptance_browser_args(false, Some("50401")), None);
        assert_eq!(
            windows_acceptance_browser_args(true, None),
            Some("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port=0".to_owned()),
        );
        assert_eq!(
            windows_acceptance_browser_args(true, Some("50401")),
            Some("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port=50401".to_owned()),
        );
    }

    #[test]
    fn removes_windows_namespace_prefix_before_cli_use() {
        assert_eq!(
            cli_compatible_windows_path(Path::new(r"\\?\C:\Users\AliasMode\playwright")),
            PathBuf::from(r"C:\Users\AliasMode\playwright"),
        );
        assert_eq!(
            cli_compatible_windows_path(Path::new(r"\\?\UNC\server\share\playwright")),
            PathBuf::from(r"\\server\share\playwright"),
        );
    }

    #[test]
    fn parses_installed_cloakpit_import_arguments() {
        let args = [
            "--import-cloakpit",
            r"C:\Cloakpit",
            "--cloakpit-profile-root",
            r"D:\Legacy\profiles",
        ]
        .map(OsString::from);
        assert_eq!(
            parse_cloakpit_import_args(args).unwrap(),
            Some(CloakpitImportRequest {
                source: Some(PathBuf::from(r"C:\Cloakpit")),
                profile_root: Some(PathBuf::from(r"D:\Legacy\profiles")),
            }),
        );
        assert_eq!(
            parse_cloakpit_import_args([OsString::from("--import-cloakpit")]).unwrap(),
            Some(CloakpitImportRequest {
                source: None,
                profile_root: None
            }),
        );
        assert!(parse_cloakpit_import_args(
            ["--import-cloakpit", "one", "two"].map(OsString::from)
        )
        .is_err());
        assert_eq!(
            parse_cloakpit_import_args(Vec::<OsString>::new()).unwrap(),
            None
        );
    }
}

pub fn run() {
    // WebKitGTK's DMA-BUF renderer shows an empty window with several graphics drivers
    // (NVIDIA in particular). The dashboard needs no GPU path.
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
    let background = background_requested(std::env::args_os());
    let update_relaunch = update_attempt::parse_relaunch_argument(std::env::args_os().skip(1));
    let import_request = parse_cloakpit_import_args(std::env::args_os().skip(1));
    let app = tauri::Builder::default()
        .manage(RevealRequested::default())
        .manage(releases::UpdateCoordinator::default())
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if background_requested(argv) {
                return;
            }
            app.state::<RevealRequested>()
                .0
                .store(true, Ordering::Release);
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            credential_get,
            credential_set,
            credential_delete,
            raise_window,
            tile_windows,
            pick_storage_directory,
            runtime_descriptor::agent_runtime_ready,
            runtime_descriptor::script_capability,
            shutdown::restart_after_mode_change,
            tray::tray_panel_action,
            tray::tray_panel_size,
            tray::get_close_to_tray,
            tray::set_close_to_tray,
            releases::check_for_updates,
            releases::last_update_result,
            releases::update_now,
        ])
        .setup(move |app| {
            let default_data_dir = app.path().app_data_dir()?;
            fs::create_dir_all(&default_data_dir)?;
            let storage = storage_location::resolve_storage_paths(&default_data_dir);
            if let Some(warning) = storage.warning.as_deref() {
                eprintln!("AliasMode storage location fallback: {warning}");
            }
            let data_dir = storage.data_dir.clone();
            match import_request {
                Err(error) => {
                    present_import_result(
                        app.handle(),
                        false,
                        &format!("{error}. {IMPORT_RESTRICTION}"),
                    );
                    app.handle().exit(1);
                    return Ok(());
                }
                Ok(Some(request)) => {
                    let result = tauri::async_runtime::block_on(sidecar::run_import(
                        app.handle(),
                        &data_dir,
                        request.source.as_deref(),
                        request.profile_root.as_deref(),
                    ));
                    match result {
                        Ok(record) => {
                            present_import_result(app.handle(), record.ok, &record.message);
                            app.handle().exit(if record.ok { 0 } else { 1 });
                        }
                        Err(error) => {
                            present_import_result(
                                app.handle(),
                                false,
                                &format!("{error}. {IMPORT_RESTRICTION}"),
                            );
                            app.handle().exit(1);
                        }
                    }
                    return Ok(());
                }
                Ok(None) => {}
            }
            fs::create_dir_all(data_dir.join("profiles"))?;
            fs::create_dir_all(data_dir.join("inbox"))?;
            #[cfg(not(windows))]
            credentials::set_secret_dir(&default_data_dir);

            let resource_dir = app.path().resource_dir()?;
            let mut firefox = browser::verify_firefox_resource(&resource_dir).map_err(boxed)?;
            firefox.executable = cli_compatible_windows_path(&firefox.executable);
            let playwright_runtime = cli_compatible_windows_path(
                &resource_dir
                    .join("playwright")
                    .canonicalize()
                    .map_err(|error| {
                        boxed(format!(
                            "packaged Playwright runtime is unavailable: {error}"
                        ))
                    })?,
            );
            let playwright_manifest = playwright_runtime
                .join("node_modules")
                .join("playwright-core")
                .join("package.json");
            let node_executable = playwright_runtime.join("node").join(if cfg!(windows) {
                "node.exe"
            } else {
                "node"
            });
            let worker_script = playwright_runtime.join("worker.mjs");
            let firefox_worker_script = playwright_runtime.join("firefox-worker.mjs");
            let playwright_worker_script = playwright_runtime.join("playwright-worker.mjs");
            let agent_root = playwright_runtime.join("agent");
            if !playwright_manifest.is_file()
                || !node_executable.is_file()
                || !worker_script.is_file()
                || !firefox_worker_script.is_file()
                || !playwright_worker_script.is_file()
                || !agent_root.join("mcp-host.mjs").is_file()
                || !agent_root.join("playwright-proxy.mjs").is_file()
                || !agent_root.join("playwright-runner.mjs").is_file()
                || !agent_root.join("runtime-client.mjs").is_file()
            {
                return Err(boxed("packaged Playwright and MCP runtime is incomplete"));
            }
            for (package, expected) in [
                ("playwright-core", "1.58.2"),
                ("@modelcontextprotocol/sdk", "1.30.0"),
                ("@playwright/mcp", "0.0.56"),
                ("playwright", "1.58.0-alpha-2026-01-16"),
            ] {
                if packaged_node_package_version(&playwright_runtime, package)? != expected {
                    return Err(boxed(format!(
                        "packaged agent dependency version mismatch: {package}"
                    )));
                }
            }
            if !cfg!(dev) {
                let helper = std::env::current_exe()?
                    .parent()
                    .ok_or_else(|| boxed("AliasMode installation directory is unavailable"))?
                    .join(if cfg!(windows) {
                        "aliasmode-mcp.exe"
                    } else {
                        "aliasmode-mcp"
                    });
                if !helper.is_file() {
                    return Err(boxed("installed AliasMode agent helper is unavailable"));
                }
            }
            let nonce = hex::encode(random::<[u8; 32]>());
            let agent_nonce = hex::encode(random::<[u8; 32]>());
            let handle = app.handle().clone();
            let (sidecar, port) = tauri::async_runtime::block_on(sidecar::launch_and_verify(
                &handle,
                &default_data_dir,
                &data_dir,
                storage.runtimes_dir.as_deref(),
                storage.warning.as_deref(),
                &firefox,
                &playwright_runtime,
                &nonce,
                &agent_nonce,
                background,
            ))
            .map_err(boxed)?;
            let cleanup_sidecar = sidecar.clone();
            let mut startup_cleanup = StartupCleanup::new(move || {
                let _ = cleanup_sidecar.kill_owned();
            });

            let runtime_descriptor = runtime_descriptor::RuntimeDescriptorState::new(
                &default_data_dir,
                nonce,
                agent_nonce,
                port,
                sidecar.pid(),
            )
            .map_err(boxed)?;
            app.manage(runtime_descriptor);

            let origin = format!("http://127.0.0.1:{port}");
            app.manage(CredentialOrigin(origin.clone()));
            app.manage(sidecar.clone());
            app.manage(tray::TrayState::new(&default_data_dir));
            if let Err(error) = app.add_capability(
                CapabilityBuilder::new(format!("loopback-{port}"))
                    .local(false)
                    .window("main")
                    .remote(format!("{origin}/*"))
                    .permission("allow-credential-bridge")
                    .permission("allow-runtime-ready")
                    .permission("allow-script-capability")
                    .permission("allow-update-bridge")
                    .permission("allow-raise-window")
                    .permission("allow-close-to-tray")
                    .permission("allow-storage-picker"),
            ) {
                return Err(error.into());
            }

            #[cfg(target_os = "macos")]
            app.add_capability(
                CapabilityBuilder::new("macos-tray-panel")
                    .local(false)
                    .window("tray-panel")
                    .remote(format!("{origin}/*"))
                    .permission("allow-tray-panel"),
            )?;

            let allowed_port = port;
            let shell_handle = handle.clone();
            let navigation_shell_handle = handle.clone();
            let url = format!("{origin}/")
                .parse()
                .map_err(|error| boxed(format!("invalid sidecar URL: {error}")))?;
            let readiness_data_dir = data_dir.clone();
            let webview_builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("AliasMode")
                .visible(!background)
                .inner_size(1280.0, 800.0)
                .min_inner_size(960.0, 640.0)
                .on_page_load(move |window, payload| {
                    if !matches!(payload.event(), PageLoadEvent::Finished) {
                        return;
                    }
                    let reveal_requested = window
                        .app_handle()
                        .state::<RevealRequested>()
                        .0
                        .load(Ordering::Acquire);
                    if background
                        && !reveal_requested
                        && (window.hide().is_err() || window.is_visible().unwrap_or(true))
                    {
                        window.app_handle().exit(1);
                        return;
                    }
                    let runtime = window
                        .app_handle()
                        .state::<runtime_descriptor::RuntimeDescriptorState>();
                    runtime.activate();
                    if configured_local_mode(&readiness_data_dir)
                        && runtime.publish("local").is_err()
                    {
                        window.app_handle().exit(1);
                    }
                });
            #[cfg(windows)]
            let webview_builder = if let Some(args) = windows_acceptance_browser_args(
                matches!(
                    std::env::var("ALIASMODE_ACCEPTANCE_WEBVIEW_DEBUG").as_deref(),
                    Ok("1")
                ),
                std::env::var("ALIASMODE_ACCEPTANCE_WEBVIEW_DEBUG_PORT")
                    .ok()
                    .as_deref(),
            ) {
                webview_builder.additional_browser_args(&args)
            } else {
                webview_builder
            };
            let window = match webview_builder
                .on_navigation(move |url| {
                    // WKWebView asks this rule before it asks for a new window, and a refusal
                    // here ends the click. So on macOS the allowed outside links open from here.
                    if cfg!(target_os = "macos") && allowed_external_url(url.as_str()) {
                        open_external_url(&navigation_shell_handle, url.as_str());
                        return false;
                    }
                    (url.scheme() == "http"
                        && url.host_str() == Some("127.0.0.1")
                        && url.port() == Some(allowed_port))
                        || ((url.scheme() == "https" || url.scheme() == "http")
                            && url.host_str() == Some("tauri.localhost"))
                        || (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                })
                .on_new_window(move |url, _| {
                    if allowed_external_url(url.as_str()) {
                        open_external_url(&shell_handle, url.as_str());
                    }
                    NewWindowResponse::Deny
                })
                .build()
            {
                Ok(window) => window,
                Err(error) => return Err(error.into()),
            };

            tray::install(app.handle());
            shutdown::install_close_handler(app.handle().clone(), window.clone(), sidecar, origin);
            if app.state::<RevealRequested>().0.load(Ordering::Acquire) {
                let _ = window.show();
                let _ = window.set_focus();
            } else if background {
                window.hide()?;
            }
            if let Err(error) =
                update_attempt::reconcile_after_startup(&default_data_dir, &update_relaunch)
            {
                eprintln!("AliasMode could not reconcile the previous update result: {error}");
            }
            startup_cleanup.disarm();
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("AliasMode desktop failed");

    let requested_exit_code = Arc::new(AtomicI32::new(0));
    let exit_code = Arc::clone(&requested_exit_code);
    app.run_return(move |app, event| match event {
        tauri::RunEvent::ExitRequested {
            code: Some(code), ..
        } => exit_code.store(code, Ordering::Release),
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => {
            if let Some(window) = app.get_webview_window("main") {
                tray::show_window(&window);
            }
        }
        tauri::RunEvent::Exit => {
            if let Some(runtime) = app.try_state::<runtime_descriptor::RuntimeDescriptorState>() {
                let _ = runtime.remove_owned();
            }
            if let Some(sidecar) = app.try_state::<sidecar::SidecarSupervisor>() {
                // Cmd+Q, the Dock's Quit and a Linux desktop session end the app without
                // a close request, so save sessions and close browsers here before the
                // sidecar stops.
                #[cfg(not(windows))]
                let _ = tauri::async_runtime::block_on(shutdown::graceful_sidecar_cleanup(
                    sidecar.inner(),
                ));
                let _ = sidecar.kill_owned();
            }
        }
        _ => {}
    });

    let exit_code = requested_exit_code.load(Ordering::Acquire);
    if exit_code != 0 {
        std::process::exit(exit_code);
    }
}
