import { useEffect, useRef, type PointerEvent } from 'react'

/** How long the mouse stays on a look before its files are fetched, and before the preview shows it. */
const FETCH_MS = 50
const SHOW_MS = 140

/** Hover preview for a list of looks: `over` goes on each item's pointermove, `stop` on its pointerleave. */
export function useHoverIntent() {
  const point = useRef(''), target = useRef('')
  const showTimer = useRef(0), fetchTimer = useRef(0)
  const stop = () => { window.clearTimeout(showTimer.current); window.clearTimeout(fetchTimer.current); target.current = '' }
  useEffect(() => stop, [])
  function over(e: PointerEvent, item: string, show: () => void, fetchFiles?: () => void) {
    // Scrolling the list moves rows under a still mouse: only real movement counts.
    const at = `${e.screenX},${e.screenY}`
    if (e.pointerType !== 'mouse' || e.buttons || at === point.current) return
    point.current = at
    if (item === target.current) return // Still on the same item: its timers keep running.
    stop()
    target.current = item
    if (fetchFiles) fetchTimer.current = window.setTimeout(fetchFiles, FETCH_MS)
    showTimer.current = window.setTimeout(show, SHOW_MS)
  }
  return { over, stop }
}
