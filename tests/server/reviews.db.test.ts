import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import { test } from 'node:test'
import type { Pool } from 'pg'
import { checkDatabase } from '../../server/db.ts'
import { loadBundledFonts } from '../../server/fonts.ts'
import { createService } from '../../server/http.ts'
import { runMigrations } from '../../server/migrate.ts'
import {
  ACTOR_A,
  EMPTY_MANIFEST_SHA256,
  OTHER_VARIANT_ID,
  REVIEWED_AT,
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  TOKEN_B,
  VARIANT_ID,
  authHeaders,
  closeHttpServer,
  listenOnEphemeralPort,
  merchantAuth,
  reviewPath,
  reviewRequestBody,
  reviewedVariant,
  sampleFontAsset,
  sampleMarkAsset,
  sampleMerchantDraft,
  sendHttp,
  testAsset,
  unreviewedVariant,
  type HttpResponse,
} from './review-fixtures.ts'
import {
  assetsDigest,
  contentDigest,
  createTestDatabase,
  integrationSkipReason,
  sha256Hex,
  sortByCodeUnits,
} from './helpers.ts'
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

type AssetRow = {
  shop_id: string
  sha256: string
  bytes: Buffer
  byte_length: number
  created_at: Date
}

type ReviewRow = {
  id: string
  shop_id: string
  variant_id: string
  content_sha256: string
  assets_sha256: string
  manifest?: unknown
  media_types?: unknown
  reviewer: string
  note: string | null
  reviewed_at: Date
}

type ReviewAssetRow = {
  review_id: string
  shop_id: string
  variant_id: string
  asset_name: string
  asset_sha256: string
  media_type: string
}

type RecordedAssetResponse = {
  name: string
  sha256: string
  byteLength: number
  mediaType: string
}

type RecordedReviewResponse = {
  reviewId: string
  shopId: string
  variantId: string
  reviewer: string
  reviewedAt: string
  note?: string
  contentSha256: string
  assetsSha256: string
  assets: RecordedAssetResponse[]
  manifest: Record<string, string>
}

type ReviewServiceContext = {
  pool: Pool
  baseUrl: string
  errors: string[]
}

async function withReviewService(
  prefix: string,
  run: (context: ReviewServiceContext) => Promise<void>,
): Promise<void> {
  const database = await createTestDatabase(prefix)
  let server: Server | undefined
  try {
    await runMigrations(database.pool)
    const fonts = await loadBundledFonts()
    const errors: string[] = []
    server = createService({
      checkDatabase: () => checkDatabase(database.pool),
      pool: database.pool,
      merchantAuth,
      fonts,
      logger: {
        info: () => {},
        error: (message) => {
          errors.push(message)
        },
      },
    })
    const baseUrl = await listenOnEphemeralPort(server)
    await run({ pool: database.pool, baseUrl, errors })
  } finally {
    if (server) await closeHttpServer(server).catch(() => undefined)
    await database.cleanup()
  }
}

function postReview(
  baseUrl: string,
  body: unknown,
  options: { token?: string; path?: string } = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, options.path ?? reviewPath(), {
    method: 'POST',
    headers: authHeaders(options.token ?? TOKEN_A),
    body: JSON.stringify(body),
  })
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

async function expectAppendOnly(pool: Pool, sql: string, params: unknown[]): Promise<void> {
  try {
    await pool.query(sql, params)
  } catch (error) {
    assert.ok(error instanceof Error)
    const pgError = error as Error & { code?: string }
    assert.equal(pgError.code, '23001')
    assert.match(pgError.message, /append-only/)
    return
  }
  assert.fail(`Expected append-only rejection for ${sql}`)
}

async function seedPublishedState(pool: Pool): Promise<{ revisionId: string; reviewId: string }> {
  const seedContent = {
    units: 'mm',
    variant: VARIANT_ID,
    sector: { innerRadiusMm: 70, outerRadiusMm: 100, sweepDegrees: 120 },
    provenance: { boltCircleDiameterMm: { basis: 'published-specification', valueMm: 110 } },
  }
  const seedBytes = Buffer.from('seed-published-font-bytes')
  const seedSha = sha256Hex(seedBytes)
  const manifest = { 'fonts/Seed.ttf': seedSha }
  const mediaTypes = { 'fonts/Seed.ttf': 'font/ttf' }
  const contentSha = contentDigest(seedContent)
  const assetsSha = assetsDigest(manifest)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('INSERT INTO shops (id) VALUES ($1)', [SHOP_A])
    await client.query('INSERT INTO variants (shop_id, id) VALUES ($1, $2)', [SHOP_A, VARIANT_ID])
    await client.query(
      `INSERT INTO assets (shop_id, sha256, bytes, byte_length)
       VALUES ($1, $2, $3, $4)`,
      [SHOP_A, seedSha, seedBytes, seedBytes.length],
    )
    const review = await client.query<{ id: string }>(
      `INSERT INTO variant_reviews
         (shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types, reviewer)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, 'seed-reviewer')
       RETURNING id`,
      [SHOP_A, VARIANT_ID, contentSha, assetsSha, JSON.stringify(manifest), JSON.stringify(mediaTypes)],
    )
    const reviewId = review.rows[0].id
    await client.query(
      `INSERT INTO review_assets
         (review_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
       VALUES ($1, $2, $3, 'fonts/Seed.ttf', $4, 'font/ttf')`,
      [reviewId, SHOP_A, VARIANT_ID, seedSha],
    )
    const revision = await client.query<{ id: string }>(
      `INSERT INTO published_revisions
         (shop_id, variant_id, review_id, content, content_sha256, assets_sha256, manifest, media_types, published_by)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8::jsonb, 'seed-publisher')
       RETURNING id`,
      [
        SHOP_A,
        VARIANT_ID,
        reviewId,
        JSON.stringify(seedContent),
        contentSha,
        assetsSha,
        JSON.stringify(manifest),
        JSON.stringify(mediaTypes),
      ],
    )
    const revisionId = revision.rows[0].id
    await client.query(
      `INSERT INTO revision_assets
         (revision_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
       VALUES ($1, $2, $3, 'fonts/Seed.ttf', $4, 'font/ttf')`,
      [revisionId, SHOP_A, VARIANT_ID, seedSha],
    )
    await client.query(
      `INSERT INTO published_variants (shop_id, variant_id, current_revision_id)
       VALUES ($1, $2, $3)`,
      [SHOP_A, VARIANT_ID, revisionId],
    )
    await client.query(
      `INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
       VALUES ($1, $2, $3)`,
      [SHOP_A, VARIANT_ID, revisionId],
    )
    await client.query('COMMIT')
    return { revisionId, reviewId }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

async function publishedSnapshot(pool: Pool) {
  const revisionAssets = await pool.query<{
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
  return {
    revisions: (
      await pool.query(
        `SELECT id, shop_id, variant_id, review_id, content, content_sha256, assets_sha256,
                manifest, media_types, published_by, published_at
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

test(
  'records an authenticated review with exact bytes, scoped rows and server metadata',
  { skip },
  async () => {
    await withReviewService('review-record', async ({ pool, baseUrl, errors }) => {
      const mark = sampleMarkAsset()
      const font = sampleFontAsset()
      const reviewed = reviewedVariant({
        reviewedBy: 'Mia',
        reviewedAt: REVIEWED_AT,
        reviewNote: 'Old client review note',
      })
      const expectedContent = {
        kind: 'merchant-variant',
        version: 1,
        units: 'mm',
        preset: sampleMerchantDraft(),
        finishId: 'satin',
      }
      const expectedAssets = expectedEffectiveAssets(reviewed, [mark, font])
      const expectedManifest = expectedEffectiveManifest(reviewed, [mark, font])
      const expectedMediaTypes = expectedEffectiveMediaTypes(reviewed, [mark, font])
      const body = reviewRequestBody({
        variant: reviewed,
        shopId: SHOP_A,
        variantId: VARIANT_ID,
        assets: [mark, font],
        note: '  Checked against the reference photo  ',
      })

      const before = Date.now()
      const response = await postReview(baseUrl, body)
      const after = Date.now()
      assert.equal(response.status, 201, response.text)
      assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
      assert.equal(response.headers['cache-control'], 'no-store')
      const recorded = response.body as RecordedReviewResponse
      assert.match(recorded.reviewId, uuidPattern)
      assert.equal(recorded.shopId, SHOP_A)
      assert.equal(recorded.variantId, VARIANT_ID)
      assert.equal(recorded.reviewer, ACTOR_A)
      assert.notEqual(recorded.reviewer, 'Mia')
      assert.notEqual(recorded.reviewedAt, REVIEWED_AT)
      assert.equal(new Date(recorded.reviewedAt).toISOString(), recorded.reviewedAt)
      const recordedAt = Date.parse(recorded.reviewedAt)
      assert.ok(recordedAt >= before - 1000 && recordedAt <= after + 1000)
      assert.equal(recorded.note, 'Checked against the reference photo')
      assert.equal(recorded.contentSha256, contentDigest(expectedContent))
      assert.equal(recorded.assetsSha256, assetsDigest(expectedManifest))
      assert.deepEqual(
        recorded.assets,
        expectedAssets.map((asset) => ({
          name: asset.name,
          sha256: asset.sha256,
          byteLength: asset.byteLength,
          mediaType: asset.mediaType,
        })),
      )
      assert.deepEqual(Object.keys(recorded.manifest), Object.keys(expectedManifest))
      assert.deepEqual(recorded.manifest, expectedManifest)

      const shops = await pool.query<{ id: string }>('SELECT id FROM shops ORDER BY id')
      assert.deepEqual(shops.rows, [{ id: SHOP_A }])
      const variants = await pool.query<{ shop_id: string; id: string }>(
        'SELECT shop_id, id FROM variants ORDER BY shop_id, id',
      )
      assert.deepEqual(variants.rows, [{ shop_id: SHOP_A, id: VARIANT_ID }])

      const assets = await pool.query<AssetRow>(
        `SELECT shop_id, sha256, bytes, byte_length, created_at
           FROM assets
          ORDER BY sha256`,
      )
      assert.equal(assets.rows.length, expectedAssets.length)
      for (const asset of expectedAssets) {
        const row = assets.rows.find((candidate) => candidate.sha256 === asset.sha256)
        assert.ok(row, `Missing stored asset ${asset.name}`)
        assert.equal(row.shop_id, SHOP_A)
        assert.equal(row.byte_length, asset.byteLength)
        assert.ok(Buffer.from(row.bytes).equals(asset.bytes))
        assert.equal(Buffer.from(row.bytes).length, asset.byteLength)
      }

      const reviews = await pool.query<ReviewRow>(
        `SELECT id, shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types,
                reviewer, note, reviewed_at
           FROM variant_reviews`,
      )
      assert.equal(reviews.rows.length, 1)
      const reviewRow = reviews.rows[0]
      assert.equal(reviewRow.id, recorded.reviewId)
      assert.equal(reviewRow.shop_id, SHOP_A)
      assert.equal(reviewRow.variant_id, VARIANT_ID)
      assert.equal(reviewRow.content_sha256, contentDigest(expectedContent))
      assert.equal(reviewRow.assets_sha256, assetsDigest(expectedManifest))
      assert.deepEqual(reviewRow.manifest, expectedManifest)
      assert.deepEqual(reviewRow.media_types, expectedMediaTypes)
      assert.equal(reviewRow.reviewer, ACTOR_A)
      assert.equal(reviewRow.note, 'Checked against the reference photo')
      assert.equal(reviewRow.reviewed_at.toISOString(), recorded.reviewedAt)

      const reviewAssets = await pool.query<ReviewAssetRow>(
        `SELECT review_id, shop_id, variant_id, asset_name, asset_sha256, media_type
           FROM review_assets`,
      )
      assert.deepEqual(
        sortByCodeUnits(reviewAssets.rows, (row) => row.asset_name),
        sortByCodeUnits(Object.entries(expectedManifest), ([asset_name]) => asset_name).map(
          ([asset_name, asset_sha256]) => ({
            review_id: recorded.reviewId,
            shop_id: SHOP_A,
            variant_id: VARIANT_ID,
            asset_name,
            asset_sha256,
            media_type: expectedMediaTypes[asset_name],
          }),
        ),
      )
      assert.deepEqual(await tableCounts(pool), {
        ...zeroCounts,
        shops: 1,
        variants: 1,
        assets: expectedAssets.length,
        variant_reviews: 1,
        review_assets: Object.keys(expectedManifest).length,
      })
      assert.deepEqual(errors, [])
    })
  },
)

test('repeated reviews share immutable assets and append new scoped reviews', { skip }, async () => {
  await withReviewService('review-repeat', async ({ pool, baseUrl, errors }) => {
    const reviewed = reviewedVariant({ reviewedBy: 'Mia', reviewedAt: REVIEWED_AT })
    const font = sampleFontAsset()
    const firstBody = reviewRequestBody({ variant: reviewed, assets: [font], note: '   ' })
    const firstResponse = await postReview(baseUrl, firstBody)
    assert.equal(firstResponse.status, 201, firstResponse.text)
    const first = firstResponse.body as RecordedReviewResponse
    assert.equal(Object.hasOwn(first, 'note'), false)
    assert.equal(first.reviewer, ACTOR_A)
    const firstEffectiveAssets = expectedEffectiveAssets(reviewed, [font])
    const firstManifest = expectedEffectiveManifest(reviewed, [font])
    const firstMediaTypes = expectedEffectiveMediaTypes(reviewed, [font])
    const firstAssetsSha = assetsDigest(firstManifest)
    assert.equal(first.assetsSha256, firstAssetsSha)
    assert.equal(
      first.contentSha256,
      contentDigest({
        kind: 'merchant-variant',
        version: 1,
        units: 'mm',
        preset: sampleMerchantDraft(),
        finishId: 'satin',
      }),
    )
    assert.deepEqual(
      first.assets,
      firstEffectiveAssets.map((asset) => ({
        name: asset.name,
        sha256: asset.sha256,
        byteLength: asset.byteLength,
        mediaType: asset.mediaType,
      })),
    )

    const assetsBefore = await pool.query<AssetRow>(
      `SELECT shop_id, sha256, bytes, byte_length, created_at
           FROM assets
          ORDER BY sha256`,
    )
    assert.equal(assetsBefore.rows.length, firstEffectiveAssets.length)

    const duplicateName = testAsset('fonts/Inter-copy.ttf', 'font/ttf', font.bytes)
    const secondReviewed = reviewedVariant({
      reviewedBy: 'Other Person',
      reviewedAt: '2026-12-23T11:00:00.000Z',
      reviewNote: 'Other client note',
    })
    const secondResponse = await postReview(
      baseUrl,
      reviewRequestBody({
        variant: secondReviewed,
        assets: [font, duplicateName],
        note: '  Second look  ',
      }),
    )
    assert.equal(secondResponse.status, 201, secondResponse.text)
    const second = secondResponse.body as RecordedReviewResponse
    assert.match(second.reviewId, uuidPattern)
    assert.notEqual(second.reviewId, first.reviewId)
    assert.equal(second.reviewer, ACTOR_A)
    assert.equal(second.note, 'Second look')
    assert.equal(second.contentSha256, first.contentSha256)
    const secondEffectiveAssets = expectedEffectiveAssets(secondReviewed, [font, duplicateName])
    const secondManifest = expectedEffectiveManifest(secondReviewed, [font, duplicateName])
    const secondMediaTypes = expectedEffectiveMediaTypes(secondReviewed, [font, duplicateName])
    assert.equal(second.assetsSha256, assetsDigest(secondManifest))
    assert.notEqual(second.assetsSha256, first.assetsSha256)
    assert.deepEqual(
      second.assets.map((asset) => asset.name),
      secondEffectiveAssets.map((asset) => asset.name),
    )
    assert.deepEqual(
      second.assets,
      secondEffectiveAssets.map((asset) => ({
        name: asset.name,
        sha256: asset.sha256,
        byteLength: asset.byteLength,
        mediaType: asset.mediaType,
      })),
    )
    assert.deepEqual(Object.keys(second.manifest), Object.keys(secondManifest))
    assert.deepEqual(second.manifest, secondManifest)

    const thirdResponse = await postReview(baseUrl, firstBody)
    assert.equal(thirdResponse.status, 201, thirdResponse.text)
    const third = thirdResponse.body as RecordedReviewResponse
    assert.match(third.reviewId, uuidPattern)
    assert.equal(new Set([first.reviewId, second.reviewId, third.reviewId]).size, 3)
    assert.equal(third.contentSha256, first.contentSha256)
    assert.equal(third.assetsSha256, first.assetsSha256)
    assert.equal(third.reviewer, ACTOR_A)
    assert.equal(Object.hasOwn(third, 'note'), false)
    assert.deepEqual(third.assets, first.assets)
    assert.deepEqual(third.manifest, first.manifest)

    const assetsAfter = await pool.query<AssetRow>(
      `SELECT shop_id, sha256, bytes, byte_length, created_at
           FROM assets
          ORDER BY sha256`,
    )
    assert.deepEqual(assetsAfter.rows, assetsBefore.rows)

    const reviews = await pool.query<ReviewRow>(
      `SELECT id, shop_id, variant_id, content_sha256, assets_sha256, reviewer, note, reviewed_at
           FROM variant_reviews
          ORDER BY reviewed_at, id`,
    )
    assert.equal(reviews.rows.length, 3)
    const byId = new Map(reviews.rows.map((row) => [row.id, row]))
    assert.equal(byId.get(first.reviewId)?.note, null)
    assert.equal(byId.get(first.reviewId)?.reviewer, ACTOR_A)
    assert.equal(byId.get(first.reviewId)?.assets_sha256, firstAssetsSha)
    assert.equal(byId.get(second.reviewId)?.note, 'Second look')
    assert.equal(byId.get(second.reviewId)?.reviewer, ACTOR_A)
    assert.equal(byId.get(second.reviewId)?.assets_sha256, second.assetsSha256)
    assert.equal(byId.get(third.reviewId)?.note, null)
    assert.equal(byId.get(third.reviewId)?.assets_sha256, firstAssetsSha)
    for (const row of reviews.rows) {
      assert.equal(row.shop_id, SHOP_A)
      assert.equal(row.variant_id, VARIANT_ID)
      assert.equal(row.content_sha256, first.contentSha256)
    }

    const reviewAssets = await pool.query<ReviewAssetRow>(
      `SELECT review_id, shop_id, variant_id, asset_name, asset_sha256, media_type
           FROM review_assets
          ORDER BY asset_name, review_id`,
    )
    const expectedReviewAssetCount =
      Object.keys(firstManifest).length * 2 + Object.keys(secondManifest).length
    assert.equal(reviewAssets.rows.length, expectedReviewAssetCount)
    for (const row of reviewAssets.rows) {
      assert.equal(row.shop_id, SHOP_A)
      assert.equal(row.variant_id, VARIANT_ID)
    }
    const manifestFor = (reviewId: string) => (reviewId === second.reviewId ? secondManifest : firstManifest)
    const mediaTypesForReview = (reviewId: string) =>
      reviewId === second.reviewId ? secondMediaTypes : firstMediaTypes
    for (const row of reviewAssets.rows) {
      assert.equal(
        manifestFor(row.review_id)[row.asset_name],
        row.asset_sha256,
        `${row.review_id}/${row.asset_name}`,
      )
      assert.equal(
        mediaTypesForReview(row.review_id)[row.asset_name],
        row.media_type,
        `${row.review_id}/${row.asset_name}`,
      )
    }
    const namesFor = (reviewId: string) =>
      reviewAssets.rows
        .filter((row) => row.review_id === reviewId)
        .map((row) => row.asset_name)
        .sort()
    assert.deepEqual(namesFor(first.reviewId), Object.keys(firstManifest).sort())
    assert.deepEqual(namesFor(second.reviewId), Object.keys(secondManifest).sort())
    assert.deepEqual(namesFor(third.reviewId), Object.keys(firstManifest).sort())
    assert.deepEqual(await tableCounts(pool), {
      ...zeroCounts,
      shops: 1,
      variants: 1,
      assets: firstEffectiveAssets.length,
      variant_reviews: 3,
      review_assets: expectedReviewAssetCount,
    })
    assert.deepEqual(errors, [])
  })
})

test(
  'records reviews with empty or omitted asset manifests using the canonical empty digest',
  { skip },
  async () => {
    await withReviewService('review-empty', async ({ pool, baseUrl, errors }) => {
      const noFontDraft = sampleMerchantDraft()
      noFontDraft.startingLayers = []
      const reviewed = reviewedVariant({ draft: noFontDraft })
      const expectedContentSha = contentDigest({
        kind: 'merchant-variant',
        version: 1,
        units: 'mm',
        preset: noFontDraft,
        finishId: 'satin',
      })
      const omitted = await postReview(baseUrl, { variant: reviewed })
      assert.equal(omitted.status, 201, omitted.text)
      const first = omitted.body as RecordedReviewResponse
      assert.deepEqual(first.assets, [])
      assert.deepEqual(first.manifest, {})
      assert.equal(first.assetsSha256, EMPTY_MANIFEST_SHA256)
      assert.equal(first.contentSha256, expectedContentSha)
      assert.equal(Object.hasOwn(first, 'note'), false)

      const explicit = await postReview(
        baseUrl,
        reviewRequestBody({
          variant: reviewedVariant({ draft: noFontDraft, finishId: 'black' }),
          assets: [],
        }),
      )
      assert.equal(explicit.status, 201, explicit.text)
      const second = explicit.body as RecordedReviewResponse
      assert.deepEqual(second.assets, [])
      assert.deepEqual(second.manifest, {})
      assert.equal(second.assetsSha256, EMPTY_MANIFEST_SHA256)
      assert.notEqual(second.reviewId, first.reviewId)

      const reviews = await pool.query<ReviewRow>(
        `SELECT id, shop_id, variant_id, content_sha256, assets_sha256, reviewer, note, reviewed_at
           FROM variant_reviews`,
      )
      assert.equal(reviews.rows.length, 2)
      for (const row of reviews.rows) {
        assert.equal(row.shop_id, SHOP_A)
        assert.equal(row.variant_id, VARIANT_ID)
        assert.equal(row.assets_sha256, EMPTY_MANIFEST_SHA256)
        assert.equal(row.reviewer, ACTOR_A)
        assert.equal(row.note, null)
      }
      assert.deepEqual(await tableCounts(pool), {
        ...zeroCounts,
        shops: 1,
        variants: 1,
        variant_reviews: 2,
      })
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'rejects unauthorized, mismatched and invalid review requests without writing rows',
  { skip },
  async () => {
    await withReviewService('review-reject', async ({ pool, baseUrl, errors }) => {
      const reviewed = reviewedVariant()
      const validBody = reviewRequestBody({
        variant: reviewed,
        assets: [sampleFontAsset()],
        note: 'should not persist',
      })
      const brokenGeometry = structuredClone(reviewed)
      brokenGeometry.preset.surface.reference = {
        pixels: [
          { x: 100, y: 100 },
          { x: 100, y: 100 },
        ],
        mm: 110,
      }
      const stale = structuredClone(reviewed)
      const staleCaption = stale.preset.startingLayers[0].layer
      if (staleCaption.type !== 'text') throw new Error('Fixture must contain a text caption.')
      staleCaption.text = 'ALPINE CREW'
      const outsideDraft = sampleMerchantDraft()
      const outsideCaption = outsideDraft.startingLayers[0].layer
      if (outsideCaption.type !== 'text') throw new Error('Fixture must contain a text caption.')
      outsideCaption.y = -40
      const outside = reviewedVariant({ draft: outsideDraft })
      const otherIdentity = reviewedVariant({
        draft: sampleMerchantDraft({ variantId: OTHER_VARIANT_ID }),
      })

      type Rejection = {
        name: string
        request: () => Promise<HttpResponse>
        status: number
        error: string
        issuePath?: string
        messagePattern?: RegExp
        blocker?: string
      }
      const jsonBody = JSON.stringify(validBody)
      const rejections: Rejection[] = [
        {
          name: 'missing authorization',
          request: () =>
            sendHttp(baseUrl, reviewPath(), {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: jsonBody,
            }),
          status: 401,
          error: 'unauthorized',
        },
        {
          name: 'unknown token',
          request: () => postReview(baseUrl, validBody, { token: 'unknown-token' }),
          status: 401,
          error: 'unauthorized',
        },
        {
          name: 'malformed authorization',
          request: () =>
            sendHttp(baseUrl, reviewPath(), {
              method: 'POST',
              headers: { authorization: `Basic ${TOKEN_A}`, 'content-type': 'application/json' },
              body: jsonBody,
            }),
          status: 401,
          error: 'unauthorized',
        },
        {
          name: 'token for another shop',
          request: () => postReview(baseUrl, validBody, { token: TOKEN_B }),
          status: 403,
          error: 'forbidden',
        },
        {
          name: 'body shopId mismatch',
          request: () => postReview(baseUrl, { ...validBody, shopId: SHOP_B }),
          status: 403,
          error: 'forbidden',
        },
        {
          name: 'body variantId mismatch',
          request: () => postReview(baseUrl, { ...validBody, variantId: OTHER_VARIANT_ID }),
          status: 403,
          error: 'forbidden',
        },
        {
          name: 'preset variant identity mismatch',
          request: () => postReview(baseUrl, reviewRequestBody({ variant: otherIdentity })),
          status: 403,
          error: 'forbidden',
        },
        {
          name: 'wrong content type',
          request: () =>
            sendHttp(baseUrl, reviewPath(), {
              method: 'POST',
              headers: { authorization: `Bearer ${TOKEN_A}`, 'content-type': 'text/plain' },
              body: jsonBody,
            }),
          status: 415,
          error: 'unsupported_media_type',
        },
        {
          name: 'invalid JSON',
          request: () =>
            sendHttp(baseUrl, reviewPath(), {
              method: 'POST',
              headers: authHeaders(),
              body: '{',
            }),
          status: 400,
          error: 'invalid_json',
        },
        {
          name: 'invalid request schema',
          request: () =>
            postReview(baseUrl, {
              variant: reviewed,
              assets: [{ name: 'bad.txt', mediaType: 'text/plain', contentBase64: 'AB==' }],
            }),
          status: 400,
          error: 'invalid_request',
          issuePath: 'assets.0.contentBase64',
        },
        {
          name: 'invalid structural variant',
          request: () =>
            postReview(baseUrl, { variant: { kind: 'merchant-variant', version: 1, units: 'mm' } }),
          status: 400,
          error: 'invalid_variant',
          messagePattern: /preset/i,
        },
        {
          name: 'invalid stored geometry',
          request: () => postReview(baseUrl, { variant: brokenGeometry }),
          status: 400,
          error: 'invalid_variant',
          messagePattern: /calibration/i,
        },
        {
          name: 'unreviewed variant',
          request: () => postReview(baseUrl, { variant: unreviewedVariant() }),
          status: 422,
          error: 'publication_ineligible',
          blocker: 'review-required',
        },
        {
          name: 'stale review',
          request: () => postReview(baseUrl, { variant: stale }),
          status: 422,
          error: 'publication_ineligible',
          blocker: 'review-stale',
        },
        {
          name: 'example outside area',
          request: () => postReview(baseUrl, { variant: outside }),
          status: 422,
          error: 'publication_ineligible',
          blocker: 'example-artwork',
        },
      ]

      for (const rejection of rejections) {
        const response = await rejection.request()
        assert.equal(response.status, rejection.status, rejection.name)
        assert.equal(response.headers['content-type'], 'application/json; charset=utf-8', rejection.name)
        assert.equal(response.headers['cache-control'], 'no-store', rejection.name)
        const body = response.body as {
          error: string
          message?: unknown
          issues?: { path?: unknown; message?: unknown }[]
          blockers?: { code?: unknown; message?: unknown }[]
          advisories?: { code?: unknown; message?: unknown }[]
        }
        assert.equal(body.error, rejection.error, rejection.name)
        if (rejection.blocker) {
          assert.deepEqual(Object.keys(body).sort(), ['advisories', 'blockers', 'error'], rejection.name)
          assert.ok(Array.isArray(body.blockers), rejection.name)
          assert.ok(Array.isArray(body.advisories), rejection.name)
          assert.ok(
            body.blockers.some(
              (issue) =>
                issue.code === rejection.blocker &&
                typeof issue.message === 'string' &&
                issue.message.length > 0,
            ),
            rejection.name,
          )
          for (const issue of [...body.blockers, ...body.advisories]) {
            assert.equal(typeof issue.code, 'string', rejection.name)
            assert.equal(typeof issue.message, 'string', rejection.name)
            assert.ok((issue.message as string).length > 0, rejection.name)
          }
        } else if (rejection.issuePath) {
          assert.deepEqual(Object.keys(body).sort(), ['error', 'issues'], rejection.name)
          assert.ok(Array.isArray(body.issues), rejection.name)
          assert.ok(body.issues.length > 0, rejection.name)
          assert.ok(
            body.issues.some(
              (issue) =>
                issue.path === rejection.issuePath &&
                typeof issue.message === 'string' &&
                issue.message.length > 0,
            ),
            rejection.name,
          )
        } else if (rejection.messagePattern) {
          assert.deepEqual(Object.keys(body).sort(), ['error', 'message'], rejection.name)
          assert.equal(typeof body.message, 'string', rejection.name)
          assert.match(body.message as string, rejection.messagePattern, rejection.name)
        } else {
          assert.deepEqual(response.body, { error: rejection.error }, rejection.name)
        }
      }
      assert.deepEqual(await tableCounts(pool), zeroCounts)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'asset conflicts return 409 and roll back partial scope, assets, reviews and manifests',
  { skip },
  async () => {
    await withReviewService('review-conflict', async ({ pool, baseUrl, errors }) => {
      const shared = testAsset('shared/bytes.bin', 'text/plain', Buffer.from('shared asset bytes'))
      const baselineResponse = await postReview(
        baseUrl,
        reviewRequestBody({ variant: reviewedVariant(), assets: [shared], note: 'baseline' }),
      )
      assert.equal(baselineResponse.status, 201, baselineResponse.text)
      const baseline = baselineResponse.body as RecordedReviewResponse
      const baselineVariant = reviewedVariant()
      const baselineEffectiveAssets = expectedEffectiveAssets(baselineVariant, [shared])
      const baselineManifest = expectedEffectiveManifest(baselineVariant, [shared])
      const baselineCounts: TableCounts = {
        ...zeroCounts,
        shops: 1,
        variants: 1,
        assets: baselineEffectiveAssets.length,
        variant_reviews: 1,
        review_assets: Object.keys(baselineManifest).length,
      }
      assert.deepEqual(await tableCounts(pool), baselineCounts)
      const baselineMediaTypes = expectedEffectiveMediaTypes(baselineVariant, [shared])

      const conflicting = testAsset('shared/bytes-conflict.bin', 'application/json', shared.bytes)
      const allowedVariant = reviewedVariant()
      const allowedManifest = expectedEffectiveManifest(allowedVariant, [conflicting])
      const allowedMediaTypes = expectedEffectiveMediaTypes(allowedVariant, [conflicting])
      const allowedResponse = await postReview(
        baseUrl,
        reviewRequestBody({
          variant: allowedVariant,
          assets: [conflicting],
          note: 'different media type reference allowed',
        }),
      )
      assert.equal(allowedResponse.status, 201, allowedResponse.text)
      const allowed = allowedResponse.body as RecordedReviewResponse
      assert.equal(allowed.assetsSha256, assetsDigest(allowedManifest))
      assert.equal(allowed.manifest['shared/bytes-conflict.bin'], shared.sha256)
      assert.equal(allowed.assets[0].mediaType, 'application/json')
      assert.deepEqual(allowed.manifest, allowedManifest)
      const countsAfterAllowed: TableCounts = {
        ...baselineCounts,
        variant_reviews: 2,
        review_assets: Object.keys(baselineManifest).length * 2,
      }
      assert.deepEqual(await tableCounts(pool), countsAfterAllowed)

      const reviewAssetsAfterAllowed = await pool.query<ReviewAssetRow>(
        `SELECT review_id, shop_id, variant_id, asset_name, asset_sha256, media_type
           FROM review_assets`,
      )
      const expectedReviewAssetRows = sortByCodeUnits(
        [
          ...Object.entries(baselineManifest).map(([asset_name, asset_sha256]) => ({
            review_id: baseline.reviewId,
            shop_id: SHOP_A,
            variant_id: VARIANT_ID,
            asset_name,
            asset_sha256,
            media_type: baselineMediaTypes[asset_name],
          })),
          ...Object.entries(allowedManifest).map(([asset_name, asset_sha256]) => ({
            review_id: allowed.reviewId,
            shop_id: SHOP_A,
            variant_id: VARIANT_ID,
            asset_name,
            asset_sha256,
            media_type: allowedMediaTypes[asset_name],
          })),
        ],
        (row) => `${row.review_id}\0${row.asset_name}`,
      )
      assert.deepEqual(
        sortByCodeUnits(reviewAssetsAfterAllowed.rows, (row) => `${row.review_id}\0${row.asset_name}`),
        expectedReviewAssetRows,
      )
      assert.equal(
        reviewAssetsAfterAllowed.rows.find(
          (row) => row.review_id === allowed.reviewId && row.asset_name === conflicting.name,
        )?.media_type,
        'application/json',
      )
      assert.equal(
        reviewAssetsAfterAllowed.rows.find(
          (row) => row.review_id === baseline.reviewId && row.asset_name === shared.name,
        )?.media_type,
        'text/plain',
      )

      const sharedBefore = await pool.query<AssetRow>(
        `SELECT shop_id, sha256, bytes, byte_length, created_at
           FROM assets
          ORDER BY sha256`,
      )
      assert.equal(sharedBefore.rows.length, baselineEffectiveAssets.length)

      const corruptTarget = testAsset(
        'notes/corrupt-target.txt',
        'text/plain',
        Buffer.from('requested exact bytes'),
      )
      const corruptStoredBytes = Buffer.from('corrupted stored bytes')
      await pool.query(
        `INSERT INTO assets (shop_id, sha256, bytes, byte_length)
         VALUES ($1, $2, $3, $4)`,
        [SHOP_A, corruptTarget.sha256, corruptStoredBytes, corruptStoredBytes.length],
      )
      const assetsBeforeConflict = await pool.query<AssetRow>(
        `SELECT shop_id, sha256, bytes, byte_length, created_at
           FROM assets
          ORDER BY sha256`,
      )
      const countsBeforeConflict = await tableCounts(pool)
      assert.equal(countsBeforeConflict.assets, baselineEffectiveAssets.length + 1)

      let newAsset = testAsset(
        'notes/before-conflict.txt',
        'text/plain',
        Buffer.from('new asset before conflict 0'),
      )
      for (let counter = 1; newAsset.sha256 > corruptTarget.sha256; counter += 1) {
        newAsset = testAsset(
          'notes/before-conflict.txt',
          'text/plain',
          Buffer.from(`new asset before conflict ${counter}`),
        )
      }
      const otherVariant = reviewedVariant({
        draft: sampleMerchantDraft({ variantId: OTHER_VARIANT_ID }),
      })
      const conflictOnNewVariant = await postReview(
        baseUrl,
        reviewRequestBody({
          variant: otherVariant,
          assets: [newAsset, corruptTarget],
          note: 'must roll back',
        }),
        { path: reviewPath(SHOP_A, OTHER_VARIANT_ID) },
      )
      assertJsonError(conflictOnNewVariant, 409, 'asset_conflict')
      assert.deepEqual(await tableCounts(pool), countsBeforeConflict)
      assert.deepEqual(
        (
          await pool.query<AssetRow>(
            `SELECT shop_id, sha256, bytes, byte_length, created_at
               FROM assets
              ORDER BY sha256`,
          )
        ).rows,
        assetsBeforeConflict.rows,
      )

      let newAsset2 = testAsset(
        'notes/before-conflict-2.txt',
        'text/plain',
        Buffer.from('second new asset before conflict 0'),
      )
      for (let counter = 1; newAsset2.sha256 > corruptTarget.sha256; counter += 1) {
        newAsset2 = testAsset(
          'notes/before-conflict-2.txt',
          'text/plain',
          Buffer.from(`second new asset before conflict ${counter}`),
        )
      }
      const conflictOnExistingVariant = await postReview(
        baseUrl,
        reviewRequestBody({
          variant: reviewedVariant(),
          assets: [newAsset2, corruptTarget],
          note: 'must roll back without adding a review',
        }),
      )
      assertJsonError(conflictOnExistingVariant, 409, 'asset_conflict')
      assert.deepEqual(await tableCounts(pool), countsBeforeConflict)
      assert.deepEqual(
        (
          await pool.query<AssetRow>(
            `SELECT shop_id, sha256, bytes, byte_length, created_at
               FROM assets
              ORDER BY sha256`,
          )
        ).rows,
        assetsBeforeConflict.rows,
      )
      const reviews = await pool.query<{ id: string; note: string | null }>(
        'SELECT id, note FROM variant_reviews ORDER BY id',
      )
      assert.deepEqual(
        reviews.rows.sort((left, right) => left.id.localeCompare(right.id)),
        [
          { id: baseline.reviewId, note: 'baseline' },
          { id: allowed.reviewId, note: 'different media type reference allowed' },
        ].sort((left, right) => left.id.localeCompare(right.id)),
      )
      const variants = await pool.query<{ id: string }>('SELECT id FROM variants ORDER BY id')
      assert.deepEqual(variants.rows, [{ id: VARIANT_ID }])
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'leaves published tables unchanged and keeps recorded rows and migrations immutable',
  { skip },
  async () => {
    await withReviewService('review-published', async ({ pool, baseUrl, errors }) => {
      const seeded = await seedPublishedState(pool)
      const before = await publishedSnapshot(pool)
      const reviewAsset = testAsset('fonts/Review.ttf', 'font/ttf', Buffer.from('new review font bytes'))
      const reviewed = reviewedVariant()
      const response = await postReview(
        baseUrl,
        reviewRequestBody({ variant: reviewed, assets: [reviewAsset], note: 'T2 review' }),
      )
      assert.equal(response.status, 201, response.text)
      const recorded = response.body as RecordedReviewResponse
      assert.notEqual(recorded.reviewId, seeded.reviewId)
      assert.equal(recorded.reviewer, ACTOR_A)
      assert.equal(recorded.note, 'T2 review')
      assert.equal(
        recorded.contentSha256,
        contentDigest({
          kind: 'merchant-variant',
          version: 1,
          units: 'mm',
          preset: sampleMerchantDraft(),
          finishId: 'satin',
        }),
      )
      const expectedAssets = expectedEffectiveAssets(reviewed, [reviewAsset])
      const expectedManifest = expectedEffectiveManifest(reviewed, [reviewAsset])
      assert.equal(recorded.assetsSha256, assetsDigest(expectedManifest))

      const after = await publishedSnapshot(pool)
      assert.deepEqual(after, before)
      assert.deepEqual(
        (after.pointers as { current_revision_id: string }[]).map((row) => row.current_revision_id),
        [seeded.revisionId],
      )
      assert.deepEqual(await tableCounts(pool), {
        ...zeroCounts,
        shops: 1,
        variants: 1,
        assets: 1 + expectedAssets.length,
        variant_reviews: 2,
        review_assets: 1 + Object.keys(expectedManifest).length,
        published_revisions: 1,
        revision_assets: 1,
        published_variants: 1,
        shopper_sessions: 1,
      })

      const reviewBefore = await pool.query<ReviewRow>(
        `SELECT id, shop_id, variant_id, content_sha256, assets_sha256, reviewer, note, reviewed_at
           FROM variant_reviews
          WHERE id = $1`,
        [recorded.reviewId],
      )
      const assetBefore = await pool.query<AssetRow>(
        `SELECT shop_id, sha256, bytes, byte_length, created_at
           FROM assets
          WHERE sha256 = $1`,
        [reviewAsset.sha256],
      )
      assert.equal(reviewBefore.rows.length, 1)
      assert.equal(assetBefore.rows.length, 1)
      await expectAppendOnly(pool, "UPDATE variant_reviews SET note = 'changed' WHERE id = $1", [
        recorded.reviewId,
      ])
      await expectAppendOnly(pool, 'DELETE FROM variant_reviews WHERE id = $1', [recorded.reviewId])
      await expectAppendOnly(
        pool,
        `UPDATE review_assets SET asset_sha256 = $1 WHERE review_id = $2 AND asset_name = $3`,
        [sha256Hex('other'), recorded.reviewId, reviewAsset.name],
      )
      await expectAppendOnly(pool, 'DELETE FROM review_assets WHERE review_id = $1 AND asset_name = $2', [
        recorded.reviewId,
        reviewAsset.name,
      ])
      await expectAppendOnly(
        pool,
        `UPDATE assets SET byte_length = byte_length
          WHERE shop_id = $1 AND sha256 = $2`,
        [SHOP_A, reviewAsset.sha256],
      )
      await expectAppendOnly(pool, 'DELETE FROM assets WHERE shop_id = $1 AND sha256 = $2', [
        SHOP_A,
        reviewAsset.sha256,
      ])
      const reviewAfter = await pool.query<ReviewRow>(
        `SELECT id, shop_id, variant_id, content_sha256, assets_sha256, reviewer, note, reviewed_at
           FROM variant_reviews
          WHERE id = $1`,
        [recorded.reviewId],
      )
      const assetAfter = await pool.query<AssetRow>(
        `SELECT shop_id, sha256, bytes, byte_length, created_at
           FROM assets
          WHERE sha256 = $1`,
        [reviewAsset.sha256],
      )
      assert.deepEqual(reviewAfter.rows, reviewBefore.rows)
      assert.deepEqual(assetAfter.rows, assetBefore.rows)

      const migrations = await runMigrations(pool)
      assert.deepEqual(
        migrations.map((result) => [result.version, result.applied]),
        [
          ['001', false],
          ['002', false],
          ['003', false],
        ],
      )
      const ledger = await pool.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM schema_migrations',
      )
      assert.equal(ledger.rows[0].count, 3)
      assert.deepEqual(errors, [])
    })
  },
)
