//! AI noise reduction of Bayer RAW data with the RawNIND UtNet2 model (GPL-3.0,
//! https://github.com/trougnouf/rawnind_jddc) on ONNX Runtime. It takes the place of demosaicing:
//! packed RGGB sensor values in, camera RGB at full size out. Built for Apple Silicon
//! Macs (CoreML) and 64-bit Windows (DirectML). On a Mac's GPU it must run in full precision
//! ("MLProgram"), the default loses the colours; DirectML matches the CPU as it is.

use crate::Error;
use std::path::PathBuf;

/// Where the model file is.
pub struct Paths {
    pub model: PathBuf,
}

pub const SUPPORTED: bool = cfg!(any(all(target_os = "macos", target_arch = "aarch64"), all(windows, target_arch = "x86_64")));

#[cfg(not(any(all(target_os = "macos", target_arch = "aarch64"), all(windows, target_arch = "x86_64"))))]
pub fn run(_paths: &Paths, _value: &(dyn Fn(usize, usize) -> f32 + Sync), _width: usize, _height: usize) -> Result<Vec<u16>, Error> {
    Err(Error::Unsupported)
}

#[cfg(any(all(target_os = "macos", target_arch = "aarch64"), all(windows, target_arch = "x86_64")))]
pub use engine::run;

#[cfg(any(all(target_os = "macos", target_arch = "aarch64"), all(windows, target_arch = "x86_64")))]
mod engine {
    use super::*;
    #[cfg(target_os = "macos")]
    use ort::ep::coreml::{ComputeUnits, CoreML, ModelFormat};
    use ort::session::Session;
    use ort::value::Tensor;
    use std::sync::Mutex;

    /// Tile side in packed pixels (fixed by the model) and the context thrown away around it.
    const T: usize = 512;
    const PAD: usize = 24;

    static SESSION: Mutex<Option<Session>> = Mutex::new(None);

    #[cfg(target_os = "macos")]
    fn open(paths: &Paths) -> Result<Session, String> {
        // One for the life of the program: a second one is refused, also after a failed first try.
        static ENVIRONMENT: Mutex<Option<ort::environment::Environment>> = Mutex::new(None);
        let mut environment = ENVIRONMENT.lock().map_err(|e| e.to_string())?;
        if environment.is_none() {
            *environment = Some(ort::init().build().map_err(|e| e.to_string())?);
        }
        let environment = environment.as_ref().expect("just set");
        let cache = paths.model.with_extension("coreml-cache");
        let gpu = CoreML::default()
            .with_compute_units(ComputeUnits::CPUAndGPU)
            .with_model_format(ModelFormat::MLProgram)
            .with_static_input_shapes(true)
            .with_model_cache_dir(cache.display())
            .build()
            .error_on_failure();
        let builder = Session::builder(environment).map_err(|e| e.to_string())?;
        // Without the GPU the CPU does the same work, slower.
        let mut builder = match builder.with_execution_providers([gpu]) {
            Ok(builder) => builder,
            Err(_) => Session::builder(environment).map_err(|e| e.to_string())?,
        };
        builder.commit_from_file(&paths.model).map_err(|e| e.to_string())
    }

    /// The runtime is a DLL beside the program, put there by the installer. It is loaded by its
    /// full path, as Windows has an old one of its own. DirectML comes with Windows.
    #[cfg(windows)]
    fn open(paths: &Paths, gpu: bool) -> Result<Session, String> {
        use ort::ep::directml::{DirectML, PerformancePreference};
        // One for the life of the program: it can't be made again for the CPU.
        static ENVIRONMENT: Mutex<Option<ort::environment::Environment>> = Mutex::new(None);
        let mut environment = ENVIRONMENT.lock().map_err(|e| e.to_string())?;
        if environment.is_none() {
            let dll = std::env::current_exe().map_err(|e| e.to_string())?.with_file_name("onnxruntime.dll");
            *environment = Some(ort::init_from(&dll).map_err(|e| e.to_string())?.with_telemetry(false).build().map_err(|e| e.to_string())?);
        }
        let environment = environment.as_ref().expect("just set");
        let mut builder = Session::builder(environment).map_err(|e| e.to_string())?;
        if gpu {
            if !has_directml() {
                return Err("DirectML is missing".into());
            }
            // DirectML needs the first two off. Laptops often have a second, slower GPU.
            let directml = DirectML::default().with_performance_preference(PerformancePreference::HighPerformance).build().error_on_failure();
            builder = builder.with_memory_pattern(false).map_err(|e| e.to_string())?;
            builder = builder.with_parallel_execution(false).map_err(|e| e.to_string())?;
            builder = builder.with_execution_providers([directml]).map_err(|e| e.to_string())?;
        }
        builder.commit_from_file(&paths.model).map_err(|e| e.to_string())
    }

    /// The session to work with. A graphics driver can give a wrong picture without any error,
    /// and a slow GPU can lose to the CPU, so both do one test tile first (once a program start:
    /// the driver may have changed since the last one).
    #[cfg(windows)]
    fn choose(paths: &Paths) -> Result<Session, String> {
        use std::time::Instant;
        let on_gpu = || -> Result<_, String> {
            let mut gpu = open(paths, true)?;
            // The first run also prepares the GPU, only the second one counts.
            tile(&mut gpu, test_input())?;
            let start = Instant::now();
            let out = tile(&mut gpu, test_input())?;
            Ok((gpu, out, start.elapsed()))
        };
        let gpu = on_gpu();
        let mut cpu = open(paths, false)?;
        let (gpu, out, gpu_time) = match gpu {
            Ok(done) => done,
            Err(e) => {
                eprintln!("denoise: on the CPU, no GPU ({e})");
                return Ok(cpu);
            }
        };
        let start = Instant::now();
        let expected = tile(&mut cpu, test_input())?;
        let cpu_time = start.elapsed();
        let (mean, max) = difference(&out, &expected);
        let good = agrees(mean, max);
        let on = if good && gpu_time <= cpu_time { "GPU" } else { "CPU" };
        eprintln!("denoise: on the {on} (test tile: GPU {gpu_time:.0?}, CPU {cpu_time:.0?}, mean difference {mean:.6}, largest {max:.6})");
        Ok(if on == "GPU" { gpu } else { cpu })
    }

    /// A made-up tile with what photos have: colours, dark and bright parts, edges and noise.
    #[cfg(any(windows, test))]
    fn test_input() -> Vec<f32> {
        let mut seed = 1u32;
        let mut input = Vec::with_capacity(4 * T * T);
        for tint in [0.5f32, 1.0, 1.0, 0.7] {
            for y in 0..T {
                for x in 0..T {
                    seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    let noise = (seed >> 16) as f32 / 65_535.0 - 0.5;
                    let slope = 0.02 + 0.5 * x as f32 / T as f32;
                    let stripe = if (y / 32) % 2 == 0 { 1.0 } else { 0.4 };
                    input.push((slope * stripe * tint + 0.05 * noise).clamp(0.0, 1.0));
                }
            }
        }
        input
    }

    /// Mean and largest difference of two model outputs, as a part of the expected mean level
    /// (the model's scale is arbitrary). The worst of the three colours.
    #[cfg(any(windows, test))]
    fn difference(out: &[f32], expected: &[f32]) -> (f32, f32) {
        let plane = expected.len() / 3;
        let mut worst = (0f32, 0f32);
        for (a, b) in out.chunks(plane).zip(expected.chunks(plane)) {
            let level = (b.iter().map(|v| v.abs() as f64).sum::<f64>() / plane as f64).max(1e-9) as f32;
            let sum: f64 = a.iter().zip(b).map(|(a, b)| (a - b).abs() as f64).sum();
            let max = a.iter().zip(b).map(|(a, b)| (a - b).abs()).fold(0f32, f32::max);
            worst = (worst.0.max((sum / plane as f64) as f32 / level), worst.1.max(max / level));
        }
        worst
    }

    /// Rounding differs between GPUs; anything that could be seen does not pass.
    #[cfg(any(windows, test))]
    fn agrees(mean: f32, max: f32) -> bool {
        mean <= 0.005 && max <= 0.1
    }

    /// The runtime looks these up only when the GPU is first used, and ends the whole program when
    /// one is missing (Windows before 10 1903 has no DirectML). So they are looked up here first.
    #[cfg(windows)]
    fn has_directml() -> bool {
        use std::ffi::{c_char, c_void, CStr};
        #[link(name = "kernel32")]
        extern "system" {
            fn LoadLibraryA(name: *const c_char) -> *mut c_void;
            fn GetProcAddress(module: *mut c_void, name: *const c_char) -> *mut c_void;
        }
        // The delay imports of onnxruntime.dll 1.24.4, some of them by number.
        let number = |n: usize| n as *const c_char;
        let needed: [(&CStr, *const c_char); 4] = [
            (c"d3d12.dll", c"D3D12SerializeVersionedRootSignature".as_ptr()),
            (c"d3d12.dll", number(101)), // D3D12CreateDevice
            (c"dxgi.dll", c"CreateDXGIFactory2".as_ptr()),
            (c"DirectML.dll", number(2)), // DMLCreateDevice1
        ];
        needed.iter().all(|&(dll, function)| {
            // SAFETY: the names are NUL-terminated or a number; the DLLs stay loaded.
            unsafe {
                let module = LoadLibraryA(dll.as_ptr());
                !module.is_null() && !GetProcAddress(module, function).is_null()
            }
        })
    }

    /// Runs `work`, and again on the CPU (slower, same picture) when it fails on the way, for
    /// example without enough GPU memory. The session that worked is kept.
    /// SOSANG_DENOISE=cpu skips the GPU.
    #[cfg(windows)]
    fn with_session<T>(paths: &Paths, slot: &mut Option<Session>, work: impl Fn(&mut Session) -> Result<T, String>) -> Result<T, String> {
        if slot.is_none() && !std::env::var_os("SOSANG_DENOISE").is_some_and(|v| v == "cpu") {
            *slot = Some(choose(paths)?);
        }
        if let Some(session) = slot.as_mut() {
            match work(session) {
                Ok(done) => return Ok(done),
                Err(e) => eprintln!("denoise: failed ({e}), trying the CPU"),
            }
        }
        *slot = None;
        let mut session = open(paths, false)?;
        let done = work(&mut session)?;
        *slot = Some(session);
        Ok(done)
    }

    #[cfg(target_os = "macos")]
    fn with_session<T>(paths: &Paths, slot: &mut Option<Session>, work: impl Fn(&mut Session) -> Result<T, String>) -> Result<T, String> {
        if slot.is_none() {
            *slot = Some(open(paths)?);
        }
        work(slot.as_mut().expect("just set"))
    }

    /// `value(x, y)` is the sensor value in 0…1 (black to white level, no white balance) of an
    /// RGGB mosaic. Returns camera RGB, three 16-bit values a pixel.
    pub fn run(paths: &Paths, value: &(dyn Fn(usize, usize) -> f32 + Sync), width: usize, height: usize) -> Result<Vec<u16>, Error> {
        let mut slot = SESSION.lock().map_err(|_| Error::Unsupported)?;
        with_session(paths, &mut slot, |session| picture(session, value, width, height)).map_err(|e| {
            eprintln!("denoise: {e}");
            Error::Unsupported
        })
    }

    /// One tile through the model: four packed planes in, three planes of twice the side out.
    fn tile(session: &mut Session, input: Vec<f32>) -> Result<Vec<f32>, String> {
        let tensor = Tensor::from_array(([1usize, 4, T, T], input)).map_err(|e| e.to_string())?;
        let result = session.run(ort::inputs![tensor]).map_err(|e| e.to_string())?;
        let (_, out) = result[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        if out.len() != 3 * 4 * T * T || out.iter().any(|v| !v.is_finite()) {
            return Err("unexpected model output".into());
        }
        Ok(out.to_vec())
    }

    fn picture(session: &mut Session, value: &(dyn Fn(usize, usize) -> f32 + Sync), width: usize, height: usize) -> Result<Vec<u16>, String> {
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
                let out = tile(session, input)?;
                let big = 2 * T;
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

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn a_wrong_gpu_picture_does_not_pass() {
            // The test tile's own planes stand in for a model output.
            let right: Vec<f32> = test_input()[..3 * T * T].iter().map(|v| v * 7.0).collect();
            let passes = |change: &dyn Fn(usize, f32) -> f32| {
                let out: Vec<f32> = right.iter().enumerate().map(|(i, v)| change(i, *v)).collect();
                let (mean, max) = difference(&out, &right);
                agrees(mean, max)
            };
            assert!(passes(&|_, v| v));
            assert!(passes(&|i, v| if i % 2 == 0 { v * 1.0005 } else { v * 0.9995 }), "rounding");
            assert!(!passes(&|_, _| 0.0), "black");
            assert!(!passes(&|i, v| if i / (T * T) == 0 { v * 0.97 } else { v }), "one colour weaker");
            assert!(!passes(&|i, _| right[i % (T * T)]), "no colours");
            assert!(!passes(&|i, v| if i % T < 16 && i / T % T < 16 { 0.0 } else { v }), "a small black square");
        }

        /// With SOSANG_MODEL the real model must open after the broken one.
        #[cfg(target_os = "macos")]
        #[test]
        fn a_failed_start_can_be_tried_again() {
            let folder = std::env::temp_dir().join(format!("sosang-denoise-{}", std::process::id()));
            std::fs::create_dir_all(&folder).unwrap();
            let broken = Paths { model: folder.join("broken.onnx") };
            std::fs::write(&broken.model, "no model").unwrap();
            let errors = [open(&broken).err().unwrap(), open(&broken).err().unwrap()];
            std::fs::remove_dir_all(&folder).unwrap();
            assert_eq!(errors[0], errors[1], "the second try fails for the file alone");
            if let Some(model) = std::env::var_os("SOSANG_MODEL") {
                tile(&mut open(&Paths { model: model.into() }).unwrap(), test_input()).unwrap();
            }
        }

        /// Needs SOSANG_MODEL and, beside the test program, onnxruntime.dll.
        #[cfg(windows)]
        #[test]
        #[ignore]
        fn a_gpu_that_fails_on_the_way_is_replaced_by_the_cpu() {
            use std::cell::Cell;
            let paths = Paths { model: std::env::var_os("SOSANG_MODEL").expect("SOSANG_MODEL").into() };
            let (mut slot, calls) = (None, Cell::new(0));
            let work = |session: &mut Session| {
                calls.set(calls.get() + 1);
                if calls.get() == 1 { Err("the GPU went away".into()) } else { tile(session, test_input()) }
            };
            let out = with_session(&paths, &mut slot, work).unwrap();
            assert_eq!(calls.get(), 2);
            let (mean, max) = difference(&out, &tile(&mut open(&paths, false).unwrap(), test_input()).unwrap());
            assert!(mean == 0.0 && max == 0.0, "the CPU's own picture");
            assert!(slot.is_some());
            with_session(&paths, &mut slot, |_| Ok(())).unwrap();
        }
    }
}
