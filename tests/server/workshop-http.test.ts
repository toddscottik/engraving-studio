import assert from 'node:assert/strict'
import { createConnection } from 'node:net'
import { test } from 'node:test'
import type { Pool } from 'pg'
import { createService, type ServiceDependencies } from '../../server/http.ts'
import {
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  TOKEN_B,
  closeHttpServer,
  listenOnEphemeralPort,
  merchantAuth,
  sendHttp,
  type HttpResponse,
} from './review-fixtures.ts'
import { workshopLineFixture } from './workshop-fixtures.ts'

const ORDER_ID = 'order-123'
const jsonHeaders = { 'content-type': 'application/json' }
const UUID_1 = '55555555-6666-4777-8888-999999999999'
const UUID_2 = '11111111-2222-4333-8444-555555555555'
const UUID_3 = '77777777-8888-4999-8aaa-bbbbbbbbbbbb'

function workshopPath(orderId = ORDER_ID, shopId = SHOP_A): string {
  return `/shops/${encodeURIComponent(shopId)}/orders/${encodeURIComponent(orderId)}/workshop`
}

function confirmationPath(orderId = ORDER_ID, shopId = SHOP_A): string {
  return `/shops/${encodeURIComponent(shopId)}/orders/${encodeURIComponent(orderId)}/confirmation`
}

function auth(token = TOKEN_A): Record<string, string> {
  return { authorization: `Bearer ${token}` }
}

type ServiceContext = {
  url: string
  errors: string[]
  infos: string[]
}

async function withService(
  run: (context: ServiceContext) => Promise<void>,
  options: { pool?: Pool } = {},
): Promise<void> {
  const errors: string[] = []
  const infos: string[] = []
  const dependencies: ServiceDependencies = {
    checkDatabase: async () => {},
    merchantAuth,
    logger: {
      info: (message) => {
        infos.push(message)
      },
      error: (message) => {
        errors.push(message)
      },
    },
  }
  if (options.pool) dependencies.pool = options.pool
  const server = createService(dependencies)
  const url = await listenOnEphemeralPort(server)
  try {
    await run({ url, errors, infos })
  } finally {
    await closeHttpServer(server)
  }
}

function assertJsonResponse(response: HttpResponse, status: number): void {
  assert.equal(response.status, status, response.text)
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'], 'no-store')
}

function assertJsonError(response: HttpResponse, status: number, body: unknown): void {
  assertJsonResponse(response, status)
  assert.deepEqual(response.body, body)
}

function getWorkshop(
  baseUrl: string,
  options: {
    path?: string
    method?: string
    headers?: Record<string, string | string[]>
    body?: string
  } = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, options.path ?? workshopPath(), {
    method: options.method ?? 'GET',
    headers: options.headers ?? auth(),
    ...(options.body === undefined ? {} : { body: options.body }),
  })
}

type RawResponse = {
  status: number
  headers: Record<string, string>
  body: string
  json: unknown
}

function rawSocketRequest(
  baseUrl: string,
  target: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<RawResponse> {
  const port = Number(new URL(baseUrl).port)
  return new Promise((resolve, reject) => {
    const method = options.method ?? 'GET'
    const body = options.body ?? ''
    const headers: Record<string, string> = {
      host: `127.0.0.1:${port}`,
      connection: 'close',
      ...(options.headers ?? {}),
    }
    if (body.length > 0 || method === 'POST') {
      headers['content-length'] = String(Buffer.byteLength(body))
    }
    const requestText = [
      `${method} ${target} HTTP/1.1`,
      ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
      '',
      body,
    ].join('\r\n')
    const socket = createConnection({ host: '127.0.0.1', port })
    const chunks: Buffer[] = []
    socket.setTimeout(15_000, () => socket.destroy(new Error(`Raw request timed out: ${target}`)))
    socket.on('connect', () => socket.write(requestText))
    socket.on('data', (chunk: Buffer) => chunks.push(chunk))
    socket.on('error', reject)
    socket.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        const separator = text.indexOf('\r\n\r\n')
        assert.notEqual(separator, -1, `Malformed raw response: ${text}`)
        const head = text.slice(0, separator).split('\r\n')
        const statusMatch = /^HTTP\/1\.1 (\d{3})/.exec(head[0] ?? '')
        assert.ok(statusMatch, `Missing status line: ${head[0]}`)
        const responseHeaders: Record<string, string> = {}
        for (const line of head.slice(1)) {
          const colon = line.indexOf(':')
          if (colon === -1) continue
          responseHeaders[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim()
        }
        const responseBody = text.slice(separator + 4)
        let json: unknown
        try {
          json = responseBody ? JSON.parse(responseBody) : undefined
        } catch {
          json = responseBody
        }
        resolve({ status: Number(statusMatch[1]), headers: responseHeaders, body: responseBody, json })
      } catch (error) {
        reject(error)
      }
    })
  })
}

test('workshop path rejects malformed, empty, traversal, dot-only and encoded segments before method or auth', async () => {
  await withService(async ({ url, errors, infos }) => {
    const badPaths = [
      `/shops//orders/${ORDER_ID}/workshop`,
      `/shops/${SHOP_A}/orders//workshop`,
      `/shops/%20/orders/${ORDER_ID}/workshop`,
      `/shops/${SHOP_A}/orders/%20/workshop`,
      `/shops/bad%2Fshop/orders/${ORDER_ID}/workshop`,
      `/shops/${SHOP_A}/orders/bad%2Forder/workshop`,
      `/shops/%E0%A4%A/orders/${ORDER_ID}/workshop`,
      `/shops/${SHOP_A}/orders/%E0%A4%A/workshop`,
      `/shops/%FF/orders/${ORDER_ID}/workshop`,
      `/shops/..%2F..%2Fetc/orders/${ORDER_ID}/workshop`,
      `/shops/${SHOP_A}/orders/%2e%2e%2fsecret/workshop`,
      `/shops/%00/orders/${ORDER_ID}/workshop`,
      `/shops/${SHOP_A}/orders/order%00-1/workshop`,
      `/shops/bad%20shop/orders/${ORDER_ID}/workshop`,
      `/shops/${SHOP_A}/orders/${'x'.repeat(201)}/workshop`,
      `/shops/${'s'.repeat(201)}/orders/${ORDER_ID}/workshop`,
    ]
    for (const path of badPaths) {
      for (const method of ['GET', 'POST', 'PUT']) {
        const response = await sendHttp(url, path, {
          method,
          headers: method === 'GET' ? auth() : { ...auth(), ...jsonHeaders },
          ...(method === 'GET' ? {} : { body: '{}' }),
        })
        assertJsonError(response, 400, { error: 'bad_request' })
        assert.equal(response.headers.allow, undefined, `${method} ${path}`)
        assert.equal(response.headers['www-authenticate'], undefined, `${method} ${path}`)
      }
    }

    // Raw dot-only segments and encoded dot-only segments are rejected before
    // WHATWG URL normalization can collapse or strip them.
    for (const target of [
      `/shops/../orders/${ORDER_ID}/workshop`,
      `/shops/./orders/${ORDER_ID}/workshop`,
      `/shops/${SHOP_A}/orders/../workshop`,
      `/shops/%2E/orders/${ORDER_ID}/workshop`,
      `/shops/%2E%2E/orders/${ORDER_ID}/workshop`,
      `/shops/${SHOP_A}/orders/%2E/workshop`,
      `/shops/${SHOP_A}/orders/%2E%2E/workshop`,
    ]) {
      const raw = await rawSocketRequest(url, target, { headers: auth() })
      assert.equal(raw.status, 400, `${target}: ${raw.body}`)
      assert.deepEqual(raw.json, { error: 'bad_request' }, target)
    }

    // Unrelated paths remain 404 not_found instead of matching the workshop route.
    for (const path of [
      `/shops/${SHOP_A}/orders/${ORDER_ID}`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/workshop/extra`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/workshop/`,
      `/orders/${ORDER_ID}/workshop`,
      `/shops/${SHOP_A}/variants/ring-56t/orders/${ORDER_ID}/workshop`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/other`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/workshop.json`,
    ]) {
      const response = await getWorkshop(url, { path })
      assertJsonError(response, 404, { error: 'not_found' })
    }

    // Encoded unreserved identifiers decode cleanly and reach the no-pool check.
    const encoded = await getWorkshop(url, {
      path: `/shops/workshop%2Da/orders/order%2D123/workshop`,
    })
    assertJsonError(encoded, 503, { error: 'service_unavailable' })

    // Query strings and GET bodies are ignored and cannot change scope inputs.
    for (const suffix of [
      '?orderId=other-order&variantId=other&revisionId=other&shopId=other',
      '?unexpected=%7B%22foo%22%3A1%7D',
    ]) {
      const response = await getWorkshop(url, {
        path: `${workshopPath()}${suffix}`,
      })
      assertJsonError(response, 503, { error: 'service_unavailable' })
    }
    const withBody = await rawSocketRequest(url, `${workshopPath()}?orderId=other`, {
      headers: { ...auth(), ...jsonHeaders },
      body: JSON.stringify({ shopId: SHOP_B, orderId: 'forged', lines: [] }),
    })
    assert.equal(withBody.status, 503, withBody.body)
    assert.deepEqual(withBody.json, { error: 'service_unavailable' })

    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('workshop route allows only GET and returns 405 with Allow GET before auth', async () => {
  await withService(async ({ url, errors, infos }) => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD']) {
      for (const headers of [{}, auth()]) {
        const response = await sendHttp(url, workshopPath(), {
          method,
          headers,
          ...(method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE'
            ? { body: '{}' }
            : {}),
        })
        assert.equal(response.status, 405, `${method}: ${response.text}`)
        assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
        assert.equal(response.headers['cache-control'], 'no-store')
        assert.equal(response.headers.allow, 'GET')
        assert.equal(response.headers['www-authenticate'], undefined)
        if (method !== 'HEAD') assert.deepEqual(response.body, { error: 'method_not_allowed' })
      }
    }

    // Invalid path still wins over the method check.
    const badPathWrongMethod = await sendHttp(url, `/shops/bad%2Fshop/orders/${ORDER_ID}/workshop`, {
      method: 'PUT',
      headers: { ...auth(), ...jsonHeaders },
      body: '{}',
    })
    assertJsonError(badPathWrongMethod, 400, { error: 'bad_request' })

    assertJsonError(await getWorkshop(url, { headers: {} }), 401, { error: 'unauthorized' })
    assert.equal((await getWorkshop(url, { headers: {} })).headers['www-authenticate'], 'Bearer')
    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('workshop route enforces merchant bearer auth with 401 WWW-Authenticate and 403 cross-shop forbidden', async () => {
  await withService(async ({ url, errors, infos }) => {
    const unauthorizedHeaderCases: Array<Record<string, string | string[]>> = [
      {},
      { authorization: '' },
      { authorization: 'Bearer' },
      { authorization: 'Bearer ' },
      { authorization: 'Bearer   ' },
      { authorization: 'Basic dXNlcjpwYXNz' },
      { authorization: `Token ${TOKEN_A}` },
      { authorization: 'BearerToken' },
      { authorization: 'Bearer a b' },
      { authorization: `Bearer ${TOKEN_A} extra` },
      { authorization: ['Bearer ' + TOKEN_A, 'Bearer ' + TOKEN_A] },
      { authorization: ['Bearer ' + TOKEN_A, 'Bearer ' + TOKEN_B] },
      { authorization: 'Bearer unknown-merchant-token' },
    ]
    for (const headers of unauthorizedHeaderCases) {
      const response = await getWorkshop(url, { headers })
      assertJsonError(response, 401, { error: 'unauthorized' })
      assert.equal(response.headers['www-authenticate'], 'Bearer')
    }

    for (const [shopId, token] of [
      [SHOP_A, TOKEN_B],
      [SHOP_B, TOKEN_A],
    ] as const) {
      const response = await getWorkshop(url, {
        path: workshopPath(ORDER_ID, shopId),
        headers: auth(token),
      })
      assertJsonError(response, 403, { error: 'forbidden' })
      assert.equal(response.headers['www-authenticate'], undefined)
    }

    // Bearer scheme is case-insensitive while the token remains exact.
    const lowercaseScheme = await getWorkshop(url, {
      headers: { authorization: `bearer ${TOKEN_A}` },
    })
    assertJsonError(lowercaseScheme, 503, { error: 'service_unavailable' })

    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('valid workshop request without a pool returns 503 service_unavailable after pre-database checks', async () => {
  await withService(async ({ url, errors, infos }) => {
    for (const path of [
      workshopPath(),
      workshopPath(UUID_1),
      `${workshopPath()}?ignored=1`,
      `/shops/workshop-a/orders/order-123/workshop?orderId=${UUID_2}`,
    ]) {
      const response = await getWorkshop(url, { path })
      assertJsonError(response, 503, { error: 'service_unavailable' })
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('workshop route is read-only scoped SELECT loading, ignores query strings and returns no-store JSON', async () => {
  const recorded: Array<{ sql: string; params: unknown[] }> = []
  const headerPool = {
    query: async (sql: string, params: unknown[] = []) => {
      recorded.push({ sql, params })
      if (/FROM order_confirmations/.test(sql)) {
        return {
          rows: [{ confirmed_by: 'operator-mia', confirmed_at: new Date('2026-12-25T10:11:12.000Z') }],
        }
      }
      return { rows: [] }
    },
  } as unknown as Pool

  await withService(
    async ({ url, errors, infos }) => {
      const first = await getWorkshop(url, {
        path: `${workshopPath()}?variantId=other&revisionId=${UUID_3}`,
        headers: auth(),
      })
      assertJsonResponse(first, 200)
      assert.deepEqual(first.body, {
        shopId: SHOP_A,
        orderId: ORDER_ID,
        confirmedBy: 'operator-mia',
        confirmedAt: '2026-12-25T10:11:12.000Z',
        status: 'hold_review',
        productionOutputAllowed: false,
        machineReviewRequired: false,
        lines: [],
      })
      assert.equal(recorded.length, 2)
      assert.match(recorded[0].sql, /FROM order_confirmations/)
      assert.deepEqual(recorded[0].params, [SHOP_A, ORDER_ID])
      assert.match(recorded[1].sql, /FROM order_line_bindings/)
      assert.deepEqual(recorded[1].params, [SHOP_A, ORDER_ID])
      for (const entry of recorded) {
        assert.match(entry.sql.trim(), /^SELECT\b/i)
        assert.equal(/\b(INSERT|UPDATE|DELETE|LOCK|FOR\s+(SHARE|UPDATE))\b/i.test(entry.sql), false)
        assert.equal(/published_variants/.test(entry.sql), false)
      }
      assert.deepEqual(errors, [])
      assert.deepEqual(infos, [])

      // Unknown order: header lookup empty returns 404 order_not_found without leaking data.
      const missingRecorded: Array<{ sql: string; params: unknown[] }> = []
      const missingPool = {
        query: async (sql: string, params: unknown[] = []) => {
          missingRecorded.push({ sql, params })
          return { rows: [] }
        },
      } as unknown as Pool
      await withService(
        async ({ url: missingUrl, errors: missingErrors, infos: missingInfos }) => {
          for (const path of [workshopPath(), `${workshopPath()}?variantId=forged`]) {
            const response = await getWorkshop(missingUrl, { path })
            assertJsonError(response, 404, { error: 'order_not_found' })
            assert.equal(response.text.includes(SHOP_A), false)
          }
          assert.equal(missingRecorded.length, 2)
          for (const entry of missingRecorded) {
            assert.match(entry.sql.trim(), /^SELECT\b/i)
            assert.match(entry.sql, /FROM order_confirmations/)
            assert.deepEqual(entry.params, [SHOP_A, ORDER_ID])
            assert.equal(/published_variants/.test(entry.sql), false)
          }
          assert.deepEqual(missingErrors, [])
          assert.deepEqual(missingInfos, [])
        },
        { pool: missingPool },
      )
    },
    { pool: headerPool },
  )
})

test('workshop loader ignores archive rows with mismatched UUID, shop or variant scope', async () => {
  const fixture = workshopLineFixture({ orderLineId: 'line-a' })
  const submission = fixture.submission
  const expectedRevisionId = fixture.binding.revisionId
  const submissionRow = {
    id: submission.submissionId,
    shop_id: submission.shopId,
    variant_id: submission.variantId,
    session_id: submission.sessionId,
    revision_id: submission.revisionId,
    target_layer_id: submission.targetLayerId,
    name: submission.name,
    finish_id: submission.finishId,
    finish: submission.finish,
    content: submission.content,
    content_sha256: submission.contentSha256,
    preview: submission.preview,
    fit: submission.fit,
    created_at: new Date('2026-12-30T12:30:00.000Z'),
  }
  const baseRevisionRow = {
    id: expectedRevisionId,
    shop_id: SHOP_A,
    variant_id: fixture.binding.variantId,
    content: { broken: true },
    content_sha256: 'f'.repeat(64),
    assets_sha256: 'e'.repeat(64),
    manifest: { invalid: 7 },
    media_types: {},
    published_by: 'operator-mia',
    published_at: new Date('2026-12-30T12:05:00.000Z'),
  }
  const cases: Array<[string, Record<string, unknown>]> = [
    ['different archive UUID', { ...baseRevisionRow, id: UUID_3 }],
    ['wrong archive shop', { ...baseRevisionRow, shop_id: SHOP_B }],
    ['wrong archive variant', { ...baseRevisionRow, variant_id: 'ring-50t' }],
  ]

  let currentRevisionRow: Record<string, unknown> = baseRevisionRow
  const queries: string[] = []
  const stubPool = {
    query: async (sql: string) => {
      queries.push(sql)
      if (/FROM order_confirmations/.test(sql)) {
        return {
          rows: [{ confirmed_by: 'operator-mia', confirmed_at: new Date('2026-12-25T10:11:12.000Z') }],
        }
      }
      if (/FROM order_line_bindings/.test(sql)) {
        return {
          rows: [
            {
              order_line_id: 'line-a',
              submission_id: submission.submissionId,
              variant_id: fixture.binding.variantId,
              session_id: submission.sessionId,
              revision_id: submission.revisionId,
            },
          ],
        }
      }
      if (/FROM shopper_submissions/.test(sql)) return { rows: [submissionRow] }
      if (/FROM published_revisions/.test(sql)) return { rows: [currentRevisionRow] }
      return { rows: [] }
    },
  } as unknown as Pool

  await withService(
    async ({ url, errors, infos }) => {
      for (const [label, revisionRow] of cases) {
        currentRevisionRow = revisionRow
        queries.length = 0
        const response = await getWorkshop(url, { path: workshopPath(UUID_1) })
        assertJsonResponse(response, 200)
        const body = response.body as {
          status: string
          productionOutputAllowed: boolean
          machineReviewRequired: boolean
          lines: Array<{
            orderLineId: string
            revision: unknown
            name: string
            preview: unknown
            itemFit: unknown
            machineFit: unknown
            reproducible: boolean
            productionOutputAllowed: boolean
            reproductionIssues: string[]
          }>
        }
        assert.equal(body.status, 'hold_review', label)
        assert.equal(body.productionOutputAllowed, false, label)
        assert.equal(body.machineReviewRequired, false, label)
        assert.equal(body.lines.length, 1, label)
        const line = body.lines[0]
        assert.deepEqual(line.reproductionIssues, ['revision_missing'], label)
        assert.equal(line.reproducible, false, label)
        assert.equal(line.productionOutputAllowed, false, label)
        assert.equal(line.revision, null, label)
        assert.equal(line.name, submission.name, label)
        assert.deepEqual(line.preview, submission.preview, label)
        assert.deepEqual(line.machineFit, (submission.fit as { machine: unknown }).machine, label)
        assert.ok(
          queries.every((sql) => /^SELECT\b/i.test(sql.trim())),
          label,
        )
        assert.equal(
          queries.some((sql) => /published_variants/.test(sql)),
          false,
          label,
        )
        assert.equal(response.text.includes('broken'), false, label)
        assert.equal(response.text.includes(SHOP_B), false, label)
      }
      assert.deepEqual(errors, [])
      assert.deepEqual(infos, [])
    },
    { pool: stubPool },
  )
})

test('workshop route collapses unexpected pool failures to safe 500 logs without tokens or request data', async () => {
  const secretMessage = 'simulated workshop database failure with hidden internals'
  const secretHeader = 'secRET-workshop-header-value'
  const secretToken = 'unknown-workshop-secret-token'
  const failingPool = {
    query: async () => {
      throw new Error(secretMessage)
    },
  } as unknown as Pool
  await withService(
    async ({ url, errors, infos }) => {
      const response = await getWorkshop(url, {
        headers: { ...auth(), 'x-secret': secretHeader },
      })
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(response.text, '{"error":"internal_error"}')
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      assert.deepEqual(infos, [])
      for (const secret of [secretMessage, secretHeader, TOKEN_A]) {
        assert.equal(errors[0].includes(secret), false)
        assert.equal(response.text.includes(secret), false)
      }
    },
    { pool: failingPool },
  )

  await withService(async ({ url, errors, infos }) => {
    const unauthorized = await getWorkshop(url, {
      headers: { authorization: `Bearer ${secretToken}` },
    })
    assertJsonError(unauthorized, 401, { error: 'unauthorized' })
    assert.equal(unauthorized.text.includes(secretToken), false)
    const forbidden = await getWorkshop(url, {
      path: workshopPath(ORDER_ID, SHOP_A),
      headers: { authorization: `Bearer ${TOKEN_B}` },
    })
    assertJsonError(forbidden, 403, { error: 'forbidden' })
    const missing = await getWorkshop(url, {
      path: workshopPath(secretToken),
      headers: auth(),
    })
    assertJsonError(missing, 503, { error: 'service_unavailable' })
    assert.equal(missing.text.includes(secretToken), false)
    assert.deepEqual(missing.body, { error: 'service_unavailable' })
    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('existing confirmation GET/POST behavior is unchanged alongside the workshop route', async () => {
  await withService(async ({ url, errors, infos }) => {
    // GET confirmation still uses the same no-pool 503 path and requires auth.
    assertJsonError(await sendHttp(url, confirmationPath(), { method: 'GET', headers: auth() }), 503, {
      error: 'service_unavailable',
    })
    assertJsonError(await sendHttp(url, confirmationPath(), { method: 'GET' }), 401, {
      error: 'unauthorized',
    })

    // POST confirmation still validates method/path/auth/no-pool as before.
    const postBody = JSON.stringify({
      lines: [
        {
          orderLineId: 'line-a',
          submissionId: UUID_1,
          variantId: 'ring-56t',
          sessionId: UUID_2,
          revisionId: UUID_3,
        },
      ],
    })
    const postNoPool = await sendHttp(url, confirmationPath(), {
      method: 'POST',
      headers: { ...auth(), ...jsonHeaders },
      body: postBody,
    })
    assertJsonError(postNoPool, 503, { error: 'service_unavailable' })
    const postWrongMethod = await sendHttp(url, confirmationPath(), {
      method: 'PUT',
      headers: { ...auth(), ...jsonHeaders },
      body: '{}',
    })
    assertJsonError(postWrongMethod, 405, { error: 'method_not_allowed' })
    assert.equal(postWrongMethod.headers.allow, 'GET, POST')
    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])

    // Stub pool returns a stored confirmation for GET; the workshop route is not invoked.
    const queries: string[] = []
    const stubPool = {
      query: async (sql: string) => {
        queries.push(sql)
        if (/FROM order_confirmations/.test(sql)) {
          return {
            rows: [{ confirmed_by: 'operator-mia', confirmed_at: new Date('2026-12-25T10:11:12.000Z') }],
          }
        }
        if (/FROM order_line_bindings/.test(sql)) {
          return {
            rows: [
              {
                order_line_id: 'line-b',
                submission_id: UUID_2.toUpperCase(),
                variant_id: 'ring-56t',
                session_id: UUID_1.toUpperCase(),
                revision_id: UUID_3.toUpperCase(),
              },
              {
                order_line_id: 'line-a',
                submission_id: UUID_1,
                variant_id: 'ring-56t',
                session_id: UUID_2,
                revision_id: UUID_3,
              },
            ],
          }
        }
        return { rows: [] }
      },
    } as unknown as Pool
    await withService(
      async ({ url: stubUrl, errors: stubErrors, infos: stubInfos }) => {
        const response = await sendHttp(stubUrl, confirmationPath(), {
          method: 'GET',
          headers: auth(),
        })
        assertJsonResponse(response, 200)
        assert.deepEqual(response.body, {
          shopId: SHOP_A,
          orderId: ORDER_ID,
          confirmedBy: 'operator-mia',
          confirmedAt: '2026-12-25T10:11:12.000Z',
          lines: [
            {
              orderLineId: 'line-a',
              submissionId: UUID_1,
              variantId: 'ring-56t',
              sessionId: UUID_2,
              revisionId: UUID_3,
            },
            {
              orderLineId: 'line-b',
              submissionId: UUID_2,
              variantId: 'ring-56t',
              sessionId: UUID_1,
              revisionId: UUID_3,
            },
          ],
        })
        assert.equal(queries.length, 2)
        assert.ok(queries.every((sql) => /^SELECT/i.test(sql.trim())))
        assert.equal(
          queries.some((sql) => /order_confirmations/.test(sql)),
          true,
        )
        assert.equal(
          queries.some((sql) => /order_line_bindings/.test(sql)),
          true,
        )
        assert.equal(
          queries.some((sql) => /shopper_submissions/.test(sql)),
          false,
        )
        assert.deepEqual(stubErrors, [])
        assert.deepEqual(stubInfos, [])
      },
      { pool: stubPool },
    )
  })
})
