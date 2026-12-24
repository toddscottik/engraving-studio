import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { parse } from 'opentype.js'
import { fontNames, type FontName, type Fonts } from '../src/geometry/geometry.ts'

type FontSource = {
  packageName: string
  latin: string
  cyrillic: string
}

export const bundledFontAssetPrefix = 'fonts/bundled/'
export const bundledFontSubsets = ['latin', 'cyrillic'] as const
export type BundledFontSubset = (typeof bundledFontSubsets)[number]

export const fontFamilySlugs: Record<FontName, string> = {
  Inter: 'inter',
  'Roboto Slab': 'roboto-slab',
  Oswald: 'oswald',
  Caveat: 'caveat',
  'Playfair Display': 'playfair-display',
  'Russo One': 'russo-one',
  Pacifico: 'pacifico',
  'Roboto Mono': 'roboto-mono',
}

export type BundledFontAsset = {
  name: string
  family: FontName
  subset: BundledFontSubset
  mediaType: 'font/woff'
  bytes: Buffer
  sha256: string
  byteLength: number
}

export type BundledFontBundle = {
  fonts: Fonts
  assets: readonly BundledFontAsset[]
}

// Mirrors src/editor/artwork/bundledFonts.ts using the same bundled files so the
// server measures captions with exactly the fonts the editor outlines.
const fontSources: Record<FontName, FontSource> = {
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

const require = createRequire(import.meta.url)
let cachedBundle: Promise<BundledFontBundle> | undefined

export function bundledFontAssetName(family: FontName, subset: BundledFontSubset): string {
  return `${bundledFontAssetPrefix}${fontFamilySlugs[family]}/${subset}.woff`
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

async function readFaceBytes(source: FontSource, filename: string): Promise<Buffer> {
  const packageJson = require.resolve(`${source.packageName}/package.json`)
  return readFile(join(dirname(packageJson), 'files', filename))
}

// Loads, hashes and parses every bundled family and both subsets once per
// process. The exact source bytes are retained so reviews and publications bind
// the same faces that eligibility measured. A failed load is not cached.
export function loadBundledFontBundle(): Promise<BundledFontBundle> {
  cachedBundle ??= (async () => {
    const families = await Promise.all(
      fontNames.map(async (family) => {
        const source = fontSources[family]
        const faces = await Promise.all(
          bundledFontSubsets.map(async (subset) => {
            const bytes = await readFaceBytes(source, source[subset])
            const font = parse(Uint8Array.from(bytes).buffer)
            return {
              font,
              asset: {
                name: bundledFontAssetName(family, subset),
                family,
                subset,
                mediaType: 'font/woff' as const,
                bytes,
                sha256: sha256Hex(bytes),
                byteLength: bytes.length,
              },
            }
          }),
        )
        return {
          family,
          fonts: faces.map((face) => face.font),
          assets: faces.map((face) => face.asset),
        }
      }),
    )

    const fonts: Partial<Record<FontName, (typeof families)[number]['fonts']>> = {}
    const assets: BundledFontAsset[] = []
    for (const family of families) {
      fonts[family.family] = family.fonts
      assets.push(...family.assets)
    }
    assets.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    return { fonts: fonts as Fonts, assets }
  })().catch((error: unknown) => {
    cachedBundle = undefined
    throw error
  })
  return cachedBundle
}

export async function loadBundledFonts(): Promise<Fonts> {
  return (await loadBundledFontBundle()).fonts
}

export function selectBundledFontAssets(
  bundle: BundledFontBundle,
  families: Iterable<FontName>,
): BundledFontAsset[] {
  const selected = new Set(families)
  return bundle.assets
    .filter((asset) => selected.has(asset.family))
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
}
