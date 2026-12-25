import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import paper from 'paper'
import { PDFDocument, PrintScaling } from 'pdf-lib'
import { measure, type Artwork, type Fonts } from '../src/geometry/geometry.ts'
import { engravingArea, exampleSurface, type Surface } from '../src/geometry/surface.ts'
import { artworkSvg } from '../src/export/output.ts'
import { placementPdf, placementPlan } from '../src/export/placement.ts'
import { decodeArchivedPhoto, orderArtworkSvg, orderPlacementPdf } from '../src/export/order.ts'
import {
  evaluateWorkshopLine,
  evaluateWorkshopLineForExport,
  type ReproductionIssueCode,
  type WorkshopLineEvaluationInput,
} from '../server/reproduction.ts'
import { contentDigest } from '../server/publication.ts'
import { SHOP_A, SHOP_B } from './server/review-fixtures.ts'
import { submissionDraft, submissionVariant } from './server/submission-fixtures.ts'
import {
  cloneRevision,
  invalidItemFitFixture,
  rehashRevision,
  workshopLineFixture,
  workshopMarkAsset,
} from './server/workshop-fixtures.ts'
import {
  PDF_COLOR_INK,
  PDF_COLOR_NAVY,
  PDF_COLOR_RULE,
  mmToPt,
  parseArtworkSvg,
  pdfCrossMarkers,
  pdfFilledBounds,
  pdfImageCount,
  pdfImageMetadata,
  pdfPageContentStream,
  pdfPageSizeMm,
  pdfSegmentsPageMm,
  pdfStrokedBounds,
} from './export-inspection.ts'
import { makeJpeg, photoDataUrl } from './export-photo-fixtures.ts'

const sector = { inner: 70, outer: 100, angle: 0, sweep: 120 }
const markArtwork: Artwork = {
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
const exampleArea = engravingArea(exampleSurface, sector)
const placedMark = measure(markArtwork, exampleArea, {} as Fonts)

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

function exportInput(
  fixture: ReturnType<typeof workshopLineFixture>,
  overrides: {
    submission?: WorkshopLineEvaluationInput['submission']
    revision?: WorkshopLineEvaluationInput['revision']
  } = {},
): WorkshopLineEvaluationInput {
  return {
    shopId: SHOP_A,
    binding: fixture.binding,
    submission: overrides.submission === undefined ? fixture.submission : overrides.submission,
    revision: overrides.revision === undefined ? fixture.revision : overrides.revision,
  }
}

test('orderArtworkSvg emits only deterministic dimensioned monochrome measured paths', () => {
  const svg = orderArtworkSvg([placedMark], exampleSurface)
  assert.equal(svg, orderArtworkSvg([placedMark], exampleSurface))
  const parsed = parseArtworkSvg(svg)
  assert.equal(parsed.width, 304.64)
  assert.equal(parsed.height, 304.64)
  assert.equal(parsed.viewBoxLeft, -152.32)
  assert.equal(parsed.viewBoxTop, -153.82416)
  assert.equal(parsed.viewBoxWidth, 304.64)
  assert.equal(parsed.viewBoxHeight, 304.64)
  assert.deepEqual(parsed.pathData, placedMark.paths)
  assert.equal(parsed.pathData.length, 1)
  assert.match(svg, /<svg[^>]*\bfill="black" stroke="none">/)
  assert.match(svg, /Fitted circle center at \(152\.32, 153\.82416\) mm/)
  assert.equal(svg.includes('#F58F74'), false)
  assert.equal(/<(?:image|text|rect|circle|line|use|defs|style|script)\b/i.test(svg), false)
  assert.equal(/sourceSvg|original\.svg|data:image|<photo|background/i.test(svg), false)

  const box = new paper.CompoundPath(parsed.pathData[0]).bounds
  near(box.width, 18, 0.0001, 'mark width')
  near(box.height, 3, 0.0001, 'mark height')
  near(box.center.x, 12, 0.0001, 'mark center X')
  near(box.center.y, -85, 0.0001, 'mark center Y')
  near(box.center.x - parsed.viewBoxLeft, 164.32, 0.0001, 'mark page X')
  near(box.center.y - parsed.viewBoxTop, 68.82416, 0.0001, 'mark page Y')

  const other = measure({ ...markArtwork, id: 'second', y: -82 }, exampleArea, {} as Fonts)
  const both = orderArtworkSvg([placedMark, other], exampleSurface)
  const bothParsed = parseArtworkSvg(both)
  assert.deepEqual(bothParsed.pathData, [...placedMark.paths, ...other.paths])
  assert.equal(both, artworkSvg([placedMark, other], exampleSurface))
})

test('orderPlacementPdf places the 18x3 mm mark, four targets, origin cross and 100 mm bar at 1:1 mm on A3', async () => {
  const bytes = await orderPlacementPdf([placedMark], exampleSurface)
  assert.match(Buffer.from(bytes).toString('latin1', 0, 5), /^%PDF-/)
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  assert.equal(doc.getPageCount(), 1)
  assert.equal(doc.catalog.getOrCreateViewerPreferences().getPrintScaling(), PrintScaling.None)
  assert.equal(doc.getTitle(), 'Engraving placement - actual size')
  assert.equal(doc.getCreator(), 'Engraving Studio')
  assert.equal(doc.getProducer(), 'pdf-lib (https://github.com/Hopding/pdf-lib)')
  assert.equal(doc.getCreationDate()?.toISOString(), '2000-01-01T00:00:00.000Z')
  assert.equal(doc.getModificationDate()?.toISOString(), '2000-01-01T00:00:00.000Z')
  const size = pdfPageSizeMm(doc)
  near(size.width, 297, 0.0001, 'page width mm')
  near(size.height, 420, 0.0001, 'page height mm')
  near(doc.getPage(0).getWidth(), mmToPt(297), 0.0001, 'page width pt')
  near(doc.getPage(0).getHeight(), mmToPt(420), 0.0001, 'page height pt')
  assert.equal(pdfImageCount(doc), 0)

  const stream = pdfPageContentStream(doc)
  const plan = placementPlan([placedMark], exampleSurface)
  assert.deepEqual(plan.sheet, { name: 'A3', width: 297, height: 420 })
  const pageHeight = plan.sheet.height

  const crosses = pdfCrossMarkers(stream, pageHeight)
  assert.equal(crosses.length, 5)
  for (const [index, target] of plan.targets.entries()) {
    const marker = crosses.find(
      (candidate) => Math.hypot(candidate.x - target.x, candidate.y - target.y) < 0.002,
    )
    assert.ok(marker, `target ${index} cross at ${target.x},${target.y}`)
    near(marker.radius, 3.8, 0.001, `target ${index} cross radius`)
  }
  const originMarker = crosses.find(
    (candidate) => Math.hypot(candidate.x - plan.origin.x, candidate.y - plan.origin.y) < 0.002,
  )
  assert.ok(originMarker, 'origin cross')
  near(originMarker.radius, 6, 0.001, 'origin cross radius')

  const navySegments = pdfSegmentsPageMm(stream, pageHeight).filter(
    (segment) => segment.strokeColor === PDF_COLOR_NAVY,
  )
  const barStart = plan.sheet.width - 16 - 100
  const barEnd = plan.sheet.width - 16
  const barY = plan.sheet.height - 23
  const bar = navySegments.find(
    (segment) =>
      Math.abs(Math.abs(segment.to.x - segment.from.x) - 100) < 0.001 &&
      Math.abs(segment.from.y - segment.to.y) < 0.001 &&
      Math.abs(segment.from.y - barY) < 0.001,
  )
  assert.ok(bar, '100 mm scale bar')
  near(Math.min(bar.from.x, bar.to.x), barStart, 0.001, 'bar start')
  near(Math.max(bar.from.x, bar.to.x), barEnd, 0.001, 'bar end')
  for (let index = 0; index <= 10; index += 1) {
    const tickX = barStart + index * 10
    const tick = navySegments.find(
      (segment) =>
        Math.abs(segment.from.x - tickX) < 0.001 &&
        Math.abs(segment.to.x - tickX) < 0.001 &&
        Math.abs(segment.from.y - segment.to.y) > 1,
    )
    assert.ok(tick, `scale bar tick ${index}`)
  }

  const ink = pdfFilledBounds(stream, PDF_COLOR_INK, pageHeight)
  assert.equal(ink.length, 1)
  near(ink[0].width, 18, 0.001, 'PDF mark width')
  near(ink[0].height, 3, 0.001, 'PDF mark height')
  nearPoint(
    { x: ink[0].centerX, y: ink[0].centerY },
    { x: plan.origin.x + 12, y: plan.origin.y - 85 },
    0.001,
    'PDF mark center',
  )
})

test('orderPlacementPdf is deterministic across calls more than a second apart and across processes', async () => {
  const first = await orderPlacementPdf([placedMark], exampleSurface)
  await new Promise((resolve) => setTimeout(resolve, 1100))
  const second = await orderPlacementPdf([placedMark], exampleSurface)
  assert.equal(Buffer.compare(Buffer.from(first), Buffer.from(second)), 0)
  const hash = createHash('sha256').update(first).digest('hex')

  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const script = `
    import { createHash } from 'node:crypto'
    import { measure } from './src/geometry/geometry.ts'
    import { engravingArea, exampleSurface } from './src/geometry/surface.ts'
    import { orderPlacementPdf } from './src/export/order.ts'
    const mark = {
      type: 'svg', id: 'mark', name: 'mark.svg', paths: ['M-15 -2.5H15V2.5H-15Z'],
      x: 12, y: -85, rotation: 0, color: '#F58F74', scale: 0.6,
    }
    const placed = measure(mark, engravingArea(exampleSurface, { inner: 70, outer: 100, angle: 0, sweep: 120 }), {})
    const bytes = await orderPlacementPdf([placed], exampleSurface)
    process.stdout.write(createHash('sha256').update(bytes).digest('hex'))
  `
  const child = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--input-type=module', '-e', script],
    { cwd: repoRoot, encoding: 'utf8', timeout: 60_000 },
  )
  assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`)
  assert.equal(child.stdout.trim(), hash)

  const svgFirst = orderArtworkSvg([placedMark], exampleSurface)
  await new Promise((resolve) => setTimeout(resolve, 1100))
  assert.equal(orderArtworkSvg([placedMark], exampleSurface), svgFirst)
})

test('default editor placementPdf keeps non-deterministic timestamps and behavior', async () => {
  const before = Date.now()
  const bytes = await placementPdf([placedMark], exampleSurface)
  const after = Date.now()
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  assert.equal(doc.getPageCount(), 1)
  assert.equal(doc.catalog.getOrCreateViewerPreferences().getPrintScaling(), PrintScaling.None)
  assert.equal(doc.getTitle(), 'Engraving placement - actual size')
  const created = doc.getCreationDate()
  const modified = doc.getModificationDate()
  assert.ok(created && modified)
  assert.ok(created.getTime() >= before - 2000 && created.getTime() <= after + 2000)
  assert.ok(modified.getTime() >= before - 2000 && modified.getTime() <= after + 2000)
  assert.notEqual(created.getTime(), new Date('2000-01-01T00:00:00.000Z').getTime())
})

test('orderPlacementPdf embeds archived PNG/JPEG bytes, omits WebP/unreadable rasters, and rejects corrupt PNG/JPEG', async () => {
  const fixture = workshopLineFixture()
  const evaluation = evaluateWorkshopLineForExport(exportInput(fixture))
  assert.ok(evaluation.verified, JSON.stringify(evaluation.line.reproductionIssues))
  const { measured, surface } = evaluation.verified
  const photo = surface.photo
  assert.ok(photo, 'fixture must include an archived photo')
  assert.match(photo.src, /^data:image\/png;base64,/)
  const png = decodeArchivedPhoto(photo.src)
  assert.ok(png)
  assert.equal(png.type, 'png')
  assert.deepEqual(Buffer.from(png.bytes), Buffer.from(photo.src.split(',')[1], 'base64'))
  assert.equal(decodeArchivedPhoto('data:image/webp;base64,UklGRg=='), null)
  assert.equal(decodeArchivedPhoto('data:image/jpg;base64,AAAA'), null)
  assert.equal(decodeArchivedPhoto('not-a-data-url'), null)
  assert.equal(decodeArchivedPhoto(undefined), null)

  const pngBytes = await orderPlacementPdf(measured, surface)
  const pngDoc = await PDFDocument.load(pngBytes, { updateMetadata: false })
  assert.equal(pdfImageCount(pngDoc), 1)
  const pngPlan = placementPlan(measured, surface)
  const pngPageHeight = pngPlan.sheet.height
  const pngStream = pdfPageContentStream(pngDoc)
  assert.match(pngStream, /Do\n/)

  const jpegInput = makeJpeg({ width: photo.width, height: photo.height, orientation: 1 })
  const jpegSurface: Surface = {
    ...surface,
    photo: { ...photo, name: 'reference.jpg', src: photoDataUrl(jpegInput, 'jpeg') },
  }
  const jpegBytes = await orderPlacementPdf(measured, jpegSurface)
  const jpegDoc = await PDFDocument.load(jpegBytes, { updateMetadata: false })
  assert.equal(pdfImageCount(jpegDoc), 1)
  assert.equal(pdfImageMetadata(jpegDoc)[0].width, photo.width)
  assert.equal(pdfImageMetadata(jpegDoc)[0].height, photo.height)
  assert.deepEqual(pdfPageSizeMm(jpegDoc), pdfPageSizeMm(pngDoc))
  assert.notEqual(Buffer.compare(Buffer.from(pngBytes), Buffer.from(jpegBytes)), 0)

  const webpSurface: Surface = {
    ...surface,
    photo: { ...photo, name: 'reference.webp', src: 'data:image/webp;base64,UklGRg==' },
  }
  const webpBytes = await orderPlacementPdf(measured, webpSurface)
  const webpDoc = await PDFDocument.load(webpBytes, { updateMetadata: false })
  assert.equal(pdfImageCount(webpDoc), 0)
  assert.deepEqual(pdfPageSizeMm(webpDoc), pdfPageSizeMm(pngDoc))
  const webpStream = pdfPageContentStream(webpDoc)
  assert.equal(/\bDo\n/.test(webpStream), false)
  const pngCrosses = pdfCrossMarkers(pngStream, pngPageHeight)
  const webpCrosses = pdfCrossMarkers(webpStream, pngPageHeight)
  assert.equal(pngCrosses.length, 5)
  assert.equal(webpCrosses.length, 5)
  for (const [label, crosses] of [
    ['png', pngCrosses],
    ['webp', webpCrosses],
  ] as const) {
    for (const [index, target] of pngPlan.targets.entries()) {
      const marker = crosses.find(
        (candidate) => Math.hypot(candidate.x - target.x, candidate.y - target.y) < 0.002,
      )
      assert.ok(marker, `${label}: target ${index} cross kept`)
      near(marker.radius, 3.8, 0.001, `${label}: target ${index} radius`)
    }
    const origin = crosses.find(
      (candidate) => Math.hypot(candidate.x - pngPlan.origin.x, candidate.y - pngPlan.origin.y) < 0.002,
    )
    assert.ok(origin, `${label}: origin cross kept`)
    near(origin.radius, 6, 0.001, `${label}: origin radius`)
  }
  const pngInk = pdfFilledBounds(pngStream, PDF_COLOR_INK, pngPageHeight)
  const webpInk = pdfFilledBounds(webpStream, PDF_COLOR_INK, pngPageHeight)
  assert.ok(webpInk.length >= 2)
  assert.equal(webpInk.length, pngInk.length)
  for (const [index, bounds] of webpInk.entries()) {
    nearPoint(
      { x: bounds.centerX, y: bounds.centerY },
      { x: pngInk[index].centerX, y: pngInk[index].centerY },
      0.001,
      `webp artwork ${index} center`,
    )
    near(bounds.width, pngInk[index].width, 0.001, `webp artwork ${index} width`)
    near(bounds.height, pngInk[index].height, 0.001, `webp artwork ${index} height`)
  }
  const bar = pdfSegmentsPageMm(webpStream, pngPageHeight).find(
    (segment) =>
      segment.strokeColor === PDF_COLOR_NAVY &&
      Math.abs(Math.abs(segment.to.x - segment.from.x) - 100) < 0.001 &&
      Math.abs(segment.from.y - segment.to.y) < 0.001,
  )
  assert.ok(bar, '100 mm bar kept without raster background')
  const pngRule = pdfStrokedBounds(pngStream, PDF_COLOR_RULE, pngPageHeight)
  const webpRule = pdfStrokedBounds(webpStream, PDF_COLOR_RULE, pngPageHeight)
  const photoBox = { width: pngPlan.photo.width, height: pngPlan.photo.height }
  for (const [label, boxes] of [
    ['png', pngRule],
    ['webp', webpRule],
  ] as const) {
    const border = boxes.find(
      (box) => Math.abs(box.width - photoBox.width) < 0.01 && Math.abs(box.height - photoBox.height) < 0.01,
    )
    assert.ok(border, `${label}: photo bounds border retained`)
  }
  assert.ok(pdfBlocksHaveLabels(pngStream) && pdfBlocksHaveLabels(webpStream), 'labels retained')
  near(pngRule.length, webpRule.length, 0, 'rule blocks identical count')

  const corruptPng: Surface = {
    ...surface,
    photo: { ...photo, src: 'data:image/png;base64,AAAA' },
  }
  await assert.rejects(orderPlacementPdf(measured, corruptPng))
  const corruptJpeg: Surface = {
    ...surface,
    photo: { ...photo, src: 'data:image/jpeg;base64,AAAA' },
  }
  await assert.rejects(orderPlacementPdf(measured, corruptJpeg))
  assert.equal(
    orderArtworkSvg(measured, corruptPng),
    orderArtworkSvg(measured, surface),
    'SVG never includes photo bytes or fails on corrupt photo',
  )
  assert.equal(orderArtworkSvg(measured, webpSurface), orderArtworkSvg(measured, surface))
})

function pdfBlocksHaveLabels(stream: string): boolean {
  return (stream.match(/\bBT\n/g) ?? []).length >= 5
}

test('finish and offered finish colors never affect verified geometry or exported bytes', async () => {
  const satin = workshopLineFixture({ finishId: 'satin', name: 'ALPINE' })
  const black = workshopLineFixture({ finishId: 'black', name: 'ALPINE' })
  const satinEval = evaluateWorkshopLineForExport(exportInput(satin))
  const blackEval = evaluateWorkshopLineForExport(exportInput(black))
  assert.ok(satinEval.verified)
  assert.ok(blackEval.verified)
  assert.notEqual(satinEval.line.finishId, blackEval.line.finishId)
  assert.deepEqual(
    satinEval.verified.measured.map((layer) => layer.paths),
    blackEval.verified.measured.map((layer) => layer.paths),
  )
  const satinSvg = orderArtworkSvg(satinEval.verified.measured, satinEval.verified.surface)
  const blackSvg = orderArtworkSvg(blackEval.verified.measured, blackEval.verified.surface)
  assert.equal(satinSvg, blackSvg)
  const satinPdf = await orderPlacementPdf(satinEval.verified.measured, satinEval.verified.surface)
  const blackPdf = await orderPlacementPdf(blackEval.verified.measured, blackEval.verified.surface)
  assert.equal(Buffer.compare(Buffer.from(satinPdf), Buffer.from(blackPdf)), 0)

  const differentOfferedDraft = submissionDraft((draft) => {
    draft.finishes = [
      { id: 'satin', name: 'Different Satin Name', color: '#00FF00' },
      { id: 'black', name: 'Different Black Name', color: '#FF00FF' },
    ]
  })
  const differentOffered = workshopLineFixture({
    variant: submissionVariant(differentOfferedDraft, 'satin'),
    finishId: 'satin',
    name: 'ALPINE',
  })
  const differentEval = evaluateWorkshopLineForExport(exportInput(differentOffered))
  assert.ok(differentEval.verified, JSON.stringify(differentEval.line.reproductionIssues))
  const differentSvg = orderArtworkSvg(differentEval.verified.measured, differentEval.verified.surface)
  const differentPdf = await orderPlacementPdf(
    differentEval.verified.measured,
    differentEval.verified.surface,
  )
  assert.equal(differentSvg, satinSvg)
  assert.equal(Buffer.compare(Buffer.from(differentPdf), Buffer.from(satinPdf)), 0)
  for (const output of [satinSvg, differentSvg, Buffer.from(satinPdf).toString('latin1')]) {
    for (const forbidden of ['#A9B4C0', '#111111', '#00FF00', '#FF00FF', '#F58F74', 'A9B4C0', '111111']) {
      assert.equal(output.includes(forbidden), false, `${forbidden} leaked into export`)
    }
  }
})

test('evaluateWorkshopLineForExport keeps the line view unchanged and exposes verified inputs only when reproducible', () => {
  const base = workshopLineFixture({ callerAssets: [workshopMarkAsset()] })
  const markName = workshopMarkAsset().name
  const input = exportInput(base)
  const evaluation = evaluateWorkshopLineForExport(input)
  const line = evaluateWorkshopLine(input)
  assert.deepEqual(evaluation.line, line)
  assert.deepEqual(evaluation.line.reproductionIssues, [])
  assert.equal(evaluation.line.reproducible, true)
  assert.equal(evaluation.line.productionOutputAllowed, true)
  assert.deepEqual(Object.keys(evaluation.line), Object.keys(line))
  assert.ok(evaluation.verified)
  const parsedContent = base.submission.content as {
    preset: { surface: Surface }
    finishId: string
  }
  assert.deepEqual(evaluation.verified.surface, parsedContent.preset.surface)
  assert.equal(evaluation.verified.preset.finishId, parsedContent.finishId)
  assert.ok(evaluation.verified.measured.length >= 1)
  assert.ok(evaluation.verified.measured.every((layer) => layer.valid && layer.paths.length > 0))

  const submissionClone = structuredClone(base.submission)
  const presetContent = submissionClone.content as {
    preset: { startingLayers: Array<{ permissions: { move: boolean } }> }
  }
  presetContent.preset.startingLayers[0].permissions.move = false
  const presetMismatchSubmission = {
    ...submissionClone,
    content: presetContent,
    contentSha256: contentDigest(presetContent),
  }
  const previewMismatchSubmission = structuredClone(base.submission)
  const preview = previewMismatchSubmission.preview as { layers: Array<{ paths: string[] }> }
  preview.layers[0].paths = ['M0 0L1 1Z']
  const wrongShopSubmission = {
    ...structuredClone(base.submission),
    shopId: SHOP_B,
  }
  const missingAssetRevision = {
    ...cloneRevision(base.revision),
    assets: base.revision.assets.filter((asset) => asset.name !== markName),
  }
  const mismatchedAssetRevision = cloneRevision(base.revision)
  mismatchedAssetRevision.assets = mismatchedAssetRevision.assets.map((asset) =>
    asset.name === markName
      ? { ...asset, bytes: Buffer.from('tampered asset bytes'), byteLength: 20 }
      : asset,
  )
  const corruptFontRevision = rehashRevision(base.revision, 'fonts/bundled/inter/latin.woff', {
    bytes: Buffer.from('damaged pinned font bytes'),
  })

  type Case = {
    label: string
    code: ReproductionIssueCode
    fixture: ReturnType<typeof workshopLineFixture>
    overrides: {
      submission?: WorkshopLineEvaluationInput['submission']
      revision?: WorkshopLineEvaluationInput['revision']
    }
  }
  const cases: Case[] = [
    {
      label: 'submission_missing',
      code: 'submission_missing',
      fixture: base,
      overrides: { submission: null },
    },
    {
      label: 'submission_invalid',
      code: 'submission_invalid',
      fixture: base,
      overrides: { submission: wrongShopSubmission },
    },
    { label: 'revision_missing', code: 'revision_missing', fixture: base, overrides: { revision: null } },
    {
      label: 'revision_invalid',
      code: 'revision_invalid',
      fixture: base,
      overrides: { revision: { ...cloneRevision(base.revision), contentSha256: 'a'.repeat(64) } },
    },
    {
      label: 'archived_asset_missing',
      code: 'archived_asset_missing',
      fixture: base,
      overrides: { revision: missingAssetRevision },
    },
    {
      label: 'archived_asset_mismatch',
      code: 'archived_asset_mismatch',
      fixture: base,
      overrides: { revision: mismatchedAssetRevision },
    },
    {
      label: 'pinned_font_invalid',
      code: 'pinned_font_invalid',
      fixture: base,
      overrides: { revision: corruptFontRevision },
    },
    {
      label: 'preset_mismatch',
      code: 'preset_mismatch',
      fixture: base,
      overrides: { submission: presetMismatchSubmission },
    },
    {
      label: 'geometry_mismatch',
      code: 'geometry_mismatch',
      fixture: base,
      overrides: { submission: previewMismatchSubmission },
    },
  ]
  const longNameVariant = submissionVariant(
    submissionDraft((draft, caption, entry) => {
      caption.size = 12
      entry.caption = { required: true, maxLength: 64, fonts: ['Inter', 'Oswald', 'Roboto Slab'] }
      draft.sector = { inner: 83, outer: 100, angle: 0, sweep: 120 }
    }),
  )
  const invalidItem = invalidItemFitFixture({
    variant: longNameVariant,
    name: 'ALPINE CLUB gjpqy RACING TEAM',
  })
  cases.push({
    label: 'item_fit_invalid',
    code: 'item_fit_invalid',
    fixture: invalidItem,
    overrides: {},
  })
  for (const entry of cases) {
    const caseInput = exportInput(entry.fixture, entry.overrides)
    const result = evaluateWorkshopLineForExport(caseInput)
    const caseLine = evaluateWorkshopLine(caseInput)
    assert.ok(
      result.line.reproductionIssues.includes(entry.code),
      `${entry.label}: ${JSON.stringify(result.line.reproductionIssues)}`,
    )
    assert.equal(result.line.reproducible, false, entry.label)
    assert.equal(result.line.productionOutputAllowed, false, entry.label)
    assert.equal(result.verified, null, `${entry.label}: verified must be null`)
    assert.deepEqual(result.line, caseLine, entry.label)
  }
  assert.ok(base.revision.assets.some((asset) => asset.name === markName))
  assert.deepEqual(base.revision.assets.length, cloneRevision(base.revision).assets.length)
  assert.equal(
    evaluateWorkshopLineForExport(exportInput(base)).verified?.measured.length,
    evaluation.verified.measured.length,
  )
})
