// Maps for texture, clarity and dehaze, made once per photo from the unadjusted picture so that
// exposure and white balance do not change them. `crates/photo-courier/src/effects.rs` makes the
// same maps for the saved file.
import { hazeOf, RANGE, shrinkLinear, smooth, toneOf, type Develop, type Tone } from './rawDevelop.ts'

export type Map2 = { data: Float32Array; width: number; height: number }
export type Detail = { texture: Map2; clarity: Map2; veil: Map2; tone: Tone }
export const TEXTURE_EDGE = 1536
export const CLARITY_EDGE = 512

/** Gaussian with repeated edges. */
export function blurMap(map: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3))
  const kernel = Float64Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)))
  const sum = kernel.reduce((a, b) => a + b, 0)
  const pass = (from: Float32Array, dx: number, dy: number) => {
    const out = new Float32Array(width * height)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let total = 0
      for (let i = -radius; i <= radius; i++) {
        const sx = x + dx * i, sy = y + dy * i
        total += from[(sy < 0 ? 0 : sy >= height ? height - 1 : sy) * width + (sx < 0 ? 0 : sx >= width ? width - 1 : sx)] * kernel[i + radius]
      }
      out[y * width + x] = total / sum
    }
    return out
  }
  return pass(pass(map, 1, 0), 0, 1)
}

/** What surrounds each place without crossing strong edges (a guided filter), so that a bright
 *  sky gets no glow along a dark roof. `keep` is the variance, in stops², that counts as an edge. */
export function surroundings(light: Float32Array, width: number, height: number, sigma: number, keep: number): Float32Array {
  const mean = blurMap(light, width, height, sigma), square = blurMap(light.map(v => v * v), width, height, sigma)
  const follow = mean.map((m, i) => { const spread = Math.max(0, square[i] - m * m); return spread * spread / (spread * spread + keep * keep) })
  const a = blurMap(follow, width, height, sigma), b = blurMap(mean.map((m, i) => m * (1 - follow[i])), width, height, sigma)
  return light.map((v, i) => a[i] * v + b[i])
}

/** How much brighter (in stops) each place is than its surroundings, and the haze there. `wider` is
 *  the picture at `CLARITY_EDGE`; the app hands over the one the saved photo uses. */
export function detailMaps(data: Uint16Array, width: number, height: number, wider: { data: Uint16Array; width: number; height: number; range?: number } = shrinkLinear(data, width, height, CLARITY_EDGE)): Detail {
  const range = wider.range ?? RANGE
  const local = (small: ReturnType<typeof shrinkLinear>, sigma: number, keep = 0) => {
    const n = small.width * small.height
    const light = new Float32Array(n), plain = new Float32Array(n), dark = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const r = small.data[i * 3] / 65535 * range, g = small.data[i * 3 + 1] / 65535 * range, b = small.data[i * 3 + 2] / 65535 * range
      plain[i] = r * 0.2126 + g * 0.7152 + b * 0.0722
      light[i] = Math.log2(plain[i] + 0.005)
      dark[i] = Math.min(r, g, b)
    }
    const size = sigma * Math.max(small.width, small.height)
    const around = keep ? surroundings(light, small.width, small.height, size, keep) : blurMap(light, small.width, small.height, size)
    const out = light.map((v, i) => Math.min(1, Math.max(-1, v - around[i])))
    return { map: { data: out, width: small.width, height: small.height }, dark, plain, width: small.width, height: small.height }
  }
  const fine = local(shrinkLinear(data, width, height, TEXTURE_EDGE), 0.0015), wide = local(wider, 0.012, 0.75)
  return { texture: fine.map, clarity: wide.map, veil: { data: blurMap(wide.dark, wide.width, wide.height, 0.03 * Math.max(wide.width, wide.height)), width: wide.width, height: wide.height }, tone: toneOf(wide.plain) }
}

function mapAt({ data, width, height }: Map2, u: number, v: number): number {
  const x = Math.min(width - 1, Math.max(0, u * width - 0.5)), y = Math.min(height - 1, Math.max(0, v * height - 0.5))
  const ix = Math.floor(x), iy = Math.floor(y), jx = Math.min(ix + 1, width - 1), jy = Math.min(iy + 1, height - 1), fx = x - ix, fy = y - iy
  return (data[iy * width + ix] * (1 - fx) + data[iy * width + jx] * fx) * (1 - fy) + (data[jy * width + ix] * (1 - fx) + data[jy * width + jx] * fx) * fy
}

/** Dehaze, texture and clarity on one scene-linear pixel at `(u, v)`, each 0…1 across the picture.
 *  The preview shader and `Detail::apply` in effects.rs do the same. */
export function applyDetail(detail: Detail, rgb: readonly number[], u: number, v: number, d: Develop): [number, number, number] {
  let [r, g, b] = rgb
  const dehaze = d.dehaze / 100, texture = d.texture / 100, clarity = d.clarity / 100
  if (dehaze) {
    const haze = hazeOf(detail.tone)
    if (dehaze > 0) { const less = dehaze * 0.62 * Math.min(mapAt(detail.veil, u, v), haze); r = Math.max(r - less, r * 0.1); g = Math.max(g - less, g * 0.1); b = Math.max(b - less, b * 0.1) }
    else { const more = -dehaze * 1.15 * haze; r += more; g += more; b += more }
  }
  if (texture || clarity) {
    const around = clarity ? mapAt(detail.clarity, u, v) : 0
    const level = Math.log2(Math.max(r * 0.2126 + g * 0.7152 + b * 0.0722, 1e-6) / 0.18)
    const much = clarity > 0 ? (around > 0 ? 1.45 * smooth((1.1 - level) / 3) : 0.8) : around > 0 ? 1.2 * smooth((level - detail.tone.middle + 2.2) / 4.2) : 0.05
    const gain = 2 ** ((texture ? texture * 0.8 * mapAt(detail.texture, u, v) : 0) + clarity * much * around)
    r *= gain; g *= gain; b *= gain
  }
  return [r, g, b]
}
