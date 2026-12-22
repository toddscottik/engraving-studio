import template from '../../references/chainring/template.json' with { type: 'json' }
import type { FontName, Layer, Sector } from '../geometry/geometry.ts'
import type { Surface } from '../geometry/surface.ts'
import type { Design } from '../store.ts'
import { parseMerchantDraft } from '../project/merchant.ts'
import { parseMerchantVariant } from '../project/variant.ts'
import {
  draftLayers,
  lockedLayerPermissions,
  merchantDraftKind,
  merchantDraftUnits,
  merchantDraftVersion,
  type CaptionRules,
  type DimensionProvenance,
  type FinishOption,
  type LayerPermissions,
  type MerchantDraft,
  type MerchantIdentity,
  type ProvenanceBasis,
  type StartingLayer,
} from './draft.ts'
import { createVariantCopy, type MerchantVariant } from './variant.ts'

export type LayerRole = 'starting' | 'fixed'

export type LayerConfig = {
  role: LayerRole
  permissions: LayerPermissions
  caption: CaptionRules
}

export type FinishRow = {
  id: string
  name: string
  color: string
}

export type ProvenanceRow = {
  key: string
  basis: ProvenanceBasis
  source: string
  note: string
}

// Everything a merchant chooses about the preset that is not already part of
// the physical design. Geometry and artwork continue to live in Design so the
// personal Artwork, Template and marking-field editors remain the single source.
export type AuthoringMeta = {
  variant: MerchantIdentity
  face: MerchantIdentity
  layers: Record<string, LayerConfig>
  finishes: FinishRow[]
  // A draft file cannot store a selected finish. Keep the pending source choice
  // here for creating a copy; an existing variant keeps its own finishId.
  finishId: string
  provenance: ProvenanceRow[]
}

const reservedKeys = ['__proto__', 'prototype', 'constructor']

const area = template.proposedArea
const defaultSector: Sector = {
  inner: area.innerRadiusMm,
  outer: area.outerRadiusMm,
  angle: (area.clockwiseDegreesFromTwelve.start + area.clockwiseDegreesFromTwelve.end) / 2,
  sweep: area.clockwiseDegreesFromTwelve.end - area.clockwiseDegreesFromTwelve.start,
}

export function defaultCaptionRules(): CaptionRules {
  return { required: false, maxLength: 128, fonts: [] }
}

export function defaultLayerConfig(layer: Layer): LayerConfig {
  return {
    // Capture wording may be personalized, but every permission starts off:
    // the default starting layer is wording-only. Other artwork stays fixed.
    role: layer.type === 'text' ? 'starting' : 'fixed',
    permissions: { ...lockedLayerPermissions },
    caption: defaultCaptionRules(),
  }
}

export function createAuthoringMeta(layers: Layer[]): AuthoringMeta {
  return {
    variant: { id: '', name: '' },
    face: { id: '', name: '' },
    layers: Object.fromEntries(layers.map((layer) => [layer.id, defaultLayerConfig(layer)])),
    finishes: [],
    finishId: '',
    provenance: [],
  }
}

export function layerConfig(meta: AuthoringMeta, layer: Layer): LayerConfig {
  return Object.hasOwn(meta.layers, layer.id) ? meta.layers[layer.id] : defaultLayerConfig(layer)
}

function updateLayerConfig(meta: AuthoringMeta, layer: Layer, next: LayerConfig): AuthoringMeta {
  return { ...meta, layers: { ...meta.layers, [layer.id]: next } }
}

function cloneLayerConfig(config: LayerConfig): LayerConfig {
  return {
    role: config.role,
    permissions: { ...config.permissions },
    caption: { ...config.caption, fonts: [...config.caption.fonts] },
  }
}

export function metaFromDraft(draft: MerchantDraft): AuthoringMeta {
  const layers: [string, LayerConfig][] = []
  for (const layer of draft.fixedArt) {
    layers.push([
      layer.id,
      {
        role: 'fixed',
        permissions: { ...lockedLayerPermissions },
        caption: defaultCaptionRules(),
      },
    ])
  }
  for (const entry of draft.startingLayers) {
    const defaults = defaultLayerConfig(entry.layer)
    const caption =
      entry.layer.type === 'text' && entry.caption
        ? {
            required: entry.caption.required ?? false,
            maxLength: entry.caption.maxLength ?? 128,
            fonts: [...(entry.caption.fonts ?? [])],
          }
        : defaults.caption
    layers.push([
      entry.layer.id,
      {
        role: 'starting',
        permissions: { ...lockedLayerPermissions, ...entry.permissions },
        caption,
      },
    ])
  }
  return {
    variant: { ...draft.variant },
    face: { ...draft.face },
    layers: Object.fromEntries(layers),
    finishes: draft.finishes.map((option) => ({
      id: option.id,
      name: option.name,
      color: option.color ?? '',
    })),
    finishId: '',
    provenance: [
      ...Object.entries(draft.provenance).map(([key, value]) => ({
        key,
        basis: value.basis,
        source: value.source ?? '',
        note: value.note ?? '',
      })),
      ...(draft.unnamedProvenance ?? []).map((value) => ({
        key: '',
        basis: value.basis,
        source: value.source ?? '',
        note: value.note ?? '',
      })),
    ],
  }
}

function compileSurface(surface: Surface): MerchantDraft['surface'] {
  const compiled: MerchantDraft['surface'] = {
    exclusions: surface.exclusions.map((shape) => structuredClone(shape)),
    clearance: surface.clearance,
  }
  if (surface.photo) compiled.photo = structuredClone(surface.photo)
  if (surface.reference) compiled.reference = structuredClone(surface.reference)
  if (surface.boundary !== undefined)
    compiled.boundary = surface.boundary === null ? null : structuredClone(surface.boundary)
  return compiled
}

function compileFinishes(rows: FinishRow[]): FinishOption[] {
  return rows.map((row) => {
    const id = row.id.trim()
    const name = row.name.trim()
    const color = row.color.trim()
    // Keep unfinished rows so offline drafts do not discard partial input.
    return { id, name, ...(color ? { color } : {}) }
  })
}

function provenanceValue(row: ProvenanceRow): DimensionProvenance {
  const source = row.source.trim()
  const note = row.note.trim()
  return {
    basis: row.basis,
    ...(source ? { source } : {}),
    ...(note ? { note } : {}),
  }
}

function compileProvenance(rows: ProvenanceRow[]): {
  named: Record<string, DimensionProvenance>
  unnamed: DimensionProvenance[]
} {
  const rowsByKey: [string, DimensionProvenance][] = []
  const unnamed: DimensionProvenance[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const key = row.key.trim()
    if (!key) {
      // Preserve a note whose dimension has not been named yet.
      unnamed.push(provenanceValue(row))
      continue
    }
    if (reservedKeys.includes(key))
      throw new Error('Choose a dimension name that is not reserved and list each dimension once.')
    if (seen.has(key)) throw new Error(`Dimension provenance "${key}" is listed more than once.`)
    seen.add(key)
    rowsByKey.push([key, provenanceValue(row)])
  }
  return { named: Object.fromEntries(rowsByKey), unnamed }
}

// Combine the current design with merchant choices into one validated draft.
// Only the active region is stored: a ring sector when no boundary is set, one
// boundary shape when chosen, or an unmarked photo when the boundary is null.
export function compileDraft(design: Design, meta: AuthoringMeta): MerchantDraft {
  const startingLayers: StartingLayer[] = []
  const fixedArt: Layer[] = []
  for (const layer of design.layers) {
    const config = layerConfig(meta, layer)
    if (config.role === 'fixed') {
      fixedArt.push(structuredClone(layer))
      continue
    }
    const entry: StartingLayer = {
      layer: structuredClone(layer),
      permissions: { ...config.permissions },
    }
    if (layer.type === 'text') {
      entry.caption = {
        required: config.caption.required,
        maxLength: config.caption.maxLength,
        fonts: [...config.caption.fonts],
      }
    }
    startingLayers.push(entry)
  }
  const provenance = compileProvenance(meta.provenance)
  const draft = {
    kind: merchantDraftKind,
    version: merchantDraftVersion,
    units: merchantDraftUnits,
    variant: { id: meta.variant.id.trim(), name: meta.variant.name.trim() },
    face: { id: meta.face.id.trim(), name: meta.face.name.trim() },
    surface: compileSurface(design.surface),
    ...(design.surface.boundary === undefined ? { sector: { ...design.sector } } : {}),
    ...(design.markingField ? { markingField: structuredClone(design.markingField) } : {}),
    startingLayers,
    fixedArt,
    layerOrder: design.layers.map((layer) => layer.id),
    finishes: compileFinishes(meta.finishes),
    provenance: provenance.named,
    ...(provenance.unnamed.length ? { unnamedProvenance: provenance.unnamed } : {}),
  }
  return parseMerchantDraft(draft)
}

export function designFromDraft(draft: MerchantDraft): Design {
  const surface: Surface = {
    exclusions: draft.surface.exclusions.map((shape) => structuredClone(shape)),
    clearance: draft.surface.clearance,
  }
  if (draft.surface.photo) surface.photo = structuredClone(draft.surface.photo)
  if (draft.surface.reference) surface.reference = structuredClone(draft.surface.reference)
  if (draft.surface.boundary !== undefined) {
    surface.boundary = draft.surface.boundary === null ? null : structuredClone(draft.surface.boundary)
  } else if (!draft.sector) {
    // An incomplete draft can have neither a sector nor a boundary. Mark the
    // photo as unmarked in the personal design so no default region is implied.
    surface.boundary = null
  }
  return {
    surface,
    sector: draft.sector ? { ...draft.sector } : { ...defaultSector },
    layers: draftLayers(draft).map((layer) => structuredClone(layer)),
    ...(draft.markingField ? { markingField: structuredClone(draft.markingField) } : {}),
  }
}

export function withIdentity(
  meta: AuthoringMeta,
  target: 'variant' | 'face',
  patch: Partial<MerchantIdentity>,
): AuthoringMeta {
  return { ...meta, [target]: { ...meta[target], ...patch } }
}

export function withLayerRole(meta: AuthoringMeta, layer: Layer, role: LayerRole): AuthoringMeta {
  const config = cloneLayerConfig(layerConfig(meta, layer))
  config.role = role
  return updateLayerConfig(meta, layer, config)
}

export function withLayerPermission(
  meta: AuthoringMeta,
  layer: Layer,
  permission: keyof LayerPermissions,
  enabled: boolean,
): AuthoringMeta {
  const config = cloneLayerConfig(layerConfig(meta, layer))
  config.permissions[permission] = enabled
  return updateLayerConfig(meta, layer, config)
}

export function withCaptionRules(
  meta: AuthoringMeta,
  layer: Layer,
  patch: Partial<CaptionRules>,
): AuthoringMeta {
  const config = cloneLayerConfig(layerConfig(meta, layer))
  config.caption = {
    ...config.caption,
    ...patch,
    fonts: patch.fonts ? [...patch.fonts] : config.caption.fonts,
  }
  return updateLayerConfig(meta, layer, config)
}

export function withCaptionFont(
  meta: AuthoringMeta,
  layer: Layer,
  font: FontName,
  enabled: boolean,
): AuthoringMeta {
  const config = cloneLayerConfig(layerConfig(meta, layer))
  const exists = config.caption.fonts.includes(font)
  // Keep the order in which the merchant chose the allowed fonts.
  if (enabled && !exists) config.caption.fonts = [...config.caption.fonts, font]
  if (!enabled && exists) config.caption.fonts = config.caption.fonts.filter((name) => name !== font)
  return updateLayerConfig(meta, layer, config)
}

export function addFinish(meta: AuthoringMeta): AuthoringMeta {
  return { ...meta, finishes: [...meta.finishes, { id: '', name: '', color: '' }] }
}

export function withFinish(meta: AuthoringMeta, index: number, patch: Partial<FinishRow>): AuthoringMeta {
  return {
    ...meta,
    finishes: meta.finishes.map((row, i) => (i === index ? { ...row, ...patch } : row)),
  }
}

export function removeFinish(meta: AuthoringMeta, index: number): AuthoringMeta {
  return { ...meta, finishes: meta.finishes.filter((_, i) => i !== index) }
}

export function withFinishId(meta: AuthoringMeta, finishId: string): AuthoringMeta {
  return { ...meta, finishId }
}

export function addProvenance(meta: AuthoringMeta): AuthoringMeta {
  return {
    ...meta,
    provenance: [...meta.provenance, { key: '', basis: 'user-chosen', source: '', note: '' }],
  }
}

export function withProvenance(
  meta: AuthoringMeta,
  index: number,
  patch: Partial<ProvenanceRow>,
): AuthoringMeta {
  return {
    ...meta,
    provenance: meta.provenance.map((row, i) => (i === index ? { ...row, ...patch } : row)),
  }
}

export function removeProvenance(meta: AuthoringMeta, index: number): AuthoringMeta {
  return { ...meta, provenance: meta.provenance.filter((_, i) => i !== index) }
}

export function copyVariant(draft: MerchantDraft, finishId = ''): MerchantVariant {
  return createVariantCopy(draft, { finishId })
}

// Editing a variant copy is deliberately isolated from the draft it came from.
export function setCopyIdentity(
  variant: MerchantVariant,
  identity: Partial<MerchantIdentity>,
): MerchantVariant {
  return parseMerchantVariant({
    ...variant,
    preset: {
      ...variant.preset,
      variant: { ...variant.preset.variant, ...identity },
    },
  })
}
