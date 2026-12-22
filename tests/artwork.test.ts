import assert from 'node:assert/strict'
import { test } from 'node:test'
import paper from 'paper'
import { measure, resizeGraphic, sectorPath, type Artwork, type Fonts } from '../src/geometry/geometry.ts'
import { expandStroke } from '../src/project/svg.ts'
import { artworkSvg } from '../src/project/files.ts'

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 0.0001, `${actual} differs from ${expected}`)
}

const sector = sectorPath({ inner: 70, outer: 100, angle: 0, sweep: 120 })
const fonts = {} as Fonts
const stroke = expandStroke(new paper.CompoundPath('M-15 0H15'), 2)
const mark: Artwork = {
  type: 'svg',
  name: 'mark.svg',
  paths: [stroke.pathData],
  rotation: 0,
  scale: 1,
  id: '1',
  x: 0,
  y: -72,
  color: '#ffffff',
}

test('measure rejects point and line paths without fill while accepting expanded strokes', () => {
  const strokeLayer = { ...mark, paths: [expandStroke(new paper.CompoundPath('M-15 0H15'), 2).pathData] }
  assert.ok(measure(strokeLayer, sector, fonts).valid)
  for (const path of ['M0 0', 'M0 0H2']) {
    const result = measure({ ...mark, paths: [path] }, sector, fonts)
    assert.equal(result.valid, false, path)
    assert.match(result.error, /artwork/i)
  }
})

test('opposite winding cancels only where contours overlap', () => {
  const squares = measure({ ...mark, y: -85, paths: ['M0 0H2V2H0Z M4 0V2H6V0Z'] }, sector, fonts)
  assert.ok(squares.valid)
  assert.ok(artworkSvg([squares]).includes(squares.paths[0]))
  const cancelled = measure({ ...mark, y: -85, paths: ['M0 0H2V2H0Z M0 0V2H2V0Z'] }, sector, fonts)
  assert.equal(cancelled.valid, false)
})

test('a rotated stroke crosses the ring even when its centerline fits', () => {
  assert.ok(measure(mark, sector, fonts).valid)
  const rotated = { ...mark, rotation: 12 }
  const angle = (rotated.rotation * Math.PI) / 180
  // Distance from the item origin to the infinite line through the stroke.
  assert.ok(Math.abs(rotated.y * Math.cos(angle)) > 70)
  const result = measure(rotated, sector, fonts)
  assert.equal(result.outside.length, 1)
  const hatch = new paper.CompoundPath(result.outside[0])
  assert.ok(hatch.bounds.left > 0 && hatch.bounds.top >= -70)
  assert.ok(Math.abs(hatch.area) > 0 && Math.abs(hatch.area) < 5)
  assert.throws(() => artworkSvg([result]), /Invalid placement/)
  const corrected = measure({ ...rotated, y: -85 }, sector, fonts)
  assert.ok(artworkSvg([corrected]).includes(corrected.paths[0]))
})

test('open caps, a curved stroke and a closed contour preserve the visible ink', () => {
  near(stroke.bounds.width, 30)
  near(stroke.bounds.height, 2)
  const line = new paper.CompoundPath('M-15 0H15')
  const nearTip = new paper.Point(15.8, 0.8)
  assert.ok(expandStroke(line, 2, 'square').contains(nearTip))
  assert.ok(!expandStroke(line, 2, 'round').contains(nearTip))
  const arc = expandStroke(new paper.CompoundPath('M0 0Q5 10 10 0'), 2, 'round', 'round')
  assert.ok(arc.contains(new paper.Point(5, 5)))
  assert.ok(!arc.contains(new paper.Point(5, 0)))
  const frame = expandStroke(new paper.CompoundPath('M-5 -5H5V5H-5Z'), 2)
  assert.ok(frame.contains(new paper.Point(5, 0)))
  assert.ok(!frame.contains(new paper.Point(0, 0)))
  const hole = new paper.Path.Circle(new paper.Point(0, -85), 3)
  assert.ok(measure({ ...mark, paths: [frame.pathData], y: -85 }, sector.subtract(hole), fonts).valid)
})

test('resize projects along a rotated diagonal and fixes the opposite corner', () => {
  const box = new paper.Rectangle(-3, -2, 18, 6)
  const layer = { ...mark, rotation: 90, scale: 2 }
  const resized = resizeGraphic(layer, box, 3, { x: -3, y: 9 })
  assert.equal(resized.scale, 3)
  assert.ok(Math.abs(resized.x + 1) < 1e-8)
  assert.ok(Math.abs(resized.y - (layer.y + 1.5)) < 1e-8)
  assert.equal(resizeGraphic(layer, box, 0, { x: -20, y: 60 }).scale, 0.01)
  assert.equal(resizeGraphic(layer, box, 1, { x: 2000, y: 6000 }).scale, 100)
})

test('an 18 mm mark exports in its off-center position', () => {
  const measured = measure({ ...mark, scale: 0.6, x: 12, y: -85 }, sector, fonts)
  const data = artworkSvg([measured]).match(/<path d="([^"]+)"/)![1]
  const { bounds } = new paper.CompoundPath(data)
  near(bounds.width, 18)
  near(bounds.center.x, 12)
  near(bounds.center.y, -85)
})
