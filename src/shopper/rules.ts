import { fontNames, type FontName, type Layer } from '../geometry/geometry.ts'
import type { MerchantDraft, StartingLayer } from '../merchant/draft.ts'
import { captionWordingWithinLimits, isBlankWording } from './limits.ts'

export type ShopperState = {
  preset: MerchantDraft
  finishId: string
}

export type ShopperMoveEdit = { type: 'move'; layerId: string; x: number; y: number }
export type ShopperRotateEdit = { type: 'rotate'; layerId: string; rotation: number }
export type ShopperResizeEdit =
  { type: 'resize'; layerId: string; size: number } | { type: 'resize'; layerId: string; scale: number }
export type ShopperBendEdit = {
  type: 'bend'
  layerId: string
  curved: boolean
  direction: 'up' | 'down'
  radius: number
}
export type ShopperWordingEdit = { type: 'wording'; layerId: string; text: string }
export type ShopperFontEdit = { type: 'font'; layerId: string; font: FontName }
export type ShopperFinishEdit = { type: 'finish'; finishId: string }

export type ShopperEdit =
  | ShopperMoveEdit
  | ShopperRotateEdit
  | ShopperResizeEdit
  | ShopperBendEdit
  | ShopperWordingEdit
  | ShopperFontEdit
  | ShopperFinishEdit

export type ShopperEditRejectionReason =
  | 'malformed'
  | 'fixed-art'
  | 'unknown-layer'
  | 'permission'
  | 'unsupported-layer'
  | 'invalid-value'
  | 'font'
  | 'finish'
  | 'wording'

export type ShopperEditEvaluation =
  | { status: 'changed'; state: ShopperState }
  | { status: 'unchanged' }
  | { status: 'rejected'; reason: ShopperEditRejectionReason; layerId?: string }

const keys = {
  finish: ['type', 'finishId'],
  move: ['type', 'layerId', 'x', 'y'],
  rotate: ['type', 'layerId', 'rotation'],
  resizeText: ['type', 'layerId', 'size'],
  resizeGraphic: ['type', 'layerId', 'scale'],
  bend: ['type', 'layerId', 'curved', 'direction', 'radius'],
  wording: ['type', 'layerId', 'text'],
  font: ['type', 'layerId', 'font'],
} as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(record: Record<string, unknown>, allowed: readonly string[]) {
  const own = Reflect.ownKeys(record)
  if (own.length !== allowed.length) return false
  return own.every((key) => typeof key === 'string' && allowed.includes(key))
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function bounded(value: unknown, min: number, max: number): value is number {
  return finite(value) && value >= min && value <= max
}

function bundledFont(value: unknown): value is FontName {
  return typeof value === 'string' && (fontNames as readonly string[]).includes(value)
}

function findStartingLayer(
  draft: MerchantDraft,
  layerId: unknown,
): { index: number; entry: StartingLayer } | undefined {
  if (typeof layerId !== 'string' || layerId.length === 0) return undefined
  const index = draft.startingLayers.findIndex((entry) => entry.layer.id === layerId)
  if (index < 0) return undefined
  return { index, entry: draft.startingLayers[index] }
}

function changed(state: ShopperState): ShopperEditEvaluation {
  return { status: 'changed', state }
}

function unchanged(): ShopperEditEvaluation {
  return { status: 'unchanged' }
}

function rejected(reason: ShopperEditRejectionReason, layerId?: string): ShopperEditEvaluation {
  return layerId === undefined ? { status: 'rejected', reason } : { status: 'rejected', reason, layerId }
}

function missingLayer(draft: MerchantDraft, layerId: unknown): ShopperEditEvaluation {
  if (typeof layerId !== 'string' || layerId.length === 0) return rejected('malformed')
  if (draft.fixedArt.some((layer) => layer.id === layerId)) return rejected('fixed-art', layerId)
  return rejected('unknown-layer', layerId)
}

function updateLayer(state: ShopperState, index: number, update: (layer: Layer) => Layer): ShopperState {
  // Share the surface, embedded photo and every untouched layer. Sessions are
  // snapshots, so only the changed path needs new objects; copying a large
  // photo for every keystroke or pointer gesture would be wasted work.
  const preset = state.preset
  const entry = preset.startingLayers[index]
  const startingLayers = preset.startingLayers.slice()
  startingLayers[index] = { ...entry, layer: update(entry.layer) }
  return { preset: { ...preset, startingLayers }, finishId: state.finishId }
}

function evaluateFinish(state: ShopperState, edit: Record<string, unknown>): ShopperEditEvaluation {
  if (!hasExactKeys(edit, keys.finish)) return rejected('malformed')
  const finishId = edit.finishId
  if (typeof finishId !== 'string') return rejected('malformed')
  if (finishId.length === 0 || finishId.length > 128) return rejected('invalid-value')
  if (!state.preset.finishes.some((option) => option.id === finishId)) return rejected('finish')
  if (state.finishId === finishId) return unchanged()
  return changed({ preset: state.preset, finishId })
}

function evaluateMove(state: ShopperState, edit: Record<string, unknown>): ShopperEditEvaluation {
  if (!hasExactKeys(edit, keys.move)) return rejected('malformed')
  const found = findStartingLayer(state.preset, edit.layerId)
  if (!found) return missingLayer(state.preset, edit.layerId)
  if (found.entry.permissions?.move !== true) return rejected('permission', found.entry.layer.id)
  const x = edit.x
  const y = edit.y
  if (!finite(x) || !finite(y)) return rejected('invalid-value', found.entry.layer.id)
  const layer = found.entry.layer
  if (layer.x === x && layer.y === y) return unchanged()
  return changed(updateLayer(state, found.index, (current) => ({ ...current, x, y })))
}

function evaluateRotate(state: ShopperState, edit: Record<string, unknown>): ShopperEditEvaluation {
  if (!hasExactKeys(edit, keys.rotate)) return rejected('malformed')
  const found = findStartingLayer(state.preset, edit.layerId)
  if (!found) return missingLayer(state.preset, edit.layerId)
  if (found.entry.permissions?.rotate !== true) return rejected('permission', found.entry.layer.id)
  const rotation = edit.rotation
  if (!bounded(rotation, -360, 360)) return rejected('invalid-value', found.entry.layer.id)
  if (found.entry.layer.rotation === rotation) return unchanged()
  return changed(updateLayer(state, found.index, (current) => ({ ...current, rotation })))
}

function evaluateResize(state: ShopperState, edit: Record<string, unknown>): ShopperEditEvaluation {
  const found = findStartingLayer(state.preset, edit.layerId)
  if (!found) return missingLayer(state.preset, edit.layerId)
  if (found.entry.permissions?.resize !== true) return rejected('permission', found.entry.layer.id)
  const target = found.entry.layer
  if (target.type === 'text') {
    if (!hasExactKeys(edit, keys.resizeText)) return rejected('malformed')
    const size = edit.size
    if (!bounded(size, 1, 60)) return rejected('invalid-value', target.id)
    if (target.size === size) return unchanged()
    return changed(
      updateLayer(state, found.index, (current) =>
        current.type === 'text' ? { ...current, size } : current,
      ),
    )
  }
  if (!hasExactKeys(edit, keys.resizeGraphic)) return rejected('malformed')
  const scale = edit.scale
  if (!finite(scale) || scale <= 0 || scale > 100) return rejected('invalid-value', target.id)
  if (target.scale === scale) return unchanged()
  return changed(
    updateLayer(state, found.index, (current) => (current.type === 'text' ? current : { ...current, scale })),
  )
}

function evaluateBend(state: ShopperState, edit: Record<string, unknown>): ShopperEditEvaluation {
  if (!hasExactKeys(edit, keys.bend)) return rejected('malformed')
  const found = findStartingLayer(state.preset, edit.layerId)
  if (!found) return missingLayer(state.preset, edit.layerId)
  if (found.entry.permissions?.bend !== true) return rejected('permission', found.entry.layer.id)
  if (found.entry.layer.type !== 'text') return rejected('unsupported-layer', found.entry.layer.id)
  const curved = edit.curved
  const direction = edit.direction
  const radius = edit.radius
  if (typeof curved !== 'boolean') return rejected('malformed')
  if (direction !== 'up' && direction !== 'down') return rejected('invalid-value', found.entry.layer.id)
  if (!bounded(radius, 5, 1000)) return rejected('invalid-value', found.entry.layer.id)
  const layer = found.entry.layer
  if (layer.curved === curved && layer.direction === direction && layer.radius === radius) return unchanged()
  return changed(
    updateLayer(state, found.index, (current) =>
      current.type === 'text' ? { ...current, curved, direction, radius } : current,
    ),
  )
}

export function shopperOfferedFonts(entry: StartingLayer): readonly FontName[] {
  const offered = entry.caption?.fonts ?? []
  return offered.length > 0 ? offered : fontNames
}

export function shopperFontAllowed(entry: StartingLayer): boolean {
  if (entry.layer.type !== 'text') return false
  const { font } = entry.layer
  // Stored custom-font outlines are static glyph geometry; new wording needs
  // an offered bundled font selected first.
  if (!bundledFont(font)) return false
  return shopperOfferedFonts(entry).includes(font)
}

function evaluateWording(state: ShopperState, edit: Record<string, unknown>): ShopperEditEvaluation {
  if (!hasExactKeys(edit, keys.wording)) return rejected('malformed')
  const found = findStartingLayer(state.preset, edit.layerId)
  if (!found) return missingLayer(state.preset, edit.layerId)
  if (found.entry.layer.type !== 'text') return rejected('unsupported-layer', found.entry.layer.id)
  if (!shopperFontAllowed(found.entry)) return rejected('font', found.entry.layer.id)
  const text = edit.text
  if (typeof text !== 'string') return rejected('malformed')
  if (found.entry.caption?.required && isBlankWording(text)) {
    return rejected('wording', found.entry.layer.id)
  }
  const maxLength = found.entry.caption?.maxLength ?? 128
  if (!captionWordingWithinLimits(text, maxLength)) {
    return rejected('invalid-value', found.entry.layer.id)
  }
  if (found.entry.layer.text === text) return unchanged()
  return changed(
    updateLayer(state, found.index, (current) => (current.type === 'text' ? { ...current, text } : current)),
  )
}

function evaluateFont(state: ShopperState, edit: Record<string, unknown>): ShopperEditEvaluation {
  if (!hasExactKeys(edit, keys.font)) return rejected('malformed')
  const found = findStartingLayer(state.preset, edit.layerId)
  if (!found) return missingLayer(state.preset, edit.layerId)
  if (found.entry.layer.type !== 'text') return rejected('unsupported-layer', found.entry.layer.id)
  const font = edit.font
  if (typeof font !== 'string') return rejected('malformed')
  if (!bundledFont(font)) return rejected('font', found.entry.layer.id)
  const offered = found.entry.caption?.fonts ?? []
  if (offered.length > 0 && !offered.includes(font)) return rejected('font', found.entry.layer.id)
  if (found.entry.layer.font === font) return unchanged()
  return changed(
    updateLayer(state, found.index, (current) => (current.type === 'text' ? { ...current, font } : current)),
  )
}

export function evaluateShopperEditDetailed(state: ShopperState, edit: unknown): ShopperEditEvaluation {
  if (!isRecord(edit)) return rejected('malformed')
  switch (edit.type) {
    case 'finish':
      return evaluateFinish(state, edit)
    case 'move':
      return evaluateMove(state, edit)
    case 'rotate':
      return evaluateRotate(state, edit)
    case 'resize':
      return evaluateResize(state, edit)
    case 'bend':
      return evaluateBend(state, edit)
    case 'wording':
      return evaluateWording(state, edit)
    case 'font':
      return evaluateFont(state, edit)
    default:
      return rejected('malformed')
  }
}

export function evaluateShopperEdit(state: ShopperState, edit: unknown): ShopperState | undefined {
  const result = evaluateShopperEditDetailed(state, edit)
  return result.status === 'changed' ? result.state : undefined
}
