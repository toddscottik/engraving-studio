import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createEmbedDist,
  findPhp,
  MockService,
  startPhpServer,
  type PhpServer,
  type RecordedRequest,
} from '../php-store-helpers'

const runtime = findPhp()
const phpPath = 'path' in runtime ? runtime.path : ''

const SHOP = 'workshop-a'
const VARIANT = 'ring-56t'
const REVISION = '77777777-8888-4999-8aaa-bbbbbbbbbbbb'
const SESSION_A = '11111111-2222-4333-8444-555555555555'
const SESSION_B = '22222222-3333-4444-8555-666666666666'
const SESSION_C = '33333333-4444-4555-8666-777777777777'
const SUB_A = '55555555-6666-4777-8888-999999999999'
const SUB_B = '66666666-7777-4888-8999-aaaaaaaaaaaa'
const SUB_C = '77777777-8888-4999-8aaa-bbbbbbbbbbbb'
const TOKEN = 'SYNTH_E2E_ORDER_SECRET_TOKEN_56'
const CONFIRMED_AT = '2026-12-25T10:11:12.000Z'

type Json = Record<string, unknown>

function snapshot(
  sessionId: string,
  submissionId: string,
  name: string,
  finishId = 'satin',
  finishName = 'Satin silver',
  color = '#A9B4C0',
) {
  return {
    submissionId,
    shopId: SHOP,
    variantId: VARIANT,
    sessionId,
    revisionId: REVISION,
    targetLayerId: 'caption',
    name,
    finishId,
    finish: { id: finishId, name: finishName, color },
    createdAt: '2026-12-24T12:00:00.000Z',
    contentSha256: '0'.repeat(64),
    content: {},
    preview: {
      targetLayerId: 'caption',
      name,
      placement: {
        x: 1,
        y: -85,
        rotation: 0,
        size: 10,
        radius: 85,
        spacing: 0.4,
        curved: true,
        direction: 'up',
      },
      layers: [
        {
          layerId: 'caption',
          type: 'text',
          paths: ['M0 0L10 10Z'],
          bounds: { x: -5, y: -90, width: 10, height: 10 },
          baseline: { length: 5, descent: 2 },
          valid: true,
          error: '',
        },
      ],
    },
    fit: {
      valid: true,
      blockers: [],
      affectedLetters: [],
      layers: [
        {
          layerId: 'caption',
          type: 'text',
          valid: true,
          error: '',
          outsideCount: 0,
          bounds: { x: -5, y: -90, width: 10, height: 10 },
        },
      ],
      machine: { status: 'unknown', advisory: true, reviewRequired: false },
    },
  }
}

function submissionPath(sessionId: string, submissionId: string): string {
  return `/shops/${SHOP}/variants/${VARIANT}/shopper-sessions/${sessionId}/submissions/${submissionId}`
}

type OrderLine = {
  orderLineId: string
  submissionId: string
  variantId: string
  sessionId: string
  revisionId: string
}

function sortedLines(value: unknown): OrderLine[] {
  const lines = (value as OrderLine[]).map((line) => ({
    orderLineId: line.orderLineId,
    submissionId: line.submissionId,
    variantId: line.variantId,
    sessionId: line.sessionId,
    revisionId: line.revisionId,
  }))
  return lines.sort((left, right) =>
    left.orderLineId < right.orderLineId ? -1 : left.orderLineId > right.orderLineId ? 1 : 0,
  )
}

type StoreHarness = {
  shopUrl: string
  mock: MockService
  orderStatuses: number[]
  orderRequests: RecordedRequest[]
}

async function withStore(
  page: Page,
  options: { merchantToken?: string; viewport: { width: number; height: number } },
  run: (harness: StoreHarness) => Promise<void>,
): Promise<void> {
  await page.setViewportSize(options.viewport)
  const mock = new MockService()
  const dist = createEmbedDist()
  const sessionSaveDir = mkdtempSync(join(tmpdir(), 'engraving-e2e-order-'))
  let server: PhpServer | undefined
  const orderStatuses: number[] = []
  const orderRequests: RecordedRequest[] = []
  const snapshots = new Map<string, unknown>([
    [submissionPath(SESSION_A, SUB_A), snapshot(SESSION_A, SUB_A, 'ALPHA 56')],
    [
      submissionPath(SESSION_B, SUB_B),
      snapshot(SESSION_B, SUB_B, 'BRAVO 56', 'black', 'Black oxide', '#111111'),
    ],
    [
      submissionPath(SESSION_C, SUB_C),
      snapshot(SESSION_C, SUB_C, 'CHARLIE 56', 'satin', 'Satin silver', '#A9B4C0'),
    ],
  ])
  let stored:
    | {
        confirmation: Json
        lines: OrderLine[]
      }
    | undefined
  mock.respond = (request) => {
    if (request.method === 'GET') {
      const value = snapshots.get(request.url)
      return value === undefined
        ? {
            status: 404,
            headers: { 'content-type': 'application/json; charset=utf-8' },
            body: JSON.stringify({ error: 'not_found' }),
          }
        : {
            status: 200,
            headers: { 'content-type': 'application/json; charset=utf-8' },
            body: JSON.stringify(value),
          }
    }
    const match = request.url.match(/^\/shops\/([^/]+)\/orders\/([^/]+)\/confirmation$/)
    if (request.method !== 'POST' || !match) {
      return {
        status: 404,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ error: 'not_found' }),
      }
    }
    orderRequests.push(request)
    const [, shopId, orderId] = match
    const body = JSON.parse(request.body) as { shopId: string; lines: OrderLine[] }
    const lines = sortedLines(body.lines)
    if (!stored) {
      stored = {
        lines,
        confirmation: {
          shopId,
          orderId,
          confirmedBy: 'operator-mia',
          confirmedAt: CONFIRMED_AT,
          lines,
        },
      }
      orderStatuses.push(201)
      return {
        status: 201,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(stored.confirmation),
      }
    }
    const sameSet =
      stored.lines.length === lines.length &&
      lines.every((line) => stored!.lines.some((item) => item.orderLineId === line.orderLineId))
    if (!sameSet) {
      orderStatuses.push(409)
      return {
        status: 409,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ error: 'order_conflict' }),
      }
    }
    const differing = lines.find((line) => {
      const existing = stored!.lines.find((item) => item.orderLineId === line.orderLineId)
      return (
        existing?.submissionId !== line.submissionId ||
        existing.variantId !== line.variantId ||
        existing.sessionId !== line.sessionId ||
        existing.revisionId !== line.revisionId
      )
    })
    if (differing) {
      orderStatuses.push(409)
      return {
        status: 409,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ error: 'order_line_conflict', orderLineId: differing.orderLineId }),
      }
    }
    orderStatuses.push(200)
    return {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(stored.confirmation),
    }
  }

  try {
    await mock.start()
    server = await startPhpServer({
      php: phpPath,
      serviceUrl: mock.url,
      embedDistDir: dist.dir,
      sessionSaveDir,
      merchantToken: options.merchantToken,
    })
    await run({ shopUrl: server.url, mock, orderStatuses, orderRequests })
  } finally {
    await server?.stop()
    await mock.stop()
    dist.cleanup()
    rmSync(sessionSaveDir, { recursive: true, force: true })
  }
}

async function attachCartLine(
  page: Page,
  sessionId: string,
  submissionId: string,
  lineId?: string,
): Promise<string> {
  const response = await page.evaluate(
    async (input) => {
      const result = await fetch('/cart.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
      return { status: result.status, body: await result.json() }
    },
    lineId === undefined ? { sessionId, submissionId } : { sessionId, submissionId, lineId },
  )
  expect(response.status).toBe(200)
  expect((response.body as Json).ok).toBe(true)
  return (response.body as Json).lineId as string
}

function capturePageErrors(page: Page): { consoleErrors: string[]; pageErrors: string[] } {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => {
    pageErrors.push(error.message)
  })
  return { consoleErrors, pageErrors }
}

function expectNoUnexpectedConsoleErrors(
  issues: { consoleErrors: string[]; pageErrors: string[] },
  allowedHttpStatuses: number[],
): void {
  expect(issues.pageErrors).toEqual([])
  const unexpectedConsole = issues.consoleErrors.filter((message) => {
    const match = /Failed to load resource: the server responded with a status of (\d{3})\b/.exec(message)
    return !(match && allowedHttpStatuses.includes(Number(match[1])))
  })
  expect(unexpectedConsole).toEqual([])
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const widths = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }))
  expect(
    widths.document,
    `document scrollWidth ${widths.document} <= viewport ${widths.viewport}`,
  ).toBeLessThanOrEqual(widths.viewport)
  expect(widths.body, `body scrollWidth ${widths.body} <= viewport ${widths.viewport}`).toBeLessThanOrEqual(
    widths.viewport,
  )
}

for (const [label, viewport] of [
  ['desktop 1280x900', { width: 1280, height: 900 }],
  ['phone 390x844', { width: 390, height: 844 }],
] as const) {
  test(`PHP storefront Confirm order demo renders, confirms, replays, reports edit conflict and stays within ${label}`, async ({
    page,
  }) => {
    test.skip('reason' in runtime, 'reason' in runtime ? runtime.reason : 'PHP unavailable')
    test.setTimeout(120_000)
    const pageIssues = capturePageErrors(page)

    await withStore(page, { merchantToken: TOKEN, viewport }, async (harness) => {
      await page.goto(`${harness.shopUrl}/`)
      const lineA = await attachCartLine(page, SESSION_A, SUB_A)
      const lineB = await attachCartLine(page, SESSION_B, SUB_B)
      expect(lineA).not.toBe(lineB)
      await page.reload()

      const panel = page.locator('[data-order-panel]')
      await expect(panel).toBeVisible()
      await expect(panel).toHaveAttribute('data-order-configured', 'true')
      await expect(page.locator('#confirm-order-button')).toHaveText('Confirm order (demo)')
      await expect(page.locator('[data-order-hint]')).toContainText('server-only merchant token')
      expect(await page.content()).not.toContain(TOKEN)

      await page.locator('#confirm-order-button').click()
      const confirmation = page.locator('[data-order-confirmation]')
      await expect(confirmation).toBeVisible()
      await expect(page.locator('[data-order-status]')).toHaveText('Order confirmed.')
      await expect(page.locator('[data-order-error]')).toBeHidden()
      const orderId = (await page.locator('.order-confirmation .order-meta code').textContent()) ?? ''
      expect(orderId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      await expect(page.locator('.order-confirmation .order-meta strong')).toHaveText('operator-mia')
      await expect(page.locator('.order-confirmation time')).toHaveAttribute('datetime', CONFIRMED_AT)
      const renderedLines = await page
        .locator('[data-order-line]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-order-line')))
      expect(renderedLines).toEqual([lineA, lineB].sort())
      await expect(page.locator('[data-order-line]')).toHaveCount(2)
      await expect(page.locator('[data-cart-line]')).toHaveCount(2)
      await expect(page.locator('#confirm-order-button')).toBeEnabled()
      expect(await page.content()).not.toContain(TOKEN)
      await expectNoHorizontalOverflow(page)

      // An unchanged retry replays the stored confirmation without a reload.
      await page.evaluate(() => {
        ;(window as unknown as { __orderMarker?: string }).__orderMarker = 'kept'
      })
      await page.locator('#confirm-order-button').click()
      await expect(page.locator('[data-order-status]')).toHaveText(
        'Order confirmation replayed (already confirmed).',
      )
      await expect(page.locator('.order-confirmation .order-meta code')).toHaveText(orderId)
      await expect(page.locator('.order-confirmation time')).toHaveAttribute('datetime', CONFIRMED_AT)
      expect(await page.evaluate(() => (window as unknown as { __orderMarker?: string }).__orderMarker)).toBe(
        'kept',
      )
      expect(harness.orderStatuses).toEqual([201, 200])

      // Editing a confirmed cart line changes the mapping and surfaces the service conflict
      // without reloading, mutating the cart, or replacing the stored confirmation summary.
      await attachCartLine(page, SESSION_C, SUB_C, lineB)
      await page.reload()
      await expect(page.locator('[data-order-id]')).toHaveText(orderId)
      await expect(page.locator('[data-cart-line]')).toHaveCount(2)
      await expect(page.locator(`[data-cart-line="${lineA}"]`)).toContainText('ALPHA 56')
      await expect(page.locator(`[data-cart-line="${lineB}"]`)).toContainText('CHARLIE 56')
      await page.evaluate(() => {
        ;(window as unknown as { __orderMarker?: string }).__orderMarker = 'kept-after-edit'
      })
      await page.locator('#confirm-order-button').click()
      const error = page.locator('[data-order-error]')
      await expect(error).toBeVisible()
      await expect(error).toHaveAttribute('role', 'alert')
      await expect(error).toContainText('A cart line changed after this order was confirmed')
      await expect(error).toContainText(lineB)
      await expect(page.locator('[data-order-status]')).toBeHidden()
      await expect(confirmation).toBeVisible()
      await expect(page.locator('.order-confirmation .order-meta code')).toHaveText(orderId)
      await expect(page.locator('.order-confirmation time')).toHaveAttribute('datetime', CONFIRMED_AT)
      await expect(page.locator('[data-cart-line]')).toHaveCount(2)
      await expect(page.locator(`[data-cart-line="${lineA}"]`)).toContainText('ALPHA 56')
      await expect(page.locator(`[data-cart-line="${lineB}"]`)).toContainText('CHARLIE 56')
      expect(await page.evaluate(() => (window as unknown as { __orderMarker?: string }).__orderMarker)).toBe(
        'kept-after-edit',
      )
      expect(harness.orderStatuses).toEqual([201, 200, 409])

      // A malformed non-JSON /order.php response is handled by parseOrderJson as
      // an allowlisted-style failure without throwing or replacing the summary.
      await page.route('**/order.php', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: 'not-json' }),
      )
      await page.locator('#confirm-order-button').click()
      await expect(error).toHaveText('Order confirmation failed. Try again later.')
      await expect(error).toBeVisible()
      await expect(page.locator('[data-order-status]')).toBeHidden()
      await expect(confirmation).toBeVisible()
      await expect(page.locator('.order-confirmation .order-meta code')).toHaveText(orderId)
      await expect(page.locator('#confirm-order-button')).toBeEnabled()
      await page.unroute('**/order.php')

      await expectNoHorizontalOverflow(page)
      expect(await page.content()).not.toContain(TOKEN)
      expect(pageIssues.consoleErrors.join('\n')).not.toContain(TOKEN)
      expect(pageIssues.pageErrors.join('\n')).not.toContain(TOKEN)
      // The intentional conflict response logs the browser's 409 resource error;
      // no other console or page errors are expected.
      expectNoUnexpectedConsoleErrors(pageIssues, [409])
    })
  })
}

test('PHP storefront shows the unconfigured hint and failed confirm state at phone width', async ({
  page,
}) => {
  test.skip('reason' in runtime, 'reason' in runtime ? runtime.reason : 'PHP unavailable')
  test.setTimeout(120_000)
  const pageIssues = capturePageErrors(page)
  await withStore(page, { viewport: { width: 390, height: 844 } }, async (harness) => {
    await page.goto(`${harness.shopUrl}/`)
    const lineA = await attachCartLine(page, SESSION_A, SUB_A)
    expect(lineA).toMatch(/^[0-9a-f-]+$/)
    await page.reload()

    const panel = page.locator('[data-order-panel]')
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute('data-order-configured', 'false')
    await expect(page.locator('[data-order-hint]')).toContainText('MERCHANT_TOKEN')
    await expect(page.locator('[data-order-hint]')).toContainText('No token is shown in the browser')
    await expect(page.locator('#confirm-order-button')).toBeVisible()
    await expect(page.locator('[data-order-confirmation]')).toBeHidden()
    await expectNoHorizontalOverflow(page)

    await page.locator('#confirm-order-button').click()
    const error = page.locator('[data-order-error]')
    await expect(error).toBeVisible()
    await expect(error).toHaveAttribute('role', 'alert')
    await expect(error).toHaveText('Order confirmation is not configured on the server.')
    await expect(page.locator('[data-order-status]')).toBeHidden()
    await expect(page.locator('[data-order-confirmation]')).toBeHidden()
    await expect(page.locator('[data-cart-line]')).toHaveCount(1)
    expect(harness.orderRequests).toHaveLength(0)
    expect(harness.orderStatuses).toEqual([])
    expect(await page.content()).not.toContain(TOKEN)
    await expectNoHorizontalOverflow(page)
    // The intentional unconfigured 503 logs the browser's resource error only.
    expectNoUnexpectedConsoleErrors(pageIssues, [503])
  })
})
