import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { parseCubeTable } from '../src/cameraStd.ts'
import { bakeRecipeCube, effectiveSteps, NEUTRAL_SETTINGS } from '../src/recipe/model.ts'
import { EXAMPLE_RECIPES } from '../src/recipe/presets.ts'

const root = new URL('../public/', import.meta.url)
const fixture = JSON.parse(await fs.readFile(new URL('fixtures/fuji-recipe-v5.json', import.meta.url), 'utf8')) as Record<string, number[][]>
const sim = async (base: string) => ({ size: 33, table: parseCubeTable(await fs.readFile(new URL('supplied-fuji/fuji-' + base.replace('fuji_sim_', '').replace(/_/g, '-') + '-s1ii-std.cube', root), 'utf8')) })

test('browser recipe bake matches the Python v5 reference cubes', async () => {
  // Python reference cubes exist for the first eight examples; later ones use the same code path.
  assert.equal(EXAMPLE_RECIPES.filter(r => fixture[r.id]).length, 8)
  for (const recipe of EXAMPLE_RECIPES.filter(r => fixture[r.id])) {
    const cube = bakeRecipeCube(await sim(recipe.settings.base), { ...recipe.settings, fxBlue: 0 }) // The reference predates FX Blue.
    for (const [node, r, g, b] of fixture[recipe.id]) {
      for (const [c, want] of [r, g, b].entries()) assert.ok(Math.abs(cube.table[node * 3 + c] - want) < 2e-5, `${recipe.id} node ${node}`)
    }
  }
})

test('neutral settings reproduce the simulation cube', async () => {
  const base = await sim('fuji_sim_provia')
  const cube = bakeRecipeCube(base, { base: 'fuji_sim_provia', ...NEUTRAL_SETTINGS })
  let max = 0
  for (let i = 0; i < cube.table.length; i++) max = Math.max(max, Math.abs(cube.table[i] - base.table[i]))
  assert.ok(max < 1e-6, String(max))
})

test('FX Blue darkens blues only, Weak about half as much, and leaves saved recipes alone', async () => {
  const base = await sim('fuji_sim_provia'), s = { base: 'fuji_sim_provia', ...NEUTRAL_SETTINGS }
  const off = bakeRecipeCube(base, s).table, weak = bakeRecipeCube(base, { ...s, fxBlue: 1 }).table, strong = bakeRecipeCube(base, { ...s, fxBlue: 2 }).table
  const at = (r: number, g: number, b: number) => ((b * 33 + g) * 33 + r) * 3
  const sum = (t: Float64Array, i: number) => t[i] + t[i + 1] + t[i + 2]
  const sky = at(12, 18, 26)
  assert.ok(sum(strong, sky) < sum(weak, sky) && sum(weak, sky) < sum(off, sky))
  const ratio = (sum(off, sky) - sum(weak, sky)) / (sum(off, sky) - sum(strong, sky))
  assert.ok(ratio > 0.4 && ratio < 0.6, String(ratio))
  for (const [r, g, b] of [[16, 16, 16], [28, 6, 5], [26, 18, 13], [10, 22, 8], [28, 26, 6]]) for (let c = 0; c < 3; c++) assert.ok(Math.abs(strong[at(r, g, b) + c] - off[at(r, g, b) + c]) < 0.004, `${r},${g},${b}`)
  assert.deepEqual(cleanSettings({ ...s }), s)
  assert.equal(cleanSettings({ ...s, fxBlue: 2 })?.fxBlue, 2)
  assert.equal(cleanSettings({ ...s, fxBlue: 7 })?.fxBlue, undefined)
})

test('FX Blue follows the camera: teal takes part of it, blue most, purple less', () => {
  // Identity cube, so the measured change is the effect itself. Camera pairs: about 0.55 / 1.2 / 0.45 of the mean blue drop.
  const n = 33, table = new Float64Array(n ** 3 * 3)
  for (let i = 0, b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++, i += 3) { table[i] = r / 32; table[i + 1] = g / 32; table[i + 2] = b / 32 }
  const cube = { size: n, table }, s = { base: 'fuji_sim_provia', ...NEUTRAL_SETTINGS }
  const strong = bakeRecipeCube(cube, { ...s, fxBlue: 2 }).table
  const drop = (r: number, g: number, b: number) => { const i = ((b * n + g) * n + r) * 3; return table[i + 1] - strong[i + 1] }
  const teal = drop(9, 18, 17), blue = drop(12, 17, 23), purple = drop(19, 15, 24)
  assert.ok(teal > 0.3 * blue && teal < 0.8 * blue, `${teal} ${blue}`)
  assert.ok(purple > 0.2 * blue && purple < 0.7 * blue, `${purple} ${blue}`)
})

test('steps beyond ±2 count half', () => {
  assert.equal(effectiveSteps(2), 2)
  assert.equal(effectiveSteps(4), 3)
  assert.equal(effectiveSteps(-3), -2.5)
})

import { fieldsFromText, parseRecipeFields } from '../src/recipe/parse.ts'
import { cleanSettings, exportRecipes, importRecipes, loadRecipes, saveRecipes, type SavedRecipe } from '../src/recipe/store.ts'
// @ts-expect-error plain ESM module without types
import { fujistyleFields, fujistyleRecipeUrl } from '../server/recipe-import.mjs'

test('FUJISTYLE links are accepted only for recipe pages', () => {
  assert.equal(fujistyleRecipeUrl('https://www.fujistyleapp.com/fujifilm-recipes/lucky-400-fa933a9c/'), 'https://www.fujistyleapp.com/fujifilm-recipes/lucky-400-fa933a9c/')
  assert.equal(fujistyleRecipeUrl('https://fujistyleapp.com/fujifilm-recipes/Lucky-400-FA933A9C?x=1'), 'https://www.fujistyleapp.com/fujifilm-recipes/lucky-400-fa933a9c/')
  assert.equal(fujistyleRecipeUrl('https://www.fujistyleapp.com/ko/fujifilm-recipes/lucky-400-fa933a9c/'), 'https://www.fujistyleapp.com/fujifilm-recipes/lucky-400-fa933a9c/')
  assert.equal(fujistyleRecipeUrl('https://www.fujistyleapp.com/zh-CN/fujifilm-recipes/lucky-400-fa933a9c'), 'https://www.fujistyleapp.com/fujifilm-recipes/lucky-400-fa933a9c/')
  assert.equal(fujistyleRecipeUrl('https://www.fujistyleapp.com/ko/x/fujifilm-recipes/lucky-400-fa933a9c/'), null)
  for (const bad of ['https://www.fujistyleapp.com/api/recipes/qr/', 'http://www.fujistyleapp.com/fujifilm-recipes/a-fa933a9c/', 'https://evil.com/fujifilm-recipes/a-fa933a9c/',
    'https://www.fujistyleapp.com.evil.com/fujifilm-recipes/a-fa933a9c/', 'https://www.fujistyleapp.com/fujifilm-recipes/../x-fa933a9c/']) assert.equal(fujistyleRecipeUrl(bad), null, bad)
})

test('recipe page fields map to editor settings', () => {
  const row = (l: string, v: string) => `<div><p class="a">${l}</p><p class="b">${v}</p></div>`
  const html = '<script type="application/ld+json">{"@type":"CreativeWork","name":"Test 400","contributor":{"@type":"Person","name":"someone"}}</script>' +
    [['Film Simulation', 'Classic Neg'], ['Dynamic Range', 'DR200'], ['White Balance', 'Daylight'], ['WB Shift Red', '+4'], ['WB Shift Blue', '-7'], ['Grain Effect', 'Strong / Large'],
     ['Color Chrome Effect', 'Strong'], ['Color Chrome FX Blue', 'Weak'], ['Color', '+4'], ['Highlight', '+1.0'], ['Shadow', '-1.5'], ['Clarity', '-4'], ['Exp. Compensation', '+1/3'], ['Unrelated', 'x']].map(([l, v]) => row(l, v)).join('')
  const page = fujistyleFields(html)
  assert.equal(page.name, 'Test 400'); assert.equal(page.author, 'someone'); assert.equal(page.fields.length, 13)
  const parsed = parseRecipeFields(page.fields)
  assert.deepEqual(parsed.settings, { base: 'fuji_sim_classic_neg', highlight: 1, shadow: -1.5, color: 4, dr: 200, chrome: 2, fxBlue: 1, wbR: 4, wbB: -7, kelvin: null })
  assert.equal(parsed.exposure, '+1/3')
  assert.deepEqual(parsed.notInLut.map(f => f.label), ['Grain Effect', 'Clarity'])
})

test('pasted recipe text is read and B&W simulations are refused', () => {
  const text = 'Film Simulation: Classic Chrome\nDynamic Range: DR400\nHighlight: -1\nShadow: +0.5\nColor: +2\nColor Chrome Effect: Weak\nWhite Balance: 5200K, +1 Red & -6 Blue\nGrain Effect: Weak, Small\nExposure Compensation: +1/3 to +2/3 (typically)'
  const parsed = parseRecipeFields(fieldsFromText(text))
  assert.deepEqual(parsed.settings, { base: 'fuji_sim_classic_chrome', highlight: -1, shadow: 0.5, color: 2, dr: 400, chrome: 1, wbR: 1, wbB: -6, kelvin: 5200 })
  const bw = parseRecipeFields(fieldsFromText('Film Simulation: Acros+R\nShadow: +2'))
  assert.equal(bw.settings, null); assert.equal(bw.unsupportedSimulation, 'Acros+R')
})

test('full-width characters and long dashes read like plain ones', () => {
  const read = (text: string) => parseRecipeFields(fieldsFromText(`Film Simulation: Classic Chrome\n${text}`)).settings
  const plain = read('DR: 200\nHighlight: -1\nShadow: -2\nColor: +2\nWhite Balance: 5200K, +1 Red & -6 Blue')
  assert.deepEqual([plain?.dr, plain?.highlight, plain?.shadow, plain?.color, plain?.kelvin, plain?.wbR, plain?.wbB], [200, -1, -2, 2, 5200, 1, -6])
  assert.deepEqual(read('DR：\u3000２００\nHighlight：\u3000－１\nShadow：－２\nColor：\u3000＋２\nWhite Balance：５２００Ｋ，＋１ Red ＆ －６ Blue'), plain)
  assert.deepEqual(read('ＤＲ：２００\nＨｉｇｈｌｉｇｈｔ：－１\nＳｈａｄｏｗ：－２\nＣｏｌｏｒ：＋２\nＷＢ：５２００Ｋ、＋１Ｒ、－６Ｂ'), plain)
  for (const dash of ['–', '—', '−', '‐', 'ー'])
    assert.deepEqual(read(`DR: 200\nHighlight: ${dash}1\nShadow: ${dash} 2\nColor: +2\nWhite Balance: 5200K, +1 Red & ${dash}6 Blue`), plain, dash)
  assert.equal(parseRecipeFields(fieldsFromText('Film Simulation: Provia\nISO: 200–800')).iso, '200–800')
})

test('the ways recipe sites write white balance, tone curve and simulation are read', () => {
  const parse = (text: string) => parseRecipeFields(fieldsFromText(text))
  const read = (line: string) => parse(`Film Simulation: Classic Chrome\n${line}`).settings!
  for (const wb of ['Shade, R: 3, B: -1', 'Shade, +3 Red & -1 Blue', 'Shade, Red +3 Blue -1', 'Shade, +3R -1B', 'Shade R+3 B-1', 'Shade (R:3/B:-1)', 'Shade, B: -1, R: 3', 'Shade, Red: 3 & Blue: −1', 'Shade, 3 Red / -1 Blue']) {
    const s = read(`White Balance: ${wb}`)
    assert.deepEqual([s.kelvin, s.wbR, s.wbB], [5650, 3, -1], wb)
  }
  for (const line of ['WB Shift: R:-7 B:8 + 10,000K', 'WB: 10000K, R-7 B+8', 'White Balance: 10.000 K, -7 Red & +8 Blue']) {
    const s = read(line)
    assert.deepEqual([s.kelvin, s.wbR, s.wbB], [10000, -7, 8], line)
  }
  const kept = read('White Balance: 5200K\nWB Shift: R: 2, B: -5')
  assert.deepEqual([kept.kelvin, kept.wbR, kept.wbB], [5200, 2, -5])
  for (const line of ['Tone Curve: H: -2, S: +1.5', 'Tone Curve: H-2 S+1.5', 'Tone Curve: Highlight -2 / Shadow +1.5', 'Tone Curve: -2H, +1.5S']) {
    const p = parse(`Film Simulation: Classic Chrome\n${line}`)
    assert.deepEqual([p.settings?.highlight, p.settings?.shadow, p.notInLut], [-2, 1.5, []], line)
  }
  assert.equal(parse('Provia\nTone Curve: soft').notInLut.length, 1)
  // The name alone on a line, as Fuji X Weekly writes it; a recipe title is not one.
  for (const [name, base] of [['Classic Chrome', 'classic_chrome'], ['PROVIA/Standard', 'provia'], ['PRO Neg. Hi', 'pro_neg'], ['Eterna Bleach Bypass', 'eterna_bleach_bypass'], ['Classic Negative', 'classic_neg'], ['ETERNA (Cinema)', 'eterna'], ['Ｃｌａｓｓｉｃ　Ｃｈｒｏｍｅ', 'classic_chrome']])
    assert.equal(parse(`Kodak Portra 400\n${name}\nHighlight: -1`).settings?.base, `fuji_sim_${base}`, name)
  assert.equal(parse('Classic Chrome Summer\nHighlight: -1').settings, null)
  assert.equal(parse('Classic Chrome\nFilm Simulation: Velvia').settings?.base, 'fuji_sim_velvia')
  assert.equal(parse('Acros\nShadow: +2').unsupportedSimulation, 'Acros')
  // DR-Auto is listed with the settings a LUT cannot hold.
  assert.deepEqual([parse('Provia\nDynamic Range: DR-Auto').settings?.dr, parse('Provia\nDynamic Range: DR-Auto').notInLut], [100, [{ label: 'Dynamic Range', value: 'DR-Auto' }]])
  assert.deepEqual([parse('Provia\nDynamic Range: DR400').settings?.dr, parse('Provia\nDynamic Range: DR400').notInLut], [400, []])
  assert.equal(parse('Provia\nD-Range Priority: Strong').notInLut.length, 1)
})

test('saved recipes survive storage and backup round trips without overwriting', () => {
  const memory = new Map<string, string>()
  const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, v) } }
  const recipe: SavedRecipe = { id: 'abc', name: 'Mine', settings: EXAMPLE_RECIPES.find(r => r.settings.fxBlue === 1)!.settings, createdAt: '2026-12-16T00:00:00Z', updatedAt: '2026-12-16T00:00:00Z', model: 'fuji-recipe-v3',
    source: { site: 'FUJISTYLE', url: 'javascript:alert(1)', author: 'a' } }
  assert.ok(saveRecipes([recipe], storage))
  const loaded = loadRecipes(storage)
  assert.deepEqual(loaded[0].settings, recipe.settings); assert.equal(loaded[0].source?.url, undefined)
  const again = importRecipes(exportRecipes(loaded), loaded)
  assert.equal(again.length, 1); assert.notEqual(again[0].id, 'abc'); assert.equal(again[0].name, 'Mine')
  assert.throws(() => importRecipes('{"kind":"other"}', []))
})
