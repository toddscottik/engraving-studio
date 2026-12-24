import { createRoot } from 'react-dom/client'
import { MantineProvider, createTheme } from '@mantine/core'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '../styles/mantine.css'
import '../styles/index.css'
import '../styles/shopper.css'
import './embed.css'
import { parseEmbedConfig } from './config.ts'
import { EmbedApp, EmbedConfigError } from './EmbedApp.tsx'
import { EmbedErrorBoundary } from './EmbedErrorBoundary.tsx'

type EmbedWindow = Window & { __ENGRAVING_EMBED_CONFIG__?: unknown }

const container = document.getElementById('root')
if (!container) {
  const message = document.createElement('p')
  message.setAttribute('role', 'alert')
  message.textContent = 'Personalization could not start because the page root is missing.'
  document.body.append(message)
} else {
  const root = createRoot(container)
  const theme = createTheme({ fontFamily: 'Inter, Segoe UI, sans-serif', defaultRadius: 'md' })
  const result = parseEmbedConfig(
    window.location.search,
    (window as EmbedWindow).__ENGRAVING_EMBED_CONFIG__,
    window.location.origin,
  )
  root.render(
    <MantineProvider theme={theme}>
      <EmbedErrorBoundary>
        {result.ok ? <EmbedApp config={result.config} /> : <EmbedConfigError message={result.error} />}
      </EmbedErrorBoundary>
    </MantineProvider>,
  )
}
