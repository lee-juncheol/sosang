import { NEUTRAL_SETTINGS, type Chrome, type DynamicRange, type RecipeSettings } from './model.ts'

export interface RecipeField { label: string; value: string }
export interface ParsedRecipe {
  settings: RecipeSettings | null
  /** Film simulation as written, when it is not one of the supplied simulations (B&W, Nostalgic Neg …). */
  unsupportedSimulation?: string
  /** Settings that a LUT cannot carry (grain, clarity …), as written. */
  notInLut: RecipeField[]
  exposure?: string
  iso?: string
}

const SIMULATIONS: [RegExp, string][] = [
  [/eterna\s*bleach|bleach\s*bypass/i, 'fuji_sim_eterna_bleach_bypass'],
  [/eterna|cinema/i, 'fuji_sim_eterna'],
  [/classic\s*chrome/i, 'fuji_sim_classic_chrome'],
  [/classic\s*neg/i, 'fuji_sim_classic_neg'],
  [/reala/i, 'fuji_sim_reala_ace'],
  [/pro\s*neg/i, 'fuji_sim_pro_neg'],
  [/astia|soft/i, 'fuji_sim_astia'],
  [/velvia|vivid/i, 'fuji_sim_velvia'],
  [/provia|standard/i, 'fuji_sim_provia'],
]
/** Fixed white-balance presets on Fuji's Kelvin scale. Daylight ≈ 5000K and Shade ≈ 5650K are measured from RAF WB levels
 *  (null = same as Daylight/Auto, the scene reference). Incandescent, fluorescent and the green gain are still assumptions. */
const WB_PRESETS: [RegExp, number | null, number?][] = [
  [/auto|awb|ambience|white\s*priority/i, null],
  [/shade|cloud/i, 5650],
  [/incandescent|tungsten/i, 3000],
  [/fluorescent\s*(light\s*)?1|daylight\s*fluorescent/i, 6500, 0.95],
  [/fluorescent\s*(light\s*)?2|warm\s*white/i, 4200, 0.95],
  [/fluorescent\s*(light\s*)?3|cool\s*white/i, 4000, 0.95],
  [/fluorescent/i, 4200, 0.95],
  [/daylight|fine|sunny/i, null],
  [/underwater/i, null],
]
const NOT_IN_LUT = /grain|sharp|noise|clarity|tone\s*curve|smooth\s*skin|monochromatic|^iso|sensitivity/i

const num = (text: string) => { const m = /[+\-−]?\s*\d+(?:\.\d+)?/.exec(text); return m ? Number(m[0].replace('−', '-').replace(/\s/g, '')) : NaN }

const strength = (value: string): Chrome => /strong/i.test(value) ? 2 : /weak/i.test(value) ? 1 : 0

/** Lines like "Highlight: -1" or "White Balance: 5200K, +1 Red & -6 Blue" (Fuji X Weekly and app share text). */
export function fieldsFromText(text: string): RecipeField[] {
  const out: RecipeField[] = []
  for (const raw of text.slice(0, 20000).split(/\r?\n/)) {
    const m = /^\s*[-•*]?\s*([A-Za-z][A-Za-z .&/()]{1,40}?)\s*[:：]\s*(.{1,120})$/.exec(raw)
    if (m) out.push({ label: m[1].trim(), value: m[2].trim() })
  }
  return out
}

/** Map recipe fields (FUJISTYLE labels or pasted text) to editor settings. */
export function parseRecipeFields(fields: RecipeField[]): ParsedRecipe {
  const s: Omit<RecipeSettings, 'base'> & { base?: string } = { ...NEUTRAL_SETTINGS }
  const result: ParsedRecipe = { settings: null, notInLut: [] }
  let simulation = ''
  for (const { label, value } of fields) {
    const key = label.toLowerCase()
    if (key.includes('film simulation') || key === 'simulation') {
      simulation = value
      s.base = SIMULATIONS.find(([re]) => re.test(value))?.[1]
      if (/acros|monochrome|sepia|b\s*&\s*w|nostalgic/i.test(value)) s.base = undefined
    } else if (key.startsWith('dynamic range') || key === 'dr') {
      const v = num(value.replace(/auto/i, '100')); s.dr = (v >= 400 ? 400 : v >= 200 ? 200 : 100) as DynamicRange
    } else if (key.includes('color chrome') && key.includes('blue')) s.fxBlue = strength(value)
    else if (key.includes('color chrome')) s.chrome = strength(value)
    else if (key === 'highlight' || key === 'highlights' || key === 'highlight tone') { const v = num(value); if (Number.isFinite(v)) s.highlight = v }
    else if (key === 'shadow' || key === 'shadows' || key === 'shadow tone') { const v = num(value); if (Number.isFinite(v)) s.shadow = v }
    else if (key === 'color' || key === 'colour' || key === 'saturation') { const v = num(value); if (Number.isFinite(v)) s.color = v }
    else if (key === 'wb shift red') { const v = num(value); if (Number.isFinite(v)) s.wbR = v }
    else if (key === 'wb shift blue') { const v = num(value); if (Number.isFinite(v)) s.wbB = v }
    else if (key.includes('white balance') || key === 'wb' || key === 'color temperature') {
      const kelvin = /(\d{4,5})\s*K/i.exec(value)
      if (kelvin) s.kelvin = Number(kelvin[1])
      else { const preset = WB_PRESETS.find(([re]) => re.test(value)); if (preset) { s.kelvin = preset[1]; if (preset[2]) s.green = preset[2] } }
      const red = /([+\-−]?\d+(?:\.\d+)?)\s*R(?:ed)?\b/i.exec(value), blue = /([+\-−]?\d+(?:\.\d+)?)\s*B(?:lue)?\b/i.exec(value)
      if (red) s.wbR = num(red[1]); if (blue) s.wbB = num(blue[1])
    } else if (key.startsWith('exp') || key.includes('exposure')) result.exposure = value
    else if (key === 'iso') result.iso = value
    else if (NOT_IN_LUT.test(key)) result.notInLut.push({ label, value })
  }
  if (s.base) result.settings = s as RecipeSettings
  else if (simulation) result.unsupportedSimulation = simulation
  return result
}
