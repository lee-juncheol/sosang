// The cubes the RAW tab works with, loaded once per page and shared by the preview, the
// comparison and batch saving.
import { fetchVerifiedAsset } from './assets'
import type { Cube } from './lut'
import type { Asset } from './types'
import { composeCube, invertAdapter, parseCube, type LookKind } from './rawDevelop.ts'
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
const standards = new Map<string, Promise<Cube>>()

export const cubeOf = (asset: Asset) => cached(cubes, asset.sha256, async () => parseCube(new TextDecoder().decode(await fetchVerifiedAsset(asset))), 40)
/** V-Log → the camera's Standard, from its adapter. */
export const standardOf = (adapter: Asset) => cached(standards, adapter.sha256, async () => invertAdapter(await cubeOf(adapter)), 12)

/** The finished cube of a look choice for one camera (no look: the plain picture). */
export async function tableFor(choice: { look: string | null; paper: string | null; strength: number }, adapter: Asset, lookFile: LookFile, grade: Grade | null = null): Promise<Float32Array> {
  const toStandard = await standardOf(adapter)
  const graded = grade && gradeFunction(grade)
  if (!choice.look) return composeCube(toStandard, null, 0, graded)
  const file = await lookFile(choice.look, choice.paper)
  return composeCube(toStandard, { cube: await cubeOf(file.asset), kind: file.kind }, choice.strength, graded)
}
