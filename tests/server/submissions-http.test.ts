import assert from 'node:assert/strict'
import { createConnection } from 'node:net'
import { test } from 'node:test'
import type { Pool } from 'pg'
import type { MerchantAuth } from '../../server/auth.ts'
import { createService, type ServiceDependencies } from '../../server/http.ts'
import { maxRequestBodyBytes } from '../../server/publication.ts'
import {
  OTHER_VARIANT_ID,
  SHOP_A,
  TOKEN_A,
  VARIANT_ID,
  merchantAuth,
  type HttpResponse,
} from './review-fixtures.ts'
import {
  fixtureRevisionId,
  fixtureSessionId,
  fixtureSubmissionId,
  postSubmissionRequest,
  readSubmissionRequest,
  submissionBody,
  submissionCreatePath,
  submissionReadPath,
} from './submission-fixtures.ts'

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

const jsonHeaders = { 'content-type': 'application/json' }

test('anonymous submission creation rejects wrong methods, paths and UUIDs and ignores Authorization before any database work', async () => {
  await withService(async ({ url, errors, infos }) => {
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
      const response = await postSubmissionRequest(url, submissionBody(), {
        method,
        headers: { ...jsonHeaders, authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonError(response, 405, { error: 'method_not_allowed' })
      assert.equal(response.headers.allow, 'POST')
    }

    const badPaths = [
      `/shops//variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions`,
      `/shops/${SHOP_A}/variants//shopper-sessions/${fixtureSessionId}/submissions`,
      `/shops/%E0%A4%A/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions`,
      `/shops/${SHOP_A}/variants/%E0%A4%A/shopper-sessions/${fixtureSessionId}/submissions`,
      `/shops/bad%2Fshop/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions`,
      `/shops/bad%20shop/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions`,
      `/shops/${SHOP_A}/variants/bad%2Fvariant/shopper-sessions/${fixtureSessionId}/submissions`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions//submissions`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions/%E0%A4%A/submissions`,
    ]
    for (const path of badPaths) {
      const response = await postSubmissionRequest(url, submissionBody(), { path })
      assertJsonError(response, 400, { error: 'bad_request' })
    }

    for (const badSessionId of [
      'not-a-uuid',
      '1234',
      '00000000-0000-0000-0000-00000000000g',
      `${fixtureSessionId}-extra`,
    ]) {
      const response = await postSubmissionRequest(url, submissionBody(), {
        path: submissionCreatePath(badSessionId),
        headers: {},
      })
      assertJsonError(response, 400, { error: 'bad_request' })
    }

    for (const path of [
      `/shopper-sessions/${fixtureSessionId}/submissions`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/extra`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions/${fixtureSubmissionId}/extra`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/extra/${fixtureSessionId}/submissions`,
    ]) {
      const response = await postSubmissionRequest(url, submissionBody(), {
        method: path.includes(fixtureSubmissionId) ? 'GET' : 'POST',
        path,
      })
      assertJsonError(response, 404, { error: 'not_found' })
    }

    const headerCases: Array<Record<string, string | string[]>> = [
      { 'content-type': 'application/json' },
      { authorization: `Bearer ${TOKEN_A}`, 'content-type': 'application/json' },
      { authorization: 'Bearer unknown-shopper-token', 'content-type': 'application/json' },
      {
        authorization: [`Bearer ${TOKEN_A}`, 'Bearer another-token'],
        'content-type': 'application/json',
      },
      { 'content-type': 'application/json', 'x-extra': 'ignored' },
    ]
    for (const headers of headerCases) {
      const response = await postSubmissionRequest(url, submissionBody(), { headers })
      assertJsonError(response, 503, { error: 'service_unavailable' })
    }

    const uppercasePath = submissionCreatePath(fixtureSessionId.toUpperCase())
    for (const body of [
      submissionBody(),
      submissionBody({
        sessionId: fixtureSessionId.toUpperCase(),
        revisionId: fixtureRevisionId.toUpperCase(),
      }),
    ]) {
      const response = await postSubmissionRequest(url, body, { path: uppercasePath })
      assertJsonError(response, 503, { error: 'service_unavailable' })
    }

    const encodedPath =
      `/shops/workshop%2Da/variants/ring%2D56t/shopper-sessions/` +
      `${fixtureSessionId.replaceAll('-', '%2D')}/submissions`
    const encoded = await postSubmissionRequest(url, submissionBody(), { path: encodedPath })
    assertJsonError(encoded, 503, { error: 'service_unavailable' })

    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('submission creation enforces content type, body limit, JSON parsing and strict schema pre-database', async () => {
  await withService(async ({ url, errors }) => {
    const acceptedContentTypes = [
      'application/json',
      'application/json; charset=utf-8',
      'application/json;charset=UTF-8',
      'Application/JSON ; charset=utf-8',
    ]
    for (const contentType of acceptedContentTypes) {
      const response = await postSubmissionRequest(url, submissionBody(), {
        headers: { 'content-type': contentType },
      })
      assertJsonError(response, 503, { error: 'service_unavailable' })
    }

    const rejectedContentTypes: Array<Record<string, string>> = [
      {},
      { 'content-type': 'text/plain' },
      { 'content-type': 'application/jsonx' },
      { 'content-type': 'text/json' },
      { 'content-type': 'application/x-json' },
    ]
    for (const headers of rejectedContentTypes) {
      const response = await postSubmissionRequest(url, submissionBody(), { headers })
      assertJsonError(response, 415, { error: 'unsupported_media_type' })
    }

    const wrongTypeAndOversized = await postSubmissionRequest(url, submissionBody(), {
      headers: { 'content-type': 'text/plain' },
      declaredContentLength: maxRequestBodyBytes + 1,
    })
    assertJsonError(wrongTypeAndOversized, 415, { error: 'unsupported_media_type' })

    const declaredOversized = await postSubmissionRequest(url, submissionBody(), {
      headers: { ...jsonHeaders, authorization: `Bearer ${TOKEN_A}` },
      declaredContentLength: maxRequestBodyBytes + 1,
    })
    assertJsonError(declaredOversized, 413, { error: 'payload_too_large' })

    const streamedChunks = [
      Buffer.alloc(16 * 1024 * 1024, 0x20),
      Buffer.alloc(maxRequestBodyBytes - 16 * 1024 * 1024 + 1, 0x20),
    ]
    const streamedOversized = await postSubmissionRequest(url, submissionBody(), {
      headers: { ...jsonHeaders, authorization: `Bearer ${TOKEN_A}` },
      chunks: streamedChunks,
    })
    assertJsonError(streamedOversized, 413, { error: 'payload_too_large' })

    for (const body of ['', '   ', '{', 'not json', '{}extra', '[1,]']) {
      const response = await postSubmissionRequest(url, submissionBody(), {
        headers: jsonHeaders,
        body,
      })
      assertJsonError(response, 400, { error: 'invalid_json' })
    }

    for (const body of [
      'null',
      '[]',
      '42',
      '"text"',
      'true',
      '{}',
      JSON.stringify(submissionBody({ sessionId: 'not-a-uuid' })),
      JSON.stringify(submissionBody({ revisionId: 'not-a-uuid' })),
      JSON.stringify(submissionBody({ targetLayerId: '' })),
      JSON.stringify(submissionBody({ name: 42 })),
      JSON.stringify({ ...submissionBody(), extra: true }),
      JSON.stringify({ ...submissionBody(), preset: {} }),
      JSON.stringify({ ...submissionBody(), variant: {} }),
      JSON.stringify({ ...submissionBody(), face: {} }),
      JSON.stringify({ ...submissionBody(), valid: true }),
      JSON.stringify({ ...submissionBody(), blockers: [] }),
      JSON.stringify({ ...submissionBody(), fit: { valid: true } }),
      JSON.stringify({ ...submissionBody(), measured: [] }),
      JSON.stringify({ ...submissionBody(), outside: [] }),
      JSON.stringify({ ...submissionBody(), paths: [] }),
      JSON.stringify({ ...submissionBody(), bounds: {} }),
      JSON.stringify({ ...submissionBody(), hashes: {} }),
      JSON.stringify({ ...submissionBody(), edits: [{ type: 'move', layerId: 'caption', x: 1 }] }),
      JSON.stringify({
        ...submissionBody(),
        edits: [{ type: 'move', layerId: 'caption', x: 1, y: 2, extra: 3 }],
      }),
      JSON.stringify({
        ...submissionBody(),
        edits: [{ type: 'resize', layerId: 'caption', size: 10, scale: 1 }],
      }),
      JSON.stringify({
        ...submissionBody(),
        edits: [{ type: 'resize', layerId: 'caption' }],
      }),
      JSON.stringify({
        ...submissionBody(),
        edits: [{ type: 'bend', layerId: 'caption', curved: true, direction: 'sideways', radius: 85 }],
      }),
      JSON.stringify({ ...submissionBody(), edits: [{ type: 'template', layerId: 'caption' }] }),
      JSON.stringify({ ...submissionBody(), name: 'bad\u0000name' }),
    ]) {
      const response = await postSubmissionRequest(url, submissionBody(), {
        headers: jsonHeaders,
        body,
      })
      assertInvalidRequest(response)
    }

    const manyIssues = await postSubmissionRequest(url, submissionBody(), {
      headers: jsonHeaders,
      body: JSON.stringify({
        ...submissionBody(),
        edits: Array.from({ length: 60 }, () => ({ type: 'unknown' })),
      }),
    })
    assertInvalidRequest(manyIssues)
    assert.equal((manyIssues.body as { issues: unknown[] }).issues.length, 50)

    const mismatch = await postSubmissionRequest(url, submissionBody({ sessionId: fixtureSubmissionId }), {
      headers: jsonHeaders,
    })
    assertJsonError(mismatch, 409, { error: 'session_mismatch' })

    const mismatchAndMalformed = await postSubmissionRequest(
      url,
      submissionBody({ sessionId: fixtureSubmissionId, name: 42 }),
      { headers: jsonHeaders },
    )
    assertInvalidRequest(mismatchAndMalformed)

    const mismatchAndWrongContentType = await postSubmissionRequest(
      url,
      submissionBody({ sessionId: fixtureSubmissionId }),
      { headers: { 'content-type': 'text/plain' } },
    )
    assertJsonError(mismatchAndWrongContentType, 415, { error: 'unsupported_media_type' })

    const caseInsensitiveBody = await postSubmissionRequest(
      url,
      submissionBody({
        sessionId: fixtureSessionId.toUpperCase(),
        revisionId: fixtureRevisionId,
      }),
      { headers: jsonHeaders },
    )
    assertJsonError(caseInsensitiveBody, 503, { error: 'service_unavailable' })

    const valid = await postSubmissionRequest(url, submissionBody(), {
      headers: { ...jsonHeaders, authorization: `Bearer ${TOKEN_A}` },
    })
    assertJsonError(valid, 503, { error: 'service_unavailable' })

    assert.deepEqual(errors, [])
  })
})

test('anonymous submission read ignores Authorization and returns pre-database errors with safe conventions', async () => {
  await withService(async ({ url, errors, infos }) => {
    for (const headersOption of [
      undefined,
      { authorization: `Bearer ${TOKEN_A}` },
      { authorization: 'Bearer unknown-shopper-token' },
      { authorization: [`Bearer ${TOKEN_A}`, 'Bearer another-token'] },
      { 'x-extra': 'ignored' },
    ] as Array<Record<string, string | string[]> | undefined>) {
      const headers: Record<string, string | string[]> = headersOption ?? {}
      const response = await readSubmissionRequest(url, fixtureSessionId, fixtureSubmissionId, {
        headers,
      })
      assertJsonError(response, 503, { error: 'service_unavailable' })
    }

    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const response = await readSubmissionRequest(url, fixtureSessionId, fixtureSubmissionId, {
        method,
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonError(response, 405, { error: 'method_not_allowed' })
      assert.equal(response.headers.allow, 'GET')
    }

    const badPaths = [
      `/shops//variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions/${fixtureSubmissionId}`,
      `/shops/${SHOP_A}/variants//shopper-sessions/${fixtureSessionId}/submissions/${fixtureSubmissionId}`,
      `/shops/%E0%A4%A/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions/${fixtureSubmissionId}`,
      `/shops/${SHOP_A}/variants/%E0%A4%A/shopper-sessions/${fixtureSessionId}/submissions/${fixtureSubmissionId}`,
      `/shops/bad%2Fshop/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions/${fixtureSubmissionId}`,
      `/shops/${SHOP_A}/variants/bad%2Fvariant/shopper-sessions/${fixtureSessionId}/submissions/${fixtureSubmissionId}`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions//submissions/${fixtureSubmissionId}`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions/%E0%A4%A/submissions/${fixtureSubmissionId}`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions/`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions/%E0%A4%A`,
    ]
    for (const path of badPaths) {
      const response = await readSubmissionRequest(url, fixtureSessionId, fixtureSubmissionId, {
        path,
      })
      assertJsonError(response, 400, { error: 'bad_request' })
    }

    for (const [sessionId, submissionId] of [
      ['not-a-uuid', fixtureSubmissionId],
      [fixtureSessionId, 'not-a-uuid'],
      ['1234', fixtureSubmissionId],
      [fixtureSessionId, '00000000-0000-0000-0000-00000000000g'],
    ] as const) {
      const response = await readSubmissionRequest(url, sessionId, submissionId, {
        path: submissionReadPath(sessionId, submissionId),
      })
      assertJsonError(response, 400, { error: 'bad_request' })
    }

    for (const path of [
      `/submissions/${fixtureSubmissionId}`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions/${fixtureSubmissionId}/extra`,
      `/shops/${SHOP_A}/variants/${OTHER_VARIANT_ID}/extra/${fixtureSessionId}/submissions/${fixtureSubmissionId}`,
    ]) {
      const response = await readSubmissionRequest(url, fixtureSessionId, fixtureSubmissionId, {
        path,
      })
      assertJsonError(response, 404, { error: 'not_found' })
    }

    const encodedPath =
      `/shops/workshop%2Da/variants/ring%2D56t/shopper-sessions/` +
      `${fixtureSessionId.replaceAll('-', '%2D')}/submissions/${fixtureSubmissionId.replaceAll('-', '%2D')}`
    const encoded = await readSubmissionRequest(url, fixtureSessionId, fixtureSubmissionId, {
      path: encodedPath,
    })
    assertJsonError(encoded, 503, { error: 'service_unavailable' })

    const uppercase = await readSubmissionRequest(
      url,
      fixtureSessionId.toUpperCase(),
      fixtureSubmissionId.toUpperCase(),
      { path: submissionReadPath(fixtureSessionId.toUpperCase(), fixtureSubmissionId.toUpperCase()) },
    )
    assertJsonError(uppercase, 503, { error: 'service_unavailable' })

    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('submission route ordering matches path decoding before handler checks and method checks before UUID or body checks', async () => {
  await withService(async ({ url }) => {
    const invalidShopCreate = `/shops/bad%2Fshop/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions`
    for (const method of ['GET', 'POST']) {
      const response = await postSubmissionRequest(url, submissionBody(), {
        method,
        path: invalidShopCreate,
        headers: jsonHeaders,
      })
      assertJsonError(response, 400, { error: 'bad_request' })
    }

    const invalidVariantRead = `/shops/${SHOP_A}/variants/bad%2Fvariant/shopper-sessions/${fixtureSessionId}/submissions/${fixtureSubmissionId}`
    for (const method of ['GET', 'POST']) {
      const response = await readSubmissionRequest(url, fixtureSessionId, fixtureSubmissionId, {
        method,
        path: invalidVariantRead,
      })
      assertJsonError(response, 400, { error: 'bad_request' })
    }

    const validPathInvalidSession = submissionCreatePath('not-a-uuid')
    const wrongMethodInvalidSession = await postSubmissionRequest(url, submissionBody(), {
      method: 'GET',
      path: validPathInvalidSession,
      headers: {},
    })
    assertJsonError(wrongMethodInvalidSession, 405, { error: 'method_not_allowed' })
    assert.equal(wrongMethodInvalidSession.headers.allow, 'POST')

    const nonUuidPost = await postSubmissionRequest(url, submissionBody(), {
      path: validPathInvalidSession,
      headers: { 'content-type': 'text/plain' },
    })
    assertJsonError(nonUuidPost, 400, { error: 'bad_request' })

    const readPathInvalidSession = submissionReadPath('not-a-uuid', fixtureSubmissionId)
    const wrongReadMethod = await readSubmissionRequest(url, 'not-a-uuid', fixtureSubmissionId, {
      method: 'POST',
      path: readPathInvalidSession,
    })
    assertJsonError(wrongReadMethod, 405, { error: 'method_not_allowed' })
    assert.equal(wrongReadMethod.headers.allow, 'GET')
    const badReadUuid = await readSubmissionRequest(url, 'not-a-uuid', fixtureSubmissionId, {
      path: readPathInvalidSession,
    })
    assertJsonError(badReadUuid, 400, { error: 'bad_request' })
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
        resolve({
          status: Number(statusMatch[1]),
          headers: responseHeaders,
          body: responseBody,
          json,
        })
      } catch (error) {
        reject(error)
      }
    })
  })
}

test('submission routes preserve raw origin-form and absolute-form request-target paths', async () => {
  await withRawService(async ({ port, errors }) => {
    const body = JSON.stringify(submissionBody())
    const create = submissionCreatePath()
    const read = submissionReadPath(fixtureSessionId, fixtureSubmissionId)
    const absolute = (path: string) => `http://127.0.0.1:${port}${path}`
    const equivalentCases: Array<{
      label: string
      path: string
      status: number
      allowed?: string
      body: string
      method: string
      headers: Record<string, string>
      error?: string
    }> = [
      {
        label: 'valid create without pool',
        path: create,
        method: 'POST',
        headers: jsonHeaders,
        body,
        status: 503,
        error: 'service_unavailable',
      },
      {
        label: 'valid read without pool',
        path: read,
        method: 'GET',
        headers: {},
        body: '',
        status: 503,
        error: 'service_unavailable',
      },
      {
        label: 'wrong create method',
        path: create,
        method: 'GET',
        headers: {},
        body: '',
        status: 405,
        allowed: 'POST',
        error: 'method_not_allowed',
      },
      {
        label: 'wrong read method',
        path: read,
        method: 'POST',
        headers: jsonHeaders,
        body,
        status: 405,
        allowed: 'GET',
        error: 'method_not_allowed',
      },
      {
        label: 'invalid shop identifier',
        path: `/shops/bad%2Fshop/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions`,
        method: 'POST',
        headers: jsonHeaders,
        body,
        status: 400,
        error: 'bad_request',
      },
      {
        label: 'extra segment after submission',
        path: `${read}/extra`,
        method: 'GET',
        headers: {},
        body: '',
        status: 404,
        error: 'not_found',
      },
      {
        label: 'raw extra segment before route',
        path: `/shops/${SHOP_A}/variants/${VARIANT_ID}/extra/../shopper-sessions/${fixtureSessionId}/submissions`,
        method: 'POST',
        headers: jsonHeaders,
        body,
        status: 404,
        error: 'not_found',
      },
    ]
    for (const testCase of equivalentCases) {
      const origin = await rawSocketRequest(port, testCase.path, {
        method: testCase.method,
        headers: testCase.headers,
        body: testCase.body,
      })
      const absoluteResponse = await rawSocketRequest(port, absolute(testCase.path), {
        method: testCase.method,
        headers: testCase.headers,
        body: testCase.body,
      })
      for (const response of [origin, absoluteResponse]) {
        assert.equal(response.status, testCase.status, `${testCase.label}: ${response.body}`)
        assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
        assert.equal(response.headers['cache-control'], 'no-store')
        assert.deepEqual(response.json, { error: testCase.error })
        if (testCase.allowed) assert.equal(response.headers.allow, testCase.allowed)
      }
      assert.equal(absoluteResponse.body, origin.body, testCase.label)
    }

    for (const segment of ['%2E', '%2E%2E', '%2e%2e%2e', '.', '..']) {
      for (const path of [
        `/shops/${segment}/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions`,
        `/shops/${SHOP_A}/variants/${segment}/shopper-sessions/${fixtureSessionId}/submissions`,
        `/shops/${segment}/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions/${fixtureSubmissionId}`,
        `/shops/${SHOP_A}/variants/${segment}/shopper-sessions/${fixtureSessionId}/submissions/${fixtureSubmissionId}`,
      ]) {
        const method = path.endsWith(fixtureSubmissionId) ? 'GET' : 'POST'
        for (const target of [path, absolute(path)]) {
          const response = await rawSocketRequest(port, target, {
            method,
            headers: method === 'POST' ? jsonHeaders : {},
            body: method === 'POST' ? body : '',
          })
          assert.equal(response.status, 400, `${target}: ${response.body}`)
          assert.deepEqual(response.json, { error: 'bad_request' }, target)
        }
      }
    }

    for (const target of [
      '*',
      `http:///shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions/${fixtureSessionId}/submissions`,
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

test('submission routes return credential-safe 500 responses on unexpected database failures', async () => {
  const secretToken = 'super-secret-submission-token'
  const secretHeader = 'super-secret-header-value'
  const secretMessage = 'simulated submission failure with hidden internals'
  const secretBodyMarker = 'SecretName56'
  const failingCreatePool = {
    connect: async () => {
      throw new Error(secretMessage)
    },
  } as unknown as Pool
  await withService(
    async ({ url, errors, infos }) => {
      const response = await postSubmissionRequest(url, submissionBody({ name: secretBodyMarker }), {
        headers: {
          ...jsonHeaders,
          authorization: `Bearer ${secretToken}`,
          'x-secret': secretHeader,
        },
      })
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(response.text, '{"error":"internal_error"}')
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      assert.equal(errors[0].includes(secretMessage), false)
      for (const secret of [secretToken, secretHeader, secretBodyMarker]) {
        assert.equal(errors[0].includes(secret), false)
        assert.equal(response.text.includes(secret), false)
      }
      assert.deepEqual(infos, [])
    },
    { pool: failingCreatePool },
  )

  let released = 0
  const failingClientPool = {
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
    async ({ url, errors }) => {
      const response = await postSubmissionRequest(url, submissionBody(), {
        headers: {
          ...jsonHeaders,
          authorization: `Bearer ${secretToken}`,
          'x-secret': secretHeader,
        },
      })
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      assert.equal(errors[0].includes(secretMessage), false)
      for (const secret of [secretToken, secretHeader]) {
        assert.equal(errors[0].includes(secret), false)
        assert.equal(response.text.includes(secret), false)
      }
    },
    { pool: failingClientPool },
  )
  assert.equal(released, 1)

  const failingReadPool = {
    query: async () => {
      throw new Error(secretMessage)
    },
  } as unknown as Pool
  await withService(
    async ({ url, errors }) => {
      const response = await readSubmissionRequest(url, fixtureSessionId, fixtureSubmissionId, {
        headers: { authorization: `Bearer ${secretToken}`, 'x-secret': secretHeader },
      })
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(response.text, '{"error":"internal_error"}')
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      assert.equal(errors[0].includes(secretMessage), false)
      for (const secret of [secretToken, secretHeader]) {
        assert.equal(errors[0].includes(secret), false)
        assert.equal(response.text.includes(secret), false)
      }
    },
    { pool: failingReadPool },
  )
})

test('submission routes never log headers, tokens or bodies for ordinary pre-database errors', async () => {
  const secretToken = 'SYNTH_SUBMISSION_SECRET_TOKEN'
  const secretBodyName = 'ALPINE'
  await withService(async ({ url, errors, infos }) => {
    for (const response of [
      await postSubmissionRequest(url, submissionBody({ name: secretBodyName }), {
        headers: { ...jsonHeaders, authorization: `Bearer ${secretToken}` },
      }),
      await postSubmissionRequest(url, submissionBody({ targetLayerId: '' }), {
        headers: { ...jsonHeaders, authorization: `Bearer ${secretToken}` },
      }),
      await readSubmissionRequest(url, fixtureSessionId, fixtureSubmissionId, {
        headers: { authorization: `Bearer ${secretToken}` },
      }),
    ]) {
      assert.equal(response.text.includes(secretToken), false)
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})
