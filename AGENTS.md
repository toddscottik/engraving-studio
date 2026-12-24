# Instructions for contributors and AI agents

## Orca desktop

For `$dev-orchestrator`, “Orca issue” or requests to run or resume an issue through Orca, load the user skill `~/.agents/skills/dev-orchestrator/SKILL.md` and reread [the project settings](docs/orca.md). Stop if the skill is missing. Dispatch implementation and review as separate native Orca workers. Never launch OpenCode directly or nest another agent inside a worker. This applies only to the coordinating chat. Dispatched workers follow their assigned brief. Ordinary issue discussion does not start the workflow.

## Project guidance

Name new branches for the work, using `<type>/<issue-number>-<short-description>` (for example, `feat/2-shopper-layer-permissions`). Omit the number and its hyphen for work without an issue. Follow the [branch conventions](docs/orca.md#branch-names) and keep existing branches on resume.

Use [one-line Conventional Commits](docs/orca.md#commit-messages). For issue work, end the line with the verified GitHub issue number in parentheses, such as `(#2)`. Omit bodies and footers. Keep issue closure separate.

Read [the product brief](docs/product.md) before changing editor behavior. For geometry, calibration, or export work, also read [the chainring reference notes](references/chainring/README.md) and inspect the [example data](references/chainring/template.json).

Use the [first milestone tasks](docs/first-milestone.md) to pick up implementation work. Check each task's dependencies and demonstrate its acceptance scenario at handoff.

- Follow the current user request. The brief records the agreed direction, and the proposed milestone provides context for future implementation tasks.
- Use pnpm for JavaScript dependencies and scripts. Keep pnpm-lock.yaml in sync with package.json.
- Store physical dimensions in millimetres. Keep photo pixels, screen coordinates, and physical coordinates distinct. Use the same physical geometry for editor validation and export.
- Preserve the provenance of each dimension. Published specifications, photo estimates, and user-chosen boundaries have different meanings. Keep the original reference image and its calibration points together.
- Keep personal-use workflows usable without a machine profile or merchant account. An unknown machine fit is a valid state.
- When changing geometry or exports, exercise the relevant acceptance examples in the brief. Report which checks ran and which still require an actual part, printer, or workshop software.
- Update the relevant brief or example when a decision changes. Keep proposed features clearly identified so later agents can tell what exists.

## Engineering expectations

- Keep each change focused on one outcome. Separate mechanical formatting from behavior changes so reviewers can verify each independently.
- Give each component a clear responsibility. Keep geometry, validation and export calculations independent of React. Extract interaction logic into a hook when it has its own state and lifecycle.
- Review files around 300 lines for unrelated responsibilities. Split where a clear boundary exists. This is a review prompt, not a hard limit.
- Add a regression test that fails before fixing a bug. For new behavior, test the acceptance scenario and relevant edge cases. For UI interactions without automated coverage, record the steps and observed result.
- Use `pnpm format` for formatting and fix lint and type errors at their source. Explain any narrowly scoped exception in the code.
- Run `pnpm check` before handoff. It runs the same formatting, lint, test, type and build checks as CI. Review the diff for unrelated edits, generated output and local settings. Report failed or skipped checks and any remaining manual verification.
