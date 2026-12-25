import { useRef, useState } from 'react'
import type { Translate } from './i18n'
import { curveFunction, isStraight, NO_CURVE, STRAIGHT, type Channel, type Curve, type Point } from './rawCurve.ts'

const SIZE = 200
/** Room around the plot so the end points are not cut off. */
const PAD = 6
const COLOURS: Record<Channel, string> = { rgb: '#e8e8ec', r: '#ff6b6b', g: '#6bd46b', b: '#6b9bff' }
const clamp = (v: number) => Math.min(1, Math.max(0, v))

/** The tone curve: click to add a point, drag to move it, double-click to remove it. */
export function RawCurve({ t, curve, disabled, onChange }: { t: Translate; curve: Curve; disabled: boolean; onChange: (next: Curve, tag: string) => void }) {
  const [channel, setChannel] = useState<Channel>('rgb')
  const box = useRef<SVGSVGElement>(null)
  const dragged = useRef<number | null>(null)
  const points = curve[channel]
  const set = (next: Point[], tag = '') => onChange({ ...curve, [channel]: next }, tag)
  const at = (event: React.PointerEvent | React.MouseEvent): Point => {
    const r = box.current!.getBoundingClientRect()
    const scale = (SIZE + PAD * 2) / r.width
    return [clamp(((event.clientX - r.left) * scale - PAD) / SIZE), clamp(1 - ((event.clientY - r.top) * scale - PAD) / SIZE)]
  }
  const near = ([x, y]: Point) => points.findIndex(p => Math.hypot(p[0] - x, p[1] - y) < 0.05)
  const line = (() => { const f = curveFunction(points); return Array.from({ length: 65 }, (_, i) => `${i / 64 * SIZE},${(1 - f(i / 64)) * SIZE}`).join(' ') })()

  return <div className="raw-curve">
    <div className="courier-segmented" role="group" aria-label={t('채널')}>{(['rgb', 'r', 'g', 'b'] as const).map(id => <button key={id} type="button" className={channel === id ? 'active' : ''} onClick={() => setChannel(id)}>{id.toUpperCase()}</button>)}</div>
    <svg ref={box} viewBox={`${-PAD} ${-PAD} ${SIZE + PAD * 2} ${SIZE + PAD * 2}`} role="img" aria-label={t('톤 커브')}
      onPointerDown={e => {
        if (disabled) return
        const p = at(e)
        let index = near(p)
        if (index < 0) { const next = [...points, p].sort((a, b) => a[0] - b[0]); index = next.indexOf(p); set(next, `curve:${channel}`) }
        dragged.current = index
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e => {
        const i = dragged.current
        if (i === null) return
        const [x, y] = at(e)
        // A point stays between its neighbours.
        const low = i ? points[i - 1][0] + 0.02 : 0, high = i < points.length - 1 ? points[i + 1][0] - 0.02 : 1
        set(points.map((p, k): Point => k === i ? [Math.min(high, Math.max(low, x)), y] : p), `curve:${channel}`)
      }}
      onPointerUp={() => { dragged.current = null }}
      onDoubleClick={e => { const i = near(at(e)); if (!disabled && i > 0 && i < points.length - 1) set(points.filter((_, k) => k !== i)) }}>
      {[0.25, 0.5, 0.75].map(v => <g key={v}><line x1={v * SIZE} x2={v * SIZE} y1={0} y2={SIZE}/><line y1={v * SIZE} y2={v * SIZE} x1={0} x2={SIZE}/></g>)}
      <polyline points={line} style={{ stroke: COLOURS[channel] }}/>
      {points.map(([x, y], i) => <circle key={i} cx={x * SIZE} cy={(1 - y) * SIZE} r={3.5} style={{ stroke: COLOURS[channel] }}/>)}
    </svg>
    <button type="button" className="raw-link" disabled={disabled || Object.values(curve).every(isStraight)} onClick={() => onChange(NO_CURVE, '')}>{t('곡선 되돌리기')}</button>
    {!isStraight(points) && <button type="button" className="raw-link" disabled={disabled} onClick={() => set(STRAIGHT)}>{t('이 채널만 되돌리기')}</button>}
  </div>
}
