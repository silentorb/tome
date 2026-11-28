# Tome sync wiring (TS implementation)

## Summary

> **Contract and design (Core Tome):**
> - observer wiring (`dataStores` + `sync.graph`), the built-in node types `tome.sync.store` / `tome.sync.gitWatch`, sync signals and scopes, fan-in and readiness: tome-spec [architecture/sync.md](../../../tome-spec/docs/architecture/sync.md);
> - config keys: [interface/server-config.md](../../../tome-spec/docs/interface/server-config.md).
>
> This doc covers the TS packages and workspace configuration.

Flatfile's product role is **optimal Git storage**, not a live write API for agents. Workspace hosts usually use `tome.sync.gitWatch` → sinks, so that API disk writes aren't applied twice through content FS watch. Queryable SoT-only configs (for example Postgres `dataStores`) have no flatfile sources.

## When to read this

- Configuring multiple flatfile corpora + a SQLite cache
- Choosing content-FS vs Git watch
- Changing the sync fabric or `CacheSync`

## TS notes

- `publishMutation` runs the flatfile Git persist **in parallel** with sink apply (with preview).
- The Git watch tip is stored in cache `meta` as `git_watch_commit:<storeId>`. The host needs a `git` binary on `PATH`. Release images install it through `docker/install-runtime.sh`.
- Multi-flatfile sessions still derive `CompositeStore` (or solo `ContentStore`) for domain CRUD, dual-write and active-corpus chrome.
- Non-SQLite sinks (for example `tome-search-sqlite` FTS) are extra `dataStores` entries with explicit observe edges ([search.md](./search.md)).

## Configuration (workspace Git-watch example)

```json
{
  "version": 2,
  "dataStores": {
    "marloth": { "module": "tome-flatfile", "export": "createFlatfileModule", "options": { "contentPath": "…/marloth-story/content", "access": "readwrite" } },
    "session-cache": { "module": "tome-sqlite", "export": "createSqliteModule", "options": { "dbPath": "…/session.sqlite" } }
  },
  "sync": {
    "queryStoreId": "session-cache",
    "graph": {
      "nodes": [
        { "type": "tome.sync.gitWatch", "inputs": { "storeId": "marloth" } },
        { "type": "tome.sync.store", "inputs": { "storeId": "session-cache" } }
      ],
      "edges": [
        { "id": "obs:marloth->cache", "from": { "node": "git:marloth", "port": "observeOut" }, "to": { "node": "sink:session-cache", "port": "observeIn" } }
      ]
    }
  }
}
```

## Package split

| Role | Package / import |
| --- | --- |
| Imp sync fabric (node catalog, wire, publish, registry) | `tome-mir`: `import { wireSyncGraph, … } from "tome-mir"` |
| Host session open, flatfile/sqlite adapters, git tip watch | `tome-db/sync-session`: `import { openDataStoreSession } from "tome-db/sync-session"` |
| CacheSync apply engine | `packages/tome-db/src/content/sync.ts` |
| Sync contracts (`SyncEndpoint`, `SyncSignal`, scopes) | `tome-service-interfaces/sync` |

The fabric registry holds endpoints only. Host handles (search backends, flatfile stores) live on `DataStoreSession`.

## Verification

- Fabric: `packages/tome-mir/tests/`
- Host session, git watch, CacheSync: `packages/tome-db/tests/sync/`, `packages/tome-server/tests/`
- Timing baseline: `packages/tome-db/tests/content/cache-sync-benchmark.test.ts`
- Full suite: `bash scripts/run-in-tome.sh run test` (workbench)

## Implementation pointers

| Area | Path |
| --- | --- |
| Imp fabric | `packages/tome-mir/src/` |
| Host session / adapters / git watch | `packages/tome-db/src/sync/` |
| Server config parse | `packages/tome-server/src/load-services.ts` |
| CacheSync | `packages/tome-db/src/content/sync.ts` |

## See also

- [multi-corpus.md](./multi-corpus.md), [tome-db.md](./tome-db.md), [graph-store.md](./graph-store.md), [tome-server.md](./tome-server.md)
