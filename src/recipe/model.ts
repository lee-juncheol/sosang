import type { Cube } from '../lut.ts'

/** Approximate Fuji JPEG recipe on top of a supplied Fuji simulation STD cube.
 *  Port of artifacts/fuji-recipe-2026-12-15/make_recipe_lut.py (model v3):
 *  new(x) = post(SIM(wb(x))). v4: Color Chrome Effect measured from same-scene camera JPEG pairs.
 *  v5: shadow ×1.4 (157 RAFs), Kelvin gains from RAF WB levels (Daylight preset ≈ 5000K). Grain, clarity, sharpness and NR are spatial and not in a LUT.
 *  v6: Color Chrome FX Blue, from the same kind of camera JPEG pairs; everything else is unchanged. */
export const RECIPE_MODEL = 'fuji-recipe-v6'

export type Chrome = 0 | 1 | 2
export type DynamicRange = 100 | 200 | 400
export interface RecipeSettings {
  /** Supplied Fuji simulation stock id, e.g. fuji_sim_classic_chrome. */
  base: string
  highlight: number
  shadow: number
  color: number
  dr: DynamicRange
  chrome: Chrome
  /** Color Chrome FX Blue; missing = off (recipes saved before v6). */
  fxBlue?: Chrome
  wbR: number
  wbB: number
  /** Fixed WB in kelvin; null = auto / daylight-like scene. */
  kelvin: number | null
  /** Green gain for fluorescent-like presets; 1 = none. */
  green?: number
}

export const NEUTRAL_SETTINGS: Omit<RecipeSettings, 'base'> = { highlight: 0, shadow: 0, color: 0, dr: 100, chrome: 0, wbR: 0, wbB: 0, kelvin: null }

const WB_R_STEP = 1.042, WB_B_STEP = 1.065
// OKLab L grid 0..1 (41 points). shadow: L offset for Shadow −2; high: L offset per Highlight step.
const SHADOW_M2 = [0, 0.001302, 0.005754, 0.013728, 0.024737, 0.037526, 0.049983, 0.059809, 0.065396, 0.068283, 0.06591, 0.064046, 0.062705, 0.061201, 0.05922, 0.056331, 0.052659, 0.048236, 0.043354, 0.038268, 0.033081, 0.028083, 0.023277, 0.018998, 0.015381, 0.01216, 0.009274, 0.006802, 0.004763, 0.003098, 0.0018, 0.000801, 0.000264, 0, 0, 0, 0, 0, 0, 0, 0]
const HIGH_STEP = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.000239, 0.001012, 0.002606, 0.005303, 0.007359, 0.009557, 0.011743, 0.014062, 0.015874, 0.017087, 0.017725, 0.017184, 0.016114, 0.014665, 0.012836, 0.008983, 0.003576, 0]
// Color Chrome Effect Strong: L drop per unit OKLab chroma by OKLab hue (deg); Weak = half. Blue is untouched (that is FX Blue).
const CHROME_HUE = [-35, 25, 80, 145, 235, 325, 385], CHROME_SLOPE = [0.114, 0.254, 0.179, 0.138, 0, 0.114, 0.254]
const chromeSlope = (h: number) => { let i = 0; while (i < CHROME_HUE.length - 2 && h > CHROME_HUE[i + 1]) i++; const f = (h - CHROME_HUE[i]) / (CHROME_HUE[i + 1] - CHROME_HUE[i]); return CHROME_SLOPE[i] * (1 - f) + CHROME_SLOPE[i + 1] * f }
// Color Chrome FX Blue Strong: L drop = chroma table x hue table x light(L), fitted to 757 patches of same-scene Off/Strong camera
// JPEGs (Velvia, Astia, Eterna Bleach Bypass, Classic Chrome, X100V). Weak = half (Astia pair: 0.5 fits best).
// Chroma steps of 0.02 (above 0.22 is sparse, held from 0.26). Hue steps of 5 degrees from 155 to 370: the camera is already at
// about half in teal (175 to 180), peaks in blue (245) and fades to about a quarter in magenta; greens below 155 stay put.
const FX_BLUE = [0, 0.0179, 0.0362, 0.055, 0.0737, 0.092, 0.1093, 0.1249, 0.1391, 0.1512, 0.1616, 0.17, 0.1771, 0.1826]
const FX_BLUE_HUE = [0, 0.127, 0.249, 0.363, 0.47, 0.568, 0.661, 0.753, 0.842, 0.925, 0.997, 1.057, 1.1, 1.133, 1.165, 1.192, 1.214, 1.228, 1.233, 1.219, 1.18, 1.124, 1.057, 0.986, 0.919, 0.847, 0.761, 0.669, 0.581, 0.504, 0.448, 0.409, 0.377, 0.35, 0.324, 0.298, 0.267, 0.233, 0.197, 0.16, 0.122, 0.082, 0.042, 0]
const smooth = (x: number) => { x = Math.min(Math.max(x, 0), 1); return x * x * (3 - 2 * x) }
const fxBlueHue = (h: number) => { if (h < 10) h += 360; return h <= 155 || h >= 370 ? 0 : interp(FX_BLUE_HUE, (h - 155) / 215) }
// Pale, nearly white blues (hazy horizon) change less.
const fxBlueLight = (L: number) => 1 - 0.62 * smooth((L - 0.84) / 0.12)
const DR_STEPS: Record<DynamicRange, number> = { 100: 0, 200: -0.75, 400: -1 }
const SHADOW_GAIN = 1.4
// Fixed Kelvin WB: sRGB-linear ln gain vs the Daylight preset, measured from RAF WB levels. [K, ln R, ln B], K ascending.
const KELVIN: [number, number, number][] = [[3000, -0.8854, 0.9135], [3500, -0.4807, 0.5604], [4000, -0.2635, 0.3095], [4500, -0.1196, 0.1208], [5000, -0.0139, -0.0279], [5500, 0.0684, -0.149], [6000, 0.1349, -0.25], [6500, 0.19, -0.3359], [7000, 0.2367, -0.4099], [7500, 0.2767, -0.4746], [8000, 0.3115, -0.5316], [10000, 0.415, -0.706]]
/** Gains are linear in mired between table points and held at the ends. */
export function kelvinGain(kelvin: number): [number, number] {
  const m = 1e6 / kelvin, ms = KELVIN.map(k => 1e6 / k[0])  // descending
  if (m >= ms[0]) return [Math.exp(KELVIN[0][1]), Math.exp(KELVIN[0][2])]
  const last = KELVIN.length - 1
  if (m <= ms[last]) return [Math.exp(KELVIN[last][1]), Math.exp(KELVIN[last][2])]
  let i = 0; while (m < ms[i + 1]) i++
  const f = (ms[i] - m) / (ms[i] - ms[i + 1])
  return [Math.exp(KELVIN[i][1] * (1 - f) + KELVIN[i + 1][1] * f), Math.exp(KELVIN[i][2] * (1 - f) + KELVIN[i + 1][2] * f)]
}

const interp = (table: number[], x: number) => {
  const p = Math.min(Math.max(x, 0), 1) * (table.length - 1), i = Math.min(Math.floor(p), table.length - 2), f = p - i
  return table[i] * (1 - f) + table[i + 1] * f
}
/** Measured range is ±2; steps beyond count half. */
export const effectiveSteps = (v: number) => Math.abs(v) <= 2 ? v : Math.sign(v) * (2 + (Math.abs(v) - 2) * 0.5)
const decode = (c: number) => c <= 0.04045 ? c / 12.92 : ((Math.max(c, 0) + 0.055) / 1.055) ** 2.4
const encode = (l: number) => { l = Math.max(l, 0); return l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055 }
const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1)

function tetra(cube: Cube, r: number, g: number, b: number, out: number[]) {
  const { size: n, table: t } = cube, sr = 3, sg = n * 3, sb = n * n * 3
  r = clamp01(r) * (n - 1); g = clamp01(g) * (n - 1); b = clamp01(b) * (n - 1)
  const r0 = Math.min(Math.floor(r), n - 2), g0 = Math.min(Math.floor(g), n - 2), b0 = Math.min(Math.floor(b), n - 2)
  const fr = r - r0, fg = g - g0, fb = b - b0, base = r0 * sr + g0 * sg + b0 * sb
  let first: number, second: number, high: number, middle: number, low: number
  if (fr >= fg) {
    if (fg >= fb) { first = sr; second = sr + sg; high = fr; middle = fg; low = fb }
    else if (fr >= fb) { first = sr; second = sr + sb; high = fr; middle = fb; low = fg }
    else { first = sb; second = sb + sr; high = fb; middle = fr; low = fg }
  } else {
    if (fr >= fb) { first = sg; second = sg + sr; high = fg; middle = fr; low = fb }
    else if (fg >= fb) { first = sg; second = sg + sb; high = fg; middle = fb; low = fr }
    else { first = sb; second = sb + sg; high = fb; middle = fg; low = fr }
  }
  for (let c = 0; c < 3; c++) out[c] = t[base + c] * (1 - high) + t[base + first + c] * (high - middle) + t[base + second + c] * (middle - low) + t[base + sr + sg + sb + c] * low
}

/** Bake the recipe into a new cube the size of the simulation cube (rows R fastest). */
export function bakeRecipeCube(sim: Cube, s: RecipeSettings): Cube {
  const n = sim.size, table = new Float64Array(n * n * n * 3), y = [0, 0, 0]
  let gr = WB_R_STEP ** s.wbR, gb = WB_B_STEP ** s.wbB
  if (s.kelvin) { const [kr, kb] = kelvinGain(s.kelvin); gr *= kr; gb *= kb }
  const gg = s.green ?? 1
  const hSteps = effectiveSteps(s.highlight) + DR_STEPS[s.dr], sAmount = -effectiveSteps(s.shadow) / 2 * SHADOW_GAIN, k = 1 + 0.055 * s.color
  let i = 0
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++, i += 3) {
    const lr = clamp01(decode(r / (n - 1)) * gr), lg = clamp01(decode(g / (n - 1)) * gg), lb = clamp01(decode(b / (n - 1)) * gb)
    tetra(sim, encode(lr), encode(lg), encode(lb), y)
    // OKLab from (clipped) sRGB
    const R = decode(clamp01(y[0])), G = decode(clamp01(y[1])), B = decode(clamp01(y[2]))
    const l_ = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
    const m_ = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
    const s_ = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
    const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_
    let A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_
    let Bb = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_
    const C = Math.hypot(A, Bb)
    let dL = interp(SHADOW_M2, L) * sAmount + interp(HIGH_STEP, L) * hSteps
    if (s.chrome || s.fxBlue) {
      let h = Math.atan2(Bb, A) * 180 / Math.PI; if (h < 0) h += 360
      if (s.chrome) dL -= s.chrome / 2 * chromeSlope(h) * Math.min(C, 0.25)
      if (s.fxBlue) dL -= s.fxBlue / 2 * fxBlueHue(h) * fxBlueLight(L) * interp(FX_BLUE, C / 0.26)
    }
    const L2 = clamp01(L + dL); A *= k; Bb *= k
    const l3 = (0.9999999984505196 * L2 + 0.3963377921737678 * A + 0.21580375806075877 * Bb) ** 3
    const m3 = (1.0000000088817607 * L2 - 0.10556134232365633 * A - 0.0638541747717059 * Bb) ** 3
    const s3 = (1.0000000546724108 * L2 - 0.08948418209496574 * A - 1.2914855378640917 * Bb) ** 3
    table[i] = clamp01(encode(4.076741661347994 * l3 - 3.3077115904081933 * m3 + 0.23096992872942793 * s3))
    table[i + 1] = clamp01(encode(-1.2684380040921763 * l3 + 2.6097574006633715 * m3 - 0.3413193963102196 * s3))
    table[i + 2] = clamp01(encode(-0.004196086541837074 * l3 - 0.7034186144594495 * m3 + 1.7076147009309446 * s3))
  }
  return { size: n, table }
}

const signed = (v: number) => (v > 0 ? '+' : '') + v
const CHROME = ['Off', 'Weak', 'Strong']
/** One-line settings summary for .cube comments and exports. */
export function describeSettings(s: RecipeSettings): string {
  return `${s.base} | Highlight ${signed(s.highlight)} Shadow ${signed(s.shadow)} Color ${signed(s.color)} DR${s.dr} ColorChrome ${CHROME[s.chrome]} FXBlue ${CHROME[s.fxBlue ?? 0]} WB ${s.kelvin ? s.kelvin + 'K' : 'Auto'} shift R${signed(s.wbR)} B${signed(s.wbB)}${s.green && s.green !== 1 ? ` G×${s.green}` : ''} | ${RECIPE_MODEL}`
}
