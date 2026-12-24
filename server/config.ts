import { authoredError } from './logging.ts'

export type ServiceConfig = {
  databaseUrl: string
  host: string
  port: number
}

const defaultHost = '127.0.0.1'
const defaultPort = 3001

// Service-only configuration. The browser editor never imports this module and
// no database URL or credential has a default.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServiceConfig {
  const rawDatabaseUrl = env.DATABASE_URL?.trim()
  if (!rawDatabaseUrl) {
    throw authoredError(
      'DATABASE_URL is required for the service. Personal editing works without the service.',
    )
  }

  let database: URL
  try {
    database = new URL(rawDatabaseUrl)
  } catch {
    throw authoredError('DATABASE_URL must be a valid PostgreSQL connection URL.')
  }
  if ((database.protocol !== 'postgres:' && database.protocol !== 'postgresql:') || !database.hostname) {
    throw authoredError('DATABASE_URL must be a PostgreSQL connection URL with a host.')
  }

  const rawHost = env.HOST?.trim()
  const host = rawHost || defaultHost
  if (/\s/.test(host)) throw authoredError('HOST must not contain whitespace.')

  const rawPort = env.PORT?.trim()
  const port = rawPort ? parsePort(rawPort) : defaultPort
  return { databaseUrl: rawDatabaseUrl, host, port }
}

function parsePort(raw: string): number {
  if (!/^\d+$/.test(raw)) throw authoredError('PORT must be an integer between 0 and 65535.')
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw authoredError('PORT must be an integer between 0 and 65535.')
  }
  return port
}
