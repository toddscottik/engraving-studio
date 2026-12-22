import { readFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import { test } from './fixtures'
import {
  artworkPathData,
  button,
  calibratedSurface,
  captionLayer,
  captionRules,
  downloadMerchantDraft,
  dragArtwork,
  dragLocator,
  editorHistoryButton,
  expectCaptionRendered,
  focusShopperEdge,
  gotoEditor,
  handleGroup,
  label,
  layerButton,
  merchantDraft,
  numericValue,
  openMerchantDraft,
  openShopperPreview,
  permissions,
  shopperCanvas,
  shopperDialog,
  shopperFocus,
  starting,
  waitForShopperFonts,
} from './shopper-helpers'

const geometryControlNames = [
  'X position',
  'Y position',
  'Rotation',
  'Text size',
  'Scale',
  'Text path',
  'Curve radius',
] as const

test('a rotation-only shopper edit cannot leak into a wording-only preview, draft or history', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    surface: calibratedSurface('chainring.png'),
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE CLUB' }),
        permissions({ rotate: true }),
        captionRules(32, ['Inter', 'Oswald']),
      ),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  await openMerchantDraft(page, draft)

  // Leave both Undo and Redo meaningful in the personal editor before previewing.
  await page.getByText('Artwork', { exact: true }).click()
  const textSize = label(page, 'Text size')
  await expect(textSize).toHaveValue('10 mm')
  await textSize.fill('11')
  await textSize.blur()
  await expect(textSize).toHaveValue('11 mm')
  await textSize.fill('12')
  await textSize.blur()
  await expect(textSize).toHaveValue('12 mm')
  await editorHistoryButton(page, 'Undo').click()
  await expect(textSize).toHaveValue('11 mm')
  await expect(editorHistoryButton(page, 'Undo')).toBeEnabled()
  await expect(editorHistoryButton(page, 'Redo')).toBeEnabled()

  await page.getByText('Merchant', { exact: true }).click()
  const beforeRotationPreview = await downloadMerchantDraft(page)
  expect(beforeRotationPreview.startingLayers[0].layer).toMatchObject({
    id: 'caption',
    type: 'text',
    text: 'ALPINE CLUB',
    x: 0,
    y: -85,
    rotation: 0,
    size: 11,
  })
  expect(beforeRotationPreview.startingLayers[0].permissions).toEqual({
    move: false,
    rotate: true,
    resize: false,
    bend: false,
  })
  expect(beforeRotationPreview.sector).toEqual({ inner: 70, outer: 100, angle: 0, sweep: 120 })

  const rotationDialog = await openShopperPreview(page)
  await expectCaptionRendered(rotationDialog, 'caption')
  const rotationCanvas = shopperCanvas(rotationDialog)
  await expect(rotationCanvas.locator('image')).toHaveAttribute('href', draft.surface.photo?.src ?? '')
  const area = rotationDialog.locator('[data-shopper-area]')
  const field = rotationDialog.locator('[data-shopper-field]')
  await expect(area).toBeVisible()
  expect(await area.getAttribute('d')).toMatch(/^M/)
  await expect(field).toHaveAttribute('x', '-100')
  await expect(field).toHaveAttribute('y', '-100')
  await expect(field).toHaveAttribute('width', '200')
  await expect(field).toHaveAttribute('height', '200')
  const sectorBeforeRotation = await area.getAttribute('d')
  const fieldBeforeRotation = await field.evaluate((element) => element.outerHTML)

  const rotation = label(rotationDialog, 'Rotation')
  await expect(rotation).toBeVisible()
  expect(await numericValue(rotation)).toBe(0)
  for (const name of ['X position', 'Y position', 'Text size', 'Scale', 'Text path', 'Curve radius']) {
    await expect(label(rotationDialog, name)).toHaveCount(0)
  }
  await expect(rotationDialog.locator('[data-handle="rotate"]')).toHaveCount(1)
  await expect(rotationDialog.locator('[data-handle="resize"]')).toHaveCount(0)
  await expect(rotationDialog.locator('[data-handle="bend"]')).toHaveCount(0)
  await expect(rotationDialog.locator('[data-movable]')).toHaveCount(0)
  const initialPaths = await artworkPathData(rotationDialog, 'caption')
  const handleTransformZero = 'translate(0 -85) rotate(0)'
  await expect(handleGroup(rotationDialog, 'caption')).toHaveAttribute('transform', handleTransformZero)

  // Rotate the caption with the pointer; only rotation is committed.
  await dragLocator(page, rotationDialog.locator('[data-handle="rotate"]'), 34, 0, 8)
  await expect.poll(async () => Math.abs(await numericValue(rotation))).toBeGreaterThan(0)
  const rotatedPaths = await artworkPathData(rotationDialog, 'caption')
  expect(rotatedPaths).not.toEqual(initialPaths)
  const rotatedTransform = await handleGroup(rotationDialog, 'caption').getAttribute('transform')
  expect(rotatedTransform).not.toBe(handleTransformZero)
  expect(rotatedTransform).toMatch(/rotate\(-?\d/)
  await expect(area).toHaveAttribute('d', sectorBeforeRotation ?? '')
  expect(await field.evaluate((element) => element.outerHTML)).toBe(fieldBeforeRotation)

  await button(rotationDialog, 'Exit shopper preview').click()
  await expect(shopperDialog(page)).toHaveCount(0)
  await expect(page.locator('.app-shell')).not.toHaveAttribute('inert', '')
  const card = page.locator('[data-config-layer="caption"]')
  await expect(card.getByRole('checkbox', { name: 'Rotate', exact: true })).toBeChecked()
  await expect(editorHistoryButton(page, 'Undo')).toBeEnabled()
  await expect(editorHistoryButton(page, 'Redo')).toBeEnabled()
  expect(await downloadMerchantDraft(page)).toEqual(beforeRotationPreview)

  // Keep the same caption in the same draft, now wording-only.
  await card.getByRole('checkbox', { name: 'Rotate', exact: true }).uncheck()
  await expect(card.getByRole('checkbox', { name: 'Rotate', exact: true })).not.toBeChecked()
  const beforeWordingPreview = await downloadMerchantDraft(page)
  expect(beforeWordingPreview.startingLayers[0].permissions).toEqual({
    move: false,
    rotate: false,
    resize: false,
    bend: false,
  })

  const wordingDialog = await openShopperPreview(page)
  await expectCaptionRendered(wordingDialog, 'caption')
  await expect(layerButton(wordingDialog, 'caption')).toHaveAttribute('aria-pressed', 'true')
  await expect(
    wordingDialog.getByText('This merchant only allows wording and font changes for this layer.', {
      exact: true,
    }),
  ).toBeVisible()
  for (const name of geometryControlNames) {
    await expect(label(wordingDialog, name)).toHaveCount(0)
  }
  await expect(wordingDialog.locator('[data-handle]')).toHaveCount(0)
  await expect(wordingDialog.locator('[data-movable]')).toHaveCount(0)

  const freshPaths = await artworkPathData(wordingDialog, 'caption')
  expect(freshPaths).toEqual(initialPaths)
  await expect(handleGroup(wordingDialog, 'caption')).toHaveAttribute('transform', handleTransformZero)
  await expect(wordingDialog.locator('[data-shopper-area]')).toHaveAttribute('d', sectorBeforeRotation ?? '')
  const wordingCanvas = shopperCanvas(wordingDialog)

  // A real pointer drag, arrow-key nudges and shortcuts must not move the caption,
  // alter the template or recover the discarded rotation.
  await dragArtwork(page, wordingDialog, 'caption', 48, 28)
  await expect(handleGroup(wordingDialog, 'caption')).toHaveAttribute('transform', handleTransformZero)
  expect(await artworkPathData(wordingDialog, 'caption')).toEqual(freshPaths)
  await wordingCanvas.focus()
  for (const key of ['ArrowRight', 'ArrowDown', 'Shift+ArrowLeft', 'Shift+ArrowUp']) {
    await page.keyboard.press(key)
  }
  await expect(handleGroup(wordingDialog, 'caption')).toHaveAttribute('transform', handleTransformZero)
  expect(await artworkPathData(wordingDialog, 'caption')).toEqual(freshPaths)
  const undo = button(wordingDialog, 'Undo')
  const redo = button(wordingDialog, 'Redo')
  await expect(undo).toBeDisabled()
  await expect(redo).toBeDisabled()
  for (const shortcut of ['Control+z', 'Control+Shift+z', 'Control+y']) {
    await page.keyboard.press(shortcut)
  }
  await expect(handleGroup(wordingDialog, 'caption')).toHaveAttribute('transform', handleTransformZero)
  expect(await artworkPathData(wordingDialog, 'caption')).toEqual(freshPaths)
  await expect(undo).toBeDisabled()
  await expect(redo).toBeDisabled()

  // Wording changes are visibly rendered, while rotation stays at zero through undo/redo.
  const wording = label(wordingDialog, 'Wording')
  await expect(wording).toHaveValue('ALPINE CLUB')
  await wording.fill('RIDGE CLUB')
  await expect(wording).toHaveValue('RIDGE CLUB')
  const changedPaths = await artworkPathData(wordingDialog, 'caption')
  expect(changedPaths).not.toEqual(freshPaths)
  await expect(layerButton(wordingDialog, 'caption')).toHaveAttribute('aria-label', 'RIDGE CLUB')
  await expect(wordingDialog.getByRole('heading', { name: 'RIDGE CLUB', exact: true })).toBeVisible()
  await expect(wordingDialog.getByText('RIDGE CLUB selected', { exact: true })).toBeVisible()
  await expect(handleGroup(wordingDialog, 'caption')).toHaveAttribute('transform', handleTransformZero)
  await expect(undo).toBeEnabled()
  await undo.click()
  await expect(wording).toHaveValue('ALPINE CLUB')
  expect(await artworkPathData(wordingDialog, 'caption')).toEqual(freshPaths)
  await expect(handleGroup(wordingDialog, 'caption')).toHaveAttribute('transform', handleTransformZero)
  await expect(redo).toBeEnabled()
  await redo.click()
  await expect(wording).toHaveValue('RIDGE CLUB')
  expect(await artworkPathData(wordingDialog, 'caption')).toEqual(changedPaths)
  await expect(handleGroup(wordingDialog, 'caption')).toHaveAttribute('transform', handleTransformZero)
  await page.keyboard.press('Control+z')
  await expect(wording).toHaveValue('ALPINE CLUB')
  await expect(handleGroup(wordingDialog, 'caption')).toHaveAttribute('transform', handleTransformZero)
  await page.keyboard.press('Control+y')
  await expect(wording).toHaveValue('RIDGE CLUB')
  await expect(handleGroup(wordingDialog, 'caption')).toHaveAttribute('transform', handleTransformZero)
  await expect(wordingDialog.locator('[data-shopper-area]')).toHaveAttribute('d', sectorBeforeRotation ?? '')
  await expect(wordingDialog.locator('[data-shopper-field]')).toHaveAttribute('width', '200')

  await page.keyboard.press('Escape')
  await expect(shopperDialog(page)).toHaveCount(0)
  await expect(page.locator('.app-shell')).not.toHaveAttribute('inert', '')

  const afterWordingPreview = await downloadMerchantDraft(page)
  expect(afterWordingPreview).toEqual(beforeWordingPreview)
  expect(afterWordingPreview.startingLayers[0].layer).toMatchObject({
    text: 'ALPINE CLUB',
    x: 0,
    y: -85,
    rotation: 0,
    size: 11,
  })
  await expect(editorHistoryButton(page, 'Undo')).toBeEnabled()
  await expect(editorHistoryButton(page, 'Redo')).toBeEnabled()
  await page.getByText('Artwork', { exact: true }).click()
  const restoredSize = label(page, 'Text size')
  await expect(restoredSize).toHaveValue('11 mm')
  await editorHistoryButton(page, 'Undo').click()
  await expect(restoredSize).toHaveValue('10 mm')
  await editorHistoryButton(page, 'Redo').click()
  await expect(restoredSize).toHaveValue('11 mm')
})

test('only offered fonts and finishes are selectable, visible and undoable inside preview', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE' }),
        permissions(),
        captionRules(16, ['Inter', 'Oswald']),
      ),
    ],
    finishes: [
      { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
      { id: 'black', name: 'Black oxide', color: '#111111' },
    ],
  })
  await openMerchantDraft(page, draft)
  await label(page, 'Draft selected finish').selectOption('satin')
  const beforePreview = await downloadMerchantDraft(page)

  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  const finish = label(dialog, 'Finish')
  const font = label(dialog, 'Font')
  const swatch = dialog.locator('.shopper-swatch')
  await expect(finish).toHaveValue('satin')
  expect(await finish.locator('option').allTextContents()).toEqual(['Satin silver', 'Black oxide'])
  await expect(swatch).toHaveAttribute('aria-label', 'Satin silver color')
  await expect
    .poll(async () => swatch.evaluate((element) => getComputedStyle(element).backgroundColor))
    .toBe('rgb(169, 180, 192)')
  await expect(font).toHaveValue('Inter')
  expect(await font.locator('option').allTextContents()).toEqual(['Inter', 'Oswald'])

  const interPaths = await artworkPathData(dialog, 'caption')
  await font.selectOption('Oswald')
  await expect(font).toHaveValue('Oswald')
  await waitForShopperFonts(dialog)
  const oswaldPaths = await artworkPathData(dialog, 'caption')
  expect(oswaldPaths).not.toEqual(interPaths)

  await finish.selectOption('black')
  await expect(finish).toHaveValue('black')
  await expect(swatch).toHaveAttribute('aria-label', 'Black oxide color')
  await expect
    .poll(async () => swatch.evaluate((element) => getComputedStyle(element).backgroundColor))
    .toBe('rgb(17, 17, 17)')
  expect(await artworkPathData(dialog, 'caption')).toEqual(oswaldPaths)

  const undo = button(dialog, 'Undo')
  const redo = button(dialog, 'Redo')
  await undo.click()
  await expect(finish).toHaveValue('satin')
  await expect(font).toHaveValue('Oswald')
  expect(await artworkPathData(dialog, 'caption')).toEqual(oswaldPaths)
  await undo.click()
  await expect(font).toHaveValue('Inter')
  await expect(finish).toHaveValue('satin')
  expect(await artworkPathData(dialog, 'caption')).toEqual(interPaths)
  await redo.click()
  await redo.click()
  await expect(font).toHaveValue('Oswald')
  await expect(finish).toHaveValue('black')
  expect(await artworkPathData(dialog, 'caption')).toEqual(oswaldPaths)

  await button(dialog, 'Exit shopper preview').click()
  await expect(shopperDialog(page)).toHaveCount(0)
  await expect(label(page, 'Draft selected finish')).toHaveValue('satin')
  expect(await downloadMerchantDraft(page)).toEqual(beforePreview)
})

test('custom-font wording is gated until an offered bundled font is chosen', async ({ page, editorUrl }) => {
  await gotoEditor(page, editorUrl)
  const customFont = {
    id: 'a'.repeat(64),
    name: 'Local lettering',
    glyphs: Array.from('ABC', () => ({
      data: 'M-250 -350H250V350H-250Z',
      advance: 600,
      kerning: 0,
      missing: false,
    })),
  }
  const draft = merchantDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ABC', font: customFont }),
        permissions(),
        captionRules(8, ['Inter', 'Oswald']),
      ),
    ],
  })
  await openMerchantDraft(page, draft)
  const beforePreview = await downloadMerchantDraft(page)

  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  const wording = label(dialog, 'Wording')
  const font = label(dialog, 'Font')
  const help = dialog.locator('#shopper-wording-help')
  await expect(wording).toBeDisabled()
  await expect(help).toHaveText('Choose an allowed bundled font before changing the wording.')
  await expect(font).toHaveValue('')
  expect(await font.locator('option').allTextContents()).toEqual([
    'Local lettering — choose a bundled font',
    'Inter',
    'Oswald',
  ])
  await expect(font.locator('option').first()).toHaveAttribute('disabled', '')
  const customPaths = await artworkPathData(dialog, 'caption')

  await font.selectOption('Oswald')
  await expect(font).toHaveValue('Oswald')
  await waitForShopperFonts(dialog)
  await expect(wording).toBeEnabled()
  await expect(help).toHaveText('3 of 8 characters.')
  const oswaldPaths = await artworkPathData(dialog, 'caption')
  expect(oswaldPaths).not.toEqual(customPaths)

  await wording.fill('RIDGE')
  await expect(wording).toHaveValue('RIDGE')
  await expect(help).toHaveText('5 of 8 characters.')
  await expect(layerButton(dialog, 'caption')).toHaveAttribute('aria-label', 'RIDGE')
  const ridgePaths = await artworkPathData(dialog, 'caption')
  expect(ridgePaths).not.toEqual(oswaldPaths)
  expect(ridgePaths).not.toEqual(customPaths)

  const undo = button(dialog, 'Undo')
  const redo = button(dialog, 'Redo')
  await undo.click()
  await expect(wording).toHaveValue('ABC')
  await expect(font).toHaveValue('Oswald')
  await expect(help).toHaveText('3 of 8 characters.')
  expect(await artworkPathData(dialog, 'caption')).toEqual(oswaldPaths)
  await undo.click()
  await expect(font).toHaveValue('')
  await expect(wording).toBeDisabled()
  await expect(help).toHaveText('Choose an allowed bundled font before changing the wording.')
  expect(await artworkPathData(dialog, 'caption')).toEqual(customPaths)
  await redo.click()
  await expect(font).toHaveValue('Oswald')
  await expect(wording).toBeEnabled()
  await expect(wording).toHaveValue('ABC')
  await redo.click()
  await expect(wording).toHaveValue('RIDGE')
  expect(await artworkPathData(dialog, 'caption')).toEqual(ridgePaths)

  await button(dialog, 'Exit shopper preview').click()
  await expect(shopperDialog(page)).toHaveCount(0)
  expect(await downloadMerchantDraft(page)).toEqual(beforePreview)
})

test('focus enters the shopper dialog and Escape restores the editor', async ({ page, editorUrl }) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(captionLayer('caption', { text: 'FOCUS' }), permissions({ move: true }), captionRules()),
    ],
  })
  await openMerchantDraft(page, draft)
  const overflowBefore = await page.evaluate(() => document.body.style.overflow)
  const dialog = await openShopperPreview(page)
  await expect(dialog).toBeFocused()
  const shell = page.locator('.app-shell')
  await expect(shell).toHaveAttribute('inert', '')
  await expect(shell).toHaveAttribute('aria-hidden', 'true')
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden')

  const initial = await shopperFocus(page)
  expect(initial.count).toBeGreaterThan(1)
  expect(initial.dialogFocused).toBe(true)
  await page.keyboard.press('Tab')
  const firstTab = await shopperFocus(page)
  expect(firstTab.index).toBe(0)
  expect(firstTab.inside).toBe(true)

  await page.keyboard.press('Escape')
  await expect(shopperDialog(page)).toHaveCount(0)
  expect(await shell.getAttribute('inert')).toBeNull()
  expect(await shell.getAttribute('aria-hidden')).toBeNull()
  expect(await page.evaluate(() => document.body.style.overflow)).toBe(overflowBefore)
  await expect(button(page, 'Preview as shopper')).toBeFocused()
})

test('Tab and Shift+Tab cycle through visible shopper controls without leaving the dialog', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(captionLayer('caption', { text: 'FOCUS' }), permissions({ move: true }), captionRules()),
    ],
  })
  await openMerchantDraft(page, draft)
  const dialog = await openShopperPreview(page)
  await expect(dialog).toBeFocused()

  await focusShopperEdge(page, 'last')
  await page.keyboard.press('Tab')
  const wrappedForward = await shopperFocus(page)
  expect(wrappedForward.index).toBe(0)
  expect(wrappedForward.inside).toBe(true)
  await focusShopperEdge(page, 'first')
  await page.keyboard.press('Shift+Tab')
  const wrappedBackward = await shopperFocus(page)
  expect(wrappedBackward.index).toBe(wrappedBackward.count - 1)
  expect(wrappedBackward.inside).toBe(true)
  for (let step = 0; step < 12; step++) {
    await page.keyboard.press('Tab')
    const state = await shopperFocus(page)
    expect(state.inside).toBe(true)
    expect(state.index).toBeGreaterThanOrEqual(0)
    expect(state.dialogFocused).toBe(false)
  }
})

test('narrow-screen shopper preview keeps exit reachable and restores the editor', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(captionLayer('caption', { text: 'ALPINE CLUB' }), permissions({ move: true }), captionRules()),
    ],
  })
  await openMerchantDraft(page, draft)
  await page.setViewportSize({ width: 390, height: 844 })
  const inspector = button(page, 'Inspector')
  await expect(inspector).toBeVisible()
  await inspector.click()
  await expect(button(page, 'Preview as shopper')).toBeVisible()

  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  const box = await dialog.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(-0.5)
  expect(box!.width).toBeLessThanOrEqual(390.5)
  expect(box!.height).toBeLessThanOrEqual(844.5)
  const exit = button(dialog, 'Exit shopper preview')
  await expect(exit).toBeVisible()
  const exitBox = await exit.boundingBox()
  expect(exitBox).not.toBeNull()
  expect(exitBox!.x).toBeGreaterThanOrEqual(0)
  expect(exitBox!.x + exitBox!.width).toBeLessThanOrEqual(390.5)
  expect(exitBox!.y).toBeGreaterThanOrEqual(0)
  expect(exitBox!.y + exitBox!.height).toBeLessThanOrEqual(844.5)
  await expect(shopperCanvas(dialog)).toBeVisible()
  await expect(label(dialog, 'Wording')).toBeVisible()

  await exit.click()
  await expect(shopperDialog(page)).toHaveCount(0)
  expect(await page.locator('.app-shell').getAttribute('inert')).toBeNull()
  await expect(button(page, 'Preview as shopper')).toBeVisible()
})

test('exiting leaves personal editing, project saving and SVG export usable offline', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const requests: string[] = []
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url())
  })
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'LOCAL' }),
        permissions({ move: true }),
        captionRules(24, ['Inter']),
      ),
    ],
    finishes: [{ id: 'satin', name: 'Satin silver', color: '#A9B4C0' }],
  })
  await openMerchantDraft(page, draft)
  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  await label(dialog, 'Wording').fill('PREVIEW ONLY')
  await button(dialog, 'Exit shopper preview').click()
  await expect(shopperDialog(page)).toHaveCount(0)

  await page.getByText('Artwork', { exact: true }).click()
  const caption = label(page, 'Caption')
  await expect(caption).toHaveValue('LOCAL')
  await caption.fill('OFFLINE')
  await caption.blur()
  await expect(caption).toHaveValue('OFFLINE')
  await expect(button(page, 'Export SVG')).toBeEnabled()
  await editorHistoryButton(page, 'Undo').click()
  await expect(caption).toHaveValue('LOCAL')
  await expect(editorHistoryButton(page, 'Redo')).toBeEnabled()
  await editorHistoryButton(page, 'Redo').click()
  await expect(caption).toHaveValue('OFFLINE')

  const saving = page.waitForEvent('download')
  await button(page, 'Project').click()
  await page.getByRole('menuitem', { name: 'Save project', exact: true }).click()
  const projectPath = await (await saving).path()
  if (!projectPath) throw new Error('Project download has no local path')
  const project = JSON.parse(await readFile(projectPath, 'utf8')) as {
    version: number
    units: string
    design: { layers: { type: string; text?: string }[] }
  }
  expect(project.version).toBe(3)
  expect(project.units).toBe('mm')
  expect(project.design.layers.some((layer) => layer.type === 'text' && layer.text === 'OFFLINE')).toBe(true)

  const exporting = page.waitForEvent('download')
  await button(page, 'Export SVG').click()
  const svgPath = await (await exporting).path()
  if (!svgPath) throw new Error('SVG download has no local path')
  expect(await readFile(svgPath, 'utf8')).toContain('<path')

  const external = requests.filter((raw) => {
    const url = new URL(raw)
    return !['127.0.0.1', 'localhost'].includes(url.hostname)
  })
  expect(external).toEqual([])
})
