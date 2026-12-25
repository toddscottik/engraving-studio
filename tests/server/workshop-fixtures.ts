import { parseMerchantVariant } from '../../src/project/variant.ts'
import { validateShopperSubmission, type ShopperBlocker } from '../../src/shopper/fit.ts'
import { resolvePinnedRevisionFonts } from '../../server/pinnedFonts.ts'
import { assetsDigest, contentDigest, sha256Hex, usedBundledFontFamilies } from '../../server/publication.ts'
import {
  parseShopperSubmissionRequest,
  prepareShopperSubmission,
  type PreparedShopperSubmission,
  type PinnedRevisionData,
} from '../../server/submissions.ts'
import { buildFit, buildSubmissionPreview } from '../../server/submissionProjection.ts'
import { createShopperSession } from '../../src/shopper/session.ts'
import { createShopperSubmissionSnapshot } from '../../src/shopper/submission.ts'
import type { MerchantVariant } from '../../src/merchant/variant.ts'
import { SHOP_A, VARIANT_ID, testAsset, type TestAsset } from './review-fixtures.ts'
import {
  fixtureRevisionId,
  fixtureSessionId,
  fixtureSubmissionId,
  pinnedRevisionData,
  submissionBody,
  submissionVariant,
} from './submission-fixtures.ts'

export const workshopRevisionAt = '2026-12-30T12:05:00.000Z'
export const workshopMarkAsset = () =>
  testAsset('artwork/mark.svg', 'image/svg+xml', Buffer.from('<svg><path d="M0 0h10v2H0z"/></svg>'))

export type WorkshopFixtureOptions = {
  orderLineId?: string
  variant?: MerchantVariant
  callerAssets?: readonly TestAsset[]
  submissionId?: string
  sessionId?: string
  revisionId?: string
  targetLayerId?: string
  name?: string
  finishId?: string
  edits?: readonly Record<string, unknown>[]
  publishedBy?: string
  publishedAt?: string
}

export function archivedRevisionFromData(
  data: PinnedRevisionData,
  options: {
    shopId?: string
    variantId?: string
    revisionId?: string
    publishedBy?: string
    publishedAt?: string
  } = {},
) {
  const manifest = { ...data.manifest }
  return {
    revisionId: options.revisionId ?? fixtureRevisionId,
    shopId: options.shopId ?? SHOP_A,
    variantId: options.variantId ?? VARIANT_ID,
    content: structuredClone(data.content),
    contentSha256: contentDigest(data.content),
    assetsSha256: assetsDigest(manifest),
    manifest,
    mediaTypes: { ...data.mediaTypes },
    publishedBy: options.publishedBy ?? 'operator-mia',
    publishedAt: options.publishedAt ?? workshopRevisionAt,
    assets: data.assets.map((asset) => ({
      name: asset.name,
      sha256: asset.sha256,
      mediaType: asset.mediaType,
      bytes: Buffer.from(asset.bytes),
      byteLength: asset.byteLength,
    })),
  }
}

export function revisionFromVariant(
  variant: MerchantVariant,
  callerAssets: readonly TestAsset[] = [],
  options: { revisionId?: string; variantId?: string; shopId?: string } = {},
) {
  return archivedRevisionFromData(pinnedRevisionData(variant, callerAssets), options)
}

export function cloneRevision(revision: ReturnType<typeof archivedRevisionFromData>) {
  return {
    ...revision,
    content: structuredClone(revision.content),
    manifest: { ...revision.manifest },
    mediaTypes: { ...revision.mediaTypes },
    assets: revision.assets.map((asset) => ({
      ...asset,
      bytes: asset.bytes === null ? null : Buffer.from(asset.bytes),
    })),
  }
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

export function storedSubmissionFromPrepared(
  prepared: PreparedShopperSubmission,
  options: {
    shopId?: string
    variantId?: string
    submissionId?: string
    sessionId?: string
    revisionId?: string
    name?: string
    createdAt?: string | null
  } = {},
): WorkshopStoredSubmission {
  return {
    submissionId: (options.submissionId ?? fixtureSubmissionId).toLowerCase(),
    shopId: options.shopId ?? SHOP_A,
    variantId: options.variantId ?? VARIANT_ID,
    sessionId: (options.sessionId ?? fixtureSessionId).toLowerCase(),
    revisionId: (options.revisionId ?? fixtureRevisionId).toLowerCase(),
    targetLayerId: prepared.targetLayerId,
    name: options.name ?? prepared.name,
    finishId: prepared.finishId,
    finish: structuredClone(prepared.finish),
    content: structuredClone(prepared.content),
    contentSha256: prepared.contentSha256,
    preview: structuredClone(prepared.preview),
    fit: structuredClone(prepared.fit),
    createdAt: options.createdAt === undefined ? '2026-12-30T12:30:00.000Z' : options.createdAt,
  }
}

export function workshopLineFixture(options: WorkshopFixtureOptions = {}) {
  const variant = options.variant ?? submissionVariant()
  const variantId = variant.preset.variant.id
  const revisionId = options.revisionId ?? fixtureRevisionId
  const sessionId = options.sessionId ?? fixtureSessionId
  const submissionId = options.submissionId ?? fixtureSubmissionId
  const callerAssets = options.callerAssets ?? []
  const revision = revisionFromVariant(variant, callerAssets, { revisionId, variantId })
  const request = parseShopperSubmissionRequest(
    submissionBody({
      sessionId,
      revisionId,
      targetLayerId: options.targetLayerId ?? 'caption',
      name: options.name ?? 'ALPINE',
      finishId: options.finishId ?? 'satin',
      edits: [...(options.edits ?? [])],
    }),
  )
  const prepared = prepareShopperSubmission({
    request,
    revision: pinnedRevisionData(variant, callerAssets),
  })
  const submission = storedSubmissionFromPrepared(prepared, {
    variantId,
    submissionId,
    sessionId,
    revisionId,
    name: options.name ?? prepared.name,
  })
  const binding = {
    orderLineId: options.orderLineId ?? 'line-a',
    submissionId: submissionId.toLowerCase(),
    variantId,
    sessionId: sessionId.toLowerCase(),
    revisionId: revisionId.toLowerCase(),
  }
  return { variant, binding, submission, revision, prepared }
}

// Builds a shape-valid stored submission whose content fails shared item
// validation (for example an over-limit caption) while storing projection
// values that match the recomputation so only item_fit_invalid is reported.
export function invalidItemFitFixture(options: { variant?: MerchantVariant; name: string }) {
  const variant = options.variant ?? submissionVariant()
  const fixture = workshopLineFixture({ variant })
  const content = structuredClone(fixture.submission.content) as {
    preset: { startingLayers: Array<{ layer: Record<string, unknown> }> }
  }
  const entry = content.preset.startingLayers.find((candidate) => candidate.layer.id === 'caption')
  if (!entry) throw new Error('Fixture must contain a caption layer.')
  entry.layer.text = options.name
  const parsed = parseMerchantVariant(content)
  const fonts = resolvePinnedRevisionFonts({
    families: usedBundledFontFamilies(parsed),
    assets: fixture.revision.assets,
    manifest: fixture.revision.manifest,
    mediaTypes: fixture.revision.mediaTypes,
  })
  const session = createShopperSession(parsed)
  const validation = validateShopperSubmission(session, {
    fonts,
    nameLayerId: 'caption',
    name: options.name,
  })
  if (validation.valid) throw new Error('Invalid item-fit fixture unexpectedly validates.')
  const blockers: ShopperBlocker[] = validation.blockers
  const fit = buildFit(parsed.preset, validation, blockers)
  const snapshot = createShopperSubmissionSnapshot(session, {
    nameLayerId: 'caption',
    name: options.name,
  })
  const preview = buildSubmissionPreview({
    targetLayerId: 'caption',
    name: options.name,
    placement: snapshot.placement,
    validation,
  })
  return {
    ...fixture,
    submission: {
      ...fixture.submission,
      name: options.name,
      content,
      contentSha256: contentDigest(content),
      preview,
      fit,
    },
  }
}

export function rehashRevision(
  revision: ReturnType<typeof archivedRevisionFromData>,
  assetName: string,
  replacement: { bytes: Buffer; mediaType?: string },
) {
  const next = cloneRevision(revision)
  const digest = sha256Hex(replacement.bytes)
  const target = next.assets.find((asset) => asset.name === assetName)
  if (!target) throw new Error(`Missing fixture asset ${assetName}`)
  target.sha256 = digest
  target.bytes = Buffer.from(replacement.bytes)
  target.byteLength = replacement.bytes.length
  if (replacement.mediaType !== undefined) target.mediaType = replacement.mediaType
  next.manifest[assetName] = digest
  if (replacement.mediaType !== undefined) next.mediaTypes[assetName] = replacement.mediaType
  next.assetsSha256 = assetsDigest(next.manifest)
  return next
}
