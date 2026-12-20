import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './fixtures'

async function drag(page: Page, target: Locator, dx: number, dy: number) {
  await target.hover()
  const box = await target.boundingBox()
  if (!box) throw new Error('Missing drag target')
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 6 })
  await page.mouse.up()
}

test.beforeEach(async ({ page, editorUrl }) => {
  await page.goto(editorUrl)
  await expect(page.getByRole('button', { name: 'Export SVG' })).toBeEnabled()
})

test('bending and rotating a caption commit independent undo steps', async ({ page }) => {
  const radius = page.getByLabel('Curve radius')
  const rotation = page.getByLabel('Rotation')
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  await drag(page, page.locator('[data-handle="bend"] circle').last(), 0, -40)
  await expect(radius).toBeVisible()
  const bend = await radius.inputValue()
  await drag(page, page.locator('[data-handle="rotate"]'), 24, 0)
  expect(parseFloat(await rotation.inputValue())).toBeGreaterThan(0)
  await undo.click()
  await expect(rotation).toHaveValue('0°')
  await expect(radius).toHaveValue(bend)
  await undo.click()
  await expect(radius).toHaveCount(0)
  await expect(undo).toBeDisabled()
})

test('resizing an SVG from a corner scales both dimensions and undo restores its placement', async ({
  page,
}) => {
  await page.getByLabel('SVG artwork').setInputFiles({
    name: 'mark.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="20" height="4"/></svg>'),
  })
  const width = page.getByLabel('Width', { exact: true })
  const height = page.getByLabel('Height', { exact: true })
  await expect(width).toHaveValue('30 mm')
  const x = page.getByLabel('X position')
  const y = page.getByLabel('Y position')
  const initial = [await x.inputValue(), await y.inputValue()]
  await drag(page, page.locator('[data-handle="resize"][data-corner="3"]'), 25, 5)
  const resized = parseFloat(await width.inputValue())
  expect(resized).toBeGreaterThan(30)
  expect(parseFloat(await height.inputValue())).toBeCloseTo(resized / 5, 1)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(width).toHaveValue('30 mm')
  await expect(height).toHaveValue('6 mm')
  await expect(x).toHaveValue(initial[0])
  await expect(y).toHaveValue(initial[1])
})

test('panning and fitting the view leave guide position and history intact', async ({ page }) => {
  const canvas = page.getByLabel('Engraving canvas')
  const initial = await canvas.getAttribute('viewBox')
  await drag(page, page.locator('[data-ruler="x"] > rect').first(), 0, 130)
  const guide = page.locator('[data-guide] title')
  await expect(guide).toHaveText(/^Y .+ mm$/)
  const position = await guide.textContent()
  await page.getByRole('button', { name: 'Pan view' }).click()
  await drag(page, canvas, 50, 35)
  expect(await canvas.getAttribute('viewBox')).not.toBe(initial)
  expect(await guide.textContent()).toBe(position)
  await page.getByRole('button', { name: 'Fit item' }).click()
  expect(await canvas.getAttribute('viewBox')).toBe(initial)
  await expect(page.getByRole('button', { name: 'Select artwork' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(guide).toHaveCount(0)
})

test('drawing a fixed marking field creates one undo step and leaves full export available', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Set up', exact: true }).click()
  await drag(page, page.getByLabel('Engraving canvas'), 90, 70)
  await expect(page.locator('[data-machine]')).toBeVisible()
  await expect(page.getByLabel('Center X')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Export SVG', exact: true })).toBeEnabled()
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  await undo.click()
  await expect(page.locator('[data-machine]')).toHaveCount(0)
  await expect(undo).toBeDisabled()
})

test('dragging the center of an arched caption moves it without changing its bend', async ({ page }) => {
  await page.setViewportSize({ width: 1376, height: 840 })
  await page.getByText('Arch up', { exact: true }).click()
  const radius = page.getByLabel('Curve radius')
  const y = page.getByLabel('Y position')
  const before = await y.inputValue()
  const bend = await radius.inputValue()
  const box = await page.locator('[data-layer] > rect').boundingBox()
  if (!box) throw new Error('Missing caption selection')
  const centerX = box.x + box.width / 2
  const centerY = box.y + box.height / 2
  await page.mouse.move(centerX, centerY)
  await page.mouse.down()
  await page.mouse.move(centerX, centerY + 45, { steps: 6 })
  await page.mouse.up()
  expect(parseFloat(await y.inputValue())).toBeGreaterThan(parseFloat(before))
  await expect(radius).toHaveValue(bend)
  await expect(page.locator('[data-crossing]').first()).toBeVisible()
  const svg = page.getByRole('button', { name: 'Export SVG' })
  const pdf = page.getByRole('button', { name: 'Placement PDF' })
  await expect(svg).toBeDisabled()
  await expect(pdf).toBeDisabled()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(y).toHaveValue(before)
  await expect(radius).toHaveValue(bend)
  await expect(svg).toBeEnabled()
  await expect(pdf).toBeEnabled()
})
