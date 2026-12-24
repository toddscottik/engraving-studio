import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import paper from 'paper'
import { PinnedRevisionFontError, resolvePinnedRevisionFonts } from '../../server/pinnedFonts.ts'
import { requiredBundledFontFamilies } from '../../server/publication.ts'
import {
  prepareShopperSubmission,
  parseShopperSubmissionRequest,
  ShopperSubmissionError,
  type PinnedRevisionData,
  type SubmissionFit,
  type ShopperSubmissionRequest,
} from '../../server/submissions.ts'
import { measure, type FontName, type Fonts, type Layer } from '../../src/geometry/geometry.ts'
import { draftLayers } from '../../src/merchant/draft.ts'
import { validateShopperSubmission } from '../../src/shopper/fit.ts'
import { evaluateShopperEditDetailed, type ShopperEditRejectionReason } from '../../src/shopper/rules.ts'
import { createShopperSession } from '../../src/shopper/session.ts'
import { contentDigest, sha256Hex } from './helpers.ts'
import {
  browserValidateRequest,
  changedInterRevisionData,
  exclusionDrawingFixture,
  editableLayersFixture,
  fixtureRevisionId,
  fixtureSessionId,
  lockedFixture,
  longNameFixture,
  machineFixture,
  pinnedRevisionData,
  rawNfcName,
  rawNfdName,
  submissionBody,
  submissionDraft,
  submissionVariant,
} from './submission-fixtures.ts'

const rawSfntFont = readFileSync(
  new URL(
    '../../node_modules/playwright-core/lib/vite/dashboard/assets/codicon-DCmgc-ay.ttf',
    import.meta.url,
  ),
)
const woff2Font = readFileSync(
  new URL('../../node_modules/@fontsource/inter/files/inter-latin-600-normal.woff2', import.meta.url),
)

function expectSubmissionError(run: () => unknown, statusCode: number, code: string): ShopperSubmissionError {
  try {
    run()
  } catch (error) {
    assert.ok(error instanceof ShopperSubmissionError, `Unexpected error: ${String(error)}`)
    assert.equal(error.statusCode, statusCode)
    assert.equal(error.code, code)
    assert.equal(error.responseBody.error, code)
    return error
  }
  assert.fail(`Expected ShopperSubmissionError ${statusCode} ${code}`)
}

function parsedRequest(overrides: Record<string, unknown> = {}): ShopperSubmissionRequest {
  return parseShopperSubmissionRequest(submissionBody(overrides))
}

function fontsForRevision(
  revision: PinnedRevisionData,
  families: readonly FontName[] = ['Inter', 'Oswald', 'Roboto Slab'],
) {
  return resolvePinnedRevisionFonts({
    families,
    assets: revision.assets,
    manifest: revision.manifest,
    mediaTypes: revision.mediaTypes,
  })
}

function expectedFitLayers(validation: ReturnType<typeof validateShopperSubmission>) {
  return validation.measured.map((row) => ({
    layerId: row.layer.id,
    type: row.layer.type,
    valid: row.valid,
    error: row.error,
    outsideCount: row.outside.length,
    bounds: row.bounds
      ? {
          x: row.bounds.x,
          y: row.bounds.y,
          width: row.bounds.width,
          height: row.bounds.height,
        }
      : null,
  }))
}

function expectedPreviewLayers(validation: ReturnType<typeof validateShopperSubmission>) {
  return validation.measured.map((row) => ({
    layerId: row.layer.id,
    type: row.layer.type,
    paths: row.paths,
    bounds: row.bounds
      ? {
          x: row.bounds.x,
          y: row.bounds.y,
          width: row.bounds.width,
          height: row.bounds.height,
        }
      : null,
    baseline: row.baseline ? { length: row.baseline.length, descent: row.baseline.descent } : null,
    valid: row.valid,
    error: row.error,
  }))
}

function measureFull(layer: Layer, fonts: Fonts) {
  const hugeArea = new paper.Path.Circle(new paper.Point(0, 0), 1000)
  return measure(layer, hugeArea, fonts)
}

function cloneRevision(revision: PinnedRevisionData): {
  content: unknown
  assets: Array<{
    name: string
    sha256: string
    byteLength: number
    mediaType: string
    bytes: Buffer
  }>
  manifest: Record<string, string>
  mediaTypes: Record<string, string>
} {
  return {
    content: revision.content,
    assets: revision.assets.map((asset) => ({
      ...asset,
      bytes: Buffer.from(asset.bytes),
    })),
    manifest: { ...revision.manifest },
    mediaTypes: { ...revision.mediaTypes },
  }
}

function firstAsset(revision: PinnedRevisionData, namePart: string) {
  const asset = revision.assets.find((candidate) => candidate.name.includes(namePart))
  assert.ok(asset, `Missing fixture asset matching ${namePart}`)
  return asset
}

type MutableRevision = ReturnType<typeof cloneRevision>

test('parseShopperSubmissionRequest accepts the strict schema and rejects forged claims, extra fields and nonfinite values', () => {
  const minimal = parseShopperSubmissionRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    targetLayerId: 'caption',
    name: 'ALPINE',
    finishId: 'satin',
  })
  assert.deepEqual(minimal.edits, [])

  const uppercaseIds = parseShopperSubmissionRequest(
    submissionBody({
      sessionId: fixtureSessionId.toUpperCase(),
      revisionId: fixtureRevisionId.toUpperCase(),
      edits: [{ type: 'finish', finishId: 'satin' }],
    }),
  )
  assert.equal(uppercaseIds.sessionId, fixtureSessionId.toUpperCase())
  assert.deepEqual(uppercaseIds.edits, [{ type: 'finish', finishId: 'satin' }])

  const maxEdits = parseShopperSubmissionRequest(
    submissionBody({
      edits: Array.from({ length: 1000 }, () => ({ type: 'finish', finishId: 'satin' })),
    }),
  )
  assert.equal(maxEdits.edits.length, 1000)

  const unknownClaims = [
    'preset',
    'variant',
    'face',
    'valid',
    'blockers',
    'fit',
    'measured',
    'outside',
    'paths',
    'bounds',
    'contentSha256',
    'assetsSha256',
    'hashes',
    'shopId',
    'variantId',
    'content',
    'preview',
    'finish',
    'revision',
  ]
  for (const claim of unknownClaims) {
    const error = expectSubmissionError(
      () => parseShopperSubmissionRequest(submissionBody({ [claim]: { forged: true } })),
      400,
      'invalid_request',
    )
    assert.deepEqual(Object.keys(error.responseBody).sort(), ['error', 'issues'])
    const issues = error.responseBody.issues as Array<{ path: unknown; message: unknown }>
    assert.ok(Array.isArray(issues) && issues.length > 0, claim)
    assert.equal(typeof issues[0].path, 'string')
    assert.equal(typeof issues[0].message, 'string')
    assert.ok((issues[0].message as string).length > 0)
  }

  const capped = expectSubmissionError(
    () =>
      parseShopperSubmissionRequest(
        submissionBody({
          edits: Array.from({ length: 60 }, () => ({ type: 'unknown' })),
        }),
      ),
    400,
    'invalid_request',
  )
  const cappedIssues = capped.responseBody.issues as unknown[]
  assert.equal(cappedIssues.length, 50)

  const missingFieldCases: Array<Record<string, unknown>> = [
    { sessionId: undefined },
    { revisionId: undefined },
    { targetLayerId: undefined },
    { name: undefined },
    { finishId: undefined },
  ]
  for (const patch of missingFieldCases) {
    const body = submissionBody(patch)
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete body[key]
    }
    expectSubmissionError(() => parseShopperSubmissionRequest(body), 400, 'invalid_request')
  }

  const wrongShapeBodies: unknown[] = [
    null,
    undefined,
    [],
    'request',
    42,
    true,
    submissionBody({ sessionId: 'not-a-uuid' }),
    submissionBody({ sessionId: 7 }),
    submissionBody({ revisionId: '1234' }),
    submissionBody({ revisionId: '00000000-0000-0000-0000-00000000000g' }),
    submissionBody({ targetLayerId: '' }),
    submissionBody({ targetLayerId: 42 }),
    submissionBody({ name: 42 }),
    submissionBody({ name: 'bad\u0000name' }),
    submissionBody({ name: 'bad\uD800name' }),
    submissionBody({ finishId: null }),
    submissionBody({ finishId: 'bad\u0000finish' }),
    submissionBody({ edits: null }),
    submissionBody({ edits: 'none' }),
    submissionBody({ edits: {} }),
    submissionBody({ edits: [null] }),
    submissionBody({ edits: ['move'] }),
    submissionBody({ edits: [{ type: 'unknown', layerId: 'caption' }] }),
    submissionBody({ edits: [{ type: 'move', layerId: 'caption', x: 1, y: 2, extra: true }] }),
    submissionBody({ edits: [{ type: 'move', layerId: 'caption', x: 1 }] }),
    submissionBody({ edits: [{ type: 'move', layerId: 'caption', x: '1', y: 2 }] }),
    submissionBody({ edits: [{ type: 'move', layerId: 'caption', x: Number.NaN, y: 2 }] }),
    submissionBody({ edits: [{ type: 'move', layerId: 'caption', x: 1, y: Infinity }] }),
    submissionBody({ edits: [{ type: 'rotate', layerId: 'caption', rotation: -Infinity }] }),
    submissionBody({ edits: [{ type: 'rotate', layerId: 'caption' }] }),
    submissionBody({ edits: [{ type: 'rotate', layerId: 'caption', rotation: 1, extra: 1 }] }),
    submissionBody({ edits: [{ type: 'resize', layerId: 'caption' }] }),
    submissionBody({ edits: [{ type: 'resize', layerId: 'caption', size: 10, scale: 1 }] }),
    submissionBody({ edits: [{ type: 'resize', layerId: 'caption', size: Infinity }] }),
    submissionBody({ edits: [{ type: 'resize', layerId: 'caption', scale: Number.NaN }] }),
    submissionBody({ edits: [{ type: 'resize', layerId: 'caption', size: 10, extra: 1 }] }),
    submissionBody({
      edits: [{ type: 'bend', layerId: 'caption', curved: 'yes', direction: 'up', radius: 85 }],
    }),
    submissionBody({
      edits: [{ type: 'bend', layerId: 'caption', curved: true, direction: 'left', radius: 85 }],
    }),
    submissionBody({
      edits: [{ type: 'bend', layerId: 'caption', curved: true, direction: 'up', radius: Number.NaN }],
    }),
    submissionBody({
      edits: [{ type: 'bend', layerId: 'caption', curved: true, direction: 'up', radius: 85, extra: 1 }],
    }),
    submissionBody({ edits: [{ type: 'wording', layerId: 'caption', text: 'bad\u0000' }] }),
    submissionBody({ edits: [{ type: 'wording', layerId: 'caption', text: 7 }] }),
    submissionBody({ edits: [{ type: 'wording', layerId: 'caption', text: 'OK', extra: 1 }] }),
    submissionBody({ edits: [{ type: 'font', layerId: 'caption', font: 7 }] }),
    submissionBody({ edits: [{ type: 'font', layerId: 'caption', font: 'Inter', extra: 1 }] }),
    submissionBody({ edits: [{ type: 'finish', finishId: 7 }] }),
    submissionBody({ edits: [{ type: 'finish', finishId: 'satin', extra: 1 }] }),
    submissionBody({
      edits: Array.from({ length: 1001 }, () => ({ type: 'finish', finishId: 'satin' })),
    }),
    JSON.parse('{"__proto__":{"preset":{}}}') as unknown,
  ]
  for (const body of wrongShapeBodies) {
    expectSubmissionError(() => parseShopperSubmissionRequest(body), 400, 'invalid_request')
  }

  const emoji = parseShopperSubmissionRequest(submissionBody({ name: 'RIDE 😀 56' }))
  assert.equal(emoji.name, 'RIDE 😀 56')

  const whitespaceTarget = parseShopperSubmissionRequest(
    submissionBody({ targetLayerId: '   ', edits: [{ type: 'move', layerId: '   ', x: 0, y: -85 }] }),
  )
  assert.equal(whitespaceTarget.targetLayerId, '   ')
  const whitespaceEdit = whitespaceTarget.edits[0]
  assert.ok(whitespaceEdit && whitespaceEdit.type === 'move')
  assert.equal(whitespaceEdit.layerId, '   ')
  const longTargetId = 'x'.repeat(300)
  const longTarget = parseShopperSubmissionRequest(
    submissionBody({
      targetLayerId: longTargetId,
      edits: [{ type: 'move', layerId: longTargetId, x: 0, y: -85 }],
    }),
  )
  assert.equal(longTarget.targetLayerId, longTargetId)
  const longEdit = longTarget.edits[0]
  assert.ok(longEdit && longEdit.type === 'move')
  assert.equal(longEdit.layerId, longTargetId)
})

test('long curved name rejection and short valid name match shared browser validation exactly', () => {
  const { variant, revision, shortName, longName } = longNameFixture()
  const fonts = fontsForRevision(revision)

  const longRequest = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    name: longName,
  })
  const browserLong = browserValidateRequest(variant, longRequest, fonts)
  assert.equal(browserLong.valid, false)
  assert.ok(browserLong.blockers.some((blocker) => blocker.code === 'out-of-area'))
  assert.ok(browserLong.affectedLetters.length > 0)
  assert.ok(
    browserLong.affectedLetters.some((letter) => ['g', 'j', 'p', 'q', 'y'].includes(letter.char)),
    'long name must cross the inner arc with descender letters',
  )
  const longError = expectSubmissionError(
    () => prepareShopperSubmission({ request: longRequest, revision }),
    422,
    'submission_invalid',
  )
  assert.deepEqual(longError.responseBody.blockers, browserLong.blockers)
  const longFit = longError.responseBody.fit as SubmissionFit
  assert.equal(longFit.valid, false)
  assert.deepEqual(longFit.affectedLetters, browserLong.affectedLetters)
  assert.deepEqual(longFit.layers, expectedFitLayers(browserLong))
  assert.deepEqual(longFit.blockers, browserLong.blockers)
  assert.equal(longFit.machine.advisory, true)
  assert.equal(longFit.machine.status, 'unknown')

  const shortRequest = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    name: shortName,
  })
  const prepared = prepareShopperSubmission({ request: shortRequest, revision })
  const browserShort = browserValidateRequest(variant, shortRequest, fonts)
  assert.equal(browserShort.valid, true, JSON.stringify(browserShort.blockers))
  assert.deepEqual(prepared.fit.blockers, [])
  assert.equal(prepared.fit.valid, true)
  assert.deepEqual(prepared.fit.affectedLetters, [])
  assert.deepEqual(prepared.fit.layers, expectedFitLayers(browserShort))
  assert.deepEqual(prepared.preview.layers, expectedPreviewLayers(browserShort))
  assert.equal(prepared.preview.targetLayerId, 'caption')
  assert.equal(prepared.preview.name, shortName)
  assert.equal(prepared.name, shortName)
  assert.equal(prepared.contentSha256, contentDigest(prepared.content))
  assert.equal(prepared.fit.layers.find((layer) => layer.layerId === 'caption')?.outsideCount, 0)
})

test('thick drawing stroke crossing a circular exclusion is rejected unclipped and succeeds when moved and sized inside', () => {
  const { variant, revision } = exclusionDrawingFixture()
  const fonts = fontsForRevision(revision)
  const rejectedRequest = parsedRequest({ sessionId: fixtureSessionId, revisionId: fixtureRevisionId })
  const browserRejected = browserValidateRequest(variant, rejectedRequest, fonts)
  assert.equal(browserRejected.valid, false)
  assert.deepEqual(browserRejected.blockers, [{ code: 'out-of-area', layerId: 'sketch' }])
  const sketchBefore = browserRejected.measured.find((row) => row.layer.id === 'sketch')
  assert.ok(sketchBefore)
  assert.ok(sketchBefore.outside.length > 0, 'stroke must intersect the exclusion')
  const fullBefore = measureFull(sketchBefore.layer, fonts)
  assert.equal(fullBefore.valid, true)
  assert.deepEqual(sketchBefore.paths, fullBefore.paths, 'rejected artwork must not be clipped')

  const error = expectSubmissionError(
    () => prepareShopperSubmission({ request: rejectedRequest, revision }),
    422,
    'submission_invalid',
  )
  assert.deepEqual(error.responseBody.blockers, browserRejected.blockers)
  const rejectedFit = error.responseBody.fit as SubmissionFit
  assert.deepEqual(rejectedFit.blockers, browserRejected.blockers)
  assert.deepEqual(rejectedFit.affectedLetters, [])
  assert.deepEqual(rejectedFit.layers, expectedFitLayers(browserRejected))
  assert.ok((rejectedFit.layers.find((layer) => layer.layerId === 'sketch')?.outsideCount ?? 0) > 0)

  const edits = [
    { type: 'move', layerId: 'sketch', x: 45, y: -80 },
    { type: 'resize', layerId: 'sketch', scale: 0.75 },
  ]
  const acceptedRequest = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    edits,
  })
  const prepared = prepareShopperSubmission({ request: acceptedRequest, revision })
  assert.equal(prepared.fit.valid, true)
  assert.deepEqual(prepared.fit.blockers, [])
  assert.deepEqual(prepared.fit.affectedLetters, [])
  assert.equal(prepared.fit.machine.status, 'unknown')
  const browserAccepted = browserValidateRequest(variant, acceptedRequest, fonts)
  assert.equal(browserAccepted.valid, true, JSON.stringify(browserAccepted.blockers))
  assert.deepEqual(prepared.fit.layers, expectedFitLayers(browserAccepted))
  assert.deepEqual(prepared.preview.layers, expectedPreviewLayers(browserAccepted))
  const sketchPreview = prepared.preview.layers.find((layer) => layer.layerId === 'sketch')
  assert.ok(sketchPreview)
  assert.equal(sketchPreview.paths.length, 1)
  assert.deepEqual(
    sketchPreview.paths,
    browserAccepted.measured.find((row) => row.layer.id === 'sketch')?.paths,
  )
  const movedSketch = draftLayers(prepared.content.preset).find((layer) => layer.id === 'sketch')
  assert.ok(movedSketch)
  assert.equal(movedSketch.type, 'drawing')
  assert.equal(movedSketch.x, 45)
  assert.equal(movedSketch.y, -80)
  assert.equal(movedSketch.scale, 0.75)
  assert.deepEqual(sketchPreview.paths, measureFull(movedSketch, fonts).paths)
  assert.equal(sketchPreview.bounds !== null, true)
})

test('permitted shopper edits are applied in order and reconstructed into content, preview and fit', () => {
  const { variant, revision } = editableLayersFixture()
  const fonts = fontsForRevision(revision)
  const edits = [
    { type: 'move', layerId: 'caption', x: 1, y: -84 },
    { type: 'rotate', layerId: 'caption', rotation: 8 },
    { type: 'resize', layerId: 'caption', size: 9 },
    { type: 'bend', layerId: 'caption', curved: true, direction: 'up', radius: 90 },
    { type: 'font', layerId: 'caption', font: 'Oswald' },
    { type: 'wording', layerId: 'caption', text: 'PEAK' },
    { type: 'move', layerId: 'mark', x: 25, y: -80 },
    { type: 'rotate', layerId: 'mark', rotation: 15 },
    { type: 'resize', layerId: 'mark', scale: 0.8 },
    { type: 'move', layerId: 'sketch', x: 45, y: -80 },
    { type: 'resize', layerId: 'sketch', scale: 0.75 },
    { type: 'finish', finishId: 'black' },
  ]
  const request = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    name: 'ALPINE CLU',
    finishId: 'black',
    edits,
  })
  const prepared = prepareShopperSubmission({ request, revision })
  const browser = browserValidateRequest(variant, request, fonts)
  assert.equal(browser.valid, true, JSON.stringify(browser.blockers))
  assert.equal(prepared.fit.valid, true)
  assert.deepEqual(prepared.fit.blockers, [])
  assert.deepEqual(prepared.fit.affectedLetters, [])
  assert.deepEqual(prepared.fit.layers, expectedFitLayers(browser))
  assert.deepEqual(prepared.preview.layers, expectedPreviewLayers(browser))
  assert.deepEqual(prepared.fit.machine, {
    status: 'unknown',
    advisory: true,
    reviewRequired: false,
  })

  assert.equal(prepared.name, 'ALPINE CLU')
  assert.equal(prepared.finishId, 'black')
  assert.deepEqual(prepared.finish, { id: 'black', name: 'Black oxide', color: '#111111' })
  assert.equal(prepared.content.finishId, 'black')
  assert.equal(prepared.contentSha256, contentDigest(prepared.content))
  assert.equal(prepared.content.kind, 'merchant-variant')
  assert.equal(prepared.content.version, 1)
  assert.equal(prepared.content.units, 'mm')
  assert.equal(prepared.targetLayerId, 'caption')
  assert.deepEqual(prepared.preview.placement, {
    layerId: 'caption',
    x: 1,
    y: -84,
    rotation: 8,
    size: 9,
    curved: true,
    direction: 'up',
    radius: 90,
    spacing: 0.4,
  })

  const layers = draftLayers(prepared.content.preset)
  const caption = layers.find((layer) => layer.id === 'caption')
  assert.ok(caption && caption.type === 'text')
  assert.equal(caption.text, 'ALPINE CLU')
  assert.equal(caption.font, 'Oswald')
  assert.equal(caption.x, 1)
  assert.equal(caption.y, -84)
  assert.equal(caption.rotation, 8)
  assert.equal(caption.size, 9)
  assert.equal(caption.curved, true)
  assert.equal(caption.direction, 'up')
  assert.equal(caption.radius, 90)
  const mark = layers.find((layer) => layer.id === 'mark')
  assert.ok(mark && mark.type === 'svg')
  assert.equal(mark.x, 25)
  assert.equal(mark.y, -80)
  assert.equal(mark.rotation, 15)
  assert.equal(mark.scale, 0.8)
  assert.deepEqual(mark.paths, ['M-5 -1H5V1H-5Z'])
  const sketch = layers.find((layer) => layer.id === 'sketch')
  assert.ok(sketch && sketch.type === 'drawing')
  assert.equal(sketch.x, 45)
  assert.equal(sketch.y, -80)
  assert.equal(sketch.scale, 0.75)
  assert.deepEqual(sketch.lines, [
    [
      { x: -4, y: 0 },
      { x: 4, y: 0 },
    ],
  ])
  assert.deepEqual(
    prepared.content.preset.fixedArt,
    variant.preset.fixedArt,
    'fixed artwork is reconstructed unchanged from the pinned revision',
  )
  assert.deepEqual(prepared.content.preset.surface, variant.preset.surface)
  assert.deepEqual(prepared.content.preset.sector, variant.preset.sector)
  assert.deepEqual(prepared.content.preset.provenance, variant.preset.provenance)
  assert.deepEqual(
    prepared.preview.layers.map((layer) => layer.layerId),
    layers.map((layer) => layer.id),
  )

  const noOpRequest = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    name: 'ALPINE CLUB',
    finishId: 'satin',
    edits: [
      { type: 'move', layerId: 'caption', x: 0, y: -85 },
      { type: 'font', layerId: 'caption', font: 'Inter' },
      { type: 'finish', finishId: 'satin' },
    ],
  })
  const noOp = prepareShopperSubmission({ request: noOpRequest, revision })
  assert.equal(noOp.fit.valid, true)
  assert.deepEqual(noOp.fit.blockers, [])
  assert.deepEqual(noOp.content.preset, variant.preset)
})

test('shared rules reject locked transforms, fixed art, unknown or non-text layers, and unauthorized font, wording or finish choices', () => {
  const { variant, revision } = lockedFixture()

  const rejectedEdits: Array<{
    edit: Record<string, unknown>
    reason: ShopperEditRejectionReason
    layerId?: string
    message?: RegExp
  }> = [
    {
      edit: { type: 'move', layerId: 'caption', x: 1, y: -84 },
      reason: 'permission',
      layerId: 'caption',
      message: /does not permit a move edit/i,
    },
    {
      edit: { type: 'rotate', layerId: 'caption', rotation: 5 },
      reason: 'permission',
      layerId: 'caption',
    },
    {
      edit: { type: 'resize', layerId: 'caption', size: 9 },
      reason: 'permission',
      layerId: 'caption',
    },
    {
      edit: { type: 'bend', layerId: 'caption', curved: true, direction: 'up', radius: 90 },
      reason: 'permission',
      layerId: 'caption',
    },
    {
      edit: { type: 'move', layerId: 'fixed-mark', x: 1, y: -84 },
      reason: 'fixed-art',
      layerId: 'fixed-mark',
      message: /fixed artwork cannot be edited/i,
    },
    {
      edit: { type: 'move', layerId: 'missing-layer', x: 1, y: -84 },
      reason: 'unknown-layer',
      layerId: 'missing-layer',
      message: /does not target a starting layer/i,
    },
    {
      edit: { type: 'bend', layerId: 'sketch', curved: true, direction: 'up', radius: 90 },
      reason: 'unsupported-layer',
      layerId: 'sketch',
      message: /not supported for this layer type/i,
    },
    {
      edit: { type: 'wording', layerId: 'sketch', text: 'PEAK' },
      reason: 'unsupported-layer',
      layerId: 'sketch',
    },
    {
      edit: { type: 'font', layerId: 'sketch', font: 'Inter' },
      reason: 'unsupported-layer',
      layerId: 'sketch',
    },
    {
      edit: { type: 'font', layerId: 'caption', font: 'Caveat' },
      reason: 'font',
      layerId: 'caption',
      message: /bundled caption font/i,
    },
    {
      edit: { type: 'font', layerId: 'caption', font: 'Not A Font' },
      reason: 'font',
      layerId: 'caption',
    },
    {
      edit: { type: 'finish', finishId: 'gold' },
      reason: 'finish',
      message: /finish offered by this preset/i,
    },
  ]

  for (const testCase of rejectedEdits) {
    const request = parsedRequest({
      sessionId: fixtureSessionId,
      revisionId: fixtureRevisionId,
      edits: [testCase.edit],
    })
    const error = expectSubmissionError(
      () => prepareShopperSubmission({ request, revision }),
      422,
      'submission_invalid',
    )
    const blockers = error.responseBody.blockers as Array<{
      code: string
      editIndex?: number
      editType?: string
      reason?: string
      message?: string
      layerId?: string
    }>
    const editBlocker = blockers.find((blocker) => blocker.code === 'edit-rejected')
    assert.ok(editBlocker, JSON.stringify({ edit: testCase.edit, blockers }))
    assert.equal(editBlocker.editIndex, 0)
    assert.equal(editBlocker.editType, String(testCase.edit.type))
    assert.equal(editBlocker.reason, testCase.reason)
    assert.equal(typeof editBlocker.message, 'string')
    assert.ok(editBlocker.message && editBlocker.message.length > 0)
    if (testCase.message) assert.match(editBlocker.message, testCase.message)
    if (testCase.layerId === undefined) {
      assert.equal(Object.hasOwn(editBlocker, 'layerId'), false)
    } else {
      assert.equal(editBlocker.layerId, testCase.layerId)
    }
    const fit = error.responseBody.fit as SubmissionFit
    assert.equal(fit.valid, false)
    assert.ok(fit.blockers.length >= blockers.length)
    assert.equal(fit.machine.status, 'unknown')

    const evaluation = evaluateShopperEditDetailed(
      { preset: createShopperSession(variant).preset, finishId: variant.finishId },
      testCase.edit,
    )
    assert.equal(evaluation.status, 'rejected')
    if (evaluation.status === 'rejected') {
      assert.equal(evaluation.reason, testCase.reason)
      assert.equal(evaluation.layerId, testCase.layerId)
    }
  }

  for (const targetLayerId of ['sketch', 'fixed-mark', 'missing-layer']) {
    const request = parsedRequest({
      sessionId: fixtureSessionId,
      revisionId: fixtureRevisionId,
      targetLayerId,
    })
    const error = expectSubmissionError(
      () => prepareShopperSubmission({ request, revision }),
      422,
      'submission_invalid',
    )
    const blockers = error.responseBody.blockers as Array<{ code: string; layerId?: string }>
    assert.ok(
      blockers.some(
        (blocker) =>
          blocker.code === 'invalid-target' &&
          (targetLayerId === 'missing-layer' || blocker.layerId === targetLayerId),
      ),
      `${targetLayerId}: ${JSON.stringify(blockers)}`,
    )
  }

  for (const finishId of ['gold', '', '   ']) {
    const request = parsedRequest({
      sessionId: fixtureSessionId,
      revisionId: fixtureRevisionId,
      finishId,
    })
    const error = expectSubmissionError(
      () => prepareShopperSubmission({ request, revision }),
      422,
      'submission_invalid',
    )
    assert.deepEqual(error.responseBody.blockers, [{ code: 'finish' }])
    const fit = error.responseBody.fit as SubmissionFit
    assert.equal(fit.valid, false)
  }

  const nfdRequest = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    name: rawNfdName,
  })
  const prepared = prepareShopperSubmission({ request: nfdRequest, revision })
  assert.equal(prepared.name, rawNfdName)
  assert.notEqual(prepared.name, rawNfcName)
  assert.equal(prepared.preview.name, rawNfdName)
  const caption = draftLayers(prepared.content.preset).find((layer) => layer.id === 'caption')
  assert.ok(caption && caption.type === 'text')
  assert.equal(caption.text, rawNfdName)
  assert.notEqual(caption.text, rawNfcName)
  assert.deepEqual(prepared.fit.blockers, [])
  assert.equal(prepared.fit.valid, true)

  for (const blank of ['', '   ', '\t\n ']) {
    const request = parsedRequest({
      sessionId: fixtureSessionId,
      revisionId: fixtureRevisionId,
      name: blank,
    })
    const error = expectSubmissionError(
      () => prepareShopperSubmission({ request, revision }),
      422,
      'submission_invalid',
    )
    assert.ok(
      (error.responseBody.blockers as Array<{ code: string; layerId?: string }>).some(
        (blocker) => blocker.code === 'blank' && blocker.layerId === 'caption',
      ),
      JSON.stringify(error.responseBody.blockers),
    )
  }

  const blankWordingEdit = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    edits: [{ type: 'wording', layerId: 'caption', text: '   ' }],
  })
  const blankEditError = expectSubmissionError(
    () => prepareShopperSubmission({ request: blankWordingEdit, revision }),
    422,
    'submission_invalid',
  )
  assert.ok(
    (blankEditError.responseBody.blockers as Array<{ code: string; reason?: string; layerId?: string }>).some(
      (blocker) =>
        blocker.code === 'edit-rejected' && blocker.reason === 'wording' && blocker.layerId === 'caption',
    ),
    JSON.stringify(blankEditError.responseBody.blockers),
  )

  const overLimit = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    name: 'A'.repeat(19),
  })
  const overLimitError = expectSubmissionError(
    () => prepareShopperSubmission({ request: overLimit, revision }),
    422,
    'submission_invalid',
  )
  assert.ok(
    (overLimitError.responseBody.blockers as Array<{ code: string; layerId?: string }>).some(
      (blocker) => blocker.code === 'over-limit' && blocker.layerId === 'caption',
    ),
    JSON.stringify(overLimitError.responseBody.blockers),
  )

  const overLimitEdit = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    name: 'ALPINE',
    edits: [{ type: 'wording', layerId: 'caption', text: 'A'.repeat(19) }],
  })
  const overLimitEditError = expectSubmissionError(
    () => prepareShopperSubmission({ request: overLimitEdit, revision }),
    422,
    'submission_invalid',
  )
  assert.ok(
    (
      overLimitEditError.responseBody.blockers as Array<{
        code: string
        reason?: string
        layerId?: string
      }>
    ).some(
      (blocker) =>
        blocker.code === 'edit-rejected' &&
        blocker.reason === 'invalid-value' &&
        blocker.layerId === 'caption',
    ),
    JSON.stringify(overLimitEditError.responseBody.blockers),
  )
})

test('edits apply in order and earlier rejected wording is not rescued by a later permitted font edit', () => {
  const draft = submissionDraft((_current, caption, entry) => {
    caption.font = 'Inter'
    entry.caption = { required: true, maxLength: 18, fonts: ['Oswald'] }
  })
  const variant = submissionVariant(draft)
  const revision = pinnedRevisionData(variant)
  const restrictedRequest = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    name: 'PEAK',
    edits: [
      { type: 'wording', layerId: 'caption', text: 'PEAK' },
      { type: 'font', layerId: 'caption', font: 'Oswald' },
    ],
  })
  const error = expectSubmissionError(
    () => prepareShopperSubmission({ request: restrictedRequest, revision }),
    422,
    'submission_invalid',
  )
  const blockers = error.responseBody.blockers as Array<{
    code: string
    editIndex?: number
    reason?: string
    layerId?: string
  }>
  assert.ok(
    blockers.some(
      (blocker) =>
        blocker.code === 'edit-rejected' &&
        blocker.editIndex === 0 &&
        blocker.reason === 'font' &&
        blocker.layerId === 'caption',
    ),
    JSON.stringify(blockers),
  )

  const orderedRequest = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    name: 'PEAK',
    edits: [
      { type: 'font', layerId: 'caption', font: 'Oswald' },
      { type: 'wording', layerId: 'caption', text: 'PEAK' },
    ],
  })
  const fonts = fontsForRevision(revision, ['Inter', 'Oswald'])
  const prepared = prepareShopperSubmission({ request: orderedRequest, revision })
  assert.equal(prepared.fit.valid, true, JSON.stringify(prepared.fit.blockers))
  const caption = draftLayers(prepared.content.preset).find((layer) => layer.id === 'caption')
  assert.ok(caption && caption.type === 'text')
  assert.equal(caption.font, 'Oswald')
  assert.equal(caption.text, 'PEAK')
  const browser = browserValidateRequest(variant, orderedRequest, fonts)
  assert.equal(browser.valid, true, JSON.stringify(browser.blockers))
  assert.deepEqual(prepared.preview.layers, expectedPreviewLayers(browser))
})

test('rule-malformed resize edits return 400 invalid_request before validation', () => {
  const { revision } = editableLayersFixture()
  const textScale = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    edits: [{ type: 'resize', layerId: 'caption', scale: 0.5 }],
  })
  const textError = expectSubmissionError(
    () => prepareShopperSubmission({ request: textScale, revision }),
    400,
    'invalid_request',
  )
  assert.deepEqual(textError.responseBody.issues, [{ path: 'edits.0', message: 'The edit is malformed.' }])

  const drawingSize = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    edits: [{ type: 'resize', layerId: 'mark', size: 10 }],
  })
  expectSubmissionError(
    () => prepareShopperSubmission({ request: drawingSize, revision }),
    400,
    'invalid_request',
  )
})

test('R1-03 far-over-limit names and wording edits are rejected with bounded browser/server parity', () => {
  const variant = submissionVariant()
  const revision = pinnedRevisionData(variant)
  const fonts = fontsForRevision(revision)
  const hugeName = 'a'.repeat(1024 * 1024 + 1)
  const hugeNameRequest = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    name: hugeName,
  })
  const browserHuge = browserValidateRequest(variant, hugeNameRequest, fonts)
  assert.equal(browserHuge.valid, false)
  assert.ok(browserHuge.blockers.some((blocker) => blocker.code === 'over-limit'))
  const hugeError = expectSubmissionError(
    () => prepareShopperSubmission({ request: hugeNameRequest, revision }),
    422,
    'submission_invalid',
  )
  assert.deepEqual(hugeError.responseBody.blockers, browserHuge.blockers)
  assert.ok(
    (hugeError.responseBody.blockers as Array<{ code: string; layerId?: string }>).some(
      (blocker) => blocker.code === 'over-limit' && blocker.layerId === 'caption',
    ),
  )

  const hugeEdit = {
    type: 'wording',
    layerId: 'caption',
    text: 'b'.repeat(1024 * 1024 + 1),
  }
  const hugeEditRequest = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    edits: [hugeEdit],
  })
  const hugeEditError = expectSubmissionError(
    () => prepareShopperSubmission({ request: hugeEditRequest, revision }),
    422,
    'submission_invalid',
  )
  const hugeEditBlockers = hugeEditError.responseBody.blockers as Array<{
    code: string
    reason?: string
    layerId?: string
  }>
  assert.ok(
    hugeEditBlockers.some(
      (blocker) =>
        blocker.code === 'edit-rejected' &&
        blocker.reason === 'invalid-value' &&
        blocker.layerId === 'caption',
    ),
    JSON.stringify(hugeEditBlockers),
  )
  const browserEvaluation = evaluateShopperEditDetailed(
    { preset: createShopperSession(variant).preset, finishId: variant.finishId },
    hugeEdit,
  )
  assert.deepEqual(browserEvaluation, {
    status: 'rejected',
    reason: 'invalid-value',
    layerId: 'caption',
  })

  const rawCapDraft = submissionDraft((_current, _caption, entry) => {
    entry.caption = { required: true, maxLength: 128, fonts: ['Inter'] }
  })
  const rawCapVariant = submissionVariant(rawCapDraft)
  const rawCapRevision = pinnedRevisionData(rawCapVariant)
  const raw128 = 'e\u0301'.repeat(64)
  assert.equal(Array.from(raw128).length, 128)
  assert.equal(Array.from(raw128.normalize()).length, 64)
  const raw128Error = expectSubmissionError(
    () =>
      prepareShopperSubmission({
        request: parsedRequest({
          sessionId: fixtureSessionId,
          revisionId: fixtureRevisionId,
          name: raw128,
        }),
        revision: rawCapRevision,
      }),
    422,
    'submission_invalid',
  )
  assert.equal(
    (raw128Error.responseBody.blockers as Array<{ code: string }>).some(
      (blocker) => blocker.code === 'over-limit',
    ),
    false,
    '128 raw code points stay within the raw cap',
  )
  const raw129Error = expectSubmissionError(
    () =>
      prepareShopperSubmission({
        request: parsedRequest({
          sessionId: fixtureSessionId,
          revisionId: fixtureRevisionId,
          name: `${raw128}e`,
        }),
        revision: rawCapRevision,
      }),
    422,
    'submission_invalid',
  )
  assert.ok(
    (raw129Error.responseBody.blockers as Array<{ code: string }>).some(
      (blocker) => blocker.code === 'over-limit',
    ),
  )
  const astral128 = '😀'.repeat(128)
  assert.equal(Array.from(astral128).length, 128)
  const astral128Error = expectSubmissionError(
    () =>
      prepareShopperSubmission({
        request: parsedRequest({
          sessionId: fixtureSessionId,
          revisionId: fixtureRevisionId,
          name: astral128,
        }),
        revision: rawCapRevision,
      }),
    422,
    'submission_invalid',
  )
  assert.equal(
    (astral128Error.responseBody.blockers as Array<{ code: string }>).some(
      (blocker) => blocker.code === 'over-limit',
    ),
    false,
    '128 astral code points stay within the raw cap',
  )
  const astral129Error = expectSubmissionError(
    () =>
      prepareShopperSubmission({
        request: parsedRequest({
          sessionId: fixtureSessionId,
          revisionId: fixtureRevisionId,
          name: `${astral128}😀`,
        }),
        revision: rawCapRevision,
      }),
    422,
    'submission_invalid',
  )
  assert.ok(
    (astral129Error.responseBody.blockers as Array<{ code: string }>).some(
      (blocker) => blocker.code === 'over-limit',
    ),
  )
})

test('machine reach is advisory for unknown, inside and known outside marking fields', () => {
  for (const [kind, expected] of [
    ['unknown', { status: 'unknown', advisory: true, reviewRequired: false }],
    ['inside', { status: 'inside', advisory: true, reviewRequired: false }],
    ['outside', { status: 'outside', advisory: true, reviewRequired: true }],
  ] as const) {
    const { variant, revision } = machineFixture(kind)
    const request = parsedRequest({ sessionId: fixtureSessionId, revisionId: fixtureRevisionId })
    const prepared = prepareShopperSubmission({ request, revision })
    assert.deepEqual(prepared.fit.machine, expected, kind)
    assert.equal(prepared.fit.valid, true, kind)
    assert.deepEqual(prepared.fit.blockers, [], kind)
    assert.deepEqual(prepared.fit.affectedLetters, [], kind)
    assert.ok(
      prepared.fit.layers.every((layer) => layer.valid),
      kind,
    )
    assert.equal(
      prepared.fit.layers.every((layer) => layer.outsideCount === 0),
      true,
      kind,
    )
    assert.deepEqual(prepared.content.preset.markingField, variant.preset.markingField, kind)
    const browser = browserValidateRequest(variant, request, fontsForRevision(revision))
    assert.equal(browser.valid, true, `${kind}: ${JSON.stringify(browser.blockers)}`)
    assert.deepEqual(prepared.fit.layers, expectedFitLayers(browser))
  }
})

test('pinned font resolution uses only pinned revision bytes and fails closed for missing, mismatched or damaged faces', () => {
  const variant = submissionVariant()
  const baseRevision = pinnedRevisionData(variant)
  const families = requiredBundledFontFamilies(variant)
  assert.deepEqual(families, ['Inter', 'Roboto Slab', 'Oswald'])

  const resolved = resolvePinnedRevisionFonts({
    families,
    assets: baseRevision.assets,
    manifest: baseRevision.manifest,
    mediaTypes: baseRevision.mediaTypes,
  })
  assert.deepEqual(Object.keys(resolved).sort(), ['Inter', 'Oswald', 'Roboto Slab'])
  for (const family of ['Inter', 'Oswald', 'Roboto Slab'] as const) {
    assert.equal(resolved[family]?.length, 2, family)
  }
  const onlyInter = resolvePinnedRevisionFonts({
    families: ['Inter'],
    assets: baseRevision.assets,
    manifest: baseRevision.manifest,
    mediaTypes: baseRevision.mediaTypes,
  })
  assert.deepEqual(Object.keys(onlyInter), ['Inter'])

  const changedRevision = changedInterRevisionData(variant)
  const captionLayer = draftLayers(variant.preset).find((layer) => layer.id === 'caption')
  assert.ok(captionLayer && captionLayer.type === 'text')
  const baseTextLayer = { ...captionLayer, text: 'ALPINE' }
  const baseMeasure = measureFull(baseTextLayer, resolved)
  const changedFonts = resolvePinnedRevisionFonts({
    families: ['Inter', 'Oswald', 'Roboto Slab'],
    assets: changedRevision.assets,
    manifest: changedRevision.manifest,
    mediaTypes: changedRevision.mediaTypes,
  })
  const changedMeasure = measureFull(baseTextLayer, changedFonts)
  assert.notDeepEqual(baseMeasure.paths, changedMeasure.paths)

  const baseInterLatin = firstAsset(baseRevision, 'inter/latin')
  const changedInterLatin = firstAsset(changedRevision, 'inter/latin')
  assert.notEqual(baseInterLatin.sha256, changedInterLatin.sha256)

  const validRequest = parsedRequest({ sessionId: fixtureSessionId, revisionId: fixtureRevisionId })
  const cases: Array<{
    label: string
    mutate: (revision: MutableRevision) => void
    message: RegExp
  }> = [
    {
      label: 'missing asset',
      mutate: (revision) => {
        revision.assets = revision.assets.filter(
          (asset) => asset.name !== 'fonts/bundled/inter/cyrillic.woff',
        )
      },
      message: /missing asset/i,
    },
    {
      label: 'missing sealed entry and asset',
      mutate: (revision) => {
        const name = 'fonts/bundled/inter/cyrillic.woff'
        revision.assets = revision.assets.filter((asset) => asset.name !== name)
        delete revision.manifest[name]
        delete revision.mediaTypes[name]
      },
      message: /missing the sealed digest/i,
    },
    {
      label: 'duplicate asset name',
      mutate: (revision) => {
        revision.assets.push({ ...revision.assets[0] })
      },
      message: /duplicate asset/i,
    },
    {
      label: 'missing sealed digest',
      mutate: (revision) => {
        delete revision.manifest['fonts/bundled/inter/latin.woff']
      },
      message: /missing the sealed digest/i,
    },
    {
      label: 'uppercase sealed digest',
      mutate: (revision) => {
        revision.manifest['fonts/bundled/inter/latin.woff'] =
          revision.manifest['fonts/bundled/inter/latin.woff'].toUpperCase()
      },
      message: /missing the sealed digest/i,
    },
    {
      label: 'missing media type',
      mutate: (revision) => {
        delete revision.mediaTypes['fonts/bundled/inter/latin.woff']
      },
      message: /font\/woff media type/i,
    },
    {
      label: 'non-font media type',
      mutate: (revision) => {
        const name = 'fonts/bundled/inter/latin.woff'
        revision.mediaTypes[name] = 'application/octet-stream'
        const asset = revision.assets.find((entry) => entry.name === name)
        assert.ok(asset)
        asset.mediaType = 'application/octet-stream'
      },
      message: /font\/woff media type/i,
    },
    {
      label: 'asset digest mismatch',
      mutate: (revision) => {
        const asset = revision.assets.find((entry) => entry.name === 'fonts/bundled/inter/latin.woff')
        assert.ok(asset)
        asset.sha256 = '0'.repeat(64)
      },
      message: /sealed manifest\/media_types/i,
    },
    {
      label: 'asset media type mismatch',
      mutate: (revision) => {
        const asset = revision.assets.find((entry) => entry.name === 'fonts/bundled/inter/latin.woff')
        assert.ok(asset)
        asset.mediaType = 'application/octet-stream'
      },
      message: /sealed manifest\/media_types/i,
    },
    {
      label: 'byte length mismatch',
      mutate: (revision) => {
        const asset = revision.assets.find((entry) => entry.name === 'fonts/bundled/inter/latin.woff')
        assert.ok(asset)
        asset.byteLength = asset.bytes.length + 1
      },
      message: /invalid byte length/i,
    },
    {
      label: 'zero byte asset',
      mutate: (revision) => {
        const name = 'fonts/bundled/inter/latin.woff'
        const asset = revision.assets.find((entry) => entry.name === name)
        assert.ok(asset)
        asset.bytes = Buffer.alloc(0)
        asset.byteLength = 0
        const digest = sha256Hex(asset.bytes)
        asset.sha256 = digest
        revision.manifest[name] = digest
      },
      message: /invalid byte length/i,
    },
    {
      label: 'byte digest mismatch',
      mutate: (revision) => {
        const asset = revision.assets.find((entry) => entry.name === 'fonts/bundled/inter/latin.woff')
        assert.ok(asset)
        const bytes = Buffer.from(asset.bytes)
        bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0xff
        asset.bytes = bytes
      },
      message: /bytes do not match the sealed digest/i,
    },
    {
      label: 'damaged WOFF bytes with matching metadata',
      mutate: (revision) => {
        const name = 'fonts/bundled/inter/latin.woff'
        const asset = revision.assets.find((entry) => entry.name === name)
        assert.ok(asset)
        const bytes = Buffer.from('this is not a valid WOFF font')
        asset.bytes = bytes
        asset.byteLength = bytes.length
        const digest = sha256Hex(bytes)
        asset.sha256 = digest
        revision.manifest[name] = digest
      },
      message: /could not be parsed/i,
    },
    ...(
      [
        { label: 'raw sfnt TrueType container', bytes: rawSfntFont },
        { label: 'OTTO OpenType container', bytes: Buffer.concat([Buffer.from('OTTO'), Buffer.alloc(32)]) },
        { label: 'WOFF2 container', bytes: woff2Font },
      ] as const
    ).map((wrongContainer) => ({
      label: wrongContainer.label,
      mutate: (revision: MutableRevision) => {
        const name = 'fonts/bundled/inter/latin.woff'
        const asset = revision.assets.find((entry) => entry.name === name)
        assert.ok(asset)
        const bytes = Buffer.from(wrongContainer.bytes)
        asset.bytes = bytes
        asset.byteLength = bytes.length
        const digest = sha256Hex(bytes)
        asset.sha256 = digest
        revision.manifest[name] = digest
      },
      message: /not a WOFF container/i,
    })),
    {
      label: 'manifest is not an object',
      mutate: (revision) => {
        revision.manifest = null as unknown as Record<string, string>
      },
      message: /not objects/i,
    },
  ]

  for (const testCase of cases) {
    const mutated = cloneRevision(baseRevision)
    testCase.mutate(mutated)
    assert.throws(
      () =>
        resolvePinnedRevisionFonts({
          families,
          assets: mutated.assets,
          manifest: mutated.manifest,
          mediaTypes: mutated.mediaTypes,
        }),
      (error: unknown) => {
        assert.ok(error instanceof PinnedRevisionFontError, testCase.label)
        assert.match(error.message, testCase.message, testCase.label)
        return true
      },
      testCase.label,
    )
    const error = expectSubmissionError(
      () => prepareShopperSubmission({ request: validRequest, revision: mutated }),
      409,
      'revision_assets_invalid',
    )
    assert.deepEqual(error.responseBody, { error: 'revision_assets_invalid' }, testCase.label)
  }

  const partialRevision = cloneRevision(baseRevision)
  const interOnly = new Set(
    partialRevision.assets.filter((asset) => asset.name.includes('/inter/')).map((asset) => asset.name),
  )
  partialRevision.assets = partialRevision.assets.filter((asset) => interOnly.has(asset.name))
  for (const name of Object.keys(partialRevision.manifest)) {
    if (!interOnly.has(name)) {
      delete partialRevision.manifest[name]
      delete partialRevision.mediaTypes[name]
    }
  }
  const legacyPrepared = prepareShopperSubmission({
    request: validRequest,
    revision: partialRevision,
  })
  assert.equal(legacyPrepared.fit.valid, true, JSON.stringify(legacyPrepared.fit.blockers))
  const legacyOswaldRequest = parsedRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    edits: [{ type: 'font', layerId: 'caption', font: 'Oswald' }],
  })
  expectSubmissionError(
    () => prepareShopperSubmission({ request: legacyOswaldRequest, revision: partialRevision }),
    409,
    'revision_assets_invalid',
  )

  const latinOnly = cloneRevision(baseRevision)
  const latinName = 'fonts/bundled/inter/latin.woff'
  latinOnly.assets = latinOnly.assets.filter((asset) => asset.name !== 'fonts/bundled/inter/cyrillic.woff')
  delete latinOnly.manifest['fonts/bundled/inter/cyrillic.woff']
  delete latinOnly.mediaTypes['fonts/bundled/inter/cyrillic.woff']
  assert.equal(latinOnly.manifest[latinName]?.length, 64)
  expectSubmissionError(
    () => prepareShopperSubmission({ request: validRequest, revision: latinOnly }),
    409,
    'revision_assets_invalid',
  )

  const invalidContent = cloneRevision(baseRevision)
  invalidContent.content = { kind: 'merchant-variant', version: 1, units: 'mm' }
  expectSubmissionError(
    () => prepareShopperSubmission({ request: validRequest, revision: invalidContent }),
    409,
    'revision_invalid',
  )
})
