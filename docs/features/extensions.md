# Extension system

## Summary

The **extension system** lets projects register external packages that add Tome capabilities. Extensions are **libraries of components** configured in `content/model/extensions.json` and **loaded at runtime**. Each component kind exposes **separate integration contracts per consumer subsystem** (editor, html, server) defined in [`tome-interfaces`](../packages/tome-interfaces/) — not in this doc.

v1 implements **page-block** (custom in-body blocks), **searcher** (node search backends), and **authentication-provider** (SSO / IdP strategies; see [multi-user.md](./multi-user.md)).

## When to read this

- Registering or authoring extensions
- `content/model/extensions.json`
- Runtime loading, manifest API, subsystem module paths
- Page blocks in editor or static export

For contract details: [page-blocks.md](../extensions/page-blocks.md), [searchers.md](../extensions/searchers.md), [authentication-providers.md](../extensions/authentication-providers.md), and package [`tome-interfaces/AGENTS.md`](../packages/tome-interfaces/AGENTS.md).

## Requirements

### Registration

- Extension registration **must** live in `content/model/extensions.json` under the content root.
- Each enabled extension **must** list subsystem module paths it implements: `editorModule`, `htmlModule`, `serverModule`, `searcherModule`, `authenticationModule` (all optional).
- Components **must** declare `kind`, `implementationId`, and `extensionId`; hosts merge extension-level and component-level `params`.
- Hosts **must** dynamically import enabled extension modules at runtime (Bun `import()`).
- Extension packages **must not** depend on `tome-editor`, `tome-db`, or `tome-static-site`; they **must** depend on `tome-interfaces` for contracts.

### Searchers

- Components with `kind: "searcher"` register a `TomeSearch` via `searcherModule` (see [searchers.md](../extensions/searchers.md)).
- Searcher components bind to `title` / `content` roles via `extensions.json.search` (see [search.md](./search.md)); zero searchers means search is unavailable (`searchAvailable: false`).
- `slashMenu` is forbidden on searcher components.

### Authentication providers

- Components with `kind: "authentication-provider"` register via `authenticationModule` (see [authentication-providers.md](../extensions/authentication-providers.md)).
- At most **one** enabled authentication-provider; zero means no SSO routes (anonymous + prototype sessions still work).
- `slashMenu` / `roles` are forbidden on authentication-provider components.
- Kind contracts live in the host; IdP protocol stays in the extension (`tome-auth-oidc` is the reference OIDC implementation).

### Page blocks

- Storage **must** use shared `json {type="…"}` fences (see [page-blocks.md](../extensions/page-blocks.md)); `type` is a **role** resolved via component `roles`.
- Page-block components **should** declare `roles` (non-empty). When omitted, hosts default to `roles: [component.id]`.
- Do **not** encode kind in component ids (no `.block` / `.searcher` suffixes). Prefer component id = extension id when there is one component per extension; put author-facing names in `roles` (e.g. component `tome-query`, role `query`).
- Editor-only blocks **are valid** (no html module required).
- HTML rendering uses general-purpose `HtmlPageBlockRenderer` — not static-site-specific types.
- Registrations may set `interactive: true` so the editor mounts the React `Component` from the browser `editor.js` bundle instead of static HTML.
- When `interactive: true` but the browser bundle fails to load/register, the editor **must** show an explicit error (not the htmlModule snapshot). htmlModule output remains for the static site and for non-interactive blocks.
- Interactive blocks may call `ctx.openToolPanel` / `ctx.closeToolPanel` to show a host right tool panel for UIs that should not live inside Milkdown (see [page-blocks.md](../extensions/page-blocks.md)).

### Reload

- `extensions.json` changes **must** invalidate the loader cache (store change events → `CacheSync` + `invalidateExtensionsCache`).
- Editor API reloads extension modules when config mtime changes (`ExtensionServerRuntime.ensureLoaded()`). It also watches `extensions.json` itself, so a reload (and entering or leaving dormant mode) doesn't wait for a request. Concurrent callers share one in-flight reload.
- Browser `editor.js` bundles **must** rebuild when the extension package source tree mtime changes (not only when `extensions.json` changes), and responses use `Cache-Control: no-store`.
- Editor bundles are built in a **subprocess** (not in-process `Bun.build`) so `bun --watch` on the API server does not break bundling.
- Dev start sets `NODE_PATH` to tome’s `node_modules`, and dependency ensure (`docker/ensure-deps-dev.sh`, run by dev start and `run-in-tome.sh`) re-points **missing or dangling** peer links (`react`, `react-dom`, `@xyflow`, `@types/react*`) under sibling workspace packages such as `imp-graph-view` at tome’s copies (another workbench container may leave absolute links that do not resolve here; `tsc` resolves peers from the package directory, not `NODE_PATH`). Bun’s `import()` prefers a broken local link over `NODE_PATH`, which otherwise surfaces as opaque `Bun.build failed … Bundle failed` for editor modules that pull those peers.

### Loading and dormant mode

Extensions load **all or nothing**. A load, at startup and on each reload:

1. reads `extensions.json` (stage `configuration`),
2. imports every enabled extension's modules, each within **30 s** (stage `import`),
3. **builds every editor bundle**, each within **120 s** (stage `editor_bundle`); the builds warm the bundle cache, so `/api/extensions/:id/editor.js` serves them at once,
4. opens the configured searchers (stage `searcher`) and authentication provider (stage `authentication`).

The new set is staged beside the one in use and swapped in only when every step worked. Requests keep using the current state while a reload runs. During the **first** load, after the cache is synced, health reports `ready: false` with phase `load_extensions` (gated routes return the usual `cache_syncing` 503), so a server is never reported ready with no extensions loaded. Failing imports run one after another, so a startup with several hung imports takes up to 30 s each before it reports dormant mode.

When anything fails, the server goes **dormant**: it stays up just enough to report that it isn't operating, and why.

- `GET /api/health` returns `ready: false` plus `dormant: { reason: "extensions", message, failures: [{ extensionId, stage, message }] }`.
- Every route that's gated during cache sync returns `503 { "error": "dormant", "dormant": … }`. Sign-in routes do too when a failure has stage `authentication`.
- The editor shows a "Tome is dormant" panel listing the failures, polls health, and returns to the page once the server operates again.
- The server logs `[tome-server] dormant: …` with each failure, then `[tome-server] operating again` when it recovers.

A dormant server doesn't retry on its own. It operates again after a reload that works, triggered by an `extensions.json` change, or after a restart. Bun may cache a module that failed to import, so fixing a broken module's **environment** (rather than the configuration) can need a restart. A timed-out import can't be cancelled; it lingers until restart.

The contract is in tome-spec [`web-api.md`](../../../tome-spec/docs/interface/web-api.md) (Readiness → Dormant mode). Implementations without extensions (tome-rust-server) never report it.

### Out of scope (v1)

- Config UI for extensions
- Marketplace / remote unsigned extensions
- Independent front/back configuration rows for a single logical component

### Authorization modules / shell providers

**authentication-provider** is shipped (phase 2). **Denial authorizers** (phase 3a) use a single `Authorizer` interface; built-ins are selected from `tome-server.json`. Optional extension `authorizationModule` registers an alternate implementation (minimal config — Authorization Model type ULIDs live in `ontology.json`, not extension params)—see [authorization-authorizers.md](../extensions/authorization-authorizers.md). Later phases may add shell/admin kinds and Filtering/Probing seams. Fail-closed defaults and call sites stay in core.

## Design rationale

### `tome-interfaces` vs extension system

Integration **contracts** live in `tome-interfaces` (general-purpose). The **extension system** (this feature) handles discovery, config, and runtime loading. Future non-extension consumers may use the same interfaces.

### Per-consumer modules

A logical component (e.g. Timeline) links subsystem implementations by `implementationId` but loads **separate modules** per consumer. Avoids god objects and keeps editor, html, and server layers isolated.

### Prototype stage

No backwards-compatibility guarantees. Refactor hosts and contracts freely.

## Behavior / pipeline

```
extensions.json
  → tome-db loadExtensionsFromContent / resolveExtensionsManifest
  → Editor API: import editorModule + htmlModule + serverModule → register hosts
  → Webview: GET /api/nodes/:id includes page_block.editorHtml; GET /api/extensions (manifest) for interactive bundles; POST prepare-editor-body for slash-menu insert/preview only
  → Static generate: import htmlModule → render bodyHtml
```

## Inputs / outputs / artifacts

| Path | Role |
| --- | --- |
| `content/model/extensions.json` | Extension + component registration |
| `packages/tome-interfaces/` | Integration contracts + fence parse |
| `packages/tome-server/src/extensions/` | Server runtime, manifest, bundle route |
| `packages/tome-editor/src/webview/extensions/` | Slash menu for page blocks |
| `packages/tome-static-site/src/extensions/` | HTML subsystem loader |
| `packages/tome-extension-fixture/` | Test/reference extension |
| `packages/tome-spatial-graph/` | Spatial graph page block (cytoscape SVG) |
| `packages/tome-query/` | Imp-backed custom table page block |

Hosts expose **`ExtensionGraphQueryServices`**, **`ExtensionGraphMutateServices`**, **`ExtensionSchemaQueryServices`**, **`ExtensionExecuteImpServices`**, and **`ExtensionCorpusQueryServices`** (`tome-interfaces/extension-services/*`) to server block handlers via factories in `tome-db`. HTML renderers may return async `renderHtml()` results.

## Configuration

`extensions.json` shape:

```json
{
  "version": 1,
  "extensions": [
    {
      "id": "my-ext",
      "enabled": true,
      "editorModule": "my-ext/editor",
      "htmlModule": "my-ext/html",
      "serverModule": "my-ext/server",
      "params": {}
    }
  ],
  "components": [
    {
      "id": "my-ext",
      "extensionId": "my-ext",
      "kind": "page-block",
      "implementationId": "my-block",
      "label": "My block",
      "enabled": true,
      "roles": ["my-role"],
      "slashMenu": { "group": "custom", "order": 10 },
      "params": {}
    }
  ]
}
```

Module paths resolve as workspace package names (e.g. `tome-extension-fixture/editor`) or paths relative to the content root.

## Quick start

1. Author a package with `tome-interfaces` contracts (see fixture).
2. Add rows to `content/model/extensions.json`.
3. Restart editor API / rebuild static site.

## Verification

```bash
bun test packages/tome-interfaces/tests
bun test packages/tome-db/tests/extensions.test.ts
bun test packages/tome-editor/tests/extensions
bun test packages/tome-editor/tests/webview/page-block-menu.test.ts
bun test packages/tome-server/tests/api/prepare-editor-body-api.test.ts
bun test packages/tome-server/tests/extensions        # incl. dormant.test.ts
bun test packages/tome-http/tests/dormant-gate.test.ts
bun test packages/tome-static-site/tests/extensions
```

## Implementation pointers

| Module | Responsibility |
| --- | --- |
| `tome-db/src/extensions/` | Parse/load `extensions.json`, resolve manifest |
| `tome-server/src/extensions/runtime.ts` | Server-side dynamic import + manifest + prepare-editor-body; staged reload, load failures, dormant status |
| `tome-http/src/handler.ts` | Dormant 503 gate and health `dormant` |
| `tome-editor/src/webview/components/DormantPanel.tsx` | Editor's dormant panel (state in `useCorpora`, reported by `dormant-reporting.ts`) |
| `tome-editor/src/webview/extensions/` | Slash menu for page blocks |
| `tome-static-site/src/lib/page-block-html.ts` | HTML pipeline during generate |

## See also

- [page-blocks.md](../extensions/page-blocks.md)
- [tome-editor.md](./tome-editor.md)
- [web-api-design.md](./web-api-design.md)
- [static-website.md](./static-website.md)
- [multi-user.md](./multi-user.md) — planned auth / authz provider kinds
