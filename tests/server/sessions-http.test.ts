import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pool } from 'pg'
import type { MerchantAuth } from '../../server/auth.ts'
import { createService, type ServiceDependencies } from '../../server/http.ts'
import { maxRequestBodyBytes } from '../../server/publication.ts'
import { OTHER_VARIANT_ID, SHOP_A, TOKEN_A, VARIANT_ID, type HttpResponse } from './review-fixtures.ts'
import {
  openShopperSessionRequest,
  readShopperSessionRequest,
  shopperSessionPath,
  shopperSessionsPath,
  type OpenShopperSessionRequestOptions,
} from './session-fixtures.ts'

const sessionId = '11111111-2222-4333-8444-555555555555'

type ServiceOptions = {
  pool?: Pool
  merchantAuth?: MerchantAuth
}

async function withService(
  run: (context: { url: string; errors: string[] }) => Promise<void>,
  options: ServiceOptions = {},
): Promise<void> {
  const errors: string[] = []
  const dependencies: ServiceDependencies = {
    checkDatabase: async () => {},
    merchantAuth: options.merchantAuth ?? new Map(),
    logger: {
      info: () => {},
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
    await run({ url, errors })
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

test('anonymous shopper session open rejects wrong methods and paths, and ignores Authorization', async () => {
  await withService(async ({ url }) => {
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
      const response = await openShopperSessionRequest(url, { method })
      assertJsonError(response, 405, { error: 'method_not_allowed' })
      assert.equal(response.headers.allow, 'POST')
    }

    for (const path of [
      `/shops//variants/${VARIANT_ID}/shopper-sessions`,
      `/shops/${SHOP_A}/variants//shopper-sessions`,
      `/shops/${SHOP_A}/variants/%E0%A4%A/shopper-sessions`,
      `/shops/%E0%A4%A/variants/${VARIANT_ID}/shopper-sessions`,
    ]) {
      const response = await openShopperSessionRequest(url, { path })
      assertJsonError(response, 400, { error: 'bad_request' })
    }

    const unrelated = await openShopperSessionRequest(url, {
      path: `/shopper-sessions/${sessionId}`,
    })
    assertJsonError(unrelated, 404, { error: 'not_found' })

    const headerCases: Array<Record<string, string | string[]> | undefined> = [
      undefined,
      { authorization: `Bearer ${TOKEN_A}` },
      { authorization: 'Bearer unknown-shopper-token' },
      { authorization: [`Bearer ${TOKEN_A}`, 'Bearer another-token'] },
      { 'x-extra': 'ignored' },
    ]
    for (const headers of headerCases) {
      const response = await openShopperSessionRequest(url, {
        headers,
      })
      assertJsonError(response, 503, { error: 'service_unavailable' })
    }

    const encodedPath = await openShopperSessionRequest(url, {
      path: `/shops/workshop%2Da/variants/ring%2D56t/shopper-sessions`,
    })
    assertJsonError(encodedPath, 503, { error: 'service_unavailable' })
  })
})

test('anonymous shopper session open body accepts only empty or empty JSON object bodies', async () => {
  await withService(async ({ url }) => {
    const acceptedBodyCases: OpenShopperSessionRequestOptions[] = [
      {},
      { body: '   \n\t ' },
      { headers: { 'content-type': 'text/plain' } },
      { headers: { 'content-type': 'text/plain' }, body: '  ' },
      { headers: { 'content-type': 'application/json' }, body: '{}' },
      {
        headers: {
          'content-type': 'application/json; charset=utf-8',
          authorization: `Bearer ${TOKEN_A}`,
        },
        body: ' { } ',
      },
    ]
    for (const options of acceptedBodyCases) {
      const response = await openShopperSessionRequest(url, options)
      assertJsonError(response, 503, { error: 'service_unavailable' })
    }

    const rejectedContentTypeCases: OpenShopperSessionRequestOptions[] = [
      { body: '{}' },
      { headers: { 'content-type': 'text/plain' }, body: '{}' },
      { headers: { 'content-type': 'text/plain' }, body: 'not json' },
      { headers: { 'content-type': 'application/jsonx' }, body: '{}' },
      { headers: { 'content-type': 'text/json' }, body: '{}' },
    ]
    for (const options of rejectedContentTypeCases) {
      const response = await openShopperSessionRequest(url, options)
      assertJsonError(response, 415, { error: 'unsupported_media_type' })
    }

    for (const body of ['{', 'not json', '{}extra']) {
      const response = await openShopperSessionRequest(url, {
        headers: { 'content-type': 'application/json' },
        body,
      })
      assertJsonError(response, 400, { error: 'invalid_json' })
    }

    for (const body of [
      '[]',
      'null',
      '42',
      '"text"',
      'true',
      JSON.stringify({ revisionId: sessionId }),
      JSON.stringify({ shopId: SHOP_A }),
      JSON.stringify({ variantId: VARIANT_ID }),
      JSON.stringify({ extra: 1 }),
      JSON.stringify({ shopId: SHOP_A, revisionId: sessionId }),
      '{"__proto__":{}}',
    ]) {
      const response = await openShopperSessionRequest(url, {
        headers: { 'content-type': 'application/json' },
        body,
      })
      assertJsonResponse(response, 400)
      const payload = response.body as {
        error: string
        issues: { path?: unknown; message?: unknown }[]
      }
      assert.equal(payload.error, 'invalid_request')
      assert.deepEqual(Object.keys(payload).sort(), ['error', 'issues'])
      assert.ok(Array.isArray(payload.issues))
      assert.ok(payload.issues.length > 0)
      for (const issue of payload.issues) {
        assert.equal(typeof issue.path, 'string')
        assert.ok(typeof issue.message === 'string' && issue.message.length > 0)
      }
      assert.match(payload.issues[0].message as string, /does not accept request fields/i)
    }

    const declaredOversized = await openShopperSessionRequest(url, {
      declaredContentLength: maxRequestBodyBytes + 1,
    })
    assertJsonError(declaredOversized, 413, { error: 'payload_too_large' })

    const streamedChunks = [
      Buffer.alloc(16 * 1024 * 1024, 0x20),
      Buffer.alloc(maxRequestBodyBytes - 16 * 1024 * 1024 + 1, 0x20),
    ]
    const streamedOversized = await openShopperSessionRequest(url, {
      headers: { authorization: `Bearer ${TOKEN_A}` },
      chunks: streamedChunks,
    })
    assertJsonError(streamedOversized, 413, { error: 'payload_too_large' })
  })
})

test('anonymous shopper session read rejects wrong methods, paths and UUIDs, and ignores Authorization', async () => {
  await withService(async ({ url }) => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const response = await readShopperSessionRequest(url, sessionId, { method })
      assertJsonError(response, 405, { error: 'method_not_allowed' })
      assert.equal(response.headers.allow, 'GET')
    }

    for (const path of [
      `/shops//variants/${VARIANT_ID}/shopper-sessions/${sessionId}`,
      `/shops/${SHOP_A}/variants//shopper-sessions/${sessionId}`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions/`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions/%E0%A4%A`,
      `/shops/%E0%A4%A/variants/${VARIANT_ID}/shopper-sessions/${sessionId}`,
    ]) {
      const response = await readShopperSessionRequest(url, sessionId, { path })
      assertJsonError(response, 400, { error: 'bad_request' })
    }

    for (const badId of ['not-a-uuid', '1234', '00000000-0000-0000-0000-00000000000g']) {
      const response = await readShopperSessionRequest(url, badId)
      assertJsonError(response, 400, { error: 'bad_request' })
    }

    for (const headers of [
      undefined,
      { authorization: `Bearer ${TOKEN_A}` },
      { authorization: 'Bearer unknown-shopper-token' },
      { authorization: [`Bearer ${TOKEN_A}`, 'Bearer another-token'] },
    ]) {
      const response = await readShopperSessionRequest(url, sessionId, { headers })
      assertJsonError(response, 503, { error: 'service_unavailable' })
    }

    for (const path of [
      `/shopper-sessions/${sessionId}`,
      `/shops/${SHOP_A}/variants/${OTHER_VARIANT_ID}/shopper-sessions/${sessionId}/extra`,
    ]) {
      const response = await readShopperSessionRequest(url, sessionId, { path })
      assertJsonError(response, 404, { error: 'not_found' })
    }

    const encodedPath = `/shops/workshop%2Da/variants/ring%2D56t/shopper-sessions/${sessionId}`
    const encoded = await readShopperSessionRequest(url, sessionId, { path: encodedPath })
    assertJsonError(encoded, 503, { error: 'service_unavailable' })
    assert.equal(
      shopperSessionPath(sessionId),
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions/${sessionId}`,
    )
    assert.equal(shopperSessionsPath(), `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions`)
  })
})

test('shopper session routes return credential-safe 500 on unexpected database failures', async () => {
  const secretToken = 'super-secret-shopper-token'
  const secretHeader = 'super-secret-header-value'
  const failingOpenPool = {
    query: async () => {
      throw new Error('simulated shopper session open failure')
    },
  } as unknown as Pool
  await withService(
    async ({ url, errors }) => {
      const response = await openShopperSessionRequest(url, {
        headers: {
          authorization: `Bearer ${secretToken}`,
          'x-secret': secretHeader,
        },
      })
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(response.text, '{"error":"internal_error"}')
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      assert.equal(errors[0].includes('simulated shopper session open failure'), false)
      for (const secret of [secretToken, secretHeader]) {
        assert.equal(errors[0].includes(secret), false)
        assert.equal(response.text.includes(secret), false)
      }
    },
    { pool: failingOpenPool },
  )

  const failingReadPool = {
    query: async () => {
      throw new Error('simulated shopper session read failure')
    },
  } as unknown as Pool
  await withService(
    async ({ url, errors }) => {
      const response = await readShopperSessionRequest(url, sessionId, {
        headers: { authorization: `Bearer ${secretToken}`, 'x-secret': secretHeader },
      })
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(response.text, '{"error":"internal_error"}')
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      assert.equal(errors[0].includes('simulated shopper session read failure'), false)
      for (const secret of [secretToken, secretHeader]) {
        assert.equal(errors[0].includes(secret), false)
        assert.equal(response.text.includes(secret), false)
      }
    },
    { pool: failingReadPool },
  )
})
