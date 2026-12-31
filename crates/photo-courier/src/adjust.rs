//! Basic tone and colour adjustments: exposure, contrast, highlights, shadows, temperature,
//! tint and saturation. Every step depends only on the pixel's own colour, so the preview (a
//! WebGL shader in `src/courierAdjust.ts`) runs the same formula on screen. Keep the two in step:
//! (Halation and grain sit here only as settings.) `tests/courier-adjust.test.ts` and the test below check the same sample values.

use crate::effects::Effects;
use crate::image::Rgb;
use serde::Deserialize;

/// Slider values as the app shows them. Exposure is in EV (−3…+3); the rest run −100…+100.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Adjust {
    pub exposure: f32,
    pub contrast: f32,
    pub highlights: f32,
    pub shadows: f32,
    pub temperature: f32,
    pub tint: f32,
    pub saturation: f32,
    /// Film effects, 0…100, on the finished colours (`film::Finish`).
    pub halation: f32,
    pub halation_size: f32,
    pub halation_lights: f32,
    pub halation_warmth: f32,
    pub grain: f32,
    pub grain_size: f32,
    pub grain_rough: f32,
}

impl Default for Adjust {
    fn default() -> Self {
        let Effects { halation, halation_size, halation_lights, halation_warmth, grain, grain_size, grain_rough, .. } = Effects::default();
        Adjust {
            exposure: 0.0,
            contrast: 0.0,
            highlights: 0.0,
            shadows: 0.0,
            temperature: 0.0,
            tint: 0.0,
            saturation: 0.0,
            halation,
            halation_size,
            halation_lights,
            halation_warmth,
            grain,
            grain_size,
            grain_rough,
        }
    }
}

impl Adjust {
    /// Values outside the slider ranges (or not numbers) are pulled back in.
    pub fn clamped(self) -> Adjust {
        let c = |v: f32, limit: f32| if v.is_finite() { v.clamp(-limit, limit) } else { 0.0 };
        Adjust {
            exposure: c(self.exposure, 3.0),
            contrast: c(self.contrast, 100.0),
            highlights: c(self.highlights, 100.0),
            shadows: c(self.shadows, 100.0),
            temperature: c(self.temperature, 100.0),
            tint: c(self.tint, 100.0),
            saturation: c(self.saturation, 100.0),
            ..self.with(self.effects())
        }
    }

    fn with(self, e: Effects) -> Adjust {
        Adjust {
            halation: e.halation,
            halation_size: e.halation_size,
            halation_lights: e.halation_lights,
            halation_warmth: e.halation_warmth,
            grain: e.grain,
            grain_size: e.grain_size,
            grain_rough: e.grain_rough,
            ..self
        }
    }

    /// The film effects, inside their ranges.
    pub fn effects(&self) -> Effects {
        Effects {
            halation: self.halation,
            halation_size: self.halation_size,
            halation_lights: self.halation_lights,
            halation_warmth: self.halation_warmth,
            grain: self.grain,
            grain_size: self.grain_size,
            grain_rough: self.grain_rough,
            ..Effects::default()
        }
        .clamped()
    }

    /// The tone and colour sliders alone.
    fn tone(self) -> Adjust {
        self.with(Effects::default())
    }

    /// One colour, channels 0…1 in sRGB.
    pub fn colour(&self, rgb: [f32; 3]) -> [f32; 3] {
        if self.tone().is_identity() { rgb } else { pixel(self, white_balance(self.temperature, self.tint), rgb) }
    }

    /// Whether the photo stays as it is. The finer settings of an effect that is off change nothing.
    pub fn is_identity(&self) -> bool {
        self.halation == 0.0 && self.grain == 0.0 && self.tone() == Adjust::default()
    }
}

fn to_linear(v: f32) -> f32 {
    if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
}

fn to_srgb(v: f32) -> f32 {
    let v = v.clamp(0.0, 1.0);
    if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }
}

const LUMA: [f32; 3] = [0.2126, 0.7152, 0.0722];

fn luma(c: [f32; 3]) -> f32 {
    c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2]
}

/// Linear-light gains for temperature and tint, scaled so a neutral grey keeps its brightness.
fn white_balance(temperature: f32, tint: f32) -> [f32; 3] {
    let (t, n) = (temperature / 100.0, tint / 100.0);
    let gains = [(0.4 * t + 0.2 * n).exp2(), (-0.4 * n).exp2(), (-0.4 * t + 0.2 * n).exp2()];
    let y = luma(gains);
    [gains[0] / y, gains[1] / y, gains[2] / y]
}

/// The whole adjustment for one colour, channels 0…1 in sRGB. The shader mirrors this line by line.
pub fn pixel(a: &Adjust, wb: [f32; 3], rgb: [f32; 3]) -> [f32; 3] {
    let gain = a.exposure.exp2();
    // 1. White balance and exposure in linear light.
    let mut c = [0.0f32; 3];
    for i in 0..3 {
        c[i] = to_srgb(to_linear(rgb[i]) * wb[i] * gain);
    }
    // 2. Shadows and highlights move the brightness of dark and bright tones.
    let l = luma(c);
    let (s, h) = (a.shadows / 100.0, a.highlights / 100.0);
    let delta = s * 2.37 * l * (1.0 - l).powi(3) + h * 2.37 * l.powi(3) * (1.0 - l);
    for v in &mut c {
        *v = (*v + delta).clamp(0.0, 1.0);
    }
    // 3. Contrast: an S-curve above zero, a gentle flattening below.
    let k = a.contrast / 100.0;
    for v in &mut c {
        *v = if k >= 0.0 { *v + (*v * *v * (3.0 - 2.0 * *v) - *v) * k } else { *v + k * 0.5 * (*v - 0.5) };
    }
    // 4. Saturation around each pixel's own brightness.
    let l = luma(c);
    let amount = 1.0 + a.saturation / 100.0;
    for v in &mut c {
        *v = (l + (*v - l) * amount).clamp(0.0, 1.0);
    }
    c
}

/// Apply in place. A neutral `Adjust` leaves the pixels untouched.
pub fn apply(image: &mut Rgb, adjust: &Adjust) {
    let a = adjust.clamped().tone();
    if a.is_identity() || image.pixels.is_empty() {
        return;
    }
    let wb = white_balance(a.temperature, a.tint);
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(1, 16);
    let per = (image.pixels.len() / 3).div_ceil(threads) * 3;
    std::thread::scope(|scope| {
        for chunk in image.pixels.chunks_mut(per) {
            scope.spawn(move || {
                for px in chunk.chunks_exact_mut(3) {
                    let out = pixel(&a, wb, [px[0] as f32 / 255.0, px[1] as f32 / 255.0, px[2] as f32 / 255.0]);
                    for i in 0..3 {
                        px[i] = (out[i] * 255.0).round() as u8;
                    }
                }
            });
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(a: Adjust, rgb: [u8; 3]) -> [u8; 3] {
        let mut img = Rgb { width: 1, height: 1, pixels: rgb.to_vec() };
        apply(&mut img, &a);
        [img.pixels[0], img.pixels[1], img.pixels[2]]
    }

    #[test]
    fn neutral_settings_change_nothing() {
        for rgb in [[0, 0, 0], [12, 128, 250], [255, 255, 255]] {
            assert_eq!(run(Adjust::default(), rgb), rgb);
        }
    }

    #[test]
    fn each_slider_moves_the_expected_way() {
        let grey = [118, 118, 118];
        let up = |a: Adjust| run(a, grey);
        assert!(up(Adjust { exposure: 1.0, ..Default::default() })[1] > 150);
        assert!(up(Adjust { exposure: -1.0, ..Default::default() })[1] < 90);
        let warm = up(Adjust { temperature: 60.0, ..Default::default() });
        assert!(warm[0] > warm[1] && warm[1] > warm[2], "{warm:?}");
        let magenta = up(Adjust { tint: 60.0, ..Default::default() });
        assert!(magenta[1] < magenta[0] && magenta[1] < magenta[2], "{magenta:?}");
        assert!(run(Adjust { shadows: 100.0, ..Default::default() }, [40, 40, 40])[0] > 60);
        assert!(run(Adjust { highlights: -100.0, ..Default::default() }, [215, 215, 215])[0] < 195);
        let c = Adjust { contrast: 100.0, ..Default::default() };
        assert!(run(c, [64, 64, 64])[0] < 64 && run(c, [192, 192, 192])[0] > 192);
        assert_eq!(run(Adjust { saturation: -100.0, ..Default::default() }, [200, 80, 40]).iter().collect::<std::collections::HashSet<_>>().len(), 1);
    }

    #[test]
    fn film_settings_arrive_from_the_app() {
        let a: Adjust = serde_json::from_str(r#"{"halation":80,"halationSize":65,"halationLights":900,"grainRough":20}"#).unwrap();
        let e = a.clamped().effects();
        assert_eq!([e.halation, e.halation_size, e.halation_lights, e.halation_warmth], [80.0, 65.0, 100.0, 60.0]);
        assert_eq!([e.grain, e.grain_size, e.grain_rough], [0.0, 35.0, 20.0]);
        assert!(!a.is_identity());
        assert!(Adjust { halation_size: 90.0, grain_size: 10.0, ..Adjust::default() }.is_identity());
    }

    /// The same table is in tests/courier-adjust.test.ts; the preview must match within 1.
    #[test]
    fn matches_the_shared_samples() {
        let a = Adjust { exposure: 0.5, contrast: 30.0, highlights: -40.0, shadows: 35.0, temperature: 25.0, tint: -10.0, saturation: 20.0, ..Default::default() };
        assert_eq!(run(a, [30, 60, 90]), [43, 87, 127]);
        assert_eq!(run(a, [128, 128, 128]), [143, 140, 130]);
        assert_eq!(run(a, [240, 200, 160]), [247, 225, 156]);
    }
}
