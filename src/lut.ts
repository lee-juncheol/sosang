export interface Cube { size: number; table: Float64Array }

export function parseStdCube(text: string): Cube {
  let size = 0, style = '', min = '', max = ''
  const values: number[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('#LUMIXPHOTOSTYLE ')) style = line.split(/\s+/)[1]
    if (!line || line.startsWith('#') || line.startsWith('TITLE ')) continue
    const [tag, ...parts] = line.split(/\s+/)
    if (tag === 'LUT_3D_SIZE') size = Number(parts[0])
    else if (tag === 'DOMAIN_MIN') min = parts.map(Number).join(',')
    else if (tag === 'DOMAIN_MAX') max = parts.map(Number).join(',')
    else {
      const row = [tag, ...parts].map(Number)
      if (row.length !== 3 || row.some(n => !Number.isFinite(n) || n < 0 || n > 1)) throw new Error('잘못된 LUT 데이터입니다.')
      values.push(...row)
    }
  }
  if (style !== 'STD' || size !== 33 || min !== '0,0,0' || max !== '1,1,1' || values.length !== size ** 3 * 3) throw new Error('지원하지 않는 STD LUT입니다.')
  return { size, table: new Float64Array(values) }
}

// .cube rows run R fastest: table[B, G, R, channel]. Six tetrahedra
// share 000 → 111. No additional gamma, exposure, or V-Log conversion.
export function applyStdLut(pixels: Uint8ClampedArray, cube: Cube): Uint8ClampedArray {
  if (pixels.length % 4) throw new Error('잘못된 이미지 데이터입니다.')
  const { size: n, table: t } = cube
  const output = new Uint8ClampedArray(pixels.length)
  const sr = 3, sg = n * 3, sb = n * n * 3, sw = sr + sg + sb
  // A channel has 256 possible values: look up its cell and position in it.
  const cell = new Int32Array(256), part = new Float64Array(256)
  for (let v = 0; v < 256; v++) {
    const at = v / 255 * (n - 1)
    cell[v] = Math.min(Math.floor(at), n - 2); part[v] = at - cell[v]
  }
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
    const fr = part[r], fg = part[g], fb = part[b]
    const base = cell[r] * sr + cell[g] * sg + cell[b] * sb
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
    const w0 = 1 - high, w1 = high - middle, w2 = middle - low
    const p1 = base + first, p2 = base + second, p3 = base + sw
    // Values are 0…1, so adding a half and cutting the fraction rounds like Math.round.
    output[i] = (255 * (t[base] * w0 + t[p1] * w1 + t[p2] * w2 + t[p3] * low) + 0.5) | 0
    output[i + 1] = (255 * (t[base + 1] * w0 + t[p1 + 1] * w1 + t[p2 + 1] * w2 + t[p3 + 1] * low) + 0.5) | 0
    output[i + 2] = (255 * (t[base + 2] * w0 + t[p1 + 2] * w1 + t[p2 + 2] * w2 + t[p3 + 2] * low) + 0.5) | 0
    output[i + 3] = pixels[i + 3]
  }
  return output
}
