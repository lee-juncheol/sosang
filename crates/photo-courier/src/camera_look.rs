//! Brings the developed colours of LUMIX RW2 files to those of the camera's own JPG: a correction
//! shared by all photos, and what one photo needs beyond it, read from the JPG inside the file.
//! The shared part was fitted on DC-S1M2 photos (RW2 against the JPG inside); other bodies use it
//! as it is, and `fit` leaves it out where it takes a photo further away from its JPG.

use crate::camera_table::TABLE;
use crate::image::Rgb;
use crate::raw::{curve, vlog, Cube, LUMA};

/// On scene-linear V-Gamut; grey stays grey.
const MATRIX: [[f32; 3]; 3] = [[1.332_6, -0.41, 0.077_4], [-0.057_1, 1.039_9, 0.017_2], [-0.027, -0.053_6, 1.080_6]];
/// Stops that the camera's shadow setting +3 adds, at the levels of `raw::DYNAMIC`.
const SHADOW: [f32; 10] = [0.696, 0.707, 0.7, 0.566, 0.467, 0.327, 0.183, 0.037, -0.051, 0.018];
/// Places of the table: V-Log luma evenly over `LEVELS`, then red − green and blue − green.
const LEVELS: (f32, f32, usize) = (0.1, 0.8, 6);
const CHROMA: [f32; 11] = [-0.36, -0.24, -0.15, -0.08, -0.03, 0.0, 0.03, 0.08, 0.15, 0.24, 0.36];
const NODES: usize = LEVELS.2 * CHROMA.len() * CHROMA.len();

/// What one photo needs, from `fit`. The app keeps it and hands it back for the preview and the
/// saved photo, so both are the same.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct Match {
    /// The photo is nearer to its JPG without any of this.
    pub off: bool,
    /// How much brighter overall, and how much more of i.Dynamic (in general, and by level).
    pub strength: [f32; 3],
    /// Added to the shared table, `NODES` times three values; empty for none.
    pub table: Vec<f32>,
}

/// The whole correction for one photo.
pub(crate) struct Look {
    dynamic: Option<&'static [f32; 10]>,
    /// The camera's shadow setting, 1 for +3.
    shadow: f32,
    strength: [f32; 3],
    table: Vec<[f32; 3]>,
}

pub(crate) fn matrix(c: [f32; 3]) -> [f32; 3] {
    MATRIX.map(|m| m[0] * c[0] + m[1] * c[1] + m[2] * c[2])
}

fn unvlog(v: f32) -> f32 {
    if v < 0.181 { (v - 0.125) / 5.6 } else { 10f32.powf((v - 0.598206) / 0.241514) - 0.00873 }
}

/// The eight places around a V-Log colour and their weights.
fn places(e: [f32; 3]) -> [(usize, f32); 8] {
    let (low, high, levels) = LEVELS;
    let y = (0.25 * e[0] + 0.6 * e[1] + 0.15 * e[2] - low) / (high - low) * (levels - 1) as f32;
    let y = y.clamp(0.0, (levels - 1) as f32);
    let a = (y as usize).min(levels - 2);
    let chroma = |d: f32| {
        let d = d.clamp(CHROMA[0], CHROMA[CHROMA.len() - 1]);
        let i = CHROMA[1..CHROMA.len() - 1].iter().take_while(|&&c| c <= d).count();
        (i, (d - CHROMA[i]) / (CHROMA[i + 1] - CHROMA[i]))
    };
    let ((b, fb), (c, fc), fa) = (chroma(e[0] - e[1]), chroma(e[2] - e[1]), y - a as f32);
    std::array::from_fn(|i| {
        let (da, db, dc) = (i >> 2, i >> 1 & 1, i & 1);
        let side = |on: usize, f: f32| if on == 1 { f } else { 1.0 - f };
        (((a + da) * CHROMA.len() + b + db) * CHROMA.len() + c + dc, side(da, fa) * side(db, fb) * side(dc, fc))
    })
}

fn shift(table: &[[f32; 3]], places: &[(usize, f32); 8]) -> [f32; 3] {
    let mut out = [0f32; 3];
    for &(at, w) in places {
        for k in 0..3 {
            out[k] += table[at][k] * w;
        }
    }
    out
}

fn add(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn shared() -> Vec<[f32; 3]> {
    TABLE.iter().map(|c| c.map(|v| v as f32 * 1e-5)).collect()
}

fn level(c: [f32; 3]) -> f32 {
    ((c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2]).max(1e-6) / 0.18).log2()
}

impl Look {
    /// `own` is from outside: a table of another length is left out.
    pub(crate) fn new(dynamic: Option<&'static [f32; 10]>, shadow: f32, own: &Match) -> Self {
        let mut table = shared();
        if own.table.len() == NODES * 3 && own.table.iter().all(|v| v.abs() < 1.0) {
            for (t, o) in table.iter_mut().zip(own.table.chunks_exact(3)) {
                *t = add(*t, [o[0], o[1], o[2]]);
            }
        }
        Look { dynamic, shadow, strength: own.strength.map(|v| if v.is_finite() { v.clamp(-2.0, 2.0) } else { 0.0 }), table }
    }

    /// Stops of the camera's settings at a level, and what each strength adds.
    fn stops(&self, level: f32) -> (f32, [f32; 3]) {
        let dynamic = self.dynamic.map_or(0.0, |t| curve(level, t));
        let shadow = if self.shadow == 0.0 { 0.0 } else { curve(level, &SHADOW) * self.shadow };
        (dynamic + shadow, [(2.5 - level).clamp(0.0, 1.0), dynamic, dynamic * ((level + 2.5) / 2.0).clamp(-1.5, 1.5)])
    }

    /// Light after `matrix`. `blown` is 1 where the sensor is full, which the camera shows
    /// without a tint.
    #[inline]
    pub(crate) fn apply(&self, c: [f32; 3], blown: f32) -> [f32; 3] {
        let (base, by) = self.stops(level(c));
        let gain = (base + by[0] * self.strength[0] + by[1] * self.strength[1] + by[2] * self.strength[2]).exp2();
        let e = c.map(|v| vlog(v * gain));
        let d = shift(&self.table, &places(e));
        let even = 0.25 * d[0] + 0.6 * d[1] + 0.15 * d[2];
        [0, 1, 2].map(|k| unvlog(e[k] + d[k] + (even - d[k]) * blown))
    }
}

/// A place of the photo: its light in the RAW data and its colour in the camera's JPG.
pub(crate) struct Cell {
    /// Linear V-Gamut before `matrix` and any gain by level.
    pub light: [f32; 3],
    /// sRGB, 0…1.
    pub jpg: [f32; 3],
    /// Which half of the photo.
    pub left: bool,
}

/// How the camera made the JPG: V-Log to its Standard, then its LUT at a strength of 0…1.
pub(crate) struct Camera<'a> {
    pub standard: &'a Cube,
    pub lut: Option<(&'a Cube, f32)>,
}

impl Camera<'_> {
    fn lab(&self, e: [f32; 3]) -> [f32; 3] {
        let base = self.standard.sample(e);
        lab(match self.lut {
            Some((lut, amount)) => {
                let full = lut.sample(base);
                [0, 1, 2].map(|k| base[k] + (full[k] - base[k]) * amount)
            }
            None => base,
        })
    }
}

fn lab(c: [f32; 3]) -> [f32; 3] {
    let c = c.map(|v| { let v = v.clamp(0.0, 1.0); if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } });
    let f = [([0.4124, 0.3576, 0.1805], 0.9505), ([0.2126, 0.7152, 0.0722], 1.0), ([0.0193, 0.1192, 0.9505], 1.089)].map(|(m, white): ([f32; 3], f32)| {
        let x = (m[0] * c[0] + m[1] * c[1] + m[2] * c[2]) / white;
        if x > 0.008856 { x.cbrt() } else { 7.787 * x + 16.0 / 116.0 }
    });
    [116.0 * f[1] - 16.0, 500.0 * (f[0] - f[1]), 200.0 * (f[1] - f[2])]
}

fn distance(a: [f32; 3], b: [f32; 3]) -> f32 {
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt()
}

/// Solve a small system by elimination; the matrix is positive.
fn solve(mut a: [[f64; 3]; 3], mut b: [f64; 3]) -> [f64; 3] {
    for i in 0..3 {
        for j in i + 1..3 {
            let f = a[j][i] / a[i][i];
            (0..3).for_each(|k| a[j][k] -= f * a[i][k]);
            b[j] -= f * b[i];
        }
    }
    for i in (0..3).rev() {
        b[i] = (b[i] - (i + 1..3).map(|k| a[i][k] * b[k]).sum::<f64>()) / a[i][i];
    }
    b
}

/// How strongly the camera lifted this photo, from lightness alone.
fn strength(cells: &[&Cell], look: &Look, camera: &Camera) -> [f32; 3] {
    let table = shared();
    let bin = |l: f32| ((l + 8.0) * 2.0).clamp(0.0, 24.0) as usize;
    let mut count = [0f64; 25];
    let list: Vec<_> = cells.iter().map(|c| {
        let light = matrix(c.light);
        let l = level(light);
        count[bin(l)] += 1.0;
        let (base, by) = look.stops(l);
        (light.map(|v| v * base.exp2()), by, lab(c.jpg)[0], bin(l))
    }).collect();
    let total: f64 = list.iter().map(|c| 1.0 / count[c.3].max(8.0)).sum();
    let lightness = |light: [f32; 3], by: [f32; 3], x: [f64; 3]| {
        let e = light.map(|v| vlog(v * (0..3).map(|k| by[k] * x[k] as f32).sum::<f32>().exp2()));
        camera.lab(add(e, shift(&table, &places(e))))[0] as f64
    };
    const HOLD: [f64; 3] = [30.0, 4.0, 4.0];
    let mut x = [0f64; 3];
    for _ in 0..4 {
        let (mut a, mut b) = ([[0f64; 3]; 3], [0f64; 3]);
        for &(light, by, want, bin) in &list {
            let now = lightness(light, by, x);
            let slope: [f64; 3] = std::array::from_fn(|k| { let mut y = x; y[k] += 0.02; (lightness(light, by, y) - now) / 0.02 });
            let r = now - want as f64;
            let w = 1.0 / count[bin].max(8.0) / total / (1.0 + (r / 3.0).powi(2)).sqrt();
            for i in 0..3 {
                b[i] += slope[i] * w * r;
                (0..3).for_each(|j| a[i][j] += slope[i] * w * slope[j]);
            }
        }
        for i in 0..3 {
            a[i][i] += HOLD[i];
            b[i] += HOLD[i] * x[i];
        }
        let step = solve(a, b);
        (0..3).for_each(|i| x[i] = (x[i] - step[i]).clamp(-2.0, 2.0));
    }
    x.map(|v| v as f32)
}

/// Combinations of neighbours that are to stay small, so the table stays smooth.
fn smoothness() -> Vec<([usize; 3], [f64; 3], f64)> {
    let n = CHROMA.len();
    let at = |l: usize, a: usize, b: usize| (l * n + a) * n + b;
    let mut out = Vec::new();
    for l in 0..LEVELS.2 {
        for a in 0..n {
            for b in 0..n {
                let here = at(l, a, b);
                if l > 0 && l + 1 < LEVELS.2 { out.push(([at(l - 1, a, b), here, at(l + 1, a, b)], [1.0, -2.0, 1.0], 1.0)); }
                if l + 1 < LEVELS.2 { out.push(([here, at(l + 1, a, b), here], [1.0, -1.0, 0.0], 0.5)); }
                if a > 0 && a + 1 < n { out.push(([at(l, a - 1, b), here, at(l, a + 1, b)], [1.0, -2.0, 1.0], 1.0)); }
                if b > 0 && b + 1 < n { out.push(([at(l, a, b - 1), here, at(l, a, b + 1)], [1.0, -2.0, 1.0], 1.0)); }
            }
        }
    }
    out
}

/// The small table one photo needs on top of `look`, drawn to zero where the photo says nothing.
fn own_table(cells: &[&Cell], look: &Look, camera: &Camera) -> Vec<[f32; 3]> {
    const HOLD: f64 = 10.0;
    /// The pull to zero, and the one in the fit of the shared table.
    const ZERO: f64 = 0.3 + 0.01;
    struct Row { e: [f32; 3], at: [(usize, f32); 8], want: [f32; 3], weight: f64 }
    let smooth = smoothness();
    let mut crowd = std::collections::HashMap::<[i32; 3], f64>::new();
    let mut rows: Vec<(Row, [i32; 3])> = cells.iter().map(|c| {
        let light = matrix(c.light);
        let (base, by) = look.stops(level(light));
        let gain = (base + (0..3).map(|k| by[k] * look.strength[k]).sum::<f32>()).exp2();
        let e = light.map(|v| vlog(v * gain));
        let at = places(e);
        let bin = e.map(|v| (v * 12.0) as i32);
        *crowd.entry(bin).or_default() += 1.0;
        (Row { e: add(e, shift(&look.table, &at)), at, want: lab(c.jpg), weight: 1.0 }, bin)
    }).collect();
    let total: f64 = rows.iter().map(|(_, bin)| 1.0 / crowd[bin].sqrt()).sum();
    rows.iter_mut().for_each(|(row, bin)| row.weight = 1.0 / crowd[bin].sqrt() / total);

    type Nodes = Vec<[f64; 3]>;
    let hold = |x: &Nodes, out: &mut Nodes| {
        for (o, v) in out.iter_mut().zip(x) {
            (0..3).for_each(|k| o[k] += HOLD * ZERO * v[k]);
        }
        for (ids, by, w) in &smooth {
            for k in 0..3 {
                let s = HOLD * w * (by[0] * x[ids[0]][k] + by[1] * x[ids[1]][k] + by[2] * x[ids[2]][k]);
                (0..3).for_each(|i| out[ids[i]][k] += s * by[i]);
            }
        }
    };
    let mut table: Nodes = vec![[0.0; 3]; NODES];
    for _ in 0..2 {
        // Least squares around the table so far: the slope of Lab by each channel, per place.
        let mut square = Vec::with_capacity(rows.len());
        let mut right: Nodes = vec![[0.0; 3]; NODES];
        let mut scale: Nodes = vec![[HOLD * ZERO; 3]; NODES];
        for (ids, by, w) in &smooth {
            (0..3).for_each(|i| (0..3).for_each(|k| scale[ids[i]][k] += HOLD * w * by[i] * by[i]));
        }
        let now32: Vec<[f32; 3]> = table.iter().map(|c| c.map(|v| v as f32)).collect();
        for (row, _) in &rows {
            let e = add(row.e, shift(&now32, &row.at));
            let now = camera.lab(e);
            let off = [0, 1, 2].map(|k| (now[k] - row.want[k]) as f64);
            let weight = row.weight / (1.0 + off.iter().map(|d| d * d).sum::<f64>() / 36.0);
            let slope: [[f64; 3]; 3] = std::array::from_fn(|c| {
                let mut moved = e;
                moved[c] += 2e-3;
                let there = camera.lab(moved);
                [0, 1, 2].map(|k| (there[k] - now[k]) as f64 / 2e-3)
            });
            let h: [[f64; 3]; 3] = std::array::from_fn(|i| std::array::from_fn(|j| (0..3).map(|k| slope[i][k] * slope[j][k]).sum::<f64>() * weight));
            let g: [f64; 3] = std::array::from_fn(|i| (0..3).map(|k| slope[i][k] * off[k]).sum::<f64>() * weight);
            for &(at, w) in &row.at {
                for k in 0..3 {
                    right[at][k] -= g[k] * w as f64;
                    scale[at][k] += h[k][k] * (w * w) as f64;
                }
            }
            square.push(h);
        }
        let apply = |x: &Nodes| {
            let mut out: Nodes = vec![[0.0; 3]; NODES];
            hold(x, &mut out);
            for ((row, _), h) in rows.iter().zip(&square) {
                let mut v = [0f64; 3];
                for &(at, w) in &row.at {
                    (0..3).for_each(|k| v[k] += x[at][k] * w as f64);
                }
                let v = h.map(|h| h[0] * v[0] + h[1] * v[1] + h[2] * v[2]);
                for &(at, w) in &row.at {
                    (0..3).for_each(|k| out[at][k] += v[k] * w as f64);
                }
            }
            out
        };
        let mut pull: Nodes = vec![[0.0; 3]; NODES];
        hold(&table, &mut pull);
        // Conjugate gradients for the step.
        let dot = |a: &Nodes, b: &Nodes| a.iter().zip(b).map(|(a, b)| a[0] * b[0] + a[1] * b[1] + a[2] * b[2]).sum::<f64>();
        let even = |r: &Nodes| -> Nodes { r.iter().zip(&scale).map(|(r, s)| [0, 1, 2].map(|k| r[k] / s[k])).collect() };
        let mut left: Nodes = right.iter().zip(&pull).map(|(a, b)| [0, 1, 2].map(|k| a[k] - b[k])).collect();
        let mut way = even(&left);
        let mut size = dot(&left, &way);
        let stop = size * 1e-10;
        for _ in 0..400 {
            if size <= stop || size <= 0.0 {
                break;
            }
            let moved = apply(&way);
            let step = size / dot(&way, &moved);
            for i in 0..NODES {
                for k in 0..3 {
                    table[i][k] += step * way[i][k];
                    left[i][k] -= step * moved[i][k];
                }
            }
            let next = even(&left);
            let grown = dot(&left, &next);
            for i in 0..NODES {
                (0..3).for_each(|k| way[i][k] = next[i][k] + grown / size * way[i][k]);
            }
            size = grown;
        }
    }
    table.into_iter().map(|c| c.map(|v| v as f32)).collect()
}

/// Whether the table keeps colours in order: nowhere does it fold them over.
fn in_order(table: &[[f32; 3]]) -> bool {
    let moved = |e: [f32; 3]| add(e, shift(table, &places(e)));
    let steps = || (0..18).map(|i| 0.12 + 0.04 * i as f32);
    steps().all(|r| steps().all(|g| steps().all(|b| {
        if (r - g).abs() >= 0.3 || (b - g).abs() >= 0.3 {
            return true;
        }
        let e = [r, g, b];
        let here = moved(e);
        let d: [[f32; 3]; 3] = std::array::from_fn(|c| { let mut to = e; to[c] += 1e-3; let there = moved(to); [0, 1, 2].map(|k| (there[k] - here[k]) / 1e-3) });
        d[0][0] * (d[1][1] * d[2][2] - d[1][2] * d[2][1]) - d[0][1] * (d[1][0] * d[2][2] - d[1][2] * d[2][0]) + d[0][2] * (d[1][0] * d[2][1] - d[1][1] * d[2][0]) > 0.01
    })))
}

/// What brings this photo nearest to its JPG, judged on the half of it that had no part in the
/// fit. `plain` develops without the correction. `None`: the JPG does not tell (too little of the
/// photo fits, or its LUT is not the one that was handed in).
pub(crate) fn fit(cells: &[Cell], dynamic: Option<&'static [f32; 10]>, shadow: f32, camera: &Camera, plain: impl Fn([f32; 3]) -> [f32; 3] + Sync) -> Option<(Match, Report)> {
    let halves: [Vec<&Cell>; 2] = [true, false].map(|left| cells.iter().filter(|c| c.left == left).collect());
    if halves.iter().any(|h| h.len() < 200) {
        return None;
    }
    let mean = |cells: &[&Cell], develop: &dyn Fn([f32; 3]) -> [f32; 3]| cells.iter().map(|c| distance(camera.lab(develop(c.light).map(vlog)), lab(c.jpg)) as f64).sum::<f64>() / cells.len() as f64;
    let with = |own: &Match, cells: &[&Cell]| { let look = Look::new(dynamic, shadow, own); mean(cells, &|c| look.apply(matrix(c), 0.0)) };
    let flat = |t: Vec<[f32; 3]>| t.into_iter().flatten().collect::<Vec<f32>>();
    let learn = |cells: &[&Cell]| {
        let first = Match { strength: strength(cells, &Look::new(dynamic, shadow, &Match::default()), camera), ..Default::default() };
        let table = own_table(cells, &Look::new(dynamic, shadow, &first), camera);
        (first.clone(), Match { table: flat(table), ..first })
    };
    let all: Vec<&Cell> = cells.iter().collect();
    let (a, b, whole) = std::thread::scope(|s| {
        let (a, b) = (s.spawn(|| learn(&halves[0])), s.spawn(|| learn(&halves[1])));
        let whole = learn(&all);
        Some((a.join().ok()?, b.join().ok()?, whole))
    })?;
    let both = |x: f64, y: f64| (x * halves[1].len() as f64 + y * halves[0].len() as f64) / cells.len() as f64;
    let report = Report {
        plain: mean(&all, &plain),
        shared: with(&Match::default(), &all),
        strength: both(with(&a.0, &halves[1]), with(&b.0, &halves[0])),
        own: both(with(&a.1, &halves[1]), with(&b.1, &halves[0])),
    };
    // The camera's LUT is known by its name only; another one of that name leaves much over.
    if camera.lut.is_some() && report.strength > 6.0 {
        return None;
    }
    let look = Look::new(dynamic, shadow, &whole.1);
    let mut best = (Match { off: true, ..Default::default() }, report.plain);
    for (own, left) in [(Match::default(), report.shared), (whole.0, report.strength), (whole.1, report.own)] {
        if left < best.1 && (own.table.is_empty() || in_order(&look.table)) {
            best = (own, left);
        }
    }
    Some((best.0, report))
}

/// Mean distance (Lab) to the JPG: before, with the shared part, and with each more.
#[derive(Debug, Clone, Copy)]
pub struct Report {
    pub plain: f64,
    pub shared: f64,
    pub strength: f64,
    pub own: f64,
}

/// Reduce to exactly `w`×`h`, averaging by covered area.
pub(crate) fn reduced(src: &Rgb, w: usize, h: usize) -> Vec<[f32; 3]> {
    let parts = |n: usize, m: usize| -> Vec<Vec<(usize, f32)>> {
        let k = m as f32 / n as f32;
        (0..n).map(|i| {
            let (from, to) = (i as f32 * k, (i + 1) as f32 * k);
            (from as usize..(to.ceil() as usize).min(m)).map(|s| (s, ((s + 1) as f32).min(to) - (s as f32).max(from))).filter(|p| p.1 > 1e-4).collect()
        }).collect()
    };
    let (xs, ys) = (parts(w, src.width), parts(h, src.height));
    let mut out = vec![[0f32; 3]; w * h];
    crate::raw::rows(&mut out, w, |y, row| {
        for (x, out) in row.iter_mut().enumerate() {
            let mut all = 0.0;
            for &(sy, wy) in &ys[y] {
                for &(sx, wx) in &xs[x] {
                    let at = (sy * src.width + sx) * 3;
                    (0..3).for_each(|k| out[k] += src.pixels[at + k] as f32 * wy * wx);
                    all += wy * wx;
                }
            }
            *out = out.map(|v| v / all / 255.0);
        }
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// V-Log to display with a plain curve, in place of a camera's Standard.
    fn standard() -> Cube {
        let line = |i: usize| unvlog(i as f32 / 32.0).clamp(0.0, 1.0).powf(1.0 / 2.2);
        Cube::new((0..33usize.pow(3)).flat_map(|i| [line(i % 33), line(i / 33 % 33), line(i / 1089)]).collect()).unwrap()
    }

    /// Colours over the whole range, in both halves.
    fn lights() -> Vec<[f32; 3]> {
        (0..4096).map(|i| {
            let at = |k: usize| ((i * k) % 97) as f32 / 97.0;
            let y = 0.01 * 70f32.powf(at(31));
            [y * (0.6 + 0.8 * at(17)), y * (0.7 + 0.6 * at(53)), y * (0.6 + 0.8 * at(71))]
        }).collect()
    }

    #[test]
    fn places_hold_every_colour() {
        for e in [[0.0, 0.0, 0.0], [1.0, 0.1, 0.9], [0.1, 1.0, 0.0], [0.42, 0.42, 0.42], [2.0, -1.0, 5.0], [f32::MAX, 0.0, 0.0]] {
            let p = places(e);
            assert!((p.iter().map(|p| p.1).sum::<f32>() - 1.0).abs() < 1e-5 && p.iter().all(|p| p.0 < NODES && p.1 >= 0.0), "{e:?}");
        }
        assert!((0..100).map(|i| i as f32 / 20.0 - 0.01).all(|x| (unvlog(vlog(x)) - x).abs() < 1e-4 * (1.0 + x)));
    }

    #[test]
    fn the_shared_part_is_small_and_in_order() {
        assert!(in_order(&shared()));
        let look = Look::new(None, 0.0, &Match::default());
        for y in [0.01f32, 0.05, 0.18, 0.5, 1.0, 1.8] {
            let c = look.apply(matrix([y; 3]), 0.0);
            assert!(c.iter().all(|v| (v / y).log2().abs() < 0.2), "{y}: {c:?}");
            // A full sensor stays free of colour.
            let c = look.apply(matrix([y; 3]), 1.0);
            assert!(c.iter().all(|v| (v / c[0] - 1.0).abs() < 1e-3), "{y}: {c:?}");
        }
    }

    #[test]
    fn shadows_follow_the_camera() {
        let at = |shadow: f32, y: f32| Look::new(None, shadow, &Match::default()).apply([y; 3], 0.0)[1];
        assert!(at(1.0, 0.01) / at(0.0, 0.01) > 1.3 && (at(1.0, 0.5) / at(0.0, 0.5) - 1.0).abs() < 0.05);
    }

    #[test]
    fn a_photo_finds_its_own_part() {
        let standard = standard();
        let camera = Camera { standard: &standard, lut: None };
        let high = &[1.3, 1.3, 1.26, 1.27, 1.21, 0.92, 0.55, 0.21, 0.03, 0.0];
        let picture = |look: &Look, change: [f32; 3]| -> Vec<Cell> {
            lights().into_iter().enumerate().map(|(i, light)| {
                let e = look.apply(matrix(light), 0.0).map(vlog);
                Cell { light, jpg: standard.sample(add(e, change)), left: i % 2 == 0 }
            }).collect()
        };
        // As the shared part says: nothing more is needed.
        let (own, report) = fit(&picture(&Look::new(Some(high), 0.0, &Match::default()), [0.0; 3]), Some(high), 0.0, &camera, |c| c).unwrap();
        assert!(!own.off && report.shared < 0.1 && report.plain > 1.0, "{report:?}");
        // A camera that lifted the shadows less, and one with other colours.
        let weak = Match { strength: [0.0, -0.3, 0.0], ..Default::default() };
        let (own, report) = fit(&picture(&Look::new(Some(high), 0.0, &weak), [0.0; 3]), Some(high), 0.0, &camera, |c| c).unwrap();
        assert!((own.strength[1] + 0.3).abs() < 0.12 && report.strength < report.shared / 2.0, "{own:?} {report:?}");
        let (own, report) = fit(&picture(&Look::new(None, 0.0, &Match::default()), [0.02, 0.0, -0.02]), None, 0.0, &camera, |c| c).unwrap();
        assert!(own.table.len() == NODES * 3 && report.own < report.shared / 3.0, "{report:?}");
        // A photo that is right without it keeps what it had.
        let plain: Vec<Cell> = lights().into_iter().enumerate().map(|(i, light)| Cell { light, jpg: standard.sample(light.map(vlog)), left: i % 2 == 0 }).collect();
        let (own, _) = fit(&plain, None, 0.0, &camera, |c| c).unwrap();
        assert!(own.off);
        assert!(fit(&plain[..100], None, 0.0, &camera, |c| c).is_none());
    }

    #[test]
    fn a_damaged_match_is_left_out() {
        let odd = Match { strength: [f32::NAN, 9.0, 0.0], table: vec![1.0; 5], off: false };
        let look = Look::new(None, 0.0, &odd);
        assert_eq!(look.strength, [0.0, 2.0, 0.0]);
        assert_eq!(look.table, shared());
    }
}
