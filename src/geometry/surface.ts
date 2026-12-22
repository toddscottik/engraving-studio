import paper from 'paper'
import Clipper from 'clipper-lib'
import { z } from 'zod'
import example from '../../references/chainring/template.json' with { type: 'json' }
import { sectorPath, toItem, toPhoto, type Point, type Sector } from './geometry.ts'

const point = z.object({ x: z.number(), y: z.number() })
export const photoSchema = z.object({
  name: z.string(),
  src: z.string().regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
})
export const shapeSchema = z
  .object({
    kind: z.enum(['Rectangle', 'Ellipse', 'Polygon', 'Circle']),
    points: z.array(point).min(2),
  })
  .refine((s) => (s.kind === 'Polygon' ? s.points.length >= 3 : s.points.length === 2))
export const referenceSchema = z
  .object({ pixels: z.array(point), mm: z.number().positive() })
  .refine((r) => r.pixels.length === 2 || r.pixels.length === 4)
export const surfaceSchema = z.object({
  photo: photoSchema.optional(),
  reference: referenceSchema.optional(),
  // Undefined uses the ring sector, null is an unmarked photo.
  boundary: shapeSchema.nullable().optional(),
  exclusions: z.array(shapeSchema),
  clearance: z.number().min(0).max(100),
})
export type Surface = z.infer<typeof surfaceSchema>
export type Shape = z.infer<typeof shapeSchema>
export type Reference = z.infer<typeof referenceSchema>
export const exampleSurface: Surface = { exclusions: [], clearance: 0 }

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

export function calibrate({ pixels, mm }: Reference, width: number, height: number) {
  if (
    pixels.some(
      (p, i) =>
        p.x < 0 ||
        p.y < 0 ||
        p.x > width ||
        p.y > height ||
        pixels.slice(0, i).some((q) => distance(p, q) < 1),
    )
  )
    throw Error('Pick distinct points inside the photo.')
  let x = width / 2,
    y = height / 2
  let span = distance(pixels[0], pixels[1])
  if (pixels.length === 4) {
    // Solve the least-squares circle in coordinates relative to the centroid.
    const cx = pixels.reduce((sum, p) => sum + p.x / 4, 0)
    const cy = pixels.reduce((sum, p) => sum + p.y / 4, 0)
    let xx = 0,
      yy = 0,
      xy = 0,
      xr = 0,
      yr = 0
    for (const p of pixels) {
      const u = p.x - cx,
        v = p.y - cy,
        r = (u * u + v * v) / 2
      xx += u * u
      yy += v * v
      xy += u * v
      xr += u * r
      yr += v * r
    }
    const det = xx * yy - xy * xy
    if (det <= 0.001 * (xx + yy) ** 2) throw Error('Spread the points around the circle.')
    x = cx + (xr * yy - yr * xy) / det
    y = cy + (yr * xx - xr * xy) / det
    const radii = pixels.map((p) => distance(p, { x, y }))
    span = radii.reduce((sum, r) => sum + r / 2, 0)
    if (radii.some((r) => Math.abs(r - span / 2) > span * 0.025))
      throw Error('The points do not fit a circle. Check the photo and try again.')
  }
  if (!(mm > 0) || (mm / span) * Math.max(width, height) > 10000)
    throw Error('Check the reference dimension and points.')
  return { fittedCenterPx: [x, y], estimatedMmPerPixel: mm / span }
}

export function frame(surface: Surface) {
  const { photo, reference } = surface
  const width = photo?.width ?? example.imageSizePx[0]
  const height = photo?.height ?? example.imageSizePx[1]
  const calibration = reference
    ? calibrate(reference, width, height)
    : photo
      ? { fittedCenterPx: [width / 2, height / 2], estimatedMmPerPixel: 240 / Math.max(width, height) }
      : example.calibration
  const pixels =
    reference?.pixels ??
    (photo ? [] : Object.values(example.calibration.holeCentersPx).map(([x, y]) => ({ x, y })))
  const scale = calibration.estimatedMmPerPixel
  const offset = toItem([0, 0], calibration)
  return {
    calibration,
    scaled: !!reference || !photo,
    width: width * scale,
    height: height * scale,
    offset,
    points: pixels.map((p) => toItem([p.x, p.y], calibration)),
    diameter: pixels.length === 4 ? (reference?.mm ?? example.calibration.nominalDiameterMm) : undefined,
  }
}

export function shapePath({ kind, points }: Shape) {
  const [a, b] = points.map((p) => new paper.Point(p))
  if (kind === 'Polygon')
    return new paper.Path({ segments: points.map((p) => new paper.Point(p)), closed: true })
  if (kind === 'Circle') return new paper.Path.Circle(a, a.getDistance(b))
  const box = new paper.Rectangle(a, b)
  return kind === 'Rectangle' ? new paper.Path.Rectangle(box) : new paper.Path.Ellipse(box)
}

export type AreaSize = Point & { width: number; height: number }

// Keep the same two defining points as the canvas tools, even when the
// original corners were drawn from bottom right to top left.
export function areaSize(shape: Shape): AreaSize {
  const { center, width, height } = shapePath(shape).bounds
  return { x: center.x, y: center.y, width, height }
}

export function sizedShape(kind: 'Rectangle' | 'Ellipse' | 'Circle', size: AreaSize): Shape {
  const { x, y, width, height } = size
  const points =
    kind === 'Circle'
      ? [
          { x, y },
          { x: x + width / 2, y },
        ]
      : [
          { x: x - width / 2, y: y - height / 2 },
          { x: x + width / 2, y: y + height / 2 },
        ]
  return { kind, points }
}

export function photoRect(s: Surface) {
  const { offset, width, height } = frame(s)
  return new paper.Path.Rectangle(new paper.Point(offset), new paper.Size(width, height))
}

export function engravingArea(s: Surface, sector: Sector): paper.PathItem {
  const photo = photoRect(s)
  let result: paper.PathItem =
    s.boundary === null ? photo : s.boundary ? shapePath(s.boundary) : sectorPath(sector)
  if (s.boundary !== null && !photo.bounds.contains(result.bounds)) result = result.intersect(photo)
  for (const hole of s.exclusions) result = result.subtract(shapePath(hole))
  if (!s.clearance || result.isEmpty()) return result
  // Inset the final compound region, so inner boundaries grow and outer ones shrink.
  const scale = 10000
  const paths = result instanceof paper.Path ? [result] : (result.children as paper.Path[])
  const offset = new Clipper.ClipperOffset(2, 20)
  for (const path of paths) {
    const flat = path.clone({ insert: false })
    flat.flatten(0.002)
    offset.AddPath(
      flat.segments.map(({ point: p }) => ({ X: Math.round(p.x * scale), Y: Math.round(p.y * scale) })),
      Clipper.JoinType.jtRound,
      Clipper.EndType.etClosedPolygon,
    )
  }
  const output: Clipper.Paths = []
  offset.Execute(output, -s.clearance * scale)
  return new paper.CompoundPath({
    children: output.map(
      (ring) =>
        new paper.Path({
          segments: ring.map((p) => [p.X / scale, p.Y / scale]),
          closed: true,
        }),
    ),
  })
}

export function reproject(surface: Surface, reference: Reference) {
  const before = frame(surface).calibration
  const after = frame({ ...surface, reference }).calibration
  const project = (point: Point) => toItem(toPhoto(point, before), after)
  const mapShape = (s: Shape) => ({ ...s, points: s.points.map(project) })
  return {
    project,
    surface: {
      ...surface,
      reference,
      boundary: surface.boundary && mapShape(surface.boundary),
      exclusions: surface.exclusions.map(mapShape),
    },
  }
}
