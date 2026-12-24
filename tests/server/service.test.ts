import assert from 'node:assert/strict'
import { request, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { loadConfig } from '../../server/config.ts'
import { closeDatabase, createDatabase } from '../../server/db.ts'
import { createService, type Logger } from '../../server/http.ts'
import { startService } from '../../server/main.ts'

type JsonResponse = {
  status: number
  headers: IncomingHttpHeaders
  body: unknown
  text: string
}

function httpRequest(baseUrl: string, path: string, method = 'GET'): Promise<JsonResponse> {
  return new Promise((resolve, reject) => {
    const req = request(`${baseUrl}${path}`, { method, agent: false }, (res) => {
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
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body, text })
      })
    })
    req.setTimeout(8_000, () => req.destroy(new Error('HTTP request timed out.')))
    req.on('error', reject)
    req.end()
  })
}

function listen(server: Server): Promise<string> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error)
    server.once('error', onError)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', onError)
      const address = server.address() as AddressInfo | string | null
      if (!address || typeof address === 'string') {
        reject(new Error('Expected the server to bind to a TCP address.'))
        return
      }
      resolve(`http://127.0.0.1:${address.port}`)
    })
  })
}

function closeHttpServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error)
      else resolve()
    })
    server.closeAllConnections()
  })
}

function expectConfigError(env: NodeJS.ProcessEnv, expected: RegExp): void {
  assert.throws(
    () => loadConfig(env),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, expected)
      assert.doesNotMatch(error.message, /secret-token/)
      return true
    },
  )
}

test('loadConfig applies defaults, trims values, and accepts PostgreSQL protocols', () => {
  assert.deepEqual(loadConfig({ DATABASE_URL: '  postgres://user:pass@db.example:5432/app  ' }), {
    databaseUrl: 'postgres://user:pass@db.example:5432/app',
    host: '127.0.0.1',
    port: 3001,
  })
  assert.deepEqual(
    loadConfig({
      DATABASE_URL: 'postgresql://db.example/app',
      HOST: ' 0.0.0.0 ',
      PORT: ' 5432 ',
    }),
    {
      databaseUrl: 'postgresql://db.example/app',
      host: '0.0.0.0',
      port: 5432,
    },
  )
  assert.deepEqual(loadConfig({ DATABASE_URL: 'postgres://db.example/app', HOST: '', PORT: '0' }), {
    databaseUrl: 'postgres://db.example/app',
    host: '127.0.0.1',
    port: 0,
  })
  assert.equal(loadConfig({ DATABASE_URL: 'postgres://db.example/app', PORT: '65535' }).port, 65535)
})

test('loadConfig rejects missing or invalid values without exposing credentials', () => {
  expectConfigError({}, /DATABASE_URL is required/)
  expectConfigError({ DATABASE_URL: '   ' }, /DATABASE_URL is required/)
  expectConfigError({ DATABASE_URL: 'not a url secret-token' }, /valid PostgreSQL connection URL/)
  expectConfigError({ DATABASE_URL: 'postgres://user:secret-token@/db' }, /valid PostgreSQL connection URL/)
  expectConfigError({ DATABASE_URL: 'postgres:///db' }, /PostgreSQL connection URL with a host/)
  expectConfigError(
    { DATABASE_URL: 'mysql://user:secret-token@localhost/db' },
    /PostgreSQL connection URL with a host/,
  )
  expectConfigError(
    { DATABASE_URL: 'postgres://user:secret-token@db.example/app', HOST: 'bad host' },
    /HOST must not contain whitespace/,
  )
  for (const port of ['-1', '65536', '1.5', 'abc', '+80', '0x10', '1e3', '3001 3002']) {
    expectConfigError(
      { DATABASE_URL: 'postgres://user:secret-token@db.example/app', PORT: port },
      /PORT must be an integer between 0 and 65535/,
    )
  }
})

test('createDatabase applies pool options and closes without opening a connection', async () => {
  assert.throws(() => createDatabase('   '), /A PostgreSQL DATABASE_URL is required/)
  const pool = createDatabase('  postgres://user:pass@127.0.0.1:1/app  ', { max: 1 })
  assert.equal(pool.options.connectionString, 'postgres://user:pass@127.0.0.1:1/app')
  assert.equal(pool.options.application_name, 'engraving-studio-service')
  assert.equal(pool.options.max, 1)
  assert.equal(pool.ended, false)
  await closeDatabase(pool)
  assert.equal(pool.ended, true)
  await assert.rejects(pool.query('SELECT 1'), /after calling end/i)
})

test('createService serves JSON health and readiness with injected database checks', async () => {
  const errors: string[] = []
  const infos: string[] = []
  const logger: Logger = {
    info: (message) => infos.push(message),
    error: (message) => errors.push(message),
  }
  let checks = 0
  let check: () => Promise<void> = async () => {
    checks += 1
  }
  const server = createService({ checkDatabase: () => check(), logger })
  assert.equal(server.listening, false)
  const url = await listen(server)
  try {
    const health = await httpRequest(url, '/healthz?probe=1')
    assert.equal(health.status, 200)
    assert.equal(health.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(health.headers['cache-control'], 'no-store')
    assert.deepEqual(health.body, { status: 'ok' })
    assert.equal(checks, 0)
    assert.deepEqual(infos, [])

    const ready = await httpRequest(url, '/readyz')
    assert.equal(ready.status, 200)
    assert.equal(ready.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(ready.headers['cache-control'], 'no-store')
    assert.deepEqual(ready.body, { status: 'ready', database: 'ok' })
    assert.equal(checks, 1)
    assert.deepEqual(errors, [])

    check = async () => {
      checks += 1
      throw new Error('password=secret-token unreachable')
    }
    const unavailable = await httpRequest(url, '/readyz')
    assert.equal(unavailable.status, 503)
    assert.equal(unavailable.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(unavailable.headers['cache-control'], 'no-store')
    assert.deepEqual(unavailable.body, { status: 'not_ready', database: 'unavailable' })
    assert.doesNotMatch(unavailable.text, /secret-token|password/)
    assert.equal(checks, 2)
    assert.equal(errors.length, 1)
    assert.equal(errors[0], 'Readiness check failed: Error')
    assert.doesNotMatch(errors[0], /secret-token|password|unreachable/)

    const missing = await httpRequest(url, '/missing?x=1')
    assert.equal(missing.status, 404)
    assert.equal(missing.headers['cache-control'], 'no-store')
    assert.deepEqual(missing.body, { error: 'not_found' })
    assert.equal(checks, 2)

    const healthPost = await httpRequest(url, '/healthz', 'POST')
    assert.equal(healthPost.status, 405)
    assert.equal(healthPost.headers.allow, 'GET')
    assert.equal(healthPost.headers['cache-control'], 'no-store')
    assert.deepEqual(healthPost.body, { error: 'method_not_allowed' })

    const readyDelete = await httpRequest(url, '/readyz', 'DELETE')
    assert.equal(readyDelete.status, 405)
    assert.equal(readyDelete.headers.allow, 'GET')
    assert.deepEqual(readyDelete.body, { error: 'method_not_allowed' })
    assert.equal(checks, 2)
  } finally {
    await closeHttpServer(server)
  }
})

test('startService serves health, reports an unavailable database, and closes and restarts cleanly', async (t) => {
  t.mock.method(console, 'error', () => {})
  const config = {
    databaseUrl: 'postgres://engraving:test@127.0.0.1:1/engraving_studio_test?connect_timeout=1',
    host: '127.0.0.1',
    port: 0,
  }
  const service = await startService(config)
  let closed = false
  try {
    assert.equal(service.server.listening, true)
    assert.match(service.url, /^http:\/\/127\.0\.0\.1:\d+$/)
    const health = await httpRequest(service.url, '/healthz')
    assert.equal(health.status, 200)
    assert.deepEqual(health.body, { status: 'ok' })

    const unavailable = await httpRequest(service.url, '/readyz')
    assert.equal(unavailable.status, 503)
    assert.deepEqual(unavailable.body, { status: 'not_ready', database: 'unavailable' })

    const firstClose = service.close()
    const secondClose = service.close()
    assert.equal(firstClose, secondClose)
    await firstClose
    closed = true
    assert.equal(service.server.listening, false)
    assert.equal(service.pool.ended, true)
    await assert.rejects(service.pool.query('SELECT 1'), /after calling end/i)
    await assert.rejects(httpRequest(service.url, '/healthz'))
  } finally {
    if (!closed) await service.close().catch(() => undefined)
  }

  const restarted = await startService({ ...config, port: 0 })
  try {
    const health = await httpRequest(restarted.url, '/healthz')
    assert.equal(health.status, 200)
    assert.deepEqual(health.body, { status: 'ok' })
  } finally {
    await restarted.close()
  }
  assert.equal(restarted.server.listening, false)
  assert.equal(restarted.pool.ended, true)
})
