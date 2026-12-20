import { test as base } from '@playwright/test'
import { createServer } from 'vite'

// Each worker owns a loopback server and closes it directly, even on Windows.
export const test = base.extend<object, { editorUrl: string }>({
  editorUrl: [
    async ({ browserName }, runTests, workerInfo) => {
      // Parallel servers must not replace each other's optimized dependencies during startup.
      const server = await createServer({
        cacheDir: `node_modules/.vite-e2e/${workerInfo.parallelIndex}`,
        server: { host: '127.0.0.1', port: 0 },
      })
      try {
        await server.listen()
        const url = server.resolvedUrls?.local[0]
        if (!url) throw new Error(`Vite did not provide a local editor URL for ${browserName}`)
        await runTests(url)
      } finally {
        await server.close()
      }
    },
    { scope: 'worker' },
  ],
})
