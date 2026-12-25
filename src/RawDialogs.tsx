import { useEffect, useRef, useState, type ReactNode } from 'react'
import { RawGauge } from './RawGauge'
import { DEFAULT_FRAME, drawFramed, FRAME_COLORS, FRAME_ITEMS, FRAME_LIMITS, frameBorders, type Align, type Frame } from './rawFrame.ts'
import type { Translate } from './i18n'
import { keyLabel, SHORTCUTS } from './rawShortcuts.ts'
import type { UserPreset } from './rawStore.ts'
import { counted, LONG_EDGES, USES, type PasteParts, type Use } from './rawOutput.ts'

export type Saving = { use: Use; longEdge: number; frame: Frame; format: 'jpg' | 'webp'; quality: 72 | 100 }

function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDialogElement>(null)
  const confirm = () => box.current?.querySelector<HTMLButtonElement>('.raw-save')
  // autoFocus runs while the dialog is still closed, and showModal then takes the first control.
  useEffect(() => { box.current?.showModal(); const name = box.current?.querySelector<HTMLInputElement>('.raw-name'); if (name) name.select(); else confirm()?.focus() }, [])
  /** Enter confirms from anywhere except a control that uses it itself. */
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing || (event.target as HTMLElement).closest('button,select,input[type=color]')) return
    event.preventDefault(); confirm()?.click()
  }
  return <dialog ref={box} className={`raw-dialog${wide ? ' wide' : ''}`} onClose={onClose} onKeyDown={onKeyDown} onClick={e => { if (e.target === box.current) onClose() }}>
    <div tabIndex={-1}><h2>{title}</h2>{children}</div>
  </dialog>
}

const PARTS = [['look', 'LUT'], ['strength', '강도'], ['develop', '조정'], ['ratio', '자르기 비율'], ['level', '수평'], ['effects', '필름 효과']] as const

const PartsList = ({ t, parts, onParts }: { t: Translate; parts: PasteParts; onParts: (next: PasteParts) => void }) => <div className="raw-parts">{PARTS.map(([key, label]) => <label key={key} className="courier-check"><input type="checkbox" checked={!!parts[key]} onChange={e => onParts({ ...parts, [key]: e.target.checked })}/>{t(label)}</label>)}</div>

/** Save the open photo's settings as a preset, or change one that is saved. */
export function PresetDialog({ t, preset, name: first, initial, canUse, onSave, onDelete, onClose }: { t: Translate; preset: UserPreset | null; name: string; initial: PasteParts; canUse: boolean; onSave: (name: string, parts: PasteParts | null) => void; onDelete: () => void; onClose: () => void }) {
  const [name, setName] = useState(first)
  const [parts, setParts] = useState(initial)
  const [replace, setReplace] = useState(!preset)
  return <Dialog title={preset ? t('프리셋 고치기') : t('프리셋 저장')} onClose={onClose}>
    <label className="raw-field"><span>{t('이름')}</span><input type="text" className="raw-name" maxLength={60} value={name} onChange={e => setName(e.target.value)}/></label>
    {preset && <label className="courier-check"><input type="checkbox" disabled={!canUse} checked={replace} onChange={e => setReplace(e.target.checked)}/>{t('지금 사진의 설정으로 바꾸기')}</label>}
    {replace && <PartsList t={t} parts={parts} onParts={setParts}/>}
    <footer>
      {preset && <button type="button" className="raw-link" onClick={onDelete}>{t('삭제')}</button>}
      <span/>
      <button type="button" className="courier-folder" onClick={onClose}>{t('취소')}</button>
      <button type="button" className="raw-save" disabled={!name.trim() || replace && !Object.values(parts).some(Boolean)} onClick={() => onSave(name, replace ? parts : null)}>{t('저장')}</button>
    </footer>
  </Dialog>
}

/** Which settings to copy or sync, as in Lightroom's dialog. */
export function PartsDialog({ t, title, confirm, initial, onConfirm, onClose }: { t: Translate; title: string; confirm: string; initial: PasteParts; onConfirm: (parts: PasteParts) => void; onClose: () => void }) {
  const [parts, setParts] = useState(initial)
  const all = (on: boolean) => setParts({ look: on, strength: on, develop: on, ratio: on, level: on, effects: on })
  return <Dialog title={title} onClose={onClose}>
    <PartsList t={t} parts={parts} onParts={setParts}/>
    <footer>
      <button type="button" className="raw-link" onClick={() => all(true)}>{t('모두 선택')}</button>
      <button type="button" className="raw-link" onClick={() => all(false)}>{t('선택 안 함')}</button>
      <span/>
      <button type="button" className="courier-folder" onClick={onClose}>{t('취소')}</button>
      <button type="button" className="raw-save" disabled={!Object.values(parts).some(Boolean)} onClick={() => onConfirm(parts)}>{confirm}</button>
    </footer>
  </Dialog>
}

export function ShortcutsDialog({ t, mac, onClose }: { t: Translate; mac: boolean; onClose: () => void }) {
  return <Dialog title={t('단축키')} onClose={onClose} wide>
    <div className="raw-shortcuts"><div>{SHORTCUTS.map(group => <section key={group.title}><h3>{t(group.title)}</h3><dl>
      {group.keys.map(([label, ...keys]) => <div key={label}><dt>{t(label)}</dt><dd>{keys.map(key => <kbd key={key}>{keyLabel(key, mac)}</kbd>)}</dd></div>)}
    </dl></section>)}</div></div>
    <footer><span/><button type="button" className="raw-save" onClick={onClose}>{t('닫기')}</button></footer>
  </Dialog>
}

export function DenoiseDialog({ t, onConfirm, onClose }: { t: Translate; onConfirm: () => void; onClose: () => void }) {
  return <Dialog title={t('AI 노이즈 제거 모델 내려받기')} onClose={onClose}>
    <p className="raw-note-text">{t('약 29MB를 내려받아요')}</p>
    <p className="raw-note-text">RawNIND (Benoit Brummer, UCLouvain) · GPL-3.0 · github.com/trougnouf/rawnind_jddc</p>
    <footer><span/>
      <button type="button" className="courier-folder" onClick={onClose}>{t('취소')}</button>
      <button type="button" className="raw-save" onClick={onConfirm}>{t('내려받기')}</button>
    </footer>
  </Dialog>
}

/** The framed picture as it will be saved. Its borders can be dragged. */
function FramePreview({ t, photo, frame, lines, onFrame }: { t: Translate; photo: HTMLCanvasElement | null; frame: Frame; lines: string[]; onFrame: (next: Frame) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ key: 'side' | 'bottom'; from: number; start: number; perPixel: number } | null>(null)
  const [, redraw] = useState(0)
  useEffect(() => {
    if (!photo || !canvas.current) return
    drawFramed(canvas.current, photo, frame, lines)
    redraw(n => n + 1)
  }, [photo, frame, lines.join('|')])
  const borders = photo && frame.on ? frameBorders(photo.width, photo.height, frame) : null
  const size = photo && borders ? { width: photo.width + borders.side * 2, height: photo.height + borders.side + borders.bottom } : null
  const grab = (key: 'side' | 'bottom') => (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!photo || !canvas.current || !size) return
    // Screen pixels to percent of the picture's short side, as shown when the drag starts.
    const shown = canvas.current.getBoundingClientRect().width / size.width
    drag.current = { key, from: key === 'side' ? event.clientX : event.clientY, start: frame[key], perPixel: 100 / (Math.min(photo.width, photo.height) * shown) }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const move = (event: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    // The side grip sits on the photo's left edge: dragging it right widens the border.
    const delta = (d.key === 'side' ? event.clientX : event.clientY) - d.from
    const [min, max] = FRAME_LIMITS[d.key]
    onFrame({ ...frame, [d.key]: Math.round(Math.min(max, Math.max(min, d.start + delta * d.perPixel)) * 10) / 10 })
  }
  const release = () => { drag.current = null }
  return <div className="raw-export-preview">
    <div className="raw-export-canvas">
      <canvas ref={canvas}/>
      {size && borders && <>
        <button type="button" className="raw-grip side" style={{ left: `${borders.side / size.width * 100}%`, top: `${(borders.side + photo!.height / 2) / size.height * 100}%` }} aria-label={t('테두리 두께 끌기')} onPointerDown={grab('side')} onPointerMove={move} onPointerUp={release}/>
        <button type="button" className="raw-grip bottom" style={{ left: '50%', top: '100%' }} aria-label={t('아래 여백 끌기')} onPointerDown={grab('bottom')} onPointerMove={move} onPointerUp={release}/>
      </>}
    </div>
  </div>
}

export function ExportDialog({ t, count, folder, saving, photo, size, own, cutAll, onCutAll, lines, onSaving, onFolder, onExport, onClose }: {
  t: Translate; count: number; folder: string | null; saving: Saving; photo: HTMLCanvasElement | null; lines: (frame: Frame) => string[]
  /** Pixels of the open photo's file, and how many photos have another ratio of their own. */
  size: { width: number; height: number } | null; own: number; cutAll: boolean; onCutAll: (on: boolean) => void
  onSaving: (next: Saving) => void; onFolder: () => void; onExport: () => void; onClose: () => void
}) {
  const frame = saving.frame
  const set = (next: Partial<Frame>) => onSaving({ ...saving, frame: { ...frame, ...next } })
  const gauge = (key: 'side' | 'bottom' | 'text', label: string) => <RawGauge label={t(label)} min={FRAME_LIMITS[key][0]} max={FRAME_LIMITS[key][1]} step={0.1} neutral={DEFAULT_FRAME[key]} value={frame[key]} onChange={value => set({ [key]: value })}/>
  return <Dialog title={t(counted('{0}장 내보내기', count), [count])} onClose={onClose} wide>
    <div className="raw-export">
      <FramePreview t={t} photo={photo} frame={frame} lines={lines(frame)} onFrame={next => onSaving({ ...saving, frame: next })}/>
      <div className="raw-export-options">
        <div className="raw-field raw-wide"><span>{t('저장 폴더')}</span><output>{folder ?? t('고르지 않음')}</output><button type="button" className="courier-folder" onClick={onFolder}>{t('폴더 선택')}</button></div>
        <div className="courier-segmented raw-uses" role="group" aria-label={t('용도')}>{([['', '원본 크기'], ['feed', '피드 4:5'], ['story', '스토리 9:16']] as const).map(([id, label]) => { const on = saving.use === id && (!!id || !saving.longEdge); return <button key={id} type="button" className={on ? 'active' : ''} aria-pressed={on} onClick={() => onSaving({ ...saving, use: id, longEdge: id ? saving.longEdge : 0 })}>{t(label)}</button> })}</div>
        {saving.use && own > 0 && <label className="courier-check raw-own"><input type="checkbox" checked={cutAll} onChange={e => onCutAll(e.target.checked)}/>{t('따로 자른 {0}장도 {1} 비율로 자르기', [own, USES[saving.use].ratio])}</label>}
        <label className="raw-field raw-wide"><span>{t('크기 (긴 변)')}</span><select value={saving.use ? 'use' : saving.longEdge} onChange={e => onSaving({ ...saving, use: '', longEdge: Number(e.target.value) })}>{saving.use && <option value="use">{USES[saving.use].width} × {USES[saving.use].height}</option>}{LONG_EDGES.map(edge => <option key={edge} value={edge}>{edge ? `${edge}px` : t('원본 크기')}</option>)}</select></label>
        {size && <div className="raw-field raw-size"><span>{count > 1 ? t('저장 크기 (지금 사진)') : t('저장 크기')}</span><output>{size.width} × {size.height}</output></div>}
        <div className="courier-segmented" role="group" aria-label={t('파일 형식')}>{([['jpg', 'JPG'], ['webp', 'WebP']] as const).map(([id, label]) => <button key={id} type="button" className={saving.format === id ? 'active' : ''} aria-pressed={saving.format === id} onClick={() => onSaving({ ...saving, format: id })}>{label}</button>)}</div>
        {saving.format === 'webp' && <div className="courier-segmented" role="group" aria-label={t('WebP 품질')}>{([72, 100] as const).map(quality => <button key={quality} type="button" className={saving.quality === quality ? 'active' : ''} aria-pressed={saving.quality === quality} onClick={() => onSaving({ ...saving, quality })}>{quality}%</button>)}</div>}
        <label className="courier-check"><input type="checkbox" checked={frame.on} onChange={e => set({ on: e.target.checked })}/>{t('프레임 넣기')}</label>
        {frame.on && <>
          <h3>{t('프레임 색')}</h3>
          <div className="raw-swatches" role="group" aria-label={t('프레임 색')}>
            {FRAME_COLORS.map(color => <button key={color} type="button" style={{ background: color }} aria-label={color} aria-pressed={frame.color === color} onClick={() => set({ color })}/>)}
            <input type="color" value={frame.color} aria-label={t('직접 고르기')} title={t('직접 고르기')} onChange={e => set({ color: e.target.value })}/>
          </div>
          <h3>{t('크기')}</h3>
          {gauge('side', '테두리')}
          {gauge('bottom', '아래 여백')}
          {gauge('text', '글자')}
          <h3>{t('넣을 내용')}</h3>
          <div className="raw-parts">{FRAME_ITEMS.map(item => <label key={item.key} className="courier-check"><input type="checkbox" checked={frame.items[item.key]} onChange={e => set({ items: { ...frame.items, [item.key]: e.target.checked } })}/>{t(item.label)}</label>)}</div>
          <div className="courier-segmented" role="group" aria-label={t('정렬')}>{([['left', '좌측'], ['center', '중앙'], ['right', '우측']] as const).map(([id, label]) => <button key={id} type="button" className={frame.align === id ? 'active' : ''} onClick={() => set({ align: id as Align })}>{t(label)}</button>)}</div>
        </>}
      </div>
    </div>
    <footer><span/>
      <button type="button" className="courier-folder" onClick={onClose}>{t('취소')}</button>
      <button type="button" className="raw-save" onClick={onExport}>{t('내보내기')}</button>
    </footer>
  </Dialog>
}
