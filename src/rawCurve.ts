// Colour work done on the finished colour: tone curve, vibrance and saturation. It is baked into
// the cube, so the preview and the saved file get exactly the same numbers.

import { colorFunction, type Color } from './rawColor.ts'

export type Point = [number, number]
export type Curve = { rgb: Point[]; r: Point[]; g: Point[]; b: Point[] }
export type Channel = keyof Curve
export const STRAIGHT: Point[] = [[0, 0], [1, 1]]
export const NO_CURVE: Curve = { rgb: STRAIGHT, r: STRAIGHT, g: STRAIGHT, b: STRAIGHT }

const clamp = (v: number) => Math.min(1, Math.max(0, v))
export const isStraight = (points: Point[]) => points.every(([x, y]) => Math.abs(x - y) < 1e-6)

/** A smooth curve through the points that never overshoots them (Fritsch–Carlson). Flat
 *  before the first and after the last point. */
export function curveFunction(points: Point[]): (x: number) => number {
  const p = [...points].sort((a, b) => a[0] - b[0]).filter((v, i, all) => !i || v[0] - all[i - 1][0] > 1e-4)
  if (p.length < 2) return x => p.length ? p[0][1] : x
  const slope = p.slice(1).map(([x, y], i) => (y - p[i][1]) / (x - p[i][0]))
  const tangent = p.map((_, i) => !i ? slope[0] : i === p.length - 1 ? slope[i - 1] : slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2)
  for (let i = 0; i < slope.length; i++) {
    if (!slope[i]) { tangent[i] = tangent[i + 1] = 0; continue }
    const a = tangent[i] / slope[i], b = tangent[i + 1] / slope[i], length = Math.hypot(a, b)
    if (length > 3) { tangent[i] = 3 * a / length * slope[i]; tangent[i + 1] = 3 * b / length * slope[i] }
  }
  return x => {
    if (x <= p[0][0]) return p[0][1]
    if (x >= p[p.length - 1][0]) return p[p.length - 1][1]
    let i = 0
    while (x > p[i + 1][0]) i++
    const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, t2 = t * t, t3 = t2 * t
    return clamp((2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * tangent[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * tangent[i + 1])
  }
}

const ramp = (x: number) => { x = clamp(x); return x * x * (3 - 2 * x) }

/** Vibrance, fitted to Lightroom's results on LUMIX files: dull colours move most, blues and
 *  purples more than the skin tones, and blues get deeper as they get stronger. Grey stays grey. */
export function vivid(c: readonly number[], amount: number): number[] {
  const [r, g, b] = c, max = Math.max(r, g, b), d = max - Math.min(r, g, b)
  if (d < 1e-6) return [r, g, b]
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722, strong = d / max
  const hue = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4)
  const cool = ramp((hue - 160) / 70) * ramp((360 - hue) / 50)
  const k = amount * (amount > 0 ? (1.2 + 0.45 * cool) * (1 - strong) ** 0.85 : 0.92 - 0.17 * strong)
  const darker = amount > 0 ? 0.5 * cool * d * k : -amount * 0.12 * (1 - cool) * d
  return c.map(v => clamp(v + (v - y) * k - darker))
}

export type Grade = { curve: Curve; vibrance: number; saturation: number; color: Color }

/** What the grade does to one finished colour; null when it changes nothing. */
export function gradeFunction({ curve, vibrance, saturation, color }: Grade): ((c: readonly number[]) => [number, number, number]) | null {
  const colored = colorFunction(color)
  if (!colored && !vibrance && !saturation && Object.values(curve).every(isStraight)) return null
  const all = curveFunction(curve.rgb), own = [curveFunction(curve.r), curveFunction(curve.g), curveFunction(curve.b)]
  const luma = (c: number[]) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722
  return input => {
    const base = [clamp(input[0]), clamp(input[1]), clamp(input[2])]
    let c = (colored ? colored(base) : base).map((v, k) => own[k](all(v)))
    if (vibrance) c = vivid(c, vibrance / 100)
    if (saturation) { const l = luma(c), k = 1 + saturation / 100; c = c.map(v => clamp(l + (v - l) * k)) }
    return [c[0], c[1], c[2]]
  }
}
