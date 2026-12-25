import { readFileSync } from 'node:fs'
import { Font, Glyph, Path } from 'opentype.js'
import { fontNames, type FontName } from '../../src/geometry/geometry.ts'
import { draftLayers } from '../../src/merchant/draft.ts'
import type { MerchantVariant } from '../../src/merchant/variant.ts'
import { shopperOfferedFonts } from '../../src/shopper/rules.ts'
import { testAsset, type TestAsset } from './review-fixtures.ts'

// Use a parseable font so the rejection exercises the WOFF container check.
export function createOpenTypeFontFixture(): Buffer {
  const path = new Path()
  path.moveTo(0, 0)
  path.lineTo(250, 700)
  path.lineTo(500, 0)
  path.close()
  const font = new Font({
    familyName: 'Submission Test',
    styleName: 'Regular',
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    createdTimestamp: 0,
    glyphs: [
      new Glyph({ name: '.notdef', advanceWidth: 600, path: new Path() }),
      new Glyph({ name: 'A', unicode: 65, advanceWidth: 600, path }),
    ],
  })
  return Buffer.from(font.toArrayBuffer())
}

export const expectedBundledFontPrefix = 'fonts/bundled/'
export const expectedBundledFontSubsets = ['latin', 'cyrillic'] as const

export const expectedBundledFontSlugs: Record<FontName, string> = {
  Inter: 'inter',
  'Roboto Slab': 'roboto-slab',
  Oswald: 'oswald',
  Caveat: 'caveat',
  'Playfair Display': 'playfair-display',
  'Russo One': 'russo-one',
  Pacifico: 'pacifico',
  'Roboto Mono': 'roboto-mono',
}

type FontSourceFiles = {
  packageName: string
  latin: string
  cyrillic: string
}

const fontSourceFiles: Record<FontName, FontSourceFiles> = {
  Inter: {
    packageName: '@fontsource/inter',
    latin: 'inter-latin-600-normal.woff',
    cyrillic: 'inter-cyrillic-600-normal.woff',
  },
  'Roboto Slab': {
    packageName: '@fontsource/roboto-slab',
    latin: 'roboto-slab-latin-600-normal.woff',
    cyrillic: 'roboto-slab-cyrillic-600-normal.woff',
  },
  Oswald: {
    packageName: '@fontsource/oswald',
    latin: 'oswald-latin-600-normal.woff',
    cyrillic: 'oswald-cyrillic-600-normal.woff',
  },
  Caveat: {
    packageName: '@fontsource/caveat',
    latin: 'caveat-latin-600-normal.woff',
    cyrillic: 'caveat-cyrillic-600-normal.woff',
  },
  'Playfair Display': {
    packageName: '@fontsource/playfair-display',
    latin: 'playfair-display-latin-400-normal.woff',
    cyrillic: 'playfair-display-cyrillic-400-normal.woff',
  },
  'Russo One': {
    packageName: '@fontsource/russo-one',
    latin: 'russo-one-latin-400-normal.woff',
    cyrillic: 'russo-one-cyrillic-400-normal.woff',
  },
  Pacifico: {
    packageName: '@fontsource/pacifico',
    latin: 'pacifico-latin-400-normal.woff',
    cyrillic: 'pacifico-cyrillic-400-normal.woff',
  },
  'Roboto Mono': {
    packageName: '@fontsource/roboto-mono',
    latin: 'roboto-mono-latin-400-normal.woff',
    cyrillic: 'roboto-mono-cyrillic-400-normal.woff',
  },
}

const changedInterFiles: Record<'latin' | 'cyrillic', string> = {
  latin: 'inter-latin-400-normal.woff',
  cyrillic: 'inter-cyrillic-400-normal.woff',
}

const faceCache = new Map<string, TestAsset>()
const changedFaceCache = new Map<string, TestAsset>()

export function expectedBundledFontAsset(
  family: FontName,
  subset: (typeof expectedBundledFontSubsets)[number],
): TestAsset {
  const key = `${family}/${subset}`
  const cached = faceCache.get(key)
  if (cached) return cached
  const source = fontSourceFiles[family]
  const filename = subset === 'latin' ? source.latin : source.cyrillic
  const bytes = readFileSync(
    new URL(`../../node_modules/${source.packageName}/files/${filename}`, import.meta.url),
  )
  const asset = testAsset(
    `${expectedBundledFontPrefix}${expectedBundledFontSlugs[family]}/${subset}.woff`,
    'font/woff',
    bytes,
  )
  faceCache.set(key, asset)
  return asset
}

export function expectedChangedInterFontAsset(
  subset: (typeof expectedBundledFontSubsets)[number],
): TestAsset {
  const cached = changedFaceCache.get(subset)
  if (cached) return cached
  const bytes = readFileSync(
    new URL(`../../node_modules/@fontsource/inter/files/${changedInterFiles[subset]}`, import.meta.url),
  )
  const asset = testAsset(`fonts/bundled/inter/${subset}.woff`, 'font/woff', bytes)
  changedFaceCache.set(subset, asset)
  return asset
}

export function expectedBundledFontAssets(families: Iterable<FontName>): TestAsset[] {
  const selected = new Set(families)
  return fontNames
    .filter((family) => selected.has(family))
    .flatMap((family) => expectedBundledFontSubsets.map((subset) => expectedBundledFontAsset(family, subset)))
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
}

export function requiredBundledFamiliesForVariant(variant: MerchantVariant): FontName[] {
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

export function expectedBundledAssetsForVariant(variant: MerchantVariant): TestAsset[] {
  return expectedBundledFontAssets(requiredBundledFamiliesForVariant(variant))
}

export function expectedEffectiveAssets(
  variant: MerchantVariant,
  callerAssets: readonly TestAsset[],
): TestAsset[] {
  const bundled = expectedBundledAssetsForVariant(variant)
  const requiredByName = new Map(bundled.map((asset) => [asset.name, asset]))
  const caller: TestAsset[] = []
  for (const asset of callerAssets) {
    if (asset.name.startsWith(expectedBundledFontPrefix)) {
      const required = requiredByName.get(asset.name)
      if (!required || required.mediaType !== asset.mediaType || !required.bytes.equals(asset.bytes)) {
        throw new Error(`Fixture caller asset conflicts with reserved font asset: ${asset.name}`)
      }
      continue
    }
    caller.push(asset)
  }
  return [...caller, ...bundled]
}

export function expectedEffectiveManifest(
  variant: MerchantVariant,
  callerAssets: readonly TestAsset[],
): Record<string, string> {
  return Object.fromEntries(
    expectedEffectiveAssets(variant, callerAssets)
      .map((asset) => [asset.name, asset.sha256] as const)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  )
}

export function expectedEffectiveMediaTypes(
  variant: MerchantVariant,
  callerAssets: readonly TestAsset[],
): Record<string, string> {
  return Object.fromEntries(
    expectedEffectiveAssets(variant, callerAssets)
      .map((asset) => [asset.name, asset.mediaType] as const)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  )
}

export function expectedChangedEffectiveAssets(
  variant: MerchantVariant,
  callerAssets: readonly TestAsset[],
): TestAsset[] {
  const replacements = new Map([
    [expectedChangedInterFontAsset('latin').name, expectedChangedInterFontAsset('latin')],
    [expectedChangedInterFontAsset('cyrillic').name, expectedChangedInterFontAsset('cyrillic')],
  ])
  return expectedEffectiveAssets(variant, callerAssets).map((asset) => replacements.get(asset.name) ?? asset)
}

export function expectedChangedEffectiveManifest(
  variant: MerchantVariant,
  callerAssets: readonly TestAsset[],
): Record<string, string> {
  return Object.fromEntries(
    expectedChangedEffectiveAssets(variant, callerAssets)
      .map((asset) => [asset.name, asset.sha256] as const)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  )
}

export function expectedChangedEffectiveMediaTypes(
  variant: MerchantVariant,
  callerAssets: readonly TestAsset[],
): Record<string, string> {
  return Object.fromEntries(
    expectedChangedEffectiveAssets(variant, callerAssets)
      .map((asset) => [asset.name, asset.mediaType] as const)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  )
}
