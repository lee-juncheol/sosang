// Differences between the website and the desktop app (Tauri), in one place.
// The website serves data from its own origin; the app bundles only the UI and reads catalog,
// LUTs and photos from the sosang server. Everything here is safe to import from tests and
// workers (no window access at module load).

type TauriInternals = { invoke: (cmd: string, args?: unknown, options?: { headers?: Record<string, string> }) => Promise<unknown> }
type TauriWindow = { __TAURI_INTERNALS__?: TauriInternals }

// Set by vite.app.config.ts for the app build; undefined in the website build and in tests.
declare const __SOSANG_SERVER__: string | undefined
/** Origin that serves catalog, LUTs and photos. Empty on the website (same origin). */
export const SERVER_ORIGIN = (typeof __SOSANG_SERVER__ === 'string' ? __SOSANG_SERVER__ : '').replace(/\/$/, '')

function tauri(): TauriInternals | undefined {
  return typeof globalThis === 'object' ? (globalThis as TauriWindow).__TAURI_INTERNALS__ : undefined
}

/** True inside the app (desktop, or the iPhone/Android build). */
export function isApp(): boolean {
  return !!tauri()
}

/** True inside the iPhone/iPad or Android build of the app. iPadOS reports a Mac user agent,
 *  so a Mac with touch points counts as an iPad. */
export function isMobileApp(): boolean {
  if (!isApp() || typeof navigator !== 'object') return false
  const ua = navigator.userAgent
  return /iPhone|iPad|iPod|Android/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

/** Resolve a site-absolute path ("/luts/...") against the data server. Other URLs pass through. */
export function serverUrl<T extends string | undefined | null>(path: T): T {
  if (!SERVER_ORIGIN || typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return path
  return (SERVER_ORIGIN + path) as T
}

/** In the app, links that would leave the page (new tab, download, other site) open in the
 *  default browser instead; a WebView ignores them otherwise. Call once at startup. */
export function installAppLinkHandler(): void {
  const app = tauri()
  if (!app) return
  document.addEventListener('click', event => {
    const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!link || event.defaultPrevented) return
    const url = new URL(link.href, document.baseURI)
    if (url.origin === location.origin && link.target !== '_blank' && !link.hasAttribute('download')) return
    event.preventDefault()
    if (url.protocol === 'https:') void app.invoke('open_external', { url: url.href })
  })
}

/** Save a file. The website uses a download link; the app shows a save dialog.
 *  Returns false when the user cancelled the dialog. */
export async function saveFile(filename: string, data: BlobPart, type: string): Promise<boolean> {
  const app = tauri()
  if (app) {
    const bytes = new Uint8Array(await new Blob([data]).arrayBuffer())
    const saved = await app.invoke('save_file', bytes, { headers: { 'x-filename': encodeURIComponent(filename) } })
    return saved !== null
  }
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return true
}

/** Count one saved LUT (server/worker.mjs `/api/download`): only its file name, whether it was the
 *  server's file or made in the browser, and website or app. Never affects the download. */
export function reportDownload(lut: string, kind: 'file' | 'made') {
  try {
    void fetch(serverUrl('/api/download'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lut, kind, source: isApp() ? 'app' : 'web' }), keepalive: true }).catch(() => {})
  } catch { /* counting never affects the download */ }
}

// Camera commands (app only). Shapes match src-tauri/src/camera.rs.
export type CameraStatus = { manufacturer: string; model: string; firmware: string; writeSupported: boolean; writeExperimental: boolean }
export type CameraEntry = { index: number; name: string; styleCode: number; inUse: boolean }
/** `locked`: entries whose LUT data another entry uses since LUTs were reordered in the camera's
 *  menu; nothing is written there. `reordered`: such a reorder happened, so moving is refused. */
export type CameraLibrary = { camera: CameraStatus; entries: CameraEntry[]; freeSlots: number[]; selected: number[] | null; locked: number[]; reordered: boolean }
export type CameraDeleteResult = { deleted: { index: number; name: string }[]; backup: string }
export type CameraRegisterResult = { index: number; name: string; backup: string; otherChanges: number }
export type CameraErrorCode = 'no_camera' | 'timeout' | 'session' | 'not_verified' | 'unsupported_model' | 'bad_cube' | 'bad_name' | 'bad_slot' | 'slot_changed' | 'reordered' | 'bad_backup' | 'other_camera' | 'verify_failed' | 'rolled_back' | 'unconfirmed' | 'unknown_layout' | 'unsupported_platform' | 'busy' | 'card_file' | 'card_io' | 'camera_error' | 'update_failed' | 'no_update' | 'internal'
export type CameraProgress = 'reading' | 'writing' | 'verifying' | 'restoring' | 'done'

/** For `no_camera`: what the search saw instead of a LUMIX it could open. */
export type CameraSeen = 'nothing' | 'other' | 'storage'

/** For `unknown_layout`: which check the camera's settings data failed (a fixed word). */
export type LayoutReason = 'short' | 'not_settings' | 'length' | 'no_luts' | 'luts_ambiguous' | 'record_length' | 'no_titles' | 'titles_ambiguous' | 'count' | 'read_only'

/** Failures after which the camera's Library may differ from the list on screen, so the list has to
 *  be read again before the next change. */
const LIST_OUTDATED: readonly CameraErrorCode[] = ['camera_error', 'timeout', 'session', 'unconfirmed', 'slot_changed', 'reordered', 'verify_failed', 'rolled_back']
export const listOutdated = (error: unknown): boolean => error instanceof CameraError && LIST_OUTDATED.includes(error.code)

export class CameraError extends Error {
  readonly code: CameraErrorCode
  readonly seen: CameraSeen | null
  readonly reason: LayoutReason | null
  /** Model of the camera that was open, and where talking to it went wrong (`read-2002`). */
  readonly model: string | null
  readonly step: string | null
  constructor(code: CameraErrorCode, message: string, seen: CameraSeen | null = null, reason: LayoutReason | null = null, model: string | null = null, step: string | null = null) { super(message); this.code = code; this.seen = seen; this.reason = reason; this.model = model; this.step = step }
}

/** The G9II answered the settings read with a general error (0x2002): cable and power are fine,
 *  so checking them does not help. Every G9II seen so far (firmware 2.5 to 2.7) does this. */
export const usbReadRefused = (error: unknown): boolean =>
  error instanceof CameraError && error.code === 'camera_error' && error.model === 'DC-G9M2' && /^read-2002(\.|$)/.test(error.step ?? '')

// Anonymous usage: which body and firmware the app reached and whether each kind of camera
// call worked (server/worker.mjs `/api/usage`). Never the serial, file names or photos; each
// distinct row goes out at most once a day per computer.
export type UsageEvent = 'status' | 'list' | 'register' | 'delete' | 'rearrange' | 'restore' | 'card_list' | 'card_register'
const USAGE_EVENTS: Record<string, UsageEvent> = {
  camera_status: 'status', camera_list_luts: 'list', camera_register_lut: 'register', camera_register_luts: 'register',
  camera_delete_luts: 'delete', camera_rearrange_luts: 'rearrange', camera_restore_backup: 'restore',
  card_list_luts: 'card_list', card_register_luts: 'card_register',
}
const USAGE_SENT_KEY = 'sosang.usage-sent'

export function usageSupport(camera: Pick<CameraStatus, 'writeSupported' | 'writeExperimental'>): 'supported' | 'experimental' | 'unsupported' {
  return camera.writeSupported ? 'supported' : camera.writeExperimental ? 'experimental' : 'unsupported'
}

/** Layout numbers from lumix_lut::layout_shape: digits, a few letters and separators only. */
const SHAPE = /^[0-9a-fhilnpx._-]{1,200}$/
/** Where a camera call failed and with which code (lumix_ptp `Camera::faults`), like `verify-2019.verify-usbm9900`. */
const STEP = /^(read|write|verify|restore)-[0-9a-z]{1,16}(\.(read|write|verify|restore)-[0-9a-z]{1,16}){0,5}$/
/** The report for one camera call, or null for calls that are not reported. */
export function usageReport(cmd: string, result: string, ms: number, camera: CameraStatus | null, version: string, os: string | undefined, seen: CameraSeen | null = null, reason: LayoutReason | null = null, shape: string | null = null, step: string | null = null) {
  const event = USAGE_EVENTS[cmd]
  if (!event) return null
  return { event, model: camera?.model ?? '', firmware: camera?.firmware ?? '', support: camera ? usageSupport(camera) : '', result, ms: Math.round(ms), version, ...(os ? { os } : {}), ...(seen ? { seen } : {}), ...(reason ? { reason } : {}), ...(shape && SHAPE.test(shape) ? { shape } : {}), ...(step && STEP.test(step) ? { step } : {}) }
}

let appVersion: Promise<string> | null = null
async function reportUsage(cmd: string, result: string, ms: number, camera: CameraStatus | null, seen: CameraSeen | null = null, reason: LayoutReason | null = null, shape: string | null = null, step: string | null = null) {
  try {
    appVersion ??= import('@tauri-apps/api/app').then(m => m.getVersion())
    const report = usageReport(cmd, result, ms, camera, await appVersion, typeof navigator === 'object' ? osName(navigator.userAgent) : undefined, seen, reason, shape, step)
    if (!report) return
    const today = new Date().toISOString().slice(0, 10)
    const key = [report.event, report.model, report.firmware, report.support, report.result, report.seen ?? '', report.reason ?? '', report.shape ?? '', report.step ?? '', report.version].join('|')
    let sent: Record<string, string> = {}
    try { sent = JSON.parse(localStorage.getItem(USAGE_SENT_KEY) || '{}') } catch { /* start over */ }
    if (sent[key] === today) return
    for (const [k, day] of Object.entries(sent)) if (day !== today) delete sent[k]
    sent[key] = today
    try { localStorage.setItem(USAGE_SENT_KEY, JSON.stringify(sent)) } catch { /* sends again next time */ }
    await fetch(serverUrl('/api/usage'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report), keepalive: true })
  } catch { /* usage reports never affect the app */ }
}

async function cameraCall<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const app = tauri()
  if (!app) throw new CameraError('unsupported_platform', 'Camera access needs the sosang app')
  const started = performance.now()
  try {
    const value = await app.invoke(cmd, args) as T
    const camera = cmd === 'camera_status' ? value as CameraStatus : cmd === 'camera_list_luts' ? (value as CameraLibrary).camera
      : cmd === 'card_list_luts' ? cardCamera(value as CardLibrary) : null
    if (camera) remember(camera)
    void reportUsage(cmd, 'ok', performance.now() - started, lastCamera)
    return value
  } catch (e) {
    const err = e as { code?: CameraErrorCode; message?: string; camera?: CameraStatus; seen?: CameraSeen; reason?: LayoutReason; shape?: string; step?: string } | string
    const error = typeof err === 'object' && err && err.code ? new CameraError(err.code, err.message || err.code, err.seen ?? null, err.reason ?? null, err.camera?.model ?? null, err.step ?? null) : new CameraError('internal', String(typeof err === 'object' ? err?.message : err))
    // A call that failed after the camera opened still names the body, so the report does too.
    // One that failed before (no camera found) names none: an earlier camera may be gone.
    const opened = typeof err === 'object' && err?.camera?.model ? err.camera : null
    if (opened) remember(opened)
    if (error.code !== 'busy') void reportUsage(cmd, error.code, performance.now() - started, opened, error.seen, error.reason, typeof err === 'object' && typeof err?.shape === 'string' ? err.shape : null, typeof err === 'object' && typeof err?.step === 'string' ? err.step : null)
    throw error
  }
}

// Model and firmware of the camera last read in this session, for the contact form. The serial
// number is never kept here.
let lastCamera: CameraStatus | null = null
function remember(camera: CameraStatus) { lastCamera = { manufacturer: camera.manufacturer, model: camera.model, firmware: camera.firmware, writeSupported: camera.writeSupported, writeExperimental: camera.writeExperimental } }

export const cameraStatus = () => cameraCall<CameraStatus>('camera_status')
export const cameraListLuts = () => cameraCall<CameraLibrary>('camera_list_luts')

async function withProgress<T>(run: () => Promise<T>, onProgress?: (step: CameraProgress) => void): Promise<T> {
  let unlisten: (() => void) | undefined
  if (onProgress) {
    const { listen } = await import('@tauri-apps/api/event')
    unlisten = await listen<CameraProgress>('camera-progress', event => onProgress(event.payload))
  }
  try {
    return await run()
  } finally {
    unlisten?.()
  }
}

/** Register a .cube text in one Library slot; `onProgress` receives the steps as they happen.
 *  `expected` is what the slot held when the list was read (`null` = empty); the camera
 *  refuses the write if that changed meanwhile. `experimental` = the user agreed to write to a
 *  body that is not verified (`writeExperimental`). */
export function cameraRegister(cube: string, slot: number, name: string, overwrite: boolean, expected: string | null, experimental: boolean, onProgress?: (step: CameraProgress) => void): Promise<CameraRegisterResult> {
  return withProgress(() => cameraCall<CameraRegisterResult>('camera_register_lut', { cube, slot, name, overwrite, expected, experimental }), onProgress)
}

export type CameraRegisterManyResult = { registered: { index: number; name: string }[]; backup: string; otherChanges: number }

/** Register several .cube texts in one write. Every file and slot is checked first; if one is
 *  refused, nothing is written. */
export function cameraRegisterMany(items: { cube: string; slot: number; name: string; expected: string | null }[], overwrite: boolean, experimental: boolean, onProgress?: (step: CameraProgress) => void): Promise<CameraRegisterManyResult> {
  return withProgress(() => cameraCall<CameraRegisterManyResult>('camera_register_luts', { items, overwrite, experimental }), onProgress)
}

/** Empty one or more Library slots in one write. The entry selected in the camera is refused,
 *  and if any slot is refused nothing changes. */
export function cameraDelete(slots: number[], names: string[], experimental: boolean, onProgress?: (step: CameraProgress) => void): Promise<CameraDeleteResult> {
  return withProgress(() => cameraCall<CameraDeleteResult>('camera_delete_luts', { slots, names, experimental }), onProgress)
}

export type CameraRearrangeResult = { moved: { index: number; name: string | null }[]; backup: string }

/** Move LUTs between slots in one write. `order[k]` is the slot whose LUT ends up in slot k
 *  (`null` = empty); `names` is every slot as last read (`null` = empty), so nothing is written
 *  if the camera changed meanwhile. Built-in slots and LUTs selected on the camera stay put. */
export function cameraRearrange(order: (number | null)[], names: (string | null)[], experimental: boolean, onProgress?: (step: CameraProgress) => void): Promise<CameraRearrangeResult> {
  return withProgress(() => cameraCall<CameraRearrangeResult>('camera_rearrange_luts', { order, names, experimental }), onProgress)
}

// Camera settings files on a memory card (bodies without USB tether, e.g. L10). Shapes match
// src-tauri/src/card.rs.
export type CardFile = { path: string; volume: string; file: string; model: string; used: number; modified: number; error: CameraErrorCode | null }
export type CardLibrary = { path: string; file: string; model: string; entries: CameraEntry[]; freeSlots: number[] }
function cardCamera(library: CardLibrary): CameraStatus {
  return { manufacturer: 'Panasonic', model: library.model, firmware: '', writeSupported: true, writeExperimental: false }
}
/** Settings files in `AD_LUMIX/CAMSET` on every card the computer shows, newest first. */
export const cardFindSettings = () => cameraCall<CardFile[]>('card_find_settings')
export const cardListLuts = (path: string) => cameraCall<CardLibrary>('card_list_luts', { path })
/** Put LUTs in user entries of a card settings file, overwriting any LUT there (the original
 *  file is backed up first). */
export const cardRegisterLuts = (path: string, items: { cube: string; slot: number; name: string }[]) =>
  cameraCall<{ registered: { index: number; name: string }[]; backup: string }>('card_register_luts', { path, items })

/** A settings backup taken before a change; `action` says which change (English, from Rust). */
export type CameraBackup = { id: string; model: string; firmware: string; created: number; action: string }
export const cameraListBackups = () => cameraCall<CameraBackup[]>('camera_list_backups')
/** Write a backup back to the same camera (serial, model and firmware must match). */
export function cameraRestoreBackup(id: string, onProgress?: (step: CameraProgress) => void): Promise<{ backup: string }> {
  return withProgress(() => cameraCall<{ backup: string }>('camera_restore_backup', { id }), onProgress)
}

// App updates (app only). Shapes match src-tauri/src/update.rs.
/** `requiresOs`: this Mac's macOS is too old for it; the version it needs. */
export type AppUpdate = { version: string; currentVersion: string; notes: string | null; requiresOs: string | null }
export type AppUpdateProgress = { downloaded: number; total: number | null }
/** Newer version announced by the update server, or null when up to date. */
/** Version of the installed desktop app (Tauri). */
export const installedAppVersion = (): Promise<string> => import('@tauri-apps/api/app').then(m => m.getVersion())
export const appCheckUpdate = () => cameraCall<AppUpdate | null>('app_check_update')
/** Download, verify and install the update, then restart the app (does not return on success). */
export async function appInstallUpdate(onProgress?: (p: AppUpdateProgress) => void): Promise<void> {
  let unlisten: (() => void) | undefined
  if (onProgress) {
    const { listen } = await import('@tauri-apps/api/event')
    unlisten = await listen<AppUpdateProgress>('update-progress', event => onProgress(event.payload))
  }
  try {
    await cameraCall<void>('app_install_update')
  } finally {
    unlisten?.()
  }
}

/** Entries 0 (built-in Vlog_709) and 1 (ARRI 709) came with the camera and are never changed. */
export const FIRST_USER_ENTRY = 2
/** Grid size and Photo Style tag of a .cube text, read before sending it to the camera. */
export function cubeSummary(text: string): { size: number | null; style: string | null } {
  const size = text.match(/^\s*LUT_3D_SIZE\s+(\d+)/m)
  const style = text.match(/^\s*#LUMIXPHOTOSTYLE\s+(\S+)/m)
  return { size: size ? Number(size[1]) : null, style: style ? style[1] : null }
}

/** Library names the camera accepts: printable ASCII, at most 95 characters. */
export function cameraLutName(filename: string): string {
  return filename.replace(/[^\x20-\x7e]/g, '_').trim().slice(0, 95)
}

// Photo sending (app only). Shapes match src-tauri/src/courier.rs.
export type CourierPhoto = { path: string; name: string; subfolder: string; modified: number | null }
export type CourierInfo = { make: string | null; model: string | null; lens: string | null; exposure: [number, number] | null; fNumber: number | null; focalLength: number | null; iso: number | null; taken: string | null
  /** i.Dynamic when a RAW photo was taken: 0 off, 1 low, 2 standard, 3 high. */
  dynamic?: number
  /** The camera's LUT, when a RAW photo was taken with one, and its strength in percent. */
  lutName?: string | null
  lutStrength?: number | null }
export type CameraLut = Pick<CourierInfo, 'lutName' | 'lutStrength'>
export type CourierPreview = { width: number; height: number; info: CourierInfo; jpeg: Blob }
export type CourierErrorCode = 'courier_unreadable' | 'courier_unsupported' | 'courier_encode' | 'courier_read' | 'courier_write' | 'unsupported_platform' | 'internal'

export class CourierError extends Error {
  readonly code: CourierErrorCode
  constructor(code: CourierErrorCode, message: string) { super(message); this.code = code }
}

async function courierCall<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const app = tauri()
  if (!app) throw new CourierError('unsupported_platform', 'Photo sending needs the sosang app')
  try {
    return await app.invoke(cmd, args) as T
  } catch (e) {
    const err = e as { code?: CourierErrorCode; message?: string } | string
    if (typeof err === 'object' && err && err.code) throw new CourierError(err.code, err.message || err.code)
    throw new CourierError('internal', String(typeof err === 'object' ? err?.message : err))
  }
}

/** Folder picker; null when cancelled. */
export const courierPickFolder = () => courierCall<string | null>('courier_pick_folder')
/** JPG photos in a folder; `exclude` skips one folder tree (the destination inside the source). */
export const courierList = (folder: string, recursive: boolean, exclude: string | null) => courierCall<CourierPhoto[]>('courier_list', { folder, recursive, exclude })
/** Photos already in the destination folder. */
export const courierListSaved = (folder: string) => courierCall<CourierPhoto[]>('courier_list_saved', { folder })
/** Small upright JPEG for the list. */
export async function courierThumbnail(path: string): Promise<Blob> {
  const bytes = await courierCall<ArrayBuffer>('courier_thumbnail', { path })
  return new Blob([bytes], { type: 'image/jpeg' })
}
/** Upright preview at most `edge` pixels long, with the full upright size and capture details. */
export async function courierPreview(path: string, edge: number): Promise<CourierPreview> {
  const bytes = new Uint8Array(await courierCall<ArrayBuffer>('courier_preview', { path, edge }))
  const length = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true)
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as Omit<CourierPreview, 'jpeg'>
  return { ...header, jpeg: new Blob([bytes.subarray(4 + length)], { type: 'image/jpeg' }) }
}
/** Size (longest side of the picture without its frame) and frame of a sent photo. */
export type CourierFinish = { longEdge: number | null; frame: RawOutput['frame']; caption: Uint8Array | null
  /** Leave the capture details (EXIF) out. */
  strip?: boolean }
/** What a picture is saved as: JPG, HEIF or WebP at this quality. */
export type SavedAs = 'jpg' | 'heif' | 72 | 100
const savedAs = (as: SavedAs) => ({ webp: typeof as === 'number' ? as : null, heif: as === 'heif' })
/** Send one photo; returns the saved path. */
export const courierExport = (source: string, destination: string, level: number, adjust: Partial<Record<string, number>> | null, as: SavedAs, heifToJpeg: boolean, finish?: CourierFinish) =>
  courierCall<string>('courier_export', { source, destination, level, adjust, ...savedAs(as), heifToJpeg, longEdge: finish?.longEdge ?? null, frame: finish?.frame ?? null, caption: finish?.caption ? Array.from(finish.caption) : null, strip: finish?.strip ?? false })

// RAW developing (app only). Shapes match src-tauri/src/courier.rs.
export type RawPreview = { width: number; height: number; fullWidth: number; fullHeight: number; info: CourierInfo; lens: boolean; data: Uint16Array
  /** AI noise reduction can work on this file. */
  denoise: boolean
  /** A finished picture (JPG, HEIF, WebP) and not sensor data. */
  rendered: boolean
  /** `data` and `small` hold `linear / range` in 16 bits. */
  range: number
  /** The brightest neutral the file can hold, in scene light. */
  white: number
  /** The small copy the saved photo takes its glow, clarity and brightness from. */
  small: { data: Uint16Array; width: number; height: number; range: number } }
export const rawList = (folder: string, recursive: boolean) => courierCall<CourierPhoto[]>('raw_list', { folder, recursive })
/** A memory card in the computer; `path` is its folder of photos. */
export type PhotoCard = { name: string; path: string }
export const rawCards = () => courierCall<PhotoCard[]>('raw_cards')
/** A photo to import; `bytes` counts the files that go along with it, `taken` is "YYYY:MM:DD HH:MM:SS". */
export type ImportPhoto = CourierPhoto & { bytes: number; taken: string | null }
export const rawImportList = (folder: string) => courierCall<ImportPhoto[]>('raw_import_list', { folder })
/** A photo that is at the destination already. `missing`: what the source has beside it and the destination does not ("JPG"), `bytes` its size. */
export type ImportKnown = { path: string; missing: string[]; bytes: number }
/** Items are path and folder below the destination. */
export const rawImportKnown = (items: [string, string][], destination: string) => courierCall<ImportKnown[]>('raw_import_known', { items, destination })
/** Copy one photo into the folder `sub` of the destination; `copied` is false when it was there and at most got what was missing beside it. */
export const rawImport = (path: string, destination: string, sub: string) => courierCall<{ path: string; copied: boolean }>('raw_import', { path, destination, sub })
/** Settings files next to the photos; `path` is null when the photo has another name now. */
export type RawFoundEdit = { file: string; path: string | null; id: string; saved: number; newer: boolean; edit: unknown }
export type RawSaveEdit = { path: string; id: string | null; saved: number; edit: unknown; replaces: string | null }
export const rawFindEdits = (folder: string, recursive = true) => courierCall<RawFoundEdit[]>('raw_find_edits', { folder, recursive })
/** Pairs of path and identity; the identity is empty for a photo that is none of `known`. */
export const rawIdentify = (paths: string[], known: string[]) => courierCall<[string, string][]>('raw_identify', { paths, known })
/** Percent of the camera's LUT, for the RAW photos taken with one. */
export const rawLutStrengths = async (paths: string[]) => new Map((await courierCall<[string, string, number][]>('raw_lut_strengths', { paths }).catch(() => []))
  .map(([path, lutName, lutStrength]): [string, CameraLut] => [path, { lutName, lutStrength }]))
/** `edit` null removes the file. On a memory card nothing is written. */
export const rawSaveEdits = (items: RawSaveEdit[]) => courierCall<{ path: string; id: string | null; state: 'written' | 'card' | 'failed' }[]>('raw_save_edits', { items })
export async function rawThumbnail(path: string): Promise<Blob> {
  return new Blob([await courierCall<ArrayBuffer>('raw_thumbnail', { path })], { type: 'image/jpeg' })
}
/** What brings an RW2 to the colours of the camera's own JPG. Only Rust reads it. */
export type RawMatch = { off: boolean; strength: number[]; table: number[] }
/** Capture details of an RW2, without reading all of it; null for other photos. */
export const rawCamera = (path: string) => courierCall<CourierInfo | null>('raw_camera', { path })
/** `standard` is the camera's cube from V-Log to its Standard. */
export const rawMatch = (path: string, standard: ArrayLike<number>) => courierCall<RawMatch>('raw_match', { path, standard: Array.from(standard, v => Math.round(v * 1e5) / 1e5) })
/** Upright scene-linear V-Gamut pixels, three 16-bit values each. */
export async function rawPreview(path: string, edge: number, lens = true, dynamic = true, denoise = 0, own: RawMatch | null = null): Promise<RawPreview> {
  const bytes = new Uint8Array(await courierCall<ArrayBuffer>('raw_preview', { path, edge, lens, dynamic, denoise, own }))
  const length = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true)
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as Omit<RawPreview, 'data' | 'small'> & { smallWidth: number; smallHeight: number }
  const { smallWidth, smallHeight, ...rest } = header, from = 4 + length, middle = from + rest.width * rest.height * 6
  return { ...rest, data: new Uint16Array(bytes.slice(from, middle).buffer), small: { data: new Uint16Array(bytes.slice(middle).buffer), width: smallWidth, height: smallHeight, range: rest.range } }
}
/** Fill the screen with the window and back; the Mac keeps it on the same space. The change takes
 *  the keyboard from the page there, so the page asks for it back. */
export async function windowFullscreen(on: boolean): Promise<void> {
  const [{ getCurrentWindow }, { getCurrentWebview }] = await Promise.all([import('@tauri-apps/api/window'), import('@tauri-apps/api/webview')])
  await getCurrentWindow().setSimpleFullscreen(on)
  await getCurrentWebview().setFocus()
}
/** Show a saved file in Finder or Explorer. */
export const rawReveal = (path: string) => courierCall<null>('raw_reveal', { path })
/** AI noise reduction: whether this build has it and whether the model is downloaded. */
export const rawDenoiseStatus = () => courierCall<{ supported: boolean; installed: boolean }>('raw_denoise_status')
export const rawDenoiseInstall = () => courierCall<null>('raw_denoise_install')
/** Develop at full size and save a JPG, WebP or HEIF; returns the saved path. */
export type RawOutput = { level: number; ratio: [number, number] | null; offset: number; size: number; across: number; longEdge: number | null; frame: { color: number[]; text: number[]; top: number; bottom: number; left: number; right: number } | null; as: SavedAs; lens: boolean; dynamic: boolean; own?: RawMatch; strip: boolean; effects: Record<string, number> }
export const rawExport = (source: string, destination: string, develop: Partial<Record<string, number>>, cube: Float32Array, output: RawOutput, caption: Uint8Array | null) => courierCall<string>('raw_export', { source, destination, develop, cube: Array.from(cube, v => Math.round(v * 1e5) / 1e5), output: { ...output, ...savedAs(output.as) }, caption: caption && Array.from(caption) })

export { levelZoom } from './level.ts'

// Contact form. Shapes match server/worker.mjs (`/api/contact`).
export type ContactContext = { source: 'app' | 'web'; version?: string; os?: string; camera?: string; firmware?: string; locale?: string }
export type ContactErrorCode = 'bad_request' | 'rate_limited' | 'unavailable' | 'network'

export function osName(userAgent: string): string | undefined {
  if (/Windows/i.test(userAgent)) return 'Windows'
  if (/iPhone|iPad/i.test(userAgent)) return 'iOS'
  if (/Android/i.test(userAgent)) return 'Android'
  if (/Mac OS X|Macintosh/i.test(userAgent)) return 'macOS'
  if (/Linux/i.test(userAgent)) return 'Linux'
  return undefined
}

/** What the contact form sends along with a message: app or website, app version, OS, and the
 *  model and firmware of the camera read in this session. */
export async function contactContext(locale: string): Promise<ContactContext> {
  const context: ContactContext = { source: isApp() ? 'app' : 'web', locale }
  const os = typeof navigator === 'object' ? osName(navigator.userAgent) : undefined
  if (os) context.os = os
  if (isApp()) {
    try { context.version = await (await import('@tauri-apps/api/app')).getVersion() } catch { /* sent without it */ }
  }
  if (lastCamera) { context.camera = lastCamera.model; context.firmware = lastCamera.firmware }
  return context
}

export class ContactError extends Error {
  readonly code: ContactErrorCode
  constructor(code: ContactErrorCode) { super(code); this.code = code }
}

/** Send a message to the sosang author. `website` is the hidden field that only bots fill in. */
export async function sendContact(message: string, email: string, context: ContactContext, website = ''): Promise<void> {
  let response: Response
  try {
    response = await fetch(serverUrl('/api/contact'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, email, context, ...(website ? { website } : {}) }),
    })
  } catch {
    throw new ContactError('network')
  }
  if (response.ok) return
  if (response.status === 429) throw new ContactError('rate_limited')
  if (response.status === 400 || response.status === 413) throw new ContactError('bad_request')
  throw new ContactError('unavailable')
}
