// Links that open the studio on one look: film, paper, development and strength, never the photo
// or the camera. Kept in the address hash, so the server sees none of it.
import type { Combination, Stock } from './types'
import { findFilmCast, findLabAim, findLook, processModeFor } from './lookSelection.ts'

const SITE = 'https://sosang.app'
const FIRST_HOST = 'sosang.film-lab-jc.workers.dev'

export interface Gauges { m: number; y: number; e: number; f: number }
export const ZERO_GAUGES: Gauges = { m: 0, y: 0, e: 0, f: 0 }
export interface LookLink {
  film: string
  /** Print looks only. */
  paper?: string
  /** Absent: the recommended development, or the only one a slide or digital look has. */
  dev?: 'neutral' | 'lab' | 'scan'
  /** Fine adjustment (M, Y, exposure, fade) when it is not on the development's own values. */
  gauges?: Gauges
  strength: number
}
export interface LookSource {
  films: readonly Pick<Stock, 'id' | 'type'>[]
  papers: readonly { id: string }[]
  combinations: Combination[]
  referenceFilm?: string
  /** Furthest M/Y shift in Kodak CC. */
  span: number
}

export const isStudioHash = (hash: string) => /^#studio(\?|$)/.test(hash)
export const isLookHash = (hash: string) => hash.startsWith('#studio?')

const short = (value: number) => String(Number(value.toFixed(2)) || 0)

export function lookHash(link: LookLink): string {
  const query = new URLSearchParams({ film: link.film })
  if (link.paper) query.set('paper', link.paper)
  if (link.dev) query.set('dev', link.dev)
  if (link.gauges) for (const key of ['m', 'y', 'e', 'f'] as const) query.set(key, short(link.gauges[key]))
  if (link.strength !== 100) query.set('strength', String(link.strength))
  return `#studio?${query}`
}

/** The app's own address and the site's first one are not for sharing; a test build links to itself. */
export function lookUrl(link: LookLink, app: boolean, location: Pick<Location, 'origin' | 'hostname'>): string {
  return `${app || location.hostname === FIRST_HOST ? SITE : location.origin}/${lookHash(link)}`
}

/** The print timing memory key of a print look, or nothing when the pair has no look. */
export function gaugeKey(source: LookSource, link: LookLink): string | undefined {
  const film = source.films.find(f => f.id === link.film)
  const base = film && link.paper ? findLook(source.combinations, film, link.paper, 'negative_print') : undefined
  if (!base) return undefined
  const locked = base.film === source.referenceFilm || !findFilmCast(source.combinations, base)
  return `${base.id}|${link.dev === 'lab' ? 'lab-aim' : locked ? 'neutral' : 'film-cast'}`
}

/** Read a link against the catalog. Anything unknown or out of range rejects the whole link, so a
 *  different colour is never shown as the linked one. */
export function readLookHash(hash: string, source: LookSource): LookLink | undefined {
  if (!isLookHash(hash)) return undefined
  const query = new URLSearchParams(hash.slice('#studio?'.length))
  const number = (key: string, min: number, max: number, fallback: number) => {
    const text = query.get(key)
    if (text === null) return fallback
    const value = /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : NaN
    return value >= min && value <= max ? value : NaN
  }
  const film = source.films.find(f => f.id === query.get('film'))
  const strength = number('strength', 0, 100, 100)
  if (!film || !Number.isInteger(strength)) return undefined
  const dev = query.get('dev') ?? undefined
  const paper = query.get('paper') ?? undefined
  const hasGauges = ['m', 'y', 'e', 'f'].some(key => query.has(key))
  const mode = processModeFor(film, dev === 'scan' ? 'negative_digital' : 'negative_print')
  if (mode !== 'negative_print' && mode !== 'official_print') {
    if (paper || hasGauges || (dev !== undefined && mode !== 'negative_digital')) return undefined
    if (mode !== 'supplied_direct' && findLook(source.combinations, film, '', dev === 'scan' ? 'negative_digital' : 'negative_print')?.status !== 'ready') return undefined
    return { film: film.id, ...(dev === 'scan' ? { dev } : {}), strength }
  }
  if (!paper || !source.papers.some(p => p.id === paper) || (dev !== undefined && dev !== 'neutral' && dev !== 'lab')) return undefined
  const base = findLook(source.combinations, film, paper, 'negative_print')
  if (base?.status !== 'ready' || (dev === 'lab' && !findLabAim(source.combinations, base))) return undefined
  const link: LookLink = { film: film.id, paper, ...(dev ? { dev } : {}), strength }
  if (!hasGauges) return link
  const gauges = { m: number('m', -source.span, source.span, 0), y: number('y', -source.span, source.span, 0), e: number('e', -1, 1, 0), f: number('f', 0, 100, 0) }
  return dev === 'neutral' || Object.values(gauges).some(Number.isNaN) ? undefined : { ...link, gauges }
}

/** Copy text; older web views without the clipboard API still know the copy command. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* try the older way */ }
  const field = document.createElement('textarea')
  field.value = text; field.readOnly = true
  field.style.cssText = 'position:fixed;top:0;opacity:0'
  document.body.append(field); field.select()
  try { return document.execCommand('copy') } catch { return false } finally { field.remove() }
}
