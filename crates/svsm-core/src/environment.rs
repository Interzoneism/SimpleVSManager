//! One-shot detection of everything the UI shows on the start screen.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::host::HostEnv;
use crate::platform::Os;
use crate::settings::Settings;
use crate::{game_version, legacy_config, paths};

/// How a path was found. Shown in the UI so users can tell guesses from their own choices.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum PathSource {
    /// Chosen by the user in this app.
    UserSetting,
    /// Taken from the WPF app's configuration file.
    LegacyConfig,
    /// `CustomConfigFolder.txt` next to the executable.
    CustomPointer,
    /// Found by searching the usual locations.
    Detected,
    /// Nothing found; this is where it would normally be.
    Default,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DetectedPath {
    pub path: String,
    pub source: PathSource,
    pub exists: bool,
}

impl DetectedPath {
    fn new(path: &Path, source: PathSource) -> Self {
        Self { path: path.display().to_string(), source, exists: path.exists() }
    }
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DetectedEnvironment {
    pub os: Os,
    pub settings: Settings,
    pub manager_dir: DetectedPath,
    pub data_dir: Option<DetectedPath>,
    pub game_dir: Option<DetectedPath>,
    pub flatpak_available: bool,
    pub flatpak: bool,
    pub game_executable: Option<String>,
    pub game_version: Option<String>,
    /// Name of the active profile in the WPF config, if one was found.
    pub legacy_profile: Option<String>,
    /// Non-fatal problems worth showing (unreadable legacy config, stale paths, ...).
    pub warnings: Vec<String>,
}

/// Detects the manager, data and game folders plus the game version.
///
/// Priority for data and game folders: this app's settings, then the WPF app's saved choice
/// (if that folder still exists), then the usual locations.
pub fn detect_environment(host: &HostEnv) -> DetectedEnvironment {
    let (manager_dir, _) = paths::resolve_manager_dir(host);
    let mut warnings = Vec::new();
    let settings = match Settings::load(&manager_dir) {
        Ok(s) => s,
        Err(e) => {
            warnings.push(format!("Could not read the settings file, using defaults: {e}"));
            Settings::default()
        }
    };
    detect_environment_with(host, &settings, warnings)
}

/// Same as [`detect_environment`] with settings already loaded.
pub fn detect_environment_with(host: &HostEnv, settings: &Settings, warnings: Vec<String>) -> DetectedEnvironment {
    let location = crate::launch::flatpak_location(host);
    detect_with_install(host, settings, warnings, location)
}

fn detect_with_install(host: &HostEnv, settings: &Settings, mut warnings: Vec<String>, location: Option<PathBuf>) -> DetectedEnvironment {
    let (manager_dir, manager_kind) = paths::resolve_manager_dir(host);
    let manager_source = match manager_kind {
        paths::ManagerDirKind::Custom => PathSource::CustomPointer,
        paths::ManagerDirKind::Default => PathSource::Default,
    };

    let legacy = match legacy_config::load(&manager_dir) {
        Ok(l) => l,
        Err(e) => {
            warnings.push(format!("Could not read your old settings: {e}"));
            None
        }
    };
    // 2.x folders only stand in for the profile that was active in 2.x.
    let legacy_folders = legacy.as_ref().filter(|l| l.active_profile.eq_ignore_ascii_case(&settings.active_profile));

    // Data folder.
    let user_data = settings.data_dir();
    let legacy_data = legacy_folders.and_then(|l| l.data_directory.clone());
    let mut data_dir = if let Some(p) = user_data.as_ref().filter(|p| p.is_dir()) {
        Some(DetectedPath::new(p, PathSource::UserSetting))
    } else {
        if let Some(p) = &user_data {
            warnings.push(format!("The data folder you chose no longer exists: {}", p.display()));
        }
        match legacy_data {
        Some(p) if p.is_dir() => Some(DetectedPath::new(&p, PathSource::LegacyConfig)),
        other => {
            if let Some(p) = other {
                warnings.push(format!(
                    "The data folder from your old settings no longer exists: {}",
                    p.display()
                ));
            }
            paths::resolve_data_dir(host).map(|(p, found)| {
                DetectedPath::new(&p, if found { PathSource::Detected } else { PathSource::Default })
            })
        }
    }
    };

    // Game folder.
    let user_game = settings.game_dir();
    let user_game_found = user_game.as_ref().and_then(|p| paths::find_game_executable(host.os, p).map(|e| (p.clone(), e)));
    if let (Some(p), None) = (&user_game, &user_game_found) {
        warnings.push(format!("No Vintage Story executable in the game folder you chose: {}", p.display()));
    }
    let legacy_game = legacy_folders.and_then(|l| l.game_directory.clone());
    let (game_dir, game_executable): (Option<DetectedPath>, Option<PathBuf>) = if let Some((dir, exe)) = user_game_found {
        (Some(DetectedPath::new(&dir, PathSource::UserSetting)), Some(exe))
    } else {
        match legacy_game.as_ref().and_then(|p| paths::find_game_executable(host.os, p).map(|e| (p, e))) {
            Some((dir, exe)) => (Some(DetectedPath::new(dir, PathSource::LegacyConfig)), Some(exe)),
            None => {
                if let Some(p) = &legacy_game {
                    warnings.push(format!(
                        "No Vintage Story executable in the game folder from your old settings: {}",
                        p.display()
                    ));
                }
                match paths::resolve_game_dir(host) {
                    Some((dir, exe)) => (Some(DetectedPath::new(&dir, PathSource::Detected)), Some(exe)),
                    None => (None, None),
                }
            }
        }
    };

    // A manually selected deployment is only useful for reading metadata.
    // Its executable depends on libraries mounted by flatpak run.
    let packaged = host.os == Os::Linux && (user_game.as_deref().is_some_and(crate::launch::is_flatpak_path)
        || game_dir.as_ref().is_some_and(|g| crate::launch::is_flatpak_path(Path::new(&g.path))));
    let flatpak = host.os == Os::Linux && (settings.use_flatpak || packaged || (game_executable.is_none() && location.is_some()));
    let (game_dir, game_executable) = if flatpak {
        if location.is_none() {
            warnings.push("Vintage Story Flatpak is unavailable. Install it or choose a native game folder.".into());
        }
        // Never fall back to another profile if a custom Flatpak folder was disconnected.
        if let Some(p) = user_data.as_ref() {
            data_dir = Some(DetectedPath::new(p, PathSource::UserSetting));
        } else if !data_dir.as_ref().is_some_and(|d| d.source == PathSource::LegacyConfig) {
            data_dir = host.home.as_ref().map(|home| {
                let p = home.join(".var/app").join(crate::launch::FLATPAK_ID).join("config/VintagestoryData");
                DetectedPath::new(&p, if p.exists() { PathSource::Detected } else { PathSource::Default })
            });
        }
        let dir = location.as_ref().map(|p| p.join("files/extra/vintagestory")).filter(|p| p.is_dir());
        (dir.map(|p| DetectedPath::new(&p, PathSource::Detected)), None)
    } else {
        (game_dir, game_executable)
    };

    let game_version = game_dir
        .as_ref()
        .and_then(|g| game_version::detect_game_version(Path::new(&g.path)));

    DetectedEnvironment {
        os: host.os,
        flatpak_available: location.is_some(),
        flatpak,
        settings: {
            let mut s = settings.clone();
            if let Some(l) = &legacy {
                s.import_legacy(&l.preferences);
                s.import_legacy_m5(&l.preferences);
                s.import_legacy_shortcut(&l.active_profile, l.custom_shortcut_path.as_deref());
            }
            s
        },
        manager_dir: DetectedPath::new(&manager_dir, manager_source),
        data_dir,
        game_dir,
        game_executable: game_executable.map(|e| e.display().to_string()),
        game_version,
        legacy_profile: legacy.map(|l| l.active_profile),
        warnings,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::tests::fake_host;

    #[test]
    fn flatpak_uses_private_data_or_the_chosen_profile() {
        let t = tempfile::tempdir().unwrap();
        let host = fake_host(t.path(), Os::Linux);
        let location = Some(t.path().join("deployment"));
        let mut settings = Settings::default();
        let env = detect_with_install(&host, &settings, vec![], location.clone());
        assert!(env.flatpak && env.flatpak_available && env.game_executable.is_none());
        assert!(Path::new(&env.data_dir.unwrap().path).ends_with(".var/app/at.vintagestory.VintageStory/config/VintagestoryData"));
        settings.use_flatpak = true;
        settings.data_directory = Some(t.path().display().to_string());
        settings.switch_profile("Other").unwrap();
        assert!(!settings.use_flatpak);
        settings.switch_profile("Default").unwrap();
        assert!(settings.use_flatpak);
        let env = detect_with_install(&host, &settings, vec![], location.clone());
        assert_eq!(env.data_dir.unwrap().path, t.path().display().to_string());
        settings.data_directory = Some(t.path().join("offline").display().to_string());
        let missing = detect_with_install(&host, &settings, vec![], location);
        let missing = missing.data_dir.unwrap();
        assert_eq!(missing.source, PathSource::UserSetting);
        assert!(!missing.exists);
        let env = detect_with_install(&host, &settings, vec![], None);
        assert!(env.flatpak && !env.flatpak_available && env.game_executable.is_none());
    }

    #[test]
    fn empty_machine() {
        let t = tempfile::tempdir().unwrap();
        let host = fake_host(t.path(), Os::Linux);
        let env = detect_environment(&host);
        assert_eq!(env.manager_dir.source, PathSource::Default);
        assert_eq!(env.data_dir.as_ref().unwrap().source, PathSource::Default);
        assert!(!env.data_dir.as_ref().unwrap().exists);
        assert!(env.game_dir.is_none());
        assert!(env.game_version.is_none());
        assert!(env.warnings.is_empty());
    }

    #[test]
    fn legacy_config_wins_when_valid() {
        let t = tempfile::tempdir().unwrap();
        let host = fake_host(t.path(), Os::Linux);
        let manager = paths::default_manager_dir(&host);
        let data = t.path().join("elsewhere/data");
        let game = t.path().join("elsewhere/game");
        std::fs::create_dir_all(&manager).unwrap();
        std::fs::create_dir_all(&data).unwrap();
        std::fs::create_dir_all(&game).unwrap();
        std::fs::write(game.join("Vintagestory"), b"").unwrap();
        let cfg = serde_json::json!({
            "activeGameProfile": "Default",
            "gameProfiles": { "Default": { "dataDirectory": data, "gameDirectory": game } }
        });
        std::fs::write(manager.join(legacy_config::CONFIGURATION_FILE_NAME), cfg.to_string()).unwrap();

        let env = detect_environment(&host);
        assert_eq!(env.data_dir.unwrap().source, PathSource::LegacyConfig);
        assert_eq!(env.game_dir.unwrap().source, PathSource::LegacyConfig);
        assert_eq!(env.legacy_profile.as_deref(), Some("Default"));
    }

    #[test]
    fn user_setting_beats_legacy() {
        let t = tempfile::tempdir().unwrap();
        let host = fake_host(t.path(), Os::Linux);
        let manager = paths::default_manager_dir(&host);
        let mine = t.path().join("mine");
        let theirs = t.path().join("theirs");
        for d in [&manager, &mine, &theirs] {
            std::fs::create_dir_all(d).unwrap();
        }
        std::fs::write(mine.join("Vintagestory"), b"").unwrap();
        std::fs::write(
            manager.join(legacy_config::CONFIGURATION_FILE_NAME),
            serde_json::json!({ "dataDirectory": theirs, "gameDirectory": theirs }).to_string(),
        )
        .unwrap();
        let settings = Settings {
            data_directory: Some(mine.display().to_string()),
            game_directory: Some(mine.display().to_string()),
            ..Default::default()
        };
        settings.save(&manager).unwrap();

        let env = detect_environment(&host);
        assert_eq!(env.data_dir.unwrap().source, PathSource::UserSetting);
        assert_eq!(env.game_dir.unwrap().source, PathSource::UserSetting);
        // The 2.x preferences were imported (in memory) alongside.
        assert_eq!(env.settings, Settings { legacy_preferences_imported: true, legacy_m5_imported: true, legacy_shortcut_imported: true, ..settings });
    }

    #[test]
    fn stale_legacy_paths_warn_and_fall_back() {
        let t = tempfile::tempdir().unwrap();
        let host = fake_host(t.path(), Os::Linux);
        let manager = paths::default_manager_dir(&host);
        std::fs::create_dir_all(&manager).unwrap();
        std::fs::write(
            manager.join(legacy_config::CONFIGURATION_FILE_NAME),
            r#"{ "dataDirectory": "/gone/data", "gameDirectory": "/gone/game" }"#,
        )
        .unwrap();
        let env = detect_environment(&host);
        assert_eq!(env.warnings.len(), 2);
        assert_eq!(env.data_dir.unwrap().source, PathSource::Default);
    }
}
