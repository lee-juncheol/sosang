import test from 'node:test'
import assert from 'node:assert/strict'
import { adjustPixel, changed, formatAdjust, isNeutral, NEUTRAL, type Adjust } from '../src/courierAdjust.ts'

const run = (a: Adjust, rgb: [number, number, number]) => adjustPixel(a, [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255]).map(v => Math.round(v * 255))

test('neutral settings change nothing', () => {
  for (const rgb of [[0, 0, 0], [12, 128, 250], [255, 255, 255]] as [number, number, number][]) assert.deepEqual(run(NEUTRAL, rgb), rgb)
  assert.equal(isNeutral(NEUTRAL), true)
  assert.deepEqual(changed({ ...NEUTRAL, tint: -4 }), { tint: -4 })
})

// Same table as `matches_the_shared_samples` in crates/photo-courier/src/adjust.rs.
test('preview formula matches the saved photo within 1', () => {
  const a: Adjust = { exposure: 0.5, contrast: 30, highlights: -40, shadows: 35, temperature: 25, tint: -10, saturation: 20 }
  const samples: [[number, number, number], number[]][] = [[[30, 60, 90], [43, 87, 127]], [[128, 128, 128], [143, 140, 130]], [[240, 200, 160], [247, 225, 156]]]
  for (const [input, want] of samples) run(a, input).forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= 1, `${input} → ${run(a, input)} vs ${want}`))
})

test('values read with a sign', () => {
  assert.equal(formatAdjust('exposure', 0.5), '+0.50')
  assert.equal(formatAdjust('exposure', -1.25), '−1.25')
  assert.equal(formatAdjust('contrast', 0), '0')
  assert.equal(formatAdjust('tint', -12), '−12')
})
