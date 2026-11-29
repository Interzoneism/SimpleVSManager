//! Servers page: the public server list, the user's saved servers and joining one. Logic lives
//! in `svsm_core::servers`.

use svsm_core::servers::{self, DownloadedServerMod, JoinServer, PublicServerList, SavedServer, ServerInput, ServerStore};
use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
use crate::state::AppState;

fn store(state: &AppState) -> ServerStore {
    ServerStore::new(&state.manager_dir())
}

/// Every server on the game's public list.
#[tauri::command]
#[specta::specta]
pub async fn public_servers(state: State<'_, AppState>) -> AppResult<PublicServerList> {
    if state.environment().settings.offline_mode {
        return Err(AppError::msg("Offline mode is on. Turn it off to see the public servers."));
    }
    let list = servers::fetch_public_servers(servers::MASTER_SERVER_URL)
        .await
        .map_err(|e| AppError::msg(format!("Couldn't get the public server list: {e}")))?;
    tracing::info!("Public server list: {} servers", list.servers.len());
    Ok(list)
}

/// Favorites, servers added by address and recently joined servers.
#[tauri::command]
#[specta::specta]
pub fn saved_servers(state: State<'_, AppState>) -> Vec<SavedServer> {
    store(&state).list()
}

/// Adds a server by address, or edits a saved one.
#[tauri::command]
#[specta::specta]
pub fn save_server(state: State<'_, AppState>, server: ServerInput) -> AppResult<Vec<SavedServer>> {
    Ok(store(&state).save(server)?)
}

#[tauri::command]
#[specta::specta]
pub fn delete_server(state: State<'_, AppState>, id: String) -> AppResult<Vec<SavedServer>> {
    Ok(store(&state).delete(&id)?)
}

#[tauri::command]
#[specta::specta]
pub fn set_server_favorite(state: State<'_, AppState>, id: String, favorite: bool) -> AppResult<Vec<SavedServer>> {
    Ok(store(&state).set_favorite(&id, favorite)?)
}

/// Stars a server from the public list.
#[tauri::command]
#[specta::specta]
pub fn favorite_public_server(state: State<'_, AppState>, name: String, address: String) -> AppResult<Vec<SavedServer>> {
    Ok(store(&state).add_favorite(&name, &address)?)
}

/// Mods the game downloaded for servers (`<data>/ModsByServer/<server>/`).
#[tauri::command]
#[specta::specta]
pub async fn downloaded_server_mods(state: State<'_, AppState>) -> AppResult<Vec<DownloadedServerMod>> {
    let data = state.mod_roots()?.0;
    tauri::async_runtime::spawn_blocking(move || servers::downloaded_server_mods(&data))
        .await
        .map_err(|e| AppError::msg(e.to_string()))
}

/// Starts the game and joins the server. The server is remembered under recent servers.
/// `false` when the user cancelled before the game started.
#[tauri::command]
#[specta::specta]
pub async fn join_server<R: tauri::Runtime>(app: AppHandle<R>, state: State<'_, AppState>, server: JoinServer) -> AppResult<bool> {
    let address = servers::normalize_address(&server.address).ok_or_else(|| AppError::msg("That server has no usable address."))?;
    crate::commands::start_game(&app, &state, crate::commands::LaunchTarget::Server(JoinServer { address, ..server })).await
}
