import { readFileSync } from 'node:fs'
import {
  SHOP_A,
  VARIANT_ID,
  sampleMarkAsset,
  sendHttp,
  testAsset,
  type HttpResponse,
  type TestAsset,
} from './review-fixtures.ts'
import {
  expectedManifest,
  sortedAssets,
  type PublicationSummaryResponse,
  type RevisionAssetResponse,
} from './revision-fixtures.ts'

export type ShopperSessionSnapshotResponse = {
  sessionId: string
  shopId: string
  variantId: string
  createdAt: string
  revisionId: string
  contentSha256: string
  assetsSha256: string
  content: Record<string, unknown>
  assets: RevisionAssetResponse[]
  manifest: Record<string, string>
}

export const shopperSessionSnapshotKeys = [
  'sessionId',
  'shopId',
  'variantId',
  'createdAt',
  'revisionId',
  'contentSha256',
  'assetsSha256',
  'content',
  'assets',
  'manifest',
]

const interLatinBytes = readFileSync(
  new URL('../../node_modules/@fontsource/inter/files/inter-latin-600-normal.woff', import.meta.url),
)
const interCyrillicBytes = readFileSync(
  new URL('../../node_modules/@fontsource/inter/files/inter-cyrillic-600-normal.woff', import.meta.url),
)

export function sessionFontV1(): TestAsset {
  return testAsset('fonts/Inter.woff', 'font/woff', interLatinBytes)
}

export function sessionFontV2(): TestAsset {
  return testAsset('fonts/Inter.woff', 'font/woff', interCyrillicBytes)
}

export function sessionAssetsA(): TestAsset[] {
  return [sessionFontV1(), sampleMarkAsset()]
}

export function sessionAssetsB(): TestAsset[] {
  return [sessionFontV2(), sampleMarkAsset()]
}

export function expectedShopperSessionSnapshot(input: {
  summary: PublicationSummaryResponse
  content: Record<string, unknown>
  assets: TestAsset[]
  sessionId: string
  createdAt: string
}): ShopperSessionSnapshotResponse {
  return {
    sessionId: input.sessionId,
    shopId: input.summary.shopId,
    variantId: input.summary.variantId,
    createdAt: input.createdAt,
    revisionId: input.summary.revisionId,
    contentSha256: input.summary.contentSha256,
    assetsSha256: input.summary.assetsSha256,
    content: input.content,
    assets: sortedAssets(input.assets),
    manifest: expectedManifest(input.assets),
  }
}

export function shopperSessionsPath(shopId = SHOP_A, variantId = VARIANT_ID): string {
  return `/shops/${encodeURIComponent(shopId)}/variants/${encodeURIComponent(variantId)}/shopper-sessions`
}

export function shopperSessionPath(sessionId: string, shopId = SHOP_A, variantId = VARIANT_ID): string {
  return `${shopperSessionsPath(shopId, variantId)}/${encodeURIComponent(sessionId)}`
}

export type OpenShopperSessionRequestOptions = {
  method?: string
  path?: string
  headers?: Record<string, string | string[]>
  body?: string | Buffer
  chunks?: Buffer[]
  declaredContentLength?: number
}

export function openShopperSessionRequest(
  baseUrl: string,
  options: OpenShopperSessionRequestOptions = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, options.path ?? shopperSessionsPath(), {
    method: options.method ?? 'POST',
    ...(options.headers === undefined ? {} : { headers: options.headers }),
    ...(options.body === undefined ? {} : { body: options.body }),
    ...(options.chunks === undefined ? {} : { chunks: options.chunks }),
    ...(options.declaredContentLength === undefined
      ? {}
      : { declaredContentLength: options.declaredContentLength }),
  })
}

export type ReadShopperSessionRequestOptions = {
  method?: string
  path?: string
  headers?: Record<string, string | string[]>
}

export function readShopperSessionRequest(
  baseUrl: string,
  sessionId: string,
  options: ReadShopperSessionRequestOptions = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, options.path ?? shopperSessionPath(sessionId), {
    method: options.method ?? 'GET',
    ...(options.headers === undefined ? {} : { headers: options.headers }),
  })
}
