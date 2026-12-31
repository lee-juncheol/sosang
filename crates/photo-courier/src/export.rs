//! Writing one photo into the destination folder. The original is only read. A finished file
//! appears under its final name in one step, and an existing file is never replaced.

use crate::adjust::{self, Adjust};
use crate::effects::Effects;
use crate::film::{self, Finish};
use crate::exif;
use crate::image::{self, Rgb};
use crate::raw::{self, Frame};
use crate::{strip, Error};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub enum Format {
    /// Unchanged photos are copied byte for byte; changed ones are re-encoded as JPG.
    #[default]
    Original,
    /// Lossy WebP at this quality (1–100).
    WebP(u8),
    /// HEIC. Unchanged HEIF photos are copied byte for byte.
    Heif,
}

#[derive(Debug, Clone, Default)]
pub struct Job {
    pub source: PathBuf,
    pub destination: PathBuf,
    /// Level rotation in degrees, positive = counterclockwise.
    pub level: f64,
    /// Tone and colour adjustments, applied before leveling.
    pub adjust: Adjust,
    pub format: Format,
    /// Save HEIF photos as JPG even when nothing about them changed.
    pub heif_to_jpeg: bool,
    /// Longest side of the picture without its frame; smaller photos keep their size.
    pub long_edge: Option<u32>,
    /// Border around the picture, its colours in sRGB.
    pub frame: Option<Frame>,
    /// The frame's text as a mask (see `raw::framed`).
    pub caption: Option<Vec<u8>>,
    /// Leave the capture details (Exif, XMP) out; the picture of an unchanged photo stays as it is.
    pub strip: bool,
}

/// Quality of re-encoded JPGs.
pub const JPEG_QUALITY: u8 = 96;

/// Quality of saved HEIFs: about a quarter smaller than the JPG.
pub const HEIF_QUALITY: u8 = 70;

/// Write the photo and return the path it was saved under.
pub fn export(job: &Job) -> Result<PathBuf, Error> {
    let data = fs::read(&job.source).map_err(|e| Error::Read(e.to_string()))?;
    let stem = job.source.file_stem().and_then(|s| s.to_str()).unwrap_or("photo");
    let source_ext = job.source.extension().and_then(|s| s.to_str()).unwrap_or("jpg");
    let level = job.level.clamp(-image::LEVEL_LIMIT, image::LEVEL_LIMIT);
    let adjust = job.adjust.clamped();
    let heif = crate::heif::sniff(&data);
    // A JPG keeps its own spelling of the extension; everything else becomes "jpg".
    let named_jpeg = ["jpg", "jpeg"].iter().any(|e| source_ext.eq_ignore_ascii_case(e));
    let jpeg_ext = if named_jpeg { source_ext } else { "jpg" }.to_string();
    // Some phones and apps name a JPG ".heic". When JPG was asked for, its copy gets the right name.
    let copy_ext = if job.heif_to_jpeg && data.starts_with(&[0xFF, 0xD8]) { jpeg_ext.clone() } else { source_ext.to_string() };
    let long_edge = job.long_edge.filter(|&e| e >= 64);
    let as_it_is = match job.format {
        Format::Original => !(heif && job.heif_to_jpeg),
        Format::Heif => heif,
        Format::WebP(_) => false,
    };
    let same = level == 0.0 && adjust.is_identity() && as_it_is && job.frame.is_none();
    // An unchanged photo goes out as its own file; without its details where that works in place.
    let own = |data: &[u8]| if job.strip { strip::strip(data) } else { Some(data.to_vec()) };
    let whole = if same && long_edge.is_none() {
        image::check(&data)?;
        own(&data)
    } else {
        None
    };
    let (bytes, ext) = if let Some(whole) = whole {
        (whole, copy_ext)
    } else {
        let mut decoded = image::decode(&data, None)?;
        if same && long_edge.is_some_and(|e| decoded.full_width.max(decoded.full_height) <= e) {
            if let Some(whole) = own(&data) {
                return write_new(&job.destination, stem, &copy_ext, &whole);
            }
        }
        drop(data);
        if job.strip {
            decoded.icc = decoded.icc.take().or_else(|| strip::adobe_profile(decoded.exif.as_deref()));
            (decoded.exif, decoded.xmp) = (None, None);
        }
        let effects = Effects { halation: adjust.halation, grain: adjust.grain, ..Effects::default() };
        let film = (effects.halation > 0.0 || effects.grain > 0.0).then(|| Finish::new(&image::upright(&film::small(&decoded.image, &effects), decoded.orientation), &adjust, &effects));
        adjust::apply(&mut decoded.image, &adjust);
        let mut upright: Rgb = image::upright(&decoded.image, decoded.orientation);
        if let Some(film) = &film {
            film.apply(&mut upright);
        }
        upright = image::level(&upright, level);
        if let Some(edge) = long_edge {
            upright = image::fit(&upright, edge as usize);
        }
        if let Some(frame) = &job.frame {
            let mask = job.caption.as_deref().and_then(|c| image::decode(c, None).ok()).map(|d| d.image);
            // The file keeps the photo's profile, so the frame's colours are written in it too.
            let frame = Frame { color: image::own_colour(&decoded, frame.color), text: image::own_colour(&decoded, frame.text), ..*frame };
            upright = raw::framed(&upright, &frame, mask.as_ref());
        }
        let tiff = decoded.exif.as_deref().and_then(|t| exif::normalized(t, upright.width as u32, upright.height as u32));
        let xmp = decoded.xmp.as_deref().map(exif::xmp_upright);
        let (icc, xmp) = (decoded.icc.as_deref(), xmp.as_deref());
        match job.format {
            Format::Original => (image::encode_jpeg(&upright, JPEG_QUALITY, tiff.as_deref(), icc, xmp)?, jpeg_ext),
            Format::WebP(q) => (image::encode_webp(&upright, q.clamp(1, 100), tiff.as_deref(), icc, xmp)?, "webp".to_string()),
            Format::Heif => (crate::heif::encode(upright, HEIF_QUALITY, tiff.as_deref(), icc, xmp)?, "heic".to_string()),
        }
    };
    write_new(&job.destination, stem, &ext, &bytes)
}

static STAGE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// `name.ext`, else `name_1.ext`, `name_2.ext`, … whichever does not exist yet.
pub fn write_new(folder: &Path, stem: &str, ext: &str, bytes: &[u8]) -> Result<PathBuf, Error> {
    let write_err = |e: std::io::Error| Error::Write(e.to_string());
    // Stage beside the destination so the final rename stays on one volume.
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let staged = folder.join(format!(
        ".sosang-send-{}-{stamp}-{}.tmp",
        std::process::id(),
        STAGE_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ));
    let result = (|| {
        let mut file = OpenOptions::new().write(true).create_new(true).open(&staged).map_err(write_err)?;
        file.write_all(bytes).map_err(write_err)?;
        file.sync_all().map_err(write_err)?;
        drop(file);
        for number in 0u32.. {
            let name = if number == 0 { format!("{stem}.{ext}") } else { format!("{stem}_{number}.{ext}") };
            let target = folder.join(name);
            // Claim the name first: create_new fails if any other file (or another send) has it.
            match OpenOptions::new().write(true).create_new(true).open(&target) {
                Ok(_) => {}
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(write_err(e)),
            }
            // Replaces only the empty placeholder this call just created.
            if let Err(e) = fs::rename(&staged, &target) {
                let _ = fs::remove_file(&target);
                return Err(write_err(e));
            }
            return Ok(target);
        }
        unreachable!()
    })();
    if result.is_err() {
        let _ = fs::remove_file(&staged);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::image::Rgb;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("photo-courier-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    const SAMPLE_XMP: &str = "<rdf:Description xmp:Rating=\"3\"><tiff:Orientation>6</tiff:Orientation></rdf:Description>";

    fn sample_jpeg(orientation: u16) -> Vec<u8> {
        let mut img = Rgb::new(120, 80);
        for (i, v) in img.pixels.iter_mut().enumerate() {
            *v = (i % 251) as u8;
        }
        let tiff = crate::exif::tests::sample_tiff(true, orientation, &[0xFF, 0xD8, 0, 0]);
        image::encode_jpeg(&img, 90, Some(&tiff), None, Some(SAMPLE_XMP.as_bytes())).unwrap()
    }

    #[test]
    fn an_unchanged_webp_is_copied_and_a_broken_one_is_not() {
        let dir = temp_dir("webp-copy");
        let whole = image::encode_webp(&Rgb::new(40, 30), 80, None, None, None).unwrap();
        let send = |name: &str, bytes: &[u8]| {
            fs::write(dir.join(name), bytes).unwrap();
            export(&Job { source: dir.join(name), destination: dir.clone(), level: 0.0, adjust: Adjust::default(), format: Format::Original, heif_to_jpeg: false, ..Job::default() })
        };
        let saved = send("a.webp", &whole).unwrap();
        assert_eq!((saved.clone(), fs::read(saved).unwrap()), (dir.join("a_1.webp"), whole.clone()));
        assert!(send("b.webp", &whole[..whole.len() / 2]).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn names_never_overwrite() {
        let dir = temp_dir("names");
        assert_eq!(write_new(&dir, "P1", "JPG", b"a").unwrap(), dir.join("P1.JPG"));
        assert_eq!(write_new(&dir, "P1", "JPG", b"b").unwrap(), dir.join("P1_1.JPG"));
        assert_eq!(write_new(&dir, "P1", "JPG", b"c").unwrap(), dir.join("P1_2.JPG"));
        assert_eq!(fs::read(dir.join("P1.JPG")).unwrap(), b"a");
        let leftovers: Vec<_> = fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()).filter(|e| e.file_name().to_string_lossy().ends_with(".tmp")).collect();
        assert!(leftovers.is_empty());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unchanged_photos_are_copied_exactly_and_edits_are_upright() {
        let dir = temp_dir("export");
        let src = dir.join("in");
        let dst = dir.join("out");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dst).unwrap();
        let original = sample_jpeg(6);
        fs::write(src.join("P100.JPG"), &original).unwrap();
        let job = |level, format| Job { source: src.join("P100.JPG"), destination: dst.clone(), level, adjust: Adjust::default(), format, heif_to_jpeg: true, ..Job::default() };

        let copied = export(&job(0.0, Format::Original)).unwrap();
        assert_eq!(fs::read(&copied).unwrap(), original);

        let leveled = export(&job(2.5, Format::Original)).unwrap();
        assert_eq!(leveled, dst.join("P100_1.JPG"));
        let back = image::decode(&fs::read(&leveled).unwrap(), None).unwrap();
        assert_eq!((back.image.width, back.image.height), (80, 120));
        assert_eq!(back.orientation, 1);
        assert_eq!(crate::exif::Tiff::new(back.exif.as_deref().unwrap()).unwrap().info().iso, Some(800));
        let upright_xmp = SAMPLE_XMP.replace(">6<", ">1<");
        assert_eq!(back.xmp.as_deref(), Some(upright_xmp.as_bytes()));

        let webp = export(&job(0.0, Format::WebP(72))).unwrap();
        assert_eq!(webp, dst.join("P100.webp"));
        let bytes = fs::read(&webp).unwrap();
        let decoded = webp::Decoder::new(&bytes).decode().unwrap();
        assert_eq!((decoded.width(), decoded.height()), (80, 120));
        assert!(bytes.windows(upright_xmp.len()).any(|w| w == upright_xmp.as_bytes()), "XMP kept, upright");

        assert_eq!(fs::read(src.join("P100.JPG")).unwrap(), original);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_damaged_photo_is_not_copied() {
        let dir = temp_dir("damaged");
        let (src, dst) = (dir.join("in"), dir.join("out"));
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dst).unwrap();
        let whole = sample_jpeg(1);
        fs::write(src.join("A.JPG"), &whole[..whole.len() / 2]).unwrap();
        fs::write(src.join("B.JPG"), b"abc").unwrap();
        for name in ["A.JPG", "B.JPG"] {
            let job = Job { source: src.join(name), destination: dst.clone(), level: 0.0, adjust: Adjust::default(), format: Format::Original, heif_to_jpeg: true, ..Job::default() };
            assert!(matches!(export(&job), Err(Error::Unreadable)), "{name}");
        }
        assert_eq!(fs::read_dir(&dst).unwrap().count(), 0);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn adjusted_photos_are_re_encoded_and_heif_becomes_jpg() {
        let dir = temp_dir("heif");
        let (src, dst) = (dir.join("in"), dir.join("out"));
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dst).unwrap();
        fs::write(src.join("P1.JPG"), sample_jpeg(1)).unwrap();
        let brighter = Adjust { exposure: 1.0, ..Adjust::default() };
        let job = |name: &str, adjust, heif_to_jpeg| Job { source: src.join(name), destination: dst.clone(), level: 0.0, adjust, heif_to_jpeg, ..Job::default() };
        let saved = export(&job("P1.JPG", brighter, true)).unwrap();
        assert_eq!(saved, dst.join("P1.JPG"));
        let before = image::decode(&sample_jpeg(1), None).unwrap().image;
        let after = image::decode(&fs::read(&saved).unwrap(), None).unwrap().image;
        let mean = |img: &Rgb| img.pixels.iter().map(|&v| v as f64).sum::<f64>() / img.pixels.len() as f64;
        assert!(mean(&after) > mean(&before) + 20.0, "exposure +1 brightens");

        let mut pixels = Vec::new();
        for i in 0..64 * 48 {
            pixels.extend_from_slice(&[(i % 64 * 4) as u8, (i / 64 * 5) as u8, 90]);
        }
        let heic = heic_rs::encode(&heic_rs::Image { data: pixels, width: 64, height: 48, layout: heic_rs::PixelLayout::Rgb8 }, &heic_rs::EncodeOptions::lossy(90)).unwrap();
        fs::write(src.join("P2.HIF"), &heic).unwrap();
        assert_eq!(fs::read(export(&job("P2.HIF", Adjust::default(), false)).unwrap()).unwrap(), heic, "copied when asked to keep HEIF");
        let jpg = export(&job("P2.HIF", Adjust::default(), true)).unwrap();
        assert_eq!(jpg, dst.join("P2.jpg"));
        let back = image::decode(&fs::read(&jpg).unwrap(), None).unwrap().image;
        assert_eq!((back.width, back.height), (64, 48));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn photos_are_shrunk_and_framed() {
        let dir = temp_dir("frame");
        let (src, dst) = (dir.join("in"), dir.join("out"));
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dst).unwrap();
        // Stored 120×80 and turned: 80×120 upright.
        let original = sample_jpeg(6);
        fs::write(src.join("P1.JPG"), &original).unwrap();
        let base = Job { source: src.join("P1.JPG"), destination: dst.clone(), heif_to_jpeg: true, ..Job::default() };
        let open = |path: PathBuf| image::decode(&fs::read(path).unwrap(), None).unwrap();

        // A photo that is small enough already is still copied as it is.
        let kept = export(&Job { long_edge: Some(120), ..base.clone() }).unwrap();
        assert_eq!(fs::read(kept).unwrap(), original);
        let small = open(export(&Job { long_edge: Some(90), ..base.clone() }).unwrap());
        assert_eq!((small.image.width, small.image.height, small.orientation), (60, 90, 1));
        assert_eq!(crate::exif::Tiff::new(small.exif.as_deref().unwrap()).unwrap().info().iso, Some(800));

        let mut mask = Rgb::new(80, 20);
        mask.pixels[(10 * 80 + 36) * 3..(10 * 80 + 44) * 3].fill(255);
        let frame = Frame { color: [255, 255, 255], text: [0, 0, 0], top: 10.0, bottom: 25.0, left: 10.0, right: 10.0 };
        for format in [Format::Original, Format::WebP(100), Format::Heif] {
            let caption = Some(image::encode_jpeg(&mask, 95, None, None, None).unwrap());
            let saved = open(export(&Job { frame: Some(frame), caption, format, ..base.clone() }).unwrap()).image;
            assert_eq!((saved.width, saved.height), (96, 148), "{format:?}");
            let at = |x: usize, y: usize| saved.pixels[(y * saved.width + x) * 3];
            assert!(at(2, 2) > 245 && at(90, 140) > 245, "{format:?}");
            assert!(at(48, 138) < 120, "{format:?}: the text is on the lower border");
        }
        assert_eq!(fs::read(src.join("P1.JPG")).unwrap(), original);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_frame_colour_follows_the_photos_profile() {
        let icc = moxcms::ColorProfile::new_display_p3().encode().unwrap();
        let photo = image::decode(&image::encode_jpeg(&Rgb::new(16, 16), 90, None, Some(&icc), None).unwrap(), None).unwrap();
        let red = image::own_colour(&photo, [200, 30, 30]);
        assert!(red[0] < 195 && red[1] > 35, "sRGB red is less saturated in Display P3 numbers: {red:?}");
        assert!(image::own_colour(&photo, [255; 3]).iter().all(|&v| v >= 254));
        let plain = image::decode(&image::encode_jpeg(&Rgb::new(16, 16), 90, None, None, None).unwrap(), None).unwrap();
        assert_eq!(image::own_colour(&plain, [200, 30, 30]), [200, 30, 30]);
    }

    #[test]
    fn a_jpg_named_heic_is_copied_as_jpg() {
        let dir = temp_dir("jpg-heic");
        let (src, dst) = (dir.join("in"), dir.join("out"));
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dst).unwrap();
        let original = sample_jpeg(1);
        fs::write(src.join("A.heic"), &original).unwrap();
        fs::write(src.join("B.JPEG"), &original).unwrap();
        let base = |name: &str| Job { source: src.join(name), destination: dst.clone(), heif_to_jpeg: true, ..Job::default() };
        for (job, name) in [
            (base("A.heic"), "A.jpg"),
            (Job { long_edge: Some(4096), ..base("A.heic") }, "A_1.jpg"),
            (Job { heif_to_jpeg: false, ..base("A.heic") }, "A.heic"),
            (base("B.JPEG"), "B.JPEG"),
        ] {
            let saved = export(&job).unwrap();
            assert_eq!((saved.clone(), fs::read(saved).unwrap()), (dst.join(name), original.clone()));
        }
        // Changed, it is written as a JPG, so it is named one.
        assert_eq!(export(&Job { level: 2.0, heif_to_jpeg: false, ..base("A.heic") }).unwrap(), dst.join("A_2.jpg"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn details_are_left_out_and_film_effects_are_saved() {
        let dir = temp_dir("strip");
        let original = sample_jpeg(6);
        fs::write(dir.join("P1.JPG"), &original).unwrap();
        let base = Job { source: dir.join("P1.JPG"), destination: dir.clone(), heif_to_jpeg: true, strip: true, ..Job::default() };
        let open = |job: Job| image::decode(&fs::read(export(&job).unwrap()).unwrap(), None).unwrap();
        // Unchanged: the same coded picture, still marked as turned.
        let kept = open(base.clone());
        assert_eq!((kept.image, kept.orientation, kept.xmp), (image::decode(&original, None).unwrap().image, 6, None));
        assert_eq!(crate::exif::Tiff::new(&kept.exif.unwrap()).unwrap().info().iso, None);
        // Changed: no details at all.
        for format in [Format::Original, Format::WebP(80), Format::Heif] {
            let plain = open(Job { level: 1.0, format, ..base.clone() });
            assert!(plain.exif.is_none() && plain.xmp.is_none(), "{format:?}");
        }
        let film = Adjust { grain: 60.0, halation: 60.0, ..Adjust::default() };
        let saved = open(Job { adjust: film, strip: false, ..base.clone() });
        assert_eq!((saved.image.width, saved.image.height), (80, 120));
        assert_eq!(crate::exif::Tiff::new(saved.exif.as_deref().unwrap()).unwrap().info().iso, Some(800));
        let untouched = open(Job { level: 0.0, format: Format::WebP(100), ..base.clone() });
        assert_ne!(saved.image, untouched.image);
        assert_eq!(fs::read(dir.join("P1.JPG")).unwrap(), original);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn photos_are_saved_as_heif() {
        let dir = temp_dir("to-heif");
        let original = sample_jpeg(6);
        fs::write(dir.join("P1.JPG"), &original).unwrap();
        let base = Job { source: dir.join("P1.JPG"), destination: dir.clone(), format: Format::Heif, heif_to_jpeg: true, ..Job::default() };
        let saved = export(&base).unwrap();
        assert_eq!(saved, dir.join("P1.heic"));
        let whole = fs::read(&saved).unwrap();
        let back = image::decode(&whole, None).unwrap();
        assert_eq!((back.image.width, back.image.height, back.orientation), (80, 120, 1));
        assert_eq!(crate::exif::Tiff::new(back.exif.as_deref().unwrap()).unwrap().info().iso, Some(800));
        assert!(back.xmp.is_some());
        // An unchanged HEIF is the same file again, a changed one a new picture.
        let from = Job { source: saved, ..base };
        assert_eq!(fs::read(export(&from).unwrap()).unwrap(), whole);
        assert_ne!(fs::read(export(&Job { level: 2.0, ..from }).unwrap()).unwrap(), whole);
        assert_eq!(fs::read(dir.join("P1.JPG")).unwrap(), original);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn heif_goes_straight_to_webp() {
        let dir = temp_dir("heif-webp");
        let heic = heic_rs::encode(&heic_rs::Image { data: vec![120; 64 * 48 * 3], width: 64, height: 48, layout: heic_rs::PixelLayout::Rgb8 }, &heic_rs::EncodeOptions::lossy(90)).unwrap();
        fs::write(dir.join("P3.HIF"), &heic).unwrap();
        let job = Job { source: dir.join("P3.HIF"), destination: dir.clone(), format: Format::WebP(72), ..Job::default() };
        let saved = export(&job).unwrap();
        assert_eq!(saved, dir.join("P3.webp"));
        let bytes = fs::read(&saved).unwrap();
        assert!(image::is_webp(&bytes));
        assert_eq!(image::decode(&bytes, None).unwrap().image.width, 64);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2, "no JPG in between");
        fs::remove_dir_all(dir).unwrap();
    }
}
