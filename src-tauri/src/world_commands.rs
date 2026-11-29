//! Worlds page: save games, their linked modlists, last launches and copies. Logic lives in
//! `svsm_core::worlds`.

use std::path::{Path, PathBuf};

use svsm_core::sync::RwLockExt as _;
use svsm_core::modlists::{ModlistKind, ModlistStore};
use svsm_core::worlds::{self, LaunchSource, MatchCandidate, PendingLaunch, WorldLaunch, WorldStore, WorldSummary};
use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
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

/// Bookkeeping before the game starts. With a world: the game must be closed, the world is
/// copied (keeping the newest 5) and the launch is recorded with the mods that are on. Without
/// one: the mods are remembered for whichever world gets played, and the most recently played
/// world is copied (best effort, and only while the game isn't running).
pub(crate) async fn before_launch(state: &AppState, world: Option<&Path>) -> AppResult<()> {
    let Ok((data, _)) = state.mod_roots() else { return Ok(()) };
    if let Err(e) = state.rescan() {
        tracing::warn!("Could not rescan mods before launching: {e}");
    }
    let mods = worlds::active_mods(&state.mods.read_safe().mods);
    let game_version = state.environment().game_version;
    let s = store(state);
    match world {
        Some(save) => {
            state.ensure_game_closed()?;
            let (save_owned, root) = (save.to_path_buf(), state.manager_dir());
            let started = std::time::Instant::now();
            let backup = tauri::async_runtime::spawn_blocking(move || WorldStore::new(&root).backup(&save_owned))
                .await
                .map_err(|e| AppError::msg(e.to_string()))?
                .map_err(|e| AppError::msg(format!("Couldn't back up the world, so the game wasn't started: {e}")))?;
            tracing::info!("World backup of {} ready in {:.1}s ({} bytes)", save.display(), started.elapsed().as_secs_f64(), backup.size_bytes);
            let linked = s.load(save).linked_modlist;
            s.record_launch(
                save,
                WorldLaunch {
                    at_ms: chrono::Utc::now().timestamp_millis() as f64,
                    source: LaunchSource::Worlds,
                    game_version,
                    linked_modlist: linked,
                    mods,
                    backup: Some(backup.file),
                    matched: None,
                },
            )?;
        }
        None => {
            let pending = PendingLaunch { at_ms: chrono::Utc::now().timestamp_millis() as f64, game_version, mods };
            if let Err(e) = s.set_pending(&pending) {
                tracing::warn!("Could not remember the launch for the Worlds page: {e}");
            }
            if state.ensure_game_closed().is_ok() {
                if let Some(latest) = worlds::list_saves(&data).into_iter().next() {
                    let root = state.manager_dir();
                    let started = std::time::Instant::now();
                    let result = tauri::async_runtime::spawn_blocking(move || WorldStore::new(&root).backup(&latest)).await;
                    match result {
                        Ok(Err(e)) => tracing::warn!("Could not back up the latest world before launching: {e}"),
                        Err(e) => tracing::warn!("Could not back up the latest world before launching: {e}"),
                        Ok(Ok(b)) => tracing::info!("World backup of the latest world ready in {:.1}s ({} bytes)", started.elapsed().as_secs_f64(), b.size_bytes),
                    }
                }
            }
        }
    }
    Ok(())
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

/// Backs up the world, records the launch and starts the game straight into it.
#[tauri::command]
#[specta::specta]
pub async fn launch_world<R: tauri::Runtime>(app: AppHandle<R>, state: State<'_, AppState>, id: String) -> AppResult<()> {
    let save = save_for(&state, &id)?;
    crate::commands::start_game(&app, &state, Some(save)).await
}

/// Puts a copy of a world back. The world as it was is kept and can be restored the same way.
#[tauri::command]
#[specta::specta]
pub async fn restore_world_backup(state: State<'_, AppState>, id: String, file: String) -> AppResult<Vec<WorldSummary>> {
    state.ensure_game_closed()?;
    let save = save_for(&state, &id)?;
    let root = state.manager_dir();
    tauri::async_runtime::spawn_blocking(move || WorldStore::new(&root).restore(&save, &file))
        .await
        .map_err(|e| AppError::msg(e.to_string()))??;
    summaries(&state)
}

#[tauri::command]
#[specta::specta]
pub async fn delete_world_backup(state: State<'_, AppState>, id: String, file: String) -> AppResult<Vec<WorldSummary>> {
    let save = save_for(&state, &id)?;
    store(&state).delete_backup(&save, &file)?;
    summaries(&state)
}
