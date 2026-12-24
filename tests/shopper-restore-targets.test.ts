import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseShopperSubmissionRequest, prepareShopperSubmission } from '../server/submissions.ts'
import { buildShopperSubmissionRequest } from '../src/shopper/serviceRequest.ts'
import { restoreShopperSession } from '../src/shopper/restore.ts'
import { applyShopperEdit, createShopperSession, type ShopperSession } from '../src/shopper/session.ts'
import { createShopperSubmissionSnapshot } from '../src/shopper/submission.ts'
import {
  captionLayer,
  captionRules,
  draftVariant,
  layeredDraft,
  permissions,
  starting,
} from './embed-fixtures.ts'
import { fixtureRevisionId, fixtureSessionId, pinnedRevisionData } from './server/submission-fixtures.ts'

const ids = { sessionId: fixtureSessionId, revisionId: fixtureRevisionId }

function layerOf(session: ShopperSession, id: string) {
  const layer = session.preset.startingLayers.find((entry) => entry.layer.id === id)?.layer
  assert.ok(layer, `missing layer ${id}`)
  return layer
}

function textOf(session: ShopperSession, id: string) {
  const layer = layerOf(session, id)
  assert.ok(layer.type === 'text', `expected text layer ${id}`)
  return layer
}

function priorVariant() {
  return draftVariant(
    layeredDraft({
      startingLayers: [
        starting(
          captionLayer('caption-a', {
            text: 'ALPHA',
            x: 0,
            y: -85,
            size: 8,
            font: 'Inter',
            curved: true,
            direction: 'up',
            radius: 85,
          }),
          permissions({ move: true, rotate: true, resize: true, bend: true }),
          captionRules(18, ['Inter', 'Oswald'], true),
        ),
        starting(
          captionLayer('caption-b', {
            text: 'BRAVO',
            x: 0,
            y: -78,
            size: 8,
            font: 'Inter',
            curved: false,
          }),
          permissions({ move: true }),
          captionRules(18, ['Inter', 'Oswald']),
        ),
        starting(
          captionLayer('caption-c', {
            text: 'CAROL',
            x: 0,
            y: -92,
            size: 7,
            font: 'Inter',
            curved: false,
          }),
          permissions({ move: true }),
          captionRules(18, ['Inter', 'Oswald']),
        ),
      ],
    }),
    'satin',
  )
}

function freshVariant(options: { aPresent?: boolean; aLocked?: boolean; aText?: string } = {}) {
  const layers = [
    ...(options.aPresent === false
      ? []
      : [
          starting(
            captionLayer('caption-a', {
              text: options.aText ?? 'FRESH',
              x: 4,
              y: -86,
              size: 8,
              font: 'Inter',
              curved: true,
              direction: 'up',
              radius: 85,
            }),
            options.aLocked
              ? permissions()
              : permissions({ move: true, rotate: true, resize: true, bend: true }),
            captionRules(18, ['Inter', 'Oswald']),
          ),
        ]),
    starting(
      captionLayer('caption-b', {
        text: 'CLUB',
        x: 0,
        y: -78,
        size: 8,
        font: 'Inter',
        curved: false,
      }),
      permissions({ move: true }),
      captionRules(18, ['Inter', 'Oswald'], true),
    ),
    starting(
      captionLayer('caption-c', {
        text: 'NEW CHAR',
        x: 0,
        y: -92,
        size: 7,
        font: 'Inter',
        curved: false,
      }),
      permissions({ move: true }),
      captionRules(18, ['Inter', 'Oswald']),
    ),
  ]
  return draftVariant(layeredDraft({ startingLayers: layers }), 'satin')
}

function priorSnapshot(options: { renameA?: boolean; moveA?: boolean; editC?: boolean } = {}) {
  const baseline = priorVariant()
  let session: ShopperSession = createShopperSession(baseline)
  if (options.moveA !== false) {
    const moved = applyShopperEdit(session, {
      type: 'move',
      layerId: 'caption-a',
      x: 2,
      y: -84,
    })
    assert.notEqual(moved, session)
    session = moved
  }
  if (options.editC !== false) {
    const edited = applyShopperEdit(session, {
      type: 'wording',
      layerId: 'caption-c',
      text: 'CREW',
    })
    assert.notEqual(edited, session)
    session = edited
  }
  const name = options.renameA === false ? 'ALPHA' : 'ALPHA 56'
  if (options.renameA !== false) {
    const named = applyShopperEdit(
      session,
      { type: 'wording', layerId: 'caption-a', text: name },
      { nameInput: name },
    )
    assert.notEqual(named, session)
    session = named
  }
  return {
    baseline,
    snapshot: createShopperSubmissionSnapshot(session, {
      nameLayerId: 'caption-a',
      name,
    }),
  }
}

test('changed-target restore keeps fresh former-target wording, applies raw name to fresh target, replays true non-target wording and prepares server-side', () => {
  const { baseline, snapshot } = priorSnapshot()
  assert.equal(snapshot.targetLayerId, 'caption-a')
  const fresh = freshVariant()
  const restored = restoreShopperSession(fresh, baseline, snapshot, 'caption-b')
  assert.equal(restored.name, 'ALPHA 56')
  assert.equal(restored.rejected, 0)
  assert.equal(restored.session.nameInput, 'ALPHA 56')

  const a = textOf(restored.session, 'caption-a')
  assert.equal(a.text, 'FRESH', 'former target keeps the fresh merchant wording')
  // The shopper moved A on both axes; that permitted transform replays while
  // untouched former-target fields would keep fresh defaults.
  assert.equal(a.x, 2)
  assert.equal(a.y, -84)
  assert.equal(a.font, 'Inter')

  const b = textOf(restored.session, 'caption-b')
  assert.equal(b.text, 'ALPHA 56', 'fresh target gets the raw name once')
  assert.equal(b.x, 0)
  assert.equal(b.y, -78)

  const c = textOf(restored.session, 'caption-c')
  assert.equal(c.text, 'CREW', 'genuine non-target wording is replayed')

  // The restored A must retain the fresh wording while still carrying the
  // shopper's permitted move, and the new target must carry the raw name.
  const newSnapshot = createShopperSubmissionSnapshot(restored.session, {
    nameLayerId: 'caption-b',
    name: restored.name,
  })
  const request = buildShopperSubmissionRequest(fresh, newSnapshot, ids)
  assert.equal(request.targetLayerId, 'caption-b')
  assert.equal(request.name, 'ALPHA 56')
  assert.equal(request.finishId, 'satin')
  assert.deepEqual(request.edits, [
    { type: 'move', layerId: 'caption-a', x: 2, y: -84 },
    { type: 'wording', layerId: 'caption-c', text: 'CREW' },
  ])
  assert.equal(
    request.edits.some((edit) => edit.type === 'wording' && edit.layerId === 'caption-a'),
    false,
    'former target wording must not be emitted as a non-target wording edit',
  )
  assert.equal(
    request.edits.some((edit) => edit.type === 'wording' && edit.layerId === 'caption-b'),
    false,
    'fresh target wording is top-level name only',
  )

  const parsed = parseShopperSubmissionRequest(JSON.parse(JSON.stringify(request)))
  assert.deepEqual(parsed, request)
  const revision = pinnedRevisionData(fresh)
  const prepared = prepareShopperSubmission({ request: parsed, revision })
  assert.equal(prepared.fit.valid, true, JSON.stringify(prepared.fit.blockers))
  assert.deepEqual(prepared.fit.blockers, [])
  assert.equal(prepared.targetLayerId, 'caption-b')
  assert.equal(prepared.name, 'ALPHA 56')
  const preparedLayer = (id: string) => {
    const layer = prepared.content.preset.startingLayers.find((entry) => entry.layer.id === id)?.layer
    assert.ok(layer && layer.type === 'text')
    return layer
  }
  const contentA = preparedLayer('caption-a')
  const contentB = preparedLayer('caption-b')
  const contentC = preparedLayer('caption-c')
  assert.equal(contentA.text, 'FRESH')
  assert.equal(contentA.x, 2)
  assert.equal(contentA.y, -84)
  assert.equal(contentB.text, 'ALPHA 56')
  assert.equal(contentC.text, 'CREW')
})

test('locked former target keeps fresh wording and drops its transform, applying the raw name to the fresh target', () => {
  const { baseline, snapshot } = priorSnapshot()
  const locked = restoreShopperSession(freshVariant({ aLocked: true }), baseline, snapshot, 'caption-b')
  assert.equal(locked.rejected, 1, 'locked former-target move is the only rejection')
  assert.equal(locked.name, 'ALPHA 56')
  assert.equal(locked.session.nameInput, 'ALPHA 56')
  const a = textOf(locked.session, 'caption-a')
  assert.equal(a.text, 'FRESH')
  assert.equal(a.x, 4, 'rejected former-target move drops back to fresh X')
  assert.equal(a.y, -86, 'rejected former-target move drops back to fresh Y')
  assert.equal(textOf(locked.session, 'caption-b').text, 'ALPHA 56')
  assert.equal(textOf(locked.session, 'caption-c').text, 'CREW')

  // Without a shopper transform on the locked former target, its skipped
  // wording replay is not a rejection either.
  const wordingOnly = priorSnapshot({ moveA: false })
  const lockedWordingOnly = restoreShopperSession(
    freshVariant({ aLocked: true }),
    wordingOnly.baseline,
    wordingOnly.snapshot,
    'caption-b',
  )
  assert.equal(lockedWordingOnly.rejected, 0)
  const lockedA = textOf(lockedWordingOnly.session, 'caption-a')
  assert.equal(lockedA.text, 'FRESH')
  assert.equal(lockedA.x, 4)
  assert.equal(lockedA.y, -86)
  assert.equal(textOf(lockedWordingOnly.session, 'caption-b').text, 'ALPHA 56')
  assert.equal(textOf(lockedWordingOnly.session, 'caption-c').text, 'CREW')
})

test('removed former target keeps raw name on fresh target, restores non-target wording and drops missing-layer transforms', () => {
  const { baseline, snapshot } = priorSnapshot()
  const restored = restoreShopperSession(freshVariant({ aPresent: false }), baseline, snapshot, 'caption-b')
  assert.equal(restored.rejected, 1, 'only the missing former-target move is rejected')
  assert.equal(restored.name, 'ALPHA 56')
  assert.equal(restored.session.nameInput, 'ALPHA 56')
  assert.equal(
    restored.session.preset.startingLayers.some((entry) => entry.layer.id === 'caption-a'),
    false,
  )
  const b = textOf(restored.session, 'caption-b')
  assert.equal(b.text, 'ALPHA 56')
  assert.equal(b.x, 0)
  assert.equal(textOf(restored.session, 'caption-c').text, 'CREW')

  // When the removed target was not transformed, its skipped wording replay
  // causes no rejection; raw name still reaches B and C wording still replays.
  const wordingOnly = priorSnapshot({ moveA: false })
  const noMove = restoreShopperSession(
    freshVariant({ aPresent: false }),
    wordingOnly.baseline,
    wordingOnly.snapshot,
    'caption-b',
  )
  assert.equal(noMove.rejected, 0)
  assert.equal(textOf(noMove.session, 'caption-b').text, 'ALPHA 56')
  assert.equal(textOf(noMove.session, 'caption-c').text, 'CREW')
})

test('same prior and fresh target applies the raw name once and avoids duplicate target wording', () => {
  const priorBaseline = draftVariant(layeredDraft(), 'satin')
  let session = createShopperSession(priorBaseline)
  const moved = applyShopperEdit(session, {
    type: 'move',
    layerId: 'caption',
    x: 2,
    y: -84,
  })
  assert.notEqual(moved, session)
  session = moved
  const named = applyShopperEdit(
    session,
    { type: 'wording', layerId: 'caption', text: 'ALPINE 56' },
    { nameInput: 'ALPINE 56' },
  )
  assert.notEqual(named, session)
  session = named
  const snapshot = createShopperSubmissionSnapshot(session, {
    nameLayerId: 'caption',
    name: 'ALPINE 56',
  })
  assert.equal(snapshot.targetLayerId, 'caption')

  const fresh = draftVariant(
    layeredDraft({
      startingLayers: [
        starting(
          captionLayer('caption', {
            text: 'FRESH',
            x: 12,
            y: -90,
            font: 'Oswald',
            size: 12,
          }),
          permissions({ move: true, rotate: true, resize: true, bend: true }),
          captionRules(18, ['Inter', 'Oswald', 'Roboto Slab'], true),
        ),
      ],
    }),
    'satin',
  )
  const restored = restoreShopperSession(fresh, priorBaseline, snapshot, 'caption')
  assert.equal(restored.rejected, 0)
  assert.equal(restored.name, 'ALPINE 56')
  assert.equal(restored.session.nameInput, 'ALPINE 56')
  const caption = textOf(restored.session, 'caption')
  assert.equal(caption.text, 'ALPINE 56', 'raw name applied once, not duplicated')
  assert.equal(caption.x, 2)
  assert.equal(caption.y, -84)
  assert.equal(caption.font, 'Oswald', 'untouched font keeps fresh default')

  const newSnapshot = createShopperSubmissionSnapshot(restored.session, {
    nameLayerId: 'caption',
    name: restored.name,
  })
  const request = buildShopperSubmissionRequest(fresh, newSnapshot, ids)
  assert.equal(request.targetLayerId, 'caption')
  assert.equal(request.name, 'ALPINE 56')
  assert.deepEqual(request.edits, [{ type: 'move', layerId: 'caption', x: 2, y: -84 }])
  assert.equal(
    request.edits.some((edit) => edit.type === 'wording' && edit.layerId === 'caption'),
    false,
  )
})
