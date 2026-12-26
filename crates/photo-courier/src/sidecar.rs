//! RAW settings kept in a small file next to the photo (`P1000001.RW2.sosang`), so they go
//! along when a folder is moved. The RAW file is only read, and only files this app wrote are
//! ever replaced or removed.

use crate::dng::Dng;
use crate::{scan, Error};
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

pub const EXTENSION: &str = "sosang";
/// Version of the file. A newer one is left alone.
const VERSION: u64 = 1;
const MAX_BYTES: u64 = 256 * 1024;

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    /// The settings file itself.
    pub file: String,
    /// The RAW file it lies next to; none when that one was renamed or moved away.
    pub path: Option<String>,
    pub id: String,
    /// Milliseconds since 1970.
    pub saved: f64,
    /// Written by a newer version: not to be used or replaced.
    pub newer: bool,
    pub edit: Value,
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub path: String,
    pub id: Option<String>,
    pub saved: f64,
    /// None removes the settings file.
    pub edit: Option<Value>,
    /// A settings file under the photo's former name, removed once the new one is written.
    pub replaces: Option<String>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Kept {
    pub path: String,
    pub id: Option<String>,
    pub state: State,
}

#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Written,
    /// On a memory card: the app alone keeps the settings and the card stays as the camera left it.
    Card,
    Failed,
}

pub fn file_for(photo: &Path) -> PathBuf {
    let mut name = photo.as_os_str().to_owned();
    name.push(".");
    name.push(EXTENSION);
    PathBuf::from(name)
}

/// Below the DCIM folder at the top of a volume.
fn on_card(path: &Path) -> bool {
    let parts: Vec<_> = path.components().filter(|c| !matches!(c, Component::Prefix(_) | Component::RootDir)).map(|c| c.as_os_str().to_string_lossy().to_ascii_uppercase()).collect();
    let top = match parts.first().map(String::as_str) {
        Some("VOLUMES" | "MNT") => 2,
        Some("MEDIA" | "RUN") => return parts.iter().skip(2).take(3).any(|p| p == "DCIM"),
        _ => 0,
    };
    parts.get(top).is_some_and(|p| p == "DCIM")
}

/// Begins the identity of a DNG.
const DNG: &str = "dng";

/// Tells a photo apart from others whatever its name: its size and parts of its content. For a
/// DNG only the sensor data counts, because Lightroom writes its own settings into the file.
pub fn identity(photo: &Path) -> Result<String, Error> {
    const PART: u64 = 64 * 1024;
    let read_err = |e: std::io::Error| Error::Read(e.to_string());
    let mut file = File::open(photo).map_err(read_err)?;
    let size = file.metadata().map_err(read_err)?.len();
    let dng = if scan::is_dng(photo) { Dng::read(std::io::BufReader::new(&file)) } else { None };
    let parts: Vec<(u64, u64)> = match &dng {
        Some(dng) => [0, dng.parts.len() / 2, dng.parts.len() - 1].map(|i| (dng.parts[i].0, dng.parts[i].1.min(PART))).to_vec(),
        None => [0, size / 2, size.saturating_sub(PART)].map(|from| (from, PART)).to_vec(),
    };
    // FNV-1a, which stays the same between versions and systems.
    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    let mut buffer = Vec::with_capacity(PART as usize);
    for (from, len) in parts {
        file.seek(SeekFrom::Start(from)).map_err(read_err)?;
        buffer.clear();
        (&mut file).take(len).read_to_end(&mut buffer).map_err(read_err)?;
        for byte in &buffer {
            hash = (hash ^ u64::from(*byte)).wrapping_mul(0x0100_0000_01b3);
        }
    }
    if let Some(dng) = dng {
        return Ok(format!("{DNG}{}-{hash:016x}", dng.parts.iter().map(|p| p.1).sum::<u64>()));
    }
    Ok(format!("{size}-{hash:016x}"))
}

/// Which photo each of `paths` is, or an empty text when its size already tells that it is none
/// of `known`; only the others are read. Files that cannot be read are left out.
pub fn identify(paths: &[String], known: &[String]) -> Vec<(String, String)> {
    let sizes: std::collections::HashSet<&str> = known.iter().filter_map(|id| id.split('-').next()).collect();
    paths
        .iter()
        .filter(|path| scan::is_developable(Path::new(path)))
        .filter_map(|path| {
            let size = fs::metadata(path).ok()?.len().to_string();
            let may = sizes.contains(size.as_str()) || scan::is_dng(Path::new(path)) && sizes.iter().any(|s| s.starts_with(DNG));
            let id = if may { identity(Path::new(path)).ok()? } else { String::new() };
            Some((path.clone(), id))
        })
        .collect()
}

fn open(file: &Path) -> Option<Value> {
    let meta = fs::symlink_metadata(file).ok()?;
    if !meta.is_file() || meta.len() > MAX_BYTES {
        return None;
    }
    let value: Value = serde_json::from_slice(&fs::read(file).ok()?).ok()?;
    value.get("sosang")?.as_u64()?;
    Some(value)
}

fn version(value: &Value) -> u64 {
    value["sosang"].as_u64().unwrap_or(u64::MAX)
}

/// Every settings file in `folder`, and below it when `recursive`. Files that are not ours are passed over.
pub fn find(folder: &Path, recursive: bool) -> Result<Vec<Found>, Error> {
    Ok(scan::list(folder, scan::Kind::Settings, recursive, None)?
        .into_iter()
        .filter_map(|entry| {
            let value = open(Path::new(&entry.path))?;
            let photo = PathBuf::from(&entry.path).with_extension("");
            Some(Found {
                path: photo.is_file().then(|| photo.to_string_lossy().into_owned()),
                id: value["photo"].as_str().unwrap_or_default().to_string(),
                saved: value["saved"].as_f64().unwrap_or(0.0),
                newer: version(&value) > VERSION,
                edit: value["edit"].clone(),
                file: entry.path,
            })
        })
        .collect())
}

fn replaceable(file: &Path) -> bool {
    match fs::symlink_metadata(file) {
        Err(e) => e.kind() == std::io::ErrorKind::NotFound,
        Ok(_) => open(file).is_some_and(|value| version(&value) <= VERSION),
    }
}

static STAGE: AtomicU64 = AtomicU64::new(0);

fn write(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let folder = file.parent().unwrap_or(Path::new("."));
    let staged = folder.join(format!(".sosang-edit-{}-{}.tmp", std::process::id(), STAGE.fetch_add(1, Ordering::Relaxed)));
    let result = (|| {
        let mut out = OpenOptions::new().write(true).create_new(true).open(&staged)?;
        out.write_all(bytes)?;
        drop(out);
        fs::rename(&staged, file)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&staged);
    }
    result
}

/// Write, replace or remove the settings file of one photo.
pub fn save(item: &Item) -> Kept {
    let photo = Path::new(&item.path);
    let kept = |id: Option<String>, state| Kept { path: item.path.clone(), id, state };
    if !scan::is_developable(photo) || !photo.is_file() {
        return kept(item.id.clone(), State::Failed);
    }
    let Some(id) = item.id.clone().or_else(|| identity(photo).ok()) else { return kept(None, State::Failed) };
    if on_card(photo) {
        return kept(Some(id), State::Card);
    }
    let file = file_for(photo);
    let done = replaceable(&file)
        && match &item.edit {
            Some(edit) => {
                let value = serde_json::json!({ "sosang": VERSION, "photo": id, "saved": item.saved, "edit": edit });
                serde_json::to_vec(&value).is_ok_and(|bytes| bytes.len() as u64 <= MAX_BYTES && write(&file, &bytes).is_ok())
            }
            None => fs::remove_file(&file).map_or_else(|e| e.kind() == std::io::ErrorKind::NotFound, |()| true),
        };
    if done {
        if let Some(old) = item.replaces.as_deref().map(Path::new) {
            // Only while its own photo is still gone and it belongs to this one.
            if old != file && old.extension().is_some_and(|e| e == EXTENSION) && !old.with_extension("").exists() && replaceable(old) && open(old).is_some_and(|v| v["photo"] == id.as_str()) {
                let _ = fs::remove_file(old);
            }
        }
    }
    kept(Some(id), if done { State::Written } else { State::Failed })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn folder(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("photo-courier-sidecar-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("sub")).unwrap();
        root
    }
    /// Lightroom writes into a DNG; the photo stays the same one.
    #[test]
    fn a_dng_is_known_by_its_picture() {
        let root = folder("dng");
        let (one, two) = (root.join("P1.dng"), root.join("P2.DNG"));
        let data = crate::dng::tests::mosaic(16, 12);
        fs::write(&one, &data).unwrap();
        let before = identity(&one).unwrap();
        fs::write(&two, [data.clone(), vec![1; 5000]].concat()).unwrap();
        assert_eq!(identity(&two).unwrap(), before);
        let paths = [two.to_string_lossy().into_owned()];
        assert_eq!(identify(&paths, &[before.clone()]), [(paths[0].clone(), before.clone())]);
        assert_eq!(identify(&paths, &["1-0".into()]), [(paths[0].clone(), String::new())]);
        let mut other = data;
        *other.last_mut().unwrap() ^= 1;
        fs::write(&one, other).unwrap();
        assert_ne!(identity(&one).unwrap(), before);
        fs::remove_dir_all(root).unwrap();
    }

    fn item(path: &Path, edit: Option<Value>) -> Item {
        Item { path: path.to_string_lossy().into_owned(), id: None, saved: 5.0, edit, replaces: None }
    }

    #[test]
    fn settings_follow_a_renamed_photo_and_the_raw_stays_untouched() {
        let root = folder("rename");
        let photo = root.join("sub").join("P1.RW2");
        let raw: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
        fs::write(&photo, &raw).unwrap();
        fs::write(root.join("P2.RW2"), vec![7u8; 300_000]).unwrap();
        let first = save(&item(&photo, Some(json!({ "rating": 3 }))));
        assert_eq!(first.state, State::Written);
        assert_eq!(fs::read(&photo).unwrap(), raw);
        let found = find(&root, true).unwrap();
        assert_eq!((found.len(), found[0].edit["rating"].as_u64(), found[0].saved), (1, Some(3), 5.0));
        assert_eq!(found[0].path.as_deref(), Some(photo.to_str().unwrap()));

        let renamed = root.join("beach.RW2");
        fs::rename(&photo, &renamed).unwrap();
        let orphan = find(&root, true).unwrap().remove(0);
        assert_eq!(orphan.path, None);
        let paths = [root.join("P2.RW2"), renamed.clone()].map(|p| p.to_string_lossy().into_owned());
        let known = identify(&paths, &[orphan.id.clone()]);
        assert_eq!(known[1], (paths[1].clone(), orphan.id.clone()));
        assert!(known[0].1 != orphan.id && !known[0].1.is_empty());
        assert_eq!(identify(&paths[..1], &["5-0".into()])[0].1, "");
        let moved = save(&Item { id: Some(orphan.id), replaces: Some(orphan.file.clone()), ..item(&renamed, Some(json!({ "rating": 3 }))) });
        assert_eq!(moved.state, State::Written);
        assert!(!Path::new(&orphan.file).exists() && file_for(&renamed).is_file());
        assert_eq!(save(&item(&renamed, None)).state, State::Written);
        assert!(find(&root, true).unwrap().is_empty());
        assert_eq!(fs::read(&renamed).unwrap(), raw);
        assert_eq!(fs::read_dir(&root).unwrap().count(), 3);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn files_of_others_and_of_newer_versions_stay() {
        let root = folder("foreign");
        let photo = root.join("P1.RW2");
        fs::write(&photo, [1u8; 100]).unwrap();
        for text in ["my notes", r#"{"sosang":2,"photo":"x","saved":1,"edit":{}}"#] {
            fs::write(file_for(&photo), text).unwrap();
            assert_eq!(save(&item(&photo, Some(json!({})))).state, State::Failed);
            assert_eq!(save(&item(&photo, None)).state, State::Failed);
            assert_eq!(fs::read_to_string(file_for(&photo)).unwrap(), text);
        }
        assert!(find(&root, true).unwrap()[0].newer);
        assert_eq!(save(&item(&root.join("notes.txt"), Some(json!({})))).state, State::Failed);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn cards_are_recognised() {
        assert!(on_card(Path::new("/Volumes/LUMIX/DCIM/100_PANA/P1.RW2")));
        assert!(!on_card(Path::new("/Volumes/ssd/photos/DCIM/100_PANA/P1.RW2")));
        assert!(!on_card(Path::new("/Users/me/Pictures/DCIM/P1.RW2")));
        #[cfg(windows)]
        assert!(on_card(Path::new(r"E:\DCIM\100_PANA\P1.RW2")));
    }
}
