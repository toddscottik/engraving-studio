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

## Pending workshop verification

| Status | Check | Evidence to record |
| --- | --- | --- |
| Pending | Import the SVG into laser software. Check for automatic cropping or recentering. | Software version, import settings, measured mark size and center offset |
| Pending | [Print at actual size](editor-guide.md#print-a-placement-sheet) with page fitting disabled. | Printer and settings, measured bar length and mark dimensions |
| Pending | Overlay the print on the actual chainring with the logo on the left. | Alignment of all four bores, teeth and center opening, plus any measured offsets |

The widened sector and single exclusion deliberately exercise the editor. Verify the usable surface, all exclusions and fixture clearances on the actual part before engraving.
