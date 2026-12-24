import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import { checkField } from '../src/editor/machine/machine.ts'
import { type FontName, type Fonts, type Layer, type Measured } from '../src/geometry/geometry.ts'
import { frame } from '../src/geometry/surface.ts'
import { draftLayers, type MerchantDraft } from '../src/merchant/draft.ts'
import type { MerchantVariant } from '../src/merchant/variant.ts'
import { parseMerchantVariant } from '../src/project/variant.ts'
import {
  validateShopperSubmission,
  type ShopperAffectedLetter,
  type ShopperBlocker,
} from '../src/shopper/fit.ts'
import {
  evaluateShopperEditDetailed,
  type ShopperEditRejectionReason,
  type ShopperState,
} from '../src/shopper/rules.ts'
import { applyShopperEdit, createShopperSession, type ShopperSession } from '../src/shopper/session.ts'
import {
  createShopperSubmissionSnapshot,
  type ShopperSubmissionFinish,
  type ShopperSubmissionPlacement,
} from '../src/shopper/submission.ts'
import { isWellFormedPersistedText } from './identifiers.ts'
import {
  PinnedRevisionFontError,
  resolvePinnedRevisionFonts,
  type PinnedRevisionAsset,
} from './pinnedFonts.ts'
import {
  contentDigest,
  usedBundledFontFamilies,
  variantContent,
  type RequestIssue,
  type VariantContent,
} from './publication.ts'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const maxSubmissionEdits = 1000

export class ShopperSubmissionError extends Error {
  readonly statusCode: number
  readonly code: string
  readonly responseBody: Record<string, unknown>

  constructor(statusCode: number, responseBody: Record<string, unknown>) {
    const code = typeof responseBody.error === 'string' ? responseBody.error : 'submission_request_failed'
    super(code)
    this.name = 'ShopperSubmissionError'
    this.statusCode = statusCode
    this.code = code
    this.responseBody = responseBody
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function zodIssues(error: z.ZodError): RequestIssue[] {
  return error.issues.slice(0, 50).map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }))
}

const uuidSchema = z.string().regex(uuidPattern, { message: 'Expected a UUID.' })
const persistedTextSchema = z.string().refine(isWellFormedPersistedText, {
  message: 'Text must be valid UTF-16 Unicode without NUL characters.',
})
const layerIdSchema = persistedTextSchema.refine((value) => value.length >= 1, {
  message: 'Layer ids must be nonempty well-formed persisted text.',
})
const finiteNumberSchema = z.number().refine(Number.isFinite, { message: 'Expected a finite number.' })

const moveEditSchema = z.strictObject({
  type: z.literal('move'),
  layerId: layerIdSchema,
  x: finiteNumberSchema,
  y: finiteNumberSchema,
})
const rotateEditSchema = z.strictObject({
  type: z.literal('rotate'),
  layerId: layerIdSchema,
  rotation: finiteNumberSchema,
})
const resizeEditSchema = z
  .strictObject({
    type: z.literal('resize'),
    layerId: layerIdSchema,
    size: finiteNumberSchema.optional(),
    scale: finiteNumberSchema.optional(),
  })
  .refine((value) => (value.size === undefined) !== (value.scale === undefined), {
    message: 'Resize edits must include exactly one of size or scale.',
  })
const bendEditSchema = z.strictObject({
  type: z.literal('bend'),
  layerId: layerIdSchema,
  curved: z.boolean(),
  direction: z.enum(['up', 'down']),
  radius: finiteNumberSchema,
})
const wordingEditSchema = z.strictObject({
  type: z.literal('wording'),
  layerId: layerIdSchema,
  text: persistedTextSchema,
})
const fontEditSchema = z.strictObject({
  type: z.literal('font'),
  layerId: layerIdSchema,
  font: persistedTextSchema,
})
const finishEditSchema = z.strictObject({
  type: z.literal('finish'),
  finishId: persistedTextSchema,
})
const submissionEditSchema = z.discriminatedUnion('type', [
  moveEditSchema,
  rotateEditSchema,
  resizeEditSchema,
  bendEditSchema,
  wordingEditSchema,
  fontEditSchema,
  finishEditSchema,
])

export const shopperSubmissionRequestSchema = z.strictObject({
  sessionId: uuidSchema,
  revisionId: uuidSchema,
  targetLayerId: layerIdSchema,
  name: persistedTextSchema,
  finishId: persistedTextSchema,
  edits: z
    .array(submissionEditSchema)
    .max(maxSubmissionEdits)
    .default(() => []),
})

export type ShopperSubmissionRequest = z.infer<typeof shopperSubmissionRequestSchema>

export function parseShopperSubmissionRequest(value: unknown): ShopperSubmissionRequest {
  const parsed = shopperSubmissionRequestSchema.safeParse(value)
  if (!parsed.success) {
    throw new ShopperSubmissionError(400, { error: 'invalid_request', issues: zodIssues(parsed.error) })
  }
  return parsed.data
}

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

export type ShopperSubmissionSnapshot = {
  submissionId: string
  shopId: string
  variantId: string
  sessionId: string
  revisionId: string
  targetLayerId: string
  name: string
  finishId: string
  finish: ShopperSubmissionFinish
  createdAt: string
  contentSha256: string
  content: VariantContent
  preview: SubmissionPreview
  fit: SubmissionFit
}

export type PinnedRevisionData = {
  content: unknown
  assets: readonly PinnedRevisionAsset[]
  manifest: Readonly<Record<string, string>>
  mediaTypes: Readonly<Record<string, string>>
}

export type PreparedShopperSubmission = {
  targetLayerId: string
  name: string
  finishId: string
  finish: ShopperSubmissionFinish
  content: VariantContent
  contentSha256: string
  preview: SubmissionPreview
  fit: SubmissionFit
}

function boundsFrom(value: Measured['bounds']): SubmissionBounds | null {
  if (!value) return null
  return { x: value.x, y: value.y, width: value.width, height: value.height }
}

function editRejectionMessage(reason: ShopperEditRejectionReason, editType: string): string {
  switch (reason) {
    case 'permission':
      return `This layer does not permit a ${editType} edit.`
    case 'fixed-art':
      return 'Fixed artwork cannot be edited.'
    case 'unknown-layer':
      return 'The edit does not target a starting layer.'
    case 'unsupported-layer':
      return `A ${editType} edit is not supported for this layer type.`
    case 'font':
      return 'Choose a bundled caption font offered by this preset.'
    case 'finish':
      return 'Choose a finish offered by this preset.'
    case 'wording':
      return 'The wording is not permitted for this caption.'
    case 'invalid-value':
      return `The ${editType} edit value is outside the permitted range.`
    case 'malformed':
      return 'The edit is malformed.'
  }
}

function machineFit(preset: MerchantDraft, measured: Measured[]): SubmissionMachineFit {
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

function buildFit(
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

// Reconstructs a shopper submission from the pinned published revision and the
// explicit permitted edits only. Client claims about presets, validity, fit,
// geometry or hashes are never part of the request schema. All reconstruction,
// rule enforcement, full-design measurement and font resolution happen here so
// tests and HTTP handlers share one pure validation path.
export function prepareShopperSubmission(input: {
  request: ShopperSubmissionRequest
  revision: PinnedRevisionData
}): PreparedShopperSubmission {
  const { request, revision } = input
  let pinned: MerchantVariant
  try {
    pinned = parseMerchantVariant(revision.content)
  } catch {
    throw new ShopperSubmissionError(409, { error: 'revision_invalid' })
  }

  let session: ShopperSession = createShopperSession(pinned)
  const editBlockers: SubmissionEditBlocker[] = []

  for (let index = 0; index < request.edits.length; index++) {
    const edit = request.edits[index]
    const state: ShopperState = { preset: session.preset, finishId: session.finishId }
    const evaluation = evaluateShopperEditDetailed(state, edit)
    if (evaluation.status === 'changed') {
      session = applyShopperEdit(session, edit)
    } else if (evaluation.status === 'rejected') {
      if (evaluation.reason === 'malformed') {
        throw new ShopperSubmissionError(400, {
          error: 'invalid_request',
          issues: [{ path: `edits.${index}`, message: editRejectionMessage('malformed', edit.type) }],
        })
      }
      editBlockers.push({
        code: 'edit-rejected',
        editIndex: index,
        editType: edit.type,
        reason: evaluation.reason,
        message: editRejectionMessage(evaluation.reason, edit.type),
        ...(evaluation.layerId === undefined ? {} : { layerId: evaluation.layerId }),
      })
    }
  }

  const targetEntry = session.preset.startingLayers.find((entry) => entry.layer.id === request.targetLayerId)
  if (targetEntry?.layer.type === 'text') {
    const wordingEdit = {
      type: 'wording' as const,
      layerId: request.targetLayerId,
      text: request.name,
    }
    const evaluation = evaluateShopperEditDetailed(
      { preset: session.preset, finishId: session.finishId },
      wordingEdit,
    )
    if (evaluation.status === 'changed') session = applyShopperEdit(session, wordingEdit)
  }

  if (request.finishId !== session.finishId) {
    const finishEdit = { type: 'finish' as const, finishId: request.finishId }
    const evaluation = evaluateShopperEditDetailed(
      { preset: session.preset, finishId: session.finishId },
      finishEdit,
    )
    if (evaluation.status === 'changed') session = applyShopperEdit(session, finishEdit)
  }
  // A rejected finish change leaves the pinned default finish in the session;
  // keep the requested unoffered finish as an explicit blocker so validation
  // can never silently accept the baseline finish.
  const finishBlockers: SubmissionBlocker[] =
    request.finishId === session.finishId ? [] : [{ code: 'finish' }]

  // Only resolve faces actually used by the pinned or reconstructed design.
  // Publication pins every offered face for new revisions, but legacy revisions
  // may lack faces for newly offered families; fail closed only when an edit
  // actually needs a missing face, while unchanged fonts keep working.
  const families = new Set<FontName>([
    ...usedBundledFontFamilies(pinned),
    ...usedBundledFontFamilies({ ...pinned, preset: session.preset }),
  ])
  let fonts: Fonts
  try {
    fonts = resolvePinnedRevisionFonts({
      families,
      assets: revision.assets,
      manifest: revision.manifest,
      mediaTypes: revision.mediaTypes,
    })
  } catch (error) {
    if (error instanceof PinnedRevisionFontError) {
      throw new ShopperSubmissionError(409, { error: 'revision_assets_invalid' })
    }
    throw error
  }

  const validation = validateShopperSubmission(session, {
    fonts,
    nameLayerId: request.targetLayerId,
    name: request.name,
  })
  const blockers: SubmissionBlocker[] = [...editBlockers, ...finishBlockers, ...validation.blockers]
  const fit = buildFit(session.preset, validation, blockers)
  if (!fit.valid) {
    throw new ShopperSubmissionError(422, {
      error: 'submission_invalid',
      blockers,
      fit,
    })
  }

  const snapshot = createShopperSubmissionSnapshot(session, {
    nameLayerId: request.targetLayerId,
    name: request.name,
  })
  const reconstructed = parseMerchantVariant({
    kind: pinned.kind,
    version: pinned.version,
    units: pinned.units,
    preset: session.preset,
    finishId: session.finishId,
  })
  const content = variantContent(reconstructed)
  const preview: SubmissionPreview = {
    targetLayerId: request.targetLayerId,
    name: request.name,
    placement: snapshot.placement,
    layers: validation.measured.map((row) => ({
      layerId: row.layer.id,
      type: row.layer.type,
      paths: row.paths,
      bounds: boundsFrom(row.bounds),
      baseline: row.baseline ? { length: row.baseline.length, descent: row.baseline.descent } : null,
      valid: row.valid,
      error: row.error,
    })),
  }
  return {
    targetLayerId: request.targetLayerId,
    name: request.name,
    finishId: session.finishId,
    finish: snapshot.finish,
    content,
    contentSha256: contentDigest(content),
    preview,
    fit,
  }
}

type ShopperSessionRow = {
  id: string
  shop_id: string
  variant_id: string
  revision_id: string
}

type RevisionRow = {
  id: string
  content: unknown
  manifest: unknown
  media_types: unknown
}

type RevisionAssetRow = {
  asset_name: string
  asset_sha256: string
  media_type: string
  bytes: Buffer | Uint8Array
  byte_length: number
}

type SubmissionRow = {
  id: string
  shop_id: string
  variant_id: string
  session_id: string
  revision_id: string
  target_layer_id: string
  name: string
  finish_id: string
  finish: unknown
  content: unknown
  content_sha256: string
  preview: unknown
  fit: unknown
  created_at: Date | string
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function bytesFrom(value: Buffer | Uint8Array): Buffer {
  return Buffer.isBuffer(value) ? value : Buffer.from(value)
}

function jsonValue(value: unknown): unknown {
  return typeof value === 'string' ? JSON.parse(value) : value
}

function stringMapFrom(value: unknown): Record<string, string> | undefined {
  let decoded: unknown
  try {
    decoded = jsonValue(value)
  } catch {
    return undefined
  }
  if (!isRecord(decoded)) return undefined
  const map: Record<string, string> = {}
  for (const [key, entry] of Object.entries(decoded)) {
    if (typeof entry !== 'string') return undefined
    map[key] = entry
  }
  return map
}

function snapshotFromRow(row: SubmissionRow): ShopperSubmissionSnapshot {
  return {
    submissionId: row.id,
    shopId: row.shop_id,
    variantId: row.variant_id,
    sessionId: row.session_id,
    revisionId: row.revision_id,
    targetLayerId: row.target_layer_id,
    name: row.name,
    finishId: row.finish_id,
    finish: jsonValue(row.finish) as ShopperSubmissionFinish,
    createdAt: iso(row.created_at),
    contentSha256: row.content_sha256,
    content: jsonValue(row.content) as VariantContent,
    preview: jsonValue(row.preview) as SubmissionPreview,
    fit: jsonValue(row.fit) as SubmissionFit,
  }
}

async function loadPinnedRevision(
  client: PoolClient,
  scope: { shopId: string; variantId: string; revisionId: string },
): Promise<PinnedRevisionData> {
  const revisionResult = await client.query<RevisionRow>(
    `SELECT id, content, manifest, media_types
       FROM published_revisions
      WHERE id = $1::uuid AND shop_id = $2 AND variant_id = $3`,
    [scope.revisionId, scope.shopId, scope.variantId],
  )
  const revision = revisionResult.rows[0]
  if (!revision) throw new ShopperSubmissionError(409, { error: 'revision_invalid' })
  const manifest = stringMapFrom(revision.manifest)
  const mediaTypes = stringMapFrom(revision.media_types)
  if (!manifest || !mediaTypes) {
    throw new ShopperSubmissionError(409, { error: 'revision_assets_invalid' })
  }
  const assetsResult = await client.query<RevisionAssetRow>(
    `SELECT ra.asset_name, ra.asset_sha256, ra.media_type, a.bytes, a.byte_length
       FROM revision_assets ra
       JOIN assets a
         ON a.shop_id = ra.shop_id AND a.sha256 = ra.asset_sha256
      WHERE ra.revision_id = $1::uuid AND ra.shop_id = $2 AND ra.variant_id = $3`,
    [revision.id, scope.shopId, scope.variantId],
  )
  return {
    content: jsonValue(revision.content),
    manifest,
    mediaTypes,
    assets: assetsResult.rows.map((asset) => ({
      name: asset.asset_name,
      sha256: asset.asset_sha256,
      byteLength: asset.byte_length,
      mediaType: asset.media_type,
      bytes: bytesFrom(asset.bytes),
    })),
  }
}

// Creates an immutable validated submission in one transaction. The pinned
// pointer row is locked FOR SHARE before the pinned revision is checked and
// validated, so a concurrent publication either commits before this request
// (making it 409 revision_stale with no row) or waits until this submission
// commits. No writes occur before validation succeeds.
export async function createShopperSubmission(
  pool: Pool,
  input: {
    shopId: string
    variantId: string
    sessionId: string
    request: ShopperSubmissionRequest
  },
): Promise<ShopperSubmissionSnapshot> {
  const { shopId, variantId, sessionId, request } = input
  if (request.sessionId.toLowerCase() !== sessionId.toLowerCase()) {
    throw new ShopperSubmissionError(409, { error: 'session_mismatch' })
  }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const sessionResult = await client.query<ShopperSessionRow>(
      `SELECT id, shop_id, variant_id, revision_id
         FROM shopper_sessions
        WHERE id = $1::uuid AND shop_id = $2 AND variant_id = $3`,
      [sessionId, shopId, variantId],
    )
    const session = sessionResult.rows[0]
    if (!session) {
      throw new ShopperSubmissionError(404, { error: 'session_not_found' })
    }
    if (request.revisionId.toLowerCase() !== String(session.revision_id).toLowerCase()) {
      throw new ShopperSubmissionError(409, { error: 'revision_mismatch' })
    }

    const pointerResult = await client.query<{ current_revision_id: string }>(
      `SELECT current_revision_id
         FROM published_variants
        WHERE shop_id = $1 AND variant_id = $2
        FOR SHARE`,
      [shopId, variantId],
    )
    const pointer = pointerResult.rows[0]
    if (
      !pointer ||
      String(pointer.current_revision_id).toLowerCase() !== String(session.revision_id).toLowerCase()
    ) {
      throw new ShopperSubmissionError(409, { error: 'revision_stale' })
    }

    const revision = await loadPinnedRevision(client, {
      shopId,
      variantId,
      revisionId: session.revision_id,
    })
    const prepared = prepareShopperSubmission({ request, revision })

    const inserted = await client.query<{ id: string; created_at: Date | string }>(
      `INSERT INTO shopper_submissions
         (shop_id, variant_id, session_id, revision_id, target_layer_id, name, finish_id,
          finish, content, content_sha256, preview, fit)
       VALUES ($1, $2, $3::uuid, $4::uuid, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11::jsonb, $12::jsonb)
       RETURNING id, created_at`,
      [
        shopId,
        variantId,
        session.id,
        session.revision_id,
        prepared.targetLayerId,
        prepared.name,
        prepared.finishId,
        JSON.stringify(prepared.finish),
        JSON.stringify(prepared.content),
        prepared.contentSha256,
        JSON.stringify(prepared.preview),
        JSON.stringify(prepared.fit),
      ],
    )
    const row = inserted.rows[0]
    if (!row) throw new Error('The shopper submission row was not returned.')
    await client.query('COMMIT')
    return {
      submissionId: row.id,
      shopId,
      variantId,
      sessionId: session.id,
      revisionId: session.revision_id,
      targetLayerId: prepared.targetLayerId,
      name: prepared.name,
      finishId: prepared.finishId,
      finish: prepared.finish,
      createdAt: iso(row.created_at),
      contentSha256: prepared.contentSha256,
      content: prepared.content,
      preview: prepared.preview,
      fit: prepared.fit,
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export type ShopperSubmissionLocator = {
  shopId: string
  variantId: string
  sessionId: string
  submissionId: string
}

export async function readShopperSubmission(
  pool: Pool,
  input: ShopperSubmissionLocator,
): Promise<ShopperSubmissionSnapshot | undefined> {
  const result = await pool.query<SubmissionRow>(
    `SELECT id, shop_id, variant_id, session_id, revision_id, target_layer_id, name,
            finish_id, finish, content, content_sha256, preview, fit, created_at
       FROM shopper_submissions
      WHERE id = $1::uuid
        AND shop_id = $2
        AND variant_id = $3
        AND session_id = $4::uuid`,
    [input.submissionId, input.shopId, input.variantId, input.sessionId],
  )
  const row = result.rows[0]
  return row ? snapshotFromRow(row) : undefined
}
