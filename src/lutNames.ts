import type { ProcessMode, Stock } from './types'

type NamedStock = Pick<Stock, 'id' | 'name'> & Partial<Pick<Stock, 'brand' | 'type'>>

/** Maker colours whose own names are generic (Vivid, Classic) start with the maker; Nikon and Fujifilm names already say whose they are. */
const MAKER_PREFIX = new Set(['Sony', 'Ricoh', 'Leica'])

/** Words that make a file name too long to read in a camera's list, always written short. */
const SHORT_WORDS: [RegExp, string][] = [[/NegativeFilm/, 'Neg'], [/ColorMode/, 'Color'], [/CineBias/, 'Cine'], [/Experimental$/, 'Exp'], [/Expression/, 'Exp']]

/** Film or look name in letters and digits, without the maker of a film (Portra400, Vision2Exp500T). */
export function fileWord(name: string) {
  return SHORT_WORDS.reduce((word, [long, short]) => word.replace(long, short), name.replace(/^(Kodak|Fujifilm) (Professional )?/i, '').replace(/[^A-Za-z0-9]/g, ''))
}

const RECIPE_NAME = 20
/** Recipes start with R, so a recipe never has the name of a film: "Kodak Portra 400 v2" is RPortra400V2.cube. Long names end at a whole word. */
export function recipeFilename(name: string, simulation: string) {
  const words = (text: string) => text.normalize('NFKD').replace(/['’\u0300-\u036F]/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean)
  let list = words(name)
  if (list.length > 1 && /^(kodak|fujifilm)$/i.test(list[0])) list = list.slice(1)
  if (!list.length) list = words(simulation)
  let out = ''
  for (const word of list) {
    const next = out + word[0].toUpperCase() + word.slice(1)
    if (next.length > RECIPE_NAME) { out ||= next.slice(0, RECIPE_NAME); break }
    out = next
  }
  return `R${out || 'Custom'}.cube`
}

export const PAPER_CODES: Record<string, string> = {
  fujifilm_crystal_archive_typeii: 'CA', kodak_2383: '83', kodak_2393: '93',
  kodak_ektacolor_edge: 'EE', kodak_endura_premier: 'EP',
  kodak_portra_endura: 'PE', kodak_supra_endura: 'SE', kodak_ultra_endura: 'UE',
  fujifilm_eterna_cp_3523xd: 'XD',
}

/** Whether a camera's LUT, by its file name, is this film or look; its print may be another one.
 *  Names with a strength (Portra400CA70pct) are a weaker file, so they do not count. */
export function isLutOf(stock: NamedStock, name: string) {
  const plain = name.trim().replace(/\.(cube|vlt)$/i, '').toLowerCase(), word = lookWord(stock).toLowerCase()
  const end = `^(${Object.values(PAPER_CODES).join('|')}|DS|SL|OD)?(FC|LA)?(VLOG)?$`
  return !!word && plain.startsWith(word) && new RegExp(end, 'i').test(plain.slice(word.length))
}

/** false = neutral, true or 'film-cast' = FC, 'lab-aim' = LA (manufacturer lab aim). */
export type PrintVariant = boolean | 'film-cast' | 'lab-aim'

export function paperLabel(paper: NamedStock, short = false) {
  const name = short ? paper.name.replace(/^(Kodak|Fujifilm) (Professional )?/i, '') : paper.name
  return PAPER_CODES[paper.id] ? `${name} (${PAPER_CODES[paper.id]})` : name
}

/** What the file names of a film or look start with. */
const lookWord = (stock: NamedStock) =>
  (stock.type === 'supplied' && stock.brand && MAKER_PREFIX.has(stock.brand) && !stock.name.toLowerCase().startsWith(stock.brand.toLowerCase()) ? stock.brand : '') + fileWord(stock.name)

/** Keep the film name (see fileWord); append the same print code shown in the UI. */
/** Film-cast variants add FC after the print code (Gold200CAFC.cube); lab-aim variants add LA (Vision3250D83LA.cube). */
export function downloadFilename(film: NamedStock, paper: NamedStock | undefined, processMode: ProcessMode, format: 'std' | 'vlog' | 'zip', cameraName: string, variant: PrintVariant = false) {
  const filmName = lookWord(film)
  const output = processMode === 'negative_print' || processMode === 'official_print'
    ? paper && PAPER_CODES[paper.id]
    : processMode === 'negative_digital' ? 'DS'
    : processMode === 'positive_direct' ? 'SL'
    : processMode === 'supplied_direct' ? '' : 'OD'
  if (!filmName || output === undefined) throw new Error('Missing LUT filename code')
  if (variant && processMode !== 'negative_print') throw new Error('Print method variants require a print')
  const base = `${filmName}${output}${variant === 'lab-aim' ? 'LA' : variant ? 'FC' : ''}`
  const name = `${base}${format === 'vlog' ? 'VLOG' : ''}`
  if (format === 'zip') {
    // Camera-specific packages remain identifiable without changing the cube name.
    const camera = cameraName.replace(/^LUMIX\s+/i, '').replace(/[^A-Za-z0-9]/g, '')
    if (!camera) throw new Error('Missing export camera')
    return `${base}-${camera}.zip`
  }
  return `${name}.cube`
}
