import { createHash, randomBytes } from 'node:crypto'
import type { Pool } from 'pg'
import { closeDatabase, createDatabase } from '../../server/db.ts'

const connectionTimeoutMillis = 10_000

export function integrationSkipReason(env: NodeJS.ProcessEnv = process.env): string | false {
  return env.TEST_DATABASE_URL?.trim()
    ? false
    : 'TEST_DATABASE_URL is not set; skipping PostgreSQL integration tests.'
}

export function requireIntegrationDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.TEST_DATABASE_URL?.trim()
  if (!url) throw new Error('TEST_DATABASE_URL is required for PostgreSQL integration tests.')
  return url
}

export function sha256Hex(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => (entry === undefined ? 'null' : canonicalJson(entry))).join(',')}]`
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const entries = Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    return `{${entries.join(',')}}`
  }
  const encoded = JSON.stringify(value)
  if (encoded === undefined) throw new Error('Value cannot be represented as canonical JSON.')
  return encoded
}

export function contentDigest(content: unknown): string {
  return sha256Hex(canonicalJson(content))
}

export function assetsDigest(manifest: Record<string, string>): string {
  return sha256Hex(canonicalJson(manifest))
}

export function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

export function sortByCodeUnits<T>(items: readonly T[], key: (item: T) => string): T[] {
  return [...items].sort((left, right) => compareCodeUnits(key(left), key(right)))
}

export type TestDatabase = {
  schema: string
  url: string
  pool: Pool
  cleanup: () => Promise<void>
}

function quotedSchema(schema: string): string {
  return `"${schema.replaceAll('"', '""')}"`
}

function schemaName(prefix: string): string {
  const cleaned = prefix
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
  const safePrefix = (cleaned || 'test').slice(0, 20)
  return `engraving_test_${safePrefix}_${randomBytes(6).toString('hex')}`
}

// Creates a unique temporary schema and returns a pool whose connections use
// only that schema in search_path. Cleanup ends every pool and drops only the
// schema created here.
export async function createTestDatabase(
  prefix = 'test',
  env: NodeJS.ProcessEnv = process.env,
): Promise<TestDatabase> {
  const url = requireIntegrationDatabaseUrl(env)
  const schema = schemaName(prefix)
  const admin = createDatabase(url, { connectionTimeoutMillis })
  let pool: Pool | undefined
  let schemaCreated = false

  try {
    await admin.query(`CREATE SCHEMA ${quotedSchema(schema)}`)
    schemaCreated = true
    pool = createDatabase(url, {
      options: `-c search_path=${schema}`,
      connectionTimeoutMillis,
    })
    const isolation = await pool.query<{ schema: string | null; search_path: string }>(
      "SELECT current_schema() AS schema, current_setting('search_path') AS search_path",
    )
    if (isolation.rows[0]?.schema !== schema || isolation.rows[0]?.search_path !== schema) {
      throw new Error(`Temporary schema isolation failed for ${schema}.`)
    }
  } catch (error) {
    if (pool) await closeDatabase(pool).catch(() => undefined)
    if (schemaCreated) {
      await admin.query(`DROP SCHEMA IF EXISTS ${quotedSchema(schema)} CASCADE`).catch(() => undefined)
    }
    await closeDatabase(admin).catch(() => undefined)
    throw error
  }

  let cleanupPromise: Promise<void> | undefined
  const cleanup = (): Promise<void> => {
    cleanupPromise ??= (async () => {
      let cleanupError: unknown
      try {
        await closeDatabase(pool!)
      } catch (error) {
        cleanupError = error
      }
      try {
        await admin.query(`DROP SCHEMA IF EXISTS ${quotedSchema(schema)} CASCADE`)
      } catch (error) {
        cleanupError ??= error
      }
      try {
        await closeDatabase(admin)
      } catch (error) {
        cleanupError ??= error
      }
      if (cleanupError) throw cleanupError
    })()
    return cleanupPromise
  }

  return { schema, url, pool, cleanup }
}

export async function withTestDatabase<T>(
  prefix: string,
  run: (database: TestDatabase) => Promise<T>,
): Promise<T> {
  const database = await createTestDatabase(prefix)
  try {
    return await run(database)
  } finally {
    await database.cleanup()
  }
}

const testTables = [
  'order_line_bindings',
  'order_confirmations',
  'shopper_submissions',
  'shopper_sessions',
  'published_variants',
  'revision_assets',
  'published_revisions',
  'review_assets',
  'variant_reviews',
  'assets',
  'variants',
  'shops',
] as const

// Clears business rows after migrations without touching schema_migrations or
// append-only triggers. Runs inside the isolated test schema.
export async function resetTestTables(pool: Pool): Promise<void> {
  await pool.query(`TRUNCATE TABLE ${testTables.join(', ')} RESTART IDENTITY CASCADE`)
}
