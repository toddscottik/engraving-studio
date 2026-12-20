import { expect, type Page, type Locator } from '@playwright/test'
import { test } from './fixtures'

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true })
}

async function center(target: Locator) {
  await expect(target).toBeVisible()
  const box = await target.boundingBox()
  if (!box) throw new Error('Missing template target')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test.beforeEach(async ({ page, editorUrl }) => {
  await page.goto(editorUrl)
  await page.getByText('Template', { exact: true }).click()
})

test('calibrating a new photo requires a complete reference and retains the chosen distance', async ({
  page,
}) => {
  await page.getByLabel('Reference photo', { exact: true }).setInputFiles('tests/fixtures/blank.png')
  await expect(page.getByText('Unscaled draft', { exact: true })).toBeVisible()
  await page.getByLabel('Known distance').fill('110')
  await button(page, 'Mark reference points').click()
  const { x, y } = await center(page.getByLabel('Engraving canvas'))
  await page.mouse.click(x - 100, y)
  await expect(button(page, 'Set scale')).toBeDisabled()
  await page.mouse.click(x + 100, y)
  await button(page, 'Back').click()
  await expect(button(page, 'Set scale')).toBeDisabled()
  await page.mouse.click(x + 100, y)
  await button(page, 'Set scale').click()
  await expect(page.locator('[data-hole]')).toHaveCount(2)
  await expect(page.getByText('Mark an engraving area', { exact: true })).toBeVisible()
  await page.getByText('Photo calibration', { exact: true }).click()
  await expect(page.getByText('Reference distance · 110 mm')).toBeVisible()
  await button(page, 'Use example').click()
  await expect(page.locator('[data-hole]')).toHaveCount(4)
  await expect(button(page, 'Ring sector')).toHaveAttribute('aria-pressed', 'true')
})

test('resizing a rectangle and aligning an exclusion preserve the reference through zoom and undo', async ({
  page,
}) => {
  await button(page, 'Rectangle').click()
  const width = page.getByLabel('Width', { exact: true })
  const original = parseFloat(await width.inputValue())
  const corner = await center(page.locator('[data-grip="se"]'))
  await page.mouse.move(corner.x, corner.y)
  await page.mouse.down()
  await page.mouse.move(corner.x + 25, corner.y + 20, { steps: 5 })
  await page.mouse.up()
  expect(parseFloat(await width.inputValue())).toBeGreaterThan(original)
  await button(page, 'Add exclusion').click()
  await page.getByRole('menuitem', { name: 'Circle' }).click()
  const reference = page.locator('[data-hole="0"]')
  const hole = await center(reference)
  await page.mouse.move(hole.x + 12, hole.y)
  await page.mouse.down()
  await page.mouse.move(hole.x + 40, hole.y)
  await page.mouse.up()
  await button(page, 'Center on nearest reference').click()
  const diameter = page.getByLabel('Exclusion diameter')
  await diameter.fill('12')
  await diameter.blur()
  await button(page, 'Zoom in').click()
  const exclusion = page.locator('[data-exclusion="0"]')
  const aligned = await center(exclusion)
  const target = await center(reference)
  expect(aligned.x).toBeCloseTo(target.x, 1)
  expect(aligned.y).toBeCloseTo(target.y, 1)
  const x = page.getByLabel('Exclusion center X')
  const before = await x.inputValue()
  await page.mouse.move(aligned.x, aligned.y)
  await page.mouse.down()
  await page.mouse.move(aligned.x + 30, aligned.y, { steps: 5 })
  await expect(x).not.toHaveValue(before)
  await page.mouse.up()
  await button(page, 'Undo').click()
  await expect(x).toHaveValue(before)
  await expect(diameter).toHaveValue('12 mm')
  await button(page, 'Remove exclusion 1').click()
  await expect(exclusion).toHaveCount(0)
})

test('a polygon can be applied, edited by corner and restored with undo', async ({ page }) => {
  await button(page, 'Polygon').click()
  const { x, y } = await center(page.getByLabel('Engraving canvas'))
  await page.mouse.click(x - 60, y - 60)
  await page.mouse.click(x + 60, y - 60)
  await expect(button(page, 'Apply')).toBeDisabled()
  await page.mouse.click(x, y + 60)
  await button(page, 'Apply').click()
  await page.getByLabel('Polygon corner').selectOption('1')
  const cornerX = page.getByLabel('Corner X')
  const initial = await cornerX.inputValue()
  await cornerX.fill('40')
  await cornerX.blur()
  await expect(cornerX).toHaveValue('40 mm')
  await button(page, 'Undo').click()
  await expect(cornerX).toHaveValue(initial)
})

test('resetting the sector restores export eligibility and clearance still limits placement', async ({
  page,
}) => {
  const inner = page.getByLabel('Inner radius')
  await inner.fill('90')
  await inner.blur()
  await page.getByText('Artwork', { exact: true }).click()
  await expect(button(page, 'Export SVG')).toBeDisabled()
  await page.getByText('Template', { exact: true }).click()
  await button(page, 'Reset sector').click()
  await expect(inner).toHaveValue('70 mm')
  await page.getByText('Artwork', { exact: true }).click()
  await expect(button(page, 'Export SVG')).toBeEnabled()
  await page.getByText('Template', { exact: true }).click()
  const clearance = page.getByLabel('Edge clearance')
  await clearance.fill('14')
  await clearance.blur()
  await page.getByText('Artwork', { exact: true }).click()
  await expect(button(page, 'Export SVG')).toBeDisabled()
})
