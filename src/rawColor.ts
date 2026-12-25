// Colour mixer (HSL), colour grading and calibration, applied to finished colours and baked into
// the cube like the tone curve (rawCurve.ts).

export const BANDS = [
  { id: 'red', label: '빨강', hue: 0 }, { id: 'orange', label: '주황', hue: 30 }, { id: 'yellow', label: '노랑', hue: 60 }, { id: 'green', label: '초록', hue: 120 },
  { id: 'aqua', label: '청록', hue: 180 }, { id: 'blue', label: '파랑', hue: 240 }, { id: 'purple', label: '보라', hue: 275 }, { id: 'magenta', label: '자홍', hue: 315 },
] as const
export const ZONES = [{ id: 'shadows', label: '그림자' }, { id: 'midtones', label: '중간' }, { id: 'highlights', label: '밝은 부분' }] as const
export const PRIMARIES = [{ id: 'red', label: '빨강 원색' }, { id: 'green', label: '초록 원색' }, { id: 'blue', label: '파랑 원색' }] as const

export type Mix = { hue: number; saturation: number; luminance: number }
export type Wheel = { hue: number; saturation: number; luminance: number }
export type Primary = { hue: number; saturation: number }
export type Color = {
  /** Per band, each −100…+100; missing bands are untouched. */
  mixer: Partial<Record<typeof BANDS[number]['id'], Partial<Mix>>>
  grading: Partial<Record<typeof ZONES[number]['id'], Partial<Wheel>>> & { balance?: number }
  calibration: Partial<Record<typeof PRIMARIES[number]['id'], Partial<Primary>>> & { shadowTint?: number }
}
export const NO_COLOR: Color = { mixer: {}, grading: {}, calibration: {} }

const clamp = (v: number) => Math.min(1, Math.max(0, v))
const luma = (c: readonly number[]) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722

function toHsl([r, g, b]: readonly number[]): [number, number, number] {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2
  if (!d) return [0, 0, l]
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, d / (1 - Math.abs(2 * l - 1) || 1), l]
}
function fromHsl(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const channel = (n: number) => { const k = (n + h / 30) % 12; return l - c / 2 * Math.max(-1, Math.min(k - 3, 9 - k, 1)) }
  return [channel(0), channel(8), channel(4)]
}

// Where each band sits among the finished colours and how far its hue turns at −100 and +100,
// measured from Lightroom's results on LUMIX files. The first one is red, just below 360°.
const REACH = [[352, 28, 28], [382, 30, 26], [410, 20, 26], [450, 50, 85], [540, 30, 30], [578, 55, 70], [630, 45, 40], [680, 22, 17]] as const

/** The two bands around a hue and how much each counts. */
export function bandWeights(hue: number): [number, number, number] {
  const n = REACH.length, at = hue < REACH[0][0] ? hue + 360 : hue
  for (let i = 0; i < n; i++) {
    const from = REACH[i][0], to = i + 1 < n ? REACH[i + 1][0] : REACH[0][0] + 360
    if (at >= from && at <= to) return [i, (i + 1) % n, (at - from) / (to - from)]
  }
  return [0, 0, 0]
}

function mixer(mix: Color['mixer']) {
  const values = BANDS.map(b => ({ hue: 0, saturation: 0, luminance: 0, ...mix[b.id] }))
  if (values.every(v => !v.hue && !v.saturation && !v.luminance)) return null
  return (c: number[]): number[] => {
    const [h, s, l] = toHsl(c)
    const chroma = Math.max(...c) - Math.min(...c)
    if (chroma < 1e-6) return c
    const [a, b, t] = bandWeights(h)
    const at = (key: keyof Mix) => values[a][key] * (1 - t) + values[b][key] * t
    // Near-greys have no reliable hue, so they are moved less.
    const sure = Math.min(1, chroma * 12, chroma / Math.max(...c) * 3)
    // Yellow moves more gently than the others, but -100 is still grey.
    const strength = (i: number) => {
      const v = values[i].saturation / 100
      return BANDS[i].id !== 'yellow' ? v : v > 0 ? v * 0.45 : v * (0.4 + 0.6 * v * v)
    }
    const turn = (i: number) => values[i].hue / 100 * REACH[i][values[i].hue < 0 ? 1 : 2]
    const out = fromHsl((h + (turn(a) * (1 - t) + turn(b) * t) * sure + 360) % 360, clamp(s * (1 + (strength(a) * (1 - t) + strength(b) * t) * sure)), l)
    const lift = at('luminance') / 100 * 0.55 * chroma
    return out.map(v => clamp(v + lift))
  }
}

function grading(grade: Color['grading']) {
  const zones = ZONES.map(z => ({ hue: 0, saturation: 0, luminance: 0, ...grade[z.id] }))
  if (zones.every(z => !z.saturation && !z.luminance)) return null
  const tints = zones.map(z => { const pure = fromHsl(z.hue % 360, 1, 0.5); const y = luma(pure); return pure.map(v => (v - y) * z.saturation / 100 * 0.3 + z.luminance / 100 * 0.2) })
  const balance = 2 ** (-(grade.balance ?? 0) / 100)
  return (c: number[]): number[] => {
    const l = clamp(luma(c)) ** balance
    const shadows = (1 - l) ** 2, highlights = l ** 2, weights = [shadows, 1 - shadows - highlights, highlights]
    return c.map((v, k) => clamp(v + weights[0] * tints[0][k] + weights[1] * tints[1][k] + weights[2] * tints[2][k]))
  }
}

/** Each primary turned and made stronger or weaker; grey stays grey. */
function calibration(calibrate: Color['calibration']) {
  const primaries = PRIMARIES.map(p => ({ hue: 0, saturation: 0, ...calibrate[p.id] }))
  const tint = calibrate.shadowTint ?? 0
  if (!tint && primaries.every(p => !p.hue && !p.saturation)) return null
  const columns = primaries.map((p, i) => fromHsl((i * 120 + p.hue / 100 * 30 + 360) % 360, 1, 0.5))
  // Rows add up to 1, so equal red, green and blue stay equal.
  const rows = [0, 1, 2].map(k => { const sum = columns[0][k] + columns[1][k] + columns[2][k]; return columns.map(column => column[k] / sum) })
  // Saturation moves a primary's share of each channel away from the others, or towards them.
  primaries.forEach((p, i) => rows.forEach((row, k) => {
    const amount = p.saturation / 100 * 0.5
    for (let j = 0; j < 3; j++) row[j] += amount * (k === i ? (j === i ? 0.5 : -0.25) : (j === i ? -0.5 : j === k ? 0.5 : 0))
  }))
  return (c: number[]): number[] => {
    const out = rows.map(row => clamp(row[0] * c[0] + row[1] * c[1] + row[2] * c[2]))
    if (!tint) return out
    // Positive leans magenta, negative green, only in the dark parts.
    const amount = tint / 100 * 0.08 * (1 - clamp(luma(out))) ** 3
    return [clamp(out[0] + amount / 2), clamp(out[1] - amount / 2), clamp(out[2] + amount / 2)]
  }
}

/** Calibration, then the mixer, then grading; null when nothing is set. */
export function colorFunction(color: Color): ((c: number[]) => number[]) | null {
  const steps = [calibration(color.calibration), mixer(color.mixer), grading(color.grading)].filter(step => step !== null)
  return steps.length ? c => steps.reduce((value, step) => step(value), c) : null
}
