# AGENTS Guide — Tome

## Repository purpose

**tome** holds domain-agnostic packages for git-tracked design graphs. Domain-specific node IDs, navigation, and workspace identity belong in each project's `content/model/corpus.json` — not in package source.

## Core Tome and Doc Tome

TS tome implements two layers (working titles):

- **Core Tome**: the graph data model, storage, ontology, corpora, querying, access, server config and Core HTTP API. Its **language-neutral contract is [tome-spec](../tome-spec/AGENTS.md)** (model / interface / architecture). Core feature docs in `docs/features/` keep only TS notes.
- **Doc Tome**: the documentation system and editor on top: pages, views, page blocks, body semantics, dynamic properties, sequencing, static site, editor routes. Specified by this repo's feature docs.

**Core contract changes update tome-spec in the same change.** That means storage format, Core model-file fields, server config/env, and Core HTTP routes. Doc Tome must not change the meaning of Core fields, and Doc payloads go on Doc routes, not Core routes. Known TS deviations from tome-spec are listed in [`docs/features/web-api-design.md`](./docs/features/web-api-design.md).

The complete workspace package inventory (roles table + dependency diagram) lives in [`packages/README.md`](./packages/README.md). Each package has a brief **`README.md`** (context) and **`AGENTS.md`** (how to work in the package).

## Project context

- Run tests: `bun run test` at repo root (weighted gate via [`scripts/run-weighted-tests.ts`](./scripts/run-weighted-tests.ts); typecheck first). Strict all-or-nothing: `bun run test:raw`. See [`docs/features/testing.md`](./docs/features/testing.md).
- Typecheck only: `bun run typecheck` at repo root (all workspace packages with a `typecheck` script, including Imp via `../imp-ts/packages/*`). Treat typecheck failures as blocking when changing TypeScript.
- Feature specs: [`docs/features/`](./docs/features/) (read only the doc matching your task).
- Optional backlog: [`tasks/`](./tasks/) — Git-tracked ideas; not required for every change.
- Package notes: each package's `README.md` (context) and `AGENTS.md` (implementation).
- **Package inventory:** When adding, removing, or renaming a `packages/*` workspace package, update the table **and** mermaid diagram in [`packages/README.md`](./packages/README.md) in the same change (see the checklist there). Do not maintain a second package table or diagram in the root README.
- TypeScript-to-TypeScript imports are extensionless (no `.ts` suffix).
- **SQLite schema:** do not add JSON bag columns for structured maps by default — see [`packages/tome-sqlite/AGENTS.md`](./packages/tome-sqlite/AGENTS.md) (user approval required for exceptions).
- **Regression tests:** When fixing table views, dynamic fields, or related API bugs, add a regression test in the same change. Prefer an **essential**, durable assertion; do not mark regression coverage nonessential unless the user waives a hard gate.
- **UI tests:** New or changed React UI (editor webview, interactive page blocks, extension components) should include tests using **`bun:test`**, **`@testing-library/react`**, and **happy-dom** (`@happy-dom/global-registrator` via `--preload`). Follow the setup in `tome-editor` or `tome-query` (`tests/test-setup.ts`). Do not introduce a different DOM test runner for Tome UI packages.

### Robust UI testing

Essential tests should be **deterministic, reliable, and durable**. Prefer essential coverage when a case can meet that bar. Examples of good essential shape (not a checklist that unlocks essential tier or dropping `nonessentialTest`):

- Assert on stable outcomes: mock call counts, returned state, role/label text after a click
- Use synchronous `fireEvent` (or `userEvent`) on elements that **remain mounted**
- Prefer testing close/handler paths via props/callbacks over DOM teardown side effects

**Don’t add brittle essential tests.** Use `nonessentialTest` from `tome-test-support` when the case still adds value but stays brittle. Examples of brittleness (not exhaustive; races are among the worst forms):

- `fireEvent` on a node whose handler synchronously unmounts that node
- Hard-coded `setTimeout` sleeps instead of fake timers or stable `waitFor` conditions
- `waitFor` with async callbacks or mock-only assertions without DOM settlement
- Window/document-level keyboard listeners without guaranteed teardown
- Assertions that depend on happy-dom layout quirks (zero `clientWidth`, etc.)

**Nonessential** means lower weight in the gate (always run); not a skip/config toggle. Details: [`docs/features/testing.md`](./docs/features/testing.md).

## Environment

| Variable | Purpose |
| -------- | ------- |
| `TOME_CONTENT_PATH` | Content root (`content/`) for solo sessions |
| `TOME_CORPORA` | Multi-corpus session: `id=/abs/path[:readonly]` pairs (comma-separated); see [`docs/features/multi-corpus.md`](./docs/features/multi-corpus.md) |
| `TOME_DB_PATH` | SQLite cache (default: `{content}/../data/tome.sqlite`; mixed sessions must use a dedicated session path) |
| `TOME_EDITOR_API_PORT` | HTTP API port (default 3847; historical name) |
| `TOME_EDITOR_DEV_HOST` | Vite bind host (default `127.0.0.1`; use `0.0.0.0` in containers) |
| `TOME_SERVER_CONFIG` | Path to `tome-server.json` (service module list) |
| `IMP_ROOT` | Path to Imp sibling (default `../imp-ts`; `/opt/imp-ts` in the release image) |

## Workbench integration

In **silentorb-workbench**, this repo is a sibling checkout (`../tome`; container path `/workspaces/tome`). The Compose `tome` service builds [`docker/Dockerfile.dev`](./docker/Dockerfile.dev) locally and runs `editor:dev` with `TOME_CONTENT_PATH` pointing at the domain repo (e.g. marloth-story `content/`). Rebuild that image after changing `docker/install-runtime.sh` or related toolchain files — not after every lockfile bump (dev installs deps at runtime).

Root `package.json` workspaces also include `../imp-ts/packages/*` so `tome-query` can depend on Imp (`imp-core-types`, `imp-sql`, …) while Imp remains a sibling repo mounted at `.mnt/imp-ts/`.

**Containers:** see [`docs/features/container.md`](./docs/features/container.md). The **release** image (`docker/Dockerfile.release`, published to `ghcr.io/silentorb/tome`) bakes all dependencies at build time and runs offline.

## Compatibility

**Responsible prototyping:** external-facing contract changes default to dual-support (new + legacy for a few versions) with an entry in the legacy registry. Ask the user only when dual-support is costly or unclear. Core-surface policy and registry: [tome-spec `interface/compatibility.md`](../tome-spec/docs/interface/compatibility.md). Doc/TS-surface registry: [`docs/features/compatibility.md`](./docs/features/compatibility.md).

## Versioning

Packages use **0.x semver** (`0.MINOR.PATCH`). While `MAJOR` is 0, treat **`MINOR` as the API epoch** — bump it (reset `PATCH`) for breaking changes or new functionality; bump `PATCH` for backwards-compatible fixes only.

Internal workspace dependencies use caret-locked ranges: `"tome-db": "workspace:^0.2.0"`, `"imp-core-types": "workspace:^0.2.0"`. When a dependency's `MINOR` epoch changes, direct dependents must bump their `MINOR` too and update the range — including cross-repo when imp-ts packages change.

**Root `tome` version** (repo-root `package.json`) is the **release / container** version. Bump it only on **bump** / **commit and bump** (with the local `v*` tag) — not on plain **commit**. Git tag `v<version>` must match the root version; see [`docs/features/container.md`](./docs/features/container.md).

**Agent flow (packages):** on **bump**, review commits since the last `v*` tag, classify each touched package (`minor` or `patch`), then run `bash scripts/bump-version.sh <package> <level>` from **silentorb-workbench** (or the thin delegator in this repo: `bun scripts/bump-version.ts`). The script scans tome and imp-ts packages for range updates and cascades on `minor`. Refresh lockfiles with `--install` or manually: `bun install` in both `../tome` and `../imp-ts` when imp packages change. Reconcile bump levels at bump time — see workbench [`plan-commit-workflow.mdc`](../../.cursor/rules/plan-commit-workflow.mdc). Plain **commit** does not bump versions.

**Agent flow (after plan implementation):** before awaiting commit approval, print a **bump preview** for this repo when the change set is tag-relevant: workspace packages (current → proposed next + `minor`/`patch` why), cascades, proposed root `tome` version, and resulting `v*` tag **if** the user later says **bump** or **commit and bump**. Do not bump or tag until asked. Details: workbench `plan-commit-workflow.mdc` § After plan implementation.

**Agent flow (release):** when the user says **bump** (or **commit and bump** after work commits), bump touched workspace packages + root `tome` in dedicated version commits, then create a local annotated tag with `bash scripts/git-tag-version.sh tome`. Do **not** push — the user pushes commit + tag when ready for GHCR semver.
