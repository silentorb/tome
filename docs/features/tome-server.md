# Tome server (TS implementation)

## Summary

> **Contract (Core Tome):** the server config file (v1/v2 `dataStores`, `sync`, `userCorpora`, `authorization`, `services`), environment variables and startup readiness are specified in tome-spec [interface/server-config.md](../../../tome-spec/docs/interface/server-config.md). The host's layering is in [architecture/overview.md](../../../tome-spec/docs/architecture/overview.md).
>
> This doc covers the TS host package and its TS-only features (profiling).

**tome-server** is the process host:
1. it loads `dataStores` from JSON config;
2. it wires observer sync via Imp `sync.graph` ([tome-sync.md](./tome-sync.md));
3. it builds `TomeGraphServices` through `tome-db`;
4. it starts zero or more service modules (default `tome-http`).

The editor webview is a client of the HTTP service, not part of this package.

## When to read this

- Running or configuring the API without the editor
- Adding a service module
- Store, cache and HTTP wiring

## Package graph

| Package | Role |
| --- | --- |
| `tome-graph-interfaces` | Domain DTOs + `TomeGraphServices` |
| `tome-service-interfaces` | Store, cache and service-module contracts |
| `tome-flatfile` | Flatfile `TomeDataStore` (owns change watching) |
| `tome-sqlite` | SQLite `TomeQueryCache` |
| `tome-db` | Domain queries and mutations, plus content ↔ cache sync |
| `tome-http` | Implements `TomeServiceModule`: HTTP routes + client SDK |
| `tome-server` | Config loader, wiring, starts services |
| `tome-editor` | Browser UI only (Doc) |

**Don't** import `tome-http`, `tome-flatfile` or `tome-sqlite` in `tome-server` production sources. Load them through config `dynamic import`. Tests may use `devDependency` entries.

## Config files

- `packages/tome-server/config/tome-server.json` is the package default. It is v1 and sets `allow-everything` explicitly. Override it with `TOME_SERVER_CONFIG`.
- Workbench solo: `tome-server.workbench.json`. A SoT-only example: `tome-server.postgres.example.json`.
- Production and remote hosts should set `deny-everything` or `authorization-model`, not copy the package default.

## TS behavior

- Normalization auto-injects a sync-fed `tome-search-sqlite` entry for the flatfile+sqlite shape.
- Bootstrap: `openDataStoreSession` → graph services without waiting for the rebuild → start services (HTTP binds) → `ensureReady()` + `runInitialFull` + Git tip baselines → mark ready, then `startWatching()`.
- `TomeGraphServices` methods return Promises. Long SQL runs in the SQLite worker.
- Startup logs: `[tome-server]` config lines, then `Tome API listening on …` (possibly before sync finishes), then `[tome-sync]` progress, then `[tome-server] graph ready (…ms)`.

## Run

```bash
bun run server:dev
# alias: bun run editor:api
```

## Request / SQL profiling (opt-in, TS-only)

Profiling is **off** by default: one boolean check per request and per statement. Its vocabulary follows **OpenTelemetry spans**, without the OTel SDK.

| Knob | Purpose |
| --- | --- |
| `TOME_PROFILING=1` | Slow-span capture (HTTP + SQL + INTERNAL) |
| `TOME_PROFILING=verbose` | Record every span |
| `TOME_PROFILING_SLOW_MS` | Threshold (default **100**) |
| `TOME_PROFILING_DB_PATH` | Profiling SQLite (default: `tome-profiling.sqlite` next to the cache) |
| `TOME_PROFILING_LOG=1` | Mirror spans to stderr |
| `TOME_PROFILING_MAX_MB` | Soft retention ceiling (default **32**) |
| `TOME_PROFILING_BATCH_DELETE_MB` | Oldest-span batch to delete near the ceiling (default **4**) |
| `services[].options.profiling` / `.slowMs` | The same settings, through config |

### Spans table

The table is `spans`, with columns:
- `trace_id` (32 hex), `span_id` (16 hex), `parent_span_id`;
- `name`, `kind` (`SERVER` / `CLIENT` / `INTERNAL`);
- `start_time` (ISO), `duration_ms`;
- `attributes` (JSON).

**Attributes.** Common keys are `http.method`, `http.route`, `http.status_code`, `url.query`, `db.system`, `db.operation`, `db.statement`, `db.rows` and `db.params_count`. A recorded parent may carry `residual_ms`.

**What is traced:**
- every `GraphDatabase` statement, and the FTS SQLite, emits CLIENT spans;
- nested work shares one trace through `AsyncLocalStorage`;
- in non-verbose mode, the direct children of a slow parent are still flushed.

| Area | Span names | Branch attributes |
| --- | --- | --- |
| Table window routing | (attrs on parents) | `table.backend`, `table.has_search`, `table.reasons` |
| Table search | `table.search.scopeIds`, `table.search.window` | `table.*`, `search.has_searcher`, `search.scope_size` |
| Table enrich / hydrate | `table.enrich`, `table.hydrateRelationCells` | `table.row_count`, `table.relation_column_count` |
| Relation tables | `getRelationTableSection`, `relation.*`, `listRelationshipsFromSourceWindow`, `relationWindow.*` | `relation.*` |
| Membership compiler | `memberPage.analyze` / `.bind` / `.plan` / `.emit` | `member.*` |
| Membership execute | `listMemberPage` / `listMemberPageNodeIds`, `memberPage.count` / `.page` / `.mapRows` | `member.*` |
| Dyn expression indexes | `exprIndex.ensureAll`, `exprIndex.ensure` | `exprIndex.path`, `.status`, `.digest`, `.in_flight` |
| Imp execute | `imp.compile`, `imp.execute`, `imp.search` | `imp.backend` |

**Retention:** before each insert, used pages are measured. At the ceiling, the oldest batch is deleted first.

**Failure handling:** persistence is best-effort and never fails a request.

**Debug routes (TS-only, 404 when profiling is off):**
- `GET /api/debug/profiling` returns `{ config, dbPath, schema: "spans" }`.
- `POST /api/debug/profiling/execute-imp` with `{ graph }` runs an Imp query against `spans` (no pathing).

Containers take these env vars at runtime. Workbench Compose forwards `TOME_PROFILING*` ([container.md](./container.md)).

Out of scope: OTel packages, OTLP, `traceparent`, span status/events/links.

## See also

- [web-api-design.md](./web-api-design.md), [tome-editor.md](./tome-editor.md), [tome-db.md](./tome-db.md), [extensions.md](./extensions.md), [multi-corpus.md](./multi-corpus.md), [container.md](./container.md), [graph-store.md](./graph-store.md)
