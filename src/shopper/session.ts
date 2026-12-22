import type { MerchantDraft } from '../merchant/draft.ts'
import type { MerchantVariant } from '../merchant/variant.ts'
import { emptyHistory, pushHistory, redoHistory, undoHistory, type ShopperHistory } from './history.ts'
import { evaluateShopperEdit, type ShopperState } from './rules.ts'

export type { ShopperEdit } from './rules.ts'

export type ShopperSession = {
  readonly preset: MerchantDraft
  readonly finishId: string
}

const histories = new WeakMap<ShopperSession, ShopperHistory<ShopperState>>()

// Sessions are snapshots: callers may hand them around freely, so keep the
// preset graph read-only as well as isolated from the source variant.
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    const record = value as unknown as Record<PropertyKey, unknown>
    for (const key of Reflect.ownKeys(value as object)) deepFreeze(record[key])
  }
  return value
}

function snapshot(session: ShopperSession): ShopperState {
  return { preset: session.preset, finishId: session.finishId }
}

function createSession(state: ShopperState, history: ShopperHistory<ShopperState>): ShopperSession {
  const session: ShopperSession = Object.freeze({
    preset: deepFreeze(state.preset),
    finishId: state.finishId,
  })
  histories.set(session, {
    past: [...history.past],
    future: [...history.future],
    ...(history.merge === undefined ? {} : { merge: history.merge }),
  })
  return session
}

export function createShopperSession(variant: MerchantVariant): ShopperSession {
  return createSession(
    { preset: structuredClone(variant.preset), finishId: variant.finishId },
    emptyHistory(),
  )
}

export type ShopperEditOptions = {
  // Consecutive edits with the same key share one undo step.
  merge?: string
}

export function applyShopperEdit(
  session: ShopperSession,
  edit: unknown,
  options: ShopperEditOptions = {},
): ShopperSession {
  const current = snapshot(session)
  const next = evaluateShopperEdit(current, edit)
  if (!next) return session
  const history = histories.get(session) ?? emptyHistory<ShopperState>()
  return createSession(next, pushHistory(history, current, options.merge))
}

export function canUndoShopper(session: ShopperSession): boolean {
  return (histories.get(session)?.past.length ?? 0) > 0
}

export function canRedoShopper(session: ShopperSession): boolean {
  return (histories.get(session)?.future.length ?? 0) > 0
}

export function undoShopper(session: ShopperSession): ShopperSession {
  const history = histories.get(session)
  if (!history) return session
  const step = undoHistory(history, snapshot(session))
  if (!step) return session
  return createSession(step.state, step.history)
}

export function redoShopper(session: ShopperSession): ShopperSession {
  const history = histories.get(session)
  if (!history) return session
  const step = redoHistory(history, snapshot(session))
  if (!step) return session
  return createSession(step.state, step.history)
}
