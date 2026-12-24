// Shared bounded Unicode code-point helpers for shopper wording validation.
// They match Array.from(text).length semantics: valid surrogate pairs count as
// one code point and unpaired surrogate code units count as one each. They stop
// as soon as the limit is exceeded and never allocate an array or normalize an
// over-limit raw string.
export const maximumRawCaptionCodePoints = 128

export function exceedsCodePointLimit(text: string, limit: number): boolean {
  if (limit < 0) return text.length > 0
  let count = 0
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) index++
    }
    count++
    if (count > limit) return true
  }
  return false
}

// Checks the raw 128-code-point cap first and only normalizes bounded raw text
// before comparing its NFC code-point count with the caption maxLength.
export function captionWordingWithinLimits(text: string, maxLength: number): boolean {
  if (exceedsCodePointLimit(text, maximumRawCaptionCodePoints)) return false
  return !exceedsCodePointLimit(text.normalize(), maxLength)
}

// Equivalent to text.trim().length === 0 without allocating a trimmed copy of
// a potentially large anonymous input.
export function isBlankWording(text: string): boolean {
  return !/\S/.test(text)
}
