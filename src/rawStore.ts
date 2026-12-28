// Where RAW settings are kept: in the app and in a small file next to each photo
// (`crates/photo-courier/src/sidecar.rs`), and the user's own presets.
import { complete, lean, LEAST_CROP, NEW_EDIT, paste, RATIOS, type Edit, type History, type PasteParts } from './rawOutput.ts'
import { DEVELOP_SLIDERS } from './rawDevelop.ts'
import type { RawFoundEdit } from './platform.ts'

type Tree = Record<string, unknown>
const isTree = (value: unknown): value is Tree => !!value && typeof value === 'object' && !Array.isArray(value)
const number = (value: unknown, min: number, max: number, other: number) => typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : other
const text = (value: unknown) => typeof value === 'string' && value.length <= 200 ? value : null
/** Named amounts, as deep as the colour panels nest them. */
function amounts(value: unknown, depth = 3): Tree {
  if (!isTree(value) || !depth) return {}
  return Object.fromEntries(Object.entries(value).slice(0, 40).flatMap(([key, v]): [string, unknown][] => typeof v === 'number' ? [[key, number(v, -360, 360, 0)]] : isTree(v) ? [[key, amounts(v, depth - 1)]] : []))
}

/** Settings read from a file, which may hold anything: only known values within their range. */
export function safeEdit(value: unknown): Edit {
  const from = isTree(value) ? value : {}
  const develop = isTree(from.develop) ? from.develop : {}, effects = isTree(from.effects) ? from.effects : {}, curve = isTree(from.curve) ? from.curve : {}, color = isTree(from.color) ? from.color : {}
  const limits = new Map<string, { min: number; max: number }>(DEVELOP_SLIDERS.map(s => [s.key, s]))
  const points = (list: unknown, straight: [number, number][]) => {
    if (!Array.isArray(list) || list.length < 2 || list.length > 64 || !list.every(p => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'number' && v >= 0 && v <= 1))) return straight
    return list as [number, number][]
  }
  return {
    look: text(from.look), paper: text(from.paper), strength: number(from.strength, 0, 100, 100),
    develop: Object.fromEntries(Object.keys(NEW_EDIT.develop).map(key => { const { min, max } = limits.get(key) ?? { min: 0, max: 100 }; return [key, number(develop[key], min, max, 0)] })) as Edit['develop'],
    level: number(from.level, -45, 45, 0), ratio: RATIOS.find(r => r === from.ratio) ?? '', offset: number(from.offset, -100, 100, 0), size: number(from.size, LEAST_CROP, 100, 100), across: number(from.across, -100, 100, 0),
    rating: Math.round(number(from.rating, 0, 5, 0)), flag: from.flag === 1 || from.flag === -1 ? from.flag : 0, lens: from.lens !== false, dynamic: from.dynamic === true,
    effects: Object.fromEntries(Object.entries(NEW_EDIT.effects).map(([key, plain]) => [key, number(effects[key], 0, 100, plain)])) as Edit['effects'],
    curve: Object.fromEntries(Object.entries(NEW_EDIT.curve).map(([key, plain]) => [key, points(curve[key], plain as [number, number][])])) as Edit['curve'],
    color: { mixer: amounts(color.mixer), grading: amounts(color.grading), calibration: amounts(color.calibration) } as Edit['color'],
  }
}
export const leanOne = (edit: Edit | undefined): Partial<Edit> | null => edit ? lean({ x: edit }).x ?? null : null

/** What the app remembers of a photo besides its settings: which one it is and when they changed. */
export type FileRecord = { id?: string; saved: number }
export type FileRecords = Record<string, FileRecord>

/** Settings of a photo whose path belongs to another photo now (a card that was formatted). */
const STASH = 'id:'

/** The photos to look up by content: those without settings of any kind, and those whose
 *  settings may belong to an earlier photo of that name. */
export function toIdentify(paths: string[], found: RawFoundEdit[], edits: Record<string, unknown>, files: FileRecords): string[] {
  const beside = new Set(found.map(f => f.path))
  return paths.filter(path => files[path] || !beside.has(path) && !edits[path])
}
/** Identities the app has settings for, here or under a former name. */
export const knownIds = (found: RawFoundEdit[], files: FileRecords): string[] =>
  [...new Set([...found.filter(f => !f.newer).map(f => f.id), ...Object.values(files).map(f => f.id ?? '')])].filter(Boolean)

/** Settings to take over when a folder opens, and the files to write for them. `identities`
 *  lacks the photos that could not be read; those count as unchanged. */
export function reconcile(paths: string[], found: RawFoundEdit[], identities: [string, string][], allEdits: Record<string, Edit>, allFiles: FileRecords) {
  const edits = { ...allEdits }, files = { ...allFiles }
  const gained: Record<string, Edit> = {}, records: FileRecords = {}
  const pending: { path: string; replaces: string | null }[] = [], locked = new Set<string>()
  const beside = new Map(found.flatMap(f => f.path ? [[f.path, f] as const] : []))
  const idOf = new Map(identities)
  for (const path of paths) {
    const was = files[path]
    if (!was?.id || !idOf.has(path) || idOf.get(path) === was.id) continue
    // Another photo has this name now. The settings wait for the photo they were made for.
    if (edits[path]) { gained[STASH + was.id] = edits[STASH + was.id] = edits[path]; records[STASH + was.id] = files[STASH + was.id] = was; gained[path] = NEW_EDIT }
    records[path] = { saved: 0 }
    delete edits[path]; delete files[path]
  }
  for (const path of paths) {
    const mine = files[path], id = idOf.get(path), near = beside.get(path)
    if (near?.newer) { locked.add(path); continue }
    // A file left behind by an earlier photo of this name does not count.
    const file = near && near.id && id !== undefined && id !== near.id ? undefined : near
    if (file && (file.saved > (mine?.saved ?? 0) || !edits[path] && file.saved === mine?.saved)) {
      gained[path] = safeEdit(file.edit); records[path] = { id: file.id || undefined, saved: file.saved }
    } else if (edits[path] || file) {
      if (!file || file.saved < (mine?.saved ?? 0)) pending.push({ path, replaces: null })
    } else if (id && !mine) {
      const old = found.filter(f => !f.path && !f.newer && f.id === id).sort((a, b) => b.saved - a.saved)[0]
      const other = Object.entries(files).filter(([p, f]) => f.id === id && edits[p]).sort(([, a], [, b]) => b.saved - a.saved)[0]
      if (!old && !other) continue
      const fromFile = old && old.saved >= (other?.[1].saved ?? 0)
      gained[path] = fromFile ? safeEdit(old.edit) : edits[other[0]]
      records[path] = { id, saved: fromFile ? old.saved : other[1].saved }
      pending.push({ path, replaces: old?.file ?? null })
    }
  }
  return { gained, records, pending, locked }
}

/** Put settings that came from files into every undo step, so undoing never takes them away. */
export function withEdits(h: History, gained: Record<string, Edit>): History {
  if (!Object.keys(gained).length) return h
  const add = (edits: Record<string, Edit>) => ({ ...edits, ...gained })
  return { ...h, past: h.past.map(add), present: add(h.present), future: h.future.map(add) }
}

export type UserPreset = { id: string; name: string; parts: PasteParts; edit: Partial<Edit> }
export const MY_PRESET = 'my:'
const PART_KEYS = ['look', 'strength', 'develop', 'ratio', 'level', 'effects'] as const

/** Only the chosen parts are kept; rating and flag never are. */
export const makePreset = (id: string, name: string, edit: Edit, parts: PasteParts): UserPreset => ({ id, name: name.trim(), parts, edit: leanOne(paste(NEW_EDIT, edit, parts)) ?? {} })
export const applyPreset = (target: Edit, preset: UserPreset): Edit => paste(target, complete(preset.edit), preset.parts)
/** The photo already has what the preset sets. */
export const hasPreset = (edit: Edit, preset: UserPreset) => JSON.stringify(leanOne(applyPreset(edit, preset))) === JSON.stringify(leanOne(edit))

export function readPresets(stored: string | null): UserPreset[] {
  try {
    const list: unknown = JSON.parse(stored || '[]')
    return Array.isArray(list) ? list.flatMap((p: unknown) => {
      const parts = isTree(p) && isTree(p.parts) ? p.parts : null
      if (!isTree(p) || !parts || !text(p.id) || !text(p.name)) return []
      return [{ id: String(p.id), name: String(p.name), parts: Object.fromEntries(PART_KEYS.map(key => [key, parts[key] === true])) as PasteParts, edit: leanOne(safeEdit(p.edit)) ?? {} }]
    }) : []
  } catch { return [] }
}
