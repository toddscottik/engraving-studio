# First milestone acceptance

**Digital checks passed in Chromium. Workshop verification is pending.** This report covers task 10 of the [first milestone](first-milestone.md). It exercises the personal editor with the [bundled chainring](../references/chainring/README.md) and no machine profile.

## Reproduce the digital check

Follow the [setup instructions](../README.md#run-locally) and [install Chromium](../README.md#verify-the-project). Run the [end-to-end test](../tests/e2e/milestone.spec.ts) from the repository root.

```sh
pnpm exec playwright test milestone.spec.ts
```

The test starts its own Vite server and examines the downloaded files. The full `pnpm check` suite includes this scenario.

## What passed

1. **Prepare the design.** Change the caption to RIDGE, arch it upward and set its radius to 90 mm. Widen the example sector by reducing its inner radius to 40 mm. Center a 12 mm circular exclusion on the upper-left bolt reference. The test uses these boundaries to exercise the editor.
2. **Catch a partial overlap.** Import a horizontal SVG line with a 3 mm stroke and set its width to 18 mm. At item coordinates (−31, −52.5) mm the centerline clears the exclusion, but the lower edge overlaps it. The editor highlights the crossing and disables SVG and PDF downloads.
3. **Correct and reopen.** Move the mark to (12, −70) mm. The highlight disappears. Export the SVG, save the project, reload the editor and reopen the saved file. The sector, exclusion and editable curved lettering survive. Zooming in and exporting again produces a byte-identical SVG.
4. **Inspect the exports.** The measurements below come from the downloaded SVG and PDF. The 0.001 mm comparison tolerance accommodates floating-point rounding in the digital checks. It says nothing about the physical accuracy of the photograph or equipment.

| Check | Digital result |
| --- | --- |
| SVG page | 304.64 × 304.64 mm, with the origin 152.32 mm from the left and 153.82416 mm from the top |
| Artwork in both files | 18 × 3 mm, centered 12 mm right and 70 mm above the item origin |
| Placement PDF | One A3 page, 297 × 420 mm, with print scaling set to none and a 100 mm scale bar |
| Registration | The large cross marks the artwork origin. All four smaller crosses match the calibrated photo offsets in the [reference data](../references/chainring/template.json). |

## Merchant order export digital baseline (M4.2, issue #9)

The M4.2 merchant order SVG/PDF exports reuse the same millimetre geometry, 1:1 placement plan, four confirmed targets, origin cross and 100 mm scale bar as the personal editor tested above, with archived revision A assets/fonts and no finish color in the production files. Deterministic PDF metadata makes repeated generation byte-identical; archived PNG/JPEG rasters are structurally validated (bounded baseline sequential JPEG DQT/DHT/Huffman entropy MCU decoding with safe raster omission for unsupported-but-bounded progressive/arithmetic/partial-multi-scan modes; bounded static-PNG zlib/DEFLATE exact-scanline/Adler-32/filter validation rejecting incomplete/truncated/invalid PNG streams before pdf-lib; early animated-PNG `acTL`/`fcTL`/`fdAT` rejection; direct deterministic `options.photo` guard), mapped by EXIF orientation 1–8 (JPEG APP1/PNG eXIf) into the browser-oriented photo box with raw-vs-archived dimension checks, and rejected before embedding when over the 16,777,216-pixel / 8192-longest-side budget or corrupt/truncated/browser-undecodable. Fix round 1 (review 1 R1-01..R1-03 raster orientation/structure/budget) was verified locally on historical snapshot b4b724e5 via offline `pnpm test` 374 total (277 pass, 97 clean skips, 0 failed), full `pnpm check` 374/374 Node + 129/129 Playwright, PHP 8.3.1/8.0.30 `php -l` 8/8 and runtime 35/35 each, and a fresh live PostgreSQL+service+PHP A-then-published-B byte-identical export smoke. Fix round 2 (review 2 R2-01..R2-02: bounded baseline JPEG validation/browser-undecodable rejection, safe unsupported-mode omission, early APNG rejection, direct-options guard) was verified locally on historical snapshot e90a7c70: offline `pnpm test` 377 total (280 pass, 97 clean skips, 0 failed), full `pnpm check` 377/377 Node + 130/130 Playwright, PHP 8.3.1/8.0.30 `php -l` 8/8 and runtime 35/35 each, a Chromium decode probe, and a fresh live PostgreSQL+service+PHP A-then-published-B byte-identical export smoke. Fix round 3 (review 3 R3-01: bounded static-PNG zlib/DEFLATE exact-scanline/Adler-32/filter validation rejecting incomplete/invalid PNG streams before pdf-lib) is verified locally: offline `pnpm test` 382 total (285 pass, 97 clean skips, 0 failed), full `pnpm check` 382/382 Node + 130/130 Playwright, PHP 8.3.1/8.0.30 `php -l` 8/8 and runtime 35/35 each, a Chromium decode probe, and a fresh live PostgreSQL+service+PHP A-then-published-B byte-identical export smoke; fix-round-1 counts belong to b4b724e5 and fix-round-2 counts/smoke ids belong to e90a7c70, with earlier results historical baseline. The 413 branch remains pending end-to-end verification, and independent review is tracked in issue #9. These are **digital** checks only; the pre-production checks below remain **PENDING** separately for both personal and merchant exports and must be recorded for the real variant and fixture before physical readiness is claimed.

## Pending workshop verification

| Status | Check | Evidence to record |
| --- | --- | --- |
| Pending | Import the SVG (personal and M4.2 merchant order) into laser software. Check for automatic cropping or recentering. | Software version, import settings, measured mark size and center offset |
| Pending | [Print at actual size](editor-guide.md#print-a-placement-sheet) with page fitting disabled (personal and M4.2 placement PDF). | Printer and settings, measured 100 mm bar length, mark dimensions and actual-size geometry |
| Pending | Overlay the print on the actual chainring with the logo on the left. | Alignment of all four bores, teeth and center opening, plus any measured offsets |
| Pending | Real-variant/fixture registration check (M4.2 merchant preset and workshop fixture). | Variant/fixture identifiers, measured registration offsets and any fixture/clearance adjustments |

The widened sector and single exclusion deliberately exercise the editor. Verify the usable surface, all exclusions and fixture clearances on the actual part before engraving.
