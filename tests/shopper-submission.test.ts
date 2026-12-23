import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Caption } from '../src/geometry/geometry.ts'
import { merchantDraftSchema, type MerchantDraft, type StartingLayer } from '../src/merchant/draft.ts'
import { createVariantCopy, setVariantFinish } from '../src/merchant/variant.ts'
import { createShopperSession } from '../src/shopper/session.ts'
import {
  createShopperSubmissionSnapshot,
  shopperSubmissionKind,
  shopperSubmissionVersion,
  type ShopperSubmissionSnapshot,
} from '../src/shopper/submission.ts'
import template from '../references/chainring/template.json' with { type: 'json' }

const clone = <T>(value: T): T => structuredClone(value)
const rawName = 'Cafe\u0301 56'
assert.notEqual(rawName, rawName.normalize())
assert.equal(Array.from(rawName).length, 8)
assert.equal(Array.from(rawName.normalize()).length, 7)

const png = readFileSync('tests/fixtures/blank.png')
const photo = {
  name: 'blank.png',
  width: png.readUInt32BE(16),
  height: png.readUInt32BE(20),
  src: 'data:image/png;base64,' + png.toString('base64'),
}
const reference = {
  pixels: Object.values(template.calibration.holeCentersPx).map(([x, y]) => ({ x, y })),
  mm: template.calibration.nominalDiameterMm,
}

const flags = { move: true, rotate: false, resize: false, bend: false }

function caption(overrides: Partial<Caption> = {}): Caption {
  return {
    id: 'caption',
    type: 'text',
    text: rawName,
    color: '#F8F9FA',
    x: 2.5,
    y: -84,
    rotation: 7.5,
    size: 12,
    font: 'Oswald',
    spacing: 0.4,
    curved: true,
    direction: 'up',
    radius: 85,
    ...overrides,
  }
}

function starting(layer: Caption, captionRules?: StartingLayer['caption']): StartingLayer {
  return {
    layer,
    permissions: { ...flags },
    ...(captionRules ? { caption: captionRules } : {}),
  }
}

function baseDraft(overrides: Partial<MerchantDraft> = {}): MerchantDraft {
  return {
    kind: 'merchant-draft',
    version: 1,
    units: 'mm',
    variant: { id: 'pass-quest-56t-aero', name: 'PASS QUEST 56T four-bolt AERO' },
    face: { id: 'pictured-front', name: 'Pictured face' },
    surface: {
      photo: clone(photo),
      reference: clone(reference),
      exclusions: [
        {
          kind: 'Circle',
          points: [
            { x: 0, y: 0 },
            { x: 5.12, y: 0 },
          ],
        },
      ],
      clearance: 0.5,
    },
    sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
    startingLayers: [
      starting(caption(), {
        required: true,
        maxLength: 128,
        fonts: ['Inter', 'Oswald'],
      }),
    ],
    fixedArt: [
      {
        id: 'fixed-mark',
        type: 'svg',
        name: 'Merchant mark',
        color: '#FFFFFF',
        rotation: 0,
        x: 0,
        y: -95,
        scale: 1,
        paths: ['M-10 -1H10V1H-10Z'],
      },
    ],
    finishes: [
      { id: 'raw-copper', name: '   ', color: '#B87333' },
      { id: 'black', name: 'Black oxide', color: '#111111' },
    ],
    provenance: {
      boltCircleDiameter: {
        basis: 'published-specification',
        source: 'PASS QUEST 56T product listing',
        note: 'Nominal 110 mm bolt-circle diameter',
      },
      allowedRegion: {
        basis: 'user-chosen',
        note: 'Merchant-selected ring sector 70–100 mm',
      },
    },
    ...overrides,
  }
}

function sessionOf(draft: MerchantDraft, finishId = 'raw-copper') {
  const checked = merchantDraftSchema.safeParse(draft)
  assert.equal(checked.success, true, checked.success ? '' : checked.error.message)
  const variant = setVariantFinish(createVariantCopy(draft), finishId)
  return { variant, session: createShopperSession(variant) }
}

function assertDeepFrozen(value: unknown, path = 'snapshot', seen = new Set<object>()) {
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function') return
  const object = value as object
  if (seen.has(object)) return
  seen.add(object)
  assert.equal(Object.isFrozen(object), true, `${path} must be frozen`)
  for (const key of Reflect.ownKeys(object)) {
    assertDeepFrozen((object as Record<PropertyKey, unknown>)[key], `${path}.${String(key)}`, seen)
  }
}

test('submission snapshot is complete, deeply immutable and keeps raw spelling, millimetres and finish', () => {
  const draft = baseDraft()
  const { variant, session } = sessionOf(draft)
  const sessionBefore = clone(session)
  const variantBefore = clone(variant)

  const snapshot = createShopperSubmissionSnapshot(session, {
    nameLayerId: 'caption',
    name: rawName,
  })

  assert.deepEqual(Object.keys(snapshot).sort(), [
    'face',
    'finish',
    'finishId',
    'kind',
    'name',
    'nameLayerId',
    'placement',
    'preset',
    'targetId',
    'targetLayerId',
    'units',
    'variant',
    'version',
  ])
  assert.equal(snapshot.kind, shopperSubmissionKind)
  assert.equal(snapshot.version, shopperSubmissionVersion)
  assert.equal(snapshot.units, 'mm')
  assert.deepEqual(snapshot.variant, draft.variant)
  assert.deepEqual(snapshot.face, draft.face)
  assert.equal(snapshot.targetId, 'caption')
  assert.equal(snapshot.targetLayerId, 'caption')
  assert.equal(snapshot.nameLayerId, 'caption')
  assert.equal(snapshot.name, rawName)
  assert.equal(snapshot.finishId, 'raw-copper')
  assert.deepEqual(snapshot.finish, { id: 'raw-copper', name: '   ', color: '#B87333' })
  assert.deepEqual(Object.keys(snapshot.finish).sort(), ['color', 'id', 'name'])
  assert.deepEqual(snapshot.placement, {
    layerId: 'caption',
    x: 2.5,
    y: -84,
    rotation: 7.5,
    size: 12,
    curved: true,
    direction: 'up',
    radius: 85,
    spacing: 0.4,
  })
  assert.deepEqual(Object.keys(snapshot.placement).sort(), [
    'curved',
    'direction',
    'layerId',
    'radius',
    'rotation',
    'size',
    'spacing',
    'x',
    'y',
  ])

  // The preset clone contains edited wording/font, fixed artwork, finish offers,
  // calibration, sector, exclusions and provenance in item millimetres.
  assert.deepEqual(snapshot.preset, session.preset)
  assert.notEqual(snapshot.preset, session.preset)
  assert.notEqual(snapshot.preset.surface, session.preset.surface)
  assert.notEqual(snapshot.preset.surface.photo, session.preset.surface.photo)
  assert.notEqual(snapshot.preset.startingLayers, session.preset.startingLayers)
  assert.notEqual(snapshot.preset.startingLayers[0].layer, session.preset.startingLayers[0].layer)
  assert.notEqual(snapshot.preset.fixedArt[0], session.preset.fixedArt[0])
  assert.equal(snapshot.preset.startingLayers[0].layer.type, 'text')
  if (snapshot.preset.startingLayers[0].layer.type === 'text') {
    assert.equal(snapshot.preset.startingLayers[0].layer.text, rawName)
    assert.equal(snapshot.preset.startingLayers[0].layer.font, 'Oswald')
  }
  assert.equal(snapshot.preset.fixedArt[0].type, 'svg')
  if (snapshot.preset.fixedArt[0].type === 'svg')
    assert.deepEqual(snapshot.preset.fixedArt[0].paths, ['M-10 -1H10V1H-10Z'])
  assert.deepEqual(snapshot.preset.surface.reference, reference)
  assert.equal(snapshot.preset.surface.photo?.width, photo.width)
  assert.equal(snapshot.preset.surface.photo?.height, photo.height)
  assert.deepEqual(snapshot.preset.sector, { inner: 70, outer: 100, angle: 0, sweep: 120 })
  assert.deepEqual(snapshot.preset.provenance, draft.provenance)

  assertDeepFrozen(snapshot)
  const beforeMutation = JSON.stringify(snapshot)
  assert.throws(() => {
    ;(snapshot as unknown as { name: string }).name = 'MUTATED'
  }, TypeError)
  assert.throws(() => {
    ;(snapshot.placement as unknown as { x: number }).x = 999
  }, TypeError)
  assert.throws(() => {
    const layer = snapshot.preset.startingLayers[0].layer
    if (layer.type !== 'text') throw new Error('Expected caption')
    ;(layer as unknown as { text: string }).text = 'MUTATED'
  }, TypeError)
  assert.throws(() => {
    ;(snapshot.preset.surface as unknown as { clearance: number }).clearance = 99
  }, TypeError)
  assert.throws(() => {
    ;(snapshot.finish as unknown as { name: string }).name = 'MUTATED'
  }, TypeError)
  assert.equal(JSON.stringify(snapshot), beforeMutation)

  const second = createShopperSubmissionSnapshot(session, {
    nameLayerId: 'caption',
    name: rawName,
  })
  assert.notEqual(second, snapshot)
  assert.notEqual(second.preset, snapshot.preset)
  assert.deepEqual(second, snapshot)
  assert.deepEqual(session, sessionBefore)
  assert.deepEqual(variant, variantBefore)
})

test('snapshot finish omits an absent color and preserves an exact finish name', () => {
  const draft = baseDraft({
    finishes: [{ id: 'plain', name: 'Plain steel' }],
  })
  const { session } = sessionOf(draft, 'plain')
  const snapshot = createShopperSubmissionSnapshot(session, {
    nameLayerId: 'caption',
    name: rawName,
  })
  assert.equal(snapshot.finishId, 'plain')
  assert.deepEqual(snapshot.finish, { id: 'plain', name: 'Plain steel' })
  assert.equal(Object.hasOwn(snapshot.finish, 'color'), false)
  assert.deepEqual(Object.keys(snapshot.finish).sort(), ['id', 'name'])
  assertDeepFrozen(snapshot)
})

test('snapshot rejects missing or unoffered finishes and non-text targets without mutating the session', () => {
  const draft = baseDraft({
    startingLayers: [
      starting(caption(), { required: true, maxLength: 128, fonts: ['Inter', 'Oswald'] }),
      {
        layer: {
          id: 'mark',
          type: 'svg',
          name: 'Editable mark',
          color: '#FFFFFF',
          rotation: 0,
          x: 0,
          y: -85,
          scale: 1,
          paths: ['M-5 -1H5V1H-5Z'],
        },
        permissions: { move: true, rotate: false, resize: false, bend: false },
      },
    ],
  })

  const emptyFinish = sessionOf(baseDraft(), '')
  assert.throws(
    () => createShopperSubmissionSnapshot(emptyFinish.session, { nameLayerId: 'caption', name: rawName }),
    /Choose an offered finish before submitting\./,
  )
  const unoffered = sessionOf(baseDraft(), 'gold')
  assert.throws(
    () => createShopperSubmissionSnapshot(unoffered.session, { nameLayerId: 'caption', name: rawName }),
    /Choose an offered finish before submitting\./,
  )

  const { session } = sessionOf(draft)
  const before = clone(session)
  for (const nameLayerId of ['missing', 'fixed-mark', 'mark']) {
    assert.throws(
      () => createShopperSubmissionSnapshot(session, { nameLayerId, name: rawName }),
      /This item has no starting caption to personalize\./,
      nameLayerId,
    )
  }
  assert.deepEqual(session, before)
})

// Keep the snapshot type available to callers/tests checking key structure.
export type { ShopperSubmissionSnapshot }
