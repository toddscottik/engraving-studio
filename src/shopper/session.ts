import type { MerchantDraft } from '../merchant/draft.ts'
import type { MerchantVariant } from '../merchant/variant.ts'
import { emptyHistory, pushHistory, redoHistory, undoHistory, type ShopperHistory } from './history.ts'
import { evaluateShopperEdit, type ShopperState } from './rules.ts'

export type { ShopperEdit } from './rules.ts'

export type ShopperSession = {
  readonly preset: MerchantDraft
  readonly finishId: string
  // Optional guided input provenance: null distinguishes the unentered example
  // from an explicitly typed spelling that matches the example text.
  readonly nameInput?: string | null
}

type ShopperSessionState = ShopperState & { nameInput?: string | null }

const histories = new WeakMap<ShopperSession, ShopperHistory<ShopperSessionState>>()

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

function snapshot(session: ShopperSession): ShopperSessionState {
  return {
    preset: session.preset,
    finishId: session.finishId,
    ...(session.nameInput === undefined ? {} : { nameInput: session.nameInput }),
  }
}

function createSession(
  state: ShopperSessionState,
  history: ShopperHistory<ShopperSessionState>,
): ShopperSession {
  const session: ShopperSession = Object.freeze({
    preset: deepFreeze(state.preset),
    finishId: state.finishId,
    ...(state.nameInput === undefined ? {} : { nameInput: state.nameInput }),
  })
  histories.set(session, {
    past: [...history.past],
    future: [...history.future],
    ...(history.merge === undefined ? {} : { merge: history.merge }),
  })
  return session
}

export function createShopperSession(
  variant: MerchantVariant,
  options: { nameInput?: string | null } = {},
): ShopperSession {
  return createSession(
    {
      preset: structuredClone(variant.preset),
      finishId: variant.finishId,
      ...(options.nameInput === undefined ? {} : { nameInput: options.nameInput }),
    },
    emptyHistory(),
  )
}

export type ShopperEditOptions = {
  // Consecutive edits with the same key share one undo step.
  merge?: string
  // Guided wording edits store the entered spelling alongside the session
  // snapshot so undo/redo and merged edits keep example versus explicit input.
  nameInput?: string | null
}

export function applyShopperEdit(
  session: ShopperSession,
  edit: unknown,
  options: ShopperEditOptions = {},
): ShopperSession {
  const current = snapshot(session)
  const evaluated = evaluateShopperEdit(current, edit)
  if (!evaluated) return session
  const next: ShopperSessionState = { ...evaluated }
  if ('nameInput' in options && options.nameInput !== undefined) next.nameInput = options.nameInput
  else if (current.nameInput !== undefined) next.nameInput = current.nameInput
  const history = histories.get(session) ?? emptyHistory<ShopperSessionState>()
  return createSession(next, pushHistory(history, current, options.merge))
}

// Record an explicitly entered spelling that does not change the preset (for
// example typing the example's exact spelling). This is a real session change
// with its own undo step and clears any stale redo branch, while repeated
// entries of the same spelling do not add another step.
export function setShopperNameInput(session: ShopperSession, nameInput: string | null): ShopperSession {
  if (session.nameInput === nameInput) return session
  const current = snapshot(session)
  const history = histories.get(session) ?? emptyHistory<ShopperSessionState>()
  return createSession({ ...current, nameInput }, pushHistory(history, current))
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
