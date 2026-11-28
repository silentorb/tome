# Search (TS implementation)

## Summary

> **Contract and design (Core Tome):**
> - search roles, browse vs search, and `searchAvailable`: tome-spec [model/querying.md § Search](../../../tome-spec/docs/model/querying.md#search) and [interface/web-api.md](../../../tome-spec/docs/interface/web-api.md#get-apinodessearch);
> - searcher and index guidance: [architecture/search.md](../../../tome-spec/docs/architecture/search.md).
>
> This doc covers the TS searcher packages and the editor surfaces.

Search is provided by **`searcher`** extension components. They are bound to the two roles in `content/model/extensions.json` with `search.title` / `search.content` (component ids).

| Role | Editor surfaces (Doc) | Typical backend |
| --- | --- | --- |
| `title` | `@` mentions, `RecordLinkPicker` | `tome-search-like` |
| `content` | Global search (Ctrl/Cmd+K), table `q` | `tome-search-sqlite` (FTS5) |

Contracts live in `tome-interfaces/search`: `TomeSearch`, helpers (`buildSearchMatchPreview`, `resolveSearchWindowBounds`, …) and `TomeSearchBackend` (`search` + `close`, optional `syncEndpoint`).

| Package | Behavior |
| --- | --- |
| `tome-search-like` | Title-only SQL `LIKE`, with relevance ranking in TS; `search` + `searchWindow` |
| `tome-search-sqlite` | FTS5 sync sink + searcher (`bm25` over title/alias/body), with `syncEndpoint` |
| `tome-postgres` `createPostgresFtsModule` / `openPostgresFtsSearch` | Same-database `tsvector` / `ts_rank_cd`, with no sync |

Meilisearch is deferred ([tasks/tome-meilisearch.md](../../tasks/tome-meilisearch.md)).

## TS rules

- If `search` is omitted and exactly one searcher is enabled, that searcher fills both roles. Several enabled searchers without `search` fail at load.
- Normalize auto-injects a `tome-search-sqlite` `dataStores` entry (`fts`) for the flatfile+sqlite topology. The default sync graph (or `ensureFtsObserveEdges`) wires every flatfile corpus into it.

## Behavior

```
extensions.json search.{title,content}
  → ExtensionServerRuntime opens TomeSearch per component
  → ComposedGraphStore.setSearchRoles
  → Imp search (searchRole) / graph-services.search / HTTP ?role=
```

### Table `q` vs Imp `search` vs Recent (Doc)

| Concern | Treatment |
| --- | --- |
| Imp `type: "search"` | Collection operator. `ExecuteImpContext.searchRole` picks the role |
| Editor table `q` | Content searcher via `searchWindow`, as a prior operator in the [uniform window pipeline](./views.md) |
| Sidebar Recent | `recentNodesGraph` via `GET /api/nodes/recent`, run with `queryImpSql` |
| Empty global / picker / `@` `q` | Title-ordered browse (`listRecentNodes`) |

## Verification

- `bun run --filter tome-search-like test`
- `bun run --filter tome-search-sqlite test`

## See also

- [searchers.md](../extensions/searchers.md), [tome-sync.md](./tome-sync.md), [extensions.md](./extensions.md), [tome-editor.md](./tome-editor.md)
