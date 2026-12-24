import type { Fonts } from '../geometry/geometry.ts'
import type { MerchantVariant } from '../merchant/variant.ts'
import { parseMerchantVariant } from '../project/variant.ts'
import { buildShopperSubmissionRequest } from '../shopper/serviceRequest.ts'
import type { ShopperSubmissionSnapshot } from '../shopper/submission.ts'
import type { EmbedConfig } from './config.ts'
import { parsePinnedRevisionFonts, PinnedFontError, PinnedFontSecureContextError } from './pinnedFonts.ts'

export type OpenedSession = {
  readonly sessionId: string
  readonly revisionId: string
  readonly shopId: string
  readonly variantId: string
  readonly variant: MerchantVariant
  readonly fonts: Fonts
}

export type CartAttachResult = {
  readonly lineId: string
  readonly updated: boolean
}

export class EmbedServiceError extends Error {
  readonly code: string
  readonly status: number | null

  constructor(message: string, code: string, status: number | null = null) {
    super(message)
    this.name = 'EmbedServiceError'
    this.code = code
    this.status = status
  }
}

export class RevisionStaleError extends Error {
  constructor() {
    super('The preset changed while this design was being submitted.')
    this.name = 'RevisionStaleError'
  }
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const knownBlockerCodes = new Set([
  'example-only',
  'blank',
  'over-limit',
  'stale-name',
  'invalid-target',
  'font',
  'finish',
  'uncalibrated',
  'no-area',
  'empty-area',
  'out-of-area',
  'invalid-artwork',
  'edit-rejected',
])
const knownEditReasons = new Set([
  'permission',
  'fixed-art',
  'unknown-layer',
  'unsupported-layer',
  'invalid-value',
  'font',
  'finish',
  'wording',
  'malformed',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorCode(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined
  return typeof body.error === 'string' ? body.error : undefined
}

async function readBody(response: Response): Promise<unknown> {
  try {
    const text = await response.text()
    if (!text.trim()) return undefined
    try {
      return JSON.parse(text) as unknown
    } catch {
      return undefined
    }
  } catch {
    return undefined
  }
}

function blockerLabels(body: unknown): string[] {
  if (!isRecord(body) || !Array.isArray(body.blockers)) return []
  const labels: string[] = []
  const add = (label: string) => {
    if (!labels.includes(label) && labels.length < 5) labels.push(label)
  }
  for (const entry of body.blockers) {
    if (!isRecord(entry) || typeof entry.code !== 'string') continue
    if (!knownBlockerCodes.has(entry.code)) continue
    if (
      entry.code === 'edit-rejected' &&
      typeof entry.reason === 'string' &&
      knownEditReasons.has(entry.reason)
    ) {
      add(`edit-rejected(${entry.reason})`)
    } else add(entry.code)
  }
  return labels
}

function sessionsUrl(config: EmbedConfig): string {
  return `${config.apiBase}/shops/${encodeURIComponent(config.shopId)}/variants/${encodeURIComponent(config.variantId)}/shopper-sessions`
}

export function openShopperSession(
  config: EmbedConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<OpenedSession> {
  return openSession(config, fetchImpl)
}

async function openSession(config: EmbedConfig, fetchImpl: typeof fetch): Promise<OpenedSession> {
  let response: Response
  try {
    response = await fetchImpl(sessionsUrl(config), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    })
  } catch {
    throw new EmbedServiceError(
      'Personalization is temporarily unavailable. Check your connection and try again.',
      'network',
    )
  }
  const body = await readBody(response)
  if (!response.ok) {
    const code = errorCode(body)
    if (code === 'variant_not_published' || response.status === 404) {
      throw new EmbedServiceError(
        'Personalization is not available for this product yet.',
        code ?? 'not_found',
        response.status,
      )
    }
    if (response.status === 503) {
      throw new EmbedServiceError(
        'Personalization is temporarily unavailable. Try again shortly.',
        code ?? 'service_unavailable',
        response.status,
      )
    }
    throw new EmbedServiceError(
      `Could not start personalization (service status ${response.status}).`,
      code ?? 'http_error',
      response.status,
    )
  }
  if (!isRecord(body)) {
    throw new EmbedServiceError(
      'The service returned an unexpected personalization session.',
      'invalid_response',
      response.status,
    )
  }
  const { sessionId, revisionId, shopId, variantId, content } = body
  if (
    typeof sessionId !== 'string' ||
    !uuidPattern.test(sessionId) ||
    typeof revisionId !== 'string' ||
    !uuidPattern.test(revisionId) ||
    shopId !== config.shopId ||
    variantId !== config.variantId
  ) {
    throw new EmbedServiceError(
      'The service returned an unexpected personalization session.',
      'invalid_response',
      response.status,
    )
  }
  let variant: MerchantVariant
  try {
    variant = parseMerchantVariant(content)
  } catch {
    throw new EmbedServiceError(
      'The published preset could not be loaded. Try again later.',
      'invalid_content',
      response.status,
    )
  }
  let fonts: Fonts
  try {
    fonts = await parsePinnedRevisionFonts(variant, {
      assets: body.assets,
      manifest: body.manifest,
    })
  } catch (error) {
    if (error instanceof PinnedFontSecureContextError) {
      throw new EmbedServiceError(
        'Pinned lettering fonts can only be verified in a secure context (HTTPS or localhost). Open this storefront over HTTPS or localhost and try again.',
        'invalid_pinned_fonts',
        response.status,
      )
    }
    if (!(error instanceof PinnedFontError)) throw error
    throw new EmbedServiceError(
      "The published preset's pinned lettering fonts could not be loaded. Try again later.",
      'invalid_pinned_fonts',
      response.status,
    )
  }
  return {
    sessionId,
    revisionId,
    shopId: config.shopId,
    variantId: config.variantId,
    variant,
    fonts,
  }
}

export function serializeShopperSubmissionRequest(
  session: OpenedSession,
  snapshot: ShopperSubmissionSnapshot,
): string {
  return JSON.stringify(
    buildShopperSubmissionRequest(session.variant, snapshot, {
      sessionId: session.sessionId,
      revisionId: session.revisionId,
    }),
  )
}

export async function postShopperSubmission(
  config: EmbedConfig,
  session: OpenedSession,
  requestJson: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ submissionId: string }> {
  let response: Response
  try {
    response = await fetchImpl(
      `${sessionsUrl(config)}/${encodeURIComponent(session.sessionId)}/submissions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: requestJson,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
      },
    )
  } catch {
    throw new EmbedServiceError('the personalization service is temporarily unavailable', 'network')
  }
  const body = await readBody(response)
  if (response.status === 409) {
    const code = errorCode(body)
    if (code === 'revision_stale') throw new RevisionStaleError()
    if (code === 'session_mismatch' || code === 'revision_mismatch') {
      throw new EmbedServiceError(
        'the personalization session did not match this design; reload the page and try again',
        code,
        409,
      )
    }
    throw new EmbedServiceError(
      'this preset cannot currently be reproduced by the service; try again later',
      code ?? 'conflict',
      409,
    )
  }
  if (response.status === 422) {
    const labels = blockerLabels(body)
    throw new EmbedServiceError(
      labels.length
        ? `the server could not validate this design (${labels.join(', ')})`
        : 'the server could not validate this design',
      errorCode(body) ?? 'submission_invalid',
      422,
    )
  }
  if (!response.ok) {
    if (response.status === 404) {
      throw new EmbedServiceError(
        'this personalization session has expired; reload the page to start a new one',
        errorCode(body) ?? 'session_not_found',
        404,
      )
    }
    if (response.status === 400 || response.status === 413 || response.status === 415) {
      throw new EmbedServiceError(
        'the service rejected the submission request; reload the page and try again',
        errorCode(body) ?? 'bad_request',
        response.status,
      )
    }
    if (response.status === 503 || response.status >= 500) {
      throw new EmbedServiceError(
        'the personalization service is temporarily unavailable',
        errorCode(body) ?? 'service_unavailable',
        response.status,
      )
    }
    throw new EmbedServiceError(
      `the service could not accept this design (status ${response.status})`,
      errorCode(body) ?? 'http_error',
      response.status,
    )
  }
  if (!isRecord(body)) {
    throw new EmbedServiceError(
      'the service returned an unexpected submission response',
      'invalid_response',
      response.status,
    )
  }
  const { submissionId, sessionId, shopId, variantId, fit } = body
  if (
    typeof submissionId !== 'string' ||
    !uuidPattern.test(submissionId) ||
    typeof sessionId !== 'string' ||
    sessionId.toLowerCase() !== session.sessionId.toLowerCase() ||
    shopId !== config.shopId ||
    variantId !== config.variantId ||
    !isRecord(fit) ||
    fit.valid !== true
  ) {
    throw new EmbedServiceError(
      'the service returned an unexpected submission response',
      'invalid_response',
      response.status,
    )
  }
  return { submissionId }
}

export async function attachCartLine(
  config: EmbedConfig,
  sessionId: string,
  submissionId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CartAttachResult> {
  const payload: Record<string, string> = { sessionId, submissionId }
  if (config.lineId !== undefined) payload.lineId = config.lineId
  let response: Response
  try {
    response = await fetchImpl(config.cartUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
    })
  } catch {
    throw new EmbedServiceError(
      'the design was submitted, but the cart could not be reached; please try again',
      'cart_network',
    )
  }
  const body = await readBody(response)
  const record = isRecord(body) ? body : undefined
  if (!response.ok || !record || record.ok !== true) {
    const code = errorCode(body)
    let message: string
    switch (code) {
      case 'line_not_found':
        message = 'the cart line being edited no longer exists; exit and start a new personalization'
        break
      case 'submission_not_found':
      case 'verification_failed':
        message = 'the cart could not verify this submitted design'
        break
      case 'payload_too_large':
        message = 'the cart rejected the request as too large'
        break
      default:
        message = `the cart could not be updated (status ${response.status})`
    }
    throw new EmbedServiceError(message, code ?? 'cart_error', response.status)
  }
  const lineId = record.lineId
  if (
    typeof lineId !== 'string' ||
    lineId.length === 0 ||
    lineId.length > 64 ||
    !/^[A-Za-z0-9._~-]+$/.test(lineId)
  ) {
    throw new EmbedServiceError(
      'the cart returned an unexpected response; please try again',
      'cart_invalid_response',
      response.status,
    )
  }
  if (typeof record.updated !== 'boolean') {
    throw new EmbedServiceError(
      'the cart returned an unexpected response; please try again',
      'cart_invalid_response',
      response.status,
    )
  }
  if (config.lineId !== undefined && (lineId !== config.lineId || record.updated !== true)) {
    throw new EmbedServiceError(
      'the cart returned an unexpected response; please try again',
      'cart_invalid_response',
      response.status,
    )
  }
  return { lineId, updated: record.updated }
}
