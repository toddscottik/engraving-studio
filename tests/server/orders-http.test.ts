import assert from 'node:assert/strict'
import { createConnection } from 'node:net'
import { test } from 'node:test'
import type { Pool } from 'pg'
import type { MerchantAuth } from '../../server/auth.ts'
import { createService, type ServiceDependencies } from '../../server/http.ts'
import { maxRequestBodyBytes } from '../../server/publication.ts'
import {
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  TOKEN_B,
  merchantAuth,
  sendHttp,
  type HttpResponse,
} from './review-fixtures.ts'

const SUBMISSION_ID = '33333333-4444-4555-8666-777777777777'
const SESSION_ID = '11111111-2222-4333-8444-555555555555'
const REVISION_ID = '22222222-3333-4444-8555-666666666666'
const VARIANT_ID = 'ring-56t'
const jsonHeaders = { 'content-type': 'application/json' }

function orderPath(orderId = 'order-123', shopId = SHOP_A): string {
  return `/shops/${encodeURIComponent(shopId)}/orders/${encodeURIComponent(orderId)}/confirmation`
}

function orderLine(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    orderLineId: 'line-a',
    submissionId: SUBMISSION_ID,
    sessionId: SESSION_ID,
    variantId: VARIANT_ID,
    revisionId: REVISION_ID,
    ...overrides,
  }
}

function orderBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { lines: [orderLine()], ...overrides }
}

function authHeaders(token = TOKEN_A): Record<string, string> {
  return { authorization: `Bearer ${token}`, ...jsonHeaders }
}

type HttpOptions = {
  method?: string
  path?: string
  headers?: Record<string, string | string[]>
  body?: string | Buffer
  chunks?: Buffer[]
  declaredContentLength?: number
}

function postOrder(
  baseUrl: string,
  body: unknown,
  options: Omit<HttpOptions, 'method' | 'body'> = {},
): Promise<HttpResponse> {
  const rawBody =
    options.chunks !== undefined
      ? undefined
      : Buffer.isBuffer(body)
        ? body
        : typeof body === 'string'
          ? body
          : JSON.stringify(body)
  return sendHttp(baseUrl, options.path ?? orderPath(), {
    method: 'POST',
    headers: options.headers ?? authHeaders(),
    ...(rawBody === undefined ? {} : { body: rawBody }),
    ...(options.chunks === undefined ? {} : { chunks: options.chunks }),
    ...(options.declaredContentLength === undefined
      ? {}
      : { declaredContentLength: options.declaredContentLength }),
  })
}

function getOrder(
  baseUrl: string,
  options: {
    path?: string
    method?: string
    headers?: Record<string, string | string[]>
  } = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, options.path ?? orderPath(), {
    method: options.method ?? 'GET',
    headers: options.headers ?? { authorization: `Bearer ${TOKEN_A}` },
  })
}

type ServiceOptions = {
  pool?: Pool
  merchantAuth?: MerchantAuth
}

type ServiceContext = {
  url: string
  errors: string[]
  infos: string[]
}

async function withService(
  run: (context: ServiceContext) => Promise<void>,
  options: ServiceOptions = {},
): Promise<void> {
  const errors: string[] = []
  const infos: string[] = []
  const dependencies: ServiceDependencies = {
    checkDatabase: async () => {},
    merchantAuth: options.merchantAuth ?? merchantAuth,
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
  const url = await new Promise<string>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        reject(new Error('Expected the server to bind to a TCP address.'))
        return
      }
      resolve(`http://127.0.0.1:${address.port}`)
    })
  })
  try {
    await run({ url, errors, infos })
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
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

function assertInvalidRequest(response: HttpResponse): void {
  assertJsonResponse(response, 400)
  const payload = response.body as {
    error: string
    issues: Array<{ path: unknown; message: unknown }>
  }
  assert.deepEqual(Object.keys(payload).sort(), ['error', 'issues'])
  assert.equal(payload.error, 'invalid_request')
  assert.ok(Array.isArray(payload.issues))
  assert.ok(payload.issues.length > 0 && payload.issues.length <= 50)
  for (const issue of payload.issues) {
    assert.equal(typeof issue.path, 'string')
    assert.ok(typeof issue.message === 'string' && issue.message.length > 0)
  }
}

test('order confirmation paths reject empty, malformed, traversal and dot-only segments before method/auth', async () => {
  await withService(async ({ url, errors, infos }) => {
    const badPaths = [
      `/shops//orders/order-1/confirmation`,
      `/shops/${SHOP_A}/orders//confirmation`,
      `/shops/%20/orders/order-1/confirmation`,
      `/shops/${SHOP_A}/orders/%20/confirmation`,
      `/shops/bad%2Fshop/orders/order-1/confirmation`,
      `/shops/${SHOP_A}/orders/bad%2Forder/confirmation`,
      `/shops/%E0%A4%A/orders/order-1/confirmation`,
      `/shops/${SHOP_A}/orders/%E0%A4%A/confirmation`,
      `/shops/%FF/orders/order-1/confirmation`,
      `/shops/..%2F..%2Fetc/orders/order-1/confirmation`,
      `/shops/${SHOP_A}/orders/%2e%2e%2fsecret/confirmation`,
      `/shops/%00/orders/order-1/confirmation`,
      `/shops/${SHOP_A}/orders/order%00-1/confirmation`,
      `/shops/bad%20shop/orders/order-1/confirmation`,
    ]
    for (const path of badPaths) {
      for (const method of ['GET', 'POST', 'PUT']) {
        const response = await sendHttp(url, path, {
          method,
          headers: method === 'POST' ? authHeaders() : {},
          ...(method === 'POST' ? { body: JSON.stringify(orderBody()) } : {}),
        })
        assertJsonError(response, 400, { error: 'bad_request' })
        assert.equal(response.headers.allow, undefined)
        assert.equal(response.headers['www-authenticate'], undefined)
      }
    }

    // Unrelated paths remain 404 not_found rather than leaking through the order route.
    for (const path of [
      `/shops/${SHOP_A}/orders/order-1`,
      `/shops/${SHOP_A}/orders/order-1/confirmation/extra`,
      `/shops/${SHOP_A}/orders/order-1/confirmation/`,
      `/orders/order-1/confirmation`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/orders/order-1/confirmation`,
      `/shops/${SHOP_A}/orders/order-1/other`,
    ]) {
      const response = await getOrder(url, { path, headers: { authorization: `Bearer ${TOKEN_A}` } })
      assertJsonError(response, 404, { error: 'not_found' })
    }

    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

type RawResponse = {
  status: number
  headers: Record<string, string>
  body: string
  json: unknown
}

async function withRawService(
  run: (context: { port: number; errors: string[] }) => Promise<void>,
): Promise<void> {
  const errors: string[] = []
  const dependencies: ServiceDependencies = {
    checkDatabase: async () => {},
    merchantAuth,
    logger: {
      info: () => {},
      error: (message) => {
        errors.push(message)
      },
    },
  }
  const server = createService(dependencies)
  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        reject(new Error('Expected the server to bind to a TCP port.'))
        return
      }
      resolve(address.port)
    })
  })
  try {
    await run({ port, errors })
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }
}

function rawSocketRequest(
  port: number,
  target: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<RawResponse> {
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

test('order routes preserve raw origin-form and absolute-form targets and reject dot traversal', async () => {
  await withRawService(async ({ port, errors }) => {
    const body = JSON.stringify(orderBody())
    const path = orderPath()
    const absolute = (target: string) => `http://127.0.0.1:${port}${target}`
    const validCases: Array<{
      label: string
      target: string
      method: string
      headers: Record<string, string>
      body: string
      status: number
      error: string
      allow?: string
    }> = [
      {
        label: 'valid POST without pool',
        target: path,
        method: 'POST',
        headers: authHeaders(),
        body,
        status: 503,
        error: 'service_unavailable',
      },
      {
        label: 'valid GET without pool',
        target: path,
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
        body: '',
        status: 503,
        error: 'service_unavailable',
      },
      {
        label: 'wrong method',
        target: path,
        method: 'PUT',
        headers: authHeaders(),
        body,
        status: 405,
        allow: 'GET, POST',
        error: 'method_not_allowed',
      },
      {
        label: 'unauthorized',
        target: path,
        method: 'GET',
        headers: {},
        body: '',
        status: 401,
        error: 'unauthorized',
      },
    ]
    for (const testCase of validCases) {
      for (const target of [testCase.target, absolute(testCase.target)]) {
        const response = await rawSocketRequest(port, target, {
          method: testCase.method,
          headers: testCase.headers,
          body: testCase.body,
        })
        assert.equal(response.status, testCase.status, `${testCase.label}: ${response.body}`)
        assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
        assert.equal(response.headers['cache-control'], 'no-store')
        assert.deepEqual(response.json, { error: testCase.error }, testCase.label)
        if (testCase.allow) assert.equal(response.headers.allow, testCase.allow)
      }
    }

    const traversalPaths = [
      `/shops/../orders/order-1/confirmation`,
      `/shops/./orders/order-1/confirmation`,
      `/shops/${SHOP_A}/orders/../confirmation`,
      `/shops/%2E/orders/order-1/confirmation`,
      `/shops/%2E%2E/orders/order-1/confirmation`,
      `/shops/%2e%2e%2e/orders/order-1/confirmation`,
      `/shops/${SHOP_A}/orders/%2E/confirmation`,
      `/shops/${SHOP_A}/orders/%2E%2E/confirmation`,
      `/shops/${SHOP_A}/orders/%2e%2e%2e/confirmation`,
      `/shops/bad%2Fshop/orders/order-1/confirmation`,
    ]
    for (const target of traversalPaths) {
      for (const requestTarget of [target, absolute(target)]) {
        const response = await rawSocketRequest(port, requestTarget, {
          method: 'GET',
          headers: { authorization: `Bearer ${TOKEN_A}` },
        })
        assert.equal(response.status, 400, `${requestTarget}: ${response.body}`)
        assert.deepEqual(response.json, { error: 'bad_request' }, requestTarget)
      }
    }

    for (const target of [
      '*',
      `http:///shops/${SHOP_A}/orders/order-1/confirmation`,
      'http://',
      'http://?query',
    ]) {
      const response = await rawSocketRequest(port, target, {
        method: target === '*' ? 'OPTIONS' : 'GET',
      })
      assert.equal(response.status, 400, `${target}: ${response.body}`)
      assert.deepEqual(response.json, { error: 'bad_request' }, target)
    }

    assert.deepEqual(errors, [])
  })
})

test('order routes accept only GET and POST, returning 405 with Allow GET, POST before auth', async () => {
  await withService(async ({ url, errors, infos }) => {
    for (const method of ['PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD']) {
      for (const headers of [{}, authHeaders()]) {
        const response = await sendHttp(url, orderPath(), {
          method,
          headers,
          ...(method === 'PUT' || method === 'PATCH' || method === 'DELETE'
            ? { body: JSON.stringify(orderBody()) }
            : {}),
        })
        assert.equal(response.status, 405, `${method}: ${response.text}`)
        assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
        assert.equal(response.headers['cache-control'], 'no-store')
        assert.equal(response.headers.allow, 'GET, POST')
        assert.equal(response.headers['www-authenticate'], undefined)
        if (method !== 'HEAD') assert.deepEqual(response.body, { error: 'method_not_allowed' })
      }
    }

    // Invalid path still wins over the method check.
    const badPathWrongMethod = await sendHttp(url, `/shops/bad%2Fshop/orders/order-1/confirmation`, {
      method: 'PUT',
      headers: authHeaders(),
    })
    assertJsonError(badPathWrongMethod, 400, { error: 'bad_request' })

    // Allowed methods proceed to auth.
    assertJsonError(await sendHttp(url, orderPath(), { method: 'GET' }), 401, {
      error: 'unauthorized',
    })
    assertJsonError(await sendHttp(url, orderPath(), { method: 'POST' }), 401, {
      error: 'unauthorized',
    })
    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('order routes enforce merchant bearer auth with 401 WWW-Authenticate and 403 cross-shop forbidden', async () => {
  await withService(async ({ url, errors, infos }) => {
    const unauthorizedHeaderCases: Array<Record<string, string | string[]>> = [
      {},
      { authorization: '' },
      { authorization: 'Bearer' },
      { authorization: 'Bearer ' },
      { authorization: 'Bearer   ' },
      { authorization: 'Basic dXNlcjpwYXNz' },
      { authorization: 'Token test-merchant-token-shop-a' },
      { authorization: 'BearerToken' },
      { authorization: 'Bearer a b' },
      { authorization: `Bearer ${TOKEN_A} extra` },
      { authorization: ['Bearer ' + TOKEN_A, 'Bearer ' + TOKEN_A] },
      { authorization: ['Bearer ' + TOKEN_A, 'Bearer ' + TOKEN_B] },
      { authorization: 'Bearer unknown-shopper-token' },
    ]
    for (const headers of unauthorizedHeaderCases) {
      const response = await sendHttp(url, orderPath(), {
        method: 'GET',
        headers: headers as Record<string, string>,
      })
      assertJsonError(response, 401, { error: 'unauthorized' })
      assert.equal(response.headers['www-authenticate'], 'Bearer')
    }
    for (const headers of unauthorizedHeaderCases) {
      const response = await sendHttp(url, orderPath(), {
        method: 'POST',
        headers: headers as Record<string, string>,
        body: JSON.stringify(orderBody()),
      })
      assertJsonError(response, 401, { error: 'unauthorized' })
      assert.equal(response.headers['www-authenticate'], 'Bearer')
    }

    for (const [method, path, headers] of [
      ['GET', orderPath('order-1', SHOP_A), { authorization: `Bearer ${TOKEN_B}` }],
      ['GET', orderPath('order-1', SHOP_B), { authorization: `Bearer ${TOKEN_A}` }],
      ['POST', orderPath('order-1', SHOP_A), authHeaders(TOKEN_B)],
      ['POST', orderPath('order-1', SHOP_B), authHeaders(TOKEN_A)],
    ] as const) {
      const response = await sendHttp(url, path, {
        method,
        headers,
        ...(method === 'POST' ? { body: JSON.stringify(orderBody()) } : {}),
      })
      assertJsonError(response, 403, { error: 'forbidden' })
      assert.equal(response.headers['www-authenticate'], undefined)
    }

    // Valid token/path reach the no-pool check; encoded unreserved identifiers decode cleanly.
    const encodedPath = `/shops/workshop%2Da/orders/order%2D123/confirmation`
    const validGet = await getOrder(url, { path: encodedPath })
    assertJsonError(validGet, 503, { error: 'service_unavailable' })
    const validPost = await postOrder(url, orderBody(), { path: encodedPath })
    assertJsonError(validPost, 503, { error: 'service_unavailable' })
    // Bearer scheme is case-insensitive while the token itself is exact.
    const lowercaseScheme = await getOrder(url, {
      headers: { authorization: `bearer ${TOKEN_A}` },
    })
    assertJsonError(lowercaseScheme, 503, { error: 'service_unavailable' })

    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('order POST enforces content type, body limit, JSON decoding, scope and strict schema before pool checks', async () => {
  await withService(async ({ url, errors, infos }) => {
    for (const contentType of [
      'application/json',
      'application/json; charset=utf-8',
      'application/json;charset=UTF-8',
      'Application/JSON ; charset=utf-8',
    ]) {
      const response = await postOrder(url, orderBody(), {
        headers: { ...authHeaders(), 'content-type': contentType },
      })
      assertJsonError(response, 503, { error: 'service_unavailable' })
    }

    const rejectedContentTypeHeaders: Array<Record<string, string>> = [
      {},
      { 'content-type': 'text/plain' },
      { 'content-type': 'application/jsonx' },
      { 'content-type': 'text/json' },
      { 'content-type': 'application/x-json' },
    ]
    for (const headers of rejectedContentTypeHeaders) {
      const response = await postOrder(url, orderBody(), {
        headers: { authorization: `Bearer ${TOKEN_A}`, ...headers },
      })
      assertJsonError(response, 415, { error: 'unsupported_media_type' })
    }

    const wrongTypeOversized = await postOrder(url, orderBody(), {
      headers: { authorization: `Bearer ${TOKEN_A}`, 'content-type': 'text/plain' },
      declaredContentLength: maxRequestBodyBytes + 1,
    })
    assertJsonError(wrongTypeOversized, 415, { error: 'unsupported_media_type' })

    const declaredOversized = await postOrder(url, orderBody(), {
      headers: authHeaders(),
      declaredContentLength: maxRequestBodyBytes + 1,
    })
    assertJsonError(declaredOversized, 413, { error: 'payload_too_large' })

    const streamedOversized = await postOrder(url, orderBody(), {
      headers: authHeaders(),
      chunks: [
        Buffer.alloc(4 * 1024 * 1024, 0x20),
        Buffer.alloc(maxRequestBodyBytes - 4 * 1024 * 1024 + 1, 0x20),
      ],
    })
    assertJsonError(streamedOversized, 413, { error: 'payload_too_large' })

    for (const body of ['', '   ', '{', 'not json', '{}extra', '[1,]']) {
      const response = await postOrder(url, body, { headers: authHeaders() })
      assertJsonError(response, 400, { error: 'invalid_json' })
    }
    const malformedUtf8 = await postOrder(url, Buffer.from([0x7b, 0xff, 0xfe, 0x7d]), {
      headers: authHeaders(),
    })
    assertJsonError(malformedUtf8, 400, { error: 'invalid_json' })

    const invalidSchemaBodies: unknown[] = [
      null,
      [],
      [orderLine()],
      42,
      '"text"',
      true,
      {},
      { lines: [] },
      { lines: 'bad' },
      { lines: [orderLine()], price: 10 },
      { lines: [orderLine()], content: {} },
      { lines: [orderLine()], name: 'ALPINE' },
      { lines: [orderLine()], finish: {} },
      { lines: [orderLine({ submissionId: 'not-a-uuid' })] },
      { lines: [orderLine({ orderLineId: '..' })] },
      { lines: [orderLine({ orderLineId: 'bad/id' })] },
      { lines: [orderLine({ variantId: 'bad id' })] },
      { lines: [orderLine({ orderLineId: 'line-a' }), orderLine({ orderLineId: 'line-a' })] },
      { lines: Array.from({ length: 101 }, (_, index) => orderLine({ orderLineId: `l${index}` })) },
    ]
    for (const body of invalidSchemaBodies) {
      assertInvalidRequest(await postOrder(url, body, { headers: authHeaders() }))
    }

    // Duplicate line reports the duplicate index path.
    const duplicate = await postOrder(
      url,
      { lines: [orderLine({ orderLineId: 'line-a' }), orderLine({ orderLineId: 'line-a' })] },
      { headers: authHeaders() },
    )
    assertInvalidRequest(duplicate)
    assert.deepEqual((duplicate.body as { issues: unknown[] }).issues, [
      {
        path: 'lines.1.orderLineId',
        message: 'Order line ids must be unique within a confirmation request.',
      },
    ])

    // Valid URL-safe body shopId mismatch wins over malformed lines/claims (403 before schema).
    for (const body of [
      { shopId: 'other-shop', lines: 'bad', content: {} },
      { shopId: 'other-shop', price: 10 },
      { shopId: 'other-shop', lines: [orderLine({ submissionId: 'not-a-uuid' })] },
    ]) {
      const response = await postOrder(url, body, { headers: authHeaders() })
      assertJsonError(response, 403, { error: 'forbidden' })
    }

    // Invalid body shopId is a schema error, not a scope mismatch.
    for (const shopId of ['', '   ', '.', '..', 'other/shop', 'other shop', 'x'.repeat(201), 42, null]) {
      const response = await postOrder(url, { shopId, lines: [orderLine()] }, { headers: authHeaders() })
      assertInvalidRequest(response)
    }

    // Matching optional shopId, uppercase UUIDs and the maximum 100 lines reach the pool check.
    const uppercaseBody = orderBody({
      shopId: SHOP_A,
      lines: [
        orderLine({
          submissionId: SUBMISSION_ID.toUpperCase(),
          sessionId: SESSION_ID.toUpperCase(),
          revisionId: REVISION_ID.toUpperCase(),
        }),
      ],
    })
    assertJsonError(await postOrder(url, uppercaseBody, { headers: authHeaders() }), 503, {
      error: 'service_unavailable',
    })
    const maxLinesBody = {
      lines: Array.from({ length: 100 }, (_, index) =>
        orderLine({ orderLineId: `line-${String(index).padStart(3, '0')}` }),
      ),
    }
    assertJsonError(await postOrder(url, maxLinesBody, { headers: authHeaders() }), 503, {
      error: 'service_unavailable',
    })

    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('order routes never leak tokens, headers or bodies in responses or logs', async () => {
  const secretLineId = 'SECRET_ORDER_LINE_MARKER'
  const secretValue = 'SECRET_ORDER_BODY_VALUE'
  await withService(async ({ url, errors, infos }) => {
    const responses = [
      await postOrder(
        url,
        orderBody({
          lines: [orderLine({ orderLineId: secretLineId })],
          shopId: SHOP_A,
        }),
        { headers: authHeaders() },
      ),
      await postOrder(
        url,
        orderBody({
          lines: [orderLine({ orderLineId: secretLineId })],
          content: secretValue,
        }),
        { headers: authHeaders() },
      ),
      await sendHttp(url, orderPath(), {
        method: 'GET',
        headers: { authorization: `Bearer unknown-${secretValue}` },
      }),
      await sendHttp(url, `/shops/bad%2F${secretValue}/orders/order-1/confirmation`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ secret: secretValue }),
      }),
    ]
    for (const response of responses) {
      assert.equal(response.text.includes(secretValue), false)
      assert.equal(response.text.includes(secretLineId), false)
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })

  const secretHeader = 'super-secret-order-header'
  const secretMessage = 'simulated order database failure with hidden internals'
  const secretBodyMarker = 'SecretOrderBodyMarker'
  let released = 0
  const failingConnectPool = {
    connect: async () => {
      throw new Error(secretMessage)
    },
  } as unknown as Pool
  await withService(
    async ({ url, errors, infos }) => {
      const response = await postOrder(
        url,
        orderBody({ lines: [orderLine({ orderLineId: secretBodyMarker })] }),
        {
          headers: {
            ...authHeaders(),
            'x-secret': secretHeader,
          },
        },
      )
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(response.text, '{"error":"internal_error"}')
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      for (const secret of [secretMessage, secretHeader, secretBodyMarker, TOKEN_A]) {
        assert.equal(errors[0].includes(secret), false)
        assert.equal(response.text.includes(secret), false)
      }
      assert.deepEqual(infos, [])
    },
    { pool: failingConnectPool },
  )

  const failingQueryPool = {
    connect: async () => ({
      query: async () => {
        throw new Error(secretMessage)
      },
      release: () => {
        released += 1
      },
    }),
  } as unknown as Pool
  await withService(
    async ({ url, errors, infos }) => {
      const response = await postOrder(
        url,
        orderBody({ lines: [orderLine({ orderLineId: secretBodyMarker })] }),
        {
          headers: { ...authHeaders(), 'x-secret': secretHeader },
        },
      )
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(response.text, '{"error":"internal_error"}')
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      for (const secret of [secretMessage, secretHeader, secretBodyMarker]) {
        assert.equal(errors[0].includes(secret), false)
        assert.equal(response.text.includes(secret), false)
      }
      assert.deepEqual(infos, [])
    },
    { pool: failingQueryPool },
  )
  assert.equal(released, 1)

  const failingReadPool = {
    query: async () => {
      throw new Error(secretMessage)
    },
  } as unknown as Pool
  await withService(
    async ({ url, errors, infos }) => {
      const response = await getOrder(url, {
        headers: { authorization: `Bearer ${TOKEN_A}`, 'x-secret': secretHeader },
      })
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(response.text, '{"error":"internal_error"}')
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      for (const secret of [secretMessage, secretHeader]) {
        assert.equal(errors[0].includes(secret), false)
        assert.equal(response.text.includes(secret), false)
      }
      assert.deepEqual(infos, [])
    },
    { pool: failingReadPool },
  )
})
