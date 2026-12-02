//! Multiplayer servers: the game's public server list, the servers the user saved (favorites,
//! servers added by address and recently joined ones), and the game arguments that join one.
//!
//! ```text
//! <manager folder>/servers.json      saved servers
//! ```
//!
//! Servers are joined with `--connect <address>` (plus `--pw <password>`). When a modded server
//! is joined, the game itself downloads that server's mods into
//! `<data>/ModsByServer/<server name or address>/`, kept apart from the normal `Mods` folder.
//! Private servers aren't on the public list, so they are added by address.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{CoreError, CoreResult};
use crate::moddb::{NetError, NetResult};

/// The game's master server, which lists every server that advertises itself.
pub const MASTER_SERVER_URL: &str = "https://masterserver.vintagestory.at";
/// Port the game uses when an address has none.
pub const DEFAULT_PORT: u16 = 42420;
/// Recently joined servers kept (favorites are always kept).
pub const MAX_RECENT: usize = 10;
const FILE: &str = "servers.json";
/// Where the game keeps mods it downloaded from servers, one folder per server.
pub const MODS_BY_SERVER_DIR: &str = "ModsByServer";

fn now_ms() -> f64 {
    chrono::Utc::now().timestamp_millis() as f64
}

/// One mod a server runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ServerMod {
    pub mod_id: String,
    pub version: String,
}

/// One server from the public list.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PublicServer {
    pub name: String,
    /// `host:port`, as the game connects to it.
    pub address: String,
    pub description: String,
    /// Play style id, such as `surviveandbuild` or `exploration`.
    pub playstyle: String,
    pub game_version: String,
    pub players: u32,
    pub max_players: u32,
    pub has_password: bool,
    pub whitelisted: bool,
    pub mods: Vec<ServerMod>,
}

/// The public list as fetched.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PublicServerList {
    pub servers: Vec<PublicServer>,
    pub fetched_ms: f64,
}

fn text(v: &Value, key: &str) -> String {
    match v.get(key) {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

/// A count that may come as a number or as a string holding one (`maxPlayers` is a string).
fn count(v: &Value, key: &str) -> u32 {
    match v.get(key) {
        Some(Value::Number(n)) => n.as_u64().map_or(0, |n| n.min(u32::MAX as u64) as u32),
        Some(Value::String(s)) => s.trim().parse().unwrap_or(0),
        _ => 0,
    }
}

fn flag(v: &Value, key: &str) -> bool {
    match v.get(key) {
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => s.eq_ignore_ascii_case("true"),
        _ => false,
    }
}

/// Parses `/api/v1/servers/list`: `{"status":"ok","data":[{serverName, serverIP, ...}]}`.
/// Entries without an address are skipped, and so are the list's placeholder mod ids.
pub fn parse_server_list(body: &str) -> Result<Vec<PublicServer>, String> {
    let root: Value = serde_json::from_str(body).map_err(|e| format!("not JSON: {e}"))?;
    if let Some(status) = root.get("status").and_then(Value::as_str) {
        if !status.eq_ignore_ascii_case("ok") {
            return Err(format!("status \"{status}\""));
        }
    }
    let data = root.get("data").and_then(Value::as_array).ok_or("no server list in the answer")?;
    Ok(data
        .iter()
        .filter_map(|s| {
            let address = text(s, "serverIP");
            if address.is_empty() {
                return None;
            }
            let name = Some(text(s, "serverName")).filter(|n| !n.is_empty()).unwrap_or_else(|| address.clone());
            let mods = s
                .get("mods")
                .and_then(Value::as_array)
                .map(|mods| {
                    mods.iter()
                        .filter_map(|m| {
                            let mod_id = text(m, "id");
                            // The list shows broken mod ids as one placeholder entry.
                            (!mod_id.is_empty() && !mod_id.contains(' ')).then(|| ServerMod { mod_id, version: text(m, "version") })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Some(PublicServer {
                name,
                address,
                description: text(s, "gameDescription"),
                playstyle: s.get("playstyle").map(|p| text(p, "id")).unwrap_or_default(),
                game_version: text(s, "gameVersion"),
                players: count(s, "players"),
                max_players: count(s, "maxPlayers"),
                has_password: flag(s, "hasPassword"),
                whitelisted: flag(s, "whitelisted"),
                mods,
            })
        })
        .collect())
}

/// Downloads the public server list from `base` (normally [`MASTER_SERVER_URL`]).
pub async fn fetch_public_servers(base: &str) -> NetResult<PublicServerList> {
    let http = reqwest::Client::builder()
        .user_agent(concat!("SimpleVSManager/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .build()?;
    let url = format!("{}/api/v1/servers/list", base.trim_end_matches('/'));
    let body = http.get(&url).send().await?.error_for_status()?.text().await?;
    let servers = parse_server_list(&body).map_err(|e| NetError::BadResponse(format!("the server list: {e}")))?;
    Ok(PublicServerList { servers, fetched_ms: now_ms() })
}

/// Cleans up an address the user typed or pasted: spaces, a `vintagestoryjoin://` link and a
/// trailing slash are removed. `None` when it can't be a server address.
pub fn normalize_address(raw: &str) -> Option<String> {
    let mut a = raw.trim();
    for prefix in ["vintagestoryjoin://", "vintagestory://"] {
        if a.len() >= prefix.len() && a[..prefix.len()].eq_ignore_ascii_case(prefix) {
            a = &a[prefix.len()..];
        }
    }
    let a = a.trim_end_matches('/').trim();
    let valid = !a.is_empty()
        && a.len() <= 255
        && !a.starts_with('-')
        && a.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']' | '_'));
    valid.then(|| a.to_string())
}

/// The same server, whether or not the default port was written out.
pub fn same_address(a: &str, b: &str) -> bool {
    let canonical = |s: &str| {
        let s = s.trim().to_ascii_lowercase();
        let default = format!(":{DEFAULT_PORT}");
        match s.strip_suffix(&default) {
            Some(host) if !host.is_empty() && !host.ends_with(':') => host.to_string(),
            _ => s,
        }
    };
    canonical(a) == canonical(b)
}

/// The game's arguments to join a server straight away.
pub fn connect_args(address: &str, password: Option<&str>) -> Vec<std::ffi::OsString> {
    let mut args: Vec<std::ffi::OsString> = vec!["--connect".into(), address.into()];
    if let Some(pw) = password.filter(|p| !p.is_empty()) {
        args.push("--pw".into());
        args.push(pw.into());
    }
    args
}

/// A server the user keeps in "My servers".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SavedServer {
    pub id: String,
    pub name: String,
    pub address: String,
    /// Remembered password, if the user chose to keep it.
    #[serde(default)]
    pub password: Option<String>,
    /// Favorites stay until removed; other servers are recently joined ones.
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub notes: Option<String>,
    pub added_ms: f64,
    #[serde(default)]
    pub last_joined_ms: Option<f64>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct ServerFile {
    #[serde(default)]
    servers: Vec<SavedServer>,
}

/// A server added or edited by the user.
#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ServerInput {
    /// Edits this server; `None` adds one.
    pub id: Option<String>,
    pub name: String,
    pub address: String,
    pub password: Option<String>,
    pub notes: Option<String>,
}

/// A server being joined.
#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct JoinServer {
    pub name: String,
    pub address: String,
    pub password: Option<String>,
    /// Keep the password for next time.
    pub remember_password: bool,
}

pub struct ServerStore {
    file: PathBuf,
}

fn invalid(msg: &str) -> CoreError {
    CoreError::Invalid(msg.to_string())
}

fn clean(s: Option<String>) -> Option<String> {
    s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

impl ServerStore {
    pub fn new(manager_dir: &Path) -> Self {
        Self { file: manager_dir.join(FILE) }
    }

    /// Favorites first (by name), then recently joined servers, newest first.
    pub fn list(&self) -> Vec<SavedServer> {
        let mut servers = self.read().servers;
        sort(&mut servers);
        servers
    }

    fn read(&self) -> ServerFile {
        match std::fs::read(&self.file) {
            Ok(b) => serde_json::from_slice(&b).unwrap_or_else(|e| {
                // The next change would write a list without these servers, so keep the damaged
                // file (it can be fixed by hand) instead of losing it.
                let keep = self.file.with_extension("json.damaged");
                match std::fs::copy(&self.file, &keep) {
                    Ok(_) => tracing::warn!("Could not read {}: {e}. Kept a copy as {}", self.file.display(), keep.display()),
                    Err(c) => tracing::warn!("Could not read {}: {e} (and could not keep a copy: {c})", self.file.display()),
                }
                ServerFile::default()
            }),
            Err(_) => ServerFile::default(),
        }
    }

    fn write(&self, mut file: ServerFile) -> CoreResult<Vec<SavedServer>> {
        sort(&mut file.servers);
        // Keep every favorite and the newest recently joined servers.
        let mut recent = 0;
        file.servers.retain(|s| {
            if s.favorite {
                return true;
            }
            recent += 1;
            recent <= MAX_RECENT
        });
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| CoreError::io(dir, e))?;
        }
        let json = serde_json::to_vec_pretty(&file).map_err(|e| CoreError::io(&self.file, std::io::Error::other(e.to_string())))?;
        let tmp = self.file.with_extension("json.tmp");
        crate::fsutil::write_synced(&tmp, &json)?;
        crate::fsutil::rename_with_retry(&tmp, &self.file)?;
        Ok(file.servers)
    }

    /// Adds a server (as a favorite) or edits one.
    pub fn save(&self, input: ServerInput) -> CoreResult<Vec<SavedServer>> {
        let address = normalize_address(&input.address).ok_or_else(|| invalid("Enter the server's address, such as play.example.com or 203.0.113.5:42420."))?;
        let name = clean(Some(input.name)).unwrap_or_else(|| address.clone());
        let mut file = self.read();
        let existing = match &input.id {
            Some(id) => Some(file.servers.iter().position(|s| &s.id == id).ok_or_else(|| invalid("That server is no longer saved."))?),
            None => file.servers.iter().position(|s| same_address(&s.address, &address)),
        };
        match existing {
            Some(i) => {
                let s = &mut file.servers[i];
                s.name = name;
                s.address = address;
                s.password = clean(input.password);
                s.notes = clean(input.notes);
                s.favorite = true;
            }
            None => file.servers.push(SavedServer {
                id: uuid::Uuid::new_v4().to_string(),
                name,
                address,
                password: clean(input.password),
                favorite: true,
                notes: clean(input.notes),
                added_ms: now_ms(),
                last_joined_ms: None,
            }),
        }
        self.write(file)
    }

    pub fn delete(&self, id: &str) -> CoreResult<Vec<SavedServer>> {
        let mut file = self.read();
        file.servers.retain(|s| s.id != id);
        self.write(file)
    }

    /// Stars or unstars a saved server. An unstarred server stays as a recent one.
    pub fn set_favorite(&self, id: &str, favorite: bool) -> CoreResult<Vec<SavedServer>> {
        let mut file = self.read();
        let s = file.servers.iter_mut().find(|s| s.id == id).ok_or_else(|| invalid("That server is no longer saved."))?;
        s.favorite = favorite;
        if !favorite && s.last_joined_ms.is_none() {
            s.last_joined_ms = Some(now_ms());
        }
        self.write(file)
    }

    /// Stars a server from the public list (adding it when it isn't saved yet).
    pub fn add_favorite(&self, name: &str, address: &str) -> CoreResult<Vec<SavedServer>> {
        let address = normalize_address(address).ok_or_else(|| invalid("That server has no usable address."))?;
        let mut file = self.read();
        match file.servers.iter_mut().find(|s| same_address(&s.address, &address)) {
            Some(s) => s.favorite = true,
            None => file.servers.push(SavedServer {
                id: uuid::Uuid::new_v4().to_string(),
                name: clean(Some(name.to_string())).unwrap_or_else(|| address.clone()),
                address,
                password: None,
                favorite: true,
                notes: None,
                added_ms: now_ms(),
                last_joined_ms: None,
            }),
        }
        self.write(file)
    }

    /// Remembers that a server was joined: it shows under recent servers (or stays a favorite),
    /// with its password when `remember_password` is set.
    pub fn record_join(&self, join: &JoinServer) -> CoreResult<Vec<SavedServer>> {
        let address = normalize_address(&join.address).ok_or_else(|| invalid("That server has no usable address."))?;
        let password = clean(join.password.clone());
        let mut file = self.read();
        let at = now_ms();
        match file.servers.iter_mut().find(|s| same_address(&s.address, &address)) {
            Some(s) => {
                s.last_joined_ms = Some(at);
                if join.remember_password {
                    s.password = password;
                }
            }
            None => file.servers.push(SavedServer {
                id: uuid::Uuid::new_v4().to_string(),
                name: clean(Some(join.name.clone())).unwrap_or_else(|| address.clone()),
                address,
                password: if join.remember_password { password } else { None },
                favorite: false,
                notes: None,
                added_ms: at,
                last_joined_ms: Some(at),
            }),
        }
        self.write(file)
    }
}

fn sort(servers: &mut [SavedServer]) {
    servers.sort_by(|a, b| {
        b.favorite.cmp(&a.favorite).then_with(|| {
            if a.favorite {
                a.name.to_lowercase().cmp(&b.name.to_lowercase())
            } else {
                b.last_joined_ms.unwrap_or(b.added_ms).total_cmp(&a.last_joined_ms.unwrap_or(a.added_ms))
            }
        })
    });
}

/// A mod the game downloaded for a server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DownloadedServerMod {
    pub mod_id: String,
    pub version: Option<String>,
    /// The server's folder inside `ModsByServer`.
    pub folder: String,
}

/// Every mod in the server folders of `<data>/ModsByServer`.
pub fn downloaded_server_mods(data_dir: &Path) -> Vec<DownloadedServerMod> {
    let root = data_dir.join(MODS_BY_SERVER_DIR);
    let Ok(read) = std::fs::read_dir(&root) else { return Vec::new() };
    let mut out = Vec::new();
    let mut dirs: Vec<PathBuf> = read.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    dirs.sort();
    for dir in dirs {
        let folder = dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        for m in crate::mods::discovery::scan_folder(&dir) {
            out.push(DownloadedServerMod { mod_id: m.mod_id, version: m.version, folder: folder.clone() });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIST: &str = r#"{"status":"ok","data":[
        {"serverName":"Cozy Village","serverIP":"203.0.113.5:42420","playstyle":{"id":"surviveandbuild","langCode":"surviveandbuild-bands"},
         "mods":[{"id":"carryon","version":"1.8.0"},{"id":"mods with malformed ids","version":""}],
         "maxPlayers":"16","players":3,"gameVersion":"1.21.5","hasPassword":false,"whitelisted":true,"gameDescription":"Friendly"},
        {"serverName":"","serverIP":"play.example.com","playstyle":null,"mods":[],"maxPlayers":20,"players":"0","gameVersion":"1.22.0","hasPassword":true,"whitelisted":false},
        {"serverName":"No address","serverIP":"","mods":[]}
    ]}"#;

    #[test]
    fn a_damaged_server_file_is_kept() {
        let t = tempfile::tempdir().unwrap();
        let store = ServerStore::new(t.path());
        let damaged = r#"{"servers":[{"id":"a","name":"Friends","address":"friends.example.com","addedMs":1}"#;
        std::fs::write(t.path().join(FILE), damaged).unwrap();
        assert!(store.list().is_empty());
        // Adding a server starts a new list, but the old file survives next to it.
        store.add_favorite("New", "new.example.com").unwrap();
        assert_eq!(store.list().len(), 1);
        assert_eq!(std::fs::read_to_string(t.path().join("servers.json.damaged")).unwrap(), damaged);
    }

    #[test]
    fn parses_the_public_list() {
        let list = parse_server_list(LIST).unwrap();
        assert_eq!(list.len(), 2, "the entry without an address is skipped");
        let a = &list[0];
        assert_eq!(a.name, "Cozy Village");
        assert_eq!(a.address, "203.0.113.5:42420");
        assert_eq!(a.playstyle, "surviveandbuild");
        assert_eq!((a.players, a.max_players), (3, 16), "maxPlayers comes as a string");
        assert!(a.whitelisted && !a.has_password);
        assert_eq!(a.mods, vec![ServerMod { mod_id: "carryon".into(), version: "1.8.0".into() }], "placeholder ids are dropped");
        let b = &list[1];
        assert_eq!(b.name, "play.example.com", "a server without a name shows its address");
        assert_eq!((b.players, b.max_players), (0, 20));
        assert!(b.has_password);
        assert_eq!(b.playstyle, "");
    }

    #[test]
    fn rejects_a_broken_answer() {
        assert!(parse_server_list("<html>").is_err());
        assert!(parse_server_list(r#"{"status":"bad","data":[]}"#).is_err());
        assert!(parse_server_list(r#"{"status":"ok"}"#).is_err());
    }

    #[test]
    fn normalizes_addresses() {
        assert_eq!(normalize_address("  play.example.com  ").as_deref(), Some("play.example.com"));
        assert_eq!(normalize_address("vintagestoryjoin://203.0.113.5:42420/").as_deref(), Some("203.0.113.5:42420"));
        assert_eq!(normalize_address("[2001:db8::1]:42420").as_deref(), Some("[2001:db8::1]:42420"));
        assert_eq!(normalize_address(""), None);
        assert_eq!(normalize_address("two words"), None);
        assert_eq!(normalize_address("--dataPath"), None, "can't be taken for a game argument");
        assert!(same_address("Play.Example.com:42420", "play.example.com"));
        assert!(!same_address("play.example.com:42421", "play.example.com"));
    }

    #[test]
    fn connect_arguments() {
        assert_eq!(connect_args("a.com", None), ["--connect", "a.com"]);
        assert_eq!(connect_args("a.com", Some("")), ["--connect", "a.com"]);
        assert_eq!(connect_args("a.com:1", Some("secret word")), ["--connect", "a.com:1", "--pw", "secret word"]);
    }

    fn input(name: &str, address: &str) -> ServerInput {
        ServerInput { id: None, name: name.into(), address: address.into(), password: None, notes: None }
    }

    fn join(name: &str, address: &str, pw: Option<&str>, remember: bool) -> JoinServer {
        JoinServer { name: name.into(), address: address.into(), password: pw.map(Into::into), remember_password: remember }
    }

    #[test]
    fn saves_edits_and_deletes_servers() {
        let dir = tempfile::tempdir().unwrap();
        let store = ServerStore::new(dir.path());
        assert!(store.list().is_empty());
        let list = store.save(ServerInput { password: Some(" pw ".into()), ..input("Friends", " friends.example.com ") }).unwrap();
        assert_eq!(list.len(), 1);
        assert!(list[0].favorite);
        assert_eq!(list[0].address, "friends.example.com");
        assert_eq!(list[0].password.as_deref(), Some("pw"));
        // Saving the same address again edits it instead of adding a copy.
        let list = store.save(input("Renamed", "friends.example.com:42420")).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "Renamed");
        assert_eq!(list[0].password, None);
        let id = list[0].id.clone();
        let list = store.save(ServerInput { id: Some(id.clone()), ..input("", "other.example.com") }).unwrap();
        assert_eq!((list[0].name.as_str(), list[0].address.as_str()), ("other.example.com", "other.example.com"));
        assert!(store.save(input("x", "bad address")).is_err());
        assert!(store.save(ServerInput { id: Some("gone".into()), ..input("x", "a.com") }).is_err());
        assert!(store.delete(&id).unwrap().is_empty());
        assert!(store.list().is_empty(), "written to disk");
    }

    #[test]
    fn remembers_joined_servers() {
        let dir = tempfile::tempdir().unwrap();
        let store = ServerStore::new(dir.path());
        let list = store.record_join(&join("Public one", "203.0.113.5:42420", Some("pw"), false)).unwrap();
        assert_eq!(list.len(), 1);
        assert!(!list[0].favorite, "a joined server is a recent one");
        assert!(list[0].last_joined_ms.is_some());
        assert_eq!(list[0].password, None, "the password is only kept when asked");
        let list = store.record_join(&join("Public one", "203.0.113.5", Some("pw"), true)).unwrap();
        assert_eq!(list.len(), 1, "same server without the default port");
        assert_eq!(list[0].password.as_deref(), Some("pw"));
        let id = list[0].id.clone();
        let list = store.set_favorite(&id, true).unwrap();
        assert!(list[0].favorite);
        let list = store.add_favorite("Other", "198.51.100.7:42420").unwrap();
        assert_eq!(list.len(), 2);
        assert!(list.iter().all(|s| s.favorite));
        assert_eq!(list[0].name, "Other", "favorites sorted by name");
    }

    #[test]
    fn keeps_only_the_newest_recent_servers() {
        let dir = tempfile::tempdir().unwrap();
        let store = ServerStore::new(dir.path());
        store.save(input("Kept", "fav.example.com")).unwrap();
        for i in 0..(MAX_RECENT + 3) {
            store.record_join(&join(&format!("S{i}"), &format!("s{i}.example.com"), None, false)).unwrap();
        }
        let list = store.list();
        assert_eq!(list.len(), MAX_RECENT + 1);
        assert_eq!(list[0].name, "Kept");
        assert!(list.iter().any(|s| s.name == format!("S{}", MAX_RECENT + 2)), "newest kept");
        assert!(!list.iter().any(|s| s.name == "S0"), "oldest dropped");
    }

    #[test]
    fn lists_mods_downloaded_for_servers() {
        let dir = tempfile::tempdir().unwrap();
        let server = dir.path().join(MODS_BY_SERVER_DIR).join("203.0.113.5");
        let m = server.join("carryon");
        std::fs::create_dir_all(&m).unwrap();
        std::fs::write(m.join("modinfo.json"), r#"{"type":"code","modid":"carryon","name":"Carry On","version":"1.8.0"}"#).unwrap();
        std::fs::write(dir.path().join(MODS_BY_SERVER_DIR).join("stray.txt"), "x").unwrap();
        let mods = downloaded_server_mods(dir.path());
        assert_eq!(mods, vec![DownloadedServerMod { mod_id: "carryon".into(), version: Some("1.8.0".into()), folder: "203.0.113.5".into() }]);
        assert!(downloaded_server_mods(&dir.path().join("missing")).is_empty());
    }

    #[tokio::test]
    async fn fetches_the_list() {
        let mut server = mockito::Server::new_async().await;
        let mock = server.mock("GET", "/api/v1/servers/list").with_body(LIST).create_async().await;
        let list = fetch_public_servers(&server.url()).await.unwrap();
        assert_eq!(list.servers.len(), 2);
        mock.assert_async().await;
    }
}
