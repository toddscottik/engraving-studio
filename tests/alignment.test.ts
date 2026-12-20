import assert from 'node:assert/strict'
import { test } from 'node:test'
import { alignMove, guidePosition, rulerTicks, type Guide } from '../src/geometry/alignment.ts'
import { artworkSvg, openProject, serializeProject } from '../src/project/files.ts'
import { measure, type Artwork, type Fonts } from '../src/geometry/geometry.ts'
import { engravingArea, exampleSurface } from '../src/geometry/surface.ts'

const sector = { inner: 70, outer: 100, angle: 0, sweep: 120 }
const area = engravingArea(exampleSurface, sector)
const layer: Artwork = {
  id: 'mark',
  name: 'mark',
  type: 'svg',
  color: '#ffffff',
  x: 0,
  y: -85,
  rotation: 0,
  scale: 1,
  paths: ['M-9 -1.5H9V1.5H-9Z'],
}
const place = (mark: Artwork) => measure(mark, area, {} as Fonts)
const guides: Guide[] = [
  { axis: 'x', position: 12.35 },
  { axis: 'y', position: -85.2 },
]

test('ruler zero and negative ticks track a panned origin across zoom levels', () => {
  for (const unit of [0.001, 0.05, 0.4, 1, 16]) {
    const start = -341.25 * unit
    const ticks = rulerTicks(start, 800, unit)
    const labels = ticks.filter((t) => t.length === 9)
    assert.ok(labels[0].value < 0)
    assert.ok(labels[1].pixel - labels[0].pixel >= 47.99)
    assert.ok(Math.abs(ticks.find((t) => t.value === 0)!.pixel - 341.25) < 1e-8)
  }
  assert.equal(guidePosition(0.41, 0.1, false), 0)
  assert.equal(guidePosition(0.41, 0.1, true), 0.41)
})

test('artwork centers and edges snap to exact independent positions within a screen-space tolerance', () => {
  const { bounds } = place(layer)
  const center = alignMove(layer, bounds, { x: 11, y: 0 }, guides, 0.4)
  assert.deepEqual(center, { position: { x: 12.35, y: -85.2 }, hits: [0, 1] })
  const edge = alignMove(layer, bounds, { x: 4, y: 0 }, guides, 0.4)
  assert.equal(place({ ...layer, ...edge.position }).bounds!.right, 12.35)
  const zoomed = alignMove(layer, bounds, { x: 11, y: 0 }, guides, 0.1)
  assert.deepEqual(zoomed, { position: { x: 11, y: -85.2 }, hits: [1] })
  assert.deepEqual(alignMove(layer, bounds, { x: 11, y: 0 }, [], 0.4).position, { x: 11, y: -85 })
})

test('rotated, off-center artwork keeps its visible edge on the closest guide', () => {
  const rotated = { ...layer, rotation: 23, paths: ['M0 0H18V3H0Z'] }
  const targets: Guide[] = [
    { axis: 'x', position: 12 },
    { axis: 'x', position: 12.35 },
  ]
  const moved = alignMove(rotated, place(rotated).bounds, { x: -4.19, y: 0 }, targets, 0.4)
  assert.deepEqual(moved.hits, [1])
  assert.ok(Math.abs(place({ ...rotated, ...moved.position }).bounds!.right - 12.35) < 1e-9)
})

test('project guides persist separately from SVG paths and old projects remain valid', () => {
  const design = { surface: exampleSurface, sector, layers: [layer] }
  assert.equal(openProject(serializeProject(design)).guides, undefined)
  const reopened = openProject(serializeProject({ ...design, guides }))
  assert.deepEqual(reopened.guides, guides)
  assert.equal(artworkSvg([place(reopened.layers[0] as Artwork)]), artworkSvg([place(layer)]))
  assert.throws(() =>
    openProject(
      JSON.stringify({
        ...JSON.parse(serializeProject(design)),
        design: { ...design, guides: [{ axis: 'z', position: 1 }] },
      }),
    ),
  )
})
