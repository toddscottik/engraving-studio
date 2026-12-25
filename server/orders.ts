import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import { isUrlSafeIdentifier, maximumIdentifierLength } from './identifiers.ts'
import type { RequestIssue } from './publication.ts'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const maxOrderLines = 100

export class OrderBindingError extends Error {
  readonly statusCode: number
  readonly code: string
  readonly responseBody: Record<string, unknown>

  constructor(statusCode: number, responseBody: Record<string, unknown>) {
    const code = typeof responseBody.error === 'string' ? responseBody.error : 'order_request_failed'
    super(code)
    this.name = 'OrderBindingError'
    this.statusCode = statusCode
    this.code = code
    this.responseBody = responseBody
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function zodIssues(error: z.ZodError): RequestIssue[] {
  return error.issues.slice(0, 50).map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }))
}

const identifierSchema = z.string().max(maximumIdentifierLength).refine(isUrlSafeIdentifier, {
  message:
    'Identifiers must be 1-200 URL-safe ASCII characters (letters, digits, dot, underscore, tilde or hyphen) and not dot-only.',
})

// UUID inputs are case-insensitive; parsed values are normalized to lowercase
// for storage, comparison and responses.
const uuidSchema = z
  .string()
  .regex(uuidPattern, { message: 'Expected a UUID.' })
  .transform((value) => value.toLowerCase())

export const orderLineInputSchema = z.strictObject({
  orderLineId: identifierSchema,
  submissionId: uuidSchema,
  sessionId: uuidSchema,
  variantId: identifierSchema,
  revisionId: uuidSchema,
})

export const orderConfirmationRequestSchema = z.strictObject({
  shopId: identifierSchema.optional(),
  lines: z.array(orderLineInputSchema).min(1).max(maxOrderLines),
})

export type OrderLineInput = z.infer<typeof orderLineInputSchema>

export type OrderConfirmationRequest = {
  shopId?: string
  lines: OrderLineInput[]
}

export type OrderConfirmationLine = {
  orderLineId: string
  submissionId: string
  variantId: string
  sessionId: string
  revisionId: string
}

export type OrderConfirmation = {
  shopId: string
  orderId: string
  confirmedBy: string
  confirmedAt: string
  lines: OrderConfirmationLine[]
}

export type ConfirmOrderResult = {
  status: 200 | 201
  confirmation: OrderConfirmation
}

function invalidRequest(issues: RequestIssue[]): OrderBindingError {
  return new OrderBindingError(400, { error: 'invalid_request', issues })
}

function assertBodyScope(body: unknown, shopId: string): void {
  // Valid identifier mismatches are forbidden before schema checks (mirroring
  // the review/publication body scope priority). Invalid identifiers fall
  // through to the request schema so they return 400 invalid_request.
  if (
    isRecord(body) &&
    typeof body.shopId === 'string' &&
    isUrlSafeIdentifier(body.shopId) &&
    body.shopId !== shopId
  ) {
    throw new OrderBindingError(403, { error: 'forbidden' })
  }
}

export function parseOrderConfirmationRequest(
  body: unknown,
  options: { shopId?: string } = {},
): OrderConfirmationRequest {
  if (options.shopId !== undefined) assertBodyScope(body, options.shopId)

  const parsed = orderConfirmationRequestSchema.safeParse(body)
  if (!parsed.success) throw invalidRequest(zodIssues(parsed.error))

  const seen = new Set<string>()
  const issues: RequestIssue[] = []
  for (let index = 0; index < parsed.data.lines.length; index++) {
    const orderLineId = parsed.data.lines[index].orderLineId
    if (seen.has(orderLineId)) {
      issues.push({
        path: `lines.${index}.orderLineId`,
        message: 'Order line ids must be unique within a confirmation request.',
      })
    } else {
      seen.add(orderLineId)
    }
  }
  if (issues.length > 0) throw invalidRequest(issues.slice(0, 50))

  return parsed.data
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sortLines<T extends { orderLineId: string }>(lines: readonly T[]): T[] {
  return [...lines].sort((left, right) => compareCodeUnits(left.orderLineId, right.orderLineId))
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function lowercaseUuid(value: unknown): string {
  return String(value).toLowerCase()
}

type SubmissionRow = {
  id: string
  shop_id: string
  variant_id: string
  session_id: string
  revision_id: string
}

type ConfirmationHeaderRow = {
  confirmed_by: string
  confirmed_at: Date | string
}

type BindingRow = {
  order_line_id: string
  submission_id: string
  variant_id: string
  session_id: string
  revision_id: string
}

function lineFromBinding(row: BindingRow): OrderConfirmationLine {
  return {
    orderLineId: row.order_line_id,
    submissionId: lowercaseUuid(row.submission_id),
    variantId: row.variant_id,
    sessionId: lowercaseUuid(row.session_id),
    revisionId: lowercaseUuid(row.revision_id),
  }
}

function sameLine(requested: OrderLineInput, stored: OrderConfirmationLine): boolean {
  return (
    requested.submissionId === stored.submissionId &&
    requested.variantId === stored.variantId &&
    requested.sessionId === stored.sessionId &&
    requested.revisionId === stored.revisionId
  )
}

async function loadStoredConfirmation(
  client: Pick<PoolClient, 'query'>,
  shopId: string,
  orderId: string,
): Promise<OrderConfirmation | undefined> {
  const headerResult = await client.query<ConfirmationHeaderRow>(
    `SELECT confirmed_by, confirmed_at
       FROM order_confirmations
      WHERE shop_id = $1 AND order_id = $2`,
    [shopId, orderId],
  )
  const header = headerResult.rows[0]
  if (!header) return undefined
  const bindingsResult = await client.query<BindingRow>(
    `SELECT order_line_id, submission_id, variant_id, session_id, revision_id
       FROM order_line_bindings
      WHERE shop_id = $1 AND order_id = $2`,
    [shopId, orderId],
  )
  return {
    shopId,
    orderId,
    confirmedBy: header.confirmed_by,
    confirmedAt: iso(header.confirmed_at),
    lines: sortLines(bindingsResult.rows.map(lineFromBinding)),
  }
}

// Verifies every referenced submission against its immutable stored scope
// before any confirmation or binding write. Existence is checked for all lines
// first (unknown or other-shop submissions are an indistinguishable 404);
// field mismatches are then checked in sorted orderLineId order with
// variant -> session -> revision precedence.
async function verifyOrderLines(
  client: PoolClient,
  shopId: string,
  lines: readonly OrderLineInput[],
): Promise<void> {
  const sorted = sortLines(lines)
  const submissionIds = [...new Set(sorted.map((line) => line.submissionId))]
  const result = await client.query<SubmissionRow>(
    `SELECT id, shop_id, variant_id, session_id, revision_id
       FROM shopper_submissions
      WHERE shop_id = $1 AND id = ANY($2::uuid[])`,
    [shopId, submissionIds],
  )
  const storedById = new Map<string, SubmissionRow>()
  for (const row of result.rows) storedById.set(lowercaseUuid(row.id), row)

  for (const line of sorted) {
    if (!storedById.has(line.submissionId)) {
      throw new OrderBindingError(404, { error: 'submission_not_found' })
    }
  }
  for (const line of sorted) {
    const stored = storedById.get(line.submissionId)!
    if (stored.variant_id !== line.variantId) {
      throw new OrderBindingError(409, { error: 'variant_mismatch' })
    }
    if (lowercaseUuid(stored.session_id) !== line.sessionId) {
      throw new OrderBindingError(409, { error: 'session_mismatch' })
    }
    if (lowercaseUuid(stored.revision_id) !== line.revisionId) {
      throw new OrderBindingError(409, { error: 'revision_mismatch' })
    }
  }
}

export async function confirmOrder(
  pool: Pool,
  input: {
    shopId: string
    orderId: string
    actor: string
    request: OrderConfirmationRequest
  },
): Promise<ConfirmOrderResult> {
  const { shopId, orderId, actor, request } = input
  const sortedLines = sortLines(request.lines)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await verifyOrderLines(client, shopId, sortedLines)

    const claimed = await client.query<ConfirmationHeaderRow>(
      `INSERT INTO order_confirmations (shop_id, order_id, confirmed_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (shop_id, order_id) DO NOTHING
       RETURNING confirmed_by, confirmed_at`,
      [shopId, orderId, actor],
    )
    if (claimed.rows[0]) {
      for (const line of sortedLines) {
        await client.query(
          `INSERT INTO order_line_bindings
             (shop_id, order_id, order_line_id, submission_id, variant_id, session_id, revision_id)
           VALUES ($1, $2, $3, $4::uuid, $5, $6::uuid, $7::uuid)`,
          [
            shopId,
            orderId,
            line.orderLineId,
            line.submissionId,
            line.variantId,
            line.sessionId,
            line.revisionId,
          ],
        )
      }
      const confirmed = claimed.rows[0]
      await client.query('COMMIT')
      return {
        status: 201,
        confirmation: {
          shopId,
          orderId,
          confirmedBy: confirmed.confirmed_by,
          confirmedAt: iso(confirmed.confirmed_at),
          lines: sortedLines.map((line) => ({ ...line })),
        },
      }
    }

    const existing = await loadStoredConfirmation(client, shopId, orderId)
    if (!existing) {
      throw new Error('The existing order confirmation could not be read after a conflict.')
    }
    const existingById = new Map(existing.lines.map((line) => [line.orderLineId, line]))
    const lineIdsMatch =
      existingById.size === sortedLines.length &&
      sortedLines.every((line) => existingById.has(line.orderLineId))
    if (!lineIdsMatch) {
      throw new OrderBindingError(409, { error: 'order_conflict' })
    }
    for (const line of sortedLines) {
      const stored = existingById.get(line.orderLineId)!
      if (!sameLine(line, stored)) {
        throw new OrderBindingError(409, {
          error: 'order_line_conflict',
          orderLineId: line.orderLineId,
        })
      }
    }
    await client.query('COMMIT')
    return { status: 200, confirmation: existing }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function readOrderConfirmation(
  pool: Pick<Pool, 'query'>,
  input: { shopId: string; orderId: string },
): Promise<OrderConfirmation | undefined> {
  return loadStoredConfirmation(pool, input.shopId, input.orderId)
}
