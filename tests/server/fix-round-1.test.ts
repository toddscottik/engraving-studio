import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { request as httpRequest } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Pool, PoolClient } from 'pg'
import { hashMerchantToken, parseMerchantAuth, type MerchantAuth } from '../../server/auth.ts'
import { loadConfig } from '../../server/config.ts'
import {
  bundledFontAssetName,
  bundledFontAssetPrefix,
  bundledFontSubsets,
  fontFamilySlugs,
  loadBundledFontBundle,
  selectBundledFontAssets,
  type BundledFontBundle,
} from '../../server/fonts.ts'
import { createService, type ServiceDependencies } from '../../server/http.ts'
import {
  findInvalidPersistedText,
  isUrlSafeIdentifier,
  isWellFormedPersistedText,
  maximumIdentifierLength,
} from '../../server/identifiers.ts'
import { authoredError, errorLogSummary, errorLogSummaryWithCause } from '../../server/logging.ts'
import { startService } from '../../server/main.ts'
import {
  ensureAssets,
  prepareVariantPublication,
  prepareVariantReview,
  PublicationRequestError,
  requiredBundledFontFamilies,
  type PreparedAsset,
} from '../../server/publication.ts'
import type { Fonts } from '../../src/geometry/geometry.ts'
import { fontNames } from '../../src/geometry/geometry.ts'
import {
  OTHER_VARIANT_ID,
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  VARIANT_ID,
  authHeaders,
  merchantAuth as baseMerchantAuth,
  reviewRequestBody,
  reviewedVariant,
  sampleFontAsset,
  sampleMarkAsset,
  sampleMerchantDraft,
  sendHttp,
  testAsset,
  type HttpResponse,
  type TestAsset,
} from './review-fixtures.ts'
import {
  expectedBundledFontAsset,
  expectedBundledFontAssets,
  expectedBundledFontSlugs,
  expectedBundledFontSubsets,
  expectedBundledAssetsForVariant,
  expectedEffectiveAssets,
  expectedEffectiveManifest,
  requiredBundledFamiliesForVariant,
} from './font-fixtures.ts'
import { bundledFonts } from './revision-fixtures.ts'
import { assetsDigest } from './helpers.ts'

const secretToken = 'SYNTH_SECRET_CREDENTIAL_9f3a'

type ServiceOptions = {
  pool?: Pool
  merchantAuth?: MerchantAuth
  fonts?: Fonts
  fontBundle?: BundledFontBundle
  checkDatabase?: () => Promise<void>
}

async function withService(
  run: (context: { url: string; errors: string[] }) => Promise<void>,
  options: ServiceOptions = {},
): Promise<void> {
  const errors: string[] = []
  const dependencies: ServiceDependencies = {
    checkDatabase: options.checkDatabase ?? (async () => {}),
    merchantAuth: options.merchantAuth ?? baseMerchantAuth,
    fonts: options.fonts ?? (await bundledFonts()),
    ...(options.fontBundle === undefined ? {} : { fontBundle: options.fontBundle }),
    logger: {
      info: () => {},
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
    await run({ url, errors })
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }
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
    return error
  }
  assert.fail(`Expected ${statusCode} ${code}`)
}

function requestIssues(error: PublicationRequestError): { path: string; message: string }[] {
  return error.responseBody.issues as { path: string; message: string }[]
}

function assertJsonResponse(response: HttpResponse, status: number): void {
  assert.equal(response.status, status, response.text)
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'], 'no-store')
}

function assertJsonError(response: HttpResponse, status: number, body: unknown): void {
  assertJsonResponse(response, status)
  assert.deepEqual(response.body, body)
}

function rawHttpRequest(
  baseUrl: string,
  rawPath: string,
  options: { method?: string; headers?: Record<string, string | string[]>; body?: string } = {},
): Promise<HttpResponse> {
  const parsed = new URL(baseUrl)
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: rawPath,
        method: options.method ?? 'GET',
        headers: options.headers ?? {},
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let body: unknown
          try {
            body = text ? JSON.parse(text) : undefined
          } catch {
            body = text
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, body })
        })
      },
    )
    req.setTimeout(15_000, () => req.destroy(new Error('HTTP request timed out.')))
    req.on('error', reject)
    req.end(options.body)
  })
}

function preparedAssetFor(asset: TestAsset): PreparedAsset {
  return {
    name: asset.name,
    mediaType: asset.mediaType,
    bytes: asset.bytes,
    sha256: asset.sha256,
    byteLength: asset.byteLength,
  }
}

test('R1-01 bundled font assets have deterministic names, exact bytes and selected families', async () => {
  const bundle = await loadBundledFontBundle()
  const fonts = (await bundledFonts()) as Fonts
  assert.deepEqual(Object.keys(fonts).sort(), [...fontNames].sort())
  assert.deepEqual(fontFamilySlugs, expectedBundledFontSlugs)
  assert.deepEqual([...bundledFontSubsets], [...expectedBundledFontSubsets])
  assert.equal(bundledFontAssetPrefix, 'fonts/bundled/')
  assert.equal(bundle.assets.length, 16)
  assert.deepEqual(
    bundle.assets.map((asset) => asset.name),
    [...bundle.assets.map((asset) => asset.name)].sort(),
  )

  for (const family of fontNames) {
    for (const subset of expectedBundledFontSubsets) {
      const expected = expectedBundledFontAsset(family, subset)
      const name = bundledFontAssetName(family, subset)
      assert.equal(name, expected.name)
      const selected = selectBundledFontAssets(bundle, [family])
      assert.deepEqual(
        selected.map((asset) => asset.name).sort(),
        expectedBundledFontAssets([family])
          .map((asset) => asset.name)
          .sort(),
      )
      const actual = selected.find((asset) => asset.name === name)
      assert.ok(actual, name)
      assert.equal(actual.family, family)
      assert.equal(actual.subset, subset)
      assert.equal(actual.mediaType, expected.mediaType)
      assert.equal(actual.mediaType, 'font/woff')
      assert.equal(actual.sha256, expected.sha256)
      assert.equal(actual.byteLength, expected.byteLength)
      assert.ok(actual.bytes.equals(expected.bytes))
    }
  }

  const defaultVariant = reviewedVariant()
  assert.deepEqual(requiredBundledFontFamilies(defaultVariant), ['Inter', 'Roboto Slab', 'Oswald'])
  assert.deepEqual(requiredBundledFamiliesForVariant(defaultVariant), ['Inter', 'Roboto Slab', 'Oswald'])
  const omitted = await prepareVariantReview(reviewRequestBody({ variant: defaultVariant }), {
    fonts: bundle.fonts,
    fontBundle: bundle,
  })
  const expectedDefaultBundled = expectedBundledAssetsForVariant(defaultVariant)
  assert.equal(expectedDefaultBundled.length, 6)
  assert.deepEqual(
    omitted.assets.map((asset) => asset.name),
    expectedDefaultBundled.map((asset) => asset.name),
  )
  for (const [index, asset] of omitted.assets.entries()) {
    const expected = expectedDefaultBundled[index]
    assert.equal(asset.sha256, expected.sha256)
    assert.equal(asset.mediaType, expected.mediaType)
    assert.equal(asset.byteLength, expected.byteLength)
    assert.ok(asset.bytes.equals(expected.bytes))
  }
  assert.deepEqual(omitted.manifest, expectedEffectiveManifest(defaultVariant, []))

  const allOfferDraft = sampleMerchantDraft()
  allOfferDraft.startingLayers[0].caption = {
    required: true,
    maxLength: 18,
    fonts: [...fontNames],
  }
  const allOfferVariant = reviewedVariant({ draft: allOfferDraft })
  assert.deepEqual(requiredBundledFontFamilies(allOfferVariant), [...fontNames])
  const allOfferPrepared = await prepareVariantReview(reviewRequestBody({ variant: allOfferVariant }), {
    fonts: bundle.fonts,
    fontBundle: bundle,
  })
  const expectedAll = expectedBundledFontAssets(fontNames)
  assert.deepEqual(
    allOfferPrepared.assets.map((asset) => asset.name),
    expectedAll.map((asset) => asset.name),
  )
  assert.equal(allOfferPrepared.assets.length, 16)

  const usedOnlyDraft = sampleMerchantDraft()
  usedOnlyDraft.startingLayers[0].caption = { required: false, maxLength: 18, fonts: [] }
  usedOnlyDraft.fixedArt.push({
    id: 'fixed-caption',
    type: 'text',
    text: 'OSW',
    color: '#FFFFFF',
    rotation: 0,
    x: 0,
    y: -85,
    size: 8,
    font: 'Oswald',
    spacing: 0,
    curved: false,
    direction: 'up',
    radius: 85,
  })
  const usedOnlyVariant = reviewedVariant({ draft: usedOnlyDraft })
  // Empty caption.fonts offers every bundled family through shopperOfferedFonts,
  // so all offered faces are pinned even when only Inter and Oswald are used.
  assert.deepEqual(requiredBundledFontFamilies(usedOnlyVariant), [...fontNames])
  const usedOnlyPrepared = await prepareVariantReview(reviewRequestBody({ variant: usedOnlyVariant }), {
    fonts: bundle.fonts,
    fontBundle: bundle,
  })
  const expectedUsedOnly = expectedBundledAssetsForVariant(usedOnlyVariant)
  assert.equal(expectedUsedOnly.length, 16)
  assert.deepEqual(
    usedOnlyPrepared.assets.map((asset) => asset.name),
    expectedUsedOnly.map((asset) => asset.name),
  )
  assert.deepEqual(usedOnlyPrepared.manifest, expectedEffectiveManifest(usedOnlyVariant, []))

  const omittedCaptionDraft = sampleMerchantDraft()
  delete (omittedCaptionDraft.startingLayers[0].caption as { fonts?: unknown }).fonts
  const omittedCaptionVariant = reviewedVariant({ draft: omittedCaptionDraft })
  assert.deepEqual(requiredBundledFontFamilies(omittedCaptionVariant), [...fontNames])

  const explicitDraft = sampleMerchantDraft()
  explicitDraft.startingLayers[0].caption = { required: false, maxLength: 18, fonts: ['Oswald'] }
  const explicitVariant = reviewedVariant({ draft: explicitDraft })
  assert.deepEqual(requiredBundledFontFamilies(explicitVariant), ['Inter', 'Oswald'])

  const mark = sampleMarkAsset()
  const font = sampleFontAsset()
  const exactReserved = expectedBundledFontAsset('Inter', 'latin')
  const deduped = await prepareVariantReview(
    reviewRequestBody({ variant: defaultVariant, assets: [mark, font, exactReserved] }),
    { fonts: bundle.fonts, fontBundle: bundle },
  )
  const expectedDeduped = expectedEffectiveAssets(defaultVariant, [mark, font, exactReserved])
  assert.deepEqual(
    deduped.assets.map((asset) => asset.name),
    expectedDeduped.map((asset) => asset.name),
  )
  assert.equal(deduped.assets.filter((asset) => asset.name === exactReserved.name).length, 1)
  assert.deepEqual(deduped.manifest, expectedEffectiveManifest(defaultVariant, [mark, font, exactReserved]))

  const reservedCases: Array<{ label: string; asset: TestAsset; path: string; message: RegExp }> = [
    {
      label: 'unknown reserved name',
      asset: testAsset('fonts/bundled/unknown/latin.woff', 'font/woff', Buffer.from('unknown')),
      path: 'assets.0.name',
      message: /reserved for required server-resolved bundled font assets/i,
    },
    {
      label: 'unselected exact reserved name',
      asset: expectedBundledFontAsset('Caveat', 'latin'),
      path: 'assets.0.name',
      message: /reserved for required server-resolved bundled font assets/i,
    },
    {
      label: 'conflicting reserved bytes',
      asset: testAsset(
        'fonts/bundled/inter/latin.woff',
        'font/woff',
        Buffer.from('not the bundled font bytes'),
      ),
      path: 'assets.0',
      message: /conflicts with the server-resolved bundled font bytes or mediaType/i,
    },
    {
      label: 'conflicting reserved mediaType',
      asset: testAsset(
        'fonts/bundled/inter/latin.woff',
        'font/ttf',
        expectedBundledFontAsset('Inter', 'latin').bytes,
      ),
      path: 'assets.0',
      message: /conflicts with the server-resolved bundled font bytes or mediaType/i,
    },
  ]
  for (const testCase of reservedCases) {
    for (const prepare of [prepareVariantReview, prepareVariantPublication]) {
      const error = await expectPublicationError(
        prepare(reviewRequestBody({ variant: defaultVariant, assets: [testCase.asset] }), {
          fonts: bundle.fonts,
          fontBundle: bundle,
          scope: { shopId: SHOP_A, variantId: VARIANT_ID },
        }),
        400,
        'invalid_request',
      )
      assert.ok(
        requestIssues(error).some(
          (issue) => issue.path === testCase.path && testCase.message.test(issue.message),
        ),
        testCase.label,
      )
    }
  }

  await withService(
    async ({ url }) => {
      for (const testCase of reservedCases) {
        const body = reviewRequestBody({ variant: defaultVariant, assets: [testCase.asset] })
        const response = await sendHttp(url, `/shops/${SHOP_A}/variants/${VARIANT_ID}/reviews`, {
          method: 'POST',
          headers: authHeaders(TOKEN_A),
          body: JSON.stringify(body),
        })
        assertJsonResponse(response, 400)
        const payload = response.body as {
          error: string
          issues: { path: string; message: string }[]
        }
        assert.equal(payload.error, 'invalid_request')
        assert.ok(
          payload.issues.some(
            (issue) => issue.path === testCase.path && testCase.message.test(issue.message),
          ),
          testCase.label,
        )
      }
    },
    { fonts: bundle.fonts, fontBundle: bundle },
  )
})

test('R1-03 large canonical base64 validates without stack overflow and stores valid data', async () => {
  const base64 = 'AAAA'.repeat(1_250_000)
  assert.equal(base64.length, 5_000_000)
  assert.equal(Buffer.from(base64, 'base64').toString('base64'), base64)
  const decoded = Buffer.from(base64, 'base64')
  const largeAsset = testAsset('large.bin', 'application/octet-stream', decoded)
  const expectedSha = largeAsset.sha256
  assert.equal(decoded.length, 3_750_000)

  const noFontDraft = sampleMerchantDraft()
  noFontDraft.startingLayers = []
  const variant = reviewedVariant({ draft: noFontDraft })
  const prepared = await prepareVariantReview({
    variant,
    assets: [{ name: 'large.bin', mediaType: 'application/octet-stream', contentBase64: base64 }],
  })
  assert.equal(prepared.assets.length, 1)
  assert.equal(prepared.assets[0].name, 'large.bin')
  assert.equal(prepared.assets[0].byteLength, 3_750_000)
  assert.equal(prepared.assets[0].bytes.length, 3_750_000)
  assert.equal(prepared.assets[0].sha256, expectedSha)
  assert.ok(prepared.assets[0].bytes.equals(decoded))
  assert.deepEqual(prepared.manifest, { 'large.bin': expectedSha })
  assert.equal(prepared.assetsSha256, assetsDigest({ 'large.bin': expectedSha }))

  const bodyFor = (contentBase64: string) =>
    JSON.stringify({
      variant,
      assets: [{ name: 'large.bin', mediaType: 'application/octet-stream', contentBase64 }],
    })
  await withService(async ({ url }) => {
    const accepted = await sendHttp(url, `/shops/${SHOP_A}/variants/${VARIANT_ID}/reviews`, {
      method: 'POST',
      headers: authHeaders(TOKEN_A),
      body: bodyFor(base64),
    })
    assertJsonError(accepted, 503, { error: 'service_unavailable' })

    const invalidCases: Array<[string, string]> = [
      ['invalid length', base64.slice(0, -1)],
      ['invalid characters', `${base64.slice(0, -1)}_`],
      ['invalid padding', `${'AAAA'.repeat(1_249_999)}AAB=`],
    ]
    for (const [label, invalid] of invalidCases) {
      assert.equal(invalid.length, label === 'invalid length' ? 4_999_999 : 5_000_000, label)
      const response = await sendHttp(url, `/shops/${SHOP_A}/variants/${VARIANT_ID}/reviews`, {
        method: 'POST',
        headers: authHeaders(TOKEN_A),
        body: bodyFor(invalid),
      })
      assertJsonResponse(response, 400)
      const payload = response.body as { error: string; issues: { path: string }[] }
      assert.equal(payload.error, 'invalid_request', label)
      assert.ok(
        payload.issues.some((issue) => issue.path === 'assets.0.contentBase64'),
        label,
      )
    }
  })
})

test('R1-04 Unicode/NUL rules reject invalid persisted text and accept valid emoji', async () => {
  const fonts = (await bundledFonts()) as Fonts
  const valid = reviewedVariant()
  const invalidVariants: Array<{ label: string; variant: unknown; message: RegExp }> = []

  const withDisplayName = (name: string) => {
    const variant = structuredClone(valid)
    variant.preset.variant.name = name
    return variant
  }
  const withProvenanceKey = (key: string) => {
    const variant = structuredClone(valid)
    variant.preset.provenance = {
      ...variant.preset.provenance,
      [key]: { basis: 'user-chosen', note: 'provenance key test' },
    }
    return variant
  }
  invalidVariants.push(
    {
      label: 'display name NUL',
      variant: withDisplayName('Bad\u0000Name'),
      message: /NUL|ill-formed UTF-16/i,
    },
    {
      label: 'display name lone high surrogate',
      variant: withDisplayName('Bad\ud800Name'),
      message: /NUL|ill-formed UTF-16/i,
    },
    {
      label: 'display name lone low surrogate',
      variant: withDisplayName('Bad\udc00Name'),
      message: /NUL|ill-formed UTF-16/i,
    },
    {
      label: 'face name NUL',
      variant: (() => {
        const variant = structuredClone(valid)
        variant.preset.face.name = 'Face \u0000'
        return variant
      })(),
      message: /NUL|ill-formed UTF-16/i,
    },
    {
      label: 'provenance note surrogate',
      variant: (() => {
        const variant = structuredClone(valid)
        variant.preset.provenance.boltCircleDiameter.note = 'Measured \ud800 mm'
        return variant
      })(),
      message: /NUL|ill-formed UTF-16/i,
    },
    {
      label: 'provenance key NUL',
      variant: withProvenanceKey('bad\u0000key'),
      message: /NUL|ill-formed UTF-16/i,
    },
    {
      label: 'provenance key surrogate',
      variant: withProvenanceKey('bad\ud800key'),
      message: /NUL|ill-formed UTF-16/i,
    },
  )
  for (const testCase of invalidVariants) {
    for (const prepare of [prepareVariantReview, prepareVariantPublication]) {
      const error = await expectPublicationError(
        prepare(reviewRequestBody({ variant: testCase.variant }), { fonts }),
        400,
        'invalid_variant',
      )
      assert.match(String(error.responseBody.message), testCase.message, testCase.label)
      assert.equal(String(error.responseBody.message).includes('\u0000'), false, testCase.label)
    }
  }

  const badTextValues: Array<[string, string]> = [
    ['NUL', 'bad\u0000value'],
    ['lone high surrogate', 'bad\ud800value'],
    ['lone low surrogate', 'bad\udc00value'],
  ]
  for (const [label, bad] of badTextValues) {
    for (const prepare of [prepareVariantReview, prepareVariantPublication]) {
      const noteError = await expectPublicationError(
        prepare(reviewRequestBody({ variant: valid, note: bad }), { fonts }),
        400,
        'invalid_request',
      )
      assert.ok(
        requestIssues(noteError).some((issue) => issue.path === 'note'),
        `note ${label}`,
      )

      const nameError = await expectPublicationError(
        prepare(
          reviewRequestBody({
            variant: valid,
            assets: [testAsset(bad, 'text/plain', Buffer.alloc(0))],
          }),
          { fonts },
        ),
        400,
        'invalid_request',
      )
      assert.ok(
        requestIssues(nameError).some((issue) => issue.path === 'assets.0.name'),
        `asset name ${label}`,
      )

      const mediaTypeError = await expectPublicationError(
        prepare(
          reviewRequestBody({
            variant: valid,
            assets: [testAsset('asset.txt', bad, Buffer.alloc(0))],
          }),
          { fonts },
        ),
        400,
        'invalid_request',
      )
      assert.ok(
        requestIssues(mediaTypeError).some((issue) => issue.path === 'assets.0.mediaType'),
        `asset mediaType ${label}`,
      )

      const scopeError = await expectPublicationError(
        prepare(reviewRequestBody({ variant: valid, shopId: bad, variantId: bad }), {
          fonts,
          scope: { shopId: SHOP_A, variantId: VARIANT_ID },
        }),
        400,
        'invalid_request',
      )
      assert.ok(
        requestIssues(scopeError).some((issue) => issue.path === 'shopId'),
        `shopId ${label}`,
      )
      assert.ok(
        requestIssues(scopeError).some((issue) => issue.path === 'variantId'),
        `variantId ${label}`,
      )
    }
  }

  for (const badActor of ['actor\u0000', 'actor\ud800', 'actor\udc00']) {
    assert.throws(
      () =>
        parseMerchantAuth(
          JSON.stringify({
            [hashMerchantToken('token')]: { shopId: SHOP_A, actor: badActor },
          }),
        ),
      /MERCHANT_AUTH_JSON shopId and actor must be non-empty strings/,
    )
  }

  await withService(async ({ url }) => {
    for (const testCase of invalidVariants.slice(0, 3).concat(invalidVariants[5])) {
      const response = await sendHttp(url, `/shops/${SHOP_A}/variants/${VARIANT_ID}/reviews`, {
        method: 'POST',
        headers: authHeaders(TOKEN_A),
        body: JSON.stringify(reviewRequestBody({ variant: testCase.variant })),
      })
      assertJsonResponse(response, 400)
      const payload = response.body as { error: string; message: string }
      assert.equal(payload.error, 'invalid_variant', testCase.label)
      assert.match(payload.message, testCase.message, testCase.label)
    }
    const invalidNote = await sendHttp(url, `/shops/${SHOP_A}/variants/${VARIANT_ID}/reviews`, {
      method: 'POST',
      headers: authHeaders(TOKEN_A),
      body: JSON.stringify(reviewRequestBody({ variant: valid, note: 'bad\u0000note' })),
    })
    assertJsonResponse(invalidNote, 400)
    const noteBody = invalidNote.body as { error: string; issues: { path: string }[] }
    assert.equal(noteBody.error, 'invalid_request')
    assert.ok(noteBody.issues.some((issue) => issue.path === 'note'))

    const invalidAsset = await sendHttp(url, `/shops/${SHOP_A}/variants/${VARIANT_ID}/publications`, {
      method: 'POST',
      headers: authHeaders(TOKEN_A),
      body: JSON.stringify(
        reviewRequestBody({
          variant: valid,
          assets: [testAsset('bad\ud800name', 'text/plain', Buffer.alloc(0))],
        }),
      ),
    })
    assertJsonResponse(invalidAsset, 400)
    assert.equal((invalidAsset.body as { error: string }).error, 'invalid_request')

    const invalidPublicationVariant = await sendHttp(
      url,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/publications`,
      {
        method: 'POST',
        headers: authHeaders(TOKEN_A),
        body: JSON.stringify(reviewRequestBody({ variant: withDisplayName('Bad\u0000Name'), assets: [] })),
      },
    )
    assertJsonResponse(invalidPublicationVariant, 400)
    assert.equal((invalidPublicationVariant.body as { error: string }).error, 'invalid_variant')
  })

  const emojiDraft = sampleMerchantDraft()
  emojiDraft.variant.name = 'PASS QUEST 56T 😀'
  emojiDraft.face.name = 'Pictured face 😀'
  emojiDraft.provenance.boltCircleDiameter.note = 'Nominal 110 mm 😀'
  const emojiVariant = reviewedVariant({ draft: emojiDraft })
  const emojiAsset = testAsset(
    'artwork/é😀.svg',
    'image/svg+xml',
    Buffer.from('<svg><path d="M0 0h4v2H0z"/></svg>'),
  )
  const prepared = await prepareVariantReview(
    reviewRequestBody({ variant: emojiVariant, assets: [emojiAsset], note: 'Checked 😀' }),
    { fonts },
  )
  const effectiveEmojiAssets = expectedEffectiveAssets(emojiVariant, [emojiAsset])
  assert.deepEqual(
    prepared.assets.map((asset) => asset.name),
    effectiveEmojiAssets.map((asset) => asset.name),
  )
  assert.equal(prepared.assets[0].name, 'artwork/é😀.svg')
  assert.equal(prepared.note, 'Checked 😀')
  assert.equal(prepared.content.preset.variant.name, 'PASS QUEST 56T 😀')
  assert.equal(prepared.content.preset.face.name, 'Pictured face 😀')
})

test('R1-05 ensureAssets deduplicates and orders digests without changing response order', async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const fakeClient = {
    query: async (sql: string, params: unknown[]) => {
      queries.push({ sql: sql.replace(/\s+/g, ' ').trim(), params })
      return { rows: [], rowCount: 1 }
    },
  } as unknown as PoolClient
  const assetZ = testAsset('assets/z.txt', 'text/plain', Buffer.from('zzz bytes'))
  const assetA = testAsset('assets/a.txt', 'text/plain', Buffer.from('aaa bytes'))
  const duplicateDigest = testAsset('assets/a-copy.txt', 'text/plain', assetA.bytes)
  await ensureAssets(fakeClient, SHOP_A, [
    preparedAssetFor(assetZ),
    preparedAssetFor(assetA),
    preparedAssetFor(duplicateDigest),
  ])
  const expectedOrder = [assetZ, assetA].sort((left, right) =>
    left.sha256 < right.sha256 ? -1 : left.sha256 > right.sha256 ? 1 : 0,
  )
  assert.equal(queries.length, 2)
  assert.deepEqual(
    queries.map((query) => query.params[1]),
    expectedOrder.map((asset) => asset.sha256),
  )
  for (const query of queries) {
    assert.match(query.sql, /INSERT INTO assets/)
    assert.equal(query.params[0], SHOP_A)
  }
  assert.ok(queries.some((query) => query.params[1] === assetA.sha256))
  assert.ok(queries.some((query) => query.params[1] === assetZ.sha256))
  queries.length = 0
  await ensureAssets(fakeClient, SHOP_A, [])
  assert.equal(queries.length, 0)

  const noFontDraft = sampleMerchantDraft()
  noFontDraft.startingLayers = []
  const variant = reviewedVariant({ draft: noFontDraft })
  const prepared = await prepareVariantReview(
    reviewRequestBody({ variant, assets: [duplicateDigest, assetA, assetZ] }),
    { fonts: await bundledFonts() },
  )
  assert.deepEqual(
    prepared.assets.map((asset) => asset.name),
    [duplicateDigest.name, assetA.name, assetZ.name],
  )
  assert.equal(prepared.assets[0].sha256, prepared.assets[1].sha256)
  assert.deepEqual(prepared.manifest, {
    [assetA.name]: assetA.sha256,
    [assetZ.name]: assetZ.sha256,
    [duplicateDigest.name]: duplicateDigest.sha256,
  })
})

test('R1-06 identifiers reject dot-only and malformed values in auth, bodies, variants and raw paths', async () => {
  assert.equal(maximumIdentifierLength, 200)
  assert.ok(isUrlSafeIdentifier('workshop-a'))
  assert.ok(isUrlSafeIdentifier('ring-56t'))
  assert.ok(isUrlSafeIdentifier('A.B_C~9'))
  assert.ok(isUrlSafeIdentifier('.hidden'))
  assert.ok(isUrlSafeIdentifier('a'.repeat(maximumIdentifierLength)))
  assert.equal(isUrlSafeIdentifier('a'.repeat(maximumIdentifierLength + 1)), false)
  for (const invalid of [
    '.',
    '..',
    '...',
    '....',
    '',
    ' ',
    'bad id',
    'bad/id',
    'bad%20id',
    'bad?id',
    'bad#id',
    'bad\u0000id',
    'bad\ud800id',
    'é',
    '😀',
  ]) {
    assert.equal(isUrlSafeIdentifier(invalid), false, JSON.stringify(invalid))
  }
  assert.equal(isWellFormedPersistedText('😀 valid'), true)
  assert.equal(isWellFormedPersistedText('bad\u0000'), false)
  assert.equal(isWellFormedPersistedText('bad\ud800'), false)
  assert.equal(isWellFormedPersistedText('bad\udc00'), false)
  assert.equal(findInvalidPersistedText({ ok: ['😀'], 'bad\ud800': 1 }), '<root>.<key>')

  const validAuth = parseMerchantAuth(
    JSON.stringify({
      [hashMerchantToken('token-a')]: { shopId: 'workshop-a', actor: 'mia😀' },
    }),
  )
  assert.deepEqual(validAuth.get(hashMerchantToken('token-a')), {
    shopId: 'workshop-a',
    actor: 'mia😀',
  })
  for (const invalidShopId of [
    '.',
    '..',
    '...',
    'bad shop',
    'bad/shop',
    'bad%2Fshop',
    'é',
    '😀',
    '\u0000',
    '\ud800',
    'a'.repeat(201),
  ]) {
    assert.throws(
      () =>
        parseMerchantAuth(
          JSON.stringify({
            [hashMerchantToken(secretToken)]: { shopId: invalidShopId, actor: 'mia' },
          }),
        ),
      (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.match(error.message, /MERCHANT_AUTH_JSON/)
        assert.equal(error.message.includes(secretToken), false)
        return true
      },
      JSON.stringify(invalidShopId),
    )
  }

  const fonts = (await bundledFonts()) as Fonts
  const valid = reviewedVariant()
  const boothPreparers = [prepareVariantReview, prepareVariantPublication]
  for (const invalidId of ['.', '..', 'bad/id', 'bad id', 'bad%20id', 'é', '\u0000', '\ud800']) {
    for (const prepare of boothPreparers) {
      const bodyError = await expectPublicationError(
        prepare(reviewRequestBody({ variant: valid, shopId: invalidId, variantId: invalidId }), {
          fonts,
          scope: { shopId: SHOP_A, variantId: VARIANT_ID },
        }),
        400,
        'invalid_request',
      )
      assert.ok(requestIssues(bodyError).some((issue) => issue.path === 'shopId'))
      assert.ok(requestIssues(bodyError).some((issue) => issue.path === 'variantId'))

      const draft = sampleMerchantDraft({ variantId: invalidId })
      const identityVariant = reviewedVariant({ draft })
      const identityError = await expectPublicationError(
        prepare(reviewRequestBody({ variant: identityVariant, assets: [] }), { fonts }),
        400,
        'invalid_variant',
      )
      assert.match(
        String(identityError.responseBody.message),
        /URL-safe identifier|NUL character or ill-formed UTF-16/i,
      )
    }
  }
  for (const prepare of boothPreparers) {
    const mismatch = await expectPublicationError(
      prepare(reviewRequestBody({ variant: valid, shopId: SHOP_B, variantId: OTHER_VARIANT_ID }), {
        fonts,
        scope: { shopId: SHOP_A, variantId: VARIANT_ID },
      }),
      403,
      'forbidden',
    )
    assert.deepEqual(mismatch.responseBody, { error: 'forbidden' })
  }

  const emptyIdentity = reviewedVariant({ draft: sampleMerchantDraft({ variantId: '' }) })
  const emptyIdentityError = await expectPublicationError(
    prepareVariantReview(reviewRequestBody({ variant: emptyIdentity }), {
      fonts,
      scope: { shopId: SHOP_A, variantId: VARIANT_ID },
    }),
    422,
    'publication_ineligible',
  )
  assert.ok(
    (emptyIdentityError.responseBody.blockers as { code: string }[]).some(
      (issue) => issue.code === 'variant-identity',
    ),
  )

  const routeCases = [
    { suffix: 'reviews', method: 'POST', headers: authHeaders(TOKEN_A) },
    { suffix: 'publications', method: 'POST', headers: authHeaders(TOKEN_A) },
    {
      suffix: `revisions/11111111-2222-4333-8444-555555555555`,
      method: 'GET',
      headers: { authorization: `Bearer ${TOKEN_A}` },
    },
    { suffix: 'shopper-sessions', method: 'POST', headers: {} },
    {
      suffix: 'shopper-sessions/11111111-2222-4333-8444-555555555555',
      method: 'GET',
      headers: {},
    },
  ]
  const invalidSegments = [
    '.',
    '..',
    '%2E',
    '%2E%2E',
    '%2e%2e%2e',
    'bad%00id',
    'bad%01id',
    'bad%7Fid',
    'bad%25id',
    'bad%2Fid',
    'bad%252Fid',
    'bad%20id',
    'bad%E2%82%AC',
  ]
  await withService(async ({ url }) => {
    for (const route of routeCases) {
      for (const segment of invalidSegments) {
        const shopPath = `/shops/${segment}/variants/${VARIANT_ID}/${route.suffix}`
        const shopResponse = await rawHttpRequest(url, shopPath, {
          method: route.method,
          headers: route.headers,
        })
        assertJsonError(shopResponse, 400, { error: 'bad_request' })

        const variantPath = `/shops/${SHOP_A}/variants/${segment}/${route.suffix}`
        const variantResponse = await rawHttpRequest(url, variantPath, {
          method: route.method,
          headers: route.headers,
        })
        assertJsonError(variantResponse, 400, { error: 'bad_request' })
      }
    }

    const rawDotPath = await rawHttpRequest(url, `/shops/${SHOP_A}/variants/${VARIANT_ID}/../reviews`, {
      method: 'POST',
      headers: authHeaders(TOKEN_A),
    })
    assertJsonError(rawDotPath, 404, { error: 'not_found' })
  })
})

test('R1-07 credential-safe logging keeps stable summaries and authored messages', async (t) => {
  const secret = `${secretToken}_error_text`
  const authored = authoredError('DATABASE_URL is required for the service.')
  assert.equal(errorLogSummary(authored), 'DATABASE_URL is required for the service.')
  assert.equal(errorLogSummary(new Error(`password=${secret} postgres://user:${secret}@db/app`)), 'Error')
  const coded = Object.assign(new Error(`connect failed ${secret}`), {
    name: 'DatabaseError',
    code: 'ECONNREFUSED',
  })
  assert.equal(errorLogSummary(coded), 'DatabaseError (code=ECONNREFUSED)')
  assert.equal(errorLogSummaryWithCause(coded), 'DatabaseError (code=ECONNREFUSED)')
  const withCause = Object.assign(new Error(`outer ${secret}`), {
    cause: Object.assign(new Error(`inner ${secret}`), { code: 'ECONNRESET' }),
  })
  assert.equal(errorLogSummaryWithCause(withCause), 'Error; cause=Error (code=ECONNRESET)')
  const unsafeName = Object.assign(new Error(secret), {
    name: `Bad ${secret}`,
    code: `bad code ${secret}`,
  })
  assert.equal(errorLogSummary(unsafeName), 'Error')
  assert.equal(errorLogSummary(`raw string ${secret}`), 'non-error thrown (string)')
  for (const summary of [
    errorLogSummary(coded),
    errorLogSummaryWithCause(withCause),
    errorLogSummary(unsafeName),
    errorLogSummary(`raw string ${secret}`),
  ]) {
    assert.equal(summary.includes(secret), false)
  }

  let configSummary = ''
  try {
    loadConfig({ DATABASE_URL: `mysql://user:${secret}@db.example/app` })
  } catch (error) {
    configSummary = errorLogSummary(error)
  }
  assert.equal(configSummary, 'DATABASE_URL must be a PostgreSQL connection URL with a host.')
  assert.equal(configSummary.includes(secret), false)
  let authSummary = ''
  try {
    parseMerchantAuth(`not-json-${secret}`)
  } catch (error) {
    authSummary = errorLogSummary(error)
  }
  assert.equal(authSummary, 'MERCHANT_AUTH_JSON must be valid JSON.')
  assert.equal(authSummary.includes(secret), false)

  await withService(
    async ({ url, errors }) => {
      const ready = await sendHttp(url, '/readyz')
      assertJsonError(ready, 503, { status: 'not_ready', database: 'unavailable' })
      assert.equal(ready.text.includes(secret), false)
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Readiness check failed: DatabaseError (code=ECONNREFUSED)')
      assert.equal(errors[0].includes(secret), false)
    },
    {
      checkDatabase: async () => {
        throw coded
      },
    },
  )

  const failingPool = {
    query: async () => {
      throw withCause
    },
  } as unknown as Pool
  await withService(
    async ({ url, errors }) => {
      const response = await sendHttp(
        url,
        `/shops/${SHOP_A}/variants/${VARIANT_ID}/shopper-sessions/11111111-2222-4333-8444-555555555555`,
        { method: 'GET' },
      )
      assertJsonError(response, 500, { error: 'internal_error' })
      assert.equal(response.text.includes(secret), false)
      assert.equal(errors.length, 1)
      assert.equal(errors[0], 'Request failed: Error')
      assert.equal(errors[0].includes(secret), false)
    },
    { pool: failingPool },
  )

  const consoleError = t.mock.method(console, 'error', () => {})
  const service = await startService({
    databaseUrl: `postgres://user:${secret}@127.0.0.1:1/db`,
    host: '127.0.0.1',
    port: 0,
  })
  try {
    const poolError = Object.assign(new Error(`pool ${secret}`), {
      name: 'DatabaseError',
      code: 'ECONNRESET',
    })
    service.pool.emit('error', poolError)
    const calls = consoleError.mock.calls.map((call) => String(call.arguments[0]))
    assert.ok(
      calls.some((line) => line === 'PostgreSQL pool error: DatabaseError (code=ECONNRESET)'),
      JSON.stringify(calls),
    )
    assert.equal(calls.join('\n').includes(secret), false)
  } finally {
    await service.close()
  }

  const cwd = fileURLToPath(new URL('../../', import.meta.url))
  const childEnvironment = { ...process.env }
  delete childEnvironment.TEST_DATABASE_URL
  childEnvironment.DATABASE_URL = `postgres://user:${secret}@127.0.0.1:1/db`
  const migrate = spawnSync(process.execPath, ['--experimental-strip-types', 'server/migrate.ts'], {
    cwd,
    env: childEnvironment,
    encoding: 'utf8',
    timeout: 20_000,
  })
  assert.notEqual(migrate.status, 0)
  const migrateOutput = `${migrate.stdout}\n${migrate.stderr}`
  assert.match(migrateOutput, /Error \(code=ECONNREFUSED\)/)
  assert.equal(migrateOutput.includes(secret), false)

  const occupied = createNetServer()
  const port = await new Promise<number>((resolve, reject) => {
    occupied.once('error', reject)
    occupied.listen(0, '127.0.0.1', () => {
      const address = occupied.address()
      if (!address || typeof address === 'string') {
        reject(new Error('Expected an occupied TCP port.'))
        return
      }
      resolve(address.port)
    })
  })
  try {
    const serviceEnvironment = {
      ...childEnvironment,
      HOST: '127.0.0.1',
      PORT: String(port),
    }
    const serviceRun = spawnSync(process.execPath, ['--experimental-strip-types', 'server/main.ts'], {
      cwd,
      env: serviceEnvironment,
      encoding: 'utf8',
      timeout: 20_000,
    })
    assert.notEqual(serviceRun.status, 0)
    const serviceOutput = `${serviceRun.stdout}\n${serviceRun.stderr}`
    assert.match(serviceOutput, /Service failed: Error \(code=EADDRINUSE\)/)
    assert.equal(serviceOutput.includes(secret), false)
  } finally {
    await new Promise<void>((resolve) => occupied.close(() => resolve()))
  }
})
