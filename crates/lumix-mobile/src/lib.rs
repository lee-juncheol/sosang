//! C interface to `lumix-ptp` for the iOS app (see `include/lumix_mobile.h`).
//!
//! The same register, restore and read-back logic as the desktop app; only the buttons are
//! Swift. Every call opens a session, does its work and closes it. Calls block and must not run
//! on the main thread, because ImageCaptureCore delivers its callbacks there.

use lumix_lut::{parse_cube, SettingsBlob};
use lumix_ptp::{register_lut, restore_settings, Camera, PtpError};
use std::ffi::{c_char, CStr, CString};
use std::path::Path;
use std::time::Duration;

fn open() -> Result<Camera, PtpError> {
    Camera::open("", Duration::from_secs(15))
}

fn reply(r: Result<String, String>) -> *mut c_char {
    let text = match r {
        Ok(s) => format!("OK\n{s}"),
        Err(e) => format!("ERR\n{e}"),
    };
    CString::new(text.replace('\0', " ")).unwrap().into_raw()
}

/// # Safety
/// `p` is null or a NUL-terminated string.
unsafe fn text(p: *const c_char) -> Result<String, String> {
    if p.is_null() {
        return Err("missing argument".into());
    }
    unsafe { CStr::from_ptr(p) }.to_str().map(str::to_string).map_err(|_| "argument is not UTF-8".into())
}

fn list() -> Result<String, String> {
    let cam = open().map_err(|e| e.to_string())?;
    let i = cam.info();
    let blob = cam.read_settings().map_err(|e| e.to_string())?;
    let mut out = format!("{} firmware {} (write verified: {})\n", i.model, i.version, i.write_verified());
    for e in blob.entries().iter().filter(|e| e.in_use) {
        out.push_str(&format!("{:2} [{:2}] {}\n", e.index, e.style_code, e.name));
    }
    out.push_str(&format!("free: {:?}", blob.free_slots()));
    Ok(out)
}

/// Lists the Library from the settings file (about 6 s).
#[no_mangle]
pub extern "C" fn lumix_list() -> *mut c_char {
    reply(list())
}

/// Registers one .cube in entry `slot`, refusing an entry in use. Backs up first, writes,
/// reads back and rolls back on a mismatch (`lumix_ptp::register_lut`).
///
/// # Safety
/// `cube` points to `cube_len` bytes; `name` and `backup_dir` are NUL-terminated UTF-8.
#[no_mangle]
pub unsafe extern "C" fn lumix_register_cube(cube: *const u8, cube_len: usize, slot: u32, name: *const c_char, backup_dir: *const c_char) -> *mut c_char {
    let run = || -> Result<String, String> {
        if cube.is_null() {
            return Err("missing .cube".into());
        }
        let bytes = unsafe { std::slice::from_raw_parts(cube, cube_len) };
        let (name, dir) = unsafe { (text(name)?, text(backup_dir)?) };
        let parsed = parse_cube(std::str::from_utf8(bytes).map_err(|_| "the .cube is not UTF-8")?).map_err(|e| e.to_string())?;
        let style = parsed.base_style().map_err(|e| e.to_string())?;
        let cam = open().map_err(|e| e.to_string())?;
        let mut steps = Vec::new();
        let t = std::time::Instant::now();
        let r = register_lut(&cam, slot as usize, &name, style, &parsed.lut, false, Path::new(&dir), |s| {
            steps.push(format!("{:.1}s {s}", t.elapsed().as_secs_f32()))
        })
        .map_err(|e| format!("{e}\n{}", steps.join("\n")))?;
        Ok(format!(
            "registered {:?} in entry {} ({style:?})\nbackup {}\nother changed bytes {}\n{}",
            r.name,
            r.index,
            r.backup.display(),
            r.other_changes,
            steps.join("\n")
        ))
    };
    reply(run())
}

/// Writes a backup file back (`lumix_ptp::restore_settings`), after checking it is for this
/// camera's model.
///
/// # Safety
/// Both arguments are NUL-terminated UTF-8.
#[no_mangle]
pub unsafe extern "C" fn lumix_restore(backup_file: *const c_char, backup_dir: *const c_char) -> *mut c_char {
    let run = || -> Result<String, String> {
        let (file, dir) = unsafe { (text(backup_file)?, text(backup_dir)?) };
        let saved = SettingsBlob::parse(std::fs::read(&file).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let cam = open().map_err(|e| e.to_string())?;
        if saved.model() != cam.info().model {
            return Err(format!("backup is for {}, the camera is {}", saved.model(), cam.info().model));
        }
        let r = restore_settings(&cam, &saved, Path::new(&dir), |_| {}).map_err(|e| e.to_string())?;
        Ok(format!("restored {file}\ncamera-kept state bytes left as the camera has them: {}\nbackup of the state before {}", r.camera_state_bytes, r.backup.display()))
    };
    reply(run())
}

/// Frees a text returned by the functions above.
///
/// # Safety
/// `s` is null or came from this library and was not freed yet.
#[no_mangle]
pub unsafe extern "C" fn lumix_free(s: *mut c_char) {
    if !s.is_null() {
        drop(unsafe { CString::from_raw(s) });
    }
}
