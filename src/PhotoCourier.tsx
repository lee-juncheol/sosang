import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Locale, Translate } from './i18n'
import { courierExport, CourierError, courierList, courierListSaved, courierPickFolder, courierPreview, levelZoom, type CourierFinish, type CourierInfo, type CourierPhoto } from './platform.ts'
import { inTextField, shortcutKey, folderName, formatExposure, formatLevel, requestThumbnail, roundLevel, sortPhotos, type SortOrder } from './courierUtils.ts'
import './photoCourier.css'
import { FeatureGuide } from './FeatureGuide'
import { AdjustRenderer, changed, isNeutral, NEUTRAL, SLIDERS, type Adjust, type AdjustKey } from './courierAdjust.ts'
import { RawGauge } from './RawGauge'
import { EffectGauges } from './RawEffectsPanel'
import { EFFECT_GROUPS } from './rawEffects.ts'
import { FrameControls } from './FrameControls'
import { captionLines, captionMask, drawCaption, framedPlan, frameFrom, rgb, textColor, type Frame } from './rawFrame.ts'
import { LONG_EDGES } from './rawOutput.ts'

const PREVIEW_EDGE = 2560
/** Room around the photo, as in the RAW tab. */
const STAGE_MARGIN = 12
const SUBFOLDERS_KEY = 'sosang-send-subfolders'
const OUTPUT_KEY = 'sosang-send-output'
/** Up to 1.3.1 the format was these two switches. */
const WEBP_KEY = 'sosang-send-webp'
const HEIF_JPEG_KEY = 'sosang-send-heif-jpeg'
const isMac = typeof navigator === 'object' && /Mac/i.test(navigator.platform || navigator.userAgent)
const MOD = isMac ? '⌘' : 'Ctrl+'
const SEND_KEYS = isMac ? '⌘Enter' : 'Ctrl+Enter'
const GUIDE_SEEN_KEY = 'sosang-send-guide-seen'
/** Set to 1 in localStorage, or build with VITE_KEYCAST=1, to show each pressed key large over
 *  the photo, for recording the how-to video. */
const KEYCAST_KEY = 'sosang-keycast'

type ShortcutKey = 'ArrowUp' | 'ArrowDown' | 'ArrowRight' | 'ArrowLeft' | 'send'
const KEY_LABELS: Record<ShortcutKey, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowRight: '→', ArrowLeft: '←', send: SEND_KEYS }

function readSetting<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw === null ? fallback : JSON.parse(raw) as T } catch { return fallback }
}
function writeSetting(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Settings are a convenience only. */ }
}

/** How every sent photo is saved. `original` keeps each file's own format, `jpg` turns HEIF into
 *  JPG, `webp` and `heif` turn everything into WebP or HEIF. */
type Output = { format: 'original' | 'jpg' | 'webp' | 'heif'; quality: 72 | 100; longEdge: number; frame: Frame; strip: boolean }
function readOutput(): Output {
  const webp = readSetting<{ on?: boolean; quality?: number } | null>(WEBP_KEY, null)
  const before = webp?.on ? 'webp' : readSetting(HEIF_JPEG_KEY, true) ? 'jpg' : 'original'
  const stored = readSetting<Partial<Output> | null>(OUTPUT_KEY, null)
  return {
    format: stored?.format && ['original', 'jpg', 'webp', 'heif'].includes(stored.format) ? stored.format : before,
    quality: (stored?.quality ?? webp?.quality) === 100 ? 100 : 72,
    longEdge: LONG_EDGES.find(edge => edge === stored?.longEdge) ?? 0,
    frame: frameFrom(stored?.frame),
    strip: stored?.strip === true,
  }
}

type Shown = { path: string; url: string; width: number; height: number; info: CourierInfo }
/** A line on the screen, kept as what to say so that it follows a change of language. */
type Line = (t: Translate) => string
type Progress = { done: number; total: number }

function errorText(t: Translate, e: unknown, name: string): string {
  const code = e instanceof CourierError ? e.code : 'internal'
  switch (code) {
    case 'courier_unreadable': return t("사진을 읽을 수 없습니다. 손상되었거나 JPG·HEIF가 아닙니다: {0}", [name])
    case 'courier_unsupported': return t("이 사진 형식은 처리할 수 없습니다: {0}", [name])
    case 'courier_read': return t("파일이나 폴더를 읽을 수 없습니다: {0}", [name])
    case 'courier_write': return t("전송 폴더에 저장할 수 없습니다: {0}", [name])
    case 'courier_encode': return t("저장용 이미지를 만들지 못했습니다: {0}", [name])
    default: return t("처리 중 오류가 났습니다: {0}", [name])
  }
}

function CloseIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
}

function Thumb({ photo }: { photo: CourierPhoto }) {
  const box = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setUrl(null); setFailed(false)
    const element = box.current
    if (!element) return
    let cancel = () => {}
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      observer.disconnect()
      cancel = requestThumbnail(photo, next => next ? setUrl(next) : setFailed(true))
    }, { rootMargin: '300px 0px' })
    observer.observe(element)
    return () => { observer.disconnect(); cancel() }
  }, [photo])
  return <span ref={box} className={`courier-thumb${failed ? ' failed' : ''}`}>{url ? <img src={url} alt="" draggable={false}/> : <i>{/\.(hif|heic|heif)$/i.test(photo.name) ? 'HEIF' : 'JPG'}</i>}</span>
}

const untouched = (adjust: Adjust) => !Object.keys(changed(adjust)).length

/** The preview photo with adjustments drawn by WebGL; the plain image when none are set or
 *  WebGL is missing. */
function AdjustedImage({ url, alt, adjust, style }: { url: string; alt: string; adjust: Adjust; style?: React.CSSProperties }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const renderer = useRef<AdjustRenderer | null | undefined>(undefined)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const neutral = isNeutral(adjust)
  useEffect(() => {
    let live = true
    const img = new Image()
    img.onload = () => { if (live) setImage(img) }
    img.src = url
    return () => { live = false }
  }, [url])
  useEffect(() => () => { renderer.current?.dispose(); renderer.current = undefined }, [])
  useEffect(() => {
    if (neutral || !image || !canvas.current) return
    if (renderer.current === undefined) renderer.current = AdjustRenderer.create(canvas.current)
    if (!renderer.current) return
    renderer.current.setImage(image)
    renderer.current.draw(adjust)
  }, [neutral, image, adjust])
  const ready = !neutral && image?.src === url && renderer.current !== null
  return <>
    <img src={url} alt={alt} draggable={false} style={{ ...style, visibility: ready ? 'hidden' : undefined }}/>
    <canvas ref={canvas} aria-hidden="true" style={{ ...style, display: ready ? undefined : 'none' }}/>
  </>
}

/** The frame's text over the lower border of the preview, `width`×`height` on screen. */
function FrameCaption({ frame, lines, width, height, short, style }: { frame: Frame; lines: string[]; width: number; height: number; short: number; style: React.CSSProperties }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = lines.join('\n')
  useEffect(() => {
    const g = canvas.current?.getContext('2d')
    if (!g || !canvas.current) return
    const dense = window.devicePixelRatio || 1
    canvas.current.width = Math.max(1, Math.round(width * dense)); canvas.current.height = Math.max(1, Math.round(height * dense))
    drawCaption(g, 0, 0, width * dense, height * dense, short * dense, frame, text.split('\n'), textColor(frame.color))
  }, [frame, text, width, height, short])
  return <canvas ref={canvas} className="courier-frame-text" role="img" aria-label={lines.filter(Boolean).join(', ')} style={{ ...style, width, height }}/>
}

export function PhotoCourier({ locale, t, active }: { locale: Locale; t: Translate; active: boolean }) {
  const [source, setSource] = useState<string | null>(null)
  const [destination, setDestination] = useState<string | null>(null)
  const [subfolders, setSubfolders] = useState(() => readSetting(SUBFOLDERS_KEY, true))
  const [photos, setPhotos] = useState<CourierPhoto[]>([])
  const [loading, setLoading] = useState(false)
  const [order, setOrder] = useState<SortOrder>('date')
  const [saved, setSaved] = useState<CourierPhoto[]>([])
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [queue, setQueue] = useState<string[]>([])
  const [queueOpen, setQueueOpen] = useState(false)
  const [levels, setLevels] = useState<Record<string, number>>({})
  const [adjusts, setAdjusts] = useState<Record<string, Adjust>>({})
  const [copied, setCopied] = useState<Adjust | null>(null)
  const [grid, setGrid] = useState(true)
  const [output, setOutput] = useState(readOutput)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [sending, setSending] = useState(false)
  const [status, say] = useState<{ line: Line } | null>(null)
  const [error, setErrorLine] = useState<{ line: Line } | null>(null)
  const [shown, setShown] = useState<Shown | null>(null)
  const [previewError, setPreviewError] = useState<{ line: Line } | null>(null)
  const setStatus = useCallback((line: Line) => say({ line }), [])
  const setError = useCallback((line: Line | null) => setErrorLine(line && { line }), [])
  const [box, setBox] = useState({ width: 0, height: 0 })
  const stage = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const loadId = useRef(0)
  const [pressed, setPressed] = useState<{ key: ShortcutKey; at: number } | null>(null)
  const keycast = useMemo(() => (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_KEYCAST === '1' || readSetting<unknown>(KEYCAST_KEY, null) === 1, [])
  useEffect(() => {
    if (!pressed) return
    const timer = window.setTimeout(() => setPressed(null), keycast ? 700 : 260)
    return () => window.clearTimeout(timer)
  }, [pressed, keycast])

  const sorted = useMemo(() => sortPhotos(photos, order), [photos, order])
  const selectedIndex = selectedPath ? sorted.findIndex(p => p.path === selectedPath) : -1
  const selected = selectedIndex >= 0 ? sorted[selectedIndex] : null
  const byPath = useMemo(() => new Map(photos.map(p => [p.path, p])), [photos])
  const queued = useMemo(() => new Set(queue), [queue])
  const level = selected ? levels[selected.path] ?? 0 : 0
  const adjust = selected ? adjusts[selected.path] ?? NEUTRAL : NEUTRAL

  useEffect(() => writeSetting(SUBFOLDERS_KEY, subfolders), [subfolders])
  useEffect(() => writeSetting(OUTPUT_KEY, output), [output])

  const loadSource = useCallback(async (folder: string, recursive: boolean, exclude: string | null) => {
    const id = ++loadId.current
    setLoading(true); setPhotos([]); setSelectedPath(null); setError(null)
    setStatus(t => t("사진 목록을 읽는 중…"))
    try {
      const found = await courierList(folder, recursive, exclude)
      if (id !== loadId.current) return
      setPhotos(found)
      setStatus(t => found.length ? t("사진 {0}장", [found.length]) : t("이 폴더에는 JPG·HEIF 사진이 없습니다"))
    } catch (e) {
      if (id !== loadId.current) return
      setStatus(t => t("원본 폴더를 읽을 수 없습니다")); setError(t => errorText(t, e, folderName(folder)))
    } finally {
      if (id === loadId.current) setLoading(false)
    }
  }, [setStatus, setError])

  const loadSaved = useCallback(async (folder: string) => {
    try { setSaved(await courierListSaved(folder)) } catch (e) { setSaved([]); setError(t => errorText(t, e, folderName(folder))) }
  }, [setStatus, setError])

  useEffect(() => { if (source) void loadSource(source, subfolders, destination) }, [source, subfolders, destination, loadSource])
  useEffect(() => { if (destination) void loadSaved(destination) }, [destination, loadSaved])

  async function chooseSource() {
    if (sending) return
    try {
      const folder = await courierPickFolder()
      if (!folder) return
      if (folder !== source) { setQueue([]); setQueueOpen(false) }
      setSource(folder)
      if (folder === source) void loadSource(folder, subfolders, destination)
    } catch (e) { setError(t => errorText(t, e, '')) }
  }
  async function chooseDestination() {
    if (sending) return
    try {
      const folder = await courierPickFolder()
      if (folder) { setDestination(folder); if (folder === destination) void loadSaved(folder) }
    } catch (e) { setError(t => errorText(t, e, '')) }
  }

  const move = useCallback((delta: number) => {
    if (loading || !sorted.length) return
    const next = selectedIndex < 0 ? 0 : Math.min(Math.max(selectedIndex + delta, 0), sorted.length - 1)
    setSelectedPath(sorted[next].path)
  }, [loading, sorted, selectedIndex])

  const enqueue = useCallback(() => {
    if (sending || !selected || queued.has(selected.path)) return
    setQueue(q => [...q, selected.path]); setStatus(t => t("대기열에 추가: {0}", [selected.name]))
  }, [sending, selected, queued, setStatus])
  const dequeue = useCallback(() => {
    if (sending || !selected || !queued.has(selected.path)) return
    setQueue(q => q.filter(p => p !== selected.path)); setStatus(t => t("대기열에서 뺐습니다: {0}", [selected.name]))
  }, [sending, selected, queued, setStatus])

  const send = useCallback(async () => {
    if (sending || !queue.length || !destination) return
    const items = [...queue]
    setSending(true); setError(null); setProgress({ done: 0, total: items.length })
    let done = 0
    const failed: { name: string; error: unknown }[] = []
    const { frame } = output
    const finish = async (path: string): Promise<CourierFinish> => {
      if (!frame.on) return { longEdge: output.longEdge || null, frame: null, caption: null, strip: output.strip }
      const known = shown?.path === path ? shown : await courierPreview(path, 256)
      const plan = framedPlan(known.width, known.height, output.longEdge, frame)
      return {
        strip: output.strip,
        longEdge: plan.longEdge || null,
        frame: { color: rgb(frame.color), text: rgb(textColor(frame.color)), top: plan.frame.top, bottom: plan.frame.bottom, left: plan.frame.left, right: plan.frame.right },
        caption: await captionMask(plan.frame, captionLines(known.info, null, frame.items), plan.picture.width, plan.picture.height),
      }
    }
    for (const path of items) {
      const name = byPath.get(path)?.name || folderName(path)
      const place = done + failed.length + 1
      setStatus(t => t("전송 중 · {0}/{1} · {2}", [place, items.length, name]))
      try {
        await courierExport(path, destination, levels[path] ?? 0, adjusts[path] ? changed(adjusts[path]) : null, output.format === 'webp' ? output.quality : output.format === 'heif' ? 'heif' : 'jpg', output.format === 'jpg', await finish(path))
      } catch (e) {
        failed.push({ name, error: e })
        // The folder itself cannot be written, so the rest would end the same way.
        if (e instanceof CourierError && e.code === 'courier_write') break
        continue
      }
      done++
      setQueue(q => q.filter(p => p !== path))
      setProgress({ done, total: items.length })
    }
    if (done === items.length) setProgress(null)
    if (done === items.length) setStatus(t => t("전송 완료 · {0}장", [done]))
    else if (done + failed.length < items.length) setStatus(t => t("{0}장 완료 · 남은 {1}장은 다시 보낼 수 있습니다", [done, items.length - done]))
    else setStatus(t => t("{0}장 전송, {1}장 실패: {2}", [done, failed.length, failed.map(f => f.name).join(', ')]))
    // One line per reason, with the photos it applies to; they stay in the queue.
    const reasons = new Map<string, { error: unknown; names: string[] }>()
    for (const f of failed) {
      const code = f.error instanceof CourierError ? f.error.code : ''
      const same = reasons.get(code)
      if (same) same.names.push(f.name); else reasons.set(code, { error: f.error, names: [f.name] })
    }
    setError(reasons.size ? t => [...reasons.values()].map(r => errorText(t, r.error, r.names.join(', '))).join(' ') : null)
    setSending(false)
    void loadSaved(destination)
  }, [sending, queue, destination, byPath, levels, adjusts, output, shown, setStatus, setError, loadSaved])

  function copyAdjust() {
    if (!selected) return
    if (isNeutral(adjust)) { setStatus(t => t("이 사진에는 복사할 조정이 없어요")); return }
    setCopied(adjust); setStatus(t => t("조정을 복사했습니다"))
  }
  function pasteAdjust() {
    if (!selected || sending) return
    if (!copied) { setStatus(t => t("먼저 {0}로 설정을 복사하세요", [`${MOD}C`])); return }
    setAdjustment(copied); setStatus(t => t("조정을 붙여넣었습니다: {0}", [selected.name]))
  }
  const clip = useRef({ copy: copyAdjust, paste: pasteAdjust })
  clip.current = { copy: copyAdjust, paste: pasteAdjust }

  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && !inTextField(event.target)) {
        const key = shortcutKey(event)
        if (key === 'c' && !window.getSelection()?.toString()) { event.preventDefault(); clip.current.copy(); return }
        if (key === 'v') { event.preventDefault(); clip.current.paste(); return }
      }
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); setPressed({ key: 'send', at: event.timeStamp }); void send(); return }
      const target = event.target as HTMLElement | null
      if (target && (target.closest('input, select, textarea, [contenteditable="true"]'))) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const actions: Record<string, () => void> = { ArrowUp: () => move(-1), ArrowDown: () => move(1), ArrowRight: enqueue, ArrowLeft: dequeue }
      const action = actions[event.key]
      if (action) { event.preventDefault(); setPressed({ key: event.key as ShortcutKey, at: event.timeStamp }); action() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, send, move, enqueue, dequeue])

  // Keep the selected row visible while stepping with the arrow keys.
  useEffect(() => {
    if (!selectedPath) return
    list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(selectedPath)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selectedPath])

  // Preview: wait a moment while stepping quickly, then load the selected photo.
  useEffect(() => {
    setPreviewError(null)
    if (!selected) return
    let live = true
    const path = selected.path, name = selected.name
    const timer = window.setTimeout(() => {
      courierPreview(path, PREVIEW_EDGE).then(preview => {
        if (!live) return
        const url = URL.createObjectURL(preview.jpeg)
        setPreviewError(null)
        setShown(old => { if (old) URL.revokeObjectURL(old.url); return { path, url, width: preview.width, height: preview.height, info: preview.info } })
      }, e => { if (live) setPreviewError({ line: t => errorText(t, e, name) }) })
    }, 70)
    return () => { live = false; window.clearTimeout(timer) }
  }, [selected])
  const shownUrl = useRef('')
  useEffect(() => { shownUrl.current = shown?.url || '' }, [shown])
  useEffect(() => () => { if (shownUrl.current) URL.revokeObjectURL(shownUrl.current) }, [])

  useLayoutEffect(() => {
    const element = stage.current
    if (!element) return
    const observer = new ResizeObserver(() => setBox({ width: Math.max(0, element.clientWidth - STAGE_MARGIN * 2), height: Math.max(0, element.clientHeight - STAGE_MARGIN * 2) }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // While the next photo loads the previous one stays up, to avoid flicker when stepping
  // quickly; once its preview has failed, the previous photo must not stand in for it.
  const visible = selected && shown && (shown.path === selected.path || !previewError) ? shown : null
  // The whole saved picture, frame included, fitted to the stage.
  const plan = visible ? framedPlan(visible.width, visible.height, output.longEdge, output.frame) : null
  const mat = plan && box.width && box.height ? (() => {
    const scale = Math.min(box.width / plan.width, box.height / plan.height)
    const width = Math.floor(plan.picture.width * scale), height = Math.floor(plan.picture.height * scale)
    const [top, right, bottom, left] = [plan.borders.top, plan.borders.right, plan.borders.bottom, plan.borders.left].map(v => Math.round(v * scale))
    return { width, height, top, right, bottom, left }
  })() : null
  const shownLevel = visible ? levels[visible.path] ?? 0 : 0
  const zoom = visible ? levelZoom(visible.width, visible.height, shownLevel) : 1
  const info = visible?.info
  const camera = [info?.model, info?.lens].filter(Boolean).join(' · ')
  const exposure = [info?.exposure ? formatExposure(info.exposure) : '', info?.fNumber ? `f/${Number(info.fNumber.toFixed(1))}` : '', info?.iso ? `ISO ${info.iso}` : '', info?.focalLength ? `${Math.round(info.focalLength)} mm` : ''].filter(Boolean).join(' · ')

  function setLevel(value: number) {
    if (!selected || sending) return
    const next = roundLevel(value)
    setLevels(all => { const copy = { ...all }; if (next === 0) delete copy[selected.path]; else copy[selected.path] = next; return copy })
  }

  function setAdjustment(next: Adjust) {
    if (!selected || sending) return
    const path = selected.path
    setAdjusts(all => { const copy = { ...all }; if (untouched(next)) delete copy[path]; else copy[path] = next; return copy })
  }
  function setSlider(key: AdjustKey, value: number) {
    const slider = SLIDERS.find(s => s.key === key)!
    const rounded = Math.round(Math.min(slider.max, Math.max(slider.min, value)) / slider.step) * slider.step
    setAdjustment({ ...adjust, [key]: Number(rounded.toFixed(2)) })
  }

  const rowNote = (photo: CourierPhoto) => [levels[photo.path] ? formatLevel(levels[photo.path]) : '', !isNeutral(adjusts[photo.path]) ? t("조정") : '', photo.subfolder].filter(Boolean).join(' · ')
  const percent = progress ? Math.round(progress.done / Math.max(1, progress.total) * 100) : 0

  return <section className="courier" aria-label={t("사진 보내기")}>
    <div className="courier-guide"><FeatureGuide guide="photo-sending" locale={locale} t={t} firstVisitKey={GUIDE_SEEN_KEY}/></div>
    <aside className="courier-side">
      <div className="courier-card courier-source">
        <div className="courier-folder-head">
          <div><h2>{t("원본 폴더")}</h2><p title={source || undefined}>{source ? folderName(source) : t("폴더를 선택하세요")}</p></div>
          <button className="courier-folder" onClick={chooseSource} disabled={sending}>{t("폴더 선택")}</button>
        </div>
        <div className="courier-options">
          <label className="courier-check"><input type="checkbox" checked={subfolders} disabled={sending} onChange={e => setSubfolders(e.target.checked)}/>{t("하위 폴더 포함")}</label>
          <div className="courier-segmented" role="group" aria-label={t("정렬")}>
            <button aria-pressed={order === 'date'} className={order === 'date' ? 'active' : ''} onClick={() => { setOrder('date'); setSelectedPath(null); list.current?.scrollTo({ top: 0 }) }}>{t("날짜순")}</button>
            <button aria-pressed={order === 'name'} className={order === 'name' ? 'active' : ''} onClick={() => { setOrder('name'); setSelectedPath(null); list.current?.scrollTo({ top: 0 }) }}>{t("이름순")}</button>
          </div>
        </div>
        <ul ref={list} className="courier-list" aria-label={t("원본 사진")}>
          {sorted.map(photo => <li key={photo.path} data-path={photo.path}>
            <button className={`courier-row${photo.path === selectedPath ? ' selected' : ''}`} aria-current={photo.path === selectedPath || undefined} onClick={event => { setSelectedPath(photo.path); event.currentTarget.blur() }}>
              <Thumb photo={photo}/>
              <span className="courier-row-text"><strong>{photo.name}</strong>
                <span className="courier-row-marks"><small title={rowNote(photo)}>{rowNote(photo)}</small>{queued.has(photo.path) && <b title={t("전송 대기")}>{t("대기")}</b>}</span>
              </span>
            </button>
          </li>)}
          {!loading && source && !sorted.length && <li className="courier-empty">{t("이 폴더에는 JPG·HEIF 사진이 없습니다")}</li>}
          {loading && <li className="courier-empty">{t("읽는 중…")}</li>}
        </ul>
      </div>
      <div className="courier-card courier-destination">
        <div className="courier-folder-head">
          <div><h2>{t("전송 폴더")}</h2><p title={destination || undefined}>{destination ? folderName(destination) : t("폴더를 선택하세요")}</p></div>
          <button className="courier-folder" onClick={chooseDestination} disabled={sending}>{t("폴더 선택")}</button>
        </div>
        {destination && <ul className="courier-saved" aria-label={t("저장된 사진")}>
          {saved.length ? [...saved].sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0)).map(photo => <li key={photo.path}>{photo.name}</li>) : <li className="courier-empty">{t("아직 저장된 사진이 없습니다")}</li>}
        </ul>}
      </div>
    </aside>

    <div className="courier-center">
      <div className="courier-queue-bar">
        <button className="courier-queue-toggle" aria-expanded={queueOpen} onClick={() => setQueueOpen(v => !v)} disabled={!queue.length && !queueOpen}>
          {t("전송 대기")} <b>{queue.length}</b><span aria-hidden="true">{queueOpen ? '▴' : '▾'}</span>
        </button>
        <span className="courier-status" role="status">{status?.line(t)}</span>
      </div>
      {queueOpen && <div className="courier-queue">
        {queue.length ? <>
          <ul>{queue.map(path => { const photo = byPath.get(path); return <li key={path}>
            {photo && <Thumb photo={photo}/>}
            <span><strong>{photo?.name || folderName(path)}</strong>{levels[path] || !isNeutral(adjusts[path]) ? <small>{[levels[path] ? `${t("수평")} ${formatLevel(levels[path])}` : '', !isNeutral(adjusts[path]) ? t("조정") : ''].filter(Boolean).join(' · ')}</small> : null}</span>
            <button aria-label={t("대기 취소: {0}", [photo?.name || folderName(path)])} disabled={sending} onClick={() => setQueue(q => q.filter(p => p !== path))}><CloseIcon/></button>
          </li> })}</ul>
          <button className="courier-clear" disabled={sending} onClick={() => setQueue([])}>{t("모두 비우기")}</button>
        </> : <p>{t("→ 키로 선택한 사진을 대기열에 넣으세요")}</p>}
      </div>}
      <div ref={stage} className="courier-stage">
        {visible && mat ? <div className="courier-mat" style={{ padding: `${mat.top}px ${mat.right}px ${mat.bottom}px ${mat.left}px`, background: output.frame.on ? output.frame.color : undefined }}><div className="courier-frame" style={{ width: mat.width, height: mat.height }}>
          <AdjustedImage url={visible.url} alt={selected?.name || ''} adjust={adjusts[visible.path] ?? NEUTRAL} style={{ transform: shownLevel ? `rotate(${-shownLevel}deg) scale(${zoom})` : undefined }}/>
          {grid && shownLevel !== 0 && <div className="courier-grid" aria-hidden="true"/>}
          {(camera || exposure || info?.taken) && <div className="courier-exif">
            {camera && <span>{camera}</span>}{exposure && <span>{exposure}</span>}{info?.taken && <span>{info.taken.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1.$2.$3')}</span>}
          </div>}
        </div>
          {output.frame.on && mat.bottom >= 4 && <FrameCaption frame={output.frame} lines={captionLines(visible.info, null, output.frame.items)} width={mat.width} height={mat.bottom} short={Math.min(mat.width, mat.height)} style={{ left: mat.left, bottom: 0 }}/>}
        </div> : <p className="courier-placeholder">{selected ? '' : source ? t("목록에서 사진을 고르세요") : t("왼쪽에서 원본 폴더를 먼저 고르세요")}</p>}
        {previewError && <p className="courier-preview-error">{previewError.line(t)}</p>}
        {keycast && pressed && <kbd key={pressed.at} className="courier-keycast" aria-hidden="true">{KEY_LABELS[pressed.key]}</kbd>}
      </div>
      <div className="courier-caption">{selected ? <><strong>{selected.name}</strong><span>{selectedIndex + 1} / {sorted.length}{visible && plan ? ` · ${visible.width}×${visible.height}${plan.width !== visible.width || plan.height !== visible.height ? ` → ${plan.width}×${plan.height}` : ''}` : ''}</span></> : null}</div>
      <ul className="courier-keys" aria-label={t("키보드 단축키")}>
        {([[['ArrowUp', 'ArrowDown'], t("사진 넘기기")], [['ArrowRight'], t("대기열에 넣기")], [['ArrowLeft'], t("대기 취소")], [['send'], t("모두 보내기")]] as [ShortcutKey[], string][]).map(([keys, label]) => <li key={label}>
          {keys.map(key => <kbd key={key} className={pressed?.key === key ? 'pressed' : undefined}>{KEY_LABELS[key]}</kbd>)}<span>{label}</span>
        </li>)}
      </ul>
    </div>

    <aside className="courier-panel">
      <div className="raw-scroll">
        <div className="courier-card">
          <h2>{t("수평")}</h2>
          <RawGauge label={t("각도")} min={-15} max={15} step={0.1} suffix="°" value={level} disabled={!selected || sending} onChange={setLevel}/>
          <div className="courier-nudge">
            <button disabled={!selected || sending} onClick={() => setLevel(level - 0.1)} aria-label={t("시계 방향으로 0.1° 돌리기")}>−0.1°</button>
            <button disabled={!selected || sending} onClick={() => setLevel(level + 0.1)} aria-label={t("반시계 방향으로 0.1° 돌리기")}>+0.1°</button>
          </div>
          <label className="courier-check"><input type="checkbox" checked={grid} onChange={e => setGrid(e.target.checked)}/>{t("격자 보기")}</label>
        </div>
        <div className="courier-card">
          <div className="courier-panel-head"><h2>{t("조정")}</h2>
            <button className="raw-link" disabled={!selected || untouched(adjust) || sending} onClick={() => setAdjustment(NEUTRAL)}>{t("모두 되돌리기")}</button>
          </div>
          <div className="courier-gauges">
            {SLIDERS.map(slider => <RawGauge key={slider.key} label={t(slider.label)} min={slider.min} max={slider.max} step={slider.step} value={adjust[slider.key]} disabled={!selected || sending} onChange={value => setSlider(slider.key, value)}/>)}
          </div>
          <h3>{t("필름 효과")}</h3>
          <div className="courier-gauges">
            {EFFECT_GROUPS.filter(group => group.key !== 'vignette').map(group => <EffectGauges key={group.key} t={t} group={group} values={adjust} fine disabled={!selected || sending} onValue={(key, value) => setAdjustment({ ...adjust, [key]: value })}/>)}
          </div>
          <div className="courier-nudge">
            <button disabled={!selected || isNeutral(adjust)} title={`${MOD}C`} onClick={copyAdjust}>{t("복사")}</button>
            <button disabled={!selected || !copied || sending} title={`${MOD}V`} onClick={pasteAdjust}>{t("붙여넣기")}</button>
          </div>
        </div>
        <div className="courier-card">
          <h2>{t("크기")}</h2>
          <select aria-label={t("크기 (긴 변)")} value={output.longEdge} disabled={sending} onChange={e => setOutput(o => ({ ...o, longEdge: Number(e.target.value) }))}>
            {LONG_EDGES.map(edge => <option key={edge} value={edge}>{edge ? t("긴 변 {0}px", [edge]) : t("원본 크기")}</option>)}
          </select>
        </div>
        <div className="courier-card">
          <h2>{t("프레임")}</h2>
          <FrameControls t={t} frame={output.frame} lut={false} disabled={sending} onFrame={frame => setOutput(o => ({ ...o, frame }))}/>
        </div>
        <div className="courier-card">
          <h2>{t("저장 형식")}</h2>
          <div className="courier-segmented courier-formats" role="group" aria-label={t("파일 형식")}>
            {([['original', t("원본 그대로")], ['jpg', 'JPG'], ['webp', 'WebP'], ['heif', 'HEIF']] as const).map(([id, label]) => <button key={id} disabled={sending} aria-pressed={output.format === id} className={output.format === id ? 'active' : ''} onClick={() => setOutput(o => ({ ...o, format: id }))}>{label}</button>)}
          </div>
          {output.format === 'webp' && <div className="courier-segmented" role="group" aria-label={t("WebP 품질")}>
            {([72, 100] as const).map(q => <button key={q} disabled={sending} aria-pressed={output.quality === q} className={output.quality === q ? 'active' : ''} onClick={() => setOutput(o => ({ ...o, quality: q }))}>{q}%</button>)}
          </div>}
          <label className="courier-check"><input type="checkbox" checked={output.strip} disabled={sending} onChange={e => setOutput(o => ({ ...o, strip: e.target.checked }))}/>{t("EXIF 지우기")}</label>
        </div>
      </div>
      <div className="courier-send">
        {error && <p className="courier-error" role="alert">{error.line(t)}</p>}
        {progress && <div className="courier-progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}><span style={{ width: `${percent}%` }}/></div>}
        {progress && <p className="courier-progress-text">{t("{0} / {1}장 완료", [progress.done, progress.total])}</p>}
        {!destination && queue.length > 0 && <p className="courier-progress-text">{t("전송 폴더를 먼저 고르세요")}</p>}
        <button className="courier-send-button" disabled={sending || !queue.length || !destination} onClick={() => void send()}>
          {sending ? t("보내는 중…") : t("보내기")}<kbd>{SEND_KEYS}</kbd>
        </button>
      </div>
    </aside>
  </section>
}
