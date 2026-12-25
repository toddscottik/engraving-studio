import type { Pool } from 'pg'
import {
  evaluateWorkshopLineForExport,
  evaluateWorkshopOrder,
  type WorkshopArchivedAsset,
  type WorkshopArchivedRevision,
  type WorkshopLineBinding,
  type WorkshopLineEvaluationInput,
  type WorkshopOrder,
  type WorkshopOrderLine,
  type WorkshopStoredSubmission,
  type WorkshopVerifiedLine,
} from './reproduction.ts'

type HeaderRow = {
  confirmed_by: string
  confirmed_at: Date | string
}

type BindingRow = {
  order_line_id: string
  submission_id: string
  variant_id: string
  session_id: string
  revision_id: string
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

type RevisionRow = {
  id: string
  shop_id: string
  variant_id: string
  content: unknown
  content_sha256: string
  assets_sha256: string
  manifest: unknown
  media_types: unknown
  published_by: string
  published_at: Date | string
}

type RevisionAssetRow = {
  revision_id: string
  variant_id: string
  asset_name: string
  asset_sha256: string
  media_type: string
  bytes: Buffer | Uint8Array | null
  byte_length: number | null
}

type RevisionScope = { revisionId: string; variantId: string }

export type WorkshopLineExportResult =
  | { status: 'order_not_found' }
  | { status: 'line_not_found' }
  | { status: 'ok'; line: WorkshopOrderLine; verified: WorkshopVerifiedLine | null }

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function lowercase(value: unknown): string {
  return String(value).toLowerCase()
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function jsonValue(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function bytesFrom(value: Buffer | Uint8Array | null): Uint8Array | null {
  if (value === null) return null
  return Buffer.isBuffer(value) ? value : Buffer.from(value)
}

function revisionKey(revisionId: unknown, variantId: unknown): string {
  return `${lowercase(revisionId)}\u0000${String(variantId)}`
}

function bindingFromRow(row: BindingRow): WorkshopLineBinding {
  return {
    orderLineId: row.order_line_id,
    submissionId: lowercase(row.submission_id),
    variantId: row.variant_id,
    sessionId: lowercase(row.session_id),
    revisionId: lowercase(row.revision_id),
  }
}

function submissionMatchesBinding(
  submission: WorkshopStoredSubmission,
  binding: WorkshopLineBinding,
  shopId: string,
): boolean {
  return (
    submission.shopId === shopId &&
    submission.submissionId === binding.submissionId &&
    submission.variantId === binding.variantId &&
    submission.sessionId === binding.sessionId &&
    submission.revisionId === binding.revisionId
  )
}

async function loadSubmissions(
  pool: Pick<Pool, 'query'>,
  shopId: string,
  submissionIds: string[],
): Promise<Map<string, WorkshopStoredSubmission>> {
  const submissionsById = new Map<string, WorkshopStoredSubmission>()
  if (submissionIds.length === 0) return submissionsById
  const submissionsResult = await pool.query<SubmissionRow>(
    `SELECT id, shop_id, variant_id, session_id, revision_id, target_layer_id, name,
            finish_id, finish, content, content_sha256, preview, fit, created_at
       FROM shopper_submissions
      WHERE shop_id = $1 AND id = ANY($2::uuid[])`,
    [shopId, submissionIds],
  )
  for (const row of submissionsResult.rows) {
    submissionsById.set(lowercase(row.id), {
      submissionId: lowercase(row.id),
      shopId: row.shop_id,
      variantId: row.variant_id,
      sessionId: lowercase(row.session_id),
      revisionId: lowercase(row.revision_id),
      targetLayerId: row.target_layer_id,
      name: row.name,
      finishId: row.finish_id,
      finish: jsonValue(row.finish),
      content: jsonValue(row.content),
      contentSha256: row.content_sha256,
      preview: jsonValue(row.preview),
      fit: jsonValue(row.fit),
      createdAt: iso(row.created_at),
    })
  }
  return submissionsById
}

function revisionScopesFor(
  shopId: string,
  bindings: readonly WorkshopLineBinding[],
  submissionsById: ReadonlyMap<string, WorkshopStoredSubmission>,
): Map<string, RevisionScope> {
  const revisionScopes = new Map<string, RevisionScope>()
  for (const binding of bindings) {
    const submission = submissionsById.get(binding.submissionId)
    if (submission && submissionMatchesBinding(submission, binding, shopId)) {
      revisionScopes.set(revisionKey(submission.revisionId, submission.variantId), {
        revisionId: submission.revisionId,
        variantId: submission.variantId,
      })
    }
  }
  return revisionScopes
}

async function loadRevisions(
  pool: Pick<Pool, 'query'>,
  shopId: string,
  revisionScopes: ReadonlyMap<string, RevisionScope>,
): Promise<Map<string, WorkshopArchivedRevision>> {
  const revisionsByKey = new Map<string, WorkshopArchivedRevision>()
  const scopes = [...revisionScopes.values()]
  const revisionIds = scopes.map((scope) => scope.revisionId)
  const variantIds = scopes.map((scope) => scope.variantId)
  if (revisionIds.length === 0) return revisionsByKey
  const revisionsResult = await pool.query<RevisionRow>(
    `SELECT pr.id, pr.shop_id, pr.variant_id, pr.content, pr.content_sha256, pr.assets_sha256,
            pr.manifest, pr.media_types, pr.published_by, pr.published_at
       FROM published_revisions pr
       JOIN unnest($2::uuid[], $3::text[]) AS scope(revision_id, variant_id)
         ON pr.id = scope.revision_id AND pr.variant_id = scope.variant_id
      WHERE pr.shop_id = $1`,
    [shopId, revisionIds, variantIds],
  )
  for (const row of revisionsResult.rows) {
    revisionsByKey.set(revisionKey(row.id, row.variant_id), {
      revisionId: lowercase(row.id),
      shopId: row.shop_id,
      variantId: row.variant_id,
      content: jsonValue(row.content),
      contentSha256: row.content_sha256,
      assetsSha256: row.assets_sha256,
      manifest: jsonValue(row.manifest),
      mediaTypes: jsonValue(row.media_types),
      publishedBy: row.published_by,
      publishedAt: iso(row.published_at),
      assets: [],
    })
  }
  return revisionsByKey
}

async function loadRevisionAssets(
  pool: Pick<Pool, 'query'>,
  shopId: string,
  revisionsByKey: Map<string, WorkshopArchivedRevision>,
): Promise<void> {
  const assetScopes = [...revisionsByKey.values()].map((revision) => ({
    revisionId: revision.revisionId,
    variantId: revision.variantId,
  }))
  if (assetScopes.length === 0) return
  const assetRevisionIds = assetScopes.map((scope) => scope.revisionId)
  const assetVariantIds = assetScopes.map((scope) => scope.variantId)
  const assetsResult = await pool.query<RevisionAssetRow>(
    `SELECT ra.revision_id, ra.variant_id, ra.asset_name, ra.asset_sha256, ra.media_type,
            a.bytes, a.byte_length
       FROM revision_assets ra
       JOIN unnest($2::uuid[], $3::text[]) AS scope(revision_id, variant_id)
         ON ra.revision_id = scope.revision_id AND ra.variant_id = scope.variant_id
       LEFT JOIN assets a
         ON a.shop_id = ra.shop_id AND a.sha256 = ra.asset_sha256
      WHERE ra.shop_id = $1`,
    [shopId, assetRevisionIds, assetVariantIds],
  )
  const assetsByRevision = new Map<string, WorkshopArchivedAsset[]>()
  for (const row of assetsResult.rows) {
    const key = revisionKey(row.revision_id, row.variant_id)
    const list = assetsByRevision.get(key) ?? []
    list.push({
      name: row.asset_name,
      sha256: row.asset_sha256,
      mediaType: row.media_type,
      bytes: bytesFrom(row.bytes),
      byteLength: row.byte_length,
    })
    assetsByRevision.set(key, list)
  }
  for (const [key, revision] of revisionsByKey) {
    const assets = assetsByRevision.get(key) ?? []
    assets.sort((left, right) => compareCodeUnits(left.name, right.name))
    revisionsByKey.set(key, { ...revision, assets })
  }
}

function lineInputFor(
  shopId: string,
  binding: WorkshopLineBinding,
  submissionsById: ReadonlyMap<string, WorkshopStoredSubmission>,
  revisionsByKey: ReadonlyMap<string, WorkshopArchivedRevision>,
): WorkshopLineEvaluationInput {
  const submission = submissionsById.get(binding.submissionId) ?? null
  let revision: WorkshopArchivedRevision | null = null
  if (submission && submissionMatchesBinding(submission, binding, shopId)) {
    const candidate = revisionsByKey.get(revisionKey(submission.revisionId, submission.variantId))
    if (
      candidate &&
      candidate.shopId === shopId &&
      candidate.variantId === binding.variantId &&
      candidate.revisionId.toLowerCase() === binding.revisionId.toLowerCase()
    ) {
      revision = candidate
    }
  }
  return { shopId, binding, submission, revision }
}

const headerQuery = `SELECT confirmed_by, confirmed_at
       FROM order_confirmations
      WHERE shop_id = $1 AND order_id = $2`

// Reads one confirmed order through scoped SELECTs only. It never consults
// published_variants/current pointers, never locks and never writes; every line
// is evaluated against its own immutable submission and archived revision.
export async function readWorkshopOrder(
  pool: Pick<Pool, 'query'>,
  input: { shopId: string; orderId: string },
): Promise<WorkshopOrder | undefined> {
  const { shopId, orderId } = input
  const headerResult = await pool.query<HeaderRow>(headerQuery, [shopId, orderId])
  const header = headerResult.rows[0]
  if (!header) return undefined

  const bindingsResult = await pool.query<BindingRow>(
    `SELECT order_line_id, submission_id, variant_id, session_id, revision_id
       FROM order_line_bindings
      WHERE shop_id = $1 AND order_id = $2`,
    [shopId, orderId],
  )
  const bindings = bindingsResult.rows
    .map(bindingFromRow)
    .sort((left, right) => compareCodeUnits(left.orderLineId, right.orderLineId))

  const submissionsById = await loadSubmissions(pool, shopId, [
    ...new Set(bindings.map((binding) => binding.submissionId)),
  ])
  const revisionScopes = revisionScopesFor(shopId, bindings, submissionsById)
  const revisionsByKey = await loadRevisions(pool, shopId, revisionScopes)
  await loadRevisionAssets(pool, shopId, revisionsByKey)
  const lineInputs = bindings.map((binding) => lineInputFor(shopId, binding, submissionsById, revisionsByKey))

  return evaluateWorkshopOrder({
    shopId,
    orderId,
    confirmedBy: header.confirmed_by,
    confirmedAt: iso(header.confirmed_at),
    lines: lineInputs,
  })
}

// Loads and evaluates one confirmed order line for production export through
// the same scoped SELECTs, archived revision A assets/fonts and pure evaluator
// as the workshop view. Missing order and missing line stay distinguishable.
export async function readWorkshopLineExport(
  pool: Pick<Pool, 'query'>,
  input: { shopId: string; orderId: string; orderLineId: string },
): Promise<WorkshopLineExportResult> {
  const { shopId, orderId, orderLineId } = input
  const headerResult = await pool.query<HeaderRow>(headerQuery, [shopId, orderId])
  if (!headerResult.rows[0]) return { status: 'order_not_found' }

  const bindingResult = await pool.query<BindingRow>(
    `SELECT order_line_id, submission_id, variant_id, session_id, revision_id
       FROM order_line_bindings
      WHERE shop_id = $1 AND order_id = $2 AND order_line_id = $3`,
    [shopId, orderId, orderLineId],
  )
  const bindingRow = bindingResult.rows.find((row) => row.order_line_id === orderLineId)
  if (!bindingRow) return { status: 'line_not_found' }
  const binding = bindingFromRow(bindingRow)

  const submissionsById = await loadSubmissions(pool, shopId, [binding.submissionId])
  const revisionScopes = revisionScopesFor(shopId, [binding], submissionsById)
  const revisionsByKey = await loadRevisions(pool, shopId, revisionScopes)
  await loadRevisionAssets(pool, shopId, revisionsByKey)
  const evaluation = evaluateWorkshopLineForExport(
    lineInputFor(shopId, binding, submissionsById, revisionsByKey),
  )
  return { status: 'ok', line: evaluation.line, verified: evaluation.verified }
}
