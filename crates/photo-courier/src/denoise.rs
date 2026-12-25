//! AI noise reduction of Bayer RAW data with the RawNIND UtNet2 model (GPL-3.0,
//! https://github.com/trougnouf/rawnind_jddc) on ONNX Runtime. It takes the place of demosaicing:
//! packed RGGB sensor values in, camera RGB at full size out. Built for macOS only for now; on
//! the GPU it must run in full precision (CoreML "MLProgram"), the default loses the colours.

use crate::Error;
use std::path::PathBuf;

/// Where the model file is.
pub struct Paths {
    pub model: PathBuf,
}

pub const SUPPORTED: bool = cfg!(all(target_os = "macos", target_arch = "aarch64"));

#[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
pub fn run(_paths: &Paths, _value: &(dyn Fn(usize, usize) -> f32 + Sync), _width: usize, _height: usize) -> Result<Vec<u16>, Error> {
    Err(Error::Unsupported)
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub use engine::run;

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
mod engine {
    use super::*;
    use ort::ep::coreml::{ComputeUnits, CoreML, ModelFormat};
    use ort::session::Session;
    use ort::value::Tensor;
    use std::sync::Mutex;

    /// Tile side in packed pixels (fixed by the model) and the context thrown away around it.
    const T: usize = 512;
    const PAD: usize = 24;

    static SESSION: Mutex<Option<Session>> = Mutex::new(None);

    fn open(paths: &Paths) -> Result<Session, String> {
        let environment = ort::init().build().map_err(|e| e.to_string())?;
        let cache = paths.model.with_extension("coreml-cache");
        let gpu = CoreML::default()
            .with_compute_units(ComputeUnits::CPUAndGPU)
            .with_model_format(ModelFormat::MLProgram)
            .with_static_input_shapes(true)
            .with_model_cache_dir(cache.display())
            .build()
            .error_on_failure();
        let builder = Session::builder(&environment).map_err(|e| e.to_string())?;
        // Without the GPU the CPU does the same work, slower.
        let mut builder = match builder.with_execution_providers([gpu]) {
            Ok(builder) => builder,
            Err(_) => Session::builder(&environment).map_err(|e| e.to_string())?,
        };
        builder.commit_from_file(&paths.model).map_err(|e| e.to_string())
    }

    /// `value(x, y)` is the sensor value in 0…1 (black to white level, no white balance) of an
    /// RGGB mosaic. Returns camera RGB, three 16-bit values a pixel.
    pub fn run(paths: &Paths, value: &(dyn Fn(usize, usize) -> f32 + Sync), width: usize, height: usize) -> Result<Vec<u16>, Error> {
        let fail = |e: String| {
            eprintln!("denoise: {e}");
            Error::Unsupported
        };
        let mut slot = SESSION.lock().map_err(|_| Error::Unsupported)?;
        if slot.is_none() {
            *slot = Some(open(paths).map_err(fail)?);
        }
        let session = slot.as_mut().expect("just set");
        let (pw, ph) = (width / 2, height / 2);
        let mirror = |v: isize, n: usize| -> usize {
            let n = n as isize;
            let v = if v < 0 { -v - 1 } else if v >= n { 2 * n - 1 - v } else { v };
            v.clamp(0, n - 1) as usize
        };
        let step = T - 2 * PAD;
        let mut rgb = vec![0f32; width * height * 3];
        // One gain per channel for the whole picture: the model's scale is arbitrary.
        let (mut in_sum, mut out_sum) = ([0f64; 3], [0f64; 3]);
        for ty in (0..ph).step_by(step) {
            for tx in (0..pw).step_by(step) {
                let mut input = vec![0f32; 4 * T * T];
                for y in 0..T {
                    let sy = mirror(ty as isize + y as isize - PAD as isize, ph);
                    for x in 0..T {
                        let sx = mirror(tx as isize + x as isize - PAD as isize, pw);
                        for k in 0..4 {
                            input[k * T * T + y * T + x] = value(sx * 2 + k % 2, sy * 2 + k / 2);
                        }
                    }
                }
                let kept = |plane: usize, x: usize, y: usize| input[plane * T * T + (y + PAD) * T + x + PAD] as f64;
                for y in 0..step.min(ph - ty) {
                    for x in 0..step.min(pw - tx) {
                        in_sum[0] += kept(0, x, y);
                        in_sum[1] += (kept(1, x, y) + kept(2, x, y)) / 2.0;
                        in_sum[2] += kept(3, x, y);
                    }
                }
                let tensor = Tensor::from_array(([1usize, 4, T, T], input)).map_err(|e| fail(e.to_string()))?;
                let result = session.run(ort::inputs![tensor]).map_err(|e| fail(e.to_string()))?;
                let (_, out) = result[0].try_extract_tensor::<f32>().map_err(|e| fail(e.to_string()))?;
                let big = 2 * T;
                if out.len() != 3 * big * big || out.iter().any(|v| !v.is_finite()) {
                    return Err(fail("unexpected model output".into()));
                }
                for y in 0..(step * 2).min(height - ty * 2) {
                    for x in 0..(step * 2).min(width - tx * 2) {
                        let from = (y + 2 * PAD) * big + x + 2 * PAD;
                        let to = ((ty * 2 + y) * width + tx * 2 + x) * 3;
                        for k in 0..3 {
                            rgb[to + k] = out[k * big * big + from];
                            out_sum[k] += out[k * big * big + from] as f64;
                        }
                    }
                }
            }
        }
        // Four output pixels per input pixel.
        let gain = [0, 1, 2].map(|k| if out_sum[k].abs() > 1e-6 { (in_sum[k] * 4.0 / out_sum[k]) as f32 } else { 1.0 });
        Ok(rgb.iter().enumerate().map(|(i, v)| (v * gain[i % 3]).clamp(0.0, 1.0).mul_add(65535.0, 0.5) as u16).collect())
    }
}
