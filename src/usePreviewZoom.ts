import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react'

type View = { k: number; x: number; y: number }
const FIT: View = { k: 1, x: 0, y: 0 }

/** Zoom for the studio preview: double-click toggles fit ↔ 100% (one image pixel per screen
 *  pixel), ctrl/⌘-wheel and trackpad pinch zoom around the pointer, and a zoomed picture is
 *  moved by dragging or two-finger scrolling. k = 1 is "fit"; every image layer gets the same
 *  transform through --zt, so the before/after split stays put. */
export function usePreviewZoom() {
  const ref = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<View>(FIT)
  const live = useRef(view)
  live.current = view

  // Scale that shows the picture at 100%, and the largest zoom allowed.
  const limits = useCallback(() => {
    const box = ref.current, img = box?.querySelector<HTMLImageElement>('img.preview-image')
    const w = box?.clientWidth || 1, h = box?.clientHeight || 1
    const fit = img?.naturalWidth ? Math.min(w / img.naturalWidth, h / img.naturalHeight) : 1
    const actual = 1 / fit > 1.05 ? 1 / fit : 2
    return { w, h, fit, actual, max: Math.max(4, actual * 2) }
  }, [])

  const apply = useCallback((k: number, px: number, py: number) => {
    const { w, h, max } = limits()
    const cur = live.current
    const k2 = Math.min(max, Math.max(1, k))
    const clamp = (v: number, size: number) => Math.min(0, Math.max(size * (1 - k2), v))
    const next = k2 <= 1.001 ? FIT : { k: k2, x: clamp(px - (px - cur.x) * (k2 / cur.k), w), y: clamp(py - (py - cur.y) * (k2 / cur.k), h) }
    live.current = next; setView(next)
  }, [limits])

  const pan = useCallback((dx: number, dy: number) => {
    const { w, h } = limits(), cur = live.current
    if (cur.k <= 1) return
    const clamp = (v: number, size: number) => Math.min(0, Math.max(size * (1 - cur.k), v))
    const next = { k: cur.k, x: clamp(cur.x + dx, w), y: clamp(cur.y + dy, h) }
    live.current = next; setView(next)
  }, [limits])

  const point = (clientX: number, clientY: number) => {
    const r = ref.current!.getBoundingClientRect()
    return [clientX - r.left, clientY - r.top] as const
  }
  const center = () => { const { w, h } = limits(); return [w / 2, h / 2] as const }

  // Wheel and Safari/WKWebView gesture events need non-passive listeners to stop page zoom/scroll.
  useEffect(() => {
    const box = ref.current
    if (!box) return
    let gestureStart = 1
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const [px, py] = point(e.clientX, e.clientY)
        apply(live.current.k * Math.exp(-e.deltaY * 0.01), px, py)
      } else if (live.current.k > 1) {
        e.preventDefault()
        pan(-e.deltaX, -e.deltaY)
      }
    }
    const gestureStartHandler = (e: Event) => { e.preventDefault(); gestureStart = live.current.k }
    const gestureChange = (e: Event) => {
      e.preventDefault()
      const g = e as Event & { scale: number; clientX: number; clientY: number }
      const [px, py] = point(g.clientX, g.clientY)
      apply(gestureStart * g.scale, px, py)
    }
    box.addEventListener('wheel', wheel, { passive: false })
    box.addEventListener('gesturestart', gestureStartHandler)
    box.addEventListener('gesturechange', gestureChange)
    return () => {
      box.removeEventListener('wheel', wheel)
      box.removeEventListener('gesturestart', gestureStartHandler)
      box.removeEventListener('gesturechange', gestureChange)
    }
  }, [apply, pan])

  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const handlers = {
    onDoubleClick: (e: MouseEvent<HTMLDivElement>) => {
      const [px, py] = point(e.clientX, e.clientY)
      if (live.current.k > 1) apply(1, px, py)
      else apply(limits().actual, px, py)
    },
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (live.current.k <= 1 || e.button !== 0) return
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      const d = drag.current
      if (!d || d.id !== e.pointerId) return
      pan(e.clientX - d.x, e.clientY - d.y)
      drag.current = { id: d.id, x: e.clientX, y: e.clientY }
    },
    onPointerUp: () => { drag.current = null },
    onPointerCancel: () => { drag.current = null },
  }

  const { max, fit } = limits()
  const sliderValue = Math.round(100 * Math.log(view.k) / Math.log(max))
  return {
    ref, handlers,
    zoomed: view.k > 1,
    percent: Math.round(view.k * fit * 100),
    sliderValue,
    style: { '--zt': `translate(${view.x}px, ${view.y}px) scale(${view.k})` } as CSSProperties,
    setSlider: (v: number) => { const [px, py] = center(); apply(Math.pow(max, v / 100), px, py) },
    step: (dir: 1 | -1) => { const [px, py] = center(); apply(live.current.k * (dir > 0 ? 1.25 : 0.8), px, py) },
    toActual: () => { const [px, py] = center(); apply(limits().actual, px, py) },
    reset: () => { live.current = FIT; setView(FIT) },
  }
}
