// Tone and colour adjustments for the photo sending view. The saved photo is made by
// `crates/photo-courier/src/adjust.rs`; the preview runs the same formula here (a WebGL shader,
// with `adjustPixel` as the plain reference). Change both together: the sample table in
// tests/courier-adjust.test.ts is also checked on the Rust side.

export type Adjust = {
  exposure: number
  contrast: number
  highlights: number
  shadows: number
  temperature: number
  tint: number
  saturation: number
}
export type AdjustKey = keyof Adjust

export const NEUTRAL: Adjust = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, temperature: 0, tint: 0, saturation: 0 }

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

export function isNeutral(a: Adjust | undefined): boolean {
  return !a || SLIDERS.every(s => a[s.key] === 0)
}

/** Only the sliders that moved, for sending to the app and storing per photo. */
export function changed(a: Adjust): Partial<Adjust> {
  const out: Partial<Adjust> = {}
  for (const s of SLIDERS) if (a[s.key] !== 0) out[s.key] = a[s.key]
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

const VERTEX = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D image;
uniform vec3 wb; uniform float gain, shadows, highlights, contrast, saturation;
in vec2 uv; out vec4 color;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec3 toLinear(vec3 v) { return mix(v / 12.92, pow((v + 0.055) / 1.055, vec3(2.4)), step(0.04045, v)); }
vec3 toSrgb(vec3 v) { v = clamp(v, 0.0, 1.0); return mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, v)); }
void main() {
  vec3 c = toSrgb(toLinear(texture(image, uv).rgb) * wb * gain);
  float l = dot(c, LUMA);
  float d = shadows * 2.37 * l * pow(1.0 - l, 3.0) + highlights * 2.37 * pow(l, 3.0) * (1.0 - l);
  c = clamp(c + d, 0.0, 1.0);
  c = contrast >= 0.0 ? c + (c * c * (3.0 - 2.0 * c) - c) * contrast : c + contrast * 0.5 * (c - 0.5);
  l = dot(c, LUMA);
  color = vec4(clamp(l + (c - l) * (1.0 + saturation), 0.0, 1.0), 1.0);
}`

/** Draws one photo with adjustments into a canvas. `null` when WebGL 2 is not available. */
export class AdjustRenderer {
  private gl: WebGL2RenderingContext
  private program: WebGLProgram
  private texture: WebGLTexture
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
    this.texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
  }

  setImage(image: HTMLImageElement | ImageBitmap) {
    if (this.source === image) return
    const gl = this.gl
    gl.canvas.width = image.width; gl.canvas.height = image.height
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    this.source = image
  }

  draw(a: Adjust) {
    const gl = this.gl, p = this.program
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height)
    gl.uniform3fv(gl.getUniformLocation(p, 'wb'), whiteBalance(a.temperature, a.tint))
    gl.uniform1f(gl.getUniformLocation(p, 'gain'), 2 ** a.exposure)
    gl.uniform1f(gl.getUniformLocation(p, 'shadows'), a.shadows / 100)
    gl.uniform1f(gl.getUniformLocation(p, 'highlights'), a.highlights / 100)
    gl.uniform1f(gl.getUniformLocation(p, 'contrast'), a.contrast / 100)
    gl.uniform1f(gl.getUniformLocation(p, 'saturation'), a.saturation / 100)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
