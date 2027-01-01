// Per-photo choices of the RAW tab and the geometry of the saved picture. The crop and frame
// numbers match `crates/photo-courier/src/raw.rs` (tests share them).
import { NEUTRAL_DEVELOP, type Develop, type DevelopKey } from './rawDevelop.ts'
import { EFFECT_GROUPS, NO_EFFECTS, type Effects } from './rawEffects.ts'
import { isStraight, NO_CURVE, type Curve } from './rawCurve.ts'
import { NO_COLOR, type Color } from './rawColor.ts'

export type Edit = { look: string | null; paper: string | null; strength: number; develop: Develop; level: number; ratio: Ratio; offset: number
  /** Percent of the largest crop with this ratio, and where a smaller one sits along the side the ratio leaves whole. */
  size: number; across: number; rating: number; flag: -1 | 0 | 1; lens: boolean
  /** Lift the shadows as the camera's i.Dynamic did. Settings from before this existed lack it and stay without. */
  dynamic: boolean; effects: Effects; curve: Curve; color: Color }
export type Ratio = '' | '1:1' | '4:5' | '9:16' | '16:9'
export const RATIOS: readonly Ratio[] = ['', '1:1', '4:5', '9:16', '16:9']
export const LONG_EDGES = [0, 4096, 2048, 1080] as const
export const NEW_EDIT: Edit = { look: null, paper: null, strength: 100, develop: NEUTRAL_DEVELOP, level: 0, ratio: '', offset: 0, size: 100, across: 0, rating: 0, flag: 0, lens: true, dynamic: true, effects: NO_EFFECTS, curve: NO_CURVE, color: NO_COLOR }

/** Stored settings from an earlier version lack the newer values. */
export const complete = (edit: Partial<Edit> | undefined): Edit => ({ ...NEW_EDIT, ...edit, dynamic: edit ? edit.dynamic === true : true, develop: { ...NEUTRAL_DEVELOP, ...edit?.develop }, effects: { ...NO_EFFECTS, ...edit?.effects }, curve: { ...NO_CURVE, ...edit?.curve }, color: { ...NO_COLOR, ...edit?.color } })

/** Only what differs from an untouched photo, for storing; `complete` fills in the rest.
 *  `dynamic` goes along with the others, as missing means off there. */
export function lean(edits: Record<string, Partial<Edit>>): Record<string, Partial<Edit>> {
  const differs = (value: unknown, plain: unknown) => JSON.stringify(value) !== JSON.stringify(plain)
  const out: Record<string, Partial<Edit>> = {}
  for (const [path, edit] of Object.entries(edits)) {
    const kept = Object.entries(edit).filter(([key, value]) => key !== 'dynamic' && differs(value, NEW_EDIT[key as keyof Edit])).map(([key, value]) => {
      const plain = NEW_EDIT[key as keyof Edit]
      return [key, isTree(value) && isTree(plain) ? Object.fromEntries(Object.entries(value).filter(([k, v]) => differs(v, (plain as Tree)[k]))) : value]
    })
    if (kept.length || edit.dynamic === false) out[path] = { ...Object.fromEntries(kept), ...(edit.dynamic === undefined ? {} : { dynamic: edit.dynamic }) }
  }
  return out
}

/** A finished picture (JPG, WebP, HEIF) with nothing set needs no new picture: the file itself is
 *  the result. Only a chosen WebP or HEIF turns the others into one. Lens correction is for RAW files only. */
export function keepsFile(path: string, edit: Edit, format: 'jpg' | 'webp' | 'heif'): boolean {
  if (!(format === 'webp' ? /\.webp$/i : format === 'heif' ? /\.(hif|heic|heif)$/i : /\.(jpe?g|webp|hif|heic|heif)$/i).test(path) || edit.look || edit.level || isCropped(edit)) return false
  const same = (value: unknown, plain: unknown): boolean => isTree(value) && isTree(plain)
    ? Object.keys({ ...plain, ...value }).every(key => same(value[key], plain[key])) : JSON.stringify(value) === JSON.stringify(plain)
  return (['develop', 'effects', 'curve', 'color'] as const).every(key => same(edit[key], NEW_EDIT[key]))
}

/** The adjustments the simple mode shows; the full mode has the rest. */
export const SIMPLE: readonly DevelopKey[] = ['temperature', 'exposure', 'contrast', 'highlights', 'shadows', 'saturation']
const anySet = (value: unknown): boolean => typeof value === 'number' ? value !== 0 : !!value && typeof value === 'object' && Object.values(value).some(anySet)

/** How many settings change the picture without showing in the simple mode. AI noise reduction
 *  has its own switch there. */
export function hiddenCount(edit: Edit): number {
  const { mixer, grading, calibration } = edit.color
  return (Object.keys(NEUTRAL_DEVELOP) as DevelopKey[]).filter(key => (key as string) !== 'denoise' && !SIMPLE.includes(key) && edit.develop[key] !== 0).length
    + (Object.values(edit.curve).every(isStraight) ? 0 : 1)
    + (anySet(mixer) ? 1 : 0)
    // A hue without saturation colours nothing, and neither does the balance.
    + (Object.values(grading).some(zone => typeof zone === 'object' && (zone.saturation || zone.luminance)) ? 1 : 0)
    + (anySet(calibration) ? 1 : 0)
    + EFFECT_GROUPS.filter(group => edit.effects[group.key] > 0 && group.sliders.some(s => edit.effects[s.key] !== NO_EFFECTS[s.key])).length
    + (edit.lens ? 0 : 1)
}
/** The LUT for a photo; its first one starts at `ofCamera`, the strength the camera had it at. */
export const pickLook = (edit: Edit, look: string | null, ofCamera: number | null | undefined): Partial<Edit> =>
  ({ look, paper: null, ...(look ? { strength: firstStrength(edit, ofCamera) } : {}) })
export const firstStrength = (edit: Edit, ofCamera: number | null | undefined) => !edit.look && edit.strength === NEW_EDIT.strength && ofCamera ? ofCamera : edit.strength
export type PasteParts = { look: boolean; strength: boolean; develop: boolean; ratio: boolean; level?: boolean; effects?: boolean }

export function paste(target: Edit, source: Edit, parts: PasteParts): Edit {
  return {
    ...target,
    ...(parts.look ? { look: source.look, paper: source.paper } : {}),
    ...(parts.strength ? { strength: source.strength } : {}),
    ...(parts.develop ? { develop: { ...source.develop }, lens: source.lens, curve: source.curve, color: source.color } : {}),
    ...(parts.ratio ? { ratio: source.ratio, offset: source.offset, size: source.size, across: source.across } : {}),
    ...(parts.level ? { level: source.level } : {}),
    ...(parts.effects ? { effects: { ...source.effects } } : {}),
  }
}

type Tree = Record<string, unknown>
const isTree = (value: unknown): value is Tree => !!value && typeof value === 'object' && !Array.isArray(value)
function merge(target: unknown, from: unknown, to: unknown): unknown {
  if (!isTree(to)) return to
  // A value not stored yet stands for 0.
  const old: Tree = isTree(from) ? from : {}
  const next: Tree = isTree(target) ? { ...target } : {}
  for (const key of new Set([...Object.keys(old), ...Object.keys(to)])) {
    if (JSON.stringify(old[key] ?? 0) !== JSON.stringify(to[key] ?? 0)) next[key] = merge(next[key], old[key], to[key])
  }
  return next
}
/** Auto sync: the change `next` made to the photo with the settings `from`, for another photo.
 *  Only the values that were moved carry over; the rest of that photo stays. */
export function carry(target: Edit, from: Edit, next: Partial<Edit>): Edit {
  return { ...target, ...Object.fromEntries(Object.entries(next).map(([key, to]) => [key, merge(target[key as keyof Edit], from[key as keyof Edit], to)])) }
}

/** A number typed for a gauge, kept to its range and step; null when it is no number. */
export function typedNumber(text: string, min: number, max: number, step: number): number | null {
  const plain = text.replace(/[−–]/g, '-').replace(',', '.').replace(/[°%+\s]/g, '')
  if (!plain || !Number.isFinite(Number(plain))) return null
  return Number(Math.min(max, Math.max(min, Math.round(Number(plain) / step) * step)).toFixed(4)) || 0
}

export const ratioPair = (ratio: string): [number, number] | null => ratio ? ratio.split(':').map(Number) as [number, number] : null

export type Rect = { x: number; y: number; width: number; height: number }
export type Crop = { ratio: string; offset: number; size?: number; across?: number }
/** The smallest crop, in percent of the largest one. */
export const LEAST_CROP = 10
export const isCropped = (crop: Crop) => !!crop.ratio || (crop.size ?? 100) < 100
const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
/** The ratio cuts the left and right; otherwise the top and bottom. */
const cutsSides = (width: number, height: number, ratio: string) => { const pair = ratioPair(ratio); return !!pair && width * pair[1] > height * pair[0] }

/** The kept rectangle of a `width`×`height` picture. `offset` −100…100 slides it along the side
 *  that the ratio cuts, `across` along the other one, where only a smaller crop has room. */
export function cropRect(width: number, height: number, { ratio, offset, size = 100, across = 0 }: Crop): Rect {
  const [a, b] = ratioPair(ratio) ?? [width, height], sides = cutsSides(width, height, ratio), part = within(size, 1, 100) / 100
  let w: number, h: number
  // The side the ratio leaves whole sets the size; the other follows from it.
  if (sides) { h = Math.max(1, Math.round(height * part)); w = Math.min(width, Math.max(1, Math.round(h * a / b))) }
  else { w = Math.max(1, Math.round(width * part)); h = Math.min(height, Math.max(1, Math.round(w * b / a))) }
  const at = (value: number, spare: number) => Math.round(spare * (within(value, -100, 100) + 100) / 200)
  return { x: at(sides ? offset : across, width - w), y: at(sides ? across : offset, height - h), width: w, height: h }
}

/** The settings whose crop is `rect`, which has the ratio already. */
export function cropFrom(width: number, height: number, ratio: string, rect: Rect): Required<Crop> {
  const sides = cutsSides(width, height, ratio)
  const at = (from: number, spare: number) => spare > 0.5 ? within(from / spare * 200 - 100, -100, 100) || 0 : 0
  const x = at(rect.x, width - rect.width), y = at(rect.y, height - rect.height)
  return { ratio, size: within(sides ? rect.height / height * 100 : rect.width / width * 100, 1, 100), offset: sides ? x : y, across: sides ? y : x }
}

/** The crop moved by `dx`, `dy` of the picture's own pixels. */
export function moveCrop(width: number, height: number, crop: Crop, dx: number, dy: number): Pick<Edit, 'offset' | 'across'> {
  const from = cropRect(width, height, crop)
  const { offset, across } = cropFrom(width, height, crop.ratio, { ...from, x: from.x + dx, y: from.y + dy })
  const fine = (value: number) => Math.round(value * 10) / 10 || 0
  return { offset: fine(offset), across: fine(across) }
}

/** The crop after one of its handles was pulled to `dx`, `dy` from where it was. `hx`, `hy` −1, 0
 *  or 1 say which edges the handle is on. The ratio stays, and so does the opposite corner, or for
 *  the handle of one edge the opposite edge and the middle of the others. */
export function pullCrop(width: number, height: number, crop: Crop, hx: number, hy: number, dx: number, dy: number): Pick<Edit, 'offset' | 'across' | 'size'> {
  const from = cropRect(width, height, crop), [a, b] = ratioPair(crop.ratio) ?? [width, height], shape = a / b
  // In widths, along the direction the handle can go.
  const across = hx * dx, down = hy * dy * shape
  const wanted = from.width + (hx && hy ? (Math.abs(across) > Math.abs(down) ? across : down) : across + down)
  const anchor = { x: hx < 0 ? from.x + from.width : hx > 0 ? from.x : from.x + from.width / 2, y: hy < 0 ? from.y + from.height : hy > 0 ? from.y : from.y + from.height / 2 }
  const roomX = hx < 0 ? anchor.x : hx > 0 ? width - anchor.x : 2 * Math.min(anchor.x, width - anchor.x)
  const roomY = hy < 0 ? anchor.y : hy > 0 ? height - anchor.y : 2 * Math.min(anchor.y, height - anchor.y)
  const largest = cropRect(width, height, { ratio: crop.ratio, offset: 0 }).width
  const w = Math.min(roomX, roomY * shape, Math.max(largest * LEAST_CROP / 100, wanted)), h = w / shape
  const next = cropFrom(width, height, crop.ratio, { width: w, height: h, x: hx < 0 ? anchor.x - w : hx > 0 ? anchor.x : anchor.x - w / 2, y: hy < 0 ? anchor.y - h : hy > 0 ? anchor.y : anchor.y - h / 2 })
  const fine = (value: number) => Math.round(value * 10) / 10 || 0
  // Nearly whole is whole.
  return { size: next.size > 99.7 ? 100 : Math.max(LEAST_CROP, fine(next.size)), offset: fine(next.offset), across: fine(next.across) }
}

/** The crop after dragging the picture by `dx`, `dy` of its own pixels: the picture follows the
 *  pointer, so the kept part moves the other way. */
export const dragPicture = (width: number, height: number, crop: Crop, dx: number, dy: number) => moveCrop(width, height, crop, -dx, -dy)

/** Size of the picture inside the frame after cropping and shrinking to `longEdge` (0 = full). */
export function outputSize(width: number, height: number, ratio: string, longEdge: number, size = 100) {
  const crop = cropRect(width, height, { ratio, offset: 0, size })
  const scale = longEdge ? Math.min(1, longEdge / Math.max(crop.width, crop.height)) : 1
  return { width: Math.max(1, Math.round(crop.width * scale)), height: Math.max(1, Math.round(crop.height * scale)) }
}

/** What a picture is saved for: the crop and pixel size of Instagram's feed and stories. */
export const USES = { feed: { ratio: '4:5', width: 1080, height: 1350 }, story: { ratio: '9:16', width: 1080, height: 1920 } } as const
export type Use = '' | keyof typeof USES

/** The photo has a crop ratio of its own that `use` would replace. */
export const ownRatio = (edit: { ratio: Ratio }, use: Use) => !!use && !!edit.ratio && edit.ratio !== USES[use].ratio

/** A frame's four borders, in pixels or as percent of the picture's short side. */
export type Borders = { top: number; bottom: number; left: number; right: number }
export const NO_BORDERS: Borders = { top: 0, bottom: 0, left: 0, right: 0 }
const each = ({ top, bottom, left, right }: Borders, f: (v: number) => number): Borders => ({ top: f(top), bottom: f(bottom), left: f(left), right: f(right) })
const inPercent = (short: number, borders: Borders) => each(borders, v => v / short * 100)
export const inPixels = (short: number, borders: Borders) => each(borders, v => Math.round(short * v / 100))
/** A picture with borders in pixels around it. */
export const withBorders = (picture: { width: number; height: number }, b: Borders) => ({ width: picture.width + b.left + b.right, height: picture.height + b.top + b.bottom })

/** The long side of the picture that, with its frame around it, is `longEdge` long, and the frame
 *  for it. Picture and borders round on their own, so a pixel or two that is left over goes to the
 *  picture and the borders keep their pixels. */
function edgeInside(width: number, height: number, ratio: string, size: number, longEdge: number, frame: Borders): { longEdge: number; frame: Borders } {
  const inner = (edge: number) => outputSize(width, height, ratio, edge, size)
  const total = (edge: number, borders?: Borders) => {
    const picture = inner(edge), whole = withBorders(picture, borders ?? inPixels(Math.min(picture.width, picture.height), frame))
    return Math.max(whole.width, whole.height)
  }
  let edge = longEdge
  while (edge > 64 && total(edge) > longEdge) edge--
  const picture = inner(edge), borders = inPixels(Math.min(picture.width, picture.height), frame)
  const first = edge
  while (edge < longEdge && total(edge + 1, borders) <= longEdge) edge++
  if (edge === first) return { longEdge: edge, frame: each(frame, v => v) }
  const grown = inner(edge)
  return { longEdge: edge, frame: inPercent(Math.min(grown.width, grown.height), borders) }
}

/** Crop and size of one saved photo of `width`×`height`; the photo's settings stay as they are.
 *  With a `use` the picture and its frame together have that size. A photo with another ratio
 *  of its own keeps it, at the same width, unless `all` is set. A returned `frame`
 *  replaces the chosen one: the same borders, for a picture a pixel or two larger. */
export function exportPlan(edit: Crop & { ratio: Ratio }, use: Use, longEdge: number, all: boolean, frame: Borders | null, width: number, height: number): Required<Crop> & { longEdge: number; frame?: Borders } {
  const { ratio: own, offset, size = 100, across = 0 } = edit
  if (!use) return { ratio: own, offset, size, across, longEdge, ...(frame && longEdge ? edgeInside(width, height, own, size, longEdge, frame) : {}) }
  const goal = USES[use]
  if (ownRatio(edit, use) && !all) {
    const crop = cropRect(width, height, edit)
    const inner = goal.width / (1 + ((frame?.left ?? 0) + (frame?.right ?? 0)) / 100 * Math.min(crop.width, crop.height) / crop.width)
    return { ratio: own, offset, size, across, longEdge: Math.round(inner * Math.max(crop.width, crop.height) / crop.width) }
  }
  let ratio: string = goal.ratio, edge: number = goal.height
  if (frame) {
    // The borders are percent of the picture's short side, so look for the side that fits.
    const inside = (short: number) => {
      const { top, bottom, left, right } = inPixels(short, frame)
      return { width: goal.width - left - right, height: goal.height - top - bottom }
    }
    let best = inside(goal.width), off = Infinity
    for (let short = goal.width; short > 0; short--) {
      const size = inside(short), miss = Math.abs(Math.min(size.width, size.height) - short)
      if (miss < off) { best = size; off = miss }
    }
    ratio = `${best.width}:${best.height}`; edge = Math.max(best.width, best.height)
  }
  if (size < 100) {
    // Stay inside the part that was chosen by hand.
    const kept = cropRect(width, height, edit), inner = cropRect(kept.width, kept.height, { ratio, offset: 0 })
    return { ...cropFrom(width, height, ratio, { ...inner, x: kept.x + inner.x, y: kept.y + inner.y }), longEdge: edge }
  }
  const same = !!own && cutsSides(width, height, own) === cutsSides(width, height, ratio)
  return { ratio, offset: same ? offset : 0, size, across, longEdge: edge }
}

/** Undo and redo of every photo's settings. Changes with the same `tag` in quick succession
 *  (one slider drag) are one step; a tag that starts with "drag:" is one step however long
 *  the pointer rests. */
export type History = { past: Record<string, Edit>[]; present: Record<string, Edit>; future: Record<string, Edit>[]; tag: string; at: number }
export const newHistory = (present: Record<string, Edit>): History => ({ past: [], present, future: [], tag: '', at: 0 })
const STEPS = 100

export function record(h: History, present: Record<string, Edit>, tag: string, at: number): History {
  const same = tag !== '' && tag === h.tag && (tag.startsWith('drag:') || at - h.at < 600)
  return { past: same ? h.past : [...h.past, h.present].slice(-STEPS), present, future: [], tag, at }
}
export function undo(h: History): History {
  return h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], tag: '', at: 0 } : h
}
export function redo(h: History): History {
  return h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), tag: '', at: 0 } : h
}

/** The filmstrip selection after a click, as Lightroom and file managers do it. */
export function select(order: string[], selected: ReadonlySet<string>, active: string | null, path: string, keys: { toggle: boolean; range: boolean }): { selected: Set<string>; active: string | null } {
  if (keys.range && active) {
    const [a, b] = [order.indexOf(active), order.indexOf(path)].sort((x, y) => x - y)
    if (a >= 0) return { selected: new Set([...(keys.toggle ? selected : []), ...order.slice(a, b + 1)]), active }
  }
  if (keys.toggle) {
    const next = new Set(selected)
    if (next.has(path) && next.size > 1) {
      next.delete(path)
      return { selected: next, active: path === active ? order.find(p => next.has(p)) ?? null : active }
    }
    next.add(path)
    return { selected: next, active: path }
  }
  return { selected: new Set([path]), active: path }
}

/** A message with {0} photos, or its form for exactly one: "Export 1 photo". */
export const counted = (message: string, count: number) => count === 1 ? message.replace('{0}', '1') : message
