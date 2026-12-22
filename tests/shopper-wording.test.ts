import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Caption } from '../src/geometry/geometry.ts'
import {
  merchantDraftSchema,
  type CaptionRules,
  type LayerPermissions,
  type MerchantDraft,
  type StartingLayer,
} from '../src/merchant/draft.ts'
import { createVariantCopy, type MerchantVariant } from '../src/merchant/variant.ts'
import {
  applyShopperEdit,
  canRedoShopper,
  canUndoShopper,
  createShopperSession,
  redoShopper,
  undoShopper,
} from '../src/shopper/session.ts'

type ShopperSession = ReturnType<typeof createShopperSession>
type ShopperEdit = Parameters<typeof applyShopperEdit>[1]

const apply = (session: ShopperSession, value: unknown) => applyShopperEdit(session, value as ShopperEdit)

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

const rules = (overrides: Partial<CaptionRules> = {}): CaptionRules => ({
  required: false,
  maxLength: 32,
  fonts: ['Inter'],
  ...overrides,
})

function caption(id: string, overrides: Partial<Caption> = {}): Caption {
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
    curved: false,
    direction: 'up',
    radius: 85,
    ...overrides,
  }
}

function starting(layer: Caption, captionRules: CaptionRules): StartingLayer {
  return { layer, permissions: flags(), caption: captionRules }
}

function variantOf(startingLayers: StartingLayer[]): MerchantVariant {
  const draft: MerchantDraft = {
    kind: 'merchant-draft',
    version: 1,
    units: 'mm',
    variant: { id: 'wording-test', name: 'Wording test' },
    face: { id: 'front', name: 'Front face' },
    surface: {
      photo: structuredClone(photo),
      reference: {
        pixels: [
          { x: 700, y: 800 },
          { x: 900, y: 800 },
        ],
        mm: 110,
      },
      exclusions: [],
      clearance: 0,
    },
    sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
    markingField: { x: 0, y: 0, width: 200, height: 200, mode: 'fixed' },
    startingLayers,
    fixedArt: [],
    finishes: [],
    provenance: {},
  }
  const variant = createVariantCopy(draft)
  assert.equal(merchantDraftSchema.safeParse(variant.preset).success, true)
  return variant
}

function textOf(session: ShopperSession, id: string): Caption {
  const entry = session.preset.startingLayers.find((row) => row.layer.id === id)
  assert.ok(entry, `missing starting layer ${id}`)
  if (entry.layer.type !== 'text') throw new Error(`expected caption ${id}`)
  return entry.layer
}

test('required caption wording rejects blank and whitespace-only edits while optional captions allow them', () => {
  const variant = variantOf([
    starting(caption('required', { text: 'ABC' }), rules({ required: true })),
    starting(caption('optional', { text: 'XYZ' }), rules({ required: false })),
  ])
  const session = createShopperSession(variant)
  for (const blank of ['', ' ', '   ', '\t\n ']) {
    const next = apply(session, { type: 'wording', layerId: 'required', text: blank })
    assert.equal(next, session, `expected required wording ${JSON.stringify(blank)} to be denied`)
    assert.equal(canUndoShopper(session), false)
    assert.equal(canRedoShopper(session), false)
    assert.equal(textOf(session, 'required').text, 'ABC')
  }

  const corrected = apply(session, { type: 'wording', layerId: 'required', text: 'READY' })
  assert.notEqual(corrected, session)
  assert.equal(textOf(corrected, 'required').text, 'READY')
  const undone = undoShopper(corrected)
  assert.equal(textOf(undone, 'required').text, 'ABC')
  const redone = redoShopper(undone)
  assert.equal(textOf(redone, 'required').text, 'READY')

  const optional = createShopperSession(variant)
  const cleared = apply(optional, { type: 'wording', layerId: 'optional', text: '' })
  assert.notEqual(cleared, optional)
  assert.equal(textOf(cleared, 'optional').text, '')
  const spaced = apply(cleared, { type: 'wording', layerId: 'optional', text: '   ' })
  assert.notEqual(spaced, cleared)
  assert.equal(textOf(spaced, 'optional').text, '   ')
  assert.equal(textOf(undoShopper(undoShopper(spaced)), 'optional').text, 'XYZ')
})

test('a required caption that starts blank accepts a nonblank correction after whitespace is rejected', () => {
  const variant = variantOf([starting(caption('required', { text: '' }), rules({ required: true }))])
  const session = createShopperSession(variant)
  const blankAttempt = apply(session, { type: 'wording', layerId: 'required', text: '   ' })
  assert.equal(blankAttempt, session, 'whitespace-only wording must stay invalid')
  assert.equal(textOf(session, 'required').text, '')
  assert.equal(canUndoShopper(session), false)

  const corrected = apply(session, { type: 'wording', layerId: 'required', text: 'RIDGE' })
  assert.notEqual(corrected, session)
  assert.equal(textOf(corrected, 'required').text, 'RIDGE')
  assert.equal(canUndoShopper(corrected), true)
})

test('wording is denied for an unoffered current bundled font until an offered font is selected', () => {
  const restricted = variantOf([
    starting(caption('caption', { text: 'ABC', font: 'Inter' }), rules({ fonts: ['Oswald'] })),
  ])
  const session = createShopperSession(restricted)
  const unchanged = apply(session, { type: 'wording', layerId: 'caption', text: 'XYZ' })
  assert.equal(unchanged, session, 'wording must be denied while Inter is not offered')
  assert.equal(textOf(session, 'caption').text, 'ABC')
  assert.equal(textOf(session, 'caption').font, 'Inter')
  assert.equal(canUndoShopper(session), false)
  assert.equal(canRedoShopper(session), false)

  const changedFont = apply(session, { type: 'font', layerId: 'caption', font: 'Oswald' })
  assert.notEqual(changedFont, session)
  assert.equal(textOf(changedFont, 'caption').font, 'Oswald')
  const changedText = apply(changedFont, { type: 'wording', layerId: 'caption', text: 'XYZ' })
  assert.notEqual(changedText, changedFont)
  assert.equal(textOf(changedText, 'caption').text, 'XYZ')
  const restored = undoShopper(undoShopper(changedText))
  assert.equal(textOf(restored, 'caption').text, 'ABC')
  assert.equal(textOf(restored, 'caption').font, 'Inter')

  const offered = variantOf([
    starting(caption('caption', { text: 'ABC', font: 'Inter' }), rules({ fonts: ['Inter', 'Oswald'] })),
  ])
  const offeredSession = createShopperSession(offered)
  const offeredText = apply(offeredSession, { type: 'wording', layerId: 'caption', text: 'XYZ' })
  assert.notEqual(offeredText, offeredSession)
  assert.equal(textOf(offeredText, 'caption').text, 'XYZ')

  const unrestricted = variantOf([
    starting(caption('caption', { text: 'ABC', font: 'Inter' }), rules({ fonts: [] })),
  ])
  const unrestrictedSession = createShopperSession(unrestricted)
  const unrestrictedText = apply(unrestrictedSession, {
    type: 'wording',
    layerId: 'caption',
    text: 'XYZ',
  })
  assert.notEqual(unrestrictedText, unrestrictedSession)
})
