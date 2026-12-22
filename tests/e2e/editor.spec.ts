import { readFile } from 'node:fs/promises'
import { expect, type Page } from '@playwright/test'
import { test } from './fixtures'

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true })
}

async function downloadSvg(page: Page) {
  const download = page.waitForEvent('download')
  await button(page, 'Export SVG').click()
  return readFile(await (await download).path(), 'utf8')
}

test.beforeEach(async ({ page, editorUrl }) => {
  await page.goto(editorUrl)
  await expect(page.getByLabel('Caption', { exact: true })).toHaveValue('ALPINE CLUB')
  await expect(button(page, 'Export SVG')).toBeEnabled()
})

test('dragging a caption updates its position live and commits one undo step', async ({ page }) => {
  const x = page.getByLabel('X position')
  const selection = page.getByLabel('Engraving canvas').locator('[data-layer] > rect')
  await expect(x).toHaveValue('0 mm')
  await selection.hover()
  const box = await selection.boundingBox()
  if (!box) throw new Error('Caption selection is missing')
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 6 })
  await expect(x).toHaveValue(/^[1-9]\d*(\.\d+)? mm$/)
  const moved = await x.inputValue()
  await page.mouse.up()
  await expect(x).toHaveValue(moved)
  await button(page, 'Undo').click()
  await expect(x).toHaveValue('0 mm')
  await expect(button(page, 'Undo')).toBeDisabled()
  await button(page, 'Redo').click()
  await expect(x).toHaveValue(moved)
})

test('crossing the inner arc shows the overhang and blocks both exports until corrected', async ({
  page,
}) => {
  const y = page.getByLabel('Y position')
  const crossing = page.locator('[data-crossing]')
  await y.fill('-67')
  await y.blur()
  await expect(page.getByText('Crosses the engraving boundary')).toBeVisible()
  await expect(crossing.first()).toBeVisible()
  await expect(button(page, 'Export SVG')).toBeDisabled()
  await expect(button(page, 'Placement PDF')).toBeDisabled()
  await y.fill('-85')
  await y.blur()
  await expect(page.getByText('Inside engraving area')).toBeVisible()
  await expect(crossing).toHaveCount(0)
  await expect(button(page, 'Export SVG')).toBeEnabled()
  await expect(button(page, 'Placement PDF')).toBeEnabled()
})

test('a saved project restores editable lettering and placement after reload', async ({ page }) => {
  const caption = page.getByLabel('Caption', { exact: true })
  const x = page.getByLabel('X position')
  await caption.fill('RIDGE')
  await x.fill('12')
  await x.blur()
  const original = await downloadSvg(page)
  await button(page, 'Project').click()
  const saving = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Save project' }).click()
  const project = await saving

  await page.reload()
  await expect(caption).toHaveValue('ALPINE CLUB')
  await button(page, 'Project').click()
  const choosing = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'Open project' }).click()
  await (await choosing).setFiles(await project.path())
  await expect(caption).toHaveValue('RIDGE')
  await expect(x).toHaveValue('12 mm')
  expect(await downloadSvg(page)).toBe(original)
  await caption.fill('PEAK')
  expect(await downloadSvg(page)).not.toBe(original)
})

test('personal photo and example replacements keep undo and redo until a new photo is loaded', async ({
  page,
}) => {
  const caption = page.getByLabel('Caption', { exact: true })
  await caption.fill('RIDGE')
  await caption.blur()
  await page.getByLabel('Reference photo').setInputFiles('tests/fixtures/blank.png')
  await expect(page.getByText('Unscaled draft', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'blank.png', exact: true })).toBeVisible()
  await expect(button(page, 'Undo')).toBeEnabled()
  await button(page, 'Undo').click()
  await page.getByText('Artwork', { exact: true }).click()
  await expect(caption).toHaveValue('RIDGE')
  await expect(page.getByRole('heading', { name: 'Aero chainring', exact: true })).toBeVisible()
  await button(page, 'Redo').click()
  await expect(page.getByRole('heading', { name: 'blank.png', exact: true })).toBeVisible()
  await page.getByText('Template', { exact: true }).click()
  await button(page, 'Use example').click()
  await expect(page.getByRole('heading', { name: 'Aero chainring', exact: true })).toBeVisible()
  await expect(button(page, 'Undo')).toBeEnabled()
  await button(page, 'Undo').click()
  await expect(page.getByRole('heading', { name: 'blank.png', exact: true })).toBeVisible()
})

test('personal project replacement keeps undo and redo', async ({ page }) => {
  const caption = page.getByLabel('Caption', { exact: true })
  await caption.fill('RIDGE')
  await caption.blur()
  await button(page, 'Project').click()
  const saving = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Save project' }).click()
  const project = await saving
  await page.reload()
  await expect(caption).toHaveValue('ALPINE CLUB')
  await caption.fill('PEAK')
  await caption.blur()
  await button(page, 'Project').click()
  const choosing = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'Open project' }).click()
  await (await choosing).setFiles(await project.path())
  await expect(caption).toHaveValue('RIDGE')
  await expect(button(page, 'Undo')).toBeEnabled()
  await button(page, 'Undo').click()
  await expect(caption).toHaveValue('PEAK')
  await button(page, 'Redo').click()
  await expect(caption).toHaveValue('RIDGE')
})

test('Escape cancels an in-progress guide without changing history', async ({ page }) => {
  const ruler = page.locator('[data-ruler="x"] > rect').first()
  const guides = page.locator('[data-guide]')
  await ruler.hover()
  const box = await ruler.boundingBox()
  if (!box) throw new Error('Top ruler is missing')
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + 150, { steps: 5 })
  await expect(guides).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(guides).toHaveCount(0)
  await page.mouse.up()
  await expect(guides).toHaveCount(0)
  await expect(button(page, 'Undo')).toBeDisabled()
})

test('switching from preview to template and back preserves the artwork', async ({ page }) => {
  await page.getByLabel('Caption', { exact: true }).fill('SUMMIT')
  await button(page, 'Preview').click()
  await expect(page.getByText('Satin metal simulation')).toBeVisible()
  await expect(button(page, 'Rulers and guides')).toBeHidden()
  await page.getByText('Template', { exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Engraving area' })).toBeVisible()
  await expect(button(page, 'Preview')).toBeDisabled()
  await expect(button(page, 'Export SVG')).toBeDisabled()
  await page.getByText('Artwork', { exact: true }).click()
  await expect(page.getByLabel('Caption', { exact: true })).toHaveValue('SUMMIT')
  await expect(button(page, 'Rulers and guides')).toBeVisible()
  await expect(button(page, 'Export SVG')).toBeEnabled()
})

test('zooming leaves the exported SVG identical', async ({ page }) => {
  const original = await downloadSvg(page)
  expect(original).toContain('<path')
  const canvas = page.getByLabel('Engraving canvas')
  const view = await canvas.getAttribute('viewBox')
  await button(page, 'Zoom in').click()
  expect(view).toBeTruthy()
  await expect.poll(() => canvas.getAttribute('viewBox')).not.toBe(view)
  expect(await downloadSvg(page)).toBe(original)
})

test('importing and removing an SVG restores the previous layer and export', async ({ page }) => {
  const original = await downloadSvg(page)
  const choosing = page.waitForEvent('filechooser')
  await button(page, 'Upload SVG').click()
  await (
    await choosing
  ).setFiles({
    name: 'mark.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="18" height="3"/></svg>'),
  })
  const width = page.getByLabel('Width', { exact: true })
  await expect(width).toHaveValue('30 mm')
  await width.fill('18')
  await width.blur()
  await expect(page.getByLabel('Height', { exact: true })).toHaveValue('3 mm')
  const imported = await downloadSvg(page)
  expect(imported).not.toBe(original)
  await button(page, 'Remove mark.svg').click()
  await expect(page.getByLabel('Caption', { exact: true })).toHaveValue('ALPINE CLUB')
  expect(await downloadSvg(page)).toBe(original)
  await button(page, 'Undo').click()
  expect(await downloadSvg(page)).toBe(imported)
})

test('drawing on the item keeps a stroke at its drawn position and commits one layer', async ({ page }) => {
  const box = await page.locator('[data-layer] > rect').boundingBox()
  if (!box) throw new Error('Caption selection is missing')
  await button(page, 'Draw on item').click()
  await expect(button(page, 'Project')).toBeDisabled()
  await expect(button(page, 'Export SVG')).toBeDisabled()
  await page.mouse.move(box.x, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 4, box.y + box.height / 2, { steps: 6 })
  await page.mouse.up()
  await button(page, 'Done drawing').click()
  await expect(button(page, 'Freehand drawing')).toHaveAttribute('aria-pressed', 'true')
  expect(parseFloat(await page.getByLabel('X position').inputValue())).toBeLessThan(0)
  await expect(button(page, 'Export SVG')).toBeEnabled()
  await button(page, 'Undo').click()
  await expect(button(page, 'Freehand drawing')).toHaveCount(0)
})

test('adding a caption on a narrow screen opens the inspector for the new layer', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 })
  await expect(button(page, 'Inspector')).toBeVisible()
  await button(page, 'Add text').click()
  const inspector = page.getByRole('dialog', { name: 'Inspector' })
  await expect(inspector.getByLabel('Caption', { exact: true })).toHaveValue('Your caption')
  await page.keyboard.press('Escape')
  await expect(inspector).toBeHidden()
  await expect(button(page, 'Your caption')).toHaveAttribute('aria-pressed', 'true')
})
