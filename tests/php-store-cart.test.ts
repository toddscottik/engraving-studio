import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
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
} from './php-store-helpers.ts'

const runtime = findPhp()
const skip = 'reason' in runtime ? runtime.reason : false
const phpPath = 'path' in runtime ? runtime.path : ''

const SHOP = 'workshop-a'
const VARIANT = 'ring-56t'
const REVISION = '77777777-8888-4999-8aaa-bbbbbbbbbbbb'
const SESSION_A = '11111111-2222-4333-8444-555555555555'
const SESSION_B = '22222222-3333-4444-8555-666666666666'
const SESSION_C = '33333333-4444-4555-8666-777777777777'
const SESSION_D = '44444444-5555-4666-8777-888888888888'
const SUB_A = '55555555-6666-4777-8888-999999999999'
const SUB_B = '66666666-7777-4888-8999-aaaaaaaaaaaa'
const SUB_C = '77777777-8888-4999-8aaa-bbbbbbbbbbbb'
const SUB_D = '88888888-9999-4aaa-8bbb-cccccccccccc'
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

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

function cloneObject<T>(value: T): Json {
  return structuredClone(value) as unknown as Json
}

function submissionPathFor(
  shopId: string,
  variantId: string,
  sessionId: string,
  submissionId: string,
): string {
  return `/shops/${shopId}/variants/${variantId}/shopper-sessions/${sessionId}/submissions/${submissionId}`
}

function submissionPath(sessionId: string, submissionId: string): string {
  return submissionPathFor(SHOP, VARIANT, sessionId, submissionId)
}

function serveSnapshots(mock: MockServiceType, snapshots: Map<string, unknown>): void {
  mock.respond = (request) => {
    if (request.method !== 'GET') {
      return {
        status: 405,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ error: 'method_not_allowed' }),
      }
    }
    const match = request.url.match(
      /^\/shops\/([^/]+)\/variants\/([^/]+)\/shopper-sessions\/([^/]+)\/submissions\/([^/]+)$/,
    )
    if (!match) {
      return {
        status: 404,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ error: 'not_found' }),
      }
    }
    const [, shopId, variantId, sessionId, submissionId] = match
    if (shopId !== SHOP || variantId !== VARIANT) {
      return {
        status: 404,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ error: 'not_found' }),
      }
    }
    const value = snapshots.get(`${sessionId}/${submissionId}`)
    return {
      status: value === undefined ? 404 : 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: value === undefined ? JSON.stringify({ error: 'not_found' }) : JSON.stringify(value),
    }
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

function lineCountInPage(html: string): number {
  return html.split('data-cart-line="').length - 1
}

async function withStore(
  run: (context: {
    shopUrl: string
    mock: MockServiceType
    startServer: (options?: { shopId?: string; variantId?: string }) => Promise<PhpServer>
    sessionSaveDir: string
  }) => Promise<void>,
): Promise<void> {
  const mock = new MockService()
  const dist = createEmbedDist()
  const sessionSaveDir = mkdtempSync(join(tmpdir(), 'engraving-php-sessions-'))
  await mock.start()
  const servers: PhpServer[] = []
  const startServer = async (options: { shopId?: string; variantId?: string } = {}) => {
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
    const server = await startServer()
    await run({ shopUrl: server.url, mock, startServer, sessionSaveDir })
  } finally {
    for (const server of servers) await server.stop()
    await mock.stop()
    dist.cleanup()
    rmSync(sessionSaveDir, { recursive: true, force: true })
  }
}

test(
  'cart attaches verified submissions, isolates independent lines and edits only the matching lineId',
  { skip },
  async () => {
    const snapshots = new Map<string, unknown>([
      [`${SESSION_A}/${SUB_A}`, snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
      [`${SESSION_B}/${SUB_B}`, snapshot(SESSION_B, SUB_B, 'BRAVO 56')],
      [`${SESSION_C}/${SUB_C}`, snapshot(SESSION_C, SUB_C, 'CHARLIE 56')],
    ])
    // Give BRAVO a different finish so the two lines stay visibly independent.
    const bravo = snapshots.get(`${SESSION_B}/${SUB_B}`) as ReturnType<typeof snapshot>
    bravo.finishId = 'black'
    bravo.finish = { id: 'black', name: 'Black oxide', color: '#111111' }

    await withStore(async ({ shopUrl, mock }) => {
      serveSnapshots(mock, snapshots)
      const jar = new CookieJar()

      const first = await postCart(shopUrl, jar, { sessionId: SESSION_A, submissionId: SUB_A })
      assert.equal(first.status, 200, first.text)
      assert.equal(first.body && (first.body as Json).ok, true)
      const firstBody = first.body as Json
      const lineA = firstBody.lineId as string
      assert.match(lineA, uuidV4)
      assert.equal(firstBody.updated, false)
      assert.equal(firstBody.lineCount, 1)
      assert.equal(firstBody.submissionId, SUB_A)
      assert.match(first.headers.get('set-cookie') ?? '', /HttpOnly/i)
      assert.match(first.headers.get('set-cookie') ?? '', /SameSite=Lax/i)
      assert.equal(first.headers.get('access-control-allow-origin'), null)
      const upstream = mock.lastRequest()
      assert.equal(upstream.method, 'GET')
      assert.equal(upstream.url, submissionPath(SESSION_A, SUB_A))
      assert.equal(upstream.headers.cookie, undefined)
      assert.equal(upstream.headers.authorization, undefined)

      // Repeating the same attach returns the existing line without duplicating.
      const repeated = await postCart(shopUrl, jar, { sessionId: SESSION_A, submissionId: SUB_A })
      assert.equal(repeated.status, 200)
      assert.equal((repeated.body as Json).lineId, lineA)
      assert.equal((repeated.body as Json).updated, false)
      assert.equal((repeated.body as Json).lineCount, 1)
      let page = await shopFetch(shopUrl, '/', { jar })
      assert.equal(page.status, 200)
      assert.equal(lineCountInPage(page.text), 1)
      assert.equal((page.text.match(new RegExp(`data-cart-line="${lineA}"`, 'g')) ?? []).length, 1)
      assert.match(page.text, /ALPHA 56/)
      assert.match(page.text, /Satin silver/)
      assert.match(page.text, /Submission <code>55555555-6666-4777-8888-999999999999<\/code>/)
      assert.match(page.text, new RegExp(`data-edit-line="${lineA}"`))
      assert.match(page.text, new RegExp(`href="/\\?edit=${lineA}"`))

      // A second submitted design for the same variant becomes its own line.
      const second = await postCart(shopUrl, jar, { sessionId: SESSION_B, submissionId: SUB_B })
      assert.equal(second.status, 200)
      const lineB = (second.body as Json).lineId as string
      assert.match(lineB, uuidV4)
      assert.notEqual(lineB, lineA)
      assert.equal((second.body as Json).updated, false)
      assert.equal((second.body as Json).lineCount, 2)
      page = await shopFetch(shopUrl, '/', { jar })
      assert.equal(lineCountInPage(page.text), 2)
      assert.match(page.text, /ALPHA 56/)
      assert.match(page.text, /BRAVO 56/)
      assert.match(page.text, /Black oxide/)
      assert.match(page.text, /fill="#111111"/)
      assert.match(page.text, /fill="#A9B4C0"/)
      assert.match(page.text, /data-cart-count="2"/)

      // Editing one line replaces only that line in place.
      const edited = await postCart(shopUrl, jar, {
        sessionId: SESSION_C,
        submissionId: SUB_C,
        lineId: lineA,
      })
      assert.equal(edited.status, 200, edited.text)
      assert.equal((edited.body as Json).ok, true)
      assert.equal((edited.body as Json).lineId, lineA)
      assert.equal((edited.body as Json).updated, true)
      assert.equal((edited.body as Json).lineCount, 2)
      assert.equal((edited.body as Json).submissionId, SUB_C)
      page = await shopFetch(shopUrl, '/', { jar })
      assert.equal(lineCountInPage(page.text), 2)
      assert.match(page.text, /CHARLIE 56/)
      assert.match(page.text, /BRAVO 56/)
      assert.doesNotMatch(page.text, /ALPHA 56/)
      assert.match(page.text, new RegExp(`data-cart-line="${lineA}"[\\s\\S]*?CHARLIE 56`))
      assert.match(page.text, new RegExp(`data-cart-line="${lineB}"[\\s\\S]*?BRAVO 56`))
      assert.match(page.text, /Submission <code>77777777-8888-4999-8aaa-bbbbbbbbbbbb<\/code>/)
      assert.match(page.text, /Submission <code>66666666-7777-4888-8999-aaaaaaaaaaaa<\/code>/)

      // Editing a line that is not in this PHP-session cart fails closed.
      const missingLine = await postCart(shopUrl, jar, {
        sessionId: SESSION_C,
        submissionId: SUB_C,
        lineId: '99999999-aaaa-4bbb-8ccc-dddddddddddd',
      })
      assert.equal(missingLine.status, 404)
      assert.deepEqual(missingLine.body, { ok: false, error: 'line_not_found' })
      page = await shopFetch(shopUrl, '/', { jar })
      assert.equal(lineCountInPage(page.text), 2)
      assert.match(page.text, /CHARLIE 56/)
      assert.match(page.text, /BRAVO 56/)

      // Another shopper session's cart neither sees nor edits the first cart's line.
      const jar2 = new CookieJar()
      snapshots.set(`${SESSION_D}/${SUB_D}`, snapshot(SESSION_D, SUB_D, 'DELTA 56'))
      serveSnapshots(mock, snapshots)
      const other = await postCart(shopUrl, jar2, { sessionId: SESSION_D, submissionId: SUB_D })
      assert.equal(other.status, 200)
      const lineD = (other.body as Json).lineId as string
      assert.notEqual(lineD, lineA)
      const crossEdit = await postCart(shopUrl, jar2, {
        sessionId: SESSION_D,
        submissionId: SUB_D,
        lineId: lineA,
      })
      assert.equal(crossEdit.status, 404)
      assert.deepEqual(crossEdit.body, { ok: false, error: 'line_not_found' })
      const page2 = await shopFetch(shopUrl, '/', { jar: jar2 })
      assert.equal(lineCountInPage(page2.text), 1)
      assert.match(page2.text, /DELTA 56/)
      assert.doesNotMatch(page2.text, /CHARLIE 56|BRAVO 56|ALPHA 56/)
      const page1After = await shopFetch(shopUrl, '/', { jar })
      assert.equal(lineCountInPage(page1After.text), 2)
      assert.match(page1After.text, /CHARLIE 56/)
      assert.match(page1After.text, /BRAVO 56/)
    })
  },
)

test(
  'cart request validation and snapshot verification reject failures without changing the cart',
  { skip },
  async () => {
    await withStore(async ({ shopUrl, mock }) => {
      const jar = new CookieJar()
      const snapshots = new Map<string, unknown>([
        [`${SESSION_A}/${SUB_A}`, snapshot(SESSION_A, SUB_A, 'SAFE 56')],
      ])
      serveSnapshots(mock, snapshots)
      const seed = await postCart(shopUrl, jar, { sessionId: SESSION_A, submissionId: SUB_A })
      assert.equal(seed.status, 200)
      const seedLine = (seed.body as Json).lineId as string
      const before = await shopFetch(shopUrl, '/', { jar })
      assert.equal(lineCountInPage(before.text), 1)
      assert.match(before.text, /SAFE 56/)

      // Strict request shape, method, content type and size checks happen before
      // any upstream verification or cart change.
      mock.clear()
      const requestCases: Array<{
        label: string
        run: () => Promise<Awaited<ReturnType<typeof shopFetch>>>
        status: number
        error: string
      }> = [
        {
          label: 'GET method',
          run: () => shopFetch(shopUrl, '/cart.php', { jar }),
          status: 405,
          error: 'method_not_allowed',
        },
        {
          label: 'missing content type',
          run: () => postCart(shopUrl, jar, { sessionId: SESSION_A, submissionId: SUB_A }, {}),
          status: 415,
          error: 'unsupported_media_type',
        },
        {
          label: 'text content type',
          run: () =>
            postCart(
              shopUrl,
              jar,
              { sessionId: SESSION_A, submissionId: SUB_A },
              {
                'content-type': 'text/plain',
              },
            ),
          status: 415,
          error: 'unsupported_media_type',
        },
        {
          label: 'malformed JSON',
          run: () => postCart(shopUrl, jar, '{'),
          status: 400,
          error: 'invalid_json',
        },
        {
          label: 'empty body',
          run: () => postCart(shopUrl, jar, ''),
          status: 400,
          error: 'invalid_json',
        },
        {
          label: 'JSON array',
          run: () => postCart(shopUrl, jar, '[]'),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'extra key',
          run: () =>
            postCart(shopUrl, jar, {
              sessionId: SESSION_A,
              submissionId: SUB_A,
              preset: { fake: true },
            }),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'invalid session UUID',
          run: () => postCart(shopUrl, jar, { sessionId: 'not-a-uuid', submissionId: SUB_A }),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'invalid submission UUID',
          run: () => postCart(shopUrl, jar, { sessionId: SESSION_A, submissionId: 'x' }),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'invalid lineId',
          run: () =>
            postCart(shopUrl, jar, {
              sessionId: SESSION_A,
              submissionId: SUB_A,
              lineId: '../bad',
            }),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'non-string lineId',
          run: () =>
            postCart(shopUrl, jar, {
              sessionId: SESSION_A,
              submissionId: SUB_A,
              lineId: 42,
            }),
          status: 400,
          error: 'invalid_request',
        },
        {
          label: 'oversized body',
          run: () =>
            postCart(shopUrl, jar, {
              sessionId: SESSION_A,
              submissionId: SUB_A,
              lineId: 'a'.repeat(17 * 1024),
            }),
          status: 413,
          error: 'payload_too_large',
        },
      ]
      for (const entry of requestCases) {
        const response = await entry.run()
        assert.equal(response.status, entry.status, entry.label)
        assert.deepEqual(response.body, { ok: false, error: entry.error }, entry.label)
      }
      assert.equal(mock.requests.length, 0, 'invalid cart requests must not call the service')

      // Each malformed or mismatched snapshot returned by the upstream service
      // is rejected with 404/502 and the existing cart stays unchanged.
      mock.respond = () => ({
        status: 404,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ error: 'not_found' }),
      })
      const notFound = await postCart(shopUrl, jar, { sessionId: SESSION_C, submissionId: SUB_C })
      assert.equal(notFound.status, 404)
      assert.deepEqual(notFound.body, { ok: false, error: 'submission_not_found' })

      const base = snapshot(SESSION_A, SUB_A, 'SAFE 56')
      const mutations: Array<{ label: string; mutate: (value: Json) => void }> = [
        { label: 'wrong shop', mutate: (value) => (value.shopId = 'workshop-b') },
        { label: 'wrong variant', mutate: (value) => (value.variantId = 'ring-50t') },
        { label: 'wrong submission id', mutate: (value) => (value.submissionId = SUB_B) },
        { label: 'wrong session id', mutate: (value) => (value.sessionId = SESSION_B) },
        { label: 'invalid revision id', mutate: (value) => (value.revisionId = 'not-a-uuid') },
        { label: 'missing name', mutate: (value) => delete value.name },
        { label: 'blank name', mutate: (value) => (value.name = '   ') },
        { label: 'non-string name', mutate: (value) => (value.name = 42) },
        { label: 'missing finishId', mutate: (value) => delete value.finishId },
        { label: 'blank finishId', mutate: (value) => (value.finishId = ' ') },
        {
          label: 'finish id mismatch',
          mutate: (value) => ((value.finish as Json).id = 'black'),
        },
        {
          label: 'finish name blank',
          mutate: (value) => ((value.finish as Json).name = ' '),
        },
        {
          label: 'finish color invalid',
          mutate: (value) => ((value.finish as Json).color = 'red'),
        },
        { label: 'fit invalid', mutate: (value) => ((value.fit as Json).valid = false) },
        {
          label: 'fit valid string',
          mutate: (value) => ((value.fit as Json).valid = 'true'),
        },
        {
          label: 'fit blockers nonempty',
          mutate: (value) => ((value.fit as Json).blockers = [{ code: 'font' }]),
        },
        {
          label: 'fit blockers missing',
          mutate: (value) => delete (value.fit as Json).blockers,
        },
        {
          label: 'fit layers empty',
          mutate: (value) => ((value.fit as Json).layers = []),
        },
        {
          label: 'fit layer invalid',
          mutate: (value) => ((value.fit as Json).layers = [{ layerId: 'caption', valid: false }]),
        },
        {
          label: 'preview name mismatch',
          mutate: (value) => ((value.preview as Json).name = 'OTHER'),
        },
        {
          label: 'preview target layer non-string',
          mutate: (value) => ((value.preview as Json).targetLayerId = 5),
        },
        {
          label: 'preview layers empty',
          mutate: (value) => ((value.preview as Json).layers = []),
        },
        {
          label: 'preview layer invalid',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.valid = false
          },
        },
        {
          label: 'preview layer unsupported type',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.type = 'image'
          },
        },
        {
          label: 'preview layer paths non-array',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.paths = 'M0 0Z'
          },
        },
        {
          label: 'preview layer path non-string',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.paths = [42]
          },
        },
        {
          label: 'preview layer path too long',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.paths = ['M'.repeat(200001)]
          },
        },
        {
          label: 'preview layer bounds non-numeric',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.bounds = { x: '1', y: 0, width: 1, height: 1 }
          },
        },
        {
          label: 'preview target empty string',
          mutate: (value) => ((value.preview as Json).targetLayerId = ''),
        },
        {
          label: 'preview target missing from layers',
          mutate: (value) => ((value.preview as Json).targetLayerId = 'missing-layer'),
        },
        {
          label: 'preview target duplicated',
          mutate: (value) => {
            const layers = (value.preview as Json).layers as Json[]
            layers.push(structuredClone(layers[0]))
          },
        },
        {
          label: 'preview target wrong type',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.type = 'svg'
          },
        },
        {
          label: 'preview target empty paths',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.paths = []
          },
        },
        {
          label: 'preview target empty path string',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.paths = ['']
          },
        },
        {
          label: 'preview target missing bounds',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            delete layer.bounds
          },
        },
        {
          label: 'preview target null bounds',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.bounds = null
          },
        },
        {
          label: 'preview target incomplete bounds',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.bounds = { x: -5, y: -90, width: 10 }
          },
        },
        {
          label: 'preview target zero width bounds',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.bounds = { x: -5, y: -90, width: 0, height: 10 }
          },
        },
        {
          label: 'preview target zero height bounds',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.bounds = { x: -5, y: -90, width: 10, height: 0 }
          },
        },
        {
          label: 'preview target negative bounds',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.bounds = { x: -5, y: -90, width: 10, height: -1 }
          },
        },
        {
          label: 'preview layer empty layerId',
          mutate: (value) => {
            const layer = ((value.preview as Json).layers as Json[])[0]
            layer.layerId = ''
          },
        },
        {
          label: 'preview optional layer negative bounds',
          mutate: (value) => {
            const layers = (value.preview as Json).layers as Json[]
            layers.push({
              layerId: 'optional-negative',
              type: 'svg',
              paths: ['M0 0Z'],
              bounds: { x: 0, y: 0, width: -1, height: 1 },
              valid: true,
            })
          },
        },
        {
          label: 'preview optional layer empty path',
          mutate: (value) => {
            const layers = (value.preview as Json).layers as Json[]
            layers.push({
              layerId: 'optional-empty-path',
              type: 'svg',
              paths: [''],
              bounds: null,
              valid: true,
            })
          },
        },
      ]
      for (const entry of mutations) {
        const mutated = cloneObject(base)
        entry.mutate(mutated)
        mock.respond = () => ({
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
          body: JSON.stringify(mutated),
        })
        const response = await postCart(shopUrl, jar, { sessionId: SESSION_A, submissionId: SUB_A })
        assert.equal(response.status, 502, entry.label)
        assert.deepEqual(response.body, { ok: false, error: 'verification_failed' }, entry.label)
      }

      // Malformed JSON, upstream errors and unreachable upstream all map to
      // verification_failed without touching the cart.
      mock.respond = () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: 'not-json',
      })
      const malformed = await postCart(shopUrl, jar, { sessionId: SESSION_A, submissionId: SUB_A })
      assert.equal(malformed.status, 502)
      assert.deepEqual(malformed.body, { ok: false, error: 'verification_failed' })
      mock.respond = () => ({
        status: 500,
        headers: { 'content-type': 'application/json' },
        body: '{"error":"internal_error"}',
      })
      const upstreamError = await postCart(shopUrl, jar, { sessionId: SESSION_A, submissionId: SUB_A })
      assert.equal(upstreamError.status, 502)
      assert.deepEqual(upstreamError.body, { ok: false, error: 'verification_failed' })
      mock.respond = () => ({ destroy: true })
      const unreachable = await postCart(shopUrl, jar, { sessionId: SESSION_A, submissionId: SUB_A })
      assert.equal(unreachable.status, 502)
      assert.deepEqual(unreachable.body, { ok: false, error: 'verification_failed' })

      // The cart still holds exactly the original line after every failure.
      const after = await shopFetch(shopUrl, '/', { jar })
      assert.equal(lineCountInPage(after.text), 1)
      assert.match(after.text, /SAFE 56/)
      assert.match(after.text, new RegExp(`data-cart-line="${seedLine}"`))
      assert.doesNotMatch(after.text, /ALPHA|BRAVO|CHARLIE|DELTA/)

      // Minimal valid snapshots may omit optional finish color, placement and
      // baseline metadata; an optional non-target layer with empty paths is
      // accepted and skipped by the renderer, while target geometry is required.
      const minimal = cloneObject(snapshot(SESSION_B, SUB_B, 'MINIMAL 56'))
      delete (minimal.finish as Json).color
      delete (minimal.preview as Json).placement
      const targetLayer = ((minimal.preview as Json).layers as Json[])[0]
      delete targetLayer.baseline
      delete targetLayer.error
      ;((minimal.preview as Json).layers as Json[]).push({
        layerId: 'optional-empty',
        type: 'svg',
        paths: [],
        bounds: null,
        valid: true,
      })
      mock.respond = () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(minimal),
      })
      const minimalAttach = await postCart(shopUrl, jar, {
        sessionId: SESSION_B,
        submissionId: SUB_B,
      })
      assert.equal(minimalAttach.status, 200, minimalAttach.text)
      assert.equal((minimalAttach.body as Json).updated, false)
      assert.equal((minimalAttach.body as Json).lineCount, 2)
      const minimalLineId = (minimalAttach.body as Json).lineId as string
      const minimalPage = await shopFetch(shopUrl, '/', { jar })
      const minimalLineHtml = minimalPage.text.slice(
        minimalPage.text.indexOf(`data-cart-line="${minimalLineId}"`),
      )
      const previewSvg = minimalLineHtml.match(/<svg class="cart-preview-svg"[\s\S]*?<\/svg>/)?.[0]
      assert.ok(previewSvg, 'missing preview svg')
      assert.equal((previewSvg.match(/<path /g) ?? []).length, 1)
      assert.match(previewSvg, /<path d="M0 0L10 10Z"\/>/)
    })
  },
)

test(
  'another shop-configured storefront cannot retrieve or attach the first shop design',
  { skip },
  async () => {
    await withStore(async ({ shopUrl, mock, startServer }) => {
      const snapshots = new Map<string, unknown>([
        [`${SESSION_A}/${SUB_A}`, snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
      ])
      serveSnapshots(mock, snapshots)
      const jarA = new CookieJar()
      const attachedA = await postCart(shopUrl, jarA, {
        sessionId: SESSION_A,
        submissionId: SUB_A,
      })
      assert.equal(attachedA.status, 200)
      const lineA = (attachedA.body as Json).lineId as string
      const pageA = await shopFetch(shopUrl, '/', { jar: jarA })
      assert.equal(lineCountInPage(pageA.text), 1)
      assert.match(pageA.text, /ALPHA 56/)

      const shopB = await startServer({ shopId: 'workshop-b' })
      const jarB = new CookieJar()
      mock.clear()
      const attachB = await postCart(shopB.url, jarB, {
        sessionId: SESSION_A,
        submissionId: SUB_A,
      })
      assert.equal(attachB.status, 404)
      assert.deepEqual(attachB.body, { ok: false, error: 'submission_not_found' })
      assert.equal(
        mock.lastRequest().url,
        `/shops/workshop-b/variants/${VARIANT}/shopper-sessions/${SESSION_A}/submissions/${SUB_A}`,
      )
      const pageB = await shopFetch(shopB.url, '/', { jar: jarB })
      assert.equal(lineCountInPage(pageB.text), 0)
      assert.doesNotMatch(pageB.text, new RegExp(`ALPHA 56|${lineA}`))
      const editB = await shopFetch(shopB.url, `/?edit=${lineA}`, { jar: jarB })
      assert.match(editB.text, /data-embed-unavailable/)
      assert.doesNotMatch(editB.text, /<iframe/)

      const pageAAfter = await shopFetch(shopUrl, '/', { jar: jarA })
      assert.equal(lineCountInPage(pageAAfter.text), 1)
      assert.match(pageAAfter.text, /ALPHA 56/)
      assert.match(pageAAfter.text, new RegExp(`data-cart-line="${lineA}"`))
    })
  },
)

test(
  'cart accepts exact Unicode finish IDs and names up to documented byte boundaries',
  { skip },
  async () => {
    await withStore(async ({ shopUrl, mock }) => {
      const jar = new CookieJar()
      let counter = 0
      const idsFor = (index: number) => {
        const tail = index.toString(16).padStart(12, '0')
        return {
          sessionId: `a1000000-0000-4000-8000-${tail}`,
          submissionId: `b1000000-0000-4000-8000-${tail}`,
        }
      }
      function nextSnapshot(name?: string) {
        counter += 1
        const ids = idsFor(counter)
        return { snapshot: snapshot(ids.sessionId, ids.submissionId, name ?? `NAME ${counter}`), ids }
      }
      async function attach(current: ReturnType<typeof snapshot>) {
        mock.respond = (request) =>
          request.method === 'GET' && request.url === submissionPath(current.sessionId, current.submissionId)
            ? {
                status: 200,
                headers: { 'content-type': 'application/json; charset=utf-8' },
                body: JSON.stringify(current),
              }
            : {
                status: 404,
                headers: { 'content-type': 'application/json; charset=utf-8' },
                body: JSON.stringify({ error: 'not_found' }),
              }
        return postCart(shopUrl, jar, {
          sessionId: current.sessionId,
          submissionId: current.submissionId,
        })
      }

      const unicodeFinishId = 'é'.repeat(65)
      const exactName = '  Café <n> 56  '
      const { snapshot: unicodeSnapshot } = nextSnapshot(exactName)
      unicodeSnapshot.finishId = unicodeFinishId
      unicodeSnapshot.finish = {
        id: unicodeFinishId,
        name: 'Émail <b>finish</b>  ',
        color: '#123abc',
      }
      const unicodeAttach = await attach(unicodeSnapshot)
      assert.equal(unicodeAttach.status, 200, unicodeAttach.text)
      assert.equal((unicodeAttach.body as Json).ok, true)
      const unicodeLine = (unicodeAttach.body as Json).lineId as string
      let page = await shopFetch(shopUrl, '/', { jar })
      const unicodeLineHtml = page.text.slice(page.text.indexOf(`data-cart-line="${unicodeLine}"`))
      assert.ok(unicodeLineHtml.includes('<h3 class="cart-line-name">  Caf\u00e9 &lt;n&gt; 56  </h3>'))
      assert.ok(unicodeLineHtml.includes('\u00c9mail &lt;b&gt;finish&lt;/b&gt;  </strong>'))
      assert.ok(unicodeLineHtml.includes(`(${unicodeFinishId})`))

      const { snapshot: spacedSnapshot } = nextSnapshot('  SPACED 56  ')
      spacedSnapshot.finishId = '  spaced finish  '
      spacedSnapshot.finish = {
        id: '  spaced finish  ',
        name: '  Spaced Finish  ',
        color: '#abcdef',
      }
      const spacedAttach = await attach(spacedSnapshot)
      assert.equal(spacedAttach.status, 200, spacedAttach.text)
      page = await shopFetch(shopUrl, '/', { jar })
      const spacedLineHtml = page.text.slice(
        page.text.indexOf(`data-cart-line="${(spacedAttach.body as Json).lineId as string}"`),
      )
      assert.ok(spacedLineHtml.includes('<h3 class="cart-line-name">  SPACED 56  </h3>'))
      assert.ok(spacedLineHtml.includes('>  Spaced Finish  </strong>'))
      assert.ok(spacedLineHtml.includes('(  spaced finish  )'))

      const longFinishId = 'f'.repeat(512)
      const longFinishName = 'n'.repeat(512)
      const { snapshot: boundarySnapshot } = nextSnapshot()
      boundarySnapshot.finishId = longFinishId
      boundarySnapshot.finish = { id: longFinishId, name: longFinishName, color: '#00ff00' }
      const boundaryAttach = await attach(boundarySnapshot)
      assert.equal(boundaryAttach.status, 200, boundaryAttach.text)
      // 256 x é is also exactly 512 UTF-8 bytes.
      const unicode512 = 'é'.repeat(256)
      const { snapshot: unicodeBoundary } = nextSnapshot()
      unicodeBoundary.finishId = unicode512
      unicodeBoundary.finish = { id: unicode512, name: 'Unicode 512', color: '#0000ff' }
      const unicodeBoundaryAttach = await attach(unicodeBoundary)
      assert.equal(unicodeBoundaryAttach.status, 200, unicodeBoundaryAttach.text)

      // U+0085 NEL is a nonempty exact ID in both JS trim and PHP exact-string
      // domains; whitespace-only IDs are also exact nonempty strings here.
      const nelFinishId = '\u0085'
      const { snapshot: nelSnapshot } = nextSnapshot('NEL 56')
      nelSnapshot.finishId = nelFinishId
      nelSnapshot.finish = { id: nelFinishId, name: 'NEL finish', color: '#654321' }
      const nelAttach = await attach(nelSnapshot)
      assert.equal(nelAttach.status, 200, nelAttach.text)
      page = await shopFetch(shopUrl, '/', { jar })
      const nelLineHtml = page.text.slice(
        page.text.indexOf(`data-cart-line="${(nelAttach.body as Json).lineId as string}"`),
      )
      assert.ok(nelLineHtml.includes(`(${nelFinishId})`))
      assert.match(nelLineHtml, /NEL finish/)

      const { snapshot: whitespaceIdSnapshot } = nextSnapshot('BLANK ID 56')
      whitespaceIdSnapshot.finishId = '   '
      whitespaceIdSnapshot.finish = { id: '   ', name: 'Whitespace exact finish', color: '#112233' }
      const whitespaceAttach = await attach(whitespaceIdSnapshot)
      assert.equal(whitespaceAttach.status, 200, whitespaceAttach.text)
      page = await shopFetch(shopUrl, '/', { jar })
      const whitespaceLineHtml = page.text.slice(
        page.text.indexOf(`data-cart-line="${(whitespaceAttach.body as Json).lineId as string}"`),
      )
      assert.ok(whitespaceLineHtml.includes('(   )'))
      assert.match(whitespaceLineHtml, /Whitespace exact finish/)

      const rejected: Array<{ label: string; mutate: (value: ReturnType<typeof snapshot>) => void }> = [
        {
          label: '513-byte finish ID',
          mutate: (value) => {
            const id = 'f'.repeat(513)
            value.finishId = id
            value.finish = { id, name: 'Satin silver', color: '#A9B4C0' }
          },
        },
        {
          label: '513-byte finish name',
          mutate: (value) => {
            value.finish = { id: 'satin', name: 'n'.repeat(513), color: '#A9B4C0' }
          },
        },
        {
          label: 'U+0085 finish ID mismatch',
          mutate: (value) => {
            value.finishId = '\u0085'
            value.finish = { id: 'satin', name: 'Satin silver', color: '#A9B4C0' }
          },
        },
        {
          label: 'empty finish ID',
          mutate: (value) => {
            value.finishId = ''
            value.finish = { id: '', name: 'Satin silver', color: '#A9B4C0' }
          },
        },
        {
          label: 'blank finish name',
          mutate: (value) => {
            value.finish = { id: 'satin', name: '   ', color: '#A9B4C0' }
          },
        },
        {
          label: 'empty finish name',
          mutate: (value) => {
            value.finish = { id: 'satin', name: '', color: '#A9B4C0' }
          },
        },
        {
          label: '2049-byte name',
          mutate: (value) => {
            const name = 'N'.repeat(2049)
            value.name = name
            value.preview.name = name
          },
        },
      ]
      for (const entry of rejected) {
        const { snapshot: invalid } = nextSnapshot()
        entry.mutate(invalid)
        const response = await attach(invalid)
        assert.equal(response.status, 502, entry.label)
        assert.deepEqual(response.body, { ok: false, error: 'verification_failed' }, entry.label)
      }

      // Six accepted attachments became six lines; rejected ones added none.
      page = await shopFetch(shopUrl, '/', { jar })
      assert.equal(lineCountInPage(page.text), 6)
      assert.doesNotMatch(page.text, /NAME (?:7|8|9|10|11|12|13)\b/)
    })
  },
)

test('same cookie jar across two configured storefronts isolates scoped carts', { skip }, async () => {
  await withStore(async ({ shopUrl, mock, startServer }) => {
    const shopB = await startServer({ shopId: 'workshop-b' })
    const snapA = snapshot(SESSION_A, SUB_A, 'ALPHA 56')
    const snapB = snapshot(SESSION_B, SUB_B, 'BRAVO 56', { shopId: 'workshop-b' })
    const snapBEdit = snapshot(SESSION_C, SUB_C, 'CHARLIE 56', { shopId: 'workshop-b' })
    const snapshots = new Map<string, unknown>([
      [submissionPathFor('workshop-a', VARIANT, SESSION_A, SUB_A), snapA],
      [submissionPathFor('workshop-b', VARIANT, SESSION_B, SUB_B), snapB],
      [submissionPathFor('workshop-b', VARIANT, SESSION_C, SUB_C), snapBEdit],
    ])
    mock.respond = (request) => {
      const value = snapshots.get(request.url)
      return {
        status: value === undefined ? 404 : 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: value === undefined ? JSON.stringify({ error: 'not_found' }) : JSON.stringify(value),
      }
    }
    const jar = new CookieJar()
    const attachA = await postCart(shopUrl, jar, { sessionId: SESSION_A, submissionId: SUB_A })
    assert.equal(attachA.status, 200, attachA.text)
    const lineA = (attachA.body as Json).lineId as string
    const cookie = jar.get('PHPSESSID')
    assert.ok(cookie, 'expected a PHP session cookie')

    const pageB0 = await shopFetch(shopB.url, '/', { jar })
    assert.equal(pageB0.status, 200)
    assert.equal(lineCountInPage(pageB0.text), 0)
    assert.doesNotMatch(pageB0.text, new RegExp(`ALPHA 56|${lineA}`))
    assert.equal(jar.get('PHPSESSID'), cookie)

    // B cannot verify or replace A's line: first the foreign submission scope
    // fails at verification, then a valid B submission still cannot see lineA.
    const foreignSubmission = await postCart(shopB.url, jar, {
      sessionId: SESSION_A,
      submissionId: SUB_A,
      lineId: lineA,
    })
    assert.equal(foreignSubmission.status, 404)
    assert.deepEqual(foreignSubmission.body, { ok: false, error: 'submission_not_found' })
    const foreignLine = await postCart(shopB.url, jar, {
      sessionId: SESSION_B,
      submissionId: SUB_B,
      lineId: lineA,
    })
    assert.equal(foreignLine.status, 404)
    assert.deepEqual(foreignLine.body, { ok: false, error: 'line_not_found' })
    assert.equal(lineCountInPage((await shopFetch(shopB.url, '/', { jar })).text), 0)

    const pageA1 = await shopFetch(shopUrl, '/', { jar })
    assert.equal(lineCountInPage(pageA1.text), 1)
    assert.match(pageA1.text, /ALPHA 56/)
    assert.match(pageA1.text, new RegExp(`data-cart-line="${lineA}"`))

    const attachB = await postCart(shopB.url, jar, { sessionId: SESSION_B, submissionId: SUB_B })
    assert.equal(attachB.status, 200, attachB.text)
    const lineB = (attachB.body as Json).lineId as string
    assert.notEqual(lineB, lineA)
    assert.equal((attachB.body as Json).lineCount, 1)
    const pageB2 = await shopFetch(shopB.url, '/', { jar })
    assert.equal(lineCountInPage(pageB2.text), 1)
    assert.match(pageB2.text, /BRAVO 56/)
    assert.match(pageB2.text, new RegExp(`data-cart-line="${lineB}"`))
    assert.doesNotMatch(pageB2.text, new RegExp(`ALPHA 56|${lineA}`))

    const pageA2 = await shopFetch(shopUrl, '/', { jar })
    assert.equal(lineCountInPage(pageA2.text), 1)
    assert.match(pageA2.text, /ALPHA 56/)
    assert.doesNotMatch(pageA2.text, new RegExp(`BRAVO 56|${lineB}`))

    const editB = await postCart(shopB.url, jar, {
      sessionId: SESSION_C,
      submissionId: SUB_C,
      lineId: lineB,
    })
    assert.equal(editB.status, 200, editB.text)
    assert.equal((editB.body as Json).updated, true)
    const pageB3 = await shopFetch(shopB.url, '/', { jar })
    assert.equal(lineCountInPage(pageB3.text), 1)
    assert.match(pageB3.text, /CHARLIE 56/)
    assert.doesNotMatch(pageB3.text, /BRAVO 56/)
    const pageA3 = await shopFetch(shopUrl, '/', { jar })
    assert.equal(lineCountInPage(pageA3.text), 1)
    assert.match(pageA3.text, /ALPHA 56/)
    assert.doesNotMatch(pageA3.text, /CHARLIE 56/)

    const editBofA = await shopFetch(shopB.url, `/?edit=${lineA}`, { jar })
    assert.match(editBofA.text, /data-embed-unavailable/)
    assert.doesNotMatch(editBofA.text, /<iframe/)
    const editA = await shopFetch(shopUrl, `/?edit=${lineA}`, { jar })
    assert.match(editA.text, /data-embed-mode="edit"/)
    assert.match(editA.text, /<iframe/)

    // The same shop with a different configured variant uses a distinct scope.
    const variantShop = await startServer({ variantId: 'ring-50t' })
    const snapC = snapshot(SESSION_D, SUB_D, 'DELTA 50T', { variantId: 'ring-50t' })
    snapshots.set(submissionPathFor('workshop-a', 'ring-50t', SESSION_D, SUB_D), snapC)
    const attachC = await postCart(variantShop.url, jar, {
      sessionId: SESSION_D,
      submissionId: SUB_D,
    })
    assert.equal(attachC.status, 200, attachC.text)
    const lineC = (attachC.body as Json).lineId as string
    assert.notEqual(lineC, lineA)
    assert.notEqual(lineC, lineB)
    assert.equal((attachC.body as Json).lineCount, 1)
    const foreignLineC = await postCart(variantShop.url, jar, {
      sessionId: SESSION_D,
      submissionId: SUB_D,
      lineId: lineA,
    })
    assert.equal(foreignLineC.status, 404)
    assert.deepEqual(foreignLineC.body, { ok: false, error: 'line_not_found' })
    const pageC = await shopFetch(variantShop.url, '/', { jar })
    assert.equal(lineCountInPage(pageC.text), 1)
    assert.match(pageC.text, /DELTA 50T/)
    assert.doesNotMatch(pageC.text, new RegExp(`ALPHA 56|CHARLIE 56|${lineA}|${lineB}`))
    const pageA4 = await shopFetch(shopUrl, '/', { jar })
    assert.equal(lineCountInPage(pageA4.text), 1)
    assert.match(pageA4.text, /ALPHA 56/)
    assert.doesNotMatch(pageA4.text, /DELTA 50T/)
    const pageB4 = await shopFetch(shopB.url, '/', { jar })
    assert.equal(lineCountInPage(pageB4.text), 1)
    assert.match(pageB4.text, /CHARLIE 56/)
    assert.doesNotMatch(pageB4.text, /DELTA 50T/)
  })
})

test('legacy unscoped engraving_cart session state is ignored and left untouched', { skip }, async () => {
  await withStore(async ({ shopUrl, mock, sessionSaveDir }) => {
    const jar = new CookieJar()
    const initial = await shopFetch(shopUrl, '/', { jar })
    assert.equal(lineCountInPage(initial.text), 0)
    const sessionIdCookie = jar.get('PHPSESSID')
    assert.ok(sessionIdCookie, 'expected a PHP session cookie')

    const legacyLine = [
      {
        lineId: 'legacy-line-id',
        submissionId: SUB_C,
        sessionId: SESSION_C,
        revisionId: REVISION,
        name: 'LEGACY 56',
        finishId: 'satin',
        finish: { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
        preview: {
          targetLayerId: 'caption',
          name: 'LEGACY 56',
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
              paths: ['M0 0L5 5Z'],
              bounds: { x: 0, y: 0, width: 5, height: 5 },
              valid: true,
            },
          ],
        },
      },
    ]
    const seeded = spawnSync(
      phpPath,
      [
        '-d',
        `session.save_path=${sessionSaveDir}`,
        '-r',
        '$sid=$argv[1]; $data=json_decode(base64_decode($argv[2]), true); session_id($sid); session_start(); $_SESSION["engraving_cart"]=$data; session_write_close(); echo "seeded";',
        sessionIdCookie,
        Buffer.from(JSON.stringify(legacyLine)).toString('base64'),
      ],
      { encoding: 'utf8', windowsHide: true },
    )
    assert.equal(seeded.status, 0, seeded.stderr || seeded.stdout)
    assert.equal(seeded.stdout, 'seeded')

    const legacyPage = await shopFetch(shopUrl, '/', { jar })
    assert.equal(lineCountInPage(legacyPage.text), 0)
    assert.doesNotMatch(legacyPage.text, /LEGACY 56|legacy-line-id/)
    assert.match(legacyPage.text, /data-cart-count="0"/)

    mock.respond = (request) =>
      request.url === submissionPath(SESSION_A, SUB_A)
        ? {
            status: 200,
            headers: { 'content-type': 'application/json; charset=utf-8' },
            body: JSON.stringify(snapshot(SESSION_A, SUB_A, 'ALPHA 56')),
          }
        : {
            status: 404,
            headers: { 'content-type': 'application/json; charset=utf-8' },
            body: JSON.stringify({ error: 'not_found' }),
          }
    const attach = await postCart(shopUrl, jar, { sessionId: SESSION_A, submissionId: SUB_A })
    assert.equal(attach.status, 200, attach.text)
    const lineA = (attach.body as Json).lineId as string
    const pageAfter = await shopFetch(shopUrl, '/', { jar })
    assert.equal(lineCountInPage(pageAfter.text), 1)
    assert.match(pageAfter.text, /ALPHA 56/)
    assert.match(pageAfter.text, new RegExp(`data-cart-line="${lineA}"`))
    assert.doesNotMatch(pageAfter.text, /LEGACY 56|legacy-line-id/)

    const read = spawnSync(
      phpPath,
      [
        '-d',
        `session.save_path=${sessionSaveDir}`,
        '-r',
        '$sid=$argv[1]; session_id($sid); session_start(); $legacy=$_SESSION["engraving_cart"]??null; $scoped=[]; foreach($_SESSION as $k=>$v){ if (str_starts_with($k,"engraving_cart_v1_")) { $scoped[$k]=$v; } } session_write_close(); echo json_encode(["legacy"=>$legacy,"scoped"=>$scoped]);',
        sessionIdCookie,
      ],
      { encoding: 'utf8', windowsHide: true },
    )
    assert.equal(read.status, 0, read.stderr || read.stdout)
    const state = JSON.parse(read.stdout) as {
      legacy: unknown
      scoped: Record<string, Array<{ name?: unknown }>>
    }
    assert.deepEqual(state.legacy, legacyLine)
    const scopedCarts = Object.values(state.scoped)
    assert.equal(scopedCarts.length, 1)
    assert.equal(scopedCarts[0].length, 1)
    assert.equal(scopedCarts[0][0].name, 'ALPHA 56')
  })
})

test(
  'cart renders escaped names, finishes and inert previews and exposes edit links only for own lines',
  { skip },
  async () => {
    await withStore(async ({ shopUrl, mock }) => {
      const jar = new CookieJar()
      const dangerousName = `PASS <script>alert(1)</script> "56" & 'quoted'`
      const dangerous = snapshot(SESSION_A, SUB_A, dangerousName)
      dangerous.finish = { id: 'satin', name: 'Satin <b>silver</b>', color: '#A9B4C0' }
      dangerous.preview.name = dangerousName
      dangerous.preview.layers = [
        {
          layerId: 'caption',
          type: 'text',
          paths: ['M0 0L10 10Z" onload="alert(1)'],
          bounds: { x: -5, y: -90, width: 10, height: 10 },
          baseline: { length: 5, descent: 2 },
          valid: true,
          error: '',
        },
      ]
      const snapshots = new Map<string, unknown>([[`${SESSION_A}/${SUB_A}`, dangerous]])
      serveSnapshots(mock, snapshots)

      const newPage = await shopFetch(shopUrl, '/', { jar })
      assert.equal(newPage.status, 200)
      assert.match(newPage.text, /data-embed-mode="new"/)
      assert.match(
        newPage.text,
        /embed\.html\?shopId=workshop-a&amp;variantId=ring-56t&amp;apiBase=%2Fapi%2Fengraving&amp;cartUrl=%2Fcart\.php/,
      )
      assert.doesNotMatch(newPage.text, /lineId=/)

      const attach = await postCart(shopUrl, jar, { sessionId: SESSION_A, submissionId: SUB_A })
      assert.equal(attach.status, 200, attach.text)
      const lineId = (attach.body as Json).lineId as string
      const page = await shopFetch(shopUrl, '/', { jar })
      assert.equal(lineCountInPage(page.text), 1)
      assert.equal(page.text.includes(`<script>alert(1)</script>`), false)
      assert.equal(page.text.includes('PASS &lt;script&gt;alert(1)&lt;/script&gt;'), true)
      assert.match(page.text, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
      assert.match(page.text, /&quot;56&quot;/)
      assert.match(page.text, /&#039;quoted&#039;/)
      assert.match(page.text, /Satin &lt;b&gt;silver&lt;\/b&gt;/)
      assert.equal(page.text.includes('" onload="alert(1)'), false)
      assert.match(page.text, /onload=&quot;alert\(1\)/)
      assert.match(page.text, /<svg class="cart-preview-svg"/)
      assert.match(
        page.text,
        /aria-label="Engraving preview: PASS &lt;script&gt;alert\(1\)&lt;\/script&gt; &quot;56&quot;/,
      )
      assert.match(page.text, /fill="#A9B4C0"/)
      assert.match(page.text, /data-cart-line="/)

      const editPage = await shopFetch(shopUrl, `/?edit=${lineId}`, { jar })
      assert.equal(editPage.status, 200)
      assert.match(editPage.text, /data-embed-mode="edit"/)
      assert.match(editPage.text, new RegExp(`lineId=${lineId}`))
      assert.match(editPage.text, /Edit cart line:/)
      assert.match(editPage.text, /Submitting replaces this cart line only/)
      assert.match(editPage.text, /Cancel edit and start a new line/)
      assert.match(editPage.text, /<iframe id="engraving-embed"/)

      const otherJar = new CookieJar()
      const otherEdit = await shopFetch(shopUrl, `/?edit=${lineId}`, { jar: otherJar })
      assert.equal(otherEdit.status, 200)
      assert.match(otherEdit.text, /data-embed-unavailable/)
      assert.match(otherEdit.text, /not in this session cart/)
      assert.doesNotMatch(otherEdit.text, /<iframe/)
      assert.match(otherEdit.text, /Start a new personalization/)

      for (const invalid of ['bad%2Fid', '..', 'a'.repeat(65)]) {
        const response = await shopFetch(shopUrl, `/?edit=${invalid}`, { jar })
        assert.equal(response.status, 200)
        assert.match(response.text, /data-embed-unavailable/)
        assert.doesNotMatch(response.text, /<iframe/)
      }
      const emptyEdit = await shopFetch(shopUrl, '/?edit=', { jar })
      assert.match(emptyEdit.text, /data-embed-mode="new"/)
      assert.match(emptyEdit.text, /<iframe/)
    })
  },
)
