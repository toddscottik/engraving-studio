import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { loadBundledFonts } from '../server/fonts.ts'
import { fontNames } from '../src/geometry/geometry.ts'
import {
  parsePinnedRevisionFonts,
  PinnedFontError,
  PinnedFontSecureContextError,
  pinnedFontAssetName,
  requiredPinnedFontFamilies,
} from '../src/embed/pinnedFonts.ts'
import { validateShopperSubmission } from '../src/shopper/fit.ts'
import { createShopperSession } from '../src/shopper/session.ts'
import {
  captionLayer,
  captionRules,
  chainringDraft,
  draftVariant,
  layeredDraft,
  permissions,
  pinnedFontSessionData,
  pinnedFontSessionDataForFamilies,
  starting,
  variantFromDraft,
} from './embed-fixtures.ts'

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function captionPaths(
  variant: ReturnType<typeof variantFromDraft>,
  fonts: Awaited<ReturnType<typeof parsePinnedRevisionFonts>>,
  name: string,
) {
  const validation = validateShopperSubmission(createShopperSession(variant), {
    fonts,
    nameLayerId: 'caption',
    name,
  })
  assert.equal(validation.valid, true, JSON.stringify(validation.blockers))
  const caption = validation.measured.find((row) => row.layer.id === 'caption')
  assert.ok(caption)
  return caption.paths
}

async function expectPinnedError(
  variant: ReturnType<typeof variantFromDraft>,
  data: unknown,
  message: RegExp,
): Promise<void> {
  await assert.rejects(
    () => parsePinnedRevisionFonts(variant, data as { assets: unknown; manifest: unknown }),
    (error: unknown) => {
      assert.ok(error instanceof PinnedFontError, `Unexpected error: ${String(error)}`)
      assert.match(error.message, message)
      return true
    },
  )
}

test('requiredPinnedFontFamilies includes used and offered families and all families for empty offers', () => {
  const chainring = variantFromDraft(chainringDraft())
  assert.deepEqual(requiredPinnedFontFamilies(chainring), ['Inter', 'Oswald'])

  // layeredDraft uses Inter in text layers and offers Roboto Slab/Oswald.
  const layered = draftVariant(layeredDraft())
  assert.deepEqual(requiredPinnedFontFamilies(layered), ['Inter', 'Roboto Slab', 'Oswald'])

  const emptyOffer = draftVariant(
    layeredDraft({
      startingLayers: [
        starting(captionLayer('caption', { font: 'Oswald' }), permissions(), captionRules(18, [], true)),
      ],
    }),
  )
  assert.deepEqual(requiredPinnedFontFamilies(emptyOffer), [...fontNames])

  const omittedOffer = draftVariant(
    layeredDraft({
      startingLayers: [starting(captionLayer('caption', { font: 'Inter' }), permissions())],
    }),
  )
  assert.deepEqual(requiredPinnedFontFamilies(omittedOffer), [...fontNames])

  // A used fixed-art or non-offered family is still required.
  const usedNotOffered = draftVariant(
    layeredDraft({
      startingLayers: [
        starting(
          captionLayer('caption', { font: 'Caveat' }),
          permissions(),
          captionRules(18, ['Inter'], true),
        ),
      ],
    }),
  )
  assert.deepEqual(requiredPinnedFontFamilies(usedNotOffered), ['Inter', 'Caveat'])
})

test('parsePinnedRevisionFonts accepts real pinned WOFF faces for every required family', async () => {
  const variant = variantFromDraft(chainringDraft())
  const data = pinnedFontSessionData(variant)
  assert.equal(data.assets.length, 4)
  for (const asset of data.assets) {
    assert.equal(asset.mediaType, 'font/woff')
    assert.equal(asset.contentBase64.length % 4, 0)
    assert.equal(asset.sha256, sha256Hex(Buffer.from(asset.contentBase64, 'base64')))
    assert.equal(asset.byteLength, Buffer.from(asset.contentBase64, 'base64').byteLength)
  }
  const fonts = await parsePinnedRevisionFonts(variant, data)
  assert.deepEqual(Object.keys(fonts).sort(), ['Inter', 'Oswald'])
  assert.equal(fonts.Inter?.length, 2)
  assert.equal(fonts.Oswald?.length, 2)
  for (const faces of Object.values(fonts)) {
    assert.ok(faces)
    for (const face of faces) {
      assert.ok(face.unitsPerEm > 0)
      assert.ok(face.numGlyphs > 0)
    }
  }

  // Extra non-font session assets are ignored when required fonts are valid.
  const withExtra = structuredClone(data) as unknown as {
    assets: Array<Record<string, unknown>>
    manifest: Record<string, string>
  }
  const extra = Buffer.from('<svg><path d="M0 0h1v1H0z"/></svg>')
  withExtra.assets.push({
    name: 'artwork/fixed.svg',
    mediaType: 'image/svg+xml',
    sha256: sha256Hex(extra),
    byteLength: extra.length,
    contentBase64: extra.toString('base64'),
  })
  withExtra.manifest['artwork/fixed.svg'] = sha256Hex(extra)
  const parsedExtra = await parsePinnedRevisionFonts(variant, withExtra)
  assert.deepEqual(Object.keys(parsedExtra).sort(), ['Inter', 'Oswald'])

  // Every bundled family pair parses when pinned with its own faces.
  const allData = pinnedFontSessionDataForFamilies(fontNames)
  const allFonts = await parsePinnedRevisionFonts(
    draftVariant(
      layeredDraft({
        startingLayers: [starting(captionLayer('caption'), permissions(), captionRules(18, [], true))],
      }),
    ),
    allData,
  )
  assert.deepEqual(Object.keys(allFonts).sort(), [...fontNames].sort())
  for (const family of fontNames) assert.equal(allFonts[family]?.length, 2, family)
})

async function expectedSecureContextError(run: () => Promise<unknown>): Promise<void> {
  await assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof PinnedFontSecureContextError, `Unexpected error: ${String(error)}`)
    assert.ok(error instanceof PinnedFontError)
    assert.match(error.message, /secure context \(HTTPS or localhost\)/)
    return true
  })
}

test('pinned font digest verification fails closed when Web Crypto subtle is unavailable', async () => {
  const variant = variantFromDraft(chainringDraft())
  const base = pinnedFontSessionData(variant)
  const latinName = pinnedFontAssetName('Inter', 'latin')
  const altered = structuredClone(base) as unknown as {
    assets: Array<Record<string, unknown>>
    manifest: Record<string, string>
  }
  const latin = altered.assets.find((asset) => asset.name === latinName)
  assert.ok(latin)
  const originalBytes = Buffer.from(String(latin.contentBase64), 'base64')
  const changedBytes = Buffer.from(originalBytes)
  changedBytes[changedBytes.length - 1] = (changedBytes[changedBytes.length - 1] ?? 0) ^ 0xff
  latin.contentBase64 = changedBytes.toString('base64')

  // With subtle available, altered bytes against the original manifest fail
  // as a digest mismatch (not a secure-context error).
  await assert.rejects(
    () => parsePinnedRevisionFonts(variant, altered),
    (error: unknown) => {
      assert.ok(error instanceof PinnedFontError)
      assert.equal(error instanceof PinnedFontSecureContextError, false)
      assert.match(error.message, /did not match its manifest digest/)
      return true
    },
  )

  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  try {
    for (const stub of [{}, { subtle: undefined }, { subtle: {} }]) {
      Object.defineProperty(globalThis, 'crypto', {
        value: stub,
        configurable: true,
        writable: true,
      })
      await expectedSecureContextError(() => parsePinnedRevisionFonts(variant, base))
      await expectedSecureContextError(() => parsePinnedRevisionFonts(variant, altered))
    }
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor)
    else Reflect.deleteProperty(globalThis, 'crypto')
  }

  // Restoring Web Crypto re-enables known-good pinned verification.
  const fonts = await parsePinnedRevisionFonts(variant, base)
  assert.deepEqual(Object.keys(fonts).sort(), ['Inter', 'Oswald'])
  assert.equal(fonts.Inter?.length, 2)
  assert.equal(fonts.Oswald?.length, 2)
})

test('pinned WOFF bytes determine outlines instead of the active editor bundle', async () => {
  const variant = variantFromDraft(chainringDraft())
  const defaultData = pinnedFontSessionData(variant)
  const activeFonts = await loadBundledFonts()
  const defaultPinnedFonts = await parsePinnedRevisionFonts(variant, defaultData)
  const activePaths = captionPaths(variant, activeFonts, 'ALPINE')
  const defaultPaths = captionPaths(variant, defaultPinnedFonts, 'ALPINE')
  assert.deepEqual(defaultPaths, activePaths, 'default pinned WOFFs match active 600-weight files')

  const alternateData = pinnedFontSessionData(variant, { alternateFamily: 'Inter' })
  const alternateFont = alternateData.assets.find(
    (asset) => asset.name === pinnedFontAssetName('Inter', 'latin'),
  )
  const defaultFont = defaultData.assets.find((asset) => asset.name === pinnedFontAssetName('Inter', 'latin'))
  assert.ok(alternateFont && defaultFont)
  assert.notEqual(alternateFont.sha256, defaultFont.sha256)
  const alternateFonts = await parsePinnedRevisionFonts(variant, alternateData)
  const alternatePaths = captionPaths(variant, alternateFonts, 'ALPINE')
  assert.notDeepEqual(alternatePaths, activePaths)
  assert.notDeepEqual(alternatePaths, defaultPaths)
})

test('parsePinnedRevisionFonts fails closed for missing, mismatched and malformed font assets', async () => {
  const variant = variantFromDraft(chainringDraft())
  const base = pinnedFontSessionData(variant)
  const latinInter = pinnedFontAssetName('Inter', 'latin')
  const firstAsset = base.assets[0]
  assert.ok(firstAsset)

  const mutated = (
    mutate: (data: { assets: Array<Record<string, unknown>>; manifest: Record<string, string> }) => void,
  ) => {
    const data = structuredClone(base) as unknown as {
      assets: Array<Record<string, unknown>>
      manifest: Record<string, string>
    }
    mutate(data)
    return data
  }
  const firstAssetIn = (data: { assets: Array<Record<string, unknown>> }) => data.assets[0]

  await expectPinnedError(
    variant,
    mutated((data) => {
      data.assets = data.assets.filter((asset) => asset.name !== latinInter)
    }),
    /missing/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      data.assets = []
      data.manifest = {}
    }),
    /missing/,
  )
  await expectPinnedError(variant, { assets: 'not-an-array', manifest: {} }, /missing from this session/)
  await expectPinnedError(variant, { assets: base.assets, manifest: [] }, /missing from this session/)
  await expectPinnedError(variant, { assets: [null], manifest: base.manifest }, /malformed/)
  await expectPinnedError(
    variant,
    mutated((data) => {
      data.assets.push({ ...firstAsset })
    }),
    /duplicate asset/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      firstAssetIn(data).mediaType = 'application/octet-stream'
    }),
    /unsupported media type/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      data.manifest[latinInter] = 'not-a-digest'
    }),
    /manifest entry .* is invalid/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      firstAssetIn(data).sha256 = 'not-a-digest'
    }),
    /invalid digest/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      firstAssetIn(data).sha256 = '0'.repeat(64)
    }),
    /does not match the manifest/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      // Byte content no longer matches both the asset and manifest digest.
      const digest = '1'.repeat(64)
      firstAssetIn(data).sha256 = digest
      data.manifest[String(firstAssetIn(data).name)] = digest
    }),
    /did not match its manifest digest/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      firstAssetIn(data).byteLength = Number(firstAssetIn(data).byteLength) + 1
    }),
    /invalid byte length/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      firstAssetIn(data).byteLength = '100'
    }),
    /invalid byte length/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      firstAssetIn(data).byteLength = 4
    }),
    /invalid byte length/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      firstAssetIn(data).contentBase64 = '!!!!'
    }),
    /not valid base64/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      firstAssetIn(data).contentBase64 = ''
    }),
    /not valid base64/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      firstAssetIn(data).contentBase64 = 'AAAA'
    }),
    /invalid byte length/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      const bytes = Buffer.from(String(firstAssetIn(data).contentBase64), 'base64')
      bytes.write('ABCD', 0, 'ascii')
      const digest = sha256Hex(bytes)
      firstAssetIn(data).contentBase64 = bytes.toString('base64')
      firstAssetIn(data).sha256 = digest
      data.manifest[String(firstAssetIn(data).name)] = digest
    }),
    /not a WOFF container/,
  )
  await expectPinnedError(
    variant,
    mutated((data) => {
      const original = Buffer.from(String(firstAssetIn(data).contentBase64), 'base64')
      const bytes = Buffer.alloc(original.length, 0x41)
      bytes.write('wOFF', 0, 'ascii')
      const digest = sha256Hex(bytes)
      firstAssetIn(data).contentBase64 = bytes.toString('base64')
      firstAssetIn(data).sha256 = digest
      data.manifest[String(firstAssetIn(data).name)] = digest
    }),
    /could not be parsed/,
  )
  // A valid layout/non-font asset never satisfies a missing required font.
  await expectPinnedError(variant, pinnedFontSessionDataForFamilies(['Oswald']), /missing/)
})
