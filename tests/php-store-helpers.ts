import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const repoRoot = fileURLToPath(new URL('..', import.meta.url))

export type RecordedRequest = {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: string
}

export type MockReply =
  | {
      status?: number
      headers?: Record<string, string>
      body?: string | Buffer
    }
  | { destroy: true }

export class MockService {
  readonly requests: RecordedRequest[] = []
  respond: (request: RecordedRequest) => MockReply | Promise<MockReply> = () => ({
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: '{}',
  })
  url = ''
  private server: Server | undefined

  async start(): Promise<void> {
    const server = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('error', () => undefined)
      request.on('end', () => {
        void (async () => {
          const recorded: RecordedRequest = {
            method: request.method ?? '',
            url: request.url ?? '',
            headers: request.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }
          this.requests.push(recorded)
          let reply: MockReply
          try {
            reply = await this.respond(recorded)
          } catch {
            reply = {
              status: 500,
              headers: { 'content-type': 'application/json' },
              body: '{"error":"mock_failed"}',
            }
          }
          if ('destroy' in reply) {
            request.socket.destroy()
            return
          }
          response.on('error', () => undefined)
          if (response.destroyed || response.writableEnded) return
          response.writeHead(
            reply.status ?? 200,
            reply.headers ?? {
              'content-type': 'application/json; charset=utf-8',
            },
          )
          response.end(reply.body ?? '')
        })()
      })
    })
    this.server = server
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Mock service did not bind a TCP port.')
    this.url = `http://127.0.0.1:${address.port}`
  }

  async stop(): Promise<void> {
    const server = this.server
    if (!server) return
    this.server = undefined
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  clear(): void {
    this.requests.length = 0
  }

  lastRequest(): RecordedRequest {
    const request = this.requests.at(-1)
    if (!request) throw new Error('Mock service received no requests.')
    return request
  }
}

export type PhpRuntime = { path: string } | { reason: string }

// PHP is not on PATH in every workspace. Prefer an explicit PHP_BIN, otherwise
// try PATH, and skip cleanly when no runtime is available.
export function findPhp(): PhpRuntime {
  const configured = process.env.PHP_BIN?.trim()
  if (configured) {
    if (!existsSync(configured)) return { reason: `PHP_BIN does not exist: ${configured}` }
    const version = spawnSync(configured, ['-v'], { encoding: 'utf8' })
    if (version.error || version.status !== 0) return { reason: `PHP_BIN could not run: ${configured}` }
    return { path: configured }
  }
  const pathLookup = spawnSync('php', ['-v'], { encoding: 'utf8' })
  if (!pathLookup.error && pathLookup.status === 0) return { path: 'php' }
  return {
    reason: 'No PHP binary was found on PATH or via PHP_BIN; PHP runtime checks are skipped.',
  }
}

export function listPhpFiles(root = repoRoot): string[] {
  const base = join(root, 'examples', 'php-store')
  const files: string[] = []
  const visit = (dir: string) => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) visit(path)
      else if (entry.isFile() && entry.name.endsWith('.php')) files.push(path)
    }
  }
  visit(base)
  return files.sort()
}

export function createEmbedDist(): {
  dir: string
  embedHtml: string
  scriptBody: string
  cleanup: () => void
} {
  const dir = mkdtempSync(join(tmpdir(), 'engraving-embed-dist-'))
  const assets = join(dir, 'assets')
  mkdirSync(assets, { recursive: true })
  const embedHtml =
    '<!doctype html><html><body><div id="root"></div><script type="module" src="./assets/app-123.js"></script></body></html>'
  const scriptBody = 'console.log("embed fixture")'
  writeFileSync(join(dir, 'embed.html'), embedHtml)
  writeFileSync(join(assets, 'app-123.js'), scriptBody)
  writeFileSync(join(assets, 'app-123.css'), 'body{color:#111}')
  writeFileSync(join(assets, 'font-123.woff'), Buffer.from('wOFF fixture'))
  return {
    dir,
    embedHtml,
    scriptBody,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

export type PhpServer = {
  url: string
  stop: () => Promise<void>
  stderr: () => string
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

export async function startPhpServer(options: {
  php: string
  serviceUrl: string
  embedDistDir: string
  shopId?: string
  variantId?: string
  productName?: string
  sessionSaveDir?: string
  // Optional explicit session.save_path override (for example a deliberately
  // unusable non-directory path to exercise persistence failure handling).
  sessionSavePath?: string
  // Optional router wrapper fixture (for example a deterministic custom PHP
  // session handler registered before the production router runs) plus scoped
  // per-server environment values.
  routerPath?: string
  env?: Record<string, string | undefined>
  // Explicitly accepted string sets MERCHANT_TOKEN for this PHP process only.
  // When omitted (or null), any inherited MERCHANT_TOKEN is removed so other
  // tests never see a host token by accident. Blank/control values can be
  // passed deliberately to verify they count as unconfigured.
  merchantToken?: string | null
}): Promise<PhpServer> {
  const publicDir = join(repoRoot, 'examples', 'php-store', 'public')
  const router = options.routerPath ?? join(publicDir, 'router.php')
  if (options.sessionSaveDir && !options.sessionSavePath) {
    mkdirSync(options.sessionSaveDir, { recursive: true })
  }
  // Reserve a free loopback port, then let PHP bind it.
  const probe = createServer()
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => resolve())
  })
  const probeAddress = probe.address()
  if (!probeAddress || typeof probeAddress === 'string') throw new Error('Could not reserve a PHP port.')
  const port = probeAddress.port
  await new Promise<void>((resolve) => probe.close(() => resolve()))

  let stderr = ''
  const phpArgs: string[] = []
  const sessionSavePath = options.sessionSavePath ?? options.sessionSaveDir
  if (sessionSavePath) {
    phpArgs.push('-d', `session.save_path=${sessionSavePath}`)
  }
  phpArgs.push('-S', `127.0.0.1:${port}`, '-t', publicDir, router)
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SERVICE_URL: options.serviceUrl,
    SHOP_ID: options.shopId ?? 'workshop-a',
    VARIANT_ID: options.variantId ?? 'ring-56t',
    PRODUCT_NAME: options.productName ?? 'PASS QUEST 56T chainring',
    EMBED_DIST_DIR: options.embedDistDir,
  }
  delete env.MERCHANT_TOKEN
  delete env.PHP_TEST_SESSION_STATE_DIR
  if (options.env) {
    for (const [key, value] of Object.entries(options.env)) {
      if (value === undefined) delete env[key]
      else if (key !== 'MERCHANT_TOKEN') env[key] = value
    }
  }
  if (typeof options.merchantToken === 'string') env.MERCHANT_TOKEN = options.merchantToken
  const child = spawn(options.php, phpArgs, {
    cwd: repoRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8')
  })
  child.stdout?.on('data', () => undefined)
  let exited = false
  child.once('exit', () => {
    exited = true
  })

  const url = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 15_000
  let ready = false
  while (Date.now() < deadline) {
    if (exited) break
    try {
      const response = await fetch(`${url}/store.css`)
      await response.arrayBuffer()
      if (response.status === 200) {
        ready = true
        break
      }
    } catch {
      // Server still starting.
    }
    await wait(75)
  }
  if (!ready) {
    await stopChild(child)
    throw new Error(`PHP built-in server did not become ready.\n${stderr}`)
  }
  return { url, stop: () => stopChild(child), stderr: () => stderr }
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return
  child.kill()
  const exited = await Promise.race([
    new Promise<boolean>((resolve) => child.once('exit', () => resolve(true))),
    wait(2_000).then(() => false),
  ])
  if (!exited && child.exitCode === null && child.pid) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
    } else {
      child.kill('SIGKILL')
    }
  }
}

export class CookieJar {
  private cookies = new Map<string, string>()

  update(response: Response): void {
    const headers = response.headers as Headers & { getSetCookie?: () => string[] }
    const values = headers.getSetCookie ? headers.getSetCookie() : []
    if (values.length === 0) {
      const single = response.headers.get('set-cookie')
      if (single) values.push(single)
    }
    for (const header of values) {
      const pair = header.split(';', 1)[0]
      const index = pair.indexOf('=')
      if (index <= 0) continue
      const name = pair.slice(0, index).trim()
      const value = pair.slice(index + 1).trim()
      if (name && value) this.cookies.set(name, value)
    }
  }

  header(): string | undefined {
    if (this.cookies.size === 0) return undefined
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
  }

  count(): number {
    return this.cookies.size
  }

  get(name: string): string | undefined {
    return this.cookies.get(name)
  }
}

export type ShopResponse = {
  status: number
  headers: Headers
  text: string
  body: unknown
}

export async function shopFetch(
  baseUrl: string,
  path: string,
  options: {
    method?: string
    headers?: Record<string, string>
    body?: string
    jar?: CookieJar
  } = {},
): Promise<ShopResponse> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) }
  const cookie = options.jar?.header()
  if (cookie) headers.cookie = cookie
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : options.body,
  })
  options.jar?.update(response)
  const text = await response.text()
  let body: unknown
  try {
    body = text ? JSON.parse(text) : undefined
  } catch {
    body = undefined
  }
  return { status: response.status, headers: response.headers, text, body }
}
