import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'

const catalog = JSON.parse(readFileSync(new URL('../public/catalog.json', import.meta.url), 'utf8'))
const library = [...catalog.films, ...['suppliedFuji', 'nikonRecipes', 'sonyLooks', 'ricohLooks', 'leicaLooks', 'sosangLooks'].flatMap(key => catalog[key].looks.map((look: { stock: object }) => look.stock))]

test('every look in the library has its small card LUT', () => {
  for (const look of library) assert.equal(statSync(new URL(`../public/look-thumbs/${look.id}.bin`, import.meta.url)).size, 17 ** 3 * 3, look.id)
})
