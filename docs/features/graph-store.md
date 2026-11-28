# Graph store API (TS implementation)

## Summary

> **Design (Core Tome):** the Base and Queryable tiers, read-only Imp queries, and SQL lowering vs interpretation are covered in tome-spec [architecture/graph-store.md](../../../tome-spec/docs/architecture/graph-store.md). The query contract is in [model/querying.md](../../../tome-spec/docs/model/querying.md).
>
> This doc covers the TS interfaces and adapters.

The TS tiers are **`TomeGraphStoreBase`** (imperative CRUD, workable on flatfile alone) and **`TomeGraphStoreQueryable`** (adds `executeImp`). Every I/O-facing method returns a Promise. The SQLite cache runs in a worker ([tome-db.md](./tome-db.md) § Async cache and SQLite worker).

## When to read this

- Third-party TS tools reading or writing `content/` without SQLite
- Adding persistence or query adapters
- Wiring `executeImp` for the editor, extensions or scripts

## TS interfaces

```typescript
executeImp(graph: Graph, context?: ExecuteImpContext): Promise<ImpCollectionResult>

type GraphStoreCapabilities =
  | { queryable: false }
  | { queryable: true; impExecution: "sql" | "execute" | ("sql" | "execute")[] };
```

| Backend | Path |
| --- | --- |
| **sql** | `compileImpGraphToTomeSql` → `queryAll` |
| **execute** | `imp-execution` → host RowSource ([`tome-imp-flatfile`](../../packages/tome-imp-flatfile/)) |

| Layer | Package | Role |
| --- | --- | --- |
| Flatfile I/O | `FlatfileGraphStore` | File persistence |
| Dynamic runtime | `imp-execution` | Walks the Imp DAG; read-only |
| Tome flatfile host | `tome-imp-flatfile` | RowSource over flatfile scans |
| SQL binder | `tome-imp-sql` | Compile to SQL |
| Composed host | `ComposedGraphStore` | Writes go to flatfile. Point/projection/incident reads and live record lookups come from the SQLite cache. `executeImp` goes to SQL. Internal `CacheSync`. Model JSON still comes from flatfile. Archived edges are flatfile-only |

**Editor vs integrator:** `TomeGraphServices` / HTTP serve application use cases. TS integrators use `TomeGraphStoreBase` / `Queryable` directly.

**Product Imp collection.** On composed hosts:
- chrome and HTTP Imp queries use `queryImpCollection`, which prefers `queryImpSql` (compile → one `queryAll`);
- Imp `search` delegates to role-bound `TomeSearch`;
- corpus operators resolve via `nodes.corpus_id`.

`GET /api/nodes/recent` (Doc) and the home fallback use `queryImpSql`. `POST /api/nodes/query` uses `queryImpCollection`.

### Standard Imp graphs (`tome-db`)

Hops use bare `association` (relationship type ULID) + `direction`.

| Graph factory | Purpose |
| --- | --- |
| `recentNodesGraph` | Recent nodes by `modified_at` |
| `typeMembersGraph(setNodeId, relationshipTypeId, direction)` | Type-table member ids |
| `searchNodesGraph` | Title/body search |
| `outgoingRelationshipsGraph` / `incomingRelationshipsGraph` | Projections from or to a node |
| `semanticPathFromAnchorGraph(anchorId, tokens, { ontology, startType })` | Filter to the anchor, then navigate and project semantically |

### Base-tier helpers

- **Writes:** `tome-db/src/graph-store/relationship-write.ts` (upsert/delete/merge/replace projections, corpus-targeted upsert, archive moves). Domain modules call these, never `ctx.store`.
- **Reads:** `relationship-read.ts` (`listRelationshipsFromSource`, `readStoreGetNode`, …) and `relationship-traverse.ts` (`listRelationshipsForComposite`, which prefers `queryAll` and falls back to Base iteration).
- **Table-presentation related-id hops** (Doc) use Imp semantic paths with a **minimal** PathOntology for the hop, plus `executeImp`.
- On `ComposedGraphStore`, point gets, projection and incident reads, live record lookups, body backlink scans and composite listing are served from the SQLite cache. `forEachRelationshipRecord({ includeArchived: true })` still walks flatfile.

## Database adapter family

Backends load as store/cache modules through `dataStores`, not as `extensions.json` kinds.

| Adapter | Location | Imp compile binder |
| --- | --- | --- |
| SQLite | `packages/tome-sqlite` | `packages/tome-imp-sql` |
| Neo4j | sibling `tome-neo4j` | `tome-imp-cypher` |
| Postgres | sibling `tome-postgres` | `tome-imp-postgres` |

A shared, lowest-common-denominator structure across adapters is nice to have but not required. When one adapter changes fundamentally, mirror the change in the others where practical.

## Migration phases

| Phase | Status | Scope |
| --- | --- | --- |
| 1: Infrastructure | Done | Tiers, `ComposedGraphStore`, `tome-imp-flatfile`, standard graphs |
| 2: Read-path migration | Done | Imp `contains` + `search`; editor search and extensions on `executeImp` |
| 3: Read-path completion | Done | Explorer, tables and page detail on the graph store; `POST /api/nodes/query` |
| 4: Write-path migration | Done | Domain mutations through `ctx.graphStore` |

## Implementation pointers

| Area | Path |
| --- | --- |
| Interfaces | [`packages/tome-graph-interfaces/src/graph-store.ts`](../../packages/tome-graph-interfaces/src/graph-store.ts) |
| Flatfile adapter | [`packages/tome-flatfile/src/graph-store/`](../../packages/tome-flatfile/src/graph-store/) |
| Composed adapter | [`packages/tome-db/src/graph-store/`](../../packages/tome-db/src/graph-store/) |
| Imp execution spec | [`imp-ts/docs/features/execution.md`](../../../imp-ts/docs/features/execution.md) |
| Legacy store/cache | [`packages/tome-service-interfaces/`](../../packages/tome-service-interfaces/) |

## See also

- [tome-db.md](./tome-db.md), [tome-sync.md](./tome-sync.md), [tome-imp-sql.md](./tome-imp-sql.md), [tome-query.md](./tome-query.md), [table-presentation.md](./table-presentation.md), [multi-user.md](./multi-user.md)
