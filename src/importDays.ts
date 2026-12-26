// Choosing photos to import: which day they belong to and where their copies go.
import type { ImportPhoto } from './platform.ts'

const two = (n: number) => String(n).padStart(2, '0')

/** The day a photo was taken, "2026-12-26"; the file's own date when the photo does not say. */
export function dayOf(photo: Pick<ImportPhoto, 'taken' | 'modified'>): string {
  if (photo.taken) return photo.taken.slice(0, 10).replaceAll(':', '-')
  if (!photo.modified) return ''
  const date = new Date(photo.modified)
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/** The folder below the destination, as Lightroom names it: "2026/2026-12-26". */
export const dayFolder = (day: string, byDate: boolean) => byDate && day ? `${day.slice(0, 4)}/${day}` : ''

/** Days with their photos, the newest first; names in order within a day. */
export function byDay(photos: readonly ImportPhoto[]): { day: string; photos: ImportPhoto[] }[] {
  const days = new Map<string, ImportPhoto[]>()
  for (const photo of photos) { const day = dayOf(photo); const list = days.get(day); if (list) list.push(photo); else days.set(day, [photo]) }
  return [...days].sort(([a], [b]) => a < b ? 1 : -1).map(([day, list]) => ({ day, photos: list.sort((a, b) => a.name.localeCompare(b.name)) }))
}

/** "1.2 GB", "340 MB". */
export function sizeText(bytes: number): string {
  const mb = bytes / 1e6
  return mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.max(bytes ? 1 : 0, Math.round(mb))} MB`
}

/** The folder a photo lies in. */
export const parentOf = (path: string) => path.replace(/[\\/][^\\/]*$/, '')
