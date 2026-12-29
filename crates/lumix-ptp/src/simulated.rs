//! The four operations that write (add, delete, move, restore) against a simulated DC-S1M2, with
//! the faults seen or suspected on real bodies. The camera's settings are a real capture, which is
//! personal and git-ignored (see lumix-lut's `s1m2_fixtures.rs`); without it these are skipped.

use super::*;
use std::rc::Rc;

/// How the simulated camera misbehaves.
#[derive(Clone, Copy, PartialEq)]
enum Fault {
    None,
    /// Stores the write, then refuses this many reads.
    ReadsRefused(usize),
    /// Stores the write, then refuses reads until a new session is opened.
    UntilReconnect,
    /// Stores the write, then never answers again.
    Gone,
    /// Stores the write; the next session reaches another body.
    OtherBody,
    /// Refuses the write and changes nothing.
    WriteRefused,
    /// Stores the write but answers it with an error.
    WriteStoredButError,
    /// Stores something else once, and refuses the first read after each write.
    Garbled,
    /// Refuses reads with a general error until Panasonic's session is open.
    NeedsVendorSession,
    /// Refuses every read with a general error, but gives its LUT list.
    NeverReads,
    /// The same, and does not answer Panasonic's session either.
    NoVendorSession,
    /// Stores the write with its own mark in copies 1 and 2 of item 0x460.
    KeepsMark,
    /// The same, and one more byte of that item changed.
    KeepsMarkAndMore,
}

struct Body {
    fault: Fault,
    settings: RefCell<Vec<u8>>,
    writes: Cell<usize>,
    sessions: Cell<usize>,
    reads_since_write: Cell<usize>,
    session_at_write: Cell<usize>,
    waited: Cell<Duration>,
    vendor: Cell<bool>,
    ops: RefCell<Vec<u16>>,
}

struct SimSession(Rc<Body>);
struct SimConnector(Rc<Body>);

fn device_info_bytes(serial: &str) -> Vec<u8> {
    let mut d = vec![0x64, 0, 0x1c, 0, 0, 0, 0x64, 0, 0, 0, 0];
    d.extend([0u8; 20]);
    for t in ["Panasonic", "DC-S1M2", "1.5", serial] {
        let u: Vec<u16> = t.encode_utf16().chain([0]).collect();
        d.push(u.len() as u8);
        d.extend(u.iter().flat_map(|x| x.to_le_bytes()));
    }
    d
}

impl Transport for SimSession {
    fn transaction(&self, op: u16, _params: &[u32], out: Option<Vec<u8>>, _timeout: Duration) -> Result<(u16, Vec<u8>), PtpError> {
        let b = &self.0;
        let refused = Ok((0x2019, Vec::new()));
        b.ops.borrow_mut().push(op);
        match op {
            OP_GET_DEVICE_INFO => {
                let other = b.fault == Fault::OtherBody && b.writes.get() > 0;
                Ok((RESP_OK, device_info_bytes(if other { "OTHER" } else { "TEST" })))
            }
            OP_WRITE_SETTINGS => {
                b.writes.set(b.writes.get() + 1);
                b.reads_since_write.set(0);
                b.session_at_write.set(b.sessions.get());
                let new = out.unwrap();
                match b.fault {
                    Fault::WriteRefused => return refused,
                    // Keep the old settings except for one entry's name, so the check fails.
                    Fault::Garbled if b.writes.get() == 1 => {
                        let old = SettingsBlob::parse(b.settings.borrow().clone()).unwrap();
                        *b.settings.borrow_mut() = old.with_lut(40, "GARBLED", BaseStyle::Standard, &lut(9), true).unwrap().as_bytes().to_vec();
                    }
                    Fault::KeepsMark | Fault::KeepsMarkAndMore => {
                        let mut new = new;
                        for seq in 1..3 {
                            let header = [0x60, 0x04, seq, 0, 0xC0, 0x01, 0, 0];
                            let at = new.windows(8).position(|w| w == header).unwrap();
                            new[at + 17] = 1;
                            new[at + 30] ^= (seq == 1 && b.fault == Fault::KeepsMarkAndMore) as u8;
                        }
                        let n = new.len();
                        new[n - 1] = new[0x0C..n - 1].iter().fold(0u8, |a, x| a.wrapping_add(*x)).wrapping_neg();
                        *b.settings.borrow_mut() = new;
                    }
                    _ => *b.settings.borrow_mut() = new,
                }
                if b.fault == Fault::WriteStoredButError { Ok((0x2002, Vec::new())) } else { Ok((RESP_OK, Vec::new())) }
            }
            OP_READ_SETTINGS => {
                let n = b.reads_since_write.get();
                b.reads_since_write.set(n + 1);
                let written = b.writes.get() > 0;
                match b.fault {
                    Fault::ReadsRefused(k) if written && n < k => refused,
                    Fault::Garbled if written && n < 1 => refused,
                    Fault::UntilReconnect | Fault::OtherBody if written && b.sessions.get() == b.session_at_write.get() => refused,
                    Fault::NeedsVendorSession if !b.vendor.get() => Ok((0x2002, Vec::new())),
                    Fault::NeverReads | Fault::NoVendorSession => Ok((0x2002, Vec::new())),
                    Fault::Gone if written => Err(PtpError::Transport("no device (code -9900)".into())),
                    _ => Ok((RESP_OK, b.settings.borrow().clone())),
                }
            }
            OP_OPEN_VENDOR if b.fault == Fault::NoVendorSession => Err(PtpError::Timeout("the camera to answer")),
            OP_OPEN_VENDOR | OP_CLOSE_VENDOR => {
                b.vendor.set(op == OP_OPEN_VENDOR);
                Ok((RESP_OK, Vec::new()))
            }
            OP_GET_PARAM => Ok((RESP_OK, vec![0; 8])),
            _ => panic!("unexpected operation {op:#06x}"),
        }
    }
}

impl Connector for SimConnector {
    fn connect(&self) -> Result<Box<dyn Transport>, PtpError> {
        if self.0.fault == Fault::Gone && self.0.writes.get() > 0 {
            return Err(PtpError::NoCamera(Seen::Nothing));
        }
        self.0.sessions.set(self.0.sessions.get() + 1);
        Ok(Box::new(SimSession(self.0.clone())))
    }
    fn pause(&self, time: Duration) {
        self.0.waited.set(self.0.waited.get() + time);
    }
}

fn lut(seed: u16) -> Lut33 {
    Lut33::from_u16((0..33 * 33 * 33u32).map(|i| [(i as u16).wrapping_mul(seed), seed, i as u16]).collect()).unwrap()
}

fn capture() -> Option<Vec<u8>> {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../lumix-lut/tests/fixtures/local/s1m2_fw15_first_read.bin");
    std::fs::read(&p).inspect_err(|_| eprintln!("skipping: {} not present", p.display())).ok()
}

/// The capture with a LUT in entry 38 to delete and move.
fn start(capture: &[u8]) -> SettingsBlob {
    SettingsBlob::parse(capture.to_vec()).unwrap().with_lut(38, "OLD", BaseStyle::Standard, &lut(3), false).unwrap()
}

const OPERATIONS: [&str; 4] = ["add", "delete", "move", "restore"];

/// Run one operation; gives its result, the camera and the body behind it.
fn run(capture: &[u8], operation: &str, fault: Fault) -> (Result<(), PtpError>, Camera, Rc<Body>) {
    let before = start(capture);
    let body = Rc::new(Body {
        fault,
        settings: RefCell::new(before.as_bytes().to_vec()),
        writes: Cell::new(0),
        sessions: Cell::new(0),
        reads_since_write: Cell::new(0),
        session_at_write: Cell::new(0),
        waited: Cell::new(Duration::ZERO),
        vendor: Cell::new(false),
        ops: RefCell::new(Vec::new()),
    });
    let camera = Camera::connect(Box::new(SimConnector(body.clone()))).unwrap();
    static RUN: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = RUN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let dir = std::env::temp_dir().join(format!("lumix-ptp-sim-{}-{n}", std::process::id()));
    let result = match operation {
        "add" => register_lut(&camera, 39, "NEW", BaseStyle::Standard, &lut(7), false, &dir, |_| {}).map(|_| ()),
        "delete" => delete_luts(&camera, &[38], &[(38, Some("OLD".into()))], &dir, |_| {}).map(|_| ()),
        "move" => {
            let mut order: Vec<Option<usize>> = before.entries().iter().map(|e| e.in_use.then_some(e.index)).collect();
            order.swap(38, 39);
            rearrange_luts(&camera, &order, &[], &dir, |_| {}).map(|_| ())
        }
        "restore" => restore_settings(&camera, &SettingsBlob::parse(capture.to_vec()).unwrap(), &dir, |_| {}).map(|_| ()),
        _ => unreachable!(),
    };
    let _ = std::fs::remove_dir_all(&dir);
    (result, camera, body)
}

/// The camera now holds what the operation was asked to do.
fn applied(body: &Body, operation: &str) -> bool {
    let e = SettingsBlob::parse(body.settings.borrow().clone()).unwrap().entries();
    match operation {
        "add" => e[38].name == "OLD" && e[39].in_use && e[39].name == "NEW",
        "delete" | "restore" => !e[38].in_use && !e[39].in_use,
        "move" => !e[38].in_use && e[39].in_use && e[39].name == "OLD",
        _ => unreachable!(),
    }
}

#[test]
fn a_refused_read_back_is_tried_again_without_writing_twice() {
    let Some(c) = capture() else { return };
    let check = |op: &str| {
        for (fault, sessions) in [(Fault::None, 1), (Fault::ReadsRefused(1), 1), (Fault::ReadsRefused(2), 1), (Fault::ReadsRefused(3), 2), (Fault::UntilReconnect, 2)] {
            let (result, _, body) = run(&c, op, fault);
            assert!(result.is_ok(), "{op}: {result:?}");
            assert!(applied(&body, op), "{op}");
            assert_eq!((body.writes.get(), body.sessions.get()), (1, sessions), "{op}");
            assert_eq!(body.waited.get().is_zero(), fault == Fault::None, "{op}");
        }
    };
    std::thread::scope(|s| {
        for op in OPERATIONS {
            s.spawn(move || check(op));
        }
    });
}

#[test]
fn a_write_that_cannot_be_read_back_is_unconfirmed() {
    let Some(c) = capture() else { return };
    for op in OPERATIONS {
        let (result, camera, body) = run(&c, op, Fault::Gone);
        assert!(matches!(result, Err(PtpError::Unconfirmed(_))), "{op}: {result:?}");
        assert_eq!(body.writes.get(), 1, "{op}");
        assert_eq!(camera.faults().as_deref(), Some("verify-usbm9900.verify-session"), "{op}");
        // Refused on every try: the code the camera gave is kept.
        let (result, camera, body) = run(&c, op, Fault::ReadsRefused(99));
        assert!(matches!(result, Err(PtpError::Unconfirmed(_))), "{op}: {result:?}");
        assert_eq!((body.writes.get(), camera.faults().as_deref()), (1, Some("verify-2019")), "{op}");
    }
}

#[test]
fn another_body_after_reconnecting_is_left_alone() {
    let Some(c) = capture() else { return };
    for op in OPERATIONS {
        let (result, camera, body) = run(&c, op, Fault::OtherBody);
        assert!(matches!(result, Err(PtpError::Unconfirmed(_))), "{op}: {result:?}");
        assert_eq!((body.writes.get(), body.sessions.get()), (1, 2), "{op}");
        assert_eq!(camera.faults().as_deref(), Some("verify-2019.verify-other"), "{op}");
        assert!(camera.read_settings().is_err(), "{op}: the other body's session was kept");
    }
}

#[test]
fn a_failed_write_is_still_judged_by_what_the_camera_holds() {
    let Some(c) = capture() else { return };
    for op in OPERATIONS {
        let (result, camera, body) = run(&c, op, Fault::WriteRefused);
        assert!(matches!(result, Err(PtpError::Response { op: OP_WRITE_SETTINGS, code: 0x2019 })), "{op}: {result:?}");
        assert!(body.settings.borrow().as_slice() == start(&c).as_bytes(), "{op}");
        assert_eq!((body.writes.get(), camera.faults().as_deref()), (1, Some("write-2019")), "{op}");
        let (result, _, body) = run(&c, op, Fault::WriteStoredButError);
        assert!(result.is_ok() && applied(&body, op), "{op}: {result:?}");
        assert_eq!(body.writes.get(), 1, "{op}");
    }
}

#[test]
fn a_restore_passes_when_only_the_camera_mark_differs() {
    let Some(c) = capture() else { return };
    let (result, camera, body) = run(&c, "restore", Fault::KeepsMark);
    assert!(result.is_ok() && applied(&body, "restore"), "{result:?}");
    assert_eq!(camera.faults(), None);
    // Any other difference still fails, and the report says which item it was in.
    let (result, camera, _) = run(&c, "restore", Fault::KeepsMarkAndMore);
    assert!(matches!(result, Err(PtpError::Verify(_))), "{result:?}");
    assert_eq!(camera.faults().as_deref(), Some("verify-item0460n1"));
}

#[test]
fn a_rollback_also_retries_its_read_back() {
    let Some(c) = capture() else { return };
    for op in ["add", "delete", "move"] {
        let (result, camera, body) = run(&c, op, Fault::Garbled);
        assert!(matches!(result, Err(PtpError::RolledBack(_))), "{op}: {result:?}");
        assert!(body.settings.borrow().as_slice() == start(&c).as_bytes(), "{op}");
        assert_eq!((body.writes.get(), camera.faults().as_deref()), (2, Some("verify-2019.restore-2019")), "{op}");
    }
}

#[test]
fn a_refused_first_read_is_tried_once_more_in_the_vendor_session() {
    let Some(c) = capture() else { return };
    // It helps: the operation goes through, and the session is closed at the end.
    let (result, camera, body) = run(&c, "add", Fault::NeedsVendorSession);
    assert!(result.is_ok() && applied(&body, "add"), "{result:?}");
    drop(camera);
    assert_eq!(*body.ops.borrow(), [OP_GET_DEVICE_INFO, OP_READ_SETTINGS, OP_OPEN_VENDOR, OP_READ_SETTINGS, OP_WRITE_SETTINGS, OP_READ_SETTINGS, OP_CLOSE_VENDOR]);

    // It does not: the first answer stands and nothing is written.
    let (result, camera, body) = run(&c, "add", Fault::NeverReads);
    assert!(matches!(result, Err(PtpError::Response { op: OP_READ_SETTINGS, code: 0x2002 })), "{result:?}");
    assert_eq!((body.writes.get(), camera.faults().as_deref()), (0, Some("read-2002.read-s2001.read-2002.read-l2001")));
    let (result, camera, body) = run(&c, "add", Fault::NoVendorSession);
    assert!(matches!(result, Err(PtpError::Response { op: OP_READ_SETTINGS, code: 0x2002 })), "{result:?}");
    assert_eq!((body.writes.get(), camera.faults().as_deref()), (0, Some("read-2002.read-stimeout")));

    // A camera that reads right away is never asked for it.
    let (_, camera, body) = run(&c, "add", Fault::None);
    drop(camera);
    assert!(!body.ops.borrow().iter().any(|op| [OP_OPEN_VENDOR, OP_CLOSE_VENDOR, OP_GET_PARAM].contains(op)));
}

#[test]
fn system_error_numbers_are_kept_without_their_text() {
    assert_eq!(system_code("The device is busy. (code -9937)").as_deref(), Some("m9937"));
    assert_eq!(system_code("start of read: A device failed (0x8007001F)").as_deref(), Some("x8007001f"));
    for other in ["camera is gone", "Jane's camera (Jane)", "x (code Jane)", "(0xJane)", ")("] {
        assert_eq!(system_code(other), None, "{other}");
    }
}
