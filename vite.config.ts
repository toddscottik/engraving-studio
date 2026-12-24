import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url))

export default defineConfig({
  // Keep the static build portable across GitHub Pages project paths.
  base: './',
  // Only the geometry API is used. The full Paper.js build also ships a PaperScript compiler.
  resolve: { alias: [{ find: /^paper$/, replacement: 'paper/dist/paper-core.js' }] },
  build: {
    license: { fileName: 'THIRD_PARTY_LICENSES.md' },
    rollupOptions: {
      input: {
        main: page('index.html'),
        embed: page('embed.html'),
      },
      output: {
        manualChunks: {
          react: ['react', 'react-dom/client'],
          ui: ['@mantine/core', '@mantine/hooks'],
          drawing: ['paper', 'clipper-lib', 'opentype.js'],
        },
      },
    },
  },
})
