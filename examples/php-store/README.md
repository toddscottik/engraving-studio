# PHP storefront embedding example

A small, self-contained PHP 8.x storefront for issue #6 (M3.1). It serves the built
`embed.html` shopper UI, proxies only the configured shop/variant scope of the
allowed anonymous shopper-session and submission routes to the configured
engraving service, verifies a submitted ID against its configured shop and variant,
and attaches the verified snapshot to independent PHP-session cart lines. It has no
Composer dependencies and no built-in credentials.

This is a local integration example, not production authentication, pricing, tax,
payment, fulfillment or order confirmation. Those remain with a real store and with
M3.2 (issue #7). The service's anonymous shopper routes are scoped only by URL shop,
variant, session and submission IDs; those IDs act like bearer capabilities. A
production deployment should restrict/rate-limit and must not expose a broad
multi-shop proxy. This example limits its proxy to the one configured shop/variant,
but that is not a replacement for service-side merchant authentication.

## Requirements

- Node.js 24 and pnpm 11.25 for building the embed and the optional seed helper.
- PostgreSQL 17, `pnpm db:migrate` and `pnpm service` as described in
  [`docs/service.md`](../../docs/service.md) for the storage service.
- PHP 8.x (verified locally with PHP 8.3.1 and PHP 8.0.30) with the cURL extension
  for this example. No PHP binary is required to build the embed or run the personal
  editor.
- An operator-supplied merchant token for seeding/publishing a variant. Never
  commit it or put it in a browser-visible file.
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

# In a third terminal: serve the storefront example.
php -S 127.0.0.1:8080 -t examples/php-store/public examples/php-store/public/router.php
```

Open `http://127.0.0.1:8080/`. If the seed helper fails, check that the service is
running, `MERCHANT_TOKEN` is configured in `MERCHANT_AUTH_JSON` for `SHOP_ID`, and
`pnpm build` produced `dist/embed.html` and `dist/assets/`. The browser always calls
the storefront's same-origin `/api/engraving` proxy; the browser never calls the
service cross-origin and the service has no CORS support.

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

## Verification status

Separate evidence by layer; fix-round-3 final results are below and earlier
round-1/2 results are historical baseline:

- **Test Engineer checks (fix round 3):** PHP 8.3.1 and PHP 8.0.30 per-file
  `php -l` passed on all 6 example PHP files and PHP runtime tests passed 9/9 on
  each version. Offline `pnpm test` without `PHP_BIN` passed 283 total (225 pass,
  58 clean skips: 49 PostgreSQL + 9 PHP, 0 failed); with `PHP_BIN` PHP 8.3.1 and
  explicit `TEST_DATABASE_URL` on PostgreSQL 17.12, `pnpm test` passed 283/283
  (0 skipped, 0 failed) and `pnpm test:e2e` passed 123/123 (104 existing + 19
  embed). Full `pnpm check` passed Prettier, ESLint `--max-warnings 0`,
  typecheck/build, all 283 Node tests and all 123 Playwright tests.
  `tests/shopper-restore-targets.test.ts` covers changed-target stale restore
  (former target keeps fresh merchant wording, fresh target gets the raw name/
  `nameInput`, former-target transforms and genuine non-target wording replay,
  `rejected: 0`, strict request has no A/B wording edits, real server
  preparation accepts and reconstructs correctly), locked/removed former-target
  and same-target cases; `tests/e2e/embed-errors.spec.ts` adds a browser
  changed-target stale-restore case (notice, unconfirmed edit step, fresh target,
  exact second submission with only the former-target x-only move and fresh y,
  no old-session resubmit, notice clearing after success). All retained round-1/2
  proxy, scoped-cart, strict-body, pinned-font secure-context, finish-ID, preview
  and hidden-iframe coverage still passes.
- **Coordinator live verification (post-fix round 3):** Fresh PostgreSQL 17.12
  database, `pnpm db:migrate` (`001_publication.sql`, `002_shopper_submissions.sql`),
  `pnpm service`, `examples/php-store/seed.ts`, PHP 8.3.1 built-in storefront and
  Playwright passed on desktop 1280x900 and phone 390x844: two names added
  independent cart lines, editing/reconfirming one left the other line
  ID/name/preview unchanged, and the phone page had no horizontal overflow. With
  a shared cookie jar, the second shop's PHP storefront showed an empty scoped
  cart, rejected foreign-scope proxy requests with `404 not_found`, rejected
  foreign submission attach with `404 submission_not_found`, and left the first
  shop's line intact. Coordinator also re-ran full `pnpm check` on this snapshot
  with PHP 8.3.1 and PostgreSQL 17.12: formatting, ESLint, typecheck/build,
  283/283 Node tests and 123/123 Playwright passed.
- **Still pending:** production PHP web-server/deployment configuration (rewrite
  rules, HTTPS, CSP/security hardening), real-device/physical checks, and M3.2
  confirmed order-line binding/idempotent notifications plus pricing, tax, payment
  and fulfillment.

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
6. Lint every PHP file with one command per file (PHP CLI `-l` only checks one path):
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
