import { expect } from '@playwright/test'
import { test } from './fixtures'
import {
  artworkGroup,
  artworkPathData,
  button,
  captionLayer,
  captionRules,
  calibratedSurface,
  dragArtwork,
  dragLocator,
  expectCaptionRendered,
  fixedArtworkGroup,
  fixedRow,
  gotoEditor,
  handleGroup,
  label,
  layerButton,
  merchantDraft,
  numericValue,
  openMerchantDraft,
  openShopperPreview,
  pathData,
  permissions,
  shopperCanvas,
  starting,
  svgLayer,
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

test('move-only caption moves by pointer, keyboard and fields without other geometry controls', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(captionLayer('caption', { text: 'MOVE' }), permissions({ move: true }), captionRules()),
    ],
  })
  await openMerchantDraft(page, draft)
  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  const x = label(dialog, 'X position')
  const y = label(dialog, 'Y position')
  await expect(x).toHaveValue('0 mm')
  await expect(y).toHaveValue('-85 mm')
  for (const name of ['Rotation', 'Text size', 'Scale', 'Text path', 'Curve radius']) {
    await expect(label(dialog, name)).toHaveCount(0)
  }
  await expect(dialog.locator('[data-handle]')).toHaveCount(0)
  await expect(artworkGroup(dialog, 'caption')).toHaveAttribute('data-movable', 'true')
  const initialPaths = await artworkPathData(dialog, 'caption')

  await dragArtwork(page, dialog, 'caption', 40, 24)
  await expect.poll(async () => numericValue(x)).toBeGreaterThan(0)
  await expect.poll(async () => numericValue(y)).toBeGreaterThan(-85)
  const draggedX = await numericValue(x)
  const draggedPaths = await artworkPathData(dialog, 'caption')
  expect(draggedPaths).not.toEqual(initialPaths)

  const canvas = shopperCanvas(dialog)
  await canvas.focus()
  await page.keyboard.press('ArrowLeft')
  await expect.poll(async () => numericValue(x)).toBeCloseTo(draggedX - 1, 1)
  const beforeShiftY = await numericValue(y)
  await page.keyboard.press('Shift+ArrowDown')
  await expect.poll(async () => numericValue(y)).toBeCloseTo(beforeShiftY + 5, 1)

  await x.fill('12')
  await x.blur()
  await expect(x).toHaveValue('12 mm')
  await y.fill('-80')
  await y.blur()
  await expect(y).toHaveValue('-80 mm')
  expect(await artworkPathData(dialog, 'caption')).not.toEqual(initialPaths)
  await expect(button(dialog, 'Undo')).toBeEnabled()
})

test('rotate-only caption exposes rotation and fixes the sector while denying movement', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(captionLayer('caption', { text: 'ROTATE' }), permissions({ rotate: true }), captionRules()),
    ],
  })
  await openMerchantDraft(page, draft)
  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  const rotation = label(dialog, 'Rotation')
  await expect(rotation).toBeVisible()
  expect(await numericValue(rotation)).toBe(0)
  for (const name of ['X position', 'Y position', 'Text size', 'Scale', 'Text path', 'Curve radius']) {
    await expect(label(dialog, name)).toHaveCount(0)
  }
  await expect(dialog.locator('[data-handle="rotate"]')).toHaveCount(1)
  await expect(dialog.locator('[data-handle="resize"]')).toHaveCount(0)
  await expect(dialog.locator('[data-handle="bend"]')).toHaveCount(0)
  await expect(dialog.locator('[data-movable]')).toHaveCount(0)
  const area = dialog.locator('[data-shopper-area]')
  const sector = await area.getAttribute('d')
  const initialPaths = await artworkPathData(dialog, 'caption')

  await dragLocator(page, dialog.locator('[data-handle="rotate"]'), 34, 0, 8)
  await expect.poll(async () => Math.abs(await numericValue(rotation))).toBeGreaterThan(0)
  const rotatedPaths = await artworkPathData(dialog, 'caption')
  expect(rotatedPaths).not.toEqual(initialPaths)
  const rotatedTransform = await handleGroup(dialog, 'caption').getAttribute('transform')
  expect(rotatedTransform).not.toContain('rotate(0)')
  await expect(area).toHaveAttribute('d', sector ?? '')

  const canvas = shopperCanvas(dialog)
  await canvas.focus()
  for (const key of ['ArrowRight', 'ArrowDown', 'Shift+ArrowLeft']) await page.keyboard.press(key)
  expect(await artworkPathData(dialog, 'caption')).toEqual(rotatedPaths)
  expect(await handleGroup(dialog, 'caption').getAttribute('transform')).toBe(rotatedTransform)
  await expect(area).toHaveAttribute('d', sector ?? '')
})

test('resize-only caption changes text size without exposing move, rotate or bend', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(captionLayer('caption', { text: 'SIZE' }), permissions({ resize: true }), captionRules()),
    ],
  })
  await openMerchantDraft(page, draft)
  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  const size = label(dialog, 'Text size')
  await expect(size).toHaveValue('10 mm')
  for (const name of ['X position', 'Y position', 'Rotation', 'Scale', 'Text path', 'Curve radius']) {
    await expect(label(dialog, name)).toHaveCount(0)
  }
  await expect(dialog.locator('[data-handle]')).toHaveCount(0)
  await expect(dialog.locator('[data-movable]')).toHaveCount(0)
  const initialPaths = await artworkPathData(dialog, 'caption')
  const transform = 'translate(0 -85) rotate(0)'
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', transform)
  const area = dialog.locator('[data-shopper-area]')
  const sector = await area.getAttribute('d')

  await size.fill('16')
  await size.blur()
  await expect(size).toHaveValue('16 mm')
  const resizedPaths = await artworkPathData(dialog, 'caption')
  expect(resizedPaths).not.toEqual(initialPaths)
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', transform)
  await expect(area).toHaveAttribute('d', sector ?? '')

  const canvas = shopperCanvas(dialog)
  await canvas.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Shift+ArrowDown')
  expect(await artworkPathData(dialog, 'caption')).toEqual(resizedPaths)
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', transform)

  await button(dialog, 'Undo').click()
  await expect(size).toHaveValue('10 mm')
  expect(await artworkPathData(dialog, 'caption')).toEqual(initialPaths)
  await expect(button(dialog, 'Redo')).toBeEnabled()
})

test('bend-only caption exposes the text path and bend handle without movement or rotation', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(captionLayer('caption', { text: 'BEND' }), permissions({ bend: true }), captionRules()),
    ],
  })
  await openMerchantDraft(page, draft)
  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  await expect(label(dialog, 'Text path')).toBeVisible()
  await expect(label(dialog, 'Curve radius')).toHaveCount(0)
  for (const name of ['X position', 'Y position', 'Rotation', 'Text size', 'Scale']) {
    await expect(label(dialog, name)).toHaveCount(0)
  }
  await expect(dialog.locator('[data-handle="bend"]')).toHaveCount(1)
  await expect(dialog.locator('[data-handle="rotate"]')).toHaveCount(0)
  await expect(dialog.locator('[data-handle="resize"]')).toHaveCount(0)
  await expect(dialog.locator('[data-movable]')).toHaveCount(0)
  const transform = 'translate(0 -85) rotate(0)'
  const initialPaths = await artworkPathData(dialog, 'caption')
  const handle = dialog.locator('[data-handle="bend"]')

  await dragLocator(page, handle, 0, -30)
  await expect(label(dialog, 'Curve radius')).toBeVisible()
  const curvedPaths = await artworkPathData(dialog, 'caption')
  expect(curvedPaths).not.toEqual(initialPaths)
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', transform)

  await dialog.getByText('Arch down', { exact: true }).click()
  const radius = label(dialog, 'Curve radius')
  await radius.fill('55')
  await radius.blur()
  await expect(radius).toHaveValue('55 mm')
  const downPaths = await artworkPathData(dialog, 'caption')
  expect(downPaths).not.toEqual(curvedPaths)
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', transform)
  await expect(button(dialog, 'Undo')).toBeEnabled()
})

test('graphic layers show only rotate or resize controls and the matching pointer handles', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(
        svgLayer('mark', { name: 'Crest', x: 0, y: -85, paths: ['M-8 -3H8V3H-8Z'] }),
        permissions({ rotate: true, bend: true }),
      ),
      starting(
        svgLayer('badge', { name: 'Badge', x: 35, y: -78, paths: ['M-6 -3H6V3H-6Z'] }),
        permissions({ resize: true }),
      ),
    ],
  })
  await openMerchantDraft(page, draft)
  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'mark')
  await expect(layerButton(dialog, 'mark')).toHaveAttribute('aria-pressed', 'true')
  const rotation = label(dialog, 'Rotation')
  await expect(rotation).toBeVisible()
  expect(await numericValue(rotation)).toBe(0)
  for (const name of ['X position', 'Y position', 'Text size', 'Scale', 'Text path', 'Curve radius']) {
    await expect(label(dialog, name)).toHaveCount(0)
  }
  await expect(dialog.locator('[data-handle="rotate"]')).toHaveCount(1)
  await expect(dialog.locator('[data-handle="resize"]')).toHaveCount(0)
  await expect(dialog.locator('[data-handle="bend"]')).toHaveCount(0)
  await expect(dialog.locator('[data-movable]')).toHaveCount(0)
  const markPaths = await artworkPathData(dialog, 'mark')
  const badgePaths = await artworkPathData(dialog, 'badge')

  await dragLocator(page, dialog.locator('[data-handle="rotate"]'), 34, 0, 8)
  await expect.poll(async () => Math.abs(await numericValue(rotation))).toBeGreaterThan(0)
  const rotatedMarkPaths = await artworkPathData(dialog, 'mark')
  expect(rotatedMarkPaths).not.toEqual(markPaths)
  expect(await artworkPathData(dialog, 'badge')).toEqual(badgePaths)

  await layerButton(dialog, 'badge').click()
  await expect(layerButton(dialog, 'badge')).toHaveAttribute('aria-pressed', 'true')
  const scale = label(dialog, 'Scale')
  await expect(scale).toBeVisible()
  expect(await numericValue(scale)).toBe(100)
  for (const name of ['X position', 'Y position', 'Rotation', 'Text size', 'Text path', 'Curve radius']) {
    await expect(label(dialog, name)).toHaveCount(0)
  }
  await expect(dialog.locator('[data-handle="resize"]')).toHaveCount(4)
  await expect(dialog.locator('[data-handle="rotate"]')).toHaveCount(0)
  await expect(dialog.locator('[data-handle="bend"]')).toHaveCount(0)
  await expect(dialog.locator('[data-movable]')).toHaveCount(0)
  const badgeTransform = 'translate(35 -78) rotate(0)'
  await expect(handleGroup(dialog, 'badge')).toHaveAttribute('transform', badgeTransform)

  await dragLocator(page, dialog.locator('[data-handle="resize"][data-corner="3"]'), 30, 8)
  await expect.poll(async () => numericValue(scale)).toBeGreaterThan(100)
  const resizedBadgePaths = await artworkPathData(dialog, 'badge')
  expect(resizedBadgePaths).not.toEqual(badgePaths)
  await expect(handleGroup(dialog, 'badge')).toHaveAttribute('transform', badgeTransform)
  expect(await artworkPathData(dialog, 'mark')).toEqual(rotatedMarkPaths)
})

test('locked layers, photo, field, fixed art and unavailable tools stay locked with no new artwork', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    surface: calibratedSurface('blank.png'),
    sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
    markingField: { x: 12, y: -8, width: 160, height: 120, mode: 'fixed' },
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'LOCKED' }),
        permissions(),
        captionRules(12, ['Inter', 'Oswald']),
      ),
    ],
    fixedArt: [svgLayer('fixed-mark', { name: 'Crest', x: 0, y: -72, paths: ['M-10 -1H10V1H-10Z'] })],
  })
  await openMerchantDraft(page, draft)
  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  const canvas = shopperCanvas(dialog)

  const image = canvas.locator('image')
  await expect(image).toHaveAttribute('href', draft.surface.photo?.src ?? '')
  const area = dialog.locator('[data-shopper-area]')
  const field = dialog.locator('[data-shopper-field]')
  await expect(area).toBeVisible()
  const sector = await area.getAttribute('d')
  expect(sector).toMatch(/^M/)
  await expect(field).toHaveAttribute('x', '-68')
  await expect(field).toHaveAttribute('y', '-68')
  await expect(field).toHaveAttribute('width', '160')
  await expect(field).toHaveAttribute('height', '120')
  const fieldHtml = await field.evaluate((element) => element.outerHTML)

  const fixedSidebar = fixedRow(dialog, 'fixed-mark')
  await expect(fixedSidebar).toContainText('Crest')
  await expect(fixedSidebar).toContainText('Fixed')
  await expect(fixedSidebar.locator('button')).toHaveCount(0)
  await expect(dialog.locator('[data-shopper-select="fixed-mark"]')).toHaveCount(0)
  const fixedGroup = fixedArtworkGroup(dialog, 'fixed-mark')
  await expect(fixedGroup.locator('path').first()).toBeVisible()
  expect(await fixedGroup.getAttribute('data-shopper-layer')).toBeNull()
  expect(await fixedGroup.getAttribute('data-movable')).toBeNull()
  const fixedPaths = await pathData(fixedGroup)

  await expect(layerButton(dialog, 'caption')).toHaveAttribute('aria-pressed', 'true')
  await expect(label(dialog, 'Wording')).toBeVisible()
  await expect(label(dialog, 'Font')).toHaveValue('Inter')
  await expect(
    dialog.getByText('This merchant only allows wording and font changes for this layer.', {
      exact: true,
    }),
  ).toBeVisible()
  for (const name of geometryControlNames) {
    await expect(label(dialog, name)).toHaveCount(0)
  }
  for (const name of [
    'Inner radius',
    'Outer radius',
    'Sweep',
    'Reference photo',
    'Field width',
    'Field height',
  ]) {
    await expect(label(dialog, name)).toHaveCount(0)
  }
  await expect(dialog.locator('[data-handle]')).toHaveCount(0)
  await expect(dialog.locator('[data-movable]')).toHaveCount(0)
  const artworkLayerSelector = 'g[filter="url(#shopper-etched)"] [data-layer]'
  await expect(dialog.locator(artworkLayerSelector)).toHaveCount(2)
  await expect(dialog.locator('input[type="file"]')).toHaveCount(0)
  for (const name of [
    'Add text',
    'Draw on item',
    'Signature pad',
    'Upload SVG',
    'Export SVG',
    'Placement PDF',
    'Save merchant draft',
    'Save merchant variant',
    'Copy to variant',
    'Mark reviewed',
    'Open merchant file',
    'Start from this design',
    'Template',
    'Artwork',
    'Merchant',
    'Project',
    'Preview',
  ]) {
    await expect(button(dialog, name)).toHaveCount(0)
  }

  const captionPaths = await artworkPathData(dialog, 'caption')
  const transform = 'translate(0 -85) rotate(0)'
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', transform)

  await dragArtwork(page, dialog, 'caption', 45, 25)
  expect(await artworkPathData(dialog, 'caption')).toEqual(captionPaths)
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', transform)
  await canvas.focus()
  for (const key of ['ArrowRight', 'ArrowDown', 'Shift+ArrowLeft', 'Shift+ArrowUp']) {
    await page.keyboard.press(key)
  }
  expect(await artworkPathData(dialog, 'caption')).toEqual(captionPaths)
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', transform)
  await expect(layerButton(dialog, 'caption')).toHaveAttribute('aria-pressed', 'true')

  await image.click({ position: { x: 10, y: 10 } })
  await expect(layerButton(dialog, 'caption')).toHaveAttribute('aria-pressed', 'true')
  await expect(image).toHaveAttribute('href', draft.surface.photo?.src ?? '')
  await expect(area).toHaveAttribute('d', sector ?? '')
  expect(await field.evaluate((element) => element.outerHTML)).toBe(fieldHtml)

  const fixedPath = fixedGroup.locator('path').first()
  await fixedPath.click()
  await expect(layerButton(dialog, 'caption')).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.locator('[data-shopper-select]')).toHaveCount(1)
  await dragLocator(page, fixedPath, 30, 18)
  expect(await pathData(fixedGroup)).toEqual(fixedPaths)
  expect(await fixedGroup.getAttribute('data-shopper-layer')).toBeNull()
  await expect(layerButton(dialog, 'caption')).toHaveAttribute('aria-pressed', 'true')
  await button(dialog, 'Fit item').click()

  const wording = label(dialog, 'Wording')
  await expect(wording).toHaveValue('LOCKED')
  await wording.fill('FREE')
  await expect(wording).toHaveValue('FREE')
  const changedPaths = await artworkPathData(dialog, 'caption')
  expect(changedPaths).not.toEqual(captionPaths)
  await expect(layerButton(dialog, 'caption')).toHaveAttribute('aria-label', 'FREE')
  await expect(dialog.getByRole('heading', { name: 'FREE', exact: true })).toBeVisible()
  await expect(area).toHaveAttribute('d', sector ?? '')
  await expect(image).toHaveAttribute('href', draft.surface.photo?.src ?? '')
  expect(await field.evaluate((element) => element.outerHTML)).toBe(fieldHtml)
  expect(await pathData(fixedGroup)).toEqual(fixedPaths)
  await expect(dialog.locator(artworkLayerSelector)).toHaveCount(2)
  await expect(dialog.locator('input[type="file"]')).toHaveCount(0)

  await button(dialog, 'Undo').click()
  await expect(wording).toHaveValue('LOCKED')
  expect(await artworkPathData(dialog, 'caption')).toEqual(captionPaths)
  await expect(area).toHaveAttribute('d', sector ?? '')
  expect(await field.evaluate((element) => element.outerHTML)).toBe(fieldHtml)
  await button(dialog, 'Redo').click()
  await expect(wording).toHaveValue('FREE')
  expect(await artworkPathData(dialog, 'caption')).toEqual(changedPaths)
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', transform)
})
