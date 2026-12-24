import { createRoot } from 'react-dom/client'
import { MantineProvider, createTheme } from '@mantine/core'
import '../../src/styles/mantine.css'
import '../../src/styles/index.css'
import '../../src/styles/shopper.css'
import '../../src/embed/embed.css'
import { EmbedErrorBoundary } from '../../src/embed/EmbedErrorBoundary.tsx'

function Broken(): never {
  throw new Error('Embed fixture render failure')
}

const container = document.getElementById('root')
if (!container) throw new Error('Missing fixture root')

const root = createRoot(container)
const theme = createTheme({ fontFamily: 'Inter, Segoe UI, sans-serif', defaultRadius: 'md' })
root.render(
  <MantineProvider theme={theme}>
    <EmbedErrorBoundary>
      <Broken />
    </EmbedErrorBoundary>
  </MantineProvider>,
)
