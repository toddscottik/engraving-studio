import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pool } from 'pg'
import { closeDatabase } from '../../server/db.ts'
import { createService } from '../../server/http.ts'
import { runMigrations } from '../../server/migrate.ts'
import { assetsDigest, contentDigest, variantContent } from '../../server/publication.ts'
import { parseShopperSubmissionRequest, prepareShopperSubmission } from '../../server/submissions.ts'
import {
  OTHER_VARIANT_ID,
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  TOKEN_B,
  authHeaders,
  merchantAuth,
  reviewPath,
  reviewRequestBody,
  reviewedVariant,
  sampleMerchantDraft,
  sendHttp,
  testAsset,
  type HttpResponse,
  type TestAsset,
} from './review-fixtures.ts'
import { expectedEffectiveAssets } from './font-fixtures.ts'
import {
  bundledFonts,
  createRevisionSchema,
  getRevisionRequest,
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
import {
  fixtureRevisionId,
  fixtureSessionId,
  machineFixture,
  pinnedRevisionData,
  postSubmissionRequest,
  submissionBody,
  submissionCreatePath,
} from './submission-fixtures.ts'
import { invalidItemFitFixture } from './workshop-fixtures.ts'
import { integrationSkipReason, sortByCodeUnits } from './helpers.ts'

const skip = integrationSkipReason()
const VARIANT_ID = 'ring-56t'
const rawNfdLineName = '  Cafe\u0301  56  '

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
  content: Record<string, unknown>
  preview: {
    targetLayerId: string
    name: string
    placement: Record<string, unknown>
    layers: Array<{ layerId: string; paths: string[]; bounds: unknown; [key: string]: unknown }>
    [key: string]: unknown
  }
  fit: {
    valid: boolean
    blockers: unknown[]
    affectedLetters: unknown[]
    layers: Array<{ layerId: string; outsideCount: number; [key: string]: unknown }>
    machine: { status: string; advisory: true; reviewRequired: boolean }
    [key: string]: unknown
  }
}

type WorkshopLineResponse = {
  orderLineId: string
  submissionId: string
  sessionId: string
  variantId: string
  revisionId: string
  name: string | null
  finishId: string | null
  finish: unknown
  targetLayerId: string | null
  submissionCreatedAt: string | null
  variant: { id: string; name: string } | null
  face: { id: string; name: string } | null
  revision: {
    revisionId: string
    publishedBy: string
    publishedAt: string
    contentSha256: string
    assetsSha256: string
  } | null
  preview: SubmissionSnapshot['preview'] | null
  itemFit: {
    valid: boolean
    blockers: unknown[]
    affectedLetters: unknown[]
    layers: SubmissionSnapshot['fit']['layers']
  } | null
  machineFit: { status: string; advisory: true; reviewRequired: boolean } | null
  reproducible: boolean
  reproductionIssues: string[]
  productionOutputAllowed: boolean
}

type WorkshopResponse = {
  shopId: string
  orderId: string
  confirmedBy: string
  confirmedAt: string
  status: 'ready' | 'hold_review'
  productionOutputAllowed: boolean
  machineReviewRequired: boolean
  lines: WorkshopLineResponse[]
}

type ConfirmationResponse = {
  shopId: string
  orderId: string
  confirmedBy: string
  confirmedAt: string
  lines: Array<{
    orderLineId: string
    submissionId: string
    variantId: string
    sessionId: string
    revisionId: string
  }>
}

type LineBinding = {
  orderLineId: string
  submissionId: string
  variantId: string
  sessionId: string
  revisionId: string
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
    on: (event: string, listener: (...args: unknown[]) => void) =>
      (pool as unknown as { on: (event: string, listener: (...args: unknown[]) => void) => void }).on(
        event,
        listener,
      ),
    once: (event: string, listener: (...args: unknown[]) => void) =>
      (pool as unknown as { once: (event: string, listener: (...args: unknown[]) => void) => void }).once(
        event,
        listener,
      ),
    off: (event: string, listener: (...args: unknown[]) => void) =>
      (pool as unknown as { off: (event: string, listener: (...args: unknown[]) => void) => void }).off(
        event,
        listener,
      ),
    removeListener: (event: string, listener: (...args: unknown[]) => void) =>
      (
        pool as unknown as {
          removeListener: (event: string, listener: (...args: unknown[]) => void) => void
        }
      ).removeListener(event, listener),
  } as unknown as RecordingPool
  return wrapper
}

async function openWorkshopService(pool: Pool): Promise<RevisionService> {
  const errors: string[] = []
  const server = createService({
    checkDatabase: async () => {},
    pool,
    merchantAuth,
    fonts: await bundledFonts(),
    logger: {
      info: () => {},
      error: (message) => {
        errors.push(message)
      },
    },
  })
  const url = await new Promise<string>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        reject(new Error('Expected the server to bind to a TCP address.'))
        return
      }
      resolve(`http://127.0.0.1:${address.port}`)
    })
  })
  return {
    url,
    errors,
    server,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

async function withWorkshopEnvironment(
  prefix: string,
  run: (context: { schema: RevisionSchema; pool: Pool; baseUrl: string; errors: string[] }) => Promise<void>,
): Promise<void> {
  const schema = await createRevisionSchema(prefix)
  const pool = schema.createPool()
  let service: RevisionService | undefined
  try {
    await runMigrations(pool)
    service = await openWorkshopService(pool)
    await run({ schema, pool, baseUrl: service.url, errors: service.errors })
  } finally {
    if (service) await service.close().catch(() => undefined)
    await closeDatabase(pool).catch(() => undefined)
    await schema.cleanup()
  }
}

function workshopPath(orderId: string, shopId = SHOP_A): string {
  return `/shops/${encodeURIComponent(shopId)}/orders/${encodeURIComponent(orderId)}/workshop`
}

function confirmationPath(orderId: string, shopId = SHOP_A): string {
  return `/shops/${encodeURIComponent(shopId)}/orders/${encodeURIComponent(orderId)}/confirmation`
}

function getWorkshop(
  baseUrl: string,
  orderId: string,
  options: { shopId?: string; token?: string; query?: string } = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, `${workshopPath(orderId, options.shopId ?? SHOP_A)}${options.query ?? ''}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${options.token ?? TOKEN_A}` },
  })
}

function postConfirmation(
  baseUrl: string,
  orderId: string,
  lines: LineBinding[],
  options: { shopId?: string; token?: string } = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, confirmationPath(orderId, options.shopId ?? SHOP_A), {
    method: 'POST',
    headers: { ...authHeaders(options.token ?? TOKEN_A) },
    body: JSON.stringify({ shopId: options.shopId ?? SHOP_A, lines }),
  })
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

function customVariant(
  variantId: string,
  options: {
    name?: string
    text?: string
    finishId?: string
    markingField?: ReturnType<typeof sampleMerchantDraft>['markingField']
  } = {},
): Variant {
  const draft = sampleMerchantDraft({
    variantId,
    variantName: options.name ?? `Variant ${variantId}`,
  })
  const caption = draft.startingLayers[0]?.layer
  if (!caption || caption.type !== 'text') throw new Error('Expected fixture caption.')
  if (options.text !== undefined) caption.text = options.text
  if (options.markingField) draft.markingField = options.markingField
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

function assertJsonResponse(response: HttpResponse, status: number): void {
  assert.equal(response.status, status, response.text)
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'], 'no-store')
}

function assertJsonError(response: HttpResponse, status: number, error: string): void {
  assertJsonResponse(response, status)
  assert.deepEqual(response.body, { error })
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

// Isolated-schema test technique: migrations first run unchanged in a temporary
// schema owned by this test. Append-only triggers and restrictive FKs otherwise
// prevent corrupting or deleting immutable rows, so this helper disables triggers
// (including internal FK/constraint triggers) only on the listed tables, applies
// the test corruption, and always re-enables every trigger in finally. Production
// code and migrations are never modified, and schema cleanup drops the schema.
async function withAllTriggersDisabled<T>(pool: Pool, tables: string[], run: () => Promise<T>): Promise<T> {
  for (const table of tables) {
    await pool.query(`ALTER TABLE ${table} DISABLE TRIGGER ALL`)
  }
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

type DirectPublicationResult = {
  reviewId: string
  revisionId: string
  contentSha: string
  assetsSha: string
}

// Seeds immutable rows directly at INSERT time (valid and corrupted variants)
// in the isolated test schema, avoiding UPDATE/DELETE on append-only tables.
async function seedDirectPublication(
  pool: Pool,
  input: {
    shopId?: string
    variantId: string
    content: unknown
    assets: TestAsset[]
    contentShaOverride?: string
  },
): Promise<DirectPublicationResult> {
  const shopId = input.shopId ?? SHOP_A
  const assets = sortByCodeUnits(input.assets, (asset) => asset.name)
  const manifest = Object.fromEntries(assets.map((asset) => [asset.name, asset.sha256]))
  const mediaTypes = Object.fromEntries(assets.map((asset) => [asset.name, asset.mediaType]))
  const contentSha = input.contentShaOverride ?? contentDigest(input.content)
  const assetsSha = assetsDigest(manifest)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('INSERT INTO shops (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [shopId])
    await client.query(
      'INSERT INTO variants (shop_id, id) VALUES ($1, $2) ON CONFLICT (shop_id, id) DO NOTHING',
      [shopId, input.variantId],
    )
    for (const asset of assets) {
      await client.query(
        `INSERT INTO assets (shop_id, sha256, bytes, byte_length)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (shop_id, sha256) DO NOTHING`,
        [shopId, asset.sha256, asset.bytes, asset.byteLength],
      )
    }
    const review = await client.query<{ id: string }>(
      `INSERT INTO variant_reviews
         (shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types, reviewer)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, 'direct-seed')
       RETURNING id`,
      [shopId, input.variantId, contentSha, assetsSha, JSON.stringify(manifest), JSON.stringify(mediaTypes)],
    )
    const reviewId = review.rows[0].id
    for (const [name, sha] of Object.entries(manifest)) {
      await client.query(
        `INSERT INTO review_assets
           (review_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [reviewId, shopId, input.variantId, name, sha, mediaTypes[name]],
      )
    }
    const revision = await client.query<{ id: string }>(
      `INSERT INTO published_revisions
         (shop_id, variant_id, review_id, content, content_sha256, assets_sha256, manifest, media_types, published_by)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8::jsonb, 'direct-seed')
       RETURNING id`,
      [
        shopId,
        input.variantId,
        reviewId,
        JSON.stringify(input.content),
        contentSha,
        assetsSha,
        JSON.stringify(manifest),
        JSON.stringify(mediaTypes),
      ],
    )
    const revisionId = revision.rows[0].id
    for (const [name, sha] of Object.entries(manifest)) {
      await client.query(
        `INSERT INTO revision_assets
           (revision_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [revisionId, shopId, input.variantId, name, sha, mediaTypes[name]],
      )
    }
    await client.query(
      `INSERT INTO published_variants (shop_id, variant_id, current_revision_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (shop_id, variant_id) DO UPDATE
         SET current_revision_id = EXCLUDED.current_revision_id, updated_at = now()`,
      [shopId, input.variantId, revisionId],
    )
    await client.query('COMMIT')
    return { reviewId, revisionId, contentSha, assetsSha }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

function preparedValues(
  variant: Variant,
  options: { name?: string; finishId?: string; edits?: Array<Record<string, unknown>> } = {},
) {
  const request = parseShopperSubmissionRequest(
    submissionBody({
      sessionId: fixtureSessionId,
      revisionId: fixtureRevisionId,
      targetLayerId: 'caption',
      name: options.name ?? 'ALPINE',
      finishId: options.finishId ?? 'satin',
      edits: options.edits ?? [],
    }),
  )
  return prepareShopperSubmission({
    request,
    revision: pinnedRevisionData(variant),
  })
}

async function insertPinnedSession(
  pool: Pool,
  input: { shopId?: string; variantId: string; revisionId: string },
): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
     VALUES ($1, $2, $3::uuid)
     RETURNING id`,
    [input.shopId ?? SHOP_A, input.variantId, input.revisionId],
  )
  return result.rows[0].id
}

async function insertStoredSubmission(
  pool: Pool,
  input: {
    shopId?: string
    variantId: string
    sessionId: string
    revisionId: string
    targetLayerId: string
    name: string
    finishId: string
    finish: unknown
    content: unknown
    contentSha256: string
    preview: unknown
    fit: unknown
    createdAt?: string
  },
): Promise<string> {
  const result = await pool.query<{ id: string; created_at: Date }>(
    `INSERT INTO shopper_submissions
       (shop_id, variant_id, session_id, revision_id, target_layer_id, name, finish_id,
        finish, content, content_sha256, preview, fit, created_at)
     VALUES ($1, $2, $3::uuid, $4::uuid, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11::jsonb, $12::jsonb, $13)
     RETURNING id, created_at`,
    [
      input.shopId ?? SHOP_A,
      input.variantId,
      input.sessionId,
      input.revisionId,
      input.targetLayerId,
      input.name,
      input.finishId,
      JSON.stringify(input.finish),
      JSON.stringify(input.content),
      input.contentSha256,
      JSON.stringify(input.preview),
      JSON.stringify(input.fit),
      input.createdAt ?? '2026-12-30T12:30:00.000Z',
    ],
  )
  return result.rows[0].id
}

function findLine(response: WorkshopResponse, orderLineId: string): WorkshopLineResponse {
  const line = response.lines.find((entry) => entry.orderLineId === orderLineId)
  assert.ok(line, `missing workshop line ${orderLineId}`)
  return line
}

test(
  'serves a ready order from archived A after publishing rotated B, verifies read-only SELECTs, replay and reopen',
  { skip },
  async () => {
    const schema = await createRevisionSchema('workshop-main')
    let currentPool: Pool | undefined
    let service: RevisionService | undefined
    try {
      const initialPool = schema.createPool()
      currentPool = initialPool
      const recording = recordingPool(initialPool)
      await runMigrations(initialPool)
      service = await openWorkshopService(recording)
      let baseUrl = service.url

      const variantA = customVariant(VARIANT_ID, {
        name: 'PASS QUEST 56T four-bolt AERO',
        text: 'ALPINE CLUB',
      })
      const publishedA = await publishVariant(baseUrl, variantA)
      const sessionA = await openSession(baseUrl, SHOP_A, VARIANT_ID)
      const sessionB = await openSession(baseUrl, SHOP_A, VARIANT_ID)
      assert.equal(sessionA.revisionId, publishedA.revisionId)
      assert.equal(sessionB.revisionId, publishedA.revisionId)
      const submissionA = await submitLine(baseUrl, sessionA, {
        name: rawNfdLineName,
        finishId: 'black',
        edits: [{ type: 'font', layerId: 'caption', font: 'Oswald' }],
      })
      const submissionB = await submitLine(baseUrl, sessionB, {
        name: 'BRAVO 56',
        finishId: 'satin',
      })
      const orderId = 'order-main'
      const lines = [bindingFor('line-b', submissionB), bindingFor('line-a', submissionA)]
      const confirmed = await postConfirmation(baseUrl, orderId, lines)
      assertJsonResponse(confirmed, 201)
      const confirmation = confirmed.body as ConfirmationResponse
      assert.equal(confirmation.shopId, SHOP_A)
      assert.equal(confirmation.orderId, orderId)
      assert.equal(confirmation.confirmedBy, 'operator-mia')
      assert.equal(new Date(confirmation.confirmedAt).toISOString(), confirmation.confirmedAt)
      assert.deepEqual(
        confirmation.lines.map((line) => line.orderLineId),
        ['line-a', 'line-b'],
      )

      const response = await getWorkshop(baseUrl, orderId)
      assertJsonResponse(response, 200)
      const baseline = response.body as WorkshopResponse
      assert.deepEqual(Object.keys(baseline).sort(), [
        'confirmedAt',
        'confirmedBy',
        'lines',
        'machineReviewRequired',
        'orderId',
        'productionOutputAllowed',
        'shopId',
        'status',
      ])
      assert.equal(baseline.shopId, SHOP_A)
      assert.equal(baseline.orderId, orderId)
      assert.equal(baseline.confirmedBy, 'operator-mia')
      assert.equal(baseline.confirmedAt, confirmation.confirmedAt)
      assert.equal(baseline.status, 'ready')
      assert.equal(baseline.productionOutputAllowed, true)
      assert.equal(baseline.machineReviewRequired, false)
      assert.deepEqual(
        baseline.lines.map((line) => line.orderLineId),
        ['line-a', 'line-b'],
      )

      const lineA = findLine(baseline, 'line-a')
      assert.equal(lineA.submissionId, submissionA.submissionId)
      assert.equal(lineA.sessionId, submissionA.sessionId)
      assert.equal(lineA.variantId, VARIANT_ID)
      assert.equal(lineA.revisionId, publishedA.revisionId)
      assert.equal(lineA.name, rawNfdLineName)
      assert.equal(lineA.finishId, 'black')
      assert.deepEqual(lineA.finish, submissionA.finish)
      assert.equal(lineA.targetLayerId, 'caption')
      assert.equal(lineA.submissionCreatedAt, submissionA.createdAt)
      assert.deepEqual(lineA.variant, {
        id: VARIANT_ID,
        name: 'PASS QUEST 56T four-bolt AERO',
      })
      assert.deepEqual(lineA.face, { id: 'pictured-front', name: 'Pictured face' })
      assert.deepEqual(lineA.revision, {
        revisionId: publishedA.revisionId,
        publishedBy: publishedA.publishedBy,
        publishedAt: publishedA.publishedAt,
        contentSha256: publishedA.contentSha256,
        assetsSha256: publishedA.assetsSha256,
      })
      assert.deepEqual(lineA.preview, submissionA.preview)
      assert.deepEqual(lineA.itemFit, {
        valid: submissionA.fit.valid,
        blockers: submissionA.fit.blockers,
        affectedLetters: submissionA.fit.affectedLetters,
        layers: submissionA.fit.layers,
      })
      assert.deepEqual(lineA.machineFit, submissionA.fit.machine)
      assert.equal(lineA.reproducible, true)
      assert.deepEqual(lineA.reproductionIssues, [])
      assert.equal(lineA.productionOutputAllowed, true)
      const contentCaption = (
        submissionA.content as {
          preset: { startingLayers: Array<{ layer: { text?: string; font?: string } }> }
        }
      ).preset.startingLayers[0].layer
      assert.equal(contentCaption.text, rawNfdLineName)
      assert.equal(contentCaption.font, 'Oswald')

      const lineB = findLine(baseline, 'line-b')
      assert.equal(lineB.name, 'BRAVO 56')
      assert.equal(lineB.finishId, 'satin')
      assert.deepEqual(lineB.preview, submissionB.preview)
      assert.equal(lineB.revision?.revisionId, publishedA.revisionId)

      const variantB = rotatedVariantB()
      const publishedB = await publishVariant(baseUrl, variantB)
      assert.notEqual(publishedB.revisionId, publishedA.revisionId)
      const pointer = await initialPool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(pointer.rows, [{ current_revision_id: publishedB.revisionId }])
      const stateBefore = await databaseSnapshot(initialPool)
      const countsBefore = await tableCounts(initialPool)

      recording.queries.length = 0
      const afterB = await getWorkshop(baseUrl, orderId, {
        query: '?variantId=other&revisionId=forged&orderId=forged',
      })
      assertJsonResponse(afterB, 200)
      assert.deepEqual(afterB.body, baseline)
      assert.equal(afterB.text.includes(publishedB.revisionId), false)
      assert.equal(afterB.text.includes('ALPINE CREW'), false)
      assert.deepEqual(findLine(afterB.body as WorkshopResponse, 'line-a').preview, submissionA.preview)
      assert.deepEqual(findLine(afterB.body as WorkshopResponse, 'line-a').revision, lineA.revision)
      assert.equal(recording.queries.length >= 5, true)
      for (const sql of recording.queries) {
        assert.match(sql.trim(), /^SELECT\b/i)
        assert.equal(/\b(INSERT|UPDATE|DELETE|LOCK|FOR\s+(SHARE|UPDATE))\b/i.test(sql), false)
        assert.equal(/published_variants/.test(sql), false)
      }
      assert.deepEqual(await databaseSnapshot(initialPool), stateBefore)
      assert.deepEqual(await tableCounts(initialPool), countsBefore)
      const pointerAfter = await initialPool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(pointerAfter.rows, [{ current_revision_id: publishedB.revisionId }])

      const replay = await postConfirmation(baseUrl, orderId, [...lines].reverse())
      assertJsonResponse(replay, 200)
      assert.deepEqual(replay.body, confirmation)
      assert.deepEqual(await databaseSnapshot(initialPool), stateBefore)
      const confirmedAfter = await sendHttp(baseUrl, confirmationPath(orderId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonResponse(confirmedAfter, 200)
      assert.deepEqual(confirmedAfter.body, confirmation)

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
      service = await openWorkshopService(reopenedPool)
      baseUrl = service.url
      const restarted = await getWorkshop(baseUrl, orderId)
      assertJsonResponse(restarted, 200)
      assert.deepEqual(restarted.body, baseline)
      assert.deepEqual(await databaseSnapshot(reopenedPool), stateBefore)
      assert.deepEqual(service.errors, [])
    } finally {
      if (service) await service.close().catch(() => undefined)
      if (currentPool) await closeDatabase(currentPool).catch(() => undefined)
      await schema.cleanup()
    }
  },
)

test(
  'multi-line orders sort mixed variants and revisions, keep machine fit advisory and isolate shops',
  { skip },
  async () => {
    await withWorkshopEnvironment('workshop-multi', async ({ pool, baseUrl, errors }) => {
      const variantA = customVariant(VARIANT_ID, {
        name: 'PASS QUEST 56T four-bolt AERO',
        text: 'ALPINE CLUB',
      })
      const publishedA = await publishVariant(baseUrl, variantA)
      const sessionA = await openSession(baseUrl, SHOP_A, VARIANT_ID)
      const submissionA = await submitLine(baseUrl, sessionA, { name: 'ALPHA A 56', finishId: 'satin' })

      const publishedB = await publishVariant(baseUrl, rotatedVariantB())
      const sessionB = await openSession(baseUrl, SHOP_A, VARIANT_ID)
      assert.equal(sessionB.revisionId, publishedB.revisionId)
      const submissionB = await submitLine(baseUrl, sessionB, {
        name: 'BRAVO B 56',
        finishId: 'black',
      })

      const variantC = customVariant(OTHER_VARIANT_ID, {
        name: 'PASS QUEST 50T four-bolt',
        text: 'FIFTY 50',
      })
      const publishedC = await publishVariant(baseUrl, variantC, {
        variantId: OTHER_VARIANT_ID,
      })
      const sessionC = await openSession(baseUrl, SHOP_A, OTHER_VARIANT_ID)
      const submissionC = await submitLine(baseUrl, sessionC, {
        name: 'CHARLIE 50',
        finishId: 'satin',
        variantId: OTHER_VARIANT_ID,
      })

      const insideVariant = customVariant('ring-inside', {
        name: 'Inside Field',
        text: 'INDY 56',
        markingField: machineFixture('inside').variant.preset.markingField,
      })
      const publishedInside = await publishVariant(baseUrl, insideVariant, {
        variantId: 'ring-inside',
      })
      const sessionInside = await openSession(baseUrl, SHOP_A, 'ring-inside')
      const submissionInside = await submitLine(baseUrl, sessionInside, {
        name: 'INDY 56',
        finishId: 'satin',
        variantId: 'ring-inside',
      })

      const outsideVariant = customVariant('ring-outside', {
        name: 'Outside Field',
        text: 'OUTY 56',
        markingField: machineFixture('outside').variant.preset.markingField,
      })
      const publishedOutside = await publishVariant(baseUrl, outsideVariant, {
        variantId: 'ring-outside',
      })
      const sessionOutside = await openSession(baseUrl, SHOP_A, 'ring-outside')
      const submissionOutside = await submitLine(baseUrl, sessionOutside, {
        name: 'OUTY 56',
        finishId: 'satin',
        variantId: 'ring-outside',
      })

      const orderId = 'order-multi'
      const lines = [
        bindingFor('line-c', submissionC),
        bindingFor('line-b', submissionB),
        bindingFor('line-e', submissionOutside),
        bindingFor('line-a', submissionA),
        bindingFor('line-d', submissionInside),
      ]
      const confirmed = await postConfirmation(baseUrl, orderId, lines)
      assertJsonResponse(confirmed, 201)
      const confirmation = confirmed.body as ConfirmationResponse

      const before = await databaseSnapshot(pool)
      const response = await getWorkshop(baseUrl, orderId)
      assertJsonResponse(response, 200)
      const body = response.body as WorkshopResponse
      assert.deepEqual(
        body.lines.map((line) => line.orderLineId),
        ['line-a', 'line-b', 'line-c', 'line-d', 'line-e'],
      )
      assert.equal(body.status, 'ready')
      assert.equal(body.productionOutputAllowed, true)
      assert.equal(body.machineReviewRequired, true)
      assert.equal(body.confirmedAt, confirmation.confirmedAt)

      const byId = new Map(body.lines.map((line) => [line.orderLineId, line]))
      const a = byId.get('line-a')!
      const b = byId.get('line-b')!
      const c = byId.get('line-c')!
      const d = byId.get('line-d')!
      const e = byId.get('line-e')!
      assert.equal(a.revisionId, publishedA.revisionId)
      assert.equal(b.revisionId, publishedB.revisionId)
      assert.equal(c.revisionId, publishedC.revisionId)
      assert.equal(d.revisionId, publishedInside.revisionId)
      assert.equal(e.revisionId, publishedOutside.revisionId)
      assert.equal(a.variantId, VARIANT_ID)
      assert.equal(c.variantId, OTHER_VARIANT_ID)
      assert.equal(d.variantId, 'ring-inside')
      assert.deepEqual(a.variant, { id: VARIANT_ID, name: 'PASS QUEST 56T four-bolt AERO' })
      assert.deepEqual(c.variant, { id: OTHER_VARIANT_ID, name: 'PASS QUEST 50T four-bolt' })
      assert.equal(a.name, 'ALPHA A 56')
      assert.equal(b.name, 'BRAVO B 56')
      assert.equal(c.name, 'CHARLIE 50')
      assert.equal(d.name, 'INDY 56')
      assert.equal(e.name, 'OUTY 56')
      assert.equal(a.finishId, 'satin')
      assert.equal(b.finishId, 'black')
      assert.deepEqual(b.finish, submissionB.finish)
      assert.deepEqual(a.preview, submissionA.preview)
      assert.deepEqual(b.preview, submissionB.preview)
      assert.deepEqual(c.preview, submissionC.preview)
      assert.deepEqual(d.preview, submissionInside.preview)
      assert.deepEqual(e.preview, submissionOutside.preview)
      assert.notDeepEqual(a.preview, b.preview)
      assert.equal(a.revision?.revisionId, publishedA.revisionId)
      assert.equal(b.revision?.revisionId, publishedB.revisionId)
      assert.deepEqual(a.machineFit, {
        status: 'unknown',
        advisory: true,
        reviewRequired: false,
      })
      assert.deepEqual(d.machineFit, { status: 'inside', advisory: true, reviewRequired: false })
      assert.deepEqual(e.machineFit, { status: 'outside', advisory: true, reviewRequired: true })
      for (const line of body.lines) {
        assert.equal(line.reproducible, true, line.orderLineId)
        assert.equal(line.productionOutputAllowed, true, line.orderLineId)
        assert.deepEqual(line.reproductionIssues, [], line.orderLineId)
      }
      assert.deepEqual(await databaseSnapshot(pool), before)

      // Confirmed order in another shop is neither readable nor leaked by identifiers.
      const shopBVariant = customVariant(VARIANT_ID, { name: 'Shop B Variant', text: 'SHOP B' })
      const publishedShopB = await publishVariant(baseUrl, shopBVariant, {
        shopId: SHOP_B,
        token: TOKEN_B,
      })
      const sessionShopB = await openSession(baseUrl, SHOP_B, VARIANT_ID)
      const submissionShopB = await submitLine(baseUrl, sessionShopB, {
        name: 'SHOP B 56',
        shopId: SHOP_B,
        variantId: VARIANT_ID,
      })
      const confirmedShopB = await postConfirmation(
        baseUrl,
        'order-shop-b',
        [bindingFor('line-a', submissionShopB)],
        { shopId: SHOP_B, token: TOKEN_B },
      )
      assertJsonResponse(confirmedShopB, 201)

      const unknown = await getWorkshop(baseUrl, 'order-unknown')
      assertJsonError(unknown, 404, 'order_not_found')
      const unconfirmed = await getWorkshop(baseUrl, 'order-not-confirmed')
      assertJsonError(unconfirmed, 404, 'order_not_found')

      // Cross-shop token/path mismatch is forbidden; the same token/path scope
      // with a foreign or unknown order id is indistinguishable 404.
      const tokenBOnA = await getWorkshop(baseUrl, orderId, { token: TOKEN_B })
      assertJsonError(tokenBOnA, 403, 'forbidden')
      const tokenAOnB = await getWorkshop(baseUrl, orderId, { shopId: SHOP_B, token: TOKEN_A })
      assertJsonError(tokenAOnB, 403, 'forbidden')
      const shopBUnknown = await getWorkshop(baseUrl, orderId, { shopId: SHOP_B, token: TOKEN_B })
      assertJsonError(shopBUnknown, 404, 'order_not_found')
      const shopAReadingBOrder = await getWorkshop(baseUrl, 'order-shop-b', {
        shopId: SHOP_B,
        token: TOKEN_B,
      })
      assertJsonResponse(shopAReadingBOrder, 200)
      assert.equal(
        (shopAReadingBOrder.body as WorkshopResponse).lines[0].revisionId,
        publishedShopB.revisionId,
      )
      const tokenAOnBOrder = await getWorkshop(baseUrl, 'order-shop-b', {
        shopId: SHOP_B,
        token: TOKEN_A,
      })
      assertJsonError(tokenAOnBOrder, 403, 'forbidden')
      const shopBOrderOnA = await getWorkshop(baseUrl, 'order-shop-b')
      assertJsonError(shopBOrderOnA, 404, 'order_not_found')
      for (const response of [
        unknown,
        unconfirmed,
        tokenBOnA,
        tokenAOnB,
        shopBUnknown,
        tokenAOnBOrder,
        shopBOrderOnA,
      ]) {
        for (const secret of [
          'BRAVO B 56',
          'ALPHA A 56',
          'CHARLIE 50',
          'SHOP B 56',
          publishedA.revisionId,
          publishedB.revisionId,
          publishedShopB.revisionId,
        ]) {
          assert.equal(response.text.includes(secret), false, `${secret} leaked`)
        }
      }
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'unreproducible lines hold the order with allowlisted issues while good lines stay visible',
  { skip },
  async () => {
    await withWorkshopEnvironment('workshop-hold', async ({ pool, baseUrl, errors }) => {
      const goodVariant = customVariant(VARIANT_ID, {
        name: 'PASS QUEST 56T four-bolt AERO',
        text: 'GOOD 56',
      })
      const publishedGood = await publishVariant(baseUrl, goodVariant)
      const goodSession = await openSession(baseUrl, SHOP_A, VARIANT_ID)
      const goodSubmission = await submitLine(baseUrl, goodSession, {
        name: 'GOOD 56',
        finishId: 'satin',
      })

      const missingRevisionVariant = customVariant('hold-missing-rev', {
        name: 'Missing Revision',
        text: 'MISS REV',
      })
      const publishedMissingRevision = await publishVariant(baseUrl, missingRevisionVariant, {
        variantId: 'hold-missing-rev',
      })
      const missingRevisionSession = await openSession(baseUrl, SHOP_A, 'hold-missing-rev')
      const missingRevisionSubmission = await submitLine(baseUrl, missingRevisionSession, {
        name: 'MISS REV',
        variantId: 'hold-missing-rev',
      })

      const missingAsset = testAsset(
        'artwork/hold-missing.svg',
        'image/svg+xml',
        Buffer.from('<svg><path d="M0 0h9v2H0z"/></svg>'),
      )
      const missingAssetVariant = customVariant('hold-missing-asset', {
        name: 'Missing Asset',
        text: 'MISS ASSET',
      })
      const publishedMissingAsset = await publishVariant(baseUrl, missingAssetVariant, {
        variantId: 'hold-missing-asset',
        callerAssets: [missingAsset],
      })
      const missingAssetSession = await openSession(baseUrl, SHOP_A, 'hold-missing-asset')
      const missingAssetSubmission = await submitLine(baseUrl, missingAssetSession, {
        name: 'MISS ASSET',
        variantId: 'hold-missing-asset',
      })

      const corruptAsset = testAsset(
        'artwork/hold-corrupt.svg',
        'image/svg+xml',
        Buffer.from('<svg><path d="M0 0h7v2H0z"/></svg>'),
      )
      const corruptAssetVariant = customVariant('hold-corrupt-asset', {
        name: 'Corrupt Asset',
        text: 'CORRUPT ASSET',
      })
      await publishVariant(baseUrl, corruptAssetVariant, {
        variantId: 'hold-corrupt-asset',
        callerAssets: [corruptAsset],
      })
      const corruptAssetSession = await openSession(baseUrl, SHOP_A, 'hold-corrupt-asset')
      const corruptAssetSubmission = await submitLine(baseUrl, corruptAssetSession, {
        name: 'CORRUPT ASSET',
        variantId: 'hold-corrupt-asset',
      })

      const missingSubmissionVariant = customVariant('hold-missing-sub', {
        name: 'Missing Submission',
        text: 'MISS SUB',
      })
      await publishVariant(baseUrl, missingSubmissionVariant, { variantId: 'hold-missing-sub' })
      const missingSubmissionSession = await openSession(baseUrl, SHOP_A, 'hold-missing-sub')
      const missingSubmissionSubmission = await submitLine(baseUrl, missingSubmissionSession, {
        name: 'MISS SUB',
        variantId: 'hold-missing-sub',
      })

      // Content-hash-corrupt archived revision seeded at INSERT time (append-only
      // rows cannot be updated afterwards).
      const badRevisionVariant = customVariant('hold-bad-rev-hash', {
        name: 'Bad Revision Hash',
        text: 'BAD REV',
      })
      const badRevisionSeed = await seedDirectPublication(pool, {
        variantId: 'hold-bad-rev-hash',
        content: variantContent(badRevisionVariant),
        assets: expectedEffectiveAssets(badRevisionVariant, []),
        contentShaOverride: 'f'.repeat(64),
      })
      const badRevisionSession = await insertPinnedSession(pool, {
        variantId: 'hold-bad-rev-hash',
        revisionId: badRevisionSeed.revisionId,
      })
      const badRevisionPrepared = preparedValues(badRevisionVariant, { name: 'BAD REV' })
      const badRevisionSubmissionId = await insertStoredSubmission(pool, {
        variantId: 'hold-bad-rev-hash',
        sessionId: badRevisionSession,
        revisionId: badRevisionSeed.revisionId,
        targetLayerId: badRevisionPrepared.targetLayerId,
        name: badRevisionPrepared.name,
        finishId: badRevisionPrepared.finishId,
        finish: badRevisionPrepared.finish,
        content: badRevisionPrepared.content,
        contentSha256: badRevisionPrepared.contentSha256,
        preview: badRevisionPrepared.preview,
        fit: badRevisionPrepared.fit,
      })

      // Damaged pinned font bytes with consistent sealed digest/media maps is
      // inserted at INSERT time as a separate direct publication.
      const badFontVariant = customVariant('hold-bad-font', {
        name: 'Bad Pinned Font',
        text: 'BAD FONT',
      })
      const goodFontAssets = expectedEffectiveAssets(badFontVariant, [])
      const damagedAssets = goodFontAssets.map((asset) =>
        asset.name === 'fonts/bundled/inter/latin.woff'
          ? testAsset(asset.name, 'font/woff', Buffer.from('damaged pinned font bytes'))
          : asset,
      )
      const badFontSeed = await seedDirectPublication(pool, {
        variantId: 'hold-bad-font',
        content: variantContent(badFontVariant),
        assets: damagedAssets,
      })
      const badFontSession = await insertPinnedSession(pool, {
        variantId: 'hold-bad-font',
        revisionId: badFontSeed.revisionId,
      })
      const badFontPrepared = preparedValues(badFontVariant, { name: 'BAD FONT' })
      const badFontSubmissionId = await insertStoredSubmission(pool, {
        variantId: 'hold-bad-font',
        sessionId: badFontSession,
        revisionId: badFontSeed.revisionId,
        targetLayerId: badFontPrepared.targetLayerId,
        name: badFontPrepared.name,
        finishId: badFontPrepared.finishId,
        finish: badFontPrepared.finish,
        content: badFontPrepared.content,
        contentSha256: badFontPrepared.contentSha256,
        preview: badFontPrepared.preview,
        fit: badFontPrepared.fit,
      })

      // Tampered stored submissions seeded at INSERT time under the healthy
      // archived revision, since shopper_submissions is append-only.
      const insertTampered = async (
        name: string,
        mutate: (values: ReturnType<typeof preparedValues>) => ReturnType<typeof preparedValues>,
      ) => {
        const sessionId = await insertPinnedSession(pool, {
          variantId: VARIANT_ID,
          revisionId: publishedGood.revisionId,
        })
        const values = mutate(preparedValues(goodVariant, { name }))
        const submissionId = await insertStoredSubmission(pool, {
          variantId: VARIANT_ID,
          sessionId,
          revisionId: publishedGood.revisionId,
          targetLayerId: values.targetLayerId,
          name: values.name,
          finishId: values.finishId,
          finish: values.finish,
          content: values.content,
          contentSha256: values.contentSha256,
          preview: values.preview,
          fit: values.fit,
        })
        return { sessionId, submissionId, revisionId: publishedGood.revisionId, values }
      }

      const badContentValues = preparedValues(goodVariant, { name: 'BAD CONTENT' })
      const badContentSession = await insertPinnedSession(pool, {
        variantId: VARIANT_ID,
        revisionId: publishedGood.revisionId,
      })
      const badContent = {
        kind: 'merchant-variant',
        version: 1,
        units: 'mm',
        finishId: 'satin',
        broken: true,
      }
      const badContentSubmissionId = await insertStoredSubmission(pool, {
        variantId: VARIANT_ID,
        sessionId: badContentSession,
        revisionId: publishedGood.revisionId,
        targetLayerId: badContentValues.targetLayerId,
        name: badContentValues.name,
        finishId: badContentValues.finishId,
        finish: badContentValues.finish,
        content: badContent,
        contentSha256: contentDigest(badContent),
        preview: badContentValues.preview,
        fit: badContentValues.fit,
      })

      const tamperedPreview = await insertTampered('TAMPER PREVIEW', (values) => {
        const preview = structuredClone(values.preview) as {
          layers: Array<{ paths: string[] }>
        }
        preview.layers[0].paths = ['M0 0L1 1Z']
        return { ...values, preview: preview as unknown as typeof values.preview }
      })
      const tamperedFit = await insertTampered('TAMPER FIT', (values) => {
        const fit = structuredClone(values.fit) as {
          layers: Array<{ outsideCount: number }>
        }
        fit.layers[0].outsideCount = 1
        return { ...values, fit: fit as unknown as typeof values.fit }
      })
      const presetMismatch = await insertTampered('TAMPER PRESET', (values) => {
        const content = structuredClone(values.content) as {
          preset: { startingLayers: Array<{ permissions: { move: boolean } }> }
        }
        content.preset.startingLayers[0].permissions.move = false
        return {
          ...values,
          content: content as unknown as typeof values.content,
          contentSha256: contentDigest(content),
        }
      })
      const invalidItemBase = invalidItemFitFixture({
        variant: goodVariant,
        name: 'ALPINE CLUB gjpqy RACING TEAM',
      }).submission
      const invalidItemValues = {
        ...invalidItemBase,
        fit: {
          ...(invalidItemBase.fit as SubmissionSnapshot['fit']),
          valid: true,
        },
      }
      const invalidItemSession = await insertPinnedSession(pool, {
        variantId: VARIANT_ID,
        revisionId: publishedGood.revisionId,
      })
      const invalidItemSubmissionId = await insertStoredSubmission(pool, {
        variantId: VARIANT_ID,
        sessionId: invalidItemSession,
        revisionId: publishedGood.revisionId,
        targetLayerId: invalidItemValues.targetLayerId,
        name: invalidItemValues.name,
        finishId: invalidItemValues.finishId,
        finish: invalidItemValues.finish,
        content: invalidItemValues.content,
        contentSha256: invalidItemValues.contentSha256,
        preview: invalidItemValues.preview,
        fit: invalidItemValues.fit,
      })

      const directBinding = (
        orderLineId: string,
        sessionId: string,
        submissionId: string,
        variantId: string,
        revisionId: string,
      ): LineBinding => ({ orderLineId, submissionId, variantId, sessionId, revisionId })

      const lines: LineBinding[] = [
        bindingFor('line-00-good', goodSubmission),
        bindingFor('line-01-missing-sub', missingSubmissionSubmission),
        bindingFor('line-02-missing-rev', missingRevisionSubmission),
        directBinding(
          'line-03-bad-rev',
          badRevisionSession,
          badRevisionSubmissionId,
          'hold-bad-rev-hash',
          badRevisionSeed.revisionId,
        ),
        bindingFor('line-04-missing-asset', missingAssetSubmission),
        bindingFor('line-05-corrupt-asset', corruptAssetSubmission),
        directBinding(
          'line-06-bad-font',
          badFontSession,
          badFontSubmissionId,
          'hold-bad-font',
          badFontSeed.revisionId,
        ),
        directBinding(
          'line-07-bad-content',
          badContentSession,
          badContentSubmissionId,
          VARIANT_ID,
          publishedGood.revisionId,
        ),
        directBinding(
          'line-08-tampered-preview',
          tamperedPreview.sessionId,
          tamperedPreview.submissionId,
          VARIANT_ID,
          publishedGood.revisionId,
        ),
        directBinding(
          'line-09-tampered-fit',
          tamperedFit.sessionId,
          tamperedFit.submissionId,
          VARIANT_ID,
          publishedGood.revisionId,
        ),
        directBinding(
          'line-10-preset-mismatch',
          presetMismatch.sessionId,
          presetMismatch.submissionId,
          VARIANT_ID,
          publishedGood.revisionId,
        ),
        directBinding(
          'line-11-item-fit',
          invalidItemSession,
          invalidItemSubmissionId,
          VARIANT_ID,
          publishedGood.revisionId,
        ),
      ]
      const orderId = 'order-hold'
      const confirmed = await postConfirmation(baseUrl, orderId, lines)
      assertJsonResponse(confirmed, 201)

      // Isolated-schema prep: append-only triggers and restrictive FKs prevent
      // normal deletes/updates, so temporarily disable triggers on this test's
      // schema only, apply corruptions, then restore every trigger.
      await withAllTriggersDisabled(
        pool,
        [
          'published_revisions',
          'revision_assets',
          'shopper_sessions',
          'shopper_submissions',
          'published_variants',
        ],
        async () => {
          await pool.query('DELETE FROM revision_assets WHERE revision_id = $1', [
            publishedMissingRevision.revisionId,
          ])
          await pool.query('DELETE FROM published_revisions WHERE id = $1', [
            publishedMissingRevision.revisionId,
          ])
        },
      )
      await withAllTriggersDisabled(pool, ['revision_assets'], async () => {
        await pool.query('DELETE FROM revision_assets WHERE revision_id = $1 AND asset_name = $2', [
          publishedMissingAsset.revisionId,
          missingAsset.name,
        ])
      })
      await withAllTriggersDisabled(pool, ['assets'], async () => {
        await pool.query(
          'UPDATE assets SET bytes = $3, byte_length = $4 WHERE shop_id = $1 AND sha256 = $2',
          [SHOP_A, corruptAsset.sha256, Buffer.from('corrupt asset bytes'), 19],
        )
      })
      await withAllTriggersDisabled(pool, ['order_line_bindings', 'shopper_submissions'], async () => {
        await pool.query('DELETE FROM shopper_submissions WHERE id = $1', [
          missingSubmissionSubmission.submissionId,
        ])
      })

      const stateBefore = await databaseSnapshot(pool)
      const response = await getWorkshop(baseUrl, orderId)
      assertJsonResponse(response, 200)
      const body = response.body as WorkshopResponse
      assert.equal(body.status, 'hold_review')
      assert.equal(body.productionOutputAllowed, false)
      assert.equal(body.machineReviewRequired, false)
      assert.equal(body.lines.length, 12)
      assert.deepEqual(
        body.lines.map((line) => line.orderLineId),
        [...lines].map((line) => line.orderLineId).sort(),
      )

      const expectedIssues: Record<string, string[]> = {
        'line-00-good': [],
        'line-01-missing-sub': ['submission_missing'],
        'line-02-missing-rev': ['revision_missing'],
        'line-03-bad-rev': ['revision_invalid'],
        'line-04-missing-asset': ['archived_asset_missing'],
        'line-05-corrupt-asset': ['archived_asset_mismatch'],
        'line-06-bad-font': ['pinned_font_invalid'],
        'line-07-bad-content': ['submission_invalid'],
        'line-08-tampered-preview': ['geometry_mismatch'],
        'line-09-tampered-fit': ['geometry_mismatch'],
        'line-10-preset-mismatch': ['preset_mismatch'],
        'line-11-item-fit': ['geometry_mismatch', 'item_fit_invalid'],
      }
      for (const line of body.lines) {
        const expected = expectedIssues[line.orderLineId]
        assert.ok(expected, line.orderLineId)
        assert.deepEqual(line.reproductionIssues, expected, line.orderLineId)
        assert.equal(line.reproducible, expected.length === 0, line.orderLineId)
        assert.equal(line.productionOutputAllowed, expected.length === 0, line.orderLineId)
      }

      const good = findLine(body, 'line-00-good')
      assert.equal(good.name, 'GOOD 56')
      assert.deepEqual(good.preview, goodSubmission.preview)
      assert.equal(good.revision?.revisionId, publishedGood.revisionId)
      assert.equal(good.reproducible, true)
      assert.equal(good.productionOutputAllowed, true)

      const missingSub = findLine(body, 'line-01-missing-sub')
      assert.equal(missingSub.name, null)
      assert.equal(missingSub.finishId, null)
      assert.equal(missingSub.finish, null)
      assert.equal(missingSub.targetLayerId, null)
      assert.equal(missingSub.submissionCreatedAt, null)
      assert.equal(missingSub.variant, null)
      assert.equal(missingSub.face, null)
      assert.equal(missingSub.revision, null)
      assert.equal(missingSub.preview, null)
      assert.equal(missingSub.itemFit, null)
      assert.equal(missingSub.machineFit, null)
      assert.equal(missingSub.submissionId, missingSubmissionSubmission.submissionId)
      assert.equal(missingSub.sessionId, missingSubmissionSubmission.sessionId)

      const missingRev = findLine(body, 'line-02-missing-rev')
      assert.equal(missingRev.name, 'MISS REV')
      assert.equal(missingRev.revision, null)
      assert.deepEqual(missingRev.preview, missingRevisionSubmission.preview)

      const missingAssetLine = findLine(body, 'line-04-missing-asset')
      assert.equal(missingAssetLine.name, 'MISS ASSET')
      assert.deepEqual(missingAssetLine.preview, missingAssetSubmission.preview)
      assert.equal(missingAssetLine.revision?.revisionId, publishedMissingAsset.revisionId)

      const corruptAssetLine = findLine(body, 'line-05-corrupt-asset')
      assert.equal(corruptAssetLine.name, 'CORRUPT ASSET')
      assert.deepEqual(corruptAssetLine.preview, corruptAssetSubmission.preview)

      const badFontLine = findLine(body, 'line-06-bad-font')
      assert.equal(badFontLine.name, 'BAD FONT')
      assert.deepEqual(badFontLine.preview, badFontPrepared.preview)

      const badContentLine = findLine(body, 'line-07-bad-content')
      assert.equal(badContentLine.name, 'BAD CONTENT')
      assert.deepEqual(badContentLine.preview, badContentValues.preview)
      assert.equal(badContentLine.revision?.revisionId, publishedGood.revisionId)

      const tamperedPreviewLine = findLine(body, 'line-08-tampered-preview')
      assert.deepEqual(tamperedPreviewLine.preview, tamperedPreview.values.preview)
      const tamperedFitLine = findLine(body, 'line-09-tampered-fit')
      assert.equal(tamperedFitLine.itemFit?.layers[0].outsideCount, 1)
      const presetMismatchLine = findLine(body, 'line-10-preset-mismatch')
      assert.equal(presetMismatchLine.name, 'TAMPER PRESET')
      assert.deepEqual(presetMismatchLine.preview, presetMismatch.values.preview)
      const itemFitLine = findLine(body, 'line-11-item-fit')
      assert.equal(itemFitLine.itemFit?.valid, true)
      assert.equal(itemFitLine.name, 'ALPINE CLUB gjpqy RACING TEAM')

      assert.deepEqual(await databaseSnapshot(pool), stateBefore)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'archive scope guards hold mismatched revision identity rows while legitimate archived A stays ready',
  { skip },
  async () => {
    await withWorkshopEnvironment('workshop-scope-guard', async ({ pool, baseUrl, errors }) => {
      const goodVariant = customVariant(VARIANT_ID, {
        name: 'PASS QUEST 56T four-bolt AERO',
        text: 'GOOD SCOPE',
      })
      const publishedGood = await publishVariant(baseUrl, goodVariant)
      const goodSession = await openSession(baseUrl, SHOP_A, VARIANT_ID)
      const goodSubmission = await submitLine(baseUrl, goodSession, {
        name: 'GOOD SCOPE',
        finishId: 'satin',
      })

      const cases = [
        { variantId: 'scope-bad-id', submissionName: 'BAD ID 56', label: 'bad-id' },
        { variantId: 'scope-bad-shop', submissionName: 'BAD SHOP 56', label: 'bad-shop' },
        { variantId: 'scope-bad-variant', submissionName: 'BAD VAR 56', label: 'bad-variant' },
      ]
      const seeded: Array<{
        variantId: string
        submissionName: string
        revisionId: string
        submission: SubmissionSnapshot
      }> = []
      for (const entry of cases) {
        const variant = customVariant(entry.variantId, {
          name: `Scope ${entry.label}`,
          text: 'SCOPE 56',
        })
        const published = await publishVariant(baseUrl, variant, { variantId: entry.variantId })
        const session = await openSession(baseUrl, SHOP_A, entry.variantId)
        const submission = await submitLine(baseUrl, session, {
          name: entry.submissionName,
          finishId: 'satin',
          variantId: entry.variantId,
        })
        seeded.push({
          variantId: entry.variantId,
          submissionName: entry.submissionName,
          revisionId: published.revisionId,
          submission,
        })
      }

      const orderId = 'order-scope-guard'
      const lines: LineBinding[] = [
        bindingFor('line-good', goodSubmission),
        ...seeded.map((entry, index) => bindingFor(`line-bad-${index + 1}`, entry.submission)),
      ]
      const confirmed = await postConfirmation(baseUrl, orderId, lines)
      assertJsonResponse(confirmed, 201)

      // FKs require every archived row to match its shop/variant/revision
      // identity. Isolated-schema prep disables triggers only around this
      // deliberate identity corruption and always restores them; loader SQL
      // scoping and the loader candidate guard must then ignore the row.
      await withAllTriggersDisabled(
        pool,
        [
          'published_revisions',
          'revision_assets',
          'shopper_sessions',
          'shopper_submissions',
          'published_variants',
        ],
        async () => {
          const corrupt = {
            content: JSON.stringify({ broken: true }),
            contentSha256: 'f'.repeat(64),
            assetsSha256: 'f'.repeat(64),
            manifest: JSON.stringify({}),
            mediaTypes: JSON.stringify({}),
          }
          await pool.query(
            `UPDATE published_revisions
                SET id = $1::uuid, content = $2::jsonb, content_sha256 = $3, assets_sha256 = $4,
                    manifest = $5::jsonb, media_types = $6::jsonb
              WHERE id = $7::uuid`,
            [
              'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              corrupt.content,
              corrupt.contentSha256,
              corrupt.assetsSha256,
              corrupt.manifest,
              corrupt.mediaTypes,
              seeded[0].revisionId,
            ],
          )
          await pool.query(
            `UPDATE published_revisions
                SET shop_id = $1, content = $2::jsonb, content_sha256 = $3, assets_sha256 = $4,
                    manifest = $5::jsonb, media_types = $6::jsonb
              WHERE id = $7::uuid`,
            [
              SHOP_B,
              corrupt.content,
              corrupt.contentSha256,
              corrupt.assetsSha256,
              corrupt.manifest,
              corrupt.mediaTypes,
              seeded[1].revisionId,
            ],
          )
          await pool.query(
            `UPDATE published_revisions
                SET variant_id = $1, content = $2::jsonb, content_sha256 = $3, assets_sha256 = $4,
                    manifest = $5::jsonb, media_types = $6::jsonb
              WHERE id = $7::uuid`,
            [
              OTHER_VARIANT_ID,
              corrupt.content,
              corrupt.contentSha256,
              corrupt.assetsSha256,
              corrupt.manifest,
              corrupt.mediaTypes,
              seeded[2].revisionId,
            ],
          )
        },
      )

      const readyOrderId = 'order-legit-ready'
      const readyConfirmed = await postConfirmation(baseUrl, readyOrderId, [
        bindingFor('line-good', goodSubmission),
      ])
      assertJsonResponse(readyConfirmed, 201)
      const readyResponse = await getWorkshop(baseUrl, readyOrderId)
      assertJsonResponse(readyResponse, 200)
      const readyBody = readyResponse.body as WorkshopResponse
      assert.equal(readyBody.status, 'ready')
      assert.equal(readyBody.productionOutputAllowed, true)
      assert.equal(readyBody.lines.length, 1)
      assert.equal(readyBody.lines[0].reproducible, true)
      assert.equal(readyBody.lines[0].productionOutputAllowed, true)
      assert.deepEqual(readyBody.lines[0].reproductionIssues, [])
      assert.equal(readyBody.lines[0].revisionId, publishedGood.revisionId)
      assert.equal(readyBody.lines[0].revision?.revisionId, publishedGood.revisionId)
      assert.deepEqual(readyBody.lines[0].preview, goodSubmission.preview)
      assert.equal(readyBody.lines[0].name, 'GOOD SCOPE')

      const stateBeforeScoped = await databaseSnapshot(pool)
      const scoped = await getWorkshop(baseUrl, orderId)
      assertJsonResponse(scoped, 200)
      const body = scoped.body as WorkshopResponse
      assert.equal(body.status, 'hold_review')
      assert.equal(body.productionOutputAllowed, false)
      assert.equal(body.machineReviewRequired, false)
      assert.deepEqual(
        body.lines.map((line) => line.orderLineId),
        ['line-bad-1', 'line-bad-2', 'line-bad-3', 'line-good'],
      )
      const goodLine = findLine(body, 'line-good')
      assert.equal(goodLine.reproducible, true)
      assert.equal(goodLine.productionOutputAllowed, true)
      assert.deepEqual(goodLine.reproductionIssues, [])
      assert.equal(goodLine.revision?.revisionId, publishedGood.revisionId)
      assert.deepEqual(goodLine.preview, goodSubmission.preview)
      for (const [index, entry] of seeded.entries()) {
        const line = findLine(body, `line-bad-${index + 1}`)
        assert.deepEqual(line.reproductionIssues, ['revision_missing'], entry.variantId)
        assert.equal(line.reproducible, false, entry.variantId)
        assert.equal(line.productionOutputAllowed, false, entry.variantId)
        assert.equal(line.revision, null, entry.variantId)
        assert.equal(line.name, entry.submissionName, entry.variantId)
        assert.deepEqual(line.preview, entry.submission.preview, entry.variantId)
        assert.equal(line.revisionId, entry.revisionId, entry.variantId)
      }
      assert.equal(scoped.text.includes('f'.repeat(64)), false)
      assert.equal(scoped.text.includes('broken'), false)
      assert.equal(scoped.text.includes(SHOP_B), false)
      assert.deepEqual(await databaseSnapshot(pool), stateBeforeScoped)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'never falls back to current pointer B when archived A assets are missing or corrupt and B stays valid',
  { skip },
  async () => {
    await withWorkshopEnvironment('workshop-no-fallback', async ({ pool, baseUrl, errors }) => {
      const variantA = customVariant(VARIANT_ID, {
        name: 'PASS QUEST 56T four-bolt AERO',
        text: 'ALPINE CLUB',
      })
      const missingAsset = testAsset(
        'artwork/a-missing.svg',
        'image/svg+xml',
        Buffer.from('<svg><path d="M0 0h5v2H0z"/></svg>'),
      )
      const corruptAsset = testAsset(
        'artwork/a-corrupt.svg',
        'image/svg+xml',
        Buffer.from('<svg><path d="M0 0h6v2H0z"/></svg>'),
      )
      const publishedA = await publishVariant(baseUrl, variantA, {
        callerAssets: [missingAsset, corruptAsset],
      })
      const sessionA = await openSession(baseUrl, SHOP_A, VARIANT_ID)
      const submissionA = await submitLine(baseUrl, sessionA, {
        name: 'ALPHA A 56',
        finishId: 'satin',
      })

      const variantB = rotatedVariantB()
      const publishedB = await publishVariant(baseUrl, variantB)
      assert.notEqual(publishedB.revisionId, publishedA.revisionId)
      const sessionB = await openSession(baseUrl, SHOP_A, VARIANT_ID)
      assert.equal(sessionB.revisionId, publishedB.revisionId)
      const submissionB = await submitLine(baseUrl, sessionB, {
        name: 'BRAVO B 56',
        finishId: 'black',
      })
      assert.equal(submissionB.revisionId, publishedB.revisionId)

      const orderId = 'order-no-fallback'
      const confirmed = await postConfirmation(baseUrl, orderId, [bindingFor('line-a', submissionA)])
      assertJsonResponse(confirmed, 201)

      // Corrupt only A's unique archived assets while B and its pointer stay valid.
      await withAllTriggersDisabled(pool, ['revision_assets'], async () => {
        await pool.query('DELETE FROM revision_assets WHERE revision_id = $1 AND asset_name = $2', [
          publishedA.revisionId,
          missingAsset.name,
        ])
      })
      await withAllTriggersDisabled(pool, ['assets'], async () => {
        await pool.query(
          'UPDATE assets SET bytes = $3, byte_length = $4 WHERE shop_id = $1 AND sha256 = $2',
          [SHOP_A, corruptAsset.sha256, Buffer.from('corrupted A asset'), 17],
        )
      })

      const pointer = await pool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(pointer.rows, [{ current_revision_id: publishedB.revisionId }])
      const validB = await getRevisionRequest(baseUrl, publishedB.revisionId)
      assertJsonResponse(validB, 200)
      const bSnapshot = validB.body as { assets: Array<{ name: string }>; manifest: Record<string, string> }
      assert.ok(bSnapshot.assets.length >= 2)
      assert.deepEqual(Object.keys(bSnapshot.manifest).sort(), bSnapshot.assets.map((a) => a.name).sort())

      const before = await databaseSnapshot(pool)
      const response = await getWorkshop(baseUrl, orderId)
      assertJsonResponse(response, 200)
      const body = response.body as WorkshopResponse
      assert.equal(body.status, 'hold_review')
      assert.equal(body.productionOutputAllowed, false)
      assert.equal(body.lines.length, 1)
      const line = body.lines[0]
      assert.deepEqual(line.reproductionIssues, ['archived_asset_missing', 'archived_asset_mismatch'])
      assert.equal(line.reproducible, false)
      assert.equal(line.productionOutputAllowed, false)
      assert.equal(line.name, 'ALPHA A 56')
      assert.equal(line.finishId, 'satin')
      assert.equal(line.revisionId, publishedA.revisionId)
      assert.equal(line.revision?.revisionId, publishedA.revisionId)
      assert.equal(line.revision?.contentSha256, publishedA.contentSha256)
      assert.deepEqual(line.preview, submissionA.preview)
      assert.equal(response.text.includes(publishedB.revisionId), false)
      assert.equal(response.text.includes('ALPINE CREW'), false)
      assert.equal(response.text.includes('Black oxide'), false)
      assert.equal(response.text.includes('BRAVO B 56'), false)
      assert.deepEqual(await databaseSnapshot(pool), before)
      assert.deepEqual(errors, [])
    })
  },
)
