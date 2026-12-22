import { fetchVerifiedAsset } from './assets'
import { applyStdLut, parseStdCube, type Cube } from './lut'
import type { Asset } from './types'

// PNG made here when the browser can: on the page, canvas.toBlob waits for idle time and can
// hold a finished preview back for seconds. Older browsers get the pixels and encode there.
async function encode(pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number): Promise<Blob | null> {
  try {
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d', { colorSpace: 'srgb' })
    if (!context) return null
    context.putImageData(new ImageData(pixels, width, height), 0, 0)
    return await canvas.convertToBlob({ type: 'image/png' })
  } catch { return null }
}

// A message carries either a verified catalog asset or a cube baked in the
// page (interactive print filter timing); both run the same STD application.
self.onmessage = async (event: MessageEvent<{ asset?: Asset; cube?: Cube; pixels: Uint8ClampedArray; width: number; height: number }>) => {
  try {
    const cube = event.data.cube ?? parseStdCube(new TextDecoder().decode(await fetchVerifiedAsset(event.data.asset!)))
    const result = applyStdLut(event.data.pixels, cube)
    const blob = await encode(result as Uint8ClampedArray<ArrayBuffer>, event.data.width, event.data.height)
    if (blob) { self.postMessage({ blob }); return }
    self.postMessage({ pixels: result }, { transfer: [result.buffer] })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '사진에 LUT를 적용하지 못했습니다.' })
  }
}
