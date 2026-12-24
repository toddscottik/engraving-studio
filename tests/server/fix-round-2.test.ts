import assert from 'node:assert/strict'
import { createConnection } from 'node:net'
import { test } from 'node:test'
import { createService, type ServiceDependencies } from '../../server/http.ts'
import {
  mediaTypesFromAssets,
  prepareVariantPublication,
  prepareVariantReview,
} from '../../server/publication.ts'
import {
  SHOP_A,
  TOKEN_A,
  VARIANT_ID,
  authHeaders,
  merchantAuth,
  reviewRequestBody,
  testAsset,
} from './review-fixtures.ts'
import { bundledFonts, publicationRequestBody, revisionPath, variantA } from './revision-fixtures.ts'
import { shopperSessionPath, shopperSessionsPath } from './session-fixtures.ts'
import { assetsDigest } from './helpers.ts'

const revisionId = '11111111-2222-4333-8444-555555555555'
const sessionId = '22222222-3333-4444-8555-666666666666'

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
    fonts: await bundledFonts(),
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

function absoluteTarget(port: number, path: string): string {
  return `http://127.0.0.1:${port}${path}`
}

test('R2-01 media types are per-reference metadata in request preparation', async () => {
  const fonts = await bundledFonts()
  const variant = variantA()
  const sharedBytes = Buffer.from('same bytes under two names and media types')
  const first = testAsset('attachments/first.bin', 'application/octet-stream', sharedBytes)
  const second = testAsset('attachments/second.txt', 'text/plain', sharedBytes)
  const prepared = await prepareVariantReview(reviewRequestBody({ variant, assets: [first, second] }), {
    fonts,
  })
  assert.equal(prepared.assets[0].sha256, prepared.assets[1].sha256)
  assert.deepEqual(
    prepared.assets.slice(0, 2).map((asset) => [asset.name, asset.mediaType]),
    [
      ['attachments/first.bin', 'application/octet-stream'],
      ['attachments/second.txt', 'text/plain'],
    ],
  )
  const bundledNames = Object.keys(prepared.manifest).filter((name) => name.startsWith('fonts/bundled/'))
  assert.equal(bundledNames.length, 6)
  assert.deepEqual(mediaTypesFromAssets(prepared.assets), {
    'attachments/first.bin': 'application/octet-stream',
    'attachments/second.txt': 'text/plain',
    ...Object.fromEntries(bundledNames.map((name) => [name, 'font/woff'])),
  })
  assert.equal(prepared.assetsSha256, assetsDigest(prepared.manifest))
  const publication = await prepareVariantPublication(publicationRequestBody(variant, [first, second]), {
    fonts,
  })
  assert.deepEqual(publication.assets, prepared.assets)
  assert.deepEqual(publication.manifest, prepared.manifest)
  assert.equal(
    publication.assets.some((asset) => asset.mediaType === 'text/plain'),
    true,
  )
  assert.equal(
    publication.assets.some((asset) => asset.mediaType === 'application/octet-stream'),
    true,
  )
})

test('R2-02 origin-form and absolute-form request targets reach identical route validation', async () => {
  const reviewBody = JSON.stringify(reviewRequestBody({ variant: variantA(), assets: [] }))
  const publicationBody = JSON.stringify(publicationRequestBody(variantA(), []))
  const cases: Array<{
    name: string
    method: string
    path: string
    headers?: Record<string, string>
    body?: string
    status: number
    error: string
    wwwAuthenticate?: string
  }> = [
    {
      name: 'review valid body no pool',
      method: 'POST',
      path: `/shops/${SHOP_A}/variants/${VARIANT_ID}/reviews?probe=1`,
      headers: authHeaders(TOKEN_A),
      body: reviewBody,
      status: 503,
      error: 'service_unavailable',
    },
    {
      name: 'publication valid body no pool',
      method: 'POST',
      path: `/shops/${SHOP_A}/variants/${VARIANT_ID}/publications?probe=1`,
      headers: authHeaders(TOKEN_A),
      body: publicationBody,
      status: 503,
      error: 'service_unavailable',
    },
    {
      name: 'revision valid uuid no pool',
      method: 'GET',
      path: revisionPath(revisionId),
      headers: { authorization: `Bearer ${TOKEN_A}` },
      status: 503,
      error: 'service_unavailable',
    },
    {
      name: 'shopper session open no pool',
      method: 'POST',
      path: shopperSessionsPath(),
      status: 503,
      error: 'service_unavailable',
    },
    {
      name: 'shopper session read no pool',
      method: 'GET',
      path: shopperSessionPath(sessionId),
      status: 503,
      error: 'service_unavailable',
    },
    {
      name: 'review missing auth',
      method: 'POST',
      path: `/shops/${SHOP_A}/variants/${VARIANT_ID}/reviews`,
      headers: { 'content-type': 'application/json' },
      body: reviewBody,
      status: 401,
      error: 'unauthorized',
      wwwAuthenticate: 'Bearer',
    },
    {
      name: 'publication missing auth',
      method: 'POST',
      path: `/shops/${SHOP_A}/variants/${VARIANT_ID}/publications`,
      headers: { 'content-type': 'application/json' },
      body: publicationBody,
      status: 401,
      error: 'unauthorized',
      wwwAuthenticate: 'Bearer',
    },
    {
      name: 'revision missing auth',
      method: 'GET',
      path: revisionPath(revisionId),
      status: 401,
      error: 'unauthorized',
      wwwAuthenticate: 'Bearer',
    },
    {
      name: 'review wrong content type',
      method: 'POST',
      path: `/shops/${SHOP_A}/variants/${VARIANT_ID}/reviews`,
      headers: { authorization: `Bearer ${TOKEN_A}`, 'content-type': 'text/plain' },
      body: '{}',
      status: 415,
      error: 'unsupported_media_type',
    },
    {
      name: 'shopper session invalid uuid',
      method: 'GET',
      path: shopperSessionPath('not-a-uuid'),
      status: 400,
      error: 'bad_request',
    },
  ]
  await withRawService(async ({ port, errors }) => {
    for (const testCase of cases) {
      const origin = await rawSocketRequest(port, testCase.path, {
        method: testCase.method,
        headers: testCase.headers,
        body: testCase.body,
      })
      const absolute = await rawSocketRequest(port, absoluteTarget(port, testCase.path), {
        method: testCase.method,
        headers: testCase.headers,
        body: testCase.body,
      })
      for (const response of [origin, absolute]) {
        assert.equal(response.status, testCase.status, `${testCase.name}: ${response.body}`)
        assert.equal(response.headers['content-type'], 'application/json; charset=utf-8', testCase.name)
        assert.equal(response.headers['cache-control'], 'no-store', testCase.name)
        assert.deepEqual(response.json, { error: testCase.error }, testCase.name)
        if (testCase.wwwAuthenticate) {
          assert.equal(response.headers['www-authenticate'], testCase.wwwAuthenticate, testCase.name)
        }
      }
      assert.equal(absolute.status, origin.status, testCase.name)
      assert.deepEqual(absolute.json, origin.json, testCase.name)
      assert.equal(absolute.body, origin.body, testCase.name)
    }
    assert.deepEqual(errors, [])
  })
})

test('R2-02 origin and absolute forms reject dot-only segments and keep extra segments as 404', async () => {
  const routes: Array<{
    suffix: string
    method: string
    headers: Record<string, string>
    body: string
  }> = [
    { suffix: 'reviews', method: 'POST', headers: authHeaders(TOKEN_A), body: '{}' },
    { suffix: 'publications', method: 'POST', headers: authHeaders(TOKEN_A), body: '{}' },
    {
      suffix: `revisions/${revisionId}`,
      method: 'GET',
      headers: { authorization: `Bearer ${TOKEN_A}` },
      body: '',
    },
    { suffix: 'shopper-sessions', method: 'POST', headers: {}, body: '' },
    {
      suffix: `shopper-sessions/${sessionId}`,
      method: 'GET',
      headers: {},
      body: '',
    },
  ]
  await withRawService(async ({ port }) => {
    for (const route of routes) {
      for (const segment of ['%2E', '%2E%2E', '%2e%2e%2e', '.', '..']) {
        const shopPath = `/shops/${segment}/variants/${VARIANT_ID}/${route.suffix}`
        const variantPath = `/shops/${SHOP_A}/variants/${segment}/${route.suffix}`
        for (const path of [shopPath, variantPath]) {
          for (const target of [path, absoluteTarget(port, path)]) {
            const response = await rawSocketRequest(port, target, {
              method: route.method,
              headers: route.headers,
              body: route.body,
            })
            assert.equal(response.status, 400, `${route.suffix} ${target}: ${response.body}`)
            assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
            assert.equal(response.headers['cache-control'], 'no-store')
            assert.deepEqual(response.json, { error: 'bad_request' }, target)
          }
        }
      }
    }

    for (const path of [
      `/shops/${SHOP_A}/extra/../variants/${VARIANT_ID}/reviews`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/extra/../reviews`,
    ]) {
      for (const target of [path, absoluteTarget(port, path)]) {
        const response = await rawSocketRequest(port, target, {
          method: 'POST',
          headers: authHeaders(TOKEN_A),
          body: '{}',
        })
        assert.equal(response.status, 404, target)
        assert.deepEqual(response.json, { error: 'not_found' }, target)
      }
    }
  })
})

test('R2-02 malformed absolute, asterisk and other request targets return bad_request', async () => {
  await withRawService(async ({ port }) => {
    const appMalformedTargets: Array<{ target: string; method: string }> = [
      { target: '*', method: 'OPTIONS' },
      {
        target: `http:///shops/${SHOP_A}/variants/${VARIANT_ID}/reviews`,
        method: 'GET',
      },
      { target: 'http://', method: 'GET' },
      { target: 'http://?query', method: 'GET' },
    ]
    for (const testCase of appMalformedTargets) {
      const response = await rawSocketRequest(port, testCase.target, {
        method: testCase.method,
      })
      assert.equal(response.status, 400, `${testCase.target}: ${response.body}`)
      assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
      assert.equal(response.headers['cache-control'], 'no-store')
      assert.deepEqual(response.json, { error: 'bad_request' }, testCase.target)
    }

    // These malformed request lines are rejected as HTTP 400 by Node's parser
    // before the application request handler runs.
    const parserRejectedTargets = [
      `http:/shops/${SHOP_A}/variants/${VARIANT_ID}/reviews`,
      `://127.0.0.1:${port}/shops/${SHOP_A}/variants/${VARIANT_ID}/reviews`,
      `relative/shops/${SHOP_A}/variants/${VARIANT_ID}/reviews`,
    ]
    for (const target of parserRejectedTargets) {
      const response = await rawSocketRequest(port, target, { method: 'GET' })
      assert.equal(response.status, 400, target)
    }
  })
})
