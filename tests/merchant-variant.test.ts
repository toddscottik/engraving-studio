import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'opentype.js'
import paper from 'paper'
import { createMerchantDraft, type MerchantDraft, type StartingLayer } from '../src/merchant/draft.ts'
import {
  createVariantCopy,
  publicationEligibility,
  reviewVariant,
  setVariantFinish,
  variantFingerprint,
  type MerchantVariant,
} from '../src/merchant/variant.ts'
import {
  MerchantVariantError,
  openMerchantVariant,
  parseMerchantVariant,
  serializeMerchantVariant,
} from '../src/project/variant.ts'
import { toItem, type Fonts, type Layer } from '../src/geometry/geometry.ts'
import type { Shape } from '../src/geometry/surface.ts'
import { expandStroke } from '../src/project/svg.ts'
import template from '../references/chainring/template.json' with { type: 'json' }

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
const inter = {
  Inter: [
    parse(
      Uint8Array.from(readFileSync('node_modules/@fontsource/inter/files/inter-latin-600-normal.woff'))
        .buffer,
    ),
  ],
} as Fonts

const reviewedAt = '2026-12-22T09:30:00.000Z'

const startingCaption: StartingLayer = {
  layer: {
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
  },
  permissions: { move: true, rotate: true, resize: false, bend: true },
  caption: { required: true, maxLength: 18, fonts: ['Inter', 'Oswald', 'Roboto Slab'] },
}

function sampleDraft(): MerchantDraft {
  return {
    kind: 'merchant-draft',
    version: 1,
    units: 'mm',
    variant: { id: 'pass-quest-56t-aero', name: 'PASS QUEST 56T four-bolt AERO' },
    face: { id: 'pictured-front', name: 'Pictured face' },
    surface: {
      photo: structuredClone(photo),
      reference: structuredClone(reference),
      exclusions: [circle(holes[0], 5.12), circle(holes[1], 5.12)],
      clearance: 0.5,
    },
    sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
    startingLayers: [structuredClone(startingCaption)],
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
        sourceSvg: '<svg><path d="M-10 -1H10V1H-10Z"/></svg>',
      },
    ],
    finishes: [
      { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
      { id: 'black', name: 'Black oxide', color: '#111111' },
    ],
    provenance: {
      boltCircleDiameter: {
        basis: 'published-specification',
        source: 'PASS QUEST 56T 110 BCD product listing',
        note: 'Nominal 110 mm bolt-circle diameter',
      },
      allowedRegion: {
        basis: 'user-chosen',
        note: 'Merchant-selected ring sector 70–100 mm from −60° to +60°',
      },
    },
  }
}

function completeVariant(): MerchantVariant {
  const copy = setVariantFinish(createVariantCopy(sampleDraft()), 'satin')
  return reviewVariant(copy, { by: 'Mia', at: reviewedAt, note: 'Checked against the photo' })
}

const codes = (issues: { code: string }[]) => issues.map((issue) => issue.code)

function captionLayer(entry: StartingLayer) {
  if (entry.layer.type !== 'text') throw new Error('Expected a caption layer.')
  return entry.layer
}

function svgLayer(layer: Layer) {
  if (layer.type !== 'svg') throw new Error('Expected an SVG layer.')
  return layer
}

test('variant copy is isolated from the source draft in both directions', () => {
  const source = sampleDraft()
  const sourceSnapshot = structuredClone(source)
  const variant = createVariantCopy(source)

  assert.equal(variant.kind, 'merchant-variant')
  assert.equal(variant.version, 1)
  assert.equal(variant.units, 'mm')
  assert.deepEqual(variant.review, { status: 'unreviewed' })
  assert.equal(variant.finishId, '')
  assert.notEqual(variant.preset, source)
  assert.notEqual(variant.preset.surface, source.surface)
  assert.notEqual(variant.preset.surface.exclusions[0], source.surface.exclusions[0])
  assert.notEqual(variant.preset.startingLayers[0].layer, source.startingLayers[0].layer)
  assert.notEqual(variant.preset.provenance.boltCircleDiameter, source.provenance.boltCircleDiameter)

  // Editing the copy must leave the source untouched.
  captionLayer(variant.preset.startingLayers[0]).text = 'EDITED COPY'
  variant.preset.startingLayers[0].permissions.move = false
  variant.preset.startingLayers.push(structuredClone(startingCaption))
  variant.preset.startingLayers[1].layer.id = 'second'
  svgLayer(variant.preset.fixedArt[0]).paths.push('M0 0H1V1Z')
  variant.preset.surface.exclusions[0].points[0].x += 50
  variant.preset.surface.clearance = 2
  variant.preset.surface.photo = { ...variant.preset.surface.photo!, name: 'other.png' }
  variant.preset.variant.name = 'Renamed copy'
  variant.preset.finishes.push({ id: 'gold', name: 'Gold' })
  variant.preset.provenance.allowedRegion.note = 'Reworded provenance'
  variant.preset.provenance.added = { basis: 'user-chosen' }
  assert.deepEqual(source, sourceSnapshot)

  // Editing the source must leave an existing copy untouched.
  const second = createVariantCopy(source)
  const secondSnapshot = structuredClone(second)
  captionLayer(source.startingLayers[0]).text = 'EDITED SOURCE'
  svgLayer(source.fixedArt[0]).paths[0] = 'M-5 -1H5V1H-5Z'
  source.surface.exclusions.push(circle(holes[2], 4))
  source.surface.reference!.pixels[0].x += 3
  source.finishes.pop()
  source.provenance.boltCircleDiameter.basis = 'photo-estimate'
  source.variant.id = 'changed'
  assert.deepEqual(second, secondSnapshot)

  // A copy is still a validated preset: broken stored geometry is rejected.
  const broken = sampleDraft()
  broken.surface.reference = {
    pixels: [
      { x: 100, y: 100 },
      { x: 100, y: 100 },
    ],
    mm: 110,
  }
  assert.throws(() => createVariantCopy(broken), /calibration/i)
})

test('incomplete local variants save and reopen without publication checks blocking them', () => {
  const empty = createVariantCopy(createMerchantDraft())
  const serialized = serializeMerchantVariant(empty)
  const envelope = JSON.parse(serialized)
  assert.equal(envelope.kind, 'merchant-variant')
  assert.equal(envelope.version, 1)
  assert.equal(envelope.units, 'mm')
  assert.deepEqual(envelope.review, { status: 'unreviewed' })
  assert.equal(envelope.finishId, '')
  assert.deepEqual(openMerchantVariant(serialized), empty)
  const report = publicationEligibility(empty)
  assert.equal(report.eligible, false)
  assert.deepEqual(codes(report.blockers), [
    'no-area',
    'example-artwork',
    'variant-identity',
    'finish',
    'review-required',
  ])

  // Minimal hand-written files get the same unreviewed defaults.
  const minimal = openMerchantVariant(
    JSON.stringify({
      kind: 'merchant-variant',
      version: 1,
      units: 'mm',
      preset: { kind: 'merchant-draft', version: 1, units: 'mm' },
    }),
  )
  assert.deepEqual(minimal.review, { status: 'unreviewed' })
  assert.equal(minimal.finishId, '')
  assert.deepEqual(openMerchantVariant(serializeMerchantVariant(minimal)), minimal)

  // An unreviewed copied preset also round-trips before publication.
  const unreviewed = setVariantFinish(createVariantCopy(sampleDraft()), 'satin')
  const reopened = openMerchantVariant(serializeMerchantVariant(unreviewed))
  assert.deepEqual(reopened, unreviewed)
  assert.equal(publicationEligibility(reopened, { fonts: inter }).eligible, false)
  assert.deepEqual(codes(publicationEligibility(reopened, { fonts: inter }).blockers), ['review-required'])
})

test('deliberate review is required, persisted, and invalidated by later edits', () => {
  const variant = setVariantFinish(createVariantCopy(sampleDraft()), 'satin')
  const unreviewed = publicationEligibility(variant, { fonts: inter })
  assert.equal(unreviewed.eligible, false)
  assert.deepEqual(codes(unreviewed.blockers), ['review-required'])
  assert.deepEqual(codes(unreviewed.advisories), ['machine-unknown'])

  // Review needs named reviewer and a valid time.
  assert.throws(() => reviewVariant(variant, { by: '   ', at: reviewedAt }))
  assert.throws(() => reviewVariant(variant, { by: 'Mia', at: 'not-a-date' }))

  const reviewed = reviewVariant(variant, {
    by: '  Mia  ',
    at: reviewedAt,
    note: 'Verified geometry and wording',
  })
  assert.deepEqual(reviewed.review, {
    status: 'reviewed',
    by: 'Mia',
    at: reviewedAt,
    fingerprint: variantFingerprint(variant),
    note: 'Verified geometry and wording',
  })

  // Reopen keeps the reviewed state and publication eligibility.
  const reopened = openMerchantVariant(serializeMerchantVariant(reviewed))
  assert.deepEqual(reopened, reviewed)
  assert.deepEqual(reopened.review, reviewed.review)
  assert.equal(publicationEligibility(reopened, { fonts: inter }).eligible, true)

  // Changing the requested finish invalidates the review without clearing it.
  const finishChanged = setVariantFinish(reopened, 'black')
  const staleFinish = publicationEligibility(finishChanged, { fonts: inter })
  assert.equal(staleFinish.eligible, false)
  assert.deepEqual(codes(staleFinish.blockers), ['review-stale'])
  assert.equal(finishChanged.review.status, 'reviewed')

  // Editing the isolated preset also invalidates the review.
  const edited = structuredClone(reopened)
  captionLayer(edited.preset.startingLayers[0]).text = 'ALPINE CREW'
  const staleEdit = publicationEligibility(edited, { fonts: inter })
  assert.equal(staleEdit.eligible, false)
  assert.deepEqual(codes(staleEdit.blockers), ['review-stale'])

  // A fresh deliberate review of the corrected copy restores eligibility.
  const reReviewed = reviewVariant(edited, { by: 'Mia', at: '2026-12-22T10:00:00.000Z' })
  assert.equal(publicationEligibility(reReviewed, { fonts: inter }).eligible, true)
  assert.deepEqual(openMerchantVariant(serializeMerchantVariant(reReviewed)).review, reReviewed.review)
})

test('a reviewed empty preset still fails for missing example artwork with advisory machine fit', () => {
  const source = structuredClone(sampleDraft())
  source.startingLayers = []
  source.fixedArt = []
  const empty = reviewVariant(setVariantFinish(createVariantCopy(source), 'satin'), {
    by: 'Mia',
    at: reviewedAt,
  })
  assert.equal(empty.review.status, 'reviewed')
  const report = publicationEligibility(empty, { fonts: inter })
  assert.equal(report.eligible, false)
  assert.deepEqual(codes(report.blockers), ['example-artwork'])
  assert.match(report.blockers[0].message, /artwork/i)
  assert.deepEqual(codes(report.advisories), ['machine-unknown'])

  // A saved marking field does not turn the empty example into a blocker for
  // machine fit; it stays advisory and unknown.
  const withField = structuredClone(empty)
  withField.preset.markingField = { x: 0, y: -85, width: 60, height: 40, mode: 'fixed' }
  const reviewedField = reviewVariant(withField, { by: 'Mia', at: reviewedAt })
  const fieldReport = publicationEligibility(reviewedField, { fonts: inter })
  assert.deepEqual(codes(fieldReport.blockers), ['example-artwork'])
  assert.deepEqual(codes(fieldReport.advisories), ['machine-unknown'])
})

test('a reviewed preset needs actual filled example geometry, including expanded strokes', () => {
  const withFixedPaths = (paths: string[]) => {
    const source = structuredClone(sampleDraft())
    source.startingLayers = []
    source.fixedArt = [{ ...svgLayer(source.fixedArt[0]), paths }]
    return reviewVariant(setVariantFinish(createVariantCopy(source), 'satin'), {
      by: 'Mia',
      at: reviewedAt,
    })
  }

  // Point and zero-area line paths cannot be engraved, even after review.
  for (const path of ['M0 0', 'M0 0H2']) {
    const variant = withFixedPaths([path])
    const report = publicationEligibility(variant, { fonts: inter })
    assert.equal(report.eligible, false, path)
    assert.deepEqual(codes(report.blockers), ['example-artwork'], path)
    assert.equal(report.blockers[0].layerId, 'fixed-mark')
    assert.match(report.blockers[0].message, /artwork/i)
    assert.deepEqual(codes(report.advisories), ['machine-unknown'])

    // A saved incomplete or unengravable draft still reopens offline.
    assert.deepEqual(openMerchantVariant(serializeMerchantVariant(variant)), variant)
  }

  // Real filled artwork remains eligible, including a stroke expanded to its fill outline.
  const squares = withFixedPaths(['M0 0H2V2H0Z M4 0V2H6V0Z'])
  assert.equal(publicationEligibility(squares, { fonts: inter }).eligible, true)
  const filled = withFixedPaths(['M-10 -1H10V1H-10Z'])
  assert.equal(publicationEligibility(filled, { fonts: inter }).eligible, true)
  const stroke = expandStroke(new paper.CompoundPath('M-15 0H15'), 2)
  const expanded = withFixedPaths([stroke.pathData])
  assert.equal(publicationEligibility(expanded, { fonts: inter }).eligible, true)
})

test('publication requires calibration, a nonempty actual area, and a valid example', () => {
  const base = completeVariant()
  const ready = publicationEligibility(base, { fonts: inter })
  assert.equal(ready.eligible, true, JSON.stringify(ready.blockers))
  assert.deepEqual(ready.blockers, [])
  assert.deepEqual(codes(ready.advisories), ['machine-unknown'])

  // Re-review each edited copy so only content rules are under test here.
  const check = (mutate: (variant: MerchantVariant) => void) => {
    const variant = structuredClone(base)
    mutate(variant)
    return publicationEligibility(reviewVariant(variant, { by: 'Mia', at: reviewedAt }), {
      fonts: inter,
    })
  }

  // Uncalibrated: a photo without a calibration reference leaves scale unknown.
  const uncalibrated = check((variant) => {
    const surface = variant.preset.surface
    surface.photo = structuredClone(photo)
    delete surface.reference
  })
  assert.equal(uncalibrated.eligible, false)
  assert.deepEqual(codes(uncalibrated.blockers), ['uncalibrated'])

  // No area: an unmarked photo or a design with neither boundary nor sector.
  const unmarked = check((variant) => {
    variant.preset.surface.boundary = null
    delete variant.preset.sector
  })
  assert.equal(unmarked.eligible, false)
  assert.deepEqual(codes(unmarked.blockers), ['no-area'])
  const noRegion = check((variant) => {
    delete variant.preset.sector
  })
  assert.deepEqual(codes(noRegion.blockers), ['no-area'])

  // Actual area: a photo has a rectangle, but the region is empty once a
  // covering exclusion removes all allowed space.
  const covered = check((variant) => {
    variant.preset.surface.exclusions.push(circle({ x: 0, y: 0 }, 150))
  })
  assert.equal(covered.eligible, false)
  assert.deepEqual(codes(covered.blockers), ['empty-area'])
  const flat = check((variant) => {
    variant.preset.surface.boundary = {
      kind: 'Rectangle',
      points: [
        { x: 0, y: -85 },
        { x: 0, y: -85 },
      ],
    }
    delete variant.preset.sector
  })
  assert.deepEqual(codes(flat.blockers), ['empty-area'])

  // Full artwork fit: either kind of layer crossing the boundary blocks.
  const captionOutside = check((variant) => {
    captionLayer(variant.preset.startingLayers[0]).y = -40
  })
  assert.equal(captionOutside.eligible, false)
  assert.deepEqual(codes(captionOutside.blockers), ['example-artwork'])
  assert.equal(captionOutside.blockers[0].layerId, 'caption')
  const fixedOutside = check((variant) => {
    variant.preset.fixedArt[0].x = 80
  })
  assert.deepEqual(codes(fixedOutside.blockers), ['example-artwork'])
  assert.equal(fixedOutside.blockers[0].layerId, 'fixed-mark')

  // Missing font data cannot verify the fit.
  const missingFont = publicationEligibility(base)
  assert.equal(missingFont.eligible, false)
  assert.deepEqual(codes(missingFont.blockers), ['example-artwork'])
  assert.match(missingFont.blockers[0].message, /Missing lettering font/)

  // Required wording, length and allowed choices.
  const emptyWording = check((variant) => {
    captionLayer(variant.preset.startingLayers[0]).text = '   '
  })
  assert.deepEqual(codes(emptyWording.blockers), ['caption-required'])
  const tooLong = check((variant) => {
    const entry = variant.preset.startingLayers[0]
    if (entry.caption) entry.caption.maxLength = 5
  })
  assert.deepEqual(codes(tooLong.blockers), ['caption-length'])
  const wrongFont = check((variant) => {
    const entry = variant.preset.startingLayers[0]
    if (entry.caption) entry.caption.fonts = ['Oswald']
  })
  assert.ok(codes(wrongFont.blockers).includes('caption-font'))
  const allowedFont = check((variant) => {
    const entry = variant.preset.startingLayers[0]
    if (entry.caption) entry.caption.fonts = ['Oswald', 'Inter']
  })
  assert.equal(allowedFont.eligible, true)

  // Variant identity and finish selection.
  const unnamed = check((variant) => {
    variant.preset.variant.name = ''
  })
  assert.deepEqual(codes(unnamed.blockers), ['variant-identity'])
  const noFinish = check((variant) => {
    variant.finishId = ''
  })
  assert.deepEqual(codes(noFinish.blockers), ['finish'])
  const unknownFinish = check((variant) => {
    variant.finishId = 'gold'
  })
  assert.deepEqual(codes(unknownFinish.blockers), ['finish'])

  // Correction: even a reviewed invalid example is blocked by geometry. Moving
  // the fixed mark back clears that blocker; the changed copy then needs a
  // fresh deliberate review.
  const broken = structuredClone(base)
  broken.preset.fixedArt[0].x = 80
  captionLayer(broken.preset.startingLayers[0]).text = 'ALPINE CREW'
  const reviewedBroken = reviewVariant(broken, { by: 'Mia', at: reviewedAt })
  const brokenReport = publicationEligibility(reviewedBroken, { fonts: inter })
  assert.equal(brokenReport.eligible, false)
  assert.deepEqual(codes(brokenReport.blockers), ['example-artwork'])
  reviewedBroken.preset.fixedArt[0].x = 0
  const correctedReport = publicationEligibility(reviewedBroken, { fonts: inter })
  assert.deepEqual(codes(correctedReport.blockers), ['review-stale'])
  const corrected = reviewVariant(reviewedBroken, { by: 'Mia', at: '2026-12-22T11:00:00.000Z' })
  assert.equal(publicationEligibility(corrected, { fonts: inter }).eligible, true)
})

test('machine checks are advisory: unknown stays allowed and known conflicts do not block', () => {
  const base = completeVariant()

  const unknown = publicationEligibility(base, { fonts: inter })
  assert.equal(unknown.eligible, true)
  assert.deepEqual(codes(unknown.advisories), ['machine-unknown'])

  // A field that does not fit the example is a known conflict, not a blocker.
  const conflict = structuredClone(base)
  conflict.preset.markingField = { x: 0, y: -85, width: 60, height: 40, mode: 'fixed' }
  const reviewFresh = (variant: MerchantVariant) => reviewVariant(variant, { by: 'Mia', at: reviewedAt })
  const conflictReport = publicationEligibility(reviewFresh(conflict), { fonts: inter })
  assert.equal(conflictReport.eligible, true)
  assert.deepEqual(conflictReport.blockers, [])
  assert.deepEqual(codes(conflictReport.advisories), ['machine-conflict'])

  // A field that fits the full artwork clears the advisories.
  const fits = structuredClone(base)
  fits.preset.markingField = { x: 0, y: 0, width: 80, height: 40, mode: 'perLayer' }
  const fitsReport = publicationEligibility(reviewFresh(fits), { fonts: inter })
  assert.equal(fitsReport.eligible, true)
  assert.deepEqual(fitsReport.advisories, [])
})

test('malformed or unsafe variant files are rejected, and stored geometry errors can be corrected', () => {
  const good = JSON.parse(serializeMerchantVariant(completeVariant()))
  for (const text of ['', '{', '[]', 'null', '"variant"'])
    assert.throws(() => openMerchantVariant(text), MerchantVariantError)

  const cases: [string, unknown][] = [
    ['wrong kind', { ...good, kind: 'merchant-draft' }],
    ['future version', { ...good, version: 2 }],
    ['older version', { ...good, version: 0 }],
    ['missing version', { ...good, version: undefined }],
    ['wrong units', { ...good, units: 'px' }],
    ['unknown top-level field', { ...good, extra: true }],
    ['missing preset', { ...good, preset: undefined }],
    ['stale preset version', { ...good, preset: { ...good.preset, version: 2 } }],
    [
      'unsafe saved path',
      {
        ...good,
        preset: {
          ...good.preset,
          fixedArt: [{ ...good.preset.fixedArt[0], paths: ['<svg onload=alert(1)>'] }],
        },
      },
    ],
    [
      'invalid calibration points',
      {
        ...good,
        preset: {
          ...good.preset,
          surface: {
            ...good.preset.surface,
            reference: {
              pixels: [
                { x: 0, y: 0 },
                { x: 0, y: 0 },
              ],
              mm: 110,
            },
          },
        },
      },
    ],
    ['bad review status', { ...good, review: { status: 'approved' } }],
    ['blank reviewer', { ...good, review: { ...good.review, by: '   ' } }],
    ['bad review time', { ...good, review: { ...good.review, at: 'yesterday' } }],
    ['bad review fingerprint', { ...good, review: { ...good.review, fingerprint: 'abc' } }],
    ['non-string finish', { ...good, finishId: 7 }],
  ]
  for (const [label, value] of cases)
    assert.throws(() => openMerchantVariant(JSON.stringify(value)), MerchantVariantError, label)

  assert.throws(() => openMerchantVariant(JSON.stringify({ ...good, version: 2 })), /needs a newer version/)
  assert.throws(
    () => openMerchantVariant(JSON.stringify(good).replace('"boltCircleDiameter":', '"__proto__":')),
    /not reserved/,
  )
  assert.throws(() => parseMerchantVariant(undefined), MerchantVariantError)

  // A corrected file with the same identity opens and publishes once reviewed.
  const repaired = JSON.parse(JSON.stringify(good))
  repaired.preset.fixedArt[0].paths = ['M-10 -1H10V1H-10Z']
  const reopened = openMerchantVariant(JSON.stringify(repaired))
  assert.deepEqual(reopened, completeVariant())
  assert.equal(publicationEligibility(reopened, { fonts: inter }).eligible, true)
})
