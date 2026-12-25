import assert from 'node:assert/strict'
import { request as httpRequest } from 'node:http'
import { test } from 'node:test'
import { parse as parseFont } from 'opentype.js'
import type { Pool } from 'pg'
import { closeDatabase } from '../../server/db.ts'
import { bundledFontAssetName, loadBundledFontBundle, type BundledFontBundle } from '../../server/fonts.ts'
import { runMigrations } from '../../server/migrate.ts'
import { readCurrentRevisionPointer } from '../../server/revisions.ts'
import { assetsDigest, contentDigest, integrationSkipReason, sortByCodeUnits } from './helpers.ts'
import {
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  VARIANT_ID,
  authHeaders,
  expectedVariantContent,
  reviewRequestBody,
  reviewedVariant,
  sampleMerchantDraft,
  sendHttp,
  testAsset,
  type HttpResponse,
  type TestAsset,
} from './review-fixtures.ts'
import {
  assetsA,
  assetsB,
  createRevisionSchema,
  expectedContentA,
  expectedContentB,
  expectedRevisionSnapshot,
  openRevisionService,
  postPublicationRequest,
  postReviewRequest,
  publicationRequestBody,
  revisionPath,
  variantA,
  variantB,
  withRevisionEnvironment,
  type PublicationSummaryResponse,
  type RecordedReviewResponse,
  type RevisionService,
  type RevisionSnapshotResponse,
} from './revision-fixtures.ts'
import {
  expectedBundledFontAsset,
  expectedChangedEffectiveAssets,
  expectedChangedEffectiveManifest,
  expectedChangedInterFontAsset,
  expectedEffectiveAssets,
  expectedEffectiveManifest,
  expectedEffectiveMediaTypes,
} from './font-fixtures.ts'
import {
  expectedShopperSessionSnapshot,
  openShopperSessionRequest,
  readShopperSessionRequest,
  shopperSessionSnapshotKeys,
  type ShopperSessionSnapshotResponse,
} from './session-fixtures.ts'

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

function assertJsonResponse(response: HttpResponse, status: number): void {
  assert.equal(response.status, status, response.text)
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'], 'no-store')
}

function assertJsonError(response: HttpResponse, status: number, error: string): void {
  assertJsonResponse(response, status)
  assert.deepEqual(response.body, { error })
}

function rawHttpRequest(
  baseUrl: string,
  rawPath: string,
  options: { method?: string; headers?: Record<string, string | string[]>; body?: string } = {},
): Promise<HttpResponse> {
  const parsed = new URL(baseUrl)
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: rawPath,
        method: options.method ?? 'GET',
        headers: options.headers ?? {},
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let body: unknown
          try {
            body = text ? JSON.parse(text) : undefined
          } catch {
            body = text
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, body })
        })
      },
    )
    req.setTimeout(15_000, () => req.destroy(new Error('HTTP request timed out.')))
    req.on('error', reject)
    req.end(options.body)
  })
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

function assertMetadata(
  actual: { name: string; sha256: string; byteLength: number; mediaType: string }[],
  expected: TestAsset[],
): void {
  assert.deepEqual(
    actual,
    expected.map((asset) => ({
      name: asset.name,
      sha256: asset.sha256,
      byteLength: asset.byteLength,
      mediaType: asset.mediaType,
    })),
  )
}

function assertSessionSnapshot(
  actual: ShopperSessionSnapshotResponse,
  expected: ShopperSessionSnapshotResponse,
): void {
  assert.deepEqual(actual, expected)
  assert.deepEqual(Object.keys(actual).sort(), [...shopperSessionSnapshotKeys].sort())
  for (const field of ['reviewId', 'publishedBy', 'publishedAt', 'reviewer', 'note']) {
    assert.equal(Object.hasOwn(actual, field), false)
  }
  assert.deepEqual(
    actual.assets.map((asset) => asset.name),
    Object.keys(actual.manifest),
  )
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

async function expectTransactionError(
  pool: Pool,
  run: (client: import('pg').PoolClient) => Promise<void>,
  code: string,
  message?: RegExp,
  constraint?: string,
): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await run(client)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    assert.ok(error instanceof Error)
    const pgError = error as Error & { code?: string; constraint?: string }
    assert.equal(pgError.code, code)
    if (message) assert.match(pgError.message, message)
    if (constraint) assert.equal(pgError.constraint, constraint)
    return
  } finally {
    client.release()
  }
  assert.fail(`Expected PostgreSQL error ${code} during transaction`)
}

function changedInterFontBundle(base: BundledFontBundle): BundledFontBundle {
  const latin = expectedChangedInterFontAsset('latin')
  const cyrillic = expectedChangedInterFontAsset('cyrillic')
  const fonts = {
    ...base.fonts,
    Inter: [
      parseFont(Uint8Array.from(latin.bytes).buffer),
      parseFont(Uint8Array.from(cyrillic.bytes).buffer),
    ],
  }
  const assets = base.assets
    .map((asset) => {
      if (asset.family !== 'Inter') return { ...asset, bytes: Buffer.from(asset.bytes) }
      const changed = asset.subset === 'latin' ? latin : cyrillic
      return {
        ...asset,
        bytes: Buffer.from(changed.bytes),
        sha256: changed.sha256,
        byteLength: changed.byteLength,
      }
    })
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  return { fonts, assets }
}

test(
  'R1-01 injected changed font bundle keeps revision and shopper session font bytes pinned across restart',
  { skip },
  async () => {
    const schema = await createRevisionSchema('fix-font-bundle')
    let activePool: Pool | undefined = schema.createPool()
    let service: RevisionService | undefined
    try {
      const pool = activePool
      await runMigrations(pool)
      const baseBundle = await loadBundledFontBundle()
      const changedBundle = changedInterFontBundle(baseBundle)
      service = await openRevisionService(pool, { fontBundle: baseBundle })
      const baseUrl = service.url
      const reviewedA = variantA()
      const reviewAssetsA = assetsA()
      const effectiveBaseA = expectedEffectiveAssets(reviewedA, reviewAssetsA)
      const manifestBaseA = expectedEffectiveManifest(reviewedA, reviewAssetsA)
      const reviewedB = variantB()
      const reviewAssetsB = assetsB()
      const effectiveChangedB = expectedChangedEffectiveAssets(reviewedB, reviewAssetsB)
      const manifestChangedB = expectedChangedEffectiveManifest(reviewedB, reviewAssetsB)

      const reservedUnknown = testAsset(
        'fonts/bundled/unknown/latin.woff',
        'font/woff',
        Buffer.from('unknown reserved font'),
      )
      const reservedConflict = testAsset(
        'fonts/bundled/inter/latin.woff',
        'font/woff',
        Buffer.from('conflicting inter font bytes'),
      )
      for (const asset of [reservedUnknown, reservedConflict]) {
        const response = await postReviewRequest(
          baseUrl,
          reviewRequestBody({ variant: reviewedA, assets: [asset] }),
        )
        assertJsonResponse(response, 400)
        assert.equal((response.body as { error: string }).error, 'invalid_request')
      }
      assert.deepEqual(await tableCounts(pool), zeroCounts)

      const reviewAResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: reviewedA, assets: reviewAssetsA }),
      )
      assert.equal(reviewAResponse.status, 201, reviewAResponse.text)
      const reviewA = reviewAResponse.body as RecordedReviewResponse
      assert.equal(reviewA.assetsSha256, assetsDigest(manifestBaseA))
      const publishAResponse = await postPublicationRequest(
        baseUrl,
        publicationRequestBody(reviewedA, reviewAssetsA, { reviewId: reviewA.reviewId }),
      )
      assert.equal(publishAResponse.status, 201, publishAResponse.text)
      const publishedA = publishAResponse.body as PublicationSummaryResponse
      assertMetadata(publishedA.assets, effectiveBaseA)
      assert.deepEqual(publishedA.manifest, manifestBaseA)
      const expectedSnapshotA = expectedRevisionSnapshot({
        summary: publishedA,
        content: expectedContentA(),
        assets: effectiveBaseA,
      })
      const getAResponse = await sendHttp(baseUrl, revisionPath(publishedA.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonResponse(getAResponse, 200)
      assert.deepEqual(getAResponse.body, expectedSnapshotA)

      const sessionAResponse = await openShopperSessionRequest(baseUrl)
      assertJsonResponse(sessionAResponse, 201)
      const sessionA = sessionAResponse.body as ShopperSessionSnapshotResponse
      const expectedSessionA = expectedShopperSessionSnapshot({
        summary: publishedA,
        content: expectedContentA(),
        assets: effectiveBaseA,
        sessionId: sessionA.sessionId,
        createdAt: sessionA.createdAt,
      })
      assertSessionSnapshot(sessionA, expectedSessionA)

      const countsAfterPublishA = await tableCounts(pool)
      const reservedPublication = await postPublicationRequest(
        baseUrl,
        publicationRequestBody(variantA(), [reservedConflict], { reviewId: reviewA.reviewId }),
      )
      assertJsonResponse(reservedPublication, 400)
      assert.equal((reservedPublication.body as { error: string }).error, 'invalid_request')
      assert.deepEqual(await tableCounts(pool), countsAfterPublishA)
      assert.equal(
        (await readCurrentRevisionPointer(pool, { shopId: SHOP_A, variantId: VARIANT_ID }))?.revisionId,
        publishedA.revisionId,
      )

      await service.close()
      service = undefined
      service = await openRevisionService(pool, { fontBundle: changedBundle })
      const changedBaseUrl = service.url

      const reviewBResponse = await postReviewRequest(
        changedBaseUrl,
        reviewRequestBody({ variant: reviewedB, assets: reviewAssetsB }),
      )
      assert.equal(reviewBResponse.status, 201, reviewBResponse.text)
      const reviewB = reviewBResponse.body as RecordedReviewResponse
      assert.equal(reviewB.assetsSha256, assetsDigest(manifestChangedB))
      assert.notEqual(reviewB.assetsSha256, reviewA.assetsSha256)
      const publishBResponse = await postPublicationRequest(
        changedBaseUrl,
        publicationRequestBody(reviewedB, reviewAssetsB),
      )
      assert.equal(publishBResponse.status, 201, publishBResponse.text)
      const publishedB = publishBResponse.body as PublicationSummaryResponse
      assert.equal(publishedB.reviewId, reviewB.reviewId)
      assertMetadata(publishedB.assets, effectiveChangedB)
      assert.deepEqual(publishedB.manifest, manifestChangedB)
      assert.notEqual(publishedB.assetsSha256, publishedA.assetsSha256)
      const expectedSnapshotB = expectedRevisionSnapshot({
        summary: publishedB,
        content: expectedContentB(),
        assets: effectiveChangedB,
      })

      const sessionBResponse = await openShopperSessionRequest(changedBaseUrl)
      assertJsonResponse(sessionBResponse, 201)
      const sessionB = sessionBResponse.body as ShopperSessionSnapshotResponse
      const expectedSessionB = expectedShopperSessionSnapshot({
        summary: publishedB,
        content: expectedContentB(),
        assets: effectiveChangedB,
        sessionId: sessionB.sessionId,
        createdAt: sessionB.createdAt,
      })
      assertSessionSnapshot(sessionB, expectedSessionB)

      const getAAfterB = await sendHttp(changedBaseUrl, revisionPath(publishedA.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonResponse(getAAfterB, 200)
      assert.deepEqual(getAAfterB.body, expectedSnapshotA)
      const getBAfterB = await sendHttp(changedBaseUrl, revisionPath(publishedB.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonResponse(getBAfterB, 200)
      assert.deepEqual(getBAfterB.body, expectedSnapshotB)
      const sessionAAfterB = await readShopperSessionRequest(changedBaseUrl, sessionA.sessionId)
      assertJsonResponse(sessionAAfterB, 200)
      assert.deepEqual(sessionAAfterB.body, expectedSessionA)
      const sessionBAfterB = await readShopperSessionRequest(changedBaseUrl, sessionB.sessionId)
      assertJsonResponse(sessionBAfterB, 200)
      assert.deepEqual(sessionBAfterB.body, expectedSessionB)

      const latinName = bundledFontAssetName('Inter', 'latin')
      const cyrillicName = bundledFontAssetName('Inter', 'cyrillic')
      const oldLatin = sessionA.assets.find((asset) => asset.name === latinName)
      const newLatin = sessionB.assets.find((asset) => asset.name === latinName)
      const oldCyrillic = sessionA.assets.find((asset) => asset.name === cyrillicName)
      const newCyrillic = sessionB.assets.find((asset) => asset.name === cyrillicName)
      assert.ok(oldLatin && newLatin && oldCyrillic && newCyrillic)
      assert.notEqual(oldLatin.contentBase64, newLatin.contentBase64)
      assert.notEqual(oldCyrillic.contentBase64, newCyrillic.contentBase64)

      for (const subset of ['latin', 'cyrillic'] as const) {
        const name = subset === 'latin' ? latinName : cyrillicName
        const oldAsset = sessionA.assets.find((asset) => asset.name === name)
        const newAsset = sessionB.assets.find((asset) => asset.name === name)
        assert.ok(oldAsset && newAsset)
        const oldBytes = Buffer.from(oldAsset.contentBase64, 'base64')
        const newBytes = Buffer.from(newAsset.contentBase64, 'base64')
        const originalBytes = expectedBundledFontAsset('Inter', subset).bytes
        const changedBytes = expectedChangedInterFontAsset(subset).bytes
        assert.ok(oldBytes.equals(originalBytes))
        assert.ok(newBytes.equals(changedBytes))
        const sampleText = subset === 'latin' ? 'ALPINE CLUB' : 'ПРИВЕТ'
        const oldOutline = parseFont(Uint8Array.from(oldBytes).buffer)
          .getPath(sampleText, 0, 0, 10)
          .toPathData(2)
        const newOutline = parseFont(Uint8Array.from(newBytes).buffer)
          .getPath(sampleText, 0, 0, 10)
          .toPathData(2)
        const expectedOld = parseFont(Uint8Array.from(originalBytes).buffer)
          .getPath(sampleText, 0, 0, 10)
          .toPathData(2)
        const expectedNew = parseFont(Uint8Array.from(changedBytes).buffer)
          .getPath(sampleText, 0, 0, 10)
          .toPathData(2)
        assert.ok(oldOutline.length > 0)
        assert.ok(newOutline.length > 0)
        assert.notEqual(oldOutline, newOutline)
        assert.equal(oldOutline, expectedOld)
        assert.equal(newOutline, expectedNew)
      }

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
        fontBundle: changedBundle,
      })
      service = restartedService
      const restartedA = await sendHttp(restartedService.url, revisionPath(publishedA.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonResponse(restartedA, 200)
      assert.deepEqual(restartedA.body, expectedSnapshotA)
      const restartedB = await sendHttp(restartedService.url, revisionPath(publishedB.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonResponse(restartedB, 200)
      assert.deepEqual(restartedB.body, expectedSnapshotB)
      const restartedSessionA = await readShopperSessionRequest(restartedService.url, sessionA.sessionId)
      assertJsonResponse(restartedSessionA, 200)
      assert.deepEqual(restartedSessionA.body, expectedSessionA)
      const restartedSessionB = await readShopperSessionRequest(restartedService.url, sessionB.sessionId)
      assertJsonResponse(restartedSessionB, 200)
      assert.deepEqual(restartedSessionB.body, expectedSessionB)
      assert.deepEqual(restartedService.errors, [])
    } finally {
      if (service) await service.close().catch(() => undefined)
      if (activePool) await closeDatabase(activePool).catch(() => undefined)
      await schema.cleanup()
    }
  },
)

test('R1-02 sealed manifests reject mismatched, incomplete and late child rows', { skip }, async () => {
  await withRevisionEnvironment('fix-sealed-manifests', async ({ pool, errors }) => {
    const assetOne = testAsset('assets/one.txt', 'text/plain', Buffer.from('one'))
    const assetTwo = testAsset('assets/two.txt', 'text/plain', Buffer.from('two'))
    const assetLate = testAsset('assets/late.txt', 'text/plain', Buffer.from('late'))
    await pool.query('INSERT INTO shops (id) VALUES ($1), ($2)', [SHOP_A, SHOP_B])
    await pool.query('INSERT INTO variants (shop_id, id) VALUES ($1, $2)', [SHOP_A, VARIANT_ID])
    for (const asset of [assetOne, assetTwo, assetLate]) {
      await pool.query(
        `INSERT INTO assets (shop_id, sha256, bytes, byte_length)
         VALUES ($1, $2, $3, $4)`,
        [SHOP_A, asset.sha256, asset.bytes, asset.byteLength],
      )
    }
    const manifest = {
      [assetOne.name]: assetOne.sha256,
      [assetTwo.name]: assetTwo.sha256,
    }
    const mediaTypes = {
      [assetOne.name]: assetOne.mediaType,
      [assetTwo.name]: assetTwo.mediaType,
    }
    const content = { units: 'mm', variant: VARIANT_ID, note: 'sealed fixture' }
    const contentSha = contentDigest(content)
    const assetsSha = assetsDigest(manifest)
    const insertReview = `INSERT INTO variant_reviews
      (shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types, reviewer)
      VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, 'reviewer-a') RETURNING id`
    const insertReviewAsset = `INSERT INTO review_assets
      (review_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
      VALUES ($1, $2, $3, $4, $5, $6)`
    const insertRevision = `INSERT INTO published_revisions
      (shop_id, variant_id, review_id, content, content_sha256, assets_sha256, manifest, media_types, published_by)
      VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8::jsonb, 'publisher-a') RETURNING id`
    const insertRevisionAsset = `INSERT INTO revision_assets
      (revision_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
      VALUES ($1, $2, $3, $4, $5, $6)`
    const insertPendingReview = (
      target: import('pg').PoolClient,
      reviewManifest = manifest,
      reviewMediaTypes = mediaTypes,
    ) =>
      target.query<{ id: string }>(insertReview, [
        SHOP_A,
        VARIANT_ID,
        contentSha,
        assetsSha,
        JSON.stringify(reviewManifest),
        JSON.stringify(reviewMediaTypes),
      ])
    const insertPendingRevision = (
      target: import('pg').PoolClient,
      revisionManifest = manifest,
      revisionMediaTypes = mediaTypes,
    ) =>
      target.query<{ id: string }>(insertRevision, [
        SHOP_A,
        VARIANT_ID,
        reviewId,
        JSON.stringify(content),
        contentSha,
        assetsSha,
        JSON.stringify(revisionManifest),
        JSON.stringify(revisionMediaTypes),
      ])

    let reviewId = ''
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const review = await insertPendingReview(client)
      reviewId = review.rows[0].id
      for (const [assetName, assetSha] of Object.entries(manifest)) {
        await client.query(insertReviewAsset, [
          reviewId,
          SHOP_A,
          VARIANT_ID,
          assetName,
          assetSha,
          mediaTypes[assetName as keyof typeof mediaTypes],
        ])
      }
      await client.query('COMMIT')
    } finally {
      client.release()
    }
    const storedReview = await pool.query<{ manifest: unknown; media_types: unknown }>(
      'SELECT manifest, media_types FROM variant_reviews WHERE id = $1',
      [reviewId],
    )
    assert.deepEqual(storedReview.rows, [{ manifest, media_types: mediaTypes }])

    let revisionId: string
    const revisionClient = await pool.connect()
    try {
      await revisionClient.query('BEGIN')
      const revision = await insertPendingRevision(revisionClient)
      revisionId = revision.rows[0].id
      for (const [assetName, assetSha] of Object.entries(manifest)) {
        await revisionClient.query(insertRevisionAsset, [
          revisionId,
          SHOP_A,
          VARIANT_ID,
          assetName,
          assetSha,
          mediaTypes[assetName as keyof typeof mediaTypes],
        ])
      }
      await revisionClient.query('COMMIT')
    } finally {
      revisionClient.release()
    }
    const storedRevision = await pool.query<{ manifest: unknown; media_types: unknown }>(
      'SELECT manifest, media_types FROM published_revisions WHERE id = $1',
      [revisionId],
    )
    assert.deepEqual(storedRevision.rows, [{ manifest, media_types: mediaTypes }])
    const countsBeforeFailures = await tableCounts(pool)

    await expectTransactionError(
      pool,
      async (tx) => {
        const review = await insertPendingReview(tx)
        await tx.query(insertReviewAsset, [
          review.rows[0].id,
          SHOP_A,
          VARIANT_ID,
          'assets/unlisted.txt',
          assetOne.sha256,
          'text/plain',
        ])
      },
      '23514',
      /sealed review manifest/,
    )
    await expectTransactionError(
      pool,
      async (tx) => {
        const review = await insertPendingReview(tx)
        await tx.query(insertReviewAsset, [
          review.rows[0].id,
          SHOP_A,
          VARIANT_ID,
          assetOne.name,
          assetTwo.sha256,
          'text/plain',
        ])
      },
      '23514',
      /sealed review manifest/,
    )
    await expectTransactionError(
      pool,
      async (tx) => {
        const review = await insertPendingReview(tx)
        await tx.query(insertReviewAsset, [
          review.rows[0].id,
          SHOP_A,
          VARIANT_ID,
          assetOne.name,
          assetOne.sha256,
          'image/png',
        ])
      },
      '23514',
      /sealed review manifest/,
    )
    await expectPgError(
      pool,
      `INSERT INTO variant_reviews
         (shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types, reviewer)
       VALUES ($1, $2, $3, $4, '[]'::jsonb, $5::jsonb, 'reviewer-a')`,
      [SHOP_A, VARIANT_ID, contentSha, assetsSha, JSON.stringify(mediaTypes)],
      '23514',
      /Asset manifest and media_types must be JSON objects/,
    )
    await expectTransactionError(
      pool,
      async (tx) => {
        await insertPendingReview(tx)
      },
      '23514',
      /Review assets do not exactly match the sealed review manifest/,
    )
    await expectTransactionError(
      pool,
      async (tx) => {
        const review = await insertPendingReview(tx)
        await tx.query(insertReviewAsset, [
          review.rows[0].id,
          SHOP_A,
          VARIANT_ID,
          assetOne.name,
          assetOne.sha256,
          'text/plain',
        ])
      },
      '23514',
      /Review assets do not exactly match the sealed review manifest/,
    )
    await expectTransactionError(
      pool,
      async (tx) => {
        await insertPendingRevision(tx)
      },
      '23514',
      /Revision assets do not exactly match the sealed revision manifest/,
    )
    await expectTransactionError(
      pool,
      async (tx) => {
        const revision = await insertPendingRevision(tx)
        await tx.query(insertRevisionAsset, [
          revision.rows[0].id,
          SHOP_A,
          VARIANT_ID,
          assetOne.name,
          assetTwo.sha256,
          'text/plain',
        ])
        await tx.query(
          `INSERT INTO published_variants (shop_id, variant_id, current_revision_id)
           VALUES ($1, $2, $3)`,
          [SHOP_A, VARIANT_ID, revision.rows[0].id],
        )
      },
      '23514',
      /sealed revision manifest/,
    )
    await expectTransactionError(
      pool,
      async (tx) => {
        const partialManifest = { [assetOne.name]: assetOne.sha256 }
        await insertPendingRevision(tx, partialManifest, mediaTypes)
      },
      '23514',
      /exact content, assets and reference media types/,
    )
    await expectTransactionError(
      pool,
      async (tx) => {
        await insertPendingRevision(tx, manifest, {
          ...mediaTypes,
          [assetOne.name]: 'image/png',
        })
      },
      '23514',
      /exact content, assets and reference media types/,
    )
    await expectPgError(
      pool,
      insertReviewAsset,
      [reviewId, SHOP_A, VARIANT_ID, assetLate.name, assetLate.sha256, 'text/plain'],
      '23514',
      /sealed review manifest/,
    )
    await expectPgError(
      pool,
      insertReviewAsset,
      [reviewId, SHOP_A, VARIANT_ID, assetOne.name, assetOne.sha256, 'text/plain'],
      '23505',
      undefined,
      'review_assets_pkey',
    )
    await expectPgError(
      pool,
      insertRevisionAsset,
      [revisionId, SHOP_A, VARIANT_ID, assetLate.name, assetLate.sha256, 'text/plain'],
      '23514',
      /sealed revision manifest/,
    )
    await expectPgError(
      pool,
      insertRevisionAsset,
      [revisionId, SHOP_A, VARIANT_ID, assetOne.name, assetOne.sha256, 'text/plain'],
      '23505',
      undefined,
      'revision_assets_pkey',
    )
    await expectPgError(
      pool,
      `UPDATE variant_reviews SET manifest = '{}'::jsonb WHERE id = $1`,
      [reviewId],
      '23001',
      /append-only/,
    )
    await expectPgError(
      pool,
      `UPDATE published_revisions SET manifest = '{}'::jsonb WHERE id = $1`,
      [revisionId],
      '23001',
      /append-only/,
    )
    await expectPgError(
      pool,
      'DELETE FROM review_assets WHERE review_id = $1',
      [reviewId],
      '23001',
      /append-only/,
    )
    await expectPgError(
      pool,
      'DELETE FROM revision_assets WHERE revision_id = $1',
      [revisionId],
      '23001',
      /append-only/,
    )
    assert.deepEqual(await tableCounts(pool), countsBeforeFailures)
    const finalReview = await pool.query<{ manifest: unknown; media_types: unknown }>(
      'SELECT manifest, media_types FROM variant_reviews WHERE id = $1',
      [reviewId],
    )
    const finalRevision = await pool.query<{ manifest: unknown; media_types: unknown }>(
      'SELECT manifest, media_types FROM published_revisions WHERE id = $1',
      [revisionId],
    )
    assert.deepEqual(finalReview.rows, storedReview.rows)
    assert.deepEqual(finalRevision.rows, storedRevision.rows)
    assert.deepEqual(errors, [])
  })
})

test('R1-03 HTTP review with pool stores a large canonical base64 asset exactly', { skip }, async () => {
  await withRevisionEnvironment('fix-large-base64', async ({ pool, baseUrl, errors }) => {
    const base64 = 'AAAA'.repeat(1_250_000)
    const bytes = Buffer.from(base64, 'base64')
    const largeAsset = testAsset('large.bin', 'application/octet-stream', bytes)
    const noFontDraft = sampleMerchantDraft()
    noFontDraft.startingLayers = []
    const variant = reviewedVariant({ draft: noFontDraft })
    const response = await postReviewRequest(baseUrl, reviewRequestBody({ variant, assets: [largeAsset] }))
    assert.equal(response.status, 201, response.text)
    const recorded = response.body as RecordedReviewResponse
    assertMetadata(recorded.assets, [largeAsset])
    assert.deepEqual(recorded.manifest, { 'large.bin': largeAsset.sha256 })
    assert.equal(recorded.assetsSha256, assetsDigest({ 'large.bin': largeAsset.sha256 }))
    const stored = await pool.query<{ bytes: Buffer; byte_length: number }>(
      `SELECT bytes, byte_length
         FROM assets
        WHERE shop_id = $1 AND sha256 = $2`,
      [SHOP_A, largeAsset.sha256],
    )
    assert.equal(stored.rows.length, 1)
    assert.equal(stored.rows[0].byte_length, 3_750_000)
    assert.ok(Buffer.from(stored.rows[0].bytes).equals(bytes))
    const storedReference = await pool.query<{ media_type: string }>(
      'SELECT media_type FROM review_assets WHERE review_id = $1 AND asset_name = $2',
      [recorded.reviewId, largeAsset.name],
    )
    assert.deepEqual(storedReference.rows, [{ media_type: 'application/octet-stream' }])
    assert.deepEqual(await tableCounts(pool), {
      ...zeroCounts,
      shops: 1,
      variants: 1,
      assets: 1,
      variant_reviews: 1,
      review_assets: 1,
    })
    assert.deepEqual(errors, [])
  })
})

test(
  'R1-04 emoji content and assets round-trip while invalid Unicode writes no rows or pointer changes',
  { skip },
  async () => {
    await withRevisionEnvironment('fix-unicode-db', async ({ pool, baseUrl, errors }) => {
      const valid = reviewedVariant()
      const invalidRequests: Array<{
        name: string
        request: () => Promise<HttpResponse>
        status: number
        error: string
      }> = [
        {
          name: 'variant display NUL',
          request: () => {
            const variant = structuredClone(valid)
            variant.preset.variant.name = 'Bad\u0000Name'
            return postReviewRequest(baseUrl, reviewRequestBody({ variant, assets: [] }))
          },
          status: 400,
          error: 'invalid_variant',
        },
        {
          name: 'variant display surrogate',
          request: () => {
            const variant = structuredClone(valid)
            variant.preset.variant.name = 'Bad\ud800Name'
            return postReviewRequest(baseUrl, reviewRequestBody({ variant, assets: [] }))
          },
          status: 400,
          error: 'invalid_variant',
        },
        {
          name: 'variant key surrogate',
          request: () => {
            const variant = structuredClone(valid)
            variant.preset.provenance = {
              ...variant.preset.provenance,
              'bad\ud800key': { basis: 'user-chosen', note: 'key test' },
            }
            return postReviewRequest(baseUrl, reviewRequestBody({ variant, assets: [] }))
          },
          status: 400,
          error: 'invalid_variant',
        },
        {
          name: 'review note NUL',
          request: () =>
            postReviewRequest(
              baseUrl,
              reviewRequestBody({ variant: valid, assets: [], note: 'bad\u0000note' }),
            ),
          status: 400,
          error: 'invalid_request',
        },
        {
          name: 'review note surrogate',
          request: () =>
            postReviewRequest(
              baseUrl,
              reviewRequestBody({ variant: valid, assets: [], note: 'bad\ud800note' }),
            ),
          status: 400,
          error: 'invalid_request',
        },
        {
          name: 'asset name NUL',
          request: () =>
            postReviewRequest(
              baseUrl,
              reviewRequestBody({
                variant: valid,
                assets: [testAsset('bad\u0000name', 'text/plain', Buffer.alloc(0))],
              }),
            ),
          status: 400,
          error: 'invalid_request',
        },
        {
          name: 'asset mediaType surrogate',
          request: () =>
            postReviewRequest(
              baseUrl,
              reviewRequestBody({
                variant: valid,
                assets: [testAsset('asset.txt', 'bad\ud800type', Buffer.alloc(0))],
              }),
            ),
          status: 400,
          error: 'invalid_request',
        },
        {
          name: 'publication variant surrogate',
          request: () => {
            const variant = structuredClone(valid)
            variant.preset.face.name = 'Face \udc00'
            return postPublicationRequest(baseUrl, publicationRequestBody(variant, []))
          },
          status: 400,
          error: 'invalid_variant',
        },
        {
          name: 'publication note NUL',
          request: () =>
            postPublicationRequest(baseUrl, publicationRequestBody(valid, [], { note: 'bad\u0000note' })),
          status: 400,
          error: 'invalid_request',
        },
      ]
      for (const testCase of invalidRequests) {
        const response = await testCase.request()
        assertJsonResponse(response, testCase.status)
        const payload = response.body as {
          error: string
          message?: unknown
          issues?: unknown
        }
        assert.equal(payload.error, testCase.error, testCase.name)
        if (testCase.error === 'invalid_variant') {
          assert.equal(typeof payload.message, 'string', testCase.name)
          assert.ok((payload.message as string).length > 0, testCase.name)
        } else {
          assert.ok(Array.isArray(payload.issues), testCase.name)
          assert.ok((payload.issues as unknown[]).length > 0, testCase.name)
        }
      }
      assert.deepEqual(await tableCounts(pool), zeroCounts)

      const emojiDraft = sampleMerchantDraft()
      emojiDraft.variant.name = 'PASS QUEST 56T 😀'
      emojiDraft.face.name = 'Pictured face 😀'
      emojiDraft.provenance.boltCircleDiameter.note = 'Nominal 110 mm 😀'
      const emojiVariant = reviewedVariant({ draft: emojiDraft })
      const emojiAsset = testAsset(
        'artwork/é😀.svg',
        'image/x-emoji-😀',
        Buffer.from('<svg><path d="M0 0h4v2H0z"/></svg>'),
      )
      const effectiveAssets = expectedEffectiveAssets(emojiVariant, [emojiAsset])
      const manifest = expectedEffectiveManifest(emojiVariant, [emojiAsset])
      const mediaTypes = expectedEffectiveMediaTypes(emojiVariant, [emojiAsset])
      const expectedContent = expectedVariantContent({ draft: emojiDraft })
      const note = 'Checked 😀 against photo'
      const reviewResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: emojiVariant, assets: [emojiAsset], note }),
      )
      assert.equal(reviewResponse.status, 201, reviewResponse.text)
      const recorded = reviewResponse.body as RecordedReviewResponse
      assert.equal(recorded.note, note)
      assert.equal(recorded.contentSha256, contentDigest(expectedContent))
      assert.equal(recorded.assetsSha256, assetsDigest(manifest))
      assertMetadata(recorded.assets, effectiveAssets)
      const storedReview = await pool.query<{
        note: string
        manifest: unknown
        media_types: unknown
        content_sha256: string
      }>('SELECT note, manifest, media_types, content_sha256 FROM variant_reviews WHERE id = $1', [
        recorded.reviewId,
      ])
      assert.deepEqual(storedReview.rows, [
        {
          note,
          manifest,
          media_types: mediaTypes,
          content_sha256: contentDigest(expectedContent),
        },
      ])
      const storedEmojiAsset = await pool.query<{ bytes: Buffer; byte_length: number }>(
        'SELECT bytes, byte_length FROM assets WHERE shop_id = $1 AND sha256 = $2',
        [SHOP_A, emojiAsset.sha256],
      )
      assert.equal(storedEmojiAsset.rows.length, 1)
      assert.equal(storedEmojiAsset.rows[0].byte_length, emojiAsset.byteLength)
      assert.ok(Buffer.from(storedEmojiAsset.rows[0].bytes).equals(emojiAsset.bytes))
      const storedEmojiReference = await pool.query<{ media_type: string }>(
        'SELECT media_type FROM review_assets WHERE review_id = $1 AND asset_name = $2',
        [recorded.reviewId, emojiAsset.name],
      )
      assert.deepEqual(storedEmojiReference.rows, [{ media_type: emojiAsset.mediaType }])

      const publishResponse = await postPublicationRequest(
        baseUrl,
        publicationRequestBody(emojiVariant, [emojiAsset], {
          reviewId: recorded.reviewId,
          note: 'ignored publication note 😀',
        }),
      )
      assert.equal(publishResponse.status, 201, publishResponse.text)
      const published = publishResponse.body as PublicationSummaryResponse
      assert.equal(published.contentSha256, contentDigest(expectedContent))
      assert.equal(published.assetsSha256, assetsDigest(manifest))
      assertMetadata(published.assets, effectiveAssets)
      assert.deepEqual(published.manifest, manifest)

      const revisionResponse = await sendHttp(baseUrl, revisionPath(published.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonResponse(revisionResponse, 200)
      const revision = revisionResponse.body as RevisionSnapshotResponse
      assert.deepEqual(revision.content, expectedContent)
      const revisionContent = revision.content as {
        preset: { variant: { name: string }; face: { name: string } }
      }
      assert.equal(revisionContent.preset.variant.name, 'PASS QUEST 56T 😀')
      assert.equal(revisionContent.preset.face.name, 'Pictured face 😀')
      const revisionEmojiAsset = revision.assets.find((asset) => asset.name === emojiAsset.name)
      assert.ok(revisionEmojiAsset)
      assert.equal(revisionEmojiAsset.mediaType, emojiAsset.mediaType)
      assert.equal(revisionEmojiAsset.contentBase64, emojiAsset.contentBase64)
      assert.ok(Buffer.from(revisionEmojiAsset.contentBase64, 'base64').equals(emojiAsset.bytes))

      const openSessionResponse = await openShopperSessionRequest(baseUrl)
      assertJsonResponse(openSessionResponse, 201)
      const session = openSessionResponse.body as ShopperSessionSnapshotResponse
      const expectedSession = expectedShopperSessionSnapshot({
        summary: published,
        content: expectedContent,
        assets: effectiveAssets,
        sessionId: session.sessionId,
        createdAt: session.createdAt,
      })
      assertSessionSnapshot(session, expectedSession)
      const getSessionResponse = await readShopperSessionRequest(baseUrl, session.sessionId)
      assertJsonResponse(getSessionResponse, 200)
      assert.deepEqual(getSessionResponse.body, expectedSession)

      const countsAfterValidFlow = await tableCounts(pool)
      const pointerBeforeRejected = await readCurrentRevisionPointer(pool, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
      })
      assert.equal(pointerBeforeRejected?.revisionId, published.revisionId)
      for (const testCase of invalidRequests.slice(0, 2).concat(invalidRequests.slice(7))) {
        const response = await testCase.request()
        assertJsonResponse(response, testCase.status)
        assert.equal((response.body as { error: string }).error, testCase.error, testCase.name)
      }
      assert.deepEqual(await tableCounts(pool), countsAfterValidFlow)
      assert.equal(
        (await readCurrentRevisionPointer(pool, { shopId: SHOP_A, variantId: VARIANT_ID }))?.revisionId,
        published.revisionId,
      )
      const afterRejected = await readShopperSessionRequest(baseUrl, session.sessionId)
      assertJsonResponse(afterRejected, 200)
      assert.deepEqual(afterRejected.body, expectedSession)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'R1-05 concurrent opposite-order reviews, dedupe and concurrent publications store exact assets',
  { skip },
  async () => {
    await withRevisionEnvironment('fix-asset-order', async ({ pool, baseUrl, errors }) => {
      const assetX = testAsset('assets/x.svg', 'image/svg+xml', Buffer.from('<svg>X</svg>'))
      const assetY = testAsset('assets/y.svg', 'image/svg+xml', Buffer.from('<svg>Y</svg>'))
      const [responseXY, responseYX] = await Promise.all([
        postReviewRequest(baseUrl, reviewRequestBody({ variant: variantA(), assets: [assetX, assetY] })),
        postReviewRequest(baseUrl, reviewRequestBody({ variant: variantA(), assets: [assetY, assetX] })),
      ])
      assert.equal(responseXY.status, 201, responseXY.text)
      assert.equal(responseYX.status, 201, responseYX.text)
      const reviewXY = responseXY.body as RecordedReviewResponse
      const reviewYX = responseYX.body as RecordedReviewResponse
      assert.notEqual(reviewXY.reviewId, reviewYX.reviewId)
      const expectedXY = expectedEffectiveAssets(variantA(), [assetX, assetY])
      const expectedYX = expectedEffectiveAssets(variantA(), [assetY, assetX])
      const expectedManifest = expectedEffectiveManifest(variantA(), [assetX, assetY])
      const expectedMediaTypes = expectedEffectiveMediaTypes(variantA(), [assetX, assetY])
      assertMetadata(reviewXY.assets, expectedXY)
      assertMetadata(reviewYX.assets, expectedYX)
      assert.deepEqual(reviewXY.manifest, expectedManifest)
      assert.deepEqual(reviewYX.manifest, expectedManifest)
      assert.equal(reviewXY.assetsSha256, reviewYX.assetsSha256)
      assert.ok(reviewXY.reviewId && reviewYX.reviewId)

      const storedAssets = await pool.query<{
        sha256: string
        bytes: Buffer
        byte_length: number
      }>(
        `SELECT sha256, bytes, byte_length
           FROM assets
          WHERE shop_id = $1
          ORDER BY sha256`,
        [SHOP_A],
      )
      const uniqueExpected = new Map([...expectedXY, ...expectedYX].map((asset) => [asset.sha256, asset]))
      assert.equal(storedAssets.rows.length, uniqueExpected.size)
      assert.equal(storedAssets.rows.length, 8)
      for (const row of storedAssets.rows) {
        const expected = uniqueExpected.get(row.sha256)
        assert.ok(expected)
        assert.equal(row.byte_length, expected.byteLength)
        assert.ok(Buffer.from(row.bytes).equals(expected.bytes))
      }
      const reviewAssetRows = await pool.query<{
        review_id: string
        asset_name: string
        asset_sha256: string
        media_type: string
      }>(
        `SELECT review_id, asset_name, asset_sha256, media_type
           FROM review_assets
          WHERE shop_id = $1
          ORDER BY review_id, asset_name`,
        [SHOP_A],
      )
      assert.equal(reviewAssetRows.rows.length, 16)
      for (const review of [reviewXY, reviewYX]) {
        const rows = reviewAssetRows.rows.filter((row) => row.review_id === review.reviewId)
        assert.equal(rows.length, 8)
        for (const row of rows) {
          assert.equal(row.asset_sha256, expectedManifest[row.asset_name as keyof typeof expectedManifest])
          assert.equal(row.media_type, expectedMediaTypes[row.asset_name])
        }
      }

      const dupOne = testAsset('artwork/dup-1.svg', 'image/svg+xml', Buffer.from('<svg>dup</svg>'))
      const dupTwo = testAsset('artwork/dup-2.svg', 'image/svg+xml', dupOne.bytes)
      const dupResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: variantA(), assets: [dupOne, dupTwo] }),
      )
      assert.equal(dupResponse.status, 201, dupResponse.text)
      const dupReview = dupResponse.body as RecordedReviewResponse
      const dupExpected = expectedEffectiveAssets(variantA(), [dupOne, dupTwo])
      assert.deepEqual(
        dupReview.assets.map((asset) => asset.name),
        dupExpected.map((asset) => asset.name),
      )
      assert.equal(dupReview.assets[0].name, dupOne.name)
      assert.equal(dupReview.assets[1].name, dupTwo.name)
      assert.equal(dupReview.assets[0].sha256, dupOne.sha256)
      assert.equal(dupReview.assets[1].sha256, dupOne.sha256)
      const dupAssetRows = await pool.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM assets WHERE shop_id = $1 AND sha256 = $2',
        [SHOP_A, dupOne.sha256],
      )
      assert.equal(dupAssetRows.rows[0].count, 1)
      const dupManifestRows = await pool.query<{ asset_name: string; asset_sha256: string }>(
        `SELECT asset_name, asset_sha256
           FROM review_assets
          WHERE review_id = $1 AND asset_name IN ($2, $3)`,
        [dupReview.reviewId, dupOne.name, dupTwo.name],
      )
      assert.deepEqual(
        sortByCodeUnits(dupManifestRows.rows, (row) => row.asset_name),
        [
          { asset_name: dupOne.name, asset_sha256: dupOne.sha256 },
          { asset_name: dupTwo.name, asset_sha256: dupOne.sha256 },
        ],
      )

      const [publishXY, publishYX] = await Promise.all([
        postPublicationRequest(
          baseUrl,
          publicationRequestBody(variantA(), [assetX, assetY], {
            reviewId: reviewXY.reviewId,
          }),
        ),
        postPublicationRequest(
          baseUrl,
          publicationRequestBody(variantA(), [assetY, assetX], {
            reviewId: reviewXY.reviewId,
          }),
        ),
      ])
      assert.equal(publishXY.status, 201, publishXY.text)
      assert.equal(publishYX.status, 201, publishYX.text)
      const publishedXY = publishXY.body as PublicationSummaryResponse
      const publishedYX = publishYX.body as PublicationSummaryResponse
      assert.notEqual(publishedXY.revisionId, publishedYX.revisionId)
      assertMetadata(publishedXY.assets, expectedXY)
      assertMetadata(publishedYX.assets, expectedYX)
      assert.equal(publishedXY.assetsSha256, publishedYX.assetsSha256)
      const pointer = await readCurrentRevisionPointer(pool, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
      })
      assert.ok(pointer)
      assert.ok(
        pointer.revisionId === publishedXY.revisionId || pointer.revisionId === publishedYX.revisionId,
      )
      for (const summary of [publishedXY, publishedYX]) {
        const getResponse = await sendHttp(baseUrl, revisionPath(summary.revisionId), {
          method: 'GET',
          headers: { authorization: `Bearer ${TOKEN_A}` },
        })
        assertJsonResponse(getResponse, 200)
        const snapshot = getResponse.body as RevisionSnapshotResponse
        assert.equal(snapshot.revisionId, summary.revisionId)
        assert.equal(snapshot.contentSha256, contentDigest(expectedContentA()))
        assert.equal(snapshot.assetsSha256, summary.assetsSha256)
      }
      assert.deepEqual(await tableCounts(pool), {
        ...zeroCounts,
        shops: 1,
        variants: 1,
        assets: 9,
        variant_reviews: 3,
        review_assets: 24,
        published_revisions: 2,
        revision_assets: 16,
        published_variants: 1,
      })
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'R1-06 invalid identifiers write nothing while ordinary URL-safe IDs work across routes',
  { skip },
  async () => {
    await withRevisionEnvironment('fix-identifiers-db', async ({ pool, baseUrl, errors }) => {
      const valid = reviewedVariant()
      for (const invalidId of ['.', '..', 'bad/id', 'bad id', 'é', '\ud800', '\u0000']) {
        const reviewResponse = await postReviewRequest(
          baseUrl,
          reviewRequestBody({ variant: valid, assets: [], shopId: invalidId, variantId: invalidId }),
        )
        assertJsonResponse(reviewResponse, 400)
        const reviewPayload = reviewResponse.body as {
          error: string
          issues: { path: string }[]
        }
        assert.equal(reviewPayload.error, 'invalid_request')
        assert.ok(reviewPayload.issues.some((issue) => issue.path === 'shopId'))
        assert.ok(reviewPayload.issues.some((issue) => issue.path === 'variantId'))

        const publicationResponse = await postPublicationRequest(
          baseUrl,
          publicationRequestBody(valid, [], { shopId: invalidId, variantId: invalidId }),
        )
        assertJsonResponse(publicationResponse, 400)
        assert.equal((publicationResponse.body as { error: string }).error, 'invalid_request')

        const identityVariant = reviewedVariant({
          draft: sampleMerchantDraft({ variantId: invalidId }),
        })
        const identityResponse = await postReviewRequest(
          baseUrl,
          reviewRequestBody({ variant: identityVariant, assets: [] }),
        )
        assertJsonResponse(identityResponse, 400)
        const identityPayload = identityResponse.body as { error: string; message: string }
        assert.equal(identityPayload.error, 'invalid_variant')
        assert.match(identityPayload.message, /URL-safe identifier|NUL character or ill-formed UTF-16/i)
      }
      assert.deepEqual(await tableCounts(pool), zeroCounts)

      const invalidSegments = ['.', '..', '%2E%2E', 'bad%00id', 'bad%25id', 'bad%2Fid']
      const routes = [
        { suffix: 'reviews', method: 'POST', headers: authHeaders(TOKEN_A) },
        { suffix: 'publications', method: 'POST', headers: authHeaders(TOKEN_A) },
        {
          suffix: 'revisions/11111111-2222-4333-8444-555555555555',
          method: 'GET',
          headers: { authorization: `Bearer ${TOKEN_A}` },
        },
        { suffix: 'shopper-sessions', method: 'POST', headers: {} },
        {
          suffix: 'shopper-sessions/11111111-2222-4333-8444-555555555555',
          method: 'GET',
          headers: {},
        },
      ]
      for (const route of routes) {
        for (const segment of invalidSegments) {
          const response = await rawHttpRequest(
            baseUrl,
            `/shops/${segment}/variants/${VARIANT_ID}/${route.suffix}`,
            { method: route.method, headers: route.headers },
          )
          assertJsonError(response, 400, 'bad_request')
        }
      }
      assert.deepEqual(await tableCounts(pool), zeroCounts)

      const assets = assetsA()
      const reviewResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant: variantA(), assets }),
      )
      assert.equal(reviewResponse.status, 201, reviewResponse.text)
      const review = reviewResponse.body as RecordedReviewResponse
      const publishResponse = await postPublicationRequest(
        baseUrl,
        publicationRequestBody(variantA(), assets, { reviewId: review.reviewId }),
      )
      assert.equal(publishResponse.status, 201, publishResponse.text)
      const published = publishResponse.body as PublicationSummaryResponse
      const revisionResponse = await sendHttp(baseUrl, revisionPath(published.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonResponse(revisionResponse, 200)
      const openResponse = await openShopperSessionRequest(baseUrl)
      assertJsonResponse(openResponse, 201)
      const session = openResponse.body as ShopperSessionSnapshotResponse
      assert.match(session.sessionId, uuidPattern)
      const getResponse = await readShopperSessionRequest(baseUrl, session.sessionId)
      assertJsonResponse(getResponse, 200)
      assert.deepEqual(getResponse.body, openResponse.body)
      assert.deepEqual(errors, [])
    })
  },
)
