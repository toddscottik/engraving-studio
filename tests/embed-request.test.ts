import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolvePinnedRevisionFonts } from '../server/pinnedFonts.ts'
import {
  parseShopperSubmissionRequest,
  prepareShopperSubmission,
  ShopperSubmissionError,
} from '../server/submissions.ts'
import {
  browserValidateRequest,
  editableLayersFixture,
  fixtureRevisionId,
  fixtureSessionId,
  pinnedRevisionData,
  rawNfdName,
  submissionVariant,
} from './server/submission-fixtures.ts'
import { buildShopperEdits, buildShopperSubmissionRequest } from '../src/shopper/serviceRequest.ts'
import { applyShopperEdit, createShopperSession } from '../src/shopper/session.ts'
import { createShopperSubmissionSnapshot } from '../src/shopper/submission.ts'
import { draftVariant, layeredDraft } from './embed-fixtures.ts'

const ids = { sessionId: fixtureSessionId, revisionId: fixtureRevisionId }

function sortedKeys(value: object): string[] {
  return Object.keys(value).sort()
}

function collectKeys(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const entry of value) collectKeys(entry, into)
  } else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      into.add(key)
      collectKeys(entry, into)
    }
  }
  return into
}

function sessionSnapshot(variant: ReturnType<typeof draftVariant>, name: string, edits: unknown[]) {
  let session = createShopperSession(variant)
  for (const edit of edits) {
    const next = applyShopperEdit(session, edit)
    assert.notEqual(next, session, `expected edit to apply: ${JSON.stringify(edit)}`)
    session = next
  }
  const next = applyShopperEdit(
    session,
    { type: 'wording', layerId: 'caption', text: name },
    { nameInput: name },
  )
  if (next !== session) session = next
  return {
    session,
    snapshot: createShopperSubmissionSnapshot(session, { nameLayerId: 'caption', name }),
  }
}

const layeredEdits = [
  { type: 'finish', finishId: 'black' },
  { type: 'move', layerId: 'mark', x: 25, y: -80 },
  { type: 'rotate', layerId: 'mark', rotation: 15 },
  { type: 'resize', layerId: 'mark', scale: 0.8 },
  { type: 'move', layerId: 'sketch', x: 45, y: -80 },
  { type: 'resize', layerId: 'sketch', scale: 0.75 },
  { type: 'wording', layerId: 'subtitle', text: 'CREW' },
  { type: 'move', layerId: 'subtitle', x: 21, y: -99 },
  { type: 'rotate', layerId: 'caption', rotation: 8 },
  { type: 'move', layerId: 'caption', x: 1, y: -84 },
  { type: 'resize', layerId: 'caption', size: 9 },
  { type: 'bend', layerId: 'caption', curved: true, direction: 'down', radius: 90 },
  { type: 'font', layerId: 'caption', font: 'Oswald' },
]

function layeredVariant() {
  return draftVariant(layeredDraft(), 'satin')
}

function layeredExpectedEdits() {
  return [
    { type: 'move', layerId: 'caption', x: 1, y: -84 },
    { type: 'rotate', layerId: 'caption', rotation: 8 },
    { type: 'resize', layerId: 'caption', size: 9 },
    { type: 'bend', layerId: 'caption', curved: true, direction: 'down', radius: 90 },
    { type: 'font', layerId: 'caption', font: 'Oswald' },
    { type: 'move', layerId: 'subtitle', x: 21, y: -99 },
    { type: 'wording', layerId: 'subtitle', text: 'CREW' },
    { type: 'move', layerId: 'mark', x: 25, y: -80 },
    { type: 'rotate', layerId: 'mark', rotation: 15 },
    { type: 'resize', layerId: 'mark', scale: 0.8 },
    { type: 'move', layerId: 'sketch', x: 45, y: -80 },
    { type: 'resize', layerId: 'sketch', scale: 0.75 },
  ]
}

test('unchanged baseline produces no edits and an exact strict top-level body', () => {
  const variant = layeredVariant()
  const baseline = structuredClone(variant)
  const { snapshot } = sessionSnapshot(variant, 'ALPINE', [])
  assert.deepEqual(buildShopperEdits(variant, snapshot), [])
  const request = buildShopperSubmissionRequest(variant, snapshot, ids)
  assert.deepEqual(request, {
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    targetLayerId: 'caption',
    name: 'ALPINE',
    finishId: 'satin',
    edits: [],
  })
  assert.deepEqual(sortedKeys(request), [
    'edits',
    'finishId',
    'name',
    'revisionId',
    'sessionId',
    'targetLayerId',
  ])
  assert.deepEqual(JSON.parse(JSON.stringify(request)), request)
  assert.deepEqual(variant, baseline, 'building a request does not mutate the baseline')
  // A finish-only change is sent as top-level finishId, never as an edit.
  const { snapshot: blackSnapshot } = sessionSnapshot(layeredVariant(), 'ALPINE', [
    { type: 'finish', finishId: 'black' },
  ])
  assert.deepEqual(buildShopperEdits(layeredVariant(), blackSnapshot), [])
  const blackRequest = buildShopperSubmissionRequest(layeredVariant(), blackSnapshot, ids)
  assert.equal(blackRequest.finishId, 'black')
  assert.deepEqual(blackRequest.edits, [])
})

test('permitted shopper edits follow baseline layer order and exact edit shapes', () => {
  const variant = layeredVariant()
  const { snapshot } = sessionSnapshot(variant, 'ALPINE CLUB', layeredEdits)
  assert.deepEqual(buildShopperEdits(variant, snapshot), layeredExpectedEdits())

  const request = buildShopperSubmissionRequest(variant, snapshot, ids)
  assert.deepEqual(request, {
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    targetLayerId: 'caption',
    name: 'ALPINE CLUB',
    finishId: 'black',
    edits: layeredExpectedEdits(),
  })
  assert.deepEqual(sortedKeys(request), [
    'edits',
    'finishId',
    'name',
    'revisionId',
    'sessionId',
    'targetLayerId',
  ])
  const shapeByType: Record<string, string[]> = {
    move: ['layerId', 'type', 'x', 'y'],
    rotate: ['layerId', 'rotation', 'type'],
    resize: ['layerId', 'size', 'type'],
    bend: ['curved', 'direction', 'layerId', 'radius', 'type'],
    font: ['font', 'layerId', 'type'],
    wording: ['layerId', 'text', 'type'],
  }
  for (const edit of request.edits) {
    const expectedKeys =
      edit.type === 'resize' && 'scale' in edit ? ['layerId', 'scale', 'type'] : shapeByType[edit.type]
    assert.deepEqual(sortedKeys(edit), expectedKeys, `keys for ${edit.type}`)
    const keys = collectKeys(edit)
    for (const forbidden of ['finish', 'finishId', 'preset', 'variant', 'valid', 'fit']) {
      assert.equal(keys.has(forbidden), false, `${edit.type} must not carry ${forbidden}`)
    }
  }
  const allKeys = collectKeys(request)
  for (const forbidden of ['preset', 'valid', 'fit', 'blockers', 'hashes', 'measured', 'finish']) {
    assert.equal(allKeys.has(forbidden), false, `request must not carry ${forbidden}`)
  }
  assert.equal(
    request.edits.some((edit) => edit.type === 'wording' && edit.layerId === 'caption'),
    false,
    'target wording is only the top-level name',
  )
  // The builder output is accepted verbatim by the strict server schema.
  assert.deepEqual(parseShopperSubmissionRequest(JSON.parse(JSON.stringify(request))), request)
})

test('raw NFD names, non-target wording and ignored layers survive the strict request', () => {
  const variant = layeredVariant()
  const rawEdits = [
    ...layeredEdits.filter((edit) => !(edit.type === 'wording' && edit.layerId === 'subtitle')),
    { type: 'wording', layerId: 'subtitle', text: rawNfdName },
  ]
  const { snapshot } = sessionSnapshot(variant, rawNfdName, rawEdits)
  const request = buildShopperSubmissionRequest(variant, snapshot, ids)
  assert.equal(request.name, rawNfdName)
  assert.notEqual(request.name, rawNfdName.normalize())
  const wording = request.edits.find((edit) => edit.type === 'wording')
  assert.deepEqual(wording, { type: 'wording', layerId: 'subtitle', text: rawNfdName })
  assert.equal(JSON.stringify(request).includes('Caf\\u00e9'), false)

  const clone = structuredClone(snapshot) as unknown as {
    preset: { startingLayers: Array<{ layer: { id: string; text?: string } }> }
  }
  clone.preset.startingLayers = clone.preset.startingLayers.filter((entry) => entry.layer.id !== 'subtitle')
  clone.preset.startingLayers.push({
    layer: { id: 'ghost', type: 'text', text: 'ADDED IN SNAPSHOT' },
  } as never)
  const edits = buildShopperEdits(variant, clone as unknown as typeof snapshot)
  assert.equal(
    edits.some((edit) => edit.layerId === 'subtitle' || edit.layerId === 'ghost'),
    false,
  )
})
test('builder output is accepted by server validation with browser/server parity for layered edits', () => {
  const { variant, revision } = editableLayersFixture()
  let session = createShopperSession(variant)
  const fixtureEdits = [
    { type: 'move', layerId: 'caption', x: 1, y: -84 },
    { type: 'rotate', layerId: 'caption', rotation: 8 },
    { type: 'resize', layerId: 'caption', size: 9 },
    { type: 'bend', layerId: 'caption', curved: true, direction: 'up', radius: 90 },
    { type: 'font', layerId: 'caption', font: 'Oswald' },
    { type: 'move', layerId: 'mark', x: 25, y: -80 },
    { type: 'rotate', layerId: 'mark', rotation: 15 },
    { type: 'resize', layerId: 'mark', scale: 0.8 },
    { type: 'move', layerId: 'sketch', x: 45, y: -80 },
    { type: 'resize', layerId: 'sketch', scale: 0.75 },
    { type: 'finish', finishId: 'black' },
  ]
  for (const edit of fixtureEdits) {
    const next = applyShopperEdit(session, edit)
    assert.notEqual(next, session, `fixture edit must apply: ${JSON.stringify(edit)}`)
    session = next
  }
  const name = 'ALPINE'
  const worded = applyShopperEdit(
    session,
    { type: 'wording', layerId: 'caption', text: name },
    { nameInput: name },
  )
  if (worded !== session) session = worded
  const snapshot = createShopperSubmissionSnapshot(session, { nameLayerId: 'caption', name })
  const built = buildShopperSubmissionRequest(variant, snapshot, ids)
  assert.equal(built.name, name)
  assert.equal(built.finishId, 'black')
  assert.equal(built.targetLayerId, 'caption')
  const request = parseShopperSubmissionRequest(JSON.parse(JSON.stringify(built)))
  assert.deepEqual(request, built)

  const prepared = prepareShopperSubmission({ request, revision })
  const fonts = resolvePinnedRevisionFonts({
    families: ['Inter', 'Oswald', 'Roboto Slab'],
    assets: revision.assets,
    manifest: revision.manifest,
    mediaTypes: revision.mediaTypes,
  })
  const browser = browserValidateRequest(variant, request, fonts)
  assert.equal(browser.valid, true, JSON.stringify(browser.blockers))
  assert.equal(prepared.fit.valid, true, JSON.stringify(prepared.fit.blockers))
  assert.deepEqual(prepared.fit.blockers, [])
  assert.equal(prepared.name, name)
  assert.equal(prepared.finishId, 'black')
  assert.deepEqual(prepared.finish, { id: 'black', name: 'Black oxide', color: '#111111' })
  const contentLayers = prepared.content.preset.startingLayers
  const caption = contentLayers.find((entry) => entry.layer.id === 'caption')?.layer
  assert.ok(caption && caption.type === 'text')
  assert.equal(caption.text, name)
  assert.equal(caption.font, 'Oswald')
  assert.equal(caption.x, 1)
  assert.equal(caption.y, -84)
  assert.equal(caption.rotation, 8)
  assert.equal(caption.size, 9)
  assert.equal(caption.radius, 90)
  const mark = contentLayers.find((entry) => entry.layer.id === 'mark')?.layer
  assert.ok(mark && mark.type === 'svg')
  assert.equal(mark.x, 25)
  assert.equal(mark.y, -80)
  assert.equal(mark.rotation, 15)
  assert.equal(mark.scale, 0.8)
  const sketch = contentLayers.find((entry) => entry.layer.id === 'sketch')?.layer
  assert.ok(sketch && sketch.type === 'drawing')
  assert.equal(sketch.x, 45)
  assert.equal(sketch.y, -80)
  assert.equal(sketch.scale, 0.75)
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
})

test('raw NFD name builder output is accepted and preserved by server preparation', () => {
  const variant = submissionVariant()
  const revision = pinnedRevisionData(variant)
  let session = createShopperSession(variant)
  const worded = applyShopperEdit(
    session,
    { type: 'wording', layerId: 'caption', text: rawNfdName },
    { nameInput: rawNfdName },
  )
  assert.notEqual(worded, session)
  session = worded
  const snapshot = createShopperSubmissionSnapshot(session, {
    nameLayerId: 'caption',
    name: rawNfdName,
  })
  const built = buildShopperSubmissionRequest(variant, snapshot, ids)
  assert.equal(built.name, rawNfdName)
  assert.deepEqual(built.edits, [])
  assert.deepEqual(parseShopperSubmissionRequest(JSON.parse(JSON.stringify(built))), built)
  const prepared = prepareShopperSubmission({ request: built, revision })
  assert.equal(prepared.fit.valid, true, JSON.stringify(prepared.fit.blockers))
  assert.equal(prepared.name, rawNfdName)
  assert.notEqual(prepared.name, rawNfdName.normalize())
  assert.equal(prepared.preview.name, rawNfdName)
  const caption = prepared.content.preset.startingLayers.find((entry) => entry.layer.id === 'caption')?.layer
  assert.ok(caption && caption.type === 'text')
  assert.equal(caption.text, rawNfdName)
})

test('shared finish validation accepts exact U+0085 NEL finish IDs in parity with the storefront domain', () => {
  const { variant } = editableLayersFixture()
  const nelId = '\u0085'
  const nelVariant = {
    ...variant,
    finishId: nelId,
    preset: {
      ...variant.preset,
      finishes: [...variant.preset.finishes, { id: nelId, name: 'NEL finish', color: '#123456' }],
    },
  }
  const revision = pinnedRevisionData(nelVariant)
  const request = parseShopperSubmissionRequest({
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    targetLayerId: 'caption',
    name: 'ALPINE',
    finishId: nelId,
    edits: [],
  })
  const prepared = prepareShopperSubmission({ request, revision })
  assert.equal(prepared.fit.valid, true, JSON.stringify(prepared.fit.blockers))
  assert.equal(prepared.finishId, nelId)
  assert.deepEqual(prepared.finish, { id: nelId, name: 'NEL finish', color: '#123456' })
  assert.equal(prepared.content.finishId, nelId)
  const fonts = resolvePinnedRevisionFonts({
    families: ['Inter', 'Oswald', 'Roboto Slab'],
    assets: revision.assets,
    manifest: revision.manifest,
    mediaTypes: revision.mediaTypes,
  })
  const browser = browserValidateRequest(nelVariant, request, fonts)
  assert.equal(browser.valid, true, JSON.stringify(browser.blockers))
})

test('client preset, validity and hash claims are rejected by the strict server parser', () => {
  const variant = layeredVariant()
  const { snapshot } = sessionSnapshot(variant, 'ALPINE', [])
  const built = buildShopperSubmissionRequest(variant, snapshot, ids)
  for (const extra of [
    { preset: variant.preset },
    { variant },
    { valid: true },
    { fit: { valid: true } },
    { blockers: [] },
    { hashes: { contentSha256: '0'.repeat(64) } },
  ]) {
    assert.throws(
      () => parseShopperSubmissionRequest({ ...built, ...extra }),
      (error: unknown) => {
        assert.ok(error instanceof ShopperSubmissionError)
        assert.equal(error.statusCode, 400)
        assert.equal(error.code, 'invalid_request')
        return true
      },
      `extra claim ${Object.keys(extra)[0]}`,
    )
  }
})
