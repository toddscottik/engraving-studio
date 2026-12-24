import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Artwork, Caption, Drawing, FontName } from '../src/geometry/geometry.ts'
import { pinnedFontAssetName, requiredPinnedFontFamilies } from '../src/embed/pinnedFonts.ts'
import type { CaptionRules, LayerPermissions, MerchantDraft, StartingLayer } from '../src/merchant/draft.ts'
import {
  createVariantCopy,
  reviewVariant,
  setVariantFinish,
  type MerchantVariant,
} from '../src/merchant/variant.ts'

const template = JSON.parse(readFileSync('references/chainring/template.json', 'utf8')) as {
  calibration: {
    holeCentersPx: Record<string, [number, number]>
    nominalDiameterMm: number
  }
}
const holePixels = Object.values(template.calibration.holeCentersPx)

const photoCache = new Map<string, NonNullable<MerchantDraft['surface']['photo']>>()

export function fixturePhoto(name: 'blank.png' | 'chainring.png') {
  const cached = photoCache.get(name)
  if (cached) return structuredClone(cached)
  const bytes = readFileSync(`tests/fixtures/${name}`)
  const photo = {
    name,
    src: 'data:image/png;base64,' + bytes.toString('base64'),
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  }
  photoCache.set(name, photo)
  return structuredClone(photo)
}

export function calibratedSurface(
  image: 'blank.png' | 'chainring.png' = 'blank.png',
): MerchantDraft['surface'] {
  return {
    photo: fixturePhoto(image),
    reference: {
      pixels: holePixels.map(([x, y]) => ({ x, y })),
      mm: template.calibration.nominalDiameterMm,
    },
    exclusions: [],
    clearance: 0,
  }
}

export function permissions(overrides: Partial<LayerPermissions> = {}): LayerPermissions {
  return { move: false, rotate: false, resize: false, bend: false, ...overrides }
}

export function captionRules(maxLength = 32, fonts: FontName[] = ['Inter'], required = false): CaptionRules {
  return { required, maxLength, fonts }
}

export function captionLayer(id: string, overrides: Partial<Caption> = {}): Caption {
  return {
    id,
    type: 'text',
    text: 'ALPINE CLUB',
    color: '#F8F9FA',
    x: 0,
    y: -85,
    rotation: 0,
    size: 10,
    font: 'Inter',
    spacing: 0.4,
    curved: false,
    direction: 'up',
    radius: 85,
    ...overrides,
  }
}

export function svgLayer(id: string, overrides: Partial<Artwork> = {}): Artwork {
  return {
    id,
    type: 'svg',
    name: 'Mark',
    color: '#E6B46F',
    x: 0,
    y: -72,
    rotation: 0,
    scale: 1,
    paths: ['M-12 -3H12V3H-12Z'],
    ...overrides,
  }
}

export function drawingLayer(id: string, overrides: Partial<Drawing> = {}): Drawing {
  return {
    id,
    type: 'drawing',
    name: 'Sketch',
    color: '#E6B46F',
    x: 20,
    y: -95,
    rotation: 0,
    scale: 1,
    pen: 2,
    lines: [
      [
        { x: -4, y: 0 },
        { x: 4, y: 0 },
      ],
    ],
    ...overrides,
  }
}

export function starting(
  layer: Caption | Artwork | Drawing,
  allowed: LayerPermissions = permissions(),
  rules?: CaptionRules,
): StartingLayer {
  return {
    layer,
    permissions: { ...allowed },
    ...(rules ? { caption: { ...rules, fonts: [...rules.fonts] } } : {}),
  }
}

export function merchantDraft(overrides: Partial<MerchantDraft> = {}): MerchantDraft {
  return {
    kind: 'merchant-draft',
    version: 1,
    units: 'mm',
    variant: { id: 'shopper-56t', name: 'Shopper 56T' },
    face: { id: 'pictured-front', name: 'Pictured face' },
    surface: calibratedSurface(),
    sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
    markingField: { x: 0, y: 0, width: 200, height: 200, mode: 'fixed' },
    startingLayers: [],
    fixedArt: [],
    finishes: [],
    provenance: {},
    ...overrides,
  }
}

// Mirrors the e2e chainring draft but only depends on pure src modules so Node
// unit tests and Playwright can share the same baseline variant.
export function chainringDraft(overrides: Partial<MerchantDraft> = {}): MerchantDraft {
  return merchantDraft({
    surface: calibratedSurface('chainring.png'),
    sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE', curved: true, direction: 'up', radius: 85 }),
        permissions({ move: true }),
        captionRules(6, ['Inter', 'Oswald'], true),
      ),
    ],
    finishes: [
      { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
      { id: 'black', name: 'Black oxide', color: '#111111' },
    ],
    ...overrides,
  })
}

export function variantFromDraft(
  draft: MerchantDraft = chainringDraft(),
  finishId = 'satin',
): MerchantVariant {
  return reviewVariant(setVariantFinish(createVariantCopy(draft), finishId), {
    by: 'Embed test',
    at: '2026-12-24T12:00:00.000Z',
  })
}

export function draftVariant(draft: MerchantDraft, finishId = 'satin'): MerchantVariant {
  return {
    kind: 'merchant-variant',
    version: 1,
    units: 'mm',
    preset: draft,
    finishId,
    review: { status: 'unreviewed' },
  }
}

export function layeredDraft(overrides: Partial<MerchantDraft> = {}): MerchantDraft {
  return merchantDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE', curved: true, radius: 85 }),
        permissions({ move: true, rotate: true, resize: true, bend: true }),
        captionRules(18, ['Inter', 'Oswald', 'Roboto Slab'], true),
      ),
      starting(
        captionLayer('subtitle', { text: 'CLUB', x: 20, y: -100, size: 8 }),
        permissions({ move: true }),
        captionRules(18, ['Inter', 'Oswald']),
      ),
      starting(
        svgLayer('mark', { x: 0, y: -90, paths: ['M-5 -1H5V1H-5Z'] }),
        permissions({ move: true, rotate: true, resize: true }),
      ),
      starting(drawingLayer('sketch', { x: 30, y: -80 }), permissions({ move: true, resize: true })),
    ],
    finishes: [
      { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
      { id: 'black', name: 'Black oxide', color: '#111111' },
    ],
    ...overrides,
  })
}

type FontSource = {
  packageName: string
  weight: string
  alternateWeight: string
}

const pinnedFontSources: Record<FontName, FontSource> = {
  Inter: { packageName: 'inter', weight: '600', alternateWeight: '400' },
  'Roboto Slab': { packageName: 'roboto-slab', weight: '600', alternateWeight: '400' },
  Oswald: { packageName: 'oswald', weight: '600', alternateWeight: '400' },
  Caveat: { packageName: 'caveat', weight: '600', alternateWeight: '400' },
  'Playfair Display': { packageName: 'playfair-display', weight: '400', alternateWeight: '500' },
  'Russo One': { packageName: 'russo-one', weight: '400', alternateWeight: '400' },
  Pacifico: { packageName: 'pacifico', weight: '400', alternateWeight: '400' },
  'Roboto Mono': { packageName: 'roboto-mono', weight: '400', alternateWeight: '400' },
}

export type PinnedFontAsset = {
  name: string
  mediaType: 'font/woff'
  sha256: string
  byteLength: number
  contentBase64: string
}

const fontFileCache = new Map<string, { bytes: Buffer; sha256: string; contentBase64: string }>()

function readPinnedFontFile(family: FontName, subset: 'latin' | 'cyrillic', alternate: boolean) {
  const source = pinnedFontSources[family]
  const weight = alternate ? source.alternateWeight : source.weight
  const filename = `${source.packageName}-${subset}-${weight}-normal.woff`
  const path = `node_modules/@fontsource/${source.packageName}/files/${filename}`
  const cached = fontFileCache.get(path)
  if (cached) return cached
  const bytes = readFileSync(path)
  const entry = {
    bytes,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    contentBase64: bytes.toString('base64'),
  }
  fontFileCache.set(path, entry)
  return entry
}

// Build the pinned session asset list/manifest the same way a published
// session snapshot does: required used+offered families, both subsets, exact
// WOFF bytes and digests.
export function pinnedFontSessionDataForFamilies(
  families: readonly FontName[],
  options: { alternateFamily?: FontName } = {},
): { assets: PinnedFontAsset[]; manifest: Record<string, string> } {
  const assets: PinnedFontAsset[] = []
  for (const family of families) {
    for (const subset of ['latin', 'cyrillic'] as const) {
      const file = readPinnedFontFile(family, subset, options.alternateFamily === family)
      assets.push({
        name: pinnedFontAssetName(family, subset),
        mediaType: 'font/woff',
        sha256: file.sha256,
        byteLength: file.bytes.length,
        contentBase64: file.contentBase64,
      })
    }
  }
  assets.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  return {
    assets,
    manifest: Object.fromEntries(assets.map((asset) => [asset.name, asset.sha256])),
  }
}

export function pinnedFontSessionData(
  variant: MerchantVariant,
  options: { alternateFamily?: FontName } = {},
): { assets: PinnedFontAsset[]; manifest: Record<string, string> } {
  return pinnedFontSessionDataForFamilies(requiredPinnedFontFamilies(variant), options)
}
