import { parse } from 'opentype.js'
import { fontNames, type FontName, type Fonts } from '../../geometry/geometry'
import InterLatin from '@fontsource/inter/files/inter-latin-600-normal.woff?url'
import InterCyrillic from '@fontsource/inter/files/inter-cyrillic-600-normal.woff?url'
import RobotoSlabLatin from '@fontsource/roboto-slab/files/roboto-slab-latin-600-normal.woff?url'
import RobotoSlabCyrillic from '@fontsource/roboto-slab/files/roboto-slab-cyrillic-600-normal.woff?url'
import OswaldLatin from '@fontsource/oswald/files/oswald-latin-600-normal.woff?url'
import OswaldCyrillic from '@fontsource/oswald/files/oswald-cyrillic-600-normal.woff?url'
import CaveatLatin from '@fontsource/caveat/files/caveat-latin-600-normal.woff?url'
import CaveatCyrillic from '@fontsource/caveat/files/caveat-cyrillic-600-normal.woff?url'
import PlayfairDisplayLatin from '@fontsource/playfair-display/files/playfair-display-latin-400-normal.woff?url'
import PlayfairDisplayCyrillic from '@fontsource/playfair-display/files/playfair-display-cyrillic-400-normal.woff?url'
import RussoOneLatin from '@fontsource/russo-one/files/russo-one-latin-400-normal.woff?url'
import RussoOneCyrillic from '@fontsource/russo-one/files/russo-one-cyrillic-400-normal.woff?url'
import PacificoLatin from '@fontsource/pacifico/files/pacifico-latin-400-normal.woff?url'
import PacificoCyrillic from '@fontsource/pacifico/files/pacifico-cyrillic-400-normal.woff?url'
import RobotoMonoLatin from '@fontsource/roboto-mono/files/roboto-mono-latin-400-normal.woff?url'
import RobotoMonoCyrillic from '@fontsource/roboto-mono/files/roboto-mono-cyrillic-400-normal.woff?url'

const sources: Record<FontName, [string, string]> = {
  Inter: [InterLatin, InterCyrillic],
  'Roboto Slab': [RobotoSlabLatin, RobotoSlabCyrillic],
  Oswald: [OswaldLatin, OswaldCyrillic],
  Caveat: [CaveatLatin, CaveatCyrillic],
  'Playfair Display': [PlayfairDisplayLatin, PlayfairDisplayCyrillic],
  'Russo One': [RussoOneLatin, RussoOneCyrillic],
  Pacifico: [PacificoLatin, PacificoCyrillic],
  'Roboto Mono': [RobotoMonoLatin, RobotoMonoCyrillic],
}

// Keep loaded families for the lifetime of the editor, including undo and redo.
export const bundledFonts: Fonts = {}
const previews = new Map<FontName, Promise<ArrayBuffer>>()
const loading = new Map<FontName, Promise<void>>()

async function fetchBytes(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw Error('Font unavailable')
  return response.arrayBuffer()
}

// The picker shows only "Aa". Share its Latin download with the outline parser.
function preview(name: FontName) {
  const pending = previews.get(name)
  if (pending) return pending
  const request = fetchBytes(sources[name][0])
    .then(async (bytes) => {
      const face = await new FontFace('Studio ' + name, bytes).load()
      document.fonts.add(face)
      return bytes
    })
    .catch((error) => {
      previews.delete(name)
      throw error
    })
  previews.set(name, request)
  return request
}

export function loadFontPreviews() {
  // A missing preview must not prevent use of the other families.
  void Promise.allSettled(fontNames.map(preview))
}

export class FontLoadError extends Error {}

export function loadFamily(name: FontName): Promise<void> {
  const pending = loading.get(name)
  if (pending) return pending
  const request = Promise.all([preview(name), fetchBytes(sources[name][1])])
    .then(([latin, cyrillic]) => {
      // Publish both subsets together so measurement never uses a substitute face.
      bundledFonts[name] = [parse(latin), parse(cyrillic)]
    })
    .catch(() => {
      loading.delete(name)
      throw new FontLoadError('Could not load ' + name + '. Please try again.')
    })
  loading.set(name, request)
  return request
}
