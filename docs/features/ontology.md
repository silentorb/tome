# Ontology runtime (TS implementation)

## Summary

> **Contract (Core Tome):**
> - relationship types, traits, predicates and patterns, node-authored ontology, activation, merge order and invalidation: tome-spec [model/ontology.md](../../../tome-spec/docs/model/ontology.md);
> - file formats: [model-files/associations.md](../../../tome-spec/docs/interface/model-files/associations.md) and [model-files/ontology.md](../../../tome-spec/docs/interface/model-files/ontology.md).
>
> This doc covers the TypeScript packages.

Package [`tome-ontology`](../../packages/tome-ontology/) holds the store-independent relationship runtime (`RelationshipRuntime` = `predicates` + `patterns`). It is **optional**: hosts must not hard-require `tome-ontology` or `tome-ontology-ui` to boot.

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
