// Tone and colour adjustments for the photo sending view. The saved photo is made by
// `crates/photo-courier/src/adjust.rs`; the preview runs the same formula here (a WebGL shader,
// with `adjustPixel` as the plain reference). Change both together: the sample table in
// tests/courier-adjust.test.ts is also checked on the Rust side. Halation and grain are those of
// the RAW tab (filmEffects.ts and `film::Finish`).
import { FilmTextures, FULL_TONES, GRAIN_GLSL, HALATION_GLSL, halationEdge, halationStrength, type FilmSettings } from './filmEffects.ts'
import { NO_EFFECTS } from './rawEffects.ts'
import { RENDERED_WHITE } from './rawDevelop.ts'

export type Adjust = {
  exposure: number
  contrast: number
  highlights: number
  shadows: number
  temperature: number
  tint: number
  saturation: number
  /** The film effects, on top of the finished colours, run 0…100. */
} & FilmSettings
export type AdjustKey = keyof Adjust

export const NEUTRAL: Adjust = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, temperature: 0, tint: 0, saturation: 0,
  halation: 0, halationSize: NO_EFFECTS.halationSize, halationLights: NO_EFFECTS.halationLights, halationWarmth: NO_EFFECTS.halationWarmth,
  grain: 0, grainSize: NO_EFFECTS.grainSize, grainRough: NO_EFFECTS.grainRough }

/** Slider order and ranges. Exposure is in EV; the rest run −100…+100. */
export const SLIDERS: readonly { key: AdjustKey; label: string; min: number; max: number; step: number }[] = [
  { key: 'exposure', label: '노출', min: -3, max: 3, step: 0.05 },
  { key: 'contrast', label: '대비', min: -100, max: 100, step: 1 },
  { key: 'highlights', label: '하이라이트', min: -100, max: 100, step: 1 },
  { key: 'shadows', label: '섀도', min: -100, max: 100, step: 1 },
  { key: 'temperature', label: '온도', min: -100, max: 100, step: 1 },
  { key: 'tint', label: '색조', min: -100, max: 100, step: 1 },
  { key: 'saturation', label: '채도', min: -100, max: 100, step: 1 },
]

/** Whether the photo stays as it is. The finer settings of an effect that is off change nothing. */
export function isNeutral(a: Adjust | undefined): boolean {
  return !a || SLIDERS.every(s => a[s.key] === 0) && !a.halation && !a.grain
}

/** Only the sliders that moved, for sending to the app and storing per photo. */
export function changed(a: Adjust): Partial<Adjust> {
  const out: Partial<Adjust> = {}
  for (const key of Object.keys(NEUTRAL) as AdjustKey[]) if (a[key] !== NEUTRAL[key]) out[key] = a[key]
  return out
}

export function formatAdjust(key: AdjustKey, value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return key === 'exposure' ? `${sign}${Math.abs(value).toFixed(2)}` : `${sign}${Math.abs(Math.round(value))}`
}

const LUMA = [0.2126, 0.7152, 0.0722] as const
const toLinear = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
const toSrgb = (v: number) => { v = Math.min(1, Math.max(0, v)); return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055 }
const luma = (c: number[]) => c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2]
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

export function whiteBalance(temperature: number, tint: number): [number, number, number] {
  const t = temperature / 100, n = tint / 100
  const gains = [2 ** (0.4 * t + 0.2 * n), 2 ** (-0.4 * n), 2 ** (-0.4 * t + 0.2 * n)]
  const y = luma(gains)
  return [gains[0] / y, gains[1] / y, gains[2] / y]
}

/** One colour, channels 0…1 in sRGB. Mirrors `pixel` in adjust.rs. */
export function adjustPixel(a: Adjust, rgb: readonly [number, number, number]): [number, number, number] {
  const wb = whiteBalance(a.temperature, a.tint)
  const gain = 2 ** a.exposure
  const c = rgb.map((v, i) => toSrgb(toLinear(v) * wb[i] * gain))
  let l = luma(c)
  const s = a.shadows / 100, h = a.highlights / 100
  const delta = s * 2.37 * l * (1 - l) ** 3 + h * 2.37 * l ** 3 * (1 - l)
  for (let i = 0; i < 3; i++) c[i] = clamp01(c[i] + delta)
  const k = a.contrast / 100
  for (let i = 0; i < 3; i++) { const v = c[i]; c[i] = k >= 0 ? v + (v * v * (3 - 2 * v) - v) * k : v + k * 0.5 * (v - 0.5) }
  l = luma(c)
  const amount = 1 + a.saturation / 100
  return [clamp01(l + (c[0] - l) * amount), clamp01(l + (c[1] - l) * amount), clamp01(l + (c[2] - l) * amount)]
}

const WHITE = RENDERED_WHITE - 1
export type Pixels = { data: Uint8Array | Uint8ClampedArray; width: number; height: number }

/** Scene light of a finished value, highlights spread upwards, and the way back. */
const toLight = (v: number) => { const d = toLinear(v); return d * (1 + WHITE * d ** 4) }
function fromLight(light: number): number {
  let d = clamp01(light)
  for (let i = 0; i < 8; i++) d -= (d * (1 + WHITE * d ** 4) - light) / (1 + 5 * WHITE * d ** 4)
  return toSrgb(d)
}

/** A copy at most `edge` long that averages light, not values. Matches `small` in film.rs. */
export function shrink({ data, width, height }: Pixels, edge: number): Pixels {
  const longest = Math.max(width, height)
  if (longest <= edge) return { data, width, height }
  const w = Math.max(1, Math.round(width * edge / longest)), h = Math.max(1, Math.round(height * edge / longest))
  const out = new Uint8Array(w * h * 4).fill(255), light = Float32Array.from({ length: 256 }, (_, v) => toLight(v / 255))
  const covered = (i: number, n: number, m: number) => {
    const from = i * m / n, to = (i + 1) * m / n, first = Math.floor(from)
    return Array.from({ length: Math.min(m, Math.ceil(to)) - first }, (_, k) => [first + k, (Math.min(to, first + k + 1) - Math.max(from, first + k)) * n / m] as const)
  }
  const across = Array.from({ length: w }, (_, x) => covered(x, w, width)), sum = new Float32Array(w * 3)
  for (let y = 0; y < h; y++) {
    sum.fill(0)
    for (const [sy, share] of covered(y, h, height)) for (let x = 0; x < w; x++) for (const [sx, part] of across[x]) {
      const at = (sy * width + sx) * 4, weight = share * part
      sum[x * 3] += light[data[at]] * weight; sum[x * 3 + 1] += light[data[at + 1]] * weight; sum[x * 3 + 2] += light[data[at + 2]] * weight
    }
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) out[(y * w + x) * 4 + k] = Math.floor(fromLight(sum[x * 3 + k]) * 255 + 0.5)
  }
  return { data: out, width: w, height: h }
}

/** Whether the photo is, or becomes, black and white. Matches `Finish::new`. */
export function isGrey({ data }: Pixels, a: Adjust): boolean {
  if (a.saturation <= -100) return true
  if (a.temperature || a.tint) return false
  for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 6) return false
  return true
}

const VERTEX = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`

const FRAGMENT = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D image; uniform bool lightOnly;
uniform vec3 wb; uniform float gain, shadows, highlights, contrast, saturation;
in vec2 uv; out vec4 color;${HALATION_GLSL}${GRAIN_GLSL}
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec3 toLinear(vec3 v) { return mix(v / 12.92, pow((v + 0.055) / 1.055, vec3(2.4)), step(0.04045, v)); }
vec3 toSrgb(vec3 v) { v = clamp(v, 0.0, 1.0); return mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, v)); }
vec3 spread(vec3 d) { return d * (1.0 + ${WHITE.toFixed(5)} * d * d * d * d); }
void main() {
  vec3 c = toSrgb(toLinear(texture(image, uv).rgb) * wb * gain);
  float l = dot(c, LUMA);
  float d = shadows * 2.37 * l * pow(1.0 - l, 3.0) + highlights * 2.37 * pow(l, 3.0) * (1.0 - l);
  c = clamp(c + d, 0.0, 1.0);
  c = contrast >= 0.0 ? c + (c * c * (3.0 - 2.0 * c) - c) * contrast : c + contrast * 0.5 * (c - 0.5);
  l = dot(c, LUMA);
  c = clamp(l + (c - l) * (1.0 + saturation), 0.0, 1.0);
  if (lightOnly) { color = vec4(raisedLight(spread(toLinear(c))), 1.0); return; }
  if (halation != vec3(0.0)) {
    vec3 light = halated(spread(toLinear(c)), uv);
    vec3 d = clamp(light, 0.0, 1.0);
    for (int i = 0; i < 8; i++) d -= (spread(d) - light) / (1.0 + ${(5 * WHITE).toFixed(5)} * d * d * d * d);
    c = toSrgb(d);
  }
  if (grain > 0.0) c = grained(c, ivec2(uv * vec2(textureSize(image, 0))));
  color = vec4(c, 1.0);
}`

/** Draws one photo with adjustments into a canvas. `null` when WebGL 2 is not available. */
export class AdjustRenderer {
  private gl: WebGL2RenderingContext
  private program: WebGLProgram
  private texture: WebGLTexture
  private film: FilmTextures
  /** The small copy of the photo; unit 1 holds it. */
  private small: Pixels | null = null
  private smallEdge = 0
  private glowKey = ''
  private source: TexImageSource | null = null

  static create(canvas: HTMLCanvasElement): AdjustRenderer | null {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: false })
    if (!gl) return null
    try { return new AdjustRenderer(gl) } catch { return null }
  }

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    const compile = (type: number, text: string) => {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, text); gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader')
      return shader
    }
    const program = gl.createProgram()!
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT))
    gl.bindAttribLocation(program, 0, 'p')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'link')
    this.program = program
    gl.useProgram(program)
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    const at = gl.getAttribLocation(program, 'p')
    gl.enableVertexAttribArray(at)
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0)
    this.film = new FilmTextures(gl, 1)
    this.film.bind(program)
    this.texture = gl.createTexture()!
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
  }

  setImage(image: HTMLImageElement | ImageBitmap) {
    if (this.source === image) return
    const gl = this.gl
    gl.canvas.width = image.width; gl.canvas.height = image.height
    gl.activeTexture(gl.TEXTURE0)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    this.source = image
    this.small = null; this.glowKey = ''
  }

  /** The photo at most `edge` long, as the shader reads it, in its own colour profile. */
  private shrunk(edge: number): Pixels {
    if (this.small && this.smallEdge === edge) return this.small
    const gl = this.gl, { width, height } = gl.canvas
    const frame = gl.createFramebuffer(), data = new Uint8Array(width * height * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, 0)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.deleteFramebuffer(frame)
    const small = shrink({ data, width, height }, edge)
    gl.activeTexture(gl.TEXTURE1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, small.width, small.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, small.data instanceof Uint8Array ? small.data : new Uint8Array(small.data))
    this.smallEdge = edge
    return this.small = small
  }

  draw(a: Adjust) {
    const gl = this.gl, p = this.program, edge = halationEdge(a)
    const at = (name: string) => gl.getUniformLocation(p, name)
    gl.useProgram(p)
    gl.uniform3fv(at('wb'), whiteBalance(a.temperature, a.tint))
    gl.uniform1f(at('gain'), 2 ** a.exposure)
    gl.uniform1f(at('shadows'), a.shadows / 100)
    gl.uniform1f(at('highlights'), a.highlights / 100)
    gl.uniform1f(at('contrast'), a.contrast / 100)
    gl.uniform1f(at('saturation'), a.saturation / 100)
    const grey = (a.halation > 0 || a.grain > 0) && isGrey(this.shrunk(edge), a), halates = a.halation > 0 && this.film.halates
    // The light follows the tone sliders, but not the halation's own strength.
    const key = [...SLIDERS.map(s => a[s.key]), a.halationSize, a.halationLights].join()
    if (halates) this.film.setLights(p, adjustPixel(a, [1, 1, 1]).map(toLight), a)
    if (halates && key !== this.glowKey) {
      const small = this.shrunk(edge)
      this.film.spread(small.width, small.height, a, () => {
        gl.uniform1i(at('image'), 1); gl.uniform1i(at('lightOnly'), 1)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        gl.uniform1i(at('image'), 0); gl.uniform1i(at('lightOnly'), 0)
      })
      gl.useProgram(p)
      this.glowKey = key
    }
    gl.uniform3fv(at('halation'), halates ? halationStrength(a, grey) : [0, 0, 0])
    this.film.setGrain(p, Math.max(gl.canvas.width, gl.canvas.height), { ...FULL_TONES, grey }, a)
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
