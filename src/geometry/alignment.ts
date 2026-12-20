import { z } from 'zod'
import type { Measured, Point } from './geometry.ts'

export const guideSchema = z.object({
  axis: z.enum(['x', 'y']),
  position: z.number().min(-10000).max(10000),
})
export type Guide = z.infer<typeof guideSchema>
export type Alignment = { rulers: boolean; visible: boolean; snap: boolean }

// Keep major labels about 50–100 screen pixels apart at any calibration.
export function rulerTicks(start: number, pixels: number, unit: number) {
  const desired = 48 * unit
  const power = 10 ** Math.floor(Math.log10(desired))
  const major = [1, 2, 5, 10].find((n) => n * power >= desired)! * power
  const step = major / 10
  const first = Math.ceil(start / step)
  const count = Math.ceil((pixels * unit) / step)
  return Array.from({ length: count }, (_, i) => {
    const index = first + i
    const value = Number((index * step).toPrecision(12))
    return { value, pixel: (value - start) / unit, length: index % 10 === 0 ? 9 : index % 5 === 0 ? 6 : 3 }
  })
}

export function guidePosition(position: number, unit: number, bypass: boolean) {
  if (!bypass && Math.abs(position) <= 5 * unit) return 0
  return Math.max(-10000, Math.min(10000, Math.round(position * 100) / 100))
}

// Snap the visible ink in item space. The anchor may be off-center, especially
// for bent text. Never round a matched edge back to the free-drag increment.
export function alignMove(
  anchor: Point,
  bounds: Measured['bounds'],
  delta: Point,
  guides: Guide[],
  unit: number,
) {
  const hits: number[] = []
  function coordinate(axis: 'x' | 'y') {
    const target = anchor[axis] + delta[axis]
    let value = Math.round(target * 10) / 10
    let nearest = 6 * unit,
      match = -1
    if (bounds) {
      const features =
        axis === 'x'
          ? [bounds.center.x, bounds.left, bounds.right]
          : [bounds.center.y, bounds.top, bounds.bottom]
      guides.forEach((guide, i) => {
        if (guide.axis !== axis) return
        for (const feature of features) {
          const correction = guide.position - (feature + delta[axis])
          if (Math.abs(correction) < nearest && Math.abs(target + correction) <= 10000) {
            nearest = Math.abs(correction)
            value = guide.position + (anchor[axis] - feature)
            match = i
          }
        }
      })
    }
    if (match >= 0) hits.push(match)
    return Math.max(-10000, Math.min(10000, value))
  }
  return { position: { x: coordinate('x'), y: coordinate('y') }, hits }
}
