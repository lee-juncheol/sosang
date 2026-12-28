// The looks the RAW tab offers: what is in the list, what each is called and how it is found.
import type { Translate } from './i18n.ts'
import type { CompareLook } from './RawCompare'
import type { Catalog, Stock } from './types.ts'

const SET_NAMES: Record<string, string> = { fuji: 'FUJIFILM', nikon: 'Nikon', sony: 'Sony', ricoh: 'Ricoh', leica: 'Leica', sosang: 'sosang' }

/** Every look in the studio: films, then the maker colour sets and sosang's own. */
export function allLooks(catalog: Catalog | null): CompareLook[] {
  if (!catalog) return []
  const sets: [string, Stock[]][] = [['film', catalog.films], ...([['fuji', catalog.suppliedFuji], ['nikon', catalog.nikonRecipes], ['sony', catalog.sonyLooks], ['ricoh', catalog.ricohLooks], ['leica', catalog.leicaLooks], ['sosang', catalog.sosangLooks]] as const).map(([id, set]): [string, Stock[]] => [id, set?.looks.map(l => l.stock) || []])]
  return sets.flatMap(([set, list]) => list.map(stock => ({ set, stock })))
}

/** The name in the list: sosang's looks have one in the language of the screen. */
export const lookName = (stock: Stock, t: Translate) => stock.label ? t(stock.label) : stock.name
/** The name where the list's folders are not around it. */
export const lookLabel = ({ set, stock }: CompareLook, t: Translate) => set === 'film' ? lookName(stock, t) : `${SET_NAMES[set] ?? set} · ${lookName(stock, t)}`

export const searchWords = (search: string) => search.toLowerCase().split(/\s+/).filter(Boolean)
/** Every typed word must appear, in any order; Korean and English names both count. */
export const matchesLook = ({ set, stock }: CompareLook, words: string[]) => {
  const text = `${set} ${stock.brand} ${stock.name} ${stock.label || ''}`.toLowerCase()
  return words.every(word => text.includes(word))
}
