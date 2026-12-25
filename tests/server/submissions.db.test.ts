import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Pool, PoolClient } from 'pg'
import { closeDatabase } from '../../server/db.ts'
import { loadBundledFontBundle } from '../../server/fonts.ts'
import { runMigrations } from '../../server/migrate.ts'
import { variantContent } from '../../server/publication.ts'
import { openShopperSession } from '../../server/sessions.ts'
import {
  parseShopperSubmissionRequest,
  prepareShopperSubmission,
  type ShopperSubmissionSnapshot,
} from '../../server/submissions.ts'
import { fontNames } from '../../src/geometry/geometry.ts'
import {
  expectedBundledFontAssets,
  expectedChangedInterFontAsset,
  expectedEffectiveAssets,
} from './font-fixtures.ts'
import {
  assetsDigest,
  contentDigest,
  integrationSkipReason,
  resetTestTables,
  sortByCodeUnits,
} from './helpers.ts'
import {
  OTHER_VARIANT_ID,
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  VARIANT_ID,
  reviewPath,
  reviewRequestBody,
  reviewedVariant,
  sampleMerchantDraft,
  sendHttp,
  testAsset,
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
  revisionPath,
  variantA,
  variantB,
  withRevisionEnvironment,
  type PublicationSummaryResponse,
  type RecordedReviewResponse,
  type RevisionService,
} from './revision-fixtures.ts'
import {
  openShopperSessionRequest,
  readShopperSessionRequest,
  shopperSessionPath,
  shopperSessionsPath,
  type ShopperSessionSnapshotResponse,
} from './session-fixtures.ts'
import {
  browserValidateRequest,
  changedInterFontBundle,
  changedInterRevisionData,
  fixtureRevisionId,
  fixtureSessionId,
  fixtureSubmissionId,
  pinnedRevisionData,
  pinnedRevisionDataFromAssets,
  postSubmissionRequest,
  rawNfdName,
  readSubmissionRequest,
  submissionBody,
  submissionCreatePath,
  submissionReadPath,
  submissionSnapshotKeys,
} from './submission-fixtures.ts'

const skip = integrationSkipReason()
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const rawSfntFont = readFileSync(
  new URL(
    '../../node_modules/playwright-core/lib/vite/dashboard/assets/codicon-DCmgc-ay.ttf',
    import.meta.url,
  ),
)

type TableCounts = {
  shops: number
  variants: number
  assets: number
  variant_reviews: number
  review_assets: number
  published_revisions: number
  revision_assets: number
  published_variants: number
  shopper_sessions: number
  shopper_submissions: number
}

const zeroCounts: TableCounts = {
  shops: 0,
  variants: 0,
  assets: 0,
  variant_reviews: 0,
  review_assets: 0,
  published_revisions: 0,
  revision_assets: 0,
  published_variants: 0,
  shopper_sessions: 0,
  shopper_submissions: 0,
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

async function tableCounts(pool: Pool): Promise<TableCounts> {
  const result = await pool.query<TableCounts>(`SELECT
    (SELECT count(*)::int FROM shops) AS shops,
    (SELECT count(*)::int FROM variants) AS variants,
    (SELECT count(*)::int FROM assets) AS assets,
    (SELECT count(*)::int FROM variant_reviews) AS variant_reviews,
    (SELECT count(*)::int FROM review_assets) AS review_assets,
    (SELECT count(*)::int FROM published_revisions) AS published_revisions,
    (SELECT count(*)::int FROM revision_assets) AS revision_assets,
    (SELECT count(*)::int FROM published_variants) AS published_variants,
    (SELECT count(*)::int FROM shopper_sessions) AS shopper_sessions,
    (SELECT count(*)::int FROM shopper_submissions) AS shopper_submissions`)
  return result.rows[0]
}

type DatabaseState = {
  shops: unknown[]
  variants: unknown[]
  assets: unknown[]
  reviews: unknown[]
  reviewAssets: unknown[]
  revisions: unknown[]
  revisionAssets: unknown[]
  pointers: unknown[]
  sessions: unknown[]
  submissions: unknown[]
}

function orderRows<T>(rows: T[], key: (row: T) => string): T[] {
  return sortByCodeUnits(rows, key)
}

async function databaseState(pool: Pool): Promise<DatabaseState> {
  const shops = orderRows(
    (await pool.query<{ id: string; created_at: Date }>('SELECT id, created_at FROM shops')).rows,
    (row) => row.id,
  )
  const variants = orderRows(
    (
      await pool.query<{ shop_id: string; id: string; created_at: Date }>(
        'SELECT shop_id, id, created_at FROM variants',
      )
    ).rows,
    (row) => `${row.shop_id}\0${row.id}`,
  )
  const assets = orderRows(
    (
      await pool.query<{
        shop_id: string
        sha256: string
        bytes: Buffer
        byte_length: number
        created_at: Date
      }>('SELECT shop_id, sha256, bytes, byte_length, created_at FROM assets')
    ).rows,
    (row) => `${row.shop_id}\0${row.sha256}`,
  )
  const reviews = orderRows(
    (
      await pool.query<{
        id: string
        shop_id: string
        variant_id: string
        content_sha256: string
        assets_sha256: string
        manifest: unknown
        media_types: unknown
        reviewer: string
        note: string | null
        reviewed_at: Date
      }>(
        `SELECT id, shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types,
                reviewer, note, reviewed_at
           FROM variant_reviews`,
      )
    ).rows,
    (row) => row.id,
  )
  const reviewAssets = orderRows(
    (
      await pool.query<{
        review_id: string
        shop_id: string
        variant_id: string
        asset_name: string
        asset_sha256: string
        media_type: string
      }>(
        `SELECT review_id, shop_id, variant_id, asset_name, asset_sha256, media_type
           FROM review_assets`,
      )
    ).rows,
    (row) => `${row.review_id}\0${row.asset_name}`,
  )
  const revisions = orderRows(
    (
      await pool.query<{
        id: string
        shop_id: string
        variant_id: string
        review_id: string
        content: unknown
        content_sha256: string
        assets_sha256: string
        manifest: unknown
        media_types: unknown
        published_by: string
        published_at: Date
      }>(
        `SELECT id, shop_id, variant_id, review_id, content, content_sha256, assets_sha256,
                manifest, media_types, published_by, published_at
           FROM published_revisions`,
      )
    ).rows,
    (row) => row.id,
  )
  const revisionAssets = orderRows(
    (
      await pool.query<{
        revision_id: string
        shop_id: string
        variant_id: string
        asset_name: string
        asset_sha256: string
        media_type: string
      }>(
        `SELECT revision_id, shop_id, variant_id, asset_name, asset_sha256, media_type
           FROM revision_assets`,
      )
    ).rows,
    (row) => `${row.revision_id}\0${row.asset_name}`,
  )
  const pointers = orderRows(
    (
      await pool.query<{
        shop_id: string
        variant_id: string
        current_revision_id: string
        updated_at: Date
      }>(
        `SELECT shop_id, variant_id, current_revision_id, updated_at
           FROM published_variants`,
      )
    ).rows,
    (row) => `${row.shop_id}\0${row.variant_id}`,
  )
  const sessions = orderRows(
    (
      await pool.query<{
        id: string
        shop_id: string
        variant_id: string
        revision_id: string
        created_at: Date
      }>(
        `SELECT id, shop_id, variant_id, revision_id, created_at
           FROM shopper_sessions`,
      )
    ).rows,
    (row) => row.id,
  )
  const submissions = orderRows(
    (
      await pool.query<{
        id: string
        shop_id: string
        variant_id: string
        session_id: string
        revision_id: string
        target_layer_id: string
        name: string
        finish_id: string
        finish: unknown
        content: unknown
        content_sha256: string
        preview: unknown
        fit: unknown
        created_at: Date
      }>(
        `SELECT id, shop_id, variant_id, session_id, revision_id, target_layer_id, name,
                finish_id, finish, content, content_sha256, preview, fit, created_at
           FROM shopper_submissions`,
      )
    ).rows,
    (row) => row.id,
  )
  return {
    shops,
    variants,
    assets,
    reviews,
    reviewAssets,
    revisions,
    revisionAssets,
    pointers,
    sessions,
    submissions,
  }
}

async function publishVariant(
  baseUrl: string,
  variant: ReturnType<typeof variantA>,
  assets: TestAsset[] = [],
  options: { shopId?: string; variantId?: string; token?: string } = {},
): Promise<{ review: RecordedReviewResponse; published: PublicationSummaryResponse }> {
  const shopId = options.shopId ?? SHOP_A
  const variantId = options.variantId ?? VARIANT_ID
  const token = options.token ?? TOKEN_A
  const reviewResponse = await postReviewRequest(baseUrl, reviewRequestBody({ variant, assets }), {
    token,
    path: reviewPath(shopId, variantId),
  })
  assert.equal(reviewResponse.status, 201, reviewResponse.text)
  const review = reviewResponse.body as RecordedReviewResponse
  const publishResponse = await postPublicationRequest(
    baseUrl,
    publicationRequestBody(variant, assets, { reviewId: review.reviewId }),
    { token, path: publicationPath(shopId, variantId) },
  )
  assert.equal(publishResponse.status, 201, publishResponse.text)
  return { review, published: publishResponse.body as PublicationSummaryResponse }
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
  assertJsonResponse(response, 201)
  return response.body as ShopperSessionSnapshotResponse
}

function requestBodyForSession(
  session: ShopperSessionSnapshotResponse,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return submissionBody({
    sessionId: session.sessionId,
    revisionId: session.revisionId,
    ...overrides,
  })
}

function submissionPathFor(
  session: ShopperSessionSnapshotResponse,
  shopId = SHOP_A,
  variantId = VARIANT_ID,
): string {
  return submissionCreatePath(session.sessionId, shopId, variantId)
}

async function submitSession(
  baseUrl: string,
  session: ShopperSessionSnapshotResponse,
  overrides: Record<string, unknown> = {},
  options: { shopId?: string; variantId?: string; headers?: Record<string, string> } = {},
): Promise<HttpResponse> {
  return postSubmissionRequest(baseUrl, requestBodyForSession(session, overrides), {
    path: submissionPathFor(session, options.shopId ?? SHOP_A, options.variantId ?? VARIANT_ID),
    ...(options.headers === undefined
      ? {}
      : { headers: { 'content-type': 'application/json', ...options.headers } }),
  })
}

function assertValidSnapshot(
  snapshot: ShopperSubmissionSnapshot,
  input: {
    shopId?: string
    variantId?: string
    sessionId: string
    revisionId: string
  },
): void {
  assert.deepEqual(Object.keys(snapshot).sort(), [...submissionSnapshotKeys].sort())
  assert.match(snapshot.submissionId, uuidPattern)
  assert.equal(snapshot.shopId, input.shopId ?? SHOP_A)
  assert.equal(snapshot.variantId, input.variantId ?? VARIANT_ID)
  assert.equal(snapshot.sessionId, input.sessionId)
  assert.equal(snapshot.revisionId, input.revisionId)
  assert.equal(new Date(snapshot.createdAt).toISOString(), snapshot.createdAt)
  assert.match(snapshot.contentSha256, /^[0-9a-f]{64}$/)
  assert.equal(snapshot.contentSha256, contentDigest(snapshot.content))
  assert.equal(snapshot.content.kind, 'merchant-variant')
  assert.equal(snapshot.content.version, 1)
  assert.equal(snapshot.content.units, 'mm')
  assert.equal(snapshot.content.finishId, snapshot.finishId)
  assert.equal(snapshot.finish.id, snapshot.finishId)
  assert.equal(snapshot.preview.targetLayerId, snapshot.targetLayerId)
  assert.equal(snapshot.preview.name, snapshot.name)
  assert.equal(snapshot.fit.valid, true)
  assert.deepEqual(snapshot.fit.blockers, [])
  assert.deepEqual(snapshot.fit.affectedLetters, [])
  assert.equal(snapshot.fit.machine.advisory, true)
  assert.equal(snapshot.fit.machine.reviewRequired, snapshot.fit.machine.status === 'outside')
  assert.ok(snapshot.fit.layers.length > 0)
  for (const layer of snapshot.fit.layers) {
    assert.equal(layer.valid, true)
    assert.equal(layer.error, '')
    assert.equal(layer.outsideCount, 0)
    assert.ok(layer.bounds)
  }
  assert.ok(snapshot.preview.layers.length > 0)
  for (const layer of snapshot.preview.layers) {
    assert.equal(layer.valid, true)
    assert.equal(layer.error, '')
    assert.ok(layer.paths.length > 0)
    assert.ok(layer.bounds)
  }
  assert.deepEqual(
    snapshot.preview.layers.map((layer) => layer.layerId),
    snapshot.fit.layers.map((layer) => layer.layerId),
  )
  assert.deepEqual(
    snapshot.preview.layers.map((layer) => layer.bounds),
    snapshot.fit.layers.map((layer) => layer.bounds),
  )
}

function assertSnapshotMatchesPrepared(
  snapshot: ShopperSubmissionSnapshot,
  prepared: ReturnType<typeof prepareShopperSubmission>,
): void {
  assert.equal(snapshot.targetLayerId, prepared.targetLayerId)
  assert.equal(snapshot.name, prepared.name)
  assert.equal(snapshot.finishId, prepared.finishId)
  assert.deepEqual(snapshot.finish, prepared.finish)
  assert.equal(snapshot.contentSha256, prepared.contentSha256)
  assert.deepEqual(snapshot.content, prepared.content)
  assert.deepEqual(snapshot.preview, prepared.preview)
  assert.deepEqual(snapshot.fit, prepared.fit)
}

function expectedPrepared(
  variant: ReturnType<typeof variantA>,
  body: Record<string, unknown>,
  revision = pinnedRevisionData(variant),
) {
  return prepareShopperSubmission({
    request: parseShopperSubmissionRequest(body),
    revision,
  })
}

async function submissionRow(pool: Pool, submissionId: string) {
  const result = await pool.query<{
    id: string
    shop_id: string
    variant_id: string
    session_id: string
    revision_id: string
    target_layer_id: string
    name: string
    finish_id: string
    finish: unknown
    content: unknown
    content_sha256: string
    preview: unknown
    fit: unknown
    created_at: Date
  }>(
    `SELECT id, shop_id, variant_id, session_id, revision_id, target_layer_id, name,
            finish_id, finish, content, content_sha256, preview, fit, created_at
       FROM shopper_submissions
      WHERE id = $1`,
    [submissionId],
  )
  return result.rows[0]
}

async function expectPgError(
  pool: Pool,
  sql: string,
  params: unknown[],
  code: string,
  constraint?: string,
  message?: RegExp,
): Promise<void> {
  try {
    await pool.query(sql, params)
  } catch (error) {
    assert.ok(error instanceof Error)
    const pgError = error as Error & { code?: string; constraint?: string }
    assert.equal(pgError.code, code)
    if (constraint) assert.equal(pgError.constraint, constraint)
    if (message) assert.match(pgError.message, message)
    return
  }
  assert.fail(`Expected PostgreSQL error ${code} for ${sql}`)
}

async function seedDirectPublication(
  pool: Pool,
  input: {
    shopId?: string
    variantId: string
    content: unknown
    assets: TestAsset[]
  },
): Promise<{ reviewId: string; revisionId: string; contentSha: string; assetsSha: string }> {
  const shopId = input.shopId ?? SHOP_A
  const assets = sortByCodeUnits(input.assets, (asset) => asset.name)
  const manifest = Object.fromEntries(assets.map((asset) => [asset.name, asset.sha256]))
  const mediaTypes = Object.fromEntries(assets.map((asset) => [asset.name, asset.mediaType]))
  const contentSha = contentDigest(input.content)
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
    for (const [assetName, assetSha] of Object.entries(manifest)) {
      await client.query(
        `INSERT INTO review_assets
           (review_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [reviewId, shopId, input.variantId, assetName, assetSha, mediaTypes[assetName]],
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
    for (const [assetName, assetSha] of Object.entries(manifest)) {
      await client.query(
        `INSERT INTO revision_assets
           (revision_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [revisionId, shopId, input.variantId, assetName, assetSha, mediaTypes[assetName]],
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

const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

async function waitFor(
  check: () => Promise<boolean>,
  label: string,
  timeoutMilliseconds = 5000,
): Promise<void> {
  const deadline = Date.now() + timeoutMilliseconds
  while (true) {
    if (await check()) return
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`)
    await sleep(20)
  }
}

async function waitForLockedQuery(
  pool: Pool,
  fragments: string[],
  label: string,
  timeoutMilliseconds = 5000,
): Promise<void> {
  await waitFor(
    async () => {
      const result = await pool.query<{ count: number }>(
        `SELECT count(*)::int AS count
           FROM pg_stat_activity
          WHERE datname = current_database()
            AND state = 'active'
            AND wait_event_type = 'Lock'
            AND query ILIKE ALL ($1::text[])`,
        [fragments.map((fragment) => `%${fragment}%`)],
      )
      return result.rows[0].count > 0
    },
    label,
    timeoutMilliseconds,
  )
}

test(
  'creates an immutable submission, persists the exact snapshot across GET and restart, and only increments shopper_submissions',
  { skip },
  async () => {
    const schema = await createRevisionSchema('sub-create')
    let activePool: Pool | undefined = schema.createPool()
    let service: RevisionService | undefined
    try {
      const pool = activePool
      await runMigrations(pool)
      service = await openRevisionService(pool)
      const variant = variantA()
      const { published } = await publishVariant(service.url, variant)
      const session = await openSession(service.url)
      assert.equal(session.revisionId, published.revisionId)
      assert.deepEqual(await tableCounts(pool).then((counts) => counts.shopper_submissions), 0)

      const stateBefore = await databaseState(pool)
      const countsBefore = await tableCounts(pool)
      const body = requestBodyForSession(session, {
        name: rawNfdName,
        finishId: 'black',
        edits: [{ type: 'font', layerId: 'caption', font: 'Oswald' }],
      })
      const expected = expectedPrepared(variant, body)
      const response = await submitSession(service.url, session, {
        name: rawNfdName,
        finishId: 'black',
        edits: [{ type: 'font', layerId: 'caption', font: 'Oswald' }],
      })
      assertJsonResponse(response, 201)
      const snapshot = response.body as ShopperSubmissionSnapshot
      assertValidSnapshot(snapshot, session)
      assertSnapshotMatchesPrepared(snapshot, expected)
      assert.equal(snapshot.name, rawNfdName)
      assert.notEqual(snapshot.name, rawNfdName.normalize())
      assert.equal(snapshot.finishId, 'black')
      assert.deepEqual(snapshot.finish, { id: 'black', name: 'Black oxide', color: '#111111' })
      const caption = snapshot.preview.layers.find((layer) => layer.layerId === 'caption')
      assert.ok(caption)
      const contentCaption = snapshot.content.preset.startingLayers[0]?.layer as {
        text?: string
        font?: string
      }
      assert.equal(contentCaption.text, rawNfdName)
      assert.equal(contentCaption.font, 'Oswald')

      const row = await submissionRow(pool, snapshot.submissionId)
      assert.ok(row)
      assert.equal(row.id, snapshot.submissionId)
      assert.equal(row.shop_id, SHOP_A)
      assert.equal(row.variant_id, VARIANT_ID)
      assert.equal(row.session_id, session.sessionId)
      assert.equal(row.revision_id, session.revisionId)
      assert.equal(row.target_layer_id, 'caption')
      assert.equal(row.name, rawNfdName)
      assert.notEqual(row.name, rawNfdName.normalize())
      assert.equal(row.finish_id, 'black')
      assert.deepEqual(row.finish, snapshot.finish)
      assert.deepEqual(row.content, snapshot.content)
      assert.equal(row.content_sha256, snapshot.contentSha256)
      assert.deepEqual(row.preview, snapshot.preview)
      assert.deepEqual(row.fit, snapshot.fit)
      assert.equal(row.created_at.toISOString(), snapshot.createdAt)

      const countsAfter = await tableCounts(pool)
      assert.deepEqual(countsAfter, {
        ...countsBefore,
        shopper_submissions: countsBefore.shopper_submissions + 1,
      })
      const stateAfter = await databaseState(pool)
      assert.deepEqual(
        { ...stateAfter, submissions: stateAfter.submissions.slice(0, stateBefore.submissions.length) },
        stateBefore,
      )
      assert.equal(stateAfter.submissions.length, 1)

      const getResponse = await readSubmissionRequest(service.url, session.sessionId, snapshot.submissionId)
      assertJsonResponse(getResponse, 200)
      assert.deepEqual(getResponse.body, snapshot)
      assert.deepEqual(
        await readSubmissionCheck(service.url, session.sessionId, snapshot.submissionId),
        snapshot,
      )

      assert.deepEqual(service.errors, [])
      await service.close()
      service = undefined
      await closeDatabase(pool)
      activePool = undefined

      const reopenedPool = schema.createPool()
      activePool = reopenedPool
      const repeatedMigrations = await runMigrations(reopenedPool)
      assert.deepEqual(
        repeatedMigrations.map((result) => [result.version, result.applied]),
        [
          ['001', false],
          ['002', false],
          ['003', false],
        ],
      )
      const restartedService = await openRevisionService(reopenedPool)
      service = restartedService
      const restartedGet = await readSubmissionRequest(
        restartedService.url,
        session.sessionId,
        snapshot.submissionId,
      )
      assertJsonResponse(restartedGet, 200)
      assert.deepEqual(restartedGet.body, snapshot)
      const restartedSession = await readShopperSessionRequest(restartedService.url, session.sessionId)
      assertJsonResponse(restartedSession, 200)
      assert.equal((restartedSession.body as ShopperSessionSnapshotResponse).revisionId, published.revisionId)
      assert.deepEqual(await submissionRow(reopenedPool, snapshot.submissionId), row)
      assert.deepEqual(restartedService.errors, [])
    } finally {
      if (service) await service.close().catch(() => undefined)
      if (activePool) await closeDatabase(activePool).catch(() => undefined)
      await schema.cleanup()
    }
  },
)

async function readSubmissionCheck(baseUrl: string, sessionId: string, submissionId: string) {
  const response = await readSubmissionRequest(baseUrl, sessionId, submissionId)
  assertJsonResponse(response, 200)
  return response.body
}

test(
  'scoped GET isolates submissions by shop, variant and session, and remains readable after the pointer moves',
  { skip },
  async () => {
    await withRevisionEnvironment('sub-scope', async ({ pool, baseUrl, errors }) => {
      const variant = variantA()
      const { published: publishedA } = await publishVariant(baseUrl, variant)
      const sessionA = await openSession(baseUrl)
      const submitResponse = await submitSession(baseUrl, sessionA)
      assertJsonResponse(submitResponse, 201)
      const snapshot = submitResponse.body as ShopperSubmissionSnapshot
      assertValidSnapshot(snapshot, sessionA)
      assert.deepEqual(await tableCounts(pool), {
        ...zeroCounts,
        shops: 1,
        variants: 1,
        assets: 6,
        variant_reviews: 1,
        review_assets: 6,
        published_revisions: 1,
        revision_assets: 6,
        published_variants: 1,
        shopper_sessions: 1,
        shopper_submissions: 1,
      })

      const before = await databaseState(pool)
      const isolationCases: Array<{ label: string; path: string }> = [
        {
          label: 'another shop',
          path: submissionReadPath(sessionA.sessionId, snapshot.submissionId, SHOP_B, VARIANT_ID),
        },
        {
          label: 'another variant',
          path: submissionReadPath(sessionA.sessionId, snapshot.submissionId, SHOP_A, OTHER_VARIANT_ID),
        },
        {
          label: 'unknown submission',
          path: submissionReadPath(sessionA.sessionId, fixtureSubmissionId),
        },
        {
          label: 'unknown session',
          path: submissionReadPath(fixtureSessionId, snapshot.submissionId),
        },
      ]
      for (const testCase of isolationCases) {
        const response = await readSubmissionRequest(baseUrl, sessionA.sessionId, snapshot.submissionId, {
          path: testCase.path,
        })
        assertJsonError(response, 404, 'submission_not_found')
      }
      assert.deepEqual(await databaseState(pool), before)

      // Publish B and open a fresh session pinned to B. The old submission
      // remains scoped to session A and immutable even though the pointer moved.
      const { published: publishedB } = await publishVariant(baseUrl, variantB())
      assert.notEqual(publishedB.revisionId, publishedA.revisionId)
      const sessionB = await openSession(baseUrl)
      assert.equal(sessionB.revisionId, publishedB.revisionId)

      const wrongSession = await readSubmissionRequest(baseUrl, sessionB.sessionId, snapshot.submissionId)
      assertJsonError(wrongSession, 404, 'submission_not_found')

      const oldSubmissionGet = await readSubmissionRequest(baseUrl, sessionA.sessionId, snapshot.submissionId)
      assertJsonResponse(oldSubmissionGet, 200)
      assert.deepEqual(oldSubmissionGet.body, snapshot)

      const oldSessionGet = await readShopperSessionRequest(baseUrl, sessionA.sessionId)
      assertJsonResponse(oldSessionGet, 200)
      const oldSessionBody = oldSessionGet.body as ShopperSessionSnapshotResponse
      assert.equal(oldSessionBody.revisionId, publishedA.revisionId)

      const pointer = await pool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(pointer.rows, [{ current_revision_id: publishedB.revisionId }])
      assert.equal((await tableCounts(pool)).shopper_submissions, 1)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'rejected creates roll back with no rows and return distinct validation and conflict errors',
  { skip },
  async () => {
    await withRevisionEnvironment('sub-rejections', async ({ pool, baseUrl, errors }) => {
      const variant = variantA()
      await publishVariant(baseUrl, variant)
      const session = await openSession(baseUrl)
      const stateBefore = await databaseState(pool)
      const countsBefore = await tableCounts(pool)

      const rejectionCases: Array<{
        label: string
        response: Promise<HttpResponse>
        status: number
        code: string
        blockers?: (blockers: unknown[]) => void
      }> = [
        {
          label: 'unoffered finish',
          response: submitSession(baseUrl, session, { finishId: 'gold' }),
          status: 422,
          code: 'submission_invalid',
          blockers: (blockers) => assert.deepEqual(blockers, [{ code: 'finish' }]),
        },
        {
          label: 'over-limit name',
          response: submitSession(baseUrl, session, { name: 'A'.repeat(19) }),
          status: 422,
          code: 'submission_invalid',
          blockers: (blockers) =>
            assert.ok((blockers as Array<{ code: string }>).some((blocker) => blocker.code === 'over-limit')),
        },
        {
          label: 'locked transform',
          response: submitSession(baseUrl, session, {
            edits: [{ type: 'resize', layerId: 'caption', size: 9 }],
          }),
          status: 422,
          code: 'submission_invalid',
          blockers: (blockers) =>
            assert.ok(
              (blockers as Array<{ code: string; reason?: string; layerId?: string }>).some(
                (blocker) =>
                  blocker.code === 'edit-rejected' &&
                  blocker.reason === 'permission' &&
                  blocker.layerId === 'caption',
              ),
            ),
        },
        {
          label: 'malformed request',
          response: submitSession(baseUrl, session, {
            edits: [{ type: 'resize', layerId: 'caption', size: 10, scale: 1 }],
          }),
          status: 400,
          code: 'invalid_request',
        },
        {
          label: 'session mismatch',
          response: submitSession(baseUrl, session, { sessionId: fixtureSubmissionId }),
          status: 409,
          code: 'session_mismatch',
        },
        {
          label: 'revision mismatch',
          response: submitSession(baseUrl, session, { revisionId: fixtureRevisionId }),
          status: 409,
          code: 'revision_mismatch',
        },
        {
          label: 'unknown session',
          response: submitSession(baseUrl, { ...session, sessionId: fixtureSubmissionId }),
          status: 404,
          code: 'session_not_found',
        },
        {
          label: 'session under another scope',
          response: submitSession(baseUrl, session, {}, { shopId: SHOP_B }),
          status: 404,
          code: 'session_not_found',
        },
        {
          label: 'session under another variant',
          response: submitSession(baseUrl, session, {}, { variantId: OTHER_VARIANT_ID }),
          status: 404,
          code: 'session_not_found',
        },
      ]

      for (const testCase of rejectionCases) {
        const response = await testCase.response
        assertJsonResponse(response, testCase.status)
        const payload = response.body as { error: string; blockers?: unknown[]; fit?: { valid?: boolean } }
        assert.equal(payload.error, testCase.code, testCase.label)
        if (testCase.blockers) {
          assert.ok(Array.isArray(payload.blockers), testCase.label)
          testCase.blockers(payload.blockers)
          assert.equal(payload.fit?.valid, false, testCase.label)
        }
        if (testCase.status === 422) {
          assert.deepEqual(Object.keys(payload).sort(), ['blockers', 'error', 'fit'], testCase.label)
        } else if (testCase.status === 400 && testCase.code === 'invalid_request') {
          assert.ok(Array.isArray((payload as unknown as { issues?: unknown[] }).issues), testCase.label)
        }
        assert.deepEqual(await databaseState(pool), stateBefore, testCase.label)
        assert.deepEqual(await tableCounts(pool), countsBefore, testCase.label)
      }
      assert.equal((await tableCounts(pool)).shopper_submissions, 0)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'revision_invalid and revision_assets_invalid fail closed with no submission row',
  { skip },
  async () => {
    await withRevisionEnvironment('sub-bad-revisions', async ({ pool, baseUrl, errors }) => {
      const variant = variantA()
      const validContent = {
        kind: 'merchant-variant' as const,
        version: 1 as const,
        units: 'mm' as const,
        preset: variant.preset,
        finishId: variant.finishId,
      }

      const invalidContentId = 'invalid-content'
      await seedDirectPublication(pool, {
        variantId: invalidContentId,
        content: { broken: true },
        assets: [],
      })
      const invalidSession = await openShopperSession(pool, {
        shopId: SHOP_A,
        variantId: invalidContentId,
      })
      const invalidBody = submissionBody({
        sessionId: invalidSession.sessionId,
        revisionId: invalidSession.revisionId,
      })
      const stateBeforeInvalid = await databaseState(pool)
      const invalidResponse = await postSubmissionRequest(baseUrl, invalidBody, {
        path: submissionCreatePath(invalidSession.sessionId, SHOP_A, invalidContentId),
      })
      assertJsonError(invalidResponse, 409, 'revision_invalid')
      assert.deepEqual(await databaseState(pool), stateBeforeInvalid)

      const damagedFontsId = 'damaged-fonts'
      const effective = expectedEffectiveAssets(variant, [])
      const damagedAssets = effective.map((asset) =>
        asset.name === 'fonts/bundled/inter/latin.woff'
          ? testAsset(asset.name, 'font/woff', Buffer.from('damaged pinned font bytes'))
          : asset,
      )
      assert.notDeepEqual(
        damagedAssets.map((asset) => asset.sha256),
        effective.map((asset) => asset.sha256),
      )
      await seedDirectPublication(pool, {
        variantId: damagedFontsId,
        content: validContent,
        assets: damagedAssets,
      })
      const damagedSession = await openShopperSession(pool, {
        shopId: SHOP_A,
        variantId: damagedFontsId,
      })
      const stateBeforeDamaged = await databaseState(pool)
      const damagedResponse = await postSubmissionRequest(
        baseUrl,
        submissionBody({
          sessionId: damagedSession.sessionId,
          revisionId: damagedSession.revisionId,
        }),
        { path: submissionCreatePath(damagedSession.sessionId, SHOP_A, damagedFontsId) },
      )
      assertJsonError(damagedResponse, 409, 'revision_assets_invalid')
      assert.deepEqual(await databaseState(pool), stateBeforeDamaged)

      const missingFontsId = 'missing-fonts'
      const missingUsedFamilyAssets = effective.filter((asset) => !asset.name.includes('/inter/'))
      await seedDirectPublication(pool, {
        variantId: missingFontsId,
        content: validContent,
        assets: missingUsedFamilyAssets,
      })
      const missingSession = await openShopperSession(pool, {
        shopId: SHOP_A,
        variantId: missingFontsId,
      })
      const stateBeforeMissing = await databaseState(pool)
      const missingResponse = await postSubmissionRequest(
        baseUrl,
        submissionBody({
          sessionId: missingSession.sessionId,
          revisionId: missingSession.revisionId,
        }),
        { path: submissionCreatePath(missingSession.sessionId, SHOP_A, missingFontsId) },
      )
      assertJsonError(missingResponse, 409, 'revision_assets_invalid')
      assert.deepEqual(await databaseState(pool), stateBeforeMissing)

      const wrongContainerId = 'wrong-container-font'
      const wrongContainerAssets = effective.map((asset) =>
        asset.name === 'fonts/bundled/inter/latin.woff'
          ? testAsset(asset.name, 'font/woff', rawSfntFont)
          : asset,
      )
      await seedDirectPublication(pool, {
        variantId: wrongContainerId,
        content: validContent,
        assets: wrongContainerAssets,
      })
      const wrongContainerSession = await openShopperSession(pool, {
        shopId: SHOP_A,
        variantId: wrongContainerId,
      })
      const stateBeforeWrongContainer = await databaseState(pool)
      const wrongContainerResponse = await postSubmissionRequest(
        baseUrl,
        submissionBody({
          sessionId: wrongContainerSession.sessionId,
          revisionId: wrongContainerSession.revisionId,
        }),
        { path: submissionCreatePath(wrongContainerSession.sessionId, SHOP_A, wrongContainerId) },
      )
      assertJsonError(wrongContainerResponse, 409, 'revision_assets_invalid')
      assert.deepEqual(await databaseState(pool), stateBeforeWrongContainer)
      assert.equal((await tableCounts(pool)).shopper_submissions, 0)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'stale sessions after republish B reject with 409 and no row while old snapshots stay pinned and a fresh session retry succeeds',
  { skip },
  async () => {
    await withRevisionEnvironment('sub-stale', async ({ pool, baseUrl, errors }) => {
      const variant = variantA()
      const { published: publishedA } = await publishVariant(baseUrl, variant)
      const sessionA = await openSession(baseUrl)
      const preserved = {
        name: rawNfdName,
        finishId: 'black',
        edits: [{ type: 'font', layerId: 'caption', font: 'Oswald' }],
      }
      const firstResponse = await submitSession(baseUrl, sessionA, preserved)
      assertJsonResponse(firstResponse, 201)
      const snapshotA = firstResponse.body as ShopperSubmissionSnapshot
      assertValidSnapshot(snapshotA, sessionA)
      assert.deepEqual(
        snapshotA.fit,
        expectedPrepared(variant, {
          ...requestBodyForSession(sessionA, preserved),
        }).fit,
      )

      const { published: publishedB } = await publishVariant(baseUrl, variantB())
      assert.notEqual(publishedB.revisionId, publishedA.revisionId)
      const stateAfterB = await databaseState(pool)
      const countsAfterB = await tableCounts(pool)

      const staleRequest = requestBodyForSession(sessionA, preserved)
      const staleResponse = await postSubmissionRequest(baseUrl, staleRequest, {
        path: submissionPathFor(sessionA),
      })
      assertJsonError(staleResponse, 409, 'revision_stale')
      assert.deepEqual(await databaseState(pool), stateAfterB)
      assert.deepEqual(await tableCounts(pool), countsAfterB)
      assert.equal((await tableCounts(pool)).shopper_submissions, 1)

      const oldSessionGet = await readShopperSessionRequest(baseUrl, sessionA.sessionId)
      assertJsonResponse(oldSessionGet, 200)
      assert.equal((oldSessionGet.body as ShopperSessionSnapshotResponse).revisionId, publishedA.revisionId)
      const oldSubmissionGet = await readSubmissionRequest(
        baseUrl,
        sessionA.sessionId,
        snapshotA.submissionId,
      )
      assertJsonResponse(oldSubmissionGet, 200)
      assert.deepEqual(oldSubmissionGet.body, snapshotA)

      const freshSession = await openSession(baseUrl)
      assert.equal(freshSession.revisionId, publishedB.revisionId)
      assert.deepEqual(
        { name: preserved.name, finishId: preserved.finishId, edits: preserved.edits },
        { name: rawNfdName, finishId: 'black', edits: preserved.edits },
      )
      const retryResponse = await postSubmissionRequest(
        baseUrl,
        submissionBody({
          sessionId: freshSession.sessionId.toUpperCase(),
          revisionId: freshSession.revisionId.toUpperCase(),
          ...preserved,
        }),
        { path: submissionCreatePath(freshSession.sessionId.toUpperCase()) },
      )
      assertJsonResponse(retryResponse, 201)
      const snapshotB = retryResponse.body as ShopperSubmissionSnapshot
      assertValidSnapshot(snapshotB, freshSession)
      assert.notEqual(snapshotB.submissionId, snapshotA.submissionId)
      assert.equal(snapshotB.sessionId, freshSession.sessionId)
      assert.equal(snapshotB.revisionId, publishedB.revisionId)
      assert.equal(snapshotB.name, rawNfdName)
      assert.equal(snapshotB.finishId, 'black')
      const caption = snapshotB.content.preset.startingLayers[0]?.layer as {
        text?: string
        font?: string
      }
      assert.equal(caption.text, rawNfdName)
      assert.equal(caption.font, 'Oswald')
      const newGet = await readSubmissionRequest(
        baseUrl,
        freshSession.sessionId.toUpperCase(),
        snapshotB.submissionId.toUpperCase(),
        {
          path: submissionReadPath(
            freshSession.sessionId.toUpperCase(),
            snapshotB.submissionId.toUpperCase(),
          ),
        },
      )
      assertJsonResponse(newGet, 200)
      assert.deepEqual(newGet.body, snapshotB)
      assert.equal((await tableCounts(pool)).shopper_submissions, 2)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'republishing identical content as a new UUID moves the pointer and makes older sessions stale',
  { skip },
  async () => {
    await withRevisionEnvironment('sub-identical-republish', async ({ pool, baseUrl, errors }) => {
      const variant = variantA()
      const { published: publishedA } = await publishVariant(baseUrl, variant)
      const sessionA = await openSession(baseUrl)
      assert.deepEqual(await tableCounts(pool).then((counts) => counts.shopper_submissions), 0)

      const { published: publishedAgain } = await publishVariant(baseUrl, variant)
      assert.notEqual(publishedAgain.revisionId, publishedA.revisionId)
      assert.equal(publishedAgain.contentSha256, publishedA.contentSha256)
      assert.equal(publishedAgain.assetsSha256, publishedA.assetsSha256)

      const pointer = await pool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(pointer.rows, [{ current_revision_id: publishedAgain.revisionId }])
      const stateBefore = await databaseState(pool)

      const staleResponse = await submitSession(baseUrl, sessionA)
      assertJsonError(staleResponse, 409, 'revision_stale')
      assert.deepEqual(await databaseState(pool), stateBefore)
      assert.equal((await tableCounts(pool)).shopper_submissions, 0)

      const oldSessionGet = await readShopperSessionRequest(baseUrl, sessionA.sessionId)
      assertJsonResponse(oldSessionGet, 200)
      assert.equal((oldSessionGet.body as ShopperSessionSnapshotResponse).revisionId, publishedA.revisionId)

      const freshSession = await openSession(baseUrl)
      assert.equal(freshSession.revisionId, publishedAgain.revisionId)
      const retry = await submitSession(baseUrl, freshSession)
      assertJsonResponse(retry, 201)
      const snapshot = retry.body as ShopperSubmissionSnapshot
      assertValidSnapshot(snapshot, freshSession)
      assert.equal(
        snapshot.contentSha256,
        expectedPrepared(variant, requestBodyForSession(freshSession)).contentSha256,
      )
      assert.equal((await tableCounts(pool)).shopper_submissions, 1)
      assert.deepEqual(errors, [])
    })
  },
)

test('publish-versus-submit pointer locking is deterministic in both directions', { skip }, async () => {
  await withRevisionEnvironment('sub-pointer-race', async ({ pool, baseUrl, errors }) => {
    const variant = variantA()
    const { published: publishedA } = await publishVariant(baseUrl, variant)
    const sessionA = await openSession(baseUrl)
    const { published: publishedB } = await publishVariant(baseUrl, variantB())
    assert.notEqual(publishedB.revisionId, publishedA.revisionId)

    const resetPointer = () =>
      pool.query(
        `UPDATE published_variants
              SET current_revision_id = $1, updated_at = now()
            WHERE shop_id = $2 AND variant_id = $3`,
        [publishedA.revisionId, SHOP_A, VARIANT_ID],
      )
    await resetPointer()
    const stateBefore = await databaseState(pool)

    // Publisher holds the pointer row lock uncommitted: submission blocks,
    // then observes the committed pointer B and fails 409 stale with no row.
    const publisherLock = await pool.connect()
    try {
      await publisherLock.query('BEGIN')
      await publisherLock.query(
        `UPDATE published_variants
              SET current_revision_id = $1
            WHERE shop_id = $2 AND variant_id = $3`,
        [publishedB.revisionId, SHOP_A, VARIANT_ID],
      )
      let settled = false
      const submitPromise = postSubmissionRequest(baseUrl, requestBodyForSession(sessionA), {
        path: submissionPathFor(sessionA),
      })
      submitPromise.then(
        () => {
          settled = true
        },
        () => {
          settled = true
        },
      )
      await waitForLockedQuery(
        pool,
        ['published_variants', 'FOR SHARE'],
        'submission to wait on pointer lock',
      )
      assert.equal(settled, false)
      await publisherLock.query('COMMIT')
      const response = await submitPromise
      assertJsonError(response, 409, 'revision_stale')
      assert.equal((await tableCounts(pool)).shopper_submissions, 0)
    } finally {
      await publisherLock.query('ROLLBACK').catch(() => undefined)
      publisherLock.release()
    }
    const pointerAfterA = await pool.query<{ current_revision_id: string }>(
      'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
      [SHOP_A, VARIANT_ID],
    )
    assert.deepEqual(pointerAfterA.rows, [{ current_revision_id: publishedB.revisionId }])

    await resetPointer()
    const stateBeforeShare = await databaseState(pool)

    // Submission acquires FOR SHARE on the pointer, then is held before commit
    // by an unrelated table lock. A publisher update must wait until release.
    const blocker = await pool.connect()
    let publisher: PoolClient | undefined
    try {
      await blocker.query('BEGIN')
      await blocker.query('LOCK TABLE revision_assets IN ACCESS EXCLUSIVE MODE')
      let submitSettled = false
      const submitPromise = postSubmissionRequest(baseUrl, requestBodyForSession(sessionA), {
        path: submissionPathFor(sessionA),
      })
      submitPromise.then(
        () => {
          submitSettled = true
        },
        () => {
          submitSettled = true
        },
      )
      await waitForLockedQuery(
        pool,
        ['revision_assets'],
        'submission to acquire pointer lock and wait on revision_assets',
      )
      assert.equal(submitSettled, false)

      publisher = await pool.connect()
      const publisherPid = (await publisher.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]
        .pid
      let updateSettled = false
      const updatePromise = publisher
        .query(
          `UPDATE published_variants
                SET current_revision_id = $1
              WHERE shop_id = $2 AND variant_id = $3`,
          [publishedB.revisionId, SHOP_A, VARIANT_ID],
        )
        .then(
          () => {
            updateSettled = true
            return 'updated' as const
          },
          (error: unknown) => {
            updateSettled = true
            throw error
          },
        )
      await waitFor(async () => {
        const result = await pool.query<{ count: number }>(
          `SELECT count(*)::int AS count
                 FROM pg_stat_activity
                WHERE pid = $1 AND wait_event_type = 'Lock' AND state = 'active'`,
          [publisherPid],
        )
        return result.rows[0].count > 0
      }, 'publisher pointer update to wait on submission FOR SHARE lock')
      assert.equal(updateSettled, false)

      await blocker.query('ROLLBACK')
      const submitResponse = await submitPromise
      assertJsonResponse(submitResponse, 201)
      const snapshot = submitResponse.body as ShopperSubmissionSnapshot
      assertValidSnapshot(snapshot, sessionA)
      assert.equal(snapshot.revisionId, publishedA.revisionId)
      assert.equal(await updatePromise, 'updated')

      const pointerAfterShare = await pool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(pointerAfterShare.rows, [{ current_revision_id: publishedB.revisionId }])
      assert.equal((await tableCounts(pool)).shopper_submissions, 1)
      const getResponse = await readSubmissionRequest(baseUrl, sessionA.sessionId, snapshot.submissionId)
      assertJsonResponse(getResponse, 200)
      assert.deepEqual(getResponse.body, snapshot)
      assert.notDeepEqual(stateBeforeShare, stateBefore)
      assert.deepEqual(errors, [])
    } finally {
      await blocker.query('ROLLBACK').catch(() => undefined)
      blocker.release()
      publisher?.release()
    }
  })
})

test('concurrent submissions and publication B preserve the linearizable invariant', { skip }, async () => {
  await withRevisionEnvironment('sub-concurrent', async ({ pool, baseUrl, errors }) => {
    await publishVariant(baseUrl, variantA())
    const session = await openSession(baseUrl)
    const reviewBResponse = await postReviewRequest(
      baseUrl,
      reviewRequestBody({ variant: variantB(), assets: [] }),
    )
    assert.equal(reviewBResponse.status, 201, reviewBResponse.text)
    const reviewB = reviewBResponse.body as RecordedReviewResponse

    const submitCount = 5
    const [publishResponse, ...submitResponses] = await Promise.all([
      postPublicationRequest(baseUrl, publicationRequestBody(variantB(), [], { reviewId: reviewB.reviewId })),
      ...Array.from({ length: submitCount }, () =>
        postSubmissionRequest(baseUrl, requestBodyForSession(session), {
          path: submissionPathFor(session),
        }),
      ),
    ])
    assertJsonResponse(publishResponse, 201)
    const publishedB = publishResponse.body as PublicationSummaryResponse

    const accepted: ShopperSubmissionSnapshot[] = []
    let staleCount = 0
    for (const response of submitResponses) {
      if (response.status === 201) {
        assertJsonResponse(response, 201)
        const snapshot = response.body as ShopperSubmissionSnapshot
        assertValidSnapshot(snapshot, session)
        assert.equal(snapshot.revisionId, session.revisionId)
        accepted.push(snapshot)
      } else {
        assertJsonError(response, 409, 'revision_stale')
        staleCount += 1
      }
    }
    assert.equal(accepted.length + staleCount, submitCount)
    const rows = await pool.query<{ id: string }>('SELECT id FROM shopper_submissions')
    assert.equal(rows.rows.length, accepted.length)
    assert.deepEqual(
      rows.rows.map((row) => row.id).sort(),
      accepted.map((snapshot) => snapshot.submissionId).sort(),
    )
    for (const snapshot of accepted) {
      const getResponse = await readSubmissionRequest(baseUrl, session.sessionId, snapshot.submissionId)
      assertJsonResponse(getResponse, 200)
      assert.deepEqual(getResponse.body, snapshot)
    }
    const pointer = await pool.query<{ current_revision_id: string }>(
      'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
      [SHOP_A, VARIANT_ID],
    )
    assert.deepEqual(pointer.rows, [{ current_revision_id: publishedB.revisionId }])
    assert.deepEqual(errors, [])
  })
})

test(
  'shopper submissions are append-only and direct cross-scope or invalid rows are rejected',
  { skip },
  async () => {
    await withRevisionEnvironment('sub-immutability', async ({ pool, baseUrl, errors }) => {
      await publishVariant(baseUrl, variantA())
      const session = await openSession(baseUrl)
      const response = await submitSession(baseUrl, session)
      assertJsonResponse(response, 201)
      const snapshot = response.body as ShopperSubmissionSnapshot
      const before = await submissionRow(pool, snapshot.submissionId)
      assert.ok(before)

      await expectPgError(
        pool,
        "UPDATE shopper_submissions SET name = 'CHANGED' WHERE id = $1",
        [snapshot.submissionId],
        '23001',
        undefined,
        /append-only/,
      )
      await expectPgError(
        pool,
        'DELETE FROM shopper_submissions WHERE id = $1',
        [snapshot.submissionId],
        '23001',
        undefined,
        /append-only/,
      )
      assert.deepEqual(await submissionRow(pool, snapshot.submissionId), before)

      const insert = `INSERT INTO shopper_submissions
        (shop_id, variant_id, session_id, revision_id, target_layer_id, name, finish_id,
         finish, content, content_sha256, preview, fit)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11::jsonb, $12::jsonb)`
      const baseValues: unknown[] = [
        snapshot.shopId,
        snapshot.variantId,
        snapshot.sessionId,
        snapshot.revisionId,
        snapshot.targetLayerId,
        snapshot.name,
        snapshot.finishId,
        JSON.stringify(snapshot.finish),
        JSON.stringify(snapshot.content),
        snapshot.contentSha256,
        JSON.stringify(snapshot.preview),
        JSON.stringify(snapshot.fit),
      ]
      const replace = (index: number, value: unknown): unknown[] => {
        const values = [...baseValues]
        values[index] = value
        return values
      }
      const scopeCases: Array<{ label: string; values: unknown[]; code: string; constraint: string }> = [
        {
          label: 'cross-shop row',
          values: replace(0, SHOP_B),
          code: '23503',
          constraint: 'shopper_submissions_session_fk',
        },
        {
          label: 'cross-variant row',
          values: replace(1, OTHER_VARIANT_ID),
          code: '23503',
          constraint: 'shopper_submissions_session_fk',
        },
        {
          label: 'cross-revision row',
          values: replace(3, fixtureRevisionId),
          code: '23503',
          constraint: 'shopper_submissions_session_fk',
        },
        {
          label: 'unknown session row',
          values: replace(2, fixtureSessionId),
          code: '23503',
          constraint: 'shopper_submissions_session_fk',
        },
        {
          label: 'blank name',
          values: replace(5, '   '),
          code: '23514',
          constraint: 'shopper_submissions_name_not_blank',
        },
        {
          label: 'uppercase hash',
          values: replace(9, snapshot.contentSha256.toUpperCase()),
          code: '23514',
          constraint: 'shopper_submissions_content_hash_format',
        },
        {
          label: 'finish id mismatch',
          values: replace(
            7,
            JSON.stringify({
              id: snapshot.finishId === 'satin' ? 'black' : 'satin',
              name: 'Mismatched finish',
            }),
          ),
          code: '23514',
          constraint: 'shopper_submissions_finish_object',
        },
        {
          label: 'content finish mismatch',
          values: replace(
            8,
            JSON.stringify({
              ...snapshot.content,
              finishId: snapshot.finishId === 'satin' ? 'black' : 'satin',
            }),
          ),
          code: '23514',
          constraint: 'shopper_submissions_content_object',
        },
        {
          label: 'fit valid false',
          values: replace(11, JSON.stringify({ ...snapshot.fit, valid: false })),
          code: '23514',
          constraint: 'shopper_submissions_fit_valid',
        },
      ]
      for (const testCase of scopeCases) {
        await expectPgError(pool, insert, testCase.values, testCase.code, testCase.constraint)
      }
      assert.equal((await tableCounts(pool)).shopper_submissions, 1)

      await resetTestTables(pool)
      assert.deepEqual(await tableCounts(pool), zeroCounts)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'pinned revision A and B font bytes stay independent across active bundle changes and restart',
  { skip },
  async () => {
    const schema = await createRevisionSchema('sub-pinned-fonts')
    let activePool: Pool | undefined = schema.createPool()
    let service: RevisionService | undefined
    try {
      const pool = activePool
      await runMigrations(pool)
      const baseBundle = await loadBundledFontBundle()
      const changedBundle = changedInterFontBundle(baseBundle)
      const baseInterLatin = expectedEffectiveAssets(variantA(), []).find(
        (asset) => asset.name === 'fonts/bundled/inter/latin.woff',
      )
      const changedInterLatin = expectedChangedInterFontAsset('latin')
      assert.ok(baseInterLatin)
      assert.notEqual(baseInterLatin.sha256, changedInterLatin.sha256)

      service = await openRevisionService(pool, { fontBundle: baseBundle })
      const variant = variantA()
      const { published: publishedA } = await publishVariant(service.url, variant)
      const sessionA = await openSession(service.url, SHOP_A, VARIANT_ID)
      const body = requestBodyForSession(sessionA)
      const expectedBase = expectedPrepared(variant, body)
      const submitA0 = await submitSession(service.url, sessionA)
      assertJsonResponse(submitA0, 201)
      const snapshotA0 = submitA0.body as ShopperSubmissionSnapshot
      assertValidSnapshot(snapshotA0, sessionA)
      assertSnapshotMatchesPrepared(snapshotA0, expectedBase)
      const baseCaptionPaths = snapshotA0.preview.layers.find((layer) => layer.layerId === 'caption')?.paths
      assert.ok(baseCaptionPaths && baseCaptionPaths.length > 0)

      await service.close()
      service = undefined
      service = await openRevisionService(pool, { fontBundle: changedBundle })
      const changedUrl = service.url
      const expectedChanged = expectedPrepared(variant, body, changedInterRevisionData(variant))
      assert.notDeepEqual(
        expectedBase.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
        expectedChanged.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
      )

      const oldSessionGet = await readShopperSessionRequest(changedUrl, sessionA.sessionId)
      assertJsonResponse(oldSessionGet, 200)
      const oldSessionPinned = oldSessionGet.body as ShopperSessionSnapshotResponse
      assert.equal(oldSessionPinned.revisionId, publishedA.revisionId)
      const pinnedBaseFont = oldSessionPinned.assets.find(
        (asset) => asset.name === 'fonts/bundled/inter/latin.woff',
      )
      assert.ok(pinnedBaseFont)
      assert.equal(pinnedBaseFont.sha256, baseInterLatin.sha256)
      assert.equal(pinnedBaseFont.contentBase64, baseInterLatin.contentBase64)

      const submitA1 = await submitSession(changedUrl, sessionA)
      assertJsonResponse(submitA1, 201)
      const snapshotA1 = submitA1.body as ShopperSubmissionSnapshot
      assertValidSnapshot(snapshotA1, sessionA)
      assertSnapshotMatchesPrepared(snapshotA1, expectedBase)
      assert.notEqual(snapshotA1.submissionId, snapshotA0.submissionId)
      assert.deepEqual(
        snapshotA1.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
        baseCaptionPaths,
      )
      assert.notDeepEqual(
        snapshotA1.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
        expectedChanged.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
      )

      const { published: publishedB } = await publishVariant(changedUrl, variant)
      assert.notEqual(publishedB.revisionId, publishedA.revisionId)
      assert.equal(publishedB.contentSha256, publishedA.contentSha256)
      assert.notEqual(publishedB.assetsSha256, publishedA.assetsSha256)
      const publishedBInter = publishedB.assets.find(
        (asset) => asset.name === 'fonts/bundled/inter/latin.woff',
      )
      assert.ok(publishedBInter)
      assert.equal(publishedBInter.sha256, changedInterLatin.sha256)

      const sessionB = await openSession(changedUrl, SHOP_A, VARIANT_ID)
      assert.equal(sessionB.revisionId, publishedB.revisionId)
      const sessionBAsset = sessionB.assets.find((asset) => asset.name === 'fonts/bundled/inter/latin.woff')
      assert.ok(sessionBAsset)
      assert.equal(sessionBAsset.sha256, changedInterLatin.sha256)
      assert.equal(sessionBAsset.contentBase64, changedInterLatin.contentBase64)

      const submitB = await submitSession(changedUrl, sessionB)
      assertJsonResponse(submitB, 201)
      const snapshotB = submitB.body as ShopperSubmissionSnapshot
      assertValidSnapshot(snapshotB, sessionB)
      assertSnapshotMatchesPrepared(snapshotB, expectedChanged)
      assert.equal(snapshotB.contentSha256, snapshotA0.contentSha256)
      assert.deepEqual(
        snapshotB.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
        expectedChanged.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
      )

      assert.deepEqual(service.errors, [])
      await service.close()
      service = undefined
      await closeDatabase(pool)
      activePool = undefined

      const reopenedPool = schema.createPool()
      activePool = reopenedPool
      const repeatedMigrations = await runMigrations(reopenedPool)
      assert.deepEqual(
        repeatedMigrations.map((result) => [result.version, result.applied]),
        [
          ['001', false],
          ['002', false],
          ['003', false],
        ],
      )
      const restartedService = await openRevisionService(reopenedPool, {
        fontBundle: baseBundle,
      })
      service = restartedService
      for (const snapshot of [snapshotA0, snapshotA1, snapshotB]) {
        const response = await readSubmissionRequest(
          restartedService.url,
          snapshot.sessionId,
          snapshot.submissionId,
        )
        assertJsonResponse(response, 200)
        assert.deepEqual(response.body, snapshot)
      }
      const restartedSessionA = await readShopperSessionRequest(restartedService.url, sessionA.sessionId)
      assertJsonResponse(restartedSessionA, 200)
      assert.equal(
        (restartedSessionA.body as ShopperSessionSnapshotResponse).assets.find(
          (asset) => asset.name === 'fonts/bundled/inter/latin.woff',
        )?.sha256,
        baseInterLatin.sha256,
      )
      const restartedSessionB = await readShopperSessionRequest(restartedService.url, sessionB.sessionId)
      assertJsonResponse(restartedSessionB, 200)
      assert.equal(
        (restartedSessionB.body as ShopperSessionSnapshotResponse).assets.find(
          (asset) => asset.name === 'fonts/bundled/inter/latin.woff',
        )?.sha256,
        changedInterLatin.sha256,
      )

      const submitBAfterRestart = await submitSession(restartedService.url, sessionB)
      assertJsonResponse(submitBAfterRestart, 201)
      const snapshotB2 = submitBAfterRestart.body as ShopperSubmissionSnapshot
      assertValidSnapshot(snapshotB2, sessionB)
      assertSnapshotMatchesPrepared(snapshotB2, expectedChanged)
      assert.notEqual(snapshotB2.submissionId, snapshotB.submissionId)
      assert.deepEqual(
        snapshotB2.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
        expectedChanged.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
      )
      assert.notDeepEqual(
        snapshotB2.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
        baseCaptionPaths,
      )
      const staleOldSession = await submitSession(restartedService.url, sessionA)
      assertJsonError(staleOldSession, 409, 'revision_stale')
      const rowCount = await reopenedPool.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM shopper_submissions',
      )
      assert.equal(rowCount.rows[0].count, 4)
      assert.deepEqual(restartedService.errors, [])
    } finally {
      if (service) await service.close().catch(() => undefined)
      if (activePool) await closeDatabase(activePool).catch(() => undefined)
      await schema.cleanup()
    }
  },
)

test(
  'internal database failures on submission create and read return safe 500 responses without logging secrets',
  { skip },
  async () => {
    await withRevisionEnvironment('sub-internal', async ({ pool, baseUrl, errors }) => {
      await publishVariant(baseUrl, variantA())
      const session = await openSession(baseUrl)
      await pool.query('DROP TABLE shopper_submissions CASCADE')
      const secretToken = 'SYNTH_DB_SECRET_TOKEN'
      const secretHeader = 'super-secret-db-header'
      const secretBodyName = 'SECRET56'
      const response = await postSubmissionRequest(
        baseUrl,
        requestBodyForSession(session, { name: secretBodyName }),
        {
          path: submissionPathFor(session),
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${secretToken}`,
            'x-secret': secretHeader,
          },
        },
      )
      assertJsonError(response, 500, 'internal_error')
      assert.equal(response.text, '{"error":"internal_error"}')
      assert.equal(errors.length, 1)
      assert.match(errors[0], /^Request failed: /)
      for (const secret of [secretToken, secretHeader, secretBodyName]) {
        assert.equal(errors[0].includes(secret), false)
        assert.equal(response.text.includes(secret), false)
      }

      const readResponse = await readSubmissionRequest(baseUrl, session.sessionId, fixtureSubmissionId, {
        headers: { authorization: `Bearer ${secretToken}`, 'x-secret': secretHeader },
      })
      assertJsonError(readResponse, 500, 'internal_error')
      assert.equal(readResponse.text, '{"error":"internal_error"}')
      assert.equal(errors.length, 2)
      assert.match(errors[1], /^Request failed: /)
      for (const secret of [secretToken, secretHeader, secretBodyName]) {
        assert.equal(errors[1].includes(secret), false)
        assert.equal(readResponse.text.includes(secret), false)
      }
    })
  },
)

test(
  'R1-01 omitted and empty caption.fonts pin all 8 offered families and shopper font switches use pinned bytes',
  { skip },
  async () => {
    await withRevisionEnvironment('sub-r1-offered-fonts', async ({ pool, baseUrl, errors }) => {
      const bundle = await loadBundledFontBundle()
      const omittedDraft = sampleMerchantDraft({ variantId: 'ring-offered-omitted' })
      delete (omittedDraft.startingLayers[0].caption as { fonts?: unknown }).fonts
      const omittedVariant = reviewedVariant({ draft: omittedDraft })
      const emptyDraft = sampleMerchantDraft({ variantId: 'ring-offered-empty' })
      emptyDraft.startingLayers[0].caption = { required: true, maxLength: 18, fonts: [] }
      const emptyVariant = reviewedVariant({ draft: emptyDraft })
      const explicitDraft = sampleMerchantDraft({ variantId: 'ring-offered-explicit' })
      explicitDraft.startingLayers[0].caption = {
        required: true,
        maxLength: 18,
        fonts: ['Inter', 'Oswald'],
      }
      const explicitVariant = reviewedVariant({ draft: explicitDraft })
      assert.equal(fontNames.length, 8)

      const scenarios = [
        {
          variantId: 'ring-offered-omitted',
          variant: omittedVariant,
          family: 'Oswald' as const,
        },
        {
          variantId: 'ring-offered-empty',
          variant: emptyVariant,
          family: 'Caveat' as const,
        },
      ]
      for (const scenario of scenarios) {
        const expectedAssets = expectedEffectiveAssets(scenario.variant, [])
        assert.equal(expectedAssets.length, 16)
        assert.equal(expectedAssets.filter((asset) => asset.mediaType === 'font/woff').length, 16)
        const { review, published } = await publishVariant(baseUrl, scenario.variant, [], {
          variantId: scenario.variantId,
        })
        assert.equal(review.assets.length, 16)
        assert.equal(published.assets.length, 16)
        assert.deepEqual(
          published.assets.map((asset) => asset.name),
          expectedAssets.map((asset) => asset.name),
        )
        assert.deepEqual(
          published.manifest,
          Object.fromEntries(
            sortByCodeUnits(expectedAssets, (asset) => asset.name).map((asset) => [asset.name, asset.sha256]),
          ),
        )
        assert.deepEqual(published.manifest, review.manifest)

        const session = await openSession(baseUrl, SHOP_A, scenario.variantId)
        assert.equal(session.revisionId, published.revisionId)
        assert.equal(session.assets.length, 16)
        for (const expected of expectedBundledFontAssets([scenario.family])) {
          const actual = session.assets.find((asset) => asset.name === expected.name)
          assert.ok(actual, expected.name)
          assert.equal(actual.sha256, expected.sha256)
          assert.equal(actual.mediaType, 'font/woff')
          assert.equal(actual.contentBase64, expected.contentBase64)
        }

        const body = requestBodyForSession(session, {
          name: 'ALPINE',
          finishId: 'satin',
          edits: [{ type: 'font', layerId: 'caption', font: scenario.family }],
        })
        const expected = expectedPrepared(scenario.variant, body)
        const response = await submitSession(
          baseUrl,
          session,
          {
            name: 'ALPINE',
            finishId: 'satin',
            edits: [{ type: 'font', layerId: 'caption', font: scenario.family }],
          },
          { variantId: scenario.variantId },
        )
        assertJsonResponse(response, 201)
        const snapshot = response.body as ShopperSubmissionSnapshot
        assertValidSnapshot(snapshot, {
          variantId: scenario.variantId,
          sessionId: session.sessionId,
          revisionId: session.revisionId,
        })
        assertSnapshotMatchesPrepared(snapshot, expected)
        const caption = snapshot.content.preset.startingLayers[0]?.layer as {
          font?: string
          text?: string
        }
        assert.equal(caption.font, scenario.family)
        assert.equal(caption.text, 'ALPINE')
        const expectedCaptionPaths = expected.preview.layers.find(
          (layer) => layer.layerId === 'caption',
        )?.paths
        assert.ok(expectedCaptionPaths && expectedCaptionPaths.length > 0)
        assert.deepEqual(
          snapshot.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
          expectedCaptionPaths,
        )
        const baseline = expectedPrepared(
          scenario.variant,
          requestBodyForSession(session, { name: 'ALPINE', finishId: 'satin', edits: [] }),
        )
        assert.notDeepEqual(
          snapshot.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
          baseline.preview.layers.find((layer) => layer.layerId === 'caption')?.paths,
        )
        const browser = browserValidateRequest(
          scenario.variant,
          parseShopperSubmissionRequest(body),
          bundle.fonts,
        )
        assert.equal(browser.valid, true, JSON.stringify(browser.blockers))
        assert.deepEqual(browser.blockers, [])

        const getResponse = await readSubmissionRequest(baseUrl, session.sessionId, snapshot.submissionId, {
          path: submissionReadPath(session.sessionId, snapshot.submissionId, SHOP_A, scenario.variantId),
        })
        assertJsonResponse(getResponse, 200)
        assert.deepEqual(getResponse.body, snapshot)
        assert.equal(snapshot.targetLayerId, 'caption')
      }

      const explicitAssets = expectedEffectiveAssets(explicitVariant, [])
      assert.equal(explicitAssets.length, 4)
      const { published: explicitPublished } = await publishVariant(baseUrl, explicitVariant, [], {
        variantId: 'ring-offered-explicit',
      })
      assert.equal(explicitPublished.assets.length, 4)
      assert.deepEqual(
        explicitPublished.assets.map((asset) => asset.name),
        explicitAssets.map((asset) => asset.name),
      )
      const explicitSession = await openSession(baseUrl, SHOP_A, 'ring-offered-explicit')
      assert.equal(explicitSession.assets.length, 4)
      const countsBeforeUnauthorized = await tableCounts(pool)
      const unauthorized = await submitSession(
        baseUrl,
        explicitSession,
        {
          name: 'ALPINE',
          finishId: 'satin',
          edits: [{ type: 'font', layerId: 'caption', font: 'Caveat' }],
        },
        { variantId: 'ring-offered-explicit' },
      )
      assertJsonResponse(unauthorized, 422)
      const unauthorizedPayload = unauthorized.body as {
        error: string
        blockers: Array<{ code: string; reason?: string; layerId?: string }>
      }
      assert.equal(unauthorizedPayload.error, 'submission_invalid')
      assert.ok(
        unauthorizedPayload.blockers.some(
          (blocker) =>
            blocker.code === 'edit-rejected' && blocker.reason === 'font' && blocker.layerId === 'caption',
        ),
        JSON.stringify(unauthorizedPayload.blockers),
      )
      assert.deepEqual(await tableCounts(pool), countsBeforeUnauthorized)

      const allowed = await submitSession(
        baseUrl,
        explicitSession,
        {
          name: 'ALPINE',
          finishId: 'satin',
          edits: [{ type: 'font', layerId: 'caption', font: 'Oswald' }],
        },
        { variantId: 'ring-offered-explicit' },
      )
      assertJsonResponse(allowed, 201)
      const allowedSnapshot = allowed.body as ShopperSubmissionSnapshot
      const allowedBody = requestBodyForSession(explicitSession, {
        name: 'ALPINE',
        finishId: 'satin',
        edits: [{ type: 'font', layerId: 'caption', font: 'Oswald' }],
      })
      assertSnapshotMatchesPrepared(allowedSnapshot, expectedPrepared(explicitVariant, allowedBody))
      assert.equal(
        (allowedSnapshot.content.preset.startingLayers[0]?.layer as { font?: string }).font,
        'Oswald',
      )
      assert.equal((await tableCounts(pool)).shopper_submissions, 3)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'R1-01 legacy Inter-only revision accepts unchanged Inter, fails closed on Oswald, then republish and fresh-session retry succeed across restart',
  { skip },
  async () => {
    const schema = await createRevisionSchema('sub-r1-legacy-fonts')
    let activePool: Pool | undefined = schema.createPool()
    let service: RevisionService | undefined
    try {
      const pool = activePool
      await runMigrations(pool)
      service = await openRevisionService(pool)
      const baseUrl = service.url
      const variantId = 'ring-legacy'
      const draft = sampleMerchantDraft({ variantId })
      draft.startingLayers[0].caption = { required: true, maxLength: 18, fonts: [] }
      const variant = reviewedVariant({ draft })
      const content = variantContent(variant)
      const interOnly = expectedBundledFontAssets(['Inter'])
      assert.equal(interOnly.length, 2)
      const seeded = await seedDirectPublication(pool, {
        variantId,
        content,
        assets: interOnly,
      })
      const legacyRevisionId = seeded.revisionId
      const legacySession = await openShopperSession(pool, { shopId: SHOP_A, variantId })
      const bodyFor = (
        session: { sessionId: string; revisionId: string },
        edits: Array<Record<string, unknown>> = [],
      ) =>
        submissionBody({
          sessionId: session.sessionId,
          revisionId: session.revisionId,
          targetLayerId: 'caption',
          name: 'ALPINE',
          finishId: 'satin',
          edits,
        })
      const pathFor = (session: { sessionId: string }) =>
        submissionCreatePath(session.sessionId, SHOP_A, variantId)
      const getRevision = (revisionId: string) =>
        sendHttp(baseUrl, revisionPath(revisionId, SHOP_A, variantId), {
          method: 'GET',
          headers: { authorization: `Bearer ${TOKEN_A}` },
        })
      const getSession = (sessionId: string) =>
        readShopperSessionRequest(baseUrl, sessionId, {
          path: shopperSessionPath(sessionId, SHOP_A, variantId),
        })
      const getSubmission = (sessionId: string, submissionId: string) =>
        readSubmissionRequest(baseUrl, sessionId, submissionId, {
          path: submissionReadPath(sessionId, submissionId, SHOP_A, variantId),
        })

      const unchangedBody = bodyFor(legacySession)
      const expectedUnchanged = expectedPrepared(
        variant,
        unchangedBody,
        pinnedRevisionDataFromAssets(content, interOnly),
      )
      const unchanged = await postSubmissionRequest(baseUrl, unchangedBody, {
        path: pathFor(legacySession),
      })
      assertJsonResponse(unchanged, 201)
      const legacySnapshot = unchanged.body as ShopperSubmissionSnapshot
      assertValidSnapshot(legacySnapshot, {
        variantId,
        sessionId: legacySession.sessionId,
        revisionId: legacyRevisionId,
      })
      assertSnapshotMatchesPrepared(legacySnapshot, expectedUnchanged)

      const oldRevisionGet = await getRevision(legacyRevisionId)
      assertJsonResponse(oldRevisionGet, 200)
      const oldRevisionBody = oldRevisionGet.body
      const oldSessionGet = await getSession(legacySession.sessionId)
      assertJsonResponse(oldSessionGet, 200)
      const oldSessionBody = oldSessionGet.body
      assert.equal((oldSessionBody as ShopperSessionSnapshotResponse).assets.length, 2)

      const oswaldBody = bodyFor(legacySession, [{ type: 'font', layerId: 'caption', font: 'Oswald' }])
      const stateBeforeOswald = await databaseState(pool)
      const missingFaces = await postSubmissionRequest(baseUrl, oswaldBody, {
        path: pathFor(legacySession),
      })
      assertJsonError(missingFaces, 409, 'revision_assets_invalid')
      assert.deepEqual(await databaseState(pool), stateBeforeOswald)
      assert.deepEqual((await getRevision(legacyRevisionId)).body, oldRevisionBody)
      assert.deepEqual((await getSession(legacySession.sessionId)).body, oldSessionBody)

      const { published } = await publishVariant(baseUrl, variant, [], { variantId })
      assert.notEqual(published.revisionId, legacyRevisionId)
      assert.equal(published.contentSha256, seeded.contentSha)
      assert.equal(published.assets.length, 16)
      const oswaldLatin = expectedBundledFontAssets(['Oswald']).find((asset) =>
        asset.name.endsWith('/latin.woff'),
      )
      assert.ok(oswaldLatin)
      assert.equal(published.manifest[oswaldLatin.name], oswaldLatin.sha256)
      const publishedOswaldAsset = published.assets.find((asset) => asset.name === oswaldLatin.name)
      assert.ok(publishedOswaldAsset)
      assert.equal(publishedOswaldAsset.sha256, oswaldLatin.sha256)
      assert.equal(publishedOswaldAsset.byteLength, oswaldLatin.byteLength)
      assert.equal(publishedOswaldAsset.mediaType, 'font/woff')

      const stateBeforeStale = await databaseState(pool)
      const staleResponse = await postSubmissionRequest(baseUrl, oswaldBody, {
        path: pathFor(legacySession),
      })
      assertJsonError(staleResponse, 409, 'revision_stale')
      assert.deepEqual(await databaseState(pool), stateBeforeStale)
      assert.deepEqual((await getRevision(legacyRevisionId)).body, oldRevisionBody)
      assert.deepEqual((await getSession(legacySession.sessionId)).body, oldSessionBody)
      const oldSubmissionGet = await getSubmission(legacySession.sessionId, legacySnapshot.submissionId)
      assertJsonResponse(oldSubmissionGet, 200)
      assert.deepEqual(oldSubmissionGet.body, legacySnapshot)

      const freshSession = await openSession(baseUrl, SHOP_A, variantId)
      assert.equal(freshSession.revisionId, published.revisionId)
      const freshOswald = freshSession.assets.find((asset) => asset.name === oswaldLatin.name)
      assert.ok(freshOswald)
      assert.equal(freshOswald.contentBase64, oswaldLatin.contentBase64)
      const freshOswaldBody = bodyFor(freshSession, [{ type: 'font', layerId: 'caption', font: 'Oswald' }])
      const expectedFresh = expectedPrepared(variant, freshOswaldBody)
      const freshResponse = await postSubmissionRequest(baseUrl, freshOswaldBody, {
        path: pathFor(freshSession),
      })
      assertJsonResponse(freshResponse, 201)
      const freshSnapshot = freshResponse.body as ShopperSubmissionSnapshot
      assertValidSnapshot(freshSnapshot, {
        variantId,
        sessionId: freshSession.sessionId,
        revisionId: published.revisionId,
      })
      assertSnapshotMatchesPrepared(freshSnapshot, expectedFresh)
      assert.equal(
        (freshSnapshot.content.preset.startingLayers[0]?.layer as { font?: string }).font,
        'Oswald',
      )
      const freshGet = await getSubmission(freshSession.sessionId, freshSnapshot.submissionId)
      assertJsonResponse(freshGet, 200)
      assert.deepEqual(freshGet.body, freshSnapshot)

      assert.deepEqual(service.errors, [])
      await service.close()
      service = undefined
      await closeDatabase(pool)
      activePool = undefined

      const reopenedPool = schema.createPool()
      activePool = reopenedPool
      await runMigrations(reopenedPool)
      const restartedService = await openRevisionService(reopenedPool)
      service = restartedService
      const restartedUrl = restartedService.url
      const restartedRevisionGet = await sendHttp(
        restartedUrl,
        revisionPath(legacyRevisionId, SHOP_A, variantId),
        { method: 'GET', headers: { authorization: `Bearer ${TOKEN_A}` } },
      )
      assertJsonResponse(restartedRevisionGet, 200)
      assert.deepEqual(restartedRevisionGet.body, oldRevisionBody)
      const restartedSessionGet = await readShopperSessionRequest(restartedUrl, legacySession.sessionId, {
        path: shopperSessionPath(legacySession.sessionId, SHOP_A, variantId),
      })
      assertJsonResponse(restartedSessionGet, 200)
      assert.deepEqual(restartedSessionGet.body, oldSessionBody)
      for (const [sessionId, snapshot] of [
        [legacySession.sessionId, legacySnapshot],
        [freshSession.sessionId, freshSnapshot],
      ] as const) {
        const response = await readSubmissionRequest(restartedUrl, sessionId, snapshot.submissionId, {
          path: submissionReadPath(sessionId, snapshot.submissionId, SHOP_A, variantId),
        })
        assertJsonResponse(response, 200)
        assert.deepEqual(response.body, snapshot)
      }
      const resubmitted = await postSubmissionRequest(restartedUrl, freshOswaldBody, {
        path: pathFor(freshSession),
      })
      assertJsonResponse(resubmitted, 201)
      const resubmittedSnapshot = resubmitted.body as ShopperSubmissionSnapshot
      assertValidSnapshot(resubmittedSnapshot, {
        variantId,
        sessionId: freshSession.sessionId,
        revisionId: published.revisionId,
      })
      assertSnapshotMatchesPrepared(resubmittedSnapshot, expectedFresh)
      const staleAfterRestart = await postSubmissionRequest(restartedUrl, oswaldBody, {
        path: pathFor(legacySession),
      })
      assertJsonError(staleAfterRestart, 409, 'revision_stale')
      const rowCount = await reopenedPool.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM shopper_submissions',
      )
      assert.equal(rowCount.rows[0].count, 3)
      assert.deepEqual(restartedService.errors, [])
    } finally {
      if (service) await service.close().catch(() => undefined)
      if (activePool) await closeDatabase(activePool).catch(() => undefined)
      await schema.cleanup()
    }
  },
)

test(
  'R1-02 whitespace and 300-character caption ids without layerOrder publish, submit, edit and persist exactly',
  { skip },
  async () => {
    await withRevisionEnvironment('sub-r1-layer-ids', async ({ pool, baseUrl, errors }) => {
      const ids = ['   ', 'x'.repeat(300)]
      for (const [index, layerId] of ids.entries()) {
        const variantId = `ring-layer-${index}`
        const draft = sampleMerchantDraft({ variantId })
        draft.startingLayers[0].layer.id = layerId
        assert.equal(draft.layerOrder, undefined)
        const variant = reviewedVariant({ draft })
        const { published } = await publishVariant(baseUrl, variant, [], { variantId })
        const session = await openSession(baseUrl, SHOP_A, variantId)
        assert.equal(session.revisionId, published.revisionId)
        const body = requestBodyForSession(session, {
          targetLayerId: layerId,
          name: 'ALPINE',
          finishId: 'satin',
          edits: [{ type: 'move', layerId, x: 1, y: -84 }],
        })
        const expected = expectedPrepared(variant, body)
        const response = await postSubmissionRequest(baseUrl, body, {
          path: submissionCreatePath(session.sessionId, SHOP_A, variantId),
        })
        assertJsonResponse(response, 201)
        const snapshot = response.body as ShopperSubmissionSnapshot
        assertValidSnapshot(snapshot, {
          variantId,
          sessionId: session.sessionId,
          revisionId: session.revisionId,
        })
        assertSnapshotMatchesPrepared(snapshot, expected)
        assert.equal(snapshot.targetLayerId, layerId)
        assert.equal(snapshot.preview.targetLayerId, layerId)
        const caption = snapshot.content.preset.startingLayers[0]?.layer as {
          id: string
          x?: number
          y?: number
        }
        assert.equal(caption.id, layerId)
        assert.equal(caption.x, 1)
        assert.equal(caption.y, -84)
        const row = await submissionRow(pool, snapshot.submissionId)
        assert.ok(row)
        assert.equal(row.target_layer_id, layerId)
        assert.equal(row.name, 'ALPINE')
        const getResponse = await readSubmissionRequest(baseUrl, session.sessionId, snapshot.submissionId, {
          path: submissionReadPath(session.sessionId, snapshot.submissionId, SHOP_A, variantId),
        })
        assertJsonResponse(getResponse, 200)
        assert.deepEqual(getResponse.body, snapshot)
      }
      assert.equal((await tableCounts(pool)).shopper_submissions, 2)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'R1-03 far-over-limit name and wording edit return 422 with over-limit/edit-rejected blockers and no writes',
  { skip },
  async () => {
    await withRevisionEnvironment('sub-r1-wording-limit', async ({ pool, baseUrl, errors }) => {
      await publishVariant(baseUrl, variantA())
      const session = await openSession(baseUrl)
      const stateBefore = await databaseState(pool)
      const countsBefore = await tableCounts(pool)
      const huge = 'a'.repeat(1024 * 1024 + 1)

      const hugeName = await submitSession(baseUrl, session, { name: huge })
      assertJsonResponse(hugeName, 422)
      const hugeNamePayload = hugeName.body as {
        error: string
        blockers: Array<{ code: string; layerId?: string }>
        fit: { valid?: boolean }
      }
      assert.equal(hugeNamePayload.error, 'submission_invalid')
      assert.ok(
        hugeNamePayload.blockers.some(
          (blocker) => blocker.code === 'over-limit' && blocker.layerId === 'caption',
        ),
        JSON.stringify(hugeNamePayload.blockers),
      )
      assert.equal(hugeNamePayload.fit.valid, false)
      assert.deepEqual(await databaseState(pool), stateBefore)
      assert.deepEqual(await tableCounts(pool), countsBefore)

      const hugeEdit = await submitSession(baseUrl, session, {
        edits: [{ type: 'wording', layerId: 'caption', text: huge }],
      })
      assertJsonResponse(hugeEdit, 422)
      const hugeEditPayload = hugeEdit.body as {
        error: string
        blockers: Array<{ code: string; editIndex?: number; reason?: string; layerId?: string }>
        fit: { valid?: boolean }
      }
      assert.equal(hugeEditPayload.error, 'submission_invalid')
      assert.ok(
        hugeEditPayload.blockers.some(
          (blocker) =>
            blocker.code === 'edit-rejected' &&
            blocker.editIndex === 0 &&
            blocker.reason === 'invalid-value' &&
            blocker.layerId === 'caption',
        ),
        JSON.stringify(hugeEditPayload.blockers),
      )
      assert.equal(hugeEditPayload.fit.valid, false)
      assert.deepEqual(await databaseState(pool), stateBefore)
      assert.deepEqual(await tableCounts(pool), countsBefore)
      assert.equal((await tableCounts(pool)).shopper_submissions, 0)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'R1-05 malformed UTF-8 never persists replacement glyphs while legitimate U+FFFD bytes round-trip',
  { skip },
  async () => {
    await withRevisionEnvironment('sub-r1-utf8', async ({ pool, baseUrl, errors }) => {
      await publishVariant(baseUrl, variantA())
      const session = await openSession(baseUrl)
      const stateBefore = await databaseState(pool)
      const secretToken = 'SYNTH_UTF8_DB_SECRET'
      const malformed = Buffer.concat([
        Buffer.from(
          `{"sessionId":"${session.sessionId}","revisionId":"${session.revisionId}","targetLayerId":"caption","name":"Caf`,
        ),
        Buffer.from([0xff, 0xfe]),
        Buffer.from(' 56","finishId":"satin","edits":[]}'),
      ])
      const malformedResponse = await sendHttp(baseUrl, submissionPathFor(session), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${secretToken}`,
        },
        body: malformed,
      })
      assertJsonError(malformedResponse, 400, 'invalid_json')
      assert.equal(malformedResponse.text.includes('\uFFFD'), false)
      assert.equal(malformedResponse.text.includes(secretToken), false)
      assert.deepEqual(await databaseState(pool), stateBefore)

      const variantId = 'ring-fffd'
      const draft = sampleMerchantDraft({ variantId })
      const fffdLayer = draft.startingLayers[0]?.layer
      assert.ok(fffdLayer && fffdLayer.type === 'text')
      fffdLayer.font = 'Roboto Slab'
      const variant = reviewedVariant({ draft })
      const { published } = await publishVariant(baseUrl, variant, [], { variantId })
      const fffdSession = await openSession(baseUrl, SHOP_A, variantId)
      assert.equal(fffdSession.revisionId, published.revisionId)
      const replacementName = 'A\uFFFD 56'
      const rawBody = Buffer.concat([
        Buffer.from(
          `{"sessionId":"${fffdSession.sessionId}","revisionId":"${fffdSession.revisionId}","targetLayerId":"caption","name":"A`,
        ),
        Buffer.from([0xef, 0xbf, 0xbd]),
        Buffer.from(' 56","finishId":"satin","edits":[]}'),
      ])
      const expectedBody = {
        sessionId: fffdSession.sessionId,
        revisionId: fffdSession.revisionId,
        targetLayerId: 'caption',
        name: replacementName,
        finishId: 'satin',
        edits: [],
      }
      const response = await sendHttp(
        baseUrl,
        submissionCreatePath(fffdSession.sessionId, SHOP_A, variantId),
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: rawBody,
        },
      )
      assertJsonResponse(response, 201)
      const snapshot = response.body as ShopperSubmissionSnapshot
      assertValidSnapshot(snapshot, {
        variantId,
        sessionId: fffdSession.sessionId,
        revisionId: fffdSession.revisionId,
      })
      assertSnapshotMatchesPrepared(snapshot, expectedPrepared(variant, expectedBody))
      assert.equal(snapshot.name, replacementName)
      assert.equal(snapshot.preview.name, replacementName)
      assert.equal(
        (snapshot.content.preset.startingLayers[0]?.layer as { text?: string }).text,
        replacementName,
      )
      const row = await submissionRow(pool, snapshot.submissionId)
      assert.ok(row)
      assert.equal(row.name, replacementName)
      const getResponse = await readSubmissionRequest(baseUrl, fffdSession.sessionId, snapshot.submissionId, {
        path: submissionReadPath(fffdSession.sessionId, snapshot.submissionId, SHOP_A, variantId),
      })
      assertJsonResponse(getResponse, 200)
      assert.deepEqual(getResponse.body, snapshot)
      assert.deepEqual(errors, [])
    })
  },
)
