import { checkField } from '../src/editor/machine/machine.ts'
import { type Layer, type Measured } from '../src/geometry/geometry.ts'
import { frame } from '../src/geometry/surface.ts'
import { draftLayers, type MerchantDraft } from '../src/merchant/draft.ts'
import type { ShopperEditRejectionReason } from '../src/shopper/rules.ts'
import {
  validateShopperSubmission,
  type ShopperAffectedLetter,
  type ShopperBlocker,
} from '../src/shopper/fit.ts'
import type { ShopperSubmissionPlacement } from '../src/shopper/submission.ts'

export type SubmissionEditBlocker = {
  code: 'edit-rejected'
  editIndex: number
  editType: string
  reason: ShopperEditRejectionReason
  message: string
  layerId?: string
}

export type SubmissionBlocker = ShopperBlocker | SubmissionEditBlocker

export type SubmissionBounds = {
  x: number
  y: number
  width: number
  height: number
}

export type SubmissionPreviewLayer = {
  layerId: string
  type: Layer['type']
  paths: string[]
  bounds: SubmissionBounds | null
  baseline: { length: number; descent: number } | null
  valid: boolean
  error: string
}

export type SubmissionPreview = {
  targetLayerId: string
  name: string
  placement: ShopperSubmissionPlacement
  layers: SubmissionPreviewLayer[]
}

export type SubmissionMachineFit = {
  status: 'unknown' | 'inside' | 'outside'
  advisory: true
  reviewRequired: boolean
}

export type SubmissionFitLayer = {
  layerId: string
  type: Layer['type']
  valid: boolean
  error: string
  outsideCount: number
  bounds: SubmissionBounds | null
}

export type SubmissionFit = {
  valid: boolean
  blockers: SubmissionBlocker[]
  affectedLetters: ShopperAffectedLetter[]
  layers: SubmissionFitLayer[]
  machine: SubmissionMachineFit
}

export function boundsFrom(value: Measured['bounds']): SubmissionBounds | null {
  if (!value) return null
  return { x: value.x, y: value.y, width: value.width, height: value.height }
}

// Advisory marking-field reach shared by submission creation and workshop
// reproduction so stored and recomputed machine fit cannot drift.
export function machineFit(preset: MerchantDraft, measured: Measured[]): SubmissionMachineFit {
  const field = preset.markingField
  if (!field) return { status: 'unknown', advisory: true, reviewRequired: false }
  let scaled: boolean
  try {
    scaled = frame(preset.surface).scaled
  } catch {
    scaled = false
  }
  if (!scaled || measured.length !== draftLayers(preset).length) {
    return { status: 'unknown', advisory: true, reviewRequired: false }
  }
  const { fit } = checkField(field, measured, scaled)
  if (fit === 'outside') return { status: 'outside', advisory: true, reviewRequired: true }
  if (fit === 'inside') return { status: 'inside', advisory: true, reviewRequired: false }
  return { status: 'unknown', advisory: true, reviewRequired: false }
}

export function buildFit(
  preset: MerchantDraft,
  validation: ReturnType<typeof validateShopperSubmission>,
  blockers: SubmissionBlocker[],
): SubmissionFit {
  return {
    valid: validation.valid && blockers.length === 0,
    blockers,
    affectedLetters: validation.affectedLetters,
    layers: validation.measured.map((row) => ({
      layerId: row.layer.id,
      type: row.layer.type,
      valid: row.valid,
      error: row.error,
      outsideCount: row.outside.length,
      bounds: boundsFrom(row.bounds),
    })),
    machine: machineFit(preset, validation.measured),
  }
}

export function buildSubmissionPreview(input: {
  targetLayerId: string
  name: string
  placement: ShopperSubmissionPlacement
  validation: Pick<ReturnType<typeof validateShopperSubmission>, 'measured'>
}): SubmissionPreview {
  return {
    targetLayerId: input.targetLayerId,
    name: input.name,
    placement: input.placement,
    layers: input.validation.measured.map((row) => ({
      layerId: row.layer.id,
      type: row.layer.type,
      paths: row.paths,
      bounds: boundsFrom(row.bounds),
      baseline: row.baseline ? { length: row.baseline.length, descent: row.baseline.descent } : null,
      valid: row.valid,
      error: row.error,
    })),
  }
}
