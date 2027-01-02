import React, { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Asset, Catalog, Combination, NegativeProcessMode, Sample, Stock } from './types'
import { fetchVerifiedAsset } from './assets'
import { loadCatalogIndex, loadFilmDetail, withFilmDetail } from './catalogLoader'
import { hasLookFiles, type FilmDetail } from './catalogSplit'
import { buildLutZip, lutLicenseFiles } from './lutZip'
import { paperLabel } from './lutNames'
import { renameZipEntries } from './downloadZip'
import { blendCube, strengthFilename } from './lutStrength'
import { usePreviewZoom } from './usePreviewZoom'
import { usePhoneLayout } from './usePhoneLayout'
import { PHOTO_ACCEPT, usePhotoLook, usePhotoUpload, useSamplePhoto } from './usePhoto'
import { prefetchLook } from './lutEngine'
import { useHoverIntent } from './useHoverIntent'
import { RECOMMENDED_LOOKS, CAMERA_STORAGE_KEY, DEFAULT_CAMERA, UNSUPPORTED_L10, cameraForSample, sampleForCamera, downloadFilename, findLook, findFilmCast, findLabAim, printVariant, processModeFor, selectStdAsset, selectPreviewStdAsset, selectDownloadAsset, selectStdQa, suppliedCombination, previewCameraFor } from './lookSelection'
import { runtimeMessage, sampleText, useLocale, type Locale, type Translate } from './i18n'
import { LookThumb, useThumbPhoto } from './LookThumb'
import { LutUsageGuide } from './LutUsageGuide'
import { WhiteBalanceGuide } from './WhiteBalanceGuide'
import { WhatsNew } from './WhatsNew'
import { usePrintTiming } from './usePrintTiming'
import { EXPOSURE_SPAN, filmCastShift, formatShift, neutralControls, sameShift, shiftCode } from './printTiming'
import './style.css'
import { installAppLinkHandler, isApp, isMobileApp, reportDownload, saveFile, serverUrl } from './platform.ts'
import { LutManager } from './LutManager'
import { EasyMode, easyFilename } from './EasyMode'
import { RecipeStudio } from './recipe/RecipeStudio'
import type { SendTab } from './SendView'
import './photoCourier.css'
import './rawDevelop.css'
import type { RawLook } from './rawLooks.ts'
import { CameraRegister } from './CameraRegister'
import { UpdateBanner, UpdateCheck } from './UpdateBanner'
import { AppClosingNotice } from './AppClosingNotice'
import { ContactDialog } from './ContactDialog'
import { MoreMenu } from './MoreMenu'
import { AppPage } from './AppPage'
import { PutScreen, type PutInfo } from './PutGuide'
import { AppPromoButton } from './AppPromo'
import { useSegmentPill } from './segmentPill'
import { ZERO_GAUGES, copyText, gaugeKey, isLookHash, isStudioHash, lookHash, lookUrl, readLookHash, type LookLink, type LookSource } from './lookLink'
import { filmFamilies, type FilmFamily } from './filmFamilies'
import { FAVORITE_FILMS_KEY, FAVORITE_PAPERS_KEY, favoritesFirst, useFavorites } from './favorites'

// Photo sending and RAW developing exist only in the desktop app; the web never fetches them. Their
// styles stay above, in their old place in the order.
const loadSendView = () => import('./SendView')
const SendView = lazy(() => loadSendView().then(part => ({ default: part.SendView })))

const paths: Record<string, React.ReactNode> = {
  upload: <><path d="M12 16V4m-5 5 5-5 5 5"/><path d="M4 16v5h16v-5"/></>,
  download: <><path d="M12 3v12m-5-5 5 5 5-5"/><path d="M5 16v5h14v-5"/></>,
  chevron: <path d="m9 5 7 7-7 7"/>,
  splitArrows: <path d="m9 7-5 5 5 5m6-10 5 5-5 5"/>,
  search: <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></>,
  check: <path d="m5 12 4 4L19 6"/>,
  info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/></>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  compare: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 2v20M4 15l4-4 4 4m0-2 4-4 4 5"/></>,
  image: <><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8" cy="10" r="1"/><path d="m4 17 5-4 3 2 4-6 5 7"/></>,
  arrow: <path d="M4 12h16m-6-6 6 6-6 6"/>,
  camera: <><path d="M3 7h4l2-3h6l2 3h4v14H3z"/><circle cx="12" cy="13" r="4"/></>,
  film: <><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 3v18M16 3v18M4 8h4m8 0h4M4 16h4m8 0h4"/></>,
  link: <><path d="M10 14a4 4 0 0 0 5.7 0l3.6-3.6a4 4 0 0 0-5.7-5.7L12 6.3"/><path d="M14 10a4 4 0 0 0-5.7 0l-3.6 3.6a4 4 0 0 0 5.7 5.7l1.6-1.6"/></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/></>,
  external: <><path d="M14 3h7v7m0-7L10 14"/><path d="M10 4H4v16h16v-6"/></>,
  star: <path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/>,
}
function Icon({ name, size = 18, filled }: { name: string; size?: number; filled?: boolean }) { return <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg> }
const shortName = (name: string) => name.replace(/^(Kodak|Fujifilm|Konica|AgfaPhoto) (Professional )?/i, '')
// Paper names for the phone paper row: Crystal Archive, 2383, 2393, Portra Endura …
const compactPaperName = (name: string) => shortName(name).replace(/^Vision (Premier )?/, '').replace(/ Type II$/, '')
const sizeLabel = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(2)} MB`

function Preview({ sample, combo, mode, resultPath, processingError, retry, lookLabel, blockedReason, locale, t, strength, controls }: { strength: number; controls?: React.ReactNode; blockedReason?: string; locale: Locale; t: Translate; sample: Sample; combo: Combination; mode: 'original' | 'compare' | 'look'; resultPath?: string; processingError?: string; retry?: () => void; lookLabel: string }) {
  const [split, setSplit] = useState(50)
  const [sourceLoaded, setSourceLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  // Result layers: the last shown picture stays while the next one is computed,
  // then the new one fades in on top and the old one is dropped.
  const [layers, setLayers] = useState<{ path: string; loaded: boolean }[]>([])
  useEffect(() => {
    if (!resultPath) return
    setFailed(false)
    setLayers(current => current.at(-1)?.path === resultPath ? current : [...current.filter(layer => layer.loaded).slice(-1), { path: resultPath, loaded: false }])
  }, [resultPath])
  function layerLoaded(path: string) {
    setLayers(current => current.map(layer => layer.path === path ? { ...layer, loaded: true } : layer))
    window.setTimeout(() => setLayers(current => {
      const index = current.findIndex(layer => layer.path === path)
      return index > 0 ? current.slice(index) : current
    }), FADE_MS + 50)
  }
  const available = combo.status === 'ready' && !blockedReason
  const showResult = available && mode !== 'original'
  const shown = layers.some(layer => layer.loaded)
  const computing = showResult && (!resultPath || !layers.find(layer => layer.path === resultPath)?.loaded)
  const ready = sourceLoaded && (!showResult || shown)
  const beforeLabel = sample.inputKind === 'review-jpeg' ? t("리뷰 JPG · LUT OFF") : sample.inputKind === 'camera-std' ? t("원본") : sample.inputKind === 'uploaded-srgb' ? t("내 사진 · 원본") : t("기준 sRGB")
  const error = blockedReason || (failed ? t("이미지를 불러오지 못했어요. 다시 시도해 주세요.") : runtimeMessage(locale, processingError))
  const sampleName = sampleText(sample, 'name', locale)
  const zoom = usePreviewZoom()
  // Zoomed in, a drag on the picture moves it, so the split is dragged by its line instead of
  // the full-size range. `grip` keeps the distance between the pointer and the line.
  const grip = useRef<{ id: number; offset: number } | null>(null)
  const dividerDrag = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      e.stopPropagation()
      const box = zoom.ref.current!.getBoundingClientRect()
      grip.current = { id: e.pointerId, offset: e.clientX - box.left - box.width * split / 100 }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (grip.current?.id !== e.pointerId) return
      const box = zoom.ref.current!.getBoundingClientRect()
      setSplit(Math.min(100, Math.max(0, Math.round((e.clientX - box.left - grip.current.offset) / box.width * 1000) / 10)))
    },
    onPointerUp: () => { grip.current = null },
    onPointerCancel: () => { grip.current = null },
  }
  return <div ref={zoom.ref} className={`preview ${mode}${zoom.zoomed ? ' zoomed' : ''}`} style={zoom.style} aria-busy={(!ready || computing) && !error} {...zoom.handlers}>
    <img className="preview-image" src={serverUrl(sample.path)} alt={`${sampleName}: ${beforeLabel}`} onLoad={() => setSourceLoaded(true)} onError={() => setFailed(true)} />
    {/* Kept mounted while hidden: an older layer's object URL may already be revoked, so it must not reload. */}
    {layers.length > 0 && <div className="result-image" style={{ clipPath: mode === 'compare' ? `inset(0 0 0 ${split}%)` : undefined, visibility: showResult ? undefined : 'hidden', opacity: strength / 100 }}>
      {layers.map(layer => <img key={layer.path} className={`preview-image result-layer${layer.loaded ? ' loaded' : ''}`} src={layer.path} alt={layer.path === resultPath ? t("{0}: {1} LUT 적용", [sampleName, lookLabel]) : ''} aria-hidden={layer.path !== resultPath || undefined} onLoad={() => layerLoaded(layer.path)} onError={() => { if (layer.path === resultPath) setFailed(true) }} />)}
    </div>}
    {ready && available && !failed && <>
      {mode !== 'look' && <span className="image-tag before">{beforeLabel}</span>}
      {mode === 'compare' && <><div className="divider" style={{ left: `${split}%` }} aria-hidden="true" {...dividerDrag}><span className="divider-handle"><Icon name="splitArrows" size={20}/></span></div><input className="comparison-range" type="range" min="0" max="100" value={split} onChange={e => setSplit(+e.target.value)} aria-label={t("이미지 비교 경계")} aria-valuetext={t("기준 이미지 {0}%, 필름 적용 {1}%", [Math.round(split), 100 - Math.round(split)])} /></>}
      {showResult && <span className={`image-tag after${computing ? ' busy' : ''}`}><i/> {computing ? t("색을 입히는 중…") : t("LUT {0}%", [strength])}</span>}
    </>}
    {controls && <div className="preview-controls" onDoubleClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>{controls}</div>}
    {ready && !failed && <div className="zoom-bar" onDoubleClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
      <button type="button" aria-label={t("축소")} onClick={() => zoom.step(-1)}>−</button>
      <input type="range" min={0} max={100} step={1} value={zoom.sliderValue} aria-label={t("확대")} aria-valuetext={`${zoom.percent}%`} onChange={e => zoom.setSlider(Number(e.target.value))}/>
      <button type="button" aria-label={t("확대")} onClick={() => zoom.step(1)}>+</button>
      <button type="button" className="zoom-reset" title={t("더블클릭: 100% ↔ 화면 맞춤")} onClick={() => zoom.zoomed ? zoom.reset() : zoom.toActual()}>{zoom.zoomed ? `${zoom.percent}%` : t("맞춤")}</button>
    </div>}
    {(!ready || failed || (mode !== 'original' && (!available || error))) && <div className="preview-overlay"><Icon name={error ? 'info' : available ? 'image' : 'film'} size={28}/><strong>{blockedReason ? t("카메라 입력을 확인해 주세요") : error ? t("미리보기를 만들지 못했어요") : available ? t("색을 입히는 중…") : combo.status === 'unsupported' ? t("다른 인화지를 골라 주세요") : t("다른 인화지를 골라 주세요")}</strong>{(error || !available) && <p>{error || runtimeMessage(locale, combo.reason)}</p>}{error && !blockedReason && retry && <button className="retry-button" onClick={retry}>{t("다시 시도")}</button>}</div>}
  </div>
}

// Typed value beside a gauge slider. Commits on Enter or blur, clamped to the slider range and
// rounded to its step; while focused the draft text is kept so "-" or "1." can be typed.
function TimingNumber({ value, min, max, step, label, onCommit, signed, suffix }: { value: number; min: number; max: number; step: number; label: string; onCommit: (v: number) => void; signed?: boolean; suffix?: string }) {
  const shown = (signed ? formatShift(value) : String(Math.round(value))) + (suffix || '')
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const n = Number(draft.trim().replace(',', '.').replace(/[−–]/g, '-').replace(/^[+±]/, '').replace(/%$/, ''))
    if (draft.trim() !== '' && Number.isFinite(n)) {
      const digits = step < 1 ? 1 : 0
      onCommit(Number(Math.min(max, Math.max(min, Math.round(n / step) * step)).toFixed(digits)))
    }
    setDraft(null)
  }
  return <span className="timing-number"><input type="text" inputMode="decimal" aria-label={label} value={draft ?? shown} onFocus={e => { setDraft(shown.replace(suffix || '\u0000', '')); e.target.select() }} onChange={e => setDraft(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDraft(null); window.setTimeout(() => (e.target as HTMLInputElement).blur()) } }}/></span>
}

const FADE_MS = 110

/** Rough name for the hue a recommended development leaves in 18% gray (CIELAB h°). */
function castDirection(hue: number) {
  return hue < 70 || hue >= 345 ? '따뜻한 주황·붉은' : hue < 110 ? '노란' : hue < 160 ? '연두' : hue < 200 ? '초록·청록' : hue < 260 ? '청록·푸른' : hue < 300 ? '보랏빛' : '분홍빛'
}

type View = 'easy' | 'studio' | 'recipes' | 'luts' | 'send' | 'raw'
// The studio opens on all films; the digital looks open on sosang's own colours.
const START_FILM = 'kodak_portra_400'
const DIGITAL_BRAND = 'sosang'
type LookFilter = 'all' | 'star'
interface LookRow { key: string; family: FilmFamily<Stock>; shown: Stock; current: boolean }
// Brands as Korean visitors type them in the search box.
const BRAND_KO: Record<string, string> = { Kodak: '코닥', Fujifilm: '후지필름', AgfaPhoto: '아그파', Nikon: '니콘', Sony: '소니', Ricoh: '리코', Leica: '라이카', sosang: '소상' }
const FILM_BRANDS = ['Kodak', 'Fujifilm']
const inBrand = (film: Stock, brand: string) => brand === '모두' || film.brand === brand || (brand === '기타' && !FILM_BRANDS.includes(film.brand))
// First visits open the easy mode; anyone who opened the studio from the menu keeps getting it.
const MODE_KEY = 'sosang-mode'
/** Keys an app from before easy mode (1.0.3) leaves behind: those people already use the studio. */
const EARLIER_APP_KEYS = [CAMERA_STORAGE_KEY, 'sosang.usage-sent', 'sosang-patch-notes-seen', 'film-lab-whats-new']
/** Set once the studio's link button has glowed, or been used. */
const LINK_SEEN_KEY = 'sosang-link-seen'
function homeView(): View {
  try {
    const mode = window.localStorage.getItem(MODE_KEY)
    if (mode) return mode === 'pro' ? 'studio' : 'easy'
    if (!isApp()) return 'easy'
    // Decide once in the app, so picking a camera in easy mode does not later look like an earlier studio user.
    const next = EARLIER_APP_KEYS.some(key => window.localStorage.getItem(key) !== null) ? 'pro' : 'easy'
    window.localStorage.setItem(MODE_KEY, next)
    return next === 'pro' ? 'studio' : 'easy'
  } catch { return isApp() ? 'studio' : 'easy' }
}
function viewFromHash(): View {
  if (window.location.hash === '#easy') return 'easy'
  if (isStudioHash(window.location.hash)) return 'studio'
  // The gallery is gone; its old addresses open the studio.
  if (/^#gallery(\/|$)/.test(window.location.hash)) return 'studio'
  if (window.location.hash === '#recipes') return 'recipes'
  if (window.location.hash === '#luts') return 'luts'
  if (window.location.hash === '#send' && !isMobileApp()) return 'send'
  if (window.location.hash === '#raw' && isApp() && !isMobileApp()) return 'raw'
  return homeView()
}

function App() {
  const { locale, ready: localeReady, setLocale, t, message } = useLocale()
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  // Split catalog: films whose details (files, recipes, print packs) are merged in, and any error loading them.
  const [loadedFilms, setLoadedFilms] = useState<ReadonlySet<string>>(() => new Set())
  const [detailError, setDetailError] = useState('')
  const [detailAttempt, setDetailAttempt] = useState(0)
  const localDetails = useRef<Record<string, FilmDetail> | undefined>(undefined)
  const [view, setView] = useState<View>(viewFromHash)
  // Once opened, the photo sending menu stays mounted behind the others: a RAW save goes on.
  const [sendTab, setSendTab] = useState<SendTab | null>(null)
  if ((view === 'send' || view === 'raw') && view !== sendTab) setSendTab(view)
  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [filmId, setFilmId] = useState(START_FILM)
  const [paperId, setPaperId] = useState('kodak_portra_endura')
  // Each film comes with its recommended paper, as in easy mode, until another one is picked by hand;
  // picking the recommended paper goes back to following the film.
  const [ownPaper, setOwnPaper] = useState(false)
  const [negativeMode, setNegativeMode] = useState<NegativeProcessMode>('negative_print')
  const [printMethod, setPrintMethod] = useState<'film-cast' | 'lab-aim'>('film-cast')
  // Session-only memory of slider positions per look (film + paper) and per
  // print filter mode; a page reload starts every look from its default again.
  const [timingStore, setTimingStore] = useState<Record<string, { m: number; y: number; e?: number; f?: number }>>({})
  const [brand, setBrand] = useState('모두')
  const [lookFilter, setLookFilter] = useState<LookFilter>('all')
  const favoriteFilms = useFavorites(FAVORITE_FILMS_KEY)
  const favoritePapers = useFavorites(FAVORITE_PAPERS_KEY)
  const [search, setSearch] = useState('')
  // Speed last chosen in each film family row (Portra 160/400/800 …), for the row's main button.
  const [familyPick, setFamilyPick] = useState<Record<string, string>>({ 'Kodak|Portra': 'kodak_portra_400' })
  const [sampleId, setSampleId] = useState('')
  const [cameraId, setCameraId] = useState(() => { try { return window.localStorage.getItem(CAMERA_STORAGE_KEY) || DEFAULT_CAMERA } catch { return DEFAULT_CAMERA } })
  const [mode, setMode] = useState<'original' | 'compare' | 'look'>('compare')
  const [strength, setStrength] = useState(100)
  // Resting the mouse on a look or paper previews it; only a click changes the choice (filmId, paperId).
  const [hoverFilm, setHoverFilm] = useState('')
  const [hoverPaper, setHoverPaper] = useState('')
  const hoverIntent = useHoverIntent()
  // A link to one look waits here until the catalog can say whether it exists.
  const [lookLink, setLookLink] = useState(() => isLookHash(window.location.hash) ? window.location.hash : '')
  // A new object for every link opened, the same one again included.
  const [readLink, setReadLink] = useState({})
  const openedLink = useRef('')
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null)
  const linkCopied = !!toast?.ok
  useEffect(() => { if (!toast) return; const id = window.setTimeout(() => setToast(null), 2000); return () => window.clearTimeout(id) }, [toast])
  const linkButton = useRef<HTMLButtonElement>(null)
  const [linkPulse, setLinkPulse] = useState(false)
  const chosenFilename = useRef('')
  const viewSwitch = useSegmentPill<HTMLDivElement>(`${mode}|${locale}`)
  // The library has two kinds of looks: film emulation (stocks + paper) and the camera makers' own colours.
  const [libraryGroup, setLibraryGroup] = useState<'film' | 'maker'>('film')
  const groupSwitch = useSegmentPill<HTMLDivElement>(`${libraryGroup}|${lookFilter}|${!!search.trim()}|${locale}`)
  const [format, setFormat] = useState<'vlog' | 'std' | 'zip'>('std')
  const [downloading, setDownloading] = useState(false)
  const [notice, setNotice] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  /** Phone app: the camera panel opens as a sheet from the bottom bar, which has no room for it. */
  const cameraSheet = useRef<HTMLDialogElement>(null)
  const [contactOpen, setContactOpen] = useState(false)
  const openContact = () => { dialog.current?.close(); setContactOpen(true) }
  const fileInput = useRef<HTMLInputElement>(null)
  const filmLibrary = useRef<HTMLElement>(null)
  // Phones: the library is a filter-app strip right under the preview instead of a side column.
  const phone = usePhoneLayout()
  // Up to 900px the list has no column of its own: it follows the photo, above the samples.
  const narrow = usePhoneLayout(900)
  const [searchOpen, setSearchOpen] = useState(false)
  const previewPanel = useRef<HTMLElement>(null)
  const [dragging, setDragging] = useState(false)
  const [downloaded, setDownloaded] = useState(false)
  /** The file last saved here; `offer`: its look was not a favourite yet, so the button turns into ☆. */
  const [savedFile, setSavedFile] = useState<{ key: string; offer: boolean; at: number } | null>(null)
  useEffect(() => { if (!downloaded) return; const id = window.setTimeout(() => setDownloaded(false), 1800); return () => window.clearTimeout(id) }, [downloaded])
  const upload = usePhotoUpload(() => { setSampleId('@upload'); setMode('compare') })
  const activePhoto = sampleId === '@upload' ? upload.photo : null
  const nikonLooks = catalog?.nikonRecipes?.looks || []
  const sonyLooks = catalog?.sonyLooks?.looks || []
  const ricohLooks = catalog?.ricohLooks?.looks || []
  const leicaLooks = catalog?.leicaLooks?.looks || []
  const sosangLooks = catalog?.sosangLooks?.looks || []
  const suppliedLooks = [...(catalog?.suppliedFuji?.looks || []), ...nikonLooks, ...sonyLooks, ...ricohLooks, ...leicaLooks, ...sosangLooks]
  const libraryFilms = [...(catalog?.films || []), ...suppliedLooks.map(look => look.stock)]
  const linkSource: LookSource | undefined = catalog ? { films: libraryFilms, papers: catalog.papers, combinations: catalog.combinations, referenceFilm: catalog.filmCast?.referenceFilm, span: catalog.printTiming?.rangeCC?.[1] ?? 30 } : undefined
  // Chosen while rendering, so the first film is neither shown nor loaded before the linked one.
  if (linkSource && lookLink) {
    setLookLink(''); setReadLink({})
    const link = readLookHash(lookLink, linkSource)
    if (link) openLook(link, linkSource)
  }
  function openLook(link: LookLink, source: LookSource) {
    setFilmId(link.film); setStrength(link.strength); setFormat('std'); setMode('compare'); setNotice('')
    setHoverFilm(''); setHoverPaper('')
    setNegativeMode(link.dev === 'scan' ? 'negative_digital' : 'negative_print')
    setPrintMethod(link.dev === 'lab' ? 'lab-aim' : 'film-cast')
    const recommended = catalog?.films.find(f => f.id === link.film)?.recommendedPrint
    const paper = link.paper ?? recommended
    if (paper) setPaperId(paper)
    setOwnPaper(!!link.paper && link.paper !== recommended)
    const key = gaugeKey(source, link), gauges = link.dev === 'neutral' ? ZERO_GAUGES : link.gauges
    if (key) setTimingStore(store => { const next = { ...store }; if (gauges) next[key] = gauges; else delete next[key]; return next })
  }
  const chosenFilm = libraryFilms.find(f => f.id === filmId) || libraryFilms[0]
  const selectedFilm = libraryFilms.find(f => f.id === hoverFilm) || chosenFilm
  const chosenPaper = catalog?.papers.find(p => p.id === paperId) || catalog?.papers[0]
  const paperFor = (film: Stock | undefined) => !ownPaper && film?.recommendedPrint || chosenPaper?.id || paperId
  const selectedPaper = catalog?.papers.find(p => p.id === (hoverPaper || (hoverFilm ? paperFor(selectedFilm) : ''))) || chosenPaper
  const suppliedLook = suppliedLooks.find(look => look.stock.id === selectedFilm?.id)
  // A look chosen elsewhere (easy mode, search) opens the library where it can be seen.
  // Only a real choice counts: a hover preview must not switch the filter.
  useEffect(() => {
    if (!chosenFilm) return
    const kind = chosenFilm.type === 'supplied' ? 'maker' : 'film'
    const inAll = lookFilter === 'all' && libraryGroup === kind && inBrand(chosenFilm, brand)
    if (inAll || (lookFilter === 'star' && favoriteFilms.ids.has(chosenFilm.id))) return
    setLookFilter('all'); setLibraryGroup(kind); setBrand(chosenFilm.brand === DIGITAL_BRAND ? DIGITAL_BRAND : '모두')
  }, [chosenFilm?.id])
  // The chosen look stays in sight: in the middle of the phone strip, inside the scrolling list elsewhere.
  useLayoutEffect(() => {
    for (const [row, item] of [['.look-list', '.look-card.selected'], ['.paper-quick-row', '.paper-chip.selected']]) {
      const box = filmLibrary.current?.querySelector<HTMLElement>(row), target = box?.querySelector<HTMLElement>(item)
      if (!box || !target) continue
      const at = target.getBoundingClientRect(), frame = box.getBoundingClientRect()
      if (!phone) {
        if (at.top < frame.top || at.bottom > frame.bottom) box.scrollTop += at.top - frame.top - 8
        continue
      }
      const move = at.left - frame.left - (box.clientWidth - target.offsetWidth) / 2
      box.scrollTo({ left: box.scrollLeft + move, behavior: Math.abs(move) > box.clientWidth ? 'instant' : 'smooth' })
    }
  }, [phone, view, filmId, paperId, lookFilter, libraryGroup, brand, !!catalog])
  const isSupplied = !!suppliedLook
  const isNikon = suppliedLook?.stock.brand === 'Nikon'
  const isNikonPC = suppliedLook?.stock.use === 'nikon_picture_control'
  const isSony = suppliedLook?.stock.brand === 'Sony'
  const isRicoh = suppliedLook?.stock.brand === 'Ricoh'
  const isLeica = suppliedLook?.stock.brand === 'Leica'
  const isSosang = suppliedLook?.stock.brand === 'sosang'
  const lookName = (stock: Stock) => stock.label ? t(stock.label) : shortName(stock.name)
  const exportCameraId = isNikon ? catalog!.nikonRecipes!.cameraId : isSony ? catalog!.sonyLooks!.cameraId : isRicoh ? catalog!.ricohLooks!.cameraId : isLeica ? catalog!.leicaLooks!.cameraId : isSosang ? catalog!.sosangLooks!.cameraId : isSupplied ? catalog!.suppliedFuji!.cameraId : cameraId
  const preference = negativeMode
  const processMode = selectedFilm ? processModeFor(selectedFilm, preference) : 'official_print'
  const baseCombo = !suppliedLook && catalog && selectedFilm && selectedPaper ? findLook(catalog.combinations, selectedFilm, selectedPaper.id, preference) : undefined
  const castCombo = catalog ? findFilmCast(catalog.combinations, baseCombo) : undefined
  const labCombo = catalog ? findLabAim(catalog.combinations, baseCombo) : undefined
  // Sliders hold the total M/Y shift from the film's neutral filters. The
  // film-cast button moves them to its preset; on 0/0 or on that preset the
  // published, verified LUT files are used, anywhere else a cube is baked.
  const [methodInfo, setMethodInfo] = useState(false)
  const [paperInfo, setPaperInfo] = useState('')
  // Phones: the settings sit below the preview, so show a small live copy while it is off screen.
  const [previewOffscreen, setPreviewOffscreen] = useState(false)
  // Keep the last frame while the next one is computed, so the thumbnail does not blink.
  const miniFrame = useRef<string | undefined>(undefined)
  useEffect(() => { if (!methodInfo) return; const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setMethodInfo(false) }; const outside = (e: PointerEvent) => { if (!(e.target as Element)?.closest?.('.film-cast-switch')) setMethodInfo(false) }; window.addEventListener('keydown', close); window.addEventListener('pointerdown', outside); return () => { window.removeEventListener('keydown', close); window.removeEventListener('pointerdown', outside) } }, [methodInfo])
  // Portra 400 is the blend reference: its film-cast variant equals the neutral look.
  const castLocked = !castCombo || baseCombo?.film === catalog?.filmCast?.referenceFilm
  const castSelected = printMethod === 'film-cast' && !castLocked
  const castPreset = castCombo ? filmCastShift(castCombo.filmCast) : { m: 0, y: 0 }
  // Manufacturer lab aim: an M/Y shift plus print exposure (stops) from the film's neutral print.
  const labSelected = printMethod === 'lab-aim' && !!labCombo?.labAim
  const labPreset = labCombo?.labAim ? { m: labCombo.labAim.shiftCC[1], y: labCombo.labAim.shiftCC[2], e: labCombo.labAim.printExposureStops } : { m: 0, y: 0, e: 0 }
  const labPaper = !!catalog?.labAim?.papers[selectedPaper?.id ?? paperId]
  const timingDefault = castSelected ? castPreset : labSelected ? labPreset : { m: 0, y: 0 }
  const timingKey = baseCombo ? `${baseCombo.id}|${castSelected ? 'film-cast' : labSelected ? 'lab-aim' : 'neutral'}` : ''
  const timingValue = (timingKey && timingStore[timingKey]) || timingDefault
  const timingM = timingValue.m, timingY = timingValue.y
  // Print exposure (stops) and fade (%) ride on the same per-look store; 0 / 0 keeps the published files.
  const timingControls = { exposure: (timingValue as { e?: number }).e ?? 0, fade: (timingValue as { f?: number }).f ?? 0 }
  const controlsAtZero = neutralControls(timingControls)
  const setTiming = (next: Partial<{ m: number; y: number; e: number; f: number }>) => {
    if (!timingKey) return
    setTimingStore(store => ({ ...store, [timingKey]: { ...((store[timingKey]) || timingDefault), ...next } }))
  }
  const resetTiming = () => setTimingStore(store => { const next = { ...store }; delete next[timingKey]; return next })
  const onCastPreset = castSelected && sameShift({ m: timingM, y: timingY }, castPreset)
  const onNeutral = sameShift({ m: timingM, y: timingY }, { m: 0, y: 0 })
  const onLabPreset = labSelected && sameShift({ m: timingM, y: timingY }, labPreset) && Math.abs(timingControls.exposure - labPreset.e) < 0.005 && timingControls.fade < 0.5
  // On a preset whose look is baked the published, verified files are used; anywhere else (and for
  // the browser-made neutral and lab-aim looks) the sliders bake a cube from the pair's pack.
  const onPublished = (onLabPreset && hasLookFiles(labCombo)) || (controlsAtZero && ((onCastPreset && hasLookFiles(castCombo)) || (!onCastPreset && onNeutral && hasLookFiles(baseCombo))))
  const detailsReady = !catalog || !selectedFilm || isSupplied || catalog.layout !== 'split-v1' || loadedFilms.has(selectedFilm.id)
  const onDefault = labSelected ? onLabPreset : (castSelected ? onCastPreset : onNeutral) && controlsAtZero
  const activeCombo = suppliedLook ? suppliedCombination(suppliedLook, catalog!.suppliedFuji!.cameraId) : onLabPreset ? labCombo : onCastPreset ? castCombo : baseCombo
  /** The look on screen as a link; neutral is the recommended development with every gauge at 0. */
  function currentLink(): LookLink | undefined {
    if (!chosenFilm) return undefined
    if (processMode !== 'negative_print' && processMode !== 'official_print') return { film: chosenFilm.id, ...(processMode === 'negative_digital' ? { dev: 'scan' as const } : {}), strength }
    const zero = onNeutral && controlsAtZero
    const gauges = { m: timingM, y: timingY, e: timingControls.exposure, f: timingControls.fade }
    return { film: chosenFilm.id, paper: chosenPaper?.id, strength,
      ...(labSelected ? { dev: 'lab' as const } : zero && !castLocked ? { dev: 'neutral' as const } : {}),
      ...(!onDefault && !(zero && !labSelected) ? { gauges } : {}) }
  }
  // The address names the linked look only while that look is the one chosen: a reload brings it
  // back, and a colour picked since is never passed on under the old link.
  const shownLink = detailsReady && !hoverFilm && !hoverPaper && !lookLink ? currentLink() : undefined
  const shownHash = shownLink ? lookHash(shownLink) : ''
  useEffect(() => {
    if (!shownHash || !linkSource || !isLookHash(window.location.hash)) return
    const valid = !!readLookHash(window.location.hash, linkSource)
    if (valid && !openedLink.current) openedLink.current = shownHash
    if (!valid || openedLink.current !== shownHash) { openedLink.current = ''; window.history.replaceState(window.history.state, '', '#studio') }
  }, [shownHash, readLink])
  // The first time the studio is seen, its link button glows three times; nothing says so in words.
  // It waits for the button to be in sight, with no window over it.
  const linkReady = !!shownLink && view === 'studio'
  function endLinkPulse() {
    setLinkPulse(false)
    try { window.localStorage.setItem(LINK_SEEN_KEY, '1') } catch { /* glows again next time */ }
  }
  useEffect(() => {
    if (!linkReady || linkPulse) return
    try { if (window.localStorage.getItem(LINK_SEEN_KEY)) return } catch { return }
    let clear = 0
    const timer = window.setInterval(() => {
      const box = linkButton.current?.getBoundingClientRect()
      const inSight = !!box?.width && box.top >= 0 && box.bottom <= window.innerHeight && !document.hidden && !document.querySelector('dialog[open]')
      clear = inSight ? clear + 1 : 0
      if (clear === 4) { window.clearInterval(timer); setLinkPulse(true) }
    }, 250)
    return () => window.clearInterval(timer)
  }, [linkReady, linkPulse])
  async function copyLink() {
    if (!shownLink) return
    endLinkPulse()
    const ok = await copyText(lookUrl(shownLink, isApp(), window.location))
    setToast({ ok, text: ok ? t("링크를 복사했어요.") : t("링크를 복사하지 못했어요.") })
  }
  function choosePrintMethod(method: 'film-cast' | 'lab-aim') { setPrintMethod(method); setNotice('') }
  // Neutral is not a separate look: it is the recommended method with every gauge at 0.
  // The store key is written directly because printMethod changes in the same click.
  const castKey = baseCombo ? `${baseCombo.id}|${castLocked ? 'neutral' : 'film-cast'}` : ''
  function chooseRecommended() { setPrintMethod('film-cast'); setNotice(''); if (castKey) setTimingStore(store => { const next = { ...store }; delete next[castKey]; return next }) }
  function chooseNeutral() { setPrintMethod('film-cast'); setNotice(''); if (castKey) setTimingStore(store => ({ ...store, [castKey]: { m: 0, y: 0, e: 0, f: 0 } })) }
  const builtinSample = catalog?.samples.find(s => s.id === sampleId) || catalog?.samples[0] || null
  const previewCameraId = previewCameraFor(builtinSample, !!activePhoto, exportCameraId)
  const camera = catalog?.cameraAdapters?.models.find(model => model.id === exportCameraId)
  const previewCamera = catalog?.cameraAdapters?.models.find(model => model.id === previewCameraId)
  const stdAsset = selectPreviewStdAsset(activeCombo, previewCameraId)
  const timing = usePrintTiming(catalog, baseCombo, timingM, timingY, previewCameraId, !!activeCombo && activeCombo.processMode === 'negative_print', onPublished, timingControls)
  const blockedReason = previewCameraId === UNSUPPORTED_L10 ? t("DMC-L10은 DC-L10과 다른 카메라라 미리보기를 적용하지 않아요.")
    : activeCombo && detailsReady && !stdAsset && !timing.active ? t("이 카메라용 STD LUT가 아직 없어요.") : undefined
  const thumbPhoto = useThumbPhoto(view === 'studio' && !activePhoto ? builtinSample : null, activePhoto)
  const samplePhoto = useSamplePhoto(view === 'studio' && !activePhoto ? builtinSample : null)
  const photoLook = usePhotoLook(activePhoto || samplePhoto.photo, view === 'studio' && activeCombo?.status === 'ready' && !blockedReason ? (timing.active ? timing.preview : stdAsset) : undefined)
  useEffect(() => {
    const target = previewPanel.current?.querySelector('.preview')
    if (!target || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setPreviewOffscreen(!entry.isIntersecting), { threshold: 0.15 })
    observer.observe(target)
    return () => observer.disconnect()
  }, [view, photoLook.path, catalog])
  const processingError = detailError || timing.error || (!activePhoto ? samplePhoto.error : undefined) || photoLook.error
  const retryPreview = () => { if (detailError) { setDetailError(''); setDetailAttempt(n => n + 1); return } if (!activePhoto && samplePhoto.error) samplePhoto.retry(); else photoLook.retry() }

  useEffect(() => {
    const controller = new AbortController()
    setLoadError('')
    loadCatalogIndex(controller.signal).then(({ catalog: data, local }) => {
      const combinations = data.combinations.filter(c => c.processMode !== 'reference_interpretation')
      const counts = Object.fromEntries(Object.keys(data.counts).map(status => [status, combinations.filter(c => c.status === status).length]))
      if (controller.signal.aborted) return
      localDetails.current = local; detailRequests.current.clear()
      setLoadedFilms(new Set()); setDetailError('')
      const initialCamera = data.cameraAdapters!.models.some(model => model.id === cameraId) ? cameraId : data.cameraAdapters!.defaultCamera
      setCameraId(initialCamera)
      setPaperId(data.films.find(f => f.id === 'kodak_portra_400')?.recommendedPrint || data.papers[0].id)
      const initialSample = sampleForCamera(data.samples, DEFAULT_CAMERA) || data.samples[0]
      setSampleId(initialSample.id)
      setCatalog({ ...data, combinations, counts, referenceStudy: undefined })
    }).catch(e => { if (e.name !== 'AbortError') setLoadError(e instanceof SyntaxError ? '목록을 읽지 못했어요. 새로고침해 주세요.' : e.message) })
    return () => controller.abort()
  }, [attempt])

  // One request per film, shared by the hover prefetch and the choice itself.
  const detailRequests = useRef(new Map<string, Promise<FilmDetail>>())
  function fetchDetail(film: string) {
    let request = detailRequests.current.get(film)
    if (!request) {
      request = loadFilmDetail(film, localDetails.current)
      request.catch(() => detailRequests.current.delete(film))
      detailRequests.current.set(film, request)
    }
    return request
  }
  /** Get a look's LUT ready while the mouse is still on its way to the click. */
  async function prefetch(film: Stock | undefined, paper: string | undefined) {
    if (!catalog || !film || !paper) return
    try {
      const supplied = suppliedLooks.find(look => look.stock.id === film.id)
      if (supplied) {
        const asset = selectPreviewStdAsset(suppliedCombination(supplied, catalog.suppliedFuji!.cameraId), previewCameraId)
        if (asset) prefetchLook(asset)
        return
      }
      let own: Catalog = { ...catalog, combinations: catalog.combinations.filter(combo => combo.film === film.id) }
      if (catalog.layout === 'split-v1' && !loadedFilms.has(film.id)) own = withFilmDetail(own, await fetchDetail(film.id))
      const base = findLook(own.combinations, film, paper, preference)
      const cast = printMethod === 'film-cast' && film.id !== catalog.filmCast?.referenceFilm ? findFilmCast(own.combinations, base) : undefined
      const asset = selectPreviewStdAsset(cast ?? base, previewCameraId)
      if (asset) prefetchLook(asset)
    } catch { /* Only a head start: choosing the look reports any problem. */ }
  }

  // Once the picture is done, get the films on either side ready: they are the likeliest next
  // choice, above all on phones, where nothing announces a tap. About 1 MB each, so not on
  // slow or metered connections.
  const neighbours = useRef<Stock[]>([])
  useEffect(() => {
    if (!photoLook.path || hoverFilm || hoverPaper) return
    const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
    if (network?.saveData || /2g|3g/.test(network?.effectiveType ?? '')) return
    let active = true
    const timer = window.setTimeout(async () => { for (const film of neighbours.current) if (active) await prefetch(film, paperFor(film)) }, 300)
    return () => { active = false; window.clearTimeout(timer) }
  }, [photoLook.path])

  // Load the chosen film's details once (files, print recipes and packs).
  const detailFilm = catalog && selectedFilm && !detailsReady ? selectedFilm.id : ''
  useEffect(() => {
    if (!detailFilm) return
    let active = true
    setDetailError('')
    fetchDetail(detailFilm).then(detail => {
      if (!active) return
      setCatalog(previous => previous && withFilmDetail(previous, detail))
      setLoadedFilms(previous => new Set(previous).add(detailFilm))
    }).catch(e => { if (active) setDetailError(e instanceof SyntaxError ? '목록을 읽지 못했어요. 새로고침해 주세요.' : e.message) })
    return () => { active = false }
  }, [detailFilm, detailAttempt])

  // A photo dropped beside a drop zone would make the browser open it and leave the page.
  useEffect(() => {
    const guard = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files') || (e.target as Element)?.closest?.('input[type=file]')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'none'
    }
    // Dragging a picture of ours carries it as a file: it would stop a zoomed preview from
    // panning and land back on the preview as "my photo".
    const keepImage = (e: DragEvent) => {
      if (e.target instanceof HTMLImageElement && !e.target.closest('[draggable="true"]')) e.preventDefault()
    }
    window.addEventListener('dragover', guard); window.addEventListener('drop', guard); window.addEventListener('dragstart', keepImage)
    return () => { window.removeEventListener('dragover', guard); window.removeEventListener('drop', guard); window.removeEventListener('dragstart', keepImage) }
  }, [])

  useEffect(() => {
    const syncView = () => {
      if (/^#gallery(\/|$)/.test(window.location.hash)) window.history.replaceState(null, '', '#studio')
      setView(viewFromHash())
      if (isLookHash(window.location.hash)) { openedLink.current = ''; setLookLink(window.location.hash) }
    }
    syncView()
    window.addEventListener('hashchange', syncView)
    return () => window.removeEventListener('hashchange', syncView)
  }, [])
  // "Put on camera" from the studio or the recipes covers that screen instead of replacing it, so
  // everything chosen there is still in place on the way back. It is one browser history entry.
  const [put, setPut] = useState<PutInfo | null>(null)
  const lastPut = useRef<PutInfo | null>(null)
  const putScroll = useRef(0)
  function openPut(info: PutInfo) {
    putScroll.current = window.scrollY; lastPut.current = info
    window.history.pushState({ put: true }, ''); setPut(info)
  }
  useEffect(() => {
    const onPop = (e: PopStateEvent) => setPut(e.state?.put ? lastPut.current : null)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const putOpen = !!put
  useLayoutEffect(() => { if (putOpen) { window.scrollTo({ top: 0, behavior: 'instant' }); return () => { const top = putScroll.current; requestAnimationFrame(() => window.scrollTo({ top, behavior: 'instant' })) } } }, [putOpen])
  function navigate(next: View, scrollToTop = true) {
    if (next === 'easy' || next === 'studio') try { window.localStorage.setItem(MODE_KEY, next === 'easy' ? 'easy' : 'pro') } catch { /* no storage */ }
    setView(next); setPut(null)
    window.location.hash = next
    if (scrollToTop) window.scrollTo({ top: 0, behavior: 'instant' })
  }
  // Easy mode: one verified STD (or V-Log) file of the curated look, film looks on the recommended
  // paper and the recommended development, saved under an 8-letter name.
  /** The verified file of an easy-mode look for the camera, and its download name. */
  async function easyFile(lookId: string, cam: string, kind: 'std' | 'vlog') {
    const supplied = suppliedLooks.find(l => l.stock.id === lookId)
    let asset = supplied?.std
    const stock = supplied?.stock || catalog!.films.find(f => f.id === lookId)
    if (!stock) throw new Error(t("이 색을 찾지 못했어요."))
    if (!supplied) {
      const pick = (combos: Combination[]) => { const base = findLook(combos, stock, stock.recommendedPrint || catalog!.papers[0].id, 'negative_print'), cast = findFilmCast(combos, base); return cast && !cast.synth ? cast : base }
      let combo = pick(catalog!.combinations)
      if (!combo?.stdByCamera?.[cam] && catalog!.layout === 'split-v1') {
        // Recommended development (film-cast) when it has published files; Portra 400, the reference film, keeps its neutral look.
        // The film's files are not in yet (split catalog): load them like the studio does.
        const detail = await loadFilmDetail(stock.id, localDetails.current)
        combo = pick(withFilmDetail(catalog!, detail).combinations)
        setCatalog(previous => previous && withFilmDetail(previous, detail))
        setLoadedFilms(previous => new Set(previous).add(stock.id))
      }
      asset = selectDownloadAsset(combo, kind, cam)
    }
    if (!asset) throw new Error(t("이 카메라용 파일이 아직 없어요."))
    return { filename: easyFilename(stock, kind), bytes: await fetchVerifiedAsset(asset) }
  }
  async function easyDownload(lookId: string, cam: string, kind: 'std' | 'vlog') {
    const { filename, bytes } = await easyFile(lookId, cam, kind)
    if (await saveFile(filename, bytes, 'application/octet-stream')) reportDownload(`easy-${lookId.replace(/_/g, '-')}-${cam || 'any'}${kind === 'vlog' ? '-VLOG' : ''}.cube`, 'file')
    return filename
  }
  const easyCube = async (lookId: string, cam: string, kind: 'std' | 'vlog') => new TextDecoder().decode((await easyFile(lookId, cam, kind)).bytes)
  /** The cube of any studio look for RAW developing: films on the chosen (or recommended) paper with
   *  their V-Log file; maker colour sets exist as Standard files only. */
  async function rawLook(lookId: string, paperId: string | null): Promise<RawLook> {
    const supplied = suppliedLooks.find(l => l.stock.id === lookId)
    if (supplied) return { asset: supplied.std, kind: 'std' }
    const stock = catalog!.films.find(f => f.id === lookId)
    if (!stock) throw new Error(t("이 색을 찾지 못했어요."))
    const paper = paperId || stock.recommendedPrint || catalog!.papers[0].id
    const pick = (combos: Combination[]) => { const base = findLook(combos, stock, paper, 'negative_print'), cast = findFilmCast(combos, base); return cast && !cast.synth ? cast : base }
    let combo = pick(catalog!.combinations)
    if (!combo?.files?.vlog && catalog!.layout === 'split-v1') {
      const detail = await fetchDetail(stock.id)
      combo = pick(withFilmDetail(catalog!, detail).combinations)
      setCatalog(previous => previous && withFilmDetail(previous, detail))
      setLoadedFilms(previous => new Set(previous).add(stock.id))
    }
    if (!combo?.files?.vlog) throw new Error(t("다른 색이나 인화지를 골라 주세요"))
    return { asset: combo.files.vlog, kind: 'vlog' }
  }
  function openStudioLook(lookId?: string, cam?: string) {
    if (lookId) {
      const film = catalog?.films.find(f => f.id === lookId)
      setFilmId(lookId); setNotice(''); setFormat('std'); setMode('compare')
      if (film) { if (film.recommendedPrint) setPaperId(film.recommendedPrint); setOwnPaper(false); setNegativeMode('negative_print'); setPrintMethod('film-cast') }
    }
    if (cam) setCameraId(cam)
    navigate('studio')
  }

  // Browser-made LUT: neutral and lab-aim looks, and any adjusted gauge. ZIPs hold both cubes.
  async function downloadTiming(filename: string, cubes: { std: string; vlog: string }, readme: string) {
    setDownloading(true); setNotice('')
    try {
      const data = format === 'zip'
        ? await buildLutZip([{ name: cubes.std, text: await timing.bake('std', exportCameraId) }, { name: cubes.vlog, text: await timing.bake('vlog', exportCameraId) }], readme, await lutLicenseFiles(catalog?.lutLicenses))
        : strengthOn ? blendCube(await timing.bake(format, exportCameraId), strength / 100) : await timing.bake(format, exportCameraId)
      if (await saveFile(filename, data, format === 'zip' ? 'application/zip' : 'application/octet-stream')) { reportDownload(filename, 'made'); return true }
    } catch (e) { setNotice(e instanceof Error ? e.message : '파일을 받지 못했어요. 다시 눌러 주세요.') }
    finally { setDownloading(false) }
    return false
  }

  // Text of the selected STD or V-Log LUT, exactly what the download would save.
  async function cameraCube(): Promise<string> {
    if (format === 'zip') throw new Error('STD 또는 V-Log 형식을 골라 주세요.')
    const text = timing.active ? await timing.bake(format, exportCameraId) : selectedAsset ? new TextDecoder().decode(await fetchVerifiedAsset(selectedAsset)) : ''
    if (!text) throw new Error('STD 또는 V-Log 형식을 골라 주세요.')
    return strengthOn ? blendCube(text, strength / 100) : text
  }

  async function download(asset: Asset, filename: string) {
    setDownloading(true); setNotice('')
    try {
      const verified = await fetchVerifiedAsset(asset)
      const buffer = format === 'zip' && combo.files ? renameZipEntries(verified, {
        [selectStdAsset(combo, exportCameraId)!.name]: downloadFilename(film, combo.paper ? paper : undefined, combo.processMode, 'std', exportCameraId, printVariant(combo)),
        [combo.files.vlog.name]: downloadFilename(film, combo.paper ? paper : undefined, combo.processMode, 'vlog', exportCameraId, printVariant(combo)),
      }) : strengthOn ? new TextEncoder().encode(blendCube(new TextDecoder().decode(verified), strength / 100)).buffer as ArrayBuffer : verified
      if (await saveFile(filename, buffer, asset.name.endsWith('.zip') ? 'application/zip' : 'application/octet-stream')) { reportDownload(filename, 'file'); return true }
    } catch (e) { setNotice(e instanceof Error ? e.message : '파일을 받지 못했어요. 다시 눌러 주세요.') }
    finally { setDownloading(false) }
    return false
  }

  if (!localeReady) return <main className="initial-state" aria-busy="true"><h1>sosang<span className="brand-period">.</span></h1><p role="status">…</p></main>
  if (!catalog) return <main className="initial-state"><h1>sosang<span className="brand-period">.</span></h1><p role="status">{message(loadError) || t("불러오는 중…")}</p>{loadError && <button onClick={() => setAttempt(n => n + 1)}>{t("다시 불러오기")}</button>}</main>
  const film = selectedFilm!
  const paper = selectedPaper!
  const isSlide = film.type === 'positive'
  const isDigital = processMode !== 'negative_print' && processMode !== 'official_print'
  const isNegativeDigital = processMode === 'negative_digital'
  const combo: Combination = activeCombo || { id: `${film.id}__${processMode}`, film: film.id, paper: isDigital ? null : paper.id, processMode, number: 0, status: 'not-generated', reason: t("다른 처리 방식을 골라 주세요.") }
  const castActive = !labSelected
  // Radio state follows the gauge: moving a slider off a preset leaves both unchecked.
  const recommendedChecked = !labSelected && controlsAtZero && (castLocked ? onNeutral : onCastPreset)
  const neutralChecked = !labSelected && !castLocked && controlsAtZero && onNeutral
  const castLabel = t("추천 현상")
  const labLabel = t("제조사 기준 인화")
  // The recommended development is the normal case and is not named.
  const presetLabel = onLabPreset ? labLabel : ''
  // Browser-made neutral / lab-aim looks sitting on their preset read as presets, not adjustments.
  const adjusted = timing.active && !(onLabPreset || (onNeutral && !onCastPreset && controlsAtZero))
  const controlsLabel = [Math.abs(timing.controls.exposure) >= 0.05 ? t("노출 {0}스톱", [formatShift(timing.controls.exposure)]) : '', timing.controls.fade >= 1 ? t("페이드 {0}%", [timing.controls.fade]) : ''].filter(Boolean).join(' · ')
  const timingLabel = adjusted ? [`M ${formatShift(timing.total.m)} · Y ${formatShift(timing.total.y)} CC`, controlsLabel].filter(Boolean).join(' · ') : ''
  const processLabel0 = isSony ? t("소니 크리에이티브 룩 · 인화지 없음") : isRicoh ? t("리코 이미지 컨트롤 · 인화지 없음") : isLeica ? t("라이카 룩 · 인화지 없음") : isSosang ? t("sosang 색감 · 인화지 없음") : isNikonPC ? t("니콘 픽처 컨트롤 · 인화지 없음") : isNikon ? t("니콘 이미징 레시피 · 인화지 없음") : isSupplied ? t("후지 필름 시뮬레이션 · 인화지 없음") : isSlide ? t("인화지 없음 · 슬라이드 직접 스캔") : isNegativeDigital ? t("sosang 디지털 변환 · 실험") : presetLabel ? `${paperLabel(paper)} · ${presetLabel}` : paperLabel(paper)
  const processLabel = timingLabel ? `${processLabel0} · ${timingLabel}` : processLabel0
  // Shown on the paper's own line: the heading keeps its height, so the preview does not move between looks.
  const lookStatus = [labSelected ? labLabel : '', adjusted ? t("인화 조정 · {0}", [timingLabel]) : ''].filter(Boolean).join(' · ')
  const referenceLabel = isNegativeDigital ? t("디지털 변환 기준") : t("직접 엔진")
  const sample = activePhoto?.sample || builtinSample!
  const resultPath = photoLook.path
  if (resultPath) miniFrame.current = resultPath
  const miniSrc = resultPath ?? miniFrame.current
  const publishedAsset = selectDownloadAsset(combo, format, exportCameraId)
  const selectedAsset = timing.active ? undefined : publishedAsset
  // Browser-made files need the pair's pack; published ones their verified asset.
  const canDownload = combo.status === 'ready' && (timing.active ? timing.available && !timing.loading && !timing.error : !!selectedAsset)
  const code = adjusted ? shiftCode(timing.total.m, timing.total.y) : ''
  const nameFor = (kind: 'std' | 'vlog' | 'zip') => {
    const name = downloadFilename(film, combo.paper ? paper : undefined, combo.processMode, kind, camera?.name || exportCameraId, printVariant(combo))
    return !code ? name : kind === 'zip' ? name.replace(/-([A-Za-z0-9]+)\.zip$/, `${code}-$1.zip`) : name.replace(/(VLOG)?\.cube$/, `${code}$1.cube`)
  }
  // Strength is baked into STD cubes only (lutStrength.ts); V-Log and ZIP files stay at 100%.
  const strengthOn = strength < 100 && format === 'std'
  const selectedFilename = strengthOn ? strengthFilename(nameFor(format), strength) : nameFor(format)
  // A hover preview must not reset the name typed for the camera.
  if (!hoverFilm && !hoverPaper) chosenFilename.current = selectedFilename
  const fileKey = [film.id, combo.id, format, isSupplied || format === 'vlog' ? '' : exportCameraId, strengthOn ? strength : 100, timing.active ? timingLabel || presetLabel || 'neutral' : ''].join('|')
  const isSaved = savedFile?.key === fileKey, offerFavourite = isSaved && savedFile.offer && !downloading
  const starredLook = favoriteFilms.ids.has(film.id)
  async function saveLook() {
    const offer = !starredLook
    const done = timing.active ? await downloadTiming(selectedFilename, { std: nameFor('std'), vlog: nameFor('vlog') }, timingReadme()) : selectedAsset ? await download(selectedAsset, selectedFilename) : false
    if (done) { setSavedFile({ key: fileKey, offer, at: Date.now() }); if (!offer) setDownloaded(true) }
    return done
  }
  const timingReadme = () => [`sosang / ${combo.id}${code ? ` / ${timingLabel}` : ''}`, `Camera: ${camera?.name || exportCameraId}`, '',
    `${nameFor('std')}: ${exportCameraId} Standard -> V-Log Alchemy adapter -> print look.`, `${nameFor('vlog')}: Panasonic V-Log / V-Gamut -> sRGB.`,
    'Both are 33 x 33 x 33, full range 0..1. Apply only one creative cube.', '',
    `Made in the browser from the spektrafilm print filter timing data (${catalog.printTiming?.method ?? ''}): M ${timing.total.m.toFixed(1)} / Y ${timing.total.y.toFixed(1)} CC from the database neutral filters, print exposure ${timing.controls.exposure.toFixed(2)} stop, fade ${timing.controls.fade}%.`,
    'spektrafilm by Andrea Volpato, https://github.com/andreavolpato/spektrafilm',
    'SPEKTRAFILM_LICENSE.txt and spektrafilm-LICENSE.txt preserve upstream terms.', 'V-Log Alchemy by shenmintao, Apache-2.0; license included.', ''].join('\n')
  const castIsReference = baseCombo?.film === catalog.filmCast?.referenceFilm
  const castDescription = !castCombo ? t("이 조합은 중립(M·Y 0)으로 인화해요.") : t("Portra 400은 기준 필름이라 중립 현상과 색이 같아요.")
  const stdLabel = isSupplied ? `${t("LUMIX 공통")} · STD` : `${camera?.name || '—'} · STD`
  const previewStdLabel = `${previewCamera?.name || '—'} · STD`
  const selectedQa = selectStdQa(combo, exportCameraId)
  const stdMetric = selectedQa.metric
  const stdWarnings = selectedQa.warnings
  const groupFilms = libraryFilms.filter(f => (f.type === 'supplied') === (libraryGroup === 'maker'))
  const groupBrands = libraryGroup === 'film'
    ? ['모두', ...FILM_BRANDS, ...(groupFilms.some(f => !FILM_BRANDS.includes(f.brand)) ? ['기타'] : [])]
    : ['모두', ...['sosang', 'Fujifilm', 'Nikon', 'Sony', 'Ricoh', 'Leica'].filter(b => groupFilms.some(f => f.brand === b))]
  function chooseGroup(next: 'film' | 'maker') { leaveSearch(); setLookFilter('all'); setLibraryGroup(next); setBrand(next === 'maker' ? DIGITAL_BRAND : '모두') }
  const inOrder = (list: Stock[]) => favoritesFirst([...list]
    .sort((a, b) => (a.id === 'kodak_portra_400' ? -1 : b.id === 'kodak_portra_400' ? 1
      : Number(a.type === 'supplied') - Number(b.type === 'supplied') || a.brand.localeCompare(b.brand) || Number(b.use === 'nikon_picture_control') - Number(a.use === 'nikon_picture_control') || (a.brand === 'Sony' && b.brand === 'Sony' ? sonyLooks.findIndex(l => l.stock.id === a.id) - sonyLooks.findIndex(l => l.stock.id === b.id) : a.brand === 'Ricoh' && b.brand === 'Ricoh' ? ricohLooks.findIndex(l => l.stock.id === a.id) - ricohLooks.findIndex(l => l.stock.id === b.id) : a.brand === 'Leica' && b.brand === 'Leica' ? leicaLooks.findIndex(l => l.stock.id === a.id) - leicaLooks.findIndex(l => l.stock.id === b.id) : a.brand === 'sosang' && b.brand === 'sosang' ? Number(RECOMMENDED_LOOKS.includes(b.id)) - Number(RECOMMENDED_LOOKS.includes(a.id)) || sosangLooks.findIndex(l => l.stock.id === a.id) - sosangLooks.findIndex(l => l.stock.id === b.id) : a.name.localeCompare(b.name)))), f => favoriteFilms.ids.has(f.id))
  const papers = favoritesFirst(catalog.papers, p => favoritePapers.ids.has(p.id))
  const starLabel = (on: boolean, name: string) => on ? t("{0} 즐겨찾기 해제", [name]) : t("{0} 즐겨찾기에 추가", [name])
  const formatName = format === 'vlog' ? 'V-Log' : format === 'std' ? stdLabel : `${camera?.name || '—'} STD + V-Log`
  function chooseCamera(id: string) {
    setCameraId(id); setNotice('')
    try { window.localStorage.setItem(CAMERA_STORAGE_KEY, id) } catch { /* Keep selection without storage. */ }
  }
  function chooseSample(id: string) { setSampleId(id); setNotice('') }
  function hoverPreview(e: React.PointerEvent, next: string, chosen: string | undefined, shown: string, show: (id: string) => void, fetchFiles: () => void) {
    const hover = next === chosen ? '' : next
    hoverIntent.over(e, next, () => { if (hover !== shown) show(hover) }, hover ? fetchFiles : undefined)
  }
  const previewFilm = (e: React.PointerEvent, id: string) => hoverPreview(e, id, chosenFilm?.id, hoverFilm, setHoverFilm, () => { const next = libraryFilms.find(f => f.id === id); void prefetch(next, paperFor(next)) })
  const previewPaper = (e: React.PointerEvent, id: string) => { if (!isDigital) hoverPreview(e, id, chosenPaper?.id, hoverPaper, setHoverPaper, () => void prefetch(chosenFilm, id)) }
  const stopHoverTimer = hoverIntent.stop
  function endHoverPreview() { stopHoverTimer(); setHoverFilm(''); setHoverPaper('') }
  function selectPaper(id: string) { endHoverPreview(); setPaperId(id); setOwnPaper(id !== chosenFilm?.recommendedPrint); setNotice('') }
  function selectFilm(id: string) {
    endHoverPreview()
    setFilmId(id); setPaperId(paperFor(libraryFilms.find(f => f.id === id))); setNotice('')
    if (suppliedLooks.some(look => look.stock.id === id)) setFormat('std')
    // Phones show the film list right above the preview: keep the list in view instead of jumping away.
  }

  const viewButtons = <div ref={viewSwitch} className="view-switch segmented"><button title={t("원본 보기")} aria-label={t("원본 보기")} aria-pressed={mode === 'original'} className={mode === 'original' ? 'active' : ''} onClick={() => setMode('original')}>{t("원본")}</button><button title={t("비교 보기")} aria-label={t("비교 보기")} aria-pressed={mode === 'compare'} className={mode === 'compare' ? 'active' : ''} onClick={() => setMode('compare')}><Icon name="compare" size={16}/>{t("비교")}</button><button title={t("적용 결과만 보기")} aria-label={t("적용 결과만 보기")} aria-pressed={mode === 'look'} className={mode === 'look' ? 'active' : ''} onClick={() => setMode('look')}>{t("적용")}</button></div>
  const strengthRow = <div className="strength-row"><label htmlFor="lut-strength">{t("LUT 강도")}</label><input id="lut-strength" type="range" min={0} max={100} step={5} value={strength} onChange={e => { setStrength(Number(e.target.value)); setNotice('') }}/><output htmlFor="lut-strength">{strength}%</output>{strength !== 100 && <button type="button" onClick={() => { setStrength(100); setNotice('') }}>{t("100%로")}</button>}</div>
  const sampleGrid = <div className="sample-grid" role="group" aria-label={t("샘플 사진")}>{phone && <button type="button" className="sample-add" disabled={upload.loading} onClick={() => fileInput.current?.click()}><Icon name="upload" size={16}/><span>{upload.loading ? t("읽는 중…") : t("내 사진")}</span></button>}{phone && upload.photo && <button className={`sample-option ${activePhoto ? 'selected' : ''}`} aria-pressed={!!activePhoto} onClick={() => setSampleId('@upload')}><div><img src={upload.photo.sample.path} alt={t("내 사진 · 원본")}/></div></button>}{catalog.samples.map(s => <button key={s.id} className={`sample-option ${sample.id === s.id ? 'selected' : ''}`} aria-pressed={sample.id === s.id} onClick={() => chooseSample(s.id)}><div><img src={serverUrl(s.thumbnailPath || s.path)} alt="" loading="lazy"/>{sample.id === s.id && <span><Icon name="check" size={12}/></span>}</div><strong>{sampleText(s, 'name', locale)}</strong></button>)}</div>
  // Search looks through every look, whatever filter is on.
  const query = search.trim().toLowerCase()
  const familyRows = (list: Stock[]): LookRow[] => filmFamilies(inOrder(list)).map(family => {
    const current = family.variants.find(v => v.stock.id === chosenFilm?.id)
    const shown = current ?? family.variants.find(v => v.stock.id === familyPick[family.key]) ?? family.variants.find(v => favoriteFilms.ids.has(v.stock.id)) ?? family.variants[0]
    return { key: family.key, family, shown: shown.stock, current: !!current }
  })
  const lookRows = query ? familyRows(libraryFilms.filter(f => `${f.brand} ${BRAND_KO[f.brand] || ''} ${f.name} ${f.label || ''} ${lookName(f)}`.toLowerCase().includes(query)))
    : lookFilter === 'star' ? familyRows(libraryFilms.filter(f => favoriteFilms.ids.has(f.id)))
    : familyRows(groupFilms.filter(f => inBrand(f, brand)))
  const rowIndex = lookRows.findIndex(row => row.current)
  neighbours.current = rowIndex < 0 ? [] : [lookRows[rowIndex + 1], lookRows[rowIndex - 1]].flatMap(row => row ? [row.shown] : [])
  const starOn = !query && lookFilter === 'star'
  const inGroups = !query && lookFilter === 'all'
  const leaveSearch = () => { setSearch(''); setSearchOpen(false) }
  const starFilter = <button type="button" className="look-star" title={t("즐겨찾기")} aria-label={t("즐겨찾기")} aria-pressed={starOn} onClick={() => { leaveSearch(); setLookFilter(starOn ? 'all' : 'star') }}><Icon name="star" size={16} filled={starOn}/></button>
  // Looks of several brands listed together say whose they are; one brand's list does not repeat it.
  const mixedBrands = !inGroups || brand === '모두' || brand === '기타'
  const showAll = () => { setSearch(''); setLookFilter('all'); setBrand('모두') }
  const brandChips = groupBrands.map(b => <button key={b} type="button" aria-pressed={inGroups && brand === b} onClick={() => { leaveSearch(); setLookFilter('all'); setBrand(b) }}>{b === 'Fujifilm' ? 'Fuji' : t(b)}</button>)
  const groupCount = (g: 'film' | 'maker') => libraryFilms.filter(f => (f.type === 'supplied') === (g === 'maker')).length
  const speeds = (row: LookRow) => <div className="look-speeds" role="group" aria-label={t("{0} 감도 선택", [row.family.name])}>{!phone && <span>{row.family.name}</span>}{row.family.variants.map(v => <button key={v.stock.id} type="button" aria-pressed={v.stock.id === chosenFilm?.id} title={shortName(v.stock.name)} aria-label={shortName(v.stock.name)} onClick={() => { setFamilyPick(pick => ({ ...pick, [row.family.key]: v.stock.id })); selectFilm(v.stock.id) }}>{v.iso}{v.shift && <sup>{v.shift}</sup>}</button>)}</div>
  const uploadButton = <button className="upload-button" disabled={upload.loading} onClick={() => fileInput.current?.click()}><Icon name="upload" size={16}/><span>{upload.loading ? t("읽는 중…") : upload.photo ? t("사진 바꾸기") : t("내 사진 열기")}</span></button>
  const library = <aside id="film-library" className={`film-library${phone ? ' strip' : ''}`} ref={filmLibrary} tabIndex={-1} aria-label={t("색 고르기")}>
          {(!phone || searchOpen) && <div className="look-search"><label className="search-field"><Icon name="search" size={16}/><input autoFocus={phone} placeholder={t("색 이름 검색")} aria-label={t("색 이름 검색")} value={search} onChange={e => setSearch(e.target.value)}/>{search && <button aria-label={t("검색 지우기")} onClick={() => setSearch('')}><Icon name="close" size={14}/></button>}</label>{!phone && starFilter}</div>}
          {!phone && <div ref={groupSwitch} className="library-groups segmented" role="group" aria-label={t("색 종류")}>{(['film', 'maker'] as const).map(g => <button key={g} type="button" aria-pressed={inGroups && libraryGroup === g} className={inGroups && libraryGroup === g ? 'active' : undefined} onClick={() => chooseGroup(g)}>{g === 'film' ? t("필름") : t("디지털 색감")}<small>{groupCount(g)}</small></button>)}</div>}
          <div className="look-filters" role="group" aria-label={t("필름 브랜드")}>{phone && <><button type="button" className="strip-search" aria-expanded={searchOpen} aria-label={t("색 이름 검색")} onClick={() => { if (searchOpen) leaveSearch(); else setSearchOpen(true) }}><Icon name={searchOpen ? 'close' : 'search'} size={17}/></button>{(['film', 'maker'] as const).map(g => <button key={g} type="button" aria-pressed={inGroups && libraryGroup === g} onClick={() => chooseGroup(g)}>{g === 'film' ? t("필름") : t("디지털 색감")}</button>)}<i aria-hidden="true"/></>}{brandChips}{phone && starFilter}</div>
          <div className="look-list" key={query ? 'search' : `${lookFilter}|${libraryGroup}|${brand}`} onPointerLeave={endHoverPreview}>{lookRows.length ? lookRows.map(row => {
            const f = row.shown, many = row.family.variants.length > 1
            const starred = favoriteFilms.ids.has(f.id)
            return <div key={row.key} className={`look-card${row.current ? ' selected' : ''}${starred ? ' starred' : ''}`}>
              <button type="button" className="look-pick" aria-pressed={row.current} onClick={() => selectFilm(f.id)} onPointerMove={e => previewFilm(e, f.id)} onPointerLeave={stopHoverTimer}><span className="look-photo"><LookThumb id={f.id} base={thumbPhoto}/></span><span className="look-name">{mixedBrands && <small>{f.brand}</small>}<strong>{lookName(f)}{RECOMMENDED_LOOKS.includes(f.id) && ` ${t("(추천)")}`}</strong></span>{f.experimental && <em className="new-badge" title={t("데이터시트로 만든 초안이에요. 실제 필름과 비교하지 않았어요.")}>NEW</em>}</button>
              <button type="button" className="fav-toggle" aria-pressed={starred} aria-label={starLabel(starred, lookName(f))} title={starLabel(starred, lookName(f))} onClick={() => favoriteFilms.toggle(f.id)}><Icon name="star" size={14} filled={starred}/></button>
              {phone && many && row.current && speeds(row)}
            </div>
          }) : query ? <div className="no-results">{t("검색한 필름이 없어요.")}<button onClick={showAll}>{t("모두 보기")}</button></div> : <div className="no-results">{t("☆을 누른 필름이 여기에 모여요.")}<button onClick={showAll}>{t("모두 보기")}</button></div>}</div>
          {!phone && rowIndex >= 0 && lookRows[rowIndex].family.variants.length > 1 && speeds(lookRows[rowIndex])}
          {/* Digital looks have no paper: no paper row while their list is open, even with a film still chosen. */}
          {!isSupplied && !isDigital && !(inGroups && libraryGroup === 'maker') && <div className="paper-quick">
            <div className="paper-quick-row" onPointerLeave={endHoverPreview} role="radiogroup" aria-label={t("인화지")}>{papers.map(p => <div key={p.id} className={`paper-chip${p.id === chosenPaper?.id ? ' selected' : ''}`}>{favoritePapers.ids.has(p.id) && <span className="paper-chip-star" title={t("즐겨찾기")}><Icon name="star" size={11} filled/></span>}<button type="button" role="radio" aria-checked={p.id === chosenPaper?.id} title={paperLabel(p)} onPointerMove={e => previewPaper(e, p.id)} onPointerLeave={stopHoverTimer} onClick={() => selectPaper(p.id)}>{compactPaperName(p.name)}{p.id === film.recommendedPrint && <i className="paper-chip-pick" title={t("추천")}/>}</button><button type="button" className="paper-chip-info" aria-label={t("{0} 자세히 보기", [compactPaperName(p.name)])} aria-expanded={paperInfo === p.id} onClick={() => setPaperInfo(v => v === p.id ? '' : p.id)}><Icon name="info" size={14}/></button></div>)}</div>
            {(() => { const p = catalog.papers.find(x => x.id === paperInfo); return p && <div className="paper-quick-info" role="note"><strong>{paperLabel(p)}</strong><span>{p.use === 'cine' ? t("영화용 프린트 필름") : t("사진 인화지")} · {p.brand}{p.id === film.recommendedPrint && <em>{t("추천")}</em>}{p.experimental && <em className="new-badge" title={t("데이터시트로 만든 초안이에요. 실제 프린트와 비교하지 않았어요.")}>NEW</em>}</span><button type="button" className="paper-quick-fav" aria-pressed={favoritePapers.ids.has(p.id)} onClick={() => favoritePapers.toggle(p.id)}><Icon name="star" size={13} filled={favoritePapers.ids.has(p.id)}/>{favoritePapers.ids.has(p.id) ? t("즐겨찾기 해제") : t("즐겨찾기에 추가")}</button><button type="button" aria-label={t("닫기")} onClick={() => setPaperInfo('')}>×</button></div> })()}
          </div>}
          <div className="library-foot"><Icon name="film" size={16}/><span className="library-credits"><a href="https://github.com/andreavolpato/spektrafilm" target="_blank" rel="noreferrer">spektrafilm ↗</a>{catalog.nikonRecipes?.repository && <a href={catalog.nikonRecipes.repository} target="_blank" rel="noreferrer">Nikon Recipes · shouryan01 ↗</a>}</span></div>
        </aside>

  const colourTabs: [View, string][] = [...(isMobileApp() ? [] : [['easy', t("쉬운 모드")] as [View, string]]), ['studio', t("스튜디오")], ['recipes', t("후지 레시피")]]
  const sending = view === 'send' || view === 'raw'
  const colourView = view === 'easy' || view === 'studio' || view === 'recipes'
  const menu: [View, string, boolean][] = [[colourView ? view : homeView(), t("색 고르기"), colourView], ['luts', t("LUT 관리"), view === 'luts'], ...(isMobileApp() ? [] : [[sendTab ?? 'send', t("사진 보내기"), sending] as [View, string, boolean]])]

  return <>
    <header className="topbar"><div className="topbar-left"><a className="brand-link" href="#" onClick={event => { event.preventDefault(); navigate(homeView()) }} aria-label={t("sosang 홈")}><span className="brand-word">sosang<span className="brand-period">.</span></span></a>
      <nav className="site-nav" aria-label={t("주요 메뉴")}>{menu.map(([id, label, current]) => <a key={id} href={`#${id}`} aria-current={current ? 'page' : undefined} onClick={event => { event.preventDefault(); navigate(id) }}>{label}</a>)}</nav></div>
      <div className="topbar-right">{!isApp() && <AppPromoButton locale={locale} t={t}/>}<MoreMenu locale={locale} setLocale={setLocale} t={t} contactIcon={<Icon name="mail" size={17}/>} aboutIcon={<Icon name="info" size={17}/>} onContact={openContact} onAbout={() => dialog.current?.showModal()}/></div></header>
    {isApp() && <UpdateBanner t={t}/>}
    {isApp() && <AppClosingNotice t={t}/>}
    <main className={sending && isApp() ? 'courier-main' : undefined}>
      {colourView && <div className="colour-bar"><nav className="colour-tabs" aria-label={t("색 고르는 방법")}>{colourTabs.map(([id, label]) => <a key={id} href={`#${id}`} aria-current={view === id ? 'page' : undefined} onClick={event => { event.preventDefault(); if (view !== id || put) navigate(id) }}>{label}</a>)}</nav>
        {view === 'studio' && !put && !phone && <div className="colour-tools"><LutUsageGuide locale={locale} t={t}/><div className="catalog-stat"><b>{catalog.counts.ready + suppliedLooks.length}</b><span>{t("가지 색 조합")}</span></div></div>}</div>}
      {/* In the app it stays mounted once opened, so the camera list read once serves the next look too. */}
      {(put || (isApp() && lastPut.current)) && <PutScreen info={(put || lastPut.current)!} hidden={!put} locale={locale} t={t} onBack={() => window.history.back()} onSaved={() => { lastPut.current = { ...lastPut.current!, saved: true }; setPut(lastPut.current) }}/>}
      {sendTab && isApp() && <div hidden={!sending}><Suspense><SendView shown={sending} tab={sendTab} onTab={navigate} locale={locale} t={t} catalog={catalog} lookFile={rawLook}/></Suspense></div>}
      <div hidden={putOpen}>
      {view === 'easy' ? <EasyMode catalog={catalog} locale={locale} t={t} download={easyDownload} cube={easyCube} openStudio={openStudioLook} openRecipes={() => navigate('recipes')}/> : view === 'luts' ? (isApp() ? <LutManager locale={locale} t={t}/> : <AppPage page="luts" locale={locale} t={t}/>) : sending ? (isApp() ? null : <AppPage page="send" locale={locale} t={t}/>) : view === 'recipes' ? <RecipeStudio catalog={catalog} locale={locale} t={t} onPut={openPut}/> : <>
      <h1 className="sr-only">{t("스튜디오")}</h1>
      <div className="workspace">
        {!narrow && library}

        <section className={`preview-panel${dragging ? ' dragging' : ''}`} ref={previewPanel} tabIndex={-1} aria-label={t("색 미리보기")} onDragOver={e => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDragging(true) }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false) }} onDrop={e => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); setDragging(false); const file = e.dataTransfer.files[0]; if (file) void upload.upload(file) }}>
          {dragging && <div className="panel-drop" aria-hidden="true"><Icon name="upload" size={28}/><strong>{t("놓으면 바로 미리보기에 적용돼요")}</strong></div>}
          <div className="preview-heading"><div><span className="eyebrow">{isSony ? t("SONY 크리에이티브 룩") : isRicoh ? t("RICOH 이미지 컨트롤") : isLeica ? t("LEICA 룩") : isSosang ? t("sosang 색감") : isNikonPC ? t("NIKON 픽처 컨트롤") : isNikon ? t("NIKON 이미징 레시피") + (film.creator && film.creator !== 'Nikon' ? ` · ${film.creator}` : '') : isSupplied ? t("FUJIFILM 시뮬레이션") : film.brand.toUpperCase()}</span><div className={`film-title-row${lookName(film).length > 17 ? ' long' : ''}`}><h2 title={film.name}>{lookName(film)}</h2>{!phone && <WhiteBalanceGuide locale={locale} t={t}/>}</div><p className="selected-paper">{isDigital ? (isSupplied ? t("STD LUT · 인화지 없음") : isSlide ? t("슬라이드 직접 스캔") : t("디지털 스캔 · 실험")) : `+ ${paperLabel(paper, true)}`}{lookStatus && <span className="look-status" title={lookStatus}>{lookStatus}</span>}</p></div><button ref={linkButton} type="button" className={`look-link${linkCopied ? ' is-done' : ''}${linkPulse ? ' pulse' : ''}`} onAnimationEnd={endLinkPulse} aria-label={t("링크 복사")} title={t("링크 복사")} disabled={!shownLink && !linkCopied} onClick={() => void copyLink()}><Icon name={linkCopied ? 'check' : 'link'} size={17}/></button>{!phone && uploadButton}</div>
                    {!phone && <div className="preview-toolbar"><button className="film-jump" aria-controls="film-library" aria-label={t("색 고르기")} onClick={() => { filmLibrary.current?.focus({ preventScroll: true }); filmLibrary.current?.scrollIntoView({ block: 'start' }) }}>{t("색 고르기")}<Icon name="chevron" size={13}/></button>{(combo.status !== 'ready' || blockedReason) && <span className="preview-status"><i className="muted-dot"/>{t("아직 쓸 수 없어요")}</span>}{viewButtons}</div>}
          <Preview locale={locale} t={t} strength={strength} controls={phone ? viewButtons : undefined} key={sample.id} sample={sample} combo={combo} blockedReason={blockedReason} mode={mode} resultPath={resultPath} processingError={processingError} retry={retryPreview} lookLabel={`${lookName(film)} · ${processLabel} · ${previewStdLabel}`}/>
          {phone && sampleGrid}
          {strengthRow}
          <div className="photo-upload">
            <input ref={fileInput} className="file-input" type="file" accept={PHOTO_ACCEPT} aria-label={t("사진 파일 선택")} onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void upload.upload(file) }}/>
            {upload.photo && <div className="uploaded-photo"><button className={`uploaded-choice ${activePhoto ? 'selected' : ''}`} aria-pressed={!!activePhoto} onClick={() => { setSampleId('@upload') }}><img src={upload.photo.sample.path} alt=""/><span><strong>{upload.photo.sample.name}</strong><small>{upload.photo.originalWidth} × {upload.photo.originalHeight} {t("· 미리보기")} {upload.photo.sample.width} × {upload.photo.sample.height}</small></span>{activePhoto && <Icon name="check" size={15}/>}</button><button className="remove-photo" aria-label={t("내 사진 지우기")} onClick={() => { upload.clear(); if (activePhoto) chooseSample(catalog.samples[0].id) }}><Icon name="close" size={16}/></button></div>}
            <p className="upload-error" role="alert">{message(upload.error)}</p>
            <span className="sr-only" role="status">{upload.loading ? t("사진을 여는 중이에요.") : upload.photo ? t("{0} 사진을 열었어요.", [upload.photo.sample.name]) : ''}</span>
          </div>
          {narrow && library}
          {phone && <div className="phone-help"><LutUsageGuide locale={locale} t={t}/><WhiteBalanceGuide locale={locale} t={t}/></div>}
          {(blockedReason || combo.status !== 'ready') && <div className="preview-caption"><span>{blockedReason ? t("원본만 보여요") : t("다른 색이나 인화지를 골라 주세요")}</span></div>}
          {!phone && <><div className="samples-heading"><span className="section-label">{t("샘플 사진")}</span></div>{sampleGrid}</>}
          <div className="preview-note"><Icon name="info" size={15}/><p>{blockedReason ? t("카메라 입력을 확인하기 전이라 원본만 보여요.") : activePhoto ? t("카메라 STD LUT {0}% 적용 · 최대 2,048px", [strength]) : sample.inputKind === 'synthetic-srgb' ? t("sRGB 테스트 패턴 · S1II STD 기준") : sample.inputKind === 'review-jpeg' ? t("받는 파일과 같은 STD LUT {0}% 적용", [strength]) : t("S1II STD LUT {0}% 적용", [strength])} <button onClick={() => dialog.current?.showModal()}>{t("만든 방법")}</button></p></div>
          {sample.inputKind !== 'review-jpeg' && sample.source && <div className="sample-credit">{sampleText(sample, 'credit', locale)}{sample.source && <a href={sample.source} target="_blank" rel="noreferrer">{t("출처")} <Icon name="external" size={10}/></a>}</div>}
        </section>

        <aside className="recipe-panel" aria-label={t("처리 방식과 받기")}>
          {!isSupplied && <div className="paper-section"><div className="section-label"><span>{t("처리 방식")}</span></div>
            {<fieldset className="process-switch"><legend className="sr-only">{t("처리 방식 선택")}</legend>
              <label className={`process-option ${!isDigital ? 'selected' : ''}`}><input type="radio" name="process-mode" value="negative_print" aria-label={t("인화")} disabled={isSlide} checked={!isDigital} onChange={() => { setNegativeMode('negative_print'); setNotice('') }}/><span>{t("인화")}</span></label>
              <label className={`process-option ${isDigital ? 'selected' : ''}`}><input type="radio" name="process-mode" value="digital_scan" aria-label={t("스캔")} checked={isDigital} onChange={() => { if (!isSlide) setNegativeMode('negative_digital'); setNotice('') }}/><span>{t("스캔")}</span></label>
            </fieldset>}
            {isDigital ? <div className={`direct-scan-note ${isNegativeDigital ? 'experimental-scan' : ''}`} role="status"><Icon name="film" size={22}/><strong>{processLabel}</strong><p>{isSlide ? t("현상한 슬라이드를 그대로 스캔해요. 인화지는 쓰지 않아요.") : t("인화지 없이 네거티브를 양화로 바꾸는 실험 모드예요.")}</p></div> : <p className="section-description">{t("인화지")}</p>}
            {!isSupplied && <fieldset className="paper-fieldset" disabled={isDigital} aria-label={isDigital ? t("인화지 고르기 (스캔에서는 쓰지 않아요)") : t("인화지")}><div className="paper-list" onPointerLeave={endHoverPreview} role="radiogroup" aria-label={t("인화지")}>{papers.map(p => <div className="paper-item" key={p.id}><label className={`paper-option ${!isDigital && p.id === chosenPaper?.id ? 'selected' : ''}`} onPointerMove={e => previewPaper(e, p.id)} onPointerLeave={stopHoverTimer}><input type="radio" name="paper" value={p.id} checked={!isDigital && p.id === chosenPaper?.id} onChange={() => selectPaper(p.id)}/><span className="paper-radio"/><span><strong>{paperLabel(p, true)}</strong><small>{p.use === 'cine' ? t("영화용 프린트 필름") : p.brand} {p.experimental && <em className="new-badge" title={t("데이터시트로 만든 초안이에요. 실제 프린트와 비교하지 않았어요.")}>NEW</em>} {!isDigital && p.id === film.recommendedPrint && <em>{t("추천")}</em>}</small></span></label><button type="button" className={`fav-toggle paper-fav${favoritePapers.ids.has(p.id) ? ' on' : ''}`} aria-pressed={favoritePapers.ids.has(p.id)} aria-label={starLabel(favoritePapers.ids.has(p.id), paperLabel(p))} title={starLabel(favoritePapers.ids.has(p.id), paperLabel(p))} onClick={() => favoritePapers.toggle(p.id)}><Icon name="star" size={14} filled={favoritePapers.ids.has(p.id)}/></button></div>)}</div></fieldset>}
            {!isDigital && <fieldset className="film-cast-switch"><legend className="section-description method-legend"><span>{t("현상")}</span><button type="button" className="method-info-button" aria-label={t("현상 설명")} aria-expanded={methodInfo} onClick={() => setMethodInfo(v => !v)}><Icon name="info" size={15}/></button></legend>{methodInfo && <div className="method-info-layer" role="dialog" aria-label={t("현상 설명")}><button type="button" className="method-info-close" aria-label={t("닫기")} onClick={() => setMethodInfo(false)}>×</button><h4>{t("중립 현상")}</h4><p>{t("18% 회색이 색 없는 회색으로 나오도록 인화 필터를 맞췄어요. 그래서 같은 인화지에서는 필름끼리 색 차이가 작아요.")} {t("색 미세 조정을 모두 0으로 둔 것과 같아요.")}</p><h4>{t("추천 현상")}</h4><p><>{t("현상소가 모든 필름을 같은 필터(Portra 400 기준)로 인화한 것처럼, 필름마다 다른 색을 조금 남겨요. 색의 세기는 비슷하게 맞추고, 방향은 대부분 필름 데이터를 따라요.")}{castCombo?.filmCast && <> {castIsReference ? t("Portra 400은 기준 필름이라 중립 현상과 색이 같아요.") : castCombo.filmCast.directionPolicy === 'editorial-hue' ? t("이 필름은 사람들이 기억하는 느낌에 맞춰 {0} 쪽으로 정했어요.", [t(castDirection(castCombo.filmCast.grayHue))]) : t("이 조합은 {0} 쪽이에요.", [t(castDirection(castCombo.filmCast.grayHue))])}</>}</></p>{labPaper && <><h4>{labLabel}</h4><p>{t("인화지 데이터시트의 현상소 기준(18% 회색 카드가 농도 1.0의 회색)에 인화 노출과 M·Y 필터를 맞췄어요. 중립 현상보다 어둡고 진하고, 밝은 부분에 인화지 색이 더 남아요.")}{labCombo?.labAim && <> {t("이 조합은 인화 노출 {0}스톱, M {1} · Y {2} CC예요.", [formatShift(labCombo.labAim.printExposureStops), formatShift(labCombo.labAim.shiftCC[1]), formatShift(labCombo.labAim.shiftCC[2])])}</>}</p></>}<h4>{t("슬라이더 원리")}</h4><p>{t("슬라이더 값은 중립 현상에서 인화 필터를 얼마나 옮겼는지(Kodak CC)예요. 필터를 더하면(+) 그 색이 빠져요. ±{0} CC까지 바꿀 수 있어요.", [timing.span])}</p></div>}
              <div className="cast-options">
                <label className={`cast-option ${recommendedChecked ? 'selected' : ''}`}><input type="radio" name="film-cast" value="film-cast" aria-label={castLabel} checked={recommendedChecked} onChange={chooseRecommended}/><strong>{t("추천")}</strong></label>
                <label className={`cast-option ${neutralChecked ? 'selected' : ''} ${castLocked ? 'unavailable' : ''}`}><input type="radio" name="film-cast" value="neutral" aria-label={t("중립 현상")} disabled={castLocked} checked={neutralChecked} onChange={chooseNeutral}/><strong>{t("중립")}</strong></label>
                {labPaper && <label className={`cast-option ${labSelected ? 'selected' : ''} ${!labCombo ? 'unavailable' : ''}`}><input type="radio" name="film-cast" value="lab-aim" aria-label={labLabel} disabled={!labCombo} checked={labSelected} onChange={() => choosePrintMethod('lab-aim')}/><strong>{t("제조사 기준")}</strong></label>}
              </div>
              <p className="cast-note">{labSelected ? t("데이터시트 기준 · 더 어둡고 진함 · 실험") : castLocked ? castDescription : neutralChecked ? t("색 미세 조정을 모두 0으로 둬요.") : recommendedChecked ? t("필름마다 다른 색감을 조금 살려요.") : t("미세 조정한 값으로 인화해요.")}{labPaper && !labCombo ? ' ' + t("이 조합에는 제조사 기준 LUT가 없어요.") : ''}</p>
            </fieldset>}
            {!isDigital && timing.available && <fieldset className="timing-panel"><legend className="section-description">{t("색 미세 조정 · 실험")}</legend>
              {(['M', 'Y'] as const).map(channel => { const value = channel === 'M' ? timingM : timingY, set = (v: number) => setTiming(channel === 'M' ? { m: v } : { y: v })
                return <label className="timing-row" key={channel}><span className={`timing-channel timing-${channel.toLowerCase()}`}>{channel}</span><input type="range" min={-timing.span} max={timing.span} step={0.1} value={value} aria-label={t("{0} 필터 이동 (Kodak CC)", [channel])} onChange={e => { set(Number(e.target.value)); setNotice('') }}/><TimingNumber value={value} min={-timing.span} max={timing.span} step={0.1} signed label={t("{0} 필터 이동 (Kodak CC)", [channel])} onCommit={v => { set(v); setNotice('') }}/></label> })}
              <label className="timing-row"><span className="timing-channel timing-e" title={t("인화 노출")}>E</span><input type="range" min={-EXPOSURE_SPAN} max={EXPOSURE_SPAN} step={0.1} value={timingControls.exposure} aria-label={t("인화 노출 (스톱)")} onChange={e => { setTiming({ e: Number(e.target.value) }); setNotice('') }}/><TimingNumber value={timingControls.exposure} min={-EXPOSURE_SPAN} max={EXPOSURE_SPAN} step={0.1} signed label={t("인화 노출 (스톱)")} onCommit={v => { setTiming({ e: v }); setNotice('') }}/></label>
              <label className="timing-row"><span className="timing-channel timing-f" title={t("페이드 (블랙 올림)")}>F</span><input type="range" min={0} max={100} step={1} value={timingControls.fade} aria-label={t("페이드, 블랙 올림 (%)")} onChange={e => { setTiming({ f: Number(e.target.value) }); setNotice('') }}/><TimingNumber value={timingControls.fade} min={0} max={100} step={1} suffix="%" label={t("페이드, 블랙 올림 (%)")} onCommit={v => { setTiming({ f: v }); setNotice('') }}/></label>
              <div className="timing-actions"><span className="timing-buttons"><button type="button" disabled={onDefault} onClick={() => { resetTiming(); setNotice('') }}>{t("초기화")}</button></span></div>
              <p className="film-cast-note">{t("E: 인화 노출 · F: 페이드(블랙 올림)")} <button type="button" className="note-link" onClick={() => dialog.current?.showModal()}>{t("자세히")}</button></p>
            </fieldset>}
          </div>}
          <div className="export-section">{previewOffscreen && miniSrc && <button type="button" className="mini-preview" onClick={() => previewPanel.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })} aria-label={t("미리보기로 돌아가기")}><img src={miniSrc} alt=""/><span>{t("미리보기")}</span></button>}<div className="section-label"><span>{t("받을 파일")}</span><Icon name="download" size={16}/></div>
            <div className="export-camera-control"><label className="output-label" htmlFor="export-camera">{t("내 카메라")}</label><select id="export-camera" aria-label={t("내 카메라")} value={exportCameraId} disabled={format === 'vlog' || isSupplied} onChange={event => chooseCamera(event.target.value)}>{isSupplied ? <option value={exportCameraId}>{phone ? t("LUMIX 공통") : t("모든 LUMIX 기종 공통")}</option> : catalog.cameraAdapters?.models.map(model => <option key={model.id} value={model.id}>{model.name}{model.cameraUse === 'post-only' ? ' · ' + t("편집용") : ''}</option>)}</select></div>
            {!isSupplied && camera?.cameraUse === 'post-only' && format !== 'vlog' && <p className="reference-export-note">{t("편집 프로그램용 파일이에요. 이 카메라가 LUT를 지원한다는 뜻은 아니에요.")}</p>}
            <label className="output-label" htmlFor="output-format">{t("파일 형식")}</label><select id="output-format" aria-label={t("파일 형식")} value={format} onChange={e => { setFormat(e.target.value as typeof format); setNotice('') }}><option value="std">{phone ? 'STD' : `${stdLabel} (.cube)`}</option>{!isSupplied && <><option value="vlog">{phone ? 'V-Log' : 'V-Log / V-Gamut (.cube)'}</option><option value="zip">{phone ? 'ZIP' : t("카메라별 STD + V-Log (ZIP)")}</option></>}</select>
            {strength < 100 && !(phone && format === 'std') && <p className="reference-export-note">{format === 'std' ? t("받는 파일에도 강도 {0}%가 적용돼요.", [strength]) : t("V-Log·ZIP은 강도 100%로 받아요.")}</p>}
            {offerFavourite
              ? <button type="button" className="download-button is-favourite" aria-pressed={starredLook} onClick={() => { if (Date.now() - savedFile.at > 500) favoriteFilms.toggle(film.id) }}><span className="download-icon" aria-hidden="true"><Icon name="star" size={18} filled={starredLook}/></span><span>{starredLook ? t("즐겨찾기에 담았어요") : t("즐겨찾기에 추가")}</span></button>
              : <button type="button" className={`download-button${downloading ? ' is-busy' : downloaded ? ' is-done' : ''}`} aria-label={t("{0} LUT 받기", [`${processLabel} · ${formatName}`])} title={selectedFilename} disabled={!canDownload || downloading} onClick={() => void saveLook()}><span className="download-icon" aria-hidden="true">{downloading ? <i className="download-spinner"/> : <Icon name={downloaded ? 'check' : 'download'} size={18}/>}</span><span>{downloading ? t("받는 중…") : downloaded ? t("받았어요") : combo.status === 'ready' ? t("LUT 받기") : t("준비 중")}</span></button>}
            {!isMobileApp() && <button type="button" className="put-button" disabled={!canDownload} onClick={() => openPut({ title: lookName(film), filename: selectedFilename, saved: isSaved, image: resultPath, cameraId: isSupplied ? '' : exportCameraId, cameraName: isSupplied || format === 'vlog' ? undefined : camera?.name, postOnly: !isSupplied && camera?.cameraUse === 'post-only', kind: format === 'vlog' ? 'vlog' : 'std', zip: format === 'zip', save: saveLook, cube: cameraCube })}>{t("카메라에 넣기")}</button>}
            <div className={`file-row${isSaved ? ' saved' : ''}`}><code title={selectedFilename}>{isSaved && '✓ '}{selectedFilename}</code>{isSaved ? <button type="button" disabled={downloading} onClick={() => void saveLook()}>{t("다시 받기")}</button> : <span>{selectedAsset ? sizeLabel(selectedAsset.bytes) : canDownload ? t("브라우저에서 만듦") : !detailsReady || timing.loading ? t("불러오는 중…") : combo.status === 'unsupported' ? t("다른 인화지를 골라 주세요.") : t("받을 파일이 없어요.")}</span>}</div>
            <span className="sr-only" role="status">{isSaved ? t("{0} 파일을 받았어요.", [selectedFilename]) : ''}</span>
            <p className="download-notice" role="status" aria-live="polite">{message(notice)}</p>
            {format === 'zip' && <p className="download-tip">{t("LUMIX Lab에는 ZIP을 풀어 .cube를 넣으세요.")}</p>}
            {isMobileApp() ? <>
              <button type="button" className="camera-sheet-open" disabled={!canDownload} onClick={() => cameraSheet.current?.showModal()}><Icon name="camera" size={17}/><span>{t("카메라에 넣기")}</span></button>
              <dialog ref={cameraSheet} className="camera-sheet" aria-label={t("카메라에 넣기")} onClick={e => { if (e.target === e.currentTarget) cameraSheet.current?.close() }}>
                <button type="button" className="camera-sheet-close" aria-label={t("닫기")} onClick={() => cameraSheet.current?.close()}><Icon name="close" size={18}/></button>
                <CameraRegister t={t} filename={chosenFilename.current} format={format} ready={canDownload} getCube={cameraCube}/>
              </dialog>
            </> : null}
            <div className="camera-notice"><button onClick={() => dialog.current?.showModal()}><Icon name="info" size={16}/><span>{t("출처/라이선스")}</span></button></div>
          </div>
        </aside>
      </div>
      <footer className="page-footer"><span>sosang</span><p>{isSony ? t("소니 크리에이티브 룩 · sosang 변환") : isRicoh ? t("리코 이미지 컨트롤 · sosang 변환") : isLeica ? t("라이카 룩 · sosang 변환") : isSosang ? t("sosang 색감") : isNikonPC ? t("니콘 픽처 컨트롤 · sosang 변환") : isNikon ? t("니콘 이미징 레시피 · sosang NP3 변환") : isSupplied ? t("후지 필름 시뮬레이션 · 제공된 STD LUT") : <>spektrafilm / Andrea Volpato · V-Log Alchemy / shenmintao</>}</p><button onClick={() => dialog.current?.showModal()}>{t("출처/라이선스")} <Icon name="external" size={12}/></button></footer>
      </>}
      </div>
    </main>

    <div className="toast-area" role="status">{toast && <div className="toast"><Icon name={toast.ok ? 'check' : 'info'} size={16}/><span>{toast.text}</span></div>}</div>
    <WhatsNew locale={locale} ready={localeReady} t={t}/>
    <ContactDialog open={contactOpen} onClose={() => setContactOpen(false)} locale={locale} t={t}/>
    <dialog ref={dialog} className="details-dialog" onClick={e => { if (e.target === dialog.current) dialog.current?.close() }}>
      <div className="dialog-inner"><div className="dialog-heading"><div><span className="eyebrow">sosang</span><h2>{t("출처/라이선스")}</h2></div><button className="icon-button" onClick={() => dialog.current?.close()} aria-label={t("상세 정보 닫기")}><Icon name="close"/></button></div>
      {isApp() && !isMobileApp() && <UpdateCheck t={t} onFound={() => { dialog.current?.close(); window.scrollTo({ top: 0, behavior: 'smooth' }) }}/>}
      <p className="detail-intro">{lookName(film)} · {processLabel}</p>
      {isSony ? <>
        <h3>{t("소니 크리에이티브 룩 · sosang 변환")}</h3><p>{t("소니 알파 카메라에 들어 있는 크리에이티브 룩을 sosang이 LUMIX Standard용 LUT로 만들었습니다. 같은 RAW 사진을 Imaging Edge에서 ST와 이 룩으로 각각 렌더링해 둘의 차이를 맞춘 근사치이며, 소니 공식 배포본이 아닙니다.")}</p>
        <dl className="details-grid"><dt>{t("크리에이티브 룩")}</dt><dd>{film.name} · {t("기본 설정")}</dd><dt>SHA-256</dt><dd><code>{suppliedLook!.std.sha256}</code></dd></dl>
        {catalog.sonyLooks?.notice && <div className="detail-links"><a href={serverUrl(catalog.sonyLooks.notice)} target="_blank" rel="noreferrer">{t("출처·이용 조건 안내 ↗")}</a></div>}
      </> : isRicoh ? <>
        <h3>{t("리코 이미지 컨트롤 · sosang 변환")}</h3><p>{t("리코 GR IV에 들어 있는 이미지 컨트롤을 sosang이 LUMIX Standard용 LUT로 만들었습니다. Adobe 카메라 프로파일과 공개된 GR IV 색 데이터를 바탕으로, 같은 구도로 찍은 카메라 JPEG와 비교해 맞춘 근사치이며 리코 공식 배포본이 아닙니다.")}</p>
        <dl className="details-grid"><dt>{t("이미지 컨트롤")}</dt><dd>{film.name} · {t("기본 설정")}</dd><dt>SHA-256</dt><dd><code>{suppliedLook!.std.sha256}</code></dd></dl>
        {catalog.ricohLooks?.notice && <div className="detail-links"><a href={serverUrl(catalog.ricohLooks.notice)} target="_blank" rel="noreferrer">{t("출처·이용 조건 안내 ↗")}</a></div>}
      </> : isLeica ? <>
        <h3>{t("라이카 룩 · sosang 변환")}</h3><p>{t("라이카 FOTOS 앱의 Leica Looks 큐브, 라이카 공식 L-Log 영상 LUT, 라이카 공식 예시 사진을 바탕으로 sosang이 LUMIX Standard용 LUT로 만들었습니다. 라이카 공식 예시 사진의 Standard에 씌워 라이카 결과와 비교했으며, 라이카 공식 배포본이 아닙니다.")}</p>
        <dl className="details-grid"><dt>{t("라이카 룩")}</dt><dd>{film.name} · {suppliedLook!.sourceFile}</dd><dt>SHA-256</dt><dd><code>{suppliedLook!.std.sha256}</code></dd></dl>
        {catalog.leicaLooks?.notice && <div className="detail-links"><a href={serverUrl(catalog.leicaLooks.notice)} target="_blank" rel="noreferrer">{t("출처·이용 조건 안내 ↗")}</a></div>}
      </> : isSosang ? <>
        <h3>{t("sosang 색감")}</h3><p>{t("LUMIX 표준에 맞춰 sosang이 만든 색이에요.")}</p>
        <dl className="details-grid"><dt>{t("색감")}</dt><dd>{lookName(film)}</dd><dt>SHA-256</dt><dd><code>{suppliedLook!.std.sha256}</code></dd></dl>
      </> : isNikonPC ? <>
        <h3>{t("니콘 픽처 컨트롤 · sosang 변환")}</h3><p>{t("니콘 카메라에 기본으로 들어 있는 픽처 컨트롤을 sosang이 LUMIX Standard용 LUT로 만들었습니다. NX Studio에서 합성 색 차트를 Standard와 이 픽처 컨트롤로 각각 렌더링해 둘의 차이를 맞춘 근사치이며, 니콘 공식 배포본이 아닙니다.")}</p>
        <dl className="details-grid"><dt>{t("픽처 컨트롤")}</dt><dd>{film.name} · {t("기본 설정")}</dd><dt>SHA-256</dt><dd><code>{suppliedLook!.std.sha256}</code></dd></dl>
      </> : isNikon ? <>
        <h3>{t("니콘 이미징 레시피 · sosang NP3 변환")}</h3><p>{t("Nikon Imaging Cloud에 공개된 레시피(NP3)를 sosang이 LUMIX Standard용 LUT로 바꿨습니다. 니콘 NX Studio 렌더를 기준으로 맞춘 근사치이며, 니콘 공식 배포본이 아닙니다.")}</p>
        <dl className="details-grid"><dt>{t("레시피")}</dt><dd>{film.name}{film.creator && film.creator !== 'Nikon' ? ` · ${film.creator}` : ''}</dd><dt>{t("원본 NP3")}</dt><dd>{suppliedLook!.sourceFile}</dd><dt>SHA-256</dt><dd><code>{suppliedLook!.sourceSha256}</code></dd></dl>
        <h3>Nikon-Recipes · shouryan01</h3><p>{t("원본 NP3 파일은 shouryan01/Nikon-Recipes 저장소에서 가져왔습니다. 이 저장소에는 라이선스가 명시되어 있지 않으며, 레시피의 권리는 니콘과 각 크리에이터에게 있습니다.")}</p>
        <div className="detail-links"><a href={catalog.nikonRecipes?.source} target="_blank" rel="noreferrer">{t("니콘 레시피 목록 ↗")}</a>{catalog.nikonRecipes?.repository && <a href={catalog.nikonRecipes.repository} target="_blank" rel="noreferrer">{t("원본 저장소 ↗")}</a>}{catalog.nikonRecipes?.notice && <a href={serverUrl(catalog.nikonRecipes.notice)} target="_blank" rel="noreferrer">{t("출처·이용 조건 안내 ↗")}</a>}</div>
      </> : isSupplied ? <>
        <h3>{t("후지 필름 시뮬레이션 · 제공된 STD LUT")}</h3><p>{t("ALL_FUJI_LUT 폴더에서 제공된 LUMIX Standard 공통 LUT입니다(S1II 사진으로 맞춤). RGB 데이터는 변경하지 않고 카메라 포토스타일과 기본 입력 범위 헤더만 명시했습니다.")}</p>
        <dl className="details-grid"><dt>{t("원본 LUT")}</dt><dd>{suppliedLook.sourceFile}</dd><dt>SHA-256</dt><dd><code>{suppliedLook.sourceSha256}</code></dd></dl>
        <p>{t("이 파일들은 사용자 제공 LUT이며 FUJIFILM 공식 원본 배포본으로 표시하지 않습니다. 별도 저작자·이용허락 정보는 제공되지 않았습니다.")}</p>
        <div className="detail-links"><a href={serverUrl(catalog.suppliedFuji?.provenance.path)} target="_blank" rel="noreferrer">{t("파일 출처 · 해시 ↗")}</a><a href={serverUrl(catalog.suppliedFuji?.notice.path)} target="_blank" rel="noreferrer">{t("이용 안내 ↗")}</a></div>
      </> : <>
        <h3>spektrafilm · Andrea Volpato</h3><p>{t("필름·인화지 프로파일은 spektrafilm에서 파생했습니다. 원본 라이선스와 생성 정보는 LUT 패키지에 포함됩니다.")}</p>
        <h3>V-Log Alchemy · shenmintao</h3><p>{t("선택한 카메라의 Standard → V-Log 변환과 필름·인화지 V-Log LUT를 합성합니다. 내보내는 STD 파일은 선택한 카메라에 맞춰집니다.")}</p><code>{catalog.cameraAdapters?.commit}</code>
        <p>{t("Standard의 클리핑과 색역 압축은 완전히 역변환할 수 없습니다. 잘린 하이라이트와 색은 복원하지 못합니다.")}</p>
        {combo.qa && <details><summary>{t("측정된 보간 오차")}</summary><p>{t("STD 합성 파일과 카메라 변환·V-Log 룩을 순서대로 적용한 결과의 출력 sRGB 오차입니다. 카메라나 실제 필름의 색 일치를 나타내는 점수가 아닙니다.")}</p><table><thead><tr><th>{t("비교")}</th><th>{t("평균")}</th><th>{t("99백분위")}</th><th>{t("최대")}</th></tr></thead><tbody>{[[`V-Log ↔ ${referenceLabel}`,combo.qa.vlogVsDirectEngine.tetrahedral],...(stdMetric ? [[t("STD 합성 ↔ 순차 적용 · 사면체"),stdMetric.tetrahedral],[t("STD 합성 ↔ 순차 적용 · 삼선형"),stdMetric.trilinear]] : [])].map(([name,m]) => { const metric = m as { mean: number; p99: number; max: number }; return <tr key={String(name)}><td>{String(name)}</td><td>{metric.mean.toFixed(5)}</td><td>{metric.p99.toFixed(5)}</td><td>{metric.max.toFixed(5)}</td></tr> })}</tbody></table>{stdWarnings.map(w => <p key={w}>{message(w)}</p>)}</details>}
        <div className="detail-links"><a href="https://github.com/andreavolpato/spektrafilm" target="_blank" rel="noreferrer">spektrafilm ↗</a><a href={catalog.cameraAdapters?.sourceUrl} target="_blank" rel="noreferrer">V-Log Alchemy ↗</a><a href={serverUrl("/licenses/SPEKTRAFILM_LICENSE.txt")} target="_blank" rel="noreferrer">{t("spektrafilm 라이선스 ↗")}</a><a href={serverUrl("/camera-adapters/V-Log-Alchemy-LICENSE.txt")} target="_blank" rel="noreferrer">{t("카메라 변환 라이선스 ↗")}</a>{combo.files?.qa && <a href={serverUrl(combo.files.qa.path)} target="_blank" rel="noreferrer">{t("S1II 기본 QA 보고서 ↗")}</a>}{combo.files?.provenance && <a href={serverUrl(combo.files.provenance.path)} target="_blank" rel="noreferrer">{t("S1II 기본 생성 설정 · 해시 ↗")}</a>}</div>
      </>}
      <h3>{t("LUT 파일")}</h3><p>{t("모든 파일은 33 × 33 × 33 격자이고 출력은 sRGB입니다. STD는 Standard로 찍은 사진·영상에, V-Log는 V-Log / V-Gamut으로 찍은 영상에 씁니다. ZIP에는 카메라별 STD와 V-Log가 함께 들어 있습니다.")}</p>
      <h3>{t("후지 레시피")}</h3><p>{t("추천 레시피는 공개된 레시피의 설정값을 옮긴 근사치입니다.")}</p>
        <h3>{t("사진과 미리보기")}</h3><p>{t("샘플 사진의 권리는 촬영자에게 있습니다. 샘플 미리보기는 S1II STD 기준입니다.")}</p><p>{t("업로드 사진에는 내보내기에서 선택한 카메라의 STD LUT를 적용합니다. 사진은 브라우저 안에서 처리하며 서버에 저장하지 않습니다.")}</p>
      {catalog.sourceCode && <div className="detail-links"><a href={serverUrl(catalog.sourceCode.path)} download>{t("sosang 소스 코드 · GPLv3 ↓")}</a></div>}
      <h3>{t("문의 · 버그 제보")}</h3><p>{t("궁금한 점이나 버그, 바라는 기능이 있으면 알려 주세요.")}</p><div className="detail-links"><button type="button" onClick={openContact}>{t("문의하기 →")}</button></div>
      </div>
    </dialog>
  </>
}

installAppLinkHandler()
if (isApp() && !isMobileApp()) window.setTimeout(() => void loadSendView(), 1500)
if (isMobileApp()) {
  // Draw under the status bar too (the top bar pads itself by the safe area), so the strip above
  // the page is the page's colour, not the web view's white.
  document.documentElement.classList.add('mobile-app')
  document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=device-width, initial-scale=1.0, viewport-fit=cover')
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>)
