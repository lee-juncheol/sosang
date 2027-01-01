//! Trial of the AI noise reduction outside the app: speed, and whether two engines agree.
//!
//!   denoise_trial run MODEL OUT_DIR TAG RAW...   # TAG names the files, e.g. gpu or cpu
//!   denoise_trial export MODEL OUT_DIR TAG RAW...  # full size JPG, as the app saves it
//!   denoise_trial compare A.bin B.bin
//!
//! `run` writes each picture as TAG-NAME.bin (width, height as u32, then linear RGB u16), and a
//! JPG for looking at. On Windows onnxruntime.dll goes beside this program;
//! SOSANG_DENOISE=cpu skips the GPU.
//! The RAW files are only read.
use photo_courier::{denoise::Paths, raw};
use std::path::Path;
use std::time::Instant;

fn save(dir: &Path, name: &str, p: &raw::Linear) {
    let mut bytes = Vec::with_capacity(8 + p.data.len() * 2);
    bytes.extend((p.width as u32).to_le_bytes());
    bytes.extend((p.height as u32).to_le_bytes());
    p.data.iter().for_each(|v| bytes.extend(v.to_le_bytes()));
    std::fs::write(dir.join(format!("{name}.bin")), bytes).unwrap();
    // Bright enough to judge: the 99th percentile becomes white.
    let mut sorted: Vec<u16> = p.data.iter().step_by(97).copied().collect();
    sorted.sort_unstable();
    let white = sorted[sorted.len() * 99 / 100].max(1) as f32;
    let rgb: Vec<u8> = p.data.iter().map(|v| ((*v as f32 / white).min(1.0).powf(1.0 / 2.2) * 255.0 + 0.5) as u8).collect();
    jpeg_encoder::Encoder::new_file(dir.join(format!("{name}.jpg")), 95).unwrap().encode(&rgb, p.width as u16, p.height as u16, jpeg_encoder::ColorType::Rgb).unwrap();
}

fn load(path: &str) -> (u32, u32, Vec<u16>) {
    let b = std::fs::read(path).unwrap();
    let n = |i: usize| u32::from_le_bytes(b[i..i + 4].try_into().unwrap());
    (n(0), n(4), b[8..].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let text: Vec<&str> = args.iter().map(String::as_str).collect();
    match text.as_slice() {
        ["run", model, out, tag, files @ ..] => {
            let paths = Paths { model: model.into() };
            for file in files {
                let path = Path::new(file);
                let name = path.file_stem().unwrap().to_string_lossy();
                let t = Instant::now();
                let plain = raw::preview(path, 6000, true, false, &Default::default(), 0.0, None).expect("open RAW");
                let open = t.elapsed().as_secs_f32();
                let t = Instant::now();
                match raw::preview(path, 6000, true, false, &Default::default(), 100.0, Some(&paths)) {
                    Ok(clean) => {
                        println!("{tag} {name}: {}x{} without {open:.1}s, with {:.1}s", clean.width, clean.height, t.elapsed().as_secs_f32());
                        save(Path::new(out), &format!("{tag}-{name}"), &clean);
                    }
                    Err(e) => println!("{tag} {name}: FAILED {e}"),
                }
                save(Path::new(out), &format!("off-{name}"), &plain);
            }
        }
        ["export", model, out, tag, files @ ..] => {
            let paths = Paths { model: model.into() };
            // V-Log in, a plain contrast curve out: enough to look at.
            let n = 17;
            let table = (0..n * n * n).flat_map(|i| [i % n, i / n % n, i / (n * n)]).map(|v| {
                let x = v as f32 / (n - 1) as f32;
                let y = ((x - 0.125) / 0.55).clamp(0.0, 1.0);
                y * y * (3.0 - 2.0 * y)
            });
            let cube = raw::Cube::new(table.collect()).expect("cube");
            for file in files {
                let path = Path::new(file);
                let name = path.file_stem().unwrap().to_string_lossy();
                // Off, the plain noise sliders the app already has, and the AI at its default.
                for (kind, amount, sliders) in [("off", 0.0, 0.0), ("nr", 0.0, 50.0), (*tag, 80.0, 0.0)] {
                    let t = Instant::now();
                    let develop = raw::Develop { denoise: amount, noise: sliders, color_noise: sliders, ..Default::default() };
                    let jpg = raw::render_jpeg(path, develop, &cube, &raw::Output { lens: true, ..Default::default() }, None, 95, Some(&paths)).expect("export");
                    println!("{kind} {name}: full size JPG {:.1}s, {:.1} MB", t.elapsed().as_secs_f32(), jpg.len() as f32 / 1e6);
                    std::fs::write(Path::new(out).join(format!("full-{kind}-{name}.jpg")), jpg).unwrap();
                }
            }
        }
        ["compare", a, b] => {
            let ((w, h, a), (w2, h2, b)) = (load(a), load(b));
            assert_eq!((w, h), (w2, h2), "sizes differ");
            println!("{} of {} values differ", a.iter().zip(&b).filter(|(x, y)| x != y).count(), a.len());
            for k in 0..3 {
                let (mut sa, mut sb, mut square, mut worst) = (0f64, 0f64, 0f64, 0f64);
                for (x, y) in a.iter().skip(k).step_by(3).zip(b.iter().skip(k).step_by(3)) {
                    let (x, y) = (*x as f64 / 65535.0, *y as f64 / 65535.0);
                    sa += x;
                    sb += y;
                    square += (x - y) * (x - y);
                    worst = worst.max((x - y).abs());
                }
                let n = (w * h) as f64;
                println!("{}: mean {:.5} / {:.5}, PSNR {:.1} dB, largest difference {:.4}", ["R", "G", "B"][k], sa / n, sb / n, -10.0 * (square / n).max(1e-12).log10(), worst);
            }
        }
        _ => eprintln!("see the comment at the top of the file"),
    }
}
