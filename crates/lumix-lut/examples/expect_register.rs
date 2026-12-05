//! Offline check of a registration done elsewhere (e.g. on iPhone):
//!   cargo run -p lumix-lut --example expect_register -- BEFORE.bin FILE.cube SLOT NAME AFTER.bin
//! Applies the .cube to BEFORE the way the app does and compares with what the camera holds.

use lumix_lut::{parse_cube, SettingsBlob};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let before = SettingsBlob::parse(std::fs::read(&a[0])?)?;
    let cube = parse_cube(&std::fs::read_to_string(&a[1])?)?;
    let slot: usize = a[2].parse()?;
    let expected = before.with_lut(slot, &a[3], cube.base_style()?, &cube.lut, false)?;
    let after = SettingsBlob::parse(std::fs::read(&a[4])?)?;
    let diff: Vec<usize> = expected.as_bytes().iter().zip(after.as_bytes()).enumerate().filter(|(_, (x, y))| x != y).map(|(i, _)| i).collect();
    println!("expected vs camera: {} bytes differ {:x?}", diff.len(), &diff[..diff.len().min(16)]);
    let changed = before.as_bytes().iter().zip(after.as_bytes()).filter(|(x, y)| x != y).count();
    println!("before vs camera: {changed} bytes differ");
    let e = &after.entries()[slot];
    println!("entry {slot}: {:?} style {} in use {}; LUT equals the .cube: {}", e.name, e.style_code, e.in_use, after.lut(slot).as_ref() == Some(&cube.lut));
    Ok(())
}
