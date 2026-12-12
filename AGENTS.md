# Instructions for contributors and AI agents

Read [the product brief](docs/product.md) before changing editor behavior. For geometry, calibration, or export work, also read [the chainring reference notes](references/chainring/README.md) and inspect the [example data](references/chainring/template.json).

Use the [first milestone tasks](docs/first-milestone.md) to pick up implementation work. Check each task's dependencies and demonstrate its acceptance scenario at handoff.

- Follow the current user request. The brief records the agreed direction, and the proposed milestone provides context for future implementation tasks.
- Use pnpm for JavaScript dependencies and scripts. Keep pnpm-lock.yaml in sync with package.json.
- Store physical dimensions in millimetres. Keep photo pixels, screen coordinates, and physical coordinates distinct. Use the same physical geometry for editor validation and export.
- Preserve the provenance of each dimension. Published specifications, photo estimates, and user-chosen boundaries have different meanings. Keep the original reference image and its calibration points together.
- Keep personal-use workflows usable without a machine profile or merchant account. An unknown machine fit is a valid state.
- When changing geometry or exports, exercise the relevant acceptance examples in the brief. Report which checks ran and which still require an actual part, printer, or workshop software.
- Update the relevant brief or example when a decision changes. Keep proposed features clearly identified so later agents can tell what exists.
