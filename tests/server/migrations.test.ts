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
    [
      ['001', 'publication', '001_publication.sql'],
      ['002', 'shopper_submissions', '002_shopper_submissions.sql'],
      ['003', 'order_line_bindings', '003_order_line_bindings.sql'],
    ],
  )
  for (const [index, filename] of [
    '001_publication.sql',
    '002_shopper_submissions.sql',
    '003_order_line_bindings.sql',
  ].entries()) {
    const sqlPath = fileURLToPath(new URL(`../../server/migrations/${filename}`, import.meta.url))
    const checksum = sha256Hex(await readFile(sqlPath))
    assert.match(checksum, /^[0-9a-f]{64}$/)
    assert.equal(files[index].checksum, checksum)
    assert.equal(files[index].checksum, sha256Hex(files[index].sql))
  }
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
        [
          ['001', 'publication', '001_publication.sql', true],
          ['002', 'shopper_submissions', '002_shopper_submissions.sql', true],
          ['003', 'order_line_bindings', '003_order_line_bindings.sql', true],
        ],
      )
      const ledgerBefore = await database.pool.query<{
        version: string
        name: string
        checksum: string
        applied_at: Date
      }>('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version')
      assert.equal(ledgerBefore.rows.length, 3)
      assert.deepEqual(
        ledgerBefore.rows.map((row) => [row.version, row.name]),
        [
          ['001', 'publication'],
          ['002', 'shopper_submissions'],
          ['003', 'order_line_bindings'],
        ],
      )
      for (const [index, row] of ledgerBefore.rows.entries()) {
        assert.equal(row.checksum, first[index].checksum)
      }

      const second = await runMigrations(database.pool)
      assert.deepEqual(
        second.map((result) => [result.version, result.applied, result.checksum]),
        [
          ['001', false, first[0].checksum],
          ['002', false, first[1].checksum],
          ['003', false, first[2].checksum],
        ],
      )
      const ledgerAfter = await database.pool.query<{
        version: string
        checksum: string
        applied_at: Date
      }>('SELECT version, checksum, applied_at FROM schema_migrations ORDER BY version')
      assert.equal(ledgerAfter.rows.length, 3)
      assert.deepEqual(
        ledgerAfter.rows.map((row) => [row.version, row.checksum, row.applied_at.getTime()]),
        ledgerBefore.rows.map((row) => [row.version, row.checksum, row.applied_at.getTime()]),
      )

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
          'order_confirmations',
          'order_line_bindings',
          'published_revisions',
          'published_variants',
          'review_assets',
          'revision_assets',
          'schema_migrations',
          'shopper_sessions',
          'shopper_submissions',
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
      [
        ['001', true],
        ['002', true],
        ['003', true],
      ],
    )
    const ledgerAfter = await database.pool.query<{ version: string }>(
      'SELECT version FROM schema_migrations ORDER BY version',
    )
    assert.deepEqual(
      ledgerAfter.rows.map((row) => row.version),
      ['001', '002', '003'],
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
      const checksum002 = first[1].checksum
      const checksum003 = first[2].checksum

      await database.pool.query("UPDATE schema_migrations SET checksum = $1 WHERE version = '001'", [
        '0'.repeat(64),
      ])
      await assert.rejects(() => runMigrations(database.pool), /changed after it was applied/)

      await database.pool.query("UPDATE schema_migrations SET checksum = $1 WHERE version = '001'", [
        checksum,
      ])
      await database.pool.query("UPDATE schema_migrations SET checksum = $1 WHERE version = '002'", [
        '1'.repeat(64),
      ])
      await assert.rejects(() => runMigrations(database.pool), /changed after it was applied/)
      await database.pool.query("UPDATE schema_migrations SET checksum = $1 WHERE version = '002'", [
        checksum002,
      ])
      await database.pool.query("UPDATE schema_migrations SET checksum = $1 WHERE version = '003'", [
        '2'.repeat(64),
      ])
      await assert.rejects(() => runMigrations(database.pool), /changed after it was applied/)
      await database.pool.query("UPDATE schema_migrations SET checksum = $1 WHERE version = '003'", [
        checksum003,
      ])

      await database.pool.query(
        "INSERT INTO schema_migrations (version, name, checksum) VALUES ('999', 'removed', $1)",
        [sha256Hex('removed migration')],
      )
      await assert.rejects(() => runMigrations(database.pool), /Applied migration 999_removed is missing/)

      await database.pool.query("DELETE FROM schema_migrations WHERE version = '999'")
      const repeated = await runMigrations(database.pool)
      assert.deepEqual(
        repeated.map((result) => [result.version, result.applied]),
        [
          ['001', false],
          ['002', false],
          ['003', false],
        ],
      )
      const rows = await database.pool.query<{ version: string; checksum: string }>(
        'SELECT version, checksum FROM schema_migrations ORDER BY version',
      )
      assert.deepEqual(rows.rows, [
        { version: '001', checksum },
        { version: '002', checksum: checksum002 },
        { version: '003', checksum: checksum003 },
      ])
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

test(
  'migration 002 adds shopper submission scope, composite foreign keys, checks and append-only trigger',
  { skip },
  async () => {
    const database = await createTestDatabase('migrations-submissions')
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
      const sessionInsert = `INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
        VALUES ($1, $2, $3) RETURNING id`
      const sessionA = (await pool.query<{ id: string }>(sessionInsert, [shopA, ring56, pubA.revisionId]))
        .rows[0].id
      const sessionOther = (
        await pool.query<{ id: string }>(sessionInsert, [shopA, ring50, pubAOther.revisionId])
      ).rows[0].id
      const sessionB = (await pool.query<{ id: string }>(sessionInsert, [shopB, ring56, pubB.revisionId]))
        .rows[0].id

      const uniqueDefinition = await pool.query<{ definition: string }>(
        `SELECT pg_get_constraintdef(oid) AS definition
           FROM pg_constraint
          WHERE conrelid = 'shopper_sessions'::regclass
            AND conname = 'shopper_sessions_submission_scope_unique'`,
      )
      assert.match(
        uniqueDefinition.rows[0]?.definition ?? '',
        /UNIQUE \(id, shop_id, variant_id, revision_id\)/,
      )

      const foreignKeys = await pool.query<{ conname: string; definition: string }>(
        `SELECT conname, pg_get_constraintdef(oid) AS definition
           FROM pg_constraint
          WHERE conrelid = 'shopper_submissions'::regclass AND contype = 'f'
          ORDER BY conname`,
      )
      assert.deepEqual(
        foreignKeys.rows.map((row) => row.conname),
        ['shopper_submissions_revision_fk', 'shopper_submissions_session_fk'],
      )
      const foreignKeyByName = new Map(foreignKeys.rows.map((row) => [row.conname, row.definition]))
      assert.match(
        foreignKeyByName.get('shopper_submissions_session_fk') ?? '',
        /FOREIGN KEY \(session_id, shop_id, variant_id, revision_id\) REFERENCES shopper_sessions\(id, shop_id, variant_id, revision_id\) ON DELETE RESTRICT/,
      )
      assert.match(
        foreignKeyByName.get('shopper_submissions_revision_fk') ?? '',
        /FOREIGN KEY \(revision_id, shop_id, variant_id\) REFERENCES published_revisions\(id, shop_id, variant_id\) ON DELETE RESTRICT/,
      )

      const checkConstraints = await pool.query<{ conname: string }>(
        `SELECT conname
           FROM pg_constraint
          WHERE conrelid = 'shopper_submissions'::regclass AND contype = 'c'
          ORDER BY conname`,
      )
      assert.deepEqual(
        checkConstraints.rows.map((row) => row.conname),
        [
          'shopper_submissions_content_hash_format',
          'shopper_submissions_content_object',
          'shopper_submissions_finish_id_not_blank',
          'shopper_submissions_finish_object',
          'shopper_submissions_fit_object',
          'shopper_submissions_fit_valid',
          'shopper_submissions_name_length',
          'shopper_submissions_name_not_blank',
          'shopper_submissions_preview_object',
          'shopper_submissions_target_layer_nonempty',
        ],
      )

      const triggers = await pool.query<{ name: string; definition: string }>(
        `SELECT tgname AS name, pg_get_triggerdef(oid) AS definition
           FROM pg_trigger
          WHERE tgrelid = 'shopper_submissions'::regclass AND NOT tgisinternal`,
      )
      assert.equal(triggers.rows.length, 1)
      assert.equal(triggers.rows[0]?.name, 'shopper_submissions_append_only')
      assert.match(
        triggers.rows[0]?.definition ?? '',
        /BEFORE (?:DELETE OR UPDATE|UPDATE OR DELETE) ON .*shopper_submissions .*EXECUTE FUNCTION reject_append_only_mutation\(\)/,
      )

      const columns = await pool.query<{ column_name: string }>(
        `SELECT column_name
           FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'shopper_submissions'
          ORDER BY ordinal_position`,
      )
      assert.deepEqual(
        columns.rows.map((row) => row.column_name),
        [
          'id',
          'shop_id',
          'variant_id',
          'session_id',
          'revision_id',
          'target_layer_id',
          'name',
          'finish_id',
          'finish',
          'content',
          'content_sha256',
          'preview',
          'fit',
          'created_at',
        ],
      )

      const insertSubmission = `INSERT INTO shopper_submissions
        (shop_id, variant_id, session_id, revision_id, target_layer_id, name, finish_id,
         finish, content, content_sha256, preview, fit)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11::jsonb, $12::jsonb)
        RETURNING id`
      const validSubmission = {
        values: (): SqlParam[] => [
          shopA,
          ring56,
          sessionA,
          pubA.revisionId,
          'caption',
          'ALPINE',
          'satin',
          JSON.stringify({ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }),
          JSON.stringify({ finishId: 'satin', preset: {} }),
          sha256Hex('valid-submission-content'),
          JSON.stringify({ targetLayerId: 'caption' }),
          JSON.stringify({ valid: true, blockers: [], layers: [] }),
        ],
      }
      const replace = (index: number, value: SqlParam): SqlParam[] => {
        const values = validSubmission.values()
        values[index] = value
        return values
      }

      const assetsBefore = await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM assets')
      const inserted = await pool.query<{ id: string }>(insertSubmission, validSubmission.values())
      const submissionId = inserted.rows[0].id
      assert.match(submissionId, uuidPattern)
      const assetsAfter = await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM assets')
      assert.equal(assetsAfter.rows[0].count, assetsBefore.rows[0].count)

      // Cross-scope session and revision tuples are rejected by the composite FKs.
      const crossScopeCases: Array<{ label: string; values: SqlParam[] }> = [
        {
          label: 'session from another shop',
          values: replace(2, sessionB),
        },
        {
          label: 'session from another variant',
          values: replace(2, sessionOther),
        },
        {
          label: 'session with another revision',
          values: replace(3, pubAOther.revisionId),
        },
        {
          label: 'unknown session id',
          values: replace(2, '00000000-0000-0000-0000-000000000000'),
        },
      ]
      for (const testCase of crossScopeCases) {
        await expectPgError(pool, insertSubmission, testCase.values, {
          code: '23503',
          constraint: 'shopper_submissions_session_fk',
        })
      }

      const checkCases: Array<{
        label: string
        index: number
        value: SqlParam
        constraint: string
        extra?: Array<{ index: number; value: SqlParam }>
      }> = [
        { label: 'empty name', index: 5, value: '', constraint: 'shopper_submissions_name_length' },
        { label: 'blank name', index: 5, value: '   ', constraint: 'shopper_submissions_name_not_blank' },
        {
          label: 'overlong name',
          index: 5,
          value: 'x'.repeat(129),
          constraint: 'shopper_submissions_name_length',
        },
        {
          label: 'empty target layer',
          index: 4,
          value: '',
          constraint: 'shopper_submissions_target_layer_nonempty',
        },
        {
          label: 'blank finish id',
          index: 6,
          value: '   ',
          constraint: 'shopper_submissions_finish_id_not_blank',
          extra: [
            { index: 7, value: JSON.stringify({ id: '   ', name: 'Satin silver' }) },
            { index: 8, value: JSON.stringify({ finishId: '   ', preset: {} }) },
          ],
        },
        {
          label: 'uppercase content hash',
          index: 9,
          value: 'A'.repeat(64),
          constraint: 'shopper_submissions_content_hash_format',
        },
        {
          label: 'short content hash',
          index: 9,
          value: 'abc',
          constraint: 'shopper_submissions_content_hash_format',
        },
        {
          label: 'finish array',
          index: 7,
          value: JSON.stringify([]),
          constraint: 'shopper_submissions_finish_object',
        },
        {
          label: 'finish null',
          index: 7,
          value: 'null',
          constraint: 'shopper_submissions_finish_object',
        },
        {
          label: 'finish missing id',
          index: 7,
          value: JSON.stringify({ name: 'Satin silver' }),
          constraint: 'shopper_submissions_finish_object',
        },
        {
          label: 'finish id null',
          index: 7,
          value: JSON.stringify({ id: null, name: 'Satin silver' }),
          constraint: 'shopper_submissions_finish_object',
        },
        {
          label: 'finish id number',
          index: 7,
          value: JSON.stringify({ id: 7, name: 'Satin silver' }),
          constraint: 'shopper_submissions_finish_object',
        },
        {
          label: 'finish id boolean',
          index: 7,
          value: JSON.stringify({ id: true, name: 'Satin silver' }),
          constraint: 'shopper_submissions_finish_object',
        },
        {
          label: 'finish id mismatch',
          index: 7,
          value: JSON.stringify({ id: 'black', name: 'Black oxide' }),
          constraint: 'shopper_submissions_finish_object',
        },
        {
          label: 'content array',
          index: 8,
          value: JSON.stringify([]),
          constraint: 'shopper_submissions_content_object',
        },
        {
          label: 'content null',
          index: 8,
          value: 'null',
          constraint: 'shopper_submissions_content_object',
        },
        {
          label: 'content missing finishId',
          index: 8,
          value: JSON.stringify({ preset: {} }),
          constraint: 'shopper_submissions_content_object',
        },
        {
          label: 'content finishId null',
          index: 8,
          value: JSON.stringify({ finishId: null, preset: {} }),
          constraint: 'shopper_submissions_content_object',
        },
        {
          label: 'content finishId number',
          index: 8,
          value: JSON.stringify({ finishId: 7, preset: {} }),
          constraint: 'shopper_submissions_content_object',
        },
        {
          label: 'content finish mismatch',
          index: 8,
          value: JSON.stringify({ finishId: 'black' }),
          constraint: 'shopper_submissions_content_object',
        },
        {
          label: 'preview array',
          index: 10,
          value: JSON.stringify([]),
          constraint: 'shopper_submissions_preview_object',
        },
        {
          label: 'preview null',
          index: 10,
          value: 'null',
          constraint: 'shopper_submissions_preview_object',
        },
        {
          label: 'fit array',
          index: 11,
          value: JSON.stringify([]),
          constraint: 'shopper_submissions_fit_object',
        },
        {
          label: 'fit null',
          index: 11,
          value: 'null',
          constraint: 'shopper_submissions_fit_object',
        },
        {
          label: 'fit valid false',
          index: 11,
          value: JSON.stringify({ valid: false }),
          constraint: 'shopper_submissions_fit_valid',
        },
        {
          label: 'fit valid null',
          index: 11,
          value: JSON.stringify({ valid: null }),
          constraint: 'shopper_submissions_fit_valid',
        },
        {
          label: 'fit valid string true',
          index: 11,
          value: JSON.stringify({ valid: 'true' }),
          constraint: 'shopper_submissions_fit_valid',
        },
        {
          label: 'fit valid number',
          index: 11,
          value: JSON.stringify({ valid: 1 }),
          constraint: 'shopper_submissions_fit_valid',
        },
        {
          label: 'fit missing valid',
          index: 11,
          value: JSON.stringify({ blockers: [] }),
          constraint: 'shopper_submissions_fit_valid',
        },
      ]
      for (const testCase of checkCases) {
        const values = replace(testCase.index, testCase.value)
        for (const patch of testCase.extra ?? []) values[patch.index] = patch.value
        await expectPgError(pool, insertSubmission, values, {
          code: '23514',
          constraint: testCase.constraint,
        })
      }

      for (const targetLayerId of ['   ', 'x'.repeat(300)]) {
        const insertedTarget = await pool.query<{ id: string }>(insertSubmission, replace(4, targetLayerId))
        assert.match(insertedTarget.rows[0].id, uuidPattern)
        const stored = await pool.query<{ target_layer_id: string }>(
          'SELECT target_layer_id FROM shopper_submissions WHERE id = $1',
          [insertedTarget.rows[0].id],
        )
        assert.deepEqual(stored.rows, [{ target_layer_id: targetLayerId }])
      }

      const before = await pool.query(
        `SELECT id, shop_id, variant_id, session_id, revision_id, target_layer_id, name, finish_id,
                finish, content, content_sha256, preview, fit, created_at
           FROM shopper_submissions
          WHERE id = $1`,
        [submissionId],
      )
      assert.equal(before.rows.length, 1)
      await expectPgError(
        pool,
        "UPDATE shopper_submissions SET name = 'CHANGED' WHERE id = $1",
        [submissionId],
        { code: '23001', message: /append-only/ },
      )
      await expectPgError(pool, 'DELETE FROM shopper_submissions WHERE id = $1', [submissionId], {
        code: '23001',
        message: /append-only/,
      })
      const after = await pool.query(
        `SELECT id, shop_id, variant_id, session_id, revision_id, target_layer_id, name, finish_id,
                finish, content, content_sha256, preview, fit, created_at
           FROM shopper_submissions
          WHERE id = $1`,
        [submissionId],
      )
      assert.deepEqual(after.rows, before.rows)
    } finally {
      await database.cleanup()
    }
  },
)

test(
  'migration 003 adds order confirmation tables, binding scope constraint, composite FKs, checks, index and append-only triggers',
  { skip },
  async () => {
    const database = await createTestDatabase('migrations-orders')
    try {
      const pool = database.pool
      await runMigrations(pool)
      await seedScopes(pool)

      const bindingScope = await pool.query<{ definition: string }>(
        `SELECT pg_get_constraintdef(oid) AS definition
           FROM pg_constraint
          WHERE conrelid = 'shopper_submissions'::regclass
            AND conname = 'shopper_submissions_binding_scope_unique'`,
      )
      assert.match(
        bindingScope.rows[0]?.definition ?? '',
        /UNIQUE \(id, shop_id, variant_id, session_id, revision_id\)/,
      )

      const columnRows = async (table: string) =>
        (
          await pool.query<{ column_name: string }>(
            `SELECT column_name
               FROM information_schema.columns
              WHERE table_schema = current_schema() AND table_name = $1
              ORDER BY ordinal_position`,
            [table],
          )
        ).rows.map((row) => row.column_name)
      assert.deepEqual(await columnRows('order_confirmations'), [
        'shop_id',
        'order_id',
        'confirmed_by',
        'confirmed_at',
      ])
      assert.deepEqual(await columnRows('order_line_bindings'), [
        'shop_id',
        'order_id',
        'order_line_id',
        'submission_id',
        'variant_id',
        'session_id',
        'revision_id',
      ])

      const constraints = await pool.query<{
        conname: string
        contype: string
        definition: string
      }>(
        `SELECT conname, contype::text AS contype, pg_get_constraintdef(oid) AS definition
           FROM pg_constraint
          WHERE conrelid IN ('order_confirmations'::regclass, 'order_line_bindings'::regclass)
            AND contype IN ('p', 'c', 'f')
          ORDER BY conrelid::regclass::text, contype, conname`,
      )
      const byName = new Map(constraints.rows.map((row) => [row.conname, row]))
      assert.deepEqual(
        constraints.rows
          .filter((row) => row.contype === 'c')
          .map((row) => row.conname)
          .sort(),
        [
          'order_confirmations_confirmed_by_not_blank',
          'order_confirmations_order_id_not_blank',
          'order_line_bindings_order_line_id_not_blank',
        ],
      )
      assert.match(
        byName.get('order_confirmations_pkey')?.definition ?? '',
        /^PRIMARY KEY \(shop_id, order_id\)$/,
      )
      assert.match(
        byName.get('order_line_bindings_pkey')?.definition ?? '',
        /^PRIMARY KEY \(shop_id, order_id, order_line_id\)$/,
      )
      assert.match(
        byName.get('order_confirmations_shop_fk')?.definition ?? '',
        /^FOREIGN KEY \(shop_id\) REFERENCES shops\(id\) ON DELETE RESTRICT$/,
      )
      assert.match(
        byName.get('order_line_bindings_confirmation_fk')?.definition ?? '',
        /^FOREIGN KEY \(shop_id, order_id\) REFERENCES order_confirmations\(shop_id, order_id\) ON DELETE RESTRICT$/,
      )
      assert.match(
        byName.get('order_line_bindings_submission_fk')?.definition ?? '',
        /^FOREIGN KEY \(submission_id, shop_id, variant_id, session_id, revision_id\) REFERENCES shopper_submissions\(id, shop_id, variant_id, session_id, revision_id\) ON DELETE RESTRICT$/,
      )

      const triggers = await pool.query<{ table_name: string; name: string; definition: string }>(
        `SELECT c.relname AS table_name, t.tgname AS name, pg_get_triggerdef(t.oid) AS definition
           FROM pg_trigger t
           JOIN pg_class c ON c.oid = t.tgrelid
          WHERE t.tgrelid IN ('order_confirmations'::regclass, 'order_line_bindings'::regclass)
            AND NOT t.tgisinternal
          ORDER BY c.relname`,
      )
      assert.deepEqual(
        triggers.rows.map((row) => [row.table_name, row.name]),
        [
          ['order_confirmations', 'order_confirmations_append_only'],
          ['order_line_bindings', 'order_line_bindings_append_only'],
        ],
      )
      for (const trigger of triggers.rows) {
        assert.match(
          trigger.definition,
          /BEFORE (?:UPDATE OR DELETE|DELETE OR UPDATE) ON .*(?:order_confirmations|order_line_bindings) .*EXECUTE FUNCTION reject_append_only_mutation\(\)/,
        )
      }

      const indexes = await pool.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef
           FROM pg_indexes
          WHERE schemaname = current_schema()
            AND tablename = 'order_line_bindings'
            AND indexname = 'order_line_bindings_submission_idx'`,
      )
      assert.equal(indexes.rows.length, 1)
      assert.match(indexes.rows[0].indexdef, /\(submission_id, shop_id\)/)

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
      const insertSession = `INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
        VALUES ($1, $2, $3) RETURNING id`
      const sessionA = (await pool.query<{ id: string }>(insertSession, [shopA, ring56, pubA.revisionId]))
        .rows[0].id
      const sessionOther = (
        await pool.query<{ id: string }>(insertSession, [shopA, ring50, pubAOther.revisionId])
      ).rows[0].id
      const sessionB = (await pool.query<{ id: string }>(insertSession, [shopB, ring56, pubB.revisionId]))
        .rows[0].id

      const insertSubmission = `INSERT INTO shopper_submissions
          (shop_id, variant_id, session_id, revision_id, target_layer_id, name, finish_id,
           finish, content, content_sha256, preview, fit)
        VALUES ($1, $2, $3, $4, 'caption', 'ALPINE', 'satin',
                '{"id":"satin","name":"Satin silver"}'::jsonb,
                '{"finishId":"satin","preset":{}}'::jsonb, $5,
                '{"targetLayerId":"caption"}'::jsonb,
                '{"valid":true,"blockers":[],"layers":[]}'::jsonb)
        RETURNING id`
      const insertSubmissionRow = async (
        shopId: string,
        variantId: string,
        sessionId: string,
        revisionId: string,
        label: string,
      ) =>
        (
          await pool.query<{ id: string }>(insertSubmission, [
            shopId,
            variantId,
            sessionId,
            revisionId,
            sha256Hex(`order-migration-${label}`),
          ])
        ).rows[0].id
      const subA = await insertSubmissionRow(shopA, ring56, sessionA, pubA.revisionId, 'a')
      const subOther = await insertSubmissionRow(shopA, ring50, sessionOther, pubAOther.revisionId, 'other')
      const subB = await insertSubmissionRow(shopB, ring56, sessionB, pubB.revisionId, 'b')

      const insertHeader = `INSERT INTO order_confirmations (shop_id, order_id, confirmed_by)
        VALUES ($1, $2, $3)`
      await pool.query(insertHeader, [shopA, 'order-1', 'operator-mia'])
      await pool.query(insertHeader, [shopB, 'order-1', 'operator-ben'])
      await expectPgError(pool, insertHeader, [shopA, '   ', 'operator-mia'], {
        code: '23514',
        constraint: 'order_confirmations_order_id_not_blank',
      })
      await expectPgError(pool, insertHeader, [shopA, 'order-2', '   '], {
        code: '23514',
        constraint: 'order_confirmations_confirmed_by_not_blank',
      })
      await expectPgError(pool, insertHeader, ['missing-shop', 'order-2', 'operator-mia'], {
        code: '23503',
        constraint: 'order_confirmations_shop_fk',
      })
      await expectPgError(pool, insertHeader, [shopA, 'order-1', 'operator-mia'], {
        code: '23505',
        constraint: 'order_confirmations_pkey',
      })
      const defaultHeader = await pool.query<{ confirmed_at: Date }>(
        `SELECT confirmed_at FROM order_confirmations WHERE shop_id = $1 AND order_id = $2`,
        [shopA, 'order-1'],
      )
      assert.ok(defaultHeader.rows[0]?.confirmed_at instanceof Date)

      const insertBinding = `INSERT INTO order_line_bindings
          (shop_id, order_id, order_line_id, submission_id, variant_id, session_id, revision_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7)`
      await pool.query(insertBinding, [shopA, 'order-1', 'line-a', subA, ring56, sessionA, pubA.revisionId])
      await expectPgError(
        pool,
        insertBinding,
        [shopA, 'order-1', 'line-a', subA, ring56, sessionA, pubA.revisionId],
        { code: '23505', constraint: 'order_line_bindings_pkey' },
      )
      await expectPgError(
        pool,
        insertBinding,
        [shopA, 'order-1', '   ', subA, ring56, sessionA, pubA.revisionId],
        { code: '23514', constraint: 'order_line_bindings_order_line_id_not_blank' },
      )
      await expectPgError(
        pool,
        insertBinding,
        [shopA, 'missing-order', 'line-b', subA, ring56, sessionA, pubA.revisionId],
        { code: '23503', constraint: 'order_line_bindings_confirmation_fk' },
      )
      const crossScopeCases: Array<{
        label: string
        values: SqlParam[]
      }> = [
        {
          label: 'cross-shop submission',
          values: [shopB, 'order-1', 'line-b', subA, ring56, sessionA, pubA.revisionId],
        },
        {
          label: 'cross-variant submission',
          values: [shopA, 'order-1', 'line-b', subA, ring50, sessionA, pubA.revisionId],
        },
        {
          label: 'cross-session submission',
          values: [shopA, 'order-1', 'line-b', subA, ring56, sessionOther, pubA.revisionId],
        },
        {
          label: 'cross-revision submission',
          values: [shopA, 'order-1', 'line-b', subA, ring56, sessionA, pubAOther.revisionId],
        },
        {
          label: 'cross-shop binding uses other shop submission',
          values: [shopA, 'order-1', 'line-b', subB, ring56, sessionB, pubB.revisionId],
        },
        {
          label: 'cross-variant binding uses other variant submission',
          values: [shopA, 'order-1', 'line-b', subOther, ring56, sessionOther, pubAOther.revisionId],
        },
        {
          label: 'unknown submission',
          values: [
            shopA,
            'order-1',
            'line-b',
            '00000000-0000-0000-0000-000000000000',
            ring56,
            sessionA,
            pubA.revisionId,
          ],
        },
      ]
      for (const testCase of crossScopeCases) {
        await expectPgError(pool, insertBinding, testCase.values, {
          code: '23503',
          constraint: 'order_line_bindings_submission_fk',
        })
      }

      const headerBefore = await pool.query(
        'SELECT shop_id, order_id, confirmed_by, confirmed_at FROM order_confirmations ORDER BY shop_id, order_id',
      )
      const bindingsBefore = await pool.query(
        `SELECT shop_id, order_id, order_line_id, submission_id, variant_id, session_id, revision_id
           FROM order_line_bindings ORDER BY shop_id, order_id, order_line_id`,
      )
      assert.equal(bindingsBefore.rows.length, 1)
      await expectPgError(
        pool,
        "UPDATE order_confirmations SET confirmed_by = 'changed' WHERE shop_id = $1 AND order_id = $2",
        [shopA, 'order-1'],
        { code: '23001', message: /append-only/ },
      )
      await expectPgError(
        pool,
        'DELETE FROM order_confirmations WHERE shop_id = $1 AND order_id = $2',
        [shopA, 'order-1'],
        { code: '23001', message: /append-only/ },
      )
      await expectPgError(
        pool,
        `UPDATE order_line_bindings SET submission_id = $1
          WHERE shop_id = $2 AND order_id = $3 AND order_line_id = $4`,
        [subOther, shopA, 'order-1', 'line-a'],
        { code: '23001', message: /append-only/ },
      )
      await expectPgError(
        pool,
        `DELETE FROM order_line_bindings
          WHERE shop_id = $1 AND order_id = $2 AND order_line_id = $3`,
        [shopA, 'order-1', 'line-a'],
        { code: '23001', message: /append-only/ },
      )
      assert.deepEqual(
        (
          await pool.query(
            'SELECT shop_id, order_id, confirmed_by, confirmed_at FROM order_confirmations ORDER BY shop_id, order_id',
          )
        ).rows,
        headerBefore.rows,
      )
      assert.deepEqual(
        (
          await pool.query(
            `SELECT shop_id, order_id, order_line_id, submission_id, variant_id, session_id, revision_id
               FROM order_line_bindings ORDER BY shop_id, order_id, order_line_id`,
          )
        ).rows,
        bindingsBefore.rows,
      )
    } finally {
      await database.cleanup()
    }
  },
)
