// The cubes the RAW tab works with, loaded once per page and shared by the preview, the
// comparison and batch saving.
import { fetchVerifiedAsset } from './assets'
import type { Cube } from './lut'
import type { Asset } from './types'
import { composeCube, invertAdapter, parseCube, renderedBase, type Base, type LookKind } from './rawDevelop.ts'
import { rawCamera, rawMatch, type CourierInfo, type RawMatch } from './platform.ts'
import { gradeFunction, type Grade } from './rawCurve.ts'

export type RawLook = { asset: Asset; kind: LookKind }
export type LookFile = (lookId: string, paperId: string | null) => Promise<RawLook>

function cached<T>(map: Map<string, Promise<T>>, key: string, make: () => Promise<T>, limit: number): Promise<T> {
  let value = map.get(key)
  if (value) return value
  value = make()
  map.set(key, value)
  value.catch(() => map.delete(key))
  if (map.size > limit) map.delete(map.keys().next().value!)
  return value
}

const cubes = new Map<string, Promise<Cube>>()
const standards = new Map<string, Promise<Base>>()
let finished: Cube | undefined

export const cubeOf = (asset: Asset) => cached(cubes, asset.sha256, async () => parseCube(new TextDecoder().decode(await fetchVerifiedAsset(asset))), 40)
/** V-Log → the camera's Standard, from its adapter; for a finished picture → its own colours. */
export const baseOf = (adapter: Asset, rendered: boolean) => cached(standards, `${adapter.sha256}${rendered ? ':rendered' : ''}`, async (): Promise<Base> => {
  const toVlog = await cubeOf(adapter)
  return rendered ? { toStandard: finished ??= renderedBase(), toVlog } : { toStandard: invertAdapter(toVlog), toVlog: null }
}, 12)

/** The finished cube of a look choice for one camera (no look: the plain picture). */
export async function tableFor(choice: { look: string | null; paper: string | null; strength: number }, adapter: Asset, rendered: boolean, lookFile: LookFile, grade: Grade | null = null): Promise<Float32Array> {
  const base = await baseOf(adapter, rendered)
  const graded = grade && gradeFunction(grade)
  if (!choice.look) return composeCube(base, null, 0, graded)
  const file = await lookFile(choice.look, choice.paper)
  return composeCube(base, { cube: await cubeOf(file.asset), kind: file.kind }, choice.strength, graded)
}

const matches = new Map<string, Promise<RawMatch | null>>()
/** What brings a RAW photo to the colours of its camera JPG, the same for the preview and the saved
 *  photo. Null leaves it at what all photos share. */
export const matchOf = (path: string, adapterOf: (info: CourierInfo) => Asset | undefined) => /\.rw2$/i.test(path)
  ? cached(matches, path, async () => {
    const info = await rawCamera(path), adapter = info && adapterOf(info)
    return adapter ? rawMatch(path, (await baseOf(adapter, false)).toStandard.table) : null
  }, 400).catch(() => null)
  : Promise.resolve(null)
