import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Translate } from './i18n'
import type { Catalog } from './types'
import { courierExport, CourierError, courierPickFolder, levelZoom, rawDenoiseInstall, rawDenoiseStatus, rawExport, rawFindEdits, rawIdentify, rawLutStrengths, rawList, rawPreview, rawReveal, rawSaveEdits, windowFullscreen, type CameraLut, type CourierInfo, type CourierPhoto, type RawPreview } from './platform.ts'
import { cameraForSample, DEFAULT_CAMERA } from './lookSelection'
import { folderName, formatExposure, inTextField, shortcutKey } from './courierUtils.ts'
import { composeCube, DEVELOP_SLIDERS, NEUTRAL_DEVELOP, RawRenderer, type Base, type DevelopKey } from './rawDevelop.ts'
import { baseOf, cubeOf, matchOf, tableFor, type LookFile } from './rawLooks.ts'
import { carry, complete, cropRect, dragPicture, exportPlan, hiddenCount, isCropped, keepsFile, lean, LEAST_CROP, moveCrop, pullCrop, NEW_EDIT, firstStrength, pickLook, newHistory, outputSize, ownRatio, paste, ratioPair, RATIOS, record, redo, select, SIMPLE, undo, type Edit, type History, type PasteParts, type Ratio, USES, type Use, counted, NO_BORDERS, withBorders } from './rawOutput.ts'
import { isLutOf } from './lutNames.ts'
import { keyLabel } from './rawShortcuts.ts'
import { applyPreset, hasPreset, knownIds, leanOne, makePreset, MY_PRESET, readPresets, reconcile, toIdentify, withEdits, type FileRecords, type UserPreset } from './rawStore.ts'
import { captionLines, captionMask, frameBorders, frameFrom, rgb, textColor, type Frame } from './rawFrame.ts'
import { NO_EFFECTS } from './rawEffects.ts'
import { RawEffectsPanel } from './RawEffectsPanel'
import { gradeFunction, type Grade } from './rawCurve.ts'
import { detailMaps } from './rawDetail.ts'
import { cutOut } from './rawCut.ts'
import { nudge, RawGauge } from './RawGauge'
import { RawCurve } from './RawCurveEditor'
import { RawColorPanels } from './RawColorPanels'
import { foldAll, RawSection, soloOn, toggleSolo } from './RawSection'
import { RawMenu, type MenuItem } from './RawMenu'
import { menuPick, sectionReset } from './rawMenuEdits.ts'
import { FAVORITE_FILMS_KEY, useFavorites } from './favorites'
import { allLooks, lookLabel } from './rawLookList.ts'
import { RawPresets } from './RawPresets'
import { RawFilmstrip } from './RawFilmstrip'
import { DenoiseDialog, ExportDialog, PartsDialog, PresetDialog, ShortcutsDialog, type Saving } from './RawDialogs'
import { RawImportDialog, type ImportResult } from './RawImport'
import { parentOf } from './importDays.ts'
import { RawCompare, type CompareLook } from './RawCompare'
import type { Cube } from './lut'
import './photoCourier.css'
import './rawDevelop.css'

const PREVIEW_EDGE = 2048
/** A line for the status area, translated only when shown so it follows a language change. */
type Note = { text: string; values?: readonly unknown[] }
const note = (text: string, values?: readonly unknown[]): Note => ({ text, values })
const EDITS_KEY = 'sosang-raw-edits'
/** Which photo each path is and when its settings changed. */
const FILES_KEY = 'sosang-raw-files'
const PRESETS_KEY = 'sosang-raw-my-presets'
const OUTPUT_KEY = 'sosang-raw-output'
const MODE_KEY = 'sosang-raw-mode'
const FOLDER_KEY = 'sosang-raw-folder'
/** The handles of the crop box: which edges each is on. */
const HANDLES = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const
/** Percent of the box. */
const THIRDS = [100 / 3, 200 / 3]
const LEVEL_LINES = Array.from({ length: 11 }, (_, i) => (i + 1) / 12 * 100)
const isMac = typeof navigator === 'object' && /Mac/i.test(navigator.platform || navigator.userAgent)
const MOD = isMac ? '⌘' : 'Ctrl+'

/** What a copy takes unless other parts were chosen. */
const COPIED: PasteParts = { look: true, strength: true, develop: true, ratio: false, level: false, effects: true }

const GROUPS: { id: string; label: string; keys: DevelopKey[] }[] = [
  { id: 'wb', label: '화이트 밸런스', keys: ['temperature', 'tint'] },
  { id: 'tone', label: '톤', keys: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] },
  { id: 'presence', label: '외관', keys: ['texture', 'clarity', 'dehaze', 'vibrance', 'saturation'] },
  { id: 'noise', label: '노이즈 감소', keys: ['noise', 'colorNoise'] },
]

function read<T extends object>(key: string, fallback: T): T {
  try { return { ...fallback, ...JSON.parse(localStorage.getItem(key) || '{}') as Partial<T> } } catch { return fallback }
}
/** False when the storage is full; the value then lasts for this visit only. */
const store = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); return true } catch { return false } }
const cameraOf = (info: CourierInfo | undefined) => (info?.model && cameraForSample({ cameraName: info.model })) || DEFAULT_CAMERA

/** RGB counts of what the canvas shows, drawn small. */
function drawHistogram(source: HTMLCanvasElement, target: HTMLCanvasElement) {
  const sample = document.createElement('canvas')
  sample.width = 192; sample.height = 128
  const s = sample.getContext('2d', { willReadFrequently: true })!
  s.drawImage(source, 0, 0, sample.width, sample.height)
  const { data } = s.getImageData(0, 0, sample.width, sample.height)
  const bins = [new Array<number>(64).fill(0), new Array<number>(64).fill(0), new Array<number>(64).fill(0)]
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) bins[c][data[i + c] >> 2]++
  const g = target.getContext('2d')!
  const { width, height } = target
  const top = Math.max(1, ...bins.flatMap(b => b.slice(1, 63))) 
  g.clearRect(0, 0, width, height)
  g.globalCompositeOperation = 'lighter'
  bins.forEach((bin, c) => {
    g.fillStyle = ['#b33', '#393', '#36c'][c]
    g.beginPath(); g.moveTo(0, height)
    bin.forEach((n, i) => g.lineTo(i / 63 * width, height - Math.min(1, n / top) * height))
    g.lineTo(width, height); g.fill()
  })
  g.globalCompositeOperation = 'source-over'
}

/** What was right-clicked. */
type MenuTarget = { kind: 'strip' | 'stage' } | { kind: 'look' | 'preset' | 'section'; id: string } | { kind: 'gauge'; gauge: Element }

export function RawStudio({ t, catalog, lookFile, active: visible, onTab }: { active: boolean; onTab: (tab: 'send' | 'raw') => void; t: Translate; catalog: Catalog | null; lookFile: LookFile }) {
  const [source, setSource] = useState<string | null>(null)
  const [destination, setDestination] = useState<string | null>(null)
  const [photos, setPhotos] = useState<CourierPhoto[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [shown, setShown] = useState<{ path: string; preview: RawPreview } | null>(null)
  const [history, setHistory] = useState<History>(() => newHistory(read<Record<string, Edit>>(EDITS_KEY, {})))
  const [listed, setListed] = useState<CompareLook[] | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [hoverTable, setHoverTable] = useState<{ id: string; table: Float32Array } | null>(null)
  const [base, setBase] = useState<{ key: string; cubes: Base } | null>(null)
  const [look, setLook] = useState<{ key: string; cube: Cube; kind: 'vlog' | 'std' } | null>(null)
  const [before, setBefore] = useState(false)
  /** The original beside the result: two pictures next to or above each other, or one in halves. */
  const [pair, setPair] = useState<'' | 'side' | 'stack' | 'half'>('')
  /** Panels put away with Tab: 1 the sides, 2 the filmstrip as well. */
  const [away, setAway] = useState<0 | 1 | 2>(0)
  /** Only the photo, on the whole screen. */
  const [filled, setFilled] = useState(false)
  const [autoSync, setAutoSync] = useState(false)
  const [syncParts, setSyncParts] = useState<PasteParts>(COPIED)
  const [compare, setCompare] = useState(false)
  const [zoom, setZoom] = useState(false)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [cropping, setCropping] = useState(false)
  const [atLeast, setAtLeast] = useState(0)
  const [dialog, setDialog] = useState<'copy' | 'sync' | 'export' | 'denoise' | 'keys' | 'preset' | 'import' | null>(null)
  const [presets, setPresets] = useState<UserPreset[]>(() => { try { return readPresets(localStorage.getItem(PRESETS_KEY)) } catch { return [] } })
  /** The preset whose name or settings are being changed; null while a new one is saved. */
  const [presetOpen, setPresetOpen] = useState<UserPreset | null>(null)
  /** The last preset that was deleted, offered back while the status line speaks of it. */
  const [removed, setRemoved] = useState<{ preset: UserPreset; at: number; line: Note } | null>(null)
  const favorites = useFavorites(FAVORITE_FILMS_KEY)
  const [menu, setMenu] = useState<{ x: number; y: number; on: MenuTarget } | null>(null)
  const [clipboard, setClipboard] = useState<{ edit: Edit; parts: PasteParts } | null>(null)
  const [saving, setSaving] = useState<Saving>(() => { const stored = read<{ use: string; longEdge: number; frame: unknown; format: string; quality: number; strip?: boolean }>(OUTPUT_KEY, { use: '', longEdge: 0, frame: null, format: 'jpg', quality: 72 }); return { use: stored.use in USES ? stored.use as Use : '', longEdge: stored.longEdge, frame: frameFrom(stored.frame), format: stored.format === 'webp' || stored.format === 'heif' ? stored.format : 'jpg', quality: stored.quality === 100 ? 100 : 72, strip: stored.strip === true } })
  const [shot, setShot] = useState<HTMLCanvasElement | null>(null)
  /** Cut photos with a ratio of their own as well; asked anew for every export. */
  const [cutAll, setCutAll] = useState(false)
  const [busy, setBusy] = useState(false)
  /** The running or last save, shown over the other menus while this tab is out of sight. */
  const [job, setJob] = useState<{ done: number; total: number; failed: number; running: boolean } | null>(null)
  /** The settings right after a reset, so undo is offered until something else changes. */
  const [cleared, setCleared] = useState<{ present: History['present']; count: number } | null>(null)
  /** The folder that was open last, and which of its photos when they were chosen. */
  const [recent] = useState(() => { const { folder, only } = read<{ folder: string; only: unknown }>(FOLDER_KEY, { folder: '', only: null }); return { folder, only: Array.isArray(only) && only.length ? only.filter(p => typeof p === 'string') : null } })
  const [denoiser, setDenoiser] = useState({ supported: false, installed: false })
  const [installing, setInstalling] = useState(false)
  const [developing, setDeveloping] = useState(false)
  useEffect(() => { rawDenoiseStatus().then(setDenoiser, () => {}) }, [])
  const [expert, setExpert] = useState(() => read(MODE_KEY, { expert: false }).expert)
  const [status, setStatus] = useState<Note | null>(null)
  const [error, setError] = useState<Note | null>(null)
  const [listing, setListing] = useState(false)
  const said = (line: Note) => t(line.text, line.values)
  /** The result of what was just done; an earlier error no longer applies. */
  const say = (next: Note | null) => { setError(null); setStatus(next); setSaved(null) }
  /** The last file of the save that the status line reports. */
  const [savedFile, setSaved] = useState<string | null>(null)
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const original = useRef<HTMLCanvasElement | null>(null)
  const histogram = useRef<HTMLCanvasElement>(null)
  const renderer = useRef<RawRenderer | null>(null)
  const uploaded = useRef<Uint16Array | null>(null)
  const stopped = useRef(false)

  const edits = history.present
  const edit = useMemo(() => complete(active ? edits[active] : undefined), [edits, active])
  const preview = shown && shown.path === active ? shown.preview : null
  const info = preview?.info
  const camera = cameraOf(info)
  const adapterOf = (info: CourierInfo | undefined) => catalog?.cameraAdapters?.models.find(m => m.id === cameraOf(info))?.asset
  const rendered = !!preview?.rendered
  const strip = useMemo(() => photos.filter(p => !atLeast || (atLeast < 0 ? edits[p.path]?.flag === 1 : (edits[p.path]?.rating ?? 0) >= atLeast)), [photos, atLeast, edits])
  const order = useMemo(() => strip.map(p => p.path), [strip])
  const targets = useMemo(() => { const chosen = order.filter(p => selected.has(p)); return chosen.length ? chosen : active ? [active] : [] }, [order, selected, active])
  const looks = useMemo(() => allLooks(catalog), [catalog])
  /** The strength the camera used this same LUT at; another LUT says nothing about it. */
  const ofCamera = useCallback((lut: CameraLut | undefined, look: string | null) => {
    const stock = lut?.lutName && looks.find(l => l.stock.id === look)?.stock
    return stock && isLutOf(stock, lut.lutName!) ? lut.lutStrength : null
  }, [looks])
  const startStrength = useCallback((look: string) => firstStrength(edit, ofCamera(info, look)), [edit.look, edit.strength, info, ofCamera])

  const files = useRef<FileRecords>(undefined!)
  files.current ??= read<FileRecords>(FILES_KEY, {})
  /** The settings as they were last looked at, and the photos whose files wait to be written. */
  const seen = useRef(edits), latest = useRef(history), waiting = useRef(new Map<string, string | null>())
  latest.current = history
  const locked = useRef<ReadonlySet<string>>(new Set()), writing = useRef<Promise<void>>(Promise.resolve()), writeTimer = useRef(0), told = useRef('')
  const opening = useRef(0)
  /** Write the settings of the waiting photos next to them, one batch after another. */
  const writeFiles = useCallback(() => {
    window.clearTimeout(writeTimer.current)
    writeTimer.current = window.setTimeout(() => {
      const batch = [...waiting.current].filter(([path]) => !locked.current.has(path)); waiting.current.clear()
      if (!batch.length) return
      writing.current = writing.current.then(async () => {
        const kept = await rawSaveEdits(batch.map(([path, replaces]) => ({ path, id: files.current[path]?.id ?? null, saved: files.current[path]?.saved ?? 0, edit: leanOne(latest.current.present[path]), replaces })))
        for (const { path, id } of kept) if (id && files.current[path]) files.current[path] = { ...files.current[path], id }
        store(FILES_KEY, files.current)
        const failed = kept.find(k => k.state === 'failed')
        const folder = failed?.path.replace(/[\\/][^\\/]*$/, '') ?? ''
        if (failed && told.current !== folder) { told.current = folder; setStatus(note('이 폴더의 보정은 앱에 저장해요')) }
      }).catch(e => console.error(e))
    }, 700)
  }, [])
  useEffect(() => {
    if (!store(EDITS_KEY, lean(edits))) setError(note('저장 공간이 가득 차서 이번 보정은 앱을 닫을 때까지만 남아요'))
    const old = seen.current
    seen.current = edits
    const changed = [...new Set([...Object.keys(old), ...Object.keys(edits)])].filter(path => old[path] !== edits[path])
    if (!changed.length) return
    for (const path of changed) {
      const now = files.current[path]
      files.current[path] = { ...now, saved: Math.max(Date.now(), (now?.saved ?? 0) + 1) }
      waiting.current.set(path, waiting.current.get(path) ?? null)
    }
    store(FILES_KEY, files.current)
    writeFiles()
  }, [edits])
  useEffect(() => { store(PRESETS_KEY, presets) }, [presets])
  useEffect(() => { store(OUTPUT_KEY, saving) }, [saving])
  useEffect(() => { store(MODE_KEY, { expert }) }, [expert])
  const effects = edit.effects
  const grade = useMemo<Grade>(() => ({ curve: edit.curve, color: edit.color, vibrance: edit.develop.vibrance, saturation: edit.develop.saturation }), [JSON.stringify(edit.curve), JSON.stringify(edit.color), edit.develop.vibrance, edit.develop.saturation])
  // Once per photo: they come from the unadjusted picture.
  const detail = useMemo(() => preview && detailMaps(preview.data, preview.width, preview.height, preview.small), [preview])
  useEffect(() => () => { stopped.current = true }, [])

  /** Change settings of some photos as one undo step. */
  const write = useCallback((paths: string[], change: (edit: Edit) => Edit, tag = '') => {
    if (!paths.length) return
    setHistory(h => record(h, { ...h.present, ...Object.fromEntries(paths.map(path => [path, change(complete(h.present[path]))])) }, tag, performance.now()))
  }, [])
  async function pickLookFor(paths: string[], look: string) {
    const luts = await rawLutStrengths(paths)
    setHistory(h => record(h, { ...h.present, ...Object.fromEntries(paths.map(path => { const e = complete(h.present[path]); return [path, { ...e, ...pickLook(e, look, ofCamera(luts.get(path), look)) }] })) }, '', performance.now()))
  }
  /** While set, changes are only noted here. */
  const reported = useRef<Partial<Edit>[] | null>(null)
  /** Settings of the open photo; with auto sync the chosen photos take the same change. */
  const apply = (next: Partial<Edit>, tag = '') => {
    if (!active) return
    if (reported.current) { reported.current.push(next); return }
    if (autoSync && targets.length > 1) write([...new Set([active, ...targets])], e => carry(e, edit, next), tag)
    else write([active], e => ({ ...e, ...next }), tag)
  }
  const change = (next: Partial<Edit>, tag = '') => apply(next, tag && `${active}:${tag}`)
  const fail = (e: unknown, name: string) => setError(e instanceof CourierError && e.code === 'courier_unsupported' ? note('이 사진은 아직 열 수 없습니다: {0}', [name]) : e instanceof CourierError ? note('처리 중 오류가 났습니다: {0}', [name]) : note(e instanceof Error ? e.message : String(e)))

  async function openRecent() {
    try { await openFolder(recent.folder, recent.only) } catch { setSource(null); setStatus(null); setError(note('최근 폴더를 열 수 없어요. [가져오기]로 다시 골라 주세요')) }
  }
  async function chooseSource() {
    try { const folder = await courierPickFolder(); if (folder) await openFolder(folder) } catch (e) { setSource(null); fail(e, '') }
  }
  /** Show the photos that were imported and give them the preset, unless they have settings. */
  async function openImported({ folder, paths, preset, copied, failed }: ImportResult) {
    setDialog(null)
    try { await openFolder(folder, paths) } catch (e) { setSource(null); fail(e, folderName(folder)); return }
    const own = preset.startsWith(MY_PRESET) ? presets.find(p => p.id === preset.slice(MY_PRESET.length)) : null
    const luts = preset && !preset.startsWith(MY_PRESET) ? await rawLutStrengths(paths) : null
    if (preset && (own || luts)) setHistory(h => {
      const fresh = paths.filter(path => !leanOne(h.present[path] && complete(h.present[path])))
      return record(h, { ...h.present, ...Object.fromEntries(fresh.map(path => [path, own ? applyPreset(NEW_EDIT, own) : { ...NEW_EDIT, ...pickLook(NEW_EDIT, preset, ofCamera(luts?.get(path), preset)) }])) }, '', performance.now())
    })
    if (copied) say(note(counted('{0}장을 가져왔어요', paths.length), [paths.length]))
    if (failed) setError(note(counted('{0}장을 가져오지 못했어요', failed), [failed]))
  }
  /** Open the photos in a folder and below it, or only some of them. */
  async function openFolder(folder: string, only: string[] | null = null) {
    setSource(folder); setPhotos([]); setActive(null); setSelected(new Set()); say(null); setListing(true)
    const turn = ++opening.current
    try {
      const wanted = only && new Set(only), folders = only ? [...new Set(only.map(parentOf))] : [folder]
      const [lists, settings] = await Promise.all([Promise.all(folders.map(f => rawList(f, !only))), Promise.all(folders.map(f => rawFindEdits(f, !only).catch(() => [])))])
      const found = lists.flat().filter(p => !wanted || wanted.has(p.path)), notes = settings.flat()
      if (turn !== opening.current) return
      found.sort((a, b) => a.name.localeCompare(b.name))
      const paths = found.map(p => p.path)
      // Photos that were renamed or copied here are known by their content.
      const unknown = toIdentify(paths, notes, latest.current.present, files.current), ids = knownIds(notes, files.current)
      const identities = unknown.length && ids.length ? await rawIdentify(unknown, ids).catch(() => []) : []
      if (turn !== opening.current) return
      const { gained, records, pending, locked: newer } = reconcile(paths, notes, identities, latest.current.present, files.current)
      locked.current = newer
      Object.assign(files.current, records)
      if (Object.keys(records).length) store(FILES_KEY, files.current)
      if (Object.keys(gained).length) {
        seen.current = { ...seen.current, ...gained }
        setHistory(h => withEdits(h, gained))
      }
      // Settings from before this photo had a file.
      for (const { path, replaces } of pending) { files.current[path] ??= { saved: Date.now() }; waiting.current.set(path, replaces) }
      if (pending.length) writeFiles()
      showPhotos(folder, found, only)
    } finally { if (turn === opening.current) setListing(false) }
  }
  function showPhotos(folder: string, found: CourierPhoto[], only: string[] | null) {
    setPhotos(found); setActive(found[0]?.path ?? null); setSelected(new Set(found.length ? [found[0].path] : []))
    setStatus(null)
    if (found.length) store(FOLDER_KEY, { folder, only })
  }
  async function chooseDestination() {
    try { const folder = await courierPickFolder(); if (folder) setDestination(folder) } catch (e) { fail(e, '') }
  }

  const aiAmount = denoiser.installed ? edit.develop.denoise : 0
  useEffect(() => {
    if (!active || !catalog) return
    let live = true
    if (denoiser.supported) setError(null)
    // Dragging the strength asks again only once it rests.
    const timer = window.setTimeout(() => {
      setDeveloping(aiAmount > 0)
      const own = matchOf(active, adapterOf)
      own.then(own => rawPreview(active, PREVIEW_EDGE, edit.lens, edit.dynamic, aiAmount, own))
        .catch(async e => {
          if (!aiAmount) throw e
          // The photo still opens without noise reduction.
          const plain = await rawPreview(active, PREVIEW_EDGE, edit.lens, edit.dynamic, 0, await own)
          if (live) { setDenoiser({ supported: false, installed: false }); setError(note('이 컴퓨터에서는 AI 노이즈 제거를 실행하지 못했어요')) }
          return plain
        })
        .then(p => { if (live) setShown({ path: active, preview: p }) }, e => { if (live) fail(e, folderName(active)) })
        .finally(() => { if (live) setDeveloping(false) })
    }, aiAmount > 0 ? 350 : 0)
    return () => { live = false; window.clearTimeout(timer); setDeveloping(false) }
  }, [active, edit.lens, edit.dynamic, aiAmount, !!catalog])
  useEffect(() => setZoom(false), [active])

  const adapter = adapterOf(info)
  const baseKey = `${camera}${rendered ? ':rendered' : ''}`
  useEffect(() => {
    if (!adapter || !preview) return
    let live = true
    baseOf(adapter, rendered).then(cubes => { if (live) setBase({ key: baseKey, cubes }) }, e => { if (live) fail(e, camera) })
    return () => { live = false }
  }, [adapter?.sha256, baseKey, !!preview])

  const lookKey = edit.look ? `${edit.look}|${edit.paper || ''}` : ''
  useEffect(() => {
    if (!edit.look || !catalog) return
    let live = true
    setError(null)
    lookFile(edit.look, edit.paper).then(async file => { const cube = await cubeOf(file.asset); if (live) setLook({ key: lookKey, cube, kind: file.kind }) })
      .catch(e => { if (live) fail(e, edit.look!) })
    return () => { live = false }
  }, [lookKey, !!catalog])

  // A preset under the pointer shows on the photo until the pointer leaves.
  const mine = hover?.startsWith(MY_PRESET) ? presets.find(p => p.id === hover.slice(MY_PRESET.length)) : undefined
  // Its crop stays out of the preview, as the photo would jump.
  const tried = useMemo(() => mine ? applyPreset(edit, { ...mine, parts: { ...mine.parts, ratio: false, level: false } }) : null, [mine, edit])
  useEffect(() => {
    if (!hover || !adapter || !preview) return
    let live = true
    const timer = window.setTimeout(() => {
      const trial = tried ? tableFor(tried, adapter, rendered, lookFile, { curve: tried.curve, color: tried.color, vibrance: tried.develop.vibrance, saturation: tried.develop.saturation }) : tableFor({ look: hover, paper: null, strength: startStrength(hover) }, adapter, rendered, lookFile, grade)
      trial.then(table => { if (live) setHoverTable({ id: hover, table }) }, () => {})
    }, 120)
    return () => { live = false; window.clearTimeout(timer) }
  }, [hover, tried, adapter?.sha256, rendered, !!preview, startStrength, grade])

  const activeLook = edit.look && look?.key === lookKey ? look : null
  const table = useMemo(() => base?.key === baseKey ? composeCube(base.cubes, activeLook, edit.strength, gradeFunction(grade)) : null, [base, baseKey, activeLook, edit.strength, grade])
  const plain = useMemo(() => base?.key === baseKey ? composeCube(base.cubes, null, 0) : null, [base, baseKey])
  const drawn = hover && hoverTable?.id === hover ? hoverTable.table : table
  const trying = hoverTable?.id === hover ? tried : null

  // Stable, so it runs only when the canvas itself comes or goes (leaving the comparison).
  const mountCanvas = useCallback((element: HTMLCanvasElement | null) => {
    renderer.current?.dispose(); renderer.current = null; uploaded.current = null
    canvas.current = element
  }, [])
  useEffect(() => {
    const cube = before ? plain : drawn
    const element = canvas.current
    if (!preview || !cube || !plain || !element) return
    renderer.current ??= RawRenderer.create(element)
    const r = renderer.current
    if (!r) { setError(note('이 컴퓨터에서는 RAW 미리보기를 그릴 수 없습니다.')); return }
    if (uploaded.current !== preview.data) { r.setImage(preview.data, preview.width, preview.height, preview.range, preview.white); r.setDetail(detail); uploaded.current = preview.data }
    if (pair && original.current) {
      r.setCube(plain); r.draw(NEUTRAL_DEVELOP)
      original.current.width = preview.width; original.current.height = preview.height
      original.current.getContext('2d')!.drawImage(element, 0, 0)
    }
    r.setCube(cube)
    const kept = cropRect(preview.width, preview.height, edit)
    r.draw(before ? NEUTRAL_DEVELOP : (trying ?? edit).develop, before ? null : (trying ?? edit).effects, kept, edit.level)
    if (histogram.current) drawHistogram(element, histogram.current)
    // The export preview draws its own crop on this canvas, so closing it draws again.
  }, [preview, drawn, plain, before, pair, edit.develop, compare, effects, trying, detail, edit.ratio, edit.offset, edit.size, edit.across, edit.level, dialog === 'export'])

  const watched = useRef<ResizeObserver | null>(null)
  const mountStage = useCallback((element: HTMLDivElement | null) => {
    watched.current?.disconnect(); watched.current = null
    if (!element) return
    watched.current = new ResizeObserver(([entry]) => setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
    watched.current.observe(element)
  }, [])
  const framing = cropping && !pair && !zoom
  // The canvas holds the whole picture; the crop box shows the kept part of it, turned and
  // enlarged like the saved file, with the frame around it.
  const view = useMemo(() => {
    if (!preview) return null
    const { width, height } = preview
    const kept = cropRect(width, height, edit)
    // While cropping, the whole picture is in view and the box moves over it.
    const crop = framing ? { x: 0, y: 0, width, height } : kept
    const room = { width: pair === 'side' ? (stageSize.width - 32) / 2 : stageSize.width - 24, height: pair === 'stack' ? (stageSize.height - 32) / 2 : stageSize.height - 24 }
    const fit = Math.min(Math.max(1, room.width) / crop.width, Math.max(1, room.height) / crop.height)
    const scale = zoom ? Math.max(1 / (window.devicePixelRatio || 1), fit * 2) : fit
    return { scale, crop, kept, width, height }
  }, [preview, edit.ratio, edit.offset, edit.size, edit.across, stageSize, zoom, pair, framing])
  const drag = useRef<{ x: number; y: number; fromX: number; fromY: number; crop: Edit; tag: string; moved: boolean; handle: readonly [number, number] | null } | null>(null)
  function grab(e: React.PointerEvent<HTMLElement>, handle: readonly [number, number] | null) {
    if (!preview || e.button || isMac && e.ctrlKey) return
    drag.current = { x: e.clientX - pan.x, y: e.clientY - pan.y, fromX: e.clientX, fromY: e.clientY, crop: edit, tag: `drag:${performance.now()}`, moved: false, handle }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  /** While the photo is being straightened, a finer grid lies over it. */
  const [leveling, setLeveling] = useState(false)
  const levelTimer = useRef(0), levelHeld = useRef(false)
  function showLevelGrid() {
    setLeveling(true); window.clearTimeout(levelTimer.current)
    if (!levelHeld.current) levelTimer.current = window.setTimeout(() => setLeveling(false), 900)
  }
  function holdLevel() {
    levelHeld.current = true
    const release = () => {
      window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release)
      levelHeld.current = false; window.clearTimeout(levelTimer.current); setLeveling(false)
    }
    window.addEventListener('pointerup', release); window.addEventListener('pointercancel', release)
  }
  useEffect(() => () => window.clearTimeout(levelTimer.current), [])
  /** Zoomed in, a drag moves the view. While cropping it moves or resizes the box; otherwise a
   *  cropped picture follows it. */
  function dragStage(e: React.PointerEvent) {
    const d = drag.current
    if (!d || !view || !active) return
    const dx = e.clientX - d.fromX, dy = e.clientY - d.fromY
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true
    if (!d.moved) return
    if (zoom) { setPan({ x: e.clientX - d.x, y: e.clientY - d.y }); return }
    const x = dx / view.scale, y = dy / view.scale
    const next = d.handle ? pullCrop(view.width, view.height, d.crop, d.handle[0], d.handle[1], x, y) : !isCropped(d.crop) ? null : (framing ? moveCrop : dragPicture)(view.width, view.height, d.crop, x, y)
    if (next && Object.entries(next).some(([key, value]) => edit[key as 'offset'] !== value)) apply(next, d.tag)
  }

  const setAi = (denoise: number) => change({ develop: { ...edit.develop, denoise } }, 'denoise')
  async function installDenoiser() {
    setDialog(null); setInstalling(true); setError(null); setStatus(note('노이즈 제거 모델을 내려받는 중…'))
    try {
      await rawDenoiseInstall()
      setDenoiser({ supported: true, installed: true }); setAi(80); setStatus(note('노이즈 제거를 쓸 수 있어요'))
    } catch (e) { console.error(e); setStatus(null); setError(note('모델을 내려받지 못했습니다')) }
    finally { setInstalling(false) }
  }

  const lutName = (id: string | null) => { const found = looks.find(l => l.stock.id === id); return found ? lookLabel(found, t) : null }

  /** How one photo is cropped and sized in the export that is set up. */
  const planOf = (choice: Edit, width: number, height: number) => exportPlan(choice, saving.use, saving.longEdge, cutAll, saving.frame.on ? saving.frame : null, width, height)
  const plan = preview && planOf(edit, preview.fullWidth, preview.fullHeight)
  const savedSize = useMemo(() => {
    if (!preview || !plan) return null
    const inner = outputSize(preview.fullWidth, preview.fullHeight, plan.ratio, plan.longEdge, plan.size)
    const borders = saving.frame.on ? frameBorders(inner.width, inner.height, plan.frame ?? saving.frame) : NO_BORDERS
    return withBorders(inner, borders)
  }, [preview, plan?.ratio, plan?.longEdge, plan?.size, JSON.stringify(plan?.frame), saving.frame])

  /** The open photo as it will be saved, for the export preview: drawn again and copied at
   *  once, then levelled and cropped. */
  function takeShot(): HTMLCanvasElement | null {
    const element = canvas.current, r = renderer.current
    if (!element || !r || !preview || !table || !plan) return null
    r.setCube(table)
    const { width, height } = preview
    const crop = cropRect(width, height, plan)
    r.draw(edit.develop, effects, crop, edit.level)
    return cutOut(element, width, height, edit.level, crop)
  }
  // After the drawing effect above, so the renderer holds this photo.
  useEffect(() => { if (dialog === 'export') setShot(takeShot()) }, [dialog, preview, table, plan?.ratio, plan?.offset, plan?.size, plan?.across])
  const openExport = () => { setCompare(false); setCutAll(false); setDialog('export') }

  /** Save the selected photos, each with its own settings. */
  async function save() {
    setDialog(null)
    if (!targets.length || busy || !catalog?.cameraAdapters) return
    try {
      let folder = destination
      if (!folder) { folder = await courierPickFolder(); if (!folder) return; setDestination(folder) }
      setBusy(true); say(null); stopped.current = false
      const tables = new Map<string, Promise<Float32Array>>()
      let saved = 0, last = ''
      const failed: string[] = []
      const report = (running: boolean) => setJob({ done: saved, total: targets.length, failed: failed.length, running })
      for (const path of targets) {
        if (stopped.current) break
        report(true)
        setStatus(note('저장하는 중… {0}/{1}', [saved + failed.length + 1, targets.length]))
        try {
          const choice = complete(edits[path])
          const known = shown?.path === path ? shown.preview : await rawPreview(path, 256)
          const cut = planOf(choice, known.fullWidth, known.fullHeight)
          const size = outputSize(known.fullWidth, known.fullHeight, cut.ratio, cut.longEdge, cut.size)
          if (keepsFile(path, choice, saving.format) && !saving.frame.on && size.width === known.fullWidth && size.height === known.fullHeight) {
            last = await courierExport(path, folder, 0, null, saving.format === 'heif' ? 'heif' : 'jpg', false, { longEdge: null, frame: null, caption: null, strip: saving.strip })
            saved++
            continue
          }
          const cam = cameraOf(known.info)
          const adapterAsset = catalog.cameraAdapters.models.find(m => m.id === cam)?.asset
          if (!adapterAsset) throw new Error(cam)
          const grading = { curve: choice.curve, color: choice.color, vibrance: choice.develop.vibrance, saturation: choice.develop.saturation }
          const key = JSON.stringify([cam, known.rendered, choice.look, choice.paper, choice.strength, grading])
          let made = tables.get(key)
          if (!made) { made = tableFor(choice, adapterAsset, known.rendered, lookFile, grading); tables.set(key, made) }
          const frame: Frame = { ...saving.frame, ...cut.frame }
          const caption = frame.on ? await captionMask(frame, captionLines(known.info, lutName(choice.look), frame.items), size.width, size.height) : null
          // Without the AI model the photo is saved the way the preview shows it.
          last = await rawExport(path, folder, denoiser.installed ? choice.develop : { ...choice.develop, denoise: 0 }, await made,
            { level: choice.level, ratio: ratioPair(cut.ratio), offset: cut.offset, size: cut.size, across: cut.across, longEdge: cut.longEdge || null, frame: frame.on ? { color: rgb(frame.color), text: rgb(textColor(frame.color)), top: frame.top, bottom: frame.bottom, left: frame.left, right: frame.right } : null, lens: choice.lens, dynamic: choice.dynamic, own: await matchOf(path, adapterOf) ?? undefined, strip: saving.strip, as: saving.format === 'webp' ? saving.quality : saving.format, effects: choice.effects }, caption)
          saved++
        } catch (e) { console.error(e); failed.push(folderName(path)) }
      }
      report(false)
      const left = targets.length - saved - failed.length
      say(failed.length ? null : left ? note('{0}장 저장하고 멈췄어요 · 남은 사진 {1}장', [saved, left]) : targets.length === 1 && saved ? note('저장했어요: {0}', [last.split(/[\\/]/).pop()!]) : note(counted('{0}장 저장했어요', saved), [saved]))
      if (saved) setSaved(last)
      if (failed.length) setError(left ? note('{0}장 저장, {1}장 실패, {2}장 남음: {3}', [saved, failed.length, left, failed.join(', ')]) : note('{0}장 저장, {1}장 실패: {2}', [saved, failed.length, failed.join(', ')]))
    } catch (e) { fail(e, ''); setStatus(null) }
    finally { setBusy(false) }
  }
  // Back on this tab the status line takes over. Elsewhere a clean result leaves by itself.
  useEffect(() => {
    if (!job || job.running) return
    if (visible) { setJob(null); return }
    if (job.failed) return
    const timer = window.setTimeout(() => setJob(null), 8000)
    return () => window.clearTimeout(timer)
  }, [job, visible])

  function copySettings(parts: PasteParts) {
    setClipboard({ edit, parts }); say(note('설정 복사함'))
  }
  function pasteTo(paths: string[], from: { edit: Edit; parts: PasteParts }, message: string) {
    write(paths, e => paste(e, from.edit, from.parts))
    say(note(counted(message, paths.length), [paths.length]))
  }
  /** Give the other chosen photos the value of one gauge, and nothing else. */
  function syncGauge(gauge: Element) {
    reported.current = []
    nudge(gauge, 'show')
    const [other, now] = reported.current
    reported.current = null
    if (!now) return
    write(targets, e => carry(e, { ...edit, ...other }, now))
    say(note('{0}장을 지금 사진에 맞췄어요', [targets.length]))
  }
  function removePreset(preset: UserPreset) {
    const line = note('프리셋을 지웠어요')
    setRemoved({ preset, at: presets.findIndex(p => p.id === preset.id), line })
    setPresets(all => all.filter(p => p.id !== preset.id)); say(line)
  }
  const openPreset = (preset: UserPreset | null) => { setPresetOpen(preset); setDialog('preset') }
  function pickPreset(preset: UserPreset) {
    if (active) write(autoSync ? [...new Set([active, ...targets])] : [active], e => applyPreset(e, preset))
  }
  /** `parts` null keeps the settings of the preset and changes its name only. */
  function savePreset(name: string, parts: PasteParts | null) {
    setDialog(null)
    if (presetOpen) setPresets(all => all.map(p => p.id !== presetOpen.id ? p : parts ? makePreset(p.id, name, edit, parts) : { ...p, name: name.trim() }))
    else if (parts) setPresets(all => [...all, makePreset(`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, edit, parts)])
    say(note('프리셋을 저장했어요: {0}', [name.trim()]))
  }
  const previous = useRef<{ now: string | null; last: string | null }>({ now: null, last: null })
  if (previous.current.now !== active) previous.current = { now: active, last: previous.current.now }
  function pastePrevious() {
    const last = previous.current.last
    if (active && last) pasteTo([active], { edit: complete(edits[last]), parts: { look: true, strength: true, develop: true, ratio: true, level: true, effects: true } }, '이전 사진 설정을 적용했어요')
  }
  function reset() {
    if (!targets.length) return
    const next = record(history, { ...edits, ...Object.fromEntries(targets.map(path => { const e = complete(edits[path]); return [path, { ...NEW_EDIT, rating: e.rating, flag: e.flag }] })) }, '', performance.now())
    setHistory(next); setCleared({ present: next.present, count: targets.length }); say(null)
  }
  const justCleared = cleared && cleared.present === edits ? cleared : null

  /** A slider moved with the mouse gives the arrow keys back to the filmstrip; one reached
   *  with Tab keeps them. */
  function releaseSlider(event: React.PointerEvent) {
    if (!(event.target as HTMLElement).closest('.raw-gauge')) return
    const release = () => {
      window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release)
      // After the click, which moves the focus when the name was pressed.
      window.setTimeout(() => { const now = document.activeElement; if (now instanceof HTMLInputElement && now.type === 'range') now.blur() }, 0)
    }
    window.addEventListener('pointerup', release); window.addEventListener('pointercancel', release)
  }

  function choose(path: string, keys: { toggle: boolean; range: boolean }) {
    const next = select(order, selected, active, path, keys)
    setSelected(next.selected); setActive(next.active)
  }
  /** How many of the photos in the filmstrip are chosen; the filter hides the others. */
  const picked = order.filter(p => selected.has(p)).length
  function selectAll() {
    if (!order.length) return
    setSelected(new Set(order))
    if (!active || !order.includes(active)) setActive(order[0])
  }
  /** Two pictures next to each other are always whole. */
  function toggleZoom() {
    // From the comparison these always open their own view, whatever was on before it.
    if (compare) { setCompare(false); setBefore(false); setPair(''); setZoom(true); setPan({ x: 0, y: 0 }); return }
    if (pair !== 'half') setPair(''); setZoom(v => !v); setPan({ x: 0, y: 0 })
  }
  function togglePair(kind: 'side' | 'stack' | 'half') { setCompare(false); setBefore(false); if (kind !== 'half') setZoom(false); setPair(now => now === kind && !compare ? '' : kind) }
  function toggleFilled(on: boolean) { setFilled(on); windowFullscreen(on).catch(() => { /* The photo still fills the window. */ }) }
  useEffect(() => { if (!visible && filled) toggleFilled(false) }, [visible])
  /** The gauges that can be seen, in order; the chosen one is marked in the page itself. */
  function pickGauge(delta: number) {
    const all = [...document.querySelectorAll('.courier.raw .courier-panel .raw-gauge')].filter(g => !g.closest('details:not([open])') && g.getClientRects().length && !g.querySelector('input:disabled'))
    if (!all.length) return
    const now = all.findIndex(g => g.hasAttribute('data-picked'))
    const next = all[now < 0 ? 0 : (now + delta + all.length) % all.length]
    document.querySelectorAll('[data-picked]').forEach(g => g.removeAttribute('data-picked'))
    next.setAttribute('data-picked', ''); next.scrollIntoView({ block: 'nearest' })
  }
  const sync = (parts: PasteParts) => pasteTo(targets, { edit, parts }, '{0}장을 지금 사진에 맞췄어요')
  /** One photo again; what the comparison showed as the original does not stay on. */
  function single() { if (compare) setBefore(false); setCompare(false); setPair(''); setZoom(false) }
  const selectOne = () => setSelected(new Set(active ? [active] : []))
  function step(delta: number, range: boolean) {
    const at = active ? order.indexOf(active) : -1
    const next = order[Math.min(order.length - 1, Math.max(0, at + delta))]
    if (!next) return
    if (range) setSelected(s => new Set([...s, next])); else setSelected(new Set([next]))
    setActive(next)
  }

  const resetCrop = () => change({ ratio: '', offset: 0, size: 100, across: 0, level: 0 })
  const toggleCropping = () => { setCompare(false); setCropping(v => !v) }
  const toggleCompare = () => { setBefore(false); setCompare(v => !v) }
  const setFlag = (flag: Edit['flag']) => write(targets, e => ({ ...e, flag }))

  /** The app's own menu where there is one, and nowhere the menu of the web view, except to edit text. */
  function openMenu(event: React.MouseEvent) {
    const target = event.target as HTMLElement
    if (target === document.activeElement && inTextField(target)) return
    event.preventDefault()
    if (target.closest('.raw-menu,.raw-menu-back,dialog')) return
    const show = (on: MenuTarget) => setMenu({ x: event.clientX, y: event.clientY, on })
    const photo = target.closest<HTMLElement>('[data-photo]')?.dataset.photo
    const { look, preset } = target.closest<HTMLElement>('[data-look],[data-preset]')?.dataset ?? {}
    const gauge = target.closest('.courier-panel .raw-gauge')
    const section = target.closest('summary')?.parentElement?.closest<HTMLElement>('.raw-section')
    if (photo) { setSelected(menuPick(selected, photo)); setActive(photo); show({ kind: 'strip' }) }
    else if (look) show({ kind: 'look', id: look })
    else if (preset) show({ kind: 'preset', id: preset })
    else if (gauge) show({ kind: 'gauge', gauge })
    else if (section?.dataset.id && target.closest('summary')!.parentElement === section) show({ kind: 'section', id: section.dataset.id })
    else if (active && target.closest('.raw-stage,.raw-compare')) show({ kind: 'stage' })
  }
  function menuItems(on: MenuTarget): MenuItem[] {
    const many = targets.length > 1
    const key = (keys: string) => keyLabel(keys, isMac)
    const settings: MenuItem[] = [
      { label: t('설정 복사'), keys: key('mod+C'), run: () => copySettings(clipboard?.parts ?? COPIED) },
      { label: t('항목 골라 복사'), keys: key('mod+shift+C'), run: () => setDialog('copy') },
      { label: t('붙여넣기'), keys: key('mod+V'), disabled: !clipboard, run: () => clipboard && pasteTo(targets, clipboard, '설정을 {0}장에 붙였어요') },
      { label: t('이전 설정'), keys: key('mod+alt+V'), disabled: !previous.current.last, run: pastePrevious },
      ...(many ? [{ label: t('동기화…'), keys: key('mod+shift+S'), run: () => setDialog('sync') }] : []),
    ]
    const output: MenuItem[] = [
      { label: t('프리셋 저장'), keys: key('mod+shift+N'), run: () => openPreset(null) },
      { label: t('내보내기…'), keys: key('mod+shift+E'), disabled: !catalog || busy, run: openExport },
    ]
    const clear: MenuItem = { label: t('초기화'), keys: key('mod+shift+R'), run: reset }
    switch (on.kind) {
      case 'strip': return [...settings, '-',
        { rating: edit.rating, rate: rating => write(targets, e => ({ ...e, rating })) },
        { label: t('채택'), keys: 'P', on: edit.flag === 1, run: () => setFlag(edit.flag === 1 ? 0 : 1) },
        { label: t('제외'), keys: 'X', on: edit.flag === -1, run: () => setFlag(edit.flag === -1 ? 0 : -1) }, '-',
        ...output, { label: t(isMac ? 'Finder에서 보기' : '탐색기에서 보기'), run: () => { if (active) rawReveal(active).catch(e => fail(e, folderName(active))) } }, '-', clear]
      case 'stage': return [...settings, '-',
        { label: t('확대'), keys: 'Z', on: zoom && !compare, disabled: !preview, run: toggleZoom },
        { label: t('전/후'), keys: '\\', on: before, disabled: !preview, run: () => setBefore(v => !v) },
        { label: t('나란히'), keys: 'Y', on: !!pair && !compare, disabled: !preview, run: () => togglePair(pair || 'side') },
        { label: t('LUT 비교'), keys: 'N', on: compare, disabled: !preview, run: toggleCompare },
        { label: t('전체 화면'), keys: 'F', on: filled, run: () => toggleFilled(!filled) }, '-',
        { label: t('자르기·수평'), keys: 'R', on: cropping, run: toggleCropping },
        { label: t('자르기 초기화'), keys: key('mod+alt+R'), disabled: !isCropped(edit) && !edit.level, run: resetCrop }, '-',
        ...output, '-', clear]
      case 'look': return [
        { label: t('적용'), disabled: !active, run: () => change(pickLook(edit, on.id, ofCamera(info, on.id))) },
        ...(many ? [{ label: t('고른 {0}장에 적용', [targets.length]), run: () => void pickLookFor(targets, on.id) }] : []), '-',
        { label: t(favorites.ids.has(on.id) ? '즐겨찾기 해제' : '즐겨찾기에 추가'), run: () => favorites.toggle(on.id) }]
      case 'preset': {
        const preset = presets.find(p => p.id === on.id)
        if (!preset) return []
        return [
          { label: t('적용'), disabled: !active, run: () => pickPreset(preset) },
          ...(many ? [{ label: t('고른 {0}장에 적용', [targets.length]), run: () => write(targets, e => applyPreset(e, preset)) }] : []), '-',
          { label: t('이름·설정 고치기'), run: () => openPreset(preset) },
          { label: t('지금 설정으로 업데이트'), disabled: !active || hasPreset(edit, preset), run: () => { setPresets(all => all.map(p => p.id === preset.id ? makePreset(p.id, p.name, edit, p.parts) : p)); say(note('프리셋을 저장했어요: {0}', [preset.name])) } }, '-',
          { label: t('삭제'), run: () => removePreset(preset) }]
      }
      case 'gauge': {
        const off = !!on.gauge.querySelector('input:disabled')
        return [{ label: t('이 값 초기화'), disabled: off, run: () => nudge(on.gauge, 'reset') },
          ...(many ? [{ label: t('이 값을 {0}장에 맞추기', [targets.length]), disabled: off, run: () => syncGauge(on.gauge) }] : [])]
      }
      case 'section': {
        const ids = [...document.querySelectorAll<HTMLElement>('.courier.raw .raw-section')].map(s => s.dataset.id!)
        const plain = sectionReset(on.id, edit, expert)
        return [
          { label: t('이 패널 초기화'), disabled: !active || JSON.stringify({ ...edit, ...plain }) === JSON.stringify(edit), run: () => change(plain) }, '-',
          { label: t('모두 펼치기'), run: () => foldAll(ids, true) }, { label: t('모두 접기'), run: () => foldAll(ids, false) },
          { label: t('솔로 모드'), on: soloOn(), run: () => toggleSolo(on.id) }]
      }
    }
  }

  const keys = useRef<(event: KeyboardEvent) => void>(() => {})
  keys.current = event => {
    if (dialog || document.querySelector('dialog[open]') || event.getModifierState('AltGraph')) return
    const mod = event.metaKey || event.ctrlKey
    if (inTextField(event.target) || !mod && (event.target as HTMLElement).closest('select,.raw-menu')) return
    const done = () => event.preventDefault()
    if (mod) {
      // With Alt the Mac types other characters, so the key itself counts.
      const key = event.code === 'Slash' ? '/' : (event.altKey && /^Key([A-Z])$/.exec(event.code)?.[1].toLowerCase()) || shortcutKey(event)
      // Text that is selected on the page is what a plain copy takes.
      if (key === 'c' && !event.shiftKey && !event.altKey && (!active || window.getSelection()?.toString())) return
      const pasteCopied = () => { if (clipboard) pasteTo(targets, clipboard, '설정을 {0}장에 붙였어요') }
      const actions: Record<string, () => void> = {
        'z': () => setHistory(undo), 'shift+z': () => setHistory(redo),
        'a': selectAll, 'd': selectOne, 'shift+d': selectOne,
        'c': () => copySettings(clipboard?.parts ?? COPIED), 'shift+c': () => { if (active) setDialog('copy') },
        'v': pasteCopied, 'shift+v': pasteCopied, 'alt+v': pastePrevious,
        'shift+s': () => { if (targets.length > 1) setDialog('sync') }, 'alt+s': () => { if (targets.length > 1) sync(syncParts) },
        'shift+alt+a': () => setAutoSync(v => !v),
        'shift+r': reset, 'alt+r': resetCrop,
        'shift+i': () => { if (!busy) setDialog('import') },
        'shift+e': () => { if (targets.length && catalog && !busy) openExport() }, 'shift+alt+e': () => void save(),
        'arrowleft': () => step(-1, false), 'arrowright': () => step(1, false),
        'shift+n': () => { if (active) openPreset(null) },
        '/': () => setDialog('keys'),
      }
      const action = actions[`${event.shiftKey && key !== '/' ? 'shift+' : ''}${event.altKey ? 'alt+' : ''}${key}`]
      if (action) { done(); action() }
      return
    }
    if (event.code === 'KeyY') { done(); if (preview) togglePair(event.altKey ? 'stack' : event.shiftKey ? 'half' : 'side'); return }
    if (event.altKey) return
    if (event.key === 'Escape') { if (filled) { done(); toggleFilled(false) } return }
    if (event.key === 'Tab') {
      // Someone who moves through the controls with the keyboard goes on doing so.
      if (document.activeElement !== document.body && document.activeElement?.matches(':focus-visible')) return
      done(); setAway(now => event.shiftKey ? now === 2 ? 0 : 2 : now ? 0 : 1)
      return
    }
    // Arrows belong to a focused slider, to the gauge under the pointer and, while comparing, to its pages.
    if (event.key.startsWith('Arrow')) {
      if ((event.target as HTMLElement).closest('input[type=range],input[type=color]')) return
      const under = event.key === 'ArrowUp' || event.key === 'ArrowDown' ? document.querySelector('.courier.raw .raw-gauge:hover') : null
      if (under) { done(); nudge(under, { by: (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1) }); return }
      if (compare) return
      done(); step(event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1, event.shiftKey)
      return
    }
    const digit = /^(?:Digit|Numpad)([0-5])$/.exec(event.code)?.[1]
    if (digit) {
      done(); write(targets, e => ({ ...e, rating: Number(digit) }))
      if (event.shiftKey && digit !== '0') step(1, false)
      return
    }
    const picked = () => document.querySelector('.courier.raw .raw-gauge[data-picked]')
    const turn = (by: number) => { const gauge = picked(); if (gauge) nudge(gauge, { by: by * (event.shiftKey ? 10 : 1) }) }
    const actions: Record<string, () => void> = {
      Backslash: () => setBefore(v => !v),
      KeyZ: toggleZoom,
      KeyR: toggleCropping,
      KeyN: toggleCompare,
      KeyD: single, KeyE: single,
      KeyF: () => toggleFilled(!filled),
      KeyP: () => write(targets, e => ({ ...e, flag: 1 })), KeyX: () => write(targets, e => ({ ...e, flag: -1 })), KeyU: () => write(targets, e => ({ ...e, flag: 0 })),
      Comma: () => pickGauge(-1), Period: () => pickGauge(1),
      Minus: () => turn(-1), Equal: () => turn(1),
      Semicolon: () => { const gauge = picked(); if (gauge) nudge(gauge, 'reset') },
    }
    const action = actions[event.code]
    if (action) { done(); action() }
  }
  useEffect(() => {
    if (!visible) return
    const onKey = (event: KeyboardEvent) => keys.current(event)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible])

  const slider = (key: DevelopKey) => {
    const s = DEVELOP_SLIDERS.find(d => d.key === key)!
    return <RawGauge key={key} label={t(s.label)} min={s.min} max={s.max} step={s.step} disabled={!active} value={edit.develop[key]} onChange={(value, settled) => change({ develop: { ...edit.develop, [key]: value } }, settled ? '' : key)}/>
  }
  /** A named group of gauges; a double-click on the name resets those shown. */
  const gauges = (group: typeof GROUPS[number]) => {
    const keys = group.keys.filter(key => expert || SIMPLE.includes(key))
    return <fieldset key={group.id}><legend onDoubleClick={() => { if (active) change({ develop: { ...edit.develop, ...Object.fromEntries(keys.map(key => [key, 0])) } }) }}>{t(group.label)}</legend>{keys.map(slider)}</fieldset>
  }
  const hasPaper = looks.some(l => l.stock.id === edit.look && l.set === 'film' && l.stock.type !== 'positive')
  const chosen = looks.find(l => l.stock.id === edit.look)
  const picture = view && { width: view.crop.width * view.scale, height: view.crop.height * view.scale }
  const full = view && { width: view.width * view.scale, height: view.height * view.scale, left: -view.crop.x * view.scale, top: -view.crop.y * view.scale }
  const turn = edit.level && view ? { transform: `rotate(${-edit.level}deg) scale(${levelZoom(view.width, view.height, edit.level)})` } : undefined

  const hiddenSettings = expert || !active ? 0 : hiddenCount(edit)

  return <section className={`courier raw${away ? ' no-sides' : ''}${away === 2 ? ' no-strip' : ''}${filled ? ' filled' : ''}`} onPointerDown={releaseSlider} onContextMenu={openMenu} onClickCapture={e => { if (isMac && e.ctrlKey) { e.preventDefault(); e.stopPropagation() } }}>
    {job && !visible && createPortal(<button type="button" className="raw-job" role="status" onClick={() => { onTab('raw'); if (!job.running) setJob(null) }}>
      {job.running ? t('RAW 저장 중 {0}/{1}', [job.done + job.failed + 1, job.total]) : job.failed ? t('RAW {0}장 저장, {1}장 실패', [job.done, job.failed]) : t('RAW {0}장 저장했어요', [job.done])}<span>{t('보기')}</span>
    </button>, document.body)}
    <aside className="courier-side">
      <div className="courier-card raw-source">
        <div className="courier-card-head"><div><h2>{t('사진')}</h2><p>{source ? folderName(source) : t('폴더를 선택하세요')}</p></div></div>
        <div className="raw-pair">
          <button type="button" className="courier-folder" disabled={busy} onClick={() => setDialog('import')}>{t('가져오기')}</button>
          <button type="button" className={photos.length ? 'raw-save raw-export-open' : 'courier-folder'} disabled={!targets.length || !catalog || busy} title={keyLabel('mod+shift+E', isMac)} onClick={openExport}>{t('내보내기…')}</button>
        </div>
        {!source && recent.folder && <button type="button" className="courier-folder raw-recent" title={recent.folder} disabled={busy} onClick={() => void openRecent()}><span>{t('최근 폴더 열기')}</span><small>{folderName(recent.folder)}</small></button>}
      </div>
      <RawPresets t={t} looks={looks} current={edit.look} disabled={!active} onPick={id => change(pickLook(edit, id, ofCamera(info, id)))} onHover={setHover} onListed={setListed} favorites={favorites}
        mine={presets} isOn={preset => !!active && hasPreset(edit, preset)} onPickMine={pickPreset} onNew={() => openPreset(null)} onChange={openPreset}/>
      <div className="raw-pair">
        <button type="button" className="courier-folder" disabled={!active} title={t('{0}: 바로 복사 · {1}: 항목 고르기', [keyLabel('mod+C', isMac), keyLabel('mod+shift+C', isMac)])} onClick={() => setDialog('copy')}>{t('복사…')}</button>
        <button type="button" className="courier-folder" disabled={!clipboard || !targets.length} title={`${MOD}V`} onClick={() => clipboard && pasteTo(targets, clipboard, '설정을 {0}장에 붙였어요')}>{t('붙여넣기')}</button>
      </div>
    </aside>

    <div className="courier-center">
      <div className="raw-bar">
        <span className="courier-status">{error ? <em className="raw-error" title={said(error)}>{said(error)}</em> : justCleared ? <>{t(counted('{0}장 초기화함', justCleared.count), [justCleared.count])} · <button type="button" className="raw-undo" onClick={() => setHistory(undo)}>{t('되돌리기')}</button></> : status && said(status)}</span>
        {removed && !error && !justCleared && status === removed.line && <button type="button" className="raw-undo" onClick={() => { setPresets(all => [...all.slice(0, removed.at), removed.preset, ...all.slice(removed.at)]); say(null) }}>{t('되돌리기')}</button>}
        {savedFile && !justCleared && !busy && <button type="button" className="raw-undo" onClick={() => { rawReveal(savedFile).catch(e => fail(e, folderName(savedFile))) }}>{t('폴더 열기')}</button>}
        {busy && targets.length > 1 && <button type="button" className="raw-link" onClick={() => { stopped.current = true }}>{t('그만 저장')}</button>}
      </div>
      {compare && preview && adapter ? <RawCompare key={active} t={t} preview={preview} looks={listed ?? looks} edit={edit} strengthOf={startStrength} plain={plain} before={before} adapter={adapter} lookFile={lookFile} grade={grade} detail={detail} label={look => lookLabel(look, t)}
        onPick={lookId => { change(pickLook(edit, lookId, ofCamera(info, lookId))); setBefore(false); setCompare(false) }}/> : <div ref={mountStage} className={`raw-stage${!photos.length ? ' empty' : zoom ? ' zoomed' : framing ? ' framing' : isCropped(edit) ? ' movable' : ''}`}
          onPointerDown={e => grab(e, null)}
          onPointerMove={dragStage} onPointerCancel={() => { drag.current = null }}
          onPointerUp={() => { const d = drag.current; drag.current = null; if (d && !d.moved && !framing) toggleZoom() }}>
        <div className={`raw-frame ${pair}`} style={view ? { visibility: table ? 'visible' : 'hidden', transform: zoom ? `translate(${pan.x}px, ${pan.y}px)` : undefined } : { visibility: 'hidden' }}>
          {(pair === 'side' || pair === 'stack') && full && picture && <div className="raw-crop" style={picture}><div className="raw-full" style={full}><canvas ref={original} style={turn}/></div></div>}
          <div className="raw-crop" style={picture ?? undefined}>
            <div className="raw-full" style={full ?? undefined}><canvas ref={mountCanvas} aria-label={t('RAW 미리보기')} style={turn}/></div>
            {pair === 'half' && full && picture && <div className="raw-split" style={{ width: picture.width / 2 }}><div className="raw-full" style={full}><canvas ref={original} style={turn}/></div></div>}
            {framing && view && <div className={`raw-box${leveling ? ' leveling' : ''}`} style={{ left: view.kept.x * view.scale, top: view.kept.y * view.scale, width: view.kept.width * view.scale, height: view.kept.height * view.scale }}>
              <svg aria-hidden="true">{(leveling ? LEVEL_LINES : THIRDS).map(at => <g key={at}><line x1={`${at}%`} x2={`${at}%`} y1="0" y2="100%"/><line y1={`${at}%`} y2={`${at}%`} x1="0" x2="100%"/></g>)}</svg>
              {HANDLES.map(([x, y]) => <i key={`${x}${y}`} data-at={`${x}${y}`} style={{ left: `${(x + 1) * 50}%`, top: `${(y + 1) * 50}%` }} onPointerDown={e => { e.stopPropagation(); grab(e, [x, y]) }}/>)}
            </div>}
          </div>
        </div>
        {active && !preview && !error && <p>{t('사진을 여는 중…')}</p>}
        {!photos.length && (listing ? <p>{t('사진 목록을 읽는 중…')}</p> : <div className="raw-start">
          {source && <p>{t('이 폴더에는 열 수 있는 사진이 없어요')}</p>}
          <div><button type="button" className="raw-save" disabled={busy} onClick={() => setDialog('import')}>{t('가져오기')}</button>
            <button type="button" className="courier-folder" disabled={busy} onClick={() => void chooseSource()}>{source ? t('다른 폴더 고르기') : t('사진 폴더 열기')}</button>
            {source && <button type="button" className="courier-folder" onClick={() => onTab('send')}>{t('사진 보내기로 가기')}</button>}</div>
        </div>)}
        {(before || pair) && <p className="raw-note">{pair ? t('원본 · 보정') : t('원본')}</p>}
        {edit.look && !activeLook && preview && !error && <p className="raw-note">{t('LUT를 불러오는 중…')}</p>}
      </div>}

      {filled && <button type="button" className="raw-unfill" title="Esc" aria-label={t('전체 화면 닫기')} onClick={() => toggleFilled(false)}>✕</button>}
      <div className="raw-toolbar" role="toolbar" aria-label={t('보기')}>
        <button type="button" aria-pressed={!compare && !pair} title="D" onClick={single}>{t('한 장')}</button>
        <button type="button" aria-pressed={compare} title="N" disabled={!preview} onClick={() => { setBefore(false); setCompare(true) }}>{t('LUT 비교')}</button>
        <button type="button" aria-pressed={before} title="\" disabled={!preview} onClick={() => setBefore(v => !v)}>{t('전/후')}</button>
        <button type="button" aria-pressed={!!pair && !compare} title="Y" disabled={!preview} onClick={() => togglePair(pair || 'side')}>{t('나란히')}</button>
        <button type="button" aria-pressed={zoom && !compare} title="Z" disabled={!preview} onClick={toggleZoom}>{t('확대')}</button>
        <button type="button" title="F" disabled={!preview} onClick={() => toggleFilled(true)}>{t('전체 화면')}</button>
        <span className="raw-history" role="group" aria-label={t('실행 취소와 다시 실행')}>
          <button type="button" title={`${t('실행 취소')} (${MOD}Z)`} aria-label={t('실행 취소')} disabled={!history.past.length} onClick={() => setHistory(undo)}>↶</button>
          <button type="button" title={`${t('다시 실행')} (${keyLabel('mod+shift+Z', isMac)})`} aria-label={t('다시 실행')} disabled={!history.future.length} onClick={() => setHistory(redo)}>↷</button>
        </span>
      </div>
      <div className="raw-toolbar raw-picks" role="toolbar" aria-label={t('사진 고르기')}>
        {photos.length > 0 && <span className="raw-count" role="img" aria-label={t('{0}/{1}장 선택', [picked, order.length])}>{picked}/{order.length}</span>}
        <button type="button" title={`${MOD}A`} disabled={!order.length || picked === order.length} onClick={selectAll}>{t('전체 선택')}</button>
        <button type="button" title={keyLabel('mod+shift+D', isMac)} disabled={picked < 2} onClick={selectOne}>{t('선택 풀기')}</button>
        <span className="raw-rating" role="group" aria-label={t('별점')}>
          {[1, 2, 3, 4, 5].map(n => <button key={n} type="button" title={String(n)} disabled={!active} aria-label={`${n}`} onClick={() => write(targets, e => ({ ...e, rating: edit.rating === n ? 0 : n }))}>{edit.rating >= n ? '★' : '☆'}</button>)}
          <button type="button" className="raw-flag" title="P" aria-label={t('채택')} disabled={!active} aria-pressed={edit.flag === 1} onClick={() => write(targets, e => ({ ...e, flag: edit.flag === 1 ? 0 : 1 }))}>⚑</button>
          <button type="button" className="raw-reject" title="X" aria-label={t('제외')} disabled={!active} aria-pressed={edit.flag === -1} onClick={() => write(targets, e => ({ ...e, flag: edit.flag === -1 ? 0 : -1 }))}>✕</button>
        </span>
        <select value={atLeast} onChange={e => setAtLeast(Number(e.target.value))} aria-label={t('보여 줄 사진')}>
          <option value={0}>{t('전체')}</option><option value={-1}>{t('채택만')}</option>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{'★'.repeat(n)}+</option>)}
        </select>
      </div>
      <RawFilmstrip t={t} photos={strip} edits={edits} active={active} selected={selected} onSelect={choose}/>
    </div>

    <aside className="courier-panel">
      <div className="courier-segmented raw-mode" role="group" aria-label={t('패널 모드')}>
        <button type="button" className={expert ? '' : 'active'} onClick={() => setExpert(false)}>{t('간단')}</button>
        <button type="button" className={expert ? 'active' : ''} onClick={() => setExpert(true)}>{t('전문')}{hiddenSettings > 0 && <i className="raw-on" role="img" aria-label={t('전문 조정 {0}개 적용 중', [hiddenSettings])}/>}</button>
      </div>
      <div className="raw-sections raw-cropper">
        <button type="button" aria-expanded={cropping} disabled={!active} title="R" onClick={() => setCropping(v => !v)}>{t('자르기·수평')}</button>
        {cropping && <div className="raw-section-body">
          <div className="courier-segmented raw-ratios" role="group" aria-label={t('자르기 비율')}>{RATIOS.map(ratio => <button key={ratio} type="button" className={edit.ratio === ratio ? 'active' : ''} disabled={!active} onClick={() => change({ ratio: ratio as Ratio, offset: 0, size: 100, across: 0 })}>{ratio || t('원본')}</button>)}</div>
          {/* Always there, so the controls below stay in place from photo to photo. */}
          <RawGauge label={t('크기')} min={LEAST_CROP} neutral={100} suffix="%" disabled={!active} value={Math.round(edit.size)} onChange={(size, settled) => change({ size }, settled ? '' : 'size')}/>
          <RawGauge label={t('자를 위치')} disabled={!active || !isCropped(edit)} value={Math.round(edit.offset)} onChange={(offset, settled) => change({ offset }, settled ? '' : 'offset')}/>
          <div onPointerDown={holdLevel}><RawGauge label={t('수평')} min={-15} max={15} step={0.1} suffix="°" disabled={!active} value={edit.level} onChange={(level, settled) => { showLevelGrid(); change({ level }, settled ? '' : 'level') }}/></div>
        </div>}
      </div>
      <div className="raw-scroll">
      <RawEffectsPanel t={t} effects={effects} expert={expert} disabled={!active} onChange={(next, tag) => change({ effects: next }, tag)}>
        <label className="raw-field raw-wide"><span>{t('인화지')}</span><select disabled={!active || !hasPaper} value={hasPaper && chosen ? edit.paper || chosen.stock.recommendedPrint || catalog!.papers[0].id : ''} onChange={e => change({ paper: e.target.value })}>{hasPaper ? catalog!.papers.map(p => <option key={p.id} value={p.id}>{p.name}</option>) : <option value="">–</option>}</select></label>
        <RawGauge label={t('LUT 강도')} min={0} neutral={100} disabled={!edit.look} value={edit.strength} onChange={(strength, settled) => change({ strength }, settled ? '' : 'strength')}/>
      </RawEffectsPanel>
      <div className="courier-card raw-histogram" hidden={!expert}>
        <canvas ref={histogram} width={256} height={80} aria-label={t('히스토그램')}/>
        <p>{info ? [info.iso && `ISO ${info.iso}`, info.focalLength && `${Math.round(info.focalLength)}mm`, info.fNumber && `f/${info.fNumber}`, info.exposure && formatExposure(info.exposure)].filter(Boolean).join(' · ') : ' '}</p>
      </div>
      <div className="raw-sections">
        <RawSection id="basic" title={t('기본')}>
          {GROUPS.filter(group => group.id !== 'noise').map(gauges)}
          {!!info?.dynamic && <label className="courier-check"><input type="checkbox" checked={edit.dynamic} onChange={e => change({ dynamic: e.target.checked })}/>i.Dynamic · {['LOW', 'STANDARD', 'HIGH'][info.dynamic - 1]}</label>}
        </RawSection>
        {expert && <RawSection id="curve" title={t('톤 커브')}>
          <RawCurve t={t} curve={edit.curve} disabled={!active} onChange={(curve, tag) => change({ curve }, tag)}/>
        </RawSection>}
        {expert && <RawColorPanels t={t} color={edit.color} disabled={!active} onChange={(color, tag) => change({ color }, tag)}/>}
        {(expert || denoiser.supported) && <RawSection id="detail" title={t('디테일')}>
          {expert && <>{slider('sharpen')}{gauges(GROUPS.find(group => group.id === 'noise')!)}</>}
          {denoiser.supported && <label className="courier-check"><input type="checkbox" checked={aiAmount > 0 && preview?.denoise !== false} disabled={!active || installing || preview?.denoise === false}
            onChange={e => { if (!e.target.checked) setAi(0); else if (denoiser.installed) setAi(80); else setDialog('denoise') }}/>{t('AI 노이즈 제거')}</label>}
          {aiAmount > 0 && preview?.denoise !== false && <RawGauge label={t('강도')} min={1} neutral={80} value={aiAmount} onChange={setAi}/>}
          {developing && <p className="raw-chosen">{t('AI 노이즈 제거 중…')}</p>}
        </RawSection>}
        {expert && <RawSection id="lens" title={t('렌즈 보정')}>
          <label className="courier-check"><input type="checkbox" checked={edit.lens && preview?.lens !== false} disabled={!preview?.lens} onChange={e => change({ lens: e.target.checked })}/>{t('왜곡 보정 (카메라 값)')}</label>
        </RawSection>}
      </div>
      </div>
      <div className="raw-pair">
        {targets.length > 1 ? <div className={`raw-sync${autoSync ? ' on' : ''}`}>
          <button type="button" className="raw-switch" role="switch" aria-checked={autoSync} aria-label={t('자동 동기화')} title={t('자동 동기화')} onClick={() => setAutoSync(v => !v)}/>
          <button type="button" title={autoSync ? undefined : keyLabel('mod+shift+S', isMac)} onClick={() => autoSync ? setAutoSync(false) : setDialog('sync')}>{autoSync ? t('자동 동기화') : t('동기화…')}</button>
        </div>
          : <button type="button" className="courier-folder" disabled={!active || !previous.current.last} title={keyLabel('mod+alt+V', isMac)} onClick={pastePrevious}>{t('이전 설정')}</button>}
        <button type="button" className="courier-folder" disabled={!targets.length} title={keyLabel('mod+shift+R', isMac)} onClick={reset}>{t('초기화')}</button>
      </div>
    </aside>

    {menu && <RawMenu t={t} x={menu.x} y={menu.y} items={menuItems(menu.on)} onClose={() => setMenu(null)}/>}
    {dialog === 'copy' && <PartsDialog t={t} title={t('설정 복사')} confirm={t('복사')} initial={clipboard?.parts ?? COPIED} onClose={() => setDialog(null)}
      onConfirm={parts => { setDialog(null); copySettings(parts) }}/>}
    {dialog === 'sync' && <PartsDialog t={t} title={t('{0}장에 모두 적용', [targets.length])} confirm={t('적용')} initial={syncParts} onClose={() => setDialog(null)}
      onConfirm={parts => { setDialog(null); setSyncParts(parts); sync(parts) }}/>}
    {dialog === 'preset' && <PresetDialog t={t} preset={presetOpen} name={presetOpen?.name ?? (lutName(edit.look) || t('내 프리셋 {0}', [presets.length + 1]))} initial={presetOpen?.parts ?? COPIED} canUse={!!active} onSave={savePreset} onClose={() => setDialog(null)}
      onDelete={() => { setDialog(null); if (presetOpen) removePreset(presetOpen) }}/>}
    {dialog === 'import' && <RawImportDialog t={t} recent={recent.folder} onClose={() => setDialog(null)} onDone={result => void openImported(result)}
      presets={[...presets.map(p => ({ value: MY_PRESET + p.id, label: p.name, own: true })), ...looks.filter(l => favorites.ids.has(l.stock.id)).map(l => ({ value: l.stock.id, label: lookLabel(l, t), own: false }))]}/>}
    {dialog === 'keys' && <ShortcutsDialog t={t} mac={isMac} onClose={() => setDialog(null)}/>}
    {dialog === 'denoise' && <DenoiseDialog t={t} onClose={() => setDialog(null)} onConfirm={() => void installDenoiser()}/>}
    {dialog === 'export' && <ExportDialog t={t} count={targets.length} folder={destination && folderName(destination)} saving={saving} onSaving={setSaving} photo={shot} size={savedSize} own={targets.filter(path => ownRatio(complete(edits[path]), saving.use)).length} cutAll={cutAll} onCutAll={setCutAll} lines={(frame: Frame) => info ? captionLines(info, lutName(edit.look), frame.items) : []} onFolder={() => void chooseDestination()} onExport={() => void save()} onClose={() => setDialog(null)}/>}
  </section>
}
