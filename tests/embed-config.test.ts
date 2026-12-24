import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEmbedConfig, type EmbedConfig } from '../src/embed/config.ts'

const origin = 'https://shop.example'

function valid(overrides: Record<string, unknown> = {}): EmbedConfig {
  const result = parseEmbedConfig(
    '?shopId=workshop-a&variantId=ring-56t&cartUrl=%2Fcart.php',
    overrides,
    origin,
  )
  assert.equal(result.ok, true, result.ok ? '' : result.error)
  return (result as { ok: true; config: EmbedConfig }).config
}

function rejected(
  search: string,
  globalConfig: unknown = undefined,
  why: RegExp = /./,
  host = origin,
): string {
  const result = parseEmbedConfig(search, globalConfig, host)
  assert.equal(result.ok, false, `expected rejection for ${search}`)
  if (result.ok) throw new Error('unreachable')
  assert.match(result.error, why)
  return result.error
}

test('embed config applies query > global > default precedence and trims values', () => {
  assert.deepEqual(valid(), {
    shopId: 'workshop-a',
    variantId: 'ring-56t',
    apiBase: '/api/engraving',
    cartUrl: '/cart.php',
  })

  assert.deepEqual(
    parseEmbedConfig(
      '',
      {
        shopId: 'global-shop',
        variantId: 'global-variant',
        apiBase: '/global/api/',
        cartUrl: '/global/cart',
        lineId: 'global-line',
      },
      origin,
    ),
    {
      ok: true,
      config: {
        shopId: 'global-shop',
        variantId: 'global-variant',
        apiBase: '/global/api',
        cartUrl: '/global/cart',
        lineId: 'global-line',
      },
    },
  )

  assert.deepEqual(
    parseEmbedConfig(
      '?shopId=%20query-shop%20&variantId=query-variant&lineId=query-line',
      {
        shopId: 'global-shop',
        variantId: 'global-variant',
        apiBase: '/global/api',
        cartUrl: '/global/cart',
        lineId: 'global-line',
      },
      origin,
    ),
    {
      ok: true,
      config: {
        shopId: 'query-shop',
        variantId: 'query-variant',
        apiBase: '/global/api',
        cartUrl: '/global/cart',
        lineId: 'query-line',
      },
    },
  )

  // Blank query values fall through to the configured global, and unknown
  // global or query keys are ignored.
  assert.deepEqual(
    parseEmbedConfig(
      '?shopId=&variantId=%20&cartUrl=&ignored=value',
      {
        shopId: 'global-shop',
        variantId: 'global-variant',
        cartUrl: '/global/cart',
        extra: 'ignored',
      },
      origin,
    ),
    {
      ok: true,
      config: {
        shopId: 'global-shop',
        variantId: 'global-variant',
        apiBase: '/api/engraving',
        cartUrl: '/global/cart',
      },
    },
  )

  // Non-string global entries are not trusted as configuration values.
  assert.deepEqual(
    parseEmbedConfig(
      '?shopId=workshop-a&variantId=ring-56t&cartUrl=%2Fcart.php',
      { apiBase: 42, lineId: { value: 'x' } },
      origin,
    ),
    {
      ok: true,
      config: {
        shopId: 'workshop-a',
        variantId: 'ring-56t',
        apiBase: '/api/engraving',
        cartUrl: '/cart.php',
      },
    },
  )
})

test('embed config accepts same-origin absolute and relative paths, normalizing apiBase and preserving cart query', () => {
  const parsed = parseEmbedConfig(
    '?shopId=Shop_1.2~x-y&variantId=ring-56t&apiBase=https%3A%2F%2Fshop.example%2Fproxy%2Fembed%2F&cartUrl=https%3A%2F%2Fshop.example%2Fcart.php%3Fmode%3Dedit%26line%3Da',
    undefined,
    origin,
  )
  assert.deepEqual(parsed, {
    ok: true,
    config: {
      shopId: 'Shop_1.2~x-y',
      variantId: 'ring-56t',
      apiBase: '/proxy/embed',
      cartUrl: '/cart.php?mode=edit&line=a',
    },
  })

  assert.deepEqual(
    parseEmbedConfig(
      '?shopId=workshop-a&variantId=ring-56t&apiBase=proxy%2Fembed%2F&cartUrl=cart.php%3Fstep%3D1&lineId=line_1.2~a-b',
      undefined,
      origin,
    ),
    {
      ok: true,
      config: {
        shopId: 'workshop-a',
        variantId: 'ring-56t',
        apiBase: '/proxy/embed',
        cartUrl: '/cart.php?step=1',
        lineId: 'line_1.2~a-b',
      },
    },
  )

  assert.equal(valid({ apiBase: '/' }).apiBase, '')
  assert.equal(valid({ apiBase: 'https://shop.example/' }).apiBase, '')
  assert.equal(valid({ apiBase: './proxy/embed/' }).apiBase, '/proxy/embed')
  assert.equal(valid({ cartUrl: './cart.php' }).cartUrl, '/cart.php')
})

test('embed config rejects double-leading-slash, backslash and normalized ambiguous paths', () => {
  for (const value of [
    '//shop.example//api',
    '\\\\shop.example\\api',
    'https://shop.example//evil.test/api',
    '/\\\\evil.example/api',
    '\\\\/evil.example/api',
  ]) {
    const message = rejected(
      `?shopId=workshop-a&variantId=ring-56t&cartUrl=%2Fcart.php&apiBase=${encodeURIComponent(value)}`,
      undefined,
      /same-origin/,
    )
    assert.match(message, /apiBase/)
  }
  for (const value of [
    '//shop.example//cart.php',
    '\\\\shop.example\\cart.php',
    'https://shop.example//evil.test/cart.php',
    '/\\evil.example/cart.php',
    '\\/evil.example/cart.php',
  ]) {
    const message = rejected(
      `?shopId=workshop-a&variantId=ring-56t&cartUrl=${encodeURIComponent(value)}`,
      undefined,
      /same-origin/,
    )
    assert.match(message, /cartUrl/)
  }
  rejected(
    `?shopId=workshop-a&variantId=ring-56t&cartUrl=%2Fcart.php&apiBase=${encodeURIComponent('//shop.example//api')}`,
    undefined,
    /apiBase must be a same-origin path without a double leading slash/,
  )
  rejected(
    `?shopId=workshop-a&variantId=ring-56t&apiBase=%2Fapi&cartUrl=${encodeURIComponent('https://shop.example//evil.test/cart.php')}`,
    undefined,
    /cartUrl must be a same-origin path without a double leading slash/,
  )
})

test('embed config rejects cross-origin, query/hash apiBase, fragment cartUrl and missing paths', () => {
  for (const apiBase of [
    'https://evil.example/api',
    '//evil.example/api',
    'http://shop.example:444/api',
    'https://shop.example.evil.test/api',
  ]) {
    rejected(
      `?shopId=workshop-a&variantId=ring-56t&cartUrl=%2Fcart.php&apiBase=${encodeURIComponent(apiBase)}`,
      undefined,
      /apiBase must be same-origin/,
    )
  }
  for (const cartUrl of [
    'https://evil.example/cart.php',
    '//evil.example/cart.php',
    'https://shop.example:444/cart.php',
  ]) {
    rejected(
      `?shopId=workshop-a&variantId=ring-56t&cartUrl=${encodeURIComponent(cartUrl)}`,
      undefined,
      /cartUrl must be same-origin/,
    )
  }
  for (const apiBase of ['/api?token=1', '/api#fragment', '/api/?x=1#f']) {
    rejected(
      `?shopId=workshop-a&variantId=ring-56t&cartUrl=%2Fcart.php&apiBase=${encodeURIComponent(apiBase)}`,
      undefined,
      /apiBase must not include a (query string|fragment)/,
    )
  }
  rejected(
    '?shopId=workshop-a&variantId=ring-56t&cartUrl=%2Fcart.php%23fragment',
    undefined,
    /cartUrl must not include a fragment/,
  )
  rejected(
    '?shopId=workshop-a&variantId=ring-56t&cartUrl=%2F',
    undefined,
    /cartUrl must name the storefront cart endpoint/,
  )
  rejected('?shopId=workshop-a&variantId=ring-56t', undefined, /needs a same-origin cartUrl/)
  rejected(
    '?shopId=workshop-a&variantId=ring-56t&cartUrl=%2Fcart.php',
    undefined,
    /no valid origin/,
    'not a url',
  )
})

test('embed config requires valid identifiers, valid line ids and rejects dot-only or malformed values', () => {
  for (const search of [
    '?variantId=ring-56t&cartUrl=%2Fcart.php',
    '?shopId=&variantId=ring-56t&cartUrl=%2Fcart.php',
    '?shopId=..&variantId=ring-56t&cartUrl=%2Fcart.php',
    '?shopId=...&variantId=ring-56t&cartUrl=%2Fcart.php',
    '?shopId=bad%2Fshop&variantId=ring-56t&cartUrl=%2Fcart.php',
    '?shopId=bad%20shop&variantId=ring-56t&cartUrl=%2Fcart.php',
    '?shopId=bad%00shop&variantId=ring-56t&cartUrl=%2Fcart.php',
    '?shopId=shop%25&variantId=ring-56t&cartUrl=%2Fcart.php',
    `?shopId=${'a'.repeat(201)}&variantId=ring-56t&cartUrl=%2Fcart.php`,
  ]) {
    rejected(search, undefined, /valid shopId/)
  }
  for (const search of [
    '?shopId=workshop-a&cartUrl=%2Fcart.php',
    '?shopId=workshop-a&variantId=ring%2F56t&cartUrl=%2Fcart.php',
    '?shopId=workshop-a&variantId=ring%2056t&cartUrl=%2Fcart.php',
    '?shopId=workshop-a&variantId=..&cartUrl=%2Fcart.php',
    `?shopId=workshop-a&variantId=${'v'.repeat(201)}&cartUrl=%2Fcart.php`,
  ]) {
    rejected(search, undefined, /valid variantId/)
  }
  for (const lineId of ['..', '...', 'line%2Fid', 'line%20id', 'line%00id', 'a'.repeat(65)]) {
    rejected(
      `?shopId=workshop-a&variantId=ring-56t&cartUrl=%2Fcart.php&lineId=${lineId}`,
      undefined,
      /invalid lineId/,
    )
  }
  assert.equal(valid({ lineId: 'line-a_1.2~' }).lineId, 'line-a_1.2~')
  assert.equal(valid({ lineId: 'a'.repeat(64) }).lineId, 'a'.repeat(64))
})
