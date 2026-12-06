//! Downloading and unpacking Vintage Story itself, for a profile that needs a game version
//! that isn't installed. Linux and macOS only: those get plain archives. The Windows build only
//! comes as an installer that keeps one install per user (it offers to uninstall the existing
//! one first), so on Windows the user points a profile at an install they made themselves.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

use md5::{Digest, Md5};
use serde::Serialize;
use serde_json::Value;

use crate::platform::Os;

/// The official list of game downloads (`stable.json`, `unstable.json`).
pub const VERSIONS_URL: &str = "https://api.vintagestory.at";

/// One downloadable game version for this computer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct GameDownload {
    pub version: String,
    /// A pre-release (from `unstable.json`).
    pub prerelease: bool,
    pub filename: String,
    /// As the server writes it, such as "590.5 MB".
    pub size: String,
    pub md5: String,
    pub url: String,
}

/// The key of this computer's download in the version list, or `None` where installing isn't
/// offered (Windows).
pub fn platform_key(os: Os) -> Option<&'static str> {
    match os {
        Os::Linux => Some("linux"),
        Os::Macos if cfg!(target_arch = "aarch64") => Some("mac-arm64"),
        Os::Macos => Some("mac-x64"),
        Os::Windows => None,
    }
}

/// Parses `stable.json` / `unstable.json`, newest version first.
pub fn parse_versions(json: &str, key: &str, prerelease: bool) -> Result<Vec<GameDownload>, String> {
    let root: Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
    let all = root.as_object().ok_or("not a list of versions")?;
    let mut out: Vec<GameDownload> = all
        .iter()
        .filter_map(|(version, files)| {
            let f = files.get(key)?;
            let s = |k: &str| f.get(k).and_then(Value::as_str).map(str::to_string);
            let url = f.get("urls").and_then(|u| u.get("cdn").or_else(|| u.get("local"))).and_then(Value::as_str)?;
            Some(GameDownload {
                version: version.clone(),
                prerelease,
                filename: s("filename")?,
                size: s("filesize").unwrap_or_default(),
                md5: s("md5")?.to_ascii_lowercase(),
                url: url.to_string(),
            })
        })
        .collect();
    out.sort_by(|a, b| {
        if crate::version::is_candidate_newer(Some(&a.version), Some(&b.version)) {
            std::cmp::Ordering::Less
        } else if crate::version::is_candidate_newer(Some(&b.version), Some(&a.version)) {
            std::cmp::Ordering::Greater
        } else {
            std::cmp::Ordering::Equal
        }
    });
    Ok(out)
}

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("SimpleVSManager/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())
}

/// Every version that can be installed on `os`: releases, and pre-releases newer than the
/// newest release. Empty on Windows.
pub async fn fetch_versions(base: &str, os: Os) -> Result<Vec<GameDownload>, String> {
    let Some(key) = platform_key(os) else { return Ok(Vec::new()) };
    let http = http()?;
    let get = |file: &'static str| {
        let http = http.clone();
        let url = format!("{}/{file}", base.trim_end_matches('/'));
        async move {
            let r = http.get(&url).send().await.and_then(|r| r.error_for_status()).map_err(|e| format!("Couldn't get the list of game versions: {e}"))?;
            r.text().await.map_err(|e| format!("Couldn't get the list of game versions: {e}"))
        }
    };
    let mut versions = parse_versions(&get("stable.json").await?, key, false)?;
    // Pre-releases are a bonus: a failure there doesn't hide the releases.
    if let Ok(json) = get("unstable.json").await {
        let newest = versions.first().map(|v| v.version.clone());
        let pre = parse_versions(&json, key, true).unwrap_or_default();
        let newer: Vec<_> = pre.into_iter().filter(|p| crate::version::is_candidate_newer(Some(&p.version), newest.as_deref())).collect();
        versions.splice(0..0, newer);
    }
    Ok(versions)
}

/// Downloads `d` to `archive`, checking its MD5. `progress` gets 0..=100.
pub async fn download(d: &GameDownload, archive: &Path, mut progress: impl FnMut(f64)) -> Result<(), String> {
    let mut response = http()?
        .get(&d.url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("Couldn't download Vintage Story {}: {e}", d.version))?;
    let total = response.content_length();
    let io = |e: std::io::Error| format!("Couldn't save {}: {e}", archive.display());
    if let Some(parent) = archive.parent() {
        std::fs::create_dir_all(parent).map_err(io)?;
    }
    let mut file = std::fs::File::create(archive).map_err(io)?;
    let mut hasher = Md5::new();
    let mut done = 0u64;
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("The download of Vintage Story {} broke off: {e}", d.version))? {
        hasher.update(&chunk);
        file.write_all(&chunk).map_err(io)?;
        done += chunk.len() as u64;
        if let Some(t) = total.filter(|t| *t > 0) {
            progress(done as f64 * 100.0 / t as f64);
        }
    }
    file.flush().map_err(io)?;
    let got = format!("{:x}", hasher.finalize());
    if got != d.md5 {
        let _ = std::fs::remove_file(archive);
        return Err(format!("The download of Vintage Story {} was damaged (checksum mismatch). Try again.", d.version));
    }
    Ok(())
}

/// Unpacks a `.tar.gz` game archive into `dest` (which must not exist yet) and returns the
/// game folder inside it: the folder the game executable is found from.
pub fn unpack(archive: &Path, dest: &Path, os: Os) -> Result<PathBuf, String> {
    if dest.exists() {
        return Err(format!("{} already exists.", dest.display()));
    }
    let partial = dest.with_file_name(format!("{}.partial", dest.file_name().and_then(|n| n.to_str()).unwrap_or("game")));
    let _ = std::fs::remove_dir_all(&partial);
    let io = |e: std::io::Error| format!("Couldn't unpack the game into {}: {e}", partial.display());
    std::fs::create_dir_all(&partial).map_err(io)?;
    let result = (|| {
        let file = std::fs::File::open(archive).map_err(io)?;
        let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(file));
        tar.set_preserve_permissions(true);
        // `unpack` refuses entries that would land outside the folder.
        tar.unpack(&partial).map_err(io)?;
        let rel = find_game_folder(&partial, os).ok_or("The download doesn't contain the game. It may be a different kind of file.")?;
        std::fs::rename(&partial, dest).map_err(|e| format!("Couldn't move the game to {}: {e}", dest.display()))?;
        Ok(dest.join(rel))
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&partial);
    }
    result
}

/// The folder (relative to `root`, at most three levels down) that holds the game.
fn find_game_folder(root: &Path, os: Os) -> Option<PathBuf> {
    fn walk(root: &Path, rel: &Path, depth: u32, os: Os) -> Option<PathBuf> {
        let dir = root.join(rel);
        if crate::paths::find_game_executable(os, &dir).is_some() {
            return Some(rel.to_path_buf());
        }
        if depth == 0 {
            return None;
        }
        let mut subdirs: Vec<PathBuf> = std::fs::read_dir(&dir).ok()?.flatten().filter(|e| e.path().is_dir()).map(|e| rel.join(e.file_name())).collect();
        subdirs.sort();
        subdirs.into_iter().find_map(|sub| walk(root, &sub, depth - 1, os))
    }
    walk(root, Path::new(""), 3, os)
}

/// Where a downloaded game version goes: `<manager folder>/Game Versions/<version>`.
pub fn install_dir(manager_dir: &Path, version: &str) -> PathBuf {
    manager_dir.join("Game Versions").join(crate::moddb::cache::sanitize_file_name(version, "game"))
}

/// The game folder of an already installed version, if it is complete.
pub fn installed_game_folder(manager_dir: &Path, version: &str, os: Os) -> Option<PathBuf> {
    let dir = install_dir(manager_dir, version);
    find_game_folder(&dir, os).map(|rel| dir.join(rel))
}


#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{"1.22.7":{"linux":{"filename":"vs_client_linux-x64_1.22.7.tar.gz","filesize":"590.5 MB","md5":"ECFA56411b0a2912ebba29839fa98a3f","urls":{"cdn":"https:\/\/cdn.vintagestory.at\/gamefiles\/stable\/vs_client_linux-x64_1.22.7.tar.gz","local":"https:\/\/account.vintagestory.at\/files\/stable\/vs_client_linux-x64_1.22.7.tar.gz"},"latest":1},"windows":{"filename":"vs_install_win-x64_1.22.7.exe","filesize":"570.4 MB","md5":"a979e06e76430b8669351cf07b314238","urls":{"cdn":"https:\/\/cdn.vintagestory.at\/gamefiles\/stable\/vs_install_win-x64_1.22.7.exe"}}},
        "1.9.14":{"linux":{"filename":"a.tar.gz","filesize":"1 MB","md5":"00","urls":{"cdn":"https:\/\/x\/a.tar.gz"}}},
        "1.22.10":{"linux":{"filename":"b.tar.gz","filesize":"1 MB","md5":"11","urls":{"local":"https:\/\/x\/b.tar.gz"}}},
        "1.20.0":{"windows":{"filename":"c.exe","md5":"22","urls":{"cdn":"https:\/\/x\/c.exe"}}}}"#;

    #[test]
    fn parses_versions_newest_first() {
        let v = parse_versions(SAMPLE, "linux", false).unwrap();
        assert_eq!(v.iter().map(|d| d.version.as_str()).collect::<Vec<_>>(), ["1.22.10", "1.22.7", "1.9.14"]);
        assert_eq!(v[1].md5, "ecfa56411b0a2912ebba29839fa98a3f");
        assert_eq!(v[1].size, "590.5 MB");
        assert_eq!(v[1].url, "https://cdn.vintagestory.at/gamefiles/stable/vs_client_linux-x64_1.22.7.tar.gz");
        assert_eq!(v[0].url, "https://x/b.tar.gz");
        assert_eq!(platform_key(Os::Windows), None);
    }

    fn make_archive(path: &Path, files: &[(&str, &[u8])]) {
        let gz = flate2::write::GzEncoder::new(std::fs::File::create(path).unwrap(), flate2::Compression::fast());
        let mut b = tar::Builder::new(gz);
        for (name, data) in files {
            let mut h = tar::Header::new_gnu();
            h.set_size(data.len() as u64);
            h.set_mode(0o755);
            h.set_cksum();
            b.append_data(&mut h, name, *data).unwrap();
        }
        b.into_inner().unwrap().finish().unwrap();
    }

    #[test]
    fn unpacks_and_finds_the_game_folder() {
        let t = tempfile::tempdir().unwrap();
        let archive = t.path().join("vs.tar.gz");
        make_archive(&archive, &[("vintagestory/Vintagestory", b"bin"), ("vintagestory/assets/a.json", b"{}")]);
        let manager = t.path().join("manager");
        let dest = install_dir(&manager, "1.22.7");
        let game = unpack(&archive, &dest, Os::Linux).unwrap();
        assert_eq!(game, dest.join("vintagestory"));
        assert!(game.join("Vintagestory").is_file());
        assert_eq!(installed_game_folder(&manager, "1.22.7", Os::Linux), Some(game));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(dest.join("vintagestory/Vintagestory")).unwrap().permissions().mode() & 0o111, 0o111);
        }
        // Not twice into the same folder.
        assert!(unpack(&archive, &dest, Os::Linux).is_err());
    }

    #[test]
    fn rejects_an_archive_without_the_game() {
        let t = tempfile::tempdir().unwrap();
        let archive = t.path().join("x.tar.gz");
        make_archive(&archive, &[("readme.txt", b"hi")]);
        let dest = t.path().join("1.0");
        assert!(unpack(&archive, &dest, Os::Linux).is_err());
        assert!(!dest.exists() && !t.path().join("1.0.partial").exists());
    }

    #[tokio::test]
    async fn downloads_and_checks_the_checksum() {
        let mut server = mockito::Server::new_async().await;
        let body = b"pretend archive".to_vec();
        let _m = server.mock("GET", "/vs.tar.gz").with_body(body.clone()).create_async().await;
        let t = tempfile::tempdir().unwrap();
        let good = GameDownload {
            version: "1.0".into(),
            prerelease: false,
            filename: "vs.tar.gz".into(),
            size: String::new(),
            md5: format!("{:x}", Md5::digest(&body)),
            url: format!("{}/vs.tar.gz", server.url()),
        };
        let archive = t.path().join("dl/vs.tar.gz");
        let last = std::cell::Cell::new(0.0);
        download(&good, &archive, |p| last.set(p)).await.unwrap();
        assert_eq!(std::fs::read(&archive).unwrap(), body);
        assert_eq!(last.get(), 100.0);
        let bad = GameDownload { md5: "00".into(), ..good };
        assert!(download(&bad, &archive, |_| {}).await.unwrap_err().contains("damaged"));
        assert!(!archive.exists());
    }
}
