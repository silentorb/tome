# Ontology runtime (TS implementation)

## Summary

> **Contract (Core Tome):**
> - relationship types, traits, predicates and patterns, node-authored ontology, activation, merge order and invalidation: tome-spec [model/ontology.md](../../../tome-spec/docs/model/ontology.md);
> - file formats: [model-files/associations.md](../../../tome-spec/docs/interface/model-files/associations.md) and [model-files/ontology.md](../../../tome-spec/docs/interface/model-files/ontology.md).
>
> This doc covers the TypeScript packages.

Package [`tome-ontology`](../../packages/tome-ontology/) holds the store-independent relationship runtime (`RelationshipRuntime` = `predicates` + `patterns`). It is **optional**: hosts must not hard-require `tome-ontology` or `tome-ontology-ui` to boot.

## Core ontology

Normative source: tome-spec [`docs/model/core-ontology.md`](../../../tome-spec/docs/model/core-ontology.md). Tome implements it as follows.

| Entry | Id | TS |
| --- | --- | --- |
| **is-a** (typing: b is a kind of a, instance or subtype alike; `set` trait; type at index 0) | `01TMEC0RE000000000000001SA`, roles `…SAR000` "Instances" / `…SAR001` "Types" | `CORE_IS_A_TYPE_ID`, `CORE_IS_A_ROLE_IDS` |
| **Membership** (containment: archive hub, ontology activation, non-type sets; `set` trait) | `01KXBNPNJDENZ9BXN5BYZ7JKPT` | `CORE_MEMBERSHIP_TYPE_ID` |
| **Type** node (reserved, not materialized) | `01TMEC0RE0000000000000TYPE` | `CORE_TYPE_NODE_ID` |

- **Ids** live in `tome-graph-interfaces` (shared by every package, including `tome-sqlite`); definitions in `tome-flatfile` `content/core-ontology.ts`.
- **Built in, core wins.** `withCoreRelationshipTypes` is applied on every registry read (`ContentStore.readRelationshipTypesFile`, `loadRelationshipTypesFromContent`, ontology discovery). A corpus entry with a core id is ignored; `serializeRelationshipTypesFile` never writes core ids. Compat: `redeclared-core-relationship-type`.
- **Type identity** (`tome-db` `node-capabilities.ts`):
  - `typeIdsForInstance` is the canonical query: the transitive closure over is-a (cycles terminate). Endpoint checks, `nodeMatchesTargetTypes`, schema rules and search `allowedTypeIds` (SQL recursive CTE in `tome-sqlite`) use it.
  - `nearestTypeIdsForInstance` is the nearest-neighbor variation the UI uses: Properties panel, page sections, graph labels, `primaryTypeTitle`. Other variations may be added per use case.
  - The base step is direct is-a targets + predicate-scoped hubs + legacy set membership into a declared type node (`isDeclaredTypeNode`: a `table-schemas.json` key or an `ontology.json` `types.*` hub). Compat: `set-membership-typing`. Archive and other plain sets are not types.
- **Tables vs types.** `isTypeTableNode` (Doc: Members table, columns, add-row) stays broad: a declared type node or any set with members. Being a set doesn't make a node a type of its members.
- **Set-type resolution** (`setRoleRelationshipTypeForNode`): views first; then declared type nodes → is-a; every other set → core membership. A corpus-local plain set type no longer makes this ambiguous.
- **Precedence per member.** When a member is joined by several set-trait edges (for example a bare is-a beside an ordered edge carrying `order` and scalars), the set's resolved type wins in `listSetMemberRowConnections` and the SQL membership CTE.
- **Ontology discovery.** Role type tables (Predicate, Member scope, Relationship type, Ontology) take entries through is-a or legacy membership. Activation in an ontology instance is containment only (is-a excluded).
- **Migration:** `bun packages/tome-db/scripts/migrate-membership-typing-to-is-a.ts [--dry-run] <contentDir>` (module `tome-flatfile/migrations/membership-typing-to-is-a`).

**Open gap: types with no kinds.** A node counts as a type because something is-a it, or because it has a `table-schemas.json` entry. A type with neither (no instances, no subtypes, no columns) isn't recognized as a type. The intended future marker is "X is-a Type", using the reserved Type node. It's low priority and not built yet.

## Schema vs ontology (terminology)

Prefer **ontology** in modeling prose. Don't mass-rename existing "schema" identifiers. The narrow uses that remain:

| Still called "schema" | Meaning |
| --- | --- |
| `content/model/schema.json` | Enums and legacy relationship rules. See [schema.md](./schema.md) |
| `table-schemas.json` | Type-table columns. See [table-schemas.md](./table-schemas.md) |
| SQLite `SCHEMA_VERSION` | Cache DDL version in `tome-sqlite` |
| `GET /api/schema` | Returns `schema.json` |

A corpus's own `docs/ontology.md` is a **domain** ontology doc, not this runtime.

## TS compile and load

- `compileAssociationConfig(file)` emits a predicate `{ id, perspectives }` and a pattern `{ id: "ac:"+id, match: { predicateId: id }, traits, linkExisting, endpoints }` for each type.
- `loadRelationshipTypesFromContent` merges `associations.json` with the active relationship-type nodes (the node wins). `loadRelationshipRuntimeFromContent` caches the compiled runtime by mtime.
- `compileNodePredicates` overlays the active predicate nodes.
- `loadMemberScopesFromContent` drives hub Members, type identity and pickers.
- A broken scope raises `unevaluable_member_scope`.

## Editor UI (Doc Tome)

[`tome-ontology-ui`](../../packages/tome-ontology-ui/) registers an interactive editor for `imp_graph` property sections: a tool panel using [`tome-imp-view`](../../packages/tome-imp-view/)'s `TomeImpView`. It saves through `PATCH /api/nodes/:id/properties`. `TomeImpView` uses `createTomeImpRegistry()` from `tome-imp-sql`, which catalogs `hosts_projection` so the canvas shows its handles. Evaluation uses the ontology shape parsers, not Imp SQL lowering.

## Package layout

| Package | Owns |
| --- | --- |
| `tome-ontology` | Runtime types, match/query, `compileAssociationConfig`, `compileNodePredicates`, merge. Minimal dependencies (no React, React Flow or page-block hosts) |
| `tome-ontology-ui` | Client viewing and editing. Depends on `tome-ontology` + `tome-imp-view`, never the reverse |
| `tome-flatfile` | `associations.json` + `ontology.json` I/O, discovery, mtime-cached runtime load |
| `tome-interfaces` | Page-block fence parse (in-body embeds only; Doc) |
| `tome-db` | Domain use, plus sync invalidation when ontology config, membership or filter properties change |

## See also

- [sets.md](./sets.md), [schema.md](./schema.md), [tome-db.md](./tome-db.md)
- [`packages/tome-ontology/AGENTS.md`](../../packages/tome-ontology/AGENTS.md), [`packages/tome-ontology-ui/AGENTS.md`](../../packages/tome-ontology-ui/AGENTS.md), [`packages/tome-imp-view/AGENTS.md`](../../packages/tome-imp-view/AGENTS.md)
