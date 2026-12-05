//! Read-only probe of the LUMIX Lab per-LUT list command (nothing is written to the camera).
//!
//!   cargo run -p lumix-ptp --example lab_probe [-- --save FILE]
//!
//! LUMIX Lab's per-LUT upload (0x9922 + 0x9924) got no answer from a DC-S1M2 fw 1.5 in
//! PC(Tether) mode (docs/camera-lut-library.md), so only the list is probed here.
//!
//! 1. Lists the vendor operations the camera's DeviceInfo advertises.
//! 2. Sends GetParamInfo (0x9414) with GetLutInfo (0x53000011) and decodes the reply.
//! Reply layout per github.com/smi-leonivkovic/lumix-lut-tools (DC-S9):
//!   u32 0x53000011, u32 size, u8 count, then 41 records of 262 or 272 bytes:
//!   u16 id, 256 B ASCII name, u16 photo style, u16 type, ...

use lumix_ptp::Camera;
use std::time::Duration;

fn ops_supported(d: &[u8]) -> Option<Vec<u16>> {
    let mut p = 2 + 4 + 2; // standard version, vendor ext id, vendor ext version
    let n = *d.get(p)? as usize;
    p += 1 + 2 * n; // vendor extension description
    p += 2; // functional mode
    let count = u32::from_le_bytes(d.get(p..p + 4)?.try_into().ok()?) as usize;
    p += 4;
    (0..count).map(|i| Some(u16::from_le_bytes(d.get(p + 2 * i..p + 2 * i + 2)?.try_into().ok()?))).collect()
}

fn style(s: u16) -> &'static str {
    match s {
        0 => "STD",
        2 => "NAT",
        40 => "V-Log",
        65535 => "none",
        _ => "?",
    }
}

fn kind(t: u16) -> &'static str {
    match t {
        1 => "built-in",
        2 => "Panasonic sample",
        3 => "user",
        _ => "?",
    }
}

fn run(args: Vec<String>) -> Result<(), Box<dyn std::error::Error>> {
    let cam = Camera::open("", Duration::from_secs(15))?;
    let i = cam.info();
    println!("camera: {} {} firmware {}", i.manufacturer, i.model, i.version);

    let (code, di) = cam.probe_read(0x1001, &[])?;
    println!("GetDeviceInfo -> 0x{code:04X}");
    if let Some(ops) = ops_supported(&di) {
        let vendor: Vec<String> = ops.iter().filter(|o| **o >= 0x9000).map(|o| format!("{o:04X}")).collect();
        println!("advertised vendor ops ({}): {}", vendor.len(), vendor.join(" "));
        for want in [0x9414u16, 0x9415, 0x9421, 0x9422, 0x9921, 0x9922, 0x9923, 0x9924] {
            println!("  {want:04X} advertised: {}", ops.contains(&want));
        }
    }

    let (code, d) = cam.probe_read(0x9414, &[0x5300_0011])?;
    println!("GetParamInfo(0x53000011) -> response 0x{code:04X}, {} bytes", d.len());
    if let Some(pos) = args.iter().position(|a| a == "--save") {
        std::fs::write(&args[pos + 1], &d)?;
        println!("saved raw reply to {}", args[pos + 1]);
    }
    if code != 0x2001 || d.len() < 9 {
        let head: Vec<String> = d.iter().take(32).map(|b| format!("{b:02X}")).collect();
        println!("not OK; first bytes: {}", head.join(" "));
        return Ok(());
    }
    print_list(&d)
}

fn print_list(d: &[u8]) -> Result<(), Box<dyn std::error::Error>> {
    let tag = u32::from_le_bytes(d[0..4].try_into()?);
    let size = u32::from_le_bytes(d[4..8].try_into()?) as usize;
    let count = d[8];
    let rec = if (size.saturating_sub(1)) % 41 == 0 { (size - 1) / 41 } else { 272 };
    println!("tag 0x{tag:08X}, size {size}, count {count}, record {rec} bytes");
    for n in 0..(d.len() - 9) / rec {
        let o = 9 + n * rec;
        let r = &d[o..o + rec];
        let id = u16::from_le_bytes([r[0], r[1]]);
        let name_end = r[2..258].iter().position(|b| *b == 0).unwrap_or(256);
        let name = String::from_utf8_lossy(&r[2..2 + name_end]);
        if name.is_empty() {
            continue;
        }
        let st = u16::from_le_bytes([r[258], r[259]]);
        let ty = u16::from_le_bytes([r[260], r[261]]);
        println!("  pos {n:2} id {id:5} [{} {st}] [{}] {name}", style(st), kind(ty));
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    std::thread::spawn(move || {
        let code = match run(args) {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("error: {e}");
                1
            }
        };
        std::thread::sleep(Duration::from_millis(500));
        std::process::exit(code);
    });
    #[cfg(target_os = "macos")]
    objc2_foundation::NSRunLoop::mainRunLoop().run();
    #[cfg(not(target_os = "macos"))]
    loop {
        std::thread::park();
    }
}
