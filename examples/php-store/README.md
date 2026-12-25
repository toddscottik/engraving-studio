# PHP storefront embedding example

A small, self-contained PHP 8.x storefront for issues #6 (M3.1) and #7 (M3.2). It
serves the built `embed.html` shopper UI, proxies only the configured shop/variant
scope of the allowed anonymous shopper-session and submission routes to the
configured engraving service, verifies a submitted ID against its configured shop
and variant, attaches the verified snapshot to independent PHP-session cart lines,
and (issue #7) offers a minimal demo **Confirm order (demo)** flow that posts the
scoped cart lines to `POST /order.php` using a server-only `MERCHANT_TOKEN`. It has
no Composer dependencies and no built-in credentials.

This is a local integration example, not production authentication, pricing, tax,
payment, fulfillment or checkout. Those remain with a real store. The issue #7
order endpoint binds each cart line once to its immutable shopper submission
through the service's merchant-authenticated order confirmation route; it does not
process payment or fulfill orders. The service's anonymous shopper routes are scoped
only by URL shop, variant, session and submission IDs; those IDs act like bearer
capabilities. A production deployment should restrict/rate-limit and must not expose
a broad multi-shop proxy. This example limits its proxy to the one configured
shop/variant, but that is not a replacement for service-side merchant authentication.
`MERCHANT_TOKEN`, when configured, is used only server-side by `POST /order.php` and
is never rendered, logged, stored in the PHP session or forwarded by the anonymous
proxy.

## Requirements

- Node.js 24 and pnpm 11.25 for building the embed and the optional seed helper.
- PostgreSQL 17, `pnpm db:migrate` and `pnpm service` as described in
  [`docs/service.md`](../../docs/service.md) for the storage service.
- PHP 8.x (verified locally with PHP 8.3.1 and PHP 8.0.30) with the cURL extension
  for this example. No PHP binary is required to build the embed or run the personal
  editor.
- An operator-supplied merchant token for seeding/publishing a variant and a
  server-only `MERCHANT_TOKEN` process variable for the demo order confirmation
  endpoint. Never commit the token or put it in a browser-visible file.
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
| `MERCHANT_TOKEN` | none | Optional server-only merchant bearer token for the issue #7 demo `POST /order.php` order confirmation. Trimmed; blank or control-character values count as unconfigured. Missing token returns `503 {"ok":false,"error":"merchant_not_configured"}`. Never rendered in HTML/JS, logged, stored in the PHP session or forwarded by the anonymous proxy; only the order handler sends it as `Authorization: Bearer <token>` to the service. |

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
# PHP process to enable the issue #7 demo order confirmation endpoint; omit it to
# see the unconfigured hint and 503 merchant_not_configured response.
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

## Verification status

Separate evidence by layer; issue #7 fix-round-3 final local verification is
below and the issue #6 fix-round-3 results remain the accepted baseline:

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
  rules, HTTPS, CSP/security hardening), real-device/physical/workshop checks,
  idempotent notification delivery beyond confirmation replay, M4 workshop
  retrieval/export, and pricing, tax, payment and fulfillment.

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
7. Lint every PHP file with one command per file (PHP CLI `-l` only checks one path):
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
