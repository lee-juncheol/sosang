//! PTP transport for registering LUTs in a LUMIX camera's LUT Library over USB.
//!
//! Only these operations are ever sent: `GetDeviceInfo` (0x1001), the Panasonic settings read
//! (0x9421 with property 0x080000A2), the settings write (0x9422, same property), the LUT list read
//! 0x9414 (0x53000011), and, for a body that refuses the settings read, Panasonic's own session
//! open and close (0x9102, 0x9103). The write
//! only accepts a [`lumix_lut::SettingsBlob`], so its bytes have passed format, model and
//! checksum validation, and [`register_lut`] adds a backup, a scope guard and a read-back check.
//!
//! On macOS and iOS the camera is reached through ImageCaptureCore, which coexists with `ptpcamerad`
//! (raw USB access is blocked by it). ImageCaptureCore delivers callbacks on the main run
//! loop, so every call here must come from a thread other than the main thread, and the main
//! thread must be running its run loop (a Tauri app does; the `probe` example shows a CLI).
//!
//! On Windows the camera stays on the built-in MTP driver and is reached through Windows
//! Portable Devices (WPD) vendor-extension commands, from a worker thread per session.

use lumix_lut::{BaseStyle, Lut33, NewLut, SettingsBlob, SETTINGS_PROP};
use std::cell::{Cell, RefCell};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

#[cfg(target_vendor = "apple")]
mod mac;
#[cfg(target_vendor = "apple")]
use self::mac as backend;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
use self::windows as backend;

const OP_GET_DEVICE_INFO: u16 = 0x1001;
const OP_READ_SETTINGS: u16 = 0x9421;
const OP_WRITE_SETTINGS: u16 = 0x9422;
/// Panasonic's session on top of the PTP one, as LUMIX Tether and libgphoto2 open it.
const OP_OPEN_VENDOR: u16 = 0x9102;
const OP_CLOSE_VENDOR: u16 = 0x9103;
const VENDOR_SESSION: u32 = 0x0001_0001;
const OP_GET_PARAM: u16 = 0x9414;
const LUT_LIST: u32 = 0x5300_0011;
const RESP_OK: u16 = 0x2001;
const RESP_GENERAL_ERROR: u16 = 0x2002;

/// Bodies and firmware whose LUT Library writes were verified on real hardware.
pub const VERIFIED_FOR_WRITE: &[(&str, &str)] = &[("DC-S1M2", "1.5"), ("DC-L10", "1.2")];

/// What the search saw when it found no LUMIX camera to open. Only a category, never a device
/// name (another device's name can be personal, like "Jane's iPhone").
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Seen {
    /// No camera or portable device at all: unplugged, switched off or a charge-only cable.
    Nothing,
    /// Only other devices (a phone, another camera, a card reader).
    OtherDevices,
    /// A Panasonic camera in a storage mode (PC(Storage)), which takes no PTP commands.
    StorageMode,
}

impl Seen {
    pub fn as_str(self) -> &'static str {
        match self {
            Seen::Nothing => "nothing",
            Seen::OtherDevices => "other",
            Seen::StorageMode => "storage",
        }
    }
}

#[derive(Debug)]
pub enum PtpError {
    NoCamera(Seen),
    Timeout(&'static str),
    Session(String),
    /// The camera answered with a PTP response code other than OK.
    Response { op: u16, code: u16 },
    Transport(String),
    Settings(lumix_lut::Error),
    NotVerified { model: String, version: String },
    Verify(String),
    /// The read-back check failed and the settings read before the write were written back.
    RolledBack(String),
    /// The settings could not be read back after a write (whether the write itself succeeded or
    /// failed partway), so what the camera now holds is unknown.
    Unconfirmed(String),
    Io(std::io::Error),
    Unsupported,
}

impl std::fmt::Display for PtpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PtpError::NoCamera(seen) => write!(f, "no LUMIX camera found over USB (seen: {})", seen.as_str()),
            PtpError::Timeout(what) => write!(f, "timed out waiting for {what}"),
            PtpError::Session(m) => write!(f, "could not open a session with the camera: {m}"),
            PtpError::Response { op, code } => write!(f, "camera rejected operation {op:#06x} with response {code:#06x}"),
            PtpError::Transport(m) => write!(f, "USB transfer failed: {m}"),
            PtpError::Settings(e) => write!(f, "{e}"),
            PtpError::NotVerified { model, version } => write!(f, "writing to {model} firmware {version} has not been verified"),
            PtpError::Verify(m) => write!(f, "read-back check failed: {m}"),
            PtpError::Unconfirmed(m) => write!(f, "the write could not be confirmed: {m}"),
            PtpError::RolledBack(m) => write!(f, "read-back check failed ({m}); the settings from before the write were written back"),
            PtpError::Io(e) => write!(f, "{e}"),
            PtpError::Unsupported => write!(f, "camera access is only implemented on macOS, iOS and Windows so far"),
        }
    }
}
impl std::error::Error for PtpError {}
impl From<lumix_lut::Error> for PtpError {
    fn from(e: lumix_lut::Error) -> Self {
        PtpError::Settings(e)
    }
}
impl From<std::io::Error> for PtpError {
    fn from(e: std::io::Error) -> Self {
        PtpError::Io(e)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeviceInfo {
    pub manufacturer: String,
    pub model: String,
    pub version: String,
    pub serial: String,
}

impl DeviceInfo {
    pub fn write_verified(&self) -> bool {
        VERIFIED_FOR_WRITE.iter().any(|(m, v)| *m == self.model && *v == self.version)
    }

    /// A Panasonic body; writes to one that is not verified need [`Camera::allow_unverified_writes`].
    pub fn is_panasonic(&self) -> bool {
        self.manufacturer.to_ascii_lowercase().contains("panasonic")
    }
}

/// Start USB camera discovery in the background (call once at app start; safe to call again).
/// A freshly started browser can take a while to report a camera that is already connected.
pub fn start_discovery() {
    #[cfg(any(target_vendor = "apple", windows))]
    backend::start_discovery();
}

/// One open session: runs PTP transactions. Dropping it closes the session.
trait Transport {
    fn transaction(&self, op: u16, params: &[u32], out: Option<Vec<u8>>, timeout: Duration) -> Result<(u16, Vec<u8>), PtpError>;
}

#[cfg(any(target_vendor = "apple", windows))]
impl Transport for backend::Session {
    fn transaction(&self, op: u16, params: &[u32], out: Option<Vec<u8>>, timeout: Duration) -> Result<(u16, Vec<u8>), PtpError> {
        backend::Session::transaction(self, op, params, out, timeout)
    }
}

/// Opens sessions; the tests put a simulated camera here.
trait Connector {
    fn connect(&self) -> Result<Box<dyn Transport>, PtpError>;
    fn pause(&self, time: Duration);
}

struct Usb {
    #[cfg_attr(not(any(target_vendor = "apple", windows)), allow(dead_code))]
    name_hint: String,
    #[cfg_attr(not(any(target_vendor = "apple", windows)), allow(dead_code))]
    timeout: Duration,
}

impl Connector for Usb {
    fn connect(&self) -> Result<Box<dyn Transport>, PtpError> {
        #[cfg(any(target_vendor = "apple", windows))]
        {
            Ok(Box::new(backend::Session::open(&self.name_hint, self.timeout)?))
        }
        #[cfg(not(any(target_vendor = "apple", windows)))]
        Err(PtpError::Unsupported)
    }

    fn pause(&self, time: Duration) {
        std::thread::sleep(time);
    }
}

/// An open PTP session with one camera.
pub struct Camera {
    connector: Box<dyn Connector>,
    /// `None` once a reconnect failed.
    session: RefCell<Option<Box<dyn Transport>>>,
    info: DeviceInfo,
    /// The user accepted writing to a model/firmware that is not on [`VERIFIED_FOR_WRITE`].
    unverified_ok: Cell<bool>,
    /// Which part of a call is running, for [`Camera::faults`].
    stage: Cell<&'static str>,
    faults: RefCell<Vec<String>>,
    /// Panasonic's session was opened in the current PTP session.
    vendor: Cell<bool>,
}

fn device_info(session: &dyn Transport) -> Result<DeviceInfo, PtpError> {
    let (code, data) = session.transaction(OP_GET_DEVICE_INFO, &[], None, Duration::from_secs(10))?;
    check(OP_GET_DEVICE_INFO, code)?;
    parse_device_info(&data).ok_or_else(|| PtpError::Transport("malformed DeviceInfo".into()))
}

impl Camera {
    /// Find the first USB camera whose name contains `name_hint` and open a session.
    pub fn open(name_hint: &str, timeout: Duration) -> Result<Camera, PtpError> {
        Camera::connect(Box::new(Usb { name_hint: name_hint.to_string(), timeout }))
    }

    fn connect(connector: Box<dyn Connector>) -> Result<Camera, PtpError> {
        let session = connector.connect()?;
        let info = device_info(&*session)?;
        Ok(Camera {
            connector,
            session: RefCell::new(Some(session)),
            info,
            unverified_ok: Cell::new(false),
            stage: Cell::new("read"),
            faults: RefCell::new(Vec::new()),
            vendor: Cell::new(false),
        })
    }

    /// Close the session and open a new one to the same camera. If another camera answers
    /// (other serial, model or firmware) it is let go and nothing more is sent.
    fn reconnect(&self) -> Result<(), PtpError> {
        self.close_vendor_session();
        drop(self.session.borrow_mut().take());
        let opened = self.connector.connect().and_then(|s| device_info(&*s).map(|info| (s, info)));
        let (session, info) = opened.inspect_err(|_| self.note_fault("session"))?;
        if info != self.info {
            self.note_fault("other");
            return Err(PtpError::Verify("a different camera is connected now".into()));
        }
        *self.session.borrow_mut() = Some(session);
        Ok(())
    }

    fn transaction(&self, op: u16, params: &[u32], out: Option<Vec<u8>>, timeout: Duration) -> Result<(u16, Vec<u8>), PtpError> {
        match self.session.borrow().as_ref() {
            Some(session) => session.transaction(op, params, out, timeout),
            None => Err(PtpError::Transport("camera is gone".into())),
        }
    }

    /// What went wrong while talking to the camera, in order: `stage-cause` joined by dots, for
    /// example `verify-2019.verify-usb`. Stages are `read`, `write`, `verify` and `restore`;
    /// causes are a PTP response code in hex, `usb` with the system's error number, `timeout`,
    /// `data`, `session` or `other`; `s` and `l` before a code are the answers to the vendor
    /// session and to the LUT list, see [`Camera::read_settings`]. A restore that reads back
    /// differently gives the settings items that differ and their byte counts
    /// (`verify-item0460n2`), or only the count when the items are not known (`verify-bytes2`).
    /// Fixed words and numbers only, so it can go in a usage report.
    pub fn faults(&self) -> Option<String> {
        let faults = self.faults.borrow();
        (!faults.is_empty()).then(|| faults.join("."))
    }

    fn note_fault(&self, cause: &str) {
        let mut faults = self.faults.borrow_mut();
        let fault = format!("{}-{cause}", self.stage.get());
        if faults.len() < 6 && faults.last() != Some(&fault) {
            faults.push(fault);
        }
    }

    fn noted<T>(&self, r: Result<T, PtpError>) -> Result<T, PtpError> {
        match &r {
            Err(PtpError::Response { code, .. }) => self.note_fault(&format!("{code:04x}")),
            Err(PtpError::Timeout(_)) => self.note_fault("timeout"),
            Err(PtpError::Transport(m)) => self.note_fault(&format!("usb{}", system_code(m).unwrap_or_default())),
            Err(PtpError::Settings(_)) => self.note_fault("data"),
            _ => {}
        }
        r
    }

    pub fn info(&self) -> &DeviceInfo {
        &self.info
    }

    /// Allow LUT writes to this Panasonic body although its model and firmware are not on
    /// [`VERIFIED_FOR_WRITE`] (experimental; the user must agree first). Every write still
    /// backs up, passes the scope guard and is read back, and a failed read-back is undone.
    pub fn allow_unverified_writes(&self) {
        self.unverified_ok.set(true);
    }

    /// LUT writes are allowed: a verified body, or a Panasonic body the user accepted.
    pub fn may_write(&self) -> bool {
        self.info.write_verified() || (self.unverified_ok.get() && self.info.is_panasonic())
    }

    fn not_verified(&self) -> PtpError {
        PtpError::NotVerified { model: self.info.model.clone(), version: self.info.version.clone() }
    }

    /// Experimental, read-only: run one data-in transaction and return (response code, data).
    /// Only GetDeviceInfo and Panasonic GetParamInfo (0x9414) are allowed, so this can never
    /// change the camera. Used to probe the LUMIX Lab per-LUT commands.
    #[doc(hidden)]
    pub fn probe_read(&self, op: u16, params: &[u32]) -> Result<(u16, Vec<u8>), PtpError> {
        const READ_ONLY: [u16; 2] = [OP_GET_DEVICE_INFO, OP_GET_PARAM];
        if !READ_ONLY.contains(&op) {
            return Err(PtpError::Transport(format!("probe_read refuses op 0x{op:04X}")));
        }
        self.transaction(op, params, None, Duration::from_secs(20))
    }

    /// Read the whole settings file (about 9 MB on DC-S1M2; takes a few seconds).
    ///
    /// The DC-G9M2 (firmware 2.5 to 2.7) answers this with a general error, not with "unknown
    /// operation". Notes on the DC-S5M2X say Panasonic's session has to be open first, so a body
    /// that answers so before any write gets one and is asked once more. Not tried on a DC-G9M2.
    /// If it refuses again, whether it gives its LUT list is noted for the usage report.
    pub fn read_settings(&self) -> Result<SettingsBlob, PtpError> {
        let first = self.try_read_settings();
        if self.stage.get() != "read" || self.vendor.get() || !matches!(first, Err(PtpError::Response { code: RESP_GENERAL_ERROR, .. })) {
            return first;
        }
        if !self.ask('s', OP_OPEN_VENDOR, VENDOR_SESSION) {
            return first;
        }
        self.vendor.set(true);
        match self.try_read_settings() {
            Err(PtpError::Response { .. }) => {
                self.ask('l', OP_GET_PARAM, LUT_LIST);
                first
            }
            Err(PtpError::Timeout(_)) => first,
            read => read,
        }
    }

    /// Send a request that changes nothing in the camera's settings and note its answer.
    /// False if there was none.
    fn ask(&self, mark: char, op: u16, param: u32) -> bool {
        match self.transaction(op, &[param], None, Duration::from_secs(10)) {
            Ok((code, _)) => self.note_fault(&format!("{mark}{code:04x}")),
            Err(PtpError::Timeout(_)) => self.note_fault(&format!("{mark}timeout")),
            Err(_) => self.note_fault(&format!("{mark}usb")),
        }
        !self.faults.borrow().last().is_some_and(|f| f.ends_with("timeout") || f.ends_with("usb"))
    }

    fn close_vendor_session(&self) {
        if self.vendor.replace(false) {
            let _ = self.transaction(OP_CLOSE_VENDOR, &[], None, Duration::from_secs(3));
        }
    }

    fn try_read_settings(&self) -> Result<SettingsBlob, PtpError> {
        self.noted((|| {
            let (code, data) = self.transaction(OP_READ_SETTINGS, &[SETTINGS_PROP], None, Duration::from_secs(60))?;
            check(OP_READ_SETTINGS, code)?;
            Ok(SettingsBlob::parse(data)?)
        })())
    }

    /// Write a validated settings file back (about 11 s on DC-S1M2).
    pub fn write_settings(&self, blob: &SettingsBlob) -> Result<(), PtpError> {
        if !self.may_write() {
            return Err(self.not_verified());
        }
        self.write_camera_settings(blob)
    }

    /// Write settings of this camera's model without the write-permission check: used to put
    /// back settings the camera itself produced (a backup or the state before a failed write).
    fn write_camera_settings(&self, blob: &SettingsBlob) -> Result<(), PtpError> {
        if blob.model() != self.info.model {
            return Err(PtpError::Verify(format!("settings are for {}, the camera is {}", blob.model(), self.info.model)));
        }
        self.noted(
            self.transaction(OP_WRITE_SETTINGS, &[SETTINGS_PROP], Some(blob.as_bytes().to_vec()), Duration::from_secs(120))
                .and_then(|(code, _)| check(OP_WRITE_SETTINGS, code)),
        )
    }
}

impl Drop for Camera {
    fn drop(&mut self) {
        self.close_vendor_session();
    }
}

fn check(op: u16, code: u16) -> Result<(), PtpError> {
    if code == RESP_OK {
        Ok(())
    } else {
        Err(PtpError::Response { op, code })
    }
}

/// The system's error number at the end of a transport message, as letters and digits: "(code -9937)"
/// from macOS gives `m9937`, "(0x8007001F)" from Windows gives `x8007001f`.
fn system_code(message: &str) -> Option<String> {
    let inner = message.rsplit_once('(')?.1.split_once(')')?.0;
    if let Some(n) = inner.strip_prefix("code ") {
        return n.parse::<i64>().ok().map(|n| if n < 0 { format!("m{}", n.unsigned_abs()) } else { n.to_string() });
    }
    let n = u32::from_str_radix(inner.strip_prefix("0x")?, 16).ok()?;
    Some(format!("x{n:08x}"))
}

/// Waits before each further try of the read-back, and whether that try opens a new session.
const READ_BACK_RETRIES: [(Duration, bool); 4] =
    [(Duration::from_secs(1), false), (Duration::from_secs(2), false), (Duration::from_secs(3), true), (Duration::from_secs(5), true)];
/// No further try starts after this long.
const READ_BACK_LIMIT: Duration = Duration::from_secs(90);

/// Read the settings after a write. Some cameras refuse the first read right after storing new
/// settings although the write went through, so a failed read is tried again, first in the same
/// session and then in a new one. Only reads are repeated, never the write.
fn read_back(camera: &Camera) -> Result<SettingsBlob, PtpError> {
    let started = Instant::now();
    let mut result = camera.read_settings();
    for (wait, reopen) in READ_BACK_RETRIES {
        match &result {
            Ok(_) => break,
            // The session is stuck in the unanswered read; only a new one can help.
            Err(PtpError::Timeout(_)) if !reopen => continue,
            Err(PtpError::Verify(_) | PtpError::Unsupported) => break,
            Err(_) if started.elapsed() > READ_BACK_LIMIT => break,
            Err(_) => {}
        }
        camera.connector.pause(wait);
        result = if reopen { camera.reconnect().and_then(|_| camera.read_settings()) } else { camera.read_settings() };
    }
    result
}

/// Write `next` and read the settings back. `current` is what the camera held just before.
///
/// A write that went through but cannot be read back is [`PtpError::Unconfirmed`], never a
/// plain failure: the camera most likely holds the new settings.
///
/// A failed write (timeout, lost connection, error response) may still have reached the camera
/// in part or in full, so it is never taken at its word: the settings are read back first.
/// Unchanged → the write's own error (nothing happened, the caller can retry). Changed → the
/// read-back goes to the caller's usual check, which accepts it or rolls back. Unreadable →
/// [`PtpError::Unconfirmed`].
fn write_and_read_back(camera: &Camera, current: &SettingsBlob, next: &SettingsBlob, unchecked: bool, progress: &mut impl FnMut(&str)) -> Result<SettingsBlob, PtpError> {
    progress("writing");
    camera.stage.set("write");
    let written = if unchecked { camera.write_camera_settings(next) } else { camera.write_settings(next) };
    // Refused before anything was sent.
    if let Err(e @ (PtpError::NotVerified { .. } | PtpError::Verify(_) | PtpError::Unsupported)) = written {
        return Err(e);
    }
    progress("verifying");
    camera.stage.set("verify");
    let read = read_back(camera);
    match written {
        Ok(()) => read.map_err(|e| PtpError::Unconfirmed(format!("the camera took the settings, but reading them back failed ({e})"))),
        Err(e) => after_failed_write(e, read, |now| now.as_bytes() == current.as_bytes()),
    }
}

/// What a read-back after a failed write means; see [`write_and_read_back`].
fn after_failed_write<B>(write: PtpError, read: Result<B, PtpError>, unchanged: impl Fn(&B) -> bool) -> Result<B, PtpError> {
    match read {
        Ok(now) if unchanged(&now) => Err(write),
        Ok(now) => Ok(now),
        Err(read) => Err(PtpError::Unconfirmed(format!("{write}; reading the settings back also failed ({read})"))),
    }
}

/// What [`register_lut`] did.
#[derive(Debug, Clone)]
pub struct RegisterReport {
    pub index: usize,
    pub name: String,
    pub backup: PathBuf,
    /// Bytes outside the target slot that differ after the camera re-saved its settings.
    /// The camera updates a few state bytes itself, so a small number is expected.
    pub other_changes: usize,
}

/// Store `lut` in Library entry `index`, with a backup and a read-back check.
///
/// 1. read the current settings and save them to `backup_dir`;
/// 2. patch only the chosen entry (`SettingsBlob::with_lut` enforces the scope);
/// 3. write; 4. read again and confirm the entry and its LUT match what was sent.
pub fn register_lut(
    camera: &Camera,
    index: usize,
    name: &str,
    style: BaseStyle,
    lut: &Lut33,
    allow_overwrite: bool,
    backup_dir: &Path,
    progress: impl FnMut(&str),
) -> Result<RegisterReport, PtpError> {
    let r = register_luts(camera, &[NewLut { index, name, style, lut }], allow_overwrite, &[], backup_dir, progress)?;
    Ok(RegisterReport { index, name: name.to_string(), backup: r.backup, other_changes: r.other_changes })
}

/// What [`register_luts`] did.
#[derive(Debug, Clone)]
pub struct RegisterManyReport {
    /// Stored entries and their names, in the order given.
    pub registered: Vec<(usize, String)>,
    pub backup: PathBuf,
    /// Bytes outside the target slots that differ after the camera re-saved its settings.
    pub other_changes: usize,
}

/// What the caller last saw in a Library entry: `None` = empty, `Some(name)` = in use.
/// Writes stop when the camera no longer matches (see [`SettingsBlob::check_expected`]).
pub type Expected = (usize, Option<String>);

fn check_expected(blob: &SettingsBlob, expected: &[Expected]) -> Result<(), PtpError> {
    let list: Vec<(usize, Option<&str>)> = expected.iter().map(|(i, n)| (*i, n.as_deref())).collect();
    Ok(blob.check_expected(&list)?)
}

/// Store several LUTs in a single write, with a backup and a read-back check of every entry.
/// If any one is refused, or an entry no longer matches `expected`, nothing is written.
pub fn register_luts(
    camera: &Camera,
    luts: &[NewLut<'_>],
    allow_overwrite: bool,
    expected: &[Expected],
    backup_dir: &Path,
    mut progress: impl FnMut(&str),
) -> Result<RegisterManyReport, PtpError> {
    if !camera.may_write() {
        return Err(camera.not_verified());
    }
    progress("reading");
    let current = camera.read_settings()?;
    check_expected(&current, expected)?;
    let patched = current.with_luts(luts, allow_overwrite)?;
    let names: Vec<String> = luts.iter().map(|l| format!("{} {}", l.index, l.name)).collect();
    let backup = save_backup(camera, &current, backup_dir, &format!("before adding {}", names.join(", ")))?;

    let after = write_and_read_back(camera, &current, &patched, false, &mut progress)?;
    let entries = after.entries();
    let mismatch = luts.iter().find_map(|l| {
        let entry = entries.get(l.index)?;
        if !entry.in_use || entry.name != l.name {
            Some(format!("entry {} reads back as {:?}", l.index, entry.name))
        } else if after.lut(l.index).as_ref() != Some(l.lut) {
            Some(format!("LUT data in entry {} differs from what was sent", l.index))
        } else {
            None
        }
    });
    let mismatch = mismatch.or_else(|| (entries.len() != current.entries().len()).then(|| "the Library size changed".to_string()));
    if let Some(m) = mismatch {
        return Err(roll_back(camera, &current, m, &mut progress));
    }
    let other_changes = after.as_bytes().iter().zip(patched.as_bytes()).filter(|(a, b)| a != b).count();
    progress("done");
    Ok(RegisterManyReport { registered: luts.iter().map(|l| (l.index, l.name.to_string())).collect(), backup, other_changes })
}

/// After a failed read-back, write the settings read before the write (`original`, which the
/// camera itself produced) back and check the Library matches it again.
fn roll_back(camera: &Camera, original: &SettingsBlob, why: String, progress: &mut impl FnMut(&str)) -> PtpError {
    progress("restoring");
    camera.stage.set("restore");
    // As in `write_and_read_back`, what the camera holds afterwards decides, not the write's answer.
    let written = camera.write_camera_settings(original);
    match (read_back(camera), written) {
        (Ok(now), _) if now.entries() == original.entries() => PtpError::RolledBack(why),
        (Ok(_), Ok(())) => PtpError::Verify(format!("{why}; writing the earlier settings back did not restore the Library, restore the backup")),
        (_, Err(e)) => PtpError::Verify(format!("{why}; writing the earlier settings back failed ({e}), restore the backup")),
        (Err(e), Ok(())) => PtpError::Verify(format!("{why}; the earlier settings were written back but could not be read again ({e}), check the Library")),
    }
}

/// Save `blob` as `{model}-settings-{millis}.bin` with a `.json` beside it that records the
/// camera (model, firmware, serial), the time and why the backup was taken. Restoring checks
/// the camera against that record.
fn save_backup(camera: &Camera, blob: &SettingsBlob, backup_dir: &Path, action: &str) -> Result<PathBuf, PtpError> {
    std::fs::create_dir_all(backup_dir)?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let backup = backup_dir.join(format!("{}-settings-{stamp}.bin", camera.info.model));
    std::fs::write(&backup, blob.as_bytes())?;
    write_backup_info(&camera.info, &backup, stamp, action)?;
    Ok(backup)
}

/// Write the `.json` record beside a settings backup (see [`save_backup`]). Public so a backup
/// taken before records existed can be described for the camera it came from.
pub fn write_backup_info(i: &DeviceInfo, backup: &Path, created_millis: u128, action: &str) -> Result<(), PtpError> {
    let stamp = created_millis;
    let info = format!(
        "{{\"model\":{},\"firmware\":{},\"serial\":{},\"created\":{stamp},\"action\":{}}}\n",
        json_string(&i.model),
        json_string(&i.version),
        json_string(&i.serial),
        json_string(action)
    );
    std::fs::write(backup.with_extension("json"), info)?;
    Ok(())
}

fn json_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// What [`restore_settings`] did.
#[derive(Debug, Clone)]
pub struct RestoreReport {
    /// Backup of the settings as they were just before the restore.
    pub backup: PathBuf,
    /// Bytes of camera-kept state that still differ from the file (item `0x2F3`, the `0x460`
    /// mark and the checksum; see [`SettingsBlob::differences_outside_camera_state`]).
    pub camera_state_bytes: usize,
}

/// Write a saved settings file back to the camera, after backing up the current one, and
/// check that the camera then reads back that file. Only state the camera keeps to itself may
/// differ (see [`SettingsBlob::differences_outside_camera_state`]). The caller checks that the file
/// came from this camera (serial, model, firmware) before calling.
///
/// No write permission is needed: the file is settings this camera produced.
pub fn restore_settings(camera: &Camera, saved: &SettingsBlob, backup_dir: &Path, mut progress: impl FnMut(&str)) -> Result<RestoreReport, PtpError> {
    progress("reading");
    let current = camera.read_settings()?;
    if current.as_bytes().len() != saved.as_bytes().len() {
        return Err(PtpError::Verify("the saved settings do not have this camera's layout".into()));
    }
    let backup = save_backup(camera, &current, backup_dir, "before restoring a backup")?;

    let after = write_and_read_back(camera, &current, saved, true, &mut progress)?;
    let different = saved.differences_outside_camera_state(&after);
    let n = different.len();
    if n > 0 {
        match saved.items_holding(&different) {
            Some(items) => items.iter().for_each(|(id, n)| camera.note_fault(&format!("item{id:04x}n{n}"))),
            None => camera.note_fault(&format!("bytes{n}")),
        }
        return Err(PtpError::Verify(format!("{n} bytes differ from the restored file")));
    }
    let camera_state_bytes = after.as_bytes().iter().zip(saved.as_bytes()).filter(|(a, b)| a != b).count();
    progress("done");
    Ok(RestoreReport { backup, camera_state_bytes })
}

/// What [`delete_luts`] did.
#[derive(Debug, Clone)]
pub struct DeleteReport {
    /// Emptied entries and the names they had, in index order.
    pub deleted: Vec<(usize, String)>,
    pub backup: PathBuf,
}

/// Empty one or more Library entries in a single write, with a backup and a read-back check.
/// Only their title entries change, as in the camera's own delete; the entry selected in the
/// camera is refused, and if any entry is refused nothing is written.
pub fn delete_luts(camera: &Camera, indices: &[usize], expected: &[Expected], backup_dir: &Path, mut progress: impl FnMut(&str)) -> Result<DeleteReport, PtpError> {
    if !camera.may_write() {
        return Err(camera.not_verified());
    }
    progress("reading");
    let current = camera.read_settings()?;
    check_expected(&current, expected)?;
    let patched = current.without_luts(indices)?;
    let entries = current.entries();
    let mut deleted: Vec<(usize, String)> = indices.iter().map(|&i| (i, entries[i].name.clone())).collect();
    deleted.sort_by_key(|(i, _)| *i);
    let names: Vec<String> = deleted.iter().map(|(i, n)| format!("{i} {n}")).collect();
    let backup = save_backup(camera, &current, backup_dir, &format!("before deleting {}", names.join(", ")))?;

    let after = write_and_read_back(camera, &current, &patched, false, &mut progress)?.entries();
    if let Some((i, _)) = deleted.iter().find(|(i, _)| after.get(*i).map_or(true, |e| e.in_use)) {
        let m = format!("entry {i} still holds {:?}", after.get(*i).map(|e| e.name.as_str()).unwrap_or("?"));
        return Err(roll_back(camera, &current, m, &mut progress));
    }
    progress("done");
    Ok(DeleteReport { deleted, backup })
}

/// What [`rearrange_luts`] did.
#[derive(Debug, Clone)]
pub struct RearrangeReport {
    /// Entries whose content changed, with the name each now holds (`None` = now empty).
    pub moved: Vec<(usize, Option<String>)>,
    pub backup: PathBuf,
}

/// Move LUTs between Library entries in a single write (see [`SettingsBlob::rearranged`] for
/// `order`), with a backup and a read-back check of every entry's name, style and LUT.
/// `expected` should list every entry as the caller last saw it, so the write stops if the
/// camera's Library changed since.
pub fn rearrange_luts(camera: &Camera, order: &[Option<usize>], expected: &[Expected], backup_dir: &Path, mut progress: impl FnMut(&str)) -> Result<RearrangeReport, PtpError> {
    if !camera.may_write() {
        return Err(camera.not_verified());
    }
    progress("reading");
    let current = camera.read_settings()?;
    check_expected(&current, expected)?;
    let patched = current.rearranged(order)?;
    let before = current.entries();
    let want = patched.entries();
    let moved: Vec<(usize, Option<String>)> =
        (0..want.len()).filter(|&k| want[k] != before[k]).map(|k| (k, want[k].in_use.then(|| want[k].name.clone()))).collect();
    let names: Vec<String> = moved.iter().map(|(k, n)| format!("{k} {}", n.as_deref().unwrap_or("(empty)"))).collect();
    let backup = save_backup(camera, &current, backup_dir, &format!("before moving to {}", names.join(", ")))?;

    let after = write_and_read_back(camera, &current, &patched, false, &mut progress)?;
    let got = after.entries();
    // Every entry, not only the moved ones: entries the camera reordered are rewritten too.
    let mismatch = (0..want.len()).find_map(|k| {
        if got.get(k) != want.get(k) {
            Some(format!("entry {k} reads back as {:?}", got.get(k).map(|e| e.name.as_str())))
        } else if want[k].in_use && after.lut(k) != patched.lut(k) {
            Some(format!("LUT data in entry {k} differs from what was sent"))
        } else {
            None
        }
    });
    let mismatch = mismatch.or_else(|| (got.len() != before.len()).then(|| "the Library size changed".to_string()));
    if let Some(m) = mismatch {
        return Err(roll_back(camera, &current, m, &mut progress));
    }
    progress("done");
    Ok(RearrangeReport { moved, backup })
}

/// Parse a PTP DeviceInfo dataset (data phase only). A truncated or malformed dataset gives
/// `None`, never a panic.
pub fn parse_device_info(d: &[u8]) -> Option<DeviceInfo> {
    let mut p = 0usize;
    let u16v = |p: &mut usize| -> Option<u16> {
        let v = u16::from_le_bytes(d.get(*p..*p + 2)?.try_into().ok()?);
        *p += 2;
        Some(v)
    };
    let u32v = |p: &mut usize| -> Option<u32> {
        let v = u32::from_le_bytes(d.get(*p..*p + 4)?.try_into().ok()?);
        *p += 4;
        Some(v)
    };
    let s = |p: &mut usize| -> Option<String> {
        let n = *d.get(*p)? as usize;
        *p += 1;
        let units: Vec<u16> = d.get(*p..*p + 2 * n)?.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
        *p += 2 * n;
        Some(String::from_utf16_lossy(&units).trim_end_matches('\0').to_string())
    };
    let arr = |p: &mut usize| -> Option<()> {
        let n = u32::from_le_bytes(d.get(*p..*p + 4)?.try_into().ok()?) as usize;
        *p = n.checked_mul(2)?.checked_add(*p + 4)?;
        Some(())
    };
    u16v(&mut p)?; // standard version
    u32v(&mut p)?; // vendor extension id
    u16v(&mut p)?; // vendor extension version
    s(&mut p)?; // vendor extension description
    u16v(&mut p)?; // functional mode
    for _ in 0..5 {
        arr(&mut p)?;
    }
    Some(DeviceInfo { manufacturer: s(&mut p)?, model: s(&mut p)?, version: s(&mut p)?, serial: s(&mut p)? })
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_failed_write_is_judged_by_the_read_back() {
        use super::{after_failed_write, PtpError, OP_WRITE_SETTINGS};
        let before = vec![1u8, 2, 3];
        let same = |now: &Vec<u8>| *now == before;
        // Nothing changed: the write's own error, so the caller can simply retry.
        let r = after_failed_write(PtpError::Timeout("the camera to answer"), Ok(before.clone()), same);
        assert!(matches!(r, Err(PtpError::Timeout(_))));
        // Something changed: hand the read-back to the usual check (accept or roll back).
        let r = after_failed_write(PtpError::Response { op: OP_WRITE_SETTINGS, code: 0x2002 }, Ok(vec![1, 9, 3]), same);
        assert_eq!(r.unwrap(), vec![1, 9, 3]);
        // Unreadable: the state is unknown.
        let r = after_failed_write(PtpError::Timeout("the camera to answer"), Err(PtpError::Transport("camera is gone".into())), same);
        match r {
            Err(PtpError::Unconfirmed(m)) => assert!(m.contains("timed out") && m.contains("camera is gone"), "{m}"),
            other => panic!("expected Unconfirmed, got {other:?}"),
        }
    }

    #[test]
    fn backup_info_strings_are_valid_json() {
        assert_eq!(super::json_string("plain"), "\"plain\"");
        assert_eq!(super::json_string("a\"b\\c\n"), "\"a\\\"b\\\\c\\u000a\"");
    }

    #[test]
    fn device_info_from_s1m2() {
        // DeviceInfo returned by a DC-S1M2 on firmware 1.5 (serial replaced).
        let mut d = vec![0x64, 0, 0x1c, 0, 0, 0, 0x64, 0, 0, 0, 0];
        for n in [1u32, 0, 0, 0, 0] {
            d.extend(n.to_le_bytes());
            if n == 1 {
                d.extend(0x1001u16.to_le_bytes());
            }
        }
        for t in ["Panasonic", "DC-S1M2", "1.5", "00000TEST0000"] {
            let u: Vec<u16> = t.encode_utf16().chain([0]).collect();
            d.push(u.len() as u8);
            for x in u {
                d.extend(x.to_le_bytes());
            }
        }
        let info = super::parse_device_info(&d).unwrap();
        assert_eq!((info.model.as_str(), info.version.as_str()), ("DC-S1M2", "1.5"));
        assert!(info.write_verified());
        // A camera that sends the dataset cut short anywhere is refused, not a crash.
        for len in 0..d.len() {
            assert!(super::parse_device_info(&d[..len]).is_none(), "accepted {len} of {} bytes", d.len());
        }
        // An array length far beyond the data.
        let mut huge = d.clone();
        huge[11..15].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(super::parse_device_info(&huge).is_none());
    }
}

#[cfg(test)]
mod simulated;
