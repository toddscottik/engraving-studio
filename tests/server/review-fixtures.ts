import { readFileSync } from 'node:fs'
import { request, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import template from '../../references/chainring/template.json' with { type: 'json' }
import type { MerchantAuth } from '../../server/auth.ts'
import { toItem } from '../../src/geometry/geometry.ts'
import type { Shape } from '../../src/geometry/surface.ts'
import type { MerchantDraft, StartingLayer } from '../../src/merchant/draft.ts'
import {
  createVariantCopy,
  reviewVariant,
  setVariantFinish,
  type MerchantVariant,
} from '../../src/merchant/variant.ts'
import { sha256Hex } from './helpers.ts'

export const SHOP_A = 'workshop-a'
export const SHOP_B = 'workshop-b'
export const VARIANT_ID = 'ring-56t'
export const OTHER_VARIANT_ID = 'ring-50t'
export const ACTOR_A = 'operator-mia'
export const ACTOR_B = 'operator-ben'
export const TOKEN_A = 'test-merchant-token-shop-a'
export const TOKEN_B = 'test-merchant-token-shop-b'
export const REVIEWED_AT = '2026-12-22T09:30:00.000Z'
export const EMPTY_MANIFEST_SHA256 = '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a'
export const EMPTY_BYTES_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

export const merchantAuth: MerchantAuth = new Map([
  [sha256Hex(TOKEN_A), { shopId: SHOP_A, actor: ACTOR_A }],
  [sha256Hex(TOKEN_B), { shopId: SHOP_B, actor: ACTOR_B }],
])

const blankPng = readFileSync(new URL('../fixtures/blank.png', import.meta.url))
const photoSrc = `data:image/png;base64,${blankPng.toString('base64')}`
const templatePixels = Object.values(template.calibration.holeCentersPx).map(([x, y]) => ({ x, y }))
const holes = templatePixels.map((pixel) => toItem([pixel.x, pixel.y], template.calibration))
const referenceMm = template.calibration.nominalDiameterMm

function circle(center: { x: number; y: number }, radius: number): Shape {
  return {
    kind: 'Circle',
    points: [{ ...center }, { x: center.x + radius, y: center.y }],
  }
}

function startingCaption(): StartingLayer {
  return {
    layer: {
      id: 'caption',
      type: 'text',
      text: 'ALPINE CLUB',
      color: '#F8F9FA',
      x: 0,
      y: -85,
      rotation: 0,
      size: 10,
      font: 'Inter',
      spacing: 0.4,
      curved: true,
      direction: 'up',
      radius: 85,
    },
    permissions: { move: true, rotate: true, resize: false, bend: true },
    caption: { required: true, maxLength: 18, fonts: ['Inter', 'Oswald', 'Roboto Slab'] },
  }
}

// A fresh valid merchant draft based on the chainring reference calibration.
// Dimensions stay in millimetres and provenance remains inside the preset.
export function sampleMerchantDraft(
  options: { variantId?: string; variantName?: string } = {},
): MerchantDraft {
  return {
    kind: 'merchant-draft',
    version: 1,
    units: 'mm',
    variant: {
      id: options.variantId ?? VARIANT_ID,
      name: options.variantName ?? 'PASS QUEST 56T four-bolt AERO',
    },
    face: { id: 'pictured-front', name: 'Pictured face' },
    surface: {
      photo: { name: 'reference.png', width: 1600, height: 1600, src: photoSrc },
      reference: { pixels: templatePixels.map((pixel) => ({ ...pixel })), mm: referenceMm },
      exclusions: [circle(holes[0], 5.12), circle(holes[1], 5.12)],
      clearance: 0.5,
    },
    sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
    startingLayers: [startingCaption()],
    fixedArt: [
      {
        id: 'fixed-mark',
        type: 'svg',
        name: 'Merchant mark',
        color: '#FFFFFF',
        rotation: 0,
        x: 0,
        y: -95,
        scale: 1,
        paths: ['M-10 -1H10V1H-10Z'],
        sourceSvg: '<svg><path d="M-10 -1H10V1H-10Z"/></svg>',
      },
    ],
    finishes: [
      { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
      { id: 'black', name: 'Black oxide', color: '#111111' },
    ],
    provenance: {
      boltCircleDiameter: {
        basis: 'published-specification',
        source: 'PASS QUEST 56T 110 BCD product listing',
        note: 'Nominal 110 mm bolt-circle diameter',
      },
      imageScale: {
        basis: 'photo-estimate',
        note: 'Circle fit to the four photographed hole centers, about 0.1904 mm/px',
      },
      allowedRegion: {
        basis: 'user-chosen',
        note: 'Merchant-selected ring sector 70–100 mm from −60° to +60°',
      },
      captionBaselineRadius: { basis: 'user-chosen', note: '85 mm baseline radius' },
      clearance: { basis: 'user-chosen', note: '0.5 mm edge clearance' },
    },
  }
}

export function unreviewedVariant(
  options: { draft?: MerchantDraft; finishId?: string } = {},
): MerchantVariant {
  const draft = options.draft ?? sampleMerchantDraft()
  return setVariantFinish(createVariantCopy(draft), options.finishId ?? 'satin')
}

export function reviewedVariant(
  options: {
    draft?: MerchantDraft
    finishId?: string
    reviewedBy?: string
    reviewedAt?: string
    reviewNote?: string
  } = {},
): MerchantVariant {
  const variant = unreviewedVariant(options)
  return reviewVariant(variant, {
    by: options.reviewedBy ?? 'Mia',
    at: options.reviewedAt ?? REVIEWED_AT,
    ...(options.reviewNote === undefined ? {} : { note: options.reviewNote }),
  })
}

// Expected normalized content for the documented variantContent contract:
// review metadata is excluded, while exact millimetre preset/provenance stay in.
export function expectedVariantContent(
  options: { draft?: MerchantDraft; finishId?: string } = {},
): Record<string, unknown> {
  return {
    kind: 'merchant-variant',
    version: 1,
    units: 'mm',
    preset: options.draft ?? sampleMerchantDraft(),
    finishId: options.finishId ?? 'satin',
  }
}

export type TestAsset = {
  name: string
  mediaType: string
  bytes: Buffer
  byteLength: number
  contentBase64: string
  sha256: string
}

export function testAsset(name: string, mediaType: string, bytes: string | Buffer): TestAsset {
  const buffer = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : Buffer.from(bytes)
  return {
    name,
    mediaType,
    bytes: buffer,
    byteLength: buffer.length,
    contentBase64: buffer.toString('base64'),
    sha256: sha256Hex(buffer),
  }
}

export function sampleFontAsset(name = 'fonts/Inter.ttf'): TestAsset {
  return testAsset(name, 'font/ttf', Buffer.from('exact-font-bytes-for-review'))
}

export function sampleMarkAsset(name = 'artwork/mark.svg'): TestAsset {
  return testAsset(name, 'image/svg+xml', Buffer.from('<svg><path d="M0 0h10v2H0z"/></svg>'))
}

export function assetPayload(asset: TestAsset): Record<string, string> {
  return { name: asset.name, mediaType: asset.mediaType, contentBase64: asset.contentBase64 }
}

export type ReviewBodyInput = {
  variant: unknown
  assets?: TestAsset[]
  note?: string
  shopId?: string
  variantId?: string
  extra?: Record<string, unknown>
}

export function reviewRequestBody(input: ReviewBodyInput): Record<string, unknown> {
  const body: Record<string, unknown> = { variant: input.variant }
  if (input.shopId !== undefined) body.shopId = input.shopId
  if (input.variantId !== undefined) body.variantId = input.variantId
  if (input.assets !== undefined) body.assets = input.assets.map(assetPayload)
  if (input.note !== undefined) body.note = input.note
  if (input.extra) Object.assign(body, input.extra)
  return body
}

export function reviewPath(shopId = SHOP_A, variantId = VARIANT_ID): string {
  return `/shops/${encodeURIComponent(shopId)}/variants/${encodeURIComponent(variantId)}/reviews`
}

export function authHeaders(token = TOKEN_A): Record<string, string> {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
}

export type HttpResponse = {
  status: number
  headers: IncomingHttpHeaders
  text: string
  body: unknown
}

export type HttpRequestOptions = {
  method?: string
  headers?: Record<string, string | string[]>
  body?: string | Buffer
  chunks?: Buffer[]
  declaredContentLength?: number
}

export function sendHttp(
  baseUrl: string,
  path: string,
  options: HttpRequestOptions = {},
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string | string[]> = { ...(options.headers ?? {}) }
    if (options.declaredContentLength !== undefined) {
      headers['content-length'] = String(options.declaredContentLength)
    }
    const req = request(
      `${baseUrl}${path}`,
      { method: options.method ?? 'GET', headers, agent: false },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let body: unknown
          try {
            body = text ? JSON.parse(text) : undefined
          } catch {
            body = text
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, body })
        })
      },
    )
    req.setTimeout(15_000, () => req.destroy(new Error('HTTP request timed out.')))
    req.on('error', reject)
    if (options.declaredContentLength !== undefined) {
      req.end()
    } else if (options.chunks) {
      for (const chunk of options.chunks) req.write(chunk)
      req.end()
    } else {
      req.end(options.body)
    }
  })
}

export function listenOnEphemeralPort(server: Server): Promise<string> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error)
    server.once('error', onError)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', onError)
      const address = server.address() as AddressInfo | string | null
      if (!address || typeof address === 'string') {
        reject(new Error('Expected the server to bind to a TCP address.'))
        return
      }
      resolve(`http://127.0.0.1:${address.port}`)
    })
  })
}

export function closeHttpServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error)
      else resolve()
    })
    server.closeAllConnections()
  })
}
