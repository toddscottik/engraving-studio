import type { Server } from 'node:http'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Pool } from 'pg'
import { loadMerchantAuth, type MerchantAuth } from './auth.ts'
import { loadConfig, type ServiceConfig } from './config.ts'
import { checkDatabase, closeDatabase, createDatabase } from './db.ts'
import type { BundledFontBundle } from './fonts.ts'
import { createService } from './http.ts'
import { errorLogSummary } from './logging.ts'

export type RunningService = {
  server: Server
  pool: Pool
  url: string
  close: () => Promise<void>
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolveListen, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening)
      reject(error)
    }
    const onListening = () => {
      server.off('error', onError)
      resolveListen()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, host)
  })
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolveClose, reject) => {
    server.close((error) => {
      if (error) reject(error)
      else resolveClose()
    })
    server.closeIdleConnections()
  })
}

// Import-safe factory: nothing listens until startService is called.
export async function startService(
  config: ServiceConfig = loadConfig(),
  merchantAuth: MerchantAuth = loadMerchantAuth(),
  fontBundle?: BundledFontBundle,
): Promise<RunningService> {
  const pool = createDatabase(config.databaseUrl)
  pool.on('error', (error) => {
    console.error(`PostgreSQL pool error: ${errorLogSummary(error)}`)
  })
  const server = createService({
    checkDatabase: () => checkDatabase(pool),
    pool,
    merchantAuth,
    ...(fontBundle === undefined ? {} : { fontBundle }),
  })

  let url: string
  try {
    await listen(server, config.port, config.host)
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Service did not bind to a TCP address.')
    }
    const host = address.address.includes(':') ? `[${address.address}]` : address.address
    url = `http://${host}:${address.port}`
  } catch (error) {
    if (server.listening) await closeServer(server).catch(() => undefined)
    await closeDatabase(pool).catch(() => undefined)
    throw error
  }

  let closing: Promise<void> | undefined
  const close = () => {
    closing ??= (async () => {
      await closeServer(server)
      await closeDatabase(pool)
    })()
    return closing
  }

  return { server, pool, url, close }
}

function isMainModule(metaUrl: string): boolean {
  const entry = process.argv[1]
  return Boolean(entry) && resolve(entry) === fileURLToPath(metaUrl)
}

async function runCli(): Promise<void> {
  const service = await startService()
  console.log(`Engraving Studio service listening on ${service.url}`)
  let stopping = false
  const stop = (signal: NodeJS.Signals) => {
    if (stopping) {
      console.error(`Received ${signal} while shutting down; exiting.`)
      process.exit(1)
    }
    stopping = true
    console.log(`Received ${signal}; shutting down.`)
    service.close().then(
      () => {
        process.exitCode = 0
      },
      (error: unknown) => {
        console.error(`Shutdown failed: ${errorLogSummary(error)}`)
        process.exitCode = 1
      },
    )
  }
  process.once('SIGINT', () => stop('SIGINT'))
  process.once('SIGTERM', () => stop('SIGTERM'))
}

if (isMainModule(import.meta.url)) {
  runCli().catch((error: unknown) => {
    console.error(`Service failed: ${errorLogSummary(error)}`)
    process.exitCode = 1
  })
}
