//! Data folder backups, mod config files, game profiles and appearance.

use svsm_core::sync::RwLockExt as _;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_specta::Event;

use svsm_core::backups::{BackupSummary, DataBackups};
use svsm_core::modlists::configs::{self, ConfigCandidate, ConfigDocument};
use svsm_core::DetectedEnvironment;

use crate::error::{AppError, AppResult};
use crate::events::BackupProgress;
use crate::state::AppState;

// ---------------------------------------------------------------------------------------------
// Data folder backups
// ---------------------------------------------------------------------------------------------

pub(crate) fn data_backups(state: &AppState) -> DataBackups {
    let env = state.environment();
    let custom = env.settings.data_backup_location.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(PathBuf::from);
    DataBackups::new(&state.manager_dir(), custom.as_deref())
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DataBackupList {
    pub backups: Vec<BackupSummary>,
    pub location: String,
    /// Backups made from the current data folder (restore makes most sense for those).
    pub data_dir: Option<String>,
}

#[tauri::command]
#[specta::specta]
pub async fn list_data_backups(state: State<'_, AppState>) -> AppResult<DataBackupList> {
    let b = data_backups(&state);
    Ok(DataBackupList {
        backups: b.list(),
        location: b.root().display().to_string(),
        data_dir: state.mod_roots().ok().map(|(d, _)| d.display().to_string()),
    })
}

/// Runs a backup on a worker thread, emitting `BackupProgress`, then prunes.
pub(crate) async fn run_backup<R: tauri::Runtime>(app: &AppHandle<R>, state: &AppState) -> AppResult<BackupSummary> {
    run_backup_cancellable(app, state, None).await
}

/// [`run_backup`] that stops (removing the partial backup) once `cancel` is set.
pub(crate) async fn run_backup_cancellable<R: tauri::Runtime>(
    app: &AppHandle<R>,
    state: &AppState,
    cancel: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
) -> AppResult<BackupSummary> {
    let (data, _) = state.mod_roots()?;
    let data_display = data.display().to_string();
    tracing::info!("Backing up the data folder {data_display}");
    let env = state.environment();
    let b = data_backups(state);
    let version = env.game_version.clone();
    let max = env.settings.max_data_backups;
    let app2 = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut last = -1.0f64;
        let mut progress = |done: u64, total: u64, label: &str| {
            let pct = if total == 0 { 0.0 } else { done as f64 * 100.0 / total as f64 };
            if pct - last >= 1.0 || done == total {
                last = pct;
                let _ = BackupProgress { percent: pct, label: label.to_string() }.emit(&app2);
            }
        };
        let cancelled = || cancel.as_ref().is_some_and(|c| c.load(std::sync::atomic::Ordering::Relaxed));
        let made = b.create(&data, version.as_deref(), &mut progress, &cancelled)?;
        b.prune(&data, version.as_deref(), max);
        Ok::<_, svsm_core::CoreError>(made)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?;
    match &result {
        Ok(made) => tracing::info!("Backed up the data folder to {} ({:.1} MB, {} worlds)", made.path, made.size_bytes / 1_048_576.0, made.save_count),
        Err(e) => tracing::warn!("Backing up the data folder {data_display} failed: {e}"),
    }
    Ok(result?)
}

#[tauri::command]
#[specta::specta]
pub async fn create_data_backup<R: tauri::Runtime>(app: AppHandle<R>, state: State<'_, AppState>) -> AppResult<BackupSummary> {
    let _run = state.update_lock.lock().await;
    run_backup(&app, &state).await
}

/// Replaces the data folder with a backup. With `safety`, the current state is backed up first.
#[tauri::command]
#[specta::specta]
pub async fn restore_data_backup<R: tauri::Runtime>(app: AppHandle<R>, state: State<'_, AppState>, id: String, safety: bool) -> AppResult<Option<BackupSummary>> {
    let _run = state.update_lock.lock().await;
    state.ensure_game_closed()?;
    let safety_backup = if safety { Some(run_backup(&app, &state).await?) } else { None };
    let (data, _) = state.mod_roots()?;
    let b = data_backups(&state);
    let app2 = app.clone();
    tracing::info!("Restoring data backup {id} into {}", data.display());
    let what = id.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut progress = |done: u64, total: u64, label: &str| {
            let pct = if total == 0 { 0.0 } else { done as f64 * 100.0 / total as f64 };
            let _ = BackupProgress { percent: pct, label: label.to_string() }.emit(&app2);
        };
        b.restore(&id, &data, &mut progress)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))??;
    tracing::info!("Restored data backup {what}");
    let _ = state.rescan();
    Ok(safety_backup)
}

#[tauri::command]
#[specta::specta]
pub async fn delete_data_backup(state: State<'_, AppState>, id: String) -> AppResult<()> {
    Ok(data_backups(&state).delete(&id)?)
}

// ---------------------------------------------------------------------------------------------
// Mod config files
// ---------------------------------------------------------------------------------------------

fn config_backup_dir(state: &AppState) -> PathBuf {
    state.manager_dir().join("Temp Cache").join("Config Backups")
}

/// Config files in `ModConfig`, matched to installed mods where possible.
#[tauri::command]
#[specta::specta]
pub async fn list_mod_configs(state: State<'_, AppState>) -> AppResult<Vec<ConfigCandidate>> {
    let (data, _) = state.mod_roots()?;
    // Matching needs the installed mods. Scan them first if nothing has yet (the Configs tab
    // opened before the mod list loaded, or right after a profile switch cleared the scan).
    if state.mods.read_safe().search_paths.is_empty() {
        if let Err(e) = state.rescan() {
            tracing::warn!("Couldn't scan mods to match config files: {e}");
        }
    }
    let mods = state.mods.read_safe().mods.clone();
    let links = state.environment().settings.config_links;
    Ok(configs::candidates(&data, &mods, &configs::legacy_config_paths(&state.manager_dir()), &links))
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[serde(tag = "action")]
pub enum ConfigLinkChange {
    /// Link the file to this mod.
    Mod {
        #[serde(rename = "modId")]
        mod_id: String,
    },
    /// The file belongs to no mod.
    NoMod,
    /// Forget the link and match the file automatically again.
    Automatic,
}

/// Links a config file to a mod by hand (or to none), or goes back to the automatic match.
/// Returns the config list with the change applied.
#[tauri::command]
#[specta::specta]
pub async fn link_mod_config(state: State<'_, AppState>, relative_path: String, change: ConfigLinkChange) -> AppResult<Vec<ConfigCandidate>> {
    let key = configs::link_key(&relative_path);
    if key.is_empty() {
        return Err(AppError::msg("No config file given."));
    }
    state.update_settings(|s| match change {
        ConfigLinkChange::Mod { mod_id } if !mod_id.trim().is_empty() => {
            s.config_links.insert(key, mod_id.trim().to_string());
        }
        ConfigLinkChange::Mod { .. } | ConfigLinkChange::NoMod => {
            s.config_links.insert(key, String::new());
        }
        ConfigLinkChange::Automatic => {
            s.config_links.remove(&key);
        }
    })?;
    list_mod_configs(state).await
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConfigFile {
    pub document: ConfigDocument,
    /// The file as it was before the last save here (for undo).
    pub previous: Option<String>,
}

#[tauri::command]
#[specta::specta]
pub async fn read_mod_config(state: State<'_, AppState>, relative_path: String) -> AppResult<ConfigFile> {
    let (data, _) = state.mod_roots()?;
    Ok(ConfigFile {
        document: configs::read_config(&data, &relative_path)?,
        previous: configs::previous_version(&config_backup_dir(&state), &relative_path),
    })
}

/// Saves a config file if it parses; the previous version is kept for undo.
#[tauri::command]
#[specta::specta]
pub async fn save_mod_config(state: State<'_, AppState>, relative_path: String, text: String) -> AppResult<ConfigFile> {
    let (data, _) = state.mod_roots()?;
    let backups = config_backup_dir(&state);
    Ok(ConfigFile {
        document: configs::save_config(&data, &relative_path, &text, &backups)?,
        previous: configs::previous_version(&backups, &relative_path),
    })
}

// ---------------------------------------------------------------------------------------------
// Game profiles
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[serde(tag = "action")]
pub enum ProfileChange {
    Switch { name: String },
    /// A new profile, switched to.
    Create { name: String, folders: NewProfileFolders },
    Rename { from: String, to: String },
    Delete { name: String },
}

/// Where a new profile's folders come from.
#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[serde(tag = "kind")]
pub enum NewProfileFolders {
    /// A game folder (`None` = the active profile's) and a data folder (`None` = a new, empty
    /// one named after the profile, beside the active data folder).
    Folders {
        #[serde(rename = "gameDirectory")]
        game_directory: Option<String>,
        #[serde(default)]
        flatpak: bool,
        #[serde(rename = "dataDirectory")]
        data_directory: Option<String>,
    },
    /// Every folder and setting of another profile.
    Copy { profile: String },
}

/// Game version of each profile's game folder, by profile name. `None` when the folder is
/// left to auto-detection (other than for the active profile) or has no readable game.
#[tauri::command]
#[specta::specta]
pub async fn profile_game_versions(state: State<'_, AppState>) -> AppResult<std::collections::BTreeMap<String, Option<String>>> {
    let env = state.environment();
    let mut out = std::collections::BTreeMap::new();
    for p in &env.settings.profiles {
        if p.name != env.settings.active_profile {
            out.insert(p.name.clone(), p.game_directory.as_deref().and_then(|d| svsm_core::game_version::detect_game_version(Path::new(d))));
        }
    }
    out.insert(env.settings.active_profile.clone(), env.game_version.clone());
    Ok(out)
}

/// Game versions that can be downloaded for a new profile. Empty on Windows, where the official
/// installer can't put a second version beside the first.
#[tauri::command]
#[specta::specta]
pub async fn installable_game_versions(state: State<'_, AppState>) -> AppResult<Vec<svsm_core::game_install::GameDownload>> {
    let env = state.environment();
    if svsm_core::game_install::platform_key(env.os).is_none() {
        return Ok(Vec::new());
    }
    if env.settings.offline_mode {
        return Err(AppError::msg("Offline mode is on. Turn it off to download game versions."));
    }
    svsm_core::game_install::fetch_versions(svsm_core::game_install::VERSIONS_URL, env.os).await.map_err(AppError::msg)
}

/// Downloads and unpacks a game version into `<manager folder>/Game Versions/<version>` (or
/// reuses it if it is already there) and returns its game folder. Emits `GameInstallProgress`.
#[tauri::command]
#[specta::specta]
pub async fn install_game_version(app: AppHandle, state: State<'_, AppState>, version: String) -> AppResult<String> {
    use svsm_core::game_install as gi;
    let env = state.environment();
    let manager = PathBuf::from(&env.manager_dir.path);
    if let Some(dir) = gi::installed_game_folder(&manager, &version, env.os) {
        return Ok(dir.to_string_lossy().into_owned());
    }
    if env.settings.offline_mode {
        return Err(AppError::msg("Offline mode is on. Turn it off to download game versions."));
    }
    let list = gi::fetch_versions(gi::VERSIONS_URL, env.os).await.map_err(AppError::msg)?;
    let d = list.into_iter().find(|d| d.version == version).ok_or_else(|| AppError::msg(format!("Vintage Story {version} can't be downloaded for this computer.")))?;
    let dest = gi::install_dir(&manager, &version);
    // A folder from an earlier attempt that never finished: start over.
    if dest.exists() {
        let _ = std::fs::remove_dir_all(&dest);
    }
    let archive = manager.join("Game Versions").join(".downloads").join(&d.filename);
    let label = format!("Downloading Vintage Story {version} ({})", d.size);
    let _ = crate::events::GameInstallProgress { percent: Some(0.0), label: label.clone() }.emit(&app);
    let mut last = -1.0f64;
    gi::download(&d, &archive, |p| {
        if p - last >= 1.0 || p >= 100.0 {
            last = p;
            let _ = crate::events::GameInstallProgress { percent: Some(p), label: label.clone() }.emit(&app);
        }
    })
    .await
    .map_err(AppError::msg)?;
    let _ = crate::events::GameInstallProgress { percent: None, label: format!("Unpacking Vintage Story {version}") }.emit(&app);
    let os = env.os;
    let (archive2, dest2) = (archive.clone(), dest.clone());
    let result = tauri::async_runtime::spawn_blocking(move || gi::unpack(&archive2, &dest2, os)).await.map_err(|e| AppError::msg(e.to_string()))?;
    let _ = std::fs::remove_file(&archive);
    let game = result.map_err(AppError::msg)?;
    tracing::info!("Installed Vintage Story {version} into {}", game.display());
    Ok(game.to_string_lossy().into_owned())
}

/// `<parent of base>/VintagestoryData-<name>`, with a number added if that is taken.
fn new_data_folder(base: &Path, name: &str) -> PathBuf {
    let parent = base.parent().unwrap_or(base);
    let stem = format!("VintagestoryData-{}", svsm_core::moddb::cache::sanitize_file_name(name, "Profile"));
    let mut dir = parent.join(&stem);
    let mut n = 2;
    while dir.exists() {
        dir = parent.join(format!("{stem} {n}"));
        n += 1;
    }
    dir
}

/// Switches, creates (or duplicates), renames or deletes a game profile.
#[tauri::command]
#[specta::specta]
pub async fn change_profile(state: State<'_, AppState>, change: ProfileChange) -> AppResult<DetectedEnvironment> {
    let mut problem = None;
    // A new profile's data folder is made before the settings change, so a failure leaves nothing half done.
    let mut template = None;
    if let ProfileChange::Create { name, folders } = &change {
        let env = state.environment();
        let name = name.trim();
        let taken = name.is_empty() || env.settings.profile_names().iter().any(|n| n.eq_ignore_ascii_case(name));
        // Folders the active profile resolved to (auto-detected or from 2.x), so a new profile
        // keeps pointing at them instead of detecting again.
        let active_game = env.game_dir.as_ref().filter(|_| !env.flatpak).map(|d| d.path.clone());
        let active_data = env.data_dir.as_ref().map(|d| d.path.clone());
        template = Some(if taken {
            // Let create_profile report the problem without making a folder.
            svsm_core::settings::Profile::default()
        } else {
            match folders {
                NewProfileFolders::Copy { profile } => {
                    let mut p = env.settings.profile(profile).ok_or_else(|| AppError::msg("That profile doesn't exist."))?;
                    if *profile == env.settings.active_profile {
                        p.use_flatpak = env.flatpak;
                        p.game_directory = if env.flatpak { None } else { p.game_directory.or(active_game) };
                        p.data_directory = p.data_directory.or(active_data);
                    }
                    p
                }
                NewProfileFolders::Folders { game_directory, data_directory, flatpak } => {
                    let use_flatpak = *flatpak || (game_directory.is_none() && env.flatpak);
                    if use_flatpak && !env.flatpak_available {
                        return Err(AppError::msg("Vintage Story Flatpak was not found."));
                    }
                    let data = match data_directory {
                        Some(d) => d.clone(),
                        None => {
                            let base = active_data.map(PathBuf::from).ok_or_else(|| AppError::msg("Set the current data folder first, so the new one can go beside it."))?;
                            let dir = new_data_folder(&base, name);
                            std::fs::create_dir_all(dir.join("Mods")).map_err(|e| AppError::msg(format!("Couldn't create {}: {e}", dir.display())))?;
                            dir.to_string_lossy().into_owned()
                        }
                    };
                    svsm_core::settings::Profile { use_flatpak, game_directory: if use_flatpak { None } else { game_directory.clone().or(active_game) }, data_directory: Some(data), ..Default::default() }
                }
            }
        });
    }
    let env = state.update_settings(|s| {
        let r = match &change {
            ProfileChange::Switch { name } => s.switch_profile(name),
            ProfileChange::Create { name, .. } => s.create_profile(name, template.take().unwrap_or_default()),
            ProfileChange::Rename { from, to } => s.rename_profile(from, to),
            ProfileChange::Delete { name } => s.delete_profile(name),
        };
        problem = r.err();
    })?;
    if let Some(p) = problem {
        return Err(AppError::msg(p));
    }
    // Folders may have changed: forget the old scan.
    *state.mods.write_safe() = Default::default();
    Ok(env)
}

// ---------------------------------------------------------------------------------------------
// Appearance and misc settings
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct MorePreferences {
    pub theme: Option<String>,
    pub verbose_logging: Option<bool>,
    pub auto_data_backups: Option<bool>,
    pub max_data_backups: Option<u32>,
    /// `""` = back to the default location.
    pub data_backup_location: Option<String>,
}

#[tauri::command]
#[specta::specta]
pub async fn update_more_preferences(state: State<'_, AppState>, patch: MorePreferences) -> AppResult<DetectedEnvironment> {
    if let Some(t) = &patch.theme {
        if !["darkVs", "dark", "light", "custom"].contains(&t.as_str()) {
            return Err(AppError::msg("Unknown theme."));
        }
    }
    if let Some(loc) = patch.data_backup_location.as_deref().map(str::trim).filter(|l| !l.is_empty()) {
        if !Path::new(loc).is_dir() {
            return Err(AppError::msg("That folder doesn't exist."));
        }
    }
    state.update_settings(|s| {
        if let Some(t) = patch.theme {
            s.theme = t;
        }
        if let Some(v) = patch.verbose_logging {
            s.verbose_logging = v;
        }
        if let Some(v) = patch.auto_data_backups {
            s.auto_data_backups = v;
        }
        if let Some(v) = patch.max_data_backups {
            s.max_data_backups = v;
        }
        if let Some(l) = patch.data_backup_location {
            let l = l.trim().to_string();
            s.data_backup_location = (!l.is_empty()).then_some(l);
        }
    })
}
