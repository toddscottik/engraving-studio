import { expect } from '@playwright/test'
import { test } from './fixtures'
import {
  artworkPathData,
  button,
  captionLayer,
  captionRules,
  downloadMerchantDraft,
  focusShopperEdge,
  gotoEditor,
  label,
  layerButton,
  openMerchantDraft,
  openShopperPreview,
  permissions,
  shopperFocus,
  shopperDialog,
  starting,
  waitForShopperFonts,
} from './shopper-helpers'
import {
  DESKTOP,
  MOBILE,
  affectedNotice,
  chainringDraft,
  chooseFinish,
  crossingPaths,
  enterGuidedFlow,
  exampleCard,
  expectLocatorWithinViewport,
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
  openGuidedFlow,
  openPreview,
  readyFeedback,
  tryFlowButton,
} from './shopper-guided-helpers'

test('large curved calibrated chainring example is non-orderable and renders exact uncut affected letter paths', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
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
  const dialog = await openPreview(page, editorUrl, draft, DESKTOP)
  const baselineFull = await fullPaths(dialog)
  const baselineCrossing = await crossingPaths(dialog)
  expect(baselineFull).toHaveLength(10)
  expect(baselineCrossing).toHaveLength(10)
  expect(await artworkPathData(dialog, 'caption')).toHaveLength(20)
  await expect(dialog.locator('image')).toHaveAttribute('href', draft.surface.photo?.src ?? '')
  await expect(dialog.locator('[data-shopper-area]')).toHaveAttribute('d', /^M/)

  await enterGuidedFlow(dialog)
  const name = guidedName(dialog)
  await expect(name).toHaveValue('')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByText('Enter a name to replace the example.', { exact: true })).toBeVisible()
  await expect(exampleCard(dialog)).toBeVisible()
  await expect(exampleCard(dialog)).toContainText('Example only')
  await expect(exampleCard(dialog)).toContainText('Not orderable')
  await expect(exampleCard(dialog)).toContainText('Original merchant caption')
  await expect(exampleCard(dialog)).toContainText('ALPINE CLUB')
  await expect(fitFeedback(dialog)).toHaveAttribute('data-shopper-fit-valid', 'false')
  await expect(feedbackAlert(dialog)).toContainText(
    'Enter a name to replace the example. The example is not orderable.',
  )
  const positions = [
    'A (position 1)',
    'L (position 2)',
    'P (position 3)',
    'I (position 4)',
    'N (position 5)',
    'E (position 6)',
    'C (position 8)',
    'L (position 9)',
    'U (position 10)',
    'B (position 11)',
  ].join(', ')
  await expect(affectedNotice(dialog)).toContainText(positions)
  await expect(readyFeedback(dialog)).toHaveCount(0)

  const guidedFull = await fullPaths(dialog)
  const guidedCrossing = await crossingPaths(dialog)
  expectSamePaths(guidedFull, baselineFull, 'guided full glyph paths')
  expectSamePaths(guidedCrossing, baselineCrossing, 'guided crossing paths')
  expect(guidedFull).toHaveLength(10)
  expect(guidedCrossing).toHaveLength(10)
  for (const [index, full] of guidedFull.entries()) {
    const crossing = guidedCrossing[index]
    expect(crossing.d, `glyph ${index}: crossing must be clipped separately`).not.toBe(full.d)
    expect(crossing.x, `glyph ${index}: left inside full glyph`).toBeGreaterThanOrEqual(full.x - 0.02)
    expect(crossing.y, `glyph ${index}: top inside full glyph`).toBeGreaterThanOrEqual(full.y - 0.02)
    expect(crossing.x + crossing.width, `glyph ${index}: right inside full glyph`).toBeLessThanOrEqual(
      full.x + full.width + 0.02,
    )
    expect(crossing.y + crossing.height, `glyph ${index}: bottom inside full glyph`).toBeLessThanOrEqual(
      full.y + full.height + 0.02,
    )
  }

  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE CLUB')
  await expect(name).not.toHaveAttribute('aria-invalid', 'true')
  await expect(feedbackAlert(dialog)).toContainText('Part of the name crosses the engraving area.')
  await expect(feedbackAlert(dialog)).not.toContainText('Enter a name to replace the example.')
  await expect(affectedNotice(dialog)).toContainText(positions)
  await expect(readyFeedback(dialog)).toHaveCount(0)
  await expect(exampleCard(dialog)).toBeVisible()
  expectSamePaths(await fullPaths(dialog), baselineFull, 'explicit example full glyph paths')
  expectSamePaths(await crossingPaths(dialog), baselineCrossing, 'explicit example crossing paths')
  await expect(dialog.getByRole('button', { name: /confirm|submit|order/i })).toHaveCount(0)
})

test('blank and whitespace required names show accessible errors while the example stays visible', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openGuidedFlow(page, editorUrl, draft, DESKTOP)
  const baseline = await fullPaths(dialog)
  await expect(guidedName(dialog)).toHaveValue('')
  await expect(exampleCard(dialog)).toBeVisible()
  await expect(exampleCard(dialog)).toContainText('Not orderable')
  await expect(feedbackAlert(dialog)).toContainText(
    'Enter a name to replace the example. The example is not orderable.',
  )
  await chooseFinish(dialog, 'satin')

  const accepted = await fillName(dialog, 'A')
  await expectReady(dialog)
  await expect(accepted).not.toHaveAttribute('aria-invalid', 'true')
  const acceptedPaths = await fullPaths(dialog)
  expect(acceptedPaths.map((path) => path.d)).not.toEqual(baseline.map((path) => path.d))

  await accepted.fill('')
  await expect(accepted).toHaveValue('')
  await expect(accepted).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('.mantine-TextInput-error')).toHaveText('Enter a nonblank name.')
  await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
  await expect(readyFeedback(dialog)).toHaveCount(0)
  await expect(exampleCard(dialog)).toBeVisible()
  expectSamePaths(await fullPaths(dialog), acceptedPaths, 'blank keeps accepted preview')

  await accepted.fill('   ')
  await expect(accepted).toHaveValue('   ')
  await expect(accepted).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('.mantine-TextInput-error')).toHaveText('Enter a nonblank name.')
  await expect(feedbackAlert(dialog)).toContainText('Enter a nonblank name.')
  await expect(exampleCard(dialog)).toBeVisible()
  expectSamePaths(await fullPaths(dialog), acceptedPaths, 'whitespace keeps accepted preview')

  await accepted.fill('ALPINE')
  await expectReady(dialog)
  await expect(accepted).not.toHaveAttribute('aria-invalid', 'true')
  await expect(exampleCard(dialog)).toBeVisible()
  await expect(exampleCard(dialog)).toContainText('ALPINE')
  expectSamePaths(await fullPaths(dialog), baseline, 'valid correction restores example typography')
})

test('deliberately typed identical spelling is accepted while over-limit raw text stays editable and stale', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openGuidedFlow(page, editorUrl, draft, DESKTOP)
  const undo = button(dialog, 'Undo')
  const redo = button(dialog, 'Redo')
  await expect(undo).toBeDisabled()
  await expect(redo).toBeDisabled()
  await chooseFinish(dialog, 'satin')
  const baseline = await fullPaths(dialog)

  const name = await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
  await expect(exampleCard(dialog)).toBeVisible()
  await expect(redo).toBeDisabled()
  expectSamePaths(await fullPaths(dialog), baseline, 'explicit example spelling')

  await name.fill('ALPINEX')
  await expect(name).toHaveValue('ALPINEX')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByText('This name is too long. Try a shorter name.', { exact: true })).toBeVisible()
  await expect(feedbackAlert(dialog)).toContainText(
    'This name is too long for this item. Try a shorter name.',
  )
  await expect(feedbackAlert(dialog)).toContainText(
    'Your latest name is not in the preview yet. Adjust the name or choose an allowed font.',
  )
  await expect(readyFeedback(dialog)).toHaveCount(0)
  await expect(exampleCard(dialog)).toBeVisible()
  expectSamePaths(await fullPaths(dialog), baseline, 'over-limit input leaves accepted preview')

  await name.fill('ALPIN')
  await expectReady(dialog)
  await expect(name).not.toHaveAttribute('aria-invalid', 'true')
  const corrected = await fullPaths(dialog)
  expect(corrected.map((path) => path.d)).not.toEqual(baseline.map((path) => path.d))
  await expect(undo).toBeEnabled()

  await name.fill('TOOLONG')
  await expect(name).toHaveValue('TOOLONG')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(feedbackAlert(dialog)).toContainText(
    'This name is too long for this item. Try a shorter name.',
  )
  await expect(feedbackAlert(dialog)).toContainText(
    'Your latest name is not in the preview yet. Adjust the name or choose an allowed font.',
  )
  expectSamePaths(await fullPaths(dialog), corrected, 'stale accepted text stays previewed')

  await undo.click()
  await expect(name).toHaveValue('ALPINE')
  await expectReady(dialog)
  await expect(name).not.toHaveAttribute('aria-invalid', 'true')
  await expect(undo).toBeEnabled()
  await expect(redo).toBeEnabled()
  await expect(guidedFinish(dialog)).toHaveValue('satin')
  expectSamePaths(await fullPaths(dialog), baseline, 'undo clears raw invalid input')

  await redo.click()
  await expect(name).toHaveValue('ALPIN')
  await expectReady(dialog)
  await expect(undo).toBeEnabled()
  await expect(redo).toBeDisabled()
  expectSamePaths(await fullPaths(dialog), corrected, 'redo restores accepted text')
})

test('raw over-limit Unicode name stays editable and undo restores the explicit accepted state', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'Cafe', curved: true, direction: 'up', radius: 85 }),
        permissions(),
        { ...captionRules(128, ['Inter']), required: true },
      ),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openGuidedFlow(page, editorUrl, draft, DESKTOP)
  await chooseFinish(dialog, 'satin')
  const baseline = await fullPaths(dialog)
  const name = await fillName(dialog, 'Cafe')
  await expectReady(dialog)

  await name.fill('Caf')
  await expectReady(dialog)
  const accepted = await fullPaths(dialog)
  expect(accepted.map((path) => path.d)).not.toEqual(baseline.map((path) => path.d))

  const raw = 'e\u0301'.repeat(65)
  expect(Array.from(raw)).toHaveLength(130)
  expect(Array.from(raw.normalize())).toHaveLength(65)
  await name.fill(raw)
  await expect(name).toHaveValue(raw)
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByText('This name is too long. Try a shorter name.', { exact: true })).toBeVisible()
  await expect(feedbackAlert(dialog)).toContainText(
    'This name is too long for this item. Try a shorter name.',
  )
  await expect(feedbackAlert(dialog)).toContainText(
    'Your latest name is not in the preview yet. Adjust the name or choose an allowed font.',
  )
  expectSamePaths(await fullPaths(dialog), accepted, 'raw over-limit keeps accepted preview')

  await button(dialog, 'Undo').click()
  await expect(name).toHaveValue('Cafe')
  await expectReady(dialog)
  await expect(name).not.toHaveAttribute('aria-invalid', 'true')
  await expect(button(dialog, 'Redo')).toBeEnabled()
  expectSamePaths(await fullPaths(dialog), baseline, 'undo clears raw combining input')
})

test('options expose only offered choices and use the finish ID when its label is blank', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    finishes: [
      { id: 'raw-copper', name: '   ', color: '#B87333' },
      { id: 'black', name: 'Black oxide', color: '#111111' },
    ],
  })
  const dialog = await openPreview(page, editorUrl, draft, DESKTOP)
  await expect(label(dialog, 'Finish')).toHaveValue('')
  expect(await label(dialog, 'Finish').locator('option').allTextContents()).toEqual([
    'Choose a finish',
    'raw-copper',
    'Black oxide',
  ])
  expect(await label(dialog, 'Font').locator('option').allTextContents()).toEqual(['Inter', 'Oswald'])
  await expect(exampleCard(dialog)).toHaveCount(0)

  await enterGuidedFlow(dialog)
  await expect(guidedName(dialog)).toHaveValue('')
  await expect(exampleCard(dialog)).toBeVisible()
  expect(await guidedFinish(dialog).locator('option').allTextContents()).toEqual([
    'Choose a finish',
    'raw-copper',
    'Black oxide',
  ])
  expect(await guidedFont(dialog).locator('option').allTextContents()).toEqual(['Inter', 'Oswald'])
  await expect(guidedFinish(dialog).locator('option').first()).toHaveAttribute('disabled', '')

  await chooseFinish(dialog, 'raw-copper')
  expect(await guidedFinish(dialog).locator('option').allTextContents()).toEqual([
    'raw-copper',
    'Black oxide',
  ])
  const swatch = dialog.locator('.shopper-swatch')
  await expect(swatch).toHaveAttribute('aria-label', 'raw-copper color')
  expect(await swatch.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgb(184, 115, 51)')
  await expect(feedbackAlert(dialog)).not.toContainText('Choose an available finish.')

  const interPaths = await fullPaths(dialog)
  await guidedFont(dialog).selectOption('Oswald')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await waitForShopperFonts(dialog)
  const oswaldPaths = await fullPaths(dialog)
  expect(oswaldPaths.map((path) => path.d)).not.toEqual(interPaths.map((path) => path.d))

  await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
  await expect(guidedFinish(dialog)).toHaveValue('raw-copper')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await expect(swatch).toHaveAttribute('aria-label', 'raw-copper color')
})

test('unoffered initial font blocks naming until an allowed bundled font is selected', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE', font: 'Inter', curved: true, radius: 85 }),
        permissions(),
        { ...captionRules(6, ['Oswald']), required: true },
      ),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openGuidedFlow(page, editorUrl, draft, DESKTOP)
  const name = guidedName(dialog)
  await expect(name).toBeDisabled()
  await expect(name).toHaveValue('')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByText('Choose an allowed bundled font.', { exact: true })).toBeVisible()
  await expect(
    dialog.getByText('Choose an allowed bundled font before entering a name.', { exact: true }),
  ).toBeVisible()
  await expect(exampleCard(dialog)).toBeVisible()
  await expect(feedbackAlert(dialog)).toContainText(
    'Choose an allowed bundled font for the highlighted caption.',
  )
  await expect(guidedFont(dialog)).toHaveValue('')
  expect(await guidedFont(dialog).locator('option').allTextContents()).toEqual([
    'Inter — choose an allowed font',
    'Oswald',
  ])
  await expect(guidedFont(dialog).locator('option').first()).toHaveAttribute('disabled', '')
  const interPaths = await fullPaths(dialog)

  await guidedFont(dialog).selectOption('Oswald')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await waitForShopperFonts(dialog)
  await expect(name).toBeEnabled()
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('.mantine-TextInput-error')).toHaveText('Enter a name to replace the example.')
  await expect(
    dialog.getByText(
      'Enter the name to engrave. The example below is not submitted unless you type the same spelling.',
      { exact: true },
    ),
  ).toBeVisible()
  await expect(feedbackAlert(dialog)).not.toContainText(
    'Choose an allowed bundled font for the highlighted caption.',
  )
  await expect(feedbackAlert(dialog)).toContainText(
    'Enter a name to replace the example. The example is not orderable.',
  )
  const oswaldPaths = await fullPaths(dialog)
  expect(oswaldPaths.map((path) => path.d)).not.toEqual(interPaths.map((path) => path.d))

  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
})

test('an item with no offered finish says so without rendering an unavailable finish control', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({ finishes: [] })
  const dialog = await openGuidedFlow(page, editorUrl, draft, DESKTOP)
  await expect(guidedFinish(dialog)).toHaveCount(0)
  await expect(guidedName(dialog)).toBeEnabled()
  await expect(exampleCard(dialog)).toBeVisible()
  await expect(feedbackAlert(dialog)).toContainText('No finish is offered for this item.')
  await expect(feedbackAlert(dialog)).not.toContainText('Choose an available finish.')
  await fillName(dialog, 'ALPINE')
  await expect(feedbackAlert(dialog)).toContainText('No finish is offered for this item.')
  await expect(readyFeedback(dialog)).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: /choose finish|finish/i })).toHaveCount(0)
})

test('desktop guided layout keeps long examples and feedback usable without horizontal overflow', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const text = 'PASS QUEST ALPINE CLUB 56T'
  const draft = chainringDraft({
    startingLayers: [
      starting(captionLayer('caption', { text, curved: true, direction: 'up', radius: 85 }), permissions(), {
        ...captionRules(32, ['Inter', 'Oswald']),
        required: true,
      }),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openPreview(page, editorUrl, draft, DESKTOP)
  await expectLocatorWithinViewport(tryFlowButton(dialog), DESKTOP, 'Try shopper flow')
  await enterGuidedFlow(dialog)
  await expectNoHorizontalOverflow(page, dialog, DESKTOP)
  for (const [name, locator] of [
    ['header', dialog.locator('.guided-header')],
    ['Name', guidedName(dialog)],
    ['example', exampleCard(dialog)],
    ['feedback', fitFeedback(dialog)],
    ['options', dialog.locator('.guided-options')],
  ] as const) {
    await expectLocatorWithinViewport(locator, DESKTOP, name)
  }
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, text)
  await expectNoHorizontalOverflow(page, dialog, DESKTOP)
  await expectReady(dialog)
  await expectNoHorizontalOverflow(page, dialog, DESKTOP)
})

test('mobile 390x844 guided layout keeps key controls reachable without horizontal overflow', async ({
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
  const dialog = await openPreview(page, editorUrl, draft, MOBILE)
  await expectLocatorWithinViewport(tryFlowButton(dialog), MOBILE, 'Try shopper flow')
  await enterGuidedFlow(dialog)
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  await expectLocatorWithinViewport(button(dialog, 'Exit shopper flow'), MOBILE, 'Exit shopper flow')
  await expectLocatorWithinViewport(guidedName(dialog), MOBILE, 'Name')
  await exampleCard(dialog).scrollIntoViewIfNeeded()
  await expectLocatorWithinViewport(exampleCard(dialog), MOBILE, 'example card')
  await fitFeedback(dialog).scrollIntoViewIfNeeded()
  await expectLocatorWithinViewport(fitFeedback(dialog), MOBILE, 'fit feedback')
  await guidedFinish(dialog).scrollIntoViewIfNeeded()
  await expectLocatorWithinViewport(guidedFinish(dialog), MOBILE, 'Finish')
  await guidedFont(dialog).scrollIntoViewIfNeeded()
  await expectLocatorWithinViewport(guidedFont(dialog), MOBILE, 'Font')
  await expectNoHorizontalOverflow(page, dialog, MOBILE)

  await chooseFinish(dialog, 'satin')
  await fillName(dialog, text)
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
  await expectReady(dialog)
  await button(dialog, 'Reset placement').scrollIntoViewIfNeeded()
  await expectLocatorWithinViewport(button(dialog, 'Reset placement'), MOBILE, 'Reset placement')
  await expectNoHorizontalOverflow(page, dialog, MOBILE)
})

test('focus stays in the guided flow and Escape restores preview then editor focus', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft()
  const dialog = await openPreview(page, editorUrl, draft, DESKTOP)
  await enterGuidedFlow(dialog)
  await expect(dialog).toBeFocused()
  expect((await shopperFocus(page)).dialogFocused).toBe(true)

  await focusShopperEdge(page, 'last')
  await page.keyboard.press('Tab')
  const wrappedForward = await shopperFocus(page)
  expect(wrappedForward.inside).toBe(true)
  expect(wrappedForward.index).toBe(0)

  await focusShopperEdge(page, 'first')
  await page.keyboard.press('Shift+Tab')
  const wrappedBackward = await shopperFocus(page)
  expect(wrappedBackward.inside).toBe(true)
  expect(wrappedBackward.index).toBe(wrappedBackward.count - 1)

  for (let step = 0; step < 10; step++) {
    await page.keyboard.press('Tab')
    const state = await shopperFocus(page)
    expect(state.inside).toBe(true)
    expect(state.index).toBeGreaterThanOrEqual(0)
    expect(state.dialogFocused).toBe(false)
  }

  await page.keyboard.press('Escape')
  await expect(guidedRoot(dialog)).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(tryFlowButton(dialog)).toBeFocused()
  await expect(button(dialog, 'Exit shopper preview')).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(shopperDialog(page)).toHaveCount(0)
  await expect(page.locator('.app-shell')).not.toHaveAttribute('inert', '')
  await expect(button(page, 'Preview as shopper')).toBeFocused()
})

test('guided edits stay isolated from the shopper preview, merchant draft and a fresh re-entry', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft()
  await gotoEditor(page, editorUrl)
  await openMerchantDraft(page, draft)
  const beforeDraft = await downloadMerchantDraft(page)
  expect(beforeDraft.startingLayers[0].layer).toMatchObject({ id: 'caption', text: 'ALPINE' })
  const dialog = await openShopperPreview(page)
  const previewInitial = await fullPaths(dialog)
  await enterGuidedFlow(dialog)

  await chooseFinish(dialog, 'black')
  await guidedFont(dialog).selectOption('Oswald')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await waitForShopperFonts(dialog)
  await fillName(dialog, 'ALP')
  const guidedChanged = await fullPaths(dialog)
  expect(guidedChanged.map((path) => path.d)).not.toEqual(previewInitial.map((path) => path.d))
  await button(dialog, 'Undo').click()
  await expect(guidedName(dialog)).toHaveValue('')
  await expect(feedbackAlert(dialog)).toContainText(
    'Enter a name to replace the example. The example is not orderable.',
  )
  await button(dialog, 'Redo').click()
  await expect(guidedName(dialog)).toHaveValue('ALP')

  await button(dialog, 'Exit shopper flow').click()
  await expect(guidedRoot(dialog)).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(exampleCard(dialog)).toHaveCount(0)
  await expect(label(dialog, 'Wording')).toHaveValue('ALPINE')
  await expect(label(dialog, 'Font')).toHaveValue('Inter')
  await expect(label(dialog, 'Finish')).toHaveValue('')
  await expect(layerButton(dialog, 'caption')).toHaveAttribute('aria-label', 'ALPINE')
  await expect(button(dialog, 'Undo')).toBeDisabled()
  await expect(button(dialog, 'Redo')).toBeDisabled()
  expectSamePaths(await fullPaths(dialog), previewInitial, 'old preview is untouched')

  await button(dialog, 'Exit shopper preview').click()
  await expect(shopperDialog(page)).toHaveCount(0)
  expect(await downloadMerchantDraft(page)).toEqual(beforeDraft)

  await openShopperPreview(page)
  const reopened = shopperDialog(page)
  await enterGuidedFlow(reopened)
  await expect(guidedName(reopened)).toHaveValue('')
  await expect(guidedName(reopened)).toHaveAttribute('aria-invalid', 'true')
  await expect(guidedFont(reopened)).toHaveValue('Inter')
  await expect(guidedFinish(reopened)).toHaveValue('')
  await expect(button(reopened, 'Undo')).toBeDisabled()
  await expect(button(reopened, 'Redo')).toBeDisabled()
  await expect(exampleCard(reopened)).toContainText('ALPINE')
  expectSamePaths(await fullPaths(reopened), previewInitial, 'fresh flow starts from example')
})

test('delayed offered bundled font shows loading and keeps earlier typography until available', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openGuidedFlow(page, editorUrl, draft, DESKTOP)
  const baseline = await fullPaths(dialog)
  await expect(guidedFont(dialog)).toHaveValue('Inter')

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
    expectSamePaths(await fullPaths(dialog), baseline, 'typography while font loads')
  } finally {
    release()
  }
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await waitForShopperFonts(dialog)
  await expect(dialog.getByText(/Loading bundled lettering fonts/)).toHaveCount(0)
  await expect(guidedFont(dialog)).toBeEnabled()
  const loaded = await fullPaths(dialog)
  expect(loaded.map((path) => path.d)).not.toEqual(baseline.map((path) => path.d))

  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
})

test('locked wording-only target guides only to actions available in the shopper flow', async ({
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
        { ...captionRules(11, ['Inter']), required: true },
      ),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openGuidedFlow(page, editorUrl, draft, DESKTOP)
  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPINE CLUB')
  await expect(label(dialog, 'Text size')).toHaveCount(0)
  await expect(button(dialog, 'Reset placement')).toHaveCount(0)
  await expect(feedbackAlert(dialog)).toContainText('Part of the name crosses the engraving area.')
  const guidance = dialog.locator('.guided-affected, .guided-advice')
  await expect(guidance).toBeVisible()
  await expect(guidance).toContainText('Try a shorter name')
  await expect(guidance, 'guidance must not suggest controls absent from the flow').not.toContainText(
    /text size/i,
  )
})
