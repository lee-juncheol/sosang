import assert from 'node:assert/strict'
import test from 'node:test'
import { menuPick, sectionReset } from '../src/rawMenuEdits.ts'
import { carry, complete, NEW_EDIT } from '../src/rawOutput.ts'
import { DEVELOP_SLIDERS } from '../src/rawDevelop.ts'

const busy = complete({
  look: 'a', paper: 'p', strength: 40, level: 3, ratio: '4:5', rating: 4, flag: 1, lens: false,
  develop: Object.fromEntries(Object.keys(NEW_EDIT.develop).map(key => [key, 20])) as typeof NEW_EDIT.develop,
  effects: Object.fromEntries(Object.keys(NEW_EDIT.effects).map(key => [key, 7])) as typeof NEW_EDIT.effects,
  curve: { ...NEW_EDIT.curve, r: [[0, 0.2], [1, 1]] },
  color: { mixer: { red: { hue: 5 } }, grading: { balance: 5 }, calibration: { shadowTint: 5 } } as typeof NEW_EDIT.color,
})
const PANELS = ['effects', 'basic', 'curve', 'mixer', 'grading', 'calibration', 'detail', 'lens']

test('all panels reset together leave only the LUT, the crop and the marks', () => {
  const plain = PANELS.reduce((edit, id) => ({ ...edit, ...sectionReset(id, edit, true) }), busy)
  assert.deepEqual(plain, { ...NEW_EDIT, look: 'a', level: 3, ratio: '4:5', rating: 4, flag: 1 })
})
test('one panel leaves the others alone', () => {
  const next = { ...busy, ...sectionReset('mixer', busy, true) }
  assert.deepEqual(next, { ...busy, color: { ...busy.color, mixer: {} } })
  assert.deepEqual(sectionReset('unknown', busy, true), {})
})
test('the simple mode keeps what it does not show', () => {
  const { develop } = sectionReset('basic', busy, false)
  assert.equal(develop!.exposure, 0); assert.equal(develop!.whites, 20)
  assert.deepEqual(sectionReset('detail', busy, false).develop, { ...busy.develop, denoise: 0 })
})
test('a right-click on a chosen photo keeps the choice, elsewhere it takes that photo', () => {
  const chosen = new Set(['a', 'b'])
  assert.equal(menuPick(chosen, 'b'), chosen)
  assert.deepEqual([...menuPick(chosen, 'c')], ['c'])
})
test('one value carries over even when it is at its start, and nothing else does', () => {
  const s = DEVELOP_SLIDERS.find(d => d.key === 'exposure')!
  const from = NEW_EDIT
  const other = { develop: { ...from.develop, exposure: s.min } }, now = { develop: { ...from.develop, exposure: 0 } }
  assert.deepEqual(carry(busy, { ...from, ...other }, now), { ...busy, develop: { ...busy.develop, exposure: 0 } })
  // A colour zone the other photo has no values for yet.
  const zone = (hue: number) => ({ color: { ...from.color, grading: { shadows: { hue, saturation: 30, luminance: 0 } } } })
  assert.deepEqual(carry(NEW_EDIT, { ...from, ...zone(0) }, zone(90)).color.grading, { shadows: { hue: 90 } })
})
