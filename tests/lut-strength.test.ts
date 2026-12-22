import test from 'node:test'
import assert from 'node:assert/strict'
import { blendCube, strengthFilename } from '../src/lutStrength.ts'
import { parseStdCube } from '../src/lut.ts'

// 2×2×2 cube that inverts every channel; at 50% it becomes flat grey 0.5.
const N = 2
const invert = ['TITLE "invert"', '#LUMIXPHOTOSTYLE STD', `LUT_3D_SIZE ${N}`, 'DOMAIN_MIN 0.0 0.0 0.0', 'DOMAIN_MAX 1.0 1.0 1.0']
for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) invert.push([1 - r, 1 - g, 1 - b].map(v => v.toFixed(6)).join(' '))
const text = invert.join('\n') + '\n'

test('LUT strength mixes each output back toward its own input', () => {
  assert.equal(blendCube(text, 1), text)
  const half = blendCube(text, 0.5).split('\n')
  assert.ok(half.includes('# sosang strength 50%'))
  assert.ok(half.includes('#LUMIXPHOTOSTYLE STD'))
  assert.deepEqual(half.filter(l => /^\d/.test(l)), Array(8).fill('0.500000 0.500000 0.500000'))
  const zero = blendCube(text, 0).split('\n').filter(l => /^\d/.test(l))
  assert.equal(zero[1], '1.000000 0.000000 0.000000') // red runs fastest
  assert.equal(zero[7], '1.000000 1.000000 1.000000')
  assert.throws(() => blendCube(text, 1.5))
})

test('a blended 33-point STD cube still parses for the preview', () => {
  const lines = ['#LUMIXPHOTOSTYLE STD', 'LUT_3D_SIZE 33', 'DOMAIN_MIN 0.0 0.0 0.0', 'DOMAIN_MAX 1.0 1.0 1.0']
  for (let b = 0; b < 33; b++) for (let g = 0; g < 33; g++) for (let r = 0; r < 33; r++) lines.push(`${(r / 32) ** 2} ${g / 32} ${(b / 32) ** 0.5}`)
  assert.doesNotThrow(() => parseStdCube(blendCube(lines.join('\n'), 0.7)))
})

test('strength goes into the file name only below 100%', () => {
  assert.equal(strengthFilename('Portra400CA.cube', 100), 'Portra400CA.cube')
  assert.equal(strengthFilename('Portra400CA.cube', 70), 'Portra400CA70pct.cube')
})
