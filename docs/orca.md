# Orca desktop project settings

Use the user skill `$dev-orchestrator` from an OpenCode 2 chat with OpenCode Go DeepSeek V4.1 Flash High. Load
`~/.agents/skills/dev-orchestrator/SKILL.md` on every start or resume. If unavailable,
report the missing skill and stop. Never run OpenCode directly or bypass native Orca workers.

| Setting | Value |
| --- | --- |
| GitHub repository | `toddscottik/engraving-studio` |
| GitHub Project | [orca task tracker](https://github.com/users/toddscottik/projects/1) (user `toddscottik`, project number `1`) |
| Board tracking | Required for issue runs in every mode. Track the selected issue as one card. Keep its implementation tasks in the checklist. |
| Single-select field | `Status` |
| Status options | `Backlog` → `Ready` → `In progress` → `In review` → `Done`. Changes requested return to `In progress` while fixes remain. **No status** means the field is empty. |
| Blocked status | `Blocked` applies when the selected issue cannot advance because of an unmet dependency, a required decision, a confirmed unrecoverable failure or unresolved findings after the review limit and any required adjudication. |
| Base branch | `main` |
| Issue workspace | `issue-N` with the numeric GitHub issue number |
| Issue branch | `<type>/<issue-number>-<short-description>` |
| Dependency setup when needed | `pnpm install --frozen-lockfile` |
| Required checks before review and re-review | `pnpm check` in the issue workspace |
| Acceptance and manual verification | Follow [AGENTS.md](../AGENTS.md), the issue criteria and relevant [milestone scenarios](first-milestone.md). Report pending physical part, printer and workshop checks. |

New issues enter Backlog. Ready requires a defined checklist and satisfied dependencies.
Implementation or test dispatch starts In progress. Accepted review dispatch starts In review.
Done requires the designated reviewer's PASS, passing checks and all required acceptance criteria verified.
Moving a card to Done leaves the issue open. Leave unrelated issues and their dependencies alone.

## Review policy

Use separate native Orca chats. DeepSeek V4.1 Flash uses Low for exploration, High for
coordination, implementation, testing and routine review, and Max for stronger review.
Check the selected Go provider and effort in each chat. A new chat can inherit a different default.

Route architecture, data migrations, security, public contracts and difficult algorithms
directly to GPT-6.2 Sol. Examples include shop isolation, database migrations, changes to
saved project formats or the storefront API, and new geometry or calibration algorithms.
Apply these triggers in every mode. A documentation edit mentioning one of these areas
does not itself change the behavior.

Each finding needs an ID, severity, affected code, expected and actual behavior, evidence,
impact and a test for the fix. After two disputed review exchanges, Sol decides the next
review. Keep the card In review during adjudication. The two-fix limit still applies.

## Branch names

Use the main purpose of the change as the prefix. Choose a short, lowercase,
hyphenated description of the outcome. Drop agent names, milestone codes and title boilerplate.
Keep the Orca workspace name `issue-N` stable so the coordinator can find it again.

| Work type | Prefix |
| --- | --- |
| Feature or Integration | `feat` |
| Bug | `fix` |
| Infrastructure | `infra` |
| Refactor | `refactor` |
| Test | `test` |
| Documentation | `docs` |
| Maintenance | `chore` |

For example, use `feat/2-shopper-layer-permissions` for issue #2 and
`infra/4-versioned-preset-storage` for issue #4. For work without a GitHub issue,
use a name such as `docs/branch-conventions`. Keep the original branch when resuming,
even if the issue title, work type or naming convention has changed.

## Commit messages

Follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).
Use exactly one line, `type(scope): summary (#N)`, with an optional scope. Write a short imperative summary
of the change. Choose the type from the actual diff, even when it differs from the branch prefix.
Use `feat` for features, `fix` for bugs, and `docs`, `test`, `refactor`, `perf`, `build`,
`ci`, `style`, `chore` or `revert` as appropriate.

```text
feat(shopper): enforce layer permissions in preview (#2)
```

Do not add a body or footers. For breaking changes, add `!` before the colon and
describe the breaking change in the summary.
Use the verified GitHub issue number on every related commit, never a checklist ID
or dependency. Omit the suffix for work without an issue.
Avoid closing keywords unless the user explicitly requests issue closure.
Orca workers leave edits uncommitted. The coordinator proposes the message at handoff and
commits only when explicitly requested.

## Issue dependencies

Check GitHub's **Blocked by** links and the issue's **Depends on** section before dispatch
and on resume. **Blocking** lists downstream issues. The merchant issues form a chain
from #1 to #9. Read the live relationships each time. Personal milestone task numbers
refer to [the milestone](first-milestone.md), not GitHub issue numbers.

A prerequisite must be accepted and its required changes available in the issue workspace.
An open issue marked Done still needs evidence of acceptance and integration. Report any
difference between GitHub's open blockers and verified readiness. Checking dependencies
alone never moves cards, closes issues, merges branches or starts downstream work.

When blocked, record the previous status, reason and condition for resuming on the checklist.
On explicit resume, verify the condition is resolved and return to the last phase still supported
by evidence. Preserve the review count. A timeout alone does not justify moving the card.

For a private preview send `$dev-orchestrator #42 plan only` with the actual issue number.
To resume existing work send `$dev-orchestrator resume #42` in the original coordinator chat.

## Planning fields

Fill empty fields on the selected issue only. Keep existing values, including dates.
Estimate the whole issue once, including tests and review. Use these project conventions.

| Field | Rule |
| --- | --- |
| Estimate | Relative effort in points, including complexity and uncertainty. Use 1 for a tiny change, 2 for a small local change, 3 for a bounded feature, 5 for several interacting parts and 8 for a large change across multiple areas. Suggest splitting work larger than 8. |
| Size | Derive from Estimate using 1 → XS, 2 → S, 3 → M, 5 → L, 8 → XL. |
| Priority | P0 for an urgent incident or confirmed critical blocker, P1 for planned delivery, P2 for optional improvements. Dependencies determine order within a priority. |
| Work type | Pick the main deliverable from Feature, Bug, Integration, Infrastructure, Refactor, Test, Documentation or Maintenance. Use Integration for external system connections and Infrastructure for foundational services or storage. |
| Start date | Record the first confirmed implementation or test start in the user's local calendar. Retain the original date through pauses and resumes. |
| Target date | Only an explicitly stated deadline for this issue. Otherwise leave empty. |

Use the private plan to explain uncertain estimates and suggest changes to conflicting values.
Never infer dates from points, backlog position, issue creation or a planning session.
