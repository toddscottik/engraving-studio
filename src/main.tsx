import { createRoot } from 'react-dom/client'
import { MantineProvider, createTheme } from '@mantine/core'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import './styles/mantine.css'
import './styles/index.css'
import { App } from './app/App'
import { bundledFonts, loadFamily } from './editor/artwork/bundledFonts'

const root = createRoot(document.getElementById('root')!)
const theme = createTheme({ fontFamily: 'Inter, Segoe UI, sans-serif', defaultRadius: 'md' })

async function start() {
  try {
    await loadFamily('Inter')
  } catch {
    root.render(
      <p>
        Could not load Inter. <button onClick={start}>Try again</button>
      </p>,
    )
    return
  }
  root.render(
    <MantineProvider theme={theme}>
      <App fonts={bundledFonts} />
    </MantineProvider>,
  )
}
void start()
