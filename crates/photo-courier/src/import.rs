//! Bringing photos from a memory card or folder into the user's own folder. The source is only
//! read, and nothing at the destination is ever replaced.

use crate::exif::Tiff;
use crate::{scan, sidecar, Error};
use std::fs::{self, File, OpenOptions};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    #[serde(flatten)]
    pub photo: scan::PhotoEntry,
    /// Size of everything that is copied for this photo.
    pub bytes: u64,
    /// "YYYY:MM:DD HH:MM:SS" as the camera wrote it.
    pub taken: Option<String>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Imported {
    pub path: String,
    /// False when the photo was there already.
    pub copied: bool,
}

/// A photo that is at the destination already.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Known {
    pub path: String,
    /// What the source has beside it and the destination does not ("JPG", "XMP"), and its size.
    pub missing: Vec<String>,
    pub bytes: u64,
}

/// What belongs to a RAW file under the same name: the camera's own picture and Lightroom's settings.
const BESIDE_RAW: &[&str] = &["JPG", "JPEG", "HIF", "HEIC", "HEIF", "WEBP", "XMP"];

/// Files that go along with a photo.
fn companions(photo: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if scan::is_raw(photo) {
        for ext in BESIDE_RAW {
            out.extend([ext.to_string(), ext.to_ascii_lowercase()].map(|e| photo.with_extension(e)).into_iter().find(|p| p.is_file()));
        }
    }
    out.extend(Some(sidecar::file_for(photo)).filter(|p| p.is_file()));
    out
}

/// The files with their names as the folder has them: "P1.JPG" is also found as "P1.jpg" on most drives.
fn as_named(files: Vec<PathBuf>) -> Vec<PathBuf> {
    let Some(Ok(entries)) = files.first().and_then(|f| f.parent()).map(fs::read_dir) else { return files };
    let names: Vec<_> = entries.flatten().map(|e| e.file_name()).collect();
    let named = |file: PathBuf| {
        let name = file.file_name()?;
        let real = names.iter().find(|n| *n == name).or_else(|| names.iter().find(|n| n.eq_ignore_ascii_case(name)))?;
        Some(file.with_file_name(real))
    };
    files.into_iter().filter_map(named).collect()
}

/// The capture time from the beginning of a photo. RW2 files hold it in the picture inside.
fn taken(photo: &Path) -> Option<String> {
    let mut file = File::open(photo).ok()?;
    let mut head = Vec::new();
    // Nearly always in the first part; reading more of every photo makes a card slow to list.
    for part in [32 * 1024, 224 * 1024] {
        (&mut file).take(part).read_to_end(&mut head).ok()?;
        if let Some(found) = taken_in(&head, scan::is_dng(photo)) {
            return Some(found);
        }
    }
    None
}

fn taken_in(head: &[u8], dng: bool) -> Option<String> {
    const MARK: &[u8] = b"Exif\0\0";
    let of = |data: &[u8]| Tiff::new(data).and_then(|t| t.info().taken);
    let own = if dng { of(head) } else { None };
    own.or_else(|| of(&head[head.windows(MARK.len()).position(|w| w == MARK)? + MARK.len()..])).filter(|t| {
        let b = t.as_bytes();
        b.len() >= 10 && b[..10].iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b':' } else { c.is_ascii_digit() }) && !t.starts_with("0000")
    })
}

/// The photos in `folder` and below it, with what is needed to choose among them.
pub fn candidates(folder: &Path) -> Result<Vec<Candidate>, Error> {
    let found = scan::list_developable(folder, true)?;
    let (next, out) = (AtomicUsize::new(0), Mutex::new(Vec::with_capacity(found.len())));
    std::thread::scope(|scope| {
        for _ in 0..8.min(found.len()) {
            scope.spawn(|| {
                while let Some(photo) = found.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let path = Path::new(&photo.path);
                    let bytes = companions(path).iter().map(PathBuf::as_path).chain([path]).filter_map(|p| fs::metadata(p).ok()).map(|m| m.len()).sum();
                    let one = Candidate { photo: photo.clone(), bytes, taken: taken(path) };
                    if let Ok(mut all) = out.lock() {
                        all.push(one);
                    }
                }
            });
        }
    });
    Ok(out.into_inner().unwrap_or_default())
}

fn same(a: &Path, b: &Path) -> bool {
    if scan::is_developable(a) {
        return matches!((sidecar::identity(a), sidecar::identity(b)), (Ok(a), Ok(b)) if a == b);
    }
    matches!((fs::read(a), fs::read(b)), (Ok(a), Ok(b)) if a == b)
}

/// `P1.RW2.sosang` with `_1` becomes `P1_1.RW2.sosang`.
fn numbered(file: &Path, photo: &Path, number: u32) -> Option<String> {
    let (name, stem) = (file.file_name()?.to_str()?, photo.file_stem()?.to_str()?);
    let rest = name.strip_prefix(stem)?;
    Some(if number == 0 { name.to_string() } else { format!("{stem}_{number}{rest}") })
}

/// `sub` is made of plain names ("2026/2026-12-26"), so it cannot lead out of the destination.
fn place(destination: &Path, sub: &str) -> Result<PathBuf, Error> {
    let plain = |part: &str| !part.is_empty() && part.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if !sub.is_empty() && !sub.split('/').all(plain) {
        return Err(Error::Write("not a folder name".into()));
    }
    // A folder on a drive that is gone must not be made anew somewhere else.
    if !destination.is_dir() {
        return Err(Error::Write("the folder is not there".into()));
    }
    Ok(sub.split('/').filter(|p| !p.is_empty()).fold(destination.to_path_buf(), |folder, part| folder.join(part)))
}

/// The copy of `photo` that is in `folder` already.
fn present(photo: &Path, folder: &Path) -> Option<PathBuf> {
    for number in 0.. {
        let target = folder.join(numbered(photo, photo, number)?);
        if !target.exists() {
            return None;
        }
        if same(photo, &target) {
            return Some(target);
        }
    }
    None
}

/// The files beside `photo` that its copy `there` lacks, with the names they get. A name that is
/// taken stays as it is. The app's own settings are left out: it removes that file when a photo is
/// reset, and the one on the card would bring the old settings back.
fn missing(photo: &Path, there: &Path) -> Vec<(PathBuf, PathBuf)> {
    let own = sidecar::file_for(photo);
    let beside = companions(photo).into_iter().filter(|file| *file != own).collect();
    as_named(beside).into_iter().filter_map(|file| { let to = there.with_extension(file.extension()?); (!to.exists()).then_some((file, to)) }).collect()
}

/// Which of the photos (path and folder below `destination`) are at the destination already.
pub fn known(items: &[(String, String)], destination: &Path) -> Vec<Known> {
    let one = |(path, sub): &(String, String)| {
        let photo = Path::new(path);
        let files = missing(photo, &present(photo, &place(destination, sub).ok()?)?);
        let bytes = files.iter().filter_map(|(from, _)| fs::metadata(from).ok()).map(|m| m.len()).sum();
        let missing = files.iter().filter_map(|(from, _)| Some(from.extension()?.to_str()?.to_ascii_uppercase())).collect();
        Some(Known { path: path.clone(), missing, bytes })
    };
    items.iter().filter_map(one).collect()
}

static STAGE: AtomicU64 = AtomicU64::new(0);

/// Copy to a name that is free, whole or not at all, with the date of the original.
fn copy(from: &Path, to: &Path) -> Result<(), Error> {
    let write = |e: std::io::Error| Error::Write(e.to_string());
    let source = fs::metadata(from).map_err(|e| Error::Read(e.to_string()))?;
    let staged = to.with_file_name(format!(".sosang-import-{}-{}.tmp", std::process::id(), STAGE.fetch_add(1, Ordering::Relaxed)));
    let result = (|| {
        let mut reader = File::open(from).map_err(|e| Error::Read(e.to_string()))?;
        let mut writer = OpenOptions::new().write(true).create_new(true).open(&staged).map_err(write)?;
        let copied = std::io::copy(&mut reader, &mut writer).map_err(|e| if from.exists() { Error::Write(e.to_string()) } else { Error::Read(e.to_string()) })?;
        if copied != source.len() {
            return Err(Error::Read("the file ended early".into()));
        }
        writer.sync_all().map_err(write)?;
        if let Ok(modified) = source.modified() {
            let _ = writer.set_modified(modified);
        }
        drop(writer);
        // Claims the name: this fails when another file has it.
        OpenOptions::new().write(true).create_new(true).open(to).map_err(write)?;
        fs::rename(&staged, to).map_err(|e| {
            let _ = fs::remove_file(to);
            write(e)
        })
    })();
    if result.is_err() {
        let _ = fs::remove_file(&staged);
    }
    result
}

/// Copy one photo and what belongs to it into `destination/sub`. All of them get the same number
/// when the name is taken by another photo. A photo that is there already stays as it is and only
/// gets the pictures and settings of others that are missing beside it.
pub fn import(photo: &Path, destination: &Path, sub: &str) -> Result<Imported, Error> {
    if !scan::is_developable(photo) {
        return Err(Error::Unsupported);
    }
    if !photo.is_file() {
        return Err(Error::Read("the photo is not there".into()));
    }
    let folder = place(destination, sub)?;
    fs::create_dir_all(&folder).map_err(|e| Error::Write(e.to_string()))?;
    let done = |path: PathBuf, copied| Ok(Imported { path: path.to_string_lossy().into_owned(), copied });
    if let Some(there) = present(photo, &folder) {
        for (from, to) in missing(photo, &there) {
            copy(&from, &to)?;
        }
        return done(there, false);
    }
    let beside = as_named(companions(photo));
    for number in 0.. {
        let name = |file: &Path| numbered(file, photo, number).map(|n| folder.join(n)).ok_or_else(|| Error::Read("the name cannot be read".into()));
        let target = name(photo)?;
        if target.exists() {
            continue;
        }
        let pairs = beside.iter().map(|file| Ok((file, name(file)?))).collect::<Result<Vec<_>, Error>>()?;
        if pairs.iter().any(|(from, to)| to.exists() && !same(from, to)) {
            continue;
        }
        // The photo comes last: when it is there, everything is.
        for (from, to) in pairs.iter().filter(|(_, to)| !to.exists()) {
            copy(from, to)?;
        }
        copy(photo, &target)?;
        return done(target, true);
    }
    unreachable!()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("photo-courier-import-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("DCIM/100_PANA")).unwrap();
        fs::create_dir_all(root.join("Pictures")).unwrap();
        root
    }
    fn names(folder: &Path) -> Vec<String> {
        let mut all: Vec<String> = fs::read_dir(folder).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        all.sort();
        all
    }

    #[test]
    fn photos_arrive_with_their_companions_and_never_twice() {
        let root = folder("copy");
        let (card, pictures) = (root.join("DCIM/100_PANA"), root.join("Pictures"));
        let photo = card.join("P1.RW2");
        fs::write(&photo, vec![1u8; 200_000]).unwrap();
        fs::write(card.join("P1.JPG"), [2u8; 50]).unwrap();
        fs::write(card.join("P1.xmp"), "x").unwrap();
        fs::write(card.join("P1.RW2.sosang"), "{}").unwrap();
        fs::write(card.join("P10.JPG"), [3u8; 50]).unwrap();
        let day = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        File::options().write(true).open(&photo).unwrap().set_modified(day).unwrap();

        let found = candidates(&root.join("DCIM")).unwrap();
        assert_eq!(found.len(), 2);
        assert_eq!(found.iter().find(|c| c.photo.name == "P1.RW2").unwrap().bytes, 200_053);

        let sub = "2026/2026-12-26";
        let items = [(photo.to_string_lossy().into_owned(), sub.to_string())];
        assert!(known(&items, &pictures).is_empty());
        let first = import(&photo, &pictures, sub).unwrap();
        let there = pictures.join(sub);
        assert_eq!((Path::new(&first.path), first.copied), (there.join("P1.RW2").as_path(), true));
        assert_eq!(names(&there), ["P1.JPG", "P1.RW2", "P1.RW2.sosang", "P1.xmp"]);
        assert_eq!(fs::metadata(&first.path).unwrap().modified().unwrap(), day);
        let whole = |all: Vec<Known>| all.len() == 1 && all[0].missing.is_empty() && all[0].bytes == 0;
        assert!(whole(known(&items, &pictures)));
        assert_eq!(import(&photo, &pictures, sub).unwrap(), Imported { copied: false, ..first });
        assert_eq!(names(&there).len(), 4);

        // Another photo with the same name, after the card was formatted.
        fs::write(&photo, vec![9u8; 200_000]).unwrap();
        fs::write(card.join("P1.JPG"), [8u8; 50]).unwrap();
        assert!(known(&items, &pictures).is_empty());
        let second = import(&photo, &pictures, sub).unwrap();
        assert!(second.path.ends_with("P1_1.RW2") && there.join("P1_1.JPG").is_file() && there.join("P1_1.RW2.sosang").is_file());
        assert_eq!(fs::read(there.join("P1.RW2")).unwrap(), vec![1u8; 200_000]);
        assert!(whole(known(&items, &pictures)));
        assert_eq!(names(&card).len(), 5);
        assert!(names(&there).iter().all(|n| !n.ends_with(".tmp")));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_photo_that_is_there_gets_only_what_is_missing_beside_it() {
        let root = folder("fill");
        let (card, there) = (root.join("DCIM/100_PANA"), root.join("Pictures"));
        let photo = card.join("P1.RW2");
        fs::write(&photo, vec![1u8; 200_000]).unwrap();
        fs::write(card.join("P1.JPG"), [2u8; 50]).unwrap();
        fs::write(card.join("P1.xmp"), "x").unwrap();
        fs::write(card.join("P1.RW2.sosang"), "{}").unwrap();
        let items = [(photo.to_string_lossy().into_owned(), String::new())];
        let day = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);

        // Only the RAW, brought there by something else.
        fs::copy(&photo, there.join("P1.RW2")).unwrap();
        File::options().write(true).open(there.join("P1.RW2")).unwrap().set_modified(day).unwrap();
        assert_eq!(known(&items, &there), [Known { path: items[0].0.clone(), missing: vec!["JPG".into(), "XMP".into()], bytes: 51 }]);
        let filled = import(&photo, &there, "").unwrap();
        assert_eq!((Path::new(&filled.path), filled.copied), (there.join("P1.RW2").as_path(), false));
        assert_eq!(names(&there), ["P1.JPG", "P1.RW2", "P1.xmp"]);
        assert_eq!(fs::metadata(there.join("P1.RW2")).unwrap().modified().unwrap(), day);
        assert!(known(&items, &there)[0].missing.is_empty());

        // A picture changed there keeps its name and content.
        fs::write(there.join("P1.JPG"), [7u8; 9]).unwrap();
        assert!(known(&items, &there)[0].missing.is_empty());
        import(&photo, &there, "").unwrap();
        assert_eq!(fs::read(there.join("P1.JPG")).unwrap(), [7u8; 9]);

        // The photo has a number there: so do the files, and those of the other photo stay.
        fs::write(there.join("P1.RW2"), vec![9u8; 200_000]).unwrap();
        fs::copy(&photo, there.join("P1_1.RW2")).unwrap();
        assert_eq!(known(&items, &there)[0].missing, ["JPG", "XMP"]);
        assert!(import(&photo, &there, "").unwrap().path.ends_with("P1_1.RW2"));
        assert_eq!(names(&there), ["P1.JPG", "P1.RW2", "P1.xmp", "P1_1.JPG", "P1_1.RW2", "P1_1.xmp"]);
        assert_eq!((fs::read(there.join("P1_1.JPG")).unwrap(), fs::read(there.join("P1.JPG")).unwrap()), (vec![2u8; 50], vec![7u8; 9]));
        assert_eq!(names(&card).len(), 4);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_folders_below_the_destination_are_made() {
        let root = folder("place");
        let photo = root.join("DCIM/P1.JPG");
        fs::write(&photo, [1u8; 10]).unwrap();
        for sub in ["../x", "/x", "a//b", "a/..", "a\\b"] {
            assert!(import(&photo, &root.join("Pictures"), sub).is_err(), "{sub}");
        }
        assert!(import(&photo, &root.join("gone"), "2026").is_err() && !root.join("gone").exists());
        assert!(names(&root.join("Pictures")).is_empty());
        // Into the folder it lies in: it is there already.
        assert!(!import(&photo, &root.join("DCIM"), "").unwrap().copied);
        fs::remove_dir_all(root).unwrap();
    }
}
