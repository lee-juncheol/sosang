// Film library rows: stocks that differ only by speed (Portra 160/400/800, Vision3 50D/200T/…)
// share one row, and the row lists each speed as a button (shown on hover, focus or selection).
// A name with no trailing speed (Provia 100F, F-64D, film simulations) is a row of its own.

export interface FamilyStock { id: string; brand: string; name: string }
export interface FilmVariant<T extends FamilyStock> {
  stock: T
  /** Full speed label ("800 +1"); iso and shift are its two parts for display ("800", "+1"). */
  label: string; iso: string; shift: string; speed: number
}
export interface FilmFamily<T extends FamilyStock> { key: string; name: string; variants: FilmVariant<T>[] }

const shortName = (name: string) => name.replace(/^(Kodak|Fujifilm|Konica|AgfaPhoto) (Professional )?/i, '')
// "Portra 400", "Vision3 500T", "Eterna Vivid 250D", "Portra 800 (Push 1)"
const SPEED = /^(.+?) (\d{2,4})([A-Z]?)(?: \((Push|Pull) (\d)\))?$/

/** Family name, speed label and numeric speed of one stock, or null when it has no speed suffix. */
export function speedOf(name: string): { family: string; label: string; iso: string; shift: string; speed: number } | null {
  const match = SPEED.exec(shortName(name))
  if (!match) return null
  const [, family, iso, letter, push, stops] = match
  const shift = push ? `${push === 'Push' ? '+' : '−'}${stops}` : ''
  return { family, label: `${iso}${letter}${shift ? ` ${shift}` : ''}`, iso: `${iso}${letter}`, shift, speed: Number(iso) + (push ? (push === 'Push' ? 0.1 : -0.1) * Number(stops) : 0) }
}

/** Group stocks into rows, keeping the order in which each family first appears. */
export function filmFamilies<T extends FamilyStock>(stocks: T[]): FilmFamily<T>[] {
  const families = new Map<string, FilmFamily<T>>()
  for (const stock of stocks) {
    const speed = speedOf(stock.name)
    const key = speed ? `${stock.brand}|${speed.family}` : stock.id
    let family = families.get(key)
    if (!family) families.set(key, family = { key, name: speed?.family ?? shortName(stock.name), variants: [] })
    family.variants.push({ stock, label: speed?.label ?? '', iso: speed?.iso ?? '', shift: speed?.shift ?? '', speed: speed?.speed ?? 0 })
  }
  for (const family of families.values()) {
    if (family.variants.length === 1) family.name = shortName(family.variants[0].stock.name)
    family.variants.sort((a, b) => a.speed - b.speed || a.label.localeCompare(b.label))
  }
  return [...families.values()]
}
