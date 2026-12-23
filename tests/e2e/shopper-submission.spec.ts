import { expect } from '@playwright/test'
import { test } from './fixtures'
import {
  button,
  calibratedSurface,
  captionLayer,
  captionRules,
  handleGroup,
  permissions,
  shopperCanvas,
  starting,
  svgLayer,
  waitForShopperFonts,
} from './shopper-helpers'
import {
  MOBILE,
  affectedNotice,
  chainringDraft,
  chooseFinish,
  crossingPaths,
  exampleCard,
  expectNoHorizontalOverflow,
  expectReady,
  expectSamePaths,
  feedbackAlert,
  fillName,
  fitFeedback,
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
  previewSubmitResult,
  rejectPendingSubmission,
  resolvePendingSubmission,
  reviewDesignButton,
  reviewFinish,
  reviewFont,
  reviewName,
  reviewPlacement,
  reviewSection,
  setSubmissionBehavior,
  submissionCalls,
  submissionState,
  submissionVariant,
  submitDesignButton,
  submitError,
  submitStatus,
  successSubmitResult,
} from './shopper-submission-helpers'

test('example-only, blank and whitespace wording cannot reach review or submit', async ({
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
  const baseline = await fullPaths(dialog)
  const name = guidedName(dialog)
  const review = reviewDesignButton(dialog)
  await expect(name).toHaveValue('')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(feedbackAlert(dialog)).toContainText(
    'Enter a name to replace the example. The example is not orderable.',
  )
  await expect(guidedRoot(dialog)).toHaveAttribute('data-shopper-valid', 'false')
  await expect(review).toBeDisabled()
  await expect(submitDesignButton(dialog)).toHaveCount(0)
  await expect(reviewSection(dialog)).toHaveCount(0)
  await expect(fitFeedback(dialog)).toHaveAttribute('data-shopper-fit-valid', 'false')

  await chooseFinish(dialog, 'satin')
  await expect(review).toBeDisabled()
  await expect(feedbackAlert(dialog)).not.toContainText('Choose an available finish.')

  await fillName(dialog, '   ')
  await expect(name).toHaveValue('   ')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('.mantine-TextInput-error')).toHaveText('Enter a nonblank name.')
  await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
  await expect(guidedRoot(dialog)).toHaveAttribute('data-shopper-valid', 'false')
  await expect(review).toBeDisabled()
  await expect(submitDesignButton(dialog)).toHaveCount(0)
  expectSamePaths(await fullPaths(dialog), baseline, 'whitespace keeps example preview')

  await fillName(dialog, '')
  await expect(name).toHaveValue('')
  await expect(dialog.locator('.mantine-TextInput-error')).toHaveText('Enter a nonblank name.')
  await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
  await expect(review).toBeDisabled()
  expectSamePaths(await fullPaths(dialog), baseline, 'blank keeps example preview')
  await expect(reviewSection(dialog)).toHaveCount(0)

  await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
  await expect(guidedRoot(dialog)).toHaveAttribute('data-shopper-valid', 'true')
  await expect(review).toBeEnabled()
  await expect(submitDesignButton(dialog)).toHaveCount(0)
  expect((await submissionState(page)).callCount).toBe(0)
})

test('offered finish and font restrictions gate review until allowed choices are selected', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE', font: 'Inter', curved: true, radius: 85 }),
        permissions({ move: true }),
        { ...captionRules(6, ['Oswald']), required: true },
      ),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  const review = reviewDesignButton(dialog)
  await expect(guidedName(dialog)).toBeDisabled()
  await expect(review).toBeDisabled()
  expect(await guidedFinish(dialog).locator('option').allTextContents()).toEqual([
    'Choose a finish',
    'Satin silver',
  ])
  expect(await guidedFont(dialog).locator('option').allTextContents()).toEqual([
    'Inter — choose an allowed font',
    'Oswald',
  ])
  await expect(guidedFont(dialog).locator('option').first()).toHaveAttribute('disabled', '')
  await expect(feedbackAlert(dialog)).toContainText(
    'Choose an allowed bundled font for the highlighted caption.',
  )
  await expect(submitDesignButton(dialog)).toHaveCount(0)

  await chooseFinish(dialog, 'satin')
  await expect(review).toBeDisabled()
  await expect(guidedName(dialog)).toBeDisabled()
  await expect(feedbackAlert(dialog)).toContainText(
    'Choose an allowed bundled font for the highlighted caption.',
  )

  await guidedFont(dialog).selectOption('Oswald')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await waitForShopperFonts(dialog)
  await expect(guidedName(dialog)).toBeEnabled()
  await expect(feedbackAlert(dialog)).toContainText(
    'Enter a name to replace the example. The example is not orderable.',
  )
  await expect(review).toBeDisabled()
  await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
  expect(await guidedFinish(dialog).locator('option').allTextContents()).toEqual(['Satin silver'])
  expect(await guidedFont(dialog).locator('option').allTextContents()).toEqual(['Oswald'])
  await openReview(dialog)
  await expect(reviewName(dialog)).toHaveText('ALPINE')
  expect((await submissionState(page)).callCount).toBe(0)
})

test('over-limit stale accepted wording cannot review or submit and keeps the last accepted preview', async ({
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
  const name = await fillName(dialog, 'ALPIN')
  await expectReady(dialog)
  const acceptedPaths = await fullPaths(dialog)
  await expect(reviewDesignButton(dialog)).toBeEnabled()

  await name.fill('ALPINEX')
  await expect(name).toHaveValue('ALPINEX')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('.mantine-TextInput-error')).toHaveText(
    'This name is too long. Try a shorter name.',
  )
  await expect(feedbackAlert(dialog)).toContainText(
    'This name is too long for this item. Try a shorter name.',
  )
  await expect(feedbackAlert(dialog)).toContainText(
    'Your latest name is not in the preview yet. Adjust the name or choose an allowed font.',
  )
  await expect(guidedRoot(dialog)).toHaveAttribute('data-shopper-valid', 'false')
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  await expect(submitDesignButton(dialog)).toHaveCount(0)
  await expect(reviewSection(dialog)).toHaveCount(0)
  expectSamePaths(await fullPaths(dialog), acceptedPaths, 'over-limit leaves accepted preview')
  expect((await submissionState(page)).callCount).toBe(0)

  await name.fill('ALPINE')
  await expectReady(dialog)
  await expect(name).not.toHaveAttribute('aria-invalid', 'true')
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  expect((await submissionState(page)).callCount).toBe(0)
})

test('exact area overflow cannot reach review or submit even with matching spelling', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', {
          text: 'ALPINE CLUB',
          size: 22,
          curved: true,
          direction: 'up',
          radius: 85,
        }),
        permissions(),
        { ...captionRules(11, ['Inter', 'Oswald']), required: true },
      ),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE CLUB')
  await expect(guidedRoot(dialog)).toHaveAttribute('data-shopper-valid', 'false')
  await expect(feedbackAlert(dialog)).toContainText('Part of the name crosses the engraving area.')
  await expect(feedbackAlert(dialog)).not.toContainText(
    'Enter a name to replace the example. The example is not orderable.',
  )
  await expect(affectedNotice(dialog)).toContainText('A (position 1)')
  await expect(affectedNotice(dialog)).toContainText('B (position 11)')
  expect(await fullPaths(dialog)).toHaveLength(10)
  expect(await crossingPaths(dialog)).toHaveLength(10)
  const beforeClick = await fullPaths(dialog)
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  await reviewDesignButton(dialog).evaluate((element) => (element as HTMLButtonElement).click())
  await expect(reviewSection(dialog)).toHaveCount(0)
  await expect(submitDesignButton(dialog)).toHaveCount(0)
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  expectSamePaths(await fullPaths(dialog), beforeClick, 'overflow preview stays intact')
  expect((await submissionState(page)).callCount).toBe(0)
})

test('phone 390x844 blocks example-only, blank/whitespace and over-limit stale names, then confirms a shorter correction once', async ({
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
        { ...captionRules(6, ['Inter', 'Oswald']), required: true },
      ),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
    viewport: MOBILE,
  })
  const name = guidedName(dialog)
  const baseline = await fullPaths(dialog)
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  await expect(name).toHaveValue('')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(feedbackAlert(dialog)).toContainText(
    'Enter a name to replace the example. The example is not orderable.',
  )
  await expect(exampleCard(dialog)).toBeVisible()
  await expect(exampleCard(dialog)).toContainText('Example only')
  await expect(exampleCard(dialog)).toContainText('Not orderable')
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  await expect(submitDesignButton(dialog)).toHaveCount(0)
  expect((await submissionState(page)).callCount).toBe(0)

  await chooseFinish(dialog, 'satin')
  await fillName(dialog, '   ')
  await expect(name).toHaveValue('   ')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('.mantine-TextInput-error')).toHaveText('Enter a nonblank name.')
  await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  await expect(submitDesignButton(dialog)).toHaveCount(0)
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  expectSamePaths(await fullPaths(dialog), baseline, 'phone whitespace keeps example preview')

  await fillName(dialog, '')
  await expect(name).toHaveValue('')
  await expect(dialog.locator('.mantine-TextInput-error')).toHaveText('Enter a nonblank name.')
  await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  expectSamePaths(await fullPaths(dialog), baseline, 'phone blank keeps example preview')

  await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
  const acceptedPaths = await fullPaths(dialog)
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  await expectNoHorizontalOverflow(page, dialog, MOBILE)

  await fillName(dialog, 'ALPINEX')
  await expect(name).toHaveValue('ALPINEX')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('.mantine-TextInput-error')).toHaveText(
    'This name is too long. Try a shorter name.',
  )
  await expect(feedbackAlert(dialog)).toContainText(
    'This name is too long for this item. Try a shorter name.',
  )
  await expect(feedbackAlert(dialog)).toContainText(
    'Your latest name is not in the preview yet. Adjust the name or choose an allowed font.',
  )
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  await expect(submitDesignButton(dialog)).toHaveCount(0)
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  expectSamePaths(await fullPaths(dialog), acceptedPaths, 'phone over-limit keeps accepted preview')
  expect((await submissionState(page)).callCount).toBe(0)

  await fillName(dialog, 'ALPIN')
  await expectReady(dialog)
  await expect(name).not.toHaveAttribute('aria-invalid', 'true')
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  const correctedPaths = await fullPaths(dialog)
  expect(correctedPaths.map((path) => path.d)).not.toEqual(acceptedPaths.map((path) => path.d))
  await expectNoHorizontalOverflow(page, dialog, MOBILE)

  await reviewDesignButton(dialog).scrollIntoViewIfNeeded()
  await openReview(dialog)
  await expect(reviewName(dialog)).toHaveText('ALPIN')
  await expect(confirmCheckbox(dialog)).not.toBeChecked()
  await expect(submitDesignButton(dialog)).toBeDisabled()
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  expectSamePaths(await fullPaths(dialog), correctedPaths, 'phone review keeps corrected paths')
  await submitDesignButton(dialog).evaluate((element) => (element as HTMLButtonElement).click())
  expect((await submissionState(page)).callCount).toBe(0)

  await checkConfirmation(dialog)
  await expect(submitDesignButton(dialog)).toBeEnabled()
  expect((await submissionState(page)).callCount).toBe(0)
  await submitDesignButton(dialog).scrollIntoViewIfNeeded()
  await submitDesignButton(dialog).click()
  await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  expect((await submissionState(page)).callCount).toBe(1)
  const calls = await submissionCalls(page)
  expect(calls).toHaveLength(1)
  expect(calls[0].snapshot.name).toBe('ALPIN')
  expectSamePaths(await fullPaths(dialog), correctedPaths, 'phone success keeps corrected paths')
})

test('phone 390x844 blocks exact out-of-area overflow, shows affected letters and shorter advice, then confirms a fitting name', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    surface: {
      ...calibratedSurface('chainring.png'),
      exclusions: [
        {
          kind: 'Circle',
          points: [
            { x: 24, y: -88 },
            { x: 28, y: -88 },
          ],
        },
      ],
    },
    startingLayers: [
      starting(
        captionLayer('caption', {
          text: 'ALPINE CLUB',
          curved: true,
          direction: 'up',
          radius: 85,
        }),
        permissions({ move: true }),
        { ...captionRules(11, ['Inter', 'Oswald']), required: true },
      ),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'sync',
    viewport: MOBILE,
  })
  await chooseFinish(dialog, 'satin')
  await expect(affectedNotice(dialog)).toBeVisible()
  await expect(affectedNotice(dialog)).toContainText('Try a shorter name.')
  await expect(affectedNotice(dialog)).not.toContainText(/text size/i)
  const initialCrossing = await crossingPaths(dialog)
  expect(initialCrossing.length).toBeGreaterThan(0)

  await fillName(dialog, 'ALPINE CLUB')
  await expect(feedbackAlert(dialog)).toContainText('Part of the name crosses the engraving area.')
  await expect(feedbackAlert(dialog)).not.toContainText(
    'Enter a name to replace the example. The example is not orderable.',
  )
  await expect(affectedNotice(dialog)).toBeVisible()
  await expect(affectedNotice(dialog)).toContainText('U (position 10)')
  await expect(affectedNotice(dialog)).toContainText('Try a shorter name.')
  await expect(affectedNotice(dialog)).not.toContainText(/text size/i)
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  await expect(submitDesignButton(dialog)).toHaveCount(0)
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  expect(await crossingPaths(dialog)).toHaveLength(initialCrossing.length)
  expect(await fullPaths(dialog)).toHaveLength(10)
  await reviewDesignButton(dialog).evaluate((element) => (element as HTMLButtonElement).click())
  await expect(reviewSection(dialog)).toHaveCount(0)
  await expect(reviewDesignButton(dialog)).toBeDisabled()
  expect((await submissionState(page)).callCount).toBe(0)

  await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
  await expect(affectedNotice(dialog)).toHaveCount(0)
  await expect(feedbackAlert(dialog)).toHaveCount(0)
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  const correctedPaths = await fullPaths(dialog)
  await expectNoHorizontalOverflow(page, dialog, MOBILE)

  await reviewDesignButton(dialog).scrollIntoViewIfNeeded()
  await openReview(dialog)
  await expect(reviewName(dialog)).toHaveText('ALPINE')
  await expect(confirmCheckbox(dialog)).not.toBeChecked()
  await expect(submitDesignButton(dialog)).toBeDisabled()
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  expectSamePaths(await fullPaths(dialog), correctedPaths, 'phone review keeps fitting paths')
  await submitDesignButton(dialog).evaluate((element) => (element as HTMLButtonElement).click())
  expect((await submissionState(page)).callCount).toBe(0)

  await checkConfirmation(dialog)
  await expect(submitDesignButton(dialog)).toBeEnabled()
  expect((await submissionState(page)).callCount).toBe(0)
  await submitDesignButton(dialog).scrollIntoViewIfNeeded()
  await submitDesignButton(dialog).click()
  await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  expect((await submissionState(page)).callCount).toBe(1)
  const calls = await submissionCalls(page)
  expect(calls).toHaveLength(1)
  expect(calls[0].snapshot.name).toBe('ALPINE')
  expectSamePaths(await fullPaths(dialog), correctedPaths, 'phone success keeps fitting paths')
})

test('sync success sends one complete deeply immutable raw payload and locks success', async ({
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
    fixedArt: [
      svgLayer('fixed-mark', {
        name: 'Crest',
        x: 0,
        y: -95,
        paths: ['M-10 -1H10V1H-10Z'],
      }),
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
  const previewPaths = await fullPaths(dialog)
  await openReview(dialog)
  await expect(reviewName(dialog)).toHaveText(rawName)
  await expect(reviewPlacement(dialog)).toHaveText(
    'X 3.5 mm · Y -84 mm · Rotation 0° · Text size 12 mm · Arch up (radius 85 mm) · Letter spacing 0.4 mm',
  )
  await expect(reviewFinish(dialog)).toContainText('raw-copper')
  await expect(reviewFont(dialog)).toHaveText('Oswald')
  expectSamePaths(await fullPaths(dialog), previewPaths, 'review preserves preview paths')
  await checkConfirmation(dialog)
  await submitDesignButton(dialog).click()
  await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
  await expect(submitError(dialog)).toHaveCount(0)
  await expect(submitStatus(dialog)).toHaveCount(0)
  await expect(submitDesignButton(dialog)).toBeDisabled()
  await expect(confirmCheckbox(dialog)).toBeDisabled()
  await expect(backToEditButton(dialog)).toBeVisible()
  await expect(dialog.locator('[data-handle]')).toHaveCount(0)
  await expect(dialog.locator('[data-movable]')).toHaveCount(0)
  expectSamePaths(await fullPaths(dialog), previewPaths, 'success keeps preview paths unchanged')

  const state = await submissionState(page)
  expect(state.callCount).toBe(1)
  const calls = await submissionCalls(page)
  expect(calls).toHaveLength(1)
  const call = calls[0]
  expect(call.frozen).toBe(true)
  expect(Object.keys(call.frozenNodes).length).toBeGreaterThan(10)
  expect(Object.entries(call.frozenNodes).filter(([, frozen]) => !frozen)).toEqual([])
  expect(call.mutationErrors).toEqual({
    rootName: 'TypeError',
    placementX: 'TypeError',
    layerText: 'TypeError',
    surfaceClearance: 'TypeError',
  })
  expect(call.keys).toEqual([
    'face',
    'finish',
    'finishId',
    'kind',
    'name',
    'nameLayerId',
    'placement',
    'preset',
    'targetId',
    'targetLayerId',
    'units',
    'variant',
    'version',
  ])
  expect(call.placementKeys).toEqual([
    'curved',
    'direction',
    'layerId',
    'radius',
    'rotation',
    'size',
    'spacing',
    'x',
    'y',
  ])
  expect(call.finishKeys).toEqual(['color', 'id', 'name'])
  const snapshot = call.snapshot
  expect(snapshot.kind).toBe('shopper-submission')
  expect(snapshot.version).toBe(1)
  expect(snapshot.units).toBe('mm')
  expect(snapshot.name).toBe(rawName)
  expect(snapshot.targetId).toBe('caption')
  expect(snapshot.targetLayerId).toBe('caption')
  expect(snapshot.nameLayerId).toBe('caption')
  expect(snapshot.finishId).toBe('raw-copper')
  expect(snapshot.finish).toEqual({ id: 'raw-copper', name: '   ', color: '#B87333' })
  expect(snapshot.placement).toEqual({
    layerId: 'caption',
    x: 3.5,
    y: -84,
    rotation: 0,
    size: 12,
    curved: true,
    direction: 'up',
    radius: 85,
    spacing: 0.4,
  })
  expect(snapshot.variant).toEqual(draft.variant)
  expect(snapshot.face).toEqual(draft.face)
  expect(snapshot.preset.fixedArt).toHaveLength(1)
  expect(snapshot.preset.fixedArt[0]).toMatchObject({
    id: 'fixed-mark',
    type: 'svg',
    paths: ['M-10 -1H10V1H-10Z'],
  })
  expect(snapshot.preset.surface.reference?.mm).toBe(110)
  expect(snapshot.preset.surface.reference?.pixels).toHaveLength(4)
  expect(snapshot.preset.surface.photo?.width).toBe(1600)
  expect(snapshot.preset.surface.photo?.height).toBe(1600)
  expect(snapshot.preset.surface.exclusions).toEqual([])
  expect(snapshot.preset.surface.clearance).toBe(0)
  expect(snapshot.preset.sector).toEqual({ inner: 70, outer: 100, angle: 0, sweep: 120 })
  expect(snapshot.preset.finishes).toEqual(draft.finishes)
  expect(snapshot.preset.provenance).toEqual(draft.provenance)
  const layer = snapshot.preset.startingLayers[0].layer
  expect(layer.type).toBe('text')
  if (layer.type !== 'text') throw new Error('Expected caption')
  expect(layer.text).toBe(rawName)
  expect(layer.font).toBe('Oswald')
  expect(layer.x).toBe(3.5)
  expect(layer.y).toBe(-84)
  expect(layer.size).toBe(12)
  expect(layer.radius).toBe(85)
  expect(layer.spacing).toBe(0.4)

  const callsAgain = await submissionCalls(page)
  expect(callsAgain).toEqual(calls)
  await submitDesignButton(dialog).evaluate((element) => (element as HTMLButtonElement).click())
  expect((await submissionState(page)).callCount).toBe(1)
})

test('synchronous throw surfaces an accessible error, preserves details and retries to success', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'throw',
    errorMessage: 'Workshop printer offline.',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPIN')
  const canvas = shopperCanvas(dialog)
  await canvas.focus()
  await page.keyboard.press('ArrowRight')
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
  const previewPaths = await fullPaths(dialog)
  await openReview(dialog)
  await checkConfirmation(dialog)
  await submitDesignButton(dialog).click()
  await expect(submitError(dialog)).toHaveText(
    'Could not submit this design: Workshop printer offline. Your details are unchanged. Please try again.',
  )
  await expect(page.getByRole('alert')).toContainText('Workshop printer offline.')
  await expect(submitStatus(dialog)).toHaveCount(0)
  await expect(successSubmitResult(dialog)).toHaveCount(0)
  await expect(submitDesignButton(dialog)).toBeEnabled()
  await expect(confirmCheckbox(dialog)).toBeChecked()
  await expect(confirmCheckbox(dialog)).toBeEnabled()
  await expect(reviewName(dialog)).toHaveText('ALPIN')
  await expect(reviewPlacement(dialog)).toContainText('X 1 mm · Y -85 mm')
  await expect(reviewFinish(dialog)).toContainText('Satin silver')
  await expect(reviewFont(dialog)).toHaveText('Inter')
  await expect(button(dialog, 'Undo')).toBeEnabled()
  expectSamePaths(await fullPaths(dialog), previewPaths, 'throw keeps preview paths unchanged')
  expect((await submissionState(page)).callCount).toBe(1)
  const failed = await submissionCalls(page)
  expect(failed).toHaveLength(1)
  expect(failed[0].frozen).toBe(true)

  await setSubmissionBehavior(page, 'sync')
  await submitDesignButton(dialog).click()
  await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
  await expect(submitError(dialog)).toHaveCount(0)
  expect((await submissionState(page)).callCount).toBe(2)
  const calls = await submissionCalls(page)
  expect(calls).toHaveLength(2)
  expect(calls[1].snapshot).toEqual(calls[0].snapshot)
  expectSamePaths(await fullPaths(dialog), previewPaths, 'retry keeps preview paths unchanged')
})

test('pending rapid duplicate attempts call the callback once and async rejection retry keeps details', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft()
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'pending',
  })
  await chooseFinish(dialog, 'black')
  await guidedFont(dialog).selectOption('Oswald')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await waitForShopperFonts(dialog)
  await fillName(dialog, 'ALPIN')
  const canvas = shopperCanvas(dialog)
  await canvas.focus()
  await page.keyboard.press('ArrowRight')
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
  const previewPaths = await fullPaths(dialog)
  await openReview(dialog)
  await expect(reviewName(dialog)).toHaveText('ALPIN')
  await expect(reviewPlacement(dialog)).toContainText('X 1 mm · Y -85 mm')
  await expect(reviewFinish(dialog)).toContainText('Black oxide')
  await expect(reviewFont(dialog)).toHaveText('Oswald')
  await checkConfirmation(dialog)

  await page.evaluate(() => {
    const review = document.querySelector('[data-shopper-review]')
    const submit = Array.from(review?.querySelectorAll('button') ?? []).find(
      (item) => item.textContent?.trim() === 'Submit design',
    )
    if (!(submit instanceof HTMLButtonElement)) throw new Error('Missing Submit design button')
    submit.click()
    submit.click()
  })
  await expect(submitStatus(dialog)).toHaveText('Submitting design…')
  await expect(submitDesignButton(dialog)).toBeDisabled()
  await expect(confirmCheckbox(dialog)).toBeDisabled()
  await expect(backToEditButton(dialog)).toBeDisabled()
  expect((await submissionState(page)).pendingCount).toBe(1)
  expect((await submissionState(page)).callCount).toBe(1)
  await expect(submitError(dialog)).toHaveCount(0)
  await expect(successSubmitResult(dialog)).toHaveCount(0)

  expect(await rejectPendingSubmission(page, 'Workshop queue offline.')).toBe(true)
  await expect(submitError(dialog)).toHaveText(
    'Could not submit this design: Workshop queue offline. Your details are unchanged. Please try again.',
  )
  await expect(submitStatus(dialog)).toHaveCount(0)
  await expect(successSubmitResult(dialog)).toHaveCount(0)
  await expect(submitDesignButton(dialog)).toBeEnabled()
  await expect(confirmCheckbox(dialog)).toBeChecked()
  await expect(confirmCheckbox(dialog)).toBeEnabled()
  await expect(backToEditButton(dialog)).toBeEnabled()
  await expect(reviewName(dialog)).toHaveText('ALPIN')
  await expect(reviewPlacement(dialog)).toContainText('X 1 mm · Y -85 mm')
  await expect(reviewFinish(dialog)).toContainText('Black oxide')
  await expect(reviewFont(dialog)).toHaveText('Oswald')
  await expect(button(dialog, 'Undo')).toBeEnabled()
  await expect(button(dialog, 'Redo')).toBeDisabled()
  expectSamePaths(await fullPaths(dialog), previewPaths, 'rejection keeps preview paths unchanged')
  expect((await submissionState(page)).callCount).toBe(1)
  const failed = await submissionCalls(page)
  expect(failed).toHaveLength(1)
  expect(failed[0].frozen).toBe(true)

  await backToEditButton(dialog).click()
  await expect(guidedName(dialog)).toHaveValue('ALPIN')
  await expect(guidedFinish(dialog)).toHaveValue('black')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
  await expect(button(dialog, 'Undo')).toBeEnabled()
  await expect(button(dialog, 'Redo')).toBeDisabled()
  expectSamePaths(await fullPaths(dialog), previewPaths, 'retry edit keeps preview paths unchanged')
  await expect(reviewDesignButton(dialog)).toBeFocused()
  await expect(submitError(dialog)).toHaveCount(0)

  await openReview(dialog)
  await expect(confirmCheckbox(dialog)).not.toBeChecked()
  await expect(submitDesignButton(dialog)).toBeDisabled()
  await checkConfirmation(dialog)
  await submitDesignButton(dialog).click()
  await expect(submitStatus(dialog)).toHaveText('Submitting design…')
  expect((await submissionState(page)).pendingCount).toBe(1)
  expect((await submissionState(page)).callCount).toBe(2)
  expect(await resolvePendingSubmission(page)).toBe(true)
  await expect(successSubmitResult(dialog)).toHaveText('Design submitted.')
  await expect(submitError(dialog)).toHaveCount(0)
  expect((await submissionState(page)).callCount).toBe(2)
  const retried = await submissionCalls(page)
  expect(retried).toHaveLength(2)
  expect(retried[1].snapshot).toEqual(retried[0].snapshot)
  expect(retried[1].frozen).toBe(true)
  expectSamePaths(await fullPaths(dialog), previewPaths, 'retry success keeps preview paths')
})

test('preview without onSubmit places no order, makes no request and can return to edit', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))
  const dialog = await openSubmissionHarness(page, editorUrl, submissionVariant(draft), {
    behavior: 'none',
  })
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await expect(readyFeedback(dialog)).toBeVisible()
  const previewPaths = await fullPaths(dialog)
  await openReview(dialog)
  await checkConfirmation(dialog)
  const requestCountBefore = requests.length
  await submitDesignButton(dialog).click()
  await expect(previewSubmitResult(dialog)).toHaveText(
    'Preview only: no order was placed and nothing was sent.',
  )
  await expect(dialog.getByRole('status')).toContainText(
    'Preview only: no order was placed and nothing was sent.',
  )
  await expect(successSubmitResult(dialog)).toHaveCount(0)
  await expect(submitError(dialog)).toHaveCount(0)
  await expect(confirmCheckbox(dialog)).toBeDisabled()
  await expect(submitDesignButton(dialog)).toBeDisabled()
  expect(requests.slice(requestCountBefore)).toEqual([])
  const state = await submissionState(page)
  expect(state.callCount).toBe(0)
  expect(state.exitCount).toBe(0)
  expect(await submissionCalls(page)).toEqual([])
  expectSamePaths(await fullPaths(dialog), previewPaths, 'preview result keeps paths unchanged')

  await backToEditButton(dialog).click()
  await expect(reviewSection(dialog)).toHaveCount(0)
  await expect(guidedName(dialog)).toHaveValue('ALPINE')
  await expect(guidedFinish(dialog)).toHaveValue('satin')
  await expect(guidedFont(dialog)).toHaveValue('Inter')
  await expect(reviewDesignButton(dialog)).toBeEnabled()
  expectSamePaths(await fullPaths(dialog), previewPaths, 'preview back to edit keeps paths')
  expect((await submissionState(page)).callCount).toBe(0)
})
