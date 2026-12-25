import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pool } from 'pg'
import { closeDatabase } from '../../server/db.ts'
import { runMigrations } from '../../server/migrate.ts'
import {
  openShopperSession,
  readShopperSession,
  ShopperSessionError,
  type ShopperSession,
} from '../../server/sessions.ts'
import { assetsDigest, contentDigest, integrationSkipReason } from './helpers.ts'
import {
  OTHER_VARIANT_ID,
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  TOKEN_B,
  VARIANT_ID,
  expectedVariantContent,
  reviewPath,
  reviewRequestBody,
  reviewedVariant,
  sampleMerchantDraft,
  type HttpResponse,
  type TestAsset,
} from './review-fixtures.ts'
import {
  createRevisionSchema,
  expectedContentA,
  expectedContentB,
  openRevisionService,
  postPublicationRequest,
  postReviewRequest,
  publicationPath,
  publicationRequestBody,
  variantA,
  variantB,
  withRevisionEnvironment,
  type PublicationSummaryResponse,
  type RecordedReviewResponse,
  type RevisionService,
} from './revision-fixtures.ts'
import {
  expectedShopperSessionSnapshot,
  openShopperSessionRequest,
  readShopperSessionRequest,
  sessionAssetsA,
  sessionAssetsB,
  sessionFontV1,
  sessionFontV2,
  shopperSessionPath,
  shopperSessionSnapshotKeys,
  shopperSessionsPath,
  type ShopperSessionSnapshotResponse,
} from './session-fixtures.ts'
import { expectedEffectiveAssets, expectedEffectiveManifest } from './font-fixtures.ts'

const skip = integrationSkipReason()
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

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
}

type ShopperSessionRow = {
  id: string
  shop_id: string
  variant_id: string
  revision_id: string
  created_at: Date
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
    (SELECT count(*)::int FROM shopper_sessions) AS shopper_sessions`)
  return result.rows[0]
}

async function sessionRows(pool: Pool): Promise<ShopperSessionRow[]> {
  return (
    await pool.query<ShopperSessionRow>(
      `SELECT id, shop_id, variant_id, revision_id, created_at
         FROM shopper_sessions
        ORDER BY id`,
    )
  ).rows
}

function assertSessionSnapshot(
  actual: ShopperSessionSnapshotResponse,
  expected: ShopperSessionSnapshotResponse,
  label: string,
): void {
  assert.deepEqual(actual, expected, label)
  assert.deepEqual(Object.keys(actual).sort(), [...shopperSessionSnapshotKeys].sort(), label)
  assert.match(actual.sessionId, uuidPattern, label)
  assert.equal(new Date(actual.createdAt).toISOString(), actual.createdAt, label)
  for (const merchantField of ['reviewId', 'publishedBy', 'publishedAt', 'reviewer', 'note']) {
    assert.equal(Object.hasOwn(actual, merchantField), false, `${label} exposes ${merchantField}`)
  }
  assert.deepEqual(
    actual.assets.map((asset) => asset.name),
    Object.keys(actual.manifest),
    label,
  )
  assert.deepEqual(
    actual.manifest,
    Object.fromEntries(actual.assets.map((asset) => [asset.name, asset.sha256])),
    label,
  )
}

function assertSnapshotAssets(snapshot: ShopperSessionSnapshotResponse, assets: TestAsset[]): void {
  assert.deepEqual(
    snapshot.assets.map((asset) => asset.name),
    [...assets].map((asset) => asset.name).sort(),
  )
  for (const asset of snapshot.assets) {
    const expected = assets.find((candidate) => candidate.name === asset.name)
    assert.ok(expected, `Missing fixture asset ${asset.name}`)
    assert.equal(asset.sha256, expected.sha256)
    assert.equal(asset.byteLength, expected.byteLength)
    assert.equal(asset.mediaType, expected.mediaType)
    assert.equal(asset.contentBase64, expected.contentBase64)
    assert.ok(Buffer.from(asset.contentBase64, 'base64').equals(expected.bytes))
  }
}

function expectedSnapshotFor(
  summary: PublicationSummaryResponse,
  content: Record<string, unknown>,
  assets: TestAsset[],
  snapshot: ShopperSessionSnapshotResponse,
): ShopperSessionSnapshotResponse {
  return expectedShopperSessionSnapshot({
    summary,
    content,
    assets,
    sessionId: snapshot.sessionId,
    createdAt: snapshot.createdAt,
  })
}

async function expectPgError(
  pool: Pool,
  sql: string,
  params: unknown[],
  code: string,
  message?: RegExp,
  constraint?: string,
): Promise<void> {
  try {
    await pool.query(sql, params)
  } catch (error) {
    assert.ok(error instanceof Error)
    const pgError = error as Error & { code?: string; constraint?: string }
    assert.equal(pgError.code, code)
    if (message) assert.match(pgError.message, message)
    if (constraint) assert.equal(pgError.constraint, constraint)
    return
  }
  assert.fail(`Expected PostgreSQL error ${code} for ${sql}`)
}

async function publishVariant(
  baseUrl: string,
  variant: ReturnType<typeof variantA>,
  assets: TestAsset[],
  options: { token?: string; reviewPath?: string; publicationPath?: string } = {},
): Promise<PublicationSummaryResponse> {
  const reviewOptions: { token?: string; path?: string } = {}
  if (options.token !== undefined) reviewOptions.token = options.token
  if (options.reviewPath !== undefined) reviewOptions.path = options.reviewPath
  const reviewResponse = await postReviewRequest(
    baseUrl,
    reviewRequestBody({ variant, assets }),
    reviewOptions,
  )
  assert.equal(reviewResponse.status, 201, reviewResponse.text)
  const recorded = reviewResponse.body as RecordedReviewResponse
  const publishOptions: { token?: string; path?: string } = {}
  if (options.token !== undefined) publishOptions.token = options.token
  if (options.publicationPath !== undefined) publishOptions.path = options.publicationPath
  const publishResponse = await postPublicationRequest(
    baseUrl,
    publicationRequestBody(variant, assets, { reviewId: recorded.reviewId }),
    publishOptions,
  )
  assert.equal(publishResponse.status, 201, publishResponse.text)
  return publishResponse.body as PublicationSummaryResponse
}

test(
  'publishes A/B and pins anonymous shopper sessions to their exact revision across restart',
  { skip },
  async () => {
    const schema = await createRevisionSchema('shopper-flow')
    let activePool: Pool | undefined = schema.createPool()
    let service: RevisionService | undefined
    try {
      const pool = activePool
      await runMigrations(pool)
      service = await openRevisionService(pool)
      const firstBaseUrl = service.url

      const assetsA = sessionAssetsA()
      const assetsB = sessionAssetsB()
      const variantAFixture = variantA()
      const variantBFixture = variantB()
      const effectiveAssetsA = expectedEffectiveAssets(variantAFixture, assetsA)
      const effectiveAssetsB = expectedEffectiveAssets(variantBFixture, assetsB)
      const contentA = expectedContentA()
      const contentB = expectedContentB()
      assert.notEqual(sessionFontV1().sha256, sessionFontV2().sha256)

      const reviewAResponse = await postReviewRequest(
        firstBaseUrl,
        reviewRequestBody({ variant: variantAFixture, assets: assetsA, note: 'Reviewed A' }),
      )
      assert.equal(reviewAResponse.status, 201, reviewAResponse.text)
      const reviewA = reviewAResponse.body as RecordedReviewResponse
      assert.equal(reviewA.contentSha256, contentDigest(contentA))
      assert.equal(reviewA.assetsSha256, assetsDigest(expectedEffectiveManifest(variantAFixture, assetsA)))

      const publishAResponse = await postPublicationRequest(
        firstBaseUrl,
        publicationRequestBody(variantAFixture, assetsA, { reviewId: reviewA.reviewId }),
      )
      assert.equal(publishAResponse.status, 201, publishAResponse.text)
      const publishedA = publishAResponse.body as PublicationSummaryResponse
      const countsAfterPublishA = await tableCounts(pool)

      const openAResponse = await openShopperSessionRequest(firstBaseUrl)
      assertJsonResponse(openAResponse, 201)
      const snapshotA = openAResponse.body as ShopperSessionSnapshotResponse
      assertSessionSnapshot(
        snapshotA,
        expectedSnapshotFor(publishedA, contentA, effectiveAssetsA, snapshotA),
        'open A session',
      )
      assert.equal(snapshotA.revisionId, publishedA.revisionId)
      assert.equal(snapshotA.contentSha256, publishedA.contentSha256)
      assert.equal(snapshotA.assetsSha256, publishedA.assetsSha256)
      assert.deepEqual(
        snapshotA.assets.map((asset) => asset.name),
        effectiveAssetsA.map((asset) => asset.name).sort(),
      )
      assertSnapshotAssets(snapshotA, effectiveAssetsA)
      const countsAfterOpenA = await tableCounts(pool)
      assert.deepEqual(countsAfterOpenA, {
        ...countsAfterPublishA,
        shopper_sessions: countsAfterPublishA.shopper_sessions + 1,
      })

      const reviewBResponse = await postReviewRequest(
        firstBaseUrl,
        reviewRequestBody({ variant: variantBFixture, assets: assetsB, note: 'Reviewed B' }),
      )
      assert.equal(reviewBResponse.status, 201, reviewBResponse.text)
      const reviewB = reviewBResponse.body as RecordedReviewResponse
      assert.equal(reviewB.contentSha256, contentDigest(contentB))
      assert.equal(reviewB.assetsSha256, assetsDigest(expectedEffectiveManifest(variantBFixture, assetsB)))
      const publishBResponse = await postPublicationRequest(
        firstBaseUrl,
        publicationRequestBody(variantBFixture, assetsB),
      )
      assert.equal(publishBResponse.status, 201, publishBResponse.text)
      const publishedB = publishBResponse.body as PublicationSummaryResponse
      assert.equal(publishedB.reviewId, reviewB.reviewId)
      assert.notEqual(publishedB.revisionId, publishedA.revisionId)
      const countsAfterPublishB = await tableCounts(pool)

      const openBResponse = await openShopperSessionRequest(firstBaseUrl, {
        headers: {
          authorization: 'Bearer ignored-shopper-token',
          'content-type': 'application/json',
        },
        body: '{}',
      })
      assertJsonResponse(openBResponse, 201)
      const snapshotB = openBResponse.body as ShopperSessionSnapshotResponse
      assertSessionSnapshot(
        snapshotB,
        expectedSnapshotFor(publishedB, contentB, effectiveAssetsB, snapshotB),
        'open B session',
      )
      assert.notEqual(snapshotB.sessionId, snapshotA.sessionId)
      assert.equal(snapshotB.revisionId, publishedB.revisionId)
      assertSnapshotAssets(snapshotB, effectiveAssetsB)
      const fontA = snapshotA.assets.find((asset) => asset.name === 'fonts/Inter.woff')
      const fontB = snapshotB.assets.find((asset) => asset.name === 'fonts/Inter.woff')
      assert.ok(fontA && fontB)
      assert.notEqual(fontA.contentBase64, fontB.contentBase64)
      assert.notEqual(snapshotA.content.finishId, snapshotB.content.finishId)
      const countsAfterOpenB = await tableCounts(pool)
      assert.deepEqual(countsAfterOpenB, {
        ...countsAfterPublishB,
        shopper_sessions: countsAfterPublishB.shopper_sessions + 1,
      })
      assert.equal(countsAfterOpenB.shopper_sessions, 2)

      const rows = await sessionRows(pool)
      assert.equal(rows.length, 2)
      const rowById = new Map(rows.map((row) => [row.id, row]))
      const rowA = rowById.get(snapshotA.sessionId)
      const rowB = rowById.get(snapshotB.sessionId)
      assert.ok(rowA && rowB)
      assert.equal(rowA.shop_id, SHOP_A)
      assert.equal(rowA.variant_id, VARIANT_ID)
      assert.equal(rowA.revision_id, publishedA.revisionId)
      assert.equal(rowA.created_at.toISOString(), snapshotA.createdAt)
      assert.equal(rowB.shop_id, SHOP_A)
      assert.equal(rowB.variant_id, VARIANT_ID)
      assert.equal(rowB.revision_id, publishedB.revisionId)
      assert.equal(rowB.created_at.toISOString(), snapshotB.createdAt)

      const getAWithAuth = await readShopperSessionRequest(firstBaseUrl, snapshotA.sessionId, {
        headers: { authorization: ['Bearer ignored-a', 'Bearer ignored-b'] },
      })
      assertJsonResponse(getAWithAuth, 200)
      assertSessionSnapshot(getAWithAuth.body as ShopperSessionSnapshotResponse, snapshotA, 'GET A after B')
      const getBResponse = await readShopperSessionRequest(firstBaseUrl, snapshotB.sessionId)
      assertJsonResponse(getBResponse, 200)
      assertSessionSnapshot(getBResponse.body as ShopperSessionSnapshotResponse, snapshotB, 'GET B')

      assert.deepEqual(
        await readShopperSession(pool, {
          shopId: SHOP_A,
          variantId: VARIANT_ID,
          sessionId: snapshotA.sessionId,
        }),
        snapshotA,
      )
      assert.deepEqual(
        await readShopperSession(pool, {
          shopId: SHOP_A,
          variantId: VARIANT_ID,
          sessionId: snapshotB.sessionId,
        }),
        snapshotB,
      )
      assert.equal(
        await readShopperSession(pool, {
          shopId: SHOP_A,
          variantId: OTHER_VARIANT_ID,
          sessionId: snapshotA.sessionId,
        }),
        undefined,
      )
      assert.equal(
        await readShopperSession(pool, {
          shopId: SHOP_B,
          variantId: VARIANT_ID,
          sessionId: snapshotA.sessionId,
        }),
        undefined,
      )
      assert.equal(
        await readShopperSession(pool, {
          shopId: SHOP_A,
          variantId: VARIANT_ID,
          sessionId: '00000000-0000-0000-0000-000000000000',
        }),
        undefined,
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

      const getARestarted = await readShopperSessionRequest(restartedService.url, snapshotA.sessionId)
      assertJsonResponse(getARestarted, 200)
      assert.deepEqual(getARestarted.body, snapshotA)
      const getBRestarted = await readShopperSessionRequest(restartedService.url, snapshotB.sessionId)
      assertJsonResponse(getBRestarted, 200)
      assert.deepEqual(getBRestarted.body, snapshotB)
      assert.deepEqual(
        await readShopperSession(reopenedPool, {
          shopId: SHOP_A,
          variantId: VARIANT_ID,
          sessionId: snapshotA.sessionId,
        }),
        snapshotA,
      )
      assert.deepEqual(
        await readShopperSession(reopenedPool, {
          shopId: SHOP_A,
          variantId: VARIANT_ID,
          sessionId: snapshotB.sessionId,
        }),
        snapshotB,
      )

      const helperSession: ShopperSession = await openShopperSession(reopenedPool, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
      })
      assert.match(helperSession.sessionId, uuidPattern)
      assert.equal(helperSession.shopId, SHOP_A)
      assert.equal(helperSession.variantId, VARIANT_ID)
      assert.equal(helperSession.revisionId, publishedB.revisionId)
      assert.equal(new Date(helperSession.createdAt).toISOString(), helperSession.createdAt)
      const helperSnapshot = await readShopperSession(reopenedPool, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
        sessionId: helperSession.sessionId,
      })
      const expectedHelperSnapshot = expectedShopperSessionSnapshot({
        summary: publishedB,
        content: contentB,
        assets: effectiveAssetsB,
        sessionId: helperSession.sessionId,
        createdAt: helperSession.createdAt,
      })
      assert.ok(helperSnapshot)
      assertSessionSnapshot(helperSnapshot, expectedHelperSnapshot, 'helper open B session')
      const getHelperResponse = await readShopperSessionRequest(restartedService.url, helperSession.sessionId)
      assertJsonResponse(getHelperResponse, 200)
      assert.deepEqual(getHelperResponse.body, expectedHelperSnapshot)

      const finalRows = await sessionRows(reopenedPool)
      assert.equal(finalRows.length, 3)
      const helperRow = finalRows.find((row) => row.id === helperSession.sessionId)
      assert.ok(helperRow)
      assert.equal(helperRow.shop_id, SHOP_A)
      assert.equal(helperRow.variant_id, VARIANT_ID)
      assert.equal(helperRow.revision_id, publishedB.revisionId)
      assert.equal(helperRow.created_at.toISOString(), helperSession.createdAt)
      assert.deepEqual(
        {
          ...(await tableCounts(reopenedPool)),
          shopper_sessions: countsAfterOpenB.shopper_sessions,
        },
        countsAfterOpenB,
      )
      assert.deepEqual(restartedService.errors, [])
    } finally {
      if (service) await service.close().catch(() => undefined)
      if (activePool) await closeDatabase(activePool).catch(() => undefined)
      await schema.cleanup()
    }
  },
)

test(
  'rejects unpublished session opens and isolates reads and database pinning by shop and variant',
  { skip },
  async () => {
    await withRevisionEnvironment('shopper-scope', async ({ pool, baseUrl, errors }) => {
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
      }
      assert.deepEqual(await tableCounts(pool), zeroCounts)

      const unpublished = await openShopperSessionRequest(baseUrl)
      assertJsonError(unpublished, 404, 'variant_not_published')
      assert.deepEqual(await tableCounts(pool), zeroCounts)
      await assert.rejects(
        () => openShopperSession(pool, { shopId: SHOP_A, variantId: VARIANT_ID }),
        (error: unknown) => {
          assert.ok(error instanceof ShopperSessionError)
          assert.equal(error.statusCode, 404)
          assert.equal(error.code, 'variant_not_published')
          assert.deepEqual(error.responseBody, { error: 'variant_not_published' })
          return true
        },
      )
      assert.deepEqual(await tableCounts(pool), zeroCounts)

      const assetsA = sessionAssetsA()
      const reviewedA = variantA()
      const effectiveAssetsA = expectedEffectiveAssets(reviewedA, assetsA)
      const publishedA = await publishVariant(baseUrl, reviewedA, assetsA)
      const snapshotAResponse = await openShopperSessionRequest(baseUrl)
      assertJsonResponse(snapshotAResponse, 201)
      const snapshotA = snapshotAResponse.body as ShopperSessionSnapshotResponse
      const expectedA = expectedSnapshotFor(publishedA, expectedContentA(), effectiveAssetsA, snapshotA)
      assertSessionSnapshot(snapshotA, expectedA, 'shop A variant A session')
      assert.equal((await tableCounts(pool)).shopper_sessions, 1)

      const rowsBeforeInvalidOpen = await sessionRows(pool)
      const countsBeforeInvalidOpen = await tableCounts(pool)
      for (const body of [
        JSON.stringify({ revisionId: snapshotA.revisionId }),
        JSON.stringify({ shopId: SHOP_A }),
        JSON.stringify({ variantId: VARIANT_ID }),
        JSON.stringify({ revisionId: snapshotA.revisionId, extra: true }),
      ]) {
        const response = await openShopperSessionRequest(baseUrl, {
          headers: { 'content-type': 'application/json' },
          body,
        })
        assertJsonResponse(response, 400)
        const payload = response.body as { error: string; issues: unknown[] }
        assert.equal(payload.error, 'invalid_request')
        assert.ok(Array.isArray(payload.issues) && payload.issues.length > 0)
      }
      assert.deepEqual(await sessionRows(pool), rowsBeforeInvalidOpen)
      assert.deepEqual(await tableCounts(pool), countsBeforeInvalidOpen)

      const countsBeforeUnpublishedOther = await tableCounts(pool)
      const unpublishedOther = await openShopperSessionRequest(baseUrl, {
        path: shopperSessionsPath(SHOP_A, OTHER_VARIANT_ID),
      })
      assertJsonError(unpublishedOther, 404, 'variant_not_published')
      assert.deepEqual(await tableCounts(pool), countsBeforeUnpublishedOther)

      const otherDraft = sampleMerchantDraft({ variantId: OTHER_VARIANT_ID })
      const otherVariant = reviewedVariant({ draft: otherDraft })
      const expectedOtherContent = expectedVariantContent({ draft: otherDraft })
      const publishedOther = await publishVariant(baseUrl, otherVariant, assetsA, {
        reviewPath: reviewPath(SHOP_A, OTHER_VARIANT_ID),
        publicationPath: publicationPath(SHOP_A, OTHER_VARIANT_ID),
      })
      const openOtherResponse = await openShopperSessionRequest(baseUrl, {
        path: shopperSessionsPath(SHOP_A, OTHER_VARIANT_ID),
      })
      assertJsonResponse(openOtherResponse, 201)
      const snapshotOther = openOtherResponse.body as ShopperSessionSnapshotResponse
      const effectiveAssetsOther = expectedEffectiveAssets(otherVariant, assetsA)
      assertSessionSnapshot(
        snapshotOther,
        expectedSnapshotFor(publishedOther, expectedOtherContent, effectiveAssetsOther, snapshotOther),
        'shop A other variant session',
      )

      const shopBAssets = sessionAssetsA()
      const shopBVariant = variantA()
      const effectiveShopBAssets = expectedEffectiveAssets(shopBVariant, shopBAssets)
      const shopBReviewResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: shopBVariant, assets: shopBAssets }),
        { token: TOKEN_B, path: reviewPath(SHOP_B, VARIANT_ID) },
      )
      assert.equal(shopBReviewResponse.status, 201, shopBReviewResponse.text)
      const shopBReview = shopBReviewResponse.body as RecordedReviewResponse
      const shopBPublishResponse = await postPublicationRequest(
        baseUrl,
        publicationRequestBody(shopBVariant, shopBAssets, { reviewId: shopBReview.reviewId }),
        { token: TOKEN_B, path: publicationPath(SHOP_B, VARIANT_ID) },
      )
      assert.equal(shopBPublishResponse.status, 201, shopBPublishResponse.text)
      const publishedShopB = shopBPublishResponse.body as PublicationSummaryResponse
      const openShopBResponse = await openShopperSessionRequest(baseUrl, {
        path: shopperSessionsPath(SHOP_B, VARIANT_ID),
      })
      assertJsonResponse(openShopBResponse, 201)
      const snapshotShopB = openShopBResponse.body as ShopperSessionSnapshotResponse
      assertSessionSnapshot(
        snapshotShopB,
        expectedSnapshotFor(publishedShopB, expectedContentA(), effectiveShopBAssets, snapshotShopB),
        'shop B session',
      )

      const rowsBeforeFailedReads = await sessionRows(pool)
      const countsBeforeFailedReads = await tableCounts(pool)
      assert.equal(rowsBeforeFailedReads.length, 3)

      const crossScopeCases: Array<{
        name: string
        sessionId: string
        path: string
        headers?: Record<string, string>
      }> = [
        {
          name: 'A session under another variant',
          sessionId: snapshotA.sessionId,
          path: shopperSessionPath(snapshotA.sessionId, SHOP_A, OTHER_VARIANT_ID),
        },
        {
          name: 'A session under another shop',
          sessionId: snapshotA.sessionId,
          path: shopperSessionPath(snapshotA.sessionId, SHOP_B, VARIANT_ID),
          headers: { authorization: `Bearer ${TOKEN_A}` },
        },
        {
          name: 'other variant session under first variant',
          sessionId: snapshotOther.sessionId,
          path: shopperSessionPath(snapshotOther.sessionId, SHOP_A, VARIANT_ID),
        },
        {
          name: 'shop B session under shop A',
          sessionId: snapshotShopB.sessionId,
          path: shopperSessionPath(snapshotShopB.sessionId, SHOP_A, VARIANT_ID),
        },
        {
          name: 'unknown session in shop A',
          sessionId: '00000000-0000-0000-0000-000000000000',
          path: shopperSessionPath('00000000-0000-0000-0000-000000000000', SHOP_A, VARIANT_ID),
        },
        {
          name: 'unknown session in shop B',
          sessionId: '00000000-0000-0000-0000-000000000000',
          path: shopperSessionPath('00000000-0000-0000-0000-000000000000', SHOP_B, VARIANT_ID),
        },
      ]
      for (const testCase of crossScopeCases) {
        const response = await readShopperSessionRequest(baseUrl, testCase.sessionId, {
          path: testCase.path,
          ...(testCase.headers ? { headers: testCase.headers } : {}),
        })
        assertJsonError(response, 404, 'session_not_found')
      }

      assert.deepEqual(await sessionRows(pool), rowsBeforeFailedReads)
      assert.deepEqual(await tableCounts(pool), countsBeforeFailedReads)

      const correctReads: Array<{
        name: string
        sessionId: string
        path: string
        expected: ShopperSessionSnapshotResponse
      }> = [
        {
          name: 'A',
          sessionId: snapshotA.sessionId,
          path: shopperSessionPath(snapshotA.sessionId),
          expected: snapshotA,
        },
        {
          name: 'other variant',
          sessionId: snapshotOther.sessionId,
          path: shopperSessionPath(snapshotOther.sessionId, SHOP_A, OTHER_VARIANT_ID),
          expected: snapshotOther,
        },
        {
          name: 'shop B',
          sessionId: snapshotShopB.sessionId,
          path: shopperSessionPath(snapshotShopB.sessionId, SHOP_B, VARIANT_ID),
          expected: snapshotShopB,
        },
      ]
      for (const testCase of correctReads) {
        const response = await readShopperSessionRequest(baseUrl, testCase.sessionId, {
          path: testCase.path,
        })
        assertJsonResponse(response, 200)
        assertSessionSnapshot(
          response.body as ShopperSessionSnapshotResponse,
          testCase.expected,
          `correct ${testCase.name} read`,
        )
      }
      assert.deepEqual(await sessionRows(pool), rowsBeforeFailedReads)

      await expectPgError(
        pool,
        `INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
         VALUES ($1, $2, $3)`,
        [SHOP_A, VARIANT_ID, snapshotOther.revisionId],
        '23503',
        undefined,
        'shopper_sessions_revision_fk',
      )
      await expectPgError(
        pool,
        `INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
         VALUES ($1, $2, $3)`,
        [SHOP_B, VARIANT_ID, snapshotA.revisionId],
        '23503',
        undefined,
        'shopper_sessions_revision_fk',
      )
      await expectPgError(
        pool,
        `INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
         VALUES ($1, $2, $3)`,
        [SHOP_A, OTHER_VARIANT_ID, snapshotA.revisionId],
        '23503',
        undefined,
        'shopper_sessions_revision_fk',
      )
      await expectPgError(
        pool,
        `INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
         VALUES ($1, $2, $3)`,
        [SHOP_A, VARIANT_ID, '00000000-0000-0000-0000-000000000000'],
        '23503',
        undefined,
        'shopper_sessions_revision_fk',
      )
      assert.deepEqual(await sessionRows(pool), rowsBeforeFailedReads)

      await expectPgError(
        pool,
        'UPDATE shopper_sessions SET revision_id = $1 WHERE id = $2',
        [snapshotOther.revisionId, snapshotA.sessionId],
        '23001',
        /pinned/,
      )
      await expectPgError(
        pool,
        'UPDATE shopper_sessions SET variant_id = $1 WHERE id = $2',
        [OTHER_VARIANT_ID, snapshotA.sessionId],
        '23001',
        /pinned/,
      )
      await expectPgError(
        pool,
        'UPDATE shopper_sessions SET shop_id = $1 WHERE id = $2',
        [SHOP_B, snapshotA.sessionId],
        '23001',
        /pinned/,
      )
      assert.deepEqual(await sessionRows(pool), rowsBeforeFailedReads)
      assert.deepEqual(await tableCounts(pool), countsBeforeFailedReads)
      assert.equal(
        await readShopperSession(pool, {
          shopId: SHOP_A,
          variantId: OTHER_VARIANT_ID,
          sessionId: snapshotA.sessionId,
        }),
        undefined,
      )
      assert.equal(
        await readShopperSession(pool, {
          shopId: SHOP_B,
          variantId: VARIANT_ID,
          sessionId: snapshotA.sessionId,
        }),
        undefined,
      )
      assert.equal(
        await readShopperSession(pool, {
          shopId: SHOP_A,
          variantId: VARIANT_ID,
          sessionId: snapshotShopB.sessionId,
        }),
        undefined,
      )
      assert.deepEqual(
        await readShopperSession(pool, {
          shopId: SHOP_A,
          variantId: VARIANT_ID,
          sessionId: snapshotA.sessionId,
        }),
        snapshotA,
      )
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'existing sessions remain pinned while concurrent opens stay consistent with publication B',
  { skip },
  async () => {
    await withRevisionEnvironment('shopper-concurrency', async ({ pool, baseUrl, errors }) => {
      const assetsA = sessionAssetsA()
      const assetsB = sessionAssetsB()
      const variantAFixture = variantA()
      const variantBFixture = variantB()
      const effectiveAssetsA = expectedEffectiveAssets(variantAFixture, assetsA)
      const effectiveAssetsB = expectedEffectiveAssets(variantBFixture, assetsB)
      const contentA = expectedContentA()
      const contentB = expectedContentB()
      const publishedA = await publishVariant(baseUrl, variantAFixture, assetsA)
      const openAResponse = await openShopperSessionRequest(baseUrl)
      assertJsonResponse(openAResponse, 201)
      const snapshotA = openAResponse.body as ShopperSessionSnapshotResponse
      assertSessionSnapshot(
        snapshotA,
        expectedSnapshotFor(publishedA, contentA, effectiveAssetsA, snapshotA),
        'initial A session',
      )

      const reviewBResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: variantBFixture, assets: assetsB }),
      )
      assert.equal(reviewBResponse.status, 201, reviewBResponse.text)
      const reviewB = reviewBResponse.body as RecordedReviewResponse
      const concurrentOpenCount = 5
      const [publishBResponse, ...openResponses] = await Promise.all([
        postPublicationRequest(
          baseUrl,
          publicationRequestBody(variantBFixture, assetsB, { reviewId: reviewB.reviewId }),
        ),
        ...Array.from({ length: concurrentOpenCount }, () => openShopperSessionRequest(baseUrl)),
      ])
      assert.equal(publishBResponse.status, 201, publishBResponse.text)
      const publishedB = publishBResponse.body as PublicationSummaryResponse

      const openedSnapshots: ShopperSessionSnapshotResponse[] = []
      for (const response of openResponses) {
        assertJsonResponse(response, 201)
        const snapshot = response.body as ShopperSessionSnapshotResponse
        assert.ok(
          snapshot.revisionId === publishedA.revisionId || snapshot.revisionId === publishedB.revisionId,
        )
        const isA = snapshot.revisionId === publishedA.revisionId
        const expected = isA
          ? expectedSnapshotFor(publishedA, contentA, effectiveAssetsA, snapshot)
          : expectedSnapshotFor(publishedB, contentB, effectiveAssetsB, snapshot)
        assertSessionSnapshot(snapshot, expected, `concurrent open ${snapshot.sessionId}`)
        assertSnapshotAssets(snapshot, isA ? effectiveAssetsA : effectiveAssetsB)
        openedSnapshots.push(snapshot)
      }
      assert.equal(new Set(openedSnapshots.map((snapshot) => snapshot.sessionId)).size, 5)
      assert.equal(
        openedSnapshots.some((snapshot) => snapshot.sessionId === snapshotA.sessionId),
        false,
      )
      const pointerAfterB = await readShopperSessionPointer(pool)
      assert.equal(pointerAfterB, publishedB.revisionId)

      const rowsAfterConcurrent = await sessionRows(pool)
      assert.equal(rowsAfterConcurrent.length, 1 + concurrentOpenCount)
      const rowById = new Map(rowsAfterConcurrent.map((row) => [row.id, row]))
      for (const snapshot of [snapshotA, ...openedSnapshots]) {
        const row = rowById.get(snapshot.sessionId)
        assert.ok(row, `Missing session row ${snapshot.sessionId}`)
        assert.equal(row.shop_id, SHOP_A)
        assert.equal(row.variant_id, VARIANT_ID)
        assert.equal(row.revision_id, snapshot.revisionId)
        assert.equal(row.created_at.toISOString(), snapshot.createdAt)
      }

      for (const snapshot of openedSnapshots) {
        const getResponse = await readShopperSessionRequest(baseUrl, snapshot.sessionId)
        assertJsonResponse(getResponse, 200)
        assertSessionSnapshot(
          getResponse.body as ShopperSessionSnapshotResponse,
          snapshot,
          `GET ${snapshot.sessionId} after pointer moved to B`,
        )
        assert.deepEqual(
          await readShopperSession(pool, {
            shopId: SHOP_A,
            variantId: VARIANT_ID,
            sessionId: snapshot.sessionId,
          }),
          snapshot,
        )
      }
      const getAResponse = await readShopperSessionRequest(baseUrl, snapshotA.sessionId)
      assertJsonResponse(getAResponse, 200)
      assertSessionSnapshot(getAResponse.body as ShopperSessionSnapshotResponse, snapshotA, 'S_A')

      const freshResponse = await openShopperSessionRequest(baseUrl)
      assertJsonResponse(freshResponse, 201)
      const freshSnapshot = freshResponse.body as ShopperSessionSnapshotResponse
      assert.equal(freshSnapshot.revisionId, publishedB.revisionId)
      assertSessionSnapshot(
        freshSnapshot,
        expectedSnapshotFor(publishedB, contentB, effectiveAssetsB, freshSnapshot),
        'fresh session after B',
      )
      assert.deepEqual(
        await readShopperSession(pool, {
          shopId: SHOP_A,
          variantId: VARIANT_ID,
          sessionId: freshSnapshot.sessionId,
        }),
        freshSnapshot,
      )
      assert.equal((await sessionRows(pool)).length, 2 + concurrentOpenCount)
      assert.deepEqual(errors, [])
    })
  },
)

async function readShopperSessionPointer(pool: Pool): Promise<string | undefined> {
  const result = await pool.query<{ current_revision_id: string }>(
    'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
    [SHOP_A, VARIANT_ID],
  )
  return result.rows[0]?.current_revision_id
}
