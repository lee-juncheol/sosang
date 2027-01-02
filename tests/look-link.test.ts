import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gaugeKey, isStudioHash, lookHash, lookUrl, readLookHash, type LookLink, type LookSource } from '../src/lookLink.ts'
import type { Catalog } from '../src/types.ts'

const catalog = JSON.parse(readFileSync(new URL('../public/catalog.json', import.meta.url), 'utf8')) as Catalog
const supplied = [catalog.suppliedFuji, catalog.nikonRecipes, catalog.sonyLooks, catalog.ricohLooks, catalog.leicaLooks, catalog.sosangLooks].flatMap(set => set?.looks.map(look => look.stock) ?? [])
const source: LookSource = { films: [...catalog.films, ...supplied], papers: catalog.papers, combinations: catalog.combinations, referenceFilm: catalog.filmCast?.referenceFilm, span: 30 }

test('every look in the catalog opens from its own link', () => {
  const links: LookLink[] = supplied.map(film => ({ film: film.id, strength: 100 }))
  for (const combo of catalog.combinations) {
    if (combo.processMode === 'negative_print') links.push({ film: combo.film, paper: combo.paper!, ...(combo.labAimBaseId ? { dev: 'lab' as const } : {}), strength: 60 })
    else if (combo.processMode === 'negative_digital') links.push({ film: combo.film, dev: 'scan', strength: 100 })
    else if (combo.processMode === 'positive_direct') links.push({ film: combo.film, strength: 0 })
  }
  assert.ok(links.length > 800)
  for (const link of links) assert.deepEqual(readLookHash(lookHash(link), source), link)
})

const print = '#studio?film=kodak_gold_200&paper=kodak_portra_endura'
test('neutral and adjusted prints survive the round trip', () => {
  for (const extra of [{ dev: 'neutral' as const }, { gauges: { m: -3.25, y: 12, e: 0.4, f: 20 } }]) {
    const link: LookLink = { film: 'kodak_gold_200', paper: 'kodak_portra_endura', strength: 100, ...extra }
    assert.deepEqual(readLookHash(lookHash(link), source), link)
  }
})

test('unknown or out-of-range values reject the link', () => {
  assert.ok(readLookHash(print, source))
  for (const hash of ['#studio', '#studio?', '#studio?film=nope', '#studio?film=kodak_gold_200', '#studio?film=kodak_gold_200&paper=nope',
    `${print}&dev=nope`, `${print}&strength=101`, `${print}&strength=-5`, `${print}&strength=x`, `${print}&strength=`, `${print}&m=31`, `${print}&e=2`, `${print}&f=-1`, `${print}&y=NaN`,
    '#studio?film=sosang_wedding&paper=kodak_portra_endura', '#studio?film=sosang_wedding&dev=scan']) assert.equal(readLookHash(hash, source), undefined, hash)
})

test('only the studio addresses open the studio', () => {
  assert.ok(isStudioHash('#studio') && isStudioHash(print))
  assert.ok(!isStudioHash('#studios') && !isStudioHash('#easy'))
})

test('the app and the first host copy the public address', () => {
  const link: LookLink = { film: 'sosang_wedding', strength: 100 }
  const at = (origin: string) => ({ origin, hostname: new URL(origin.replace('tauri:', 'http:')).hostname })
  const site = 'https://sosang.app/#studio?film=sosang_wedding'
  assert.equal(lookUrl(link, true, at('tauri://localhost')), site)
  assert.equal(lookUrl(link, false, at('https://sosang.film-lab-jc.workers.dev')), site)
  assert.equal(lookUrl(link, false, at('https://sosang.app')), site)
})

test('gauges are kept under the key the studio uses', () => {
  assert.match(gaugeKey(source, { film: 'kodak_gold_200', paper: 'kodak_portra_endura', strength: 100 })!, /\|film-cast$/)
  assert.match(gaugeKey(source, { film: 'kodak_portra_400', paper: 'kodak_portra_endura', strength: 100 })!, /\|neutral$/)
  assert.equal(gaugeKey(source, { film: 'sosang_wedding', strength: 100 }), undefined)
})
