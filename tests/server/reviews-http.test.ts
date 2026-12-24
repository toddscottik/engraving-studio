import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pool } from 'pg'
import { createService, type ServiceDependencies } from '../../server/http.ts'
import { loadBundledFonts } from '../../server/fonts.ts'
import type { MerchantAuth } from '../../server/auth.ts'
import type { Fonts } from '../../src/geometry/geometry.ts'
import { maxRequestBodyBytes } from '../../server/publication.ts'
import {
  ACTOR_A,
  OTHER_VARIANT_ID,
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  TOKEN_B,
  VARIANT_ID,
  authHeaders,
  closeHttpServer,
  listenOnEphemeralPort,
  merchantAuth,
  reviewPath,
  reviewRequestBody,
  reviewedVariant,
  sampleFontAsset,
  sampleMarkAsset,
  sampleMerchantDraft,
  sendHttp,
  unreviewedVariant,
  type HttpResponse,
} from './review-fixtures.ts'

type ServiceOptions = {
  fonts?: 'default' | Fonts
  pool?: Pool
  merchantAuth?: MerchantAuth
  checkDatabase?: () => Promise<void>
}

async function withService(
  run: (context: { url: string; errors: string[] }) => Promise<void>,
  options: ServiceOptions = {},
): Promise<void> {
  const errors: string[] = []
  const dependencies: ServiceDependencies = {
    checkDatabase: options.checkDatabase ?? (async () => {}),
    merchantAuth: options.merchantAuth ?? merchantAuth,
    logger: {
      info: () => {},
      error: (message) => {
        errors.push(message)
      },
    },
  }
  if (options.fonts !== 'default') dependencies.fonts = options.fonts ?? (await loadBundledFonts())
  if (options.pool) dependencies.pool = options.pool
  const server = createService(dependencies)
  const url = await listenOnEphemeralPort(server)
  try {
    await run({ url, errors })
  } finally {
    await closeHttpServer(server)
  }
}

function assertJsonError(response: HttpResponse, status: number, body: unknown): void {
  assert.equal(response.status, status)
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.deepEqual(response.body, body)
}

function postJson(url: string, body: unknown, token = TOKEN_A, path = reviewPath()) {
  return sendHttp(url, path, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(body),
  })
}

test('review route rejects non-POST methods and missing or malformed bearer tokens', async () => {
  const validBody = JSON.stringify(reviewRequestBody({ variant: reviewedVariant() }))
  await withService(async ({ url }) => {
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
      const response = await sendHttp(url, reviewPath(), { method, headers: authHeaders() })
      assertJsonError(response, 405, { error: 'method_not_allowed' })
      assert.equal(response.headers.allow, 'POST')
    }
    const getWithoutAuth = await sendHttp(url, reviewPath(), { method: 'GET' })
    assertJsonError(getWithoutAuth, 405, { error: 'method_not_allowed' })
    assert.equal(getWithoutAuth.headers.allow, 'POST')

    const missingAuth = await sendHttp(url, reviewPath(), { method: 'POST', body: validBody })
    assertJsonError(missingAuth, 401, { error: 'unauthorized' })
    assert.equal(missingAuth.headers['www-authenticate'], 'Bearer')

    const missingAuthWithWrongType = await sendHttp(url, reviewPath(), {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'not json',
    })
    assertJsonError(missingAuthWithWrongType, 401, { error: 'unauthorized' })
    assert.equal(missingAuthWithWrongType.headers['www-authenticate'], 'Bearer')

    for (const authorization of [
      'Basic abc',
      'Bearer',
      'Bearer ',
      `Bearer ${TOKEN_A} extra`,
      'Bearer unknown-token',
      `Token ${TOKEN_A}`,
      `Bearer ${TOKEN_A}, Bearer ${TOKEN_A}`,
    ]) {
      const response = await sendHttp(url, reviewPath(), {
        method: 'POST',
        headers: { authorization, 'content-type': 'application/json' },
        body: validBody,
      })
      assertJsonError(response, 401, { error: 'unauthorized' })
      assert.equal(response.headers['www-authenticate'], 'Bearer')
    }
  })
})

test('review route rejects a repeated Authorization header with 401', async () => {
  const validBody = JSON.stringify(reviewRequestBody({ variant: reviewedVariant() }))
  await withService(async ({ url }) => {
    const response = await sendHttp(url, reviewPath(), {
      method: 'POST',
      headers: {
        authorization: [`Bearer ${TOKEN_A}`, `Bearer ${TOKEN_A}`],
        'content-type': 'application/json',
      },
      body: validBody,
    })
    assertJsonError(response, 401, { error: 'unauthorized' })
    assert.equal(response.headers['www-authenticate'], 'Bearer')
  })
})

test('review route enforces token shop, body scope and variant identity scope', async () => {
  const reviewed = reviewedVariant()
  const validBody = JSON.stringify(reviewRequestBody({ variant: reviewed }))
  await withService(async ({ url }) => {
    const wrongShop = await sendHttp(url, reviewPath(SHOP_A, VARIANT_ID), {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN_B}`, 'content-type': 'text/plain' },
      body: 'not json',
    })
    assertJsonError(wrongShop, 403, { error: 'forbidden' })

    const reverseWrongShop = await sendHttp(url, reviewPath(SHOP_B, VARIANT_ID), {
      method: 'POST',
      headers: authHeaders(TOKEN_A),
      body: validBody,
    })
    assertJsonError(reverseWrongShop, 403, { error: 'forbidden' })

    const bodyMismatches = [
      reviewRequestBody({ variant: reviewed, shopId: SHOP_B }),
      reviewRequestBody({ variant: reviewed, variantId: OTHER_VARIANT_ID }),
      reviewRequestBody({ variant: reviewed, shopId: SHOP_B, variantId: OTHER_VARIANT_ID }),
      reviewRequestBody({ variant: reviewed, shopId: SHOP_B, extra: { unexpected: true } }),
      reviewRequestBody({
        variant: reviewedVariant({ draft: sampleMerchantDraft({ variantId: OTHER_VARIANT_ID }) }),
      }),
    ]
    for (const body of bodyMismatches) {
      const response = await postJson(url, body)
      assertJsonError(response, 403, { error: 'forbidden' })
    }
  })
})

test('review route rejects malformed path percent encoding as bad_request', async () => {
  const validBody = JSON.stringify(reviewRequestBody({ variant: reviewedVariant() }))
  await withService(async ({ url }) => {
    const malformed = await sendHttp(url, `/shops/${SHOP_A}/variants/%E0%A4%A/reviews`, {
      method: 'POST',
      headers: authHeaders(),
      body: validBody,
    })
    assertJsonError(malformed, 400, { error: 'bad_request' })
  })
})

test('review route rejects empty path segments as bad_request', async () => {
  const validBody = JSON.stringify(reviewRequestBody({ variant: reviewedVariant() }))
  await withService(async ({ url }) => {
    for (const path of [`/shops//variants/${VARIANT_ID}/reviews`, `/shops/${SHOP_A}/variants//reviews`]) {
      const response = await sendHttp(url, path, {
        method: 'POST',
        headers: authHeaders(),
        body: validBody,
      })
      assertJsonError(response, 400, { error: 'bad_request' })
    }
  })
})

test('review route enforces JSON media type, body limit and JSON parsing', async () => {
  const validBody = JSON.stringify(reviewRequestBody({ variant: reviewedVariant() }))
  await withService(async ({ url }) => {
    for (const contentType of [
      undefined,
      'text/plain',
      'application/jsonx',
      'application/json-patch+json',
      'multipart/form-data',
    ]) {
      const headers: Record<string, string> = { authorization: `Bearer ${TOKEN_A}` }
      if (contentType) headers['content-type'] = contentType
      const response = await sendHttp(url, reviewPath(), {
        method: 'POST',
        headers,
        body: validBody,
      })
      assertJsonError(response, 415, { error: 'unsupported_media_type' })
    }

    for (const contentType of [
      'application/json',
      'application/json; charset=utf-8',
      'application/json;charset=utf-8',
    ]) {
      const response = await sendHttp(url, reviewPath(), {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN_A}`, 'content-type': contentType },
        body: validBody,
      })
      assertJsonError(response, 503, { error: 'service_unavailable' })
    }

    for (const body of ['', '{', 'not json', '{"variant":']) {
      const response = await sendHttp(url, reviewPath(), {
        method: 'POST',
        headers: authHeaders(),
        body,
      })
      assertJsonError(response, 400, { error: 'invalid_json' })
    }

    const declaredOversized = await sendHttp(url, reviewPath(), {
      method: 'POST',
      headers: authHeaders(),
      declaredContentLength: maxRequestBodyBytes + 1,
    })
    assertJsonError(declaredOversized, 413, { error: 'payload_too_large' })

    const oneMiB = 1024 * 1024
    const chunks = Array.from({ length: 16 }, () => Buffer.alloc(oneMiB, 0x20))
    chunks.push(Buffer.alloc(maxRequestBodyBytes - 16 * oneMiB + 1, 0x20))
    const streamedOversized = await sendHttp(url, reviewPath(), {
      method: 'POST',
      headers: authHeaders(),
      chunks,
    })
    assertJsonError(streamedOversized, 413, { error: 'payload_too_large' })
  })
})

test('review route validates schema, variants and eligibility before returning 503 without a pool', async () => {
  const reviewed = reviewedVariant()
  await withService(async ({ url, errors }) => {
    const invalidRequest = await postJson(url, {
      variant: reviewed,
      assets: [{ name: 'bad.txt', mediaType: 'text/plain', contentBase64: 'AB==' }],
    })
    assert.equal(invalidRequest.status, 400)
    assert.equal(invalidRequest.headers['cache-control'], 'no-store')
    assert.equal((invalidRequest.body as { error: string }).error, 'invalid_request')
    assert.ok(Array.isArray((invalidRequest.body as { issues: unknown[] }).issues))

    const invalidVariant = await postJson(url, {
      variant: { kind: 'merchant-variant', version: 1, units: 'mm' },
    })
    assert.equal(invalidVariant.status, 400)
    const invalidVariantBody = invalidVariant.body as { error: string; message: string }
    assert.equal(invalidVariantBody.error, 'invalid_variant')
    assert.ok(invalidVariantBody.message.length > 0)

    const brokenGeometry = structuredClone(reviewed)
    brokenGeometry.preset.surface.reference = {
      pixels: [
        { x: 100, y: 100 },
        { x: 100, y: 100 },
      ],
      mm: 110,
    }
    const geometryResponse = await postJson(url, { variant: brokenGeometry })
    assert.equal(geometryResponse.status, 400)
    assert.equal((geometryResponse.body as { error: string }).error, 'invalid_variant')

    const unreviewed = await postJson(url, { variant: unreviewedVariant() })
    assert.equal(unreviewed.status, 422)
    assert.equal(unreviewed.headers['cache-control'], 'no-store')
    assert.deepEqual(
      (unreviewed.body as { blockers: { code: string }[] }).blockers.map((issue) => issue.code),
      ['review-required'],
    )

    const stale = structuredClone(reviewed)
    const caption = stale.preset.startingLayers[0].layer
    if (caption.type !== 'text') throw new Error('Fixture must contain a text caption.')
    caption.text = 'ALPINE CREW'
    const staleResponse = await postJson(url, { variant: stale })
    assert.equal(staleResponse.status, 422)
    assert.deepEqual(
      (staleResponse.body as { blockers: { code: string }[] }).blockers.map((issue) => issue.code),
      ['review-stale'],
    )

    const outOfAreaDraft = sampleMerchantDraft()
    const captionLayer = outOfAreaDraft.startingLayers[0].layer
    if (captionLayer.type !== 'text') throw new Error('Fixture must contain a text caption.')
    captionLayer.y = -40
    const outOfArea = await postJson(url, { variant: reviewedVariant({ draft: outOfAreaDraft }) })
    assert.equal(outOfArea.status, 422)
    assert.deepEqual(
      (outOfArea.body as { blockers: { code: string; layerId?: string }[] }).blockers.map((issue) => [
        issue.code,
        issue.layerId,
      ]),
      [['example-artwork', 'caption']],
    )

    const validBody = reviewRequestBody({
      variant: reviewed,
      assets: [sampleFontAsset(), sampleMarkAsset()],
      note: 'Ready for recording',
    })
    const unavailable = await postJson(url, validBody)
    assertJsonError(unavailable, 503, { error: 'service_unavailable' })
    const encodedPath = await postJson(
      url,
      validBody,
      TOKEN_A,
      `/shops/workshop%2Da/variants/ring%2D56t/reviews`,
    )
    assertJsonError(encodedPath, 503, { error: 'service_unavailable' })
    assert.deepEqual(errors, [])
  })
})

test('review route uses real bundled fonts when no fonts dependency is injected', async () => {
  const body = reviewRequestBody({ variant: reviewedVariant() })
  await withService(
    async ({ url }) => {
      const valid = await postJson(url, body)
      assertJsonError(valid, 503, { error: 'service_unavailable' })
      const unreviewed = await postJson(url, { variant: unreviewedVariant() })
      assert.equal(unreviewed.status, 422)
      assert.deepEqual(
        (unreviewed.body as { blockers: { code: string }[] }).blockers.map((issue) => issue.code),
        ['review-required'],
      )
    },
    { fonts: 'default' },
  )
})

test('review route logs unexpected database failures without request credentials and returns 500', async () => {
  const reviewed = reviewedVariant()
  const asset = sampleFontAsset()
  const note = 'private-client-note'
  const fakePool = {
    connect: async () => {
      throw new Error('simulated database connection failure')
    },
  } as unknown as Pool
  await withService(
    async ({ url, errors }) => {
      const body = reviewRequestBody({ variant: reviewed, assets: [asset], note })
      const response = await postJson(url, body)
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(response.text, '{"error":"internal_error"}')
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      assert.equal(errors[0].includes('simulated database connection failure'), false)
      for (const secret of [TOKEN_A, note, asset.contentBase64, ACTOR_A]) {
        assert.equal(errors[0].includes(secret), false)
        assert.equal(response.text.includes(secret), false)
      }
    },
    { pool: fakePool },
  )
})

test('review route attempts rollback and releases the client when recording fails mid-transaction', async () => {
  const queries: string[] = []
  let released = false
  const fakePool = {
    connect: async () => ({
      query: async (sql: string) => {
        const normalized = sql.replace(/\s+/g, ' ').trim()
        queries.push(normalized)
        if (normalized.startsWith('INSERT INTO variant_reviews')) {
          throw new Error('simulated review insert failure')
        }
        return { rows: [], rowCount: normalized.startsWith('INSERT INTO assets') ? 1 : 0 }
      },
      release: () => {
        released = true
      },
    }),
  } as unknown as Pool
  await withService(
    async ({ url, errors }) => {
      const response = await postJson(
        url,
        reviewRequestBody({ variant: reviewedVariant(), assets: [sampleFontAsset()] }),
      )
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(released, true)
      assert.ok(queries.some((query) => query === 'BEGIN'))
      assert.ok(queries.some((query) => query.startsWith('INSERT INTO shops')))
      assert.ok(queries.some((query) => query.startsWith('INSERT INTO variants')))
      assert.ok(queries.some((query) => query.startsWith('INSERT INTO assets')))
      assert.ok(queries.some((query) => query.startsWith('INSERT INTO variant_reviews')))
      assert.ok(queries.some((query) => query === 'ROLLBACK'))
      assert.equal(
        queries.some((query) => query === 'COMMIT'),
        false,
      )
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      assert.equal(errors[0].includes('simulated review insert failure'), false)
      assert.equal(errors[0].includes(TOKEN_A), false)
    },
    { pool: fakePool },
  )
})
