# Engraving Studio

**[Live Demo](https://toddscottik.github.io/engraving-studio/)**

I built a browser-based laser engraving editor around a bicycle chainring. A caption has to follow a narrow arc, clear the bolt holes and keep its physical size at any zoom level.

Calibrate a photo, mark the usable surface and position artwork in millimetres. Export a dimensioned SVG for engraving and a 1:1 PDF to check placement.

**Stack** · TypeScript, React, Zustand, Mantine, Paper.js, OpenType.js, Vite and Playwright

![Engraving Studio showing gold ALPINE CLUB lettering curved along a calibrated chainring, with the 85 mm radius and placement status visible](docs/editor.png)

[Run locally](#run-locally) · [Engineering decisions](#engineering-decisions) · [AI-assisted development](#how-i-directed-ai-assisted-development) · [Editor guide](docs/editor-guide.md)

## Run locally

Use Node.js 24 and pnpm 11. The exact pnpm version is pinned in [package.json](package.json).

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the URL Vite prints. The calibrated example loads without an account, backend or machine profile.

Local merchant preset storage, PostgreSQL 17 migrations and the merchant/shopper HTTP API are optional. Personal editing, local save/reopen and SVG/PDF exports keep working offline with no service or database. See [the service guide](docs/service.md) for local setup and the issue #4 acceptance reproduction steps.

**Try a boundary check.** Choose **Arch up**, then drag the caption toward the center of the ring. Orange hatching marks the part of each letter that crosses the inner edge. Both exports are disabled until the artwork fits again. Press **Undo** once to restore the placement.

### Delegate an issue in Orca desktop

In the **main** workspace, open an **OpenCode 2 Chat** and select
**OpenCode Go → DeepSeek V4.1 Flash → High**.
With the user skill installed, send `$dev-orchestrator #42` with your issue number, or
`$dev-orchestrator create and implement a reset button for zoom`. Append `plan only` to
preview tasks privately. Use `$dev-orchestrator resume #42` in the same chat to resume.

If the chat does not recognize the shortcut, ask it to read
`~/.agents/skills/dev-orchestrator/SKILL.md` and follow it for your request.
The coordinator reads [project settings](docs/orca.md) and updates a GitHub checklist.
Open **issue-N** to follow the separate worker chats. DeepSeek reviews routine changes.
[Expert review](docs/orca.md#review-policy) uses GPT-6.2 Sol when required.
Verify the provider, model and effort when Orca asks, including on resume.
Workers send task context and code to the selected provider. Changes stay local until you request publication.

## Engineering decisions

**Keep physical measurements independent of the screen.** The [chainring reference](references/chainring/README.md) distinguishes a nominal 110 mm bolt circle from photo estimates and the engraving area chosen for the demo. The [calibration code](src/geometry/surface.ts) fits a circle through four bolt centers. The editor keeps the source points in photo pixels, the design in millimetres and [pan and zoom](src/editor/canvas/useCanvasViewport.ts) in the viewport.

**Check the same paths that get exported.** A stroke can cross a boundary even when its centerline fits. The [SVG importer](src/project/svg.ts) expands strokes into filled outlines. [Geometry measurement](src/geometry/geometry.ts) transforms the paths and calculates the overhang. The [canvas](src/editor/canvas/Canvas.tsx), [SVG exporter](src/export/output.ts) and [PDF placement sheet](src/export/placement.ts) share those measured paths.

**Separate item fit from machine reach.** Two marks can fit the ring while sitting too far apart for a single laser setup. The [setup planner](src/editor/machine/machine.ts) groups whole layers into passes and allows manual adjustments. Users can still export a valid layout when machine dimensions are unknown.

## How I directed AI-assisted development

I used Codex for implementation, testing and refactoring. I set the product constraints, chose the order of work and asked for evidence at each stage. Three examples show how that worked.

- **Define the acceptance test up front.** I used a [product brief](docs/product.md) and [milestone tasks](docs/first-milestone.md) to specify what the agent had to demonstrate. For SVG export, an 18 × 3 mm mark has to keep its offset as well as its size. The [test](tests/output.test.ts) reads the exported page and path independently of the editor’s coordinate conversion. It catches an export that silently recenters the artwork.
- **Protect behavior before restructuring code.** I asked for a read-only audit first, then prioritized automated checks and [browser tests](tests/e2e) before splitting the React components. One [canvas test](tests/e2e/canvas.spec.ts) bends a caption, rotates it and undoes each gesture separately. The [gesture hook](src/editor/canvas/useCanvasGestures.ts) can change while that interaction stays covered.
- **Measure the result.** I asked for a smaller startup payload while preserving the editor’s appearance. The [font loader](src/editor/artwork/bundledFonts.ts) reduced startup lettering requests from 16 to 2. [Playwright tests](tests/e2e/fonts.spec.ts) check the request count, retry a failed font and compare SVG output after reopening a project.

[AGENTS.md](AGENTS.md) records the working rules for future changes. [GitHub Actions](.github/workflows/ci.yml) runs the same checks contributors can run locally.

## Publish a demo on GitHub Pages

The editor runs entirely in the browser. The production build uses relative asset URLs so it works under a repository subdirectory.

1. In the repository, open **Settings → Pages** and choose **GitHub Actions** as the source.
2. Open **Actions → Quality checks → Run workflow**, select **main** and run it.
3. Open the deployment URL from the completed **deploy** job. Try the boundary check above and confirm that undo restores SVG export.

Repeat the manual run to update the demo. Pushes and pull requests run checks only. The deployment publishes the verified `dist/` directory, including third-party notices.

## Verify the project

```sh
pnpm exec playwright install --only-shell chromium
pnpm check
```

On Linux, add `--with-deps` to the browser installation command if system libraries are missing. The checks cover Prettier, ESLint, TypeScript, unit tests, the production build and Chromium interactions. Run `pnpm test` or `pnpm test:e2e` to run either suite separately.

**[Digital acceptance passed](docs/acceptance.md). Workshop verification is pending.** The example outline comes from a photograph. Laser software import, a measured 100% print and alignment against the actual part still need workshop verification. See the [placement checklist](docs/editor-guide.md#print-a-placement-sheet).

## Explore the code

| Start with | What to look for |
| --- | --- |
| [App.tsx](src/app/App.tsx) and [store.ts](src/store.ts) | How React, Mantine and Zustand coordinate editor modes, selection and undo history |
| [Template controller](src/editor/template/useTemplateTools.ts) | How calibration and shape edits move from a draft to a committed design |
| [Project files](src/project/files.ts) | How Zod validates saved projects and preserves compatibility with earlier versions |
| [Editor guide](docs/editor-guide.md) | Supported SVG features, local projects, guides, machine setup and printing |
| [Early prototype](docs/prototype/workspace.html) | The original interaction study, available as a standalone HTML file |

## Licensing and credits

The original project code is shared for review without a public license. Third-party materials retain their own terms. See [credits and licensing details](docs/attribution.md).
