import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { translate, loadEnglish } from '../src/i18n.ts'
import { allLooks, lookLabel, lookName, matchesLook, searchWords } from '../src/rawLookList.ts'

await loadEnglish()

const catalog = JSON.parse(readFileSync(new URL('../public/catalog.json', import.meta.url), 'utf8'))
const looks = allLooks(catalog)
const ko = (m: string | undefined, v?: readonly unknown[]) => translate('ko', m, v)
const en = (m: string | undefined, v?: readonly unknown[]) => translate('en', m, v)
const find = (text: string) => looks.filter(l => matchesLook(l, searchWords(text))).map(l => l.stock.id)

test('the RAW tab lists every look of the studio', () => {
  const sets = Object.values(catalog).filter((v): v is { looks: { stock: { id: string } }[] } => Array.isArray((v as { looks?: unknown })?.looks))
  const all = [...catalog.films, ...sets.flatMap(s => s.looks.map(l => l.stock))].map(s => s.id)
  assert.deepEqual(looks.map(l => l.stock.id).sort(), all.sort())
  assert.equal(looks.filter(l => l.set === 'sosang').length, catalog.sosangLooks.looks.length)
  for (const { std } of catalog.sosangLooks.looks) assert.ok(existsSync(new URL(`../public${std.path}`, import.meta.url)))
})

test('sosang looks are named and found in Korean and English', () => {
  const four = looks.find(l => l.stock.id === 'sosang_four_pm')!
  assert.equal(lookName(four.stock, ko), '오후 네 시')
  assert.equal(lookName(four.stock, en), 'Four PM')
  assert.equal(lookLabel(four, ko), 'sosang · 오후 네 시')
  for (const text of ['오후 네 시', '오후', 'four pm', 'sosang 오후']) assert.ok(find(text).includes('sosang_four_pm'), text)
  assert.deepEqual(find('웨딩'), ['sosang_wedding', 'sosang_wedding_blue'])
})

test('the other looks keep their names', () => {
  for (const look of looks.filter(l => l.set !== 'sosang')) assert.equal(lookName(look.stock, ko), look.stock.name)
  assert.match(lookLabel(looks.find(l => l.set === 'fuji')!, ko), /^FUJIFILM · /)
  assert.match(lookLabel(looks.find(l => l.set === 'ricoh')!, ko), /^Ricoh · /)
})
