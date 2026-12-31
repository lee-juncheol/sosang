// Halation and grain after spektrafilm by Andrea Volpato (GPL-3.0). The numbers and formulas are
// those of `crates/photo-courier/src/film.rs`, which makes the saved photo; this file holds what
// the two WebGL previews share. Lengths are micrometres on 35 mm film.

export type FilmSettings = { halation: number; halationSize: number; halationLights: number; halationWarmth: number; grain: number; grainSize: number; grainRough: number }

const LONG_EDGE_UM = 35000
const WEAK = [0.08, 0.02, 0], NONE = [0.3, 0.1, 0.015]

/** Share of the light that comes back from the rear of the film, per colour. */
export function halationStrength(e: FilmSettings, grey = false): [number, number, number] {
  const low = Math.min(1, e.halation / 50), high = Math.max(0, e.halation / 50 - 1), pale = (100 - e.halationWarmth) / 40
  const at = (k: number) => (WEAK[k] * low + (NONE[k] - WEAK[k]) * high) * (k ? pale : 1)
  return grey ? [at(0), at(0), at(0)] : [at(0), at(1), at(2)]
}
export const halationSpread = (e: FilmSettings) => 2 ** ((e.halationSize - 40) / 20)
/** Long edge of the copy the light is spread in. */
export function halationEdge(e: FilmSettings): number {
  const spread = halationSpread(e)
  return spread <= 2 ? 1024 : spread <= 4 ? 512 : 256
}

/** Blown lights get back what the camera cut off, spektrafilm's `boost_highlights`; see `Lights` in film.rs. */
export const LIGHTS_FROM = 0.694, LIGHTS_CURVE = 10.304
export const lightsTimes = (e: FilmSettings) => 2 ** (e.halationLights / 100 * 6)
const LIGHTS_END = Math.exp(LIGHTS_CURVE * (1 - LIGHTS_FROM)) - LIGHTS_CURVE * (1 - LIGHTS_FROM) - 1

export const TILE = 512
/** [r←1, g←1, g←2, b←1, b←2, b←3], black to white; see film.rs. */
export const GRAIN = [
  [0, 0, 0, 0, 0, 0],
  [0.266, 0.018, 0.144, -0.029, 0.123, 0.257],
  [0.420, 0.041, 0.234, -0.028, 0.182, 0.385],
  [0.511, 0.060, 0.292, -0.027, 0.210, 0.464],
  [0.563, 0.068, 0.333, -0.026, 0.227, 0.517],
  [0.596, 0.074, 0.359, -0.030, 0.242, 0.563],
  [0.606, 0.077, 0.379, -0.029, 0.252, 0.596],
  [0.609, 0.081, 0.396, -0.031, 0.262, 0.617],
  [0.608, 0.077, 0.402, -0.034, 0.264, 0.636],
  [0.594, 0.078, 0.404, -0.038, 0.262, 0.644],
  [0.582, 0.077, 0.400, -0.028, 0.262, 0.637],
  [0.561, 0.077, 0.384, -0.031, 0.252, 0.615],
  [0.527, 0.071, 0.356, -0.024, 0.224, 0.580],
  [0.470, 0.055, 0.320, -0.025, 0.197, 0.528],
  [0.382, 0.025, 0.248, -0.041, 0.144, 0.447],
  [0.249, -0.003, 0.151, -0.049, 0.067, 0.316],
  [0, 0, 0, 0, 0, 0],
]

function mix(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}
const hash = (x: number, y: number, seed: number) => mix(mix(mix(x + seed) + y | 0) + 0x9e3779b9 | 0)
function normal(x: number, y: number, seed: number): number {
  const one = (h: number) => (h + 0.5) / 4294967296, h = hash(x, y, seed)
  return Math.sqrt(-2 * Math.log(one(h))) * Math.cos(2 * Math.PI * one(mix(h + 0x9e3779b9 | 0)))
}

const enlarged = (e: FilmSettings) => 2 ** ((e.grainSize - 35) / 32.5)
const pixelUm = (long: number, e: FilmSettings) => LONG_EDGE_UM / long / enlarged(e)
export const grainAmount = (long: number, e: FilmSettings) => e.grain / 50 / pixelUm(long, e)

let white: Float32Array | null = null
/** The noise of the three dye layers for a picture `long` pixels long, TILE×TILE×3. */
export function grainTile(long: number, e: FilmSettings): Float32Array {
  if (!white) {
    white = new Float32Array(TILE * TILE * 3)
    for (let y = 0, i = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) for (let k = 0; k < 3; k++) white[i++] = normal(x, y, k * 7919)
  }
  const sigma = 3.79 * 2 ** ((50 - e.grainRough) / 50) / pixelUm(long, e), radius = Math.ceil(sigma * 3)
  const kernel = Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)))
  const sum = kernel.reduce((a, b) => a + b, 0)
  let from = white
  for (const across of [true, false]) {
    const out = new Float32Array(from.length)
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      let r = 0, g = 0, b = 0
      for (let i = -radius; i <= radius; i++) {
        const at = (across ? y * TILE + (x + i & TILE - 1) : (y + i & TILE - 1) * TILE + x) * 3, w = kernel[i + radius]
        r += from[at] * w; g += from[at + 1] * w; b += from[at + 2] * w
      }
      const o = (y * TILE + x) * 3
      out[o] = r / sum; out[o + 1] = g / sum; out[o + 2] = b / sum
    }
    from = out
  }
  return from
}

export type Tones = { black: readonly number[]; white: readonly number[]; grey: boolean }
export const FULL_TONES: Tones = { black: [0, 0, 0], white: [1, 1, 1], grey: false }
/** The tones a cube can make. Matches `Cube::tones`. */
export function tonesOf(table: Float32Array): Tones {
  const end = table.length - 3
  let grey = true
  for (let i = 0; grey && i <= end; i += 3) grey = Math.max(table[i], table[i + 1], table[i + 2]) - Math.min(table[i], table[i + 1], table[i + 2]) < 0.03
  return { black: [table[0], table[1], table[2]], white: [table[end], table[end + 1], table[end + 2]], grey }
}

/** For the shader that has the scene light. `at` is 0…1 across the picture from the top left; the copies are bottom row first. */
export const HALATION_GLSL = `
uniform sampler2D bounce1, bounce2, bounce3; uniform vec3 halation, lightsWhite; uniform float lightsTimes;
// Values are shares of white; first what is added, then its slope.
vec2 lightsAt(float x) {
  float d = ${LIGHTS_CURVE} * (x - ${LIGHTS_FROM}), k = (lightsTimes - 1.0) / ${LIGHTS_END.toFixed(5)};
  return k * vec2(exp(d) - d - 1.0, ${LIGHTS_CURVE} * (exp(d) - 1.0));
}
float raised(float x) { return x <= ${LIGHTS_FROM} ? x : x >= 1.0 ? x * lightsTimes : x + lightsAt(x).x; }
float lowered(float y) {
  if (y <= ${LIGHTS_FROM}) return y;
  if (y >= lightsTimes) return y / lightsTimes;
  float x = 1.0;
  for (int i = 0; i < 9; i++) { vec2 more = lightsAt(x); x -= (x + more.x - y) / (1.0 + more.y); }
  return x;
}
vec3 raisedLight(vec3 light) { vec3 x = max(light, 0.0) / lightsWhite; return vec3(raised(x.r), raised(x.g), raised(x.b)) * lightsWhite; }
vec3 lightAt(sampler2D map, vec2 at) {
  ivec2 size = textureSize(map, 0);
  vec2 p = clamp(vec2(at.x, 1.0 - at.y) * vec2(size) - 0.5, vec2(0.0), vec2(size - 1));
  ivec2 i = ivec2(p), j = min(i + 1, size - 1); vec2 f = p - vec2(i);
  return mix(mix(texelFetch(map, i, 0).rgb, texelFetch(map, ivec2(j.x, i.y), 0).rgb, f.x), mix(texelFetch(map, ivec2(i.x, j.y), 0).rgb, texelFetch(map, j, 0).rgb, f.x), f.y);
}
vec3 halated(vec3 light, vec2 at) {
  vec3 sum = (raisedLight(light) + halation * (4.0 * lightAt(bounce1, at) + 2.0 * lightAt(bounce2, at) + lightAt(bounce3, at)) / 7.0) / (1.0 + halation) / lightsWhite;
  return mix(light, vec3(lowered(sum.r), lowered(sum.g), lowered(sum.b)) * lightsWhite, greaterThan(halation, vec3(0.0)));
}`

/** For the shader that has the finished colour. `here` counts pixels from the top left. */
export const GRAIN_GLSL = `
uniform sampler2D grainTile; uniform float grain; uniform vec3 black, white; uniform bool grey;
const float GRAIN[${GRAIN.length * 6}] = float[](${GRAIN.flat().map(v => v.toFixed(3)).join(', ')});
uint mixed(uint h) { h = (h ^ (h >> 16)) * 0x85ebca6bu; h = (h ^ (h >> 13)) * 0xc2b2ae35u; return h ^ (h >> 16); }
vec3 grained(vec3 c, ivec2 here) {
  uvec2 cell = uvec2(here) / ${TILE}u;
  uint start = mixed(mixed(mixed(cell.x + 5u) + cell.y) + 0x9e3779b9u);
  vec3 n = texelFetch(grainTile, ivec2((uvec2(here) + uvec2(start & ${TILE - 1}u, start >> 9 & ${TILE - 1}u)) % ${TILE}u), 0).rgb;
  for (int k = 0; k < 3; k++) {
    float span = white[k] - black[k], from = black[k];
    if (span <= 0.1) { span = 1.0; from = 0.0; }
    float level = clamp((c[k] - from) / span, 0.0, 1.0) * 16.0;
    int i = min(int(level), 15); float f = level - float(i);
    #define T(j) mix(GRAIN[i * 6 + j], GRAIN[i * 6 + 6 + j], f)
    float moved = grey || k == 1 ? T(1) * n.x + T(2) * n.y : k == 0 ? T(0) * n.x : T(3) * n.x + T(4) * n.y + T(5) * n.z;
    c[k] += moved * span * grain;
  }
  return clamp(c, 0.0, 1.0);
}`

const VERTEX = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`
const BLUR = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D from; uniform ivec2 along; uniform float sigma; out vec4 color;
void main() {
  ivec2 here = ivec2(gl_FragCoord.xy), last = textureSize(from, 0) - 1;
  int radius = max(1, int(ceil(sigma * 3.0)));
  vec3 sum = vec3(0.0); float total = 0.0;
  for (int i = -radius; i <= radius; i++) {
    float w = exp(-float(i * i) / (2.0 * sigma * sigma));
    sum += texelFetch(from, clamp(here + along * i, ivec2(0), last), 0).rgb * w; total += w;
  }
  color = vec4(sum / total, 1.0);
}`

/** The textures of both effects in one WebGL context. Vertex attribute 0 holds the full-screen strip.
 *  Uses seven texture units from `unit` on; the first is free for the small copy of the photo. */
export class FilmTextures {
  private gl: WebGL2RenderingContext
  private unit: number
  private program: WebGLProgram
  private frame: WebGLFramebuffer
  private textures: WebGLTexture[]
  private size = ''
  private tileKey = ''
  /** False where the light cannot be kept in enough detail; the preview then shows no halation. */
  readonly halates: boolean

  constructor(gl: WebGL2RenderingContext, unit: number) {
    this.gl = gl; this.unit = unit
    this.halates = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))
    const program = gl.createProgram()!
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, BLUR]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, text); gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader')
      gl.attachShader(program, shader)
    }
    gl.bindAttribLocation(program, 0, 'p')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'link')
    this.program = program
    this.frame = gl.createFramebuffer()!
    // Photo copy, three bounces, light, in between, grain.
    this.textures = Array.from({ length: 7 }, (_, i) => {
      const texture = gl.createTexture()!
      gl.activeTexture(gl.TEXTURE0 + unit + i)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.NEAREST)
      for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      return texture
    })
  }

  /** Tells a program that includes HALATION_GLSL or GRAIN_GLSL where the textures are. */
  bind(program: WebGLProgram) {
    const gl = this.gl
    gl.useProgram(program)
    ;['bounce1', 'bounce2', 'bounce3'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(program, name), this.unit + 1 + i))
    gl.uniform1i(gl.getUniformLocation(program, 'grainTile'), this.unit + 6)
  }

  /** Sets what HALATION_GLSL knows of blown lights in the program in use; `white` is the camera's white after the sliders. */
  setLights(program: WebGLProgram, white: readonly number[], e: FilmSettings) {
    this.gl.uniform3fv(this.gl.getUniformLocation(program, 'lightsWhite'), white.map(w => Math.max(w, 1e-4)))
    this.gl.uniform1f(this.gl.getUniformLocation(program, 'lightsTimes'), lightsTimes(e))
  }

  /** `draw` paints the adjusted light of the small copy; what comes back through the film follows from it. */
  spread(width: number, height: number, e: FilmSettings, draw: () => void) {
    const gl = this.gl, size = `${width}x${height}`
    if (size !== this.size) {
      for (let i = 1; i <= 5; i++) {
        gl.activeTexture(gl.TEXTURE0 + this.unit + i)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null)
      }
      this.size = size
    }
    const onto = (i: number) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.textures[i], 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    gl.viewport(0, 0, width, height)
    onto(4); draw()
    const p = this.program, at = (name: string) => gl.getUniformLocation(p, name)
    gl.useProgram(p)
    gl.uniform1f(at('sigma'), 65 * halationSpread(e) * Math.max(width, height) / LONG_EDGE_UM)
    const step = (from: number, to: number, x: number, y: number) => {
      onto(to); gl.uniform1i(at('from'), this.unit + from); gl.uniform2i(at('along'), x, y)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
    for (const [from, to] of [[4, 1], [1, 2], [2, 3]]) { step(from, 5, 1, 0); step(5, to, 0, 1) }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  /** Sets the uniforms of GRAIN_GLSL in the program in use, for a picture `long` pixels long. */
  setGrain(program: WebGLProgram, long: number, tones: Tones, e: FilmSettings) {
    const gl = this.gl, at = (name: string) => gl.getUniformLocation(program, name)
    gl.uniform1f(at('grain'), e.grain ? grainAmount(long, e) : 0)
    if (!e.grain) return
    gl.uniform3fv(at('black'), tones.black); gl.uniform3fv(at('white'), tones.white); gl.uniform1i(at('grey'), tones.grey ? 1 : 0)
    const key = `${long} ${e.grainSize} ${e.grainRough}`
    if (key === this.tileKey) return
    gl.activeTexture(gl.TEXTURE0 + this.unit + 6)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, TILE, TILE, 0, gl.RGB, gl.FLOAT, grainTile(long, e))
    this.tileKey = key
  }
}
