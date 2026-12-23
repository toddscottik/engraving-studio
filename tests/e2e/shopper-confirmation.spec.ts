import { expect, type Locator } from '@playwright/test'
import { test } from './fixtures'
import {
  button,
  captionLayer,
  captionRules,
  handleGroup,
  permissions,
  shopperCanvas,
  starting,
  waitForShopperFonts,
} from './shopper-helpers'
import {
  MOBILE,
  chainringDraft,
  chooseFinish,
  expectLocatorWithinViewport,
  expectNoHorizontalOverflow,
  expectSamePaths,
  feedbackAlert,
  fillName,
  fullPaths,
  guidedFinish,
  guidedFont,
  guidedName,
  guidedRoot,
  readyFeedback,
} from './shopper-guided-helpers'
import {
  backToEditButton,
  checkConfirmation,
  confirmCheckbox,
  openReview,
  openSubmissionHarness,
  reviewDesignButton,
  reviewFinish,
  reviewFont,
  reviewHeading,
  reviewName,
  reviewPlacement,
  reviewSection,
  submissionCalls,
  submissionState,
  submissionVariant,
  submitDesignButton,
  submitStatus,
  successSubmitResult,
  unmountSubmissionHarness,
  resolvePendingSubmission,
} from './shopper-submission-helpers'

test('review shows exact raw Unicode spelling, millimetre placement, finish fallback and unchanged read-only preview paths', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const rawName = 'Cafe\u0301 56'
  const draft = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', {
          text: 'Cafe',
          x: 2.5,
          y: -84,
          size: 12,
          curved: true,
          direction: 'up',
          radius: 85,
          spacing: 0.4,
          font: 'Inter',
        }),
        permissions({ move: true }),
        { ...captionRules(128, ['Inter', 'Oswald']), required: true },
      ),
    ],
    finishes: [
      { id: 'raw-copper', name: '   ', color: '#B87333' },
      { id: 'black', name: 'Black oxide', color: '#111111' },
    ],
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await chooseFinish(dialog, 'raw-copper')
  await guidedFont(dialog).selectOption('Oswald')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await waitForShopperFonts(dialog)
  await fillName(dialog, rawName)
  const canvas = shopperCanvas(dialog)
  await canvas.focus()
  await page.keyboard.press('ArrowRight')
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', 'translate(3.5 -84) rotate(0)')
  const beforeReview = await fullPaths(dialog)

  await openReview(dialog)
  await expect(reviewHeading(dialog)).toBeFocused()
  expect(await reviewName(dialog).textContent()).toBe(rawName)
  await expect(reviewPlacement(dialog)).toHaveText(
    'X 3.5 mm · Y -84 mm · Rotation 0° · Text size 12 mm · Arch up (radius 85 mm) · Letter spacing 0.4 mm',
  )
  await expect(reviewFinish(dialog)).toContainText('raw-copper')
  const swatch = reviewFinish(dialog).locator('.shopper-swatch')
  await expect(swatch).toHaveAttribute('aria-label', 'raw-copper color')
  expect(await swatch.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgb(184, 115, 51)')
  await expect(reviewFont(dialog)).toHaveText('Oswald')
  await expect(guidedRoot(dialog)).toHaveAttribute('data-shopper-step', 'review')
  await expect(guidedName(dialog)).toHaveCount(0)
  await expect(guidedFinish(dialog)).toHaveCount(0)
  await expect(guidedFont(dialog)).toHaveCount(0)
  await expect(reviewDesignButton(dialog)).toHaveCount(0)
  await expect(dialog.locator('[data-handle]')).toHaveCount(0)
  await expect(dialog.locator('[data-movable]')).toHaveCount(0)
  expectSamePaths(await fullPaths(dialog), beforeReview, 'review preview paths stay unchanged')
  expect(await page.evaluate(() => document.querySelectorAll('path[data-crossing]').length)).toBe(0)

  const checkbox = confirmCheckbox(dialog)
  const submit = submitDesignButton(dialog)
  await expect(checkbox).not.toBeChecked()
  await expect(submit).toBeDisabled()
  await submit.evaluate((element) => (element as HTMLButtonElement).click())
  expect((await submissionState(page)).callCount).toBe(0)
  await checkbox.check()
  await expect(submit).toBeEnabled()
  await checkbox.uncheck()
  await expect(submit).toBeDisabled()
  await checkbox.check()
  await expect(submit).toBeEnabled()
  expect(await submissionCalls(page)).toHaveLength(0)
  expectSamePaths(await fullPaths(dialog), beforeReview, 'checkbox does not alter preview paths')
})

test('Back to edit preserves entries, clears approval and restores focus to Review design', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPIN')
  const beforeReview = await fullPaths(dialog)
  await openReview(dialog)
  await checkConfirmation(dialog)
  await expect(submitDesignButton(dialog)).toBeEnabled()

  await backToEditButton(dialog).click()
  await expect(reviewSection(dialog)).toHaveCount(0)
  await expect(guidedRoot(dialog)).toHaveAttribute('data-shopper-step', 'edit')
  await expect(reviewDesignButton(dialog)).toBeFocused()
  await expect(guidedName(dialog)).toHaveValue('ALPIN')
  await expect(guidedFinish(dialog)).toHaveValue('satin')
  await expect(guidedFont(dialog)).toHaveValue('Inter')
  expectSamePaths(await fullPaths(dialog), beforeReview, 'back to edit preserves preview paths')
  await expect(button(dialog, 'Undo')).toBeEnabled()
  await expect(button(dialog, 'Redo')).toBeDisabled()

  await fillName(dialog, 'ALPINA')
  await openReview(dialog)
  await expect(reviewName(dialog)).toHaveText('ALPINA')
  await expect(confirmCheckbox(dialog)).not.toBeChecked()
  await expect(submitDesignButton(dialog)).toBeDisabled()
  await expect(guidedFinish(dialog)).toHaveCount(0)
})

test('stale approval after header Undo and Redo requires explicit re-confirmation', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', {
          text: 'ALPINE',
          curved: true,
          direction: 'up',
          radius: 85,
        }),
        permissions({ move: true }),
        { ...captionRules(10, ['Inter', 'Oswald']), required: true },
      ),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINA')
  const pathsRest = await fullPaths(dialog)
  const canvas = shopperCanvas(dialog)
  await canvas.focus()
  await page.keyboard.press('ArrowRight')
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
  const pathsMoved = await fullPaths(dialog)
  expect(pathsMoved.map((path) => path.d)).not.toEqual(pathsRest.map((path) => path.d))

  await openReview(dialog)
  await expect(reviewName(dialog)).toHaveText('ALPINA')
  await expect(reviewPlacement(dialog)).toContainText('X 1 mm · Y -85 mm')
  await checkConfirmation(dialog)
  await expect(submitDesignButton(dialog)).toBeEnabled()
  const undo = button(dialog, 'Undo')
  const redo = button(dialog, 'Redo')
  await expect(undo).toBeEnabled()
  await expect(redo).toBeDisabled()

  await undo.click()
  await expect(reviewSection(dialog)).toBeVisible()
  await expect(reviewName(dialog)).toHaveText('ALPINA')
  await expect(reviewPlacement(dialog)).toContainText('X 0 mm · Y -85 mm')
  await expect(confirmCheckbox(dialog)).not.toBeChecked()
  await expect(submitDesignButton(dialog)).toBeDisabled()
  await expect(redo).toBeEnabled()
  expectSamePaths(await fullPaths(dialog), pathsRest, 'undo updates preview and invalidates approval')

  await redo.click()
  await expect(reviewName(dialog)).toHaveText('ALPINA')
  await expect(reviewPlacement(dialog)).toContainText('X 1 mm · Y -85 mm')
  await expect(confirmCheckbox(dialog)).not.toBeChecked()
  await expect(submitDesignButton(dialog)).toBeDisabled()
  await expect(redo).toBeDisabled()
  expectSamePaths(await fullPaths(dialog), pathsMoved, 'redo does not restore old approval')

  await checkConfirmation(dialog)
  await expect(submitDesignButton(dialog)).toBeEnabled()
})

test('late default bundled font keeps review blocked until the font settles, then allows confirmation', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/inter-*.woff*', async (route) => {
    if (new URL(route.request().url()).search) {
      await route.continue()
      return
    }
    await gate
    await route.continue()
  })
  let dialog: Locator
  try {
    dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
      preloadInter: false,
      waitForFonts: false,
    })
    await expect(dialog.getByText(/Loading bundled lettering fonts/)).toBeVisible()
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await chooseFinish(dialog, 'satin')
    await fillName(dialog, 'ALPINE')
    await expect(guidedName(dialog)).toHaveAttribute('aria-invalid', 'true')
    await expect(feedbackAlert(dialog)).toContainText(
      'Choose an allowed bundled font for the highlighted caption.',
    )
    await expect(feedbackAlert(dialog)).not.toContainText('Ready for the next step.')
    await expect(guidedRoot(dialog)).toHaveAttribute('data-shopper-valid', 'false')
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(
      dialog.getByText('Wait for the fonts to finish loading before reviewing.', { exact: true }),
    ).toBeVisible()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    expect((await submissionState(page)).callCount).toBe(0)
  } finally {
    release()
  }
  await waitForShopperFonts(dialog)
  await expect(readyFeedback(dialog)).toBeVisible()
  await expect(guidedName(dialog)).not.toHaveAttribute('aria-invalid', 'true')
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  await openReview(dialog)
  await checkConfirmation(dialog)
  await expect(submitDesignButton(dialog)).toBeEnabled()
  expect((await submissionState(page)).callCount).toBe(0)
})

test('late offered font selected in edit keeps Review design disabled until the font resolves', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await expect(readyFeedback(dialog)).toBeVisible()
  const interPaths = await fullPaths(dialog)

  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/oswald-cyrillic-*.woff*', async (route) => {
    await gate
    await route.continue()
  })
  try {
    await guidedFont(dialog).selectOption('Oswald')
    await expect(dialog.getByText(/Loading bundled lettering fonts/)).toBeVisible()
    await expect(guidedFont(dialog)).toBeDisabled()
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(
      dialog.getByText('Wait for the fonts to finish loading before reviewing.', { exact: true }),
    ).toBeVisible()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
  } finally {
    release()
  }
  await waitForShopperFonts(dialog)
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  const oswaldPaths = await fullPaths(dialog)
  expect(oswaldPaths.map((path) => path.d)).not.toEqual(interPaths.map((path) => path.d))
  await openReview(dialog)
  await expect(reviewFont(dialog)).toHaveText('Oswald')
  expectSamePaths(await fullPaths(dialog), oswaldPaths, 'review uses loaded font paths')
  await checkConfirmation(dialog)
  await expect(submitDesignButton(dialog)).toBeEnabled()
})

test('phone review and submission keep controls reachable without horizontal overflow', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const text = 'PASS QUEST ALPINE CLUB 56T'
  const draft = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text, curved: true, direction: 'up', radius: 85 }),
        permissions({ move: true }),
        { ...captionRules(32, ['Inter', 'Oswald']), required: true },
      ),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
    viewport: MOBILE,
    passFonts: true,
  })
  await expectLocatorWithinViewport(button(dialog, 'Exit shopper flow'), MOBILE, 'Exit shopper flow')
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, text)
  await expect(readyFeedback(dialog)).toBeVisible()
  await expectNoHorizontalOverflow(page, dialog, MOBILE)

  await reviewDesignButton(dialog).scrollIntoViewIfNeeded()
  await expectLocatorWithinViewport(reviewDesignButton(dialog), MOBILE, 'Review design')
  await openReview(dialog)
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  await expect(reviewName(dialog)).toHaveText(text)
  await expect(reviewPlacement(dialog)).toBeVisible()
  await confirmCheckbox(dialog).scrollIntoViewIfNeeded()
  await expectLocatorWithinViewport(confirmCheckbox(dialog), MOBILE, 'confirmation checkbox')
  await checkConfirmation(dialog)
  await submitDesignButton(dialog).scrollIntoViewIfNeeded()
  await expectLocatorWithinViewport(submitDesignButton(dialog), MOBILE, 'Submit design')
  await submitDesignButton(dialog).click()
  await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  expect((await submissionState(page)).callCount).toBe(1)
  const calls = await submissionCalls(page)
  expect(calls).toHaveLength(1)
  expect(calls[0].snapshot.name).toBe(text)
})

test('unmounting during a pending submission cancels completion safely', async ({ page, editorUrl }) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'pending',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await openReview(dialog)
  await checkConfirmation(dialog)
  await submitDesignButton(dialog).click()
  await expect(submitStatus(dialog)).toHaveText('Submitting design…')
  expect((await submissionState(page)).pendingCount).toBe(1)

  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await unmountSubmissionHarness(page)
  const afterUnmount = await submissionState(page)
  expect(afterUnmount.rootMounted).toBe(false)
  expect(afterUnmount.callCount).toBe(1)
  expect(afterUnmount.pendingCount).toBe(1)
  expect(await resolvePendingSubmission(page)).toBe(true)
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        queueMicrotask(() => queueMicrotask(resolve))
      }),
  )
  expect(errors).toEqual([])
  expect((await submissionState(page)).callCount).toBe(1)
  expect((await submissionState(page)).pendingCount).toBe(0)
  expect((await submissionState(page)).exitCount).toBe(0)
})

test('Escape in review exits through onExit without submitting', async ({ page, editorUrl }) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await openReview(dialog)
  await checkConfirmation(dialog)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-shopper-exited]')).toHaveText('Flow exited')
  await expect(dialog).toHaveCount(0)
  const exited = await submissionState(page)
  expect(exited.exitCount).toBe(1)
  expect(exited.exited).toBe(true)
  expect(exited.callCount).toBe(0)
})
