//! HEIF / HEIC photos (LUMIX and Fujifilm `.HIF`, iPhone `.HEIC`), decoded in pure Rust by
//! `heic-rs`. Normal (SDR) photos keep their colour profile; HLG and PQ photos, which LUMIX
//! records in its HLG Photo mode, are turned into ordinary sRGB with their highlights rolled
//! off, the way an SDR screen would show them.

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
