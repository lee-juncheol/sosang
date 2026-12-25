// Per-photo choices of the RAW tab and the geometry of the saved picture. The crop and frame
// numbers match `crates/photo-courier/src/raw.rs` (tests share them).
import { NEUTRAL_DEVELOP, type Develop, type DevelopKey } from './rawDevelop.ts'
import { EFFECT_GROUPS, NO_EFFECTS, type Effects } from './rawEffects.ts'
import { isStraight, NO_CURVE, type Curve } from './rawCurve.ts'
import { NO_COLOR, type Color } from './rawColor.ts'

export type Edit = { look: string | null; paper: string | null; strength: number; develop: Develop; level: number; ratio: Ratio; offset: number; rating: number; flag: -1 | 0 | 1; lens: boolean; effects: Effects; curve: Curve; color: Color }
export type Ratio = '' | '1:1' | '4:5' | '9:16' | '16:9'
export const RATIOS: readonly Ratio[] = ['', '1:1', '4:5', '9:16', '16:9']
export const LONG_EDGES = [0, 4096, 2048, 1080] as const
export const NEW_EDIT: Edit = { look: null, paper: null, strength: 100, develop: NEUTRAL_DEVELOP, level: 0, ratio: '', offset: 0, rating: 0, flag: 0, lens: true, effects: NO_EFFECTS, curve: NO_CURVE, color: NO_COLOR }

/** Stored settings from an earlier version lack the newer values. */
export const complete = (edit: Partial<Edit> | undefined): Edit => ({ ...NEW_EDIT, ...edit, develop: { ...NEUTRAL_DEVELOP, ...edit?.develop }, effects: { ...NO_EFFECTS, ...edit?.effects }, curve: { ...NO_CURVE, ...edit?.curve }, color: { ...NO_COLOR, ...edit?.color } })

/** Only what differs from an untouched photo, for storing; `complete` fills in the rest. */
export function lean(edits: Record<string, Partial<Edit>>): Record<string, Partial<Edit>> {
  const differs = (value: unknown, plain: unknown) => JSON.stringify(value) !== JSON.stringify(plain)
  const out: Record<string, Partial<Edit>> = {}
  for (const [path, edit] of Object.entries(edits)) {
    const kept = Object.entries(edit).filter(([key, value]) => differs(value, NEW_EDIT[key as keyof Edit])).map(([key, value]) => {
      const plain = NEW_EDIT[key as keyof Edit]
      return [key, isTree(value) && isTree(plain) ? Object.fromEntries(Object.entries(value).filter(([k, v]) => differs(v, (plain as Tree)[k]))) : value]
    })
    if (kept.length) out[path] = Object.fromEntries(kept)
  }
  return out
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
export type PasteParts = { look: boolean; strength: boolean; develop: boolean; ratio: boolean; level?: boolean; effects?: boolean }

export function paste(target: Edit, source: Edit, parts: PasteParts): Edit {
  return {
    ...target,
    ...(parts.look ? { look: source.look, paper: source.paper } : {}),
    ...(parts.strength ? { strength: source.strength } : {}),
    ...(parts.develop ? { develop: { ...source.develop }, lens: source.lens, curve: source.curve, color: source.color } : {}),
    ...(parts.ratio ? { ratio: source.ratio, offset: source.offset } : {}),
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

/** The kept rectangle of a `width`×`height` picture. `offset` −100…100 slides it along the side
 *  that is cut. */
export function cropRect(width: number, height: number, ratio: string, offset: number) {
  const pair = ratioPair(ratio)
  let w = width, h = height
  if (pair) {
    if (width * pair[1] > height * pair[0]) w = Math.max(1, Math.round(height * pair[0] / pair[1]))
    else h = Math.max(1, Math.round(width * pair[1] / pair[0]))
  }
  const at = (Math.min(100, Math.max(-100, offset)) + 100) / 200
  return { x: Math.round((width - w) * at), y: Math.round((height - h) * at), width: w, height: h }
}

/** The crop position after dragging the picture by `dx`, `dy` of its own pixels from `offset`:
 *  the picture follows the pointer, so the kept part moves the other way. */
export function dragOffset(width: number, height: number, ratio: Ratio, offset: number, dx: number, dy: number): number {
  const crop = cropRect(width, height, ratio, 0)
  const spareX = width - crop.width, spareY = height - crop.height
  const moved = spareX ? dx / spareX : spareY ? dy / spareY : 0
  return Math.min(100, Math.max(-100, Math.round(offset - moved * 200))) || 0
}

/** Size of the picture inside the frame after cropping and shrinking to `longEdge` (0 = full). */
export function outputSize(width: number, height: number, ratio: string, longEdge: number) {
  const crop = cropRect(width, height, ratio, 0)
  const scale = longEdge ? Math.min(1, longEdge / Math.max(crop.width, crop.height)) : 1
  return { width: Math.max(1, Math.round(crop.width * scale)), height: Math.max(1, Math.round(crop.height * scale)) }
}

/** What a picture is saved for: the crop and pixel size of Instagram's feed and stories. */
export const USES = { feed: { ratio: '4:5', width: 1080, height: 1350 }, story: { ratio: '9:16', width: 1080, height: 1920 } } as const
export type Use = '' | keyof typeof USES

/** The photo has a crop ratio of its own that `use` would replace. */
export const ownRatio = (edit: { ratio: Ratio }, use: Use) => !!use && !!edit.ratio && edit.ratio !== USES[use].ratio

/** The long side of the picture that, with its frame around it, is `longEdge` long. */
function edgeInside(width: number, height: number, ratio: string, longEdge: number, frame: { side: number; bottom: number }): number {
  const total = (edge: number) => {
    const inner = outputSize(width, height, ratio, edge), short = Math.min(inner.width, inner.height)
    const side = Math.round(short * frame.side / 100), bottom = Math.round(short * frame.bottom / 100)
    return Math.max(inner.width + side * 2, inner.height + side + bottom)
  }
  let edge = longEdge
  while (edge > 64 && total(edge) > longEdge) edge--
  return edge
}

/** Crop and size of one saved photo of `width`×`height`; the photo's settings stay as they are.
 *  With a `use` the picture and its frame together have that size. A photo with another ratio
 *  of its own keeps it, at the same width, unless `all` is set. */
export function exportPlan(edit: { ratio: Ratio; offset: number }, use: Use, longEdge: number, all: boolean, frame: { side: number; bottom: number } | null, width: number, height: number): { ratio: string; offset: number; longEdge: number } {
  if (!use) return { ratio: edit.ratio, offset: edit.offset, longEdge: frame && longEdge ? edgeInside(width, height, edit.ratio, longEdge, frame) : longEdge }
  const goal = USES[use]
  if (ownRatio(edit, use) && !all) {
    const crop = cropRect(width, height, edit.ratio, 0)
    const inner = goal.width / (1 + 2 * (frame?.side ?? 0) / 100 * Math.min(crop.width, crop.height) / crop.width)
    return { ratio: edit.ratio, offset: edit.offset, longEdge: Math.round(inner * Math.max(crop.width, crop.height) / crop.width) }
  }
  let ratio: string = goal.ratio, edge: number = goal.height
  if (frame) {
    // The borders are percent of the picture's short side, so look for the side that fits.
    const inside = (short: number) => {
      const side = Math.round(short * frame.side / 100), bottom = Math.round(short * frame.bottom / 100)
      return { width: goal.width - side * 2, height: goal.height - side - bottom }
    }
    let best = inside(goal.width), off = Infinity
    for (let short = goal.width; short > 0; short--) {
      const size = inside(short), miss = Math.abs(Math.min(size.width, size.height) - short)
      if (miss < off) { best = size; off = miss }
    }
    ratio = `${best.width}:${best.height}`; edge = Math.max(best.width, best.height)
  }
  const sideways = (r: string) => { const [a, b] = ratioPair(r)!; return width * b > height * a }
  return { ratio, offset: edit.ratio && sideways(edit.ratio) === sideways(ratio) ? edit.offset : 0, longEdge: edge }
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
