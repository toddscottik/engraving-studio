export type ShopperHistory<T> = {
  readonly past: readonly T[]
  readonly future: readonly T[]
  // Continuous input such as typing or a keyboard nudge shares one undo step
  // while the same merge key stays active.
  readonly merge?: string
}

export function emptyHistory<T>(): ShopperHistory<T> {
  return { past: [], future: [] }
}

export function pushHistory<T>(history: ShopperHistory<T>, previous: T, merge?: string): ShopperHistory<T> {
  if (
    merge !== undefined &&
    history.merge === merge &&
    history.future.length === 0 &&
    history.past.length > 0
  )
    return history
  return { past: [...history.past, previous], future: [], ...(merge === undefined ? {} : { merge }) }
}

export function undoHistory<T>(
  history: ShopperHistory<T>,
  current: T,
): { state: T; history: ShopperHistory<T> } | undefined {
  const state = history.past.at(-1)
  if (state === undefined) return undefined
  return {
    state,
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, current],
    },
  }
}

export function redoHistory<T>(
  history: ShopperHistory<T>,
  current: T,
): { state: T; history: ShopperHistory<T> } | undefined {
  const state = history.future.at(-1)
  if (state === undefined) return undefined
  return {
    state,
    history: {
      past: [...history.past, current],
      future: history.future.slice(0, -1),
    },
  }
}
