import { parse as parseFont } from 'opentype.js'
import type { BundledFontBundle } from '../../server/fonts.ts'
import { bundledFontAssetName } from '../../server/fonts.ts'
import { variantContent } from '../../server/publication.ts'
import type { PinnedRevisionData, ShopperSubmissionRequest } from '../../server/submissions.ts'
import type { Caption, Fonts, Layer } from '../../src/geometry/geometry.ts'
import type {
  CaptionRules,
  LayerPermissions,
  MerchantDraft,
  StartingLayer,
} from '../../src/merchant/draft.ts'
import type { MerchantVariant } from '../../src/merchant/variant.ts'
import { validateShopperSubmission, type ShopperSubmission } from '../../src/shopper/fit.ts'
import { applyShopperEdit, createShopperSession, type ShopperSession } from '../../src/shopper/session.ts'
import { expectedChangedInterFontAsset, expectedEffectiveAssets } from './font-fixtures.ts'
import { sortByCodeUnits } from './helpers.ts'
import {
  SHOP_A,
  VARIANT_ID,
  reviewedVariant,
  sampleMerchantDraft,
  sendHttp,
  type HttpResponse,
  type TestAsset,
} from './review-fixtures.ts'

export const fixtureSessionId = '11111111-2222-4333-8444-555555555555'
export const fixtureRevisionId = '22222222-3333-4444-8555-666666666666'
export const fixtureSubmissionId = '33333333-4444-4555-8666-777777777777'

export const rawNfdName = 'Cafe\u0301 56'
export const rawNfcName = 'Caf\u00e9 56'

export const submissionSnapshotKeys = [
  'submissionId',
  'shopId',
  'variantId',
  'sessionId',
  'revisionId',
  'targetLayerId',
  'name',
  'finishId',
  'finish',
  'createdAt',
  'contentSha256',
  'content',
  'preview',
  'fit',
]

export function submissionDraft(
  mutate: (draft: MerchantDraft, caption: Caption, entry: StartingLayer) => void = () => {},
): MerchantDraft {
  const draft = sampleMerchantDraft()
  const entry = draft.startingLayers[0]
  if (!entry || entry.layer.type !== 'text') {
    throw new Error('Fixture must contain a starting text caption.')
  }
  mutate(draft, entry.layer, entry)
  return draft
}

export function submissionVariant(
  draft: MerchantDraft = submissionDraft(),
  finishId = 'satin',
): MerchantVariant {
  return reviewedVariant({ draft, finishId })
}

export function pinnedRevisionDataFromAssets(
  content: unknown,
  assets: readonly TestAsset[],
): PinnedRevisionData {
  const sorted = sortByCodeUnits(assets, (asset) => asset.name)
  return {
    content,
    assets: sorted.map((asset) => ({
      name: asset.name,
      sha256: asset.sha256,
      byteLength: asset.byteLength,
      mediaType: asset.mediaType,
      bytes: asset.bytes,
    })),
    manifest: Object.fromEntries(sorted.map((asset) => [asset.name, asset.sha256])),
    mediaTypes: Object.fromEntries(sorted.map((asset) => [asset.name, asset.mediaType])),
  }
}

export function pinnedRevisionData(
  variant: MerchantVariant,
  callerAssets: readonly TestAsset[] = [],
): PinnedRevisionData {
  return pinnedRevisionDataFromAssets(variantContent(variant), expectedEffectiveAssets(variant, callerAssets))
}

export function changedInterFontAssets(assets: readonly TestAsset[]): TestAsset[] {
  const replacements = new Map([
    [bundledFontAssetName('Inter', 'latin'), expectedChangedInterFontAsset('latin')],
    [bundledFontAssetName('Inter', 'cyrillic'), expectedChangedInterFontAsset('cyrillic')],
  ])
  return sortByCodeUnits(
    assets.map((asset) => replacements.get(asset.name) ?? asset),
    (asset) => asset.name,
  )
}

export function changedInterRevisionData(
  variant: MerchantVariant,
  callerAssets: readonly TestAsset[] = [],
): PinnedRevisionData {
  const assets = changedInterFontAssets(expectedEffectiveAssets(variant, callerAssets))
  return pinnedRevisionDataFromAssets(variantContent(variant), assets)
}

export function changedInterFontBundle(base: BundledFontBundle): BundledFontBundle {
  const latin = expectedChangedInterFontAsset('latin')
  const cyrillic = expectedChangedInterFontAsset('cyrillic')
  const fonts = {
    ...base.fonts,
    Inter: [
      parseFont(Uint8Array.from(latin.bytes).buffer),
      parseFont(Uint8Array.from(cyrillic.bytes).buffer),
    ],
  }
  const assets = base.assets
    .map((asset) => {
      if (asset.family !== 'Inter') return { ...asset, bytes: Buffer.from(asset.bytes) }
      const changed = asset.subset === 'latin' ? latin : cyrillic
      return {
        ...asset,
        bytes: Buffer.from(changed.bytes),
        sha256: changed.sha256,
        byteLength: changed.byteLength,
      }
    })
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  return { fonts, assets }
}

export function submissionBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sessionId: fixtureSessionId,
    revisionId: fixtureRevisionId,
    targetLayerId: 'caption',
    name: 'ALPINE',
    finishId: 'satin',
    edits: [],
    ...overrides,
  }
}

export function submissionCreatePath(
  sessionId = fixtureSessionId,
  shopId = SHOP_A,
  variantId = VARIANT_ID,
): string {
  return `/shops/${encodeURIComponent(shopId)}/variants/${encodeURIComponent(
    variantId,
  )}/shopper-sessions/${encodeURIComponent(sessionId)}/submissions`
}

export function submissionReadPath(
  sessionId: string,
  submissionId: string,
  shopId = SHOP_A,
  variantId = VARIANT_ID,
): string {
  return `${submissionCreatePath(sessionId, shopId, variantId)}/${encodeURIComponent(submissionId)}`
}

export type SubmissionHttpOptions = {
  method?: string
  path?: string
  headers?: Record<string, string | string[]>
  body?: string | Buffer
  chunks?: Buffer[]
  declaredContentLength?: number
}

export function postSubmissionRequest(
  baseUrl: string,
  body: unknown,
  options: SubmissionHttpOptions = {},
): Promise<HttpResponse> {
  const rawBody =
    options.body !== undefined
      ? options.body
      : options.chunks !== undefined
        ? undefined
        : JSON.stringify(body)
  return sendHttp(baseUrl, options.path ?? submissionCreatePath(), {
    method: options.method ?? 'POST',
    headers: options.headers ?? { 'content-type': 'application/json' },
    ...(rawBody === undefined ? {} : { body: rawBody }),
    ...(options.chunks === undefined ? {} : { chunks: options.chunks }),
    ...(options.declaredContentLength === undefined
      ? {}
      : { declaredContentLength: options.declaredContentLength }),
  })
}

export type ReadSubmissionHttpOptions = {
  method?: string
  path?: string
  headers?: Record<string, string | string[]>
}

export function readSubmissionRequest(
  baseUrl: string,
  sessionId: string,
  submissionId: string,
  options: ReadSubmissionHttpOptions = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, options.path ?? submissionReadPath(sessionId, submissionId), {
    method: options.method ?? 'GET',
    ...(options.headers === undefined ? {} : { headers: options.headers }),
  })
}

export function applyRequestAsBrowser(
  variant: MerchantVariant,
  request: ShopperSubmissionRequest,
): ShopperSession {
  let session = createShopperSession(variant)
  for (const edit of request.edits) session = applyShopperEdit(session, edit)
  session = applyShopperEdit(session, {
    type: 'wording',
    layerId: request.targetLayerId,
    text: request.name,
  })
  session = applyShopperEdit(session, { type: 'finish', finishId: request.finishId })
  return session
}

export function browserValidateRequest(
  variant: MerchantVariant,
  request: ShopperSubmissionRequest,
  fonts: Fonts,
): ShopperSubmission {
  const session = applyRequestAsBrowser(variant, request)
  return validateShopperSubmission(session, {
    fonts,
    nameLayerId: request.targetLayerId,
    name: request.name,
  })
}

export function longNameFixture(): {
  variant: MerchantVariant
  revision: PinnedRevisionData
  shortName: string
  longName: string
} {
  const draft = submissionDraft((current, caption, entry) => {
    caption.size = 12
    entry.caption = {
      required: true,
      maxLength: 64,
      fonts: ['Inter', 'Oswald', 'Roboto Slab'],
    }
    current.sector = { inner: 83, outer: 100, angle: 0, sweep: 120 }
  })
  const variant = reviewedVariant({ draft })
  return {
    variant,
    revision: pinnedRevisionData(variant),
    shortName: 'ALPINE',
    longName: 'ALPINE CLUB gjpqy RACING TEAM',
  }
}

export function exclusionDrawingFixture(): {
  variant: MerchantVariant
  revision: PinnedRevisionData
} {
  const draft = submissionDraft((current, _caption, entry) => {
    entry.caption = {
      required: true,
      maxLength: 18,
      fonts: ['Inter', 'Oswald', 'Roboto Slab'],
    }
    current.sector = { inner: 40, outer: 110, angle: 0, sweep: 180 }
    current.startingLayers.push({
      layer: {
        id: 'sketch',
        type: 'drawing',
        name: 'Sketch',
        color: '#FFFFFF',
        rotation: 0,
        x: 30,
        y: -80,
        scale: 1,
        pen: 3,
        lines: [
          [
            { x: -8, y: 0 },
            { x: 8, y: 0 },
          ],
        ],
      },
      permissions: { move: true, rotate: false, resize: true, bend: false },
    })
    current.surface.exclusions.push({
      kind: 'Circle',
      points: [
        { x: 30, y: -80 },
        { x: 32.5, y: -80 },
      ],
    })
  })
  const variant = reviewedVariant({ draft })
  return { variant, revision: pinnedRevisionData(variant) }
}

export function editableLayersFixture(): {
  variant: MerchantVariant
  revision: PinnedRevisionData
} {
  const draft = submissionDraft((current, _caption, entry) => {
    entry.permissions = { move: true, rotate: true, resize: true, bend: true }
    entry.caption = {
      required: true,
      maxLength: 18,
      fonts: ['Inter', 'Oswald', 'Roboto Slab'],
    }
    const mark: Layer = {
      id: 'mark',
      type: 'svg',
      name: 'Editable mark',
      color: '#FFFFFF',
      rotation: 0,
      x: 0,
      y: -85,
      scale: 1,
      paths: ['M-5 -1H5V1H-5Z'],
    }
    const sketch: Layer = {
      id: 'sketch',
      type: 'drawing',
      name: 'Sketch',
      color: '#FFFFFF',
      rotation: 0,
      x: 30,
      y: -80,
      scale: 1,
      pen: 2,
      lines: [
        [
          { x: -4, y: 0 },
          { x: 4, y: 0 },
        ],
      ],
    }
    const permissions: LayerPermissions = { move: true, rotate: true, resize: true, bend: false }
    current.startingLayers.push({ layer: mark, permissions }, { layer: sketch, permissions })
  })
  const variant = reviewedVariant({ draft })
  return { variant, revision: pinnedRevisionData(variant) }
}

export const allPermissionsOff: LayerPermissions = {
  move: false,
  rotate: false,
  resize: false,
  bend: false,
}

export function lockedFixture(): {
  variant: MerchantVariant
  revision: PinnedRevisionData
} {
  const draft = submissionDraft((current, _caption, entry) => {
    entry.permissions = { ...allPermissionsOff }
    entry.caption = {
      required: true,
      maxLength: 18,
      fonts: ['Inter', 'Oswald', 'Roboto Slab'],
    } satisfies CaptionRules
    const sketch: Layer = {
      id: 'sketch',
      type: 'drawing',
      name: 'Locked sketch',
      color: '#FFFFFF',
      rotation: 0,
      x: 30,
      y: -80,
      scale: 1,
      pen: 2,
      lines: [
        [
          { x: -4, y: 0 },
          { x: 4, y: 0 },
        ],
      ],
    }
    current.startingLayers.push({
      layer: sketch,
      permissions: { ...allPermissionsOff, bend: true },
    })
  })
  const variant = reviewedVariant({ draft })
  return { variant, revision: pinnedRevisionData(variant) }
}

export function machineFixture(kind: 'unknown' | 'inside' | 'outside'): {
  variant: MerchantVariant
  revision: PinnedRevisionData
} {
  const draft = submissionDraft((current) => {
    if (kind === 'inside') {
      current.markingField = { x: 0, y: -88, width: 80, height: 40, mode: 'fixed' }
    } else if (kind === 'outside') {
      current.markingField = { x: 80, y: 0, width: 10, height: 10, mode: 'fixed' }
    }
  })
  const variant = reviewedVariant({ draft })
  return { variant, revision: pinnedRevisionData(variant) }
}
