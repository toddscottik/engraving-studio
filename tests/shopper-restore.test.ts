import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyShopperEdit, createShopperSession, type ShopperSession } from '../src/shopper/session.ts'
import { restoreShopperSession } from '../src/shopper/restore.ts'
import { createShopperSubmissionSnapshot } from '../src/shopper/submission.ts'
import { validateShopperSubmission } from '../src/shopper/fit.ts'
import {
  captionLayer,
  captionRules,
  drawingLayer,
  draftVariant,
  layeredDraft,
  permissions,
  starting,
  svgLayer,
} from './embed-fixtures.ts'

function buildOldSnapshot() {
  const oldVariant = {
    kind: 'merchant-variant' as const,
    version: 1 as const,
    units: 'mm' as const,
    preset: layeredDraft({
      startingLayers: [
        starting(
          captionLayer('caption', { text: 'ALPINE', curved: true, radius: 85 }),
          permissions({ move: true, rotate: true, resize: true, bend: true }),
          captionRules(18, ['Inter', 'Oswald', 'Roboto Slab'], true),
        ),
        starting(
          captionLayer('subtitle', { text: 'CLUB', x: 20, y: -100, size: 8 }),
          permissions({ move: true }),
          captionRules(18, ['Inter', 'Oswald']),
        ),
        starting(
          layeredDraft().startingLayers[2].layer,
          permissions({ move: true, rotate: true, resize: true }),
        ),
        starting(layeredDraft().startingLayers[3].layer, permissions({ move: true, resize: true })),
      ],
    }),
    finishId: 'satin',
    review: { status: 'unreviewed' as const },
  }
  let session: ShopperSession = createShopperSession(oldVariant)
  const edits: unknown[] = [
    { type: 'finish', finishId: 'black' },
    { type: 'move', layerId: 'caption', x: 2, y: -84 },
    { type: 'rotate', layerId: 'caption', rotation: 11 },
    { type: 'resize', layerId: 'caption', size: 12 },
    { type: 'bend', layerId: 'caption', curved: false, direction: 'down', radius: 95 },
    { type: 'font', layerId: 'caption', font: 'Oswald' },
    { type: 'move', layerId: 'subtitle', x: 5, y: -100 },
    { type: 'wording', layerId: 'subtitle', text: 'CREW' },
    { type: 'move', layerId: 'mark', x: 10, y: -90 },
    { type: 'rotate', layerId: 'mark', rotation: 20 },
    { type: 'resize', layerId: 'mark', scale: 0.5 },
    { type: 'move', layerId: 'sketch', x: 36, y: -82 },
    { type: 'resize', layerId: 'sketch', scale: 0.8 },
  ]
  for (const edit of edits) {
    const next = applyShopperEdit(session, edit)
    assert.notEqual(next, session, `expected fixture edit to apply: ${JSON.stringify(edit)}`)
    session = next
  }
  const name = 'ALPINE 56'
  const worded = applyShopperEdit(
    session,
    { type: 'wording', layerId: 'caption', text: name },
    { nameInput: name },
  )
  assert.notEqual(worded, session)
  session = worded
  return {
    variant: oldVariant,
    snapshot: createShopperSubmissionSnapshot(session, { nameLayerId: 'caption', name }),
  }
}

function layerOf(session: ShopperSession, id: string) {
  const layer = session.preset.startingLayers.find((entry) => entry.layer.id === id)?.layer
  assert.ok(layer, `missing layer ${id}`)
  return layer
}

test('restore re-applies permitted placement, font, finish, non-target wording and target name', () => {
  const { variant, snapshot } = buildOldSnapshot()
  const newVariant = {
    kind: 'merchant-variant' as const,
    version: 1 as const,
    units: 'mm' as const,
    preset: layeredDraft({
      startingLayers: [
        starting(
          captionLayer('caption', { text: 'NEW BASE', curved: true, radius: 85 }),
          permissions({ move: true, rotate: true, resize: true, bend: true }),
          captionRules(18, ['Inter', 'Oswald', 'Roboto Slab'], true),
        ),
        starting(
          captionLayer('subtitle', { text: 'CLUB', x: 20, y: -100, size: 8 }),
          permissions({ move: true }),
          captionRules(18, ['Inter', 'Oswald']),
        ),
        starting(
          layeredDraft().startingLayers[2].layer,
          permissions({ move: true, rotate: true, resize: true }),
        ),
        starting(layeredDraft().startingLayers[3].layer, permissions({ move: true, resize: true })),
      ],
    }),
    finishId: 'satin',
    review: { status: 'unreviewed' as const },
  }
  const baselineClone = structuredClone(newVariant)
  const restored = restoreShopperSession(newVariant, variant, snapshot, 'caption')
  assert.equal(restored.name, 'ALPINE 56')
  assert.equal(restored.rejected, 0)
  assert.equal(restored.session.finishId, 'black')
  assert.equal(restored.session.nameInput, 'ALPINE 56')

  const caption = layerOf(restored.session, 'caption')
  assert.ok(caption.type === 'text')
  assert.equal(caption.text, 'ALPINE 56')
  assert.equal(caption.font, 'Oswald')
  assert.equal(caption.x, 2)
  assert.equal(caption.y, -84)
  assert.equal(caption.rotation, 11)
  assert.equal(caption.size, 12)
  assert.equal(caption.curved, false)
  assert.equal(caption.direction, 'down')
  assert.equal(caption.radius, 95)

  const subtitle = layerOf(restored.session, 'subtitle')
  assert.ok(subtitle.type === 'text')
  assert.equal(subtitle.text, 'CREW')
  assert.equal(subtitle.x, 5)
  assert.equal(subtitle.y, -100)

  const mark = layerOf(restored.session, 'mark')
  assert.ok(mark.type === 'svg')
  assert.equal(mark.x, 10)
  assert.equal(mark.y, -90)
  assert.equal(mark.rotation, 20)
  assert.equal(mark.scale, 0.5)

  const sketch = layerOf(restored.session, 'sketch')
  assert.ok(sketch.type === 'drawing')
  assert.equal(sketch.x, 36)
  assert.equal(sketch.y, -82)
  assert.equal(sketch.scale, 0.8)

  // Fresh baseline and source snapshot remain untouched.
  assert.deepEqual(newVariant, baselineClone)
  assert.equal(layerOf(createShopperSession(newVariant), 'caption').type, 'text')
  const freshCaption = layerOf(createShopperSession(newVariant), 'caption')
  assert.ok(freshCaption.type === 'text')
  assert.equal(freshCaption.text, 'NEW BASE')
  assert.equal(layerOf(createShopperSession(newVariant), 'subtitle').type, 'text')
  assert.equal(snapshot.name, 'ALPINE 56')
})

test('restore drops now-forbidden transforms, font, finish and over-limit wording but keeps the raw name', () => {
  const { variant, snapshot } = buildOldSnapshot()
  const restrictiveDraft = layeredDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE', curved: true, radius: 85 }),
        permissions(),
        captionRules(4, ['Inter'], true),
      ),
      starting(
        captionLayer('subtitle', { text: 'CLUB', x: 20, y: -100, size: 8 }),
        permissions(),
        captionRules(2, ['Inter']),
      ),
      starting(layeredDraft().startingLayers[2].layer, permissions()),
      starting(layeredDraft().startingLayers[3].layer, permissions()),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const newVariant = {
    kind: 'merchant-variant' as const,
    version: 1 as const,
    units: 'mm' as const,
    preset: restrictiveDraft,
    finishId: 'satin',
    review: { status: 'unreviewed' as const },
  }
  const restored = restoreShopperSession(newVariant, variant, snapshot, 'caption')
  assert.equal(restored.rejected, 14)
  assert.equal(restored.name, 'ALPINE 56')
  assert.equal(restored.session.finishId, 'satin')
  assert.equal(restored.session.nameInput, undefined)

  const caption = layerOf(restored.session, 'caption')
  assert.ok(caption.type === 'text')
  assert.equal(caption.text, 'ALPINE')
  assert.equal(caption.font, 'Inter')
  assert.equal(caption.x, 0)
  assert.equal(caption.y, -85)
  assert.equal(caption.rotation, 0)
  assert.equal(caption.size, 10)
  assert.equal(caption.curved, true)
  assert.equal(caption.direction, 'up')
  assert.equal(caption.radius, 85)

  const subtitle = layerOf(restored.session, 'subtitle')
  assert.ok(subtitle.type === 'text')
  assert.equal(subtitle.text, 'CLUB')
  assert.equal(subtitle.x, 20)
  assert.equal(subtitle.y, -100)

  const mark = layerOf(restored.session, 'mark')
  assert.ok(mark.type === 'svg')
  assert.equal(mark.x, 0)
  assert.equal(mark.y, -90)
  assert.equal(mark.rotation, 0)
  assert.equal(mark.scale, 1)

  const sketch = layerOf(restored.session, 'sketch')
  assert.ok(sketch.type === 'drawing')
  assert.equal(sketch.x, 30)
  assert.equal(sketch.y, -80)
  assert.equal(sketch.scale, 1)

  const validation = validateShopperSubmission(restored.session, {
    fonts: {},
    nameLayerId: 'caption',
    name: restored.name,
  })
  assert.ok(validation.blockers.some((b) => b.code === 'over-limit' && b.layerId === 'caption'))
})

test('restore keeps blank raw input editable and reports blank shared validation', () => {
  const oldVariant = {
    kind: 'merchant-variant' as const,
    version: 1 as const,
    units: 'mm' as const,
    preset: layeredDraft({
      startingLayers: [
        starting(
          captionLayer('caption', { text: 'ALPINE' }),
          permissions({ move: true }),
          captionRules(6, ['Inter'], true),
        ),
      ],
    }),
    finishId: 'satin',
    review: { status: 'unreviewed' as const },
  }
  const newVariant = {
    ...oldVariant,
    preset: layeredDraft({
      startingLayers: [
        starting(
          captionLayer('caption', { text: 'NEW' }),
          permissions({ move: true }),
          captionRules(6, ['Inter'], true),
        ),
      ],
    }),
  }
  const snapshot = createShopperSubmissionSnapshot(createShopperSession(oldVariant), {
    nameLayerId: 'caption',
    name: '   ',
  })
  const restored = restoreShopperSession(newVariant, oldVariant, snapshot, 'caption')
  assert.equal(restored.name, '   ')
  assert.equal(restored.rejected, 1)
  const caption = layerOf(restored.session, 'caption')
  assert.ok(caption.type === 'text')
  assert.equal(caption.text, 'NEW')
  const validation = validateShopperSubmission(restored.session, {
    fonts: {},
    nameLayerId: 'caption',
    name: restored.name,
  })
  assert.ok(validation.blockers.some((b) => b.code === 'blank' && b.layerId === 'caption'))
})

test('restore records exact-spelling provenance when the raw name matches the new baseline', () => {
  const variant = {
    kind: 'merchant-variant' as const,
    version: 1 as const,
    units: 'mm' as const,
    preset: layeredDraft(),
    finishId: 'satin',
    review: { status: 'unreviewed' as const },
  }
  const snapshot = createShopperSubmissionSnapshot(createShopperSession(variant), {
    nameLayerId: 'caption',
    name: 'ALPINE',
  })
  const restored = restoreShopperSession(variant, variant, snapshot, 'caption')
  assert.equal(restored.name, 'ALPINE')
  assert.equal(restored.rejected, 0)
  assert.equal(restored.session.nameInput, 'ALPINE')
  const caption = layerOf(restored.session, 'caption')
  assert.ok(caption.type === 'text')
  assert.equal(caption.text, 'ALPINE')
  // Repeating the exact baseline spelling does not add a hidden wording change.
  assert.equal(restored.session.finishId, 'satin')
})

function changedBaselineVariant() {
  return draftVariant(
    layeredDraft({
      startingLayers: [
        starting(
          captionLayer('caption', {
            text: 'NEW BASE',
            x: 12,
            y: -90,
            font: 'Oswald',
            size: 12,
            curved: false,
            direction: 'down',
            radius: 95,
          }),
          permissions({ move: true, rotate: true, resize: true, bend: true }),
          captionRules(18, ['Inter', 'Oswald', 'Roboto Slab'], true),
        ),
        starting(
          captionLayer('subtitle', { text: 'NEW CLUB', x: 25, y: -101, size: 9, font: 'Oswald' }),
          permissions({ move: true }),
          captionRules(18, ['Inter', 'Oswald']),
        ),
        starting(
          svgLayer('mark', { x: 3, y: -70, rotation: 4, scale: 1.1, paths: ['M-5 -1H5V1H-5Z'] }),
          permissions({ move: true, rotate: true, resize: true }),
        ),
        starting(
          drawingLayer('sketch', { x: 40, y: -75, scale: 0.9 }),
          permissions({ move: true, resize: true }),
        ),
      ],
    }),
    'black',
  )
}

function changedRestrictiveBaselineVariant() {
  return draftVariant(
    layeredDraft({
      startingLayers: [
        starting(
          captionLayer('caption', {
            text: 'NEW BASE',
            x: 12,
            y: -90,
            font: 'Inter',
            size: 12,
            curved: false,
            direction: 'down',
            radius: 95,
          }),
          permissions(),
          captionRules(18, ['Inter'], true),
        ),
        starting(
          captionLayer('subtitle', { text: 'NEW CLUB', x: 25, y: -101, size: 9, font: 'Inter' }),
          permissions(),
          captionRules(2, ['Inter']),
        ),
        starting(
          svgLayer('mark', { x: 3, y: -70, rotation: 4, scale: 1.1, paths: ['M-5 -1H5V1H-5Z'] }),
          permissions(),
        ),
        starting(drawingLayer('sketch', { x: 40, y: -75, scale: 0.9 }), permissions()),
      ],
      finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
    }),
    'satin',
  )
}

test('restore keeps new revision defaults for fields the shopper never changed', () => {
  const priorBaseline = draftVariant(layeredDraft(), 'satin')
  let priorSession = createShopperSession(priorBaseline)
  const named = applyShopperEdit(
    priorSession,
    { type: 'wording', layerId: 'caption', text: 'ALPINE 56' },
    { nameInput: 'ALPINE 56' },
  )
  assert.notEqual(named, priorSession)
  priorSession = named
  const snapshot = createShopperSubmissionSnapshot(priorSession, {
    nameLayerId: 'caption',
    name: 'ALPINE 56',
  })
  const newVariant = changedBaselineVariant()
  const restored = restoreShopperSession(newVariant, priorBaseline, snapshot, 'caption')
  assert.equal(restored.rejected, 0)
  assert.equal(restored.name, 'ALPINE 56')
  assert.equal(restored.session.nameInput, 'ALPINE 56')
  // The shopper only changed the target name; every new revision default stays.
  assert.equal(restored.session.finishId, 'black')
  const caption = layerOf(restored.session, 'caption')
  assert.ok(caption.type === 'text')
  assert.equal(caption.text, 'ALPINE 56')
  assert.equal(caption.x, 12)
  assert.equal(caption.y, -90)
  assert.equal(caption.font, 'Oswald')
  assert.equal(caption.size, 12)
  assert.equal(caption.curved, false)
  assert.equal(caption.direction, 'down')
  assert.equal(caption.radius, 95)
  const subtitle = layerOf(restored.session, 'subtitle')
  assert.ok(subtitle.type === 'text')
  assert.equal(subtitle.text, 'NEW CLUB')
  assert.equal(subtitle.font, 'Oswald')
  assert.equal(subtitle.x, 25)
  assert.equal(subtitle.y, -101)
  const mark = layerOf(restored.session, 'mark')
  assert.ok(mark.type === 'svg')
  assert.equal(mark.x, 3)
  assert.equal(mark.y, -70)
  assert.equal(mark.rotation, 4)
  assert.equal(mark.scale, 1.1)
  const sketch = layerOf(restored.session, 'sketch')
  assert.ok(sketch.type === 'drawing')
  assert.equal(sketch.x, 40)
  assert.equal(sketch.y, -75)
  assert.equal(sketch.scale, 0.9)
})

test('restore replays shopper-edited fields over changed defaults while untouched fields keep new defaults', () => {
  const priorBaseline = draftVariant(layeredDraft(), 'satin')
  let priorSession = createShopperSession(priorBaseline)
  const edits: unknown[] = [
    { type: 'move', layerId: 'caption', x: 2, y: -84 },
    { type: 'rotate', layerId: 'caption', rotation: 11 },
    { type: 'font', layerId: 'caption', font: 'Oswald' },
    { type: 'move', layerId: 'subtitle', x: 5, y: -100 },
    { type: 'wording', layerId: 'subtitle', text: 'CREW' },
    { type: 'move', layerId: 'mark', x: 10, y: -90 },
    { type: 'finish', finishId: 'black' },
  ]
  for (const edit of edits) {
    const next = applyShopperEdit(priorSession, edit)
    assert.notEqual(next, priorSession, `expected fixture edit to apply: ${JSON.stringify(edit)}`)
    priorSession = next
  }
  const named = applyShopperEdit(
    priorSession,
    { type: 'wording', layerId: 'caption', text: 'ALPINE 56' },
    { nameInput: 'ALPINE 56' },
  )
  assert.notEqual(named, priorSession)
  priorSession = named
  const snapshot = createShopperSubmissionSnapshot(priorSession, {
    nameLayerId: 'caption',
    name: 'ALPINE 56',
  })
  const newVariant = changedBaselineVariant()
  const restored = restoreShopperSession(newVariant, priorBaseline, snapshot, 'caption')
  assert.equal(restored.name, 'ALPINE 56')
  assert.equal(restored.session.nameInput, 'ALPINE 56')
  assert.equal(restored.session.finishId, 'black')
  // Font Oswald and finish black already equal the fresh defaults, so those
  // grouped replays are unchanged and are not counted as rejections (R2-04).
  assert.equal(restored.rejected, 0)
  const caption = layerOf(restored.session, 'caption')
  assert.ok(caption.type === 'text')
  assert.equal(caption.text, 'ALPINE 56')
  // Shopper edits replay...
  assert.equal(caption.x, 2)
  assert.equal(caption.y, -84)
  assert.equal(caption.rotation, 11)
  assert.equal(caption.font, 'Oswald')
  // ...while untouched caption fields keep the new revision's defaults.
  assert.equal(caption.size, 12)
  assert.equal(caption.curved, false)
  assert.equal(caption.direction, 'down')
  assert.equal(caption.radius, 95)
  const subtitle = layerOf(restored.session, 'subtitle')
  assert.ok(subtitle.type === 'text')
  assert.equal(subtitle.text, 'CREW')
  assert.equal(subtitle.x, 5)
  // Only X changed on the subtitle; Y keeps the fresh default -101.
  assert.equal(subtitle.y, -101)
  assert.equal(subtitle.font, 'Oswald')
  const mark = layerOf(restored.session, 'mark')
  assert.ok(mark.type === 'svg')
  assert.equal(mark.x, 10)
  // Only X changed on the mark; Y keeps the fresh default -70.
  assert.equal(mark.y, -70)
  assert.equal(mark.rotation, 4)
  assert.equal(mark.scale, 1.1)
  const sketch = layerOf(restored.session, 'sketch')
  assert.ok(sketch.type === 'drawing')
  assert.equal(sketch.x, 40)
  assert.equal(sketch.y, -75)
  assert.equal(sketch.scale, 0.9)
})

test('restore drops now-locked or unoffered shopper edits and keeps fresh defaults', () => {
  const { variant: priorBaseline, snapshot } = buildOldSnapshot()
  const newVariant = changedRestrictiveBaselineVariant()
  const restored = restoreShopperSession(newVariant, priorBaseline, snapshot, 'caption')
  // Twelve shopper edits plus the changed-but-now-unoffered finish are dropped.
  assert.equal(restored.rejected, 13)
  assert.equal(restored.name, 'ALPINE 56')
  assert.equal(restored.session.nameInput, 'ALPINE 56')
  assert.equal(restored.session.finishId, 'satin')
  const caption = layerOf(restored.session, 'caption')
  assert.ok(caption.type === 'text')
  assert.equal(caption.text, 'ALPINE 56')
  assert.equal(caption.x, 12)
  assert.equal(caption.y, -90)
  assert.equal(caption.font, 'Inter')
  assert.equal(caption.rotation, 0)
  assert.equal(caption.size, 12)
  assert.equal(caption.curved, false)
  assert.equal(caption.direction, 'down')
  assert.equal(caption.radius, 95)
  const subtitle = layerOf(restored.session, 'subtitle')
  assert.ok(subtitle.type === 'text')
  assert.equal(subtitle.text, 'NEW CLUB')
  assert.equal(subtitle.x, 25)
  assert.equal(subtitle.y, -101)
  assert.equal(subtitle.font, 'Inter')
  const mark = layerOf(restored.session, 'mark')
  assert.ok(mark.type === 'svg')
  assert.equal(mark.x, 3)
  assert.equal(mark.y, -70)
  assert.equal(mark.rotation, 4)
  assert.equal(mark.scale, 1.1)
  const sketch = layerOf(restored.session, 'sketch')
  assert.ok(sketch.type === 'drawing')
  assert.equal(sketch.x, 40)
  assert.equal(sketch.y, -75)
  assert.equal(sketch.scale, 0.9)
})

test('restore replays finish only when changed relative to the prior baseline', () => {
  const priorBaseline = draftVariant(layeredDraft(), 'satin')
  const untouched = createShopperSubmissionSnapshot(createShopperSession(priorBaseline), {
    nameLayerId: 'caption',
    name: 'ALPINE',
  })
  const newDefaultBlack = draftVariant(layeredDraft(), 'black')
  const kept = restoreShopperSession(newDefaultBlack, priorBaseline, untouched, 'caption')
  assert.equal(kept.session.finishId, 'black')
  assert.equal(kept.rejected, 0)

  const chosenBlack = applyShopperEdit(createShopperSession(priorBaseline), {
    type: 'finish',
    finishId: 'black',
  })
  assert.notEqual(chosenBlack, createShopperSession(priorBaseline))
  const chosenSnapshot = createShopperSubmissionSnapshot(chosenBlack, {
    nameLayerId: 'caption',
    name: 'ALPINE',
  })
  const newDefaultSatin = draftVariant(layeredDraft(), 'satin')
  const replayed = restoreShopperSession(newDefaultSatin, priorBaseline, chosenSnapshot, 'caption')
  assert.equal(replayed.session.finishId, 'black')
  assert.equal(replayed.rejected, 0)

  // The shopper chose black, but the fresh revision default is already black:
  // replay is unchanged and must not be counted as rejected.
  const chosenMatchesFresh = restoreShopperSession(newDefaultBlack, priorBaseline, chosenSnapshot, 'caption')
  assert.equal(chosenMatchesFresh.session.finishId, 'black')
  assert.equal(chosenMatchesFresh.rejected, 0)

  const satinOnly = draftVariant(
    layeredDraft({ finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }] }),
    'satin',
  )
  const dropped = restoreShopperSession(satinOnly, priorBaseline, chosenSnapshot, 'caption')
  assert.equal(dropped.session.finishId, 'satin')
  assert.equal(dropped.rejected, 1)
})

function snapshotAfter(priorBaseline: ReturnType<typeof draftVariant>, edits: unknown[], name = 'ALPINE') {
  let session = createShopperSession(priorBaseline)
  for (const edit of edits) {
    const next = applyShopperEdit(session, edit)
    assert.notEqual(next, session, `expected edit to apply: ${JSON.stringify(edit)}`)
    session = next
  }
  return createShopperSubmissionSnapshot(session, { nameLayerId: 'caption', name })
}

function bendBaselineVariant(curved: boolean, direction: 'up' | 'down', radius: number) {
  return draftVariant(
    layeredDraft({
      startingLayers: [
        starting(
          captionLayer('caption', {
            text: 'NEW BASE',
            x: 12,
            y: -90,
            font: 'Oswald',
            size: 12,
            curved,
            direction,
            radius,
          }),
          permissions({ move: true, rotate: true, resize: true, bend: true }),
          captionRules(18, ['Inter', 'Oswald', 'Roboto Slab'], true),
        ),
        starting(
          captionLayer('subtitle', { text: 'NEW CLUB', x: 25, y: -101, size: 9, font: 'Oswald' }),
          permissions({ move: true }),
          captionRules(18, ['Inter', 'Oswald']),
        ),
        starting(
          svgLayer('mark', { x: 3, y: -70, rotation: 4, scale: 1.1, paths: ['M-5 -1H5V1H-5Z'] }),
          permissions({ move: true, rotate: true, resize: true }),
        ),
        starting(
          drawingLayer('sketch', { x: 40, y: -75, scale: 0.9 }),
          permissions({ move: true, resize: true }),
        ),
      ],
    }),
    'black',
  )
}

test('restore keeps fresh axes for horizontal-only, vertical-only and grouped move edits', () => {
  const priorBaseline = draftVariant(layeredDraft(), 'satin')
  const newVariant = changedBaselineVariant()

  const horizontal = restoreShopperSession(
    newVariant,
    priorBaseline,
    snapshotAfter(priorBaseline, [{ type: 'move', layerId: 'caption', x: 2, y: -85 }]),
    'caption',
  )
  assert.equal(horizontal.rejected, 0)
  assert.equal(horizontal.session.finishId, 'black')
  const horizontalCaption = layerOf(horizontal.session, 'caption')
  assert.ok(horizontalCaption.type === 'text')
  assert.equal(horizontalCaption.x, 2)
  assert.equal(horizontalCaption.y, -90, 'unchanged Y keeps the fresh default')
  assert.equal(horizontalCaption.font, 'Oswald')
  assert.equal(horizontalCaption.x, 2)

  const vertical = restoreShopperSession(
    newVariant,
    priorBaseline,
    snapshotAfter(priorBaseline, [{ type: 'move', layerId: 'caption', x: 0, y: -80 }]),
    'caption',
  )
  assert.equal(vertical.rejected, 0)
  const verticalCaption = layerOf(vertical.session, 'caption')
  assert.ok(verticalCaption.type === 'text')
  assert.equal(verticalCaption.x, 12, 'unchanged X keeps the fresh default')
  assert.equal(verticalCaption.y, -80)

  const grouped = restoreShopperSession(
    newVariant,
    priorBaseline,
    snapshotAfter(priorBaseline, [{ type: 'move', layerId: 'caption', x: 2, y: -80 }]),
    'caption',
  )
  assert.equal(grouped.rejected, 0)
  const groupedCaption = layerOf(grouped.session, 'caption')
  assert.ok(groupedCaption.type === 'text')
  assert.equal(groupedCaption.x, 2)
  assert.equal(groupedCaption.y, -80)
})

test('restore replays only changed bend components over fresh defaults', () => {
  const priorBaseline = draftVariant(layeredDraft(), 'satin')

  const curvedOnly = restoreShopperSession(
    bendBaselineVariant(true, 'down', 95),
    priorBaseline,
    snapshotAfter(priorBaseline, [
      { type: 'bend', layerId: 'caption', curved: false, direction: 'up', radius: 85 },
    ]),
    'caption',
  )
  assert.equal(curvedOnly.rejected, 0)
  const curvedCaption = layerOf(curvedOnly.session, 'caption')
  assert.ok(curvedCaption.type === 'text')
  assert.deepEqual([curvedCaption.curved, curvedCaption.direction, curvedCaption.radius], [false, 'down', 95])

  const directionOnly = restoreShopperSession(
    bendBaselineVariant(true, 'up', 95),
    priorBaseline,
    snapshotAfter(priorBaseline, [
      { type: 'bend', layerId: 'caption', curved: true, direction: 'down', radius: 85 },
    ]),
    'caption',
  )
  assert.equal(directionOnly.rejected, 0)
  const directionCaption = layerOf(directionOnly.session, 'caption')
  assert.ok(directionCaption.type === 'text')
  assert.deepEqual(
    [directionCaption.curved, directionCaption.direction, directionCaption.radius],
    [true, 'down', 95],
  )

  const radiusOnly = restoreShopperSession(
    bendBaselineVariant(true, 'up', 95),
    priorBaseline,
    snapshotAfter(priorBaseline, [
      { type: 'bend', layerId: 'caption', curved: true, direction: 'up', radius: 90 },
    ]),
    'caption',
  )
  assert.equal(radiusOnly.rejected, 0)
  const radiusCaption = layerOf(radiusOnly.session, 'caption')
  assert.ok(radiusCaption.type === 'text')
  assert.deepEqual([radiusCaption.curved, radiusCaption.direction, radiusCaption.radius], [true, 'up', 90])

  const allChanged = restoreShopperSession(
    bendBaselineVariant(true, 'up', 95),
    priorBaseline,
    snapshotAfter(priorBaseline, [
      { type: 'bend', layerId: 'caption', curved: false, direction: 'down', radius: 90 },
    ]),
    'caption',
  )
  assert.equal(allChanged.rejected, 0)
  const changedCaption = layerOf(allChanged.session, 'caption')
  assert.ok(changedCaption.type === 'text')
  assert.deepEqual(
    [changedCaption.curved, changedCaption.direction, changedCaption.radius],
    [false, 'down', 90],
  )
})

test('restore rejected counter skips unchanged replays and counts actual rule rejections only', () => {
  const priorBaseline = draftVariant(layeredDraft(), 'satin')
  const snapshot = snapshotAfter(priorBaseline, [
    { type: 'move', layerId: 'caption', x: 2, y: -85 },
    { type: 'font', layerId: 'caption', font: 'Oswald' },
    { type: 'finish', finishId: 'black' },
  ])
  // Font Oswald and finish black already match the fresh defaults; only the
  // changed X move is applied. No replay is unchanged-counted as rejected.
  const allowed = restoreShopperSession(changedBaselineVariant(), priorBaseline, snapshot, 'caption')
  assert.equal(allowed.rejected, 0)
  assert.equal(allowed.session.finishId, 'black')
  const allowedCaption = layerOf(allowed.session, 'caption')
  assert.ok(allowedCaption.type === 'text')
  assert.equal(allowedCaption.x, 2)
  assert.equal(allowedCaption.y, -90)
  assert.equal(allowedCaption.font, 'Oswald')

  // Now the move is actually rejected by the shared permission rule: exactly
  // one rejection is counted while fresh defaults and the raw name remain.
  const lockedDraft = layeredDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'NEW BASE', x: 12, y: -90, font: 'Oswald' }),
        permissions(),
        captionRules(18, ['Inter', 'Oswald', 'Roboto Slab'], true),
      ),
    ],
  })
  const locked = restoreShopperSession(draftVariant(lockedDraft, 'black'), priorBaseline, snapshot, 'caption')
  assert.equal(locked.rejected, 1)
  assert.equal(locked.name, 'ALPINE')
  assert.equal(locked.session.finishId, 'black')
  const lockedCaption = layerOf(locked.session, 'caption')
  assert.ok(lockedCaption.type === 'text')
  assert.equal(lockedCaption.x, 12)
  assert.equal(lockedCaption.y, -90)
  assert.equal(lockedCaption.text, 'ALPINE')
})
