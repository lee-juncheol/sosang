import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { downloadFilename, fileWord, isLutOf, PAPER_CODES, paperLabel, recipeFilename } from '../src/lutNames.ts'
import type { Catalog } from '../src/types.ts'
import { printVariant } from '../src/lookSelection.ts'

const catalog: Catalog = JSON.parse(readFileSync(new URL('../public/catalog.json', import.meta.url), 'utf8'))

test('every current paper displays the same unique code used in downloads', () => {
  assert.equal(new Set(Object.values(PAPER_CODES)).size, catalog.papers.length)
  for (const paper of catalog.papers) {
    assert.match(PAPER_CODES[paper.id], /^[A-Z0-9]+$/)
    assert.equal(paperLabel(paper), `${paper.name} (${PAPER_CODES[paper.id]})`)
    assert.ok(paperLabel(paper, true).endsWith(`(${PAPER_CODES[paper.id]})`))
  }
})

test('all downloadable looks retain film words, have safe unique names, and separate STD from V-Log', () => {
  const names = new Set<string>()
  for (const combo of catalog.combinations.filter(combo => combo.status === 'ready')) {
    const film = catalog.films.find(film => film.id === combo.film)!
    const paper = catalog.papers.find(paper => paper.id === combo.paper)
    const fullFilm = film.id === 'kodak_vision2_expression_500t' ? 'Vision2Exp500T' : film.name.replace(/^(Kodak|Fujifilm) (Professional )?/i, '').replace(/[^A-Za-z0-9]/g, '')
    for (const format of ['std', 'vlog'] as const) {
      const name = downloadFilename(film, paper, combo.processMode, format, 'S1II', printVariant(combo))
      assert.match(name, /^[A-Za-z0-9]+\.cube$/)
      assert.ok(name.startsWith(fullFilm))
      assert.ok(!names.has(name.toLowerCase()), name)
      names.add(name.toLowerCase())
      for (const camera of catalog.cameraAdapters!.models) {
        assert.equal(downloadFilename(film, paper, combo.processMode, format, camera.id, printVariant(combo)), name)
      }
    }
  }
  for (const look of catalog.suppliedFuji!.looks) {
    const name = downloadFilename(look.stock, undefined, 'supplied_direct', 'std', 'S1II')
    assert.match(name, /^[A-Za-z0-9]+\.cube$/)
    assert.ok(!names.has(name.toLowerCase()), name)
    names.add(name.toLowerCase())
  }
})

test('no look has a name too long for a camera list, and shortening keeps them apart', () => {
  const stocks = [...catalog.films, ...[catalog.nikonRecipes, catalog.sonyLooks, catalog.ricohLooks, catalog.leicaLooks, catalog.sosangLooks, catalog.suppliedFuji].flatMap(set => set!.looks.map(look => look.stock))]
  const names = stocks.map(stock => stock.type === 'supplied' ? downloadFilename(stock, undefined, 'supplied_direct', 'std', 'S1II') : `${fileWord(stock.name)}.cube`)
  // Two Nikon recipes share one name; nothing else may.
  assert.equal(new Set(names.map(name => name.toLowerCase())).size, new Set(stocks.map(stock => `${stock.brand} ${stock.name}`)).size)
  assert.deepEqual(names.filter(name => name.length > '.cube'.length + 22), [])
  assert.equal(fileWord('Kodak Portra 400'), 'Portra400')
  // R and a capital marks a recipe; the statistics know this one exception from the catalog.
  assert.deepEqual(names.filter(name => /^R[A-Z0-9]/.test(name)), ['REALAACE.cube'])
})

test('recipe files are short, plain and never named like a film', () => {
  for (const [name, expected] of [
    ['Kodak Portra 400 v2', 'RPortra400V2.cube'], ["Reggie's Portra", 'RReggiesPortra.cube'], ['CineStill 800T', 'RCineStill800T.cube'],
    ['Kodak', 'RKodak.cube'], ['Café-crème', 'RCafeCreme.cube'], ['여름 바다', 'RClassicChrome.cube'], ['', 'RClassicChrome.cube'],
    ['My favourite Kodachrome for sunny afternoons', 'RMyFavourite.cube'], ['Supercalifragilisticexpialidocious', 'RSupercalifragilistic.cube'],
  ]) assert.equal(recipeFilename(name, 'Classic Chrome'), expected)
  assert.equal(recipeFilename('여름', ''), 'RCustom.cube')
})

test('long film names and push variants are not truncated to eight characters', () => {
  const paper = catalog.papers.find(paper => paper.id === 'kodak_endura_premier')!
  for (const [id, expected] of [
    ['kodak_portra_400', 'Portra400EP.cube'],
    ['kodak_portra_800_push1', 'Portra800Push1EP.cube'],
    ['kodak_portra_800_push2', 'Portra800Push2EP.cube'],
    ['kodak_vision3_200t', 'Vision3200TEP.cube'],
  ]) {
    const film = catalog.films.find(film => film.id === id)!
    assert.equal(downloadFilename(film, paper, 'negative_print', 'std', 'S1II'), expected)
  }
})

test('film-cast variants keep the print code and add FC; paperless modes reject it', () => {
  const film = catalog.films.find(film => film.id === 'kodak_gold_200')!
  const paper = catalog.papers.find(paper => paper.id === 'fujifilm_crystal_archive_typeii')!
  assert.equal(downloadFilename(film, paper, 'negative_print', 'std', 'S1II', true), 'Gold200CAFC.cube')
  assert.equal(downloadFilename(film, paper, 'negative_print', 'vlog', 'S1II', true), 'Gold200CAFCVLOG.cube')
  assert.equal(downloadFilename(film, paper, 'negative_print', 'zip', 'LUMIX S1II', true), 'Gold200CAFC-S1II.zip')
  assert.throws(() => downloadFilename(film, undefined, 'negative_digital', 'std', 'S1II', true))
})

test('lab-aim variants keep the print code and add LA; paperless modes reject it', () => {
  const film = catalog.films.find(film => film.id === 'kodak_vision3_250d')!
  const paper = catalog.papers.find(paper => paper.id === 'fujifilm_eterna_cp_3523xd')!
  assert.equal(downloadFilename(film, paper, 'negative_print', 'std', 'S1II', 'lab-aim'), 'Vision3250DXDLA.cube')
  assert.equal(downloadFilename(film, paper, 'negative_print', 'zip', 'LUMIX S1II', 'lab-aim'), 'Vision3250DXDLA-S1II.zip')
  assert.throws(() => downloadFilename(film, undefined, 'negative_digital', 'std', 'S1II', 'lab-aim'))
  const variants = catalog.combinations.filter(combo => combo.labAimBaseId)
  assert.equal(variants.length, catalog.labAim!.variants)
  for (const combo of variants) {
    const base = catalog.combinations.find(c => c.id === combo.labAimBaseId)!
    assert.equal(combo.number, base.number + 2000)
    assert.ok(catalog.labAim!.papers[combo.paper!])
    assert.ok(Math.abs(combo.labAim!.grayVisualDensity - 1) < 0.002)
  }
})

test('a LUT in the camera is known by its file name', () => {
  const ricoh = catalog.ricohLooks!.looks.map(l => l.stock), film = (id: string) => catalog.films.find(f => f.id === id)!
  const vivid = ricoh.find(s => s.id === 'ricoh_gr_vivid')!
  assert.ok(isLutOf(vivid, 'RicohVivid.cube') && isLutOf(vivid, 'RicohVivid'))
  // Another LUT, one baked at a lower strength, or one that only starts alike.
  for (const name of ['CLD2ST33.cube', 'RicohVivid80pct.cube', 'RicohVivid2.cube', 'Vivid.cube', '']) assert.ok(!isLutOf(vivid, name), name)
  const vista = film('agfaphoto_vista_200')
  const names = catalog.papers.map(paper => downloadFilename(vista, paper, 'negative_print', 'std', 'S1II', 'film-cast'))
  for (const name of [...names, 'AgfaPhotoVista200SEFC.cube']) assert.ok(isLutOf(vista, name), name)
  // No film's file passes for another film.
  for (const a of catalog.films) for (const b of catalog.films) if (a !== b) assert.ok(!isLutOf(b, downloadFilename(a, undefined, 'positive_direct', 'std', 'S1II')), `${a.id} ${b.id}`)
})
