import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { EmbedConfig } from '../src/embed/config.ts'
import {
  attachCartLine,
  EmbedServiceError,
  openShopperSession,
  postShopperSubmission,
  RevisionStaleError,
  serializeShopperSubmissionRequest,
  type OpenedSession,
} from '../src/embed/service.ts'
import { buildShopperSubmissionRequest } from '../src/shopper/serviceRequest.ts'
import { createShopperSession } from '../src/shopper/session.ts'
import { createShopperSubmissionSnapshot } from '../src/shopper/submission.ts'
import { chainringDraft, pinnedFontSessionData, variantFromDraft } from './embed-fixtures.ts'

const shopId = 'workshop-a'
const variantId = 'ring-56t'
const sessionId = '11111111-2222-4333-8444-555555555555'
const revisionId = '22222222-3333-4444-8555-666666666666'
const submissionId = '33333333-4444-4555-8666-777777777777'
const config: EmbedConfig = {
  shopId,
  variantId,
  apiBase: '/api/engraving',
  cartUrl: '/cart.php',
}

const variant = variantFromDraft(chainringDraft())
const variantPinned = pinnedFontSessionData(variant)

type FetchCall = {
  url: string
  method: string
  headers: Headers
  body: BodyInit | null | undefined
  credentials: RequestCredentials | undefined
  cache: RequestCache | undefined
  redirect: RequestRedirect | undefined
}

type FetchReply = Response | Promise<Response> | Error

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(typeof value === 'string' ? value : JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function fakeFetch(reply: FetchReply | ((call: FetchCall) => FetchReply)) {
  const calls: FetchCall[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: FetchCall = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: init?.body,
      credentials: init?.credentials,
      cache: init?.cache,
      redirect: init?.redirect,
    }
    calls.push(call)
    const result = typeof reply === 'function' ? reply(call) : reply
    if (result instanceof Error) throw result
    return result
  }) as typeof fetch
  return { fetchImpl, calls }
}

async function expectEmbedError(
  run: () => Promise<unknown>,
  expected: { status: number | null; code: string; message?: RegExp },
): Promise<EmbedServiceError> {
  try {
    await run()
  } catch (error) {
    assert.ok(error instanceof EmbedServiceError, `Unexpected error: ${String(error)}`)
    assert.equal(error.status, expected.status)
    assert.equal(error.code, expected.code)
    if (expected.message) assert.match(error.message, expected.message)
    return error
  }
  assert.fail(`Expected EmbedServiceError ${expected.code}`)
}

function openedSession(): OpenedSession {
  return {
    sessionId,
    revisionId,
    shopId,
    variantId,
    variant: variantFromDraft(chainringDraft()),
    fonts: {},
  }
}

function requestJsonFor(session: OpenedSession, name: string): string {
  const shopper = createShopperSession(session.variant)
  const snapshot = createShopperSubmissionSnapshot(shopper, { nameLayerId: 'caption', name })
  return serializeShopperSubmissionRequest(session, snapshot)
}

test('openShopperSession posts the pinned shop/variant request and parses the variant content', async () => {
  const sessionResponse = {
    sessionId,
    revisionId,
    shopId,
    variantId,
    content: variant,
    assets: variantPinned.assets,
    manifest: variantPinned.manifest,
    createdAt: '2026-12-24T12:00:00.000Z',
  }
  const { fetchImpl, calls } = fakeFetch(jsonResponse(sessionResponse, 201))
  const opened = await openShopperSession(config, fetchImpl)
  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.equal(call.url, `/api/engraving/shops/${shopId}/variants/${variantId}/shopper-sessions`)
  assert.equal(call.method, 'POST')
  assert.equal(call.headers.get('content-type'), 'application/json')
  assert.equal(call.headers.get('accept'), 'application/json')
  assert.equal(call.body, '{}')
  assert.equal(call.credentials, 'omit')
  assert.equal(call.cache, 'no-store')
  assert.equal(call.redirect, 'error')
  assert.equal(opened.sessionId, sessionId)
  assert.equal(opened.revisionId, revisionId)
  assert.equal(opened.shopId, shopId)
  assert.equal(opened.variantId, variantId)
  assert.deepEqual(opened.variant.preset, variant.preset)
  assert.equal(opened.variant.finishId, variant.finishId)
  assert.deepEqual(Object.keys(opened.fonts).sort(), ['Inter', 'Oswald'])
  assert.equal(opened.fonts.Inter?.length, 2)
  assert.equal(opened.fonts.Oswald?.length, 2)
  assert.ok(opened.fonts.Inter?.[0]?.names?.fontFamily?.en) // parsed pinned WOFF face

  // Missing review metadata defaults to unreviewed during client parsing.
  const withoutReview = { ...variant }
  delete (withoutReview as { review?: unknown }).review
  const parsedDefault = await openShopperSession(
    config,
    fakeFetch(jsonResponse({ ...sessionResponse, content: withoutReview })).fetchImpl,
  )
  assert.deepEqual(parsedDefault.variant.review, { status: 'unreviewed' })

  // Encoded identifiers and a custom apiBase are reflected in the URL.
  const custom = {
    ...config,
    shopId: 'Shop_1.2~x',
    variantId: 'ring_56t-a',
    apiBase: '/proxy/api',
  }
  const customResult = await openShopperSession(
    custom,
    fakeFetch((call) => {
      assert.equal(call.url, '/proxy/api/shops/Shop_1.2~x/variants/ring_56t-a/shopper-sessions')
      return jsonResponse({
        ...sessionResponse,
        shopId: custom.shopId,
        variantId: custom.variantId,
      })
    }).fetchImpl,
  )
  assert.equal(customResult.shopId, custom.shopId)
  assert.equal(customResult.variantId, custom.variantId)
})

test('openShopperSession maps network, HTTP, malformed scope and invalid content errors', async () => {
  await expectEmbedError(() => openShopperSession(config, fakeFetch(new Error('offline')).fetchImpl), {
    status: null,
    code: 'network',
    message: /temporarily unavailable/,
  })
  await expectEmbedError(
    () =>
      openShopperSession(config, fakeFetch(jsonResponse({ error: 'variant_not_published' }, 404)).fetchImpl),
    {
      status: 404,
      code: 'variant_not_published',
      message: /not available for this product yet/,
    },
  )
  await expectEmbedError(
    () => openShopperSession(config, fakeFetch(jsonResponse({ error: 'not_found' }, 404)).fetchImpl),
    { status: 404, code: 'not_found', message: /not available for this product yet/ },
  )
  await expectEmbedError(
    () =>
      openShopperSession(config, fakeFetch(jsonResponse({ error: 'service_unavailable' }, 503)).fetchImpl),
    { status: 503, code: 'service_unavailable', message: /temporarily unavailable/ },
  )
  await expectEmbedError(
    () => openShopperSession(config, fakeFetch(jsonResponse({ error: 'boom' }, 500)).fetchImpl),
    { status: 500, code: 'boom', message: /status 500/ },
  )
  await expectEmbedError(
    () => openShopperSession(config, fakeFetch(jsonResponse('not json', 500)).fetchImpl),
    { status: 500, code: 'http_error', message: /status 500/ },
  )
  await expectEmbedError(
    () => openShopperSession(config, fakeFetch(jsonResponse('not json', 201)).fetchImpl),
    { status: 201, code: 'invalid_response' },
  )
  const base = {
    sessionId,
    revisionId,
    shopId,
    variantId,
    content: variant,
    assets: variantPinned.assets,
    manifest: variantPinned.manifest,
  }
  const invalidCases: Array<{ body: unknown; code: string }> = [
    { body: { ...base, shopId: 'other-shop' }, code: 'invalid_response' },
    { body: { ...base, variantId: 'other-variant' }, code: 'invalid_response' },
    { body: { ...base, sessionId: 'not-a-uuid' }, code: 'invalid_response' },
    { body: { ...base, revisionId: 'not-a-uuid' }, code: 'invalid_response' },
    { body: { ...base, content: null }, code: 'invalid_content' },
    { body: { ...base, content: { ...variant, version: 2 } }, code: 'invalid_content' },
    { body: { ...base, content: { ...variant, preset: { invalid: true } } }, code: 'invalid_content' },
    { body: [], code: 'invalid_response' },
    { body: null, code: 'invalid_response' },
  ]
  for (const { body, code } of invalidCases) {
    await expectEmbedError(() => openShopperSession(config, fakeFetch(jsonResponse(body, 201)).fetchImpl), {
      status: 201,
      code,
    })
  }
  const firstAsset = variantPinned.assets[0]
  assert.ok(firstAsset)
  const badPinnedCases: unknown[] = [
    { ...base, assets: undefined },
    { ...base, manifest: undefined },
    { ...base, assets: [] },
    {
      ...base,
      assets: [{ ...firstAsset, mediaType: 'application/octet-stream' }, ...variantPinned.assets.slice(1)],
    },
    {
      ...base,
      manifest: { ...variantPinned.manifest, [firstAsset.name]: '0'.repeat(64) },
    },
    {
      ...base,
      assets: [{ ...firstAsset, contentBase64: 'not-base64' }, ...variantPinned.assets.slice(1)],
    },
  ]
  for (const body of badPinnedCases) {
    await expectEmbedError(() => openShopperSession(config, fakeFetch(jsonResponse(body, 201)).fetchImpl), {
      status: 201,
      code: 'invalid_pinned_fonts',
      message: /pinned lettering fonts could not be loaded/,
    })
  }
})

test('openShopperSession maps unavailable Web Crypto subtle to invalid_pinned_fonts without fallback', async () => {
  const sessionResponse = {
    sessionId,
    revisionId,
    shopId,
    variantId,
    content: variant,
    assets: variantPinned.assets,
    manifest: variantPinned.manifest,
    createdAt: '2026-12-24T12:00:00.000Z',
  }
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  try {
    Object.defineProperty(globalThis, 'crypto', {
      value: { subtle: undefined },
      configurable: true,
      writable: true,
    })
    await expectEmbedError(
      () => openShopperSession(config, fakeFetch(jsonResponse(sessionResponse, 201)).fetchImpl),
      {
        status: 201,
        code: 'invalid_pinned_fonts',
        message: /secure context \(HTTPS or localhost\)/,
      },
    )
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor)
    else Reflect.deleteProperty(globalThis, 'crypto')
  }
  const opened = await openShopperSession(config, fakeFetch(jsonResponse(sessionResponse, 201)).fetchImpl)
  assert.deepEqual(Object.keys(opened.fonts).sort(), ['Inter', 'Oswald'])
})

test('postShopperSubmission sends the exact strict body and validates the successful response', async () => {
  const session = openedSession()
  const requestJson = requestJsonFor(session, 'ALPINE')
  const shopper = createShopperSession(session.variant)
  const snapshot = createShopperSubmissionSnapshot(shopper, {
    nameLayerId: 'caption',
    name: 'ALPINE',
  })
  assert.deepEqual(
    JSON.parse(requestJson),
    buildShopperSubmissionRequest(session.variant, snapshot, { sessionId, revisionId }),
  )

  const successBody = {
    submissionId,
    sessionId: sessionId.toUpperCase(),
    shopId,
    variantId,
    revisionId,
    fit: { valid: true },
  }
  const { fetchImpl, calls } = fakeFetch(jsonResponse(successBody, 201))
  const result = await postShopperSubmission(config, session, requestJson, fetchImpl)
  assert.deepEqual(result, { submissionId })
  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.equal(
    call.url,
    `/api/engraving/shops/${shopId}/variants/${variantId}/shopper-sessions/${sessionId}/submissions`,
  )
  assert.equal(call.method, 'POST')
  assert.equal(call.headers.get('content-type'), 'application/json')
  assert.equal(call.headers.get('accept'), 'application/json')
  assert.equal(call.body, requestJson)
  assert.equal(call.credentials, 'omit')
  assert.equal(call.cache, 'no-store')
  assert.equal(call.redirect, 'error')

  const badResponses: Array<{ body: unknown; code?: string }> = [
    { body: { ...successBody, submissionId: 'not-a-uuid' } },
    { body: { ...successBody, sessionId: '44444444-5555-4666-8777-888888888888' } },
    { body: { ...successBody, shopId: 'other-shop' } },
    { body: { ...successBody, variantId: 'other-variant' } },
    { body: { ...successBody, fit: undefined } },
    { body: { ...successBody, fit: { valid: false } } },
    { body: { ...successBody, fit: 'yes' } },
    { body: 'not-json' },
    { body: [] },
  ]
  for (const bad of badResponses) {
    await expectEmbedError(
      () =>
        postShopperSubmission(config, session, requestJson, fakeFetch(jsonResponse(bad.body, 201)).fetchImpl),
      { status: 201, code: 'invalid_response' },
    )
  }
})

test('postShopperSubmission maps 409 stale, mismatch and conflict errors distinctly', async () => {
  const session = openedSession()
  const requestJson = requestJsonFor(session, 'ALPINE')
  const send = (status: number, body: unknown) =>
    postShopperSubmission(config, session, requestJson, fakeFetch(jsonResponse(body, status)).fetchImpl)

  try {
    await send(409, { error: 'revision_stale' })
    assert.fail('expected RevisionStaleError')
  } catch (error) {
    assert.ok(error instanceof RevisionStaleError)
    assert.equal(error.name, 'RevisionStaleError')
    assert.match(error.message, /preset changed/i)
  }
  for (const code of ['session_mismatch', 'revision_mismatch']) {
    await expectEmbedError(() => send(409, { error: code }), {
      status: 409,
      code,
      message: /did not match this design; reload the page/,
    })
  }
  await expectEmbedError(() => send(409, { error: 'revision_assets_invalid' }), {
    status: 409,
    code: 'revision_assets_invalid',
    message: /cannot currently be reproduced/,
  })
})

test('postShopperSubmission maps 422 blockers to safe allowlisted labels only', async () => {
  const session = openedSession()
  const requestJson = requestJsonFor(session, 'ALPINE')
  const send = (status: number, body: unknown) =>
    postShopperSubmission(config, session, requestJson, fakeFetch(jsonResponse(body, status)).fetchImpl)

  await expectEmbedError(
    () =>
      send(422, {
        error: 'submission_invalid',
        blockers: [
          { code: 'out-of-area', layerId: 'caption', message: '<script>alert(1)</script>' },
          { code: 'edit-rejected', reason: 'permission', message: 'LEAKED DETAIL' },
          { code: 'edit-rejected', reason: 'not-a-reason' },
          { code: 'unknown-code', message: 'SECRET' },
          { code: 'font' },
          { code: 'out-of-area' },
          { code: 'finish' },
        ],
        fit: { valid: false },
      }),
    { status: 422, code: 'submission_invalid' },
  ).then((error) => {
    assert.equal(
      error.message,
      'the server could not validate this design (out-of-area, edit-rejected(permission), edit-rejected, font, finish)',
    )
    assert.doesNotMatch(error.message, /script|LEAKED|SECRET|unknown-code/)
  })
  await expectEmbedError(
    () => send(422, { error: 'submission_invalid', blockers: [{ code: 'not-known' }] }),
    {
      status: 422,
      code: 'submission_invalid',
      message: /^the server could not validate this design$/,
    },
  )
  await expectEmbedError(() => send(422, { error: 'submission_invalid' }), {
    status: 422,
    code: 'submission_invalid',
    message: /^the server could not validate this design$/,
  })
})

test('postShopperSubmission maps network, missing-session, request and server failures safely', async () => {
  const session = openedSession()
  const requestJson = requestJsonFor(session, 'ALPINE')
  const send = (reply: FetchReply) =>
    postShopperSubmission(config, session, requestJson, fakeFetch(reply).fetchImpl)

  await expectEmbedError(() => send(new Error('socket closed')), {
    status: null,
    code: 'network',
    message: /^the personalization service is temporarily unavailable$/,
  })
  await expectEmbedError(() => send(jsonResponse({ error: 'session_not_found' }, 404)), {
    status: 404,
    code: 'session_not_found',
    message: /session has expired/,
  })
  for (const status of [400, 413, 415]) {
    await expectEmbedError(() => send(jsonResponse({ error: 'invalid_request' }, status)), {
      status,
      code: 'invalid_request',
      message: /rejected the submission request/,
    })
  }
  await expectEmbedError(() => send(jsonResponse({ error: 'service_unavailable' }, 503)), {
    status: 503,
    code: 'service_unavailable',
    message: /^the personalization service is temporarily unavailable$/,
  })
  await expectEmbedError(() => send(jsonResponse({ error: 'internal_error' }, 500)), {
    status: 500,
    code: 'internal_error',
    message: /^the personalization service is temporarily unavailable$/,
  })
  await expectEmbedError(() => send(jsonResponse({}, 418)), {
    status: 418,
    code: 'http_error',
    message: /status 418/,
  })
})

test('attachCartLine posts only IDs and validates lineId, ok and updated responses', async () => {
  const { fetchImpl, calls } = fakeFetch(
    jsonResponse({ ok: true, lineId: 'line-1', updated: false, extra: 'ignored' }),
  )
  assert.deepEqual(await attachCartLine(config, sessionId, submissionId, fetchImpl), {
    lineId: 'line-1',
    updated: false,
  })
  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.equal(call.url, '/cart.php')
  assert.equal(call.method, 'POST')
  assert.equal(call.headers.get('content-type'), 'application/json')
  assert.equal(call.headers.get('accept'), 'application/json')
  assert.deepEqual(JSON.parse(String(call.body)), { sessionId, submissionId })
  assert.deepEqual(Object.keys(JSON.parse(String(call.body))).sort(), ['sessionId', 'submissionId'])
  assert.equal(call.credentials, 'same-origin')
  assert.equal(call.cache, 'no-store')
  assert.equal(call.redirect, 'error')

  // Idempotent repeat of an existing new-line attach has the same response shape.
  const idempotent = await attachCartLine(
    config,
    sessionId,
    submissionId,
    fakeFetch(jsonResponse({ ok: true, lineId: 'line-1', updated: false })).fetchImpl,
  )
  assert.deepEqual(idempotent, { lineId: 'line-1', updated: false })

  const editConfig: EmbedConfig = { ...config, lineId: 'line_edit.1~a' }
  const edit = fakeFetch(jsonResponse({ ok: true, lineId: 'line_edit.1~a', updated: true }))
  assert.deepEqual(await attachCartLine(editConfig, sessionId, submissionId, edit.fetchImpl), {
    lineId: 'line_edit.1~a',
    updated: true,
  })
  assert.deepEqual(JSON.parse(String(edit.calls[0].body)), {
    sessionId,
    submissionId,
    lineId: 'line_edit.1~a',
  })
  assert.deepEqual(Object.keys(JSON.parse(String(edit.calls[0].body))).sort(), [
    'lineId',
    'sessionId',
    'submissionId',
  ])
  assert.equal(edit.calls[0].redirect, 'error')

  for (const badBody of [
    { ok: true, updated: false },
    { ok: true, lineId: '', updated: false },
    { ok: true, lineId: 'line with space', updated: false },
    { ok: true, lineId: 'line/slash', updated: false },
    { ok: true, lineId: 'x'.repeat(65), updated: false },
    { ok: true, lineId: 42, updated: false },
    { ok: true, lineId: 'line-1' },
    { ok: true, lineId: 'line-1', updated: 'false' },
    { ok: true, lineId: 'line-1', updated: 0 },
    { ok: true, lineId: 'line-1', updated: null },
  ]) {
    await expectEmbedError(
      () => attachCartLine(config, sessionId, submissionId, fakeFetch(jsonResponse(badBody)).fetchImpl),
      { status: 200, code: 'cart_invalid_response' },
    )
  }
  for (const editBadBody of [
    { ok: true, lineId: 'line-other', updated: true },
    { ok: true, lineId: 'line_edit.1~a', updated: false },
    { ok: true, lineId: 'line_edit.1~a' },
  ]) {
    await expectEmbedError(
      () =>
        attachCartLine(editConfig, sessionId, submissionId, fakeFetch(jsonResponse(editBadBody)).fetchImpl),
      { status: 200, code: 'cart_invalid_response' },
    )
  }
  for (const badOkBody of [
    { lineId: 'line-1', updated: false },
    { ok: false, lineId: 'line-1', updated: false },
    { ok: 'true', lineId: 'line-1', updated: false },
    { ok: 1, lineId: 'line-1', updated: false },
  ]) {
    await expectEmbedError(
      () => attachCartLine(config, sessionId, submissionId, fakeFetch(jsonResponse(badOkBody)).fetchImpl),
      {
        status: 200,
        code: 'cart_error',
        message: /cart could not be updated \(status 200\)/,
      },
    )
  }
  for (const badBody of ['not-json', []]) {
    await expectEmbedError(
      () => attachCartLine(config, sessionId, submissionId, fakeFetch(jsonResponse(badBody)).fetchImpl),
      { status: 200, code: 'cart_error' },
    )
  }
})

test('attachCartLine maps cart failures and preserves safe error codes', async () => {
  const send = (reply: FetchReply) =>
    attachCartLine(config, sessionId, submissionId, fakeFetch(reply).fetchImpl)

  await expectEmbedError(() => send(new Error('offline')), {
    status: null,
    code: 'cart_network',
    message: /design was submitted, but the cart could not be reached/,
  })
  await expectEmbedError(() => send(jsonResponse({ ok: false, error: 'line_not_found' }, 404)), {
    status: 404,
    code: 'line_not_found',
    message: /cart line being edited no longer exists/,
  })
  for (const code of ['submission_not_found', 'verification_failed']) {
    await expectEmbedError(() => send(jsonResponse({ ok: false, error: code }, 502)), {
      status: 502,
      code,
      message: /cart could not verify this submitted design/,
    })
  }
  await expectEmbedError(() => send(jsonResponse({ ok: false, error: 'payload_too_large' }, 413)), {
    status: 413,
    code: 'payload_too_large',
    message: /cart rejected the request as too large/,
  })
  await expectEmbedError(() => send(jsonResponse({ ok: false, error: 'other' }, 500)), {
    status: 500,
    code: 'other',
    message: /cart could not be updated \(status 500\)/,
  })
  await expectEmbedError(() => send(jsonResponse({ ok: false }, 200)), {
    status: 200,
    code: 'cart_error',
    message: /cart could not be updated \(status 200\)/,
  })
})
