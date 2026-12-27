mod certs;
mod http;
mod secrets;
#[cfg(test)]
mod tls_tests;

/// The one name the app's keychain items are stored under. The beta's own, so it cannot reach REST Runner's.
const KEYCHAIN_SERVICE: &str = "rest-runner-beta";

use std::sync::Arc;

use tauri::Manager;

/// Sends one request without following redirects (see src/lib/http.ts).
#[tauri::command]
async fn http_send(
    state: tauri::State<'_, Arc<http::HttpState>>,
    request: http::HttpRequest,
    started: tauri::ipc::Channel<()>,
) -> Result<http::HttpResponse, http::HttpError> {
    state.inner().send(request, move || { let _ = started.send(()); }).await
}

/// Aborts a call started by `http_send`.
#[tauri::command]
fn http_cancel(state: tauri::State<'_, Arc<http::HttpState>>, id: String) {
    state.cancel(&id);
}

/// Checks and copies the picked certificate files into the app's data folder (see src/certs.rs).
#[tauri::command]
async fn cert_import(
    certs: tauri::State<'_, Arc<certs::CertStore>>,
    http: tauri::State<'_, Arc<http::HttpState>>,
    request: certs::ImportRequest,
) -> Result<certs::Imported, String> {
    let store = certs.inner().clone();
    let imported = tauri::async_runtime::spawn_blocking(move || store.import(&request))
        .await
        .map_err(|e| e.to_string())?;
    http.clear_clients();
    imported
}

/// Replaces the passphrase kept in the system keychain, after checking it opens the certificate.
#[tauri::command]
async fn cert_set_passphrase(
    certs: tauri::State<'_, Arc<certs::CertStore>>,
    http: tauri::State<'_, Arc<http::HttpState>>,
    id: String,
    passphrase: String,
) -> Result<(), String> {
    let store = certs.inner().clone();
    let done = tauri::async_runtime::spawn_blocking(move || store.set_passphrase(&id, &passphrase))
        .await
        .map_err(|e| e.to_string())?;
    http.clear_clients();
    done
}

/// Reads an entry's files and passphrase, for a workspace export that includes them.
#[tauri::command]
fn cert_export(certs: tauri::State<'_, Arc<certs::CertStore>>, id: String) -> Result<certs::ExportedFiles, String> {
    certs.export_files(&id)
}

/// Removes an imported certificate's files and passphrase.
#[tauri::command]
fn cert_delete(
    certs: tauri::State<'_, Arc<certs::CertStore>>,
    http: tauri::State<'_, Arc<http::HttpState>>,
    id: String,
) {
    certs.delete(&id);
    http.clear_clients();
}

/// Reads an environment's secret values (a JSON string) from the system keychain.
#[tauri::command]
async fn secrets_read_env(
    secrets: tauri::State<'_, secrets::SharedSecrets>,
    env_id: String,
) -> Result<Option<String>, String> {
    let store = secrets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.read_env(&env_id).map_err(|e| e.0))
        .await
        .map_err(|e| e.to_string())?
}

/// Stores an environment's secret values (a JSON string) in the system keychain.
#[tauri::command]
async fn secrets_write_env(
    secrets: tauri::State<'_, secrets::SharedSecrets>,
    env_id: String,
    json: String,
) -> Result<(), String> {
    let store = secrets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.write_env(&env_id, &json).map_err(|e| e.0))
        .await
        .map_err(|e| e.to_string())?
}

/// Removes an environment's secret values from the system keychain.
#[tauri::command]
async fn secrets_delete_env(
    secrets: tauri::State<'_, secrets::SharedSecrets>,
    env_id: String,
) -> Result<(), String> {
    let store = secrets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.delete_env(&env_id).map_err(|e| e.0))
        .await
        .map_err(|e| e.to_string())?
}

/// Ids of the environments that have secrets in the system keychain.
#[tauri::command]
async fn secrets_list_envs(secrets: tauri::State<'_, secrets::SharedSecrets>) -> Result<Vec<String>, String> {
    let store = secrets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.list_envs().map_err(|e| e.0))
        .await
        .map_err(|e| e.to_string())?
}

/// Probes the system keychain, so the page can report a locked or denied keychain at startup.
#[tauri::command]
async fn secrets_available(secrets: tauri::State<'_, secrets::SharedSecrets>) -> Result<(), String> {
    let store = secrets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.available().map_err(|e| e.0))
        .await
        .map_err(|e| e.to_string())?
}

/// Writes a report file to the path the user picked in the Save dialog.
#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("Could not save {path}: {e}"))
}

/// One app command in the macOS menu bar. `id` is the shortcut's id in src/lib/shortcuts.ts: picking the item sends
/// it to the page, which does what the key does.
#[cfg(any(target_os = "macos", test))]
struct MenuCommand {
    id: &'static str,
    label: &'static str,
    accelerator: Option<&'static str>,
}

#[cfg(any(target_os = "macos", test))]
const fn command(id: &'static str, label: &'static str, accelerator: &'static str) -> MenuCommand {
    MenuCommand { id, label, accelerator: Some(accelerator) }
}

#[cfg(any(target_os = "macos", test))]
const SETTINGS: MenuCommand = command("settings", "Settings…", "CmdOrCtrl+Comma");
#[cfg(any(target_os = "macos", test))]
const FILE_TABS: [MenuCommand; 2] = [
    command("new-request", "New Tab", "CmdOrCtrl+T"),
    command("reopen-tab", "Reopen Closed Tab", "CmdOrCtrl+Shift+T"),
];
#[cfg(any(target_os = "macos", test))]
const FILE_CURRENT: [MenuCommand; 2] = [command("save", "Save", "CmdOrCtrl+S"), command("close-tab", "Close Tab", "CmdOrCtrl+W")];
#[cfg(any(target_os = "macos", test))]
const VIEW_PANES: [MenuCommand; 2] = [
    command("quick-open", "Quick Open…", "CmdOrCtrl+K"),
    command("toggle-sidebar", "Collections Sidebar", "CmdOrCtrl+B"),
];
#[cfg(any(target_os = "macos", test))]
const VIEW_SECTIONS: [MenuCommand; 4] = [
    command("section-requests", "Requests", "CmdOrCtrl+1"),
    command("section-testing", "Testing", "CmdOrCtrl+2"),
    command("section-flows", "Flows", "CmdOrCtrl+3"),
    command("section-tools", "Tools", "CmdOrCtrl+4"),
];
#[cfg(any(target_os = "macos", test))]
const REQUEST: [MenuCommand; 1] = [command("send", "Send", "CmdOrCtrl+Enter")];
/// No accelerator: its key is a bare "?".
#[cfg(any(target_os = "macos", test))]
const HELP: [MenuCommand; 1] = [MenuCommand { id: "keyboard-shortcuts", label: "Keyboard Shortcuts", accelerator: None }];

/// The macOS menu bar without Close Window. Tauri's default menu binds Cmd+W to Close Window,
/// which the system handles before the page sees the key, so the app could not use Cmd+W to
/// close a request tab. The red window button and Cmd+Q still close the window and quit.
/// Cmd+T is free in the default menu, so nothing else changes.
#[cfg(target_os = "macos")]
fn app_menu<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};

    let item = |c: &MenuCommand| MenuItem::with_id(app, c.id, c.label, true, c.accelerator);
    let submenu = |title: &str, groups: &[&[MenuCommand]]| -> tauri::Result<Submenu<R>> {
        let menu = Submenu::new(app, title, true)?;
        for (i, group) in groups.iter().enumerate() {
            if i > 0 {
                menu.append(&PredefinedMenuItem::separator(app)?)?;
            }
            for command in *group {
                menu.append(&item(command)?)?;
            }
        }
        Ok(menu)
    };

    let name = app.package_info().name.clone();
    let app_menu = Submenu::with_items(
        app,
        &name,
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(&SETTINGS)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let file_menu = submenu("File", &[&FILE_TABS, &FILE_CURRENT])?;
    let edit_menu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let view_menu = submenu("View", &[&VIEW_PANES, &VIEW_SECTIONS])?;
    let tail: [&dyn IsMenuItem<R>; 2] = [&PredefinedMenuItem::separator(app)?, &PredefinedMenuItem::fullscreen(app, None)?];
    view_menu.append_items(&tail)?;
    let request_menu = submenu("Request", &[&REQUEST])?;
    let window_menu = Submenu::with_items(
        app,
        "Window",
        true,
        &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?],
    )?;
    let help_menu = submenu("Help", &[&HELP])?;
    Menu::with_items(app, &[&app_menu, &file_menu, &edit_menu, &view_menu, &request_menu, &window_menu, &help_menu])
}

/// The app was started again: its window comes to the front, also when it was minimized. The second process ends itself.
fn show_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(|app| app_menu(app));
    #[cfg(target_os = "macos")]
    let builder = builder.on_menu_event(|app, event| {
        use tauri::Emitter;
        let _ = app.emit("menu-shortcut", event.id().as_ref());
    });
    builder
        // Must stay the first plugin: a second start ends here, before anything opens the saved data.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main_window(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            write_text_file,
            http_send,
            http_cancel,
            cert_import,
            cert_set_passphrase,
            cert_export,
            cert_delete,
            secrets_read_env,
            secrets_write_env,
            secrets_delete_env,
            secrets_list_envs,
            secrets_available
        ])
        .on_window_event(|window, event| {
            #[cfg(windows)]
            if let tauri::WindowEvent::ThemeChanged(theme) = event {
                if window.label() == "main" {
                    title_bar::paint(window.hwnd().map(|h| h.0 as isize), *theme);
                }
            }
            #[cfg(not(windows))]
            let _ = (window, event);
        })
        .setup(|app| {
            let dir = app.path().app_data_dir()?.join("certificates");
            let store = Arc::new(certs::CertStore::new(dir, Arc::new(certs::Keychain)));
            app.manage(store.clone());
            app.manage(secrets::new_shared());
            app.manage(Arc::new(http::HttpState::new(store)));
            // Windows: the native title bar is replaced by the page's top bar (minimize, maximize and close are drawn
            // there). Turned off here, while the window is still hidden, so there is no flash of the native bar.
            // The shadow keeps the window's edge and rounded corners on Windows 11.
            #[cfg(windows)]
            if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
                let _ = window.set_decorations(false);
                let _ = window.set_shadow(true);
            }
            #[cfg(windows)]
            if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
                if let Ok(theme) = window.theme() {
                    title_bar::paint(window.hwnd().map(|h| h.0 as isize), theme);
                }
            }
            // Safety net: the window starts hidden (tauri.conf.json) and the frontend shows it after the
            // theme is applied and the first paint. If that never happens (JS error, blocked IPC), show it anyway.
            if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    if !window.is_visible().unwrap_or(false) {
                        let _ = window.show();
                    }
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running REST Runner Beta");
}

/// Colors the native Windows title bar like the app's top bar, in the window's resolved theme
/// (set from the in-app Dark/Light/System choice via setTheme, or the OS). Repainted on ThemeChanged.
/// Needs Windows 11; on Windows 10 the calls fail quietly and the default title bar stays.
#[cfg(windows)]
mod title_bar {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR,
    };

    /// COLORREF is 0x00BBGGRR.
    const fn colorref(rgb: u32) -> u32 {
        ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff)
    }

    // (caption, text, border) = (--bg-inset, --text, --border-muted) of each theme in src/styles.css.
    const DARK: [u32; 3] = [colorref(0x010409), colorref(0xe6edf3), colorref(0x21262d)];
    const LIGHT: [u32; 3] = [colorref(0xdde3ea), colorref(0x18212b), colorref(0xd7dde5)];

    pub fn paint(hwnd: tauri::Result<isize>, theme: tauri::Theme) {
        let Ok(hwnd) = hwnd else { return };
        let [caption, text, border] = if theme == tauri::Theme::Light { LIGHT } else { DARK };
        for (attribute, color) in [
            (DWMWA_CAPTION_COLOR, caption),
            (DWMWA_TEXT_COLOR, text),
            (DWMWA_BORDER_COLOR, border),
        ] {
            unsafe {
                DwmSetWindowAttribute(
                    hwnd as _,
                    attribute as _,
                    &color as *const u32 as *const _,
                    std::mem::size_of::<u32>() as u32,
                );
            }
        }
    }
}

#[cfg(test)]
mod menu_tests {
    use super::*;

    fn all() -> Vec<&'static MenuCommand> {
        std::iter::once(&SETTINGS)
            .chain(&FILE_TABS)
            .chain(&FILE_CURRENT)
            .chain(&VIEW_PANES)
            .chain(&VIEW_SECTIONS)
            .chain(&REQUEST)
            .chain(&HELP)
            .collect()
    }

    /// The menu only forwards an id, so each one must be a shortcut the page knows, shown with that shortcut's keys.
    #[test]
    fn every_item_is_a_shortcut_of_the_page_with_the_same_keys() {
        let registry = include_str!("../../src/lib/shortcuts.ts");
        for command in all() {
            let start = format!("{{ id: \"{}\", keys: \"", command.id);
            let after = registry.split_once(&start).unwrap_or_else(|| panic!("{} is not in shortcuts.ts", command.id)).1;
            let keys = after.split_once('"').expect("closing quote").0;
            if let Some(accelerator) = command.accelerator {
                assert_eq!(accelerator, keys.replace("Mod", "CmdOrCtrl").replace(',', "Comma"), "{}", command.id);
            } else {
                assert_eq!(keys, "?", "{} has a key the menu should show", command.id);
            }
        }
    }

    #[test]
    fn ids_are_unique_and_none_closes_the_window() {
        let mut ids: Vec<_> = all().iter().map(|c| c.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), all().len());
        let cmd_w: Vec<_> = all().into_iter().filter(|c| c.accelerator == Some("CmdOrCtrl+W")).map(|c| c.id).collect();
        assert_eq!(cmd_w, ["close-tab"]);
    }
}

/// The beta is installed beside REST Runner. None of these may become the normal app's again.
#[cfg(test)]
mod identity_tests {
    #[test]
    fn the_beta_shares_no_identity_keychain_or_updates_with_rest_runner() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_ne!(config["identifier"], "com.chrisalimiller.restrunner");
        assert_ne!(config["productName"], "REST Runner");
        assert_ne!(env!("CARGO_PKG_NAME"), "rest-runner", "the installer closes processes by binary name");
        assert_ne!(super::KEYCHAIN_SERVICE, "rest-runner");
        for source in [include_str!("secrets.rs"), include_str!("certs.rs")] {
            assert!(!source.contains("\"rest-runner"), "a keychain service name outside KEYCHAIN_SERVICE");
        }
        assert!(config["plugins"]["updater"].is_null());
        assert_eq!(config["bundle"]["createUpdaterArtifacts"], false);
        assert!(!include_str!("../capabilities/default.json").contains("updater:"));
        assert!(!include_str!("../Cargo.toml").contains("tauri-plugin-updater"));
    }
}

/// Two running copies would write the same saved runs. What the plugin does at a real second start needs the app itself.
#[cfg(test)]
mod single_instance_tests {
    #[test]
    fn a_second_start_ends_before_any_other_plugin_runs() {
        let source = include_str!("lib.rs");
        let run = source.split_once("pub fn run() {").unwrap().1;
        let first = run.split_once(".plugin(").unwrap().1;
        assert!(first.starts_with("tauri_plugin_single_instance::init("));
        assert!(!run.split_once(".plugin(").unwrap().0.contains(".setup("));
    }

    #[test]
    fn the_page_gets_no_permission_for_it() {
        assert!(!include_str!("../capabilities/default.json").contains("single-instance"));
    }
}
