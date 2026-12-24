import { createHash } from 'node:crypto'
import { parse } from 'opentype.js'
import { fontNames, type FontName, type Fonts } from '../src/geometry/geometry.ts'
import { bundledFontAssetName, bundledFontSubsets } from './fonts.ts'

export type PinnedRevisionAsset = {
  name: string
  sha256: string
  byteLength: number
  mediaType: string
  bytes: Uint8Array
}

export type PinnedRevisionFontInput = {
  families: Iterable<FontName>
  assets: readonly PinnedRevisionAsset[]
  manifest: Readonly<Record<string, string>>
  mediaTypes: Readonly<Record<string, string>>
}

export class PinnedRevisionFontError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PinnedRevisionFontError'
  }
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasWoffMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x46
}

function parseFace(bytes: Uint8Array, name: string) {
  if (!hasWoffMagic(bytes)) {
    throw new PinnedRevisionFontError(
      `Pinned revision font ${name} could not be parsed: not a WOFF container.`,
    )
  }
  try {
    const font = parse(Uint8Array.from(bytes).buffer)
    if (!font || !(font.unitsPerEm > 0) || !(font.numGlyphs > 0)) {
      throw new Error('Font metadata is incomplete.')
    }
    return font
  } catch (error) {
    throw new PinnedRevisionFontError(
      `Pinned revision font ${name} could not be parsed: ${
        error instanceof Error ? error.message : 'invalid WOFF bytes'
      }`,
    )
  }
}

// Resolves the bundled WOFF faces required by a submission strictly from the
// pinned revision's own immutable asset bytes and sealed manifest/media_types
// maps. It never falls back to the active node_modules bundle, so later bundle
// changes cannot alter validation of an older revision. Missing, mismatched,
// digest-invalid or unparsable faces throw PinnedRevisionFontError so callers
// fail closed without writing a submission.
export function resolvePinnedRevisionFonts(input: PinnedRevisionFontInput): Fonts {
  if (!isRecord(input.manifest) || !isRecord(input.mediaTypes)) {
    throw new PinnedRevisionFontError('Pinned revision reference maps are not objects.')
  }
  const requested = new Set(input.families)
  const selected = fontNames.filter((family) => requested.has(family))
  if (selected.length === 0) return {}

  const byName = new Map<string, PinnedRevisionAsset>()
  for (const asset of input.assets) {
    if (byName.has(asset.name)) {
      throw new PinnedRevisionFontError(`Pinned revision has duplicate asset ${asset.name}.`)
    }
    byName.set(asset.name, asset)
  }

  const fonts: Partial<Record<FontName, ReturnType<typeof parse>[]>> = {}
  for (const family of selected) {
    const faces: ReturnType<typeof parse>[] = []
    for (const subset of bundledFontSubsets) {
      const name = bundledFontAssetName(family, subset)
      const digest = input.manifest[name]
      if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) {
        throw new PinnedRevisionFontError(`Pinned revision is missing the sealed digest for ${name}.`)
      }
      const mediaType = input.mediaTypes[name]
      if (mediaType !== 'font/woff') {
        throw new PinnedRevisionFontError(
          `Pinned revision ${name} does not have the sealed font/woff media type.`,
        )
      }
      const asset = byName.get(name)
      if (!asset) {
        throw new PinnedRevisionFontError(`Pinned revision is missing asset ${name}.`)
      }
      if (asset.sha256 !== digest || asset.mediaType !== mediaType) {
        throw new PinnedRevisionFontError(
          `Pinned revision asset ${name} does not match its sealed manifest/media_types.`,
        )
      }
      if (asset.byteLength !== asset.bytes.length || asset.bytes.length === 0) {
        throw new PinnedRevisionFontError(`Pinned revision asset ${name} has an invalid byte length.`)
      }
      if (sha256Hex(asset.bytes) !== digest) {
        throw new PinnedRevisionFontError(
          `Pinned revision asset ${name} bytes do not match the sealed digest.`,
        )
      }
      faces.push(parseFace(asset.bytes, name))
    }
    fonts[family] = faces
  }
  return fonts as Fonts
}
