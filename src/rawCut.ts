import { levelZoom } from './platform.ts'

/** The kept part of a drawn picture, levelled like the saved file. */
export function cutOut(source: CanvasImageSource, width: number, height: number, level: number, crop: { x: number; y: number; width: number; height: number }, out = document.createElement('canvas')): HTMLCanvasElement {
  out.width = crop.width; out.height = crop.height
  const g = out.getContext('2d')!
  const zoom = level ? levelZoom(width, height, level) : 1
  g.translate(width / 2 - crop.x, height / 2 - crop.y); g.rotate(-level * Math.PI / 180); g.scale(zoom, zoom)
  g.drawImage(source, -width / 2, -height / 2)
  return out
}
