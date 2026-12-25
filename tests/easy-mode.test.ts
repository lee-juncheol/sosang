import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { EASY_GROUPS, RECIPE_COVER } from '../src/easyCuration.ts'
import { easyCameraId, easyFilename } from '../src/easyNames.ts'
import type { Catalog } from '../src/types.ts'

const catalog = JSON.parse(readFileSync(new URL('../public/catalog.json', import.meta.url), 'utf8')) as Catalog
const stocks = new Map([...catalog.films, ...[catalog.suppliedFuji, catalog.nikonRecipes, catalog.sonyLooks, catalog.ricohLooks, catalog.leicaLooks, catalog.sosangLooks].flatMap(g => g?.looks || []).map(l => l.stock)].map(s => [s.id, s]))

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

test('easy-mode file names are ASCII letters or digits and never clash', () => {
  for (const kind of ['std', 'vlog'] as const) {
    const seen = new Map<string, string>()
    for (const id of new Set(EASY_GROUPS.flatMap(g => g.looks.map(l => l.id)))) {
      const name = easyFilename(stocks.get(id)!, kind)
      assert.match(name, /^[A-Za-z0-9]{1,90}\.cube$/, `${id} → ${name}`)
      assert.ok(!seen.has(name) || seen.get(name) === id, `${id} and ${seen.get(name)} → ${name}`)
      seen.set(name, id)
    }
  }
  assert.equal(easyFilename({ name: 'Classic Chrome', type: 'supplied', brand: 'Fujifilm' }, 'std'), 'ClassicChrome.cube')
  assert.equal(easyFilename({ name: 'Vivid', type: 'supplied', brand: 'Leica' }, 'std'), 'LeicaVivid.cube')
  assert.equal(easyFilename({ name: 'Kodak Portra 400', type: 'negative', brand: 'Kodak' }, 'vlog'), 'Portra400VLOG.cube')
})

test('the seven sosang looks keep their own file names and are listed first', () => {
  assert.deepEqual(catalog.sosangLooks!.looks.map(l => easyFilename(l.stock, 'std')), ['PeachSoda', 'PinkLemonade', 'WhiteShirt', 'DawnPool', 'ButterToast', 'FourPM', 'MilkTea', 'Wedding', 'WeddingBlue'].map(n => `${n}.cube`))
  assert.equal(EASY_GROUPS[0].kind, 'own')
  assert.deepEqual(EASY_GROUPS[0].looks.map(l => [l.id, l.name]), catalog.sosangLooks!.looks.map(l => [l.stock.id, l.stock.label]))
  for (const { std } of catalog.sosangLooks!.looks) assert.equal(createHash('sha256').update(readFileSync(new URL(`../public${std.path}`, import.meta.url))).digest('hex'), std.sha256)
})

test('easy mode maps the model a camera reports to its catalog camera', () => {
  const ids = ['S1II', 'DC-L10', 'G9II', 'GH6', 'GH7', 'S1IIE', 'S1RII', 'S5II', 'S5IIX', 'S9']
  assert.equal(easyCameraId('DC-S5M2X', ids), 'S5IIX')
  assert.equal(easyCameraId('DC-S5M2', ids), 'S5II')
  assert.equal(easyCameraId('DC-S1RM2', ids), 'S1RII')
  assert.equal(easyCameraId('DC-S1M2E', ids), 'S1IIE')
  assert.equal(easyCameraId('DC-G9M2', ids), 'G9II')
  assert.equal(easyCameraId('DC-L10', ids), 'DC-L10')
  assert.equal(easyCameraId('DC-S9', ids), 'S9')
  assert.equal(easyCameraId('DC-S5', ids), '')
})
