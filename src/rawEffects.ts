// Film effects of the RAW tab: halation, grain and vignette. The preview shader (rawDevelop.ts)
// and `crates/photo-courier/src/effects.rs` follow these formulas; tests share their numbers.
// Sizes are relative to the picture, so the preview and the full-size file look alike.
import { applyDetail, type Detail } from './rawDetail.ts'
import { developPixel, RANGE, type Develop } from './rawDevelop.ts'

export type Effects = { halation: number; halationSize: number; halationWarmth: number; grain: number; grainSize: number; grainRough: number; vignette: number; vignetteSize: number }
export type EffectKey = keyof Effects
export const NO_EFFECTS: Effects = { halation: 0, halationSize: 40, halationWarmth: 60, grain: 0, grainSize: 35, grainRough: 50, vignette: 0, vignetteSize: 50 }

/** Each effect's amount has the effect's name as its key; `sliders` are the finer settings. */
export const EFFECT_GROUPS: { key: 'halation' | 'grain' | 'vignette'; label: string; sliders: { key: EffectKey; label: string }[] }[] = [
  { key: 'halation', label: '할레이션', sliders: [{ key: 'halationSize', label: '범위' }, { key: 'halationWarmth', label: '붉은 정도' }] },
  { key: 'grain', label: '그레인', sliders: [{ key: 'grainSize', label: '크기' }, { key: 'grainRough', label: '거칠기' }] },
  { key: 'vignette', label: '비네팅', sliders: [{ key: 'vignetteSize', label: '범위' }] },
]

function hash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ seed) >>> 0
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0
  h = (h ^ (h >>> 15)) >>> 0
  return (h & 0xffff) / 65535
}
const smooth = (x: number) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x) }
function valueNoise(u: number, v: number, seed: number): number {
  const x = Math.floor(u), y = Math.floor(v), fx = smooth(u - x), fy = smooth(v - y)
  const a = hash(x, y, seed), b = hash(x + 1, y, seed), c = hash(x, y + 1, seed), d = hash(x + 1, y + 1, seed)
  return ((a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy) * 2 - 1
}

/** Grain cells across the long edge. */
export const grainCells = (size: number) => 1600 - size * 11
/** Grain at `(u, v)`, pixel position divided by the long edge. */
export function grainAt(u: number, v: number, e: Effects): number {
  const cells = grainCells(e.grainSize), rough = e.grainRough / 200
  return valueNoise(u * cells, v * cells, 11) * (1 - rough) + valueNoise(u * cells * 2.3, v * cells * 2.3, 29) * rough
}

/** Brightness factor at `d`, the distance from the middle divided by half the diagonal. */
export function vignetteAt(d: number, e: Effects): number {
  const start = 0.8 - e.vignetteSize / 100 * 0.7
  return 1 - e.vignette / 100 * 0.85 * smooth((d - start) / (1 - start))
}

export function halationTint(warmth: number): [number, number, number] {
  const k = warmth / 100
  return [1, 0.45 - 0.33 * k, 0.2 - 0.18 * k]
}

/** Separable Gaussian with repeated edges. */
function blur(map: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3))
  const kernel = Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)))
  const sum = kernel.reduce((a, b) => a + b, 0)
  const pass = (from: Float32Array, dx: number, dy: number) => {
    const out = new Float32Array(width * height)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let total = 0
      for (let i = -radius; i <= radius; i++) total += from[Math.min(height - 1, Math.max(0, y + dy * i)) * width + Math.min(width - 1, Math.max(0, x + dx * i))] * kernel[i + radius]
      out[y * width + x] = total / sum
    }
    return out
  }
  return pass(pass(map, 1, 0), 0, 1)
}

/** The blurred light around highlights, or null without halation. `small` is the
 *  small copy from the app (`RawPreview.small`); the light is what texture, clarity, dehaze and the tone controls make of it. */
export function haloMap(small: { data: Uint16Array; width: number; height: number; range?: number }, develop: Develop, e: Effects, detail: Detail | null = null) {
  if (!e.halation) return null
  const { data, width, height, range = RANGE } = small
  const spatial = detail && (develop.texture || develop.clarity || develop.dehaze) ? detail : null
  const map = new Float32Array(width * height)
  for (let i = 0; i < map.length; i++) {
    const scene = [data[i * 3] / 65535 * range, data[i * 3 + 1] / 65535 * range, data[i * 3 + 2] / 65535 * range]
    const c = developPixel(develop, spatial ? applyDetail(spatial, scene, (i % width + 0.5) / width, (Math.floor(i / width) + 0.5) / height, develop) : scene, detail?.tone)
    map[i] = Math.min(1.5, Math.max(0, c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722 - 0.6))
  }
  return { data: blur(map, width, height, (0.004 + e.halationSize / 100 * 0.02) * Math.max(width, height)), width, height }
}
