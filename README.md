# Engraving Studio

A project for designing laser engravings on real items. The first design case is arranging lettering and freehand artwork on the flat face of a bicycle chainring.

## Project status

The first personal editor runs in the browser with React, TypeScript, Zustand and Mantine. It opens the calibrated PASS QUEST example. Node.js services, PostgreSQL and merchant presets are planned for later work.

## Run the editor

Use Node.js 24 and pnpm 11. From the repository root, run `pnpm install --frozen-lockfile` once, then `pnpm dev`. Open the URL printed by Vite. Run `pnpm test` for geometry checks and `pnpm build` for the type check and production bundle.

1. Select the sample lettering. Try a font, letter spacing and color. Drag the handle above the selection to rotate it. Drag the line beneath the letters up or down to bend the text. The inspector offers **Straight**, **Arch up** and **Arch down**. A smaller **Curve radius** makes a tighter arc. Drag the lettering across the inner edge to see the orange hatch. SVG export becomes available again when all layers fit.
2. Try **Draw on item** or **Signature pad**. The pad’s width slider updates all strokes. Adjust the placed drawing or signature with **Stroke width** in the inspector. Use **Template** in the inspector to adjust the sector. The center cross marks the origin. Positive X points right, positive Y down, and angles increase clockwise from twelve o’clock for the sector. Text rotation starts horizontal.
3. Use **Project → Save project** to download an editable file. Open it again with **Project → Open project**. Save before reloading the page.

## Align artwork with rulers and guides

On a calibrated item, the rulers show millimetres from the item origin. X increases to the right and Y increases downward. The blue bands show the selected artwork's visible width and height after rotation.

1. Drag from the top ruler for a horizontal guide or from the left ruler for a vertical one. For an exact coordinate, open **Guides** above the canvas, choose the axis, enter a signed position and press **Add guide**. For example, set X to 0 and Y to −85 for a point 85 mm above the chainring center.
2. Move the artwork near a guide. Its nearest visible edge or center snaps to the line, which turns pink. The inspector's X and Y fields still describe the layer anchor. Hold **Alt** to skip snapping. You can also disable snapping in **Guides**.
3. Drag an unobstructed section of the guide or its ruler marker to adjust it. Press **Escape** during a drag to cancel. Drag back to a ruler to remove it. The **Guides** panel also lets you edit positions, delete guides or hide the rulers and guides independently.

Guide positions are saved in millimetres relative to the origin. Check them again if you change the calibration. Hidden guides do not attract artwork. Rulers and guides stay out of the preview, SVG and placement PDF.

## Local projects

**Save project** downloads `studio.engraving.json`. Finish active marks and drawings first. You can save unscaled photos, unfinished layouts and artwork that overlaps an exclusion. When you reopen the project, the editor selects the first layer with a placement or lettering problem. Correct it before exporting. A project with no layers opens in the Template inspector.

Version 3 records millimetres, the template, calibration points in source pixels, exclusions, clearance and editable layers. It references the bundled chainring by version or embeds your uploaded photo. Newly imported SVGs include the original XML and the outlines used for placement. Consider the embedded files and their metadata before sharing a project. Versions 1 and 2 still open. Older outlines remain usable even when the original SVG is unavailable. Zoom, pan and undo history are session settings.

## Make a template

1. Choose **Project → New from photo** for a front-facing PNG, JPEG or WebP. This starts an empty design and can be undone. An unscaled draft uses a provisional 240 mm long side. Export requires a physical scale and an area.
2. In **Template → Photo calibration**, enter a distance in millimetres, choose **Mark reference points** and drag between its endpoints. Alternatively, choose **Four on circle**, enter the circle diameter (110 mm for the example) and click four hole centers. Drag points to adjust, then choose **Set scale**. Two points use the photo center as the origin. Four points use the fitted circle center.
3. Under **Engraving area**, choose a shape. Drag across empty space to draw a rectangle or ellipse, or from the center to the edge for a circle. Use the **Draw** button to redraw starting inside the current area. Drag the body to move it and the handles to resize it. For **Polygon**, click each corner. The fill previews the area in blue or an exclusion in orange. Dashed edges follow the pointer. Double-click the final corner, click the first corner, or choose **Apply** to finish. Drag vertices to refine the outline. For **Draw ring sector**, drag clockwise between the inner and outer edges. Drag the band to rotate and the handles to change radii or sweep.
4. Under **Exclusions and clearance**, choose **Add exclusion**, select a shape and draw it on the photo. For polygon areas and exclusions, click a corner or select its number in the inspector. Edit **Corner X** or **Corner Y** in millimetres and press Enter. The center fields move the entire shape. **Center on nearest reference** aligns an exclusion to the closest calibration point. Edge clearance shrinks the usable area and expands exclusions.
5. Release to commit a drag, press Escape to cancel, or use **Undo** to reverse it. Choose the hand tool to pan without drawing. Switch to **Artwork** to see how the design fits. If you recalibrate, drawn boundaries and layer anchors stay registered to the photo. Artwork sizes, sector dimensions and clearance retain their numerical values. Recheck the fit.

## Resize and import artwork

Select a drawing, signature or SVG. Drag its body to move it, a corner to resize it proportionally or the handle above it to rotate it. The opposite corner stays fixed during resizing. Enter **Width** or **Height** in millimetres for precise sizing before rotation. Both dimensions include the strokes. Numeric sizing keeps the layer anchor in place.

**Upload SVG** imports a single recolorable layer. The longest side of the visible artwork starts at 30 mm, regardless of the source page dimensions. Check the size before exporting. To edit an imported stroke separately, update the original SVG and reimport it.

- Use paths, lines, polylines, polygons, rectangles, circles and ellipses. Groups can inherit presentation attributes or simple inline styles. Supported transforms include translate, rotate, scale and matrix.
- Use unitless coordinates, solid nonzero fills and solid strokes with butt, round or square caps and round or miter joins. Stroke curves are approximated with short line segments. Preview, placement checks and export share these outlines.
- Convert text to outlines. Flatten effects, dashes, transparency, clipping, masks, referenced elements and CSS classes before upload. Remove embedded images and external resources. The importer reports unsupported features and leaves existing artwork in place.

## Lettering and output

The searchable font picker includes eight Latin and Cyrillic typefaces. Choose **On device** in a supporting browser and grant access to browse installed fonts, or use **Open file** for a TTF, OTF or WOFF file. Custom fonts stay in the browser. The project saves the used glyph outlines, metrics and a font identifier. After a reload, you can resize, bend and export the caption. To edit its wording, load that font again or select another one.

Layer colors are kept in the editable project. The satin preview shades each layer in its chosen color.

## Check a laser marking field

In the **Artwork** inspector on a scaled item, choose **Set up** next to **Machine fit unknown**. Enter the laser's width and height in millimetres and choose **Add field**. For a 4 × 4 cm laser, enter 40 and 40.

**Movable field** groups nearby layers into numbered setups. Two captions spanning 35 × 30 mm share one 40 × 40 mm setup. Add a third on the opposite side of the ring and it gets its own setup. Each caption, SVG, signature or drawing stays whole. A 50 mm wide caption needs resizing or a larger field. The planner uses the current orientation and may find extra setups in complex layouts.

Select a layer to highlight its field. The inspector shows each setup's center in item coordinates. Its **SVG** button downloads all the layers in that setup at their original positions on the calibrated page. Match the numbered guide and verify placement each time you reposition the item.

Use **…** beside a layer to move it to a compatible setup, start a new one or download just that layer. Manual groups are saved with the project. If an edit makes a group too large, that setup's download is disabled. Choose **Regroup automatically** to recalculate the plan.

Use **Fixed setup** when the item must stay in one position. Drawing a field on the canvas starts in this mode. All layers must fit the same rectangle at once. Drag it to move it or enter **Center X** and **Center Y** relative to the item origin. **Center on artwork** moves the field and leaves the artwork in place. On a phone, close the inspector to drag the field. Choose **Done** to return to artwork editing.

The top **Export SVG** and **Placement PDF** buttons always cover the full layout. The item boundary check still governs these downloads. Field guides stay out of both. Verify the fixture and physical clearance separately. **Edit field → Remove field** returns machine fit to unknown. Local projects retain the mode and dimensions. Saved **Per engraving** fields open in **Movable field**. Older fields without a mode use **Fixed setup**.

## Export SVG

Hover over **Export SVG** to check the overall artwork size, center offset and page dimensions. The offset measures the center of the combined visible bounds after rotation relative to the item origin. If export is disabled, the tooltip explains what to fix. Finish editing, calibrate the photo, mark a usable area and fit every layer inside it. A machine profile is optional.

The downloaded SVG contains black filled paths for the checked artwork, including outlined lettering and expanded strokes. The photo, guides, preview effects and source files stay out of the SVG. The page matches the full calibrated photo. One SVG unit equals 1 mm. The file’s nonprinting `desc` gives the item origin measured from the page’s top left. X increases right and Y increases down. Two reference points use the photo center as the origin. Four use the fitted circle center.

For the bundled chainring, the page is 304.64 × 304.64 mm and the origin is (152.32, 153.82416) mm from its top left. A mark centered at (12, −85) mm on the item therefore has a page center of (164.32, 68.82416) mm. When importing into workshop software, verify the artwork size and position independently. An importer that crops the page or recenters the artwork can preserve size while losing placement. Confirm photo-derived measurements against the real part before use.

## Print a placement sheet

Choose **Placement PDF** (**PDF** on narrow screens). The sheet uses the same checked artwork and item origin as the SVG. Its page margins differ, so compare offsets from the large origin cross when aligning the two files. The header gives the overall artwork size and its center offset. The footer locates the origin from the sheet’s top left.

The sample uses A3 paper (297 × 420 mm). Print at **Actual size / 100%** with page fitting disabled. Measure between the end ticks of the 100 mm bar. If the distance is wrong, correct the printer settings before using the sheet. With the front face up and the logo on the left, check that the four small crosses line up with the bolt centers and that the teeth and center opening match the part. The outline is a photo estimate. Use the SVG for engraving.

For your own photo, the PDF shows a faint image with your calibration points. The editor picks a fitting A4, A3 or A2 page in either orientation, then a custom page if necessary. Check the paper size in the header before printing. Larger items need a printer that supports the full sheet. The maximum PDF page dimension is 5080 mm.

## Start here

- [Interactive workspace mockup](docs/prototype/workspace.html) opens directly in a browser. Draw on the item, sign in a separate pad, rotate a straight caption, curve it, or upload artwork. Edits last for the current page session.
- [Product brief](docs/product.md) describes the workflow, export behavior, first milestone, and future merchant integration.
- [First milestone tasks](docs/first-milestone.md) covers the proposed workspace and library choices in task 00, then the implementation order and acceptance checks starting with the calibrated chainring viewer.
- [Chainring reference](references/chainring/README.md) explains the calibration and proposed engraving area. The adjacent JSON and PNG form a portable design example.
- [Agent instructions](AGENTS.md) describe how to work with the decisions, measurements, and acceptance criteria in this repository.
