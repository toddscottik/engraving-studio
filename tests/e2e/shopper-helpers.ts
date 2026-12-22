import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { expect, type Locator, type Page } from '@playwright/test'
import type { Artwork, Caption, FontName, Layer } from '../../src/geometry/geometry.ts'
import type {
  CaptionRules,
  LayerPermissions,
  MerchantDraft,
  StartingLayer,
} from '../../src/merchant/draft.ts'

type Scope = Page | Locator

const template = JSON.parse(readFileSync('references/chainring/template.json', 'utf8')) as {
  calibration: {
    holeCentersPx: Record<string, [number, number]>
    nominalDiameterMm: number
  }
}
const holePixels = Object.values(template.calibration.holeCentersPx)

const photoCache = new Map<string, NonNullable<MerchantDraft['surface']['photo']>>()

export function fixturePhoto(name: 'blank.png' | 'chainring.png') {
  const cached = photoCache.get(name)
  if (cached) return structuredClone(cached)
  const bytes = readFileSync(`tests/fixtures/${name}`)
  const photo = {
    name,
    src: 'data:image/png;base64,' + bytes.toString('base64'),
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  }
  photoCache.set(name, photo)
  return structuredClone(photo)
}

export function calibratedSurface(
  image: 'blank.png' | 'chainring.png' = 'blank.png',
): MerchantDraft['surface'] {
  return {
    photo: fixturePhoto(image),
    reference: {
      pixels: holePixels.map(([x, y]) => ({ x, y })),
      mm: template.calibration.nominalDiameterMm,
    },
    exclusions: [],
    clearance: 0,
  }
}

export function permissions(overrides: Partial<LayerPermissions> = {}): LayerPermissions {
  return { move: false, rotate: false, resize: false, bend: false, ...overrides }
}

export function captionRules(maxLength = 32, fonts: FontName[] = ['Inter']): CaptionRules {
  return { required: false, maxLength, fonts }
}

export function captionLayer(id: string, overrides: Partial<Caption> = {}): Caption {
  return {
    id,
    type: 'text',
    text: 'ALPINE CLUB',
    color: '#F8F9FA',
    x: 0,
    y: -85,
    rotation: 0,
    size: 10,
    font: 'Inter',
    spacing: 0.4,
    curved: false,
    direction: 'up',
    radius: 85,
    ...overrides,
  }
}

export function svgLayer(id: string, overrides: Partial<Artwork> = {}): Artwork {
  return {
    id,
    type: 'svg',
    name: 'Mark',
    color: '#E6B46F',
    x: 0,
    y: -72,
    rotation: 0,
    scale: 1,
    paths: ['M-12 -3H12V3H-12Z'],
    ...overrides,
  }
}

export function starting(
  layer: Layer,
  allowed: LayerPermissions = permissions(),
  caption?: CaptionRules,
): StartingLayer {
  return {
    layer,
    permissions: { ...allowed },
    ...(caption ? { caption: { ...caption, fonts: [...caption.fonts] } } : {}),
  }
}

export function merchantDraft(overrides: Partial<MerchantDraft> = {}): MerchantDraft {
  return {
    kind: 'merchant-draft',
    version: 1,
    units: 'mm',
    variant: { id: 'shopper-56t', name: 'Shopper 56T' },
    face: { id: 'pictured-front', name: 'Pictured face' },
    surface: calibratedSurface(),
    sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
    markingField: { x: 0, y: 0, width: 200, height: 200, mode: 'fixed' },
    startingLayers: [],
    fixedArt: [],
    finishes: [],
    provenance: {},
    ...overrides,
  }
}

export const button = (scope: Scope, name: string) => scope.getByRole('button', { name, exact: true })
export const label = (scope: Scope, name: string) => scope.getByLabel(name, { exact: true })

export const editorHistoryButton = (page: Page, name: 'Undo' | 'Redo') =>
  page.locator(`header .history button[aria-label="${name}"]`)

export async function gotoEditor(page: Page, editorUrl: string) {
  await page.goto(editorUrl)
  await expect(button(page, 'Export SVG')).toBeEnabled()
}

export async function openMerchantDraft(page: Page, draft: MerchantDraft) {
  await label(page, 'Merchant file').setInputFiles({
    name: 'shopper-draft.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(draft)),
  })
  await expect(button(page, 'Preview as shopper')).toBeVisible()
}

export const shopperDialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Shopper preview', exact: true })
export const shopperCanvas = (dialog: Locator) => label(dialog, 'Shopper preview canvas')

export const artworkGroup = (dialog: Locator, id: string) =>
  dialog.locator(`g[filter="url(#shopper-etched)"] [data-shopper-layer="${id}"]`)
export const fixedArtworkGroup = (dialog: Locator, id: string) =>
  dialog.locator(`g[filter="url(#shopper-etched)"] [data-layer="${id}"]`)
export const handleGroup = (dialog: Locator, id: string) =>
  dialog.locator(`[data-shopper-layer="${id}"][transform]`)
export const layerButton = (dialog: Locator, id: string) => dialog.locator(`[data-shopper-select="${id}"]`)
export const fixedRow = (dialog: Locator, id: string) => dialog.locator(`[data-shopper-fixed="${id}"]`)

export async function waitForShopperFonts(dialog: Locator) {
  await expect(dialog.locator('.shopper-notices')).toHaveCount(0)
}

export async function expectCaptionRendered(dialog: Locator, id: string) {
  await expect(artworkGroup(dialog, id).locator('path').first()).toBeVisible()
}

export async function openShopperPreview(page: Page) {
  await button(page, 'Preview as shopper').click()
  const dialog = shopperDialog(page)
  await expect(dialog).toBeVisible()
  await expect(shopperCanvas(dialog)).toBeVisible()
  await waitForShopperFonts(dialog)
  return dialog
}

export async function pathData(scope: Locator) {
  return scope.locator('path').evaluateAll((paths) => paths.map((path) => path.getAttribute('d') ?? ''))
}

export async function artworkPathData(dialog: Locator, id: string) {
  return pathData(artworkGroup(dialog, id))
}

export async function numericValue(target: Locator) {
  const value = await target.inputValue()
  const match = value.match(/-?\d+(?:\.\d+)?/)
  if (!match) throw new Error(`No number in input value "${value}"`)
  return Number(match[0])
}

export async function dragLocator(page: Page, target: Locator, dx: number, dy: number, steps = 6) {
  await expect(target).toBeVisible()
  await target.hover()
  const box = await target.boundingBox()
  if (!box) throw new Error('Missing drag target')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps })
  await page.mouse.up()
}

export async function pathPoint(target: Locator) {
  await expect(target).toBeVisible()
  return target.evaluate((node) => {
    if (!(node instanceof SVGPathElement)) throw new Error('Expected an SVG path')
    const matrix = node.getScreenCTM()
    if (!matrix) throw new Error('Missing SVG screen matrix')
    const box = node.getBBox()
    for (let row = 1; row < 24; row++) {
      for (let column = 1; column < 24; column++) {
        const local = new DOMPoint(box.x + (box.width * column) / 24, box.y + (box.height * row) / 24)
        if (!node.isPointInFill(local)) continue
        const point = local.matrixTransform(matrix)
        if (document.elementFromPoint(point.x, point.y) === node) {
          return { x: point.x, y: point.y }
        }
      }
    }
    throw new Error('Path has no exposed filled pointer target')
  })
}

export async function dragArtwork(page: Page, dialog: Locator, id: string, dx: number, dy: number) {
  const target = artworkGroup(dialog, id).locator('path').first()
  const point = await pathPoint(target)
  await page.mouse.move(point.x, point.y)
  await page.mouse.down()
  await page.mouse.move(point.x + dx, point.y + dy, { steps: 6 })
  await page.mouse.up()
}

export async function downloadMerchantDraft(page: Page) {
  const downloading = page.waitForEvent('download')
  await button(page, 'Save merchant draft').click()
  const download = await downloading
  const path = await download.path()
  if (!path) throw new Error('Merchant draft download has no local path')
  return JSON.parse(await readFile(path, 'utf8')) as MerchantDraft
}

const focusableSelector =
  'button:not([disabled]):not([tabindex="-1"]), [href]:not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])'

export async function focusShopperEdge(page: Page, edge: 'first' | 'last') {
  await page.evaluate(
    ({ selector, edge }) => {
      const dialog = document.querySelector('[role="dialog"][aria-labelledby="shopper-preview-title"]')
      if (!dialog) throw new Error('Missing shopper preview dialog')
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(selector)).filter(
        (element) => element.getClientRects().length > 0 && !element.closest('[inert]'),
      )
      const target = edge === 'first' ? focusable[0] : focusable.at(-1)
      if (!target) throw new Error('No focusable shopper controls')
      target.focus()
    },
    { selector: focusableSelector, edge },
  )
}

export async function shopperFocus(page: Page) {
  return page.evaluate((selector) => {
    const dialog = document.querySelector('[role="dialog"][aria-labelledby="shopper-preview-title"]')
    if (!dialog) return { count: 0, index: -1, inside: false, dialogFocused: false }
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(selector)).filter(
      (element) => element.getClientRects().length > 0 && !element.closest('[inert]'),
    )
    const active = document.activeElement
    return {
      count: focusable.length,
      index: focusable.indexOf(active as HTMLElement),
      inside: !!active && dialog.contains(active),
      dialogFocused: active === dialog,
    }
  }, focusableSelector)
}
