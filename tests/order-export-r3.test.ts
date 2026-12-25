import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { PDFDocument, PrintScaling } from 'pdf-lib'
import { measure, type Artwork, type Fonts, type Measured } from '../src/geometry/geometry.ts'
import { engravingArea, frame, type Surface } from '../src/geometry/surface.ts'
import { placementPdf, placementPlan } from '../src/export/placement.ts'
import { decodeArchivedPhoto, orderPlacementPdf } from '../src/export/order.ts'
import { inspectRasterPhoto, orientedPhotoDimensions, type ExifOrientation } from '../src/export/photo.ts'
import {
  PDF_COLOR_INK,
  PDF_COLOR_NAVY,
  PDF_COLOR_RULE,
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
} from './export-inspection.ts'
import {
  invalidStaticPngFixtures,
  makePng,
  photoDataUrl,
  zlibFirstDeflateBlockType,
  type PngFixtureOptions,
} from './export-photo-fixtures.ts'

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

function firstIdatPayload(png: Uint8Array): Buffer {
  const bytes = Buffer.from(png)
  let position = 8
  const chunks: Buffer[] = []
  while (position + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(position)
    const type = bytes.subarray(position + 4, position + 8).toString('latin1')
    const dataStart = position + 8
    if (type === 'IDAT') chunks.push(bytes.subarray(dataStart, dataStart + length))
    position = dataStart + length + 4
    if (type === 'IEND') break
  }
  assert.ok(chunks.length > 0, 'PNG has IDAT data')
  return Buffer.concat(chunks)
}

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

async function verifyValidPngEmbed(
  label: string,
  options: PngFixtureOptions,
  expected: { orientation: ExifOrientation; checkDirect?: boolean } = { orientation: 1 },
): Promise<void> {
  const bytes = makePng(options)
  const metadata = inspectRasterPhoto(bytes, 'png')
  assert.deepEqual(
    metadata,
    {
      type: 'png',
      width: options.width,
      height: options.height,
      orientation: expected.orientation,
    },
    label,
  )
  const decoded = decodeArchivedPhoto(photoDataUrl(bytes, 'png'))
  assert.ok(decoded, `${label} decodeArchivedPhoto`)
  assert.deepEqual(
    {
      type: decoded.type,
      width: decoded.width,
      height: decoded.height,
      orientation: decoded.orientation,
    },
    metadata,
    `${label} decoded metadata`,
  )
  assert.deepEqual(Buffer.from(decoded.bytes), bytes, `${label} raw bytes unchanged`)
  const archived = orientedPhotoDimensions(metadata)
  const fixture = syntheticFixture({
    rawWidth: options.width,
    rawHeight: options.height,
    archivedWidth: archived.width,
    archivedHeight: archived.height,
    bytes,
    type: 'png',
  })
  const first = await orderPlacementPdf(fixture.measured, fixture.surface)
  const second = await orderPlacementPdf(fixture.measured, fixture.surface)
  assert.equal(Buffer.compare(Buffer.from(first), Buffer.from(second)), 0, `${label} deterministic`)
  const document = await PDFDocument.load(first, { updateMetadata: false })
  const expectedImageStreams = options.colorType === 4 || options.colorType === 6 ? 2 : 1
  assert.equal(pdfImageCount(document), expectedImageStreams, `${label} embedded`)
  assert.equal(document.getCreationDate()?.toISOString(), '2000-01-01T00:00:00.000Z', label)
  assert.equal(document.getModificationDate()?.toISOString(), '2000-01-01T00:00:00.000Z', label)
  assert.equal(document.catalog.getOrCreateViewerPreferences().getPrintScaling(), PrintScaling.None, label)
  const imageMetadata = pdfImageMetadata(document)
  assert.equal(imageMetadata.length, expectedImageStreams, `${label} image stream count`)
  for (const entry of imageMetadata) {
    assert.equal(entry.width, options.width, `${label} XObject width`)
    assert.equal(entry.height, options.height, `${label} XObject height`)
    assert.equal(entry.filter, '/FlateDecode', label)
  }
  const stream = pdfPageContentStream(document)
  const size = pdfPageSizeMm(document)
  near(size.width, fixture.plan.sheet.width, 0.001, `${label} page width`)
  near(size.height, fixture.plan.sheet.height, 0.001, `${label} page height`)
  const pageHeight = size.height
  const crosses = pdfCrossMarkers(stream, pageHeight)
  assert.equal(crosses.length, 5, `${label} targets and origin`)
  const origin = crosses.find(
    (candidate) =>
      Math.hypot(candidate.x - fixture.plan.origin.x, candidate.y - fixture.plan.origin.y) < 0.002,
  )
  assert.ok(origin, `${label} origin cross`)
  near(origin.radius, 6, 0.001, `${label} origin radius`)
  for (const [index, target] of fixture.plan.targets.entries()) {
    const marker = crosses.find(
      (candidate) => Math.hypot(candidate.x - target.x, candidate.y - target.y) < 0.002,
    )
    assert.ok(marker, `${label} target ${index}`)
    near(marker.radius, 3.8, 0.001, `${label} target ${index} radius`)
  }
  const ink = pdfFilledBounds(stream, PDF_COLOR_INK, pageHeight)
  assert.equal(ink.length, 1, `${label} artwork`)
  near(ink[0].width, 4, 0.001, `${label} mark width`)
  near(ink[0].height, 0.5, 0.001, `${label} mark height`)
  nearPoint(
    { x: ink[0].centerX, y: ink[0].centerY },
    { x: fixture.plan.origin.x, y: fixture.plan.origin.y },
    0.001,
    `${label} mark center`,
  )
  const border = pdfStrokedBounds(stream, PDF_COLOR_RULE, pageHeight).find(
    (bounds) =>
      Math.abs(bounds.width - fixture.plan.photo.width) < 0.01 &&
      Math.abs(bounds.height - fixture.plan.photo.height) < 0.01,
  )
  assert.ok(border, `${label} photo box border`)
  const bar = pdfSegmentsPageMm(stream, pageHeight).find(
    (segment) =>
      segment.strokeColor === PDF_COLOR_NAVY &&
      Math.abs(Math.abs(segment.to.x - segment.from.x) - 100) < 0.001 &&
      Math.abs(segment.from.y - segment.to.y) < 0.001,
  )
  assert.ok(bar, `${label} 100 mm scale bar`)

  const draws = pdfImageDraws(stream)
  assert.equal(draws.length, 1, `${label} image draw`)
  for (const corner of [
    { u: 0, v: 0 },
    { u: 1, v: 0 },
    { u: 0, v: 1 },
    { u: 1, v: 1 },
  ]) {
    nearPoint(
      pdfMatrixPointToPageMm(draws[0].matrix, corner, pageHeight),
      expectedUnitCorner(
        expected.orientation,
        options.width,
        options.height,
        fixture.plan,
        corner.u,
        corner.v,
      ),
      0.001,
      `${label} orientation ${expected.orientation} corner ${corner.u},${corner.v}`,
    )
  }
  for (const graphicsState of draws[0].graphicsStates) {
    assert.equal(pdfExtGStateAlpha(document, graphicsState), 0.22, `${label} opacity`)
  }

  if (expected.checkDirect) {
    const direct = await placementPdf(fixture.measured, fixture.surface, {
      deterministic: true,
      photo: decoded,
    })
    assert.equal(Buffer.compare(Buffer.from(direct), Buffer.from(first)), 0, `${label} direct placement`)
    const fresh = await placementPdf(fixture.measured, fixture.surface, {
      deterministic: true,
      photo: {
        bytes,
        type: 'png',
        width: metadata.width,
        height: metadata.height,
        orientation: metadata.orientation,
      },
    })
    assert.equal(
      Buffer.compare(Buffer.from(fresh), Buffer.from(first)),
      0,
      `${label} unverified metadata accepted after re-validation`,
    )
    await assert.rejects(
      placementPdf(fixture.measured, fixture.surface, {
        deterministic: true,
        photo: {
          bytes,
          type: 'png',
          width: metadata.width,
          height: metadata.height,
          orientation: metadata.orientation === 1 ? 2 : 1,
        },
      }),
      /metadata does not match/,
      `${label} metadata mismatch`,
    )
  }
}

test('R3-01: Sol-style incomplete static PNG is rejected before embedding, over-budget headers reject first and APNG stays early', async () => {
  const width = 40
  const height = 20
  const complete = makePng({ width, height })
  assert.deepEqual(inspectRasterPhoto(complete, 'png'), {
    type: 'png',
    width,
    height,
    orientation: 1,
  })
  const fixture = syntheticFixture({
    rawWidth: width,
    rawHeight: height,
    archivedWidth: width,
    archivedHeight: height,
    bytes: complete,
    type: 'png',
  })

  // Valid chunks/CRC/header but only one scanline of decompressed image data.
  const incomplete = makePng({
    width,
    height,
    compressedOverride: deflateSync(Buffer.alloc(1 + width * 3)),
  })
  const incompletePattern = /Archived PNG image has incomplete or extra image data\./
  assert.throws(() => inspectRasterPhoto(incomplete, 'png'), incompletePattern)
  assert.throws(() => decodeArchivedPhoto(photoDataUrl(incomplete, 'png')), incompletePattern)
  const incompleteSurface: Surface = {
    ...fixture.surface,
    photo: { ...fixture.surface.photo!, src: photoDataUrl(incomplete, 'png') },
  }
  await assert.rejects(orderPlacementPdf(fixture.measured, incompleteSurface), incompletePattern)
  await assert.rejects(
    placementPdf(fixture.measured, fixture.surface, {
      deterministic: true,
      photo: { bytes: incomplete, type: 'png', width, height, orientation: 1 },
    }),
    incompletePattern,
    'direct placementPdf rejects incomplete PNG before embedPng',
  )

  // Over-budget IHDR still rejects from the header before any inflate/allocation.
  const overBudgetMalformed = makePng({
    width: 100_000,
    height: 100_000,
    compressedOverride: Buffer.from([0x78, 0x9c, 0x07]),
  })
  const start = performance.now()
  assert.throws(
    () => inspectRasterPhoto(overBudgetMalformed, 'png'),
    /dimensions exceed the placement export limit/,
  )
  assert.ok(performance.now() - start < 1000, 'over-budget PNG rejected without inflate')
  assert.throws(
    () => decodeArchivedPhoto(photoDataUrl(overBudgetMalformed, 'png')),
    /dimensions exceed the placement export limit/,
  )
  const overBudgetPixelMalformed = makePng({
    width: 4097,
    height: 4096,
    compressedOverride: Buffer.from([0x78, 0x9c, 0x07]),
  })
  assert.throws(
    () => inspectRasterPhoto(overBudgetPixelMalformed, 'png'),
    /pixel count exceeds the placement export limit/,
  )

  // APNG chunks are rejected early even when later chunks/IDAT/CRC are corrupt.
  const apngEarly = makePng({
    width: 8,
    height: 8,
    apng: { acTL: true, fcTL: true, fdAT: true },
    compressedOverride: Buffer.from('garbage'),
    corruptCrc: true,
  })
  const animatedPattern = /Archived PNG image is animated and is not supported/
  assert.throws(() => inspectRasterPhoto(apngEarly, 'png'), animatedPattern)
  assert.throws(() => decodeArchivedPhoto(photoDataUrl(apngEarly, 'png')), animatedPattern)
  const apngFixture = syntheticFixture({
    rawWidth: 8,
    rawHeight: 8,
    archivedWidth: 8,
    archivedHeight: 8,
    bytes: apngEarly,
    type: 'png',
  })
  await assert.rejects(orderPlacementPdf(apngFixture.measured, apngFixture.surface), animatedPattern)
  await assert.rejects(
    placementPdf(apngFixture.measured, apngFixture.surface, {
      deterministic: true,
      photo: { bytes: apngEarly, type: 'png', width: 8, height: 8, orientation: 1 },
    }),
    animatedPattern,
  )
  const apngAfterIdat = makePng({
    width: 8,
    height: 8,
    apng: { acTL: true, afterIdat: true },
    compressedOverride: Buffer.from('garbage'),
  })
  assert.throws(() => inspectRasterPhoto(apngAfterIdat, 'png'), animatedPattern)
  assert.throws(() => decodeArchivedPhoto(photoDataUrl(apngAfterIdat, 'png')), animatedPattern)
})

test('R3-01: invalid static PNG streams fail bounded validation with specific Archived PNG errors and no PDF output', async () => {
  const width = 40
  const height = 20
  const fixture = syntheticFixture({
    rawWidth: width,
    rawHeight: height,
    archivedWidth: width,
    archivedHeight: height,
    bytes: makePng({ width, height }),
    type: 'png',
  })
  const cases = invalidStaticPngFixtures()
  assert.ok(cases.length >= 15)
  for (const entry of cases) {
    assert.throws(() => inspectRasterPhoto(entry.bytes, 'png'), entry.pattern, entry.label)
    assert.throws(() => decodeArchivedPhoto(photoDataUrl(entry.bytes, 'png')), entry.pattern, entry.label)
    const surface: Surface = {
      ...fixture.surface,
      photo: { ...fixture.surface.photo!, src: photoDataUrl(entry.bytes, 'png') },
    }
    await assert.rejects(
      orderPlacementPdf(fixture.measured, surface),
      entry.pattern,
      `${entry.label} orderPlacementPdf`,
    )
    await assert.rejects(
      placementPdf(fixture.measured, fixture.surface, {
        deterministic: true,
        photo: { bytes: entry.bytes, type: 'png', width, height, orientation: 1 },
      }),
      entry.pattern,
      `${entry.label} direct placementPdf guard`,
    )
  }
})

test('R3-01: valid static PNG matrix (color types, bit depths, deflate modes, filters, palettes, Adam7, multiple IDAT) validates and embeds deterministically', async () => {
  const cases: Array<{
    label: string
    options: PngFixtureOptions
    expected?: { orientation: ExifOrientation; checkDirect?: boolean }
  }> = [
    {
      label: 'RGB8 non-interlaced',
      options: { width: 8, height: 8, colorType: 2, bitDepth: 8 },
    },
    {
      label: 'RGB16 non-interlaced',
      options: { width: 8, height: 8, colorType: 2, bitDepth: 16 },
    },
    {
      label: 'RGBA8 non-interlaced',
      options: { width: 8, height: 8, colorType: 6, bitDepth: 8 },
      expected: { orientation: 1, checkDirect: true },
    },
    {
      label: 'RGBA16 non-interlaced',
      options: { width: 8, height: 8, colorType: 6, bitDepth: 16 },
    },
    {
      label: 'grayscale 1-bit',
      options: { width: 8, height: 8, colorType: 0, bitDepth: 1 },
    },
    {
      label: 'grayscale 2-bit',
      options: { width: 8, height: 8, colorType: 0, bitDepth: 2 },
    },
    {
      label: 'grayscale 4-bit',
      options: { width: 8, height: 8, colorType: 0, bitDepth: 4 },
    },
    {
      label: 'grayscale 8-bit',
      options: { width: 8, height: 8, colorType: 0, bitDepth: 8 },
    },
    {
      label: 'grayscale 16-bit',
      options: { width: 8, height: 8, colorType: 0, bitDepth: 16 },
    },
    {
      label: 'grayscale+alpha 8-bit',
      options: { width: 8, height: 8, colorType: 4, bitDepth: 8 },
    },
    {
      label: 'grayscale+alpha 16-bit',
      options: { width: 8, height: 8, colorType: 4, bitDepth: 16 },
    },
    {
      label: 'palette 1-bit',
      options: { width: 8, height: 8, colorType: 3, bitDepth: 1, plte: true },
    },
    {
      label: 'palette 2-bit',
      options: { width: 8, height: 8, colorType: 3, bitDepth: 2, plte: true },
    },
    {
      label: 'palette 4-bit',
      options: { width: 8, height: 8, colorType: 3, bitDepth: 4, plte: true },
    },
    {
      label: 'palette 8-bit',
      options: { width: 8, height: 8, colorType: 3, bitDepth: 8, plte: true },
    },
    {
      label: 'Adam7 interlace RGB8',
      options: { width: 8, height: 8, colorType: 2, bitDepth: 8, interlace: 1 },
    },
    {
      label: 'Adam7 interlace RGBA8',
      options: { width: 8, height: 8, colorType: 6, bitDepth: 8, interlace: 1 },
    },
    {
      label: 'Adam7 interlace palette4',
      options: { width: 8, height: 8, colorType: 3, bitDepth: 4, plte: true, interlace: 1 },
    },
    {
      label: 'Adam7 interlace grayscale1',
      options: { width: 8, height: 8, colorType: 0, bitDepth: 1, interlace: 1 },
    },
    {
      label: 'row filter types 0-4 cycle',
      options: { width: 40, height: 20, colorType: 2, bitDepth: 8, cycleFilters: true },
    },
    {
      label: 'ancillary + multiple IDAT + eXIf orientation 6',
      options: {
        width: 8,
        height: 8,
        colorType: 2,
        bitDepth: 8,
        splitIdat: 3,
        ancillaryText: 'static-comment',
        orientation: 6,
        endian: 'big',
      },
      expected: { orientation: 6, checkDirect: true },
    },
    {
      label: 'stored DEFLATE stream',
      options: { width: 40, height: 20, colorType: 2, bitDepth: 8, deflateMode: 'stored' },
    },
    {
      label: 'fixed Huffman DEFLATE stream',
      options: { width: 40, height: 20, colorType: 2, bitDepth: 8, deflateMode: 'fixed' },
    },
    {
      label: 'dynamic Huffman DEFLATE stream',
      options: { width: 40, height: 20, colorType: 2, bitDepth: 8, deflateMode: 'dynamic' },
    },
  ]

  for (const entry of cases) {
    await verifyValidPngEmbed(entry.label, entry.options, entry.expected)
  }

  // Confirm the deflate fixtures genuinely exercise stored/fixed/dynamic block types.
  for (const [label, mode, expectedType] of [
    ['stored', 'stored', 0],
    ['fixed', 'fixed', 1],
    ['dynamic', 'dynamic', 2],
  ] as const) {
    const png = makePng({
      width: 40,
      height: 20,
      colorType: 2,
      bitDepth: 8,
      deflateMode: mode,
    })
    assert.equal(
      zlibFirstDeflateBlockType(firstIdatPayload(png)),
      expectedType,
      `${label} DEFLATE block type`,
    )
  }
})

test('R3-01: PNG eXIf orientations 1-8 validate, keep raw bytes and map affine transforms with unchanged geometry', async () => {
  const rawWidth = 40
  const rawHeight = 20
  for (const endian of ['little', 'big'] as const) {
    for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8] as ExifOrientation[]) {
      const bytes = makePng({
        width: rawWidth,
        height: rawHeight,
        orientation,
        endian,
        splitIdat: 2,
        ancillaryText: `orientation-${orientation}`,
      })
      const archived = orientedPhotoDimensions({ width: rawWidth, height: rawHeight, orientation })
      const metadata = inspectRasterPhoto(bytes, 'png')
      assert.equal(metadata.orientation, orientation, `PNG eXIf ${orientation} ${endian}`)
      await verifyValidPngEmbed(
        `PNG eXIf ${orientation} ${endian}-endian`,
        {
          width: rawWidth,
          height: rawHeight,
          orientation,
          endian,
          splitIdat: 2,
          ancillaryText: `orientation-${orientation}`,
        },
        { orientation },
      )
      assert.deepEqual(archived, {
        width: orientation >= 5 ? rawHeight : rawWidth,
        height: orientation >= 5 ? rawWidth : rawHeight,
      })
      assert.ok(decodeArchivedPhoto(photoDataUrl(bytes, 'png')))
    }
  }
})

test('R3-01: repository chainring.png and blank.png validate and decode without byte changes', () => {
  for (const [name, expectedWidth, expectedHeight] of [
    ['chainring.png', 1600, 1600],
    ['blank.png', 1600, 1600],
  ] as const) {
    const bytes = new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)))
    const metadata = inspectRasterPhoto(bytes, 'png')
    assert.deepEqual(metadata, {
      type: 'png',
      width: expectedWidth,
      height: expectedHeight,
      orientation: 1,
    })
    const decoded = decodeArchivedPhoto(photoDataUrl(bytes, 'png'))
    assert.ok(decoded, name)
    assert.equal(decoded.type, 'png')
    assert.equal(decoded.width, expectedWidth)
    assert.equal(decoded.height, expectedHeight)
    assert.equal(decoded.orientation, 1)
    assert.deepEqual(Buffer.from(decoded.bytes), Buffer.from(bytes), `${name} bytes unchanged`)
  }
})
