import { z } from 'zod'
import type { Layer } from '../geometry/geometry.ts'
import { fontNames, type FontName } from '../geometry/geometry.ts'
import { fieldSchema } from '../editor/machine/machine.ts'
import { photoSchema, referenceSchema, shapeSchema } from '../geometry/surface.ts'
import { layerSchema, sectorSchema } from '../project/files.ts'

export const merchantDraftKind = 'merchant-draft'
export const merchantDraftVersion = 1
export const merchantDraftUnits = 'mm'

// How each physical dimension was obtained. A published specification is not
// interchangeable with a photo estimate or a boundary chosen by a person.
export const provenanceBases = ['published-specification', 'photo-estimate', 'user-chosen'] as const
export type ProvenanceBasis = (typeof provenanceBases)[number]

const provenanceSchema = z.strictObject({
  basis: z.enum(provenanceBases),
  source: z.string().min(1).max(500).optional(),
  note: z.string().min(1).max(1000).optional(),
})
export type DimensionProvenance = z.infer<typeof provenanceSchema>

const identitySchema = z.strictObject({
  id: z.string().max(128),
  name: z.string().max(256),
})
export type MerchantIdentity = z.infer<typeof identitySchema>

export type LayerPermissions = {
  move: boolean
  rotate: boolean
  resize: boolean
  bend: boolean
}
export const lockedLayerPermissions: Readonly<LayerPermissions> = Object.freeze({
  move: false,
  rotate: false,
  resize: false,
  bend: false,
})
const permissionsSchema = z.strictObject({
  move: z.boolean().default(false),
  rotate: z.boolean().default(false),
  resize: z.boolean().default(false),
  bend: z.boolean().default(false),
})

export type CaptionRules = {
  required: boolean
  maxLength: number
  fonts: FontName[]
}
const fontChoices = z
  .array(z.enum(fontNames))
  .max(fontNames.length)
  .refine((names) => new Set(names).size === names.length, {
    message: 'Caption font choices must be unique.',
  })
const captionRulesSchema = z.strictObject({
  required: z.boolean().default(false),
  maxLength: z.number().int().min(1).max(128).default(128),
  fonts: fontChoices.default(() => []),
})

const startingLayerSchema = z
  .strictObject({
    layer: layerSchema,
    permissions: permissionsSchema.default(() => ({ ...lockedLayerPermissions })),
    caption: captionRulesSchema.optional(),
  })
  .refine((entry) => !entry.caption || entry.layer.type === 'text', {
    message: 'Wording rules apply only to caption layers.',
  })
export type StartingLayer = z.infer<typeof startingLayerSchema>

// Incomplete rows are preserved while authoring and checked before publishing.
const finishOptionSchema = z.strictObject({
  id: z.string().max(128),
  name: z.string().max(128),
  color: z.string().max(64).optional(),
})
export type FinishOption = z.infer<typeof finishOptionSchema>

const merchantSurfaceSchema = z.strictObject({
  photo: photoSchema.optional(),
  reference: referenceSchema.optional(),
  boundary: shapeSchema.nullable().optional(),
  exclusions: z
    .array(shapeSchema)
    .max(200)
    .default(() => []),
  clearance: z.number().min(0).max(100).default(0),
})

const uniqueIds = (rows: { id: string }[]) => new Set(rows.map((row) => row.id)).size === rows.length
const uniqueFinishIds = (rows: { id: string }[]) => {
  const ids = rows.map((row) => row.id.trim()).filter(Boolean)
  return new Set(ids).size === ids.length
}

function matchesLayerOrder(draft: {
  layerOrder?: string[]
  fixedArt: Layer[]
  startingLayers: { layer: Layer }[]
}) {
  if (!draft.layerOrder) return true
  const ids = [...draft.fixedArt, ...draft.startingLayers.map((entry) => entry.layer)].map(
    (layer) => layer.id,
  )
  if (draft.layerOrder.length !== ids.length) return false
  const available = new Set(ids)
  return new Set(draft.layerOrder).size === ids.length && draft.layerOrder.every((id) => available.has(id))
}

export function draftLayers(draft: {
  fixedArt: Layer[]
  startingLayers: { layer: Layer }[]
  layerOrder?: string[]
}): Layer[] {
  const layers = [...draft.fixedArt, ...draft.startingLayers.map((entry) => entry.layer)]
  if (!draft.layerOrder) return layers
  const byId = new Map(layers.map((layer) => [layer.id, layer]))
  return draft.layerOrder.map((id) => byId.get(id)).filter((layer): layer is Layer => layer !== undefined)
}

// A local draft may be incomplete: photo, calibration, region, artwork, finishes
// and provenance can all be added later while saving offline.
export const merchantDraftSchema = z
  .strictObject({
    kind: z.literal(merchantDraftKind),
    version: z.literal(merchantDraftVersion),
    units: z.literal(merchantDraftUnits),
    variant: identitySchema.default(() => ({ id: '', name: '' })),
    face: identitySchema.default(() => ({ id: '', name: '' })),
    surface: merchantSurfaceSchema.default(() => ({ exclusions: [], clearance: 0 })),
    // Undefined uses surface.boundary, or no region yet when both are absent.
    // Supplying both is ambiguous, so one active region is enforced below.
    sector: sectorSchema.optional(),
    markingField: fieldSchema.optional(),
    startingLayers: z
      .array(startingLayerSchema)
      .max(200)
      .default(() => []),
    fixedArt: z
      .array(layerSchema)
      .max(200)
      .default(() => []),
    // Preserves the original stacking order across split starting and fixed lists.
    layerOrder: z.array(z.string().min(1).max(256)).max(400).optional(),
    finishes: z
      .array(finishOptionSchema)
      .max(100)
      .default(() => []),
    provenance: z.record(z.string().min(1).max(160), provenanceSchema).default(() => ({})),
    unnamedProvenance: z.array(provenanceSchema).max(100).optional(),
  })
  .refine((draft) => uniqueFinishIds(draft.finishes), {
    message: 'Finish option IDs must be unique.',
  })
  .refine((draft) => uniqueIds([...draft.fixedArt, ...draft.startingLayers.map((entry) => entry.layer)]), {
    message: 'Layer IDs must be unique across fixed art and starting layers.',
  })
  .refine((draft) => matchesLayerOrder(draft), {
    message: 'Layer order must list every layer exactly once.',
  })
  .refine((draft) => !(draft.sector !== undefined && draft.surface.boundary !== undefined), {
    message: 'A merchant draft cannot combine a ring sector with an explicit engraving boundary.',
  })

export type MerchantDraft = z.infer<typeof merchantDraftSchema>

export function createMerchantDraft(): MerchantDraft {
  return merchantDraftSchema.parse({
    kind: merchantDraftKind,
    version: merchantDraftVersion,
    units: merchantDraftUnits,
  })
}
