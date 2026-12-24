import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Pool } from 'pg'
import { loadMigrationFiles, runMigrations } from '../../server/migrate.ts'
import {
  assetsDigest,
  contentDigest,
  createTestDatabase,
  integrationSkipReason,
  requireIntegrationDatabaseUrl,
  sha256Hex,
} from './helpers.ts'

const skip = integrationSkipReason()
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const shopA = 'shop-a'
const shopB = 'shop-b'
const ring56 = 'ring-56t'
const ring50 = 'ring-50t'
const variantOnlyB = 'only-b'

const fontBytesShopA = Buffer.from('font-bytes-shop-a')
const fontShaShopA = sha256Hex(fontBytesShopA)
const markBytesShopA = Buffer.from('<svg><path d="M0 0h10v2H0z"/></svg>')
const markShaShopA = sha256Hex(markBytesShopA)
const fontBytesShopB = Buffer.from('font-bytes-shop-b')
const fontShaShopB = sha256Hex(fontBytesShopB)

const manifestA = { 'fonts/Inter.ttf': fontShaShopA }
const manifestB = { 'artwork/mark.svg': markShaShopA, 'fonts/Inter.ttf': fontShaShopA }
const manifestShopB = { 'fonts/Inter.ttf': fontShaShopB }

const contentA = {
  units: 'mm',
  variant: ring56,
  sector: { innerRadiusMm: 70, outerRadiusMm: 100, sweepDegrees: 120 },
  provenance: {
    boltCircleDiameterMm: { basis: 'published-specification', valueMm: 110 },
  },
}
const contentB = {
  units: 'mm',
  variant: ring56,
  sector: { innerRadiusMm: 75, outerRadiusMm: 98, sweepDegrees: 120 },
  provenance: {
    boltCircleDiameterMm: { basis: 'published-specification', valueMm: 110 },
  },
}

type SqlParam = string | number | boolean | null | Buffer
type PgError = Error & { code?: string; constraint?: string }
type ExpectedPgError = { code: string; constraint?: string; message?: RegExp }

async function expectPgError(
  pool: Pool,
  sql: string,
  params: SqlParam[],
  expected: ExpectedPgError,
): Promise<PgError> {
  try {
    await pool.query(sql, params)
  } catch (error) {
    assert.ok(error instanceof Error)
    const pgError = error as PgError
    assert.equal(pgError.code, expected.code)
    if (expected.constraint !== undefined) assert.equal(pgError.constraint, expected.constraint)
    if (expected.message !== undefined) assert.match(pgError.message, expected.message)
    return pgError
  }
  assert.fail(`Expected PostgreSQL to reject: ${sql}`)
}

async function seedScopes(pool: Pool): Promise<void> {
  await pool.query('INSERT INTO shops (id) VALUES ($1), ($2)', [shopA, shopB])
  await pool.query(
    `INSERT INTO variants (shop_id, id)
     VALUES ($1, $2), ($1, $3), ($4, $2), ($4, $5)`,
    [shopA, ring56, ring50, shopB, variantOnlyB],
  )
  await pool.query(
    `INSERT INTO assets (shop_id, sha256, bytes, byte_length)
     VALUES
       ($1, $2, $3, $4),
       ($1, $5, $6, $7),
       ($8, $9, $10, $11)`,
    [
      shopA,
      fontShaShopA,
      fontBytesShopA,
      fontBytesShopA.length,
      markShaShopA,
      markBytesShopA,
      markBytesShopA.length,
      shopB,
      fontShaShopB,
      fontBytesShopB,
      fontBytesShopB.length,
    ],
  )
}

type ReviewInput = {
  shopId: string
  variantId: string
  contentSha: string
  assetsSha: string
  manifest: Record<string, string>
  mediaTypes?: Record<string, string>
  reviewer?: string
  note?: string | null
}

function mediaTypesFor(manifest: Record<string, string>, mediaType = 'application/octet-stream') {
  return Object.fromEntries(Object.keys(manifest).map((name) => [name, mediaType]))
}

async function insertReview(pool: Pool, input: ReviewInput): Promise<string> {
  const mediaTypes = input.mediaTypes ?? mediaTypesFor(input.manifest)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await client.query<{ id: string }>(
      `INSERT INTO variant_reviews
         (shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types, reviewer, note)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)
       RETURNING id`,
      [
        input.shopId,
        input.variantId,
        input.contentSha,
        input.assetsSha,
        JSON.stringify(input.manifest),
        JSON.stringify(mediaTypes),
        input.reviewer ?? 'reviewer-a',
        input.note === undefined ? 'reviewed for test' : input.note,
      ],
    )
    const reviewId = result.rows[0].id
    for (const [assetName, assetSha] of Object.entries(input.manifest)) {
      await client.query(
        `INSERT INTO review_assets
           (review_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [reviewId, input.shopId, input.variantId, assetName, assetSha, mediaTypes[assetName]],
      )
    }
    await client.query('COMMIT')
    return reviewId
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

type SeedPublicationInput = {
  shopId: string
  variantId: string
  content: unknown
  manifest: Record<string, string>
  reviewer?: string
  note?: string | null
  publishedBy?: string
}

type SeededPublication = {
  reviewId: string
  revisionId: string
  contentSha: string
  assetsSha: string
}

async function seedPublished(pool: Pool, input: SeedPublicationInput): Promise<SeededPublication> {
  const contentSha = contentDigest(input.content)
  const assetsSha = assetsDigest(input.manifest)
  const mediaTypes = mediaTypesFor(input.manifest)
  const reviewId = await insertReview(pool, {
    shopId: input.shopId,
    variantId: input.variantId,
    contentSha,
    assetsSha,
    manifest: input.manifest,
    mediaTypes,
    reviewer: input.reviewer,
    note: input.note,
  })
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const revision = await client.query<{ id: string }>(
      `INSERT INTO published_revisions
         (shop_id, variant_id, review_id, content, content_sha256, assets_sha256, manifest, media_types, published_by)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8::jsonb, $9)
       RETURNING id`,
      [
        input.shopId,
        input.variantId,
        reviewId,
        JSON.stringify(input.content),
        contentSha,
        assetsSha,
        JSON.stringify(input.manifest),
        JSON.stringify(mediaTypes),
        input.publishedBy ?? 'publisher-a',
      ],
    )
    const revisionId = revision.rows[0].id
    for (const [assetName, assetSha] of Object.entries(input.manifest)) {
      await client.query(
        `INSERT INTO revision_assets
           (revision_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [revisionId, input.shopId, input.variantId, assetName, assetSha, mediaTypes[assetName]],
      )
    }
    await client.query('COMMIT')
    return { reviewId, revisionId, contentSha, assetsSha }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

test('loadMigrationFiles returns validated SQL migrations in version order', async () => {
  const files = await loadMigrationFiles()
  assert.deepEqual(
    files.map((file) => [file.version, file.name, file.filename]),
    [['001', 'publication', '001_publication.sql']],
  )
  const sqlPath = fileURLToPath(new URL('../../server/migrations/001_publication.sql', import.meta.url))
  const checksum = sha256Hex(await readFile(sqlPath))
  assert.match(checksum, /^[0-9a-f]{64}$/)
  assert.equal(files[0].checksum, checksum)
  assert.equal(files[0].checksum, sha256Hex(files[0].sql))
})

test('integration database gating uses only TEST_DATABASE_URL', () => {
  const databaseUrl = 'postgres://user:pass@127.0.0.1:5432/app'
  assert.match(String(integrationSkipReason({ DATABASE_URL: databaseUrl })), /TEST_DATABASE_URL is not set/)
  assert.equal(integrationSkipReason({ TEST_DATABASE_URL: databaseUrl }), false)
  assert.throws(
    () => requireIntegrationDatabaseUrl({ DATABASE_URL: databaseUrl }),
    /TEST_DATABASE_URL is required/,
  )
  assert.equal(requireIntegrationDatabaseUrl({ TEST_DATABASE_URL: `  ${databaseUrl}  ` }), databaseUrl)
})

test(
  'PostgreSQL migrations apply fresh, repeat safely, and isolate the temporary schema',
  { skip },
  async () => {
    const database = await createTestDatabase('migrations-fresh')
    try {
      const isolation = await database.pool.query<{
        schema: string | null
        search_path: string
      }>("SELECT current_schema() AS schema, current_setting('search_path') AS search_path")
      assert.equal(isolation.rows[0]?.schema, database.schema)
      assert.equal(isolation.rows[0]?.search_path, database.schema)

      const first = await runMigrations(database.pool)
      assert.deepEqual(
        first.map((result) => [result.version, result.name, result.filename, result.applied]),
        [['001', 'publication', '001_publication.sql', true]],
      )
      const ledgerBefore = await database.pool.query<{
        version: string
        name: string
        checksum: string
        applied_at: Date
      }>('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version')
      assert.equal(ledgerBefore.rows.length, 1)
      assert.equal(ledgerBefore.rows[0].version, '001')
      assert.equal(ledgerBefore.rows[0].name, 'publication')
      assert.equal(ledgerBefore.rows[0].checksum, first[0].checksum)

      const second = await runMigrations(database.pool)
      assert.deepEqual(
        second.map((result) => [result.version, result.applied, result.checksum]),
        [['001', false, first[0].checksum]],
      )
      const ledgerAfter = await database.pool.query<{
        version: string
        checksum: string
        applied_at: Date
      }>('SELECT version, checksum, applied_at FROM schema_migrations ORDER BY version')
      assert.equal(ledgerAfter.rows.length, 1)
      assert.equal(ledgerAfter.rows[0].checksum, ledgerBefore.rows[0].checksum)
      assert.equal(ledgerAfter.rows[0].applied_at.getTime(), ledgerBefore.rows[0].applied_at.getTime())

      const tables = await database.pool.query<{ table_name: string }>(
        `SELECT table_name
           FROM information_schema.tables
          WHERE table_schema = $1`,
        [database.schema],
      )
      assert.deepEqual(
        tables.rows.map((row) => row.table_name).sort(),
        [
          'assets',
          'published_revisions',
          'published_variants',
          'review_assets',
          'revision_assets',
          'schema_migrations',
          'shopper_sessions',
          'shops',
          'variant_reviews',
          'variants',
        ].sort(),
      )
    } finally {
      await database.cleanup()
    }
  },
)

test('a failed migration rolls back its objects and ledger row, then reruns cleanly', { skip }, async () => {
  const database = await createTestDatabase('migrations-rollback')
  try {
    await database.pool.query('CREATE TABLE shops (existing_marker integer)')
    await assert.rejects(
      () => runMigrations(database.pool),
      (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.match(error.message, /Migration 001_publication\.sql failed/)
        assert.match(error.message, /already exists/)
        assert.ok(error.cause instanceof Error)
        return true
      },
    )

    const tables = await database.pool.query<{ table_name: string }>(
      'SELECT table_name FROM information_schema.tables WHERE table_schema = $1',
      [database.schema],
    )
    assert.deepEqual(tables.rows.map((row) => row.table_name).sort(), ['schema_migrations', 'shops'])
    const ledger = await database.pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM schema_migrations',
    )
    assert.equal(ledger.rows[0].count, 0)

    await database.pool.query('DROP TABLE shops')
    const recovered = await runMigrations(database.pool)
    assert.deepEqual(
      recovered.map((result) => [result.version, result.applied]),
      [['001', true]],
    )
    const ledgerAfter = await database.pool.query<{ version: string }>(
      'SELECT version FROM schema_migrations',
    )
    assert.deepEqual(
      ledgerAfter.rows.map((row) => row.version),
      ['001'],
    )
  } finally {
    await database.cleanup()
  }
})

test(
  'migration ledger validation fails closed for changed and missing applied migrations',
  { skip },
  async () => {
    const database = await createTestDatabase('migrations-ledger')
    try {
      const first = await runMigrations(database.pool)
      const checksum = first[0].checksum

      await database.pool.query("UPDATE schema_migrations SET checksum = $1 WHERE version = '001'", [
        '0'.repeat(64),
      ])
      await assert.rejects(() => runMigrations(database.pool), /changed after it was applied/)

      await database.pool.query("UPDATE schema_migrations SET checksum = $1 WHERE version = '001'", [
        checksum,
      ])
      await database.pool.query(
        "INSERT INTO schema_migrations (version, name, checksum) VALUES ('002', 'removed', $1)",
        [sha256Hex('removed migration')],
      )
      await assert.rejects(() => runMigrations(database.pool), /Applied migration 002_removed is missing/)

      await database.pool.query("DELETE FROM schema_migrations WHERE version = '002'")
      const repeated = await runMigrations(database.pool)
      assert.deepEqual(
        repeated.map((result) => [result.version, result.applied]),
        [['001', false]],
      )
      const rows = await database.pool.query<{ version: string; checksum: string }>(
        'SELECT version, checksum FROM schema_migrations ORDER BY version',
      )
      assert.deepEqual(rows.rows, [{ version: '001', checksum }])
    } finally {
      await database.cleanup()
    }
  },
)

test('review matching and schema checks accept valid rows and reject invalid rows', { skip }, async () => {
  const database = await createTestDatabase('migrations-validation')
  try {
    const pool = database.pool
    await runMigrations(pool)
    await seedScopes(pool)

    const storedAsset = await pool.query<{
      bytes: Buffer
      byte_length: number
    }>('SELECT bytes, byte_length FROM assets WHERE shop_id = $1 AND sha256 = $2', [shopA, fontShaShopA])
    assert.deepEqual(storedAsset.rows[0], {
      bytes: fontBytesShopA,
      byte_length: fontBytesShopA.length,
    })

    const assetInsert = `INSERT INTO assets (shop_id, sha256, bytes, byte_length)
        VALUES ($1, $2, $3, $4)`
    await expectPgError(pool, assetInsert, [shopA, 'A'.repeat(64), Buffer.from('x'), 1], {
      code: '23514',
      constraint: 'assets_sha256_format',
    })
    await expectPgError(pool, assetInsert, [shopA, sha256Hex('length-mismatch'), Buffer.from('abc'), 2], {
      code: '23514',
      constraint: 'assets_length_matches',
    })
    await expectPgError(pool, assetInsert, ['missing-shop', sha256Hex('missing-shop'), Buffer.from('x'), 1], {
      code: '23503',
      constraint: 'assets_shop_fk',
    })
    await expectPgError(pool, assetInsert, [shopA, fontShaShopA, fontBytesShopA, fontBytesShopA.length], {
      code: '23505',
      constraint: 'assets_pkey',
    })
    await expectPgError(pool, 'SELECT media_type FROM assets', [], {
      code: '42703',
    })

    await expectPgError(pool, 'INSERT INTO shops (id) VALUES ($1)', ['   '], {
      code: '23514',
      constraint: 'shops_id_not_blank',
    })
    await expectPgError(pool, 'INSERT INTO shops (id) VALUES ($1)', [shopA], {
      code: '23505',
      constraint: 'shops_pkey',
    })
    await expectPgError(pool, 'INSERT INTO variants (shop_id, id) VALUES ($1, $2)', [shopA, '   '], {
      code: '23514',
      constraint: 'variants_id_not_blank',
    })
    await expectPgError(
      pool,
      'INSERT INTO variants (shop_id, id) VALUES ($1, $2)',
      ['missing-shop', 'ring'],
      { code: '23503', constraint: 'variants_shop_fk' },
    )

    const mediaTypesA = mediaTypesFor(manifestA)
    const manifestMediaTypesB = mediaTypesFor(manifestB)
    const publication = await seedPublished(pool, {
      shopId: shopA,
      variantId: ring56,
      content: contentA,
      manifest: manifestA,
      note: 'reviewed A',
    })
    assert.match(publication.reviewId, uuidPattern)
    assert.match(publication.revisionId, uuidPattern)

    const reviewInsert = `INSERT INTO variant_reviews
        (shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types, reviewer)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)`
    await expectPgError(
      pool,
      reviewInsert,
      [
        shopA,
        ring56,
        'bad-hash',
        publication.assetsSha,
        JSON.stringify(manifestA),
        JSON.stringify(mediaTypesA),
        'reviewer',
      ],
      {
        code: '23514',
        constraint: 'variant_reviews_content_hash_format',
      },
    )
    await expectPgError(
      pool,
      reviewInsert,
      [
        shopA,
        ring56,
        publication.contentSha,
        'A'.repeat(64),
        JSON.stringify(manifestA),
        JSON.stringify(mediaTypesA),
        'reviewer',
      ],
      { code: '23514', constraint: 'variant_reviews_assets_hash_format' },
    )
    await expectPgError(
      pool,
      reviewInsert,
      [
        shopA,
        ring56,
        publication.contentSha,
        publication.assetsSha,
        JSON.stringify(manifestA),
        JSON.stringify(mediaTypesA),
        '   ',
      ],
      { code: '23514', constraint: 'variant_reviews_reviewer_not_blank' },
    )
    await expectPgError(
      pool,
      reviewInsert,
      [
        shopA,
        variantOnlyB,
        publication.contentSha,
        publication.assetsSha,
        JSON.stringify(manifestA),
        JSON.stringify(mediaTypesA),
        'reviewer',
      ],
      { code: '23503', constraint: 'variant_reviews_variant_fk' },
    )
    await expectPgError(
      pool,
      reviewInsert,
      [
        shopA,
        ring56,
        publication.contentSha,
        publication.assetsSha,
        JSON.stringify([]),
        JSON.stringify(mediaTypesA),
        'reviewer',
      ],
      { code: '23514', message: /Asset manifest and media_types must be JSON objects/ },
    )
    await expectPgError(
      pool,
      reviewInsert,
      [
        shopA,
        ring56,
        publication.contentSha,
        publication.assetsSha,
        JSON.stringify(manifestA),
        JSON.stringify([]),
        'reviewer',
      ],
      { code: '23514', message: /Asset manifest and media_types must be JSON objects/ },
    )

    const reviewAssetInsert = `INSERT INTO review_assets
        (review_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
        VALUES ($1, $2, $3, $4, $5, $6)`
    await expectPgError(
      pool,
      reviewAssetInsert,
      [publication.reviewId, shopA, ring56, 'fonts/Inter.ttf', fontShaShopA, mediaTypesA['fonts/Inter.ttf']],
      { code: '23505', constraint: 'review_assets_pkey' },
    )
    await expectPgError(
      pool,
      reviewAssetInsert,
      [publication.reviewId, shopA, ring56, '   ', fontShaShopA, 'application/octet-stream'],
      {
        code: '23514',
        message: /sealed review manifest/,
      },
    )
    await expectPgError(
      pool,
      reviewAssetInsert,
      [publication.reviewId, shopA, ring56, 'fonts/Bad.ttf', 'bad-hash', 'application/octet-stream'],
      { code: '23514', message: /sealed review manifest/ },
    )
    await expectPgError(
      pool,
      reviewAssetInsert,
      [publication.reviewId, shopA, ring56, 'fonts/Inter.ttf', fontShaShopB, 'application/octet-stream'],
      { code: '23514', message: /sealed review manifest/ },
    )
    await expectPgError(
      pool,
      reviewAssetInsert,
      [publication.reviewId, shopA, ring56, 'fonts/Inter.ttf', fontShaShopA, 'text/plain'],
      { code: '23514', message: /sealed review manifest/ },
    )

    const insertRevision = `INSERT INTO published_revisions
        (shop_id, variant_id, review_id, content, content_sha256, assets_sha256, manifest, media_types, published_by)
        VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8::jsonb, $9)`
    await expectPgError(
      pool,
      insertRevision,
      [
        shopA,
        ring56,
        publication.reviewId,
        JSON.stringify(contentA),
        sha256Hex('other-content'),
        publication.assetsSha,
        JSON.stringify(manifestA),
        JSON.stringify(mediaTypesA),
        'publisher-a',
      ],
      { code: '23514', message: /exact content, assets and reference media types/ },
    )
    await expectPgError(
      pool,
      insertRevision,
      [
        shopA,
        ring56,
        publication.reviewId,
        JSON.stringify(contentA),
        publication.contentSha,
        assetsDigest({}),
        JSON.stringify(manifestA),
        JSON.stringify(mediaTypesA),
        'publisher-a',
      ],
      { code: '23514', message: /exact content, assets and reference media types/ },
    )
    await expectPgError(
      pool,
      insertRevision,
      [
        shopA,
        ring56,
        publication.reviewId,
        JSON.stringify(contentA),
        publication.contentSha,
        publication.assetsSha,
        JSON.stringify(manifestB),
        JSON.stringify(manifestMediaTypesB),
        'publisher-a',
      ],
      { code: '23514', message: /exact content, assets and reference media types/ },
    )
    await expectPgError(
      pool,
      insertRevision,
      [
        shopA,
        ring56,
        publication.reviewId,
        JSON.stringify(contentA),
        publication.contentSha,
        publication.assetsSha,
        JSON.stringify(manifestA),
        JSON.stringify(manifestMediaTypesB),
        'publisher-a',
      ],
      { code: '23514', message: /exact content, assets and reference media types/ },
    )
    const otherVariantReview = await insertReview(pool, {
      shopId: shopA,
      variantId: ring50,
      contentSha: publication.contentSha,
      assetsSha: publication.assetsSha,
      manifest: manifestA,
    })
    const otherShopReview = await insertReview(pool, {
      shopId: shopB,
      variantId: ring56,
      contentSha: contentDigest(contentB),
      assetsSha: assetsDigest(manifestShopB),
      manifest: manifestShopB,
    })
    for (const reviewId of [otherVariantReview, otherShopReview, '00000000-0000-0000-0000-000000000000']) {
      await expectPgError(
        pool,
        insertRevision,
        [
          shopA,
          ring56,
          reviewId,
          JSON.stringify(contentA),
          publication.contentSha,
          publication.assetsSha,
          JSON.stringify(manifestA),
          JSON.stringify(mediaTypesA),
          'publisher-a',
        ],
        { code: '23503', message: /review for the same shop and variant/ },
      )
    }
    await expectPgError(
      pool,
      insertRevision,
      [
        shopA,
        ring56,
        publication.reviewId,
        JSON.stringify([]),
        publication.contentSha,
        publication.assetsSha,
        JSON.stringify(manifestA),
        JSON.stringify(mediaTypesA),
        'publisher-a',
      ],
      { code: '23514', constraint: 'published_revisions_content_object' },
    )
    await expectPgError(
      pool,
      insertRevision,
      [
        shopA,
        ring56,
        publication.reviewId,
        JSON.stringify(contentA),
        publication.contentSha,
        publication.assetsSha,
        JSON.stringify(manifestA),
        JSON.stringify(mediaTypesA),
        '   ',
      ],
      { code: '23514', constraint: 'published_revisions_published_by_not_blank' },
    )

    const storedRevision = await pool.query<{
      content: unknown
      content_sha256: string
      assets_sha256: string
      manifest: unknown
      media_types: unknown
      published_by: string
      review_id: string
    }>(
      `SELECT content, content_sha256, assets_sha256, manifest, media_types, published_by, review_id
           FROM published_revisions
          WHERE id = $1`,
      [publication.revisionId],
    )
    assert.deepEqual(storedRevision.rows[0], {
      content: contentA,
      content_sha256: publication.contentSha,
      assets_sha256: publication.assetsSha,
      manifest: manifestA,
      media_types: mediaTypesA,
      published_by: 'publisher-a',
      review_id: publication.reviewId,
    })

    const revisionAssetInsert = `INSERT INTO revision_assets
        (revision_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
        VALUES ($1, $2, $3, $4, $5, $6)`
    await expectPgError(
      pool,
      revisionAssetInsert,
      [
        publication.revisionId,
        shopA,
        ring56,
        'fonts/Inter.ttf',
        fontShaShopA,
        mediaTypesA['fonts/Inter.ttf'],
      ],
      { code: '23505', constraint: 'revision_assets_pkey' },
    )
    await expectPgError(
      pool,
      revisionAssetInsert,
      [publication.revisionId, shopA, ring56, '   ', fontShaShopA, 'application/octet-stream'],
      { code: '23514', message: /sealed revision manifest/ },
    )
    await expectPgError(
      pool,
      revisionAssetInsert,
      [publication.revisionId, shopA, ring56, 'fonts/Bad.ttf', 'bad-hash', 'application/octet-stream'],
      { code: '23514', message: /sealed revision manifest/ },
    )
    await expectPgError(
      pool,
      revisionAssetInsert,
      [publication.revisionId, shopA, ring56, 'fonts/Inter.ttf', fontShaShopB, 'application/octet-stream'],
      { code: '23514', message: /sealed revision manifest/ },
    )
    await expectPgError(
      pool,
      revisionAssetInsert,
      [publication.revisionId, shopA, ring56, 'fonts/Inter.ttf', fontShaShopA, 'text/plain'],
      { code: '23514', message: /sealed revision manifest/ },
    )
    await expectPgError(
      pool,
      revisionAssetInsert,
      ['00000000-0000-0000-0000-000000000000', shopA, ring56, 'fonts/Other.ttf', fontShaShopA, 'text/plain'],
      { code: '23503', constraint: 'revision_assets_revision_fk' },
    )

    const counts = await pool.query<{
      reviews: number
      review_assets: number
      revisions: number
      revision_assets: number
    }>(`SELECT
            (SELECT count(*)::int FROM variant_reviews) AS reviews,
            (SELECT count(*)::int FROM review_assets) AS review_assets,
            (SELECT count(*)::int FROM published_revisions) AS revisions,
            (SELECT count(*)::int FROM revision_assets) AS revision_assets`)
    assert.deepEqual(counts.rows[0], {
      reviews: 3,
      review_assets: 3,
      revisions: 1,
      revision_assets: 1,
    })
  } finally {
    await database.cleanup()
  }
})

test('composite foreign keys reject cross-shop and cross-variant references', { skip }, async () => {
  const database = await createTestDatabase('migrations-scope')
  try {
    const pool = database.pool
    await runMigrations(pool)
    await seedScopes(pool)
    const pubA = await seedPublished(pool, {
      shopId: shopA,
      variantId: ring56,
      content: contentA,
      manifest: manifestA,
    })
    const pubAOther = await seedPublished(pool, {
      shopId: shopA,
      variantId: ring50,
      content: contentA,
      manifest: manifestA,
    })
    const pubB = await seedPublished(pool, {
      shopId: shopB,
      variantId: ring56,
      content: contentB,
      manifest: manifestShopB,
    })

    await expectPgError(
      pool,
      `INSERT INTO variant_reviews
         (shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types, reviewer)
       VALUES ($1, $2, $3, $4, '{}'::jsonb, '{}'::jsonb, 'reviewer-a')`,
      [shopA, variantOnlyB, pubA.contentSha, pubA.assetsSha],
      { code: '23503', constraint: 'variant_reviews_variant_fk' },
    )

    const reviewAssetInsert = `INSERT INTO review_assets
        (review_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
        VALUES ($1, $2, $3, $4, $5, $6)`
    await expectPgError(
      pool,
      reviewAssetInsert,
      [pubA.reviewId, shopB, ring56, 'fonts/Cross.ttf', fontShaShopB, 'application/octet-stream'],
      { code: '23503', constraint: 'review_assets_review_fk' },
    )
    await expectPgError(
      pool,
      reviewAssetInsert,
      [pubA.reviewId, shopA, ring50, 'fonts/Cross.ttf', fontShaShopA, 'application/octet-stream'],
      { code: '23503', constraint: 'review_assets_review_fk' },
    )
    await expectPgError(
      pool,
      reviewAssetInsert,
      [pubA.reviewId, shopA, ring56, 'fonts/Cross.ttf', fontShaShopB, 'application/octet-stream'],
      { code: '23514', message: /sealed review manifest/ },
    )

    const revisionInsert = `INSERT INTO published_revisions
        (shop_id, variant_id, review_id, content, content_sha256, assets_sha256, manifest, media_types, published_by)
        VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8::jsonb, 'publisher-a')`
    await expectPgError(
      pool,
      revisionInsert,
      [
        shopA,
        ring56,
        pubB.reviewId,
        JSON.stringify(contentB),
        pubB.contentSha,
        pubB.assetsSha,
        JSON.stringify(manifestShopB),
        JSON.stringify(mediaTypesFor(manifestShopB)),
      ],
      { code: '23503', message: /same shop and variant/ },
    )
    await expectPgError(
      pool,
      revisionInsert,
      [
        shopA,
        ring56,
        pubAOther.reviewId,
        JSON.stringify(contentA),
        pubAOther.contentSha,
        pubAOther.assetsSha,
        JSON.stringify(manifestA),
        JSON.stringify(mediaTypesFor(manifestA)),
      ],
      { code: '23503', message: /same shop and variant/ },
    )

    const revisionAssetInsert = `INSERT INTO revision_assets
        (revision_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
        VALUES ($1, $2, $3, $4, $5, $6)`
    await expectPgError(
      pool,
      revisionAssetInsert,
      [pubA.revisionId, shopB, ring56, 'fonts/Cross.ttf', fontShaShopB, 'text/plain'],
      { code: '23503', constraint: 'revision_assets_revision_fk' },
    )
    await expectPgError(
      pool,
      revisionAssetInsert,
      [pubA.revisionId, shopA, ring50, 'fonts/Cross.ttf', fontShaShopA, 'text/plain'],
      { code: '23503', constraint: 'revision_assets_revision_fk' },
    )
    await expectPgError(
      pool,
      revisionAssetInsert,
      [pubA.revisionId, shopA, ring56, 'fonts/Cross.ttf', fontShaShopB, 'text/plain'],
      { code: '23514', message: /sealed revision manifest/ },
    )

    const pointerInsert = `INSERT INTO published_variants (shop_id, variant_id, current_revision_id)
        VALUES ($1, $2, $3)`
    await expectPgError(pool, pointerInsert, [shopB, ring56, pubA.revisionId], {
      code: '23503',
      constraint: 'published_variants_revision_fk',
    })
    await expectPgError(pool, pointerInsert, [shopA, ring56, pubB.revisionId], {
      code: '23503',
      constraint: 'published_variants_revision_fk',
    })
    await expectPgError(pool, pointerInsert, [shopA, ring56, pubAOther.revisionId], {
      code: '23503',
      constraint: 'published_variants_revision_fk',
    })
    await pool.query(pointerInsert, [shopA, ring56, pubA.revisionId])
    await pool.query(pointerInsert, [shopA, ring50, pubAOther.revisionId])
    await pool.query(pointerInsert, [shopB, ring56, pubB.revisionId])
    await expectPgError(pool, pointerInsert, [shopA, ring56, pubA.revisionId], {
      code: '23505',
      constraint: 'published_variants_pkey',
    })
    const pointers = await pool.query<{
      shop_id: string
      variant_id: string
      current_revision_id: string
    }>('SELECT shop_id, variant_id, current_revision_id FROM published_variants')
    assert.deepEqual(
      pointers.rows.map((row) => `${row.shop_id}/${row.variant_id}:${row.current_revision_id}`).sort(),
      [
        `${shopA}/${ring50}:${pubAOther.revisionId}`,
        `${shopA}/${ring56}:${pubA.revisionId}`,
        `${shopB}/${ring56}:${pubB.revisionId}`,
      ].sort(),
    )

    const sessionInsert = `INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
        VALUES ($1, $2, $3) RETURNING id`
    await expectPgError(pool, sessionInsert, [shopB, ring56, pubA.revisionId], {
      code: '23503',
      constraint: 'shopper_sessions_revision_fk',
    })
    await expectPgError(pool, sessionInsert, [shopA, ring56, pubB.revisionId], {
      code: '23503',
      constraint: 'shopper_sessions_revision_fk',
    })
    await expectPgError(pool, sessionInsert, [shopA, ring50, pubA.revisionId], {
      code: '23503',
      constraint: 'shopper_sessions_revision_fk',
    })
    const validSessionA = await pool.query<{ id: string }>(sessionInsert, [shopA, ring56, pubA.revisionId])
    const validSessionB = await pool.query<{ id: string }>(sessionInsert, [shopB, ring56, pubB.revisionId])
    assert.match(validSessionA.rows[0].id, uuidPattern)
    assert.match(validSessionB.rows[0].id, uuidPattern)
  } finally {
    await database.cleanup()
  }
})

test('append-only tables reject updates and deletes while preserving original rows', { skip }, async () => {
  const database = await createTestDatabase('migrations-append-only')
  try {
    const pool = database.pool
    await runMigrations(pool)
    await seedScopes(pool)
    const publication = await seedPublished(pool, {
      shopId: shopA,
      variantId: ring56,
      content: contentA,
      manifest: manifestA,
      reviewer: 'reviewer-a',
      note: 'reviewed A',
      publishedBy: 'publisher-a',
    })

    type AppendOnlyCase = {
      updateSql: string
      updateParams: SqlParam[]
      deleteSql: string
      deleteParams: SqlParam[]
      snapshot: () => Promise<unknown[]>
    }
    const cases: AppendOnlyCase[] = [
      {
        updateSql: `UPDATE assets SET byte_length = byte_length
                       WHERE shop_id = $1 AND sha256 = $2`,
        updateParams: [shopA, fontShaShopA],
        deleteSql: 'DELETE FROM assets WHERE shop_id = $1 AND sha256 = $2',
        deleteParams: [shopA, fontShaShopA],
        snapshot: async () =>
          (
            await pool.query('SELECT bytes, byte_length FROM assets WHERE shop_id = $1 AND sha256 = $2', [
              shopA,
              fontShaShopA,
            ])
          ).rows,
      },
      {
        updateSql: "UPDATE variant_reviews SET note = 'changed' WHERE id = $1",
        updateParams: [publication.reviewId],
        deleteSql: 'DELETE FROM variant_reviews WHERE id = $1',
        deleteParams: [publication.reviewId],
        snapshot: async () =>
          (
            await pool.query('SELECT reviewer, note FROM variant_reviews WHERE id = $1', [
              publication.reviewId,
            ])
          ).rows,
      },
      {
        updateSql: `UPDATE review_assets SET asset_sha256 = $1
                       WHERE review_id = $2 AND asset_name = $3`,
        updateParams: [fontShaShopB, publication.reviewId, 'fonts/Inter.ttf'],
        deleteSql: 'DELETE FROM review_assets WHERE review_id = $1 AND asset_name = $2',
        deleteParams: [publication.reviewId, 'fonts/Inter.ttf'],
        snapshot: async () =>
          (
            await pool.query('SELECT asset_name, asset_sha256 FROM review_assets WHERE review_id = $1', [
              publication.reviewId,
            ])
          ).rows,
      },
      {
        updateSql: "UPDATE published_revisions SET published_by = 'changed' WHERE id = $1",
        updateParams: [publication.revisionId],
        deleteSql: 'DELETE FROM published_revisions WHERE id = $1',
        deleteParams: [publication.revisionId],
        snapshot: async () =>
          (
            await pool.query(
              `SELECT content, content_sha256, assets_sha256, published_by
                   FROM published_revisions
                  WHERE id = $1`,
              [publication.revisionId],
            )
          ).rows,
      },
      {
        updateSql: `UPDATE revision_assets SET asset_sha256 = $1
                       WHERE revision_id = $2 AND asset_name = $3`,
        updateParams: [fontShaShopB, publication.revisionId, 'fonts/Inter.ttf'],
        deleteSql: 'DELETE FROM revision_assets WHERE revision_id = $1 AND asset_name = $2',
        deleteParams: [publication.revisionId, 'fonts/Inter.ttf'],
        snapshot: async () =>
          (
            await pool.query('SELECT asset_name, asset_sha256 FROM revision_assets WHERE revision_id = $1', [
              publication.revisionId,
            ])
          ).rows,
      },
    ]

    for (const entry of cases) {
      const before = await entry.snapshot()
      assert.equal(before.length, 1)
      await expectPgError(pool, entry.updateSql, entry.updateParams, {
        code: '23001',
        message: /append-only/,
      })
      await expectPgError(pool, entry.deleteSql, entry.deleteParams, {
        code: '23001',
        message: /append-only/,
      })
      assert.deepEqual(await entry.snapshot(), before)
    }
  } finally {
    await database.cleanup()
  }
})

test(
  'shopper sessions stay pinned across pointer moves and failed updates, and publication rollback is atomic',
  { skip },
  async () => {
    const database = await createTestDatabase('migrations-sessions')
    try {
      const pool = database.pool
      await runMigrations(pool)
      await seedScopes(pool)
      const pubA = await seedPublished(pool, {
        shopId: shopA,
        variantId: ring56,
        content: contentA,
        manifest: manifestA,
      })
      const pubB = await seedPublished(pool, {
        shopId: shopA,
        variantId: ring56,
        content: contentB,
        manifest: manifestB,
      })

      await pool.query(
        `INSERT INTO published_variants (shop_id, variant_id, current_revision_id)
         VALUES ($1, $2, $3)`,
        [shopA, ring56, pubA.revisionId],
      )
      const insertedSession = await pool.query<{ id: string }>(
        `INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
         VALUES ($1, $2, $3) RETURNING id`,
        [shopA, ring56, pubA.revisionId],
      )
      const sessionA = insertedSession.rows[0].id

      const moved = await pool.query<{ current_revision_id: string }>(
        `INSERT INTO published_variants (shop_id, variant_id, current_revision_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (shop_id, variant_id) DO UPDATE
           SET current_revision_id = EXCLUDED.current_revision_id, updated_at = now()
         RETURNING current_revision_id`,
        [shopA, ring56, pubB.revisionId],
      )
      assert.equal(moved.rows[0].current_revision_id, pubB.revisionId)
      const pointerRows = await pool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [shopA, ring56],
      )
      assert.deepEqual(pointerRows.rows, [{ current_revision_id: pubB.revisionId }])

      const pinnedA = await pool.query<{ revision_id: string; content: unknown }>(
        `SELECT s.revision_id, r.content
           FROM shopper_sessions s
           JOIN published_revisions r
             ON r.id = s.revision_id AND r.shop_id = s.shop_id AND r.variant_id = s.variant_id
          WHERE s.id = $1`,
        [sessionA],
      )
      assert.deepEqual(pinnedA.rows, [{ revision_id: pubA.revisionId, content: contentA }])
      const manifestRowsA = await pool.query<{ asset_name: string; asset_sha256: string }>(
        `SELECT ra.asset_name, ra.asset_sha256
           FROM shopper_sessions s
           JOIN revision_assets ra
             ON ra.revision_id = s.revision_id AND ra.shop_id = s.shop_id AND ra.variant_id = s.variant_id
          WHERE s.id = $1`,
        [sessionA],
      )
      assert.deepEqual(manifestRowsA.rows, [{ asset_name: 'fonts/Inter.ttf', asset_sha256: fontShaShopA }])

      const insertedSessionB = await pool.query<{ id: string }>(
        `INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
         VALUES ($1, $2, $3) RETURNING id`,
        [shopA, ring56, pubB.revisionId],
      )
      const sessionB = insertedSessionB.rows[0].id
      const pinnedB = await pool.query<{ revision_id: string; content: unknown }>(
        `SELECT s.revision_id, r.content
           FROM shopper_sessions s
           JOIN published_revisions r
             ON r.id = s.revision_id AND r.shop_id = s.shop_id AND r.variant_id = s.variant_id
          WHERE s.id = $1`,
        [sessionB],
      )
      assert.deepEqual(pinnedB.rows, [{ revision_id: pubB.revisionId, content: contentB }])
      const manifestRowsB = await pool.query<{ asset_name: string; asset_sha256: string }>(
        `SELECT ra.asset_name, ra.asset_sha256
           FROM shopper_sessions s
           JOIN revision_assets ra
             ON ra.revision_id = s.revision_id AND ra.shop_id = s.shop_id AND ra.variant_id = s.variant_id
          WHERE s.id = $1`,
        [sessionB],
      )
      assert.deepEqual(
        manifestRowsB.rows.map((row) => `${row.asset_name}:${row.asset_sha256}`).sort(),
        [`artwork/mark.svg:${markShaShopA}`, `fonts/Inter.ttf:${fontShaShopA}`].sort(),
      )

      await expectPgError(
        pool,
        'UPDATE shopper_sessions SET revision_id = $1 WHERE id = $2',
        [pubB.revisionId, sessionA],
        { code: '23001', message: /pinned/ },
      )
      await expectPgError(
        pool,
        'UPDATE shopper_sessions SET variant_id = $1 WHERE id = $2',
        [ring50, sessionA],
        { code: '23001', message: /pinned/ },
      )
      const storedSession = await pool.query<{
        shop_id: string
        variant_id: string
        revision_id: string
      }>('SELECT shop_id, variant_id, revision_id FROM shopper_sessions WHERE id = $1', [sessionA])
      assert.deepEqual(storedSession.rows, [
        { shop_id: shopA, variant_id: ring56, revision_id: pubA.revisionId },
      ])

      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const reviewC = await client.query<{ id: string }>(
          `INSERT INTO variant_reviews
             (shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types, reviewer)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, 'reviewer-a') RETURNING id`,
          [
            shopA,
            ring56,
            pubA.contentSha,
            pubA.assetsSha,
            JSON.stringify(manifestA),
            JSON.stringify(mediaTypesFor(manifestA)),
          ],
        )
        await client.query(
          `INSERT INTO review_assets
             (review_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
           VALUES ($1, $2, $3, 'fonts/Inter.ttf', $4, $5)`,
          [reviewC.rows[0].id, shopA, ring56, fontShaShopA, mediaTypesFor(manifestA)['fonts/Inter.ttf']],
        )
        const revisionC = await client.query<{ id: string }>(
          `INSERT INTO published_revisions
             (shop_id, variant_id, review_id, content, content_sha256, assets_sha256, manifest, media_types, published_by)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8::jsonb, 'publisher-a') RETURNING id`,
          [
            shopA,
            ring56,
            reviewC.rows[0].id,
            JSON.stringify(contentA),
            pubA.contentSha,
            pubA.assetsSha,
            JSON.stringify(manifestA),
            JSON.stringify(mediaTypesFor(manifestA)),
          ],
        )
        await client.query(
          `INSERT INTO revision_assets
             (revision_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
           VALUES ($1, $2, $3, 'fonts/Inter.ttf', $4, $5)`,
          [revisionC.rows[0].id, shopA, ring56, fontShaShopA, mediaTypesFor(manifestA)['fonts/Inter.ttf']],
        )
        await client.query(
          `UPDATE published_variants SET current_revision_id = $1
            WHERE shop_id = $2 AND variant_id = $3`,
          [revisionC.rows[0].id, shopA, ring56],
        )
        await client.query('ROLLBACK')
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        client.release()
      }

      const pointerAfterRollback = await pool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [shopA, ring56],
      )
      assert.deepEqual(pointerAfterRollback.rows, [{ current_revision_id: pubB.revisionId }])
      const counts = await pool.query<{
        reviews: number
        revisions: number
        sessions: number
      }>(`SELECT
            (SELECT count(*)::int FROM variant_reviews) AS reviews,
            (SELECT count(*)::int FROM published_revisions) AS revisions,
            (SELECT count(*)::int FROM shopper_sessions) AS sessions`)
      assert.deepEqual(counts.rows[0], { reviews: 2, revisions: 2, sessions: 2 })
    } finally {
      await database.cleanup()
    }
  },
)
