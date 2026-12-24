import { createHash } from 'node:crypto'
import { isUrlSafeIdentifier, isWellFormedPersistedText } from './identifiers.ts'
import { authoredError } from './logging.ts'

export type MerchantPrincipal = {
  shopId: string
  actor: string
}

// Maps lowercase SHA-256 hex digests of bearer tokens to a shop and actor.
// Tokens themselves are never stored or logged by the service.
export type MerchantAuth = ReadonlyMap<string, MerchantPrincipal>

export const merchantAuthEnvironmentVariable = 'MERCHANT_AUTH_JSON'
const tokenHashPattern = /^[0-9a-f]{64}$/
const maximumLabelLength = 200

function hasControlCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function trimmedLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > maximumLabelLength) return undefined
  return trimmed
}

function validActor(trimmed: string): boolean {
  return !hasControlCharacters(trimmed) && isWellFormedPersistedText(trimmed)
}

// Parses the server-only MERCHANT_AUTH_JSON value. Missing or blank configuration
// yields no principals, so every merchant request is unauthorized rather than
// falling back to a default or anonymous shop. Error messages never include the
// configured hashes or token values.
export function parseMerchantAuth(raw: string | undefined): MerchantAuth {
  if (raw === undefined || !raw.trim()) return new Map()
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw authoredError(`${merchantAuthEnvironmentVariable} must be valid JSON.`)
  }
  if (!isRecord(parsed)) {
    throw authoredError(`${merchantAuthEnvironmentVariable} must be a JSON object.`)
  }

  const auth = new Map<string, MerchantPrincipal>()
  for (const [digest, value] of Object.entries(parsed)) {
    if (!tokenHashPattern.test(digest)) {
      throw authoredError(`${merchantAuthEnvironmentVariable} keys must be lowercase SHA-256 token hashes.`)
    }
    if (!isRecord(value)) {
      throw authoredError(`${merchantAuthEnvironmentVariable} values must be objects with shopId and actor.`)
    }
    const keys = Object.keys(value)
    if (keys.length !== 2 || !keys.includes('shopId') || !keys.includes('actor')) {
      throw authoredError(`${merchantAuthEnvironmentVariable} values must contain exactly shopId and actor.`)
    }
    const shopId = trimmedLabel(value.shopId)
    const actor = trimmedLabel(value.actor)
    if (!shopId || !actor || !validActor(actor)) {
      throw authoredError(
        `${merchantAuthEnvironmentVariable} shopId and actor must be non-empty strings up to ${maximumLabelLength} characters.`,
      )
    }
    if (!isUrlSafeIdentifier(shopId)) {
      throw authoredError(
        `${merchantAuthEnvironmentVariable} shopId and actor must be non-empty strings up to ${maximumLabelLength} characters; shopId must be a URL-safe identifier: 1-200 ASCII letters, digits, dot, underscore, tilde or hyphen, and not dot-only.`,
      )
    }
    auth.set(digest, { shopId, actor })
  }
  return auth
}

export function loadMerchantAuth(env: NodeJS.ProcessEnv = process.env): MerchantAuth {
  return parseMerchantAuth(env[merchantAuthEnvironmentVariable])
}

export function hashMerchantToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

export function authenticateMerchant(
  auth: MerchantAuth,
  authorizationHeader: string | string[] | undefined,
): MerchantPrincipal | undefined {
  if (typeof authorizationHeader !== 'string') return undefined
  const match = /^Bearer[ \t]+([^\s]+)$/i.exec(authorizationHeader.trim())
  if (!match) return undefined
  return auth.get(hashMerchantToken(match[1]))
}
