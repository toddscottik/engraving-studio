import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pool } from 'pg'
import { createService, type ServiceDependencies } from '../../server/http.ts'
import {
  maxRequestBodyBytes,
  prepareVariantPublication,
  PublicationRequestError,
} from '../../server/publication.ts'
import type { Fonts } from '../../src/geometry/geometry.ts'
import {
  OTHER_VARIANT_ID,
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  TOKEN_B,
  VARIANT_ID,
  authHeaders,
  merchantAuth,
  sampleMerchantDraft,
  sendHttp,
  unreviewedVariant,
  reviewedVariant,
  type HttpResponse,
} from './review-fixtures.ts'
import {
  assetsA,
  bundledFonts,
  expectedContentA,
  fontAssetV1,
  publicationPath,
  publicationRequestBody,
  revisionPath,
  variantA,
} from './revision-fixtures.ts'
import { expectedEffectiveAssets, expectedEffectiveManifest } from './font-fixtures.ts'
import * as contract from './helpers.ts'

const revisionId = '11111111-2222-4333-8444-555555555555'

type ServiceOptions = {
  fonts?: 'default' | Fonts
  pool?: Pool
}

async function withService(
  run: (context: { url: string; errors: string[] }) => Promise<void>,
  options: ServiceOptions = {},
): Promise<void> {
  const errors: string[] = []
  const dependencies: ServiceDependencies = {
    checkDatabase: async () => {},
    merchantAuth,
    logger: {
      info: () => {},
      error: (message) => {
        errors.push(message)
      },
    },
  }
  if (options.fonts !== 'default') dependencies.fonts = options.fonts ?? (await bundledFonts())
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

function assertJsonError(response: HttpResponse, status: number, body: unknown): void {
  assert.equal(response.status, status, response.text)
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.deepEqual(response.body, body)
}

function assertShapeError(response: HttpResponse, status: number, error: string): void {
  assert.equal(response.status, status, response.text)
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'], 'no-store')
  const body = response.body as { error: string }
  assert.equal(body.error, error)
}

async function expectPublicationError(
  promise: Promise<unknown>,
  statusCode: number,
  code: string,
): Promise<PublicationRequestError> {
  try {
    await promise
  } catch (error) {
    assert.ok(error instanceof PublicationRequestError, `Unexpected error: ${String(error)}`)
    assert.equal(error.statusCode, statusCode)
    assert.equal(error.code, code)
    assert.equal(error.responseBody.error, code)
    return error
  }
  assert.fail(`Expected ${statusCode} ${code}`)
}

function issuePaths(error: PublicationRequestError): string[] {
  return (error.responseBody.issues as { path: string; message: string }[]).map((issue) => issue.path)
}

function blockerCodes(error: PublicationRequestError): string[] {
  return (error.responseBody.blockers as { code: string }[]).map((issue) => issue.code)
}

test('prepareVariantPublication computes canonical digests, preserves reviewId and ignores note', async () => {
  const fonts = await bundledFonts()
  const assets = assetsA()
  const variant = variantA()
  const scope = { shopId: SHOP_A, variantId: VARIANT_ID }
  const prepared = await prepareVariantPublication(
    publicationRequestBody(variant, assets, {
      reviewId: revisionId,
      shopId: SHOP_A,
      variantId: VARIANT_ID,
      note: '  accepted for payload reuse and ignored  ',
    }),
    { fonts, scope },
  )
  const expectedManifest = expectedEffectiveManifest(variant, assets)
  assert.equal(prepared.reviewId, revisionId)
  assert.equal(Object.hasOwn(prepared, 'note'), false)
  assert.deepEqual(prepared.content, expectedContentA())
  assert.equal(prepared.contentSha256, contract.contentDigest(expectedContentA()))
  assert.equal(prepared.assetsSha256, contract.assetsDigest(expectedManifest))
  assert.deepEqual(
    prepared.assets.map((asset) => asset.name),
    expectedEffectiveAssets(variant, assets).map((asset) => asset.name),
  )
  assert.deepEqual(Object.keys(prepared.manifest), Object.keys(expectedManifest))
  assert.deepEqual(prepared.manifest, expectedManifest)

  const noReviewId = await prepareVariantPublication(publicationRequestBody(variant, undefined), { fonts })
  const expectedBundledManifest = expectedEffectiveManifest(variant, [])
  assert.equal(Object.hasOwn(noReviewId, 'reviewId'), false)
  assert.deepEqual(
    noReviewId.assets.map((asset) => asset.name),
    expectedEffectiveAssets(variant, []).map((asset) => asset.name),
  )
  assert.deepEqual(noReviewId.manifest, expectedBundledManifest)
  assert.equal(noReviewId.assetsSha256, contract.assetsDigest(expectedBundledManifest))
  assert.equal(noReviewId.contentSha256, contract.contentDigest(expectedContentA()))
})

test('prepareVariantPublication enforces request schema, scope, variant parsing and eligibility', async () => {
  const fonts = await bundledFonts()
  const scope = { shopId: SHOP_A, variantId: VARIANT_ID }
  const prepare = (body: unknown) => prepareVariantPublication(body, { fonts, scope })
  const assets = assetsA()

  for (const reviewIdValue of ['not-a-uuid', '', null, 123, '11111111-2222-4333-8444-55555555555g']) {
    const error = await expectPublicationError(
      prepare({ ...publicationRequestBody(variantA(), assets), reviewId: reviewIdValue }),
      400,
      'invalid_request',
    )
    assert.ok(issuePaths(error).includes('reviewId'), JSON.stringify(reviewIdValue))
  }

  const unknownTopLevel = await expectPublicationError(
    prepare(publicationRequestBody(variantA(), assets, { extra: { unexpected: true } })),
    400,
    'invalid_request',
  )
  assert.ok(issuePaths(unknownTopLevel).includes(''))
  const badBase64 = await expectPublicationError(
    prepare({
      variant: variantA(),
      assets: [{ name: 'bad.txt', mediaType: 'text/plain', contentBase64: 'AB==' }],
    }),
    400,
    'invalid_request',
  )
  assert.ok(issuePaths(badBase64).includes('assets.0.contentBase64'))
  const duplicateName = await expectPublicationError(
    prepare({
      variant: variantA(),
      assets: [
        { name: 'same.txt', mediaType: 'text/plain', contentBase64: 'AA==' },
        { name: 'same.txt', mediaType: 'text/plain', contentBase64: 'AQ==' },
      ],
    }),
    400,
    'invalid_request',
  )
  assert.ok(issuePaths(duplicateName).includes('assets.1.name'))
  const sharedDigest = await prepare({
    variant: variantA(),
    assets: [
      { name: 'first.txt', mediaType: 'text/plain', contentBase64: 'AA==' },
      { name: 'second.txt', mediaType: 'application/octet-stream', contentBase64: 'AA==' },
    ],
  })
  assert.equal(sharedDigest.assets[0].sha256, sharedDigest.assets[1].sha256)
  assert.deepEqual(
    sharedDigest.assets.slice(0, 2).map((asset) => [asset.name, asset.mediaType]),
    [
      ['first.txt', 'text/plain'],
      ['second.txt', 'application/octet-stream'],
    ],
  )
  const longNote = await expectPublicationError(
    prepare(publicationRequestBody(variantA(), assets, { note: 'x'.repeat(1001) })),
    400,
    'invalid_request',
  )
  assert.ok(issuePaths(longNote).includes('note'))

  const invalidVariant = await expectPublicationError(
    prepare({ variant: { kind: 'merchant-variant', version: 1, units: 'mm' } }),
    400,
    'invalid_variant',
  )
  assert.match(String(invalidVariant.responseBody.message), /preset/i)

  const brokenGeometry = structuredClone(variantA())
  brokenGeometry.preset.surface.reference = {
    pixels: [
      { x: 100, y: 100 },
      { x: 100, y: 100 },
    ],
    mm: 110,
  }
  const geometryError = await expectPublicationError(
    prepare({ variant: brokenGeometry }),
    400,
    'invalid_variant',
  )
  assert.match(String(geometryError.responseBody.message), /calibration/i)

  for (const body of [
    publicationRequestBody(variantA(), assets, { shopId: SHOP_B }),
    publicationRequestBody(variantA(), assets, { variantId: OTHER_VARIANT_ID }),
    publicationRequestBody(variantA(), assets, { shopId: SHOP_B, extra: { unexpected: true } }),
    publicationRequestBody(
      reviewedVariant({ draft: sampleMerchantDraft({ variantId: OTHER_VARIANT_ID }) }),
      assets,
    ),
  ]) {
    const error = await expectPublicationError(prepare(body), 403, 'forbidden')
    assert.deepEqual(error.responseBody, { error: 'forbidden' })
  }

  const unreviewed = await expectPublicationError(
    prepare(publicationRequestBody(unreviewedVariant(), assets)),
    422,
    'publication_ineligible',
  )
  assert.deepEqual(blockerCodes(unreviewed), ['review-required'])

  const stale = structuredClone(reviewedVariant())
  const caption = stale.preset.startingLayers[0].layer
  if (caption.type !== 'text') throw new Error('Fixture must contain a text caption.')
  caption.text = 'ALPINE CREW'
  const staleError = await expectPublicationError(
    prepare(publicationRequestBody(stale, assets)),
    422,
    'publication_ineligible',
  )
  assert.deepEqual(blockerCodes(staleError), ['review-stale'])

  const outsideDraft = sampleMerchantDraft()
  const outsideCaption = outsideDraft.startingLayers[0].layer
  if (outsideCaption.type !== 'text') throw new Error('Fixture must contain a text caption.')
  outsideCaption.y = -40
  const outside = await expectPublicationError(
    prepare(publicationRequestBody(reviewedVariant({ draft: outsideDraft }), assets)),
    422,
    'publication_ineligible',
  )
  assert.deepEqual(blockerCodes(outside), ['example-artwork'])
})

test('publication route rejects wrong methods, auth and scope before database work', async () => {
  const body = publicationRequestBody(variantA(), assetsA())
  const rawBody = JSON.stringify(body)
  await withService(async ({ url }) => {
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
      const response = await sendHttp(url, publicationPath(), { method, headers: authHeaders() })
      assertJsonError(response, 405, { error: 'method_not_allowed' })
      assert.equal(response.headers.allow, 'POST')
    }
    const getWithoutAuth = await sendHttp(url, publicationPath(), { method: 'GET' })
    assertJsonError(getWithoutAuth, 405, { error: 'method_not_allowed' })
    assert.equal(getWithoutAuth.headers.allow, 'POST')

    const missingAuth = await sendHttp(url, publicationPath(), { method: 'POST', body: rawBody })
    assertJsonError(missingAuth, 401, { error: 'unauthorized' })
    assert.equal(missingAuth.headers['www-authenticate'], 'Bearer')

    for (const authorization of [
      'Basic abc',
      'Bearer',
      'Bearer ',
      `Bearer ${TOKEN_A} extra`,
      'Bearer unknown-token',
      `Token ${TOKEN_A}`,
      [`Bearer ${TOKEN_A}`, `Bearer ${TOKEN_A}`],
    ]) {
      const response = await sendHttp(url, publicationPath(), {
        method: 'POST',
        headers: { authorization, 'content-type': 'application/json' },
        body: rawBody,
      })
      assertJsonError(response, 401, { error: 'unauthorized' })
      assert.equal(response.headers['www-authenticate'], 'Bearer')
    }

    const wrongShop = await sendHttp(url, publicationPath(SHOP_A, VARIANT_ID), {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN_B}`, 'content-type': 'text/plain' },
      body: 'not json',
    })
    assertJsonError(wrongShop, 403, { error: 'forbidden' })

    for (const mismatch of [
      publicationRequestBody(variantA(), assetsA(), { shopId: SHOP_B }),
      publicationRequestBody(variantA(), assetsA(), { variantId: OTHER_VARIANT_ID }),
      publicationRequestBody(
        reviewedVariant({ draft: sampleMerchantDraft({ variantId: OTHER_VARIANT_ID }) }),
        assetsA(),
      ),
    ]) {
      const response = await sendHttp(url, publicationPath(), {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(mismatch),
      })
      assertJsonError(response, 403, { error: 'forbidden' })
    }

    for (const path of [
      `/shops/${SHOP_A}/variants/%E0%A4%A/publications`,
      `/shops//variants/${VARIANT_ID}/publications`,
      `/shops/${SHOP_A}/variants//publications`,
    ]) {
      const response = await sendHttp(url, path, {
        method: 'POST',
        headers: authHeaders(),
        body: rawBody,
      })
      assertJsonError(response, 400, { error: 'bad_request' })
    }
  })
})

test('publication route enforces media type, body limits, JSON and request validation', async () => {
  const body = publicationRequestBody(variantA(), assetsA())
  const rawBody = JSON.stringify(body)
  await withService(async ({ url }) => {
    for (const contentType of [undefined, 'text/plain', 'application/jsonx']) {
      const headers: Record<string, string> = { authorization: `Bearer ${TOKEN_A}` }
      if (contentType) headers['content-type'] = contentType
      const response = await sendHttp(url, publicationPath(), {
        method: 'POST',
        headers,
        body: rawBody,
      })
      assertJsonError(response, 415, { error: 'unsupported_media_type' })
    }

    for (const raw of ['', '{', 'not json']) {
      const response = await sendHttp(url, publicationPath(), {
        method: 'POST',
        headers: authHeaders(),
        body: raw,
      })
      assertJsonError(response, 400, { error: 'invalid_json' })
    }

    const badReviewId = await sendHttp(url, publicationPath(), {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(publicationRequestBody(variantA(), assetsA(), { reviewId: 'bad' })),
    })
    assertShapeError(badReviewId, 400, 'invalid_request')
    const badReviewIdBody = badReviewId.body as {
      issues: { path: string; message: string }[]
    }
    assert.ok(badReviewIdBody.issues.some((issue) => issue.path === 'reviewId'))

    const badBase64 = await sendHttp(url, publicationPath(), {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        variant: variantA(),
        assets: [{ name: 'bad.txt', mediaType: 'text/plain', contentBase64: 'AB==' }],
      }),
    })
    assertShapeError(badBase64, 400, 'invalid_request')
    assert.ok(
      (badBase64.body as { issues: { path: string }[] }).issues.some(
        (issue) => issue.path === 'assets.0.contentBase64',
      ),
    )

    const invalidVariant = await sendHttp(url, publicationPath(), {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ variant: { kind: 'merchant-variant', version: 1, units: 'mm' } }),
    })
    assertShapeError(invalidVariant, 400, 'invalid_variant')
    assert.match(String((invalidVariant.body as { message?: unknown }).message), /preset/i)

    for (const [ineligible, expectedCode] of [
      [unreviewedVariant(), 'review-required'],
      [
        (() => {
          const stale = structuredClone(reviewedVariant())
          const caption = stale.preset.startingLayers[0].layer
          if (caption.type !== 'text') throw new Error('Fixture must contain a text caption.')
          caption.text = 'ALPINE CREW'
          return stale
        })(),
        'review-stale',
      ],
    ] as const) {
      const response = await sendHttp(url, publicationPath(), {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(publicationRequestBody(ineligible, assetsA())),
      })
      assertShapeError(response, 422, 'publication_ineligible')
      assert.ok(
        (response.body as { blockers: { code: string }[] }).blockers.some(
          (blocker) => blocker.code === expectedCode,
        ),
      )
    }

    const declaredOversized = await sendHttp(url, publicationPath(), {
      method: 'POST',
      headers: authHeaders(),
      declaredContentLength: maxRequestBodyBytes + 1,
    })
    assertJsonError(declaredOversized, 413, { error: 'payload_too_large' })

    const unavailable = await sendHttp(url, publicationPath(), {
      method: 'POST',
      headers: authHeaders(),
      body: rawBody,
    })
    assertJsonError(unavailable, 503, { error: 'service_unavailable' })
  })
})

test('revision GET route enforces methods, auth, paths, UUID format and 503 without a pool', async () => {
  const path = revisionPath(revisionId)
  await withService(async ({ url }) => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const response = await sendHttp(url, path, {
        method,
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonError(response, 405, { error: 'method_not_allowed' })
      assert.equal(response.headers.allow, 'GET')
    }
    const postWithoutAuth = await sendHttp(url, path, { method: 'POST' })
    assertJsonError(postWithoutAuth, 405, { error: 'method_not_allowed' })
    assert.equal(postWithoutAuth.headers.allow, 'GET')

    const missingAuth = await sendHttp(url, path)
    assertJsonError(missingAuth, 401, { error: 'unauthorized' })
    assert.equal(missingAuth.headers['www-authenticate'], 'Bearer')

    for (const authorization of [
      'Basic abc',
      'Bearer',
      `Bearer ${TOKEN_A} extra`,
      'Bearer unknown-token',
      [`Bearer ${TOKEN_A}`, `Bearer ${TOKEN_A}`],
    ]) {
      const response = await sendHttp(url, path, {
        method: 'GET',
        headers: { authorization },
      })
      assertJsonError(response, 401, { error: 'unauthorized' })
      assert.equal(response.headers['www-authenticate'], 'Bearer')
    }

    const wrongShop = await sendHttp(url, revisionPath('not-a-uuid', SHOP_A, VARIANT_ID), {
      method: 'GET',
      headers: { authorization: `Bearer ${TOKEN_B}` },
    })
    assertJsonError(wrongShop, 403, { error: 'forbidden' })
    const reverseWrongShop = await sendHttp(url, revisionPath(revisionId, SHOP_B, VARIANT_ID), {
      method: 'GET',
      headers: { authorization: `Bearer ${TOKEN_A}` },
    })
    assertJsonError(reverseWrongShop, 403, { error: 'forbidden' })

    for (const badPath of [
      `/shops//variants/${VARIANT_ID}/revisions/${revisionId}`,
      `/shops/${SHOP_A}/variants//revisions/${revisionId}`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/revisions/`,
      `/shops/${SHOP_A}/variants/%E0%A4%A/revisions/${revisionId}`,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/revisions/%E0%A4%A`,
    ]) {
      const response = await sendHttp(url, badPath, { method: 'GET', headers: authHeaders() })
      assertJsonError(response, 400, { error: 'bad_request' })
    }

    for (const badId of ['not-a-uuid', '1234', '00000000-0000-0000-0000-00000000000g']) {
      const response = await sendHttp(url, revisionPath(badId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonError(response, 400, { error: 'bad_request' })
    }

    const missingPool = await sendHttp(url, path, {
      method: 'GET',
      headers: { authorization: `Bearer ${TOKEN_A}` },
    })
    assertJsonError(missingPool, 503, { error: 'service_unavailable' })
    const encodedValidPath = `/shops/workshop%2Da/variants/ring%2D56t/revisions/${revisionId}`
    const encoded = await sendHttp(url, encodedValidPath, {
      method: 'GET',
      headers: { authorization: `Bearer ${TOKEN_A}` },
    })
    assertJsonError(encoded, 503, { error: 'service_unavailable' })
  })
})

test('publication and revision routes return credential-safe 500 on unexpected database failures', async () => {
  const failingConnectPool = {
    connect: async () => {
      throw new Error('simulated publication database failure')
    },
  } as unknown as Pool
  const publicationBody = publicationRequestBody(variantA(), assetsA(), {
    note: 'private-note',
  })
  await withService(
    async ({ url, errors }) => {
      const response = await sendHttp(url, publicationPath(), {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(publicationBody),
      })
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      assert.equal(errors[0].includes('simulated publication database failure'), false)
      for (const secret of [TOKEN_A, 'private-note', fontAssetV1().contentBase64]) {
        assert.equal(errors[0].includes(secret), false)
        assert.equal(response.text.includes(secret), false)
      }
    },
    { pool: failingConnectPool },
  )

  const failingQueryPool = {
    query: async () => {
      throw new Error('simulated revision read failure')
    },
  } as unknown as Pool
  await withService(
    async ({ url, errors }) => {
      const response = await sendHttp(url, revisionPath(revisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      assert.equal(errors[0].includes('simulated revision read failure'), false)
      assert.equal(errors[0].includes(TOKEN_A), false)
      assert.equal(response.text.includes(TOKEN_A), false)
    },
    { pool: failingQueryPool },
  )
})
