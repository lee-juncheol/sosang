//! HEIF / HEIC photos (LUMIX and Fujifilm `.HIF`, iPhone `.HEIC`), decoded in pure Rust by
//! `heic-rs`. Normal (SDR) photos keep their colour profile; HLG and PQ photos, which LUMIX
//! records in its HLG Photo mode, are turned into ordinary sRGB with their highlights rolled
//! off, the way an SDR screen would show them.
//!
//! Saving (`encode`) writes 8-bit HEIC. The encoder makes the picture only, so the capture details
//! and the colour profile are added to its file here.

use crate::image::{Decoded, Rgb};
use crate::Error;
use heic_rs::context::Context;
use heic_rs::{DecodeOptions, PixelLayout};

/// True when the bytes start like a HEIF file (an `ftyp` box with a HEIF brand).
pub fn sniff(data: &[u8]) -> bool {
    if data.len() < 16 || &data[4..8] != b"ftyp" {
        return false;
    }
    let size = (u32::from_be_bytes([data[0], data[1], data[2], data[3]]) as usize).clamp(16, data.len());
    const BRANDS: [&[u8; 4]; 8] = [b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx", b"mif1", b"msf1"];
    data[8..size].chunks_exact(4).enumerate().any(|(i, b)| i != 1 && BRANDS.iter().any(|x| &x[..] == b))
}

/// How the decoded samples are encoded.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Transfer {
    Sdr,
    Hlg,
    Pq,
}

pub fn decode(data: &[u8], max_edge: Option<u32>) -> Result<Decoded, Error> {
    let ctx = Context::open(data).map_err(|_| Error::Unreadable)?;
    let primary = ctx.meta.primary;
    let props = ctx.props(primary).map_err(|_| Error::Unreadable)?;
    let nclx = ctx.declared_nclx(primary).ok().flatten();
    let transfer = match nclx.map(|n| n.transfer) {
        Some(18) => Transfer::Hlg,
        Some(16) => Transfer::Pq,
        _ => Transfer::Sdr,
    };
    let wide = nclx.is_some_and(|n| n.primaries == 9);
    let exif = ctx.exif(primary).ok().flatten().map(<[u8]>::to_vec);
    let xmp = ctx.xmp_item(primary).and_then(|id| ctx.item_data(id).ok()).map(|d| d.into_owned());
    let icc = props.icc.map(<[u8]>::to_vec);
    drop(ctx);

    let options = DecodeOptions { layout: PixelLayout::Rgb16, apply_transforms: true, ..DecodeOptions::default() };
    let decoded = heic_rs::decode(data, &options).map_err(|e| match e {
        heic_rs::Error::Unsupported(_) => Error::Unsupported,
        _ => Error::Unreadable,
    })?;
    let (width, height) = (decoded.width as usize, decoded.height as usize);
    let samples: Vec<u16> = decoded.data.chunks_exact(2).map(|b| u16::from_ne_bytes([b[0], b[1]])).collect();
    if samples.len() != width * height * 3 {
        return Err(Error::Unreadable);
    }
    let mut image = if transfer == Transfer::Sdr { to_8bit(&samples, width, height) } else { hdr_to_srgb(&samples, width, height, transfer, wide) };
    if let Some(edge) = max_edge {
        image = crate::image::fit(&image, edge as usize);
    }
    Ok(Decoded {
        image,
        // `irot` / `imir` are already applied; an EXIF orientation tag must not turn it again.
        orientation: 1,
        exif,
        // HDR photos come out as plain sRGB, so their HDR profile no longer applies.
        icc: if transfer == Transfer::Sdr { icc } else { None },
        xmp,
        full_width: width as u32,
        full_height: height as u32,
    })
}

/// HEIC at `quality` (0–100), with Exif (TIFF bytes), ICC and XMP as given.
pub fn encode(image: Rgb, quality: u8, exif: Option<&[u8]>, icc: Option<&[u8]>, xmp: Option<&[u8]>) -> Result<Vec<u8>, Error> {
    let (width, height) = (image.width as u32, image.height as u32);
    let picture = heic_rs::Image { data: image.pixels, width, height, layout: PixelLayout::Rgb8 };
    let file = heic_rs::encode(&picture, &heic_rs::EncodeOptions::lossy(quality)).map_err(|e| match e {
        heic_rs::Error::Unsupported(_) => Error::Unsupported,
        _ => Error::Encode,
    })?;
    drop(picture);
    if exif.is_none() && icc.is_none() && xmp.is_none() {
        return Ok(file);
    }
    with_metadata(&file, exif, icc, xmp).ok_or(Error::Encode)
}

/// The boxes in `data`: kind and content.
fn boxes(mut data: &[u8]) -> Option<Vec<([u8; 4], &[u8])>> {
    let mut found = Vec::new();
    while !data.is_empty() {
        let size = u32::from_be_bytes(data.get(..4)?.try_into().ok()?) as usize;
        found.push((data.get(4..8)?.try_into().ok()?, data.get(8..size)?));
        data = &data[size..];
    }
    Some(found)
}

fn put(out: &mut Vec<u8>, kind: &[u8; 4], content: &[u8]) {
    out.extend_from_slice(&(content.len() as u32 + 8).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(content);
}

/// Add capture details and a colour profile to a file `heic_rs::encode` made: `ftyp`, `meta` and
/// `mdat`, with 16-bit item ids and 32-bit positions. None when it is laid out in another way.
fn with_metadata(file: &[u8], exif: Option<&[u8]>, icc: Option<&[u8]>, xmp: Option<&[u8]>) -> Option<Vec<u8>> {
    let top = boxes(file)?;
    let [(ftyp_kind, ftyp), (meta_kind, meta), (mdat_kind, mdat)] = top[..] else { return None };
    if (&ftyp_kind, &meta_kind, &mdat_kind) != (b"ftyp", b"meta", b"mdat") {
        return None;
    }
    let children = boxes(meta.get(4..)?)?;
    let child = |kind: &[u8; 4]| children.iter().find(|(k, _)| k == kind).map(|(_, content)| *content);
    let primary = child(b"pitm")?.get(4..6)?;
    let iloc = child(b"iloc")?;
    // Positions and lengths of four bytes, no base offset, one stretch per item.
    if iloc.get(..6)? != [0, 0, 0, 0, 0x44, 0] {
        return None;
    }
    let count = u16::from_be_bytes(iloc.get(6..8)?.try_into().ok()?);
    let mut extra: Vec<(&[u8], Vec<u8>)> = Vec::new();
    if let Some(exif) = exif {
        // The number is where the TIFF header starts after it.
        extra.push((b"Exif\0", [&[0, 0, 0, 6], &b"Exif\0\0"[..], exif].concat()));
    }
    if let Some(xmp) = xmp {
        extra.push((b"mime\0application/rdf+xml\0", xmp.to_vec()));
    }
    let ids: Vec<[u8; 2]> = (1..=extra.len() as u16).map(|n| count.checked_add(n).map(u16::to_be_bytes)).collect::<Option<_>>()?;
    let total = (count + extra.len() as u16).to_be_bytes();

    // Everything in `mdat` moves by `shift`, the bytes that `meta` grew.
    let rebuilt = |shift: u32| -> Option<Vec<u8>> {
        let mut out = meta[..4].to_vec();
        for (kind, content) in &children {
            match kind {
                b"iloc" => {
                    let mut body = [&content[..6], &total[..]].concat();
                    for item in content.get(8..)?.chunks(14) {
                        let at = u32::from_be_bytes(item.get(6..10)?.try_into().ok()?).checked_add(shift)?;
                        body.extend_from_slice(&item[..6]);
                        body.extend_from_slice(&at.to_be_bytes());
                        body.extend_from_slice(item.get(10..14)?);
                    }
                    let mut at = u32::try_from(file.len()).ok()?.checked_add(shift)?;
                    for (id, (_, data)) in ids.iter().zip(&extra) {
                        body.extend_from_slice(id);
                        body.extend_from_slice(&[0, 0, 0, 1]);
                        body.extend_from_slice(&at.to_be_bytes());
                        body.extend_from_slice(&(data.len() as u32).to_be_bytes());
                        at = at.checked_add(data.len() as u32)?;
                    }
                    put(&mut out, kind, &body);
                }
                b"iinf" => {
                    let mut body = [content.get(..4)?, &total[..], content.get(6..)?].concat();
                    for (id, (name, _)) in ids.iter().zip(&extra) {
                        // Version 2, hidden: not a picture of its own.
                        put(&mut body, b"infe", &[&[2, 0, 0, 1], &id[..], &[0, 0], name].concat());
                    }
                    put(&mut out, kind, &body);
                    if child(b"iref").is_none() && !extra.is_empty() {
                        put(&mut out, b"iref", &described([0; 4].to_vec(), &ids, primary));
                    }
                }
                b"iref" => put(&mut out, kind, &described(content.to_vec(), &ids, primary)),
                b"iprp" if icc.is_some() => put(&mut out, kind, &with_profile(content, icc?)?),
                _ => put(&mut out, kind, content),
            }
        }
        Some(out)
    };
    let shift = u32::try_from(rebuilt(0)?.len().checked_sub(meta.len())?).ok()?;
    let mut out = Vec::with_capacity(file.len() + shift as usize + extra.iter().map(|e| e.1.len()).sum::<usize>());
    put(&mut out, b"ftyp", ftyp);
    put(&mut out, b"meta", &rebuilt(shift)?);
    let size = mdat.len() + 8 + extra.iter().map(|e| e.1.len()).sum::<usize>();
    out.extend_from_slice(&u32::try_from(size).ok()?.to_be_bytes());
    out.extend_from_slice(b"mdat");
    out.extend_from_slice(mdat);
    for (_, data) in &extra {
        out.extend_from_slice(data);
    }
    Some(out)
}

/// `iref` with a line for each item in `ids`: it describes the `primary` picture.
fn described(mut iref: Vec<u8>, ids: &[[u8; 2]], primary: &[u8]) -> Vec<u8> {
    for id in ids {
        put(&mut iref, b"cdsc", &[&id[..], &[0, 1], primary].concat());
    }
    iref
}

/// `iprp` with an ICC profile on every picture that has a coded colour description. That one stays
/// for its YUV matrix and leaves the colours themselves to the profile.
fn with_profile(iprp: &[u8], icc: &[u8]) -> Option<Vec<u8>> {
    let parts = boxes(iprp)?;
    let [(ipco_kind, ipco), (ipma_kind, ipma)] = parts[..] else { return None };
    if (&ipco_kind, &ipma_kind) != (b"ipco", b"ipma") {
        return None;
    }
    let props = boxes(ipco)?;
    let coded = props.iter().position(|(kind, content)| kind == b"colr" && content.starts_with(b"nclx"))? as u8 + 1;
    let profile = u8::try_from(props.len() + 1).ok().filter(|&n| n < 0x80)?;
    let mut list = Vec::with_capacity(ipco.len() + icc.len() + 12);
    for (kind, content) in &props {
        if kind == b"colr" && content.starts_with(b"nclx") {
            // Primaries and transfer 2: not stated here.
            put(&mut list, kind, &[b"nclx", &[0, 2, 0, 2][..], content.get(8..)?].concat());
        } else {
            put(&mut list, kind, content);
        }
    }
    put(&mut list, b"colr", &[b"prof", icc].concat());
    let mut uses = ipma.get(..8)?.to_vec();
    let mut rest = &ipma[8..];
    while !rest.is_empty() {
        let n = *rest.get(2)? as usize;
        let own = rest.get(3..3 + n)?;
        let has = own.iter().any(|p| p & 0x7F == coded);
        uses.extend_from_slice(&rest[..2]);
        uses.push((n + has as usize) as u8);
        uses.extend_from_slice(own);
        if has {
            uses.push(profile);
        }
        rest = &rest[3 + n..];
    }
    let mut out = Vec::with_capacity(list.len() + uses.len() + 16);
    put(&mut out, b"ipco", &list);
    put(&mut out, b"ipma", &uses);
    Some(out)
}

fn to_8bit(samples: &[u16], width: usize, height: usize) -> Rgb {
    Rgb { width, height, pixels: samples.iter().map(|&v| ((v as u32 * 255 + 32_767) / 65_535) as u8).collect() }
}

/// HLG: signal → scene light (BT.2100 inverse OETF).
fn hlg_to_scene(e: f32) -> f32 {
    const A: f32 = 0.178_832_77;
    const B: f32 = 0.284_668_92;
    const C: f32 = 0.559_910_7;
    if e <= 0.5 { e * e / 3.0 } else { (((e - C) / A).exp() + B) / 12.0 }
}

/// PQ: signal → display light in units of 10 000 cd/m².
fn pq_to_display(e: f32) -> f32 {
    const M1: f32 = 0.159_301_76;
    const M2: f32 = 78.843_75;
    const C1: f32 = 0.835_937_5;
    const C2: f32 = 18.851_563;
    const C3: f32 = 18.6875;
    let p = e.max(0.0).powf(1.0 / M2);
    ((p - C1).max(0.0) / (C2 - C3 * p)).powf(1.0 / M1)
}

/// Reference (paper) white in BT.2408: 203 cd/m², which HLG puts at 75 % signal.
const REFERENCE_WHITE: f32 = 203.0;
/// Where the highlight roll-off starts, relative to reference white.
const KNEE: f32 = 0.75;

/// Above the knee, compress smoothly so very bright light approaches white without clipping.
fn roll_off(v: f32) -> f32 {
    if v <= KNEE { v } else { KNEE + (1.0 - KNEE) * (1.0 - (-(v - KNEE) / (1.0 - KNEE)).exp()) }
}

fn srgb_encode(v: f32) -> u8 {
    let v = v.clamp(0.0, 1.0);
    let e = if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 };
    (e * 255.0).round() as u8
}

/// BT.2020 → BT.709 primaries, linear light.
const BT2020_TO_709: [[f32; 3]; 3] = [[1.660_491, -0.587_641_1, -0.072_849_9], [-0.124_550_5, 1.132_899_9, -0.008_349_4], [-0.018_150_8, -0.100_578_9, 1.118_729_7]];

/// HLG or PQ (BT.2020 when `wide`) → sRGB with reference white at 1.0 and soft highlights.
fn hdr_to_srgb(samples: &[u16], width: usize, height: usize, transfer: Transfer, wide: bool) -> Rgb {
    let mut out = Rgb::new(width, height);
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(1, 16);
    let per = (width * height).div_ceil(threads) * 3;
    std::thread::scope(|scope| {
        for (chunk, src) in out.pixels.chunks_mut(per).zip(samples.chunks(per)) {
            scope.spawn(move || {
                for (px, s) in chunk.chunks_exact_mut(3).zip(src.chunks_exact(3)) {
                    let e = [s[0] as f32 / 65_535.0, s[1] as f32 / 65_535.0, s[2] as f32 / 65_535.0];
                    let mut rgb = match transfer {
                        Transfer::Hlg => {
                            // Scene light, then the BT.2100 OOTF for a 1000 cd/m² display (γ 1.2).
                            let scene = e.map(hlg_to_scene);
                            let ys = 0.2627 * scene[0] + 0.678 * scene[1] + 0.0593 * scene[2];
                            let gain = ys.max(1e-6).powf(0.2) * 1000.0 / REFERENCE_WHITE;
                            scene.map(|v| v * gain)
                        }
                        _ => e.map(|v| pq_to_display(v) * 10_000.0 / REFERENCE_WHITE),
                    };
                    if wide {
                        let m = BT2020_TO_709;
                        rgb = [0, 1, 2].map(|i| m[i][0] * rgb[0] + m[i][1] * rgb[1] + m[i][2] * rgb[2]);
                    }
                    // Roll off on brightness and keep the hue by scaling all three channels together.
                    let y = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]).max(0.0);
                    let scale = if y > KNEE { roll_off(y) / y } else { 1.0 };
                    for i in 0..3 {
                        // A channel still over 1 after scaling (a saturated bright colour) drifts towards white.
                        let v = (rgb[i] * scale).max(0.0);
                        px[i] = srgb_encode(v);
                    }
                }
            });
        }
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One coded picture and a grid of tiles: details, profile and pixels all come back.
    #[test]
    fn a_saved_heif_keeps_its_details() {
        let icc = moxcms::ColorProfile::new_display_p3().encode().unwrap();
        let exif: Vec<u8> = b"II*\0\x08\0\0\0\0\0\0\0\0\0".to_vec();
        let xmp = b"<x:xmpmeta>rating</x:xmpmeta>";
        for (width, height) in [(65, 47), (1100, 700)] {
            let mut picture = Rgb::new(width, height);
            for (i, p) in picture.pixels.chunks_exact_mut(3).enumerate() {
                p.copy_from_slice(&[(i % width * 255 / width) as u8, (i / width * 255 / height) as u8, 90]);
            }
            let plain = decode(&encode(picture.clone(), 90, None, None, None).unwrap(), None).unwrap();
            assert!(plain.exif.is_none() && plain.icc.is_none() && plain.xmp.is_none());
            for (exif, icc, xmp) in [(Some(&exif[..]), Some(&icc[..]), Some(&xmp[..])), (Some(&exif[..]), None, None), (None, Some(&icc[..]), None), (None, None, Some(&xmp[..]))] {
                let file = encode(picture.clone(), 90, exif, icc, xmp).unwrap();
                assert!(sniff(&file));
                let back = decode(&file, None).unwrap();
                assert_eq!((back.exif.as_deref(), back.icc.as_deref(), back.xmp.as_deref()), (exif, icc, xmp), "{width}");
                assert!(back.image == plain.image, "the pixels are the same with and without details");
            }
            let far = plain.image.pixels.iter().zip(&picture.pixels).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
            assert!(far <= 12, "{width}: {far}");
        }
    }

    #[test]
    fn recognises_heif_brands_only() {
        let mut box_ = vec![0, 0, 0, 24];
        box_.extend_from_slice(b"ftypheic\0\0\0\0mif1heic");
        assert!(sniff(&box_));
        let mut avif = vec![0, 0, 0, 20];
        avif.extend_from_slice(b"ftypavif\0\0\0\0avif");
        assert!(!sniff(&avif));
        assert!(!sniff(&[0xFF, 0xD8, 0xFF, 0xE1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    }

    #[test]
    fn hlg_reference_white_lands_on_white_and_highlights_roll_off() {
        // 75 % HLG grey is reference white: it should come out near sRGB white, not clipped early.
        let level = |v: f32| (v * 65_535.0).round() as u16;
        let grey = |v: f32| hdr_to_srgb(&[level(v); 3], 1, 1, Transfer::Hlg, true).pixels[0];
        assert!((225..=245).contains(&grey(0.75)), "{}", grey(0.75));
        assert!(grey(0.5) < grey(0.75) && grey(0.75) < grey(0.9) && grey(0.9) <= grey(1.0));
        assert!(grey(0.0) == 0 && grey(1.0) >= 250);
        // Mid-grey HLG (about 38 %) stays a mid tone.
        assert!((90..=150).contains(&grey(0.38)), "{}", grey(0.38));
    }

    #[test]
    fn sdr_samples_scale_to_8_bit() {
        assert_eq!(to_8bit(&[0, 32_896, 65_535], 1, 1).pixels, [0, 128, 255]);
    }
}
