import test from 'node:test'
import assert from 'node:assert/strict'
import { bandWeights, colorFunction, NO_COLOR } from '../src/rawColor.ts'

const close = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6)

test('nothing set changes nothing', () => {
  assert.equal(colorFunction(NO_COLOR), null)
  assert.deepEqual(bandWeights(7), [0, 1, 0.5])
  assert.deepEqual(bandWeights(336), [7, 0, 0.5])
})

test('the mixer moves only its own colour and leaves grey', () => {
  const f = colorFunction({ ...NO_COLOR, mixer: { blue: { saturation: -100 } } })!
  const blue = f([0.1, 0.36, 0.8]), red = f([0.8, 0.1, 0.1])
  assert.ok(Math.abs(blue[0] - blue[2]) < 0.01, `${blue}`)
  assert.ok(close(red, [0.8, 0.1, 0.1]))
  assert.ok(close(f([0.4, 0.4, 0.4]), [0.4, 0.4, 0.4]))
})

test('calibration saturation works both ways and foliage follows the green band', () => {
  const more = colorFunction({ ...NO_COLOR, calibration: { red: { saturation: 60 } } })!, less = colorFunction({ ...NO_COLOR, calibration: { red: { saturation: -60 } } })!
  const spread = (c: number[]) => Math.max(...c) - Math.min(...c)
  assert.ok(spread(more([0.6, 0.3, 0.3])) > 0.35 && spread(less([0.6, 0.3, 0.3])) < 0.25)
  assert.ok(close(more([0.5, 0.5, 0.5]), [0.5, 0.5, 0.5]))
  const leaf = colorFunction({ ...NO_COLOR, mixer: { green: { saturation: -100 } } })!([0.2, 0.25, 0.1])
  assert.ok(spread(leaf) < 0.05, `${leaf}`)
})

test('grading the shadows tints dark more than bright', () => {
  const f = colorFunction({ ...NO_COLOR, grading: { shadows: { hue: 240, saturation: 100 } } })!
  const dark = f([0.1, 0.1, 0.1]), bright = f([0.9, 0.9, 0.9])
  assert.ok(dark[2] - dark[0] > 0.1 && bright[2] - bright[0] < 0.01, `${dark} ${bright}`)
})

test('calibration keeps grey grey and turns the red primary', () => {
  const f = colorFunction({ ...NO_COLOR, calibration: { red: { hue: 100 } } })!
  assert.ok(close(f([0.5, 0.5, 0.5]), [0.5, 0.5, 0.5]))
  const red = f([0.8, 0.1, 0.1])
  assert.ok(red[1] > 0.15, `${red}`)
})
