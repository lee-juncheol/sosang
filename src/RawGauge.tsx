import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { typedNumber } from './rawOutput.ts'

type Change = (value: number, settled: boolean) => void

/** The number of a gauge: click to type it, drag sideways or press up and down to change it. */
function GaugeValue({ label, value, min, max, step, digits, text, disabled, onChange }: { label: string; value: number; min: number; max: number; step: number; digits: number; text: string; disabled: boolean; onChange: Change }) {
  const [draft, setDraft] = useState<string | null>(null)
  // Read on blur, which can come before the next render.
  const typed = useRef<string | null>(null)
  /** What Esc goes back to, also after the arrow keys have changed the photo. */
  const entered = useRef(value)
  const scrub = useRef<{ x: number; start: number; moved: boolean } | null>(null)
  const write = (next: string | null) => { typed.current = next; setDraft(next) }
  const near = (n: number) => typedNumber(String(n), min, max, step) ?? value
  return <input type="text" inputMode="decimal" className="raw-value" aria-label={label} disabled={disabled} value={draft ?? text}
    onChange={e => write(e.target.value)}
    onFocus={e => { entered.current = value; write(value.toFixed(digits)); const field = e.currentTarget; requestAnimationFrame(() => field.select()) }}
    onBlur={() => {
      const next = typed.current === null || typed.current === value.toFixed(digits) ? null : typedNumber(typed.current, min, max, step)
      write(null)
      if (next !== null && next !== value) onChange(next, true)
    }}
    onKeyDown={e => {
      if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (value !== entered.current) onChange(entered.current, false); write(null); e.currentTarget.blur() }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        const from = typedNumber(typed.current ?? '', min, max, step) ?? value
        const next = near(from + step * (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1))
        write(next.toFixed(digits)); onChange(next, false)
      }
    }}
    // A press alone starts typing when it is let go; until then it may become a drag.
    onMouseDown={e => { if (document.activeElement !== e.currentTarget) e.preventDefault() }}
    onPointerDown={e => { if (disabled || e.button || document.activeElement === e.currentTarget) return; scrub.current = { x: e.clientX, start: value, moved: false }; e.currentTarget.setPointerCapture(e.pointerId) }}
    onPointerMove={e => {
      const s = scrub.current
      if (!s) return
      const dx = e.clientX - s.x
      if (!s.moved && Math.abs(dx) < 4) return
      if (!s.moved) { s.moved = true; (document.activeElement as HTMLElement | null)?.blur?.() }
      const next = near(s.start + dx * (max - min) / 200)
      if (next !== value) onChange(next, false)
    }}
    onPointerCancel={() => { scrub.current = null }}
    onPointerUp={e => { const s = scrub.current; scrub.current = null; if (s && !s.moved) e.currentTarget.focus() }}/>
}

type Nudge = { by: number } | 'reset' | 'show'
/** Move a gauge by whole steps, or reset it, from outside: the keys and menus of the RAW tab.
 *  `show` reports another value and then the present one, which tells what the gauge changes. */
export const nudge = (gauge: Element, detail: Nudge) => gauge.dispatchEvent(new CustomEvent('raw-nudge', { detail }))

/** One line of the panel: name, thin track, number. Double-click the name or the track to reset.
 *  `settled` is false while a drag is still going on. */
export function RawGauge({ label, value, min = -100, max = 100, step = 1, neutral = 0, suffix = '', dot, disabled = false, onChange }: {
  label: string; value: number; min?: number; max?: number; step?: number; neutral?: number; suffix?: string; dot?: string; disabled?: boolean; onChange: Change
}) {
  const digits = step < 0.1 ? 2 : step < 1 ? 1 : 0
  const text = `${min < 0 && value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}${suffix}`
  const reset = () => onChange(neutral, true)
  const row = useRef<HTMLDivElement>(null)
  const nudged = useRef<(detail: Nudge) => void>(() => {})
  nudged.current = detail => {
    if (disabled) return
    if (detail === 'reset') { flushSync(reset); return }
    if (detail === 'show') { onChange(value === min ? max : min, true); onChange(value, true); return }
    const next = typedNumber(String(value + detail.by * step), min, max, step)
    // Drawn at once, so that the next press adds to this one.
    if (next !== null && next !== value) flushSync(() => onChange(next, false))
  }
  useEffect(() => {
    const element = row.current!
    const onNudge = (event: Event) => nudged.current((event as CustomEvent).detail)
    element.addEventListener('raw-nudge', onNudge)
    return () => element.removeEventListener('raw-nudge', onNudge)
  }, [])
  return <div ref={row} className="raw-gauge">
    <span onDoubleClick={disabled ? undefined : reset}>{dot && <i className="raw-dot" style={{ background: dot }} aria-hidden="true"/>}{label}</span>
    <input type="range" aria-label={label} aria-valuetext={text} min={min} max={max} step={step} disabled={disabled} value={value} onChange={e => onChange(Number(e.target.value), false)} onDoubleClick={reset}/>
    <GaugeValue label={label} value={value} min={min} max={max} step={step} digits={digits} text={text} disabled={disabled} onChange={onChange}/>
  </div>
}
