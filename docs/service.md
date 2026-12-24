# Versioned preset storage service

Status: **T1–T4 are implemented and fix round 2 (R1-01..R1-07 and R2-01..R2-03) is verified** with content-addressed bytes separated from per-reference media type, sealed `manifest`/`media_types` maps, raw origin/absolute request-target path preservation and aligned documentation. Current R2 fixed-snapshot evidence: the 79-test server suite passes 79/79 on PostgreSQL 17.12 (47 pass and 32 clean integration skips without `TEST_DATABASE_URL`); full `pnpm check` passes offline with 193 Node tests (161 pass, 32 clean integration skips, 0 failed) and Playwright 104 passed, and passes with explicit `TEST_DATABASE_URL` at 193/193 Node tests and Playwright 104 passed (format/lint/typecheck/build passed in both runs). Fresh `pnpm db:migrate` applies `001_publication.sql` once and a second run reports schema up to date with `schema_migrations` count 1. **T5 status:** implementation, migration and full-check evidence are verified here; independent re-review status is tracked in GitHub issue #4 and is not claimed as PASS before the reviewer returns. Personal editing continues to work offline without the service, a database, an account or machine settings; the browser editor never imports a service module or reads a database variable.

## Requirements and local setup

- Node.js 24 and pnpm 11.25 (matching CI and `package.json`).
- PostgreSQL 17 for the service. The browser editor does not need PostgreSQL.
- No credentials are built into the repository, configuration defaults or tests. Supply your own local PostgreSQL role and database, and keep the URL in the service process environment (never a `VITE_*` variable, because Vite exposes those to the browser).

```sh
pnpm install --frozen-lockfile

# Example only: use your own local PostgreSQL URL and credentials.
export DATABASE_URL='postgres://YOUR_USER:YOUR_PASSWORD@127.0.0.1:5432/YOUR_DATABASE'

# Example only: map the SHA-256 hex digest of YOUR_TOKEN to a shop and actor.
export MERCHANT_AUTH_JSON='{"<64 lowercase hex characters>":{"shopId":"workshop-a","actor":"mia"}}'

pnpm db:migrate
pnpm service
```

PowerShell equivalent for the environment variables:

```powershell
$env:DATABASE_URL = 'postgres://YOUR_USER:YOUR_PASSWORD@127.0.0.1:5432/YOUR_DATABASE'
$env:MERCHANT_AUTH_JSON = '{"<64 lowercase hex characters>":{"shopId":"workshop-a","actor":"mia"}}'
pnpm db:migrate
pnpm service
```

The token is sent as `Authorization: Bearer YOUR_TOKEN`. To compute its SHA-256 digest locally, use any SHA-256 tool, for example:

```sh
printf '%s' 'YOUR_TOKEN' | sha256sum
```

The service reads `process.env` directly; it does not load `.env` files. `pnpm dev` remains the personal editor and does not import any service module or require `DATABASE_URL` or `MERCHANT_AUTH_JSON`.

### Configuration (`server/config.ts`, `server/auth.ts`)

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes for `pnpm db:migrate` and `pnpm service` | none | PostgreSQL connection URL (`postgres://` or `postgresql://` with a host). Never logged. No default credentials. |
| `HOST` | No | `127.0.0.1` | HTTP listen address for the service. |
| `PORT` | No | `3001` | HTTP listen port (`0`–`65535`; `0` asks the OS for an ephemeral port). |
| `MERCHANT_AUTH_JSON` | No for health/readiness; required for merchant routes to authorize anyone | none (empty map) | Server-only JSON object whose keys are lowercase SHA-256 hex digests of bearer tokens and whose values are exactly `{ "shopId": "...", "actor": "..." }`. |

`loadConfig(env = process.env)` validates `DATABASE_URL`, `HOST` and `PORT`, returns exactly `{ databaseUrl, host, port }` and throws a message without the credential contents when a value is invalid. `loadMerchantAuth(env = process.env)` reads `MERCHANT_AUTH_JSON` separately:

- Missing or blank `MERCHANT_AUTH_JSON` means no merchants are configured. Merchant routes then return `401`; there is no default token, anonymous fallback, shared token or implicit shop.
- Malformed JSON, non-object values, keys that are not 64 lowercase hex characters, extra/missing value fields, or blank `shopId`/`actor` values fail startup with a message that does not echo hashes or token values. `shopId` and `actor` are trimmed, must be 1–200 characters and contain no control characters.
- Several tokens may map to the same shop or actor. Tokens are hashed in memory for lookup and are never logged or returned.

`authenticateMerchant(auth, authorizationHeader)` accepts a single `Authorization: Bearer <token>` header (scheme case-insensitive, one non-whitespace token) and returns `{ shopId, actor }` or `undefined`. Missing, malformed, repeated-header and unknown tokens are all `401`.

## Commands and HTTP endpoints

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Personal browser editor; no service or database required. |
| `pnpm db:migrate` | Applies pending SQL migrations using `DATABASE_URL` and exits. Repeated runs are safe and print either the applied migrations or `Database schema is up to date.` |
| `pnpm service` | Starts the HTTP service on `HOST:PORT`. Requires `DATABASE_URL` for readiness; merchant routes require `MERCHANT_AUTH_JSON`. Stop with Ctrl+C (`SIGINT`) or `SIGTERM` for graceful shutdown. |
| `pnpm test` | Runs editor unit tests and `tests/server/*.test.ts`. Server integration tests skip themselves when `TEST_DATABASE_URL` is unset, so `pnpm test` works without PostgreSQL. |
| `pnpm test:server` | Runs only `tests/server/*.test.ts`, with the same `TEST_DATABASE_URL` gating. |
| `pnpm typecheck` | Checks the editor, tests and `server/**/*.ts` through `tsconfig.server.json`. |

| Endpoint | Behavior |
| --- | --- |
| `GET /healthz` | Process liveness only, no database call: `200 {"status":"ok"}`. |
| `GET /readyz` | Runs `SELECT 1` against the pool: `200 {"status":"ready","database":"ok"}` or `503 {"status":"not_ready","database":"unavailable"}`. Failure details are logged server-side and not returned. |
| `POST /shops/:shopId/variants/:variantId/reviews` | Merchant-authenticated review recording; see T2 contract below. |
| `POST /shops/:shopId/variants/:variantId/publications` | Merchant-authenticated immutable publication from an existing recorded review; see T3 contract below. |
| `GET /shops/:shopId/variants/:variantId/revisions/:revisionId` | Merchant-authenticated pinned revision snapshot with exact content, manifest and asset bytes; see T3 contract below. |
| `POST /shops/:shopId/variants/:variantId/shopper-sessions` | Anonymous shopper session creation pinned to the current published revision; see T4 contract below. |
| `GET /shops/:shopId/variants/:variantId/shopper-sessions/:sessionId` | Anonymous pinned shopper session snapshot with exact assets; see T4 contract below. |
| Other paths | `404 {"error":"not_found"}`. Non-`GET` on the health endpoints returns `405` with `Allow: GET`. Wrong methods on review/publication paths return `405` with `Allow: POST`; wrong methods on revision or shopper-session read paths return `405` with `Allow: GET`; wrong methods on shopper-session creation return `405` with `Allow: POST`. All responses are JSON with `Cache-Control: no-store`. |

Shutdown clears the listening socket, closes idle keep-alive connections, waits for in-flight requests to finish, and ends the PostgreSQL pool. A second signal exits immediately.

## Review route contract (T2)

`POST /shops/:shopId/variants/:variantId/reviews` records a server-owned review of one merchant variant and its exact assets. It never writes `published_revisions`, `revision_assets`, `published_variants` or `shopper_sessions`.

### Scope and authorization

1. The route exists only for `POST`; other methods return `405 {"error":"method_not_allowed"}` with `Allow: POST`.
2. Authenticate the `Authorization: Bearer <token>` header against `MERCHANT_AUTH_JSON`. Missing, malformed, repeated or unknown tokens return `401 {"error":"unauthorized"}` with `WWW-Authenticate: Bearer`.
3. If the token's `shopId` differs from URL `:shopId`, return `403 {"error":"forbidden"}`.
4. Path segments are URL-decoded; empty or malformed segments return `400 {"error":"bad_request"}`.
5. The body may optionally include top-level `"shopId"` and `"variantId"`; if present they must exactly equal the path values, otherwise `403 {"error":"forbidden"}`. If `variant.preset.variant.id` is non-empty it must also exactly equal the path `:variantId`, otherwise `403 {"error":"forbidden"}`. An empty preset variant id is rejected by eligibility as `variant-identity` (`422`). The URL path is the canonical database scope; token scope and body claims never override it.
6. The request body must have `Content-Type: application/json` (a `; charset=...` parameter is allowed); a missing or other media type returns `415 {"error":"unsupported_media_type"}`. The JSON body limit is **16 MiB** (`16 * 1024 * 1024 = 16777216` bytes, exported as `maxRequestBodyBytes`); an oversized declared or streamed body returns `413 {"error":"payload_too_large"}`. Malformed JSON returns `400 {"error":"invalid_json"}`.

### Request body

The body is a strict JSON object; unknown properties are rejected with `400 invalid_request`.

```json
{
  "shopId": "workshop-a",
  "variantId": "ring-56t",
  "variant": {
    "kind": "merchant-variant",
    "version": 1,
    "units": "mm",
    "preset": { "...": "MerchantDraft as saved by the editor" },
    "finishId": "satin",
    "review": {
      "status": "reviewed",
      "by": "Mia",
      "at": "2026-12-22T09:30:00.000Z",
      "fingerprint": "0123456789abcdef"
    }
  },
  "assets": [
    { "name": "fonts/Inter.ttf", "mediaType": "font/ttf", "contentBase64": "AAECAw==" }
  ],
  "note": "Checked against the reference photo"
}
```

- `shopId`, `variantId`: optional scope checks as above. Shop and variant identifiers must use the shared URL-safe contract: 1–200 ASCII characters from `A-Z a-z 0-9 . _ ~ -`, not dot-only (`.`/`..`/`...` and similar), with no whitespace, slash, percent/query characters, control characters or ill-formed Unicode. Invalid identifiers in the body return `400 invalid_request`; invalid identifiers in URL path segments return `400 bad_request`. Valid mismatches still return `403 forbidden`.
- `variant`: required merchant variant. It is parsed and validated with the editor's `parseMerchantVariant` (the same strict `merchantVariantSchema`, current version/units, reserved provenance keys and `validateDesignGeometry` check), so structural or stored-geometry errors return `400 {"error":"invalid_variant","message":"..."}`. Dimensions stay in millimetres and provenance stays inside `preset`. All persisted strings and object keys are checked before SQL: NUL characters and ill-formed UTF-16 (unpaired surrogates) in variant content return `400 invalid_variant`; valid non-BMP surrogate pairs remain accepted. A non-empty `variant.preset.variant.id` must satisfy the shared URL-safe identifier contract (invalid value -> `400 invalid_variant`; empty value remains an eligibility `variant-identity` blocker).
- `review`: the variant must already carry a deliberate local review from the editor: `review.status === "reviewed"` and `review.fingerprint` must equal the editor's fingerprint for the exact `{ preset, finishId }` content. The server checks this by running the editor's `publicationEligibility(variant, { fonts })`; an unreviewed copy fails with blocker `review-required` and a stale review fails with `review-stale` (`422 publication_ineligible`). Client `review.by` and `review.at` are never trusted or stored as authority: the recorded `reviewer` is the authenticated token `actor` and `reviewed_at` is generated by PostgreSQL. The request itself is the authenticated merchant's act of recording this review.
- `assets`: optional array, defaults to `[]`, at most 200 caller entries. Each entry is a strict object with `name` (1–256 characters, trimmed, well-formed Unicode, no control or NUL characters), `mediaType` (1–200 characters, trimmed, well-formed Unicode, no control or NUL characters) and `contentBase64` (canonical standard base64; empty string means zero bytes; validated with a stack-safe length/padding/character and round-trip check that handles multi-megabyte assets). Asset names must be unique within the request; two entries with the same bytes/digest under different names may use different `mediaType` values because media type is per-reference metadata, not part of byte storage identity. The server computes every SHA-256 digest from decoded bytes; client claims about hashes or validity are not accepted.
- `note`: optional string, trimmed, maximum 1000 characters, well-formed Unicode without NUL; invalid values return `400 invalid_request`. Blank notes are omitted. Returned/stored only when non-empty.

### Server-resolved bundled font assets

The server resolves every bundled family required by the variant and adds its exact WOFF bytes to the review/publication asset manifest, even when the client omits them. Required families are selected deterministically as the union of:

- every bundled `FontName` used by a text layer in `fixedArt`, `startingLayers` or `layerOrder` (custom-font captions use their embedded outlines and add no bundled family unless offered); and
- every bundled `FontName` listed in any `startingLayers[].caption.fonts` offered list.

For each selected family both `latin` and `cyrillic` subset files are added from the server's `@fontsource` bundle (the same bytes the editor uses), with media type `font/woff` and deterministic asset names `fonts/bundled/<family-slug>/latin.woff` and `fonts/bundled/<family-slug>/cyrillic.woff`. Family slugs are `inter`, `roboto-slab`, `oswald`, `caveat`, `playfair-display`, `russo-one`, `pacifico` and `roboto-mono`. These assets are appended after caller assets in sorted asset-name order; the manifest is sorted by asset name.

The `fonts/bundled/` prefix is reserved. A caller-supplied entry under that prefix is accepted only when it exactly matches a required server-resolved font (`name`, exact bytes and `mediaType`) and is then deduplicated into the single server-resolved entry; reserved names that are not selected for the variant, or conflicting bytes/mediaType, return `400 invalid_request`. A regular caller attachment may still carry the same bytes as a server font under a different non-reserved name and its own media type (for example `application/octet-stream`): storage is content-addressed by digest only, so the later authoritative `font/woff` reference is never blocked by an earlier generic attachment. Eligibility measures with the server bundle (or an injected test `fontBundle`), and the exact bundle bytes, names and per-reference media types are sealed into `variant_reviews.manifest`/`media_types`, `published_revisions.manifest`/`media_types`, their asset rows and retrieval responses. A later active font-file change therefore cannot alter an earlier revision's stored faces; A/B revisions keep their own pinned font bytes and reference media types, which can be parsed directly from GET/session asset bytes to reproduce caption outlines after restarts or bundle changes.

### Content-addressed bytes and per-reference metadata model

- `assets` stores exact immutable bytes once per `(shop_id, sha256)` with `bytes`, `byte_length` and `created_at`; it has no `media_type` column. The same digest can be referenced by many reviews/revisions with different asset names and/or media types.
- Immutable parent rows carry two sealed maps: `manifest` (`asset name -> lowercase SHA-256 digest`, the value used for `assets_sha256`) and `media_types` (`asset name -> non-blank media type`). `validate_reference_maps` requires both maps to be JSON objects with identical names, valid digest values and non-blank string media types.
- `review_assets` and `revision_assets` each carry `(asset_name, asset_sha256, media_type)` and reference the shared `assets` bytes by `(shop_id, asset_sha256)`. Membership triggers require the exact name/digest/media-type tuple from the parent maps; deferred completeness triggers require every parent entry at commit and reject late same-scope INSERTs. Publication requires exact equality of both parent maps and all review reference rows before inserting the revision with its own `revision_assets` media types.
- `409 asset_conflict` is now only a defensive integrity check when an existing row for the same `(shop_id, sha256)` has different bytes or byte length than the digest payload (for example storage corruption); different media types or names for the same bytes never conflict. Each review/revision/session returns its own exact `mediaType` alongside the shared bytes.

### Server-side eligibility and error responses

Eligibility is computed only on the server with the editor's shared `publicationEligibility` rules. Bundled fonts are loaded from the same `@fontsource` WOFF files used by the editor (`server/fonts.ts`), and custom-font captions use their embedded glyph outlines. Machine-field results remain advisory and do not block review.

| Status | JSON body | When |
| --- | --- | --- |
| `400` | `{"error":"invalid_json"}` | Body is not valid JSON. |
| `400` | `{"error":"invalid_request","issues":[{"path":"assets.0.contentBase64","message":"..."}]}` | Request schema/asset shape/base64/duplicate-name/mediaType conflict/note/identifier/Unicode errors, reserved bundled-font conflicts, or overlong notes; at most 50 issues. |
| `400` | `{"error":"invalid_variant","message":"..."}` | Variant failed strict parsing, version, reserved provenance, stored geometry or URL-safe identity validation; NUL or ill-formed UTF-16 in persisted variant strings/keys maps here. |
| `401` | `{"error":"unauthorized"}` | Missing, malformed or unknown bearer token. Includes `WWW-Authenticate: Bearer`. |
| `403` | `{"error":"forbidden"}` | Valid token for another shop, or path/body shop/variant scope mismatch. |
| `405` | `{"error":"method_not_allowed"}` | Review path used with a method other than `POST`. Includes `Allow: POST`. |
| `409` | `{"error":"asset_conflict"}` | Defensive integrity conflict: a stored digest row has different bytes/length than its SHA-256 payload. Per-reference media types do not conflict. |
| `413` | `{"error":"payload_too_large"}` | Body exceeds 16 MiB. |
| `415` | `{"error":"unsupported_media_type"}` | Missing or non-`application/json` content type. |
| `422` | `{"error":"publication_ineligible","blockers":[...],"advisories":[...]}` | `publicationEligibility` reported any blocker, including `review-required`, `review-stale`, uncalibrated/empty area, example artwork outside the area, missing identity, invalid finish or incomplete provenance. Issues use the editor's `{ code, message, layerId? }` shape. |
| `503` | `{"error":"service_unavailable"}` | The request was valid but the service instance has no database pool (not the normal `pnpm service` path). |
| `500` | `{"error":"internal_error"}` | Unexpected server/database failure, logged without request credentials. |

Validation, authorization and scope failures occur before any database write. Any failure during recording rolls back the whole transaction, leaving no shop, variant, asset, review or manifest rows from that request.

### Review digests and persistence

The canonical JSON algorithm matches `src/merchant/variant.ts` and `tests/server/helpers.ts`: arrays keep order (undefined entries become `null`), objects emit keys sorted by JavaScript's default `Object.keys(...).sort()` with undefined properties omitted, keys/strings use `JSON.stringify`, and no extra whitespace is emitted. Digests are lowercase hex SHA-256 of the UTF-8 canonical JSON.

- **Content**: the normalized parsed variant with `review` removed, i.e. exactly `variantContent(variant)` = `{ kind, version, units, preset, finishId }`. `content_sha256 = sha256Hex(canonicalJson(content))`. Because `parseMerchantVariant` applies the editor's defaults, equivalent normalized inputs have identical digests regardless of client review metadata.
- **Asset manifest**: `{ [asset.name]: serverComputedSha256OfExactBytes }` for every caller asset plus every server-resolved required bundled font asset (both subsets of each used/offered family), sorted by name in canonical JSON. It is the empty object only when there are no caller assets and no required bundled fonts. `assets_sha256 = sha256Hex(canonicalJson(manifest))`. Per-reference media types are stored alongside it in the sealed `media_types` map (same names; values are media types) and returned in each response asset entry.

The response (`201 Created`) is:

```json
{
  "reviewId": "uuid",
  "shopId": "workshop-a",
  "variantId": "ring-56t",
  "reviewer": "mia",
  "reviewedAt": "2026-12-24T12:00:00.000Z",
  "note": "Checked against the reference photo",
  "contentSha256": "64 lowercase hex characters",
  "assetsSha256": "64 lowercase hex characters",
  "assets": [
    { "name": "fonts/Inter.ttf", "sha256": "64 lowercase hex characters", "byteLength": 4, "mediaType": "font/ttf" },
    { "name": "fonts/bundled/inter/latin.woff", "sha256": "64 lowercase hex characters", "byteLength": 31260, "mediaType": "font/woff" }
  ],
  "manifest": {
    "fonts/Inter.ttf": "64 lowercase hex characters",
    "fonts/bundled/inter/latin.woff": "64 lowercase hex characters"
  }
}
```

The examples above are shortened to one caller asset and one generated bundled font entry; an actual response also includes every other caller asset and both `latin` and `cyrillic` entries for every used/offered family. `note` is omitted when absent or blank. `assets` preserves caller request order and appends the deterministic server-resolved bundled font assets sorted by asset name; `manifest` contains all entries sorted by asset name. `variant_reviews.manifest` and `variant_reviews.media_types` are written in the same transaction as the review and its asset rows.

Inside one PostgreSQL transaction `recordVariantReview`:

1. Ensures `shops (id)` and `variants (shop_id, id)` rows exist with `ON CONFLICT DO NOTHING`.
2. Inserts each asset-byte digest with `ON CONFLICT (shop_id, sha256) DO NOTHING`; when a row already exists, it verifies exact bytes and byte length only (mismatch is the defensive `409 asset_conflict`; media type belongs to the review reference row and does not conflict). Repeating the same asset bytes is idempotent and append-only asset bytes are never updated or deleted.
3. Inserts one `variant_reviews` row with `reviewer = token actor`, server timestamp, canonical digests, sealed `manifest` and `media_types` JSON objects and optional note.
4. Inserts one `review_assets` row per submitted/server-resolved asset name with its digest and media type, scoped to the same shop and variant by foreign keys and checked against both parent maps.

Each successful review request appends a new immutable `variant_reviews` row (with its own `reviewId`, manifest/media_types and `review_assets`), sharing existing immutable asset-byte rows even when a later reference uses the same bytes with a different media type. Asset rows are acquired and verified in deterministic SHA-256 order (deduplicating repeated digests) to avoid unique-index deadlocks when concurrent requests submit the same assets in opposite order; response/manifest order is unchanged. T3 publication consumes one of these recorded reviews and cannot create or modify reviews; the database trigger `published_revisions_match_review` additionally enforces that a published revision's shop, variant, both digests and both sealed reference maps exactly match its review row.

## Publication and revision retrieval contract (T3)

T3 publishes an immutable revision from an existing server-recorded review and retrieves any pinned revision by its own id. It never modifies assets, reviews or revisions and never writes `shopper_sessions`.

### `POST /shops/:shopId/variants/:variantId/publications`

The route reuses all T2 method, repeated-Authorization, scope, JSON media-type, body-size, malformed-JSON and strict-request rules:

- Only `POST` is allowed; other methods return `405 {"error":"method_not_allowed"}` with `Allow: POST`.
- A missing, malformed, repeated or unknown `Authorization` header returns `401 {"error":"unauthorized"}` with `WWW-Authenticate: Bearer`; a token for another shop or a path/body scope mismatch returns `403 {"error":"forbidden"}` before body/eligibility/database work.
- Empty or malformed path segments return `400 {"error":"bad_request"}`; unrelated paths remain `404 {"error":"not_found"}`.
- The body is strict JSON under **16 MiB**, requires `Content-Type: application/json` (charset allowed), and malformed JSON returns `400 {"error":"invalid_json"}`. Unknown properties, invalid asset fields/base64/duplicate names and note errors return `400 {"error":"invalid_request","issues":[...]}`.

The publication request has the same shape as a review request plus an optional `reviewId`:

```json
{
  "shopId": "workshop-a",
  "variantId": "ring-56t",
  "reviewId": "recorded-review-uuid",
  "variant": { "...": "reviewed MerchantVariant exactly as submitted for review" },
  "assets": [
    { "name": "fonts/Inter.ttf", "mediaType": "font/ttf", "contentBase64": "AAECAw==" }
  ],
  "note": "accepted for payload reuse and ignored"
}
```

- `shopId`, `variantId`: optional top-level scope assertions that must use the URL-safe identifier contract and exactly equal the path values; valid mismatches return `403`, invalid identifiers return `400 invalid_request`.
- `reviewId`: optional UUID of a server-recorded `variant_reviews` row. When present it must belong to the same shop and variant and match both digests and the sealed manifest; when omitted, the newest recorded review matching the same shop, variant, `content_sha256`, `assets_sha256` and manifest is used.
- `variant`: required reviewed `MerchantVariant`. The server runs the same strict `parseMerchantVariant`, Unicode/NUL scan, URL-safe identity check, stored-geometry validation, bundled-font eligibility and fingerprint checks as T2. An unreviewed copy returns `422 {"error":"publication_ineligible","blockers":[{"code":"review-required",...}],"advisories":[...]}`; a stale fingerprint returns the same shape with `review-stale`; other eligibility blockers are returned in the same shape. Invalid structure/geometry/identity/Unicode returns `400 {"error":"invalid_variant","message":"..."}`. Client `review.by`, `review.at`, shop and validity claims are never trusted.
- `assets`: exact versioned assets as in T2 (optional, defaults `[]`, max 200 caller entries, unique trimmed well-formed names, canonical stack-safe base64, server-computed SHA-256). The server resolves and appends the same required bundled font assets (both subsets per used/offered family) unless an exact reserved-prefix entry already supplies identical bytes; reserved conflicts return `400 invalid_request`. The computed `manifest` map, `media_types` map and each reference's media type must match the recorded review's sealed maps and `review_assets` rows exactly; a mismatch returns `409 review_mismatch`. Client-supplied hashes are not accepted.
- `note`: optional trimmed string up to 1000 characters, accepted for clients reusing the review payload and ignored for publication (review metadata lives on the existing `variant_reviews` row).

The content digest is again `sha256(canonicalJson({ kind, version, units, preset, finishId }))` over the parsed normalized variant without review metadata, and the asset digest is `sha256(canonicalJson({ [name]: serverComputedSha256 }))`. Publication never creates a review row: every accepted publication must match an existing recorded review for that scope and manifest.

| Status | JSON body | When |
| --- | --- | --- |
| `400` | `{"error":"invalid_json"}` / `{"error":"invalid_request","issues":[...]}` / `{"error":"invalid_variant","message":"..."}` | Same malformed body, schema/asset and strict variant/geometry failures as T2. |
| `401` | `{"error":"unauthorized"}` | Missing, malformed, repeated or unknown bearer token; includes `WWW-Authenticate: Bearer`. |
| `403` | `{"error":"forbidden"}` | Valid token for another shop or path/body shop/variant scope mismatch. |
| `405` | `{"error":"method_not_allowed"}` | Non-`POST` publication request; includes `Allow: POST`. |
| `409` | `{"error":"review_not_recorded"}` | No existing `variant_reviews` row matches the scope/digests (or the supplied `reviewId` is not in this shop/variant). |
| `409` | `{"error":"review_mismatch"}` | The chosen review row's hashes or its `review_assets` manifest differ from the submitted variant/assets (including a `reviewId` belonging to another content revision). |
| `409` | `{"error":"asset_conflict"}` | Defensive integrity conflict: a stored digest row has different bytes/length than its SHA-256 payload. Per-reference media types do not conflict. |
| `413` | `{"error":"payload_too_large"}` | Body exceeds 16 MiB. |
| `415` | `{"error":"unsupported_media_type"}` | Missing or non-`application/json` content type. |
| `422` | `{"error":"publication_ineligible","blockers":[...],"advisories":[...]}` | Server-side eligibility fails, including unreviewed or stale copies. |
| `503` | `{"error":"service_unavailable"}` | Request was valid but the service instance has no database pool. |
| `500` | `{"error":"internal_error"}` | Unexpected server/database failure, logged without credentials. |

A successful publication returns `201 Created` with the immutable revision summary (no asset bytes or duplicate content):

```json
{
  "revisionId": "uuid",
  "shopId": "workshop-a",
  "variantId": "ring-56t",
  "reviewId": "uuid",
  "publishedBy": "mia",
  "publishedAt": "2026-12-24T12:05:00.000Z",
  "contentSha256": "64 lowercase hex characters",
  "assetsSha256": "64 lowercase hex characters",
  "assets": [
    { "name": "fonts/Inter.ttf", "sha256": "64 lowercase hex characters", "byteLength": 4, "mediaType": "font/ttf" },
    { "name": "fonts/bundled/inter/latin.woff", "sha256": "64 lowercase hex characters", "byteLength": 31260, "mediaType": "font/woff" }
  ],
  "manifest": {
    "fonts/Inter.ttf": "64 lowercase hex characters",
    "fonts/bundled/inter/latin.woff": "64 lowercase hex characters"
  }
}
```

`publishedBy` is the authenticated token `actor`; `publishedAt` is generated by PostgreSQL. This example is shortened to one caller entry and one generated bundled font entry; actual output includes all caller assets followed by all generated bundled font entries sorted by asset name. `manifest` is sorted by asset name; each asset entry's `mediaType` is that revision's own per-reference metadata (also sealed in `published_revisions.media_types`).

#### Transaction, concurrency and immutability

`publishVariantRevision` performs all writes in one PostgreSQL transaction:

1. Select the existing review row for `(shop_id, variant_id)` (by optional `reviewId` or newest matching both digests, manifest and media_types) and load its `review_assets` reference rows. Missing review -> `409 review_not_recorded`; digest/map/reference-media-type mismatch -> `409 review_mismatch`. No review is inserted.
2. Acquire/verify every referenced immutable asset-byte digest in deterministic SHA-256 order with exact bytes/length (`ensureAssets`/`ensureAsset`, idempotent insert or exact verification); media type is per-reference metadata and never a storage conflict.
3. Insert one immutable `published_revisions` row with scope, `review_id`, JSON object `content`, both digests, sealed `manifest` and `media_types` JSON values, `published_by = actor` and server `published_at`. The database trigger also verifies the review hashes and both reference maps match.
4. Insert one immutable `revision_assets` row per manifest entry with that reference's `media_type`; each row must match a parent manifest/media_types name, digest and media-type entry.
5. Atomically upsert `published_variants (shop_id, variant_id, current_revision_id)` to the new revision.

Any error (including deferred manifest-completeness checks at commit) rolls the whole transaction back: no asset, revision, manifest or pointer row from that request remains. Existing assets/revisions/manifests are never updated or deleted (append-only triggers enforce this), and sealed manifests reject late or conflicting child INSERTs or incomplete commits. Publishing new content always creates a new UUID revision and moves the pointer; publishing the same reviewed content again also creates a new immutable revision and moves the pointer. Concurrent publications each insert their own revision; pointer upserts serialize so the last committed publication is current while every earlier revision remains readable. Repeatable after restarts because the pointer and snapshots live only in PostgreSQL.

### `GET /shops/:shopId/variants/:variantId/revisions/:revisionId`

Retrieval is merchant-authenticated and scoped:

- Only `GET` is allowed; other methods return `405 {"error":"method_not_allowed"}` with `Allow: GET`.
- Missing, malformed, repeated or unknown bearer tokens return `401 {"error":"unauthorized"}` with `WWW-Authenticate: Bearer`; a token for another shop or path scope mismatch returns `403 {"error":"forbidden"}`. Empty or malformed path segments return `400 {"error":"bad_request"}`; a non-UUID revision id returns `400 {"error":"bad_request"}`. Unrelated paths remain `404 {"error":"not_found"}`.
- A valid UUID not found in the requested shop/variant scope returns `404 {"error":"revision_not_found"}` (including a revision belonging to another variant or shop). Without a configured pool the route returns `503 {"error":"service_unavailable"}`. Unexpected failures return `500 {"error":"internal_error"}` without credentials.

`200 OK` returns the exact stored snapshot, resolved by `(revision id, shop id, variant id)` and that revision's own `revision_assets` joined to `assets`; it never consults `published_variants` or the current pointer:

```json
{
  "revisionId": "uuid",
  "shopId": "workshop-a",
  "variantId": "ring-56t",
  "reviewId": "uuid",
  "publishedBy": "mia",
  "publishedAt": "2026-12-24T12:05:00.000Z",
  "contentSha256": "64 lowercase hex characters",
  "assetsSha256": "64 lowercase hex characters",
  "content": { "kind": "merchant-variant", "version": 1, "units": "mm", "preset": { "...": "exact stored millimetre preset and provenance" }, "finishId": "satin" },
  "assets": [
    { "name": "fonts/Inter.ttf", "sha256": "64 lowercase hex characters", "byteLength": 4, "mediaType": "font/ttf", "contentBase64": "AAECAw==" },
    { "name": "fonts/bundled/inter/latin.woff", "sha256": "64 lowercase hex characters", "byteLength": 31260, "mediaType": "font/woff", "contentBase64": "d09GRgABAAAA" }
  ],
  "manifest": {
    "fonts/Inter.ttf": "64 lowercase hex characters",
    "fonts/bundled/inter/latin.woff": "64 lowercase hex characters"
  }
}
```

This example is shortened to one caller entry and one generated bundled font entry; actual output lists all references ordered by asset name. `contentBase64` bytes come from the shared immutable `assets` digest row, while each asset's `mediaType` comes from that revision's own `revision_assets.media_type` reference metadata. The response `manifest` is read from the immutable stored parent `published_revisions.manifest` (not recomputed from child rows), which database triggers guarantee exactly matches that revision's reference rows. Publishing B after A moves only the pointer: retrieving revision A returns A's content, hashes, A's own reference media types and A's own asset bytes (not B's/current), before and after service/database restarts.

## Scoped shopper sessions (T4)

Shopper sessions are anonymous: no `Authorization` header, merchant token, account or cookie is required. Both T4 routes ignore any `Authorization` header supplied by a shopper, never run merchant authentication, and never log request headers or credentials. They reuse the existing `shopper_sessions` table and migration 001, with no new migration.

### `POST /shops/:shopId/variants/:variantId/shopper-sessions`

Opens a new session pinned to the variant's current published revision and returns its snapshot (`201 Created`).

- Only `POST` is allowed; other methods return `405 {"error":"method_not_allowed"}` with `Allow: POST`. Empty or malformed path segments, or shop/variant segments that violate the shared URL-safe identifier contract, return `400 {"error":"bad_request"}`; unrelated paths remain `404 {"error":"not_found"}`.
- No request body is required. Empty or whitespace-only bodies are accepted regardless of content type. A non-empty body must use `Content-Type: application/json` (else `415 {"error":"unsupported_media_type"}`) and be valid JSON (else `400 {"error":"invalid_json"}`). It must be an empty JSON object `{}`; arrays, primitives and any object properties, including a client-supplied `revisionId`, return `400 {"error":"invalid_request","issues":[...]}`. Bodies over 16 MiB return `413 {"error":"payload_too_large"}`.
- The server opens the session in one statement:

  ```sql
  INSERT INTO shopper_sessions (shop_id, variant_id, revision_id)
  SELECT pv.shop_id, pv.variant_id, pv.current_revision_id
    FROM published_variants pv
   WHERE pv.shop_id = $1 AND pv.variant_id = $2
  RETURNING id, shop_id, variant_id, revision_id, created_at
  ```

  Reading the current pointer and inserting the pinned row happen atomically inside that statement, so there is no separate read-then-insert window. A concurrent publication moves the pointer independently; the statement pins either the old or new committed pointer value, never a client-supplied revision id. The composite foreign keys and immutable session-scope trigger enforce shop/variant/revision integrity.
- If the shop/variant has no published variant pointer, the statement inserts nothing and the route returns `404 {"error":"variant_not_published"}`. The response also includes `Cache-Control: no-store` and JSON content type. A valid request without a database pool returns `503 {"error":"service_unavailable"}`; unexpected database failures return `500 {"error":"internal_error"}` without request credentials.
- The service then reads the newly pinned session through the same scoped snapshot helper used by `GET` (never the current pointer again) and responds `201` with the `ShopperSessionSnapshot` documented below. This includes the new session id, scope, pinned revision id, exact content, hashes, ordered manifest and exact asset bytes, so callers do not need an immediate follow-up GET to retrieve the pinned snapshot.

### `GET /shops/:shopId/variants/:variantId/shopper-sessions/:sessionId`

Returns the pinned shopper session snapshot (`200 OK`) for the URL shop, variant and session id. It is anonymous and ignores any `Authorization` header.

- Only `GET` is allowed; other methods return `405 {"error":"method_not_allowed"}` with `Allow: GET`. Empty or malformed path segments, non-UUID session ids, or shop/variant segments that violate the shared URL-safe identifier contract return `400 {"error":"bad_request"}`. Unrelated paths remain `404 {"error":"not_found"}`.
- The session is resolved only by `(id = sessionId, shop_id = shopId, variant_id = variantId)`. An unknown session or a session pinned to a different shop/variant returns the same `404 {"error":"session_not_found"}` without revealing whether the id exists elsewhere and without changing any row. A valid request without a database pool returns `503 {"error":"service_unavailable"}`; unexpected failures return `500 {"error":"internal_error"}` without credentials.

### Shopper session snapshot (both T4 routes)

```json
{
  "sessionId": "uuid",
  "shopId": "workshop-a",
  "variantId": "ring-56t",
  "createdAt": "2026-12-24T12:15:00.000Z",
  "revisionId": "pinned-revision-uuid",
  "contentSha256": "64 lowercase hex characters",
  "assetsSha256": "64 lowercase hex characters",
  "content": { "kind": "merchant-variant", "version": 1, "units": "mm", "preset": { "...": "exact stored millimetre preset and provenance" }, "finishId": "satin" },
  "assets": [
    { "name": "fonts/Inter.ttf", "sha256": "64 lowercase hex characters", "byteLength": 4, "mediaType": "font/ttf", "contentBase64": "AAECAw==" },
    { "name": "fonts/bundled/inter/latin.woff", "sha256": "64 lowercase hex characters", "byteLength": 31260, "mediaType": "font/woff", "contentBase64": "d09GRgABAAAA" }
  ],
  "manifest": {
    "fonts/Inter.ttf": "64 lowercase hex characters",
    "fonts/bundled/inter/latin.woff": "64 lowercase hex characters"
  }
}
```

This example is also shortened to one caller entry and one generated bundled font entry. `assets` is ordered by asset name with exact stored bytes and each reference's own media type; `manifest` is the immutable stored parent revision manifest copied unchanged into the session snapshot. Merchant-only publication/review internals (`reviewId`, `publishedBy`, `publishedAt`, reviewer and note) are deliberately omitted. `readShopperSession` loads the session row and then calls `readPublishedRevision` with that row's own `revisionId`, never the current pointer. An existing session opened on revision A therefore keeps returning A's content and A's own reference media types/assets after later publications move the pointer to B and after service/database restarts.

| Status | JSON body | T4 when |
| --- | --- | --- |
| `400` | `{"error":"bad_request"}` or `{"error":"invalid_json"}` or `{"error":"invalid_request","issues":[...]}` | Empty/malformed path segment, non-UUID session id, malformed JSON create body, or non-empty create body fields such as `revisionId`. |
| `404` | `{"error":"variant_not_published"}` / `{"error":"session_not_found"}` | POST variant has no current published target; GET session is unknown or outside the URL shop/variant scope. |
| `405` | `{"error":"method_not_allowed"}` | Wrong method; includes `Allow: POST` or `Allow: GET` as appropriate. |
| `413` | `{"error":"payload_too_large"}` | Create request body exceeds 16 MiB. |
| `415` | `{"error":"unsupported_media_type"}` | Non-empty create body is not `application/json`. |
| `503` | `{"error":"service_unavailable"}` | Route is valid but the service has no database pool. |
| `500` | `{"error":"internal_error"}` | Unexpected database/server failure, logged without credentials or headers. |

## Service modules and test seams

All service modules are import-safe: importing them does not open a database pool, run migrations, load fonts or listen on a socket.

- `server/config.ts`: `loadConfig(env?) -> ServiceConfig { databaseUrl, host, port }`.
- `server/db.ts`: `createDatabase(databaseUrl, options?) -> Pool` (sets `application_name = 'engraving-studio-service'` and passes the explicit URL; accepts extra `pg` pool options), `checkDatabase(pool) -> Promise<void>`, `closeDatabase(pool) -> Promise<void>`, plus `Pool` and `PoolConfig` type exports.
- `server/auth.ts`: `MerchantPrincipal { shopId, actor }`, `MerchantAuth = ReadonlyMap<string, MerchantPrincipal>` keyed by token SHA-256, `parseMerchantAuth(raw?)`, `loadMerchantAuth(env?)`, `hashMerchantToken(token)`, `authenticateMerchant(auth, header)`, `merchantAuthEnvironmentVariable`.
- `server/fonts.ts`: `bundledFontAssetPrefix` (`fonts/bundled/`), `bundledFontSubsets`, `fontFamilySlugs`, `bundledFontAssetName(family, subset)`, `loadBundledFontBundle() -> Promise<BundledFontBundle { fonts, assets }>`, `loadBundledFonts() -> Promise<Fonts>`, `selectBundledFontAssets(bundle, families) -> BundledFontAsset[]`, plus `BundledFontAsset { name, family, subset, mediaType: 'font/woff', bytes, sha256, byteLength }` and `BundledFontBundle` types. The bundle retains exact WOFF bytes for both subsets of every family and is cached per process; `fontBundle` is the test seam for simulating an active font-bundle change.
- `server/identifiers.ts`: `maximumIdentifierLength`, `isWellFormedPersistedText(value)` (rejects NUL and unpaired UTF-16 surrogates), `isUrlSafeIdentifier(value)` (1–200 ASCII `A-Z a-z 0-9 . _ ~ -`, not dot-only), `findInvalidPersistedText(value)` (recursive persisted string/key scan returning a safe path).
- `server/logging.ts`: `authoredError(message)` (marks vetted service-authored messages), `errorLogSummary(error)` (authored message or stable error name/`code=...` only, never raw `error.message`), `errorLogSummaryWithCause(error)`.
- `server/publication.ts`: `maxRequestBodyBytes`, `reviewRequestSchema`, `publicationRequestSchema`, `PublicationRequestError { statusCode, code, responseBody }`, `canonicalJson`, `sha256Hex`, `contentDigest`, `assetsDigest`, `variantContent`, `variantContentDigest`, `requiredBundledFontFamilies(variant)`, `mediaTypesFromAssets(assets)`, `prepareVariantReview(body, { fonts?, fontBundle?, scope? }) -> Promise<PreparedVariantReview>` and `prepareVariantPublication(body, { fonts?, fontBundle?, scope? }) -> Promise<PreparedVariantPublication>` (pure validation/eligibility/font-binding/digest preparation; no database access), `recordVariantReview(pool, { shopId, variantId, actor, prepared }) -> Promise<RecordedReview>` (transactional review persistence with sealed manifest/media_types and per-reference media types), `ensureAsset(client, shopId, asset)` and deterministic `ensureAssets(client, shopId, assets)` (idempotent content-addressed byte insert/verification sorted by SHA-256; media type is not part of storage identity), plus related exported types. All are import-safe and expose the focused repository seams for T4.
- `server/revisions.ts`: `publishVariantRevision(pool, { shopId, variantId, actor, prepared }) -> Promise<PublishedRevisionSummary>` (single-transaction publication matching an existing review's hashes, sealed manifest/media_types and exact reference media types), `readPublishedRevision(pool, { shopId, variantId, revisionId }) -> Promise<PublishedRevisionSnapshot | undefined>` (pinned revision by its own id and scope, reading its stored parent manifest and per-reference media types + exact bytes), `readCurrentRevisionPointer(pool, { shopId, variantId }) -> Promise<CurrentRevisionPointer | undefined>`, `readCurrentRevision(pool, scope) -> Promise<PublishedRevisionSnapshot | undefined>`, plus `RevisionScope`, `RevisionAssetMetadata`, `RevisionAsset`, `PublishedRevisionSummary`, `PublishedRevisionSnapshot` and related types. All are import-safe and expose the focused repository seams for T4.
- `server/sessions.ts`: `openShopperSession(pool, { shopId, variantId }) -> Promise<ShopperSession>` (single-statement `INSERT ... SELECT` from `published_variants`, throwing `ShopperSessionError { statusCode: 404, code: 'variant_not_published', responseBody }` when no current pointer exists), `readShopperSession(pool, { shopId, variantId, sessionId }) -> Promise<ShopperSessionSnapshot | undefined>` (scope-limited session row plus pinned revision via `readPublishedRevision`, omitting merchant-only fields), plus `ShopperSessionTarget`, `ShopperSessionLocator`, `ShopperSession`, `ShopperSessionSnapshot` and `ShopperSessionError` exports. All are import-safe and perform no credential checks.
- `server/http.ts`: `createService({ checkDatabase, pool?, merchantAuth?, fonts?, fontBundle?, logger? }) -> http.Server`. Tests can inject a fake `checkDatabase`, a real test-schema `Pool`, a parsed auth map, optional fonts/fontBundle and a logger, then listen on an ephemeral port themselves. Request paths are parsed from the raw request-target path and shop/variant segments are validated against the URL-safe identifier contract. Pre-database errors (`401`, `403`, `405`, `415`, `400`) work without a pool; valid review/publication/revision/shopper requests without a pool return `503 service_unavailable`. Readiness and unexpected-request log lines contain only stable prefixes and `errorLogSummary` (vetted name/`code`), never raw lower-layer error messages or headers/tokens. The module never listens on import.
- `server/migrate.ts`: `loadMigrationFiles(dir?) -> Promise<MigrationFile[]>`, `runMigrations(pool, { dir? }) -> Promise<MigrationResult[]>`. CLI failures log only safe summaries via `errorLogSummaryWithCause`; the module runs the CLI only when executed directly as `server/migrate.ts`.
- `server/main.ts`: `startService(config?, merchantAuth?, fontBundle?) -> Promise<RunningService { server, pool, url, close() }>`; `config` defaults to `loadConfig()` and `merchantAuth` defaults to `loadMerchantAuth()`. Pool, shutdown and startup failures log `errorLogSummary` summaries only (`authoredError` messages for vetted config/auth validation). `close()` closes the HTTP server and pool. The CLI and signal handling run only when executed directly as `server/main.ts`.
- `server/config.ts`: `loadConfig(env?)` uses `authoredError` for its credential-free validation messages. `server/auth.ts` validates `shopId` against the shared URL-safe identifier contract, validates `actor` as well-formed text without control/NUL characters, and uses `authoredError` without echoing hashes or token values.

### Credential-safe logging and identifier/schema error summary

- **Logging:** lower-layer failures (`Readiness check failed: ...`, `Request failed: ...`, `PostgreSQL pool error: ...`, `Shutdown failed: ...`, `Service failed: ...`, migration failure summaries) log a stable category plus at most a vetted error `name` and safe `code` token (for example `Error (code=ECONNREFUSED)`), never raw `error.message`, headers, request bodies, tokens or asset bytes. Only explicitly authored validation errors (`authoredError`, such as `DATABASE_URL is required...` or `MERCHANT_AUTH_JSON ...`) log their message verbatim, and those messages contain no credential values.
- **Unicode:** all persisted variant strings/keys, note, asset names/media types and actor text reject NUL/U+0000 and unpaired UTF-16 surrogates before SQL; valid surrogate pairs (for example emoji) remain accepted. Variant content/identity failures map to `400 invalid_variant`; note/asset/scope/metadata failures map to `400 invalid_request`; URL path failures map to `400 bad_request`.
- **Identifiers and paths:** shared URL-safe identifiers are 1–200 ASCII characters from `A-Z a-z 0-9 . _ ~ -` and never dot-only, control or whitespace; normal existing IDs such as `workshop-a` and `ring-56t` are unchanged. The server parses the raw request-target path: origin-form (`/path?query`) and absolute-form (`http://authority/path?query`) both preserve the raw path without WHATWG dot-segment normalization, then decode segments and reject invalid shop/variant segments with `400 bad_request` (including raw `.`/`..`/percent-encoded dot-only or `%2F` segments). Other request-target forms (asterisk-form, malformed absolute URIs) return `400 bad_request`; an extra non-matching raw path segment returns `404 not_found` rather than normalizing into a valid route. Auth config rejects invalid shop IDs at startup; body identifiers return `400 invalid_request`; non-empty variant identity ids return `400 invalid_variant` when invalid.

## Migration runner

`pnpm db:migrate` calls `runMigrations(pool)` against `server/migrations/*.sql`:

- Takes a PostgreSQL session advisory lock (`742004001`) so concurrent runners serialize.
- Creates `schema_migrations (version, name, checksum, applied_at)` if missing.
- Loads files named `<digits>_<lowercase_snake_name>.sql` in numeric version order and rejects duplicate versions.
- Verifies every already-applied migration still exists locally and its SHA-256 checksum matches. An edited or missing applied migration fails closed before any new migration runs.
- Applies each pending migration and inserts its ledger row in the same transaction. A failure rolls back that migration; earlier successful migrations remain applied.
- Is repeatable: a second run reports every migration as `applied: false` and changes nothing.

## Tests and CI

`tests/server/` contains shared fixtures and suites for auth, review preparation/HTTP/DB, publication preparation/HTTP/DB, pinned revision retrieval, anonymous shopper sessions, migrations and service health (`helpers.ts`, `review-fixtures.ts`, `revision-fixtures.ts`, `session-fixtures.ts`, `font-fixtures.ts`, `auth.test.ts`, `publication.test.ts`, `publications.test.ts`, `publications.db.test.ts`, `reviews-http.test.ts`, `reviews.db.test.ts`, `revisions.db.test.ts`, `sessions-http.test.ts`, `sessions.db.test.ts`, `fix-round-1.test.ts`, `fix-round-1.db.test.ts`, `fix-round-2.test.ts`, `fix-round-2.db.test.ts`, `migrations.test.ts` and `service.test.ts`); these are wired into `pnpm test` and `pnpm test:server`. Integration tests use only `TEST_DATABASE_URL` (never `DATABASE_URL`) and skip themselves with a message when it is unset, so `pnpm check` remains usable offline with no PostgreSQL running. Integration helpers create an isolated temporary schema, run migrations, and clean up by ending pools and dropping only that schema; `resetTestTables` uses `TRUNCATE ... RESTART IDENTITY CASCADE` because the append-only triggers intentionally reject ordinary deletes.

The R2 fixed-snapshot 79-test server suite passes both with `TEST_DATABASE_URL` unset (47 pass, 32 clean integration skips, 0 failed) and against PostgreSQL 17.12 with an explicit `TEST_DATABASE_URL` (79 pass, 0 skipped, 0 failed); full `pnpm check` also passes there (193 Node tests: 161 pass + 32 integration skips offline, 193/193 with `TEST_DATABASE_URL`; Playwright 104 passed). Coverage includes R1-01..R1-07 and R2-01..R2-03: bundled font binding/responsiveness and A/B reproducibility, sealed reference maps/trigger rejection, per-reference `mediaType` coexistence for shared digests (including changed active bundles and restarts), stack-safe 5M base64, Unicode/NUL, deterministic asset order/concurrency, URL-safe identifiers and origin/absolute-form raw TCP paths, credential-safe logging, and response example/order/parent-manifest/ref-mediaType behavior.

CI runs a `postgres:17` service container and exports a dedicated `TEST_DATABASE_URL`; the workflow's `ci-test-only` password is an ephemeral CI service credential, not a service default. Local developers may leave `TEST_DATABASE_URL` unset or point it at their own temporary test database.

## Acceptance reproduction (issue #4)

Use these steps to reproduce the issue #4 outcome locally. Replace every placeholder with your own local values; there are no built-in credentials or defaults. Keep `DATABASE_URL` for the service/migration process and `TEST_DATABASE_URL` for test databases separate, and leave both unset for offline personal-editor checks.

**Prerequisites.** Node.js 24 and pnpm 11.25 (matching `package.json` and CI), PostgreSQL 17 (verified on 17.12) only for the storage service, and Playwright Chromium if you run browser checks.

**Local setup and repeatable migration.**

```sh
pnpm install --frozen-lockfile

# Create your own local PostgreSQL role and database first, then:
export DATABASE_URL='postgres://YOUR_USER:YOUR_PASSWORD@127.0.0.1:5432/YOUR_DATABASE'
pnpm db:migrate
pnpm db:migrate
```

The first migration run applies `001_publication.sql`; the second prints `Database schema is up to date.` The migration runner is transactional and repeatable, and `pnpm db:migrate` does not seed data or create credentials. See the PowerShell examples in [Requirements and local setup](#requirements-and-local-setup) if needed.

**Optional local service.**

```sh
# Copy the lowercase digest into the MERCHANT_AUTH_JSON key; keep the raw token client-side.
printf '%s' 'YOUR_TOKEN' | sha256sum
export MERCHANT_AUTH_JSON='{"<64 lowercase hex characters>":{"shopId":"workshop-a","actor":"mia"}}'
pnpm service
```

In another shell, check `curl -fsS http://127.0.0.1:3001/healthz` and `curl -fsS http://127.0.0.1:3001/readyz` (readiness needs `DATABASE_URL` reachable). Merchant review/publication/revision routes require `Authorization: Bearer YOUR_TOKEN`; shopper-session routes are anonymous. Stop the service with Ctrl+C (`SIGINT`) or send `SIGTERM`. The personal editor (`pnpm dev`) never needs this process, `DATABASE_URL` or `MERCHANT_AUTH_JSON`.

**Automated storage acceptance (requires PostgreSQL 17).**

```sh
export TEST_DATABASE_URL='postgres://YOUR_TEST_USER:YOUR_TEST_PASSWORD@127.0.0.1:5432/YOUR_TEST_DATABASE'
pnpm test:server
```

Point `TEST_DATABASE_URL` at a dedicated test database, never the service `DATABASE_URL`; integration helpers create and drop their own isolated temporary schemas. On the R2 fixed snapshot, PostgreSQL 17.12 passes all 79 server tests with no skips (47 pass and 32 clean integration skips when `TEST_DATABASE_URL` is unset). The key acceptance scenarios live in `tests/server/**`:

- **Publication and restart reproducibility:** `tests/server/publications.db.test.ts` tests `publishes versioned revisions A and B and retrieves exact pinned snapshots after restart`, `repeated and concurrent publications create immutable revisions and a consistent pointer`, `publication gates on recorded reviews, rejects mismatches and never trusts or mutates review data`, `asset conflicts during publication return 409 and roll back leaving the pointer unchanged`, and `published rows are immutable and database triggers reject mismatched revision hashes`; `tests/server/revisions.db.test.ts` covers `revision GET and repository helpers isolate unknown and cross-scope revisions`.
- **Scoped shopper sessions:** `tests/server/sessions.db.test.ts` tests `publishes A/B and pins anonymous shopper sessions to their exact revision across restart`, `rejects unpublished session opens and isolates reads and database pinning by shop and variant`, and `existing sessions remain pinned while concurrent opens stay consistent with publication B`; `tests/server/sessions-http.test.ts` covers anonymous HTTP contract, body, method and credential-safety behavior.
- **Merchant auth, review eligibility and HTTP contracts:** `tests/server/auth.test.ts`, `publication.test.ts`, `publications.test.ts`, `reviews-http.test.ts` and `reviews.db.test.ts` cover bearer parsing, scope/method/body errors, server-side eligibility, idempotent assets and rollback/immutability.
- With `TEST_DATABASE_URL` unset, `pnpm test:server` remains DB-free and reports 47 pass and 32 clean integration skips (0 failures) on the R2 fixed snapshot.

**Offline personal editing proof.** Keep both `TEST_DATABASE_URL` and `DATABASE_URL` unset, then run:

```sh
pnpm exec playwright install --only-shell chromium
pnpm check
```

Add `--with-deps` on Linux when system libraries are missing. `pnpm check` runs formatting, ESLint, unit tests (server integration tests skip cleanly without `TEST_DATABASE_URL`), typecheck/build and Playwright browser interactions without starting PostgreSQL or the service. To exercise the personal editor interactively, run `pnpm dev` with both database variables unset: the calibrated chainring loads, and editing, local save/reopen and dimensioned SVG/placement PDF export work without an account, order flow, service or machine profile.

**Automated vs pending.** The commands above automate migrations, constraints and append-only/sealed-reference triggers, auth/scope rejection, review and publication eligibility, immutable A/B publication and restart reproducibility, shopper-session pinning across publication/restart/concurrency, HTTP status/body/credential-safe errors, and offline editor checks. On the R2 fixed snapshot, coordinator-run evidence records full `pnpm check` passing both offline (Node 193 total: 161 pass, 32 clean integration skips, 0 failed; Playwright 104 passed; format/lint/typecheck/build passed) and with explicit PostgreSQL 17.12 `TEST_DATABASE_URL` (Node 193/193, 0 skipped; Playwright 104 passed), plus fresh `pnpm db:migrate` applying `001_publication.sql` once and a second run reporting schema up to date with `schema_migrations` count 1. These checks do not replace physical verification: actual-size printing and scale-bar measurement, overlay registration against the real chainring, laser-software SVG import and workshop fixture checks remain pending (see [first milestone](first-milestone.md), [merchant mode](merchant-mode.md) and [acceptance](acceptance.md)). Independent re-review status is tracked in GitHub issue #4 and is not claimed as PASS before the reviewer returns.

## Schema (`server/migrations/001_publication.sql`)

All tables are in the default schema. Identifiers for shops and variants are caller-provided non-blank text; server-owned row identifiers are UUIDs from `gen_random_uuid()`.

| Table | Purpose and key constraints |
| --- | --- |
| `shops` | `id` primary key. No implicit shop or credentials. |
| `variants` | `(shop_id, id)` primary key and FK to `shops`. Every child row uses a composite `(shop_id, variant_id)` FK so cross-shop/cross-variant references are rejected by PostgreSQL. |
| `assets` | `(shop_id, sha256)` primary key; `sha256` is 64 lowercase hex characters; stores exact immutable `bytes bytea` and checked `byte_length = octet_length(bytes)` only (no media type; content-addressed bytes). One row per digest per shop is shared by any number of reviews/revisions/media types. Append-only trigger rejects `UPDATE` and `DELETE`. |
| `variant_reviews` | Server-owned review record scoped to `(shop_id, variant_id)`. Stores `content_sha256`, `assets_sha256`, sealed `manifest jsonb` (asset name -> digest), sealed `media_types jsonb` (same asset names -> non-blank media type), non-blank `reviewer`, optional `note`, `reviewed_at`. Unique `(id, shop_id, variant_id)` lets child rows verify the full scope. Append-only trigger rejects `UPDATE` and `DELETE`. |
| `review_assets` | Exact asset references reviewed: `(review_id, asset_name)` primary key, `asset_sha256`, `media_type`, scope verified by composite FK to `variant_reviews` and FK `(shop_id, asset_sha256)` to `assets`. Append-only trigger rejects `UPDATE`/`DELETE`; a `BEFORE INSERT` membership trigger requires the name to exist in the parent sealed `manifest` and `media_types` with exactly that digest and media type; deferred completeness triggers on `variant_reviews` and `review_assets` reject commits whose rows do not exactly cover both maps and reject late same-scope INSERTs. |
| `published_revisions` | Immutable snapshot: `id uuid`, `(shop_id, variant_id)`, `review_id`, `content jsonb` (must be an object), `content_sha256`, `assets_sha256`, sealed `manifest jsonb`, sealed `media_types jsonb`, `published_by`, `published_at`. Composite FKs require the variant and review to belong to the same shop/variant. A `BEFORE INSERT` trigger rejects the row unless both hashes and both sealed reference maps equal the referenced review's values and scope. Append-only trigger rejects `UPDATE` and `DELETE`. |
| `revision_assets` | Immutable asset references of a revision: `(revision_id, asset_name)` primary key, `asset_sha256`, `media_type`, composite FK to `published_revisions` scope and FK `(shop_id, asset_sha256)` to `assets`. Append-only trigger rejects `UPDATE`/`DELETE`; a `BEFORE INSERT` membership trigger requires exact parent `published_revisions.manifest`/`media_types` name, digest and media-type entries; deferred completeness triggers on `published_revisions` and `revision_assets` reject incomplete commits and late same-scope INSERTs. |
| `published_variants` | One atomic current pointer per `(shop_id, variant_id)`: `current_revision_id` with composite FK `(current_revision_id, shop_id, variant_id)` to `published_revisions`. T3 publishes with `INSERT ... ON CONFLICT (shop_id, variant_id) DO UPDATE SET current_revision_id = EXCLUDED.current_revision_id, updated_at = now()` in the same transaction as the new revision and its manifest. |
| `shopper_sessions` | `id uuid`, pinned `(shop_id, variant_id, revision_id)`, `created_at`. Composite FK `(revision_id, shop_id, variant_id)` to `published_revisions` makes cross-shop/cross-variant/cross-revision pinning impossible. `BEFORE UPDATE` trigger rejects any change to the scope. New sessions atomically insert from the current `published_variants` pointer; existing sessions keep opening their original pinned revision. |

## Verification and T5 status

The R2 fixed snapshot (R1-01..R1-07 and R2-01..R2-03) passes the 79-test server suite 79/79 on PostgreSQL 17.12 (47 pass and 32 clean integration skips without `TEST_DATABASE_URL`), full `pnpm check` offline (Node 193 total: 161 pass, 32 clean integration skips, 0 failed; Playwright 104 passed; format/lint/typecheck/build passed) and with explicit `TEST_DATABASE_URL` (Node 193/193, 0 skipped; Playwright 104 passed), plus fresh `pnpm db:migrate` applying `001_publication.sql` once and a second run reporting schema up to date with `schema_migrations` count 1.

**Fix round 2** implements R2-01 (content-addressed bytes separated from per-reference media type plus sealed `media_types` maps), R2-02 (raw path preservation for both origin-form and absolute-form request targets) and R2-03 documentation alignment. The schema remains migration 001, with `assets` bytes-only rows, `media_types jsonb` parent maps, `media_type` reference columns on `review_assets`/`revision_assets`, and membership/completeness triggers covering both maps. Independent R2 tests verify shared-digest generic `application/octet-stream` and later automatic `font/woff` references coexist (including changed active bundles), per-reference media types and old snapshots survive restart, assets remain bytes-only, sealed maps/triggers are enforced, raw TCP origin/absolute-form equivalence works for ordinary, encoded-dot, extra-segment and malformed/asterisk targets, and response examples/order/parent-manifest/ref-mediaType behavior matches this document.

**T5 status:** independent re-review status is tracked in GitHub issue #4 and is not claimed as PASS before the reviewer returns. No submission validation, cart/order binding or pricing belongs in T4 or T5 (those remain later milestones).

Keep geometry, eligibility and export calculations independent of React and reuse the editor's millimetre geometry for server validation; ignore client claims about validity.

## Verification notes

The R2 fixed snapshot verifies R1-01..R1-07 and R2-01..R2-03 through the 79-test server suite and full `pnpm check` evidence above:

- a non-Inter review accepts exact Inter Latin WOFF bytes first as a generic `application/octet-stream` attachment; a later Inter review/publication/session in the same shop succeeds with the same digest as `font/woff`, while the old revision/session still returns its own `application/octet-stream` reference metadata and bytes;
- the same scenario succeeds when changed active font-bundle bytes were first accepted as a generic attachment and later required automatically as a `font/woff` reference;
- `assets` stores one bytes row per `(shop_id, sha256)` with no `media_type`; `review_assets`/`revision_assets` store per-reference `media_type`; parent `manifest`/`media_types` maps reject mismatched entries, rows with wrong media type, updates to reference media types and revisions whose `media_types` differ from their review;
- raw-socket origin-form and absolute-form request targets behave equivalently: ordinary routes reach normal validation/error handling, encoded dot-only identifiers and raw dot segments return `400 bad_request`, extra raw segments return `404 not_found` without normalization, and malformed/asterisk targets return `400 bad_request`;
- server-resolved bundled fonts for used and offered families are bound into review/publication manifests, with A/B revisions keeping their own pinned font bytes across active bundle changes and restarts;
- fresh migration with sealed `manifest`/`media_types` columns, membership/completeness trigger rejection, repeat-run reporting schema up to date, and `schema_migrations` count 1;
- the 5,000,000-character canonical base64 asset, Unicode/NUL validation, deterministic SHA-256 asset acquisition order/concurrency, URL-safe identifiers and credential-safe logging coverage from fix round 1;
- offline personal editing verified through full `pnpm check` with both database variables unset (Node 193 total: 161 pass, 32 clean integration skips; Playwright 104 passed).

Physical part/printer/workshop checks remain unrelated and pending. Independent re-review status is tracked in GitHub issue #4 and is not claimed as PASS before the reviewer returns.
