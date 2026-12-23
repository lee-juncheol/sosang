import { RECIPE_MODEL, type RecipeSettings } from './model.ts'
import type { RecipeField } from './parse.ts'

export interface RecipeSource { site: string; url?: string; author?: string; name?: string }
export interface SavedRecipe {
  id: string
  name: string
  settings: RecipeSettings
  exposure?: string
  note?: string
  source?: RecipeSource
  notInLut?: RecipeField[]
  createdAt: string
  updatedAt: string
  model: string
}

const KEY = 'sosang.recipes.v1'
const FILE_KIND = 'sosang-recipes'
const BASES = ['fuji_sim_astia', 'fuji_sim_classic_chrome', 'fuji_sim_classic_neg', 'fuji_sim_eterna', 'fuji_sim_eterna_bleach_bypass', 'fuji_sim_pro_neg', 'fuji_sim_provia', 'fuji_sim_reala_ace', 'fuji_sim_velvia']

const finite = (v: unknown, fallback = 0) => typeof v === 'number' && Number.isFinite(v) ? Math.max(-50, Math.min(50, v)) : fallback
const text = (v: unknown, max: number) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max) : undefined

/** Settings from untrusted storage or a file, or null. Values are kept as given (no range limits), only made safe. */
export function cleanSettings(raw: unknown): RecipeSettings | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.base !== 'string' || !BASES.includes(r.base)) return null
  const kelvin = typeof r.kelvin === 'number' && Number.isFinite(r.kelvin) && r.kelvin >= 2000 && r.kelvin <= 12000 ? Math.round(r.kelvin) : null
  const green = typeof r.green === 'number' && r.green > 0.5 && r.green < 1.5 ? r.green : undefined
  return { base: r.base, highlight: finite(r.highlight), shadow: finite(r.shadow), color: finite(r.color),
    dr: r.dr === 200 || r.dr === 400 ? r.dr : 100, chrome: r.chrome === 1 || r.chrome === 2 ? r.chrome : 0,
    wbR: finite(r.wbR), wbB: finite(r.wbB), kelvin, ...(r.fxBlue === 1 || r.fxBlue === 2 ? { fxBlue: r.fxBlue } : {}), ...(green ? { green } : {}) }
}

function cleanRecipe(raw: unknown): SavedRecipe | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const settings = cleanSettings(r.settings)
  const name = text(r.name, 80)?.trim()
  if (!settings || !name) return null
  const src = r.source && typeof r.source === 'object' ? r.source as Record<string, unknown> : null
  const url = text(src?.url, 300)
  const source = src && text(src.site, 40) ? { site: text(src.site, 40)!, url: url && /^https:\/\//.test(url) ? url : undefined, author: text(src.author, 60), name: text(src.name, 80) } : undefined
  const notInLut = Array.isArray(r.notInLut) ? r.notInLut.slice(0, 20).flatMap(f => { const l = text(f?.label, 40), v = text(f?.value, 40); return l && v !== undefined ? [{ label: l, value: v }] : [] }) : undefined
  const now = new Date().toISOString()
  return { id: text(r.id, 40)?.replace(/[^a-z0-9-]/gi, '') || newId(), name, settings, exposure: text(r.exposure, 40), note: text(r.note, 1000), source, notInLut,
    createdAt: text(r.createdAt, 40) || now, updatedAt: text(r.updatedAt, 40) || now, model: text(r.model, 40) || RECIPE_MODEL }
}

export const newId = () => (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 36)

export function loadRecipes(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): SavedRecipe[] {
  try { const raw = JSON.parse(storage?.getItem(KEY) || '[]'); return Array.isArray(raw) ? raw.flatMap(r => { const c = cleanRecipe(r); return c ? [c] : [] }) : [] }
  catch { return [] }
}

/** Returns false when the browser refuses to store (private mode, quota). */
export function saveRecipes(recipes: SavedRecipe[], storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): boolean {
  try { storage?.setItem(KEY, JSON.stringify(recipes)); return !!storage } catch { return false }
}

export function exportRecipes(recipes: SavedRecipe[]): string {
  return JSON.stringify({ kind: FILE_KIND, version: 1, exportedAt: new Date().toISOString(), recipes }, null, 2)
}

/** Recipes from a backup file; ids already present get new ids so nothing is overwritten. */
export function importRecipes(fileText: string, existing: SavedRecipe[]): SavedRecipe[] {
  const data = JSON.parse(fileText.slice(0, 2_000_000))
  if (!data || data.kind !== FILE_KIND || !Array.isArray(data.recipes)) throw new Error('not a recipe backup')
  const ids = new Set(existing.map(r => r.id))
  return data.recipes.slice(0, 500).flatMap((raw: unknown) => {
    const r = cleanRecipe(raw); if (!r) return []
    if (ids.has(r.id)) r.id = newId()
    ids.add(r.id); return [r]
  })
}
