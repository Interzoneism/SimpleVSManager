//! Worlds page: save games, their linked modlists, last launches and copies. Logic lives in
//! `svsm_core::worlds`.

use std::path::{Path, PathBuf};

use svsm_core::sync::RwLockExt as _;
use svsm_core::modlists::{ModlistKind, ModlistStore};
use svsm_core::worlds::{self, LaunchSource, MatchCandidate, PendingLaunch, WorldBackup, WorldLaunch, WorldStore, WorldSummary};
use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
use crate::launch_run::{progress_sender, LaunchRun};
use crate::state::AppState;

fn store(state: &AppState) -> WorldStore {
    WorldStore::new(&state.manager_dir())
}

fn saves(state: &AppState) -> AppResult<Vec<PathBuf>> {
    Ok(worlds::list_saves(&state.mod_roots()?.0))
}

/// The save file for a world id from the list.
fn save_for(state: &AppState, id: &str) -> AppResult<PathBuf> {
    saves(state)?
        .into_iter()
        .find(|p| worlds::world_id(p) == id)
        .ok_or_else(|| AppError::msg("That world is no longer in the Saves folder. The list will refresh."))
}

/// Every world with its last launches matched against the saved modlists.
fn summaries(state: &AppState) -> AppResult<Vec<WorldSummary>> {
    let saves = saves(state)?;
    let s = store(state);
    s.absorb_pending(&saves);
    let modlists = ModlistStore::new(&state.manager_dir());
    let loaded: Vec<(String, String, svsm_core::modlists::Modlist)> = modlists
        .list()
        .into_iter()
        .filter(|m| m.kind != ModlistKind::Backup && m.error.is_none())
        .filter_map(|m| Some((m.id.clone(), m.name.clone(), modlists.load(&m.id).ok()?.modlist)))
        .collect();
    let candidates: Vec<MatchCandidate> = loaded.iter().map(|(id, name, l)| MatchCandidate { id, name, modlist: l }).collect();
    Ok(saves
        .iter()
        .map(|p| {
            let mut w = s.summary(p);
            for l in &mut w.launches {
                let prefer = l.linked_modlist.clone().or_else(|| w.linked_modlist.clone());
                l.matched = worlds::match_modlist(&l.mods, &candidates, prefer.as_deref());
            }
            w
        })
        .collect())
}

/// The switched on mods, after a fresh scan.
pub(crate) fn launch_mods(state: &AppState) -> Vec<worlds::LaunchMod> {
    if let Err(e) = state.rescan() {
        tracing::warn!("Could not rescan mods before launching: {e}");
    }
    worlds::active_mods(&state.mods.read_safe().mods)
}

/// The most recently changed world, which a launch without a world backs up.
pub(crate) fn latest_world(state: &AppState) -> Option<PathBuf> {
    worlds::list_saves(&state.mod_roots().ok()?.0).into_iter().next()
}

/// Copies a world before a launch (newest 5 kept), reporting progress and stopping on cancel.
/// For the world being launched (`required`) a failure stops the launch; for the latest world
/// of a plain launch it is only logged, and skipped while the game is running.
pub(crate) async fn backup_for_launch<R: tauri::Runtime>(run: &LaunchRun<'_, R>, state: &AppState, save: &Path, required: bool) -> AppResult<Option<WorldBackup>> {
    if required {
        state.ensure_game_closed()?;
    } else if state.ensure_game_closed().is_err() {
        return Ok(None);
    }
    let (save_owned, root) = (save.to_path_buf(), state.manager_dir());
    let cancel = state.cancel_launch.clone();
    let send = progress_sender(run);
    let started = std::time::Instant::now();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut progress = |done: u64, total: u64| send(if total == 0 { 100.0 } else { done as f64 * 100.0 / total as f64 });
        WorldStore::new(&root).backup_with(&save_owned, &mut progress, &|| cancel.load(std::sync::atomic::Ordering::Relaxed))
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))?;
    match result {
        Ok(b) => {
            tracing::info!("World backup of {} ready in {:.1}s ({} bytes)", save.display(), started.elapsed().as_secs_f64(), b.size_bytes);
            Ok(Some(b))
        }
        Err(_) if run.cancelled() => Err(AppError::msg(crate::launch_run::CANCELLED)),
        Err(e) if required => Err(AppError::msg(format!("Couldn't back up the world, so the game wasn't started: {e}"))),
        Err(e) => {
            tracing::warn!("Could not back up the latest world before launching: {e}");
            Ok(None)
        }
    }
}

/// After the game started: records the launch for `world`, or remembers the mods for whichever
/// world gets played. Best effort.
pub(crate) fn record_launch(state: &AppState, world: Option<&Path>, mods: Vec<worlds::LaunchMod>, backup: Option<WorldBackup>) {
    let game_version = state.environment().game_version;
    let s = store(state);
    let at_ms = chrono::Utc::now().timestamp_millis() as f64;
    let result = match world {
        Some(save) => {
            let linked = s.load(save).linked_modlist;
            s.record_launch(
                save,
                WorldLaunch { at_ms, source: LaunchSource::Worlds, game_version, linked_modlist: linked, mods, backup: backup.map(|b| b.file), matched: None },
            )
        }
        None => s.set_pending(&PendingLaunch { at_ms, game_version, mods }),
    };
    if let Err(e) = result {
        tracing::warn!("Could not remember the launch for the Worlds page: {e}");
    }
}

#[tauri::command]
#[specta::specta]
pub async fn list_worlds(state: State<'_, AppState>) -> AppResult<Vec<WorldSummary>> {
    if state.mods.read_safe().mods.is_empty() {
        let _ = state.rescan();
    }
    summaries(&state)
}

/// Links a saved modlist to a world (`None` unlinks). Launching the world from the Worlds page
/// switches to it first.
#[tauri::command]
#[specta::specta]
pub async fn link_world_modlist(state: State<'_, AppState>, id: String, modlist: Option<String>) -> AppResult<Vec<WorldSummary>> {
    let save = save_for(&state, &id)?;
    if let Some(m) = &modlist {
        ModlistStore::new(&state.manager_dir()).resolve(m)?;
    }
    store(&state).link(&save, modlist)?;
    summaries(&state)
}

/// Backs up the world, starts the game straight into it and records the launch. `false` when
/// the user cancelled before the game started.
#[tauri::command]
#[specta::specta]
pub async fn launch_world<R: tauri::Runtime>(app: AppHandle<R>, state: State<'_, AppState>, id: String) -> AppResult<bool> {
    let save = save_for(&state, &id)?;
    crate::commands::start_game(&app, &state, crate::commands::LaunchTarget::World(save)).await
}

/// Puts a copy of a world back. The world as it was is kept and can be restored the same way.
#[tauri::command]
#[specta::specta]
pub async fn restore_world_backup(state: State<'_, AppState>, id: String, file: String) -> AppResult<Vec<WorldSummary>> {
    state.ensure_game_closed()?;
    let save = save_for(&state, &id)?;
    let root = state.manager_dir();
    tracing::info!("Restoring world {} from its copy {file}", save.display());
    tauri::async_runtime::spawn_blocking(move || WorldStore::new(&root).restore(&save, &file))
        .await
        .map_err(|e| AppError::msg(e.to_string()))??;
    tracing::info!("World restored");
    summaries(&state)
}

#[tauri::command]
#[specta::specta]
pub async fn delete_world_backup(state: State<'_, AppState>, id: String, file: String) -> AppResult<Vec<WorldSummary>> {
    let save = save_for(&state, &id)?;
    store(&state).delete_backup(&save, &file)?;
    summaries(&state)
}
