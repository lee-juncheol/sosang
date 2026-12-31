//! Taking the capture details (Exif, XMP, IPTC, comments, embedded extra pictures) out of a photo
//! file without touching its picture. The colour profile and the way up stay.

use crate::exif::Tiff;
use crate::image::is_webp;
use heic_rs::context::Context;
use heic_rs::meta::iloc::Construction;
use std::ops::Range;

/// The file without its capture details; `None` when that takes a new encoding.
pub fn strip(data: &[u8]) -> Option<Vec<u8>> {
    if crate::heif::sniff(data) {
        heif(data)
    } else if is_webp(data) {
        webp(data)
    } else {
        jpeg(data)
    }
}

/// The colour profile to write once the Exif data, where cameras mark Adobe RGB, is gone.
pub fn adobe_profile(exif: Option<&[u8]>) -> Option<Vec<u8>> {
    exif.and_then(Tiff::new).filter(Tiff::is_adobe_rgb).and_then(|_| moxcms::ColorProfile::new_adobe_rgb().encode().ok())
}

/// An Exif block that only says which way up the picture is; none for one that is upright.
fn turned(orientation: u16) -> Option<Vec<u8>> {
    let [high, low] = orientation.to_be_bytes();
    (orientation != 1).then(|| vec![b'M', b'M', 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, high, low, 0, 0, 0, 0, 0, 0])
}

fn segment(out: &mut Vec<u8>, marker: u8, parts: &[&[u8]]) {
    let length = parts.iter().map(|p| p.len()).sum::<usize>() + 2;
    out.extend([0xFF, marker]);
    out.extend((length as u16).to_be_bytes());
    parts.iter().for_each(|p| out.extend_from_slice(p));
}

const ICC: &[u8] = b"ICC_PROFILE\0";

fn jpeg(data: &[u8]) -> Option<Vec<u8>> {
    if !data.starts_with(&[0xFF, 0xD8]) {
        return None;
    }
    let (mut head, mut rest) = (vec![0xFF, 0xD8], Vec::with_capacity(data.len()));
    let (mut exif, mut has_icc) = (None, false);
    let mut i = 2;
    loop {
        // A file may end without its end marker; its picture is complete all the same.
        let Some(&marker) = data.get(i + 1) else { break };
        if data[i] != 0xFF {
            return None;
        }
        match marker {
            0xFF => { i += 1; continue }
            0xD9 => break,
            0x01 | 0xD0..=0xD8 => { i += 2; continue }
            _ => {}
        }
        let length = u16::from_be_bytes([*data.get(i + 2)?, *data.get(i + 3)?]) as usize;
        let end = i + 2 + length;
        let body = data.get(i + 4..end)?;
        match marker {
            0xE0 if body.starts_with(b"JFIF\0") => head.extend_from_slice(&data[i..end]),
            0xE1 if exif.is_none() && body.starts_with(b"Exif\0\0") => exif = Some(&body[6..]),
            0xE2 if body.starts_with(ICC) => { has_icc = true; rest.extend_from_slice(&data[i..end]) }
            0xEE if body.starts_with(b"Adobe") => rest.extend_from_slice(&data[i..end]),
            0xE0..=0xEF | 0xFE => {}
            _ => rest.extend_from_slice(&data[i..end]),
        }
        i = end;
        if marker == 0xDA {
            // The coded picture runs to the next real marker.
            let from = i;
            while data.get(i).is_some_and(|&b| b != 0xFF || matches!(data.get(i + 1), Some(0 | 0xD0..=0xD7))) {
                i += 1;
            }
            rest.extend_from_slice(&data[from..i]);
        }
    }
    // Whatever follows the end marker (previews, a phone's film) has details of its own.
    rest.extend([0xFF, 0xD9]);
    if let Some(turn) = turned(exif.and_then(Tiff::new).map_or(1, |t| t.orientation())) {
        segment(&mut head, 0xE1, &[b"Exif\0\0", &turn]);
    }
    if let Some(icc) = adobe_profile(exif).filter(|_| !has_icc) {
        segment(&mut head, 0xE2, &[ICC, &[1, 1], &icc]);
    }
    head.append(&mut rest);
    Some(head)
}

fn webp(data: &[u8]) -> Option<Vec<u8>> {
    let mut body = b"WEBP".to_vec();
    let (mut orientation, mut flags) = (1, None);
    let mut at = 12;
    while at + 8 <= data.len() {
        let size = u32::from_le_bytes(data[at + 4..at + 8].try_into().ok()?) as usize;
        let content = data.get(at + 8..at.checked_add(8)?.checked_add(size)?)?;
        let next = (at + 8 + size + (size & 1)).min(data.len());
        match &data[at..at + 4] {
            b"EXIF" => orientation = Tiff::new(content.strip_prefix(b"Exif\0\0").unwrap_or(content)).map_or(1, |t| t.orientation()),
            kind @ (b"VP8X" | b"ICCP" | b"ANIM" | b"ANMF" | b"ALPH" | b"VP8 " | b"VP8L") => {
                if kind == b"VP8X" {
                    flags = Some(body.len() + 8);
                }
                body.extend_from_slice(&data[at..next]);
                if (next - at) % 2 == 1 {
                    body.push(0);
                }
            }
            _ => {}
        }
        at = next;
    }
    if let Some(flags) = flags {
        *body.get_mut(flags)? &= !0x0C;
        if let Some(turn) = turned(orientation) {
            body[flags] |= 0x08;
            body.extend_from_slice(b"EXIF");
            body.extend_from_slice(&(turn.len() as u32).to_le_bytes());
            body.extend_from_slice(&turn);
        }
    }
    let mut out = b"RIFF".to_vec();
    out.extend_from_slice(&(body.len() as u32).to_le_bytes());
    out.append(&mut body);
    Some(out)
}

/// An Exif item and an XMP packet that say nothing.
const NO_EXIF: [u8; 18] = [0, 0, 0, 0, b'M', b'M', 0, 42, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0];
const NO_XMP: &[u8] = b"<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"/>";

/// The details keep their place in the file, emptied, so that nothing else has to move.
fn heif(data: &[u8]) -> Option<Vec<u8>> {
    let ctx = Context::open(data).ok()?;
    let mut empty: Vec<(Range<usize>, &[u8])> = Vec::new();
    for item in &ctx.meta.items {
        match &item.item_type {
            b"Exif" | b"mime" => {}
            // Coded pictures and how they are put together.
            b"hvc1" | b"grid" | b"iden" | b"tmap" => continue,
            _ => return None,
        }
        let place = ctx.meta.location(item.id)?;
        for (n, extent) in place.extents.iter().enumerate() {
            let base = match place.construction {
                Construction::File => 0,
                Construction::Idat => (ctx.meta.idat?.as_ptr() as usize).checked_sub(data.as_ptr() as usize)?,
                Construction::Item => return None,
            };
            let from = base.checked_add(usize::try_from(place.base_offset.checked_add(extent.offset)?).ok()?)?;
            let to = from.checked_add(usize::try_from(extent.length).ok()?)?;
            if extent.length == 0 || to > data.len() {
                return None;
            }
            let left: &[u8] = match (n, &item.item_type) {
                (0, b"Exif") => &NO_EXIF,
                (0, _) => NO_XMP,
                _ => &[],
            };
            empty.push((from..to, left));
        }
    }
    let mut out = data.to_vec();
    for (place, left) in empty {
        let bytes = &mut out[place];
        bytes.fill(if left == NO_EXIF { 0 } else { b' ' });
        if let Some(start) = bytes.get_mut(..left.len()) {
            start.copy_from_slice(left);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::image::{self, Rgb};

    fn has(data: &[u8], text: &[u8]) -> bool {
        data.windows(text.len()).any(|w| w == text)
    }

    fn picture() -> Rgb {
        let mut p = Rgb::new(64, 48);
        p.pixels.iter_mut().enumerate().for_each(|(i, v)| *v = (i * 7 % 256) as u8);
        p
    }

    #[test]
    fn a_jpg_loses_its_details_and_keeps_its_picture_profile_and_way_up() {
        let tiff = crate::exif::tests::sample_tiff(true, 6, &[0xFF, 0xD8, 0, 0]);
        let icc = moxcms::ColorProfile::new_display_p3().encode().unwrap();
        let mut whole = image::encode_jpeg(&picture(), 90, Some(&tiff), Some(&icc), Some(b"<x:xmpmeta secret/>")).unwrap();
        whole.extend_from_slice(b"\xFF\xD8 secret film after the end");
        let clean = strip(&whole).unwrap();
        let (a, b) = (image::decode(&whole, None).unwrap(), image::decode(&clean, None).unwrap());
        assert_eq!(a.image, b.image);
        assert_eq!((b.orientation, b.icc.as_deref(), b.xmp), (6, Some(&icc[..]), None));
        let left = b.exif.unwrap();
        assert_eq!((left.len(), Tiff::new(&left).unwrap().info().iso), (26, None));
        assert!(!has(&clean, b"secret"));
        let upright = strip(&image::encode_jpeg(&picture(), 90, None, None, None).unwrap()).unwrap();
        assert!(image::decode(&upright, None).unwrap().exif.is_none());
        assert!(strip(b"abc").is_none() && strip(&whole[..40]).is_none());
    }

    #[test]
    fn a_webp_loses_its_details() {
        let tiff = crate::exif::tests::sample_tiff(true, 1, &[0xFF, 0xD8, 0, 0]);
        let icc = moxcms::ColorProfile::new_display_p3().encode().unwrap();
        let whole = image::encode_webp(&picture(), 90, Some(&tiff), Some(&icc), Some(b"secret")).unwrap();
        let clean = strip(&whole).unwrap();
        let (a, b) = (image::decode(&whole, None).unwrap(), image::decode(&clean, None).unwrap());
        assert_eq!(a.image, b.image);
        assert!(b.exif.is_none() && b.xmp.is_none() && b.icc == Some(icc) && !has(&clean, b"secret"));
    }

    #[test]
    fn a_plain_heif_stays_readable() {
        let p = picture();
        let heic = heic_rs::encode(&heic_rs::Image { data: p.pixels, width: 64, height: 48, layout: heic_rs::PixelLayout::Rgb8 }, &heic_rs::EncodeOptions::lossy(90)).unwrap();
        assert_eq!(strip(&heic).unwrap(), heic);
    }

    /// A small HEIC written by macOS from a JPG with a camera name, a place and a rating.
    #[test]
    fn a_heif_loses_its_details_in_place() {
        let whole = include_bytes!("../tests/fixtures/details.heic");
        let clean = strip(whole).unwrap();
        let (a, b) = (image::decode(whole, None).unwrap(), image::decode(&clean, None).unwrap());
        assert!(a.exif.as_deref().and_then(Tiff::new).unwrap().info().iso == Some(800) && a.xmp.is_some());
        assert_eq!((clean.len(), &b.image, &b.icc), (whole.len(), &a.image, &a.icc));
        assert_eq!(b.exif.as_deref().and_then(Tiff::new).unwrap().info().iso, None);
        assert!(has(whole, b"Panasonic") && !has(&clean, b"Panasonic") && !has(&clean, b"Rating"));
    }
}
