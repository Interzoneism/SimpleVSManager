//! Worlds (save games): which modlist a world is linked to, the mods it was played with on its
//! last launches, and rolling copies of the world file taken before each launch.
//!
//! ```text
//! <manager folder>/World Backups/
//!   <world name>-<hash>/              one folder per save file (hash of its full path)
//!     world.json                      link, last launches, backups
//!     2026-11-29 09.15.02.vcdbs       copy taken before a launch (newest 5 kept)
//!     before-restore.vcdbs            the world as it was before the last restore
//!   pending-launch.json               mods of the last launch that didn't pick a world
//! ```
//!
//! A launch from the Worlds page knows its world: it is backed up and recorded right away. A
//! launch without a world (the header button) only remembers its mods; a world whose file
//! changed after that launch gets it as a launch when the page next looks.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::{CoreError, CoreResult};
use crate::modlists::apply::versions_match;
use crate::modlists::Modlist;
use crate::mods::{is_base_game_mod, InstalledMod};

pub const WORLD_BACKUPS_DIR: &str = "World Backups";
pub const SAVES_DIR: &str = "Saves";
pub const SAVE_EXTENSION: &str = "vcdbs";
/// Launches remembered per world.
pub const MAX_LAUNCHES: usize = 5;
/// Copies of each world kept.
pub const MAX_BACKUPS: usize = 5;
const RECORD: &str = "world.json";
const PENDING: &str = "pending-launch.json";
const BEFORE_RESTORE: &str = "before-restore.vcdbs";

fn io(path: &Path, e: impl std::fmt::Display) -> CoreError {
    CoreError::io(path, std::io::Error::other(e.to_string()))
}

fn now_ms() -> f64 {
    chrono::Utc::now().timestamp_millis() as f64
}

fn modified_ms(meta: &std::fs::Metadata) -> Option<f64> {
    let t = meta.modified().ok()?;
    Some(t.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as f64)
}

/// One mod as it was switched on for a launch.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LaunchMod {
    pub mod_id: String,
    pub name: String,
    pub version: Option<String>,
}

/// The switched on mods (no base game mods, one per id), sorted by name.
pub fn active_mods(installed: &[InstalledMod]) -> Vec<LaunchMod> {
    let mut out: Vec<LaunchMod> = Vec::new();
    for m in installed.iter().filter(|m| m.is_active) {
        let id = m.mod_id.trim();
        if id.is_empty() || is_base_game_mod(id) || out.iter().any(|o| o.mod_id.eq_ignore_ascii_case(id)) {
            continue;
        }
        let name = if m.name.trim().is_empty() { id.to_string() } else { m.name.trim().to_string() };
        out.push(LaunchMod { mod_id: id.to_string(), name, version: m.version.clone() });
    }
    out.sort_by_key(|m| m.name.to_lowercase());
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum LaunchSource {
    /// Started from the Worlds page, straight into this world.
    Worlds,
    /// Started with the header button; the world was opened from the game's own menu.
    Game,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum MatchStatus {
    /// Same mods and versions.
    Exact,
    /// Same mods, some at older versions than the modlist has.
    OlderVersions,
    /// Same mods, some at newer versions than the modlist has.
    NewerVersions,
    /// Same mods, some older and some newer.
    MixedVersions,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct VersionDifference {
    pub mod_id: String,
    pub name: String,
    /// Version the world was played with.
    pub used: String,
    /// Version in the modlist.
    pub listed: String,
    /// `used` is older than `listed`.
    pub older: bool,
}

/// The saved modlist a launch's mods correspond to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ModlistMatch {
    pub modlist_id: String,
    pub name: String,
    pub status: MatchStatus,
    pub differences: Vec<VersionDifference>,
}

/// A modlist to match launches against.
pub struct MatchCandidate<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub modlist: &'a Modlist,
}

/// Finds the modlist with exactly the same mods as `mods` (the switched on ones, base game
/// mods aside). Versions may differ: those are listed, and an exact match wins over one with
/// differences (then the fewest differences, then `prefer`, e.g. the world's linked modlist).
pub fn match_modlist(mods: &[LaunchMod], candidates: &[MatchCandidate], prefer: Option<&str>) -> Option<ModlistMatch> {
    if mods.is_empty() {
        return None;
    }
    let mut ids: Vec<String> = mods.iter().map(|m| m.mod_id.to_ascii_lowercase()).collect();
    ids.sort();
    let mut best: Option<(usize, bool, ModlistMatch)> = None;
    for c in candidates {
        let entries: Vec<_> = c
            .modlist
            .entries()
            .into_iter()
            .filter(|e| e.is_active != Some(false))
            .filter(|e| e.id().is_some_and(|id| !is_base_game_mod(id) && !["game", "creative", "survival"].iter().any(|g| g.eq_ignore_ascii_case(id))))
            .collect();
        let mut listed: Vec<String> = entries.iter().filter_map(|e| e.id()).map(str::to_ascii_lowercase).collect();
        listed.sort();
        if listed != ids {
            continue;
        }
        let mut differences = Vec::new();
        for e in &entries {
            let (Some(id), Some(want)) = (e.id(), e.version()) else { continue };
            let Some(m) = mods.iter().find(|m| m.mod_id.eq_ignore_ascii_case(id)) else { continue };
            let Some(used) = m.version.as_deref() else { continue };
            if versions_match(used, want) {
                continue;
            }
            differences.push(VersionDifference {
                mod_id: m.mod_id.clone(),
                name: m.name.clone(),
                used: used.to_string(),
                listed: want.to_string(),
                older: crate::version::is_candidate_newer(Some(want), Some(used)),
            });
        }
        let older = differences.iter().filter(|d| d.older).count();
        let status = match (differences.is_empty(), older, differences.len() - older) {
            (true, _, _) => MatchStatus::Exact,
            (false, _, 0) => MatchStatus::OlderVersions,
            (false, 0, _) => MatchStatus::NewerVersions,
            _ => MatchStatus::MixedVersions,
        };
        let preferred = prefer.is_some_and(|p| p == c.id);
        let found = ModlistMatch { modlist_id: c.id.to_string(), name: c.name.to_string(), status, differences };
        let better = match &best {
            None => true,
            Some((n, was_preferred, _)) => found.differences.len() < *n || (found.differences.len() == *n && preferred && !was_preferred),
        };
        if better {
            best = Some((found.differences.len(), preferred, found));
        }
    }
    best.map(|(_, _, m)| m)
}

/// One launch of a world.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct WorldLaunch {
    pub at_ms: f64,
    pub source: LaunchSource,
    pub game_version: Option<String>,
    /// The modlist linked to the world when it was launched.
    #[serde(default)]
    pub linked_modlist: Option<String>,
    pub mods: Vec<LaunchMod>,
    /// File name of the copy taken before this launch.
    #[serde(default)]
    pub backup: Option<String>,
    /// The saved modlist these mods correspond to (worked out when listed, never stored).
    #[serde(default)]
    pub matched: Option<ModlistMatch>,
}

/// A copy of the world file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct WorldBackup {
    pub file: String,
    pub created_ms: f64,
    pub size_bytes: f64,
    /// Last modified time of the world file when it was copied (to skip identical copies).
    pub source_modified_ms: Option<f64>,
}

/// What `world.json` holds.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WorldRecord {
    pub save_path: String,
    pub linked_modlist: Option<String>,
    /// Newest first.
    pub launches: Vec<WorldLaunch>,
    /// Newest first.
    pub backups: Vec<WorldBackup>,
}

/// A save file with what the manager knows about it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct WorldSummary {
    /// Folder name under `World Backups`; also the id the UI passes back.
    pub id: String,
    pub name: String,
    pub file_name: String,
    pub path: String,
    pub size_bytes: f64,
    pub modified_ms: Option<f64>,
    pub linked_modlist: Option<String>,
    /// Newest first, at most 5.
    pub launches: Vec<WorldLaunch>,
    /// Newest first, at most 5.
    pub backups: Vec<WorldBackup>,
    /// Size of all copies of this world.
    pub backups_bytes: f64,
    /// A copy from before the last restore exists.
    pub has_before_restore: bool,
}

/// The mods of a launch that didn't pick a world.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingLaunch {
    pub at_ms: f64,
    pub game_version: Option<String>,
    pub mods: Vec<LaunchMod>,
}

/// `*.vcdbs` files in `<data>/Saves`, newest first.
pub fn list_saves(data_dir: &Path) -> Vec<PathBuf> {
    let dir = data_dir.join(SAVES_DIR);
    let Ok(rd) = std::fs::read_dir(&dir) else { return Vec::new() };
    let mut out: Vec<(Option<f64>, PathBuf)> = rd
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case(SAVE_EXTENSION)))
        .map(|p| (std::fs::metadata(&p).ok().and_then(|m| modified_ms(&m)), p))
        .collect();
    out.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    out.into_iter().map(|(_, p)| p).collect()
}

/// Folder name for a save: a readable part plus a hash of the full path, so worlds with the
/// same name in different data folders (profiles) stay apart.
pub fn world_id(save: &Path) -> String {
    let stem = save.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let readable: String = stem
        .chars()
        .map(|c| if c.is_alphanumeric() || c == ' ' || c == '-' || c == '_' { c } else { '_' })
        .take(40)
        .collect();
    let readable = readable.trim();
    let mut h = Sha256::new();
    h.update(save.to_string_lossy().replace('\\', "/").to_lowercase().as_bytes());
    let hash: String = h.finalize().iter().take(4).map(|b| format!("{b:02x}")).collect();
    if readable.is_empty() { hash } else { format!("{readable}-{hash}") }
}

pub struct WorldStore {
    root: PathBuf,
}

impl WorldStore {
    pub fn new(manager_dir: &Path) -> Self {
        Self { root: manager_dir.join(WORLD_BACKUPS_DIR) }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn folder(&self, save: &Path) -> PathBuf {
        self.root.join(world_id(save))
    }

    pub fn load(&self, save: &Path) -> WorldRecord {
        let file = self.folder(save).join(RECORD);
        let mut record: WorldRecord = std::fs::read(&file)
            .ok()
            .and_then(|b| match serde_json::from_slice(&b) {
                Ok(r) => Some(r),
                Err(e) => {
                    tracing::warn!("Could not read {}: {e}", file.display());
                    None
                }
            })
            .unwrap_or_default();
        record.save_path = save.display().to_string();
        record
    }

    pub fn save(&self, save: &Path, record: &WorldRecord) -> CoreResult<()> {
        let dir = self.folder(save);
        std::fs::create_dir_all(&dir).map_err(|e| CoreError::io(&dir, e))?;
        let mut record = record.clone();
        record.save_path = save.display().to_string();
        for l in &mut record.launches {
            l.matched = None;
        }
        let json = serde_json::to_vec_pretty(&record).map_err(|e| io(&dir, e))?;
        let tmp = dir.join(format!("{RECORD}.tmp"));
        crate::fsutil::write_synced(&tmp, &json)?;
        crate::fsutil::rename_with_retry(&tmp, &dir.join(RECORD))
    }

    /// Links a modlist to the world (`None` unlinks).
    pub fn link(&self, save: &Path, modlist: Option<String>) -> CoreResult<()> {
        let mut r = self.load(save);
        r.linked_modlist = modlist;
        self.save(save, &r)
    }

    /// Copies the world file before a launch and keeps the newest 5 copies. When the world
    /// hasn't changed since the newest copy, that copy is reused instead of making another.
    pub fn backup(&self, save: &Path) -> CoreResult<WorldBackup> {
        self.backup_with(save, &mut |_, _| {}, &|| false)
    }

    /// [`Self::backup`] that reports `(copied, total)` bytes and stops when `cancelled` says so
    /// (the partial copy is removed and the error message is [`CANCELLED`]).
    pub fn backup_with(&self, save: &Path, progress: &mut dyn FnMut(u64, u64), cancelled: &dyn Fn() -> bool) -> CoreResult<WorldBackup> {
        let meta = std::fs::metadata(save).map_err(|e| CoreError::io(save, e))?;
        let source_modified = modified_ms(&meta);
        let mut r = self.load(save);
        let dir = self.folder(save);
        if let Some(newest) = r.backups.first() {
            if newest.size_bytes == meta.len() as f64 && newest.source_modified_ms.is_some() && newest.source_modified_ms == source_modified && dir.join(&newest.file).is_file() {
                return Ok(newest.clone());
            }
        }
        std::fs::create_dir_all(&dir).map_err(|e| CoreError::io(&dir, e))?;
        let stamp = chrono::Local::now().format("%Y-%m-%d %H.%M.%S").to_string();
        let mut file = format!("{stamp}.{SAVE_EXTENSION}");
        let mut n = 2;
        while dir.join(&file).exists() {
            file = format!("{stamp} ({n}).{SAVE_EXTENSION}");
            n += 1;
        }
        let tmp = dir.join(format!("{file}.partial"));
        if let Err(e) = copy_with_progress(save, &tmp, meta.len(), progress, cancelled) {
            let _ = std::fs::remove_file(&tmp);
            return Err(e);
        }
        crate::fsutil::rename_with_retry(&tmp, &dir.join(&file))?;
        let entry = WorldBackup { file, created_ms: now_ms(), size_bytes: meta.len() as f64, source_modified_ms: source_modified };
        r.backups.insert(0, entry.clone());
        for old in r.backups.split_off(MAX_BACKUPS.min(r.backups.len())) {
            if let Err(e) = std::fs::remove_file(dir.join(&old.file)) {
                if e.kind() != std::io::ErrorKind::NotFound {
                    tracing::warn!("Could not delete the old world copy {}: {e}", dir.join(&old.file).display());
                }
            }
        }
        self.save(save, &r)?;
        Ok(entry)
    }

    /// Remembers a launch (newest 5 kept).
    pub fn record_launch(&self, save: &Path, launch: WorldLaunch) -> CoreResult<()> {
        let mut r = self.load(save);
        r.launches.insert(0, launch);
        r.launches.sort_by(|a, b| b.at_ms.partial_cmp(&a.at_ms).unwrap_or(std::cmp::Ordering::Equal));
        r.launches.truncate(MAX_LAUNCHES);
        self.save(save, &r)
    }

    pub fn set_pending(&self, pending: &PendingLaunch) -> CoreResult<()> {
        std::fs::create_dir_all(&self.root).map_err(|e| CoreError::io(&self.root, e))?;
        let json = serde_json::to_vec_pretty(pending).map_err(|e| io(&self.root, e))?;
        crate::fsutil::write_synced(&self.root.join(PENDING), &json)
    }

    pub fn pending(&self) -> Option<PendingLaunch> {
        serde_json::from_slice(&std::fs::read(self.root.join(PENDING)).ok()?).ok()
    }

    /// Gives the pending launch to each world whose file changed after it (and that has no
    /// launch since). Returns how many worlds got it.
    pub fn absorb_pending(&self, saves: &[PathBuf]) -> u32 {
        let Some(p) = self.pending() else { return 0 };
        let mut n = 0;
        for save in saves {
            let Some(changed) = std::fs::metadata(save).ok().and_then(|m| modified_ms(&m)) else { continue };
            if changed <= p.at_ms {
                continue;
            }
            let r = self.load(save);
            if r.launches.iter().any(|l| l.at_ms >= p.at_ms) {
                continue;
            }
            let launch = WorldLaunch {
                at_ms: p.at_ms,
                source: LaunchSource::Game,
                game_version: p.game_version.clone(),
                linked_modlist: r.linked_modlist.clone(),
                mods: p.mods.clone(),
                backup: None,
                matched: None,
            };
            match self.record_launch(save, launch) {
                Ok(()) => n += 1,
                Err(e) => tracing::warn!("Could not record a launch for {}: {e}", save.display()),
            }
        }
        n
    }

    pub fn summary(&self, save: &Path) -> WorldSummary {
        let meta = std::fs::metadata(save).ok();
        let r = self.load(save);
        let dir = self.folder(save);
        let backups: Vec<WorldBackup> = r.backups.into_iter().filter(|b| dir.join(&b.file).is_file()).collect();
        let before_restore = dir.join(BEFORE_RESTORE);
        let backups_bytes = backups.iter().map(|b| b.size_bytes).sum::<f64>()
            + std::fs::metadata(&before_restore).map(|m| m.len() as f64).unwrap_or(0.0);
        WorldSummary {
            id: world_id(save),
            name: save.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default(),
            file_name: save.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default(),
            path: save.display().to_string(),
            size_bytes: meta.as_ref().map(|m| m.len() as f64).unwrap_or(0.0),
            modified_ms: meta.as_ref().and_then(modified_ms),
            linked_modlist: r.linked_modlist,
            launches: r.launches,
            backups,
            backups_bytes,
            has_before_restore: before_restore.is_file(),
        }
    }

    /// Puts a copy back in place of the world. The world as it is now is kept as
    /// `before-restore.vcdbs` (replacing an older one), so a restore can be undone.
    pub fn restore(&self, save: &Path, file: &str) -> CoreResult<()> {
        let dir = self.folder(save);
        let source = if file == BEFORE_RESTORE {
            dir.join(BEFORE_RESTORE)
        } else {
            let r = self.load(save);
            let b = r.backups.iter().find(|b| b.file == file).ok_or_else(|| io(save, "That copy of the world no longer exists."))?;
            dir.join(&b.file)
        };
        if !source.is_file() {
            return Err(io(&source, "That copy of the world no longer exists."));
        }
        let tmp = save.with_extension(format!("{SAVE_EXTENSION}.svsm-restore"));
        std::fs::copy(&source, &tmp).map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            CoreError::io(&source, e)
        })?;
        if save.is_file() {
            let keep = dir.join(BEFORE_RESTORE);
            let keep_tmp = dir.join(format!("{BEFORE_RESTORE}.partial"));
            if let Err(e) = std::fs::copy(save, &keep_tmp).and_then(|_| std::fs::rename(&keep_tmp, &keep)) {
                let _ = std::fs::remove_file(&tmp);
                let _ = std::fs::remove_file(&keep_tmp);
                return Err(io(save, format!("Couldn't keep a copy of the current world, so nothing was restored: {e}")));
            }
        }
        crate::fsutil::rename_with_retry(&tmp, save)
    }

    /// Deletes one copy of a world.
    pub fn delete_backup(&self, save: &Path, file: &str) -> CoreResult<()> {
        let dir = self.folder(save);
        let mut r = self.load(save);
        if file == BEFORE_RESTORE {
            return std::fs::remove_file(dir.join(BEFORE_RESTORE)).map_err(|e| CoreError::io(&dir, e));
        }
        let Some(pos) = r.backups.iter().position(|b| b.file == file) else { return Ok(()) };
        let b = r.backups.remove(pos);
        match std::fs::remove_file(dir.join(&b.file)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(CoreError::io(dir.join(&b.file), e)),
        }
        for l in &mut r.launches {
            if l.backup.as_deref() == Some(file) {
                l.backup = None;
            }
        }
        self.save(save, &r)
    }
}

/// Error message of a copy stopped by its `cancelled` check.
pub const CANCELLED: &str = "Cancelled.";

/// Copies in 4 MB chunks, reporting progress and checking `cancelled` between chunks.
fn copy_with_progress(from: &Path, to: &Path, total: u64, progress: &mut dyn FnMut(u64, u64), cancelled: &dyn Fn() -> bool) -> CoreResult<()> {
    use std::io::{Read, Write};
    let mut src = std::fs::File::open(from).map_err(|e| CoreError::io(from, e))?;
    let mut dst = std::fs::File::create(to).map_err(|e| CoreError::io(to, e))?;
    let mut buf = vec![0u8; 4 * 1024 * 1024];
    let mut done = 0u64;
    progress(0, total);
    loop {
        if cancelled() {
            return Err(io(to, CANCELLED));
        }
        let n = src.read(&mut buf).map_err(|e| CoreError::io(from, e))?;
        if n == 0 {
            break;
        }
        dst.write_all(&buf[..n]).map_err(|e| CoreError::io(to, e))?;
        done += n as u64;
        progress(done, total.max(done));
    }
    dst.sync_all().map_err(|e| CoreError::io(to, e))?;
    if let Ok(modified) = std::fs::metadata(from).and_then(|m| m.modified()) {
        let _ = dst.set_modified(modified);
    }
    Ok(())
}

/// Name of the copy kept by a restore (it can be restored like any other copy).
pub fn before_restore_file() -> &'static str {
    BEFORE_RESTORE
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modlists::ModlistMod;

    fn lm(id: &str, v: &str) -> LaunchMod {
        LaunchMod { mod_id: id.into(), name: id.into(), version: Some(v.into()) }
    }

    fn list(mods: &[(&str, &str)]) -> Modlist {
        Modlist {
            mods: Some(mods.iter().map(|(id, v)| ModlistMod { mod_id: Some((*id).into()), version: Some((*v).into()), ..Default::default() }).collect()),
            ..Default::default()
        }
    }

    #[test]
    fn matches_modlists_with_older_versions() {
        let a = list(&[("carryon", "1.2.0"), ("primitivesurvival", "3.5.0")]);
        let b = list(&[("carryon", "1.2.0")]);
        let cands = [MatchCandidate { id: "A.json", name: "A", modlist: &a }, MatchCandidate { id: "B.json", name: "B", modlist: &b }];

        let exact = match_modlist(&[lm("CarryOn", "1.2.0"), lm("primitivesurvival", "3.5.0")], &cands, None).unwrap();
        assert_eq!((exact.modlist_id.as_str(), exact.status), ("A.json", MatchStatus::Exact));

        let older = match_modlist(&[lm("carryon", "1.1.0"), lm("primitivesurvival", "3.5.0")], &cands, None).unwrap();
        assert_eq!(older.status, MatchStatus::OlderVersions);
        assert_eq!(older.differences.len(), 1);
        assert!(older.differences[0].older && older.differences[0].used == "1.1.0" && older.differences[0].listed == "1.2.0");

        let mixed = match_modlist(&[lm("carryon", "1.1.0"), lm("primitivesurvival", "3.6.0")], &cands, None).unwrap();
        assert_eq!(mixed.status, MatchStatus::MixedVersions);
        assert_eq!(match_modlist(&[lm("carryon", "1.3.0")], &cands, None).unwrap().status, MatchStatus::NewerVersions);

        assert!(match_modlist(&[lm("carryon", "1.2.0"), lm("other", "1.0.0")], &cands, None).is_none(), "different mods don't match");
        assert!(match_modlist(&[], &cands, None).is_none());
    }

    #[test]
    fn exact_match_wins_then_the_linked_list() {
        let old = list(&[("carryon", "1.0.0")]);
        let new = list(&[("carryon", "1.2.0")]);
        let same = list(&[("carryon", "1.0.0")]);
        let cands = [
            MatchCandidate { id: "new", name: "New", modlist: &new },
            MatchCandidate { id: "old", name: "Old", modlist: &old },
            MatchCandidate { id: "same", name: "Same", modlist: &same },
        ];
        assert_eq!(match_modlist(&[lm("carryon", "1.0.0")], &cands, None).unwrap().modlist_id, "old");
        assert_eq!(match_modlist(&[lm("carryon", "1.0.0")], &cands, Some("same")).unwrap().modlist_id, "same");
    }

    #[test]
    fn disabled_and_base_game_entries_are_ignored() {
        let mut l = list(&[("carryon", "1.0.0"), ("VSSurvivalMod", "1.21.0"), ("off", "1.0.0")]);
        l.mods.as_mut().unwrap()[2].is_active = Some(false);
        let cands = [MatchCandidate { id: "l", name: "L", modlist: &l }];
        assert_eq!(match_modlist(&[lm("carryon", "1.0.0")], &cands, None).unwrap().status, MatchStatus::Exact);
    }

    fn setup() -> (tempfile::TempDir, WorldStore, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let saves = t.path().join("data").join(SAVES_DIR);
        std::fs::create_dir_all(&saves).unwrap();
        let save = saves.join("My World.vcdbs");
        std::fs::write(&save, b"v1").unwrap();
        let store = WorldStore::new(&t.path().join("manager"));
        (t, store, save)
    }

    fn touch(path: &Path, bytes: &[u8], age_secs: u64) {
        std::fs::write(path, bytes).unwrap();
        let t = std::time::SystemTime::now() - std::time::Duration::from_secs(age_secs);
        std::fs::File::options().write(true).open(path).unwrap().set_modified(t).unwrap();
    }

    #[test]
    fn keeps_five_backups_and_skips_unchanged_worlds() {
        let (_t, store, save) = setup();
        let first = store.backup(&save).unwrap();
        assert_eq!(store.backup(&save).unwrap(), first, "unchanged world reuses the copy");
        for i in 0..7u64 {
            touch(&save, format!("version {i}").as_bytes(), 100 - i);
            store.backup(&save).unwrap();
        }
        let s = store.summary(&save);
        assert_eq!(s.backups.len(), MAX_BACKUPS);
        let files = std::fs::read_dir(store.folder(&save)).unwrap().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "vcdbs")).count();
        assert_eq!(files, MAX_BACKUPS, "old copies are deleted");
        assert_eq!(std::fs::read(store.folder(&save).join(&s.backups[0].file)).unwrap(), b"version 6");
    }

    #[test]
    fn cancelled_backup_leaves_nothing_behind() {
        let (_t, store, save) = setup();
        let err = store.backup_with(&save, &mut |_, _| {}, &|| true).unwrap_err();
        assert!(err.to_string().contains(CANCELLED));
        assert!(store.summary(&save).backups.is_empty());
        let leftovers = std::fs::read_dir(store.folder(&save)).map(|rd| rd.flatten().filter(|e| e.file_name().to_string_lossy().ends_with(".partial")).count()).unwrap_or(0);
        assert_eq!(leftovers, 0);
        let mut seen = Vec::new();
        store.backup_with(&save, &mut |d, t| seen.push((d, t)), &|| false).unwrap();
        assert_eq!(seen.last(), Some(&(2, 2)));
    }

    #[test]
    fn records_five_launches_and_links() {
        let (_t, store, save) = setup();
        store.link(&save, Some("Main.json".into())).unwrap();
        for i in 0..7 {
            store
                .record_launch(&save, WorldLaunch { at_ms: i as f64, source: LaunchSource::Worlds, game_version: None, linked_modlist: None, mods: vec![lm("a", "1")], backup: None, matched: None })
                .unwrap();
        }
        let s = store.summary(&save);
        assert_eq!(s.linked_modlist.as_deref(), Some("Main.json"));
        assert_eq!(s.launches.len(), MAX_LAUNCHES);
        assert_eq!(s.launches[0].at_ms, 6.0, "newest first");
        assert_eq!(s.name, "My World");
        assert_eq!(list_saves(save.parent().unwrap().parent().unwrap()), vec![save.clone()]);
    }

    #[test]
    fn pending_launch_goes_to_worlds_that_changed() {
        let (_t, store, save) = setup();
        let other = save.with_file_name("Other.vcdbs");
        touch(&other, b"x", 3600);
        touch(&save, b"y", 3600);
        let at = now_ms() - 60_000.0;
        store.set_pending(&PendingLaunch { at_ms: at, game_version: Some("1.21.0".into()), mods: vec![lm("a", "1")] }).unwrap();
        touch(&save, b"played", 0);
        let saves = vec![save.clone(), other.clone()];
        assert_eq!(store.absorb_pending(&saves), 1);
        assert_eq!(store.absorb_pending(&saves), 0, "only once");
        let s = store.summary(&save);
        assert_eq!(s.launches.len(), 1);
        assert_eq!(s.launches[0].source, LaunchSource::Game);
        assert!(store.summary(&other).launches.is_empty());
    }

    #[test]
    fn restore_keeps_the_current_world() {
        let (_t, store, save) = setup();
        let b = store.backup(&save).unwrap();
        touch(&save, b"newer", 0);
        store.restore(&save, &b.file).unwrap();
        assert_eq!(std::fs::read(&save).unwrap(), b"v1");
        assert!(store.summary(&save).has_before_restore);
        store.restore(&save, before_restore_file()).unwrap();
        assert_eq!(std::fs::read(&save).unwrap(), b"newer");
        assert!(store.restore(&save, "nope.vcdbs").is_err());
        store.delete_backup(&save, &b.file).unwrap();
        assert!(store.summary(&save).backups.is_empty());
    }

    #[test]
    fn world_ids_differ_per_path() {
        let a = world_id(Path::new("/data1/Saves/World.vcdbs"));
        let b = world_id(Path::new("/data2/Saves/World.vcdbs"));
        assert_ne!(a, b);
        assert!(a.starts_with("World-"));
        let hash = |p: &str| world_id(Path::new(p)).rsplit('-').next().unwrap().to_string();
        assert_eq!(hash("C:\\Data\\Saves\\W.vcdbs"), hash("c:/data/saves/w.vcdbs"), "Windows paths differ only in case and slashes");
    }
}
