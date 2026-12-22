import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './fixtures'

const template = JSON.parse(readFileSync('references/chainring/template.json', 'utf8')) as {
  calibration: {
    nominalDiameterMm: number
    holeCentersPx: Record<string, [number, number]>
  }
  imageSizePx: [number, number]
}
const holePixels = Object.values(template.calibration.holeCentersPx)

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true })
}
function label(page: Page, name: string) {
  return page.getByLabel(name, { exact: true })
}
async function setValue(page: Page, name: string, value: number) {
  const field = label(page, name)
  await field.fill(String(value))
  await field.blur()
}
async function center(target: Locator) {
  await expect(target).toBeVisible()
  const box = await target.boundingBox()
  if (!box) throw new Error('Missing target')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}
async function downloadButton(page: Page, name: string) {
  const saving = page.waitForEvent('download')
  await button(page, name).click()
  return (await saving).path()
}
async function readJson(path: string) {
  return JSON.parse(await readFile(path, 'utf8'))
}
async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 4 })
  await page.mouse.up()
}
async function clickPhotoPixels(page: Page, pixels: [number, number][]) {
  const canvas = page.getByLabel('Engraving canvas')
  const coords = await canvas.evaluate(
    (svg, { pixels, imageSize }) => {
      const matrix = (svg as SVGSVGElement).getScreenCTM()
      if (!matrix) throw new Error('Missing canvas transform')
      const image = svg.querySelector('image')
      if (!image) throw new Error('Missing canvas photo')
      const x = Number(image.getAttribute('x'))
      const y = Number(image.getAttribute('y'))
      const width = Number(image.getAttribute('width'))
      const height = Number(image.getAttribute('height'))
      return pixels.map(([px, py]) => {
        const point = new DOMPoint(x + (px / imageSize[0]) * width, y + (py / imageSize[1]) * height)
        const screen = point.matrixTransform(matrix)
        return [screen.x, screen.y] as [number, number]
      })
    },
    { pixels, imageSize: template.imageSizePx },
  )
  for (const [x, y] of coords) await page.mouse.click(x, y)
}

test('merchant authoring round-trips the 110 mm chainring, settings, review and personal use', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  await page.goto(editorUrl)
  await expect(label(page, 'Caption')).toHaveValue('ALPINE CLUB')

  // Build the shared geometry from the bundled chainring illustration rasterized as the
  // tests/fixtures/chainring.png fixture and calibration points recorded from the original photo.
  await page.getByText('Template', { exact: true }).click()
  await label(page, 'Reference photo').setInputFiles('tests/fixtures/chainring.png')
  await expect(page.getByText('Unscaled draft', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'chainring.png', exact: true })).toBeVisible()
  await page.getByText('Four on circle', { exact: true }).click()
  await label(page, 'Circle diameter').fill(String(template.calibration.nominalDiameterMm))
  await button(page, 'Mark reference points').click()
  await clickPhotoPixels(page, holePixels)
  await button(page, 'Set scale').click()
  await page.getByText('Photo calibration', { exact: true }).click()
  await expect(page.getByText('Circle diameter · 110 mm', { exact: true })).toBeVisible()

  await button(page, 'Ring sector').click()
  await setValue(page, 'Inner radius', 70)
  await setValue(page, 'Outer radius', 100)
  await setValue(page, 'Rotation', 0)
  await setValue(page, 'Sweep', 120)

  for (let index = 0; index < 2; index++) {
    await button(page, 'Add exclusion').click()
    await page.getByRole('menuitem', { name: 'Circle', exact: true }).click()
    const start = await center(page.getByLabel('Engraving canvas'))
    await drag(page, start.x, start.y, 16, 0)
    await setValue(page, 'Exclusion diameter', 8)
    if (index === 0) {
      await setValue(page, 'Exclusion center X', 0)
      await setValue(page, 'Exclusion center Y', -55)
    } else {
      await setValue(page, 'Exclusion center X', 55)
      await setValue(page, 'Exclusion center Y', 0)
    }
  }
  await setValue(page, 'Edge clearance', 0.5)

  await page.getByText('Artwork', { exact: true }).click()
  await button(page, 'Add text').click()
  await label(page, 'Caption').fill('ALPINE CLUB')
  await page.getByText('Arch up', { exact: true }).click()
  await setValue(page, 'Curve radius', 85)
  await setValue(page, 'Text size', 10)
  await setValue(page, 'Letter spacing', 0.4)
  await setValue(page, 'X position', 0)
  await setValue(page, 'Y position', -85)

  await label(page, 'SVG artwork').setInputFiles({
    name: 'mark.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="18" height="3"/></svg>'),
  })
  await setValue(page, 'Width', 18)
  await expect(label(page, 'Height')).toHaveValue('3 mm')
  await setValue(page, 'X position', 0)
  await setValue(page, 'Y position', -95)

  // Keep the optional marking field as an advisory machine check.
  await button(page, 'Set up').click()
  await label(page, 'Field width').fill('20')
  await label(page, 'Field height').fill('10')
  await button(page, 'Add field').click()
  await page.getByText('Fixed setup', { exact: true }).click()
  await label(page, 'Field width').fill('20')
  await label(page, 'Field width').blur()
  await label(page, 'Field height').fill('10')
  await label(page, 'Field height').blur()
  await label(page, 'Center X').fill('0')
  await label(page, 'Center X').blur()
  await label(page, 'Center Y').fill('-85')
  await label(page, 'Center Y').blur()
  await button(page, 'Done').click()

  // Configure the local merchant preset in the Merchant inspector.
  await page.getByText('Merchant', { exact: true }).click()
  await button(page, 'Start from this design').click()
  await expect(page.locator('.merchant-layer')).toHaveCount(2)
  const captionCard = page.locator('.merchant-layer').filter({ hasText: 'ALPINE CLUB' })
  const markCard = page.locator('.merchant-layer').filter({ hasText: 'mark.svg' })
  await expect(captionCard.getByRole('checkbox', { name: 'Move', exact: true })).not.toBeChecked()
  await expect(captionCard.getByRole('checkbox', { name: 'Rotate', exact: true })).not.toBeChecked()
  await expect(captionCard.getByRole('checkbox', { name: 'Resize', exact: true })).not.toBeChecked()
  await expect(captionCard.getByRole('checkbox', { name: 'Bend', exact: true })).not.toBeChecked()
  await expect(captionCard.getByRole('checkbox', { name: 'Required wording', exact: true })).not.toBeChecked()
  await expect(captionCard.getByLabel('Maximum length', { exact: true })).toHaveValue('128')
  await expect(markCard.getByLabel('Role', { exact: true })).toHaveValue('fixed')

  await captionCard.getByRole('checkbox', { name: 'Move', exact: true }).check()
  await captionCard.getByRole('checkbox', { name: 'Bend', exact: true }).check()
  await captionCard.getByRole('checkbox', { name: 'Required wording', exact: true }).check()
  await captionCard.getByLabel('Maximum length', { exact: true }).fill('18')
  for (const font of ['Inter', 'Oswald', 'Roboto Slab'])
    await captionCard.getByRole('checkbox', { name: font, exact: true }).check()

  await label(page, 'Variant ID').fill('pass-quest-56t-aero')
  await label(page, 'Variant name').fill('PASS QUEST 56T four-bolt AERO')
  await label(page, 'Face ID').fill('pictured-front')
  await label(page, 'Face name').fill('Pictured face')

  const finishes = [
    { name: 'Satin silver', id: 'satin', color: '#A9B4C0' },
    { name: 'Black oxide', id: 'black', color: '#111111' },
  ]
  for (const [index, finish] of finishes.entries()) {
    await button(page, 'Add finish').click()
    const row = page.locator('[data-finish-row]').nth(index)
    await row.getByLabel('Finish name', { exact: true }).fill(finish.name)
    await row.getByLabel('Finish ID', { exact: true }).fill(finish.id)
    await row.getByLabel('Finish color', { exact: true }).fill(finish.color)
  }
  await label(page, 'Draft selected finish').selectOption('satin')

  const provenance = [
    {
      key: 'boltCircleDiameter',
      basis: 'published-specification',
      source: 'PASS QUEST 56T 110 BCD product listing',
      note: 'Nominal 110 mm bolt-circle diameter',
    },
    {
      key: 'imageScale',
      basis: 'photo-estimate',
      source: '',
      note: 'Circle fit to the four photographed hole centers, about 0.1904 mm/px',
    },
    {
      key: 'allowedRegion',
      basis: 'user-chosen',
      source: '',
      note: 'Merchant-selected ring sector 70–100 mm from −60° to +60°',
    },
    {
      key: 'captionBaselineRadius',
      basis: 'user-chosen',
      source: '',
      note: '85 mm baseline radius',
    },
    {
      key: 'clearance',
      basis: 'user-chosen',
      source: '',
      note: '0.5 mm edge clearance',
    },
  ]
  for (const [index, rowValue] of provenance.entries()) {
    await button(page, 'Add provenance').click()
    const row = page.locator('[data-provenance-row]').nth(index)
    await row.getByLabel('Dimension', { exact: true }).fill(rowValue.key)
    await row.getByLabel('Basis', { exact: true }).selectOption(rowValue.basis)
    if (rowValue.source) await row.getByLabel('Source', { exact: true }).fill(rowValue.source)
    if (rowValue.note) await row.getByLabel('Note', { exact: true }).fill(rowValue.note)
  }

  const draftPath = await downloadButton(page, 'Save merchant draft')
  const draft = await readJson(draftPath)
  expect(draft.kind).toBe('merchant-draft')
  expect(draft.version).toBe(1)
  expect(draft.units).toBe('mm')
  expect(draft.variant).toEqual({
    id: 'pass-quest-56t-aero',
    name: 'PASS QUEST 56T four-bolt AERO',
  })
  expect(draft.face).toEqual({ id: 'pictured-front', name: 'Pictured face' })
  expect(draft.surface.photo).toMatchObject({ name: 'chainring.png', width: 1600, height: 1600 })
  expect(draft.surface.photo.src).toBe(
    'data:image/png;base64,' + (await readFile('tests/fixtures/chainring.png')).toString('base64'),
  )
  expect(draft.surface.reference.pixels).toHaveLength(4)
  for (const [index, expected] of holePixels.entries()) {
    expect(Math.abs(draft.surface.reference.pixels[index].x - expected[0])).toBeLessThan(2)
    expect(Math.abs(draft.surface.reference.pixels[index].y - expected[1])).toBeLessThan(2)
  }
  expect(draft.surface.reference.mm).toBe(template.calibration.nominalDiameterMm)
  expect(draft.surface.boundary).toBeUndefined()
  expect(draft.sector).toEqual({ inner: 70, outer: 100, angle: 0, sweep: 120 })
  expect(draft.surface.exclusions).toHaveLength(2)
  for (const exclusion of draft.surface.exclusions) {
    expect(exclusion.kind).toBe('Circle')
    const diameter =
      Math.hypot(
        exclusion.points[1].x - exclusion.points[0].x,
        exclusion.points[1].y - exclusion.points[0].y,
      ) * 2
    expect(diameter).toBeCloseTo(8, 1)
  }
  expect(draft.surface.exclusions[0].points[0].x).toBeCloseTo(0, 1)
  expect(draft.surface.exclusions[0].points[0].y).toBeCloseTo(-55, 1)
  expect(draft.surface.exclusions[1].points[0].x).toBeCloseTo(55, 1)
  expect(draft.surface.exclusions[1].points[0].y).toBeCloseTo(0, 1)
  expect(draft.surface.clearance).toBe(0.5)
  expect(draft.markingField).toEqual({ x: 0, y: -85, width: 20, height: 10, mode: 'fixed' })
  expect(draft.startingLayers).toHaveLength(1)
  const started = draft.startingLayers[0]
  expect(started.layer).toMatchObject({
    id: expect.any(String),
    type: 'text',
    text: 'ALPINE CLUB',
    curved: true,
    direction: 'up',
    radius: 85,
    size: 10,
    spacing: 0.4,
    x: 0,
    y: -85,
  })
  expect(started.permissions).toEqual({ move: true, rotate: false, resize: false, bend: true })
  expect(started.caption).toEqual({
    required: true,
    maxLength: 18,
    fonts: ['Inter', 'Oswald', 'Roboto Slab'],
  })
  expect(draft.fixedArt).toHaveLength(1)
  expect(draft.fixedArt[0]).toMatchObject({ type: 'svg', name: 'mark.svg', x: 0, y: -95 })
  expect(draft.finishes).toEqual([
    { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
    { id: 'black', name: 'Black oxide', color: '#111111' },
  ])
  expect(draft.provenance).toEqual({
    boltCircleDiameter: {
      basis: 'published-specification',
      source: 'PASS QUEST 56T 110 BCD product listing',
      note: 'Nominal 110 mm bolt-circle diameter',
    },
    imageScale: {
      basis: 'photo-estimate',
      note: 'Circle fit to the four photographed hole centers, about 0.1904 mm/px',
    },
    allowedRegion: {
      basis: 'user-chosen',
      note: 'Merchant-selected ring sector 70–100 mm from −60° to +60°',
    },
    captionBaselineRadius: { basis: 'user-chosen', note: '85 mm baseline radius' },
    clearance: { basis: 'user-chosen', note: '0.5 mm edge clearance' },
  })

  // Copy to an isolated variant, rename only the copy, then review it.
  await button(page, 'Copy to variant').click()
  const eligibility = page.locator('.merchant-eligibility')
  const reviewTarget = page.locator('[data-review-target]')
  await expect(eligibility).toHaveAttribute('data-eligible', 'false')
  await expect(eligibility.locator('strong')).toHaveText('Not eligible')
  await expect(eligibility.getByText('Review this variant before publishing.', { exact: true })).toBeVisible()
  await expect(
    eligibility.getByText('The example does not fit the saved marking field as one setup.', {
      exact: true,
    }),
  ).toBeVisible()

  await label(page, 'Copy variant ID').fill('pass-quest-56t-aero-satin')
  await label(page, 'Copy variant name').fill('PASS QUEST 56T Satin AERO')
  await expect(label(page, 'Variant ID')).toHaveValue('pass-quest-56t-aero')
  await expect(label(page, 'Variant name')).toHaveValue('PASS QUEST 56T four-bolt AERO')
  await expect(reviewTarget).toContainText('PASS QUEST 56T Satin AERO')
  await expect(reviewTarget).toContainText('Satin silver')

  await label(page, 'Reviewer name').fill('Mia')
  await label(page, 'Review note').fill('Checked against the photo')
  await button(page, 'Mark reviewed').click()
  await expect(eligibility).toHaveAttribute('data-eligible', 'true')
  await expect(eligibility.locator('strong')).toHaveText('Eligible')
  await expect(page.locator('.merchant-review-state')).toHaveAttribute('data-review-status', 'reviewed')

  await label(page, 'Variant copy finish').selectOption('black')
  await expect(eligibility).toHaveAttribute('data-eligible', 'false')
  await expect(page.locator('.merchant-review-state')).toHaveAttribute('data-review-status', 'stale')
  await expect(label(page, 'Draft selected finish')).toHaveValue('satin')
  await expect(reviewTarget).toContainText('Black oxide')
  await expect(
    eligibility
      .getByText('This variant changed after review. Review it again before publishing.', {
        exact: true,
      })
      .first(),
  ).toBeVisible()
  await label(page, 'Variant copy finish').selectOption('satin')
  await expect(eligibility).toHaveAttribute('data-eligible', 'true')
  await expect(eligibility.locator('strong')).toHaveText('Eligible')
  await expect(page.locator('.merchant-review-state')).toHaveAttribute('data-review-status', 'reviewed')
  await expect(reviewTarget).toContainText('Satin silver')

  // Source draft edits and finish choices stay isolated from the reviewed copy.
  const firstFinishRow = page.locator('[data-finish-row]').first()
  await firstFinishRow.getByLabel('Finish name', { exact: true }).fill('Satin draft')
  await label(page, 'Draft selected finish').selectOption('black')
  await expect(label(page, 'Variant copy finish')).toHaveValue('satin')
  await expect(label(page, 'Variant copy finish').locator('option[value="satin"]')).toHaveText('Satin silver')
  await expect(eligibility).toHaveAttribute('data-eligible', 'true')
  await expect(reviewTarget).toContainText('Satin silver')

  const variantPath = await downloadButton(page, 'Save merchant variant')
  const variant = await readJson(variantPath)
  expect(variant.kind).toBe('merchant-variant')
  expect(variant.version).toBe(1)
  expect(variant.units).toBe('mm')
  expect(variant.finishId).toBe('satin')
  expect(variant.review).toMatchObject({
    status: 'reviewed',
    by: 'Mia',
    note: 'Checked against the photo',
  })
  expect(variant.review.fingerprint).toMatch(/^[0-9a-f]{16}$/)
  expect(variant.preset.variant).toEqual({
    id: 'pass-quest-56t-aero-satin',
    name: 'PASS QUEST 56T Satin AERO',
  })
  expect(variant.preset.surface.exclusions).toHaveLength(2)
  expect(variant.preset.surface.clearance).toBe(0.5)
  expect(variant.preset.sector).toEqual({ inner: 70, outer: 100, angle: 0, sweep: 120 })
  expect(variant.preset.startingLayers[0].caption).toEqual({
    required: true,
    maxLength: 18,
    fonts: ['Inter', 'Oswald', 'Roboto Slab'],
  })
  expect(variant.preset.finishes).toEqual([
    { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
    { id: 'black', name: 'Black oxide', color: '#111111' },
  ])
  expect(Object.keys(variant.preset.provenance)).toHaveLength(5)

  // Save a personal project from the same geometry before reopening the variant.
  await page.getByText('Artwork', { exact: true }).click()
  await button(page, 'Project').click()
  const savingProject = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Save project', exact: true }).click()
  const projectPath = await (await savingProject).path()
  const personal = await readJson(projectPath)
  expect(personal.template).toBe('photo')
  expect(personal.design.surface.reference.mm).toBe(110)
  expect(personal.design.surface.exclusions).toHaveLength(2)
  expect(personal.design.markingField).toEqual({ x: 0, y: -85, width: 20, height: 10, mode: 'fixed' })
  expect('finishes' in personal).toBe(false)
  expect('provenance' in personal.design).toBe(false)

  // Reopen the saved variant in a fresh session through the Project menu.
  await page.reload()
  await expect(label(page, 'Caption')).toHaveValue('ALPINE CLUB')
  await button(page, 'Project').click()
  const choosingVariant = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'Open merchant file', exact: true }).click()
  await (await choosingVariant).setFiles(variantPath)

  await expect(label(page, 'Variant ID')).toHaveValue('pass-quest-56t-aero-satin')
  await expect(label(page, 'Variant name')).toHaveValue('PASS QUEST 56T Satin AERO')
  await expect(label(page, 'Face ID')).toHaveValue('pictured-front')
  await expect(label(page, 'Face name')).toHaveValue('Pictured face')
  await expect(page.locator('[data-finish-row]')).toHaveCount(2)
  await expect(page.locator('[data-finish-row]').nth(0).getByLabel('Finish ID', { exact: true })).toHaveValue(
    'satin',
  )
  await expect(
    page.locator('[data-finish-row]').nth(1).getByLabel('Finish name', { exact: true }),
  ).toHaveValue('Black oxide')
  await expect(label(page, 'Draft selected finish')).toHaveValue('satin')
  await expect(label(page, 'Variant copy finish')).toHaveValue('satin')
  await expect(page.locator('[data-review-target]')).toContainText('PASS QUEST 56T Satin AERO')
  await expect(page.locator('[data-review-target]')).toContainText('Satin silver')
  await expect(button(page, 'Undo')).toBeDisabled()
  await expect(button(page, 'Redo')).toBeDisabled()
  await expect(page.locator('[data-provenance-row]')).toHaveCount(5)
  await expect(page.locator('[data-provenance-row]').nth(0).getByLabel('Basis', { exact: true })).toHaveValue(
    'published-specification',
  )
  const reopenedCaptionCard = page.locator('.merchant-layer').filter({ hasText: 'ALPINE CLUB' })
  await expect(reopenedCaptionCard.getByRole('checkbox', { name: 'Move', exact: true })).toBeChecked()
  await expect(reopenedCaptionCard.getByRole('checkbox', { name: 'Bend', exact: true })).toBeChecked()
  await expect(reopenedCaptionCard.getByRole('checkbox', { name: 'Rotate', exact: true })).not.toBeChecked()
  await expect(label(page, 'Copy variant ID')).toHaveValue('pass-quest-56t-aero-satin')
  await expect(page.locator('.merchant-review-state')).toHaveAttribute('data-review-status', 'reviewed')
  await expect(page.locator('.merchant-review-state')).toContainText('Reviewed by Mia')
  await expect(eligibility).toHaveAttribute('data-eligible', 'true')
  await expect(eligibility.locator('strong')).toHaveText('Eligible')
  await expect(
    eligibility.getByText('The example does not fit the saved marking field as one setup.', {
      exact: true,
    }),
  ).toBeVisible()

  const resavedVariantPath = await downloadButton(page, 'Save merchant variant')
  expect(await readJson(resavedVariantPath)).toEqual(variant)

  // The physical geometry and calibration are restored in the existing inspectors.
  await page.getByText('Template', { exact: true }).click()
  await page.getByText('Photo calibration', { exact: true }).click()
  await expect(page.getByText('Circle diameter · 110 mm', { exact: true })).toBeVisible()
  await expect(label(page, 'Inner radius')).toHaveValue('70 mm')
  await expect(label(page, 'Outer radius')).toHaveValue('100 mm')
  await expect(label(page, 'Sweep')).toHaveValue('120°')
  await expect(page.locator('.exclusion')).toHaveCount(2)
  await button(page, '1. Circle').click()
  await expect(label(page, 'Exclusion diameter')).toHaveValue('8 mm')
  await expect(label(page, 'Exclusion center X')).toHaveValue('0 mm')
  await expect(label(page, 'Exclusion center Y')).toHaveValue('-55 mm')
  await button(page, '2. Circle').click()
  await expect(label(page, 'Exclusion center X')).toHaveValue('55 mm')
  await expect(label(page, 'Edge clearance')).toHaveValue('0.5 mm')

  await page.getByText('Artwork', { exact: true }).click()
  await button(page, 'ALPINE CLUB').click()
  await expect(label(page, 'Caption')).toHaveValue('ALPINE CLUB')
  await expect(label(page, 'Curve radius')).toHaveValue('85 mm')
  await expect(label(page, 'Y position')).toHaveValue('-85 mm')
  await button(page, 'mark.svg').click()
  await expect(label(page, 'Width')).toHaveValue('18 mm')
  await expect(label(page, 'Height')).toHaveValue('3 mm')
  await expect(label(page, 'X position')).toHaveValue('0 mm')
  await expect(label(page, 'Y position')).toHaveValue('-95 mm')
  await button(page, 'Edit field').click()
  await expect(label(page, 'Field width')).toHaveValue('20 mm')
  await expect(label(page, 'Field height')).toHaveValue('10 mm')
  await expect(label(page, 'Center X')).toHaveValue('0 mm')
  await expect(label(page, 'Center Y')).toHaveValue('-85 mm')
  await button(page, 'Done').click()

  // Opening a personal project while merchant state is active replaces the document
  // and clears both the merchant authoring state and undo history.
  await button(page, 'Project').click()
  const choosingProject = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'Open project', exact: true }).click()
  await (await choosingProject).setFiles(projectPath)
  await button(page, 'ALPINE CLUB').click()
  await expect(label(page, 'Caption')).toHaveValue('ALPINE CLUB')
  await expect(button(page, 'Export SVG')).toBeEnabled()
  await expect(button(page, 'Undo')).toBeDisabled()
  await expect(button(page, 'Redo')).toBeDisabled()
  await page.getByText('Merchant', { exact: true }).click()
  await expect(button(page, 'Start from this design')).toBeVisible()
  await expect(page.getByText('Merchant preset', { exact: true })).toBeVisible()
  await expect(button(page, 'Save merchant draft')).toHaveCount(0)
})

test('personal use is untouched and incomplete local merchant files reopen with visible blockers', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  await page.goto(editorUrl)
  await expect(label(page, 'Caption')).toHaveValue('ALPINE CLUB')
  await expect(button(page, 'Export SVG')).toBeEnabled()
  await expect(label(page, 'Caption')).toBeEditable()

  // Discover merchant authoring from the Project menu.
  await button(page, 'Project').click()
  await page.getByRole('menuitem', { name: 'Merchant authoring', exact: true }).click()
  await expect(button(page, 'Start from this design')).toBeVisible()
  await expect(button(page, 'Open merchant file')).toBeVisible()

  // A minimal local draft needs no photo, account or machine profile to open.
  await label(page, 'Merchant file').setInputFiles({
    name: 'minimal.merchant-draft.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ kind: 'merchant-draft', version: 1, units: 'mm' })),
  })
  await expect(button(page, 'Save merchant draft')).toBeEnabled()
  await expect(page.getByText('Add artwork in Artwork or Template first.', { exact: true })).toBeVisible()
  await expect(page.locator('.merchant-layer')).toHaveCount(0)
  await expect(label(page, 'Variant ID')).toHaveValue('')

  await button(page, 'Copy to variant').click()
  const eligibility = page.locator('.merchant-eligibility')
  await expect(eligibility).toHaveAttribute('data-eligible', 'false')
  await expect(eligibility.locator('strong')).toHaveText('Not eligible')
  for (const message of [
    'Mark the engraving area before publishing.',
    'Add example artwork before publishing.',
    'Name the variant before publishing.',
    'Choose a finish for the published variant.',
    'Review this variant before publishing.',
  ])
    await expect(eligibility.getByText(message, { exact: true })).toBeVisible()
  const advisories = eligibility.getByRole('list', { name: 'Eligibility advisories' })
  await expect(
    advisories.getByText('No marking field is set; machine fit is unknown.', { exact: true }),
  ).toBeVisible()
  await expect(page.locator('.merchant-review-state')).toHaveAttribute('data-review-status', 'unreviewed')

  const variantPath = await downloadButton(page, 'Save merchant variant')
  const variant = await readJson(variantPath)
  expect(variant.kind).toBe('merchant-variant')
  expect(variant.finishId).toBe('')
  expect(variant.review).toEqual({ status: 'unreviewed' })
  expect(variant.preset).toMatchObject({
    kind: 'merchant-draft',
    version: 1,
    units: 'mm',
    variant: { id: '', name: '' },
    startingLayers: [],
    fixedArt: [],
    finishes: [],
    provenance: {},
  })
  expect(variant.preset.surface.boundary).toBeNull()
  expect(variant.preset.sector).toBeUndefined()

  const draftPath = await downloadButton(page, 'Save merchant draft')
  const draft = await readJson(draftPath)
  expect(draft.kind).toBe('merchant-draft')
  expect(draft.units).toBe('mm')
  expect(draft.variant).toEqual({ id: '', name: '' })
  expect(draft.startingLayers).toEqual([])
  expect(draft.fixedArt).toEqual([])
  expect(draft.finishes).toEqual([])
  expect(draft.provenance).toEqual({})
  expect(draft.surface.boundary).toBeNull()
  expect(draft.sector).toBeUndefined()

  // Both incomplete files reopen offline and keep their visible blockers.
  await page.reload()
  await expect(label(page, 'Caption')).toHaveValue('ALPINE CLUB')
  await label(page, 'Merchant file').setInputFiles(draftPath)
  await expect(button(page, 'Save merchant draft')).toBeEnabled()
  await expect(page.locator('.merchant-layer')).toHaveCount(0)
  await expect(label(page, 'Variant ID')).toHaveValue('')

  await label(page, 'Merchant file').setInputFiles(variantPath)
  await expect(eligibility).toHaveAttribute('data-eligible', 'false')
  await expect(eligibility.locator('strong')).toHaveText('Not eligible')
  await expect(
    eligibility.getByText('Mark the engraving area before publishing.', { exact: true }),
  ).toBeVisible()
  await expect(
    eligibility.getByText('No marking field is set; machine fit is unknown.', { exact: true }),
  ).toBeVisible()
  await expect(label(page, 'Draft selected finish')).toHaveValue('')
  await expect(label(page, 'Variant copy finish')).toHaveValue('')
  await expect(page.locator('[data-review-target]')).toContainText('No finish selected')
  await expect(page.locator('.merchant-review-state')).toHaveAttribute('data-review-status', 'unreviewed')
  await expect(button(page, 'Save merchant variant')).toBeEnabled()
})

test('starting a merchant draft clears personal undo and redo history', async ({ page, editorUrl }) => {
  await page.goto(editorUrl)
  await label(page, 'Reference photo').setInputFiles('tests/fixtures/blank.png')
  await expect(page.getByRole('heading', { name: 'blank.png', exact: true })).toBeVisible()
  await button(page, 'Ring sector').click()
  await button(page, 'Undo').click()
  await page.getByText('Merchant', { exact: true }).click()
  await expect(button(page, 'Undo')).toBeEnabled()
  await expect(button(page, 'Redo')).toBeEnabled()
  await button(page, 'Start from this design').click()
  await label(page, 'Variant ID').fill('photo-only')
  await expect(button(page, 'Undo')).toBeDisabled()
  await expect(button(page, 'Redo')).toBeDisabled()
  await page.getByText('Template', { exact: true }).click()
  await expect(page.getByRole('heading', { name: 'blank.png', exact: true })).toBeVisible()
})

test('restoring the example while merchant authoring is active clears merchant state and history', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  await page.goto(editorUrl)
  await label(page, 'Reference photo').setInputFiles('tests/fixtures/blank.png')
  await expect(page.getByRole('heading', { name: 'blank.png', exact: true })).toBeVisible()
  await button(page, 'Ring sector').click()
  await expect(button(page, 'Undo')).toBeEnabled()
  await page.getByText('Merchant', { exact: true }).click()
  await button(page, 'Start from this design').click()
  await label(page, 'Variant ID').fill('local-draft')
  await page.getByText('Template', { exact: true }).click()
  await button(page, 'Use example').click()
  await expect(page.getByRole('heading', { name: 'Aero chainring', exact: true })).toBeVisible()
  await expect(button(page, 'Undo')).toBeDisabled()
  await expect(button(page, 'Redo')).toBeDisabled()
  await page.getByText('Merchant', { exact: true }).click()
  await expect(button(page, 'Start from this design')).toBeVisible()
  await expect(button(page, 'Save merchant draft')).toHaveCount(0)
})

test('failed photo decoding keeps merchant state while a successful replacement clears it', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  await page.goto(editorUrl)

  // Start a local merchant draft and make a geometry edit so history is nonempty.
  await page.getByText('Merchant', { exact: true }).click()
  await button(page, 'Start from this design').click()
  await label(page, 'Variant ID').fill('unsaved-local-draft')
  await button(page, 'Add finish').click()
  const finishRow = page.locator('[data-finish-row]').first()
  await finishRow.getByLabel('Finish name', { exact: true }).fill('Draft gold')
  await finishRow.getByLabel('Finish ID', { exact: true }).fill('gold')
  await finishRow.getByLabel('Finish color', { exact: true }).fill('#C9A227')
  await label(page, 'Draft selected finish').selectOption('gold')
  await button(page, 'Copy to variant').click()
  await label(page, 'Copy variant name').fill('Unsaved copy')
  await label(page, 'Variant copy finish').selectOption('gold')

  await page.getByText('Template', { exact: true }).click()
  await setValue(page, 'Inner radius', 75)
  await expect(button(page, 'Undo')).toBeEnabled()
  await page.getByText('Merchant', { exact: true }).click()
  await expect(label(page, 'Variant ID')).toHaveValue('unsaved-local-draft')

  // A corrupt image file fails decoding without clearing the active draft, copy or history.
  await label(page, 'Reference photo').setInputFiles({
    name: 'broken.png',
    mimeType: 'image/png',
    buffer: Buffer.from('not an image'),
  })
  await expect(page.getByText('Open a valid PNG, JPEG or WebP photo.', { exact: true })).toBeVisible()
  await page.getByText('Merchant', { exact: true }).click()
  await expect(label(page, 'Variant ID')).toHaveValue('unsaved-local-draft')
  await expect(
    page.locator('[data-finish-row]').first().getByLabel('Finish name', { exact: true }),
  ).toHaveValue('Draft gold')
  await expect(label(page, 'Draft selected finish')).toHaveValue('gold')
  await expect(label(page, 'Copy variant name')).toHaveValue('Unsaved copy')
  await expect(label(page, 'Variant copy finish')).toHaveValue('gold')
  await expect(button(page, 'Undo')).toBeEnabled()

  // A valid replacement starts a new document and clears both history and merchant state.
  await label(page, 'Reference photo').setInputFiles('tests/fixtures/blank.png')
  await expect(page.getByText('Unscaled draft', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'blank.png', exact: true })).toBeVisible()
  await expect(button(page, 'Undo')).toBeDisabled()
  await expect(button(page, 'Redo')).toBeDisabled()
  await page.getByText('Merchant', { exact: true }).click()
  await expect(button(page, 'Start from this design')).toBeVisible()
  await expect(page.getByText('Merchant preset', { exact: true })).toBeVisible()
  await expect(button(page, 'Save merchant draft')).toHaveCount(0)
})
