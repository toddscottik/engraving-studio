import pg from 'pg'
import type { Pool, PoolConfig } from 'pg'

const applicationName = 'engraving-studio-service'

export function createDatabase(databaseUrl: string, options: PoolConfig = {}): Pool {
  const connectionString = databaseUrl.trim()
  if (!connectionString) throw new Error('A PostgreSQL DATABASE_URL is required.')
  return new pg.Pool({
    application_name: applicationName,
    ...options,
    connectionString,
  })
}

export async function checkDatabase(pool: Pool): Promise<void> {
  await pool.query('SELECT 1')
}

export async function closeDatabase(pool: Pool): Promise<void> {
  await pool.end()
}

export type { Pool, PoolConfig } from 'pg'
