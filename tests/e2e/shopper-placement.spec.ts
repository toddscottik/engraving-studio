import { expect } from '@playwright/test'
import { test } from './fixtures'
import {
  button,
  captionLayer,
  captionRules,
  dragArtwork,
  handleGroup,
  label,
  permissions,
  shopperCanvas,
  starting,
  svgLayer,
  waitForShopperFonts,
} from './shopper-helpers'
import {
  DESKTOP,
  chainringDraft,
  chooseFinish,
  expectReady,
  expectSamePaths,
  fillName,
  fullPaths,
  guidedFinish,
  guidedFont,
  guidedName,
  guidedRoot,
  openGuidedFlow,
} from './shopper-guided-helpers'

test('move-enabled target resets to its original millimetres, retains name font finish and single-step history', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draft = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', {
          text: 'ALPINE',
          x: 2,
          y: -84,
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
  const dialog = await openGuidedFlow(page, editorUrl, draft, DESKTOP)
  const handle = handleGroup(dialog, 'caption')
  const reset = button(dialog, 'Reset placement')
  await expect(handle).toHaveAttribute('transform', 'translate(2 -84) rotate(0)')
  await expect(reset).toBeVisible()

  await chooseFinish(dialog, 'satin')
  await guidedFont(dialog).selectOption('Oswald')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await waitForShopperFonts(dialog)
  await fillName(dialog, 'ALPINE')
  await expectReady(dialog)
  const atRest = await fullPaths(dialog)

  const canvas = shopperCanvas(dialog)
  await canvas.focus()
  await page.keyboard.press('ArrowRight')
  await expect(handle).toHaveAttribute('transform', 'translate(3 -84) rotate(0)')
  await page.keyboard.press('ArrowDown')
  await expect(handle).toHaveAttribute('transform', 'translate(3 -83) rotate(0)')
  const moved = await fullPaths(dialog)
  expect(moved.map((path) => path.d)).not.toEqual(atRest.map((path) => path.d))

  await reset.click()
  await expect(handle).toHaveAttribute('transform', 'translate(2 -84) rotate(0)')
  expectSamePaths(await fullPaths(dialog), atRest, 'reset restores initial placement')
  await expect(guidedName(dialog)).toHaveValue('ALPINE')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await expect(guidedFinish(dialog)).toHaveValue('satin')
  await expect(dialog.locator('.shopper-swatch')).toHaveAttribute('aria-label', 'Satin silver color')
  await expectReady(dialog)
  await expect(button(dialog, 'Undo')).toBeEnabled()
  await expect(button(dialog, 'Redo')).toBeDisabled()

  await button(dialog, 'Undo').click()
  await expect(handle).toHaveAttribute('transform', 'translate(3 -83) rotate(0)')
  expectSamePaths(await fullPaths(dialog), moved, 'single undo restores moved placement')
  await expect(guidedName(dialog)).toHaveValue('ALPINE')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await expect(guidedFinish(dialog)).toHaveValue('satin')
  await expect(button(dialog, 'Redo')).toBeEnabled()

  await button(dialog, 'Redo').click()
  await expect(handle).toHaveAttribute('transform', 'translate(2 -84) rotate(0)')
  expectSamePaths(await fullPaths(dialog), atRest, 'single redo restores reset placement')
  await expect(guidedName(dialog)).toHaveValue('ALPINE')
  await expect(guidedFont(dialog)).toHaveValue('Oswald')
  await expect(guidedFinish(dialog)).toHaveValue('satin')
  await expectReady(dialog)
  await expect(button(dialog, 'Undo')).toBeEnabled()
  await expect(button(dialog, 'Redo')).toBeDisabled()
})

test('locked wording-only target exposes no reset or geometry controls and can only edit wording, font and finish', async ({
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
        permissions(),
        { ...captionRules(6, ['Inter', 'Oswald']), required: true },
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
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  const dialog = await openGuidedFlow(page, editorUrl, draft, DESKTOP)
  const root = guidedRoot(dialog)
  const handle = handleGroup(dialog, 'caption')
  await expect(button(dialog, 'Reset placement')).toHaveCount(0)
  await expect(handle).toHaveAttribute('transform', 'translate(0 -85) rotate(0)')
  await expect(dialog.locator('[data-handle]')).toHaveCount(0)
  await expect(dialog.locator('[data-movable]')).toHaveCount(0)
  await expect(dialog.locator('input[type="file"]')).toHaveCount(0)
  for (const name of [
    'X position',
    'Y position',
    'Rotation',
    'Text size',
    'Scale',
    'Text path',
    'Curve radius',
  ]) {
    await expect(label(dialog, name)).toHaveCount(0)
  }
  for (const name of [
    'Add text',
    'Draw on item',
    'Signature pad',
    'Upload SVG',
    'Export SVG',
    'Placement PDF',
    'Save merchant draft',
    'Save merchant variant',
    'Template',
    'Artwork',
    'Merchant',
    'Project',
    'Preview',
  ]) {
    await expect(button(dialog, name)).toHaveCount(0)
  }
  await expect(guidedName(dialog)).toBeEnabled()
  await expect(guidedFont(dialog)).toBeVisible()
  await expect(guidedFinish(dialog)).toBeVisible()
  await expect(root).toHaveAttribute('data-shopper-valid', 'false')

  const captionBefore = await fullPaths(dialog)
  const fixedBefore = await fullPaths(dialog, 'fixed-mark')
  await dragArtwork(page, dialog, 'caption', 36, 22)
  expectSamePaths(await fullPaths(dialog), captionBefore, 'locked caption drag')
  await expect(handle).toHaveAttribute('transform', 'translate(0 -85) rotate(0)')

  const canvas = shopperCanvas(dialog)
  await canvas.focus()
  for (const key of ['ArrowRight', 'ArrowDown', 'Shift+ArrowLeft', 'Shift+ArrowUp']) {
    await page.keyboard.press(key)
  }
  expectSamePaths(await fullPaths(dialog), captionBefore, 'locked caption keyboard')
  await expect(handle).toHaveAttribute('transform', 'translate(0 -85) rotate(0)')

  await chooseFinish(dialog, 'satin')
  await fillName(dialog, 'ALPIN')
  await expectReady(dialog)
  await expect(root).toHaveAttribute('data-shopper-valid', 'true')
  const captionAfter = await fullPaths(dialog)
  expect(captionAfter.map((path) => path.d)).not.toEqual(captionBefore.map((path) => path.d))
  expectSamePaths(await fullPaths(dialog, 'fixed-mark'), fixedBefore, 'fixed art stays unchanged')
  await expect(handle).toHaveAttribute('transform', 'translate(0 -85) rotate(0)')
  await expect(button(dialog, 'Reset placement')).toHaveCount(0)
})
