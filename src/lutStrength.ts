/** LUT strength (opacity): each output is moved back toward its own input, the same as a
 *  layer opacity in Photoshop or a LUT's effect level: out' = in + s·(out − in).
 *  Only for STD cubes, whose input is an ordinary display picture like the preview's;
 *  a V-Log cube's input is a log picture, so mixing it in would wash the result out. */
export function blendCube(text: string, strength: number): string {
  if (!(strength >= 0 && strength <= 1)) throw new Error('LUT 강도는 0~100% 사이여야 합니다.')
  if (strength === 1) return text
  const lines = text.split(/\r?\n/)
  let size = 0, min = [0, 0, 0], max = [1, 1, 1], index = 0, noted = false
  const out: string[] = []
  for (const line of lines) {
    const trimmed = line.trim()
    const parts = trimmed.split(/\s+/)
    if (/^LUT_3D_SIZE\b/.test(trimmed)) size = Number(parts[1])
    else if (/^DOMAIN_MIN\b/.test(trimmed)) min = parts.slice(1, 4).map(Number)
    else if (/^DOMAIN_MAX\b/.test(trimmed)) max = parts.slice(1, 4).map(Number)
    if (!/^[-+.\d]/.test(trimmed) || parts.length !== 3) { out.push(line); continue }
    if (!size) throw new Error('LUT 크기를 읽지 못했습니다.')
    if (!noted) { out.push(`# sosang strength ${Math.round(strength * 100)}%`); noted = true }
    const coord = [index % size, Math.floor(index / size) % size, Math.floor(index / (size * size))]
    const value = parts.map(Number)
    out.push(value.map((v, c) => {
      const input = min[c] + (max[c] - min[c]) * coord[c] / (size - 1)
      return (input + strength * (v - input)).toFixed(6)
    }).join(' '))
    index++
  }
  if (index !== size ** 3) throw new Error('LUT 값 개수가 맞지 않습니다.')
  return out.join('\n')
}

/** File name with the strength in it, so a 70% file never passes for the full look (Portra400CA70pct.cube).
 *  Letters and digits only: cameras may not list a card file with other characters in its name. */
export function strengthFilename(name: string, percent: number): string {
  return percent >= 100 ? name : name.replace(/\.(cube|zip)$/, `${percent}pct.$1`)
}
