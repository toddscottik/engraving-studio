import { type FontName, type Layer, type Measured } from '../src/geometry/geometry.ts'
import { fontNames } from '../src/geometry/geometry.ts'
import type { Surface } from '../src/geometry/surface.ts'
import type { StartingLayer } from '../src/merchant/draft.ts'
import type { MerchantVariant } from '../src/merchant/variant.ts'
import { parseMerchantVariant } from '../src/project/variant.ts'
import {
  shopperBlockerCodes,
  validateShopperSubmission,
  type ShopperAffectedLetter,
  type ShopperBlockerCode,
} from '../src/shopper/fit.ts'
import { shopperOfferedFonts } from '../src/shopper/rules.ts'
import { createShopperSession } from '../src/shopper/session.ts'
import {
  createShopperSubmissionSnapshot,
  type ShopperSubmissionFinish,
  type ShopperSubmissionPlacement,
} from '../src/shopper/submission.ts'
import { findInvalidPersistedText, isWellFormedPersistedText } from './identifiers.ts'
import { resolvePinnedRevisionFonts, type PinnedRevisionAsset } from './pinnedFonts.ts'
import {
  assetsDigest,
  canonicalJson,
  contentDigest,
  sha256Hex,
  usedBundledFontFamilies,
  variantContent,
} from './publication.ts'
import {
  buildFit,
  buildSubmissionPreview,
  type SubmissionBlocker,
  type SubmissionBounds,
  type SubmissionEditBlocker,
  type SubmissionFit,
  type SubmissionFitLayer,
  type SubmissionPreview,
  type SubmissionPreviewLayer,
  type SubmissionMachineFit,
} from './submissionProjection.ts'

// DB-free reproduction evaluator with allowlisted issue codes;
// server/workshop.ts performs only scoped SELECTs and delegates here.
export const reproductionIssueCodes = [
  'submission_missing',
  'submission_invalid',
  'revision_missing',
  'revision_invalid',
  'archived_asset_missing',
  'archived_asset_mismatch',
  'pinned_font_invalid',
  'preset_mismatch',
  'geometry_mismatch',
  'item_fit_invalid',
] as const
export type ReproductionIssueCode = (typeof reproductionIssueCodes)[number]

export type WorkshopLineBinding = {
  orderLineId: string
  submissionId: string
  variantId: string
  sessionId: string
  revisionId: string
}

export type WorkshopStoredSubmission = {
  submissionId: string
  shopId: string
  variantId: string
  sessionId: string
  revisionId: string
  targetLayerId: string
  name: string
  finishId: string
  finish: unknown
  content: unknown
  contentSha256: string
  preview: unknown
  fit: unknown
  createdAt: string | null
}

export type WorkshopArchivedAsset = {
  name: string
  sha256: string
  mediaType: string
  // null when the content-addressed assets row is missing.
  bytes: Uint8Array | null
  byteLength: number | null
}

export type WorkshopArchivedRevision = {
  revisionId: string
  shopId: string
  variantId: string
  content: unknown
  contentSha256: string
  assetsSha256: string
  manifest: unknown
  mediaTypes: unknown
  publishedBy: string
  publishedAt: string
  assets: readonly WorkshopArchivedAsset[]
}

export type WorkshopRevisionMetadata = {
  revisionId: string
  publishedBy: string
  publishedAt: string
  contentSha256: string
  assetsSha256: string
}

export type WorkshopIdentity = {
  id: string
  name: string
}

export type WorkshopItemFit = {
  valid: boolean
  blockers: SubmissionBlocker[]
  affectedLetters: ShopperAffectedLetter[]
  layers: SubmissionFitLayer[]
}

export type WorkshopOrderLine = {
  orderLineId: string
  submissionId: string
  sessionId: string
  variantId: string
  revisionId: string
  name: string | null
  finishId: string | null
  finish: ShopperSubmissionFinish | null
  targetLayerId: string | null
  submissionCreatedAt: string | null
  variant: WorkshopIdentity | null
  face: WorkshopIdentity | null
  revision: WorkshopRevisionMetadata | null
  preview: SubmissionPreview | null
  itemFit: WorkshopItemFit | null
  machineFit: SubmissionMachineFit | null
  reproducible: boolean
  reproductionIssues: ReproductionIssueCode[]
  productionOutputAllowed: boolean
}

export type WorkshopOrder = {
  shopId: string
  orderId: string
  confirmedBy: string
  confirmedAt: string
  status: 'ready' | 'hold_review'
  productionOutputAllowed: boolean
  machineReviewRequired: boolean
  lines: WorkshopOrderLine[]
}

export type WorkshopLineEvaluationInput = {
  shopId?: string
  binding: WorkshopLineBinding
  submission: WorkshopStoredSubmission | null
  revision: WorkshopArchivedRevision | null
}

// The verified final submission content, recomputed geometry and immutable
// surface returned only for a reproducible line. Export generators consume
// this instead of trusting client data or reading a current pointer.
export type WorkshopVerifiedLine = {
  preset: MerchantVariant
  measured: Measured[]
  surface: Surface
}

export type WorkshopLineExportEvaluation = {
  line: WorkshopOrderLine
  verified: WorkshopVerifiedLine | null
}

export type WorkshopOrderEvaluationInput = {
  shopId: string
  orderId: string
  confirmedBy: string
  confirmedAt: string
  lines: readonly WorkshopLineEvaluationInput[]
}

type Validated<T> = { ok: true; value: T } | { ok: false }

const invalid: Validated<never> = { ok: false }
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const lowerHexDigestPattern = /^[0-9a-f]{64}$/
const layerTypes = ['text', 'drawing', 'svg'] as const
const editRejectionReasons = [
  'permission',
  'fixed-art',
  'unknown-layer',
  'unsupported-layer',
  'invalid-value',
  'font',
  'finish',
  'wording',
  'malformed',
] as const

function ok<T>(value: T): Validated<T> {
  return { ok: true, value }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

function contentDigestMatches(value: unknown, expected: unknown): boolean {
  if (typeof expected !== 'string') return false
  try {
    return contentDigest(value) === expected
  } catch {
    return false
  }
}

function manifestDigestMatches(manifest: unknown, expected: unknown): boolean {
  if (typeof expected !== 'string') return false
  try {
    return assetsDigest(manifest as Record<string, string>) === expected
  } catch {
    return false
  }
}

function hasExactKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(record)
  return own.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(record, key))
}

function hasRequiredAndOptionalKeys(
  record: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
): boolean {
  const own = Object.keys(record)
  const allowed = new Set([...required, ...optional])
  return (
    required.every((key) => Object.prototype.hasOwnProperty.call(record, key)) &&
    own.every((key) => allowed.has(key))
  )
}

function validateBounds(value: unknown): Validated<SubmissionBounds> {
  if (!isRecord(value) || !hasExactKeys(value, ['x', 'y', 'width', 'height'])) return invalid
  const { x, y, width, height } = value
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(width) || !isFiniteNumber(height)) {
    return invalid
  }
  if (width < 0 || height < 0) return invalid
  return ok({ x, y, width, height })
}

function validateNullableBounds(value: unknown): Validated<SubmissionBounds | null> {
  if (value === null) return ok(null)
  return validateBounds(value)
}

function validatePlacement(value: unknown): Validated<ShopperSubmissionPlacement> {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      'layerId',
      'x',
      'y',
      'rotation',
      'size',
      'curved',
      'direction',
      'radius',
      'spacing',
    ])
  ) {
    return invalid
  }
  const { layerId, x, y, rotation, size, curved, direction, radius, spacing } = value
  if (
    typeof layerId !== 'string' ||
    layerId.length === 0 ||
    !isFiniteNumber(x) ||
    !isFiniteNumber(y) ||
    !isFiniteNumber(rotation) ||
    !isFiniteNumber(size) ||
    typeof curved !== 'boolean' ||
    (direction !== 'up' && direction !== 'down') ||
    !isFiniteNumber(radius) ||
    !isFiniteNumber(spacing)
  ) {
    return invalid
  }
  return ok({
    layerId,
    x,
    y,
    rotation,
    size,
    curved,
    direction,
    radius,
    spacing,
  })
}

function validatePreviewLayer(value: unknown): Validated<SubmissionPreviewLayer> {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['layerId', 'type', 'paths', 'bounds', 'baseline', 'valid', 'error'])
  ) {
    return invalid
  }
  const { layerId, type, paths, bounds, baseline, valid, error } = value
  if (
    typeof layerId !== 'string' ||
    layerId.length === 0 ||
    !layerTypes.includes(type as Layer['type']) ||
    !Array.isArray(paths) ||
    !paths.every((path) => typeof path === 'string') ||
    typeof valid !== 'boolean' ||
    typeof error !== 'string'
  ) {
    return invalid
  }
  const checkedBounds = validateNullableBounds(bounds)
  if (!checkedBounds.ok) return invalid
  let checkedBaseline: { length: number; descent: number } | null
  if (baseline === null) {
    checkedBaseline = null
  } else if (
    isRecord(baseline) &&
    hasExactKeys(baseline, ['length', 'descent']) &&
    isFiniteNumber(baseline.length) &&
    isFiniteNumber(baseline.descent)
  ) {
    checkedBaseline = { length: baseline.length, descent: baseline.descent }
  } else {
    return invalid
  }
  return ok({
    layerId,
    type: type as Layer['type'],
    paths: [...paths],
    bounds: checkedBounds.value,
    baseline: checkedBaseline,
    valid,
    error,
  })
}

function validatePreview(value: unknown): Validated<SubmissionPreview> {
  if (!isRecord(value) || !hasExactKeys(value, ['targetLayerId', 'name', 'placement', 'layers'])) {
    return invalid
  }
  const { targetLayerId, name, placement, layers } = value
  if (
    typeof targetLayerId !== 'string' ||
    targetLayerId.length === 0 ||
    typeof name !== 'string' ||
    !Array.isArray(layers) ||
    layers.length > 1000
  ) {
    return invalid
  }
  const checkedPlacement = validatePlacement(placement)
  if (!checkedPlacement.ok) return invalid
  const checkedLayers: SubmissionPreviewLayer[] = []
  for (const layer of layers) {
    const checked = validatePreviewLayer(layer)
    if (!checked.ok) return invalid
    checkedLayers.push(checked.value)
  }
  return ok({
    targetLayerId,
    name,
    placement: checkedPlacement.value,
    layers: checkedLayers,
  })
}

function validateFitBlocker(value: unknown): Validated<SubmissionBlocker> {
  if (!isRecord(value) || typeof value.code !== 'string') return invalid
  if (value.code === 'edit-rejected') {
    if (
      !hasRequiredAndOptionalKeys(
        value,
        ['code', 'editIndex', 'editType', 'reason', 'message'],
        ['layerId'],
      ) ||
      !Number.isInteger(value.editIndex) ||
      (value.editIndex as number) < 0 ||
      typeof value.editType !== 'string' ||
      typeof value.reason !== 'string' ||
      !editRejectionReasons.includes(value.reason as (typeof editRejectionReasons)[number]) ||
      typeof value.message !== 'string' ||
      (value.layerId !== undefined && typeof value.layerId !== 'string')
    ) {
      return invalid
    }
    const blocker: SubmissionEditBlocker = {
      code: 'edit-rejected',
      editIndex: value.editIndex as number,
      editType: value.editType,
      reason: value.reason as SubmissionEditBlocker['reason'],
      message: value.message,
      ...(value.layerId === undefined ? {} : { layerId: value.layerId }),
    }
    return ok(blocker)
  }
  if (!(shopperBlockerCodes as readonly string[]).includes(value.code)) return invalid
  const layerId = value.layerId
  if (layerId === undefined) {
    if (!hasExactKeys(value, ['code'])) return invalid
    return ok({ code: value.code as ShopperBlockerCode })
  }
  if (typeof layerId !== 'string' || !hasExactKeys(value, ['code', 'layerId'])) return invalid
  return ok({ code: value.code as ShopperBlockerCode, layerId })
}

function validateAffectedLetter(value: unknown): Validated<ShopperAffectedLetter> {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['layerId', 'index', 'char', 'outside']) ||
    typeof value.layerId !== 'string' ||
    value.layerId.length === 0 ||
    !Number.isInteger(value.index) ||
    (value.index as number) < 0 ||
    typeof value.char !== 'string' ||
    typeof value.outside !== 'string'
  ) {
    return invalid
  }
  return ok({
    layerId: value.layerId,
    index: value.index as number,
    char: value.char,
    outside: value.outside,
  })
}

function validateFitLayer(value: unknown): Validated<SubmissionFitLayer> {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['layerId', 'type', 'valid', 'error', 'outsideCount', 'bounds'])
  ) {
    return invalid
  }
  const { layerId, type, valid, error, outsideCount, bounds } = value
  if (
    typeof layerId !== 'string' ||
    layerId.length === 0 ||
    !layerTypes.includes(type as Layer['type']) ||
    typeof valid !== 'boolean' ||
    typeof error !== 'string' ||
    !Number.isInteger(outsideCount) ||
    (outsideCount as number) < 0
  ) {
    return invalid
  }
  const checkedBounds = validateNullableBounds(bounds)
  if (!checkedBounds.ok) return invalid
  return ok({
    layerId,
    type: type as Layer['type'],
    valid,
    error,
    outsideCount: outsideCount as number,
    bounds: checkedBounds.value,
  })
}

function validateMachineFit(value: unknown): Validated<SubmissionMachineFit> {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['status', 'advisory', 'reviewRequired']) ||
    (value.status !== 'unknown' && value.status !== 'inside' && value.status !== 'outside') ||
    value.advisory !== true ||
    typeof value.reviewRequired !== 'boolean'
  ) {
    return invalid
  }
  return ok({
    status: value.status,
    advisory: true,
    reviewRequired: value.reviewRequired,
  })
}

function validateFit(value: unknown): Validated<SubmissionFit> {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['valid', 'blockers', 'affectedLetters', 'layers', 'machine'])
  ) {
    return invalid
  }
  const { valid, blockers, affectedLetters, layers, machine } = value
  if (
    typeof valid !== 'boolean' ||
    !Array.isArray(blockers) ||
    blockers.length > 1000 ||
    !Array.isArray(affectedLetters) ||
    affectedLetters.length > 10000 ||
    !Array.isArray(layers) ||
    layers.length > 1000
  ) {
    return invalid
  }
  const checkedBlockers: SubmissionBlocker[] = []
  for (const blocker of blockers) {
    const checked = validateFitBlocker(blocker)
    if (!checked.ok) return invalid
    checkedBlockers.push(checked.value)
  }
  const checkedLetters: ShopperAffectedLetter[] = []
  for (const letter of affectedLetters) {
    const checked = validateAffectedLetter(letter)
    if (!checked.ok) return invalid
    checkedLetters.push(checked.value)
  }
  const checkedLayers: SubmissionFitLayer[] = []
  for (const layer of layers) {
    const checked = validateFitLayer(layer)
    if (!checked.ok) return invalid
    checkedLayers.push(checked.value)
  }
  const checkedMachine = validateMachineFit(machine)
  if (!checkedMachine.ok) return invalid
  return ok({
    valid,
    blockers: checkedBlockers,
    affectedLetters: checkedLetters,
    layers: checkedLayers,
    machine: checkedMachine.value,
  })
}

function validateFinishSnapshot(value: unknown, finishId: string): Validated<ShopperSubmissionFinish> {
  if (!isRecord(value)) return invalid
  if (!hasRequiredAndOptionalKeys(value, ['id', 'name'], ['color'])) return invalid
  if (
    value.id !== finishId ||
    typeof value.name !== 'string' ||
    (value.color !== undefined && typeof value.color !== 'string')
  ) {
    return invalid
  }
  return ok({
    id: finishId,
    name: value.name,
    ...(value.color === undefined ? {} : { color: value.color }),
  })
}

function validateRevisionMetadata(revision: WorkshopArchivedRevision): WorkshopRevisionMetadata | undefined {
  if (
    typeof revision.revisionId !== 'string' ||
    !uuidPattern.test(revision.revisionId) ||
    typeof revision.publishedBy !== 'string' ||
    revision.publishedBy.trim() === '' ||
    !isWellFormedPersistedText(revision.publishedBy) ||
    hasControlCharacters(revision.publishedBy) ||
    typeof revision.publishedAt !== 'string' ||
    revision.publishedAt.trim() === '' ||
    Number.isNaN(Date.parse(revision.publishedAt)) ||
    typeof revision.contentSha256 !== 'string' ||
    !lowerHexDigestPattern.test(revision.contentSha256) ||
    typeof revision.assetsSha256 !== 'string' ||
    !lowerHexDigestPattern.test(revision.assetsSha256)
  ) {
    return undefined
  }
  return {
    revisionId: revision.revisionId.toLowerCase(),
    publishedBy: revision.publishedBy,
    publishedAt: revision.publishedAt,
    contentSha256: revision.contentSha256,
    assetsSha256: revision.assetsSha256,
  }
}

function stringMapFrom(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined
  const entries: [string, string][] = []
  for (const [name, entry] of Object.entries(value)) {
    if (typeof entry !== 'string') return undefined
    entries.push([name, entry])
  }
  entries.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  return Object.fromEntries(entries)
}

function sameStringMapKeys(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) => key === rightKeys[index])
}

function sameCanonical(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (left === undefined || right === undefined) return false
  try {
    return canonicalJson(left) === canonicalJson(right)
  } catch {
    return false
  }
}

function sameIdentity(left: unknown, right: unknown): boolean {
  return sameCanonical(left, right)
}

function startingEntryFontAllowed(entry: StartingLayer, font: unknown): boolean {
  if (typeof font !== 'string' || !(fontNames as readonly string[]).includes(font)) return false
  return shopperOfferedFonts(entry).includes(font as FontName)
}

function layerShapeMatches(archived: StartingLayer, submitted: StartingLayer): boolean {
  if (archived.layer.id !== submitted.layer.id || archived.layer.type !== submitted.layer.type) return false
  if (!sameCanonical(archived.permissions, submitted.permissions)) return false
  if (!sameCanonical(archived.caption, submitted.caption)) return false
  const a = archived.layer
  const b = submitted.layer
  if (a.type === 'text' && b.type === 'text') {
    if (a.color !== b.color || a.spacing !== b.spacing) return false
    if (!sameCanonical(a.font, b.font)) {
      if (!startingEntryFontAllowed(archived, b.font)) return false
    }
    if (a.x !== b.x || a.y !== b.y) {
      if (archived.permissions.move !== true) return false
    }
    if (a.rotation !== b.rotation) {
      if (archived.permissions.rotate !== true) return false
    }
    if (a.size !== b.size) {
      if (archived.permissions.resize !== true) return false
    }
    if (a.curved !== b.curved || a.direction !== b.direction || a.radius !== b.radius) {
      if (archived.permissions.bend !== true) return false
    }
    return true
  }
  if (a.type === 'drawing' && b.type === 'drawing') {
    if (
      !sameCanonical(
        { id: a.id, type: a.type, color: a.color, name: a.name, lines: a.lines, pen: a.pen },
        { id: b.id, type: b.type, color: b.color, name: b.name, lines: b.lines, pen: b.pen },
      )
    ) {
      return false
    }
    if (a.x !== b.x || a.y !== b.y) {
      if (archived.permissions.move !== true) return false
    }
    if (a.rotation !== b.rotation) {
      if (archived.permissions.rotate !== true) return false
    }
    if (a.scale !== b.scale) {
      if (archived.permissions.resize !== true) return false
    }
    return true
  }
  if (a.type === 'svg' && b.type === 'svg') {
    if (
      !sameCanonical(
        {
          id: a.id,
          type: a.type,
          color: a.color,
          name: a.name,
          paths: a.paths,
          sourceSvg: a.sourceSvg,
        },
        {
          id: b.id,
          type: b.type,
          color: b.color,
          name: b.name,
          paths: b.paths,
          sourceSvg: b.sourceSvg,
        },
      )
    ) {
      return false
    }
    if (a.x !== b.x || a.y !== b.y) {
      if (archived.permissions.move !== true) return false
    }
    if (a.rotation !== b.rotation) {
      if (archived.permissions.rotate !== true) return false
    }
    if (a.scale !== b.scale) {
      if (archived.permissions.resize !== true) return false
    }
    return true
  }
  return false
}

// Compares every immutable preset field against archived revision A and allows
// only the documented shopper-mutable fields within their starting-layer
// permissions. Never consults the current published pointer.
export function presetInvariantsMatch(archived: MerchantVariant, submitted: MerchantVariant): boolean {
  if (
    archived.kind !== submitted.kind ||
    archived.version !== submitted.version ||
    archived.units !== submitted.units
  ) {
    return false
  }
  const a = archived.preset
  const b = submitted.preset
  if (
    !sameIdentity(a.variant, b.variant) ||
    !sameIdentity(a.face, b.face) ||
    !sameIdentity(a.surface, b.surface) ||
    !sameIdentity(a.sector, b.sector) ||
    !sameIdentity(a.markingField, b.markingField) ||
    !sameIdentity(a.layerOrder, b.layerOrder) ||
    !sameIdentity(a.finishes, b.finishes) ||
    !sameIdentity(a.provenance, b.provenance) ||
    !sameIdentity(a.unnamedProvenance, b.unnamedProvenance) ||
    !sameIdentity(a.fixedArt, b.fixedArt)
  ) {
    return false
  }
  if (a.startingLayers.length !== b.startingLayers.length) return false
  for (let index = 0; index < a.startingLayers.length; index++) {
    if (!layerShapeMatches(a.startingLayers[index], b.startingLayers[index])) return false
  }
  return a.finishes.some((option) => option.id === submitted.finishId && option.id.trim().length > 0)
}

function isSafePersistedString(
  value: unknown,
  options: { nonempty?: boolean; maxCodePoints?: number } = {},
): value is string {
  if (typeof value !== 'string' || !isWellFormedPersistedText(value)) return false
  if (options.nonempty && value.length === 0) return false
  if (options.maxCodePoints !== undefined && Array.from(value).length > options.maxCodePoints) return false
  return true
}

function lowercaseUuid(value: string): string {
  return value.toLowerCase()
}

type SubmissionSafety = {
  scopeMatched: boolean
  safeName: string | null
  safeFinishId: string | null
  safeFinish: ShopperSubmissionFinish | null
  safeTargetLayerId: string | null
  safeCreatedAt: string | null
  safeVariant: WorkshopIdentity | null
  safeFace: WorkshopIdentity | null
  safePreview: SubmissionPreview | null
  safeFit: SubmissionFit | null
  parsedVariant: MerchantVariant | undefined
  submissionInvalid: boolean
}

function inspectSubmission(
  shopId: string | undefined,
  binding: WorkshopLineBinding,
  submission: WorkshopStoredSubmission | null,
  addIssue: (code: ReproductionIssueCode) => void,
): SubmissionSafety {
  const safety: SubmissionSafety = {
    scopeMatched: false,
    safeName: null,
    safeFinishId: null,
    safeFinish: null,
    safeTargetLayerId: null,
    safeCreatedAt: null,
    safeVariant: null,
    safeFace: null,
    safePreview: null,
    safeFit: null,
    parsedVariant: undefined,
    submissionInvalid: false,
  }
  if (submission === null) {
    addIssue('submission_missing')
    return safety
  }

  let scopeMatched = true
  const expectedSubmissionId = lowercaseUuid(binding.submissionId)
  const expectedSessionId = lowercaseUuid(binding.sessionId)
  const expectedRevisionId = lowercaseUuid(binding.revisionId)
  if (
    typeof submission.submissionId !== 'string' ||
    !uuidPattern.test(submission.submissionId) ||
    submission.submissionId.toLowerCase() !== expectedSubmissionId ||
    (shopId !== undefined && submission.shopId !== shopId) ||
    submission.variantId !== binding.variantId ||
    typeof submission.sessionId !== 'string' ||
    !uuidPattern.test(submission.sessionId) ||
    submission.sessionId.toLowerCase() !== expectedSessionId ||
    typeof submission.revisionId !== 'string' ||
    !uuidPattern.test(submission.revisionId) ||
    submission.revisionId.toLowerCase() !== expectedRevisionId
  ) {
    scopeMatched = false
  }
  if (!scopeMatched) {
    addIssue('submission_invalid')
    safety.submissionInvalid = true
    return safety
  }
  safety.scopeMatched = true

  const markSubmissionInvalid = () => {
    addIssue('submission_invalid')
    safety.submissionInvalid = true
  }

  if (
    isSafePersistedString(submission.targetLayerId, { nonempty: true }) &&
    findInvalidPersistedText(submission.targetLayerId) === undefined
  ) {
    safety.safeTargetLayerId = submission.targetLayerId
  } else {
    markSubmissionInvalid()
  }
  if (
    isSafePersistedString(submission.name, { nonempty: true, maxCodePoints: 128 }) &&
    submission.name.trim() !== '' &&
    findInvalidPersistedText(submission.name) === undefined
  ) {
    safety.safeName = submission.name
  } else {
    markSubmissionInvalid()
  }
  if (
    isSafePersistedString(submission.finishId, { nonempty: true, maxCodePoints: 128 }) &&
    submission.finishId.trim() !== '' &&
    findInvalidPersistedText(submission.finishId) === undefined
  ) {
    safety.safeFinishId = submission.finishId
  } else {
    markSubmissionInvalid()
  }
  if (submission.createdAt === null) {
    safety.safeCreatedAt = null
  } else if (
    typeof submission.createdAt === 'string' &&
    submission.createdAt.trim() !== '' &&
    !Number.isNaN(Date.parse(submission.createdAt)) &&
    findInvalidPersistedText(submission.createdAt) === undefined
  ) {
    safety.safeCreatedAt = submission.createdAt
  } else {
    markSubmissionInvalid()
  }

  if (safety.safeFinishId !== null) {
    if (findInvalidPersistedText(submission.finish) === undefined) {
      const checkedFinish = validateFinishSnapshot(submission.finish, safety.safeFinishId)
      if (checkedFinish.ok) safety.safeFinish = checkedFinish.value
      else markSubmissionInvalid()
    } else {
      markSubmissionInvalid()
    }
  } else if (submission.finish !== undefined) {
    markSubmissionInvalid()
  }

  if (submission.contentSha256 === undefined || !isSafePersistedString(submission.contentSha256)) {
    markSubmissionInvalid()
  } else if (!lowerHexDigestPattern.test(submission.contentSha256)) {
    markSubmissionInvalid()
  }

  if (findInvalidPersistedText(submission.preview) === undefined) {
    const checkedPreview = validatePreview(submission.preview)
    if (checkedPreview.ok) safety.safePreview = checkedPreview.value
    else markSubmissionInvalid()
  } else {
    markSubmissionInvalid()
  }
  if (findInvalidPersistedText(submission.fit) === undefined) {
    const checkedFit = validateFit(submission.fit)
    if (checkedFit.ok) safety.safeFit = checkedFit.value
    else markSubmissionInvalid()
  } else {
    markSubmissionInvalid()
  }

  if (findInvalidPersistedText(submission.content) !== undefined) {
    markSubmissionInvalid()
  } else {
    let parsed: MerchantVariant | undefined
    try {
      parsed = parseMerchantVariant(submission.content)
    } catch {
      parsed = undefined
    }
    if (!parsed) {
      markSubmissionInvalid()
    } else {
      const normalizedContent = variantContent(parsed)
      const normalizedMatchesRaw = sameCanonical(submission.content, normalizedContent)
      const digestMatches =
        contentDigestMatches(submission.content, submission.contentSha256) &&
        contentDigestMatches(normalizedContent, submission.contentSha256)
      if (!normalizedMatchesRaw || !digestMatches) markSubmissionInvalid()
      safety.parsedVariant = parsed
      safety.safeVariant = { id: parsed.preset.variant.id, name: parsed.preset.variant.name }
      safety.safeFace = { id: parsed.preset.face.id, name: parsed.preset.face.name }
    }
  }

  if (safety.parsedVariant && safety.safeFinishId !== null) {
    if (safety.parsedVariant.finishId !== safety.safeFinishId) markSubmissionInvalid()
    if (safety.safeFinish !== null) {
      const offered = safety.parsedVariant.preset.finishes.find(
        (option) => option.id === safety.parsedVariant!.finishId && option.id.trim().length > 0,
      )
      const expectedFinish: ShopperSubmissionFinish | undefined = offered
        ? {
            id: offered.id,
            name: offered.name,
            ...(offered.color === undefined ? {} : { color: offered.color }),
          }
        : undefined
      if (!expectedFinish || !sameCanonical(expectedFinish, safety.safeFinish)) markSubmissionInvalid()
    }
  }
  return safety
}

type RevisionSafety = {
  safeMetadata: WorkshopRevisionMetadata | null
  archivedVariant: MerchantVariant | undefined
  manifest: Record<string, string> | undefined
  mediaTypes: Record<string, string> | undefined
}

function inspectRevision(
  shopId: string | undefined,
  variantId: string,
  expectedRevisionId: string,
  revision: WorkshopArchivedRevision | null,
  addIssue: (code: ReproductionIssueCode) => void,
): RevisionSafety {
  const safety: RevisionSafety = {
    safeMetadata: null,
    archivedVariant: undefined,
    manifest: undefined,
    mediaTypes: undefined,
  }
  if (revision === null) {
    addIssue('revision_missing')
    return safety
  }

  const markRevisionInvalid = () => addIssue('revision_invalid')
  // Reject any archive row whose identity does not exactly match the binding
  // before deriving metadata, content, maps, assets or fonts from it.
  if (
    (shopId !== undefined && revision.shopId !== shopId) ||
    revision.variantId !== variantId ||
    typeof revision.revisionId !== 'string' ||
    !uuidPattern.test(revision.revisionId) ||
    revision.revisionId.toLowerCase() !== expectedRevisionId.toLowerCase()
  ) {
    markRevisionInvalid()
    return safety
  }

  const metadata = validateRevisionMetadata(revision)
  if (metadata) safety.safeMetadata = metadata
  else markRevisionInvalid()

  if (findInvalidPersistedText(revision.content) !== undefined) {
    markRevisionInvalid()
  } else {
    let parsed: MerchantVariant | undefined
    try {
      parsed = parseMerchantVariant(revision.content)
    } catch {
      parsed = undefined
    }
    if (!parsed) {
      markRevisionInvalid()
    } else {
      const normalizedContent = variantContent(parsed)
      const digestMatches =
        contentDigestMatches(revision.content, revision.contentSha256) &&
        contentDigestMatches(normalizedContent, revision.contentSha256)
      if (!sameCanonical(revision.content, normalizedContent) || !digestMatches) markRevisionInvalid()
      else safety.archivedVariant = parsed
    }
  }

  const manifest = stringMapFrom(revision.manifest)
  const mediaTypes = stringMapFrom(revision.mediaTypes)
  if (
    !manifest ||
    !mediaTypes ||
    !sameStringMapKeys(manifest, mediaTypes) ||
    findInvalidPersistedText(manifest) !== undefined ||
    findInvalidPersistedText(mediaTypes) !== undefined
  ) {
    markRevisionInvalid()
  } else {
    safety.manifest = manifest
    safety.mediaTypes = mediaTypes
    if (!manifestDigestMatches(manifest, revision.assetsSha256)) markRevisionInvalid()

    const rowsByName = new Map<string, WorkshopArchivedAsset>()
    let duplicateRow = false
    for (const asset of revision.assets) {
      if (rowsByName.has(asset.name)) duplicateRow = true
      rowsByName.set(asset.name, asset)
    }
    if (duplicateRow) addIssue('archived_asset_mismatch')

    const expectedNames = Object.keys(manifest)
    const expectedSet = new Set(expectedNames)
    for (const name of expectedNames) {
      const asset = rowsByName.get(name)
      if (!asset) {
        addIssue('archived_asset_missing')
        continue
      }
      if (asset.sha256 !== manifest[name] || asset.mediaType !== mediaTypes[name]) {
        addIssue('archived_asset_mismatch')
      }
      if (asset.bytes === null) {
        addIssue('archived_asset_missing')
        continue
      }
      if (
        asset.byteLength !== asset.bytes.length ||
        !Number.isInteger(asset.byteLength) ||
        sha256Hex(asset.bytes) !== manifest[name]
      ) {
        addIssue('archived_asset_mismatch')
      }
    }
    for (const asset of revision.assets) {
      if (!expectedSet.has(asset.name)) addIssue('archived_asset_mismatch')
    }
  }
  return safety
}

function validatedItemFit(fit: SubmissionFit): WorkshopItemFit {
  return {
    valid: fit.valid,
    blockers: fit.blockers,
    affectedLetters: fit.affectedLetters,
    layers: fit.layers,
  }
}

function evaluateWorkshopLineDetailed(input: WorkshopLineEvaluationInput): WorkshopLineExportEvaluation {
  const issueSet = new Set<ReproductionIssueCode>()
  const addIssue = (code: ReproductionIssueCode) => {
    issueSet.add(code)
  }
  const { binding, submission, revision } = input
  const identifiers = {
    orderLineId: binding.orderLineId,
    submissionId: lowercaseUuid(binding.submissionId),
    sessionId: lowercaseUuid(binding.sessionId),
    variantId: binding.variantId,
    revisionId: lowercaseUuid(binding.revisionId),
  }

  const submissionSafety = inspectSubmission(input.shopId, binding, submission, addIssue)
  let revisionSafety: RevisionSafety = {
    safeMetadata: null,
    archivedVariant: undefined,
    manifest: undefined,
    mediaTypes: undefined,
  }
  let exportCandidate: WorkshopVerifiedLine | null = null
  if (submissionSafety.scopeMatched) {
    revisionSafety = inspectRevision(input.shopId, binding.variantId, binding.revisionId, revision, addIssue)

    if (
      revisionSafety.archivedVariant &&
      submissionSafety.parsedVariant &&
      !presetInvariantsMatch(revisionSafety.archivedVariant, submissionSafety.parsedVariant)
    ) {
      addIssue('preset_mismatch')
    }

    let fonts: ReturnType<typeof resolvePinnedRevisionFonts> | undefined
    if (submissionSafety.parsedVariant && revisionSafety.manifest && revisionSafety.mediaTypes) {
      // inspectRevision only exposes maps after exact revision-id/scope match,
      // so assets from any other archive row can never enter typography or
      // recomputed geometry here.
      const assets: PinnedRevisionAsset[] = []
      for (const asset of revision?.assets ?? []) {
        if (asset.bytes === null) continue
        assets.push({
          name: asset.name,
          sha256: asset.sha256,
          byteLength: asset.byteLength ?? 0,
          mediaType: asset.mediaType,
          bytes: asset.bytes,
        })
      }
      try {
        fonts = resolvePinnedRevisionFonts({
          families: usedBundledFontFamilies(submissionSafety.parsedVariant),
          assets,
          manifest: revisionSafety.manifest,
          mediaTypes: revisionSafety.mediaTypes,
        })
      } catch {
        addIssue('pinned_font_invalid')
      }
    }

    if (
      submissionSafety.parsedVariant &&
      fonts &&
      typeof submission?.targetLayerId === 'string' &&
      typeof submission.name === 'string' &&
      isWellFormedPersistedText(submission.targetLayerId) &&
      isWellFormedPersistedText(submission.name)
    ) {
      const parsed = submissionSafety.parsedVariant
      const session = createShopperSession(parsed)
      const validation = validateShopperSubmission(session, {
        fonts,
        nameLayerId: submission.targetLayerId,
        name: submission.name,
      })
      if (!validation.valid) addIssue('item_fit_invalid')
      const recomputedFit = buildFit(parsed.preset, validation, validation.blockers)
      if (submissionSafety.safeFit && !sameCanonical(submissionSafety.safeFit, recomputedFit)) {
        addIssue('geometry_mismatch')
      }
      if (
        submissionSafety.safePreview &&
        (submissionSafety.safePreview.targetLayerId !== submission.targetLayerId ||
          submissionSafety.safePreview.name !== submission.name)
      ) {
        addIssue('geometry_mismatch')
      }
      let snapshot: ReturnType<typeof createShopperSubmissionSnapshot> | undefined
      try {
        snapshot = createShopperSubmissionSnapshot(session, {
          nameLayerId: submission.targetLayerId,
          name: submission.name,
        })
      } catch {
        snapshot = undefined
      }
      if (snapshot) {
        const recomputedPreview = buildSubmissionPreview({
          targetLayerId: submission.targetLayerId,
          name: submission.name,
          placement: snapshot.placement,
          validation,
        })
        if (submissionSafety.safePreview && !sameCanonical(submissionSafety.safePreview, recomputedPreview)) {
          addIssue('geometry_mismatch')
        }
        if (submissionSafety.safeFinish && !sameCanonical(submissionSafety.safeFinish, snapshot.finish)) {
          addIssue('geometry_mismatch')
        }
      }
      if (validation.valid && snapshot) {
        // The recomputation has already been checked against archived revision A
        // (immutable preset invariants, pinned assets/fonts, preview and fit).
        exportCandidate = {
          preset: parsed,
          measured: validation.measured,
          surface: parsed.preset.surface as Surface,
        }
      }
    }
  }

  const issues = reproductionIssueCodes.filter((code) => issueSet.has(code))
  const reproducible = issues.length === 0
  const line: WorkshopOrderLine = {
    ...identifiers,
    name: submissionSafety.safeName,
    finishId: submissionSafety.safeFinishId,
    finish: submissionSafety.safeFinish,
    targetLayerId: submissionSafety.safeTargetLayerId,
    submissionCreatedAt: submissionSafety.safeCreatedAt,
    variant: submissionSafety.safeVariant,
    face: submissionSafety.safeFace,
    revision: submissionSafety.scopeMatched ? revisionSafety.safeMetadata : null,
    preview: submissionSafety.safePreview,
    itemFit: submissionSafety.safeFit ? validatedItemFit(submissionSafety.safeFit) : null,
    machineFit: submissionSafety.safeFit ? submissionSafety.safeFit.machine : null,
    reproducible,
    reproductionIssues: issues,
    productionOutputAllowed: reproducible,
  }
  const verified =
    reproducible && line.productionOutputAllowed && issues.length === 0 && exportCandidate !== null
      ? exportCandidate
      : null
  return { line, verified }
}

export function evaluateWorkshopLine(input: WorkshopLineEvaluationInput): WorkshopOrderLine {
  return evaluateWorkshopLineDetailed(input).line
}

export function evaluateWorkshopLineForExport(
  input: WorkshopLineEvaluationInput,
): WorkshopLineExportEvaluation {
  return evaluateWorkshopLineDetailed(input)
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

export function evaluateWorkshopOrder(input: WorkshopOrderEvaluationInput): WorkshopOrder {
  const lines = input.lines
    .map((line) =>
      evaluateWorkshopLine({
        ...(input.shopId === undefined ? {} : { shopId: input.shopId }),
        binding: line.binding,
        submission: line.submission,
        revision: line.revision,
      }),
    )
    .sort((left, right) => compareCodeUnits(left.orderLineId, right.orderLineId))
  const productionOutputAllowed = lines.length > 0 && lines.every((line) => line.productionOutputAllowed)
  return {
    shopId: input.shopId,
    orderId: input.orderId,
    confirmedBy: input.confirmedBy,
    confirmedAt: input.confirmedAt,
    status: productionOutputAllowed ? 'ready' : 'hold_review',
    productionOutputAllowed,
    machineReviewRequired: lines.some((line) => line.machineFit?.reviewRequired === true),
    lines,
  }
}
