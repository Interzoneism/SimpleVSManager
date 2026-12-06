use serde::Serialize;

/// Installed mods or clientsettings.json changed on disk; the UI should refetch the mod list.
#[derive(Debug, Clone, Serialize, specta::Type, tauri_specta::Event)]
pub struct ModsChanged;

/// Progress of one mod during `update_mods` / `install_mod`. `key` is the installed mod key,
/// or `install:<mod id>` for fresh installs.
#[derive(Debug, Clone, Serialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub key: String,
    pub stage: crate::moddb_commands::UpdateStage,
    pub percent: Option<f64>,
    pub message: Option<String>,
}

/// Progress of `apply_modlist`: step `step` of `total`, with a short label.
#[derive(Debug, Clone, Serialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct ModlistProgress {
    pub step: u32,
    pub total: u32,
    pub label: String,
}

/// Progress of a data folder backup or restore.
#[derive(Debug, Clone, Serialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct BackupProgress {
    pub percent: f64,
    pub label: String,
}

/// Progress of downloading and unpacking a game version for a new profile.
#[derive(Debug, Clone, Serialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct GameInstallProgress {
    /// `None` while unpacking (no percentage).
    pub percent: Option<f64>,
    pub label: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum LaunchStage {
    /// Getting ready; `step` of `total` is running.
    Running,
    /// The game was started.
    Started,
    /// Stopped by the user before the game was started; nothing was left half done.
    Cancelled,
    /// Something went wrong (the error is returned by the command too).
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum LaunchStep {
    CheckingMods,
    /// Data folder backup ("Back up before every launch"); its percent comes as `BackupProgress`.
    DataBackup,
    WorldBackup,
    Starting,
}

/// What a game launch is doing, for the launch dialog.
#[derive(Debug, Clone, Serialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct LaunchProgress {
    pub stage: LaunchStage,
    pub step_kind: LaunchStep,
    pub step: u32,
    pub total: u32,
    pub label: String,
    /// The world being started, if any.
    pub world: Option<String>,
    /// The multiplayer server being joined, if any.
    pub server: Option<String>,
    pub percent: Option<f64>,
    /// Cancelling is still possible (until the game itself is started).
    pub can_cancel: bool,
}
