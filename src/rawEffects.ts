// The effect settings of the RAW tab, and the vignette. Halation and grain are in filmEffects.ts;
// the preview shader (rawDevelop.ts) and `crates/photo-courier/src/effects.rs` follow these
// formulas. Sizes are relative to the picture, so the preview and the full-size file look alike.

export type Effects = { halation: number; halationSize: number; halationLights: number; halationWarmth: number; grain: number; grainSize: number; grainRough: number; vignette: number; vignetteSize: number }
export type EffectKey = keyof Effects
export const NO_EFFECTS: Effects = { halation: 0, halationSize: 40, halationLights: 50, halationWarmth: 60, grain: 0, grainSize: 35, grainRough: 50, vignette: 0, vignetteSize: 50 }

/** Each effect's amount has the effect's name as its key; `sliders` are the finer settings. */
export const EFFECT_GROUPS: { key: 'halation' | 'grain' | 'vignette'; label: string; sliders: { key: EffectKey; label: string }[] }[] = [
  { key: 'halation', label: '할레이션', sliders: [{ key: 'halationSize', label: '범위' }, { key: 'halationLights', label: '불빛 세기' }, { key: 'halationWarmth', label: '붉은 정도' }] },
  { key: 'grain', label: '그레인', sliders: [{ key: 'grainSize', label: '크기' }, { key: 'grainRough', label: '거칠기' }] },
  { key: 'vignette', label: '비네팅', sliders: [{ key: 'vignetteSize', label: '범위' }] },
]

const smooth = (x: number) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x) }

/** Brightness factor at `d`, the distance from the middle divided by half the diagonal. */
export function vignetteAt(d: number, e: Effects): number {
  const start = 0.8 - e.vignetteSize / 100 * 0.7
  return 1 - e.vignette / 100 * 0.85 * smooth((d - start) / (1 - start))
}

/** Separable Gaussian with repeated edges. */
export function blur(map: Float32Array, width: number, height: number, sigma: number): Float32Array {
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
