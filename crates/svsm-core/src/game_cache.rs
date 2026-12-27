//! Vintage Story's extracted mods, separate from the manager's downloaded archives.
use std::{fs, io, path::Path};

pub fn clear(data: &Path) -> io::Result<()> {
    let mut path = data.to_owned();
    for component in ["Cache", "unpack"] {
        path.push(component);
        let info = match path.symlink_metadata() {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            result => result?,
        };
        #[cfg(windows)]
        let linked = std::os::windows::fs::MetadataExt::file_attributes(&info) & 0x400 != 0;
        #[cfg(not(windows))]
        let linked = info.is_symlink();
        if linked || !info.is_dir() {
            return Err(io::Error::other(format!("Expected a regular directory at {}", path.display())));
        }
    }
    fs::remove_dir_all(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_removes_extracted_mods() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        clear(data).unwrap();
        for file in ["Cache/unpack/mod/file", "Cache/other", "Mods/example.zip", "Saves/world", "ModConfig/a"] {
            let path = data.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "keep").unwrap();
        }
        clear(data).unwrap();
        clear(data).unwrap();
        assert!(!data.join("Cache/unpack").exists());
        for file in ["Cache/other", "Mods/example.zip", "Saves/world", "ModConfig/a"] {
            assert!(data.join(file).is_file());
        }
    }

    #[cfg(unix)]
    #[test]
    fn refuses_redirected_cache() {
        let temp = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::create_dir(outside.path().join("unpack")).unwrap();
        std::os::unix::fs::symlink(outside.path(), temp.path().join("Cache")).unwrap();
        assert!(clear(temp.path()).is_err());
        assert!(outside.path().join("unpack").exists());
    }
}
