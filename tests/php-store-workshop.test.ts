import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  CookieJar,
  createEmbedDist,
  findPhp,
  listPhpFiles,
  MockService,
  shopFetch,
  startPhpServer,
  type PhpServer,
  type RecordedRequest,
} from './php-store-helpers.ts'

const runtime = findPhp()
const skip = 'reason' in runtime ? runtime.reason : false
const phpPath = 'path' in runtime ? runtime.path : ''

const SHOP = 'workshop-a'
const SHOP_B = 'workshop-b'
const VARIANT = 'ring-56t'
const OTHER_VARIANT_ID = 'ring-50t'
const ORDER_ID = '77777777-8888-4999-8aaa-bbbbbbbbbbbb'
const OTHER_ORDER_ID = '99999999-aaaa-4bbb-8ccc-dddddddddddd'
const REVISION = '88888888-9999-4aaa-8bbb-cccccccccccc'
const SESSION = '11111111-2222-4333-8444-555555555555'
const SUBMISSION = '55555555-6666-4777-8888-999999999999'
const TOKEN = 'SYNTH_PHP_WORKSHOP_SECRET_TOKEN_59'
const CONFIRMED_AT = '2026-12-25T10:11:12.000Z'
const PUBLISHED_AT = '2026-12-24T12:05:00.000Z'
const CREATED_AT = '2026-12-24T12:00:00.000Z'

type Json = Record<string, unknown>

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

function workshopLine(overrides: Json = {}): Json {
  const line: Json = {
    orderLineId: 'line-a',
    submissionId: SUBMISSION,
    sessionId: SESSION,
    variantId: VARIANT,
    revisionId: REVISION,
    name: 'ALPHA 56',
    finishId: 'satin',
    finish: { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
    targetLayerId: 'caption',
    submissionCreatedAt: CREATED_AT,
    variant: { id: VARIANT, name: 'PASS QUEST 56T four-bolt AERO' },
    face: { id: 'pictured-front', name: 'Pictured face' },
    revision: {
      revisionId: REVISION,
      publishedBy: 'operator-mia',
      publishedAt: PUBLISHED_AT,
      contentSha256: 'a'.repeat(64),
      assetsSha256: 'b'.repeat(64),
    },
    preview: {
      targetLayerId: 'caption',
      name: 'ALPHA 56',
      placement: {
        layerId: 'caption',
        x: 1,
        y: -85,
        rotation: 0,
        size: 10,
        curved: true,
        direction: 'up',
        radius: 85,
        spacing: 0.4,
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
    itemFit: {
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
    },
    machineFit: { status: 'unknown', advisory: true, reviewRequired: false },
    reproducible: true,
    reproductionIssues: [],
    productionOutputAllowed: true,
    ...overrides,
  }
  if (!Object.prototype.hasOwnProperty.call(overrides, 'preview') && typeof overrides.name === 'string') {
    line.preview = { ...(line.preview as Json), name: overrides.name }
  }
  return line
}

function workshopResponse(orderId = ORDER_ID, overrides: Json = {}): Json {
  return {
    shopId: SHOP,
    orderId,
    confirmedBy: 'operator-mia',
    confirmedAt: CONFIRMED_AT,
    status: 'ready',
    productionOutputAllowed: true,
    machineReviewRequired: false,
    lines: [workshopLine()],
    ...overrides,
  }
}

function jsonReply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }
}

function snapshotJson(name = 'ALPHA 56'): Json {
  return {
    submissionId: SUBMISSION,
    shopId: SHOP,
    variantId: VARIANT,
    sessionId: SESSION,
    revisionId: REVISION,
    targetLayerId: 'caption',
    name,
    finishId: 'satin',
    finish: { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
    createdAt: CREATED_AT,
    contentSha256: 'c'.repeat(64),
    content: {},
    preview: {
      targetLayerId: 'caption',
      name,
      placement: {
        layerId: 'caption',
        x: 1,
        y: -85,
        rotation: 0,
        size: 10,
        curved: true,
        direction: 'up',
        radius: 85,
        spacing: 0.4,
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

type StoreContext = {
  shopUrl: string
  mock: MockService
  sessionSaveDir: string
  servers: PhpServer[]
  startServer: (options?: {
    shopId?: string
    variantId?: string
    merchantToken?: string | null
  }) => Promise<PhpServer>
}

async function withWorkshopStore(
  run: (context: StoreContext) => Promise<void>,
  initial: { merchantToken?: string | null } = { merchantToken: TOKEN },
): Promise<void> {
  const mock = new MockService()
  const dist = createEmbedDist()
  const sessionSaveDir = mkdtempSync(join(tmpdir(), 'engraving-php-workshop-'))
  await mock.start()
  const servers: PhpServer[] = []
  const startServer = async (
    options: {
      shopId?: string
      variantId?: string
      merchantToken?: string | null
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
  assert.equal(cookies.length, 0, `unexpected Set-Cookie headers: ${JSON.stringify(cookies)}`)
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
  for (const entry of readdirSync(sessionSaveDir)) {
    const content = readFileSync(join(sessionSaveDir, entry))
    assert.equal(content.includes(Buffer.from(token, 'utf8')), false)
  }
}

function assertHtmlPage(response: { status: number; headers: Headers }, status: number, label = ''): void {
  assert.equal(response.status, status, label)
  assert.equal(response.headers.get('content-type'), 'text/html; charset=UTF-8', label)
  assert.equal(response.headers.get('cache-control'), 'no-store', label)
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff', label)
  assert.equal(response.headers.get('referrer-policy'), 'same-origin', label)
  assertNoDuplicateSessionCookies(response)
}

function workshopPagePath(orderId = ORDER_ID): string {
  return `/workshop.php?orderId=${encodeURIComponent(orderId)}`
}

const allowedTags = new Set([
  'html',
  'head',
  'meta',
  'title',
  'link',
  'body',
  'main',
  'header',
  'p',
  'h1',
  'h2',
  'h3',
  'code',
  'strong',
  'time',
  'section',
  'div',
  'article',
  'span',
  'br',
  'ul',
  'li',
  'svg',
  'g',
  'path',
  'a',
])

function assertReadOnlyInertHtml(html: string, label = '', requireSvg = true): void {
  const tagMatches = [...html.matchAll(/<\/?[^>]*>/g)]
  for (const tagMatch of tagMatches) {
    const tagText = tagMatch[0]
    // Walk actual tag characters outside quoted attribute values so escaped
    // payload text inside an attribute cannot hide an injected event handler.
    let quote: string | null = null
    let outside = ''
    for (const character of tagText) {
      if (quote !== null) {
        if (character === quote) quote = null
        continue
      }
      if (character === '"' || character === "'") {
        quote = character
        continue
      }
      outside += character
    }
    assert.equal(/\son[a-z]+\s*=/i.test(outside), false, `${label}: event attribute not allowed`)
    assert.equal(quote, null, `${label}: unbalanced attribute quote`)
  }
  const tags = [...html.matchAll(/<\/?([A-Za-z0-9:-]+)(?:\s[^>]*)?>/g)].map((match) => match[1].toLowerCase())
  for (const tag of tags) {
    assert.ok(allowedTags.has(tag), `${label}: unexpected tag <${tag}>`)
  }
  assert.equal(/<script/i.test(html), false, `${label}: script tag not allowed`)
  assert.equal(/<form/i.test(html), false, `${label}: form not allowed`)
  assert.equal(/<button/i.test(html), false, `${label}: button not allowed`)
  assert.equal(/<input/i.test(html), false, `${label}: input not allowed`)
  assert.equal(/<textarea/i.test(html), false, `${label}: textarea not allowed`)
  assert.equal(/<select/i.test(html), false, `${label}: select not allowed`)
  assert.equal(/javascript:/i.test(html), false, `${label}: javascript URL not allowed`)
  // Read-only export anchors are the only permitted links on the workshop page.
  // Each must be a safe same-origin download for a validated order/line/format.
  const anchors = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)]
  assert.equal((html.match(/<a\b/g) ?? []).length, anchors.length, `${label}: unclosed anchor`)
  assert.equal((html.match(/<\/a>/g) ?? []).length, anchors.length, `${label}: stray closing anchor`)
  const anchorHrefs: string[] = []
  for (const anchor of anchors) {
    const attributesText = anchor[1]
    const attributes = new Map<string, string | null>()
    const attributePattern = /\s+([A-Za-z_:][A-Za-z0-9_.:-]*)(?:="([^"]*)")?/g
    let consumed = 0
    for (const match of attributesText.matchAll(attributePattern)) {
      assert.equal(match.index, consumed, `${label}: malformed anchor attributes`)
      consumed = match.index! + match[0].length
      assert.equal(attributes.has(match[1]), false, `${label}: duplicate anchor attribute ${match[1]}`)
      attributes.set(match[1], match[2] ?? null)
    }
    assert.equal(consumed, attributesText.length, `${label}: malformed anchor attributes`)
    for (const name of attributes.keys()) {
      assert.ok(
        ['class', 'data-export-link', 'href', 'download'].includes(name),
        `${label}: unsafe anchor attribute ${name}`,
      )
    }
    const exportFormat = attributes.get('data-export-link')
    assert.ok(exportFormat === 'svg' || exportFormat === 'pdf', `${label}: missing export link type`)
    const href = attributes.get('href')
    assert.ok(typeof href === 'string', `${label}: export link missing href`)
    const hrefMatch =
      /^\/workshop\.php\?orderId=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})&amp;lineId=([A-Za-z0-9._~-]{1,200})&amp;export=(svg|pdf)$/.exec(
        href,
      )
    assert.ok(hrefMatch, `${label}: unsafe export href ${href}`)
    assert.equal(/^\.+$/.test(hrefMatch[2]), false, `${label}: dot-only export line id`)
    assert.equal(hrefMatch[3], exportFormat, `${label}: export link format mismatch`)
    assert.equal(attributes.get('download'), null, `${label}: export link must be a download`)
    assert.equal(anchor[2].includes('<'), false, `${label}: anchor text contains markup`)
    const expectedText = exportFormat === 'svg' ? 'Download SVG artwork' : 'Download placement PDF (1:1)'
    assert.equal(anchor[2], expectedText, `${label}: unexpected export link text`)
    anchorHrefs.push(href)
  }
  const hrefs = [...html.matchAll(/\bhref="([^"]*)"/g)].map((match) => match[1])
  assert.equal(hrefs.length, 1 + anchorHrefs.length, `${label}: unexpected href count`)
  assert.equal(hrefs[0], '/store.css', `${label}: only stylesheet link and export anchors allowed`)
  assert.deepEqual(hrefs.slice(1), anchorHrefs, `${label}: unexpected href target`)
  const svgTags = [...html.matchAll(/<(svg|g|path)\b[^>]*>/g)]
  if (requireSvg) {
    assert.ok(svgTags.length >= 3, `${label}: expected inert preview SVG tags`)
  } else {
    assert.equal(svgTags.length, 0, `${label}: unexpected preview SVG tags`)
  }
  for (const tag of svgTags) {
    const name = tag[1].toLowerCase()
    const attrs = Object.keys(
      Object.fromEntries(
        [...tag[0].matchAll(/\s([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*"/g)].map((match) => [match[1], true]),
      ),
    )
    const allowedAttrs: Record<string, string[]> = {
      svg: ['class', 'xmlns', 'viewBox', 'role', 'aria-label'],
      g: ['fill'],
      path: ['d'],
    }
    assert.deepEqual([...attrs].sort(), [...allowedAttrs[name]].sort(), `${label}: ${tag[0]}`)
  }
}

test(
  'workshop endpoint enforces GET, orderId validation, token configuration and exact server-side service call',
  { skip },
  async () => {
    await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers, startServer }) => {
      const responses: Array<{ text: string; headers: Headers }> = []
      const workshopRequests: RecordedRequest[] = []
      mock.respond = (request) => {
        if (request.method === 'GET' && /\/orders\/[^/]+\/workshop$/.test(request.url)) {
          workshopRequests.push(request)
          const orderId = request.url.match(/\/orders\/([^/]+)\/workshop$/)?.[1] ?? ORDER_ID
          return jsonReply(200, workshopResponse(orderId))
        }
        return jsonReply(404, { error: 'not_found' })
      }

      const localCases: Array<{
        label: string
        run: () => Promise<Awaited<ReturnType<typeof shopFetch>>>
        status: number
        allow?: string
      }> = [
        {
          label: 'POST method',
          run: () => shopFetch(shopUrl, workshopPagePath(), { method: 'POST' }),
          status: 405,
          allow: 'GET',
        },
        {
          label: 'PUT method',
          run: () => shopFetch(shopUrl, workshopPagePath(), { method: 'PUT' }),
          status: 405,
          allow: 'GET',
        },
        {
          label: 'DELETE method',
          run: () => shopFetch(shopUrl, workshopPagePath(), { method: 'DELETE' }),
          status: 405,
          allow: 'GET',
        },
        {
          label: 'OPTIONS method',
          run: () => shopFetch(shopUrl, workshopPagePath(), { method: 'OPTIONS' }),
          status: 405,
          allow: 'GET',
        },
        {
          label: 'HEAD method',
          run: () => shopFetch(shopUrl, workshopPagePath(), { method: 'HEAD' }),
          status: 405,
          allow: 'GET',
        },
        {
          label: 'missing orderId',
          run: () => shopFetch(shopUrl, '/workshop.php'),
          status: 400,
        },
        {
          label: 'empty orderId',
          run: () => shopFetch(shopUrl, '/workshop.php?orderId='),
          status: 400,
        },
        {
          label: 'malformed orderId',
          run: () => shopFetch(shopUrl, '/workshop.php?orderId=not-a-uuid'),
          status: 400,
        },
        {
          label: 'long orderId',
          run: () => shopFetch(shopUrl, `/workshop.php?orderId=${'a'.repeat(37)}`),
          status: 400,
        },
        {
          label: 'orderId with suffix',
          run: () => shopFetch(shopUrl, `/workshop.php?orderId=${ORDER_ID}x`),
          status: 400,
        },
        {
          label: 'orderId NUL',
          run: () => shopFetch(shopUrl, `/workshop.php?orderId=${ORDER_ID}%00`),
          status: 400,
        },
        {
          label: 'orderId array',
          run: () => shopFetch(shopUrl, `/workshop.php?orderId[]=${ORDER_ID}`),
          status: 400,
        },
        {
          label: 'orderId whitespace',
          run: () => shopFetch(shopUrl, '/workshop.php?orderId=%20'),
          status: 400,
        },
      ]
      for (const entry of localCases) {
        const response = await entry.run()
        responses.push(response)
        assertHtmlPage(response, entry.status, entry.label)
        if (entry.allow) assert.equal(response.headers.get('allow'), entry.allow, entry.label)
        assert.equal(response.headers.get('set-cookie'), null, entry.label)
        if (entry.status !== 405) assert.match(response.text, /Storefront example/, entry.label)
      }
      assert.equal(workshopRequests.length, 0, 'local validation must not call the service')

      for (const [label, merchantToken] of [
        ['missing token', undefined],
        ['blank token', '   '],
        ['control token', 'bad\u0001token'],
      ] as Array<[string, string | undefined]>) {
        const unconfigured = await startServer(merchantToken === undefined ? {} : { merchantToken })
        const response = await shopFetch(unconfigured.url, workshopPagePath())
        responses.push(response)
        assertHtmlPage(response, 503, label)
        assert.match(response.text, /not configured on this server/i, label)
        assert.match(response.text, /MERCHANT_TOKEN/, label)
      }
      assert.equal(workshopRequests.length, 0, 'unconfigured token must not call the service')

      // Valid uppercase UUID normalizes to lowercase and forwards server-only Bearer auth.
      const called = await shopFetch(shopUrl, workshopPagePath(ORDER_ID.toUpperCase()), {
        headers: {
          authorization: 'Bearer browser-secret-token',
          cookie: 'PHPSESSID=shopper-secret; theme=dark',
          origin: 'http://127.0.0.1:9999',
          referer: 'http://127.0.0.1:9999/page',
          'x-forwarded-for': '203.0.113.5',
          'x-custom': 'should-not-forward',
          'user-agent': 'BrowserAgent/1.0',
        },
      })
      responses.push(called)
      assertHtmlPage(called, 200)
      assert.equal(called.headers.get('set-cookie'), null)
      assert.equal(called.text.includes(TOKEN), false)
      assert.equal(workshopRequests.length, 1)
      const upstream = workshopRequests[0]
      assert.equal(upstream.method, 'GET')
      assert.equal(upstream.url, `/shops/${SHOP}/orders/${ORDER_ID}/workshop`)
      assert.equal(upstream.headers.authorization, `Bearer ${TOKEN}`)
      assert.equal(upstream.headers.accept, 'application/json')
      assert.equal(upstream.headers['content-type'], undefined)
      assert.equal(upstream.headers.cookie, undefined)
      assert.equal(upstream.headers.origin, undefined)
      assert.equal(upstream.headers.referer, undefined)
      assert.equal(upstream.headers['x-forwarded-for'], undefined)
      assert.equal(upstream.headers['x-custom'], undefined)
      assert.equal(upstream.headers['user-agent'] !== 'BrowserAgent/1.0', true)
      assert.equal(upstream.body, '')
      assert.equal(JSON.stringify(upstream.headers).includes('SHOPPER'), false)

      // The 32 MiB response cap rejects oversized upstream bodies safely.
      mock.respond = () => ({
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: Buffer.alloc(32 * 1024 * 1024 + 16, 65),
      })
      const oversized = await shopFetch(shopUrl, workshopPagePath())
      responses.push(oversized)
      assertHtmlPage(oversized, 502)
      assert.match(oversized.text, /could not be reached/i)

      // Upstream error statuses and malformed success responses map to allowlisted pages.
      const marker = 'UPSTREAM_ERROR_MARKER'
      const failureCases: Array<{
        label: string
        reply: () =>
          | ReturnType<typeof jsonReply>
          | { destroy: true }
          | { status: number; headers: Record<string, string>; body: Buffer | string }
        status: number
      }> = [
        {
          label: '404 order_not_found',
          reply: () => jsonReply(404, { error: 'order_not_found' }),
          status: 404,
        },
        {
          label: '404 other error',
          reply: () => jsonReply(404, { error: 'not_found', marker }),
          status: 502,
        },
        {
          label: '404 malformed body',
          reply: () => jsonReply(404, 'not-json'),
          status: 502,
        },
        {
          label: '404 array body',
          reply: () => jsonReply(404, [marker]),
          status: 502,
        },
        {
          label: '401 unauthorized',
          reply: () => jsonReply(401, { error: 'unauthorized', marker }),
          status: 502,
        },
        {
          label: '403 forbidden',
          reply: () => jsonReply(403, { error: 'forbidden', marker }),
          status: 502,
        },
        {
          label: '500 internal_error',
          reply: () => jsonReply(500, { error: 'internal_error', marker }),
          status: 502,
        },
        {
          label: '503 service_unavailable',
          reply: () => jsonReply(503, { error: 'service_unavailable', marker }),
          status: 502,
        },
        {
          label: 'redirect not followed',
          reply: () => ({
            status: 302,
            headers: { location: 'http://127.0.0.1:1/redirected', 'content-type': 'text/plain' },
            body: marker,
          }),
          status: 502,
        },
        {
          label: 'success malformed JSON',
          reply: () => jsonReply(200, `not-json-${marker}`),
          status: 502,
        },
        {
          label: 'success empty body',
          reply: () => ({ status: 200, headers: { 'content-type': 'application/json' }, body: '' }),
          status: 502,
        },
        {
          label: 'success JSON array',
          reply: () => jsonReply(200, [workshopResponse()]),
          status: 502,
        },
        {
          label: 'success JSON string',
          reply: () => jsonReply(200, '"text"'),
          status: 502,
        },
        {
          label: 'success JSON number',
          reply: () => jsonReply(200, '42'),
          status: 502,
        },
        {
          label: 'success BOM JSON',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: `\uFEFF${JSON.stringify(workshopResponse())}`,
          }),
          status: 502,
        },
        {
          label: 'success HTML body',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'text/html' },
            body: `<html>${marker}</html>`,
          }),
          status: 502,
        },
        {
          label: 'network failure',
          reply: () => ({ destroy: true }),
          status: 502,
        },
      ]
      mock.respond = () => jsonReply(200, workshopResponse())
      for (const entry of failureCases) {
        mock.respond = (request) => {
          workshopRequests.push(request)
          return entry.reply() as ReturnType<typeof jsonReply>
        }
        const before: number = workshopRequests.length
        const response = await shopFetch(shopUrl, workshopPagePath())
        responses.push(response)
        assertHtmlPage(response, entry.status, entry.label)
        assert.equal(response.text.includes(marker), false, entry.label)
        if (entry.status === 404) assert.match(response.text, /Order not found\./, entry.label)
        assert.equal(workshopRequests.length, before + 1, entry.label)
        const upstream = workshopRequests.at(-1)!
        assert.equal(upstream.url, `/shops/${SHOP}/orders/${ORDER_ID}/workshop`, entry.label)
        assert.equal(upstream.headers.authorization, `Bearer ${TOKEN}`, entry.label)
      }

      assertNoDuplicateSessionCookies(called)
      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

test(
  'workshop response validation rejects malformed, mismatched and inconsistent payloads safely',
  { skip },
  async () => {
    await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
      const responses: Array<{ text: string; headers: Headers }> = []
      const marker = 'LEAK_MARKER_WORKSHOP'
      const cases: Array<{ label: string; mutate: (payload: Json) => unknown }> = []
      const add = (label: string, mutate: (payload: Json) => void) => {
        cases.push({ label, mutate })
      }
      const lineOf = (payload: Json): Json => {
        const lines = payload.lines as Json[]
        return lines[0]
      }
      const mutatePlacement = (payload: Json, mutate: (placement: Json) => void) => {
        const placement = (lineOf(payload).preview as Json).placement as Json
        mutate(placement)
      }
      const mutatePreviewLayer = (payload: Json, mutate: (layer: Json) => void) => {
        const layers = (lineOf(payload).preview as Json).layers as Json[]
        mutate(layers[0])
      }
      const mutateFitLayer = (payload: Json, mutate: (layer: Json) => void) => {
        const layers = (lineOf(payload).itemFit as Json).layers as Json[]
        mutate(layers[0])
      }
      const mutateRevision = (payload: Json, mutate: (revision: Json) => void) => {
        mutate(lineOf(payload).revision as Json)
      }

      add('missing shopId', (payload) => {
        delete payload.shopId
      })
      add('wrong shopId', (payload) => {
        payload.shopId = SHOP_B
      })
      add('non-string shopId', (payload) => {
        payload.shopId = 7
      })
      add('missing orderId', (payload) => {
        delete payload.orderId
      })
      add('invalid orderId', (payload) => {
        payload.orderId = 'not-a-uuid'
      })
      add('different orderId', (payload) => {
        payload.orderId = OTHER_ORDER_ID
      })
      add('non-string orderId', (payload) => {
        payload.orderId = null
      })
      add('missing confirmedBy', (payload) => {
        delete payload.confirmedBy
      })
      add('blank confirmedBy', (payload) => {
        payload.confirmedBy = '   '
      })
      add('control confirmedBy', (payload) => {
        payload.confirmedBy = `mia${marker}\u0001ops`
      })
      add('non-string confirmedBy', (payload) => {
        payload.confirmedBy = 5
      })
      add('too long confirmedBy', (payload) => {
        payload.confirmedBy = 'x'.repeat(1025)
      })
      add('missing confirmedAt', (payload) => {
        delete payload.confirmedAt
      })
      add('invalid confirmedAt', (payload) => {
        payload.confirmedAt = 'not-a-time'
      })
      add('control confirmedAt', (payload) => {
        payload.confirmedAt = `${CONFIRMED_AT}\u0007`
      })
      add('too long confirmedAt', (payload) => {
        payload.confirmedAt = `${CONFIRMED_AT}${' '.repeat(70)}`
      })
      add('invalid status', (payload) => {
        payload.status = 'maybe'
      })
      add('missing status', (payload) => {
        delete payload.status
      })
      add('non-boolean productionOutputAllowed', (payload) => {
        payload.productionOutputAllowed = 'true'
      })
      add('ready with production disabled', (payload) => {
        payload.status = 'ready'
        payload.productionOutputAllowed = false
      })
      add('hold with production allowed', (payload) => {
        payload.status = 'hold_review'
        payload.productionOutputAllowed = true
      })
      add('missing machineReviewRequired', (payload) => {
        delete payload.machineReviewRequired
      })
      add('non-boolean machineReviewRequired', (payload) => {
        payload.machineReviewRequired = 1
      })
      add('machineReviewRequired true without conflict', (payload) => {
        payload.machineReviewRequired = true
      })
      add('machineReviewRequired false with outside conflict', (payload) => {
        const line = lineOf(payload)
        line.machineFit = { status: 'outside', advisory: true, reviewRequired: true }
        payload.machineReviewRequired = false
      })
      add('missing lines', (payload) => {
        delete payload.lines
      })
      add('lines null', (payload) => {
        payload.lines = null
      })
      add('lines object', (payload) => {
        payload.lines = { first: workshopLine() }
      })
      add('lines empty', (payload) => {
        payload.lines = []
      })
      add('lines too many', (payload) => {
        payload.lines = Array.from({ length: 101 }, (_, index) =>
          workshopLine({ orderLineId: `line-${index}` }),
        )
      })
      add('line non-object', (payload) => {
        payload.lines = ['line']
      })
      add('missing orderLineId', (payload) => {
        delete lineOf(payload).orderLineId
      })
      add('dot-only orderLineId', (payload) => {
        lineOf(payload).orderLineId = '..'
      })
      add('slash orderLineId', (payload) => {
        lineOf(payload).orderLineId = 'bad/id'
      })
      add('too long orderLineId', (payload) => {
        lineOf(payload).orderLineId = 'x'.repeat(201)
      })
      add('duplicate orderLineId', (payload) => {
        ;(payload.lines as Json[]).push(workshopLine())
      })
      add('invalid submissionId', (payload) => {
        lineOf(payload).submissionId = 'not-uuid'
      })
      add('invalid sessionId', (payload) => {
        lineOf(payload).sessionId = 'not-uuid'
      })
      add('invalid revisionId', (payload) => {
        lineOf(payload).revisionId = 'not-uuid'
      })
      add('missing name key', (payload) => {
        delete lineOf(payload).name
      })
      add('empty name', (payload) => {
        lineOf(payload).name = ''
      })
      add('blank name', (payload) => {
        lineOf(payload).name = '   '
      })
      add('NUL in name', (payload) => {
        lineOf(payload).name = `ALPHA${marker}\u0000`
      })
      add('NUL in preview name', (payload) => {
        ;(lineOf(payload).preview as Json).name = `ALPHA\u0000${marker}`
      })
      add('NUL in targetLayerId', (payload) => {
        lineOf(payload).targetLayerId = `caption\u0000${marker}`
      })
      add('NUL in preview path', (payload) => {
        mutatePreviewLayer(payload, (layer) => {
          layer.paths = [`M0 0Z\u0000${marker}`]
        })
      })
      add('NUL in fit error', (payload) => {
        mutateFitLayer(payload, (layer) => {
          layer.error = `bad\u0000${marker}`
        })
      })
      add('NUL in variant name', (payload) => {
        lineOf(payload).variant = { id: VARIANT, name: `Variant\u0000${marker}` }
      })
      add('NUL in finish name', (payload) => {
        lineOf(payload).finish = { id: 'satin', name: `Satin\u0000${marker}`, color: '#A9B4C0' }
      })
      add('NUL in finish color', (payload) => {
        lineOf(payload).finish = { id: 'satin', name: 'Satin silver', color: `#A9B4C0\u0000${marker}` }
      })
      add('NUL in finishId', (payload) => {
        const finishId = `satin\u0000${marker}`
        lineOf(payload).finishId = finishId
        lineOf(payload).finish = { id: finishId, name: 'Satin silver', color: '#A9B4C0' }
      })
      add('NUL in blocker message', (payload) => {
        ;(lineOf(payload).itemFit as Json).blockers = [
          {
            code: 'edit-rejected',
            editIndex: 0,
            editType: 'move',
            reason: 'permission',
            message: `bad\u0000${marker}`,
            layerId: 'caption',
          },
        ]
      })
      add('NUL in affected char', (payload) => {
        ;(lineOf(payload).itemFit as Json).affectedLetters = [
          { layerId: 'caption', index: 0, char: `A\u0000`, outside: 'M0 0Z' },
        ]
      })
      add('NUL in affected outside', (payload) => {
        ;(lineOf(payload).itemFit as Json).affectedLetters = [
          { layerId: 'caption', index: 0, char: 'A', outside: `M0 0Z\u0000${marker}` },
        ]
      })
      add('non-string name', (payload) => {
        lineOf(payload).name = 7
      })
      add('too long name', (payload) => {
        lineOf(payload).name = 'x'.repeat(2049)
      })
      add('missing finishId key', (payload) => {
        delete lineOf(payload).finishId
      })
      add('empty finishId', (payload) => {
        lineOf(payload).finishId = ''
      })
      add('missing finish key', (payload) => {
        delete lineOf(payload).finish
      })
      add('finish mismatch', (payload) => {
        lineOf(payload).finish = { id: 'black', name: 'Black oxide', color: '#111111' }
      })
      add('finish with null finishId', (payload) => {
        lineOf(payload).finishId = null
        lineOf(payload).finish = { id: 'satin', name: 'Satin silver', color: '#A9B4C0' }
      })
      add('finish extra key', (payload) => {
        lineOf(payload).finish = { id: 'satin', name: 'Satin silver', extra: marker }
      })
      add('missing targetLayerId key', (payload) => {
        delete lineOf(payload).targetLayerId
      })
      add('empty targetLayerId', (payload) => {
        lineOf(payload).targetLayerId = ''
      })
      add('non-string targetLayerId', (payload) => {
        lineOf(payload).targetLayerId = 7
      })
      add('missing submissionCreatedAt key', (payload) => {
        delete lineOf(payload).submissionCreatedAt
      })
      add('invalid submissionCreatedAt', (payload) => {
        lineOf(payload).submissionCreatedAt = 'not-a-time'
      })
      add('missing variant key', (payload) => {
        delete lineOf(payload).variant
      })
      add('variant bad shape', (payload) => {
        lineOf(payload).variant = []
      })
      add('variant missing name', (payload) => {
        lineOf(payload).variant = { id: VARIANT }
      })
      add('variant non-string name', (payload) => {
        lineOf(payload).variant = { id: VARIANT, name: 7 }
      })
      add('missing face key', (payload) => {
        delete lineOf(payload).face
      })
      add('face bad shape', (payload) => {
        lineOf(payload).face = { id: 'front' }
      })
      add('missing revision key', (payload) => {
        delete lineOf(payload).revision
      })
      add('revision bad shape', (payload) => {
        lineOf(payload).revision = []
      })
      add('revision id mismatch', (payload) => {
        mutateRevision(payload, (revision) => {
          revision.revisionId = OTHER_ORDER_ID
        })
      })
      add('revision invalid id', (payload) => {
        mutateRevision(payload, (revision) => {
          revision.revisionId = 'not-uuid'
        })
      })
      add('revision blank publishedBy', (payload) => {
        mutateRevision(payload, (revision) => {
          revision.publishedBy = '   '
        })
      })
      add('revision invalid publishedAt', (payload) => {
        mutateRevision(payload, (revision) => {
          revision.publishedAt = 'not-a-time'
        })
      })
      add('revision bad contentSha256', (payload) => {
        mutateRevision(payload, (revision) => {
          revision.contentSha256 = 'A'.repeat(64)
        })
      })
      add('revision bad assetsSha256', (payload) => {
        mutateRevision(payload, (revision) => {
          revision.assetsSha256 = 'short'
        })
      })
      add('missing preview key', (payload) => {
        delete lineOf(payload).preview
      })
      add('preview array', (payload) => {
        lineOf(payload).preview = []
      })
      add('preview missing placement', (payload) => {
        delete (lineOf(payload).preview as Json).placement
      })
      add('preview placement empty layerId', (payload) => {
        mutatePlacement(payload, (placement) => {
          placement.layerId = ''
        })
      })
      add('preview placement non-boolean curved', (payload) => {
        mutatePlacement(payload, (placement) => {
          placement.curved = 'yes'
        })
      })
      add('preview placement bad direction', (payload) => {
        mutatePlacement(payload, (placement) => {
          placement.direction = 'left'
        })
      })
      add('preview placement string rotation', (payload) => {
        mutatePlacement(payload, (placement) => {
          placement.rotation = '0'
        })
      })
      add('preview layers non-array', (payload) => {
        ;(lineOf(payload).preview as Json).layers = 'M0 0Z'
      })
      add('preview layer missing bounds key', (payload) => {
        mutatePreviewLayer(payload, (layer) => {
          delete layer.bounds
        })
      })
      add('preview layer negative width', (payload) => {
        mutatePreviewLayer(payload, (layer) => {
          ;(layer.bounds as Json).width = -1
        })
      })
      add('preview layer bounds non-object', (payload) => {
        mutatePreviewLayer(payload, (layer) => {
          layer.bounds = []
        })
      })
      add('preview layer missing baseline key', (payload) => {
        mutatePreviewLayer(payload, (layer) => {
          delete layer.baseline
        })
      })
      add('preview layer baseline bad shape', (payload) => {
        mutatePreviewLayer(payload, (layer) => {
          layer.baseline = { length: 5 }
        })
      })
      add('preview layer non-array paths', (payload) => {
        mutatePreviewLayer(payload, (layer) => {
          layer.paths = 'M0 0Z'
        })
      })
      add('preview layer bad type', (payload) => {
        mutatePreviewLayer(payload, (layer) => {
          layer.type = 'bitmap'
        })
      })
      add('preview layer non-boolean valid', (payload) => {
        mutatePreviewLayer(payload, (layer) => {
          layer.valid = 'yes'
        })
      })
      add('missing itemFit key', (payload) => {
        delete lineOf(payload).itemFit
      })
      add('itemFit array', (payload) => {
        lineOf(payload).itemFit = []
      })
      add('itemFit non-boolean valid', (payload) => {
        ;(lineOf(payload).itemFit as Json).valid = 'true'
      })
      add('itemFit blockers non-array', (payload) => {
        ;(lineOf(payload).itemFit as Json).blockers = 'none'
      })
      add('itemFit blocker missing code', (payload) => {
        ;(lineOf(payload).itemFit as Json).blockers = [{ layerId: 'caption' }]
      })
      add('itemFit blocker empty code', (payload) => {
        ;(lineOf(payload).itemFit as Json).blockers = [{ code: '' }]
      })
      add('itemFit affectedLetters non-array', (payload) => {
        ;(lineOf(payload).itemFit as Json).affectedLetters = 'none'
      })
      add('itemFit affected letter negative index', (payload) => {
        ;(lineOf(payload).itemFit as Json).affectedLetters = [
          { layerId: 'caption', index: -1, char: 'A', outside: 'M0 0Z' },
        ]
      })
      add('itemFit affected letter non-string char', (payload) => {
        ;(lineOf(payload).itemFit as Json).affectedLetters = [
          { layerId: 'caption', index: 0, char: 7, outside: 'M0 0Z' },
        ]
      })
      add('itemFit layer missing bounds key', (payload) => {
        mutateFitLayer(payload, (layer) => {
          delete layer.bounds
        })
      })
      add('itemFit layer negative outsideCount', (payload) => {
        mutateFitLayer(payload, (layer) => {
          layer.outsideCount = -1
        })
      })
      add('itemFit layer non-integer outsideCount', (payload) => {
        mutateFitLayer(payload, (layer) => {
          layer.outsideCount = '0'
        })
      })
      add('itemFit layer bad type', (payload) => {
        mutateFitLayer(payload, (layer) => {
          layer.type = 'bitmap'
        })
      })
      add('missing machineFit key', (payload) => {
        delete lineOf(payload).machineFit
      })
      add('machineFit bad status', (payload) => {
        lineOf(payload).machineFit = { status: 'maybe', advisory: true, reviewRequired: false }
      })
      add('machineFit advisory false', (payload) => {
        lineOf(payload).machineFit = { status: 'inside', advisory: false, reviewRequired: false }
      })
      add('machineFit reviewRequired non-boolean', (payload) => {
        lineOf(payload).machineFit = { status: 'inside', advisory: true, reviewRequired: 'no' }
      })
      add('machineFit outside reviewRequired false', (payload) => {
        lineOf(payload).machineFit = { status: 'outside', advisory: true, reviewRequired: false }
      })
      add('machineFit unknown reviewRequired true', (payload) => {
        lineOf(payload).machineFit = { status: 'unknown', advisory: true, reviewRequired: true }
      })
      add('missing reproductionIssues key', (payload) => {
        delete lineOf(payload).reproductionIssues
      })
      add('reproductionIssues non-array', (payload) => {
        lineOf(payload).reproductionIssues = 'bad'
      })
      add('unknown reproduction issue', (payload) => {
        lineOf(payload).reproductionIssues = ['unknown_code']
      })
      add('duplicate reproduction issue', (payload) => {
        const line = lineOf(payload)
        line.reproducible = false
        line.productionOutputAllowed = false
        line.reproductionIssues = ['revision_missing', 'revision_missing']
        payload.status = 'hold_review'
        payload.productionOutputAllowed = false
      })
      add('too many reproduction issues', (payload) => {
        const line = lineOf(payload)
        line.reproducible = false
        line.productionOutputAllowed = false
        line.reproductionIssues = [
          'submission_missing',
          'submission_invalid',
          'revision_missing',
          'revision_invalid',
          'archived_asset_missing',
          'archived_asset_mismatch',
          'pinned_font_invalid',
          'preset_mismatch',
          'geometry_mismatch',
          'item_fit_invalid',
          'preset_mismatch',
        ]
        payload.status = 'hold_review'
        payload.productionOutputAllowed = false
      })
      add('reproducible true with issues', (payload) => {
        lineOf(payload).reproductionIssues = ['revision_missing']
      })
      add('reproducible false with no issues', (payload) => {
        const line = lineOf(payload)
        line.reproducible = false
        line.productionOutputAllowed = false
        line.reproductionIssues = []
        payload.status = 'hold_review'
        payload.productionOutputAllowed = false
      })
      // R1-02: reproducible true requires complete, internally consistent
      // approved evidence instead of rendering Ready from partial/null fields.
      add('ready name null', (payload) => {
        lineOf(payload).name = null
      })
      add('ready finishId null', (payload) => {
        lineOf(payload).finishId = null
        lineOf(payload).finish = null
      })
      add('ready finish null', (payload) => {
        lineOf(payload).finish = null
      })
      add('ready targetLayerId null', (payload) => {
        lineOf(payload).targetLayerId = null
      })
      add('ready submissionCreatedAt null', (payload) => {
        lineOf(payload).submissionCreatedAt = null
      })
      add('ready variant null', (payload) => {
        lineOf(payload).variant = null
      })
      add('ready face null', (payload) => {
        lineOf(payload).face = null
      })
      add('ready revision null', (payload) => {
        lineOf(payload).revision = null
      })
      add('ready preview null', (payload) => {
        lineOf(payload).preview = null
      })
      add('ready itemFit null', (payload) => {
        lineOf(payload).itemFit = null
      })
      add('ready machineFit null', (payload) => {
        lineOf(payload).machineFit = null
      })
      add('ready variant id mismatch', (payload) => {
        lineOf(payload).variant = { id: OTHER_VARIANT_ID, name: 'Other variant' }
      })
      add('ready revision id mismatch', (payload) => {
        mutateRevision(payload, (revision) => {
          revision.revisionId = OTHER_ORDER_ID
        })
      })
      add('ready preview target mismatch', (payload) => {
        ;(lineOf(payload).preview as Json).targetLayerId = 'other-layer'
      })
      add('ready preview name mismatch', (payload) => {
        ;(lineOf(payload).preview as Json).name = 'OTHER NAME'
      })
      add('ready preview placement layer mismatch', (payload) => {
        mutatePlacement(payload, (placement) => {
          placement.layerId = 'other-layer'
        })
      })
      add('ready preview empty layers', (payload) => {
        ;(lineOf(payload).preview as Json).layers = []
      })
      add('ready itemFit invalid', (payload) => {
        ;(lineOf(payload).itemFit as Json).valid = false
      })
      add('ready itemFit blockers non-empty', (payload) => {
        ;(lineOf(payload).itemFit as Json).blockers = [{ code: 'blank' }]
      })
      add('ready itemFit empty layers', (payload) => {
        ;(lineOf(payload).itemFit as Json).layers = []
      })
      add('ready preview layer empty layerId', (payload) => {
        mutatePreviewLayer(payload, (layer) => {
          layer.layerId = ''
        })
      })
      add('ready preview target empty', (payload) => {
        ;(lineOf(payload).preview as Json).targetLayerId = ''
      })
      add('ready itemFit layer empty layerId', (payload) => {
        mutateFitLayer(payload, (layer) => {
          layer.layerId = ''
        })
      })
      add('line name over 128 code points', (payload) => {
        lineOf(payload).name = 'n'.repeat(129)
      })
      add('finishId over 128 code points', (payload) => {
        const finishId = 'f'.repeat(129)
        lineOf(payload).finishId = finishId
        lineOf(payload).finish = { id: finishId, name: 'Finish', color: '#A9B4C0' }
      })
      add('variant name over 256 code units', (payload) => {
        lineOf(payload).variant = { id: VARIANT, name: 'v'.repeat(257) }
      })
      add('variant id over 128 code units', (payload) => {
        lineOf(payload).variant = { id: 'v'.repeat(129), name: 'Variant' }
      })
      add('face id over 128 code units', (payload) => {
        lineOf(payload).face = { id: 'f'.repeat(129), name: 'Face' }
      })
      add('face name over 256 code units', (payload) => {
        lineOf(payload).face = { id: 'face', name: 'f'.repeat(257) }
      })
      add('finish color non-string', (payload) => {
        lineOf(payload).finish = { id: 'satin', name: 'Satin silver', color: 7 }
      })
      add('finish color null', (payload) => {
        lineOf(payload).finish = { id: 'satin', name: 'Satin silver', color: null }
      })
      for (const invalidColor of [
        'red',
        '#fff',
        '#12345G',
        '#1234567',
        `red;background:url(${marker})`,
        `#A9B4C0\n${marker}`,
        `#A9B4C0\t<&"${marker}`,
      ]) {
        add(`non-hex finish color ${JSON.stringify(invalidColor)}`, (payload) => {
          lineOf(payload).finish = { id: 'satin', name: 'Satin silver', color: invalidColor }
        })
      }
      add('line production mismatch', (payload) => {
        lineOf(payload).productionOutputAllowed = false
      })
      add('line reproducible non-boolean', (payload) => {
        lineOf(payload).reproducible = 'true'
      })
      add('order ready with unreproducible line', (payload) => {
        const line = lineOf(payload)
        line.reproducible = false
        line.productionOutputAllowed = false
        line.reproductionIssues = ['revision_missing']
      })
      add('order hold with all reproducible lines', (payload) => {
        payload.status = 'hold_review'
        payload.productionOutputAllowed = false
      })

      let lastResponse: Awaited<ReturnType<typeof shopFetch>> | undefined
      for (const entry of cases) {
        const payload = clone(workshopResponse())
        const result = entry.mutate(payload)
        mock.respond = () => jsonReply(200, result === undefined ? payload : result)
        const response = await shopFetch(shopUrl, workshopPagePath())
        responses.push(response)
        lastResponse = response
        assertHtmlPage(response, 502, entry.label)
        assert.equal(response.text.includes(marker), false, entry.label)
        assert.equal(response.text.includes('ALPHA 56'), false, entry.label)
        assert.equal(response.text.includes('background-color'), false, entry.label)
        assert.equal(response.text.includes('style='), false, entry.label)
        assert.equal(response.status, 502, entry.label)
      }
      assert.ok(lastResponse)

      // Malformed UTF-8 and structural failures on success bodies stay safe 502s.
      for (const [label, body] of [
        [
          'malformed UTF-8 success body',
          Buffer.from([0x7b, 0x22, 0x73, 0x68, 0x6f, 0x70, 0x49, 0x64, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
        ],
        [
          'truncated UTF-8 success body',
          Buffer.from([0x7b, 0x22, 0x6e, 0x61, 0x6d, 0x65, 0x22, 0x3a, 0x22, 0xe2, 0x82, 0x7d]),
        ],
      ] as const) {
        mock.respond = () => ({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body,
        })
        const response = await shopFetch(shopUrl, workshopPagePath())
        responses.push(response)
        assertHtmlPage(response, 502, label)
        assert.equal(response.text.includes(marker), false, label)
      }

      // R1-03: longest accepted ready-text forms (blank finish name/color, empty
      // persisted path strings) remain valid service-domain persisted strings.
      const persistedTextLine = workshopLine({
        finish: { id: 'satin', name: '   ', color: '#A9B4C0' },
        preview: {
          targetLayerId: 'caption',
          name: 'ALPHA 56',
          placement: {
            layerId: 'caption',
            x: 1,
            y: -85,
            rotation: 0,
            size: 10,
            curved: true,
            direction: 'up',
            radius: 85,
            spacing: 0.4,
          },
          layers: [
            {
              layerId: 'caption',
              type: 'text',
              paths: [''],
              bounds: { x: -5, y: -90, width: 10, height: 10 },
              baseline: { length: 5, descent: 2 },
              valid: true,
              error: '',
            },
          ],
        },
      })
      mock.respond = () => jsonReply(200, workshopResponse(ORDER_ID, { lines: [persistedTextLine] }))
      const persistedTextResponse = await shopFetch(shopUrl, workshopPagePath())
      responses.push(persistedTextResponse)
      assertHtmlPage(persistedTextResponse, 200)
      assert.match(persistedTextResponse.text, /data-workshop-status="ready"/)
      assert.ok(persistedTextResponse.text.includes('Finish: <strong>    (satin)</strong>'))
      assert.ok(
        persistedTextResponse.text.includes(
          '<span class="finish-swatch" style="background-color: #A9B4C0" aria-hidden="true"></span>',
        ),
      )
      assert.match(persistedTextResponse.text, /Preview unavailable for this saved line\./)

      // Valid variants with extra unvalidated fields render safely without echoing them.
      const extra = workshopResponse()
      extra.extraSecret = 'EXTRA_SECRET_MARKER'
      ;(extra.lines as Json[])[0].extraSecret = 'EXTRA_LINE_MARKER'
      ;((extra.lines as Json[])[0].preview as Json).extraSecret = 'EXTRA_PREVIEW_MARKER'
      mock.respond = () => jsonReply(200, extra)
      const extraResponse = await shopFetch(shopUrl, workshopPagePath())
      responses.push(extraResponse)
      assertHtmlPage(extraResponse, 200)
      for (const secret of ['EXTRA_SECRET_MARKER', 'EXTRA_LINE_MARKER', 'EXTRA_PREVIEW_MARKER']) {
        assert.equal(extraResponse.text.includes(secret), false, secret)
      }

      // Uppercase service identifiers normalize; lines are sorted by orderLineId.
      const twoLines = workshopResponse(ORDER_ID.toUpperCase(), {
        lines: [
          workshopLine({ orderLineId: 'line-b', name: 'BRAVO 56' }),
          workshopLine({ orderLineId: 'line-a', name: 'ALPHA 56' }),
        ],
      })
      mock.respond = () => jsonReply(200, twoLines)
      const sortedResponse = await shopFetch(shopUrl, workshopPagePath())
      responses.push(sortedResponse)
      assertHtmlPage(sortedResponse, 200)
      const lineIds = [...sortedResponse.text.matchAll(/data-workshop-line="([^"]+)"/g)].map(
        (match) => match[1],
      )
      assert.deepEqual(lineIds, ['line-a', 'line-b'])
      assert.equal(sortedResponse.text.includes(ORDER_ID), true)

      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

test(
  'workshop page renders ready, hold and machine-review states with escaped inert read-only HTML',
  { skip },
  async () => {
    await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
      const responses: Array<{ text: string; headers: Headers }> = []
      const rawName = '  Cafe\u0301 <script>window.__xss=1</script>  '
      const dangerousConfirmedBy = 'Mia <b>&"Ops"</b>'
      const dangerousFinishName = 'Satin <img src=x onerror=alert(1)>'
      const dangerousVariantName = 'Variant </strong><script>alert(2)</script>'
      const dangerousFaceName = 'Face <iframe src=x>'
      const dangerousPublisher = 'Publisher <svg onload=alert(3)>'
      const dangerousPath = 'M0 0L10 10Z" data-x="1'

      const readyLineA = workshopLine({
        orderLineId: 'line-a',
        name: rawName,
        finish: { id: 'satin', name: dangerousFinishName, color: '#A9B4C0' },
        variant: { id: VARIANT, name: dangerousVariantName },
        face: { id: 'pictured-front', name: dangerousFaceName },
        revision: {
          revisionId: REVISION,
          publishedBy: dangerousPublisher,
          publishedAt: PUBLISHED_AT,
          contentSha256: 'c'.repeat(64),
          assetsSha256: 'd'.repeat(64),
        },
        preview: {
          targetLayerId: 'caption',
          name: rawName,
          placement: {
            layerId: 'caption',
            x: 1,
            y: -85,
            rotation: 0,
            size: 10,
            curved: true,
            direction: 'up',
            radius: 85,
            spacing: 0.4,
          },
          layers: [
            {
              layerId: 'caption',
              type: 'text',
              paths: [dangerousPath],
              bounds: { x: -5, y: -90, width: 10, height: 10 },
              baseline: { length: 5, descent: 2 },
              valid: true,
              error: '',
            },
          ],
        },
      })
      const readyLineB = workshopLine({
        orderLineId: 'line-b',
        name: 'BRAVO 56',
        machineFit: { status: 'inside', advisory: true, reviewRequired: false },
      })
      const readyFixture = workshopResponse(ORDER_ID, {
        confirmedBy: dangerousConfirmedBy,
        lines: [readyLineB, readyLineA],
      })
      mock.respond = () => jsonReply(200, readyFixture)
      const readyResponse = await shopFetch(shopUrl, workshopPagePath())
      responses.push(readyResponse)
      assertHtmlPage(readyResponse, 200)
      assertReadOnlyInertHtml(readyResponse.text, 'ready')
      const readyHtml = readyResponse.text
      assert.match(readyHtml, /data-workshop-status="ready"/)
      assert.match(readyHtml, /data-production-output-allowed="true"/)
      assert.match(readyHtml, /data-machine-review-required="false"/)
      assert.match(readyHtml, /<h2>Ready<\/h2>/)
      assert.match(
        readyHtml,
        /Production output allowed: <strong>yes<\/strong>[\s\S]*Machine review required: <strong>no<\/strong>/,
      )
      assert.equal(readyHtml.includes('Hold for review'), false)
      const readyLineIds = [...readyHtml.matchAll(/data-workshop-line="([^"]+)"/g)].map((match) => match[1])
      assert.deepEqual(readyLineIds, ['line-a', 'line-b'])
      assert.match(readyHtml, /data-workshop-line="line-a" data-reproducible="true"/)
      assert.match(readyHtml, /Reproducible: <strong>yes<\/strong>/)
      assert.match(readyHtml, /Production output: <strong>allowed<\/strong>/)
      assert.equal(readyHtml.includes(rawName), false)
      assert.ok(
        readyHtml.includes(
          '<h2 class="workshop-line-name">  Cafe\u0301 &lt;script&gt;window.__xss=1&lt;/script&gt;  </h2>',
        ),
      )
      assert.equal(readyHtml.includes(dangerousConfirmedBy), false)
      assert.match(readyHtml, /Mia &lt;b&gt;&amp;&quot;Ops&quot;&lt;\/b&gt;/)
      assert.equal(readyHtml.includes(dangerousFinishName), false)
      assert.match(readyHtml, /Satin &lt;img src=x onerror=alert\(1\)&gt; \(satin\)/)
      assert.equal(readyHtml.includes(dangerousVariantName), false)
      assert.match(readyHtml, /Variant &lt;\/strong&gt;&lt;script&gt;alert\(2\)&lt;\/script&gt; \(ring-56t\)/)
      assert.equal(readyHtml.includes(dangerousFaceName), false)
      assert.match(readyHtml, /Face &lt;iframe src=x&gt; \(pictured-front\)/)
      assert.equal(readyHtml.includes(dangerousPublisher), false)
      assert.match(readyHtml, /Publisher &lt;svg onload=alert\(3\)&gt;/)
      assert.match(readyHtml, new RegExp(`data-pinned-revision="${REVISION}"`))
      assert.match(readyHtml, /Content SHA-256 <code>c{64}<\/code>/)
      assert.match(readyHtml, /Assets SHA-256 <code>d{64}<\/code>/)
      assert.match(readyHtml, /<span class="finish-swatch" style="background-color: #A9B4C0"/)
      assert.match(readyHtml, /data-item-fit="valid"/)
      assert.match(readyHtml, /Item fit: <strong>valid<\/strong>[\s\S]*Blockers: 0/)
      assert.match(readyHtml, /Affected letters: 0/)
      assert.match(readyHtml, /Layer <code>caption<\/code> \(text\): valid[\s\S]*outside 0/)
      assert.match(readyHtml, /data-machine-fit="unknown" data-machine-review-required="false"/)
      assert.match(readyHtml, /Machine fit: <strong>unknown<\/strong>/)
      assert.match(readyHtml, /advisory; review required: no/)
      assert.match(readyHtml, /data-machine-fit="inside" data-machine-review-required="false"/)
      assert.match(readyHtml, /Machine fit: <strong>inside<\/strong>/)
      assert.match(readyHtml, /Reproduction issues: none\./)
      assert.equal(readyHtml.includes(`d="${dangerousPath}"`), false)
      assert.match(readyHtml, /<path d="M0 0L10 10Z&quot; data-x=&quot;1"\/>/)
      assert.match(
        readyHtml,
        /<svg class="cart-preview-svg" xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[^"]+" role="img" aria-label="Engraving preview:\s{3}Cafe\u0301 &lt;script&gt;/,
      )
      assert.equal(readyHtml.includes(TOKEN), false)

      // Ready order with an advisory outside machine reach keeps production allowed
      // and flags machine review separately.
      const outsideLine = workshopLine({
        orderLineId: 'line-a',
        machineFit: { status: 'outside', advisory: true, reviewRequired: true },
      })
      const readyMachineFixture = workshopResponse(ORDER_ID, {
        machineReviewRequired: true,
        lines: [outsideLine],
      })
      mock.respond = () => jsonReply(200, readyMachineFixture)
      const readyMachine = await shopFetch(shopUrl, workshopPagePath())
      responses.push(readyMachine)
      assertHtmlPage(readyMachine, 200)
      assertReadOnlyInertHtml(readyMachine.text, 'ready-machine-review')
      assert.match(readyMachine.text, /data-workshop-status="ready"/)
      assert.match(readyMachine.text, /data-production-output-allowed="true"/)
      assert.match(readyMachine.text, /data-machine-review-required="true"/)
      assert.match(readyMachine.text, /<h2>Ready<\/h2>/)
      assert.match(
        readyMachine.text,
        /Production output allowed: <strong>yes<\/strong>[\s\S]*Machine review required: <strong>yes<\/strong>/,
      )
      assert.match(
        readyMachine.text,
        /Machine review required: a line has a known marking-field reach conflict/,
      )
      assert.match(readyMachine.text, /data-machine-fit="outside" data-machine-review-required="true"/)
      assert.match(
        readyMachine.text,
        /outside .* known reach conflict flagged for workshop review \(advisory; review required: yes\)/,
      )

      const holdLineA = workshopLine({
        orderLineId: 'line-a',
        name: 'HELD LINE',
        revision: null,
        preview: null,
        machineFit: { status: 'outside', advisory: true, reviewRequired: true },
        itemFit: {
          valid: false,
          blockers: [{ code: 'out-of-area', layerId: 'caption' }],
          affectedLetters: [{ layerId: 'caption', index: 0, char: 'A', outside: 'M0 0L2 2Z' }],
          layers: [
            {
              layerId: 'caption',
              type: 'text',
              valid: false,
              error: 'outside',
              outsideCount: 2,
              bounds: { x: -5, y: -90, width: 10, height: 10 },
            },
          ],
        },
        reproducible: false,
        reproductionIssues: ['revision_missing', 'preset_mismatch', 'geometry_mismatch'],
        productionOutputAllowed: false,
      })
      const holdLineB = workshopLine({ orderLineId: 'line-b', name: 'GOOD LINE' })
      const holdFixture = workshopResponse(ORDER_ID, {
        status: 'hold_review',
        productionOutputAllowed: false,
        machineReviewRequired: true,
        lines: [holdLineA, holdLineB],
      })
      mock.respond = () => jsonReply(200, holdFixture)
      const holdResponse = await shopFetch(shopUrl, workshopPagePath())
      responses.push(holdResponse)
      assertHtmlPage(holdResponse, 200)
      assertReadOnlyInertHtml(holdResponse.text, 'hold')
      const holdHtml = holdResponse.text
      assert.match(holdHtml, /data-workshop-status="hold_review"/)
      assert.match(holdHtml, /data-production-output-allowed="false"/)
      assert.match(holdHtml, /data-machine-review-required="true"/)
      assert.match(holdHtml, /Hold for review .* production output disabled/)
      assert.match(
        holdHtml,
        /Production output allowed: <strong>no<\/strong>[\s\S]*Machine review required: <strong>yes<\/strong>/,
      )
      assert.match(holdHtml, /data-workshop-line="line-a" data-reproducible="false"/)
      assert.match(holdHtml, /data-workshop-line="line-b" data-reproducible="true"/)
      assert.match(holdHtml, /Reproducible: <strong>no<\/strong>/)
      assert.match(holdHtml, /Reproducible: <strong>yes<\/strong>/)
      assert.match(holdHtml, /Production output: <strong>disabled<\/strong>/)
      assert.match(holdHtml, /Production output: <strong>allowed<\/strong>/)
      assert.match(holdHtml, /Pinned revision metadata unavailable\./)
      assert.match(holdHtml, /<p class="preview-missing">Preview unavailable for this line\.<\/p>/)
      assert.match(holdHtml, /<h2 class="workshop-line-name">HELD LINE<\/h2>/)
      assert.match(holdHtml, /<h2 class="workshop-line-name">GOOD LINE<\/h2>/)
      assert.match(holdHtml, /data-reproduction-issues="revision_missing preset_mismatch geometry_mismatch"/)
      for (const code of ['revision_missing', 'preset_mismatch', 'geometry_mismatch']) {
        assert.match(holdHtml, new RegExp(`<li><code>${code}</code></li>`))
      }
      assert.match(holdHtml, /data-item-fit="invalid"/)
      assert.match(holdHtml, /Item fit: <strong>invalid<\/strong>[\s\S]*Blockers: 1/)
      assert.match(holdHtml, /<code>out-of-area<\/code>/)
      assert.match(holdHtml, /Affected letters: 1/)
      assert.match(holdHtml, /Layer <code>caption<\/code> \(text\): invalid .* outside 2/)
      assert.match(holdHtml, /data-machine-fit="outside" data-machine-review-required="true"/)
      assert.match(holdHtml, /data-machine-fit="unknown" data-machine-review-required="false"/)
      assert.match(holdHtml, /Reproduction issues: none\./)
      assert.equal(holdHtml.includes(TOKEN), false)

      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

test(
  'confirmed order summary links to the read-only workshop page without mutating the session, cart or confirmation',
  { skip },
  async () => {
    await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
      const responses: Array<{ text: string; headers: Headers }> = []
      const requests: RecordedRequest[] = []
      const snapshotPath = `/shops/${SHOP}/variants/${VARIANT}/shopper-sessions/${SESSION}/submissions/${SUBMISSION}`
      let orderId = ''
      let orderConfirmed = false
      mock.respond = (request) => {
        if (request.method === 'GET' && request.url === snapshotPath) {
          return jsonReply(200, snapshotJson('ALPHA 56'))
        }
        if (request.method === 'GET' && request.url.includes('/workshop')) {
          requests.push(request)
          const match = request.url.match(/^\/shops\/workshop-a\/orders\/([^/]+)\/workshop$/)
          return jsonReply(200, workshopResponse(match?.[1] ?? ORDER_ID))
        }
        if (
          request.method === 'POST' &&
          /^\/shops\/workshop-a\/orders\/[^/]+\/confirmation$/.test(request.url)
        ) {
          const match = request.url.match(/\/orders\/([^/]+)\/confirmation$/)
          orderId = match?.[1] ?? ORDER_ID
          const body = JSON.parse(request.body) as { lines: Json[] }
          orderConfirmed = true
          return jsonReply(201, {
            shopId: SHOP,
            orderId,
            confirmedBy: 'operator-mia',
            confirmedAt: CONFIRMED_AT,
            lines: [...body.lines].sort((left, right) =>
              String(left.orderLineId) < String(right.orderLineId)
                ? -1
                : String(left.orderLineId) > String(right.orderLineId)
                  ? 1
                  : 0,
            ),
          })
        }
        return jsonReply(404, { error: 'not_found' })
      }

      const jar = new CookieJar()
      const attach = await shopFetch(shopUrl, '/cart.php', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: SESSION, submissionId: SUBMISSION }),
        jar,
      })
      responses.push(attach)
      assert.equal(attach.status, 200, attach.text)
      assert.equal((attach.body as Json).ok, true)
      const lineId = (attach.body as Json).lineId as string
      const cookie = jar.get('PHPSESSID')
      assert.ok(cookie, 'expected a PHP session cookie')
      const sessionFile = join(sessionSaveDir, `sess_${cookie}`)
      const sessionBeforeOrder = readFileSync(sessionFile, 'utf8')
      assert.equal(sessionBeforeOrder.includes(TOKEN), false)

      const pageBefore = await shopFetch(shopUrl, '/', { jar })
      responses.push(pageBefore)
      assert.equal(pageBefore.status, 200)
      assert.match(pageBefore.text, /data-order-panel/)
      assert.doesNotMatch(pageBefore.text, /data-workshop-link/)
      assert.match(pageBefore.text, new RegExp(`data-cart-line="${lineId}"`))

      const confirm = await shopFetch(shopUrl, '/order.php', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
        jar,
      })
      responses.push(confirm)
      assert.equal(confirm.status, 200, confirm.text)
      assert.equal((confirm.body as Json).ok, true)
      assert.match(orderId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      assert.equal(orderConfirmed, true)

      const pageAfterOrder = await shopFetch(shopUrl, '/', { jar })
      responses.push(pageAfterOrder)
      assert.equal(pageAfterOrder.status, 200)
      assert.match(pageAfterOrder.text, new RegExp(`data-order-id>${orderId}<`))
      assert.match(pageAfterOrder.text, /Confirmed order<\/h3>/)
      const expectedHref = `/workshop.php?orderId=${orderId}`
      assert.match(
        pageAfterOrder.text,
        new RegExp(
          `<a class="button-link secondary" data-workshop-link href="${expectedHref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">Open read-only workshop view</a>`,
        ),
      )
      assert.equal(pageAfterOrder.text.includes(TOKEN), false)
      const sessionBeforeWorkshop = readFileSync(sessionFile, 'utf8')
      assert.equal(sessionBeforeWorkshop.includes(orderId), true)
      assert.equal(sessionBeforeWorkshop.includes(TOKEN), false)

      // Following the link with the browser cookie jar calls the service server-side
      // only and leaves the PHP session, cart and confirmation untouched.
      const workshop = await shopFetch(shopUrl, expectedHref, {
        headers: {
          authorization: 'Bearer browser-secret-token',
          cookie: 'browser=secret',
          origin: 'http://127.0.0.1:9999',
        },
        jar,
      })
      responses.push(workshop)
      assertHtmlPage(workshop, 200)
      assertReadOnlyInertHtml(workshop.text, 'cart-link')
      assert.match(workshop.text, /data-workshop-status="ready"/)
      assert.match(workshop.text, new RegExp(`data-workshop-order-id>${orderId}<`))
      assert.equal(workshop.text.includes(TOKEN), false)
      assert.equal(workshop.headers.get('set-cookie'), null)
      assert.equal(requests.length, 1)
      const upstream = requests[0]
      assert.equal(upstream.method, 'GET')
      assert.equal(upstream.url, `/shops/${SHOP}/orders/${orderId}/workshop`)
      assert.equal(upstream.headers.authorization, `Bearer ${TOKEN}`)
      assert.equal(upstream.headers.accept, 'application/json')
      assert.equal(upstream.headers.cookie, undefined)
      assert.equal(upstream.headers.origin, undefined)
      assert.equal(upstream.body, '')
      assert.equal(readFileSync(sessionFile, 'utf8'), sessionBeforeWorkshop)
      assert.equal(readdirSync(sessionSaveDir).filter((name) => name.startsWith('sess_')).length, 1)

      const pageAfterWorkshop = await shopFetch(shopUrl, '/', { jar })
      responses.push(pageAfterWorkshop)
      assert.equal(pageAfterWorkshop.status, 200)
      assert.match(pageAfterWorkshop.text, new RegExp(`data-order-id>${orderId}<`))
      assert.match(pageAfterWorkshop.text, /Confirmed order<\/h3>/)
      assert.equal((pageAfterWorkshop.text.match(/data-cart-line="/g) ?? []).length, 1)
      assert.match(pageAfterWorkshop.text, new RegExp(`data-cart-line="${lineId}"`))
      assert.match(pageAfterWorkshop.text, /ALPHA 56/)
      assert.match(pageAfterWorkshop.text, /data-workshop-link/)
      assert.equal(readFileSync(sessionFile, 'utf8'), sessionBeforeWorkshop)

      // A fresh visitor to the workshop page receives no session cookie and creates no session file.
      const fresh = await shopFetch(shopUrl, expectedHref)
      responses.push(fresh)
      assertHtmlPage(fresh, 200)
      assert.equal(fresh.headers.get('set-cookie'), null)
      assert.equal(readdirSync(sessionSaveDir).filter((name) => name.startsWith('sess_')).length, 1)

      // Static assets and browser-visible HTML never carry the server-only token.
      const script = await shopFetch(shopUrl, '/store.js')
      const styles = await shopFetch(shopUrl, '/store.css')
      responses.push(script, styles)
      assert.equal(script.status, 200)
      assert.equal(styles.status, 200)
      assert.equal(script.text.includes(TOKEN), false)
      assert.equal(styles.text.includes(TOKEN), false)

      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

test(
  'workshop page accepts 4097-byte target ids and long/control persisted text per service domain with escaped inert output',
  { skip },
  async () => {
    await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
      const responses: Array<{ text: string; headers: Headers }> = []
      const longTargetId = `target-${'x'.repeat(4090)}`
      expectLength(longTargetId, 4097)
      const longPath = `M0 0L10 10Z\t\n"><script>alert(2)</script>${'p'.repeat(4100)}`
      const longError = `error\t\n<svg onload=alert(3)>${'e'.repeat(4100)}`
      const longPublisher = `${'P'.repeat(4097)}<b>rev</b>`
      const controlName = '  Cafe\u0301\tline\n<b>bold</b>  '
      const controlFinishId = 'sat\tin'
      const controlFinishName = 'Satin\tSilver\n<img src=x onerror=alert(1)>'
      const controlFinishColor = '#A9B4C0'

      const readyLineA = workshopLine({
        orderLineId: 'line-a',
        name: controlName,
        finishId: controlFinishId,
        finish: { id: controlFinishId, name: controlFinishName, color: controlFinishColor },
        targetLayerId: longTargetId,
        variant: { id: VARIANT, name: `Variant\t\n<b>${'v'.repeat(240)}` },
        face: { id: `face\t\n<&${'f'.repeat(120)}`, name: `Face\t\n<svg>${'f'.repeat(240)}` },
        revision: {
          revisionId: REVISION,
          publishedBy: longPublisher,
          publishedAt: PUBLISHED_AT,
          contentSha256: 'c'.repeat(64),
          assetsSha256: 'd'.repeat(64),
        },
        preview: {
          targetLayerId: longTargetId,
          name: controlName,
          placement: {
            layerId: longTargetId,
            x: 1,
            y: -85,
            rotation: 0,
            size: 10,
            curved: true,
            direction: 'up',
            radius: 85,
            spacing: 0.4,
          },
          layers: [
            {
              layerId: longTargetId,
              type: 'text',
              paths: [longPath],
              bounds: { x: -5, y: -90, width: 10, height: 10 },
              baseline: { length: 5, descent: 2 },
              valid: true,
              error: longError,
            },
          ],
        },
        itemFit: {
          valid: true,
          blockers: [],
          affectedLetters: [],
          layers: [
            {
              layerId: longTargetId,
              type: 'text',
              valid: true,
              error: longError,
              outsideCount: 0,
              bounds: { x: -5, y: -90, width: 10, height: 10 },
            },
          ],
        },
      })

      const controlTargetId = 'caption\t\n<b>layer</b>'
      const controlLineName = 'TAB\tNAME\n<b>56</b>'
      const readyLineB = workshopLine({
        orderLineId: 'line-b',
        name: controlLineName,
        targetLayerId: controlTargetId,
        preview: {
          targetLayerId: controlTargetId,
          name: controlLineName,
          placement: {
            layerId: controlTargetId,
            x: 1,
            y: -85,
            rotation: 0,
            size: 10,
            curved: true,
            direction: 'up',
            radius: 85,
            spacing: 0.4,
          },
          layers: [
            {
              layerId: controlTargetId,
              type: 'text',
              paths: ['M0 0L10 10Z'],
              bounds: { x: -5, y: -90, width: 10, height: 10 },
              baseline: { length: 5, descent: 2 },
              valid: true,
              error: 'preview\terror\nline',
            },
          ],
        },
        itemFit: {
          valid: true,
          blockers: [],
          affectedLetters: [],
          layers: [
            {
              layerId: controlTargetId,
              type: 'text',
              valid: true,
              error: 'fit\terror\nline',
              outsideCount: 0,
              bounds: { x: -5, y: -90, width: 10, height: 10 },
            },
          ],
        },
      })

      mock.respond = () => jsonReply(200, workshopResponse(ORDER_ID, { lines: [readyLineB, readyLineA] }))
      const ready = await shopFetch(shopUrl, workshopPagePath())
      responses.push(ready)
      assertHtmlPage(ready, 200)
      assertReadOnlyInertHtml(ready.text, 'r1-03-ready')
      assert.match(ready.text, /data-workshop-status="ready"/)
      assert.match(ready.text, /data-workshop-line="line-a" data-reproducible="true"/)
      assert.match(ready.text, /data-workshop-line="line-b" data-reproducible="true"/)
      assert.ok(ready.text.includes(longTargetId))
      assert.ok(ready.text.includes(escapeHtml(longPath)))
      assert.ok(ready.text.includes(escapeHtml(longPublisher)))
      assert.ok(ready.text.includes(escapeHtml(controlName)))
      assert.ok(ready.text.includes(escapeHtml(controlLineName)))
      assert.ok(ready.text.includes(escapeHtml(controlFinishName)))
      assert.ok(ready.text.includes(`background-color: ${escapeHtml(controlFinishColor)}`))
      assert.ok(ready.text.includes(escapeHtml(controlTargetId)))
      assert.equal(ready.text.includes('<script'), false)
      assert.equal(ready.text.includes('<img'), false)
      assert.equal(ready.text.includes('<svg onload='), false)
      assert.equal(ready.text.includes('<b>'), false)
      assert.ok(ready.text.includes('&lt;script&gt;alert(2)&lt;/script&gt;'))
      assert.equal(ready.text.includes(TOKEN), false)

      const heldBlockerLayerId = `blocker-layer\t\n<script>alert(7)</script>${'b'.repeat(4100)}`
      const heldMessage = `Edit message\t\n<svg onload=alert(8)>${'m'.repeat(4200)}`
      const heldChar = 'A\t\n<script>alert(9)</script>'
      const heldOutside = `M0 0L2 2Z\t\n<img src=x onerror=alert(10)>${'o'.repeat(4200)}`
      const heldFitError = `fit-error\t\n<iframe src=x>${'g'.repeat(4200)}`
      const heldFinishId = 'sat\tin'
      const heldFinishName = `Held\tFinish\n<object>${'h'.repeat(4200)}`
      const heldFinishColor = '#A9B4C0'
      const heldTargetId = `held-target\t${'t'.repeat(4096)}`
      const heldPath = `M0 0L10 10Z\t\n"><script>alert(6)</script>${'q'.repeat(4200)}`
      const heldPreviewError = `preview-error\t\n<img src=x onerror=alert(5)>${'e'.repeat(4200)}`
      const heldPreviewName = `Preview\tname\n<script>alert(4)</script>${'n'.repeat(4200)}`
      const heldLine = workshopLine({
        orderLineId: 'line-held',
        name: null,
        finishId: heldFinishId,
        finish: { id: heldFinishId, name: heldFinishName, color: heldFinishColor },
        targetLayerId: heldTargetId,
        variant: { id: `v\t<${'v'.repeat(120)}`, name: `Variant\t<${'v'.repeat(240)}` },
        face: { id: `face\t<${'f'.repeat(120)}`, name: `Face\n<${'f'.repeat(240)}` },
        revision: null,
        preview: {
          targetLayerId: heldTargetId,
          name: heldPreviewName,
          placement: {
            layerId: heldTargetId,
            x: 1,
            y: -85,
            rotation: 0,
            size: 10,
            curved: true,
            direction: 'up',
            radius: 85,
            spacing: 0.4,
          },
          layers: [
            {
              layerId: heldTargetId,
              type: 'text',
              paths: [heldPath],
              bounds: { x: -5, y: -90, width: 10, height: 10 },
              baseline: { length: 5, descent: 2 },
              valid: false,
              error: heldPreviewError,
            },
          ],
        },
        itemFit: {
          valid: false,
          blockers: [
            { code: 'out-of-area', layerId: heldBlockerLayerId },
            {
              code: 'edit-rejected',
              editIndex: 0,
              editType: 'move\t<',
              reason: 'permission',
              message: heldMessage,
              layerId: heldBlockerLayerId,
            },
          ],
          affectedLetters: [{ layerId: heldBlockerLayerId, index: 0, char: heldChar, outside: heldOutside }],
          layers: [
            {
              layerId: heldTargetId,
              type: 'text',
              valid: false,
              error: heldFitError,
              outsideCount: 2,
              bounds: { x: -5, y: -90, width: 10, height: 10 },
            },
          ],
        },
        reproducible: false,
        reproductionIssues: ['revision_missing'],
        productionOutputAllowed: false,
      })
      mock.respond = () =>
        jsonReply(
          200,
          workshopResponse(ORDER_ID, {
            status: 'hold_review',
            productionOutputAllowed: false,
            machineReviewRequired: false,
            lines: [heldLine],
          }),
        )
      const held = await shopFetch(shopUrl, workshopPagePath())
      responses.push(held)
      assertHtmlPage(held, 200)
      assertReadOnlyInertHtml(held.text, 'r1-03-held')
      assert.match(held.text, /data-workshop-status="hold_review"/)
      assert.match(held.text, /data-production-output-allowed="false"/)
      assert.match(held.text, /data-workshop-line="line-held" data-reproducible="false"/)
      assert.equal(held.text.includes('<h2>Ready</h2>'), false)
      assert.match(held.text, /Hold for review/)
      assert.ok(held.text.includes(escapeHtml(heldTargetId)))
      assert.ok(held.text.includes(escapeHtml(heldFinishName)))
      assert.ok(held.text.includes(`background-color: ${escapeHtml(heldFinishColor)}`))
      assert.ok(held.text.includes(escapeHtml(heldPath)))
      assert.ok(held.text.includes('&lt;script&gt;alert(6)&lt;/script&gt;'))
      assert.ok(held.text.includes('&lt;object&gt;'))
      assert.equal(held.text.includes('<script'), false)
      assert.equal(held.text.includes('<object'), false)
      assert.equal(held.text.includes('<img'), false)
      assert.equal(held.text.includes('<iframe'), false)
      assert.equal(held.text.includes('<svg onload='), false)
      assert.equal(held.text.includes(TOKEN), false)

      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

function expectLength(value: string, bytes: number): void {
  if (Buffer.byteLength(value, 'utf8') !== bytes) {
    throw new Error(`Expected ${bytes} UTF-8 bytes, got ${Buffer.byteLength(value, 'utf8')}.`)
  }
}

test(
  'held order lines with null stored fields still render hold_review without a false Ready summary',
  { skip },
  async () => {
    await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
      const responses: Array<{ text: string; headers: Headers }> = []
      const nullLine = workshopLine({
        orderLineId: 'line-null',
        name: null,
        finishId: null,
        finish: null,
        targetLayerId: null,
        submissionCreatedAt: null,
        variant: null,
        face: null,
        revision: null,
        preview: null,
        itemFit: null,
        machineFit: null,
        reproducible: false,
        reproductionIssues: ['submission_missing', 'revision_missing'],
        productionOutputAllowed: false,
      })
      mock.respond = () =>
        jsonReply(
          200,
          workshopResponse(ORDER_ID, {
            status: 'hold_review',
            productionOutputAllowed: false,
            machineReviewRequired: false,
            lines: [nullLine],
          }),
        )
      const response = await shopFetch(shopUrl, workshopPagePath())
      responses.push(response)
      assertHtmlPage(response, 200)
      assertReadOnlyInertHtml(response.text, 'held-null', false)
      assert.match(response.text, /data-workshop-status="hold_review"/)
      assert.match(response.text, /data-production-output-allowed="false"/)
      assert.match(response.text, /data-machine-review-required="false"/)
      assert.match(response.text, /data-workshop-line="line-null" data-reproducible="false"/)
      assert.match(response.text, /<h2>Hold for review/)
      assert.equal(response.text.includes('<h2>Ready</h2>'), false)
      assert.match(response.text, /Production output allowed: <strong>no<\/strong>/)
      assert.match(response.text, /Name unavailable/)
      assert.match(response.text, /Finish: <strong>Unavailable<\/strong>/)
      assert.match(response.text, /Target layer: unavailable/)
      assert.match(response.text, /Submission created: unavailable/)
      assert.match(response.text, /Variant: <strong>Unavailable<\/strong>/)
      assert.match(response.text, /Face: <strong>Unavailable<\/strong>/)
      assert.match(response.text, /Preview unavailable for this line\./)
      assert.match(response.text, /Pinned revision metadata unavailable\./)
      assert.match(response.text, /Item fit: unavailable\./)
      assert.match(response.text, /Machine fit: unavailable\./)
      assert.match(response.text, /data-reproduction-issues="submission_missing revision_missing"/)
      assert.match(response.text, /<code>submission_missing<\/code>/)
      assert.match(response.text, /<code>revision_missing<\/code>/)
      assert.equal(response.text.includes(TOKEN), false)

      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

test('workshop finishId blank checks follow ECMAScript trim and accept U+0085 NEL', { skip }, async () => {
  await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
    const responses: Array<{ text: string; headers: Headers }> = []
    const nel = '\u0085'
    const nelLine = workshopLine({
      orderLineId: 'line-nel',
      name: 'NEL 56',
      finishId: nel,
      finish: { id: nel, name: nel, color: '#A9B4C0' },
    })
    mock.respond = () => jsonReply(200, workshopResponse(ORDER_ID, { lines: [nelLine] }))
    const accepted = await shopFetch(shopUrl, workshopPagePath())
    responses.push(accepted)
    assertHtmlPage(accepted, 200)
    assertReadOnlyInertHtml(accepted.text, 'nel-finish')
    assert.match(accepted.text, /data-workshop-status="ready"/)
    assert.match(accepted.text, /<h2>Ready<\/h2>/)
    assert.ok(accepted.text.includes(`Finish: <strong>${nel} (${nel})</strong>`))
    assert.match(accepted.text, /<span class="finish-swatch" style="background-color: #A9B4C0"/)

    const boundaryFinishId = 'f'.repeat(128)
    const boundaryLine = workshopLine({
      orderLineId: 'line-boundary',
      finishId: boundaryFinishId,
      finish: { id: boundaryFinishId, name: 'Finish', color: '#A9B4C0' },
    })
    mock.respond = () => jsonReply(200, workshopResponse(ORDER_ID, { lines: [boundaryLine] }))
    const boundary = await shopFetch(shopUrl, workshopPagePath())
    responses.push(boundary)
    assertHtmlPage(boundary, 200)
    assert.match(boundary.text, /data-workshop-status="ready"/)
    assert.ok(boundary.text.includes(`Finish: <strong>Finish (${boundaryFinishId})</strong>`))

    for (const [label, finishId] of [
      ['ASCII 129 code points', 'g'.repeat(129)],
      ['astral 129 code points', '😀'.repeat(129)],
    ] as const) {
      const line = workshopLine({
        finishId,
        finish: { id: finishId, name: 'Too long finish', color: '#A9B4C0' },
      })
      mock.respond = () => jsonReply(200, workshopResponse(ORDER_ID, { lines: [line] }))
      const response = await shopFetch(shopUrl, workshopPagePath())
      responses.push(response)
      assertHtmlPage(response, 502, label)
      assert.equal(response.text.includes('data-workshop-status="ready"'), false, label)
      assert.equal(response.text.includes('Too long finish'), false, label)
    }

    const blankFinishIds = [
      ' ',
      '   ',
      '\t',
      '\n',
      '\r',
      '\u000B',
      '\u000C',
      '\u00A0',
      '\u1680',
      '\u2000',
      '\u2001',
      '\u2007',
      '\u200A',
      '\u2028',
      '\u2029',
      '\u202F',
      '\u205F',
      '\u3000',
      '\uFEFF',
      ' \t\n\u00A0\u3000\uFEFF',
    ]
    for (const blank of blankFinishIds) {
      const line = workshopLine({
        finishId: blank,
        finish: { id: blank, name: 'Blank finish', color: '#A9B4C0' },
      })
      mock.respond = () => jsonReply(200, workshopResponse(ORDER_ID, { lines: [line] }))
      const response = await shopFetch(shopUrl, workshopPagePath())
      responses.push(response)
      const label = `blank finishId ${JSON.stringify(blank)}`
      assertHtmlPage(response, 502, label)
      assert.equal(response.text.includes('data-workshop-status="ready"'), false, label)
      assert.equal(response.text.includes('Blank finish'), false, label)
    }

    assertNoPhpWarnings(servers)
    assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
  })
})

test('workshop finish color is hex-only and never reaches inline CSS', { skip }, async () => {
  await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
    const responses: Array<{ text: string; headers: Headers }> = []
    const marker = 'CSS_INJECTION_MARKER'
    for (const invalidColor of [
      'red',
      '#fff',
      '#12345G',
      '#1234567',
      '#GGGGGG',
      `red;background:url(${marker})`,
      `#A9B4C0\n${marker}`,
      `#A9B4C0\t<&"${marker}`,
    ]) {
      const line = workshopLine({
        finish: { id: 'satin', name: 'Satin silver', color: invalidColor },
      })
      mock.respond = () => jsonReply(200, workshopResponse(ORDER_ID, { lines: [line] }))
      const response = await shopFetch(shopUrl, workshopPagePath())
      responses.push(response)
      const label = `invalid color ${JSON.stringify(invalidColor)}`
      assertHtmlPage(response, 502, label)
      assert.equal(response.text.includes(marker), false, label)
      assert.equal(response.text.includes('background-color'), false, label)
      assert.equal(response.text.includes('style='), false, label)
      assert.equal(response.text.includes('data-workshop-status'), false, label)
    }

    const markupFinishName = 'Satin <img src=x onerror=alert(1)>'
    const validLine = workshopLine({
      finish: { id: 'satin', name: markupFinishName, color: '#0aB1c2' },
    })
    mock.respond = () => jsonReply(200, workshopResponse(ORDER_ID, { lines: [validLine] }))
    const valid = await shopFetch(shopUrl, workshopPagePath())
    responses.push(valid)
    assertHtmlPage(valid, 200)
    assertReadOnlyInertHtml(valid.text, 'hex-color')
    assert.match(valid.text, /data-workshop-status="ready"/)
    assert.ok(
      valid.text.includes(
        '<span class="finish-swatch" style="background-color: #0aB1c2" aria-hidden="true"></span>',
      ),
    )
    assert.equal(valid.text.includes(markupFinishName), false)
    assert.ok(valid.text.includes('Satin &lt;img src=x onerror=alert(1)&gt;'))
    assert.equal(valid.text.includes('<img'), false)

    assertNoPhpWarnings(servers)
    assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
  })
})

test(
  'workshop preview renders all 2001 paths and long paths without truncation or unsafe markup',
  { skip },
  async () => {
    await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
      const responses: Array<{ text: string; headers: Headers }> = []
      const placement = {
        layerId: 'caption',
        x: 1,
        y: -85,
        rotation: 0,
        size: 10,
        curved: true,
        direction: 'up',
        radius: 85,
        spacing: 0.4,
      }
      const manyPaths = Array.from({ length: 2001 }, (_, index) => `M${index} 0h1v1h-1z`)
      const manyBounds = { x: 0, y: 0, width: 2100, height: 10 }
      const manyLine = workshopLine({
        orderLineId: 'line-many',
        name: 'MANY PATHS',
        preview: {
          targetLayerId: 'caption',
          name: 'MANY PATHS',
          placement,
          layers: [
            {
              layerId: 'caption',
              type: 'text',
              paths: ['M0 0L10 10Z'],
              bounds: manyBounds,
              baseline: { length: 5, descent: 2 },
              valid: true,
              error: '',
            },
            {
              layerId: 'many-svg',
              type: 'svg',
              paths: manyPaths,
              bounds: manyBounds,
              baseline: null,
              valid: true,
              error: '',
            },
          ],
        },
        itemFit: {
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
              bounds: manyBounds,
            },
            {
              layerId: 'many-svg',
              type: 'svg',
              valid: true,
              error: '',
              outsideCount: 0,
              bounds: manyBounds,
            },
          ],
        },
        finish: { id: 'satin', name: 'Satin <b>silver</b>', color: '#A9B4C0' },
      })
      mock.respond = () => jsonReply(200, workshopResponse(ORDER_ID, { lines: [manyLine] }))
      const many = await shopFetch(shopUrl, workshopPagePath())
      responses.push(many)
      assertHtmlPage(many, 200)
      assertReadOnlyInertHtml(many.text, 'many-paths')
      assert.match(many.text, /data-workshop-status="ready"/)
      assert.ok(many.text.includes('viewBox="-126 -126 2352 262"'))
      assert.ok(many.text.includes('aria-label="Engraving preview: MANY PATHS"'))
      const pathData = [...many.text.matchAll(/<path d="([^"]*)"\/>/g)].map((match) => match[1])
      assert.equal(pathData.length, 2002)
      assert.equal(pathData[0], 'M0 0L10 10Z')
      assert.deepEqual(pathData.slice(1), manyPaths)
      assert.ok(many.text.includes('d="M2000 0h1v1h-1z"'))
      assert.ok(many.text.includes('Satin &lt;b&gt;silver&lt;/b&gt;'))
      assert.equal(many.text.includes('<b>'), false)

      const longPath = `M0 0L${'9'.repeat(200100)}Z\t\n"><script>alert(2)</script>`
      assert.ok(Buffer.byteLength(longPath, 'utf8') > 200000)
      const longBounds = { x: -5, y: -90, width: 10, height: 10 }
      const longLine = workshopLine({
        orderLineId: 'line-long',
        name: 'LONG PATH',
        preview: {
          targetLayerId: 'caption',
          name: 'LONG PATH',
          placement,
          layers: [
            {
              layerId: 'caption',
              type: 'text',
              paths: [longPath],
              bounds: longBounds,
              baseline: { length: 5, descent: 2 },
              valid: true,
              error: '',
            },
          ],
        },
        itemFit: {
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
              bounds: longBounds,
            },
          ],
        },
      })
      mock.respond = () => jsonReply(200, workshopResponse(ORDER_ID, { lines: [longLine] }))
      const long = await shopFetch(shopUrl, workshopPagePath())
      responses.push(long)
      assertHtmlPage(long, 200)
      assertReadOnlyInertHtml(long.text, 'long-path')
      assert.match(long.text, /data-workshop-status="ready"/)
      assert.ok(long.text.includes('viewBox="-7 -92 14 14"'))
      assert.ok(long.text.includes(`<path d="${escapeHtml(longPath)}"/>`))
      assert.equal(long.text.includes('<script'), false)
      assert.ok(long.text.includes('&lt;script&gt;alert(2)&lt;/script&gt;'))
      assert.ok(long.text.length > 200000)

      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

test('all eight workshop PHP example files lint on the configured runtime', { skip }, () => {
  const files = listPhpFiles()
  assert.equal(files.length, 8, `expected 8 PHP example files, got ${files.join(', ')}`)
  assert.ok(
    files.some((file) => /src[\\/]workshop\.php$/.test(file)),
    `expected src/workshop.php in ${files.join(', ')}`,
  )
  assert.ok(
    files.some((file) => /public[\\/]router\.php$/.test(file)),
    `expected public/router.php in ${files.join(', ')}`,
  )
  for (const file of files) {
    const result = spawnSync(phpPath, ['-l', file], { encoding: 'utf8', windowsHide: true })
    assert.equal(result.status, 0, `${file}\n${result.stdout}\n${result.stderr}`)
    assert.match(result.stdout, /No syntax errors detected/)
  }
})
