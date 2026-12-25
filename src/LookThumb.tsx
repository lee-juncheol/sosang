import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Sample } from './types'
import { applyStdLut, type Cube } from './lut'
import { serverUrl } from './platform.ts'
import type { Photo } from './usePhoto'

// Library cards show the photo being viewed in each look. A card needs only a 17-point copy of its
// LUT (about 15 KB, pipeline/build_look_thumbs.py) instead of the 1 MB file, fetched once the card
// scrolls into sight. Film looks are drawn on their recommended paper and development.
const WIDTH = 220, HEIGHT = 176, SIZE = 17
const cubes = new Map<string, Promise<Cube>>()
const loaded = new Map<string, Cube>()

function loadCube(id: string): Promise<Cube> {
  let cube = cubes.get(id)
  if (!cube) {
    cube = fetch(serverUrl(`/look-thumbs/${id}.bin`)).then(async response => {
      if (!response.ok) throw new Error(String(response.status))
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.length !== SIZE ** 3 * 3) throw new Error('size')
      return { size: SIZE, table: Float64Array.from(bytes, value => value / 255) }
    })
    cube.then(value => loaded.set(id, value), () => cubes.delete(id))
    cubes.set(id, cube)
  }
  return cube
}

/** The viewed photo cut to the card's shape, a little above the middle so faces stay in. */
export function useThumbPhoto(sample: Sample | null, photo: Photo | null): ImageData | null {
  const [base, setBase] = useState<ImageData | null>(null)
  useEffect(() => {
    if (!sample && !photo) return
    let active = true
    void (async () => {
      try {
        const source = photo ? new ImageData(photo.pixels, photo.sample.width, photo.sample.height)
          : await (await fetch(serverUrl(sample!.thumbnailPath || sample!.path))).blob()
        const bitmap = await createImageBitmap(source)
        const canvas = document.createElement('canvas'); canvas.width = WIDTH; canvas.height = HEIGHT
        const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })!
        const scale = Math.max(WIDTH / bitmap.width, HEIGHT / bitmap.height)
        const width = WIDTH / scale, height = HEIGHT / scale
        context.imageSmoothingQuality = 'high'
        context.drawImage(bitmap, (bitmap.width - width) / 2, (bitmap.height - height) * .4, width, height, 0, 0, WIDTH, HEIGHT)
        bitmap.close()
        if (active) setBase(context.getImageData(0, 0, WIDTH, HEIGHT))
      } catch { /* The cards keep the last photo. */ }
    })()
    return () => { active = false }
  }, [sample, photo])
  return base
}

export function LookThumb({ id, base }: { id: string; base: ImageData | null }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(() => loaded.has(id))
  useEffect(() => {
    const element = canvas.current
    if (!element || near) return
    const list = element.closest('.look-list')
    const card = element.getBoundingClientRect(), sight = list?.getBoundingClientRect()
    if (sight && card.top < sight.bottom && card.bottom > sight.top && card.left < sight.right && card.right > sight.left) { setNear(true); return }
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setNear(true); observer.disconnect() } },
      { root: list, rootMargin: '120px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // A look seen before is drawn before the screen updates, so changing filters does not blink.
  useLayoutEffect(() => {
    if (!near || !base) return
    let active = true
    const draw = (cube: Cube) => {
      const context = active && canvas.current?.getContext('2d', { colorSpace: 'srgb' })
      if (!context) return
      context.putImageData(new ImageData(applyStdLut(base.data, cube) as Uint8ClampedArray<ArrayBuffer>, WIDTH, HEIGHT), 0, 0)
      canvas.current!.dataset.ready = ''
    }
    const known = loaded.get(id)
    if (known) draw(known)
    else loadCube(id).then(draw, () => { /* The card still has its name. */ })
    return () => { active = false }
  }, [near, base, id])
  return <canvas ref={canvas} className="look-thumb" width={WIDTH} height={HEIGHT} aria-hidden="true"/>
}
