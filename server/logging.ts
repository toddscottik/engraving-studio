const authoredErrors = new WeakSet<Error>()
const safeTokenPattern = /^[A-Za-z0-9_.-]{1,64}$/

// Marks an error whose message was authored by this service and contains no
// raw driver, request, token or credential-shaped text. Only these messages are
// eligible to be logged verbatim.
export function authoredError(message: string): Error {
  const error = new Error(message)
  authoredErrors.add(error)
  return error
}

// Stable, credential-safe diagnostic for logs. Never includes lower-layer
// error.message text; keeps a vetted error name and optional machine code.
export function errorLogSummary(error: unknown): string {
  if (error instanceof Error && authoredErrors.has(error)) return error.message
  if (!(error instanceof Error)) return `non-error thrown (${typeof error})`
  const rawName = error.name
  const name = typeof rawName === 'string' && safeTokenPattern.test(rawName) ? rawName : 'Error'
  const rawCode = (error as { code?: unknown }).code
  const code = typeof rawCode === 'string' && safeTokenPattern.test(rawCode) ? rawCode : undefined
  return code ? `${name} (code=${code})` : name
}

export function errorLogSummaryWithCause(error: unknown): string {
  const summary = errorLogSummary(error)
  if (error instanceof Error && error.cause !== undefined) {
    return `${summary}; cause=${errorLogSummary(error.cause)}`
  }
  return summary
}
