import { expect, type Locator, type Page } from '@playwright/test'
import type { MerchantDraft } from '../../src/merchant/draft.ts'
import type { MerchantVariant } from '../../src/merchant/variant.ts'
import type { ShopperSubmissionSnapshot } from '../../src/shopper/submission.ts'
import { shopperDialog, waitForShopperFonts } from './shopper-helpers'
import type { Viewport } from './shopper-guided-helpers'

export type SubmissionBehavior = 'none' | 'sync' | 'throw' | 'pending'

export type HarnessOptions = {
  behavior?: SubmissionBehavior
  errorMessage?: string
  preloadInter?: boolean
  passFonts?: boolean
  strict?: boolean
  viewport?: Viewport
  waitForFonts?: boolean
}

export type SubmissionCall = {
  snapshot: ShopperSubmissionSnapshot
  keys: string[]
  placementKeys: string[]
  finishKeys: string[]
  frozen: boolean
  frozenNodes: Record<string, boolean>
  mutationErrors: Record<string, string>
}

export type HarnessState = {
  behavior: SubmissionBehavior
  callCount: number
  exitCount: number
  pendingCount: number
  exited: boolean
  rootMounted: boolean
}

type HarnessHandle = {
  getState: () => HarnessState
  getCalls: () => SubmissionCall[]
  setBehavior: (behavior: SubmissionBehavior, errorMessage?: string) => void
  resolveNext: () => boolean
  rejectNext: (message?: string) => boolean
  unmount: () => void
}

type HarnessWindow = Window & {
  __shopperSubmission?: HarnessHandle
}

export function submissionVariant(draft: MerchantDraft, finishId = ''): MerchantVariant {
  return {
    kind: 'merchant-variant',
    version: 1,
    units: 'mm',
    preset: draft,
    finishId,
    review: { status: 'unreviewed' },
  }
}

export async function openSubmissionHarness(
  page: Page,
  editorUrl: string,
  variant: MerchantVariant,
  options: HarnessOptions = {},
) {
  const config = {
    variant,
    behavior: options.behavior ?? 'sync',
    errorMessage: options.errorMessage,
    preloadInter: options.preloadInter ?? true,
    passFonts: options.passFonts ?? false,
    strict: options.strict ?? false,
  }
  await page.addInitScript((value) => {
    ;(window as unknown as { __SHOPPER_SUBMISSION_CONFIG__?: typeof value }).__SHOPPER_SUBMISSION_CONFIG__ =
      value
  }, config)
  if (options.viewport) await page.setViewportSize(options.viewport)
  await page.goto(new URL('/tests/fixtures/shopper-submission.html', editorUrl).href)
  const dialog = shopperDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-guided-shopper]')).toBeVisible()
  if (options.waitForFonts !== false) await waitForShopperFonts(dialog)
  return dialog
}

export async function submissionState(page: Page): Promise<HarnessState> {
  return page.evaluate(() => {
    const handle = (window as unknown as HarnessWindow).__shopperSubmission
    if (!handle) throw new Error('Missing shopper submission harness handle')
    return handle.getState()
  })
}

export async function submissionCalls(page: Page): Promise<SubmissionCall[]> {
  return page.evaluate(() => {
    const handle = (window as unknown as HarnessWindow).__shopperSubmission
    if (!handle) throw new Error('Missing shopper submission harness handle')
    return handle.getCalls()
  })
}

export async function setSubmissionBehavior(page: Page, behavior: SubmissionBehavior, errorMessage?: string) {
  await page.evaluate(
    ({ nextBehavior, nextMessage }) => {
      const handle = (window as unknown as HarnessWindow).__shopperSubmission
      if (!handle) throw new Error('Missing shopper submission harness handle')
      handle.setBehavior(nextBehavior, nextMessage)
    },
    { nextBehavior: behavior, nextMessage: errorMessage },
  )
}

export async function resolvePendingSubmission(page: Page) {
  return page.evaluate(() => {
    const handle = (window as unknown as HarnessWindow).__shopperSubmission
    if (!handle) throw new Error('Missing shopper submission harness handle')
    return handle.resolveNext()
  })
}

export async function rejectPendingSubmission(page: Page, message?: string) {
  return page.evaluate((text) => {
    const handle = (window as unknown as HarnessWindow).__shopperSubmission
    if (!handle) throw new Error('Missing shopper submission harness handle')
    return handle.rejectNext(text)
  }, message)
}

export async function unmountSubmissionHarness(page: Page) {
  await page.evaluate(() => {
    const handle = (window as unknown as HarnessWindow).__shopperSubmission
    if (!handle) throw new Error('Missing shopper submission harness handle')
    handle.unmount()
  })
}

export const reviewDesignButton = (dialog: Locator) =>
  dialog.getByRole('button', { name: 'Review design', exact: true })
export const reviewHeading = (dialog: Locator) =>
  dialog.getByRole('heading', { name: 'Review design', exact: true })
export const reviewSection = (dialog: Locator) => dialog.locator('[data-shopper-review]')
export const reviewName = (dialog: Locator) => dialog.locator('[data-shopper-review-name]')
export const reviewPlacement = (dialog: Locator) => dialog.locator('[data-shopper-review-placement]')
export const reviewFinish = (dialog: Locator) => dialog.locator('[data-shopper-review-finish]')
export const reviewFont = (dialog: Locator) => dialog.locator('[data-shopper-review-font]')
export const confirmCheckbox = (dialog: Locator) =>
  dialog.getByRole('checkbox', {
    name: 'I confirm the exact spelling, placement and finish are correct.',
    exact: true,
  })
export const submitDesignButton = (dialog: Locator) =>
  dialog.getByRole('button', { name: 'Submit design', exact: true })
export const backToEditButton = (dialog: Locator) =>
  dialog.getByRole('button', { name: 'Back to edit', exact: true })
export const submitStatus = (dialog: Locator) => dialog.locator('[data-shopper-submit-status]')
export const submitError = (dialog: Locator) => dialog.locator('[data-shopper-submit-error]')
export const previewSubmitResult = (dialog: Locator) =>
  dialog.locator('[data-shopper-submit-result="preview"]')
export const successSubmitResult = (dialog: Locator) =>
  dialog.locator('[data-shopper-submit-result="success"]')

export async function openReview(dialog: Locator) {
  const button = reviewDesignButton(dialog)
  await expect(button).toBeEnabled()
  await button.click()
  await expect(reviewSection(dialog)).toBeVisible()
  await expect(reviewHeading(dialog)).toBeFocused()
}

export async function checkConfirmation(dialog: Locator) {
  const checkbox = confirmCheckbox(dialog)
  await expect(checkbox).toBeEnabled()
  await checkbox.check()
  await expect(checkbox).toBeChecked()
}

export async function submitReviewedDesign(dialog: Locator) {
  const submit = submitDesignButton(dialog)
  await expect(submit).toBeEnabled()
  await submit.click()
}
