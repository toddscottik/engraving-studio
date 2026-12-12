# PASS QUEST chainring reference

The [original reference photo](reference.png) shows a black four-bolt aero chainring with 56 visible teeth. PASS QUEST lists a matching 56T family with a nominal 110 mm bolt-circle diameter. Several revisions share those specifications. The exact SKU and a dimensioned face drawing are unconfirmed. [Manufacturer specifications](https://pq-bike.com/collections/x110-bcd/products/shimano-110-bcd-r9200-r8100-r7100-closed-round-narrow-wide-chainring).

## Calibration

The [example data](template.json) records the hole centers in the original 1600 × 1600 image. Pixel coordinates start at the top left and increase rightward and downward. Fit a circle through the centers of the four bores and assign it a diameter of 110 mm. Its fitted center is the template origin. The fit assumes a front-facing image with uniform scale.

| Measurement | Value | Basis |
| --- | ---: | --- |
| Bolt-circle diameter | 110 mm | Published nominal specification for the matching family |
| Image scale | About 0.1904 mm/px | Circle fit to the four photographed hole centers |
| Upper bolt spacing, center to center | About 63 mm | Photo estimate |
| Left bolt spacing, center to center | About 90 mm | Photo estimate |
| Visible bore diameter | About 10.2 mm | Photo estimate, bevel excluded |
| Outside diameter across tooth tips | About 234 mm | Photo estimate |

## Proposed editable area

Use a ring sector from 10 to 2 o’clock, with inner radius 70 mm, outer radius 100 mm, and an initial text baseline radius of 85 mm. These are design choices for the example. In the JSON, zero degrees points to 12 o’clock and angles increase clockwise in the displayed photo. Sweep from −60° through zero to +60°.

The upper sector clears the mounting holes, center opening, teeth, and logo in this photo. Its exclusion list starts empty. For a wider permitted area, use each calibration point as the center of a circular exclusion and trace to the outer edge of the bevel or the installed bolt footprint. Trace the irregular center opening separately and reserve the existing logo if needed.

Before using this reference for production placement, print a 1:1 sheet, verify its scale bar, orient the logo to the left as pictured, and check the four hole positions and outer face against the physical part.

## Placement sheet outline

[contours.json](contours.json) stores six measured outlines in original image pixels. The first two follow the tooth perimeter and center opening at a grayscale threshold of 165 out of 255, simplified to 0.9 px tolerance. The last four sample the visible bore edges along 40 rays per hole from the recorded centers. The perimeter bounds run from (187, 197) to (1412, 1425) px. Highlights, bevels and perspective affect these estimates.

The PDF maps the outlines and four bolt centers through the current photo calibration. Keep these alignment guides separate from the user-defined engraving region, exclusions and machine artwork. The trace has not been verified against a physical part.
