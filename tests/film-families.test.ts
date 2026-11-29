import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filmFamilies, speedOf } from '../src/filmFamilies.ts'

const stock = (id: string, brand: string, name: string) => ({ id, brand, name })

test('speed labels', () => {
  assert.deepEqual(speedOf('Kodak Portra 400'), { family: 'Portra', label: '400', iso: '400', shift: '', speed: 400 })
  assert.equal(speedOf('Kodak Portra 800 (Push 2)')?.label, '800 +2')
  assert.equal(speedOf('Kodak Portra 800 (Push 2)')?.shift, '+2')
  assert.equal(speedOf('Kodak Vision3 500T')?.label, '500T')
  assert.equal(speedOf('Fujifilm Eterna Vivid 250D')?.family, 'Eterna Vivid')
  assert.equal(speedOf('Fujifilm Provia 100F')?.label, '100F')
  assert.equal(speedOf('Fujifilm F-64D'), null)
  assert.equal(speedOf('Classic Chrome'), null)
})

test('stocks that differ by speed share a row, sorted by speed', () => {
  const rows = filmFamilies([
    stock('p160', 'Kodak', 'Kodak Portra 160'), stock('gold', 'Kodak', 'Kodak Gold 200'), stock('p400', 'Kodak', 'Kodak Portra 400'),
    stock('p800p1', 'Kodak', 'Kodak Portra 800 (Push 1)'), stock('p800', 'Kodak', 'Kodak Portra 800'),
    stock('v200t', 'Kodak', 'Kodak Vision3 200T'), stock('v50d', 'Kodak', 'Kodak Vision3 50D'),
    stock('e250', 'Fujifilm', 'Fujifilm Eterna 250'), stock('ev160', 'Fujifilm', 'Fujifilm Eterna Vivid 160'), stock('provia', 'Fujifilm', 'Fujifilm Provia 100F'),
  ])
  assert.deepEqual(rows.map(r => [r.name, r.variants.map(v => v.label)]), [
    ['Portra', ['160', '400', '800', '800 +1']],
    ['Gold 200', ['200']],
    ['Vision3', ['50D', '200T']],
    ['Eterna 250', ['250']],
    ['Eterna Vivid 160', ['160']],
    ['Provia 100F', ['100F']],
  ])
})
