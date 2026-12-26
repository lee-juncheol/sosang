import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { NO_COLOR } from '../src/rawColor.ts'
import { curveFunction, gradeFunction, NO_CURVE, vivid } from '../src/rawCurve.ts'
import { composeCube, developPixel, invertAdapter, NEUTRAL_DEVELOP, parseCube, renderedBase, sampleCube } from '../src/rawDevelop.ts'

// The same numbers as crates/photo-courier/src/raw.rs (matches_the_preview_formula).
test('preview formula matches the saved photo', () => {
  const d = { ...NEUTRAL_DEVELOP, exposure: 0.5, highlights: -40, shadows: 35, temperature: 25, tint: -10, contrast: 20, whites: 30, blacks: -15, clarity: 40 }
  const samples = [[[0.02, 0.03, 0.05], [0.033716, 0.054933, 0.095485]], [[0.18, 0.18, 0.18], [0.355412, 0.328130, 0.288684]], [[1.2, 0.9, 0.6], [3.111795, 2.109318, 1.147331]]]
  for (const [input, expected] of samples) developPixel(d, input, { middle: -2, bright: 0.3 }).forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 2e-4, `${input} -> ${v}`))
  assert.deepEqual(developPixel(NEUTRAL_DEVELOP, [0.1, 0.2, 0.3]).map(v => +v.toFixed(6)), [0.1, 0.2, 0.3])
})

test('turning the S1II adapter around brings Standard colours back', () => {
  const adapter = parseCube(readFileSync('public/camera-adapters/S1IIS2V.cube', 'utf8'))
  const back = invertAdapter(adapter)
  let sum = 0, n = 0
  for (let r = 0.15; r < 0.9; r += 0.15) for (let g = 0.15; g < 0.9; g += 0.15) for (let b = 0.15; b < 0.9; b += 0.15) {
    const v = sampleCube(adapter, r, g, b), s = sampleCube(back, v[0], v[1], v[2])
    sum += Math.abs(s[0] - r) + Math.abs(s[1] - g) + Math.abs(s[2] - b); n += 3
  }
  console.log('mean Standard round trip error', sum / n)
  assert.ok(sum / n < 0.03)
  const grey = sampleCube(back, 0.4233, 0.4233, 0.4233)
  assert.ok(grey[1] > 0.38 && grey[1] < 0.55, `18% grey lands at ${grey[1]}`)
  assert.equal(composeCube({ toStandard: back, toVlog: null }, null, 100).length, 33 ** 3 * 3)
})

// The light values are the same as in crates/photo-courier/src/raw.rs (a_finished_picture_becomes_light_and_keeps_its_details).
test('an untouched finished picture keeps its colours, and a V-Log look gets real V-Log', () => {
  const vlog = (x: number) => x < 0.01 ? 5.6 * x + 0.125 : 0.241514 * Math.log10(x + 0.00873) + 0.598206
  const light = (v: number) => { const d = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return d * (1 + 3.24245 * d ** 4) }
  for (const [code, expected] of [[0.2, 0.033105], [0.5, 0.215498], [0.9, 1.768899], [1, 4.24245]]) assert.ok(Math.abs(light(code) - expected) < 1e-5)
  const toStandard = renderedBase()
  const plain = { size: 33, table: composeCube({ toStandard, toVlog: null }, null, 0) as unknown as Float64Array }
  let worst = 0
  for (let r = 0; r <= 255; r += 5) for (let g = 0; g <= 255; g += 15) for (let b = 0; b <= 255; b += 15) {
    const c = [r / 255, g / 255, b / 255], [x, y, z] = c.map(v => vlog(light(v)))
    sampleCube(plain, x, y, z).forEach((v, k) => { worst = Math.max(worst, Math.abs(v - c[k]) * 255) })
  }
  assert.ok(worst < 1.5, `${worst} of 255`)
  // A V-Log look that turns V-Log back to Standard gives about the same picture again.
  const adapter = parseCube(readFileSync('public/camera-adapters/S1IIS2V.cube', 'utf8'))
  const turned = { size: 33, table: composeCube({ toStandard, toVlog: adapter }, { cube: invertAdapter(adapter), kind: 'vlog' }, 100) as unknown as Float64Array }
  for (const c of [[0.3, 0.3, 0.3], [0.6, 0.5, 0.4], [0.35, 0.45, 0.6]]) {
    const [x, y, z] = c.map(v => vlog(light(v)))
    sampleCube(turned, x, y, z).forEach((v, k) => assert.ok(Math.abs(v - c[k]) < 0.04, `${c} -> ${v}`))
  }
})

// The same as crates/photo-courier/src/raw.rs (every_tone_control_keeps_darker_darker).
test('every tone control keeps darker darker', () => {
  for (const sign of [-100, 100]) for (const other of [-100, 100]) {
    const d = { ...NEUTRAL_DEVELOP, highlights: sign, shadows: other, whites: sign, blacks: other, contrast: -sign, clarity: other }
    for (const tone of [undefined, { middle: -4, bright: -1 }, { middle: 1.5, bright: 3 }]) {
      let last = 0
      for (let i = 0; i < 200; i++) { const x = 0.0005 * 1.05 ** i, y = developPixel(d, [x, x, x], tone)[0]; assert.ok(y > last, `${x} ${JSON.stringify(d)}`); last = y }
    }
  }
})

test('the curve passes through its points and saturation -100 is grey', () => {
  const f = curveFunction([[0, 0], [0.25, 0.15], [0.75, 0.85], [1, 1]])
  assert.ok(Math.abs(f(0.25) - 0.15) < 1e-9 && Math.abs(f(0.75) - 0.85) < 1e-9)
  for (let i = 1; i <= 100; i++) assert.ok(f(i / 100) >= f((i - 1) / 100))
  assert.equal(gradeFunction({ curve: NO_CURVE, color: NO_COLOR, vibrance: 0, saturation: 0 }), null)
  const grey = gradeFunction({ curve: NO_CURVE, color: NO_COLOR, vibrance: 0, saturation: -100 })!([0.8, 0.2, 0.1])
  assert.ok(Math.abs(grey[0] - grey[1]) < 1e-9 && Math.abs(grey[1] - grey[2]) < 1e-9)
})

test('vibrance leaves grey alone and moves dull colours and blues the most', () => {
  const spread = (c: readonly number[]) => Math.max(...c) - Math.min(...c), gain = (c: number[]) => spread(vivid(c, 1)) / spread(c)
  for (const amount of [-1, -0.5, 0.5, 1]) for (const v of [0, 0.3, 1]) assert.deepEqual(vivid([v, v, v], amount), [v, v, v])
  assert.ok(gain([0.5, 0.45, 0.42]) > gain([0.8, 0.3, 0.15]) * 1.2)
  assert.ok(gain([0.4, 0.5, 0.65]) > gain([0.65, 0.5, 0.4]) * 1.1)
  assert.ok(vivid([0.4, 0.5, 0.65], 1)[1] < 0.5)
  // No jumps between neighbouring hues.
  let last = vivid([0.6, 0.4, 0.4], 1)
  for (let h = 1; h <= 720; h++) {
    const k = (n: number) => 0.5 + 0.1 * Math.max(-1, Math.min(1, 2 - Math.abs(((h / 120 + n) % 6) - 3))), c = vivid([k(3), k(1), k(5)], 1)
    if (h > 1) c.forEach((v, i) => assert.ok(Math.abs(v - last[i]) < 0.01, `${h}`))
    last = c
  }
})

test('more contrast makes colours stronger and less makes them weaker', () => {
  const spread = (contrast: number) => { const c = developPixel({ ...NEUTRAL_DEVELOP, contrast }, [0.12, 0.08, 0.05]); return c[0] / c[2] }
  assert.ok(spread(100) > spread(0) * 1.2 && spread(-100) < spread(0) * 0.95, `${spread(-100)} ${spread(0)} ${spread(100)}`)
})
