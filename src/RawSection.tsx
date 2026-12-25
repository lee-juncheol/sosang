import { useSyncExternalStore, type ReactNode } from 'react'

const KEY = 'sosang-raw-sections'
const SOLO_KEY = 'sosang-raw-solo'
/** Open from the start; the rest stay folded until opened. */
const OPEN: readonly string[] = ['effects', 'basic']

type Panels = { open: Record<string, boolean>; solo: boolean }
function read<T>(key: string, fallback: T): T {
  try { return (JSON.parse(localStorage.getItem(key) || 'null') as T | null) ?? fallback } catch { return fallback }
}
let panels: Panels = { open: read(KEY, {}), solo: read(SOLO_KEY, false) }
const listeners = new Set<() => void>()
function set(next: Panels) {
  panels = next
  try { localStorage.setItem(KEY, JSON.stringify(next.open)); localStorage.setItem(SOLO_KEY, JSON.stringify(next.solo)) } catch { /* Kept for this visit only. */ }
  listeners.forEach(listener => listener())
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const snapshot = () => panels

/** The panel to fold or open; in solo mode the others fold. */
const only = (id: string, open: boolean) => ({ ...Object.fromEntries([...OPEN, ...Object.keys(panels.open)].map(key => [key, false])), [id]: open })

export const soloOn = () => panels.solo
export const toggleSolo = (id: string) => set(panels.solo ? { ...panels, solo: false } : { solo: true, open: only(id, true) })
/** Fold or open all of them; all open is not possible in solo mode, so that ends. */
export const foldAll = (ids: string[], open: boolean) => set({ solo: panels.solo && !open, open: { ...panels.open, ...Object.fromEntries(ids.map(id => [id, open])) } })

/** One category of the adjustment panel, as in Lightroom: a title that folds it, and it
 *  remembers how it was left. */
export function RawSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const { open: all } = useSyncExternalStore(subscribe, snapshot)
  const open = all[id] ?? OPEN.includes(id)
  const toggle = () => set({ ...panels, open: panels.solo ? only(id, !open) : { ...panels.open, [id]: !open } })
  return <details className="raw-section" data-id={id} open={open}>
    <summary onClick={event => { event.preventDefault(); toggle() }}>{title}</summary>
    <div className="raw-section-body">{children}</div>
  </details>
}
