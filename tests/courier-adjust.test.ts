import test from 'node:test'
import assert from 'node:assert/strict'
import { adjustPixel, changed, formatAdjust, isGrey, isNeutral, NEUTRAL, shrink, type Adjust } from '../src/courierAdjust.ts'

const run = (a: Adjust, rgb: [number, number, number]) => adjustPixel(a, [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255]).map(v => Math.round(v * 255))

test('neutral settings change nothing', () => {
  for (const rgb of [[0, 0, 0], [12, 128, 250], [255, 255, 255]] as [number, number, number][]) assert.deepEqual(run(NEUTRAL, rgb), rgb)
  assert.equal(isNeutral(NEUTRAL), true)
  assert.deepEqual(changed({ ...NEUTRAL, tint: -4 }), { tint: -4 })
})

// Same table as `matches_the_shared_samples` in crates/photo-courier/src/adjust.rs.
test('preview formula matches the saved photo within 1', () => {
  const a: Adjust = { ...NEUTRAL, exposure: 0.5, contrast: 30, highlights: -40, shadows: 35, temperature: 25, tint: -10, saturation: 20 }
  const samples: [[number, number, number], number[]][] = [[[30, 60, 90], [43, 87, 127]], [[128, 128, 128], [143, 140, 130]], [[240, 200, 160], [247, 225, 156]]]
  for (const [input, want] of samples) run(a, input).forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= 1, `${input} → ${run(a, input)} vs ${want}`))
})

test('values read with a sign', () => {
  assert.equal(formatAdjust('exposure', 0.5), '+0.50')
  assert.equal(formatAdjust('exposure', -1.25), '−1.25')
  assert.equal(formatAdjust('contrast', 0), '0')
  assert.equal(formatAdjust('tint', -12), '−12')
})

test('halation and grain count as changes, and a black and white photo is told apart', () => {
  assert.equal(isNeutral({ ...NEUTRAL, halation: 100 }), false)
  assert.deepEqual(changed({ ...NEUTRAL, grain: 12 }), { grain: 12 })
  assert.equal(isNeutral({ ...NEUTRAL, halationSize: 90 }), true)
  assert.deepEqual(changed({ ...NEUTRAL, halation: 50, halationSize: 90, grainRough: 50 }), { halation: 50, halationSize: 90 })
  const photo = (r: number) => ({ data: new Uint8Array([90, 90, 90, 255, r, 60, 60, 255]), width: 2, height: 1 })
  assert.deepEqual([isGrey(photo(63), NEUTRAL), isGrey(photo(80), NEUTRAL), isGrey(photo(80), { ...NEUTRAL, saturation: -100 }), isGrey(photo(63), { ...NEUTRAL, tint: 5 })], [true, false, true, false])
})

// The same picture and numbers as `a_small_copy_keeps_the_light` in film.rs.
test('the small copy keeps the light', () => {
  const data = new Uint8Array(1536 * 3 * 4).map((_, i) => [20, 255, 90][(i >> 2) % 3])
  const small = shrink({ data, width: 1536, height: 3 }, 1024)
  assert.deepEqual([small.width, small.height, small.data[0], small.data[4]], [1024, 2, 222, 224])
})
