//! What a DNG says about its picture besides the pixels: where they are, which way is up, the
//! embedded previews, how bright it is meant to be and the corrections stored as opcodes. The
//! pixels themselves come from the decoder (`raw.rs`). Tags as in Adobe's DNG specification 1.7.

use std::io::{Read, Seek, SeekFrom};

const MAX_VALUE: u64 = 16 * 1024 * 1024;
const MAX_PIXELS: usize = 250_000_000;
/// Larger pictures made by Lightroom's Super Resolution would need gigabytes of memory; for
/// those the sensor picture is developed.
const MAX_ENHANCED: usize = 110_000_000;
/// Even a compressed empty picture has some data.
const MOST_PER_BYTE: usize = 2000;
/// What the decoder needs to know, from the main directory and from the sensor picture's.
const MAIN_TAGS: &[u16] = &[0x010f, 0x0110, 0x0112, 0xc612, 0xc614, 0xc621, 0xc622, 0xc628, 0xc629, 0xc65a, 0xc65b];
const PICTURE_TAGS: &[u16] = &[
    0x00fe, 0x0100, 0x0101, 0x0102, 0x0103, 0x0106, 0x0111, 0x0115, 0x0116, 0x0117, 0x011c, 0x013d, 0x0142, 0x0143, 0x0144, 0x0145, 0x0153, 0x828d, 0x828e,
    0xc616, 0xc617, 0xc618, 0xc619, 0xc61a, 0xc61d, 0xc61f, 0xc620, 0xc68d, 0xc71e, 0xc71f, 0xcd43,
];

struct Reader<R> {
    from: R,
    little: bool,
    len: u64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Field {
    tag: u16,
    kind: u16,
    count: u32,
    value: [u8; 4],
}

type Ifd = Vec<Field>;

impl<R: Read + Seek> Reader<R> {
    fn bytes(&mut self, at: u64, len: u64) -> Option<Vec<u8>> {
        if len > MAX_VALUE || at.checked_add(len)? > self.len {
            return None;
        }
        let mut out = vec![0; len as usize];
        self.from.seek(SeekFrom::Start(at)).ok()?;
        self.from.read_exact(&mut out).ok()?;
        Some(out)
    }

    fn u16(&self, b: &[u8]) -> u16 {
        let b = [b[0], b[1]];
        if self.little { u16::from_le_bytes(b) } else { u16::from_be_bytes(b) }
    }

    fn u32(&self, b: &[u8]) -> u32 {
        let b = [b[0], b[1], b[2], b[3]];
        if self.little { u32::from_le_bytes(b) } else { u32::from_be_bytes(b) }
    }

    /// The fields of the directory at `at` and where the next one is (0: none).
    fn ifd(&mut self, at: u64) -> Option<(Ifd, u64)> {
        let count = self.bytes(at, 2).map(|b| self.u16(&b)).filter(|n| (1..=1000).contains(n))? as u64;
        let table = self.bytes(at + 2, count * 12)?;
        let fields = table.chunks_exact(12).map(|e| Field { tag: self.u16(e), kind: self.u16(&e[2..]), count: self.u32(&e[4..]), value: [e[8], e[9], e[10], e[11]] }).collect();
        // Some writers leave out the last link.
        let next = self.bytes(at + 2 + count * 12, 4).map_or(0, |b| self.u32(&b) as u64);
        Some((fields, next))
    }

    fn raw(&mut self, ifd: &Ifd, tag: u16) -> Option<(u16, Vec<u8>)> {
        let f = *ifd.iter().find(|f| f.tag == tag)?;
        let size = match f.kind {
            1 | 2 | 6 | 7 => 1,
            3 | 8 => 2,
            4 | 9 | 11 | 13 => 4,
            5 | 10 | 12 => 8,
            _ => return None,
        };
        let len = size * f.count as u64;
        let bytes = if len <= 4 { f.value[..len as usize].to_vec() } else { self.bytes(self.u32(&f.value) as u64, len)? };
        Some((f.kind, bytes))
    }

    fn numbers(&mut self, ifd: &Ifd, tag: u16) -> Option<Vec<f64>> {
        let (kind, b) = self.raw(ifd, tag)?;
        let int = |b: &[u8]| self.u32(b);
        Some(match kind {
            1 | 7 => b.iter().map(|&v| v as f64).collect(),
            3 => b.chunks_exact(2).map(|c| self.u16(c) as f64).collect(),
            4 | 13 => b.chunks_exact(4).map(|c| int(c) as f64).collect(),
            9 => b.chunks_exact(4).map(|c| int(c) as i32 as f64).collect(),
            5 => b.chunks_exact(8).map(|c| int(c) as f64 / int(&c[4..]) as f64).collect(),
            10 => b.chunks_exact(8).map(|c| int(c) as i32 as f64 / int(&c[4..]) as i32 as f64).collect(),
            11 => b.chunks_exact(4).map(|c| f32::from_bits(int(c)) as f64).collect(),
            _ => return None,
        })
    }

    fn int(&mut self, ifd: &Ifd, tag: u16) -> Option<usize> {
        self.numbers(ifd, tag)?.first().map(|&v| v as usize)
    }

    /// Where the strips or tiles are, when they fit the picture and the file.
    fn parts(&mut self, ifd: &Ifd, width: usize, height: usize, planes: usize) -> Option<Vec<(u64, u64)>> {
        let tiled = ifd.iter().any(|f| f.tag == 0x0144);
        let (at, len, w, h) = if tiled {
            (0x0144, 0x0145, self.int(ifd, 0x0142)?, self.int(ifd, 0x0143)?)
        } else {
            (0x0111, 0x0117, width, self.int(ifd, 0x0116).unwrap_or(height).min(height))
        };
        if w == 0 || h == 0 || w > 65_535 || h > 65_535 || width.next_multiple_of(w) * height.next_multiple_of(h) > MAX_PIXELS {
            return None;
        }
        let (at, len) = (self.numbers(ifd, at)?, self.numbers(ifd, len)?);
        if at.len() != len.len() || at.len() != width.div_ceil(w) * height.div_ceil(h) * planes {
            return None;
        }
        let parts: Vec<_> = at.iter().zip(&len).map(|(&a, &l)| (a as u64, l as u64)).collect();
        parts.iter().all(|&(a, l)| a + l <= self.len).then_some(parts)
    }
}

/// A picture inside the file that is ready to be shown.
#[derive(Debug, Clone, PartialEq)]
pub struct Picture {
    pub width: usize,
    pub height: usize,
    /// A JPG; otherwise plain 8-bit RGB.
    pub jpeg: bool,
    pub at: u64,
    pub len: u64,
}

/// `WarpRectilinear`: a point at radius `r` of the corrected picture comes from
/// `r·(k0 + k1·r² + k2·r⁴ + k3·r⁶)` around `center`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Warp {
    pub k: [f64; 4],
    /// Fractions of the active area.
    pub center: (f64, f64),
}

/// The samples an opcode changes: top, left, bottom, right, first plane, planes, row and column step.
#[derive(Debug, Clone, PartialEq)]
pub struct Reach([usize; 8]);

impl Reach {
    fn has(&self, x: usize, y: usize, plane: usize) -> bool {
        let [top, left, bottom, right, first, planes, down, across] = self.0;
        (top..bottom).contains(&y) && (left..right).contains(&x) && (first..first.saturating_add(planes)).contains(&plane) && (y - top) % down == 0 && (x - left) % across == 0
    }
}

/// Changes to the sensor values themselves (`OpcodeList2`), on 0…1.
#[derive(Debug, Clone, PartialEq)]
pub enum Change {
    Table(Reach, Vec<u16>),
    Polynomial(Reach, Vec<f64>),
    /// Points down and across, spacing and origin (both down, across), planes, gains.
    Gain { reach: Reach, points: (usize, usize), spacing: (f64, f64), origin: (f64, f64), planes: usize, gains: Vec<f32> },
}

impl Change {
    /// `x`, `y` count from the active area, which is `size` (width, height) large.
    pub fn apply(&self, value: f32, x: usize, y: usize, plane: usize, size: (usize, usize)) -> f32 {
        match self {
            Change::Table(reach, table) if reach.has(x, y, plane) => table[((value.clamp(0.0, 1.0) * 65535.0 + 0.5) as usize).min(table.len() - 1)] as f32 / 65535.0,
            Change::Polynomial(reach, k) if reach.has(x, y, plane) => k.iter().rev().fold(0.0, |sum, k| sum * value as f64 + k).clamp(0.0, 1.0) as f32,
            Change::Gain { reach, points, spacing, origin, planes, gains } if reach.has(x, y, plane) => {
                let place = |at: usize, of: usize, origin: f64, spacing: f64, points: usize| {
                    let v = if spacing > 0.0 { ((at as f64 + 0.5) / of as f64 - origin) / spacing } else { 0.0 }.clamp(0.0, (points - 1) as f64);
                    (v as usize, (v as usize + 1).min(points - 1), v.fract() as f32)
                };
                let (ya, yb, fy) = place(y, size.1, origin.0, spacing.0, points.0);
                let (xa, xb, fx) = place(x, size.0, origin.1, spacing.1, points.1);
                let plane = (plane - reach.0[4]).min(planes - 1);
                let gain = |y: usize, x: usize| gains[(y * points.1 + x) * planes + plane];
                let row = |y: usize| gain(y, xa) + (gain(y, xb) - gain(y, xa)) * fx;
                value * (row(ya) + (row(yb) - row(ya)) * fy)
            }
            _ => value,
        }
    }
}

/// Opcode lists are big-endian whatever the file is.
struct Words<'a>(&'a [u8]);

impl Words<'_> {
    fn take<const N: usize>(&mut self) -> Option<[u8; N]> {
        let (head, rest) = self.0.split_first_chunk::<N>()?;
        self.0 = rest;
        Some(*head)
    }
    fn int(&mut self) -> Option<usize> {
        self.take().map(|b| u32::from_be_bytes(b) as usize)
    }
    fn real(&mut self) -> Option<f64> {
        self.take().map(f64::from_be_bytes).filter(|v| v.is_finite())
    }
    fn reach(&mut self) -> Option<Reach> {
        let mut r = [0; 8];
        for v in &mut r {
            *v = self.int()?;
        }
        (r[6] > 0 && r[7] > 0).then_some(Reach(r))
    }
}

/// (number, content) of each opcode.
fn opcodes(list: &[u8]) -> Vec<(usize, &[u8])> {
    let mut words = Words(list);
    let mut out = Vec::new();
    for _ in 0..words.int().unwrap_or(0).min(64) {
        let (Some(id), Some(_version), Some(_flags), Some(len)) = (words.int(), words.int(), words.int(), words.int()) else { break };
        let Some((body, rest)) = words.0.split_at_checked(len) else { break };
        out.push((id, body));
        words.0 = rest;
    }
    out
}

fn change(id: usize, body: &[u8]) -> Option<Change> {
    let mut w = Words(body);
    match id {
        7 => {
            let (reach, n) = (w.reach()?, w.int()?);
            let table: Vec<u16> = w.0.chunks_exact(2).take(n).map(|b| u16::from_be_bytes([b[0], b[1]])).collect();
            (n > 0 && table.len() == n).then_some(Change::Table(reach, table))
        }
        8 => {
            let (reach, degree) = (w.reach()?, w.int()?);
            let k = (0..=degree.min(8)).map(|_| w.real()).collect::<Option<Vec<_>>>()?;
            (degree <= 8).then_some(Change::Polynomial(reach, k))
        }
        9 => {
            let reach = w.reach()?;
            let points = (w.int()?, w.int()?);
            let (spacing, origin) = ((w.real()?, w.real()?), (w.real()?, w.real()?));
            let planes = w.int()?;
            let gains: Vec<f32> = w.0.chunks_exact(4).map(|b| f32::from_be_bytes([b[0], b[1], b[2], b[3]])).collect();
            let n = points.0.checked_mul(points.1)?.checked_mul(planes)?;
            (n > 0 && gains.len() >= n && gains.iter().all(|g| g.is_finite() && *g >= 0.0)).then_some(Change::Gain { reach, points, spacing, origin, planes, gains })
        }
        _ => None,
    }
}

/// The value of a Panasonic RW2 tag that Adobe keeps in `DNGPrivateData`: blocks of a name and
/// a length, the one called "Pano" with the tags one after the other. Their heads are
/// big-endian, the values as the camera wrote them.
fn panasonic(private: &[u8], tag: u16) -> Option<Vec<u8>> {
    let mut words = Words(private.strip_prefix(b"Adobe\0")?);
    let block = loop {
        let (name, len) = (words.take::<4>()?, words.int()?);
        let (block, rest) = words.0.split_at_checked(len)?;
        if &name == b"Pano" {
            break block;
        }
        words.0 = rest.get(len % 2..)?;
    };
    let mut words = Words(block.strip_prefix(b"II")?);
    for _ in 0..u16::from_be_bytes(words.take()?) {
        let (at, kind, count) = (u16::from_be_bytes(words.take()?), u16::from_be_bytes(words.take()?), words.int()?);
        let size = match kind {
            1 | 2 | 6 | 7 => 1,
            3 | 8 => 2,
            4 | 9 | 11 => 4,
            5 | 10 | 12 => 8,
            _ => return None,
        };
        let len = count.checked_mul(size)?;
        let (value, rest) = words.0.split_at_checked(len)?;
        if at == tag {
            return Some(value.to_vec());
        }
        words.0 = rest;
    }
    None
}

fn warp(body: &[u8]) -> Option<Warp> {
    let mut w = Words(body);
    let planes = w.int().filter(|n| (1..=4).contains(n))?;
    let all = (0..planes * 6).map(|_| w.real()).collect::<Option<Vec<_>>>()?;
    let center = (w.real()?, w.real()?);
    // Green stands for all three colours.
    let at = if planes >= 3 { 6 } else { 0 };
    let k = [all[at], all[at + 1], all[at + 2], all[at + 3]];
    let sane = [0.25, 0.5, 0.75, 1.0].iter().all(|r2| (0.5..2.0).contains(&(k[0] + r2 * (k[1] + r2 * (k[2] + r2 * k[3])))));
    let inside = (0.0..=1.0).contains(&center.0) && (0.0..=1.0).contains(&center.1);
    (sane && inside && k != [1.0, 0.0, 0.0, 0.0]).then_some(Warp { k, center })
}

#[derive(Debug, Clone, PartialEq)]
pub struct Dng {
    pub width: usize,
    pub height: usize,
    /// Values per pixel: 1 behind a colour filter, 3 when the colours are already put together.
    pub planes: usize,
    /// Left, top, width and height of the part that got light.
    pub active: (usize, usize, usize, usize),
    /// The same for the crop, where the picture itself does not say it: that of one Lightroom
    /// enhanced stands with the sensor picture.
    pub crop: Option<(usize, usize, usize, usize)>,
    /// Strips or tiles of the sensor picture: position and length.
    pub parts: Vec<(u64, u64)>,
    pub orientation: u16,
    /// `BaselineExposure`, EV.
    pub exposure: f32,
    pub warp: Option<Warp>,
    /// The distortion values of a LUMIX camera, as in its RW2 (tag 0x0119).
    pub lumix_lens: Option<Vec<u8>>,
    pub changes: Vec<Change>,
    pub pictures: Vec<Picture>,
    little: bool,
    /// The checked fields for `simplify`.
    fields: Vec<Field>,
}

impl Dng {
    /// None for anything that is not a DNG or whose sizes cannot be true: the decoder takes them
    /// as they are, so a broken header could make it reserve many gigabytes.
    pub fn read(mut from: impl Read + Seek) -> Option<Dng> {
        let len = from.seek(SeekFrom::End(0)).ok()?;
        let mut head = [0; 8];
        from.seek(SeekFrom::Start(0)).ok()?;
        from.read_exact(&mut head).ok()?;
        let little = match &head[..4] {
            b"II*\0" => true,
            b"MM\0*" => false,
            _ => return None,
        };
        let mut r = Reader { from, little, len };
        let (main, mut next) = r.ifd(r.u32(&head[4..]) as u64)?;
        main.iter().find(|f| f.tag == 0xc612)?;
        let mut all = vec![main.clone()];
        for _ in 0..8 {
            let Some((ifd, after)) = (next > 0).then(|| r.ifd(next)).flatten() else { break };
            all.push(ifd);
            next = after;
        }
        for i in 0..all.len() {
            for at in r.numbers(&all[i].clone(), 0x014a).unwrap_or_default().into_iter().take(16) {
                all.push(r.ifd(at as u64)?.0);
            }
        }
        // The sensor picture, and the one Lightroom made of it with Enhance (noise removed, or
        // more detail). That one comes first: it is what such a file was saved for.
        let (mut found, mut enhanced) = (None, None);
        let mut pictures = Vec::new();
        for ifd in &all {
            let (Some(width), Some(height), Some(compression)) = (r.int(ifd, 0x0100), r.int(ifd, 0x0101), r.int(ifd, 0x0103)) else { continue };
            let planes = r.int(ifd, 0x0115).unwrap_or(1);
            let use_as = r.int(ifd, 0x00fe).unwrap_or(0);
            if use_as == 16 && (width.saturating_mul(height) > MAX_ENHANCED || planes != 3 || r.int(ifd, 0x0153).unwrap_or(1) != 1) {
                continue;
            }
            if !(1..=65_000).contains(&width) || !(1..=65_000).contains(&height) || width * height > MAX_PIXELS || !(1..=4).contains(&planes) {
                return None;
            }
            // 1 chunky, 2 one plane after the other.
            let separate = r.int(ifd, 0x011c) == Some(2);
            let reduced = use_as & 1 == 1;
            let parts = r.parts(ifd, width, height, if separate { planes } else { 1 });
            if !reduced {
                if matches!(compression, 1 | 7 | 8 | 0x884c | 52546) {
                    if use_as == 16 && enhanced.is_none() {
                        enhanced = parts.map(|parts| (ifd.clone(), width, height, planes, parts));
                    } else if use_as != 16 && found.is_none() {
                        found = Some((ifd.clone(), width, height, planes, parts?));
                    }
                }
                continue;
            }
            let bits = r.numbers(ifd, 0x0102).unwrap_or_default();
            let kind = r.int(ifd, 0x0106);
            let Some([(at, len)]) = parts.as_deref() else { continue };
            let jpeg = compression == 7 && matches!(kind, Some(1 | 6)) && bits.iter().all(|&b| b == 8.0);
            let plain = compression == 1 && kind == Some(2) && planes == 3 && bits.iter().all(|&b| b == 8.0) && *len == (width * height * 3) as u64;
            if jpeg || plain {
                pictures.push(Picture { width, height, jpeg, at: *at, len: *len });
            }
        }
        let sensor = found.as_ref().map(|f| (f.0.clone(), f.1, f.2));
        let from_lightroom = enhanced.is_some();
        let (raw, width, height, planes, parts) = enhanced.or(found)?;
        let mut active_of = |ifd: &Ifd, width: usize, height: usize| match r.numbers(ifd, 0xc68d).as_deref() {
            Some(&[top, left, bottom, right]) if top < bottom && left < right && bottom <= height as f64 && right <= width as f64 => (left as usize, top as usize, (right - left) as usize, (bottom - top) as usize),
            _ => (0, 0, width, height),
        };
        let mut active = active_of(&raw, width, height);
        let mut crop = None;
        if let Some((ifd, w, h)) = sensor.filter(|_| from_lightroom) {
            // Super Resolution doubles the sides.
            let (across, down) = (width as f64 / w as f64, height as f64 / h as f64);
            let same_shape = (across - down).abs() < 0.01;
            let place = |(x, y, w, h): (usize, usize, usize, usize)| {
                let [x, w] = [x, w].map(|v| (v as f64 * across).round() as usize);
                let [y, h] = [y, h].map(|v| (v as f64 * down).round() as usize);
                (x, y, w, h)
            };
            let has = |tag| raw.iter().any(|f| f.tag == tag);
            if same_shape && !has(0xc68d) {
                let sensor_active = active_of(&ifd, w, h);
                active = place(sensor_active);
                if !has(0xc620) {
                    if let (Some(&[x, y]), Some(&[cw, ch])) = (r.numbers(&ifd, 0xc61f).as_deref(), r.numbers(&ifd, 0xc620).as_deref()) {
                        let (left, top, aw, ah) = sensor_active;
                        if x >= 0.0 && y >= 0.0 && cw >= 1.0 && ch >= 1.0 && x + cw <= aw as f64 && y + ch <= ah as f64 {
                            crop = Some(place((left + x as usize, top + y as usize, cw as usize, ch as usize)));
                        }
                    }
                }
            }
        }
        if width * height > parts.iter().map(|p| p.1 as usize).sum::<usize>().saturating_mul(MOST_PER_BYTE) || len > u32::MAX as u64 - 4096 {
            return None;
        }
        let mut fields = Vec::new();
        for (ifd, tags) in [(&raw, PICTURE_TAGS), (&main, MAIN_TAGS)] {
            for &tag in tags {
                if let Some(f) = ifd.iter().find(|f| f.tag == tag).copied().filter(|f| f.count > 0) {
                    if r.raw(ifd, tag).is_some() {
                        fields.push(f);
                    }
                }
            }
        }
        fields.sort_by_key(|f| f.tag);
        let mut list = |ifd: &Ifd, tag| r.raw(ifd, tag).map(|v| v.1).unwrap_or_default();
        let (second, third) = (list(&raw, 0xc741), list(&raw, 0xc74e));
        Some(Dng {
            width,
            height,
            planes,
            active,
            crop,
            parts,
            orientation: r.int(&main, 0x0112).filter(|v| (1..=8).contains(v)).unwrap_or(1) as u16,
            exposure: r.numbers(&main, 0xc62a).and_then(|v| v.first().copied()).filter(|v| v.is_finite()).map_or(0.0, |v| v.clamp(-5.0, 5.0) as f32),
            warp: opcodes(&third).into_iter().find(|o| o.0 == 1).and_then(|o| warp(o.1)),
            // Enhance has already corrected the lens (measured on files of a Sony A7 III).
            lumix_lens: if from_lightroom { None } else { r.raw(&main, 0xc634).and_then(|v| panasonic(&v.1, 0x0119)) },
            changes: opcodes(&second).into_iter().filter_map(|(id, body)| change(id, body)).collect(),
            pictures,
            little,
            fields,
        })
    }

    /// Give the file one directory with only the checked fields. The decoder follows whatever
    /// the others say, and a damaged one can lead it in circles until the memory is full.
    pub fn simplify(&self, data: &mut Vec<u8>) {
        let (little, at) = (self.little, data.len().next_multiple_of(2));
        let short = |v: u16| if little { v.to_le_bytes() } else { v.to_be_bytes() };
        let long = |v: u32| if little { v.to_le_bytes() } else { v.to_be_bytes() };
        data.resize(at, 0);
        data[4..8].copy_from_slice(&long(at as u32));
        data.extend(short(self.fields.len() as u16));
        for f in &self.fields {
            data.extend(short(f.tag));
            data.extend(short(f.kind));
            data.extend(long(f.count));
            // The only picture that is left is the main one.
            data.extend(if f.tag == 0x00fe { [0; 4] } else { f.value });
        }
        data.extend([0; 4]);
    }

    /// The smallest embedded picture that is at least `edge` long, else the largest.
    pub fn picture(&self, edge: usize) -> Option<&Picture> {
        let long = |p: &&Picture| p.width.max(p.height);
        self.pictures.iter().filter(|p| long(p) >= edge).min_by_key(long).or_else(|| self.pictures.iter().max_by_key(long))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::Cursor;

    fn field(tag: u16, kind: u16, values: &[u32]) -> (u16, u16, Vec<u8>, usize) {
        let bytes = values.iter().flat_map(|v| match kind {
            3 => (*v as u16).to_le_bytes().to_vec(),
            1 | 7 => vec![*v as u8],
            _ => v.to_le_bytes().to_vec(),
        });
        (tag, kind, bytes.collect(), values.len())
    }

    /// A little DNG: 8×6 behind a filter, uncompressed 16-bit, turned by 90°.
    pub fn sample(extra: Vec<(u16, u16, Vec<u8>, usize)>) -> Vec<u8> {
        let mut fields = vec![
            field(0x00fe, 4, &[0]), field(0x0100, 4, &[8]), field(0x0101, 4, &[6]), field(0x0102, 3, &[16]), field(0x0103, 3, &[1]), field(0x0106, 3, &[32803]),
            field(0x0111, 4, &[8]), field(0x0112, 3, &[6]), field(0x0115, 3, &[1]), field(0x0116, 4, &[6]), field(0x0117, 4, &[96]), field(0xc612, 1, &[1, 4, 0, 0]),
        ];
        fields.extend(extra);
        fields.sort_by_key(|f| f.0);
        let mut out = b"II*\0".to_vec();
        out.extend(104u32.to_le_bytes());
        out.extend((0..48u16).flat_map(|v| (v * 100).to_le_bytes()));
        out.extend((fields.len() as u16).to_le_bytes());
        let mut after = 104 + 2 + fields.len() * 12 + 4;
        let mut tail = Vec::new();
        for (tag, kind, bytes, count) in fields {
            out.extend(tag.to_le_bytes());
            out.extend(kind.to_le_bytes());
            out.extend((count as u32).to_le_bytes());
            if bytes.len() <= 4 {
                out.extend(bytes.iter().copied().chain([0; 4]).take(4));
            } else {
                out.extend((after as u32).to_le_bytes());
                after += bytes.len();
                tail.extend(bytes);
            }
        }
        out.extend([0; 4]);
        out.extend(tail);
        out
    }

    /// Uncompressed RGGB file with every sample at a quarter of white.
    pub fn mosaic(width: u32, height: u32) -> Vec<u8> {
        let pixels: Vec<u8> = (0..width * height).flat_map(|_| 4096u16.to_le_bytes()).collect();
        let n = pixels.len();
        let third = |v: [i32; 9]| v.iter().flat_map(|v| [v.to_le_bytes(), 10i32.to_le_bytes()].concat()).collect::<Vec<u8>>();
        let mut data = sample(vec![
            field(0x828d, 3, &[2, 2]), field(0x828e, 1, &[0, 1, 1, 2]), (0xc621, 10, third([10, -3, -1, -4, 12, 2, -1, 2, 6]), 9), field(0xc65a, 3, &[21]), field(0xc61d, 3, &[16384]),
            (0xfffe, 7, pixels, n),
        ]);
        let at = data.len() - n;
        let mut set = |tag: u16, value: u32| {
            let i = (106..data.len()).step_by(12).find(|&i| data[i..i + 2] == tag.to_le_bytes()).unwrap();
            data[i + 8..i + 12].copy_from_slice(&value.to_le_bytes());
        };
        for (tag, value) in [(0x0100, width), (0x0101, height), (0x0111, at as u32), (0x0116, height), (0x0117, n as u32)] {
            set(tag, value);
        }
        data
    }

    fn list(id: u32, body: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        for v in [1, id, 0x0103_0000, 0, body.len() as u32] {
            out.extend(v.to_be_bytes());
        }
        out.extend(body);
        out
    }

    #[test]
    fn reads_the_header_and_refuses_impossible_sizes() {
        let warp: Vec<u8> = 1u32.to_be_bytes().into_iter().chain([1.0, 0.02, 0.0, 0.0, 0.0, 0.0, 0.5, 0.5f64].into_iter().flat_map(f64::to_be_bytes)).collect();
        let warp = list(1, &warp);
        let n = warp.len();
        let exposure = [(-15i32).to_le_bytes(), 100i32.to_le_bytes()].concat();
        let data = sample(vec![(0xc74e, 7, warp, n), (0xc62a, 10, exposure, 1)]);
        let dng = Dng::read(Cursor::new(&data)).unwrap();
        assert_eq!((dng.width, dng.height, dng.planes, dng.orientation), (8, 6, 1, 6));
        assert_eq!(dng.parts, [(8, 96)]);
        assert!((dng.exposure + 0.15).abs() < 1e-6);
        assert_eq!(dng.warp, Some(Warp { k: [1.0, 0.02, 0.0, 0.0], center: (0.5, 0.5) }));
        // Cut off, or with a width the data cannot hold.
        assert_eq!(Dng::read(Cursor::new(&data[..90])), None);
        let at = data.windows(4).position(|w| w == [0x00, 0x01, 4, 0]).unwrap();
        let mut wide = data.clone();
        wide[at + 8..at + 12].copy_from_slice(&200_000u32.to_le_bytes());
        assert_eq!(Dng::read(Cursor::new(&wide)), None);
        // Without DNGVersion it is some other TIFF.
        let mut other = data;
        let at = other.windows(2).position(|w| w == [0x12, 0xc6]).unwrap();
        other[at] = 0x13;
        assert_eq!(Dng::read(Cursor::new(&other)), None);
    }

    #[test]
    fn the_picture_lightroom_enhanced_comes_first() {
        // A second directory with 8×6 colour pixels, as Enhance adds one.
        let with = |use_as: u32, planes: u32, format: u32, bytes: u32| {
            let warp: Vec<u8> = 1u32.to_be_bytes().into_iter().chain([1.0, 0.02, 0.0, 0.0, 0.0, 0.0, 0.5, 0.5f64].into_iter().flat_map(f64::to_be_bytes)).collect();
            let warp = list(1, &warp);
            let n = warp.len();
            // The camera's own lens values, as Adobe keeps them.
            let private = b"Adobe\0Pano\0\0\0\x11II\0\x01\x01\x19\0\x07\0\0\0\x05lens!".to_vec();
            let m = private.len();
            let mut data = sample(vec![(0xc634, 1, private, m), field(0x014a, 4, &[0]), field(0xc68d, 3, &[0, 0, 6, 8]), field(0xc61f, 3, &[1, 1]), field(0xc620, 3, &[6, 4]), (0xc74e, 7, warp, n)]);
            let link = (106..).step_by(12).find(|&i| data[i..i + 2] == [0x4a, 0x01]).unwrap();
            let pixels = data.len() as u32;
            data.extend(vec![1; 288]);
            let at = data.len() as u32;
            data[link + 8..link + 12].copy_from_slice(&at.to_le_bytes());
            let fields = [
                field(0x00fe, 4, &[use_as]), field(0x0100, 4, &[8]), field(0x0101, 4, &[6]), field(0x0103, 3, &[1]), field(0x0106, 3, &[34892]),
                field(0x0111, 4, &[pixels]), field(0x0115, 3, &[planes]), field(0x0116, 4, &[6]), field(0x0117, 4, &[bytes]), field(0x0153, 3, &[format]),
            ];
            data.extend((fields.len() as u16).to_le_bytes());
            for (tag, kind, bytes, count) in fields {
                data.extend([tag.to_le_bytes(), kind.to_le_bytes()].concat());
                data.extend((count as u32).to_le_bytes());
                data.extend(bytes.into_iter().chain([0; 4]).take(4));
            }
            data.extend([0; 4]);
            (data, pixels as u64)
        };
        let (mut data, at) = with(16, 3, 1, 288);
        let dng = Dng::read(Cursor::new(&data)).unwrap();
        assert_eq!((dng.planes, &dng.parts[..], dng.orientation), (3, &[(at, 288)][..], 6));
        // The crop stands with the sensor picture; the lens is already corrected.
        assert_eq!((dng.crop, dng.active), (Some((1, 1, 6, 4)), (0, 0, 8, 6)));
        assert!(dng.warp.is_none() && dng.lumix_lens.is_none());
        dng.simplify(&mut data);
        let alone = Dng::read(Cursor::new(&data)).unwrap();
        assert_eq!((alone.planes, &alone.parts), (3, &dng.parts));
        // A mask, one in floating point or one that is cut off: the sensor picture.
        for (data, _) in [with(4, 1, 1, 288), with(16, 3, 3, 288), with(16, 3, 1, 9_000)] {
            let dng = Dng::read(Cursor::new(&data)).unwrap();
            assert!(dng.planes == 1 && dng.warp.is_some() && dng.lumix_lens.is_some() && dng.crop.is_none());
        }
    }

    #[test]
    fn finds_the_values_of_the_camera_in_adobes_block() {
        let mut data = b"Adobe\0Abcd\0\0\0\x03xyz\0Pano\0\0\0\x1cII\0\x02".to_vec();
        // Nothing fills up the odd length inside the block.
        data.extend(b"\0\x01\0\x07\0\0\0\x03050");
        data.extend(b"\x01\x19\0\x07\0\0\0\x05lens!");
        assert_eq!(panasonic(&data, 0x0119).as_deref(), Some(&b"lens!"[..]));
        assert_eq!(panasonic(&data, 0x0120), None);
        assert_eq!(panasonic(&data[..data.len() - 1], 0x0119), None);
    }

    #[test]
    fn gain_maps_and_polynomials_reach_only_their_samples() {
        let reach = |left: u32| [0, left, 6, 8, 0, 1, 2, 2u32].into_iter().flat_map(u32::to_be_bytes).collect::<Vec<u8>>();
        let mut body = reach(1);
        body.extend([1u32, 2].into_iter().flat_map(u32::to_be_bytes));
        body.extend([1.0, 1.0, 0.0, 0.0f64].into_iter().flat_map(f64::to_be_bytes));
        body.extend(1u32.to_be_bytes());
        body.extend([1.0, 3.0f32].into_iter().flat_map(f32::to_be_bytes));
        let gain = change(9, &body).unwrap();
        assert_eq!(gain.apply(0.2, 0, 0, 0, (8, 6)), 0.2);
        assert_eq!(gain.apply(0.2, 1, 1, 0, (8, 6)), 0.2);
        // 1.5 of 8 across: 1 + 2 · 0.1875.
        assert!((gain.apply(0.2, 1, 2, 0, (8, 6)) - 0.275).abs() < 1e-6);
        let mut body = reach(0);
        body.extend(2u32.to_be_bytes());
        body.extend([0.0, 0.5, 0.5f64].into_iter().flat_map(f64::to_be_bytes));
        assert!((change(8, &body).unwrap().apply(0.5, 0, 0, 0, (8, 6)) - 0.375).abs() < 1e-6);
        assert_eq!(change(9, &body[..20]), None);
    }
}
