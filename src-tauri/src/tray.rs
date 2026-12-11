use crate::{credentials::CredentialOrigin, shutdown, sidecar::SidecarSupervisor};
use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{
    image::Image,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WebviewWindow,
};

const SETTINGS_FILE: &str = "tray.json";

pub struct TrayState {
    settings_path: PathBuf,
    created: AtomicBool,
}

impl TrayState {
    pub fn new(data_dir: &std::path::Path) -> Self {
        Self {
            settings_path: data_dir.join(SETTINGS_FILE),
            created: AtomicBool::new(false),
        }
    }

    pub fn available(&self) -> bool {
        self.created.load(Ordering::Acquire)
    }

    /// `Some(true)` keeps AliasMode in the tray, `Some(false)` quits, `None` asks on close.
    pub fn preference(&self) -> Option<bool> {
        fs::read(&self.settings_path)
            .ok()
            .and_then(|bytes| parse_preference(&bytes))
    }

    pub fn save_preference(&self, value: Option<bool>) -> Result<(), String> {
        let text = serde_json::json!({ "version": 1, "closeToTray": value }).to_string();
        fs::write(&self.settings_path, text).map_err(|error| error.to_string())
    }
}

fn parse_preference(bytes: &[u8]) -> Option<bool> {
    let value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    if value.get("version")?.as_u64()? != 1 {
        return None;
    }
    value.get("closeToTray")?.as_bool()
}

pub fn show_window(window: &WebviewWindow) {
    // A --background start hides itself on each page load until a reveal is requested.
    window
        .app_handle()
        .state::<crate::RevealRequested>()
        .0
        .store(true, Ordering::Release);
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        show_window(&window);
    }
}

/// The appindicator library is loaded when the tray is built and panics if it is missing.
#[cfg(target_os = "linux")]
fn appindicator_installed() -> bool {
    ["libayatana-appindicator3.so.1", "libappindicator3.so.1"]
        .iter()
        .any(|name| {
            let name = std::ffi::CString::new(*name).expect("library name");
            let handle = unsafe { libc::dlopen(name.as_ptr(), libc::RTLD_LAZY) };
            if !handle.is_null() {
                unsafe { libc::dlclose(handle) };
            }
            !handle.is_null()
        })
}

#[cfg(not(target_os = "linux"))]
fn appindicator_installed() -> bool {
    true
}

pub fn install(app: &AppHandle) {
    if !appindicator_installed() {
        eprintln!("AliasMode could not create the tray icon: no appindicator library is installed");
        return;
    }
    match build(app) {
        Ok(()) => app
            .state::<TrayState>()
            .created
            .store(true, Ordering::Release),
        Err(error) => eprintln!("AliasMode could not create the tray icon: {error}"),
    }
}

fn quit_from_tray(app: &AppHandle) {
    if let (Some(window), Some(sidecar)) = (
        app.get_webview_window("main"),
        app.try_state::<SidecarSupervisor>(),
    ) {
        shutdown::quit_after_cleanup(app.clone(), window, sidecar.inner().clone());
    }
}

fn build(app: &AppHandle) -> tauri::Result<()> {
    let builder = TrayIconBuilder::with_id("main")
        .icon(Image::from_bytes(include_bytes!("../icons/icon.png"))?)
        .tooltip("AliasMode");
    // AppKit tracks an attached NSMenu on secondary click before mouse-up reaches the panel.
    #[cfg(not(target_os = "macos"))]
    let builder = {
        use tauri::menu::{Menu, MenuItem};
        let open = MenuItem::with_id(app, "tray-open", "Open AliasMode", true, None::<&str>)?;
        let quit = MenuItem::with_id(app, "tray-quit", "Quit", true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&open, &quit])?;
        builder
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, event| match event.id().as_ref() {
                "tray-open" => show_main(app),
                "tray-quit" => quit_from_tray(app),
                _ => {}
            })
    };
    builder
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                #[cfg(target_os = "macos")]
                if matches!(button, MouseButton::Left | MouseButton::Right) {
                    if let Err(error) = toggle_panel(tray) {
                        eprintln!("AliasMode tray panel: {error}");
                        show_main(tray.app_handle());
                    }
                }
                #[cfg(not(target_os = "macos"))]
                {
                    if button == MouseButton::Left {
                        show_main(tray.app_handle());
                    }
                }
            }
        })
        .build(app)?;
    Ok(())
}

#[tauri::command]
pub fn get_close_to_tray(
    window: WebviewWindow,
    origin: tauri::State<'_, CredentialOrigin>,
    state: tauri::State<'_, TrayState>,
) -> Result<Option<bool>, String> {
    crate::credentials::authorize(&window, &origin)?;
    Ok(state.preference())
}

#[tauri::command]
pub fn set_close_to_tray(
    window: WebviewWindow,
    origin: tauri::State<'_, CredentialOrigin>,
    state: tauri::State<'_, TrayState>,
    value: Option<bool>,
) -> Result<(), String> {
    crate::credentials::authorize(&window, &origin)?;
    state.save_preference(value)
}

#[cfg(test)]
mod tests {
    use super::parse_preference;

    #[test]
    fn reads_only_a_versioned_boolean() {
        assert_eq!(
            parse_preference(br#"{"version":1,"closeToTray":true}"#),
            Some(true)
        );
        assert_eq!(
            parse_preference(br#"{"version":1,"closeToTray":false}"#),
            Some(false)
        );
        assert_eq!(
            parse_preference(br#"{"version":1,"closeToTray":null}"#),
            None
        );
        assert_eq!(
            parse_preference(br#"{"version":2,"closeToTray":true}"#),
            None
        );
        assert_eq!(parse_preference(br#"{"closeToTray":true}"#), None);
        assert_eq!(parse_preference(b"not json"), None);
    }
}

#[cfg(target_os = "macos")]
static LAST_BLUR: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);

#[cfg(target_os = "macos")]
fn toggle_panel(tray: &tauri::tray::TrayIcon) -> tauri::Result<()> {
    use tauri::{WebviewUrl, WebviewWindowBuilder, WindowEvent};
    let app = tray.app_handle();
    let origin = &app.state::<CredentialOrigin>().0;
    let panel_url = url::Url::parse(&format!("{origin}/tray-panel")).expect("local dashboard URL");
    let panel = match app.get_webview_window("tray-panel") {
        Some(panel) => {
            if panel.is_visible()? {
                return panel.hide();
            }
            // Clicking the status item can deliver the focus loss before the mouse-up event.
            if LAST_BLUR
                .lock()
                .unwrap()
                .take()
                .is_some_and(|when| when.elapsed().as_millis() < 220)
            {
                return Ok(());
            }
            panel
        }
        None => {
            let panel = WebviewWindowBuilder::new(
                app,
                "tray-panel",
                WebviewUrl::External(panel_url.clone()),
            )
            .title("AliasMode Tabs")
            .inner_size(320.0, 140.0)
            .transparent(true)
            .shadow(false)
            .visible(false)
            .decorations(false)
            .resizable(false)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .on_navigation(move |url| url == &panel_url)
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .build()?;
            let native = panel.ns_window()?.cast::<objc2_app_kit::NSWindow>();
            // The tray callback runs on the main thread and panel owns the NSWindow.
            let native = unsafe { &*native };
            native.setCollectionBehavior(
                native.collectionBehavior()
                    | objc2_app_kit::NSWindowCollectionBehavior::FullScreenAuxiliary,
            );
            let target = panel.clone();
            panel.on_window_event(move |event| {
                if matches!(event, WindowEvent::Focused(false))
                    && target.is_visible().unwrap_or(false)
                {
                    *LAST_BLUR.lock().unwrap() = Some(std::time::Instant::now());
                    let _ = target.hide();
                }
            });
            panel
        }
    };
    let anchor = tray.with_inner_tray_icon(|inner| {
        let mtm = objc2::MainThreadMarker::new()?;
        let button = inner.ns_status_item()?.button(mtm)?;
        let window = button.window()?;
        let icon = window.convertRectToScreen(button.convertRect_toView(button.bounds(), None));
        Some((icon, window.screen()?.visibleFrame()))
    })?;
    let Some(anchor) = anchor else {
        return Ok(());
    };
    PANEL_LAYOUT.with(|state| {
        let mut state = state.borrow_mut();
        state.anchor = Some(anchor);
        state.apply(&panel)
    })?;
    panel.show()?;
    panel.set_focus()?;
    panel.eval("window.dispatchEvent(new Event('tray-panel-show'))")
}

#[tauri::command]
pub fn tray_panel_action(
    window: WebviewWindow,
    origin: tauri::State<'_, CredentialOrigin>,
    action: String,
    browser_pid: Option<i32>,
) -> Result<(), String> {
    if window.label() != "tray-panel"
        || window.url().map_err(|e| e.to_string())?.as_str() != format!("{}/tray-panel", origin.0)
    {
        return Err("Invalid tray panel".into());
    }
    match action.as_str() {
        "hide" => {
            window.hide().map_err(|e| e.to_string())?;
            #[cfg(target_os = "macos")]
            if let Some(pid) = browser_pid.filter(|pid| *pid > 0) {
                use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication};
                if let Some(app) =
                    NSRunningApplication::runningApplicationWithProcessIdentifier(pid)
                {
                    #[allow(deprecated)]
                    app.activateWithOptions(
                        NSApplicationActivationOptions::ActivateIgnoringOtherApps,
                    );
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = browser_pid;
        }
        "open" => {
            window.hide().map_err(|e| e.to_string())?;
            show_main(window.app_handle());
        }
        "quit" => quit_from_tray(window.app_handle()),
        _ => return Err("Unknown tray action".into()),
    }
    Ok(())
}

#[cfg(target_os = "macos")]
mod panel_geometry {
    use objc2::{rc::Retained, runtime::AnyClass, MainThreadMarker};
    use objc2_app_kit::{
        NSGlassEffectView, NSGlassEffectViewStyle, NSView, NSVisualEffectBlendingMode,
        NSVisualEffectMaterial, NSVisualEffectState, NSVisualEffectView, NSWindow,
        NSWindowOrderingMode,
    };
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    use std::cell::RefCell;
    use tauri::WebviewWindow;

    pub(super) struct PanelLayout {
        pub anchor: Option<(NSRect, NSRect)>,
        pub heights: [f64; 2],
        glass: Vec<Retained<NSView>>,
    }

    thread_local! {
        pub(super) static PANEL_LAYOUT: RefCell<PanelLayout> = const { RefCell::new(PanelLayout {
            anchor: None, heights: [140.0, 0.0], glass: Vec::new()
        }) };
    }

    fn material(mtm: MainThreadMarker) -> Retained<NSView> {
        if AnyClass::get(c"NSGlassEffectView").is_some() {
            let view = NSGlassEffectView::initWithFrame(mtm.alloc(), NSRect::ZERO);
            view.setStyle(NSGlassEffectViewStyle::Regular);
            view.setCornerRadius(14.0);
            view.setWantsLayer(true);
            if let Some(layer) = view.layer() {
                layer.setCornerRadius(14.0);
                layer.setMasksToBounds(true);
            }
            Retained::into_super(view)
        } else {
            let view = NSVisualEffectView::initWithFrame(mtm.alloc(), NSRect::ZERO);
            view.setMaterial(NSVisualEffectMaterial::Popover);
            view.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
            view.setState(NSVisualEffectState::Active);
            view.setWantsLayer(true);
            if let Some(layer) = view.layer() {
                layer.setCornerRadius(14.0);
                layer.setMasksToBounds(true);
            }
            Retained::into_super(view)
        }
    }

    impl PanelLayout {
        pub fn apply(&mut self, panel: &WebviewWindow) -> tauri::Result<()> {
            let Some((icon, work)) = self.anchor else {
                return Ok(());
            };
            let mtm = MainThreadMarker::new().expect("AppKit layout on main thread");
            // All coordinates are AppKit screen points, including displays left of or above the primary one.
            // Match the transparent shadow gutter in tray-panel.css. Anchor the visible card.
            let gutter = 16.0;
            let widths = [320.0, 300.0];
            let has_tabs = self.heights[1] > 0.0;
            let width = widths[0] + if has_tabs { 8.0 + widths[1] } else { 0.0 };
            let height = self.heights[0].max(self.heights[1]);
            let left = work.origin.x + 8.0;
            let right = work.origin.x + work.size.width - 8.0;
            let main_x = (icon.origin.x + icon.size.width / 2.0 - widths[0] / 2.0)
                .clamp(left, (right - widths[0]).max(left));
            let flip = has_tabs && main_x + width > right;
            let offset = if flip { widths[1] + 8.0 } else { 0.0 };
            let x = (main_x - offset).clamp(left, (right - width).max(left));
            let top = icon.origin.y.min(work.origin.y + work.size.height) - 6.0;
            let ptr = panel.ns_window()?.cast::<NSWindow>();
            // The WebviewWindow owns the NSWindow during this main-thread callback.
            let native = unsafe { &*ptr };
            native.setFrame_display(
                NSRect::new(
                    NSPoint::new(x - gutter, top - height - gutter),
                    NSSize::new(width + 2.0 * gutter, height + 2.0 * gutter),
                ),
                true,
            );
            if let Some(parent) = native.contentView() {
                for (i, h) in self.heights.iter().copied().enumerate() {
                    if self.glass.len() == i {
                        let glass = material(mtm);
                        parent.addSubview_positioned_relativeTo(
                            &glass,
                            NSWindowOrderingMode::Below,
                            None,
                        );
                        self.glass.push(glass);
                    }
                    let local_x = if i == 0 {
                        offset
                    } else if flip {
                        0.0
                    } else {
                        widths[0] + 8.0
                    };
                    let local_y = if parent.isFlipped() { 0.0 } else { height - h };
                    self.glass[i].setFrame(NSRect::new(
                        NSPoint::new(local_x + gutter, local_y + gutter),
                        NSSize::new(widths[i], h),
                    ));
                    self.glass[i].setHidden(h == 0.0);
                }
            }
            panel.eval(if flip {
                "document.documentElement.dataset.flip='true'"
            } else {
                "delete document.documentElement.dataset.flip"
            })
        }
    }
}
#[cfg(target_os = "macos")]
use panel_geometry::PANEL_LAYOUT;

#[tauri::command]
pub fn tray_panel_size(
    window: WebviewWindow,
    origin: tauri::State<'_, CredentialOrigin>,
    heights: [u32; 2],
) -> Result<(), String> {
    if window.label() != "tray-panel"
        || window.url().map_err(|e| e.to_string())?.as_str() != format!("{}/tray-panel", origin.0)
    {
        return Err("Invalid tray panel".into());
    }
    #[cfg(target_os = "macos")]
    {
        let panel = window.clone();
        window
            .run_on_main_thread(move || {
                PANEL_LAYOUT.with(|layout| {
                    let mut state = layout.borrow_mut();
                    state.heights = [heights[0].clamp(48, 600) as f64, heights[1].min(600) as f64];
                    if let Err(error) = state.apply(&panel) {
                        eprintln!("AliasMode panel layout: {error}");
                    }
                })
            })
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = heights;
    Ok(())
}
