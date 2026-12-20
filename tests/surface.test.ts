import assert from 'node:assert/strict'
import { test } from 'node:test'
import paper from 'paper'
import { artworkSvg, openProject } from '../src/project/files.ts'
import { measure, toPhoto, type Artwork, type Fonts } from '../src/geometry/geometry.ts'
import {
  areaSize,
  calibrate,
  engravingArea,
  exampleSurface,
  frame,
  reproject,
  sizedShape,
  type Shape,
  type Surface,
} from '../src/geometry/surface.ts'
import template from '../references/chainring/template.json' with { type: 'json' }
import {
  dragSector,
  dragShape,
  drawSector,
  moveCorner,
  updateSize,
  validShape,
} from '../src/geometry/templateGeometry.ts'
import { polar } from '../src/geometry/geometry.ts'

const sector = { inner: 70, outer: 100, angle: 0, sweep: 120 }
const photo = { src: 'data:image/png;base64,AA==', width: 1600, height: 1600, name: 'Test' }
const pixels = Object.values(template.calibration.holeCentersPx).map(([x, y]) => ({ x, y }))
const draft: Surface = {
  ...exampleSurface,
  photo,
  boundary: {
    kind: 'Rectangle',
    points: [
      { x: -90, y: -100 },
      { x: 90, y: 100 },
    ],
  },
}
const mark: Artwork = {
  type: 'svg',
  name: 'Mark',
  id: 'mark',
  paths: ['M-9 0H9V3H-9Z'],
  x: 12,
  y: -85,
  rotation: 0,
  scale: 1,
  color: '#ffffff',
}

test('numeric edits preserve the center of a rectangle drawn in reverse order', () => {
  const original = areaSize({
    kind: 'Rectangle',
    points: [
      { x: 24, y: -75 },
      { x: 0, y: -95 },
    ],
  })
  assert.deepEqual(original, { x: 12, y: -85, width: 24, height: 20 })
  const size = { ...original, width: 20.5, height: 10 }
  const boundary = sizedShape('Rectangle', size)
  assert.deepEqual(areaSize(boundary), size)
  const area = engravingArea({ ...exampleSurface, boundary }, sector)
  assert.ok(measure(mark, area, {} as Fonts).valid)
  const shifted = sizedShape('Rectangle', { ...size, x: 14 })
  assert.ok(
    !measure(mark, engravingArea({ ...exampleSurface, boundary: shifted }, sector), {} as Fonts).valid,
  )
})

test('ellipses and circles use the same size and center as their canvas points', () => {
  const box = { x: -20, y: 35, width: 80, height: 50 }
  assert.deepEqual(areaSize(sizedShape('Ellipse', box)), box)
  assert.deepEqual(areaSize(sizedShape('Circle', box)), { ...box, height: 80 })
})

test('dragging a corner keeps the opposite corner fixed, even when crossing it', () => {
  const box = { x: 10, y: 5, width: 20, height: 10 }
  for (const kind of ['Rectangle', 'Ellipse'] as const) {
    const shape = sizedShape(kind, box)
    const resized = dragShape(shape, 'nw', { x: 0, y: 0 }, { x: 25, y: -5 })
    assert.deepEqual(areaSize(resized), { x: 22.5, y: 2.5, width: 5, height: 15 })
    const moved = dragShape(resized, 'move', { x: 0, y: 0 }, { x: -2.5, y: 4 })
    assert.deepEqual(areaSize(moved), { x: 20, y: 6.5, width: 5, height: 15 })
    assert.deepEqual(areaSize(shape), box)
  }
})

test('circular exclusions resize around an exact calibration point and keep their diameter on move', () => {
  const [center] = frame(exampleSurface).points
  const hole = sizedShape('Circle', { ...center, width: 10, height: 10 })
  const resized = dragShape(hole, 'e', { x: 5, y: 0 }, { x: 7, y: 0 })
  const box = areaSize(resized)
  assert.ok(Math.hypot(box.x - center.x, box.y - center.y) < 1e-8)
  assert.equal(box.width, 14)
  const moved = updateSize(resized, { x: 12.25, y: -40.75 })
  assert.deepEqual(areaSize(moved), { x: 12.25, y: -40.75, width: 14, height: 14 })
})

test('polygon vertices can be dragged and invalid intersections rejected', () => {
  const polygon = {
    kind: 'Polygon' as const,
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ],
  }
  assert.ok(validShape(dragShape(polygon, '0', polygon.points[0], { x: -1, y: -1 })))
  assert.ok(!validShape(dragShape(polygon, '0', polygon.points[0], { x: 6, y: 16 })))
  const moved = updateSize(polygon, { x: 10, y: 12 })
  assert.deepEqual(areaSize(moved), { x: 10, y: 12, width: 10, height: 10 })
})

test('editing one corner of a concave exclusion preserves the others and updates fit', () => {
  const shape = {
    kind: 'Polygon' as const,
    points: [
      { x: 0, y: -92 },
      { x: 25, y: -92 },
      { x: 25, y: -88 },
      { x: 12, y: -86 },
      { x: 0, y: -88 },
    ],
  }
  const fits = (hole: Shape) =>
    measure(mark, engravingArea({ ...exampleSurface, exclusions: [hole] }, sector), {} as Fonts).valid
  const changed = moveCorner(shape, 3, { x: 12, y: -83.25 })
  assert.equal(changed.kind, 'Polygon')
  assert.equal(changed.points[3].y, -83.25)
  assert.equal(shape.points[3].y, -86)
  assert.deepEqual(
    changed.points.filter((_, i) => i !== 3),
    shape.points.filter((_, i) => i !== 3),
  )
  assert.ok(fits(shape))
  assert.ok(!fits(changed))
  assert.ok(!validShape(moveCorner(shape, 3, shape.points[2])))
})

test('draw a sector clockwise across twelve and edit individual handles', () => {
  const arc = drawSector(polar(70, -60), polar(100, 60))!
  assert.ok(Math.abs(arc.sweep - 120) < 1e-8 && Math.abs(arc.angle) < 1e-8)
  assert.equal(dragSector(sector, 'inner', polar(70, 0), polar(50, 0)).inner, 50)
  const extended = dragSector(sector, 'end', polar(85, 60), polar(85, 90))
  assert.equal(extended.sweep, 150)
  assert.equal(extended.angle, 15)
  assert.equal(dragSector(sector, 'move', polar(85, 170), polar(85, -170)).angle, 20)
})

test('scale by distance or four points with a fitted center, rejecting degenerate inputs', () => {
  const scale = calibrate(
    {
      pixels: [
        { x: 0, y: 0 },
        { x: 300, y: 400 },
      ],
      mm: 100,
    },
    1600,
    1600,
  )
  assert.equal(scale.estimatedMmPerPixel, 0.2)
  const fit = calibrate({ pixels, mm: 110 }, 1600, 1600)
  assert.ok(Math.abs(fit.estimatedMmPerPixel - 0.1904) < 0.0001)
  assert.ok(Math.hypot(fit.fittedCenterPx[0] - 800, fit.fittedCenterPx[1] - 807.9) < 1)
  assert.throws(() => calibrate({ pixels: [pixels[0], pixels[0]], mm: 1 }, 1600, 1600))
  assert.throws(() => calibrate({ pixels: [1, 2, 3, 4].map((x) => ({ x, y: 1 })), mm: 1 }, 1600, 1600))
})

test('photo points stay on the image when changing scale and saving a custom template', () => {
  const next = reproject(draft, { pixels, mm: 110 })
  const original = toPhoto(draft.boundary!.points[0], frame(draft).calibration)
  const design = { surface: next.surface, sector, layers: [mark] }
  const saved = openProject(JSON.stringify({ version: 2, template: 'photo', design }))
  const restored = toPhoto(saved.surface.boundary!.points[0], frame(saved.surface).calibration)
  assert.ok(Math.hypot(original[0] - restored[0], original[1] - restored[1]) < 1e-8)
  const placement = measure(mark, engravingArea(next.surface, sector), {} as Fonts)
  assert.throws(() => artworkSvg([placement], draft))
  assert.throws(() => artworkSvg([placement], { ...next.surface, boundary: null }))
  assert.equal(placement.bounds!.width, 18)
  assert.match(artworkSvg([placement], saved.surface), /M3,-85h18/)
})

test('outer clearance shrinks the area and expands a circular exclusion', () => {
  const surface: Surface = {
    ...draft,
    clearance: 2,
    exclusions: [
      {
        kind: 'Circle',
        points: [
          { x: 0, y: 0 },
          { x: 5, y: 0 },
        ],
      },
    ],
  }
  const area = engravingArea(surface, sector)
  const contains = (x: number) => area.contains(new paper.Point(x, 0))
  assert.equal(contains(6.9), false)
  assert.equal(contains(7.1), true)
  assert.equal(contains(87.9), true)
  assert.equal(contains(88.1), false)
  assert.ok(engravingArea({ ...surface, clearance: 100 }, sector).isEmpty())
})

test('an exclusion in a widened sector rejects a shape over the photographed bore', () => {
  const [center] = frame(exampleSurface).points
  const area = engravingArea(
    {
      ...exampleSurface,
      clearance: 1,
      exclusions: [{ kind: 'Circle', points: [center, { x: center.x + 7, y: center.y }] }],
    },
    { ...sector, inner: 40 },
  )
  assert.ok(!measure({ ...mark, ...center }, area, {} as Fonts).valid)
  assert.ok(measure(mark, area, {} as Fonts).valid)
})

test('a full ring has no clearance seam at twelve o’clock', () => {
  const ring = engravingArea({ ...exampleSurface, clearance: 1 }, { ...sector, sweep: 360 })
  for (const y of [-85, 85]) assert.ok(ring.contains(new paper.Point(0, y)))
  assert.ok(!ring.contains(new paper.Point(0, 0)))
})
