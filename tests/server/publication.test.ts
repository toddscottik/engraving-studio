import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  assetsDigest as publicationAssetsDigest,
  canonicalJson as publicationCanonicalJson,
  contentDigest as publicationContentDigest,
  maxRequestBodyBytes,
  prepareVariantReview,
  PublicationRequestError,
  sha256Hex as publicationSha256Hex,
  variantContent,
  variantContentDigest,
} from '../../server/publication.ts'
import { loadBundledFonts } from '../../server/fonts.ts'
import { fontNames, type Fonts } from '../../src/geometry/geometry.ts'
import type { MerchantVariant } from '../../src/merchant/variant.ts'
import {
  EMPTY_BYTES_SHA256,
  EMPTY_MANIFEST_SHA256,
  OTHER_VARIANT_ID,
  SHOP_A,
  SHOP_B,
  VARIANT_ID,
  assetPayload,
  expectedVariantContent,
  reviewRequestBody,
  reviewedVariant,
  sampleFontAsset,
  sampleMarkAsset,
  sampleMerchantDraft,
  testAsset,
  unreviewedVariant,
} from './review-fixtures.ts'
import * as contract from './helpers.ts'
import {
  expectedBundledAssetsForVariant,
  expectedEffectiveAssets,
  expectedEffectiveManifest,
} from './font-fixtures.ts'

type Issues = { path: string; message: string }[]
type Blocker = { code: string; message: string; layerId?: string }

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

function requestIssues(error: PublicationRequestError): Issues {
  return error.responseBody.issues as Issues
}

function requestBlockers(error: PublicationRequestError): Blocker[] {
  return error.responseBody.blockers as Blocker[]
}

function requestAdvisories(error: PublicationRequestError): Blocker[] {
  return error.responseBody.advisories as Blocker[]
}

function expectIssuePath(error: PublicationRequestError, path: string): void {
  assert.ok(
    requestIssues(error).some((issue) => issue.path === path && issue.message.length > 0),
    `Expected an issue at ${path}, got ${JSON.stringify(requestIssues(error))}`,
  )
}

test('canonical JSON and SHA-256 helpers match the documented contract', () => {
  assert.equal(maxRequestBodyBytes, 16 * 1024 * 1024)
  assert.equal(maxRequestBodyBytes, 16777216)
  assert.equal(
    publicationSha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  )
  assert.equal(publicationSha256Hex('abc'), contract.sha256Hex('abc'))
  const bytes = Uint8Array.from([0, 1, 255, 10])
  assert.equal(publicationSha256Hex(bytes), contract.sha256Hex(bytes))

  const samples: unknown[] = [
    { b: 1, a: [true, null, 'x'], c: undefined },
    [{ z: 1, a: 2 }, undefined, { k: 'v\n"q"', empty: '' }],
    { é: 1, A: 2, a: 3 },
    [],
    {},
  ]
  for (const sample of samples) {
    assert.equal(publicationCanonicalJson(sample), contract.canonicalJson(sample))
  }
  assert.equal(
    publicationCanonicalJson({ b: 1, a: [true, null, 'x'], c: undefined }),
    '{"a":[true,null,"x"],"b":1}',
  )
  assert.equal(
    publicationCanonicalJson([{ z: 1, a: 2 }, undefined, { k: 'v\n"q"' }]),
    '[{"a":2,"z":1},null,{"k":"v\\n\\"q\\""}]',
  )

  assert.equal(EMPTY_MANIFEST_SHA256, contract.sha256Hex('{}'))
  assert.equal(publicationAssetsDigest({}), EMPTY_MANIFEST_SHA256)
  assert.equal(publicationContentDigest({ units: 'mm' }), contract.contentDigest({ units: 'mm' }))

  const font = sampleFontAsset()
  const mark = sampleMarkAsset()
  const manifest = { [font.name]: font.sha256, [mark.name]: mark.sha256 }
  const explicitManifest = `{"artwork/mark.svg":"${mark.sha256}","fonts/Inter.ttf":"${font.sha256}"}`
  assert.equal(publicationCanonicalJson(manifest), explicitManifest)
  assert.equal(publicationAssetsDigest(manifest), contract.sha256Hex(explicitManifest))
  assert.equal(publicationAssetsDigest(manifest), contract.assetsDigest(manifest))

  const reviewed = reviewedVariant({ reviewNote: 'Client metadata is not content' })
  const unreviewed = unreviewedVariant()
  const expected = expectedVariantContent()
  assert.deepEqual(reviewed.preset, sampleMerchantDraft())
  assert.deepEqual(variantContent(reviewed), expected)
  assert.deepEqual(variantContent(unreviewed), expected)
  assert.equal(variantContentDigest(reviewed), contract.contentDigest(expected))
  assert.equal(variantContentDigest(reviewed), publicationContentDigest(expected))
  const black = reviewedVariant({ finishId: 'black' })
  assert.equal(
    variantContentDigest(black),
    contract.contentDigest(expectedVariantContent({ finishId: 'black' })),
  )
  assert.notEqual(variantContentDigest(black), variantContentDigest(reviewed))
})

test('bundled fonts load every editor family and prepare a reviewed chainring variant', async () => {
  const fonts = await loadBundledFonts()
  assert.deepEqual(Object.keys(fonts).sort(), [...fontNames].sort())
  for (const name of fontNames) {
    assert.ok(fonts[name] && fonts[name].length > 0, `Missing bundled font ${name}`)
  }

  const variant = reviewedVariant({ reviewNote: 'Local note that is not the request note' })
  const font = sampleFontAsset()
  const mark = sampleMarkAsset()
  const body = reviewRequestBody({
    variant,
    shopId: SHOP_A,
    variantId: VARIANT_ID,
    assets: [mark, font],
    note: '  Checked against the reference photo  ',
  })
  // No fonts option exercises the default bundled font loader on the server.
  const prepared = await prepareVariantReview(body, {
    scope: { shopId: SHOP_A, variantId: VARIANT_ID },
  })
  const expectedAssets = expectedEffectiveAssets(variant, [mark, font])
  const expectedManifest = expectedEffectiveManifest(variant, [mark, font])
  assert.deepEqual(prepared.variant, variant)
  assert.deepEqual(prepared.content, expectedVariantContent())
  assert.equal(prepared.contentSha256, contract.contentDigest(expectedVariantContent()))
  assert.equal(prepared.assets.length, 8)
  assert.deepEqual(
    prepared.assets.map((asset) => ({
      name: asset.name,
      mediaType: asset.mediaType,
      byteLength: asset.byteLength,
      sha256: asset.sha256,
      bytes: asset.bytes.toString('hex'),
    })),
    expectedAssets.map((asset) => ({
      name: asset.name,
      mediaType: asset.mediaType,
      byteLength: asset.byteLength,
      sha256: asset.sha256,
      bytes: asset.bytes.toString('hex'),
    })),
  )
  assert.deepEqual(prepared.assets.map((asset) => asset.name).slice(0, 2), [mark.name, font.name])
  assert.deepEqual(Object.keys(prepared.manifest), Object.keys(expectedManifest))
  assert.equal(prepared.manifest[mark.name], mark.sha256)
  assert.equal(prepared.manifest[font.name], font.sha256)
  assert.deepEqual(prepared.manifest, expectedManifest)
  assert.equal(prepared.assetsSha256, contract.assetsDigest(expectedManifest))
  assert.equal(prepared.note, 'Checked against the reference photo')

  const omitted = await prepareVariantReview(reviewRequestBody({ variant }), { fonts })
  const bundledAssets = expectedBundledAssetsForVariant(variant)
  assert.equal(bundledAssets.length, 6)
  assert.deepEqual(
    omitted.assets.map((asset) => [asset.name, asset.sha256, asset.mediaType]),
    bundledAssets.map((asset) => [asset.name, asset.sha256, asset.mediaType]),
  )
  assert.deepEqual(Object.keys(omitted.manifest), Object.keys(expectedEffectiveManifest(variant, [])))
  assert.equal(omitted.assetsSha256, contract.assetsDigest(expectedEffectiveManifest(variant, [])))
  assert.equal(omitted.note, undefined)
  assert.equal(Object.hasOwn(omitted, 'note'), false)

  const noFontDraft = sampleMerchantDraft()
  noFontDraft.startingLayers = []
  const noFontVariant = reviewedVariant({ draft: noFontDraft })
  const empty = await prepareVariantReview(reviewRequestBody({ variant: noFontVariant }), { fonts })
  assert.deepEqual(empty.assets, [])
  assert.deepEqual(empty.manifest, {})
  assert.equal(empty.assetsSha256, EMPTY_MANIFEST_SHA256)
  assert.equal(empty.note, undefined)
  assert.equal(Object.hasOwn(empty, 'note'), false)

  const emptyAsset = testAsset('empty.bin', 'application/octet-stream', Buffer.alloc(0))
  const preparedEmpty = await prepareVariantReview(
    reviewRequestBody({ variant, assets: [emptyAsset], note: '   ' }),
    { fonts },
  )
  assert.equal(preparedEmpty.assets[0].byteLength, 0)
  assert.equal(preparedEmpty.assets[0].sha256, EMPTY_BYTES_SHA256)
  assert.equal(preparedEmpty.note, undefined)
  assert.equal(Object.hasOwn(preparedEmpty, 'note'), false)
  assert.deepEqual(
    Object.keys(preparedEmpty.manifest),
    Object.keys(expectedEffectiveManifest(variant, [emptyAsset])),
  )

  const duplicateName = testAsset('copy/Inter.ttf', 'font/ttf', font.bytes)
  const shared = await prepareVariantReview(
    reviewRequestBody({ variant, assets: [font, duplicateName], note: 'x'.repeat(1000) }),
    { fonts },
  )
  assert.equal(shared.assets.length, 8)
  assert.deepEqual(
    shared.assets.map((asset) => asset.name),
    expectedEffectiveAssets(variant, [font, duplicateName]).map((asset) => asset.name),
  )
  assert.equal(shared.assets[0].sha256, shared.assets[1].sha256)
  assert.equal(shared.manifest['copy/Inter.ttf'], font.sha256)
  assert.equal(shared.manifest['fonts/Inter.ttf'], font.sha256)
  assert.deepEqual(
    Object.keys(shared.manifest),
    Object.keys(expectedEffectiveManifest(variant, [font, duplicateName])),
  )
  assert.equal(shared.note, 'x'.repeat(1000))
})

test('prepareVariantReview rejects invalid request fields, assets, base64 and notes', async () => {
  const fonts = await loadBundledFonts()
  const variant = reviewedVariant()
  const prepare = (body: unknown) => prepareVariantReview(body, { fonts })
  const baseAsset = { name: 'asset.txt', mediaType: 'text/plain', contentBase64: 'AAECAw==' }

  for (const body of [null, [], 'text', 42, {}]) {
    const error = await expectPublicationError(prepare(body), 400, 'invalid_request')
    assert.ok(requestIssues(error).length > 0)
  }
  const unknownTopLevel = await expectPublicationError(
    prepare(reviewRequestBody({ variant, extra: { unexpected: true } })),
    400,
    'invalid_request',
  )
  assert.ok(requestIssues(unknownTopLevel).some((issue) => /Unrecognized key/.test(issue.message)))

  const notArray = await expectPublicationError(prepare({ variant, assets: 'none' }), 400, 'invalid_request')
  expectIssuePath(notArray, 'assets')

  const tooMany = Array.from({ length: 201 }, (_, index) =>
    assetPayload(
      testAsset(`assets/${String(index).padStart(3, '0')}.bin`, 'application/octet-stream', Buffer.alloc(0)),
    ),
  )
  const maxError = await expectPublicationError(prepare({ variant, assets: tooMany }), 400, 'invalid_request')
  expectIssuePath(maxError, 'assets')

  const invalidAssets: Array<[string, Record<string, unknown>, string]> = [
    ['unknown property', { ...baseAsset, extra: true }, 'assets.0'],
    ['empty name', { ...baseAsset, name: '' }, 'assets.0.name'],
    ['untrimmed name', { ...baseAsset, name: ' asset.txt' }, 'assets.0.name'],
    ['trailing name', { ...baseAsset, name: 'asset.txt ' }, 'assets.0.name'],
    ['long name', { ...baseAsset, name: 'a'.repeat(257) }, 'assets.0.name'],
    ['control name', { ...baseAsset, name: 'a\u0001b' }, 'assets.0.name'],
    ['empty media type', { ...baseAsset, mediaType: '' }, 'assets.0.mediaType'],
    ['untrimmed media type', { ...baseAsset, mediaType: ' text/plain' }, 'assets.0.mediaType'],
    ['long media type', { ...baseAsset, mediaType: 'a'.repeat(201) }, 'assets.0.mediaType'],
    ['control media type', { ...baseAsset, mediaType: 'text/\u007fplain' }, 'assets.0.mediaType'],
    ['missing content base64', { name: 'asset.txt', mediaType: 'text/plain' }, 'assets.0.contentBase64'],
    ['non-string content base64', { ...baseAsset, contentBase64: 123 }, 'assets.0.contentBase64'],
  ]
  for (const [name, asset, path] of invalidAssets) {
    const error = await expectPublicationError(prepare({ variant, assets: [asset] }), 400, 'invalid_request')
    expectIssuePath(error, path)
    assert.ok(requestIssues(error)[0].message.length > 0, name)
  }

  for (const contentBase64 of [
    'abc',
    'AB==',
    'AAECAw',
    'AAEC Aw==',
    'AAECAw==\n',
    '____',
    'AAECAw===',
    'A',
  ]) {
    const error = await expectPublicationError(
      prepare({ variant, assets: [{ ...baseAsset, contentBase64 }] }),
      400,
      'invalid_request',
    )
    expectIssuePath(error, 'assets.0.contentBase64')
  }

  const duplicateName = await expectPublicationError(
    prepare({
      variant,
      assets: [baseAsset, { ...baseAsset, contentBase64: 'AQIDBA==' }],
    }),
    400,
    'invalid_request',
  )
  expectIssuePath(duplicateName, 'assets.1.name')
  assert.match(JSON.stringify(requestIssues(duplicateName)), /unique/i)

  const sharedDigest = await prepare({
    variant,
    assets: [baseAsset, { ...baseAsset, name: 'other.txt', mediaType: 'application/octet-stream' }],
  })
  assert.equal(sharedDigest.assets[0].sha256, sharedDigest.assets[1].sha256)
  assert.equal(sharedDigest.assets[0].mediaType, 'text/plain')
  assert.equal(sharedDigest.assets[1].mediaType, 'application/octet-stream')
  assert.equal(sharedDigest.manifest[baseAsset.name], sharedDigest.assets[0].sha256)
  assert.equal(sharedDigest.manifest['other.txt'], sharedDigest.assets[0].sha256)

  const longNote = await expectPublicationError(
    prepare(reviewRequestBody({ variant, note: 'x'.repeat(1001) })),
    400,
    'invalid_request',
  )
  expectIssuePath(longNote, 'note')
  const numericNote = await expectPublicationError(prepare({ variant, note: 123 }), 400, 'invalid_request')
  expectIssuePath(numericNote, 'note')

  const manyIssues = await expectPublicationError(
    prepare({
      variant,
      assets: Array.from({ length: 60 }, (_, index) => ({ name: `asset-${index}.txt` })),
    }),
    400,
    'invalid_request',
  )
  assert.equal(requestIssues(manyIssues).length, 50)
  for (const issue of requestIssues(manyIssues)) {
    assert.equal(typeof issue.path, 'string')
    assert.ok(issue.message.length > 0)
  }
})

test('prepareVariantReview rejects invalid structural variants and stored geometry', async () => {
  const fonts = await loadBundledFonts()
  const valid = reviewedVariant()
  const prepare = (variant: unknown) => prepareVariantReview(reviewRequestBody({ variant }), { fonts })

  const structuralCases: Array<{ name: string; variant: unknown; message?: RegExp }> = [
    {
      name: 'missing preset',
      variant: { kind: 'merchant-variant', version: 1, units: 'mm' },
    },
    { name: 'null variant', variant: null },
    {
      name: 'wrong units',
      variant: { ...structuredClone(valid), units: 'in' },
    },
    {
      name: 'newer version',
      variant: { ...structuredClone(valid), version: 2 },
      message: /newer version/,
    },
    {
      name: 'unknown variant property',
      variant: { ...structuredClone(valid), extra: true },
    },
    {
      name: 'sector with explicit boundary',
      variant: (() => {
        const variant = structuredClone(valid)
        variant.preset.surface.boundary = {
          kind: 'Rectangle',
          points: [
            { x: -20, y: -20 },
            { x: 20, y: 20 },
          ],
        }
        return variant
      })(),
      message: /cannot combine/,
    },
    {
      name: 'reserved provenance key',
      variant: (() => {
        const variant = structuredClone(valid)
        variant.preset.provenance = JSON.parse(
          '{"__proto__":{"basis":"user-chosen"}}',
        ) as MerchantVariant['preset']['provenance']
        return variant
      })(),
      message: /reserved/,
    },
    {
      name: 'invalid stored calibration geometry',
      variant: (() => {
        const variant = structuredClone(valid)
        variant.preset.surface.reference = {
          pixels: [
            { x: 100, y: 100 },
            { x: 100, y: 100 },
          ],
          mm: 110,
        }
        return variant
      })(),
      message: /saved calibration points or reference size are invalid/i,
    },
    {
      name: 'invalid stored svg path',
      variant: (() => {
        const variant = structuredClone(valid)
        const art = variant.preset.fixedArt[0]
        if (art.type !== 'svg') throw new Error('Fixture must contain an svg layer.')
        art.paths = ['not-a-path']
        return variant
      })(),
      message: /Missing path/,
    },
  ]

  for (const testCase of structuralCases) {
    const error = await expectPublicationError(prepare(testCase.variant), 400, 'invalid_variant')
    const message = error.responseBody.message
    assert.equal(typeof message, 'string', testCase.name)
    assert.ok((message as string).length > 0, testCase.name)
    if (testCase.message) assert.match(message as string, testCase.message, testCase.name)
    assert.equal(Object.hasOwn(error.responseBody, 'blockers'), false, testCase.name)
  }
})

test('prepareVariantReview enforces path and body scope before eligibility', async () => {
  const fonts = await loadBundledFonts()
  const scope = { shopId: SHOP_A, variantId: VARIANT_ID }
  const reviewed = reviewedVariant()
  const prepare = (body: unknown) => prepareVariantReview(body, { fonts, scope })

  const matching = await prepare(
    reviewRequestBody({ variant: reviewed, shopId: SHOP_A, variantId: VARIANT_ID }),
  )
  assert.equal(matching.contentSha256, contract.contentDigest(expectedVariantContent()))

  const forbiddenBodies = [
    reviewRequestBody({ variant: reviewed, shopId: SHOP_B }),
    reviewRequestBody({ variant: reviewed, variantId: OTHER_VARIANT_ID }),
    reviewRequestBody({ variant: reviewed, shopId: SHOP_B, variantId: OTHER_VARIANT_ID }),
    reviewRequestBody({
      variant: reviewed,
      shopId: SHOP_B,
      extra: { unexpected: true },
    }),
  ]
  for (const body of forbiddenBodies) {
    const error = await expectPublicationError(prepare(body), 403, 'forbidden')
    assert.deepEqual(error.responseBody, { error: 'forbidden' })
  }

  const otherIdentity = reviewedVariant({
    draft: sampleMerchantDraft({ variantId: OTHER_VARIANT_ID }),
  })
  const identityMismatch = await expectPublicationError(
    prepare(reviewRequestBody({ variant: otherIdentity })),
    403,
    'forbidden',
  )
  assert.deepEqual(identityMismatch.responseBody, { error: 'forbidden' })

  const emptyIdentity = reviewedVariant({ draft: sampleMerchantDraft({ variantId: '' }) })
  const emptyIdentityError = await expectPublicationError(
    prepare(reviewRequestBody({ variant: emptyIdentity })),
    422,
    'publication_ineligible',
  )
  assert.deepEqual(
    requestBlockers(emptyIdentityError).map((issue) => issue.code),
    ['variant-identity'],
  )
})

test('prepareVariantReview enforces server-side publication eligibility', async () => {
  const fonts = await loadBundledFonts()
  const prepare = (variant: MerchantVariant, options: { fonts?: Fonts } = {}) =>
    prepareVariantReview(reviewRequestBody({ variant }), { fonts: options.fonts ?? fonts })

  const valid = await prepare(reviewedVariant())
  assert.equal(valid.contentSha256, contract.contentDigest(expectedVariantContent()))

  const unreviewed = await expectPublicationError(prepare(unreviewedVariant()), 422, 'publication_ineligible')
  assert.deepEqual(
    requestBlockers(unreviewed).map((issue) => issue.code),
    ['review-required'],
  )
  assert.deepEqual(
    requestAdvisories(unreviewed).map((issue) => issue.code),
    ['machine-unknown'],
  )
  assert.deepEqual(Object.keys(unreviewed.responseBody).sort(), ['advisories', 'blockers', 'error'])
  for (const issue of [...requestBlockers(unreviewed), ...requestAdvisories(unreviewed)]) {
    assert.equal(typeof issue.code, 'string')
    assert.ok(issue.message.length > 0)
  }

  const edited = structuredClone(reviewedVariant())
  const caption = edited.preset.startingLayers[0].layer
  if (caption.type !== 'text') throw new Error('Fixture must contain a text caption.')
  caption.text = 'ALPINE CREW'
  const staleContent = await expectPublicationError(prepare(edited), 422, 'publication_ineligible')
  assert.deepEqual(
    requestBlockers(staleContent).map((issue) => issue.code),
    ['review-stale'],
  )

  const changedFinish = structuredClone(reviewedVariant())
  changedFinish.finishId = 'black'
  const staleFinish = await expectPublicationError(prepare(changedFinish), 422, 'publication_ineligible')
  assert.deepEqual(
    requestBlockers(staleFinish).map((issue) => issue.code),
    ['review-stale'],
  )

  const missingFonts = await expectPublicationError(
    prepare(reviewedVariant(), { fonts: {} }),
    422,
    'publication_ineligible',
  )
  assert.deepEqual(
    requestBlockers(missingFonts).map((issue) => issue.code),
    ['example-artwork'],
  )
  assert.match(requestBlockers(missingFonts)[0].message, /Missing lettering font/)

  type IneligibleCase = {
    name: string
    build: () => MerchantVariant
    expected: string[]
    layerId?: string
  }
  const cases: IneligibleCase[] = [
    {
      name: 'caption crosses the inner radius',
      build: () => {
        const draft = sampleMerchantDraft()
        const layer = draft.startingLayers[0].layer
        if (layer.type !== 'text') throw new Error('Fixture must contain a text caption.')
        layer.y = -40
        return reviewedVariant({ draft })
      },
      expected: ['example-artwork'],
      layerId: 'caption',
    },
    {
      name: 'fixed artwork crosses the allowed area',
      build: () => {
        const draft = sampleMerchantDraft()
        draft.fixedArt[0].x = 80
        return reviewedVariant({ draft })
      },
      expected: ['example-artwork'],
      layerId: 'fixed-mark',
    },
    {
      name: 'no example artwork',
      build: () => {
        const draft = sampleMerchantDraft()
        draft.startingLayers = []
        draft.fixedArt = []
        return reviewedVariant({ draft })
      },
      expected: ['example-artwork'],
    },
    {
      name: 'uncalibrated photo',
      build: () => {
        const draft = sampleMerchantDraft()
        delete draft.surface.reference
        return reviewedVariant({ draft })
      },
      expected: ['uncalibrated'],
    },
    {
      name: 'no marked area',
      build: () => {
        const draft = sampleMerchantDraft()
        draft.surface.boundary = null
        delete draft.sector
        return reviewedVariant({ draft })
      },
      expected: ['no-area'],
    },
    {
      name: 'exclusion removes the whole area',
      build: () => {
        const draft = sampleMerchantDraft()
        draft.surface.exclusions.push({
          kind: 'Circle',
          points: [
            { x: 0, y: 0 },
            { x: 150, y: 0 },
          ],
        })
        return reviewedVariant({ draft })
      },
      expected: ['empty-area'],
    },
    {
      name: 'missing finish selection',
      build: () => reviewedVariant({ finishId: '' }),
      expected: ['finish'],
    },
    {
      name: 'missing variant name',
      build: () => reviewedVariant({ draft: sampleMerchantDraft({ variantName: '' }) }),
      expected: ['variant-identity'],
    },
    {
      name: 'unnamed provenance',
      build: () => {
        const draft = sampleMerchantDraft()
        draft.unnamedProvenance = [{ basis: 'user-chosen' }]
        return reviewedVariant({ draft })
      },
      expected: ['provenance'],
    },
    {
      name: 'required caption is blank',
      build: () => {
        const draft = sampleMerchantDraft()
        const layer = draft.startingLayers[0].layer
        if (layer.type !== 'text') throw new Error('Fixture must contain a text caption.')
        layer.text = '   '
        return reviewedVariant({ draft })
      },
      expected: ['caption-required'],
    },
  ]
  for (const testCase of cases) {
    const error = await expectPublicationError(prepare(testCase.build()), 422, 'publication_ineligible')
    assert.deepEqual(
      requestBlockers(error).map((issue) => issue.code),
      testCase.expected,
      testCase.name,
    )
    if (testCase.layerId) {
      assert.equal(requestBlockers(error)[0].layerId, testCase.layerId, testCase.name)
    }
    assert.ok(
      requestBlockers(error).every((issue) => issue.message.length > 0),
      testCase.name,
    )
  }

  // Machine-field conflicts remain advisory and do not block recording.
  const farFieldDraft = sampleMerchantDraft()
  farFieldDraft.markingField = { x: 80, y: 0, width: 10, height: 10, mode: 'fixed' }
  const farField = await prepare(reviewedVariant({ draft: farFieldDraft }))
  assert.equal(
    farField.contentSha256,
    contract.contentDigest(expectedVariantContent({ draft: farFieldDraft })),
  )
})
