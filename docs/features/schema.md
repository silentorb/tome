# Schema (TS implementation)

## Summary

> **Contract (Core Tome):** the `schema.json` format (enums and legacy relationship rules) is in tome-spec [interface/model-files/schema.md](../../../tome-spec/docs/interface/model-files/schema.md). Enum semantics (labels on disk, option order as sort order) are in [model/graph.md § Enum properties](../../../tome-spec/docs/model/graph.md#enum-properties).
>
> This doc covers TS behavior. `defaultOrder` is a Doc Tome field.

## TS behavior

- **Enforcement is UI-only** (v1). No API rejects a relationship because of a rule.
  - `GET /api/nodes/search?allowedTypeIds=…` filters results to instances of those types.
  - Node page relation sections (Doc) expose `allowedTargetTypeIds` and `addMode` (`link-existing` / `none`).
  - `POST /api/nodes/:id/relation-rows` (Doc) auto-adds membership to the sole allowed type when a rule allows exactly one.
- Rule `type` uses lower snake_case. Legacy column slugs (`features`, `inspirations`, …) still resolve to `includes` storage when creating links.
- **Enum cache encoding:** see [tome-db.md](./tome-db.md). Imp SQL hosts (`tome-query`, `tome-sequencing`) must pass `schema.json` into `compileImpGraphToTomeSql` so literals get encoded ([tome-imp-sql.md](./tome-imp-sql.md)).
- `values` for `priority` are weights, read by `priorityWeight()` and the [`inspirations.weightedUse`](../dynamic-properties/inspirations.weighted-use.md) dynamic field (Doc). They aren't used for sorting.

## Implementation

| Module | Role |
| --- | --- |
| `packages/tome-db/src/schema-rules/schema-file.ts` | Parse/serialize `schema.json` |
| `packages/tome-db/src/schema-rules/resolve.ts` | Match rules to a source node + type |
| `packages/tome-db/src/enum-codec.ts` | Label ↔ index (cache `propertyCodec`; delegates to `tome-flatfile/enum-property-codec`) |
| `packages/tome-db/src/enum-config-fingerprint.ts` | Detect option-order changes |
| `packages/tome-db/src/property-enums.ts` | Resolve enums; priority helpers |
| `packages/tome-db/src/node-page-sections.ts` | `allowedTargetTypeIds` on relation sections (Doc) |

## Future direction

A user-configured model: enums, types, rules and property shapes editable in content and, eventually, in the editor.

## See also

- [tome-db.md](./tome-db.md), [ontology.md](./ontology.md), [table-presentation.md](./table-presentation.md)
