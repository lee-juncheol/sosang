import { RawGauge } from './RawGauge'
import { DEFAULT_FRAME, FRAME_COLORS, FRAME_ITEMS, FRAME_LIMITS, type Align, type Frame } from './rawFrame.ts'
import type { Translate } from './i18n'

/** The switch and settings of the frame around a saved picture. Without `lut` there is no LUT
 *  name to write on it. */
export function FrameControls({ t, frame, lut, disabled = false, onFrame }: { t: Translate; frame: Frame; lut: boolean; disabled?: boolean; onFrame: (next: Frame) => void }) {
  const set = (next: Partial<Frame>) => onFrame({ ...frame, ...next })
  const gauge = (key: keyof typeof FRAME_LIMITS, label: string) => <RawGauge label={t(label)} min={FRAME_LIMITS[key][0]} max={FRAME_LIMITS[key][1]} step={0.1} neutral={DEFAULT_FRAME[key]} value={frame[key]} disabled={disabled} onChange={value => set({ [key]: value })}/>
  return <>
    <label className="courier-check"><input type="checkbox" checked={frame.on} disabled={disabled} onChange={e => set({ on: e.target.checked })}/>{t('프레임 넣기')}</label>
    {frame.on && <>
      <h3>{t('프레임 색')}</h3>
      <div className="raw-swatches" role="group" aria-label={t('프레임 색')}>
        {FRAME_COLORS.map(color => <button key={color} type="button" style={{ background: color }} aria-label={color} aria-pressed={frame.color === color} disabled={disabled} onClick={() => set({ color })}/>)}
        <input type="color" value={frame.color} aria-label={t('직접 고르기')} title={t('직접 고르기')} disabled={disabled} onChange={e => set({ color: e.target.value })}/>
      </div>
      <h3>{t('여백')}</h3>
      {gauge('top', '위')}
      {gauge('bottom', '아래')}
      {gauge('left', '왼쪽')}
      {gauge('right', '오른쪽')}
      <h3>{t('글자')}</h3>
      {gauge('text', '크기')}
      <h3>{t('넣을 내용')}</h3>
      <div className="raw-parts">{FRAME_ITEMS.filter(item => lut || item.key !== 'lut').map(item => <label key={item.key} className="courier-check"><input type="checkbox" checked={frame.items[item.key]} disabled={disabled} onChange={e => set({ items: { ...frame.items, [item.key]: e.target.checked } })}/>{t(item.label)}</label>)}</div>
      <div className="courier-segmented" role="group" aria-label={t('정렬')}>{([['left', '좌측'], ['center', '중앙'], ['right', '우측']] as const).map(([id, label]) => <button key={id} type="button" className={frame.align === id ? 'active' : ''} aria-pressed={frame.align === id} disabled={disabled} onClick={() => set({ align: id as Align })}>{t(label)}</button>)}</div>
    </>}
  </>
}
