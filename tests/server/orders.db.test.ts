import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pool } from 'pg'
import { closeDatabase } from '../../server/db.ts'
import { createService } from '../../server/http.ts'
import { runMigrations } from '../../server/migrate.ts'
import { openShopperSessionRequest, shopperSessionsPath } from './session-fixtures.ts'
import {
  OTHER_VARIANT_ID,
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  TOKEN_B,
  closeHttpServer,
  listenOnEphemeralPort,
  merchantAuth,
  reviewPath,
  reviewRequestBody,
  sendHttp,
  type HttpResponse,
} from './review-fixtures.ts'
import {
  bundledFonts,
  createRevisionSchema,
  postPublicationRequest,
  postReviewRequest,
  publicationPath,
  publicationRequestBody,
  variantA,
  variantB,
  type PublicationSummaryResponse,
  type RevisionSchema,
  type RevisionService,
} from './revision-fixtures.ts'
import {
  fixtureRevisionId,
  postSubmissionRequest,
  submissionBody,
  submissionCreatePath,
} from './submission-fixtures.ts'
import { integrationSkipReason, sha256Hex } from './helpers.ts'

const skip = integrationSkipReason()
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const VARIANT_ID = 'ring-56t'
const TOKEN_A_SECOND = 'test-merchant-token-shop-a-replay'
const ACTOR_A_SECOND = 'operator-zoe'
const UNKNOWN_UUID = '99999999-aaaa-4bbb-8ccc-dddddddddddd'

const orderMerchantAuth = new Map([
  ...merchantAuth,
  [sha256Hex(TOKEN_A_SECOND), { shopId: SHOP_A, actor: ACTOR_A_SECOND }],
])

type OrderService = RevisionService

async function openOrderService(pool: Pool): Promise<OrderService> {
  const errors: string[] = []
  const server = createService({
    checkDatabase: async () => {},
    pool,
    merchantAuth: orderMerchantAuth,
    fonts: await bundledFonts(),
    logger: {
      info: () => {},
      error: (message) => {
        errors.push(message)
      },
    },
  })
  const url = await listenOnEphemeralPort(server)
  return { url, errors, server, close: () => closeHttpServer(server) }
}

async function withOrderEnvironment(
  prefix: string,
  run: (context: { schema: RevisionSchema; pool: Pool; baseUrl: string; errors: string[] }) => Promise<void>,
): Promise<void> {
  const schema = await createRevisionSchema(prefix)
  const pool = schema.createPool()
  let service: OrderService | undefined
  try {
    await runMigrations(pool)
    service = await openOrderService(pool)
    await run({ schema, pool, baseUrl: service.url, errors: service.errors })
  } finally {
    if (service) await service.close().catch(() => undefined)
    await closeDatabase(pool).catch(() => undefined)
    await schema.cleanup()
  }
}

function orderPath(orderId: string, shopId = SHOP_A): string {
  return `/shops/${encodeURIComponent(shopId)}/orders/${encodeURIComponent(orderId)}/confirmation`
}

function orderAuthHeaders(token = TOKEN_A): Record<string, string> {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
}

function postOrder(
  baseUrl: string,
  orderId: string,
  body: unknown,
  options: { token?: string; shopId?: string } = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, orderPath(orderId, options.shopId ?? SHOP_A), {
    method: 'POST',
    headers: orderAuthHeaders(options.token ?? TOKEN_A),
    body: JSON.stringify(body),
  })
}

function getOrder(
  baseUrl: string,
  orderId: string,
  options: { token?: string; shopId?: string } = {},
): Promise<HttpResponse> {
  return sendHttp(baseUrl, orderPath(orderId, options.shopId ?? SHOP_A), {
    method: 'GET',
    headers: { authorization: `Bearer ${options.token ?? TOKEN_A}` },
  })
}

async function publishVariant(
  baseUrl: string,
  variant: ReturnType<typeof variantA>,
  options: { shopId?: string; variantId?: string; token?: string } = {},
): Promise<PublicationSummaryResponse> {
  const shopId = options.shopId ?? SHOP_A
  const variantId = options.variantId ?? VARIANT_ID
  const token = options.token ?? TOKEN_A
  const reviewResponse = await postReviewRequest(baseUrl, reviewRequestBody({ variant }), {
    token,
    path: reviewPath(shopId, variantId),
  })
  assert.equal(reviewResponse.status, 201, reviewResponse.text)
  const review = reviewResponse.body as { reviewId: string }
  const publishResponse = await postPublicationRequest(
    baseUrl,
    publicationRequestBody(variant, [], { reviewId: review.reviewId }),
    { token, path: publicationPath(shopId, variantId) },
  )
  assert.equal(publishResponse.status, 201, publishResponse.text)
  return publishResponse.body as PublicationSummaryResponse
}

async function openSession(
  baseUrl: string,
  shopId = SHOP_A,
  variantId = VARIANT_ID,
): Promise<{ sessionId: string; revisionId: string }> {
  const response = await openShopperSessionRequest(baseUrl, {
    path: shopperSessionsPath(shopId, variantId),
  })
  assert.equal(response.status, 201, response.text)
  return response.body as { sessionId: string; revisionId: string }
}

type SubmissionSnapshot = {
  submissionId: string
  shopId: string
  variantId: string
  sessionId: string
  revisionId: string
  name: string
  finishId: string
}

async function submit(
  baseUrl: string,
  session: { sessionId: string; revisionId: string },
  options: {
    name: string
    finishId?: string
    shopId?: string
    variantId?: string
  },
): Promise<SubmissionSnapshot> {
  const shopId = options.shopId ?? SHOP_A
  const variantId = options.variantId ?? VARIANT_ID
  const response = await postSubmissionRequest(
    baseUrl,
    submissionBody({
      sessionId: session.sessionId,
      revisionId: session.revisionId,
      name: options.name,
      finishId: options.finishId ?? 'satin',
    }),
    { path: submissionCreatePath(session.sessionId, shopId, variantId) },
  )
  assert.equal(response.status, 201, response.text)
  const snapshot = response.body as SubmissionSnapshot
  assert.match(snapshot.submissionId, uuidPattern)
  assert.equal(snapshot.name, options.name)
  return snapshot
}

function orderLine(
  orderLineId: string,
  submission: Pick<SubmissionSnapshot, 'submissionId' | 'sessionId' | 'revisionId' | 'variantId'>,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    orderLineId,
    submissionId: submission.submissionId,
    sessionId: submission.sessionId,
    variantId: submission.variantId,
    revisionId: submission.revisionId,
    ...overrides,
  }
}

function assertJsonResponse(response: HttpResponse, status: number): void {
  assert.equal(response.status, status, response.text)
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(response.headers['cache-control'], 'no-store')
}

function assertJsonError(response: HttpResponse, status: number, body: unknown): void {
  assertJsonResponse(response, status)
  assert.deepEqual(response.body, body)
}

type ConfirmationResponse = {
  shopId: string
  orderId: string
  confirmedBy: string
  confirmedAt: string
  lines: Array<{
    orderLineId: string
    submissionId: string
    variantId: string
    sessionId: string
    revisionId: string
  }>
}

function assertConfirmationShape(confirmation: ConfirmationResponse, orderId: string): void {
  assert.deepEqual(Object.keys(confirmation).sort(), [
    'confirmedAt',
    'confirmedBy',
    'lines',
    'orderId',
    'shopId',
  ])
  assert.equal(confirmation.shopId, SHOP_A)
  assert.equal(confirmation.orderId, orderId)
  assert.equal(new Date(confirmation.confirmedAt).toISOString(), confirmation.confirmedAt)
  assert.ok(confirmation.lines.length > 0)
  for (const line of confirmation.lines) {
    assert.deepEqual(Object.keys(line).sort(), [
      'orderLineId',
      'revisionId',
      'sessionId',
      'submissionId',
      'variantId',
    ])
    assert.match(line.submissionId, uuidPattern)
    assert.match(line.sessionId, uuidPattern)
    assert.match(line.revisionId, uuidPattern)
  }
  const sortedIds = confirmation.lines.map((line) => line.orderLineId).sort()
  assert.deepEqual(
    confirmation.lines.map((line) => line.orderLineId),
    sortedIds,
  )
}

async function orderTableState(pool: Pool): Promise<{
  headers: Array<{
    shop_id: string
    order_id: string
    confirmed_by: string
    confirmed_at: Date
  }>
  bindings: Array<{
    shop_id: string
    order_id: string
    order_line_id: string
    submission_id: string
    variant_id: string
    session_id: string
    revision_id: string
  }>
}> {
  const headers = await pool.query<{
    shop_id: string
    order_id: string
    confirmed_by: string
    confirmed_at: Date
  }>(
    `SELECT shop_id, order_id, confirmed_by, confirmed_at
       FROM order_confirmations
      ORDER BY shop_id, order_id`,
  )
  const bindings = await pool.query<{
    shop_id: string
    order_id: string
    order_line_id: string
    submission_id: string
    variant_id: string
    session_id: string
    revision_id: string
  }>(
    `SELECT shop_id, order_id, order_line_id, submission_id, variant_id, session_id, revision_id
       FROM order_line_bindings
      ORDER BY shop_id, order_id, order_line_id`,
  )
  return { headers: headers.rows, bindings: bindings.rows }
}

type OtherTableCounts = {
  shops: number
  variants: number
  assets: number
  variant_reviews: number
  review_assets: number
  published_revisions: number
  revision_assets: number
  published_variants: number
  shopper_sessions: number
  shopper_submissions: number
}

async function otherTableCounts(pool: Pool): Promise<OtherTableCounts> {
  const result = await pool.query<OtherTableCounts>(`SELECT
    (SELECT count(*)::int FROM shops) AS shops,
    (SELECT count(*)::int FROM variants) AS variants,
    (SELECT count(*)::int FROM assets) AS assets,
    (SELECT count(*)::int FROM variant_reviews) AS variant_reviews,
    (SELECT count(*)::int FROM review_assets) AS review_assets,
    (SELECT count(*)::int FROM published_revisions) AS published_revisions,
    (SELECT count(*)::int FROM revision_assets) AS revision_assets,
    (SELECT count(*)::int FROM published_variants) AS published_variants,
    (SELECT count(*)::int FROM shopper_sessions) AS shopper_sessions,
    (SELECT count(*)::int FROM shopper_submissions) AS shopper_submissions`)
  return result.rows[0]
}

async function createLineFixtures(baseUrl: string): Promise<{
  publishedA: PublicationSummaryResponse
  submissionA: SubmissionSnapshot
  submissionB: SubmissionSnapshot
  submissionC: SubmissionSnapshot
}> {
  const publishedA = await publishVariant(baseUrl, variantA())
  const sessionA = await openSession(baseUrl)
  const sessionB = await openSession(baseUrl)
  const sessionC = await openSession(baseUrl)
  assert.equal(sessionA.revisionId, publishedA.revisionId)
  const submissionA = await submit(baseUrl, sessionA, { name: 'ALPHA 56', finishId: 'satin' })
  const submissionB = await submit(baseUrl, sessionB, { name: 'BRAVO 56', finishId: 'black' })
  const submissionC = await submit(baseUrl, sessionC, { name: 'CHARLIE 56', finishId: 'satin' })
  return { publishedA, submissionA, submissionB, submissionC }
}

test(
  'confirms edited and unchanged lines once, replays reordered/uppercase mappings with another shop actor, reads GET and persists across restart',
  { skip },
  async () => {
    const schema = await createRevisionSchema('orders-main')
    let activePool: Pool | undefined = schema.createPool()
    let service: OrderService | undefined
    try {
      const pool = activePool
      await runMigrations(pool)
      service = await openOrderService(pool)
      const { publishedA, submissionA, submissionB, submissionC } = await createLineFixtures(service.url)
      // submissionA was the initial line-a submission; the cart line was edited
      // and reconfirmed to submissionC before confirming the order.
      assert.notEqual(submissionA.submissionId, submissionC.submissionId)
      const expectedLines = [
        {
          orderLineId: 'line-a',
          submissionId: submissionC.submissionId,
          variantId: VARIANT_ID,
          sessionId: submissionC.sessionId,
          revisionId: publishedA.revisionId,
        },
        {
          orderLineId: 'line-b',
          submissionId: submissionB.submissionId,
          variantId: VARIANT_ID,
          sessionId: submissionB.sessionId,
          revisionId: publishedA.revisionId,
        },
      ]
      const countsBeforeConfirm = await otherTableCounts(pool)
      const stateBeforeConfirm = await orderTableState(pool)
      assert.deepEqual(stateBeforeConfirm, { headers: [], bindings: [] })

      const requestBody = {
        shopId: SHOP_A,
        lines: [
          orderLine('line-b', submissionB),
          orderLine('line-a', submissionC, {
            submissionId: submissionC.submissionId.toUpperCase(),
            sessionId: submissionC.sessionId.toUpperCase(),
            revisionId: publishedA.revisionId.toUpperCase(),
          }),
        ],
      }
      const confirmed = await postOrder(service.url, 'order-main', requestBody)
      assertJsonResponse(confirmed, 201)
      const confirmation = confirmed.body as ConfirmationResponse
      assertConfirmationShape(confirmation, 'order-main')
      assert.equal(confirmation.confirmedBy, 'operator-mia')
      assert.deepEqual(confirmation.lines, expectedLines)
      assert.equal(confirmed.text.includes('ALPHA'), false)
      assert.equal(confirmed.text.includes('BRAVO'), false)
      assert.equal(confirmed.text.includes('CHARLIE'), false)

      const stateAfterConfirm = await orderTableState(pool)
      assert.equal(stateAfterConfirm.headers.length, 1)
      assert.deepEqual(stateAfterConfirm.headers[0], {
        shop_id: SHOP_A,
        order_id: 'order-main',
        confirmed_by: 'operator-mia',
        confirmed_at: new Date(confirmation.confirmedAt),
      })
      assert.deepEqual(
        stateAfterConfirm.bindings.map((row) => ({
          shopId: row.shop_id,
          orderId: row.order_id,
          orderLineId: row.order_line_id,
          submissionId: row.submission_id,
          variantId: row.variant_id,
          sessionId: row.session_id,
          revisionId: row.revision_id,
        })),
        [
          { shopId: SHOP_A, orderId: 'order-main', ...expectedLines[0] },
          { shopId: SHOP_A, orderId: 'order-main', ...expectedLines[1] },
        ],
      )
      // Confirmation creates no assets, reviews, revisions, sessions or submissions.
      assert.deepEqual(await otherTableCounts(pool), countsBeforeConfirm)
      const pointer = await pool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(pointer.rows, [{ current_revision_id: publishedA.revisionId }])

      // Replay with reversed line order, uppercase UUIDs and a different token
      // mapped to the same shop returns 200 with the original metadata and no writes.
      const replayBody = {
        lines: [
          orderLine('line-b', submissionB, {
            submissionId: submissionB.submissionId.toUpperCase(),
            sessionId: submissionB.sessionId.toUpperCase(),
            revisionId: publishedA.revisionId.toUpperCase(),
          }),
          orderLine('line-a', submissionC, {
            submissionId: submissionC.submissionId.toUpperCase(),
            sessionId: submissionC.sessionId.toUpperCase(),
            revisionId: publishedA.revisionId.toUpperCase(),
          }),
        ],
      }
      const replay = await postOrder(service.url, 'order-main', replayBody, {
        token: TOKEN_A_SECOND,
      })
      assertJsonResponse(replay, 200)
      assert.deepEqual(replay.body, confirmation)
      assert.deepEqual(await orderTableState(pool), stateAfterConfirm)
      assert.deepEqual(await otherTableCounts(pool), countsBeforeConfirm)

      const sameTokenReplay = await postOrder(service.url, 'order-main', requestBody)
      assertJsonResponse(sameTokenReplay, 200)
      assert.deepEqual(sameTokenReplay.body, confirmation)
      assert.deepEqual(await orderTableState(pool), stateAfterConfirm)

      const getStored = await getOrder(service.url, 'order-main')
      assertJsonResponse(getStored, 200)
      assert.deepEqual(getStored.body, confirmation)
      const getStoredSecondActor = await getOrder(service.url, 'order-main', {
        token: TOKEN_A_SECOND,
      })
      assertJsonResponse(getStoredSecondActor, 200)
      assert.deepEqual(getStoredSecondActor.body, confirmation)

      assertJsonError(await getOrder(service.url, 'order-unknown'), 404, {
        error: 'order_not_found',
      })
      assertJsonError(await getOrder(service.url, 'order-main', { shopId: SHOP_B, token: TOKEN_B }), 404, {
        error: 'order_not_found',
      })

      // Cross-shop tokens and paths are forbidden for both GET and POST.
      assertJsonError(await getOrder(service.url, 'order-main', { token: TOKEN_B }), 403, {
        error: 'forbidden',
      })
      assertJsonError(await getOrder(service.url, 'order-main', { shopId: SHOP_B }), 403, {
        error: 'forbidden',
      })
      assertJsonError(await postOrder(service.url, 'order-main', requestBody, { token: TOKEN_B }), 403, {
        error: 'forbidden',
      })
      assertJsonError(await postOrder(service.url, 'order-main', requestBody, { shopId: SHOP_B }), 403, {
        error: 'forbidden',
      })
      assert.deepEqual(await orderTableState(pool), stateAfterConfirm)

      assert.deepEqual(service.errors, [])
      await service.close()
      service = undefined
      await closeDatabase(pool)
      activePool = undefined

      const reopenedPool = schema.createPool()
      activePool = reopenedPool
      const repeatedMigrations = await runMigrations(reopenedPool)
      assert.deepEqual(
        repeatedMigrations.map((result) => [result.version, result.applied]),
        [
          ['001', false],
          ['002', false],
          ['003', false],
        ],
      )
      const restartedService = await openOrderService(reopenedPool)
      service = restartedService
      const restartedGet = await getOrder(restartedService.url, 'order-main')
      assertJsonResponse(restartedGet, 200)
      assert.deepEqual(restartedGet.body, confirmation)
      const restartedReplay = await postOrder(restartedService.url, 'order-main', replayBody, {
        token: TOKEN_A_SECOND,
      })
      assertJsonResponse(restartedReplay, 200)
      assert.deepEqual(restartedReplay.body, confirmation)
      assert.deepEqual(await orderTableState(reopenedPool), stateAfterConfirm)
      assert.deepEqual(await otherTableCounts(reopenedPool), countsBeforeConfirm)
      assert.deepEqual(restartedService.errors, [])
    } finally {
      if (service) await service.close().catch(() => undefined)
      if (activePool) await closeDatabase(activePool).catch(() => undefined)
      await schema.cleanup()
    }
  },
)

test(
  'concurrent identical retries return one 201 and rest 200; concurrent conflicting mappings store only the winner',
  { skip },
  async () => {
    await withOrderEnvironment('orders-concurrent', async ({ pool, baseUrl, errors }) => {
      const { submissionA, submissionB, submissionC } = await createLineFixtures(baseUrl)
      const mapping = [orderLine('line-a', submissionA), orderLine('line-b', submissionB)]
      const identicalRequests = Array.from({ length: 5 }, (_, index) =>
        postOrder(baseUrl, 'order-race-same', {
          lines: index % 2 === 0 ? mapping : [...mapping].reverse(),
        }),
      )
      const identicalResponses = await Promise.all(identicalRequests)
      const created = identicalResponses.filter((response) => response.status === 201)
      const replayed = identicalResponses.filter((response) => response.status === 200)
      assert.equal(created.length, 1)
      assert.equal(replayed.length, 4)
      const original = created[0].body as ConfirmationResponse
      assertConfirmationShape(original, 'order-race-same')
      assert.equal(original.confirmedBy, 'operator-mia')
      for (const response of identicalResponses) {
        assertJsonResponse(response, response.status)
        assert.deepEqual(response.body, original)
      }
      const identicalState = await orderTableState(pool)
      assert.equal(identicalState.headers.filter((row) => row.order_id === 'order-race-same').length, 1)
      assert.equal(identicalState.bindings.filter((row) => row.order_id === 'order-race-same').length, 2)

      // Six mutually distinct valid mappings for the same line-id set race for
      // the same order; exactly one wins and every other mapping conflicts.
      const distinctMappings = [
        [orderLine('line-a', submissionA), orderLine('line-b', submissionB)],
        [orderLine('line-a', submissionC), orderLine('line-b', submissionB)],
        [orderLine('line-a', submissionA), orderLine('line-b', submissionC)],
        [orderLine('line-a', submissionB), orderLine('line-b', submissionA)],
        [orderLine('line-a', submissionC), orderLine('line-b', submissionA)],
        [orderLine('line-a', submissionB), orderLine('line-b', submissionC)],
      ]
      const conflictAttempts = await Promise.all(
        distinctMappings.map(async (mapping) => ({
          mapping,
          response: await postOrder(baseUrl, 'order-race-conflict', { lines: mapping }),
        })),
      )
      const conflictResponses = conflictAttempts.map((attempt) => attempt.response)
      const conflictCreated = conflictAttempts.filter((attempt) => attempt.response.status === 201)
      const conflictRejected = conflictAttempts.filter((attempt) => attempt.response.status === 409)
      assert.equal(conflictCreated.length, 1)
      assert.equal(
        conflictRejected.length,
        5,
        JSON.stringify(conflictResponses.map((response) => [response.status, response.body])),
      )
      const winner = conflictCreated[0].response.body as ConfirmationResponse
      assertConfirmationShape(winner, 'order-race-conflict')
      const winnerById = new Map(winner.lines.map((line) => [line.orderLineId, line]))
      for (const attempt of conflictRejected) {
        assertJsonResponse(attempt.response, 409)
        const requested = new Map(
          (attempt.mapping as Array<Record<string, unknown>>).map((line) => [
            line.orderLineId as string,
            line,
          ]),
        )
        const expectedLineId = ['line-a', 'line-b'].find((lineId) => {
          const stored = winnerById.get(lineId)!
          const requestedLine = requested.get(lineId)!
          return (
            stored.submissionId !== requestedLine.submissionId ||
            stored.variantId !== requestedLine.variantId ||
            stored.sessionId !== requestedLine.sessionId ||
            stored.revisionId !== requestedLine.revisionId
          )
        })
        assert.deepEqual(attempt.response.body, {
          error: 'order_line_conflict',
          orderLineId: expectedLineId,
        })
      }
      const conflictState = await orderTableState(pool)
      assert.equal(conflictState.headers.filter((row) => row.order_id === 'order-race-conflict').length, 1)
      const storedBindings = conflictState.bindings.filter((row) => row.order_id === 'order-race-conflict')
      assert.deepEqual(
        storedBindings.map((row) => ({
          orderLineId: row.order_line_id,
          submissionId: row.submission_id,
          variantId: row.variant_id,
          sessionId: row.session_id,
          revisionId: row.revision_id,
        })),
        winner.lines,
      )

      // Mutually distinct line-id sets racing for the same order also yield one
      // winner and order_conflict for every other request.
      const setMappings = [
        [orderLine('line-a', submissionA), orderLine('line-b', submissionB)],
        [orderLine('line-a', submissionA)],
        [orderLine('line-b', submissionB)],
        [
          orderLine('line-a', submissionA),
          orderLine('line-b', submissionB),
          orderLine('line-c', submissionC),
        ],
      ]
      const setAttempts = await Promise.all(
        setMappings.map(async (mapping) => ({
          response: await postOrder(baseUrl, 'order-race-set', { lines: mapping }),
        })),
      )
      const setResponses = setAttempts.map((attempt) => attempt.response)
      const setCreated = setResponses.filter((response) => response.status === 201)
      const setRejected = setResponses.filter((response) => response.status === 409)
      assert.equal(setCreated.length, 1)
      assert.equal(
        setRejected.length,
        3,
        JSON.stringify(setResponses.map((response) => [response.status, response.body])),
      )
      for (const response of setRejected) {
        assertJsonResponse(response, 409)
        assert.deepEqual(response.body, { error: 'order_conflict' })
      }
      const setWinner = setCreated[0].body as ConfirmationResponse
      const setState = await orderTableState(pool)
      const setBindings = setState.bindings.filter((row) => row.order_id === 'order-race-set')
      assert.equal(setBindings.length, setWinner.lines.length)
      assert.deepEqual(
        setBindings.map((row) => row.order_line_id),
        setWinner.lines.map((line) => line.orderLineId),
      )
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'line rebind and line-set conflicts do not modify existing rows and multi-line failures roll back completely',
  { skip },
  async () => {
    await withOrderEnvironment('orders-conflicts', async ({ pool, baseUrl, errors }) => {
      const { submissionA, submissionB, submissionC } = await createLineFixtures(baseUrl)
      const countsBefore = await otherTableCounts(pool)
      const initial = await postOrder(baseUrl, 'order-conflict', {
        lines: [orderLine('line-a', submissionA), orderLine('line-b', submissionB)],
      })
      assertJsonResponse(initial, 201)
      const original = initial.body as ConfirmationResponse
      assertConfirmationShape(original, 'order-conflict')
      const stateAfterConfirm = await orderTableState(pool)
      const countsAfterConfirm = await otherTableCounts(pool)
      assert.deepEqual(countsAfterConfirm, countsBefore)

      const expectConflict = async (
        lines: unknown[],
        expectedBody: Record<string, unknown>,
        status = 409,
      ) => {
        const response = await postOrder(baseUrl, 'order-conflict', { lines })
        assertJsonResponse(response, status)
        assert.deepEqual(response.body, expectedBody)
        assert.deepEqual(await orderTableState(pool), stateAfterConfirm)
        assert.deepEqual(await otherTableCounts(pool), countsAfterConfirm)
      }

      // Rebind one line to a valid new submission: same line-id set -> order_line_conflict.
      await expectConflict([orderLine('line-a', submissionC), orderLine('line-b', submissionB)], {
        error: 'order_line_conflict',
        orderLineId: 'line-a',
      })
      await expectConflict([orderLine('line-a', submissionA), orderLine('line-b', submissionC)], {
        error: 'order_line_conflict',
        orderLineId: 'line-b',
      })
      // First mismatched line in sorted order wins.
      await expectConflict([orderLine('line-b', submissionC), orderLine('line-a', submissionC)], {
        error: 'order_line_conflict',
        orderLineId: 'line-a',
      })

      // Add/remove line ids -> order_conflict, with precedence over field conflicts.
      await expectConflict(
        [
          orderLine('line-a', submissionA),
          orderLine('line-b', submissionB),
          orderLine('line-c', submissionC),
        ],
        { error: 'order_conflict' },
      )
      await expectConflict([orderLine('line-a', submissionA)], { error: 'order_conflict' })
      await expectConflict([orderLine('line-a', submissionC), orderLine('line-c', submissionC)], {
        error: 'order_conflict',
      })
      await expectConflict(
        [
          orderLine('line-a', submissionC),
          orderLine('line-b', submissionB),
          orderLine('line-c', submissionC),
        ],
        { error: 'order_conflict' },
      )

      // Unknown submissions are checked for all lines before field comparisons; no partial writes.
      await expectConflict(
        [
          orderLine('line-a', submissionA, { variantId: OTHER_VARIANT_ID }),
          orderLine('line-b', submissionB, { submissionId: UNKNOWN_UUID }),
        ],
        { error: 'submission_not_found' },
        404,
      )

      // A new order with one valid and one mismatched/unknown line creates no header or bindings.
      for (const [lines, expectedStatus, expectedBody] of [
        [
          [
            orderLine('line-a', submissionA),
            orderLine('line-b', submissionB, { variantId: OTHER_VARIANT_ID }),
          ],
          409,
          { error: 'variant_mismatch' },
        ],
        [
          [
            orderLine('line-a', submissionA),
            orderLine('line-b', submissionB, { revisionId: fixtureRevisionId }),
          ],
          409,
          { error: 'revision_mismatch' },
        ],
        [
          [
            orderLine('line-a', submissionA),
            orderLine('line-b', submissionB, { submissionId: UNKNOWN_UUID }),
          ],
          404,
          { error: 'submission_not_found' },
        ],
      ] as Array<[unknown[], number, Record<string, unknown>]>) {
        const response = await postOrder(baseUrl, 'order-partial', { lines })
        assertJsonError(response, expectedStatus, expectedBody)
        assert.deepEqual(await orderTableState(pool), stateAfterConfirm)
        assert.deepEqual(await otherTableCounts(pool), countsAfterConfirm)
      }
      const attemptedHeaders = await pool.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM order_confirmations WHERE order_id = 'order-partial'",
      )
      assert.equal(attemptedHeaders.rows[0].count, 0)
      const attemptedBindings = await pool.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM order_line_bindings WHERE order_id = 'order-partial'",
      )
      assert.equal(attemptedBindings.rows[0].count, 0)
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'verification scopes submissions by shop and checks sorted lines with variant-session-revision precedence',
  { skip },
  async () => {
    await withOrderEnvironment('orders-verify', async ({ pool, baseUrl, errors }) => {
      const { submissionA, submissionB, submissionC } = await createLineFixtures(baseUrl)
      // Create a real submission in another shop with the same variant id.
      await publishVariant(baseUrl, variantA(), {
        shopId: SHOP_B,
        variantId: VARIANT_ID,
        token: TOKEN_B,
      })
      const sessionShopB = await openSession(baseUrl, SHOP_B, VARIANT_ID)
      const submissionShopB = await submit(baseUrl, sessionShopB, {
        name: 'OTHER SHOP 56',
        shopId: SHOP_B,
        variantId: VARIANT_ID,
      })
      assert.equal(submissionShopB.shopId, SHOP_B)

      const stateBefore = await orderTableState(pool)
      const countsBefore = await otherTableCounts(pool)

      const expectFailure = async (orderId: string, lines: unknown[], status: number, body: unknown) => {
        const response = await postOrder(baseUrl, orderId, { lines })
        assertJsonError(response, status, body)
        assert.deepEqual(await orderTableState(pool), stateBefore)
        assert.deepEqual(await otherTableCounts(pool), countsBefore)
      }

      // Unknown and other-shop submissions are indistinguishable 404s.
      await expectFailure(
        'order-verify',
        [
          orderLine('line-a', submissionA, {
            submissionId: UNKNOWN_UUID,
          }),
        ],
        404,
        { error: 'submission_not_found' },
      )
      await expectFailure('order-verify', [orderLine('line-a', submissionShopB)], 404, {
        error: 'submission_not_found',
      })

      // Each scope mismatch has its own 409 body.
      await expectFailure(
        'order-verify',
        [orderLine('line-a', submissionA, { variantId: OTHER_VARIANT_ID })],
        409,
        { error: 'variant_mismatch' },
      )
      await expectFailure(
        'order-verify',
        [orderLine('line-a', submissionA, { sessionId: fixtureRevisionId })],
        409,
        { error: 'session_mismatch' },
      )
      await expectFailure(
        'order-verify',
        [orderLine('line-a', submissionA, { revisionId: fixtureRevisionId })],
        409,
        { error: 'revision_mismatch' },
      )
      // Variant mismatch wins over session and revision mismatches on the same line.
      await expectFailure(
        'order-verify',
        [
          orderLine('line-a', submissionA, {
            variantId: OTHER_VARIANT_ID,
            sessionId: fixtureRevisionId,
            revisionId: '00000000-0000-4000-8000-000000000000',
          }),
        ],
        409,
        { error: 'variant_mismatch' },
      )
      // Session mismatch wins over revision mismatch.
      await expectFailure(
        'order-verify',
        [
          orderLine('line-a', submissionA, {
            sessionId: fixtureRevisionId,
            revisionId: '00000000-0000-4000-8000-000000000000',
          }),
        ],
        409,
        { error: 'session_mismatch' },
      )
      // Variant id comparison is exact/case-sensitive.
      await expectFailure(
        'order-verify',
        [orderLine('line-a', submissionA, { variantId: VARIANT_ID.toUpperCase() })],
        409,
        { error: 'variant_mismatch' },
      )
      // Sorted line order is applied before field precedence across lines:
      // line-a session_mismatch is reported before line-b variant_mismatch even
      // when line-b is sent first.
      await expectFailure(
        'order-verify',
        [
          orderLine('line-b', submissionB, { variantId: OTHER_VARIANT_ID }),
          orderLine('line-a', submissionA, { sessionId: fixtureRevisionId }),
        ],
        409,
        { error: 'session_mismatch' },
      )
      // Existence of every line is checked before any field comparison.
      await expectFailure(
        'order-verify',
        [
          orderLine('line-a', submissionA, { variantId: OTHER_VARIANT_ID }),
          orderLine('line-b', submissionB, { submissionId: UNKNOWN_UUID }),
        ],
        404,
        { error: 'submission_not_found' },
      )

      // Valid uppercase UUIDs still verify and confirm (and use the normalized values).
      const uppercase = await postOrder(baseUrl, 'order-verify-ok', {
        lines: [
          orderLine('line-c', submissionC, {
            submissionId: submissionC.submissionId.toUpperCase(),
            sessionId: submissionC.sessionId.toUpperCase(),
            revisionId: submissionC.revisionId.toUpperCase(),
          }),
        ],
      })
      assertJsonResponse(uppercase, 201)
      const confirmation = uppercase.body as ConfirmationResponse
      assertConfirmationShape(confirmation, 'order-verify-ok')
      assert.deepEqual(confirmation.lines, [
        {
          orderLineId: 'line-c',
          submissionId: submissionC.submissionId,
          variantId: VARIANT_ID,
          sessionId: submissionC.sessionId,
          revisionId: submissionC.revisionId,
        },
      ])
      assert.deepEqual(errors, [])
    })
  },
)

test(
  'submission remains bindable with its original revision after newer publication moves the pointer',
  { skip },
  async () => {
    await withOrderEnvironment('orders-republish', async ({ pool, baseUrl, errors }) => {
      const { publishedA, submissionA, submissionB } = await createLineFixtures(baseUrl)
      const countsBeforePublish = await otherTableCounts(pool)
      const publishedB = await publishVariant(baseUrl, variantB())
      assert.notEqual(publishedB.revisionId, publishedA.revisionId)
      const pointer = await pool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(pointer.rows, [{ current_revision_id: publishedB.revisionId }])
      const countsAfterPublish = await otherTableCounts(pool)
      assert.equal(countsAfterPublish.published_revisions, countsBeforePublish.published_revisions + 1)
      assert.deepEqual(await orderTableState(pool), { headers: [], bindings: [] })

      const confirmed = await postOrder(baseUrl, 'order-republished', {
        lines: [orderLine('line-a', submissionA), orderLine('line-b', submissionB)],
      })
      assertJsonResponse(confirmed, 201)
      const confirmation = confirmed.body as ConfirmationResponse
      assertConfirmationShape(confirmation, 'order-republished')
      assert.deepEqual(
        confirmation.lines.map((line) => line.revisionId),
        [publishedA.revisionId, publishedA.revisionId],
      )
      const stored = await orderTableState(pool)
      assert.equal(stored.headers.length, 1)
      assert.equal(stored.bindings.length, 2)
      assert.ok(stored.bindings.every((row) => row.revision_id === publishedA.revisionId))

      const getStored = await getOrder(baseUrl, 'order-republished')
      assertJsonResponse(getStored, 200)
      assert.deepEqual(getStored.body, confirmation)
      const pointerAfter = await pool.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM published_variants WHERE shop_id = $1 AND variant_id = $2',
        [SHOP_A, VARIANT_ID],
      )
      assert.deepEqual(pointerAfter.rows, [{ current_revision_id: publishedB.revisionId }])
      // Confirmation does not create submissions, sessions, revisions or assets.
      const countsAfterConfirm = await otherTableCounts(pool)
      assert.equal(countsAfterConfirm.shopper_submissions, countsAfterPublish.shopper_submissions)
      assert.equal(countsAfterConfirm.shopper_sessions, countsAfterPublish.shopper_sessions)
      assert.equal(countsAfterConfirm.published_revisions, countsAfterPublish.published_revisions)
      assert.equal(countsAfterConfirm.assets, countsAfterPublish.assets)
      assert.deepEqual(errors, [])
    })
  },
)
