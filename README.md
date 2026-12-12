# Engraving Studio

A project for designing laser engravings on real items. The first design case is arranging lettering and freehand artwork on the flat face of a bicycle chainring.

## Project status

The first personal editor runs in the browser with React, TypeScript, Zustand and Mantine. It opens the calibrated PASS QUEST example. Node.js services, PostgreSQL and merchant presets are planned for later work.

## Run the editor

Use Node.js 24 and pnpm 11. From the repository root, run `pnpm install --frozen-lockfile` once, then `pnpm dev`. Open the URL printed by Vite. Run `pnpm test` for geometry checks and `pnpm build` for the type check and production bundle.

1. Select the sample lettering. Try a font, letter spacing and color. Drag the handle above the selection to rotate it. Drag the line beneath the letters up or down to bend the text. The inspector offers **Straight**, **Arch up** and **Arch down**. A smaller **Curve radius** makes a tighter arc. Drag the lettering across the inner edge to see the orange hatch. SVG export becomes available again when all layers fit.
2. Try **Draw on item** or **Signature pad**. The pad’s width slider updates all strokes. Adjust the placed drawing or signature with **Stroke width** in the inspector. Use **Template** in the inspector to adjust the sector. The center cross marks the origin. Positive X points right, positive Y down, and angles increase clockwise from twelve o’clock for the sector. Text rotation starts horizontal.
3. Use **Project → Save project** to download an editable file. Open it again with **Project → Open project**. A file references the bundled chainring template by version. Save before reloading the page.

The searchable font picker includes eight Latin and Cyrillic typefaces. Choose **On device** in a supporting browser and grant access to browse installed fonts, or use **Open file** for a TTF, OTF or WOFF file. Custom fonts stay in the browser. The project saves the used glyph outlines, metrics and a font identifier. After a reload, you can resize, bend and export the caption. To edit its wording, load that font again or select another one.

SVG import currently accepts filled paths with transforms and strokes already converted to outlines. Imported designs become a single movable layer, initially 30 mm on the longest side. Caption colors are kept in the editable project. The satin preview shades each layer in its chosen color. The SVG contains black paths in millimetres on a page matching the calibrated photo, with its top-left corner as the page origin and the bolt circle center at approximately (152.32, 153.82) mm. Only the configured sector is checked. Confirm the photo-derived dimensions and placement against the real item before workshop use.

## Start here

- [Interactive workspace mockup](docs/prototype/workspace.html) opens directly in a browser. Draw on the item, sign in a separate pad, rotate a straight caption, curve it, or upload artwork. Edits last for the current page session.
- [Product brief](docs/product.md) describes the workflow, export behavior, first milestone, and future merchant integration.
- [First milestone tasks](docs/first-milestone.md) covers the proposed workspace and library choices in task 00, then the implementation order and acceptance checks starting with the calibrated chainring viewer.
- [Chainring reference](references/chainring/README.md) explains the calibration and proposed engraving area. The adjacent JSON and PNG form a portable design example.
- [Agent instructions](AGENTS.md) describe how to work with the decisions, measurements, and acceptance criteria in this repository.
