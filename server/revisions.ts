import type { Pool } from 'pg'
import {
  ensureAssets,
  mediaTypesFromAssets,
  PublicationRequestError,
  type PreparedVariantPublication,
  type VariantContent,
} from './publication.ts'

export type RevisionScope = {
  shopId: string
  variantId: string
}

export type RevisionAssetMetadata = {
  name: string
  sha256: string
  byteLength: number
  mediaType: string
}

export type PublishedRevisionSummary = {
  revisionId: string
  shopId: string
  variantId: string
  reviewId: string
  publishedBy: string
  publishedAt: string
  contentSha256: string
  assetsSha256: string
  assets: RevisionAssetMetadata[]
  manifest: Record<string, string>
}

export type RevisionAsset = RevisionAssetMetadata & {
  contentBase64: string
}

export type PublishedRevisionSnapshot = Omit<PublishedRevisionSummary, 'assets'> & {
  content: VariantContent
  assets: RevisionAsset[]
}

export type CurrentRevisionPointer = {
  revisionId: string
  updatedAt: string
}

export type PublishRevisionInput = {
  shopId: string
  variantId: string
  actor: string
  prepared: PreparedVariantPublication
}

type RevisionRow = {
  id: string
  shop_id: string
  variant_id: string
  review_id: string
  content: unknown
  content_sha256: string
  assets_sha256: string
  manifest: unknown
  published_by: string
  published_at: Date | string
}

type RevisionAssetRow = {
  asset_name: string
  asset_sha256: string
  bytes: Buffer | Uint8Array
  byte_length: number
  media_type: string
}

type ReviewRow = {
  id: string
  content_sha256: string
  assets_sha256: string
  manifest: unknown
  media_types: unknown
}

type ReviewAssetRow = {
  asset_name: string
  asset_sha256: string
  media_type: string
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function bytesFrom(value: Buffer | Uint8Array): Buffer {
  return Buffer.isBuffer(value) ? value : Buffer.from(value)
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function manifestFrom(entries: Iterable<readonly [string, string]>): Record<string, string> {
  return Object.fromEntries([...entries].sort(([left], [right]) => compareCodeUnits(left, right)))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function manifestRecord(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined
  const entries: [string, string][] = []
  for (const [name, digest] of Object.entries(value)) {
    if (typeof digest !== 'string') return undefined
    entries.push([name, digest])
  }
  return manifestFrom(entries)
}

function manifestMatches(value: unknown, expected: Readonly<Record<string, string>>): boolean {
  const actual = manifestRecord(value)
  if (!actual) return false
  const names = Object.keys(expected)
  if (Object.keys(actual).length !== names.length) return false
  return names.every((name) => actual[name] === expected[name])
}

function referenceAssetsMatch(
  rows: ReviewAssetRow[],
  preparedAssets: readonly { name: string; sha256: string; mediaType: string }[],
): boolean {
  if (rows.length !== preparedAssets.length) return false
  const expected = new Map(preparedAssets.map((asset) => [asset.name, asset]))
  return rows.every((row) => {
    const asset = expected.get(row.asset_name)
    return asset !== undefined && asset.sha256 === row.asset_sha256 && asset.mediaType === row.media_type
  })
}

function metadataFor(asset: {
  name: string
  sha256: string
  byteLength: number
  mediaType: string
}): RevisionAssetMetadata {
  return {
    name: asset.name,
    sha256: asset.sha256,
    byteLength: asset.byteLength,
    mediaType: asset.mediaType,
  }
}

// Publishes an immutable revision from an existing server-recorded review.
// Everything runs in one transaction: review and manifest matching, exact asset
// verification, immutable revision and manifest inserts, then the atomic current
// pointer upsert. Any failure rolls back all writes.
export async function publishVariantRevision(
  pool: Pool,
  input: PublishRevisionInput,
): Promise<PublishedRevisionSummary> {
  const { shopId, variantId, actor, prepared } = input
  const preparedMediaTypes = mediaTypesFromAssets(prepared.assets)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    let review: ReviewRow | undefined
    if (prepared.reviewId !== undefined) {
      const result = await client.query<ReviewRow>(
        `SELECT id, content_sha256, assets_sha256, manifest, media_types
           FROM variant_reviews
          WHERE id = $1::uuid AND shop_id = $2 AND variant_id = $3`,
        [prepared.reviewId, shopId, variantId],
      )
      review = result.rows[0]
      if (!review) throw new PublicationRequestError(409, { error: 'review_not_recorded' })
      if (
        review.content_sha256 !== prepared.contentSha256 ||
        review.assets_sha256 !== prepared.assetsSha256 ||
        !manifestMatches(review.manifest, prepared.manifest) ||
        !manifestMatches(review.media_types, preparedMediaTypes)
      ) {
        throw new PublicationRequestError(409, { error: 'review_mismatch' })
      }
    } else {
      const result = await client.query<ReviewRow>(
        `SELECT id, content_sha256, assets_sha256, manifest, media_types
           FROM variant_reviews
          WHERE shop_id = $1
            AND variant_id = $2
            AND content_sha256 = $3
            AND assets_sha256 = $4
            AND manifest = $5::jsonb
            AND media_types = $6::jsonb
          ORDER BY reviewed_at DESC, id DESC
          LIMIT 1`,
        [
          shopId,
          variantId,
          prepared.contentSha256,
          prepared.assetsSha256,
          JSON.stringify(prepared.manifest),
          JSON.stringify(preparedMediaTypes),
        ],
      )
      review = result.rows[0]
      if (!review) throw new PublicationRequestError(409, { error: 'review_not_recorded' })
    }

    const reviewAssets = await client.query<ReviewAssetRow>(
      `SELECT asset_name, asset_sha256, media_type
         FROM review_assets
        WHERE review_id = $1 AND shop_id = $2 AND variant_id = $3`,
      [review.id, shopId, variantId],
    )
    if (!referenceAssetsMatch(reviewAssets.rows, prepared.assets)) {
      throw new PublicationRequestError(409, { error: 'review_mismatch' })
    }

    await ensureAssets(client, shopId, prepared.assets)

    const revisionResult = await client.query<{
      id: string
      published_by: string
      published_at: Date | string
    }>(
      `INSERT INTO published_revisions
         (shop_id, variant_id, review_id, content, content_sha256, assets_sha256, manifest, media_types, published_by)
       VALUES ($1, $2, $3::uuid, $4::jsonb, $5, $6, $7::jsonb, $8::jsonb, $9)
       RETURNING id, published_by, published_at`,
      [
        shopId,
        variantId,
        review.id,
        JSON.stringify(prepared.content),
        prepared.contentSha256,
        prepared.assetsSha256,
        JSON.stringify(prepared.manifest),
        JSON.stringify(preparedMediaTypes),
        actor,
      ],
    )
    const revision = revisionResult.rows[0]
    if (!revision) throw new Error('The published revision row was not returned.')

    for (const asset of prepared.assets) {
      await client.query(
        `INSERT INTO revision_assets
           (revision_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [revision.id, shopId, variantId, asset.name, asset.sha256, asset.mediaType],
      )
    }

    await client.query(
      `INSERT INTO published_variants (shop_id, variant_id, current_revision_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (shop_id, variant_id) DO UPDATE
         SET current_revision_id = EXCLUDED.current_revision_id,
             updated_at = now()`,
      [shopId, variantId, revision.id],
    )

    await client.query('COMMIT')
    return {
      revisionId: revision.id,
      shopId,
      variantId,
      reviewId: review.id,
      publishedBy: revision.published_by,
      publishedAt: iso(revision.published_at),
      contentSha256: prepared.contentSha256,
      assetsSha256: prepared.assetsSha256,
      assets: prepared.assets.map(metadataFor),
      manifest: prepared.manifest,
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

// Reads a pinned revision by its own id and shop/variant scope. It never consults
// the current pointer, so an older revision and its own assets remain reproducible
// after newer publications and service/database restarts.
export async function readPublishedRevision(
  pool: Pool,
  input: RevisionScope & { revisionId: string },
): Promise<PublishedRevisionSnapshot | undefined> {
  const revisionResult = await pool.query<RevisionRow>(
    `SELECT id, shop_id, variant_id, review_id, content, content_sha256, assets_sha256, manifest,
            published_by, published_at
       FROM published_revisions
      WHERE id = $1::uuid AND shop_id = $2 AND variant_id = $3`,
    [input.revisionId, input.shopId, input.variantId],
  )
  const revision = revisionResult.rows[0]
  if (!revision) return undefined

  const assetsResult = await pool.query<RevisionAssetRow>(
    `SELECT ra.asset_name, ra.asset_sha256, ra.media_type, a.bytes, a.byte_length
       FROM revision_assets ra
       JOIN assets a
         ON a.shop_id = ra.shop_id AND a.sha256 = ra.asset_sha256
      WHERE ra.revision_id = $1 AND ra.shop_id = $2 AND ra.variant_id = $3`,
    [revision.id, revision.shop_id, revision.variant_id],
  )
  // PostgreSQL locale collations order mixed-case names differently from the
  // JavaScript code-unit order used by manifests and the editor API.
  const assets: RevisionAsset[] = assetsResult.rows
    .map((asset) => ({
      name: asset.asset_name,
      sha256: asset.asset_sha256,
      byteLength: asset.byte_length,
      mediaType: asset.media_type,
      contentBase64: bytesFrom(asset.bytes).toString('base64'),
    }))
    .sort((left, right) => compareCodeUnits(left.name, right.name))
  const content =
    typeof revision.content === 'string'
      ? (JSON.parse(revision.content) as VariantContent)
      : (revision.content as VariantContent)

  const storedManifest = manifestRecord(revision.manifest)
  if (!storedManifest) throw new Error('Published revision manifest is not a string map.')
  return {
    revisionId: revision.id,
    shopId: revision.shop_id,
    variantId: revision.variant_id,
    reviewId: revision.review_id,
    publishedBy: revision.published_by,
    publishedAt: iso(revision.published_at),
    contentSha256: revision.content_sha256,
    assetsSha256: revision.assets_sha256,
    content,
    assets,
    manifest: storedManifest,
  }
}

// Focused repository helper for T4 shopper sessions: reads the current revision
// pointer for one shop and variant without loading the snapshot.
export async function readCurrentRevisionPointer(
  pool: Pool,
  scope: RevisionScope,
): Promise<CurrentRevisionPointer | undefined> {
  const result = await pool.query<{ current_revision_id: string; updated_at: Date | string }>(
    `SELECT current_revision_id, updated_at
       FROM published_variants
      WHERE shop_id = $1 AND variant_id = $2`,
    [scope.shopId, scope.variantId],
  )
  const row = result.rows[0]
  if (!row) return undefined
  return { revisionId: row.current_revision_id, updatedAt: iso(row.updated_at) }
}

// Focused repository helper for T4 shopper sessions: resolves the current pointer
// once and loads that exact pinned revision snapshot.
export async function readCurrentRevision(
  pool: Pool,
  scope: RevisionScope,
): Promise<PublishedRevisionSnapshot | undefined> {
  const pointer = await readCurrentRevisionPointer(pool, scope)
  if (!pointer) return undefined
  return readPublishedRevision(pool, { ...scope, revisionId: pointer.revisionId })
}
