import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  evaluateWorkshopLine,
  evaluateWorkshopOrder,
  presetInvariantsMatch,
  reproductionIssueCodes,
  type ReproductionIssueCode,
  type WorkshopArchivedRevision,
  type WorkshopStoredSubmission,
} from '../../server/reproduction.ts'
import {
  assetsDigest,
  canonicalJson,
  contentDigest,
  usedBundledFontFamilies,
  variantContent,
} from '../../server/publication.ts'
import { resolvePinnedRevisionFonts } from '../../server/pinnedFonts.ts'
import { parseMerchantVariant } from '../../src/project/variant.ts'
import { validateShopperSubmission } from '../../src/shopper/fit.ts'
import { createShopperSession } from '../../src/shopper/session.ts'
import { createShopperSubmissionSnapshot } from '../../src/shopper/submission.ts'
import { buildFit, buildSubmissionPreview } from '../../server/submissionProjection.ts'
import {
  ShopperSubmissionError,
  parseShopperSubmissionRequest,
  prepareShopperSubmission,
} from '../../server/submissions.ts'
import type { MerchantVariant } from '../../src/merchant/variant.ts'
import { OTHER_VARIANT_ID, SHOP_A, SHOP_B, VARIANT_ID } from './review-fixtures.ts'
import {
  exclusionDrawingFixture,
  editableLayersFixture,
  machineFixture,
  pinnedRevisionData,
  rawNfdName,
  submissionBody,
  submissionDraft,
  submissionVariant,
} from './submission-fixtures.ts'
import {
  cloneRevision,
  invalidItemFitFixture,
  rehashRevision,
  workshopMarkAsset,
  workshopLineFixture,
} from './workshop-fixtures.ts'

type Fixture = ReturnType<typeof workshopLineFixture>

function evaluate(
  fixture: Fixture,
  overrides: {
    submission?: WorkshopStoredSubmission | null
    revision?: WorkshopArchivedRevision | null
  } = {},
) {
  return evaluateWorkshopLine({
    shopId: SHOP_A,
    binding: fixture.binding,
    submission: overrides.submission === undefined ? fixture.submission : overrides.submission,
    revision: overrides.revision === undefined ? fixture.revision : overrides.revision,
  })
}

function issueCodes() {
  assert.deepEqual(
    [...reproductionIssueCodes],
    [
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
    ],
  )
}

function assertSingleIssue(
  fixture: Fixture,
  code: ReproductionIssueCode,
  overrides: {
    submission?: WorkshopStoredSubmission | null
    revision?: WorkshopArchivedRevision | null
  } = {},
) {
  const line = evaluate(fixture, overrides)
  assert.deepEqual(line.reproductionIssues, [code], `${code}: ${JSON.stringify(line.reproductionIssues)}`)
  assert.equal(line.reproducible, false)
  assert.equal(line.productionOutputAllowed, false)
  return line
}

function parseContent(variant: MerchantVariant) {
  return parseMerchantVariant(structuredClone(variantContent(variant)))
}

function mutateVariantContent(
  variant: MerchantVariant,
  mutate: (content: ReturnType<typeof variantContent>) => void,
): MerchantVariant {
  const content = structuredClone(variantContent(variant))
  mutate(content)
  return parseMerchantVariant(content)
}

test('valid archived A line is fully reproduced and ready with every stored field, preview and fit', () => {
  issueCodes()
  const fixture = workshopLineFixture({
    orderLineId: 'line-a',
    name: rawNfdName,
    finishId: 'black',
    edits: [
      { type: 'font', layerId: 'caption', font: 'Oswald' },
      { type: 'move', layerId: 'caption', x: 1, y: -85 },
      { type: 'rotate', layerId: 'caption', rotation: 4 },
      { type: 'bend', layerId: 'caption', curved: true, direction: 'up', radius: 82 },
    ],
  })
  const line = evaluate(fixture)
  assert.deepEqual(Object.keys(line).sort(), [
    'face',
    'finish',
    'finishId',
    'itemFit',
    'machineFit',
    'name',
    'orderLineId',
    'preview',
    'productionOutputAllowed',
    'reproducible',
    'reproductionIssues',
    'revision',
    'revisionId',
    'sessionId',
    'submissionCreatedAt',
    'submissionId',
    'targetLayerId',
    'variant',
    'variantId',
  ])
  assert.equal(line.orderLineId, 'line-a')
  assert.equal(line.submissionId, fixture.submission.submissionId)
  assert.equal(line.sessionId, fixture.submission.sessionId)
  assert.equal(line.variantId, VARIANT_ID)
  assert.equal(line.revisionId, fixture.revision.revisionId)
  assert.equal(line.name, rawNfdName)
  assert.notEqual(line.name, rawNfdName.normalize())
  assert.equal(line.finishId, 'black')
  assert.deepEqual(line.finish, { id: 'black', name: 'Black oxide', color: '#111111' })
  assert.equal(line.targetLayerId, 'caption')
  assert.equal(line.submissionCreatedAt, '2026-12-30T12:30:00.000Z')
  assert.deepEqual(line.variant, {
    id: VARIANT_ID,
    name: 'PASS QUEST 56T four-bolt AERO',
  })
  assert.deepEqual(line.face, { id: 'pictured-front', name: 'Pictured face' })
  assert.deepEqual(line.revision, {
    revisionId: fixture.revision.revisionId,
    publishedBy: 'operator-mia',
    publishedAt: '2026-12-30T12:05:00.000Z',
    contentSha256: contentDigest(fixture.revision.content),
    assetsSha256: assetsDigest(fixture.revision.manifest),
  })
  assert.deepEqual(line.preview, fixture.prepared.preview)
  assert.deepEqual(line.itemFit, {
    valid: fixture.prepared.fit.valid,
    blockers: fixture.prepared.fit.blockers,
    affectedLetters: fixture.prepared.fit.affectedLetters,
    layers: fixture.prepared.fit.layers,
  })
  assert.deepEqual(line.machineFit, {
    status: 'unknown',
    advisory: true,
    reviewRequired: false,
  })
  assert.equal(line.reproducible, true)
  assert.deepEqual(line.reproductionIssues, [])
  assert.equal(line.productionOutputAllowed, true)

  const order = evaluateWorkshopOrder({
    shopId: SHOP_A,
    orderId: 'order-1',
    confirmedBy: 'operator-mia',
    confirmedAt: '2026-12-30T12:30:00.000Z',
    lines: [{ shopId: SHOP_A, ...fixture }],
  })
  assert.equal(order.status, 'ready')
  assert.equal(order.productionOutputAllowed, true)
  assert.equal(order.machineReviewRequired, false)
  assert.deepEqual(
    order.lines.map((entry) => entry.orderLineId),
    ['line-a'],
  )
  assert.deepEqual(order.lines[0], line)
})

test('raw exact spelling including NFD and surrounding/internal whitespace is preserved', () => {
  const name = '  Cafe\u0301  56  '
  const fixture = workshopLineFixture({ name })
  const line = evaluate(fixture)
  assert.deepEqual(line.reproductionIssues, [])
  assert.equal(line.name, name)
  assert.notEqual(line.name, name.normalize())
  assert.equal((line.preview as { name: string }).name, name)
  assert.equal(line.reproducible, true)
})

test('unknown, inside and known outside machine fit stay advisory while outside flags machine review', () => {
  const unknownFixture = workshopLineFixture({ orderLineId: 'line-unknown' })
  const unknownLine = evaluate(unknownFixture)
  assert.deepEqual(unknownLine.machineFit, { status: 'unknown', advisory: true, reviewRequired: false })
  assert.equal(unknownLine.reproducible, true)

  const insideFixture = workshopLineFixture({
    orderLineId: 'line-inside',
    variant: machineFixture('inside').variant,
  })
  const insideLine = evaluate(insideFixture)
  assert.deepEqual(insideLine.machineFit, { status: 'inside', advisory: true, reviewRequired: false })
  assert.equal(insideLine.reproducible, true)
  assert.equal(insideLine.productionOutputAllowed, true)

  const outsideFixture = workshopLineFixture({
    orderLineId: 'line-outside',
    variant: machineFixture('outside').variant,
  })
  const outsideLine = evaluate(outsideFixture)
  assert.deepEqual(outsideLine.machineFit, { status: 'outside', advisory: true, reviewRequired: true })
  assert.equal(outsideLine.reproducible, true)
  assert.deepEqual(outsideLine.reproductionIssues, [])
  assert.equal(outsideLine.productionOutputAllowed, true)

  const outsideOnly = evaluateWorkshopOrder({
    shopId: SHOP_A,
    orderId: 'order-outside',
    confirmedBy: 'operator-mia',
    confirmedAt: '2026-12-30T12:30:00.000Z',
    lines: [{ shopId: SHOP_A, ...outsideFixture }],
  })
  assert.equal(outsideOnly.status, 'ready')
  assert.equal(outsideOnly.productionOutputAllowed, true)
  assert.equal(outsideOnly.machineReviewRequired, true)

  const mixed = evaluateWorkshopOrder({
    shopId: SHOP_A,
    orderId: 'order-mixed',
    confirmedBy: 'operator-mia',
    confirmedAt: '2026-12-30T12:30:00.000Z',
    lines: [
      { shopId: SHOP_A, ...unknownFixture },
      { shopId: SHOP_A, ...outsideFixture },
      { shopId: SHOP_A, ...insideFixture },
    ],
  })
  assert.equal(mixed.status, 'ready')
  assert.equal(mixed.machineReviewRequired, true)
  assert.deepEqual(
    mixed.lines.map((line) => [line.orderLineId, line.machineFit?.status]),
    [
      ['line-inside', 'inside'],
      ['line-outside', 'outside'],
      ['line-unknown', 'unknown'],
    ],
  )
})

test('each of the ten allowlisted reproduction issues is detected individually', () => {
  const base = workshopLineFixture({ callerAssets: [workshopMarkAsset()] })
  const markName = workshopMarkAsset().name

  // 1. submission_missing
  const missingSubmission = assertSingleIssue(base, 'submission_missing', { submission: null })
  assert.equal(missingSubmission.name, null)
  assert.equal(missingSubmission.finish, null)
  assert.equal(missingSubmission.revision, null)
  assert.equal(missingSubmission.preview, null)
  assert.equal(missingSubmission.itemFit, null)
  assert.equal(missingSubmission.machineFit, null)
  assert.equal(missingSubmission.revisionId, base.revision.revisionId)

  // 2. submission_invalid (scope mismatch stops further submission use)
  const wrongScope = {
    ...structuredClone(base.submission),
    shopId: 'workshop-b',
    name: 'LEAKED',
  }
  const invalidSubmission = assertSingleIssue(base, 'submission_invalid', { submission: wrongScope })
  assert.equal(invalidSubmission.name, null)
  assert.equal(invalidSubmission.revision, null)

  const shapeInvalidContent = {
    ...structuredClone(base.submission),
    content: { kind: 'merchant-variant', version: 1, units: 'mm', finishId: 'satin', broken: true },
  }
  shapeInvalidContent.contentSha256 = contentDigest(shapeInvalidContent.content)
  assertSingleIssue(base, 'submission_invalid', { submission: shapeInvalidContent })

  // 3. revision_missing
  const missingRevision = assertSingleIssue(base, 'revision_missing', { revision: null })
  assert.equal(missingRevision.revision, null)
  assert.equal(missingRevision.name, base.submission.name)
  assert.deepEqual(missingRevision.preview, base.prepared.preview)

  // 4. revision_invalid (metadata and content digest)
  const invalidMetadata = {
    ...structuredClone(base.revision),
    publishedBy: '   ',
  }
  const invalidRevision = assertSingleIssue(base, 'revision_invalid', { revision: invalidMetadata })
  assert.equal(invalidRevision.revision, null)

  const badContentSha = {
    ...structuredClone(base.revision),
    contentSha256: 'a'.repeat(64),
  }
  assertSingleIssue(base, 'revision_invalid', { revision: badContentSha })

  const invalidRevisionContent = {
    ...structuredClone(base.revision),
    content: { broken: true },
    contentSha256: contentDigest({ broken: true }),
  }
  assertSingleIssue(base, 'revision_invalid', { revision: invalidRevisionContent })

  const mismatchedAssetsDigest = {
    ...structuredClone(base.revision),
    assetsSha256: '0'.repeat(64),
  }
  assertSingleIssue(base, 'revision_invalid', { revision: mismatchedAssetsDigest })

  const invalidManifestValue = {
    ...structuredClone(base.revision),
    manifest: { ...base.revision.manifest, [markName]: 7 },
  }
  assertSingleIssue(base, 'revision_invalid', { revision: invalidManifestValue })

  const mismatchedMapKeys = {
    ...structuredClone(base.revision),
    mediaTypes: { ...base.revision.mediaTypes, 'artwork/extra.svg': 'image/svg+xml' },
  }
  assertSingleIssue(base, 'revision_invalid', { revision: mismatchedMapKeys })

  const wrongRevisionScope = {
    ...structuredClone(base.revision),
    variantId: 'other-variant',
  }
  assertSingleIssue(base, 'revision_invalid', { revision: wrongRevisionScope })

  // 5. archived_asset_missing (manifest entry without a revision_assets row)
  const missingAsset = {
    ...structuredClone(base.revision),
    assets: base.revision.assets.filter((asset) => asset.name !== markName),
  }
  assertSingleIssue(base, 'archived_asset_missing', { revision: missingAsset })

  const noBytes = {
    ...structuredClone(base.revision),
    assets: base.revision.assets.map((asset) =>
      asset.name === markName ? { ...asset, bytes: null } : asset,
    ),
  }
  assertSingleIssue(base, 'archived_asset_missing', { revision: noBytes })

  // 6. archived_asset_mismatch (bytes, byte length, media type, extra row)
  const mismatchedBytes = {
    ...structuredClone(base.revision),
    assets: base.revision.assets.map((asset) =>
      asset.name === markName
        ? { ...asset, bytes: Buffer.from('tampered asset bytes'), byteLength: 20 }
        : asset,
    ),
  }
  assertSingleIssue(base, 'archived_asset_mismatch', { revision: mismatchedBytes })

  const mismatchedLength = {
    ...structuredClone(base.revision),
    assets: base.revision.assets.map((asset) =>
      asset.name === markName ? { ...asset, byteLength: asset.byteLength + 1 } : asset,
    ),
  }
  assertSingleIssue(base, 'archived_asset_mismatch', { revision: mismatchedLength })

  const mismatchedMediaType = {
    ...structuredClone(base.revision),
    assets: base.revision.assets.map((asset) =>
      asset.name === markName ? { ...asset, mediaType: 'text/plain' } : asset,
    ),
  }
  assertSingleIssue(base, 'archived_asset_mismatch', { revision: mismatchedMediaType })

  const extraAsset = {
    ...structuredClone(base.revision),
    assets: [
      ...base.revision.assets,
      {
        name: 'artwork/extra.svg',
        sha256: 'c'.repeat(64),
        mediaType: 'image/svg+xml',
        bytes: Buffer.from('extra'),
        byteLength: 5,
      },
    ],
  }
  assertSingleIssue(base, 'archived_asset_mismatch', { revision: extraAsset })

  const duplicateAsset = {
    ...structuredClone(base.revision),
    assets: [...base.revision.assets, ...base.revision.assets.filter((asset) => asset.name === markName)],
  }
  assert.deepEqual(evaluate(base, { revision: duplicateAsset }).reproductionIssues, [
    'archived_asset_mismatch',
    'pinned_font_invalid',
  ])

  // 7. pinned_font_invalid (valid sealed asset bytes that are not a WOFF font)
  const corruptFont = rehashRevision(base.revision, 'fonts/bundled/inter/latin.woff', {
    bytes: Buffer.from('damaged pinned font bytes'),
  })
  assertSingleIssue(base, 'pinned_font_invalid', { revision: corruptFont })

  const fontName = 'fonts/bundled/inter/latin.woff'
  const missingFontManifest = { ...base.revision.manifest }
  const missingFontMediaTypes = { ...base.revision.mediaTypes }
  delete missingFontManifest[fontName]
  delete missingFontMediaTypes[fontName]
  const missingFont = {
    ...structuredClone(base.revision),
    manifest: missingFontManifest,
    mediaTypes: missingFontMediaTypes,
    assetsSha256: assetsDigest(missingFontManifest),
    assets: base.revision.assets.filter((asset) => asset.name !== fontName),
  }
  assertSingleIssue(base, 'pinned_font_invalid', { revision: missingFont })

  // 8. preset_mismatch (permissions differ while geometry and projection stay identical)
  const presetMismatchContent = structuredClone(base.submission.content) as {
    preset: { startingLayers: Array<{ permissions: { move: boolean } }> }
  }
  presetMismatchContent.preset.startingLayers[0].permissions.move = false
  const presetMismatchSubmission = {
    ...structuredClone(base.submission),
    content: presetMismatchContent,
    contentSha256: contentDigest(presetMismatchContent),
  }
  assertSingleIssue(base, 'preset_mismatch', { submission: presetMismatchSubmission })

  // 9. geometry_mismatch (stored preview differs from shared recomputation)
  const previewMismatch = structuredClone(base.submission)
  const preview = previewMismatch.preview as { layers: Array<{ paths: string[] }> }
  preview.layers[0].paths = ['M0 0L1 1Z']
  assertSingleIssue(base, 'geometry_mismatch', { submission: previewMismatch })

  // 10. item_fit_invalid (content fails shared validation with matching stored projection)
  const invalidItem = invalidItemFitFixture({
    variant: submissionVariant(longNameDraft()),
    name: 'ALPINE CLUB gjpqy RACING TEAM',
  })
  assertSingleIssue(invalidItem, 'item_fit_invalid')
})

function longNameDraft() {
  return submissionDraft((draft, caption, entry) => {
    caption.size = 12
    entry.caption = { required: true, maxLength: 64, fonts: ['Inter', 'Oswald', 'Roboto Slab'] }
    draft.sector = { inner: 83, outer: 100, angle: 0, sweep: 120 }
  })
}

test('combined issues are deduplicated and emitted in deterministic allowlisted order', () => {
  const base = workshopLineFixture({ callerAssets: [workshopMarkAsset()] })
  const markName = workshopMarkAsset().name
  const revision = structuredClone(base.revision)
  revision.publishedBy = ''
  revision.assets = revision.assets.filter((asset) => asset.name !== markName)
  revision.assets.push(
    {
      name: 'artwork/extra-1.svg',
      sha256: 'd'.repeat(64),
      mediaType: 'image/svg+xml',
      bytes: Buffer.from('extra-1'),
      byteLength: 7,
    },
    {
      name: 'artwork/extra-2.svg',
      sha256: 'd'.repeat(64),
      mediaType: 'image/svg+xml',
      bytes: Buffer.from('extra-2'),
      byteLength: 7,
    },
  )
  const submission = structuredClone(base.submission)
  const content = submission.content as {
    preset: { startingLayers: Array<{ layer: { text: string }; permissions: { move: boolean } }> }
  }
  content.preset.startingLayers[0].permissions.move = false
  content.preset.startingLayers[0].layer.text = 'ALPINE CLUB gjpqy RACING TEAM'
  submission.content = content
  submission.contentSha256 = 'e'.repeat(64)
  const storedPreview = submission.preview as {
    name: string
    layers: Array<{ paths: string[] }>
  }
  storedPreview.name = 'FORGED'
  storedPreview.layers[0].paths = ['M0 0L1 1Z']
  const storedFit = submission.fit as { layers: Array<{ outsideCount: number }> }
  storedFit.layers[0].outsideCount = 3

  const line = evaluate(base, { submission, revision })
  assert.deepEqual(line.reproductionIssues, [
    'submission_invalid',
    'revision_invalid',
    'archived_asset_missing',
    'archived_asset_mismatch',
    'preset_mismatch',
    'geometry_mismatch',
    'item_fit_invalid',
  ])
  assert.equal(line.reproducible, false)
  assert.equal(line.productionOutputAllowed, false)

  const corruptFont = rehashRevision(revision, 'fonts/bundled/inter/latin.woff', {
    bytes: Buffer.from('not a font at all'),
  })
  const fontLine = evaluate(base, { submission, revision: corruptFont })
  assert.deepEqual(fontLine.reproductionIssues, [
    'submission_invalid',
    'revision_invalid',
    'archived_asset_missing',
    'archived_asset_mismatch',
    'pinned_font_invalid',
    'preset_mismatch',
  ])

  // Missing submission/revision codes stay independent of later stages.
  const missingBoth = evaluate(base, { submission: null, revision: null })
  assert.deepEqual(missingBoth.reproductionIssues, ['submission_missing'])
  const missingRevision = evaluate(base, { revision: null })
  assert.deepEqual(missingRevision.reproductionIssues, ['revision_missing'])
})

test('archive revision UUID or scope mismatch holds as revision_invalid before archive data or fonts are used', () => {
  const fixture = workshopLineFixture({ callerAssets: [workshopMarkAsset()] })
  const expectedLine = evaluate(fixture)
  assert.deepEqual(expectedLine.reproductionIssues, [])
  assert.equal(expectedLine.reproducible, true)
  assert.equal(expectedLine.productionOutputAllowed, true)
  const archive = fixture.revision as unknown as WorkshopArchivedRevision

  const corruptArchiveFields = (revision: WorkshopArchivedRevision) => {
    // If any archive data were consulted, these fields would also produce
    // revision_invalid plus asset, font, preset, geometry or item-fit codes.
    revision.content = { broken: true }
    revision.contentSha256 = 'f'.repeat(64)
    revision.manifest = { invalid: 7 }
    revision.mediaTypes = []
    revision.assets = []
  }

  const mismatchCases: Array<[string, () => WorkshopArchivedRevision]> = [
    [
      'different same-shop/same-variant revision UUID',
      () => {
        const revision = cloneRevision(fixture.revision) as unknown as WorkshopArchivedRevision
        revision.revisionId = '99999999-aaaa-4bbb-8ccc-dddddddddddd'
        corruptArchiveFields(revision)
        return revision
      },
    ],
    [
      'wrong shop scope',
      () => {
        const revision = cloneRevision(fixture.revision) as unknown as WorkshopArchivedRevision
        revision.shopId = SHOP_B
        corruptArchiveFields(revision)
        return revision
      },
    ],
    [
      'wrong variant scope',
      () => {
        const revision = cloneRevision(fixture.revision) as unknown as WorkshopArchivedRevision
        revision.variantId = OTHER_VARIANT_ID
        corruptArchiveFields(revision)
        return revision
      },
    ],
    [
      'malformed revision UUID',
      () => {
        const revision = cloneRevision(fixture.revision) as unknown as WorkshopArchivedRevision
        revision.revisionId = 'not-a-uuid'
        corruptArchiveFields(revision)
        return revision
      },
    ],
    [
      'non-string revision UUID',
      () => {
        const revision = cloneRevision(fixture.revision) as unknown as WorkshopArchivedRevision
        ;(revision as unknown as { revisionId: unknown }).revisionId = 123
        corruptArchiveFields(revision)
        return revision
      },
    ],
  ]
  for (const [label, makeRevision] of mismatchCases) {
    const line = evaluate(fixture, { revision: makeRevision() })
    assert.deepEqual(line.reproductionIssues, ['revision_invalid'], label)
    assert.equal(line.reproducible, false, label)
    assert.equal(line.productionOutputAllowed, false, label)
    assert.equal(line.revision, null, label)
    assert.equal(line.name, expectedLine.name, label)
    assert.deepEqual(line.preview, fixture.submission.preview, label)
    assert.deepEqual(line.itemFit, expectedLine.itemFit, label)
    assert.deepEqual(line.machineFit, expectedLine.machineFit, label)
    assert.equal(line.orderLineId, 'line-a', label)
    assert.equal(line.submissionId, fixture.binding.submissionId, label)
    assert.equal(line.sessionId, fixture.binding.sessionId, label)
    assert.equal(line.variantId, fixture.binding.variantId, label)
    assert.equal(line.revisionId, fixture.binding.revisionId, label)
  }

  // UUID identity comparison is case-insensitive and metadata stays lowercase.
  const uppercaseMatching = cloneRevision(fixture.revision) as unknown as WorkshopArchivedRevision
  uppercaseMatching.revisionId = archive.revisionId.toUpperCase()
  const uppercaseLine = evaluate(fixture, { revision: uppercaseMatching })
  assert.deepEqual(uppercaseLine.reproductionIssues, [])
  assert.equal(uppercaseLine.reproducible, true)
  assert.equal(uppercaseLine.productionOutputAllowed, true)
  assert.equal(uppercaseLine.revision?.revisionId, archive.revisionId.toLowerCase())

  // A mismatched archive line holds the whole order while the legitimate A line stays ready.
  const good = workshopLineFixture({ orderLineId: 'line-a' })
  const bad = workshopLineFixture({ orderLineId: 'line-b' })
  const badRevision = cloneRevision(bad.revision) as unknown as WorkshopArchivedRevision
  badRevision.revisionId = '99999999-aaaa-4bbb-8ccc-dddddddddddd'
  const order = evaluateWorkshopOrder({
    shopId: SHOP_A,
    orderId: 'order-scope-mismatch',
    confirmedBy: 'operator-mia',
    confirmedAt: '2026-12-30T12:30:00.000Z',
    lines: [
      { shopId: SHOP_A, ...bad, revision: badRevision },
      { shopId: SHOP_A, ...good },
    ],
  })
  assert.equal(order.status, 'hold_review')
  assert.equal(order.productionOutputAllowed, false)
  assert.equal(order.machineReviewRequired, false)
  assert.deepEqual(
    order.lines.map((line) => line.orderLineId),
    ['line-a', 'line-b'],
  )
  assert.equal(order.lines[0].reproducible, true)
  assert.equal(order.lines[0].productionOutputAllowed, true)
  assert.deepEqual(order.lines[0].reproductionIssues, [])
  assert.equal(order.lines[1].reproducible, false)
  assert.equal(order.lines[1].productionOutputAllowed, false)
  assert.deepEqual(order.lines[1].reproductionIssues, ['revision_invalid'])
  assert.equal(order.lines[1].revision, null)
  assert.deepEqual(order.lines[1].preview, bad.submission.preview)
})

test('service evaluator accepts 4097-byte and control-character target layer ids as ready', () => {
  const targets = [`target-${'x'.repeat(4090)}`, 'caption\t\n<b>layer</b>']
  for (const targetLayerId of targets) {
    if (targetLayerId.startsWith('target-')) {
      assert.equal(Buffer.byteLength(targetLayerId, 'utf8'), 4097)
    }
    const variant = submissionVariant(
      submissionDraft((_draft, _caption, entry) => {
        entry.layer.id = targetLayerId
      }),
    )
    const fixture = workshopLineFixture({
      variant,
      targetLayerId,
      name: targetLayerId.startsWith('target-') ? 'LONG TARGET' : 'ALPHA 56',
    })
    const line = evaluate(fixture)
    assert.deepEqual(line.reproductionIssues, [], targetLayerId)
    assert.equal(line.reproducible, true, targetLayerId)
    assert.equal(line.productionOutputAllowed, true, targetLayerId)
    assert.equal(line.targetLayerId, targetLayerId)
    assert.equal(line.preview?.targetLayerId, targetLayerId)
    assert.equal(line.preview?.placement.layerId, targetLayerId)
    assert.ok(line.preview?.layers.some((layer) => layer.layerId === targetLayerId))
    assert.ok(line.itemFit?.layers.some((layer) => layer.layerId === targetLayerId))
    const order = evaluateWorkshopOrder({
      shopId: SHOP_A,
      orderId: 'order-long-target',
      confirmedBy: 'operator-mia',
      confirmedAt: '2026-12-30T12:30:00.000Z',
      lines: [{ shopId: SHOP_A, ...fixture }],
    })
    assert.equal(order.status, 'ready')
    assert.equal(order.productionOutputAllowed, true)
    assert.equal(order.lines[0].targetLayerId, targetLayerId)
  }
})

test('service evaluator accepts U+0085 NEL finish IDs/names while ECMAScript-blank finishes fail validation', () => {
  const nel = '\u0085'
  const nelDraft = submissionDraft((draft) => {
    draft.finishes = [{ id: nel, name: nel, color: '#A9B4C0' }]
  })
  const nelVariant = submissionVariant(nelDraft, nel)
  const fixture = workshopLineFixture({ variant: nelVariant, finishId: nel, name: 'ALPHA 56' })
  const line = evaluate(fixture)
  assert.deepEqual(line.reproductionIssues, [])
  assert.equal(line.reproducible, true)
  assert.equal(line.productionOutputAllowed, true)
  assert.equal(line.finishId, nel)
  assert.deepEqual(line.finish, { id: nel, name: nel, color: '#A9B4C0' })
  const order = evaluateWorkshopOrder({
    shopId: SHOP_A,
    orderId: 'order-nel-finish',
    confirmedBy: 'operator-mia',
    confirmedAt: '2026-12-30T12:30:00.000Z',
    lines: [{ shopId: SHOP_A, ...fixture }],
  })
  assert.equal(order.status, 'ready')
  assert.equal(order.productionOutputAllowed, true)

  const blankFinishes = [
    ' ',
    '\t',
    '\n',
    '\r',
    '\u000B',
    '\u000C',
    '\u00A0',
    '\u1680',
    '\u2000',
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
  for (const blank of blankFinishes) {
    const blankDraft = submissionDraft((draft) => {
      draft.finishes = [{ id: blank, name: 'Blank finish', color: '#A9B4C0' }]
    })
    const blankVariant = submissionVariant(blankDraft, blank)
    const request = parseShopperSubmissionRequest(
      submissionBody({
        sessionId: fixture.binding.sessionId,
        revisionId: fixture.binding.revisionId,
        targetLayerId: 'caption',
        name: 'ALPHA 56',
        finishId: blank,
      }),
    )
    assert.throws(
      () =>
        prepareShopperSubmission({
          request,
          revision: pinnedRevisionData(blankVariant),
        }),
      (error: unknown) =>
        error instanceof ShopperSubmissionError &&
        error.statusCode === 422 &&
        error.code === 'submission_invalid',
      `blank finish ${JSON.stringify(blank)} must fail validation`,
    )
  }
})

test('service evaluator accepts a ready SVG layer with 2001 preview paths within budget', () => {
  const manyPaths = Array.from(
    { length: 2001 },
    (_, index) => `M${-10 + (index % 20)} ${-90 + (Math.floor(index / 20) % 8)}h1v1h-1z`,
  )
  const variant = submissionVariant(
    submissionDraft((draft) => {
      draft.startingLayers.push({
        layer: {
          id: 'many-paths',
          type: 'svg',
          name: 'Many paths',
          color: '#FFFFFF',
          rotation: 0,
          x: 0,
          y: 0,
          scale: 1,
          paths: manyPaths,
        },
        permissions: { move: false, rotate: false, resize: false, bend: false },
      })
    }),
  )
  const fixture = workshopLineFixture({ variant, name: 'ALPHA 56' })
  const manyPrepared = fixture.prepared.preview.layers.find((layer) => layer.layerId === 'many-paths')
  assert.equal(manyPrepared?.paths.length, 2001)
  const line = evaluate(fixture)
  assert.deepEqual(line.reproductionIssues, [])
  assert.equal(line.reproducible, true)
  assert.equal(line.productionOutputAllowed, true)
  const manyPreview = line.preview?.layers.find((layer) => layer.layerId === 'many-paths')
  assert.equal(manyPreview?.paths.length, 2001)
  assert.deepEqual(manyPreview?.paths, manyPrepared?.paths)
})

function expectPresetMismatch(
  archived: MerchantVariant,
  label: string,
  mutate: (content: ReturnType<typeof variantContent>) => void,
) {
  const submitted = mutateVariantContent(archived, mutate)
  assert.equal(
    presetInvariantsMatch(parseContent(archived), submitted),
    false,
    `${label} must be rejected as preset_mismatch`,
  )
}

function expectPresetMatch(
  archived: MerchantVariant,
  label: string,
  mutate: (content: ReturnType<typeof variantContent>) => void,
) {
  const submitted = mutateVariantContent(archived, mutate)
  assert.equal(
    presetInvariantsMatch(parseContent(archived), submitted),
    true,
    `${label} must remain reproducible`,
  )
}

test('preset invariants allow only documented shopper edits and reject immutable changes', () => {
  const archived = submissionVariant()
  const locked = submissionVariant(
    submissionDraft((_draft, _caption, entry) => {
      entry.permissions = { move: false, rotate: false, resize: false, bend: false }
    }),
  )
  const editable = editableLayersFixture().variant
  const inside = machineFixture('inside').variant
  const archivedParsed = parseContent(archived)

  // Allowed shopper-mutable fields within permissions.
  expectPresetMatch(archived, 'wording', (content) => {
    const layer = content.preset.startingLayers[0].layer
    if (layer.type !== 'text') throw new Error('expected text')
    layer.text = 'OTHER 56'
  })
  expectPresetMatch(archived, 'offered font', (content) => {
    const layer = content.preset.startingLayers[0].layer
    if (layer.type !== 'text') throw new Error('expected text')
    layer.font = 'Oswald'
  })
  expectPresetMatch(archived, 'move', (content) => {
    const layer = content.preset.startingLayers[0].layer
    layer.x = 5
    layer.y = -80
  })
  expectPresetMatch(archived, 'rotate', (content) => {
    content.preset.startingLayers[0].layer.rotation = 12
  })
  expectPresetMatch(archived, 'bend', (content) => {
    const layer = content.preset.startingLayers[0].layer
    if (layer.type !== 'text') throw new Error('expected text')
    layer.curved = false
    layer.direction = 'down'
    layer.radius = 80
  })
  expectPresetMatch(archived, 'offered finish', (content) => {
    content.finishId = 'black'
  })
  expectPresetMatch(archived, 'combined shopper edits', (content) => {
    content.finishId = 'black'
    const layer = content.preset.startingLayers[0].layer
    if (layer.type !== 'text') throw new Error('expected text')
    layer.text = 'EDITED'
    layer.font = 'Roboto Slab'
    layer.x = 2
    layer.y = -84
    layer.rotation = 3
    layer.radius = 82
  })
  expectPresetMatch(editable, 'editable text resize', (content) => {
    const layer = content.preset.startingLayers[0].layer
    if (layer.type !== 'text') throw new Error('expected text')
    layer.size = 11
  })
  expectPresetMatch(editable, 'editable drawing transforms', (content) => {
    const entry = content.preset.startingLayers.find((item) => item.layer.id === 'sketch')
    if (!entry || entry.layer.type !== 'drawing') throw new Error('expected sketch')
    entry.layer.x = 31
    entry.layer.y = -79
    entry.layer.rotation = 5
    entry.layer.scale = 0.9
  })
  expectPresetMatch(editable, 'editable svg transforms', (content) => {
    const entry = content.preset.startingLayers.find((item) => item.layer.id === 'mark')
    if (!entry || entry.layer.type !== 'svg') throw new Error('expected mark')
    entry.layer.x = 1
    entry.layer.y = -84
    entry.layer.rotation = 4
    entry.layer.scale = 1.1
  })

  // Forbidden immutable changes across every preset surface.
  expectPresetMismatch(archived, 'sector angle', (content) => {
    if (!content.preset.sector) throw new Error('expected sector')
    content.preset.sector.angle = 15
  })
  expectPresetMismatch(archived, 'sector radii/sweep', (content) => {
    if (!content.preset.sector) throw new Error('expected sector')
    content.preset.sector.inner = 72
  })
  expectPresetMismatch(archived, 'exclusions', (content) => {
    content.preset.surface.exclusions.push({
      kind: 'Circle',
      points: [
        { x: 20, y: 20 },
        { x: 22, y: 20 },
      ],
    })
  })
  expectPresetMismatch(archived, 'clearance', (content) => {
    content.preset.surface.clearance = 0.75
  })
  expectPresetMismatch(archived, 'reference calibration', (content) => {
    if (!content.preset.surface.reference) throw new Error('expected reference')
    content.preset.surface.reference.mm = 120
  })
  expectPresetMismatch(archived, 'photo metadata', (content) => {
    if (!content.preset.surface.photo) throw new Error('expected photo')
    content.preset.surface.photo.name = 'other.png'
  })
  expectPresetMismatch(archived, 'markingField addition', (content) => {
    content.preset.markingField = { x: 0, y: -88, width: 80, height: 40, mode: 'fixed' }
  })
  expectPresetMismatch(inside, 'markingField change', (content) => {
    if (!content.preset.markingField) throw new Error('expected field')
    content.preset.markingField.x = 1
  })
  expectPresetMismatch(archived, 'fixedArt', (content) => {
    const art = content.preset.fixedArt[0]
    if (!art || art.type !== 'svg') throw new Error('expected fixed svg')
    art.paths = ['M-5 -1H5V1H-5Z']
  })
  expectPresetMismatch(archived, 'finishes list change', (content) => {
    content.preset.finishes[0].name = 'Renamed finish'
  })
  expectPresetMismatch(archived, 'finishes removal', (content) => {
    content.preset.finishes.pop()
  })
  expectPresetMismatch(archived, 'finishes addition', (content) => {
    content.preset.finishes.push({ id: 'gold', name: 'Gold', color: '#D4AF37' })
  })
  expectPresetMismatch(archived, 'finish not offered by A', (content) => {
    content.finishId = 'gold'
  })
  expectPresetMismatch(archived, 'permissions', (content) => {
    content.preset.startingLayers[0].permissions.move = false
  })
  expectPresetMismatch(archived, 'caption rules maxLength', (content) => {
    const entry = content.preset.startingLayers[0]
    if (!entry.caption) throw new Error('expected caption rules')
    entry.caption.maxLength = 17
  })
  expectPresetMismatch(archived, 'caption rules fonts', (content) => {
    const entry = content.preset.startingLayers[0]
    if (!entry.caption) throw new Error('expected caption rules')
    entry.caption.fonts = ['Inter']
  })
  expectPresetMismatch(archived, 'caption required flag', (content) => {
    const entry = content.preset.startingLayers[0]
    if (!entry.caption) throw new Error('expected caption rules')
    entry.caption.required = false
  })
  expectPresetMismatch(editable, 'layerOrder', (content) => {
    content.preset.layerOrder = ['sketch', 'mark', 'caption', 'fixed-mark']
  })
  expectPresetMismatch(archived, 'provenance note', (content) => {
    const value = content.preset.provenance.clearance
    if (!value) throw new Error('expected clearance provenance')
    value.note = 'Changed provenance note'
  })
  expectPresetMismatch(archived, 'provenance new key', (content) => {
    content.preset.provenance.extra = { basis: 'user-chosen', note: 'Added' }
  })
  expectPresetMismatch(archived, 'unnamedProvenance', (content) => {
    content.preset.unnamedProvenance = [{ basis: 'user-chosen', note: 'Unnamed' }]
  })
  expectPresetMismatch(archived, 'variant identity', (content) => {
    content.preset.variant.name = 'Renamed variant'
  })
  expectPresetMismatch(archived, 'face identity', (content) => {
    content.preset.face.name = 'Other face'
  })
  expectPresetMismatch(archived, 'text spacing', (content) => {
    const layer = content.preset.startingLayers[0].layer
    if (layer.type !== 'text') throw new Error('expected text')
    layer.spacing = 1.2
  })
  expectPresetMismatch(archived, 'text color', (content) => {
    content.preset.startingLayers[0].layer.color = '#123456'
  })
  expectPresetMismatch(archived, 'text layer id', (content) => {
    content.preset.startingLayers[0].layer.id = 'caption-2'
  })
  expectPresetMismatch(archived, 'unoffered bundled font', (content) => {
    const layer = content.preset.startingLayers[0].layer
    if (layer.type !== 'text') throw new Error('expected text')
    layer.font = 'Caveat'
  })
  expectPresetMismatch(locked, 'locked move', (content) => {
    const layer = content.preset.startingLayers[0].layer
    layer.x = 5
  })
  expectPresetMismatch(locked, 'locked rotate', (content) => {
    content.preset.startingLayers[0].layer.rotation = 10
  })
  expectPresetMismatch(locked, 'locked resize', (content) => {
    const layer = content.preset.startingLayers[0].layer
    if (layer.type !== 'text') throw new Error('expected text')
    layer.size = 11
  })
  expectPresetMismatch(locked, 'locked bend', (content) => {
    const layer = content.preset.startingLayers[0].layer
    if (layer.type !== 'text') throw new Error('expected text')
    layer.radius = 80
  })
  expectPresetMismatch(editable, 'drawing lines immutable', (content) => {
    const entry = content.preset.startingLayers.find((item) => item.layer.id === 'sketch')
    if (!entry || entry.layer.type !== 'drawing') throw new Error('expected sketch')
    entry.layer.lines = [
      [
        { x: -3, y: 0 },
        { x: 3, y: 0 },
      ],
    ]
  })
  expectPresetMismatch(editable, 'drawing pen immutable', (content) => {
    const entry = content.preset.startingLayers.find((item) => item.layer.id === 'sketch')
    if (!entry || entry.layer.type !== 'drawing') throw new Error('expected sketch')
    entry.layer.pen = 3
  })
  expectPresetMismatch(editable, 'drawing name immutable', (content) => {
    const entry = content.preset.startingLayers.find((item) => item.layer.id === 'sketch')
    if (!entry || entry.layer.type !== 'drawing') throw new Error('expected sketch')
    entry.layer.name = 'Renamed sketch'
  })
  expectPresetMismatch(editable, 'drawing color immutable', (content) => {
    const entry = content.preset.startingLayers.find((item) => item.layer.id === 'sketch')
    if (!entry || entry.layer.type !== 'drawing') throw new Error('expected sketch')
    entry.layer.color = '#ABCDEF'
  })
  expectPresetMismatch(editable, 'drawing id immutable', (content) => {
    const entry = content.preset.startingLayers.find((item) => item.layer.id === 'sketch')
    if (!entry || entry.layer.type !== 'drawing') throw new Error('expected sketch')
    entry.layer.id = 'sketch-2'
  })
  expectPresetMismatch(editable, 'svg paths immutable', (content) => {
    const entry = content.preset.startingLayers.find((item) => item.layer.id === 'mark')
    if (!entry || entry.layer.type !== 'svg') throw new Error('expected mark')
    entry.layer.paths = ['M-6 -1H6V1H-6Z']
  })
  expectPresetMismatch(editable, 'svg sourceSvg immutable', (content) => {
    const entry = content.preset.startingLayers.find((item) => item.layer.id === 'mark')
    if (!entry || entry.layer.type !== 'svg') throw new Error('expected mark')
    entry.layer.sourceSvg = '<svg><path d="M-6 -1H6V1H-6Z"/></svg>'
  })
  expectPresetMismatch(editable, 'svg name immutable', (content) => {
    const entry = content.preset.startingLayers.find((item) => item.layer.id === 'mark')
    if (!entry || entry.layer.type !== 'svg') throw new Error('expected mark')
    entry.layer.name = 'Renamed mark'
  })
  expectPresetMismatch(editable, 'svg color immutable', (content) => {
    const entry = content.preset.startingLayers.find((item) => item.layer.id === 'mark')
    if (!entry || entry.layer.type !== 'svg') throw new Error('expected mark')
    entry.layer.color = '#ABCDEF'
  })
  expectPresetMismatch(editable, 'starting layer order', (content) => {
    const [first, ...rest] = content.preset.startingLayers
    content.preset.startingLayers = [...rest, first]
  })

  // Top-level variant kind/version/units are immutable even when bypassing parse.
  for (const field of ['kind', 'version', 'units'] as const) {
    const forged = structuredClone(archivedParsed) as unknown as Record<string, unknown>
    forged[field] = field === 'units' ? 'in' : field === 'version' ? 2 : 'other'
    assert.equal(
      presetInvariantsMatch(archivedParsed, forged as unknown as MerchantVariant),
      false,
      `top-level ${field} must be immutable`,
    )
  }
})

test('submission shape, hash, finish, raw text and timestamp mismatches map to submission_invalid', () => {
  const base = workshopLineFixture({ callerAssets: [workshopMarkAsset()] })
  const invalidCases: Array<[string, (submission: WorkshopStoredSubmission) => void]> = [
    [
      'content hash mismatch',
      (submission) => {
        submission.contentSha256 = 'f'.repeat(64)
      },
    ],
    [
      'uppercase content hash',
      (submission) => {
        submission.contentSha256 = submission.contentSha256.toUpperCase()
      },
    ],
    [
      'finish name snapshot mismatch',
      (submission) => {
        submission.finish = { id: 'satin', name: 'Wrong finish', color: '#A9B4C0' }
      },
    ],
    [
      'finish extra key',
      (submission) => {
        submission.finish = { id: 'satin', name: 'Satin silver', extra: 'no' }
      },
    ],
    [
      'preview shape invalid',
      (submission) => {
        const preview = submission.preview as Record<string, unknown>
        delete preview.placement
      },
    ],
    [
      'fit shape invalid',
      (submission) => {
        const fit = submission.fit as { machine: { advisory: boolean } }
        fit.machine.advisory = false
      },
    ],
    [
      'NUL in name',
      (submission) => {
        submission.name = 'BAD\u0000NAME'
      },
    ],
    [
      'unpaired surrogate in name',
      (submission) => {
        submission.name = 'BAD\uD800NAME'
      },
    ],
    [
      'invalid timestamp',
      (submission) => {
        submission.createdAt = 'not-a-time'
      },
    ],
    [
      'NUL in target layer',
      (submission) => {
        submission.targetLayerId = 'bad\u0000target'
      },
    ],
  ]
  for (const [label, mutate] of invalidCases) {
    const submission = structuredClone(base.submission)
    mutate(submission)
    const line = evaluate(base, { submission })
    assert.ok(
      line.reproductionIssues.includes('submission_invalid'),
      `${label}: ${JSON.stringify(line.reproductionIssues)}`,
    )
    assert.equal(line.reproducible, false, label)
  }

  const badFinishContent = structuredClone(base.submission)
  const content = badFinishContent.content as { finishId: string }
  content.finishId = 'black'
  badFinishContent.contentSha256 = contentDigest(content)
  const finishLine = evaluate(base, { submission: badFinishContent })
  assert.ok(finishLine.reproductionIssues.includes('submission_invalid'))
  assert.equal(finishLine.reproducible, false)

  // Reordered keys are canonical-equivalent and remain reproducible.
  const reordered = structuredClone(base)
  reordered.submission = {
    ...base.submission,
    content: Object.fromEntries(Object.entries(base.submission.content as object).reverse()),
  }
  const reorderedLine = evaluate(reordered)
  assert.deepEqual(reorderedLine.reproductionIssues, [])
  assert.equal(reorderedLine.reproducible, true)
})

test('geometry_mismatch is reported for altered paths, bounds, placement, item fit and machine fit', () => {
  const base = workshopLineFixture()
  const mutations: Array<[string, (submission: WorkshopStoredSubmission) => void]> = [
    [
      'paths',
      (submission) => {
        const preview = submission.preview as { layers: Array<{ paths: string[] }> }
        preview.layers[0].paths = ['M0 0L2 2Z']
      },
    ],
    [
      'preview bounds',
      (submission) => {
        const preview = submission.preview as {
          layers: Array<{ bounds: { x: number } }>
        }
        preview.layers[0].bounds.x += 0.5
      },
    ],
    [
      'preview layer error',
      (submission) => {
        const preview = submission.preview as { layers: Array<{ error: string }> }
        preview.layers[0].error = 'forged preview error'
      },
    ],
    [
      'placement',
      (submission) => {
        const preview = submission.preview as { placement: { x: number } }
        preview.placement.x += 1
      },
    ],
    [
      'preview layer validity',
      (submission) => {
        const preview = submission.preview as { layers: Array<{ valid: boolean }> }
        preview.layers[0].valid = false
      },
    ],
    [
      'preview name',
      (submission) => {
        const preview = submission.preview as { name: string }
        preview.name = 'OTHER NAME'
      },
    ],
    [
      'preview target layer',
      (submission) => {
        const preview = submission.preview as { targetLayerId: string }
        preview.targetLayerId = 'other'
      },
    ],
    [
      'fit outside count',
      (submission) => {
        const fit = submission.fit as { layers: Array<{ outsideCount: number }> }
        fit.layers[0].outsideCount = 2
      },
    ],
    [
      'fit bounds',
      (submission) => {
        const fit = submission.fit as { layers: Array<{ bounds: { width: number } }> }
        fit.layers[0].bounds.width += 1
      },
    ],
    [
      'fit blockers',
      (submission) => {
        const fit = submission.fit as { blockers: unknown[] }
        fit.blockers = [{ code: 'blank' }]
      },
    ],
    [
      'fit affected letters',
      (submission) => {
        const fit = submission.fit as { affectedLetters: unknown[] }
        fit.affectedLetters = [{ layerId: 'caption', index: 0, char: 'A', outside: 'M0 0Z' }]
      },
    ],
    [
      'fit machine status',
      (submission) => {
        const fit = submission.fit as { machine: { status: string } }
        fit.machine.status = 'inside'
      },
    ],
  ]
  for (const [label, mutate] of mutations) {
    const submission = structuredClone(base.submission)
    mutate(submission)
    const line = evaluate(base, { submission })
    assert.deepEqual(line.reproductionIssues, ['geometry_mismatch'], label)
    assert.equal(line.reproducible, false, label)
    assert.equal(line.productionOutputAllowed, false, label)
  }
})

test('evaluator accepts allowed shopper edits and rejects altered immutable preset fields', () => {
  const editable = editableLayersFixture().variant
  const allowed = workshopLineFixture({
    variant: editable,
    name: 'EDITED',
    finishId: 'black',
    edits: [
      { type: 'font', layerId: 'caption', font: 'Oswald' },
      { type: 'move', layerId: 'caption', x: 2, y: -84 },
      { type: 'rotate', layerId: 'caption', rotation: 5 },
      { type: 'resize', layerId: 'sketch', scale: 0.9 },
      { type: 'move', layerId: 'mark', x: 1, y: -84 },
    ],
  })
  assert.deepEqual(evaluate(allowed).reproductionIssues, [])
  assert.equal(evaluate(allowed).reproducible, true)

  const forbidden = workshopLineFixture()
  const submission = structuredClone(forbidden.submission)
  const content = submission.content as {
    preset: { startingLayers: Array<{ permissions: { move: boolean } }> }
  }
  content.preset.startingLayers[0].permissions.move = false
  submission.content = content
  submission.contentSha256 = contentDigest(content)
  const line = evaluate(forbidden, { submission })
  assert.deepEqual(line.reproductionIssues, ['preset_mismatch'])
  assert.equal(line.reproducible, false)
})

test('multi-line orders aggregate hold/ready status, sort by code units and keep good lines visible', () => {
  const fixtures = ['line-2', 'B-line', 'line-10', 'a-line'].map((orderLineId, index) =>
    workshopLineFixture({
      orderLineId,
      submissionId: `3333333${index}-4444-4555-8666-777777777777`,
      sessionId: `1111111${index}-2222-4333-8444-555555555555`,
      revisionId: `2222222${index}-3333-4444-8555-666666666666`,
    }),
  )
  for (const fixture of fixtures) assert.deepEqual(evaluate(fixture).reproductionIssues, [])

  const ready = evaluateWorkshopOrder({
    shopId: SHOP_A,
    orderId: 'order-ready',
    confirmedBy: 'operator-mia',
    confirmedAt: '2026-12-30T12:30:00.000Z',
    lines: fixtures.map((fixture) => ({ shopId: SHOP_A, ...fixture })),
  })
  assert.equal(ready.status, 'ready')
  assert.equal(ready.productionOutputAllowed, true)
  assert.equal(ready.machineReviewRequired, false)
  assert.deepEqual(
    ready.lines.map((line) => line.orderLineId),
    ['B-line', 'a-line', 'line-10', 'line-2'],
  )
  assert.ok(ready.lines.every((line) => line.reproducible && line.productionOutputAllowed))

  const heldFixtures = fixtures.map((fixture, index) =>
    index === 2 ? { ...fixture, submission: null } : fixture,
  )
  const held = evaluateWorkshopOrder({
    shopId: SHOP_A,
    orderId: 'order-held',
    confirmedBy: 'operator-mia',
    confirmedAt: '2026-12-30T12:30:00.000Z',
    lines: heldFixtures.map((fixture) => ({ shopId: SHOP_A, ...fixture })),
  })
  assert.equal(held.status, 'hold_review')
  assert.equal(held.productionOutputAllowed, false)
  assert.equal(held.machineReviewRequired, false)
  const byId = new Map(held.lines.map((line) => [line.orderLineId, line]))
  assert.equal(byId.get('line-10')?.reproducible, false)
  assert.equal(byId.get('line-10')?.productionOutputAllowed, false)
  assert.deepEqual(byId.get('line-10')?.reproductionIssues, ['submission_missing'])
  for (const id of ['B-line', 'a-line', 'line-2']) {
    assert.equal(byId.get(id)?.reproducible, true, id)
    assert.equal(byId.get(id)?.productionOutputAllowed, true, id)
    assert.deepEqual(byId.get(id)?.reproductionIssues, [], id)
  }

  const empty = evaluateWorkshopOrder({
    shopId: SHOP_A,
    orderId: 'order-empty',
    confirmedBy: 'operator-mia',
    confirmedAt: '2026-12-30T12:30:00.000Z',
    lines: [],
  })
  assert.equal(empty.status, 'hold_review')
  assert.equal(empty.productionOutputAllowed, false)
  assert.equal(empty.machineReviewRequired, false)
  assert.deepEqual(empty.lines, [])

  const outside = workshopLineFixture({
    orderLineId: 'line-outside',
    variant: machineFixture('outside').variant,
  })
  const heldWithMachine = evaluateWorkshopOrder({
    shopId: SHOP_A,
    orderId: 'order-held-machine',
    confirmedBy: 'operator-mia',
    confirmedAt: '2026-12-30T12:30:00.000Z',
    lines: [
      { shopId: SHOP_A, ...outside },
      { shopId: SHOP_A, ...fixtures[0], submission: null },
    ],
  })
  assert.equal(heldWithMachine.status, 'hold_review')
  assert.equal(heldWithMachine.productionOutputAllowed, false)
  assert.equal(heldWithMachine.machineReviewRequired, true)
})

test('shared submissionProjection produces identical fit and preview to submission creation', () => {
  const cases: Array<{
    label: string
    variant: MerchantVariant
    request: Record<string, unknown>
  }> = [
    {
      label: 'default wording-only',
      variant: submissionVariant(),
      request: { name: 'ALPINE 56', finishId: 'satin' },
    },
    {
      label: 'edited font/move/bend/finish',
      variant: submissionVariant(),
      request: {
        name: 'Cafe\u0301 56',
        finishId: 'black',
        edits: [
          { type: 'font', layerId: 'caption', font: 'Oswald' },
          { type: 'move', layerId: 'caption', x: 1, y: -85 },
          { type: 'bend', layerId: 'caption', curved: true, direction: 'down', radius: 80 },
        ],
      },
    },
    {
      label: 'editable layers',
      variant: editableLayersFixture().variant,
      request: {
        name: 'ALPINE',
        finishId: 'satin',
        edits: [
          { type: 'rotate', layerId: 'caption', rotation: 5 },
          { type: 'move', layerId: 'mark', x: 1, y: -84 },
          { type: 'resize', layerId: 'sketch', scale: 0.9 },
        ],
      },
    },
    {
      label: 'drawing with exclusion',
      variant: exclusionDrawingFixture().variant,
      request: {
        name: 'ALPINE',
        finishId: 'satin',
        edits: [
          { type: 'move', layerId: 'sketch', x: 45, y: -80 },
          { type: 'resize', layerId: 'sketch', scale: 0.75 },
        ],
      },
    },
    {
      label: 'machine inside',
      variant: machineFixture('inside').variant,
      request: { name: 'ALPINE 56', finishId: 'satin' },
    },
    {
      label: 'machine outside conflict',
      variant: machineFixture('outside').variant,
      request: { name: 'ALPINE 56', finishId: 'satin' },
    },
  ]

  for (const entry of cases) {
    const revision = pinnedRevisionData(entry.variant)
    const request = parseShopperSubmissionRequest(
      submissionBody({
        sessionId: '11111111-2222-4333-8444-555555555555',
        revisionId: '22222222-3333-4444-8555-666666666666',
        ...entry.request,
      }),
    )
    const prepared = prepareShopperSubmission({ request, revision })
    const fixture = workshopLineFixture({
      variant: entry.variant,
      name: typeof entry.request.name === 'string' ? entry.request.name : 'ALPINE',
      finishId: typeof entry.request.finishId === 'string' ? entry.request.finishId : 'satin',
      edits: Array.isArray(entry.request.edits)
        ? (entry.request.edits as Array<Record<string, unknown>>)
        : [],
    })
    assert.deepEqual(fixture.prepared.fit, prepared.fit, entry.label)
    assert.deepEqual(fixture.prepared.preview, prepared.preview, entry.label)

    const parsed = parseMerchantVariant(structuredClone(prepared.content))
    const fonts = resolvePinnedRevisionFonts({
      families: usedBundledFontFamilies(parsed),
      assets: revision.assets,
      manifest: revision.manifest,
      mediaTypes: revision.mediaTypes,
    })
    const session = createShopperSession(parsed)
    const validation = validateShopperSubmission(session, {
      fonts,
      nameLayerId: request.targetLayerId,
      name: request.name,
    })
    const snapshot = createShopperSubmissionSnapshot(session, {
      nameLayerId: request.targetLayerId,
      name: request.name,
    })
    assert.ok(validation.valid, entry.label)
    const projectedFit = buildFit(parsed.preset, validation, [])
    const projectedPreview = buildSubmissionPreview({
      targetLayerId: request.targetLayerId,
      name: request.name,
      placement: snapshot.placement,
      validation,
    })
    assert.deepEqual(projectedFit, prepared.fit, entry.label)
    assert.deepEqual(projectedPreview, prepared.preview, entry.label)
    assert.deepEqual(fixture.prepared.fit, projectedFit, entry.label)
    assert.deepEqual(fixture.prepared.preview, projectedPreview, entry.label)
    assert.equal(canonicalJson(projectedFit), canonicalJson(prepared.fit), entry.label)
    assert.equal(canonicalJson(projectedPreview), canonicalJson(prepared.preview), entry.label)
    const line = evaluate(fixture)
    assert.deepEqual(line.reproductionIssues, [], entry.label)
    assert.deepEqual(
      line.itemFit,
      {
        valid: projectedFit.valid,
        blockers: projectedFit.blockers,
        affectedLetters: projectedFit.affectedLetters,
        layers: projectedFit.layers,
      },
      entry.label,
    )
    assert.deepEqual(line.preview, projectedPreview, entry.label)
    assert.deepEqual(line.machineFit, projectedFit.machine, entry.label)
  }
})
