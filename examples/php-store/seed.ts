import template from '../../references/chainring/template.json' with { type: 'json' }
import type { MerchantDraft } from '../../src/merchant/draft.ts'
import {
  createVariantCopy,
  reviewVariant,
  setVariantFinish,
  type MerchantVariant,
} from '../../src/merchant/variant.ts'

// Publish one reviewed sample variant for the PHP storefront example.
// Usage: MERCHANT_TOKEN=... [SERVICE_URL=...] [SHOP_ID=...] [VARIANT_ID=...] \
//        node --experimental-strip-types examples/php-store/seed.ts
// The token is read from the environment only; never commit it.

const serviceUrl = (process.env.SERVICE_URL ?? 'http://127.0.0.1:3001').replace(/\/+$/, '')
const shopId = process.env.SHOP_ID ?? 'workshop-a'
const variantId = process.env.VARIANT_ID ?? 'ring-56t'
const token = process.env.MERCHANT_TOKEN ?? ''
if (!token) {
  throw new Error('Set MERCHANT_TOKEN to a merchant bearer token configured for this shop.')
}

const pixels = Object.values(template.calibration.holeCentersPx).map(([x, y]) => ({ x, y }))
const draft: MerchantDraft = {
  kind: 'merchant-draft',
  version: 1,
  units: 'mm',
  variant: { id: variantId, name: 'PASS QUEST 56T four-bolt AERO' },
  face: { id: 'pictured-front', name: 'Pictured face' },
  surface: {
    reference: { pixels, mm: template.calibration.nominalDiameterMm },
    exclusions: [],
    clearance: 0.5,
  },
  sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
  startingLayers: [
    {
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
    },
  ],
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
      note: 'Nominal 110 mm bolt-circle diameter from the reference notes.',
    },
    imageScale: {
      basis: 'photo-estimate',
      note: 'Circle fit to the four photographed hole centers.',
    },
    captionBaselineRadius: { basis: 'user-chosen', note: '85 mm baseline radius' },
    clearance: { basis: 'user-chosen', note: '0.5 mm edge clearance' },
  },
}

function safeErrorCode(text: string): string {
  try {
    const body = JSON.parse(text) as { error?: unknown }
    return typeof body.error === 'string' ? body.error : 'http_error'
  } catch {
    return 'http_error'
  }
}

async function post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch(serviceUrl + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`Service returned ${response.status} (${safeErrorCode(text)}).`)
  }
  return JSON.parse(text) as Record<string, unknown>
}

const variant: MerchantVariant = reviewVariant(setVariantFinish(createVariantCopy(draft), 'satin'), {
  by: 'Storefront example seed',
  at: new Date().toISOString(),
})
const encodedShop = encodeURIComponent(shopId)
const encodedVariant = encodeURIComponent(variantId)
const base = `/shops/${encodedShop}/variants/${encodedVariant}`

const review = await post(`${base}/reviews`, { variant })
const publication = await post(`${base}/publications`, { variant })
console.log(
  `Published ${shopId}/${variantId} revision ${String(publication.revisionId)} from review ${String(review.reviewId)}.`,
)
