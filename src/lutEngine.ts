import type { Cube } from './lut'
import type { WorkerReply, WorkerRequest } from './lut.worker'
import type { Asset } from './types'

type Picture = { pixels: Uint8ClampedArray; sample: { width: number; height: number } }
type Job = { done: (reply: WorkerReply) => void; failed: () => void }

// The preview worker lives as long as the page. Starting one per look meant loading its code,
// the photo and the LUT again for every click.
let worker: Worker | undefined
let nextId = 1
const jobs = new Map<number, Job>()
/** Photos the worker holds, oldest first. Two, so going back to the last one is instant. */
let held: { picture: Picture; id: number }[] = []
const MAX_PHOTOS = 2

const send = (message: WorkerRequest) => worker!.postMessage(message)

function start() {
  if (worker) return
  worker = new Worker(new URL('./lut.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const job = jobs.get(event.data.id)
    jobs.delete(event.data.id)
    job?.done(event.data)
  }
  worker.onerror = () => {
    // Start clean on the next request.
    worker?.terminate(); worker = undefined; held = []
    const waiting = [...jobs.values()]
    jobs.clear()
    for (const job of waiting) job.failed()
  }
}

function photoId(picture: Picture): number {
  const known = held.find(item => item.picture === picture)
  if (known) { held = [...held.filter(item => item !== known), known]; return known.id }
  const id = nextId++
  const { width, height } = picture.sample
  send({ type: 'photo', photo: id, pixels: picture.pixels, width, height })
  held.push({ picture, id })
  while (held.length > MAX_PHOTOS) send({ type: 'forget', photo: held.shift()!.id })
  return id
}

/** Apply a look to a photo. Returns a function that drops the request. */
export function applyLook(picture: Picture, look: { asset: Asset } | { cube: Cube }, done: Job['done'], failed: Job['failed']): () => void {
  start()
  const photo = photoId(picture), id = nextId++
  jobs.set(id, { done, failed })
  send({ type: 'apply', id, photo, ...look })
  return () => { if (jobs.delete(id) && worker) send({ type: 'cancel', id }) }
}

/** Fetch and check a look's LUT ahead of the click. */
export function prefetchLook(asset: Asset) {
  try { start(); send({ type: 'prefetch', asset }) } catch { /* Reported when the look is chosen. */ }
}
