import type { Stock } from './types'

// Words whose first letters clash with another stock once shortened (Ektachrome vs Ektar → EKTA100V).
const SHORT: Record<string, string> = { EKTACHROME: 'ECHRO' }

/** 8 letters + .cube: FAT32 cards (32 GB and under) only list short names, and LUMIX Lab needs ASCII.
 *  A long name keeps its last word whole and shortens the words before it (Classic Chrome → CCHROME). */
export function easyFilename(stock: Pick<Stock, 'name' | 'type' | 'brand'>, kind: 'std' | 'vlog') {
  const prefix = stock.type === 'supplied' ? ({ Fujifilm: 'F', Nikon: 'N', Sony: 'S', Ricoh: 'R', Leica: 'L' } as Record<string, string>)[stock.brand] || '' : ''
  const words = stock.name.replace(/^(FUJIFILM|Fujifilm|Kodak)\s+/i, '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean).map(w => SHORT[w] || w)
  const room = 8 - prefix.length - (kind === 'vlog' ? 1 : 0)
  const last = words.pop() || 'SOSANG', rest = words.join('')
  const core = (rest + last).length <= room ? rest + last : !rest ? last.slice(0, room) : last.length >= room ? rest[0] + last.slice(0, room - 1) : rest.slice(0, room - last.length) + last
  return prefix + core + (kind === 'vlog' ? 'V' : '') + '.cube'
}
