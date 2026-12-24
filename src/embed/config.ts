export type EmbedConfig = {
  readonly shopId: string
  readonly variantId: string
  readonly apiBase: string
  readonly cartUrl: string
  readonly lineId?: string
}

export type EmbedConfigResult =
  { readonly ok: true; readonly config: EmbedConfig } | { readonly ok: false; readonly error: string }

const identifierPattern = /^[A-Za-z0-9._~-]{1,200}$/
const lineIdPattern = /^[A-Za-z0-9._~-]{1,64}$/

function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && identifierPattern.test(value) && !/^\.+$/.test(value)
}

function isLineId(value: unknown): value is string {
  return typeof value === 'string' && lineIdPattern.test(value) && !/^\.+$/.test(value)
}

function sameOriginPath(
  value: string,
  origin: string,
  label: string,
  allowSearch: boolean,
): { ok: true; path: string } | { ok: false; error: string } {
  let base: URL
  try {
    base = new URL(origin)
  } catch {
    return { ok: false, error: 'The embed page has no valid origin.' }
  }
  let url: URL
  try {
    url = new URL(value, base.origin + '/')
  } catch {
    return { ok: false, error: `${label} is not a valid URL or path.` }
  }
  if (url.origin !== base.origin) {
    return {
      ok: false,
      error: `${label} must be same-origin. Use the storefront's same-origin proxy; direct cross-origin service calls are not supported.`,
    }
  }
  if (/^[\\/]{2}/.test(value.trim())) {
    return {
      ok: false,
      error: `${label} must be a same-origin path without a double leading slash.`,
    }
  }
  if (url.hash) return { ok: false, error: `${label} must not include a fragment.` }
  if (!allowSearch && url.search) return { ok: false, error: `${label} must not include a query string.` }
  if (!url.pathname.startsWith('/') || url.pathname.startsWith('//')) {
    return {
      ok: false,
      error: `${label} must be a same-origin path without a double leading slash.`,
    }
  }
  const normalizedPath = allowSearch ? url.pathname : url.pathname.replace(/\/+$/, '')
  if (normalizedPath !== '' && (!normalizedPath.startsWith('/') || normalizedPath.startsWith('//'))) {
    return {
      ok: false,
      error: `${label} must be a same-origin path without a double leading slash.`,
    }
  }
  const path = allowSearch ? normalizedPath + url.search : normalizedPath
  try {
    const resolved = new URL(path === '' ? '/' : path, base.origin + '/')
    if (resolved.origin !== base.origin) {
      return {
        ok: false,
        error: `${label} must be same-origin. Use the storefront's same-origin proxy; direct cross-origin service calls are not supported.`,
      }
    }
  } catch {
    return { ok: false, error: `${label} is not a valid URL or path.` }
  }
  return { ok: true, path }
}

function recordValue(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const entry = (value as Record<string, unknown>)[key]
  return typeof entry === 'string' ? entry : undefined
}

// Query parameters override window.__ENGRAVING_EMBED_CONFIG__, which overrides
// defaults. apiBase and cartUrl are normalized and must stay same-origin.
export function parseEmbedConfig(search: string, globalConfig: unknown, origin: string): EmbedConfigResult {
  let params: URLSearchParams
  try {
    params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  } catch {
    return { ok: false, error: 'The embed query string could not be parsed.' }
  }
  const pick = (key: string): string | undefined => {
    const query = params.get(key)
    if (query !== null && query.trim() !== '') return query.trim()
    const global = recordValue(globalConfig, key)
    if (global !== undefined && global.trim() !== '') return global.trim()
    return undefined
  }

  const shopId = pick('shopId')
  if (!isIdentifier(shopId)) {
    return { ok: false, error: 'Embed configuration needs a valid shopId.' }
  }
  const variantId = pick('variantId')
  if (!isIdentifier(variantId)) {
    return { ok: false, error: 'Embed configuration needs a valid variantId.' }
  }

  const apiBaseResult = sameOriginPath(pick('apiBase') ?? '/api/engraving', origin, 'apiBase', false)
  if (!apiBaseResult.ok) return apiBaseResult

  const cartUrlRaw = pick('cartUrl')
  if (cartUrlRaw === undefined) {
    return { ok: false, error: 'Embed configuration needs a same-origin cartUrl.' }
  }
  const cartUrlResult = sameOriginPath(cartUrlRaw, origin, 'cartUrl', true)
  if (!cartUrlResult.ok) return cartUrlResult
  if (!cartUrlResult.path || cartUrlResult.path === '/') {
    return { ok: false, error: 'cartUrl must name the storefront cart endpoint.' }
  }

  const lineIdRaw = pick('lineId')
  if (lineIdRaw !== undefined && !isLineId(lineIdRaw)) {
    return { ok: false, error: 'Embed configuration has an invalid lineId.' }
  }

  return {
    ok: true,
    config: {
      shopId,
      variantId,
      apiBase: apiBaseResult.path,
      cartUrl: cartUrlResult.path,
      ...(lineIdRaw === undefined ? {} : { lineId: lineIdRaw }),
    },
  }
}
