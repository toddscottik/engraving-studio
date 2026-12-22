import { expect, type Page } from '@playwright/test'
import type { MerchantDraft } from '../../src/merchant/draft.ts'
import { test } from './fixtures'
import {
  artworkPathData,
  button,
  captionLayer,
  captionRules,
  downloadMerchantDraft,
  editorHistoryButton,
  expectCaptionRendered,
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
  starting,
  waitForShopperFonts,
} from './shopper-helpers'

async function verifyPreviewAfterPending(page: Page, draft: MerchantDraft, wordingText: string) {
  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  const wording = label(dialog, 'Wording')
  await expect(wording).toHaveValue(wordingText)
  await expect(button(dialog, 'Undo')).toBeDisabled()
  await expect(button(dialog, 'Redo')).toBeDisabled()
  const initialPaths = await artworkPathData(dialog, 'caption')
  await wording.fill('SHOPPER EDIT')
  await expect(wording).toHaveValue('SHOPPER EDIT')
  expect(await artworkPathData(dialog, 'caption')).not.toEqual(initialPaths)
  await button(dialog, 'Undo').click()
  await expect(wording).toHaveValue(wordingText)
  await button(dialog, 'Redo').click()
  await expect(wording).toHaveValue('SHOPPER EDIT')
  await page.keyboard.press('Escape')
  await expect(shopperDialog(page)).toHaveCount(0)
  expect(await downloadMerchantDraft(page)).toEqual(draft)
}

test('undoing a move field before blur does not restore the stale value or discard redo on blur', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(captionLayer('caption', { text: 'ALPINE CLUB' }), permissions({ move: true }), captionRules()),
    ],
  })
  await openMerchantDraft(page, draft)
  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  const x = label(dialog, 'X position')
  await expect(x).toHaveValue('0 mm')
  const initialPaths = await artworkPathData(dialog, 'caption')
  const initialTransform = 'translate(0 -85) rotate(0)'
  const movedTransform = 'translate(12 -85) rotate(0)'
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', initialTransform)
  const undo = button(dialog, 'Undo')
  const redo = button(dialog, 'Redo')
  await expect(undo).toBeDisabled()
  await expect(redo).toBeDisabled()

  await x.fill('12')
  await expect(x).toBeFocused()
  await expect.poll(async () => numericValue(x)).toBe(12)
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', movedTransform)
  const movedPaths = await artworkPathData(dialog, 'caption')
  expect(movedPaths).not.toEqual(initialPaths)
  await expect(undo).toBeEnabled()

  await page.keyboard.press('Control+z')
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', initialTransform)
  expect(await artworkPathData(dialog, 'caption')).toEqual(initialPaths)
  await expect(redo).toBeEnabled()

  // Blurring the still-focused field must not reapply the pre-undo draft or clear redo.
  await page.keyboard.press('Tab')
  await expect.poll(async () => numericValue(x)).toBe(0)
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', initialTransform)
  expect(await artworkPathData(dialog, 'caption')).toEqual(initialPaths)
  await expect(undo).toBeDisabled()
  await expect(redo).toBeEnabled()

  await redo.click()
  await expect.poll(async () => numericValue(x)).toBe(12)
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', movedTransform)
  expect(await artworkPathData(dialog, 'caption')).toEqual(movedPaths)
  await expect(undo).toBeEnabled()
  await expect(redo).toBeDisabled()
})

test('a pending project open prevents shopper preview and settles without clobbering the active draft', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  await gotoEditor(page, editorUrl)
  await button(page, 'Project').click()
  const saving = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Save project', exact: true }).click()
  const project = await (await saving).path()
  if (!project) throw new Error('Project download has no local path')

  const draft = merchantDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ACTIVE DRAFT' }),
        permissions({ move: true }),
        captionRules(32, ['Inter']),
      ),
    ],
  })
  await openMerchantDraft(page, draft)
  await page.evaluate(() => {
    const gate = new Promise<void>((resolve) => {
      window.addEventListener('release-read', () => resolve(), { once: true })
    })
    const read = File.prototype.text
    File.prototype.text = async function () {
      await gate
      return read.call(this)
    }
  })
  await label(page, 'Project file').setInputFiles(project)
  const preview = button(page, 'Preview as shopper')
  await expect(preview).toBeVisible()
  await expect(preview).toBeDisabled()
  await expect(shopperDialog(page)).toHaveCount(0)

  await page.getByText('Artwork', { exact: true }).click()
  const caption = label(page, 'Caption')
  await expect(caption).toHaveValue('ACTIVE DRAFT')
  await caption.fill('LOCAL DRAFT')
  await caption.blur()
  await expect(caption).toHaveValue('LOCAL DRAFT')
  await page.getByText('Merchant', { exact: true }).click()
  const beforeReleaseDraft = await downloadMerchantDraft(page)
  expect(beforeReleaseDraft.startingLayers[0].layer).toMatchObject({
    id: 'caption',
    type: 'text',
    text: 'LOCAL DRAFT',
  })
  await expect(editorHistoryButton(page, 'Undo')).toBeEnabled()
  await expect(editorHistoryButton(page, 'Redo')).toBeDisabled()

  await page.evaluate(() => window.dispatchEvent(new Event('release-read')))
  await expect(
    page.getByText('The design changed while opening this project.', { exact: false }),
  ).toBeVisible()
  await expect(preview).toBeEnabled()
  expect(await downloadMerchantDraft(page)).toEqual(beforeReleaseDraft)

  await verifyPreviewAfterPending(page, beforeReleaseDraft, 'LOCAL DRAFT')
  await expect(editorHistoryButton(page, 'Undo')).toBeEnabled()
  await expect(editorHistoryButton(page, 'Redo')).toBeDisabled()
})

test('opening a merchant file waiting on a cold font prevents shopper preview and settles without clobbering the active draft', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  await gotoEditor(page, editorUrl)
  const activeDraft = merchantDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ACTIVE DRAFT' }),
        permissions({ move: true }),
        captionRules(32, ['Inter', 'Oswald']),
      ),
    ],
  })
  await openMerchantDraft(page, activeDraft)
  await page.evaluate(() => {
    const gate = new Promise<void>((resolve) => {
      window.addEventListener('release-fonts', () => resolve(), { once: true })
    })
    const original = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
      if (url.includes('oswald-')) {
        document.documentElement.dataset.oswaldRequested = 'true'
        await gate
      }
      return original(input, init)
    }
  })
  const incoming = merchantDraft({
    variant: { id: 'incoming', name: 'Incoming draft' },
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'INCOMING DRAFT', font: 'Oswald' }),
        permissions(),
        captionRules(32, ['Inter', 'Oswald']),
      ),
    ],
  })
  await label(page, 'Merchant file').setInputFiles({
    name: 'incoming-draft.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(incoming)),
  })
  await page.waitForFunction(() => document.documentElement.dataset.oswaldRequested === 'true')
  const preview = button(page, 'Preview as shopper')
  await expect(preview).toBeVisible()
  await expect(preview).toBeDisabled()
  await expect(shopperDialog(page)).toHaveCount(0)

  await page.getByText('Artwork', { exact: true }).click()
  const caption = label(page, 'Caption')
  await expect(caption).toHaveValue('ACTIVE DRAFT')
  await caption.fill('LOCAL DRAFT')
  await caption.blur()
  await expect(caption).toHaveValue('LOCAL DRAFT')
  await page.getByText('Merchant', { exact: true }).click()
  const beforeReleaseDraft = await downloadMerchantDraft(page)
  expect(beforeReleaseDraft.startingLayers[0].layer).toMatchObject({
    id: 'caption',
    type: 'text',
    text: 'LOCAL DRAFT',
  })
  await expect(editorHistoryButton(page, 'Undo')).toBeEnabled()
  await expect(editorHistoryButton(page, 'Redo')).toBeDisabled()

  await page.evaluate(() => window.dispatchEvent(new Event('release-fonts')))
  await expect(
    page.getByText('The design changed while opening this merchant file.', { exact: false }),
  ).toBeVisible()
  await expect(preview).toBeEnabled()
  expect(await downloadMerchantDraft(page)).toEqual(beforeReleaseDraft)

  await verifyPreviewAfterPending(page, beforeReleaseDraft, 'LOCAL DRAFT')
  await expect(editorHistoryButton(page, 'Undo')).toBeEnabled()
  await expect(editorHistoryButton(page, 'Redo')).toBeDisabled()
})

test('multi-event pan follows the screen pointer delta without editing artwork', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE CLUB' }),
        permissions({ move: true, rotate: true }),
        captionRules(32, ['Inter']),
      ),
    ],
  })
  await openMerchantDraft(page, draft)
  const beforePreview = await downloadMerchantDraft(page)
  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  const canvas = shopperCanvas(dialog)
  const image = canvas.locator('image')
  const initialImage = await image.boundingBox()
  if (!initialImage) throw new Error('Missing preview image bounds')
  const initialPaths = await artworkPathData(dialog, 'caption')
  const initialTransform = 'translate(0 -85) rotate(0)'
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', initialTransform)
  const area = dialog.locator('[data-shopper-area]')
  const field = dialog.locator('[data-shopper-field]')
  const areaBefore = await area.getAttribute('d')
  const fieldBefore = await field.evaluate((element) => element.outerHTML)
  const x = label(dialog, 'X position')
  const y = label(dialog, 'Y position')
  await expect(x).toHaveValue('0 mm')
  await expect(y).toHaveValue('-85 mm')
  const undo = button(dialog, 'Undo')
  const redo = button(dialog, 'Redo')
  await expect(undo).toBeDisabled()
  await expect(redo).toBeDisabled()

  const start = await page.evaluate(() => {
    const target = document.querySelector<SVGSVGElement>('[aria-label="Shopper preview canvas"]')
    if (!target) throw new Error('Missing shopper preview canvas')
    const rect = target.getBoundingClientRect()
    const candidates = [
      [0.15, 0.8],
      [0.2, 0.7],
      [0.1, 0.6],
      [0.3, 0.85],
      [0.85, 0.8],
      [0.15, 0.3],
    ]
    for (const [fx, fy] of candidates) {
      const x = rect.left + rect.width * fx
      const y = rect.top + rect.height * fy
      const element = document.elementFromPoint(x, y)
      if (
        element &&
        target.contains(element) &&
        !element.closest('[data-shopper-layer],[data-handle],[data-shopper-fixed],.shopper-viewport')
      ) {
        return { x, y }
      }
    }
    throw new Error('No empty shopper canvas area available for panning')
  })

  const dxTotal = 96
  const dyTotal = 48
  const steps = 6
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let step = 1; step <= steps; step++) {
    await page.mouse.move(start.x + (dxTotal * step) / steps, start.y + (dyTotal * step) / steps)
    await page.waitForTimeout(16)
  }
  await page.mouse.up()

  const movedImage = await image.boundingBox()
  if (!movedImage) throw new Error('Missing preview image bounds after pan')
  const movedX = movedImage.x - initialImage.x
  const movedY = movedImage.y - initialImage.y
  expect(Math.abs(movedX - dxTotal)).toBeLessThanOrEqual(4)
  expect(Math.abs(movedY - dyTotal)).toBeLessThanOrEqual(4)

  expect(await artworkPathData(dialog, 'caption')).toEqual(initialPaths)
  await expect(handleGroup(dialog, 'caption')).toHaveAttribute('transform', initialTransform)
  await expect(x).toHaveValue('0 mm')
  await expect(y).toHaveValue('-85 mm')
  await expect(area).toHaveAttribute('d', areaBefore ?? '')
  expect(await field.evaluate((element) => element.outerHTML)).toBe(fieldBefore)
  await expect(layerButton(dialog, 'caption')).toHaveAttribute('aria-pressed', 'true')
  await expect(undo).toBeDisabled()
  await expect(redo).toBeDisabled()

  await button(dialog, 'Exit shopper preview').click()
  await expect(shopperDialog(page)).toHaveCount(0)
  expect(await downloadMerchantDraft(page)).toEqual(beforePreview)
})

// Keep the helper import used even if font notices are added to a baseline case later.
void waitForShopperFonts
