//! The Mod DB's 1-click install links: `vintagestorymodinstall://<modid>@<version>`.
//!
//! The manager registers itself as the handler for that scheme (Windows: the current user's
//! registry, Linux: a .desktop file + xdg-mime, macOS: the app bundle's Info.plist). A link
//! starts the manager with the URL as its argument; when it's already running, the
//! single-instance plugin forwards the argument to the running copy. Links are queued here and
//! the UI takes them (`take_install_links`) to ask before installing anything.

use std::sync::Mutex;

use serde::Serialize;
use svsm_core::sync::LockExt as _;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_specta::Event as _;

use crate::error::{AppError, AppResult};
use crate::state::AppState;
use svsm_core::DetectedEnvironment;

pub const SCHEME: &str = "vintagestorymodinstall";

/// A mod the user asked to install from a link on the Mod DB.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct InstallLink {
    pub mod_id: String,
    /// `None` = the newest release for the target game version.
    pub version: Option<String>,
}

/// A link arrived; the UI should call `take_install_links`.
#[derive(Debug, Clone, Serialize, specta::Type, tauri_specta::Event)]
pub struct InstallLinkReceived;

/// Links that arrived and the UI hasn't taken yet (a link that starts the app arrives before
/// the UI is listening).
#[derive(Default)]
pub struct PendingLinks(Mutex<Vec<InstallLink>>);

/// Parses `vintagestorymodinstall://modid@1.2.3` (also without `//`, with a trailing `/`, or
/// percent-encoded, as browsers pass it on). `None` for anything else.
pub fn parse(arg: &str) -> Option<InstallLink> {
    let arg = arg.trim().trim_matches('"');
    let (scheme, rest) = arg.split_once(':')?;
    if !scheme.eq_ignore_ascii_case(SCHEME) {
        return None;
    }
    let rest = rest.trim_start_matches('/');
    let rest = rest.split(['?', '#']).next().unwrap_or("").trim_end_matches('/');
    let rest = percent_decode(rest)?;
    let (mod_id, version) = match rest.split_once('@') {
        Some((m, v)) => (m.trim(), Some(v.trim())),
        None => (rest.trim(), None),
    };
    let id_ok = mod_id.chars().any(|c| c.is_ascii_alphanumeric())
        && mod_id.len() <= 128
        && mod_id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'));
    if !id_ok {
        return None;
    }
    let version = version.filter(|v| !v.is_empty());
    if let Some(v) = version {
        let ok = v.len() <= 64 && v.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+' | '_'));
        if !ok {
            return None;
        }
    }
    Some(InstallLink { mod_id: mod_id.to_string(), version: version.map(String::from) })
}

fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Queues every install link among `args` (a process's arguments, without the program name)
/// and tells the UI. Returns whether there was one.
pub fn accept<R: Runtime, S: AsRef<str>>(app: &AppHandle<R>, args: impl IntoIterator<Item = S>) -> bool {
    let links: Vec<InstallLink> = args.into_iter().filter_map(|a| parse(a.as_ref())).collect();
    if links.is_empty() {
        return false;
    }
    for l in &links {
        tracing::info!("Install link: {} {}", l.mod_id, l.version.as_deref().unwrap_or("(newest)"));
    }
    if let Some(pending) = app.try_state::<PendingLinks>() {
        pending.0.lock_safe().extend(links);
    }
    let _ = InstallLinkReceived.emit(app);
    true
}

/// The links that arrived since the last call, oldest first.
#[tauri::command]
#[specta::specta]
pub fn take_install_links(pending: State<'_, PendingLinks>) -> Vec<InstallLink> {
    std::mem::take(&mut *pending.0.lock_safe())
}

/// Whether this platform lets the manager choose to handle links (macOS decides from the
/// app bundle instead).
#[tauri::command]
#[specta::specta]
pub fn install_links_configurable() -> bool {
    cfg!(any(windows, target_os = "linux"))
}

/// Turns handling of 1-click install links on or off. Off puts back the handler that was set
/// before (usually the game itself).
#[tauri::command]
#[specta::specta]
pub async fn set_install_link_handler(state: State<'_, AppState>, enabled: bool) -> AppResult<DetectedEnvironment> {
    let previous = state.environment().settings.install_link_previous_handler.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if enabled { platform::register().map(|p| p.or(previous)) } else { platform::unregister(previous.as_deref()).map(|_| None) }
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?;
    let previous = result.map_err(|e| AppError::msg(format!("Couldn't change the link handler: {e}")))?;
    state.update_settings(|s| {
        s.handle_install_links = enabled;
        s.install_link_previous_handler = previous;
    })
}

/// At startup: (re-)register when link handling is on, so a portable exe that was moved
/// still gets the links. Debug builds leave the system alone.
pub fn register_on_startup(state: &AppState) {
    if cfg!(debug_assertions) || !cfg!(any(windows, target_os = "linux")) {
        return;
    }
    let settings = state.environment().settings;
    if !settings.handle_install_links {
        return;
    }
    match platform::register() {
        Ok(Some(previous)) if settings.install_link_previous_handler.is_none() => {
            let _ = state.update_settings(|s| s.install_link_previous_handler = Some(previous));
        }
        Ok(_) => {}
        Err(e) => tracing::warn!("Could not register for {SCHEME}:// links: {e}"),
    }
}

#[cfg(windows)]
mod platform {
    //! `HKCU\Software\Classes\vintagestorymodinstall`, which overrides a machine-wide
    //! registration (e.g. the game's own) for this user only. HKLM is never touched.
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    const KEY: &str = r"Software\Classes\vintagestorymodinstall";
    /// Marks the key as written by the manager.
    const MARKER: &str = "SimpleVSManager";

    fn exe() -> std::io::Result<String> {
        let exe = std::env::current_exe()?;
        let exe = exe.display().to_string();
        Ok(exe.strip_prefix(r"\\?\").map(String::from).unwrap_or(exe))
    }

    /// Registers the running exe. Returns the user's previous handler command, if another
    /// program had one.
    pub fn register() -> std::io::Result<Option<String>> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let previous = match hkcu.open_subkey(KEY) {
            Ok(key) if key.get_value::<String, _>(MARKER).is_err() => {
                key.open_subkey(r"shell\open\command").and_then(|c| c.get_value::<String, _>("")).ok()
            }
            _ => None,
        };
        let exe = exe()?;
        let (key, _) = hkcu.create_subkey(KEY)?;
        key.set_value("", &"URL:Vintage Story mod install")?;
        key.set_value("URL Protocol", &"")?;
        key.set_value(MARKER, &"1")?;
        let (icon, _) = hkcu.create_subkey(format!(r"{KEY}\DefaultIcon"))?;
        icon.set_value("", &format!("\"{exe}\",0"))?;
        let (cmd, _) = hkcu.create_subkey(format!(r"{KEY}\shell\open\command"))?;
        cmd.set_value("", &format!("\"{exe}\" \"%1\""))?;
        Ok(previous)
    }

    /// Removes the manager's registration and puts back `previous` (an open command).
    pub fn unregister(previous: Option<&str>) -> std::io::Result<()> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let ours = hkcu.open_subkey(KEY).is_ok_and(|k| k.get_value::<String, _>(MARKER).is_ok());
        if !ours {
            return Ok(());
        }
        hkcu.delete_subkey_all(KEY)?;
        if let Some(previous) = previous {
            let (key, _) = hkcu.create_subkey(KEY)?;
            key.set_value("", &"URL:vintagestorymodinstall")?;
            key.set_value("URL Protocol", &"")?;
            let (cmd, _) = hkcu.create_subkey(format!(r"{KEY}\shell\open\command"))?;
            cmd.set_value("", &previous)?;
        }
        Ok(())
    }
}

#[cfg(target_os = "linux")]
mod platform {
    //! A hidden .desktop file in `~/.local/share/applications` plus `xdg-mime default`.
    use std::path::PathBuf;
    use std::process::Command;

    const DESKTOP_FILE: &str = "simple-vs-manager-modinstall.desktop";
    const MIME: &str = "x-scheme-handler/vintagestorymodinstall";

    fn applications_dir() -> std::io::Result<PathBuf> {
        let data = std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
            .ok_or_else(|| std::io::Error::other("no home folder"))?;
        Ok(data.join("applications"))
    }

    /// The program to start: the AppImage itself when running from one.
    fn program() -> std::io::Result<PathBuf> {
        match std::env::var_os("APPIMAGE") {
            Some(p) if !p.is_empty() => Ok(PathBuf::from(p)),
            _ => std::env::current_exe(),
        }
    }

    /// Quotes a path for a desktop entry's Exec key.
    fn exec_quote(path: &str) -> String {
        let mut out = String::from("\"");
        for c in path.chars() {
            match c {
                // Escaped for Exec quoting, then the backslash itself for the string value.
                '"' | '`' | '$' => out.push_str(&format!("\\\\{c}")),
                '\\' => out.push_str("\\\\\\\\"),
                _ => out.push(c),
            }
        }
        out.push('"');
        out
    }

    fn query_default() -> Option<String> {
        let out = Command::new("xdg-mime").args(["query", "default", MIME]).output().ok()?;
        let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
        (out.status.success() && !name.is_empty()).then_some(name)
    }

    fn set_default(desktop_file: &str) -> std::io::Result<()> {
        let status = Command::new("xdg-mime").args(["default", desktop_file, MIME]).status()?;
        if status.success() { Ok(()) } else { Err(std::io::Error::other(format!("xdg-mime exited with {status}"))) }
    }

    fn refresh_database(dir: &std::path::Path) {
        let _ = Command::new("update-desktop-database").arg(dir).status();
    }

    /// Registers the running program. Returns the previous default handler, if another
    /// program had one.
    pub fn register() -> std::io::Result<Option<String>> {
        let dir = applications_dir()?;
        std::fs::create_dir_all(&dir)?;
        let exec = exec_quote(&program()?.display().to_string());
        let entry = format!(
            "[Desktop Entry]\nType=Application\nName=Simple VS Manager\nComment=Install mods from the Vintage Story Mod DB\n\
             Exec={exec} %u\nTerminal=false\nNoDisplay=true\nMimeType={MIME};\n"
        );
        let path = dir.join(DESKTOP_FILE);
        if std::fs::read_to_string(&path).ok().as_deref() != Some(entry.as_str()) {
            std::fs::write(&path, entry)?;
            refresh_database(&dir);
        }
        let current = query_default();
        if current.as_deref() != Some(DESKTOP_FILE) {
            set_default(DESKTOP_FILE)?;
        }
        Ok(current.filter(|d| d != DESKTOP_FILE))
    }

    /// Removes the manager's handler and puts back `previous` (a .desktop file name).
    pub fn unregister(previous: Option<&str>) -> std::io::Result<()> {
        let dir = applications_dir()?;
        if query_default().as_deref() == Some(DESKTOP_FILE) {
            if let Some(previous) = previous {
                let _ = set_default(previous);
            }
        }
        match std::fs::remove_file(dir.join(DESKTOP_FILE)) {
            Ok(()) => refresh_database(&dir),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        Ok(())
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
mod platform {
    pub fn register() -> std::io::Result<Option<String>> {
        Ok(None)
    }
    pub fn unregister(_previous: Option<&str>) -> std::io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link(id: &str, v: Option<&str>) -> Option<InstallLink> {
        Some(InstallLink { mod_id: id.into(), version: v.map(String::from) })
    }

    #[test]
    fn parses_mod_db_links() {
        assert_eq!(parse("vintagestorymodinstall://buzzybees@1.0.1"), link("buzzybees", Some("1.0.1")));
        assert_eq!(parse("vintagestorymodinstall://fsmlib@0.4.5/"), link("fsmlib", Some("0.4.5")));
        assert_eq!(parse("VintageStoryModInstall:carryon@1.8.0-rc.2"), link("carryon", Some("1.8.0-rc.2")));
        assert_eq!(parse("vintagestorymodinstall://my_mod%401.2.3"), link("my_mod", Some("1.2.3")));
        assert_eq!(parse("\"vintagestorymodinstall://a.b-c\""), link("a.b-c", None));
        assert_eq!(parse("vintagestorymodinstall://x@"), link("x", None));
    }

    #[test]
    fn rejects_everything_else() {
        assert_eq!(parse("https://mods.vintagestory.at/carryon"), None);
        assert_eq!(parse("--openWorld"), None);
        assert_eq!(parse("vintagestorymodinstall://"), None);
        assert_eq!(parse("vintagestorymodinstall://../etc@1"), None);
        assert_eq!(parse("vintagestorymodinstall://mod@1.0;rm"), None);
        assert_eq!(parse("vintagestorymodinstall://mod id@1.0"), None);
        assert_eq!(parse("vintagestorymodinstall://mod%zz"), None);
        assert_eq!(parse("vintagestorymodinstall://..@1.0"), None);
    }
}
