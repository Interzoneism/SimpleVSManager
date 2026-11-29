//! The one modlist file format, shared by modlists, presets and automatic backups.
//!
//! This is Simple VS Manager 2.3.0's `SerializablePreset`: camelCase JSON, null fields left out.
//! A preset is a modlist without metadata (name, description, ...) and without versions; a
//! backup is a modlist the app saved by itself. The same JSON is embedded in PDF exports.
//!
//! Reading is lenient like 2.x (case-insensitive keys, BOM, comments and trailing commas), and
//! per-mod config content compressed by 2.x (`br64:` + base64 Brotli) is decoded on load.

use std::io::{Read, Write};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Modlist {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Card icon: a Symbols Nerd Font glyph name such as `md-sword` (3.x only; 2.x ignores it).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// Card icon colors: a theme id such as `sage` (3.x only).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_color: Option<String>,
    /// The modlist's own version (set by its author), not a game version.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uploader: Option<String>,
    /// Old presets only: `disabledMods` entries to put into clientsettings.json as they are.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disabled_entries: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mods: Option<Vec<ModlistMod>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub configurations: Option<Vec<ModlistConfig>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub include_mod_status: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub include_mod_versions: Option<bool>,
    /// Loading it should remove mods that aren't in the list.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exclusive: Option<bool>,
    /// This file is a local copy of an online modlist (SVSM-Dev format). Never published.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub online_subscription: Option<OnlineSubscription>,
    /// This modlist is published to one of the player's cloud slots (3.x only; 2.x ignores
    /// it). Never published itself.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub published: Option<PublishedLink>,
}

/// Links a saved modlist to the online modlist it is published as.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PublishedLink {
    pub registry_id: Option<String>,
    /// Revision the cloud had when this file was last published or linked.
    pub revision: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub published_at_utc: Option<String>,
    /// `publish_fingerprint` of what was published, to tell when the file has changes that
    /// aren't online yet.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fingerprint: Option<String>,
}

impl PublishedLink {
    pub fn id(&self) -> Option<&str> {
        self.registry_id.as_deref().map(str::trim).filter(|r| !r.is_empty())
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OnlineSubscription {
    pub registry_id: Option<String>,
    pub synced_revision: f64,
    pub last_known_remote_revision: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subscribed_at_utc: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_synced_at_utc: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_checked_at_utc: Option<String>,
}

impl OnlineSubscription {
    pub fn update_available(&self) -> bool {
        self.last_known_remote_revision > self.synced_revision
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ModlistMod {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mod_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_active: Option<bool>,
    /// 2.x stored one config file inline per mod.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub configuration_file_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub configuration_content: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ModlistConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mod_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    /// Path under `VintagestoryData/ModConfig`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relative_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
}

/// `{"configurations": [...]}`: the config list stored separately in PDF exports.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ConfigList {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub configurations: Option<Vec<ModlistConfig>>,
}

/// One config file to write into `ModConfig`, after merging the inline and list forms.
#[derive(Debug, Clone, PartialEq)]
pub struct ConfigFile {
    pub mod_id: String,
    pub file_name: String,
    pub relative_path: Option<String>,
    pub content: String,
}

const BROTLI_PREFIX: &str = "br64:";

/// Parses modlist JSON. Errors are short messages meant for the user.
pub fn parse_modlist(text: &str) -> Result<Modlist, String> {
    let value = parse_lenient(text)?;
    if !value.is_object() {
        return Err("The file is not a modlist.".into());
    }
    let mut list: Modlist = serde_json::from_value(value).map_err(|e| format!("The modlist is damaged: {e}"))?;
    for m in list.mods.iter_mut().flatten() {
        if let Some(c) = m.configuration_content.as_mut() {
            *c = decode_config(c);
        }
    }
    Ok(list)
}

pub fn parse_config_list(text: &str) -> Result<ConfigList, String> {
    serde_json::from_value(parse_lenient(text)?).map_err(|e| format!("The config list is damaged: {e}"))
}

fn parse_lenient(text: &str) -> Result<Value, String> {
    let text = text.trim_start_matches('\u{feff}').trim();
    if text.is_empty() {
        return Err("The file is empty.".into());
    }
    let v: Value = serde_json::from_str(text)
        .or_else(|_| json5::from_str(text))
        .map_err(|e| format!("The file is not valid JSON: {e}"))?;
    Ok(camel_keys(v))
}

/// 2.x read keys case-insensitively. Our fields are camelCase, so lower-case the first letter.
fn camel_keys(v: Value) -> Value {
    match v {
        Value::Object(map) => Value::Object(
            map.into_iter()
                .map(|(k, v)| {
                    let mut chars = k.chars();
                    let key = match chars.next() {
                        Some(first) => first.to_lowercase().chain(chars).collect(),
                        None => k,
                    };
                    (key, camel_keys(v))
                })
                .collect::<Map<_, _>>(),
        ),
        Value::Array(a) => Value::Array(a.into_iter().map(camel_keys).collect()),
        other => other,
    }
}

/// Serializes like 2.x: indented camelCase JSON, nulls left out, inline configs compressed.
pub fn to_json(list: &Modlist) -> String {
    let mut out = list.clone();
    for m in out.mods.iter_mut().flatten() {
        if let Some(c) = m.configuration_content.as_mut() {
            *c = encode_config(c);
        }
    }
    serde_json::to_string_pretty(&out).expect("modlists always serialize")
}

/// Compact JSON for PDF metadata (2.x didn't indent there).
pub fn to_compact_json<T: Serialize>(value: &T) -> String {
    serde_json::to_string(value).expect("modlists always serialize")
}

/// Decodes `br64:` Brotli content; anything else (or a broken payload) is returned as is.
pub fn decode_config(content: &str) -> String {
    let Some(b64) = content.strip_prefix(BROTLI_PREFIX) else {
        return content.to_string();
    };
    let Ok(raw) = base64::engine::general_purpose::STANDARD.decode(b64.trim()) else {
        return content.to_string();
    };
    let mut out = Vec::new();
    match brotli::Decompressor::new(raw.as_slice(), 4096).read_to_end(&mut out) {
        Ok(_) => String::from_utf8(out).unwrap_or_else(|_| content.to_string()),
        Err(_) => content.to_string(),
    }
}

/// Compresses config content the way 2.x did, but only when that makes it smaller.
pub fn encode_config(content: &str) -> String {
    let plain = decode_config(content);
    if plain.is_empty() {
        return plain;
    }
    let mut compressed = Vec::new();
    {
        let mut w = brotli::CompressorWriter::new(&mut compressed, 4096, 11, 22);
        w.write_all(plain.as_bytes()).expect("writing to a Vec cannot fail");
    }
    if compressed.len() + BROTLI_PREFIX.len() < plain.len() {
        format!("{BROTLI_PREFIX}{}", base64::engine::general_purpose::STANDARD.encode(compressed))
    } else {
        plain
    }
}

fn trimmed(s: &Option<String>) -> Option<&str> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty())
}

/// A usable icon name: short, ASCII letters, digits, `-` and `_` only. Anything else is dropped.
pub fn clean_icon(icon: Option<&str>) -> Option<String> {
    let icon = icon?.trim();
    let ok = !icon.is_empty() && icon.len() <= 64 && icon.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    ok.then(|| icon.to_string())
}

impl Modlist {
    /// What the cloud gets of this modlist (no local bookkeeping, no author-set version or
    /// uploader, which publishing sets), hashed. Equal fingerprints = nothing new to publish.
    pub fn publish_fingerprint(&self) -> String {
        use sha2::Digest;
        let mut list = self.clone();
        list.online_subscription = None;
        list.published = None;
        list.version = None;
        list.uploader = None;
        let hash = sha2::Sha256::digest(to_json(&list).as_bytes());
        hash.iter().take(12).map(|b| format!("{b:02x}")).collect()
    }

    pub fn display_name(&self) -> Option<&str> {
        trimmed(&self.name)
    }

    pub fn icon(&self) -> Option<String> {
        clean_icon(self.icon.as_deref())
    }

    pub fn icon_color(&self) -> Option<String> {
        clean_icon(self.icon_color.as_deref())
    }

    /// Mods with a usable id, in file order, first entry per id (case-insensitive).
    pub fn entries(&self) -> Vec<&ModlistMod> {
        let mut seen = std::collections::HashSet::new();
        self.mods
            .iter()
            .flatten()
            .filter(|m| m.id().is_some_and(|id| seen.insert(id.to_ascii_lowercase())))
            .collect()
    }

    /// Drops mods the list marks as disabled (`isActive: false`), and the configs of mods
    /// that are no longer listed. 2.x saved disabled mods in modlists; 3.x only saves the
    /// enabled ones, so loading or importing a 2.x list skips them. Backups keep them (they
    /// restore the exact on/off state) and don't go through this.
    pub fn drop_disabled_mods(&mut self) {
        let Some(mods) = self.mods.as_mut() else { return };
        let mut dropped: Vec<String> = Vec::new();
        mods.retain(|m| {
            let off = m.is_active == Some(false);
            if off {
                dropped.extend(m.id().map(str::to_ascii_lowercase));
            }
            !off
        });
        if dropped.is_empty() {
            return;
        }
        let kept: std::collections::HashSet<String> = mods.iter().filter_map(|m| m.id()).map(str::to_ascii_lowercase).collect();
        if let Some(configs) = self.configurations.as_mut() {
            configs.retain(|c| {
                trimmed(&c.mod_id).map(str::to_ascii_lowercase).is_none_or(|id| kept.contains(&id) || !dropped.contains(&id))
            });
            if configs.is_empty() {
                self.configurations = None;
            }
        }
    }

    /// Whether the list records on/off state (2.x: `includeModStatus`, or any `isActive`).
    pub fn has_status(&self) -> bool {
        self.include_mod_status.unwrap_or_else(|| self.mods.iter().flatten().any(|m| m.is_active.is_some()))
    }

    /// Whether the list records versions (2.x: `includeModVersions`, or any version).
    pub fn has_versions(&self) -> bool {
        self.include_mod_versions.unwrap_or_else(|| self.mods.iter().flatten().any(|m| trimmed(&m.version).is_some()))
    }

    /// Every config file in the list. For a mod that appears in `configurations`, those win
    /// over the inline field (as in 2.x). Duplicates are dropped.
    pub fn config_files(&self) -> Vec<ConfigFile> {
        let mut out: Vec<ConfigFile> = Vec::new();
        let mut push = |f: ConfigFile| {
            if !f.content.is_empty() && !out.iter().any(|o| o == &f) {
                out.push(f);
            }
        };
        let listed: Vec<&ModlistConfig> = self.configurations.iter().flatten().filter(|c| trimmed(&c.mod_id).is_some()).collect();
        for m in self.entries() {
            let id = m.id().expect("entries have ids");
            let from_list: Vec<_> = listed.iter().filter(|c| trimmed(&c.mod_id).is_some_and(|c| c.eq_ignore_ascii_case(id))).collect();
            if from_list.is_empty() {
                if let Some(content) = m.configuration_content.as_deref() {
                    push(ConfigFile {
                        mod_id: id.to_string(),
                        file_name: safe_config_file_name(m.configuration_file_name.as_deref(), id),
                        relative_path: None,
                        content: decode_config(content),
                    });
                }
            }
        }
        // Configs listed separately (also those for mods not in the list).
        for c in listed {
            let id = trimmed(&c.mod_id).expect("filtered");
            push(ConfigFile {
                mod_id: id.to_string(),
                file_name: safe_config_file_name(c.file_name.as_deref(), id),
                relative_path: trimmed(&c.relative_path).map(String::from),
                content: c.content.clone().unwrap_or_default(),
            });
        }
        out
    }

    /// Adds the PDF's separate config list, skipping configs already in the list.
    pub fn merge_config_list(&mut self, list: ConfigList) {
        let existing = self.configurations.get_or_insert_with(Vec::new);
        for c in list.configurations.into_iter().flatten() {
            if trimmed(&c.mod_id).is_none() || c.content.is_none() {
                continue;
            }
            if !existing.iter().any(|e| e == &c) {
                existing.push(c);
            }
        }
        if existing.is_empty() {
            self.configurations = None;
        }
    }
}

impl ModlistMod {
    pub fn id(&self) -> Option<&str> {
        trimmed(&self.mod_id)
    }

    pub fn version(&self) -> Option<&str> {
        trimmed(&self.version)
    }
}

/// Port of 2.x `GetSafeConfigFileName`: keeps .json/.yaml/.yml, otherwise `.json`.
pub fn safe_config_file_name(candidate: Option<&str>, mod_id: &str) -> String {
    let fallback = crate::moddb::cache::sanitize_file_name(mod_id, "modconfig");
    let candidate = candidate.map(str::trim).filter(|c| !c.is_empty());
    let file = candidate.and_then(|c| c.rsplit(['/', '\\']).next()).unwrap_or("");
    let (stem, ext) = match file.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, format!(".{e}")),
        _ => (file, String::new()),
    };
    let ext = if [".json", ".yaml", ".yml"].iter().any(|e| e.eq_ignore_ascii_case(&ext)) { ext } else { ".json".to_string() };
    let stem = crate::moddb::cache::sanitize_file_name(stem, "");
    let stem = if stem.is_empty() { fallback } else { stem };
    format!("{stem}{ext}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_disabled_mods_from_2x_lists() {
        let mut l = parse_modlist(
            r#"{"mods":[
                {"modId":"on","isActive":true},
                {"modId":"off","isActive":false,"configurationFileName":"off.json","configurationContent":"{}"},
                {"modId":"unknown"},
                {"modId":"twice","isActive":false},
                {"modId":"Twice","isActive":true}],
              "configurations":[
                {"modId":"on","fileName":"on.json","content":"{}"},
                {"modId":"OFF","fileName":"off2.json","content":"{}"},
                {"modId":"twice","fileName":"t.json","content":"{}"},
                {"modId":"elsewhere","fileName":"e.json","content":"{}"}],
              "includeModStatus":true}"#,
        )
        .unwrap();
        l.drop_disabled_mods();
        let ids: Vec<_> = l.entries().iter().map(|m| m.id().unwrap()).collect();
        assert_eq!(ids, ["on", "unknown", "Twice"]);
        let files: Vec<_> = l.config_files().into_iter().map(|c| c.file_name).collect();
        assert_eq!(files, ["on.json", "t.json", "e.json"], "configs of skipped mods go too");
        assert!(l.has_status());

        let mut only_off = parse_modlist(r#"{"mods":[{"modId":"off","isActive":false}],"configurations":[{"modId":"off","content":"{}"}]}"#).unwrap();
        only_off.drop_disabled_mods();
        assert!(only_off.entries().is_empty() && only_off.configurations.is_none());
    }

    #[test]
    fn publish_fingerprint_ignores_local_bookkeeping() {
        let list = parse_modlist(r#"{"name":"A","uploader":"Me","version":"1","mods":[{"modId":"x","version":"1.0"}]}"#).unwrap();
        let mut linked = list.clone();
        linked.published = Some(PublishedLink { registry_id: Some("r".into()), revision: 3.0, published_at_utc: None, fingerprint: Some("f".into()) });
        linked.uploader = Some("Someone".into());
        linked.version = None;
        assert_eq!(list.publish_fingerprint(), linked.publish_fingerprint());
        let mut iconed = linked.clone();
        iconed.icon = Some("md-sword".into());
        assert_ne!(iconed.publish_fingerprint(), linked.publish_fingerprint());
        // The link survives a round trip through the file format.
        let back = parse_modlist(&to_json(&linked)).unwrap();
        assert_eq!(back.published.as_ref().and_then(|p| p.id()), Some("r"));
    }

    const FIXTURE: &str = include_str!("../../tests/fixtures/modlists/backup-2.3.0.json");

    #[test]
    fn reads_a_2_3_0_backup() {
        let l = parse_modlist(FIXTURE).unwrap();
        assert_eq!(l.entries().len(), 5);
        assert!(l.has_status() && l.has_versions());
        assert_eq!(l.exclusive, Some(true));
        let configs = l.config_files();
        assert_eq!(configs.len(), 1);
        assert_eq!(configs[0].mod_id, "showcraftable");
        assert_eq!(configs[0].file_name, "ShowCraftable.json");
        assert!(configs[0].content.contains("\"EnableFetchButton\": true"));
    }

    #[test]
    fn round_trips_and_matches_2x_shape() {
        let l = parse_modlist(FIXTURE).unwrap();
        let json = to_json(&l);
        assert_eq!(parse_modlist(&json).unwrap(), l);
        let v: Value = serde_json::from_str(&json).unwrap();
        let keys: Vec<_> = v.as_object().unwrap().keys().cloned().collect();
        assert_eq!(keys, ["name", "mods", "includeModStatus", "includeModVersions", "exclusive"]);
        assert!(v["mods"][0].get("configurationContent").is_none());
    }

    #[test]
    fn lenient_keys_and_syntax() {
        let l = parse_modlist("\u{feff}{ Name: 'x', Mods: [ { ModId: 'a', IsActive: false, }, ], }").unwrap();
        assert_eq!(l.display_name(), Some("x"));
        assert_eq!(l.entries()[0].id(), Some("a"));
        assert_eq!(l.entries()[0].is_active, Some(false));
        assert!(parse_modlist("[]").is_err());
        assert!(parse_modlist("").is_err());
    }

    #[test]
    fn brotli_configs_round_trip() {
        let big = "{\n  \"setting\": true,\n".repeat(40) + "}";
        let enc = encode_config(&big);
        assert!(enc.starts_with(BROTLI_PREFIX) && enc.len() < big.len());
        assert_eq!(decode_config(&enc), big);
        assert_eq!(encode_config("{}"), "{}", "small content stays plain");
        assert_eq!(decode_config("br64:not base64!"), "br64:not base64!");
    }

    #[test]
    fn config_list_wins_over_inline() {
        let l = parse_modlist(
            r#"{"mods":[{"modId":"a","configurationFileName":"A.json","configurationContent":"old"},{"modId":"b","configurationFileName":"b.txt","configurationContent":"b1"}],
               "configurations":[{"modId":"A","fileName":"A.json","relativePath":"sub/A.json","content":"new"},{"modId":"orphan","fileName":"o.yml","content":"o"}]}"#,
        )
        .unwrap();
        let c = l.config_files();
        assert_eq!(c.len(), 3);
        assert_eq!(c[0].file_name, "b.json");
        assert_eq!((c[1].content.as_str(), c[1].relative_path.as_deref()), ("new", Some("sub/A.json")));
        assert_eq!(c[2].file_name, "o.yml");
    }

    #[test]
    fn safe_names() {
        assert_eq!(safe_config_file_name(Some("x/y/Foo.YAML"), "m"), "Foo.YAML");
        assert_eq!(safe_config_file_name(None, "my:mod"), "my_mod.json");
        assert_eq!(safe_config_file_name(Some("a?.cfg"), "m"), "a_.json");
    }
}
