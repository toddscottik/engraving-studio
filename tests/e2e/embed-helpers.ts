import { expect, type FrameLocator, type Locator, type Page, type Route } from '@playwright/test'
import type { MerchantVariant } from '../../src/merchant/variant'
import { chainringDraft, pinnedFontSessionData, variantFromDraft } from '../embed-fixtures'
import { waitForShopperFonts } from './shopper-helpers'

export type ServiceCall = {
  kind: 'open' | 'submit' | 'other'
  method: string
  path: string
  url: string
  headers: Record<string, string>
  bodyText: string
  body: unknown
}

export type CartCall = {
  method: string
  path: string
  url: string
  headers: Record<string, string>
  bodyText: string
  body: unknown
}

export type StoredSession = {
  sessionId: string
  revisionId: string
  variant: MerchantVariant
  shopId: string
  variantId: string
}

export type StoredSubmission = {
  submissionId: string
  sessionId: string
  revisionId: string
  shopId: string
  variantId: string
  request: Record<string, unknown>
  name: string
  finishId: string
}

export type CartLine = {
  lineId: string
  sessionId: string
  submissionId: string
  name: string
  finishId: string
}

export type SessionReply =
  | {
      kind: 'ok'
      sessionId?: string
      revisionId?: string
      variant?: MerchantVariant
      assets?: unknown
      manifest?: unknown
    }
  | { kind: 'http'; status: number; body: unknown }
  | { kind: 'network' }

export type SubmissionReply =
  | {
      kind: 'ok'
      submissionId?: string
      sessionId?: string
      shopId?: string
      variantId?: string
      revisionId?: string
      fit?: unknown
    }
  | { kind: 'http'; status: number; body: unknown }
  | { kind: 'network' }

export type CartReply = { kind: 'ok' } | { kind: 'http'; status: number; body: unknown } | { kind: 'network' }

function uuid(index: number, prefix: string): string {
  return `${prefix}-0000-4000-8000-${index.toString(16).padStart(12, '0')}`
}

export function embedPath(
  options: {
    shopId?: string | null
    variantId?: string | null
    apiBase?: string | null
    cartUrl?: string | null
    lineId?: string | null
  } = {},
): string {
  const url = new URL('/embed.html', 'http://embed.test')
  const values: Record<string, string | null | undefined> = {
    shopId: options.shopId === undefined ? 'workshop-a' : options.shopId,
    variantId: options.variantId === undefined ? 'ring-56t' : options.variantId,
    apiBase: options.apiBase,
    cartUrl: options.cartUrl === undefined ? '/cart.php' : options.cartUrl,
    lineId: options.lineId,
  }
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined) url.searchParams.set(key, value)
  }
  return url.pathname + url.search
}

export function embedUrl(editorUrl: string, options: Parameters<typeof embedPath>[0] = {}): string {
  return new URL(embedPath(options), editorUrl).href
}

export class EmbedBackend {
  readonly config = {
    shopId: 'workshop-a',
    variantId: 'ring-56t',
    apiBase: '/api/engraving',
    cartUrl: '/cart.php',
  }
  defaultVariant: MerchantVariant
  openQueue: SessionReply[] = []
  submissionQueue: SubmissionReply[] = []
  cartQueue: CartReply[] = []
  serviceCalls: ServiceCall[] = []
  cartCalls: CartCall[] = []
  sessions = new Map<string, StoredSession>()
  submissions = new Map<string, StoredSubmission>()
  cartLines = new Map<string, CartLine>()
  private openCount = 0
  private submissionCount = 0
  private lineCount = 0

  constructor(variant: MerchantVariant = variantFromDraft(chainringDraft())) {
    this.defaultVariant = variant
  }

  get openCalls(): ServiceCall[] {
    return this.serviceCalls.filter((call) => call.kind === 'open')
  }

  get submitCalls(): ServiceCall[] {
    return this.serviceCalls.filter((call) => call.kind === 'submit')
  }

  async install(page: Page): Promise<void> {
    const apiPrefix = `${this.config.apiBase}/`
    await page.route(
      (url) => url.pathname.startsWith(apiPrefix),
      (route) => this.handleService(route),
    )
    const cartPath = new URL(this.config.cartUrl, 'http://shop.test').pathname
    await page.route(
      (url) => url.pathname === cartPath,
      (route) => this.handleCart(route),
    )
  }

  private async handleService(route: Route): Promise<void> {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const bodyText = request.postData() ?? ''
    let body: unknown
    try {
      body = bodyText ? JSON.parse(bodyText) : undefined
    } catch {
      body = undefined
    }
    const base = {
      method,
      path: url.pathname,
      url: url.href,
      headers: request.headers(),
      bodyText,
      body,
    }
    const escapedBase = this.config.apiBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const openMatch = url.pathname.match(
      new RegExp(`^${escapedBase}/shops/([^/]+)/variants/([^/]+)/shopper-sessions$`),
    )
    if (method === 'POST' && openMatch) {
      this.serviceCalls.push({ ...base, kind: 'open' })
      await this.replyOpen(route, openMatch[1], openMatch[2])
      return
    }
    const submitMatch = url.pathname.match(
      new RegExp(`^${escapedBase}/shops/([^/]+)/variants/([^/]+)/shopper-sessions/([^/]+)/submissions$`),
    )
    if (method === 'POST' && submitMatch) {
      this.serviceCalls.push({ ...base, kind: 'submit' })
      await this.replySubmission(route, {
        shopId: submitMatch[1],
        variantId: submitMatch[2],
        sessionId: submitMatch[3],
        body: body as Record<string, unknown>,
      })
      return
    }
    this.serviceCalls.push({ ...base, kind: 'other' })
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'not_found' }),
    })
  }

  private async replyOpen(route: Route, shopId: string, variantId: string): Promise<void> {
    const reply = this.openQueue.shift() ?? { kind: 'ok' as const }
    if (reply.kind === 'network') {
      await route.abort('failed')
      return
    }
    if (reply.kind === 'http') {
      await route.fulfill({
        status: reply.status,
        contentType: 'application/json',
        body: JSON.stringify(reply.body),
      })
      return
    }
    const sessionId = reply.sessionId ?? uuid(++this.openCount, '10000000')
    const revisionId = reply.revisionId ?? uuid(1, '20000000')
    const variant = reply.variant ?? this.defaultVariant
    const pinnedFonts = pinnedFontSessionData(variant)
    const session: StoredSession = { sessionId, revisionId, variant, shopId, variantId }
    this.sessions.set(sessionId, session)
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        sessionId,
        shopId,
        variantId,
        revisionId,
        createdAt: '2026-12-24T12:00:00.000Z',
        content: variant,
        assets: reply.assets ?? pinnedFonts.assets,
        manifest: reply.manifest ?? pinnedFonts.manifest,
      }),
    })
  }

  private async replySubmission(
    route: Route,
    input: {
      shopId: string
      variantId: string
      sessionId: string
      body: Record<string, unknown>
    },
  ): Promise<void> {
    const reply = this.submissionQueue.shift() ?? { kind: 'ok' as const }
    if (reply.kind === 'network') {
      await route.abort('failed')
      return
    }
    if (reply.kind === 'http') {
      await route.fulfill({
        status: reply.status,
        contentType: 'application/json',
        body: JSON.stringify(reply.body),
      })
      return
    }
    const submissionId = reply.submissionId ?? uuid(++this.submissionCount, '30000000')
    const sessionId = reply.sessionId ?? String(input.body?.sessionId ?? input.sessionId)
    const revisionId = reply.revisionId ?? String(input.body?.revisionId ?? '')
    const stored: StoredSubmission = {
      submissionId,
      sessionId,
      revisionId,
      shopId: reply.shopId ?? this.config.shopId,
      variantId: reply.variantId ?? this.config.variantId,
      request: input.body,
      name: String(input.body?.name ?? ''),
      finishId: String(input.body?.finishId ?? ''),
    }
    this.submissions.set(submissionId, stored)
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        submissionId,
        sessionId,
        shopId: stored.shopId,
        variantId: stored.variantId,
        revisionId,
        fit: reply.fit ?? { valid: true, blockers: [], layers: [] },
        name: stored.name,
        finishId: stored.finishId,
      }),
    })
  }

  private async handleCart(route: Route): Promise<void> {
    const request = route.request()
    const url = new URL(request.url())
    const bodyText = request.postData() ?? ''
    let body: unknown
    try {
      body = bodyText ? JSON.parse(bodyText) : undefined
    } catch {
      body = undefined
    }
    this.cartCalls.push({
      method: request.method(),
      path: url.pathname,
      url: url.href,
      headers: request.headers(),
      bodyText,
      body,
    })
    const reply = this.cartQueue.shift() ?? { kind: 'ok' as const }
    if (reply.kind === 'network') {
      await route.abort('failed')
      return
    }
    if (reply.kind === 'http') {
      await route.fulfill({
        status: reply.status,
        contentType: 'application/json',
        body: JSON.stringify(reply.body),
      })
      return
    }
    if (request.method() !== 'POST') {
      await route.fulfill({
        status: 405,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'method_not_allowed' }),
      })
      return
    }
    const payload = body as Record<string, unknown> | undefined
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId : ''
    const submissionId = typeof payload?.submissionId === 'string' ? payload.submissionId : ''
    const submission = this.submissions.get(submissionId)
    const fail = async (status: number, error: string) => {
      await route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error }),
      })
    }
    if (!submission || submission.sessionId !== sessionId) {
      await fail(404, 'submission_not_found')
      return
    }
    const requestedLineId = payload?.lineId
    if (typeof requestedLineId === 'string') {
      const existing = this.cartLines.get(requestedLineId)
      if (!existing) {
        await fail(404, 'line_not_found')
        return
      }
      this.cartLines.set(requestedLineId, {
        lineId: requestedLineId,
        sessionId,
        submissionId,
        name: submission.name,
        finishId: submission.finishId,
      })
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          lineId: requestedLineId,
          updated: true,
          lineCount: this.cartLines.size,
          submissionId,
        }),
      })
      return
    }
    for (const line of this.cartLines.values()) {
      if (line.sessionId === sessionId && line.submissionId === submissionId) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            lineId: line.lineId,
            updated: false,
            lineCount: this.cartLines.size,
            submissionId,
          }),
        })
        return
      }
    }
    const lineId = `line-${++this.lineCount}`
    this.cartLines.set(lineId, {
      lineId,
      sessionId,
      submissionId,
      name: submission.name,
      finishId: submission.finishId,
    })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        lineId,
        updated: false,
        lineCount: this.cartLines.size,
        submissionId,
      }),
    })
  }
}

export async function openEmbed(
  page: Page,
  editorUrl: string,
  options: Parameters<typeof embedPath>[0] = {},
): Promise<Locator> {
  await page.goto(embedUrl(editorUrl, options))
  return waitForEmbed(page)
}

export type EmbedHarness = {
  frame: FrameLocator
  root: Locator
  messages: () => Promise<unknown[]>
}

export async function openEmbedHarness(
  page: Page,
  editorUrl: string,
  options: Parameters<typeof embedPath>[0] = {},
): Promise<EmbedHarness> {
  const harness = `<!doctype html><html><body>
    <iframe id="engraving-embed" src="${embedPath(options)}"></iframe>
    <div id="engraving-placeholder" hidden></div>
    <script>
      window.__embedMessages = [];
      window.addEventListener('message', function (event) {
        if (event.origin !== window.location.origin) return;
        var frame = document.getElementById('engraving-embed');
        if (!frame || event.source !== frame.contentWindow) return;
        window.__embedMessages.push(event.data);
      });
    </script>
  </body></html>`
  await page.route('**/embed-harness.html', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: harness }),
  )
  await page.goto(new URL('/embed-harness.html', editorUrl).href)
  const frame = page.frameLocator('#engraving-embed')
  await expect(frame.locator('[data-embed-state="ready"]')).toBeVisible()
  const root = frame.locator('[data-guided-shopper]')
  await expect(root).toBeVisible()
  await waitForShopperFonts(root)
  return {
    frame,
    root,
    messages: () =>
      page.evaluate(() => (window as unknown as { __embedMessages?: unknown[] }).__embedMessages ?? []),
  }
}

export async function waitForEmbed(page: Page): Promise<Locator> {
  const root = page.locator('[data-guided-shopper]')
  await expect(page.locator('[data-embed-state="ready"]')).toBeVisible()
  await expect(root).toBeVisible()
  await waitForShopperFonts(root)
  return root
}

export function capturePageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  return errors
}

export function captureConsoleErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  return errors
}
