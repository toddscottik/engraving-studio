import type { MerchantVariant } from '../merchant/variant.ts'
import type { ShopperSubmissionSnapshot } from './submission.ts'
import type { ShopperEdit } from './rules.ts'

// Strict subset of the browser snapshot that the service accepts. The service
// rebuilds the design from the pinned revision plus these edits; it never
// accepts client presets, faces, fit results, hashes or validity claims.
export type ShopperServiceSubmissionRequest = {
  sessionId: string
  revisionId: string
  targetLayerId: string
  name: string
  finishId: string
  edits: ShopperEdit[]
}

// The same edit vocabulary is used by the shared shopper rules and the
// service's strict submission schema. Finish and the target caption's wording
// are sent as top-level fields because the service applies them last.
export type ShopperServiceEdits = Exclude<ShopperEdit, { type: 'finish' }>[]

const sameValue = (left: unknown, right: unknown) => left === right

// Diff a shopper's edited preset against the pinned baseline. Emit only
// permitted shopper edits in a deterministic order: for each starting layer in
// baseline order, transforms first, then font, then non-target wording.
export function buildShopperEdits(
  baseline: MerchantVariant,
  snapshot: ShopperSubmissionSnapshot,
): ShopperServiceEdits {
  const editedLayers = new Map(
    snapshot.preset.startingLayers.map((entry) => [entry.layer.id, entry.layer] as const),
  )
  const targetLayerId = snapshot.targetLayerId
  const edits: ShopperServiceEdits = []

  for (const entry of baseline.preset.startingLayers) {
    const before = entry.layer
    const after = editedLayers.get(before.id)
    if (!after) continue

    if (!sameValue(before.x, after.x) || !sameValue(before.y, after.y)) {
      edits.push({ type: 'move', layerId: before.id, x: after.x, y: after.y })
    }
    if (!sameValue(before.rotation, after.rotation)) {
      edits.push({ type: 'rotate', layerId: before.id, rotation: after.rotation })
    }
    if (before.type === 'text' && after.type === 'text') {
      if (!sameValue(before.size, after.size)) {
        edits.push({ type: 'resize', layerId: before.id, size: after.size })
      }
      if (
        !sameValue(before.curved, after.curved) ||
        !sameValue(before.direction, after.direction) ||
        !sameValue(before.radius, after.radius)
      ) {
        edits.push({
          type: 'bend',
          layerId: before.id,
          curved: after.curved,
          direction: after.direction,
          radius: after.radius,
        })
      }
      // A shopper font edit always selects a bundled family name. Stored
      // custom-font outlines cannot be changed by a shopper edit.
      if (typeof after.font === 'string' && (typeof before.font !== 'string' || before.font !== after.font)) {
        edits.push({ type: 'font', layerId: before.id, font: after.font })
      }
      if (before.id !== targetLayerId && before.text !== after.text) {
        edits.push({ type: 'wording', layerId: before.id, text: after.text })
      }
    } else if (before.type !== 'text' && after.type !== 'text') {
      if (!sameValue(before.scale, after.scale)) {
        edits.push({ type: 'resize', layerId: before.id, scale: after.scale })
      }
    }
  }

  return edits
}

// Build the exact strict POST body for
// /shops/:shopId/variants/:variantId/shopper-sessions/:sessionId/submissions.
// Top-level name and finishId are always copied exactly from the snapshot; no
// other snapshot metadata is included.
export function buildShopperSubmissionRequest(
  baseline: MerchantVariant,
  snapshot: ShopperSubmissionSnapshot,
  ids: { sessionId: string; revisionId: string },
): ShopperServiceSubmissionRequest {
  return {
    sessionId: ids.sessionId,
    revisionId: ids.revisionId,
    targetLayerId: snapshot.targetLayerId,
    name: snapshot.name,
    finishId: snapshot.finishId,
    edits: buildShopperEdits(baseline, snapshot),
  }
}
