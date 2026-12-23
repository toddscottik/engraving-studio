import type { Caption } from '../geometry/geometry.ts'
import type { MerchantDraft } from '../merchant/draft.ts'
import type { ShopperSession } from './session.ts'

export const shopperSubmissionKind = 'shopper-submission'
export const shopperSubmissionVersion = 1

export type ShopperSubmissionPlacement = {
  readonly layerId: string
  readonly x: number
  readonly y: number
  readonly rotation: number
  readonly size: number
  readonly curved: boolean
  readonly direction: 'up' | 'down'
  readonly radius: number
  readonly spacing: number
}

export type ShopperSubmissionFinish = {
  readonly id: string
  readonly name: string
  readonly color?: string
}

export type ShopperSubmissionSnapshot = {
  readonly kind: typeof shopperSubmissionKind
  readonly version: typeof shopperSubmissionVersion
  readonly units: 'mm'
  readonly variant: MerchantDraft['variant']
  readonly face: MerchantDraft['face']
  readonly targetId: string
  readonly targetLayerId: string
  readonly nameLayerId: string
  readonly name: string
  readonly finishId: string
  readonly finish: ShopperSubmissionFinish
  readonly placement: ShopperSubmissionPlacement
  readonly preset: MerchantDraft
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    const record = value as unknown as Record<PropertyKey, unknown>
    for (const key of Reflect.ownKeys(value as object)) deepFreeze(record[key])
  }
  return value
}

function targetCaption(preset: MerchantDraft, layerId: string): Caption {
  const layer = preset.startingLayers.find((entry) => entry.layer.id === layerId)?.layer
  if (!layer || layer.type !== 'text') throw new Error('This item has no starting caption to personalize.')
  return layer
}

export function createShopperSubmissionSnapshot(
  session: ShopperSession,
  options: { nameLayerId: string; name: string },
): ShopperSubmissionSnapshot {
  const preset = structuredClone(session.preset)
  const target = targetCaption(preset, options.nameLayerId)
  const finish = preset.finishes.find(
    (option) => option.id === session.finishId && option.id.trim().length > 0,
  )
  if (!finish) throw new Error('Choose an offered finish before submitting.')
  const snapshot: ShopperSubmissionSnapshot = {
    kind: shopperSubmissionKind,
    version: shopperSubmissionVersion,
    units: 'mm',
    variant: preset.variant,
    face: preset.face,
    targetId: target.id,
    targetLayerId: target.id,
    nameLayerId: target.id,
    name: options.name,
    finishId: session.finishId,
    finish: {
      id: finish.id,
      name: finish.name,
      ...(finish.color === undefined ? {} : { color: finish.color }),
    },
    placement: {
      layerId: target.id,
      x: target.x,
      y: target.y,
      rotation: target.rotation,
      size: target.size,
      curved: target.curved,
      direction: target.direction,
      radius: target.radius,
      spacing: target.spacing,
    },
    preset,
  }
  return deepFreeze(snapshot)
}
