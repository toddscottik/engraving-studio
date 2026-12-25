import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { TextDecoder } from 'node:util'
import type { Pool } from 'pg'
import { orderArtworkSvg, orderPlacementPdf } from '../src/export/order.ts'
import type { Fonts } from '../src/geometry/geometry.ts'
import { authenticateMerchant, type MerchantAuth, type MerchantPrincipal } from './auth.ts'
import type { BundledFontBundle } from './fonts.ts'
import { isUrlSafeIdentifier } from './identifiers.ts'
import { errorLogSummary } from './logging.ts'
import {
  maxRequestBodyBytes,
  prepareVariantPublication,
  prepareVariantReview,
  PublicationRequestError,
  recordVariantReview,
  type PrepareReviewOptions,
} from './publication.ts'
import {
  confirmOrder,
  OrderBindingError,
  parseOrderConfirmationRequest,
  readOrderConfirmation,
} from './orders.ts'
import { publishVariantRevision, readPublishedRevision } from './revisions.ts'
import { openShopperSession, readShopperSession, ShopperSessionError } from './sessions.ts'
import {
  createShopperSubmission,
  parseShopperSubmissionRequest,
  readShopperSubmission,
  ShopperSubmissionError,
} from './submissions.ts'
import { readWorkshopLineExport, readWorkshopOrder } from './workshop.ts'

export type Logger = {
  info(message: string): void
  error(message: string): void
}

export const maxExportBytes = 32 * 1024 * 1024
const exportFilenameComponentLimit = 80
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ServiceDependencies = {
  checkDatabase: () => Promise<void>
  pool?: Pool
  merchantAuth?: MerchantAuth
  fonts?: Fonts
  fontBundle?: BundledFontBundle
  logger?: Logger
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    ...headers,
  })
  response.end(payload)
}

function readRequestBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = request.headers['content-length']
    if (typeof declared === 'string') {
      const value = Number(declared)
      if (Number.isFinite(value) && value > limit) {
        reject(new PublicationRequestError(413, { error: 'payload_too_large' }))
        request.resume()
        return
      }
    }

    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const cleanup = () => {
      request.off('data', onData)
      request.off('end', onEnd)
    }
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    const onData = (chunk: Buffer) => {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        fail(new PublicationRequestError(413, { error: 'payload_too_large' }))
        request.resume()
        return
      }
      chunks.push(chunk)
    }
    const onEnd = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve(Buffer.concat(chunks))
    }
    const onError = (error: Error) => fail(error)

    request.on('data', onData)
    request.on('end', onEnd)
    request.on('error', onError)
  })
}

function authorizationHeader(request: IncomingMessage): string | string[] | undefined {
  const values: string[] = []
  for (let index = 0; index + 1 < request.rawHeaders.length; index += 2) {
    if (request.rawHeaders[index].toLowerCase() === 'authorization') {
      values.push(request.rawHeaders[index + 1])
    }
  }
  if (values.length === 0) return undefined
  if (values.length > 1) return values
  return values[0]
}

function decodePathSegment(value: string): string | undefined {
  try {
    const decoded = decodeURIComponent(value)
    return decoded ? decoded : undefined
  } catch {
    return undefined
  }
}

function decodeIdentifierSegment(value: string): string | undefined {
  const decoded = decodePathSegment(value)
  return decoded !== undefined && isUrlSafeIdentifier(decoded) ? decoded : undefined
}

// Use the raw request-target path instead of WHATWG URL pathname resolution so
// dot-only segments are rejected by the identifier contract instead of being
// silently collapsed or traversed before route matching. Origin-form and
// absolute-form request targets are accepted; their raw path (including percent
// encoding and dot segments) is preserved. Other request-target forms (such as
// asterisk-form or malformed absolute URIs) return undefined -> 400 bad_request.
function requestPathname(url: string | undefined): string | undefined {
  const raw = url ?? '/'
  let target = raw
  if (!raw.startsWith('/')) {
    const authority = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]+/.exec(raw)
    if (!authority) return undefined
    target = raw.slice(authority[0].length)
    if (target === '' || target.startsWith('?') || target.startsWith('#')) return '/'
  }
  if (!target.startsWith('/')) return undefined
  let end = target.length
  const query = target.indexOf('?')
  if (query !== -1) end = Math.min(end, query)
  const hash = target.indexOf('#')
  if (hash !== -1) end = Math.min(end, hash)
  return target.slice(0, end) || '/'
}

function prepareOptions(
  dependencies: ServiceDependencies,
  scope: { shopId: string; variantId: string },
): PrepareReviewOptions {
  return {
    scope,
    ...(dependencies.fonts === undefined ? {} : { fonts: dependencies.fonts }),
    ...(dependencies.fontBundle === undefined ? {} : { fontBundle: dependencies.fontBundle }),
  }
}

function requireMerchant(
  request: IncomingMessage,
  response: ServerResponse,
  dependencies: ServiceDependencies,
  shopId: string,
): MerchantPrincipal | undefined {
  const principal = authenticateMerchant(dependencies.merchantAuth ?? new Map(), authorizationHeader(request))
  if (!principal) {
    sendJson(response, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' })
    return undefined
  }
  if (principal.shopId !== shopId) {
    sendJson(response, 403, { error: 'forbidden' })
    return undefined
  }
  return principal
}

function isJsonContentType(request: IncomingMessage): boolean {
  const contentType = request.headers['content-type']
  return typeof contentType === 'string' && /^application\/json(?:\s*;|$)/i.test(contentType.trim())
}

function decodeStrictUtf8(bytes: Buffer): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return undefined
  }
}

async function readJsonRequest(request: IncomingMessage): Promise<unknown> {
  if (!isJsonContentType(request)) {
    throw new PublicationRequestError(415, { error: 'unsupported_media_type' })
  }
  const bytes = await readRequestBody(request, maxRequestBodyBytes)
  const text = decodeStrictUtf8(bytes)
  if (text === undefined) {
    throw new PublicationRequestError(400, { error: 'invalid_json' })
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new PublicationRequestError(400, { error: 'invalid_json' })
  }
}

async function handleReviewRequest(
  request: IncomingMessage,
  response: ServerResponse,
  shopId: string,
  variantId: string,
  dependencies: ServiceDependencies,
): Promise<void> {
  if ((request.method ?? 'GET') !== 'POST') {
    sendJson(response, 405, { error: 'method_not_allowed' }, { allow: 'POST' })
    return
  }

  const principal = requireMerchant(request, response, dependencies, shopId)
  if (!principal) return

  const body = await readJsonRequest(request)
  const prepared = await prepareVariantReview(body, prepareOptions(dependencies, { shopId, variantId }))
  if (!dependencies.pool) {
    sendJson(response, 503, { error: 'service_unavailable' })
    return
  }
  const recorded = await recordVariantReview(dependencies.pool, {
    shopId,
    variantId,
    actor: principal.actor,
    prepared,
  })
  sendJson(response, 201, recorded)
}

async function handlePublicationRequest(
  request: IncomingMessage,
  response: ServerResponse,
  shopId: string,
  variantId: string,
  dependencies: ServiceDependencies,
): Promise<void> {
  if ((request.method ?? 'GET') !== 'POST') {
    sendJson(response, 405, { error: 'method_not_allowed' }, { allow: 'POST' })
    return
  }

  const principal = requireMerchant(request, response, dependencies, shopId)
  if (!principal) return

  const body = await readJsonRequest(request)
  const prepared = await prepareVariantPublication(body, prepareOptions(dependencies, { shopId, variantId }))
  if (!dependencies.pool) {
    sendJson(response, 503, { error: 'service_unavailable' })
    return
  }
  const published = await publishVariantRevision(dependencies.pool, {
    shopId,
    variantId,
    actor: principal.actor,
    prepared,
  })
  sendJson(response, 201, published)
}

async function handleRevisionRequest(
  request: IncomingMessage,
  response: ServerResponse,
  shopId: string,
  variantId: string,
  revisionId: string,
  dependencies: ServiceDependencies,
): Promise<void> {
  if ((request.method ?? 'GET') !== 'GET') {
    sendJson(response, 405, { error: 'method_not_allowed' }, { allow: 'GET' })
    return
  }

  const principal = requireMerchant(request, response, dependencies, shopId)
  if (!principal) return

  if (!uuidPattern.test(revisionId)) {
    sendJson(response, 400, { error: 'bad_request' })
    return
  }
  if (!dependencies.pool) {
    sendJson(response, 503, { error: 'service_unavailable' })
    return
  }
  const revision = await readPublishedRevision(dependencies.pool, { shopId, variantId, revisionId })
  if (!revision) {
    sendJson(response, 404, { error: 'revision_not_found' })
    return
  }
  sendJson(response, 200, revision)
}

async function readShopperSessionCreateRequest(request: IncomingMessage): Promise<void> {
  const bytes = await readRequestBody(request, maxRequestBodyBytes)
  const decoded = decodeStrictUtf8(bytes)
  if (decoded !== undefined && !decoded.trim()) return
  if (!isJsonContentType(request)) {
    throw new PublicationRequestError(415, { error: 'unsupported_media_type' })
  }
  if (decoded === undefined) {
    throw new PublicationRequestError(400, { error: 'invalid_json' })
  }
  let body: unknown
  try {
    body = JSON.parse(decoded)
  } catch {
    throw new PublicationRequestError(400, { error: 'invalid_json' })
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body) || Object.keys(body).length > 0) {
    throw new PublicationRequestError(400, {
      error: 'invalid_request',
      issues: [
        {
          path: '',
          message:
            'A new shopper session does not accept request fields; revisionId is selected by the server.',
        },
      ],
    })
  }
}

async function handleOpenShopperSessionRequest(
  request: IncomingMessage,
  response: ServerResponse,
  shopId: string,
  variantId: string,
  dependencies: ServiceDependencies,
): Promise<void> {
  if ((request.method ?? 'GET') !== 'POST') {
    sendJson(response, 405, { error: 'method_not_allowed' }, { allow: 'POST' })
    return
  }

  await readShopperSessionCreateRequest(request)
  if (!dependencies.pool) {
    sendJson(response, 503, { error: 'service_unavailable' })
    return
  }
  const session = await openShopperSession(dependencies.pool, { shopId, variantId })
  const snapshot = await readShopperSession(dependencies.pool, {
    shopId,
    variantId,
    sessionId: session.sessionId,
  })
  if (!snapshot) throw new Error('The newly opened shopper session could not be read.')
  sendJson(response, 201, snapshot)
}

async function handleShopperSessionRequest(
  request: IncomingMessage,
  response: ServerResponse,
  shopId: string,
  variantId: string,
  sessionId: string,
  dependencies: ServiceDependencies,
): Promise<void> {
  if ((request.method ?? 'GET') !== 'GET') {
    sendJson(response, 405, { error: 'method_not_allowed' }, { allow: 'GET' })
    return
  }

  if (!uuidPattern.test(sessionId)) {
    sendJson(response, 400, { error: 'bad_request' })
    return
  }
  if (!dependencies.pool) {
    sendJson(response, 503, { error: 'service_unavailable' })
    return
  }
  const snapshot = await readShopperSession(dependencies.pool, { shopId, variantId, sessionId })
  if (!snapshot) {
    sendJson(response, 404, { error: 'session_not_found' })
    return
  }
  sendJson(response, 200, snapshot)
}

async function handleShopperSubmissionCreateRequest(
  request: IncomingMessage,
  response: ServerResponse,
  shopId: string,
  variantId: string,
  sessionId: string,
  dependencies: ServiceDependencies,
): Promise<void> {
  if ((request.method ?? 'GET') !== 'POST') {
    sendJson(response, 405, { error: 'method_not_allowed' }, { allow: 'POST' })
    return
  }

  if (!uuidPattern.test(sessionId)) {
    sendJson(response, 400, { error: 'bad_request' })
    return
  }

  const body = await readJsonRequest(request)
  const parsed = parseShopperSubmissionRequest(body)
  if (parsed.sessionId.toLowerCase() !== sessionId.toLowerCase()) {
    throw new ShopperSubmissionError(409, { error: 'session_mismatch' })
  }
  if (!dependencies.pool) {
    sendJson(response, 503, { error: 'service_unavailable' })
    return
  }
  const submission = await createShopperSubmission(dependencies.pool, {
    shopId,
    variantId,
    sessionId,
    request: parsed,
  })
  sendJson(response, 201, submission)
}

async function handleShopperSubmissionRequest(
  request: IncomingMessage,
  response: ServerResponse,
  shopId: string,
  variantId: string,
  sessionId: string,
  submissionId: string,
  dependencies: ServiceDependencies,
): Promise<void> {
  if ((request.method ?? 'GET') !== 'GET') {
    sendJson(response, 405, { error: 'method_not_allowed' }, { allow: 'GET' })
    return
  }

  if (!uuidPattern.test(sessionId) || !uuidPattern.test(submissionId)) {
    sendJson(response, 400, { error: 'bad_request' })
    return
  }
  if (!dependencies.pool) {
    sendJson(response, 503, { error: 'service_unavailable' })
    return
  }
  const submission = await readShopperSubmission(dependencies.pool, {
    shopId,
    variantId,
    sessionId,
    submissionId,
  })
  if (!submission) {
    sendJson(response, 404, { error: 'submission_not_found' })
    return
  }
  sendJson(response, 200, submission)
}

async function handleOrderWorkshopRequest(
  request: IncomingMessage,
  response: ServerResponse,
  shopId: string,
  orderId: string,
  dependencies: ServiceDependencies,
): Promise<void> {
  if ((request.method ?? 'GET') !== 'GET') {
    sendJson(response, 405, { error: 'method_not_allowed' }, { allow: 'GET' })
    return
  }

  const principal = requireMerchant(request, response, dependencies, shopId)
  if (!principal) return

  if (!dependencies.pool) {
    sendJson(response, 503, { error: 'service_unavailable' })
    return
  }
  const workshop = await readWorkshopOrder(dependencies.pool, { shopId, orderId })
  if (!workshop) {
    sendJson(response, 404, { error: 'order_not_found' })
    return
  }
  sendJson(response, 200, workshop)
}

function safeExportFilename(orderId: string, orderLineId: string, format: 'svg' | 'pdf'): string {
  const clean = (value: string) => {
    const sanitized = value.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '')
    return (sanitized || 'export').slice(0, exportFilenameComponentLimit)
  }
  const suffix = format === 'svg' ? 'artwork.svg' : 'placement.pdf'
  return `${clean(orderId)}-${clean(orderLineId)}-${suffix}`
}

async function handleOrderLineExportRequest(
  request: IncomingMessage,
  response: ServerResponse,
  shopId: string,
  orderId: string,
  orderLineId: string,
  format: 'svg' | 'pdf',
  dependencies: ServiceDependencies,
  logger: Logger,
): Promise<void> {
  if ((request.method ?? 'GET') !== 'GET') {
    sendJson(response, 405, { error: 'method_not_allowed' }, { allow: 'GET' })
    return
  }

  const principal = requireMerchant(request, response, dependencies, shopId)
  if (!principal) return

  if (!dependencies.pool) {
    sendJson(response, 503, { error: 'service_unavailable' })
    return
  }
  const result = await readWorkshopLineExport(dependencies.pool, { shopId, orderId, orderLineId })
  if (result.status === 'order_not_found') {
    sendJson(response, 404, { error: 'order_not_found' })
    return
  }
  if (result.status === 'line_not_found') {
    sendJson(response, 404, { error: 'line_not_found' })
    return
  }
  const { line, verified } = result
  if (!verified || !line.reproducible || line.productionOutputAllowed !== true) {
    sendJson(response, 409, { error: 'reproduction_failed', issues: line.reproductionIssues })
    return
  }

  let bytes: Buffer
  try {
    if (format === 'svg') {
      bytes = Buffer.from(orderArtworkSvg(verified.measured, verified.surface), 'utf8')
    } else {
      bytes = Buffer.from(await orderPlacementPdf(verified.measured, verified.surface))
    }
  } catch (error) {
    logger.error(`Export generation failed: ${errorLogSummary(error)}`)
    sendJson(response, 409, { error: 'export_failed' })
    return
  }
  if (bytes.length > maxExportBytes) {
    sendJson(response, 413, { error: 'export_too_large' })
    return
  }
  response.writeHead(200, {
    'content-type': format === 'svg' ? 'image/svg+xml; charset=utf-8' : 'application/pdf',
    'content-length': bytes.length,
    'content-disposition': `attachment; filename="${safeExportFilename(orderId, orderLineId, format)}"`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  response.end(bytes)
}

async function handleOrderConfirmationRequest(
  request: IncomingMessage,
  response: ServerResponse,
  shopId: string,
  orderId: string,
  dependencies: ServiceDependencies,
): Promise<void> {
  const method = request.method ?? 'GET'
  if (method !== 'POST' && method !== 'GET') {
    sendJson(response, 405, { error: 'method_not_allowed' }, { allow: 'GET, POST' })
    return
  }

  const principal = requireMerchant(request, response, dependencies, shopId)
  if (!principal) return

  if (method === 'GET') {
    if (!dependencies.pool) {
      sendJson(response, 503, { error: 'service_unavailable' })
      return
    }
    const confirmation = await readOrderConfirmation(dependencies.pool, { shopId, orderId })
    if (!confirmation) {
      sendJson(response, 404, { error: 'order_not_found' })
      return
    }
    sendJson(response, 200, confirmation)
    return
  }

  const body = await readJsonRequest(request)
  const parsed = parseOrderConfirmationRequest(body, { shopId })
  if (!dependencies.pool) {
    sendJson(response, 503, { error: 'service_unavailable' })
    return
  }
  const result = await confirmOrder(dependencies.pool, {
    shopId,
    orderId,
    actor: principal.actor,
    request: parsed,
  })
  sendJson(response, result.status, result.confirmation)
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  dependencies: ServiceDependencies,
  logger: Logger,
): Promise<void> {
  const pathname = requestPathname(request.url)
  if (pathname === undefined) {
    sendJson(response, 400, { error: 'bad_request' })
    return
  }

  const method = request.method ?? 'GET'
  if (pathname === '/healthz' || pathname === '/readyz') {
    if (method !== 'GET') {
      sendJson(response, 405, { error: 'method_not_allowed' }, { allow: 'GET' })
      return
    }
    if (pathname === '/healthz') {
      sendJson(response, 200, { status: 'ok' })
      return
    }
    try {
      await dependencies.checkDatabase()
      sendJson(response, 200, { status: 'ready', database: 'ok' })
    } catch (error) {
      logger.error(`Readiness check failed: ${errorLogSummary(error)}`)
      sendJson(response, 503, { status: 'not_ready', database: 'unavailable' })
    }
    return
  }

  const reviewMatch = /^\/shops\/([^/]*)\/variants\/([^/]*)\/reviews$/.exec(pathname)
  if (reviewMatch) {
    const shopId = decodeIdentifierSegment(reviewMatch[1])
    const variantId = decodeIdentifierSegment(reviewMatch[2])
    if (!shopId || !variantId) {
      sendJson(response, 400, { error: 'bad_request' })
      return
    }
    await handleReviewRequest(request, response, shopId, variantId, dependencies)
    return
  }

  const publicationMatch = /^\/shops\/([^/]*)\/variants\/([^/]*)\/publications$/.exec(pathname)
  if (publicationMatch) {
    const shopId = decodeIdentifierSegment(publicationMatch[1])
    const variantId = decodeIdentifierSegment(publicationMatch[2])
    if (!shopId || !variantId) {
      sendJson(response, 400, { error: 'bad_request' })
      return
    }
    await handlePublicationRequest(request, response, shopId, variantId, dependencies)
    return
  }

  const revisionMatch = /^\/shops\/([^/]*)\/variants\/([^/]*)\/revisions\/([^/]*)$/.exec(pathname)
  if (revisionMatch) {
    const shopId = decodeIdentifierSegment(revisionMatch[1])
    const variantId = decodeIdentifierSegment(revisionMatch[2])
    const revisionId = decodePathSegment(revisionMatch[3])
    if (!shopId || !variantId || !revisionId) {
      sendJson(response, 400, { error: 'bad_request' })
      return
    }
    await handleRevisionRequest(request, response, shopId, variantId, revisionId, dependencies)
    return
  }

  const openSessionMatch = /^\/shops\/([^/]*)\/variants\/([^/]*)\/shopper-sessions$/.exec(pathname)
  if (openSessionMatch) {
    const shopId = decodeIdentifierSegment(openSessionMatch[1])
    const variantId = decodeIdentifierSegment(openSessionMatch[2])
    if (!shopId || !variantId) {
      sendJson(response, 400, { error: 'bad_request' })
      return
    }
    await handleOpenShopperSessionRequest(request, response, shopId, variantId, dependencies)
    return
  }

  const shopperSubmissionCreateMatch =
    /^\/shops\/([^/]*)\/variants\/([^/]*)\/shopper-sessions\/([^/]*)\/submissions$/.exec(pathname)
  if (shopperSubmissionCreateMatch) {
    const shopId = decodeIdentifierSegment(shopperSubmissionCreateMatch[1])
    const variantId = decodeIdentifierSegment(shopperSubmissionCreateMatch[2])
    const sessionId = decodePathSegment(shopperSubmissionCreateMatch[3])
    if (!shopId || !variantId || !sessionId) {
      sendJson(response, 400, { error: 'bad_request' })
      return
    }
    await handleShopperSubmissionCreateRequest(request, response, shopId, variantId, sessionId, dependencies)
    return
  }

  const shopperSubmissionMatch =
    /^\/shops\/([^/]*)\/variants\/([^/]*)\/shopper-sessions\/([^/]*)\/submissions\/([^/]*)$/.exec(pathname)
  if (shopperSubmissionMatch) {
    const shopId = decodeIdentifierSegment(shopperSubmissionMatch[1])
    const variantId = decodeIdentifierSegment(shopperSubmissionMatch[2])
    const sessionId = decodePathSegment(shopperSubmissionMatch[3])
    const submissionId = decodePathSegment(shopperSubmissionMatch[4])
    if (!shopId || !variantId || !sessionId || !submissionId) {
      sendJson(response, 400, { error: 'bad_request' })
      return
    }
    await handleShopperSubmissionRequest(
      request,
      response,
      shopId,
      variantId,
      sessionId,
      submissionId,
      dependencies,
    )
    return
  }

  const orderLineSvgMatch = /^\/shops\/([^/]*)\/orders\/([^/]*)\/lines\/([^/]*)\/artwork\.svg$/.exec(pathname)
  if (orderLineSvgMatch) {
    const shopId = decodeIdentifierSegment(orderLineSvgMatch[1])
    const orderId = decodeIdentifierSegment(orderLineSvgMatch[2])
    const orderLineId = decodeIdentifierSegment(orderLineSvgMatch[3])
    if (!shopId || !orderId || !orderLineId) {
      sendJson(response, 400, { error: 'bad_request' })
      return
    }
    await handleOrderLineExportRequest(
      request,
      response,
      shopId,
      orderId,
      orderLineId,
      'svg',
      dependencies,
      logger,
    )
    return
  }

  const orderLinePdfMatch = /^\/shops\/([^/]*)\/orders\/([^/]*)\/lines\/([^/]*)\/placement\.pdf$/.exec(
    pathname,
  )
  if (orderLinePdfMatch) {
    const shopId = decodeIdentifierSegment(orderLinePdfMatch[1])
    const orderId = decodeIdentifierSegment(orderLinePdfMatch[2])
    const orderLineId = decodeIdentifierSegment(orderLinePdfMatch[3])
    if (!shopId || !orderId || !orderLineId) {
      sendJson(response, 400, { error: 'bad_request' })
      return
    }
    await handleOrderLineExportRequest(
      request,
      response,
      shopId,
      orderId,
      orderLineId,
      'pdf',
      dependencies,
      logger,
    )
    return
  }

  const orderWorkshopMatch = /^\/shops\/([^/]*)\/orders\/([^/]*)\/workshop$/.exec(pathname)
  if (orderWorkshopMatch) {
    const shopId = decodeIdentifierSegment(orderWorkshopMatch[1])
    const orderId = decodeIdentifierSegment(orderWorkshopMatch[2])
    if (!shopId || !orderId) {
      sendJson(response, 400, { error: 'bad_request' })
      return
    }
    await handleOrderWorkshopRequest(request, response, shopId, orderId, dependencies)
    return
  }

  const orderConfirmationMatch = /^\/shops\/([^/]*)\/orders\/([^/]*)\/confirmation$/.exec(pathname)
  if (orderConfirmationMatch) {
    const shopId = decodeIdentifierSegment(orderConfirmationMatch[1])
    const orderId = decodeIdentifierSegment(orderConfirmationMatch[2])
    if (!shopId || !orderId) {
      sendJson(response, 400, { error: 'bad_request' })
      return
    }
    await handleOrderConfirmationRequest(request, response, shopId, orderId, dependencies)
    return
  }

  const shopperSessionMatch = /^\/shops\/([^/]*)\/variants\/([^/]*)\/shopper-sessions\/([^/]*)$/.exec(
    pathname,
  )
  if (shopperSessionMatch) {
    const shopId = decodeIdentifierSegment(shopperSessionMatch[1])
    const variantId = decodeIdentifierSegment(shopperSessionMatch[2])
    const sessionId = decodePathSegment(shopperSessionMatch[3])
    if (!shopId || !variantId || !sessionId) {
      sendJson(response, 400, { error: 'bad_request' })
      return
    }
    await handleShopperSessionRequest(request, response, shopId, variantId, sessionId, dependencies)
    return
  }

  sendJson(response, 404, { error: 'not_found' })
}

// Import-safe factory: tests can inject database checks, a Pool, merchant auth,
// fonts and a logger, then listen on an ephemeral port themselves.
export function createService(dependencies: ServiceDependencies): Server {
  const logger = dependencies.logger ?? console
  return createServer((request, response) => {
    void handleRequest(request, response, dependencies, logger).catch((error: unknown) => {
      if (
        error instanceof PublicationRequestError ||
        error instanceof ShopperSessionError ||
        error instanceof ShopperSubmissionError ||
        error instanceof OrderBindingError
      ) {
        if (!response.headersSent) sendJson(response, error.statusCode, error.responseBody)
        else response.destroy()
        return
      }
      logger.error(`Request failed: ${errorLogSummary(error)}`)
      if (!response.headersSent) sendJson(response, 500, { error: 'internal_error' })
      else response.destroy()
    })
  })
}
