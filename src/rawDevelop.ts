// RAW developing: the preview side. `crates/photo-courier/src/raw.rs` makes the saved photo with
// the same formulas; change both together (tests/raw-develop.test.ts shares its sample numbers).
//
// The app hands over scene-linear V-Gamut pixels. Adjust them, encode as V-Log, then look the
// colour up in one cube that already holds the chosen look, its strength and, for looks that
// only exist for Standard, the way back from V-Log to Standard.

import { FilmTextures, FULL_TONES, GRAIN_GLSL, HALATION_GLSL, halationEdge, halationStrength, tonesOf } from './filmEffects.ts'
import type { Cube } from './lut'
import { NO_EFFECTS, type Effects } from './rawEffects.ts'
import type { Detail } from './rawDetail.ts'
import { levelZoom } from './level.ts'

export type Develop = { exposure: number; highlights: number; shadows: number; temperature: number; tint: number
  contrast: number; whites: number; blacks: number; texture: number; clarity: number; dehaze: number; vibrance: number; saturation: number
  sharpen: number; noise: number; colorNoise: number; denoise: number }
export type DevelopKey = keyof Develop
export const NEUTRAL_DEVELOP: Develop = { exposure: 0, highlights: 0, shadows: 0, temperature: 0, tint: 0, contrast: 0, whites: 0, blacks: 0, texture: 0, clarity: 0, dehaze: 0, vibrance: 0, saturation: 0, sharpen: 0, noise: 0, colorNoise: 0, denoise: 0 }
export const DEVELOP_SLIDERS: readonly { key: DevelopKey; label: string; min: number; max: number; step: number }[] = [
  { key: 'exposure', label: '노출', min: -3, max: 3, step: 0.05 },
  { key: 'contrast', label: '대비', min: -100, max: 100, step: 1 },
  { key: 'highlights', label: '하이라이트', min: -100, max: 100, step: 1 },
  { key: 'shadows', label: '섀도', min: -100, max: 100, step: 1 },
  { key: 'whites', label: '흰색 계열', min: -100, max: 100, step: 1 },
  { key: 'blacks', label: '검정 계열', min: -100, max: 100, step: 1 },
  { key: 'temperature', label: '온도', min: -100, max: 100, step: 1 },
  { key: 'tint', label: '색조', min: -100, max: 100, step: 1 },
  { key: 'texture', label: '텍스처', min: -100, max: 100, step: 1 },
  { key: 'clarity', label: '부분 대비', min: -100, max: 100, step: 1 },
  { key: 'dehaze', label: '디헤이즈', min: -100, max: 100, step: 1 },
  { key: 'vibrance', label: '생동감', min: -100, max: 100, step: 1 },
  { key: 'saturation', label: '채도', min: -100, max: 100, step: 1 },
  { key: 'sharpen', label: '선명하게', min: 0, max: 100, step: 1 },
  { key: 'noise', label: '밝기', min: 0, max: 100, step: 1 },
  { key: 'colorNoise', label: '컬러', min: 0, max: 100, step: 1 },
]
/** Preview values are stored as `linear / RANGE` in 16 bits; a DNG can have a larger range (`RawPreview.range`). */
export const RANGE = 4
export const CUBE_SIZE = 33
const LUMA = [0.2126, 0.7152, 0.0722] as const

export function developWhiteBalance(temperature: number, tint: number): [number, number, number] {
  const t = temperature / 100, i = tint / 100
  const g = [2 ** (0.5 * t), 2 ** (-0.3 * i), 2 ** (-0.5 * t)]
  const y = g[0] * LUMA[0] + g[1] * LUMA[1] + g[2] * LUMA[2]
  return [g[0] / y, g[1] / y, g[2] / y]
}

export const smooth = (x: number) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x) }

/** How bright a photo is before any adjustment, in stops from 18 % grey: its median and the
 *  level that 1 % of it is above. The tone controls work relative to these, as Lightroom's do. */
export type Tone = { middle: number; bright: number }
export const TYPICAL_TONE: Tone = { middle: -1.4, bright: 0.6 }

export function toneOf(light: Float32Array): Tone {
  if (!light.length) return TYPICAL_TONE
  const sorted = Float32Array.from(light).sort()
  const at = (part: number) => Math.log2(Math.max(sorted[Math.floor((sorted.length - 1) * part)], 1e-6) / 0.18)
  return { middle: at(0.5), bright: at(0.99) }
}

/** Light that haze adds, for a photo of this brightness. */
export const hazeOf = (tone: Tone) => 0.18 * 2 ** Math.min(1, Math.max(-5, tone.middle * 1.35 + 0.5))

/** The numbers of the tone formula for one photo. Strengths and ranges were fitted to
 *  Lightroom's results at −100 and +100 on LUMIX files. */
export function toneStages(d: Develop, tone: Tone) {
  const by = (value: number, minus: number, plus: number) => value / 100 * (value < 0 ? minus : plus)
  const middle = 0.8 * (Math.min(1, Math.max(-3, tone.middle + d.exposure)) + 1.4)
  return {
    middle,
    // Clarity upwards also steepens the whole picture around a level that follows its brightness.
    clarityUp: Math.max(0, d.clarity) / 100 * 1.9,
    clarityDown: Math.max(0, d.clarity) / 100 * 2.1,
    clarityPivot: Math.min(0, Math.max(-6, 1.9 + 3.0 * (tone.middle + d.exposure))),
    // The dark controls follow the photo's brightness less than the bright ones.
    dark: middle * 0.6,
    highlights: by(d.highlights, 1.3, 1.2),
    shadows: by(d.shadows, 1.5, 1.22),
    // Upwards, 100 brings the brightest parts to white.
    whites: by(d.whites, 0.6, Math.min(4, Math.max(0.5, 3.45 - tone.bright - d.exposure))),
    whitesFrom: d.whites < 0 ? 2.8 : 7,
    whitesOver: d.whites < 0 ? 7 : 4,
    blacks: by(d.blacks, 3.8, 1.35),
    contrastDark: by(d.contrast, 2.9, 8),
    contrastLight: by(d.contrast, 1.7, 2.6),
  }
}

export function developPixel(d: Develop, rgb: readonly number[], tone: Tone = TYPICAL_TONE): [number, number, number] {
  const wb = developWhiteBalance(d.temperature, d.tint)
  const c = [rgb[0] * wb[0], rgb[1] * wb[1], rgb[2] * wb[2]]
  let gain = 2 ** d.exposure
  const y = (c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2]) * gain
  const k = toneStages(d, tone)
  const level = Math.log2(Math.max(y, 1e-6) / 0.18)
  const steeper = k.clarityUp * smooth((level - k.clarityPivot) / 7) * smooth((1.3 - level) / 5.0) - k.clarityDown * smooth((k.clarityPivot - level) / 4.5)
  const s = level + steeper - k.middle
  const first = k.highlights * smooth((s + 2.9) / 5) + k.shadows * smooth((-0.2 - s - k.dark) / 4.5)
  // Each stage keeps darker darker, so it works on what the one before it made.
  const t = s + first
  gain *= 2 ** (steeper + first + k.whites * smooth((t + k.whitesFrom) / k.whitesOver))
  // Blacks and contrast bend each channel by itself, so steeper is also more colourful.
  const bend = (x: number) => {
    const v = Math.log2(Math.max(x * gain, 1e-6) / 0.18)
    const second = k.blacks * smooth((2.4 - v + k.middle - k.dark) / 7)
    // Contrast turns around the same grey in every photo.
    const u = v + second
    return x * gain * 2 ** (second + k.contrastLight * smooth((u - 0.3) / 3.5) - k.contrastDark * smooth((0.3 - u) / 7))
  }
  return [bend(c[0]), bend(c[1]), bend(c[2])]
}

/** A 33-point .cube with the default 0…1 domain: looks (Standard or V-Log) and camera adapters,
 *  which leave the domain lines out. */
export function parseCube(text: string): Cube {
  let size = 0
  const values: number[] = []
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/)
    if (parts[0] === 'LUT_3D_SIZE') size = Number(parts[1])
    else if (parts.length === 3 && /^[-.\d]/.test(parts[0])) values.push(Number(parts[0]), Number(parts[1]), Number(parts[2]))
  }
  if (size !== CUBE_SIZE || values.length !== size ** 3 * 3 || values.some(v => !Number.isFinite(v))) throw new Error('LUT를 읽지 못했어요.')
  return { size, table: new Float64Array(values) }
}

/** Area average of RGB16 pixels down to at most `edge` on the long side. */
export function shrinkLinear(data: Uint16Array, width: number, height: number, edge: number): { data: Uint16Array; width: number; height: number } {
  const scale = Math.max(1, Math.max(width, height) / edge)
  if (scale === 1) return { data, width, height }
  const w = Math.max(1, Math.round(width / scale)), h = Math.max(1, Math.round(height / scale))
  const out = new Uint16Array(w * h * 3)
  for (let y = 0; y < h; y++) {
    const ya = Math.floor(y * height / h), yb = Math.max(ya + 1, Math.floor((y + 1) * height / h))
    for (let x = 0; x < w; x++) {
      const xa = Math.floor(x * width / w), xb = Math.max(xa + 1, Math.floor((x + 1) * width / w))
      let r = 0, g = 0, b = 0
      for (let sy = ya; sy < yb; sy++) for (let sx = xa; sx < xb; sx++) { const i = (sy * width + sx) * 3; r += data[i]; g += data[i + 1]; b += data[i + 2] }
      const n = (yb - ya) * (xb - xa), o = (y * w + x) * 3
      out[o] = r / n + 0.5; out[o + 1] = g / n + 0.5; out[o + 2] = b / n + 0.5
    }
  }
  return { data: out, width: w, height: h }
}

/** Tetrahedral lookup, red running fastest. */
export function sampleCube(cube: Cube, r: number, g: number, b: number): [number, number, number] {
  const n = cube.size, t = cube.table
  const at = (v: number): [number, number] => { const x = Math.min(1, Math.max(0, v)) * (n - 1); const i = Math.min(Math.floor(x), n - 2); return [i, x - i] }
  const [ri, rf] = at(r), [gi, gf] = at(g), [bi, bf] = at(b)
  const order: [number, number][] = [[rf, 3], [gf, n * 3], [bf, n * n * 3]]
  order.sort((a, z) => z[0] - a[0])
  let index = ri * 3 + gi * n * 3 + bi * n * n * 3, left = 1
  const out: [number, number, number] = [0, 0, 0]
  for (let step = 0; step < 4; step++) {
    const next = step < 3 ? order[step][0] : 0, weight = left - next
    for (let k = 0; k < 3; k++) out[k] += t[index + k] * weight
    if (step < 3) { index += order[step][1]; left = next }
  }
  return out
}

function grid(fill: (r: number, g: number, b: number) => readonly number[]): Cube {
  const n = CUBE_SIZE, table = new Float64Array(n ** 3 * 3)
  let i = 0
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const v = fill(r / (n - 1), g / (n - 1), b / (n - 1))
    table[i++] = v[0]; table[i++] = v[1]; table[i++] = v[2]
  }
  return { size: n, table }
}

/** V-Log → camera Standard: the camera adapter (Standard → V-Log) turned around by repeated
 *  correction. Where V-Log holds more than Standard can show, the result clips. */
export function invertAdapter(adapter: Cube): Cube {
  return grid((r, g, b) => {
    const want = [r, g, b], x = [r, g, b]
    for (let step = 0; step < 40; step++) {
      const got = sampleCube(adapter, x[0], x[1], x[2])
      for (let k = 0; k < 3; k++) x[k] = Math.min(1, Math.max(0, x[k] + (want[k] - got[k])))
    }
    return x
  })
}

export const RENDERED_WHITE = 4.24245
/** V-Log → the colours of a finished picture (JPG, HEIF, WebP): `rendered_light` in
 *  `crates/photo-courier/src/raw.rs` turned around, so an untouched picture keeps its colours. */
export function renderedBase(): Cube {
  const back = (v: number) => {
    const light = v < 0.181 ? (v - 0.125) / 5.6 : 10 ** ((v - 0.598206) / 0.241514) - 0.00873
    let low = 0, high = 1
    for (let step = 0; step < 40; step++) { const d = (low + high) / 2; if (d * (1 + (RENDERED_WHITE - 1) * d ** 4) < light) low = d; else high = d }
    if (light <= 0) return 0
    return high <= 0.0031308 ? high * 12.92 : 1.055 * high ** (1 / 2.4) - 0.055
  }
  const line = Array.from({ length: CUBE_SIZE }, (_, i) => back(i / (CUBE_SIZE - 1)))
  const at = (v: number) => line[Math.round(v * (CUBE_SIZE - 1))]
  return grid((r, g, b) => [at(r), at(g), at(b)])
}

/** Where the colours of a photo start from. For a finished picture `toStandard` leads to its own
 *  colours and `toVlog` from them to the V-Log that a V-Log look expects. */
export type Base = { toStandard: Cube; toVlog: Cube | null }

export type LookKind = 'vlog' | 'std'

/** The one cube the preview and the saved photo use: V-Log in, finished colour out.
 *  The base alone is the picture without a look. */
export function composeCube({ toStandard, toVlog }: Base, look: { cube: Cube; kind: LookKind } | null, strength: number, grade: ((c: readonly number[]) => [number, number, number]) | null = null): Float32Array {
  const amount = look ? Math.min(1, Math.max(0, strength / 100)) : 0
  const mixed = (r: number, g: number, b: number): readonly number[] => {
    const base = sampleCube(toStandard, r, g, b)
    if (!look || !amount) return base
    const log = toVlog && look.kind === 'vlog' ? sampleCube(toVlog, base[0], base[1], base[2]) : [r, g, b]
    const full = look.kind === 'vlog' ? sampleCube(look.cube, log[0], log[1], log[2]) : sampleCube(look.cube, base[0], base[1], base[2])
    return [0, 1, 2].map(k => base[k] + (full[k] - base[k]) * amount)
  }
  const out = grid(grade ? (r, g, b) => grade(mixed(r, g, b)) : mixed)
  return Float32Array.from(out.table)
}

const VERTEX = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`

const FRAGMENT = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D; precision highp sampler3D;
uniform usampler2D image; uniform sampler3D cube;
uniform vec3 wb; uniform float range, gain, middle, dark, highlights, shadows, whites, whitesFrom, whitesOver, blacks, contrastDark, contrastLight, clarityUp, clarityDown, clarityPivot;
uniform sampler2D textureMap, clarityMap, veilMap; uniform float texture_, clarity, dehaze, haze, photoMiddle;
uniform bool lightOnly;${HALATION_GLSL}
out vec4 color;
float ramp(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
float vlog(float x) { return x < 0.01 ? 5.6 * x + 0.125 : 0.241514 * log(x + 0.00873) / log(10.0) + 0.598206; }
vec3 at(ivec3 i) { return texelFetch(cube, i, 0).rgb; }
vec3 look(vec3 p) {
  vec3 x = clamp(p, 0.0, 1.0) * ${CUBE_SIZE - 1}.0;
  vec3 i = min(floor(x), ${CUBE_SIZE - 2}.0), f = x - i;
  ivec3 c = ivec3(i), a, b;
  float hi, mid, lo;
  if (f.r >= f.g) {
    if (f.g >= f.b) { a = ivec3(1,0,0); b = ivec3(1,1,0); hi = f.r; mid = f.g; lo = f.b; }
    else if (f.r >= f.b) { a = ivec3(1,0,0); b = ivec3(1,0,1); hi = f.r; mid = f.b; lo = f.g; }
    else { a = ivec3(0,0,1); b = ivec3(1,0,1); hi = f.b; mid = f.r; lo = f.g; }
  } else {
    if (f.r >= f.b) { a = ivec3(0,1,0); b = ivec3(1,1,0); hi = f.g; mid = f.r; lo = f.b; }
    else if (f.g >= f.b) { a = ivec3(0,1,0); b = ivec3(0,1,1); hi = f.g; mid = f.b; lo = f.r; }
    else { a = ivec3(0,0,1); b = ivec3(0,1,1); hi = f.b; mid = f.g; lo = f.r; }
  }
  return at(c) * (1.0 - hi) + at(c + a) * (hi - mid) + at(c + b) * (mid - lo) + at(c + ivec3(1)) * lo;
}
float mapAt(sampler2D map, vec2 uv) {
  ivec2 size = textureSize(map, 0);
  vec2 p = clamp(uv * vec2(size) - 0.5, vec2(0.0), vec2(size - 1));
  ivec2 i = ivec2(p), j = min(i + 1, size - 1); vec2 f = p - vec2(i);
  return mix(mix(texelFetch(map, i, 0).r, texelFetch(map, ivec2(j.x, i.y), 0).r, f.x), mix(texelFetch(map, ivec2(i.x, j.y), 0).r, texelFetch(map, j, 0).r, f.x), f.y);
}
float bend(float x) {
  float v = log2(max(x, 1e-6) / 0.18);
  float second = blacks * ramp((2.4 - v + middle - dark) / 7.0);
  float u = v + second;
  return x * exp2(second + contrastLight * ramp((u - 0.3) / 3.5) - contrastDark * ramp((0.3 - u) / 7.0));
}
void main() {
  ivec2 size = textureSize(image, 0);
  ivec2 here = ivec2(int(gl_FragCoord.x), size.y - 1 - int(gl_FragCoord.y));
  vec3 c = vec3(texelFetch(image, here, 0).rgb) / 65535.0 * range;
  vec2 uv0 = (vec2(here) + 0.5) / vec2(size);
  if (dehaze != 0.0) {
    float veil = mapAt(veilMap, uv0);
    c = dehaze > 0.0 ? max(c - dehaze * 0.62 * min(veil, haze), c * 0.1) : c + (-dehaze) * 1.15 * haze;
  }
  if (texture_ != 0.0 || clarity != 0.0) {
    float around = clarity != 0.0 ? mapAt(clarityMap, uv0) : 0.0, much;
    float level0 = log2(max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-6) / 0.18);
    // Upwards the brightest parts are spared; downwards only the brighter parts get flatter.
    if (clarity > 0.0) much = around > 0.0 ? 1.45 * ramp((1.1 - level0) / 3.0) : 0.8;
    else much = around > 0.0 ? 1.2 * ramp((level0 - photoMiddle + 2.2) / 4.2) : 0.05;
    c *= exp2(texture_ * 0.8 * mapAt(textureMap, uv0) + clarity * much * around);
  }
  c *= wb;
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722)) * gain;
  float level = log2(max(y, 1e-6) / 0.18);
  float steeper = clarityUp * ramp((level - clarityPivot) / 7.0) * ramp((1.3 - level) / 5.0) - clarityDown * ramp((clarityPivot - level) / 4.5);
  float s = level + steeper - middle;
  float first = highlights * ramp((s + 2.9) / 5.0) + shadows * ramp((-0.2 - s - dark) / 4.5);
  float t = s + first;
  c *= gain * exp2(steeper + first + whites * ramp((t + whitesFrom) / whitesOver));
  c = vec3(bend(c.r), bend(c.g), bend(c.b));
  vec2 at = vec2(here) + 0.5;
  if (lightOnly) { color = vec4(raisedLight(c), 1.0); return; }
  if (halation != vec3(0.0)) c = halated(c, at / vec2(size));
  vec3 result = look(vec3(vlog(c.r), vlog(c.g), vlog(c.b)));
  color = vec4(result, 1.0);
}`

// Second pass over the developed picture: noise reduction and sharpening (matching
// effects::detail), then grain (filmEffects.ts) and vignette.
const FINISH = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D picture;
uniform float noiseAmount, colorNoise, sharpen;
uniform float vignette, vignetteSize; uniform vec4 crop; uniform vec2 turn;${GRAIN_GLSL}
out vec4 color;
float ramp(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  ivec2 size = textureSize(picture, 0);
  ivec2 here = ivec2(gl_FragCoord.xy);
  int step = max(1, int(floor(float(max(size.x, size.y)) / 2048.0 + 0.5)));
  vec3 centre = texelFetch(picture, here, 0).rgb;
  float y0 = luma(centre), light = y0;
  vec3 chroma = centre - y0;
  #define AT(i, j, s) texelFetch(picture, clamp(here + ivec2(i, j) * (s), ivec2(0), size - 1), 0).rgb
  if (noiseAmount > 0.0) {
    float sigma = 0.02 + noiseAmount * 0.1, sum = 0.0, total = 0.0;
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
      float q = luma(AT(i, j, step));
      float w = exp(-float(i * i + j * j) / 4.5) * exp(-(q - y0) * (q - y0) / (2.0 * sigma * sigma));
      sum += q * w; total += w;
    }
    light += (sum / total - y0) * noiseAmount;
  }
  if (colorNoise > 0.0) {
    vec3 sum = vec3(0.0); float total = 0.0;
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
      vec3 p = AT(i, j, step * 2); float w = exp(-float(i * i + j * j) / 4.5);
      sum += (p - luma(p)) * w; total += w;
    }
    chroma = mix(chroma, sum / total, colorNoise);
  }
  if (sharpen > 0.0) {
    float around = 0.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) around += luma(AT(i, j, step)) * float((2 - abs(i)) * (2 - abs(j))) / 16.0;
    light += sharpen * 1.5 * (y0 - around) * (1.0 - noiseAmount / 2.0);
  }
  vec3 result = clamp(chroma + light, 0.0, 1.0);
  // Upright position in the picture, top left first.
  vec2 at = vec2(float(here.x), float(size.y - 1 - here.y)) + 0.5;
  if (grain > 0.0) result = grained(result, ivec2(here.x, size.y - 1 - here.y));
  if (vignette > 0.0) {
    // Where this pixel ends up after levelling: the darker corners stay on the saved corners.
    vec2 p = at - vec2(size) / 2.0;
    p = vec2(turn.x * p.x + turn.y * p.y, turn.x * p.y - turn.y * p.x) + vec2(size) / 2.0;
    float d = length(p - crop.xy - crop.zw / 2.0) / (length(crop.zw) / 2.0);
    float start = 0.8 - vignetteSize / 100.0 * 0.7;
    result *= 1.0 - vignette / 100.0 * 0.85 * ramp((d - start) / (1.0 - start));
  }
  color = vec4(result, 1.0);
}`

/** Draws the developed preview. `create` returns null without WebGL 2. */
export class RawRenderer {
  private gl: WebGL2RenderingContext
  private program: WebGLProgram
  private finish: WebGLProgram
  private frame: WebGLFramebuffer
  private developed: WebGLTexture
  private film: FilmTextures
  private image: { data: Uint16Array; width: number; height: number } | null = null
  /** Which small copy unit 7 holds. */
  private copy = { edge: 0, width: 0, height: 0 }
  private tones = FULL_TONES
  private range = RANGE
  private white = 1
  private tone = TYPICAL_TONE

  static create(canvas: HTMLCanvasElement): RawRenderer | null {
    const gl = canvas.getContext('webgl2', { alpha: false, preserveDrawingBuffer: false })
    if (!gl) return null
    try { return new RawRenderer(gl) } catch (error) { console.error(error); return null }
  }

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    const compile = (type: number, text: string) => {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, text); gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader')
      return shader
    }
    const link = (fragment: string) => {
      const program = gl.createProgram()!
      gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX))
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment))
      gl.bindAttribLocation(program, 0, 'p')
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'link')
      return program
    }
    const program = link(FRAGMENT)
    this.program = program
    this.finish = link(FINISH)
    this.frame = gl.createFramebuffer()!
    this.developed = gl.createTexture()!
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    const at = gl.getAttribLocation(program, 'p')
    gl.enableVertexAttribArray(at)
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0)
    for (const [unit, target, name] of [[0, gl.TEXTURE_2D, 'image'], [1, gl.TEXTURE_3D, 'cube'], [3, gl.TEXTURE_2D, 'textureMap'], [4, gl.TEXTURE_2D, 'clarityMap'], [5, gl.TEXTURE_2D, 'veilMap']] as const) {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(target, gl.createTexture())
      for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(target, key, gl.NEAREST)
      gl.uniform1i(gl.getUniformLocation(program, name), unit)
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    this.setDetail(null)
    this.film = new FilmTextures(gl, 7)
    this.film.bind(program); this.film.bind(this.finish)
    gl.useProgram(this.finish)
    gl.uniform1i(gl.getUniformLocation(this.finish, 'picture'), 6)
    gl.useProgram(program)
  }

  setImage(data: Uint16Array, width: number, height: number, range = RANGE, white = range) {
    const gl = this.gl
    this.range = range; this.white = white
    this.image = { data, width, height }; this.copy.edge = 0
    gl.canvas.width = width; gl.canvas.height = height
    gl.activeTexture(gl.TEXTURE0)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16UI, width, height, 0, gl.RGB_INTEGER, gl.UNSIGNED_SHORT, data)
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_2D, this.developed)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.NEAREST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.developed, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  setCube(table: Float32Array) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE1)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, CUBE_SIZE, CUBE_SIZE, CUBE_SIZE, 0, gl.RGB, gl.FLOAT, table)
    this.tones = tonesOf(table)
  }

  private setMap(unit: number, map: { data: Float32Array; width: number; height: number } | null) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, map?.width ?? 1, map?.height ?? 1, 0, gl.RED, gl.FLOAT, map?.data ?? new Float32Array(1))
  }

  /** The maps of `detailMaps`, set with each photo; null turns texture, clarity and dehaze off. */
  setDetail(detail: Detail | null) {
    this.tone = detail?.tone ?? TYPICAL_TONE
    this.setMap(3, detail?.texture ?? null); this.setMap(4, detail?.clarity ?? null); this.setMap(5, detail?.veil ?? null)
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  draw(d: Develop, effects: Effects | null = null, crop: { x: number; y: number; width: number; height: number } | null = null, level = 0) {
    const gl = this.gl, p = this.program
    gl.useProgram(p)
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height)
    gl.uniform3fv(gl.getUniformLocation(p, 'wb'), developWhiteBalance(d.temperature, d.tint))
    gl.uniform1f(gl.getUniformLocation(p, 'gain'), 2 ** d.exposure)
    const set = (name: string, value: number) => gl.uniform1f(gl.getUniformLocation(p, name), value)
    for (const [name, value] of Object.entries(toneStages(d, this.tone))) set(name, value)
    set('range', this.range); set('haze', hazeOf(this.tone)); set('photoMiddle', this.tone.middle)
    set('texture_', d.texture / 100); set('clarity', d.clarity / 100); set('dehaze', d.dehaze / 100)
    const halates = !!effects?.halation && this.film.halates && !!this.image
    if (halates) {
      const edge = halationEdge(effects!)
      if (this.copy.edge !== edge) {
        const small = shrinkLinear(this.image!.data, this.image!.width, this.image!.height, edge)
        gl.activeTexture(gl.TEXTURE7)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16UI, small.width, small.height, 0, gl.RGB_INTEGER, gl.UNSIGNED_SHORT, small.data)
        this.copy = { edge, width: small.width, height: small.height }
      }
      this.film.setLights(p, developPixel(d, [this.white, this.white, this.white], this.tone), effects!)
      this.film.spread(this.copy.width, this.copy.height, effects!, () => {
        gl.uniform1i(gl.getUniformLocation(p, 'image'), 7); gl.uniform1i(gl.getUniformLocation(p, 'lightOnly'), 1)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        gl.uniform1i(gl.getUniformLocation(p, 'image'), 0); gl.uniform1i(gl.getUniformLocation(p, 'lightOnly'), 0)
      })
      gl.useProgram(p)
      gl.viewport(0, 0, gl.canvas.width, gl.canvas.height)
    }
    gl.uniform3fv(gl.getUniformLocation(p, 'halation'), halates ? halationStrength(effects!) : [0, 0, 0])
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    const f = this.finish
    gl.useProgram(f)
    const after = (name: string, value: number) => gl.uniform1f(gl.getUniformLocation(f, name), value)
    after('noiseAmount', d.noise / 100); after('colorNoise', d.colorNoise / 100); after('sharpen', d.sharpen / 100)
    this.film.setGrain(f, Math.max(gl.canvas.width, gl.canvas.height), this.tones, effects ?? NO_EFFECTS)
    after('vignette', effects?.vignette ?? 0); after('vignetteSize', effects?.vignetteSize ?? 0)
    gl.uniform4f(gl.getUniformLocation(f, 'crop'), crop?.x ?? 0, crop?.y ?? 0, crop?.width ?? gl.canvas.width, crop?.height ?? gl.canvas.height)
    const zoom = levelZoom(gl.canvas.width, gl.canvas.height, level), angle = level * Math.PI / 180
    gl.uniform2f(gl.getUniformLocation(f, 'turn'), zoom * Math.cos(angle), zoom * Math.sin(angle))
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }
}
