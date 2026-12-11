# Engraving Studio

A project for designing laser engravings on real items. The first design case is arranging lettering and freehand artwork on the flat face of a bicycle chainring.

## Project status

The working HTML prototype captures the editor concept. Its sample logo and satin-metal effect are design placeholders. The next implementation milestone is a standalone personal editor. The product brief also defines merchant presets for the later storefront workflow. The chosen stack is TypeScript, React, Mantine, and Zustand for the frontend, Node.js with TypeScript for the backend, and PostgreSQL for persistent project data.

## Start here

- [Interactive workspace mockup](docs/prototype/workspace.html) opens directly in a browser. Draw on the item, sign in a separate pad, rotate a straight caption, curve it, or upload artwork. Edits last for the current page session.
- [Product brief](docs/product.md) describes the workflow, export behavior, first milestone, and future merchant integration.
- [First milestone tasks](docs/first-milestone.md) covers the proposed workspace and library choices in task 00, then the implementation order and acceptance checks starting with the calibrated chainring viewer.
- [Chainring reference](references/chainring/README.md) explains the calibration and proposed engraving area. The adjacent JSON and PNG form a portable design example.
- [Agent instructions](AGENTS.md) describe how to work with the decisions, measurements, and acceptance criteria in this repository.
