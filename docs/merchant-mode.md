# Merchant mode · Proposed pilot

**First outcome.** A workshop publishes a curved name on one chainring variant. A shopper changes the name on a phone, sees whether every letter fits and adds the design to a cart. The operator opens the order after the preset has changed and still gets the exact design the shopper approved.

Start with one product face, one allowed region, multiple exclusions and one storefront. Use the existing [personal editor](first-milestone.md) for authoring and the [product brief](product.md) for physical units, calibration and exports. Personal projects must keep working locally without a merchant account, backend or machine profile.

**Current progress.** Local preset authoring and the isolated shopper preview are implemented. The optional TypeScript/PostgreSQL [service](service.md) implements merchant-authenticated review recording, server-side publication eligibility, immutable publication and pinned revision retrieval with versioned assets including bundled fonts, anonymous shopper sessions pinned to a shop, variant and revision, and anonymous server-side shopper submission validation/outline reconstruction from the pinned revision with pinned WOFF font resolution, stale-session rejection and immutable submission storage. **M3.1 (issue #6)** adds a same-origin storefront embed entry (`embed.html`, `src/embed/**`) that runs the same `GuidedShopper` UI against a storefront proxy, a pure strict submission-request builder and stale-revision restore, plus a self-contained PHP 8.x storefront example (`examples/php-store/**`) with a configured-scope same-origin proxy, shop+variant-scoped PHP-session cart, server-side submission verification and independent cart-line edit/reconfirm. The service has no CORS and direct cross-origin browser use is unsupported. PHP 8.3/8.0 lint/runtime tests (9/9 runtime each), full `pnpm check` with PHP/PostgreSQL (283 Node tests / 123 Playwright), and a post-fix-round-3 live local PHP+service+PostgreSQL desktop/phone browser smoke (two cart lines, edit/reconfirm one leaving the other unchanged, phone no overflow, cross-shop scope rejection and scoped cart isolation) passed for fix round 3. Pinned-font SHA-256 verification is mandatory and requires an HTTPS or localhost secure context (otherwise the embed fails closed and cannot confirm or submit); stale restore is component-aware so untouched move/bend components keep fresh defaults, excludes both prior and fresh guided target captions from non-target wording replay (raw name once on fresh target, former target keeps fresh wording, permitted transforms and genuine non-target wording preserved), only actual rule rejections count in `rejected`, and the stale notice clears after successful cart attach. M3.2 confirmed order-line binding/idempotent notifications, pricing/tax/payment/fulfillment, production storefront deployment and physical workshop checks remain proposed or pending.

## Pilot requirements

- **Review each variant.** A merchant can copy an existing design into a new draft. Before publishing, check the origin and usable surface against the selected part, then preview the design as a shopper.
- **Protect the layout.** Let merchants decide which edits each layer allows. For a curved name, start with wording changes only so the caption follows the approved arc.
- **Keep the inscription intact.** Show exactly where a letter or stroke crosses a boundary. Keep the draft editable and block submission until the whole mark fits. Never clip the artwork to make it fit.
- **Preserve the approved order.** Give operators read-only access to the submitted revision. Later corrections should create a separate revision and require shopper approval for visible changes.
- **Keep pricing in the storefront.** The workshop receives a dimensioned SVG and a placement PDF. Test the physical setup before automating machine output.

## First customer experience

Open the product page with the lettering already curved and positioned. Show the name field, permitted font and finish choices, a large item preview and the cart action. Hide unavailable controls. Start with a required blank name and a clearly marked example that cannot be ordered accidentally.

If a name crosses an edge, highlight the affected letters and offer a remedy the shopper can use. For wording-only personalization, suggest a shorter name. If movement is allowed, offer to restore the starting position without losing the wording. Preserve input on a failed submission. Show the final spelling, finish and placement before confirmation.

| Setting | Merchant controls | Shopper default |
| --- | --- | --- |
| Photo, calibration, boundaries, clearance and machine field | Fixed for the published revision | View only |
| Starting caption | Required wording, font list, finishes, length and optional edits | Change wording only |
| Placement | Enable move, rotate, resize or bend separately per layer | Locked |
| Fixed artwork | Decide which artwork is engraved. Keep photo and guides separate. | Cannot move, delete or replace |
| New artwork | Later, allow drawings, signatures or SVG uploads per preset | Off |

Use bundled fonts for the pilot so the server can reproduce glyphs. Store the chosen finish with the order and show it to the operator. Preview color does not select laser settings. Keep the existing monochrome SVG for a single finish per order.

## Implementation sequence

### M1 · Author and preview locally

**Depends on** personal tasks 01–06 and 09. No storefront or database required.

Separate the merchant's editable draft from a snapshot used by customer preview. Store the variant, template, starting layers, permissions and allowed choices together. Keep the original reference, calibration points and dimension sources together. Require a calibrated, nonempty region and a valid example before publication. Use the same customer component and edit rules for preview and the eventual embed.

**Demonstrate** the [chainring example](../references/chainring/template.json) with a nominal 110 mm bolt circle, merchant-chosen 70–100 mm sector and initial 85 mm caption radius. Enable caption rotation. Rotate the caption while the sector stays fixed. Switch to wording only and verify that drag, keyboard shortcuts and undo cannot move the caption or alter the template. Exit preview and confirm the draft is unchanged.

### M2 · Publish a preset and validate submissions

**Depends on** M1 and personal tasks 03, 05 and 06.

The optional TypeScript service and PostgreSQL migrations now store immutable published revisions with versioned assets, enforce merchant authorization by shop/server-side review eligibility, open anonymous shopper sessions pinned to a shop, variant and revision, and validate anonymous shopper submissions against the session's pinned revision. Publishing changes which revision new sessions pin while prior revisions remain reproducible. Server validation reconstructs the design from the pinned preset plus strict permitted shopper edits, resolves bundled WOFF faces from the pinned revision's own assets, reconstructs unclipped outlines and fixed artwork, enforces the shared shopper rules and full item fit, records advisory machine reach (unknown or known conflict flagged for review), rejects stale sessions with a `409 revision_stale` and no write, and stores immutable submissions referencing the pinned revision assets; the service APIs are not yet wired into the browser editor. Client callers must preserve shopper input on stale/failed submission and require a fresh session preview and confirmation before retrying. Storefront order binding, cart/pricing integration, embedding and physical workshop checks remain proposed.

Accept only permitted shopper edits when submission validation is implemented. Rebuild the design from the published preset on the server, including text outlines, reuse the editor's millimetre geometry checks, and ignore client claims about validity. Save a submitted revision only after validation succeeds. If the preset changed while the shopper was editing, preserve their text and require a fresh preview and confirmation before submission. The local preview and the optional service's pinned revision snapshots remain usable without an account or machine profile.

**Demonstrate** a long name crossing the inner arc, then a short name that fits. On a wider test region, check a thick stroke crossing a circular exclusion. Verify browser and server agree. Reject forged changes to a locked transform, finish or variant. A missing machine profile reports unknown and permits an otherwise valid design. Keep machine reach advisory in the pilot and flag known conflicts for workshop review.

### M3 · Connect one storefront

**Depends on** M2.

**M3.1 · Embed and cart example (issue #6, implemented and verified locally).** Provide a small embedded editor (`embed.html`, `src/embed/**`) and the anonymous HTTP API usable by a PHP store. The storefront opens a session pinned to a configured product variant; the editor returns a submitted design ID; the storefront re-fetches that ID from the service and verifies the shop, variant, session and successful snapshot before attaching the server-returned preview/finish/name and IDs to a PHP-session cart line. The PHP example (`examples/php-store/**`) serves the embed, proxies only the configured shop/variant scope of the allowed anonymous session/submission routes same-origin (no CORS; foreign scopes return `404 not_found` without an upstream request), scopes cart state by configured shop+variant and replaces only the matching `lineId` when editing/reconfirming one line. The embed renders the pinned revision's own WOFF font assets and fails closed if unavailable instead of falling back to the active editor bundle. Submission and cart errors preserve input; `409 revision_stale` marks the old session so it is never resubmitted, opens a fresh pinned session, and replays only the move/bend components the shopper actually changed relative to the prior pinned baseline while untouched components keep the new revision's defaults; `rejected` counts only actual shared-rule rejections (unchanged values are skipped), and the stale notice clears after successful attach. Pricing, tax, payment and fulfillment stay outside this example. Pinned WOFF fonts are verified with mandatory Web Crypto SHA-256 in a secure HTTPS/localhost context and fail closed otherwise. PHP 8.3/8.0 `php -l` and runtime contract tests (9/9 each), full `pnpm check` with PHP/PostgreSQL (283 Node tests / 123 Playwright), and a post-fix-round-3 live local PHP+service+PostgreSQL desktop/phone browser smoke (two lines, edit/reconfirm one leaving the other unchanged, phone no overflow, cross-shop proxy/cart rejection, scoped cart isolation) passed. Stale restore excludes both the prior and fresh guided target captions from non-target wording replay so the raw name applies once to the fresh target, a former target keeps fresh merchant wording, and permitted transforms/genuine non-target wording still replay. Production storefront deployment remains manual/pending.

**M3.2 · Confirm order binding (issue #7, later).** Bind each order line to its submitted revision when the store confirms the order. Repeated notifications must leave one binding per line. The store owns price, tax, payment and fulfillment.

**Demonstrate** two differently named chainrings of the same variant in one cart. Edit one and reconfirm it. Verify the other is unchanged, retries create no duplicate records and another shop cannot retrieve either design. Test the full flow on a phone and desktop. The M3.1 example covers two independent lines, edit/reconfirm, configured-scope proxy/cart isolation, pinned-font fidelity, stale restore and a post-fix phone/desktop local browser smoke. Confirmed order binding, idempotent order notifications and production storefront acceptance remain M3.2/operational work.

### M4 · Retrieve and reproduce the order

**Depends on** M3 and personal tasks 07–10.

Show the operator the approved preview, spelling, finish, variant, revision and separate item-fit and machine-fit results. Generate files from the stored submission and its original preset. Keep older assets available. Hold an order for review if the original geometry cannot be reproduced.

**Demonstrate** an order using preset A, then rotate the sector and publish B. Reopen the order and compare the paths and placement with A. Include a fixed 18 × 3 mm test mark at X = 12 mm and Y = −85 mm. Verify its size and offset in the SVG and 1:1 PDF, the four bolt targets and the 100 mm scale bar. Check the [existing acceptance report](acceptance.md) for the digital baseline.

**Before live production**, import into workshop software, measure an actual-size print and register it against the real part. Record results for that variant and fixture. The sample photo and nominal bolt circle alone cannot establish production readiness.

## What comes after the pilot

Use the first workshop's orders to decide what to build next. Record where shoppers abandon personalization, which orders need manual repositioning and how long file preparation takes.

| Observed need | Next investment |
| --- | --- |
| Customers request their own marks | Enable signatures, drawings and validated SVGs with separate permissions. |
| Staff repeatedly correct orders | Add revision comparison, customer reapproval and a record of the revision released to production. |
| Merchants duplicate layouts across parts | Add shared defaults, explicit variant overrides, multiple regions and independent faces. |
| Operators repeatedly position the same artwork in a jig | Pilot a tested LightBurn template for one machine and fixture. Compare it with the SVG and placement sheet. |
| Pricing or installation slows adoption | Add merchant pricing rules or a dedicated storefront plugin based on the first stores' needs. |

Start with M1. Ask a workshop owner to configure a wording-only product, then give a shopper the preview on a phone. Check whether both can complete their task without help and whether the shopper can recover from a name that does not fit.
