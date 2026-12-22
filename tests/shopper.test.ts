import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Caption, Layer } from '../src/geometry/geometry.ts'
import {
  draftLayers,
  merchantDraftSchema,
  type CaptionRules,
  type LayerPermissions,
  type MerchantDraft,
  type StartingLayer,
} from '../src/merchant/draft.ts'
import { createVariantCopy, setVariantFinish, type MerchantVariant } from '../src/merchant/variant.ts'
import { layerSchema } from '../src/project/files.ts'
import { applyShopperEdit, createShopperSession, redoShopper, undoShopper } from '../src/shopper/session.ts'

type ShopperSession = ReturnType<typeof createShopperSession>
type ShopperEdit = Parameters<typeof applyShopperEdit>[1]
type SvgLayer = Extract<Layer, { type: 'svg' }>
type DrawingLayer = Extract<Layer, { type: 'drawing' }>

const clone = <T>(value: T): T => structuredClone(value)

// Edits arrive from UI handlers, so the tests feed them through one boundary
// and let the session decide whether each value is a legal shopper action.
const apply = (session: ShopperSession, value: unknown) => applyShopperEdit(session, value as ShopperEdit)

function expectDenied(session: ShopperSession, value: unknown) {
  const next = apply(session, value)
  assert.equal(next, session, `expected ${JSON.stringify(value)} to be denied`)
  return next
}

const photo = {
  name: 'reference.png',
  width: 1600,
  height: 1600,
  src: 'data:image/png;base64,' + readFileSync('tests/fixtures/blank.png', 'base64'),
}

const flags = (enabled: Partial<LayerPermissions> = {}): LayerPermissions => ({
  move: false,
  rotate: false,
  resize: false,
  bend: false,
  ...enabled,
})

const rules = (maxLength: number, fonts: CaptionRules['fonts']): CaptionRules => ({
  required: false,
  maxLength,
  fonts,
})

function text(id: string, overrides: Partial<Caption> = {}): Caption {
  return {
    id,
    type: 'text',
    text: 'ABC',
    color: '#F8F9FA',
    x: 0,
    y: -85,
    rotation: 0,
    size: 10,
    font: 'Inter',
    spacing: 0.4,
    curved: true,
    direction: 'up',
    radius: 85,
    ...overrides,
  }
}

function svg(id: string, overrides: Partial<SvgLayer> = {}): SvgLayer {
  return {
    id,
    type: 'svg',
    name: 'Mark',
    color: '#FFFFFF',
    rotation: 0,
    x: 0,
    y: -95,
    scale: 1,
    paths: ['M-10 -1H10V1H-10Z'],
    ...overrides,
  }
}

function drawing(id: string, overrides: Partial<DrawingLayer> = {}): DrawingLayer {
  return {
    id,
    type: 'drawing',
    name: 'Sketch',
    color: '#FFFFFF',
    rotation: 0,
    x: 20,
    y: 0,
    scale: 1,
    pen: 1,
    lines: [
      [
        { x: -5, y: 0 },
        { x: 5, y: 0 },
      ],
    ],
    ...overrides,
  }
}

function starting(
  layer: Layer,
  permissions: Partial<LayerPermissions> = {},
  caption?: CaptionRules,
): StartingLayer {
  return { layer, permissions: flags(permissions), ...(caption ? { caption } : {}) }
}

// One draft covers every acceptance axis: each flag in isolation, a fully
// locked caption, an interleaved layer order, fixed art, calibration and
// provenance, and finish choices.
function sampleDraft(): MerchantDraft {
  return {
    kind: 'merchant-draft',
    version: 1,
    units: 'mm',
    variant: { id: 'shopper-56t', name: 'Shopper 56T' },
    face: { id: 'pictured-front', name: 'Pictured face' },
    surface: {
      photo: clone(photo),
      reference: {
        pixels: [
          { x: 700, y: 800 },
          { x: 900, y: 800 },
        ],
        mm: 110,
      },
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
    markingField: { x: 0, y: 0, width: 200, height: 200 },
    startingLayers: [
      starting(
        text('caption', { text: 'ALPINE' }),
        { move: true, rotate: true, resize: true, bend: true },
        rules(12, ['Inter', 'Oswald']),
      ),
      starting(text('move-only'), { move: true }, rules(8, ['Inter'])),
      starting(text('rotate-only'), { rotate: true }, rules(8, ['Inter'])),
      starting(text('resize-only'), { resize: true }, rules(8, ['Inter'])),
      starting(text('bend-only'), { bend: true }, rules(8, ['Inter'])),
      starting(text('locked'), {}, rules(8, ['Inter'])),
      starting(svg('mark'), { rotate: true, resize: true }),
      starting(drawing('sketch'), { move: true, bend: true }),
    ],
    fixedArt: [svg('fixed-mark')],
    layerOrder: [
      'fixed-mark',
      'caption',
      'move-only',
      'rotate-only',
      'resize-only',
      'bend-only',
      'locked',
      'mark',
      'sketch',
    ],
    finishes: [
      { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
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
        note: 'Merchant-selected ring sector 70-100 mm',
      },
    },
  }
}

function sampleVariant(): MerchantVariant {
  return setVariantFinish(createVariantCopy(sampleDraft()), 'satin')
}

function startingEntry(session: ShopperSession, id: string): StartingLayer {
  const entry = session.preset.startingLayers.find((row) => row.layer.id === id)
  assert.ok(entry, `missing starting layer ${id}`)
  return entry
}

function layerById(session: ShopperSession, id: string): Layer {
  return startingEntry(session, id).layer
}

function textById(session: ShopperSession, id: string): Caption {
  const found = layerById(session, id)
  if (found.type !== 'text') throw new Error(`expected caption ${id}`)
  return found
}

function graphicById(session: ShopperSession, id: string): SvgLayer | DrawingLayer {
  const found = layerById(session, id)
  if (found.type === 'text') throw new Error(`expected graphic ${id}`)
  return found
}

test('a new shopper session clones the variant preset and has no prior history', () => {
  const variant = sampleVariant()
  const session = createShopperSession(variant)

  assert.equal(session.finishId, 'satin')
  assert.deepEqual(session.preset, variant.preset)
  assert.notEqual(session.preset, variant.preset)
  assert.notEqual(session.preset.surface, variant.preset.surface)
  assert.notEqual(session.preset.startingLayers, variant.preset.startingLayers)
  assert.notEqual(session.preset.startingLayers[0].layer, variant.preset.startingLayers[0].layer)
  assert.notEqual(session.preset.fixedArt, variant.preset.fixedArt)

  // A session opened from the same merchant variant stays independent.
  const other = createShopperSession(variant)
  const moved = apply(session, { type: 'move', layerId: 'caption', x: 4, y: 5 })
  assert.equal(textById(moved, 'caption').x, 4)
  assert.equal(textById(other, 'caption').x, 0)

  // There is nothing to undo or redo on a fresh session.
  const undone = undoShopper(session)
  assert.deepEqual(undone.preset, session.preset)
  assert.equal(undone.finishId, session.finishId)
  const redone = redoShopper(session)
  assert.deepEqual(redone.preset, session.preset)
  assert.equal(redone.finishId, session.finishId)
})

test('each layer permission flag enables only its own edit', () => {
  const variant = sampleVariant()
  const cases: { id: string; allowed: Record<string, unknown>; denied: Record<string, unknown>[] }[] = [
    {
      id: 'move-only',
      allowed: { type: 'move', layerId: 'move-only', x: 2, y: 3 },
      denied: [
        { type: 'rotate', layerId: 'move-only', rotation: 10 },
        { type: 'resize', layerId: 'move-only', size: 12 },
        { type: 'bend', layerId: 'move-only', curved: false, direction: 'up', radius: 50 },
      ],
    },
    {
      id: 'rotate-only',
      allowed: { type: 'rotate', layerId: 'rotate-only', rotation: 15 },
      denied: [
        { type: 'move', layerId: 'rotate-only', x: 2, y: 3 },
        { type: 'resize', layerId: 'rotate-only', size: 12 },
        { type: 'bend', layerId: 'rotate-only', curved: false, direction: 'up', radius: 50 },
      ],
    },
    {
      id: 'resize-only',
      allowed: { type: 'resize', layerId: 'resize-only', size: 12 },
      denied: [
        { type: 'move', layerId: 'resize-only', x: 2, y: 3 },
        { type: 'rotate', layerId: 'resize-only', rotation: 15 },
        { type: 'bend', layerId: 'resize-only', curved: false, direction: 'up', radius: 50 },
      ],
    },
    {
      id: 'bend-only',
      allowed: { type: 'bend', layerId: 'bend-only', curved: true, direction: 'down', radius: 40 },
      denied: [
        { type: 'move', layerId: 'bend-only', x: 2, y: 3 },
        { type: 'rotate', layerId: 'bend-only', rotation: 15 },
        { type: 'resize', layerId: 'bend-only', size: 12 },
      ],
    },
  ]

  for (const row of cases) {
    const session = createShopperSession(variant)
    const before = clone(session.preset)
    for (const value of row.denied) expectDenied(session, value)
    const next = apply(session, row.allowed)
    assert.notEqual(next, session)
    assert.deepEqual(session.preset, before, `${row.id}: a denied edit must not change the source`)
    assert.notEqual(next.preset, session.preset)
  }

  // A caption with every geometric flag off still accepts wording.
  const locked = createShopperSession(variant)
  for (const value of [
    { type: 'move', layerId: 'locked', x: 1, y: 1 },
    { type: 'rotate', layerId: 'locked', rotation: 10 },
    { type: 'resize', layerId: 'locked', size: 12 },
    { type: 'bend', layerId: 'locked', curved: true, direction: 'up', radius: 50 },
  ])
    expectDenied(locked, value)
  const worded = apply(locked, { type: 'wording', layerId: 'locked', text: 'OK' })
  assert.equal(textById(worded, 'locked').text, 'OK')

  // Graphic permissions are independent as well.
  const graphics = createShopperSession(variant)
  const markBefore = clone(graphicById(graphics, 'mark'))
  const rotated = apply(graphics, { type: 'rotate', layerId: 'mark', rotation: -90 })
  assert.deepEqual(graphicById(rotated, 'mark'), { ...markBefore, rotation: -90 })
  const scaled = apply(graphics, { type: 'resize', layerId: 'mark', scale: 2 })
  assert.deepEqual(graphicById(scaled, 'mark'), { ...markBefore, scale: 2 })
  expectDenied(graphics, { type: 'move', layerId: 'mark', x: 1, y: 1 })
  expectDenied(graphics, { type: 'bend', layerId: 'mark', curved: true, direction: 'up', radius: 50 })

  const sketchBefore = clone(graphicById(graphics, 'sketch'))
  const movedSketch = apply(graphics, { type: 'move', layerId: 'sketch', x: -3, y: 4 })
  assert.deepEqual(graphicById(movedSketch, 'sketch'), { ...sketchBefore, x: -3, y: 4 })
  // Bend is enabled on the drawing, but only captions may bend.
  expectDenied(graphics, { type: 'bend', layerId: 'sketch', curved: true, direction: 'up', radius: 50 })
})

test('move changes only the millimetre position of the targeted layer', () => {
  const session = createShopperSession(sampleVariant())
  const captionBefore = clone(textById(session, 'caption'))
  const next = apply(session, { type: 'move', layerId: 'caption', x: 12.5, y: -7 })
  assert.deepEqual(textById(next, 'caption'), { ...captionBefore, x: 12.5, y: -7 })
  assert.deepEqual(textById(session, 'caption'), captionBefore)

  const sketchBefore = clone(graphicById(session, 'sketch'))
  const movedGraphic = apply(session, { type: 'move', layerId: 'sketch', x: -3.25, y: 4.5 })
  assert.deepEqual(graphicById(movedGraphic, 'sketch'), { ...sketchBefore, x: -3.25, y: 4.5 })

  for (const value of [
    { type: 'move', layerId: 'caption', x: Number.NaN, y: 0 },
    { type: 'move', layerId: 'caption', x: 0, y: Number.POSITIVE_INFINITY },
    { type: 'move', layerId: 'caption', x: '1', y: 0 },
    { type: 'move', layerId: 'caption', x: 1 },
    { type: 'move', layerId: 'caption', y: 1 },
  ])
    expectDenied(session, value)
})

test('rotate alone changes only rotation', () => {
  const session = createShopperSession(sampleVariant())
  const before = clone(textById(session, 'caption'))
  const next = apply(session, { type: 'rotate', layerId: 'caption', rotation: 45 })
  assert.deepEqual(textById(next, 'caption'), { ...before, rotation: 45 })

  const markBefore = clone(graphicById(session, 'mark'))
  const rotated = apply(session, { type: 'rotate', layerId: 'mark', rotation: -90 })
  assert.deepEqual(graphicById(rotated, 'mark'), { ...markBefore, rotation: -90 })

  const atMax = apply(createShopperSession(sampleVariant()), {
    type: 'rotate',
    layerId: 'caption',
    rotation: 360,
  })
  assert.equal(textById(atMax, 'caption').rotation, 360)
  const atMin = apply(createShopperSession(sampleVariant()), {
    type: 'rotate',
    layerId: 'caption',
    rotation: -360,
  })
  assert.equal(textById(atMin, 'caption').rotation, -360)
  expectDenied(session, { type: 'rotate', layerId: 'caption', rotation: 360.5 })
  expectDenied(session, { type: 'rotate', layerId: 'caption', rotation: -360.5 })
  expectDenied(session, { type: 'rotate', layerId: 'caption', rotation: 45, x: 0 })
})

test('resize changes text size or graphic scale and keeps the anchor', () => {
  const session = createShopperSession(sampleVariant())
  const captionBefore = clone(textById(session, 'resize-only'))
  const atMax = apply(session, { type: 'resize', layerId: 'resize-only', size: 60 })
  assert.deepEqual(textById(atMax, 'resize-only'), { ...captionBefore, size: 60 })
  assert.equal(textById(atMax, 'resize-only').x, captionBefore.x)
  assert.equal(textById(atMax, 'resize-only').y, captionBefore.y)
  const atMin = apply(session, { type: 'resize', layerId: 'resize-only', size: 1 })
  assert.deepEqual(textById(atMin, 'resize-only'), { ...captionBefore, size: 1 })
  for (const size of [0.5, 0, -1, 60.5]) {
    expectDenied(session, { type: 'resize', layerId: 'resize-only', size })
  }
  expectDenied(session, { type: 'resize', layerId: 'resize-only', scale: 2 })

  const markBefore = clone(graphicById(session, 'mark'))
  const atFull = apply(session, { type: 'resize', layerId: 'mark', scale: 100 })
  assert.deepEqual(graphicById(atFull, 'mark'), { ...markBefore, scale: 100 })
  assert.equal(graphicById(atFull, 'mark').x, markBefore.x)
  assert.equal(graphicById(atFull, 'mark').y, markBefore.y)
  for (const scale of [0, -1, 100.5]) {
    expectDenied(session, { type: 'resize', layerId: 'mark', scale })
  }
  expectDenied(session, { type: 'resize', layerId: 'mark', size: 2 })
})

test('bend applies only to captions and changes only its three fields', () => {
  const session = createShopperSession(sampleVariant())
  const before = clone(textById(session, 'caption'))
  const next = apply(session, {
    type: 'bend',
    layerId: 'caption',
    curved: true,
    direction: 'down',
    radius: 42.5,
  })
  assert.deepEqual(textById(next, 'caption'), {
    ...before,
    curved: true,
    direction: 'down',
    radius: 42.5,
  })
  const flat = apply(session, {
    type: 'bend',
    layerId: 'caption',
    curved: false,
    direction: 'up',
    radius: 85,
  })
  assert.deepEqual(textById(flat, 'caption'), { ...before, curved: false, direction: 'up', radius: 85 })

  for (const radius of [5, 1000]) {
    const bent = apply(session, { type: 'bend', layerId: 'caption', curved: true, direction: 'up', radius })
    assert.equal(textById(bent, 'caption').radius, radius)
  }
  for (const value of [
    { type: 'bend', layerId: 'caption', curved: true, direction: 'up', radius: 4.9 },
    { type: 'bend', layerId: 'caption', curved: true, direction: 'up', radius: 1000.5 },
    { type: 'bend', layerId: 'caption', curved: true, direction: 'sideways', radius: 50 },
    { type: 'bend', layerId: 'caption', curved: 'yes', direction: 'up', radius: 50 },
    { type: 'bend', layerId: 'caption', curved: true, direction: 'up' },
    { type: 'bend', layerId: 'caption', curved: true, radius: 50 },
    { type: 'bend', layerId: 'caption', direction: 'up', radius: 50 },
  ])
    expectDenied(session, value)
  // Bend permission is on for the drawing, but only captions may bend.
  expectDenied(session, { type: 'bend', layerId: 'sketch', curved: true, direction: 'up', radius: 50 })
  expectDenied(session, { type: 'bend', layerId: 'mark', curved: true, direction: 'up', radius: 50 })
  expectDenied(session, { type: 'bend', layerId: 'locked', curved: true, direction: 'up', radius: 50 })
})

test('wording respects caption maxLength and changes only the text', () => {
  const session = createShopperSession(sampleVariant())
  const before = clone(textById(session, 'caption'))
  const atMax = apply(session, { type: 'wording', layerId: 'caption', text: 'ABCDEFGHIJKL' })
  assert.equal(Array.from(textById(atMax, 'caption').text).length, 12)
  assert.deepEqual(textById(atMax, 'caption'), { ...before, text: 'ABCDEFGHIJKL' })
  assert.equal(textById(atMax, 'caption').x, before.x)
  assert.equal(textById(atMax, 'caption').rotation, before.rotation)

  expectDenied(session, { type: 'wording', layerId: 'caption', text: 'ABCDEFGHIJKLM' })
  expectDenied(session, { type: 'wording', layerId: 'mark', text: 'HELLO' })
  expectDenied(session, { type: 'wording', layerId: 'fixed-mark', text: 'HELLO' })
  expectDenied(session, { type: 'wording', layerId: 'caption' })
  expectDenied(session, { type: 'wording', layerId: 'caption', text: 42 })
  expectDenied(session, { type: 'wording', layerId: 'caption', text: 'OK', x: 1 })

  // Wording is the one personalization left on a fully locked caption.
  const lockedBefore = clone(textById(session, 'locked'))
  const locked = apply(session, { type: 'wording', layerId: 'locked', text: 'LOCKED' })
  assert.deepEqual(textById(locked, 'locked'), { ...lockedBefore, text: 'LOCKED' })
})

test('font must be a bundled font offered by the caption rules', () => {
  const session = createShopperSession(sampleVariant())
  const before = clone(textById(session, 'caption'))
  const oswald = apply(session, { type: 'font', layerId: 'caption', font: 'Oswald' })
  assert.deepEqual(textById(oswald, 'caption'), { ...before, font: 'Oswald' })

  expectDenied(session, { type: 'font', layerId: 'caption', font: 'Roboto Slab' })
  expectDenied(session, { type: 'font', layerId: 'caption', font: 'Comic Sans' })
  expectDenied(session, {
    type: 'font',
    layerId: 'caption',
    font: { id: 'a'.repeat(64), name: 'Local font', glyphs: [] },
  })
  expectDenied(session, { type: 'font', layerId: 'caption', font: 42 })
  expectDenied(session, { type: 'font', layerId: 'caption', font: 'Oswald', size: 10 })
  expectDenied(session, { type: 'font', layerId: 'mark', font: 'Inter' })
  // The locked caption offers only Inter.
  expectDenied(session, { type: 'font', layerId: 'locked', font: 'Oswald' })
})

test('wording is denied while a custom font is active until a bundled font is chosen', () => {
  const customFont = {
    id: 'a'.repeat(64),
    name: 'Local lettering',
    glyphs: Array.from('ABC', () => ({
      data: 'M-10 -1H10V1H-10Z',
      advance: 10,
      kerning: 0,
      missing: false,
    })),
  }
  const draft = sampleDraft()
  const entry = draft.startingLayers.find((row) => row.layer.id === 'caption')
  assert.ok(entry)
  if (entry.layer.type !== 'text') throw new Error('Expected caption')
  entry.layer = { ...entry.layer, text: 'ABC', font: customFont }
  // No restricted font list: every bundled font stays offered.
  entry.caption = rules(8, [])
  const variant = setVariantFinish(createVariantCopy(draft), 'satin')
  assert.equal(merchantDraftSchema.safeParse(variant.preset).success, true)
  const source = clone(variant)
  const session = createShopperSession(variant)
  const original = clone(textById(session, 'caption'))
  assert.deepEqual(original.font, customFont)

  // Static custom outlines cannot follow new wording until a font is chosen.
  const denied = apply(session, { type: 'wording', layerId: 'caption', text: 'XYZ' })
  assert.equal(denied, session, 'wording must be denied while a custom font is active')
  assert.deepEqual(textById(denied, 'caption'), original)
  assert.deepEqual(undoShopper(denied).preset, session.preset)
  assert.deepEqual(redoShopper(denied).preset, session.preset)

  // Empty offered fonts mean all bundled fonts; non-bundled choices stay denied.
  expectDenied(session, { type: 'font', layerId: 'caption', font: 'Comic Sans' })
  const bundled = apply(session, { type: 'font', layerId: 'caption', font: 'Oswald' })
  assert.equal(textById(bundled, 'caption').font, 'Oswald')
  assert.equal(textById(bundled, 'caption').text, 'ABC')

  const worded = apply(bundled, { type: 'wording', layerId: 'caption', text: 'XYZ' })
  assert.equal(textById(worded, 'caption').text, 'XYZ')
  assert.equal(textById(worded, 'caption').font, 'Oswald')

  const backToBundled = undoShopper(worded)
  assert.equal(textById(backToBundled, 'caption').text, 'ABC')
  assert.equal(textById(backToBundled, 'caption').font, 'Oswald')
  const restored = undoShopper(backToBundled)
  assert.deepEqual(textById(restored, 'caption'), original)
  assert.deepEqual(restored.preset, session.preset)
  assert.deepEqual(restored.preset.sector, session.preset.sector)
  assert.deepEqual(variant, source)
})

test('wording enforces the 128 code point layer schema limit beyond rule maxLength', () => {
  const draft = sampleDraft()
  const entry = draft.startingLayers.find((row) => row.layer.id === 'caption')
  assert.ok(entry)
  entry.caption = rules(128, ['Inter'])
  const variant = setVariantFinish(createVariantCopy(draft), 'satin')
  assert.equal(merchantDraftSchema.safeParse(variant.preset).success, true)
  const source = clone(variant)
  const session = createShopperSession(variant)
  const layer = textById(session, 'caption')
  const baseline = clone(session.preset)
  const astral = (count: number) => '😀'.repeat(count)
  const decomposed = (count: number) => 'e\u0301'.repeat(count)

  // The layer schema limit counts raw Unicode code points, so 65 and 128
  // astral code points are valid and wording preserves them exactly.
  for (const [text, count] of [
    [astral(65), 65],
    [astral(128), 128],
  ] as const) {
    assert.equal(Array.from(text).length, count)
    assert.equal(layerSchema.safeParse({ ...layer, text }).success, true)
    const edited = apply(session, { type: 'wording', layerId: 'caption', text })
    assert.notEqual(edited, session)
    assert.equal(textById(edited, 'caption').text, text)
    assert.equal(merchantDraftSchema.safeParse(edited.preset).success, true)
    assert.deepEqual(textById(undoShopper(edited), 'caption'), layer)
  }

  // 129 astral code points exceed both the rule and the layer schema limit.
  const tooMany = astral(129)
  assert.equal(Array.from(tooMany).length, 129)
  assert.equal(layerSchema.safeParse({ ...layer, text: tooMany }).success, false)
  const deniedAstral = apply(session, { type: 'wording', layerId: 'caption', text: tooMany })
  assert.equal(deniedAstral, session, 'wording beyond 128 code points must be denied')
  assert.deepEqual(deniedAstral.preset, baseline)
  assert.deepEqual(undoShopper(deniedAstral).preset, baseline)
  assert.deepEqual(redoShopper(deniedAstral).preset, baseline)

  // 64 decomposed e + combining acute pairs are legal: 128 raw code points fit
  // the schema and 64 normalized characters fit maxLength. Keep the raw form.
  const legalDecomposed = decomposed(64)
  assert.equal(Array.from(legalDecomposed.normalize()).length, 64)
  assert.equal(Array.from(legalDecomposed).length, 128)
  assert.notEqual(legalDecomposed, legalDecomposed.normalize())
  assert.equal(layerSchema.safeParse({ ...layer, text: legalDecomposed }).success, true)
  const acceptedDecomposed = apply(session, {
    type: 'wording',
    layerId: 'caption',
    text: legalDecomposed,
  })
  assert.notEqual(acceptedDecomposed, session)
  assert.equal(textById(acceptedDecomposed, 'caption').text, legalDecomposed)
  assert.equal(merchantDraftSchema.safeParse(acceptedDecomposed.preset).success, true)

  // 65 decomposed pairs are 65 normalized characters (within maxLength) but 130
  // raw code points, which layerSchema rejects. Wording must not normalize the
  // input or store an invalid preset; it must be denied with history intact.
  const invalidDecomposed = decomposed(65)
  assert.equal(Array.from(invalidDecomposed.normalize()).length, 65)
  assert.equal(Array.from(invalidDecomposed).length, 130)
  assert.equal(layerSchema.safeParse({ ...layer, text: invalidDecomposed }).success, false)
  const attempted = apply(session, {
    type: 'wording',
    layerId: 'caption',
    text: invalidDecomposed,
  })
  assert.equal(
    merchantDraftSchema.safeParse(attempted.preset).success,
    true,
    'wording must not create a preset that violates the layer schema text limit',
  )
  assert.equal(attempted, session, 'wording beyond 128 raw code points must be denied')
  assert.deepEqual(attempted.preset, baseline)
  assert.deepEqual(undoShopper(attempted).preset, baseline)
  assert.deepEqual(redoShopper(attempted).preset, baseline)
  assert.deepEqual(variant, source)
})

test('finish must be one of the options offered by the preset', () => {
  const session = createShopperSession(sampleVariant())
  assert.equal(session.finishId, 'satin')
  const preset = clone(session.preset)
  const black = apply(session, { type: 'finish', finishId: 'black' })
  assert.equal(black.finishId, 'black')
  assert.deepEqual(black.preset, preset)

  expectDenied(session, { type: 'finish', finishId: 'gold' })
  expectDenied(session, { type: 'finish', finishId: '' })
  expectDenied(session, { type: 'finish' })
  expectDenied(session, { type: 'finish', finishId: 42 })
  expectDenied(session, { type: 'finish', finishId: 'black', layerId: 'caption' })

  assert.equal(undoShopper(black).finishId, 'satin')
  assert.equal(redoShopper(undoShopper(black)).finishId, 'black')

  // An unreviewed copy with no selected finish can still choose an offered one.
  const empty = createShopperSession(createVariantCopy(sampleDraft()))
  assert.equal(empty.finishId, '')
  assert.equal(apply(empty, { type: 'finish', finishId: 'satin' }).finishId, 'satin')
})

test('fixed art, unknown layers, creation, deletion and template edits are denied', () => {
  const session = createShopperSession(sampleVariant())
  const snapshot = clone(session.preset)
  const denied: unknown[] = [
    { type: 'move', layerId: 'fixed-mark', x: 1, y: 1 },
    { type: 'rotate', layerId: 'fixed-mark', rotation: 5 },
    { type: 'resize', layerId: 'fixed-mark', scale: 2 },
    { type: 'bend', layerId: 'fixed-mark', curved: true, direction: 'up', radius: 50 },
    { type: 'wording', layerId: 'fixed-mark', text: 'X' },
    { type: 'font', layerId: 'fixed-mark', font: 'Inter' },
    { type: 'move', layerId: 'missing', x: 1, y: 1 },
    { type: 'create', layer: { id: 'new', type: 'svg' } },
    { type: 'delete', layerId: 'caption' },
    { type: 'duplicate', layerId: 'caption' },
    { type: 'surface', surface: {} },
    { type: 'sector', sector: {} },
    { type: 'template', template: {} },
    { type: 'photo', photo: {} },
    { type: 'field', field: {} },
    { type: 'markingField', field: {} },
    { type: 'provenance', provenance: {} },
    { type: 'variant', variant: {} },
  ]
  for (const value of denied) expectDenied(session, value)
  assert.deepEqual(session.preset, snapshot)
  assert.equal(session.preset.startingLayers.length, 8)
  assert.equal(session.preset.fixedArt.length, 1)
})

test('malformed, nonfinite and extra edit fields are denied without touching history', () => {
  const session = createShopperSession(sampleVariant())
  const moved = apply(session, { type: 'move', layerId: 'caption', x: 1, y: 2 })
  const malformed: unknown[] = [
    null,
    undefined,
    42,
    'move',
    [],
    {},
    { layerId: 'caption', x: 1, y: 2 },
    { type: 'unknown', layerId: 'caption' },
    { type: 'move', layerId: 'caption', x: 1 },
    { type: 'move', layerId: 'caption', y: 2 },
    { type: 'move', layerId: 42, x: 1, y: 2 },
    { type: 'move', layerId: 'caption', x: '1', y: 2 },
    { type: 'move', layerId: 'caption', x: 1, y: 2, rotation: 0 },
    { type: 'rotate', layerId: 'caption', rotation: '45' },
    { type: 'rotate', layerId: 'caption', rotation: 45, x: 0 },
    { type: 'resize', layerId: 'resize-only', size: '12' },
    { type: 'resize', layerId: 'mark', scale: 2, size: 12 },
    { type: 'bend', layerId: 'caption', curved: true, direction: 'up', radius: 50, x: 0 },
    { type: 'wording', layerId: 'caption', text: 'OK', font: 'Inter' },
    { type: 'font', layerId: 'caption', font: 'Inter', text: 'OK' },
  ]
  for (const value of malformed) expectDenied(moved, value)

  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    expectDenied(moved, { type: 'move', layerId: 'caption', x: value, y: 0 })
    expectDenied(moved, { type: 'move', layerId: 'caption', x: 0, y: value })
    expectDenied(moved, { type: 'rotate', layerId: 'caption', rotation: value })
    expectDenied(moved, { type: 'resize', layerId: 'resize-only', size: value })
    expectDenied(moved, { type: 'resize', layerId: 'mark', scale: value })
    expectDenied(moved, {
      type: 'bend',
      layerId: 'caption',
      curved: true,
      direction: 'up',
      radius: value,
    })
  }

  // The only history entry is still the move, so undo returns to the start.
  const undone = undoShopper(moved)
  assert.deepEqual(textById(undone, 'caption'), textById(session, 'caption'))
  const redone = redoShopper(undone)
  assert.deepEqual(textById(redone, 'caption'), textById(moved, 'caption'))
})

test('undo and redo walk the shopper history without mutating earlier sessions', () => {
  const variant = sampleVariant()
  const session = createShopperSession(variant)
  const base = clone(textById(session, 'caption'))

  const s1 = apply(session, { type: 'move', layerId: 'caption', x: 5, y: 6 })
  const s2 = apply(s1, { type: 'rotate', layerId: 'caption', rotation: 30 })
  const s3 = apply(s2, { type: 'wording', layerId: 'caption', text: 'HELLO' })
  const s1Before = clone(textById(s1, 'caption'))
  const s2Before = clone(textById(s2, 'caption'))
  const s3Before = clone(textById(s3, 'caption'))

  const back2 = undoShopper(s3)
  assert.deepEqual(textById(back2, 'caption'), s2Before)
  const back1 = undoShopper(back2)
  assert.deepEqual(textById(back1, 'caption'), s1Before)
  const back0 = undoShopper(back1)
  assert.deepEqual(textById(back0, 'caption'), base)
  const extraUndo = undoShopper(back0)
  assert.deepEqual(textById(extraUndo, 'caption'), base)

  const forward1 = redoShopper(back0)
  assert.deepEqual(textById(forward1, 'caption'), s1Before)
  const forward2 = redoShopper(forward1)
  assert.deepEqual(textById(forward2, 'caption'), s2Before)
  const forward3 = redoShopper(forward2)
  assert.deepEqual(textById(forward3, 'caption'), s3Before)
  const extraRedo = redoShopper(forward3)
  assert.deepEqual(textById(extraRedo, 'caption'), s3Before)

  // A new edit after undo discards the redo branch.
  const branch = apply(back1, { type: 'resize', layerId: 'caption', size: 20 })
  assert.equal(textById(branch, 'caption').size, 20)
  assert.equal(textById(branch, 'caption').rotation, 0)
  const afterBranch = redoShopper(branch)
  assert.equal(textById(afterBranch, 'caption').size, 20)
  assert.equal(textById(afterBranch, 'caption').rotation, 0)

  // Undo never mutates a session that already exists.
  assert.deepEqual(textById(s1, 'caption'), s1Before)
  assert.deepEqual(textById(s2, 'caption'), s2Before)
  assert.deepEqual(textById(s3, 'caption'), s3Before)
  assert.deepEqual(variant, sampleVariant())
})

test('undoing a wording edit does not move the layer', () => {
  const session = createShopperSession(sampleVariant())
  const base = clone(textById(session, 'caption'))
  const moved = apply(session, { type: 'move', layerId: 'caption', x: 5, y: 6 })
  const rotated = apply(moved, { type: 'rotate', layerId: 'caption', rotation: 30 })
  const worded = apply(rotated, { type: 'wording', layerId: 'caption', text: 'HELLO' })

  const back = undoShopper(worded)
  assert.equal(textById(back, 'caption').text, base.text)
  assert.equal(textById(back, 'caption').x, 5)
  assert.equal(textById(back, 'caption').y, 6)
  assert.equal(textById(back, 'caption').rotation, 30)

  const forward = redoShopper(back)
  assert.equal(textById(forward, 'caption').text, 'HELLO')
  assert.equal(textById(forward, 'caption').x, 5)
  assert.equal(textById(forward, 'caption').rotation, 30)
})

test('a fresh session after a rotation starts without the old history', () => {
  const baseline = sampleVariant()
  const baselineSnapshot = clone(baseline)
  const sector = clone(baseline.preset.sector)
  const withCaptionPermissions = (permissions: Partial<LayerPermissions>): MerchantVariant => {
    const draft = sampleDraft()
    const entry = draft.startingLayers.find((row) => row.layer.id === 'caption')
    assert.ok(entry)
    entry.permissions = flags(permissions)
    return setVariantFinish(createVariantCopy(draft), 'satin')
  }

  // Merchant baseline 1: the shared caption may rotate only.
  const rotateVariant = withCaptionPermissions({ rotate: true })
  const rotateSession = createShopperSession(rotateVariant)
  assert.deepEqual(startingEntry(rotateSession, 'caption').permissions, flags({ rotate: true }))
  expectDenied(rotateSession, { type: 'move', layerId: 'caption', x: 5, y: 6 })
  expectDenied(rotateSession, { type: 'resize', layerId: 'caption', size: 12 })
  expectDenied(rotateSession, {
    type: 'bend',
    layerId: 'caption',
    curved: true,
    direction: 'down',
    radius: 60,
  })
  const rotated = apply(rotateSession, { type: 'rotate', layerId: 'caption', rotation: 30 })
  assert.equal(textById(rotated, 'caption').id, 'caption')
  assert.equal(textById(rotated, 'caption').rotation, 30)
  assert.deepEqual(rotated.preset.sector, sector)
  assert.equal(rotateVariant.preset.startingLayers[0].layer.rotation, 0)
  assert.equal(baseline.preset.startingLayers[0].layer.rotation, 0)

  // Merchant baseline 2: a permission change opens a fresh session for the
  // same caption from the untouched baseline, now with every geometry flag off.
  const lockedVariant = withCaptionPermissions({})
  const fresh = createShopperSession(lockedVariant)
  const freshBefore = clone(fresh.preset)
  assert.equal(textById(fresh, 'caption').id, 'caption')
  assert.equal(textById(fresh, 'caption').rotation, 0)
  assert.deepEqual(startingEntry(fresh, 'caption').permissions, flags())
  assert.deepEqual(fresh.preset.sector, sector)
  assert.deepEqual(lockedVariant.preset.sector, sector)

  // No transform from the earlier session survives, and every transform is denied.
  for (const value of [
    { type: 'move', layerId: 'caption', x: 5, y: 6 },
    { type: 'rotate', layerId: 'caption', rotation: 30 },
    { type: 'resize', layerId: 'caption', size: 12 },
    { type: 'bend', layerId: 'caption', curved: true, direction: 'down', radius: 60 },
  ])
    expectDenied(fresh, value)
  assert.deepEqual(fresh.preset, freshBefore)

  // Wording stays permitted on the same caption and is the only history entry.
  const worded = apply(fresh, { type: 'wording', layerId: 'caption', text: 'FRESH' })
  assert.equal(textById(worded, 'caption').id, 'caption')
  assert.equal(textById(worded, 'caption').text, 'FRESH')
  assert.equal(textById(worded, 'caption').rotation, 0)
  assert.deepEqual(worded.preset.sector, sector)

  // Denied transforms after wording keep the edited session and its history.
  for (const value of [
    { type: 'move', layerId: 'caption', x: 5, y: 6 },
    { type: 'rotate', layerId: 'caption', rotation: 30 },
    { type: 'resize', layerId: 'caption', size: 12 },
    { type: 'bend', layerId: 'caption', curved: true, direction: 'down', radius: 60 },
  ])
    expectDenied(worded, value)

  const undone = undoShopper(worded)
  assert.deepEqual(textById(undone, 'caption'), textById(fresh, 'caption'))
  assert.equal(textById(undone, 'caption').rotation, 0)
  assert.deepEqual(undone.preset.sector, sector)
  const noMore = undoShopper(undone)
  assert.deepEqual(textById(noMore, 'caption'), textById(fresh, 'caption'))
  assert.equal(textById(noMore, 'caption').rotation, 0)

  const redone = redoShopper(undone)
  assert.equal(textById(redone, 'caption').text, 'FRESH')
  assert.equal(textById(redone, 'caption').rotation, 0)
  assert.deepEqual(redone.preset.sector, sector)
  const backAgain = undoShopper(redone)
  assert.deepEqual(textById(backAgain, 'caption'), textById(fresh, 'caption'))
  assert.equal(textById(backAgain, 'caption').rotation, 0)

  // The merchant baseline and both permission variants stay untouched.
  assert.deepEqual(baseline, baselineSnapshot)
  assert.deepEqual(rotateVariant.preset.sector, sector)
  assert.equal(textById(createShopperSession(baseline), 'caption').rotation, 0)
})

test('mixed layers keep their order and independent content', () => {
  const session = createShopperSession(sampleVariant())
  const order = draftLayers(session.preset).map((layer) => layer.id)
  const fixedArt = clone(session.preset.fixedArt)
  const untouched = session.preset.startingLayers
    .filter((entry) => !['caption', 'mark'].includes(entry.layer.id))
    .map((entry) => clone(entry))

  const moved = apply(session, { type: 'move', layerId: 'caption', x: 3, y: 4 })
  const scaled = apply(moved, { type: 'resize', layerId: 'mark', scale: 2 })
  const bent = apply(scaled, {
    type: 'bend',
    layerId: 'caption',
    curved: true,
    direction: 'down',
    radius: 44,
  })

  assert.deepEqual(
    draftLayers(bent.preset).map((layer) => layer.id),
    order,
  )
  assert.deepEqual(bent.preset.fixedArt, fixedArt)
  for (const entry of untouched) {
    assert.deepEqual(
      bent.preset.startingLayers.find((row) => row.layer.id === entry.layer.id),
      entry,
    )
  }
  assert.deepEqual(startingEntry(bent, 'caption').permissions, startingEntry(session, 'caption').permissions)
  assert.equal(textById(bent, 'caption').x, 3)
  assert.equal(textById(bent, 'caption').radius, 44)
  assert.equal(graphicById(bent, 'mark').scale, 2)
})

test('template, sector, field, photo, calibration and provenance stay locked', () => {
  const session = createShopperSession(sampleVariant())
  const locked = {
    surface: clone(session.preset.surface),
    sector: clone(session.preset.sector),
    markingField: clone(session.preset.markingField),
    provenance: clone(session.preset.provenance),
    variant: clone(session.preset.variant),
    face: clone(session.preset.face),
    finishes: clone(session.preset.finishes),
    fixedArt: clone(session.preset.fixedArt),
    units: session.preset.units,
    kind: session.preset.kind,
    version: session.preset.version,
  }

  const moved = apply(session, { type: 'move', layerId: 'caption', x: 1, y: 2 })
  const rotated = apply(moved, { type: 'rotate', layerId: 'caption', rotation: 10 })
  const resized = apply(rotated, { type: 'resize', layerId: 'caption', size: 11 })
  const bent = apply(resized, {
    type: 'bend',
    layerId: 'caption',
    curved: true,
    direction: 'down',
    radius: 90,
  })
  const worded = apply(bent, { type: 'wording', layerId: 'caption', text: 'TEMPLATE' })
  const fonted = apply(worded, { type: 'font', layerId: 'caption', font: 'Oswald' })
  const finished = apply(fonted, { type: 'finish', finishId: 'black' })

  assert.deepEqual(finished.preset.surface, locked.surface)
  assert.deepEqual(finished.preset.sector, locked.sector)
  assert.deepEqual(finished.preset.markingField, locked.markingField)
  assert.deepEqual(finished.preset.provenance, locked.provenance)
  assert.deepEqual(finished.preset.variant, locked.variant)
  assert.deepEqual(finished.preset.face, locked.face)
  assert.deepEqual(finished.preset.finishes, locked.finishes)
  assert.deepEqual(finished.preset.fixedArt, locked.fixedArt)
  assert.equal(finished.preset.units, 'mm')
  assert.equal(finished.preset.kind, 'merchant-draft')
  assert.equal(finished.preset.version, 1)
  // Calibration and the photo stay paired and unchanged.
  assert.deepEqual(finished.preset.surface.reference, locked.surface.reference)
  assert.deepEqual(finished.preset.surface.photo, locked.surface.photo)
  assert.equal(finished.finishId, 'black')
})

test('a variant without a machine field opens and edits without an account', () => {
  const draft = sampleDraft()
  delete draft.markingField
  const variant = createVariantCopy(draft)
  const session = createShopperSession(variant)
  assert.equal(session.preset.markingField, undefined)

  const moved = apply(session, { type: 'move', layerId: 'caption', x: 1, y: 1 })
  assert.equal(textById(moved, 'caption').x, 1)
  assert.deepEqual(undoShopper(moved).preset, session.preset)
})

test('applying edits never mutates the merchant draft or the variant', () => {
  const variant = sampleVariant()
  const source = clone(variant)
  const session = createShopperSession(variant)
  const preset = clone(session.preset)

  let next = apply(session, { type: 'move', layerId: 'caption', x: 1, y: 2 })
  next = apply(next, { type: 'rotate', layerId: 'caption', rotation: 20 })
  next = apply(next, { type: 'resize', layerId: 'mark', scale: 3 })
  next = apply(next, { type: 'bend', layerId: 'caption', curved: true, direction: 'down', radius: 70 })
  next = apply(next, { type: 'wording', layerId: 'caption', text: 'SHOPPER' })
  next = apply(next, { type: 'font', layerId: 'caption', font: 'Oswald' })
  next = apply(next, { type: 'finish', finishId: 'black' })

  assert.notEqual(next, session)
  assert.notEqual(next.preset, session.preset)
  assert.notEqual(textById(next, 'caption'), textById(session, 'caption'))
  assert.deepEqual(session.preset, preset)
  assert.deepEqual(variant, source)

  // One undo reverts only the last edit, the finish change, and keeps the
  // earlier wording, font, bend, resize, rotation and move.
  const undone = undoShopper(next)
  assert.equal(undone.finishId, 'satin')
  assert.equal(textById(undone, 'caption').text, 'SHOPPER')
  assert.equal(textById(undone, 'caption').font, 'Oswald')
  assert.equal(textById(undone, 'caption').rotation, 20)
  assert.equal(graphicById(undone, 'mark').scale, 3)
  assert.deepEqual(variant, source)
})
