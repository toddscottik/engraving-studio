import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { Pool } from 'pg'
import { checkDatabase, closeDatabase, createDatabase } from '../../server/db.ts'
import { loadBundledFonts } from '../../server/fonts.ts'
import type { BundledFontBundle } from '../../server/fonts.ts'
import { createService } from '../../server/http.ts'
import { runMigrations } from '../../server/migrate.ts'
import type { Fonts } from '../../src/geometry/geometry.ts'
import type { MerchantDraft } from '../../src/merchant/draft.ts'
import type { MerchantVariant } from '../../src/merchant/variant.ts'
import {
  SHOP_A,
  TOKEN_A,
  VARIANT_ID,
  assetPayload,
  authHeaders,
  closeHttpServer,
  expectedVariantContent,
  listenOnEphemeralPort,
  merchantAuth,
  reviewPath,
  reviewedVariant,
  sampleMarkAsset,
  sampleMerchantDraft,
  sendHttp,
  testAsset,
  type HttpResponse,
  type TestAsset,
} from './review-fixtures.ts'
import { requireIntegrationDatabaseUrl } from './helpers.ts'

export type RevisionAssetMetadataResponse = {
  name: string
  sha256: string
  byteLength: number
  mediaType: string
}

export type RevisionAssetResponse = RevisionAssetMetadataResponse & {
  contentBase64: string
}

export type RecordedReviewResponse = {
  reviewId: string
  shopId: string
  variantId: string
  reviewer: string
  reviewedAt: string
  note?: string
  contentSha256: string
  assetsSha256: string
  assets: RevisionAssetMetadataResponse[]
  manifest: Record<string, string>
}

export type PublicationSummaryResponse = {
  revisionId: string
  shopId: string
  variantId: string
  reviewId: string
  publishedBy: string
  publishedAt: string
  contentSha256: string
  assetsSha256: string
  assets: RevisionAssetMetadataResponse[]
  manifest: Record<string, string>
}

export type RevisionSnapshotResponse = Omit<PublicationSummaryResponse, 'assets'> & {
  content: Record<string, unknown>
  assets: RevisionAssetResponse[]
}

export type RevisionService = {
  url: string
  errors: string[]
  server: Server
  close: () => Promise<void>
}

export type RevisionSchema = {
  schema: string
  url: string
  createPool: () => Pool
  cleanup: () => Promise<void>
}

const connectionTimeoutMillis = 10_000

function quotedSchema(schema: string): string {
  return `"${schema.replaceAll('"', '""')}"`
}

// Creates a unique temporary schema without owning a long-lived pool, so a
// test can close and reopen pools while verifying persistent snapshots.
export async function createRevisionSchema(prefix: string): Promise<RevisionSchema> {
  const url = requireIntegrationDatabaseUrl()
  const cleaned = prefix
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
  const safePrefix = (cleaned || 't3').slice(0, 20)
  const schema = `engraving_test_${safePrefix}_${randomBytes(6).toString('hex')}`
  const admin = createDatabase(url, { connectionTimeoutMillis })
  try {
    await admin.query(`CREATE SCHEMA ${quotedSchema(schema)}`)
  } catch (error) {
    await closeDatabase(admin).catch(() => undefined)
    throw error
  }
  let cleanedUp = false
  const cleanup = async (): Promise<void> => {
    if (cleanedUp) return
    cleanedUp = true
    let cleanupError: unknown
    try {
      await admin.query(`DROP SCHEMA IF EXISTS ${quotedSchema(schema)} CASCADE`)
    } catch (error) {
      cleanupError = error
    }
    try {
      await closeDatabase(admin)
    } catch (error) {
      cleanupError ??= error
    }
    if (cleanupError) throw cleanupError
  }
  return {
    schema,
    url,
    createPool: () =>
      createDatabase(url, {
        options: `-c search_path=${schema}`,
        connectionTimeoutMillis,
      }),
    cleanup,
  }
}

let fontsPromise: Promise<Fonts> | undefined

export function bundledFonts(): Promise<Fonts> {
  fontsPromise ??= loadBundledFonts()
  return fontsPromise
}

export async function openRevisionService(
  pool: Pool,
  options: { fontBundle?: BundledFontBundle } = {},
): Promise<RevisionService> {
  const errors: string[] = []
  const server = createService({
    checkDatabase: () => checkDatabase(pool),
    pool,
    merchantAuth,
    ...(options.fontBundle === undefined ? {} : { fontBundle: options.fontBundle }),
    ...(options.fontBundle === undefined ? { fonts: await bundledFonts() } : {}),
    logger: {
      info: () => {},
      error: (message) => {
        errors.push(message)
      },
    },
  })
  const url = await listenOnEphemeralPort(server)
  return { url, errors, server, close: () => closeHttpServer(server) }
}

export async function withRevisionEnvironment(
  prefix: string,
  run: (context: { schema: RevisionSchema; pool: Pool; baseUrl: string; errors: string[] }) => Promise<void>,
): Promise<void> {
  const schema = await createRevisionSchema(prefix)
  const pool = schema.createPool()
  let service: RevisionService | undefined
  try {
    await runMigrations(pool)
    service = await openRevisionService(pool)
    await run({ schema, pool, baseUrl: service.url, errors: service.errors })
  } finally {
    if (service) await service.close().catch(() => undefined)
    await closeDatabase(pool).catch(() => undefined)
    await schema.cleanup()
  }
}

export function variantA(): MerchantVariant {
  return reviewedVariant()
}

export function variantBDraft(): MerchantDraft {
  const draft = sampleMerchantDraft()
  const caption = draft.startingLayers[0].layer
  if (caption.type !== 'text') throw new Error('Fixture must contain a text caption.')
  caption.text = 'ALPINE CREW'
  return draft
}

export function variantB(): MerchantVariant {
  return reviewedVariant({ draft: variantBDraft(), finishId: 'black' })
}

export function expectedContentA(): Record<string, unknown> {
  return expectedVariantContent()
}

export function expectedContentB(): Record<string, unknown> {
  return expectedVariantContent({ draft: variantBDraft(), finishId: 'black' })
}

export function fontAssetV1(): TestAsset {
  return testAsset('fonts/Inter.ttf', 'font/ttf', Buffer.from('Inter WOFF version 1 bytes'))
}

export function fontAssetV2(): TestAsset {
  return testAsset('fonts/Inter.ttf', 'font/ttf', Buffer.from('Inter WOFF version 2 bytes, updated'))
}

export function extraMarkAsset(): TestAsset {
  return testAsset('artwork/extra.svg', 'image/svg+xml', Buffer.from('<svg><path d="M0 0h8v2H0z"/></svg>'))
}

export function assetsA(): TestAsset[] {
  return [fontAssetV1(), sampleMarkAsset()]
}

export function assetsB(): TestAsset[] {
  return [fontAssetV2(), extraMarkAsset(), sampleMarkAsset()]
}

export function expectedManifest(assets: TestAsset[]): Record<string, string> {
  return Object.fromEntries(
    assets
      .map((asset) => [asset.name, asset.sha256] as const)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  )
}

export function sortedAssets(assets: TestAsset[]): RevisionAssetResponse[] {
  return [...assets]
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    .map((asset) => ({
      name: asset.name,
      sha256: asset.sha256,
      byteLength: asset.byteLength,
      mediaType: asset.mediaType,
      contentBase64: asset.contentBase64,
    }))
}

export function expectedRevisionSnapshot(input: {
  summary: PublicationSummaryResponse
  content: Record<string, unknown>
  assets: TestAsset[]
}): RevisionSnapshotResponse {
  return {
    revisionId: input.summary.revisionId,
    shopId: input.summary.shopId,
    variantId: input.summary.variantId,
    reviewId: input.summary.reviewId,
    publishedBy: input.summary.publishedBy,
    publishedAt: input.summary.publishedAt,
    contentSha256: input.summary.contentSha256,
    assetsSha256: input.summary.assetsSha256,
    content: input.content,
    assets: sortedAssets(input.assets),
    manifest: expectedManifest(input.assets),
  }
}

export function publicationPath(shopId = SHOP_A, variantId = VARIANT_ID): string {
  return `/shops/${encodeURIComponent(shopId)}/variants/${encodeURIComponent(variantId)}/publications`
}

export function revisionPath(revisionId: string, shopId = SHOP_A, variantId = VARIANT_ID): string {
  return `/shops/${encodeURIComponent(shopId)}/variants/${encodeURIComponent(variantId)}/revisions/${encodeURIComponent(revisionId)}`
}

export type PublicationBodyOptions = {
  reviewId?: string
  shopId?: string
  variantId?: string
  note?: string
  extra?: Record<string, unknown>
}

export function publicationRequestBody(
  variant: unknown,
  assets: TestAsset[] | undefined,
  options: PublicationBodyOptions = {},
): Record<string, unknown> {
  const body: Record<string, unknown> = { variant }
  if (options.shopId !== undefined) body.shopId = options.shopId
  if (options.variantId !== undefined) body.variantId = options.variantId
  if (options.reviewId !== undefined) body.reviewId = options.reviewId
  if (assets !== undefined) body.assets = assets.map(assetPayload)
  if (options.note !== undefined) body.note = options.note
  if (options.extra) Object.assign(body, options.extra)
  return body
}

export function postReviewRequest(
  baseUrl: string,
  body: unknown,
  options: { token?: string; path?: string } = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, options.path ?? reviewPath(), {
    method: 'POST',
    headers: authHeaders(options.token ?? TOKEN_A),
    body: JSON.stringify(body),
  })
}

export function postPublicationRequest(
  baseUrl: string,
  body: unknown,
  options: { token?: string; path?: string } = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, options.path ?? publicationPath(), {
    method: 'POST',
    headers: authHeaders(options.token ?? TOKEN_A),
    body: JSON.stringify(body),
  })
}

export function getRevisionRequest(
  baseUrl: string,
  revisionId: string,
  options: { token?: string; path?: string } = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, options.path ?? revisionPath(revisionId), {
    method: 'GET',
    headers: { authorization: `Bearer ${options.token ?? TOKEN_A}` },
  })
}

export function assertJsonResponse(response: HttpResponse, status: number): void {
  assert.equal(response.status, status, response.text)
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'], 'no-store')
}
