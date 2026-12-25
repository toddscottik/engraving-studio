import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  CookieJar,
  createEmbedDist,
  findPhp,
  MockService,
  shopFetch,
  startPhpServer,
  type CookieJar as CookieJarType,
  type MockService as MockServiceType,
  type PhpServer,
  type RecordedRequest,
} from './php-store-helpers.ts'

const runtime = findPhp()
const skip = 'reason' in runtime ? runtime.reason : false
const phpPath = 'path' in runtime ? runtime.path : ''

const SHOP = 'workshop-a'
const SHOP_B = 'workshop-b'
const VARIANT = 'ring-56t'
const VARIANT_B = 'ring-50t'
const REVISION = '77777777-8888-4999-8aaa-bbbbbbbbbbbb'
const SESSION_A = '11111111-2222-4333-8444-555555555555'
const SESSION_B = '22222222-3333-4444-8555-666666666666'
const SESSION_C = '33333333-4444-4555-8666-777777777777'
const SESSION_D = '44444444-5555-4666-8777-888888888888'
const SUB_A = '55555555-6666-4777-8888-999999999999'
const SUB_B = '66666666-7777-4888-8999-aaaaaaaaaaaa'
const SUB_C = '77777777-8888-4999-8aaa-bbbbbbbbbbbb'
const SUB_D = '88888888-9999-4aaa-8bbb-cccccccccccc'
const TOKEN = 'SYNTH_PHP_ORDER_SECRET_TOKEN_56'
const TOKEN_B = 'SYNTH_PHP_ORDER_SECRET_TOKEN_B_57'
const TOKEN_C = 'SYNTH_PHP_ORDER_SECRET_TOKEN_C_58'
const CONFIRMED_AT = '2026-12-25T10:11:12.000Z'
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const sessionHandlerFixture = fileURLToPath(new URL('./fixtures/php-session-handler.php', import.meta.url))

type Json = Record<string, unknown>

function snapshot(
  sessionId = SESSION_A,
  submissionId = SUB_A,
  name = 'PASS 56',
  scope: { shopId?: string; variantId?: string } = {},
) {
  return {
    submissionId,
    shopId: scope.shopId ?? SHOP,
    variantId: scope.variantId ?? VARIANT,
    sessionId,
    revisionId: REVISION,
    targetLayerId: 'caption',
    name,
    finishId: 'satin',
    finish: { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
    createdAt: '2026-12-24T12:00:00.000Z',
    contentSha256: '0'.repeat(64),
    content: {},
    preview: {
      targetLayerId: 'caption',
      name,
      placement: {
        x: 1,
        y: -85,
        rotation: 0,
        size: 10,
        radius: 85,
        spacing: 0.4,
        curved: true,
        direction: 'up',
      },
      layers: [
        {
          layerId: 'caption',
          type: 'text',
          paths: ['M0 0L10 10Z'],
          bounds: { x: -5, y: -90, width: 10, height: 10 },
          baseline: { length: 5, descent: 2 },
          valid: true,
          error: '',
        },
      ],
    },
    fit: {
      valid: true,
      blockers: [],
      affectedLetters: [],
      layers: [
        {
          layerId: 'caption',
          type: 'text',
          valid: true,
          error: '',
          outsideCount: 0,
          bounds: { x: -5, y: -90, width: 10, height: 10 },
        },
      ],
      machine: { status: 'unknown', advisory: true, reviewRequired: false },
    },
  }
}

function submissionPath(shopId: string, variantId: string, sessionId: string, submissionId: string): string {
  return `/shops/${shopId}/variants/${variantId}/shopper-sessions/${sessionId}/submissions/${submissionId}`
}

function jsonReply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }
}

function sortLines(lines: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return [...lines].sort((left, right) => {
    const a = String(left.orderLineId)
    const b = String(right.orderLineId)
    return a < b ? -1 : a > b ? 1 : 0
  })
}

function confirmationFromRequest(
  request: RecordedRequest,
  options: {
    confirmedBy?: string
    confirmedAt?: string
    shopId?: string
    mutate?: (confirmation: Json) => void
  } = {},
): Json {
  const match = request.url.match(/^\/shops\/([^/]+)\/orders\/([^/]+)\/confirmation$/)
  assert.ok(match, `unexpected order URL ${request.url}`)
  const [, shopId, orderId] = match
  const body = JSON.parse(request.body) as { lines: Array<Record<string, unknown>> }
  const confirmation: Json = {
    shopId: options.shopId ?? shopId,
    orderId,
    confirmedBy: options.confirmedBy ?? 'operator-mia',
    confirmedAt: options.confirmedAt ?? CONFIRMED_AT,
    lines: sortLines(body.lines),
  }
  options.mutate?.(confirmation)
  return confirmation
}

type StoreContext = {
  shopUrl: string
  mock: MockServiceType
  sessionSaveDir: string
  servers: PhpServer[]
  startServer: (options?: {
    shopId?: string
    variantId?: string
    merchantToken?: string | null
    sessionSavePath?: string
    routerPath?: string
    env?: Record<string, string | undefined>
  }) => Promise<PhpServer>
}

async function withOrderStore(
  run: (context: StoreContext) => Promise<void>,
  initial: { merchantToken?: string | null } = { merchantToken: TOKEN },
): Promise<void> {
  const mock = new MockService()
  const dist = createEmbedDist()
  const sessionSaveDir = mkdtempSync(join(tmpdir(), 'engraving-php-order-'))
  await mock.start()
  const servers: PhpServer[] = []
  const startServer = async (
    options: {
      shopId?: string
      variantId?: string
      merchantToken?: string | null
      sessionSavePath?: string
      routerPath?: string
      env?: Record<string, string | undefined>
    } = {},
  ) => {
    const server = await startPhpServer({
      php: phpPath,
      serviceUrl: mock.url,
      embedDistDir: dist.dir,
      sessionSaveDir,
      ...options,
    })
    servers.push(server)
    return server
  }
  try {
    const server = await startServer(initial)
    await run({ shopUrl: server.url, mock, sessionSaveDir, servers, startServer })
  } finally {
    for (const server of servers) await server.stop()
    await mock.stop()
    dist.cleanup()
    rmSync(sessionSaveDir, { recursive: true, force: true })
  }
}

async function postCart(
  shopUrl: string,
  jar: CookieJarType,
  body: unknown,
  headers: Record<string, string> = { 'content-type': 'application/json' },
) {
  return shopFetch(shopUrl, '/cart.php', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
    jar,
  })
}

async function postOrder(
  shopUrl: string,
  jar: CookieJarType,
  body: unknown = {},
  headers: Record<string, string> = { 'content-type': 'application/json' },
) {
  return shopFetch(shopUrl, '/order.php', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
    jar,
  })
}

function lineCountInPage(html: string): number {
  return html.split('data-cart-line="').length - 1
}

function serveSnapshotsAndOrders(
  mock: MockServiceType,
  snapshots: Map<string, unknown>,
  orderHandler: (
    request: RecordedRequest,
  ) => ReturnType<typeof jsonReply> | Promise<ReturnType<typeof jsonReply>>,
): void {
  mock.respond = (request) => {
    if (request.method === 'GET') {
      const value = snapshots.get(request.url)
      return value === undefined ? jsonReply(404, { error: 'not_found' }) : jsonReply(200, value)
    }
    if (request.method === 'POST' && /^\/shops\/[^/]+\/orders\/[^/]+\/confirmation$/.test(request.url)) {
      return orderHandler(request)
    }
    return jsonReply(404, { error: 'not_found' })
  }
}

async function attachLine(
  shopUrl: string,
  jar: CookieJarType,
  sessionId: string,
  submissionId: string,
): Promise<string> {
  const response = await postCart(shopUrl, jar, { sessionId, submissionId })
  assert.equal(response.status, 200, response.text)
  const body = response.body as Json
  assert.equal(body.ok, true)
  const lineId = body.lineId as string
  assert.match(lineId, uuidV4)
  return lineId
}

function readPhpSession(sessionSaveDir: string, sessionId: string): Record<string, unknown> {
  const result = spawnSync(
    phpPath,
    [
      '-d',
      `session.save_path=${sessionSaveDir}`,
      '-r',
      '$sid=$argv[1]; session_id($sid); session_start(); echo json_encode($_SESSION); session_write_close();',
      sessionId,
    ],
    { encoding: 'utf8', windowsHide: true },
  )
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return JSON.parse(result.stdout) as Record<string, unknown>
}

function readTextFileWithBusyRetry(path: string): string {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      return readFileSync(path, 'utf8')
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
        continue
      }
      throw error
    }
  }
  return readFileSync(path, 'utf8')
}

function directoryFilesContain(directory: string, needle: string): boolean {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (directoryFilesContain(path, needle)) return true
    } else if (readTextFileWithBusyRetry(path).includes(needle)) {
      return true
    }
  }
  return false
}

function sessionFilesContain(sessionSaveDir: string, needle: string): boolean {
  return directoryFilesContain(sessionSaveDir, needle)
}

function assertNoTokenOutput(
  responses: Array<{ text: string; headers: Headers }>,
  servers: PhpServer[],
  sessionSaveDir: string,
  token: string,
): void {
  for (const response of responses) {
    assert.equal(response.text.includes(token), false)
    for (const [, value] of response.headers) {
      assert.equal(value.includes(token), false)
    }
  }
  for (const server of servers) {
    assert.equal(server.stderr().includes(token), false)
  }
  assert.equal(sessionFilesContain(sessionSaveDir, token), false)
}

test(
  'order endpoint enforces method, content type, size, strict JSON body, token configuration and empty cart before calling the service',
  { skip },
  async () => {
    const snapshots = new Map<string, unknown>([
      [submissionPath(SHOP, VARIANT, SESSION_A, SUB_A), snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
    ])

    await withOrderStore(async ({ shopUrl, mock, sessionSaveDir, servers, startServer }) => {
      serveSnapshotsAndOrders(mock, snapshots, () => jsonReply(500, { error: 'must_not_be_called' }))
      const requestsBefore = mock.requests.length
      const localCases: Array<{
        label: string
        run: () => Promise<Awaited<ReturnType<typeof shopFetch>>>
        status: number
        error: string
        allow?: string
      }> = [
        {
          label: 'GET method',
          run: () => shopFetch(shopUrl, '/order.php'),
          status: 405,
          error: 'method_not_allowed',
          allow: 'POST',
        },
        {
          label: 'PUT method',
          run: () => shopFetch(shopUrl, '/order.php', { method: 'PUT', body: '{}' }),
          status: 405,
          error: 'method_not_allowed',
          allow: 'POST',
        },
        {
          label: 'missing content type',
          run: () => postOrder(shopUrl, new CookieJar(), {}, {}),
          status: 415,
          error: 'unsupported_media_type',
        },
        {
          label: 'text content type',
          run: () => postOrder(shopUrl, new CookieJar(), {}, { 'content-type': 'text/plain' }),
          status: 415,
          error: 'unsupported_media_type',
        },
        {
          label: 'oversized body',
          run: () => postOrder(shopUrl, new CookieJar(), 'x'.repeat(16 * 1024 + 1)),
          status: 413,
          error: 'payload_too_large',
        },
        {
          label: 'empty body',
          run: () => postOrder(shopUrl, new CookieJar(), ''),
          status: 400,
          error: 'invalid_json',
        },
        {
          label: 'whitespace body',
          run: () => postOrder(shopUrl, new CookieJar(), '   '),
          status: 400,
          error: 'invalid_json',
        },
        {
          label: 'malformed JSON',
          run: () => postOrder(shopUrl, new CookieJar(), '{'),
          status: 400,
          error: 'invalid_json',
        },
        {
          label: 'not-json body',
          run: () => postOrder(shopUrl, new CookieJar(), 'not-json'),
          status: 400,
          error: 'invalid_json',
        },
        {
          label: 'array body',
          run: () => postOrder(shopUrl, new CookieJar(), '[]'),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'null body',
          run: () => postOrder(shopUrl, new CookieJar(), 'null'),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'number body',
          run: () => postOrder(shopUrl, new CookieJar(), '42'),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'string body',
          run: () => postOrder(shopUrl, new CookieJar(), '"text"'),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'boolean body',
          run: () => postOrder(shopUrl, new CookieJar(), 'true'),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'unknown key',
          run: () => postOrder(shopUrl, new CookieJar(), { extra: true }),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'claimed shopId',
          run: () => postOrder(shopUrl, new CookieJar(), { shopId: SHOP }),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'claimed lines',
          run: () => postOrder(shopUrl, new CookieJar(), { lines: [] }),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'numeric key',
          run: () => postOrder(shopUrl, new CookieJar(), '{"0":"x"}'),
          status: 400,
          error: 'invalid_request',
        },
      ]
      const responses: Array<{ text: string; headers: Headers }> = []
      for (const entry of localCases) {
        const response = await entry.run()
        assert.equal(response.status, entry.status, `${entry.label}: ${response.text}`)
        assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8', entry.label)
        assert.equal(response.headers.get('cache-control'), 'no-store', entry.label)
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff', entry.label)
        if (entry.allow) assert.equal(response.headers.get('allow'), entry.allow, entry.label)
        assert.deepEqual(response.body, { ok: false, error: entry.error }, entry.label)
        responses.push(response)
      }
      assert.equal(mock.requests.length, requestsBefore, 'local validation must not call the service')

      // Missing, blank and control-character tokens are unconfigured; a valid
      // {} body returns 503 before touching cart or service.
      for (const [label, merchantToken] of [
        ['missing token', undefined],
        ['blank token', '   '],
        ['control token', 'bad\u0001token'],
      ] as Array<[string, string | undefined]>) {
        const unconfigured = await startServer(merchantToken === undefined ? {} : { merchantToken })
        const unconfiguredResponse = await postOrder(unconfigured.url, new CookieJar(), {})
        assert.equal(unconfiguredResponse.status, 503, label)
        assert.deepEqual(unconfiguredResponse.body, { ok: false, error: 'merchant_not_configured' })
        assert.equal(unconfiguredResponse.headers.get('cache-control'), 'no-store')
        responses.push(unconfiguredResponse)
        // Invalid body still wins over token configuration.
        const invalidBody = await postOrder(unconfigured.url, new CookieJar(), { extra: true })
        assert.equal(invalidBody.status, 400, label)
        assert.deepEqual(invalidBody.body, { ok: false, error: 'invalid_request' })
      }
      assert.equal(mock.requests.length, requestsBefore)

      // With a configured token, an empty scoped cart returns 400 empty_cart.
      const configured = await startServer({ merchantToken: TOKEN })
      const emptyResponse = await postOrder(configured.url, new CookieJar(), {})
      assert.equal(emptyResponse.status, 400)
      assert.deepEqual(emptyResponse.body, { ok: false, error: 'empty_cart' })
      responses.push(emptyResponse)
      assert.equal(mock.requests.length, requestsBefore)

      // Empty cart page renders no order panel.
      const emptyPage = await shopFetch(configured.url, '/')
      assert.equal(emptyPage.status, 200)
      assert.doesNotMatch(emptyPage.text, /data-order-panel/)
      assert.doesNotMatch(emptyPage.text, /Confirm order \(demo\)/)

      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

test(
  'order endpoint sends the exact cart mapping with server-only Bearer auth, replays 200, escapes the summary and never leaks the token',
  { skip },
  async () => {
    const snapshots = new Map<string, unknown>([
      [submissionPath(SHOP, VARIANT, SESSION_A, SUB_A), snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
      [submissionPath(SHOP, VARIANT, SESSION_B, SUB_B), snapshot(SESSION_B, SUB_B, 'BRAVO 56')],
      [submissionPath(SHOP, VARIANT, SESSION_C, SUB_C), snapshot(SESSION_C, SUB_C, 'CHARLIE 56')],
    ])
    const dangerousConfirmedBy = 'Mia <b>&"Ops"</b>'

    await withOrderStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
      const orderRequests: RecordedRequest[] = []
      const proxyRequests: RecordedRequest[] = []
      let orderCalls = 0
      mock.respond = (request) => {
        if (request.method === 'GET' && snapshots.has(request.url)) {
          return jsonReply(200, snapshots.get(request.url))
        }
        if (request.url.startsWith('/shops/') && request.url.includes('/orders/')) {
          orderRequests.push(request)
          orderCalls += 1
          const confirmation = confirmationFromRequest(request, {
            confirmedBy: dangerousConfirmedBy,
          })
          return jsonReply(orderCalls === 1 ? 201 : 200, confirmation)
        }
        proxyRequests.push(request)
        return jsonReply(201, { sessionId: SESSION_C, shopId: SHOP, variantId: VARIANT })
      }
      const jar = new CookieJar()
      const lineA = await attachLine(shopUrl, jar, SESSION_A, SUB_A)
      const lineB = await attachLine(shopUrl, jar, SESSION_B, SUB_B)
      // Attaching cart lines never sends the token upstream.
      for (const request of mock.requests) {
        assert.equal(request.headers.authorization, undefined)
      }
      orderRequests.length = 0

      const responses: Array<{ text: string; headers: Headers }> = []
      const first = await postOrder(shopUrl, jar, {})
      responses.push(first)
      assert.equal(first.status, 200, first.text)
      assert.equal(first.headers.get('content-type'), 'application/json; charset=utf-8')
      assert.equal(first.headers.get('cache-control'), 'no-store')
      assert.equal(first.headers.get('x-content-type-options'), 'nosniff')
      const firstBody = first.body as Json
      assert.deepEqual(Object.keys(firstBody).sort(), [
        'confirmedAt',
        'confirmedBy',
        'lines',
        'ok',
        'orderId',
        'status',
      ])
      assert.equal(firstBody.ok, true)
      assert.equal(firstBody.status, 201)
      assert.equal(firstBody.confirmedBy, dangerousConfirmedBy)
      assert.equal(firstBody.confirmedAt, CONFIRMED_AT)
      const orderId = firstBody.orderId as string
      assert.match(orderId, uuidV4)
      const expectedLines = sortLines([
        {
          orderLineId: lineA,
          submissionId: SUB_A,
          variantId: VARIANT,
          sessionId: SESSION_A,
          revisionId: REVISION,
        },
        {
          orderLineId: lineB,
          submissionId: SUB_B,
          variantId: VARIANT,
          sessionId: SESSION_B,
          revisionId: REVISION,
        },
      ])
      assert.deepEqual(firstBody.lines, expectedLines)

      assert.equal(orderRequests.length, 1)
      const orderRequest = orderRequests[0]
      assert.equal(orderRequest.method, 'POST')
      assert.equal(orderRequest.url, `/shops/${SHOP}/orders/${orderId}/confirmation`)
      assert.equal(orderRequest.headers.authorization, `Bearer ${TOKEN}`)
      assert.equal(orderRequest.headers['content-type'], 'application/json')
      assert.equal(orderRequest.headers.accept, 'application/json')
      assert.equal(orderRequest.headers.cookie, undefined)
      assert.equal(orderRequest.headers.origin, undefined)
      assert.equal(orderRequest.headers.referer, undefined)
      assert.equal(orderRequest.headers['x-forwarded-for'], undefined)
      const sentBody = JSON.parse(orderRequest.body) as Json
      assert.deepEqual(Object.keys(sentBody).sort(), ['lines', 'shopId'])
      assert.equal(sentBody.shopId, SHOP)
      assert.deepEqual(sentBody.lines, [
        {
          orderLineId: lineA,
          submissionId: SUB_A,
          variantId: VARIANT,
          sessionId: SESSION_A,
          revisionId: REVISION,
        },
        {
          orderLineId: lineB,
          submissionId: SUB_B,
          variantId: VARIANT,
          sessionId: SESSION_B,
          revisionId: REVISION,
        },
      ])
      assert.equal(orderRequest.body.includes('ALPHA'), false)
      assert.equal(orderRequest.body.includes('BRAVO'), false)
      assert.equal(orderRequest.body.includes('finish'), false)
      assert.equal(orderRequest.body.includes('price'), false)

      // The server-rendered page escapes the stored confirmation and keeps the cart.
      const pageAfterFirst = await shopFetch(shopUrl, '/', { jar })
      assert.equal(pageAfterFirst.status, 200)
      responses.push(pageAfterFirst)
      assert.match(pageAfterFirst.text, /data-order-panel data-order-configured="true"/)
      assert.match(pageAfterFirst.text, /Confirm order \(demo\)<\/button>/)
      assert.match(pageAfterFirst.text, /data-order-confirmation/)
      assert.match(pageAfterFirst.text, /Confirmed order<\/h3>/)
      assert.match(pageAfterFirst.text, new RegExp(`data-order-id>${orderId}<`))
      assert.match(pageAfterFirst.text, /data-confirmed-by>Mia &lt;b&gt;&amp;&quot;Ops&quot;&lt;\/b&gt;</)
      assert.equal(pageAfterFirst.text.includes(dangerousConfirmedBy), false)
      assert.equal(pageAfterFirst.text.includes('<b>&"Ops"</b>'), false)
      assert.match(pageAfterFirst.text, /data-order-line="[0-9a-f-]+"/)
      assert.match(pageAfterFirst.text, new RegExp(`data-order-line="${lineA}"`))
      assert.match(pageAfterFirst.text, new RegExp(`data-order-line="${lineB}"`))
      assert.match(pageAfterFirst.text, new RegExp(`Submission <code>${SUB_A}</code>`))
      assert.match(pageAfterFirst.text, new RegExp(`Submission <code>${SUB_B}</code>`))
      assert.equal(lineCountInPage(pageAfterFirst.text), 2)
      assert.match(pageAfterFirst.text, /ALPHA 56/)
      assert.match(pageAfterFirst.text, /BRAVO 56/)
      assert.equal(pageAfterFirst.text.includes(TOKEN), false)

      // Replay keeps the same order id, requests the same path and returns status 200.
      const replay = await postOrder(shopUrl, jar, {})
      responses.push(replay)
      assert.equal(replay.status, 200, replay.text)
      const replayBody = replay.body as Json
      assert.equal(replayBody.ok, true)
      assert.equal(replayBody.status, 200)
      assert.equal(replayBody.orderId, orderId)
      assert.equal(replayBody.confirmedBy, dangerousConfirmedBy)
      assert.equal(replayBody.confirmedAt, CONFIRMED_AT)
      assert.deepEqual(replayBody.lines, expectedLines)
      assert.equal(orderRequests.length, 2)
      assert.equal(orderRequests[1].url, `/shops/${SHOP}/orders/${orderId}/confirmation`)
      assert.equal(orderRequests[1].headers.authorization, `Bearer ${TOKEN}`)

      // Token is absent from the PHP session and from static JS/CSS responses.
      const sessionCookie = jar.get('PHPSESSID')
      assert.ok(sessionCookie, 'expected a PHP session cookie')
      const sessionState = readPhpSession(sessionSaveDir, sessionCookie)
      const orderKeys = Object.keys(sessionState).filter((key) => key.startsWith('engraving_order_v1_'))
      const confirmationKeys = Object.keys(sessionState).filter((key) =>
        key.startsWith('engraving_order_confirmation_v1_'),
      )
      assert.equal(orderKeys.length, 1)
      assert.equal(confirmationKeys.length, 1)
      assert.equal(sessionState[orderKeys[0]], orderId)
      const serializedSession = JSON.stringify(sessionState)
      assert.equal(serializedSession.includes(TOKEN), false)
      assert.equal(sessionFilesContain(sessionSaveDir, TOKEN), false)
      assert.equal(sessionFilesContain(sessionSaveDir, dangerousConfirmedBy), true)
      const script = await shopFetch(shopUrl, '/store.js')
      responses.push(script)
      assert.equal(script.text.includes(TOKEN), false)
      const styles = await shopFetch(shopUrl, '/store.css')
      responses.push(styles)
      assert.equal(styles.text.includes(TOKEN), false)

      // Anonymous proxy routes still forward no Authorization even with MERCHANT_TOKEN set.
      mock.requests.length = 0
      const proxy = await shopFetch(
        shopUrl,
        `/api/engraving/shops/${SHOP}/variants/${VARIANT}/shopper-sessions`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer browser-secret`,
          },
          body: '{}',
        },
      )
      assert.equal(proxy.status, 201, proxy.text)
      assert.equal(proxyRequests.length, 1)
      assert.equal(proxyRequests[0].url, `/shops/${SHOP}/variants/${VARIANT}/shopper-sessions`)
      assert.equal(proxyRequests[0].headers.authorization, undefined)
      assert.equal(JSON.stringify(proxyRequests[0].headers).includes('SYNTH'), false)
      assertNoDuplicateSessionCookies(first)
      assertNoDuplicateSessionCookies(replay)
      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

test(
  'order conflicts, missing submissions and upstream failures map to allowlisted errors without changing cart or confirmation',
  { skip },
  async () => {
    const snapshots = new Map<string, unknown>([
      [submissionPath(SHOP, VARIANT, SESSION_A, SUB_A), snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
      [submissionPath(SHOP, VARIANT, SESSION_B, SUB_B), snapshot(SESSION_B, SUB_B, 'BRAVO 56')],
      [submissionPath(SHOP, VARIANT, SESSION_C, SUB_C), snapshot(SESSION_C, SUB_C, 'CHARLIE 56')],
    ])

    await withOrderStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
      let orderReply: () => ReturnType<typeof jsonReply> = () => jsonReply(500, { error: 'unset' })
      const orderRequests: RecordedRequest[] = []
      mock.respond = (request) => {
        if (request.method === 'GET' && snapshots.has(request.url)) {
          return jsonReply(200, snapshots.get(request.url))
        }
        if (request.method === 'POST' && request.url.includes('/orders/')) {
          orderRequests.push(request)
          return orderReply()
        }
        return jsonReply(404, { error: 'not_found' })
      }
      const jar = new CookieJar()
      const lineA = await attachLine(shopUrl, jar, SESSION_A, SUB_A)
      const lineB = await attachLine(shopUrl, jar, SESSION_B, SUB_B)
      // Editing lineB replaces its submission and keeps lineA untouched.
      const edited = await postCart(shopUrl, jar, {
        sessionId: SESSION_C,
        submissionId: SUB_C,
        lineId: lineB,
      })
      assert.equal(edited.status, 200, edited.text)

      let successCalls = 0
      orderReply = () => {
        successCalls += 1
        const request = orderRequests.at(-1)!
        return jsonReply(
          successCalls === 1 ? 201 : 200,
          confirmationFromRequest(request, { confirmedBy: 'operator-mia' }),
        )
      }
      const first = await postOrder(shopUrl, jar, {})
      assert.equal(first.status, 200, first.text)
      const firstBody = first.body as Json
      assert.equal(firstBody.status, 201)
      const orderId = firstBody.orderId as string
      assert.match(orderId, uuidV4)
      const originalLines = firstBody.lines as Array<Record<string, unknown>>
      assert.equal(originalLines.length, 2)
      assert.ok(originalLines.some((line) => line.orderLineId === lineA && line.submissionId === SUB_A))
      assert.ok(originalLines.some((line) => line.orderLineId === lineB && line.submissionId === SUB_C))

      const pageBefore = await shopFetch(shopUrl, '/', { jar })
      assert.equal(pageBefore.status, 200)
      assert.match(pageBefore.text, new RegExp(`data-order-id>${orderId}<`))
      assert.match(pageBefore.text, /data-confirmed-by>operator-mia</)
      assert.equal(lineCountInPage(pageBefore.text), 2)
      assert.match(pageBefore.text, /ALPHA 56/)
      assert.match(pageBefore.text, /CHARLIE 56/)
      assert.doesNotMatch(pageBefore.text, /BRAVO 56/)

      const orderIdSeen: string[] = []
      const responses: Array<{ text: string; headers: Headers }> = []
      const failureCases: Array<{
        label: string
        reply: () => ReturnType<typeof jsonReply>
        status: number
        body: Json
      }> = [
        {
          label: 'order_conflict',
          reply: () => jsonReply(409, { error: 'order_conflict' }),
          status: 409,
          body: { ok: false, error: 'order_conflict' },
        },
        {
          label: 'order_line_conflict with id',
          reply: () => jsonReply(409, { error: 'order_line_conflict', orderLineId: lineB }),
          status: 409,
          body: { ok: false, error: 'order_line_conflict', orderLineId: lineB },
        },
        {
          label: 'order_line_conflict invalid id',
          reply: () => jsonReply(409, { error: 'order_line_conflict', orderLineId: '../bad' }),
          status: 409,
          body: { ok: false, error: 'order_line_conflict' },
        },
        {
          label: 'order_line_conflict missing id',
          reply: () => jsonReply(409, { error: 'order_line_conflict' }),
          status: 409,
          body: { ok: false, error: 'order_line_conflict' },
        },
        {
          label: 'variant_mismatch',
          reply: () => jsonReply(409, { error: 'variant_mismatch' }),
          status: 409,
          body: { ok: false, error: 'variant_mismatch' },
        },
        {
          label: 'session_mismatch',
          reply: () => jsonReply(409, { error: 'session_mismatch' }),
          status: 409,
          body: { ok: false, error: 'session_mismatch' },
        },
        {
          label: 'revision_mismatch',
          reply: () => jsonReply(409, { error: 'revision_mismatch' }),
          status: 409,
          body: { ok: false, error: 'revision_mismatch' },
        },
        {
          label: 'non-allowlisted 409 code',
          reply: () => jsonReply(409, { error: 'submission_not_found' }),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'other 409 code',
          reply: () => jsonReply(409, { error: 'other_conflict' }),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: '409 malformed body',
          reply: () => jsonReply(409, 'not-json'),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'submission_not_found',
          reply: () => jsonReply(404, { error: 'submission_not_found' }),
          status: 404,
          body: { ok: false, error: 'submission_not_found' },
        },
        {
          label: 'order_not_found',
          reply: () => jsonReply(404, { error: 'order_not_found' }),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: '404 malformed',
          reply: () => jsonReply(404, 'missing'),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: '401 unauthorized',
          reply: () => jsonReply(401, { error: 'unauthorized' }),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: '403 forbidden',
          reply: () => jsonReply(403, { error: 'forbidden' }),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: '500 internal_error',
          reply: () => jsonReply(500, { error: 'internal_error' }),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: '422 unexpected',
          reply: () => jsonReply(422, { error: 'submission_invalid' }),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success malformed JSON',
          reply: () => jsonReply(201, 'not-json'),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success empty body',
          reply: () => ({ status: 200, headers: { 'content-type': 'application/json' }, body: '' }),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success JSON array',
          reply: () => jsonReply(200, []),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success missing orderId',
          reply: () =>
            jsonReply(200, {
              ...confirmationFromRequest(orderRequests.at(-1)!, { confirmedBy: 'operator-mia' }),
              orderId: undefined,
            }),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success wrong orderId',
          reply: () =>
            jsonReply(200, {
              ...confirmationFromRequest(orderRequests.at(-1)!, { confirmedBy: 'operator-mia' }),
              orderId: '99999999-aaaa-4bbb-8ccc-dddddddddddd',
            }),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success missing lines',
          reply: () => {
            const confirmation = confirmationFromRequest(orderRequests.at(-1)!, {
              confirmedBy: 'operator-mia',
            })
            delete confirmation.lines
            return jsonReply(200, confirmation)
          },
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success empty lines',
          reply: () =>
            jsonReply(200, {
              ...confirmationFromRequest(orderRequests.at(-1)!, { confirmedBy: 'operator-mia' }),
              lines: [],
            }),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success line submission mismatch',
          reply: () => {
            const confirmation = confirmationFromRequest(orderRequests.at(-1)!, {
              confirmedBy: 'operator-mia',
            })
            const lines = confirmation.lines as Array<Record<string, unknown>>
            lines[0] = { ...lines[0], submissionId: SUB_D }
            return jsonReply(200, confirmation)
          },
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success line variant mismatch',
          reply: () => {
            const confirmation = confirmationFromRequest(orderRequests.at(-1)!, {
              confirmedBy: 'operator-mia',
            })
            const lines = confirmation.lines as Array<Record<string, unknown>>
            lines[0] = { ...lines[0], variantId: VARIANT_B }
            return jsonReply(200, confirmation)
          },
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success line missing',
          reply: () => {
            const confirmation = confirmationFromRequest(orderRequests.at(-1)!, {
              confirmedBy: 'operator-mia',
            })
            const lines = confirmation.lines as Array<Record<string, unknown>>
            lines.pop()
            return jsonReply(200, confirmation)
          },
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success duplicate line',
          reply: () => {
            const confirmation = confirmationFromRequest(orderRequests.at(-1)!, {
              confirmedBy: 'operator-mia',
            })
            const lines = confirmation.lines as Array<Record<string, unknown>>
            lines[1] = { ...lines[0] }
            return jsonReply(200, confirmation)
          },
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success blank confirmedBy',
          reply: () => jsonReply(200, confirmationFromRequest(orderRequests.at(-1)!, { confirmedBy: '   ' })),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success control confirmedBy',
          reply: () =>
            jsonReply(200, confirmationFromRequest(orderRequests.at(-1)!, { confirmedBy: 'mia\u0001ops' })),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'success invalid confirmedAt',
          reply: () =>
            jsonReply(200, confirmationFromRequest(orderRequests.at(-1)!, { confirmedAt: 'not-a-time' })),
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'network failure',
          reply: () => ({ destroy: true }) as unknown as ReturnType<typeof jsonReply>,
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
        {
          label: 'oversized response',
          reply: () =>
            ({
              status: 201,
              headers: { 'content-type': 'application/json' },
              body: Buffer.alloc(256 * 1024 + 16, 65),
            }) as unknown as ReturnType<typeof jsonReply>,
          status: 502,
          body: { ok: false, error: 'service_unavailable' },
        },
      ]

      for (const entry of failureCases) {
        orderReply = entry.reply
        const beforeCalls = orderRequests.length
        const response = await postOrder(shopUrl, jar, {})
        responses.push(response)
        assert.equal(response.status, entry.status, `${entry.label}: ${response.text}`)
        assert.deepEqual(response.body, entry.body, entry.label)
        assert.equal(orderRequests.length, beforeCalls + 1, entry.label)
        const upstream = orderRequests.at(-1)!
        const match = upstream.url.match(/^\/shops\/workshop-a\/orders\/([^/]+)\/confirmation$/)
        assert.ok(match, `${entry.label}: ${upstream.url}`)
        orderIdSeen.push(match[1])
        assert.equal(upstream.headers.authorization, `Bearer ${TOKEN}`)
        // Every failure leaves the cart and previous confirmation summary untouched.
        const pageAfter = await shopFetch(shopUrl, '/', { jar })
        assert.equal(pageAfter.status, 200, entry.label)
        assert.match(pageAfter.text, new RegExp(`data-order-id>${orderId}<`), entry.label)
        assert.match(pageAfter.text, /data-confirmed-by>operator-mia</, entry.label)
        assert.equal(lineCountInPage(pageAfter.text), 2, entry.label)
        assert.match(pageAfter.text, /ALPHA 56/, entry.label)
        assert.match(pageAfter.text, /CHARLIE 56/, entry.label)
        assert.doesNotMatch(pageAfter.text, /BRAVO 56/, entry.label)
        assert.equal(pageAfter.text.includes(TOKEN), false, entry.label)
      }
      assert.ok(orderIdSeen.length === failureCases.length)
      assert.ok(orderIdSeen.every((value) => value === orderId))

      // After all failures an unchanged retry still replays the original confirmation.
      orderReply = () =>
        jsonReply(200, confirmationFromRequest(orderRequests.at(-1)!, { confirmedBy: 'operator-mia' }))
      const retry = await postOrder(shopUrl, jar, {})
      assert.equal(retry.status, 200, retry.text)
      assert.equal((retry.body as Json).ok, true)
      assert.equal((retry.body as Json).status, 200)
      assert.equal((retry.body as Json).orderId, orderId)
      assert.equal((retry.body as Json).confirmedAt, CONFIRMED_AT)
      assert.equal(sessionFilesContain(sessionSaveDir, TOKEN), false)
      assertNoDuplicateSessionCookies(first)
      assertNoDuplicateSessionCookies(retry)
      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

test(
  'order id and confirmation summary are isolated per configured shop and variant in a shared cookie jar',
  { skip },
  async () => {
    const snapshots = new Map<string, unknown>([
      [submissionPath(SHOP, VARIANT, SESSION_A, SUB_A), snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
      [
        submissionPath(SHOP_B, VARIANT, SESSION_B, SUB_B),
        snapshot(SESSION_B, SUB_B, 'BRAVO 56', { shopId: SHOP_B }),
      ],
      [
        submissionPath(SHOP, VARIANT_B, SESSION_C, SUB_C),
        snapshot(SESSION_C, SUB_C, 'CHARLIE 50', { variantId: VARIANT_B }),
      ],
      [
        submissionPath(SHOP_B, VARIANT, SESSION_D, SUB_D),
        snapshot(SESSION_D, SUB_D, 'DELTA 56', { shopId: SHOP_B }),
      ],
    ])
    const orderRequests: RecordedRequest[] = []

    await withOrderStore(async ({ shopUrl, mock, sessionSaveDir, startServer }) => {
      mock.respond = (request) => {
        if (request.method === 'GET' && snapshots.has(request.url)) {
          return jsonReply(200, snapshots.get(request.url))
        }
        if (request.method === 'POST' && request.url.includes('/orders/')) {
          orderRequests.push(request)
          const shopId = request.url.startsWith(`/shops/${SHOP_B}/`) ? SHOP_B : SHOP
          return jsonReply(
            201,
            confirmationFromRequest(request, {
              shopId,
              confirmedBy: shopId === SHOP_B ? 'operator-ben' : 'operator-mia',
            }),
          )
        }
        return jsonReply(404, { error: 'not_found' })
      }
      const shopB = await startServer({ shopId: SHOP_B, merchantToken: TOKEN_B })
      const variantShop = await startServer({
        shopId: SHOP,
        variantId: VARIANT_B,
        merchantToken: TOKEN_C,
      })
      const jar = new CookieJar()

      const lineA = await attachLine(shopUrl, jar, SESSION_A, SUB_A)
      const cookie = jar.get('PHPSESSID')
      assert.ok(cookie, 'expected a PHP session cookie')
      const firstA = await postOrder(shopUrl, jar, {})
      assert.equal(firstA.status, 200, firstA.text)
      const confirmationA = firstA.body as Json
      assert.equal(confirmationA.ok, true)
      const orderIdA = confirmationA.orderId as string
      assert.match(orderIdA, uuidV4)
      assert.equal(confirmationA.confirmedBy, 'operator-mia')
      assert.equal((confirmationA.lines as Json[]).length, 1)
      assert.equal((confirmationA.lines as Json[])[0].orderLineId, lineA)

      const pageA = await shopFetch(shopUrl, '/', { jar })
      assert.equal(pageA.status, 200)
      assert.match(pageA.text, new RegExp(`data-order-id>${orderIdA}<`))
      assert.match(pageA.text, /ALPHA 56/)
      assert.match(pageA.text, /data-order-configured="true"/)

      // The second shop has an empty cart and cannot see the first shop's confirmation.
      const emptyPageB = await shopFetch(shopB.url, '/', { jar })
      assert.equal(emptyPageB.status, 200)
      assert.equal(lineCountInPage(emptyPageB.text), 0)
      assert.doesNotMatch(emptyPageB.text, new RegExp(`${orderIdA}|operator-mia|ALPHA 56`))
      assert.doesNotMatch(emptyPageB.text, /data-order-panel/)
      assert.equal(jar.get('PHPSESSID'), cookie)

      const lineB = await attachLine(shopB.url, jar, SESSION_B, SUB_B)
      const pageBWithLine = await shopFetch(shopB.url, '/', { jar })
      assert.equal(pageBWithLine.status, 200)
      assert.equal(lineCountInPage(pageBWithLine.text), 1)
      assert.match(pageBWithLine.text, /BRAVO 56/)
      assert.doesNotMatch(pageBWithLine.text, new RegExp(`${orderIdA}|operator-mia|ALPHA 56`))
      assert.doesNotMatch(pageBWithLine.text, /Confirmed order<\/h3>/)

      const requestsBeforeB = orderRequests.length
      const firstB = await postOrder(shopB.url, jar, {})
      assert.equal(firstB.status, 200, firstB.text)
      const confirmationB = firstB.body as Json
      const orderIdB = confirmationB.orderId as string
      assert.match(orderIdB, uuidV4)
      assert.notEqual(orderIdB, orderIdA)
      assert.equal(confirmationB.confirmedBy, 'operator-ben')
      assert.equal((confirmationB.lines as Json[])[0].orderLineId, lineB)
      assert.equal(orderRequests.length, requestsBeforeB + 1)
      const requestB = orderRequests.at(-1)!
      assert.equal(requestB.url, `/shops/${SHOP_B}/orders/${orderIdB}/confirmation`)
      assert.equal(requestB.headers.authorization, `Bearer ${TOKEN_B}`)
      assert.equal((JSON.parse(requestB.body) as Json).shopId, SHOP_B)

      const pageB = await shopFetch(shopB.url, '/', { jar })
      assert.match(pageB.text, new RegExp(`data-order-id>${orderIdB}<`))
      assert.match(pageB.text, /operator-ben/)
      assert.match(pageB.text, /BRAVO 56/)
      assert.doesNotMatch(pageB.text, new RegExp(`${orderIdA}|operator-mia|ALPHA 56|CHARLIE 50`))
      const pageA2 = await shopFetch(shopUrl, '/', { jar })
      assert.match(pageA2.text, new RegExp(`data-order-id>${orderIdA}<`))
      assert.match(pageA2.text, /ALPHA 56/)
      assert.doesNotMatch(pageA2.text, new RegExp(`${orderIdB}|operator-ben|BRAVO 56`))

      // Same shop with another configured variant is another scope with its own order id/summary.
      const lineC = await attachLine(variantShop.url, jar, SESSION_C, SUB_C)
      const pageVariantBefore = await shopFetch(variantShop.url, '/', { jar })
      assert.equal(pageVariantBefore.status, 200)
      assert.equal(lineCountInPage(pageVariantBefore.text), 1)
      assert.match(pageVariantBefore.text, /CHARLIE 50/)
      assert.doesNotMatch(pageVariantBefore.text, new RegExp(`${orderIdA}|${orderIdB}|ALPHA 56|BRAVO 56`))
      const firstVariant = await postOrder(variantShop.url, jar, {})
      assert.equal(firstVariant.status, 200, firstVariant.text)
      const confirmationVariant = firstVariant.body as Json
      const orderIdVariant = confirmationVariant.orderId as string
      assert.match(orderIdVariant, uuidV4)
      assert.notEqual(orderIdVariant, orderIdA)
      assert.notEqual(orderIdVariant, orderIdB)
      assert.equal(confirmationVariant.confirmedBy, 'operator-mia')
      assert.equal((confirmationVariant.lines as Json[])[0].orderLineId, lineC)
      const requestVariant = orderRequests.at(-1)!
      assert.equal(requestVariant.url, `/shops/${SHOP}/orders/${orderIdVariant}/confirmation`)
      assert.equal(requestVariant.headers.authorization, `Bearer ${TOKEN_C}`)
      const sentVariantBody = JSON.parse(requestVariant.body) as Json
      assert.equal(sentVariantBody.shopId, SHOP)
      assert.equal((sentVariantBody.lines as Json[])[0].variantId, VARIANT_B)

      const pageVariant = await shopFetch(variantShop.url, '/', { jar })
      assert.match(pageVariant.text, new RegExp(`data-order-id>${orderIdVariant}<`))
      assert.match(pageVariant.text, /CHARLIE 50/)
      assert.doesNotMatch(pageVariant.text, new RegExp(`${orderIdA}|${orderIdB}|ALPHA 56|BRAVO 56`))
      const pageAFinal = await shopFetch(shopUrl, '/', { jar })
      assert.match(pageAFinal.text, new RegExp(`data-order-id>${orderIdA}<`))
      assert.match(pageAFinal.text, /ALPHA 56/)
      assert.doesNotMatch(pageAFinal.text, new RegExp(`${orderIdB}|${orderIdVariant}|BRAVO 56|CHARLIE 50`))
      const pageBFinal = await shopFetch(shopB.url, '/', { jar })
      assert.match(pageBFinal.text, new RegExp(`data-order-id>${orderIdB}<`))
      assert.match(pageBFinal.text, /BRAVO 56/)
      assert.doesNotMatch(pageBFinal.text, new RegExp(`${orderIdA}|${orderIdVariant}|ALPHA 56|CHARLIE 50`))
      assert.equal(jar.get('PHPSESSID'), cookie)
      assert.equal(sessionFilesContain(sessionSaveDir, TOKEN), false)
      assert.equal(sessionFilesContain(sessionSaveDir, TOKEN_B), false)
      assert.equal(sessionFilesContain(sessionSaveDir, TOKEN_C), false)
      assert.equal(
        mock.requests.some((request) => request.headers.authorization?.includes(TOKEN_C)),
        true,
      )
      assert.equal(
        mock.requests
          .filter((request) => !request.url.includes('/orders/'))
          .some((request) => request.headers.authorization !== undefined),
        false,
      )
    })
  },
)

test(
  'order endpoint rejects a mismatched or missing shopId in a service confirmation success body',
  { skip },
  async () => {
    const snapshots = new Map<string, unknown>([
      [submissionPath(SHOP, VARIANT, SESSION_A, SUB_A), snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
    ])
    await withOrderStore(async ({ shopUrl, mock, sessionSaveDir }) => {
      let mode: 'wrong' | 'missing' = 'wrong'
      mock.respond = (request) => {
        if (request.method === 'GET' && snapshots.has(request.url)) {
          return jsonReply(200, snapshots.get(request.url))
        }
        if (request.method === 'POST' && request.url.includes('/orders/')) {
          const confirmation = confirmationFromRequest(request, {
            confirmedBy: 'operator-mia',
            ...(mode === 'wrong' ? { shopId: SHOP_B } : {}),
          })
          if (mode === 'missing') delete confirmation.shopId
          return jsonReply(201, confirmation)
        }
        return jsonReply(404, { error: 'not_found' })
      }
      const jar = new CookieJar()
      await attachLine(shopUrl, jar, SESSION_A, SUB_A)
      const wrong = await postOrder(shopUrl, jar, {})
      mode = 'missing'
      const missing = await postOrder(shopUrl, jar, {})
      assert.deepEqual(
        {
          wrong: [wrong.status, wrong.body],
          missing: [missing.status, missing.body],
        },
        {
          wrong: [502, { ok: false, error: 'service_unavailable' }],
          missing: [502, { ok: false, error: 'service_unavailable' }],
        },
        JSON.stringify({
          wrong: { status: wrong.status, body: wrong.body },
          missing: { status: missing.status, body: missing.body },
        }),
      )
      const page = await shopFetch(shopUrl, '/', { jar })
      assert.match(page.text, /data-order-confirmation hidden/)
      const sessionCookie = jar.get('PHPSESSID')
      assert.ok(sessionCookie)
      const sessionState = readPhpSession(sessionSaveDir, sessionCookie)
      assert.deepEqual(
        Object.keys(sessionState).filter((key) => key.startsWith('engraving_order_confirmation_v1_')),
        [],
      )
    })
  },
)

test(
  'stored confirmation requires the exact configured shopId on every read and response shape stays unchanged',
  { skip },
  async () => {
    const snapshots = new Map<string, unknown>([
      [submissionPath(SHOP, VARIANT, SESSION_A, SUB_A), snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
    ])
    await withOrderStore(async ({ shopUrl, mock, sessionSaveDir }) => {
      mock.respond = (request) => {
        if (request.method === 'GET' && snapshots.has(request.url)) {
          return jsonReply(200, snapshots.get(request.url))
        }
        if (request.method === 'POST' && request.url.includes('/orders/')) {
          return jsonReply(200, confirmationFromRequest(request, { confirmedBy: 'operator-mia' }))
        }
        return jsonReply(404, { error: 'not_found' })
      }
      const jar = new CookieJar()
      await attachLine(shopUrl, jar, SESSION_A, SUB_A)
      const response = await postOrder(shopUrl, jar, {})
      assert.equal(response.status, 200, response.text)
      const body = response.body as Json
      assert.deepEqual(Object.keys(body).sort(), [
        'confirmedAt',
        'confirmedBy',
        'lines',
        'ok',
        'orderId',
        'status',
      ])
      assert.equal('shopId' in body, false)
      const orderId = body.orderId as string

      const sessionCookie = jar.get('PHPSESSID')
      assert.ok(sessionCookie)
      const storedState = readPhpSession(sessionSaveDir, sessionCookie)
      const confirmationKey = Object.keys(storedState).find((key) =>
        key.startsWith('engraving_order_confirmation_v1_'),
      )
      assert.ok(confirmationKey)
      const storedConfirmation = storedState[confirmationKey] as Json
      assert.equal(storedConfirmation.shopId, SHOP)
      assert.equal(storedConfirmation.orderId, orderId)

      const tamper = (mode: 'wrong' | 'missing') => {
        const script =
          '$sid=$argv[1]; $mode=$argv[2]; session_id($sid); session_start(); ' +
          'foreach($_SESSION as $k=>$v){ if (is_array($v) && isset($v["lines"]) && is_array($v["lines"])) { ' +
          'if ($mode === "wrong") { $v["shopId"] = "workshop-b"; } else { unset($v["shopId"]); } ' +
          '$_SESSION[$k] = $v; } } session_write_close(); echo "ok";'
        const result = spawnSync(
          phpPath,
          ['-d', `session.save_path=${sessionSaveDir}`, '-r', script, sessionCookie, mode],
          { encoding: 'utf8', windowsHide: true },
        )
        assert.equal(result.status, 0, result.stderr || result.stdout)
        assert.equal(result.stdout, 'ok')
      }

      for (const mode of ['wrong', 'missing'] as const) {
        tamper(mode)
        const page = await shopFetch(shopUrl, '/', { jar })
        assert.equal(page.status, 200)
        assert.match(page.text, /data-order-confirmation hidden/, mode)
        assert.doesNotMatch(page.text, /Confirmed order<\/h3>/, mode)
        assert.doesNotMatch(page.text, new RegExp(orderId), mode)
        assert.equal(lineCountInPage(page.text), 1, mode)
        assert.match(page.text, /ALPHA 56/, mode)
      }
    })
  },
)

function assertNoPhpWarnings(servers: PhpServer[]): void {
  for (const server of servers) {
    const stderr = server.stderr()
    assert.doesNotMatch(
      stderr,
      /PHP (?:Warning|Notice|Deprecated|Fatal error)|(?:^|\n)(?:Warning|Notice|Deprecated|Fatal error):/i,
      stderr,
    )
  }
}

function setCookieHeaders(response: { headers: Headers }): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] }
  if (typeof headers.getSetCookie === 'function') return headers.getSetCookie()
  const single = response.headers.get('set-cookie')
  return single ? [single] : []
}

function assertNoDuplicateSessionCookies(response: { headers: Headers }): void {
  const cookies = setCookieHeaders(response)
  assert.ok(cookies.length <= 1, `unexpected Set-Cookie headers: ${JSON.stringify(cookies)}`)
  const names = cookies.map((cookie) => cookie.split('=', 1)[0])
  assert.equal(new Set(names).size, names.length)
}

test(
  'R1-01 interruption after upstream commit persists orderId before POST and replays the same order after PHP worker restart',
  { skip },
  async () => {
    const snapshots = new Map<string, unknown>([
      [submissionPath(SHOP, VARIANT, SESSION_A, SUB_A), snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
    ])
    await withOrderStore(async ({ shopUrl, mock, sessionSaveDir, servers, startServer }) => {
      const initialServer = servers[0]
      const orderRequests: RecordedRequest[] = []
      const bindings = new Map<string, { lines: Json[]; confirmation: Json }>()
      let interrupted = false
      let interruptionTriggered = false
      let resolveInterruption: (() => void) | undefined
      const interruptionFinished = new Promise<void>((resolve) => {
        resolveInterruption = resolve
      })
      const jar = new CookieJar()
      mock.respond = async (request) => {
        if (request.method === 'GET' && snapshots.has(request.url)) {
          return jsonReply(200, snapshots.get(request.url))
        }
        if (request.method === 'POST' && request.url.includes('/orders/')) {
          orderRequests.push(request)
          const match = request.url.match(/^\/shops\/([^/]+)\/orders\/([^/]+)\/confirmation$/)
          assert.ok(match, `unexpected order URL ${request.url}`)
          const [, shopId, orderId] = match
          const body = JSON.parse(request.body) as { shopId: string; lines: Json[] }
          assert.equal(body.shopId, SHOP)
          const lines = sortLines(body.lines)
          const existing = bindings.get(orderId)
          if (existing) {
            assert.deepEqual(existing.lines, lines)
            return jsonReply(200, existing.confirmation)
          }
          const confirmation: Json = {
            shopId,
            orderId,
            confirmedBy: 'operator-mia',
            confirmedAt: CONFIRMED_AT,
            lines,
          }
          // The service commits its single immutable binding set for this order.
          bindings.set(orderId, { lines, confirmation })
          if (!interrupted) {
            interrupted = true
            // Before the upstream POST is observed, the scoped order id must
            // already be durable on disk (and the confirmation summary must not).
            const cookie = jar.get('PHPSESSID')
            assert.ok(cookie, 'expected a PHP session cookie')
            const raw = readFileSync(join(sessionSaveDir, `sess_${cookie}`), 'utf8')
            assert.match(raw, /engraving_order_v1_/)
            assert.equal(raw.includes(orderId), true)
            assert.equal(raw.includes('engraving_order_confirmation_v1_'), false)
            // Simulate a hard worker interruption after commit but before PHP
            // can receive the response or store the confirmation summary.
            interruptionTriggered = true
            await initialServer.stop()
            resolveInterruption?.()
            return { destroy: true }
          }
          return jsonReply(201, confirmation)
        }
        return jsonReply(404, { error: 'not_found' })
      }

      const lineId = await attachLine(shopUrl, jar, SESSION_A, SUB_A)
      const cookie = jar.get('PHPSESSID')
      assert.ok(cookie, 'expected a PHP session cookie')
      let interruptionError: unknown
      try {
        await postOrder(shopUrl, jar, {})
      } catch (error) {
        interruptionError = error
      }
      assert.ok(interruptionError instanceof Error, 'expected the interrupted request to fail')
      await Promise.race([
        interruptionFinished,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('mock interruption did not finish')), 10_000),
        ),
      ])
      assert.equal(interruptionTriggered, true)
      assert.equal(orderRequests.length, 1)
      assert.equal(bindings.size, 1)
      const interruptedMatch = orderRequests[0].url.match(/^\/shops\/([^/]+)\/orders\/([^/]+)\/confirmation$/)
      assert.ok(interruptedMatch)
      const orderId = interruptedMatch[2]
      assert.match(orderId, uuidV4)

      const rawAfterInterruption = readFileSync(join(sessionSaveDir, `sess_${cookie}`), 'utf8')
      assert.equal(rawAfterInterruption.includes(orderId), true)
      assert.equal(rawAfterInterruption.includes('engraving_order_confirmation_v1_'), false)
      const interruptedState = readPhpSession(sessionSaveDir, cookie)
      const interruptedOrderKeys = Object.keys(interruptedState).filter((key) =>
        key.startsWith('engraving_order_v1_'),
      )
      assert.equal(interruptedOrderKeys.length, 1)
      assert.equal(interruptedState[interruptedOrderKeys[0]], orderId)
      assert.deepEqual(
        Object.keys(interruptedState).filter((key) => key.startsWith('engraving_order_confirmation_v1_')),
        [],
      )

      // Restart the PHP worker with the same session save dir and cookie jar.
      const restarted = await startServer({ merchantToken: TOKEN })
      const retry = await postOrder(restarted.url, jar, {})
      assert.equal(retry.status, 200, retry.text)
      const retryBody = retry.body as Json
      assert.deepEqual(Object.keys(retryBody).sort(), [
        'confirmedAt',
        'confirmedBy',
        'lines',
        'ok',
        'orderId',
        'status',
      ])
      assert.equal(retryBody.ok, true)
      assert.equal(retryBody.status, 200)
      assert.equal(retryBody.orderId, orderId)
      assert.equal(retryBody.confirmedBy, 'operator-mia')
      assert.equal(retryBody.confirmedAt, CONFIRMED_AT)
      assert.deepEqual(
        retryBody.lines,
        sortLines([
          {
            orderLineId: lineId,
            submissionId: SUB_A,
            variantId: VARIANT,
            sessionId: SESSION_A,
            revisionId: REVISION,
          },
        ]),
      )
      assert.equal(orderRequests.length, 2)
      assert.equal(orderRequests[0].url, `/shops/${SHOP}/orders/${orderId}/confirmation`)
      assert.equal(orderRequests[1].url, `/shops/${SHOP}/orders/${orderId}/confirmation`)
      assert.equal(bindings.size, 1)
      assertNoDuplicateSessionCookies(retry)

      const finalState = readPhpSession(sessionSaveDir, cookie)
      const orderKeys = Object.keys(finalState).filter((key) => key.startsWith('engraving_order_v1_'))
      const confirmationKeys = Object.keys(finalState).filter((key) =>
        key.startsWith('engraving_order_confirmation_v1_'),
      )
      assert.equal(orderKeys.length, 1)
      assert.equal(confirmationKeys.length, 1)
      assert.equal(finalState[orderKeys[0]], orderId)
      const storedConfirmation = finalState[confirmationKeys[0]] as Json
      assert.equal(storedConfirmation.shopId, SHOP)
      assert.equal(storedConfirmation.orderId, orderId)
      assert.equal(storedConfirmation.confirmedAt, CONFIRMED_AT)
      const rawFinal = readFileSync(join(sessionSaveDir, `sess_${cookie}`), 'utf8')
      assert.equal((rawFinal.match(/engraving_order_v1_/g) ?? []).length, 1)
      assert.equal((rawFinal.match(/engraving_order_confirmation_v1_/g) ?? []).length, 1)

      const page = await shopFetch(restarted.url, '/', { jar })
      assert.equal(page.status, 200)
      assert.match(page.text, new RegExp(`data-order-id>${orderId}<`))
      assert.match(page.text, /Confirmed order<\/h3>/)
      assert.match(page.text, /ALPHA 56/)
      assert.match(page.text, /data-order-configured="true"/)
      assertNoPhpWarnings([initialServer, restarted])
      assertNoTokenOutput([retry, page], [initialServer, restarted], sessionSaveDir, TOKEN)
    })
  },
)

test(
  'R1-01 pre-upstream session persistence failure returns 503 order_persistence_failed with zero upstream calls',
  { skip },
  async () => {
    await withOrderStore(async ({ mock, sessionSaveDir, startServer }) => {
      const invalidSessionPath = join(sessionSaveDir, 'not-a-directory')
      writeFileSync(invalidSessionPath, 'not a session directory')
      mock.respond = () => jsonReply(500, { error: 'must_not_be_called' })
      const brokenServer = await startServer({
        merchantToken: TOKEN,
        sessionSavePath: invalidSessionPath,
      })
      const response = await postOrder(brokenServer.url, new CookieJar(), {})
      assert.equal(response.status, 503, response.text)
      assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.deepEqual(response.body, { ok: false, error: 'order_persistence_failed' })
      assert.equal(mock.requests.length, 0, 'persistence failure must not call the service')
      assertNoPhpWarnings([brokenServer])
    })
  },
)

test(
  'R1-01 post-commit confirmation persistence failure returns 503 order_persistence_failed and retry replays the same order',
  { skip },
  async () => {
    const snapshots = new Map<string, unknown>([
      [submissionPath(SHOP, VARIANT, SESSION_A, SUB_A), snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
    ])
    await withOrderStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
      const backupDir = `${sessionSaveDir}-backup`
      const orderRequests: RecordedRequest[] = []
      const bindings = new Map<string, { lines: Json[]; confirmation: Json }>()
      let sabotaged = false
      mock.respond = (request) => {
        if (request.method === 'GET' && snapshots.has(request.url)) {
          return jsonReply(200, snapshots.get(request.url))
        }
        if (request.method === 'POST' && request.url.includes('/orders/')) {
          orderRequests.push(request)
          const match = request.url.match(/^\/shops\/([^/]+)\/orders\/([^/]+)\/confirmation$/)
          assert.ok(match, `unexpected order URL ${request.url}`)
          const [, shopId, orderId] = match
          const body = JSON.parse(request.body) as { shopId: string; lines: Json[] }
          const lines = sortLines(body.lines)
          const existing = bindings.get(orderId)
          if (existing) {
            assert.deepEqual(existing.lines, lines)
            return jsonReply(200, existing.confirmation)
          }
          const confirmation: Json = {
            shopId,
            orderId,
            confirmedBy: 'operator-mia',
            confirmedAt: CONFIRMED_AT,
            lines,
          }
          bindings.set(orderId, { lines, confirmation })
          if (!sabotaged) {
            sabotaged = true
            // After the service commits and before PHP reopens the session to
            // store the confirmation, make session storage unusable.
            renameSync(sessionSaveDir, backupDir)
            writeFileSync(sessionSaveDir, 'blocked session storage')
          }
          return jsonReply(201, confirmation)
        }
        return jsonReply(404, { error: 'not_found' })
      }
      const jar = new CookieJar()
      const lineId = await attachLine(shopUrl, jar, SESSION_A, SUB_A)
      const cookie = jar.get('PHPSESSID')
      assert.ok(cookie, 'expected a PHP session cookie')
      const failed = await postOrder(shopUrl, jar, {})
      assert.equal(failed.status, 503, failed.text)
      assert.deepEqual(failed.body, { ok: false, error: 'order_persistence_failed' })
      assert.equal(orderRequests.length, 1)
      assert.equal(bindings.size, 1)
      const firstMatch = orderRequests[0].url.match(/^\/shops\/([^/]+)\/orders\/([^/]+)\/confirmation$/)
      assert.ok(firstMatch)
      const orderId = firstMatch[2]
      assert.match(orderId, uuidV4)

      // Restore the original session storage directory; it still has the order id
      // written before the upstream call but no confirmation summary.
      rmSync(sessionSaveDir, { force: true })
      renameSync(backupDir, sessionSaveDir)
      const restoredState = readPhpSession(sessionSaveDir, cookie)
      const restoredOrderKeys = Object.keys(restoredState).filter((key) =>
        key.startsWith('engraving_order_v1_'),
      )
      assert.equal(restoredOrderKeys.length, 1)
      assert.equal(restoredState[restoredOrderKeys[0]], orderId)
      assert.deepEqual(
        Object.keys(restoredState).filter((key) => key.startsWith('engraving_order_confirmation_v1_')),
        [],
      )

      const retry = await postOrder(shopUrl, jar, {})
      assert.equal(retry.status, 200, retry.text)
      const retryBody = retry.body as Json
      assert.equal(retryBody.ok, true)
      assert.equal(retryBody.status, 200)
      assert.equal(retryBody.orderId, orderId)
      assert.equal(retryBody.confirmedBy, 'operator-mia')
      assert.equal(retryBody.confirmedAt, CONFIRMED_AT)
      assert.deepEqual(
        retryBody.lines,
        sortLines([
          {
            orderLineId: lineId,
            submissionId: SUB_A,
            variantId: VARIANT,
            sessionId: SESSION_A,
            revisionId: REVISION,
          },
        ]),
      )
      assert.equal(orderRequests.length, 2)
      assert.equal(orderRequests[0].url, `/shops/${SHOP}/orders/${orderId}/confirmation`)
      assert.equal(orderRequests[1].url, `/shops/${SHOP}/orders/${orderId}/confirmation`)
      assert.equal(bindings.size, 1)
      assertNoDuplicateSessionCookies(retry)

      const finalState = readPhpSession(sessionSaveDir, cookie)
      const orderKeys = Object.keys(finalState).filter((key) => key.startsWith('engraving_order_v1_'))
      const confirmationKeys = Object.keys(finalState).filter((key) =>
        key.startsWith('engraving_order_confirmation_v1_'),
      )
      assert.equal(orderKeys.length, 1)
      assert.equal(confirmationKeys.length, 1)
      assert.equal(finalState[orderKeys[0]], orderId)
      assert.equal((finalState[confirmationKeys[0]] as Json).shopId, SHOP)
      const page = await shopFetch(shopUrl, '/', { jar })
      assert.equal(page.status, 200)
      assert.match(page.text, new RegExp(`data-order-id>${orderId}<`))
      assert.match(page.text, /Confirmed order<\/h3>/)
      assert.match(page.text, /ALPHA 56/)
      assertNoPhpWarnings(servers)
      assertNoTokenOutput([failed, retry, page], servers, sessionSaveDir, TOKEN)
    })
  },
)

type SessionHandlerEvent = {
  type: 'read' | 'write'
  id: string
  fail: boolean
  order?: boolean
  confirmation?: boolean
}

type CustomHandlerStore = {
  server: PhpServer
  dir: string
  eventsLog: string
  controlFile: string
}

function readSessionHandlerEvents(dir: string): SessionHandlerEvent[] {
  const file = join(dir, 'events.log')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as SessionHandlerEvent)
}

function readSessionWriteEvents(dir: string): SessionHandlerEvent[] {
  return readSessionHandlerEvents(dir).filter((event) => event.type === 'write')
}

function clearSessionEvents(dir: string): void {
  rmSync(join(dir, 'events.log'), { force: true })
}

function writeSessionControl(
  dir: string,
  value: 'none' | 'fail_all' | 'fail_confirmation' | 'fail_read',
): void {
  writeFileSync(join(dir, 'control.txt'), value)
}

async function startCustomHandlerServer(context: StoreContext, name: string): Promise<CustomHandlerStore> {
  const dir = join(context.sessionSaveDir, name)
  mkdirSync(dir, { recursive: true })
  const server = await context.startServer({
    merchantToken: TOKEN,
    routerPath: sessionHandlerFixture,
    env: { PHP_TEST_SESSION_STATE_DIR: dir },
  })
  return {
    server,
    dir,
    eventsLog: join(dir, 'events.log'),
    controlFile: join(dir, 'control.txt'),
  }
}

test(
  'R2-01 custom handler pre-upstream write/read failures return 503 order_persistence_failed with zero upstream calls and clean retry',
  { skip },
  async () => {
    const snapshots = new Map<string, unknown>([
      [submissionPath(SHOP, VARIANT, SESSION_A, SUB_A), snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
    ])
    await withOrderStore(async (context) => {
      const { mock, sessionSaveDir, servers } = context
      const custom = await startCustomHandlerServer(context, 'handler-r2-pre')
      const orderRequests: RecordedRequest[] = []
      const bindings = new Map<string, Json>()
      mock.respond = (request) => {
        if (request.method === 'GET' && snapshots.has(request.url)) {
          return jsonReply(200, snapshots.get(request.url))
        }
        if (request.method === 'POST' && request.url.includes('/orders/')) {
          orderRequests.push(request)
          const match = request.url.match(/^\/shops\/([^/]+)\/orders\/([^/]+)\/confirmation$/)
          assert.ok(match, `unexpected order URL ${request.url}`)
          const [, , orderId] = match
          const existing = bindings.get(orderId)
          if (existing) return jsonReply(200, existing)
          const confirmation = confirmationFromRequest(request, { confirmedBy: 'operator-mia' })
          bindings.set(orderId, confirmation)
          return jsonReply(201, confirmation)
        }
        return jsonReply(404, { error: 'not_found' })
      }
      const jar = new CookieJar()
      const lineId = await attachLine(custom.server.url, jar, SESSION_A, SUB_A)
      const cookie = jar.get('PHPSESSID')
      assert.ok(cookie, 'expected a PHP session cookie')
      const sessionFile = join(custom.dir, `sess_${cookie}`)
      const requestsAfterAttach = mock.requests.length

      // The handler write callback fails while read/open succeed: the handler
      // may still hold the active session in memory, so PHP persistence must
      // verify durable storage before calling the service.
      clearSessionEvents(custom.dir)
      writeSessionControl(custom.dir, 'fail_all')
      const failed = await postOrder(custom.server.url, jar, {})
      assert.equal(failed.status, 503, failed.text)
      assert.equal(failed.headers.get('content-type'), 'application/json; charset=utf-8')
      assert.equal(failed.headers.get('cache-control'), 'no-store')
      assert.deepEqual(failed.body, { ok: false, error: 'order_persistence_failed' })
      assert.equal(orderRequests.length, 0)
      assert.equal(mock.requests.length, requestsAfterAttach)
      assertNoDuplicateSessionCookies(failed)
      const failedWrites = readSessionWriteEvents(custom.dir)
      assert.equal(failedWrites.length, 1)
      assert.equal(failedWrites[0].fail, true)
      assert.equal(failedWrites[0].order, true)
      assert.equal(failedWrites[0].confirmation, false)
      const rawAfterWriteFailure = readFileSync(sessionFile, 'utf8')
      assert.match(rawAfterWriteFailure, /engraving_cart_v1_/)
      assert.equal(rawAfterWriteFailure.includes('engraving_order_v1_'), false)
      assert.equal(rawAfterWriteFailure.includes('engraving_order_confirmation_v1_'), false)

      // Handler read failure also stops before any upstream request and write.
      clearSessionEvents(custom.dir)
      writeSessionControl(custom.dir, 'fail_read')
      const readFailed = await postOrder(custom.server.url, jar, {})
      assert.equal(readFailed.status, 503, readFailed.text)
      assert.deepEqual(readFailed.body, { ok: false, error: 'order_persistence_failed' })
      assert.equal(orderRequests.length, 0)
      assert.equal(mock.requests.length, requestsAfterAttach)
      const readEvents = readSessionHandlerEvents(custom.dir)
      assert.ok(readEvents.some((event) => event.type === 'read' && event.fail === true))
      assert.equal(readSessionWriteEvents(custom.dir).length, 0)
      assertNoDuplicateSessionCookies(readFailed)

      // Restore the handler and retry; a valid order is confirmed with exactly
      // two writes (persisted order id and confirmation summary) and one call.
      writeSessionControl(custom.dir, 'none')
      clearSessionEvents(custom.dir)
      const retry = await postOrder(custom.server.url, jar, {})
      assert.equal(retry.status, 200, retry.text)
      const retryBody = retry.body as Json
      assert.equal(retryBody.ok, true)
      assert.equal(retryBody.status, 201)
      const orderId = retryBody.orderId as string
      assert.match(orderId, uuidV4)
      assert.equal(orderRequests.length, 1)
      assert.equal(bindings.size, 1)
      assert.equal(orderRequests[0].url, `/shops/${SHOP}/orders/${orderId}/confirmation`)
      const expectedConfirmation = confirmationFromRequest(orderRequests[0], {
        confirmedBy: 'operator-mia',
      })
      assert.deepEqual(retryBody.lines, expectedConfirmation.lines)
      const retryWrites = readSessionWriteEvents(custom.dir)
      assert.equal(retryWrites.length, 2)
      assert.deepEqual(
        retryWrites.map((event) => [event.fail, event.order, event.confirmation]),
        [
          [false, true, false],
          [false, true, true],
        ],
      )
      const rawAfterRetry = readFileSync(sessionFile, 'utf8')
      assert.equal((rawAfterRetry.match(/engraving_order_v1_/g) ?? []).length, 1)
      assert.equal((rawAfterRetry.match(/engraving_order_confirmation_v1_/g) ?? []).length, 1)
      assert.equal(rawAfterRetry.includes(orderId), true)
      const page = await shopFetch(custom.server.url, '/', { jar })
      assert.equal(page.status, 200)
      assert.match(page.text, new RegExp(`data-order-id>${orderId}<`))
      assert.match(page.text, /ALPHA 56/)
      assert.match(page.text, new RegExp(`data-order-line="${lineId}"`))
      assertNoDuplicateSessionCookies(retry)
      assertNoPhpWarnings(servers)
      assertNoTokenOutput([failed, readFailed, retry], servers, sessionSaveDir, TOKEN)
    })
  },
)

test(
  'R2-01 custom handler post-success confirmation write failure returns 503 and retry replays the persisted order once',
  { skip },
  async () => {
    const snapshots = new Map<string, unknown>([
      [submissionPath(SHOP, VARIANT, SESSION_A, SUB_A), snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
    ])
    await withOrderStore(async (context) => {
      const { mock, sessionSaveDir, servers } = context
      const custom = await startCustomHandlerServer(context, 'handler-r2-post')
      const orderRequests: RecordedRequest[] = []
      const bindings = new Map<string, { lines: Json[]; confirmation: Json }>()
      let calls = 0
      mock.respond = (request) => {
        if (request.method === 'GET' && snapshots.has(request.url)) {
          return jsonReply(200, snapshots.get(request.url))
        }
        if (request.method === 'POST' && request.url.includes('/orders/')) {
          calls += 1
          orderRequests.push(request)
          const match = request.url.match(/^\/shops\/([^/]+)\/orders\/([^/]+)\/confirmation$/)
          assert.ok(match, `unexpected order URL ${request.url}`)
          const [, shopId, orderId] = match
          const body = JSON.parse(request.body) as { shopId: string; lines: Json[] }
          assert.equal(body.shopId, SHOP)
          const lines = sortLines(body.lines)
          const existing = bindings.get(orderId)
          if (existing) {
            assert.deepEqual(existing.lines, lines)
            return jsonReply(200, existing.confirmation)
          }
          const confirmation: Json = {
            shopId,
            orderId,
            confirmedBy: 'operator-mia',
            confirmedAt: CONFIRMED_AT,
            lines,
          }
          bindings.set(orderId, { lines, confirmation })
          return jsonReply(201, confirmation)
        }
        return jsonReply(404, { error: 'not_found' })
      }
      const jar = new CookieJar()
      const lineId = await attachLine(custom.server.url, jar, SESSION_A, SUB_A)
      const cookie = jar.get('PHPSESSID')
      assert.ok(cookie, 'expected a PHP session cookie')
      const sessionFile = join(custom.dir, `sess_${cookie}`)

      clearSessionEvents(custom.dir)
      writeSessionControl(custom.dir, 'fail_confirmation')
      const failed = await postOrder(custom.server.url, jar, {})
      assert.equal(failed.status, 503, failed.text)
      assert.deepEqual(failed.body, { ok: false, error: 'order_persistence_failed' })
      assert.equal(orderRequests.length, 1)
      assert.equal(calls, 1)
      assert.equal(bindings.size, 1)
      const firstMatch = orderRequests[0].url.match(/^\/shops\/([^/]+)\/orders\/([^/]+)\/confirmation$/)
      assert.ok(firstMatch)
      const orderId = firstMatch[2]
      assert.match(orderId, uuidV4)
      const failedWrites = readSessionWriteEvents(custom.dir)
      assert.equal(failedWrites.length, 2)
      assert.deepEqual(
        failedWrites.map((event) => [event.fail, event.order, event.confirmation]),
        [
          [false, true, false],
          [true, true, true],
        ],
      )
      const rawAfterFailure = readFileSync(sessionFile, 'utf8')
      assert.equal((rawAfterFailure.match(/engraving_order_v1_/g) ?? []).length, 1)
      assert.equal(rawAfterFailure.includes('engraving_order_confirmation_v1_'), false)
      assert.equal(rawAfterFailure.includes(orderId), true)

      // Before retry, the stored order id exists but no confirmation summary
      // is rendered because the confirmation write never persisted.
      const pageBefore = await shopFetch(custom.server.url, '/', { jar })
      assert.equal(pageBefore.status, 200)
      assert.equal(lineCountInPage(pageBefore.text), 1)
      assert.match(pageBefore.text, /ALPHA 56/)
      assert.match(pageBefore.text, /data-order-confirmation hidden/)
      assert.doesNotMatch(pageBefore.text, /Confirmed order<\/h3>/)
      assert.doesNotMatch(pageBefore.text, new RegExp(orderId))

      writeSessionControl(custom.dir, 'none')
      clearSessionEvents(custom.dir)
      const retry = await postOrder(custom.server.url, jar, {})
      assert.equal(retry.status, 200, retry.text)
      const retryBody = retry.body as Json
      assert.deepEqual(Object.keys(retryBody).sort(), [
        'confirmedAt',
        'confirmedBy',
        'lines',
        'ok',
        'orderId',
        'status',
      ])
      assert.equal(retryBody.ok, true)
      assert.equal(retryBody.status, 200)
      assert.equal(retryBody.orderId, orderId)
      assert.equal(retryBody.confirmedBy, 'operator-mia')
      assert.equal(retryBody.confirmedAt, CONFIRMED_AT)
      assert.deepEqual(
        retryBody.lines,
        sortLines([
          {
            orderLineId: lineId,
            submissionId: SUB_A,
            variantId: VARIANT,
            sessionId: SESSION_A,
            revisionId: REVISION,
          },
        ]),
      )
      assert.equal(calls, 2)
      assert.equal(orderRequests.length, 2)
      assert.equal(orderRequests[1].url, `/shops/${SHOP}/orders/${orderId}/confirmation`)
      assert.equal(bindings.size, 1)
      const retryWrites = readSessionWriteEvents(custom.dir)
      assert.equal(retryWrites.length, 2)
      assert.deepEqual(
        retryWrites.map((event) => [event.fail, event.order, event.confirmation]),
        [
          [false, true, false],
          [false, true, true],
        ],
      )

      // An unchanged replay also persists the same mapping with exactly two writes.
      clearSessionEvents(custom.dir)
      const replay = await postOrder(custom.server.url, jar, {})
      assert.equal(replay.status, 200, replay.text)
      const replayBody = replay.body as Json
      assert.equal(replayBody.ok, true)
      assert.equal(replayBody.status, 200)
      assert.equal(replayBody.orderId, orderId)
      assert.equal(replayBody.confirmedAt, CONFIRMED_AT)
      assert.equal(calls, 3)
      assert.equal(orderRequests.length, 3)
      assert.equal(orderRequests[2].url, `/shops/${SHOP}/orders/${orderId}/confirmation`)
      assert.equal(bindings.size, 1)
      const replayWrites = readSessionWriteEvents(custom.dir)
      assert.equal(replayWrites.length, 2)
      assert.ok(replayWrites.every((event) => event.fail === false))

      const rawFinal = readFileSync(sessionFile, 'utf8')
      assert.equal((rawFinal.match(/engraving_order_v1_/g) ?? []).length, 1)
      assert.equal((rawFinal.match(/engraving_order_confirmation_v1_/g) ?? []).length, 1)
      assert.equal(rawFinal.includes(orderId), true)

      const page = await shopFetch(custom.server.url, '/', { jar })
      assert.equal(page.status, 200)
      assert.match(page.text, new RegExp(`data-order-id>${orderId}<`))
      assert.match(page.text, /Confirmed order<\/h3>/)
      assert.match(page.text, /ALPHA 56/)
      assertNoDuplicateSessionCookies(failed)
      assertNoDuplicateSessionCookies(retry)
      assertNoDuplicateSessionCookies(replay)
      assertNoPhpWarnings(servers)
      assertNoTokenOutput([failed, pageBefore, retry, replay, page], servers, sessionSaveDir, TOKEN)
    })
  },
)

test(
  'R2-01 custom handler post-commit read failure returns 503 without false success and retry replays the same order',
  { skip },
  async () => {
    const snapshots = new Map<string, unknown>([
      [submissionPath(SHOP, VARIANT, SESSION_A, SUB_A), snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
    ])
    await withOrderStore(async (context) => {
      const { mock, sessionSaveDir, servers } = context
      const custom = await startCustomHandlerServer(context, 'handler-r2-read')
      const orderRequests: RecordedRequest[] = []
      const bindings = new Map<string, { lines: Json[]; confirmation: Json }>()
      let calls = 0
      mock.respond = (request) => {
        if (request.method === 'GET' && snapshots.has(request.url)) {
          return jsonReply(200, snapshots.get(request.url))
        }
        if (request.method === 'POST' && request.url.includes('/orders/')) {
          calls += 1
          orderRequests.push(request)
          const match = request.url.match(/^\/shops\/([^/]+)\/orders\/([^/]+)\/confirmation$/)
          assert.ok(match, `unexpected order URL ${request.url}`)
          const [, shopId, orderId] = match
          const body = JSON.parse(request.body) as { shopId: string; lines: Json[] }
          const lines = sortLines(body.lines)
          const existing = bindings.get(orderId)
          if (existing) {
            assert.deepEqual(existing.lines, lines)
            return jsonReply(200, existing.confirmation)
          }
          const confirmation: Json = {
            shopId,
            orderId,
            confirmedBy: 'operator-mia',
            confirmedAt: CONFIRMED_AT,
            lines,
          }
          bindings.set(orderId, { lines, confirmation })
          if (calls === 1) {
            // After the service commit, make PHP fail reopening the session to
            // store the confirmation summary.
            writeSessionControl(custom.dir, 'fail_read')
          }
          return jsonReply(201, confirmation)
        }
        return jsonReply(404, { error: 'not_found' })
      }
      const jar = new CookieJar()
      const lineId = await attachLine(custom.server.url, jar, SESSION_A, SUB_A)
      const cookie = jar.get('PHPSESSID')
      assert.ok(cookie, 'expected a PHP session cookie')
      const sessionFile = join(custom.dir, `sess_${cookie}`)

      clearSessionEvents(custom.dir)
      writeSessionControl(custom.dir, 'none')
      const failed = await postOrder(custom.server.url, jar, {})
      assert.equal(failed.status, 503, failed.text)
      assert.deepEqual(failed.body, { ok: false, error: 'order_persistence_failed' })
      assert.equal(orderRequests.length, 1)
      assert.equal(calls, 1)
      assert.equal(bindings.size, 1)
      const firstMatch = orderRequests[0].url.match(/^\/shops\/([^/]+)\/orders\/([^/]+)\/confirmation$/)
      assert.ok(firstMatch)
      const orderId = firstMatch[2]
      assert.match(orderId, uuidV4)
      const failedWrites = readSessionWriteEvents(custom.dir)
      assert.equal(failedWrites.length, 1)
      assert.equal(failedWrites[0].fail, false)
      assert.equal(failedWrites[0].order, true)
      assert.equal(failedWrites[0].confirmation, false)
      assert.ok(
        readSessionHandlerEvents(custom.dir).some((event) => event.type === 'read' && event.fail === true),
      )
      const rawAfterFailure = readFileSync(sessionFile, 'utf8')
      assert.equal(rawAfterFailure.includes(orderId), true)
      assert.equal(rawAfterFailure.includes('engraving_order_confirmation_v1_'), false)

      writeSessionControl(custom.dir, 'none')
      clearSessionEvents(custom.dir)
      const retry = await postOrder(custom.server.url, jar, {})
      assert.equal(retry.status, 200, retry.text)
      const retryBody = retry.body as Json
      assert.equal(retryBody.ok, true)
      assert.equal(retryBody.status, 200)
      assert.equal(retryBody.orderId, orderId)
      assert.equal(retryBody.confirmedBy, 'operator-mia')
      assert.equal(retryBody.confirmedAt, CONFIRMED_AT)
      assert.deepEqual(
        retryBody.lines,
        sortLines([
          {
            orderLineId: lineId,
            submissionId: SUB_A,
            variantId: VARIANT,
            sessionId: SESSION_A,
            revisionId: REVISION,
          },
        ]),
      )
      assert.equal(calls, 2)
      assert.equal(orderRequests.length, 2)
      assert.equal(orderRequests[1].url, `/shops/${SHOP}/orders/${orderId}/confirmation`)
      assert.equal(bindings.size, 1)
      const retryWrites = readSessionWriteEvents(custom.dir)
      assert.equal(retryWrites.length, 2)
      assert.deepEqual(
        retryWrites.map((event) => [event.fail, event.order, event.confirmation]),
        [
          [false, true, false],
          [false, true, true],
        ],
      )
      const rawFinal = readFileSync(sessionFile, 'utf8')
      assert.equal((rawFinal.match(/engraving_order_v1_/g) ?? []).length, 1)
      assert.equal((rawFinal.match(/engraving_order_confirmation_v1_/g) ?? []).length, 1)
      const page = await shopFetch(custom.server.url, '/', { jar })
      assert.equal(page.status, 200)
      assert.match(page.text, new RegExp(`data-order-id>${orderId}<`))
      assert.match(page.text, /ALPHA 56/)
      assertNoDuplicateSessionCookies(failed)
      assertNoDuplicateSessionCookies(retry)
      assertNoPhpWarnings(servers)
      assertNoTokenOutput([failed, retry], servers, sessionSaveDir, TOKEN)
    })
  },
)
