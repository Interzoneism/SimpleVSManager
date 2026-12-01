//! The manager's own log: daily files in `<manager folder>/Logs`, plus stdout.
//!
//! What gets written, so a log sent in by a user explains what happened:
//! - a header per start (version, OS, local time offset) and the detected folders whenever
//!   they change (see [`log_environment`]);
//! - every command the window runs that changes something, with its arguments
//!   ([`log_invoke`]; read-only and polling commands only with detailed logging);
//! - every error shown in the window (`AppError` logs itself when it is sent, see `error.rs`);
//! - the exact command line the game is started with (in `svsm_core::launch`);
//! - installs, updates, modlist loads, backups and restores, with their outcome;
//! - errors in the window's own code ([`log_from_ui`]) and crashes (panic hook).

use std::sync::Mutex;

use svsm_core::sync::LockExt as _;
use svsm_core::DetectedEnvironment;

/// Folder for the app's own log files, inside the manager folder.
pub const APP_LOGS_DIR: &str = "Logs";
/// Log file names: `simple-vs-manager.<date>.log`.
const FILE_PREFIX: &str = "simple-vs-manager";
const FILE_SUFFIX: &str = "log";
/// Daily files kept.
const KEEP_FILES: usize = 14;
/// Longest argument text written for one command.
const MAX_ARGS_CHARS: usize = 600;

/// Local wall-clock time (users report "it broke around 9"), with milliseconds.
struct LocalTime;

impl tracing_subscriber::fmt::time::FormatTime for LocalTime {
    fn format_time(&self, w: &mut tracing_subscriber::fmt::format::Writer<'_>) -> std::fmt::Result {
        write!(w, "{}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f"))
    }
}

/// Logs to stdout and to daily files in `<manager folder>/Logs`, and makes panics land in
/// that file too, so a crash on a machine without a console leaves a trace.
pub fn init() {
    use tracing_subscriber::layer::SubscriberExt as _;
    use tracing_subscriber::util::SubscriberInitExt as _;
    use tracing_subscriber::Layer as _;

    // "Detailed logging" in settings turns on debug output (read once at start).
    let host = svsm_core::HostEnv::current();
    let (dir, _) = svsm_core::paths::resolve_manager_dir(&host);
    let verbose = svsm_core::Settings::load(&dir).map(|s| s.verbose_logging).unwrap_or(false);
    let filter = || {
        tracing_subscriber::EnvFilter::try_from_default_env()
            .unwrap_or_else(|_| if verbose { "info,svsm_app=debug,svsm_core=debug".into() } else { "info".into() })
    };
    let logs = dir.join(APP_LOGS_DIR);
    let file = tracing_appender::rolling::Builder::new()
        .rotation(tracing_appender::rolling::Rotation::DAILY)
        .filename_prefix(FILE_PREFIX)
        .filename_suffix(FILE_SUFFIX)
        .max_log_files(KEEP_FILES)
        .build(&logs);
    let registry = tracing_subscriber::registry().with(tracing_subscriber::fmt::layer().with_timer(LocalTime).with_filter(filter()));
    // Written synchronously, so the last lines before a crash are on disk.
    match file {
        Ok(appender) => registry
            .with(tracing_subscriber::fmt::layer().with_ansi(false).with_timer(LocalTime).with_writer(appender).with_filter(filter()))
            .init(),
        Err(e) => {
            registry.init();
            tracing::warn!("Could not open the log file in {}: {e}", logs.display());
        }
    }

    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let backtrace = std::backtrace::Backtrace::force_capture();
        tracing::error!("Crash: {info}\n{backtrace}");
        previous(info);
    }));
    tracing::info!(
        "===== Simple VS Manager {} starting (pid {}) on {:?} {}, local time is UTC{}, detailed logging {} =====",
        env!("CARGO_PKG_VERSION"),
        std::process::id(),
        host.os,
        std::env::consts::ARCH,
        chrono::Local::now().format("%:z"),
        if verbose { "on" } else { "off" },
    );
    tracing::info!("Log folder: {}", logs.display());
}

/// The newest log file in `dir`, if there is one.
pub fn latest_log_file(dir: &std::path::Path) -> Option<std::path::PathBuf> {
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            name.starts_with(FILE_PREFIX) && name.ends_with(FILE_SUFFIX)
        })
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .max_by_key(|(at, _)| *at)
        .map(|(_, p)| p)
}

/// What [`log_environment`] wrote last, so unchanged detections aren't repeated.
static LAST_ENVIRONMENT: Mutex<Option<String>> = Mutex::new(None);

/// Writes the detected folders, game version and the settings that change how the game is
/// started, when they differ from what was written last.
pub fn log_environment(env: &DetectedEnvironment) {
    let path = |p: &Option<svsm_core::environment::DetectedPath>| match p {
        Some(p) if p.exists => p.path.clone(),
        Some(p) => format!("{} (missing)", p.path),
        None => "not found".to_string(),
    };
    let s = &env.settings;
    let mut text = format!(
        "Environment: profile '{}', game folder {}, game executable {}, game version {}, data folder {}, manager folder {}",
        s.active_profile,
        path(&env.game_dir),
        env.game_executable.as_deref().unwrap_or("not found"),
        env.game_version.as_deref().unwrap_or("unknown"),
        path(&env.data_dir),
        env.manager_dir.path,
    );
    if let Some(sc) = s.custom_shortcut() {
        text.push_str(&format!(", launch shortcut {}", sc.display()));
    }
    text.push_str(&format!(
        ", offline mode {}, close after launch {}, backups before launch {}",
        on_off(s.offline_mode),
        on_off(s.close_after_launch),
        on_off(s.auto_data_backups)
    ));
    for w in &env.warnings {
        text.push_str(&format!("\n  warning: {w}"));
    }
    let mut last = LAST_ENVIRONMENT.lock_safe();
    if last.as_deref() != Some(text.as_str()) {
        tracing::info!("{text}");
        *last = Some(text);
    }
}

fn on_off(b: bool) -> &'static str {
    if b {
        "on"
    } else {
        "off"
    }
}

/// Commands that only read or are polled: logged only with detailed logging.
const QUIET_COMMANDS: &[&str] = &[
    "app_info",
    "get_environment",
    "list_mods",
    "reveal_mod",
    "open_mod_website",
    "moddb_status",
    "moddb_details",
    "mod_cache_stats",
    "browse_facets",
    "browse_mods",
    "browse_thumbnails",
    "browse_card_reports",
    "manager_update",
    "open_url",
    "list_modlists",
    "modlist_save_defaults",
    "builder_versions",
    "preview_modlist",
    "modlist_mod_cards",
    "cloud_status",
    "online_modlists",
    "my_cloud_slots",
    "mod_reports",
    "check_play_sessions",
    "list_data_backups",
    "list_mod_configs",
    "read_mod_config",
    "list_worlds",
    "open_known_folder",
    "log_from_ui",
    "cancel_updates",
    "cancel_launch",
];

/// Arguments not worth writing (large or private text).
const HIDDEN_ARGS: &[&str] = &["text", "notes", "description", "comment", "password"];

/// Writes one line per command the window runs: `Command launch_world {"id":"..."}`.
pub fn log_invoke<R: tauri::Runtime>(invoke: &tauri::ipc::Invoke<R>) {
    let name = invoke.message.command();
    // Plugin commands (window state, dialogs, ...) are `plugin:<name>|<command>`.
    if name.starts_with("plugin:") {
        return;
    }
    let args = match invoke.message.payload() {
        tauri::ipc::InvokeBody::Json(v) => describe_args(v),
        tauri::ipc::InvokeBody::Raw(b) => format!("<{} bytes>", b.len()),
    };
    if QUIET_COMMANDS.contains(&name) {
        tracing::debug!("Command {name} {args}");
    } else {
        tracing::info!("Command {name} {args}");
    }
}

fn describe_args(v: &serde_json::Value) -> String {
    let mut v = v.clone();
    hide(&mut v);
    let text = v.to_string();
    if text.chars().count() > MAX_ARGS_CHARS {
        let cut: String = text.chars().take(MAX_ARGS_CHARS).collect();
        format!("{cut}... ({} characters)", text.chars().count())
    } else {
        text
    }
}

fn hide(v: &mut serde_json::Value) {
    match v {
        serde_json::Value::Object(map) => {
            for (k, val) in map.iter_mut() {
                if HIDDEN_ARGS.contains(&k.as_str()) {
                    if let serde_json::Value::String(s) = val {
                        *val = serde_json::Value::String(format!("<{} characters>", s.chars().count()));
                    }
                } else {
                    hide(val);
                }
            }
        }
        serde_json::Value::Array(items) => items.iter_mut().for_each(hide),
        _ => {}
    }
}

/// How bad a message from the window is.
#[derive(Debug, Clone, Copy, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum UiLogLevel {
    Error,
    Warn,
    Info,
}

/// Writes a message from the window's own code (script errors, crashes of a page) to the log.
#[tauri::command]
#[specta::specta]
pub fn log_from_ui(level: UiLogLevel, message: String) {
    let message: String = message.chars().take(4000).collect();
    match level {
        UiLogLevel::Error => tracing::error!(target: "svsm_ui", "{message}"),
        UiLogLevel::Warn => tracing::warn!(target: "svsm_ui", "{message}"),
        UiLogLevel::Info => tracing::info!(target: "svsm_ui", "{message}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args_hide_long_text_and_are_cut() {
        let v = serde_json::json!({ "relativePath": "a.json", "text": "secret stuff" });
        assert_eq!(describe_args(&v), r#"{"relativePath":"a.json","text":"<12 characters>"}"#);
        // join_server / save_server: a server password never reaches the log.
        let v = serde_json::json!({ "server": { "address": "play.example.com", "password": "hunter2" } });
        assert!(!describe_args(&v).contains("hunter2"));
        let long = serde_json::json!({ "ids": vec!["x"; 1000] });
        let d = describe_args(&long);
        assert!(d.ends_with(" characters)"));
        assert!(d.chars().count() < MAX_ARGS_CHARS + 40);
    }

    #[test]
    fn latest_log_file_picks_newest() {
        let dir = tempfile::tempdir().unwrap();
        assert!(latest_log_file(dir.path()).is_none());
        std::fs::write(dir.path().join("simple-vs-manager.2026-01-01.log"), "a").unwrap();
        std::fs::write(dir.path().join("other.txt"), "b").unwrap();
        assert_eq!(latest_log_file(dir.path()).unwrap().file_name().unwrap(), "simple-vs-manager.2026-01-01.log");
    }
}
