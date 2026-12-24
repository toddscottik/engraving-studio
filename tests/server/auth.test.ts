import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  authenticateMerchant,
  hashMerchantToken,
  loadMerchantAuth,
  merchantAuthEnvironmentVariable,
  parseMerchantAuth,
  type MerchantAuth,
} from '../../server/auth.ts'
import { sha256Hex } from './helpers.ts'

function expectAuthError(raw: string, expected: RegExp, notEchoed?: string): void {
  assert.throws(
    () => parseMerchantAuth(raw),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, expected)
      if (notEchoed) assert.equal(error.message.includes(notEchoed), false)
      return true
    },
  )
}

test('merchant auth configuration is empty when absent or blank and never uses other env values', () => {
  assert.equal(merchantAuthEnvironmentVariable, 'MERCHANT_AUTH_JSON')
  assert.equal(parseMerchantAuth(undefined).size, 0)
  assert.equal(parseMerchantAuth('').size, 0)
  assert.equal(parseMerchantAuth('   \n\t').size, 0)
  assert.equal(parseMerchantAuth('{}').size, 0)
  assert.equal(loadMerchantAuth({}).size, 0)
  assert.equal(loadMerchantAuth({ DATABASE_URL: 'postgres://user:pass@db.example:5432/app' }).size, 0)
})

test('parseMerchantAuth maps lowercase token hashes to trimmed principals and loads from env', () => {
  const tokenA = 'merchant-token-a'
  const tokenB = 'merchant-token-b'
  const tokenC = 'merchant-token-c'
  const raw = JSON.stringify({
    [hashMerchantToken(tokenA)]: { shopId: '  workshop-a  ', actor: '  mia  ' },
    [hashMerchantToken(tokenB)]: { shopId: 'workshop-b', actor: 'ben' },
    [hashMerchantToken(tokenC)]: { shopId: 'workshop-a', actor: 'mia' },
  })
  const auth = parseMerchantAuth(raw)
  assert.equal(auth.size, 3)
  assert.deepEqual(auth.get(hashMerchantToken(tokenA)), { shopId: 'workshop-a', actor: 'mia' })
  assert.deepEqual(auth.get(hashMerchantToken(tokenB)), { shopId: 'workshop-b', actor: 'ben' })
  assert.deepEqual(auth.get(hashMerchantToken(tokenC)), { shopId: 'workshop-a', actor: 'mia' })
  assert.deepEqual(loadMerchantAuth({ MERCHANT_AUTH_JSON: raw }), auth)
  assert.equal(hashMerchantToken(tokenA), sha256Hex(tokenA))
  assert.equal(hashMerchantToken('abc'), sha256Hex('abc'))

  const longLabel = 'x'.repeat(200)
  const boundary = parseMerchantAuth(
    JSON.stringify({ [hashMerchantToken('long-token')]: { shopId: longLabel, actor: ` ${longLabel} ` } }),
  )
  assert.deepEqual(boundary.get(hashMerchantToken('long-token')), {
    shopId: longLabel,
    actor: longLabel,
  })
})

test('parseMerchantAuth rejects malformed configuration without echoing hashes or token values', () => {
  const validHash = 'a'.repeat(64)
  const secret = 'super-secret-token-value'
  expectAuthError(`{"${validHash}":`, /must be valid JSON/, secret)
  expectAuthError(`${secret}`, /must be valid JSON/, secret)

  for (const raw of ['[]', 'null', '"text"', '42', 'true']) {
    expectAuthError(raw, /must be a JSON object/)
  }

  for (const key of [
    'A'.repeat(64),
    'a'.repeat(63),
    'a'.repeat(65),
    'g'.repeat(64),
    ` ${'a'.repeat(63)}`,
    '',
  ]) {
    expectAuthError(
      JSON.stringify({ [key]: { shopId: 'workshop-a', actor: 'mia' } }),
      /keys must be lowercase SHA-256 token hashes/,
      key || undefined,
    )
  }

  for (const value of [null, [], 'principal', 7]) {
    expectAuthError(JSON.stringify({ [validHash]: value }), /values must be objects with shopId and actor/)
  }
  for (const value of [
    { shopId: 'workshop-a' },
    { actor: 'mia' },
    { shopId: 'workshop-a', actor: 'mia', extra: 'value' },
  ]) {
    expectAuthError(JSON.stringify({ [validHash]: value }), /values must contain exactly shopId and actor/)
  }
  for (const value of [
    { shopId: '', actor: 'mia' },
    { shopId: '   ', actor: 'mia' },
    { shopId: 'x'.repeat(201), actor: 'mia' },
    { shopId: 'workshop\u0001', actor: 'mia' },
    { shopId: 7, actor: 'mia' },
    { shopId: 'workshop-a', actor: '' },
    { shopId: 'workshop-a', actor: '  ' },
    { shopId: 'workshop-a', actor: 'm\u007fia' },
    { shopId: 'workshop-a', actor: 'x'.repeat(201) },
    { shopId: 'workshop-a', actor: ['mia'] },
  ]) {
    expectAuthError(
      JSON.stringify({ [validHash]: value }),
      /shopId and actor must be non-empty strings up to 200 characters/,
      validHash,
    )
  }
})

test('authenticateMerchant accepts one bearer token and rejects missing, malformed, repeated and unknown headers', () => {
  const token = 'merchant-secret-token'
  const unicodeToken = 'tökén-✓'
  const auth: MerchantAuth = new Map([
    [hashMerchantToken(token), { shopId: 'workshop-a', actor: 'mia' }],
    [sha256Hex(Buffer.from(unicodeToken, 'utf8')), { shopId: 'workshop-b', actor: 'ben' }],
  ])
  const principal = { shopId: 'workshop-a', actor: 'mia' }
  assert.deepEqual(authenticateMerchant(auth, `Bearer ${token}`), principal)
  assert.deepEqual(authenticateMerchant(auth, `bearer ${token}`), principal)
  assert.deepEqual(authenticateMerchant(auth, `BEARER ${token}`), principal)
  assert.deepEqual(authenticateMerchant(auth, `  Bearer   ${token}  `), principal)
  assert.deepEqual(authenticateMerchant(auth, `Bearer\t${token}`), principal)
  assert.deepEqual(authenticateMerchant(auth, `Bearer ${unicodeToken}`), {
    shopId: 'workshop-b',
    actor: 'ben',
  })

  for (const header of [
    undefined,
    '',
    '   ',
    'Bearer',
    'Bearer   ',
    `Basic ${token}`,
    `Token ${token}`,
    `Bearer ${token} extra`,
    `Bearer ${token}, Bearer ${token}`,
    `Bearer ${token}${token}`,
    `Bearer ${token}\nBearer ${token}`,
    `Bearer ${token}\r\nX-Injected: 1`,
    ['Bearer ' + token, 'Bearer ' + token],
    [`Bearer ${token}`],
    [],
  ]) {
    assert.equal(authenticateMerchant(auth, header), undefined, JSON.stringify(header))
  }
  assert.equal(authenticateMerchant(auth, 'Bearer unknown-token'), undefined)
  assert.equal(authenticateMerchant(new Map(), `Bearer ${token}`), undefined)
})
