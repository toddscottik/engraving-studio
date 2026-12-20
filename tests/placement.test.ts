import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { PDFArray, PDFDocument, PDFRawStream, PrintScaling } from 'pdf-lib'
import paper from 'paper'
import { measure, type Artwork, type Fonts } from '../src/geometry/geometry.ts'
import { artworkSvg } from '../src/export/output.ts'
import { chainringOutline, placementPdf, placementPlan } from '../src/export/placement.ts'
import { engravingArea, exampleSurface, type Surface } from '../src/geometry/surface.ts'
import reference from '../references/chainring/template.json' with { type: 'json' }

const sector = { inner: 70, outer: 100, angle: 0, sweep: 120 }
const mark: Artwork = {
  type: 'svg',
  id: 'mark',
  name: 'mark.svg',
  paths: ['M-15 -2.5H15V2.5H-15Z'],
  x: 12,
  y: -85,
  rotation: 0,
  color: '#F58F74',
  scale: 0.6,
}
const area = engravingArea(exampleSurface, sector)
const placed = measure(mark, area, {} as Fonts)
const mm = (points: number) => (points * 25.4) / 72
function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 0.0001, actual + ' != ' + expected)
}

test('glare cannot break a tooth, dent a bore or interrupt the center opening', () => {
  const [outside, opening, ...bores] = chainringOutline.paths.map((d) => new paper.Path(d))
  const [cx, cy] = reference.calibration.fittedCenterPx
  const center = new paper.Point(cx, cy)
  assert.ok(outside.closed && opening.closed)
  assert.equal(opening.getIntersections(opening).length, 0)
  assert.equal(outside.getIntersections(outside).length, 0)
  const tips = outside.getIntersections(new paper.Path.Circle(center, 608))
  assert.equal(tips.length, 2 * 56)
  near(outside.bounds.center.x, cx)
  near(outside.bounds.center.y, cy)
  near(opening.bounds.left, 516)
  near(opening.bounds.right, 1116)
  Object.values(reference.calibration.holeCentersPx).forEach(([x, y], i) => {
    near(bores[i].bounds.center.x, x)
    near(bores[i].bounds.center.y, y)
    near(bores[i].bounds.width, bores[i].bounds.height)
  })
})

test('A3 holds the full ring and all four targets at their photographed positions', () => {
  const { sheet, targets, origin, photo, scale } = placementPlan([placed], exampleSurface)
  assert.deepEqual(sheet, { name: 'A3', width: 297, height: 420 })
  const rim = chainringOutline.bounds
  assert.ok(photo.x + rim.left * scale > 16 && photo.x + rim.right * scale < sheet.width - 16)
  assert.ok(photo.y + rim.top * scale > 54 && photo.y + rim.bottom * scale < sheet.height - 64)
  const {
    fittedCenterPx: [cx, cy],
    estimatedMmPerPixel,
    holeCentersPx,
  } = reference.calibration
  assert.equal(targets.length, 4)
  Object.values(holeCentersPx).forEach(([x, y], i) => {
    near(targets[i].x - origin.x, (x - cx) * estimatedMmPerPixel)
    near(targets[i].y - origin.y, (y - cy) * estimatedMmPerPixel)
  })
})

test('the PDF stream places the 18 mm mark at the SVG offset without page scaling', async () => {
  const bytes = await placementPdf([placed], exampleSurface)
  const doc = await PDFDocument.load(bytes)
  assert.equal(doc.getPageCount(), 1)
  assert.equal(doc.catalog.getOrCreateViewerPreferences().getPrintScaling(), PrintScaling.None)
  const page = doc.getPage(0)
  near(mm(page.getWidth()), 297)
  near(mm(page.getHeight()), 420)
  const content = page.node.Contents()
  assert.ok(content instanceof PDFArray)
  const stream = content
    .asArray()
    .map((ref) => {
      const raw = doc.context.lookup(ref)
      assert.ok(raw instanceof PDFRawStream)
      return inflateSync(raw.getContents()).toString()
    })
    .join('\n')
  const fill = stream.split('q\n').find((block) => block.includes('0 0 0 rg'))!
  const transforms = Array.from(fill.matchAll(/^(.+) cm$/gm), (m) => m[1].split(' ').map(Number))
  const { origin } = placementPlan([placed], exampleSurface)
  near(mm(transforms[0][4]), origin.x)
  near(mm(page.getHeight() - transforms[0][5]), origin.y)
  const [sx, , , sy] = transforms.at(-1)!
  near(mm(sx), 1)
  near(mm(sy), -1)
  const svg = artworkSvg([placed], exampleSurface)
  const box = new paper.CompoundPath(svg.match(/<path d="([^"]+)"/)![1]).bounds
  const points = Array.from(fill.matchAll(/^([-\d.]+) ([-\d.]+) [ml]$/gm), (m) => [
    mm(+m[1] * sx),
    mm(-m[2] * sy),
  ])
  near(Math.min(...points.map((p) => p[0])), box.left)
  near(Math.max(...points.map((p) => p[0])), box.right)
  near(Math.min(...points.map((p) => p[1])), box.top)
  near(Math.max(...points.map((p) => p[1])), box.bottom)
  const segments = Array.from(stream.matchAll(/^([\d.]+) ([\d.]+) m\n([\d.]+) ([\d.]+) l$/gm))
  assert.ok(segments.some(([, x, y, end, other]) => y === other && Math.abs(mm(+end - +x) - 100) < 0.0001))
})

test('custom sheets retain the photo scale, reference alignment and print limits', async () => {
  const surface: Surface = {
    photo: { name: 'test.png', src: 'data:image/png;base64,AA==', width: 1200, height: 800 },
    reference: {
      pixels: [
        { x: 100, y: 400 },
        { x: 1100, y: 400 },
      ],
      mm: 100,
    },
    boundary: {
      kind: 'Rectangle',
      points: [
        { x: -45, y: -25 },
        { x: 45, y: 25 },
      ],
    },
    exclusions: [],
    clearance: 0,
  }
  const layer = measure({ ...mark, y: 0 }, engravingArea(surface, sector), {} as Fonts)
  const small = placementPlan([layer], surface)
  assert.equal(small.sheet.name, 'A4')
  assert.equal(small.photo.width, 120)
  near(small.targets[1].x - small.targets[0].x, 100)
  surface.reference!.mm = 600
  const large = placementPlan([layer], surface)
  assert.equal(large.sheet.name, 'Custom')
  assert.equal(large.photo.width, 720)
  assert.ok(large.sheet.width > 720)
  surface.reference!.mm = 5000
  assert.throws(() => placementPlan([layer], surface), /page limit/)
  await assert.rejects(placementPdf([layer], { ...surface, reference: undefined }), /scale/)
  await assert.rejects(placementPdf([layer], { ...surface, boundary: null }), /engraving area/)
  await assert.rejects(
    placementPdf([measure({ ...mark, y: -68 }, area, {} as Fonts)], exampleSurface),
    /Invalid placement/,
  )
})
