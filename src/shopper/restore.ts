import type { Layer } from '../geometry/geometry.ts'
import type { MerchantVariant } from '../merchant/variant.ts'
import { evaluateShopperEditDetailed, type ShopperEdit } from './rules.ts'
import {
  applyShopperEdit,
  createShopperSession,
  setShopperNameInput,
  type ShopperSession,
} from './session.ts'
import type { ShopperSubmissionSnapshot } from './submission.ts'

export type RestoredShopper = {
  session: ShopperSession
  name: string
  // Number of replayed choices the new preset's shared rules actually reject.
  // Edits that are already equal to the fresh baseline are unchanged, not
  // rejected. Raw invalid/blank target wording is kept for editable validation.
  rejected: number
}

export type ShopperRestoreInput = {
  // The pinned baseline the shopper was editing before the revision changed.
  readonly baseline: MerchantVariant
  readonly snapshot: ShopperSubmissionSnapshot
}

// Re-apply a previously entered shopper design to a fresh session pinned to a
// new revision, using the same shared rules as live editing. Only the
// components the shopper actually changed relative to the prior pinned
// baseline are replayed; untouched components keep the new revision's defaults.
// Choices the new rules reject are dropped and the raw name is always kept for
// editable validation.
export function restoreShopperSession(
  newVariant: MerchantVariant,
  priorBaseline: MerchantVariant,
  priorSnapshot: ShopperSubmissionSnapshot,
  targetLayerId: string,
): RestoredShopper {
  let session = createShopperSession(newVariant)
  let rejected = 0

  function currentLayer(layerId: string, fallback: Layer): Layer {
    return session.preset.startingLayers.find((entry) => entry.layer.id === layerId)?.layer ?? fallback
  }

  function replay(edit: ShopperEdit): boolean {
    const evaluation = evaluateShopperEditDetailed(
      { preset: session.preset, finishId: session.finishId },
      edit,
    )
    if (evaluation.status === 'rejected') {
      rejected += 1
      return false
    }
    if (evaluation.status === 'unchanged') return false
    const next = applyShopperEdit(session, edit)
    if (next === session) return false
    session = next
    return true
  }

  const priorTargetLayerId = priorSnapshot.targetLayerId
  for (const entry of priorBaseline.preset.startingLayers) {
    const before = entry.layer
    const after = priorSnapshot.preset.startingLayers.find((row) => row.layer.id === before.id)?.layer
    if (!after) continue

    const movedX = before.x !== after.x
    const movedY = before.y !== after.y
    if (movedX || movedY) {
      // Grouped service edits carry every component, but only the components
      // the shopper changed are restored; unchanged axes keep fresh defaults.
      const current = currentLayer(before.id, after)
      replay({
        type: 'move',
        layerId: before.id,
        x: movedX ? after.x : current.x,
        y: movedY ? after.y : current.y,
      })
    }
    if (before.rotation !== after.rotation) {
      replay({ type: 'rotate', layerId: before.id, rotation: after.rotation })
    }
    if (before.type === 'text' && after.type === 'text') {
      if (before.size !== after.size) {
        replay({ type: 'resize', layerId: before.id, size: after.size })
      }
      const curvedChanged = before.curved !== after.curved
      const directionChanged = before.direction !== after.direction
      const radiusChanged = before.radius !== after.radius
      if (curvedChanged || directionChanged || radiusChanged) {
        const current = currentLayer(before.id, after)
        const currentText = current.type === 'text' ? current : after
        replay({
          type: 'bend',
          layerId: before.id,
          curved: curvedChanged ? after.curved : currentText.curved,
          direction: directionChanged ? after.direction : currentText.direction,
          radius: radiusChanged ? after.radius : currentText.radius,
        })
      }
      // A shopper font edit always selects a bundled family name. Stored
      // custom-font outlines cannot be changed by a shopper edit.
      if (typeof after.font === 'string' && (typeof before.font !== 'string' || before.font !== after.font)) {
        replay({ type: 'font', layerId: before.id, font: after.font })
      }
      // The target caption wording is sent as the top-level raw name below.
      // Neither the prior guided target nor the fresh guided target is replayed
      // as an independent non-target wording edit: the raw name applies once to
      // the fresh target, and a former target keeps the fresh merchant wording.
      if (before.id !== targetLayerId && before.id !== priorTargetLayerId && before.text !== after.text) {
        replay({ type: 'wording', layerId: before.id, text: after.text })
      }
    } else if (before.type !== 'text' && after.type !== 'text') {
      if (before.scale !== after.scale) {
        replay({ type: 'resize', layerId: before.id, scale: after.scale })
      }
    }
  }

  // Only replay a finish the shopper actually chose; an untouched finish keeps
  // the new revision's default even when that default changed.
  if (priorSnapshot.finishId !== priorBaseline.finishId) {
    replay({ type: 'finish', finishId: priorSnapshot.finishId })
  }

  const name = priorSnapshot.name
  const wordingEdit: ShopperEdit = { type: 'wording', layerId: targetLayerId, text: name }
  const wordingEvaluation = evaluateShopperEditDetailed(
    { preset: session.preset, finishId: session.finishId },
    wordingEdit,
  )
  if (wordingEvaluation.status === 'changed') {
    session = applyShopperEdit(session, wordingEdit, { nameInput: name })
  } else if (wordingEvaluation.status === 'unchanged') {
    // Typing the current spelling exactly is valid but does not change the
    // preset; record the explicit input as its own provenance, matching the
    // guided name editor.
    session = setShopperNameInput(session, name)
  } else {
    rejected += 1
  }

  return { session, name, rejected }
}
