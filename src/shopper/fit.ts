import paper from 'paper'
import {
  fontNames,
  measure,
  type Caption,
  type FontName,
  type Fonts,
  type Layer,
  type Measured,
} from '../geometry/geometry.ts'
import { engravingArea, frame } from '../geometry/surface.ts'
import { draftLayers } from '../merchant/draft.ts'
import { captionWordingWithinLimits, isBlankWording } from './limits.ts'
import type { ShopperSession } from './session.ts'

export const shopperBlockerCodes = [
  'example-only',
  'blank',
  'over-limit',
  'stale-name',
  'invalid-target',
  'font',
  'finish',
  'uncalibrated',
  'no-area',
  'empty-area',
  'out-of-area',
  'invalid-artwork',
] as const
export type ShopperBlockerCode = (typeof shopperBlockerCodes)[number]
export type ShopperBlocker = { code: ShopperBlockerCode; layerId?: string }
export type ShopperAffectedLetter = {
  layerId: string
  index: number
  char: string
  outside: string
}
export type ShopperSubmission = {
  valid: boolean
  blockers: ShopperBlocker[]
  measured: Measured[]
  affectedLetters: ShopperAffectedLetter[]
}
export type ShopperSubmissionOptions = {
  fonts: Fonts
  nameLayerId: string
  name: string | null
}

// Only read when surface.boundary supplies the region instead of the sector.
const unusedSector = { inner: 0.1, outer: 0.2, angle: 0, sweep: 1 }

function isBundledFont(font: Caption['font']): font is FontName {
  return typeof font === 'string' && (fontNames as readonly string[]).includes(font)
}

function addBlocker(blockers: ShopperBlocker[], code: ShopperBlockerCode, layerId?: string) {
  if (blockers.some((item) => item.code === code && item.layerId === layerId)) return
  blockers.push(layerId === undefined ? { code } : { code, layerId })
}

function failedMeasure(layer: Layer, error: unknown): Measured {
  return {
    layer,
    paths: [],
    outside: [],
    bounds: undefined,
    localBounds: undefined,
    baseline: undefined,
    error: error instanceof Error ? error.message : 'Artwork could not be measured.',
    valid: false,
  }
}

export function validateShopperSubmission(
  session: ShopperSession,
  options: ShopperSubmissionOptions,
): ShopperSubmission {
  const { preset, finishId } = session
  const { fonts, nameLayerId, name } = options
  const blockers: ShopperBlocker[] = []
  const layers = draftLayers(preset)
  const starting = new Map(preset.startingLayers.map((entry) => [entry.layer.id, entry]))
  const layerById = new Map(layers.map((layer) => [layer.id, layer]))
  const targetEntry = starting.get(nameLayerId)
  const targetLayer = targetEntry?.layer
  const targetText = targetLayer?.type === 'text' ? targetLayer : undefined
  const targetId = targetText?.id

  if (name === null) addBlocker(blockers, 'example-only', targetId)
  else if (isBlankWording(name)) addBlocker(blockers, 'blank', targetId)

  for (const entry of preset.startingLayers) {
    const layer = entry.layer
    if (layer.type !== 'text') continue
    const isTarget = targetText?.id === layer.id
    const text = isTarget && name !== null ? name : layer.text
    if (!isTarget && entry.caption?.required === true && isBlankWording(layer.text))
      addBlocker(blockers, 'blank', layer.id)
    const maxLength = entry.caption?.maxLength ?? 128
    if (!captionWordingWithinLimits(text, maxLength)) addBlocker(blockers, 'over-limit', layer.id)
  }

  if (name !== null && !isBlankWording(name) && targetText && name !== targetText.text)
    addBlocker(blockers, 'stale-name', targetId)

  if (!targetText) {
    const existing = targetEntry?.layer ?? layerById.get(nameLayerId)
    if (existing) addBlocker(blockers, 'invalid-target', existing.id)
    else addBlocker(blockers, 'invalid-target')
  }

  const missingFontLayers = new Set<string>()
  for (const layer of layers) {
    if (layer.type !== 'text') continue
    const entry = starting.get(layer.id)
    if (entry) {
      const isTarget = targetText?.id === layer.id
      const offered = entry.caption?.fonts ?? []
      if (!isBundledFont(layer.font)) {
        const stringFont = typeof layer.font === 'string'
        // Stored outlines are fixed geometry on an unchanged non-target
        // caption and export normally when the rules do not restrict fonts.
        // Target wording still needs an offered bundled font the shopper can
        // select before typing a name.
        const storedNonTarget = !isTarget && !stringFont && offered.length === 0
        if (!storedNonTarget) addBlocker(blockers, 'font', layer.id)
        if (stringFont) missingFontLayers.add(layer.id)
        continue
      }
      const font = layer.font
      if (!fonts[font]) {
        addBlocker(blockers, 'font', layer.id)
        missingFontLayers.add(layer.id)
      }
      if (offered.length > 0 && !offered.includes(font)) addBlocker(blockers, 'font', layer.id)
    } else if (typeof layer.font === 'string') {
      const bundled = isBundledFont(layer.font)
      if (!bundled || !fonts[layer.font as FontName]) {
        addBlocker(blockers, 'font', layer.id)
        missingFontLayers.add(layer.id)
      }
    }
  }

  const selectedFinish = isBlankWording(finishId)
    ? undefined
    : preset.finishes.find((option) => option.id === finishId && !isBlankWording(option.id))
  if (!selectedFinish) addBlocker(blockers, 'finish')

  const { surface } = preset
  let scaled: boolean
  try {
    scaled = frame(surface).scaled
  } catch {
    scaled = false
  }
  if (!scaled) addBlocker(blockers, 'uncalibrated')

  let area: paper.PathItem = new paper.Path({ insert: false })
  let areaValid = false
  const noArea = surface.boundary === null || (!surface.boundary && !preset.sector)
  if (noArea) addBlocker(blockers, 'no-area')
  else {
    try {
      const result = engravingArea(surface, preset.sector ?? unusedSector)
      const size =
        result instanceof paper.Path || result instanceof paper.CompoundPath ? Math.abs(result.area) : 0
      area = result
      if (result.isEmpty() || !(size > 0.0001)) addBlocker(blockers, 'empty-area')
      else areaValid = true
    } catch {
      addBlocker(blockers, 'empty-area')
    }
  }

  const measured: Measured[] = []
  if (layers.length === 0) addBlocker(blockers, 'invalid-artwork')
  for (const layer of layers) {
    let result: Measured
    try {
      result = measure(layer, area, fonts)
    } catch (error) {
      result = failedMeasure(layer, error)
    }
    measured.push(result)
    if (areaValid && result.outside.length > 0) addBlocker(blockers, 'out-of-area', layer.id)
    const fontMissing = missingFontLayers.has(layer.id)
    if (!fontMissing) {
      // Match outputLayout's per-layer export gate, including blank and
      // whitespace captions that produce no engraving paths.
      if (result.error) addBlocker(blockers, 'invalid-artwork', layer.id)
      else if (
        result.outside.length === 0 &&
        (!result.valid || !result.bounds || !result.paths.length || result.bounds.isEmpty())
      )
        addBlocker(blockers, 'invalid-artwork', layer.id)
    }
  }

  const affectedLetters: ShopperAffectedLetter[] = []
  for (const result of measured) {
    for (const letter of result.affectedLetters ?? []) {
      affectedLetters.push({
        layerId: result.layer.id,
        index: letter.index,
        char: letter.char,
        outside: letter.outside,
      })
    }
  }

  return { valid: blockers.length === 0, blockers, measured, affectedLetters }
}
