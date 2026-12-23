import { expect, type Locator, type Page } from '@playwright/test'
import type { MerchantDraft } from '../../src/merchant/draft.ts'
import {
  artworkGroup,
  button,
  calibratedSurface,
  captionLayer,
  captionRules,
  gotoEditor,
  label,
  merchantDraft,
  openMerchantDraft,
  openShopperPreview,
  permissions,
  shopperDialog,
  starting,
  waitForShopperFonts,
} from './shopper-helpers'

export const DESKTOP = { width: 1440, height: 900 } as const
export const MOBILE = { width: 390, height: 844 } as const

export type Viewport = { width: number; height: number }
export type PathSnapshot = {
  d: string
  x: number
  y: number
  width: number
  height: number
}

export function chainringDraft(overrides: Partial<MerchantDraft> = {}): MerchantDraft {
  return merchantDraft({
    surface: calibratedSurface('chainring.png'),
    sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE', curved: true, direction: 'up', radius: 85 }),
        permissions({ move: true }),
        { ...captionRules(6, ['Inter', 'Oswald']), required: true },
      ),
    ],
    finishes: [
      { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
      { id: 'black', name: 'Black oxide', color: '#111111' },
    ],
    ...overrides,
  })
}

export const guidedRoot = (dialog: Locator) => dialog.locator('[data-guided-shopper]')
export const tryFlowButton = (dialog: Locator) => button(dialog, 'Try shopper flow')
export const guidedName = (dialog: Locator) => label(dialog, 'Name')
export const guidedFont = (dialog: Locator) => label(dialog, 'Font')
export const guidedFinish = (dialog: Locator) => label(dialog, 'Finish')
export const fitFeedback = (dialog: Locator) => dialog.locator('[data-shopper-fit-feedback]')
export const readyFeedback = (dialog: Locator) => fitFeedback(dialog).locator('.guided-feedback-ready')
export const feedbackAlert = (dialog: Locator) => fitFeedback(dialog).getByRole('alert')
export const exampleCard = (dialog: Locator) => dialog.locator('[data-shopper-example]')
export const affectedNotice = (dialog: Locator) => dialog.locator('[data-shopper-affected-letters]')
export const adviceNotice = (dialog: Locator) => dialog.locator('.guided-advice')

export async function openPreview(page: Page, editorUrl: string, draft: MerchantDraft, viewport?: Viewport) {
  await gotoEditor(page, editorUrl)
  await openMerchantDraft(page, draft)
  if (viewport) {
    await page.setViewportSize(viewport)
    if (viewport.width <= 900) {
      const inspector = button(page, 'Inspector')
      await expect(inspector).toBeVisible()
      await inspector.click()
      await expect(button(page, 'Preview as shopper')).toBeVisible()
    }
  }
  return openShopperPreview(page)
}

export async function enterGuidedFlow(dialog: Locator) {
  const tryButton = tryFlowButton(dialog)
  await expect(tryButton).toBeVisible()
  await tryButton.click()
  await expect(guidedRoot(dialog)).toBeVisible()
  await waitForShopperFonts(dialog)
  return dialog
}

export async function openGuidedFlow(
  page: Page,
  editorUrl: string,
  draft: MerchantDraft,
  viewport?: Viewport,
) {
  const dialog = await openPreview(page, editorUrl, draft, viewport)
  return enterGuidedFlow(dialog)
}

export async function fillName(dialog: Locator, value: string) {
  const input = guidedName(dialog)
  await expect(input).toBeVisible()
  await expect(input).toBeEnabled()
  await input.fill(value)
  await expect(input).toHaveValue(value)
  return input
}

export async function chooseFinish(dialog: Locator, finishId: string) {
  const select = guidedFinish(dialog)
  await expect(select).toBeVisible()
  await select.selectOption(finishId)
  await expect(select).toHaveValue(finishId)
  return select
}

export async function pathSnapshots(
  dialog: Locator,
  layerId: string,
  crossing: boolean,
): Promise<PathSnapshot[]> {
  const selector = crossing ? 'path[data-crossing]' : 'path:not([data-crossing])'
  const paths = artworkGroup(dialog, layerId).locator(selector)
  if ((await paths.count()) > 0) await expect(paths.first()).toBeVisible()
  return paths.evaluateAll((nodes) =>
    nodes.map((node) => {
      if (!(node instanceof SVGPathElement)) throw new Error('Expected SVG path')
      const box = node.getBBox()
      return {
        d: node.getAttribute('d') ?? '',
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      }
    }),
  )
}

export async function fullPaths(dialog: Locator, layerId = 'caption') {
  return pathSnapshots(dialog, layerId, false)
}

export async function crossingPaths(dialog: Locator, layerId = 'caption') {
  return pathSnapshots(dialog, layerId, true)
}

export function expectSamePaths(actual: PathSnapshot[], expected: PathSnapshot[], context = 'paths') {
  expect(
    actual.map((path) => path.d),
    `${context}: path data`,
  ).toEqual(expected.map((path) => path.d))
  expect(actual, `${context}: path count`).toHaveLength(expected.length)
  for (const [index, want] of expected.entries()) {
    const got = actual[index]
    expect(got.x, `${context} ${index}: x`).toBeCloseTo(want.x, 6)
    expect(got.y, `${context} ${index}: y`).toBeCloseTo(want.y, 6)
    expect(got.width, `${context} ${index}: width`).toBeCloseTo(want.width, 6)
    expect(got.height, `${context} ${index}: height`).toBeCloseTo(want.height, 6)
  }
}

export async function expectReady(dialog: Locator) {
  await expect(exampleCard(dialog)).toBeVisible()
  await expect(readyFeedback(dialog)).toHaveText(
    'This design fits the engraving area. Ready for the next step.',
  )
  await expect(feedbackAlert(dialog)).toHaveCount(0)
}

export async function expectNoHorizontalOverflow(page: Page, dialog: Locator, viewport: Viewport) {
  const dialogBox = await dialog.boundingBox()
  expect(dialogBox).not.toBeNull()
  expect(dialogBox!.x).toBeGreaterThanOrEqual(-0.5)
  expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(viewport.width + 0.5)
  expect(dialogBox!.y).toBeGreaterThanOrEqual(-0.5)
  expect(dialogBox!.y + dialogBox!.height).toBeLessThanOrEqual(viewport.height + 0.5)

  const metrics = await page.evaluate(() => {
    const root = document.querySelector('[data-guided-shopper]')
    if (!root) throw new Error('Missing guided shopper root')
    const width = window.innerWidth
    const offenders: {
      tag: string
      className: string
      text: string
      left: number
      right: number
    }[] = []
    for (const element of Array.from(root.querySelectorAll('*'))) {
      if (element instanceof SVGElement) continue
      const style = window.getComputedStyle(element)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      const rect = element.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) continue
      if (rect.left < -1 || rect.right > width + 1) {
        offenders.push({
          tag: element.tagName,
          className: element.className.toString().slice(0, 80),
          text: (element.textContent ?? '').trim().slice(0, 80),
          left: rect.left,
          right: rect.right,
        })
      }
    }
    const guided = root as HTMLElement
    return {
      innerWidth: width,
      documentScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      guidedScrollWidth: guided.scrollWidth,
      guidedClientWidth: guided.clientWidth,
      offenders,
    }
  })
  expect(metrics.documentScrollWidth).toBeLessThanOrEqual(metrics.innerWidth)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.innerWidth)
  expect(metrics.guidedScrollWidth).toBeLessThanOrEqual(metrics.guidedClientWidth + 1)
  expect(metrics.offenders).toEqual([])
}

export async function expectLocatorWithinViewport(locator: Locator, viewport: Viewport, labelText: string) {
  await expect(locator).toBeVisible()
  const box = await locator.boundingBox()
  expect(box, `${labelText}: missing box`).not.toBeNull()
  expect(box!.x, `${labelText}: left`).toBeGreaterThanOrEqual(-0.5)
  expect(box!.x + box!.width, `${labelText}: right`).toBeLessThanOrEqual(viewport.width + 0.5)
  expect(box!.y, `${labelText}: top`).toBeGreaterThanOrEqual(-0.5)
  expect(box!.y + box!.height, `${labelText}: bottom`).toBeLessThanOrEqual(viewport.height + 0.5)
}

export function shopperDialogFromPage(page: Page) {
  return shopperDialog(page)
}
