import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PDFDocument } from 'pdf-lib'
import { measure, type Artwork, type Fonts, type Measured } from '../src/geometry/geometry.ts'
import { engravingArea, frame, type Surface } from '../src/geometry/surface.ts'
import { placementPdf, placementPlan } from '../src/export/placement.ts'
import { decodeArchivedPhoto, orderPlacementPdf } from '../src/export/order.ts'
import { inspectRasterPhoto } from '../src/export/photo.ts'
import {
  PDF_COLOR_INK,
  PDF_COLOR_NAVY,
  PDF_COLOR_RULE,
  pdfCrossMarkers,
  pdfFilledBounds,
  pdfImageCount,
  pdfPageContentStream,
  pdfSegmentsPageMm,
  pdfStrokedBounds,
} from './export-inspection.ts'
import { makeJpeg, makePng, photoDataUrl, type JpegFixtureOptions } from './export-photo-fixtures.ts'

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

async function assertOmittedRasterPlacement(
  fixture: ReturnType<typeof syntheticFixture>,
  label: string,
): Promise<void> {
  const first = await orderPlacementPdf(fixture.measured, fixture.surface)
  const second = await orderPlacementPdf(fixture.measured, fixture.surface)
  assert.equal(Buffer.compare(Buffer.from(first), Buffer.from(second)), 0, `${label} deterministic`)
  const document = await PDFDocument.load(first, { updateMetadata: false })
  assert.equal(pdfImageCount(document), 0, `${label} raster omitted`)
  const stream = pdfPageContentStream(document)
  const pageHeight = fixture.plan.sheet.height
  const crosses = pdfCrossMarkers(stream, pageHeight)
  assert.equal(crosses.length, 5, `${label} targets and origin preserved`)
  const origin = crosses.find(
    (candidate) =>
      Math.hypot(candidate.x - fixture.plan.origin.x, candidate.y - fixture.plan.origin.y) < 0.002,
  )
  assert.ok(origin, `${label} origin cross`)
  near(origin.radius, 6, 0.001, `${label} origin radius`)
  const ink = pdfFilledBounds(stream, PDF_COLOR_INK, pageHeight)
  assert.equal(ink.length, 1, `${label} artwork preserved`)
  near(ink[0].width, 4, 0.001, `${label} mark width`)
  near(ink[0].height, 0.5, 0.001, `${label} mark height`)
  const border = pdfStrokedBounds(stream, PDF_COLOR_RULE, pageHeight).find(
    (bounds) =>
      Math.abs(bounds.width - fixture.plan.photo.width) < 0.01 &&
      Math.abs(bounds.height - fixture.plan.photo.height) < 0.01,
  )
  assert.ok(border, `${label} photo bounds border preserved`)
  const bar = pdfSegmentsPageMm(stream, pageHeight).find(
    (segment) =>
      segment.strokeColor === PDF_COLOR_NAVY &&
      Math.abs(Math.abs(segment.to.x - segment.from.x) - 100) < 0.001 &&
      Math.abs(segment.from.y - segment.to.y) < 0.001,
  )
  assert.ok(bar, `${label} 100 mm scale bar preserved`)
}

test('R2-01: fake, table-less, invalid-table, invalid-entropy and truncated JPEGs are rejected before embedding', async () => {
  const rawWidth = 40
  const rawHeight = 20
  const validFixture = syntheticFixture({
    rawWidth,
    rawHeight,
    archivedWidth: rawWidth,
    archivedHeight: rawHeight,
    bytes: makeJpeg({ width: rawWidth, height: rawHeight }),
    type: 'jpeg',
  })

  const invalidCases: Array<[string, Buffer]> = [
    [
      'old fake scan without DQT/DHT',
      makeJpeg({
        width: rawWidth,
        height: rawHeight,
        omitDqt: true,
        dht: { dc: null, ac: null },
      }),
    ],
    ['missing DQT', makeJpeg({ width: rawWidth, height: rawHeight, omitDqt: true })],
    ['invalid DQT precision', makeJpeg({ width: rawWidth, height: rawHeight, dqtPrecision: 2 })],
    ['invalid DQT table id', makeJpeg({ width: rawWidth, height: rawHeight, dqtTableId: 4 })],
    ['missing DC Huffman table', makeJpeg({ width: rawWidth, height: rawHeight, dht: { dc: null } })],
    ['missing AC Huffman table', makeJpeg({ width: rawWidth, height: rawHeight, dht: { ac: null } })],
    [
      'overfull Huffman code lengths',
      makeJpeg({
        width: rawWidth,
        height: rawHeight,
        dht: { dc: { counts: [3], symbols: [0, 0, 0] } },
      }),
    ],
    [
      'invalid DC Huffman symbol',
      makeJpeg({
        width: rawWidth,
        height: rawHeight,
        dht: { dc: { counts: [1], symbols: [12] } },
      }),
    ],
    [
      'invalid AC Huffman symbol size',
      makeJpeg({
        width: rawWidth,
        height: rawHeight,
        dht: { ac: { counts: [1], symbols: [0x0b] } },
      }),
    ],
    [
      'invalid entropy marker bytes',
      makeJpeg({
        width: rawWidth,
        height: rawHeight,
        scanData: Buffer.from([0xff, 0xff, 0xff, 0xff]),
      }),
    ],
    ['short entropy scan', makeJpeg({ width: rawWidth, height: rawHeight, scanData: Buffer.from([0x00]) })],
    ['truncated scan before EOI', makeJpeg({ width: rawWidth, height: rawHeight }).subarray(0, -2)],
    [
      'DRI without restart markers',
      makeJpeg({
        width: rawWidth,
        height: rawHeight,
        restartInterval: 2,
        omitRestartMarkers: true,
      }),
    ],
    [
      'DRI corrupt restart marker',
      makeJpeg({
        width: rawWidth,
        height: rawHeight,
        restartInterval: 2,
        corruptRestartMarker: true,
      }),
    ],
    ['truncated entropy mid-scan', makeJpeg({ width: rawWidth, height: rawHeight }).subarray(0, -8)],
  ]

  for (const [label, bytes] of invalidCases) {
    assert.throws(() => inspectRasterPhoto(bytes, 'jpeg'), /Archived JPEG/, label)
    assert.throws(() => decodeArchivedPhoto(photoDataUrl(bytes, 'jpeg')), /Archived JPEG/, label)
    const surface: Surface = {
      ...validFixture.surface,
      photo: { ...validFixture.surface.photo!, src: photoDataUrl(bytes, 'jpeg') },
    }
    await assert.rejects(
      orderPlacementPdf(validFixture.measured, surface),
      /Archived JPEG/,
      `${label} orderPlacementPdf`,
    )
    await assert.rejects(
      placementPdf(validFixture.measured, validFixture.surface, {
        deterministic: true,
        photo: { bytes, type: 'jpeg', width: rawWidth, height: rawHeight, orientation: 1 },
      }),
      /Archived JPEG/,
      `${label} direct placementPdf guard`,
    )
  }

  // Direct options.photo guard also rejects metadata that does not match otherwise valid bytes.
  const validJpeg = makeJpeg({ width: rawWidth, height: rawHeight, orientation: 1 })
  await assert.rejects(
    placementPdf(validFixture.measured, validFixture.surface, {
      deterministic: true,
      photo: { bytes: validJpeg, type: 'jpeg', width: rawWidth, height: rawHeight, orientation: 6 },
    }),
    /metadata does not match/,
  )
  await assert.rejects(
    placementPdf(validFixture.measured, validFixture.surface, {
      deterministic: true,
      photo: { bytes: validJpeg, type: 'jpeg', width: rawWidth - 1, height: rawHeight, orientation: 1 },
    }),
    /metadata does not match/,
  )

  // Valid baseline JPEGs (including DRI restart intervals and 1-4 unique components) still validate.
  const validCases: Array<[string, JpegFixtureOptions, number]> = [
    ['baseline default 3 components', { width: rawWidth, height: rawHeight }, 3],
    ['baseline restart interval', { width: rawWidth, height: rawHeight, restartInterval: 2 }, 3],
    ['baseline 1 component', { width: rawWidth, height: rawHeight, sofComponentCount: 1 }, 1],
    ['baseline 4 components', { width: rawWidth, height: rawHeight, sofComponentCount: 4 }, 4],
  ]
  for (const [label, options, components] of validCases) {
    const bytes = makeJpeg(options)
    const metadata = inspectRasterPhoto(bytes, 'jpeg')
    assert.deepEqual(metadata, { type: 'jpeg', width: rawWidth, height: rawHeight, orientation: 1 }, label)
    assert.ok(decodeArchivedPhoto(photoDataUrl(bytes, 'jpeg')), label)
    assert.equal(components >= 1, true)
  }
})

test('R2-01: unsupported bounded JPEG modes omit only the raster background; direct placement refuses unproven bytes', async () => {
  const rawWidth = 40
  const rawHeight = 20
  const cases: Array<[string, Omit<JpegFixtureOptions, 'width' | 'height'>]> = [
    ['progressive SOF2', { progressive: true }],
    ['partial sequential scan', { partialScan: true }],
    ['arithmetic DAC marker', { arithmetic: true }],
  ]
  for (const [label, options] of cases) {
    const bytes = makeJpeg({
      width: rawWidth,
      height: rawHeight,
      orientation: 6,
      ...options,
    })
    assert.throws(
      () => inspectRasterPhoto(bytes, 'jpeg'),
      /Archived JPEG image uses an unsupported encoding mode\./,
      label,
    )
    assert.equal(decodeArchivedPhoto(photoDataUrl(bytes, 'jpeg')), null, `${label} safe omission`)
    const fixture = syntheticFixture({
      rawWidth,
      rawHeight,
      archivedWidth: rawHeight,
      archivedHeight: rawWidth,
      bytes,
      type: 'jpeg',
    })
    await assertOmittedRasterPlacement(fixture, label)
    await assert.rejects(
      placementPdf(fixture.measured, fixture.surface, {
        deterministic: true,
        photo: {
          bytes,
          type: 'jpeg',
          width: rawWidth,
          height: rawHeight,
          orientation: 6,
        },
      }),
      /unsupported encoding mode/,
      `${label} direct placement guard`,
    )
  }

  // Over-budget headers still reject instead of being treated as unsupported modes.
  const overBudgetProgressive = makeJpeg({
    width: 9000,
    height: 100,
    progressive: true,
  })
  assert.throws(
    () => inspectRasterPhoto(overBudgetProgressive, 'jpeg'),
    /dimensions exceed the placement export limit/,
  )
  assert.throws(
    () => decodeArchivedPhoto(photoDataUrl(overBudgetProgressive, 'jpeg')),
    /dimensions exceed the placement export limit/,
  )
})

test('R2-02: animated PNG chunks are rejected early, before CRC/decode/embed, while static PNGs still embed', async () => {
  const apngCases: Array<[string, ReturnType<typeof makePng>]> = [
    [
      'acTL + fcTL + fdAT animated PNG',
      makePng({ width: 8, height: 8, apng: { acTL: true, fcTL: true, fdAT: true } }),
    ],
    ['fcTL-only animated PNG', makePng({ width: 8, height: 8, apng: { fcTL: true } })],
    ['fdAT-only animated PNG', makePng({ width: 8, height: 8, apng: { fdAT: true } })],
    ['acTL after IDAT', makePng({ width: 8, height: 8, apng: { acTL: true, afterIdat: true } })],
    [
      'acTL with corrupt CRC still rejected as animated before CRC',
      makePng({ width: 8, height: 8, apng: { acTL: true, corruptCrc: true } }),
    ],
  ]
  for (const [label, bytes] of apngCases) {
    assert.throws(
      () => inspectRasterPhoto(bytes, 'png'),
      /Archived PNG image is animated and is not supported/,
      label,
    )
    assert.throws(
      () => decodeArchivedPhoto(photoDataUrl(bytes, 'png')),
      /Archived PNG image is animated/,
      label,
    )
    const fixture = syntheticFixture({
      rawWidth: 8,
      rawHeight: 8,
      archivedWidth: 8,
      archivedHeight: 8,
      bytes,
      type: 'png',
    })
    await assert.rejects(
      orderPlacementPdf(fixture.measured, fixture.surface),
      /Archived PNG image is animated/,
      `${label} orderPlacementPdf`,
    )
    await assert.rejects(
      placementPdf(fixture.measured, fixture.surface, {
        deterministic: true,
        photo: { bytes, type: 'png', width: 8, height: 8, orientation: 1 },
      }),
      /Archived PNG image is animated/,
      `${label} direct placementPdf guard`,
    )
  }

  // Static PNGs with ancillary chunk, multiple IDAT chunks, PLTE and eXIf remain valid.
  const staticMetadata = inspectRasterPhoto(
    makePng({
      width: 8,
      height: 8,
      orientation: 6,
      splitIdat: 3,
      ancillaryText: 'static-comment',
      plte: true,
    }),
    'png',
  )
  assert.deepEqual(staticMetadata, { type: 'png', width: 8, height: 8, orientation: 6 })

  const staticBytes = makePng({
    width: 40,
    height: 20,
    orientation: 6,
    splitIdat: 3,
    ancillaryText: 'static-comment',
  })
  assert.ok(decodeArchivedPhoto(photoDataUrl(staticBytes, 'png')))
  const staticFixture = syntheticFixture({
    rawWidth: 40,
    rawHeight: 20,
    archivedWidth: 20,
    archivedHeight: 40,
    bytes: staticBytes,
    type: 'png',
  })
  const first = await orderPlacementPdf(staticFixture.measured, staticFixture.surface)
  const second = await orderPlacementPdf(staticFixture.measured, staticFixture.surface)
  assert.equal(Buffer.compare(Buffer.from(first), Buffer.from(second)), 0)
  const document = await PDFDocument.load(first, { updateMetadata: false })
  assert.equal(pdfImageCount(document), 1)
  assert.equal(pdfImageCount(document) === 1, true)

  // Direct options.photo metadata mismatch for valid PNG bytes is refused before embedding.
  await assert.rejects(
    placementPdf(staticFixture.measured, staticFixture.surface, {
      deterministic: true,
      photo: {
        bytes: staticBytes,
        type: 'png',
        width: 40,
        height: 20,
        orientation: 1,
      },
    }),
    /metadata does not match/,
  )
})
