import { createRoot } from 'react-dom/client'
import { MantineProvider, createTheme } from '@mantine/core'
import { parse } from 'opentype.js'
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
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@mantine/core/styles.css'
import './style.css'
import { App } from './App'

const root = createRoot(document.getElementById('root')!)
const theme = createTheme({ fontFamily: 'Inter, Segoe UI, sans-serif', defaultRadius: 'md' })
async function load(url: string, preview?: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Font unavailable')
  const bytes = await response.arrayBuffer()
  if (preview) document.fonts.add(new FontFace('Studio ' + preview, bytes))
  return parse(bytes)
}
function family(name: string, latin: string, cyrillic: string) {
  return Promise.all([load(latin, name), load(cyrillic)])
}
Promise.all([
  family('Inter', InterLatin, InterCyrillic),
  family('Roboto Slab', RobotoSlabLatin, RobotoSlabCyrillic),
  family('Oswald', OswaldLatin, OswaldCyrillic),
  family('Caveat', CaveatLatin, CaveatCyrillic),
  family('Playfair Display', PlayfairDisplayLatin, PlayfairDisplayCyrillic),
  family('Russo One', RussoOneLatin, RussoOneCyrillic),
  family('Pacifico', PacificoLatin, PacificoCyrillic),
  family('Roboto Mono', RobotoMonoLatin, RobotoMonoCyrillic),
]).then(([Inter, RobotoSlab, Oswald, Caveat, PlayfairDisplay, RussoOne, Pacifico, RobotoMono]) => {
  const fonts = { Inter, 'Roboto Slab': RobotoSlab, Oswald, Caveat, 'Playfair Display': PlayfairDisplay, 'Russo One': RussoOne, Pacifico, 'Roboto Mono': RobotoMono }
  root.render(<MantineProvider theme={theme}><App fonts={fonts}/></MantineProvider>)
}).catch(() => root.render(<p>Could not load the lettering fonts. Reload to try again.</p>))
