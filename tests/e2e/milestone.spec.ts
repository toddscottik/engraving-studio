import { readFile } from 'node:fs/promises'
import { inflateSync } from 'node:zlib'
import { expect, type Page } from '@playwright/test'
import { PDFArray, PDFDocument, PDFRawStream, PrintScaling } from 'pdf-lib'
import reference from '../../references/chainring/template.json' with { type: 'json' }
import { test } from './fixtures'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function setValue(page: Page, label: string, value: number) {
  const field = page.getByLabel(label, { exact: true })
  await field.fill(String(value))
  await field.blur()
}
async function download(page: Page, label: string) {
  const event = page.waitForEvent('download')
  await page.getByText(label, { exact: true }).click()
  return (await event).path()
}

async function verifySheet(file: string) {
  const pdf = await PDFDocument.load(await readFile(file))
  expect(pdf.getPageCount()).toBe(1)
  expect(pdf.catalog.getOrCreateViewerPreferences().getPrintScaling()).toBe(PrintScaling.None)
  const page = pdf.getPage(0)
  const mm = (points: number) => (points * 25.4) / 72
  expect(mm(page.getWidth())).toBeCloseTo(297, 4)
  expect(mm(page.getHeight())).toBeCloseTo(420, 4)
  const contents = page.node.Contents()
  if (!(contents instanceof PDFArray)) throw Error('Missing PDF content')
  const stream = contents
    .asArray()
    .map((ref) => {
      const raw = pdf.context.lookup(ref)
      if (!(raw instanceof PDFRawStream)) throw Error('Missing PDF stream')
      return inflateSync(raw.getContents()).toString()
    })
    .join('\n')
  // Read the downloaded page in points, independently of the editor's placement plan.
  const segments = Array.from(stream.matchAll(/^([\d.]+) ([\d.]+) m\n([\d.]+) ([\d.]+) l$/gm), (m) =>
    m.slice(1).map(Number).map(mm),
  )
  const near = (a: number, b: number) => Math.abs(a - b) < 0.001
  expect(segments.some(([x, y, end, other]) => near(y, other) && near(end - x, 100))).toBe(true)
  const mark = stream
    .split('q\n')
    .filter((block) => block.includes('0 0 0 rg'))
    .at(-1)!
  const matrices = Array.from(mark.matchAll(/^(.+) cm$/gm), (m) => m[1].split(' ').map(Number))
  const [, , , , tx, ty] = matrices[0]
  const [sx, , , sy] = matrices.at(-1)!
  expect(mm(sx)).toBeCloseTo(1, 5)
  expect(mm(sy)).toBeCloseTo(-1, 5)
  const vertices = Array.from(mark.matchAll(/^([-\d.]+) ([-\d.]+) [ml]$/gm), (m) => [
    mm(+m[1] * sx),
    mm(-m[2] * sy),
  ])
  for (const [x, y] of [
    [3, -71.5],
    [21, -71.5],
    [21, -68.5],
    [3, -68.5],
  ]) {
    expect(vertices.some(([a, b]) => near(a, x) && near(b, y))).toBe(true)
  }
  function cross(x: number, y: number, r: number) {
    expect(
      segments.some(([a, b, c, d]) => near(a, x - r) && near(c, x + r) && near(b, y) && near(d, y)),
    ).toBe(true)
    expect(
      segments.some(([a, b, c, d]) => near(a, x) && near(c, x) && near(b, y + r) && near(d, y - r)),
    ).toBe(true)
  }
  cross(mm(tx), mm(ty), 6)
  const {
    fittedCenterPx: [cx, cy],
    estimatedMmPerPixel: scale,
    holeCentersPx,
  } = reference.calibration
  for (const [x, y] of Object.values(holeCentersPx))
    cross(mm(tx) + (x - cx) * scale, mm(ty) - (y - cy) * scale, 3.8)
}

test('milestone 10: correct a stroke over a bolt hole, reopen and verify both downloads', async ({
  page,
  editorUrl,
}) => {
  await page.goto(editorUrl)
  const caption = page.getByLabel('Caption', { exact: true })
  await caption.fill('RIDGE')
  await page.getByText('Arch up', { exact: true }).click()
  await setValue(page, 'Curve radius', 90)
  await page.getByText('Template', { exact: true }).click()
  await setValue(page, 'Inner radius', 40)
  await button(page, 'Add exclusion').click()
  await page.getByRole('menuitem', { name: 'Circle' }).click()
  const hole = await page.locator('[data-hole="0"]').boundingBox()
  if (!hole) throw Error('Missing upper left reference')
  await page.mouse.move(hole.x, hole.y)
  await page.mouse.down()
  await page.mouse.move(hole.x + 24, hole.y)
  await page.mouse.up()
  await button(page, 'Center on nearest reference').click()
  await setValue(page, 'Exclusion diameter', 12)
  await page.getByText('Artwork', { exact: true }).click()
  await page.getByLabel('SVG artwork').setInputFiles({
    name: 'stripe.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" x2="18" y1="0" y2="0" stroke="black" stroke-width="3"/></svg>',
    ),
  })
  await setValue(page, 'Width', 18)
  await setValue(page, 'X position', -31)
  // The centerline clears the 6 mm radius, but the lower stroke edge crosses it.
  await setValue(page, 'Y position', -52.5)
  await expect(page.locator('[data-crossing]').first()).toBeVisible()
  for (const name of ['Export SVG', 'Placement PDF']) await expect(button(page, name)).toBeDisabled()
  await setValue(page, 'X position', 12)
  await setValue(page, 'Y position', -70)
  await expect(page.locator('[data-crossing]')).toHaveCount(0)
  const original = await readFile(await download(page, 'Export SVG'), 'utf8')
  await button(page, 'Project').click()
  const project = await download(page, 'Save project')
  await page.reload()
  await expect(caption).toHaveValue('ALPINE CLUB')
  await page.getByLabel('Project file').setInputFiles(project)
  await expect(button(page, 'RIDGE')).toBeVisible()
  await page.getByText('Template', { exact: true }).click()
  await expect(page.getByLabel('Inner radius')).toHaveValue('40 mm')
  await button(page, '1. Circle').click()
  await expect(page.getByLabel('Exclusion diameter')).toHaveValue('12 mm')
  await page.getByText('Artwork', { exact: true }).click()
  await button(page, 'RIDGE').click()
  await expect(caption).toBeEditable()
  await expect(page.getByLabel('Curve radius')).toHaveValue('90 mm')
  await button(page, 'Zoom in').click()
  const svg = await readFile(await download(page, 'Export SVG'), 'utf8')
  expect(svg).toBe(original)
  expect(svg).toContain('width="304.64mm" height="304.64mm" viewBox="-152.32 -153.82416 304.64 304.64"')
  const bounds = await page.evaluate((xml) => {
    const doc = new DOMParser().parseFromString(xml, 'image/svg+xml')
    const path = doc.querySelector('path:last-child')!
    const container = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    document.body.append(container)
    container.append(path)
    const { x, y, width, height } = (path as SVGPathElement).getBBox()
    container.remove()
    return [x, y, width, height]
  }, svg)
  const expected = [3, -71.5, 18, 3]
  bounds.forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThan(0.001))
  await verifySheet(await download(page, 'Placement PDF'))
})
