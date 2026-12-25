import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parse as parseFont } from 'opentype.js'
import type { Pool, PoolClient } from 'pg'
import { closeDatabase } from '../../server/db.ts'
import { bundledFontAssetName, loadBundledFontBundle, type BundledFontBundle } from '../../server/fonts.ts'
import { runMigrations } from '../../server/migrate.ts'
import { readCurrentRevisionPointer } from '../../server/revisions.ts'
import { assetsDigest, contentDigest, integrationSkipReason } from './helpers.ts'
import {
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  VARIANT_ID,
  expectedVariantContent,
  reviewRequestBody,
  reviewedVariant,
  sampleMerchantDraft,
  sendHttp,
  testAsset,
  type TestAsset,
} from './review-fixtures.ts'
import type { MerchantDraft } from '../../src/merchant/draft.ts'
import type { MerchantVariant } from '../../src/merchant/variant.ts'
import {
  assetsA,
  createRevisionSchema,
  expectedContentA,
  expectedRevisionSnapshot,
  openRevisionService,
  postPublicationRequest,
  postReviewRequest,
  publicationRequestBody,
  revisionPath,
  variantA,
  withRevisionEnvironment,
  type PublicationSummaryResponse,
  type RecordedReviewResponse,
  type RevisionService,
  type RevisionSnapshotResponse,
} from './revision-fixtures.ts'
import {
  expectedChangedEffectiveAssets,
  expectedChangedEffectiveManifest,
  expectedChangedEffectiveMediaTypes,
  expectedChangedInterFontAsset,
  expectedBundledFontAsset,
  expectedEffectiveAssets,
  expectedEffectiveManifest,
  expectedEffectiveMediaTypes,
} from './font-fixtures.ts'
import {
  expectedShopperSessionSnapshot,
  openShopperSessionRequest,
  readShopperSessionRequest,
  type ShopperSessionSnapshotResponse,
} from './session-fixtures.ts'

const skip = integrationSkipReason()

type Fixture = { draft: MerchantDraft; variant: MerchantVariant }

function variantFixture(family: 'Oswald' | 'Inter'): Fixture {
  const draft = sampleMerchantDraft()
  const layer = draft.startingLayers[0].layer
  if (layer.type !== 'text') throw new Error('Fixture must contain a text caption.')
  layer.text = 'ALPINE'
  layer.font = family
  draft.startingLayers[0].caption = {
    required: false,
    maxLength: 18,
    fonts: [family],
  }
  return { draft, variant: reviewedVariant({ draft }) }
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

function sortByKey<T>(rows: T[], key: (row: T) => string): T[] {
  return [...rows].sort((left, right) => {
    const leftKey = key(left)
    const rightKey = key(right)
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0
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

async function expectTransactionError(
  pool: Pool,
  run: (client: PoolClient) => Promise<void>,
  code: string,
  message?: RegExp,
): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await run(client)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    assert.ok(error instanceof Error)
    const pgError = error as Error & { code?: string }
    assert.equal(pgError.code, code)
    if (message) assert.match(pgError.message, message)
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

async function reviewAndPublish(
  baseUrl: string,
  variant: MerchantVariant,
  assets: TestAsset[],
): Promise<{ review: RecordedReviewResponse; published: PublicationSummaryResponse }> {
  const reviewResponse = await postReviewRequest(baseUrl, reviewRequestBody({ variant, assets }))
  assert.equal(reviewResponse.status, 201, reviewResponse.text)
  const review = reviewResponse.body as RecordedReviewResponse
  const publishResponse = await postPublicationRequest(
    baseUrl,
    publicationRequestBody(variant, assets, { reviewId: review.reviewId }),
  )
  assert.equal(publishResponse.status, 201, publishResponse.text)
  return { review, published: publishResponse.body as PublicationSummaryResponse }
}

async function openAndReadSession(
  baseUrl: string,
  expected: Omit<ShopperSessionSnapshotResponse, 'sessionId' | 'createdAt'>,
): Promise<ShopperSessionSnapshotResponse> {
  const openResponse = await openShopperSessionRequest(baseUrl)
  assert.equal(openResponse.status, 201, openResponse.text)
  const snapshot = openResponse.body as ShopperSessionSnapshotResponse
  assert.deepEqual(snapshot, { ...expected, sessionId: snapshot.sessionId, createdAt: snapshot.createdAt })
  const getResponse = await readShopperSessionRequest(baseUrl, snapshot.sessionId)
  assert.equal(getResponse.status, 200, getResponse.text)
  assert.deepEqual(getResponse.body, snapshot)
  return snapshot
}

test(
  'R2-01 same bytes support generic attachment and later bundled font reference across restart',
  { skip },
  async () => {
    const schema = await createRevisionSchema('r2-shared-bytes')
    let activePool: Pool | undefined = schema.createPool()
    let service: RevisionService | undefined
    try {
      const pool = activePool
      await runMigrations(pool)
      service = await openRevisionService(pool)
      const firstBaseUrl = service.url
      const oldFixture = variantFixture('Oswald')
      const newFixture = variantFixture('Inter')
      const interLatin = expectedBundledFontAsset('Inter', 'latin')
      const genericAttachment = testAsset(
        'attachments/inter-latin-bytes.bin',
        'application/octet-stream',
        interLatin.bytes,
      )
      const oldEffective = expectedEffectiveAssets(oldFixture.variant, [genericAttachment])
      const oldManifest = expectedEffectiveManifest(oldFixture.variant, [genericAttachment])
      const oldMediaTypes = expectedEffectiveMediaTypes(oldFixture.variant, [genericAttachment])
      const newEffective = expectedEffectiveAssets(newFixture.variant, [])
      const newManifest = expectedEffectiveManifest(newFixture.variant, [])
      const newMediaTypes = expectedEffectiveMediaTypes(newFixture.variant, [])
      assert.equal(oldMediaTypes[genericAttachment.name], 'application/octet-stream')
      assert.equal(newMediaTypes[bundledFontAssetName('Inter', 'latin')], 'font/woff')
      assert.equal(interLatin.sha256, genericAttachment.sha256)

      const oldReviewResponse = await postReviewRequest(
        firstBaseUrl,
        reviewRequestBody({ variant: oldFixture.variant, assets: [genericAttachment] }),
      )
      assert.equal(oldReviewResponse.status, 201, oldReviewResponse.text)
      const oldReview = oldReviewResponse.body as RecordedReviewResponse
      assertMetadata(oldReview.assets, oldEffective)
      assert.deepEqual(oldReview.manifest, oldManifest)
      assert.equal(oldReview.assets[0].name, genericAttachment.name)
      assert.equal(oldReview.assets[0].mediaType, 'application/octet-stream')
      assert.equal(oldReview.assets[0].sha256, interLatin.sha256)

      const oldPublishResponse = await postPublicationRequest(
        firstBaseUrl,
        publicationRequestBody(oldFixture.variant, [genericAttachment], {
          reviewId: oldReview.reviewId,
        }),
      )
      assert.equal(oldPublishResponse.status, 201, oldPublishResponse.text)
      const oldPublished = oldPublishResponse.body as PublicationSummaryResponse
      assertMetadata(oldPublished.assets, oldEffective)
      assert.deepEqual(oldPublished.manifest, oldManifest)
      const oldContent = expectedVariantContent({ draft: oldFixture.draft })
      const oldSnapshot = expectedRevisionSnapshot({
        summary: oldPublished,
        content: oldContent,
        assets: oldEffective,
      })

      const oldSessionResponse = await openShopperSessionRequest(firstBaseUrl)
      assert.equal(oldSessionResponse.status, 201, oldSessionResponse.text)
      const oldSession = oldSessionResponse.body as ShopperSessionSnapshotResponse
      const expectedOldSession = expectedShopperSessionSnapshot({
        summary: oldPublished,
        content: oldContent,
        assets: oldEffective,
        sessionId: oldSession.sessionId,
        createdAt: oldSession.createdAt,
      })
      assert.deepEqual(oldSession, expectedOldSession)
      const oldSessionAttachment = oldSession.assets.find((asset) => asset.name === genericAttachment.name)
      assert.ok(oldSessionAttachment)
      assert.equal(oldSessionAttachment.mediaType, 'application/octet-stream')
      assert.equal(oldSessionAttachment.sha256, interLatin.sha256)
      assert.equal(oldSessionAttachment.contentBase64, interLatin.contentBase64)

      const newReviewResponse = await postReviewRequest(
        firstBaseUrl,
        reviewRequestBody({ variant: newFixture.variant, assets: [] }),
      )
      assert.equal(newReviewResponse.status, 201, newReviewResponse.text)
      const newReview = newReviewResponse.body as RecordedReviewResponse
      assertMetadata(newReview.assets, newEffective)
      assert.deepEqual(newReview.manifest, newManifest)
      const newLatin = newReview.assets.find((asset) => asset.name === bundledFontAssetName('Inter', 'latin'))
      assert.ok(newLatin)
      assert.equal(newLatin.mediaType, 'font/woff')
      assert.equal(newLatin.sha256, genericAttachment.sha256)

      const newPublishResponse = await postPublicationRequest(
        firstBaseUrl,
        publicationRequestBody(newFixture.variant, [], { reviewId: newReview.reviewId }),
      )
      assert.equal(newPublishResponse.status, 201, newPublishResponse.text)
      const newPublished = newPublishResponse.body as PublicationSummaryResponse
      assertMetadata(newPublished.assets, newEffective)
      assert.deepEqual(newPublished.manifest, newManifest)
      const newContent = expectedVariantContent({ draft: newFixture.draft })
      const newSnapshot = expectedRevisionSnapshot({
        summary: newPublished,
        content: newContent,
        assets: newEffective,
      })
      const newSessionResponse = await openShopperSessionRequest(firstBaseUrl)
      assert.equal(newSessionResponse.status, 201, newSessionResponse.text)
      const newSession = newSessionResponse.body as ShopperSessionSnapshotResponse
      const expectedNewSession = expectedShopperSessionSnapshot({
        summary: newPublished,
        content: newContent,
        assets: newEffective,
        sessionId: newSession.sessionId,
        createdAt: newSession.createdAt,
      })
      assert.deepEqual(newSession, expectedNewSession)
      const newSessionLatin = newSession.assets.find(
        (asset) => asset.name === bundledFontAssetName('Inter', 'latin'),
      )
      assert.ok(newSessionLatin)
      assert.equal(newSessionLatin.mediaType, 'font/woff')
      assert.equal(newSessionLatin.sha256, genericAttachment.sha256)
      assert.equal(newSessionLatin.contentBase64, interLatin.contentBase64)

      const assetColumns = await pool.query<{ column_name: string }>(
        `SELECT column_name
           FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'assets'
          ORDER BY ordinal_position`,
      )
      assert.deepEqual(
        assetColumns.rows.map((row) => row.column_name),
        ['shop_id', 'sha256', 'bytes', 'byte_length', 'created_at'],
      )
      const storedAssets = await pool.query<{
        shop_id: string
        sha256: string
        bytes: Buffer
        byte_length: number
        created_at: Date
      }>(
        `SELECT shop_id, sha256, bytes, byte_length, created_at
           FROM assets
          WHERE shop_id = $1
          ORDER BY sha256`,
        [SHOP_A],
      )
      const uniqueExpectedAssets = new Map(
        [...oldEffective, ...newEffective].map((asset) => [asset.sha256, asset]),
      )
      assert.equal(uniqueExpectedAssets.size, 4)
      assert.equal(storedAssets.rows.length, 4)
      for (const row of storedAssets.rows) {
        const expected = uniqueExpectedAssets.get(row.sha256)
        assert.ok(expected)
        assert.equal(row.byte_length, expected.byteLength)
        assert.ok(Buffer.from(row.bytes).equals(expected.bytes))
      }

      const storedReviewRows = await pool.query<{
        id: string
        manifest: unknown
        media_types: unknown
      }>('SELECT id, manifest, media_types FROM variant_reviews WHERE id IN ($1, $2)', [
        oldReview.reviewId,
        newReview.reviewId,
      ])
      const reviewById = new Map(storedReviewRows.rows.map((row) => [row.id, row]))
      assert.deepEqual(reviewById.get(oldReview.reviewId)?.manifest, oldManifest)
      assert.deepEqual(reviewById.get(oldReview.reviewId)?.media_types, oldMediaTypes)
      assert.deepEqual(reviewById.get(newReview.reviewId)?.manifest, newManifest)
      assert.deepEqual(reviewById.get(newReview.reviewId)?.media_types, newMediaTypes)

      const storedReviewAssets = await pool.query<{
        review_id: string
        shop_id: string
        variant_id: string
        asset_name: string
        asset_sha256: string
        media_type: string
      }>(
        `SELECT review_id, shop_id, variant_id, asset_name, asset_sha256, media_type
           FROM review_assets
           ORDER BY review_id, asset_name`,
      )
      const expectedReviewAssets = sortByKey(
        [
          ...oldEffective.map((asset) => ({
            review_id: oldReview.reviewId,
            shop_id: SHOP_A,
            variant_id: VARIANT_ID,
            asset_name: asset.name,
            asset_sha256: asset.sha256,
            media_type: oldMediaTypes[asset.name],
          })),
          ...newEffective.map((asset) => ({
            review_id: newReview.reviewId,
            shop_id: SHOP_A,
            variant_id: VARIANT_ID,
            asset_name: asset.name,
            asset_sha256: asset.sha256,
            media_type: newMediaTypes[asset.name],
          })),
        ],
        (row) => `${row.review_id}:${row.asset_name}`,
      )
      assert.deepEqual(
        sortByKey(storedReviewAssets.rows, (row) => `${row.review_id}:${row.asset_name}`),
        expectedReviewAssets,
      )
      assert.deepEqual(
        storedReviewAssets.rows.find(
          (row) => row.review_id === oldReview.reviewId && row.asset_name === genericAttachment.name,
        ),
        {
          review_id: oldReview.reviewId,
          shop_id: SHOP_A,
          variant_id: VARIANT_ID,
          asset_name: genericAttachment.name,
          asset_sha256: interLatin.sha256,
          media_type: 'application/octet-stream',
        },
      )
      assert.deepEqual(
        storedReviewAssets.rows.find(
          (row) =>
            row.review_id === newReview.reviewId && row.asset_name === bundledFontAssetName('Inter', 'latin'),
        ),
        {
          review_id: newReview.reviewId,
          shop_id: SHOP_A,
          variant_id: VARIANT_ID,
          asset_name: bundledFontAssetName('Inter', 'latin'),
          asset_sha256: interLatin.sha256,
          media_type: 'font/woff',
        },
      )

      const storedRevisions = await pool.query<{
        id: string
        manifest: unknown
        media_types: unknown
      }>('SELECT id, manifest, media_types FROM published_revisions WHERE id IN ($1, $2)', [
        oldPublished.revisionId,
        newPublished.revisionId,
      ])
      const publishedById = new Map(storedRevisions.rows.map((row) => [row.id, row]))
      assert.deepEqual(publishedById.get(oldPublished.revisionId)?.manifest, oldManifest)
      assert.deepEqual(publishedById.get(oldPublished.revisionId)?.media_types, oldMediaTypes)
      assert.deepEqual(publishedById.get(newPublished.revisionId)?.manifest, newManifest)
      assert.deepEqual(publishedById.get(newPublished.revisionId)?.media_types, newMediaTypes)

      const storedRevisionAssets = await pool.query<{
        revision_id: string
        asset_name: string
        asset_sha256: string
        media_type: string
      }>(
        `SELECT revision_id, asset_name, asset_sha256, media_type
           FROM revision_assets
          ORDER BY revision_id, asset_name`,
      )
      const expectedRevisionAssets = sortByKey(
        [
          ...oldEffective.map((asset) => ({
            revision_id: oldPublished.revisionId,
            asset_name: asset.name,
            asset_sha256: asset.sha256,
            media_type: oldMediaTypes[asset.name],
          })),
          ...newEffective.map((asset) => ({
            revision_id: newPublished.revisionId,
            asset_name: asset.name,
            asset_sha256: asset.sha256,
            media_type: newMediaTypes[asset.name],
          })),
        ],
        (row) => `${row.revision_id}:${row.asset_name}`,
      )
      assert.deepEqual(
        sortByKey(storedRevisionAssets.rows, (row) => `${row.revision_id}:${row.asset_name}`),
        expectedRevisionAssets,
      )

      const getOldBeforeRestart = await sendHttp(firstBaseUrl, revisionPath(oldPublished.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assert.equal(getOldBeforeRestart.status, 200, getOldBeforeRestart.text)
      assert.deepEqual(getOldBeforeRestart.body, oldSnapshot)
      const getNewBeforeRestart = await sendHttp(firstBaseUrl, revisionPath(newPublished.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assert.equal(getNewBeforeRestart.status, 200, getNewBeforeRestart.text)
      assert.deepEqual(getNewBeforeRestart.body, newSnapshot)
      const getOldSessionBeforeRestart = await readShopperSessionRequest(firstBaseUrl, oldSession.sessionId)
      assert.equal(getOldSessionBeforeRestart.status, 200, getOldSessionBeforeRestart.text)
      assert.deepEqual(getOldSessionBeforeRestart.body, expectedOldSession)
      const getNewSessionBeforeRestart = await readShopperSessionRequest(firstBaseUrl, newSession.sessionId)
      assert.equal(getNewSessionBeforeRestart.status, 200, getNewSessionBeforeRestart.text)
      assert.deepEqual(getNewSessionBeforeRestart.body, expectedNewSession)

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
      const restartedOld = await sendHttp(restartedService.url, revisionPath(oldPublished.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assert.equal(restartedOld.status, 200, restartedOld.text)
      assert.deepEqual(restartedOld.body, oldSnapshot)
      const restartedNew = await sendHttp(restartedService.url, revisionPath(newPublished.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assert.equal(restartedNew.status, 200, restartedNew.text)
      assert.deepEqual(restartedNew.body, newSnapshot)
      const restartedOldSession = await readShopperSessionRequest(restartedService.url, oldSession.sessionId)
      assert.equal(restartedOldSession.status, 200, restartedOldSession.text)
      assert.deepEqual(restartedOldSession.body, expectedOldSession)
      const restartedNewSession = await readShopperSessionRequest(restartedService.url, newSession.sessionId)
      assert.equal(restartedNewSession.status, 200, restartedNewSession.text)
      assert.deepEqual(restartedNewSession.body, expectedNewSession)
      assert.deepEqual(
        (
          await reopenedPool.query<{
            shop_id: string
            sha256: string
            bytes: Buffer
            byte_length: number
            created_at: Date
          }>(
            `SELECT shop_id, sha256, bytes, byte_length, created_at
               FROM assets
              WHERE shop_id = $1
              ORDER BY sha256`,
            [SHOP_A],
          )
        ).rows,
        storedAssets.rows,
      )
      assert.deepEqual(
        sortByKey(
          (
            await reopenedPool.query<{ id: string; manifest: unknown; media_types: unknown }>(
              'SELECT id, manifest, media_types FROM published_revisions WHERE id IN ($1, $2)',
              [oldPublished.revisionId, newPublished.revisionId],
            )
          ).rows,
          (row) => row.id,
        ),
        sortByKey(storedRevisions.rows, (row) => row.id),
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
  'R2-01 changed active font bundle bytes accepted first as attachment then as bundled font/woff',
  { skip },
  async () => {
    const schema = await createRevisionSchema('r2-changed-bundle')
    let activePool: Pool | undefined = schema.createPool()
    let service: RevisionService | undefined
    try {
      const pool = activePool
      await runMigrations(pool)
      const baseBundle = await loadBundledFontBundle()
      const changedBundle = changedInterFontBundle(baseBundle)
      service = await openRevisionService(pool, { fontBundle: baseBundle })
      const oldFixture = variantFixture('Oswald')
      const newFixture = variantFixture('Inter')
      const changedLatin = expectedChangedInterFontAsset('latin')
      const attachment = testAsset(
        'attachments/future-inter-latin.bin',
        'application/octet-stream',
        changedLatin.bytes,
      )
      const oldEffective = expectedEffectiveAssets(oldFixture.variant, [attachment])
      const oldManifest = expectedEffectiveManifest(oldFixture.variant, [attachment])
      const oldMediaTypes = expectedEffectiveMediaTypes(oldFixture.variant, [attachment])
      const oldFlow = await reviewAndPublish(service.url, oldFixture.variant, [attachment])
      assertMetadata(oldFlow.review.assets, oldEffective)
      assert.deepEqual(oldFlow.review.manifest, oldManifest)
      const oldContent = expectedVariantContent({ draft: oldFixture.draft })
      const oldSnapshot = expectedRevisionSnapshot({
        summary: oldFlow.published,
        content: oldContent,
        assets: oldEffective,
      })
      const oldSessionExpected = await openAndReadSession(service.url, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
        revisionId: oldFlow.published.revisionId,
        contentSha256: oldFlow.published.contentSha256,
        assetsSha256: oldFlow.published.assetsSha256,
        content: oldContent,
        assets: oldSnapshot.assets,
        manifest: oldManifest,
      })
      const oldAttachment = oldSessionExpected.assets.find((asset) => asset.name === attachment.name)
      assert.ok(oldAttachment)
      assert.equal(oldAttachment.mediaType, 'application/octet-stream')
      assert.equal(oldAttachment.sha256, changedLatin.sha256)
      assert.equal(oldAttachment.contentBase64, changedLatin.contentBase64)

      await service.close()
      service = undefined
      service = await openRevisionService(pool, { fontBundle: changedBundle })
      const changedBaseUrl = service.url
      const newEffective = expectedChangedEffectiveAssets(newFixture.variant, [])
      const newManifest = expectedChangedEffectiveManifest(newFixture.variant, [])
      const newMediaTypes = expectedChangedEffectiveMediaTypes(newFixture.variant, [])
      const newFlow = await reviewAndPublish(changedBaseUrl, newFixture.variant, [])
      assertMetadata(newFlow.review.assets, newEffective)
      assert.deepEqual(newFlow.review.manifest, newManifest)
      const newLatinName = bundledFontAssetName('Inter', 'latin')
      assert.equal(newMediaTypes[newLatinName], 'font/woff')
      const newLatinReviewAsset = newFlow.review.assets.find((asset) => asset.name === newLatinName)
      assert.ok(newLatinReviewAsset)
      assert.equal(newLatinReviewAsset.sha256, attachment.sha256)
      assert.equal(newLatinReviewAsset.mediaType, 'font/woff')
      assert.equal(newFlow.published.reviewId, newFlow.review.reviewId)
      const newContent = expectedVariantContent({ draft: newFixture.draft })
      const newSnapshot = expectedRevisionSnapshot({
        summary: newFlow.published,
        content: newContent,
        assets: newEffective,
      })
      const newSessionExpected = await openAndReadSession(changedBaseUrl, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
        revisionId: newFlow.published.revisionId,
        contentSha256: newFlow.published.contentSha256,
        assetsSha256: newFlow.published.assetsSha256,
        content: newContent,
        assets: newSnapshot.assets,
        manifest: newManifest,
      })
      const newLatinSessionAsset = newSessionExpected.assets.find((asset) => asset.name === newLatinName)
      assert.ok(newLatinSessionAsset)
      assert.equal(newLatinSessionAsset.mediaType, 'font/woff')
      assert.equal(newLatinSessionAsset.sha256, changedLatin.sha256)
      assert.equal(newLatinSessionAsset.contentBase64, changedLatin.contentBase64)

      const oldAfterNew = await sendHttp(changedBaseUrl, revisionPath(oldFlow.published.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assert.equal(oldAfterNew.status, 200, oldAfterNew.text)
      assert.deepEqual(oldAfterNew.body, oldSnapshot)
      const newAfterOld = await sendHttp(changedBaseUrl, revisionPath(newFlow.published.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assert.equal(newAfterOld.status, 200, newAfterOld.text)
      assert.deepEqual(newAfterOld.body, newSnapshot)
      const oldSessionAfterNew = await readShopperSessionRequest(changedBaseUrl, oldSessionExpected.sessionId)
      assert.equal(oldSessionAfterNew.status, 200, oldSessionAfterNew.text)
      assert.deepEqual(oldSessionAfterNew.body, oldSessionExpected)
      const newSessionAfterOld = await readShopperSessionRequest(changedBaseUrl, newSessionExpected.sessionId)
      assert.equal(newSessionAfterOld.status, 200, newSessionAfterOld.text)
      assert.deepEqual(newSessionAfterOld.body, newSessionExpected)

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
      const uniqueExpected = new Map([...oldEffective, ...newEffective].map((asset) => [asset.sha256, asset]))
      assert.equal(storedAssets.rows.length, uniqueExpected.size)
      assert.equal(storedAssets.rows.length, 4)
      for (const row of storedAssets.rows) {
        const expected = uniqueExpected.get(row.sha256)
        assert.ok(expected)
        assert.equal(row.byte_length, expected.byteLength)
        assert.ok(Buffer.from(row.bytes).equals(expected.bytes))
      }
      const storedRevisions = await pool.query<{
        id: string
        manifest: unknown
        media_types: unknown
      }>('SELECT id, manifest, media_types FROM published_revisions WHERE id IN ($1, $2)', [
        oldFlow.published.revisionId,
        newFlow.published.revisionId,
      ])
      const byId = new Map(storedRevisions.rows.map((row) => [row.id, row]))
      assert.deepEqual(byId.get(oldFlow.published.revisionId)?.manifest, oldManifest)
      assert.deepEqual(byId.get(oldFlow.published.revisionId)?.media_types, oldMediaTypes)
      assert.deepEqual(byId.get(newFlow.published.revisionId)?.manifest, newManifest)
      assert.deepEqual(byId.get(newFlow.published.revisionId)?.media_types, newMediaTypes)

      await service.close()
      service = undefined
      await closeDatabase(pool)
      activePool = undefined
      const reopenedPool = schema.createPool()
      activePool = reopenedPool
      await runMigrations(reopenedPool)
      service = await openRevisionService(reopenedPool, { fontBundle: changedBundle })
      const restartedOld = await sendHttp(service.url, revisionPath(oldFlow.published.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assert.equal(restartedOld.status, 200, restartedOld.text)
      assert.deepEqual(restartedOld.body, oldSnapshot)
      const restartedNew = await sendHttp(service.url, revisionPath(newFlow.published.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assert.equal(restartedNew.status, 200, restartedNew.text)
      assert.deepEqual(restartedNew.body, newSnapshot)
      assert.deepEqual(service.errors, [])
    } finally {
      if (service) await service.close().catch(() => undefined)
      if (activePool) await closeDatabase(activePool).catch(() => undefined)
      await schema.cleanup()
    }
  },
)

test(
  'R2-01 database reference maps, child media types, completeness and append-only checks enforce per-reference metadata',
  { skip },
  async () => {
    await withRevisionEnvironment('r2-reference-schema', async ({ pool, errors }) => {
      const assetOne = testAsset('refs/one.bin', 'application/octet-stream', Buffer.from('one'))
      const assetTwo = testAsset('refs/two.bin', 'text/plain', Buffer.from('two'))
      await pool.query('INSERT INTO shops (id) VALUES ($1), ($2)', [SHOP_A, SHOP_B])
      await pool.query('INSERT INTO variants (shop_id, id) VALUES ($1, $2)', [SHOP_A, VARIANT_ID])
      for (const asset of [assetOne, assetTwo]) {
        await pool.query(
          `INSERT INTO assets (shop_id, sha256, bytes, byte_length)
           VALUES ($1, $2, $3, $4)`,
          [SHOP_A, asset.sha256, asset.bytes, asset.byteLength],
        )
      }
      const manifest = { [assetOne.name]: assetOne.sha256, [assetTwo.name]: assetTwo.sha256 }
      const mediaTypes = { [assetOne.name]: 'application/octet-stream', [assetTwo.name]: 'text/plain' }
      const content = { fixture: 'r2-direct-schema' }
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

      const invalidParentCases: Array<{
        name: string
        manifestJson: string
        mediaTypesJson: string
        message: RegExp
      }> = [
        {
          name: 'manifest array',
          manifestJson: '[]',
          mediaTypesJson: JSON.stringify(mediaTypes),
          message: /must be JSON objects/,
        },
        {
          name: 'media_types array',
          manifestJson: JSON.stringify(manifest),
          mediaTypesJson: '[]',
          message: /must be JSON objects/,
        },
        {
          name: 'name sets differ',
          manifestJson: JSON.stringify(manifest),
          mediaTypesJson: JSON.stringify({ [assetOne.name]: 'application/octet-stream' }),
          message: /must have identical entries/,
        },
        {
          name: 'uppercase digest',
          manifestJson: JSON.stringify({ [assetOne.name]: assetOne.sha256.toUpperCase() }),
          mediaTypesJson: JSON.stringify({ [assetOne.name]: 'text/plain' }),
          message: /lowercase SHA-256 hex/,
        },
        {
          name: 'short digest',
          manifestJson: JSON.stringify({ [assetOne.name]: 'abc' }),
          mediaTypesJson: JSON.stringify({ [assetOne.name]: 'text/plain' }),
          message: /lowercase SHA-256 hex/,
        },
        {
          name: 'non-string digest',
          manifestJson: JSON.stringify({ [assetOne.name]: 7 }),
          mediaTypesJson: JSON.stringify({ [assetOne.name]: 'text/plain' }),
          message: /lowercase SHA-256 hex/,
        },
        {
          name: 'same count missing media type key',
          manifestJson: JSON.stringify(manifest),
          mediaTypesJson: JSON.stringify({
            [assetOne.name]: 'application/octet-stream',
            'refs/other.bin': 'text/plain',
          }),
          message: /media type for .* is missing or blank/,
        },
        {
          name: 'blank media type',
          manifestJson: JSON.stringify(manifest),
          mediaTypesJson: JSON.stringify({
            [assetOne.name]: 'application/octet-stream',
            [assetTwo.name]: '   ',
          }),
          message: /media type for .* is missing or blank/,
        },
        {
          name: 'non-string media type',
          manifestJson: JSON.stringify(manifest),
          mediaTypesJson: JSON.stringify({
            [assetOne.name]: 'application/octet-stream',
            [assetTwo.name]: 3,
          }),
          message: /media type for .* is missing or blank/,
        },
      ]
      for (const testCase of invalidParentCases) {
        await expectPgError(
          pool,
          insertReview,
          [SHOP_A, VARIANT_ID, contentSha, assetsSha, testCase.manifestJson, testCase.mediaTypesJson],
          '23514',
          testCase.message,
        )
      }
      assert.equal(
        (await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM variant_reviews')).rows[0]
          .count,
        0,
      )

      await expectTransactionError(
        pool,
        async (tx) => {
          const review = await tx.query<{ id: string }>(insertReview, [
            SHOP_A,
            VARIANT_ID,
            contentSha,
            assetsSha,
            JSON.stringify(manifest),
            JSON.stringify(mediaTypes),
          ])
          await tx.query(insertReviewAsset, [
            review.rows[0].id,
            SHOP_A,
            VARIANT_ID,
            assetOne.name,
            assetOne.sha256,
            'text/plain',
          ])
          await tx.query(insertReviewAsset, [
            review.rows[0].id,
            SHOP_A,
            VARIANT_ID,
            assetTwo.name,
            assetTwo.sha256,
            mediaTypes[assetTwo.name],
          ])
        },
        '23514',
        /sealed review manifest and media_types/,
      )
      await expectTransactionError(
        pool,
        async (tx) => {
          const review = await tx.query<{ id: string }>(insertReview, [
            SHOP_A,
            VARIANT_ID,
            contentSha,
            assetsSha,
            JSON.stringify(manifest),
            JSON.stringify(mediaTypes),
          ])
          await tx.query(insertReviewAsset, [
            review.rows[0].id,
            SHOP_A,
            VARIANT_ID,
            'refs/extra.bin',
            assetOne.sha256,
            'application/octet-stream',
          ])
        },
        '23514',
        /sealed review manifest and media_types/,
      )
      await expectTransactionError(
        pool,
        async (tx) => {
          const review = await tx.query<{ id: string }>(insertReview, [
            SHOP_A,
            VARIANT_ID,
            contentSha,
            assetsSha,
            JSON.stringify(manifest),
            JSON.stringify(mediaTypes),
          ])
          await tx.query(insertReviewAsset, [
            review.rows[0].id,
            SHOP_A,
            VARIANT_ID,
            assetOne.name,
            assetOne.sha256,
            mediaTypes[assetOne.name],
          ])
        },
        '23514',
        /Review assets do not exactly match the sealed review manifest and media_types/,
      )

      let reviewId = ''
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const review = await client.query<{ id: string }>(insertReview, [
          SHOP_A,
          VARIANT_ID,
          contentSha,
          assetsSha,
          JSON.stringify(manifest),
          JSON.stringify(mediaTypes),
        ])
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

      await expectTransactionError(
        pool,
        async (tx) => {
          await tx.query(insertRevision, [
            SHOP_A,
            VARIANT_ID,
            reviewId,
            JSON.stringify(content),
            contentSha,
            assetsSha,
            JSON.stringify(manifest),
            JSON.stringify({ ...mediaTypes, [assetOne.name]: 'text/html' }),
          ])
        },
        '23514',
        /exact content, assets and reference media types/,
      )
      await expectTransactionError(
        pool,
        async (tx) => {
          const revision = await tx.query<{ id: string }>(insertRevision, [
            SHOP_A,
            VARIANT_ID,
            reviewId,
            JSON.stringify(content),
            contentSha,
            assetsSha,
            JSON.stringify(manifest),
            JSON.stringify(mediaTypes),
          ])
          await tx.query(insertRevisionAsset, [
            revision.rows[0].id,
            SHOP_A,
            VARIANT_ID,
            assetOne.name,
            assetOne.sha256,
            'text/plain',
          ])
        },
        '23514',
        /sealed revision manifest and media_types/,
      )
      await expectTransactionError(
        pool,
        async (tx) => {
          const revision = await tx.query<{ id: string }>(insertRevision, [
            SHOP_A,
            VARIANT_ID,
            reviewId,
            JSON.stringify(content),
            contentSha,
            assetsSha,
            JSON.stringify(manifest),
            JSON.stringify(mediaTypes),
          ])
          await tx.query(insertRevisionAsset, [
            revision.rows[0].id,
            SHOP_A,
            VARIANT_ID,
            assetOne.name,
            assetOne.sha256,
            mediaTypes[assetOne.name],
          ])
          await tx.query(
            `INSERT INTO published_variants (shop_id, variant_id, current_revision_id)
             VALUES ($1, $2, $3)`,
            [SHOP_A, VARIANT_ID, revision.rows[0].id],
          )
        },
        '23514',
        /Revision assets do not exactly match the sealed revision manifest and media_types/,
      )

      let revisionId: string
      const revisionClient = await pool.connect()
      try {
        await revisionClient.query('BEGIN')
        const revision = await revisionClient.query<{ id: string }>(insertRevision, [
          SHOP_A,
          VARIANT_ID,
          reviewId,
          JSON.stringify(content),
          contentSha,
          assetsSha,
          JSON.stringify(manifest),
          JSON.stringify(mediaTypes),
        ])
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
      const revisionBefore = await pool.query(
        'SELECT id, manifest, media_types FROM published_revisions WHERE id = $1',
        [revisionId],
      )
      const reviewBefore = await pool.query(
        'SELECT id, manifest, media_types FROM variant_reviews WHERE id = $1',
        [reviewId],
      )
      const reviewAssetsBefore = await pool.query(
        `SELECT asset_name, asset_sha256, media_type
           FROM review_assets
          WHERE review_id = $1
          ORDER BY asset_name`,
        [reviewId],
      )
      const revisionAssetsBefore = await pool.query(
        `SELECT asset_name, asset_sha256, media_type
           FROM revision_assets
          WHERE revision_id = $1
          ORDER BY asset_name`,
        [revisionId],
      )

      await expectPgError(
        pool,
        insertReviewAsset,
        [reviewId, SHOP_A, VARIANT_ID, assetOne.name, assetOne.sha256, 'text/plain'],
        '23514',
        /sealed review manifest and media_types/,
      )
      await expectPgError(
        pool,
        insertReviewAsset,
        [reviewId, SHOP_A, VARIANT_ID, 'refs/late.bin', assetOne.sha256, 'text/plain'],
        '23514',
        /sealed review manifest and media_types/,
      )
      await expectPgError(
        pool,
        insertRevisionAsset,
        [revisionId, SHOP_A, VARIANT_ID, assetOne.name, assetOne.sha256, 'text/plain'],
        '23514',
        /sealed revision manifest and media_types/,
      )
      await expectPgError(
        pool,
        insertRevisionAsset,
        [revisionId, SHOP_A, VARIANT_ID, 'refs/late.bin', assetOne.sha256, 'text/plain'],
        '23514',
        /sealed revision manifest and media_types/,
      )
      await expectPgError(
        pool,
        `UPDATE review_assets SET media_type = 'text/html'
          WHERE review_id = $1 AND asset_name = $2`,
        [reviewId, assetOne.name],
        '23001',
        /append-only/,
      )
      await expectPgError(
        pool,
        `UPDATE revision_assets SET media_type = 'text/html'
          WHERE revision_id = $1 AND asset_name = $2`,
        [revisionId, assetOne.name],
        '23001',
        /append-only/,
      )
      await expectPgError(
        pool,
        `UPDATE variant_reviews SET media_types = '{}'::jsonb WHERE id = $1`,
        [reviewId],
        '23001',
        /append-only/,
      )
      await expectPgError(
        pool,
        `UPDATE published_revisions SET media_types = '{}'::jsonb WHERE id = $1`,
        [revisionId],
        '23001',
        /append-only/,
      )
      assert.deepEqual(
        (
          await pool.query('SELECT id, manifest, media_types FROM published_revisions WHERE id = $1', [
            revisionId,
          ])
        ).rows,
        revisionBefore.rows,
      )
      assert.deepEqual(
        (await pool.query('SELECT id, manifest, media_types FROM variant_reviews WHERE id = $1', [reviewId]))
          .rows,
        reviewBefore.rows,
      )
      assert.deepEqual(
        (
          await pool.query(
            `SELECT asset_name, asset_sha256, media_type
               FROM review_assets
              WHERE review_id = $1
              ORDER BY asset_name`,
            [reviewId],
          )
        ).rows,
        reviewAssetsBefore.rows,
      )
      assert.deepEqual(
        (
          await pool.query(
            `SELECT asset_name, asset_sha256, media_type
               FROM revision_assets
              WHERE revision_id = $1
              ORDER BY asset_name`,
            [revisionId],
          )
        ).rows,
        revisionAssetsBefore.rows,
      )
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'R2-03 publication, revision and session responses return ordered references and stored parent maps',
  { skip },
  async () => {
    await withRevisionEnvironment('r2-response-shapes', async ({ pool, baseUrl, errors }) => {
      const callerAssets = assetsA()
      const variant = variantA()
      const expectedAssets = expectedEffectiveAssets(variant, callerAssets)
      const expectedManifest = expectedEffectiveManifest(variant, callerAssets)
      const expectedMediaTypes = expectedEffectiveMediaTypes(variant, callerAssets)
      const reviewResponse = await postReviewRequest(
        baseUrl,
        reviewRequestBody({ variant, assets: callerAssets }),
      )
      assert.equal(reviewResponse.status, 201, reviewResponse.text)
      const review = reviewResponse.body as RecordedReviewResponse
      assertMetadata(review.assets, expectedAssets)
      assert.deepEqual(review.manifest, expectedManifest)
      assert.deepEqual(
        review.assets.slice(0, 2).map((asset) => asset.name),
        callerAssets.map((asset) => asset.name),
      )

      const publishResponse = await postPublicationRequest(
        baseUrl,
        publicationRequestBody(variant, callerAssets, { reviewId: review.reviewId }),
      )
      assert.equal(publishResponse.status, 201, publishResponse.text)
      const published = publishResponse.body as PublicationSummaryResponse
      assertMetadata(published.assets, expectedAssets)
      assert.deepEqual(published.manifest, expectedManifest)
      assert.deepEqual(
        published.assets.map((asset) => asset.name),
        [...callerAssets.map((asset) => asset.name), ...expectedAssets.slice(2).map((asset) => asset.name)],
      )
      assert.deepEqual(
        published.assets.map((asset) => asset.mediaType),
        expectedAssets.map((asset) => asset.mediaType),
      )

      const storedReview = await pool.query<{ manifest: unknown; media_types: unknown }>(
        'SELECT manifest, media_types FROM variant_reviews WHERE id = $1',
        [review.reviewId],
      )
      assert.deepEqual(storedReview.rows, [{ manifest: expectedManifest, media_types: expectedMediaTypes }])
      const storedRevision = await pool.query<{ manifest: unknown; media_types: unknown }>(
        'SELECT manifest, media_types FROM published_revisions WHERE id = $1',
        [published.revisionId],
      )
      assert.deepEqual(storedRevision.rows, [{ manifest: expectedManifest, media_types: expectedMediaTypes }])

      const revisionResponse = await sendHttp(baseUrl, revisionPath(published.revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assert.equal(revisionResponse.status, 200, revisionResponse.text)
      const snapshot = revisionResponse.body as RevisionSnapshotResponse
      assert.deepEqual(Object.keys(snapshot).sort(), [
        'assets',
        'assetsSha256',
        'content',
        'contentSha256',
        'manifest',
        'publishedAt',
        'publishedBy',
        'reviewId',
        'revisionId',
        'shopId',
        'variantId',
      ])
      assert.deepEqual(snapshot.manifest, expectedManifest)
      assert.deepEqual(
        snapshot.assets.map((asset) => asset.name),
        expectedAssets.map((asset) => asset.name).sort(),
      )
      assert.deepEqual(
        snapshot.assets.map((asset) => asset.mediaType),
        [...expectedAssets]
          .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
          .map((asset) => asset.mediaType),
      )
      assert.deepEqual(
        Object.fromEntries(snapshot.assets.map((asset) => [asset.name, asset.mediaType])),
        expectedMediaTypes,
      )
      assert.deepEqual(
        snapshot,
        expectedRevisionSnapshot({
          summary: published,
          content: expectedContentA(),
          assets: expectedAssets,
        }),
      )

      const openSessionResponse = await openShopperSessionRequest(baseUrl)
      assert.equal(openSessionResponse.status, 201, openSessionResponse.text)
      const session = openSessionResponse.body as ShopperSessionSnapshotResponse
      const expectedSession = expectedShopperSessionSnapshot({
        summary: published,
        content: expectedContentA(),
        assets: expectedAssets,
        sessionId: session.sessionId,
        createdAt: session.createdAt,
      })
      assert.deepEqual(session, expectedSession)
      assert.deepEqual(session.manifest, expectedManifest)
      assert.deepEqual(
        session.assets.map((asset) => asset.mediaType),
        [...expectedAssets]
          .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
          .map((asset) => asset.mediaType),
      )
      const getSession = await readShopperSessionRequest(baseUrl, session.sessionId)
      assert.equal(getSession.status, 200, getSession.text)
      assert.deepEqual(getSession.body, expectedSession)
      assert.equal(
        (await readCurrentRevisionPointer(pool, { shopId: SHOP_A, variantId: VARIANT_ID }))?.revisionId,
        published.revisionId,
      )
      assert.deepEqual(errors, [])
    })
  },
)
