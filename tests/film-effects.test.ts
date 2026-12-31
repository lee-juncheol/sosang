import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { GRAIN, grainAmount, grainTile, halationEdge, halationSpread, halationStrength, tonesOf } from '../src/filmEffects.ts'
import { NO_EFFECTS } from '../src/rawEffects.ts'

const rust = readFileSync(new URL('../crates/photo-courier/src/film.rs', import.meta.url), 'utf8')
const table = (name: string) => JSON.parse(rust.slice(rust.indexOf('= [', rust.indexOf(`const ${name}:`)) + 2).split(/;\s*\n/)[0].replace(/,(\s*\])/g, '$1').replace(/(\d)\.(?!\d)/g, '$1.0')) as number[][]

test('halation and grain use the numbers of the saved photo', () => {
  assert.deepEqual(GRAIN, table('GRAIN'))
  const e = { ...NO_EFFECTS, halation: 70, halationSize: 65, halationWarmth: 30, grain: 80, grainSize: 60, grainRough: 30 }
  const tile = grainTile(3000, e), at = (i: number) => [...tile.slice(i * 3, i * 3 + 3)]
  const got = [at(0), at(70000), halationStrength(e), [halationSpread(e), halationEdge(e), grainAmount(3000, e)]]
  const want = table('SHARED')
  got.flat().forEach((v, i) => assert.ok(Math.abs(v - want.flat()[i]) < 1e-4 * Math.max(1, Math.abs(v)), JSON.stringify(got)))
})

test('real film lies in the middle of the halation slider', () => {
  assert.deepEqual(halationStrength({ ...NO_EFFECTS, halation: 50 }), [0.08, 0.02, 0])
  assert.deepEqual(halationStrength({ ...NO_EFFECTS, halation: 50 }, true), [0.08, 0.08, 0.08])
  assert.equal(halationSpread(NO_EFFECTS), 1)
})

test('a look tells its darkest and brightest tone and whether it is black and white', () => {
  const grey = tonesOf(Float32Array.from([0.05, 0.05, 0.06, 0.4, 0.4, 0.4, 0.85, 0.85, 0.86]))
  assert.equal(grey.grey, true)
  assert.ok(Math.abs(grey.white[0] - 0.85) < 1e-6 && Math.abs(grey.black[2] - 0.06) < 1e-6)
  assert.equal(tonesOf(Float32Array.from([0, 0, 0, 0.5, 0.2, 0.2, 1, 1, 1])).grey, false)
})
