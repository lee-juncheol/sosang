import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Translate } from './i18n'

export type MenuItem = { label: string; keys?: string; on?: boolean; disabled?: boolean; run: () => void } | { rating: number; rate: (stars: number) => void } | '-'

/** The right-click menu: a list of actions next to the pointer. The press that closes it does nothing else. */
export function RawMenu({ t, x, y, items, onClose }: { t: Translate; x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: x, top: y })
  // Beside the pointer, or as far from it as the window needs.
  useLayoutEffect(() => {
    const { width, height } = box.current!.getBoundingClientRect()
    setAt({ left: Math.max(6, Math.min(x, window.innerWidth - width - 6)), top: Math.max(6, Math.min(y, window.innerHeight - height - 6)) })
  }, [x, y, items.length])
  useEffect(() => {
    box.current?.focus()
    window.addEventListener('blur', onClose); window.addEventListener('resize', onClose)
    return () => { window.removeEventListener('blur', onClose); window.removeEventListener('resize', onClose) }
  }, [])
  function onKeyDown(event: React.KeyboardEvent) {
    // Shortcuts keep working; they act on the photos, not on the menu.
    if (event.metaKey || event.ctrlKey) { if (event.key !== 'Meta' && event.key !== 'Control') onClose(); return }
    event.stopPropagation()
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); onClose(); return }
    const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[event.key]
    if (!step) return
    event.preventDefault()
    const all = [...box.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const now = all.indexOf(document.activeElement as HTMLButtonElement)
    all[now < 0 ? step > 0 ? 0 : all.length - 1 : (now + step + all.length) % all.length]?.focus()
  }
  const pick = (run: () => void) => () => { onClose(); run() }
  return createPortal(<>
    <div className="raw-menu-back" onPointerDown={onClose} onWheel={onClose}/>
    <div ref={box} className="raw-menu" role="menu" tabIndex={-1} style={at} onKeyDown={onKeyDown}>
      {items.map((item, index) => item === '-' ? <hr key={index}/>
        : 'rate' in item ? <div key={index} className="raw-menu-stars" role="group" aria-label={t('별점')}>{[1, 2, 3, 4, 5].map(n => <button key={n} type="button" role="menuitemradio" aria-checked={item.rating === n} aria-label={`${n}`} onClick={pick(() => item.rate(item.rating === n ? 0 : n))}>{item.rating >= n ? '★' : '☆'}</button>)}</div>
          : <button key={index} type="button" role={item.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.on} disabled={item.disabled} onClick={pick(item.run)}><i aria-hidden="true">{item.on ? '✓' : ''}</i>{item.label}{item.keys && <kbd>{item.keys}</kbd>}</button>)}
    </div>
  </>, document.body)
}
