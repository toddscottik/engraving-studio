import { expect, type Locator } from '@playwright/test'
import { test } from './fixtures'
import {
  artworkPathData,
  button,
  captionLayer,
  captionRules,
  downloadMerchantDraft,
  expectCaptionRendered,
  gotoEditor,
  label,
  layerButton,
  merchantDraft,
  openMerchantDraft,
  openShopperPreview,
  permissions,
  shopperDialog,
  starting,
  waitForShopperFonts,
} from './shopper-helpers'

async function expectAccessibleInvalidWording(wording: Locator) {
  await expect(wording).toBeEnabled()
  await expect(wording).toHaveAttribute('aria-invalid', 'true')
  const message = await wording.evaluate((input) => {
    const scope = input.closest('[role="dialog"]')
    if (!scope) return ''
    const ids = [input.getAttribute('aria-errormessage'), input.getAttribute('aria-describedby')]
      .filter((value): value is string => !!value)
      .join(' ')
      .split(/\s+/)
      .filter(Boolean)
    const parts: string[] = []
    for (const id of ids) {
      const node = document.getElementById(id)
      if (node && node.getClientRects().length > 0) parts.push(node.textContent ?? '')
    }
    for (const node of scope.querySelectorAll('[role="alert"], [aria-live]')) {
      if (node.getClientRects().length > 0) parts.push(node.textContent ?? '')
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim()
  })
  expect(message).toMatch(/required|blank|wording|caption/i)
}

test('required caption with blank wording shows an accessible invalid state and accepts correction', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(captionLayer('required', { text: '' }), permissions(), {
        ...captionRules(24, ['Inter']),
        required: true,
      }),
    ],
  })
  await openMerchantDraft(page, draft)
  const beforePreview = await downloadMerchantDraft(page)
  const dialog = await openShopperPreview(page)
  const wording = label(dialog, 'Wording')
  await expect(wording).toHaveValue('')
  await expectAccessibleInvalidWording(wording)

  await wording.fill('READY')
  await expect(wording).toHaveValue('READY')
  await expect(wording).not.toHaveAttribute('aria-invalid', 'true')
  await expect(layerButton(dialog, 'required')).toHaveAttribute('aria-label', 'READY')
  await expectCaptionRendered(dialog, 'required')
  await expect(button(dialog, 'Undo')).toBeEnabled()

  await button(dialog, 'Exit shopper preview').click()
  await expect(shopperDialog(page)).toHaveCount(0)
  expect(await downloadMerchantDraft(page)).toEqual(beforePreview)
})

test('required caption with whitespace-only wording shows an accessible invalid state and accepts correction', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(captionLayer('required', { text: '   ' }), permissions(), {
        ...captionRules(24, ['Inter']),
        required: true,
      }),
    ],
  })
  await openMerchantDraft(page, draft)
  const dialog = await openShopperPreview(page)
  const wording = label(dialog, 'Wording')
  await expect(wording).toHaveValue('   ')
  await expectAccessibleInvalidWording(wording)

  await wording.fill('FIXED')
  await expect(wording).toHaveValue('FIXED')
  await expect(wording).not.toHaveAttribute('aria-invalid', 'true')
  await expectCaptionRendered(dialog, 'required')
  await expect(layerButton(dialog, 'required')).toHaveAttribute('aria-label', 'FIXED')
})

test('optional caption with blank wording stays valid and accepts edits and clearing', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(captionLayer('optional', { text: '' }), permissions(), {
        ...captionRules(24, ['Inter']),
        required: false,
      }),
    ],
  })
  await openMerchantDraft(page, draft)
  const dialog = await openShopperPreview(page)
  const wording = label(dialog, 'Wording')
  await expect(wording).toBeEnabled()
  await expect(wording).toHaveValue('')
  await expect(wording).not.toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('[role="alert"]')).toHaveCount(0)

  await wording.fill('OPTIONAL')
  await expect(wording).toHaveValue('OPTIONAL')
  await expectCaptionRendered(dialog, 'optional')
  await expect(button(dialog, 'Undo')).toBeEnabled()

  await wording.fill('')
  await expect(wording).toHaveValue('')
  await expect(wording).not.toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('[role="alert"]')).toHaveCount(0)
})

test('caption with an unoffered initial bundled font keeps rendering but denies wording until an offered font is chosen', async ({
  page,
  editorUrl,
}) => {
  await gotoEditor(page, editorUrl)
  const draft = merchantDraft({
    startingLayers: [
      starting(captionLayer('caption', { text: 'ALPINE', font: 'Inter' }), permissions(), {
        ...captionRules(24, ['Oswald']),
        required: false,
      }),
    ],
  })
  await openMerchantDraft(page, draft)
  const beforePreview = await downloadMerchantDraft(page)
  const dialog = await openShopperPreview(page)
  await expectCaptionRendered(dialog, 'caption')
  const interPaths = await artworkPathData(dialog, 'caption')
  const wording = label(dialog, 'Wording')
  const font = label(dialog, 'Font')
  await expect(wording).toHaveValue('ALPINE')
  await expect(font).toHaveValue('')
  expect(await font.locator('option').allTextContents()).toEqual(['Inter — choose an allowed font', 'Oswald'])
  await expect(font.locator('option').first()).toHaveAttribute('disabled', '')
  await expect(wording).toBeDisabled()
  expect(await artworkPathData(dialog, 'caption')).toEqual(interPaths)

  await font.selectOption('Oswald')
  await expect(font).toHaveValue('Oswald')
  await waitForShopperFonts(dialog)
  await expect(wording).toBeEnabled()
  const oswaldPaths = await artworkPathData(dialog, 'caption')
  expect(oswaldPaths).not.toEqual(interPaths)

  await wording.fill('RIDGE')
  await expect(wording).toHaveValue('RIDGE')
  const ridgePaths = await artworkPathData(dialog, 'caption')
  expect(ridgePaths).not.toEqual(oswaldPaths)
  await expect(layerButton(dialog, 'caption')).toHaveAttribute('aria-label', 'RIDGE')

  const undo = button(dialog, 'Undo')
  const redo = button(dialog, 'Redo')
  await undo.click()
  await expect(wording).toHaveValue('ALPINE')
  await expect(font).toHaveValue('Oswald')
  expect(await artworkPathData(dialog, 'caption')).toEqual(oswaldPaths)
  await undo.click()
  await expect(font).toHaveValue('')
  await expect(wording).toBeDisabled()
  expect(await artworkPathData(dialog, 'caption')).toEqual(interPaths)
  await redo.click()
  await expect(wording).toBeEnabled()
  await expect(wording).toHaveValue('ALPINE')
  await redo.click()
  await expect(wording).toHaveValue('RIDGE')
  expect(await artworkPathData(dialog, 'caption')).toEqual(ridgePaths)

  await button(dialog, 'Exit shopper preview').click()
  await expect(shopperDialog(page)).toHaveCount(0)
  expect(await downloadMerchantDraft(page)).toEqual(beforePreview)
})
