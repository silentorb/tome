# Tome database (TS implementation)

## Summary

> **Contract (Core Tome):** the graph model, storage format and cache design are specified language-neutrally in tome-spec:
> - [model/graph.md](../../../tome-spec/docs/model/graph.md): nodes, relationships, projections, enums, archive
> - [interface/storage-format.md](../../../tome-spec/docs/interface/storage-format.md): `content/` layout and file formats
> - [architecture/query-cache.md](../../../tome-spec/docs/architecture/query-cache.md): cache tables, promoted columns, enum encoding
> - [architecture/sync.md](../../../tome-spec/docs/architecture/sync.md): startup sync and readiness
>
> This doc covers how the TypeScript packages implement them.

| Package | Role |
| --- | --- |
| `tome-flatfile` | Flatfile `ContentStore` / `TomeDataStore`: codecs, model loaders, change watching |
| `tome-sqlite` | SQLite `GraphDatabase` / `TomeQueryCache` (`SCHEMA_VERSION` in `src/schema.ts`) |
| `tome-db` | Domain queries and mutations, plus the `CacheSync` / `TomeWriteContext` bridge |

`tome-server` loads the store and cache as config modules and injects them into `tome-db`. The flatfile store may be a **composite** over several corpora ([multi-corpus.md](./multi-corpus.md)). The default cache is `data/tome.sqlite` next to `content/` (gitignored).

## When to read this

- `packages/tome-flatfile/`, `packages/tome-sqlite/`, `packages/tome-db/`
- Editing or migrating graph data in place
- Cache schema bumps

For what design nodes *mean*, read the corpus's own `docs/ontology.md` alongside this.

## Editing the graph (agent workflow)

Flatfile under `content/` is the **Git storage** for a corpus. Make mutations through the editor HTTP API / `TomeWriteContext`, which runs Imp sync fan-out in parallel into the session cache. Hand-editing markdown is not a supported live write API.

- Commit changes under `content/`. Never commit `data/tome.sqlite` (or legacy `data/marloth.sqlite`), or the `*.sqlite-wal` / `*.sqlite-shm` sidecars.
- After bulk Git updates made outside a running editor, or after wiping the cache, restart the editor API or run `bun run content:sync`. Workspace hosts usually use Git tip watch (`tome.sync.gitWatch`), described in [tome-sync.md](./tome-sync.md).
- **Schema changes:** bump `SCHEMA_VERSION` in `tome-sqlite/src/schema.ts`, migrate existing rows in place, and document the steps in the commit notes.

## Local SQLite is ephemeral-only

The TS stack follows tome-spec's rule that durable data lives only in text ([query-cache.md § What it holds](../../../tome-spec/docs/architecture/query-cache.md#what-it-holds)).
- Gitignored text holds non-shared preferences and secrets (for example `.tome/user-settings.json`, a Doc Tome file).
- The profiling DB `tome-profiling.sqlite` is ephemeral.
- Remote / Neo4j-authoritative compositions are chartered in [multi-user.md](./multi-user.md) and `tasks/neo4j-support.md`.

## Legacy compatibility (TS)

Core legacy surfaces are registered in [tome-spec compatibility.md](../../../tome-spec/docs/interface/compatibility.md). These TS-only and Doc-side legacy reads remain:

| Surface | Policy | Location |
| --- | --- | --- |
| `marloth:` / `marloth://node/` body URLs (Doc) | Supported indefinitely | `packages/tome-flatfile/src/markdown-links.ts` |
| `MARLOTH_*` environment variables | Deprecated aliases for `TOME_*` | `packages/tome-flatfile/src/content/paths.ts`, `packages/tome-server/src/paths.ts`, static-site config |
| `data/marloth.sqlite` | Used when `data/tome.sqlite` is absent | `packages/tome-flatfile/src/content/paths.ts` |
| `.marloth/user-settings.json` (Doc) | Legacy settings directory | `packages/tome-server/src/paths.ts` |
| `marloth.graph.*` browser `localStorage` (Doc) | Dual-read for Graph Explorer prefs; writes use `tome.graph.*` | `packages/tome-editor/src/webview/graph-preferences.ts` |

## TS behavior notes

- **Relationship type resolution on write.** `resolveRelationshipTypeIdForLink` resolves by relationship type ULID, by directed projection type, or by table-schema relation column. It throws `LinkResolutionError` / `UnknownRelationshipTypeError` otherwise. Audit a content dir with `packages/tome-db/scripts/audit-relationship-resolution.ts`.
- **Node ids** are minted by `generateNodeId()` (`node-create.ts`).
- **Node cache shape (v12+).** Sync packs frontmatter plus `body` into a property map for `upsertNode`. `GraphDatabase` splits the promoted keys onto `nodes` columns and puts the rest in `node_properties`. `getNode` reassembles the bag.
- **Relationship cache shape (v13+).** Promoted `ordinal` / `order` / `priority` are columns, and the rest go in EAV. Enum decode runs through `propertyCodec` (`tome-db/src/enum-codec.ts`).
- **Composed-host inventory reads.** On `ComposedGraphStore`, `listNodeIds` and `isNodeArchived` read the session cache. Graph export uses a live-only cache path.
- **Type tables** are detected by `isTypeTableNode` in `node-capabilities.ts`.
- **Read paths** take `TomeGraphStoreQueryable` / `RelationshipReadStore` (`graph-store/relationship-read.ts`). **Write paths** go through `ctx.graphStore` (`graph-store/relationship-write.ts`). See [graph-store.md](./graph-store.md).

### Markdown body links (Doc Tome)

Node bodies are **Extended Markdown**: CommonMark + GFM plus Tome encodings. The editor API uses `NodeBodyDocument` (`parseStorageBody` / `documentToStorageBody` in `tome-db`); see [tome-editor.md](./tome-editor.md) § Extended Markdown. Link forms:

| Form | Example | Title source |
| --- | --- | --- |
| Static | `[Custom label](./{nodeId}.md)` | Stored anchor text |
| Dynamic | `[[{nodeId}]]` | The target node's `properties.title` at render time |

Helpers: `expandDynamicNodeLinks`, `collapseDynamicEditorLinks`, `findMarkdownLinksToTarget`. Migration: `bun scripts/migrate-static-links-to-dynamic.ts [--dry-run]`.

## Cache sync at startup

`openContentGraph` and `openTomeWriteContext` (the default) **await** `CacheSync.ensureReady()` before returning. `tome-server` opens a deferred write context, binds HTTP immediately, then awaits the same path (alias `ensureReadyAsync()`). The readiness contract (health while syncing, `503 cache_syncing`) is in [tome-spec web-api.md § Readiness](../../../tome-spec/docs/interface/web-api.md#readiness).

- Progress is logged to stderr with the `[tome-sync]` prefix. Inject a `SyncProgressReporter` via `openTomeWriteContext(…, { progress })` or `new CacheSync(…, reporter)`. The server combines the console reporter with `createCacheSyncStatusTracker()`.
- Pre-warm the cache with `bash scripts/content-sync.sh` (forces `fullRebuild`, no HTTP). For the workbench multi-corpus session (`tome-session.sqlite`), use workbench `bash scripts/session-content-sync.sh`. Stop the tome service first if SQLite reports that the database is locked.

## Async cache and SQLite worker

`TomeQueryCache` and the `TomeGraphStoreBase` / `Queryable` methods return Promises. Production opens (`createSqliteModule` / `openDataStoreSession`) use a **Bun Worker** that owns sync `bun:sqlite` (`GraphDatabase`), and the main thread talks to it over RPC.
- Multi-step `BEGIN`…`COMMIT` work must use `cache.transaction(fn)`.
- `wrapSyncGraphDatabase` is for focused SQL unit tests only.

`GraphDatabase` (`packages/tome-sqlite/src/graph.ts`), the sync implementation inside the worker:
- `upsertNode`
- `listRelationshipsFromSource` / `listRelationshipsToTarget`
- `getNodeDetail` / `getNodePageDetail` (Doc page sections, with optional `rows` windows)
- `getDatabaseViewDetail` / `getRelationTableSection` (Doc, with `rowsWindow`; see [views.md](./views.md) § Lazy-loaded rows)
- `finalize()` (`PRAGMA optimize` + `VACUUM`)
- `{ clean: true }`

## Inputs / outputs / artifacts

| Path | Role |
| --- | --- |
| `content/` | Canonical property graph root |
| `data/tome.sqlite` | Local ephemeral query cache |
| `scripts/consolidate-relationships.ts` | One-time migration v1 → v2 relationships |
| `packages/tome-db/scripts/migrate-relationship-order.ts` | Reorder tuples for pinned relation endpoints, audit orientation, rebuild cache |
| `scripts/migrate-to-includes.ts` | Migrate associative relationship types to `includes` |
| `scripts/migrate-remove-via-database.ts` | Strip legacy `via_database` edge properties |
| `scripts/migrate-archive-to-includes.ts` | Migrate archive membership to the Archive hub |
| `scripts/migrate-archive-relationship-flags.ts` | Flag incident relationships of archived nodes |

## Quick start

```bash
bun -e "
import { GraphDatabase } from 'tome-db';
const db = new GraphDatabase('data/tome.sqlite');
console.log(db.counts());
db.close();
"
```

## Configuration

| Setting | Environment | Default |
| --- | --- | --- |
| Content directory | `TOME_CONTENT_PATH` (legacy `MARLOTH_CONTENT_PATH`) | `{repo}/content` |
| Cache database path | `TOME_DB_PATH` (legacy `MARLOTH_DB_PATH`) | `data/tome.sqlite` |

## Verification

- `bun test` in `packages/tome-db/`
- After content edits: `bun run content:sync`, then spot-check via `getNodeDetail` or the editor

## Implementation pointers

| Module | Responsibility |
| --- | --- |
| `packages/tome-sqlite/src/schema.ts` | DDL and version |
| `packages/tome-sqlite/src/graph.ts` | GraphDatabase API |
| `packages/tome-flatfile/src/content/relationships-file.ts` | Per-edge relationship JSON |
| `packages/tome-flatfile/src/migrations/relationship-order.ts` | Tuple orientation; `auditRelationColumnOrientation` |
| `packages/tome-flatfile/src/content/relationship-types-file.ts` | `associations.json` parse/serialize |
| `packages/tome-flatfile/src/relationship-types/load.ts` | Cached `associations.json` loader |
| `packages/tome-db/src/association-label.ts` | Role label helpers |
| `packages/tome-db/src/content/relationship-sync-expand.ts` | Content → projection expansion |
| `packages/tome-db/src/content/sync.ts` | Cache rebuild; store change subscriptions |
| `packages/tome-db/src/graph-export.ts` | Full graph and Graph Explorer LOD export |
| `packages/tome-db/src/node-page-sections.ts` | Page sections (Doc) |
| `packages/tome-db/src/database-view-relations.ts` | Relation-column hydration (Doc) |
| `packages/tome-db/src/table-presentation/` | Scope / group / sequence layers (Doc) |
| `packages/tome-flatfile/src/table-schemas/load.ts` | `table-schemas.json` loader |

## See also

- [sets.md](./sets.md), [schema.md](./schema.md), [multi-user.md](./multi-user.md), [graph-store.md](./graph-store.md)
- [graph-explorer.md](./graph-explorer.md), [table-presentation.md](./table-presentation.md) (Doc)
- [`packages/tome-db/AGENTS.md`](../../packages/tome-db/AGENTS.md)

## Future expansion

- **Multi-dimensional slicing**: more axes as types, properties or relationships
- **Weighted relationships**: numeric strength as a relationship property
