import { fetchVerifiedAsset } from './assets'
import { bitmapFile } from './bitmapFile'
import { applyStdLut, parseStdCube, type Cube } from './lut'
import type { Asset } from './types'

/** One worker serves every preview (src/lutEngine.ts), so photos and parsed LUTs stay in memory. */
export type WorkerRequest =
  | { type: 'photo'; photo: number; pixels: Uint8ClampedArray; width: number; height: number }
  | { type: 'forget'; photo: number }
  | { type: 'prefetch'; asset: Asset }
  | { type: 'cancel'; id: number }
  // Either a verified catalog asset or a cube baked in the page (print filter timing, recipes).
  | { type: 'apply'; id: number; photo: number; asset?: Asset; cube?: Cube }
export type WorkerReply = { id: number; blob?: Blob; pixels?: Uint8ClampedArray<ArrayBuffer>; error?: string }

const photos = new Map<number, { pixels: Uint8ClampedArray; width: number; height: number }>()
const wanted = new Set<number>()

// Parsed cubes by content hash; each is under 1 MB.
const MAX_CUBES = 16
const cubes = new Map<string, Promise<Cube>>()
function loadCube(asset: Asset): Promise<Cube> {
  const known = cubes.get(asset.sha256)
  const cube = known ?? fetchVerifiedAsset(asset).then(buffer => parseStdCube(new TextDecoder().decode(buffer)))
  cubes.delete(asset.sha256); cubes.set(asset.sha256, cube)
  if (!known) {
    cube.catch(() => { if (cubes.get(asset.sha256) === cube) cubes.delete(asset.sha256) })
    if (cubes.size > MAX_CUBES) cubes.delete(cubes.keys().next().value!)
  }
  return cube
}

const reply = (message: WorkerReply, transfer: Transferable[] = []) => self.postMessage(message, { transfer })

async function apply(id: number, photoId: number, asset?: Asset, baked?: Cube) {
  wanted.add(id)
  try {
    const cube = baked ?? await loadCube(asset!)
    // Another look was chosen while this one was loading: keep the LUT, skip the picture.
    if (!wanted.has(id)) return
    const photo = photos.get(photoId)
    if (!photo) throw new Error('사진에 LUT를 적용하지 못했습니다.')
    const pixels = applyStdLut(photo.pixels, cube) as Uint8ClampedArray<ArrayBuffer>
    const blob = bitmapFile(pixels, photo.width, photo.height)
    if (blob) reply({ id, blob })
    else reply({ id, pixels }, [pixels.buffer])
  } catch (error) {
    if (wanted.has(id)) reply({ id, error: error instanceof Error ? error.message : '사진에 LUT를 적용하지 못했습니다.' })
  } finally { wanted.delete(id) }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const message = event.data
  if (message.type === 'photo') photos.set(message.photo, { pixels: message.pixels, width: message.width, height: message.height })
  else if (message.type === 'forget') photos.delete(message.photo)
  else if (message.type === 'cancel') wanted.delete(message.id)
  else if (message.type === 'prefetch') void loadCube(message.asset).catch(() => { /* Reported when the look is really chosen. */ })
  else void apply(message.id, message.photo, message.asset, message.cube)
}
