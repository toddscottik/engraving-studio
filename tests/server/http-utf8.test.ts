import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pool } from 'pg'
import type { MerchantAuth } from '../../server/auth.ts'
import { createService, type ServiceDependencies } from '../../server/http.ts'
import { TOKEN_A, merchantAuth, reviewPath, sendHttp, type HttpResponse } from './review-fixtures.ts'
import { publicationPath } from './revision-fixtures.ts'
import { shopperSessionsPath } from './session-fixtures.ts'
import { fixtureRevisionId, fixtureSessionId, submissionCreatePath } from './submission-fixtures.ts'

const secretToken = 'SYNTH_UTF8_SECRET_TOKEN'
const secretHeader = 'super-secret-utf8-header'

async function withService(
  run: (context: { url: string; errors: string[]; infos: string[] }) => Promise<void>,
  options: { pool?: Pool; merchantAuth?: MerchantAuth } = {},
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

function assertJsonError(response: HttpResponse, status: number, error: string): void {
  assertJsonResponse(response, status)
  assert.deepEqual(response.body, { error })
}

const malformedBodies: Array<{ label: string; bytes: Buffer }> = [
  {
    label: 'stray ff fe bytes',
    bytes: Buffer.concat([Buffer.from('{"name":"Caf'), Buffer.from([0xff, 0xfe]), Buffer.from(' 56"}')]),
  },
  {
    label: 'truncated three-byte sequence',
    bytes: Buffer.concat([Buffer.from('{"name":"Caf'), Buffer.from([0xef, 0xbf]), Buffer.from(' 56"}')]),
  },
  {
    label: 'overlong slash',
    bytes: Buffer.concat([Buffer.from('{"name":"'), Buffer.from([0xc0, 0xaf]), Buffer.from('"}')]),
  },
  {
    label: 'UTF-8 encoded surrogate',
    bytes: Buffer.concat([Buffer.from('{"name":"'), Buffer.from([0xed, 0xa0, 0x80]), Buffer.from('"}')]),
  },
  {
    label: 'code point beyond U+10FFFF',
    bytes: Buffer.concat([
      Buffer.from('{"name":"'),
      Buffer.from([0xf4, 0x90, 0x80, 0x80]),
      Buffer.from('"}'),
    ]),
  },
]

function replacementNameBody(): Buffer {
  return Buffer.concat([
    Buffer.from(
      `{"sessionId":"${fixtureSessionId}","revisionId":"${fixtureRevisionId}","targetLayerId":"caption","name":"A`,
    ),
    Buffer.from([0xef, 0xbf, 0xbd]),
    Buffer.from(' 56","finishId":"satin","edits":[]}'),
  ])
}

test('R1-05 fatal UTF-8 decoding rejects malformed bytes as invalid_json on submission, review, publication and shopper-session creates', async () => {
  await withService(async ({ url, errors, infos }) => {
    const routes: Array<{ label: string; path: string; headers: Record<string, string> }> = [
      {
        label: 'submission create',
        path: submissionCreatePath(fixtureSessionId),
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${secretToken}`,
          'x-secret': secretHeader,
        },
      },
      {
        label: 'review create',
        path: reviewPath(),
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${TOKEN_A}`,
        },
      },
      {
        label: 'publication create',
        path: publicationPath(),
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${TOKEN_A}`,
        },
      },
      {
        label: 'shopper session create',
        path: shopperSessionsPath(),
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${secretToken}`,
        },
      },
    ]
    for (const route of routes) {
      for (const malformed of malformedBodies) {
        const response = await sendHttp(url, route.path, {
          method: 'POST',
          headers: route.headers,
          body: malformed.bytes,
        })
        assertJsonError(response, 400, 'invalid_json')
        assert.equal(response.text.includes('\uFFFD'), false, `${route.label}: ${malformed.label}`)
        for (const secret of [secretToken, secretHeader]) {
          assert.equal(response.text.includes(secret), false)
        }
      }

      for (const malformed of malformedBodies.slice(0, 2)) {
        const response = await sendHttp(url, route.path, {
          method: 'POST',
          headers: { ...route.headers, 'content-type': 'text/plain' },
          body: malformed.bytes,
        })
        assertJsonError(response, 415, 'unsupported_media_type')
      }
    }

    // A valid JSON encoding of U+FFFD is not malformed UTF-8 and reaches the
    // strict schema (503 without a pool), while malformed bytes that look like
    // a name are rejected rather than silently replaced with U+FFFD.
    const validReplacement = await sendHttp(url, submissionCreatePath(fixtureSessionId), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${secretToken}`,
        'x-secret': secretHeader,
      },
      body: replacementNameBody(),
    })
    assertJsonError(validReplacement, 503, 'service_unavailable')

    const malformedName = Buffer.concat([
      Buffer.from(
        `{"sessionId":"${fixtureSessionId}","revisionId":"${fixtureRevisionId}","targetLayerId":"caption","name":"Caf`,
      ),
      Buffer.from([0xff, 0xfe]),
      Buffer.from(' 56","finishId":"satin","edits":[]}'),
    ])
    const malformedNameResponse = await sendHttp(url, submissionCreatePath(fixtureSessionId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: malformedName,
    })
    assertJsonError(malformedNameResponse, 400, 'invalid_json')
    assert.equal(malformedNameResponse.text.includes('\uFFFD'), false)

    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('R1-05 shopper-session create preserves empty/whitespace acceptance before content type and fatal UTF-8 decode', async () => {
  await withService(async ({ url, errors, infos }) => {
    const acceptedBodies: Array<{ label: string; body: Buffer; headers?: Record<string, string> }> = [
      { label: 'empty body without content type', body: Buffer.alloc(0) },
      { label: 'whitespace body without content type', body: Buffer.from('  \n\t ') },
      {
        label: 'whitespace body with text/plain',
        body: Buffer.from('   '),
        headers: { 'content-type': 'text/plain' },
      },
      {
        label: 'empty JSON object',
        body: Buffer.from('{}'),
        headers: { 'content-type': 'application/json' },
      },
    ]
    for (const testCase of acceptedBodies) {
      const response = await sendHttp(url, shopperSessionsPath(), {
        method: 'POST',
        ...(testCase.headers === undefined ? {} : { headers: testCase.headers }),
        body: testCase.body,
      })
      assertJsonError(response, 503, 'service_unavailable')
    }

    const malformed = malformedBodies[0].bytes
    const wrongType = await sendHttp(url, shopperSessionsPath(), {
      method: 'POST',
      headers: { 'content-type': 'text/plain', authorization: `Bearer ${secretToken}` },
      body: malformed,
    })
    assertJsonError(wrongType, 415, 'unsupported_media_type')

    const noType = await sendHttp(url, shopperSessionsPath(), {
      method: 'POST',
      body: malformed,
    })
    assertJsonError(noType, 415, 'unsupported_media_type')

    const jsonMalformed = await sendHttp(url, shopperSessionsPath(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${secretToken}` },
      body: malformed,
    })
    assertJsonError(jsonMalformed, 400, 'invalid_json')

    const validJsonNoType = await sendHttp(url, shopperSessionsPath(), {
      method: 'POST',
      body: Buffer.from('{}'),
    })
    assertJsonError(validJsonNoType, 415, 'unsupported_media_type')

    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('R1-05 review and publication routes check auth and content type before fatal UTF-8 decode', async () => {
  await withService(async ({ url, errors, infos }) => {
    const malformed = malformedBodies[0].bytes
    for (const path of [reviewPath(), publicationPath()]) {
      const noAuth = await sendHttp(url, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: malformed,
      })
      assertJsonError(noAuth, 401, 'unauthorized')
      assert.equal(noAuth.headers['www-authenticate'], 'Bearer')

      const wrongType = await sendHttp(url, path, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN_A}`, 'content-type': 'text/plain' },
        body: malformed,
      })
      assertJsonError(wrongType, 415, 'unsupported_media_type')

      const missingType = await sendHttp(url, path, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN_A}` },
        body: malformed,
      })
      assertJsonError(missingType, 415, 'unsupported_media_type')
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})
