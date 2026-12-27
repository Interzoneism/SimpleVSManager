//! IPC commands. Keep these thin: validate input, call `svsm-core`, map errors.

use svsm_core::sync::{LockExt as _, RwLockExt as _};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

use svsm_core::clientsettings::ClientSettings;
use svsm_core::mods::InstalledMod;
use svsm_core::{paths, DetectedEnvironment};

use crate::error::{AppError, AppResult};
use crate::events::{LaunchStage, LaunchStep};
use crate::state::AppState;
use crate::watcher::ModWatcher;

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
}

/// App name and version for the title bar and About box.
#[tauri::command]
#[specta::specta]
pub fn app_info(app: AppHandle) -> AppInfo {
    let pkg = app.package_info();
    AppInfo { name: pkg.name.clone(), version: pkg.version.to_string() }
}

// ---------------------------------------------------------------------------------------------
// Environment and settings
// ---------------------------------------------------------------------------------------------

/// Returns the detected folders and game version (cached after the first call).
#[tauri::command]
#[specta::specta]
pub async fn get_environment(state: State<'_, AppState>) -> AppResult<DetectedEnvironment> {
    Ok(state.environment())
}

/// Runs detection again, e.g. after the user installs the game.
#[tauri::command]
#[specta::specta]
pub async fn refresh_environment(state: State<'_, AppState>) -> AppResult<DetectedEnvironment> {
    Ok(state.refresh_environment())
}

/// Sets (or with `null`, clears back to auto-detect) the game folder.
#[tauri::command]
#[specta::specta]
pub async fn set_game_directory(state: State<'_, AppState>, path: Option<String>) -> AppResult<DetectedEnvironment> {
    if let Some(p) = path.as_deref() {
        let dir = Path::new(p);
        if state.host.os == svsm_core::platform::Os::Linux && svsm_core::launch::is_flatpak_path(dir) {
            return select_flatpak(state).await;
        }
        if paths::find_game_executable(state.host.os, dir).is_none() {
            return Err(AppError::msg(format!(
                "That folder doesn't contain Vintage Story ({}).",
                state.host.os.game_executable_candidates()[0].display()
            )));
        }
    }
    state.update_settings(|s| {
        s.use_flatpak = false;
        s.game_directory = path;
    })
}

#[tauri::command]
#[specta::specta]
pub async fn select_flatpak(state: State<'_, AppState>) -> AppResult<DetectedEnvironment> {
    if !state.environment().flatpak_available {
        return Err(AppError::msg("Vintage Story Flatpak was not found. Search again in Settings."));
    }
    state.update_settings(|s| {
        s.use_flatpak = true;
        s.game_directory = None;
        s.custom_shortcut_path = None;
    })
}

async fn empty_game_cache(state: &AppState, data: PathBuf) -> AppResult<()> {
    let _lock = state.update_lock.lock().await;
    state.ensure_game_closed()?;
    tauri::async_runtime::spawn_blocking(move || svsm_core::game_cache::clear(&data))
        .await.map_err(|e| AppError::msg(e.to_string()))?
        .map_err(|e| AppError::msg(format!("Couldn't clear the extracted mod cache. {e}")))
}

#[tauri::command]
#[specta::specta]
pub async fn clear_game_cache(state: State<'_, AppState>) -> AppResult<()> {
    if state.launching.load(std::sync::atomic::Ordering::SeqCst) {
        return Err(AppError::msg("Wait for the game launch to finish."));
    }
    empty_game_cache(&state, state.mod_roots()?.0).await
}

/// Sets (or with `null`, clears back to auto-detect) the data folder.
#[tauri::command]
#[specta::specta]
pub async fn set_data_directory(state: State<'_, AppState>, path: Option<String>) -> AppResult<DetectedEnvironment> {
    if let Some(p) = path.as_deref() {
        if !Path::new(p).is_dir() {
            return Err(AppError::msg("That folder doesn't exist."));
        }
    }
    state.update_settings(|s| s.data_directory = path)
}

#[tauri::command]
#[specta::specta]
pub async fn set_close_after_launch(state: State<'_, AppState>, enabled: bool) -> AppResult<DetectedEnvironment> {
    state.update_settings(|s| s.close_after_launch = enabled)
}

/// Saves the Installed mods shelves (the whole list, in display order).
#[tauri::command]
#[specta::specta]
pub async fn set_mod_shelves(state: State<'_, AppState>, shelves: Vec<svsm_core::settings::ModShelf>) -> AppResult<DetectedEnvironment> {
    let shelves = svsm_core::settings::ModShelf::normalize(shelves);
    state.update_settings(|s| s.mod_shelves = shelves)
}

/// Which known folder to open. The frontend never passes raw paths to open.
#[derive(Debug, Clone, Copy, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum KnownFolder {
    Manager,
    Data,
    Game,
    Mods,
    Logs,
    Modlists,
    ModConfig,
    DataBackups,
    /// `<data>/Saves`, where the worlds are.
    Saves,
    /// Copies of worlds taken before launches.
    WorldBackups,
    /// `<data>/ModsByServer`, where the game keeps mods downloaded from servers.
    ModsByServer,
    /// The manager's own log files.
    AppLogs,
    /// Today's log file of the manager (the newest one), opened in the default text viewer.
    AppLogFile,
}

/// Opens one of the detected folders in the system file manager.
#[tauri::command]
#[specta::specta]
pub fn open_known_folder(app: AppHandle, state: State<'_, AppState>, folder: KnownFolder) -> AppResult<()> {
    let env = state.environment();
    let data = env.data_dir.as_ref().map(|d| PathBuf::from(&d.path));
    let path: Option<PathBuf> = match folder {
        KnownFolder::Manager => Some(PathBuf::from(env.manager_dir.path)),
        KnownFolder::Data => data,
        KnownFolder::Game => env.game_dir.map(|g| PathBuf::from(g.path)),
        KnownFolder::Mods => {
            let dir = state.mod_roots()?.0.join("Mods");
            std::fs::create_dir_all(&dir).map_err(|e| AppError::msg(e.to_string()))?;
            Some(dir)
        }
        KnownFolder::Logs => data.map(|d| d.join("Logs")),
        KnownFolder::ModConfig => data.map(|d| d.join("ModConfig")),
        KnownFolder::Saves => data.map(|d| d.join(svsm_core::worlds::SAVES_DIR)),
        KnownFolder::ModsByServer => data.map(|d| d.join(svsm_core::servers::MODS_BY_SERVER_DIR)),
        KnownFolder::WorldBackups => {
            let dir = svsm_core::worlds::WorldStore::new(Path::new(&env.manager_dir.path)).root().to_path_buf();
            let _ = std::fs::create_dir_all(&dir);
            Some(dir)
        }
        KnownFolder::DataBackups => {
            let dir = crate::m5_commands::data_backups(&state).root().to_path_buf();
            let _ = std::fs::create_dir_all(&dir);
            Some(dir)
        }
        KnownFolder::AppLogs => {
            let dir = PathBuf::from(&env.manager_dir.path).join(crate::APP_LOGS_DIR);
            let _ = std::fs::create_dir_all(&dir);
            Some(dir)
        }
        KnownFolder::AppLogFile => {
            let dir = PathBuf::from(&env.manager_dir.path).join(crate::APP_LOGS_DIR);
            Some(crate::logging::latest_log_file(&dir).unwrap_or(dir))
        }
        KnownFolder::Modlists => {
            let dir = PathBuf::from(&env.manager_dir.path).join(svsm_core::modlists::store::MODLISTS_DIR);
            let _ = std::fs::create_dir_all(&dir);
            Some(dir)
        }
    };
    let path = path.ok_or_else(|| AppError::msg("That folder hasn't been found yet."))?;
    if !path.exists() {
        return Err(AppError::msg(format!("The folder doesn't exist: {}", path.display())));
    }
    app.opener()
        .open_path(path.display().to_string(), None::<&str>)
        .map_err(|e| AppError::msg(format!("Could not open {}: {e}", path.display())))
}

// ---------------------------------------------------------------------------------------------
// Installed mods
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ModList {
    pub mods: Vec<InstalledMod>,
    pub search_paths: Vec<String>,
    pub data_dir: String,
    /// False when clientsettings.json is missing (the game hasn't been started yet).
    pub client_settings_found: bool,
}

pub(crate) fn current_list(state: &AppState) -> AppResult<ModList> {
    let (data, _) = state.mod_roots()?;
    let found = ClientSettings::load(&data).map(|s| s.loaded_from_disk()).unwrap_or(false);
    let snap = state.mods.read_safe();
    Ok(ModList {
        mods: snap.mods.clone(),
        search_paths: snap.search_paths.iter().map(|p| p.display().to_string()).collect(),
        data_dir: data.display().to_string(),
        client_settings_found: found,
    })
}

/// Watches the current mod folders (again, if they changed: e.g. a first install created `Mods`).
pub(crate) fn restart_watcher(app: &AppHandle, state: &AppState) {
    let Ok((data, _)) = state.mod_roots() else { return };
    let paths = state.mods.read_safe().search_paths.clone();
    let mut slot = state.watcher.lock_safe();
    let unchanged = slot
        .as_ref()
        .is_some_and(|w| w.watched.iter().filter(|p| **p != data).eq(paths.iter().filter(|p| p.is_dir())));
    if unchanged {
        return;
    }
    *slot = match ModWatcher::start(app.clone(), &paths, &data) {
        Ok(w) => Some(w),
        Err(e) => {
            tracing::warn!("Could not watch mod folders: {e}");
            None
        }
    };
}

/// Scans the mod folders and returns the installed mods.
#[tauri::command]
#[specta::specta]
pub async fn list_mods(app: AppHandle, state: State<'_, AppState>) -> AppResult<ModList> {
    let list = blocking(&app, |state| {
        state.rescan()?;
        current_list(state)
    })
    .await?;
    restart_watcher(&app, &state);
    Ok(list)
}

/// Runs disk-heavy work (scans, zip reads, trash) on a blocking thread, so it doesn't hold up
/// the async runtime that serves every other command.
pub(crate) async fn blocking<R: tauri::Runtime, T: Send + 'static>(
    app: &AppHandle<R>,
    work: impl FnOnce(&AppState) -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || work(&app.state::<AppState>()))
        .await
        .map_err(|e| AppError::msg(format!("The operation stopped unexpectedly: {e}")))?
}

/// Enables or disables mods (by key) in clientsettings.json, then rescans.
#[tauri::command]
#[specta::specta]
pub async fn set_mods_active<R: tauri::Runtime>(app: AppHandle<R>, keys: Vec<String>, active: bool) -> AppResult<ModList> {
    blocking(&app, move |state| set_active_now(state, &keys, active)).await
}

fn set_active_now(state: &AppState, keys: &[String], active: bool) -> AppResult<ModList> {
    state.ensure_game_closed()?;
    {
        let _guard = state.mods_lock.lock_safe();
        let (data, _) = state.mod_roots()?;
        let mut settings = ClientSettings::load(&data)?;
        let mut changed = false;
        let mut names = Vec::new();
        for key in keys {
            let m = state.find_mod(key)?;
            if m.mod_id.trim().is_empty() {
                continue;
            }
            names.push(format!("{} {}", m.mod_id, m.version.as_deref().unwrap_or("?")));
            changed |= settings.set_active(&m.mod_id, m.version.as_deref(), active);
        }
        tracing::info!("Turned {} {} mod(s): {}", if active { "on" } else { "off" }, names.len(), names.join(", "));
        if changed {
            settings.save()?;
            state.note_own_settings_write();
        }
    }
    state.rescan()?;
    current_list(state)
}

/// Moves mods to the system trash, then rescans.
#[tauri::command]
#[specta::specta]
pub async fn delete_mods<R: tauri::Runtime>(app: AppHandle<R>, keys: Vec<String>) -> AppResult<ModList> {
    blocking(&app, move |state| delete_now(state, &keys)).await
}

fn delete_now(state: &AppState, keys: &[String]) -> AppResult<ModList> {
    state.ensure_game_closed()?;
    crate::modlist_commands::snapshot_installed(state, "ModsDeleted", Vec::new());
    {
        let _guard = state.mods_lock.lock_safe();
        let search_paths = state.mods.read_safe().search_paths.clone();
        for key in keys {
            let m = state.find_mod(key)?;
            svsm_core::mods::delete_mod(Path::new(&m.source_path), &search_paths)?;
            tracing::info!("Moved {} {} to the trash ({})", m.mod_id, m.version.as_deref().unwrap_or("?"), m.source_path);
        }
    }
    state.rescan()?;
    current_list(state)
}

/// Shows a mod's file or folder in the system file manager.
#[tauri::command]
#[specta::specta]
pub fn reveal_mod(app: AppHandle, state: State<'_, AppState>, key: String) -> AppResult<()> {
    let m = state.find_mod(&key)?;
    app.opener()
        .reveal_item_in_dir(&m.source_path)
        .map_err(|e| AppError::msg(format!("Could not show {}: {e}", m.source_path)))
}

/// Opens a mod's website. Only http(s) links are allowed.
#[tauri::command]
#[specta::specta]
pub fn open_mod_website(app: AppHandle, state: State<'_, AppState>, key: String) -> AppResult<()> {
    let m = state.find_mod(&key)?;
    let url = m.website.as_deref().map(str::trim).unwrap_or_default();
    let url = if url.contains("://") { url.to_string() } else { format!("https://{url}") };
    if !(url.starts_with("https://") || url.starts_with("http://")) || url.len() <= "https://".len() {
        return Err(AppError::msg("This mod has no website link."));
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| AppError::msg(e.to_string()))
}

// ---------------------------------------------------------------------------------------------
// Game
// ---------------------------------------------------------------------------------------------

/// Starts Vintage Story with `--dataPath`, or through the custom shortcut when one is set (as
/// 2.x does). Closes the manager afterwards if that setting is on.
#[tauri::command]
#[specta::specta]
pub async fn launch_game<R: tauri::Runtime>(app: AppHandle<R>, state: State<'_, AppState>) -> AppResult<bool> {
    start_game(&app, &state, LaunchTarget::Plain).await
}

/// Stops a launch that is still getting ready (backups). Too late once the game is starting.
#[tauri::command]
#[specta::specta]
pub fn cancel_launch(state: State<'_, AppState>) {
    state.cancel_launch.store(true, std::sync::atomic::Ordering::Relaxed);
}

/// Clears the "launching" flag however the launch ends.
struct LaunchingGuard<'a>(&'a std::sync::atomic::AtomicBool);

impl Drop for LaunchingGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

/// What a launch starts the game into.
pub(crate) enum LaunchTarget {
    /// The game's main menu.
    Plain,
    /// A singleplayer world (save file).
    World(PathBuf),
    /// A multiplayer server.
    Server(svsm_core::servers::JoinServer),
}

/// Starts the game, straight into a world or server when one is given (the custom shortcut
/// can't pass arguments, so then it is picked in the game). Each step is reported as
/// `LaunchProgress`, and a cancel before the game starts leaves nothing half done. Returns
/// `false` when cancelled.
pub(crate) async fn start_game<R: tauri::Runtime>(app: &AppHandle<R>, state: &AppState, target: LaunchTarget) -> AppResult<bool> {
    use std::sync::atomic::Ordering;
    if state.launching.swap(true, Ordering::SeqCst) {
        return Err(AppError::msg("Vintage Story is already being started."));
    }
    let _guard = LaunchingGuard(&state.launching);
    state.cancel_launch.store(false, Ordering::SeqCst);

    let env = state.environment();
    let (world, server) = match target {
        LaunchTarget::Plain => (None, None),
        LaunchTarget::World(w) => (Some(w), None),
        LaunchTarget::Server(s) => (None, Some(s)),
    };
    // A plain launch backs up the latest world, which is probably the one that gets played.
    let latest = if world.is_none() && server.is_none() { crate::world_commands::latest_world(state) } else { None };
    let total = 2 + u32::from(env.settings.auto_data_backups) + u32::from(world.is_some() || latest.is_some());
    let name = |p: &Path| p.file_stem().map(|s| s.to_string_lossy().to_string());
    let mut run = crate::launch_run::LaunchRun::new(app, state, world.as_deref().and_then(name), total);
    run.server = server.as_ref().map(|s| s.name.clone());
    match launch_steps(&mut run, state, &env, world.as_deref(), latest.as_deref(), server.as_ref()).await {
        Ok(()) => {
            run.finish(LaunchStage::Started);
            if env.settings.close_after_launch {
                app.exit(0);
            }
            Ok(true)
        }
        Err(_) if run.cancelled() => {
            tracing::info!("Launch cancelled before the game started");
            run.finish(LaunchStage::Cancelled);
            Ok(false)
        }
        Err(e) => {
            run.finish(LaunchStage::Failed);
            Err(e)
        }
    }
}

async fn launch_steps<R: tauri::Runtime>(
    run: &mut crate::launch_run::LaunchRun<'_, R>,
    state: &AppState,
    env: &DetectedEnvironment,
    world: Option<&Path>,
    latest: Option<&Path>,
    server: Option<&svsm_core::servers::JoinServer>,
) -> AppResult<()> {
    run.step(LaunchStep::CheckingMods, "Checking your mods")?;
    let shortcut = env.settings.custom_shortcut();
    if let Some(sc) = &shortcut {
        if !sc.is_file() {
            state.update_settings(|s| s.custom_shortcut_path = None)?;
            return Err(AppError::msg(format!(
                "The launch shortcut wasn't found ({}), so it was cleared.",
                sc.display()
            )));
        }
    }
    let flatpak = shortcut.is_none() && env.flatpak;
    if flatpak && !env.flatpak_available {
        return Err(AppError::msg("Vintage Story Flatpak is unavailable. Search again in Settings."));
    }
    if flatpak {
        if let Some(dir) = env.data_dir.as_ref().filter(|d| !d.exists && d.source == svsm_core::environment::PathSource::Default) {
            std::fs::create_dir_all(Path::new(&dir.path).join("Mods")).map_err(|e| AppError::msg(e.to_string()))?;
            state.refresh_environment();
        }
    }
    let exe = match &shortcut {
        Some(_) => None,
        None if flatpak => None,
        None => Some(env.game_executable.clone().ok_or_else(|| AppError::msg("Vintage Story wasn't found. Set the game folder in Settings."))?),
    };
    let data = match &shortcut {
        Some(_) => None,
        None => Some(state.mod_roots()?.0),
    };
    let mods = if state.mod_roots().is_ok() { crate::world_commands::launch_mods(state) } else { Vec::new() };

    if env.settings.auto_data_backups {
        run.step(LaunchStep::DataBackup, "Backing up your data folder")?;
        let _run = state.update_lock.lock().await;
        let started = std::time::Instant::now();
        let result = crate::m5_commands::run_backup_cancellable(run.app(), state, Some(state.cancel_launch.clone())).await;
        tracing::info!("Data folder backup before launch took {:.1}s", started.elapsed().as_secs_f64());
        run.check()?;
        result.map_err(|e| AppError::msg(format!("Backup failed, so the game wasn't started: {}", e.message)))?;
    }

    let mut backup = None;
    if let Some(save) = world.or(latest) {
        let label = match save.file_stem() {
            Some(n) => format!("Backing up {}", n.to_string_lossy()),
            None => "Backing up the world".to_string(),
        };
        run.step(LaunchStep::WorldBackup, label)?;
        backup = crate::world_commands::backup_for_launch(run, state, save, world.is_some()).await?;
    }

    if flatpak && data.as_ref().is_some_and(|d| !d.is_dir()) {
        return Err(AppError::msg("The Flatpak profile folder is no longer available. Check the data folder in Settings."));
    }
    if env.settings.clear_game_cache_on_launch {
        if let Some(root) = data.as_ref() {
            empty_game_cache(state, root.clone()).await?;
        }
    }
    run.step(LaunchStep::Starting, "Starting Vintage Story")?;
    let extra = match (world, server) {
        (Some(w), _) => svsm_core::launch::open_world_args(w),
        (None, Some(s)) => svsm_core::servers::connect_args(&s.address, s.password.as_deref()),
        (None, None) => Vec::new(),
    };
    match (world, server) {
        (Some(w), _) => tracing::info!("Launching Vintage Story into world {}", w.display()),
        // The address only: the password stays out of the log.
        (None, Some(s)) => tracing::info!("Launching Vintage Story and joining server {} ({})", s.name, s.address),
        (None, None) => tracing::info!("Launching Vintage Story"),
    }
    if let Some(sc) = &shortcut {
        tracing::info!("Starting the game through the launch shortcut {} (no arguments can be passed)", sc.display());
    }
    match (&shortcut, exe, data) {
        (Some(sc), _, _) if state.host.os == svsm_core::platform::Os::Linux && sc.extension().is_some_and(|e| e.eq_ignore_ascii_case("desktop")) => {
            svsm_core::launch::launch_desktop_entry(sc).map_err(|e| AppError::msg(format!("Couldn't start Vintage Story through the shortcut: {e}")))?
        }
        (Some(sc), _, _) => run
            .app()
            .opener()
            .open_path(sc.display().to_string(), None::<&str>)
            .map_err(|e| AppError::msg(format!("Couldn't start Vintage Story through the shortcut: {e}")))?,
        (None, None, Some(data)) if flatpak => svsm_core::launch::launch_flatpak(&data, &extra)?,
        (None, Some(exe), Some(data)) => svsm_core::launch::launch_game_with(state.host.os, Path::new(&exe), &data, &extra)?,
        _ => unreachable!("exe and data are set when there is no shortcut"),
    }
    match server {
        Some(s) => {
            if let Err(e) = svsm_core::servers::ServerStore::new(&state.manager_dir()).record_join(s) {
                tracing::warn!("Could not remember the joined server: {e}");
            }
        }
        // The world copy taken for a plain launch belongs to no launch record.
        None => crate::world_commands::record_launch(state, world, mods, if world.is_some() { backup } else { None }),
    }
    Ok(())
}

/// Sets (or with `None` clears) the custom shortcut used to start the game.
#[tauri::command]
#[specta::specta]
pub async fn set_custom_shortcut(state: State<'_, AppState>, path: Option<String>) -> AppResult<DetectedEnvironment> {
    let path = path.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    if let Some(p) = &path {
        if !Path::new(p).is_file() {
            return Err(AppError::msg("That file doesn't exist."));
        }
    }
    state.update_settings(|s| s.custom_shortcut_path = path)
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ManagerFolderMove {
    pub folder: String,
    /// Some files of the old folder were in use and stayed behind (the copy is complete).
    pub old_folder_left: bool,
}

/// Moves the manager's settings and cache folder into `<parent>/Simple VS Manager`, or back to
/// the default location when `parent` is `None`. Restart the app afterwards (`restart_app`).
#[tauri::command]
#[specta::specta]
pub async fn move_manager_folder(state: State<'_, AppState>, parent: Option<String>) -> AppResult<ManagerFolderMove> {
    let from = state.manager_dir();
    let to = match parent.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some(p) => paths::manager_dir_in(&state.host, Path::new(p)),
        None => paths::default_manager_dir(&state.host),
    };
    let _run = state.update_lock.lock().await;
    let host = state.host.clone();
    let moved = tauri::async_runtime::spawn_blocking(move || paths::move_manager_dir(&host, &from, &to))
        .await
        .map_err(|e| AppError::msg(e.to_string()))?
        .map_err(|e| AppError::msg(format!("The folder wasn't moved: {e}")))?;
    Ok(ManagerFolderMove { folder: moved.to.display().to_string(), old_folder_left: moved.old_folder_left })
}

/// Restarts the manager (after moving its folder).
#[tauri::command]
#[specta::specta]
pub fn restart_app(app: AppHandle) {
    app.restart();
}
