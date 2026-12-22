import { draftLayers } from '../merchant/draft.ts'
import {
  merchantVariantKind,
  merchantVariantSchema,
  merchantVariantVersion,
  type MerchantVariant,
} from '../merchant/variant.ts'
import { validateDesignGeometry } from './files.ts'

export class MerchantVariantError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const reservedKeys = ['__proto__', 'prototype', 'constructor']

export function parseMerchantVariant(value: unknown): MerchantVariant {
  if (
    isRecord(value) &&
    value.kind === merchantVariantKind &&
    typeof value.version === 'number' &&
    value.version > merchantVariantVersion
  )
    throw new MerchantVariantError('This merchant variant needs a newer version of Engraving Studio.')
  const preset = isRecord(value) ? value.preset : undefined
  const provenance = isRecord(preset) ? preset.provenance : undefined
  if (isRecord(provenance) && reservedKeys.some((key) => Object.hasOwn(provenance, key)))
    throw new MerchantVariantError(
      'This merchant variant is invalid (preset.provenance): choose a dimension name that is not reserved.',
    )
  const parsed = merchantVariantSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue?.path.length ? ` (${issue.path.join('.')})` : ''
    throw new MerchantVariantError(
      issue
        ? `This merchant variant is invalid${where}: ${issue.message}`
        : 'This merchant variant is invalid.',
    )
  }
  const variant = parsed.data
  try {
    validateDesignGeometry(variant.preset.surface, draftLayers(variant.preset))
  } catch (error) {
    throw new MerchantVariantError(
      error instanceof Error ? error.message : 'The merchant variant contains invalid geometry.',
    )
  }
  return variant
}

export function openMerchantVariant(text: string): MerchantVariant {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new MerchantVariantError('Choose a valid merchant variant file.')
  }
  return parseMerchantVariant(value)
}

export function serializeMerchantVariant(variant: MerchantVariant): string {
  return JSON.stringify(parseMerchantVariant(variant))
}
