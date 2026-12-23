import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'opentype.js'
import paper from 'paper'
import {
  measure,
  outlineRun,
  toItem,
  type Caption,
  type Fonts,
  type Layer,
  type Measured,
} from '../src/geometry/geometry.ts'
import { engravingArea, type Shape, type Surface } from '../src/geometry/surface.ts'
import {
  draftLayers,
  merchantDraftSchema,
  type CaptionRules,
  type LayerPermissions,
  type MerchantDraft,
  type StartingLayer,
} from '../src/merchant/draft.ts'
import { createVariantCopy, setVariantFinish, type MerchantVariant } from '../src/merchant/variant.ts'
import { createShopperSession, type ShopperSession } from '../src/shopper/session.ts'
import { validateShopperSubmission } from '../src/shopper/fit.ts'
import { artworkSvg, outputLayout } from '../src/export/output.ts'
import template from '../references/chainring/template.json' with { type: 'json' }

type AffectedLetter = { index: number; char: string; outside: string }
type MeasuredWithLetters = Measured & { affectedLetters?: AffectedLetter[] }

const photo = {
  name: 'reference.png',
  width: 1600,
  height: 1600,
  src: 'data:image/png;base64,' + readFileSync('tests/fixtures/blank.png', 'base64'),
}

const pixels = Object.values(template.calibration.holeCentersPx).map(([x, y]) => ({ x, y }))
const holes = pixels.map(({ x, y }) => toItem([x, y], template.calibration))
const reference = {
  pixels: pixels.map((point) => ({ ...point })),
  mm: template.calibration.nominalDiameterMm,
}
const chainringSector = { inner: 70, outer: 100, angle: 0, sweep: 120 }

function loadFace(family: string, weight = 600) {
  return ['latin', 'cyrillic'].map((subset) => {
    const bytes = readFileSync(
      `node_modules/@fontsource/${family}/files/${family}-${subset}-${weight}-normal.woff`,
    )
    return parse(Uint8Array.from(bytes).buffer)
  })
}

const fonts: Fonts = {
  Inter: loadFace('inter'),
  Oswald: loadFace('oswald'),
}

const clone = <T>(value: T): T => structuredClone(value)

function circle(center: { x: number; y: number }, radius: number): Shape {
  return {
    kind: 'Circle',
    points: [center, { x: center.x + radius, y: center.y }],
  }
}

function rules(overrides: Partial<CaptionRules> = {}): CaptionRules {
  return {
    required: true,
    maxLength: 18,
    fonts: ['Inter', 'Oswald'],
    ...overrides,
  }
}

function caption(id = 'caption', overrides: Partial<Caption> = {}): Caption {
  return {
    id,
    type: 'text',
    text: 'ALPINE',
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

function storedCustomFont(id: string, count: number) {
  return {
    id: id.repeat(64),
    name: 'Stored lettering',
    glyphs: Array.from({ length: count }, () => ({
      data: 'M-250 -350H250V350H-250Z',
      advance: 600,
      kerning: 0,
      missing: false,
    })),
  }
}

type SvgLayer = Extract<Layer, { type: 'svg' }>
type DrawingLayer = Extract<Layer, { type: 'drawing' }>

function fixedMark(overrides: Partial<SvgLayer> = {}): SvgLayer {
  return {
    id: 'fixed-mark',
    type: 'svg',
    name: 'Fixed mark',
    color: '#FFFFFF',
    rotation: 0,
    x: 0,
    y: -95,
    scale: 1,
    paths: ['M-10 -1H10V1H-10Z'],
    ...overrides,
  }
}

function editableMark(id = 'mark'): SvgLayer {
  return fixedMark({ id, name: 'Editable mark', y: -85, paths: ['M-5 -1H5V1H-5Z'] })
}

function sketch(id = 'sketch'): DrawingLayer {
  return {
    id,
    type: 'drawing',
    name: 'Sketch',
    color: '#FFFFFF',
    rotation: 0,
    x: 0,
    y: -85,
    scale: 1,
    pen: 1,
    lines: [
      [
        { x: -5, y: 0 },
        { x: 5, y: 0 },
      ],
    ],
  }
}

const flags = (enabled: Partial<LayerPermissions> = {}): LayerPermissions => ({
  move: false,
  rotate: false,
  resize: false,
  bend: false,
  ...enabled,
})

function starting(
  layer: Layer,
  permissions: Partial<LayerPermissions> = {},
  captionRules?: CaptionRules,
): StartingLayer {
  return {
    layer,
    permissions: flags(permissions),
    ...(captionRules ? { caption: captionRules } : {}),
  }
}

function baseDraft(): MerchantDraft {
  return {
    kind: 'merchant-draft',
    version: 1,
    units: 'mm',
    variant: { id: 'pass-quest-56t-aero', name: 'PASS QUEST 56T four-bolt AERO' },
    face: { id: 'pictured-front', name: 'Pictured face' },
    surface: {
      photo: clone(photo),
      reference: clone(reference),
      exclusions: holes.slice(0, 2).map((hole) => circle(hole, 5.12)),
      clearance: 0.5,
    },
    sector: { ...chainringSector },
    startingLayers: [starting(caption(), { move: true, rotate: true, resize: true, bend: true }, rules())],
    fixedArt: [fixedMark()],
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
        note: 'Merchant-selected ring sector 70–100 mm',
      },
    },
  }
}

function entryOf(draft: MerchantDraft, id = 'caption'): StartingLayer {
  const entry = draft.startingLayers.find((row) => row.layer.id === id)
  assert.ok(entry, `missing starting layer ${id}`)
  return entry
}

function captionLayerOf(draft: MerchantDraft, id = 'caption'): Caption {
  const { layer } = entryOf(draft, id)
  if (layer.type !== 'text') throw new Error(`expected starting caption ${id}`)
  return layer
}

function makeVariant(mutate?: (draft: MerchantDraft) => void, finishId = 'satin'): MerchantVariant {
  const draft = baseDraft()
  mutate?.(draft)
  const checked = merchantDraftSchema.safeParse(draft)
  assert.equal(checked.success, true, checked.success ? '' : checked.error.message)
  return setVariantFinish(createVariantCopy(draft), finishId)
}

function validate(
  session: ShopperSession,
  name: string | null,
  options: { fonts?: Fonts; nameLayerId?: string } = {},
) {
  return validateShopperSubmission(session, {
    fonts: options.fonts ?? fonts,
    nameLayerId: options.nameLayerId ?? 'caption',
    name,
  })
}

function codes(result: { blockers: { code: string }[] }): string[] {
  return result.blockers.map((blocker) => blocker.code)
}

function lettersOf(measured: Measured): AffectedLetter[] | undefined {
  return (measured as MeasuredWithLetters).affectedLetters
}

function expectedMeasured(session: ShopperSession, suppliedFonts: Fonts): Measured[] {
  const area = engravingArea(
    session.preset.surface as Surface,
    session.preset.sector ?? { inner: 0.1, outer: 0.2, angle: 0, sweep: 1 },
  )
  return draftLayers(session.preset).map((layer) => measure(layer, area, suppliedFonts))
}

function assertMeasuredParity(actual: Measured[], expected: Measured[]) {
  assert.equal(actual.length, expected.length, 'measured must include every design layer')
  const byId = new Map(actual.map((row) => [row.layer.id, row]))
  for (const want of expected) {
    const got = byId.get(want.layer.id)
    assert.ok(got, `missing measured layer ${want.layer.id}`)
    assert.equal(got.valid, want.valid, `${want.layer.id}: valid`)
    assert.equal(got.error, want.error, `${want.layer.id}: error`)
    assert.deepEqual(got.paths, want.paths, `${want.layer.id}: full paths`)
    assert.deepEqual(got.outside, want.outside, `${want.layer.id}: outside paths`)
    if (want.bounds === undefined) {
      assert.equal(got.bounds, undefined, `${want.layer.id}: unexpected bounds`)
    } else {
      const gotBounds = got.bounds
      assert.ok(gotBounds, `${want.layer.id}: missing bounds`)
      assert.equal(gotBounds.x, want.bounds.x, `${want.layer.id}: bounds x`)
      assert.equal(gotBounds.y, want.bounds.y, `${want.layer.id}: bounds y`)
      assert.equal(gotBounds.width, want.bounds.width, `${want.layer.id}: bounds width`)
      assert.equal(gotBounds.height, want.bounds.height, `${want.layer.id}: bounds height`)
    }
    if (want.baseline === undefined) {
      assert.equal(got.baseline, undefined, `${want.layer.id}: unexpected baseline`)
    } else {
      const gotBaseline = got.baseline
      assert.ok(gotBaseline, `${want.layer.id}: missing baseline`)
      assert.equal(gotBaseline.length, want.baseline.length, `${want.layer.id}: baseline length`)
      assert.equal(gotBaseline.descent, want.baseline.descent, `${want.layer.id}: baseline descent`)
    }
  }
}

test('valid curved chainring submission measures the whole design exactly without review, account or machine profile', () => {
  const variant = makeVariant()
  assert.equal(variant.review.status, 'unreviewed')
  assert.equal(variant.preset.markingField, undefined)
  const session = createShopperSession(variant)
  assert.equal(session.finishId, 'satin')
  assert.equal(session.preset.sector?.inner, 70)
  assert.equal(session.preset.sector?.outer, 100)
  assert.equal(captionLayerOf(session.preset).radius, 85)

  const sessionBefore = clone(session)
  const variantBefore = clone(variant)
  const result = validate(session, 'ALPINE')

  assert.equal(result.valid, true, JSON.stringify(result.blockers))
  assert.deepEqual(result.blockers, [])
  assertMeasuredParity(result.measured, expectedMeasured(session, fonts))
  assert.deepEqual(
    result.measured.map((row) => row.layer.id),
    draftLayers(session.preset).map((layer) => layer.id),
  )

  const fixedMeasured = result.measured.find((row) => row.layer.id === 'fixed-mark')
  assert.ok(fixedMeasured)
  assert.equal(fixedMeasured.valid, true)
  assert.deepEqual(fixedMeasured.outside, [])

  const captionMeasured = result.measured.find((row) => row.layer.id === 'caption')
  assert.ok(captionMeasured)
  assert.equal(captionMeasured.valid, true, captionMeasured.error)
  assert.deepEqual(captionMeasured.outside, [])
  assert.deepEqual(lettersOf(captionMeasured) ?? [], [])
  assert.deepEqual(result.affectedLetters, [])

  // Re-entering the same spelling is allowed; validating never edits the session.
  const repeated = validate(session, 'ALPINE')
  assert.equal(repeated.valid, true, JSON.stringify(repeated.blockers))
  assert.deepEqual(repeated.blockers, [])
  assert.deepEqual(session, sessionBefore)
  assert.deepEqual(variant, variantBefore)
})

test('null is example-only, blank names always fail, and stale wording still measures stored art', () => {
  const variant = makeVariant()
  const session = createShopperSession(variant)
  const before = clone(session)
  const expected = expectedMeasured(session, fonts)

  for (const [name, code] of [
    [null, 'example-only'],
    ['', 'blank'],
    [' ', 'blank'],
    ['   ', 'blank'],
    ['\t\n ', 'blank'],
  ] as const) {
    const result = validate(session, name)
    assert.equal(result.valid, false, JSON.stringify(name))
    assert.ok(codes(result).includes(code), `${JSON.stringify(name)}: ${codes(result).join(', ')}`)
    assertMeasuredParity(result.measured, expected)
    assert.deepEqual(session, before)
  }

  for (const stale of ['ALPIN', 'ALPINES', 'alpine', 'ALPINE ', ' ALPINE']) {
    const result = validate(session, stale)
    assert.equal(result.valid, false, stale)
    assert.ok(codes(result).includes('stale-name'), `${stale}: ${codes(result).join(', ')}`)
    assertMeasuredParity(result.measured, expected)
    assert.deepEqual(session, before)
  }

  const spacedVariant = makeVariant((draft) => {
    captionLayerOf(draft).text = ' ALPINE '
    entryOf(draft).caption = rules({ required: true, maxLength: 8, fonts: ['Inter'] })
  })
  const spacedSession = createShopperSession(spacedVariant)
  const spaced = validate(spacedSession, ' ALPINE ')
  assert.equal(spaced.valid, true, JSON.stringify(spaced.blockers))
  assert.deepEqual(spaced.blockers, [])
  assertMeasuredParity(spaced.measured, expectedMeasured(spacedSession, fonts))

  const trimmed = validate(spacedSession, 'ALPINE')
  assert.equal(trimmed.valid, false)
  assert.ok(codes(trimmed).includes('stale-name'))
  assert.equal(captionLayerOf(spacedSession.preset).text, ' ALPINE ')
  assertMeasuredParity(trimmed.measured, expectedMeasured(spacedSession, fonts))
})

test('name limits count NFC code points, preserve exact raw spelling and enforce the 128 raw cap', () => {
  const limitVariant = makeVariant((draft) => {
    captionLayerOf(draft).text = 'PASS 56'
    entryOf(draft).caption = rules({ required: true, maxLength: 7, fonts: ['Inter'] })
  })
  const limitSession = createShopperSession(limitVariant)
  assert.equal(Array.from('PASS 56'.normalize()).length, 7)
  const atLimit = validate(limitSession, 'PASS 56')
  assert.equal(atLimit.valid, true, JSON.stringify(atLimit.blockers))
  assert.deepEqual(atLimit.blockers, [])

  const tooLong = validate(limitSession, 'PASS 567')
  assert.equal(tooLong.valid, false)
  assert.ok(codes(tooLong).includes('over-limit'))
  assert.ok(codes(tooLong).includes('stale-name'))
  assertMeasuredParity(tooLong.measured, expectedMeasured(limitSession, fonts))

  // A saved draft that already violates its merchant limit is still measured.
  const invalidDraft = makeVariant((draft) => {
    captionLayerOf(draft).text = 'ALPINES'
    entryOf(draft).caption = rules({ required: true, maxLength: 6, fonts: ['Inter'] })
  })
  const invalidSession = createShopperSession(invalidDraft)
  const storedOverLimit = validate(invalidSession, 'ALPINES')
  assert.equal(storedOverLimit.valid, false)
  assert.ok(codes(storedOverLimit).includes('over-limit'))
  assert.ok(!codes(storedOverLimit).includes('stale-name'))
  assertMeasuredParity(storedOverLimit.measured, expectedMeasured(invalidSession, fonts))

  // Exact string equality is required even when NFC normalization is identical.
  const nfcVariant = makeVariant((draft) => {
    captionLayerOf(draft).text = 'Caf\u00e9'
    entryOf(draft).caption = rules({ required: true, maxLength: 4, fonts: ['Inter'] })
  })
  const nfcSession = createShopperSession(nfcVariant)
  assert.equal(validate(nfcSession, 'Caf\u00e9').valid, true)
  const nfdName = 'Cafe\u0301'
  assert.equal(Array.from(nfdName.normalize()).length, 4)
  const nfdResult = validate(nfcSession, nfdName)
  assert.equal(nfdResult.valid, false)
  assert.ok(codes(nfdResult).includes('stale-name'))
  assert.ok(!codes(nfdResult).includes('over-limit'))
  assertMeasuredParity(nfdResult.measured, expectedMeasured(nfcSession, fonts))

  // 64 decomposed pairs are 128 raw code points and 64 NFC code points.
  const raw64 = 'e\u0301'.repeat(64)
  const rawVariant = makeVariant((draft) => {
    captionLayerOf(draft).text = raw64
    entryOf(draft).caption = rules({ required: true, maxLength: 64, fonts: ['Inter'] })
  })
  const rawSession = createShopperSession(rawVariant)
  assert.equal(Array.from(raw64).length, 128)
  assert.equal(Array.from(raw64.normalize()).length, 64)
  const rawBoundary = validate(rawSession, raw64)
  assert.ok(
    !codes(rawBoundary).includes('over-limit'),
    `128 raw code points must stay within the cap: ${codes(rawBoundary).join(', ')}`,
  )
  assert.ok(!codes(rawBoundary).includes('stale-name'))
  assertMeasuredParity(rawBoundary.measured, expectedMeasured(rawSession, fonts))

  // 129 raw code points with only 65 NFC code points still exceed the raw cap.
  const raw129 = 'e\u0301'.repeat(64) + 'e'
  const raw128Variant = makeVariant((draft) => {
    captionLayerOf(draft).text = 'Caf\u00e9'
    entryOf(draft).caption = rules({ required: true, maxLength: 128, fonts: ['Inter'] })
  })
  const raw128Session = createShopperSession(raw128Variant)
  assert.equal(Array.from(raw129).length, 129)
  assert.equal(Array.from(raw129.normalize()).length, 65)
  const overRaw = validate(raw128Session, raw129)
  assert.equal(overRaw.valid, false)
  assert.ok(codes(overRaw).includes('over-limit'))
  assertMeasuredParity(overRaw.measured, expectedMeasured(raw128Session, fonts))
})

test('target must be a starting text layer on every invalid target while the full design still measures', () => {
  const variant = makeVariant((draft) => {
    draft.startingLayers.push(starting(editableMark('mark'), {}))
    draft.startingLayers.push(starting(sketch('sketch'), {}))
  })
  const session = createShopperSession(variant)
  const before = clone(session)
  const expected = expectedMeasured(session, fonts)

  for (const nameLayerId of ['missing', 'fixed-mark', 'mark', 'sketch', '', ' ']) {
    const result = validate(session, 'ALPINE', { nameLayerId })
    assert.equal(result.valid, false, nameLayerId)
    assert.ok(
      codes(result).includes('invalid-target'),
      `${JSON.stringify(nameLayerId)}: ${codes(result).join(', ')}`,
    )
    assertMeasuredParity(result.measured, expected)
    assert.deepEqual(session, before)
  }
})

test('caption font must be bundled, offered by the rules, and present in supplied real fonts', () => {
  const restricted = makeVariant((draft) => {
    entryOf(draft).caption = rules({ required: true, maxLength: 18, fonts: ['Oswald'] })
  })
  const restrictedSession = createShopperSession(restricted)
  const unoffered = validate(restrictedSession, 'ALPINE')
  assert.equal(unoffered.valid, false)
  assert.ok(codes(unoffered).includes('font'), codes(unoffered).join(', '))
  assertMeasuredParity(unoffered.measured, expectedMeasured(restrictedSession, fonts))

  const unrestricted = makeVariant((draft) => {
    captionLayerOf(draft).font = 'Oswald'
    entryOf(draft).caption = rules({ required: true, maxLength: 18, fonts: [] })
  })
  const unrestrictedSession = createShopperSession(unrestricted)
  const emptyList = validate(unrestrictedSession, 'ALPINE')
  assert.equal(emptyList.valid, true, JSON.stringify(emptyList.blockers))
  assert.deepEqual(emptyList.blockers, [])

  const offeredBoth = makeVariant((draft) => {
    entryOf(draft).caption = rules({ required: true, maxLength: 18, fonts: ['Inter', 'Oswald'] })
  })
  assert.equal(validate(createShopperSession(offeredBoth), 'ALPINE').valid, true)

  const oswaldVariant = makeVariant((draft) => {
    captionLayerOf(draft).font = 'Oswald'
    entryOf(draft).caption = rules({ required: true, maxLength: 18, fonts: ['Oswald'] })
  })
  const oswaldSession = createShopperSession(oswaldVariant)
  assert.equal(validate(oswaldSession, 'ALPINE').valid, true)

  const onlyInter: Fonts = { Inter: fonts.Inter }
  const missingResult = validate(oswaldSession, 'ALPINE', { fonts: onlyInter })
  assert.equal(missingResult.valid, false)
  assert.ok(codes(missingResult).includes('font'), codes(missingResult).join(', '))
  const area = engravingArea(oswaldSession.preset.surface as Surface, oswaldSession.preset.sector!)
  const expectedFixed = measure(oswaldSession.preset.fixedArt[0], area, onlyInter)
  assert.equal(missingResult.measured.length, draftLayers(oswaldSession.preset).length)
  const fixedMeasured = missingResult.measured.find((row) => row.layer.id === 'fixed-mark')
  assert.ok(fixedMeasured)
  assertMeasuredParity([fixedMeasured], [expectedFixed])
  const captionPlaceholder = missingResult.measured.find((row) => row.layer.id === 'caption')
  assert.ok(captionPlaceholder)
  assert.equal(captionPlaceholder.valid, false)
  assert.match(captionPlaceholder.error, /Missing lettering font/)
  assert.deepEqual(captionPlaceholder.paths, [])
  assert.deepEqual(captionPlaceholder.outside, [])

  const customVariant = makeVariant((draft) => {
    captionLayerOf(draft).font = {
      id: 'a'.repeat(64),
      name: 'Local lettering',
      glyphs: outlineRun('ALPINE', fonts.Inter ?? []),
    }
    entryOf(draft).caption = rules({ required: true, maxLength: 18, fonts: [] })
  })
  const customSession = createShopperSession(customVariant)
  const customResult = validate(customSession, 'ALPINE')
  assert.equal(customResult.valid, false)
  assert.ok(codes(customResult).includes('font'), codes(customResult).join(', '))
  assertMeasuredParity(customResult.measured, expectedMeasured(customSession, fonts))
})

test('submission requires a selected offered nonempty finish and stays independent of review or machine fit', () => {
  const base = makeVariant()
  const baseSession = createShopperSession(base)
  const valid = validate(baseSession, 'ALPINE')
  assert.equal(valid.valid, true, JSON.stringify(valid.blockers))
  assert.deepEqual(valid.blockers, [])
  assert.equal(base.review.status, 'unreviewed')
  assert.equal(base.preset.markingField, undefined)

  for (const finishId of ['', 'gold', '   ']) {
    const variant = makeVariant(undefined, finishId)
    const session = createShopperSession(variant)
    assert.equal(session.finishId, finishId)
    const result = validate(session, 'ALPINE')
    assert.equal(result.valid, false, JSON.stringify(finishId))
    assert.ok(codes(result).includes('finish'), `${JSON.stringify(finishId)}: ${codes(result).join(', ')}`)
    assertMeasuredParity(result.measured, expectedMeasured(session, fonts))
  }

  const noOffers = makeVariant((draft) => {
    draft.finishes = []
  })
  const noOfferSession = createShopperSession(noOffers)
  const noFinish = validate(noOfferSession, 'ALPINE')
  assert.equal(noFinish.valid, false)
  assert.ok(codes(noFinish).includes('finish'))

  const conflict = makeVariant((draft) => {
    draft.markingField = { x: 0, y: -85, width: 60, height: 40, mode: 'fixed' }
  })
  const conflictSession = createShopperSession(conflict)
  const conflictResult = validate(conflictSession, 'ALPINE')
  assert.equal(conflictResult.valid, true, JSON.stringify(conflictResult.blockers))
  assert.deepEqual(conflictResult.blockers, [])
  assert.equal(conflict.review.status, 'unreviewed')
})

test('calibration, missing area and empty area mirror variant thresholds while draft measurement remains available', () => {
  const uncalibrated = makeVariant((draft) => {
    delete draft.surface.reference
  })
  const uncalibratedSession = createShopperSession(uncalibrated)
  const noScale = validate(uncalibratedSession, 'ALPINE')
  assert.equal(noScale.valid, false)
  assert.ok(codes(noScale).includes('uncalibrated'), codes(noScale).join(', '))
  assertMeasuredParity(noScale.measured, expectedMeasured(uncalibratedSession, fonts))

  const noArea = makeVariant((draft) => {
    delete draft.sector
  })
  const noAreaSession = createShopperSession(noArea)
  const noAreaBefore = clone(noAreaSession)
  const missingArea = validate(noAreaSession, 'ALPINE')
  assert.equal(missingArea.valid, false)
  assert.ok(codes(missingArea).includes('no-area'), codes(missingArea).join(', '))
  assert.ok(Array.isArray(missingArea.measured))
  assert.deepEqual(noAreaSession, noAreaBefore)

  const nullBoundary = makeVariant((draft) => {
    draft.surface.boundary = null
    delete draft.sector
  })
  const nullBoundaryResult = validate(createShopperSession(nullBoundary), 'ALPINE')
  assert.equal(nullBoundaryResult.valid, false)
  assert.ok(codes(nullBoundaryResult).includes('no-area'))

  const covered = makeVariant((draft) => {
    draft.surface.exclusions.push(circle({ x: 0, y: 0 }, 150))
  })
  const coveredSession = createShopperSession(covered)
  const coveredResult = validate(coveredSession, 'ALPINE')
  assert.equal(coveredResult.valid, false)
  assert.ok(codes(coveredResult).includes('empty-area'), codes(coveredResult).join(', '))

  const flat = makeVariant((draft) => {
    draft.surface.boundary = {
      kind: 'Rectangle',
      points: [
        { x: 0, y: -85 },
        { x: 0, y: -85 },
      ],
    }
    delete draft.sector
  })
  const flatResult = validate(createShopperSession(flat), 'ALPINE')
  assert.equal(flatResult.valid, false)
  assert.ok(codes(flatResult).includes('empty-area'), codes(flatResult).join(', '))

  // Variant.ts treats area <= 0.0001 as empty and anything larger as present.
  const tiny = makeVariant((draft) => {
    draft.surface.boundary = {
      kind: 'Rectangle',
      points: [
        { x: 0, y: 0 },
        { x: 0.01, y: -0.01 },
      ],
    }
    draft.surface.clearance = 0
    delete draft.sector
  })
  const tinyResult = validate(createShopperSession(tiny), 'ALPINE')
  assert.equal(tinyResult.valid, false)
  assert.ok(codes(tinyResult).includes('empty-area'), codes(tinyResult).join(', '))

  const small = makeVariant((draft) => {
    draft.surface.boundary = {
      kind: 'Rectangle',
      points: [
        { x: 0, y: 0 },
        { x: 0.02, y: -0.02 },
      ],
    }
    draft.surface.clearance = 0
    delete draft.sector
  })
  const smallResult = validate(createShopperSession(small), 'ALPINE')
  assert.equal(smallResult.valid, false)
  assert.ok(!codes(smallResult).includes('empty-area'), codes(smallResult).join(', '))
  assert.ok(codes(smallResult).includes('out-of-area'), codes(smallResult).join(', '))
})

test('fixed art, exclusions and all stored layers determine fit without clipping or mutation', () => {
  const base = makeVariant()
  const baseSession = createShopperSession(base)
  assert.equal(validate(baseSession, 'ALPINE').valid, true)

  const fixedOutside = makeVariant((draft) => {
    draft.fixedArt[0].x = 80
  })
  const fixedSession = createShopperSession(fixedOutside)
  const fixedBefore = clone(fixedSession)
  const fixedResult = validate(fixedSession, 'ALPINE')
  assert.equal(fixedResult.valid, false)
  assert.ok(
    fixedResult.blockers.some(
      (blocker) => blocker.code === 'out-of-area' && blocker.layerId === 'fixed-mark',
    ),
    JSON.stringify(fixedResult.blockers),
  )
  assertMeasuredParity(fixedResult.measured, expectedMeasured(fixedSession, fonts))
  const fixedMeasured = fixedResult.measured.find((row) => row.layer.id === 'fixed-mark')
  assert.ok(fixedMeasured)
  assert.ok(fixedMeasured.outside.length > 0)
  assert.deepEqual(fixedResult.affectedLetters, [])
  assert.deepEqual(fixedSession, fixedBefore)

  const exclusionVariant = makeVariant((draft) => {
    captionLayerOf(draft).text = 'A B'
    entryOf(draft).caption = rules({ required: true, maxLength: 10, fonts: ['Inter'] })
    draft.surface.exclusions.push(circle({ x: 5.5, y: -88.5 }, 4))
  })
  const exclusionSession = createShopperSession(exclusionVariant)
  const exclusionBefore = clone(exclusionSession)
  const exclusionResult = validate(exclusionSession, 'A B')
  assert.equal(exclusionResult.valid, false)
  assert.ok(
    exclusionResult.blockers.some(
      (blocker) => blocker.code === 'out-of-area' && blocker.layerId === 'caption',
    ),
    JSON.stringify(exclusionResult.blockers),
  )
  assert.ok(!codes(exclusionResult).includes('stale-name'))
  assertMeasuredParity(exclusionResult.measured, expectedMeasured(exclusionSession, fonts))
  const captionMeasured = exclusionResult.measured.find((row) => row.layer.id === 'caption')
  assert.ok(captionMeasured)
  assert.equal(captionMeasured.outside.length, 1)
  assert.deepEqual(lettersOf(captionMeasured), [{ index: 2, char: 'B', outside: captionMeasured.outside[0] }])
  assert.deepEqual(exclusionResult.affectedLetters, [
    { layerId: 'caption', index: 2, char: 'B', outside: captionMeasured.outside[0] },
  ])

  // The measured paths are the complete transformed glyphs, not clipped in-area pieces.
  const hugeArea = new paper.Path.Circle(new paper.Point(0, 0), 1000)
  const fullCaption = measure(captionLayerOf(exclusionSession.preset), hugeArea, fonts)
  assert.equal(fullCaption.valid, true)
  assert.deepEqual(fullCaption.outside, [])
  assert.deepEqual(captionMeasured.paths, fullCaption.paths)
  assert.equal(captionLayerOf(exclusionSession.preset).text, 'A B')
  assert.deepEqual(exclusionSession, exclusionBefore)

  const invalidMark = makeVariant((draft) => {
    draft.fixedArt[0] = fixedMark({ paths: ['M0 0'] })
  })
  const invalidSession = createShopperSession(invalidMark)
  const invalidResult = validate(invalidSession, 'ALPINE')
  assert.equal(invalidResult.valid, false)
  assert.ok(
    invalidResult.blockers.some(
      (blocker) => blocker.code === 'invalid-artwork' && blocker.layerId === 'fixed-mark',
    ),
    JSON.stringify(invalidResult.blockers),
  )
  assertMeasuredParity(invalidResult.measured, expectedMeasured(invalidSession, fonts))
  const invalidMeasured = invalidResult.measured.find((row) => row.layer.id === 'fixed-mark')
  assert.ok(invalidMeasured)
  assert.equal(invalidMeasured.valid, false)
  assert.match(invalidMeasured.error, /artwork/i)
})

test('stale accepted session with invalid over-limit input reports all blockers and measures stored art', () => {
  const variant = makeVariant((draft) => {
    captionLayerOf(draft).text = 'A B'
    entryOf(draft).caption = rules({ required: true, maxLength: 5, fonts: ['Inter'] })
    draft.surface.exclusions.push(circle({ x: 5.5, y: -88.5 }, 4))
  })
  const session = createShopperSession(variant)
  const sessionBefore = clone(session)
  const variantBefore = clone(variant)
  const staleInput = 'LONGER STALE NAME'
  assert.ok(Array.from(staleInput.normalize()).length > 5)

  const result = validate(session, staleInput)
  assert.equal(result.valid, false)
  for (const code of ['stale-name', 'over-limit', 'out-of-area']) {
    assert.ok(codes(result).includes(code), `missing ${code}: ${codes(result).join(', ')}`)
  }
  assertMeasuredParity(result.measured, expectedMeasured(session, fonts))
  const captionMeasured = result.measured.find((row) => row.layer.id === 'caption')
  assert.ok(captionMeasured)
  assert.equal(captionMeasured.outside.length, 1)
  assert.deepEqual(lettersOf(captionMeasured), [{ index: 2, char: 'B', outside: captionMeasured.outside[0] }])
  assert.deepEqual(result.affectedLetters, [
    { layerId: 'caption', index: 2, char: 'B', outside: captionMeasured.outside[0] },
  ])
  assert.equal(captionLayerOf(session.preset).text, 'A B')
  assert.deepEqual(session, sessionBefore)
  assert.deepEqual(variant, variantBefore)
})

for (const [label, text] of [
  ['blank', ''],
  ['whitespace', '   '],
] as const) {
  test(`${label} optional second caption is blocked by shopper validation when real export rejects it`, () => {
    const variant = makeVariant((draft) => {
      draft.startingLayers.push(
        starting(
          caption('second', { text, font: 'Inter' }),
          {},
          rules({ required: false, maxLength: 18, fonts: ['Inter'] }),
        ),
      )
    })
    const session = createShopperSession(variant)
    const before = clone(session)
    const surface = session.preset.surface as Surface
    const measured = expectedMeasured(session, fonts)
    const secondMeasured = measured.find((row) => row.layer.id === 'second')
    assert.ok(secondMeasured)
    assert.equal(secondMeasured.valid, false, `${label}: second caption must not measure as engraving`)
    const layout = outputLayout(measured, surface)
    assert.ok('reason' in layout, `${label}: real export must reject the design`)
    assert.ok((layout.reason ?? '').length > 0)
    assert.throws(() => artworkSvg(measured, surface), /Enter a caption/i, label)

    const result = validate(session, 'ALPINE')
    assert.equal(result.valid, false, `${label}: shopper cannot review an unexportable design`)
    assert.ok(
      result.blockers.some((blocker) => blocker.code === 'invalid-artwork' && blocker.layerId === 'second'),
      `${label}: ${JSON.stringify(result.blockers)}`,
    )
    assert.deepEqual(session, before)
  })
}

test('filled optional second caption remains exportable and reviewable', () => {
  const validVariant = makeVariant((draft) => {
    draft.startingLayers.push(
      starting(
        caption('second', { text: 'OK', font: 'Inter' }),
        {},
        rules({ required: false, maxLength: 18, fonts: ['Inter'] }),
      ),
    )
  })
  const validSession = createShopperSession(validVariant)
  const validSurface = validSession.preset.surface as Surface
  const validMeasured = expectedMeasured(validSession, fonts)
  assert.ok(
    validMeasured.every((row) => row.valid),
    JSON.stringify(validMeasured.map((row) => [row.layer.id, row.valid, row.error])),
  )
  const validLayout = outputLayout(validMeasured, validSurface)
  if ('reason' in validLayout) assert.fail(`valid control must export: ${validLayout.reason}`)
  assert.ok(artworkSvg(validMeasured, validSurface).includes('<path'))
  const validResult = validate(validSession, 'ALPINE')
  assert.equal(validResult.valid, true, JSON.stringify(validResult.blockers))
  assert.deepEqual(validResult.blockers, [])
})

test('exportable stored custom outlines are allowed on unchanged non-target captions', () => {
  const nonTargetVariant = makeVariant((draft) => {
    draft.startingLayers.push(
      starting(
        caption('stored', { text: 'OK', font: storedCustomFont('b', 2), curved: false }),
        {},
        rules({ required: false, maxLength: 18, fonts: [] }),
      ),
    )
  })
  const nonTargetSession = createShopperSession(nonTargetVariant)
  const surface = nonTargetSession.preset.surface as Surface
  const exported = expectedMeasured(nonTargetSession, fonts)
  assert.ok(
    exported.every((row) => row.valid),
    JSON.stringify(exported.map((row) => [row.layer.id, row.valid, row.error])),
  )
  const layout = outputLayout(exported, surface)
  if ('reason' in layout) assert.fail(`stored custom caption must export: ${layout.reason}`)
  assert.equal(
    (artworkSvg(exported, surface).match(/<path /g) ?? []).length,
    exported.reduce((sum, row) => sum + row.paths.length, 0),
  )
  const valid = validate(nonTargetSession, 'ALPINE')
  assert.equal(valid.valid, true, JSON.stringify(valid.blockers))
  assert.deepEqual(valid.blockers, [])
})

test('target custom font selection and non-target stored outline geometry blockers remain', () => {
  const targetVariant = makeVariant((draft) => {
    draft.startingLayers[0] = starting(
      caption('caption', {
        text: 'ALPINE',
        font: storedCustomFont('c', 6),
        curved: false,
      }),
      { move: true },
      rules({ required: true, maxLength: 6, fonts: ['Inter', 'Oswald'] }),
    )
  })
  const targetSession = createShopperSession(targetVariant)
  const targetExport = expectedMeasured(targetSession, fonts)
  assert.ok(
    targetExport.every((row) => row.valid),
    JSON.stringify(targetExport.map((row) => [row.layer.id, row.valid, row.error])),
  )
  const targetResult = validate(targetSession, 'ALPINE')
  assert.equal(targetResult.valid, false)
  assert.ok(
    targetResult.blockers.some((blocker) => blocker.code === 'font' && blocker.layerId === 'caption'),
    JSON.stringify(targetResult.blockers),
  )

  const outsideVariant = makeVariant((draft) => {
    draft.startingLayers.push(
      starting(
        caption('stored', {
          text: 'OK',
          font: storedCustomFont('b', 2),
          x: 0,
          y: -40,
          curved: false,
        }),
        {},
        rules({ required: false, maxLength: 18, fonts: [] }),
      ),
    )
  })
  const outsideSession = createShopperSession(outsideVariant)
  const outsideResult = validate(outsideSession, 'ALPINE')
  assert.equal(outsideResult.valid, false)
  assert.ok(
    outsideResult.blockers.some((blocker) => blocker.code === 'out-of-area' && blocker.layerId === 'stored'),
    JSON.stringify(outsideResult.blockers),
  )
})
