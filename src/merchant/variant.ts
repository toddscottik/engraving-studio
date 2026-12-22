import paper from 'paper'
import { z } from 'zod'
import { checkField } from '../editor/machine/machine.ts'
import { measure, type Fonts, type Measured, type Sector } from '../geometry/geometry.ts'
import { engravingArea, frame } from '../geometry/surface.ts'
import { validateDesignGeometry } from '../project/files.ts'
import { draftLayers, merchantDraftSchema, type MerchantDraft, type StartingLayer } from './draft.ts'

export const merchantVariantKind = 'merchant-variant'
export const merchantVariantVersion = 1
export const merchantVariantUnits = 'mm'

const fingerprintPattern = /^[0-9a-f]{16}$/

// A review is a deliberate act by a person. Publishing requires one that still
// matches the variant content, so editing the copy later invalidates it.
export const reviewSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('unreviewed') }),
  z.strictObject({
    status: z.literal('reviewed'),
    by: z.string().trim().min(1).max(200),
    at: z
      .string()
      .max(64)
      .refine((value) => !Number.isNaN(Date.parse(value)), {
        message: 'Review time must be an ISO date.',
      }),
    fingerprint: z.string().regex(fingerprintPattern),
    note: z.string().max(1000).optional(),
  }),
])
export type VariantReview = z.infer<typeof reviewSchema>

export const merchantVariantSchema = z.strictObject({
  kind: z.literal(merchantVariantKind),
  version: z.literal(merchantVariantVersion),
  units: z.literal(merchantVariantUnits),
  // The preset is a private, isolated copy of the merchant draft.
  preset: merchantDraftSchema,
  finishId: z.string().max(128).default(''),
  review: reviewSchema.default(() => ({ status: 'unreviewed' as const })),
})
export type MerchantVariant = z.infer<typeof merchantVariantSchema>

type FingerprintedContent = Pick<MerchantVariant, 'preset' | 'finishId'>

function canonicalJson(value: unknown): string | undefined {
  if (Array.isArray(value)) return '[' + value.map((item) => canonicalJson(item) ?? 'null').join(',') + ']'
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const entries = Object.keys(record)
      .sort()
      .flatMap((key) => {
        const item = canonicalJson(record[key])
        return item === undefined ? [] : [JSON.stringify(key) + ':' + item]
      })
    return '{' + entries.join(',') + '}'
  }
  return JSON.stringify(value)
}

// Non-cryptographic content hash. It only detects edits made after a review.
function contentHash(text: string) {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
}

export function variantFingerprint(value: FingerprintedContent) {
  return contentHash(canonicalJson({ finishId: value.finishId, preset: value.preset }) ?? '')
}

// A variant is always a deep, independent copy of its source draft. Later edits
// to either side must not leak into the other, and the copy starts unreviewed.
export function createVariantCopy(
  source: MerchantDraft,
  options: { finishId?: string } = {},
): MerchantVariant {
  const isolated = structuredClone(source)
  const variant = merchantVariantSchema.parse({
    kind: merchantVariantKind,
    version: merchantVariantVersion,
    units: merchantVariantUnits,
    preset: isolated,
    finishId: options.finishId ?? '',
    review: { status: 'unreviewed' },
  })
  validateDesignGeometry(variant.preset.surface, draftLayers(variant.preset))
  return variant
}

export function setVariantFinish(variant: MerchantVariant, finishId: string): MerchantVariant {
  return merchantVariantSchema.parse({ ...variant, finishId })
}

export function reviewVariant(
  variant: MerchantVariant,
  details: { by: string; at: string; note?: string },
): MerchantVariant {
  const review: VariantReview = {
    status: 'reviewed',
    by: details.by,
    at: details.at,
    fingerprint: variantFingerprint(variant),
    ...(details.note === undefined ? {} : { note: details.note }),
  }
  return merchantVariantSchema.parse({ ...variant, review })
}

export const publicationCodes = [
  'uncalibrated',
  'no-area',
  'empty-area',
  'example-artwork',
  'caption-required',
  'caption-length',
  'caption-font',
  'variant-identity',
  'finish',
  'provenance',
  'review-required',
  'review-stale',
  'machine-unknown',
  'machine-conflict',
] as const
export type PublicationCode = (typeof publicationCodes)[number]

export type PublicationIssue = {
  code: PublicationCode
  message: string
  layerId?: string
}

export type PublicationReport = {
  eligible: boolean
  blockers: PublicationIssue[]
  advisories: PublicationIssue[]
}

export type PublicationOptions = { fonts?: Fonts }

// Only read when surface.boundary supplies the region instead of the sector.
const unusedSector: Sector = { inner: 0.1, outer: 0.2, angle: 0, sweep: 1 }

function captionRuleIssues(layers: StartingLayer[]): PublicationIssue[] {
  const issues: PublicationIssue[] = []
  for (const entry of layers) {
    const { caption: rules, layer } = entry
    if (!rules || layer.type !== 'text') continue
    if (rules.required && !layer.text.trim())
      issues.push({
        code: 'caption-required',
        layerId: layer.id,
        message: 'Add wording for the required caption before publishing.',
      })
    if (Array.from(layer.text.normalize()).length > rules.maxLength)
      issues.push({
        code: 'caption-length',
        layerId: layer.id,
        message: `Shorten the caption to ${rules.maxLength} characters before publishing.`,
      })
    if (rules.fonts.length && (typeof layer.font !== 'string' || !rules.fonts.includes(layer.font)))
      issues.push({
        code: 'caption-font',
        layerId: layer.id,
        message: 'Choose one of the allowed caption fonts before publishing.',
      })
  }
  return issues
}

export function publicationEligibility(
  variant: MerchantVariant,
  options: PublicationOptions = {},
): PublicationReport {
  const { preset } = variant
  const { surface } = preset
  const layers = draftLayers(preset)
  const blockers: PublicationIssue[] = []
  const advisories: PublicationIssue[] = []

  let scaled: boolean
  try {
    scaled = frame(surface).scaled
  } catch {
    scaled = false
  }
  if (!scaled)
    blockers.push({
      code: 'uncalibrated',
      message: 'Calibrate the item scale before publishing.',
    })

  let area: ReturnType<typeof engravingArea> | undefined
  if (surface.boundary === null || (!surface.boundary && !preset.sector))
    blockers.push({ code: 'no-area', message: 'Mark the engraving area before publishing.' })
  else {
    try {
      const result = engravingArea(surface, preset.sector ?? unusedSector)
      const size =
        result instanceof paper.Path || result instanceof paper.CompoundPath ? Math.abs(result.area) : 0
      if (result.isEmpty() || !(size > 0.0001))
        blockers.push({
          code: 'empty-area',
          message: 'The engraving area is empty after exclusions and clearance.',
        })
      else area = result
    } catch (error) {
      blockers.push({
        code: 'empty-area',
        message: error instanceof Error ? error.message : 'The engraving area could not be built.',
      })
    }
  }

  const wordingIssues = captionRuleIssues(preset.startingLayers)
  // A caption that fails its wording rules should not also report the same
  // empty text as a placement problem.
  const wordingBlocked = new Set(
    wordingIssues.filter((issue) => issue.code === 'caption-required').map((issue) => issue.layerId),
  )

  const fitIssues: PublicationIssue[] = []
  const measured: Measured[] = []
  if (layers.length === 0)
    fitIssues.push({
      code: 'example-artwork',
      message: 'Add example artwork before publishing.',
    })
  if (area) {
    const fonts = options.fonts ?? {}
    for (const layer of layers) {
      try {
        const result = measure(layer, area, fonts)
        measured.push(result)
        if (!result.valid && !wordingBlocked.has(layer.id))
          fitIssues.push({
            code: 'example-artwork',
            layerId: layer.id,
            message: result.error || 'Example artwork crosses the engraving area.',
          })
      } catch (error) {
        if (!wordingBlocked.has(layer.id))
          fitIssues.push({
            code: 'example-artwork',
            layerId: layer.id,
            message: error instanceof Error ? error.message : 'The example artwork could not be measured.',
          })
      }
    }
  }

  const identityIssues: PublicationIssue[] = []
  if (!preset.variant.id.trim() || !preset.variant.name.trim())
    identityIssues.push({ code: 'variant-identity', message: 'Name the variant before publishing.' })

  const finishIssues: PublicationIssue[] = []
  const completeFinish = (option: { id: string; name: string; color?: string }) =>
    option.id.trim().length > 0 &&
    option.name.trim().length > 0 &&
    (option.color === undefined || /^#[0-9a-f]{6}$/i.test(option.color))
  const offeredIds = preset.finishes.map((option) => option.id.trim()).filter((id) => id.length > 0)
  const finishesValid =
    preset.finishes.every(completeFinish) && new Set(offeredIds).size === offeredIds.length
  if (!finishesValid)
    finishIssues.push({
      code: 'finish',
      message: 'Complete every finish option with an ID, a name and a #rrggbb color before publishing.',
    })
  else if (!preset.finishes.some((option) => option.id === variant.finishId))
    finishIssues.push({
      code: 'finish',
      message: variant.finishId
        ? 'Choose a finish offered by this preset before publishing.'
        : 'Choose a finish for the published variant.',
    })

  const provenanceIssues: PublicationIssue[] = []
  if ((preset.unnamedProvenance ?? []).length)
    provenanceIssues.push({
      code: 'provenance',
      message: 'Name every dimension in the provenance notes before publishing.',
    })

  const reviewIssues: PublicationIssue[] = []
  if (variant.review.status !== 'reviewed')
    reviewIssues.push({ code: 'review-required', message: 'Review this variant before publishing.' })
  else if (variant.review.fingerprint !== variantFingerprint(variant))
    reviewIssues.push({
      code: 'review-stale',
      message: 'This variant changed after review. Review it again before publishing.',
    })

  blockers.push(
    ...fitIssues,
    ...wordingIssues,
    ...identityIssues,
    ...finishIssues,
    ...provenanceIssues,
    ...reviewIssues,
  )

  // Marking field reach is advisory. An unset field stays a valid unknown state.
  const field = preset.markingField
  if (!field)
    advisories.push({
      code: 'machine-unknown',
      message: 'No marking field is set; machine fit is unknown.',
    })
  else if (!scaled || measured.length !== layers.length) {
    advisories.push({
      code: 'machine-unknown',
      message: 'Machine fit is unknown until the example can be measured.',
    })
  } else {
    const { fit } = checkField(field, measured, scaled)
    if (fit === 'outside')
      advisories.push({
        code: 'machine-conflict',
        message: 'The example does not fit the saved marking field as one setup.',
      })
    else if (fit === 'unknown')
      advisories.push({ code: 'machine-unknown', message: 'Machine fit is unknown.' })
  }

  return { eligible: blockers.length === 0, blockers, advisories }
}
