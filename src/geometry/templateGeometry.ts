import type { Point, Sector } from './geometry.ts'
import { areaSize, shapePath, sizedShape, type Shape, type AreaSize } from './surface.ts'

export const corners = ['nw', 'ne', 'se', 'sw'] as const
export const sides = ['n', 'e', 's', 'w'] as const

export function boxPoint(box: AreaSize, handle: string): Point {
  const horizontal = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0
  const vertical = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0
  return { x: box.x + (horizontal * box.width) / 2, y: box.y + (vertical * box.height) / 2 }
}

export function translated(shape: Shape, dx: number, dy: number): Shape {
  return { ...shape, points: shape.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
}

export function updateSize(shape: Shape, changes: Partial<AreaSize>): Shape {
  const box = areaSize(shape)
  const next = { ...box, ...changes }
  if (shape.kind !== 'Polygon') return sizedShape(shape.kind, next)
  return translated(shape, next.x - box.x, next.y - box.y)
}

export function moveCorner(shape: Shape, index: number, position: Point): Shape {
  return { ...shape, points: shape.points.map((p, i) => (i === index ? position : p)) }
}

export function validShape(shape: Shape) {
  if (
    shape.kind === 'Polygon' &&
    new Set(shape.points.map((p) => p.x + ',' + p.y)).size !== shape.points.length
  )
    return false
  const path = shapePath(shape)
  if (path.bounds.width < 0.01 || path.bounds.height < 0.01) return false
  return shape.kind !== 'Polygon' || (Math.abs(path.area) > 0.0001 && !path.getIntersections(path).length)
}

export function dragShape(shape: Shape, handle: string, from: Point, to: Point): Shape {
  const dx = to.x - from.x,
    dy = to.y - from.y
  if (handle === 'move') return translated(shape, dx, dy)
  if (shape.kind === 'Polygon') {
    const index = Number(handle)
    const point = shape.points[index]
    return moveCorner(shape, index, { x: point.x + dx, y: point.y + dy })
  }
  const box = areaSize(shape)
  const start = boxPoint(box, handle)
  if (shape.kind === 'Circle') {
    // A bore stays centered while its radius is adjusted.
    const diameter = 2 * Math.hypot(start.x + dx - box.x, start.y + dy - box.y)
    return sizedShape('Circle', { ...box, width: diameter })
  }
  const left = box.x - box.width / 2 + (handle.includes('w') ? dx : 0)
  const right = box.x + box.width / 2 + (handle.includes('e') ? dx : 0)
  const top = box.y - box.height / 2 + (handle.includes('n') ? dy : 0)
  const bottom = box.y + box.height / 2 + (handle.includes('s') ? dy : 0)
  return {
    kind: shape.kind,
    points: [
      { x: left, y: top },
      { x: right, y: bottom },
    ],
  }
}

const bearing = (p: Point) => (Math.atan2(p.x, -p.y) * 180) / Math.PI
const normalize = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))

export function drawSector(from: Point, to: Point): Sector | undefined {
  const first = Math.hypot(from.x, from.y),
    last = Math.hypot(to.x, to.y)
  const inner = Math.min(first, last),
    outer = Math.max(first, last)
  const sweep = (bearing(to) - bearing(from) + 360) % 360
  if (inner < 0.1 || outer - inner < 0.1 || outer > 10000 || sweep < 1) return
  return { inner, outer, sweep, angle: normalize(bearing(from) + sweep / 2) }
}

export function dragSector(sector: Sector, handle: string, from: Point, to: Point): Sector {
  const { angle, sweep, inner, outer } = sector
  const dr = Math.hypot(to.x, to.y) - Math.hypot(from.x, from.y)
  if (handle === 'inner') return { ...sector, inner: clamp(inner + dr, 0.1, outer - 0.1) }
  if (handle === 'outer') return { ...sector, outer: clamp(outer + dr, inner + 0.1, 10000) }
  const delta = normalize(bearing(to) - bearing(from))
  if (handle === 'move') return { ...sector, angle: normalize(angle + delta) }
  const sign = handle === 'start' ? -1 : 1
  const next = clamp(sweep + sign * delta, 1, 360)
  return { ...sector, sweep: next, angle: normalize(angle + (sign * (next - sweep)) / 2) }
}
