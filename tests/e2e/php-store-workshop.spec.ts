import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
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
const ORDER_ID = '77777777-8888-4999-8aaa-bbbbbbbbbbbb'
const REVISION = '88888888-9999-4aaa-8bbb-cccccccccccc'
const SESSION = '11111111-2222-4333-8444-555555555555'
const SUBMISSION = '55555555-6666-4777-8888-999999999999'
const TOKEN = 'SYNTH_E2E_WORKSHOP_SECRET_TOKEN_60'
const CONFIRMED_AT = '2026-12-25T10:11:12.000Z'
const PUBLISHED_AT = '2026-12-24T12:05:00.000Z'
const CREATED_AT = '2026-12-24T12:00:00.000Z'
const EXPORT_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="2mm" viewBox="0 0 10 2" fill="black" stroke="none"><path d="M0 0h10v2H0z"/></svg>'
const EXPORT_PDF = Buffer.concat([
  Buffer.from('%PDF-1.7\n'),
  Buffer.from([0x00, 0xff, 0xfe, 0x0d, 0x0a, 0x80]),
  Buffer.from('\n%%EOF\n'),
])

type Json = Record<string, unknown>

function workshopLine(overrides: Json = {}): Json {
  const line: Json = {
    orderLineId: 'line-a',
    submissionId: SUBMISSION,
    sessionId: SESSION,
    variantId: VARIANT,
    revisionId: REVISION,
    name: 'ALPHA 56',
    finishId: 'satin',
    finish: { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
    targetLayerId: 'caption',
    submissionCreatedAt: CREATED_AT,
    variant: { id: VARIANT, name: 'PASS QUEST 56T four-bolt AERO' },
    face: { id: 'pictured-front', name: 'Pictured face' },
    revision: {
      revisionId: REVISION,
      publishedBy: 'operator-mia',
      publishedAt: PUBLISHED_AT,
      contentSha256: 'a'.repeat(64),
      assetsSha256: 'b'.repeat(64),
    },
    preview: {
      targetLayerId: 'caption',
      name: 'ALPHA 56',
      placement: {
        layerId: 'caption',
        x: 1,
        y: -85,
        rotation: 0,
        size: 10,
        curved: true,
        direction: 'up',
        radius: 85,
        spacing: 0.4,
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
    itemFit: {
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
    },
    machineFit: { status: 'unknown', advisory: true, reviewRequired: false },
    reproducible: true,
    reproductionIssues: [],
    productionOutputAllowed: true,
    ...overrides,
  }
  if (!Object.prototype.hasOwnProperty.call(overrides, 'preview') && typeof overrides.name === 'string') {
    line.preview = { ...(line.preview as Json), name: overrides.name }
  }
  return line
}

function workshopResponse(orderId = ORDER_ID, overrides: Json = {}): Json {
  return {
    shopId: SHOP,
    orderId,
    confirmedBy: 'operator-mia',
    confirmedAt: CONFIRMED_AT,
    status: 'ready',
    productionOutputAllowed: true,
    machineReviewRequired: false,
    lines: [workshopLine()],
    ...overrides,
  }
}

type Harness = {
  shopUrl: string
  mock: MockService
  requests: RecordedRequest[]
}

async function withWorkshopStore(
  page: Page,
  options: {
    viewport: { width: number; height: number }
    buildResponse: (orderId: string) => Json
  },
  run: (harness: Harness) => Promise<void>,
): Promise<void> {
  await page.setViewportSize(options.viewport)
  const mock = new MockService()
  const dist = createEmbedDist()
  const sessionSaveDir = mkdtempSync(join(tmpdir(), 'engraving-e2e-workshop-'))
  let server: PhpServer | undefined
  const requests: RecordedRequest[] = []
  mock.respond = (request) => {
    if (request.method === 'GET') {
      const match = request.url.match(/^\/shops\/workshop-a\/orders\/([^/]+)\/workshop$/)
      if (match) {
        requests.push(request)
        return {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
          body: JSON.stringify(options.buildResponse(match[1])),
        }
      }
      const exportMatch = request.url.match(
        /^\/shops\/workshop-a\/orders\/([^/]+)\/lines\/([^/]+)\/(artwork\.svg|placement\.pdf)$/,
      )
      if (exportMatch) {
        requests.push(request)
        return exportMatch[3] === 'artwork.svg'
          ? {
              status: 200,
              headers: { 'content-type': 'image/svg+xml; charset=utf-8' },
              body: EXPORT_SVG,
            }
          : {
              status: 200,
              headers: { 'content-type': 'application/pdf' },
              body: EXPORT_PDF,
            }
      }
    }
    return {
      status: 404,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ error: 'not_found' }),
    }
  }
  try {
    await mock.start()
    server = await startPhpServer({
      php: phpPath,
      serviceUrl: mock.url,
      embedDistDir: dist.dir,
      sessionSaveDir,
      merchantToken: TOKEN,
    })
    await run({ shopUrl: server.url, mock, requests })
  } finally {
    await server?.stop()
    await mock.stop()
    dist.cleanup()
    rmSync(sessionSaveDir, { recursive: true, force: true })
  }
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

async function expectSafeExportLinks(
  page: Page,
  orderId: string,
  expected: Array<{ lineId: string; formats: Array<'svg' | 'pdf'> }>,
): Promise<void> {
  let total = 0
  for (const line of expected) {
    const links = page.locator(`[data-workshop-line="${line.lineId}"] a`)
    await expect(links).toHaveCount(line.formats.length)
    total += line.formats.length
    for (const [index, format] of line.formats.entries()) {
      const link = links.nth(index)
      const expectedHref = `/workshop.php?orderId=${orderId}&lineId=${line.lineId}&export=${format}`
      await expect(link).toHaveAttribute('href', expectedHref)
      await expect(link).toHaveAttribute('data-export-link', format)
      await expect(link).toHaveAttribute('download', '')
      await expect(link).not.toHaveAttribute('target')
      await expect(link).not.toHaveAttribute('rel')
      const attrs = await link.evaluate((node) =>
        Array.from(node.attributes)
          .map((attribute) => attribute.name.toLowerCase())
          .sort(),
      )
      expect(attrs).toEqual(['class', 'data-export-link', 'download', 'href'])
      const text = format === 'svg' ? 'Download SVG artwork' : 'Download placement PDF (1:1)'
      await expect(link).toHaveText(text)
      expect(expectedHref.startsWith(`/workshop.php?orderId=${orderId}&lineId=${line.lineId}&export=`)).toBe(
        true,
      )
      expect(expectedHref.includes('javascript:')).toBe(false)
    }
  }
  await expect(page.locator('main a')).toHaveCount(total)
  await expect(page.locator('main [contenteditable]')).toHaveCount(0)
  const hrefs = await page
    .locator('main a')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))
  for (const href of hrefs) {
    expect(href.startsWith('/workshop.php?orderId=')).toBe(true)
  }
}

async function expectReadOnlyInertSvg(page: Page, expectedPath: string): Promise<void> {
  expect(await page.locator('script').count()).toBe(0)
  expect(await page.locator('form, button, input, textarea, select, iframe, object, embed').count()).toBe(0)
  expect(await page.locator('main [contenteditable]').count()).toBe(0)
  const svgChecks = await page.locator('svg.cart-preview-svg').evaluateAll((nodes) =>
    nodes.map((node) => {
      const elements = [node, ...Array.from(node.querySelectorAll('*'))]
      return {
        tags: elements.map((element) => element.tagName.toLowerCase()),
        attrs: elements.map((element) =>
          Array.from(element.attributes).map((attribute) => attribute.name.toLowerCase()),
        ),
        path: node.querySelector('path')?.getAttribute('d') ?? '',
        hasDataX: node.querySelector('[data-x]') !== null,
      }
    }),
  )
  expect(svgChecks.length).toBeGreaterThan(0)
  for (const check of svgChecks) {
    expect(check.tags.every((tag) => ['svg', 'g', 'path'].includes(tag))).toBe(true)
    for (const attrs of check.attrs) {
      for (const name of attrs) {
        expect(name.startsWith('on')).toBe(false)
        expect(['href', 'xlink:href', 'src', 'style'].includes(name)).toBe(false)
      }
    }
    expect(check.hasDataX).toBe(false)
  }
  expect(svgChecks.some((check) => check.path.includes(expectedPath))).toBe(true)
  expect(await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined()
}

test('PHP workshop page renders ready order with escaped text, inert preview and no overflow on desktop and phone', async ({
  page,
}) => {
  test.skip('reason' in runtime, 'reason' in runtime ? runtime.reason : 'PHP unavailable')
  test.setTimeout(120_000)
  const issueLog = capturePageErrors(page)
  const rawName = '  Cafe\u0301 </h2><script>window.__xss=1</script> 56  '
  const dangerousConfirmedBy = 'Mia <b>&"Ops"</b>'
  const dangerousFinish = 'Satin <img src=x onerror=alert(1)>'
  const dangerousVariant = 'Variant </strong><script>alert(2)</script>'
  const dangerousFace = 'Face <iframe src=x>'
  const dangerousPublisher = 'Publisher <svg onload=alert(3)>'
  const dangerousPath = 'M0 0L10 10Z" data-x="1'

  const readyLineA = workshopLine({
    orderLineId: 'line-a',
    name: rawName,
    finish: { id: 'satin', name: dangerousFinish, color: '#A9B4C0' },
    variant: { id: VARIANT, name: dangerousVariant },
    face: { id: 'pictured-front', name: dangerousFace },
    revision: {
      revisionId: REVISION,
      publishedBy: dangerousPublisher,
      publishedAt: PUBLISHED_AT,
      contentSha256: 'c'.repeat(64),
      assetsSha256: 'd'.repeat(64),
    },
    preview: {
      targetLayerId: 'caption',
      name: rawName,
      placement: {
        layerId: 'caption',
        x: 1,
        y: -85,
        rotation: 0,
        size: 10,
        curved: true,
        direction: 'up',
        radius: 85,
        spacing: 0.4,
      },
      layers: [
        {
          layerId: 'caption',
          type: 'text',
          paths: [dangerousPath],
          bounds: { x: -5, y: -90, width: 10, height: 10 },
          baseline: { length: 5, descent: 2 },
          valid: true,
          error: '',
        },
      ],
    },
  })
  const readyLineB = workshopLine({
    orderLineId: 'line-b',
    name: 'BRAVO 56',
    machineFit: { status: 'inside', advisory: true, reviewRequired: false },
  })
  const buildResponse = (orderId: string) =>
    workshopResponse(orderId, {
      confirmedBy: dangerousConfirmedBy,
      lines: [readyLineB, readyLineA],
    })

  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ] as const) {
    await withWorkshopStore(page, { viewport, buildResponse }, async ({ shopUrl, requests }) => {
      const issuesBefore = issueLog.consoleErrors.length + issueLog.pageErrors.length
      const response = await page.goto(`${shopUrl}/workshop.php?orderId=${ORDER_ID}`)
      expect(response?.status()).toBe(200)
      expect(response?.headers()['content-type']).toBe('text/html; charset=UTF-8')
      expect(response?.headers()['cache-control']).toBe('no-store')
      expect(requests).toHaveLength(1)
      expect(requests[0].url).toBe(`/shops/${SHOP}/orders/${ORDER_ID}/workshop`)
      expect(requests[0].headers.authorization).toBe(`Bearer ${TOKEN}`)

      const banner = page.locator('.workshop-banner')
      await expect(banner).toHaveAttribute('data-workshop-status', 'ready')
      await expect(banner).toHaveAttribute('data-production-output-allowed', 'true')
      await expect(banner).toHaveAttribute('data-machine-review-required', 'false')
      await expect(banner.locator('h2')).toHaveText('Ready')
      await expect(banner).toContainText('Production output allowed: yes')
      await expect(banner).toContainText('Machine review required: no')

      const lineIds = await page
        .locator('[data-workshop-line]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-workshop-line')))
      expect(lineIds).toEqual(['line-a', 'line-b'])
      const lineA = page.locator('[data-workshop-line="line-a"]')
      await expect(lineA).toHaveAttribute('data-reproducible', 'true')
      await expect(lineA.locator('.workshop-line-name')).toHaveText(rawName)
      expect(await lineA.locator('.workshop-line-name').evaluate((node) => node.textContent)).toBe(rawName)
      await expect(lineA.locator('.workshop-finish')).toContainText(dangerousFinish)
      await expect(lineA.locator('.workshop-meta')).toContainText(dangerousVariant)
      await expect(lineA.locator('.workshop-meta')).toContainText(dangerousFace)
      await expect(lineA.locator('.workshop-revision')).toContainText(dangerousPublisher)
      await expect(lineA.locator('.workshop-revision')).toContainText('c'.repeat(64))
      await expect(lineA.locator('.workshop-revision')).toContainText('d'.repeat(64))
      await expect(lineA.locator('.workshop-fit')).toHaveAttribute('data-item-fit', 'valid')
      await expect(lineA.locator('.workshop-fit')).toContainText('Item fit: valid')
      await expect(lineA.locator('.workshop-machine-fit')).toContainText(
        'Machine fit: unknown — unknown — no marking field or measurement available (advisory; review required: no)',
      )
      await expect(page.locator('[data-workshop-line="line-b"] .workshop-machine-fit')).toHaveAttribute(
        'data-machine-fit',
        'inside',
      )

      const html = await page.content()
      expect(html).not.toContain(TOKEN)
      expect(html).not.toContain('<script>')
      expect(html).not.toContain('<img')
      expect(html).not.toContain('<iframe')
      expect(html).not.toContain('data-x="1"')
      await expectReadOnlyInertSvg(page, dangerousPath)
      await expectSafeExportLinks(page, ORDER_ID, [
        { lineId: 'line-a', formats: ['svg', 'pdf'] },
        { lineId: 'line-b', formats: ['svg', 'pdf'] },
      ])
      await expectNoHorizontalOverflow(page)

      expect(issueLog.pageErrors).toEqual([])
      expect(issueLog.consoleErrors.length).toBe(issuesBefore)
    })
  }
})

test('PHP workshop page renders hold_review state, issues and separate machine fit at phone width', async ({
  page,
}) => {
  test.skip('reason' in runtime, 'reason' in runtime ? runtime.reason : 'PHP unavailable')
  test.setTimeout(120_000)
  const issueLog = capturePageErrors(page)
  const holdLineA = workshopLine({
    orderLineId: 'line-a',
    name: 'HELD LINE',
    revision: null,
    preview: null,
    machineFit: { status: 'outside', advisory: true, reviewRequired: true },
    itemFit: {
      valid: false,
      blockers: [{ code: 'out-of-area', layerId: 'caption' }],
      affectedLetters: [{ layerId: 'caption', index: 0, char: 'A', outside: 'M0 0L2 2Z' }],
      layers: [
        {
          layerId: 'caption',
          type: 'text',
          valid: false,
          error: 'outside',
          outsideCount: 2,
          bounds: { x: -5, y: -90, width: 10, height: 10 },
        },
      ],
    },
    reproducible: false,
    reproductionIssues: ['revision_missing', 'preset_mismatch', 'geometry_mismatch'],
    productionOutputAllowed: false,
  })
  const holdLineB = workshopLine({ orderLineId: 'line-b', name: 'GOOD LINE' })
  const buildResponse = (orderId: string) =>
    workshopResponse(orderId, {
      status: 'hold_review',
      productionOutputAllowed: false,
      machineReviewRequired: true,
      lines: [holdLineA, holdLineB],
    })

  await withWorkshopStore(
    page,
    { viewport: { width: 390, height: 844 }, buildResponse },
    async ({ shopUrl }) => {
      const response = await page.goto(`${shopUrl}/workshop.php?orderId=${ORDER_ID}`)
      expect(response?.status()).toBe(200)
      const banner = page.locator('.workshop-banner')
      await expect(banner).toHaveAttribute('data-workshop-status', 'hold_review')
      await expect(banner).toHaveAttribute('data-production-output-allowed', 'false')
      await expect(banner).toHaveAttribute('data-machine-review-required', 'true')
      await expect(banner.locator('h2')).toContainText('Hold for review')
      await expect(banner.locator('h2')).toContainText('production output disabled')
      await expect(banner).toContainText('Production output allowed: no')
      await expect(banner).toContainText('Machine review required: yes')

      const lineA = page.locator('[data-workshop-line="line-a"]')
      await expect(lineA).toHaveAttribute('data-reproducible', 'false')
      await expect(lineA.locator('.workshop-line-name')).toHaveText('HELD LINE')
      await expect(lineA.locator('.workshop-line-status')).toContainText('Production output: disabled')
      await expect(lineA.locator('.workshop-issues')).toHaveAttribute(
        'data-reproduction-issues',
        'revision_missing preset_mismatch geometry_mismatch',
      )
      for (const code of ['revision_missing', 'preset_mismatch', 'geometry_mismatch']) {
        await expect(lineA.locator('.workshop-issues')).toContainText(code)
      }
      await expect(lineA.locator('.workshop-fit')).toHaveAttribute('data-item-fit', 'invalid')
      await expect(lineA.locator('.workshop-fit')).toContainText('Blockers: 1')
      await expect(lineA.locator('.workshop-fit')).toContainText('out-of-area')
      await expect(lineA.locator('.workshop-fit')).toContainText('Affected letters: 1')
      await expect(lineA.locator('.workshop-machine-fit')).toHaveAttribute('data-machine-fit', 'outside')
      await expect(lineA.locator('.workshop-machine-fit')).toContainText('known reach conflict')
      await expect(lineA.locator('.workshop-machine-fit')).toContainText('review required: yes')
      await expect(lineA.locator('.preview-missing')).toContainText('Preview unavailable')
      await expect(lineA.getByText('Pinned revision metadata unavailable.')).toBeVisible()
      await expect(lineA.locator('a')).toHaveCount(0)
      await expect(lineA.locator('[data-export-held="true"]')).toContainText('No download is available.')

      const lineB = page.locator('[data-workshop-line="line-b"]')
      await expect(lineB).toHaveAttribute('data-reproducible', 'true')
      await expect(lineB.locator('.workshop-line-name')).toHaveText('GOOD LINE')
      await expect(lineB.locator('.workshop-line-status')).toContainText('Production output: allowed')
      await expect(lineB.locator('.workshop-machine-fit')).toHaveAttribute('data-machine-fit', 'unknown')
      await expectReadOnlyInertSvg(page, 'M0 0L10 10Z')
      await expectSafeExportLinks(page, ORDER_ID, [{ lineId: 'line-b', formats: ['svg', 'pdf'] }])
      await expectNoHorizontalOverflow(page)

      const html = await page.content()
      expect(html).not.toContain(TOKEN)
      expect(html).not.toContain('data-x="1"')
      expect(issueLog.pageErrors).toEqual([])
      expect(issueLog.consoleErrors).toEqual([])
    },
  )
})

test('PHP workshop export links download exact SVG and PDF bytes without browser credentials reaching the service', async ({
  page,
}) => {
  test.skip('reason' in runtime, 'reason' in runtime ? runtime.reason : 'PHP unavailable')
  test.setTimeout(120_000)
  const issueLog = capturePageErrors(page)
  const buildResponse = (orderId: string) =>
    workshopResponse(orderId, {
      lines: [workshopLine({ orderLineId: 'line-a', name: 'ALPINE' })],
    })
  await withWorkshopStore(
    page,
    { viewport: { width: 1280, height: 900 }, buildResponse },
    async ({ shopUrl, requests }) => {
      const response = await page.goto(`${shopUrl}/workshop.php?orderId=${ORDER_ID}`)
      expect(response?.status()).toBe(200)
      await expectSafeExportLinks(page, ORDER_ID, [{ lineId: 'line-a', formats: ['svg', 'pdf'] }])

      const svgLink = page.locator('[data-workshop-line="line-a"] [data-export-link="svg"]')
      const [svgDownload] = await Promise.all([page.waitForEvent('download'), svgLink.click()])
      expect(svgDownload.suggestedFilename()).toBe(`${ORDER_ID}-line-a-artwork.svg`)
      const svgPath = await svgDownload.path()
      expect(svgPath).toBeTruthy()
      expect(readFileSync(svgPath!, 'utf8')).toBe(EXPORT_SVG)

      const pdfLink = page.locator('[data-workshop-line="line-a"] [data-export-link="pdf"]')
      const [pdfDownload] = await Promise.all([page.waitForEvent('download'), pdfLink.click()])
      expect(pdfDownload.suggestedFilename()).toBe(`${ORDER_ID}-line-a-placement.pdf`)
      const pdfPath = await pdfDownload.path()
      expect(pdfPath).toBeTruthy()
      expect(readFileSync(pdfPath!).equals(EXPORT_PDF)).toBe(true)

      expect(requests).toHaveLength(3)
      expect(requests[0].url).toBe(`/shops/${SHOP}/orders/${ORDER_ID}/workshop`)
      expect(requests[0].headers.authorization).toBe(`Bearer ${TOKEN}`)
      expect(requests[1].url).toBe(`/shops/${SHOP}/orders/${ORDER_ID}/lines/line-a/artwork.svg`)
      expect(requests[1].headers.authorization).toBe(`Bearer ${TOKEN}`)
      expect(requests[1].headers.cookie).toBeUndefined()
      expect(requests[2].url).toBe(`/shops/${SHOP}/orders/${ORDER_ID}/lines/line-a/placement.pdf`)
      expect(requests[2].headers.authorization).toBe(`Bearer ${TOKEN}`)
      expect(requests[2].headers.cookie).toBeUndefined()
      const html = await page.content()
      expect(html).not.toContain(TOKEN)
      await expectNoHorizontalOverflow(page)
      expect(issueLog.pageErrors).toEqual([])
      expect(issueLog.consoleErrors).toEqual([])
    },
  )
})
