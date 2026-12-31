//! Halation and grain after spektrafilm by Andrea Volpato (GPL-3.0, `model/diffusion.py` and
//! `model/grain.py`). `src/filmEffects.ts` holds the same numbers for the previews. Lengths are
//! micrometres on 35 mm film: the picture's long edge is 35 mm, whatever its pixels.

use crate::adjust::Adjust;
use crate::effects::{blur, Effects};
use crate::image::Rgb;
use crate::raw::{rendered_light, rendered_value, rows};

const LONG_EDGE_UM: f64 = 35_000.0;

/// Light that went through the film and came back from its rear side: three bounces, each half as
/// strong as the last, blurred by `sigma·√k`. Blurring the last bounce once more gives the next.
pub struct Halation {
    width: usize,
    height: usize,
    light: Vec<[f32; 3]>,
    strength: [f32; 3],
    lights: Lights,
}

/// Spektrafilm's `boost_highlights` at its usual range (0.3) and protection (4 stops above grey):
/// a camera cuts off what a lamp is brighter than white, film does not. Spektrafilm measures
/// against the brightest pixel; here it is the camera's white, so a photo without blown lights
/// stays as it is.
#[derive(Clone, Copy)]
struct Lights {
    /// What the camera's white has become after the sliders, per colour.
    white: [f32; 3],
    /// How many times brighter white becomes.
    times: f32,
}

/// Lights start here, as a share of white.
const LIGHTS_FROM: f32 = 0.694;
/// 28^0.7
const LIGHTS_CURVE: f32 = 10.304;

impl Lights {
    fn new(white: [f32; 3], e: &Effects) -> Self {
        Lights { white: white.map(|w| w.max(1e-4)), times: (e.halation_lights / 100.0 * 6.0).exp2() }
    }

    /// (added, its slope) at `x`, a share of white between `LIGHTS_FROM` and 1.
    fn curve(&self, x: f32) -> (f32, f32) {
        let at = |x: f32| (LIGHTS_CURVE * (x - LIGHTS_FROM)).exp() - LIGHTS_CURVE * (x - LIGHTS_FROM) - 1.0;
        let k = (self.times - 1.0) / at(1.0);
        (k * at(x), k * LIGHTS_CURVE * ((LIGHTS_CURVE * (x - LIGHTS_FROM)).exp() - 1.0))
    }

    fn raise(&self, k: usize, value: f32) -> f32 {
        let x = value / self.white[k];
        if x <= LIGHTS_FROM { value } else if x >= 1.0 { value * self.times } else { value + self.curve(x).0 * self.white[k] }
    }

    /// The way back.
    fn lower(&self, k: usize, value: f32) -> f32 {
        let y = value / self.white[k];
        if y <= LIGHTS_FROM {
            return value;
        }
        if y >= self.times {
            return value / self.times;
        }
        let mut x = 1.0;
        for _ in 0..9 {
            let (added, slope) = self.curve(x);
            x -= (x + added - y) / (1.0 + slope);
        }
        x * self.white[k]
    }
}

/// Share of the light that comes back, per colour. 50 is a film with an ordinary antihalation
/// layer, 100 one without; both are spektrafilm's own values.
fn strength(e: &Effects) -> [f32; 3] {
    const WEAK: [f32; 3] = [0.08, 0.02, 0.0];
    const NONE: [f32; 3] = [0.30, 0.10, 0.015];
    let (low, high) = ((e.halation / 50.0).min(1.0), (e.halation / 50.0 - 1.0).max(0.0));
    let pale = (100.0 - e.halation_warmth) / 40.0;
    [0, 1, 2].map(|k| (WEAK[k] * low + (NONE[k] - WEAK[k]) * high) * if k == 0 { 1.0 } else { pale })
}

/// How far the light spreads compared with real film.
fn spread(e: &Effects) -> f64 {
    ((e.halation_size as f64 - 40.0) / 20.0).exp2()
}

/// Long edge of the copy the light is spread in: small enough that the blur stays quick.
pub fn halation_edge(e: &Effects) -> usize {
    let spread = spread(e);
    if spread <= 2.0 { 1024 } else if spread <= 4.0 { 512 } else { 256 }
}

impl Halation {
    /// `light` holds the adjusted scene light of the picture shrunk to `halation_edge`, `white`
    /// that of the brightest neutral the camera records.
    pub fn new(light: Vec<[f32; 3]>, width: usize, height: usize, white: [f32; 3], e: &Effects) -> Self {
        Self::with(light, width, height, white, e, strength(e))
    }

    fn with(light: Vec<[f32; 3]>, width: usize, height: usize, white: [f32; 3], e: &Effects, strength: [f32; 3]) -> Self {
        let lights = Lights::new(white, e);
        let sigma = 65.0 * spread(e) * width.max(height) as f64 / LONG_EDGE_UM;
        let mut sum = vec![[0f32; 3]; light.len()];
        for k in (0..3).filter(|&k| strength[k] > 0.0) {
            let mut bounce: Vec<f32> = light.iter().map(|c| lights.raise(k, c[k].max(0.0))).collect();
            for weight in [4.0 / 7.0, 2.0 / 7.0, 1.0 / 7.0] {
                bounce = blur(&bounce, width, height, sigma);
                sum.iter_mut().zip(&bounce).for_each(|(s, b)| s[k] += b * weight);
            }
        }
        Halation { width, height, light: sum, strength, lights }
    }

    /// One scene-linear pixel at `(u, v)`, each 0…1 across the picture. Even areas stay as they are.
    pub fn apply(&self, rgb: [f32; 3], u: f64, v: f64) -> [f32; 3] {
        let x = (u * self.width as f64 - 0.5).clamp(0.0, (self.width - 1) as f64);
        let y = (v * self.height as f64 - 0.5).clamp(0.0, (self.height - 1) as f64);
        let (ix, iy) = (x as usize, y as usize);
        let (jx, jy) = ((ix + 1).min(self.width - 1), (iy + 1).min(self.height - 1));
        let (fx, fy) = ((x - ix as f64) as f32, (y - iy as f64) as f32);
        let at = |x: usize, y: usize| self.light[y * self.width + x];
        let (a, b, c, d) = (at(ix, iy), at(jx, iy), at(ix, jy), at(jx, jy));
        [0, 1, 2].map(|k| {
            let back = (a[k] * (1.0 - fx) + b[k] * fx) * (1.0 - fy) + (c[k] * (1.0 - fx) + d[k] * fx) * fy;
            if self.strength[k] <= 0.0 {
                return rgb[k];
            }
            self.lights.lower(k, (self.lights.raise(k, rgb[k]) + self.strength[k] * back) / (1.0 + self.strength[k]))
        })
    }
}

const TILE: usize = 512;

/// How much the grain of the three dye layers moves red, green and blue, from the darkest to the
/// brightest tone the look can make: [r←1, g←1, g←2, b←1, b←2, b←3] for a pixel of 1 µm. Measured
/// in spektrafilm's particle model, Portra 400 on Portra Endura, by `pipeline/measure_grain.py`.
#[rustfmt::skip]
const GRAIN: [[f32; 6]; 17] = [
    [0.000, 0.000, 0.000, 0.000, 0.000, 0.000],
    [0.266, 0.018, 0.144, -0.029, 0.123, 0.257],
    [0.420, 0.041, 0.234, -0.028, 0.182, 0.385],
    [0.511, 0.060, 0.292, -0.027, 0.210, 0.464],
    [0.563, 0.068, 0.333, -0.026, 0.227, 0.517],
    [0.596, 0.074, 0.359, -0.030, 0.242, 0.563],
    [0.606, 0.077, 0.379, -0.029, 0.252, 0.596],
    [0.609, 0.081, 0.396, -0.031, 0.262, 0.617],
    [0.608, 0.077, 0.402, -0.034, 0.264, 0.636],
    [0.594, 0.078, 0.404, -0.038, 0.262, 0.644],
    [0.582, 0.077, 0.400, -0.028, 0.262, 0.637],
    [0.561, 0.077, 0.384, -0.031, 0.252, 0.615],
    [0.527, 0.071, 0.356, -0.024, 0.224, 0.580],
    [0.470, 0.055, 0.320, -0.025, 0.197, 0.528],
    [0.382, 0.025, 0.248, -0.041, 0.144, 0.447],
    [0.249, -0.003, 0.151, -0.049, 0.067, 0.316],
    [0.000, 0.000, 0.000, 0.000, 0.000, 0.000],
];

fn mix(mut h: u32) -> u32 {
    h = (h ^ (h >> 16)).wrapping_mul(0x85eb_ca6b);
    h = (h ^ (h >> 13)).wrapping_mul(0xc2b2_ae35);
    h ^ (h >> 16)
}

fn hash(x: u32, y: u32, seed: u32) -> u32 {
    mix(mix(mix(x.wrapping_add(seed)).wrapping_add(y)).wrapping_add(0x9e37_79b9))
}

/// Normally distributed noise with deviation 1.
fn normal(x: u32, y: u32, seed: u32) -> f32 {
    let one = |h: u32| (h as f64 + 0.5) / 4_294_967_296.0;
    let h = hash(x, y, seed);
    ((-2.0 * one(h).ln()).sqrt() * (std::f64::consts::TAU * one(mix(h.wrapping_add(0x9e37_79b9)))).cos()) as f32
}

/// The tones a look can make, black to white, and whether it is black and white.
#[derive(Clone, Copy)]
pub struct Tones {
    pub black: [f32; 3],
    pub white: [f32; 3],
    pub grey: bool,
}

pub struct Grain {
    tile: Vec<[f32; 3]>,
    amount: f32,
    tones: Tones,
}

impl Grain {
    /// For a whole picture `long` pixels long.
    pub fn new(long: usize, tones: Tones, e: &Effects) -> Self {
        // Larger grain is the same film enlarged more; rougher grain is printed more sharply.
        let enlarged = ((e.grain_size as f64 - 35.0) / 32.5).exp2();
        let pixel = LONG_EDGE_UM / long as f64 / enlarged;
        // 0.65 pixels of a 24-megapixel scan.
        let sigma = 3.79 * ((50.0 - e.grain_rough as f64) / 50.0).exp2() / pixel;
        let radius = (sigma * 3.0).ceil() as usize;
        let kernel: Vec<f32> = (0..=radius * 2).map(|i| if sigma > 0.0 { (-((i as f64 - radius as f64).powi(2)) / (2.0 * sigma * sigma)).exp() as f32 } else { 1.0 }).collect();
        let sum: f32 = kernel.iter().sum();
        let mut tile = vec![[0f32; 3]; TILE * TILE];
        rows(&mut tile, TILE, |y, row| row.iter_mut().enumerate().for_each(|(x, out)| *out = [0, 1, 2].map(|k| normal(x as u32, y as u32, k * 7919))));
        for (dx, dy) in [(1, 0), (0, 1)] {
            let from = tile.clone();
            rows(&mut tile, TILE, |y, row| {
                for (x, out) in row.iter_mut().enumerate() {
                    let mut total = [0f32; 3];
                    for (i, w) in kernel.iter().enumerate() {
                        let step = |at: usize, d: usize| if d == 1 { (at + i + TILE * 8 - radius) % TILE } else { at };
                        let c = from[step(y, dy) * TILE + step(x, dx)];
                        (0..3).for_each(|k| total[k] += c[k] * w);
                    }
                    *out = total.map(|v| v / sum);
                }
            });
        }
        Grain { tile, amount: e.grain / 50.0 / pixel as f32, tones }
    }

    /// One finished colour at pixel `(x, y)`.
    pub fn apply(&self, colour: [f32; 3], x: usize, y: usize) -> [f32; 3] {
        // Every tile starts at another place, so that nothing repeats.
        let start = hash((x / TILE) as u32, (y / TILE) as u32, 5) as usize;
        let n = self.tile[(y + (start >> 9)) % TILE * TILE + (x + start) % TILE];
        let Tones { black, white, grey } = self.tones;
        [0, 1, 2].map(|k| {
            let span = white[k] - black[k];
            let (from, span) = if span > 0.1 { (black[k], span) } else { (0.0, 1.0) };
            let level = ((colour[k] - from) / span).clamp(0.0, 1.0) * 16.0;
            let (i, f) = ((level as usize).min(15), level - (level as usize).min(15) as f32);
            let t = |j: usize| GRAIN[i][j] * (1.0 - f) + GRAIN[i + 1][j] * f;
            let moved = match (grey, k) {
                (true, _) => t(1) * n[0] + t(2) * n[1],
                (_, 0) => t(0) * n[0],
                (_, 1) => t(1) * n[0] + t(2) * n[1],
                _ => t(3) * n[0] + t(4) * n[1] + t(5) * n[2],
            };
            colour[k] + moved * span * self.amount
        })
    }
}

/// Whole and part pixels that pixel `i` of `n` covers in a side of `m`, with their shares.
fn covered(i: usize, n: usize, m: usize) -> impl Iterator<Item = (usize, f32)> {
    let (from, to) = (i as f64 * m as f64 / n as f64, (i + 1) as f64 * m as f64 / n as f64);
    (from as usize..(to.ceil() as usize).min(m)).map(move |at| (at, ((to.min((at + 1) as f64) - from.max(at as f64)) * n as f64 / m as f64) as f32))
}

/// A copy of a finished photo at `halation_edge`. It averages light, not values: a thin bright
/// line keeps its light. Matches `shrink` in `src/courierAdjust.ts`.
pub fn small(image: &Rgb, e: &Effects) -> Rgb {
    let (longest, edge) = (image.width.max(image.height), halation_edge(e));
    if longest <= edge {
        return image.clone();
    }
    let side = |n: usize| ((n * edge) as f64 / longest as f64).round().max(1.0) as usize;
    let mut out = Rgb::new(side(image.width), side(image.height));
    let light: [f32; 256] = std::array::from_fn(|v| rendered_light(v as f32 / 255.0));
    let (width, height) = (out.width, out.height);
    let across: Vec<Vec<(usize, f32)>> = (0..width).map(|x| covered(x, width, image.width).collect()).collect();
    rows(&mut out.pixels, width * 3, |y, row| {
        let mut sum = vec![[0f32; 3]; width];
        for (sy, share) in covered(y, height, image.height) {
            let from = &image.pixels[sy * image.width * 3..(sy + 1) * image.width * 3];
            for (sum, across) in sum.iter_mut().zip(&across) {
                for &(sx, part) in across {
                    (0..3).for_each(|k| sum[k] += light[from[sx * 3 + k] as usize] * share * part);
                }
            }
        }
        for (pixel, sum) in row.chunks_exact_mut(3).zip(sum) {
            (0..3).for_each(|k| pixel[k] = rendered_value(sum[k]).mul_add(255.0, 0.5) as u8);
        }
    });
    out
}

/// The film effects of a finished photo in the sending view.
pub struct Finish {
    halation: Option<Halation>,
    grey: bool,
    effects: Effects,
}

impl Finish {
    /// `small` is the upright photo from `small`, before `adjust`.
    pub fn new(small: &Rgb, adjust: &Adjust, e: &Effects) -> Self {
        // A black and white photo stays one.
        let grey = adjust.saturation <= -100.0
            || adjust.temperature == 0.0 && adjust.tint == 0.0 && small.pixels.chunks_exact(3).all(|p| p[0].max(p[1]).max(p[2]) - p[0].min(p[1]).min(p[2]) <= 6);
        let halation = (e.halation > 0.0).then(|| {
            let light = small.pixels.chunks_exact(3).map(|p| adjust.colour([p[0], p[1], p[2]].map(|v| v as f32 / 255.0)).map(rendered_light)).collect();
            let white = adjust.colour([1.0; 3]).map(rendered_light);
            Halation::with(light, small.width, small.height, white, e, if grey { [strength(e)[0]; 3] } else { strength(e) })
        });
        Finish { halation, grey, effects: *e }
    }

    /// Halation and grain on the adjusted upright photo; the same formula as the shader in
    /// `src/courierAdjust.ts`.
    pub fn apply(&self, image: &mut Rgb) {
        let (width, w, h) = (image.width, image.width as f64, image.height as f64);
        let tones = Tones { black: [0.0; 3], white: [1.0; 3], grey: self.grey };
        let grain = (self.effects.grain > 0.0).then(|| Grain::new(image.width.max(image.height), tones, &self.effects));
        rows(&mut image.pixels, width * 3, |y, row| {
            for (x, pixel) in row.chunks_exact_mut(3).enumerate() {
                let mut colour = [0, 1, 2].map(|k| pixel[k] as f32 / 255.0);
                if let Some(halation) = &self.halation {
                    colour = halation.apply(colour.map(rendered_light), (x as f64 + 0.5) / w, (y as f64 + 0.5) / h).map(rendered_value);
                }
                if let Some(grain) = &grain {
                    colour = grain.apply(colour, x, y);
                }
                for k in 0..3 {
                    pixel[k] = colour[k].clamp(0.0, 1.0).mul_add(255.0, 0.5) as u8;
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WIDE: Tones = Tones { black: [0.0; 3], white: [1.0; 3], grey: false };

    /// The numbers are spektrafilm's own, from `apply_halation_um` without scatter.
    #[test]
    fn halation_is_that_of_spektrafilm() {
        let (w, h) = (1024, 24);
        let light: Vec<[f32; 3]> = (0..w * h)
            .map(|i| match (i % w, i / w) {
                (900.., _) => [1.0, 0.5, 0.25],
                (500..=523, 8..=15) => [4.0; 3],
                _ => [0.05; 3],
            })
            .collect();
        let expected = [
            (50.0, [[3.97127, 3.9924, 4.0], [0.08436, 0.05909, 0.05], [0.05161, 0.05043, 0.05], [0.05467, 0.05059, 0.05], [0.05, 0.05, 0.05]]),
            (100.0, [[3.9105, 3.96474, 3.99427], [0.15704, 0.09217, 0.05685], [0.05502, 0.05198, 0.05032], [0.06454, 0.05271, 0.0502], [0.05, 0.05, 0.05]]),
        ];
        for (amount, points) in expected {
            let e = Effects { halation: amount, halation_lights: 0.0, ..Default::default() };
            assert_eq!(halation_edge(&e), 1024);
            let made = Halation::new(light.clone(), w, h, [4.0; 3], &e);
            for ((x, y), want) in [(512, 12), (526, 12), (530, 12), (896, 12), (100, 4)].into_iter().zip(points) {
                let got = made.apply(light[y * w + x], (x as f64 + 0.5) / w as f64, (y as f64 + 0.5) / h as f64);
                for k in 0..3 {
                    assert!((got[k] - want[k]).abs() < 0.003, "{amount} ({x}, {y}): {got:?} {want:?}");
                }
            }
        }
    }

    /// The numbers are those of spektrafilm's `boost_highlights` for three stops.
    #[test]
    fn blown_lights_are_raised_as_in_spektrafilm() {
        let lights = Lights::new([1.0, 2.0, 4.0], &Effects::default());
        for (x, want) in [(0.5, 0.5000), (0.75, 0.8241), (0.85, 1.7162), (0.95, 4.7110), (1.0, 8.0000)] {
            for k in 0..3 {
                let raised = lights.raise(k, x * lights.white[k]);
                assert!((raised / lights.white[k] - want).abs() < 0.002, "{x}: {raised} {want}");
                assert!((lights.lower(k, raised) - x * lights.white[k]).abs() < 1e-4, "{x}");
            }
        }
        // An even area stays as it is, however bright.
        let made = Halation::new(vec![[1.0; 3]; 64], 8, 8, [1.0; 3], &Effects { halation: 100.0, ..Default::default() });
        assert!(made.apply([1.0; 3], 0.5, 0.5).iter().all(|v| (v - 1.0).abs() < 1e-3));
    }

    /// Spektrafilm at 24 megapixels before its 0.65-pixel blur: 0.10, 0.07, 0.11 of the tones at the middle.
    #[test]
    fn grain_is_as_strong_as_in_spektrafilm() {
        let deviation = |e: Effects, tones: Tones, long: usize, level: f32| {
            let grain = Grain::new(long, tones, &e);
            let mut sum = [0f64; 3];
            (0..TILE * TILE).for_each(|i| {
                let c = grain.apply([level; 3], i % TILE, i / TILE);
                (0..3).for_each(|k| sum[k] += ((c[k] - level) as f64).powi(2));
            });
            sum.map(|s| (s / (TILE * TILE) as f64).sqrt())
        };
        let real = Effects { grain: 50.0, ..Default::default() };
        let near = |got: [f64; 3], want: [f64; 3]| got.iter().zip(want).for_each(|(g, w)| assert!((g / w - 1.0).abs() < 0.03, "{got:?} {want:?}"));
        near(deviation(Effects { grain_rough: 100.0, ..real }, WIDE, 1000, 0.5), [0.608, 0.409, 0.689].map(|v| v / 35.0));
        // The blur leaves 0.447 of it, and twice the slider is twice the grain.
        near(deviation(real, WIDE, 6000, 0.5), [0.0466, 0.0313, 0.0528]);
        near(deviation(Effects { grain: 100.0, ..real }, WIDE, 6000, 0.5), [0.0932, 0.0627, 0.1056]);
        assert_eq!(deviation(real, WIDE, 6000, 1.0), [0.0; 3]);
        assert_eq!(deviation(real, Tones { white: [0.85; 3], ..WIDE }, 6000, 0.85), [0.0; 3]);
        let c = Grain::new(6000, Tones { grey: true, ..WIDE }, &real).apply([0.5; 3], 700, 900);
        assert!(c[0] == c[1] && c[1] == c[2] && c[0] != 0.5);
    }

    /// The same numbers as tests/film-effects.test.ts.
    #[test]
    fn matches_the_preview() {
        let e = Effects { halation: 70.0, halation_size: 65.0, halation_warmth: 30.0, grain: 80.0, grain_size: 60.0, grain_rough: 30.0, ..Default::default() };
        let grain = Grain::new(3000, WIDE, &e);
        let got = [grain.tile[0], grain.tile[70_000], strength(&e), [spread(&e) as f32, halation_edge(&e) as f32, grain.amount]];
        for (got, want) in got.iter().flatten().zip(SHARED.iter().flatten()) {
            assert!((got - want).abs() < 1e-4 * want.abs().max(1.0), "{got} {want}");
        }
    }
    /// The same picture and numbers as tests/courier-adjust.test.ts.
    #[test]
    fn a_small_copy_keeps_the_light() {
        let mut image = Rgb::new(1536, 3);
        image.pixels.chunks_exact_mut(3).enumerate().for_each(|(i, p)| p.fill([20, 255, 90][i % 3]));
        let made = small(&image, &Effects::default());
        assert_eq!((made.width, made.height, made.pixels[0], made.pixels[3]), (1024, 2, 222, 224));
    }

    const SHARED: [[f32; 3]; 4] = [[-0.068383, -0.107694, 0.218455], [-0.092708, 0.788369, -0.287482], [0.168, 0.091, 0.0105], [2.378414, 512.0, 0.233741]];

    #[test]
    fn a_finished_photo_glows_around_lights_and_keeps_even_areas() {
        for v in 0..=255u8 {
            assert_eq!(rendered_value(rendered_light(v as f32 / 255.0)).mul_add(255.0, 0.5) as u8, v);
        }
        let mut image = Rgb::new(1200, 96);
        image.pixels.fill(60);
        for y in 40..56 {
            image.pixels[(y * 1200 + 600) * 3..(y * 1200 + 640) * 3].fill(255);
        }
        let at = |i: &Rgb, x: usize, y: usize| [0, 1, 2].map(|k| i.pixels[(y * 1200 + x) * 3 + k]);
        let e = Effects { halation: 100.0, ..Default::default() };
        // One coloured patch: otherwise it is a black and white photo.
        image.pixels[..300].copy_from_slice(&[200, 60, 20].repeat(100));
        let run = |image: &Rgb, e: &Effects| {
            let mut out = image.clone();
            Finish::new(&small(image, e), &Adjust::default(), e).apply(&mut out);
            out
        };
        let glowing = run(&image, &e);
        let near = at(&glowing, 598, 48);
        assert!(near[0] > 100 && near[0] > near[1] + 20 && near[1] > near[2], "{near:?}");
        assert_eq!([at(&glowing, 620, 48), at(&glowing, 10, 10)], [[255; 3], [60; 3]]);
        let grainy = run(&image, &Effects { grain: 50.0, ..Default::default() });
        assert!(grainy != image && at(&grainy, 620, 48) == [255; 3]);
        image.pixels[..300].fill(60);
        let both = run(&image, &Effects { grain: 50.0, halation: 100.0, ..Default::default() });
        assert!(both.pixels.chunks_exact(3).all(|p| p[0] == p[1] && p[1] == p[2]) && at(&both, 598, 48)[0] > 90);
    }
}
