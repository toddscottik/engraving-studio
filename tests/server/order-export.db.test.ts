import assert from 'node:assert/strict'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { test } from 'node:test'
import type { Pool } from 'pg'
import paper from 'paper'
import { PDFDocument, PrintScaling } from 'pdf-lib'
import { closeDatabase } from '../../server/db.ts'
import { runMigrations } from '../../server/migrate.ts'
import { frame, type Surface } from '../../src/geometry/surface.ts'
import {
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  TOKEN_B,
  authHeaders,
  reviewPath,
  reviewRequestBody,
  reviewedVariant,
  sampleMerchantDraft,
  sendHttp,
  type HttpResponse,
  type TestAsset,
} from './review-fixtures.ts'
import {
  createRevisionSchema,
  openRevisionService,
  postPublicationRequest,
  postReviewRequest,
  publicationPath,
  publicationRequestBody,
  type PublicationSummaryResponse,
  type RevisionSchema,
  type RevisionService,
} from './revision-fixtures.ts'
import {
  openShopperSessionRequest,
  shopperSessionsPath,
  type ShopperSessionSnapshotResponse,
} from './session-fixtures.ts'
import { postSubmissionRequest, submissionBody, submissionCreatePath } from './submission-fixtures.ts'
import { integrationSkipReason } from './helpers.ts'
import {
  PDF_COLOR_INK,
  PDF_COLOR_NAVY,
  PDF_COLOR_RULE,
  mmToPt,
  parseArtworkSvg,
  pdfCrossMarkers,
  pdfFilledBounds,
  pdfImageCount,
  pdfPageContentStream,
  pdfPageSizeMm,
  pdfSegmentsPageMm,
  pdfStrokedBounds,
} from '../export-inspection.ts'

const skip = integrationSkipReason()
const VARIANT_ID = 'ring-56t'

type Variant = ReturnType<typeof reviewedVariant>
type SubmissionSnapshot = {
  submissionId: string
  shopId: string
  variantId: string
  sessionId: string
  revisionId: string
  targetLayerId: string
  name: string
  finishId: string
  finish: { id: string; name: string; color?: string }
  createdAt: string
  contentSha256: string
  content: { preset: { surface: Surface } }
  preview: unknown
  fit: unknown
}
type LineBinding = {
  orderLineId: string
  submissionId: string
  variantId: string
  sessionId: string
  revisionId: string
}

function near(actual: number, expected: number, tolerance = 0.001, label = ''): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label ? `${label}: ` : ''}${actual} != ${expected} (tolerance ${tolerance})`,
  )
}

type RecordingPool = Pool & { queries: string[] }

function recordingPool(pool: Pool): RecordingPool {
  const queries: string[] = []
  const wrapper = {
    queries,
    query: (sql: string, params?: unknown[]) => {
      queries.push(sql)
      return pool.query(sql, params)
    },
    connect: () => pool.connect(),
    end: () => pool.end(),
  } as unknown as RecordingPool
  return wrapper
}

function productionTables(): string[] {
  return [
    'shops',
    'variants',
    'assets',
    'variant_reviews',
    'review_assets',
    'published_revisions',
    'revision_assets',
    'published_variants',
    'shopper_sessions',
    'shopper_submissions',
    'order_confirmations',
    'order_line_bindings',
  ]
}

async function databaseSnapshot(pool: Pool): Promise<Record<string, string[]>> {
  const snapshot: Record<string, string[]> = {}
  for (const table of productionTables()) {
    const result = await pool.query<{ row: string }>(
      `SELECT row_to_json(t)::text AS row FROM (SELECT * FROM ${table}) t ORDER BY 1`,
    )
    snapshot[table] = result.rows.map((entry) => entry.row)
  }
  return snapshot
}

async function tableCounts(pool: Pool): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const table of productionTables()) {
    const result = await pool.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${table}`)
    counts[table] = result.rows[0].count
  }
  return counts
}

async function withAllTriggersDisabled<T>(pool: Pool, tables: string[], run: () => Promise<T>): Promise<T> {
  for (const table of tables) await pool.query(`ALTER TABLE ${table} DISABLE TRIGGER ALL`)
  let failure: unknown
  let result: T | undefined
  try {
    result = await run()
  } catch (error) {
    failure = error
  } finally {
    for (const table of [...tables].reverse()) {
      await pool.query(`ALTER TABLE ${table} ENABLE TRIGGER ALL`)
    }
  }
  if (failure) throw failure
  return result as T
}

function exportPath(shopId: string, orderId: string, lineId: string, format: 'svg' | 'pdf'): string {
  return `/shops/${encodeURIComponent(shopId)}/orders/${encodeURIComponent(orderId)}/lines/${encodeURIComponent(lineId)}/${format === 'svg' ? 'artwork.svg' : 'placement.pdf'}`
}

function sendBinary(
  baseUrl: string,
  target: string,
  options: { method?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer; text: string }> {
  const url = new URL(baseUrl)
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: url.hostname,
        port: Number(url.port),
        path: target,
        method: options.method ?? 'GET',
        headers: options.headers ?? { authorization: `Bearer ${TOKEN_A}` },
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const body = Buffer.concat(chunks)
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body,
            text: body.toString('utf8'),
          })
        })
      },
    )
    req.setTimeout(30_000, () => req.destroy(new Error(`Export request timed out: ${target}`)))
    req.on('error', reject)
    req.end()
  })
}

function assertExportError(
  response: { status: number; headers: IncomingHttpHeaders; text: string },
  status: number,
  body: unknown,
): void {
  assert.equal(response.status, status, response.text)
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(response.headers['content-disposition'], undefined)
  assert.deepEqual(JSON.parse(response.text), body)
}

async function publishVariant(
  baseUrl: string,
  variant: Variant,
  options: {
    shopId?: string
    variantId?: string
    token?: string
    callerAssets?: TestAsset[]
  } = {},
): Promise<PublicationSummaryResponse> {
  const shopId = options.shopId ?? SHOP_A
  const variantId = options.variantId ?? variant.preset.variant.id
  const token = options.token ?? TOKEN_A
  const callerAssets = options.callerAssets ?? []
  const reviewResponse = await postReviewRequest(
    baseUrl,
    reviewRequestBody({ variant, assets: callerAssets }),
    { token, path: reviewPath(shopId, variantId) },
  )
  assert.equal(reviewResponse.status, 201, reviewResponse.text)
  const review = reviewResponse.body as { reviewId: string }
  const publishResponse = await postPublicationRequest(
    baseUrl,
    publicationRequestBody(variant, callerAssets, { reviewId: review.reviewId }),
    { token, path: publicationPath(shopId, variantId) },
  )
  assert.equal(publishResponse.status, 201, publishResponse.text)
  return publishResponse.body as PublicationSummaryResponse
}

async function openSession(
  baseUrl: string,
  shopId = SHOP_A,
  variantId = VARIANT_ID,
): Promise<ShopperSessionSnapshotResponse> {
  const response = await openShopperSessionRequest(baseUrl, {
    path: shopperSessionsPath(shopId, variantId),
  })
  assert.equal(response.status, 201, response.text)
  return response.body as ShopperSessionSnapshotResponse
}

async function submitLine(
  baseUrl: string,
  session: ShopperSessionSnapshotResponse,
  options: {
    name: string
    finishId?: string
    edits?: Array<Record<string, unknown>>
    shopId?: string
    variantId?: string
  },
): Promise<SubmissionSnapshot> {
  const shopId = options.shopId ?? SHOP_A
  const variantId = options.variantId ?? VARIANT_ID
  const response = await postSubmissionRequest(
    baseUrl,
    submissionBody({
      sessionId: session.sessionId,
      revisionId: session.revisionId,
      targetLayerId: 'caption',
      name: options.name,
      finishId: options.finishId ?? 'satin',
      edits: options.edits ?? [],
    }),
    { path: submissionCreatePath(session.sessionId, shopId, variantId) },
  )
  assert.equal(response.status, 201, response.text)
  return response.body as SubmissionSnapshot
}

function bindingFor(
  orderLineId: string,
  submission: Pick<SubmissionSnapshot, 'submissionId' | 'variantId' | 'sessionId' | 'revisionId'>,
): LineBinding {
  return {
    orderLineId,
    submissionId: submission.submissionId,
    variantId: submission.variantId,
    sessionId: submission.sessionId,
    revisionId: submission.revisionId,
  }
}

function archivedVariant(
  options: {
    variantId?: string
    variantName?: string
    text?: string
    finishId?: string
    markingField?: ReturnType<typeof sampleMerchantDraft>['markingField']
    surfacePhotoSrc?: string
  } = {},
): Variant {
  const draft = sampleMerchantDraft({
    ...(options.variantId === undefined ? {} : { variantId: options.variantId }),
    ...(options.variantName === undefined ? {} : { variantName: options.variantName }),
  })
  const caption = draft.startingLayers[0]?.layer
  if (!caption || caption.type !== 'text') throw new Error('Expected fixture caption.')
  caption.text = options.text ?? 'ALPINE CLUB'
  draft.fixedArt = [
    {
      id: 'fixed-mark',
      type: 'svg',
      name: 'Merchant mark',
      color: '#FFFFFF',
      rotation: 0,
      x: 12,
      y: -85,
      scale: 0.6,
      paths: ['M-15 -2.5H15V2.5H-15Z'],
      sourceSvg: '<svg><path d="M-15 -2.5H15V2.5H-15Z"/></svg>',
    },
  ]
  if (options.markingField) draft.markingField = options.markingField
  if (options.surfacePhotoSrc) {
    if (!draft.surface.photo) throw new Error('Expected fixture photo.')
    draft.surface.photo.src = options.surfacePhotoSrc
  }
  return reviewedVariant({ draft, finishId: options.finishId ?? 'satin' })
}

function rotatedVariantB(): Variant {
  const draft = sampleMerchantDraft()
  const caption = draft.startingLayers[0]?.layer
  if (!caption || caption.type !== 'text') throw new Error('Expected fixture caption.')
  caption.text = 'ALPINE CREW'
  if (!draft.sector) throw new Error('Expected fixture sector.')
  draft.sector.angle = 12
  return reviewedVariant({ draft, finishId: 'black' })
}

function postConfirmation(
  baseUrl: string,
  orderId: string,
  lines: LineBinding[],
  options: { shopId?: string; token?: string } = {},
): Promise<HttpResponse> {
  return sendHttp(
    baseUrl,
    `/shops/${encodeURIComponent(options.shopId ?? SHOP_A)}/orders/${encodeURIComponent(orderId)}/confirmation`,
    {
      method: 'POST',
      headers: { ...authHeaders(options.token ?? TOKEN_A) },
      body: JSON.stringify({ shopId: options.shopId ?? SHOP_A, lines }),
    },
  )
}

function getWorkshop(
  baseUrl: string,
  orderId: string,
  options: { shopId?: string; token?: string } = {},
): Promise<HttpResponse> {
  return sendHttp(
    baseUrl,
    `/shops/${encodeURIComponent(options.shopId ?? SHOP_A)}/orders/${encodeURIComponent(orderId)}/workshop`,
    { method: 'GET', headers: { authorization: `Bearer ${options.token ?? TOKEN_A}` } },
  )
}

function verifyRealSvg(svg: string, variant: Variant): void {
  const parsed = parseArtworkSvg(svg)
  const expectedFrame = frame(variant.preset.surface)
  near(parsed.width, expectedFrame.width, 0.001, 'SVG width mm')
  near(parsed.height, expectedFrame.height, 0.001, 'SVG height mm')
  near(parsed.width, parsed.viewBoxWidth, 0.001, 'SVG viewBox width')
  near(parsed.height, parsed.viewBoxHeight, 0.001, 'SVG viewBox height')
  assert.match(svg, /<svg[^>]*fill="black" stroke="none">/)
  assert.equal(/<(?:image|text|rect|circle|line|use|defs|style|script)\b/i.test(svg), false)
  assert.equal(/data:image|#A9B4C0|#111111|Satin silver|Black oxide/i.test(svg), false)
  assert.ok(parsed.pathData.length >= 2, 'archived fixture SVG has caption and fixed mark paths')
  const mark = parsed.pathData
    .map((data) => new paper.CompoundPath(data).bounds)
    .find(
      (bounds) =>
        Math.abs(bounds.width - 18) < 0.001 &&
        Math.abs(bounds.height - 3) < 0.001 &&
        Math.abs(bounds.center.x - 12) < 0.001 &&
        Math.abs(bounds.center.y + 85) < 0.001,
    )
  assert.ok(mark, 'fixed 18x3 mm mark at item X=12, Y=-85 in SVG')
  near(mark.center.x - parsed.viewBoxLeft, -parsed.viewBoxLeft + 12, 0.001, 'SVG mark page X')
  near(mark.center.y - parsed.viewBoxTop, -parsed.viewBoxTop - 85, 0.001, 'SVG mark page Y')
}

async function verifyRealPdf(pdf: Uint8Array, variant: Variant): Promise<void> {
  assert.match(Buffer.from(pdf).toString('latin1', 0, 5), /^%PDF-/)
  const doc = await PDFDocument.load(pdf, { updateMetadata: false })
  assert.equal(doc.getPageCount(), 1)
  assert.equal(doc.catalog.getOrCreateViewerPreferences().getPrintScaling(), PrintScaling.None)
  assert.equal(doc.getTitle(), 'Engraving placement - actual size')
  assert.equal(doc.getCreator(), 'Engraving Studio')
  assert.equal(doc.getProducer(), 'pdf-lib (https://github.com/Hopding/pdf-lib)')
  assert.equal(doc.getCreationDate()?.toISOString(), '2000-01-01T00:00:00.000Z')
  assert.equal(doc.getModificationDate()?.toISOString(), '2000-01-01T00:00:00.000Z')
  const size = pdfPageSizeMm(doc)
  // The archived 1600px template photo at template calibration selects A2.
  near(size.width, 420, 0.001, 'PDF page width mm')
  near(size.height, 594, 0.001, 'PDF page height mm')
  near(doc.getPage(0).getWidth(), mmToPt(420), 0.001, 'PDF page width pt')
  near(doc.getPage(0).getHeight(), mmToPt(594), 0.001, 'PDF page height pt')
  assert.equal(pdfImageCount(doc), 1, 'archived PNG photo embedded as raster background')
  const stream = pdfPageContentStream(doc)
  const pageHeight = size.height
  const surface = variant.preset.surface
  const frameData = frame(surface)

  const crosses = pdfCrossMarkers(stream, pageHeight)
  assert.equal(crosses.length, 5)
  const origin = crosses.find((candidate) => Math.abs(candidate.radius - 6) < 0.001)
  assert.ok(origin, 'large origin cross')
  for (const [index, targetOffset] of frameData.points.entries()) {
    const marker = crosses.find(
      (candidate) =>
        Math.abs(candidate.radius - 3.8) < 0.001 &&
        Math.hypot(candidate.x - (origin.x + targetOffset.x), candidate.y - (origin.y + targetOffset.y)) <
          0.003,
    )
    assert.ok(marker, `archived calibration target ${index} at expected offset`)
  }

  const ink = pdfFilledBounds(stream, PDF_COLOR_INK, pageHeight)
  const mark = ink.find(
    (bounds) =>
      Math.abs(bounds.width - 18) < 0.001 &&
      Math.abs(bounds.height - 3) < 0.001 &&
      Math.abs(bounds.centerX - (origin.x + 12)) < 0.001 &&
      Math.abs(bounds.centerY - (origin.y - 85)) < 0.001,
  )
  assert.ok(mark, 'fixed 18x3 mm mark at PDF origin + (12, -85)')

  const navySegments = pdfSegmentsPageMm(stream, pageHeight).filter(
    (segment) => segment.strokeColor === PDF_COLOR_NAVY,
  )
  const bar = navySegments.find(
    (segment) =>
      Math.abs(Math.abs(segment.to.x - segment.from.x) - 100) < 0.001 &&
      Math.abs(segment.from.y - segment.to.y) < 0.001,
  )
  assert.ok(bar, '100 mm scale bar in real exported PDF')
  near(Math.min(bar.from.x, bar.to.x), 420 - 16 - 100, 0.001, 'PDF bar start')
  near(Math.max(bar.from.x, bar.to.x), 420 - 16, 0.001, 'PDF bar end')
  near(bar.from.y, 594 - 23, 0.001, 'PDF bar Y')

  const ruleBoxes = pdfStrokedBounds(stream, PDF_COLOR_RULE, pageHeight)
  const photoBorder = ruleBoxes.find(
    (box) => Math.abs(box.width - frameData.width) < 0.01 && Math.abs(box.height - frameData.height) < 0.01,
  )
  assert.ok(photoBorder, 'photo bounds border retained in PDF')
  assert.equal(Buffer.from(pdf).toString('latin1').includes('A9B4C0'), false, 'finish color not in PDF')
}

test(
  'exports archived A SVG/PDF byte-identically after rotated B, is deterministic across time/restart, SELECT-only and scoped',
  { skip },
  async () => {
    const schema: RevisionSchema = await createRevisionSchema('export-main')
    let currentPool: Pool | undefined
    let service: RevisionService | undefined
    try {
      const initialPool = schema.createPool()
      currentPool = initialPool
      const recording = recordingPool(initialPool)
      await runMigrations(initialPool)
      service = await openRevisionService(recording)
      let baseUrl = service.url

      const variantA = archivedVariant({ text: 'ALPINE CLUB', finishId: 'satin' })
      const photo = variantA.preset.surface.photo
      assert.ok(photo && /^data:image\/png;base64,/.test(photo.src))
      assert.equal(variantA.preset.surface.reference?.pixels.length, 4)
      const publishedA = await publishVariant(baseUrl, variantA)
      const sessionA = await openSession(baseUrl)
      const sessionB = await openSession(baseUrl)
      const sessionC = await openSession(baseUrl)
      assert.equal(sessionA.revisionId, publishedA.revisionId)
      const submissionA = await submitLine(baseUrl, sessionA, { name: 'ALPINE', finishId: 'satin' })
      const submissionB = await submitLine(baseUrl, sessionB, { name: 'ALPINE', finishId: 'black' })
      const submissionC = await submitLine(baseUrl, sessionC, {
        name: 'EDITED 56',
        finishId: 'satin',
        edits: [{ type: 'font', layerId: 'caption', font: 'Oswald' }],
      })
      const orderId = 'order-export-main'
      const bindings = [
        bindingFor('line-c', submissionC),
        bindingFor('line-a', submissionA),
        bindingFor('line-b', submissionB),
      ]
      const confirmed = await postConfirmation(baseUrl, orderId, bindings)
      assert.equal(confirmed.status, 201, confirmed.text)
      const replay = await postConfirmation(baseUrl, orderId, [...bindings].reverse())
      assert.equal(replay.status, 200, replay.text)
      assert.deepEqual(replay.body, confirmed.body)

      const workshopBefore = await getWorkshop(baseUrl, orderId)
      assert.equal(workshopBefore.status, 200, workshopBefore.text)
      const workshopBody = workshopBefore.body as {
        status: string
        productionOutputAllowed: boolean
        lines: Array<Record<string, unknown>>
      }
      assert.equal(workshopBody.status, 'ready')
      assert.equal(workshopBody.productionOutputAllowed, true)
      assert.deepEqual(
        workshopBody.lines.map((line) => line.orderLineId),
        ['line-a', 'line-b', 'line-c'],
      )
      for (const line of workshopBody.lines) {
        assert.equal(line.reproducible, true)
        assert.equal(line.productionOutputAllowed, true)
        assert.deepEqual(line.reproductionIssues, [])
        assert.equal('verified' in line, false)
      }
      assert.equal(workshopBefore.text.includes('"verified"'), false)
      assert.equal(workshopBody.lines[0].finishId, 'satin')
      assert.equal(workshopBody.lines[1].finishId, 'black')

      const stateBefore = await databaseSnapshot(initialPool)
      const countsBefore = await tableCounts(initialPool)

      async function getExport(lineId: string, format: 'svg' | 'pdf', token = TOKEN_A) {
        return sendBinary(baseUrl, exportPath(SHOP_A, orderId, lineId, format), {
          headers: { authorization: `Bearer ${token}` },
        })
      }

      const aSvg = await getExport('line-a', 'svg')
      assert.equal(aSvg.status, 200, aSvg.text)
      assert.equal(aSvg.headers['content-type'], 'image/svg+xml; charset=utf-8')
      assert.equal(
        aSvg.headers['content-disposition'],
        `attachment; filename="${orderId}-line-a-artwork.svg"`,
      )
      assert.equal(aSvg.headers['cache-control'], 'no-store')
      assert.equal(aSvg.headers['x-content-type-options'], 'nosniff')
      assert.equal(aSvg.headers['content-length'], String(aSvg.body.length))
      const aPdf = await getExport('line-a', 'pdf')
      assert.equal(aPdf.status, 200, aPdf.text)
      assert.equal(aPdf.headers['content-type'], 'application/pdf')
      assert.equal(
        aPdf.headers['content-disposition'],
        `attachment; filename="${orderId}-line-a-placement.pdf"`,
      )
      assert.equal(aPdf.headers['content-length'], String(aPdf.body.length))
      verifyRealSvg(aSvg.text, variantA)
      await verifyRealPdf(aPdf.body, variantA)
      assert.equal(aSvg.text.includes(publishedA.revisionId), false)

      // Same verified geometry with selected satin vs black finish produce identical bytes.
      const bSvg = await getExport('line-b', 'svg')
      const bPdf = await getExport('line-b', 'pdf')
      assert.equal(bSvg.status, 200, bSvg.text)
      assert.equal(bPdf.status, 200, bPdf.text)
      assert.equal(bSvg.text, aSvg.text)
      assert.equal(Buffer.compare(bPdf.body, aPdf.body), 0)
      const cSvg = await getExport('line-c', 'svg')
      const cPdf = await getExport('line-c', 'pdf')
      assert.equal(cSvg.status, 200, cSvg.text)
      assert.equal(cPdf.status, 200, cPdf.text)
      assert.notEqual(cSvg.text, aSvg.text)
      assert.match(cSvg.text, /^<svg\b/)
      assert.match(cPdf.body.toString('latin1', 0, 5), /^%PDF-/)
      assert.deepEqual(await databaseSnapshot(initialPool), stateBefore)
      assert.deepEqual(await tableCounts(initialPool), countsBefore)

      // Publish rotated B with the current pointer moved to B.
      const variantB = rotatedVariantB()
      const publishedB = await publishVariant(baseUrl, variantB)
      assert.notEqual(publishedB.revisionId, publishedA.revisionId)
      const pointer = await initialPool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(pointer.rows, [{ current_revision_id: publishedB.revisionId }])

      recording.queries.length = 0
      const stateBeforePostB = await databaseSnapshot(initialPool)
      const countsBeforePostB = await tableCounts(initialPool)
      for (const lineId of ['line-a', 'line-b', 'line-c']) {
        const svg = await getExport(lineId, 'svg')
        const pdf = await getExport(lineId, 'pdf')
        assert.equal(svg.status, 200, svg.text)
        assert.equal(pdf.status, 200, pdf.text)
        if (lineId === 'line-a') {
          assert.equal(svg.text, aSvg.text)
          assert.equal(Buffer.compare(pdf.body, aPdf.body), 0)
          verifyRealSvg(svg.text, variantA)
          await verifyRealPdf(pdf.body, variantA)
        } else if (lineId === 'line-b') {
          assert.equal(svg.text, bSvg.text)
          assert.equal(Buffer.compare(pdf.body, bPdf.body), 0)
        } else {
          assert.equal(svg.text, cSvg.text)
          assert.equal(Buffer.compare(pdf.body, cPdf.body), 0)
        }
        assert.equal(svg.text.includes(publishedB.revisionId), false)
        assert.equal(svg.text.includes('ALPINE CREW'), false)
        assert.equal(svg.text.includes('Black oxide'), false)
      }
      assert.ok(recording.queries.length >= 6)
      for (const sql of recording.queries) {
        assert.match(sql.trim(), /^SELECT\b/i)
        assert.equal(/\b(INSERT|UPDATE|DELETE|LOCK|FOR\s+(SHARE|UPDATE))\b/i.test(sql), false)
        assert.equal(/published_variants/.test(sql), false)
      }
      assert.deepEqual(await databaseSnapshot(initialPool), stateBeforePostB)
      assert.deepEqual(await tableCounts(initialPool), countsBeforePostB)

      // Deterministic over time.
      await new Promise((resolve) => setTimeout(resolve, 1100))
      const delayedPdf = await getExport('line-a', 'pdf')
      assert.equal(delayedPdf.status, 200, delayedPdf.text)
      assert.equal(Buffer.compare(delayedPdf.body, aPdf.body), 0)
      const delayedSvg = await getExport('line-a', 'svg')
      assert.equal(delayedSvg.text, aSvg.text)

      // Cross-shop, unknown order/line and unconfirmed mappings.
      const variantShopB = archivedVariant({
        text: 'SHOP B',
        variantName: 'Shop B Variant',
      })
      const publishedShopB = await publishVariant(baseUrl, variantShopB, {
        shopId: SHOP_B,
        token: TOKEN_B,
      })
      const sessionShopB = await openSession(baseUrl, SHOP_B)
      const submissionShopB = await submitLine(baseUrl, sessionShopB, {
        name: 'SHOP B 56',
        shopId: SHOP_B,
      })
      const confirmShopB = await postConfirmation(
        baseUrl,
        'order-shop-b',
        [bindingFor('line-a', submissionShopB)],
        { shopId: SHOP_B, token: TOKEN_B },
      )
      assert.equal(confirmShopB.status, 201, confirmShopB.text)

      const tokenBOnA = await sendBinary(baseUrl, exportPath(SHOP_A, orderId, 'line-a', 'svg'), {
        headers: { authorization: `Bearer ${TOKEN_B}` },
      })
      assertExportError(tokenBOnA, 403, { error: 'forbidden' })
      const tokenAOnB = await sendBinary(baseUrl, exportPath(SHOP_B, 'order-shop-b', 'line-a', 'pdf'), {
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertExportError(tokenAOnB, 403, { error: 'forbidden' })
      const shopBUnknownOrder = await sendBinary(baseUrl, exportPath(SHOP_B, orderId, 'line-a', 'svg'), {
        headers: { authorization: `Bearer ${TOKEN_B}` },
      })
      assertExportError(shopBUnknownOrder, 404, { error: 'order_not_found' })
      const tokenAOnShopBOrder = await sendBinary(
        baseUrl,
        exportPath(SHOP_A, 'order-shop-b', 'line-a', 'svg'),
        { headers: { authorization: `Bearer ${TOKEN_A}` } },
      )
      assertExportError(tokenAOnShopBOrder, 404, { error: 'order_not_found' })
      const missingOrder = await sendBinary(baseUrl, exportPath(SHOP_A, 'order-unknown', 'line-a', 'svg'), {
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertExportError(missingOrder, 404, { error: 'order_not_found' })
      const unconfirmed = await sendBinary(
        baseUrl,
        exportPath(SHOP_A, 'order-not-confirmed', 'line-a', 'pdf'),
        { headers: { authorization: `Bearer ${TOKEN_A}` } },
      )
      assertExportError(unconfirmed, 404, { error: 'order_not_found' })
      const missingLine = await sendBinary(baseUrl, exportPath(SHOP_A, orderId, 'line-missing', 'svg'), {
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertExportError(missingLine, 404, { error: 'line_not_found' })
      for (const response of [missingOrder, unconfirmed, missingLine, tokenBOnA, tokenAOnB]) {
        for (const secret of [
          'ALPINE',
          'EDITED 56',
          'SHOP B 56',
          publishedA.revisionId,
          publishedB.revisionId,
          publishedShopB.revisionId,
          TOKEN_A,
          TOKEN_B,
        ]) {
          assert.equal(response.text.includes(secret), false, `${secret} leaked`)
        }
      }

      const workshopAfterB = await getWorkshop(baseUrl, orderId)
      assert.equal(workshopAfterB.status, 200, workshopAfterB.text)
      assert.deepEqual(workshopAfterB.body, workshopBefore.body)
      // The same archived revision A still serves after confirmation replay and B publication.
      const stateAfterCrossShop = await databaseSnapshot(initialPool)
      const countsAfterCrossShop = await tableCounts(initialPool)
      const shopBOrder = await sendBinary(baseUrl, exportPath(SHOP_B, 'order-shop-b', 'line-a', 'svg'), {
        headers: { authorization: `Bearer ${TOKEN_B}` },
      })
      assert.equal(shopBOrder.status, 200, shopBOrder.text)
      assert.deepEqual(await databaseSnapshot(initialPool), stateAfterCrossShop)
      assert.deepEqual(await tableCounts(initialPool), countsAfterCrossShop)

      // Restart the service and pool; archived A bytes stay identical.
      const errorsBeforeRestart = [...service.errors]
      await service.close()
      service = undefined
      await closeDatabase(initialPool)
      currentPool = undefined
      const reopenedPool = schema.createPool()
      currentPool = reopenedPool
      const repeated = await runMigrations(reopenedPool)
      assert.deepEqual(
        repeated.map((entry) => [entry.version, entry.applied]),
        [
          ['001', false],
          ['002', false],
          ['003', false],
        ],
      )
      service = await openRevisionService(reopenedPool)
      baseUrl = service.url
      const restartedSvg = await sendBinary(baseUrl, exportPath(SHOP_A, orderId, 'line-a', 'svg'), {
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      const restartedPdf = await sendBinary(baseUrl, exportPath(SHOP_A, orderId, 'line-a', 'pdf'), {
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assert.equal(restartedSvg.status, 200, restartedSvg.text)
      assert.equal(restartedPdf.status, 200, restartedPdf.text)
      assert.equal(restartedSvg.text, aSvg.text)
      assert.equal(Buffer.compare(restartedPdf.body, aPdf.body), 0)
      assert.deepEqual(await databaseSnapshot(reopenedPool), stateAfterCrossShop)
      assert.deepEqual(await tableCounts(reopenedPool), countsAfterCrossShop)
      assert.deepEqual(service.errors, errorsBeforeRestart)
      assert.deepEqual(errorsBeforeRestart, [])
      const pointerAfter = await reopenedPool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(pointerAfter.rows, [{ current_revision_id: publishedB.revisionId }])
    } finally {
      if (service) await service.close().catch(() => undefined)
      if (currentPool) await closeDatabase(currentPool).catch(() => undefined)
      await schema.cleanup()
    }
  },
)

test(
  'refuses held/corrupt lines with 409 issues or export_failed while advisory machine fit exports succeed',
  { skip },
  async () => {
    const schema = await createRevisionSchema('export-gate')
    const pool = schema.createPool()
    let service: RevisionService | undefined
    try {
      await runMigrations(pool)
      service = await openRevisionService(pool)
      const baseUrl = service.url

      // Unknown, inside and outside machine fit are advisory and never block export.
      const unknownVariant = archivedVariant({ text: 'ALPINE', finishId: 'satin' })
      const publishedUnknown = await publishVariant(baseUrl, unknownVariant)
      const insideVariant = archivedVariant({
        variantId: 'ring-inside',
        variantName: 'Inside Field',
        text: 'ALPINE',
        finishId: 'satin',
        markingField: { x: 0, y: -88, width: 80, height: 40, mode: 'fixed' },
      })
      const publishedInside = await publishVariant(baseUrl, insideVariant, {
        variantId: 'ring-inside',
      })
      const outsideVariant = archivedVariant({
        variantId: 'ring-outside',
        variantName: 'Outside Field',
        text: 'ALPINE',
        finishId: 'satin',
        markingField: { x: 80, y: 0, width: 10, height: 10, mode: 'fixed' },
      })
      const publishedOutside = await publishVariant(baseUrl, outsideVariant, {
        variantId: 'ring-outside',
      })

      const lines = [
        {
          orderId: 'order-machine-unknown',
          lineId: 'line-a',
          variantId: VARIANT_ID,
          published: publishedUnknown,
          makeSession: () => openSession(baseUrl),
          expectedMachine: 'unknown',
        },
        {
          orderId: 'order-machine-inside',
          lineId: 'line-a',
          variantId: 'ring-inside',
          published: publishedInside,
          makeSession: () => openSession(baseUrl, SHOP_A, 'ring-inside'),
          expectedMachine: 'inside',
        },
        {
          orderId: 'order-machine-outside',
          lineId: 'line-a',
          variantId: 'ring-outside',
          published: publishedOutside,
          makeSession: () => openSession(baseUrl, SHOP_A, 'ring-outside'),
          expectedMachine: 'outside',
        },
      ]
      for (const entry of lines) {
        const session = await entry.makeSession()
        assert.equal(session.revisionId, entry.published.revisionId)
        const submission = await submitLine(baseUrl, session, {
          name: 'ALPINE',
          finishId: 'satin',
          variantId: entry.variantId,
        })
        const confirmed = await postConfirmation(baseUrl, entry.orderId, [
          bindingFor(entry.lineId, submission),
        ])
        assert.equal(confirmed.status, 201, confirmed.text)
        const workshop = await getWorkshop(baseUrl, entry.orderId)
        assert.equal(workshop.status, 200, workshop.text)
        const body = workshop.body as {
          status: string
          productionOutputAllowed: boolean
          machineReviewRequired: boolean
          lines: Array<{ machineFit: { status: string; advisory: boolean; reviewRequired: boolean } }>
        }
        assert.equal(body.status, 'ready')
        assert.equal(body.productionOutputAllowed, true)
        assert.equal(body.lines[0].machineFit.status, entry.expectedMachine)
        assert.equal(body.lines[0].machineFit.advisory, true)
        assert.equal(body.machineReviewRequired, entry.expectedMachine === 'outside')
        const svg = await sendBinary(baseUrl, exportPath(SHOP_A, entry.orderId, entry.lineId, 'svg'), {
          headers: { authorization: `Bearer ${TOKEN_A}` },
        })
        assert.equal(svg.status, 200, `${entry.expectedMachine}: ${svg.text}`)
        assert.equal(svg.headers['content-type'], 'image/svg+xml; charset=utf-8')
        const pdf = await sendBinary(baseUrl, exportPath(SHOP_A, entry.orderId, entry.lineId, 'pdf'), {
          headers: { authorization: `Bearer ${TOKEN_A}` },
        })
        assert.equal(pdf.status, 200, `${entry.expectedMachine}: ${pdf.text}`)
        assert.equal(pdf.headers['content-type'], 'application/pdf')
        assert.match(pdf.body.toString('latin1', 0, 5), /^%PDF-/)
      }

      // Corrupt archived PNG bytes pass reproduction but fail generation for PDF only.
      const corruptVariant = archivedVariant({
        variantId: 'ring-corrupt-photo',
        variantName: 'Corrupt Photo',
        text: 'ALPINE',
        finishId: 'satin',
        surfacePhotoSrc: 'data:image/png;base64,AAAA',
      })
      const publishedCorrupt = await publishVariant(baseUrl, corruptVariant, {
        variantId: 'ring-corrupt-photo',
      })
      const corruptSession = await openSession(baseUrl, SHOP_A, 'ring-corrupt-photo')
      assert.equal(corruptSession.revisionId, publishedCorrupt.revisionId)
      const corruptSubmission = await submitLine(baseUrl, corruptSession, {
        name: 'ALPINE',
        finishId: 'satin',
        variantId: 'ring-corrupt-photo',
      })
      const corruptOrder = 'order-corrupt-photo'
      const corruptConfirmed = await postConfirmation(baseUrl, corruptOrder, [
        bindingFor('line-a', corruptSubmission),
      ])
      assert.equal(corruptConfirmed.status, 201, corruptConfirmed.text)
      const corruptWorkshop = await getWorkshop(baseUrl, corruptOrder)
      assert.equal(corruptWorkshop.status, 200, corruptWorkshop.text)
      assert.equal((corruptWorkshop.body as { status: string }).status, 'ready')
      const corruptPdf = await sendBinary(baseUrl, exportPath(SHOP_A, corruptOrder, 'line-a', 'pdf'), {
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertExportError(corruptPdf, 409, { error: 'export_failed' })
      assert.equal(corruptPdf.text.includes('%PDF-'), false)
      assert.equal(corruptPdf.text.includes(TOKEN_A), false)
      assert.equal(service.errors.length, 1)
      assert.match(service.errors[0], /^Export generation failed: /)
      assert.equal(service.errors[0].includes('AAAA'), false)
      const corruptSvg = await sendBinary(baseUrl, exportPath(SHOP_A, corruptOrder, 'line-a', 'svg'), {
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assert.equal(corruptSvg.status, 200, corruptSvg.text)
      assert.equal(corruptSvg.headers['content-type'], 'image/svg+xml; charset=utf-8')

      // Tampered stored preview in the isolated schema produces a held line with deterministic issues.
      const heldSession = await openSession(baseUrl)
      const heldSubmission = await submitLine(baseUrl, heldSession, {
        name: 'ALPINE',
        finishId: 'satin',
      })
      await withAllTriggersDisabled(pool, ['shopper_submissions'], async () => {
        await pool.query(
          `UPDATE shopper_submissions
              SET preview = jsonb_set(preview, '{layers,0,paths}', '["M0 0L1 1Z"]'::jsonb)
            WHERE id = $1::uuid`,
          [heldSubmission.submissionId],
        )
      })
      const heldOrder = 'order-held-line'
      const heldConfirmed = await postConfirmation(baseUrl, heldOrder, [
        bindingFor('line-held', heldSubmission),
      ])
      assert.equal(heldConfirmed.status, 201, heldConfirmed.text)
      const heldWorkshop = await getWorkshop(baseUrl, heldOrder)
      assert.equal(heldWorkshop.status, 200, heldWorkshop.text)
      const heldBody = heldWorkshop.body as {
        status: string
        productionOutputAllowed: boolean
        lines: Array<{ reproducible: boolean; reproductionIssues: string[] }>
      }
      assert.equal(heldBody.status, 'hold_review')
      assert.equal(heldBody.productionOutputAllowed, false)
      assert.equal(heldBody.lines[0].reproducible, false)
      assert.deepEqual(heldBody.lines[0].reproductionIssues, ['geometry_mismatch'])
      const stateBeforeHeldExports = await databaseSnapshot(pool)
      const countsBeforeHeldExports = await tableCounts(pool)
      for (const format of ['svg', 'pdf'] as const) {
        const response = await sendBinary(baseUrl, exportPath(SHOP_A, heldOrder, 'line-held', format), {
          headers: { authorization: `Bearer ${TOKEN_A}` },
        })
        assertExportError(response, 409, {
          error: 'reproduction_failed',
          issues: ['geometry_mismatch'],
        })
        assert.equal(response.text.includes('<svg'), false)
        assert.equal(response.text.includes('%PDF-'), false)
      }
      assert.deepEqual(await databaseSnapshot(pool), stateBeforeHeldExports)
      assert.deepEqual(await tableCounts(pool), countsBeforeHeldExports)
      // Only the corrupt-photo PDF generation logged a safe summary; held exports log nothing.
      assert.equal(service.errors.length, 1)
      assert.equal(service.errors[0].includes(TOKEN_A), false)
      assert.equal(service.errors[0].includes('image/png'), false)
    } finally {
      if (service) await service.close().catch(() => undefined)
      await closeDatabase(pool).catch(() => undefined)
      await schema.cleanup()
    }
  },
)
