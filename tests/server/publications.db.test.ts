import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pool } from 'pg'
import { closeDatabase } from '../../server/db.ts'
import { runMigrations } from '../../server/migrate.ts'
import {
  readCurrentRevision,
  readCurrentRevisionPointer,
  readPublishedRevision,
} from '../../server/revisions.ts'
import { assetsDigest, contentDigest, integrationSkipReason, sortByCodeUnits } from './helpers.ts'
import {
  ACTOR_A,
  OTHER_VARIANT_ID,
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  TOKEN_B,
  VARIANT_ID,
  reviewPath,
  reviewRequestBody,
  reviewedVariant,
  sampleMarkAsset,
  sampleMerchantDraft,
  sendHttp,
  testAsset,
  unreviewedVariant,
  type HttpResponse,
} from './review-fixtures.ts'
import {
  assetsA,
  assetsB,
  createRevisionSchema,
  expectedContentA,
  expectedContentB,
  expectedRevisionSnapshot,
  extraMarkAsset,
  fontAssetV2,
  openRevisionService,
  postPublicationRequest,
  postReviewRequest,
  publicationRequestBody,
  variantA,
  variantB,
  withRevisionEnvironment,
  type PublicationSummaryResponse,
  type RecordedReviewResponse,
  type RevisionService,
  type RevisionSnapshotResponse,
} from './revision-fixtures.ts'
import {
  expectedEffectiveAssets,
  expectedEffectiveManifest,
  expectedEffectiveMediaTypes,
} from './font-fixtures.ts'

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

function assertExactKeys(value: unknown, expected: string[], label: string): void {
  assert.deepEqual(Object.keys(value as Record<string, unknown>).sort(), [...expected].sort(), label)
}

function assertJsonError(response: HttpResponse, status: number, error: string): void {
  assert.equal(response.status, status, response.text)
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'], 'no-store')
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

async function reviewSnapshot(pool: Pool) {
  const reviewAssets = await pool.query<{
    review_id: string
    shop_id: string
    variant_id: string
    asset_name: string
    asset_sha256: string
  }>(
    `SELECT review_id, shop_id, variant_id, asset_name, asset_sha256
       FROM review_assets`,
  )
  return {
    reviews: (
      await pool.query(
        `SELECT id, shop_id, variant_id, content_sha256, assets_sha256, reviewer, note, reviewed_at
           FROM variant_reviews
          ORDER BY id`,
      )
    ).rows,
    reviewAssets: sortByCodeUnits(reviewAssets.rows, (row) => `${row.review_id}\0${row.asset_name}`),
  }
}

async function assetRows(pool: Pool) {
  return (
    await pool.query<{
      shop_id: string
      sha256: string
      bytes: Buffer
      byte_length: number
      created_at: Date
    }>(
      `SELECT shop_id, sha256, bytes, byte_length, created_at
         FROM assets
        ORDER BY sha256`,
    )
  ).rows
}

async function publishedSnapshot(pool: Pool) {
  const revisionAssets = await pool.query<{
    revision_id: string
    shop_id: string
    variant_id: string
    asset_name: string
    asset_sha256: string
  }>(
    `SELECT revision_id, shop_id, variant_id, asset_name, asset_sha256
       FROM revision_assets`,
  )
  return {
    revisions: (
      await pool.query(
        `SELECT id, shop_id, variant_id, review_id, content, content_sha256, assets_sha256,
                published_by, published_at
           FROM published_revisions
          ORDER BY id`,
      )
    ).rows,
    revisionAssets: sortByCodeUnits(revisionAssets.rows, (row) => `${row.revision_id}\0${row.asset_name}`),
    pointers: (
      await pool.query(
        `SELECT shop_id, variant_id, current_revision_id, updated_at
           FROM published_variants
          ORDER BY shop_id, variant_id`,
      )
    ).rows,
    sessions: (
      await pool.query(
        `SELECT id, shop_id, variant_id, revision_id, created_at
           FROM shopper_sessions
          ORDER BY id`,
      )
    ).rows,
  }
}

async function expectPgError(
  pool: Pool,
  sql: string,
  params: unknown[],
  code: string,
  message?: RegExp,
): Promise<void> {
  try {
    await pool.query(sql, params)
  } catch (error) {
    assert.ok(error instanceof Error)
    const pgError = error as Error & { code?: string }
    assert.equal(pgError.code, code)
    if (message) assert.match(pgError.message, message)
    return
  }
  assert.fail(`Expected PostgreSQL error ${code} for ${sql}`)
}

function assertIsoTimestamp(value: string): number {
  assert.equal(new Date(value).toISOString(), value)
  return Date.parse(value)
}

test(
  'publishes versioned revisions A and B and retrieves exact pinned snapshots after restart',
  { skip },
  async () => {
    const schema = await createRevisionSchema('publication-flow')
    let activePool: Pool | undefined = schema.createPool()
    let service: RevisionService | undefined
    try {
      const pool = activePool
      await runMigrations(pool)
      service = await openRevisionService(pool)
      const firstBaseUrl = service.url

      const reviewAssetsA = assetsA()
      const reviewAssetsB = assetsB()
      const contentA = expectedContentA()
      const contentB = expectedContentB()
      const effectiveAssetsA = expectedEffectiveAssets(variantA(), reviewAssetsA)
      const effectiveAssetsB = expectedEffectiveAssets(variantB(), reviewAssetsB)
      const manifestA = expectedEffectiveManifest(variantA(), reviewAssetsA)
      const manifestB = expectedEffectiveManifest(variantB(), reviewAssetsB)
      const contentShaA = contentDigest(contentA)
      const contentShaB = contentDigest(contentB)
      const assetsShaA = assetsDigest(manifestA)
      const assetsShaB = assetsDigest(manifestB)

      const reviewAResponse = await postReviewRequest(
        firstBaseUrl,
        reviewRequestBody({ variant: variantA(), assets: reviewAssetsA, note: 'Reviewed A' }),
      )
      assert.equal(reviewAResponse.status, 201, reviewAResponse.text)
      const reviewA = reviewAResponse.body as RecordedReviewResponse
      assert.match(reviewA.reviewId, uuidPattern)
      assert.equal(reviewA.contentSha256, contentShaA)
      assert.equal(reviewA.assetsSha256, assetsShaA)
      const reviewsAfterA = await reviewSnapshot(pool)

      const beforePublishA = Date.now()
      const publishAResponse = await postPublicationRequest(
        firstBaseUrl,
        publicationRequestBody(variantA(), reviewAssetsA, {
          reviewId: reviewA.reviewId,
          shopId: SHOP_A,
          variantId: VARIANT_ID,
          note: 'accepted for payload reuse and ignored',
        }),
      )
      const afterPublishA = Date.now()
      assert.equal(publishAResponse.status, 201, publishAResponse.text)
      assert.equal(publishAResponse.headers['content-type'], 'application/json; charset=utf-8')
      assert.equal(publishAResponse.headers['cache-control'], 'no-store')
      const publishedA = publishAResponse.body as PublicationSummaryResponse
      assertExactKeys(
        publishedA,
        [
          'revisionId',
          'shopId',
          'variantId',
          'reviewId',
          'publishedBy',
          'publishedAt',
          'contentSha256',
          'assetsSha256',
          'assets',
          'manifest',
        ],
        'publication A summary',
      )
      assert.match(publishedA.revisionId, uuidPattern)
      assert.equal(publishedA.shopId, SHOP_A)
      assert.equal(publishedA.variantId, VARIANT_ID)
      assert.equal(publishedA.reviewId, reviewA.reviewId)
      assert.equal(publishedA.publishedBy, ACTOR_A)
      const publishedAtA = assertIsoTimestamp(publishedA.publishedAt)
      assert.ok(publishedAtA >= beforePublishA - 1000 && publishedAtA <= afterPublishA + 1000)
      assert.equal(publishedA.contentSha256, contentShaA)
      assert.equal(publishedA.assetsSha256, assetsShaA)
      assert.deepEqual(
        publishedA.assets,
        effectiveAssetsA.map((asset) => ({
          name: asset.name,
          sha256: asset.sha256,
          byteLength: asset.byteLength,
          mediaType: asset.mediaType,
        })),
      )
      assert.deepEqual(Object.keys(publishedA.manifest), Object.keys(manifestA))
      assert.deepEqual(publishedA.manifest, manifestA)

      assert.deepEqual(await reviewSnapshot(pool), reviewsAfterA)
      const pointerAfterA = await readCurrentRevisionPointer(pool, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
      })
      assert.ok(pointerAfterA)
      assert.equal(pointerAfterA.revisionId, publishedA.revisionId)
      assertIsoTimestamp(pointerAfterA.updatedAt)
      const pointerRowsAfterA = await pool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(pointerRowsAfterA.rows, [{ current_revision_id: publishedA.revisionId }])

      const revisionRowA = await pool.query<{
        review_id: string
        content: unknown
        content_type: string
        content_sha256: string
        assets_sha256: string
        published_by: string
        published_at: Date
      }>(
        `SELECT review_id, content, jsonb_typeof(content) AS content_type, content_sha256,
                assets_sha256, published_by, published_at
           FROM published_revisions
          WHERE id = $1 AND shop_id = $2 AND variant_id = $3`,
        [publishedA.revisionId, SHOP_A, VARIANT_ID],
      )
      assert.equal(revisionRowA.rows.length, 1)
      assert.equal(revisionRowA.rows[0].review_id, reviewA.reviewId)
      assert.equal(revisionRowA.rows[0].content_type, 'object')
      assert.deepEqual(revisionRowA.rows[0].content, contentA)
      assert.equal(revisionRowA.rows[0].content_sha256, contentShaA)
      assert.equal(revisionRowA.rows[0].assets_sha256, assetsShaA)
      assert.equal(revisionRowA.rows[0].published_by, ACTOR_A)
      assert.equal(revisionRowA.rows[0].published_at.toISOString(), publishedA.publishedAt)

      const revisionAssetsA = await pool.query<{ asset_name: string; asset_sha256: string }>(
        `SELECT asset_name, asset_sha256
           FROM revision_assets
          WHERE revision_id = $1 AND shop_id = $2 AND variant_id = $3`,
        [publishedA.revisionId, SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(
        sortByCodeUnits(revisionAssetsA.rows, (row) => row.asset_name),
        sortByCodeUnits(Object.entries(manifestA), ([asset_name]) => asset_name).map(
          ([asset_name, asset_sha256]) => ({
            asset_name,
            asset_sha256,
          }),
        ),
      )

      const reviewBResponse = await postReviewRequest(
        firstBaseUrl,
        reviewRequestBody({ variant: variantB(), assets: reviewAssetsB, note: 'Reviewed B' }),
      )
      assert.equal(reviewBResponse.status, 201, reviewBResponse.text)
      const reviewB = reviewBResponse.body as RecordedReviewResponse
      assert.match(reviewB.reviewId, uuidPattern)
      assert.notEqual(reviewB.reviewId, reviewA.reviewId)
      assert.equal(reviewB.contentSha256, contentShaB)
      assert.equal(reviewB.assetsSha256, assetsShaB)
      assert.notEqual(contentShaB, contentShaA)
      assert.notEqual(assetsShaB, assetsShaA)
      const reviewsAfterB = await reviewSnapshot(pool)

      const beforePublishB = Date.now()
      const publishBResponse = await postPublicationRequest(
        firstBaseUrl,
        publicationRequestBody(variantB(), reviewAssetsB),
      )
      const afterPublishB = Date.now()
      assert.equal(publishBResponse.status, 201, publishBResponse.text)
      const publishedB = publishBResponse.body as PublicationSummaryResponse
      assertExactKeys(
        publishedB,
        [
          'revisionId',
          'shopId',
          'variantId',
          'reviewId',
          'publishedBy',
          'publishedAt',
          'contentSha256',
          'assetsSha256',
          'assets',
          'manifest',
        ],
        'publication B summary',
      )
      assert.match(publishedB.revisionId, uuidPattern)
      assert.notEqual(publishedB.revisionId, publishedA.revisionId)
      assert.equal(publishedB.reviewId, reviewB.reviewId)
      assert.equal(publishedB.publishedBy, ACTOR_A)
      const publishedAtB = assertIsoTimestamp(publishedB.publishedAt)
      assert.ok(publishedAtB >= beforePublishB - 1000 && publishedAtB <= afterPublishB + 1000)
      assert.equal(publishedB.contentSha256, contentShaB)
      assert.equal(publishedB.assetsSha256, assetsShaB)
      assert.deepEqual(
        publishedB.assets.map((asset) => asset.name),
        effectiveAssetsB.map((asset) => asset.name),
      )
      assert.deepEqual(Object.keys(publishedB.manifest), Object.keys(manifestB))
      assert.deepEqual(publishedB.manifest, manifestB)

      assert.deepEqual(await reviewSnapshot(pool), reviewsAfterB)
      const pointerAfterB = await readCurrentRevisionPointer(pool, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
      })
      assert.ok(pointerAfterB)
      assert.equal(pointerAfterB.revisionId, publishedB.revisionId)
      assertIsoTimestamp(pointerAfterB.updatedAt)
      assert.deepEqual(
        (
          await pool.query<{ current_revision_id: string }>(
            `SELECT current_revision_id
               FROM published_variants
              WHERE shop_id = $1 AND variant_id = $2`,
            [SHOP_A, VARIANT_ID],
          )
        ).rows,
        [{ current_revision_id: publishedB.revisionId }],
      )

      const allRevisions = await pool.query<{
        id: string
        content: unknown
        content_sha256: string
        assets_sha256: string
        review_id: string
        published_by: string
      }>(
        `SELECT id, content, content_sha256, assets_sha256, review_id, published_by
           FROM published_revisions
          ORDER BY id`,
      )
      assert.equal(allRevisions.rows.length, 2)
      const byRevisionId = new Map(allRevisions.rows.map((row) => [row.id, row]))
      const storedA = byRevisionId.get(publishedA.revisionId)
      const storedB = byRevisionId.get(publishedB.revisionId)
      assert.ok(storedA && storedB)
      assert.deepEqual(storedA.content, contentA)
      assert.deepEqual(storedB.content, contentB)
      assert.equal(storedA.content_sha256, contentShaA)
      assert.equal(storedB.content_sha256, contentShaB)
      assert.equal(storedA.assets_sha256, assetsShaA)
      assert.equal(storedB.assets_sha256, assetsShaB)
      assert.equal(storedA.review_id, reviewA.reviewId)
      assert.equal(storedB.review_id, reviewB.reviewId)
      assert.equal(storedA.published_by, ACTOR_A)
      assert.equal(storedB.published_by, ACTOR_A)

      const allRevisionAssets = await pool.query<{
        revision_id: string
        shop_id: string
        variant_id: string
        asset_name: string
        asset_sha256: string
      }>(
        `SELECT revision_id, shop_id, variant_id, asset_name, asset_sha256
           FROM revision_assets`,
      )
      const sortedRevisionAssets = sortByCodeUnits(
        allRevisionAssets.rows,
        (row) => `${row.revision_id}\0${row.asset_name}`,
      )
      assert.equal(sortedRevisionAssets.length, effectiveAssetsA.length + effectiveAssetsB.length)
      for (const row of sortedRevisionAssets) {
        assert.equal(row.shop_id, SHOP_A)
        assert.equal(row.variant_id, VARIANT_ID)
      }
      const assetNamesFor = (revisionId: string) =>
        sortedRevisionAssets
          .filter((row) => row.revision_id === revisionId)
          .map((row) => [row.asset_name, row.asset_sha256])
      assert.deepEqual(
        assetNamesFor(publishedA.revisionId),
        sortByCodeUnits(Object.entries(manifestA), ([asset_name]) => asset_name),
      )
      assert.deepEqual(
        assetNamesFor(publishedB.revisionId),
        sortByCodeUnits(Object.entries(manifestB), ([asset_name]) => asset_name),
      )

      const uniqueExpectedAssets = new Map(
        [...effectiveAssetsA, ...effectiveAssetsB].map((asset) => [asset.sha256, asset]),
      )
      const storedAssets = await assetRows(pool)
      assert.equal(storedAssets.length, uniqueExpectedAssets.size)
      for (const row of storedAssets) {
        const expected = uniqueExpectedAssets.get(row.sha256)
        assert.ok(expected, `Unexpected stored asset ${row.sha256}`)
        assert.equal(row.shop_id, SHOP_A)
        assert.equal(row.byte_length, expected.byteLength)
        assert.ok(Buffer.from(row.bytes).equals(expected.bytes))
      }

      const expectedSnapA = expectedRevisionSnapshot({
        summary: publishedA,
        content: contentA,
        assets: effectiveAssetsA,
      })
      const expectedSnapB = expectedRevisionSnapshot({
        summary: publishedB,
        content: contentB,
        assets: effectiveAssetsB,
      })
      const getAResponse = await sendHttp(
        firstBaseUrl,
        `/shops/${SHOP_A}/variants/${VARIANT_ID}/revisions/${publishedA.revisionId}`,
        { method: 'GET', headers: { authorization: `Bearer ${TOKEN_A}` } },
      )
      assert.equal(getAResponse.status, 200, getAResponse.text)
      assert.equal(getAResponse.headers['content-type'], 'application/json; charset=utf-8')
      assert.equal(getAResponse.headers['cache-control'], 'no-store')
      const snapshotA = getAResponse.body as RevisionSnapshotResponse
      assertExactKeys(
        snapshotA,
        [
          'revisionId',
          'shopId',
          'variantId',
          'reviewId',
          'publishedBy',
          'publishedAt',
          'contentSha256',
          'assetsSha256',
          'content',
          'assets',
          'manifest',
        ],
        'revision snapshot A',
      )
      assert.deepEqual(snapshotA, expectedSnapA)
      assert.deepEqual(
        snapshotA.assets.map((asset) => asset.name),
        expectedEffectiveAssets(variantA(), reviewAssetsA)
          .map((asset) => asset.name)
          .sort(),
      )
      for (const asset of snapshotA.assets) {
        const expected = effectiveAssetsA.find((candidate) => candidate.name === asset.name)
        assert.ok(expected)
        assert.equal(asset.contentBase64, expected.contentBase64)
        assert.ok(Buffer.from(asset.contentBase64, 'base64').equals(expected.bytes))
      }

      const getBResponse = await sendHttp(
        firstBaseUrl,
        `/shops/${SHOP_A}/variants/${VARIANT_ID}/revisions/${publishedB.revisionId}`,
        { method: 'GET', headers: { authorization: `Bearer ${TOKEN_A}` } },
      )
      assert.equal(getBResponse.status, 200, getBResponse.text)
      const snapshotB = getBResponse.body as RevisionSnapshotResponse
      assert.deepEqual(snapshotB, expectedSnapB)
      assert.deepEqual(
        snapshotB.assets.map((asset) => asset.name),
        expectedEffectiveAssets(variantB(), reviewAssetsB)
          .map((asset) => asset.name)
          .sort(),
      )
      for (const asset of snapshotB.assets) {
        const expected = effectiveAssetsB.find((candidate) => candidate.name === asset.name)
        assert.ok(expected)
        assert.equal(asset.contentBase64, expected.contentBase64)
        assert.ok(Buffer.from(asset.contentBase64, 'base64').equals(expected.bytes))
      }
      const aFontAsset = snapshotA.assets.find((asset) => asset.name === 'fonts/Inter.ttf')
      const bFontAsset = snapshotB.assets.find((asset) => asset.name === 'fonts/Inter.ttf')
      assert.ok(aFontAsset && bFontAsset)
      assert.notEqual(aFontAsset.contentBase64, bFontAsset.contentBase64)
      assert.notEqual(snapshotA.content.finishId, snapshotB.content.finishId)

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

      const getAAfterRestart = await sendHttp(
        restartedService.url,
        `/shops/${SHOP_A}/variants/${VARIANT_ID}/revisions/${publishedA.revisionId}`,
        { method: 'GET', headers: { authorization: `Bearer ${TOKEN_A}` } },
      )
      assert.equal(getAAfterRestart.status, 200, getAAfterRestart.text)
      assert.deepEqual(getAAfterRestart.body, expectedSnapA)
      const getBAfterRestart = await sendHttp(
        restartedService.url,
        `/shops/${SHOP_A}/variants/${VARIANT_ID}/revisions/${publishedB.revisionId}`,
        { method: 'GET', headers: { authorization: `Bearer ${TOKEN_A}` } },
      )
      assert.equal(getBAfterRestart.status, 200, getBAfterRestart.text)
      assert.deepEqual(getBAfterRestart.body, expectedSnapB)

      assert.deepEqual(
        await readPublishedRevision(reopenedPool, {
          shopId: SHOP_A,
          variantId: VARIANT_ID,
          revisionId: publishedA.revisionId,
        }),
        expectedSnapA,
      )
      assert.deepEqual(
        await readPublishedRevision(reopenedPool, {
          shopId: SHOP_A,
          variantId: VARIANT_ID,
          revisionId: publishedB.revisionId,
        }),
        expectedSnapB,
      )
      const restartedPointer = await readCurrentRevisionPointer(reopenedPool, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
      })
      assert.ok(restartedPointer)
      assert.equal(restartedPointer.revisionId, publishedB.revisionId)
      assertIsoTimestamp(restartedPointer.updatedAt)
      assert.deepEqual(
        await readCurrentRevision(reopenedPool, { shopId: SHOP_A, variantId: VARIANT_ID }),
        expectedSnapB,
      )

      assert.equal(
        await readPublishedRevision(reopenedPool, {
          shopId: SHOP_A,
          variantId: OTHER_VARIANT_ID,
          revisionId: publishedA.revisionId,
        }),
        undefined,
      )
      assert.equal(
        await readPublishedRevision(reopenedPool, {
          shopId: SHOP_B,
          variantId: VARIANT_ID,
          revisionId: publishedA.revisionId,
        }),
        undefined,
      )
      assert.equal(
        await readPublishedRevision(reopenedPool, {
          shopId: SHOP_A,
          variantId: VARIANT_ID,
          revisionId: '00000000-0000-0000-0000-000000000000',
        }),
        undefined,
      )
      assert.equal(
        await readCurrentRevisionPointer(reopenedPool, {
          shopId: SHOP_A,
          variantId: OTHER_VARIANT_ID,
        }),
        undefined,
      )
      assert.equal(
        await readCurrentRevisionPointer(reopenedPool, {
          shopId: SHOP_B,
          variantId: VARIANT_ID,
        }),
        undefined,
      )
      assert.equal(
        await readCurrentRevision(reopenedPool, {
          shopId: SHOP_A,
          variantId: OTHER_VARIANT_ID,
        }),
        undefined,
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
  'repeated and concurrent publications create immutable revisions and a consistent pointer',
  { skip },
  async () => {
    await withRevisionEnvironment('publication-repeat', async ({ pool, baseUrl, errors }) => {
      const reviewAssetsA = assetsA()
      const reviewAssetsB = assetsB()
      const contentA = expectedContentA()
      const contentB = expectedContentB()
      const effectiveAssetsA = expectedEffectiveAssets(variantA(), reviewAssetsA)
      const effectiveAssetsB = expectedEffectiveAssets(variantB(), reviewAssetsB)
      const manifestA = expectedEffectiveManifest(variantA(), reviewAssetsA)
      const manifestB = expectedEffectiveManifest(variantB(), reviewAssetsB)

      const reviewAResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: variantA(), assets: reviewAssetsA }),
      )
      assert.equal(reviewAResponse.status, 201, reviewAResponse.text)
      const reviewA = reviewAResponse.body as RecordedReviewResponse

      const firstResponse = await postPublicationRequest(
        baseUrl,
        publicationRequestBody(variantA(), reviewAssetsA, { reviewId: reviewA.reviewId }),
      )
      assert.equal(firstResponse.status, 201, firstResponse.text)
      const firstSummary = firstResponse.body as PublicationSummaryResponse
      const secondResponse = await postPublicationRequest(
        baseUrl,
        publicationRequestBody(variantA(), reviewAssetsA),
      )
      assert.equal(secondResponse.status, 201, secondResponse.text)
      const secondSummary = secondResponse.body as PublicationSummaryResponse
      assert.notEqual(secondSummary.revisionId, firstSummary.revisionId)
      assert.equal(secondSummary.reviewId, reviewA.reviewId)
      assert.equal(secondSummary.publishedBy, ACTOR_A)
      assert.equal(secondSummary.contentSha256, firstSummary.contentSha256)
      assert.equal(secondSummary.assetsSha256, firstSummary.assetsSha256)
      assertIsoTimestamp(secondSummary.publishedAt)
      const pointerAfterSecond = await readCurrentRevisionPointer(pool, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
      })
      assert.ok(pointerAfterSecond)
      assert.equal(pointerAfterSecond.revisionId, secondSummary.revisionId)
      assertIsoTimestamp(pointerAfterSecond.updatedAt)
      assert.deepEqual(await tableCounts(pool), {
        ...zeroCounts,
        shops: 1,
        variants: 1,
        assets: effectiveAssetsA.length,
        variant_reviews: 1,
        review_assets: Object.keys(manifestA).length,
        published_revisions: 2,
        revision_assets: effectiveAssetsA.length * 2,
        published_variants: 1,
      })

      const firstSnapshot = expectedRevisionSnapshot({
        summary: firstSummary,
        content: contentA,
        assets: effectiveAssetsA,
      })
      const secondSnapshot = expectedRevisionSnapshot({
        summary: secondSummary,
        content: contentA,
        assets: effectiveAssetsA,
      })
      assert.deepEqual(
        (
          await sendHttp(
            baseUrl,
            `/shops/${SHOP_A}/variants/${VARIANT_ID}/revisions/${firstSummary.revisionId}`,
            { method: 'GET', headers: { authorization: `Bearer ${TOKEN_A}` } },
          )
        ).body,
        firstSnapshot,
      )
      assert.deepEqual(
        (
          await sendHttp(
            baseUrl,
            `/shops/${SHOP_A}/variants/${VARIANT_ID}/revisions/${secondSummary.revisionId}`,
            { method: 'GET', headers: { authorization: `Bearer ${TOKEN_A}` } },
          )
        ).body,
        secondSnapshot,
      )

      const reviewBResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: variantB(), assets: reviewAssetsB }),
      )
      assert.equal(reviewBResponse.status, 201, reviewBResponse.text)
      const reviewB = reviewBResponse.body as RecordedReviewResponse

      const [concurrentA, concurrentB] = await Promise.all([
        postPublicationRequest(
          baseUrl,
          publicationRequestBody(variantA(), reviewAssetsA, { reviewId: reviewA.reviewId }),
        ),
        postPublicationRequest(
          baseUrl,
          publicationRequestBody(variantB(), reviewAssetsB, { reviewId: reviewB.reviewId }),
        ),
      ])
      assert.equal(concurrentA.status, 201, concurrentA.text)
      assert.equal(concurrentB.status, 201, concurrentB.text)
      const concurrentSummaryA = concurrentA.body as PublicationSummaryResponse
      const concurrentSummaryB = concurrentB.body as PublicationSummaryResponse
      const allRevisionIds = [
        firstSummary.revisionId,
        secondSummary.revisionId,
        concurrentSummaryA.revisionId,
        concurrentSummaryB.revisionId,
      ]
      assert.equal(new Set(allRevisionIds).size, 4)

      const pointer = await readCurrentRevisionPointer(pool, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
      })
      assert.ok(pointer)
      assert.ok(
        pointer.revisionId === concurrentSummaryA.revisionId ||
          pointer.revisionId === concurrentSummaryB.revisionId,
      )
      const expectedConcurrentA = expectedRevisionSnapshot({
        summary: concurrentSummaryA,
        content: contentA,
        assets: effectiveAssetsA,
      })
      const expectedConcurrentB = expectedRevisionSnapshot({
        summary: concurrentSummaryB,
        content: contentB,
        assets: effectiveAssetsB,
      })
      const current = await readCurrentRevision(pool, { shopId: SHOP_A, variantId: VARIANT_ID })
      assert.deepEqual(
        current,
        pointer.revisionId === concurrentSummaryA.revisionId ? expectedConcurrentA : expectedConcurrentB,
      )
      assert.deepEqual(
        (
          await sendHttp(
            baseUrl,
            `/shops/${SHOP_A}/variants/${VARIANT_ID}/revisions/${concurrentSummaryA.revisionId}`,
            { method: 'GET', headers: { authorization: `Bearer ${TOKEN_A}` } },
          )
        ).body,
        expectedConcurrentA,
      )
      assert.deepEqual(
        (
          await sendHttp(
            baseUrl,
            `/shops/${SHOP_A}/variants/${VARIANT_ID}/revisions/${concurrentSummaryB.revisionId}`,
            { method: 'GET', headers: { authorization: `Bearer ${TOKEN_A}` } },
          )
        ).body,
        expectedConcurrentB,
      )
      assert.deepEqual(await tableCounts(pool), {
        ...zeroCounts,
        shops: 1,
        variants: 1,
        assets: new Set([...effectiveAssetsA, ...effectiveAssetsB].map((asset) => asset.sha256)).size,
        variant_reviews: 2,
        review_assets: Object.keys(manifestA).length + Object.keys(manifestB).length,
        published_revisions: 4,
        revision_assets: effectiveAssetsA.length * 3 + effectiveAssetsB.length,
        published_variants: 1,
      })
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'publication gates on recorded reviews, rejects mismatches and never trusts or mutates review data',
  { skip },
  async () => {
    await withRevisionEnvironment('publication-gating', async ({ pool, baseUrl, errors }) => {
      const reviewedA = variantA()
      const reviewAssetsA = assetsA()
      const reviewedB = variantB()
      const reviewAssetsB = assetsB()
      const contentA = expectedContentA()
      const manifestA = expectedEffectiveManifest(reviewedA, reviewAssetsA)
      const contentShaA = contentDigest(contentA)
      const assetsShaA = assetsDigest(manifestA)
      assert.deepEqual(await tableCounts(pool), zeroCounts)

      const stale = structuredClone(reviewedA)
      const staleCaption = stale.preset.startingLayers[0].layer
      if (staleCaption.type !== 'text') throw new Error('Fixture must contain a text caption.')
      staleCaption.text = 'ALPINE CREW'
      const brokenGeometry = structuredClone(reviewedA)
      brokenGeometry.preset.surface.reference = {
        pixels: [
          { x: 100, y: 100 },
          { x: 100, y: 100 },
        ],
        mm: 110,
      }
      const outsideDraft = sampleMerchantDraft()
      const outsideCaption = outsideDraft.startingLayers[0].layer
      if (outsideCaption.type !== 'text') throw new Error('Fixture must contain a text caption.')
      outsideCaption.y = -40
      const outside = reviewedVariant({ draft: outsideDraft })

      const preRecordCases: Array<{
        name: string
        request: () => Promise<HttpResponse>
        status: number
        error: string
        blocker?: string
        message?: RegExp
      }> = [
        {
          name: 'unreviewed variant',
          request: () =>
            postPublicationRequest(baseUrl, publicationRequestBody(unreviewedVariant(), reviewAssetsA)),
          status: 422,
          error: 'publication_ineligible',
          blocker: 'review-required',
        },
        {
          name: 'stale review',
          request: () => postPublicationRequest(baseUrl, publicationRequestBody(stale, reviewAssetsA)),
          status: 422,
          error: 'publication_ineligible',
          blocker: 'review-stale',
        },
        {
          name: 'example outside area',
          request: () => postPublicationRequest(baseUrl, publicationRequestBody(outside, reviewAssetsA)),
          status: 422,
          error: 'publication_ineligible',
          blocker: 'example-artwork',
        },
        {
          name: 'invalid structural variant',
          request: () =>
            postPublicationRequest(baseUrl, {
              variant: { kind: 'merchant-variant', version: 1, units: 'mm' },
            }),
          status: 400,
          error: 'invalid_variant',
          message: /preset/i,
        },
        {
          name: 'invalid stored geometry',
          request: () => postPublicationRequest(baseUrl, { variant: brokenGeometry }),
          status: 400,
          error: 'invalid_variant',
          message: /calibration/i,
        },
        {
          name: 'reviewed content without recorded review',
          request: () => postPublicationRequest(baseUrl, publicationRequestBody(reviewedA, reviewAssetsA)),
          status: 409,
          error: 'review_not_recorded',
        },
        {
          name: 'body shop scope mismatch',
          request: () =>
            postPublicationRequest(
              baseUrl,
              publicationRequestBody(reviewedA, reviewAssetsA, { shopId: SHOP_B }),
            ),
          status: 403,
          error: 'forbidden',
        },
        {
          name: 'token for another shop',
          request: () =>
            postPublicationRequest(baseUrl, publicationRequestBody(reviewedA, reviewAssetsA), {
              token: TOKEN_B,
            }),
          status: 403,
          error: 'forbidden',
        },
      ]
      for (const testCase of preRecordCases) {
        const response = await testCase.request()
        assert.equal(response.status, testCase.status, `${testCase.name}: ${response.text}`)
        assert.equal(response.headers['content-type'], 'application/json; charset=utf-8', testCase.name)
        assert.equal(response.headers['cache-control'], 'no-store', testCase.name)
        const body = response.body as {
          error: string
          blockers?: { code?: unknown; message?: unknown }[]
          advisories?: { code?: unknown; message?: unknown }[]
          message?: unknown
        }
        assert.equal(body.error, testCase.error, testCase.name)
        if (testCase.blocker) {
          assert.ok(Array.isArray(body.blockers), testCase.name)
          assert.ok(Array.isArray(body.advisories), testCase.name)
          assert.ok(
            body.blockers.some(
              (issue) => issue.code === testCase.blocker && typeof issue.message === 'string',
            ),
            testCase.name,
          )
          for (const issue of [...body.blockers, ...body.advisories]) {
            assert.equal(typeof issue.code, 'string', testCase.name)
            assert.ok(typeof issue.message === 'string' && issue.message.length > 0, testCase.name)
          }
        } else if (testCase.message) {
          assert.deepEqual(Object.keys(body).sort(), ['error', 'message'], testCase.name)
          assert.equal(typeof body.message, 'string', testCase.name)
          assert.match(body.message as string, testCase.message, testCase.name)
        } else {
          assert.deepEqual(response.body, { error: testCase.error }, testCase.name)
        }
      }
      assert.deepEqual(await tableCounts(pool), zeroCounts)

      const reviewAResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: reviewedA, assets: reviewAssetsA, note: 'Reviewed A' }),
      )
      assert.equal(reviewAResponse.status, 201, reviewAResponse.text)
      const reviewA = reviewAResponse.body as RecordedReviewResponse
      assert.equal(reviewA.contentSha256, contentShaA)
      assert.equal(reviewA.assetsSha256, assetsShaA)

      const otherVariant = reviewedVariant({
        draft: sampleMerchantDraft({ variantId: OTHER_VARIANT_ID }),
      })
      const reviewOtherResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: otherVariant, assets: reviewAssetsA }),
        { path: reviewPath(SHOP_A, OTHER_VARIANT_ID) },
      )
      assert.equal(reviewOtherResponse.status, 201, reviewOtherResponse.text)
      const otherReview = reviewOtherResponse.body as RecordedReviewResponse

      const reviewBResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: reviewedB, assets: reviewAssetsB, note: 'Reviewed B' }),
      )
      assert.equal(reviewBResponse.status, 201, reviewBResponse.text)
      const reviewB = reviewBResponse.body as RecordedReviewResponse

      const otherAsset = testAsset(
        'fonts/Other.ttf',
        'font/ttf',
        Buffer.from('other manifest mismatch asset bytes'),
      )
      await pool.query(
        `INSERT INTO assets (shop_id, sha256, bytes, byte_length)
         VALUES ($1, $2, $3, $4)`,
        [SHOP_A, otherAsset.sha256, otherAsset.bytes, otherAsset.byteLength],
      )
      const seededManifest = { [otherAsset.name]: otherAsset.sha256 }
      const seededMediaTypes = { [otherAsset.name]: otherAsset.mediaType }
      const seedClient = await pool.connect()
      let seededReviewId: string
      try {
        await seedClient.query('BEGIN')
        const seededReview = await seedClient.query<{ id: string }>(
          `INSERT INTO variant_reviews
             (shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types, reviewer)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, 'seed')
           RETURNING id`,
          [
            SHOP_A,
            VARIANT_ID,
            contentShaA,
            assetsShaA,
            JSON.stringify(seededManifest),
            JSON.stringify(seededMediaTypes),
          ],
        )
        seededReviewId = seededReview.rows[0].id
        await seedClient.query(
          `INSERT INTO review_assets
             (review_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [seededReviewId, SHOP_A, VARIANT_ID, otherAsset.name, otherAsset.sha256, otherAsset.mediaType],
        )
        await seedClient.query('COMMIT')
      } catch (error) {
        await seedClient.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        seedClient.release()
      }

      const reviewsBeforeRejections = await reviewSnapshot(pool)
      const assetsBeforeRejections = await assetRows(pool)
      const publishedBeforeRejections = await publishedSnapshot(pool)

      const changedAssetsA = [fontAssetV2(), sampleMarkAsset()]
      const mismatchCases: Array<{
        name: string
        request: () => Promise<HttpResponse>
        status: number
        error: string
      }> = [
        {
          name: 'reviewId from another variant scope',
          request: () =>
            postPublicationRequest(
              baseUrl,
              publicationRequestBody(reviewedA, reviewAssetsA, {
                reviewId: otherReview.reviewId,
              }),
            ),
          status: 409,
          error: 'review_not_recorded',
        },
        {
          name: 'unknown reviewId',
          request: () =>
            postPublicationRequest(
              baseUrl,
              publicationRequestBody(reviewedA, reviewAssetsA, {
                reviewId: '00000000-0000-0000-0000-000000000000',
              }),
            ),
          status: 409,
          error: 'review_not_recorded',
        },
        {
          name: 'reviewId for different content in same scope',
          request: () =>
            postPublicationRequest(
              baseUrl,
              publicationRequestBody(reviewedA, reviewAssetsA, {
                reviewId: reviewB.reviewId,
              }),
            ),
          status: 409,
          error: 'review_mismatch',
        },
        {
          name: 'older content with newer content reviewId',
          request: () =>
            postPublicationRequest(
              baseUrl,
              publicationRequestBody(reviewedB, reviewAssetsB, {
                reviewId: reviewA.reviewId,
              }),
            ),
          status: 409,
          error: 'review_mismatch',
        },
        {
          name: 'changed asset digest with explicit reviewId',
          request: () =>
            postPublicationRequest(
              baseUrl,
              publicationRequestBody(reviewedA, changedAssetsA, {
                reviewId: reviewA.reviewId,
              }),
            ),
          status: 409,
          error: 'review_mismatch',
        },
        {
          name: 'changed asset digest without reviewId',
          request: () => postPublicationRequest(baseUrl, publicationRequestBody(reviewedA, changedAssetsA)),
          status: 409,
          error: 'review_not_recorded',
        },
        {
          name: 'extra reviewed asset with explicit reviewId',
          request: () =>
            postPublicationRequest(
              baseUrl,
              publicationRequestBody(reviewedA, [...reviewAssetsA, extraMarkAsset()], {
                reviewId: reviewA.reviewId,
              }),
            ),
          status: 409,
          error: 'review_mismatch',
        },
        {
          name: 'wrong reference media type for reviewed asset',
          request: () =>
            postPublicationRequest(
              baseUrl,
              publicationRequestBody(
                reviewedA,
                reviewAssetsA.map((asset, index) =>
                  index === 0 ? testAsset(asset.name, 'application/octet-stream', asset.bytes) : asset,
                ),
                { reviewId: reviewA.reviewId },
              ),
            ),
          status: 409,
          error: 'review_mismatch',
        },
        {
          name: 'stored review manifest mismatch',
          request: () =>
            postPublicationRequest(
              baseUrl,
              publicationRequestBody(reviewedA, reviewAssetsA, {
                reviewId: seededReviewId,
              }),
            ),
          status: 409,
          error: 'review_mismatch',
        },
      ]
      for (const testCase of mismatchCases) {
        const response = await testCase.request()
        assertJsonError(response, testCase.status, testCase.error)
      }
      assert.deepEqual(await publishedSnapshot(pool), publishedBeforeRejections)
      assert.deepEqual(await reviewSnapshot(pool), reviewsBeforeRejections)
      assert.deepEqual(await assetRows(pool), assetsBeforeRejections)
      assert.equal(
        await readCurrentRevisionPointer(pool, { shopId: SHOP_A, variantId: VARIANT_ID }),
        undefined,
      )

      const forgedReviewMetadata = reviewedVariant({
        reviewedBy: 'Fake Admin',
        reviewedAt: '1999-01-01T00:00:00.000Z',
        reviewNote: 'forged client review note',
      })
      const publishResponse = await postPublicationRequest(
        baseUrl,
        publicationRequestBody(forgedReviewMetadata, reviewAssetsA, {
          reviewId: reviewA.reviewId,
          note: 'client publication note ignored',
        }),
      )
      assert.equal(publishResponse.status, 201, publishResponse.text)
      const published = publishResponse.body as PublicationSummaryResponse
      assert.match(published.revisionId, uuidPattern)
      assert.equal(published.reviewId, reviewA.reviewId)
      assert.equal(published.publishedBy, ACTOR_A)
      assertIsoTimestamp(published.publishedAt)
      assert.equal(published.contentSha256, contentShaA)
      assert.equal(published.assetsSha256, assetsShaA)
      assert.deepEqual(await reviewSnapshot(pool), reviewsBeforeRejections)
      assert.deepEqual(await assetRows(pool), assetsBeforeRejections)
      const storedReview = await pool.query<{
        reviewer: string
        reviewed_at: Date
        content_sha256: string
        assets_sha256: string
      }>(
        `SELECT reviewer, reviewed_at, content_sha256, assets_sha256
           FROM variant_reviews
          WHERE id = $1`,
        [reviewA.reviewId],
      )
      assert.deepEqual(storedReview.rows, [
        {
          reviewer: ACTOR_A,
          reviewed_at: new Date(reviewA.reviewedAt),
          content_sha256: contentShaA,
          assets_sha256: assetsShaA,
        },
      ])
      const storedRevision = await pool.query<{
        content: unknown
        published_by: string
        review_id: string
        published_at: Date
      }>(
        `SELECT content, published_by, review_id, published_at
           FROM published_revisions
          WHERE id = $1`,
        [published.revisionId],
      )
      assert.equal(storedRevision.rows.length, 1)
      assert.equal(storedRevision.rows[0].published_by, ACTOR_A)
      assert.equal(storedRevision.rows[0].review_id, reviewA.reviewId)
      assert.deepEqual(storedRevision.rows[0].content, contentA)
      assert.equal(storedRevision.rows[0].published_at.toISOString(), published.publishedAt)
      assert.notEqual(storedRevision.rows[0].published_at.toISOString(), '1999-01-01T00:00:00.000Z')
      assert.notEqual(new Date(reviewA.reviewedAt).toISOString(), '1999-01-01T00:00:00.000Z')
      assert.equal(
        (await readCurrentRevisionPointer(pool, { shopId: SHOP_A, variantId: VARIANT_ID }))?.revisionId,
        published.revisionId,
      )
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'asset conflicts during publication return 409 and roll back leaving the pointer unchanged',
  { skip },
  async () => {
    await withRevisionEnvironment('publication-conflict', async ({ pool, baseUrl, errors }) => {
      const reviewAssetsA = assetsA()
      const reviewAResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: variantA(), assets: reviewAssetsA }),
      )
      assert.equal(reviewAResponse.status, 201, reviewAResponse.text)
      const reviewA = reviewAResponse.body as RecordedReviewResponse
      const publishAResponse = await postPublicationRequest(
        baseUrl,
        publicationRequestBody(variantA(), reviewAssetsA, { reviewId: reviewA.reviewId }),
      )
      assert.equal(publishAResponse.status, 201, publishAResponse.text)
      const publishedA = publishAResponse.body as PublicationSummaryResponse
      const publishedBefore = await publishedSnapshot(pool)

      const reviewAssetsB = assetsB()
      const variantBValue = variantB()
      const contentB = expectedContentB()
      const manifestB = expectedEffectiveManifest(variantBValue, reviewAssetsB)
      const mediaTypesB = expectedEffectiveMediaTypes(variantBValue, reviewAssetsB)
      const fontV2 = fontAssetV2()
      const extra = reviewAssetsB.find((asset) => asset.name === 'artwork/extra.svg')
      assert.ok(extra)
      const corruptFontBytes = Buffer.from('corrupted stored font bytes')
      await pool.query(
        `INSERT INTO assets (shop_id, sha256, bytes, byte_length)
         VALUES ($1, $2, $3, $4)`,
        [SHOP_A, fontV2.sha256, corruptFontBytes, corruptFontBytes.length],
      )
      await pool.query(
        `INSERT INTO assets (shop_id, sha256, bytes, byte_length)
         VALUES ($1, $2, $3, $4)`,
        [SHOP_A, extra.sha256, extra.bytes, extra.byteLength],
      )
      const seedClient = await pool.connect()
      let seededReviewId: string
      try {
        await seedClient.query('BEGIN')
        const seededReview = await seedClient.query<{ id: string }>(
          `INSERT INTO variant_reviews
             (shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types, reviewer)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, 'seed')
           RETURNING id`,
          [
            SHOP_A,
            VARIANT_ID,
            contentDigest(contentB),
            assetsDigest(manifestB),
            JSON.stringify(manifestB),
            JSON.stringify(mediaTypesB),
          ],
        )
        seededReviewId = seededReview.rows[0].id
        for (const [assetName, assetSha256] of Object.entries(manifestB)) {
          await seedClient.query(
            `INSERT INTO review_assets
               (review_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [seededReviewId, SHOP_A, VARIANT_ID, assetName, assetSha256, mediaTypesB[assetName]],
          )
        }
        await seedClient.query('COMMIT')
      } catch (error) {
        await seedClient.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        seedClient.release()
      }
      const reviewsBeforeConflict = await reviewSnapshot(pool)
      const assetsBeforeConflict = await assetRows(pool)

      const conflictResponse = await postPublicationRequest(
        baseUrl,
        publicationRequestBody(variantBValue, reviewAssetsB, { reviewId: seededReviewId }),
      )
      assertJsonError(conflictResponse, 409, 'asset_conflict')
      assert.deepEqual(await publishedSnapshot(pool), publishedBefore)
      assert.deepEqual(await reviewSnapshot(pool), reviewsBeforeConflict)
      assert.deepEqual(await assetRows(pool), assetsBeforeConflict)
      const pointer = await readCurrentRevisionPointer(pool, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
      })
      assert.ok(pointer)
      assert.equal(pointer.revisionId, publishedA.revisionId)
      const getA = await sendHttp(
        baseUrl,
        `/shops/${SHOP_A}/variants/${VARIANT_ID}/revisions/${publishedA.revisionId}`,
        { method: 'GET', headers: { authorization: `Bearer ${TOKEN_A}` } },
      )
      assert.equal(getA.status, 200, getA.text)
      assert.equal((getA.body as RevisionSnapshotResponse).contentSha256, publishedA.contentSha256)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'published rows are immutable and database triggers reject mismatched revision hashes',
  { skip },
  async () => {
    await withRevisionEnvironment('publication-immutable', async ({ pool, baseUrl, errors }) => {
      const reviewAssets = assetsA()
      const reviewResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: variantA(), assets: reviewAssets }),
      )
      assert.equal(reviewResponse.status, 201, reviewResponse.text)
      const review = reviewResponse.body as RecordedReviewResponse
      const publishResponse = await postPublicationRequest(
        baseUrl,
        publicationRequestBody(variantA(), reviewAssets, { reviewId: review.reviewId }),
      )
      assert.equal(publishResponse.status, 201, publishResponse.text)
      const published = publishResponse.body as PublicationSummaryResponse
      const content = expectedContentA()
      const manifest = expectedEffectiveManifest(variantA(), reviewAssets)
      const mediaTypes = expectedEffectiveMediaTypes(variantA(), reviewAssets)
      const publishedBefore = await publishedSnapshot(pool)
      const assetsBefore = await assetRows(pool)
      const reviewBefore = await reviewSnapshot(pool)

      const markSha = sampleMarkAsset().sha256
      await expectPgError(
        pool,
        `UPDATE published_revisions SET published_by = 'changed' WHERE id = $1`,
        [published.revisionId],
        '23001',
        /append-only/,
      )
      await expectPgError(
        pool,
        'DELETE FROM published_revisions WHERE id = $1',
        [published.revisionId],
        '23001',
        /append-only/,
      )
      await expectPgError(
        pool,
        `UPDATE revision_assets SET asset_sha256 = $1
          WHERE revision_id = $2 AND asset_name = $3`,
        [markSha, published.revisionId, 'fonts/Inter.ttf'],
        '23001',
        /append-only/,
      )
      await expectPgError(
        pool,
        `DELETE FROM revision_assets WHERE revision_id = $1 AND asset_name = $2`,
        [published.revisionId, 'artwork/mark.svg'],
        '23001',
        /append-only/,
      )
      await expectPgError(
        pool,
        `UPDATE assets SET byte_length = byte_length
          WHERE shop_id = $1 AND sha256 = $2`,
        [SHOP_A, markSha],
        '23001',
        /append-only/,
      )
      await expectPgError(
        pool,
        'DELETE FROM assets WHERE shop_id = $1 AND sha256 = $2',
        [SHOP_A, markSha],
        '23001',
        /append-only/,
      )
      await expectPgError(
        pool,
        `INSERT INTO published_revisions
           (shop_id, variant_id, review_id, content, content_sha256, assets_sha256, manifest, media_types, published_by)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8::jsonb, 'tampered')`,
        [
          SHOP_A,
          VARIANT_ID,
          review.reviewId,
          JSON.stringify(content),
          '0'.repeat(64),
          assetsDigest(manifest),
          JSON.stringify(manifest),
          JSON.stringify(mediaTypes),
        ],
        '23514',
        /exact content, assets and reference media types/,
      )
      assert.deepEqual(await publishedSnapshot(pool), publishedBefore)
      assert.deepEqual(await assetRows(pool), assetsBefore)
      assert.deepEqual(await reviewSnapshot(pool), reviewBefore)
      assert.equal(
        (await readCurrentRevisionPointer(pool, { shopId: SHOP_A, variantId: VARIANT_ID }))?.revisionId,
        published.revisionId,
      )
      assert.equal(
        (await readCurrentRevision(pool, { shopId: SHOP_A, variantId: VARIANT_ID }))?.contentSha256,
        published.contentSha256,
      )
      assert.deepEqual(errors, [])
    })
  },
)
