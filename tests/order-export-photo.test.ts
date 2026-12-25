import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PDFDocument, PrintScaling } from 'pdf-lib'
import { measure, type Artwork, type Fonts, type Measured } from '../src/geometry/geometry.ts'
import { engravingArea, frame, type Surface } from '../src/geometry/surface.ts'
import {
  maxPlacementPhotoDimension as placementMaxDimension,
  maxPlacementPhotoPixels as placementMaxPixels,
  placementPdf,
  placementPlan,
} from '../src/export/placement.ts'
import {
  decodeArchivedPhoto as exportedDecodeArchivedPhoto,
  orderPlacementPdf,
  maxPlacementPhotoDimension as orderMaxDimension,
  maxPlacementPhotoPixels as orderMaxPixels,
} from '../src/export/order.ts'
import {
  assertArchivedPhotoDimensions,
  assertPlacementPhotoBudget,
  decodeArchivedPhoto,
  inspectRasterPhoto,
  maxPlacementPhotoDimension,
  maxPlacementPhotoPixels,
  orientedPhotoDimensions,
  type ExifOrientation,
} from '../src/export/photo.ts'
import {
  PDF_COLOR_INK,
  PDF_COLOR_NAVY,
  PDF_COLOR_RULE,
  mmToPt,
  pdfCrossMarkers,
  pdfExtGStateAlpha,
  pdfFilledBounds,
  pdfImageCount,
  pdfImageDraws,
  pdfImageMetadata,
  pdfMatrixPointToPageMm,
  pdfPageContentStream,
  pdfPageSizeMm,
  pdfSegmentsPageMm,
  pdfStrokedBounds,
  type PdfBounds,
  type PdfImageDraw,
} from './export-inspection.ts'
import { makeJpeg, makePng, photoDataUrl } from './export-photo-fixtures.ts'

const markArtwork: Artwork = {
  type: 'svg',
  id: 'mark',
  name: 'mark.svg',
  paths: ['M-2 -0.25H2V0.25H-2Z'],
  x: 0,
  y: 0,
  rotation: 0,
  color: '#FFFFFF',
  scale: 1,
}

function near(actual: number, expected: number, tolerance = 0.001, label = ''): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label ? `${label}: ` : ''}${actual} != ${expected} (tolerance ${tolerance})`,
  )
}

function nearPoint(
  actual: { x: number; y: number },
  expected: { x: number; y: number },
  tolerance = 0.001,
  label = '',
): void {
  near(actual.x, expected.x, tolerance, `${label} x`)
  near(actual.y, expected.y, tolerance, `${label} y`)
}

function syntheticSurface(options: {
  archivedWidth: number
  archivedHeight: number
  bytes: Uint8Array
  type: 'png' | 'jpeg'
}): Surface {
  const cx = options.archivedWidth / 2
  const cy = options.archivedHeight / 2
  const dx = options.archivedWidth / 4
  const dy = options.archivedHeight / 4
  const radius = Math.hypot(dx, dy)
  const surface: Surface = {
    photo: {
      name: `photo.${options.type}`,
      src: photoDataUrl(options.bytes, options.type),
      width: options.archivedWidth,
      height: options.archivedHeight,
    },
    reference: {
      pixels: [
        { x: cx - dx, y: cy - dy },
        { x: cx + dx, y: cy - dy },
        { x: cx + dx, y: cy + dy },
        { x: cx - dx, y: cy + dy },
      ],
      mm: 2 * radius,
    },
    exclusions: [],
    clearance: 0,
  }
  const frameData = frame(surface)
  surface.boundary = {
    kind: 'Rectangle',
    points: [
      { x: frameData.offset.x, y: frameData.offset.y },
      { x: frameData.offset.x + frameData.width, y: frameData.offset.y + frameData.height },
    ],
  }
  return surface
}

function syntheticFixture(options: {
  rawWidth: number
  rawHeight: number
  archivedWidth: number
  archivedHeight: number
  bytes: Uint8Array
  type: 'png' | 'jpeg'
}): { surface: Surface; measured: Measured[]; plan: ReturnType<typeof placementPlan> } {
  const surface = syntheticSurface(options)
  const area = engravingArea(surface, { inner: 1, outer: 2, angle: 0, sweep: 1 })
  const measured = [measure(markArtwork, area, {} as Fonts)]
  assert.equal(measured[0].valid, true, measured[0].error)
  return { surface, measured, plan: placementPlan(measured, surface) }
}

// Standard EXIF orientation mapping of raw coordinates (0..W, 0..H) into
// display coordinates (0..orientedWidth, 0..orientedHeight), y down.
function orientedDisplayPoint(
  orientation: ExifOrientation,
  rawX: number,
  rawY: number,
  rawWidth: number,
  rawHeight: number,
): { x: number; y: number } {
  switch (orientation) {
    case 1:
      return { x: rawX, y: rawY }
    case 2:
      return { x: rawWidth - rawX, y: rawY }
    case 3:
      return { x: rawWidth - rawX, y: rawHeight - rawY }
    case 4:
      return { x: rawX, y: rawHeight - rawY }
    case 5:
      return { x: rawY, y: rawX }
    case 6:
      return { x: rawHeight - rawY, y: rawX }
    case 7:
      return { x: rawHeight - rawY, y: rawWidth - rawX }
    case 8:
      return { x: rawY, y: rawWidth - rawX }
  }
}

function expectedUnitCorner(
  orientation: ExifOrientation,
  rawWidth: number,
  rawHeight: number,
  plan: ReturnType<typeof placementPlan>,
  u: number,
  v: number,
): { x: number; y: number } {
  const rawX = u * rawWidth
  const rawY = (1 - v) * rawHeight
  const display = orientedDisplayPoint(orientation, rawX, rawY, rawWidth, rawHeight)
  const oriented = orientedPhotoDimensions({ width: rawWidth, height: rawHeight, orientation })
  return {
    x: plan.photo.x + (display.x / oriented.width) * plan.photo.width,
    y: plan.photo.y + (display.y / oriented.height) * plan.photo.height,
  }
}

function roundedBounds(bounds: PdfBounds) {
  return {
    width: Number(bounds.width.toFixed(3)),
    height: Number(bounds.height.toFixed(3)),
    centerX: Number(bounds.centerX.toFixed(3)),
    centerY: Number(bounds.centerY.toFixed(3)),
  }
}

function geometrySignature(
  stream: string,
  pageHeight: number,
  plan: ReturnType<typeof placementPlan>,
): string {
  const crosses = pdfCrossMarkers(stream, pageHeight)
    .map((marker) => ({
      x: Number(marker.x.toFixed(3)),
      y: Number(marker.y.toFixed(3)),
      radius: Number(marker.radius.toFixed(3)),
    }))
    .sort((left, right) => left.x - right.x || left.y - right.y)
  const ink = pdfFilledBounds(stream, PDF_COLOR_INK, pageHeight)
    .map(roundedBounds)
    .sort((left, right) => left.centerX - right.centerX || left.centerY - right.centerY)
  const rule = pdfStrokedBounds(stream, PDF_COLOR_RULE, pageHeight)
    .filter(
      (bounds) =>
        Math.abs(bounds.width - plan.photo.width) < 0.01 &&
        Math.abs(bounds.height - plan.photo.height) < 0.01,
    )
    .map(roundedBounds)
  const bar = pdfSegmentsPageMm(stream, pageHeight).find(
    (segment) =>
      segment.strokeColor === PDF_COLOR_NAVY &&
      Math.abs(Math.abs(segment.to.x - segment.from.x) - 100) < 0.001 &&
      Math.abs(segment.from.y - segment.to.y) < 0.001,
  )
  assert.ok(bar, '100 mm scale bar present')
  return JSON.stringify({
    crosses,
    ink,
    rule,
    bar: {
      fromX: Number(Math.min(bar.from.x, bar.to.x).toFixed(3)),
      toX: Number(Math.max(bar.from.x, bar.to.x).toFixed(3)),
      y: Number(bar.from.y.toFixed(3)),
    },
  })
}

function verifyCommonOrientationGeometry(
  document: PDFDocument,
  stream: string,
  plan: ReturnType<typeof placementPlan>,
): void {
  const pageHeight = plan.sheet.height
  near(pdfPageSizeMm(document).width, plan.sheet.width, 0.001, 'page width')
  near(pdfPageSizeMm(document).height, plan.sheet.height, 0.001, 'page height')
  assert.equal(document.getCreationDate()?.toISOString(), '2000-01-01T00:00:00.000Z')
  assert.equal(document.getModificationDate()?.toISOString(), '2000-01-01T00:00:00.000Z')
  assert.equal(document.catalog.getOrCreateViewerPreferences().getPrintScaling(), PrintScaling.None)
  assert.equal(pdfImageCount(document), 1)

  const crosses = pdfCrossMarkers(stream, pageHeight)
  assert.equal(crosses.length, 5)
  const origin = crosses.find(
    (candidate) => Math.hypot(candidate.x - plan.origin.x, candidate.y - plan.origin.y) < 0.002,
  )
  assert.ok(origin, 'origin cross at archived position')
  near(origin.radius, 6, 0.001, 'origin cross radius')
  for (const [index, target] of plan.targets.entries()) {
    const marker = crosses.find(
      (candidate) => Math.hypot(candidate.x - target.x, candidate.y - target.y) < 0.002,
    )
    assert.ok(marker, `target ${index} cross at archived position`)
    near(marker.radius, 3.8, 0.001, `target ${index} radius`)
  }

  const ink = pdfFilledBounds(stream, PDF_COLOR_INK, pageHeight)
  assert.equal(ink.length, 1)
  near(ink[0].width, 4, 0.001, 'artwork width')
  near(ink[0].height, 0.5, 0.001, 'artwork height')
  nearPoint(
    { x: ink[0].centerX, y: ink[0].centerY },
    { x: plan.origin.x, y: plan.origin.y },
    0.001,
    'artwork center',
  )
  const borders = pdfStrokedBounds(stream, PDF_COLOR_RULE, pageHeight).filter(
    (bounds) =>
      Math.abs(bounds.width - plan.photo.width) < 0.01 && Math.abs(bounds.height - plan.photo.height) < 0.01,
  )
  assert.equal(borders.length, 1, 'photo bounds border unchanged')
}

function verifyImageTransform(
  document: PDFDocument,
  draw: PdfImageDraw,
  stream: string,
  options: {
    orientation: ExifOrientation
    rawWidth: number
    rawHeight: number
    plan: ReturnType<typeof placementPlan>
    filter: string
  },
): void {
  const pageHeight = options.plan.sheet.height
  const pageWidth = options.plan.sheet.width
  near(pdfPageSizeMm(document).width, pageWidth, 0.001, 'page width')
  near(pdfPageSizeMm(document).height, pageHeight, 0.001, 'page height')
  const metadata = pdfImageMetadata(document)
  assert.equal(metadata.length, 1)
  assert.equal(metadata[0].width, options.rawWidth, 'raw XObject width')
  assert.equal(metadata[0].height, options.rawHeight, 'raw XObject height')
  assert.equal(metadata[0].filter, options.filter)

  for (const corner of [
    { u: 0, v: 0, label: 'raw bottom-left' },
    { u: 1, v: 0, label: 'raw bottom-right' },
    { u: 0, v: 1, label: 'raw top-left' },
    { u: 1, v: 1, label: 'raw top-right' },
  ]) {
    const actual = pdfMatrixPointToPageMm(draw.matrix, corner, pageHeight)
    const expected = expectedUnitCorner(
      options.orientation,
      options.rawWidth,
      options.rawHeight,
      options.plan,
      corner.u,
      corner.v,
    )
    nearPoint(actual, expected, 0.001, `${corner.label} orientation ${options.orientation}`)
  }
  for (const graphicsState of draw.graphicsStates) {
    assert.equal(pdfExtGStateAlpha(document, graphicsState), 0.22, `${graphicsState} ca must be 0.22`)
  }
  assert.ok(draw.graphicsStates.length >= 1, 'image draw has opacity ExtGState')
  assert.equal(/\bDo\n/.test(stream), true)
}

test('JPEG EXIF orientations 1-8 (little- and big-endian APP1) map raw image space to the archived box', async () => {
  const rawWidth = 40
  const rawHeight = 20
  const geometryByArchivedDims = new Map<string, string>()

  for (const endian of ['little', 'big'] as const) {
    for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8] as ExifOrientation[]) {
      const archivedWidth = orientation >= 5 ? rawHeight : rawWidth
      const archivedHeight = orientation >= 5 ? rawWidth : rawHeight
      const label = `orientation ${orientation} ${endian}-endian`
      const bytes = makeJpeg({ width: rawWidth, height: rawHeight, orientation, endian })
      const metadata = decodeArchivedPhoto(photoDataUrl(bytes, 'jpeg'))
      assert.ok(metadata, label)
      assert.equal(metadata.type, 'jpeg')
      assert.equal(metadata.width, rawWidth, label)
      assert.equal(metadata.height, rawHeight, label)
      assert.equal(metadata.orientation, orientation, label)
      assertArchivedPhotoDimensions(metadata, archivedWidth, archivedHeight)
      assert.deepEqual(orientedPhotoDimensions(metadata), {
        width: archivedWidth,
        height: archivedHeight,
      })

      const { surface, measured, plan } = syntheticFixture({
        rawWidth,
        rawHeight,
        archivedWidth,
        archivedHeight,
        bytes,
        type: 'jpeg',
      })
      const pdf = await orderPlacementPdf(measured, surface)
      const document = await PDFDocument.load(pdf, { updateMetadata: false })
      const stream = pdfPageContentStream(document)
      assert.equal(document.getTitle(), 'Engraving placement - actual size')
      assert.equal(document.getCreator(), 'Engraving Studio')
      verifyCommonOrientationGeometry(document, stream, plan)
      const draws = pdfImageDraws(stream)
      assert.equal(draws.length, 1, label)
      if (orientation === 1) {
        // Orientation 1 keeps the existing drawImage path: composed translate+scale cm operators.
        assert.ok(draws[0].matrices.length >= 2, label)
        near(draws[0].matrix[0], mmToPt(plan.photo.width), 0.0001, `${label} matrix a`)
        near(draws[0].matrix[1], 0, 0.0001, `${label} matrix b`)
        near(draws[0].matrix[2], 0, 0.0001, `${label} matrix c`)
        near(draws[0].matrix[3], mmToPt(plan.photo.height), 0.0001, `${label} matrix d`)
        near(draws[0].matrix[4], mmToPt(plan.photo.x), 0.0001, `${label} matrix e`)
        near(
          draws[0].matrix[5],
          mmToPt(plan.sheet.height - plan.photo.y - plan.photo.height),
          0.0001,
          `${label} matrix f`,
        )
      } else {
        // Orientations 2-8 apply one raw PDF affine matrix over the unchanged raw XObject.
        assert.equal(draws[0].matrices.length, 1, label)
      }
      verifyImageTransform(document, draws[0], stream, {
        orientation,
        rawWidth,
        rawHeight,
        plan,
        filter: '/DCTDecode',
      })

      const signature = geometrySignature(stream, plan.sheet.height, plan)
      const dimsKey = `${archivedWidth}x${archivedHeight}`
      const previous = geometryByArchivedDims.get(dimsKey)
      if (previous === undefined) geometryByArchivedDims.set(dimsKey, signature)
      else assert.equal(signature, previous, `${label} geometry unchanged relative to same archived dims`)
    }
  }

  // Deterministic bytes for an oriented photo across calls more than a second apart.
  const orientedBytes = makeJpeg({ width: rawWidth, height: rawHeight, orientation: 6 })
  const fixture = syntheticFixture({
    rawWidth,
    rawHeight,
    archivedWidth: rawHeight,
    archivedHeight: rawWidth,
    bytes: orientedBytes,
    type: 'jpeg',
  })
  const first = await orderPlacementPdf(fixture.measured, fixture.surface)
  await new Promise((resolve) => setTimeout(resolve, 1100))
  const second = await orderPlacementPdf(fixture.measured, fixture.surface)
  assert.equal(Buffer.compare(Buffer.from(first), Buffer.from(second)), 0)
})

test('PNG eXIf orientation 6/8 applies the same oriented transform and missing/invalid EXIF defaults to 1', async () => {
  const rawWidth = 40
  const rawHeight = 20
  for (const [orientation, endian] of [
    [6, 'little'],
    [8, 'big'],
  ] as Array<[ExifOrientation, 'little' | 'big']>) {
    const label = `PNG eXIf orientation ${orientation} ${endian}-endian`
    const bytes = makePng({ width: rawWidth, height: rawHeight, orientation, endian })
    const metadata = decodeArchivedPhoto(photoDataUrl(bytes, 'png'))
    assert.ok(metadata, label)
    assert.equal(metadata.type, 'png')
    assert.equal(metadata.width, rawWidth, label)
    assert.equal(metadata.height, rawHeight, label)
    assert.equal(metadata.orientation, orientation, label)
    const { surface, measured, plan } = syntheticFixture({
      rawWidth,
      rawHeight,
      archivedWidth: rawHeight,
      archivedHeight: rawWidth,
      bytes,
      type: 'png',
    })
    const pdf = await orderPlacementPdf(measured, surface)
    const document = await PDFDocument.load(pdf, { updateMetadata: false })
    const stream = pdfPageContentStream(document)
    verifyCommonOrientationGeometry(document, stream, plan)
    const draws = pdfImageDraws(stream)
    assert.equal(draws.length, 1, label)
    assert.equal(draws[0].matrices.length, 1, label)
    verifyImageTransform(document, draws[0], stream, {
      orientation,
      rawWidth,
      rawHeight,
      plan,
      filter: '/FlateDecode',
    })
  }

  // PNG eXIf with an Exif\0\0 prefix is also parsed.
  const prefixedBytes = makePng({
    width: rawWidth,
    height: rawHeight,
    orientation: 5,
    exifPrefix: Buffer.from('Exif\0\0', 'latin1'),
  })
  const prefixedMeta = decodeArchivedPhoto(photoDataUrl(prefixedBytes, 'png'))
  assert.ok(prefixedMeta)
  assert.equal(prefixedMeta.orientation, 5)

  for (const [label, bytes] of [
    ['JPEG no EXIF', makeJpeg({ width: rawWidth, height: rawHeight })],
    [
      'JPEG invalid EXIF prefix',
      makeJpeg({
        width: rawWidth,
        height: rawHeight,
        orientation: 6,
        exifPrefix: Buffer.from('Nope\0\0', 'latin1'),
      }),
    ],
    ['JPEG out-of-range EXIF 9', makeJpeg({ width: rawWidth, height: rawHeight, orientation: 9 })],
    ['JPEG EXIF 0', makeJpeg({ width: rawWidth, height: rawHeight, orientation: 0 })],
    ['PNG no eXIf', makePng({ width: rawWidth, height: rawHeight })],
    ['PNG out-of-range eXIf 9', makePng({ width: rawWidth, height: rawHeight, orientation: 9 })],
  ] as const) {
    const type = label.startsWith('JPEG') ? 'jpeg' : 'png'
    const metadata = decodeArchivedPhoto(photoDataUrl(bytes, type))
    assert.ok(metadata, label)
    assert.equal(metadata.orientation, 1, `${label} defaults to orientation 1`)
    const { surface, measured, plan } = syntheticFixture({
      rawWidth,
      rawHeight,
      archivedWidth: rawWidth,
      archivedHeight: rawHeight,
      bytes,
      type,
    })
    const pdf = await orderPlacementPdf(measured, surface)
    const document = await PDFDocument.load(pdf, { updateMetadata: false })
    const draws = pdfImageDraws(pdfPageContentStream(document))
    assert.equal(draws.length, 1, label)
    assert.ok(draws[0].matrices.length >= 2, `${label} uses upright orientation-1 path`)
    verifyImageTransform(document, draws[0], pdfPageContentStream(document), {
      orientation: 1,
      rawWidth,
      rawHeight,
      plan,
      filter: type === 'jpeg' ? '/DCTDecode' : '/FlateDecode',
    })
  }
})

test('raw versus archived photo dimension mismatches fail before drawing, including swapped orientations', async () => {
  const rawWidth = 40
  const rawHeight = 20
  const cases: Array<{
    label: string
    orientation: ExifOrientation
    type: 'png' | 'jpeg'
    archivedWidth: number
    archivedHeight: number
  }> = [
    {
      label: 'orientation 1 raw 40x20 vs archived 20x40',
      orientation: 1,
      type: 'jpeg',
      archivedWidth: 20,
      archivedHeight: 40,
    },
    {
      label: 'orientation 4 raw 40x20 vs archived 20x40',
      orientation: 4,
      type: 'png',
      archivedWidth: 20,
      archivedHeight: 40,
    },
    {
      label: 'orientation 5 raw 40x20 vs archived 40x20',
      orientation: 5,
      type: 'jpeg',
      archivedWidth: 40,
      archivedHeight: 20,
    },
    {
      label: 'orientation 6 raw 40x20 vs archived 40x20',
      orientation: 6,
      type: 'jpeg',
      archivedWidth: 40,
      archivedHeight: 20,
    },
    {
      label: 'orientation 7 raw 40x20 vs archived 40x20',
      orientation: 7,
      type: 'png',
      archivedWidth: 40,
      archivedHeight: 20,
    },
    {
      label: 'orientation 8 raw 40x20 vs archived 40x20',
      orientation: 8,
      type: 'png',
      archivedWidth: 40,
      archivedHeight: 20,
    },
  ]
  for (const entry of cases) {
    const bytes =
      entry.type === 'jpeg'
        ? makeJpeg({ width: rawWidth, height: rawHeight, orientation: entry.orientation })
        : makePng({ width: rawWidth, height: rawHeight, orientation: entry.orientation })
    const metadata = decodeArchivedPhoto(photoDataUrl(bytes, entry.type))
    assert.ok(metadata, entry.label)
    assert.equal(metadata.orientation, entry.orientation, entry.label)
    assert.throws(
      () => assertArchivedPhotoDimensions(metadata, entry.archivedWidth, entry.archivedHeight),
      /dimensions do not match/,
      entry.label,
    )
    const fixture = syntheticFixture({
      rawWidth,
      rawHeight,
      archivedWidth: entry.archivedWidth,
      archivedHeight: entry.archivedHeight,
      bytes,
      type: entry.type,
    })
    await assert.rejects(
      orderPlacementPdf(fixture.measured, fixture.surface),
      /dimensions do not match/,
      entry.label,
    )
    await assert.rejects(
      placementPdf(fixture.measured, fixture.surface, { deterministic: true, photo: metadata }),
      /dimensions do not match/,
      entry.label,
    )
  }
  assert.throws(() => assertArchivedPhotoDimensions({ width: 40, height: 20, orientation: 1 }, 0, 20))
  assert.throws(() => assertArchivedPhotoDimensions({ width: 40, height: 20, orientation: 1 }, 40.5, 20))
})

test('R1-02: structural PNG/JPEG validation rejects header-only, truncated, empty-scan, CRC/IDAT/IEND/zlib and corrupt rasters', async () => {
  const validJpeg = makeJpeg({ width: 40, height: 20, orientation: 1 })
  const validPng = makePng({ width: 40, height: 20 })
  assert.deepEqual(inspectRasterPhoto(validJpeg, 'jpeg'), {
    type: 'jpeg',
    width: 40,
    height: 20,
    orientation: 1,
  })
  assert.deepEqual(inspectRasterPhoto(validPng, 'png'), {
    type: 'png',
    width: 40,
    height: 20,
    orientation: 1,
  })

  const badJpegs: Array<[string, Uint8Array]> = [
    ['empty bytes', Buffer.alloc(0)],
    ['SOI only', Buffer.from([0xff, 0xd8])],
    ['corrupt marker byte', Buffer.from([0xff, 0xd8, 0x12, 0x34])],
    ['header only before SOS', makeJpeg({ width: 40, height: 20, omitSos: true })],
    ['header only without EOI', makeJpeg({ width: 40, height: 20, omitSos: true, omitEoi: true })],
    ['missing EOI after scan', makeJpeg({ width: 40, height: 20, omitEoi: true })],
    ['truncated mid-scan', makeJpeg({ width: 40, height: 20 }).subarray(0, -2)],
    ['empty scan data', makeJpeg({ width: 40, height: 20, emptyScan: true })],
    ['truncated SOF segment', makeJpeg({ width: 40, height: 20 }).subarray(0, 14)],
    ['SOS before SOF', makeJpeg({ width: 40, height: 20, omitSof: true })],
    ['zero width', makeJpeg({ width: 0, height: 20 })],
    ['zero height', makeJpeg({ width: 40, height: 0 })],
    ['EOI before SOF/SOS', Buffer.from([0xff, 0xd8, 0xff, 0xd9])],
  ]
  for (const [label, bytes] of badJpegs) {
    assert.throws(() => inspectRasterPhoto(bytes, 'jpeg'), /Archived JPEG/, label)
    if (bytes.length === 0) {
      assert.equal(decodeArchivedPhoto(photoDataUrl(bytes, 'jpeg')), null, label)
    } else {
      assert.throws(() => decodeArchivedPhoto(photoDataUrl(bytes, 'jpeg')), /Archived JPEG/, label)
    }
  }

  const badPngs: Array<[string, Uint8Array]> = [
    ['empty bytes', Buffer.alloc(0)],
    ['wrong signature', Buffer.concat([Buffer.from([0, 1, 2, 3, 4, 5, 6, 7]), validPng.subarray(8)])],
    ['missing IHDR', makePng({ width: 40, height: 20, omitIhdr: true })],
    ['truncated IHDR/chunk', makePng({ width: 40, height: 20, truncateBytes: 20 })],
    ['truncated after IDAT', makePng({ width: 40, height: 20, truncateBytes: validPng.length - 4 })],
    ['bad chunk CRC', makePng({ width: 40, height: 20, corruptCrc: true })],
    ['missing IDAT', makePng({ width: 40, height: 20, omitIdat: true })],
    ['empty IDAT', makePng({ width: 40, height: 20, emptyIdat: true })],
    ['missing IEND', makePng({ width: 40, height: 20, omitIend: true })],
    ['invalid zlib header', makePng({ width: 40, height: 20, corruptZlibHeader: true })],
    ['trailing data after IEND', makePng({ width: 40, height: 20, trailingData: Buffer.from('x') })],
    ['header only without IDAT', makePng({ width: 40, height: 20, omitIdat: true, omitIend: true })],
  ]
  for (const [label, bytes] of badPngs) {
    assert.throws(() => inspectRasterPhoto(bytes, 'png'), /Archived PNG/, label)
    if (bytes.length === 0) {
      assert.equal(decodeArchivedPhoto(photoDataUrl(bytes, 'png')), null, label)
    } else {
      assert.throws(() => decodeArchivedPhoto(photoDataUrl(bytes, 'png')), /Archived PNG/, label)
    }
  }
  // Header-only PNG with a valid IHDR + empty IDAT placeholder and IEND still rejects missing pixel data.
  assert.throws(
    () => inspectRasterPhoto(makePng({ width: 40, height: 20, headerOnly: true }).subarray(0, 40), 'png'),
    /Archived PNG/,
  )

  // Invalid data URL patterns and WebP still return null fallback, not throw.
  assert.equal(exportedDecodeArchivedPhoto, decodeArchivedPhoto)
  assert.equal(decodeArchivedPhoto('data:image/webp;base64,UklGRg=='), null)
  assert.equal(decodeArchivedPhoto('data:image/png;base64,***'), null)
  assert.equal(decodeArchivedPhoto('data:image/jpg;base64,AAAA'), null)
  assert.equal(decodeArchivedPhoto('not-a-data-url'), null)
  assert.equal(decodeArchivedPhoto(undefined), null)

  // Valid tiny PNG/JPEG structure checks still pass and return metadata.
  assert.equal(inspectRasterPhoto(makePng({ width: 4, height: 4 }), 'png').width, 4)
  assert.equal(inspectRasterPhoto(makeJpeg({ width: 4, height: 4 }), 'jpeg').height, 4)

  // The pure placement generator rejects the same malformed bytes before embedding.
  const fixture = syntheticFixture({
    rawWidth: 40,
    rawHeight: 20,
    archivedWidth: 40,
    archivedHeight: 20,
    bytes: makePng({ width: 40, height: 20 }),
    type: 'png',
  })
  for (const [label, bytes, type, pattern] of [
    [
      'header-only JPEG',
      makeJpeg({ width: 40, height: 20, omitSos: true, omitEoi: true }),
      'jpeg',
      /Archived JPEG/,
    ],
    ['missing EOI JPEG', makeJpeg({ width: 40, height: 20, omitEoi: true }), 'jpeg', /Archived JPEG/],
    ['truncated PNG', makePng({ width: 40, height: 20, truncateBytes: 20 }), 'png', /Archived PNG/],
    ['CRC-corrupt PNG', makePng({ width: 40, height: 20, corruptCrc: true }), 'png', /Archived PNG/],
    ['zlib-bad PNG', makePng({ width: 40, height: 20, corruptZlibHeader: true }), 'png', /Archived PNG/],
  ] as const) {
    const surface: Surface = {
      ...fixture.surface,
      photo: {
        ...fixture.surface.photo!,
        name: `bad.${type}`,
        src: photoDataUrl(bytes, type),
      },
    }
    await assert.rejects(orderPlacementPdf(fixture.measured, surface), pattern, label)
  }
})

test('R1-03: placement raster budget is exported, enforced from headers before embedding, and allows normal photos', async () => {
  assert.equal(maxPlacementPhotoPixels, 16_777_216)
  assert.equal(maxPlacementPhotoDimension, 8192)
  assert.equal(orderMaxPixels, maxPlacementPhotoPixels)
  assert.equal(orderMaxDimension, maxPlacementPhotoDimension)
  assert.equal(placementMaxPixels, maxPlacementPhotoPixels)
  assert.equal(placementMaxDimension, maxPlacementPhotoDimension)

  for (const [width, height] of [
    [1, 1],
    [40, 20],
    [4096, 4096],
    [8192, 2048],
    [2048, 8192],
    [8192, 1],
    [1, 8192],
  ] as const) {
    assert.doesNotThrow(() => assertPlacementPhotoBudget(width, height), `${width}x${height}`)
  }
  for (const [width, height] of [
    [0, 1],
    [1, 0],
    [-1, 1],
    [1.5, 2],
    [Number.NaN, 2],
    [8193, 1],
    [1, 8193],
    [4097, 4096],
    [5000, 5000],
    [8192, 2049],
  ] as const) {
    assert.throws(
      () => assertPlacementPhotoBudget(width, height),
      /Archived photo (?:dimensions|pixel count)/,
      `${width}x${height}`,
    )
  }

  const overBudgetPng = makePng({ width: 100_000, height: 100_000, headerOnly: true })
  const overBudgetJpeg = makeJpeg({ width: 100_000, height: 100_000, omitSos: true, omitEoi: true })
  const startPng = performance.now()
  assert.throws(
    () => inspectRasterPhoto(overBudgetPng, 'png'),
    /dimensions exceed the placement export limit/,
  )
  assert.ok(performance.now() - startPng < 1000, 'PNG budget rejection is immediate')
  const startJpeg = performance.now()
  assert.throws(
    () => inspectRasterPhoto(overBudgetJpeg, 'jpeg'),
    /dimensions exceed the placement export limit/,
  )
  assert.ok(performance.now() - startJpeg < 1500, 'JPEG budget rejection is immediate')

  for (const [label, bytes, type] of [
    ['PNG dimension > 8192', makePng({ width: 8193, height: 1, headerOnly: true }), 'png'],
    ['PNG pixels > 16_777_216', makePng({ width: 4097, height: 4096, headerOnly: true }), 'png'],
    ['JPEG dimension > 8192', makeJpeg({ width: 8193, height: 1, omitSos: true, omitEoi: true }), 'jpeg'],
    [
      'JPEG pixels > 16_777_216',
      makeJpeg({ width: 4097, height: 4096, omitSos: true, omitEoi: true }),
      'jpeg',
    ],
  ] as const) {
    assert.throws(() => inspectRasterPhoto(bytes, type), /placement export limit/, label)
    assert.throws(() => decodeArchivedPhoto(photoDataUrl(bytes, type)), /placement export limit/, label)
  }
  assert.throws(() => decodeArchivedPhoto(photoDataUrl(overBudgetPng, 'png')), /placement export limit/)
  assert.throws(() => decodeArchivedPhoto(photoDataUrl(overBudgetJpeg, 'jpeg')), /placement export limit/)

  const pngBytes = makePng({ width: 40, height: 20 })
  const fixture = syntheticFixture({
    rawWidth: 40,
    rawHeight: 20,
    archivedWidth: 40,
    archivedHeight: 20,
    bytes: pngBytes,
    type: 'png',
  })
  const overBudgetPngSurface: Surface = {
    ...fixture.surface,
    photo: {
      ...fixture.surface.photo!,
      src: photoDataUrl(overBudgetPng, 'png'),
    },
  }
  await assert.rejects(orderPlacementPdf(fixture.measured, overBudgetPngSurface), /placement export limit/)
  const overBudgetJpegSurface: Surface = {
    ...fixture.surface,
    photo: {
      ...fixture.surface.photo!,
      name: 'photo.jpeg',
      src: photoDataUrl(overBudgetJpeg, 'jpeg'),
    },
  }
  await assert.rejects(orderPlacementPdf(fixture.measured, overBudgetJpegSurface), /placement export limit/)
  // Direct deterministic placement also rejects over-budget metadata before embedding bytes.
  await assert.rejects(
    placementPdf(fixture.measured, fixture.surface, {
      deterministic: true,
      photo: {
        bytes: new Uint8Array([1, 2, 3]),
        type: 'png',
        width: 100_000,
        height: 100_000,
        orientation: 1,
      },
    }),
    /dimensions exceed the placement export limit/,
  )
  await assert.rejects(
    placementPdf(fixture.measured, fixture.surface, {
      deterministic: true,
      photo: {
        bytes: new Uint8Array([1, 2, 3]),
        type: 'jpeg',
        width: 4097,
        height: 4096,
        orientation: 1,
      },
    }),
    /pixel count exceeds the placement export limit/,
  )

  // Normal header-valid photos under budget still embed and stay deterministic.
  const first = await orderPlacementPdf(fixture.measured, fixture.surface)
  const second = await orderPlacementPdf(fixture.measured, fixture.surface)
  assert.equal(Buffer.compare(Buffer.from(first), Buffer.from(second)), 0)
  const document = await PDFDocument.load(first, { updateMetadata: false })
  assert.equal(pdfImageCount(document), 1)
  assert.equal(pdfImageMetadata(document)[0].width, 40)
  assert.equal(pdfImageMetadata(document)[0].height, 20)
})
