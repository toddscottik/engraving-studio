import {
  draftLayers,
  merchantDraftKind,
  merchantDraftSchema,
  merchantDraftVersion,
  type MerchantDraft,
} from '../merchant/draft.ts'
import { validateDesignGeometry } from './files.ts'

export class MerchantDraftError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const reservedKeys = ['__proto__', 'prototype', 'constructor']

export function parseMerchantDraft(value: unknown): MerchantDraft {
  if (
    isRecord(value) &&
    value.kind === merchantDraftKind &&
    typeof value.version === 'number' &&
    value.version > merchantDraftVersion
  )
    throw new MerchantDraftError('This merchant draft needs a newer version of Engraving Studio.')
  const provenance = isRecord(value) ? value.provenance : undefined
  if (isRecord(provenance) && reservedKeys.some((key) => Object.hasOwn(provenance, key)))
    throw new MerchantDraftError(
      'This merchant draft is invalid (provenance): choose a dimension name that is not reserved.',
    )
  const parsed = merchantDraftSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue?.path.length ? ` (${issue.path.join('.')})` : ''
    throw new MerchantDraftError(
      issue ? `This merchant draft is invalid${where}: ${issue.message}` : 'This merchant draft is invalid.',
    )
  }
  const draft = parsed.data
  try {
    validateDesignGeometry(draft.surface, draftLayers(draft))
  } catch (error) {
    throw new MerchantDraftError(
      error instanceof Error ? error.message : 'The merchant draft contains invalid geometry.',
    )
  }
  return draft
}

export function openMerchantDraft(text: string): MerchantDraft {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new MerchantDraftError('Choose a valid merchant draft file.')
  }
  return parseMerchantDraft(value)
}

export function serializeMerchantDraft(draft: MerchantDraft): string {
  return JSON.stringify(parseMerchantDraft(draft))
}
