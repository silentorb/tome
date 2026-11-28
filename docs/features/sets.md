# Sets (TS implementation)

## Summary

> **Contract (Core Tome):** set trait semantics, set/member orientation, type tables, membership scalars, predicate-scoped hubs and the archive hub are specified in tome-spec [model/sets-and-type-tables.md](../../../tome-spec/docs/model/sets-and-type-tables.md) and [model/ontology.md](../../../tome-spec/docs/model/ontology.md).
>
> This doc covers the TypeScript helpers and the Doc Tome presentation of sets.

There is **no `membershipComposite` field** on `table-schemas.json`. Which set relationship type applies to a node comes from caller context, which in Doc Tome is usually `views.json` (`setRoleRelationshipTypeForNode`), with the corpus's sole set-trait type as the fallback.

## When to read this

- Type-table membership or archive-hub code in `tome-db` / `tome-flatfile`
- Members tables and Properties panels (Doc)

## TS role resolution

- `setRoleRelationshipTypeForNode(nodeId, contentDir)` returns the set-trait relationship type ULID.
- `setRoleProjectionTypesForNode(nodeId, contentDir)` returns `[setProjection, memberProjection]` (`ULID:0` / `ULID:1`).

Resolution order:
1. Set relationship types from `views.json` for that `nodeId`; the first match wins.
2. Otherwise, the sole plain (non-ordered) set-trait type, then the sole set-trait type.
3. Otherwise, throw.

Callers (database views, ordered collections, archive, node create) use these helpers, or an explicit type from a view payload. They never invent slug ids.

## TS query helpers

`packages/tome-db/src/set-membership.ts`:
- `setMemberIds`, `memberSetIds`
- `setKindForNode` (`"type_table" | "archive" | null`), `isSetNode`
- `findSetEdge`, `listSetMemberRowConnections`
- `setRoleProjectionTypesForNode`

Ordered tables auto-stamp `order` when it's missing (`ordered-relationships.ts`).

**Plain-hub unlink.** `listSetMemberRowConnections` lists members from every set-trait type, while a view payload's `memberSidePerspective` is the view-resolved type. Unlink and move still find and delete whichever set-trait relationship connects the pair.

**Predicate-scoped hubs** follow tome-spec ([§ Predicate-scoped type tables](../../../tome-spec/docs/model/sets-and-type-tables.md#predicate-scoped-type-tables)). `isMemberOfTypeTable` and `typeIdsForInstance` implement predicate-only membership. Creating a row for a `hosts_projection` filter (for example Inspirations) requires a first target and writes the defining edge with the create.

## Node page sections (Doc Tome)

| Page kind | Set UI |
| --- | --- |
| **Set / type-table node** | A single members (or ordered-members) table section (`database` / `ordered-collection`), with full columns and tabs, edited through `getDatabaseViewDetail` |
| **Member instance node** | A **Properties** panel of form-friendly edge scalars, below-body **relation** sections, and **property** sections for structured columns (`imp_graph` / `json`) |

Set pages don't show the auto-generated inverse relation section; listing there uses the Members table only.

## Migration

The historical migrations are complete for current corpora: `is_a` → `member_of`, tuple reordering, and archive moved off peer `includes`. New projects register their own set-trait types.

## Implementation pointers

| Module | Responsibility |
| --- | --- |
| `set-membership.ts` | Membership helpers |
| `relationship-type-traits.ts` (`tome-flatfile`) | Trait parsing, set role indices |
| `relationship-sync-expand.ts` | Projection expansion |
| `database-view.ts` | Members table rows (Doc) |
| `node-page-sections.ts` | Members table on set pages, Properties on instances (Doc) |
| `archive-status.ts` / `node-lifecycle.ts` | Archive through the hub set edge |
| `relationship-link-mutations.ts` | Set edge creation; `order` stamping |

## See also

- [tome-db.md](./tome-db.md), [table-schemas.md](./table-schemas.md), [views.md](./views.md), [table-presentation.md](./table-presentation.md)
