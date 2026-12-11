# Product brief

## Personal workflow

An item template describes a particular item face, its physical scale, its reference image, and its permitted engraving areas. A design places editable artwork on that template. One template can support many designs.

1. Load a front-facing photo or drawing of a flat item. Calibrate it using a known physical dimension. The chainring example uses the bolt circle. Allow an unscaled image to be used for drafting.
2. Mark allowed areas with a rectangle, ellipse, polygon, or ring sector. Subtract holes and other exclusions. Allow a configurable edge clearance. Store the resulting geometry in millimetres.
3. Type a caption, draw freehand, or import SVG artwork. Support moving, resizing, rotating, and precise numeric placement. For the chainring, place editable text along a circular arc with adjustable baseline radius and angle.
4. Highlight portions of the visible artwork that cross a boundary or overlap an exclusion. Account for glyph outlines, transformed paths, and stroke widths. Permit saving an invalid draft. Require physical scale and valid artwork placement for a production artwork export.
5. Save and reopen the editable design. Export artwork and a printable placement sheet for the workshop.

## Export contract

| Output | Expected contents |
| --- | --- |
| SVG artwork | Explicit physical dimensions, text outlined, and artwork at its designed scale. Omit the photo and all non-engraving guides. Preserve placement relative to a documented item origin so the workshop can reproduce it. |
| Placement PDF | A 1:1 view with artwork, identifying alignment features, orientation, the shared origin, and a scale-check bar. For the chainring, show all four bolt centers and identify the logo side. |
| Editable project | Template reference or snapshot, source assets, editable text and paths, transforms, units, and calibration sufficient to reproduce the design. |

The workshop imports the SVG into its laser software and chooses material and machine settings. LightBurn accepts SVG and documents font and import-scale behavior. [Artwork import](https://docs.lightburnsoftware.com/latest/GetStarted/CreatingAndImportingArtwork/) and [SVG import settings](https://docs.lightburnsoftware.com/latest/Reference/SettingsPreferences/).

## Optional machine limits

An operator can define a marking field by width and height in millimetres and position it relative to the item as held in its fixture. Report item-area fit and single-setup field fit independently. With no machine selected, report machine fit as unknown and allow dimensioned artwork export. A marking field describes reach in one setup. Physical clearance for the entire part and fixture remains a workshop check.

Leave multi-position engraving to the operator in the first version. Splitting a continuous inscription introduces an alignment step at each seam. Later a merchant could publish regions for a tested fixture setup.

## First milestone and acceptance examples

- Load the supplied chainring image, apply the recorded calibration, and display the proposed upper sector. Place a curved caption there and adjust its radius.
- Move part of a letter or a thick freehand stroke over the inner arc. Highlight the crossing, preserve the draft, and restore export eligibility when the design fits again. Exercise a separate template with a circular exclusion to check holes.
- Save and reopen a design with the same placement and editable content. Zooming the editor must preserve exported dimensions.
- Export a design containing an 18 mm wide mark. Check the imported width in laser software and measure the PDF mark printed at actual size. Verify registration by overlaying the real part on the paper template when available. These are future implementation checks.

## Architecture and later scope

Use React, TypeScript, and Zustand for the editor. Node.js with TypeScript allows the browser and server to share the design representation and geometry checks. PostgreSQL is the planned persistent store for template and design revisions. A locally saved project is sufficient for the first personal-use workflow.

Later, a merchant defines a reusable template and the regions their workshop can produce. The storefront embeds the editor, the customer personalizes an item, and the order references the submitted design revision. The manufacturer retrieves that revision and exports it. Keep the integration accessible to a PHP storefront through an API.

3D model import is a later milestone. Begin with selecting a flat face and reusing its 2D design coordinates. Curved-surface mapping and machine-specific output require separate design decisions.
