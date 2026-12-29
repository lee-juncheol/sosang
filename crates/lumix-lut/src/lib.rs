//! LUT Library access inside a LUMIX camera settings blob.
//!
//! The blob is what PTP vendor operation `0x9421` returns for property `0x080000A2`, and what
//! `0x9422` accepts back. Layout facts were recovered from a DC-S1M2 on firmware 1.5 and are
//! documented in `docs/camera-lut-library.md`. Other LUMIX bodies are accepted when their blob
//! passes the same structure checks (items found by number, record sizes, checksum); which
//! bodies may be written to is decided by the caller (`lumix-ptp`).
//!
//! Every write goes through [`SettingsBlob::with_lut`], which returns a new blob and refuses
//! to produce one whose changes reach outside the chosen title entry, its LUT record and the
//! trailing checksum byte.

mod cube;

pub use cube::{parse_cube, CubeFile, Lut33};

/// PTP property code that addresses the whole camera settings file.
pub const SETTINGS_PROP: u32 = 0x0800_00A2;
/// Grid size of every LUT Library record.
pub const GRID: usize = 33;
/// Item the camera updates itself and does not take from a written file (see
/// [`SettingsBlob::differences_outside_camera_state`]), and its payload length.
const CAMERA_STATE_ITEM: u16 = 0x2F3;
const CAMERA_STATE_LEN: usize = 28;
/// Item with a mark that is 0 in the earliest capture of a body and 1 in copies 1 and 2 of every
/// later one (DC-S1M2 fw 1.5, DC-L10 fw 1.2), its length and the mark's place in the payload.
const CAMERA_MARK_ITEM: u16 = 0x460;
const CAMERA_MARK_LEN: usize = 448;
const CAMERA_MARK_AT: usize = 9;
/// Where the chain of items starts in a USB read (DC-S1M2, DC-L10).
const FIRST_ITEM: usize = 0x60;
pub const LUT_ENTRIES: usize = GRID * GRID * GRID;

const ITEM_TITLES: u16 = 0x02F4;
const ITEM_LUTS: u16 = 0x051F;
const TITLE_STRIDE: usize = 776;
/// DC-S9 firmware 2.0 and 2.1 put 4 more bytes in front of each 776-byte title entry (the
/// layout numbers they sent on 2026-12-17: 41 entries 780 bytes apart, then a 192-byte block
/// per entry laid out as on the L10, display switch included; a card file from such a body,
/// 2026-12-18, agrees). The first of the 4 bytes is 1 on every used entry and 0 on every empty
/// one (three card files, one with 21 empty entries, 2026-12-25), so adding a LUT sets it to
/// [`LEAD_USED`], and emptying an entry clears all 4 bytes. The third byte differs between used
/// entries and what it holds is not known: it moves with its LUT.
const LONG_TITLE_LEAD: usize = 4;
const LEAD_USED: u8 = 1;
const TITLE_HEADER: usize = 8;
const TITLE_NAME_BYTES: usize = 512;
/// Link value of an empty title entry.
const EMPTY_LINK: u16 = 0xFFFF;
/// Items holding the Library entry chosen in the camera menu: one for photo modes (0x052F)
/// and one for video modes (0x0530). Each is stored three times (item indices 0, 1, 2;
/// payload 28 bytes). Payload byte 4 is entry + 1, or `title_count + 1` (42 on DC-S1M2) when
/// that mode uses no LUT; the next 13 bytes held the same "no LUT" value in every capture.
/// Observed on DC-S1M2 firmware 1.5 (2026-11-16: photo mode set to Standard made 0x052F read
/// 42 while 0x0530 kept the video LUT).
const ITEMS_SELECTED: [u16; 2] = [0x052F, 0x0530];
const SELECTED_PAYLOAD: usize = 28;
const SELECTED_AT: usize = 4;
/// Bytes from `SELECTED_AT` that may name an entry (byte 4 and the 13 that follow it).
const SELECTED_BYTES: usize = 14;
/// The same two items on DC-S9 (card files from firmware 1.4 and 2.x): stored once, as
/// `[id u16][length u16 = 20, header included][1 u16]`, 13 selection bytes and one more byte
/// (2 in every file). Here a byte is the entry itself, counted from 0, or `title_count` for "no
/// LUT": one file selects entry 0, and a file with only 11 used entries holds 41. DC-S5M2 and
/// DC-G9M2 use this form too, but only 0 was seen there, so their selection is not read.
const S9_MODEL: &str = "DC-S9";
const S9_SELECTED_HEADER: [u8; 4] = [20, 0, 1, 0];
const S9_SELECTED_BYTES: usize = 13;
/// Entries 0 (Vlog_709) and 1 (ARRI 709) came with the camera and are never changed.
const BUILT_IN_ENTRIES: usize = 2;
const EXTRA_STRIDE: usize = 192;
const EXTRA_SHOWN_AT: usize = 188;
const LUT_RECORD_LEN: u32 = 0x34A4C; // grid u16 + flag u16 + 33^3*3 u16 + 2 pad bytes
const LUT_DATA_BYTES: usize = LUT_ENTRIES * 6;
const MODEL_OFFSET: usize = 0x1E;
/// Panasonic interchangeable-lens bodies report models like "DC-S1M2" or "DC-GH7".
const MODEL_PREFIX: &str = "DC-";
/// Longest title accepted, matching LUMIX Lab's file-name limit.
pub const MAX_NAME_CHARS: usize = 95;

/// Which check a settings blob failed, as a short fixed word that can be reported without
/// any camera data.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    /// Shorter than any settings blob.
    Short,
    /// Not a `0x080000A2` settings property.
    NotSettings,
    /// The length fields do not match the data.
    Length,
    /// No item holds LUT records of the known length.
    NoLuts,
    /// More than one item looks like the LUT records.
    LutsAmbiguous,
    /// A LUT record has another length than the first.
    RecordLength,
    /// No item holds one title entry per LUT record.
    NoTitles,
    /// More than one item looks like the title table.
    TitlesAmbiguous,
    /// The title table has fewer entries than there are LUT records.
    Count,
    /// The blob was read, but its title entries carry per-entry data of a size no tested body
    /// uses, so it is not written.
    ReadOnly,
}

impl Reason {
    pub fn as_str(self) -> &'static str {
        match self {
            Reason::Short => "short",
            Reason::NotSettings => "not_settings",
            Reason::Length => "length",
            Reason::NoLuts => "no_luts",
            Reason::LutsAmbiguous => "luts_ambiguous",
            Reason::RecordLength => "record_length",
            Reason::NoTitles => "no_titles",
            Reason::TitlesAmbiguous => "titles_ambiguous",
            Reason::Count => "count",
            Reason::ReadOnly => "read_only",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// The bytes are not a settings blob this crate understands (or not one it can write).
    Format(Reason, String),
    /// Like [`Error::Format`] for a blob whose LUT records or title table were not found, with
    /// [`layout_shape`] of the blob: sizes and small header words only, no names or LUT data.
    Layout { reason: Reason, detail: String, shape: String },
    UnsupportedModel(String),
    Checksum { stored: u8, expected: u8 },
    Cube(String),
    UnsupportedPhotoStyle(String),
    InvalidName(String),
    /// The requested Library entry cannot be used.
    Slot(String),
    /// Internal guard: the patch would have changed bytes outside the allowed ranges.
    Guard(String),
    /// A Library entry no longer holds what the caller saw (changed on the camera meanwhile).
    Changed(String),
    /// The camera's own reordering left entries pointing at other entries' LUT records (see
    /// [`SettingsBlob::shared_records`]), and this change would overwrite or misplace one.
    Reordered(String),
}

impl Error {
    /// The check a settings blob failed, for [`Error::Format`] and [`Error::Layout`].
    pub fn reason(&self) -> Option<Reason> {
        match self {
            Error::Format(r, _) | Error::Layout { reason: r, .. } => Some(*r),
            _ => None,
        }
    }

    /// [`layout_shape`] of a blob whose layout was not found.
    pub fn shape(&self) -> Option<&str> {
        match self {
            Error::Layout { shape, .. } => Some(shape),
            _ => None,
        }
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Format(_, m) | Error::Layout { detail: m, .. } => write!(f, "unrecognised settings data: {m}"),
            Error::UnsupportedModel(m) => write!(f, "camera model {m} is not supported yet"),
            Error::Checksum { stored, expected } => write!(f, "settings checksum mismatch (stored {stored:#04x}, expected {expected:#04x})"),
            Error::Cube(m) => write!(f, "cannot use this .cube file: {m}"),
            Error::UnsupportedPhotoStyle(t) => write!(f, "#LUMIXPHOTOSTYLE {t} is not supported yet (only STD, VLOG or no tag)"),
            Error::InvalidName(m) => write!(f, "invalid LUT name: {m}"),
            Error::Slot(m) => write!(f, "{m}"),
            Error::Reordered(m) => write!(f, "{m}"),
            Error::Guard(m) => write!(f, "refusing to write: {m}"),
            Error::Changed(m) => write!(f, "the camera's LUT Library changed: {m}"),
        }
    }
}

impl std::error::Error for Error {}

/// Base Photo Style stored with a LUT. Values observed in the camera's own registrations.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BaseStyle {
    /// `#LUMIXPHOTOSTYLE STD`
    Standard,
    /// No tag in the file; the camera treats it as V-Log.
    VLog,
}

/// A LUT to store with [`SettingsBlob::with_luts`].
#[derive(Debug, Clone, Copy)]
pub struct NewLut<'a> {
    pub index: usize,
    pub name: &'a str,
    pub style: BaseStyle,
    pub lut: &'a Lut33,
}

/// One entry of the LUT Library title table.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LibraryEntry {
    /// Entry index in the table (0 = built-in Vlog_709).
    pub index: usize,
    pub name: String,
    /// Raw base-style code (0 = STD, 37 = ARRI 709, 10 = Vlog_709; V-Log differs by body, see
    /// `SettingsBlob::vlog_code`).
    pub style_code: u16,
    pub in_use: bool,
}

#[derive(Debug, Clone, Copy)]
struct Layout {
    titles: usize, // first title entry (its number field)
    /// Bytes from one title entry to the next: 776, or 780 on [`LONG_TITLE_LEAD`] bodies.
    stride: usize,
    title_count: usize,
    records: usize, // first LUT record
    record_count: usize,
    /// L10: after the title entries comes one 192-byte block per entry whose byte 188 is the
    /// camera menu's LUT display switch (1 = shown). The S1II has no such block.
    shown: Option<usize>,
    /// Whether the title table has a size a known body uses (776 bytes per entry, 776 + 192 as
    /// on the L10, or 780 + 192 as on DC-S9 firmware 2.x). Other sizes are read but never written.
    writable: bool,
}

/// Offsets of the first selection byte of each selection item ([`ITEMS_SELECTED`]).
#[derive(Debug, Clone, Copy)]
enum Selection {
    /// Three copies of each; a byte is entry + 1, `title_count + 1` = no LUT.
    Copies([[usize; 3]; 2]),
    /// DC-S9: one of each; a byte is the entry, `title_count` = no LUT.
    Single([usize; 2]),
}

/// A validated settings blob (`[prop][len][datalen][data...][checksum]`).
#[derive(Clone)]
pub struct SettingsBlob {
    bytes: Vec<u8>,
    layout: Layout,
    model: String,
    selected_at: Option<Selection>,
}

impl std::fmt::Debug for SettingsBlob {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "SettingsBlob({} bytes, {})", self.bytes.len(), self.model)
    }
}

fn u16_at(b: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([b[o], b[o + 1]])
}
fn u32_at(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

/// Byte that makes `sum(bytes[0x0C..]) % 256 == 0`, computed over everything but the last byte.
fn checksum_for(bytes: &[u8]) -> u8 {
    let sum = bytes[0x0C..bytes.len() - 1].iter().fold(0u8, |a, b| a.wrapping_add(*b));
    sum.wrapping_neg()
}

/// Find exactly one item header `[id u16][index 0 u16][len u32]` whose payload passes `check`;
/// otherwise the number of matches (0 or more than one).
fn find_item(b: &[u8], id: u16, check: impl Fn(usize, usize) -> bool) -> Result<usize, usize> {
    find_item_at(b, id, 0, check)
}

/// Like [`find_item`] for item index `seq` (some items are stored several times).
fn find_item_at(b: &[u8], id: u16, seq: u16, check: impl Fn(usize, usize) -> bool) -> Result<usize, usize> {
    let pat = id.to_le_bytes();
    let mut found = Vec::new();
    for o in 0x40..b.len().saturating_sub(8) {
        if b[o] == pat[0] && b[o + 1] == pat[1] && u16_at(b, o + 2) == seq {
            let len = u32_at(b, o + 4) as usize;
            if o + 8 + len < b.len() && check(o + 8, len) {
                found.push(o + 8);
            }
        }
    }
    match found.as_slice() {
        [one] => Ok(*one),
        _ => Err(found.len()),
    }
}

/// The first of `(item id, first payload word)` pairs that is found exactly once.
fn first_item(b: &[u8], ids: &[(u16, u32)], check: impl Fn(usize, usize) -> bool) -> Option<usize> {
    ids.iter().find_map(|&(id, lead)| find_item(b, id, |p, len| len >= 4 && u32_at(b, p) == lead && check(p, len)).ok())
}

/// Payload offsets of every item header `[id u16][index u16][len u32]`, whatever its id,
/// whose payload passes `check`.
fn items_where(b: &[u8], check: impl Fn(usize, usize) -> bool) -> Vec<usize> {
    (0x40..b.len().saturating_sub(8))
        .filter(|&o| {
            let len = u32_at(b, o + 4) as usize;
            o + 8 + len < b.len() && check(o + 8, len)
        })
        .map(|o| o + 8)
        .collect()
}

/// Item numbers looked at by [`layout_shape`]: around the title items of every body read so far.
const SHAPE_ITEM_IDS: std::ops::RangeInclusive<u16> = 0x02F0..=0x02FF;

/// Numbers describing where a blob keeps its LUT records and title table, sent with a failed
/// read so a body with an unknown layout can be understood without its data. Holds only counts,
/// item numbers, lengths and header words below 0x10000 (anything larger is "x"); never names,
/// LUT values or the serial.
///
/// `n41.l1.051f.0` LUT records per item, LUT-looking items, and the first one's id and index;
/// `p0.41.776.h2f4.0.31832.10.31816` a run of entry numbers (first number, how many, byte step)
/// and the 16 bytes before it read as an item header (id, index, length, two payload words);
/// `i2f4.0.31832` item headers numbered 0x2F0-0x2FF holding at least one title entry's bytes.
pub fn layout_shape(b: &[u8]) -> String {
    let record_len = 4 + LUT_RECORD_LEN as usize;
    let small = |v: u32| if v < 0x10000 { v.to_string() } else { "x".to_string() };
    let luts = items_where(b, |p, len| {
        len > 4 + record_len && u32_at(b, p + 4) == LUT_RECORD_LEN && matches!((len - 4) % record_len, 0 | 8)
    });
    let mut parts = Vec::new();
    match luts.first() {
        Some(&l) => parts.push(format!(
            "n{}.l{}.{:x}.{}",
            (u32_at(b, l - 4) as usize - 4) / record_len,
            luts.len(),
            u16_at(b, l - 8),
            u16_at(b, l - 6)
        )),
        None => parts.push("n-".to_string()),
    }
    let inside = |o: usize| luts.iter().any(|&l| o + 8 > l && o < l + u32_at(b, l - 4) as usize);
    let at = |v: u8| -> Vec<usize> {
        (0..b.len().saturating_sub(1)).filter(|&o| b[o] == v && b[o + 1] == 0 && !inside(o)).collect()
    };
    let (ones, twos) = (at(1), at(2));
    let mut runs = Vec::new();
    for &r in &ones {
        let lo = twos.partition_point(|&t| t < r + 512);
        for &t in twos[lo..].iter().take_while(|&&t| t <= r + TITLE_STRIDE + MAX_EXTRA) {
            let step = t - r;
            let mut count = 2;
            while r + count * step + 2 <= b.len() && u16_at(b, r + count * step) as usize == count + 1 {
                count += 1;
            }
            let (first, q) = if r >= step && u16_at(b, r - step) == 0 { (0, r - step) } else { (1, r) };
            let count = count + usize::from(first == 0);
            if count >= 8 {
                runs.push((count, step, first, q));
            }
        }
    }
    runs.sort_by(|a, b| b.0.cmp(&a.0).then(a.3.cmp(&b.3)));
    if runs.is_empty() {
        parts.push("p-".to_string());
    }
    for &(count, step, first, q) in runs.iter().take(2) {
        let header = if q >= 16 {
            format!(
                "h{:x}.{}.{}.{}.{}",
                u16_at(b, q - 16),
                u16_at(b, q - 14),
                small(u32_at(b, q - 12)),
                small(u32_at(b, q - 8)),
                small(u32_at(b, q - 4))
            )
        } else {
            "h-".to_string()
        };
        parts.push(format!("p{first}.{count}.{step}.{header}"));
    }
    let mut items = 0;
    for o in 0x40..b.len().saturating_sub(8) {
        let (id, seq, len) = (u16_at(b, o), u16_at(b, o + 2), u32_at(b, o + 4) as usize);
        if SHAPE_ITEM_IDS.contains(&id) && seq < 4 && (TITLE_STRIDE..=0x100000).contains(&len) && o + 8 + len < b.len() && !inside(o) {
            parts.push(format!("i{id:x}.{seq}.{len}"));
            items += 1;
            if items == 8 {
                break;
            }
        }
    }
    parts.join("_")
}

/// Longest per-entry block accepted after the 776-byte title entries when the title table is
/// found by its shape (the L10 has 192).
const MAX_EXTRA: usize = 4096;

impl SettingsBlob {
    /// Validate a blob read with `0x9421` / `0x080000A2`.
    pub fn parse(bytes: Vec<u8>) -> Result<Self, Error> {
        if bytes.len() < 0x100 {
            return Err(Error::Format(Reason::Short, "too short".into()));
        }
        if u32_at(&bytes, 0) != SETTINGS_PROP {
            return Err(Error::Format(Reason::NotSettings, "not a 0x080000A2 settings property".into()));
        }
        if u32_at(&bytes, 4) as usize + 8 != bytes.len() || u32_at(&bytes, 8) as usize + 12 != bytes.len() {
            return Err(Error::Format(Reason::Length, "length fields do not match the data size".into()));
        }
        let expected = checksum_for(&bytes);
        let stored = *bytes.last().unwrap();
        if stored != expected {
            return Err(Error::Checksum { stored, expected });
        }
        let model_raw = &bytes[MODEL_OFFSET..MODEL_OFFSET + 16];
        let model: String = model_raw.iter().take_while(|c| **c != 0).map(|c| *c as char).collect();
        if !model.starts_with(MODEL_PREFIX) || model.len() <= MODEL_PREFIX.len() || !model.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') {
            return Err(Error::UnsupportedModel(model));
        }

        // Title table payload: [u32 0x0A][u32 array bytes][entries...]. On the S1II the array is
        // exactly one entry per LUT record; the L10 adds a 192-byte block per entry after the
        // entries, so the count comes from the LUT records.
        // LUT section payload: [u32 0x0C][records of (u32 len + len bytes)...][8 trailing bytes on fw 1.5]
        // Card files saved by DC-S9 (fw 1.4), DC-G9M2 (fw 2.3) and DC-S5M2 (fw 3.2) number both
        // items one higher and start their payloads with 0 instead of 0x0A / 0x0C; the rest is
        // laid out as on the S1II. Their menu selection has its own form, see `S9_MODEL`.
        // Bodies whose items are numbered otherwise (DC-S9 fw 2.0 failed here, 2026-12-14) are
        // found by the items' shape instead, see `items_by_shape`.
        let layout = Self::find_layout(&bytes).map_err(|e| match e {
            Error::Format(reason, detail) => Error::Layout { reason, detail, shape: layout_shape(&bytes) },
            other => other,
        })?;
        let selected_at = if model == S9_MODEL {
            Self::find_selected_s9(&bytes).map(Selection::Single)
        } else {
            Self::find_selected(&bytes).map(Selection::Copies)
        };
        Ok(Self { bytes, layout, model, selected_at })
    }

    /// Where the title table and the LUT records are, checked against each other.
    fn find_layout(bytes: &[u8]) -> Result<Layout, Error> {
        let record_len = 4 + LUT_RECORD_LEN as usize;
        let known = first_item(&bytes, &[(ITEM_LUTS, 0x0C), (ITEM_LUTS + 1, 0)], |p, len| {
            len > 4 + 4 + LUT_RECORD_LEN as usize && u32_at(&bytes, p + 4) == LUT_RECORD_LEN
        })
        .and_then(|l| {
            let t = first_item(&bytes, &[(ITEM_TITLES, 0x0A), (ITEM_TITLES + 1, 0)], |p, len| {
                len >= 8 && {
                    let arr = u32_at(&bytes, p + 4) as usize;
                    arr + 8 <= len && arr >= TITLE_STRIDE && (arr % TITLE_STRIDE == 0 || arr % (TITLE_STRIDE + EXTRA_STRIDE) == 0)
                }
            })?;
            Some((t, l))
        });
        let (t, l, lead) = match known {
            Some((t, l)) => (t, l, 0),
            None => Self::items_by_shape(bytes)?,
        };
        let stride = TITLE_STRIDE + lead;
        let title_bytes = u32_at(&bytes, t + 4) as usize;
        let llen = u32_at(&bytes, l - 4) as usize;
        let record_count = (llen - 4) / record_len;
        let title_count = record_count;
        let shown = (title_bytes == title_count * (stride + EXTRA_STRIDE)).then(|| t + 8 + title_count * stride + EXTRA_SHOWN_AT);
        let writable = shown.is_some() || (lead == 0 && title_bytes == title_count * TITLE_STRIDE);
        let layout = Layout { titles: t + 8 + lead, stride, title_count, records: l + 4, record_count, shown, writable };
        for r in 0..record_count {
            if u32_at(&bytes, layout.records + r * record_len) != LUT_RECORD_LEN {
                return Err(Error::Format(Reason::RecordLength, format!("LUT record {r} has an unexpected length")));
            }
        }
        if title_bytes < title_count * stride {
            return Err(Error::Format(Reason::Count, format!("{} titles but {record_count} LUT records", title_bytes / stride)));
        }
        Ok(layout)
    }

    /// Find the LUT records and the title table by their shape, whatever their item numbers and
    /// first payload words: the one item holding only LUT records of the known length, and the
    /// one item holding a title table with an entry per record, each entry starting with its
    /// own number (0, 1, 2, ...; true of every body read so far) and followed by up to
    /// [`MAX_EXTRA`] bytes of per-entry data. Entries may start with [`LONG_TITLE_LEAD`] more
    /// bytes in front of the number. Returns the payload offsets (titles, LUTs) and that lead.
    fn items_by_shape(b: &[u8]) -> Result<(usize, usize, usize), Error> {
        let record_len = 4 + LUT_RECORD_LEN as usize;
        let luts = items_where(b, |p, len| {
            len > 4 + record_len
                && u32_at(b, p + 4) == LUT_RECORD_LEN
                && matches!((len - 4) % record_len, 0 | 8)
                && (0..(len - 4) / record_len).all(|r| u32_at(b, p + 4 + r * record_len) == LUT_RECORD_LEN)
        });
        let l = match luts.as_slice() {
            [one] => *one,
            [] => return Err(Error::Format(Reason::NoLuts, "no item holds LUT records".into())),
            many => return Err(Error::Format(Reason::LutsAmbiguous, format!("{} items look like LUT records", many.len()))),
        };
        let n = (u32_at(b, l - 4) as usize - 4) / record_len;
        let numbered = |p: usize, lead: usize| {
            let stride = TITLE_STRIDE + lead;
            let arr = u32_at(b, p + 4) as usize;
            arr % n == 0 && (stride..=stride + MAX_EXTRA).contains(&(arr / n)) && (0..n).all(|k| u32_at(b, p + 8 + lead + k * stride) == k as u32)
        };
        let titles: Vec<(usize, usize)> = items_where(b, |p, len| len >= 8 && u32_at(b, p + 4) as usize + 8 <= len)
            .into_iter()
            .flat_map(|p| [0, LONG_TITLE_LEAD].into_iter().filter(move |&lead| numbered(p, lead)).map(move |lead| (p, lead)))
            .collect();
        match titles.as_slice() {
            [(one, lead)] => Ok((*one, l, *lead)),
            [] => Err(Error::Format(Reason::NoTitles, format!("no item holds {n} title entries"))),
            many => Err(Error::Format(Reason::TitlesAmbiguous, format!("{} items look like the title table", many.len()))),
        }
    }

    /// Refuse to change a blob whose title table has a size no tested body uses.
    fn check_writable(&self) -> Result<(), Error> {
        if self.layout.writable {
            Ok(())
        } else {
            Err(Error::Format(Reason::ReadOnly, "this body's LUT Library has a layout the app can read but not yet write".into()))
        }
    }

    /// Whether the app can change this blob (see [`Reason::ReadOnly`]).
    pub fn writable(&self) -> bool {
        self.layout.writable
    }

    /// Read a settings file the camera saved to its card (`AD_LUMIX/CAMSET/CAMSETnn.DAT`). It
    /// holds the same data as a USB read without the 12-byte property header, and its last
    /// byte is the same checksum.
    pub fn from_card_file(file: &[u8]) -> Result<Self, Error> {
        let n = file.len() + 12;
        let mut b = Vec::with_capacity(n);
        b.extend_from_slice(&SETTINGS_PROP.to_le_bytes());
        b.extend_from_slice(&((n - 8) as u32).to_le_bytes());
        b.extend_from_slice(&((n - 12) as u32).to_le_bytes());
        b.extend_from_slice(file);
        Self::parse(b)
    }

    /// The bytes of a card settings file (see [`Self::from_card_file`]).
    pub fn card_file_bytes(&self) -> &[u8] {
        &self.bytes[12..]
    }

    /// Offsets of the first selection byte in the three copies of each selection item, when
    /// both items are present.
    fn find_selected(bytes: &[u8]) -> Option<[[usize; 3]; 2]> {
        let mut at = [[0usize; 3]; 2];
        for (item, copies) in ITEMS_SELECTED.iter().zip(at.iter_mut()) {
            for (seq, slot) in copies.iter_mut().enumerate() {
                let p = find_item_at(bytes, *item, seq as u16, |_, len| len == SELECTED_PAYLOAD).ok()?;
                *slot = p + SELECTED_AT;
            }
        }
        Some(at)
    }

    /// The same for DC-S9 (see [`S9_MODEL`]).
    fn find_selected_s9(bytes: &[u8]) -> Option<[usize; 2]> {
        let mut at = [0usize; 2];
        for (item, slot) in ITEMS_SELECTED.iter().zip(at.iter_mut()) {
            let id = item.to_le_bytes();
            let mut found = (0x40..bytes.len().saturating_sub(20)).filter(|&o| bytes[o..o + 2] == id && bytes[o + 2..o + 6] == S9_SELECTED_HEADER);
            *slot = found.next()? + 6;
            if found.next().is_some() {
                return None;
            }
        }
        // The two items follow each other in every file read so far.
        (at[1] == at[0] + 20).then_some(at)
    }

    /// The style code this body gives V-Log LUTs, which it also leaves on empty entries. It
    /// depends on the body: 49 on DC-S1M2 and DC-L10, 48 on DC-S9, 47 on DC-G9M2, 46 on DC-S5M2.
    fn vlog_code(&self) -> u16 {
        (BUILT_IN_ENTRIES..self.layout.title_count)
            .find(|&k| self.link(k) == EMPTY_LINK)
            .map(|k| u16_at(&self.bytes, self.title_offset(k) + 6))
            .filter(|&code| code != 0)
            .unwrap_or(match self.model.as_str() {
                S9_MODEL => 48,
                "DC-G9M2" => 47,
                "DC-S5M2" => 46,
                _ => 49,
            })
    }

    fn style_code(&self, style: BaseStyle) -> u16 {
        match style {
            BaseStyle::Standard => 0,
            BaseStyle::VLog => self.vlog_code(),
        }
    }

    /// Offset of the bytes in front of title entry `index`, on bodies that have them.
    fn lead_offset(&self, index: usize) -> Option<usize> {
        (self.layout.stride == TITLE_STRIDE + LONG_TITLE_LEAD).then(|| self.title_offset(index) - LONG_TITLE_LEAD)
    }

    pub fn model(&self) -> &str {
        &self.model
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes
    }

    pub fn into_bytes(self) -> Vec<u8> {
        self.bytes
    }

    fn title_offset(&self, index: usize) -> usize {
        self.layout.titles + index * self.layout.stride
    }

    /// Whether the camera menu shows the entry's LUT, on bodies with that switch (L10);
    /// `None` elsewhere.
    pub fn shown(&self, index: usize) -> Option<bool> {
        (index < self.layout.title_count).then(|| self.shown_offset(index)).flatten().map(|o| self.bytes[o] != 0)
    }

    /// Offset of the entry's LUT display switch, on bodies that have one (L10).
    fn shown_offset(&self, index: usize) -> Option<usize> {
        self.layout.shown.map(|o| o + index * EXTRA_STRIDE)
    }

    /// The title's link field: which LUT record (link - 1) the camera renders for it, or
    /// 0xFFFF for an empty entry.
    fn link(&self, index: usize) -> u16 {
        u16_at(&self.bytes, self.title_offset(index) + 4)
    }

    /// Reordering LUTs in the camera's own menu moves names and styles between title entries
    /// but leaves the LUT records where they were, pointing each moved title at its old record
    /// (link != own index). The app stores entry k's LUT in record k - 1.

    /// Used entries whose link is not their own index (moved by the camera, or written that
    /// way). `rearranged` writes them back with their own link.
    pub fn camera_reordered(&self) -> Vec<usize> {
        (1..self.layout.title_count).filter(|&k| self.link(k) != 0xFFFF && self.link(k) as usize != k).collect()
    }

    /// Entries whose record k - 1 another used entry renders: writing a LUT there would
    /// overwrite that other entry's LUT, so it is refused. Deleting stays allowed (it only
    /// empties the title, as the camera's own delete does).
    pub fn shared_records(&self) -> Vec<usize> {
        let count = self.layout.title_count;
        let links: Vec<u16> = (0..count).map(|k| self.link(k)).collect();
        (1..count).filter(|&k| (1..count).any(|j| j != k && links[j] as usize == k)).collect()
    }

    /// Offset of record `index - 1`, where the app stores title `index`'s LUT.
    fn record_offset(&self, index: usize) -> usize {
        assert!(index >= 1 && index - 1 < self.layout.record_count, "entry {index} has no LUT record");
        self.layout.records + (index - 1) * (4 + LUT_RECORD_LEN as usize)
    }

    /// All title entries, including unused ones.
    pub fn entries(&self) -> Vec<LibraryEntry> {
        (0..self.layout.title_count)
            .map(|k| {
                let o = self.title_offset(k);
                let pos = u16_at(&self.bytes, o + 4);
                let units: Vec<u16> = (0..TITLE_NAME_BYTES / 2)
                    .map(|i| u16_at(&self.bytes, o + TITLE_HEADER + 2 * i))
                    .take_while(|u| *u != 0)
                    .collect();
                LibraryEntry {
                    index: k,
                    name: String::from_utf16_lossy(&units),
                    style_code: u16_at(&self.bytes, o + 6),
                    in_use: pos != 0xFFFF,
                }
            })
            .collect()
    }

    /// Entries that can receive a new LUT: unused, and their record not used by another entry.
    pub fn free_slots(&self) -> Vec<usize> {
        let shared = self.shared_records();
        self.entries().into_iter().filter(|e| e.index >= 1 && !e.in_use && !shared.contains(&e.index)).map(|e| e.index).collect()
    }

    /// Offsets where `other` differs from this blob, leaving out state the camera keeps to
    /// itself: the payloads of item `0x2F3` (three 28-byte copies), one mark byte in copies 1 and
    /// 2 of item `0x460`, and the checksum byte.
    ///
    /// The camera changes `0x2F3` when the LUT menu is used and keeps its own value when a
    /// settings file is written, so a restored backup reads back with it unchanged (DC-S1M2
    /// fw 1.5, 2026-12-05). The `0x460` mark goes from 0 to 1 once and was never seen to go back,
    /// so a backup from before that is expected to read back with it at 1 (inferred from captures,
    /// not yet seen in a restore). A body without these items is compared byte for byte, checksum
    /// aside.
    /// Blobs of different length differ everywhere past the shorter one.
    pub fn differences_outside_camera_state(&self, other: &SettingsBlob) -> Vec<usize> {
        let (a, b) = (self.as_bytes(), other.as_bytes());
        let mut skip: Vec<std::ops::Range<usize>> = (0..3u16)
            .filter_map(|seq| find_item_at(a, CAMERA_STATE_ITEM, seq, |_, len| len == CAMERA_STATE_LEN).ok())
            .map(|p| p..p + CAMERA_STATE_LEN)
            .collect();
        skip.extend(
            (1..3u16)
                .filter_map(|seq| find_item_at(a, CAMERA_MARK_ITEM, seq, |_, len| len == CAMERA_MARK_LEN).ok())
                .map(|p| p + CAMERA_MARK_AT..p + CAMERA_MARK_AT + 1),
        );
        skip.push(a.len() - 1..a.len());
        let longest = a.len().max(b.len());
        (0..longest).filter(|&i| a.get(i) != b.get(i) && !skip.iter().any(|r| r.contains(&i))).collect()
    }

    /// Which items the bytes at `offsets` (ascending) belong to, as `(item id, bytes)` in file
    /// order, all copies of an item together. `None` when the items cannot be followed from start
    /// to end (other layouts, such as DC-S9) or a byte lies outside them.
    pub fn items_holding(&self, offsets: &[usize]) -> Option<Vec<(u16, usize)>> {
        let b = &self.bytes;
        let mut out: Vec<(u16, usize)> = Vec::new();
        let mut left = offsets.iter().peekable();
        let mut o = FIRST_ITEM;
        // The length counts the 8-byte header; a few bytes and the checksum follow the last item.
        while o + 8 <= b.len() {
            let (id, len) = (u16_at(b, o), u32_at(b, o + 4) as usize);
            if len < 8 || len > b.len() - o {
                return None;
            }
            while left.next_if(|&&d| (o..o + len).contains(&d)).is_some() {
                match out.iter_mut().find(|(i, _)| *i == id) {
                    Some((_, n)) => *n += 1,
                    None => out.push((id, 1)),
                }
            }
            o += len;
        }
        left.peek().is_none().then_some(out)
    }

    /// The LUT the camera renders for a used entry (the record its link points at).
    pub fn lut(&self, index: usize) -> Option<Lut33> {
        if index == 0 || index >= self.layout.title_count || !self.entries()[index].in_use {
            return None;
        }
        let record = self.link(index) as usize;
        if record == 0 || record - 1 >= self.layout.record_count {
            return None;
        }
        let p = self.record_offset(record) + 8;
        let v = (0..LUT_ENTRIES)
            .map(|i| {
                let q = p + i * 6;
                [u16_at(&self.bytes, q), u16_at(&self.bytes, q + 2), u16_at(&self.bytes, q + 4)]
            })
            .collect();
        Lut33::from_u16(v).ok()
    }

    /// Return a new blob with `lut` stored in Library entry `index` under `name`.
    ///
    /// The entry's link field is set to its own index — the camera does the same, and any
    /// other value makes it render a different record.
    pub fn with_lut(&self, index: usize, name: &str, style: BaseStyle, lut: &Lut33, allow_overwrite: bool) -> Result<SettingsBlob, Error> {
        self.with_luts(&[NewLut { index, name, style, lut }], allow_overwrite)
    }

    /// Store several LUTs in one go (one write to the camera). Each is checked as in
    /// [`Self::with_lut`]; if any one is refused, nothing changes.
    pub fn with_luts(&self, luts: &[NewLut<'_>], allow_overwrite: bool) -> Result<SettingsBlob, Error> {
        self.check_writable()?;
        if luts.is_empty() {
            return Err(Error::Slot("no LUTs to store".into()));
        }
        let entries = self.entries();
        let mut seen = Vec::with_capacity(luts.len());
        for l in luts {
            if l.index == 0 || l.index >= self.layout.title_count {
                return Err(Error::Slot(format!("entry {} is not a user slot (1..={})", l.index, self.layout.title_count - 1)));
            }
            if seen.contains(&l.index) {
                return Err(Error::Slot(format!("entry {} is listed twice", l.index)));
            }
            seen.push(l.index);
            if entries[l.index].in_use && !allow_overwrite {
                return Err(Error::Slot(format!("entry {} already holds a LUT", l.index)));
            }
            if self.shared_records().contains(&l.index) {
                return Err(Error::Reordered(format!("entry {}'s LUT record is used by another entry since a reorder in the camera", l.index)));
            }
            validate_name(l.name)?;
        }
        let mut b = self.bytes.clone();
        let mut allowed = Vec::with_capacity(luts.len() * 2 + 1);
        for l in luts {
            let t = self.title_offset(l.index);
            b[t..t + 4].copy_from_slice(&(l.index as u32).to_le_bytes());
            b[t + 4..t + 6].copy_from_slice(&(l.index as u16).to_le_bytes());
            b[t + 6..t + 8].copy_from_slice(&self.style_code(l.style).to_le_bytes());
            let name_area = t + TITLE_HEADER..t + TITLE_HEADER + TITLE_NAME_BYTES;
            b[name_area.clone()].fill(0);
            for (i, u) in l.name.encode_utf16().enumerate() {
                b[name_area.start + 2 * i..name_area.start + 2 * i + 2].copy_from_slice(&u.to_le_bytes());
            }
            let r = self.record_offset(l.index);
            b[r + 4..r + 6].copy_from_slice(&(GRID as u16).to_le_bytes());
            b[r + 6..r + 8].copy_from_slice(&self.style_code(l.style).to_le_bytes());
            for (i, px) in l.lut.values().iter().enumerate() {
                let q = r + 8 + i * 6;
                for c in 0..3 {
                    b[q + 2 * c..q + 2 * c + 2].copy_from_slice(&px[c].to_le_bytes());
                }
            }
            debug_assert_eq!(&b[r + 8 + LUT_DATA_BYTES..r + 8 + LUT_DATA_BYTES + 2], &[0, 0]);
            // Bodies with leading bytes also mark the entry as used there.
            if let Some(lead) = self.lead_offset(l.index) {
                b[lead] = LEAD_USED;
                allowed.push(lead..lead + 1);
            }
            // A new LUT is shown in the camera menu, as when the camera loads one from a card.
            if let Some(o) = self.shown_offset(l.index) {
                b[o] = 1;
                allowed.push(o..o + 1);
            }
            allowed.push(t..t + TITLE_STRIDE);
            allowed.push(r..r + 4 + LUT_RECORD_LEN as usize);
        }
        let last = b.len() - 1;
        b[last] = checksum_for(&b);
        allowed.push(last..last + 1);

        // Guard: nothing outside the chosen title entries, their records and the checksum may change.
        if let Some((i, _)) = b
            .iter()
            .zip(&self.bytes)
            .enumerate()
            .find(|(i, (x, y))| x != y && !allowed.iter().any(|a| a.contains(i)))
        {
            return Err(Error::Guard(format!("byte {i:#x} would change outside the target slots")));
        }
        SettingsBlob::parse(b)
    }

    /// Check that each listed entry still holds what the caller last saw: `None` = empty,
    /// `Some(name)` = in use under that name. Guards against writing over a slot that changed
    /// on the camera after the list was read.
    pub fn check_expected(&self, expected: &[(usize, Option<&str>)]) -> Result<(), Error> {
        let entries = self.entries();
        for &(index, want) in expected {
            let Some(entry) = entries.get(index) else {
                return Err(Error::Slot(format!("entry {index} does not exist")));
            };
            let have = entry.in_use.then_some(entry.name.as_str());
            if have != want {
                return Err(Error::Changed(format!("entry {index} is now {} (expected {})", show(have), show(want))));
            }
        }
        Ok(())
    }

    /// Library entries selected in the camera menu (photo and video modes), sorted. Empty when
    /// no mode uses a LUT; `None` when the selection can't be read for this layout (an item is
    /// missing, its three copies disagree, or a value is neither an entry nor "no LUT").
    pub fn selected_entries(&self) -> Option<Vec<usize>> {
        let at = match self.selected_at? {
            Selection::Copies(at) => at,
            Selection::Single(at) => return self.selected_entries_s9(at),
        };
        let none = self.layout.title_count + 1;
        let mut selected = Vec::new();
        for copies in at {
            let first = &self.bytes[copies[0]..copies[0] + SELECTED_BYTES];
            if copies.iter().any(|&o| &self.bytes[o..o + SELECTED_BYTES] != first) {
                return None;
            }
            for (i, &v) in first.iter().enumerate() {
                match v as usize {
                    v if v == none => {}
                    v if (1..=self.layout.title_count).contains(&v) => selected.push(v - 1),
                    // Byte 4 is known; the bytes after it only ever held "no LUT", so an
                    // unknown value there is ignored rather than blocking deletes.
                    _ if i == 0 => return None,
                    _ => {}
                }
            }
        }
        selected.sort_unstable();
        selected.dedup();
        Some(selected)
    }

    fn selected_entries_s9(&self, at: [usize; 2]) -> Option<Vec<usize>> {
        let none = self.layout.title_count;
        let mut selected = Vec::new();
        for o in at {
            for &v in &self.bytes[o..o + S9_SELECTED_BYTES] {
                match v as usize {
                    v if v == none => {}
                    v if v < none => selected.push(v),
                    _ => return None,
                }
            }
        }
        selected.sort_unstable();
        selected.dedup();
        Some(selected)
    }

    /// Return a new blob with Library entry `index` emptied, the way the camera's own delete
    /// does it: only the title entry changes (link 0xFFFF, V-Log style, no name); the LUT
    /// record is left as it is and is ignored while the entry is empty.
    pub fn without_lut(&self, index: usize) -> Result<SettingsBlob, Error> {
        self.without_luts(&[index])
    }

    /// Empty several entries in one go (one write to the camera). Each entry is checked as in
    /// [`Self::without_lut`]; if any one is refused, nothing changes.
    pub fn without_luts(&self, indices: &[usize]) -> Result<SettingsBlob, Error> {
        self.check_writable()?;
        if indices.is_empty() {
            return Err(Error::Slot("no entries to delete".into()));
        }
        let mut unique = indices.to_vec();
        unique.sort_unstable();
        unique.dedup();
        if unique.len() != indices.len() {
            return Err(Error::Slot("an entry is listed twice".into()));
        }
        let entries = self.entries();
        // The camera changes its selection when the selected LUT is deleted, by a rule not yet
        // known, so a LUT selected in any mode is never deleted, and nothing is when the
        // selection can't be read.
        let Some(selected) = self.selected_entries() else {
            return Err(Error::Slot("the LUT selected in the camera can't be read on this body, so deleting is not supported yet".into()));
        };
        for &index in &unique {
            if index == 0 || index >= self.layout.title_count {
                return Err(Error::Slot(format!("entry {index} is not a user slot (1..={})", self.layout.title_count - 1)));
            }
            if !entries[index].in_use {
                return Err(Error::Slot(format!("entry {index} is already empty")));
            }
            if selected.contains(&index) {
                return Err(Error::Slot(format!("entry {index} is selected in the camera; choose another LUT there first")));
            }
        }
        let mut b = self.bytes.clone();
        for &index in &unique {
            let t = self.title_offset(index);
            b[t..t + 4].copy_from_slice(&(index as u32).to_le_bytes());
            b[t + 4..t + 6].copy_from_slice(&EMPTY_LINK.to_le_bytes());
            b[t + 6..t + 8].copy_from_slice(&self.vlog_code().to_le_bytes());
            b[t + TITLE_HEADER..t + TITLE_HEADER + TITLE_NAME_BYTES].fill(0);
            if let Some(lead) = self.lead_offset(index) {
                b[lead..lead + LONG_TITLE_LEAD].fill(0);
            }
        }
        let last = b.len() - 1;
        b[last] = checksum_for(&b);

        let titles: Vec<_> = unique.iter().map(|&i| self.title_offset(i)).map(|t| t + TITLE_STRIDE - self.layout.stride..t + TITLE_STRIDE).collect();
        if let Some((i, _)) = b
            .iter()
            .zip(&self.bytes)
            .enumerate()
            .find(|(i, (x, y))| x != y && *i != last && !titles.iter().any(|a| a.contains(i)))
        {
            return Err(Error::Guard(format!("byte {i:#x} would change outside the target slots")));
        }
        SettingsBlob::parse(b)
    }

    /// Move LUTs between Library entries in one go (one write to the camera).
    ///
    /// `order` has one item per entry: `order[k]` is the entry whose LUT ends up in entry `k`
    /// (`None` = entry `k` ends up empty). Every LUT in use must appear exactly once. A moved
    /// LUT takes its name, base style and LUT record with it; the title's link is set to its
    /// new index, as the camera requires. Entries 0 and 1 and every entry selected in the
    /// camera stay where they are (the camera refers to selections by entry number), and
    /// nothing moves when the selection can't be read.
    ///
    /// Entries the camera's own menu reordered (link != own index) are written back the app's
    /// way in the same go: every used entry k ends up with link k and its LUT in record k - 1,
    /// copied from the record its old link pointed at. All copies read the blob as it was, so
    /// records that swap places don't overwrite each other.
    pub fn rearranged(&self, order: &[Option<usize>]) -> Result<SettingsBlob, Error> {
        self.check_writable()?;
        let count = self.layout.title_count;
        if order.len() != count {
            return Err(Error::Slot(format!("the new order lists {} entries, the camera has {count}", order.len())));
        }
        let entries = self.entries();
        let Some(selected) = self.selected_entries() else {
            return Err(Error::Slot("the LUT selected in the camera can't be read on this body, so moving is not supported yet".into()));
        };
        let mut used = vec![false; count];
        for (k, source) in order.iter().enumerate() {
            match *source {
                Some(s) if s >= count => return Err(Error::Slot(format!("entry {k}: entry {s} does not exist"))),
                Some(s) if !entries[s].in_use => return Err(Error::Slot(format!("entry {k}: entry {s} is empty"))),
                Some(s) if used[s] => return Err(Error::Slot(format!("entry {s} is placed twice"))),
                Some(s) => used[s] = true,
                None => {}
            }
            let fixed = k < BUILT_IN_ENTRIES || selected.contains(&k);
            if fixed && *source != entries[k].in_use.then_some(k) {
                return Err(Error::Slot(format!("entry {k} is built in or selected in the camera, so it stays as it is")));
            }
        }
        if let Some(lost) = entries.iter().find(|e| e.in_use && !used[e.index]) {
            return Err(Error::Slot(format!("entry {} ({:?}) is missing from the new order", lost.index, lost.name)));
        }
        // Moved entries, plus used ones the camera reordered (rewritten in place with their own link).
        let moved: Vec<usize> = (BUILT_IN_ENTRIES..count)
            .filter(|&k| order[k] != entries[k].in_use.then_some(k) || (entries[k].in_use && self.link(k) as usize != k))
            .collect();
        if moved.is_empty() {
            return Err(Error::Slot("nothing to move".into()));
        }
        for k in 0..BUILT_IN_ENTRIES {
            let link = self.link(k) as usize;
            if entries[k].in_use && link != k && moved.contains(&link) {
                return Err(Error::Reordered(format!("built-in entry {k} shows record {link}, which the new order would overwrite")));
            }
        }
        for &k in &moved {
            if let Some(s) = order[k] {
                let link = self.link(s) as usize;
                if link == 0 || link - 1 >= self.layout.record_count {
                    return Err(Error::Reordered(format!("entry {s} points at LUT record {link}, which does not exist")));
                }
            }
        }

        let record_len = 4 + LUT_RECORD_LEN as usize;
        let mut b = self.bytes.clone();
        let mut allowed = Vec::with_capacity(moved.len() * 2 + 1);
        // Entries that lose their LUT take over the 192-byte blocks of the ones that were empty.
        let mut spare = moved.iter().copied().filter(|&k| !entries[k].in_use);
        for &k in &moved {
            let t = self.title_offset(k);
            b[t..t + 4].copy_from_slice(&(k as u32).to_le_bytes());
            match order[k] {
                Some(s) => {
                    let from = self.title_offset(s);
                    b[t + 4..t + 6].copy_from_slice(&(k as u16).to_le_bytes());
                    b[t + 6..t + TITLE_HEADER + TITLE_NAME_BYTES].copy_from_slice(&self.bytes[from + 6..from + TITLE_HEADER + TITLE_NAME_BYTES]);
                    let (r, src) = (self.record_offset(k), self.record_offset(self.link(s) as usize));
                    b[r..r + record_len].copy_from_slice(&self.bytes[src..src + record_len]);
                    allowed.push(r..r + record_len);
                    if let (Some(to), Some(from)) = (self.lead_offset(k), self.lead_offset(s)) {
                        b[to..to + LONG_TITLE_LEAD].copy_from_slice(&self.bytes[from..from + LONG_TITLE_LEAD]);
                        allowed.push(to..to + LONG_TITLE_LEAD);
                        self.move_block(&mut b, &mut allowed, s, k);
                    } else if let (Some(to), Some(from)) = (self.shown_offset(k), self.shown_offset(s)) {
                        b[to] = self.bytes[from];
                        allowed.push(to..to + 1);
                    }
                }
                // Emptied the way the camera's own delete does it; the record is left as it is.
                None => {
                    b[t + 4..t + 6].copy_from_slice(&EMPTY_LINK.to_le_bytes());
                    b[t + 6..t + 8].copy_from_slice(&self.vlog_code().to_le_bytes());
                    b[t + TITLE_HEADER..t + TITLE_HEADER + TITLE_NAME_BYTES].fill(0);
                    if let Some(lead) = self.lead_offset(k) {
                        b[lead..lead + LONG_TITLE_LEAD].fill(0);
                        allowed.push(lead..lead + LONG_TITLE_LEAD);
                        if let Some(empty) = spare.next() {
                            self.move_block(&mut b, &mut allowed, empty, k);
                        }
                    }
                }
            }
            allowed.push(t..t + TITLE_STRIDE);
        }
        let last = b.len() - 1;
        b[last] = checksum_for(&b);
        allowed.push(last..last + 1);

        // Guard: nothing outside the moved entries' titles, their blocks, their records and the
        // checksum.
        if let Some((i, _)) = b
            .iter()
            .zip(&self.bytes)
            .enumerate()
            .find(|(i, (x, y))| x != y && !allowed.iter().any(|a| a.contains(i)))
        {
            return Err(Error::Guard(format!("byte {i:#x} would change outside the moved slots")));
        }
        SettingsBlob::parse(b)
    }

    /// Copy entry `from`'s 192-byte block, which holds the settings the camera keeps per LUT, to
    /// entry `to`.
    fn move_block(&self, b: &mut [u8], allowed: &mut Vec<std::ops::Range<usize>>, from: usize, to: usize) {
        if let (Some(from), Some(to)) = (self.shown_offset(from), self.shown_offset(to)) {
            let (from, to) = (from - EXTRA_SHOWN_AT, to - EXTRA_SHOWN_AT);
            b[to..to + EXTRA_STRIDE].copy_from_slice(&self.bytes[from..from + EXTRA_STRIDE]);
            allowed.push(to..to + EXTRA_STRIDE);
        }
    }
}

fn show(entry: Option<&str>) -> String {
    entry.map_or_else(|| "empty".to_string(), |n| format!("{n:?}"))
}

/// Titles are stored as UTF-16; keep to printable ASCII so they also survive card file names.
pub fn validate_name(name: &str) -> Result<(), Error> {
    if name.is_empty() {
        return Err(Error::InvalidName("empty".into()));
    }
    if name.chars().count() > MAX_NAME_CHARS {
        return Err(Error::InvalidName(format!("longer than {MAX_NAME_CHARS} characters")));
    }
    if let Some(c) = name.chars().find(|c| !(' '..='~').contains(c)) {
        return Err(Error::InvalidName(format!("character {c:?} is not printable ASCII")));
    }
    Ok(())
}
