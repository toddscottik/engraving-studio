import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  MockService,
  createEmbedDist,
  findPhp,
  startPhpServer,
  type PhpServer,
  type RecordedRequest,
} from './php-store-helpers.ts'

const runtime = findPhp()
const skip = 'reason' in runtime ? runtime.reason : false
const phpPath = 'path' in runtime ? runtime.path : ''

const SHOP = 'workshop-a'
const VARIANT = 'ring-56t'
const ORDER_ID = '77777777-8888-4999-8aaa-bbbbbbbbbbbb'
const REVISION = '88888888-9999-4aaa-8bbb-cccccccccccc'
const SESSION = '11111111-2222-4333-8444-555555555555'
const SUBMISSION = '55555555-6666-4777-8888-999999999999'
const TOKEN = 'SYNTH_PHP_EXPORT_SECRET_TOKEN_61'
const CONFIRMED_AT = '2026-12-25T10:11:12.000Z'
const PUBLISHED_AT = '2026-12-24T12:05:00.000Z'
const CREATED_AT = '2026-12-24T12:00:00.000Z'

type Json = Record<string, unknown>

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
  const sessionSaveDir = mkdtempSync(join(tmpdir(), 'engraving-php-export-'))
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
  assert.equal(response.headers.get('content-disposition'), null, label)
  assert.equal(response.headers.get('set-cookie'), null, label)
}

type RawShopResponse = {
  status: number
  headers: Headers
  buffer: Buffer
  text: string
}

async function fetchRaw(
  baseUrl: string,
  path: string,
  options: { method?: string; headers?: Record<string, string> } = {},
): Promise<RawShopResponse> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: options.headers,
  })
  const buffer = Buffer.from(await response.arrayBuffer())
  return { status: response.status, headers: response.headers, buffer, text: buffer.toString('utf8') }
}

function setCookieHeaders(headers: Headers): string[] {
  const extended = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof extended.getSetCookie === 'function') return extended.getSetCookie()
  const single = headers.get('set-cookie')
  return single ? [single] : []
}

function exportQuery(orderId = ORDER_ID, lineId = 'line-good', format: 'svg' | 'pdf' = 'svg'): string {
  return `/workshop.php?orderId=${encodeURIComponent(orderId)}&lineId=${encodeURIComponent(lineId)}&export=${format}`
}

test(
  'workshop page renders export links only for reproducible lines with safe escaped hrefs and held notes',
  { skip },
  async () => {
    await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
      const responses: RawShopResponse[] = []
      const requests: RecordedRequest[] = []
      const dangerousName = 'Good <script>window.__xss=1</script> 56'
      const dangerousHeldName = 'Held <img src=x onerror=alert(1)>'
      const goodLine = workshopLine({ orderLineId: 'line-good', name: dangerousName })
      const heldLine = workshopLine({
        orderLineId: 'line-held',
        name: dangerousHeldName,
        revision: null,
        preview: null,
        machineFit: { status: 'outside', advisory: true, reviewRequired: true },
        itemFit: {
          valid: false,
          blockers: [{ code: 'out-of-area', layerId: 'caption' }],
          affectedLetters: [],
          layers: [
            {
              layerId: 'caption',
              type: 'text',
              valid: false,
              error: 'outside',
              outsideCount: 1,
              bounds: { x: -5, y: -90, width: 10, height: 10 },
            },
          ],
        },
        reproducible: false,
        reproductionIssues: ['revision_missing'],
        productionOutputAllowed: false,
      })
      mock.respond = (request) => {
        if (request.method === 'GET' && /\/orders\/[^/]+\/workshop$/.test(request.url)) {
          requests.push(request)
          return jsonReply(
            200,
            workshopResponse(ORDER_ID.toUpperCase(), {
              status: 'hold_review',
              productionOutputAllowed: false,
              machineReviewRequired: true,
              lines: [heldLine, goodLine],
            }),
          )
        }
        return jsonReply(404, { error: 'not_found' })
      }
      const response = await fetchRaw(shopUrl, `/workshop.php?orderId=${ORDER_ID}`, {
        headers: {
          authorization: 'Bearer browser-secret-token',
          cookie: 'PHPSESSID=shopper-secret',
          origin: 'http://127.0.0.1:9999',
        },
      })
      responses.push(response)
      assertHtmlPage(response, 200, 'workshop links page')
      assert.equal(setCookieHeaders(response.headers).length, 0)
      assert.equal(response.text.includes(TOKEN), false)
      assert.equal(response.text.includes('browser-secret-token'), false)
      assert.equal(requests.length, 1)
      assert.equal(requests[0].url, `/shops/${SHOP}/orders/${ORDER_ID.toLowerCase()}/workshop`)
      assert.equal(requests[0].headers.authorization, `Bearer ${TOKEN}`)
      assert.equal(requests[0].headers.cookie, undefined)
      assert.equal(requests[0].headers.origin, undefined)

      const goodStart = response.text.indexOf('data-workshop-line="line-good"')
      const heldStart = response.text.indexOf('data-workshop-line="line-held"')
      assert.ok(goodStart >= 0 && heldStart >= 0)
      const goodArticle = response.text.slice(goodStart, response.text.indexOf('</article>', goodStart))
      const heldArticle = response.text.slice(heldStart, response.text.indexOf('</article>', heldStart))
      const base = `/workshop.php?orderId=${ORDER_ID}`
      const svgHref = escapeHtml(`${base}&lineId=line-good&export=svg`)
      const pdfHref = escapeHtml(`${base}&lineId=line-good&export=pdf`)
      assert.ok(
        goodArticle.includes(
          `<a class="export-link" data-export-link="svg" href="${svgHref}" download>Download SVG artwork</a>`,
        ),
      )
      assert.ok(
        goodArticle.includes(
          `<a class="export-link" data-export-link="pdf" href="${pdfHref}" download>Download placement PDF (1:1)</a>`,
        ),
      )
      assert.equal((goodArticle.match(/<a\b/g) ?? []).length, 2)
      assert.equal(heldArticle.includes('data-export-link'), false)
      assert.equal(heldArticle.includes('<a'), false)
      assert.equal(heldArticle.includes('export='), false)
      assert.match(heldArticle, /data-export-held="true"/)
      assert.match(heldArticle, /No download is available\./)
      assert.equal((response.text.match(/<a\b/g) ?? []).length, 2)
      assert.equal((response.text.match(/data-export-link="svg"/g) ?? []).length, 1)
      assert.equal((response.text.match(/data-export-link="pdf"/g) ?? []).length, 1)
      assert.equal(/javascript:/i.test(response.text), false)
      assert.equal(/href="(?:https?:)?\/\//i.test(response.text), false)
      assert.equal(
        /<(?:script|img|form|button|input|textarea|select|iframe|object|embed)\b/i.test(response.text),
        false,
      )
      assert.equal(response.text.includes(dangerousName), false)
      assert.equal(response.text.includes(dangerousHeldName), false)
      assert.ok(response.text.includes(escapeHtml(dangerousName)))
      assert.ok(response.text.includes(escapeHtml(dangerousHeldName)))
      assert.match(response.text, /data-reproducible="false"/)
      assert.match(response.text, /data-reproducible="true"/)

      assert.deepEqual(readdirSync(sessionSaveDir), [])
      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

test(
  'export download streams exact SVG/PDF bytes with safe headers, server-only bearer call and no session mutation',
  { skip },
  async () => {
    await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
      const responses: RawShopResponse[] = []
      const requests: RecordedRequest[] = []
      const svgText =
        '<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="2mm" viewBox="0 0 10 2" fill="black" stroke="none"><path d="M0 0h10v2H0z"/></svg>'
      const pdfBytes = Buffer.concat([
        Buffer.from('%PDF-1.7\n'),
        Buffer.from([0x00, 0xff, 0xfe, 0x0d, 0x0a, 0x80]),
        Buffer.from('\n%%EOF\n'),
      ])
      mock.respond = (request) => {
        requests.push(request)
        if (request.url === `/shops/${SHOP}/orders/${ORDER_ID}/lines/line-good/artwork.svg`) {
          return {
            status: 200,
            headers: { 'content-type': 'image/svg+xml; charset=utf-8' },
            body: svgText,
          }
        }
        if (request.url === `/shops/${SHOP}/orders/${ORDER_ID}/lines/.line~a/placement.pdf`) {
          return {
            status: 200,
            headers: { 'content-type': 'application/pdf' },
            body: pdfBytes,
          }
        }
        return jsonReply(404, { error: 'not_found' })
      }
      const sentinelPath = join(sessionSaveDir, 'sess_sentinel')
      writeFileSync(sentinelPath, 'sentinel-session-content', 'utf8')
      const browserHeaders = {
        authorization: 'Bearer browser-secret-token',
        cookie: 'PHPSESSID=shopper-secret; theme=dark',
        origin: 'http://127.0.0.1:9999',
        referer: 'http://127.0.0.1:9999/page',
        'x-forwarded-for': '203.0.113.5',
        'x-custom': 'should-not-forward',
        'user-agent': 'BrowserAgent/1.0',
      }
      const svg = await fetchRaw(
        shopUrl,
        `${exportQuery(ORDER_ID.toUpperCase(), 'line-good', 'svg')}&extra=ignored`,
        { headers: browserHeaders },
      )
      responses.push(svg)
      assert.equal(svg.status, 200, svg.text)
      assert.equal(svg.headers.get('content-type'), 'image/svg+xml; charset=utf-8')
      assert.equal(
        svg.headers.get('content-disposition'),
        `attachment; filename="${ORDER_ID}-line-good-artwork.svg"`,
      )
      assert.equal(svg.headers.get('content-length'), String(Buffer.byteLength(svgText, 'utf8')))
      assert.equal(svg.headers.get('cache-control'), 'no-store')
      assert.equal(svg.headers.get('x-content-type-options'), 'nosniff')
      assert.equal(svg.headers.get('set-cookie'), null)
      assert.equal(svg.buffer.toString('utf8'), svgText)
      assert.equal(svg.text.startsWith('<svg'), true)
      assert.equal(svg.text.includes('<html>'), false)
      assert.equal(svg.text.includes(TOKEN), false)

      const pdf = await fetchRaw(shopUrl, exportQuery(ORDER_ID, '.line~a', 'pdf'), {
        headers: browserHeaders,
      })
      responses.push(pdf)
      assert.equal(pdf.status, 200, pdf.text)
      assert.equal(pdf.headers.get('content-type'), 'application/pdf')
      assert.equal(
        pdf.headers.get('content-disposition'),
        `attachment; filename="${ORDER_ID}-line_a-placement.pdf"`,
      )
      assert.equal(pdf.headers.get('content-length'), String(pdfBytes.length))
      assert.equal(pdf.headers.get('cache-control'), 'no-store')
      assert.equal(pdf.headers.get('x-content-type-options'), 'nosniff')
      assert.equal(pdf.headers.get('set-cookie'), null)
      assert.equal(Buffer.compare(pdf.buffer, pdfBytes), 0)
      assert.match(pdf.text.slice(0, 5), /^%PDF-/)
      assert.equal(pdf.text.includes('<html>'), false)

      assert.equal(requests.length, 2)
      const svgUpstream = requests[0]
      assert.equal(svgUpstream.method, 'GET')
      assert.equal(svgUpstream.url, `/shops/${SHOP}/orders/${ORDER_ID}/lines/line-good/artwork.svg`)
      assert.equal(svgUpstream.headers.authorization, `Bearer ${TOKEN}`)
      assert.equal(svgUpstream.headers.cookie, undefined)
      assert.equal(svgUpstream.headers.origin, undefined)
      assert.equal(svgUpstream.headers.referer, undefined)
      assert.equal(svgUpstream.headers['x-forwarded-for'], undefined)
      assert.equal(svgUpstream.headers['x-custom'], undefined)
      assert.equal(svgUpstream.headers['user-agent'] !== 'BrowserAgent/1.0', true)
      assert.equal(svgUpstream.body, '')
      assert.equal(JSON.stringify(svgUpstream.headers).includes('browser-secret-token'), false)
      assert.equal(JSON.stringify(svgUpstream.headers).includes('shopper-secret'), false)
      const pdfUpstream = requests[1]
      assert.equal(pdfUpstream.method, 'GET')
      assert.equal(pdfUpstream.url, `/shops/${SHOP}/orders/${ORDER_ID}/lines/.line~a/placement.pdf`)
      assert.equal(pdfUpstream.headers.authorization, `Bearer ${TOKEN}`)
      assert.equal(pdfUpstream.body, '')
      assert.equal(pdfUpstream.headers.cookie, undefined)

      assert.deepEqual(readdirSync(sessionSaveDir), ['sess_sentinel'])
      assert.equal(readFileSync(sentinelPath, 'utf8'), 'sentinel-session-content')
      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

test(
  'export downloads enforce GET, strict query validation and configured token before any service call',
  { skip },
  async () => {
    await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers, startServer }) => {
      const responses: RawShopResponse[] = []
      const requests: RecordedRequest[] = []
      mock.respond = (request) => {
        requests.push(request)
        return jsonReply(500, { error: 'unexpected_call' })
      }
      const localCases: Array<{
        label: string
        path: string
        method?: string
        status: number
        allow?: string
      }> = []
      for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'HEAD']) {
        localCases.push({
          label: `${method} export`,
          path: exportQuery(),
          method,
          status: 405,
          allow: 'GET',
        })
      }
      const invalidQueries: Array<[string, string]> = [
        ['missing orderId', `/workshop.php?lineId=line-good&export=svg`],
        ['empty orderId', `/workshop.php?orderId=&lineId=line-good&export=svg`],
        ['malformed orderId', `/workshop.php?orderId=not-a-uuid&lineId=line-good&export=svg`],
        ['orderId suffix', `/workshop.php?orderId=${ORDER_ID}x&lineId=line-good&export=svg`],
        ['orderId array', `/workshop.php?orderId[]=${ORDER_ID}&lineId=line-good&export=svg`],
        ['missing lineId', `/workshop.php?orderId=${ORDER_ID}&export=svg`],
        ['missing export', `/workshop.php?orderId=${ORDER_ID}&lineId=line-good`],
        ['empty lineId', `/workshop.php?orderId=${ORDER_ID}&lineId=&export=svg`],
        ['dot-only lineId', `/workshop.php?orderId=${ORDER_ID}&lineId=..&export=svg`],
        ['slash lineId', `/workshop.php?orderId=${ORDER_ID}&lineId=bad%2Fid&export=svg`],
        ['NUL lineId', `/workshop.php?orderId=${ORDER_ID}&lineId=line%00good&export=svg`],
        ['overlong lineId', `/workshop.php?orderId=${ORDER_ID}&lineId=${'x'.repeat(201)}&export=svg`],
        ['array lineId', `/workshop.php?orderId=${ORDER_ID}&lineId[]=line-good&export=svg`],
        ['empty export', `/workshop.php?orderId=${ORDER_ID}&lineId=line-good&export=`],
        ['uppercase export', `/workshop.php?orderId=${ORDER_ID}&lineId=line-good&export=SVG`],
        ['png export', `/workshop.php?orderId=${ORDER_ID}&lineId=line-good&export=png`],
        ['array export', `/workshop.php?orderId=${ORDER_ID}&lineId=line-good&export[]=svg`],
        [
          'script lineId',
          `/workshop.php?orderId=${ORDER_ID}&lineId=%3Cscript%3EMARKER%3C%2Fscript%3E&export=svg`,
        ],
      ]
      for (const [label, path] of invalidQueries) localCases.push({ label, path, status: 400 })
      for (const entry of localCases) {
        const response = await fetchRaw(shopUrl, entry.path, { method: entry.method ?? 'GET' })
        responses.push(response)
        assertHtmlPage(response, entry.status, entry.label)
        if (entry.allow) assert.equal(response.headers.get('allow'), entry.allow, entry.label)
        assert.equal(response.text.includes('MARKER'), false, entry.label)
        assert.equal(response.text.includes(TOKEN), false, entry.label)
        if (entry.status === 400) {
          assert.match(response.text, /Storefront example/, entry.label)
          assert.match(
            response.text,
            /A valid orderId query parameter is required\.|A valid orderId, lineId and export=svg\|pdf query are required/,
            entry.label,
          )
        }
      }
      assert.equal(requests.length, 0, 'local validation must not call the service')

      for (const [label, merchantToken] of [
        ['missing token', undefined],
        ['blank token', '   '],
        ['control token', 'bad\u0001token'],
      ] as Array<[string, string | undefined]>) {
        const unconfigured = await startServer(merchantToken === undefined ? {} : { merchantToken })
        const response = await fetchRaw(unconfigured.url, exportQuery())
        responses.push(response)
        assertHtmlPage(response, 503, label)
        assert.match(response.text, /not configured on this server/i, label)
        assert.match(response.text, /MERCHANT_TOKEN/, label)
      }
      assert.equal(requests.length, 0, 'unconfigured token must not call the service')
      assert.deepEqual(readdirSync(sessionSaveDir), [])
      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)

test(
  'export downloads map 404/409 upstream errors to safe pages and reject invalid or oversized success bodies',
  { skip },
  async () => {
    await withWorkshopStore(async ({ shopUrl, mock, sessionSaveDir, servers }) => {
      const responses: RawShopResponse[] = []
      const requests: RecordedRequest[] = []
      const marker = 'UPSTREAM_EXPORT_MARKER'
      const validSvg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1v1H0z"/></svg>'
      const validPdf = '%PDF-1.7\nbody\n%%EOF\n'
      const validSvgReply = () => ({
        status: 200,
        headers: { 'content-type': 'image/svg+xml; charset=utf-8' },
        body: validSvg,
      })
      const validPdfReply = () => ({
        status: 200,
        headers: { 'content-type': 'application/pdf' },
        body: validPdf,
      })
      const failureCases: Array<{
        label: string
        format: 'svg' | 'pdf'
        reply: () =>
          | ReturnType<typeof jsonReply>
          | ReturnType<typeof validSvgReply>
          | ReturnType<typeof validPdfReply>
          | { status: number; headers: Record<string, string>; body: Buffer | string }
          | { destroy: true }
        status: number
        text?: RegExp
      }> = [
        {
          label: '404 order_not_found',
          format: 'svg',
          reply: () => jsonReply(404, { error: 'order_not_found' }),
          status: 404,
          text: /Order not found\./,
        },
        {
          label: '404 line_not_found',
          format: 'pdf',
          reply: () => jsonReply(404, { error: 'line_not_found' }),
          status: 404,
          text: /Order line not found\./,
        },
        {
          label: '404 other error',
          format: 'svg',
          reply: () => jsonReply(404, { error: 'not_found', marker }),
          status: 502,
        },
        {
          label: '404 malformed body',
          format: 'svg',
          reply: () => jsonReply(404, `not-json-${marker}`),
          status: 502,
        },
        {
          label: '404 array body',
          format: 'svg',
          reply: () => jsonReply(404, [marker]),
          status: 502,
        },
        {
          label: '409 reproduction_failed',
          format: 'svg',
          reply: () => jsonReply(409, { error: 'reproduction_failed', issues: ['revision_missing', marker] }),
          status: 409,
          text: /could not be reproduced/i,
        },
        {
          label: '409 export_failed',
          format: 'pdf',
          reply: () => jsonReply(409, { error: 'export_failed', marker }),
          status: 409,
          text: /could not be generated/i,
        },
        {
          label: 'R3-01 409 export_failed for incomplete static PNG',
          format: 'pdf',
          reply: () =>
            jsonReply(409, {
              error: 'export_failed',
              detail: 'Archived PNG image has incomplete or extra image data.',
              marker,
            }),
          status: 409,
          text: /could not be generated/i,
        },
        {
          label: '409 other error',
          format: 'pdf',
          reply: () => jsonReply(409, { error: 'other', marker }),
          status: 502,
        },
        {
          label: '409 malformed body',
          format: 'svg',
          reply: () => jsonReply(409, `bad-${marker}`),
          status: 502,
        },
        {
          label: '401 unauthorized',
          format: 'svg',
          reply: () => jsonReply(401, { error: 'unauthorized', marker }),
          status: 502,
        },
        {
          label: '403 forbidden',
          format: 'pdf',
          reply: () => jsonReply(403, { error: 'forbidden', marker }),
          status: 502,
        },
        {
          label: '413 payload_too_large',
          format: 'svg',
          reply: () => jsonReply(413, { error: 'export_too_large', marker }),
          status: 502,
        },
        {
          label: '500 internal_error',
          format: 'svg',
          reply: () => jsonReply(500, { error: 'internal_error', marker }),
          status: 502,
        },
        {
          label: '503 service_unavailable',
          format: 'pdf',
          reply: () => jsonReply(503, { error: 'service_unavailable', marker }),
          status: 502,
        },
        {
          label: '302 redirect not followed',
          format: 'svg',
          reply: () => ({
            status: 302,
            headers: {
              location: 'http://127.0.0.1:1/redirected',
              'content-type': 'text/plain',
            },
            body: marker,
          }),
          status: 502,
        },
        {
          label: 'network failure',
          format: 'pdf',
          reply: () => ({ destroy: true }),
          status: 502,
        },
        {
          label: 'svg wrong content type',
          format: 'svg',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'image/svg+xml' },
            body: validSvg,
          }),
          status: 502,
        },
        {
          label: 'pdf wrong content type',
          format: 'pdf',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'application/pdf; charset=binary' },
            body: validPdf,
          }),
          status: 502,
        },
        {
          label: 'svg html body',
          format: 'svg',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'image/svg+xml; charset=utf-8' },
            body: `<html>${marker}</html>`,
          }),
          status: 502,
        },
        {
          label: 'svg unclosed body',
          format: 'svg',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'image/svg+xml; charset=utf-8' },
            body: `<svg>${marker}`,
          }),
          status: 502,
        },
        {
          label: 'svg NUL body',
          format: 'svg',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'image/svg+xml; charset=utf-8' },
            body: `<svg>${marker}\u0000</svg>`,
          }),
          status: 502,
        },
        {
          label: 'svg invalid UTF-8 body',
          format: 'svg',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'image/svg+xml; charset=utf-8' },
            body: Buffer.concat([Buffer.from('<svg>'), Buffer.from([0xff]), Buffer.from('</svg>')]),
          }),
          status: 502,
        },
        {
          label: 'svg empty body',
          format: 'svg',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'image/svg+xml; charset=utf-8' },
            body: '',
          }),
          status: 502,
        },
        {
          label: 'pdf wrong signature',
          format: 'pdf',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'application/pdf' },
            body: `not-a-pdf-${marker}%%EOF`,
          }),
          status: 502,
        },
        {
          label: 'pdf missing EOF',
          format: 'pdf',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'application/pdf' },
            body: `%PDF-1.7\n${marker}`,
          }),
          status: 502,
        },
        {
          label: 'pdf EOF too early',
          format: 'pdf',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'application/pdf' },
            body: `%PDF-1.7\n%%EOF\n${'A'.repeat(3000)}`,
          }),
          status: 502,
        },
        {
          label: 'pdf empty body',
          format: 'pdf',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'application/pdf' },
            body: '',
          }),
          status: 502,
        },
        {
          label: 'oversize response body',
          format: 'svg',
          reply: () => ({
            status: 200,
            headers: { 'content-type': 'image/svg+xml; charset=utf-8' },
            body: `<svg>${'a'.repeat(32 * 1024 * 1024 + 16)}</svg>`,
          }),
          status: 502,
        },
      ]
      for (const entry of failureCases) {
        mock.respond = (request) => {
          requests.push(request)
          return entry.reply() as ReturnType<typeof jsonReply>
        }
        const before = requests.length
        const response = await fetchRaw(shopUrl, exportQuery(ORDER_ID, 'line-good', entry.format))
        responses.push(response)
        assertHtmlPage(response, entry.status, entry.label)
        assert.equal(response.text.includes(marker), false, entry.label)
        assert.equal(response.text.includes(TOKEN), false, entry.label)
        assert.equal(response.text.includes('<svg>'), false, entry.label)
        assert.equal(response.text.includes('%PDF-'), false, entry.label)
        assert.equal(response.headers.get('content-disposition'), null, entry.label)
        if (entry.text) assert.match(response.text, entry.text, entry.label)
        if (entry.status === 404 || entry.status === 409) {
          assert.match(response.text, /Storefront example/, entry.label)
        }
        assert.equal(requests.length, before + 1, entry.label)
        const upstream = requests.at(-1)!
        assert.equal(upstream.method, 'GET', entry.label)
        assert.equal(
          upstream.url,
          `/shops/${SHOP}/orders/${ORDER_ID}/lines/line-good/${entry.format === 'svg' ? 'artwork.svg' : 'placement.pdf'}`,
          entry.label,
        )
        assert.equal(upstream.headers.authorization, `Bearer ${TOKEN}`, entry.label)
      }

      // Minimal valid bodies still succeed after the strict validators.
      mock.respond = (request) => {
        requests.push(request)
        return request.url.endsWith('/artwork.svg') ? validSvgReply() : validPdfReply()
      }
      const validSvgResponse = await fetchRaw(shopUrl, exportQuery(ORDER_ID, 'line-good', 'svg'))
      responses.push(validSvgResponse)
      assert.equal(validSvgResponse.status, 200)
      assert.equal(validSvgResponse.text, validSvg)
      assert.equal(validSvgResponse.headers.get('content-type'), 'image/svg+xml; charset=utf-8')
      const validPdfResponse = await fetchRaw(shopUrl, exportQuery(ORDER_ID, 'line-good', 'pdf'))
      responses.push(validPdfResponse)
      assert.equal(validPdfResponse.status, 200)
      assert.equal(validPdfResponse.text, validPdf)
      assert.equal(validPdfResponse.headers.get('content-type'), 'application/pdf')
      assert.equal(validPdfResponse.headers.get('set-cookie'), null)

      assert.deepEqual(readdirSync(sessionSaveDir), [])
      assertNoPhpWarnings(servers)
      assertNoTokenOutput(responses, servers, sessionSaveDir, TOKEN)
    })
  },
)
