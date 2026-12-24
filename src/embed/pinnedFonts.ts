import { parse, type Font } from 'opentype.js'
import { fontNames, type FontName, type Fonts } from '../geometry/geometry.ts'
import { draftLayers } from '../merchant/draft.ts'
import type { MerchantVariant } from '../merchant/variant.ts'
import { shopperOfferedFonts } from '../shopper/rules.ts'

export class PinnedFontError extends Error {
  constructor(message = 'The pinned lettering fonts are unavailable.') {
    super(message)
    this.name = 'PinnedFontError'
  }
}

export class PinnedFontSecureContextError extends PinnedFontError {
  constructor() {
    super(
      'The pinned lettering fonts require a secure context (HTTPS or localhost) to verify their SHA-256 digests.',
    )
    this.name = 'PinnedFontSecureContextError'
  }
}

export type PinnedFontSessionData = {
  readonly assets: unknown
  readonly manifest: unknown
}

const fontFamilySlugs: Record<FontName, string> = {
  Inter: 'inter',
  'Roboto Slab': 'roboto-slab',
  Oswald: 'oswald',
  Caveat: 'caveat',
  'Playfair Display': 'playfair-display',
  'Russo One': 'russo-one',
  Pacifico: 'pacifico',
  'Roboto Mono': 'roboto-mono',
}

export const bundledFontSubsets = ['latin', 'cyrillic'] as const
export type BundledFontSubset = (typeof bundledFontSubsets)[number]

const sha256Pattern = /^[0-9a-f]{64}$/
const maximumFontBase64Length = 4 * 1024 * 1024

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function pinnedFontAssetName(family: FontName, subset: BundledFontSubset): string {
  return `fonts/bundled/${fontFamilySlugs[family]}/${subset}.woff`
}

// Mirror server/publication.ts requiredBundledFontFamilies in the browser:
// every bundled family used by a text layer, plus every family offered by the
// shared shopper offered-font resolver for each starting text caption. An
// empty/omitted caption.fonts offers every bundled family.
export function requiredPinnedFontFamilies(variant: MerchantVariant): FontName[] {
  const selected = new Set<FontName>()
  for (const layer of draftLayers(variant.preset)) {
    if (layer.type === 'text' && typeof layer.font === 'string') selected.add(layer.font)
  }
  for (const entry of variant.preset.startingLayers) {
    if (entry.layer.type !== 'text') continue
    for (const family of shopperOfferedFonts(entry)) selected.add(family)
  }
  return fontNames.filter((name) => selected.has(name))
}

function decodeBase64(value: unknown, name: string): Uint8Array {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > maximumFontBase64Length ||
    value.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(value)
  ) {
    throw new PinnedFontError(`The pinned lettering font ${name} is not valid base64.`)
  }
  let binary: string
  try {
    binary = atob(value)
  } catch {
    throw new PinnedFontError(`The pinned lettering font ${name} is not valid base64.`)
  }
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

async function verifyDigest(bytes: Uint8Array, expected: string, name: string): Promise<void> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle || typeof subtle.digest !== 'function') {
    throw new PinnedFontSecureContextError()
  }
  let digest: ArrayBuffer
  try {
    digest = await subtle.digest('SHA-256', bytes as unknown as BufferSource)
  } catch {
    throw new PinnedFontError(`The pinned lettering font ${name} could not be verified.`)
  }
  const view = new Uint8Array(digest)
  let actual = ''
  for (const byte of view) actual += byte.toString(16).padStart(2, '0')
  if (actual !== expected) {
    throw new PinnedFontError(`The pinned lettering font ${name} did not match its manifest digest.`)
  }
}

// Parse the pinned revision's own WOFF font assets from a shopper session
// snapshot. Only the revision's assets are used; the active editor bundle is
// never consulted. Missing, mismatched, malformed or unsupported font faces
// fail closed with PinnedFontError.
export async function parsePinnedRevisionFonts(
  variant: MerchantVariant,
  snapshot: PinnedFontSessionData,
): Promise<Fonts> {
  if (!isRecord(snapshot) || !Array.isArray(snapshot.assets) || !isRecord(snapshot.manifest)) {
    throw new PinnedFontError('The pinned lettering fonts are missing from this session.')
  }
  const manifest = snapshot.manifest
  for (const [name, digest] of Object.entries(manifest)) {
    if (typeof digest !== 'string' || !sha256Pattern.test(digest)) {
      throw new PinnedFontError(`The pinned font manifest entry ${name} is invalid.`)
    }
  }

  const assets = new Map<string, Record<string, unknown>>()
  for (const entry of snapshot.assets) {
    if (!isRecord(entry) || typeof entry.name !== 'string' || entry.name.length === 0) {
      throw new PinnedFontError('A pinned session asset is malformed.')
    }
    if (assets.has(entry.name)) {
      throw new PinnedFontError(`The pinned session has a duplicate asset ${entry.name}.`)
    }
    assets.set(entry.name, entry)
  }

  const fonts: Fonts = {}
  for (const family of requiredPinnedFontFamilies(variant)) {
    const faces: Font[] = []
    for (const subset of bundledFontSubsets) {
      const name = pinnedFontAssetName(family, subset)
      const asset = assets.get(name)
      if (!asset) {
        throw new PinnedFontError(`The pinned lettering font ${name} is missing.`)
      }
      if (asset.mediaType !== 'font/woff') {
        throw new PinnedFontError(`The pinned lettering font ${name} has an unsupported media type.`)
      }
      const sha256 = asset.sha256
      const byteLength = asset.byteLength
      if (typeof sha256 !== 'string' || !sha256Pattern.test(sha256)) {
        throw new PinnedFontError(`The pinned lettering font ${name} has an invalid digest.`)
      }
      if (manifest[name] !== sha256) {
        throw new PinnedFontError(`The pinned lettering font ${name} does not match the manifest.`)
      }
      if (
        typeof byteLength !== 'number' ||
        !Number.isInteger(byteLength) ||
        byteLength <= 4 ||
        byteLength > 3 * 1024 * 1024
      ) {
        throw new PinnedFontError(`The pinned lettering font ${name} has an invalid byte length.`)
      }
      const bytes = decodeBase64(asset.contentBase64, name)
      if (bytes.byteLength !== byteLength) {
        throw new PinnedFontError(`The pinned lettering font ${name} has an invalid byte length.`)
      }
      if (bytes[0] !== 0x77 || bytes[1] !== 0x4f || bytes[2] !== 0x46 || bytes[3] !== 0x46) {
        throw new PinnedFontError(`The pinned lettering font ${name} is not a WOFF container.`)
      }
      await verifyDigest(bytes, sha256, name)
      let parsed: Font
      try {
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        parsed = parse(buffer as ArrayBuffer)
      } catch {
        throw new PinnedFontError(`The pinned lettering font ${name} could not be parsed.`)
      }
      faces.push(parsed)
    }
    fonts[family] = faces
  }
  return fonts
}
