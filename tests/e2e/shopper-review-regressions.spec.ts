import { expect } from '@playwright/test'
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
  DESKTOP,
  MOBILE,
  chainringDraft,
  chooseFinish,
  exampleCard,
  expectNoHorizontalOverflow,
  expectReady,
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
  checkConfirmation,
  confirmCheckbox,
  openReview,
  openSubmissionHarness,
  previewSubmitResult,
  rejectPendingSubmission,
  resolvePendingSubmission,
  reviewDesignButton,
  reviewName,
  reviewSection,
  submissionCalls,
  submissionState,
  submissionVariant,
  submitDesignButton,
  submitError,
  submitStatus,
  successSubmitResult,
  unmountSubmissionHarness,
} from './shopper-submission-helpers'

function storedCustomFont(idChar: string, glyphCount: number) {
  return {
    id: idChar.repeat(64),
    name: 'Stored lettering',
    glyphs: Array.from({ length: glyphCount }, () => ({
      data: 'M-250 -350H250V350H-250Z',
      advance: 600,
      kerning: 0,
      missing: false,
    })),
  }
}

const satin = [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }]

type PathSnapshot = Awaited<ReturnType<typeof fullPaths>>[number]

function expectPathsShiftedRight(before: PathSnapshot[], after: PathSnapshot[], label = 'move') {
  expect(after, `${label}: path count`).toHaveLength(before.length)
  for (const [index, moved] of after.entries()) {
    const original = before[index]
    expect(moved.d, `${label} ${index}: path data changes with placement`).not.toBe(original.d)
    expect(moved.x, `${label} ${index}: x shifts 1 mm`).toBeCloseTo(original.x + 1, 5)
    expect(moved.y, `${label} ${index}: y unchanged`).toBeCloseTo(original.y, 5)
    expect(moved.width, `${label} ${index}: width unchanged`).toBeCloseTo(original.width, 5)
    expect(moved.height, `${label} ${index}: height unchanged`).toBeCloseTo(original.height, 5)
  }
}

for (const [label, blankText] of [
  ['blank', ''],
  ['whitespace', '   '],
] as const) {
  test(`unexportable ${label} optional second caption blocks guided review`, async ({ page, editorUrl }) => {
    test.setTimeout(120_000)
    const draft = chainringDraft({
      startingLayers: [
        starting(
          captionLayer('caption', { text: 'ALPINE', curved: true, direction: 'up', radius: 85 }),
          permissions({ move: true }),
          { ...captionRules(6, ['Inter', 'Oswald']), required: true },
        ),
        starting(captionLayer('second', { text: blankText, font: 'Inter' }), permissions(), {
          ...captionRules(18, ['Inter']),
          required: false,
        }),
      ],
      finishes: satin,
    })
    const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
      behavior: 'sync',
    })
    await chooseFinish(dialog, 'satin')
    await fillName(dialog, 'ALPINE')
    await expect(guidedRoot(dialog)).toHaveAttribute('data-shopper-valid', 'false')
    await expect(readyFeedback(dialog)).toHaveCount(0)
    await expect(feedbackAlert(dialog)).toBeVisible()
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    await expect(reviewSection(dialog)).toHaveCount(0)
    await reviewDesignButton(dialog).evaluate((element) => (element as HTMLButtonElement).click())
    await expect(reviewSection(dialog)).toHaveCount(0)
    expect((await submissionState(page)).callCount).toBe(0)
  })
}

test('filled optional second caption allows guided review and submission', async ({ page, editorUrl }) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE', curved: true, direction: 'up', radius: 85 }),
        permissions({ move: true }),
        { ...captionRules(6, ['Inter', 'Oswald']), required: true },
      ),
      starting(captionLayer('second', { text: 'OK', font: 'Inter' }), permissions(), {
        ...captionRules(18, ['Inter']),
        required: false,
      }),
    ],
    finishes: satin,
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  await openReview(dialog)
  await expect(reviewName(dialog)).toHaveText('ALPINE')
  await checkConfirmation(dialog)
  await submitDesignButton(dialog).click()
  await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
  expect((await submissionState(page)).callCount).toBe(1)
})

test('stored custom outlines on unchanged non-target caption allow guided review and submission', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE', curved: true, direction: 'up', radius: 85 }),
        permissions({ move: true }),
        { ...captionRules(6, ['Inter', 'Oswald']), required: true },
      ),
      starting(
        captionLayer('stored', {
          text: 'OK',
          font: storedCustomFont('b', 2),
          curved: false,
        }),
        permissions(),
        { ...captionRules(18, []), required: false },
      ),
    ],
    finishes: satin,
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await expect(readyFeedback(dialog)).toBeVisible()
  await expect(feedbackAlert(dialog)).toHaveCount(0)
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  expect(await fullPaths(dialog, 'stored')).toHaveLength(2)
  await openReview(dialog)
  await expect(reviewName(dialog)).toHaveText('ALPINE')
  await checkConfirmation(dialog)
  await submitDesignButton(dialog).click()
  await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
  expect((await submissionState(page)).callCount).toBe(1)
  const calls = await submissionCalls(page)
  expect(calls).toHaveLength(1)
  expect(calls[0].frozen).toBe(true)
  const stored = calls[0].snapshot.preset.startingLayers.find((entry) => entry.layer.id === 'stored')?.layer
  expect(stored?.type).toBe('text')
  if (stored?.type === 'text') {
    expect(stored.font).toMatchObject({ id: 'b'.repeat(64), name: 'Stored lettering' })
    if (typeof stored.font !== 'string') expect(stored.font.glyphs).toHaveLength(2)
  }
})

test('target custom font still requires selecting an offered bundled font before naming and review', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', {
          text: 'ALPINE',
          font: storedCustomFont('c', 6),
          curved: false,
        }),
        permissions({ move: true }),
        { ...captionRules(6, ['Inter', 'Oswald']), required: true },
      ),
    ],
    finishes: satin,
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await expect(guidedName(dialog)).toBeDisabled()
  await expect(feedbackAlert(dialog)).toContainText(
    'Choose an allowed bundled font for the highlighted caption.',
  )
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  await expect(submitDesignButton(dialog)).toHaveCount(0)
  await guidedFont(dialog).selectOption('Oswald')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await waitForShopperFonts(dialog)
  await expect(guidedName(dialog)).toBeEnabled()
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  await openReview(dialog)
  await expect(reviewName(dialog)).toHaveText('ALPINE')
})

test('merged wording edit back to the example restores blank example-only on undo and deliberate spelling on redo', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({ finishes: satin })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPIN')
  await expectReady(dialog)
  await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
  const name = guidedName(dialog)
  await expect(reviewDesignButton(dialog)).toBeEnabled()

  await button(dialog, 'Undo').click()
  await expect(name).toHaveValue('')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(exampleCard(dialog)).toBeVisible()
  await expect(feedbackAlert(dialog)).toContainText(
    'Enter a name to replace the example. The example is not orderable.',
  )
  await expect(guidedRoot(dialog)).toHaveAttribute('data-shopper-valid', 'false')
  await expect(readyFeedback(dialog)).toHaveCount(0)
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  await expect(submitDesignButton(dialog)).toHaveCount(0)
  expect((await submissionState(page)).callCount).toBe(0)

  await button(dialog, 'Redo').click()
  await expect(name).toHaveValue('ALPINE')
  await expect(name).not.toHaveAttribute('aria-invalid', 'true')
  await expectReady(dialog)
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  await expect(exampleCard(dialog)).toBeVisible()
  await openReview(dialog)
  await expect(reviewName(dialog)).toHaveText('ALPINE')
})

test('direct explicit example spelling stays accepted across unrelated undo and redo', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({ finishes: satin })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
  const name = guidedName(dialog)
  const canvas = shopperCanvas(dialog)
  await canvas.focus()
  await page.keyboard.press('ArrowRight')
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
  await button(dialog, 'Undo').click()
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', 'translate(0 -85) rotate(0)')
  await expect(name).toHaveValue('ALPINE')
  await expect(name).not.toHaveAttribute('aria-invalid', 'true')
  await expectReady(dialog)
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  await button(dialog, 'Redo').click()
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
  await expect(name).toHaveValue('ALPINE')
  await expectReady(dialog)
  await expect(reviewDesignButton(dialog)).toBeEnabled()
})

for (const [label, viewport] of [
  ['desktop', DESKTOP],
  ['phone 390x844', MOBILE],
] as const) {
  test(`raw over-limit draft survives placement undo and redo on ${label}`, async ({ page, editorUrl }) => {
    test.setTimeout(120_000)
    const draft = chainringDraft({
      startingLayers: [
        starting(
          captionLayer('caption', { text: 'ALPINE', curved: true, direction: 'up', radius: 85 }),
          permissions({ move: true }),
          { ...captionRules(6, ['Inter', 'Oswald']), required: true },
        ),
      ],
      finishes: satin,
    })
    const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
      behavior: 'sync',
      viewport,
    })
    await expectNoHorizontalOverflow(page, dialog, viewport)
    await chooseFinish(dialog, 'satin')
    const name = guidedName(dialog)
    const handle = handleGroup(dialog, 'caption')
    await fillName(dialog, 'ALPIN')
    await expectReady(dialog)
    await expect(handle).toHaveAttribute('transform', 'translate(0 -85) rotate(0)')
    const acceptedPaths = await fullPaths(dialog)

    await fillName(dialog, 'ALPINE CLUB')
    await expect(name).toHaveValue('ALPINE CLUB')
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(feedbackAlert(dialog)).toContainText(
      'This name is too long for this item. Try a shorter name.',
    )
    await expect(feedbackAlert(dialog)).toContainText(
      'Your latest name is not in the preview yet. Adjust the name or choose an allowed font.',
    )
    await expect(readyFeedback(dialog)).toHaveCount(0)
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    expectSamePaths(await fullPaths(dialog), acceptedPaths, 'over-limit keeps accepted preview')
    expect((await submissionState(page)).callCount).toBe(0)

    const canvas = shopperCanvas(dialog)
    await canvas.focus()
    await page.keyboard.press('ArrowRight')
    await expect(handle).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
    const movedPaths = await fullPaths(dialog)
    expectPathsShiftedRight(acceptedPaths, movedPaths, 'over-limit placement nudge')
    await expect(name).toHaveValue('ALPINE CLUB')
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(feedbackAlert(dialog)).toContainText(
      'This name is too long for this item. Try a shorter name.',
    )
    await expect(feedbackAlert(dialog)).toContainText(
      'Your latest name is not in the preview yet. Adjust the name or choose an allowed font.',
    )
    await expect(readyFeedback(dialog)).toHaveCount(0)
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    expectSamePaths(await fullPaths(dialog), movedPaths, 'raw draft does not alter moved preview')
    expect((await submissionState(page)).callCount).toBe(0)

    await button(dialog, 'Undo').click()
    await expect(handle).toHaveAttribute('transform', 'translate(0 -85) rotate(0)')
    await expect(name).toHaveValue('ALPINE CLUB')
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(feedbackAlert(dialog)).toContainText(
      'This name is too long for this item. Try a shorter name.',
    )
    await expect(feedbackAlert(dialog)).toContainText(
      'Your latest name is not in the preview yet. Adjust the name or choose an allowed font.',
    )
    await expect(readyFeedback(dialog)).toHaveCount(0)
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    expectSamePaths(await fullPaths(dialog), acceptedPaths, 'undo moves only accepted preview')
    expect((await submissionState(page)).callCount).toBe(0)

    await button(dialog, 'Redo').click()
    await expect(handle).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
    await expect(name).toHaveValue('ALPINE CLUB')
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(feedbackAlert(dialog)).toContainText(
      'This name is too long for this item. Try a shorter name.',
    )
    await expect(feedbackAlert(dialog)).toContainText(
      'Your latest name is not in the preview yet. Adjust the name or choose an allowed font.',
    )
    await expect(readyFeedback(dialog)).toHaveCount(0)
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    expectSamePaths(await fullPaths(dialog), movedPaths, 'redo moves only accepted preview')
    expect((await submissionState(page)).callCount).toBe(0)

    await fillName(dialog, 'ALPINE')
    await expectReady(dialog)
    await expect(name).not.toHaveAttribute('aria-invalid', 'true')
    await expect(feedbackAlert(dialog)).toHaveCount(0)
    await expect(reviewDesignButton(dialog)).toBeEnabled()
    expect((await submissionState(page)).callCount).toBe(0)
    await expectNoHorizontalOverflow(page, dialog, viewport)
    await openReview(dialog)
    await expect(reviewName(dialog)).toHaveText('ALPINE')
    await checkConfirmation(dialog)
    expect((await submissionState(page)).callCount).toBe(0)
    await submitDesignButton(dialog).click()
    await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
    await expectNoHorizontalOverflow(page, dialog, viewport)
    expect((await submissionState(page)).callCount).toBe(1)
    const calls = await submissionCalls(page)
    expect(calls).toHaveLength(1)
    expect(calls[0].snapshot.name).toBe('ALPINE')
  })
}

for (const [label, blankInput] of [
  ['blank', ''],
  ['whitespace', '   '],
] as const) {
  test(`raw ${label} draft survives unrelated placement and finish history`, async ({ page, editorUrl }) => {
    test.setTimeout(120_000)
    const draft = chainringDraft({
      startingLayers: [
        starting(
          captionLayer('caption', { text: 'ALPINE', curved: true, direction: 'up', radius: 85 }),
          permissions({ move: true }),
          { ...captionRules(6, ['Inter', 'Oswald']), required: true },
        ),
      ],
      finishes: [...satin, { id: 'black', name: 'Black oxide', color: '#111111' }],
    })
    const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
      behavior: 'sync',
    })
    await chooseFinish(dialog, 'satin')
    const name = guidedName(dialog)
    const handle = handleGroup(dialog, 'caption')
    await fillName(dialog, 'ALPIN')
    await expectReady(dialog)
    const acceptedPaths = await fullPaths(dialog)

    await fillName(dialog, blankInput)
    await expect(name).toHaveValue(blankInput)
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(dialog.locator('.mantine-TextInput-error')).toHaveText('Enter a nonblank name.')
    await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
    await expect(readyFeedback(dialog)).toHaveCount(0)
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    expectSamePaths(await fullPaths(dialog), acceptedPaths, `${label} keeps accepted preview`)
    expect((await submissionState(page)).callCount).toBe(0)

    const canvas = shopperCanvas(dialog)
    await canvas.focus()
    await page.keyboard.press('ArrowRight')
    await expect(handle).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
    const movedPaths = await fullPaths(dialog)
    expectPathsShiftedRight(acceptedPaths, movedPaths, `${label} placement nudge`)
    await expect(name).toHaveValue(blankInput)
    await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    expect((await submissionState(page)).callCount).toBe(0)

    await chooseFinish(dialog, 'black')
    await expect(guidedFinish(dialog)).toHaveValue('black')
    await expect(name).toHaveValue(blankInput)
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    expectSamePaths(await fullPaths(dialog), movedPaths, `${label} finish change keeps preview`)
    expect((await submissionState(page)).callCount).toBe(0)

    await button(dialog, 'Undo').click()
    await expect(guidedFinish(dialog)).toHaveValue('satin')
    await expect(handle).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
    await expect(name).toHaveValue(blankInput)
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(dialog.locator('.mantine-TextInput-error')).toHaveText('Enter a nonblank name.')
    await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
    await expect(readyFeedback(dialog)).toHaveCount(0)
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    expectSamePaths(await fullPaths(dialog), movedPaths, `${label} finish undo keeps preview`)
    expect((await submissionState(page)).callCount).toBe(0)

    await button(dialog, 'Redo').click()
    await expect(guidedFinish(dialog)).toHaveValue('black')
    await expect(handle).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
    await expect(name).toHaveValue(blankInput)
    await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    expect((await submissionState(page)).callCount).toBe(0)

    await button(dialog, 'Undo').click()
    await expect(guidedFinish(dialog)).toHaveValue('satin')
    await expect(handle).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
    await expect(name).toHaveValue(blankInput)
    await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)

    await button(dialog, 'Undo').click()
    await expect(handle).toHaveAttribute('transform', 'translate(0 -85) rotate(0)')
    await expect(name).toHaveValue(blankInput)
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
    await expect(readyFeedback(dialog)).toHaveCount(0)
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    expectSamePaths(await fullPaths(dialog), acceptedPaths, `${label} placement undo keeps preview`)
    expect((await submissionState(page)).callCount).toBe(0)
  })
}

for (const [label, viewport] of [
  ['desktop', DESKTOP],
  ['phone 390x844', MOBILE],
] as const) {
  test(`explicit example spelling is its own wording undo step before finish on ${label}`, async ({
    page,
    editorUrl,
  }) => {
    test.setTimeout(120_000)
    const draft = chainringDraft({
      startingLayers: [
        starting(
          captionLayer('caption', { text: 'ALPINE', curved: true, direction: 'up', radius: 85 }),
          permissions({ move: true }),
          { ...captionRules(6, ['Inter', 'Oswald']), required: true },
        ),
      ],
      finishes: satin,
    })
    const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
      behavior: 'sync',
      viewport,
    })
    await expectNoHorizontalOverflow(page, dialog, viewport)
    const name = guidedName(dialog)
    await expect(name).toHaveValue('')
    await expect(feedbackAlert(dialog)).toContainText(
      'Enter a name to replace the example. The example is not orderable.',
    )
    await expect(guidedFinish(dialog)).toHaveValue('')
    await chooseFinish(dialog, 'satin')
    await expect(guidedFinish(dialog)).toHaveValue('satin')

    // A single fill enters the example spelling deliberately without keystrokes.
    await name.fill('ALPINE')
    await expect(name).toHaveValue('ALPINE')
    await expectReady(dialog)
    expect((await submissionState(page)).callCount).toBe(0)

    await name.fill('ALPINE CLUB')
    await expect(name).toHaveValue('ALPINE CLUB')
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(feedbackAlert(dialog)).toContainText(
      'This name is too long for this item. Try a shorter name.',
    )
    await expect(feedbackAlert(dialog)).toContainText(
      'Your latest name is not in the preview yet. Adjust the name or choose an allowed font.',
    )
    await expect(readyFeedback(dialog)).toHaveCount(0)
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    expect((await submissionState(page)).callCount).toBe(0)

    await button(dialog, 'Undo').click()
    await expect(name).toHaveValue('')
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(exampleCard(dialog)).toBeVisible()
    await expect(feedbackAlert(dialog)).toContainText(
      'Enter a name to replace the example. The example is not orderable.',
    )
    await expect(guidedFinish(dialog)).toHaveValue('satin')
    await expect(readyFeedback(dialog)).toHaveCount(0)
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    expect((await submissionState(page)).callCount).toBe(0)

    await button(dialog, 'Undo').click()
    await expect(guidedFinish(dialog)).toHaveValue('')
    await expect(name).toHaveValue('')
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(feedbackAlert(dialog)).toContainText(
      'Enter a name to replace the example. The example is not orderable.',
    )
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    expect((await submissionState(page)).callCount).toBe(0)

    await button(dialog, 'Redo').click()
    await expect(guidedFinish(dialog)).toHaveValue('satin')
    await expect(name).toHaveValue('')
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(feedbackAlert(dialog)).toContainText(
      'Enter a name to replace the example. The example is not orderable.',
    )
    await expect(reviewDesignButton(dialog)).toBeDisabled()
    await expect(submitDesignButton(dialog)).toHaveCount(0)
    expect((await submissionState(page)).callCount).toBe(0)

    await button(dialog, 'Redo').click()
    await expect(guidedFinish(dialog)).toHaveValue('satin')
    await expect(name).toHaveValue('ALPINE')
    await expect(name).not.toHaveAttribute('aria-invalid', 'true')
    await expectReady(dialog)
    await expect(feedbackAlert(dialog)).toHaveCount(0)
    await expect(reviewDesignButton(dialog)).toBeEnabled()
    expect((await submissionState(page)).callCount).toBe(0)
    await expectNoHorizontalOverflow(page, dialog, viewport)

    await openReview(dialog)
    await expect(reviewName(dialog)).toHaveText('ALPINE')
    await expect(confirmCheckbox(dialog)).not.toBeChecked()
    await expect(submitDesignButton(dialog)).toBeDisabled()
    expect((await submissionState(page)).callCount).toBe(0)
    await submitDesignButton(dialog).evaluate((element) => (element as HTMLButtonElement).click())
    expect((await submissionState(page)).callCount).toBe(0)
    await checkConfirmation(dialog)
    await expect(submitDesignButton(dialog)).toBeEnabled()
    await submitDesignButton(dialog).click()
    await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
    await expectNoHorizontalOverflow(page, dialog, viewport)
    expect((await submissionState(page)).callCount).toBe(1)
    const calls = await submissionCalls(page)
    expect(calls).toHaveLength(1)
    expect(calls[0].snapshot.name).toBe('ALPINE')
  })
}

test('fresh explicit spelling after undo clears stale redo without duplicating repeated identical steps', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE', curved: true, direction: 'up', radius: 85 }),
        permissions({ move: true }),
        { ...captionRules(6, ['Inter', 'Oswald']), required: true },
      ),
    ],
    finishes: satin,
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await chooseFinish(dialog, 'satin')
  const name = guidedName(dialog)

  await name.fill('ALPINE')
  await expectReady(dialog)
  await name.fill('ALPINE')
  await expectReady(dialog)
  expect(await submissionState(page)).toMatchObject({ callCount: 0 })

  await button(dialog, 'Undo').click()
  await expect(name).toHaveValue('')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(guidedFinish(dialog)).toHaveValue('satin')
  await expect(feedbackAlert(dialog)).toContainText(
    'Enter a name to replace the example. The example is not orderable.',
  )
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  await expect(button(dialog, 'Redo')).toBeEnabled()

  await name.fill('ALPINE')
  await expect(name).toHaveValue('ALPINE')
  await expectReady(dialog)
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  await expect(button(dialog, 'Redo')).toBeDisabled()
  await expect(button(dialog, 'Undo')).toBeEnabled()

  await button(dialog, 'Undo').click()
  await expect(name).toHaveValue('')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(guidedFinish(dialog)).toHaveValue('satin')
  await expect(feedbackAlert(dialog)).toContainText(
    'Enter a name to replace the example. The example is not orderable.',
  )
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  await expect(button(dialog, 'Redo')).toBeEnabled()
  expect((await submissionState(page)).callCount).toBe(0)

  await button(dialog, 'Undo').click()
  await expect(guidedFinish(dialog)).toHaveValue('')
  await expect(name).toHaveValue('')
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  expect((await submissionState(page)).callCount).toBe(0)
})

test('StrictMode held callback resolves to success once without stuck pending', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({ finishes: satin })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'pending',
    strict: true,
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await openReview(dialog)
  await checkConfirmation(dialog)
  await submitDesignButton(dialog).click()
  await expect(submitStatus(dialog)).toHaveText('Submitting design…')
  expect(await submissionState(page)).toMatchObject({ pendingCount: 1, callCount: 1 })
  await submitDesignButton(dialog).evaluate((element) => (element as HTMLButtonElement).click())
  expect((await submissionState(page)).callCount).toBe(1)
  expect(await resolvePendingSubmission(page)).toBe(true)
  await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
  await expect(submitStatus(dialog)).toHaveCount(0)
  await expect(submitError(dialog)).toHaveCount(0)
  const state = await submissionState(page)
  expect(state.pendingCount).toBe(0)
  expect(state.callCount).toBe(1)
  const calls = await submissionCalls(page)
  expect(calls).toHaveLength(1)
  expect(calls[0].frozen).toBe(true)
  expect(calls[0].snapshot.name).toBe('ALPINE')
})

test('StrictMode held callback rejection surfaces an accessible error and retries to success', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({ finishes: satin })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'pending',
    strict: true,
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await openReview(dialog)
  await checkConfirmation(dialog)
  await submitDesignButton(dialog).click()
  await expect(submitStatus(dialog)).toHaveText('Submitting design…')
  expect(await submissionState(page)).toMatchObject({ pendingCount: 1, callCount: 1 })
  expect(await rejectPendingSubmission(page, 'Strict callback failed.')).toBe(true)
  await expect(submitError(dialog)).toHaveText(
    'Could not submit this design: Strict callback failed. Your details are unchanged. Please try again.',
  )
  await expect(dialog.getByRole('alert')).toContainText('Strict callback failed.')
  await expect(submitStatus(dialog)).toHaveCount(0)
  await expect(successSubmitResult(dialog)).toHaveCount(0)
  const failed = await submissionState(page)
  expect(failed.pendingCount).toBe(0)
  expect(failed.callCount).toBe(1)
  await expect(submitDesignButton(dialog)).toBeEnabled()
  await expect(confirmCheckbox(dialog)).toBeChecked()

  await submitDesignButton(dialog).click()
  await expect(submitStatus(dialog)).toHaveText('Submitting design…')
  expect((await submissionState(page)).pendingCount).toBe(1)
  expect((await submissionState(page)).callCount).toBe(2)
  expect(await resolvePendingSubmission(page)).toBe(true)
  await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
  await expect(submitError(dialog)).toHaveCount(0)
  const state = await submissionState(page)
  expect(state.pendingCount).toBe(0)
  expect(state.callCount).toBe(2)
  const calls = await submissionCalls(page)
  expect(calls).toHaveLength(2)
  expect(calls[1].snapshot).toEqual(calls[0].snapshot)
})

test('StrictMode unmount during a pending callback remains safe', async ({ page, editorUrl }) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({ finishes: satin })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'pending',
    strict: true,
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await openReview(dialog)
  await checkConfirmation(dialog)
  await submitDesignButton(dialog).click()
  await expect(submitStatus(dialog)).toHaveText('Submitting design…')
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
  expect(await submissionState(page)).toMatchObject({ callCount: 1, pendingCount: 0 })
})

test('callback success no longer shows the contradictory Nothing has been sent yet notice', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({ finishes: satin })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await openReview(dialog)
  await checkConfirmation(dialog)
  await submitDesignButton(dialog).click()
  await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
  await expect(submitError(dialog)).toHaveCount(0)
  await expect(dialog.getByText(/Nothing has been sent yet/i)).toHaveCount(0)
})

test('local preview without callback still shows preview-only result and makes no request', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({ finishes: satin })
  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'none',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await openReview(dialog)
  await checkConfirmation(dialog)
  const requestCount = requests.length
  await submitDesignButton(dialog).click()
  await expect(previewSubmitResult(dialog)).toHaveText(
    'Preview only: no order was placed and nothing was sent.',
  )
  await expect(successSubmitResult(dialog)).toHaveCount(0)
  await expect(submitError(dialog)).toHaveCount(0)
  expect(requests.slice(requestCount)).toEqual([])
  const state = await submissionState(page)
  expect(state.callCount).toBe(0)
  expect(await submissionCalls(page)).toEqual([])
})
