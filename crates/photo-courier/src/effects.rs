//! Film effects of the RAW tab: halation, grain and vignette. Matches `src/rawEffects.ts` and the
//! preview shader; sizes are relative to the picture.

use crate::image::Rgb;
use crate::raw::{rows, Develop, Tone};

pub const TEXTURE_EDGE: usize = 1536;
pub const CLARITY_EDGE: usize = 512;
pub const HALO_EDGE: usize = 512;

struct Map {
    width: usize,
    height: usize,
    data: Vec<f32>,
}

impl Map {
    fn at(&self, u: f64, v: f64) -> f32 {
        let x = (u * self.width as f64 - 0.5).clamp(0.0, (self.width - 1) as f64);
        let y = (v * self.height as f64 - 0.5).clamp(0.0, (self.height - 1) as f64);
        let (ix, iy) = (x as usize, y as usize);
        let (jx, jy) = ((ix + 1).min(self.width - 1), (iy + 1).min(self.height - 1));
        let (fx, fy) = ((x - ix as f64) as f32, (y - iy as f64) as f32);
        let at = |x: usize, y: usize| self.data[y * self.width + x];
        (at(ix, iy) * (1.0 - fx) + at(jx, iy) * fx) * (1.0 - fy) + (at(ix, jy) * (1.0 - fx) + at(jx, jy) * fx) * fy
    }
}

/// How much brighter than its surroundings (in stops) each place is, and the haze there, from
/// the unadjusted picture. Matches `src/rawDetail.ts`.
pub struct Detail {
    texture: Map,
    clarity: Map,
    veil: Map,
    /// Light that haze adds, for a photo of this brightness.
    haze: f32,
    /// The photo's median, in stops from 18 % grey.
    middle: f32,
}

/// What surrounds each place without crossing strong edges (a guided filter), so that a bright
/// sky gets no glow along a dark roof. `keep` is the variance, in stops², that counts as an edge.
fn surroundings(light: &[f32], width: usize, height: usize, sigma: f64, keep: f32) -> Vec<f32> {
    let mean = blur(light, width, height, sigma);
    let square = blur(&light.iter().map(|v| v * v).collect::<Vec<_>>(), width, height, sigma);
    let follow: Vec<f32> = mean
        .iter()
        .zip(&square)
        .map(|(m, s)| {
            let spread = (s - m * m).max(0.0);
            spread * spread / (spread * spread + keep * keep)
        })
        .collect();
    let a = blur(&follow, width, height, sigma);
    let b = blur(&mean.iter().zip(&follow).map(|(m, f)| m * (1.0 - f)).collect::<Vec<_>>(), width, height, sigma);
    light.iter().zip(a.iter().zip(&b)).map(|(v, (a, b))| a * v + b).collect()
}

fn local(picture: &[[f32; 3]], width: usize, height: usize, sigma: f64, keep: f32) -> Map {
    let light: Vec<f32> = picture.iter().map(|c| (c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722 + 0.005).log2()).collect();
    let size = sigma * width.max(height) as f64;
    let around = if keep > 0.0 { surroundings(&light, width, height, size, keep) } else { blur(&light, width, height, size) };
    Map { width, height, data: light.iter().zip(around).map(|(v, a)| (v - a).clamp(-1.0, 1.0)).collect() }
}

impl Detail {
    /// `fine` is the picture shrunk to `TEXTURE_EDGE`, `wide` to `CLARITY_EDGE`.
    pub fn new(fine: &[[f32; 3]], fw: usize, fh: usize, wide: &[[f32; 3]], ww: usize, wh: usize, tone: &Tone) -> Self {
        let dark: Vec<f32> = wide.iter().map(|c| c[0].min(c[1]).min(c[2])).collect();
        let veil = Map { width: ww, height: wh, data: blur(&dark, ww, wh, 0.03 * ww.max(wh) as f64) };
        Detail { texture: local(fine, fw, fh, 0.0015, 0.0), clarity: local(wide, ww, wh, 0.012, 0.75), veil, haze: 0.18 * (tone.middle * 1.35 + 0.5).clamp(-5.0, 1.0).exp2(), middle: tone.middle }
    }

    /// Dehaze, texture and clarity on one scene-linear pixel at `(u, v)`.
    pub fn apply(&self, mut c: [f32; 3], u: f64, v: f64, settings: &Develop) -> [f32; 3] {
        let dehaze = settings.dehaze / 100.0;
        if dehaze != 0.0 {
            let veil = self.veil.at(u, v);
            c = c.map(|x| if dehaze > 0.0 { (x - dehaze * 0.62 * veil.min(self.haze)).max(x * 0.1) } else { x - dehaze * 1.15 * self.haze });
        }
        let (texture, clarity) = (settings.texture / 100.0, settings.clarity / 100.0);
        if texture != 0.0 || clarity != 0.0 {
            let around = if clarity != 0.0 { self.clarity.at(u, v) } else { 0.0 };
            let y = c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
            let level = (y.max(1e-6) / 0.18).log2();
            // Upwards the brightest parts are spared; downwards only the brighter parts get flatter.
            let much = match (clarity > 0.0, around > 0.0) {
                (true, true) => 1.45 * smooth((1.1 - level) / 3.0),
                (true, false) => 0.8,
                (false, true) => 1.2 * smooth((level - self.middle + 2.2) / 4.2),
                (false, false) => 0.05,
            };
            let gain = (texture * 0.8 * self.texture.at(u, v) + clarity * much * around).exp2();
            c = c.map(|x| x * gain);
        }
        c
    }
}

#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Effects {
    pub halation: f32,
    pub halation_size: f32,
    pub halation_warmth: f32,
    pub grain: f32,
    pub grain_size: f32,
    pub grain_rough: f32,
    pub vignette: f32,
    pub vignette_size: f32,
}

impl Default for Effects {
    fn default() -> Self {
        Effects { halation: 0.0, halation_size: 40.0, halation_warmth: 60.0, grain: 0.0, grain_size: 35.0, grain_rough: 50.0, vignette: 0.0, vignette_size: 50.0 }
    }
}

impl Effects {
    pub fn clamped(self) -> Self {
        let c = |v: f32| if v.is_finite() { v.clamp(0.0, 100.0) } else { 0.0 };
        Effects {
            halation: c(self.halation),
            halation_size: c(self.halation_size),
            halation_warmth: c(self.halation_warmth),
            grain: c(self.grain),
            grain_size: c(self.grain_size),
            grain_rough: c(self.grain_rough),
            vignette: c(self.vignette),
            vignette_size: c(self.vignette_size),
        }
    }
}

fn smooth(x: f32) -> f32 {
    let x = x.clamp(0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

fn hash(x: u32, y: u32, seed: u32) -> f32 {
    let mut h = x.wrapping_mul(0x8da6_b343) ^ y.wrapping_mul(0xd816_3841) ^ seed;
    h = (h ^ (h >> 13)).wrapping_mul(0x5bd1_e995);
    h ^= h >> 15;
    (h & 0xffff) as f32 / 65535.0
}

fn value_noise(u: f64, v: f64, seed: u32) -> f32 {
    let (x, y) = (u.floor(), v.floor());
    let (fx, fy) = (smooth((u - x) as f32), smooth((v - y) as f32));
    let (x, y) = (x as u32, y as u32);
    let (a, b) = (hash(x, y, seed), hash(x + 1, y, seed));
    let (c, d) = (hash(x, y + 1, seed), hash(x + 1, y + 1, seed));
    ((a + (b - a) * fx) * (1.0 - fy) + (c + (d - c) * fx) * fy) * 2.0 - 1.0
}

/// Grain at `(u, v)`, pixel position divided by the long edge.
pub fn grain_at(u: f64, v: f64, e: &Effects) -> f32 {
    let cells = 1600.0 - e.grain_size as f64 * 11.0;
    let rough = e.grain_rough / 200.0;
    value_noise(u * cells, v * cells, 11) * (1.0 - rough) + value_noise(u * cells * 2.3, v * cells * 2.3, 29) * rough
}

/// Add grain to one finished pixel: strongest in the middle tones.
pub fn grain(colour: [f32; 3], u: f64, v: f64, e: &Effects) -> [f32; 3] {
    let light = (colour[0] * 0.2126 + colour[1] * 0.7152 + colour[2] * 0.0722).clamp(0.0, 1.0);
    let amount = grain_at(u, v, e) * e.grain / 100.0 * 0.14 * (4.0 * light * (1.0 - light)).sqrt();
    colour.map(|c| c + amount)
}

/// Brightness factor at `d`, the distance from the middle divided by half the diagonal.
pub fn vignette_at(d: f32, e: &Effects) -> f32 {
    let start = 0.8 - e.vignette_size / 100.0 * 0.7;
    1.0 - e.vignette / 100.0 * 0.85 * smooth((d - start) / (1.0 - start))
}

pub fn vignette(image: &mut Rgb, e: &Effects) {
    if e.vignette <= 0.0 {
        return;
    }
    let (w, h) = (image.width as f32, image.height as f32);
    let half = (w * w + h * h).sqrt() / 2.0;
    let width = image.width;
    rows(&mut image.pixels, width * 3, |y, row| {
        for (x, pixel) in row.chunks_exact_mut(3).enumerate() {
            let (dx, dy) = (x as f32 + 0.5 - w / 2.0, y as f32 + 0.5 - h / 2.0);
            let k = vignette_at((dx * dx + dy * dy).sqrt() / half, e);
            for value in pixel {
                *value = (*value as f32 * k + 0.5) as u8;
            }
        }
    });
}

/// Noise reduction (brightness and colour) and sharpening on a finished picture. The preview's
/// second shader pass does the same; steps grow with the picture so it looks alike at any size.
pub fn detail(image: Rgb, noise: f32, color_noise: f32, sharpen: f32) -> Rgb {
    if noise <= 0.0 && color_noise <= 0.0 && sharpen <= 0.0 {
        return image;
    }
    let (w, h) = (image.width, image.height);
    let step = ((w.max(h) as f64 / 2048.0).round() as isize).max(1);
    let luma = |p: &[u8]| (p[0] as f32 * 0.2126 + p[1] as f32 * 0.7152 + p[2] as f32 * 0.0722) / 255.0;
    let pixel = |x: isize, y: isize| {
        let at = (y.clamp(0, h as isize - 1) as usize * w + x.clamp(0, w as isize - 1) as usize) * 3;
        &image.pixels[at..at + 3]
    };
    let sigma = 0.02 + noise / 100.0 * 0.1;
    let near: Vec<(isize, isize, f32)> = (-2..=2isize).flat_map(|j| (-2..=2isize).map(move |i| (i, j, (-((i * i + j * j) as f32) / 4.5).exp()))).collect();
    let mut out = vec![0u8; image.pixels.len()];
    rows(&mut out, w * 3, |y, row| {
        for (x, result) in row.chunks_exact_mut(3).enumerate() {
            let (x, y) = (x as isize, y as isize);
            let centre = pixel(x, y);
            let y0 = luma(centre);
            let mut chroma = [0, 1, 2].map(|k| centre[k] as f32 / 255.0 - y0);
            let mut light = y0;
            if noise > 0.0 {
                let (mut sum, mut total) = (0.0, 0.0);
                for &(i, j, weight) in &near {
                    let q = luma(pixel(x + i * step, y + j * step));
                    let weight = weight * (-((q - y0) * (q - y0)) / (2.0 * sigma * sigma)).exp();
                    sum += q * weight;
                    total += weight;
                }
                light += (sum / total - y0) * noise / 100.0;
            }
            if color_noise > 0.0 {
                let (mut sum, mut total) = ([0f32; 3], 0.0);
                for &(i, j, weight) in &near {
                    let p = pixel(x + i * step * 2, y + j * step * 2);
                    let q = luma(p);
                    for k in 0..3 {
                        sum[k] += (p[k] as f32 / 255.0 - q) * weight;
                    }
                    total += weight;
                }
                chroma = [0, 1, 2].map(|k| chroma[k] + (sum[k] / total - chroma[k]) * color_noise / 100.0);
            }
            if sharpen > 0.0 {
                let mut around = 0.0;
                for j in -1..=1isize {
                    for i in -1..=1isize {
                        around += luma(pixel(x + i * step, y + j * step)) * ((2 - i.abs()) * (2 - j.abs())) as f32 / 16.0;
                    }
                }
                light += sharpen / 100.0 * 1.5 * (y0 - around) * (1.0 - noise / 200.0);
            }
            for k in 0..3 {
                result[k] = (chroma[k] + light).clamp(0.0, 1.0).mul_add(255.0, 0.5) as u8;
            }
        }
    });
    Rgb { width: w, height: h, pixels: out }
}

/// The blurred light around highlights.
pub struct Halo {
    pub width: usize,
    pub height: usize,
    pub data: Vec<f32>,
    pub tint: [f32; 3],
    pub strength: f32,
}

fn blur(map: &[f32], width: usize, height: usize, sigma: f64) -> Vec<f32> {
    let radius = ((sigma * 3.0).ceil() as isize).max(1);
    let kernel: Vec<f64> = (-radius..=radius).map(|i| (-((i * i) as f64) / (2.0 * sigma * sigma)).exp()).collect();
    let sum: f64 = kernel.iter().sum();
    let pass = |from: &[f32], dx: isize, dy: isize| -> Vec<f32> {
        let mut out = vec![0f32; width * height];
        rows(&mut out, width, |y, row| {
            let y = y as isize;
            for (x, value) in row.iter_mut().enumerate() {
                let x = x as isize;
                let mut total = 0.0;
                for (i, k) in (-radius..=radius).zip(&kernel) {
                    let sx = (x + dx * i).clamp(0, width as isize - 1);
                    let sy = (y + dy * i).clamp(0, height as isize - 1);
                    total += from[sy as usize * width + sx as usize] as f64 * k;
                }
                *value = (total / sum) as f32;
            }
        });
        out
    };
    pass(&pass(map, 1, 0), 0, 1)
}

impl Halo {
    /// `light` holds the adjusted scene luminance of the shrunken picture.
    pub fn new(light: impl Iterator<Item = f32>, width: usize, height: usize, e: &Effects) -> Self {
        let map: Vec<f32> = light.map(|y| (y - 0.6).clamp(0.0, 1.5)).collect();
        let sigma = (0.004 + e.halation_size as f64 / 100.0 * 0.02) * width.max(height) as f64;
        let k = e.halation_warmth / 100.0;
        Halo { width, height, data: blur(&map, width, height, sigma), tint: [1.0, 0.45 - 0.33 * k, 0.2 - 0.18 * k], strength: e.halation / 100.0 * 3.0 }
    }

    /// Add the glow to one scene-linear pixel at `(u, v)`, each 0…1 across the picture.
    pub fn apply(&self, rgb: [f32; 3], u: f64, v: f64) -> [f32; 3] {
        let x = (u * self.width as f64 - 0.5).clamp(0.0, (self.width - 1) as f64);
        let y = (v * self.height as f64 - 0.5).clamp(0.0, (self.height - 1) as f64);
        let (ix, iy) = (x as usize, y as usize);
        let (jx, jy) = ((ix + 1).min(self.width - 1), (iy + 1).min(self.height - 1));
        let (fx, fy) = ((x - ix as f64) as f32, (y - iy as f64) as f32);
        let at = |x: usize, y: usize| self.data[y * self.width + x];
        let glow = (at(ix, iy) * (1.0 - fx) + at(jx, iy) * fx) * (1.0 - fy) + (at(ix, jy) * (1.0 - fx) + at(jx, jy) * fx) * fy;
        // Less inside the light itself.
        let y = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
        let add = glow * self.strength * (1.0 - (y / 1.2).clamp(0.0, 1.0));
        [0, 1, 2].map(|k| rgb[k] + add * self.tint[k])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The same numbers as tests/raw-effects.test.ts.
    #[test]
    fn matches_the_preview_formulas() {
        let e = Effects { grain_size: 40.0, grain_rough: 60.0, vignette: 50.0, ..Default::default() };
        for ((u, v), expected) in [(0.1234, 0.4567), (0.5, 0.25), (0.987, 0.654)].into_iter().zip(GRAIN) {
            assert!((grain_at(u, v, &e) - expected).abs() < 1e-4, "{}", grain_at(u, v, &e));
        }
        assert!((vignette_at(0.0, &e) - 1.0).abs() < 1e-6 && (vignette_at(1.0, &e) - 0.575).abs() < 1e-5);
    }
    const GRAIN: [f32; 3] = [-0.376075, 0.171136, 0.057761];

    /// The same picture and numbers as tests/raw-effects.test.ts.
    #[test]
    fn detail_matches_the_preview() {
        let (w, h) = (512usize, 48usize);
        let picture: Vec<[f32; 3]> = (0..w * h)
            .map(|at| {
                let (x, y) = (at % w, at / w);
                let light = 0.02 + ((x * 7 + y * 3) % 16) as f64 / 32.0 + if x > 320 { 0.8 } else { 0.0 };
                [1.0, 0.8, 0.6].map(|k| ((light * k / 4.0 * 65535.0 + 0.5).floor() / 65535.0 * 4.0) as f32)
            })
            .collect();
        let detail = Detail::new(&picture, w, h, &picture, w, h, &Tone::of(&picture));
        let none = Develop::default();
        let sets = [
            Develop { texture: 100.0, ..none },
            Develop { clarity: 100.0, ..none },
            Develop { clarity: -100.0, ..none },
            Develop { dehaze: 100.0, ..none },
            Develop { dehaze: -100.0, ..none },
            Develop { texture: -50.0, clarity: 60.0, dehaze: 40.0, ..none },
        ];
        let got = sets.map(|set| [(0.2, 0.3), (0.63, 0.5), (0.9, 0.8)].map(|(u, v)| detail.apply([0.2, 0.16, 0.12], u, v, &set)[0]));
        for (got, expected) in got.iter().flatten().zip(DETAIL.iter().flatten()) {
            assert!((got - expected).abs() < 2e-4, "{got} {expected}");
        }
    }
    const DETAIL: [[f32; 3]; 6] = [[0.173185, 0.193834, 0.201473], [0.189287, 0.210072, 0.201429], [0.200689, 0.195475, 0.199338], [0.105371, 0.02, 0.02], [0.614, 0.614, 0.614], [0.168588, 0.120784, 0.11146]];

    #[test]
    fn clarity_lifts_what_is_brighter_than_its_surroundings_and_dehaze_darkens_haze() {
        let (w, h) = (1024usize, 1024usize);
        let picture: Vec<[f32; 3]> = (0..w * h).map(|i| if (i % w).abs_diff(512) < 2 { [0.4; 3] } else { [0.2; 3] }).collect();
        let detail = Detail::new(&picture, w, h, &picture, w, h, &Tone::of(&picture));
        let at = |settings: Develop, x: f64| detail.apply([0.4; 3], x, 0.5, &settings)[0];
        // Clarity leaves the brightest parts alone, so look at the same picture three stops darker too.
        let dim: Vec<[f32; 3]> = picture.iter().map(|c| c.map(|v| v / 8.0)).collect();
        let dim_detail = Detail::new(&dim, w, h, &dim, w, h, &Tone::of(&dim));
        let clear = Develop { clarity: 100.0, ..Default::default() };
        assert!(dim_detail.apply([0.05; 3], 0.5, 0.5, &clear)[0] > 0.0575);
        assert!((0.4..0.41).contains(&at(clear, 0.5)));
        assert!(dim_detail.apply([0.05; 3], 0.5, 0.5, &Develop { clarity: -100.0, ..Default::default() })[0] < 0.045);
        assert!(at(Develop { texture: 100.0, ..Default::default() }, 0.5) > 0.4);
        assert!(at(Develop { dehaze: 100.0, ..Default::default() }, 0.5) < 0.3);
        assert!(at(Develop { dehaze: -100.0, ..Default::default() }, 0.5) > 0.4);
    }

    #[test]
    fn noise_reduction_smooths_and_sharpening_steepens_an_edge() {
        let mut picture = Rgb::new(40, 40);
        for y in 0..40 {
            for x in 0..40 {
                let v = if x < 20 { 60 } else { 180 } + if (x + y) % 2 == 0 { 6 } else { 0 };
                picture.pixels[(y * 40 + x) * 3..(y * 40 + x) * 3 + 3].fill(v);
            }
        }
        let at = |image: &Rgb, x: usize, y: usize| image.pixels[(y * 40 + x) * 3] as i32;
        let smooth = detail(picture.clone(), 100.0, 0.0, 0.0);
        assert!((at(&smooth, 8, 8) - at(&smooth, 9, 8)).abs() < 3);
        assert!(at(&smooth, 22, 8) - at(&smooth, 17, 8) > 100);
        let sharp = detail(picture.clone(), 0.0, 0.0, 100.0);
        assert!(at(&sharp, 20, 9) - at(&sharp, 19, 9) > at(&picture, 20, 9) - at(&picture, 19, 9));
    }

    #[test]
    fn halation_glows_red_around_a_light() {
        let (w, h) = (64, 48);
        let light = (0..w * h).map(|i| if i % w > 28 && i % w < 36 && i / w > 20 && i / w < 28 { 2.0 } else { 0.0 });
        let halo = Halo::new(light, w, h, &Effects { halation: 50.0, ..Default::default() });
        let near = halo.apply([0.02; 3], 38.0 / 64.0, 0.5);
        let far = halo.apply([0.02; 3], 2.0 / 64.0, 0.05);
        assert!(near[0] > near[1] && near[0] > 0.03 && (far[0] - 0.02).abs() < 1e-3, "{near:?} {far:?}");
    }
}
