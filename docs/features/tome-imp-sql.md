# tome-imp-sql (TS implementation)

## Summary

> **Contract and design (Core Tome):**
> - the query vocabulary (libraries, node collection columns, `traverse` inputs, the `corpus` operator, `hosts_projection`, semantic path tokens): tome-spec [interface/imp-query.md](../../../tome-spec/docs/interface/imp-query.md);
> - the SQL lowering rules: [architecture/imp-integration.md](../../../tome-spec/docs/architecture/imp-integration.md).
>
> This doc covers the TS package.

**tome-imp-sql** binds Imp collection and path graphs to the Tome SQLite cache schema. It sits **above `tome-db`**: it compiles and maps the schema, but does no sync, mutations or page assembly. It must not depend on `tome-db`. Hosts execute the SQL through `queryAll`.

## When to read this

- Compiling Imp graphs against `nodes` / `relationship_projections`
- Wiring hosts such as `tome-query` to Imp → SQL

## TS specifics

- `nodePropertiesJson` rebuilds promoted node fields with `json_object(...)`. `traverseKeepColumns: ["is_archived"]` keeps the archived flag on merged selects.
- Edge bags are rebuilt with `propertiesJson` (`json_object` / `json_group_object`).
- Enum literals: `compileImpGraphToTomeSql(graph, { schema: loadSchemaFromContent(contentDir) })`. `createTomeLiveNodesSchema(schema)` wires `encodePropertyLiteral` to `tome-flatfile/enum-property-codec`. Without `schema`, literals bind unchanged.
- `corpus`: `compileImpGraphToTomeSql` splices it out, then applies the live-nodes rewrite plus `AND "corpus_id" = '…'`. The opt-in `materializeCorpusNodeIds` keeps the legacy `id IN (…)` form for flatfile hosts.
- `projectionType(relationshipTypeId, direction)` returns `{id}:{0|1}`. `edgeType` rejects packed strings.
- **Agent / host default:** compile with `compileImpGraphToTomeSql`, then `queryAll` on the session cache. `executeImp` is a last-resort facade. Policy and authz work must use the explicit SQL path.
- **Collection ops (SQL path):** don't filter, sort, join or group SQL results in TS. Flatfile execution is exempt.
- **Editor table windows (Doc)** use a uniform window pipeline. `explodeTableWindowRequest` separates the `sql` and `js` backends from an optional search operator (table `q`), and SQL windows cover fixed and column-set dyn sorts through expression indexes. Items, custom views and composed presentations use `listMemberPage` / `listMemberPageNodeIds`. Relation sections use `listRelationshipsFromSourceWindow` (index `idx_rel_proj_source (source_node_id, type, ordinal, id)`). Composed presentations also use `listDistinctSetMemberScopeIds` and `listComposedGroupHeaders`. See [views.md](./views.md) § Lazy-loaded rows, [search.md](./search.md) and [dynamic-properties.md](./dynamic-properties.md).

## API

| Operation | Behavior |
| --- | --- |
| `compileImpGraphToTomeSql(graph, options?)` | `compileSqlite` + `compileSql` + live-nodes rewrite. Optional `{ schema }`, `{ pageNodeId, corpus }` |
| `createTomeLiveNodesSchema(schema?)` | `RelationalSchema` with edges, `edgeType`, `encodePropertyLiteral` |
| `createTomeImpRegistry()` | `imp.core` + `imp.collection.transforms` + `imp.pathing` + `tome.corpus` + `hosts_projection` |
| `tomeLiveNodesSchema` | Default schema without enum binding |
| `applyLiveNodesConstraint(sql, parameters)` | Rewrites `FROM "nodes"` |
| `createTomePathOntology(associations, tableSchemas)` / `bindTomeSemanticPath(tokens, { ontology, startType, prefix, source, asScalar? })` | Semantic path bind (wraps `imp-pathing` `bindSemanticPath`) |

## Quick start

```ts
import { compileImpGraphToTomeSql } from "tome-imp-sql"
const { sql, parameters } = compileImpGraphToTomeSql(graph, { schema: loadSchemaFromContent(contentDir) })
```

## Verification

- `bun run --filter tome-imp-sql test`

## Implementation pointers

- Package: [`packages/tome-imp-sql`](../../packages/tome-imp-sql/)
- Imp pathing: [pathing.md](../../../imp-spec/docs/packages/imp-pathing/pathing.md)
- Imp SQL: [sql.md](../../../imp-ts/docs/features/sql.md)
- Consumer: [tome-query.md](./tome-query.md)

## See also

- [tome-query.md](./tome-query.md), [tome-db.md](./tome-db.md), [extensions.md](./extensions.md)
