# Product brief

## Production modes and branding

| Mode | Who sets up the item | What the person designing the engraving can change |
| --- | --- | --- |
| Personal | The user loads the item and sets its scale, allowed areas, exclusions, clearances, and optional machine settings. | Both the template and its artwork. The user can set up another item or revise its engraving area. |
| Merchant | The merchant prepares a reusable preset for a product or variant with calibrated geometry, allowed areas, available finishes, and applicable workshop limits. | The customer starts with the preset and personalizes text, drawings, uploads, and placement within its limits. The merchant manages the shared preset separately. |

Personal and Merchant describe who supplies the settings. Artwork and Template are inspector views within the editor. A proposed acceptance check is to open the same chainring in both modes. A personal user can rotate its engraving sector. A storefront customer can rotate their caption while the published sector stays fixed.

The editor logo shows a laser marking a surface. The PASS QUEST mark in the reference photograph belongs to the pictured item. Keep Template instructions general so they apply across products. Describe the engraving area, reference points and photo scale in the inspector.

Support a color choice for each caption in the artwork inspector. Preserve the choice when moving, rotating, curving, saving, or reopening the caption. In merchant mode, a preset can offer the finishes available for that product. Caption color is design intent. A workshop-specific mapping from color to a physical finish or laser operation remains an open export decision.

## Personal workflow

An item template describes a particular item face, its physical scale, its reference image, and its permitted engraving areas. A design places editable artwork on that template. One template can support many designs.

1. Load a front-facing photo or drawing of a flat item. Calibrate it using a known physical dimension. The chainring example uses the bolt circle. Allow an unscaled image to be used for drafting.
2. Mark allowed areas with a rectangle, ellipse, polygon, or ring sector. Subtract holes and other exclusions. Allow a configurable edge clearance. Store the resulting geometry in millimetres.
3. Type a caption, draw freehand directly on the item, use a separate signature pad, or import SVG artwork. Start text horizontally. Let users choose the font and adjust letter spacing in millimetres. Rotate or bend text in either direction on the canvas, preserving the center of the baseline. Place rotation above the selection and make the guide beneath the letters draggable. Keep numeric rotation and curve radius in the inspector. Let users adjust signature stroke width in the pad and after placement. Allow artwork to move independently of the template orientation.
4. Highlight portions of the visible artwork that cross a boundary or overlap an exclusion. Account for glyph outlines, transformed paths, and stroke widths. Permit saving an invalid draft. Require physical scale and valid artwork placement for a production artwork export.
5. Save and reopen the editable design. Export artwork and a printable placement sheet for the workshop.

The personal editor currently supports one allowed region with multiple exclusions. Two-point calibration keeps the image center as the origin. A four-point reference fits a circle and uses its center. When scale changes, reproject drawn boundaries, exclusions and layer anchors through photo coordinates. Preserve the physical dimensions of artwork, sector settings and clearance. Prompt the user to verify placement before workshop use.

Put the Artwork / Template switch in the inspector. Template mode shows the reference face and groups controls under Photo calibration, Engraving area, and Exclusions and clearance. Keep all shape choices visible together. Rectangle and ellipse dimensions are measured in millimetres around a fixed center. Circle size uses the diameter. Only ring sectors expose radii, sweep and sector rotation. Returning to Artwork restores the design. Provide a visual material preview for inspecting the proposed mark. The preview preserves each layer’s color. Its shading is display-only and the production artwork uses the original geometry.

Template shapes and exclusions support direct manipulation with mouse, pen or touch. Preview the dimensions during a drag and commit it as one undo step on release. Dragging a rectangular corner keeps the opposite corner fixed. Editing dimensions numerically keeps the center fixed. A circle always resizes around its center. For polygon areas and exclusions, select a corner on the canvas or in the inspector and edit its X and Y coordinates in millimetres. Keep all other corners fixed. Reject coincident corners and crossing edges. Moving the bounding box center translates the entire polygon without scaling it. Exclusion centers can be entered in item coordinates or aligned with the nearest calibration point.

On calibrated items the rulers follow the item origin, pan and zoom. Store horizontal and vertical alignment guides as signed Y and X positions in millimetres. Preserve their numeric offsets after recalibration. Guide edits participate in undo and redo. When moving a whole layer, snap the nearest edge or center of its transformed ink bounds independently on each axis within six screen pixels. Holding Alt, disabling snapping or hiding guides allows free placement. Numeric placement stays independent. Guide visibility and snapping preferences are session settings. Omit rulers and guides from preview and workshop files.

The font picker offers bundled fonts, optional access to installed fonts and local file import. Custom font files remain on the device. Store the used glyph outlines and their layout metrics with the editable caption so it can render and export anywhere. When the source font is unavailable, preserve the original lettering and ask the user to reopen the font or choose a replacement before changing the wording.

## Export contract

| Output | Expected contents |
| --- | --- |
| SVG artwork | Explicit physical dimensions, text outlined, and artwork at its designed scale. Omit the photo and all non-engraving guides. Preserve placement relative to a documented item origin so the workshop can reproduce it. |
| Placement PDF | A 1:1 view with artwork, identifying alignment features, orientation, the shared origin, and a scale-check bar. For the chainring, show all four bolt centers and identify the logo side. |
| Editable project | Template reference or snapshot, source assets, editable text and paths, transforms, units, and calibration sufficient to reproduce the design. |

The workshop imports the SVG into its laser software and chooses material and machine settings. LightBurn accepts SVG and documents font and import-scale behavior. [Artwork import](https://docs.lightburnsoftware.com/latest/GetStarted/CreatingAndImportingArtwork/) and [SVG import settings](https://docs.lightburnsoftware.com/latest/Reference/SettingsPreferences/).

## Optional machine limits

An operator can define a marking field by width and height in millimetres and position it relative to the item as held in its fixture. Report item-area fit and single-setup field fit independently. With no machine selected, report machine fit as unknown and allow dimensioned artwork export. A marking field describes reach in one setup. Physical clearance for the entire part and fixture remains a workshop check.

The personal editor stores one optional axis-aligned marking size per design. In **Movable field**, the operator can reposition the item between setups. Every caption, completed drawing, signature and imported SVG must fit in one pass as a complete layer. Use combined bounds including rotations, expanded strokes and the spaces between layers. If the entire layout fits, plan one setup. Otherwise group compatible layers and center a numbered field on each group. The planner limits its search on complex designs, so the count can exceed the minimum.

Keep the artwork fixed in item coordinates. Recalculate automatic groups after edits. Allow a person to split a group or move a layer into a compatible setup, save manual assignments and return to automatic grouping. Flag manual groups that no longer fit. Each setup SVG requires valid placement and field fit for the group. Preserve the shared item origin and original path order in the file. Single-layer SVGs remain available through the layer menu.

**Fixed setup** uses the saved field center relative to the item origin and checks all layers together. Its size and center retain their millimetre values after recalibration. Check the fixture position again if the origin changes. The field check remains advisory for full-layout SVG and placement PDF downloads. Physical repositioning and registration remain the operator's responsibility. Later a merchant could publish regions for a tested fixture setup.

## First milestone and acceptance examples

- Load the supplied chainring image, apply the recorded calibration, and display the proposed upper sector. Place a curved caption there and adjust its radius.
- Move part of a letter or a thick freehand stroke over the inner arc. Highlight the crossing, preserve the draft, and restore export eligibility when the design fits again. Exercise a separate template with a circular exclusion to check holes.
- Save and reopen a design with the same placement and editable content. Zooming the editor must preserve exported dimensions.
- Export a design containing an 18 mm wide mark. Check the imported width in laser software and measure the PDF mark printed at actual size. Verify registration by overlaying the real part on the paper template when available. The [digital acceptance report](acceptance.md) records the verified file dimensions. Laser software import, actual-size printing and physical registration are pending.

## Architecture and later scope

The [Merchant mode plan](merchant-mode.md) outlines the first storefront pilot, its dependencies and acceptance checks.

Use React, TypeScript, and Zustand for the editor. Node.js with TypeScript allows the browser and server to share the design representation and geometry checks. PostgreSQL is the planned persistent store for template and design revisions. A locally saved project is sufficient for the first personal-use workflow.

The browser editor currently supports local merchant preset authoring and a local shopper preview of the current compiled draft. Starting from an existing design, a merchant identifies a variant and single face, classifies each layer as a starting layer or fixed artwork, sets per-layer customer permissions and caption wording/font rules, offers finishes, and records dimension provenance. A draft or reviewed variant saves and reopens offline, retaining partial finish/provenance rows and layer order while eligibility enforces completeness; copying creates an isolated snapshot variant with its own finish choice, and review names the snapshot it applies to. Deliberate review plus visible eligibility blockers/advisories guide local publication readiness, and example artwork must contain actual filled engraving geometry. While merchant authoring is active, replacing the document clears undo/redo history and merchant state; personal replacements remain undoable and redoable, and failed photo decoding keeps unsaved work intact. **Preview as shopper** opens a separate shopper session from the current draft without saving a variant or publishing, renders the calibrated photo, area, optional marking field and layered artwork, and exposes only offered finishes/fonts, wording and permission-gated layer transforms. Pointer, keyboard and preview undo/redo actions pass through the same shopper rules; fixed artwork and template geometry stay locked, custom-font captions require choosing an offered bundled font before wording, and exiting restores the untouched merchant draft, editor UI and personal undo/redo history. For a starting caption, **Try shopper flow** opens a reusable guided name flow from a fresh copy of the original variant: it targets the first required starting text caption or first starting text caption fallback, starts with a blank Name and a clearly labelled non-orderable example, keeps the curved artwork visible, and edits only within the same shopper rules, permissions and offered options, including a permission-gated placement reset that keeps wording, font and finish. A shared physical fit check validates the whole design including fixed artwork with the same area and measurement geometry as export, highlights affected letter paths without clipping, keeps invalid or over-limit wording editable, and gives shorter-name advice when the name is over-limit or overhangs the area, before gating a review step showing the exact raw spelling, millimetre placement, selected finish and font on a read-only preview. Deliberate confirmation and fresh validation precede submission; an optional typed `onSubmit(snapshot)` callback receives an isolated, deeply frozen millimetre snapshot sufficient to reproduce the design for future embedding, while the local preview without a callback shows an explicit preview-only result and never places an order. The preview needs no account or machine profile, and machine fit stays advisory. This remains local authoring and rehearsal only: publishing, shared storage, storefront customer use and orders remain future work, and automated viewport plus simulated-callback checks do not replace the pending live participant, physical fit/printing/workshop and future-integration checks in the [shopper usability protocol](shopper-usability.md).

Later, a merchant publishes a reusable template and the regions their workshop can produce. The storefront embeds the editor, the customer personalizes an item, and the order references the submitted design revision. The manufacturer retrieves that revision and exports it. Keep the integration accessible to a PHP storefront through an API.

3D model import is a later milestone. Begin with selecting a flat face and reusing its 2D design coordinates. Curved-surface mapping and machine-specific output require separate design decisions.
