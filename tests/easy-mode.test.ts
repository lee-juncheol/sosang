import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { EASY_GROUPS, RECIPE_COVER } from '../src/easyCuration.ts'
import { easyFilename } from '../src/easyNames.ts'
import type { Catalog } from '../src/types.ts'

const catalog = JSON.parse(readFileSync(new URL('../public/catalog.json', import.meta.url), 'utf8')) as Catalog
const stocks = new Map([...catalog.films, ...[catalog.suppliedFuji, catalog.nikonRecipes, catalog.sonyLooks, catalog.ricohLooks, catalog.leicaLooks].flatMap(g => g?.looks || []).map(l => l.stock)].map(s => [s.id, s]))

test('every easy-mode look exists in the catalog and has a preview', () => {
  for (const group of EASY_GROUPS) {
    assert.ok(group.samples.length >= 3, `${group.id} has several sample photos`)
    for (const sample of group.samples) {
      assert.ok(existsSync(new URL(`../public/easy/img/${sample}__orig.jpg`, import.meta.url)), sample)
      for (const look of group.looks) {
        assert.ok(stocks.has(look.id), look.id)
        assert.ok(existsSync(new URL(`../public/easy/img/${sample}__${look.id}.jpg`, import.meta.url)), `${sample}__${look.id}`)
      }
    }
    if (group.cover) assert.ok(existsSync(new URL(`../public/easy/img/${group.cover}__${group.looks[0].id}.jpg`, import.meta.url)), `${group.id} cover`)
  }
  assert.ok(existsSync(new URL(`../public/easy/img/${RECIPE_COVER.join('__')}.jpg`, import.meta.url)), 'recipe cover')
})

test('easy-mode file names are 8 ASCII letters or digits and never clash', () => {
  for (const kind of ['std', 'vlog'] as const) {
    const seen = new Map<string, string>()
    for (const id of new Set(EASY_GROUPS.flatMap(g => g.looks.map(l => l.id)))) {
      const name = easyFilename(stocks.get(id)!, kind)
      assert.match(name, /^[A-Z0-9]{1,8}\.cube$/, `${id} → ${name}`)
      assert.ok(!seen.has(name) || seen.get(name) === id, `${id} and ${seen.get(name)} → ${name}`)
      seen.set(name, id)
    }
  }
  assert.equal(easyFilename({ name: 'Classic Chrome', type: 'supplied', brand: 'Fujifilm' }, 'std'), 'FCCHROME.cube')
  assert.equal(easyFilename({ name: 'Kodak Portra 400', type: 'negative', brand: 'Kodak' }, 'vlog'), 'PORT400V.cube')
})
