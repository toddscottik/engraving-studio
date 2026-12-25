# PHP storefront embedding example

A small, self-contained PHP 8.x storefront for issues #6 (M3.1), #7 (M3.2), #8
(M4.1) and #9 (M4.2). It serves the built `embed.html` shopper UI, proxies only the
configured shop/variant scope of the allowed anonymous shopper-session and
submission routes to the configured engraving service, verifies a submitted ID
against its configured shop and variant, attaches the verified snapshot to
independent PHP-session cart lines, and (issue #7) offers a minimal demo **Confirm
order (demo)** flow that posts the scoped cart lines to `POST /order.php` using a
server-only `MERCHANT_TOKEN`. Issue #8 adds a read-only
`GET /workshop.php?orderId=<uuid>` workshop page that calls the service's
merchant-authenticated workshop route server-side, strictly validates the response
and renders the approved order with a ready/hold production gate, separate item and
machine fit and reproduction issues. Issue #9 (M4.2) adds server-authorized,
read-only production downloads on the same workshop route
(`GET /workshop.php?orderId=<uuid>&lineId=<id>&export=svg|pdf`) and shows download
links only for reproducible lines. It has no Composer dependencies and no built-in
credentials.

This is a local integration example, not production authentication, pricing, tax,
payment, fulfillment or checkout. Those remain with a real store. The issue #7
order endpoint binds each cart line once to its immutable shopper submission
through the service's merchant-authenticated order confirmation route; it does not
process payment or fulfill orders. The issue #8/#9 workshop page and production
downloads are a demo-only read-only operator surface: production needs real
operator authentication and authorization, and the page never edits/deletes/confirms
orders or mutates cart/session state. M4.2 output is generated only by the service
from the archived revision A for a verified reproducible line (machine fit remains
advisory), never from browser claims or the current pointer; physical printing and
workshop software/fixture verification remain separate pending checks. The
service's anonymous shopper routes are scoped only by URL shop, variant, session
and submission IDs; those IDs act like bearer capabilities. A production deployment
should restrict/rate-limit and must not expose a broad multi-shop proxy. This example
limits its proxy to the one configured shop/variant, but that is not a replacement
for service-side merchant authentication. `MERCHANT_TOKEN`, when configured, is used
only server-side by `POST /order.php`, `GET /workshop.php` and its production
downloads, and is never rendered, logged, stored in the PHP session or forwarded by
the anonymous proxy.

## Requirements

- Node.js 24 and pnpm 11.25 for building the embed and the optional seed helper.
- PostgreSQL 17, `pnpm db:migrate` and `pnpm service` as described in
  [`docs/service.md`](../../docs/service.md) for the storage service.
- PHP 8.x (verified locally with PHP 8.3.1 and PHP 8.0.30) with the cURL extension
  for this example. No PHP binary is required to build the embed or run the personal
  editor.
- An operator-supplied merchant token for seeding/publishing a variant and a
  server-only `MERCHANT_TOKEN` process variable for the demo order confirmation
  endpoint and the read-only workshop page. Never commit the token or put it in a
  browser-visible file.
- A **secure browser context (HTTPS or localhost)** for the embed. Pinned font
  authenticity is verified with Web Crypto SHA-256 (`crypto.subtle.digest`); if
  `crypto.subtle` is unavailable, the embed fails closed with an actionable
  secure-context error and cannot confirm or submit. The personal editor using the
  active editor fonts is unaffected.

## Configuration

Read from the PHP process environment. There is no `.env` loader.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SERVICE_URL` | `http://127.0.0.1:3001` | Engraving service base URL (http/https). |
| `SHOP_ID` | `workshop-a` | Storefront's configured shop scope. Also scopes the proxy and cart state. |
| `VARIANT_ID` | `ring-56t` | Storefront's configured variant scope. Also scopes the proxy and cart state. |
| `PRODUCT_NAME` | `PASS QUEST 56T chainring` | Heading shown on the product page. |
| `EMBED_DIST_DIR` | `<repo>/dist` | Built Vite output with `embed.html` and `assets/`. |
| `MERCHANT_TOKEN` | none | Optional server-only merchant bearer token for the issue #7 demo `POST /order.php` order confirmation, issue #8 read-only `GET /workshop.php` and issue #9 production export downloads. Trimmed; blank or control-character values count as unconfigured. Missing token returns `503 {"ok":false,"error":"merchant_not_configured"}` on `/order.php` and a `503` safe error page on `/workshop.php` (including export downloads). Never rendered in HTML/JS, logged, stored in the PHP session or forwarded by the anonymous proxy; only the order and workshop handlers send it as `Authorization: Bearer <token>` to their service endpoints. |

Example for the order demo (PowerShell `$env:MERCHANT_TOKEN = 'YOUR_TOKEN'` for the
PHP server process only): `MERCHANT_TOKEN='YOUR_TOKEN' php -S 127.0.0.1:8080 -t
examples/php-store/public examples/php-store/public/router.php`.

The embed itself is configured through its query string (or an optional
`window.__ENGRAVING_EMBED_CONFIG__` object):

| Key | Required | Default | Meaning |
| --- | --- | --- | --- |
| `shopId` | Yes | none | Shop identifier. |
| `variantId` | Yes | none | Variant identifier. |
| `apiBase` | No | `/api/engraving` | Same-origin proxy base path and no query/fragment. Root `/` normalizes to empty. |
| `cartUrl` | Yes | none | Same-origin cart attach/update endpoint path; may keep a query string, no fragment, must not be `/`. |
| `lineId` | No | none | Existing cart line to replace while editing. |

`apiBase` and `cartUrl` must resolve to the embed page's own origin. Ambiguous
double-leading-slash or backslash paths (for example `//shop.example/cart.php` or
`https://shop.example//evil.test/cart`) are rejected, and every embed fetch uses
`redirect: 'error'` so any redirect is rejected instead of followed. The embed
renders the pinned revision's own WOFF font assets from the session snapshot and
requires a matching SHA-256 digest computed with Web Crypto (`crypto.subtle`) before
parsing or showing them; it fails closed in an error state if required pinned fonts
are missing, mismatched, malformed or unverifiable, and never falls back to the
deployed editor font bundle. Because digest verification is mandatory, the embed
must run in a secure context (HTTPS or localhost); an insecure origin shows a
fail-closed error telling the storefront to use HTTPS or localhost and cannot
confirm or submit. This applies only to the storefront embed; the personal editor
continues to work offline with its active fonts.

## Run locally

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build

# In one terminal: start the service with your own database/auth configuration
# (see docs/service.md for DATABASE_URL, MERCHANT_AUTH_JSON and pnpm db:migrate).
pnpm service

# In a second terminal: publish one reviewed sample variant using your token.
MERCHANT_TOKEN='YOUR_TOKEN' SERVICE_URL='http://127.0.0.1:3001' \
  SHOP_ID='workshop-a' VARIANT_ID='ring-56t' \
  node --experimental-strip-types examples/php-store/seed.ts

# In a third terminal: serve the storefront example. Export MERCHANT_TOKEN to the
# PHP process to enable the issue #7 demo order confirmation endpoint, the issue
# #8 read-only workshop page and issue #9 production downloads; omit it to see the
# unconfigured hint, 503 merchant_not_configured on /order.php and a 503 error
# page on /workshop.php (page and export downloads).
MERCHANT_TOKEN='YOUR_TOKEN' php -S 127.0.0.1:8080 -t examples/php-store/public examples/php-store/public/router.php
```

Open `http://127.0.0.1:8080/`. If the seed helper fails, check that the service is
running, `MERCHANT_TOKEN` is configured in `MERCHANT_AUTH_JSON` for `SHOP_ID`, and
`pnpm build` produced `dist/embed.html` and `dist/assets/`. The browser always calls
the storefront's same-origin `/api/engraving` proxy; the browser never calls the
service cross-origin and the service has no CORS support. Order confirmation calls
`/order.php` same-origin and the PHP server calls the service server-side.

## Routes and scope

| Route | Behavior |
| --- | --- |
| `GET /`, `/index.php` | Product page with embed iframe, server-rendered cart and `?edit=<lineId>` line editing. |
| `GET /embed.html` | Built Vite embed entry (relative `./assets/...` resolve under `/assets/`). |
| `GET /assets/<name>` | Built hashed Vite assets from `dist/assets`; path-contained, MIME typed, immutable cache. |
| `POST /api/engraving/shops/:shopId/variants/:variantId/shopper-sessions` | Same-origin proxy to the service; session create. |
| `GET /api/engraving/shops/:shopId/variants/:variantId/shopper-sessions/:sessionId` | Same-origin proxy; session read. |
| `POST /api/engraving/shops/:shopId/variants/:variantId/shopper-sessions/:sessionId/submissions` | Same-origin proxy; validated submission create. |
| `GET /api/engraving/shops/:shopId/variants/:variantId/shopper-sessions/:sessionId/submissions/:submissionId` | Same-origin proxy; submission read. |
| `POST /cart.php` | Cart attach/update; verifies the submission server-side before changing the scoped PHP-session cart. |
| `POST /order.php` | Demo order confirmation; strict `{}` JSON body, server-only `MERCHANT_TOKEN`, binds all scoped cart lines to their submissions for the shop-scoped PHP-session order id and stores the returned confirmation summary. |
| `GET /workshop.php?orderId=<uuid>` | Read-only demo workshop order view; server-only `MERCHANT_TOKEN`, calls `GET /shops/{SHOP_ID}/orders/{orderId}/workshop`, strictly validates the response and renders the approved order, production gate, item/machine fit and reproduction issues, plus SVG/PDF download links only for reproducible lines. No PHP session/cart mutation. |
| `GET /workshop.php?orderId=<uuid>&lineId=<id>&export=svg\|pdf` | Read-only production download; server-only `MERCHANT_TOKEN`, calls the service export route server-side, strictly validates content type/body and streams exact SVG/PDF bytes with attachment headers, or a safe error page (400/404/409/502/503). No PHP session/cart mutation or HTML wrapping. |

The proxy parses and validates path segments and then requires the decoded
shop/variant to equal `SHOP_ID`/`VARIANT_ID` on all four routes before any upstream
request. Foreign shop or variant scopes return `404 {"error":"not_found"}` and never
reach `SERVICE_URL`. It forwards no client `Authorization`, `Cookie` or other
headers, follows no redirects, accepts only the exact routes/methods above, caps
request bodies at 2 MiB and upstream responses at 32 MiB, and returns
`502 {"error":"service_unavailable"}` on upstream failure/timeout. Invalid/traversal
routes return `400`/`404` JSON and wrong methods return `405` with `Allow`.

Cart state is namespaced by the configured shop and variant (`engraving_cart_v1_`
plus a SHA-256 hash of `SHOP_ID` and `VARIANT_ID`). Two storefronts sharing the same
browser cookie jar (cookies ignore ports) therefore cannot see or replace each
other's lines. The legacy unscoped `$_SESSION['engraving_cart']` key is deliberately
ignored and left untouched; it is never displayed or mutated by this version.

## Cart API

`POST /cart.php` accepts `application/json` with only:

```json
{ "sessionId": "<uuid>", "submissionId": "<uuid>", "lineId": "<optional existing line id>" }
```

The handler derives shop/variant from `SHOP_ID`/`VARIANT_ID`, fetches the
submission from `SERVICE_URL`, and requires exact matching scope plus a valid
successful snapshot:

- `submissionId`, `sessionId`, configured `shopId` and `variantId` match exactly;
- `fit.valid === true`, blockers empty, every fit layer valid;
- `finishId` is exact and nonempty, at most 512 UTF-8 bytes (covering the shared 128
  UTF-16 code-unit domain without mutating the exact ID), with no trim or divergent
  Unicode whitespace classification — for example U+0085 NEL or ASCII-spaced IDs
  attach when the verified snapshot authorizes them — matching `finish.id`;
- `preview.targetLayerId` resolves to exactly one target layer that is `type: 'text'`,
  `valid: true`, has at least one nonempty path string and finite bounds with
  positive width and height (so the cart always has usable target geometry);
- every preview layer is valid with nonempty path strings and finite nonnegative
  bounds when present; optional non-target layers with an empty `paths` array are
  allowed and skipped by the preview renderer.

New lines get a random UUID v4 line ID; an existing `lineId` in the current scoped
cart is replaced in place; other lines are untouched. Repeating an attach for the
same session/submission returns the existing line rather than duplicating it.
Failures leave the cart unchanged and return JSON such as
`{"ok":false,"error":"verification_failed"}`, `{"ok":false,"error":"submission_not_found"}`
or `{"ok":false,"error":"line_not_found"}`. Success returns
`200 {"ok":true,"lineId":...,"updated":...}`; the embed requires `ok: true`, a valid
`lineId`, a boolean `updated`, and for edit mode the exact configured `lineId` with
`updated: true`.

The embed posts only `{ sessionId, submissionId, lineId? }` to `cartUrl`. It never
sends a trusted name, preview, finish, variant or shop. On success the embed
notifies the parent page:

- `{ type: 'engraving:submitted', shopId, variantId, lineId, updated, sessionId, revisionId, submissionId }`
- `{ type: 'engraving:exit', shopId, variantId }`

Messages target `window.location.origin`; `public/store.js` accepts them only when
`event.origin === window.location.origin` and `event.source === iframe.contentWindow`,
then reloads on submission or hides the iframe on exit. The `hidden` attribute is
honored by explicit `.embed-frame[hidden]`/`#engraving-embed[hidden]` CSS so the
closed iframe has `display: none` and zero height while the placeholder is shown.

## Order confirmation endpoint (issue #7 demo)

`POST /order.php` is a minimal server-authorized demo of issue #7. It requires
`Content-Type: application/json`, a strict JSON object body with no properties
(`{}` is the only accepted body; empty/malformed JSON -> `400 invalid_json`,
arrays/primitives/unknown keys -> `400 invalid_request`), a 16 KiB body cap
(`413 payload_too_large`) and `POST` only (`405` with `Allow: POST`). It reads
shop/variant from `SHOP_ID`/`VARIANT_ID` and lines from the server-verified scoped
PHP-session cart only: the client never supplies shop, variant, submission,
session, revision, name, finish, price or validity claims.

Ordering of checks: method, content type, strict `{}` body, server-only token
configuration, scoped cart loaded from the PHP session, empty cart check, order id,
then service POST. Missing `MERCHANT_TOKEN` returns
`503 {"ok":false,"error":"merchant_not_configured"}`; an empty scoped cart returns
`400 {"ok":false,"error":"empty_cart"}`. The order id is generated as a random UUID
v4 on first use and stored in the PHP session under
`engraving_order_v1_<sha256(SHOP_ID + NUL + VARIANT_ID)>` so retries reuse it and
another shop/variant sharing a cookie jar cannot see or replay it. The last
returned confirmation (including its validated exact `shopId`) is stored under
`engraving_order_confirmation_v1_<sha256(SHOP_ID + NUL + VARIANT_ID)>` and
revalidated on every read against the configured `SHOP_ID`, configured variant,
sent line mapping and stored order id before display.

Session persistence and durable verification around the network call: after the
cart lines, payload, `expectedById` and scoped order id are captured in memory, the
handler explicitly persists the PHP session and calls `session_write_close()`,
checking both its boolean result and that the session is no longer active. Because
`session_write_close()`/status alone do not prove durable storage under a custom
session handler whose write callback fails, the handler then reopens the same
session id and verifies the persisted scoped order id still equals the generated or
existing order id (the read-only verification session is released with
`session_abort()`, never written back). If persist/close, reopen, verification or
lock release fails, it stops with `503 {"ok":false,"error":"order_persistence_failed"}`
and sends no upstream request. The PHP session lock is therefore released during
the network request. After a `200`/`201` service success, the handler reopens the
same session id, stores the validated confirmation summary, writes/closes the
session, then reopens the same session id again and verifies the durably stored
confirmation matches the validated response (`shopId`, `orderId`, `confirmedBy`,
`confirmedAt` and sorted `lines`), releasing that verification session read-only
before returning success. If any reopen, write, confirmation verification or lock
release fails it returns `503 {"ok":false,"error":"order_persistence_failed"}`
instead of claiming success (the persisted order id remains, so a retry replays the
same order id and the service returns `200` without duplicating bindings). Upstream
error paths do not mutate the session and return the mapped response with the
session closed. An interruption after the service committed but before the PHP
worker persisted the confirmation still retries with the same persisted order id
and receives a `200` replay with one stored binding set.

The handler sends `POST {SERVICE_URL}/shops/{SHOP_ID}/orders/{orderId}/confirmation`
with `Content-Type: application/json`, `{"shopId": SHOP_ID, "lines": [...]}` (each
line has `orderLineId = cart lineId`, `submissionId`, `sessionId`,
`variantId = VARIANT_ID`, `revisionId` from that verified cart line) and
`Authorization: Bearer <MERCHANT_TOKEN>` server-side only. No browser headers,
cookies or client authorization are forwarded; the token and bodies are never
logged or stored in the PHP session. The anonymous `/api/engraving/*` proxy never
sends `Authorization`, even when `MERCHANT_TOKEN` is set.

| Condition | `/order.php` HTTP response |
| --- | --- |
| Service `201`/`200` with valid exact confirmation matching configured scope and sent cart-line mapping (`shopId` must be a string exactly equal to configured `SHOP_ID`; missing/mismatched `shopId` becomes `502 service_unavailable` with no confirmation stored) | HTTP `200` `{"ok":true,"status":201|200,"orderId":"...","confirmedBy":"...","confirmedAt":"...","lines":[...]}` and validated confirmation stored in the scoped PHP session; response fields are unchanged. `status` is the service status (`201` first confirmation, `200` identical replay); the PHP endpoint itself returns HTTP `200`. |
| Service `409` with `order_conflict`, `order_line_conflict`, `variant_mismatch`, `session_mismatch` or `revision_mismatch` | HTTP `409` `{"ok":false,"error":"<allowlisted code>"}` plus `"orderLineId":"<id>"` for `order_line_conflict` when it is a valid identifier; cart and previously stored confirmation stay unchanged. |
| Service `404` with `submission_not_found` | HTTP `404` `{"ok":false,"error":"submission_not_found"}`; cart unchanged. |
| Service `401`/`403`, any other service `4xx`/`5xx`, malformed/mismatched success body, network/timeout/oversize response | HTTP `502` `{"ok":false,"error":"service_unavailable"}`; cart and previous stored confirmation stay unchanged. |
| Local persistence/durable-verification failure (before upstream: persist/close fails or reopened session is missing/mismatched order id; after committed success: confirmation reopen/write fails or reopened stored confirmation is missing/mismatched) | HTTP `503` `{"ok":false,"error":"order_persistence_failed"}`; the pre-upstream failure sends no service request and the post-success failure reports no false success while leaving the persisted order id so retrying replays the same order id (`200`) without duplicate bindings. Verification reopens the same session id read-only and releases it without writing. |
| Local validation/configuration errors | `405 method_not_allowed` (+ `Allow: POST`), `415 unsupported_media_type`, `413 payload_too_large`, `400 invalid_json`, `400 invalid_request`, `400 empty_cart`, `503 merchant_not_configured`, `503 order_persistence_failed`, `500 internal_error`; JSON body `{"ok":false,"error":"<code>"}`. |

The product page shows a minimal **Confirm order (demo)** button and a
configured/unconfigured hint whenever the cart is non-empty, plus a
server-rendered confirmed order summary (order id, confirmedBy, confirmedAt, lines
and submission/variant/session/revision refs). `public/store.js` posts `{}` to
`/order.php` same-origin with `credentials: 'same-origin'`, `cache: 'no-store'` and
`redirect: 'error'`, updates the summary/status/`role="alert"` error without
reloading the cart, and never puts arbitrary server text into HTML. Editing a
confirmed cart line and confirming again with the same scoped order id surfaces
`409 order_line_conflict`; an unchanged retry replays success (`status: 200` with
the original `orderId`/`confirmedAt`/lines); adding/removing a cart line surfaces
`409 order_conflict`. The panel wraps with `overflow-wrap: anywhere` for phone
widths without horizontal overflow. No pricing, tax, payment or fulfillment exists.

After confirmation the summary also links to the read-only workshop view
(`/workshop.php?orderId=<uuid>`), and the stored order id can be passed directly to
`/workshop.php` without opening or changing the cart.

## Workshop order view (issue #8, M4.1)

`GET /workshop.php?orderId=<uuid>` is a read-only demo operator page for a
confirmed order. It never starts a PHP session, never reads or mutates cart/order
state and exposes no edit, delete, confirm, checkout or production-output controls.

- **Method and query:** only `GET` is allowed; other methods return `405` with
  `Allow: GET` and a safe error page. Missing or invalid `orderId` (must be a UUID)
  returns a `400` error page. Query values are normalized to lowercase only for
  UUID comparison; the upstream path uses the configured `SHOP_ID` and that
  normalized order id.
- **Server-only token:** `MERCHANT_TOKEN` is read by `store_merchant_token()` in the
  PHP process environment. Missing/blank/control-character values return a `503`
  safe error page. The token is sent only as `Authorization: Bearer <token>` on the
  server-side `GET {SERVICE_URL}/shops/{SHOP_ID}/orders/{orderId}/workshop` request
  (no client headers/cookies forwarded, no redirects followed) with a separate
  32 MiB `STORE_MAX_WORKSHOP_RESPONSE_BYTES` cap. It is never rendered in HTML/JS,
  logged, stored in the PHP session or exposed through the anonymous proxy.
- **Strict response validation and ready evidence:** before rendering, `src/workshop.php` requires
  `shopId === SHOP_ID`, UUID `orderId` matching the lowercase-normalized query,
  `status` in `ready`/`hold_review`, boolean `productionOutputAllowed`,
  `machineReviewRequired`, line `reproducible`/`productionOutputAllowed` with the
  documented consistency (`status === ready` iff production allowed iff every line
  reproduces, and `machineReviewRequired` matching line `machineFit.reviewRequired`),
  a bounded nonempty `lines` list with allowlisted `orderLineId`, UUID refs, unique
  order line ids, bounded/well-formed strings and finite numbers, validated finish,
  variant/face, pinned revision metadata (revision UUID matching the line),
  placement/preview layers, item fit and separate machine fit shapes, and
  `reproductionIssues` using only the 10-code service allowlist. **Ready-line
  evidence (R1-02):** when a line is `reproducible: true`, the validator also
  requires non-null and internally consistent `name`, `finishId`, `finish`
  (`finish.id === finishId`), `targetLayerId`, `submissionCreatedAt`, `variant`
  (`variant.id === line.variantId`), `face`, `revision`
  (`revision.revisionId === line.revisionId`), `preview` (`targetLayerId`/`name`/
  `placement.layerId` matching and non-empty `layers`), `itemFit`
  (`valid === true`, empty `blockers`, at least one layer), consistent `machineFit`
  and empty `reproductionIssues`; missing or inconsistent ready evidence returns a
  `502` safe error page instead of rendering Ready. Held/unreproducible lines keep
  the documented allowed null/best-effort stored fields. Unvalidated response data
  is never rendered.
- **Archive identity (R1-01):** the service evaluator requires the archived revision's `revisionId` (case-insensitive canonical UUID) plus shop and variant to equal the line binding before using any archive metadata, content, maps, assets or fonts; an identity mismatch emits `revision_invalid`, derives nothing from that archive and holds the order (`reproducible: false`, `productionOutputAllowed: false`, `hold_review`).
- **Persisted-text domain alignment (R1-03):** workshop persisted text follows the
  service domain (valid Unicode UTF-8, no NUL; control characters other than NUL
  and long values are accepted up to the 32 MiB response cap) for `targetLayerId`,
  preview target/name/placement and layer `layerId`/`error`, preview `paths`
  strings, fit layer `layerId`/`error`, affected-letter `layerId`/`char`/`outside`,
  blocker strings, submission `name` (non-blank, max 128 code points), `finishId`
  (non-blank, max 128 code points), finish snapshot `id`/`name`, variant/face
  identities (service content limits 128/256 UTF-16 code units) and revision
  metadata strings (non-blank no-control `publishedBy`, timestamp, lowercase
  64-hex digests). URL-safe identifiers, UUIDs, timestamps, enumerations, finite
  numbers, service allowlisted blocker/edit-rejection codes and exact object keys
  remain strict. A 4097-byte `targetLayerId` and long/control persisted strings in
  preview/fit fields accepted by the service are therefore accepted, while
  malformed UTF-8, NUL, structural violations and missing ready evidence are
  rejected; all rendered text and preview SVG paths remain escaped. **Blank
  detection (round 2):** `store_workshop_is_blank` uses the explicit ECMAScript
  `String.prototype.trim` WhiteSpace + LineTerminator set (`U+0009`, `U+000A`,
  `U+000B`, `U+000C`, `U+000D`, `U+0020`, `U+00A0`, `U+1680`,
  `U+2000`–`U+200A`, `U+2028`, `U+2029`, `U+202F`, `U+205F`, `U+3000`, `U+FEFF`)
  everywhere blank checks run, explicitly excluding U+0085 NEL and all other
  controls/non-listed code points; a service-valid U+0085-only `finishId` is
  accepted while NBSP-only/whitespace-only values remain blank.
- **Finish color swatch guard (R2-01):** optional finish `color` is validated with
  `store_is_hex_color` (`#rrggbb`) and non-hex colors reject the upstream response
  as a safe `502`; the renderer also defensively emits the inline background swatch
  only for `isset($finish['color']) && store_is_hex_color($finish['color'])`, so
  arbitrary text can never reach inline CSS. This matches the service finish
  publication schema (optional `#rrggbb` color).
- **Complete preview rendering (R2-02):** `store_render_preview_svg` renders every
  validated non-empty string path in order within the response budget (32 MiB for
  workshop, 8 MiB for cart); the former 2000-path and 200000-byte per-path silent
  truncation caps are removed, and only non-string/empty paths are defensively
  skipped. Bounds/viewBox/escaping and untrusted-input safety are unchanged.
- **Rendering:** the escaped, phone-friendly page shows the order id, `shopId`,
  `confirmedBy`/`confirmedAt`, a status banner (`Ready` or `Hold for review —
  production output disabled`) with the production gate, a machine-review flag /
  known reach conflict notice, and each line's exact escaped spelling, finish
  name/id/swatch, variant/face, target layer, pinned revision id/publisher/time/
  content and asset SHA-256 metadata, item fit, separate machine fit (`unknown` /
  `inside` / `outside`, advisory, reviewRequired), reproduction issues and an inert
  SVG preview built only from all validated preview layer paths/bounds via the
  existing escaped `store_render_preview_svg` (no photos, guides, HTML or scripts;
  complete output without path count/length truncation). Long ids and hashes wrap
  with `overflow-wrap: anywhere` and a single-column phone layout.
- **Upstream mapping and secrecy:** upstream `404` with JSON `order_not_found`
  renders a `404` error page; upstream `401`/`403`/other statuses, malformed or
  inconsistent success bodies and network/timeout/oversize failures render a `502`
  safe error page. Upstream response bodies and the token are never echoed or
  logged. Local `405`/`400`/`503` use the same safe error-page style.
- **Demo-only authentication caveat:** this endpoint demonstrates the workshop view
  with a single server-side merchant token and no operator login. Production needs
  proper operator authentication/authorization (and deployment hardening such as
  HTTPS/CSP/access logging) before exposing it. M4.2 production downloads are
  implemented below and reuse the service's verified reproduction evaluator; output
  is refused unless the line is verified reproducible.

## Production order downloads (issue #9, M4.2)

`GET /workshop.php?orderId=<uuid>&lineId=<id>&export=svg|pdf` is a read-only
production download route on the same workshop handler. It never starts a PHP
session, mutates cart/order state or exposes browser claims.

- **Method and query validation:** only `GET` (`405` with `Allow: GET` and a safe
  error page otherwise). `orderId` must be a UUID. If `lineId` or `export` is
  present both are required: `lineId` must satisfy the shared URL-safe identifier
  contract (1–200 chars `A-Za-z0-9._~-`, not dot-only) and `export` must be exactly
  `svg` or `pdf`; invalid/missing values return a `400` safe error page before any
  service call. Extra/unknown query parameters are ignored.
- **Server-only token and service call:** `MERCHANT_TOKEN` is read server-side and
  missing/blank/control values return a `503` safe error page. The handler calls
  `GET {SERVICE_URL}/shops/{SHOP_ID}/orders/{orderId}/lines/{lineId}/artwork.svg`
  or `.../placement.pdf` with only the server-side `Authorization: Bearer <token>`
  header (no browser headers/cookies, no redirects) and the 32 MiB
  `STORE_MAX_EXPORT_RESPONSE_BYTES` cap. The token is never rendered, logged, stored
  in the PHP session or forwarded by the anonymous proxy.
- **Strict success validation and headers:** a successful service `200` must have
  exact expected `Content-Type` (`image/svg+xml; charset=utf-8` or
  `application/pdf`) and a valid body (SVG non-empty valid UTF-8 starting `<svg`
  and ending `</svg>` without NUL; PDF non-empty starting `%PDF-` with `%%EOF`
  near the end). The exact bytes are streamed with that `Content-Type`,
  `Content-Disposition: attachment; filename="<safe ASCII>"` (sanitized from
  `orderId`/`lineId`, capped/collapsed to safe filename characters, no quotes/
  slashes/CRLF), exact `Content-Length`, `Cache-Control: no-store` and
  `X-Content-Type-Options: nosniff`. Binary PDF/SVG bytes are never wrapped in HTML
  or altered.
- **Error mapping (safe error pages, never upstream bodies/tokens):** service `404`
  with JSON `order_not_found` or `line_not_found` -> `404`; service `409` with JSON
  `reproduction_failed` or `export_failed` -> `409` explaining production output is
  blocked with no bytes; `401`/`403`/other statuses (including `413`/`500`),
  malformed/mismatched success bodies, upstream oversize/network/timeout failures
  -> `502`. Local `400`/`405`/`503` use the same safe error-page style.
- **Workshop page links:** on the read-only workshop page, reproducible lines with
  production output allowed show **Download SVG artwork** and **Download placement
  PDF (1:1)** links with `data-export-link="svg"`/`data-export-link="pdf"` pointing
  to the URL-encoded `orderId`/`lineId`/`export` query. Unreproducible/held lines
  show a held note (`data-export-held="true"`) and no download links. Existing
  read-only, escaping, inert preview, no-mutation and token-secrecy guarantees are
  unchanged; export links wrap on phone widths without horizontal overflow.
- **Server-side archived photo handling (service):** deterministic placement PDFs
  validate archived raster bytes before embedding. Baseline sequential JPEGs are
  validated with bounds-safe SOI/SOF0/DQT/DHT/DRI/SOS parsing (canonical Huffman
  tables, components/sampling/quantization refs, baseline spectral params) and
  actual entropy-coded Huffman MCU/block decoding through restart markers, byte
  alignment and EOI; header-only/truncated/corrupt/browser-undecodable baseline
  JPEGs are rejected as `409 export_failed` with no bytes (mapped by PHP to its
  `409` safe error page). JPEG modes outside the bounded validator (progressive
  SOF2, arithmetic/lossless/hierarchical, DAC or partial/multiple scans) are
  classified as unsupported-but-bounded and safely omit only the raster background
  (`decodeArchivedPhoto -> null`) rather than passing unproven bytes to pdf-lib.
  PNG requires signature/IHDR/chunk bounds/CRC, PLTE presence/length for palette
  images before IDAT, contiguous IDAT chunks, nonempty IDAT+IEND, and bounded pure
  zlib/DEFLATE validation of the full compressed stream before `embedPng`: RFC1950
  header/FCHECK/FDICT/CINFO, RFC1951 stored/fixed/dynamic blocks with canonical
  Huffman decoding and exhaustion guards, exact non-interlaced/Adam7 expected
  scanline byte count, row filter type 0–4, streaming Adler-32, and no trailing
  bytes. Incomplete/truncated/invalid/corrupt static PNG streams (including an
  incomplete 40×20 scanline stream) are rejected as `Archived PNG` errors ->
  `409 export_failed` with no bytes before pdf-lib's synchronous decoder/allocation;
  animated PNG chunks (`acTL`/`fcTL`/`fdAT`) are still rejected early before CRC/
  decode/embedding/allocation. The deterministic PDF path also validates directly
  supplied `options.photo` bytes via `verifyPlacementPhoto`, so unvalidated bytes
  never reach `embedPng`/`embedJpg`.
  JPEG APP1 EXIF Orientation (tag `0x0112`, values 1–8, default 1) and PNG `eXIf`
  orientation map raw JPEG/PNG raster bytes by PDF affine transform into the
  archived browser-oriented photo box and registration geometry; raw pixel
  dimensions must match archived oriented `surface.photo.width`/`height` (swapped
  for orientations 5–8). `maxPlacementPhotoPixels = 16_777_216` and
  `maxPlacementPhotoDimension = 8192` are enforced from the header scan before
  `embedPng`/`embedJpg` pixel allocation. WebP or undecodable data-URL photo
  patterns still omit only the raster background with the documented border/targets
  fallback; normal under-budget photos stay deterministic. The `413
  export_too_large` branch remains pending end-to-end verification.
- **Demo-only caveat and pending checks:** same single server-side token and demo
  authentication caveat as the workshop page. Production output is generated from
  archived revision A only for verified reproducible lines (machine fit remains
  advisory); deterministic SVG/PDF digital checks do not replace **pending**
  workshop-software import, actual-size print/100 mm bar measurement and
  real-variant/fixture registration checks.

## Verification status

**Issue #9 fix round 3 (review 3 R3-01): verified locally (final checks).** Fix round 3 adds bounded pure static-PNG zlib/DEFLATE validation in `src/export/deflate.ts` called by `inspectPng` before `embedPng`: RFC1950 header/FCHECK/FDICT/CINFO, RFC1951 stored/fixed/dynamic block inflate with canonical Huffman decoding and input/output exhaustion guards, bounded 32 KiB sliding window without retaining full output, exact non-interlaced/Adam7 expected scanline byte count, row filter type 0–4 validation, streaming Adler-32 trailer check, no trailing bytes, PLTE presence/length for palette and chunk-order/contiguous-IDAT checks. Incomplete/truncated/invalid/corrupt static PNG streams (including an incomplete 40×20 stream that previously produced a PDF) now throw `Archived PNG` errors -> safe `409 export_failed` with no bytes/attachment before pdf-lib's synchronous decoder/allocation; normal valid static RGB/RGBA/grayscale/16-bit/palette/Adam7/eXIf/ancillary/multiple-IDAT PNGs including `chainring.png` remain deterministic with unchanged raw bytes/orientation/PDF behavior, and JPEG baseline/omission, APNG early rejection, limits and PHP `409 export_failed` mapping remain unchanged. PHP `/workshop.php` mapping stays `service 409 export_failed -> PHP 409 safe error page` with no bytes. Test Engineer added R3-01 regressions only under `tests/**` (new `tests/order-export-r3.test.ts`, extended PNG fixture builder): Sol-style incomplete 40×20 PNG rejection, invalid DEFLATE/Adler-32/PLTE/IDAT/filter/chunk cases, over-budget header rejection before inflate, APNG early rejection, valid RGB/RGBA/grayscale/palette/16-bit/Adam7/stored/fixed/dynamic/multi-IDAT/eXIf matrix embedding, `chainring.png`/`blank.png` validation, HTTP safe `409 export_failed` with no bytes/attachment and PHP safe `409` mapping. Final counts: PHP 8.3.1/8.0.30 `php -l` 8/8 and runtime 35/35 each; offline `pnpm test` 382 total (285 pass, 97 clean skips: 62 PostgreSQL + 35 PHP, 0 failed); full `pnpm check` with PHP 8.3.1 + explicit PostgreSQL 17.12 `TEST_DATABASE_URL` passed Prettier/ESLint/typecheck/build, 382/382 Node tests and 130/130 Playwright tests. Coordinator re-ran full `pnpm check` and a fresh live PostgreSQL 17.12/service/seed A revision `e806d40b…`/order `50079346…`/PHP A+B smoke: SVG 3731 bytes/PDF 37533 bytes (A3 297×420 mm, fixed 2000 metadata) deterministic; PHP exact service bytes; rotated B `c7ec6ae7…` published while service/PHP exports stayed byte-identical to A and workshop view A unchanged; cross-shop 403/403/404, PHP B safe 404, invalid query 400, POST 405 Allow GET, desktop/phone 390×844 links/no overflow. The round-0/fix-round-1/fix-round-2 verification records below are historical baseline; fix-round-2 counts 377 Node / 130 Playwright and live smoke ids belong to snapshot e90a7c70, fix-round-1 counts 374 Node/129 Playwright belong to b4b724e5, and fix-round-3 final evidence above governs this snapshot; the `413 export_too_large` branch remains pending end-to-end verification and physical checks remain pending.

**Issue #9 fix round 2 (review 2 R2-01..R2-02): verified locally on historical snapshot e90a7c70 (historical baseline superseded by fix-round-3 verification above).** Fix round 2 adds bounded baseline sequential JPEG validation (DQT/DHT canonical tables, SOF0 sampling/quantization refs, DRI/SOS baseline params, Huffman entropy MCU/block decoding through restart markers/byte alignment to EOI), explicit safe omission (`decodeArchivedPhoto -> null`, raster background omitted only) for unsupported-but-bounded JPEG modes (progressive, arithmetic/lossless/hierarchical, partial/multiple scans), early APNG (`acTL`/`fcTL`/`fdAT`) rejection before embed/allocation with `Archived PNG` errors -> `409 export_failed`, and `verifyPlacementPhoto` guarding direct deterministic `placementPdf` `options.photo` callers. PHP `/workshop.php` mapping remains `service 409 export_failed -> PHP 409 safe error page` with no bytes. Test Engineer added regressions only under `tests/**`, replacing the old synthetic `makeJpeg` fixture with a genuinely browser-decodable baseline sequential JPEG generator and covering fake/table-less/invalid-entropy/restart JPEG rejection, progressive/multi-scan/arithmetic safe raster omission, direct `options.photo` guards, animated PNG early rejection before CRC/decode, static multi-IDAT/ancillary/eXIf PNG acceptance, HTTP `409 export_failed` and progressive `200` fallback, and a Chromium browser decode probe. Final counts on historical snapshot e90a7c70: PHP 8.3.1/8.0.30 `php -l` 8/8 and runtime 35/35 each; offline `pnpm test` 377 total (280 pass, 97 clean skips: 62 PostgreSQL + 35 PHP, 0 failed); full `pnpm check` with PHP 8.3.1 + explicit PostgreSQL 17.12 `TEST_DATABASE_URL` passed Prettier/ESLint/typecheck/build, 377/377 Node tests and 130/130 Playwright tests. Coordinator re-ran full `pnpm check` and a fresh live PostgreSQL 17.12/service/seed A (`fd1fac78…`, order `b991ffaf…`)/PHP A+B smoke: SVG 3731 bytes/PDF 37533 bytes (A3 297×420 mm, fixed 2000 metadata) deterministic; PHP exact service bytes; rotated B `0616442f…` published while service/PHP exports stayed byte-identical to A and workshop view A unchanged; cross-shop 403/403/404, PHP B safe 404, invalid query 400, POST 405 Allow GET, desktop/phone 390×844 links/no overflow. Round-0 and fix-round-1 records below are historical baseline (fix-round-1 374 Node/129 Playwright/PHP 35/35 counts belong to snapshot b4b724e5); the `413 export_too_large` branch remains pending end-to-end verification and physical checks remain pending.

**Issue #9 fix round 1 (review 1 R1-01..R1-03): verified locally on historical snapshot b4b724e5 (historical baseline superseded by fix-round-2 verification above).** Fix round 1 adds pure PNG/JPEG structure validation, EXIF orientation 1–8 mapping and oriented-dimension checks, and pre-embed pixel/dimension budget limits in the service photo path; PHP `/workshop.php` error mapping stays `service 409 export_failed -> PHP 409 safe error page` with no bytes. Test Engineer added regressions only under `tests/**`: JPEG little/big-endian APP1 and PNG eXIf orientation fixtures covering 1–8 including rotations/reflections/transposes with PDF affine/ExtGState inspection, dimension mismatch, header-only/truncated/missing-EOI/corrupt-CRC rejection, over-budget huge-header tiny fixtures rejected before embedding, safe `409 export_failed` with no bytes/attachment on the route, normal-photo determinism, and PHP 409 mapping. Final verification: PHP 8.3.1 and 8.0.30 per-file `php -l` 8/8 and PHP runtime tests 35/35 each; offline `pnpm test` 374 total (277 pass, 97 clean skips: 62 PostgreSQL + 35 PHP, 0 failed); full `pnpm check` with PHP 8.3.1 + explicit PostgreSQL 17.12 `TEST_DATABASE_URL` passed Prettier, ESLint `--max-warnings 0`, typecheck/build, 374/374 Node tests (0 skipped) and 129/129 Playwright tests. Coordinator independently re-ran full `pnpm check` and a fresh live PostgreSQL 17.12/migrations 001-003/service/seed A (`ce1dde66…`)/PHP A+B smoke: order under A exported SVG 3731 bytes and PDF 37533 bytes (A3 297×420 mm, fixed 2000 metadata, deterministic); PHP downloads matched exact service bytes; after rotating sector to 35° and publishing B (`cd793e0a…`, DB current pointer B), service/PHP exports stayed byte-identical to A and the workshop view still showed A unchanged; cross-shop 403/403/404, PHP B safe 404, invalid/missing query 400, wrong method 405 Allow GET, phone 390×844 links visible/no overflow. The `413 export_too_large` branch remains documented but not exercised end-to-end (verified >32 MiB fixture impractical); physical checks remain pending; independent re-review is tracked in issue #9 and not claimed as PASS here.

**Issue #9 (M4.2) round-0 verified locally (historical baseline before fix round 1).** The workshop
export route, deterministic monochrome SVG/1:1 placement PDF generators,
reproduction gate, strict content-type/body validation, exact-byte attachment
headers, safe error mapping and reproducible-line-only download links are
implemented and verified. PHP 8.3.1/8.0.30 per-file `php -l` 8/8 and PHP runtime
tests 35/35 each; offline `pnpm test` 368 total (271 pass, 97 clean skips: 62
PostgreSQL + 35 PHP, 0 failed); full `pnpm check` with PHP 8.3.1 + explicit
PostgreSQL 17.12 `TEST_DATABASE_URL` passed Prettier, ESLint
`--max-warnings 0`, typecheck/build, 368/368 Node tests (0 skipped) and 129/129
Playwright tests. Coverage includes pure deterministic export/18×3 mm mark at
X=12,Y=-85/four bolt targets/100 mm scale bar/finish-color independence,
PNG/JPEG/WebP photo handling, corrupt-image `409 export_failed`, every
reproduction issue blocking output, HTTP auth/method/path/404/409/413 headers,
PostgreSQL A-then-rotated-B byte identity/restart/no-mutation/cross-shop, PHP
download streaming/error pages/link allowlist and browser downloads. Coordinator
re-ran full `pnpm check` and a fresh live PostgreSQL 17.12/service/seed/PHP A+B
smoke: order under A exported SVG 3731 bytes and PDF 37533 bytes (A3 297×420 mm,
fixed 2000 metadata, deterministic); PHP downloads matched exact service bytes;
after rotating sector to 35° and publishing B, `published_variants` pointed to B
while service/PHP exports stayed byte-identical to A and the workshop view still
showed A; cross-shop 403/403/404, PHP B safe 404, invalid/missing query 400,
wrong method 405 Allow GET, phone 390×844 links visible/no overflow. M4.1 tests
were updated to allow only safe read-only export anchors. Issue #9 independent
review is tracked in GitHub issue #9 and not claimed as PASS here before the
reviewer returns. The 413 `export_too_large` branch is covered by code review but
not end-to-end (a verified >32 MiB fixture is impractical). Physical/workshop
pre-production checks (laser-software import, actual-size print and 100 mm bar,
real-variant/fixture registration) remain **PENDING** separate checks. The M4.1
history below is preserved as historical baseline.

**Fix round 2 (review findings R1-03 remaining, R2-01, R2-02) verified locally.**
The explicit ECMAScript trim blank set (U+0085 NEL excluded, so U+0085-only
`finishId` passes while NBSP/ECMAScript-whitespace-only values stay blank), the
hex-only finish color validation and defensive swatch guard, and complete preview
rendering without the 2000-path/200000-byte truncation caps are implemented and
verified. Test Engineer added regressions for U+0085 finish acceptance vs every
ECMAScript whitespace finishId rejection (128/129 code-point boundaries), hex-only
finish color/CSS-injection/control rejection with valid swatch rendering, 2001-path
SVG and >200000-byte complete escaped path rendering, and a service-ready
2001-path/U+0085 parity fixture. Final counts on this snapshot: PHP 8.3.1 and
8.0.30 per-file `php -l` 8/8 and PHP runtime tests 31/31 each; offline `pnpm test`
351 total (260 pass, 91 clean skips: 60 PostgreSQL + 31 PHP, 0 failed); with
PHP_BIN 8.3.1 + explicit `TEST_DATABASE_URL` on PostgreSQL 17.12, full `pnpm check`
passed Prettier, ESLint `--max-warnings 0`, typecheck/build, 351/351 Node tests
(0 skipped) and 128/128 Playwright tests. Coordinator re-ran full `pnpm check` and
a fresh live PostgreSQL+service+PHP order-under-A-then-rotated-B desktop/phone
smoke (A `f6666e23…` confirmed order with two lines, B `983a1e11…` current pointer
B, workshop view still A unchanged, unknown machine fit, PHP ready page no
overflow/no edit controls/no token, cross-shop 403/403/404 and safe PHP B 404).
Independent issue #8 re-review is tracked in issue #8 and not claimed as PASS here
before the reviewer returns.

**Fix round 1 (review findings R1-01..R1-03) verified locally (historical).** The archive
revision UUID/scope match before archive use (R1-01), PHP ready-line
evidence/consistency gate returning `502` on missing or inconsistent ready fields
(R1-02) and PHP persisted-text validation aligned with the service domain without
arbitrary byte caps or control-character rejection (R1-03) are implemented.
Test Engineer added regressions across pure evaluator, HTTP/DB loader guard, PHP
workshop runtime and browser tests (all ten reason codes, archive UUID/scope
mismatch holds, ready-evidence null/mismatch/invalid 502s, held null-field lines,
4097-byte/long/control target/preview/fit persisted text accepted and escaped/
inert, NUL/malformed UTF-8/structural/ID/digest/timestamp/enum violations
rejected). Final counts on this snapshot: PHP 8.3.1 and 8.0.30 per-file `php -l`
8/8 and PHP runtime tests 28/28 each; offline `pnpm test` 346 total (258 pass, 88
clean skips: 60 PostgreSQL + 28 PHP, 0 failed); with PHP_BIN 8.3.1 + explicit
`TEST_DATABASE_URL` on PostgreSQL 17.12, full `pnpm check` passed Prettier,
ESLint `--max-warnings 0`, typecheck/build, 346/346 Node tests (0 skipped) and
128/128 Playwright tests. Coordinator re-ran full `pnpm check` and a fresh live
PostgreSQL+service+PHP order-under-A-then-rotated-B desktop/phone smoke (A
`119f445e…` confirmed order with two lines, B `ed2160fc…` current pointer B,
workshop view still A unchanged, unknown machine fit, PHP ready page no overflow/
no edit controls/no token, cross-shop 403/403/404 and safe PHP B 404). Independent
issue #8 re-review is tracked in issue #8 and not claimed as PASS here before the
reviewer returns.

Separate evidence by layer; issue #8 round-1 results are above and the round-0
issue #8 results below (with issue #7 fix-round-3 baseline) are historical:

- **Test Engineer checks (issue #8, round 0 historical):** PHP 8.3.1 and PHP 8.0.30 per-file
  `php -l` passed on all 8 example PHP files and PHP runtime tests passed 26/26
  on each version. Offline `pnpm test` without `PHP_BIN` passed 340 total (255
  pass, 85 clean skips: 59 PostgreSQL + 26 PHP, 0 failed); with `PHP_BIN` PHP
  8.3.1 and explicit `TEST_DATABASE_URL` on PostgreSQL 17.12, full `pnpm check`
  passed Prettier, ESLint `--max-warnings 0`, typecheck/build, all 340 Node
  tests (0 skipped, 0 failed) and all 128 Playwright tests. Coverage includes
  `tests/server/reproduction.test.ts` (11 pure evaluator cases: all ten
  allowlisted reason codes individually/combined in deterministic order,
  immutable preset invariants vs permitted shopper changes, unknown/inside/
  outside machine fit, raw spelling, fonts/assets/preview/fit/geometry
  mismatches, multi-line aggregation), `workshop-http.test.ts` (7 auth/method/
  path/scope/no-pool/safe-log/no-store checks), `workshop.db.test.ts` (4
  PostgreSQL cases: order under A then publish rotated B showing A unchanged
  with current pointer B, multi-line/same-variant ordering, read-only SQL/
  unchanged rows and confirmation behavior, unknown machine fit, known reach
  conflict advisory, cross-shop 403/404, unreproducible hold cases with
  INSERT-time/isolated-schema corruption seeding), `php-store-workshop.test.ts`
  (5 PHP runtime cases: GET-only/orderId/token/error mappings, strict response
  validation, escaped readiness/hold rendering, inert previews and no mutation
  controls/leaks) and two `tests/e2e/php-store-workshop.spec.ts` browser cases.
  No production bug was found. Immutable confirmations/submissions/revisions/
  assets are untouched and no migration/schema was added.
- **Coordinator live verification (issue #8, round 0 historical):** Fresh PostgreSQL 17.12 database
  with migrations `001`/`002`/`003`, `pnpm service`, `examples/php-store/seed.ts`
  publishing revision A (`40504048…`), PHP 8.3.1 built-in storefront A
  (`workshop-a`) and B (`workshop-b`) with server-only `MERCHANT_TOKEN`, and
  Playwright: added ALPHA/BRAVO, edited first to CHARLIE, confirmed order under
  A; service workshop view returned `ready`, `productionOutputAllowed:true`,
  `machineReviewRequired:false`, two sorted lines with exact stored names,
  unknown advisory machine fit, item fit valid, nonempty preview paths and
  revision A. Then rotated the sector to 35° and published revision B
  (`76788ad3…`), confirmed `published_variants` pointed to B, and reopened the
  workshop view: status/lines/preview/fit/revision remained identical to A and
  no B revision leaked. PHP `GET /workshop.php?orderId=…` rendered the ready
  page with both escaped names, two inert SVG previews and production gate
  allowed on desktop 1280x900 and phone 390x844 with no horizontal overflow;
  the page includes no script tags, forms/inputs/buttons or edit controls and
  no token. Cross-shop service calls returned 403/403/404; PHP B with A's order
  returned a safe 404 page without A data; missing/invalid orderId returned 400
  and POST returned 405 with `Allow: GET`. Coordinator re-ran full `pnpm check`
  on this tree with PHP 8.3.1 and PostgreSQL 17.12: formatting, ESLint,
  typecheck/build, 340/340 Node tests and 128/128 Playwright passed. Issue #8
  independent review is tracked in GitHub issue #8 and is not claimed as PASS
  here before the reviewer returns.
- **Test Engineer checks (issue #7, fix round 3):** PHP 8.3.1 and PHP 8.0.30
  per-file `php -l` passed on all 7 example PHP files and PHP runtime tests passed
  21/21 on each version (order tests 12/12 each). Offline `pnpm test` without
  `PHP_BIN` passed 313 total (237 pass, 76 clean skips: 55 PostgreSQL + 21 PHP,
  0 failed); with `PHP_BIN` PHP 8.3.1 and explicit `TEST_DATABASE_URL` on
  PostgreSQL 17.12, full `pnpm check` passed Prettier, ESLint
  `--max-warnings 0`, typecheck/build, all 313 Node tests (0 skipped, 0 failed)
  and all 126 Playwright tests. Coverage includes `tests/server/orders.test.ts`
  (strict parser/schema), `orders-http.test.ts` (auth, method `Allow: GET, POST`,
  path/traversal, scope, JSON/UTF-8/size, no-pool), `orders.db.test.ts` (two
  same-variant lines after editing one, replay with uppercase UUIDs/reordered
  lines/original actor and time, concurrent identical and conflicting retries,
  conflict precedence and no partial writes, scope mismatches/cross-shop, bind
  after later publication, restart persistence), migration 003
  constraints/append-only expectations in `migrations.test.ts`, and
  `tests/php-store-order.test.ts` (success 201/replay 200 and summary,
  missing/mismatched/blank token, empty cart, missing/mismatched success shopId
  -> 502, tampered stored confirmation ignored, Authorization only on the order
  POST, proxy never forwards Authorization, conflict/error mappings,
  cart/confirmation preservation, scoped shared-cookie isolation, formal R1-01
  regressions: order id persisted on disk before upstream POST with PHP worker
  killed after mock commit and restarted with the same session store and cookie
  jar, retry reuses same order id for `200` replay with exactly one binding set
  and stored/rendered confirmation; pre-upstream persistence failure returns
  `503 order_persistence_failed` with zero upstream calls; post-commit
  confirmation persistence failure returns `503` then retry replays once and
  stores confirmation; no duplicate Set-Cookie or PHP warnings; and formal R2-01
  regressions using `tests/fixtures/php-session-handler.php`, a custom
  `SessionHandlerInterface` whose write callback fails after open/reopen or whose
  read fails: pre-upstream write/read failure returns `503 order_persistence_failed`
  with zero upstream calls; post-success confirmation write failure returns `503`
  with persisted order id and hidden summary, then retry replays same order id
  with one binding set; post-commit read/reopen failure returns `503` without
  false success then same-order replay; exact write-callback counts are 2 per
  successful/replay request with no verification/discard writes, plus
  no-duplicate-Set-Cookie/warning/token-secrecy checks). Three
  `tests/e2e/php-store-order.spec.ts` browser cases cover confirm/summary/
  conflict, missing-token hint and malformed non-JSON response parsing. Both
  earlier blockers (confirmation success-body shopId validation and `store.js`
  lint errors), reviewer R1-01 and reviewer R2-01 are fixed and independently
  re-verified.
- **Coordinator live verification (issue #7, post-fix round 3):** Fresh
  PostgreSQL 17.12 database with migrations `001`, `002` and `003`, `pnpm service`,
  `examples/php-store/seed.ts`, PHP 8.3.1 built-in storefronts A (`workshop-a`)
  and B (`workshop-b`) with Playwright passed on desktop 1280x900 and phone
  390x844: desktop added ALPHA and BRAVO independent lines, edited the first to
  CHARLIE, **Confirm order (demo)** returned PHP 200 with service `201` and two
  sorted bindings matching the CHARLIE/BRAVO submissions; unchanged replay
  returned service `200` with the same `orderId`/`confirmedBy`/`confirmedAt`/lines;
  service GET matched the stored binding; editing the second line to DELTA and
  confirming again returned `409 order_line_conflict` with the conflicting line
  id while preserving cart and stored bindings; shared-cookie shop B showed no
  first-shop confirmation and its empty-cart order request returned
  `400 empty_cart`; cross-shop service checks returned `403`/`403`/`404`; five
  concurrent identical confirmations for a fresh order returned exactly one `201`
  and four `200` with one `confirmedAt`; phone added ECHO, confirmed one line and
  had no horizontal overflow (390/390). The merchant token stayed server-only and
  never appeared in rendered HTML. The coordinator also re-ran full `pnpm check`
  on this tree with PHP 8.3.1 and PostgreSQL 17.12: formatting, ESLint,
  typecheck/build, 313/313 Node tests and 126/126 Playwright passed. Issue #7
  independent review is tracked in GitHub issue #7 and is not claimed as PASS
  here before the reviewer returns.
- **Still pending:** production PHP web-server/deployment configuration (rewrite
  rules, HTTPS, CSP/security hardening, production operator authentication for the
  workshop/export view), physical/workshop pre-production checks (laser-software
  import, actual-size print/100 mm bar/18 × 3 mm mark measurement, real-variant/
  fixture registration), independent issue #9 review, idempotent notification
  delivery beyond confirmation replay, and pricing, tax, payment and fulfillment.

## Manual verification

1. On desktop and a phone-width viewport, add two different names for the same
   variant. Verify both independent cart lines show their own server-returned name,
   finish and preview.
2. Choose **Edit and reconfirm** on one line, enter a new name, review and confirm.
   Verify only that line changes and the other line is untouched.
3. Make the submission or cart request fail; verify the shopper's entered details
   remain visible/editable and can be retried. On a cart-attach failure the retry
   should reuse the validated submission ID instead of creating another.
4. Trigger `409 revision_stale` by republishing a new revision while the embed is
   open, then submit. Verify the visible stale notice, restored permitted input in
   the unconfirmed edit step, and that a fresh preview/review/confirmation is
   required before retrying. If loading the fresh session fails, retrying must only
   try the fresh session and must never POST to the old stale session again. Fields
   the shopper never changed should keep the new revision's defaults. If the fresh
   revision changes which existing caption is the guided target, verify the raw name
   appears only on the fresh target and the former target keeps the fresh merchant
   wording (with its permitted transforms restored and genuine non-target wording
   preserved).
5. Try editing or attaching with a line/submission/session from another shop,
   variant or shopper session; verify the proxy returns
   `404 {"error":"not_found"}` for foreign scopes without an upstream request and
   the cart returns `submission_not_found`/`verification_failed`/`line_not_found`
   with no cart change. Visit two storefront configs in the same browser profile and
   verify each sees only its own cart and cannot edit the other's line ID.
6. Issue #7 order demo: with `MERCHANT_TOKEN` exported only to the PHP server
   process, add two differently named lines, press **Confirm order (demo)** and
   verify the confirmed order summary appears (order id, confirmedBy, confirmedAt,
   both line ids and submission/variant/session/revision refs) with the cart lines
   unchanged and `status: 201` in the response. Press it again unchanged and verify
   replay with the same order id/time and `status: 200`. Edit one confirmed line via
   the embed, attach it, then press confirm again and verify `409 order_conflict` or
   `order_line_conflict` is shown without reloading/clearing the cart. Check the
   page HTML/JS and server log never contain the token, and that `/api/engraving/*`
   requests carry no `Authorization` header. Restart the PHP server without
   `MERCHANT_TOKEN` and verify the unconfigured hint and
   `503 {"ok":false,"error":"merchant_not_configured"}`. With an empty cart and a
   configured token, verify `400 {"ok":false,"error":"empty_cart"}`; wrong method
   returns `405` + `Allow: POST`, wrong content type `415`, invalid/non-`{}` body
   `400`.
7. Issue #8 workshop view: after confirming an order, open the read-only link in
   the confirmed order summary (or `/workshop.php?orderId=<uuid>`). Verify the
   escaped Ready/Hold banner, production gate, machine-review flag, each line's
   exact spelling/finish/variant/face/pinned revision metadata/item fit/separate
   machine fit/reproduction issues and inert preview, with no edit/delete/confirm
   or checkout controls. Republish a different revision after confirmation and
   reload the workshop page; it must still show the order's archived revision and
   reproduce it, not the new current revision. Verify no token appears in HTML or
   logs and `/api/engraving/*` still sends no `Authorization`. With the token
   removed, verify the `503` safe error page; with a bad/missing `orderId` verify
   `400`; with `POST` verify `405` + `Allow: GET`; with an unknown order verify
   `404`; and with the service stopped verify `502` with no upstream body leaked.
   Check desktop and phone widths have no horizontal overflow.
8. Issue #9 production downloads: open the read-only workshop page for an order with
   a reproducible line and verify **Download SVG artwork** / **Download placement
   PDF (1:1)** links appear (`data-export-link="svg"`/`"pdf"`) and point to
   `/workshop.php?orderId=<uuid>&lineId=<id>&export=svg|pdf`; download both and
   verify the SVG is dimensioned monochrome black artwork with only engraving paths
   (no photo/finish color/guides), the PDF is a 1:1 placement sheet with four
   targets, origin cross, artwork and 100 mm scale bar, and the response headers
   carry the exact content type, `Content-Disposition: attachment; filename="..."`
   safe ASCII filename, `Content-Length`, `Cache-Control: no-store` and
   `X-Content-Type-Options: nosniff`. Check a held/unreproducible line shows only
   the held note and no download links, and a direct export query for it returns a
   `409` safe error page with no file bytes. Verify a bad/missing `orderId`,
   `lineId` or `export` returns `400`, a wrong method `405` + `Allow: GET`, missing
   `MERCHANT_TOKEN` `503`, an unknown order/line `404`, service `409`/other errors
   map safely (`409`/`502`) without leaking upstream bodies or token, and no PHP
   session cookie is set. Confirm deterministic PDFs are byte-identical across two
   downloads and republishing a new revision after confirmation does not change
   the archived line's exports. For fix round 1, also verify a valid EXIF-oriented
   (for example Orientation 6) archived JPEG matches the browser-oriented photo box
   and registration targets, a header-only/truncated/corrupt PNG or JPEG and a
   dims-mismatched or over-budget (over 16,777,216 pixels or 8192 px longest side)
   archived photo return `409 export_failed` without bytes, and a normal orientation-1
   photo remains deterministic. For fix round 2, also verify a genuinely
   browser-decodable baseline JPEG embeds deterministically while the old synthetic
   fake-scan JPEG is rejected/omitted, progressive/unsupported JPEG modes omit only
   the raster background without handing bytes to pdf-lib, an animated PNG
   (`acTL`/`fcTL`/`fdAT`) returns `409 export_failed` early before embed/allocation,
   and direct `placementPdf` `options.photo` bytes are validated before
   `embedPng`/`embedJpg`. For fix round 3, also verify an incomplete 40×20 static
   PNG (valid chunks/CRC/EOI structure but short/incomplete DEFLATE scanlines), bad
   Adler-32, extra output bytes, invalid filter type or invalid DEFLATE block is
   rejected as `409 export_failed` without PDF bytes/attachment before pdf-lib, while
   valid static RGB/RGBA/grayscale/16-bit/palette/Adam7/eXIf/ancillary/multiple-IDAT
   PNGs including `chainring.png` embed deterministically with unchanged behavior and
   animated PNG/JPEG behavior is unchanged. The pre-existing M4.1 workshop tests were
   updated to allow only these safe read-only export anchors while still forbidding
   edit/mutation controls, and M4.2 PHP/browser download regressions were added.
9. Lint every PHP file with one command per file (PHP CLI `-l` only checks one path):
   POSIX shell:

   ```sh
   for f in examples/php-store/src/*.php examples/php-store/public/router.php; do
     php -l "$f" || exit 1
   done
   ```

   PowerShell:

   ```powershell
   Get-ChildItem examples/php-store/src/*.php, examples/php-store/public/router.php |
     ForEach-Object { & php -l $_.FullName; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } }
   ```

   Then verify the proxy rejects traversal, foreign scopes, unexpected methods/routes,
   oversized bodies and non-JSON uploads as documented, and that the closed iframe
   computes to `display: none` after exit.
