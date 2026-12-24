import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Pool, PoolClient } from 'pg'
import { loadConfig } from './config.ts'
import { closeDatabase, createDatabase } from './db.ts'
import { errorLogSummaryWithCause } from './logging.ts'

const migrationsDirectory = fileURLToPath(new URL('./migrations', import.meta.url))
const migrationFilename = /^(\d{3,})_([a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/
const migrationLockId = 742004001

export type MigrationFile = {
  version: string
  name: string
  filename: string
  sql: string
  checksum: string
}

export type MigrationResult = {
  version: string
  name: string
  filename: string
  checksum: string
  applied: boolean
}

export type RunMigrationsOptions = {
  dir?: string
}

export async function loadMigrationFiles(dir: string = migrationsDirectory): Promise<MigrationFile[]> {
  const directory = resolve(dir)
  const entries = await readdir(directory, { withFileTypes: true })
  const migrations: MigrationFile[] = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.sql')) continue
    const match = migrationFilename.exec(entry.name)
    if (!match) {
      throw new Error(`Migration filename must look like 001_name.sql: ${entry.name}`)
    }
    const sql = await readFile(join(directory, entry.name), 'utf8')
    if (!sql.trim()) throw new Error(`Migration ${entry.name} is empty.`)
    migrations.push({
      version: match[1],
      name: match[2],
      filename: entry.name,
      sql,
      checksum: createHash('sha256').update(sql).digest('hex'),
    })
  }

  const versions = new Set<string>()
  for (const migration of migrations) {
    if (versions.has(migration.version)) {
      throw new Error(`Duplicate migration version ${migration.version} in ${directory}.`)
    }
    versions.add(migration.version)
  }
  return migrations.sort((left, right) => Number(left.version) - Number(right.version))
}

type AppliedMigration = {
  version: string
  name: string
  checksum: string
}

async function readApplied(client: PoolClient): Promise<AppliedMigration[]> {
  const result = await client.query<AppliedMigration>(
    'SELECT version, name, checksum FROM schema_migrations ORDER BY version',
  )
  return result.rows
}

function validateApplied(migrations: MigrationFile[], applied: AppliedMigration[], directory: string): void {
  const byVersion = new Map(migrations.map((migration) => [migration.version, migration]))
  for (const row of applied) {
    const migration = byVersion.get(row.version)
    if (!migration) {
      throw new Error(`Applied migration ${row.version}_${row.name} is missing from ${directory}.`)
    }
    if (migration.name !== row.name || migration.checksum !== row.checksum) {
      throw new Error(`Migration ${migration.filename} changed after it was applied.`)
    }
  }
}

async function applyMigration(client: PoolClient, migration: MigrationFile): Promise<void> {
  try {
    await client.query('BEGIN')
    await client.query(migration.sql)
    await client.query('INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [
      migration.version,
      migration.name,
      migration.checksum,
    ])
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    const detail = error instanceof Error ? error.message : String(error)
    const failure = new Error(`Migration ${migration.filename} failed: ${detail}`, { cause: error })
    failure.name = 'MigrationError'
    throw failure
  }
}

// Serializes runners with a session advisory lock, records checksums so edited
// migrations fail closed, and applies each migration plus its ledger row in one
// transaction. Running it again after success is a no-op.
export async function runMigrations(
  pool: Pool,
  options: RunMigrationsOptions = {},
): Promise<MigrationResult[]> {
  const directory = resolve(options.dir ?? migrationsDirectory)
  const migrations = await loadMigrationFiles(directory)
  const client = await pool.connect()
  let lockAcquired = false
  try {
    await client.query('SELECT pg_advisory_lock($1)', [migrationLockId])
    lockAcquired = true
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        name text NOT NULL,
        checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    const applied = await readApplied(client)
    validateApplied(migrations, applied, directory)
    const appliedVersions = new Set(applied.map((row) => row.version))
    const results: MigrationResult[] = []
    for (const migration of migrations) {
      const result: MigrationResult = {
        version: migration.version,
        name: migration.name,
        filename: migration.filename,
        checksum: migration.checksum,
        applied: false,
      }
      if (!appliedVersions.has(migration.version)) {
        await applyMigration(client, migration)
        result.applied = true
      }
      results.push(result)
    }
    return results
  } finally {
    let releaseError: Error | undefined
    if (lockAcquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [migrationLockId])
      } catch (error) {
        releaseError = error instanceof Error ? error : new Error(String(error))
      }
    }
    if (releaseError) client.release(releaseError)
    else client.release()
  }
}

function formatError(error: unknown): string {
  return errorLogSummaryWithCause(error)
}

function isMainModule(metaUrl: string): boolean {
  const entry = process.argv[1]
  return Boolean(entry) && resolve(entry) === fileURLToPath(metaUrl)
}

async function main(): Promise<void> {
  const config = loadConfig()
  const pool = createDatabase(config.databaseUrl)
  try {
    const results = await runMigrations(pool)
    const applied = results.filter((result) => result.applied)
    if (applied.length === 0) {
      console.log('Database schema is up to date.')
      return
    }
    for (const result of applied) {
      console.log(`Applied migration ${result.filename}.`)
    }
  } finally {
    await closeDatabase(pool)
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(formatError(error))
    process.exitCode = 1
  })
}
