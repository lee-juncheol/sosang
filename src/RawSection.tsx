import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Translate } from './i18n'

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

/** One category of the adjustment panel, as in Lightroom: a title that folds it, and it
 *  remembers how it was left. A right-click on the title has the solo mode. */
export function RawSection({ t, id, title, children }: { t: Translate; id: string; title: string; children: ReactNode }) {
  const { open: all, solo } = useSyncExternalStore(subscribe, snapshot)
  const open = all[id] ?? OPEN.includes(id)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const item = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!menu) return
    item.current?.focus()
    const close = (event: Event) => { if (!item.current?.contains(event.target as Node)) setMenu(null) }
    window.addEventListener('pointerdown', close, true); window.addEventListener('wheel', close, true); window.addEventListener('blur', close)
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('wheel', close, true); window.removeEventListener('blur', close) }
  }, [menu])
  const toggle = () => set({ ...panels, open: panels.solo ? only(id, !open) : { ...panels.open, [id]: !open } })
  const toggleSolo = () => { setMenu(null); set(panels.solo ? { ...panels, solo: false } : { solo: true, open: only(id, true) }) }
  return <details className="raw-section" data-id={id} open={open}>
    <summary onClick={event => { event.preventDefault(); toggle() }} onContextMenu={event => { event.preventDefault(); setMenu({ x: Math.min(event.clientX, window.innerWidth - 160), y: Math.min(event.clientY, window.innerHeight - 50) }) }}>{title}</summary>
    <div className="raw-section-body">{children}</div>
    {menu && createPortal(<div className="raw-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
      <button ref={item} type="button" role="menuitemcheckbox" aria-checked={solo} onClick={toggleSolo} onKeyDown={event => { if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); setMenu(null) } }}><i aria-hidden="true">{solo ? '✓' : ''}</i>{t('솔로 모드')}</button>
    </div>, document.body)}
  </details>
}
