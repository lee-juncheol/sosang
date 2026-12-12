import { useState } from 'react'

/** Starred films and papers, kept in this browser only (localStorage, list of ids). */
export const FAVORITE_FILMS_KEY = 'sosang.favoriteFilms'
export const FAVORITE_PAPERS_KEY = 'sosang.favoritePapers'

function read(key: string): string[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || '[]')
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch { return [] }
}

export function useFavorites(key: string) {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set(read(key)))
  function toggle(id: string) {
    setIds(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id); else next.add(id)
      try { window.localStorage.setItem(key, JSON.stringify([...next])) } catch { /* Kept for this visit only. */ }
      return next
    })
  }
  return { ids, toggle }
}

/** Starred items first, the rest in their original order. */
export function favoritesFirst<T>(items: readonly T[], isFavorite: (item: T) => boolean): T[] {
  return items.map((item, index) => ({ item, index, fav: isFavorite(item) }))
    .sort((a, b) => Number(b.fav) - Number(a.fav) || a.index - b.index)
    .map(entry => entry.item)
}
