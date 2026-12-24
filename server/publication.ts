import { createHash } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import { fontNames, type FontName, type Fonts } from '../src/geometry/geometry.ts'
import { draftLayers } from '../src/merchant/draft.ts'
import { publicationEligibility, type MerchantVariant } from '../src/merchant/variant.ts'
import { MerchantVariantError, parseMerchantVariant } from '../src/project/variant.ts'
import { shopperOfferedFonts } from '../src/shopper/rules.ts'
import {
  bundledFontAssetPrefix,
  loadBundledFontBundle,
  selectBundledFontAssets,
  type BundledFontAsset,
  type BundledFontBundle,
} from './fonts.ts'
import {
  findInvalidPersistedText,
  isUrlSafeIdentifier,
  isWellFormedPersistedText,
  maximumIdentifierLength,
} from './identifiers.ts'

export const maxRequestBodyBytes = 16 * 1024 * 1024
const maximumAssets = 200
const maximumNoteLength = 1000
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function hasControlCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

export type RequestIssue = {
  path: string
  message: string
}

export class PublicationRequestError extends Error {
  readonly statusCode: number
  readonly code: string
  readonly responseBody: Record<string, unknown>

  constructor(statusCode: number, responseBody: Record<string, unknown>) {
    const code = typeof responseBody.error === 'string' ? responseBody.error : 'request_failed'
    super(code)
    this.name = 'PublicationRequestError'
    this.statusCode = statusCode
    this.code = code
    this.responseBody = responseBody
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalidRequest(issues: RequestIssue[]): PublicationRequestError {
  return new PublicationRequestError(400, { error: 'invalid_request', issues })
}

function forbidden(): PublicationRequestError {
  return new PublicationRequestError(403, { error: 'forbidden' })
}

export function sha256Hex(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

// Matches src/merchant/variant.ts canonicalization and tests/server/helpers.ts:
// sorted object keys, omitted undefined properties and null for undefined array
// entries. Values come from parsed JSON so primitives are JSON-representable.
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => (entry === undefined ? 'null' : canonicalJson(entry))).join(',')}]`
  }
  if (isRecord(value)) {
    const entries = Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
    return `{${entries.join(',')}}`
  }
  const encoded = JSON.stringify(value)
  if (encoded === undefined) throw new Error('Value cannot be represented as canonical JSON.')
  return encoded
}

export function contentDigest(content: unknown): string {
  return sha256Hex(canonicalJson(content))
}

export function assetsDigest(manifest: Readonly<Record<string, string>>): string {
  return sha256Hex(canonicalJson(manifest))
}

export type VariantContent = Pick<MerchantVariant, 'kind' | 'version' | 'units' | 'preset' | 'finishId'>

// Review metadata is server-owned and deliberately excluded from the content
// digest so equivalent reviewed copies have the same content identity.
export function variantContent(variant: MerchantVariant): VariantContent {
  return {
    kind: variant.kind,
    version: variant.version,
    units: variant.units,
    preset: variant.preset,
    finishId: variant.finishId,
  }
}

export function variantContentDigest(variant: MerchantVariant): string {
  return contentDigest(variantContent(variant))
}

// Every bundled family currently used by a text layer in fixed art or starting
// layers. Custom-font captions use their embedded outlines.
export function usedBundledFontFamilies(variant: MerchantVariant): FontName[] {
  const selected = new Set<FontName>()
  for (const layer of draftLayers(variant.preset)) {
    if (layer.type === 'text' && typeof layer.font === 'string') selected.add(layer.font)
  }
  return fontNames.filter((name) => selected.has(name))
}

// Deterministic selection of bundled fonts required to reproduce and edit a
// variant: every bundled family used by a text layer plus every family offered
// by the shared shopper offered-font resolver for each starting text caption.
// An empty/omitted caption.fonts offers every bundled family. Both latin and
// cyrillic subsets are included for each selected family.
export function requiredBundledFontFamilies(variant: MerchantVariant): FontName[] {
  const selected = new Set<FontName>(usedBundledFontFamilies(variant))
  for (const entry of variant.preset.startingLayers) {
    if (entry.layer.type !== 'text') continue
    for (const family of shopperOfferedFonts(entry)) selected.add(family)
  }
  return fontNames.filter((name) => selected.has(name))
}

function trimmedLabel(value: string): boolean {
  return value.trim() === value && value.length > 0 && value.length <= 256 && !hasControlCharacters(value)
}

const assetNameSchema = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => trimmedLabel(value) && isWellFormedPersistedText(value), {
    message:
      'Asset names must be trimmed, well-formed Unicode, non-empty, at most 256 characters and have no control or NUL characters.',
  })
const mediaTypeSchema = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (value) =>
      value.trim() === value &&
      value.length > 0 &&
      !hasControlCharacters(value) &&
      isWellFormedPersistedText(value),
    {
      message:
        'Asset mediaType must be trimmed, well-formed Unicode, non-empty, at most 200 characters and have no control or NUL characters.',
    },
  )

// Stack-safe canonical standard base64 validation for large assets. Avoids a
// backtracking regular expression that can overflow the stack on multi-megabyte
// inputs while still requiring padded canonical standard base64.
function isCanonicalBase64(value: string): boolean {
  if (value.length === 0) return true
  if (value.length % 4 !== 0) return false
  let padding = 0
  if (value.endsWith('==')) padding = 2
  else if (value.endsWith('=')) padding = 1
  const dataLength = value.length - padding
  for (let index = 0; index < dataLength; index++) {
    const code = value.charCodeAt(index)
    const valid =
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      (code >= 0x30 && code <= 0x39) ||
      code === 0x2b ||
      code === 0x2f
    if (!valid) return false
  }
  for (let index = dataLength; index < value.length; index++) {
    if (value.charCodeAt(index) !== 0x3d) return false
  }
  return Buffer.from(value, 'base64').toString('base64') === value
}

const base64Schema = z.string().refine(isCanonicalBase64, {
  message: 'Asset contentBase64 must be canonical standard base64.',
})
const identifierSchema = z.string().max(maximumIdentifierLength).refine(isUrlSafeIdentifier, {
  message:
    'Shop and variant identifiers must be 1-200 URL-safe ASCII characters (letters, digits, dot, underscore, tilde or hyphen) and not dot-only.',
})
const noteSchema = z
  .string()
  .trim()
  .max(maximumNoteLength)
  .refine(isWellFormedPersistedText, {
    message: 'Note must be valid UTF-16 Unicode without NUL characters.',
  })
  .optional()

const reviewAssetSchema = z.strictObject({
  name: assetNameSchema,
  mediaType: mediaTypeSchema,
  contentBase64: base64Schema,
})
export type ReviewAssetInput = z.infer<typeof reviewAssetSchema>

export const reviewRequestSchema = z.strictObject({
  shopId: identifierSchema.optional(),
  variantId: identifierSchema.optional(),
  variant: z.unknown(),
  assets: z
    .array(reviewAssetSchema)
    .max(maximumAssets)
    .default(() => []),
  note: noteSchema,
})

export const publicationRequestSchema = z.strictObject({
  shopId: identifierSchema.optional(),
  variantId: identifierSchema.optional(),
  reviewId: z.string().regex(uuidPattern, { message: 'reviewId must be a UUID.' }).optional(),
  variant: z.unknown(),
  assets: z
    .array(reviewAssetSchema)
    .max(maximumAssets)
    .default(() => []),
  // Accepted for clients reusing a review payload; publication ignores it.
  note: noteSchema,
})

export type PreparedAsset = {
  name: string
  mediaType: string
  bytes: Buffer
  sha256: string
  byteLength: number
}

export type PreparedVariantReview = {
  variant: MerchantVariant
  content: VariantContent
  contentSha256: string
  assets: PreparedAsset[]
  manifest: Record<string, string>
  assetsSha256: string
  note?: string
}

export type ReviewScope = {
  shopId: string
  variantId: string
}

export type PrepareReviewOptions = {
  fonts?: Fonts
  fontBundle?: BundledFontBundle
  scope?: ReviewScope
}

function zodIssues(error: z.ZodError): RequestIssue[] {
  return error.issues.slice(0, 50).map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }))
}

function prepareAssets(
  input: ReviewAssetInput[],
  bundledAssets: readonly BundledFontAsset[],
): PreparedAsset[] {
  const requiredByName = new Map(bundledAssets.map((asset) => [asset.name, asset]))
  const serverAssets: PreparedAsset[] = [...bundledAssets]
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    .map((asset) => ({
      name: asset.name,
      mediaType: asset.mediaType,
      bytes: asset.bytes,
      sha256: asset.sha256,
      byteLength: asset.byteLength,
    }))

  const assets: PreparedAsset[] = []
  const seenInputNames = new Set<string>()

  for (let index = 0; index < input.length; index++) {
    const asset = input[index]
    if (seenInputNames.has(asset.name)) {
      throw invalidRequest([
        { path: `assets.${index}.name`, message: 'Asset names must be unique within a review.' },
      ])
    }
    seenInputNames.add(asset.name)
    const bytes = Buffer.from(asset.contentBase64, 'base64')
    const sha256 = sha256Hex(bytes)

    if (asset.name.startsWith(bundledFontAssetPrefix)) {
      const required = requiredByName.get(asset.name)
      if (!required) {
        throw invalidRequest([
          {
            path: `assets.${index}.name`,
            message:
              'Asset names under fonts/bundled/ are reserved for required server-resolved bundled font assets.',
          },
        ])
      }
      if (required.mediaType !== asset.mediaType || !required.bytes.equals(bytes)) {
        throw invalidRequest([
          {
            path: `assets.${index}`,
            message: `Asset ${asset.name} conflicts with the server-resolved bundled font bytes or mediaType.`,
          },
        ])
      }
      // Exact duplicate of a required server-resolved font: deduplicate and let
      // the deterministic server asset list add it below.
      continue
    }

    assets.push({
      name: asset.name,
      mediaType: asset.mediaType,
      bytes,
      sha256,
      byteLength: bytes.length,
    })
  }

  for (const asset of serverAssets) {
    assets.push(asset)
  }
  return assets
}

function buildManifest(assets: PreparedAsset[]): Record<string, string> {
  const entries = assets
    .map((asset) => [asset.name, asset.sha256] as const)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  return Object.fromEntries(entries)
}

export function mediaTypesFromAssets(assets: readonly PreparedAsset[]): Record<string, string> {
  const entries = assets
    .map((asset) => [asset.name, asset.mediaType] as const)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  return Object.fromEntries(entries)
}

function assertBodyScope(body: unknown, scope: ReviewScope | undefined): void {
  if (!scope || !isRecord(body)) return
  // Valid identifier mismatches are forbidden before schema checks (preserving
  // scope-before-validation priority). Invalid identifiers fall through to the
  // request schema so they return 400 invalid_request instead of 403.
  if (typeof body.shopId === 'string' && isUrlSafeIdentifier(body.shopId) && body.shopId !== scope.shopId) {
    throw forbidden()
  }
  if (
    typeof body.variantId === 'string' &&
    isUrlSafeIdentifier(body.variantId) &&
    body.variantId !== scope.variantId
  ) {
    throw forbidden()
  }
}

async function prepareSnapshotPayload(
  request: { variant: unknown; assets: ReviewAssetInput[] },
  options: PrepareReviewOptions = {},
): Promise<PreparedVariantReview> {
  let variant: MerchantVariant
  try {
    variant = parseMerchantVariant(request.variant)
  } catch (error) {
    if (!(error instanceof MerchantVariantError)) throw error
    throw new PublicationRequestError(400, { error: 'invalid_variant', message: error.message })
  }

  const content = variantContent(variant)
  const invalidTextPath = findInvalidPersistedText(content)
  if (invalidTextPath !== undefined) {
    throw new PublicationRequestError(400, {
      error: 'invalid_variant',
      message: `The merchant variant contains a NUL character or ill-formed UTF-16 text at ${invalidTextPath}.`,
    })
  }

  const identityId = variant.preset.variant.id
  if (identityId.length > 0 && !isUrlSafeIdentifier(identityId)) {
    throw new PublicationRequestError(400, {
      error: 'invalid_variant',
      message:
        'The variant identity id must be a URL-safe identifier: 1-200 ASCII letters, digits, dot, underscore, tilde or hyphen, and not dot-only.',
    })
  }

  if (options.scope && identityId.length > 0 && identityId !== options.scope.variantId) {
    throw forbidden()
  }

  const bundle = options.fontBundle ?? (await loadBundledFontBundle())
  const fonts = options.fonts ?? bundle.fonts
  const eligibility = publicationEligibility(variant, { fonts })
  if (!eligibility.eligible) {
    throw new PublicationRequestError(422, {
      error: 'publication_ineligible',
      blockers: eligibility.blockers,
      advisories: eligibility.advisories,
    })
  }

  const families = requiredBundledFontFamilies(variant)
  const bundledAssets = selectBundledFontAssets(bundle, families)
  const assets = prepareAssets(request.assets, bundledAssets)
  const manifest = buildManifest(assets)
  return {
    variant,
    content,
    contentSha256: contentDigest(content),
    assets,
    manifest,
    assetsSha256: assetsDigest(manifest),
  }
}

// Validates a review payload exactly as the editor does, enforces server-side
// publication eligibility and computes the canonical content and asset digests.
// It performs no database access and rejects mismatched scopes with 403.
export async function prepareVariantReview(
  body: unknown,
  options: PrepareReviewOptions = {},
): Promise<PreparedVariantReview> {
  assertBodyScope(body, options.scope)

  const parsed = reviewRequestSchema.safeParse(body)
  if (!parsed.success) throw invalidRequest(zodIssues(parsed.error))
  const request = parsed.data
  const prepared = await prepareSnapshotPayload(request, options)
  const note = request.note ? request.note : undefined
  return note === undefined ? prepared : { ...prepared, note }
}

export type PreparedVariantPublication = PreparedVariantReview & {
  reviewId?: string
}

// Applies the same scope, request, variant and eligibility rules as a review
// before publication looks up the existing server-recorded review.
export async function prepareVariantPublication(
  body: unknown,
  options: PrepareReviewOptions = {},
): Promise<PreparedVariantPublication> {
  assertBodyScope(body, options.scope)

  const parsed = publicationRequestSchema.safeParse(body)
  if (!parsed.success) throw invalidRequest(zodIssues(parsed.error))
  const request = parsed.data
  const prepared = await prepareSnapshotPayload(request, options)
  return request.reviewId === undefined ? prepared : { ...prepared, reviewId: request.reviewId }
}

export type RecordedAsset = {
  name: string
  sha256: string
  byteLength: number
  mediaType: string
}

export type RecordedReview = {
  reviewId: string
  shopId: string
  variantId: string
  reviewer: string
  reviewedAt: string
  note?: string
  contentSha256: string
  assetsSha256: string
  assets: RecordedAsset[]
  manifest: Record<string, string>
}

export type RecordVariantReviewInput = {
  shopId: string
  variantId: string
  actor: string
  prepared: PreparedVariantReview
}

export async function ensureAsset(client: PoolClient, shopId: string, asset: PreparedAsset): Promise<void> {
  const inserted = await client.query(
    `INSERT INTO assets (shop_id, sha256, bytes, byte_length)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (shop_id, sha256) DO NOTHING`,
    [shopId, asset.sha256, asset.bytes, asset.byteLength],
  )
  if ((inserted.rowCount ?? 0) > 0) return
  const existing = await client.query<{
    bytes: Buffer
    byte_length: number
  }>('SELECT bytes, byte_length FROM assets WHERE shop_id = $1 AND sha256 = $2', [shopId, asset.sha256])
  const row = existing.rows[0]
  const bytes = row ? (Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes)) : undefined
  if (!row || !bytes || !bytes.equals(asset.bytes) || row.byte_length !== asset.byteLength) {
    throw new PublicationRequestError(409, { error: 'asset_conflict' })
  }
}

// Acquires/checks each distinct content digest in deterministic SHA-256 order to
// avoid unique-index deadlocks when concurrent requests submit the same assets
// in opposite order. Response and manifest order still follow prepared.assets.
export async function ensureAssets(
  client: PoolClient,
  shopId: string,
  assets: readonly PreparedAsset[],
): Promise<void> {
  const unique = new Map<string, PreparedAsset>()
  for (const asset of assets) {
    if (!unique.has(asset.sha256)) unique.set(asset.sha256, asset)
  }
  const ordered = [...unique.values()].sort((left, right) =>
    left.sha256 < right.sha256 ? -1 : left.sha256 > right.sha256 ? 1 : 0,
  )
  for (const asset of ordered) {
    await ensureAsset(client, shopId, asset)
  }
}

// Records a server-owned review for a shop and variant. All rows are written in
// one transaction; validation errors happen before this function and database
// failures roll back assets, scope rows, the review and its manifest together.
// Published tables are never modified here.
export async function recordVariantReview(
  pool: Pool,
  input: RecordVariantReviewInput,
): Promise<RecordedReview> {
  const { shopId, variantId, actor, prepared } = input
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('INSERT INTO shops (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [shopId])
    await client.query(
      'INSERT INTO variants (shop_id, id) VALUES ($1, $2) ON CONFLICT (shop_id, id) DO NOTHING',
      [shopId, variantId],
    )

    await ensureAssets(client, shopId, prepared.assets)

    const reviewResult = await client.query<{
      id: string
      reviewed_at: Date | string
    }>(
      `INSERT INTO variant_reviews
         (shop_id, variant_id, content_sha256, assets_sha256, manifest, media_types, reviewer, note)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)
       RETURNING id, reviewed_at`,
      [
        shopId,
        variantId,
        prepared.contentSha256,
        prepared.assetsSha256,
        JSON.stringify(prepared.manifest),
        JSON.stringify(mediaTypesFromAssets(prepared.assets)),
        actor,
        prepared.note ?? null,
      ],
    )
    const review = reviewResult.rows[0]
    if (!review) throw new Error('The review row was not returned.')

    for (const asset of prepared.assets) {
      await client.query(
        `INSERT INTO review_assets
           (review_id, shop_id, variant_id, asset_name, asset_sha256, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [review.id, shopId, variantId, asset.name, asset.sha256, asset.mediaType],
      )
    }

    await client.query('COMMIT')
    const reviewedAt =
      review.reviewed_at instanceof Date
        ? review.reviewed_at.toISOString()
        : new Date(review.reviewed_at).toISOString()
    return {
      reviewId: review.id,
      shopId,
      variantId,
      reviewer: actor,
      reviewedAt,
      ...(prepared.note === undefined ? {} : { note: prepared.note }),
      contentSha256: prepared.contentSha256,
      assetsSha256: prepared.assetsSha256,
      assets: prepared.assets.map((asset) => ({
        name: asset.name,
        sha256: asset.sha256,
        byteLength: asset.byteLength,
        mediaType: asset.mediaType,
      })),
      manifest: prepared.manifest,
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
