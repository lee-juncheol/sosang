import type { Stock } from './types'

const MAKER_PREFIX = new Set(['Sony', 'Ricoh', 'Leica'])

/** Same rule as the studio: the full look name in ASCII letters and digits (Portra400.cube, LeicaVivid.cube).
 *  Generic maker colours start with the maker; Nikon and Fujifilm names already say whose they are. */
export function easyFilename(stock: Pick<Stock, 'name' | 'type' | 'brand'>, kind: 'std' | 'vlog') {
  const maker = stock.type === 'supplied' && MAKER_PREFIX.has(stock.brand) && !stock.name.toLowerCase().startsWith(stock.brand.toLowerCase()) ? stock.brand : ''
  const core = maker + stock.name.replace(/^(Kodak|Fujifilm) (Professional )?/i, '').replace(/[^A-Za-z0-9]/g, '')
  return (core || 'sosang') + (kind === 'vlog' ? 'VLOG' : '') + '.cube'
}

/** Catalog camera id for a model name the camera reports (DC-S5M2X → S5IIX, DC-L10 → DC-L10). */
export function easyCameraId(model: string, ids: readonly string[]): string {
  const short = model.replace(/^DC-/, '').replace('M2', 'II')
  return ids.find(id => id === short || id === `DC-${short}`) || ''
}
