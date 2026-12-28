import { useEffect, useMemo, useRef, useState } from 'react'
import type { Translate } from './i18n'
import { CourierError, courierPickFolder, rawCards, rawImport, rawImportKnown, rawImportList, type ImportKnown, type ImportPhoto, type PhotoCard } from './platform.ts'
import { Dialog } from './RawDialogs'
import { Thumb } from './RawFilmstrip'
import { folderName } from './courierUtils.ts'
import { byDay, dayFolder, dayOf, sizeText } from './importDays.ts'
import { counted } from './rawOutput.ts'

const IMPORT_KEY = 'sosang-raw-import'
type Settings = { destination: string | null; byDate: boolean; preset: string }
function readSettings(): Settings {
  try {
    const stored = JSON.parse(localStorage.getItem(IMPORT_KEY) || '{}') as Partial<Settings>
    return { destination: typeof stored.destination === 'string' ? stored.destination : null, byDate: stored.byDate !== false, preset: typeof stored.preset === 'string' ? stored.preset : '' }
  } catch { return { destination: null, byDate: true, preset: '' } }
}

export type ImportResult = { folder: string; paths: string[]; preset: string; copied: boolean; failed: number }
export type ImportPreset = { value: string; label: string; own: boolean }

/** Photos of a card or folder to choose from, as in Lightroom: copied into the user's own
 *  folder, or opened where they are. */
export function RawImportDialog({ t, recent, presets, onDone, onClose }: { t: Translate; recent: string; presets: ImportPreset[]; onDone: (result: ImportResult) => void; onClose: () => void }) {
  const [cards, setCards] = useState<PhotoCard[]>([])
  const [folders, setFolders] = useState(() => recent ? [recent] : [])
  const [source, setSource] = useState<string | null>(null)
  const [photos, setPhotos] = useState<ImportPhoto[]>([])
  const [reading, setReading] = useState(false)
  const [mode, setMode] = useState<'copy' | 'add'>('copy')
  const [settings, setSettings] = useState(readSettings)
  /** Photos without a check mark. */
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set())
  /** Photos that are at the destination, and those of them the user wants the missing files for. */
  const [found, setFound] = useState<ReadonlyMap<string, ImportKnown>>(() => new Map())
  const [fill, setFill] = useState<ReadonlySet<string>>(() => new Set())
  const [checking, setChecking] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState('')
  const stopped = useRef(false), turn = useRef(0), last = useRef<string | null>(null), touched = useRef(false)

  const { destination, byDate } = settings
  const preset = presets.some(p => p.value === settings.preset) ? settings.preset : ''
  useEffect(() => { try { localStorage.setItem(IMPORT_KEY, JSON.stringify(settings)) } catch { /* Kept for this visit only. */ } }, [settings])
  useEffect(() => () => { stopped.current = true }, [])

  async function open(folder: string, from: 'copy' | 'add') {
    const now = ++turn.current
    touched.current = true
    setSource(folder); setMode(from); setPhotos([]); setOff(new Set()); setFill(new Set()); setFound(new Map()); setError(''); setReading(true); last.current = null
    try { const found = await rawImportList(folder); if (now === turn.current) setPhotos(found) }
    catch { if (now === turn.current) setError(t('폴더를 열 수 없어요: {0}', [folderName(folder)])) }
    finally { if (now === turn.current) setReading(false) }
  }
  const opened = useRef(open); opened.current = open
  // A card may be put in or taken out while the window is open.
  useEffect(() => {
    let live = true
    const look = () => rawCards().then(found => {
      if (!live) return
      setCards(old => JSON.stringify(old) === JSON.stringify(found) ? old : found)
      if (found.length && !touched.current) void opened.current(found[0].path, 'copy')
    }, () => {})
    void look()
    const timer = window.setInterval(look, 3000)
    return () => { live = false; window.clearInterval(timer) }
  }, [])
  useEffect(() => {
    setFound(new Map()); setChecking(false)
    if (mode !== 'copy' || !destination || !photos.length) return
    let live = true
    setChecking(true)
    rawImportKnown(photos.map(p => [p.path, dayFolder(dayOf(p), byDate)]), destination)
      .then(all => { if (live) setFound(new Map(all.map(k => [k.path, k]))) }, () => {})
      .finally(() => { if (live) setChecking(false) })
    return () => { live = false }
  }, [photos, mode, destination, byDate])

  async function pickSource() {
    try { const folder = await courierPickFolder(); if (!folder) return; setFolders(all => all.includes(folder) ? all : [folder, ...all]); await open(folder, 'add') } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  async function pickDestination() {
    setError('')
    try { const folder = await courierPickFolder(); if (folder) setSettings(s => ({ ...s, destination: folder })) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  const days = useMemo(() => byDay(photos), [photos])
  const order = useMemo(() => days.flatMap(d => d.photos.map(p => p.path)), [days])
  const there = (path: string) => found.get(path)?.missing.length === 0
  /** Files that are missing beside a photo at the destination may have been deleted on purpose, so they wait for a check mark. */
  const ticked = (path: string) => found.has(path) ? !there(path) && fill.has(path) : !off.has(path)
  const chosen = days.flatMap(d => d.photos).filter(p => ticked(p.path))
  const bytes = chosen.reduce((sum, p) => sum + (found.get(p.path) ?? p).bytes, 0)
  const check = (paths: string[], on: boolean) => {
    const change = (add: boolean) => (old: ReadonlySet<string>) => { const next = new Set(old); for (const path of paths) if (add) next.add(path); else next.delete(path); return next }
    setOff(change(!on)); setFill(change(on))
  }
  /** Shift takes everything since the last click along. */
  function toggle(path: string, on: boolean, range: boolean) {
    const from = range && last.current ? order.indexOf(last.current) : -1, to = order.indexOf(path)
    check(from < 0 ? [path] : order.slice(Math.min(from, to), Math.max(from, to) + 1), on)
    last.current = path
  }

  async function start() {
    if (!source || !chosen.length || progress) return
    if (mode === 'add') { onDone({ folder: source, paths: chosen.map(p => p.path), preset, copied: false, failed: 0 }); return }
    if (!destination) return
    stopped.current = false; setError('')
    const paths: string[] = []
    let failed = 0
    for (const [i, photo] of chosen.entries()) {
      if (stopped.current) break
      setProgress({ done: i, total: chosen.length })
      try { paths.push((await rawImport(photo.path, destination, dayFolder(dayOf(photo), byDate))).path) }
      catch (e) {
        failed++
        // A full or missing drive takes none of the others either.
        if (e instanceof CourierError && e.code === 'courier_write') { failed = chosen.length - paths.length; break }
      }
    }
    setProgress(null)
    if (paths.length) onDone({ folder: destination, paths, preset, copied: true, failed })
    else if (failed) setError(t(counted('{0}장을 가져오지 못했어요', failed), [failed]))
  }

  const busy = !!progress
  const row = (path: string, name: string, from: 'copy' | 'add') => <button key={path} type="button" className="raw-import-source" title={path} aria-pressed={source === path} disabled={busy} onClick={() => void open(path, from)}>{name}</button>
  return <Dialog title={t('가져오기')} onClose={onClose} locked={busy} wide="import">
    <div className="raw-import">
      <nav aria-label={t('원본')}>
        {cards.length > 0 && <h3>{t('카드')}</h3>}
        {cards.map(card => row(card.path, card.name, 'copy'))}
        <h3>{t('폴더')}</h3>
        {folders.map(folder => row(folder, folderName(folder), 'add'))}
        <button type="button" className="courier-folder" disabled={busy} onClick={() => void pickSource()}>{t('폴더 선택')}</button>
      </nav>
      <div className="raw-import-photos">
        <div className="raw-import-bar">
          <div className="courier-segmented" role="group" aria-label={t('가져오는 방법')}>{([['copy', '복사'], ['add', '추가']] as const).map(([id, label]) => <button key={id} type="button" className={mode === id ? 'active' : ''} aria-pressed={mode === id} disabled={busy} onClick={() => setMode(id)}>{t(label)}</button>)}</div>
          <button type="button" className="raw-link" disabled={busy || !photos.length} onClick={() => check(order, true)}>{t('모두 선택')}</button>
          <button type="button" className="raw-link" disabled={busy || !photos.length} onClick={() => check(order, false)}>{t('선택 안 함')}</button>
        </div>
        <div className="raw-import-grid">
          {!photos.length && <p>{reading ? t('사진 목록을 읽는 중…') : source ? !error && t('이 폴더에는 열 수 있는 사진이 없어요') : t('카드나 폴더를 고르세요')}</p>}
          {days.map(({ day, photos: list }) => { const free = list.filter(p => !there(p.path)); return <section key={day}>
            <label className="courier-check"><input type="checkbox" disabled={busy || !free.length} checked={free.length > 0 && free.every(p => ticked(p.path))} onChange={e => check(list.map(p => p.path), e.target.checked)}/>{day || t('날짜 없음')}<small>{list.length}</small></label>
            <ul>{list.map(photo => { const whole = there(photo.path), on = ticked(photo.path), missing = found.get(photo.path)?.missing ?? []; return <li key={photo.path}><label className={whole ? 'there' : on ? '' : 'off'} title={photo.name}>
              <Thumb photo={photo}/>
              <input type="checkbox" aria-label={photo.name} disabled={busy || whole} checked={on} onChange={() => {}} onClick={e => toggle(photo.path, e.currentTarget.checked, e.shiftKey)}/>
              {whole ? <em>{t('가져옴')}</em> : missing.length > 0 && <em>+{missing.join('·')}</em>}
              <span>{photo.name}</span>
            </label></li> })}</ul>
          </section> })}
        </div>
      </div>
      <div className="raw-export-options">
        {mode === 'copy' && <>
          <h3>{t('저장할 폴더')}</h3>
          <button type="button" className="courier-folder" title={destination ?? undefined} disabled={busy} onClick={() => void pickDestination()}>{destination ? folderName(destination) : t('폴더 선택')}</button>
          <label className="courier-check"><input type="checkbox" checked={byDate} disabled={busy} onChange={e => setSettings(s => ({ ...s, byDate: e.target.checked }))}/>{t('날짜별 폴더')}</label>
          {byDate && days.length > 0 && <ul className="raw-import-days">{days.map(({ day, photos: list }) => { const count = list.filter(p => ticked(p.path)).length; return count > 0 && <li key={day}><span>{dayFolder(day, true) || (destination ? folderName(destination) : '')}</span><b>{count}</b></li> })}</ul>}
        </>}
        <h3>{t('가져오면서 적용')}</h3>
        <select aria-label={t('프리셋')} value={preset} disabled={busy} onChange={e => setSettings(s => ({ ...s, preset: e.target.value }))}>
          <option value="">{t('없음')}</option>
          {([[true, '내 프리셋'], [false, '즐겨찾기']] as const).map(([own, label]) => { const list = presets.filter(p => p.own === own); return list.length > 0 && <optgroup key={label} label={t(label)}>{list.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}</optgroup> })}
        </select>
      </div>
    </div>
    <footer>
      {progress ? <progress max={progress.total} value={progress.done}/> : null}
      <span className={error ? 'raw-error' : ''} role="status">{error || (progress ? `${progress.done + 1}/${progress.total}` : chosen.length ? `${t(counted('사진 {0}장', chosen.length), [chosen.length])}${mode === 'copy' ? ` · ${sizeText(bytes)}` : ''}` : '')}</span>
      {progress ? <button type="button" className="courier-folder" onClick={() => { stopped.current = true }}>{t('그만 가져오기')}</button> : <>
        <button type="button" className="courier-folder" onClick={onClose}>{t('취소')}</button>
        <button type="button" className="raw-save" disabled={!chosen.length || reading || checking || mode === 'copy' && !destination} onClick={() => void start()}>{t('가져오기')}</button>
      </>}
    </footer>
  </Dialog>
}
