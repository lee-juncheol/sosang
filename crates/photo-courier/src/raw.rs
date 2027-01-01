//! RAW development of LUMIX RW2 and DNG files: decode, bring the sensor data to scene-linear V-Gamut,
//! adjust, encode as V-Log and apply the look's cube. The preview runs the same formulas in a
//! WebGL shader (`src/rawDevelop.ts`); change both together. Finished pictures (JPG, HEIF, WebP) go
//! the same way after `rendered_light`.

use crate::camera_look::{self, Look, Match};
use crate::denoise;
use crate::effects::{self, Detail, Effects};
use crate::film::{self, Grain, Halation, Tones};
use crate::image::{self, Rgb};
use crate::{exif, Error};
use crate::dng::{self, Dng};
use rawler::decoders::RawDecodeParams;
use rawler::rawsource::RawSource;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// Scene-linear gain that puts the raw data where the camera's own exposure places it (18 % grey
/// near 10 % of the white level). Measured on DC-S1M2 files.
const BASE_GAIN: f32 = 1.8;
/// `BaselineExposure` that Adobe gives DC-S1M2 files; a DNG is as much brighter or darker than
/// `BASE_GAIN` as its own value differs, so the same photo looks the same as RW2 and as DNG.
const BASE_EXPOSURE: f32 = -0.15;
/// Preview values are stored as `linear / RANGE` in 16 bits, unless `Linear::range` is larger.
pub const RANGE: f32 = 4.0;
/// Stops that i.Dynamic (low, standard, high) adds at −7, −6 … +2 stops from 18 % grey. Medians of
/// 120 DC-S1M2 photos each, RW2 against the camera's own JPG.
const DYNAMIC: [[f32; 10]; 3] = [
    [0.62, 0.62, 0.62, 0.60, 0.59, 0.42, 0.21, 0.05, 0.0, 0.0],
    [0.92, 0.92, 0.87, 0.85, 0.80, 0.59, 0.33, 0.11, 0.0, 0.0],
    [1.30, 1.30, 1.26, 1.27, 1.21, 0.92, 0.55, 0.21, 0.03, 0.0],
];
pub(crate) const LUMA: [f32; 3] = [0.2126, 0.7152, 0.0722];
/// The AI result of the last file, so changing sliders does not run the model again.
static DENOISED: Mutex<Option<(PathBuf, Option<std::time::SystemTime>, Arc<Vec<u16>>)>> = Mutex::new(None);

#[derive(Debug, Clone, Copy, Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Develop {
    /// EV.
    pub exposure: f32,
    /// −100…+100 each.
    pub highlights: f32,
    pub shadows: f32,
    pub temperature: f32,
    pub tint: f32,
    pub contrast: f32,
    pub whites: f32,
    pub blacks: f32,
    /// Texture, clarity and dehaze work from maps of the unadjusted picture (`effects::Detail`).
    pub texture: f32,
    pub clarity: f32,
    pub dehaze: f32,
    pub sharpen: f32,
    pub noise: f32,
    pub color_noise: f32,
    /// 0…100, how much of the AI noise reduced picture is used.
    pub denoise: f32,
}

impl Develop {
    pub fn clamped(self) -> Self {
        let c = |v: f32, limit: f32| if v.is_finite() { v.clamp(-limit, limit) } else { 0.0 };
        Develop {
            exposure: c(self.exposure, 3.0),
            highlights: c(self.highlights, 100.0),
            shadows: c(self.shadows, 100.0),
            temperature: c(self.temperature, 100.0),
            tint: c(self.tint, 100.0),
            contrast: c(self.contrast, 100.0),
            whites: c(self.whites, 100.0),
            blacks: c(self.blacks, 100.0),
            texture: c(self.texture, 100.0),
            clarity: c(self.clarity, 100.0),
            dehaze: c(self.dehaze, 100.0),
            sharpen: c(self.sharpen, 100.0).max(0.0),
            noise: c(self.noise, 100.0).max(0.0),
            color_noise: c(self.color_noise, 100.0).max(0.0),
            denoise: c(self.denoise, 100.0).max(0.0),
        }
    }

    fn white_balance(&self) -> [f32; 3] {
        let (t, i) = (self.temperature / 100.0, self.tint / 100.0);
        let g = [(0.5 * t).exp2(), (-0.3 * i).exp2(), (-0.5 * t).exp2()];
        let y = g[0] * LUMA[0] + g[1] * LUMA[1] + g[2] * LUMA[2];
        [g[0] / y, g[1] / y, g[2] / y]
    }

    /// The numbers of the tone formula for one photo. Strengths and ranges were fitted to
    /// Lightroom's results at −100 and +100 on LUMIX files.
    pub fn stages(&self, tone: &Tone) -> Stages {
        let by = |value: f32, minus: f32, plus: f32| value / 100.0 * if value < 0.0 { minus } else { plus };
        let down = self.whites < 0.0;
        let middle = 0.8 * ((tone.middle + self.exposure).clamp(-3.0, 1.0) + 1.4);
        Stages {
            gain: self.exposure.exp2(),
            middle,
            // Clarity upwards also steepens the whole picture around a level that follows its brightness.
            clarity_up: self.clarity.max(0.0) / 100.0 * 1.9,
            clarity_down: self.clarity.max(0.0) / 100.0 * 2.1,
            clarity_pivot: (1.9 + 3.0 * (tone.middle + self.exposure)).clamp(-6.0, 0.0),
            // The dark controls follow the photo's brightness less than the bright ones.
            dark: middle * 0.6,
            highlights: by(self.highlights, 1.3, 1.2),
            shadows: by(self.shadows, 1.5, 1.22),
            // Upwards, 100 brings the brightest parts to white.
            whites: by(self.whites, 0.6, (3.45 - tone.bright - self.exposure).clamp(0.5, 4.0)),
            whites_from: if down { 2.8 } else { 7.0 },
            whites_over: if down { 7.0 } else { 4.0 },
            blacks: by(self.blacks, 3.8, 1.35),
            contrast_dark: by(self.contrast, 2.9, 8.0),
            contrast_light: by(self.contrast, 1.7, 2.6),
        }
    }

    /// Scene-linear V-Gamut in, adjusted scene-linear out.
    pub fn apply(&self, wb: [f32; 3], k: &Stages, rgb: [f32; 3]) -> [f32; 3] {
        let c = [rgb[0] * wb[0], rgb[1] * wb[1], rgb[2] * wb[2]];
        // Controls at zero change nothing, and their logarithms are most of the time a save takes.
        let bends = k.blacks != 0.0 || k.contrast_dark != 0.0 || k.contrast_light != 0.0;
        if !bends && k.highlights == 0.0 && k.shadows == 0.0 && k.whites == 0.0 && k.clarity_up == 0.0 && k.clarity_down == 0.0 {
            return c.map(|x| x * k.gain);
        }
        let y = (c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2]) * k.gain;
        let level = (y.max(1e-6) / 0.18).log2();
        let steeper = k.clarity_up * smooth((level - k.clarity_pivot) / 7.0) * smooth((1.3 - level) / 5.0) - k.clarity_down * smooth((k.clarity_pivot - level) / 4.5);
        let s = level + steeper - k.middle;
        let first = k.highlights * smooth((s + 2.9) / 5.0) + k.shadows * smooth((-0.2 - s - k.dark) / 4.5);
        // Each stage keeps darker darker, so it works on what the one before it made.
        let t = s + first;
        let gain = k.gain * (steeper + first + k.whites * smooth((t + k.whites_from) / k.whites_over)).exp2();
        if !bends {
            return c.map(|x| x * gain);
        }
        // Blacks and contrast bend each channel by itself, so steeper is also more colourful.
        c.map(|x| {
            let x = x * gain;
            let v = (x.max(1e-6) / 0.18).log2();
            let second = k.blacks * smooth((2.4 - v + k.middle - k.dark) / 7.0);
            // Contrast turns around the same grey in every photo.
            let u = v + second;
            x * (second + k.contrast_light * smooth((u - 0.3) / 3.5) - k.contrast_dark * smooth((0.3 - u) / 7.0)).exp2()
        })
    }
}

/// How bright a photo is before any adjustment, in stops from 18 % grey: its median and the
/// level that 1 % of it is above. The tone controls work relative to these, as Lightroom's do.
#[derive(Debug, Clone, Copy)]
pub struct Tone {
    pub middle: f32,
    pub bright: f32,
}

impl Default for Tone {
    fn default() -> Self {
        Tone { middle: -1.4, bright: 0.6 }
    }
}

impl Tone {
    /// From a small scene-linear copy of the picture.
    pub fn of(picture: &[[f32; 3]]) -> Self {
        let mut light: Vec<f32> = picture.iter().map(|c| c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2]).collect();
        if light.is_empty() {
            return Tone::default();
        }
        light.sort_unstable_by(f32::total_cmp);
        let at = |part: f64| (light[((light.len() - 1) as f64 * part) as usize].max(1e-6) / 0.18).log2();
        Tone { middle: at(0.5), bright: at(0.99) }
    }
}

/// See `Develop::stages`; `toneStages` in `src/rawDevelop.ts` holds the same numbers.
#[derive(Debug, Clone, Copy)]
pub struct Stages {
    gain: f32,
    middle: f32,
    clarity_up: f32,
    clarity_down: f32,
    clarity_pivot: f32,
    dark: f32,
    highlights: f32,
    shadows: f32,
    whites: f32,
    whites_from: f32,
    whites_over: f32,
    blacks: f32,
    contrast_dark: f32,
    contrast_light: f32,
}

/// Stops from a table over −7…+2 stops from 18 % grey.
pub(crate) fn curve(level: f32, table: &[f32; 10]) -> f32 {
    let x = (level + 7.0).clamp(0.0, 9.0);
    let i = (x as usize).min(8);
    let at = |i: isize| table[i.clamp(0, 9) as usize];
    let (t, i) = (x - i as f32, i as isize);
    // Catmull-Rom, so the curve has no corners.
    let (a, b, c, d) = (at(i - 1), at(i), at(i + 1), at(i + 2));
    b + 0.5 * t * (c - a + t * (2.0 * a - 5.0 * b + 4.0 * c - d + t * (3.0 * (b - c) + d - a)))
}

/// How much brighter i.Dynamic makes a colour of `level` stops from 18 % grey, as a factor.
fn dynamic_gain(level: f32, table: &[f32; 10]) -> f32 {
    curve(level, table).max(0.0).exp2()
}

fn smooth(x: f32) -> f32 {
    let x = x.clamp(0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

/// Panasonic's published V-Log curve.
pub fn vlog(x: f32) -> f32 {
    if x < 0.01 {
        5.6 * x + 0.125
    } else {
        0.241514 * (x + 0.00873).log10() + 0.598206
    }
}

/// A 3D LUT over V-Log input, red running fastest.
pub struct Cube {
    size: usize,
    table: Vec<f32>,
}

impl Cube {
    pub fn new(table: Vec<f32>) -> Result<Self, Error> {
        let size = (table.len() as f64 / 3.0).cbrt().round() as usize;
        if !(2..=65).contains(&size) || size * size * size * 3 != table.len() {
            return Err(Error::Unsupported);
        }
        Ok(Cube { size, table })
    }

    /// For the grain. Matches `tonesOf` in `src/filmEffects.ts`.
    fn tones(&self) -> Tones {
        let end = self.table.len() - 3;
        let at = |i: usize| [self.table[i], self.table[i + 1], self.table[i + 2]];
        let grey = self.table.chunks_exact(3).all(|c| c[0].max(c[1]).max(c[2]) - c[0].min(c[1]).min(c[2]) < 0.03);
        Tones { black: at(0), white: at(end), grey }
    }

    /// Tetrahedral interpolation.
    pub(crate) fn sample(&self, p: [f32; 3]) -> [f32; 3] {
        let n = self.size;
        let mut cell = [0usize; 3];
        let mut f = [0f32; 3];
        for k in 0..3 {
            let at = p[k].clamp(0.0, 1.0) * (n - 1) as f32;
            cell[k] = (at as usize).min(n - 2);
            f[k] = at - cell[k] as f32;
        }
        let stride = [3, n * 3, n * n * 3];
        // Largest fraction first. Looked up, because a branch here is wrong half the time.
        const ORDER: [[usize; 3]; 8] = [[2, 1, 0], [2, 0, 1], [1, 2, 0], [0, 1, 2], [2, 1, 0], [0, 2, 1], [1, 0, 2], [0, 1, 2]];
        let order = ORDER[(f[0] >= f[1]) as usize | ((f[1] >= f[2]) as usize) << 1 | ((f[0] >= f[2]) as usize) << 2];
        let at0 = cell[0] * stride[0] + cell[1] * stride[1] + cell[2] * stride[2];
        let at1 = at0 + stride[order[0]];
        let at2 = at1 + stride[order[1]];
        let at3 = at2 + stride[order[2]];
        let (high, middle, low) = (f[order[0]], f[order[1]], f[order[2]]);
        let mut out = [0f32; 3];
        for (at, weight) in [(at0, 1.0 - high), (at1, high - middle), (at2, middle - low), (at3, low)] {
            let corner = &self.table[at..at + 3];
            for k in 0..3 {
                out[k] += corner[k] * weight;
            }
        }
        out
    }
}

/// Lens distortion correction from the values the camera writes into the RW2 (IFD0 tag
/// 0x0119; layout as documented by ExifTool). With radii normalised to the half diagonal, a
/// point at `rd` on the sensor belongs at `scale·(rd + a·rd³ + b·rd⁵ + c·rd⁷)` in the corrected
/// picture; this matches the camera's own JPG to the pixel on DC-S1M2 files.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Lens {
    a: f64,
    b: f64,
    c: f64,
    scale: f64,
}

impl Lens {
    pub fn read(data: &[u8]) -> Option<Self> {
        Self::parse(ifd0_value(data, 0x0119)?)
    }

    fn parse(info: &[u8]) -> Option<Self> {
        let v = |i: usize| info.get(i * 2..i * 2 + 2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f64 / 32768.0);
        let lens = Lens { a: v(8)?, b: v(4)?, c: v(11)?, scale: 1.0 / (1.0 + v(5)?) };
        let on = info.get(14)? & 0x0f == 1;
        let sane = lens.scale > 0.5 && lens.scale < 2.0 && lens.a.abs() < 0.5 && lens.b.abs() < 0.5 && lens.c.abs() < 0.5;
        (on && sane && lens != Lens { a: 0.0, b: 0.0, c: 0.0, scale: 1.0 }).then_some(lens)
    }

    fn forward(&self, r: f64) -> f64 {
        let r2 = r * r;
        self.scale * r * (1.0 + r2 * (self.a + r2 * (self.b + r2 * self.c)))
    }

    /// The sensor radius shown at corrected radius `ru`.
    fn source(&self, ru: f64) -> f64 {
        let mut r = ru;
        for _ in 0..30 {
            r += ru - self.forward(r);
        }
        r
    }
}

/// Where the distortion values come from.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Correction {
    Camera(Lens),
    /// The centre (fractions of the picture), half the diagonal it counts in (in halves of the
    /// picture's own) and the factors of a DNG.
    Dng { center: (f64, f64), half: f64, k: [f64; 4] },
}

/// Where each pixel of a corrected `width`×`height` picture comes from.
struct Warp {
    center: (f64, f64),
    half: f64,
    /// source radius / corrected radius, sampled over the corrected radius 0…1.
    ratio: Vec<f64>,
}

impl Warp {
    const STEPS: usize = 1024;

    fn new(correction: Correction, width: usize, height: usize) -> Self {
        let ratio = (0..=Self::STEPS)
            .map(|i| {
                let ru = (i.max(1)) as f64 / Self::STEPS as f64;
                match correction {
                    Correction::Camera(lens) => lens.source(ru) / ru,
                    Correction::Dng { k, .. } => k[0] + ru * ru * (k[1] + ru * ru * (k[2] + ru * ru * k[3])),
                }
            })
            .collect();
        let (w, h) = (width as f64, height as f64);
        let (center, of) = match correction {
            Correction::Camera(_) => ((0.5, 0.5), 1.0),
            Correction::Dng { center, half, .. } => (center, half),
        };
        Warp { center: (w * center.0, h * center.1), half: (w * w + h * h).sqrt() / 2.0 * of, ratio }
    }

    #[inline]
    fn source(&self, x: usize, y: usize) -> (f64, f64) {
        let (dx, dy) = (x as f64 + 0.5 - self.center.0, y as f64 + 0.5 - self.center.1);
        let at = ((dx * dx + dy * dy).sqrt() / self.half).min(1.0) * Self::STEPS as f64;
        let i = (at as usize).min(Self::STEPS - 1);
        let k = self.ratio[i] + (self.ratio[i + 1] - self.ratio[i]) * (at - i as f64);
        (self.center.0 + dx * k - 0.5, self.center.1 + dy * k - 0.5)
    }
}

/// Catmull-Rom sample of a `width`×`height` RGB picture, edges repeated.
#[inline]
fn bicubic(image: &[[f32; 3]], width: usize, height: usize, x: f64, y: f64) -> [f32; 3] {
    let weights = |t: f32| {
        let (t2, t3) = (t * t, t * t * t);
        [-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1.0, -1.5 * t3 + 2.0 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2]
    };
    let (ix, iy) = (x.floor(), y.floor());
    let (wx, wy) = (weights((x - ix) as f32), weights((y - iy) as f32));
    let mut out = [0f32; 3];
    for (j, wj) in wy.iter().enumerate() {
        let row = (iy as isize + j as isize - 1).clamp(0, height as isize - 1) as usize * width;
        for (i, wi) in wx.iter().enumerate() {
            let p = image[row + (ix as isize + i as isize - 1).clamp(0, width as isize - 1) as usize];
            for k in 0..3 {
                out[k] += p[k] * wi * wj;
            }
        }
    }
    out.map(|v| v.max(0.0))
}

fn ifd0_value(data: &[u8], tag: u16) -> Option<&[u8]> {
    let u16_at = |i: usize| data.get(i..i + 2).map(|b| u16::from_le_bytes([b[0], b[1]]));
    let u32_at = |i: usize| data.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize);
    if data.get(..2) != Some(b"II") || u16_at(2) != Some(0x55) {
        return None;
    }
    let ifd = u32_at(4)?;
    for i in 0..u16_at(ifd)? as usize {
        let entry = ifd + 2 + i * 12;
        if u16_at(entry)? == tag {
            let (len, at) = (u32_at(entry + 4)?, u32_at(entry + 8)?);
            return data.get(at..at.checked_add(len)?);
        }
    }
    None
}

/// Whether the sizes in the header can belong to a file of this length. The decoder takes them
/// as they are, so a broken header could make it reserve many gigabytes or run for minutes.
fn plausible(data: &[u8]) -> bool {
    let u16_at = |i: usize| data.get(i..i + 2).map(|b| u16::from_le_bytes([b[0], b[1]]));
    let u32_at = |i: usize| data.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize);
    if data.get(..2) != Some(b"II") || u16_at(2) != Some(0x55) {
        return false;
    }
    let Some(ifd) = u32_at(4) else { return false };
    let Some(count) = u16_at(ifd).map(usize::from).filter(|n| (8..=512).contains(n)) else { return false };
    let Some(table) = data.get(ifd + 2..ifd + 2 + count * 12) else { return false };
    let mut number = std::collections::HashMap::new();
    for entry in table.chunks_exact(12) {
        let (tag, kind) = (u16::from_le_bytes([entry[0], entry[1]]), u16::from_le_bytes([entry[2], entry[3]]));
        let n = u32::from_le_bytes([entry[4], entry[5], entry[6], entry[7]]) as usize;
        let at = u32::from_le_bytes([entry[8], entry[9], entry[10], entry[11]]) as usize;
        let size = match kind {
            1 | 2 | 6 | 7 => 1,
            3 | 8 => 2,
            4 | 9 | 11 | 13 => 4,
            5 | 10 | 12 => 8,
            _ => return false,
        };
        let Some(length) = n.checked_mul(size) else { return false };
        if length > 4 && at.checked_add(length).is_none_or(|end| end > data.len()) {
            return false;
        }
        if n == 1 && size <= 4 {
            number.insert(tag, if size == 2 { at & 0xffff } else { at });
        }
    }
    let of = |tag: u16| number.get(&tag).copied();
    let (Some(width), Some(height)) = (of(0x0002), of(0x0003)) else { return false };
    // At least two bits for each pixel, however well it is packed.
    let fits = (64..=30_000).contains(&width) && (64..=30_000).contains(&height) && width * height <= data.len().saturating_mul(4);
    // Borders of the picture on the sensor: top, left, bottom, right.
    let borders = match (of(4), of(5), of(6), of(7)) {
        (Some(top), Some(left), Some(bottom), Some(right)) => top < bottom && left < right && bottom <= height && right <= width,
        _ => true,
    };
    fits && borders && (of(0x002d) != Some(8) || strips_fit(data, width, height)) && of(0x000a).is_none_or(|bits| (8..=16).contains(&bits)) && of(0x002d).is_none_or(|format| (1..=8).contains(&format))
}

/// The tables of the compressed format (8): every strip lies inside the file and the picture.
/// The decoder writes where they say without looking.
fn strips_fit(data: &[u8], width: usize, height: usize) -> bool {
    // Each table starts with its number of entries.
    let table = |tag: u16, size: usize| {
        let value = ifd0_value(data, tag)?;
        let count = u16::from_le_bytes([*value.first()?, *value.get(1)?]) as usize;
        Some(value.get(2..2 + count * size)?.chunks_exact(size).map(|e| match size {
            2 => u16::from_le_bytes([e[0], e[1]]) as usize,
            _ => u32::from_le_bytes([e[0], e[1], e[2], e[3]]) as usize,
        }).collect::<Vec<_>>())
    };
    let (Some(at), Some(place), Some(bits), Some(widths), Some(heights)) = (table(0x44, 4), table(0x45, 4), table(0x46, 4), table(0x47, 2), table(0x48, 2)) else { return false };
    let (Some(points), Some(slopes), Some(codes), Some(shifts)) = (table(0x39, 4), table(0x3a, 4), table(0x40, 4), table(0x41, 2)) else { return false };
    let used = widths.iter().take_while(|&&w| w > 0).count();
    let strips = at.len().min(place.len()).min(bits.len()).min(heights.len());
    (1..=64).contains(&used)
        && used <= strips
        && widths[used..].iter().all(|&w| w == 0)
        && points.len() == 6 && slopes.len() == 6
        && codes.len() == 17 && shifts.len() == 17
        && codes.iter().all(|c| (1..=16).contains(&(c & 0xffff)))
        && shifts.iter().all(|&s| s < 16)
        && (0..used).all(|i| {
            let (column, row) = (place[i] & 0xffff, place[i] >> 16);
            at[i] + bits[i].div_ceil(8) <= data.len() && heights[i] > 0 && column + widths[i] <= width && row + heights[i] <= height
        })
}

/// Take out the entries the pixels do not need, so that damage in them does no harm.
fn pixels_only(data: &mut [u8]) {
    let Some(ifd) = data.get(4..8).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize) else { return };
    let Some(count) = data.get(ifd..ifd + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize) else { return };
    let Some(table) = data.get_mut(ifd + 2..ifd + 2 + count * 12) else { return };
    for entry in table.chunks_exact_mut(12) {
        // Exif, GPS and other directories, the camera's JPG, XMP and Panasonic's own blocks.
        if matches!(u16::from_le_bytes([entry[0], entry[1]]), 0x8769 | 0x8825 | 0x014a | 0x0120 | 0x0127 | 0x002e | 0x02bc | 0x0119 | 0x011b) {
            entry.copy_from_slice(&[0xf0, 0xff, 3, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
        }
    }
}

/// The camera's own JPG inside an RW2 (IFD0 tag 0x002E). It carries the capture details and
/// the orientation.
pub fn embedded_jpeg(data: &[u8]) -> Option<&[u8]> {
    ifd0_value(data, 0x002e).filter(|j| j.starts_with(&[0xff, 0xd8]))
}

/// Name and strength in percent of the camera's LUT an RW2 was taken with; the start of the file is enough.
pub fn camera_lut(data: &[u8]) -> Option<(String, u8)> {
    let info = camera_info(data)?;
    info.lut_name.zip(info.lut_strength)
}

/// Capture details of an RW2; the start of the file is enough.
pub fn camera_info(data: &[u8]) -> Option<exif::CameraInfo> {
    let jpeg = embedded_jpeg(data)?;
    Some(exif::Tiff::new(jpeg.get(exif::jpeg_header(jpeg)?.exif?)?)?.info())
}

/// Small upright JPG of a photo; of a RAW file from the picture the camera or Lightroom put into it.
pub fn thumbnail(data: Vec<u8>, edge: usize) -> Result<Vec<u8>, Error> {
    if data.starts_with(&[0xff, 0xd8]) || image::is_webp(&data) || crate::heif::sniff(&data) {
        return image::thumbnail(&data, edge as u32);
    }
    let Some(dng) = Dng::read(std::io::Cursor::new(&data)) else {
        return image::thumbnail(embedded_jpeg(&data).ok_or(Error::Unreadable)?, edge as u32);
    };
    let embedded = dng.picture(edge).and_then(|p| {
        let bytes = data.get(p.at as usize..(p.at + p.len) as usize)?;
        if p.jpeg {
            return image::decode(bytes, Some(edge as u32)).ok().map(|d| d.image);
        }
        Some(Rgb { width: p.width, height: p.height, pixels: bytes.to_vec() })
    });
    let (picture, orientation) = match embedded {
        Some(picture) => (picture, dng.orientation),
        // Nothing inside: develop a small one, in plain sRGB.
        None => {
            let sensor = Sensor::read(data)?;
            let (small, width, height) = shrunk(&sensor, edge, false);
            let to_srgb = mul(&invert(&SRGB_TO_XYZ).ok_or(Error::Unsupported)?, &vgamut_to_xyz());
            let pixels = small.iter().flat_map(|c| {
                to_srgb.map(|m| {
                    let v = (0..3).map(|k| m[k] * c[k] as f64).sum::<f64>().max(0.0);
                    // Middle grey stays, highlights roll off.
                    let v = v * 1.18 / (1.0 + v);
                    (v.min(1.0).powf(1.0 / 2.2) * 255.0 + 0.5) as u8
                })
            });
            (Rgb { width, height, pixels: pixels.collect() }, sensor.orientation)
        }
    };
    image::encode_jpeg(&image::upright(&image::fit(&picture, edge), orientation), 82, None, None, None)
}

/// The value of white of a finished picture (JPG, HEIF, WebP) in scene light. V-Log puts it on a
/// step of the 33-point cube (0.75), so white stays exactly white.
const RENDERED_WHITE: f32 = 4.242_45;
/// What the 16-bit values of a finished picture span.
const RENDERED_RANGE: f32 = 4.25;

/// A finished picture's value to scene light. Highlights spread upwards, so they can be brought
/// down again; `renderedBase` in `src/rawDevelop.ts` holds the way back.
pub(crate) fn rendered_light(v: f32) -> f32 {
    let d = if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) };
    d * (1.0 + (RENDERED_WHITE - 1.0) * d.powi(4))
}

/// The way back from `rendered_light`, in steps that close in from above.
pub(crate) fn rendered_value(light: f32) -> f32 {
    const K: f32 = RENDERED_WHITE - 1.0;
    let mut d = light.clamp(0.0, 1.0);
    for _ in 0..8 {
        d -= (d * (1.0 + K * d.powi(4)) - light.max(0.0)) / (1.0 + 5.0 * K * d.powi(4));
    }
    let d = d.clamp(0.0, 1.0);
    if d <= 0.003_130_8 { d * 12.92 } else { 1.055 * d.powf(1.0 / 2.4) - 0.055 }
}

struct Sensor {
    px: Vec<u16>,
    /// Pixels in one row of `px`.
    stride: usize,
    cfa: rawler::cfa::CFA,
    x0: usize,
    y0: usize,
    width: usize,
    height: usize,
    /// By place in the 2×2 pattern, or by colour when `mosaic` is off.
    black: [f32; 4],
    scale: [f32; 4],
    wb: [f32; 3],
    matrix: [[f32; 3]; 3],
    gain: f32,
    /// Off for a picture whose pixels already have all three colours.
    mosaic: bool,
    /// A finished picture (JPG, HEIF, WebP), not sensor data.
    rendered: bool,
    orientation: u16,
    exif: Option<Vec<u8>>,
    lens: Option<Correction>,
    /// What the camera's i.Dynamic did to its own JPG, see `DYNAMIC`.
    dynamic: Option<&'static [f32; 10]>,
    /// From an RW2, whose colours `look` brings to those of the camera.
    rw2: bool,
    look: Option<Look>,
    /// The AI picture (camera RGB, cropped size) and how much of it to use, 0…1.
    ai: Option<(Arc<Vec<u16>>, f32)>,
}

impl Sensor {
    fn open(path: &Path) -> Result<Self, Error> {
        let data = std::fs::read(path).map_err(|e| Error::Read(e.to_string()))?;
        if crate::scan::is_raw(path) { Self::read(data) } else { Self::rendered(&data) }
    }

    /// A finished picture as scene light, with sRGB's own primaries.
    fn rendered(data: &[u8]) -> Result<Self, Error> {
        let mut photo = image::decode(data, None)?;
        image::to_srgb(&mut photo);
        let Rgb { width, height, pixels } = photo.image;
        if width < 8 || height < 8 {
            return Err(Error::Unsupported);
        }
        let light: Vec<u16> = (0..=255).map(|v| (rendered_light(v as f32 / 255.0) / RENDERED_RANGE).mul_add(65535.0, 0.5) as u16).collect();
        Ok(Sensor {
            px: pixels.iter().map(|&v| light[v as usize]).collect(),
            stride: width,
            cfa: Default::default(),
            x0: 0,
            y0: 0,
            width,
            height,
            black: [0.0; 4],
            scale: [1.0 / 65535.0; 4],
            wb: [1.0; 3],
            matrix: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
            gain: RENDERED_RANGE,
            mosaic: false,
            rendered: true,
            orientation: photo.orientation,
            exif: photo.exif,
            lens: None,
            dynamic: None,
            rw2: false,
            look: None,
            ai: None,
        })
    }

    fn read(mut data: Vec<u8>) -> Result<Self, Error> {
        let dng = Dng::read(std::io::Cursor::new(&data));
        let (exif, orientation, lens) = match &dng {
            Some(dng) => {
                let exif = exif::compact(&data);
                dng.simplify(&mut data);
                (exif, dng.orientation, dng.lumix_lens.as_deref().and_then(Lens::parse).map(Correction::Camera))
            }
            None => {
                if !plausible(&data) {
                    return Err(Error::Unreadable);
                }
                let jpeg = embedded_jpeg(&data);
                let exif = jpeg.and_then(|j| exif::jpeg_header(j)?.exif.and_then(|r| j.get(r)).map(<[u8]>::to_vec));
                let orientation = exif.as_deref().and_then(exif::Tiff::new).map_or(1, |t| t.orientation());
                let lens = Lens::read(&data);
                pixels_only(&mut data);
                (exif, orientation, lens.map(Correction::Camera))
            }
        };
        // The decoder is third-party code reading untrusted files: a panic is an unsupported file.
        let mut raw = std::panic::catch_unwind(move || {
            let source = RawSource::new_from_slice(&data);
            rawler::decode(&source, &RawDecodeParams::default())
        })
        .map_err(|_| Error::Unsupported)?
        .map_err(|_| Error::Unsupported)?;
        let mosaic = raw.cpp == 1;
        if mosaic && (!raw.camera.cfa.is_rgb() || raw.camera.cfa.width != 2 || raw.camera.cfa.height != 2) || !mosaic && (raw.cpp != 3 || dng.is_none()) {
            return Err(Error::Unsupported);
        }
        if !matches!(&raw.data, rawler::RawImageData::Integer(px) if px.len() >= raw.width * raw.height * raw.cpp) {
            return Err(Error::Unsupported);
        }
        let (mut black, mut white) = (raw.blacklevel.as_bayer_array(), raw.whitelevel.as_bayer_array());
        if let Some(dng) = &dng {
            if (dng.width, dng.height, dng.planes) != (raw.width, raw.height, raw.cpp) {
                return Err(Error::Unsupported);
            }
            // The levels repeat from the active area on.
            let b = &raw.blacklevel;
            if b.width * b.height * b.cpp == b.levels.len() && !b.levels.is_empty() {
                let level = |x: usize, y: usize, plane: usize| b.levels[((y % b.height) * b.width + x % b.width) * b.cpp + plane.min(b.cpp - 1)].as_f32();
                black = [0, 1, 2, 3].map(|i| if mosaic { level((i & 1) + (dng.active.0 & 1), (i >> 1) + (dng.active.1 & 1), 0) } else { level(0, 0, i) });
            }
            if !mosaic {
                let w = &raw.whitelevel.0;
                white = [0, 1, 2, 3].map(|i| w[i.min(w.len() - 1)] as f32);
            }
            if !dng.changes.is_empty() {
                change_values(&mut raw, dng, black, white);
                (black, white) = ([0.0; 4], [65535.0; 4]);
            }
        }
        let area = raw.crop_area.or(raw.active_area);
        let (mut x0, mut y0, mut width, mut height) = area.map_or((0, 0, raw.width, raw.height), |r| (r.p.x, r.p.y, r.d.w, r.d.h));
        if let Some(crop) = dng.as_ref().and_then(|d| d.crop) {
            (x0, y0, width, height) = crop;
        }
        if mosaic {
            (x0, y0) = (x0 & !1, y0 & !1);
            if dng.is_some() {
                // Begin on a red sample, which the AI noise reduction needs.
                let red = (0..4).find(|i| raw.camera.cfa.color_at(i >> 1, i & 1) == 0).unwrap_or(0);
                (x0, y0) = (x0 + (red & 1), y0 + (red >> 1));
            }
        }
        width = width.min(raw.width.saturating_sub(x0)) & !1;
        height = height.min(raw.height.saturating_sub(y0)) & !1;
        if width < 8 || height < 8 {
            return Err(Error::Unsupported);
        }
        let lens = lens.or_else(|| {
            let (dng, w, h) = (dng.as_ref()?, width as f64, height as f64);
            let dng::Warp { k, center } = dng.warp?;
            let (left, top, aw, ah) = dng.active;
            // The factors count from the centre to the farthest corner of the active area.
            let (cx, cy) = (center.0 * aw as f64, center.1 * ah as f64);
            let far = cx.max(aw as f64 - cx).hypot(cy.max(ah as f64 - cy));
            Some(Correction::Dng { k, center: ((left as f64 + cx - x0 as f64) / w, (top as f64 + cy - y0 as f64) / h), half: far / (w.hypot(h) / 2.0) })
        });
        let scale = [0, 1, 2, 3].map(|i| 1.0 / (white[i] - black[i]).max(1.0));
        let c = raw.wb_coeffs;
        let green = if c[1].is_finite() && c[1] > 0.0 { c[1] } else { 1.0 };
        let wb = [0, 1, 2].map(|i| if c[i].is_finite() && c[i] > 0.0 { c[i] / green } else { 1.0 });
        let matrix = camera_to_vgamut(&raw)?;
        let rw2 = dng.is_none();
        let gain = BASE_GAIN * dng.map_or(1.0, |d| (d.exposure - BASE_EXPOSURE).exp2());
        let stride = raw.width;
        let rawler::RawImageData::Integer(px) = raw.data else { return Err(Error::Unsupported) };
        Ok(Sensor { px, stride, cfa: raw.camera.cfa, x0, y0, width, height, black, scale, wb, matrix, gain, mosaic, rendered: false, orientation, exif, lens, dynamic: None, rw2, look: None, ai: None })
    }

    fn info(&self) -> exif::CameraInfo {
        let info = self.exif.as_deref().and_then(exif::Tiff::new).map(|t| t.info()).unwrap_or_default();
        // A finished picture has the camera's settings in it already.
        if self.rendered { exif::CameraInfo { dynamic: 0, lut_name: None, lut_strength: None, ..info } } else { info }
    }

    fn shot(&self) -> Option<exif::Shot> {
        exif::Tiff::new(self.exif.as_deref()?)?.shot()
    }

    /// Develop as the camera did: lift the shadows as its i.Dynamic when `dynamic` is on, and
    /// bring an RW2 to the camera's colours, with what `own` holds for this photo.
    fn follow_camera(&mut self, dynamic: bool, own: &Match) {
        self.dynamic = (self.info().dynamic as usize).checked_sub(1).filter(|_| dynamic).and_then(|i| DYNAMIC.get(i));
        self.look = (self.rw2 && !own.off).then(|| Look::new(self.dynamic, self.shadow(), own));
    }

    /// The camera's shadow setting, 1 for +3. Measured at 0 and +3.
    fn shadow(&self) -> f32 {
        self.shot().map_or(0.0, |s| (s.shadows / 3.0).clamp(0.0, 5.0 / 3.0))
    }

    /// One sensor value in 0…1 after white balance, clipped so blown highlights stay neutral.
    /// `x`, `y` are inside the crop.
    #[inline]
    fn value(&self, px: &[u16], x: usize, y: usize) -> f32 {
        let (sx, sy) = (self.x0 + x, self.y0 + y);
        let at = (sy & 1) * 2 + (sx & 1);
        let color = self.cfa.color_at(sy, sx).min(2);
        ((px[sy * self.stride + sx] as f32 - self.black[at]).max(0.0) * self.scale[at] * self.wb[color]).min(1.0)
    }

    /// The same for a pixel that has all three colours.
    #[inline]
    fn full(&self, px: &[u16], x: usize, y: usize) -> [f32; 3] {
        let at = ((self.y0 + y) * self.stride + self.x0 + x) * 3;
        [0, 1, 2].map(|k| ((px[at + k] as f32 - self.black[k]).max(0.0) * self.scale[k] * self.wb[k]).min(1.0))
    }

    /// The AI noise reduction works on sensor values as the camera took them.
    fn denoisable(&self) -> bool {
        self.mosaic && self.color(0, 0) == 0 && self.color(1, 1) == 2
    }

    /// Run the AI noise reduction (kept for the last file) and use `amount` (0…100) of it.
    fn denoise(&mut self, path: &Path, amount: f32, paths: Option<&denoise::Paths>) -> Result<(), Error> {
        if amount <= 0.0 || !self.denoisable() {
            return Ok(());
        }
        let paths = paths.ok_or(Error::Unsupported)?;
        let stamp = std::fs::metadata(path).and_then(|m| m.modified()).ok();
        let mut cache = DENOISED.lock().map_err(|_| Error::Unsupported)?;
        let data = match cache.as_ref().filter(|c| c.0 == path && c.1 == stamp) {
            Some(c) => c.2.clone(),
            None => {
                *cache = None;
                let px = &self.px;
                let value = |x: usize, y: usize| {
                    let (sx, sy) = (self.x0 + x, self.y0 + y);
                    let at = (sy & 1) * 2 + (sx & 1);
                    ((px[sy * self.stride + sx] as f32 - self.black[at]).max(0.0) * self.scale[at]).min(1.0)
                };
                let data = Arc::new(denoise::run(paths, &value, self.width, self.height)?);
                *cache = Some((path.to_path_buf(), stamp, data.clone()));
                data
            }
        };
        self.ai = Some((data, amount.min(100.0) / 100.0));
        Ok(())
    }

    /// The AI picture at one place, white balanced and clipped like `value`.
    #[inline]
    fn denoised(&self, data: &[u16], x: usize, y: usize) -> [f32; 3] {
        let at = (y * self.width + x) * 3;
        [0, 1, 2].map(|k| (data[at + k] as f32 / 65535.0 * self.wb[k]).min(1.0))
    }

    fn color(&self, x: usize, y: usize) -> usize {
        self.cfa.color_at(self.y0 + y, self.x0 + x)
    }

    /// Camera RGB to scene-linear V-Gamut, with no lift by level.
    #[inline]
    fn light(&self, c: [f32; 3]) -> [f32; 3] {
        let m = &self.matrix;
        [0, 1, 2].map(|i| (m[i][0] * c[0] + m[i][1] * c[1] + m[i][2] * c[2]) * self.gain)
    }

    /// Camera RGB to scene-linear V-Gamut as the photo is developed.
    #[inline]
    fn scene(&self, c: [f32; 3]) -> [f32; 3] {
        let blown = smooth((c[0].min(c[1]).min(c[2]) - 0.9) * 10.0);
        let c = self.light(c);
        if let Some(look) = &self.look {
            return look.apply(camera_look::matrix(c), blown);
        }
        let Some(table) = self.dynamic else { return c };
        let y = c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];
        let gain = dynamic_gain((y.max(1e-6) / 0.18).log2(), table);
        c.map(|v| v * gain)
    }

    /// What a blown neutral pixel becomes.
    fn white(&self) -> f32 {
        self.scene([1.0; 3]).into_iter().fold(0.0, f32::max)
    }

    /// Malvar–He–Cutler demosaic of one pixel; edges mirror by two to keep the filter pattern.
    fn pixel(&self, px: &[u16], x: usize, y: usize) -> [f32; 3] {
        if !self.mosaic {
            return self.full(px, x, y);
        }
        let mirror = |v: isize, n: usize| -> usize {
            let n = n as isize;
            (if v < 0 { v + 2 } else if v >= n { v - 2 } else { v }) as usize
        };
        let v = |dx: isize, dy: isize| self.value(px, mirror(x as isize + dx, self.width), mirror(y as isize + dy, self.height));
        let c = v(0, 0);
        let cross = v(-1, 0) + v(1, 0) + v(0, -1) + v(0, 1);
        let far_h = v(-2, 0) + v(2, 0);
        let far_v = v(0, -2) + v(0, 2);
        let diag = v(-1, -1) + v(1, -1) + v(-1, 1) + v(1, 1);
        let color = self.color(x, y).min(2);
        let mut out = [0f32; 3];
        out[color] = c;
        if color == 1 {
            let row = (5.0 * c + 4.0 * (v(-1, 0) + v(1, 0)) - far_h + 0.5 * far_v - diag) / 8.0;
            let col = (5.0 * c + 4.0 * (v(0, -1) + v(0, 1)) - far_v + 0.5 * far_h - diag) / 8.0;
            let horizontal = self.color(x ^ 1, y).min(2);
            out[horizontal] = row;
            out[2 - horizontal] = col;
        } else {
            out[1] = (4.0 * c + 2.0 * cross - far_h - far_v) / 8.0;
            out[2 - color] = (6.0 * c + 2.0 * diag - 1.5 * (far_h + far_v)) / 8.0;
        }
        let out = out.map(|v| v.clamp(0.0, 1.0));
        match &self.ai {
            Some((data, amount)) => {
                let clean = self.denoised(data, x, y);
                [0, 1, 2].map(|k| out[k] + (clean[k] - out[k]) * amount)
            }
            None => out,
        }
    }
}

/// Do what the DNG asks for on the sensor values; they fill 0…65535 afterwards.
fn change_values(raw: &mut rawler::RawImage, dng: &Dng, black: [f32; 4], white: [f32; 4]) {
    let (width, planes, (left, top, w, h)) = (raw.width, raw.cpp, dng.active);
    let rawler::RawImageData::Integer(px) = &mut raw.data else { return };
    rows(px, width * planes, |y, row| {
        for (i, v) in row.iter_mut().enumerate() {
            let (x, plane) = (i / planes, i % planes);
            let at = if planes == 1 { (y & 1) * 2 + (x & 1) } else { plane };
            let mut value = (*v as f32 - black[at]).max(0.0) / (white[at] - black[at]).max(1.0);
            if (left..left + w).contains(&x) && (top..top + h).contains(&y) {
                for change in &dng.changes {
                    value = change.apply(value, x - left, y - top, plane, (w, h));
                }
            }
            *v = value.clamp(0.0, 1.0).mul_add(65535.0, 0.5) as u16;
        }
    });
}

fn mul(a: &[[f64; 3]; 3], b: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let mut out = [[0.0; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            out[i][j] = (0..3).map(|k| a[i][k] * b[k][j]).sum();
        }
    }
    out
}

fn invert(m: &[[f64; 3]; 3]) -> Option<[[f64; 3]; 3]> {
    let cof = |r: usize, c: usize| {
        let (r1, r2) = ((r + 1) % 3, (r + 2) % 3);
        let (c1, c2) = ((c + 1) % 3, (c + 2) % 3);
        m[r1][c1] * m[r2][c2] - m[r1][c2] * m[r2][c1]
    };
    let det: f64 = (0..3).map(|c| m[0][c] * cof(0, c)).sum();
    if det.abs() < 1e-9 {
        return None;
    }
    let mut out = [[0.0; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            out[i][j] = cof(j, i) / det;
        }
    }
    Some(out)
}

const SRGB_TO_XYZ: [[f64; 3]; 3] = [[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]];

fn vgamut_to_xyz() -> [[f64; 3]; 3] {
    let column = |x: f64, y: f64| [x / y, 1.0, (1.0 - x - y) / y];
    let p = [column(0.730, 0.280), column(0.165, 0.840), column(0.100, -0.030)];
    let white = column(0.3127, 0.3290);
    let m = [0, 1, 2].map(|row| [p[0][row], p[1][row], p[2][row]]);
    let inverse = invert(&m).expect("V-Gamut primaries are independent");
    let s = [0, 1, 2].map(|i| (0..3).map(|k| inverse[i][k] * white[k]).sum::<f64>());
    m.map(|row| [row[0] * s[0], row[1] * s[1], row[2] * s[2]])
}

/// From the decoder's XYZ→camera matrix, rows normalised so white balanced white stays white.
fn camera_to_vgamut(raw: &rawler::RawImage) -> Result<[[f32; 3]; 3], Error> {
    // RW2 files have one for D65; a DNG may only have one for another light.
    const LIGHTS: [&str; 10] = ["D65", "D55", "D75", "D50", "Daylight", "FineWeather", "Flash", "CloudyWeather", "Shade", "C"];
    let matrix = raw
        .color_matrix
        .iter()
        .filter(|(_, m)| m.len() == 9 || m.len() == 12)
        .min_by_key(|(illuminant, _)| {
            let name = format!("{illuminant:?}");
            (LIGHTS.iter().position(|&l| l == name).unwrap_or(LIGHTS.len()), name)
        })
        .map(|(_, m)| m)
        .ok_or(Error::Unsupported)?;
    let xyz_to_cam = [0, 1, 2].map(|r| [0, 1, 2].map(|c| matrix[r * 3 + c] as f64));
    let mut srgb_to_cam = mul(&xyz_to_cam, &SRGB_TO_XYZ);
    for row in srgb_to_cam.iter_mut() {
        let sum: f64 = row.iter().sum();
        if sum.abs() < 1e-9 {
            return Err(Error::Unsupported);
        }
        row.iter_mut().for_each(|v| *v /= sum);
    }
    let cam_to_srgb = invert(&srgb_to_cam).ok_or(Error::Unsupported)?;
    let srgb_to_vgamut = mul(&invert(&vgamut_to_xyz()).ok_or(Error::Unsupported)?, &SRGB_TO_XYZ);
    Ok(mul(&srgb_to_vgamut, &cam_to_srgb).map(|r| r.map(|v| v as f32)))
}

/// Size after turning `width`×`height` upright.
fn upright_size(width: usize, height: usize, orientation: u16) -> (usize, usize) {
    if orientation >= 5 { (height, width) } else { (width, height) }
}

/// The stored pixel shown at upright position (x, y); `w`, `h` are the stored size.
fn stored(x: usize, y: usize, w: usize, h: usize, orientation: u16) -> (usize, usize) {
    match orientation {
        2 => (w - 1 - x, y),
        3 => (w - 1 - x, h - 1 - y),
        4 => (x, h - 1 - y),
        5 => (y, x),
        6 => (y, h - 1 - x),
        7 => (w - 1 - y, h - 1 - x),
        8 => (w - 1 - y, x),
        _ => (x, y),
    }
}

/// Upright scene-linear preview pixels in 16 bits, see `range`.
pub struct Linear {
    pub width: usize,
    pub height: usize,
    pub data: Vec<u16>,
    pub info: exif::CameraInfo,
    /// The file carries distortion values.
    pub lens: bool,
    /// The AI noise reduction can work on it.
    pub denoise: bool,
    /// A finished picture (JPG, HEIF, WebP): its light goes back to colour without a camera's Standard.
    pub rendered: bool,
    /// `data` and `small` hold `value / range`; more than `RANGE` for a DNG meant to be much brighter.
    pub range: f32,
    /// The brightest neutral the file can hold, on the scale of `data` times `range`.
    pub white: f32,
    /// Full upright size.
    pub full_width: usize,
    pub full_height: usize,
    /// The copy the saved photo takes its clarity and brightness from, at most
    /// `effects::CLARITY_EDGE` long.
    pub small: Vec<u16>,
    pub small_width: usize,
    pub small_height: usize,
}

/// Scene-linear picture as stored (not turned upright), at most `max_edge` long.
fn shrunk(sensor: &Sensor, max_edge: usize, correct_lens: bool) -> (Vec<[f32; 3]>, usize, usize) {
    let px = &sensor.px;
    // Blocks that hold every colour (2×2 on a sensor), averaged down to the preview size.
    let cell = if sensor.mosaic { 2 } else { 1 };
    let (hw, hh) = (sensor.width / cell, sensor.height / cell);
    let shrink = (hw.max(hh) as f64 / max_edge.max(1) as f64).max(1.0);
    let (w, h) = (((hw as f64 / shrink).round() as usize).max(1), ((hh as f64 / shrink).round() as usize).max(1));
    let mut small = vec![[0f32; 3]; w * h];
    rows(&mut small, w, |y, row| {
        let (ya, yb) = (y * hh / h, ((y + 1) * hh / h).max(y * hh / h + 1));
        for (x, out) in row.iter_mut().enumerate() {
            let (xa, xb) = (x * hw / w, ((x + 1) * hw / w).max(x * hw / w + 1));
            let (mut sum, mut count) = ([0f32; 3], [0f32; 3]);
            for by in ya..yb {
                for bx in xa..xb {
                    for i in 0..cell * cell {
                        let (sx, sy) = (bx * cell + i % cell, by * cell + i / cell);
                        if !sensor.mosaic {
                            let c = sensor.full(px, sx, sy);
                            for k in 0..3 {
                                sum[k] += c[k];
                                count[k] += 1.0;
                            }
                            continue;
                        }
                        let c = sensor.color(sx, sy).min(2);
                        sum[c] += sensor.value(px, sx, sy);
                        count[c] += 1.0;
                    }
                }
            }
            let mut camera = [0, 1, 2].map(|i| sum[i] / count[i].max(1.0));
            if let Some((data, amount)) = &sensor.ai {
                let mut clean = [0f32; 3];
                let (xs, ys) = (xa * 2..xb * 2, ya * 2..yb * 2);
                let n = (xs.len() * ys.len()) as f32;
                for sy in ys {
                    for sx in xs.clone() {
                        let c = sensor.denoised(data, sx, sy);
                        for k in 0..3 {
                            clean[k] += c[k] / n;
                        }
                    }
                }
                camera = [0, 1, 2].map(|k| camera[k] + (clean[k] - camera[k]) * amount);
            }
            *out = sensor.scene(camera);
        }
    });
    if let Some(lens) = sensor.lens.filter(|_| correct_lens) {
        let warp = Warp::new(lens, w, h);
        let mut corrected = vec![[0f32; 3]; w * h];
        rows(&mut corrected, w, |y, row| {
            for (x, out) in row.iter_mut().enumerate() {
                let (sx, sy) = warp.source(x, y);
                *out = bicubic(&small, w, h, sx, sy);
            }
        });
        small = corrected;
    }
    (small, w, h)
}

/// Places of the photo in the RAW data and in the camera's JPG, where both are smooth enough to
/// compare. Both are as stored, not turned upright.
fn cells(sensor: &Sensor, jpeg: &[u8]) -> Result<Vec<camera_look::Cell>, Error> {
    // About the width that the thresholds were chosen at.
    const WIDTH: usize = 750;
    const MOST: usize = 12_000;
    let picture = image::decode(jpeg, None)?.image;
    let (hw, hh) = (sensor.width / 2, sensor.height / 2);
    let q = (hw as f64 / WIDTH as f64).round().max(1.0) as usize;
    let (w, h) = (hw / q, hh / q);
    let shape = |w: usize, h: usize| w as f64 / h as f64;
    if !sensor.mosaic || w < 16 || h < 16 || picture.width < w || picture.height < h || (shape(w, h) / shape(picture.width, picture.height) - 1.0).abs() > 0.01 {
        return Ok(Vec::new());
    }
    let jpg = camera_look::reduced(&picture, w, h);
    let warp = sensor.lens.map(|lens| Warp::new(lens, w, h));
    let mut found: Vec<Option<[f32; 3]>> = vec![None; w * h];
    rows(&mut found, w, |y, row| {
        if y == 0 || y + 1 == h {
            return;
        }
        for (x, out) in row.iter_mut().enumerate().take(w - 1).skip(1) {
            let here = jpg[y * w + x];
            let top = here[0].max(here[1]).max(here[2]);
            let edge = [y * w + x - 1, y * w + x + 1, (y - 1) * w + x, (y + 1) * w + x].iter().any(|&i| (0..3).any(|k| (jpg[i][k] - here[k]).abs() >= 0.10));
            if edge || top >= 0.97 || top <= 0.05 {
                continue;
            }
            let (sx, sy) = warp.as_ref().map_or((x as f64, y as f64), |warp| warp.source(x, y));
            let from = |v: f64, n: usize| ((v * q as f64).round().max(0.0) as usize).min(n - q);
            let (x0, y0) = (from(sx, hw), from(sy, hh));
            let (mut sum, mut light, mut square) = ([0f32; 3], 0f32, 0f32);
            for by in y0..y0 + q {
                for bx in x0..x0 + q {
                    let mut c = [0f32; 3];
                    for i in 0..4 {
                        let (px, py) = (bx * 2 + i % 2, by * 2 + i / 2);
                        let k = sensor.color(px, py).min(2);
                        c[k] += sensor.value(&sensor.px, px, py) * if k == 1 { 0.5 } else { 1.0 };
                    }
                    let c = sensor.light(c);
                    let l = c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];
                    (0..3).for_each(|k| sum[k] += c[k]);
                    light += l;
                    square += l * l;
                }
            }
            let n = (q * q) as f32;
            let mean = light / n;
            if (square / n - mean * mean).max(0.0).sqrt() < 0.35 * mean.max(1e-4) {
                *out = Some(sum.map(|v| v / n));
            }
        }
    });
    let mut cells: Vec<_> = found.iter().enumerate().filter_map(|(i, light)| Some(camera_look::Cell { light: (*light)?, jpg: jpg[i], left: i % w < w / 2 })).collect();
    // An even choice among them, the same every time.
    let mut seed = 1u64;
    for i in 0..cells.len().min(MOST) {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        let other = i + (seed >> 33) as usize % (cells.len() - i);
        cells.swap(i, other);
    }
    cells.truncate(MOST);
    Ok(cells)
}

/// What brings an RW2 nearest to the JPG the camera put into it. `standard` leads from V-Log to
/// the Standard of its camera, and `luts` finds the cubes known by the name of a camera LUT.
/// The default, the correction shared by all photos, when the JPG cannot tell.
pub fn camera_match(path: &Path, standard: &Cube, luts: impl FnOnce(&str) -> Vec<Cube>) -> Result<(Match, Option<camera_look::Report>), Error> {
    let data = std::fs::read(path).map_err(|e| Error::Read(e.to_string()))?;
    let Some(jpeg) = embedded_jpeg(&data).map(<[u8]>::to_vec) else { return Ok(Default::default()) };
    let shot = exif::jpeg_header(&jpeg).and_then(|j| exif::Tiff::new(jpeg.get(j.exif?)?)?.shot());
    let Some(shot) = shot.filter(|s| s.standard) else { return Ok(Default::default()) };
    let found = match &shot.lut {
        Some((name, amount)) => luts(name).into_iter().map(|lut| Some((lut, *amount as f32 / 100.0))).collect(),
        None => vec![None],
    };
    if found.is_empty() {
        return Ok(Default::default());
    }
    let mut sensor = Sensor::read(data)?;
    if !sensor.rw2 {
        return Ok(Default::default());
    }
    let cells = cells(&sensor, &jpeg)?;
    sensor.follow_camera(true, &Match { off: true, ..Default::default() });
    let plain = |c: [f32; 3]| sensor.dynamic.map_or(c, |table| {
        let gain = dynamic_gain(((c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2]).max(1e-6) / 0.18).log2(), table);
        c.map(|v| v * gain)
    });
    let best = found.iter().filter_map(|lut| {
        let camera = camera_look::Camera { standard, lut: lut.as_ref().map(|(lut, amount)| (lut, *amount)) };
        camera_look::fit(&cells, sensor.dynamic, sensor.shadow(), &camera, plain)
    }).min_by(|a, b| a.1.strength.total_cmp(&b.1.strength));
    Ok(best.map_or_else(Default::default, |(own, report)| (own, Some(report))))
}

pub fn preview(path: &Path, max_edge: usize, correct_lens: bool, dynamic: bool, own: &Match, denoise_amount: f32, paths: Option<&denoise::Paths>) -> Result<Linear, Error> {
    let mut sensor = Sensor::open(path)?;
    sensor.follow_camera(dynamic, own);
    sensor.denoise(path, denoise_amount, paths)?;
    let range = if sensor.rendered { RENDERED_RANGE } else { RANGE * (sensor.gain / BASE_GAIN).max(1.0) };
    let upright = |edge: usize| {
        let (picture, w, h) = shrunk(&sensor, edge, correct_lens);
        let (uw, uh) = upright_size(w, h, sensor.orientation);
        let mut data = vec![0u16; uw * uh * 3];
        for y in 0..uh {
            for x in 0..uw {
                let (sx, sy) = stored(x, y, w, h, sensor.orientation);
                for k in 0..3 {
                    data[(y * uw + x) * 3 + k] = (picture[sy * w + sx][k] / range).clamp(0.0, 1.0).mul_add(65535.0, 0.5) as u16;
                }
            }
        }
        (data, uw, uh)
    };
    let (data, uw, uh) = upright(max_edge);
    let (small, small_width, small_height) = upright(effects::CLARITY_EDGE);
    let info = sensor.info();
    let (full_width, full_height) = upright_size(sensor.width, sensor.height, sensor.orientation);
    Ok(Linear { lens: sensor.lens.is_some(), denoise: sensor.denoisable(), rendered: sensor.rendered, range, white: sensor.white(), width: uw, height: uh, data, info, full_width, full_height, small, small_width, small_height })
}

/// Run `work` over the rows of `out` on all cores. Each core takes a few rows at a time, so the
/// slower ones do not hold up the rest.
pub(crate) fn rows<T: Send>(out: &mut [T], width: usize, work: impl Fn(usize, &mut [T]) + Sync) {
    if out.is_empty() || width == 0 {
        return;
    }
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get());
    let band = (out.len() / width).div_ceil(threads * 16).max(1);
    let bands = Mutex::new(out.chunks_mut(band * width).enumerate());
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| loop {
                let Some((i, chunk)) = bands.lock().ok().and_then(|mut b| b.next()) else { break };
                for (j, row) in chunk.chunks_mut(width).enumerate() {
                    work(i * band + j, row);
                }
            });
        }
    });
}

/// Matches `Frame` and `frameBorders` in `src/rawFrame.ts`.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
pub struct Frame {
    pub color: [u8; 3],
    /// Colour of the caption.
    pub text: [u8; 3],
    /// The borders, percent of the picture's short side.
    pub top: f64,
    pub bottom: f64,
    pub left: f64,
    pub right: f64,
}

/// What happens to the developed picture before it is saved.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Output {
    /// Level rotation in degrees, positive = counterclockwise.
    pub level: f64,
    /// Width : height of the crop; none keeps the whole picture.
    pub ratio: Option<[u32; 2]>,
    /// −100…100, where the crop sits along the side that the ratio cuts.
    pub offset: f64,
    /// Percent of the largest crop with this ratio; none is all of it.
    pub size: Option<f64>,
    /// −100…100, where a smaller crop sits along the other side.
    pub across: f64,
    /// Longest side of the saved picture (without the frame); none keeps full size.
    pub long_edge: Option<u32>,
    /// Border around the picture, with room for a caption below.
    pub frame: Option<Frame>,
    /// Save as WebP at this quality (1–100) instead of JPG.
    pub webp: Option<u8>,
    /// Save as HEIF instead of JPG.
    pub heif: bool,
    /// Correct lens distortion when the file has the values.
    pub lens: bool,
    /// Lift the shadows as the camera's i.Dynamic did.
    pub dynamic: bool,
    /// What `camera_match` found for an RW2.
    pub own: Match,
    /// Save without the capture details (Exif).
    pub strip: bool,
    pub effects: Effects,
}

/// (x, y, width, height) kept of a `width`×`height` picture. Matches `cropRect` in
/// `src/rawOutput.ts`.
fn crop_rect(width: usize, height: usize, output: &Output) -> (usize, usize, usize, usize) {
    let round = |v: usize, by: usize| ((v + by / 2) / by).max(1);
    let (rw, rh) = output.ratio.filter(|r| r[0] > 0 && r[1] > 0).map_or((width, height), |r| (r[0] as usize, r[1] as usize));
    let size = output.size.filter(|s| s.is_finite()).unwrap_or(100.0).clamp(1.0, 100.0) / 100.0;
    let sideways = width * rh > height * rw;
    // The side the ratio leaves whole sets the size; the other follows from it.
    let (w, h) = if sideways {
        let h = ((height as f64 * size).round() as usize).max(1);
        (round(h * rw, rh).min(width), h)
    } else {
        let w = ((width as f64 * size).round() as usize).max(1);
        (w, round(w * rh, rw).min(height))
    };
    let at = |offset: f64, spare: usize| (spare as f64 * ((if offset.is_finite() { offset.clamp(-100.0, 100.0) } else { 0.0 }) + 100.0) / 200.0).round() as usize;
    let (x, y) = if sideways { (output.offset, output.across) } else { (output.across, output.offset) };
    (at(x, width - w), at(y, height - h), w, h)
}

/// (top, bottom, left, right) border widths of the frame.
fn frame_borders(width: usize, height: usize, frame: &Frame) -> (usize, usize, usize, usize) {
    let short = width.min(height) as f64;
    let px = |percent: f64| (short * if percent.is_finite() { percent.clamp(0.0, 50.0) } else { 0.0 } / 100.0).round() as usize;
    (px(frame.top), px(frame.bottom), px(frame.left), px(frame.right))
}

fn cut(image: &Rgb, (x, y, w, h): (usize, usize, usize, usize)) -> Rgb {
    let mut out = Rgb::new(w, h);
    for row in 0..h {
        let from = ((y + row) * image.width + x) * 3;
        out.pixels[row * w * 3..(row + 1) * w * 3].copy_from_slice(&image.pixels[from..from + w * 3]);
    }
    out
}

/// The picture on the frame colour. `mask` covers the lower border: white where the caption is.
pub(crate) fn framed(image: &Rgb, frame: &Frame, mask: Option<&Rgb>) -> Rgb {
    let (top, bottom, left, right) = frame_borders(image.width, image.height, frame);
    let (w, h) = (image.width + left + right, image.height + top + bottom);
    let mut out = Rgb { width: w, height: h, pixels: frame.color.repeat(w * h) };
    for row in 0..image.height {
        let to = ((top + row) * w + left) * 3;
        out.pixels[to..to + image.width * 3].copy_from_slice(&image.pixels[row * image.width * 3..(row + 1) * image.width * 3]);
    }
    if let Some(mask) = mask {
        let x = left + image.width.saturating_sub(mask.width) / 2;
        for row in 0..mask.height.min(bottom) {
            for col in 0..mask.width.min(w - x) {
                // Near-black is the background of the JPEG mask.
                let a = (mask.pixels[(row * mask.width + col) * 3] as f32 - 6.0).max(0.0) / 249.0;
                let at = ((top + image.height + row) * w + x + col) * 3;
                for k in 0..3 {
                    let (from, to) = (frame.color[k] as f32, frame.text[k] as f32);
                    out.pixels[at + k] = (from + (to - from) * a.min(1.0) + 0.5) as u8;
                }
            }
        }
    }
    out
}

/// Level, crop, shrink and frame the developed picture.
fn finish(mut image: Rgb, output: &Output, caption: Option<&[u8]>) -> Rgb {
    let degrees = if output.level.is_finite() { output.level.clamp(-image::LEVEL_LIMIT, image::LEVEL_LIMIT) } else { 0.0 };
    if degrees != 0.0 {
        image = image::level(&image, degrees);
    }
    let kept = crop_rect(image.width, image.height, output);
    if (kept.2, kept.3) != (image.width, image.height) {
        image = cut(&image, kept);
    }
    effects::vignette(&mut image, &output.effects.clamped());
    if let Some(edge) = output.long_edge.filter(|&e| e >= 64) {
        image = image::fit(&image, edge as usize);
    }
    if let Some(frame) = &output.frame {
        let mask = caption.and_then(|c| image::decode(c, None).ok()).map(|d| d.image);
        image = framed(&image, frame, mask.as_ref());
    }
    image
}

/// Develop the whole file at full resolution into a JPG (or WebP or HEIF, see `Output`). `caption` is the frame's text mask.
pub fn render_jpeg(path: &Path, settings: Develop, cube: &Cube, output: &Output, caption: Option<&[u8]>, quality: u8, paths: Option<&denoise::Paths>) -> Result<Vec<u8>, Error> {
    let mut sensor = Sensor::open(path)?;
    sensor.follow_camera(output.dynamic, &output.own);
    sensor.denoise(path, settings.clamped().denoise, paths)?;
    let px = &sensor.px;
    let settings = settings.clamped();
    let wb = settings.white_balance();
    let (w, h) = (sensor.width, sensor.height);
    let (uw, uh) = upright_size(w, h, sensor.orientation);
    let mut pixels = vec![[0u8; 3]; uw * uh];
    let effects = output.effects.clamped();
    let spatial = settings.texture != 0.0 || settings.clarity != 0.0 || settings.dehaze != 0.0;
    let (wide, ww, wh) = shrunk(&sensor, effects::CLARITY_EDGE, output.lens);
    let tone = Tone::of(&wide);
    let stages = settings.stages(&tone);
    let detail = spatial.then(|| {
        let (fine, fw, fh) = shrunk(&sensor, effects::TEXTURE_EDGE, output.lens);
        Detail::new(&fine, fw, fh, &wide, ww, wh, &tone)
    });
    let halation = (effects.halation > 0.0).then(|| {
        let (mut small, hw, hh) = shrunk(&sensor, film::halation_edge(&effects), output.lens);
        rows(&mut small, hw, |y, row| {
            for (x, c) in row.iter_mut().enumerate() {
                if let Some(d) = &detail {
                    *c = d.apply(*c, (x as f64 + 0.5) / hw as f64, (y as f64 + 0.5) / hh as f64, &settings);
                }
                *c = settings.apply(wb, &stages, *c);
            }
        });
        Halation::new(small, hw, hh, settings.apply(wb, &stages, [sensor.white(); 3]), &effects)
    });
    // One finished pixel: (x, y) upright in the output, (sx, sy) as stored.
    let colour = |camera: [f32; 3], sx: usize, sy: usize| {
        let mut scene = sensor.scene(camera);
        if let Some(detail) = &detail {
            scene = detail.apply(scene, (sx as f64 + 0.5) / w as f64, (sy as f64 + 0.5) / h as f64, &settings);
        }
        let mut linear = settings.apply(wb, &stages, scene);
        if let Some(halation) = &halation {
            linear = halation.apply(linear, (sx as f64 + 0.5) / w as f64, (sy as f64 + 0.5) / h as f64);
        }
        cube.sample(linear.map(vlog)).map(|v| v.clamp(0.0, 1.0).mul_add(255.0, 0.5) as u8)
    };
    match sensor.lens.filter(|_| output.lens) {
        None => rows(&mut pixels, uw, |y, row| {
            for (x, out) in row.iter_mut().enumerate() {
                let (sx, sy) = stored(x, y, w, h, sensor.orientation);
                *out = colour(sensor.pixel(px, sx, sy), sx, sy);
            }
        }),
        // Correcting moves pixels, so the whole picture is demosaiced first.
        Some(lens) => {
            let mut whole = vec![[0f32; 3]; w * h];
            rows(&mut whole, w, |y, row| {
                for (x, out) in row.iter_mut().enumerate() {
                    *out = sensor.pixel(px, x, y);
                }
            });
            let warp = Warp::new(lens, w, h);
            rows(&mut pixels, uw, |y, row| {
                for (x, out) in row.iter_mut().enumerate() {
                    let (sx, sy) = stored(x, y, w, h, sensor.orientation);
                    let (fx, fy) = warp.source(sx, sy);
                    *out = colour(bicubic(&whole, w, h, fx, fy).map(|v| v.min(1.0)), sx, sy);
                }
            });
        }
    }
    let mut image = Rgb { width: uw, height: uh, pixels: pixels.into_flattened() };
    // Noise reduction and sharpening first, so they do not smooth the grain away.
    image = effects::detail(image, settings.noise, settings.color_noise, settings.sharpen);
    if effects.grain > 0.0 {
        let grain = Grain::new(uw.max(uh), cube.tones(), &effects);
        rows(&mut image.pixels, uw * 3, |y, row| {
            for (x, out) in row.chunks_exact_mut(3).enumerate() {
                let colour = grain.apply([0, 1, 2].map(|k| out[k] as f32 / 255.0), x, y);
                (0..3).for_each(|k| out[k] = colour[k].clamp(0.0, 1.0).mul_add(255.0, 0.5) as u8);
            }
        });
    }
    let image = finish(image, output, caption);
    let tiff = sensor.exif.as_deref().filter(|_| !output.strip).and_then(|t| exif::normalized(t, image.width as u32, image.height as u32));
    if output.heif {
        return crate::heif::encode(image, crate::export::HEIF_QUALITY, tiff.as_deref(), None, None);
    }
    match output.webp {
        Some(q) => image::encode_webp(&image, q.clamp(1, 100), tiff.as_deref(), None, None),
        None => image::encode_jpeg(&image, quality, tiff.as_deref(), None, None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vlog_places_grey_and_black_where_panasonic_says() {
        assert!((vlog(0.0) - 0.125).abs() < 1e-6);
        assert!((vlog(0.18) - 0.4233).abs() < 1e-3);
    }

    #[test]
    fn identity_cube_returns_its_input() {
        let n = 5;
        let mut table = Vec::new();
        for b in 0..n {
            for g in 0..n {
                for r in 0..n {
                    table.extend([r, g, b].map(|v| v as f32 / (n - 1) as f32));
                }
            }
        }
        let cube = Cube::new(table).unwrap();
        for p in [[0.0, 0.0, 0.0], [1.0, 1.0, 1.0], [0.3, 0.7, 0.1], [0.62, 0.11, 0.9]] {
            let out = cube.sample(p);
            assert!((0..3).all(|k| (out[k] - p[k]).abs() < 1e-5), "{p:?} -> {out:?}");
        }
    }

    #[test]
    fn highlights_and_shadows_move_mostly_their_end_and_stay_monotonic() {
        for settings in [Develop { highlights: -100.0, shadows: 100.0, ..Default::default() }, Develop { highlights: 100.0, shadows: -100.0, ..Default::default() }] {
            let wb = settings.white_balance();
            let mut last = 0.0;
            for i in 0..200 {
                let x = 0.0005 * (1.05f32).powi(i);
                let y = settings.apply(wb, &settings.stages(&Tone::default()), [x; 3])[0];
                assert!(y > last, "not monotonic at {x}");
                last = y;
            }
        }
        let stops = |settings: Develop, x: f32| (settings.apply([1.0; 3], &settings.stages(&Tone::default()), [x; 3])[0] / x).log2().abs();
        let (light, dark) = (Develop { highlights: -100.0, ..Default::default() }, Develop { shadows: 100.0, ..Default::default() });
        assert!(stops(light, 0.7) > 1.2 && stops(light, 0.02) < 0.1);
        assert!(stops(dark, 0.01) > 0.9 && stops(dark, 0.18) < 0.01);
    }

    #[test]
    fn whites_bring_the_brightest_parts_of_any_photo_to_white() {
        for bright in [-0.4f32, 0.8, 1.5] {
            let settings = Develop { whites: 100.0, ..Default::default() };
            let x = 0.18 * bright.exp2();
            let y = settings.apply([1.0; 3], &settings.stages(&Tone { middle: bright - 2.0, bright }), [x; 3])[0];
            assert!(y > 1.8, "{bright}: {y}");
        }
    }

    #[test]
    fn every_tone_control_keeps_darker_darker() {
        for sign in [-100.0, 100.0] {
            for other in [-100.0, 100.0] {
                let settings = Develop { highlights: sign, shadows: other, whites: sign, blacks: other, contrast: -sign, clarity: other, ..Default::default() };
                for tone in [Tone::default(), Tone { middle: -4.0, bright: -1.0 }, Tone { middle: 1.5, bright: 3.0 }] {
                    let mut last = 0.0;
                    for i in 0..200 {
                        let x = 0.0005 * (1.05f32).powi(i);
                        let y = settings.apply(settings.white_balance(), &settings.stages(&tone), [x; 3])[0];
                        assert!(y > last, "not monotonic at {x} with {settings:?}");
                        last = y;
                    }
                }
            }
        }
    }

    /// The same numbers as tests/raw-develop.test.ts.
    #[test]
    fn matches_the_preview_formula() {
        let s = Develop { exposure: 0.5, highlights: -40.0, shadows: 35.0, temperature: 25.0, tint: -10.0, contrast: 20.0, whites: 30.0, blacks: -15.0, clarity: 40.0, ..Default::default() };
        let wb = s.white_balance();
        for (input, expected) in [([0.02, 0.03, 0.05], SAMPLES[0]), ([0.18, 0.18, 0.18], SAMPLES[1]), ([1.2, 0.9, 0.6], SAMPLES[2])] {
            let out = s.apply(wb, &s.stages(&Tone { middle: -2.0, bright: 0.3 }), input);
            assert!((0..3).all(|k| (out[k] - expected[k]).abs() < 2e-4), "{input:?} -> {out:?}");
        }
    }
    const SAMPLES: [[f32; 3]; 3] = [[0.033716, 0.054933, 0.095485], [0.355412, 0.328130, 0.288684], [3.111795, 2.109318, 1.147331]];

    #[test]
    fn finds_the_camera_jpg_in_an_rw2_header() {
        let mut data = b"II\x55\x00\x08\x00\x00\x00".to_vec();
        data.extend(1u16.to_le_bytes());
        data.extend(0x2eu16.to_le_bytes());
        data.extend(7u16.to_le_bytes());
        data.extend(4u32.to_le_bytes());
        data.extend(22u32.to_le_bytes());
        data.extend([0xff, 0xd8, 0xff, 0xd9]);
        assert_eq!(embedded_jpeg(&data), Some(&[0xff, 0xd8, 0xff, 0xd9][..]));
        assert_eq!(embedded_jpeg(&data[..20]), None);
    }

    /// The same numbers as tests/raw-output.test.ts.
    #[test]
    fn crop_and_frame_match_the_preview() {
        let crop = |w, h, ratio, offset, size, across| crop_rect(w, h, &Output { ratio, offset, size, across, ..Default::default() });
        assert_eq!(crop(6000, 4000, Some([1, 1]), 0.0, None, 0.0), (1000, 0, 4000, 4000));
        assert_eq!(crop(6000, 4000, Some([1, 1]), 100.0, None, 0.0), (2000, 0, 4000, 4000));
        assert_eq!(crop(4000, 6000, Some([4, 5]), -100.0, None, 0.0), (0, 0, 4000, 5000));
        assert_eq!(crop(6000, 4000, None, 50.0, None, 0.0), (0, 0, 6000, 4000));
        assert_eq!(crop(6000, 4000, Some([1, 1]), 50.0, Some(50.0), -100.0), (3000, 0, 2000, 2000));
        assert_eq!(crop(6000, 4000, None, 100.0, Some(33.3), 0.0), (2001, 2668, 1998, 1332));
        assert_eq!(crop(5776, 4336, Some([16, 9]), -20.0, Some(61.7), 35.0), (1493, 932, 3564, 2005));
        let frame = Frame { color: [10, 20, 30], text: [200, 200, 200], top: 4.0, bottom: 13.0, left: 4.0, right: 4.0 };
        assert_eq!(frame_borders(1638, 2048, &frame), (66, 213, 66, 66));
        let mut picture = Rgb::new(100, 50);
        picture.pixels.fill(7);
        let mut mask = Rgb::new(100, 7);
        mask.pixels[(3 * 100 + 50) * 3..(3 * 100 + 50) * 3 + 3].fill(255);
        let out = framed(&picture, &frame, Some(&mask));
        assert_eq!((out.width, out.height), (104, 59));
        assert_eq!(&out.pixels[..3], &[10, 20, 30]);
        assert_eq!(out.pixels[(2 * 104 + 2) * 3], 7);
        assert_eq!(&out.pixels[((52 + 3) * 104 + 52) * 3..((52 + 3) * 104 + 52) * 3 + 3], &[200, 200, 200]);
        // Every border has its own width, and the caption stays under the picture.
        let out = framed(&picture, &Frame { top: 20.0, bottom: 14.0, left: 0.0, right: 30.0, ..frame }, Some(&mask));
        assert_eq!((out.width, out.height), (115, 67));
        let at = |x: usize, y: usize| out.pixels[(y * 115 + x) * 3];
        assert_eq!((at(0, 9), at(0, 10), at(99, 59), at(100, 59), at(0, 60), at(50, 63)), (10, 7, 7, 10, 10, 200));
    }

    #[test]
    fn i_dynamic_lifts_the_shadows_and_keeps_the_order() {
        for (i, table) in DYNAMIC.iter().enumerate() {
            assert!((dynamic_gain(-4.0, table).log2() - table[3]).abs() < 1e-5);
            assert_eq!(dynamic_gain(3.0, table), 1.0);
            assert!((dynamic_gain(-12.0, table).log2() - table[0]).abs() < 1e-5);
            if i > 0 {
                assert!(dynamic_gain(-3.0, table) > dynamic_gain(-3.0, &DYNAMIC[i - 1]));
            }
            // Darker stays darker.
            let out: Vec<f32> = (-900..400).map(|v| v as f32 / 100.0).map(|v| v + dynamic_gain(v, table).log2()).collect();
            assert!(out.windows(2).all(|w| w[1] > w[0]));
        }
    }

    #[test]
    fn lens_correction_inverts_the_camera_formula_and_keeps_the_centre() {
        let lens = Lens { a: -0.027, b: -0.012, c: 0.0, scale: 1.0415 };
        for ru in [0.05, 0.4, 0.8, 1.0] {
            assert!((lens.forward(lens.source(ru)) - ru).abs() < 1e-9);
        }
        let warp = Warp::new(Correction::Camera(lens), 6000, 4000);
        let (x, y) = warp.source(2999, 1999);
        assert!((x - 2999.02).abs() < 0.1 && (y - 1999.02).abs() < 0.1, "{x} {y}");
        assert_eq!(Lens::read(b"II\x55\x00\x08\x00\x00\x00\x00\x00"), None);
    }

    /// The same numbers as tests/raw-develop.test.ts.
    #[test]
    fn a_finished_picture_becomes_light_and_keeps_its_details() {
        for (code, light) in [(0.0, 0.0), (0.2, 0.033105), (0.5, 0.215498), (0.9, 1.768899), (1.0, RENDERED_WHITE)] {
            assert!((rendered_light(code) - light).abs() < 1e-4, "{code}: {}", rendered_light(code));
        }
        assert!((vlog(RENDERED_WHITE) - 0.75).abs() < 1e-5);
        let root = std::env::temp_dir().join(format!("photo-courier-rendered-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let mut picture = Rgb::new(121, 80);
        picture.pixels.chunks_exact_mut(3).for_each(|p| p.copy_from_slice(&[200, 120, 40]));
        for (name, bytes) in [("a.JPG", image::encode_jpeg(&picture, 95, None, None, None).unwrap()), ("a.webp", image::encode_webp(&picture, 100, None, None, None).unwrap())] {
            let path = root.join(name);
            std::fs::write(&path, bytes).unwrap();
            let p = preview(&path, 2048, true, true, &Match::default(), 50.0, None).unwrap();
            // A small picture is not made smaller, and an odd side stays.
            assert_eq!((p.width, p.height, p.full_width, p.rendered, p.lens, p.denoise), (121, 80, 121, true, false, false));
            let light = p.data[(40 * 121 + 60) * 3] as f32 / 65535.0 * p.range;
            assert!((light - rendered_light(200.0 / 255.0)).abs() < 0.03, "{name}: {light}");
            assert!(thumbnail(std::fs::read(&path).unwrap(), 40).unwrap().starts_with(&[0xff, 0xd8]));
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    /// A small DNG through the whole path: read, decode, turn upright.
    #[test]
    fn develops_a_small_dng() {
        let data = crate::dng::tests::mosaic(16, 12);
        let sensor = Sensor::read(data.clone()).unwrap();
        assert_eq!((sensor.width, sensor.height, sensor.orientation, sensor.mosaic), (16, 12, 6, true));
        assert!(sensor.denoisable() && sensor.lens.is_none());
        // No BaselineExposure means 0, which is 0.15 EV above the usual LUMIX value.
        assert!((sensor.gain / BASE_GAIN - 0.15f32.exp2()).abs() < 1e-5);
        // Every sample is a quarter of the way to white and the balance is neutral.
        let px = &sensor.px;
        assert!(sensor.pixel(px, 5, 5).iter().all(|v| (v - 0.25).abs() < 1e-3));
        let jpeg = thumbnail(data, 160).unwrap();
        let picture = image::decode(&jpeg, None).unwrap().image;
        assert_eq!((picture.width, picture.height), (6, 8));
    }

    /// Damaged headers are refused or give some picture; nothing may hang, abort or take all memory.
    /// SOSANG_DAMAGE runs it on a real DNG.
    #[test]
    fn damaged_dngs_do_no_harm() {
        let real = std::env::var_os("SOSANG_DAMAGE").map(|p| std::fs::read(p).unwrap());
        let runs = if real.is_some() { 200 } else { 2000 };
        let data = real.unwrap_or_else(|| crate::dng::tests::mosaic(16, 12));
        let parts = Dng::read(std::io::Cursor::new(&data)).unwrap().parts;
        // The first directory and what comes after it, and the beginning of the picture data.
        let ifd = u32::from_le_bytes([data[4], data[5], data[6], data[7]]) as usize;
        let mut seed = 1u32;
        let mut next = |n: usize| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (seed >> 8) as usize % n
        };
        let mut opened = 0;
        for _ in 0..runs {
            let mut broken = data.clone();
            for _ in 0..1 + next(3) {
                let at = match next(3) {
                    0 => parts[next(parts.len())].0 as usize + next(64),
                    _ => ifd + next(1500.min(data.len() - ifd)),
                };
                broken[at] = next(256) as u8;
            }
            opened += usize::from(Sensor::read(broken).is_ok_and(|s| !shrunk(&s, 64, true).0.is_empty()));
        }
        assert!(opened > 0 && opened < runs, "{opened} of {runs}");
    }

    /// Set SOSANG_RW2 to a real file to check decoding end to end.
    #[test]
    fn develops_a_real_file() {
        let Some(path) = std::env::var_os("SOSANG_RW2") else { return };
        let path = Path::new(&path);
        // SOSANG_MODEL (the model file) also checks AI denoise.
        let ai = std::env::var_os("SOSANG_MODEL").map(|m| denoise::Paths { model: m.into() });
        let amount = if ai.is_some() { 100.0 } else { 0.0 };
        let t = std::time::Instant::now();
        let p = preview(path, 1600, true, true, &Match::default(), amount, ai.as_ref()).unwrap();
        eprintln!("preview {}x{} of {}x{} in {:?} model {:?}", p.width, p.height, p.full_width, p.full_height, t.elapsed(), p.info.model);
        let mut table = Vec::new();
        for b in 0..33 {
            for g in 0..33 {
                for r in 0..33 {
                    table.extend([r, g, b].map(|v| v as f32 / 32.0));
                }
            }
        }
        let t = std::time::Instant::now();
        let settings = Develop { denoise: amount, ..Default::default() };
        let jpeg = render_jpeg(path, settings, &Cube::new(table).unwrap(), &Output { lens: true, ..Default::default() }, None, 92, ai.as_ref()).unwrap();
        eprintln!("full render {} bytes in {:?}", jpeg.len(), t.elapsed());
        let small = Output { webp: Some(72), long_edge: Some(1080), ..Default::default() };
        let webp = render_jpeg(path, Develop::default(), &Cube::new(vec![0.5; 33 * 33 * 33 * 3]).unwrap(), &small, None, 92, None).unwrap();
        assert!(webp.starts_with(b"RIFF") && &webp[8..12] == b"WEBP");
        let heif = render_jpeg(path, Develop::default(), &Cube::new(vec![0.5; 33 * 33 * 33 * 3]).unwrap(), &Output { webp: None, heif: true, ..small }, None, 92, None).unwrap();
        assert!(crate::heif::sniff(&heif) && image::decode(&heif, None).unwrap().exif.is_some());
        let t = std::time::Instant::now();
        let thumb = thumbnail(std::fs::read(path).unwrap(), 160).unwrap();
        eprintln!("thumbnail in {:?}, range {}, denoise {}, lens {}, {:?}", t.elapsed(), p.range, p.denoise, p.lens, p.info);
        if let Some(out) = std::env::var_os("SOSANG_OUT") {
            std::fs::write(Path::new(&out).with_extension("thumb.jpg"), thumb).unwrap();
            std::fs::write(out, jpeg).unwrap();
        }
    }
}
