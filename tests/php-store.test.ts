import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import {
  createEmbedDist,
  findPhp,
  listPhpFiles,
  MockService,
  shopFetch,
  startPhpServer,
} from './php-store-helpers.ts'

const runtime = findPhp()
const skip = 'reason' in runtime ? runtime.reason : false
const phpPath = 'path' in runtime ? runtime.path : ''

const sessionId = '11111111-2222-4333-8444-555555555555'
const submissionId = '33333333-4444-4555-8666-777777777777'

test('PHP example passes php -l on every source file', { skip }, () => {
  const files = listPhpFiles()
  assert.ok(files.length >= 7, `expected all PHP example files, got ${files.join(', ')}`)
  assert.ok(
    files.some((file) => /src[\\/]order\.php$/.test(file)),
    `expected src/order.php in ${files.join(', ')}`,
  )
  for (const file of files) {
    const result = spawnSync(phpPath, ['-l', file], { encoding: 'utf8', windowsHide: true })
    assert.equal(result.status, 0, `${file}\n${result.stdout}\n${result.stderr}`)
    assert.match(result.stdout, /No syntax errors detected/)
  }
})

async function withStore(
  run: (context: {
    shopUrl: string
    mock: MockService
    dist: ReturnType<typeof createEmbedDist>
  }) => Promise<void>,
): Promise<void> {
  const mock = new MockService()
  const dist = createEmbedDist()
  await mock.start()
  let server: Awaited<ReturnType<typeof startPhpServer>> | undefined
  try {
    server = await startPhpServer({
      php: phpPath,
      serviceUrl: mock.url,
      embedDistDir: dist.dir,
    })
    await run({ shopUrl: server.url, mock, dist })
  } finally {
    await server?.stop()
    await mock.stop()
    dist.cleanup()
  }
}

function jsonReply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    body: JSON.stringify(body),
  }
}

test(
  'PHP storefront serves static embed/assets and proxies only the anonymous allowlisted routes',
  { skip },
  async () => {
    await withStore(async ({ shopUrl, mock, dist }) => {
      // Static file serving and method handling.
      const embed = await shopFetch(shopUrl, '/embed.html')
      assert.equal(embed.status, 200)
      assert.equal(embed.text, dist.embedHtml)
      assert.equal(embed.headers.get('content-type'), 'text/html; charset=UTF-8')
      assert.equal(embed.headers.get('cache-control'), 'no-store')
      const embedPost = await shopFetch(shopUrl, '/embed.html', { method: 'POST' })
      assert.equal(embedPost.status, 405)
      assert.equal(embedPost.headers.get('allow'), 'GET')

      const script = await shopFetch(shopUrl, '/assets/app-123.js')
      assert.equal(script.status, 200)
      assert.equal(script.text, dist.scriptBody)
      assert.equal(script.headers.get('content-type'), 'text/javascript; charset=utf-8')
      assert.equal(script.headers.get('cache-control'), 'public, max-age=31536000, immutable')
      assert.equal(
        (await shopFetch(shopUrl, '/assets/app-123.css')).headers.get('content-type'),
        'text/css; charset=utf-8',
      )
      assert.equal(
        (await shopFetch(shopUrl, '/assets/font-123.woff')).headers.get('content-type'),
        'font/woff',
      )
      for (const path of [
        '/assets/missing.js',
        '/assets/..%2fembed.html',
        '/assets/sub/app-123.js',
        '/assets/.hidden.js',
      ]) {
        assert.equal((await shopFetch(shopUrl, path)).status, 404, path)
      }
      assert.equal(
        (await shopFetch(shopUrl, '/store.css')).headers.get('content-type'),
        'text/css; charset=utf-8',
      )
      const storeCss = await shopFetch(shopUrl, '/store.css')
      assert.match(
        storeCss.text,
        /\.embed-frame\[hidden\][\s\S]*?#engraving-embed\[hidden\][\s\S]*?\.embed-message\[hidden\][\s\S]*?display:\s*none/,
      )
      assert.equal(
        (await shopFetch(shopUrl, '/store.js')).headers.get('content-type'),
        'text/javascript; charset=utf-8',
      )
      const rootPost = await shopFetch(shopUrl, '/', { method: 'POST' })
      assert.equal(rootPost.status, 405)
      assert.equal(rootPost.headers.get('allow'), 'GET')
      assert.equal((await shopFetch(shopUrl, '/missing-page')).status, 404)

      const upstreamBase = `/shops/workshop-a/variants/ring-56t`
      const proxySessionCreate = `/api/engraving${upstreamBase}/shopper-sessions`
      const proxySessionRead = `${proxySessionCreate}/${sessionId.toUpperCase()}`
      const proxySubmissionCreate = `${proxySessionCreate}/${sessionId}/submissions`
      const proxySubmissionRead = `${proxySubmissionCreate}/${submissionId.toUpperCase()}`

      // Session create forwards { shopId, variantId } only, strips browser
      // credentials/headers, sends JSON and preserves upstream status/type.
      mock.respond = () =>
        jsonReply(
          201,
          { sessionId, shopId: 'workshop-a', variantId: 'ring-56t' },
          { 'cache-control': 'public, max-age=99' },
        )
      mock.clear()
      const created = await shopFetch(shopUrl, proxySessionCreate, {
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          authorization: 'Bearer browser-secret',
          cookie: 'PHPSESSID=shopper-secret; theme=dark',
          origin: 'http://127.0.0.1:9999',
          referer: 'http://127.0.0.1:9999/page',
          'x-forwarded-for': '203.0.113.5',
          'x-custom': 'should-not-forward',
          'user-agent': 'BrowserAgent/1.0',
        },
        body: '{}',
      })
      assert.equal(created.status, 201)
      assert.equal(created.headers.get('content-type'), 'application/json; charset=utf-8')
      assert.equal(created.headers.get('cache-control'), 'no-store')
      assert.equal(created.headers.get('access-control-allow-origin'), null)
      assert.deepEqual(created.body, { sessionId, shopId: 'workshop-a', variantId: 'ring-56t' })
      assert.equal(mock.requests.length, 1)
      const forwarded = mock.lastRequest()
      assert.equal(forwarded.method, 'POST')
      assert.equal(forwarded.url, `${upstreamBase}/shopper-sessions`)
      assert.equal(forwarded.body, '{}')
      assert.equal(forwarded.headers.accept, 'application/json')
      assert.equal(forwarded.headers['content-type'], 'application/json')
      assert.equal(forwarded.headers.authorization, undefined)
      assert.equal(forwarded.headers.cookie, undefined)
      assert.equal(forwarded.headers.origin, undefined)
      assert.equal(forwarded.headers.referer, undefined)
      assert.equal(forwarded.headers['x-forwarded-for'], undefined)
      assert.equal(forwarded.headers['x-custom'], undefined)
      assert.notEqual(forwarded.headers['user-agent'], 'BrowserAgent/1.0')
      assert.equal(JSON.stringify(forwarded.headers).includes('secret'), false)

      // Session read lowercases the UUID and sends no Content-Type for GET.
      mock.respond = () => jsonReply(200, { sessionId, content: {} })
      mock.clear()
      const readSession = await shopFetch(shopUrl, `${proxySessionRead}?ignored=1`, {
        headers: { authorization: 'Bearer another', cookie: 'secret=1' },
      })
      assert.equal(readSession.status, 200)
      const readForwarded = mock.lastRequest()
      assert.equal(readForwarded.method, 'GET')
      assert.equal(readForwarded.url, `${upstreamBase}/shopper-sessions/${sessionId}`)
      assert.equal(readForwarded.headers.accept, 'application/json')
      assert.equal(readForwarded.headers['content-type'], undefined)
      assert.equal(readForwarded.headers.authorization, undefined)
      assert.equal(readForwarded.headers.cookie, undefined)

      // Submission create forwards JSON as application/json and binary/non-JSON
      // uploads as application/octet-stream without turning them into JSON.
      mock.respond = () => jsonReply(200, { submissionId })
      mock.clear()
      const submissionCreate = await shopFetch(shopUrl, proxySubmissionCreate, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer hidden' },
        body: '{"name":"ALPINE"}',
      })
      assert.equal(submissionCreate.status, 200)
      assert.equal(mock.lastRequest().url, `${upstreamBase}/shopper-sessions/${sessionId}/submissions`)
      assert.equal(mock.lastRequest().body, '{"name":"ALPINE"}')
      assert.equal(mock.lastRequest().headers['content-type'], 'application/json')
      assert.equal(mock.lastRequest().headers.authorization, undefined)
      mock.clear()
      const nonJson = await shopFetch(shopUrl, proxySubmissionCreate, {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'raw-upload',
      })
      assert.equal(nonJson.status, 200)
      assert.equal(mock.lastRequest().body, 'raw-upload')
      assert.equal(mock.lastRequest().headers['content-type'], 'application/octet-stream')

      mock.respond = () => jsonReply(200, { submissionId })
      mock.clear()
      const submissionRead = await shopFetch(shopUrl, proxySubmissionRead)
      assert.equal(submissionRead.status, 200)
      assert.equal(
        mock.lastRequest().url,
        `${upstreamBase}/shopper-sessions/${sessionId}/submissions/${submissionId}`,
      )

      // Configured shop/variant scope is enforced on all four routes before any
      // upstream call; foreign scopes are indistinguishable from unknown routes.
      mock.clear()
      const suffixRoutes = [
        '',
        `/${sessionId}`,
        `/${sessionId}/submissions`,
        `/${sessionId}/submissions/${submissionId}`,
      ]
      for (const scope of [
        { shopId: 'workshop-b', variantId: 'ring-56t', name: 'foreign shop' },
        { shopId: 'workshop-a', variantId: 'ring-50t', name: 'foreign variant' },
      ]) {
        for (const suffix of suffixRoutes) {
          const path = `/api/engraving/shops/${scope.shopId}/variants/${scope.variantId}/shopper-sessions${suffix}`
          for (const method of ['GET', 'POST']) {
            const response = await shopFetch(shopUrl, path, { method })
            assert.equal(response.status, 404, `${method} ${path}`)
            assert.deepEqual(response.body, { error: 'not_found' }, `${scope.name} ${method} ${suffix}`)
            assert.equal(response.headers.get('access-control-allow-origin'), null)
          }
        }
      }
      assert.equal(mock.requests.length, 0, 'foreign-scope proxy requests must not reach upstream')

      // Wrong methods return 405 + Allow and never reach the upstream service.
      mock.clear()
      const methodCases: Array<[string, string, string]> = [
        [proxySessionCreate, 'GET', 'POST'],
        [proxySessionCreate, 'OPTIONS', 'POST'],
        [proxySessionRead, 'POST', 'GET'],
        [proxySubmissionCreate, 'GET', 'POST'],
        [proxySubmissionRead, 'POST', 'GET'],
      ]
      for (const [path, method, allow] of methodCases) {
        const response = await shopFetch(shopUrl, path, { method })
        assert.equal(response.status, 405, `${method} ${path}`)
        assert.equal(response.headers.get('allow'), allow, `${method} ${path}`)
        assert.equal(response.headers.get('access-control-allow-origin'), null)
      }
      assert.equal(mock.requests.length, 0)

      // Path validation/traversal and unknown routes are rejected locally.
      const rejectedRoutes: Array<[string, string, number]> = [
        ['/api/engraving', 'GET', 404],
        ['/api/engraving/', 'GET', 404],
        [`/api/engraving${upstreamBase}/unknown`, 'GET', 404],
        [`${proxySessionCreate}/${sessionId}/extra`, 'GET', 404],
        [`${proxySubmissionRead}/extra`, 'GET', 404],
        [`/api/engraving/shops//variants/ring-56t/shopper-sessions`, 'POST', 404],
        [`/api/engraving/shops/workshop-a/variants//shopper-sessions`, 'POST', 404],
        [`/api/engraving/shops/workshop-a/variants/ring-56t/sessions`, 'POST', 404],
        [`/api/engraving/shops/workshop-a/variants/ring-56t/shopper-sessions/not-a-uuid`, 'GET', 400],
        [
          `/api/engraving/shops/workshop-a/variants/ring-56t/shopper-sessions/${sessionId}/submissions/not-a-uuid`,
          'GET',
          400,
        ],
        [`/api/engraving/shops/bad%2Fshop/variants/ring-56t/shopper-sessions`, 'POST', 400],
        [`/api/engraving/shops/bad%20shop/variants/ring-56t/shopper-sessions`, 'POST', 400],
        [`/api/engraving/shops/..%2e/variants/ring-56t/shopper-sessions`, 'POST', 400],
        [`/api/engraving/shops/workshop-a/variants/bad%00variant/shopper-sessions`, 'POST', 400],
        [`/api/engraving/shops/workshop-a/variants/ring-56t/shopper-sessions/..%2f`, 'GET', 400],
      ]
      for (const [path, method, status] of rejectedRoutes) {
        const response = await shopFetch(shopUrl, path, { method })
        assert.equal(response.status, status, `${method} ${path}`)
        assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8', path)
        assert.ok(response.body && typeof response.body === 'object', path)
        assert.equal(response.headers.get('access-control-allow-origin'), null)
      }
      assert.equal(mock.requests.length, 0)

      // Oversized proxy request bodies are rejected before forwarding.
      const tooLarge = await shopFetch(shopUrl, proxySubmissionCreate, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'x'.repeat(2 * 1024 * 1024 + 1),
      })
      assert.equal(tooLarge.status, 413)
      assert.deepEqual(tooLarge.body, { error: 'payload_too_large' })
      assert.equal(mock.requests.length, 0)

      // Upstream connection failures and oversized responses become 502 JSON.
      mock.respond = () => ({ destroy: true })
      const failed = await shopFetch(shopUrl, proxySessionRead)
      assert.equal(failed.status, 502)
      assert.deepEqual(failed.body, { error: 'service_unavailable' })
      assert.equal(failed.headers.get('cache-control'), 'no-store')
      assert.equal(failed.headers.get('access-control-allow-origin'), null)

      mock.respond = () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: Buffer.alloc(32 * 1024 * 1024 + 16, 65),
      })
      const oversized = await shopFetch(shopUrl, proxySubmissionRead)
      assert.equal(oversized.status, 502)
      assert.deepEqual(oversized.body, { error: 'service_unavailable' })

      // Upstream non-JSON error responses keep status/body/content type.
      mock.respond = () => ({
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
        body: 'upstream not found',
      })
      const upstream404 = await shopFetch(shopUrl, proxySessionRead)
      assert.equal(upstream404.status, 404)
      assert.equal(upstream404.headers.get('content-type'), 'text/plain; charset=utf-8')
      assert.equal(upstream404.text, 'upstream not found')
    })
  },
)
