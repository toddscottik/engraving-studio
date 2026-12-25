import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  maxOrderLines,
  OrderBindingError,
  parseOrderConfirmationRequest,
  type OrderLineInput,
} from '../../server/orders.ts'

const UUID_A = '11111111-2222-4333-8444-555555555555'
const UUID_B = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const UUID_C = '12345678-1234-4123-8123-123456789abc'

function validLine(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    orderLineId: 'line-a',
    submissionId: UUID_A,
    sessionId: UUID_B,
    variantId: 'ring-56t',
    revisionId: UUID_C,
    ...overrides,
  }
}

function validBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { lines: [validLine()], ...overrides }
}

function expectOrderError(
  action: () => unknown,
  expected: { status: number; code: string; body?: Record<string, unknown> },
): OrderBindingError {
  let caught: unknown
  try {
    action()
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof OrderBindingError, 'expected OrderBindingError')
  assert.equal(caught.statusCode, expected.status)
  assert.equal(caught.code, expected.code)
  if (expected.body !== undefined) assert.deepEqual(caught.responseBody, expected.body)
  return caught
}

function expectInvalidRequest(
  action: () => unknown,
): OrderBindingError & { responseBody: { error: string; issues: Array<{ path: string; message: string }> } } {
  const error = expectOrderError(action, { status: 400, code: 'invalid_request' })
  const payload = error.responseBody as {
    error: string
    issues: Array<{ path: string; message: string }>
  }
  assert.deepEqual(Object.keys(payload).sort(), ['error', 'issues'])
  assert.equal(payload.error, 'invalid_request')
  assert.ok(Array.isArray(payload.issues))
  assert.ok(payload.issues.length >= 1 && payload.issues.length <= 50)
  for (const issue of payload.issues) {
    assert.deepEqual(Object.keys(issue).sort(), ['message', 'path'])
    assert.equal(typeof issue.path, 'string')
    assert.ok(issue.message.length > 0)
  }
  return error as OrderBindingError & {
    responseBody: { error: string; issues: Array<{ path: string; message: string }> }
  }
}

test('order confirmation schema accepts the strict shape, normalizes UUIDs and keeps request order', () => {
  assert.equal(maxOrderLines, 100)

  const uppercaseInput = validBody({
    lines: [
      validLine({
        orderLineId: 'line-b',
        submissionId: UUID_A.toUpperCase(),
        sessionId: UUID_B.toUpperCase(),
        revisionId: UUID_C.toUpperCase(),
      }),
      validLine({ orderLineId: 'line-a' }),
    ],
  })
  const parsed = parseOrderConfirmationRequest(uppercaseInput)
  assert.deepEqual(parsed, {
    lines: [
      {
        orderLineId: 'line-b',
        submissionId: UUID_A,
        sessionId: UUID_B,
        variantId: 'ring-56t',
        revisionId: UUID_C,
      },
      {
        orderLineId: 'line-a',
        submissionId: UUID_A,
        sessionId: UUID_B,
        variantId: 'ring-56t',
        revisionId: UUID_C,
      },
    ],
  })
  assert.equal('shopId' in parsed, false)

  const scoped = parseOrderConfirmationRequest(validBody({ shopId: 'workshop-a' }), { shopId: 'workshop-a' })
  assert.equal(scoped.shopId, 'workshop-a')

  // Without a path scope option the optional body shopId is schema-validated only.
  const unscoped = parseOrderConfirmationRequest(validBody({ shopId: 'other-shop' }))
  assert.equal(unscoped.shopId, 'other-shop')

  const maxIdentifier = 'A'.repeat(200)
  const edge = parseOrderConfirmationRequest({
    lines: [
      validLine({
        orderLineId: maxIdentifier,
        variantId: 'ring~50t.v2_beta-1',
      }),
    ],
  })
  assert.equal(edge.lines[0].orderLineId, maxIdentifier)
  assert.equal(edge.lines[0].variantId, 'ring~50t.v2_beta-1')

  // Dots are allowed within identifiers, only dot-only segments are forbidden.
  const withDots = parseOrderConfirmationRequest({
    lines: [validLine({ orderLineId: '.line', variantId: '..variant' })],
  })
  assert.equal(withDots.lines[0].orderLineId, '.line')
  assert.equal(withDots.lines[0].variantId, '..variant')

  const hundredLines = Array.from({ length: maxOrderLines }, (_, index) =>
    validLine({ orderLineId: `line-${String(index).padStart(3, '0')}` }),
  )
  const parsedMax = parseOrderConfirmationRequest({ lines: hundredLines })
  assert.equal(parsedMax.lines.length, maxOrderLines)
  assert.deepEqual(
    parsedMax.lines.map((line) => line.orderLineId),
    hundredLines.map((line) => line.orderLineId),
  )

  // Duplicate detection is exact and case-sensitive after identifier validation.
  const caseDistinct = parseOrderConfirmationRequest({
    lines: [validLine({ orderLineId: 'line-a' }), validLine({ orderLineId: 'Line-A' })],
  })
  assert.deepEqual(
    caseDistinct.lines.map((line) => line.orderLineId),
    ['line-a', 'Line-A'],
  )
})

test('order confirmation schema rejects non-object bodies and malformed top-level shapes', () => {
  const invalidBodies: unknown[] = [
    null,
    undefined,
    [],
    [validLine()],
    'text',
    42,
    true,
    {},
    { lines: null },
    { lines: 'not-an-array' },
    { lines: {} },
    { lines: [] },
    {
      lines: Array.from({ length: maxOrderLines + 1 }, (_, index) => validLine({ orderLineId: `l${index}` })),
    },
    { line: [validLine()] },
    { shopId: 'workshop-a' },
  ]
  for (const body of invalidBodies) {
    expectInvalidRequest(() => parseOrderConfirmationRequest(body))
  }
})

test('order confirmation schema rejects unknown top-level and line claims including content, name, finish and price', () => {
  const topLevelClaims = [
    'content',
    'name',
    'finish',
    'price',
    'preview',
    'valid',
    'fit',
    'total',
    'tax',
    'shop',
    'lines_extra',
  ]
  for (const key of topLevelClaims) {
    expectInvalidRequest(() =>
      parseOrderConfirmationRequest(validBody({ [key]: key === 'price' || key === 'total' ? 100 : {} })),
    )
  }
  const lineClaims = [
    'content',
    'name',
    'finish',
    'price',
    'preview',
    'valid',
    'fit',
    'hashes',
    'variant',
    'extra',
  ]
  for (const key of lineClaims) {
    expectInvalidRequest(() =>
      parseOrderConfirmationRequest({
        lines: [validLine({ [key]: key === 'price' ? 42 : 'claimed' })],
      }),
    )
  }
  const invalidLineShapes: unknown[] = [null, [], 'line', 42, true]
  for (const line of invalidLineShapes) {
    expectInvalidRequest(() => parseOrderConfirmationRequest({ lines: [line] }))
  }
})

test('order confirmation schema rejects missing fields, bad identifiers, bad UUIDs and caps issues at 50', () => {
  for (const field of ['orderLineId', 'submissionId', 'sessionId', 'variantId', 'revisionId']) {
    const line = validLine()
    delete line[field]
    expectInvalidRequest(() => parseOrderConfirmationRequest({ lines: [line] }))
  }

  const badIdentifiers: unknown[] = [
    '',
    '   ',
    '.',
    '..',
    '...',
    'a/b',
    'a\\b',
    'a b',
    'a\tb',
    'a\nb',
    'a?b',
    'a#b',
    'a%b',
    'a+b',
    'a=b',
    'a:b',
    'a@b',
    'café',
    'line\u0000id',
    'line\ud800id',
    'x'.repeat(201),
    42,
    null,
    true,
    ['line-a'],
    { id: 'line-a' },
  ]
  for (const value of badIdentifiers) {
    expectInvalidRequest(() => parseOrderConfirmationRequest({ lines: [validLine({ orderLineId: value })] }))
    expectInvalidRequest(() => parseOrderConfirmationRequest({ lines: [validLine({ variantId: value })] }))
  }

  const badUuids: unknown[] = [
    '',
    'not-a-uuid',
    '11111111-2222-4333-8444-55555555555',
    '11111111-2222-4333-8444-5555555555555',
    '11111111-2222-4333-8444-55555555555g',
    '11111111-2222-4333-8444-555555555555-extra',
    '{11111111-2222-4333-8444-555555555555}',
    '11111111222243338444555555555555',
    42,
    null,
  ]
  for (const field of ['submissionId', 'sessionId', 'revisionId']) {
    for (const value of badUuids) {
      expectInvalidRequest(() => parseOrderConfirmationRequest({ lines: [validLine({ [field]: value })] }))
    }
  }

  const manyInvalidLines = Array.from({ length: 60 }, (_, index) =>
    validLine({ orderLineId: `bad/id-${index}` }),
  )
  const capped = expectInvalidRequest(() => parseOrderConfirmationRequest({ lines: manyInvalidLines }))
  assert.equal(capped.responseBody.issues.length, 50)
  assert.ok(capped.responseBody.issues.every((issue) => issue.path.startsWith('lines.')))
})

test('order confirmation schema rejects duplicate orderLineId with indexed issue paths and caps duplicate issues', () => {
  const duplicate = expectInvalidRequest(() =>
    parseOrderConfirmationRequest({
      lines: [
        validLine({ orderLineId: 'line-a' }),
        validLine({ orderLineId: 'line-b' }),
        validLine({ orderLineId: 'line-a' }),
      ],
    }),
  )
  assert.deepEqual(duplicate.responseBody.issues, [
    {
      path: 'lines.2.orderLineId',
      message: 'Order line ids must be unique within a confirmation request.',
    },
  ])

  const triple = expectInvalidRequest(() =>
    parseOrderConfirmationRequest({
      lines: [
        validLine({ orderLineId: 'line-a' }),
        validLine({ orderLineId: 'line-a' }),
        validLine({ orderLineId: 'line-a' }),
      ],
    }),
  )
  assert.deepEqual(
    triple.responseBody.issues.map((issue) => issue.path),
    ['lines.1.orderLineId', 'lines.2.orderLineId'],
  )

  const manyDuplicates = expectInvalidRequest(() =>
    parseOrderConfirmationRequest({
      lines: Array.from({ length: 60 }, () => validLine({ orderLineId: 'line-a' })),
    }),
  )
  assert.equal(manyDuplicates.responseBody.issues.length, 50)
  assert.equal(manyDuplicates.responseBody.issues[0].path, 'lines.1.orderLineId')
  assert.equal(manyDuplicates.responseBody.issues[49].path, 'lines.50.orderLineId')
})

test('order confirmation body shopId scope mismatch returns 403 before schema while invalid identifiers return 400', () => {
  // Valid mismatch wins over any schema problem, including missing lines or extra claims.
  const mismatchCases: unknown[] = [
    { shopId: 'other-shop' },
    { shopId: 'other-shop', lines: 'bad' },
    { shopId: 'other-shop', lines: [], price: 10 },
    { shopId: 'other-shop', lines: [validLine()], extra: true },
    { shopId: 'A'.repeat(200), lines: [validLine()] },
  ]
  for (const body of mismatchCases) {
    expectOrderError(() => parseOrderConfirmationRequest(body, { shopId: 'workshop-a' }), {
      status: 403,
      code: 'forbidden',
      body: { error: 'forbidden' },
    })
  }

  const invalidBodyShopIds: unknown[] = [
    '',
    '   ',
    '.',
    '..',
    '...',
    'other/shop',
    'other shop',
    'other%sho',
    'other?shop',
    'other\u0000shop',
    'café',
    'x'.repeat(201),
    42,
    null,
    true,
    ['other-shop'],
    { id: 'other-shop' },
  ]
  for (const shopId of invalidBodyShopIds) {
    const error = expectInvalidRequest(() =>
      parseOrderConfirmationRequest({ shopId, lines: [validLine()] }, { shopId: 'workshop-a' }),
    )
    assert.ok(
      error.responseBody.issues.some((issue) => issue.path === 'shopId'),
      `expected shopId issue for ${JSON.stringify(shopId)}`,
    )
  }

  // Matching scope still runs the schema and reports 400 rather than 403.
  expectInvalidRequest(() =>
    parseOrderConfirmationRequest({ shopId: 'workshop-a', lines: 'bad' }, { shopId: 'workshop-a' }),
  )

  const accepted = parseOrderConfirmationRequest(
    { shopId: 'workshop-a', lines: [validLine()] },
    { shopId: 'workshop-a' },
  )
  const line: OrderLineInput = accepted.lines[0]
  assert.equal(line.submissionId, UUID_A)
})
