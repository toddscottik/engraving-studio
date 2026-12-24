import type { Pool } from 'pg'
import { readPublishedRevision, type RevisionAsset, type RevisionScope } from './revisions.ts'
import type { VariantContent } from './publication.ts'

export type ShopperSessionTarget = RevisionScope

export type ShopperSessionLocator = ShopperSessionTarget & {
  sessionId: string
}

export type ShopperSession = {
  sessionId: string
  shopId: string
  variantId: string
  revisionId: string
  createdAt: string
}

export type ShopperSessionSnapshot = ShopperSession & {
  contentSha256: string
  assetsSha256: string
  content: VariantContent
  assets: RevisionAsset[]
  manifest: Record<string, string>
}

export class ShopperSessionError extends Error {
  readonly statusCode: number
  readonly code: string
  readonly responseBody: Record<string, unknown>

  constructor(statusCode: number, responseBody: Record<string, unknown>) {
    const code = typeof responseBody.error === 'string' ? responseBody.error : 'session_request_failed'
    super(code)
    this.name = 'ShopperSessionError'
    this.statusCode = statusCode
    this.code = code
    this.responseBody = responseBody
  }
}

type ShopperSessionRow = {
  id: string
  shop_id: string
  variant_id: string
  revision_id: string
  created_at: Date | string
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

// Opens an anonymous shopper session pinned to the variant's current published
// revision. The INSERT ... SELECT reads the pointer and inserts in one statement,
// so there is no separate read/write window; the pointer and revision rows use
// composite foreign keys to guarantee the same shop and variant scope.
export async function openShopperSession(pool: Pool, input: ShopperSessionTarget): Promise<ShopperSession> {
  const result = await pool.query<ShopperSessionRow>(
    `INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
     SELECT pv.shop_id, pv.variant_id, pv.current_revision_id
       FROM published_variants pv
      WHERE pv.shop_id = $1 AND pv.variant_id = $2
     RETURNING id, shop_id, variant_id, revision_id, created_at`,
    [input.shopId, input.variantId],
  )
  const row = result.rows[0]
  if (!row) throw new ShopperSessionError(404, { error: 'variant_not_published' })
  return {
    sessionId: row.id,
    shopId: row.shop_id,
    variantId: row.variant_id,
    revisionId: row.revision_id,
    createdAt: iso(row.created_at),
  }
}

// Reads one shopper session only within its URL scope and loads its own pinned
// revision with that revision's assets. It never consults the current pointer,
// so an existing session stays pinned to revision A after B is published. The
// public snapshot omits merchant-only review and publication metadata.
export async function readShopperSession(
  pool: Pool,
  input: ShopperSessionLocator,
): Promise<ShopperSessionSnapshot | undefined> {
  const result = await pool.query<ShopperSessionRow>(
    `SELECT id, shop_id, variant_id, revision_id, created_at
       FROM shopper_sessions
      WHERE id = $1::uuid AND shop_id = $2 AND variant_id = $3`,
    [input.sessionId, input.shopId, input.variantId],
  )
  const session = result.rows[0]
  if (!session) return undefined

  const revision = await readPublishedRevision(pool, {
    shopId: session.shop_id,
    variantId: session.variant_id,
    revisionId: session.revision_id,
  })
  if (!revision) throw new Error('The pinned revision for this shopper session is missing.')

  return {
    sessionId: session.id,
    shopId: session.shop_id,
    variantId: session.variant_id,
    createdAt: iso(session.created_at),
    revisionId: revision.revisionId,
    contentSha256: revision.contentSha256,
    assetsSha256: revision.assetsSha256,
    content: revision.content,
    assets: revision.assets,
    manifest: revision.manifest,
  }
}
