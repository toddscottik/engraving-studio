export const maximumIdentifierLength = 200
const urlSafeIdentifierPattern = /^[A-Za-z0-9._~-]+$/
const dotOnlyPattern = /^\.+$/

// Returns false for NUL characters and ill-formed UTF-16 (unpaired surrogates)
// while accepting valid non-BMP surrogate pairs and ordinary Unicode text.
export function isWellFormedPersistedText(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code === 0) return false
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false
      index += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false
    }
  }
  return true
}

// Shared URL-safe shop and variant identifier contract: 1-200 ASCII
// unreserved characters, excluding dot-only segments that URL parsers
// normalize (for example "." and ".."). No whitespace, slashes, percent,
// question marks, control characters or non-ASCII/ill-formed UTF-16 characters.
export function isUrlSafeIdentifier(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= maximumIdentifierLength &&
    urlSafeIdentifierPattern.test(value) &&
    !dotOnlyPattern.test(value)
  )
}

// Recursively finds the first persisted string or object key that PostgreSQL
// text/jsonb would reject (NUL or ill-formed UTF-16). Returns a safe field path
// without echoing the offending value itself.
export function findInvalidPersistedText(value: unknown, path = '', depth = 0): string | undefined {
  if (depth > 64) return path || '<root>'
  if (typeof value === 'string') return isWellFormedPersistedText(value) ? undefined : path || '<value>'
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const found = findInvalidPersistedText(value[index], `${path}[${index}]`, depth + 1)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (typeof value === 'object' && value !== null) {
    for (const key of Object.keys(value)) {
      if (!isWellFormedPersistedText(key)) return `${path || '<root>'}.<key>`
      const found = findInvalidPersistedText(
        (value as Record<string, unknown>)[key],
        path ? `${path}.${key}` : key,
        depth + 1,
      )
      if (found !== undefined) return found
    }
  }
  return undefined
}
