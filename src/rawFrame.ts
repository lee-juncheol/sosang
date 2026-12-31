// The frame around an exported picture: its borders, colour and caption. The page draws the
// caption; `crates/photo-courier/src/raw.rs` puts it on the saved file with the same borders.
import type { CourierInfo } from './platform.ts'
import { formatExposure } from './courierUtils.ts'
import { cameraForSample } from './lookSelection.ts'
import { exportPlan, inPixels, NO_BORDERS, outputSize, withBorders, type Borders } from './rawOutput.ts'

export const FRAME_ITEMS = [
  { key: 'camera', label: '기기' }, { key: 'lens', label: '렌즈' }, { key: 'focal', label: '화각' }, { key: 'aperture', label: '조리개' },
  { key: 'shutter', label: '셔터 속도' }, { key: 'iso', label: 'ISO' }, { key: 'lut', label: 'LUT' },
] as const
export type FrameItem = typeof FRAME_ITEMS[number]['key']
export type Align = 'left' | 'center' | 'right'
/** The borders and `text` are percent of the picture's short side. */
export type Frame = Borders & { on: boolean; color: string; text: number; align: Align; items: Record<FrameItem, boolean> }

export const DEFAULT_FRAME: Frame = { on: false, color: '#ffffff', top: 4, bottom: 13, left: 4, right: 4, text: 3.2, align: 'center', items: { camera: true, lens: true, focal: true, aperture: true, shutter: true, iso: true, lut: false } }
export const FRAME_LIMITS = { top: [0, 40], bottom: [0, 40], left: [0, 40], right: [0, 40], text: [1, 8] } as const
export const FRAME_COLORS = ['#ffffff', '#f3efe6', '#d9d4ca', '#8a8d91', '#2a2b2f', '#000000', '#c9a98a', '#7a2e2e', '#33483b', '#2f4156']

/** Stored settings, including the earlier on/off switch and the one width for three sides. */
export function frameFrom(stored: unknown): Frame {
  if (stored === true) return { ...DEFAULT_FRAME, on: true }
  const { side, ...s } = (typeof stored === 'object' && stored ? stored : {}) as Partial<Frame> & { side?: number }
  return { ...DEFAULT_FRAME, ...(side === undefined ? null : { top: side, left: side, right: side }), ...s, items: { ...DEFAULT_FRAME.items, ...s.items } }
}

export const frameBorders = (width: number, height: number, frame: Borders) => inPixels(Math.min(width, height), frame)

/** A whole photo of `width`×`height` saved with its longer side at most `longEdge` (0 = full size),
 *  the frame included: the size of the picture itself, the frame to save it with, its borders and
 *  the finished file. */
export function framedPlan(width: number, height: number, longEdge: number, frame: Frame) {
  const plan = exportPlan({ ratio: '', offset: 0 }, '', longEdge, false, frame.on ? frame : null, width, height)
  const picture = outputSize(width, height, '', plan.longEdge)
  const exact: Frame = { ...frame, ...plan.frame }
  const borders = frame.on ? frameBorders(picture.width, picture.height, exact) : NO_BORDERS
  return { longEdge: plan.longEdge, frame: exact, picture, borders, ...withBorders(picture, borders) }
}

export const rgb = (hex: string): [number, number, number] => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) || 0) as [number, number, number]
/** Dark words on a light frame, light words on a dark one. */
export function textColor(frame: string): string {
  const [r, g, b] = rgb(frame)
  return r * 0.2126 + g * 0.7152 + b * 0.0722 > 140 ? '#111111' : '#f2f2f2'
}
/** How strongly the second line shows, 0…1. */
const SECOND = 0.6

export function captionLines(info: CourierInfo, lut: string | null, items: Frame['items']): string[] {
  // Photos of other makers (a phone, another camera) keep the name in the file.
  const body = info.model && (info.make && !/panasonic|lumix/i.test(info.make) ? info.model : `LUMIX ${(cameraForSample({ cameraName: info.model }) ?? info.model).replace(/^DC-/, '')}`)
  const names = [items.camera && body, items.lens && info.lens, items.lut && lut].filter(Boolean).join('  ·  ')
  const settings = [items.focal && info.focalLength && `${Math.round(info.focalLength)}mm`, items.aperture && info.fNumber && `f/${info.fNumber}`,
    items.shutter && info.exposure && formatExposure(info.exposure), items.iso && info.iso && `ISO ${info.iso}`].filter(Boolean).join('   ')
  return [names, settings]
}

/** The caption inside the lower border (`x`, `y`, `width`×`height`) of a picture whose short
 *  side is `short`. `main` is the text colour. */
export function drawCaption(g: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, short: number, frame: Frame, lines: string[], main: string) {
  const shown = lines.map((text, i) => ({ text, first: i === 0 })).filter(line => line.text)
  if (!shown.length || height < 4) return
  const size = Math.min(short * frame.text / 100, height / (shown.length * 1.5))
  // The words keep off an edge without a border.
  const [left, right] = [frame.left ? 0 : size, frame.right ? 0 : size]
  const at = frame.align === 'left' ? x + left : frame.align === 'right' ? x + width - right : x + width / 2
  g.textAlign = frame.align; g.textBaseline = 'middle'; g.fillStyle = main
  const step = size * 1.45
  shown.forEach((line, i) => {
    g.globalAlpha = line.first ? 1 : SECOND
    g.font = `${line.first ? 600 : 400} ${line.first ? size : size * 0.88}px -apple-system, "Segoe UI", sans-serif`
    g.fillText(line.text, at, y + height / 2 + (i - (shown.length - 1) / 2) * step, Math.max(1, width - (frame.align === 'center' ? Math.max(left, right) * 2 : left + right)))
  })
  g.globalAlpha = 1
}

/** The whole framed picture at the size of `photo`, for the export preview. */
export function drawFramed(target: HTMLCanvasElement, photo: HTMLCanvasElement, frame: Frame, lines: string[]) {
  const borders = frame.on ? frameBorders(photo.width, photo.height, frame) : NO_BORDERS
  Object.assign(target, withBorders(photo, borders))
  const g = target.getContext('2d')!
  g.fillStyle = frame.color; g.fillRect(0, 0, target.width, target.height)
  g.drawImage(photo, borders.left, borders.top)
  if (frame.on) drawCaption(g, borders.left, borders.top + photo.height, photo.width, borders.bottom, Math.min(photo.width, photo.height), frame, lines, textColor(frame.color))
}

/** The caption for a saved picture of `width`×`height` as a mask (white = text colour), JPEG. */
export async function captionMask(frame: Frame, lines: string[], width: number, height: number): Promise<Uint8Array | null> {
  const { bottom } = frameBorders(width, height, frame)
  if (bottom < 4 || !lines.some(Boolean)) return null
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = bottom
  const g = canvas.getContext('2d')!
  g.fillStyle = '#000'; g.fillRect(0, 0, width, bottom)
  drawCaption(g, 0, 0, width, bottom, Math.min(width, height), frame, lines, '#fff')
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('caption')), 'image/jpeg', 0.95))
  return new Uint8Array(await blob.arrayBuffer())
}
