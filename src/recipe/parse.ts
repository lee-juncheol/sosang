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
const NOT_IN_LUT = /d-?range\s*priority|grain|sharp|noise|clarity|tone\s*curve|smooth\s*skin|monochromatic|^iso|sensitivity/i

const num = (text: string) => { const m = /[+\-−]?\s*\d+(?:\.\d+)?/.exec(text); return m ? Number(m[0].replace('−', '-').replace(/\s/g, '')) : NaN }

/** The amount given to a letter or word: "R: 3, B: -1", "Red +3" or "+3 Red & -1 Blue". The first pair in the text tells which side the numbers are on. */
function amount(value: string, names: string, name: string): number {
  const n = '([+\\-−]?\\s*\\d+(?:\\.\\d+)?)', before = (w: string) => `${n}\\s*(?:${w})(?![a-z])`, after = (w: string) => `(?:^|[^a-z])(?:${w})\\s*[:=]?\\s*${n}`
  const first = (pattern: string) => { const i = value.search(new RegExp(pattern, 'i')); return i < 0 ? Infinity : i }
  const m = new RegExp(first(before(names)) < first(after(names)) ? before(name) : after(name), 'i').exec(value)
  return m ? num(m[1]) : NaN
}

/** A line that is nothing but a simulation name: Fuji X Weekly writes it above the settings, without a label. */
const SIMULATION_LINE = /^(?:provia|velvia|astia|classic\s*chrome|classic\s*neg(?:ative)?|nostalgic\s*neg(?:ative)?|reala(?:\s*ace)?|pro\s*neg\.?(?:\s*(?:std|hi)\.?)?|eterna(?:\s*bleach\s*bypass)?|acros|monochrome|sepia)(?:\s*[/(]\s*(?:standard|vivid|soft|cinema)\)?|\s*\+\s*(?:ye|r|g)(?:\s*filter)?)?\.?$/i

const strength = (value: string): Chrome => /strong/i.test(value) ? 2 : /weak/i.test(value) ? 1 : 0

/** Japanese keyboards type full-width characters (Ａ１＋：and the wide space), and some pages print a minus as a longer dash. */
const plain = (text: string) => text
  .replace(/[\uFF01-\uFF5E]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' ')
  .replace(/(^|[\s:,、&/(])[\u2010-\u2015\u2212\u30FC](?=\s?\d)/gm, '$1-')

/** Lines like "Highlight: -1" or "White Balance: 5200K, +1 Red & -6 Blue" (Fuji X Weekly and app share text). */
export function fieldsFromText(text: string): RecipeField[] {
  const out: RecipeField[] = []
  let unlabelled: string | undefined
  for (const raw of plain(text.slice(0, 20000)).split(/\r?\n/)) {
    const m = /^\s*[-•*]?\s*([A-Za-z][A-Za-z .&/()-]{1,40}?)\s*[:：]\s*(.{1,120})$/.exec(raw)
    if (m) out.push({ label: m[1].trim(), value: m[2].trim() })
    else if (SIMULATION_LINE.test(raw.trim())) unlabelled ??= raw.trim()
  }
  if (unlabelled && !out.some(f => /simulation/i.test(f.label))) out.unshift({ label: 'Film Simulation', value: unlabelled })
  return out
}

/** Map recipe fields (FUJISTYLE labels or pasted text) to editor settings. */
export function parseRecipeFields(fields: RecipeField[]): ParsedRecipe {
  const s: Omit<RecipeSettings, 'base'> & { base?: string } = { ...NEUTRAL_SETTINGS }
  const result: ParsedRecipe = { settings: null, notInLut: [] }
  let simulation = ''
  for (const field of fields) {
    const label = plain(field.label), value = plain(field.value)
    const key = label.toLowerCase()
    if (key.includes('film simulation') || key === 'simulation') {
      simulation = value
      s.base = SIMULATIONS.find(([re]) => re.test(value))?.[1]
      if (/acros|monochrome|sepia|b\s*&\s*w|nostalgic/i.test(value)) s.base = undefined
    } else if ((key.startsWith('dynamic range') && !key.includes('priority')) || key === 'dr') {
      const v = Number(/[124]00/.exec(value)?.[0] ?? 100); s.dr = v as DynamicRange
      // The camera picks DR-Auto per photo; a LUT holds one, so it is listed with what stays out.
      if (/auto/i.test(value) && !/[124]00/.test(value)) result.notInLut.push({ label, value })
    } else if (key.includes('color chrome') && key.includes('blue')) s.fxBlue = strength(value)
    else if (key.includes('color chrome')) s.chrome = strength(value)
    else if (key === 'highlight' || key === 'highlights' || key === 'highlight tone') { const v = num(value); if (Number.isFinite(v)) s.highlight = v }
    else if (key === 'shadow' || key === 'shadows' || key === 'shadow tone') { const v = num(value); if (Number.isFinite(v)) s.shadow = v }
    else if (key === 'color' || key === 'colour' || key === 'saturation') { const v = num(value); if (Number.isFinite(v)) s.color = v }
    else if (key.includes('tone curve') && /\d/.test(value)) {
      const h = amount(value, 'highlights?|h|shadows?|s', 'highlights?|h'), d = amount(value, 'highlights?|h|shadows?|s', 'shadows?|s')
      if (Number.isFinite(h)) s.highlight = h
      if (Number.isFinite(d)) s.shadow = d
      if (!Number.isFinite(h) && !Number.isFinite(d)) result.notInLut.push({ label, value })
    }
    else if (key === 'wb shift red') { const v = num(value); if (Number.isFinite(v)) s.wbR = v }
    else if (key === 'wb shift blue') { const v = num(value); if (Number.isFinite(v)) s.wbB = v }
    else if (key.includes('white balance') || key === 'wb' || key === 'wb shift' || key === 'color temperature') {
      const kelvin = /(\d{1,2}[,.]\d{3}|\d{4,5})\s*K/i.exec(value)
      if (kelvin) s.kelvin = Number(kelvin[1].replace(/[,.]/, ''))
      else { const preset = WB_PRESETS.find(([re]) => re.test(value)); if (preset) { s.kelvin = preset[1]; if (preset[2]) s.green = preset[2] } }
      const red = amount(value, 'red|r|blue|b', 'red|r'), blue = amount(value, 'red|r|blue|b', 'blue|b')
      if (Number.isFinite(red)) s.wbR = red
      if (Number.isFinite(blue)) s.wbB = blue
    } else if (key.startsWith('exp') || key.includes('exposure')) result.exposure = value
    else if (key === 'iso') result.iso = value
    else if (NOT_IN_LUT.test(key)) result.notInLut.push({ label, value })
  }
  if (s.base) result.settings = s as RecipeSettings
  else if (simulation) result.unsupportedSimulation = simulation
  return result
}
