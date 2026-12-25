import assert from 'node:assert/strict'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { createConnection } from 'node:net'
import { test } from 'node:test'
import { PDFDocument } from 'pdf-lib'
import type { Pool } from 'pg'
import { createService, maxExportBytes, type ServiceDependencies } from '../../server/http.ts'
import { evaluateWorkshopLineForExport, reproductionIssueCodes } from '../../server/reproduction.ts'
import { orderArtworkSvg, orderPlacementPdf } from '../../src/export/order.ts'
import { pdfImageDraws, pdfImageMetadata, pdfPageContentStream } from '../export-inspection.ts'
import { invalidStaticPngFixtures, makeJpeg, makePng, photoDataUrl } from '../export-photo-fixtures.ts'
import {
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  TOKEN_B,
  closeHttpServer,
  listenOnEphemeralPort,
  merchantAuth,
} from './review-fixtures.ts'
import { submissionDraft, submissionVariant } from './submission-fixtures.ts'
import { workshopLineFixture } from './workshop-fixtures.ts'

const ORDER_ID = 'order-123'
const JSON_HEADERS = { 'content-type': 'application/json' }
const UUID_1 = '55555555-6666-4777-8888-999999999999'
const UUID_2 = '11111111-2222-4333-8444-555555555555'
const UUID_3 = '77777777-8888-4999-8aaa-bbbbbbbbbbbb'

type ExportFormat = 'svg' | 'pdf'

function exportPath(
  format: ExportFormat,
  orderId = ORDER_ID,
  orderLineId = 'line-a',
  shopId = SHOP_A,
): string {
  return `/shops/${encodeURIComponent(shopId)}/orders/${encodeURIComponent(orderId)}/lines/${encodeURIComponent(orderLineId)}/${format === 'svg' ? 'artwork.svg' : 'placement.pdf'}`
}

function auth(token = TOKEN_A): Record<string, string> {
  return { authorization: `Bearer ${token}` }
}

type ServiceContext = {
  url: string
  errors: string[]
  infos: string[]
}

async function withService(
  run: (context: ServiceContext) => Promise<void>,
  options: { pool?: Pool } = {},
): Promise<void> {
  const errors: string[] = []
  const infos: string[] = []
  const dependencies: ServiceDependencies = {
    checkDatabase: async () => {},
    merchantAuth,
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
  const url = await listenOnEphemeralPort(server)
  try {
    await run({ url, errors, infos })
  } finally {
    await closeHttpServer(server)
  }
}

function submissionRow(fixture: ReturnType<typeof workshopLineFixture>) {
  const submission = fixture.submission
  return {
    id: submission.submissionId,
    shop_id: submission.shopId,
    variant_id: submission.variantId,
    session_id: submission.sessionId,
    revision_id: submission.revisionId,
    target_layer_id: submission.targetLayerId,
    name: submission.name,
    finish_id: submission.finishId,
    finish: submission.finish,
    content: submission.content,
    content_sha256: submission.contentSha256,
    preview: submission.preview,
    fit: submission.fit,
    created_at: new Date('2026-12-30T12:30:00.000Z'),
  }
}

function revisionRow(fixture: ReturnType<typeof workshopLineFixture>) {
  const revision = fixture.revision
  return {
    id: revision.revisionId,
    shop_id: revision.shopId,
    variant_id: revision.variantId,
    content: revision.content,
    content_sha256: revision.contentSha256,
    assets_sha256: revision.assetsSha256,
    manifest: revision.manifest,
    media_types: revision.mediaTypes,
    published_by: revision.publishedBy,
    published_at: new Date(revision.publishedAt),
  }
}

function assetRows(fixture: ReturnType<typeof workshopLineFixture>) {
  const revision = fixture.revision
  return revision.assets.map((asset) => ({
    revision_id: revision.revisionId,
    variant_id: revision.variantId,
    asset_name: asset.name,
    asset_sha256: asset.sha256,
    media_type: asset.mediaType,
    bytes: asset.bytes,
    byte_length: asset.byteLength,
  }))
}

type StubPoolOptions = {
  header?: boolean
  line?: boolean
  submission?: Record<string, unknown> | null
  revision?: Record<string, unknown> | null
  assets?: Array<Record<string, unknown>>
  headerRow?: Record<string, unknown>
}

function stubPool(fixture: ReturnType<typeof workshopLineFixture>, options: StubPoolOptions = {}) {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params })
      if (/FROM order_confirmations/.test(sql)) {
        if (options.header === false) return { rows: [] }
        return {
          rows: [
            options.headerRow ?? {
              confirmed_by: 'operator-mia',
              confirmed_at: new Date('2026-12-25T10:11:12.000Z'),
            },
          ],
        }
      }
      if (/FROM order_line_bindings/.test(sql)) {
        if (options.line === false) return { rows: [] }
        return {
          rows: [
            {
              order_line_id: fixture.binding.orderLineId,
              submission_id: fixture.binding.submissionId,
              variant_id: fixture.binding.variantId,
              session_id: fixture.binding.sessionId,
              revision_id: fixture.binding.revisionId,
            },
          ],
        }
      }
      if (/FROM shopper_submissions/.test(sql)) {
        if (options.submission === null) return { rows: [] }
        return { rows: [options.submission ?? submissionRow(fixture)] }
      }
      if (/FROM published_revisions/.test(sql)) {
        if (options.revision === null) return { rows: [] }
        return { rows: [options.revision ?? revisionRow(fixture)] }
      }
      if (/FROM revision_assets/.test(sql)) {
        return { rows: options.assets ?? assetRows(fixture) }
      }
      return { rows: [] }
    },
  } as unknown as Pool
  return { pool, queries }
}

function sendBinary(
  baseUrl: string,
  target: string,
  options: {
    method?: string
    headers?: Record<string, string>
    body?: string | Buffer
  } = {},
): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }> {
  const url = new URL(baseUrl)
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
    const body = options.body === undefined ? undefined : Buffer.from(options.body)
    if (body) headers['content-length'] = String(body.length)
    const req = httpRequest(
      {
        host: url.hostname,
        port: Number(url.port),
        path: target,
        method: options.method ?? 'GET',
        headers,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        )
      },
    )
    req.setTimeout(15_000, () => req.destroy(new Error(`Binary request timed out: ${target}`)))
    req.on('error', reject)
    req.end(body)
  })
}

type RawResponse = {
  status: number
  headers: Record<string, string>
  body: string
  json: unknown
}

function rawSocketRequest(
  baseUrl: string,
  target: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<RawResponse> {
  const address = new URL(baseUrl)
  return new Promise((resolve, reject) => {
    const method = options.method ?? 'GET'
    const body = options.body ?? ''
    const headers: Record<string, string> = {
      host: `127.0.0.1:${address.port}`,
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
    const socket = createConnection({ host: '127.0.0.1', port: Number(address.port) })
    const chunks: Buffer[] = []
    socket.setTimeout(15_000, () => socket.destroy(new Error(`Raw request timed out: ${target}`)))
    socket.on('connect', () => socket.write(requestText))
    socket.on('data', (chunk: Buffer) => chunks.push(chunk))
    socket.on('error', reject)
    socket.on('end', () => {
      try {
        const raw = Buffer.concat(chunks)
        const text = raw.toString('latin1')
        const separator = text.indexOf('\r\n\r\n')
        assert.notEqual(separator, -1, `Malformed raw response: ${text.slice(0, 200)}`)
        const head = text.slice(0, separator).split('\r\n')
        const statusMatch = /^HTTP\/1\.1 (\d{3})/.exec(head[0] ?? '')
        assert.ok(statusMatch, `Missing status line: ${head[0]}`)
        const responseHeaders: Record<string, string> = {}
        for (const line of head.slice(1)) {
          const colon = line.indexOf(':')
          if (colon === -1) continue
          responseHeaders[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim()
        }
        // Re-decode the body from the exact bytes to keep UTF-8 requests intact.
        const bodyStart = Buffer.byteLength(text.slice(0, separator + 4), 'latin1')
        const responseBody = raw.subarray(bodyStart).toString('utf8')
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

async function sendGetJson(
  baseUrl: string,
  target: string,
  options: { headers?: Record<string, string>; method?: string } = {},
) {
  const binary = await sendBinary(baseUrl, target, {
    method: options.method ?? 'GET',
    headers: options.headers ?? auth(),
  })
  const text = binary.body.toString('utf8')
  let body: unknown
  try {
    body = text ? JSON.parse(text) : undefined
  } catch {
    body = text
  }
  return { status: binary.status, headers: binary.headers, body, text }
}

function assertJsonResponse(
  response: { status: number; headers: IncomingHttpHeaders; body: unknown; text: string },
  status: number,
): void {
  assert.equal(response.status, status, response.text)
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'], 'no-store')
}

function assertJsonError(
  response: { status: number; headers: IncomingHttpHeaders; body: unknown; text: string },
  status: number,
  body: unknown,
): void {
  assertJsonResponse(response, status)
  assert.deepEqual(response.body, body)
}

function photoVariant(src: string) {
  const draft = submissionDraft((draft) => {
    if (draft.surface.photo) draft.surface.photo.src = src
  })
  return submissionVariant(draft)
}

test('order export paths reject malformed, empty, traversal and dot-only segments with 400 before method or auth', async () => {
  await withService(async ({ url, errors, infos }) => {
    const badSegments = [
      '',
      '%20',
      'bad%2Fsegment',
      '%E0%A4%A',
      '%FF',
      '%00',
      '..%2F..%2Fetc',
      '%2e%2e%2fsecret',
      'bad%20segment',
      'x'.repeat(201),
    ]
    const paths: string[] = []
    for (const format of ['svg', 'pdf'] as const) {
      const suffix = format === 'svg' ? 'artwork.svg' : 'placement.pdf'
      for (const bad of badSegments) {
        paths.push(`/shops/${bad}/orders/${ORDER_ID}/lines/line-a/${suffix}`)
        paths.push(`/shops/${SHOP_A}/orders/${bad}/lines/line-a/${suffix}`)
        paths.push(`/shops/${SHOP_A}/orders/${ORDER_ID}/lines/${bad}/${suffix}`)
      }
    }
    for (const path of paths) {
      for (const method of ['GET', 'POST', 'PUT']) {
        const response = await sendGetJson(url, path, {
          method,
          headers: method === 'GET' ? auth() : { ...auth(), ...JSON_HEADERS },
        })
        assertJsonError(response, 400, { error: 'bad_request' })
        assert.equal(response.headers.allow, undefined, `${method} ${path}`)
        assert.equal(response.headers['www-authenticate'], undefined, `${method} ${path}`)
      }
    }

    for (const target of [
      `/shops/../orders/${ORDER_ID}/lines/line-a/artwork.svg`,
      `/shops/./orders/${ORDER_ID}/lines/line-a/artwork.svg`,
      `/shops/${SHOP_A}/orders/../lines/line-a/artwork.svg`,
      `/shops/${SHOP_A}/orders/%2E/lines/line-a/artwork.svg`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/lines/../artwork.svg`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/lines/%2E%2E/placement.pdf`,
    ]) {
      const raw = await rawSocketRequest(url, target, { headers: auth() })
      assert.equal(raw.status, 400, `${target}: ${raw.body}`)
      assert.deepEqual(raw.json, { error: 'bad_request' }, target)
    }

    for (const path of [
      `/shops/${SHOP_A}/orders/${ORDER_ID}/lines/line-a/artwork.png`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/lines/line-a/placement.svg`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/lines/line-a/artwork.svg/extra`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/lines/line-a/artwork.svg/`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/lines/line-a/artwork.SVG`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/lines/line-a`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/artwork.svg`,
      `/shops/${SHOP_A}/orders/${ORDER_ID}/lines/line-a/artwork.svg?download=1`,
    ]) {
      if (path.endsWith('?download=1')) {
        const response = await sendGetJson(url, path, { headers: auth() })
        assertJsonError(response, 503, { error: 'service_unavailable' })
        continue
      }
      const response = await sendGetJson(url, path, { headers: auth() })
      assertJsonError(response, 404, { error: 'not_found' })
    }

    const encoded = await sendGetJson(
      url,
      `/shops/workshop%2Da/orders/order%2D123/lines/line%2Da/placement.pdf`,
      { headers: auth() },
    )
    assertJsonError(encoded, 503, { error: 'service_unavailable' })

    for (const format of ['svg', 'pdf'] as const) {
      for (const suffix of [
        '?orderId=other-order&lineId=other-line&variantId=other&revisionId=other',
        '?unexpected=%7B%22foo%22%3A1%7D',
      ]) {
        const response = await sendGetJson(url, `${exportPath(format)}${suffix}`, { headers: auth() })
        assertJsonError(response, 503, { error: 'service_unavailable' })
      }
      const withBody = await rawSocketRequest(url, `${exportPath(format)}?orderId=other`, {
        headers: { ...auth(), ...JSON_HEADERS },
        body: JSON.stringify({ shopId: SHOP_B, orderId: 'forged', finishId: 'black' }),
      })
      assert.equal(withBody.status, 503, withBody.body)
      assert.deepEqual(withBody.json, { error: 'service_unavailable' })
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('order export routes allow only GET with 405 Allow GET before auth and enforce auth/no-pool checks', async () => {
  await withService(async ({ url, errors, infos }) => {
    for (const format of ['svg', 'pdf'] as const) {
      for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD']) {
        for (const headers of [{}, auth()]) {
          const response = await sendBinary(url, exportPath(format), {
            method,
            headers: {
              ...headers,
              ...(method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE'
                ? JSON_HEADERS
                : {}),
            },
            body:
              method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE'
                ? '{}'
                : undefined,
          })
          assert.equal(response.status, 405, `${format} ${method}`)
          assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
          assert.equal(response.headers['cache-control'], 'no-store')
          assert.equal(response.headers.allow, 'GET')
          assert.equal(response.headers['www-authenticate'], undefined)
          if (method !== 'HEAD')
            assert.deepEqual(JSON.parse(response.body.toString('utf8')), { error: 'method_not_allowed' })
        }
      }
    }
    const badPathWrongMethod = await sendBinary(
      url,
      `/shops/bad%2Fshop/orders/${ORDER_ID}/lines/line-a/artwork.svg`,
      {
        method: 'PUT',
        headers: { ...auth(), ...JSON_HEADERS },
        body: '{}',
      },
    )
    assert.equal(badPathWrongMethod.status, 400)
    assert.deepEqual(JSON.parse(badPathWrongMethod.body.toString('utf8')), { error: 'bad_request' })

    const unauthorizedHeaderCases: Array<Record<string, string | string[]>> = [
      {},
      { authorization: '' },
      { authorization: 'Bearer' },
      { authorization: 'Bearer ' },
      { authorization: 'Basic dXNlcjpwYXNz' },
      { authorization: `Token ${TOKEN_A}` },
      { authorization: `Bearer ${TOKEN_A} extra` },
      { authorization: ['Bearer ' + TOKEN_A, 'Bearer ' + TOKEN_B] },
      { authorization: 'Bearer unknown-merchant-token' },
    ]
    for (const format of ['svg', 'pdf'] as const) {
      for (const headers of unauthorizedHeaderCases) {
        const response = await sendBinary(url, exportPath(format), {
          headers: headers as Record<string, string>,
        })
        const text = response.body.toString('utf8')
        assert.equal(response.status, 401, `${format} ${text}`)
        assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
        assert.equal(response.headers['www-authenticate'], 'Bearer')
        assert.deepEqual(JSON.parse(text), { error: 'unauthorized' })
      }
      for (const [shopId, token] of [
        [SHOP_A, TOKEN_B],
        [SHOP_B, TOKEN_A],
      ] as const) {
        const response = await sendGetJson(url, exportPath(format, ORDER_ID, 'line-a', shopId), {
          headers: auth(token),
        })
        assertJsonError(response, 403, { error: 'forbidden' })
        assert.equal(response.headers['www-authenticate'], undefined)
      }
      const lowercaseScheme = await sendGetJson(url, exportPath(format), {
        headers: { authorization: `bearer ${TOKEN_A}` },
      })
      assertJsonError(lowercaseScheme, 503, { error: 'service_unavailable' })
      for (const path of [
        exportPath(format),
        exportPath(format, UUID_1),
        exportPath(format, UUID_2, UUID_3),
        `${exportPath(format)}?ignored=1`,
        `/shops/workshop-a/orders/order-123/lines/line-a/${format === 'svg' ? 'artwork.svg' : 'placement.pdf'}?lineId=other`,
      ]) {
        const response = await sendGetJson(url, path, { headers: auth() })
        assertJsonError(response, 503, { error: 'service_unavailable' })
      }
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('order export returns exact headers and verified SVG/PDF bytes with SELECT-only loading', async () => {
  assert.equal(maxExportBytes, 32 * 1024 * 1024)
  const fixture = workshopLineFixture({ orderLineId: 'line-a', name: 'ALPINE' })
  const { pool, queries } = stubPool(fixture)
  const expectedEvaluation = evaluateWorkshopLineForExport({
    shopId: SHOP_A,
    binding: fixture.binding,
    submission: fixture.submission,
    revision: fixture.revision,
  })
  assert.ok(expectedEvaluation.verified)
  const expectedSvg = orderArtworkSvg(
    expectedEvaluation.verified.measured,
    expectedEvaluation.verified.surface,
  )
  const expectedPdf = Buffer.from(
    await orderPlacementPdf(expectedEvaluation.verified.measured, expectedEvaluation.verified.surface),
  )
  await withService(
    async ({ url, errors, infos }) => {
      const svg = await sendBinary(url, exportPath('svg'), { headers: auth() })
      assert.equal(svg.status, 200, svg.body.toString('utf8'))
      assert.equal(svg.headers['content-type'], 'image/svg+xml; charset=utf-8')
      assert.equal(svg.headers['content-length'], String(Buffer.byteLength(expectedSvg, 'utf8')))
      assert.equal(svg.headers['content-disposition'], 'attachment; filename="order-123-line-a-artwork.svg"')
      assert.equal(svg.headers['cache-control'], 'no-store')
      assert.equal(svg.headers['x-content-type-options'], 'nosniff')
      assert.equal(svg.headers['www-authenticate'], undefined)
      assert.equal(Buffer.compare(svg.body, Buffer.from(expectedSvg, 'utf8')), 0)
      assert.match(svg.body.toString('utf8'), /^<svg\b/)
      assert.equal(svg.body.toString('utf8'), expectedSvg)

      const pdf = await sendBinary(url, exportPath('pdf'), { headers: auth() })
      assert.equal(pdf.status, 200)
      assert.equal(pdf.headers['content-type'], 'application/pdf')
      assert.equal(pdf.headers['content-length'], String(expectedPdf.length))
      assert.equal(
        pdf.headers['content-disposition'],
        'attachment; filename="order-123-line-a-placement.pdf"',
      )
      assert.equal(pdf.headers['cache-control'], 'no-store')
      assert.equal(pdf.headers['x-content-type-options'], 'nosniff')
      assert.equal(Buffer.compare(pdf.body, expectedPdf), 0)
      assert.match(pdf.body.toString('latin1', 0, 5), /^%PDF-/)

      // Query strings and GET bodies cannot change verified output.
      const forgedQuery = await sendBinary(
        url,
        `${exportPath('svg')}?orderId=forged&lineId=forged&finishId=black&color=%23FF0000`,
        { headers: auth() },
      )
      assert.equal(forgedQuery.status, 200)
      assert.equal(Buffer.compare(forgedQuery.body, Buffer.from(expectedSvg, 'utf8')), 0)
      const withBody = await rawSocketRequest(url, `${exportPath('svg')}?lineId=forged`, {
        headers: { ...auth(), ...JSON_HEADERS },
        body: JSON.stringify({ shopId: SHOP_B, lineId: 'forged', finishId: 'black' }),
      })
      assert.equal(withBody.status, 200, withBody.body.slice(0, 200))
      assert.equal(withBody.body, expectedSvg)
      const forgedPdf = await sendBinary(url, `${exportPath('pdf')}?finishId=black&variantId=other`, {
        headers: auth(),
      })
      assert.equal(forgedPdf.status, 200)
      assert.equal(Buffer.compare(forgedPdf.body, expectedPdf), 0)

      // Existing #8 workshop JSON shape stays unchanged and exposes no verified data.
      const workshop = await sendGetJson(
        url,
        `/shops/${encodeURIComponent(SHOP_A)}/orders/${encodeURIComponent(ORDER_ID)}/workshop`,
        { headers: auth() },
      )
      assert.equal(workshop.status, 200, workshop.text)
      assert.equal(workshop.headers['content-type'], 'application/json; charset=utf-8')
      const workshopBody = workshop.body as {
        shopId: string
        orderId: string
        status: string
        productionOutputAllowed: boolean
        lines: Array<Record<string, unknown>>
      }
      assert.equal(workshopBody.shopId, SHOP_A)
      assert.equal(workshopBody.orderId, ORDER_ID)
      assert.equal(workshopBody.status, 'ready')
      assert.equal(workshopBody.productionOutputAllowed, true)
      assert.equal(workshopBody.lines.length, 1)
      assert.equal('verified' in workshopBody.lines[0], false)
      assert.equal(workshop.text.includes('"verified"'), false)
      assert.equal(workshopBody.lines[0].reproducible, true)

      assert.ok(queries.length >= 5)
      for (const entry of queries) {
        assert.match(entry.sql.trim(), /^SELECT\b/i)
        assert.equal(/\b(INSERT|UPDATE|DELETE|LOCK|FOR\s+(SHARE|UPDATE))\b/i.test(entry.sql), false)
        assert.equal(/published_variants/.test(entry.sql), false)
      }
      assert.ok(
        queries.some(
          (entry) =>
            /FROM order_line_bindings/.test(entry.sql) &&
            JSON.stringify(entry.params) === JSON.stringify([SHOP_A, ORDER_ID, 'line-a']),
        ),
      )
      assert.ok(queries.some((entry) => /FROM published_revisions/.test(entry.sql)))
      assert.ok(queries.some((entry) => /FROM revision_assets/.test(entry.sql)))
      assert.equal(
        queries.some((entry) => /FROM shopper_submissions/.test(entry.sql)),
        true,
      )
      assert.deepEqual(errors, [])
      assert.deepEqual(infos, [])
    },
    { pool },
  )

  // Filename sanitization uses only validated identifiers and strips leading dots.
  const dottedFixture = workshopLineFixture({ orderLineId: '.line~a', name: 'ALPINE' })
  const dotted = stubPool(dottedFixture)
  await withService(
    async ({ url, errors, infos }) => {
      const path = `/shops/${SHOP_A}/orders/.order-1/lines/.line~a/placement.pdf`
      const response = await sendBinary(url, path, { headers: auth() })
      assert.equal(response.status, 200, response.body.toString('utf8'))
      assert.equal(
        response.headers['content-disposition'],
        'attachment; filename="order-1-line_a-placement.pdf"',
      )
      assert.match(response.headers['content-disposition'] ?? '', /^attachment; filename="[A-Za-z0-9._-]+"$/)
      assert.equal((response.headers['content-disposition'] ?? '').includes('..'), false)
      assert.equal((response.headers['content-disposition'] ?? '').includes('~'), false)
      assert.deepEqual(errors, [])
      assert.deepEqual(infos, [])
    },
    { pool: dotted.pool },
  )
})

test('order export maps missing order/line, reproduction failures, corrupt photos and unexpected failures safely', async () => {
  const fixture = workshopLineFixture({ orderLineId: 'line-a', name: 'ALPINE' })
  const missingOrder = stubPool(fixture, { header: false })
  await withService(
    async ({ url, errors, infos }) => {
      for (const format of ['svg', 'pdf'] as const) {
        const response = await sendGetJson(url, exportPath(format), { headers: auth() })
        assertJsonError(response, 404, { error: 'order_not_found' })
        assert.equal(response.headers['content-disposition'], undefined)
        assert.equal(response.text.includes('ALPINE'), false)
      }
      assert.ok(missingOrder.queries.every((entry) => /^SELECT\b/i.test(entry.sql.trim())))
      assert.equal(
        missingOrder.queries.some((entry) => /FROM order_line_bindings/.test(entry.sql)),
        false,
      )
      assert.deepEqual(errors, [])
      assert.deepEqual(infos, [])
    },
    { pool: missingOrder.pool },
  )

  const missingLine = stubPool(fixture, { line: false })
  await withService(
    async ({ url, errors, infos }) => {
      for (const format of ['svg', 'pdf'] as const) {
        const response = await sendGetJson(url, exportPath(format), { headers: auth() })
        assertJsonError(response, 404, { error: 'line_not_found' })
        assert.equal(response.headers['content-disposition'], undefined)
        assert.equal(response.text.includes('ALPINE'), false)
      }
      assert.ok(missingLine.queries.some((entry) => /FROM order_line_bindings/.test(entry.sql)))
      assert.deepEqual(errors, [])
      assert.deepEqual(infos, [])
    },
    { pool: missingLine.pool },
  )

  const heldExpected = evaluateWorkshopLineForExport({
    shopId: SHOP_A,
    binding: fixture.binding,
    submission: fixture.submission,
    revision: null,
  })
  assert.deepEqual(heldExpected.line.reproductionIssues, ['revision_missing'])
  assert.equal(heldExpected.verified, null)
  const held = stubPool(fixture, { revision: null })
  await withService(
    async ({ url, errors, infos }) => {
      for (const format of ['svg', 'pdf'] as const) {
        const response = await sendGetJson(url, exportPath(format), { headers: auth() })
        assertJsonError(response, 409, {
          error: 'reproduction_failed',
          issues: ['revision_missing'],
        })
        assert.equal(response.headers['content-disposition'], undefined)
        assert.equal(response.text.includes('<svg'), false)
        assert.equal(response.text.includes('%PDF-'), false)
        assert.equal(
          (response.body as { issues: string[] }).issues.every((issue) =>
            (reproductionIssueCodes as readonly string[]).includes(issue),
          ),
          true,
        )
      }
      assert.deepEqual(errors, [])
      assert.deepEqual(infos, [])
    },
    { pool: held.pool },
  )

  const corruptPngFixture = workshopLineFixture({
    orderLineId: 'line-a',
    name: 'ALPINE',
    variant: photoVariant('data:image/png;base64,AAAA'),
  })
  const corruptPng = stubPool(corruptPngFixture)
  await withService(
    async ({ url, errors, infos }) => {
      const pdf = await sendGetJson(url, exportPath('pdf'), { headers: auth() })
      assertJsonError(pdf, 409, { error: 'export_failed' })
      assert.equal(pdf.headers['content-disposition'], undefined)
      assert.equal(pdf.text.includes('%PDF-'), false)
      assert.equal(pdf.text.includes('AAAA'), false)
      assert.equal(errors.length, 1)
      assert.match(errors[0], /^Export generation failed: /)
      for (const forbidden of [TOKEN_A, 'AAAA', '<svg', '%PDF-', 'ALPINE']) {
        assert.equal(errors[0].includes(forbidden), false)
      }
      // SVG output never contains or decodes the archived photo, so it stays available.
      const svgEvaluation = evaluateWorkshopLineForExport({
        shopId: SHOP_A,
        binding: corruptPngFixture.binding,
        submission: corruptPngFixture.submission,
        revision: corruptPngFixture.revision,
      })
      assert.ok(svgEvaluation.verified)
      const expectedSvg = orderArtworkSvg(svgEvaluation.verified.measured, svgEvaluation.verified.surface)
      const svg = await sendBinary(url, exportPath('svg'), { headers: auth() })
      assert.equal(svg.status, 200)
      assert.equal(svg.headers['content-type'], 'image/svg+xml; charset=utf-8')
      assert.equal(svg.body.toString('utf8'), expectedSvg)
      assert.deepEqual(infos, [])
    },
    { pool: corruptPng.pool },
  )

  const corruptJpegFixture = workshopLineFixture({
    orderLineId: 'line-a',
    name: 'ALPINE',
    variant: photoVariant('data:image/jpeg;base64,QUJDREVGR0g='),
  })
  const corruptJpeg = stubPool(corruptJpegFixture)
  await withService(
    async ({ url, errors, infos }) => {
      const pdf = await sendGetJson(url, exportPath('pdf'), { headers: auth() })
      assertJsonError(pdf, 409, { error: 'export_failed' })
      assert.equal(pdf.headers['content-disposition'], undefined)
      assert.equal(errors.length, 1)
      assert.match(errors[0], /^Export generation failed: /)
      for (const forbidden of [TOKEN_A, 'QUJDREVGR0g', 'ABCDEFGH', '<svg', '%PDF-']) {
        assert.equal(errors[0].includes(forbidden), false)
      }
      assert.deepEqual(infos, [])
    },
    { pool: corruptJpeg.pool },
  )

  const secretMessage = 'simulated export database failure with secret internals'
  const secretHeader = 'secRET-export-header-value'
  const failingPool = {
    query: async () => {
      throw new Error(secretMessage)
    },
  } as unknown as Pool
  await withService(
    async ({ url, errors, infos }) => {
      for (const format of ['svg', 'pdf'] as const) {
        const response = await sendGetJson(url, exportPath(format), {
          headers: { ...auth(), 'x-secret': secretHeader },
        })
        assertJsonError(response, 500, { error: 'internal_error' })
        assert.equal(response.headers['content-disposition'], undefined)
      }
      assert.equal(errors.length, 2)
      for (const message of errors) {
        assert.equal(message, 'Request failed: Error')
        for (const secret of [secretMessage, secretHeader, TOKEN_A]) {
          assert.equal(message.includes(secret), false)
        }
      }
      assert.deepEqual(infos, [])
    },
    { pool: failingPool },
  )

  // Invalid submissions/revisions with multiple issue codes keep deterministic order.
  const previewTamperedSubmission = structuredClone(fixture.submission)
  const previewTampered = previewTamperedSubmission.preview as {
    layers: Array<{ paths: string[] }>
  }
  previewTampered.layers[0].paths = ['M0 0L1 1Z']
  const previewTamperedRow = submissionRow(fixture)
  previewTamperedRow.preview = previewTamperedSubmission.preview
  const combined = stubPool(fixture, {
    submission: previewTamperedRow,
    revision: {
      ...revisionRow(fixture),
      published_by: '   ',
    },
  })
  const combinedExpected = evaluateWorkshopLineForExport({
    shopId: SHOP_A,
    binding: fixture.binding,
    submission: previewTamperedSubmission,
    revision: {
      ...fixture.revision,
      publishedBy: '   ',
    },
  })
  assert.equal(combinedExpected.verified, null)
  assert.ok(combinedExpected.line.reproductionIssues.length >= 2)
  await withService(
    async ({ url, errors, infos }) => {
      const response = await sendGetJson(url, exportPath('svg'), { headers: auth() })
      assertJsonError(response, 409, {
        error: 'reproduction_failed',
        issues: combinedExpected.line.reproductionIssues,
      })
      assert.equal(response.headers['content-disposition'], undefined)
      assert.deepEqual(errors, [])
      assert.deepEqual(infos, [])
    },
    { pool: combined.pool },
  )

  // Confirmation GET behavior stays unchanged alongside the export routes.
  await withService(async ({ url, errors, infos }) => {
    const confirmation = await sendGetJson(
      url,
      `/shops/${encodeURIComponent(SHOP_A)}/orders/${encodeURIComponent(ORDER_ID)}/confirmation`,
      { headers: auth() },
    )
    assertJsonError(confirmation, 503, { error: 'service_unavailable' })
    assert.deepEqual(errors, [])
    assert.deepEqual(infos, [])
  })
})

test('order export accepts oriented archived photos and rejects malformed, mismatched and over-budget photos safely', async () => {
  const orientedFixture = workshopLineFixture({
    orderLineId: 'line-a',
    name: 'ALPINE',
    variant: photoVariant(photoDataUrl(makeJpeg({ width: 1600, height: 1600, orientation: 6 }), 'jpeg')),
  })
  const orientedExpected = evaluateWorkshopLineForExport({
    shopId: SHOP_A,
    binding: orientedFixture.binding,
    submission: orientedFixture.submission,
    revision: orientedFixture.revision,
  })
  assert.ok(orientedExpected.verified, JSON.stringify(orientedExpected.line.reproductionIssues))
  const expectedPdf = Buffer.from(
    await orderPlacementPdf(orientedExpected.verified.measured, orientedExpected.verified.surface),
  )
  const orientedPool = stubPool(orientedFixture)
  await withService(
    async ({ url, errors, infos }) => {
      const response = await sendBinary(url, exportPath('pdf'), { headers: auth() })
      assert.equal(response.status, 200, response.body.toString('utf8').slice(0, 200))
      assert.equal(response.headers['content-type'], 'application/pdf')
      assert.equal(
        response.headers['content-disposition'],
        'attachment; filename="order-123-line-a-placement.pdf"',
      )
      assert.equal(Buffer.compare(response.body, expectedPdf), 0)
      const document = await PDFDocument.load(response.body, { updateMetadata: false })
      assert.equal(pdfImageMetadata(document)[0].width, 1600)
      assert.equal(pdfImageMetadata(document)[0].height, 1600)
      const draws = pdfImageDraws(pdfPageContentStream(document))
      assert.equal(draws.length, 1)
      assert.equal(draws[0].matrices.length, 1, 'orientation 6 uses raw affine transform')
      assert.deepEqual(errors, [])
      assert.deepEqual(infos, [])
    },
    { pool: orientedPool.pool },
  )

  // Unsupported bounded progressive JPEG safely omits only the raster background.
  const progressiveFixture = workshopLineFixture({
    orderLineId: 'line-a',
    name: 'ALPINE',
    variant: photoVariant(photoDataUrl(makeJpeg({ width: 1600, height: 1600, progressive: true }), 'jpeg')),
  })
  const progressiveExpected = evaluateWorkshopLineForExport({
    shopId: SHOP_A,
    binding: progressiveFixture.binding,
    submission: progressiveFixture.submission,
    revision: progressiveFixture.revision,
  })
  assert.ok(progressiveExpected.verified)
  const expectedProgressivePdf = Buffer.from(
    await orderPlacementPdf(progressiveExpected.verified.measured, progressiveExpected.verified.surface),
  )
  const progressivePool = stubPool(progressiveFixture)
  await withService(
    async ({ url, errors, infos }) => {
      const response = await sendBinary(url, exportPath('pdf'), { headers: auth() })
      assert.equal(response.status, 200, response.body.toString('utf8').slice(0, 200))
      assert.equal(response.headers['content-type'], 'application/pdf')
      assert.equal(
        response.headers['content-disposition'],
        'attachment; filename="order-123-line-a-placement.pdf"',
      )
      assert.equal(Buffer.compare(response.body, expectedProgressivePdf), 0)
      const document = await PDFDocument.load(response.body, { updateMetadata: false })
      assert.equal(pdfImageMetadata(document).length, 0)
      assert.equal(pdfImageDraws(pdfPageContentStream(document)).length, 0)
      assert.deepEqual(errors, [])
      assert.deepEqual(infos, [])
    },
    { pool: progressivePool.pool },
  )

  const failures: Array<{ label: string; bytes: Uint8Array; type: 'png' | 'jpeg' }> = [
    {
      label: 'fake JPEG missing DQT/DHT',
      bytes: makeJpeg({
        width: 1600,
        height: 1600,
        omitDqt: true,
        dht: { dc: null, ac: null },
      }),
      type: 'jpeg',
    },
    {
      label: 'JPEG invalid Huffman table',
      bytes: makeJpeg({
        width: 1600,
        height: 1600,
        dht: { dc: { counts: [3], symbols: [0, 0, 0] } },
      }),
      type: 'jpeg',
    },
    {
      label: 'JPEG invalid entropy',
      bytes: makeJpeg({
        width: 1600,
        height: 1600,
        scanData: Buffer.from([0xff, 0xff, 0xff, 0xff]),
      }),
      type: 'jpeg',
    },
    {
      label: 'animated PNG acTL/fcTL/fdAT',
      bytes: makePng({ width: 8, height: 8, apng: { acTL: true, fcTL: true, fdAT: true } }),
      type: 'png',
    },
    {
      label: 'animated PNG acTL corrupt CRC',
      bytes: makePng({ width: 8, height: 8, apng: { acTL: true, corruptCrc: true } }),
      type: 'png',
    },
    {
      label: 'header-only JPEG before SOS',
      bytes: makeJpeg({ width: 1600, height: 1600, omitSos: true, omitEoi: true }),
      type: 'jpeg',
    },
    {
      label: 'JPEG missing EOI',
      bytes: makeJpeg({ width: 1600, height: 1600, omitEoi: true }),
      type: 'jpeg',
    },
    {
      label: 'JPEG empty scan data',
      bytes: makeJpeg({ width: 1600, height: 1600, emptyScan: true }),
      type: 'jpeg',
    },
    {
      label: 'truncated PNG',
      bytes: makePng({ width: 1600, height: 1600, headerOnly: true, truncateBytes: 20 }),
      type: 'png',
    },
    {
      label: 'PNG bad CRC',
      bytes: makePng({ width: 1600, height: 1600, headerOnly: true, corruptCrc: true }),
      type: 'png',
    },
    {
      label: 'PNG missing IEND',
      bytes: makePng({ width: 1600, height: 1600, headerOnly: true, omitIend: true }),
      type: 'png',
    },
    {
      label: 'PNG bad zlib header',
      bytes: makePng({ width: 1600, height: 1600, headerOnly: true, corruptZlibHeader: true }),
      type: 'png',
    },
    {
      label: 'over-budget PNG header',
      bytes: makePng({ width: 100_000, height: 100_000, headerOnly: true }),
      type: 'png',
    },
    {
      label: 'over-budget JPEG SOF',
      bytes: makeJpeg({ width: 100_000, height: 100_000, omitSos: true, omitEoi: true }),
      type: 'jpeg',
    },
    {
      label: 'dimension mismatch orientation 1 JPEG',
      bytes: makeJpeg({ width: 1600, height: 800, orientation: 1 }),
      type: 'jpeg',
    },
    {
      label: 'dimension mismatch swapped orientation 6 JPEG',
      bytes: makeJpeg({ width: 1600, height: 800, orientation: 6 }),
      type: 'jpeg',
    },
    {
      label: 'dimension mismatch orientation 1 PNG',
      bytes: makePng({ width: 1600, height: 800, orientation: 1 }),
      type: 'png',
    },
    {
      label: 'dimension mismatch swapped orientation 6 PNG',
      bytes: makePng({ width: 1600, height: 800, orientation: 6 }),
      type: 'png',
    },
    ...invalidStaticPngFixtures().map((entry) => ({
      label: `R3-01 ${entry.label}`,
      bytes: entry.bytes,
      type: 'png' as const,
    })),
  ]
  for (const entry of failures) {
    const fixture = workshopLineFixture({
      orderLineId: 'line-a',
      name: 'ALPINE',
      variant: photoVariant(photoDataUrl(entry.bytes, entry.type)),
    })
    const failurePool = stubPool(fixture)
    await withService(
      async ({ url, errors, infos }) => {
        const response = await sendGetJson(url, exportPath('pdf'), { headers: auth() })
        assertJsonError(response, 409, { error: 'export_failed' })
        assert.equal(response.headers['content-disposition'], undefined, entry.label)
        assert.equal(response.text.includes('%PDF-'), false, entry.label)
        assert.equal(response.text.includes('<svg'), false, entry.label)
        assert.equal(response.text.includes('attachment'), false, entry.label)
        assert.equal(errors.length, 1, entry.label)
        assert.match(errors[0], /^Export generation failed: /, entry.label)
        for (const forbidden of [TOKEN_A, 'data:image', 'base64', entry.type === 'jpeg' ? 'JPEG' : 'PNG']) {
          assert.equal(errors[0].includes(forbidden), false, `${entry.label}: log leaked ${forbidden}`)
        }
        assert.deepEqual(infos, [], entry.label)
      },
      { pool: failurePool.pool },
    )
  }
})
