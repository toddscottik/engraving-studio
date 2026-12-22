import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'opentype.js'
import template from '../references/chainring/template.json' with { type: 'json' }
import {
  addFinish,
  addProvenance,
  compileDraft,
  copyVariant,
  createAuthoringMeta,
  designFromDraft,
  layerConfig,
  metaFromDraft,
  removeFinish,
  removeProvenance,
  setCopyIdentity,
  withCaptionFont,
  withCaptionRules,
  withFinish,
  withFinishId,
  withIdentity,
  withLayerPermission,
  withLayerRole,
  withProvenance,
  type AuthoringMeta,
  type ProvenanceRow,
} from '../src/merchant/authoring.ts'
import { draftLayers, lockedLayerPermissions, type MerchantDraft } from '../src/merchant/draft.ts'
import {
  publicationEligibility,
  reviewVariant,
  setVariantFinish,
  type MerchantVariant,
  type PublicationIssue,
} from '../src/merchant/variant.ts'
import { openMerchantDraft, serializeMerchantDraft } from '../src/project/merchant.ts'
import { openMerchantVariant, serializeMerchantVariant } from '../src/project/variant.ts'
import { openProject, serializeProject } from '../src/project/files.ts'
import { engravingArea, frame, type Shape, type Surface } from '../src/geometry/surface.ts'
import { measure, toItem, type Fonts, type Layer, type Sector } from '../src/geometry/geometry.ts'
import type { Design } from '../src/store.ts'

const photo = {
  name: 'reference.png',
  width: 1600,
  height: 1600,
  src: 'data:image/png;base64,' + readFileSync('tests/fixtures/blank.png', 'base64'),
}
const reference = {
  pixels: Object.values(template.calibration.holeCentersPx).map(([x, y]) => ({ x, y })),
  mm: template.calibration.nominalDiameterMm,
}
const holes = Object.values(template.calibration.holeCentersPx).map((pixel) =>
  toItem(pixel, template.calibration),
)
const circle = (center: { x: number; y: number }, radius: number): Shape => ({
  kind: 'Circle',
  points: [center, { x: center.x + radius, y: center.y }],
})
const sector: Sector = { inner: 70, outer: 100, angle: 0, sweep: 120 }

const caption: Layer = {
  id: 'caption',
  type: 'text',
  text: 'ALPINE CLUB',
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
}

const mark: Layer = {
  id: 'fixed-mark',
  type: 'svg',
  name: 'mark.svg',
  color: '#FFFFFF',
  rotation: 0,
  x: 0,
  y: -95,
  scale: 1,
  paths: ['M-10 -1H10V1H-10Z'],
  sourceSvg: '<svg><path d="M-10 -1H10V1H-10Z"/></svg>',
}

const inter = {
  Inter: [
    parse(
      Uint8Array.from(readFileSync('node_modules/@fontsource/inter/files/inter-latin-600-normal.woff'))
        .buffer,
    ),
  ],
} as Fonts

const reviewedAt = '2026-12-22T09:30:00.000Z'

function baseDesign(overrides: Partial<Design> = {}): Design {
  return {
    surface: {
      photo: structuredClone(photo),
      reference: structuredClone(reference),
      exclusions: [circle(holes[0], 5.12), circle(holes[1], 5.12)],
      clearance: 0.5,
    },
    sector: { ...sector },
    layers: [structuredClone(caption), structuredClone(mark)],
    markingField: { x: 0, y: -85, width: 60, height: 40, mode: 'fixed' },
    ...overrides,
  }
}

const provenanceRows: ProvenanceRow[] = [
  {
    key: 'boltCircleDiameter',
    basis: 'published-specification',
    source: 'PASS QUEST 56T 110 BCD product listing',
    note: 'Nominal 110 mm bolt-circle diameter',
  },
  {
    key: 'imageScale',
    basis: 'photo-estimate',
    source: '',
    note: 'Circle fit to the four photographed hole centers, about 0.1904 mm/px',
  },
  {
    key: 'allowedRegion',
    basis: 'user-chosen',
    source: '',
    note: 'Merchant-selected ring sector 70–100 mm from −60° to +60°',
  },
  {
    key: 'captionBaselineRadius',
    basis: 'user-chosen',
    source: '',
    note: '85 mm baseline radius',
  },
  {
    key: 'clearance',
    basis: 'user-chosen',
    source: '',
    note: '0.5 mm edge clearance',
  },
]

function configuredMeta(design: Design): AuthoringMeta {
  const [captionLayer, markLayer] = design.layers
  let meta = createAuthoringMeta(design.layers)
  meta = withIdentity(meta, 'variant', {
    id: 'pass-quest-56t-aero',
    name: 'PASS QUEST 56T four-bolt AERO',
  })
  meta = withIdentity(meta, 'face', { id: 'pictured-front', name: 'Pictured face' })
  meta = withLayerPermission(meta, captionLayer, 'move', true)
  meta = withLayerPermission(meta, captionLayer, 'bend', true)
  meta = withCaptionRules(meta, captionLayer, { required: true, maxLength: 18 })
  for (const font of ['Inter', 'Oswald', 'Roboto Slab'] as const)
    meta = withCaptionFont(meta, captionLayer, font, true)
  assert.equal(layerConfig(meta, markLayer).role, 'fixed')
  meta = addFinish(meta)
  meta = withFinish(meta, 0, { id: 'satin', name: 'Satin silver', color: '#A9B4C0' })
  meta = addFinish(meta)
  meta = withFinish(meta, 1, { id: 'black', name: 'Black oxide', color: '#111111' })
  meta = withFinishId(meta, 'satin')
  for (const row of provenanceRows) {
    meta = addProvenance(meta)
    meta = withProvenance(meta, meta.provenance.length - 1, row)
  }
  return meta
}

const codes = (issues: PublicationIssue[]) => issues.map((issue) => issue.code)

function reviewedVariant(design: Design, meta: AuthoringMeta, finishId = 'satin'): MerchantVariant {
  const draft = compileDraft(design, meta)
  return reviewVariant(copyVariant(draft, finishId), { by: 'Mia', at: reviewedAt })
}

test('merchant authoring round-trips the 110 mm chainring, sector, caption radius and settings', () => {
  const design = baseDesign()
  const defaults = createAuthoringMeta(design.layers)
  assert.deepEqual(layerConfig(defaults, design.layers[0]), {
    role: 'starting',
    permissions: lockedLayerPermissions,
    caption: { required: false, maxLength: 128, fonts: [] },
  })
  assert.equal(layerConfig(defaults, design.layers[1]).role, 'fixed')

  const meta = configuredMeta(design)
  const draft = compileDraft(design, meta)
  assert.equal(draft.kind, 'merchant-draft')
  assert.deepEqual(draft.variant, {
    id: 'pass-quest-56t-aero',
    name: 'PASS QUEST 56T four-bolt AERO',
  })
  assert.deepEqual(draft.face, { id: 'pictured-front', name: 'Pictured face' })
  assert.deepEqual(draft.surface.photo, photo)
  assert.notEqual(draft.surface.photo, design.surface.photo)
  assert.deepEqual(draft.surface.reference, reference)
  assert.equal(draft.surface.boundary, undefined)
  assert.equal('boundary' in draft.surface, false)
  assert.equal(draft.sector?.inner, 70)
  assert.equal(draft.sector?.outer, 100)
  assert.deepEqual(draft.sector, sector)
  assert.equal(draft.surface.exclusions.length, 2)
  assert.deepEqual(draft.surface.exclusions, design.surface.exclusions)
  assert.notEqual(draft.surface.exclusions[0], design.surface.exclusions[0])
  assert.equal(draft.surface.clearance, 0.5)
  assert.deepEqual(draft.markingField, { x: 0, y: -85, width: 60, height: 40, mode: 'fixed' })

  assert.equal(draft.startingLayers.length, 1)
  const started = draft.startingLayers[0]
  const layer = started.layer
  assert.equal(layer.type, 'text')
  if (layer.type === 'text') {
    assert.equal(layer.radius, 85)
    assert.equal(layer.curved, true)
    assert.equal(layer.direction, 'up')
    assert.equal(layer.y, -85)
    assert.equal(layer.spacing, 0.4)
  }
  assert.deepEqual(started.permissions, {
    move: true,
    rotate: false,
    resize: false,
    bend: true,
  })
  assert.deepEqual(started.caption, {
    required: true,
    maxLength: 18,
    fonts: ['Inter', 'Oswald', 'Roboto Slab'],
  })
  assert.deepEqual(draft.fixedArt, [mark])
  assert.notEqual(draft.fixedArt[0], design.layers[1])
  assert.deepEqual(draft.finishes, [
    { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
    { id: 'black', name: 'Black oxide', color: '#111111' },
  ])
  assert.equal('finishId' in draft, false)
  assert.deepEqual(draft.provenance, {
    boltCircleDiameter: {
      basis: 'published-specification',
      source: 'PASS QUEST 56T 110 BCD product listing',
      note: 'Nominal 110 mm bolt-circle diameter',
    },
    imageScale: {
      basis: 'photo-estimate',
      note: 'Circle fit to the four photographed hole centers, about 0.1904 mm/px',
    },
    allowedRegion: {
      basis: 'user-chosen',
      note: 'Merchant-selected ring sector 70–100 mm from −60° to +60°',
    },
    captionBaselineRadius: { basis: 'user-chosen', note: '85 mm baseline radius' },
    clearance: { basis: 'user-chosen', note: '0.5 mm edge clearance' },
  })

  const serialized = serializeMerchantDraft(draft)
  const reopened = openMerchantDraft(serialized)
  assert.deepEqual(reopened, draft)
  const view = frame(reopened.surface)
  assert.equal(view.scaled, true)
  assert.equal(view.diameter, 110)
  const area = engravingArea(reopened.surface, reopened.sector!)
  assert.equal(area.isEmpty(), false)
  const placed = measure(layer, area, inter)
  assert.equal(placed.valid, true, placed.error)

  const reopenedDesign = designFromDraft(reopened)
  assert.deepEqual(reopenedDesign.surface.photo, photo)
  assert.deepEqual(reopenedDesign.surface.reference, reference)
  assert.deepEqual(reopenedDesign.surface.exclusions, design.surface.exclusions)
  assert.equal(reopenedDesign.surface.clearance, 0.5)
  assert.deepEqual(reopenedDesign.sector, sector)
  assert.deepEqual(reopenedDesign.markingField, design.markingField)
  assert.deepEqual(reopenedDesign.layers, [caption, mark])
  assert.deepEqual(draft.layerOrder, [caption.id, mark.id])

  const reopenedMeta = metaFromDraft(reopened)
  assert.deepEqual(reopenedMeta.variant, draft.variant)
  assert.deepEqual(reopenedMeta.face, draft.face)
  assert.equal(reopenedMeta.finishId, '')
  assert.deepEqual(reopenedMeta.finishes, [
    { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
    { id: 'black', name: 'Black oxide', color: '#111111' },
  ])
  assert.deepEqual(layerConfig(reopenedMeta, reopenedDesign.layers[0]), {
    role: 'starting',
    permissions: { move: true, rotate: false, resize: false, bend: true },
    caption: { required: true, maxLength: 18, fonts: ['Inter', 'Oswald', 'Roboto Slab'] },
  })
  assert.deepEqual(reopenedMeta.provenance, provenanceRows)
  // Recompiling the reopened design and settings produces the same canonical draft.
  assert.deepEqual(compileDraft(reopenedDesign, reopenedMeta), reopened)
})

test('fixed and starting layers keep their interleaved stacking order through save and reopen', () => {
  const design = baseDesign({
    layers: [
      structuredClone(mark),
      structuredClone(caption),
      { ...structuredClone(caption), id: 'second-caption', text: 'SECOND', y: -80 },
      { ...structuredClone(mark), id: 'top-mark', name: 'top.svg' },
    ],
  })
  const meta = configuredMeta(baseDesign())
  meta.layers['second-caption'] = layerConfig(meta, caption)
  meta.layers['top-mark'] = layerConfig(meta, mark)
  meta.layers['top-mark'].role = 'fixed'
  const draft = compileDraft(design, meta)
  assert.deepEqual(draft.layerOrder, ['fixed-mark', 'caption', 'second-caption', 'top-mark'])
  assert.deepEqual(
    draft.fixedArt.map((layer) => layer.id),
    ['fixed-mark', 'top-mark'],
  )
  assert.deepEqual(
    draft.startingLayers.map((entry) => entry.layer.id),
    ['caption', 'second-caption'],
  )

  const reopened = openMerchantDraft(serializeMerchantDraft(draft))
  assert.deepEqual(
    draftLayers(reopened).map((layer) => layer.id),
    ['fixed-mark', 'caption', 'second-caption', 'top-mark'],
  )
  const reopenedDesign = designFromDraft(reopened)
  assert.deepEqual(
    reopenedDesign.layers.map((layer) => layer.id),
    ['fixed-mark', 'caption', 'second-caption', 'top-mark'],
  )
  assert.deepEqual(compileDraft(reopenedDesign, metaFromDraft(reopened)), reopened)
})

test('variant copies are independent, start unreviewed and keep copy identity edits local', () => {
  const design = baseDesign()
  const meta = configuredMeta(design)
  const draft = compileDraft(design, meta)
  const draftSnapshot = structuredClone(draft)

  const variant = copyVariant(draft, meta.finishId)
  assert.equal(variant.kind, 'merchant-variant')
  assert.equal(variant.finishId, 'satin')
  assert.deepEqual(variant.review, { status: 'unreviewed' })
  assert.deepEqual(variant.preset.variant, draft.variant)
  assert.notEqual(variant.preset, draft)
  assert.notEqual(variant.preset.surface.exclusions[0], draft.surface.exclusions[0])

  const renamed = setCopyIdentity(variant, {
    id: 'pass-quest-56t-aero-black',
    name: 'Black oxide AERO',
  })
  assert.deepEqual(renamed.preset.variant, {
    id: 'pass-quest-56t-aero-black',
    name: 'Black oxide AERO',
  })
  assert.deepEqual(variant.preset.variant, draft.variant)
  assert.deepEqual(draft, draftSnapshot)
  assert.notEqual(renamed.preset, variant.preset)

  // Draft edits after the copy do not leak into the existing variant.
  const changedDraft = compileDraft(design, withIdentity(meta, 'variant', { name: 'Changed draft name' }))
  assert.equal(changedDraft.variant.name, 'Changed draft name')
  assert.deepEqual(variant, copyVariant(draft, 'satin'))
  assert.deepEqual(draft, draftSnapshot)

  // Finish offer lists and selections diverge independently on source and copy.
  const changedFinishes = compileDraft(
    design,
    withFinish(withFinishId(meta, 'black'), 0, { name: 'Changed silver' }),
  )
  assert.equal(changedFinishes.finishes[0].name, 'Changed silver')
  assert.deepEqual(variant.preset.finishes, draft.finishes)
  const copyFinish = setVariantFinish(renamed, 'black')
  assert.equal(copyFinish.finishId, 'black')
  assert.equal(renamed.finishId, 'satin')
  assert.equal(changedFinishes.finishes[0].name, 'Changed silver')
  assert.equal(compileDraft(design, meta).finishes[0].name, 'Satin silver')
})

test('a draft stores one active region and preserves default roles and font order', () => {
  const design = baseDesign()
  const meta = createAuthoringMeta(design.layers)

  const ring = compileDraft(design, meta)
  assert.deepEqual(ring.sector, sector)
  assert.equal('boundary' in ring.surface, false)
  const customSector: Sector = { inner: 72, outer: 98, angle: 15, sweep: 90 }
  const ringDesign = baseDesign({ sector: customSector })
  const custom = compileDraft(ringDesign, meta)
  assert.deepEqual(custom.sector, customSector)
  assert.deepEqual(designFromDraft(custom).sector, customSector)

  const unmarked = baseDesign({
    surface: { ...design.surface, boundary: null },
  })
  const unmarkedDraft = compileDraft(unmarked, meta)
  assert.equal(unmarkedDraft.surface.boundary, null)
  assert.equal('sector' in unmarkedDraft, false)
  const unmarkedDesign = designFromDraft(unmarkedDraft)
  assert.equal(unmarkedDesign.surface.boundary, null)

  const rectangle: Shape = {
    kind: 'Rectangle',
    points: [
      { x: -30, y: -100 },
      { x: 30, y: -70 },
    ],
  }
  const bounded = baseDesign({ surface: { ...design.surface, boundary: rectangle } })
  const boundedDraft = compileDraft(bounded, meta)
  assert.deepEqual(boundedDraft.surface.boundary, rectangle)
  assert.equal('sector' in boundedDraft, false)
  assert.deepEqual(designFromDraft(boundedDraft).surface.boundary, rectangle)

  // Unknown roles default safely; toggles preserve independent permissions.
  const captionLayer = design.layers[0]
  const markLayer = design.layers[1]
  let configured = withLayerRole(meta, markLayer, 'starting')
  configured = withLayerPermission(configured, markLayer, 'rotate', true)
  let compiled = compileDraft(design, configured)
  assert.equal(compiled.startingLayers.length, 2)
  const startedMark = compiled.startingLayers.find((entry) => entry.layer.id === markLayer.id)
  assert.ok(startedMark)
  assert.deepEqual(startedMark.permissions, {
    move: false,
    rotate: true,
    resize: false,
    bend: false,
  })
  assert.equal(startedMark.caption, undefined)

  configured = withLayerRole(configured, captionLayer, 'fixed')
  compiled = compileDraft(design, configured)
  assert.equal(compiled.startingLayers.length, 1)
  assert.equal(
    compiled.fixedArt.some((layer) => layer.id === captionLayer.id),
    true,
  )

  // Allowed font choices keep the order in which they were chosen.
  let fontsMeta = withCaptionFont(meta, captionLayer, 'Inter', true)
  fontsMeta = withCaptionFont(fontsMeta, captionLayer, 'Oswald', true)
  fontsMeta = withCaptionFont(fontsMeta, captionLayer, 'Roboto Slab', true)
  fontsMeta = withCaptionFont(fontsMeta, captionLayer, 'Inter', true)
  fontsMeta = withCaptionFont(fontsMeta, captionLayer, 'Oswald', false)
  fontsMeta = withCaptionFont(fontsMeta, captionLayer, 'Oswald', true)
  assert.deepEqual(layerConfig(fontsMeta, captionLayer).caption.fonts, ['Inter', 'Roboto Slab', 'Oswald'])
})

test('compile preserves partial rows, rejects duplicate finishes and unsafe provenance', () => {
  const design = baseDesign()
  const meta = configuredMeta(design)

  const next = withFinish(meta, 1, { id: 'satin' })
  assert.throws(() => compileDraft(design, next), /unique/i)

  const partialFinish = withFinish(meta, 0, { id: '   ', name: '  ', color: '#12' })
  const partial = compileDraft(design, partialFinish)
  assert.deepEqual(partial.finishes[0], { id: '', name: '', color: '#12' })
  const invalidColor = compileDraft(design, withFinish(meta, 0, { color: 'silver' }))
  assert.equal(invalidColor.finishes[0].color, 'silver')

  const withoutColor = withFinish(meta, 0, { color: '' })
  const colorless = compileDraft(design, withoutColor)
  assert.equal('color' in colorless.finishes[0], false)

  for (const key of ['__proto__', 'prototype', 'constructor']) {
    let unsafe = addProvenance(meta)
    unsafe = withProvenance(unsafe, unsafe.provenance.length - 1, {
      key,
      basis: 'user-chosen',
    })
    assert.throws(() => compileDraft(design, unsafe), /not reserved/)
  }

  let duplicate = addProvenance(meta)
  duplicate = withProvenance(duplicate, duplicate.provenance.length - 1, {
    key: ' boltCircleDiameter ',
    basis: 'photo-estimate',
  })
  assert.throws(() => compileDraft(design, duplicate), /more than once/)

  let unnamed = addProvenance(meta)
  unnamed = withProvenance(unnamed, unnamed.provenance.length - 1, {
    key: '   ',
    basis: 'photo-estimate',
    source: 'Unnamed source',
    note: 'Not named yet',
  })
  const unnamedDraft = compileDraft(design, unnamed)
  assert.deepEqual(unnamedDraft.provenance, compileDraft(design, meta).provenance)
  assert.deepEqual(unnamedDraft.unnamedProvenance, [
    { basis: 'photo-estimate', source: 'Unnamed source', note: 'Not named yet' },
  ])

  // Removing rows keeps later edits aligned.
  let removed = addProvenance(meta)
  assert.equal(removed.provenance.length, 6)
  removed = removeProvenance(removed, 5)
  assert.equal(removed.provenance.length, 5)
  removed = addFinish(removed)
  assert.equal(removed.finishes.length, 3)
  removed = removeFinish(removed, 2)
  assert.equal(removed.finishes.length, 2)

  // Compile runs the shared geometry validator before returning a draft.
  const broken = baseDesign({
    surface: {
      ...design.surface,
      reference: {
        pixels: [
          { x: 100, y: 100 },
          { x: 100, y: 100 },
        ],
        mm: 110,
      },
    },
  })
  assert.throws(() => compileDraft(broken, meta), /calibration/i)
})

test('partial finish rows and unnamed provenance notes round-trip and block eligibility', () => {
  const design = baseDesign()
  let meta = configuredMeta(design)
  meta = addFinish(meta)
  meta = withFinish(meta, 2, { id: '   ', name: ' Gold draft ', color: '#12' })
  meta = addProvenance(meta)
  meta = withProvenance(meta, 5, {
    key: '   ',
    basis: 'photo-estimate',
    source: ' Photo notes ',
    note: ' Check the scale ',
  })
  const draft = compileDraft(design, meta)
  assert.deepEqual(draft.finishes[2], { id: '', name: 'Gold draft', color: '#12' })
  assert.deepEqual(draft.unnamedProvenance, [
    { basis: 'photo-estimate', source: 'Photo notes', note: 'Check the scale' },
  ])

  const reopened = openMerchantDraft(serializeMerchantDraft(draft))
  assert.deepEqual(reopened, draft)
  const reopenedMeta = metaFromDraft(reopened)
  assert.deepEqual(reopenedMeta.finishes[2], { id: '', name: 'Gold draft', color: '#12' })
  assert.deepEqual(reopenedMeta.provenance.at(-1), {
    key: '',
    basis: 'photo-estimate',
    source: 'Photo notes',
    note: 'Check the scale',
  })
  assert.deepEqual(compileDraft(designFromDraft(reopened), reopenedMeta), reopened)

  const reviewed = reviewVariant(copyVariant(reopened, 'satin'), { by: 'Mia', at: reviewedAt })
  const report = publicationEligibility(reviewed, { fonts: inter })
  assert.equal(report.eligible, false)
  assert.deepEqual(codes(report.blockers).sort(), ['finish', 'provenance'])

  // An invalid finish color on an otherwise complete row is also a blocker.
  const reviewedColor = reviewVariant(
    copyVariant(compileDraft(design, withFinish(meta, 0, { color: 'silver' })), 'satin'),
    { by: 'Mia', at: reviewedAt },
  )
  const colorCodes = codes(publicationEligibility(reviewedColor, { fonts: inter }).blockers)
  assert.ok(colorCodes.includes('finish'))
  assert.ok(colorCodes.includes('provenance'))
})

test('incomplete drafts and variants save, reopen and report publication blockers', () => {
  const emptySurface: Surface = {
    photo: structuredClone(photo),
    boundary: null,
    exclusions: [],
    clearance: 0,
  }
  const design: Design = { surface: emptySurface, sector: { ...sector }, layers: [] }
  const meta = createAuthoringMeta([])
  const draft = compileDraft(design, meta)
  assert.deepEqual(draft.startingLayers, [])
  assert.deepEqual(draft.fixedArt, [])
  assert.deepEqual(draft.finishes, [])
  assert.deepEqual(draft.provenance, {})
  assert.equal(draft.sector, undefined)
  assert.equal(draft.markingField, undefined)
  assert.equal(draft.surface.boundary, null)
  assert.deepEqual(openMerchantDraft(serializeMerchantDraft(draft)), draft)

  const variant = copyVariant(draft)
  assert.deepEqual(variant.review, { status: 'unreviewed' })
  assert.equal(variant.finishId, '')
  assert.deepEqual(openMerchantVariant(serializeMerchantVariant(variant)), variant)
  const report = publicationEligibility(variant, { fonts: inter })
  assert.equal(report.eligible, false)
  assert.deepEqual(codes(report.blockers), [
    'uncalibrated',
    'no-area',
    'example-artwork',
    'variant-identity',
    'finish',
    'review-required',
  ])
  assert.deepEqual(codes(report.advisories), ['machine-unknown'])

  // A minimal hand-written draft opens without inventing a region.
  const minimal = openMerchantDraft(JSON.stringify({ kind: 'merchant-draft', version: 1, units: 'mm' }))
  const minimalDesign = designFromDraft(minimal)
  assert.equal(minimalDesign.surface.boundary, null)
  assert.equal(minimalDesign.sector.outer, 100)
  const compiled = compileDraft(minimalDesign, metaFromDraft(minimal))
  assert.equal(compiled.surface.boundary, null)
  assert.equal('sector' in compiled, false)
  assert.equal(publicationEligibility(copyVariant(compiled)).eligible, false)
})

test('publication gates cover calibration, area, example fit, wording, identity, finish and review', () => {
  const design = baseDesign()
  const meta = configuredMeta(design)
  const draft = compileDraft(design, meta)
  const ready = reviewVariant(copyVariant(draft, 'satin'), { by: 'Mia', at: reviewedAt })
  const readyReport = publicationEligibility(ready, { fonts: inter })
  assert.equal(readyReport.eligible, true, JSON.stringify(readyReport.blockers))
  assert.deepEqual(readyReport.blockers, [])
  assert.deepEqual(codes(readyReport.advisories), ['machine-conflict'])

  // Calibration, area presence and a nonempty actual area.
  const uncalibrated = reviewedVariant(
    baseDesign({
      surface: { photo: structuredClone(photo), exclusions: [], clearance: 0 },
    }),
    meta,
  )
  assert.deepEqual(codes(publicationEligibility(uncalibrated, { fonts: inter }).blockers), ['uncalibrated'])

  const noArea = reviewedVariant(baseDesign({ surface: { ...design.surface, boundary: null } }), meta)
  assert.deepEqual(codes(publicationEligibility(noArea, { fonts: inter }).blockers), ['no-area'])

  const emptyArea = reviewedVariant(
    baseDesign({
      surface: { ...design.surface, exclusions: [circle({ x: 0, y: 0 }, 150)] },
    }),
    meta,
  )
  assert.deepEqual(codes(publicationEligibility(emptyArea, { fonts: inter }).blockers), ['empty-area'])

  // Example artwork must fit as complete layers and fonts must be available.
  const captionOutside = baseDesign({
    layers: [{ ...structuredClone(caption), y: -40 }, structuredClone(mark)],
  })
  const outsideReport = publicationEligibility(reviewedVariant(captionOutside, meta), {
    fonts: inter,
  })
  assert.deepEqual(codes(outsideReport.blockers), ['example-artwork'])
  assert.equal(outsideReport.blockers[0].layerId, 'caption')

  const markOutside = baseDesign({
    layers: [structuredClone(caption), { ...structuredClone(mark), x: 80 }],
  })
  const markReport = publicationEligibility(reviewedVariant(markOutside, meta), { fonts: inter })
  assert.deepEqual(codes(markReport.blockers), ['example-artwork'])
  assert.equal(markReport.blockers[0].layerId, 'fixed-mark')

  const missingFont = publicationEligibility(ready, {})
  assert.deepEqual(codes(missingFont.blockers), ['example-artwork'])
  assert.match(missingFont.blockers[0].message, /Missing lettering font/)

  // Wording rules: required text, maximum length and allowed bundled fonts.
  const blankCaption = baseDesign({
    layers: [{ ...structuredClone(caption), text: '   ' }, structuredClone(mark)],
  })
  assert.deepEqual(
    codes(publicationEligibility(reviewedVariant(blankCaption, meta), { fonts: inter }).blockers),
    ['caption-required'],
  )
  const shortMeta = withCaptionRules(meta, design.layers[0], { maxLength: 5 })
  assert.deepEqual(
    codes(publicationEligibility(reviewedVariant(design, shortMeta), { fonts: inter }).blockers),
    ['caption-length'],
  )
  let oswaldOnly = createAuthoringMeta(design.layers)
  oswaldOnly = withIdentity(oswaldOnly, 'variant', {
    id: 'pass-quest-56t-aero',
    name: 'PASS QUEST 56T four-bolt AERO',
  })
  oswaldOnly = addFinish(oswaldOnly)
  oswaldOnly = withFinish(oswaldOnly, 0, { id: 'satin', name: 'Satin silver', color: '#A9B4C0' })
  oswaldOnly = withCaptionRules(oswaldOnly, design.layers[0], { required: true, maxLength: 18 })
  oswaldOnly = withCaptionFont(oswaldOnly, design.layers[0], 'Oswald', true)
  const wrongFont = publicationEligibility(reviewedVariant(design, oswaldOnly), { fonts: inter })
  assert.ok(codes(wrongFont.blockers).includes('caption-font'))
  // A required caption that already fits is allowed once the font is an offered choice.
  let allowedFont = withCaptionFont(oswaldOnly, design.layers[0], 'Inter', true)
  allowedFont = withCaptionFont(allowedFont, design.layers[0], 'Oswald', false)
  assert.equal(publicationEligibility(reviewedVariant(design, allowedFont), { fonts: inter }).eligible, true)

  // Variant identity and finish selection.
  const unnamed = reviewedVariant(design, withIdentity(meta, 'variant', { name: '' }))
  assert.deepEqual(codes(publicationEligibility(unnamed, { fonts: inter }).blockers), ['variant-identity'])
  assert.deepEqual(
    codes(publicationEligibility(reviewedVariant(design, meta, ''), { fonts: inter }).blockers),
    ['finish'],
  )
  assert.deepEqual(
    codes(publicationEligibility(reviewedVariant(design, meta, 'gold'), { fonts: inter }).blockers),
    ['finish'],
  )

  // Review is required and becomes stale after changes until reviewed again.
  const unreviewed = copyVariant(draft, 'satin')
  assert.deepEqual(codes(publicationEligibility(unreviewed, { fonts: inter }).blockers), ['review-required'])
  const staleFinish = setVariantFinish(ready, 'black')
  assert.deepEqual(codes(publicationEligibility(staleFinish, { fonts: inter }).blockers), ['review-stale'])
  const staleIdentity = setCopyIdentity(ready, { name: 'Renamed after review' })
  assert.deepEqual(codes(publicationEligibility(staleIdentity, { fonts: inter }).blockers), ['review-stale'])
  const reReviewed = reviewVariant(staleIdentity, { by: 'Mia', at: '2026-12-22T10:00:00.000Z' })
  assert.equal(publicationEligibility(reReviewed, { fonts: inter }).eligible, true)
})

test('machine fit stays advisory and local presets also open as personal projects', () => {
  const baseMeta = configuredMeta(baseDesign())

  const noFieldDesign = baseDesign()
  delete noFieldDesign.markingField
  const noField = reviewedVariant(noFieldDesign, baseMeta)
  const unknown = publicationEligibility(noField, { fonts: inter })
  assert.equal(unknown.eligible, true)
  assert.deepEqual(codes(unknown.advisories), ['machine-unknown'])

  const conflictDesign = baseDesign({
    markingField: { x: 0, y: -85, width: 20, height: 10, mode: 'fixed' },
  })
  const conflict = publicationEligibility(reviewedVariant(conflictDesign, baseMeta), {
    fonts: inter,
  })
  assert.equal(conflict.eligible, true)
  assert.deepEqual(codes(conflict.advisories), ['machine-conflict'])

  const fitsDesign = baseDesign({
    markingField: { x: 0, y: 0, width: 80, height: 40, mode: 'perLayer' },
  })
  const fits = publicationEligibility(reviewedVariant(fitsDesign, baseMeta), { fonts: inter })
  assert.equal(fits.eligible, true)
  assert.deepEqual(fits.advisories, [])

  // The same geometry remains exportable as a personal project without a machine field.
  const draft: MerchantDraft = compileDraft(noFieldDesign, baseMeta)
  const design = designFromDraft(openMerchantDraft(serializeMerchantDraft(draft)))
  const personalText = serializeProject(design)
  const personal = JSON.parse(personalText)
  assert.equal(personal.template, 'photo')
  assert.equal(personal.design.surface.clearance, 0.5)
  assert.equal(personal.design.surface.exclusions.length, 2)
  assert.equal('finishes' in personal, false)
  assert.equal('finishes' in personal.design, false)
  assert.equal('provenance' in personal.design, false)
  const reopenedPersonal = openProject(personalText)
  assert.deepEqual(reopenedPersonal.layers, design.layers)
  assert.deepEqual(reopenedPersonal.surface.exclusions, design.surface.exclusions)
  const area = engravingArea(reopenedPersonal.surface, reopenedPersonal.sector)
  assert.equal(area.isEmpty(), false)
  const layer = reopenedPersonal.layers.find((item) => item.id === 'caption')
  assert.ok(layer)
  assert.equal(measure(layer, area, inter).valid, true)
})
