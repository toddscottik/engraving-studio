# Versioned preset storage service

Status: **T1–T4 are implemented and fix round 2 (R1-01..R1-07 and R2-01..R2-03) is verified** with content-addressed bytes separated from per-reference media type, sealed `manifest`/`media_types` maps, raw origin/absolute request-target path preservation and aligned documentation. Current R2 fixed-snapshot evidence: the 79-test server suite passes 79/79 on PostgreSQL 17.12 (47 pass and 32 clean integration skips without `TEST_DATABASE_URL`); full `pnpm check` passes offline with 193 Node tests (161 pass, 32 clean integration skips, 0 failed) and Playwright 104 passed, and passes with explicit `TEST_DATABASE_URL` at 193/193 Node tests and Playwright 104 passed (format/lint/typecheck/build passed in both runs). Fresh `pnpm db:migrate` applies `001_publication.sql` once and a second run reports schema up to date with `schema_migrations` count 1. **T5 status:** implementation, migration and full-check evidence are verified here; independent re-review status is tracked in GitHub issue #4 and is not claimed as PASS before the reviewer returns. **Issue #5 (M2.2) status:** server-side shopper submission validation, pinned-revision WOFF font resolution, outline reconstruction and immutable `shopper_submissions` persistence are implemented in migration `002_shopper_submissions.sql` with anonymous submission creation/retrieval routes. Review round 1 fixes are implemented in production/docs with focused regressions (offered all-family font pinning, layer ID domain alignment, bounded wording scans, typed/null-safe SQL checks, fatal UTF-8 decoding, WOFF container magic and corrected smoke wording). The #4 R2 evidence above is the historical pre-002 fixed snapshot; current issue #5 evidence is 119 server tests (70 pass + 49 clean skips offline; 119/119 on PostgreSQL 17.12 with both ICU en-US and C collations) and full `pnpm check` passing offline (233 Node tests: 184 pass + 49 clean skips; Playwright 104 passed) and with explicit `TEST_DATABASE_URL` on PostgreSQL 17.12 ICU en-US (233/233 Node tests; Playwright 104 passed). Independent issue #5 re-review status is tracked in GitHub issue #5 and is not claimed as PASS before the reviewer returns. Personal editing continues to work offline without the service, a database, an account or machine settings; the browser editor never imports a service module or reads a database variable. **Issue #6 (M3.1) status:** a same-origin storefront embed entry (`embed.html`, `src/embed/**`), a pure strict submission-request builder (`src/shopper/serviceRequest.ts`), a shared-rules stale-revision restoration seam (`src/shopper/restore.ts`), and a self-contained PHP 8.x example storefront (`examples/php-store/**`) with a configured-scope same-origin proxy, server-verified cart attachment and independent line editing are implemented; the service itself is unchanged (no CORS/`OPTIONS` support; direct cross-origin browser-to-service use remains unsupported). Final fix-round-3 verification passed: PHP 8.3.1/8.0.30 per-file `php -l` 6/6 and PHP runtime tests 9/9 each; offline `pnpm test` 283 total (225 pass, 58 clean skips: 49 PostgreSQL + 9 PHP, 0 failed); with `PHP_BIN` PHP 8.3.1 and explicit PostgreSQL 17.12 `TEST_DATABASE_URL`, full `pnpm check` passed formatting/ESLint/typecheck/build, 283/283 Node tests (0 skipped) and 123/123 Playwright tests. A post-fix live `pnpm service` + PostgreSQL + `seed.ts` + PHP 8.3.1 built-in server desktop (1280x900)/phone (390x844) browser smoke passed (two independent lines, edit/reconfirm one leaving the other unchanged, phone no horizontal overflow; cross-shop shared-cookie proxy/cart rejection and scoped cart isolation with the first line intact). Independent issue #6 review status is tracked in GitHub issue #6 and is not claimed as PASS in this document before the reviewer returns. **Issue #7 (M3.2) status:** migration `003_order_line_bindings.sql`, the merchant-authenticated shop-scoped `POST`/`GET /shops/:shopId/orders/:orderId/confirmation` routes (`server/orders.ts`), and the PHP example `POST /order.php` demo flow with server-only `MERCHANT_TOKEN`, scoped order/confirmation state, confirmation summary and conflict/error states are implemented. Verification passed on the issue #7 fix-round-3 working tree: PHP 8.3.1 and 8.0.30 per-file `php -l` 7/7 and PHP runtime tests 21/21 each (order tests 12/12 each, including R1-01 interruption/persistence and R2-01 custom write/read-failing session-handler regressions); offline `pnpm test` 313 total (237 pass, 76 clean skips: 55 PostgreSQL + 21 PHP, 0 failed); with `PHP_BIN` PHP 8.3.1 and explicit PostgreSQL 17.12 `TEST_DATABASE_URL`, full `pnpm check` passed formatting/ESLint/typecheck/build, 313/313 Node tests (0 skipped) and 126/126 Playwright tests; a live PostgreSQL 17.12 + `pnpm db:migrate` (001/002/003) + `pnpm service` + `seed.ts` + PHP 8.3.1 desktop/phone browser smoke confirmed two same-variant lines after editing one (`201` bindings to CHARLIE/BRAVO, `200` replay with original metadata, `409 order_line_conflict` after editing a confirmed line without changing bindings or cart), concurrent live retries (one `201`, four `200`), cross-shop `403`/`404` and second-shop empty cart `400 empty_cart`, and phone no horizontal overflow. The PHP demo reloads the same session to verify durable persistence of the scoped order id before upstream dispatch and the stored confirmation after success (read-only `session_abort()` release between calls), with custom write/read-failing handler regressions verified. Independent issue #7 review status is tracked in GitHub issue #7 and is not claimed as PASS in this document before the reviewer returns. **Issue #8 (M4.1) status:** the read-only workshop order view is implemented with pure reproduction evaluation in `server/reproduction.ts`, scoped SELECT-only loading in `server/workshop.ts`, shared preview/fit projection in `server/submissionProjection.ts`, merchant-authenticated shop-scoped `GET /shops/:shopId/orders/:orderId/workshop`, and a minimal PHP example `GET /workshop.php`; it adds no migration/schema change and leaves confirmations, submissions, revisions and assets immutable. Review 1 fixes R1-01 (archive revision UUID/scope must match binding before any archive data; mismatch -> `revision_invalid` hold), R1-02 (PHP ready-line complete evidence/consistency -> 502 on missing/invalid ready fields) and R1-03 (PHP persisted-text validation aligned with service domain accepting long/control text except NUL without arbitrary caps) are implemented and verified. Verification on the issue #8 fix-round-2 working tree passed: review 1 fixes R1-01/R1-02 and R1-03 persisted-text alignment (plus remaining ECMAScript blank semantics excluding U+0085 for U+0085-only finish IDs), review 2 fixes R2-01 hex-only finish color validation/swatch guard and R2-02 complete validated preview rendering without 2000-path/200000-byte truncation are implemented and verified. PHP 8.3.1 and 8.0.30 per-file `php -l` 8/8 and PHP runtime tests 31/31 each; offline `pnpm test` 351 total (260 pass, 91 clean skips: 60 PostgreSQL + 31 PHP, 0 failed); with `PHP_BIN` PHP 8.3.1 and explicit PostgreSQL 17.12 `TEST_DATABASE_URL`, full `pnpm check` passed formatting/ESLint/typecheck/build, 351/351 Node tests (0 skipped) and 128/128 Playwright tests; live smoke confirmed an order confirmed under revision A, publication of rotated B (current pointer B), workshop view still showing A unchanged with unknown machine fit, PHP ready page on desktop/phone without horizontal overflow, and cross-shop 403/404/safe-error behavior. Independent issue #8 re-review status is tracked in GitHub issue #8 and is not claimed as PASS in this document before the reviewer returns. M4.2 production output generation and physical/workshop checks remain pending; pricing, tax, payment, fulfillment and production storefront deployment remain out of scope/pending.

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
| `POST /shops/:shopId/variants/:variantId/shopper-sessions/:sessionId/submissions` | Anonymous validated shopper submission creation against the session's pinned revision; see M2.2 contract below. |
| `GET /shops/:shopId/variants/:variantId/shopper-sessions/:sessionId/submissions/:submissionId` | Anonymous immutable shopper submission snapshot with reconstructed content, preview and fit results; see M2.2 contract below. |
| `POST /shops/:shopId/orders/:orderId/confirmation` | Merchant-authenticated shop-scoped create/replay of immutable order line bindings; see M3.2 contract below. |
| `GET /shops/:shopId/orders/:orderId/confirmation` | Merchant-authenticated shop-scoped read of the stored order confirmation; see M3.2 contract below. |
| `GET /shops/:shopId/orders/:orderId/workshop` | Merchant-authenticated shop-scoped read-only reproduction view of the confirmed order; see M4.1 contract below. |
| Other paths | `404 {"error":"not_found"}`. Non-`GET` on the health endpoints returns `405` with `Allow: GET`. Wrong methods on review/publication paths return `405` with `Allow: POST`; wrong methods on revision, shopper-session read, submission read or workshop read paths return `405` with `Allow: GET`; wrong methods on shopper-session creation or submission creation return `405` with `Allow: POST`; wrong methods on the shared order confirmation path return `405` with `Allow: GET, POST`. All responses are JSON with `Cache-Control: no-store`. |

Shutdown clears the listening socket, closes idle keep-alive connections, waits for in-flight requests to finish, and ends the PostgreSQL pool. A second signal exits immediately.

## Review route contract (T2)

`POST /shops/:shopId/variants/:variantId/reviews` records a server-owned review of one merchant variant and its exact assets. It never writes `published_revisions`, `revision_assets`, `published_variants` or `shopper_sessions`.

### Scope and authorization

1. The route exists only for `POST`; other methods return `405 {"error":"method_not_allowed"}` with `Allow: POST`.
2. Authenticate the `Authorization: Bearer <token>` header against `MERCHANT_AUTH_JSON`. Missing, malformed, repeated or unknown tokens return `401 {"error":"unauthorized"}` with `WWW-Authenticate: Bearer`.
3. If the token's `shopId` differs from URL `:shopId`, return `403 {"error":"forbidden"}`.
4. Path segments are URL-decoded; empty or malformed segments return `400 {"error":"bad_request"}`.
5. The body may optionally include top-level `"shopId"` and `"variantId"`; if present they must exactly equal the path values, otherwise `403 {"error":"forbidden"}`. If `variant.preset.variant.id` is non-empty it must also exactly equal the path `:variantId`, otherwise `403 {"error":"forbidden"}`. An empty preset variant id is rejected by eligibility as `variant-identity` (`422`). The URL path is the canonical database scope; token scope and body claims never override it.
6. The request body must have `Content-Type: application/json` (a `; charset=...` parameter is allowed); a missing or other media type returns `415 {"error":"unsupported_media_type"}`. The JSON body limit is **16 MiB** (`16 * 1024 * 1024 = 16777216` bytes, exported as `maxRequestBodyBytes`); an oversized declared or streamed body returns `413 {"error":"payload_too_large"}`. Malformed JSON or malformed UTF-8 body bytes return `400 {"error":"invalid_json"}` (decoded with fatal UTF-8; legitimate U+FFFD characters remain valid).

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
- for every starting text caption, every bundled `FontName` offered by the shared `shopperOfferedFonts(entry)` resolver: the explicitly listed `startingLayers[].caption.fonts` families when that list is non-empty, or **all bundled families** when `caption.fonts` is empty or omitted (matching the browser/shopper font picker rules). Both `latin` and `cyrillic` faces are pinned for every offered family.

For each selected family both `latin` and `cyrillic` subset files are added from the server's `@fontsource` bundle (the same bytes the editor uses), with media type `font/woff` and deterministic asset names `fonts/bundled/<family-slug>/latin.woff` and `fonts/bundled/<family-slug>/cyrillic.woff`. Family slugs are `inter`, `roboto-slab`, `oswald`, `caveat`, `playfair-display`, `russo-one`, `pacifico` and `roboto-mono`. These assets are appended after caller assets in sorted asset-name order; the manifest is sorted by asset name.

**Legacy revisions before offered-face pinning.** An immutable revision published before this rule may have an empty/omitted `caption.fonts` (which offers all bundled families) while its sealed manifest contains only the families that were used or explicitly listed at publication time. Submission validation requires only the faces actually used by the pinned or reconstructed design, so unchanged fonts whose sealed faces are present continue to work. An edit that selects an offered family whose pinned WOFF faces are missing or damaged fails closed with `409 revision_assets_invalid` and no submission row. To recover, the merchant republishes the variant so the new revision pins every offered family's latin+cyrillic faces; moving the pointer makes old sessions stale (`409 revision_stale`), and the shopper opens a fresh session with renewed preview and confirmation. Existing revision bytes, manifests and snapshots remain unchanged.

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
| `400` | `{"error":"invalid_json"}` | Body is not valid UTF-8 JSON. |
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
- The body is strict JSON under **16 MiB**, requires `Content-Type: application/json` (charset allowed), and malformed JSON or malformed UTF-8 body bytes return `400 {"error":"invalid_json"}`. Unknown properties, invalid asset fields/base64/duplicate names and note errors return `400 {"error":"invalid_request","issues":[...]}`.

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

Shopper sessions are anonymous: no `Authorization` header, merchant token, account or cookie is required. Both T4 routes ignore any `Authorization` header supplied by a shopper, never run merchant authentication, and never log request headers or credentials. They reuse the existing `shopper_sessions` table and migration 001, with no new migration for session creation; migration 002 adds submission storage and a unique composite scope constraint used by submission foreign keys.

### `POST /shops/:shopId/variants/:variantId/shopper-sessions`

Opens a new session pinned to the variant's current published revision and returns its snapshot (`201 Created`).

- Only `POST` is allowed; other methods return `405 {"error":"method_not_allowed"}` with `Allow: POST`. Empty or malformed path segments, or shop/variant segments that violate the shared URL-safe identifier contract, return `400 {"error":"bad_request"}`; unrelated paths remain `404 {"error":"not_found"}`.
- No request body is required. Empty or whitespace-only bodies are accepted regardless of content type. After that shortcut, a non-empty body checks `Content-Type: application/json` first (else `415 {"error":"unsupported_media_type"}`) before fatal UTF-8 decoding and JSON parsing (malformed UTF-8 or JSON returns `400 {"error":"invalid_json"}`; malformed UTF-8 is rejected rather than replaced). It must be an empty JSON object `{}`; arrays, primitives and any object properties, including a client-supplied `revisionId`, return `400 {"error":"invalid_request","issues":[...]}`. Bodies over 16 MiB return `413 {"error":"payload_too_large"}`.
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
| `400` | `{"error":"bad_request"}` or `{"error":"invalid_json"}` or `{"error":"invalid_request","issues":[...]}` | Empty/malformed path segment, non-UUID session id, malformed JSON/UTF-8 create body (non-empty bodies with wrong Content-Type return `415` first), or non-empty create body fields such as `revisionId`. |
| `404` | `{"error":"variant_not_published"}` / `{"error":"session_not_found"}` | POST variant has no current published target; GET session is unknown or outside the URL shop/variant scope. |
| `405` | `{"error":"method_not_allowed"}` | Wrong method; includes `Allow: POST` or `Allow: GET` as appropriate. |
| `413` | `{"error":"payload_too_large"}` | Create request body exceeds 16 MiB. |
| `415` | `{"error":"unsupported_media_type"}` | Non-empty create body is not `application/json`. |
| `503` | `{"error":"service_unavailable"}` | Route is valid but the service has no database pool. |
| `500` | `{"error":"internal_error"}` | Unexpected database/server failure, logged without credentials or headers. |

## Shopper submission validation and retrieval (M2.2, issue #5)

Shopper submissions are anonymous and session-scoped like T4: both routes ignore any `Authorization` header, never run merchant authentication, and never log request headers, bodies, tokens or credentials. A submission is rebuilt on the server from the session's pinned `published_revisions` content plus a strict list of permitted shopper edits using the shared millimetre geometry, `src/shopper/rules.ts` and `src/shopper/fit.ts`. Client-supplied presets, variants, faces, template or region geometry, measured paths/bounds, blockers, fit, validity flags or hashes are never trusted or accepted as request fields.

### `POST /shops/:shopId/variants/:variantId/shopper-sessions/:sessionId/submissions`

Creates and returns an immutable validated submission (`201 Created`). Route matching and path decoding happen first: empty/malformed path segments and invalid shop/variant URL-safe identifiers return `400 bad_request` before the method handler runs. Inside the handler the order is: method check (`405` with `Allow: POST`), non-UUID `sessionId` (`400 bad_request`), required `Content-Type: application/json` with optional `charset` parameter (`415 unsupported_media_type`), **16 MiB** body limit (`413 payload_too_large`), fatal UTF-8 decode and JSON parse (`400 invalid_json`), strict request schema (`400 invalid_request`), body/path `sessionId` equality (`409 session_mismatch`), database pool availability (`503 service_unavailable`), then database session/pointer/revision checks and reconstruction. A valid request without a database pool always returns `503 service_unavailable`.

#### Request body (strict compact schema)

The body must be a JSON object with exactly these properties; any other property (including `preset`, `variant`, `face`, `valid`, `blockers`, `fit`, `measured`, `outside`, `paths`, `bounds`, `contentSha256`, `assetsSha256`, `shopId`, `variantId` or similar claims) returns `400 {"error":"invalid_request","issues":[...]}`. All strings must be valid UTF-16 Unicode without NUL characters; invalid values return `400 invalid_request`.

```json
{
  "sessionId": "11111111-2222-4333-8444-555555555555",
  "revisionId": "22222222-3333-4444-8555-666666666666",
  "targetLayerId": "caption",
  "name": "Cafe\u0301 56",
  "finishId": "black",
  "edits": [
    { "type": "font", "layerId": "caption", "font": "Oswald" },
    { "type": "move", "layerId": "caption", "x": 1, "y": -84 },
    { "type": "bend", "layerId": "caption", "curved": true, "direction": "up", "radius": 85 }
  ]
}
```

| Field | Required | Contract |
| --- | --- | --- |
| `sessionId` | Yes | UUID string (case-insensitive). Must equal the URL `:sessionId`; a valid mismatch returns `409 session_mismatch` before database work. |
| `revisionId` | Yes | UUID string. Must equal the session row's pinned `revision_id`; a valid mismatch returns `409 revision_mismatch` with no write. This is distinct from `revision_stale`, which means the session's own pinned revision is no longer the variant's current `published_variants` pointer. |
| `targetLayerId` | Yes | Required nonempty well-formed persisted layer id string naming the target starting text caption, exactly equal to the published layer id (no trim and no 256-character cap; whitespace-only and long published ids are valid). If omitted, not a string, empty, or containing NUL/unpaired UTF-16, the strict request schema rejects it with `400 invalid_request` (issue path `targetLayerId`). A present valid nonempty well-formed id that cannot be targeted because the layer is unknown, fixed-art or non-text fails design validation with `422 submission_invalid` and the shared `invalid-target` blocker. |
| `name` | Yes | Exact raw target caption spelling, preserved without normalization or trimming (for example NFD `Cafe\u0301 56` stays decomposed). Applied as the target caption `wording` edit through the shared shopper rules; blank, over-limit, custom-font/unoffered-font and exact-spelling mismatches are reported by shared validation as `422 submission_invalid` with blockers/fit. |
| `finishId` | Yes | Exact offered finish id from the pinned preset. Applied as a shared `finish` edit when it differs from the pinned default; an empty, blank, overlong or unoffered finish is a `finish` blocker (`422`), never silently replaced by the pinned default. |
| `edits` | No, defaults to `[]` | Ordered array of at most 1000 strict shopper edits using the existing `ShopperEdit` vocabulary below. Each entry is applied in order to the pinned baseline with `evaluateShopperEdit`/`applyShopperEdit` before the top-level `name` and `finishId` are applied. A permitted edit that changes nothing is accepted as a no-op; a structurally valid edit rejected by the shared rules adds an `edit-rejected` blocker (`422`) and never changes the row. |

Supported `edits` entries (each is a strict object with exactly the listed own keys; non-finite numbers, missing fields, extra fields, wrong types and unknown `type` values return `400 invalid_request`). Every `layerId` is a nonempty well-formed persisted string exactly matching a published layer id (whitespace-only and long ids are preserved without trim or a 256-character cap):

- `{ "type": "move", "layerId": string, "x": number, "y": number }` — finite millimetres; requires that starting layer's `move` permission.
- `{ "type": "rotate", "layerId": string, "rotation": number }` — finite degrees in `[-360, 360]`; requires `rotate`.
- `{ "type": "resize", "layerId": string, "size": number }` for a text caption (size in `[1, 60]` mm) or `{ "type": "resize", "layerId": string, "scale": number }` for a drawing/SVG (scale in `(0, 100]`); exactly one of `size` or `scale`; requires `resize`.
- `{ "type": "bend", "layerId": string, "curved": boolean, "direction": "up" | "down", "radius": number }` — radius in `[5, 1000]` mm; text captions only; requires `bend`.
- `{ "type": "wording", "layerId": string, "text": string }` — starting text captions only, subject to the caption font/wording/maxLength rules and the 128 raw code-point layer cap.
- `{ "type": "font", "layerId": string, "font": string }` — starting text captions only; must be a bundled `FontName` offered by that caption's `caption.fonts` (empty list offers all bundled families).
- `{ "type": "finish", "finishId": string }` — must be an offered finish id.

Template/region/exclusion/clearance/photo/calibration/markingField/provenance/fixed-art edits have no supported edit type and are rejected. A `move`/`rotate`/`resize`/`bend`/`wording`/`font` edit targeting fixed art, an unknown layer, a non-text layer for text-only edits, or a layer whose permission flag is off is rejected by the shared rules. Rule rejections are returned as `422 {"error":"submission_invalid",...}` blockers `{ "code": "edit-rejected", "editIndex": number, "editType": string, "reason": "permission" | "fixed-art" | "unknown-layer" | "unsupported-layer" | "invalid-value" | "font" | "finish" | "wording", "message": string, "layerId"?: string }`; malformed/extra/nonfinite edits are `400 invalid_request` before database work.

#### Reconstruction, fonts and fit

On success the server performs no client-trust decisions at all:

1. Read the session scoped by `(sessionId, shopId, variantId)`; missing/wrong-scope session is `404 {"error":"session_not_found"}`. Verify body `revisionId` equals the session's pinned revision (`409 revision_mismatch` otherwise).
2. Lock the variant's `published_variants` pointer row with `SELECT ... FOR SHARE` in the same transaction. If the pointer is missing or its `current_revision_id` differs from the session's pinned `revision_id`, return `409 {"error":"revision_stale"}` and roll back with no write. A concurrent publication waits for this transaction, so a submission either commits while its pinned revision is still current or observes the new pointer and returns `revision_stale`; republishing any different revision (including a new immutable revision of the same content) moves the pointer and makes older sessions stale.
3. Parse the pinned revision's stored `content` with `parseMerchantVariant` (invalid stored content fails closed as `409 {"error":"revision_invalid"}`). Start from `createShopperSession(pinnedVariant)` so the pinned preset, fixed art, surface, sector/exclusions/clearance, marking field and provenance are authoritative. Apply the permitted edits, target wording `name` and selected `finishId` through the shared rules; no other field of the pinned preset can change.
4. Resolve all bundled font faces required by the pinned revision and the reconstructed design strictly from that revision's own `revision_assets` bytes, verified against its sealed `published_revisions.manifest` and `published_revisions.media_types` maps (`server/pinnedFonts.ts`). Required families are the bundled families actually used by text layers in the pinned revision and the reconstructed preset (`usedBundledFontFamilies`), not every offered family; new revisions pin every offered family per the review/publication rule above, while legacy revisions fail closed only when an edit needs a missing face. For every required family, both `latin` and `cyrillic` WOFF assets named `fonts/bundled/<family-slug>/<subset>.woff` must exist, have sealed media type `font/woff`, match the sealed manifest SHA-256 and byte length, start with the literal WOFF magic `wOFF` (`0x77 0x4f 0x46 0x46`; raw sfnt/OTTO/WOFF2 are rejected), and parse as WOFF via `opentype.js`. The active `node_modules` bundle and any test-injected `fontBundle` are never consulted, so later active-bundle changes cannot alter validation of an older revision. Missing, mismatched, wrong-container or damaged pinned font assets fail closed with `409 {"error":"revision_assets_invalid"}` and no submission row; legacy recovery is republish + fresh session as described above.
5. Run the shared `validateShopperSubmission` over every layer (including fixed artwork) with the pinned surface/exclusions/clearance and resolved fonts, preserving exact raw spelling and complete unclipped paths. Wording limits use the shared bounded code-point helpers (`src/shopper/limits.ts`): the raw 128-code-point cap is scanned first without allocating an array and `normalize()` is called only when raw text is within the cap, then the normalized count is bounded by `caption.maxLength` with the same diagnostics as before. Any shared blocker (`example-only`, `blank`, `over-limit`, `stale-name`, `invalid-target`, `font`, `finish`, `uncalibrated`, `no-area`, `empty-area`, `out-of-area`, `invalid-artwork`) or edit blocker returns `422 submission_invalid` with `blockers` and `fit` and writes nothing.
6. Compute machine reach with the shared `checkField` and store it as advisory only: `fit.machine.status` is `"unknown"` when no marking field is set (or measurement/scale is unavailable), `"inside"` when the saved field fits, and `"outside"` when the saved field conflicts. `fit.machine` always has `{ "status": ..., "advisory": true, "reviewRequired": boolean }` with `reviewRequired: true` only for `"outside"`. Unknown fit and known reach conflicts do not block submission; conflicts are stored and flagged for workshop review.
7. Only after validation succeeds, insert one immutable `shopper_submissions` row and return `201` with the submission snapshot below. No caller input is persisted before validation; any failure rolls back leaving no row.

#### Submission snapshot (POST `201` and GET `200`)

```json
{
  "submissionId": "uuid",
  "shopId": "workshop-a",
  "variantId": "ring-56t",
  "sessionId": "uuid",
  "revisionId": "pinned-revision-uuid",
  "targetLayerId": "caption",
  "name": "Cafe\u0301 56",
  "finishId": "black",
  "finish": { "id": "black", "name": "Black oxide", "color": "#111111" },
  "createdAt": "2026-12-24T12:30:00.000Z",
  "contentSha256": "64 lowercase hex characters",
  "content": { "kind": "merchant-variant", "version": 1, "units": "mm", "preset": { "...": "reconstructed millimetre preset with exact raw wording and permitted edits only" }, "finishId": "black" },
  "preview": {
    "targetLayerId": "caption",
    "name": "Cafe\u0301 56",
    "placement": { "layerId": "caption", "x": 1, "y": -84, "rotation": 0, "size": 10, "curved": true, "direction": "up", "radius": 85, "spacing": 0.4 },
    "layers": [
      {
        "layerId": "caption",
        "type": "text",
        "paths": ["M...Z"],
        "bounds": { "x": -12.5, "y": -91, "width": 24.5, "height": 9.2 },
        "baseline": { "length": 21.4, "descent": 2.6 },
        "valid": true,
        "error": ""
      }
    ]
  },
  "fit": {
    "valid": true,
    "blockers": [],
    "affectedLetters": [],
    "layers": [
      { "layerId": "caption", "type": "text", "valid": true, "error": "", "outsideCount": 0, "bounds": { "x": -12.5, "y": -91, "width": 24.5, "height": 9.2 } }
    ],
    "machine": { "status": "unknown", "advisory": true, "reviewRequired": false }
  }
}
```

`content` is the full reconstructed `VariantContent` (`kind`, `version`, `units`, `preset`, `finishId`) in millimetres; `contentSha256` is the server-computed canonical SHA-256 matching `contentDigest`. `preview` carries the complete transformed outline paths and bounds for every layer in stacking order (no clipping) and target placement; the selected finish snapshot is the sibling `finish` field. `fit` carries item validation, shared blockers, affected letters, per-layer summary and advisory machine status. On successful submissions `fit.valid` is always `true`, `fit.blockers` is empty and all layer `valid` flags are true. `finish` is the exact offered finish snapshot (`id`, `name`, optional `color`).

#### `GET /shops/:shopId/variants/:variantId/shopper-sessions/:sessionId/submissions/:submissionId`

Returns the stored immutable submission snapshot (`200 OK`), equal to the POST response body. Only `GET` is allowed (`405` with `Allow: GET` otherwise). Empty or malformed path segments, invalid shop/variant identifiers, or non-UUID `sessionId`/`submissionId` return `400 {"error":"bad_request"}`. The lookup is scoped by `(submissionId, shopId, variantId, sessionId)`; unknown submissions, submissions for another session/variant/shop and cross-scope ids return the same `404 {"error":"submission_not_found"}` without changing any row. A valid request without a pool returns `503 service_unavailable`; unexpected failures return `500 {"error":"internal_error"}` without credentials. GET never consults the current pointer and never returns a superseded/mutated design.

#### Submission error responses

| Status | JSON body | When |
| --- | --- | --- |
| `400` | `{"error":"bad_request"}` | Malformed/empty path segment, invalid shop/variant identifier, or non-UUID `sessionId`/`submissionId`. |
| `400` | `{"error":"invalid_json"}` | Malformed UTF-8 body bytes, malformed or empty JSON body. |
| `400` | `{"error":"invalid_request","issues":[{"path":"...","message":"..."}]}` | Strict schema failure: unknown claim fields, missing/extra edit fields, unknown edit type, wrong types, non-finite numbers, malformed UUIDs in the body, or NUL/ill-formed UTF-16 text; at most 50 issues. |
| `404` | `{"error":"session_not_found"}` / `{"error":"submission_not_found"}` | POST session is missing or outside the URL shop/variant scope; GET submission is missing or outside the URL shop/variant/session scope. |
| `405` | `{"error":"method_not_allowed"}` | Wrong method; includes `Allow: POST` or `Allow: GET`. |
| `409` | `{"error":"session_mismatch"}` | Body `sessionId` is a valid UUID that differs from the URL `:sessionId`. |
| `409` | `{"error":"revision_mismatch"}` | Body `revisionId` is a valid UUID that differs from the session's pinned revision id. |
| `409` | `{"error":"revision_stale"}` | The session's pinned revision is no longer the variant's current `published_variants` pointer (including after republishing a different revision). No row is written. |
| `409` | `{"error":"revision_invalid"}` / `{"error":"revision_assets_invalid"}` | Stored pinned revision content is not parseable, or required pinned revision bundled WOFF assets are missing, damaged, non-WOFF/unsupported containers (raw sfnt/OTTO/WOFF2) or conflict with the sealed `manifest`/`media_types` maps. Fail closed with no row. |
| `413` | `{"error":"payload_too_large"}` | Body exceeds 16 MiB. |
| `415` | `{"error":"unsupported_media_type"}` | Missing or non-`application/json` content type. |
| `422` | `{"error":"submission_invalid","blockers":[...],"fit":{...}}` | Any shared shopper rule/fit/eligibility blocker or rejected permitted-edit list entry. `blockers` combines shared `{code, layerId?}` blockers and `edit-rejected` entries; `fit` has the same `valid/blockers/affectedLetters/layers/machine` shape as a stored `fit` (with `valid: false`). No row is written. |
| `503` | `{"error":"service_unavailable"}` | Request passed pre-database validation but the service has no database pool. |
| `500` | `{"error":"internal_error"}` | Unexpected server/database failure, logged without credentials. |

Anonymous submission routes never return `401`. Any failure during create rolls back the transaction, leaving no submission row and never creating/modifying `assets`, `variant_reviews`, `published_revisions`, `shopper_sessions` or `published_variants` rows.

#### Client caller behavior on stale or failed submission

The personal editor remains fully offline and never imports a service module. The issue #6 storefront embed (`src/embed/**`) implements the browser caller behavior for a same-origin merchant storefront, with the exact contract in [Storefront embedding and PHP example](#storefront-embedding-and-php-example-m31-issue-6):

- A failed submission or cart attachment preserves the shopper's entered raw name, selected finish/font and transform input in the review form so the shopper can retry or go back to edit.
- On `409 revision_stale` the embed marks the old session stale so it is never posted to again (even when opening a fresh session fails), opens a fresh anonymous shopper session for the same shop and variant, replays only the changes the shopper actually made relative to the prior pinned baseline (component-aware for grouped move/bend edits, so untouched components and other fields take fresh defaults) through the shared shopper rules, shows a visible notice and restarts in the unconfirmed `edit` step. The shopper must review the updated preview and deliberately confirm again before retrying; the old stale session is never resubmitted.
- On `409 session_mismatch` or `revision_mismatch` (caller bugs) it surfaces an error without refreshing the session or discarding input.
- It never auto-submits, never trusts client validation/fit/hashes; confirmed order binding is implemented separately in M3.2, while idempotent notification delivery remains store-owned.

### Persistence (`shopper_submissions`, migration 002)

`shopper_submissions` is append-only and references the pinned revision's assets rather than creating new asset rows:

- Columns: `id uuid PK DEFAULT gen_random_uuid()`, `(shop_id, variant_id)`, `session_id uuid`, `revision_id uuid`, `target_layer_id text`, `name text`, `finish_id text`, `finish jsonb`, `content jsonb`, `content_sha256 text`, `preview jsonb`, `fit jsonb`, `created_at timestamptz DEFAULT now()`.
- Scoped foreign keys: `(session_id, shop_id, variant_id, revision_id)` references `shopper_sessions(id, shop_id, variant_id, revision_id)` (supported by the `shopper_sessions_submission_scope_unique` constraint added in migration 002), and `(revision_id, shop_id, variant_id)` references `published_revisions(id, shop_id, variant_id)`. Cross-shop, cross-variant, cross-session and cross-revision references are rejected by PostgreSQL.
- Checks: `target_layer_id` nonempty (`shopper_submissions_target_layer_nonempty`, preserving whitespace/long published ids); `finish_id` non-blank; `name` length 1–128 and not blank; `content_sha256` is 64 lowercase hex; `finish`, `content`, `preview` and `fit` are JSON objects using null-safe type checks; `finish.id` is a JSON string exactly equal to `finish_id` (missing/JSON null/type mismatch/wrong value all rejected); `content.finishId` is a JSON string exactly equal to `finish_id`; and `fit.valid` is JSON boolean `true` (missing/JSON null/string `"true"`/number/false all rejected).
- `shopper_submissions_append_only` uses the existing `reject_append_only_mutation()` trigger function to reject `UPDATE` and `DELETE`. No new asset table or mutable asset rows are introduced; asset bytes are referenced through `revision_id`/`revision_assets`/`assets`.
- `createShopperSubmission` performs session lookup, `revisionId` match, pointer `FOR SHARE` lock/stale check, pinned revision/asset load, reconstruction/validation/font resolution and the single insert in one transaction. Concurrent publishes serialize against the pointer lock; all failures roll back.

## Service modules and test seams

All service modules are import-safe: importing them does not open a database pool, run migrations, load fonts or listen on a socket.

- `server/config.ts`: `loadConfig(env?) -> ServiceConfig { databaseUrl, host, port }`.
- `server/db.ts`: `createDatabase(databaseUrl, options?) -> Pool` (sets `application_name = 'engraving-studio-service'` and passes the explicit URL; accepts extra `pg` pool options), `checkDatabase(pool) -> Promise<void>`, `closeDatabase(pool) -> Promise<void>`, plus `Pool` and `PoolConfig` type exports.
- `server/auth.ts`: `MerchantPrincipal { shopId, actor }`, `MerchantAuth = ReadonlyMap<string, MerchantPrincipal>` keyed by token SHA-256, `parseMerchantAuth(raw?)`, `loadMerchantAuth(env?)`, `hashMerchantToken(token)`, `authenticateMerchant(auth, header)`, `merchantAuthEnvironmentVariable`.
- `server/fonts.ts`: `bundledFontAssetPrefix` (`fonts/bundled/`), `bundledFontSubsets`, `fontFamilySlugs`, `bundledFontAssetName(family, subset)`, `loadBundledFontBundle() -> Promise<BundledFontBundle { fonts, assets }>`, `loadBundledFonts() -> Promise<Fonts>`, `selectBundledFontAssets(bundle, families) -> BundledFontAsset[]`, plus `BundledFontAsset { name, family, subset, mediaType: 'font/woff', bytes, sha256, byteLength }` and `BundledFontBundle` types. The bundle retains exact WOFF bytes for both subsets of every family and is cached per process; `fontBundle` is the test seam for simulating an active font-bundle change.
- `server/identifiers.ts`: `maximumIdentifierLength`, `isWellFormedPersistedText(value)` (rejects NUL and unpaired UTF-16 surrogates), `isUrlSafeIdentifier(value)` (1–200 ASCII `A-Z a-z 0-9 . _ ~ -`, not dot-only), `findInvalidPersistedText(value)` (recursive persisted string/key scan returning a safe path).
- `server/logging.ts`: `authoredError(message)` (marks vetted service-authored messages), `errorLogSummary(error)` (authored message or stable error name/`code=...` only, never raw `error.message`), `errorLogSummaryWithCause(error)`.
- `server/publication.ts`: `maxRequestBodyBytes`, `reviewRequestSchema`, `publicationRequestSchema`, `PublicationRequestError { statusCode, code, responseBody }`, `canonicalJson`, `sha256Hex`, `contentDigest`, `assetsDigest`, `variantContent`, `variantContentDigest`, `usedBundledFontFamilies(variant)` (bundled families actually used by text layers), `requiredBundledFontFamilies(variant)` (used plus every family offered via shared `shopperOfferedFonts`, including all bundled families for empty/omitted `caption.fonts`), `mediaTypesFromAssets(assets)`, `prepareVariantReview(body, { fonts?, fontBundle?, scope? }) -> Promise<PreparedVariantReview>` and `prepareVariantPublication(body, { fonts?, fontBundle?, scope? }) -> Promise<PreparedVariantPublication>` (pure validation/eligibility/font-binding/digest preparation; no database access), `recordVariantReview(pool, { shopId, variantId, actor, prepared }) -> Promise<RecordedReview>` (transactional review persistence with sealed manifest/media_types and per-reference media types), `ensureAsset(client, shopId, asset)` and deterministic `ensureAssets(client, shopId, assets)` (idempotent content-addressed byte insert/verification sorted by SHA-256; media type is not part of storage identity), plus related exported types. All are import-safe and expose the focused repository seams for T4.
- `server/revisions.ts`: `publishVariantRevision(pool, { shopId, variantId, actor, prepared }) -> Promise<PublishedRevisionSummary>` (single-transaction publication matching an existing review's hashes, sealed manifest/media_types and exact reference media types), `readPublishedRevision(pool, { shopId, variantId, revisionId }) -> Promise<PublishedRevisionSnapshot | undefined>` (pinned revision by its own id and scope, reading its stored parent manifest and per-reference media types + exact bytes), `readCurrentRevisionPointer(pool, { shopId, variantId }) -> Promise<CurrentRevisionPointer | undefined>`, `readCurrentRevision(pool, scope) -> Promise<PublishedRevisionSnapshot | undefined>`, plus `RevisionScope`, `RevisionAssetMetadata`, `RevisionAsset`, `PublishedRevisionSummary`, `PublishedRevisionSnapshot` and related types. All are import-safe and expose the focused repository seams for T4.
- `server/sessions.ts`: `openShopperSession(pool, { shopId, variantId }) -> Promise<ShopperSession>` (single-statement `INSERT ... SELECT` from `published_variants`, throwing `ShopperSessionError { statusCode: 404, code: 'variant_not_published', responseBody }` when no current pointer exists), `readShopperSession(pool, { shopId, variantId, sessionId }) -> Promise<ShopperSessionSnapshot | undefined>` (scope-limited session row plus pinned revision via `readPublishedRevision`, omitting merchant-only fields), plus `ShopperSessionTarget`, `ShopperSessionLocator`, `ShopperSession`, `ShopperSessionSnapshot` and `ShopperSessionError` exports. All are import-safe and perform no credential checks.
- `server/submissions.ts`: `maxSubmissionEdits`, `shopperSubmissionRequestSchema`, `parseShopperSubmissionRequest(body) -> ShopperSubmissionRequest`, `prepareShopperSubmission({ request, revision }) -> PreparedShopperSubmission` (pure synchronous reconstruction/rule/full-fit-outline preparation over `{ content, assets, manifest, mediaTypes }` with no database access), `createShopperSubmission(pool, { shopId, variantId, sessionId, request }) -> Promise<ShopperSubmissionSnapshot>` (single-transaction pinned-session/pointer-lock/stale-check/validation/append-only insert), `readShopperSubmission(pool, { shopId, variantId, sessionId, submissionId }) -> Promise<ShopperSubmissionSnapshot | undefined>`, and types `ShopperSubmissionRequest`, `ShopperSubmissionSnapshot`, `PreparedShopperSubmission`, `PinnedRevisionData`, `SubmissionBlocker`, `SubmissionEditBlocker`, `SubmissionPreview`, `SubmissionPreviewLayer`, `SubmissionFit`, `SubmissionMachineFit`, `SubmissionBounds` plus `ShopperSubmissionError { statusCode, code, responseBody }`. Submission creation and workshop reproduction share `buildFit`/`machineFit`/`buildSubmissionPreview` from `server/submissionProjection.ts`, and the shared fit/preview types are re-exported here for existing callers. Focused seams let tests construct pinned revision fixtures/revision asset bytes, call `parseShopperSubmissionRequest` and `prepareShopperSubmission` directly without PostgreSQL, and exercise HTTP/DB through the routes. All are import-safe.
- `server/submissionProjection.ts`: DB-free shared projection `boundsFrom`, `machineFit(preset, measured)`, `buildFit(preset, validation, blockers)` and `buildSubmissionPreview({ targetLayerId, name, placement, validation })` plus shared submission preview/fit/blocker/bounds types. Both `server/submissions.ts` (submission creation) and `server/reproduction.ts` (workshop recomputation) use these functions so stored and recomputed preview/fit and advisory machine reach cannot drift.
- `server/reproduction.ts`: DB-free pure reproduction evaluator exporting `reproductionIssueCodes`/`ReproductionIssueCode`, `evaluateWorkshopLine({ shopId?, binding, submission, revision })`, `evaluateWorkshopOrder({ shopId, orderId, confirmedBy, confirmedAt, lines })`, `presetInvariantsMatch(archived, submitted)` and the `WorkshopOrder`, `WorkshopOrderLine`, `WorkshopStoredSubmission`, `WorkshopArchivedRevision`, `WorkshopArchivedAsset`, `WorkshopLineBinding`, `WorkshopLineEvaluationInput`, `WorkshopOrderEvaluationInput`, `WorkshopRevisionMetadata`, `WorkshopItemFit`, `WorkshopIdentity` types. It performs no database access, never reads `published_variants`/current pointers, never writes, and returns deterministic deduped allowlisted issue codes. Reusable by M4.2.
- `server/workshop.ts`: `readWorkshopOrder(pool, { shopId, orderId }) -> Promise<WorkshopOrder | undefined>` loads one confirmed order through five scoped SELECTs only (header, bindings, shopper submissions, archived `published_revisions` pinned by submission revision, and `revision_assets` LEFT JOIN `assets`), sorts bindings by `orderLineId` code units and delegates to `evaluateWorkshopOrder`. It never locks, writes or reads `published_variants`; missing/other-shop orders return `undefined`.
- `server/orders.ts`: `maxOrderLines` (100), `orderLineInputSchema`, `orderConfirmationRequestSchema`, `OrderBindingError { statusCode, code, responseBody }`, `parseOrderConfirmationRequest(body, { shopId? }) -> OrderConfirmationRequest` (pure scope-before-schema check, strict zod parse, UUID lowercase normalization and duplicate `orderLineId` rejection), `confirmOrder(pool, { shopId, orderId, actor, request }) -> Promise<ConfirmOrderResult { status: 200 | 201, confirmation }>` (single-transaction submission verification, idempotent claim/replay/conflict handling and append-only binding inserts), `readOrderConfirmation(pool, { shopId, orderId }) -> Promise<OrderConfirmation | undefined>`, and types `OrderLineInput`, `OrderConfirmationRequest`, `OrderConfirmationLine`, `OrderConfirmation`, `ConfirmOrderResult`. All are import-safe and perform no credential checks.
- `server/pinnedFonts.ts`: `PinnedRevisionAsset`, `PinnedRevisionFontInput`, `PinnedRevisionFontError`, `resolvePinnedRevisionFonts({ families, assets, manifest, mediaTypes }) -> Fonts`. Parses required latin+cyrillic WOFF faces synchronously from pinned revision bytes after verifying sealed manifest digest, sealed `font/woff` media type, asset SHA-256/byte length, literal WOFF magic `wOFF` (`0x77 0x4f 0x46 0x46`; rejecting raw sfnt/OTTO/WOFF2) and WOFF parseability; never uses the active bundle. Throws `PinnedRevisionFontError` on any missing/damaged/mismatched/wrong-container face.
- `src/shopper/limits.ts`: `maximumRawCaptionCodePoints` (128), `exceedsCodePointLimit(text, limit)` (bounded Unicode code-point scan matching `Array.from(text).length` semantics including surrogate pairs and unpaired code units as one each, no array allocation), `captionWordingWithinLimits(text, maxLength)` (raw cap scanned first, `normalize()` only when raw text is within the cap, then normalized count bounded) and `isBlankWording(text)` (non-allocating `trim`-equivalent blank check). Shared by `src/shopper/rules.ts` and `src/shopper/fit.ts` so browser and server use one wording limit implementation; exported for regression fixtures.
- `src/shopper/rules.ts` exports `evaluateShopperEditDetailed(state, edit)` returning `{ status: 'changed', state } | { status: 'unchanged' } | { status: 'rejected', reason, layerId? }` alongside the unchanged `evaluateShopperEdit` behavior, and `shopperOfferedFonts(entry)` (explicit `caption.fonts` or all bundled families when empty/omitted) is reused by `server/publication.ts` so publication and shopper offering never diverge.
- `server/http.ts`: `createService({ checkDatabase, pool?, merchantAuth?, fonts?, fontBundle?, logger? }) -> http.Server`. Tests can inject a fake `checkDatabase`, a real test-schema `Pool`, a parsed auth map, optional fonts/fontBundle and a logger, then listen on an ephemeral port themselves. Request paths are parsed from the raw request-target path and shop/variant (and order) segments are validated against the URL-safe identifier contract. Pre-database errors (`401`, `403`, `405`, `415`, `400`, `413`) work without a pool; valid review/publication/revision/shopper/order/workshop requests without a pool return `503 service_unavailable`; valid submission requests without a pool also return `503`, while invalid submission/order paths/body/schema/scope/mismatch errors return their documented 400/403/405/409/413/415 errors pre-database. Readiness and unexpected-request log lines contain only stable prefixes and `errorLogSummary` (vetted name/`code`), never raw lower-layer error messages or headers/tokens. The module never listens on import.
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

`tests/server/` contains shared fixtures and suites for auth, review preparation/HTTP/DB, publication preparation/HTTP/DB, pinned revision retrieval, anonymous shopper sessions, submissions and wording limits, migrations and service health (`helpers.ts`, `review-fixtures.ts`, `revision-fixtures.ts`, `session-fixtures.ts`, `font-fixtures.ts`, `submission-fixtures.ts`, `auth.test.ts`, `publication.test.ts`, `publications.test.ts`, `publications.db.test.ts`, `reviews-http.test.ts`, `reviews.db.test.ts`, `revisions.db.test.ts`, `sessions-http.test.ts`, `sessions.db.test.ts`, `shopper-limits.test.ts`, `submissions.test.ts`, `submissions-http.test.ts`, `submissions.db.test.ts`, `http-utf8.test.ts`, `fix-round-1.test.ts`, `fix-round-1.db.test.ts`, `fix-round-2.test.ts`, `fix-round-2.db.test.ts`, `migrations.test.ts` and `service.test.ts`); these are wired into `pnpm test` and `pnpm test:server`. Integration tests use only `TEST_DATABASE_URL` (never `DATABASE_URL`) and skip themselves with a message when it is unset, so `pnpm check` remains usable offline with no PostgreSQL running. Integration helpers create an isolated temporary schema, run migrations, and clean up by ending pools and dropping only that schema; `resetTestTables` uses `TRUNCATE ... RESTART IDENTITY CASCADE` because the append-only triggers intentionally reject ordinary deletes.

The R2 fixed-snapshot 79-test server suite passes both with `TEST_DATABASE_URL` unset (47 pass, 32 clean integration skips, 0 failed) and against PostgreSQL 17.12 with an explicit `TEST_DATABASE_URL` (79 pass, 0 skipped, 0 failed); full `pnpm check` also passes there (193 Node tests: 161 pass + 32 integration skips offline, 193/193 with `TEST_DATABASE_URL`; Playwright 104 passed). Coverage includes R1-01..R1-07 and R2-01..R2-03: bundled font binding/responsiveness and A/B reproducibility, sealed reference maps/trigger rejection, per-reference `mediaType` coexistence for shared digests (including changed active bundles and restarts), stack-safe 5M base64, Unicode/NUL, deterministic asset order/concurrency, URL-safe identifiers and origin/absolute-form raw TCP paths, credential-safe logging, and response example/order/parent-manifest/ref-mediaType behavior.

CI runs a `postgres:17` service container and exports a dedicated `TEST_DATABASE_URL`; the workflow's `ci-test-only` password is an ephemeral CI service credential, not a service default. Local developers may leave `TEST_DATABASE_URL` unset or point it at their own temporary test database.

Issue #5 adds migration `002_shopper_submissions.sql`, and the Test Engineer updated `tests/server/migrations.test.ts` expectations for migration file lists, schema table lists, constraints/triggers and ledger behavior, the existing DB suites' repeat-migration expectations, `tests/server/fix-round-1.test.ts` offered font families, `tests/server/font-fixtures.ts` expected offered assets, and `tests/server/helpers.ts` table reset order. New `tests/server/submissions.test.ts`, `submissions-http.test.ts`, `submissions.db.test.ts`, `shopper-limits.test.ts` and `http-utf8.test.ts` suites cover pure reconstruction/browser parity, edits/permissions/fixed-art/raw spelling, all offered font families pinned, legacy missing-face/republish flow, whitespace/long layer IDs, bounded wording validation, pinned revision WOFF font resolution/container magic and A/B independence, machine advisory statuses, HTTP pre-database errors/unknown claims/fatal UTF-8, DB persistence/immutability/scoping/restart, typed/null-safe SQL checks, stale-session rejection, deterministic publish-versus-submit pointer locking and concurrent invariants. The R2 pass counts above describe the historical pre-#5 fixed snapshot; the current post-#5 counts are in [Issue #5 acceptance reproduction](#acceptance-reproduction-issue-5).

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

## Acceptance reproduction (issue #5)

**Automated local setup.** With PostgreSQL 17 available, set your own `DATABASE_URL`/`TEST_DATABASE_URL` (never commit credentials) and run:

```sh
pnpm install --frozen-lockfile
pnpm db:migrate        # applies 001_publication.sql and 002_shopper_submissions.sql on a fresh database
pnpm db:migrate        # prints Database schema is up to date.
pnpm test:server       # 119 tests; DB tests skip cleanly when TEST_DATABASE_URL is unset
```

**Manual service smoke.** After publishing a reviewed variant and opening a shopper session (`POST .../shopper-sessions` returns `sessionId` and `revisionId`), post a strict submission body:

```sh
curl -fsS -X POST \
  -H 'Content-Type: application/json' \
  --data '{"sessionId":"<sessionId>","revisionId":"<revisionId>","targetLayerId":"caption","name":"ALPINE","finishId":"black","edits":[{"type":"font","layerId":"caption","font":"Oswald"}]}' \
  "http://127.0.0.1:3001/shops/workshop-a/variants/ring-56t/shopper-sessions/<sessionId>/submissions"
```

A valid design returns `201` with a `submissionId` and the reconstructed snapshot; repeat `GET .../submissions/<submissionId>` to verify the immutable snapshot. Republishing a different revision moves the pointer, so the same POST on the older session returns `409 {"error":"revision_stale"}` and creates no row; preserve input, open a fresh session, renew preview/confirmation, and retry. Forged fields such as `"preset"`, `"variant"`, `"valid"`, `"fit"` or `"measured"` return `400 invalid_request`; locked/fixed-art edits and out-of-area wording/finish/font failures return `422 submission_invalid` with `blockers` and `fit`. An absent marking field (or unavailable measurement/scale) reports `fit.machine.status = "unknown"` with `reviewRequired: false`; a present fitting marking field reports `"inside"` with `reviewRequired: false`; a known reach conflict stores `"outside"` with `reviewRequired: true`. All machine reach states are advisory and valid item layouts still return `201`.

**Verified locally (Test Engineer and coordinator, PostgreSQL 17.12, review round 1 fixes).** Test Engineer ran `pnpm test:server` offline (119 tests: 70 pass, 49 clean integration skips, 0 failed) and with explicit `TEST_DATABASE_URL` on both ICU en-US (`engraving_ci_test`) and C-collation (`engraving_test`) databases (119/119 pass on each, `DATABASE_URL` unset), plus scoped Prettier/ESLint and `pnpm typecheck`. Coordinator then ran full `pnpm check` offline with both database variables unset: formatting/lint/typecheck/build passed, Node tests 233 total (184 pass, 49 clean integration skips, 0 failed), Playwright 104 passed. Coordinator ran full `pnpm check` with explicit `TEST_DATABASE_URL` pointing at the PostgreSQL 17.12 ICU en-US test database and `DATABASE_URL` unset: formatting/lint/typecheck/build passed, Node tests 233/233 (0 skipped, 0 failed), Playwright 104 passed. Coordinator independently ran `pnpm test:server` on the C-collation database 119/119 and fresh `pnpm db:migrate` on a new ICU en-US PostgreSQL 17.12 database: it applied `001_publication.sql` and `002_shopper_submissions.sql`; a second run reported `Database schema is up to date.` and `schema_migrations` held both versions. Coverage includes browser/server parity for the long inner-arc name rejection, short valid name, thick stroke crossing a circular exclusion in a widened sector then moved/sized inside, permitted edit reconstruction, locked/fixed-art/unknown-layer rejections, raw NFD preservation, blank/over-limit wording with bounded code-point scans, unoffered finish/font never falling back, all offered bundled font families pinned through publication/session/submission and legacy missing-face/republish handling, whitespace and >256-character published layer IDs, unknown/inside/outside advisory machine fit, missing/mismatched/damaged/wrong-container pinned WOFF failures, null-safe typed SQL checks, fatal UTF-8 body decoding, immutable/scoped/restart persistence, stale republish including identical content, deterministic pointer locking in both directions and concurrent publish/submit linearizability. A standalone manual `pnpm service` curl session was not run; the integration suites exercise the real HTTP server and PostgreSQL routes. Physical workshop/part/printer checks remain pending future work; storefront embedding was implemented separately in issue #6, while confirmed order binding and production cart/pricing remain future work.

## Storefront embedding and PHP example (M3.1, issue #6)

Issue #6 connects one storefront to the existing service without changing the service contract. A same-origin PHP storefront serves the built shopper embed, proxies anonymous shopper-session and submission routes to the configured service, verifies a submitted ID against its own configured shop and variant, and attaches the verified snapshot to an independent cart line. Pricing, tax, payment and fulfillment remain out of scope; confirmed order-line binding/idempotent order notifications were M3.2/#7 and are now implemented and locally verified separately in [Confirmed order line bindings](#confirmed-order-line-bindings-m32-issue-7), with independent review tracked in issue #7. The PHP example's demo order confirmation UI added for issue #7 is described there and in the updated PHP route/config tables below.

### Architecture and same-origin requirement

- **No CORS/OPTIONS on the service.** The service remains HTTP JSON with `Cache-Control: no-store` on its existing routes. A browser must call the service through a same-origin storefront proxy. Direct browser-to-service cross-origin use is not supported without a proxy/CORS configuration.
- **Embed entry.** `embed.html` is a second Vite multi-page input alongside `index.html`; it renders the same `MantineProvider` + `GuidedShopper` UI/styles and imports no server module. `pnpm build` emits `dist/embed.html` and `dist/assets/*`; the personal editor `index.html`/`App` behavior, offline use and default active `bundledFonts` remain unchanged. For a storefront session, the embed uses the pinned revision's own WOFF font assets parsed from the session snapshot (not the active editor font bundle) and fails closed before mounting the shopper UI if required pinned faces are missing or invalid; `@fontsource` CSS is used only for UI chrome display.
- **Storefront scope and capability IDs.** The existing anonymous service routes are scoped only by the URL shop, variant, session and submission IDs; those IDs act like bearer capabilities. The storefront's same-origin proxy must enforce its configured shop/variant scope and production deployments should restrict/rate-limit access rather than expose a broad multi-shop proxy. This does not add or claim service-side merchant authentication for anonymous shopper routes.
- **Flow.** Open anonymous shopper session (server pins the current published revision and returns its content, assets and manifest) -> parse and validate the pinned revision's WOFF fonts -> shopper edits and confirms in `GuidedShopper` -> embed posts the strict compact submission body -> service returns `201` with `submissionId` -> embed asks the storefront `cartUrl` to attach `{ sessionId, submissionId, lineId? }` -> the storefront re-fetches `GET .../shopper-sessions/:sessionId/submissions/:submissionId` from the service and verifies the exact scope and successful snapshot before writing its scoped cart line. The storefront owns cart lines, line IDs and presentation; the service owns revision-pinned design validation and immutable submission storage.

### Embed configuration and query contract (`embed.html`, `src/embed/config.ts`)

Configuration comes from query parameters, with `window.__ENGRAVING_EMBED_CONFIG__` as an optional global object fallback. Query values override the global; defaults apply last. Unknown keys are ignored. `shopId`, `variantId`, `apiBase`, `cartUrl` and optional `lineId` are strings.

| Key | Required | Default | Contract |
| --- | --- | --- | --- |
| `shopId` | Yes | none | Shared URL-safe identifier (1–200 ASCII `A-Z a-z 0-9 . _ ~ -`, not dot-only). Encoded per path segment by the embed. |
| `variantId` | Yes | none | Shared URL-safe identifier. The embed requests only this shop/variant pair. |
| `apiBase` | No | `/api/engraving` | Same-origin proxy base path, normalized without a trailing slash; root `/` normalizes to empty. Must have no query or fragment. Cross-origin values, paths that normalize to a double-leading-slash/authority, or ambiguous leading `//`/`\\` paths show a friendly configuration error. |
| `cartUrl` | Yes | none | Same-origin storefront cart POST endpoint path (query allowed, fragment not). Must not resolve to `/`; the same same-origin path/authority and double-leading-slash checks apply. |
| `lineId` | No | none | Existing cart line to replace, 1–64 URL-safe characters (not dot-only). Omitted means add a new independent line. |

Example iframe URL used by the PHP example: `embed.html?shopId=workshop-a&variantId=ring-56t&apiBase=%2Fapi%2Fengraving&cartUrl=%2Fcart.php` (plus `lineId=<id>` while editing). Missing/invalid configuration renders a friendly `data-embed-state="error"` state rather than a blank page. All embed fetches use `redirect: 'error'`, so a same-origin endpoint that responds with any redirect is rejected instead of following it (including to another origin).

### Browser service flow and errors (`src/embed/EmbedApp.tsx`, `src/embed/service.ts`)

1. **Open session:** `POST {apiBase}/shops/:shopId/variants/:variantId/shopper-sessions` with JSON body `{}` (anonymous; cookies/credentials omitted, `cache: 'no-store'`, `redirect: 'error'`). The embed checks `sessionId`/`revisionId` UUIDs, exact `shopId`/`variantId`, and parses `content` with `parseMerchantVariant` (default `unreviewed`). The parsed variant is the pinned baseline. It then parses the pinned revision's own font assets from the session snapshot (`parsePinnedRevisionFonts(variant, { assets, manifest })` in `src/embed/pinnedFonts.ts`, exported for unit tests): required families are the union of bundled families used by text layers in `draftLayers` (fixed art, starting layers and `layerOrder`) and every family offered by `shopperOfferedFonts` for each starting text caption (empty/omitted `caption.fonts` offers all 8 bundled families). For each required family both `latin` and `cyrillic` faces named `fonts/bundled/<family-slug>/<subset>.woff` must exist with sealed `mediaType: 'font/woff'`, `sha256` matching the sealed `manifest`, decoded byte length matching `byteLength`, valid standard base64, literal WOFF magic `wOFF`, successful `opentype.js` parsing, and a **mandatory SHA-256 digest match computed with Web Crypto (`crypto.subtle.digest`)**; the returned `Fonts` preserves `[latin, cyrillic]` order. Digest verification never silently falls back to unverified bytes: if `crypto.subtle` is unavailable (an insecure/non-secure context or runtime without Web Crypto), `parsePinnedRevisionFonts` throws `PinnedFontSecureContextError` (a `PinnedFontError` subclass) with an actionable message that the embed requires HTTPS or localhost; `openShopperSession` maps it to `EmbedServiceError` code `invalid_pinned_fonts` with user-facing guidance to open the storefront over HTTPS or localhost and try again. The embed therefore must run in a secure context to verify pinned fonts and cannot confirm or submit on an insecure origin; the personal editor using active fonts is unaffected. Missing, mismatched, malformed or unsupported fonts fail closed with `EmbedServiceError` code `invalid_pinned_fonts` and the friendly error state; the embed never falls back to the active editor bundle. `OpenedSession` includes `fonts`. `GuidedShopper` receives `fonts={session.fonts}` and `allowActiveFontFallback={false}`; `useShopperSession`/`changeFont` do not call `loadFamily` for missing pinned families. Loading, fetch failure, malformed response/content/fonts and configuration failures render friendly `loading`/`error` states; an error boundary prevents a blank iframe.
2. **Build strict submission request:** `buildShopperSubmissionRequest(baseline, snapshot, { sessionId, revisionId })` in `src/shopper/serviceRequest.ts` is pure and imports no server module. `buildShopperEdits(baseline, snapshot)` diffs every starting layer in baseline order and emits only changed permitted shopper edit fields:
   - transforms first: `move {x,y}`, `rotate {rotation}`, `resize` (`size` for text, `scale` for drawing/SVG), `bend {curved,direction,radius}` for text;
   - `font` for bundled font changes;
   - `wording` for text layers other than `snapshot.targetLayerId`;
   - the target caption wording is never an edit entry because top-level `name` applies it last; top-level `finishId` is always the exact snapshot value; no change produces `edits: []`.
   The body is exactly `{ sessionId, revisionId, targetLayerId, name, finishId, edits }`. `targetLayerId` is `snapshot.targetLayerId`; `name` is the exact raw spelling (no trim/normalization); `finishId` is exact. Preset, variant, face, validity/fit, blockers, hashes, claims and finish edits are never included.
3. **Submit:** `POST {apiBase}/shops/:shopId/variants/:variantId/shopper-sessions/:sessionId/submissions` with `Content-Type: application/json`. On `201`, the embed checks the returned `submissionId` UUID, matching `sessionId`/`shopId`/`variantId` and `fit.valid === true`.
4. **Attach cart line:** `POST {cartUrl}` with JSON containing only `{ sessionId, submissionId, lineId? }` (`lineId` only when configured), `credentials: 'same-origin'`, `cache: 'no-store'`, `redirect: 'error'`. The browser never sends the name, finish, preview, variant or shop to the cart endpoint. Any non-2xx/network failure, malformed response, non-`true`/missing/nonboolean `ok`, missing/invalid `lineId`, nonboolean `updated`, edit response whose `lineId` differs from the configured `lineId` or whose `updated` is not `true` throws so `GuidedShopper` shows the error and preserves all input; there is no silent success and no parent success message. The PHP cart endpoint derives shop/variant from server configuration, verifies the submission itself and returns `200 {"ok":true,"lineId":...,"updated":...}`.
5. **Retry after cart failure:** the embed remembers the validated `submissionId` for the same `sessionId` and identical serialized submission request. Retrying after a cart-attach error retries only the cart POST with that same ID instead of creating another service submission. Changing the design or receiving a new session posts a new submission. The PHP cart endpoint also returns the existing line for a repeated `(sessionId, submissionId)` attach. Confirmed order binding is implemented in M3.2 ([Confirmed order line bindings](#confirmed-order-line-bindings-m32-issue-7)); idempotent notification delivery beyond confirmation replay remains store-owned.
6. **Error mapping:** network/5xx/`503`/`404 session_not_found`/`400`/`413`/`415` and `422 submission_invalid` become concise safe messages; `422` may list allowlisted blocker codes (for example `out-of-area`, `font`, `edit-rejected(permission)`) and never echoes arbitrary server messages. `GuidedShopper`/`useShopperSubmission` preserve the entered name, finish/font and transforms on every error and prevent double submission.

### `409 revision_stale` and restored input (`src/shopper/restore.ts` and shopper seams)

- On `409 revision_stale`, the embed marks the old session stale **before** attempting a fresh open. It never posts to that old session again: if opening the fresh shopper session for the same `shopId`/`variantId` fails, the error is shown while input stays visible and the stale marker is retained; a later retry skips submission/cart entirely and only retries opening a fresh session. On success it clears the old marker, remounts `GuidedShopper` with the fresh pinned variant/fonts, the previous restore input and a new key so all submission state resets to the unconfirmed `edit` step.
- **Restore contract:** `restoreShopperSession(newVariant, priorBaseline, priorSnapshot, targetLayerId)` and `ShopperRestoreInput = { baseline, snapshot }` (used by the optional `restore` prop on `GuidedShopper`/`useGuidedShopper`, where `baseline` is the old pinned `MerchantVariant` and `snapshot` is the previous `ShopperSubmissionSnapshot`). Restore is **component-aware**, not a replay of grouped edits: for each starting layer in prior-baseline order it compares `priorBaseline` with `priorSnapshot` per field and replays only the components the shopper actually changed, filling any unchanged component of a grouped edit from the current session layer (the fresh new-revision default, or the current restored state):
  - `move`: emit only if x or y changed; changed axes come from `priorSnapshot`, unchanged axes from the current/fresh layer (a horizontal-only move keeps the new default y; a vertical-only move keeps the new default x);
  - `rotate`, text `resize` (`size`) and graphic `resize` (`scale`): only if that field changed;
  - `bend`: emit only if `curved`, `direction` or `radius` changed; each changed component comes from `priorSnapshot` and each unchanged component from the current/fresh layer (for example curved-only keeps the fresh direction and radius);
  - text `font`: only if changed;
  - non-target `wording`: only if changed and the caption is **neither** the prior guided target (`priorSnapshot.targetLayerId`) **nor** the fresh guided target (`targetLayerId`). The target caption wording is never replayed as an independent non-target edit: the raw `name` is applied once to the fresh guided target by the top-level name step, a former target that remains present keeps the fresh revision's merchant wording, and a prior target that is absent/renamed leaves wording untouched while its permitted transforms are still attempted (and rejected/counted by the shared rules when the layer is missing or locked). Genuine non-target captions that were neither prior nor fresh target still replay their wording edits, and all permitted move/rotate/resize/bend/font edits for the former target are preserved subject to the shared rules.
  The shared rules validate every replayed value; locked, unoffered, out-of-range or otherwise rejected edits are dropped and counted in `rejected`. Replayed edits that are already equal to the fresh default (including a changed finish whose value now matches the new default) are `unchanged` and are skipped without incrementing `rejected`; `rejected` counts only actual shared-rule rejections, using `evaluateShopperEditDetailed` before applying. Untouched fields take the new revision's defaults. A finish is applied only when the shopper changed it (`priorSnapshot.finishId !== priorBaseline.finishId`); a changed but now-unoffered/rejected finish is dropped and the new default remains. The target raw `name` is always preserved as entered and applied through shared wording rules, including exact-spelling `nameInput` provenance; over-limit/blank/unoffered-font/invalid-target values remain raw and editable with normal shared validation blockers.
- The remounted flow starts in the unconfirmed `edit` step with `confirmed=false` and no submission result; a new preview and deliberate review confirmation are required before any retry. It never auto-submits. The embed shows a visible `role="status"` notice with `data-embed-notice="stale"`: "The store updated this preset while you were submitting. Your details were kept where the new rules allow. Check the updated preview and confirm again." The notice stays visible during failed attempts and retries after the fresh session opens, and clears (`setNotice(null)`) when the cart attach succeeds so a successful reconfirmation does not leave stale guidance behind (important for parents that keep the embed mounted without reloading).
- If opening the fresh session fails, the error text reports that an updated session could not be opened (it does not claim a fresh preview exists) while old input stays visible and the stale marker prevents re-POSTing the old session. `409 session_mismatch`/`revision_mismatch` are caller bugs: they show an error, preserve input and do not refresh silently. Stale markers reset on config/run change, exit/restart and successful fresh open.
- Minimal seams: `useShopperSession` accepts optional `initialSession` and `allowActiveFontFallback` (default `true` for the personal editor; storefront embed passes `false` with pinned fonts); `useGuidedShopper` accepts optional restore input and passes it through `restoreShopperSession`; `GuidedShopper` accepts optional `restore?: ShopperRestoreInput` and `allowActiveFontFallback?: boolean`. Existing callers omit these props and keep prior behavior/tests unchanged. `useShopperSubmission` already preserved input/prevented double submit and needed no behavior change.
- `embed` also posts `engraving:submitted` after the cart accepts the line and `engraving:exit` when the shopper exits. Messages target `window.location.origin`; the parent must check `event.origin === window.location.origin` and `event.source === iframe.contentWindow`. Payloads: `{ type: 'engraving:submitted', shopId, variantId, lineId, updated, sessionId, revisionId, submissionId }` and `{ type: 'engraving:exit', shopId, variantId }`. On exit the embed renders a clear `data-embed-state="exited"` panel with a restart button.

### PHP storefront example (`examples/php-store/**`)

A self-contained standard PHP 8.x example (requires the cURL extension; no Composer dependencies, no credentials in the repository):

| Path | Purpose |
| --- | --- |
| `public/router.php` | Front controller for `php -S`; dispatches product page, embed/static serving, `/cart.php`, `/order.php`, `/workshop.php`, and `/api/engraving/*`, and converts errors to JSON (API/cart/order) or an error page. |
| `public/store.css`, `public/store.js` | Responsive storefront styling, same-origin `postMessage` listener (validates origin/source; reloads on `engraving:submitted`, hides the iframe and shows a placeholder on `engraving:exit`) and demo **Confirm order (demo)** button/summary/error handling without reloading the cart. |
| `src/config.php` | Environment configuration, server-only `MERCHANT_TOKEN` helper (`store_merchant_token()`) and shared URL-safe/UUID/line-ID validators plus byte limits. |
| `src/http.php` | JSON/HTML response helpers, strict JSON body reader, cURL service client (optional explicit server-side bearer token only), proxy route allowlist/forwarding, static embed/asset serving with MIME types and path containment. |
| `src/cart.php` | PHP-session cart lines, service submission verification, new-line/edit replacement, idempotent repeated attach, and explicit session persist/close/reopen helpers used by order confirmation. |
| `src/order.php` | Demo `POST /order.php` handler, scoped PHP-session order id/confirmation storage, server-authorized service request and allowlisted upstream error mapping. |
| `src/workshop.php` | Read-only `GET /workshop.php` handler, strict workshop response validation/normalization and escaped read-only workshop page renderer. |
| `src/preview.php` | Renders the server-returned preview layers as an escaped, inert SVG (no client-supplied SVG/HTML). |
| `src/render.php` | Escaped product page, embed iframe (new or edit mode), cart list with name/finish/preview and edit links, demo order confirmation button/hint and stored confirmation summary. |
| `README.md` | Self-contained setup, route/cart/embed/order contract, environment configuration and manual verification steps. |
| `seed.ts` | Optional Node 24 seed helper that records a reviewed sample variant and publishes it via a supplied `MERCHANT_TOKEN` (never stored). |

Configuration (environment; no `.env` loader, no credentials committed):

| Variable | Default | Meaning |
| --- | --- | --- |
| `SERVICE_URL` | `http://127.0.0.1:3001` | Base URL of the configured engraving service (http/https). Storefront calls it server-side and via the same-origin proxy. |
| `SHOP_ID` | `workshop-a` | Storefront's configured shop scope. The client never chooses it for cart verification. |
| `VARIANT_ID` | `ring-56t` | Storefront's configured variant scope. |
| `PRODUCT_NAME` | `PASS QUEST 56T chainring` | Product label shown on the product page. |
| `EMBED_DIST_DIR` | `<repo>/dist` | Built Vite output containing `embed.html` and `assets/`. |
| `MERCHANT_TOKEN` | none | Optional server-only merchant bearer token for the issue #7 demo `POST /order.php` order confirmation and issue #8 read-only `GET /workshop.php` (separate from the seed helper's operator token). Never rendered, logged, stored in the PHP session or forwarded by the anonymous proxy; missing/blank means `/order.php` returns `503 merchant_not_configured`, the order page shows the unconfigured hint and `/workshop.php` shows a `503` safe error page. |

**Same-origin proxy (`/api/engraving/*`).** Only these exact anonymous routes and methods are allowlisted and forwarded to `SERVICE_URL`:

| Method | Storefront proxy path | Upstream service path |
| --- | --- | --- |
| `POST` | `/api/engraving/shops/:shopId/variants/:variantId/shopper-sessions` | same path under `/shops/...` |
| `GET` | `/api/engraving/shops/:shopId/variants/:variantId/shopper-sessions/:sessionId` | same path |
| `POST` | `/api/engraving/shops/:shopId/variants/:variantId/shopper-sessions/:sessionId/submissions` | same path |
| `GET` | `/api/engraving/shops/:shopId/variants/:variantId/shopper-sessions/:sessionId/submissions/:submissionId` | same path |

Path segments are split on raw `/`, decoded once, rejected if empty/NUL/control/encoded-slash, identifiers checked with the URL-safe contract and session/submission IDs checked as UUIDs, then re-encoded for the upstream URL. **Configured scope is enforced on all four routes before any upstream request:** the decoded shop and variant must equal `SHOP_ID` and `VARIANT_ID`; a foreign shop or variant returns `404 {"error":"not_found"}` and never calls `SERVICE_URL`. Literal route segments must match exactly; traversal/dot segments and unexpected routes return `404`/`400` JSON and are never forwarded. Wrong methods return `405` with `Allow`. Client `Authorization`, `Cookie` and other headers are never forwarded; the upstream request sends only `Accept: application/json` and `Content-Type: application/json` (otherwise `application/octet-stream` for POST bodies so the service's `415` behavior is preserved). Request bodies are capped at 2 MiB (`413`), upstream responses at 32 MiB, connect timeout 5 s, total timeout 20 s. Upstream failures/timeouts/oversize bodies return `502 {"error":"service_unavailable"}`. Successful/failed service responses preserve status, `Content-Type` and `Cache-Control: no-store`. There is no CORS/`OPTIONS` handling and no redirect following. Interactive/shop auth, prices and order endpoints are not proxied; the local demo `POST /order.php` endpoint calls the service directly server-side with the server-only `MERCHANT_TOKEN` (see [Confirmed order line bindings](#confirmed-order-line-bindings-m32-issue-7)), and never through the anonymous browser proxy. Because the existing anonymous service routes are scoped only by URL IDs (capability-like), this configured single-scope proxy is not a substitute for service-side auth; production deployments should restrict/rate-limit and not expose a broad multi-shop proxy.

**Cart endpoint (`POST /cart.php`).** Strict JSON body with only `{ "sessionId": uuid, "submissionId": uuid, "lineId"?: string }` (max 16 KiB, `application/json`); extra keys/fields, invalid UUIDs/line IDs, wrong content type, wrong method or malformed JSON return `{ "ok": false, "error": "..." }` with `400`/`405`/`413`/`415`. Shop and variant come only from `SHOP_ID`/`VARIANT_ID`. The handler fetches `GET {SERVICE_URL}/shops/{SHOP_ID}/variants/{VARIANT_ID}/shopper-sessions/{sessionId}/submissions/{submissionId}` with no browser headers. `404` returns `404 {"ok":false,"error":"submission_not_found"}`; any other upstream failure/malformed JSON returns `502 {"ok":false,"error":"verification_failed"}` and leaves the cart unchanged. A verified snapshot must have exact canonical `submissionId`/`sessionId`, exact configured `shopId`/`variantId`, a UUID `revisionId`, nonblank `name`, nonempty exact `finishId` of at most 512 UTF-8 bytes with no trimming or whitespace classification (covering the shared 128 UTF-16 code-unit domain including multi-byte IDs such as 65 `é` characters and IDs such as U+0085 NEL or whitespace-padded IDs exactly as authorized by the verified snapshot) with matching `finish.id`, nonblank `finish.name` of at most 512 bytes and valid optional `#rrggbb` color, `fit.valid === true`, `fit.blockers == []`, every `fit.layers[].valid === true`, and a `preview` whose `name` matches, `targetLayerId` is a nonempty string that resolves to exactly one preview layer, and that target layer is `type: 'text'`, `valid === true`, has at least one nonempty path string and non-null finite bounds with positive width and height. Every preview layer must be `valid === true` with nonempty string `paths` and finite nonnegative numeric bounds when present; optional non-target layers with an empty `paths` array are allowed and skipped by the renderer. Malformed target geometry is rejected as `verification_failed` so a cart line never attaches without usable preview geometry. Only the sanitized `submissionId`, `sessionId`, `revisionId`, `name`, `finishId`, `finish` and `preview` (target/name/placement numbers/layers) are stored on the line; the browser cannot supply any of these values.

- New line (no `lineId`): generates a random UUID v4 line ID, appends it to the scoped PHP-session cart and returns `200 {"ok":true,"lineId":...,"updated":false,"lineCount":...,"submissionId":...}`. Repeating the attach for the same `(sessionId, submissionId)` returns the existing line with `updated:false` instead of adding a duplicate.
- Edit (`lineId` present): looks up that line only in the current scoped cart; if missing (including another shopper session's or another configured scope's line ID) returns `404 {"ok":false,"error":"line_not_found"}` and leaves the cart unchanged; otherwise replaces only that line in place and returns `updated:true`. Other lines keep their own IDs, names, finishes and previews.
- **Scope-isolated cart state:** all reads/writes/lookups use the PHP-session key `engraving_cart_v1_<sha256(SHOP_ID + NUL + VARIANT_ID)>` with an HttpOnly `SameSite=Lax` session cookie (`secure` when HTTPS is active), so separate shopper sessions and separate configured shop/variant storefronts sharing one browser cookie jar cannot see or replace each other's lines. The legacy unscoped `$_SESSION['engraving_cart']` key is deliberately ignored and left untouched (never displayed or mutated). HTML text uses `htmlspecialchars` escaping; the cart preview SVG contains only validated nonempty path strings, numeric viewBox values and an optional `#rrggbb` fill, all escaped. The closed iframe uses explicit `.embed-frame[hidden]`/`#engraving-embed[hidden]` CSS (`display: none`) so the `hidden` attribute is not overridden by `.embed-frame { display: block }`. This is a local example, not a production authentication/checkout implementation.

**Product page (`GET /` / `/index.php`).** Shows the configured product name, variant and shop identifiers and a note that pricing/tax/payment/fulfillment are out of scope. It embeds `embed.html?...&cartUrl=/cart.php` for a new line; `?edit=<lineId>` opens the same embed with `lineId` only when that line exists in the current PHP session cart, otherwise it shows a warning and a link to start a new line. The cart lists each line with its name, finish name/swatch, cart-line/submission/revision IDs, inert SVG preview and an **Edit and reconfirm** link. For issue #7, a non-empty cart also shows the **Confirm order (demo)** button with a configured/unconfigured `MERCHANT_TOKEN` hint and, after a successful confirmation, the scoped stored order summary (order id, confirmedBy, confirmedAt, lines, submission/variant/session/revision refs); see [Confirmed order line bindings](#confirmed-order-line-bindings-m32-issue-7) for the exact endpoint/mapping. The page never displays order totals or processes payment. The parent script validates `postMessage` origin and source, reloads after `engraving:submitted` so the server-rendered cart refreshes, and shows a closed placeholder after `engraving:exit`; the order button posts directly without reloading the cart.

### Reproduction and verification status (issue #6)

**Local setup/reproduction.** With Node 24, pnpm 11.25, PostgreSQL 17, the service running and an operator-supplied merchant token configured:

```sh
pnpm install --frozen-lockfile
pnpm build
# Terminal 1, after pnpm db:migrate, with your own DATABASE_URL and MERCHANT_AUTH_JSON:
pnpm service
# Terminal 2: publish one reviewed sample variant for SHOP_ID/VARIANT_ID.
MERCHANT_TOKEN='YOUR_TOKEN' SERVICE_URL='http://127.0.0.1:3001' SHOP_ID='workshop-a' VARIANT_ID='ring-56t' \
  node --experimental-strip-types examples/php-store/seed.ts
# Terminal 3: serve the storefront example.
php -S 127.0.0.1:8080 -t examples/php-store/public examples/php-store/public/router.php
```

Open `http://127.0.0.1:8080/` on phone and desktop widths. Add two differently named designs for the same variant; each cart line should show its own server-returned preview, name and finish. Choose **Edit and reconfirm** on one line, enter a new name, review and confirm; only that cart line should change. Trigger a failed submit or cart response and confirm the raw input remains editable. Republish a different revision while the embed is open and submit; the embed should show the stale notice, restore permitted input, start in the unconfirmed edit step and require a fresh review; a second shop/session should not be able to attach or edit the first shop's submission or line. There are no built-in tokens or credentials; the `MERCHANT_TOKEN` is used only by the seed helper and is never written to files.

**PHP/runtime and live verification (issue #6, post-fix round 1).** PHP is not on the default `PATH` here (PHP tests skip cleanly without `PHP_BIN`), but PHP 8.3.1 and PHP 8.0.30 were used via `PHP_BIN`: `php -l` reported no syntax errors on all 6 example PHP files and all 9 PHP runtime tests passed on each version. The coordinator ran the full live path after the review fixes with PostgreSQL 17.12, `pnpm db:migrate`, `pnpm service`, `examples/php-store/seed.ts`, the PHP 8.3.1 built-in storefront and Playwright browser automation: on desktop (1280x900) and phone (390x844) viewports, two names added two independent cart lines, editing/reconfirming one changed only that line (the other ID/name/preview stayed identical), and the phone storefront had no horizontal overflow. With a shared cookie jar, a second PHP storefront configured as another shop showed an empty scoped cart, rejected foreign-scope proxy requests with `404 {"error":"not_found"}`, rejected attaching the first shop's submission with `404 {"ok":false,"error":"submission_not_found"}`, and left the first shop's cart line unchanged. `php -S` was not tested behind a production web server or with production authentication/checkout; those and physical/workshop checks remain pending/manual.

**Test Engineer and coordinator verification (issue #6, post-fix round 1).** Test Engineer updated/added pure, browser and PHP runtime coverage: `embed-config.test.ts`, `embed-request.test.ts` (strict server parser/prepare parity), `embed-service.test.ts`, `embed-pinned-fonts.test.ts`, `shopper-restore.test.ts`, `embed-fixtures.ts`, `embed-helpers.ts`, PHP `php-store.test.ts` and `php-store-cart.test.ts`, and Playwright `embed.spec.ts`, `embed-errors.spec.ts` and `embed-validation.spec.ts`. `pnpm test` offline without `PHP_BIN` passed 273 tests total (215 pass, 58 clean skips: 49 PostgreSQL integration skips + 9 PHP runtime skips, 0 failed). With `PHP_BIN` (PHP 8.3.1 and 8.0.30) the PHP runtime tests passed 9/9 each and `pnpm test` passed 273 total (224 pass, 49 DB skips, 0 failed). Coordinator full `pnpm check` with `PHP_BIN=C:\OSPanel\modules\PHP-8.3\PHP\php.exe` and explicit `TEST_DATABASE_URL` on PostgreSQL 17.12 ICU en-US (DATABASE_URL unset) passed formatting, ESLint, typecheck/build, all 273 Node tests (0 skipped, 0 failed) and all 119 Playwright tests. Coverage includes configured-scope proxy rejection with zero upstream calls; same-cookie shop/variant scoped carts and ignored legacy unscoped state; desktop/phone embed happy paths using actual `embed.html` and the same `GuidedShopper` UI; two names in two sessions/cart lines and edit/reconfirm one with lineId; strict submission/cart bodies and explicit ok/updated/edit-lineId validation with no client claims; network/503/422/cart-502 input preservation and single-submission retry; 409 revision_stale stale-marker never resubmitting the old session across failed refreshes, fresh-session restore/unconfirmed edit/notice/reconfirm, prior-baseline restore retaining new defaults for untouched fields; mismatch errors without refresh; config/session-open failures/retry, same-origin double-slash/backslash and redirect rejection; pinned revision WOFF parsing, alternate-outline use, fail-closed errors and no active fallback; Unicode finish ID boundaries; PHP proxy/cart allowlists, header stripping, traversal/method/size caps, snapshot/target-preview mutation rejection, scope isolation, idempotent attach, line-only edit, inert escaped SVG preview and real hidden-iframe computed style; parent postMessage origin/source behavior and error boundary. Remaining manual/future work: production PHP web-server/deployment smoke, confirmed order-line binding/idempotent notifications (M3.2/#7), pricing/tax/payment/fulfillment, and physical part/printer/workshop verification.

**Fix round 2 (R2-01..R2-05) verified (final checks).** `restoreShopperSession` replays component-aware move/bend changes so untouched components of grouped edits keep fresh new-revision defaults, and its `rejected` count advances only for actual shared-rule rejections (unchanged edits are skipped via `evaluateShopperEditDetailed`). `parsePinnedRevisionFonts` requires `crypto.subtle` SHA-256 verification and throws `PinnedFontSecureContextError` mapped to `invalid_pinned_fonts` with an HTTPS/localhost secure-context message instead of accepting unverified WOFF bytes. PHP cart verification accepts exact nonempty finish IDs up to 512 UTF-8 bytes without a divergent Unicode whitespace predicate (for example U+0085 NEL now attaches when the verified snapshot uses it). `EmbedApp` clears the stale notice on successful cart attach. Test Engineer added/updated regressions for all five findings: fixed horizontal/vertical-only moves and single-component bends keeping fresh defaults; absent-`crypto.subtle` fail-closed for valid and altered-bytes/original-manifest sessions plus a browser secure-context error with no UI or submit; PHP U+0085 NEL/empty/oversize/mismatch finish IDs and shared JS/server parity; unchanged-replay versus actual-rejection counts; and persistent-parent stale-notice clearing after success while retaining it across failed retry. PHP 8.3.1 and 8.0.30 per-file `php -l` passed on all 6 files and PHP runtime tests passed 9/9 on each version. Offline `pnpm test` without `PHP_BIN` passed 279 total (221 pass, 58 clean skips: 49 PostgreSQL + 9 PHP, 0 failed); with `PHP_BIN` PHP 8.3.1 and explicit `TEST_DATABASE_URL` on PostgreSQL 17.12, `pnpm test` passed 279/279 (0 skipped) and Playwright passed 122/122 (104 existing + 18 embed). Full `pnpm check` with `PHP_BIN=C:\OSPanel\modules\PHP-8.3\PHP\php.exe` and explicit `TEST_DATABASE_URL` (DATABASE_URL unset) passed formatting, ESLint `--max-warnings 0`, typecheck/build and all tests. The coordinator re-ran the same full `pnpm check` on this snapshot (279/279 Node tests, 122 Playwright tests, formatting/lint/typecheck/build passed), then ran a fresh post-fix-2 live smoke (PostgreSQL 17.12 database + migrations, `pnpm service`, `examples/php-store/seed.ts`, PHP 8.3.1 built-in storefront, Playwright): desktop 1280x900 and phone 390x844 added two independent lines (ALPHA/BRAVO), editing/reconfirming one to CHARLIE left the other line ID/name/preview unchanged, and the phone storefront had no horizontal overflow; with a shared cookie jar a second PHP storefront configured as another shop showed an empty scoped cart, rejected foreign-scope proxy requests with `404 {"error":"not_found"}`, rejected foreign submission attach with `404 {"ok":false,"error":"submission_not_found"}`, and left the first shop's line intact. **Issue #6 fix round 3 (R3-01) is verified in the final report below;** its updated regressions, full `pnpm check` and coordinator live re-verification supersede the round-2 counts above.

**Fix round 3 (R3-01) verified (final checks).** `restoreShopperSession` excludes both `priorSnapshot.targetLayerId` and the fresh `targetLayerId` from non-target wording replay. If a new revision changes which existing caption is the guided target (for example, A was required before and B is required now), the shopper's raw name applies once to the fresh target B through the top-level name step, the former target A keeps its fresh merchant wording, permitted transforms for A still replay, genuine non-target wording edits still replay, and the regenerated strict request has no wording edit for either A or B. Test Engineer added `tests/shopper-restore-targets.test.ts` covering changed-target stale restore (A keeps fresh wording, B gets the raw name/nameInput, genuine non-target wording and former-target move replay, `rejected: 0`, strict `buildShopperSubmissionRequest` has no A/B wording edits, and real `parseShopperSubmissionRequest` + `prepareShopperSubmission` accepts and reconstructs A fresh, B named, genuine non-target wording preserved), locked former target (fresh wording kept, move rejected, raw name applied, rejection counts with/without transform), removed former target (missing-layer move rejected, raw name applied, genuine non-target wording restored), and same prior/fresh target (raw name once, no duplicate wording edit, transforms replayed); `tests/e2e/embed-errors.spec.ts` adds a browser changed-target stale-restore case verifying the notice, unconfirmed edit step, fresh target B, former target A keeping fresh wording/defaults, exact second submission with only the A x-only move (fresh y preserved) and B raw name, no old-session resubmit, and notice clearing after success. PHP 8.3.1 and 8.0.30 `php -l` passed on all 6 example PHP files and PHP runtime tests passed 9/9 each. Offline `pnpm test` without `PHP_BIN` passed 283 total (225 pass, 58 clean skips: 49 PostgreSQL + 9 PHP, 0 failed); with `PHP_BIN` PHP 8.3.1 and explicit `TEST_DATABASE_URL` on PostgreSQL 17.12, `pnpm test` passed 283/283 (0 skipped, 0 failed) and Playwright passed 123/123 (104 existing + 19 embed). Full `pnpm check` with `PHP_BIN=C:\OSPanel\modules\PHP-8.3\PHP\php.exe` and explicit `TEST_DATABASE_URL` (DATABASE_URL unset) passed Prettier, ESLint `--max-warnings 0`, typecheck/build (including `dist/embed.html`) and all tests. The coordinator re-ran full `pnpm check` on this snapshot (283/283 Node tests, 123 Playwright tests, formatting/lint/typecheck/build passed), then ran a fresh post-fix-3 live smoke (PostgreSQL 17.12 database + migrations `001`/`002`, `pnpm service`, `examples/php-store/seed.ts`, PHP 8.3.1 built-in storefront, Playwright): desktop 1280x900 and phone 390x844 added two independent lines (ALPHA/BRAVO), editing/reconfirming one to CHARLIE left the other line ID/name/preview unchanged, and phone had no horizontal overflow; with a shared cookie jar a second PHP storefront configured as another shop (workshop-b) showed an empty scoped cart, rejected foreign-scope proxy requests with `404 {"error":"not_found"}`, rejected foreign submission attach with `404 {"ok":false,"error":"submission_not_found"}`, and left the first shop's line intact. The round-2 counts above are historical baseline. Production PHP web-server deployment, real-device/physical/workshop checks, M3.2 confirmed order-line binding/idempotent notifications, and pricing/tax/payment/fulfillment remain pending/future work.

## Confirmed order line bindings (M3.2, issue #7)

M3.2 connects authenticated store order confirmation to persistent per-shop, per-order-line bindings. The store owns price, tax, payment and fulfillment; the service binds each order line to an existing immutable shopper submission and never creates or mutates submissions, revisions, assets or sessions. Migration `003_order_line_bindings.sql` adds `order_confirmations`, `order_line_bindings` and the `shopper_submissions_binding_scope_unique` constraint. Route handling is in `server/http.ts`; pure parsing and transactional order logic are in `server/orders.ts`.

### Routes, authorization and request checks

Both routes are merchant-authenticated and shop-scoped (not variant-scoped), using the existing `Authorization: Bearer <token>` and `MERCHANT_AUTH_JSON` behavior:

- `POST /shops/:shopId/orders/:orderId/confirmation` creates or replays the order's complete line bindings.
- `GET /shops/:shopId/orders/:orderId/confirmation` reads the stored confirmation.

Path segments are URL-decoded with `decodeIdentifierSegment`; `shopId` and `orderId` must both satisfy the shared URL-safe identifier contract (1–200 ASCII `A-Z a-z 0-9 . _ ~ -`, not dot-only). Empty, malformed, traversal or dot-only segments return `400 {"error":"bad_request"}` before the method/auth handler; unrelated paths remain `404 {"error":"not_found"}`. Wrong methods return `405 {"error":"method_not_allowed"}` with `Allow: GET, POST`. On allowed methods `requireMerchant` runs next: missing/malformed/repeated/unknown tokens return `401 {"error":"unauthorized"}` with `WWW-Authenticate: Bearer`; a valid token for another shop returns `403 {"error":"forbidden"}`. All responses use the existing `sendJson` `Cache-Control: no-store` behavior.

For `POST`, after auth: `readJsonRequest` enforces `Content-Type: application/json` (`415 unsupported_media_type`), the existing 16 MiB `maxRequestBodyBytes` limit (`413 payload_too_large`) and fatal UTF-8 JSON decoding (`400 invalid_json`). Then:

1. Optional top-level `shopId` scope check happens before the schema, mirroring `assertBodyScope`: a valid URL-safe identifier differing from the path `shopId` returns `403 forbidden`; an invalid identifier falls through to `400 invalid_request`.
2. The body must be a strict JSON object with only `shopId` (optional) and `lines` (required). Unknown properties, wrong types, missing fields, malformed UUIDs, empty `lines`, more than 100 lines, invalid identifiers, NUL/ill-formed Unicode or non-URL-safe identifiers return `400 {"error":"invalid_request","issues":[{"path":"...","message":"..."}]}` (at most 50 issues, existing zod issue shape). `shopId` is validated with the shared identifier contract when present.
3. The body pool check happens after these auth/path/JSON/schema/scope checks: a valid request without a `pool` returns `503 {"error":"service_unavailable"}` before any database logic.

`lines` is a non-empty array of at most 100 strict objects with exactly these claims (no name, finish, content, preview, validity, hash or price fields are accepted):

| Field | Contract |
| --- | --- |
| `orderLineId` | URL-safe identifier, 1–200 ASCII characters from the shared contract, not dot-only and never empty. Must be unique within the request; a duplicate `orderLineId` returns `400 invalid_request` with an issue path `lines.<N>.orderLineId` for the duplicate index `N`. |
| `submissionId` | UUID (case-insensitive input). Normalized to lowercase for storage, comparison and response. |
| `sessionId` | UUID (case-insensitive input). Normalized to lowercase. |
| `variantId` | URL-safe identifier using the shared contract. |
| `revisionId` | UUID (case-insensitive input). Normalized to lowercase. |

Example request:

```json
{
  "shopId": "workshop-a",
  "lines": [
    {
      "orderLineId": "line-a",
      "submissionId": "55555555-6666-4777-8888-999999999999",
      "sessionId": "11111111-2222-4333-8444-555555555555",
      "variantId": "ring-56t",
      "revisionId": "77777777-8888-4999-8aaa-bbbbbbbbbbbb"
    }
  ]
}
```

### Verification (inside the transaction, before any write)

Every referenced submission is loaded from `shopper_submissions` scoped by `id` and the authenticated/path `shop_id`; `published_variants` pointers and current-revision content are never consulted, so already-created immutable submissions remain bindable after later publications. No write occurs until all lines verify.

- All requested lines (processed in sorted `orderLineId` order) must resolve to a submission in the path shop. An unknown submission or a submission belonging to another shop returns the same `404 {"error":"submission_not_found"}` without revealing whether the id exists elsewhere. Existence is checked for every line before field comparisons.
- Stored immutable fields are then compared against each line in sorted `orderLineId` order with deterministic field precedence: `variantId` mismatch -> `409 {"error":"variant_mismatch"}`; `sessionId` mismatch -> `409 {"error":"session_mismatch"}`; `revisionId` mismatch -> `409 {"error":"revision_mismatch"}`. UUID comparisons use canonical lowercase values; `variantId` is an exact identifier comparison.

### Idempotency, conflict semantics and concurrency

An order confirmation is the immutable complete mapping `orderLineId -> { submissionId, variantId, sessionId, revisionId }` for `(shopId, orderId)`. JSON request line order is irrelevant. Response and stored lines are sorted by `orderLineId` using JavaScript UTF-16 code-unit order (`<` / `>`), not database collation order, for cross-collation determinism.

`confirmOrder` runs in one PostgreSQL transaction (`BEGIN`, verification, claim/write or read, `COMMIT`/`ROLLBACK`) using the same `pool.connect()` pattern as `createShopperSubmission`:

1. Claim the confirmation header with `INSERT INTO order_confirmations (shop_id, order_id, confirmed_by) VALUES ($1, $2, $3) ON CONFLICT (shop_id, order_id) DO NOTHING RETURNING confirmed_by, confirmed_at`.
2. If a row was returned, insert one `order_line_bindings` row per line (sorted) and `COMMIT`; return `201` with the claimed actor/PostgreSQL timestamp and sorted lines.
3. If no row was returned (an existing confirmation or a concurrent winner committed), read the header and its bindings within the same transaction. If the line-id set differs (any addition or removal) -> `ROLLBACK` and `409 {"error":"order_conflict"}` (this line-set check has precedence over field conflicts). Otherwise compare every line in sorted `orderLineId` order; the first mismatched field -> `ROLLBACK` and `409 {"error":"order_line_conflict","orderLineId":"<id>"}`. If the entire mapping is identical -> `COMMIT` with no writes and return `200` with the **original** `confirmedBy`/`confirmedAt` and stored lines, even when the replay uses another token mapped to the same shop.
4. Any thrown error rolls back; conflicting or failed requests leave both new tables and all existing tables unchanged with no partial header or bindings.

Under concurrent identical retries, PostgreSQL's conflicting `INSERT ... DO NOTHING` waits for the winner and then sees its committed row, so exactly one request returns `201` and the rest return `200` with identical original metadata/lines. Under concurrent conflicting requests, exactly one returns `201`; the others return `409` (`order_conflict` or `order_line_conflict`), never a mixed or partial confirmation.

### Response (POST `201`, replay POST `200`, GET `200`)

```json
{
  "shopId": "workshop-a",
  "orderId": "order-123",
  "confirmedBy": "mia",
  "confirmedAt": "2026-12-25T10:11:12.000Z",
  "lines": [
    {
      "orderLineId": "line-a",
      "submissionId": "55555555-6666-4777-8888-999999999999",
      "variantId": "ring-56t",
      "sessionId": "11111111-2222-4333-8444-555555555555",
      "revisionId": "77777777-8888-4999-8aaa-bbbbbbbbbbbb"
    }
  ]
}
```

`confirmedBy` is the authenticated token `actor` that first created the confirmation; `confirmedAt` is the PostgreSQL `timestamptz` serialized as an ISO string. Lines always contain lowercase UUIDs and are sorted by `orderLineId`; there are no extra claims. `GET` returns the same shape for the stored order, or `404 {"error":"order_not_found"}` for an unknown order or an order in another shop (path shop scope; a token/path shop mismatch is still `403 forbidden`). `GET` method/auth/path checks precede the pool check; a valid `GET` without a pool returns `503 service_unavailable`.

### Error responses

| Status | JSON body | When |
| --- | --- | --- |
| `400` | `{"error":"bad_request"}` | Empty/malformed/traversal/dot-only `shopId` or `orderId` path segment. |
| `400` | `{"error":"invalid_json"}` | Malformed UTF-8 body bytes, malformed JSON or empty JSON body on POST. |
| `400` | `{"error":"invalid_request","issues":[...]}` | Strict schema failure: unknown claims, missing/extra line fields, wrong types, malformed UUIDs/identifiers, NUL/ill-formed Unicode, empty or >100 lines, invalid body `shopId`, or duplicate `orderLineId` (`lines.<N>.orderLineId`). |
| `401` | `{"error":"unauthorized"}` | Missing, malformed, repeated or unknown bearer token; includes `WWW-Authenticate: Bearer`. |
| `403` | `{"error":"forbidden"}` | Valid token for another shop, or valid body `shopId` mismatching the path (checked before schema). |
| `404` | `{"error":"submission_not_found"}` | POST references an unknown submission or one owned by another shop (indistinguishable; no write). |
| `404` | `{"error":"order_not_found"}` | GET order confirmation is missing or belongs to another shop. |
| `405` | `{"error":"method_not_allowed"}` | Method other than `POST`/`GET`; includes `Allow: GET, POST`. |
| `409` | `{"error":"variant_mismatch"}` / `{"error":"session_mismatch"}` / `{"error":"revision_mismatch"}` | A line's claim differs from the stored immutable submission field (precedence variant -> session -> revision, lines in sorted `orderLineId` order); no write. |
| `409` | `{"error":"order_conflict"}` | Existing order's line-id set differs from the request (addition or removal; checked before field conflicts); no write. |
| `409` | `{"error":"order_line_conflict","orderLineId":"<id>"}` | Line-id set matches but the first mismatched line in sorted `orderLineId` order differs; no write. |
| `413` | `{"error":"payload_too_large"}` | POST body exceeds 16 MiB. |
| `415` | `{"error":"unsupported_media_type"}` | POST missing or non-`application/json` content type. |
| `503` | `{"error":"service_unavailable"}` | Request/route checks passed but the service has no database pool. |
| `500` | `{"error":"internal_error"}` | Unexpected server/database failure; logged with safe `errorLogSummary` only, never credentials or bodies. |

### Persistence (`server/migrations/003_order_line_bindings.sql`)

Migration 003 never edits 001/002. It adds:

- `ALTER TABLE shopper_submissions ADD CONSTRAINT shopper_submissions_binding_scope_unique UNIQUE (id, shop_id, variant_id, session_id, revision_id);`
- `order_confirmations (shop_id text NOT NULL, order_id text NOT NULL, confirmed_by text NOT NULL, confirmed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (shop_id, order_id), CHECK (length(btrim(order_id)) > 0), CHECK (length(btrim(confirmed_by)) > 0), FK (shop_id) -> shops(id) ON DELETE RESTRICT)`.
- `order_line_bindings (shop_id text NOT NULL, order_id text NOT NULL, order_line_id text NOT NULL, submission_id uuid NOT NULL, variant_id text NOT NULL, session_id uuid NOT NULL, revision_id uuid NOT NULL, PRIMARY KEY (shop_id, order_id, order_line_id), CHECK (length(btrim(order_line_id)) > 0), FK (shop_id, order_id) -> order_confirmations(shop_id, order_id) ON DELETE RESTRICT, composite FK (submission_id, shop_id, variant_id, session_id, revision_id) -> shopper_submissions(id, shop_id, variant_id, session_id, revision_id) ON DELETE RESTRICT, index (submission_id, shop_id))`.
- Append-only triggers `order_confirmations_append_only` and `order_line_bindings_append_only` (`BEFORE UPDATE OR DELETE ... EXECUTE FUNCTION reject_append_only_mutation()`), rejecting UPDATE and DELETE on both tables. Foreign keys also reject cross-shop, cross-variant, cross-session and cross-revision bindings and restrict deletes of referenced rows.

### PHP example order confirmation (`examples/php-store/**`)

The PHP example adds a minimal demo `POST /order.php` endpoint, a scoped PHP-session order ID/summary and a "Confirm order (demo)" cart control. It has no checkout, pricing, tax, payment or fulfillment and remains a local demo.

- **Request:** `POST /order.php` requires `Content-Type: application/json` (`415 unsupported_media_type`), a strict JSON object body with no properties (`{}` is the only accepted body; empty/malformed JSON -> `400 invalid_json`, arrays/primitives/unknown keys -> `400 invalid_request`), a 16 KiB body cap (`413 payload_too_large`) and wrong methods -> `405 method_not_allowed` with `Allow: POST`. The handler ignores browser claims: shop/variant come from `SHOP_ID`/`VARIANT_ID` configuration, lines come from server-verified PHP-session cart lines (`orderLineId = lineId`, `submissionId`, `sessionId`, `variantId = configured VARIANT_ID`, `revisionId`).
- **Server-only token:** `MERCHANT_TOKEN` is read from the PHP process environment by `store_merchant_token()` (trimmed; blank or control-character values are unconfigured). It is never rendered in HTML/JS, stored in the PHP session, logged or forwarded by the anonymous `/api/engraving/*` proxy. Only the order handler adds `Authorization: Bearer <token>` to its server-side `POST /shops/{shopId}/orders/{orderId}/confirmation`. Missing token -> `503 {"ok":false,"error":"merchant_not_configured"}`. Empty scoped cart -> `400 {"ok":false,"error":"empty_cart"}`. The token and request/response bodies are never logged.
- **Scoped order state and session persistence:** the order id is stored under `engraving_order_v1_<sha256(SHOP_ID + NUL + VARIANT_ID)>` in the PHP session, generated as a random UUID v4 on first successful non-empty confirmation attempt and reused across retries; the last returned confirmation (including its validated exact `shopId`) is stored under `engraving_order_confirmation_v1_<sha256(...)>` and revalidated on every read against the configured `SHOP_ID`, configured variant, sent line mapping and current stored order id before display. Another shop/variant in the same browser cookie jar cannot see or replay it. After capturing cart lines, payload and order id in memory, the handler explicitly persists the session and calls `session_write_close()` (checking both the boolean result and that the session is no longer active); because `session_write_close()`/status alone do not prove durable storage under a session handler whose write callback fails, it then reopens the same session id and verifies the persisted scoped order id still equals the generated/existing order id, releasing that verification session with `session_abort()` without writing it back. Persist/close, reopen, order-id verification or lock-release failure stops with `503 {"ok":false,"error":"order_persistence_failed"}` and sends no upstream service POST. After a `200`/`201` success the handler reopens the same session id, stores the validated confirmation summary and explicitly writes/closes the session, then reopens the same session id again and verifies the durably stored normalized confirmation matches the validated response (`shopId`, `orderId`, `confirmedBy`, `confirmedAt`, sorted `lines`), releasing the verification session read-only before responding; any reopen/write/confirmation-verification/lock-release failure returns the same `503 order_persistence_failed` rather than reporting false success (the persisted order id remains, so a retry replays the same order id and the service returns `200` with one stored binding set). Upstream error paths leave the session closed without mutating it. An interruption after the service committed but before confirmation persistence therefore retries with the persisted order id and replays without duplicate bindings.
- **Upstream mapping:** the exact HTTP response from `/order.php` is:

| Condition | PHP response |
| --- | --- |
| Service `201`/`200` with a valid exact confirmation matching the configured scope and sent cart-line mapping (`shopId` must be a string exactly equal to configured `SHOP_ID`; missing/mismatched `shopId` is treated as an invalid success body -> `502 service_unavailable` with no confirmation stored) | HTTP `200` with `{"ok":true,"status":201|200,"orderId":"...","confirmedBy":"...","confirmedAt":"...","lines":[...]}` and the validated confirmation stored in the scoped PHP session; the response fields are unchanged (no `shopId` field is added). `status` is the service status (`201` first confirmation, `200` identical replay); the PHP endpoint itself returns HTTP `200`. |
| Service `409` with `order_conflict`, `order_line_conflict`, `variant_mismatch`, `session_mismatch` or `revision_mismatch` | HTTP `409` with `{"ok":false,"error":"<allowlisted code>"}` plus `"orderLineId":"<id>"` for `order_line_conflict` when it is a valid identifier; cart and previous stored confirmation stay unchanged. |
| Service `404` with `submission_not_found` | HTTP `404` with `{"ok":false,"error":"submission_not_found"}`; cart unchanged. |
| Service `401`/`403`, other service `4xx`/`5xx`, malformed or mismatched success body, network/timeout/oversize response | HTTP `502` with `{"ok":false,"error":"service_unavailable"}`; cart and previous stored confirmation unchanged. |
| Local persistence/durable-verification failure (before upstream persist/close fails or reopened session lacks/mismatches the order id; after committed success confirmation reopen/write fails or reopened stored confirmation lacks/mismatches) | HTTP `503` with `{"ok":false,"error":"order_persistence_failed"}`; no upstream request is sent in the pre-upstream case, no false success is reported post-commit, and the saved order id remains so retrying replays the same order id (`200`) without duplicate bindings. Each verification reopen uses the same session id read-only and releases via `session_abort()` without writing. |
| Local `405`/`415`/`413`/`400`/`503` | `{"ok":false,"error":"method_not_allowed"|"unsupported_media_type"|"payload_too_large"|"invalid_json"|"invalid_request"|"empty_cart"|"merchant_not_configured"|"order_persistence_failed"}` with that status (and `Allow: POST` for `405`). |

- **Cart UI:** `render.php` shows a minimal "Confirm order (demo)" button and a configured/unconfigured hint whenever the cart is non-empty (the unconfigured hint never includes the token), plus a server-rendered confirmed order summary (order id, confirmedBy, confirmedAt, lines and submission/variant/session/revision references). `store.js` posts `{}` to `/order.php` with same-origin credentials and `redirect: 'error'` without reloading or mutating the cart, then replaces the summary and shows a clear `role="alert"` error or `role="status"` result from an allowlisted error code. Editing a confirmed cart line and confirming again with the same scoped order id surfaces `409 order_line_conflict`; an unchanged retry replays success (`status: 200`); adding/removing a line surfaces `409 order_conflict`. `store.css` keeps the panel wrapping/phone-friendly with `overflow-wrap: anywhere` and no horizontal overflow.

### Reproduction steps and verification status (issue #7)

**Service reproduction.** With PostgreSQL 17, `DATABASE_URL`, `MERCHANT_AUTH_JSON` and `pnpm db:migrate` applied (fresh databases now apply `001`, `002` and `003`), create two submissions (for example via the existing shopper-session/submission flow) in one shop for the same variant, then:

```sh
# First confirmation: 201, lines sorted by orderLineId.
curl -fsS -X POST \
  -H 'Authorization: Bearer YOUR_TOKEN' \
  -H 'Content-Type: application/json' \
  --data '{"shopId":"workshop-a","lines":[{"orderLineId":"line-b","submissionId":"<submissionB>","sessionId":"<sessionB>","variantId":"ring-56t","revisionId":"<revisionB>"},{"orderLineId":"line-a","submissionId":"<submissionA>","sessionId":"<sessionA>","variantId":"ring-56t","revisionId":"<revisionA>"}]}' \
  http://127.0.0.1:3001/shops/workshop-a/orders/order-123/confirmation

# Identical replay (even with another token mapped to workshop-a): 200 with the original confirmedBy/confirmedAt.
# Same line ids but a different submission/revision: 409 order_line_conflict with orderLineId.
# Add/remove a line: 409 order_conflict.
# GET the same path: 200 stored confirmation; another shop's order: 404 order_not_found.
# Another shop's token on this path: 403 forbidden; duplicate orderLineId: 400 invalid_request; bad UUID: 400.
```

**PHP demo reproduction.** Run `pnpm build`, `pnpm db:migrate`, `pnpm service`, `examples/php-store/seed.ts` with the operator token, then serve the PHP example with `MERCHANT_TOKEN` exported for the PHP process only (`MERCHANT_TOKEN='YOUR_TOKEN' php -S 127.0.0.1:8080 -t examples/php-store/public examples/php-store/public/router.php`). Add two differently named lines, press **Confirm order (demo)** (first call reports `status: 201`, summary shown, cart unchanged), press again unchanged (replays with `status: 200` and the same `orderId`/`confirmedAt`/lines), then edit one cart line and confirm again with the same order id (409 conflict shown without reloading or changing the cart). Without `MERCHANT_TOKEN`, `/order.php` returns `503 merchant_not_configured` and the page shows the unconfigured hint without exposing any token. Production checkout/pricing/tax/payment/fulfillment and deployment remain out of scope.

**Verified locally (Test Engineer and coordinator, issue #7 fix round 1).** Test Engineer added independent coverage in `tests/server/orders.test.ts` (strict parser/schema), `tests/server/orders-http.test.ts` (auth, method `Allow: GET, POST`, path/traversal, scope, JSON/UTF-8/size, no-pool HTTP), `tests/server/orders.db.test.ts` (acceptance two same-variant lines after editing one, replay with uppercase UUIDs/reordered lines/original actor and time, concurrent identical and conflicting retries, conflict precedence and no partial writes, scope mismatches/cross-shop, bind after later publication, restart persistence), migration 003 assertions in `tests/server/migrations.test.ts`, `tests/php-store-order.test.ts` (missing/mismatched/blank token and empty cart errors, 201/replay 200 and summary, missing/mismatched success `shopId` rejected with 502, tampered stored confirmation ignored, Authorization only on the order POST, proxy never forwards Authorization, conflict/error mappings, cart/confirmation preservation, scoped shared-cookie isolation) and three `tests/e2e/php-store-order.spec.ts` browser cases (confirm/summary/conflict, missing-token hint, malformed non-JSON response parsing). Both earlier blockers (confirmation success-body `shopId` validation and `store.js` lint errors) were fixed and independently re-verified. Final counts: PHP 8.3.1 and 8.0.30 per-file `php -l` 7/7 and PHP runtime tests 15/15 each; offline `pnpm test` 307 total (237 pass, 70 clean skips: 55 PostgreSQL + 14 PHP, 0 failed); with `PHP_BIN` PHP 8.3.1 and explicit `TEST_DATABASE_URL` on PostgreSQL 17.12, full `pnpm check` passed Prettier, ESLint `--max-warnings 0`, typecheck/build, 307/307 Node tests (0 skipped, 0 failed) and 126/126 Playwright tests. The coordinator independently re-ran the same full `pnpm check` (307/307 Node, 126 Playwright) and a live smoke on a fresh PostgreSQL 17.12 database: migrations 001/002/003 applied; seed published workshop-a/ring-56t; PHP store A (server-only `MERCHANT_TOKEN`) desktop 1280x900 added ALPHA/BRAVO, edited first line to CHARLIE, Confirm order returned PHP 200 with service 201 and two sorted bindings matching CHARLIE/BRAVO; unchanged replay returned service 200 with same `orderId`/`confirmedBy`/`confirmedAt`/lines; service GET matched; editing the second line to DELTA and confirming again returned `409 order_line_conflict` with the line id while preserving cart and stored bindings; shared-cookie store B showed no first-shop confirmation and its empty-cart order POST returned `400 empty_cart`; service cross-shop checks returned 403/403/404; five concurrent identical confirmations for a fresh order returned exactly one 201 and four 200 with one `confirmedAt`; phone 390x844 added ECHO, confirmed one line and had no horizontal overflow (390/390); the token was absent from rendered HTML. Production checkout/pricing/tax/payment/fulfillment and deployment remain out of scope/pending; independent review is tracked in issue #7.

**Review round 2 (R1-01) verified (final checks).** The PHP order handler persists the scoped order id to the PHP session and explicitly calls `session_write_close()` (checked for write result and inactive state) before the upstream confirmation POST, stopping with `503 {"ok":false,"error":"order_persistence_failed"}` without calling the service if that fails; on `200`/`201` success it reopens the same session id, stores and explicitly writes/closes the validated confirmation summary before responding (`503 order_persistence_failed` if reopen/write fails while the saved order id lets a retry replay idempotently at `200`), and leaves the session closed/unchanged on upstream errors. Test Engineer added formal regressions in `tests/php-store-order.test.ts`: (1) interruption after the upstream mock commits and before response — real PHP worker is killed and restarted with the same session save dir and cookie jar, retry sends the same order id, receives `200` replay with original metadata and exactly one committed binding set, and the confirmation is stored/rendered after retry; (2) pre-upstream persistence failure via unusable session storage returns `503 order_persistence_failed` with zero upstream calls; (3) post-commit confirmation persistence failure returns `503` and later retry replays once while storing confirmation; plus Set-Cookie/no-PHP-warning/no-token assertions. Existing normal/replay/conflict/cart-preservation tests pass. Final counts on this snapshot: PHP 8.3.1 and 8.0.30 per-file `php -l` 7/7 and PHP runtime tests 18/18 each (order tests 9/9 each); offline `pnpm test` 310 total (237 pass, 73 clean skips: 55 PostgreSQL + 18 PHP, 0 failed); with `PHP_BIN` PHP 8.3.1 and explicit `TEST_DATABASE_URL` on PostgreSQL 17.12, full `pnpm check` passed Prettier, ESLint `--max-warnings 0`, typecheck/build, 310/310 Node tests (0 skipped, 0 failed) and 126/126 Playwright tests. The coordinator independently re-ran full `pnpm check` (310/310 Node, 126 Playwright) and the live PostgreSQL 17.12/seed/PHP A+B desktop/phone smoke on this snapshot (two same-variant lines after editing one, `201` bindings to CHARLIE/BRAVO, `200` replay with original metadata, `409 order_line_conflict` after editing a confirmed line preserving cart/bindings, five concurrent live retries one `201`/four `200`, cross-shop 403/403/404 and second-shop empty-cart 400, phone no overflow 390/390, token absent from HTML, no unexpected PHP/service/browser errors). The round-1 counts above are historical baseline. Independent review status is tracked in issue #7; production deployment, physical/workshop checks and pricing/tax/payment/fulfillment remain pending/future work.

**Review round 3 (R2-01) verified (final checks).** Session persistence verifies durable storage instead of trusting `session_write_close()`/status alone, which can report success even when a custom session handler's write callback fails. Pre-upstream, after explicit persist/close the handler reopens the same session id, confirms the persisted scoped order id still matches, and releases that read-only verification session via `session_abort()` without writing; persist/reopen/verify/lock-release failure returns `503 {"ok":false,"error":"order_persistence_failed"}` with zero upstream requests. Post-success, after storing and persisting the validated confirmation it reopens the same session id again, compares the normalized stored confirmation (`shopId`, `orderId`, `confirmedBy`, `confirmedAt`, sorted `lines`) with the validated response, and releases read-only before reporting success; any failure returns `503 order_persistence_failed` with no false success while the persisted order id still enables idempotent `200` replay on retry. Test Engineer added formal custom-handler regressions in `tests/php-store-order.test.ts` using `tests/fixtures/php-session-handler.php` (custom `SessionHandlerInterface` with fail-all/fail-confirmation/fail-read controls and write-callback event log): pre-upstream write/read failure returns `503 order_persistence_failed` with zero upstream calls; post-success confirmation write failure returns `503` with persisted order id and hidden summary, then retry after storage recovery sends the same order id for `200` replay with one committed binding set and stored/rendered confirmation; post-commit read/reopen failure returns `503` without false success then same-order replay; successful and replay requests invoke exactly two durable writes (pre-upstream order id and post-success confirmation) with zero writes during verification/discard; failure paths emit clean JSON, no duplicate Set-Cookie, no PHP warnings/notices/deprecations/fatals and no token leakage. Final counts on this snapshot: PHP 8.3.1 and 8.0.30 per-file `php -l` 7/7 and PHP runtime tests 21/21 each (order tests 12/12 each); offline `pnpm test` 313 total (237 pass, 76 clean skips: 55 PostgreSQL + 21 PHP, 0 failed); with `PHP_BIN` PHP 8.3.1 and explicit `TEST_DATABASE_URL` on PostgreSQL 17.12, full `pnpm check` passed Prettier, ESLint `--max-warnings 0`, typecheck/build, 313/313 Node tests (0 skipped, 0 failed) and 126/126 Playwright tests. The coordinator independently re-ran full `pnpm check` (313/313 Node, 126 Playwright) and the live PostgreSQL 17.12/seed/PHP A+B desktop/phone smoke on this snapshot (two same-variant lines after editing one, `201` bindings to CHARLIE/BRAVO, `200` replay with original metadata, `409 order_line_conflict` after editing a confirmed line preserving cart/bindings, five concurrent live retries one `201`/four `200`, cross-shop 403/403/404 and second-shop empty-cart 400, phone no overflow 390/390, token absent from HTML, no unexpected PHP/service/browser errors). The round-2 counts above are historical baseline. Independent review status is tracked in issue #7; production deployment, physical/workshop checks and pricing/tax/payment/fulfillment remain pending/future work.

## Read-only workshop order view (M4.1, issue #8)

M4.1 lets a merchant/operator inspect a confirmed order without editing or re-confirming it. The service route is read-only, shop-scoped, and evaluates every bound line against its own immutable submission and archived revision rather than the current published pointer. It adds **no migration or schema change**: migrations `001`–`003` and the append-only `order_confirmations`, `order_line_bindings`, `shopper_submissions`, `published_revisions`, `revision_assets` and `assets` rows are unchanged. Confirmed orders, submissions, revisions, sessions and assets are never inserted, updated, deleted or locked by this feature. Production file generation is not part of M4.1 and remains M4.2; this demo never generates or writes output files.

### Route, authorization and pre-database checks

`GET /shops/:shopId/orders/:orderId/workshop` is handled in `server/http.ts` and loaded by `server/workshop.ts`.

- Only `GET` is allowed; any other method returns `405 {"error":"method_not_allowed"}` with `Allow: GET` before authentication. The route ignores query strings and request bodies; a client cannot override the variant, revision, submission, finish, name or fallback through the request.
- Path segments use `decodeIdentifierSegment` and the shared URL-safe identifier contract. Empty, malformed, traversal or dot-only `/shops/` or `/orders/` segments return `400 {"error":"bad_request"}` before method/auth handling; unrelated paths remain `404 {"error":"not_found"}`. `/workshop/extra` is not a match.
- `requireMerchant` runs next: missing, malformed, repeated or unknown bearer tokens return `401 {"error":"unauthorized"}` with `WWW-Authenticate: Bearer`; a valid token whose shop differs from the path shop returns `403 {"error":"forbidden"}`.
- After path/method/auth checks, a valid request with no configured database pool returns `503 {"error":"service_unavailable"}` before any database work.
- Unknown orders and orders belonging to another shop both return `404 {"error":"order_not_found"}` without revealing whether the order exists elsewhere.
- `200 OK` responses use `sendJson` with `Cache-Control: no-store`. Unexpected database failures return `500 {"error":"internal_error"}` through the existing credential-safe logging path.
- The existing `POST`/`GET /shops/:shopId/orders/:orderId/confirmation` behavior, idempotent replay/conflict rules and JSON shapes are unchanged.

### Response shape (`200 OK`)

```json
{
  "shopId": "workshop-a",
  "orderId": "order-123",
  "confirmedBy": "mia",
  "confirmedAt": "2026-12-25T10:11:12.000Z",
  "status": "ready",
  "productionOutputAllowed": true,
  "machineReviewRequired": false,
  "lines": [
    {
      "orderLineId": "line-a",
      "submissionId": "55555555-6666-4777-8888-999999999999",
      "sessionId": "11111111-2222-4333-8444-555555555555",
      "variantId": "ring-56t",
      "revisionId": "77777777-8888-4999-8aaa-bbbbbbbbbbbb",
      "name": "ALPINE",
      "finishId": "satin",
      "finish": { "id": "satin", "name": "Satin silver", "color": "#A9B4C0" },
      "targetLayerId": "caption",
      "submissionCreatedAt": "2026-12-30T12:30:00.000Z",
      "variant": { "id": "ring-56t", "name": "PASS QUEST 56T" },
      "face": { "id": "front", "name": "Front face" },
      "revision": {
        "revisionId": "77777777-8888-4999-8aaa-bbbbbbbbbbbb",
        "publishedBy": "mia",
        "publishedAt": "2026-12-30T12:05:00.000Z",
        "contentSha256": "64 lowercase hex characters",
        "assetsSha256": "64 lowercase hex characters"
      },
      "preview": {
        "targetLayerId": "caption",
        "name": "ALPINE",
        "placement": {
          "layerId": "caption",
          "x": 1,
          "y": -85,
          "rotation": 0,
          "size": 10,
          "curved": true,
          "direction": "up",
          "radius": 85,
          "spacing": 0.4
        },
        "layers": [
          {
            "layerId": "caption",
            "type": "text",
            "paths": ["M...Z"],
            "bounds": { "x": -12.5, "y": -91, "width": 24.5, "height": 9.2 },
            "baseline": { "length": 21.4, "descent": 2.6 },
            "valid": true,
            "error": ""
          }
        ]
      },
      "itemFit": {
        "valid": true,
        "blockers": [],
        "affectedLetters": [],
        "layers": [
          {
            "layerId": "caption",
            "type": "text",
            "valid": true,
            "error": "",
            "outsideCount": 0,
            "bounds": { "x": -12.5, "y": -91, "width": 24.5, "height": 9.2 }
          }
        ]
      },
      "machineFit": { "status": "unknown", "advisory": true, "reviewRequired": false },
      "reproducible": true,
      "reproductionIssues": [],
      "productionOutputAllowed": true
    }
  ]
}
```

- `lines` is sorted by `orderLineId` using JavaScript UTF-16 code-unit order, matching the confirmation contract. UUIDs are lowercase; `variantId` and `orderLineId` keep their exact stored spelling.
- `variant` and `face` carry the stored submission's immutable identity `{ id, name }`; `revision` carries pinned-revision metadata only (never content bytes). `preview` and the item portion of `itemFit` use the same shapes as submission snapshots; `machineFit` is split out as `{ status: "unknown" | "inside" | "outside", advisory: true, reviewRequired: boolean }`.
- `reproducible` is true only when `reproductionIssues` is empty. For every line, `productionOutputAllowed` equals `reproducible`. The order's `productionOutputAllowed` is true only when there is at least one line and every line allows production output; otherwise it is false. Order `status` is `"ready"` when `productionOutputAllowed` is true, otherwise `"hold_review"`.
- `machineReviewRequired` is true iff any line has `machineFit.reviewRequired === true`. Machine fit is advisory per the product brief: unknown or a known reach conflict (`outside`, `reviewRequired: true`) does not block production or change the order's `ready` status when every line is reproducible. Per-line review state is derived from `machineFit.reviewRequired`; no duplicate per-line field is added.
- For held/unreproducible lines, stored immutable fields (`name`, `finishId`/`finish`, `targetLayerId`, `submissionCreatedAt`, `variant`, `face`, `revision`, `preview`, item portion of `itemFit`, `machineFit`) are included only when safely loaded and shape-valid; otherwise they are `null`. Held lines never return recomputed alternate geometry and never return data from another revision/current pointer. Identifiers, `reproducible`, `reproductionIssues` and the production gate are always present.

### Pure evaluation and allowlisted reason codes (`server/reproduction.ts`)

`evaluateWorkshopOrder` evaluates each line independently; a bad line never fails the whole endpoint or other lines. It returns all detected codes, deduplicated in this deterministic order:

| Order | Code | Detection rule |
| --- | --- | --- |
| 1 | `submission_missing` | The binding's `shopper_submissions` row was not found by `(id = submission_id, shop_id = path shop)`. Revision evaluation is skipped because there is no submission revision to load. |
| 2 | `submission_invalid` | Stored submission scope (`shop_id`, `variant_id`, `session_id`, `revision_id`) differs from the binding; any persisted submission text is NUL/ill-formed; content shape/parse (`parseMerchantVariant`, strict normalized `VariantContent`) or raw canonical `contentSha256` fails; finish snapshot/offered finish/content `finishId` consistency fails; stored preview/fit JSON fails the strict shape/required-field check; or the stored timestamp is malformed. Scope mismatch stops further use of that submission's data. |
| 3 | `revision_missing` | No `published_revisions` row matches `(id = submission.revision_id, shop_id, variant_id)`; archived assets/fonts/preset comparison cannot be evaluated. |
| 4 | `revision_invalid` | Archived revision identity/scope differs from the binding (`revision.revisionId.toLowerCase()` must equal the binding revision UUID and shop/variant must match) — this exact identity check runs before any archive metadata, content, maps, assets or fonts are used; archived revision metadata is malformed; stored revision content fails strict normalized shape/parse or canonical `contentSha256` digest; sealed `manifest`/`media_types` are not plain string maps with identical key sets; `assetsDigest(manifest)` does not equal `revision.assets_sha256`; or persisted revision/map text is NUL/ill-formed. |
| 5 | `archived_asset_missing` | A manifest entry has no `revision_assets` row, or its referenced content-addressed `assets` row/bytes is absent (`LEFT JOIN` yields no bytes). |
| 6 | `archived_asset_mismatch` | A `revision_assets` row has an extra name not in the manifest, a duplicate name, a digest or media type differing from the sealed maps, or a stored byte length not equal to the bytes length, or the bytes' SHA-256 differs from the sealed manifest digest. |
| 7 | `pinned_font_invalid` | Resolving the bundled font families used by the final submission content with `resolvePinnedRevisionFonts` over archived revision assets/sealed maps fails (missing/mismatched/damaged/non-WOFF font bytes or missing sealed face). |
| 8 | `preset_mismatch` | Parsed submission content differs from archived revision A in any immutable preset field: `kind`/`version`/`units`, variant/face, surface (photo, reference, boundary, exclusions, clearance), sector, markingField, fixedArt, layerOrder, finishes list (including `finishId` not offered by A), provenance/unnamedProvenance, starting entry order/id/color/type/name/permissions/caption rules and immutable drawing/SVG/text fields. Only documented shopper-mutable fields may differ, and transforms require the archived entry's permission: text wording/font/x/y/rotation/size/curved/direction/radius (font must be an offered bundled family; spacing/color/id/type immutable), drawing x/y/rotation/scale (shape/pen/name/color/id immutable), and SVG x/y/rotation/scale (paths/sourceSvg/name/color/id immutable). |
| 9 | `geometry_mismatch` | Recomputed fit (`buildFit`) or preview (`buildSubmissionPreview`) from `createShopperSession`/`validateShopperSubmission`/`createShopperSubmissionSnapshot` differs structurally/canonically from the stored `submission.fit`/`submission.preview`, or preview target/name, finish snapshot or finish/target/name/finishId consistency differs. |
| 10 | `item_fit_invalid` | Shared `validateShopperSubmission` on the final submission content with the resolved pinned fonts reports any blocker (for example blank/over-limit wording, missing/offered font, invalid finish, invalid target, no area, or outside-area geometry). |

Evaluation order per line: (1) load the confirmation header and bindings sorted by `orderLineId` code units; (2) load each binding's submission by `(id, shop_id)` and verify stored scope; (3) load the archived revision by `(submission.revision_id, shop_id, variant_id)`, its sealed maps and its `revision_assets` joined to `assets` (never `published_variants`); (4) validate revision content/maps/assets and collect asset codes; (5) validate submission content/finish/preview/fit/text; (6) compare immutable preset invariants against archived A; (7) resolve fonts from archived assets/maps for families used by final submission content; (8) recompute validation/fit/preview with the shared geometry/rules and compare against stored values; (9) compute advisory machine fit through the shared projection. A skipped stage (for example no submission) does not prevent later independent codes where safe, and no stage stops the endpoint.

The pure evaluator and shared projection are DB-free and reusable by M4.2. M4.2 must reuse `evaluateWorkshopOrder`/`evaluateWorkshopLine` (and the shared preview/fit projection) and refuse to generate production output unless the line is verified reproducible (the same gate as `productionOutputAllowed`), rechecking archived bytes rather than trusting a client or the current pointer.

### Read-only loader (`server/workshop.ts`)

`readWorkshopOrder(pool, { shopId, orderId })` performs only scoped `SELECT` statements:

1. confirmation header by `(shop_id, order_id)` (missing -> `undefined`);
2. bindings by `(shop_id, order_id)`;
3. shopper submissions by `(shop_id, id = ANY(binding submission ids))`;
4. archived `published_revisions` joined by exact `(revision_id, variant_id)` keys for scope-matched submissions;
5. `revision_assets` joined by `(revision_id, variant_id)` and `LEFT JOIN assets` on `(shop_id, asset_sha256)`.

It performs no `INSERT`/`UPDATE`/`DELETE`, no `LOCK`, no `FOR SHARE`/`FOR UPDATE`, and never names `published_variants`. Assets missing from the `assets` table become `bytes: null` so the pure evaluator reports `archived_asset_missing` rather than throwing. It does not create snapshots or mutate confirmations/submissions/revisions/assets.

### PHP workshop page (`examples/php-store/**`)

The example adds `GET /workshop.php?orderId=<uuid>` (HTML, `Cache-Control: no-store` via `store_send_html`). It is read-only and never starts a PHP session or mutates cart/order state.

- Method other than `GET` returns `405` with `Allow: GET`; missing/invalid `orderId` returns `400` error page.
- Requires server-only `MERCHANT_TOKEN` (`store_merchant_token()`); missing/unconfigured returns `503` safe error page. The token is used only in the server-side `Authorization: Bearer` header to `GET {SERVICE_URL}/shops/{SHOP_ID}/orders/{orderId}/workshop` and is never rendered, logged, stored in the session or forwarded by the browser/proxy.
- The workshop call uses a separate `STORE_MAX_WORKSHOP_RESPONSE_BYTES` cap (32 MiB) sufficient for validated previews; no client headers/cookies are forwarded and redirects are not followed.
- Upstream `404` with JSON `order_not_found` maps to a `404` error page; `401`/`403`/other upstream statuses, malformed/mismatched success bodies and network/timeout/oversize failures map to a `502` safe error page (never echoing upstream body or token).
- The response is strictly validated before rendering: `shopId` equals configured `SHOP_ID`; `orderId` is a UUID matching the lowercase-normalized query; `status` is `ready` or `hold_review`; `productionOutputAllowed`/`machineReviewRequired`/`reproducible` are booleans with the documented line/order consistency; lines are a bounded list with allowlisted `orderLineId`/UUID refs, unique order line ids and bounded/well-formed strings and finite numbers; `reproductionIssues` are unique values from the 10-code allowlist; preview/fit/machine fit shapes, revision metadata (UUID matching the line revision id, published metadata and 64-hex digests) and finish/variant/face/placement shapes are validated. Extra unvalidated data is never rendered.
- **Ready evidence gate (R1-02):** when a line is `reproducible: true`, the PHP validator requires non-null and internally consistent approved fields: `name`, `finishId`, `finish` with `finish.id === finishId`, `targetLayerId`, `submissionCreatedAt`, `variant` with `variant.id === line.variantId`, `face`, `revision` with `revision.revisionId === line.revisionId`, `preview` with `preview.targetLayerId === targetLayerId`, `preview.name === name`, `preview.placement.layerId === targetLayerId` and non-empty `preview.layers`, positive item fit (`itemFit.valid === true`, empty `blockers`, at least one fit layer), a consistent `machineFit`, and empty `reproductionIssues` (already linked to `reproducible`). Any missing/inconsistent ready evidence rejects the upstream response as `502` instead of rendering `Ready`. Held/unreproducible lines may still show validated stored fields or `null` as documented, while order-level consistency remains enforced.
- **Persisted-text domain alignment (R1-03) and review-2 follow-ups:** PHP workshop validation uses a persisted-text helper matching the service domain (valid Unicode UTF-8, no NUL; other control characters and arbitrary lengths are accepted up to the 32 MiB response cap) for `targetLayerId`, preview `targetLayerId`/`name`/placement and layer `layerId`/`error`, preview `paths` strings, fit layer `layerId`/`error`, affected-letter `layerId`/`char`/`outside`, blocker strings, submission `name` (non-blank, max 128 code points), `finishId` (non-blank, max 128 code points), finish snapshot `id`/`name`, variant/face identities (service content limits 128/256 UTF-16 code units, controls allowed) and revision metadata strings (publishedBy non-blank without control characters; publishedAt timestamp; lowercase 64-hex digests). URL-safe identifiers, UUIDs, timestamps, enumerations, finite numbers, service allowlisted blocker codes/edit-rejection reasons and exact object keys stay strict. A 4097-byte `targetLayerId` and long/control persisted strings in preview/fit fields accepted by the service are accepted by PHP while malformed UTF-8, NUL, structural violations and missing ready evidence are rejected; rendering still escapes all text and preview SVG paths, so HTML/script injection remains impossible. **ECMAScript blank semantics (R1-03 remaining):** blank checks use an explicit character class of the ECMAScript `String.prototype.trim` WhiteSpace + LineTerminator code points (U+0009, U+000A, U+000B, U+000C, U+000D, U+0020, U+00A0, U+1680, U+2000–U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF), excluding U+0085 NEL and all non-listed controls/code points; U+0085-only `finishId` is accepted (max 128 code points still enforced) while NBSP-only/whitespace-only values remain blank. **Hex-only finish swatch (R2-01):** optional finish `color` is validated with `store_is_hex_color` (`#rrggbb`) and non-hex values reject the response as `502`; rendering also guards the inline swatch with `isset($finish['color']) && store_is_hex_color($finish['color'])`, matching the service publication schema and preventing arbitrary text in inline CSS. **Complete preview paths (R2-02):** `store_render_preview_svg` renders every validated non-empty string path in order within the response budget (32 MiB workshop / 8 MiB cart) without the former 2000-path or 200000-byte silent truncation; only non-string/empty paths are skipped defensively, with bounds/viewBox/escaping safety unchanged.
- The rendered page shows the order header, status banner (`Ready` vs `Hold for review — production output disabled`), production gate, machine review flag/known reach conflict, and each line's exact escaped spelling, finish name/id/swatch, variant/face, pinned revision metadata (revision id, publishedBy, publishedAt, content/assets SHA-256), separate item fit and machine fit (`unknown`/`inside`/`outside`, advisory, reviewRequired), reproduction issues and an inert SVG preview built only from validated preview layer paths/bounds via the existing `store_render_preview_svg` (escaped paths, no photos/guides/HTML/script injection). There are no edit/delete/confirm/checkout controls or mutation forms. The confirmed order summary links to `/workshop.php?orderId=...` read-only, and the page CSS wraps long ids/hashes without horizontal overflow on phone widths.
- **Demo-only authentication caveat:** the PHP example assumes a local demo operator with `MERCHANT_TOKEN` configured in the server process. Production needs proper operator authentication/authorization (and CSRF/access logging/retention decisions) before exposing order views; the token is never sent to the browser. No M4.2 output generation is implemented.

### Verification status (issue #8)

**Fix round 2 (GPT-6.2 Sol review 2: R1-03 remaining, R2-01, R2-02) verified (final checks).** The fixes implement explicit ECMAScript `trim` blank detection (U+0085 NEL excluded so U+0085-only `finishId` is accepted while NBSP/ECMAScript-whitespace-only values remain blank and the 128-code-point limit stays enforced), restore hex-only finish color validation (`#rrggbb`) and the defensive swatch guard so non-hex colors reject as `502` and never reach inline CSS, and remove the silent 2000-path/200000-byte preview truncation so every validated non-empty path renders in order within the response budget. Test Engineer updated/added regressions in `tests/php-store-workshop.test.ts` (U+0085-only finishId accepted/rendered ready; all ECMAScript whitespace classes, 128/129 code-point boundaries, NBSP etc rejected blank; hex-only color valid swatch rendering and invalid CSS-injection/control color rejection; 2001-path SVG and >200000-byte escaped path complete/non-truncated rendering; escaping/inert/no mutation/token checks) and `tests/server/reproduction.test.ts` (service-ready 2001-path and U+0085 finish parity fixture) plus `tests/e2e/php-store-workshop.spec.ts` fixture updates; no production bug remains. Final counts on this snapshot: PHP 8.3.1 and 8.0.30 per-file `php -l` 8/8 and PHP runtime tests 31/31 each; offline `pnpm test` 351 total (260 pass, 91 clean skips: 60 PostgreSQL + 31 PHP, 0 failed); with `PHP_BIN` PHP 8.3.1 and explicit `TEST_DATABASE_URL` on PostgreSQL 17.12, full `pnpm check` passed Prettier, ESLint `--max-warnings 0`, typecheck/build, 351/351 Node tests (0 skipped, 0 failed) and 128/128 Playwright tests. Coordinator independently re-ran full `pnpm check` (351/351 Node, 128 Playwright) and fresh post-fix live smoke on PostgreSQL 17.12 (migrations `001`/`002`/`003`, service, `seed.ts` publishing A `f6666e23…`, PHP 8.3.1 stores A/B with server-only tokens, Playwright): order confirmed under A with ALPHA/BRAVO edited to CHARLIE (two sorted lines, names CHARLIE/BRAVO, unknown advisory machine fit, valid item fit, preview paths, revision A); rotated sector to 35° and published B `983a1e11…`; `published_variants` current pointer was B while workshop view still returned A lines/preview/fit/revision unchanged and no B revision leak; PHP `/workshop.php` ready page desktop 1280x900 and phone 390x844 rendered escaped names, inert SVG previews, production gate allowed, no horizontal overflow, no script tags/forms/inputs/buttons/edit controls, no token; cross-shop service calls 403/403/404, PHP B with A order safe 404 without A data; missing/invalid orderId 400 and POST 405 with `Allow: GET`. The round-1 and round-0 evidence below is historical baseline; M4.2 production file generation (must reuse shared evaluator/projection and refuse output unless verified reproducible), actual-size printing/registration and physical workshop checks remain pending, and independent issue #8 re-review status is tracked in GitHub issue #8 and not claimed as PASS here before the reviewer returns.

**Fix round 1 (GPT-6.2 Sol review 1 R1-01..R1-03) verified (final checks).** The fixes implement archive revision UUID/scope identity matching before any archive data use (`revision_invalid` hold), PHP ready-line evidence/consistency validation (`502` on null/invalid ready fields instead of rendering Ready), and PHP workshop persisted-text domain alignment (long/control persisted text without arbitrary byte caps; strict NUL/UTF-8/structural/identifier/digest/timestamp checks). Test Engineer updated/add regressions in `tests/server/reproduction.test.ts` (mismatched archive revision UUID same shop/variant -> `revision_invalid`, hold, no archive data/fonts/preview used, legitimate A still ready; other scope/identity mismatch variants), `tests/server/workshop-http.test.ts` and `tests/server/workshop.db.test.ts` (fake-pool/isolated-schema archive scope guards; DB FKs/loader SQL prevent mismatched archive rows from reaching evaluator, deterministic hold), `tests/php-store-workshop.test.ts` (4097-byte target IDs and long/control preview/fit/identity/finish/revision persisted text accepted and escaped/inert; NUL/malformed UTF-8/structural/identifier/hex/timestamp/enum violations rejected; all ready-evidence null/mismatch/invalid cases return 502 and do not render Ready; held null-field lines still render hold_review; no mutation/token leaks) and `tests/e2e/php-store-workshop.spec.ts` (preview-name fixture fix and browser checks). No production bug remains. Final counts on this snapshot: PHP 8.3.1 and 8.0.30 per-file `php -l` 8/8 and PHP runtime tests 28/28 each; offline `pnpm test` 346 total (258 pass, 88 clean skips: 60 PostgreSQL + 28 PHP, 0 failed); with `PHP_BIN` PHP 8.3.1 and explicit `TEST_DATABASE_URL` on PostgreSQL 17.12, full `pnpm check` passed Prettier, ESLint `--max-warnings 0`, typecheck/build, 346/346 Node tests (0 skipped, 0 failed) and 128/128 Playwright tests. Coordinator independently re-ran full `pnpm check` on this snapshot (346/346 Node, 128 Playwright) and fresh post-fix live smoke on PostgreSQL 17.12 (migrations `001`/`002`/`003`, service, `seed.ts` publishing A `119f445e…`, PHP 8.3.1 stores A/B with server-only tokens, Playwright): confirmed order under A with ALPHA/BRAVO edited to CHARLIE (two sorted lines, names CHARLIE/BRAVO, unknown advisory machine fit, valid item fit, preview paths, revision A); rotated sector to 35° and published B `ed2160fc…`; `published_variants` current pointer was B while workshop view still returned A lines/preview/fit/revision unchanged and no B revision leak; PHP `/workshop.php` ready page desktop 1280x900 and phone 390x844 rendered escaped names, inert SVG previews, production gate allowed, no horizontal overflow, no script tags/forms/inputs/buttons/edit controls, no token; cross-shop service calls 403/403/404, PHP B with A order safe 404 without A data; missing/invalid orderId 400 and POST 405 with `Allow: GET`. The round-0 evidence below is historical baseline; M4.2 production file generation (must reuse shared evaluator/projection and refuse output unless verified reproducible), actual-size printing/registration and physical workshop checks remain pending, and independent issue #8 re-review status is tracked in GitHub issue #8 and not claimed as PASS here before the reviewer returns.

**Verified locally at round 0 (Test Engineer and coordinator).** Test Engineer added `tests/server/reproduction.test.ts` (11 pure evaluator cases covering all ten allowlisted reason codes individually/combined in deterministic order, immutable preset invariants vs permitted shopper changes, unknown/inside/outside machine fit, raw exact spelling, font/asset/preview/fit/geometry mismatches and multi-line aggregation), `tests/server/workshop-http.test.ts` (7 auth/method/path/scope/no-pool/safe-log/no-store cases), `tests/server/workshop.db.test.ts` (4 PostgreSQL integration cases: order confirmed under A then rotated B published with workshop still showing A and current pointer B, multi-line/same-variant ordering, SELECT-only/unchanged-row and confirmation non-regression checks, unknown machine fit, known reach-conflict advisory flag, cross-shop 403/404 and unreproducible hold cases using INSERT-time/isolated-schema corruption seeding), `tests/php-store-workshop.test.ts` (5 PHP runtime cases: GET-only/orderId/token/error mappings, strict response validation, escaped ready/hold rendering, inert previews, no mutation controls/leaks) and `tests/e2e/php-store-workshop.spec.ts` (2 browser cases). No production bug was found; immutable confirmations, submissions, revisions and assets remain untouched with no migration/schema change. Final counts on this snapshot: PHP 8.3.1 and 8.0.30 per-file `php -l` 8/8 and PHP runtime tests 26/26 each; offline `pnpm test` 340 total (255 pass, 85 clean skips: 59 PostgreSQL + 26 PHP, 0 failed); with `PHP_BIN` PHP 8.3.1 and explicit `TEST_DATABASE_URL` on PostgreSQL 17.12, full `pnpm check` passed Prettier, ESLint `--max-warnings 0`, typecheck/build, 340/340 Node tests (0 skipped, 0 failed) and 128/128 Playwright tests. Coordinator re-ran full `pnpm check` on this snapshot (340/340 Node, 128 Playwright) and a fresh live PostgreSQL 17.12 smoke: seeded revision A (`40504048…`), confirmed an order under A with two lines (CHARLIE/BRAVO), verified workshop view returned `ready`/`productionOutputAllowed:true`/`machineReviewRequired:false`, sorted lines, exact stored names, unknown advisory machine fit, valid item fit, nonempty preview paths and revision A; rotated sector to 35° and published B (`76788ad3…`), confirmed `published_variants` pointed to B, and reopened workshop view showing A lines/preview/fit/revision unchanged with no B revision leaked. PHP `GET /workshop.php?orderId=…` rendered the ready page with both escaped names, two inert SVG previews and production gate allowed on desktop 1280x900 and phone 390x844 with no horizontal overflow, no script/form/input/button/edit controls and no token; cross-shop service calls returned 403/403/404, PHP B with A's order returned safe 404 without A data, missing/invalid orderId returned 400 and POST returned 405 with `Allow: GET`. M4.2 production file generation (must reuse the shared evaluator/projection and refuse output unless verified reproducible), actual-size printing/registration and physical workshop checks remain pending; independent issue #8 review is tracked in GitHub issue #8 and is not claimed as PASS here before the reviewer returns.

## Schema (`server/migrations/001_publication.sql`, `server/migrations/002_shopper_submissions.sql`, `server/migrations/003_order_line_bindings.sql`)

Migration 001 creates the tables below. Migration 002 adds `shopper_submissions` (immutable validated submissions referencing a pinned session/revision) plus the `shopper_sessions_submission_scope_unique` `(id, shop_id, variant_id, revision_id)` constraint. Migration 003 adds the `shopper_submissions_binding_scope_unique` `(id, shop_id, variant_id, session_id, revision_id)` constraint, `order_confirmations` and `order_line_bindings` (both append-only). All tables are in the default schema. Identifiers for shops and variants are caller-provided non-blank text; server-owned row identifiers are UUIDs from `gen_random_uuid()`.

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
| `shopper_sessions` | `id uuid`, pinned `(shop_id, variant_id, revision_id)`, `created_at`. Composite FK `(revision_id, shop_id, variant_id)` to `published_revisions` makes cross-shop/cross-variant/cross-revision pinning impossible. `BEFORE UPDATE` trigger rejects any change to the scope. New sessions atomically insert from the current `published_variants` pointer; existing sessions keep opening their original pinned revision. Migration 002 adds unique `(id, shop_id, variant_id, revision_id)` for submission FKs. |
| `shopper_submissions` (migration 002) | Immutable validated shopper submission: `id uuid` PK, `(shop_id, variant_id)`, `session_id`, `revision_id`, `target_layer_id` (nonempty via `shopper_submissions_target_layer_nonempty`, whitespace/long published ids allowed), `name` (exact raw spelling, 1–128 chars non-blank), `finish_id`, `finish jsonb`, `content jsonb`, `content_sha256`, `preview jsonb`, `fit jsonb`, `created_at`. Composite FK `(session_id, shop_id, variant_id, revision_id)` to `shopper_sessions` and `(revision_id, shop_id, variant_id)` to `published_revisions`; null-safe typed checks require JSON objects, `finish.id` and `content.finishId` JSON strings matching `finish_id`, 64-hex content digest and stored JSON boolean `fit.valid = true`. Append-only trigger rejects `UPDATE`/`DELETE`. References the pinned revision's assets and creates no asset rows. Migration 003 adds unique `(id, shop_id, variant_id, session_id, revision_id)` for binding FKs. |
| `order_confirmations` (migration 003) | Immutable confirmation header: `(shop_id, order_id)` primary key, non-blank `confirmed_by`/`order_id` checks, `confirmed_at timestamptz DEFAULT now()`, FK `shop_id` to `shops`. Append-only trigger `order_confirmations_append_only` rejects `UPDATE`/`DELETE`. |
| `order_line_bindings` (migration 003) | Immutable order line mapping: `(shop_id, order_id, order_line_id)` primary key, non-blank `order_line_id` check, `submission_id`/`session_id`/`revision_id` UUIDs, composite FK `(shop_id, order_id)` to `order_confirmations`, composite FK `(submission_id, shop_id, variant_id, session_id, revision_id)` to `shopper_submissions(id, shop_id, variant_id, session_id, revision_id)` (both `ON DELETE RESTRICT`), index `(submission_id, shop_id)`. Append-only trigger `order_line_bindings_append_only` rejects `UPDATE`/`DELETE`. |

## Verification and T5 status

The R2 fixed snapshot (R1-01..R1-07 and R2-01..R2-03) passes the 79-test server suite 79/79 on PostgreSQL 17.12 (47 pass and 32 clean integration skips without `TEST_DATABASE_URL`), full `pnpm check` offline (Node 193 total: 161 pass, 32 clean integration skips, 0 failed; Playwright 104 passed; format/lint/typecheck/build passed) and with explicit `TEST_DATABASE_URL` (Node 193/193, 0 skipped; Playwright 104 passed), plus fresh `pnpm db:migrate` applying `001_publication.sql` once and a second run reporting schema up to date with `schema_migrations` count 1.

**Fix round 2** implements R2-01 (content-addressed bytes separated from per-reference media type plus sealed `media_types` maps), R2-02 (raw path preservation for both origin-form and absolute-form request targets) and R2-03 documentation alignment. The schema remains migration 001, with `assets` bytes-only rows, `media_types jsonb` parent maps, `media_type` reference columns on `review_assets`/`revision_assets`, and membership/completeness triggers covering both maps. Independent R2 tests verify shared-digest generic `application/octet-stream` and later automatic `font/woff` references coexist (including changed active bundles), per-reference media types and old snapshots survive restart, assets remain bytes-only, sealed maps/triggers are enforced, raw TCP origin/absolute-form equivalence works for ordinary, encoded-dot, extra-segment and malformed/asterisk targets, and response examples/order/parent-manifest/ref-mediaType behavior matches this document.

**T5 status:** independent re-review status is tracked in GitHub issue #4 and is not claimed as PASS before the reviewer returns. Storefront embedding is now implemented as a same-origin example in issue #6 ([Storefront embedding and PHP example](#storefront-embedding-and-php-example-m31-issue-6)); confirmed order line bindings (M3.2) are implemented and locally verified in issue #7 ([Confirmed order line bindings](#confirmed-order-line-bindings-m32-issue-7)); pricing/checkout, notification delivery beyond replay and physical/workshop checks remain later milestones. Server-side shopper submission validation and outline reconstruction are implemented separately for issue #5 above.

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
