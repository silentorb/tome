# Sets (TS implementation)

## Summary

> **Contract (Core Tome):** set trait semantics, set/member orientation, type tables, membership scalars, predicate-scoped hubs and the archive hub are specified in tome-spec [model/sets-and-type-tables.md](../../../tome-spec/docs/model/sets-and-type-tables.md) and [model/ontology.md](../../../tome-spec/docs/model/ontology.md).
>
> This doc covers the TypeScript helpers and the Doc Tome presentation of sets.

There is **no `membershipComposite` field** on `table-schemas.json`. Which set relationship type applies to a node comes from caller context, which in Doc Tome is usually `views.json` (`setRoleRelationshipTypeForNode`). With no view, a declared type node uses core **is-a** and every other set uses core **membership** ([ontology.md § Core ontology](./ontology.md#core-ontology)).

## When to read this

- Type-table membership or archive-hub code in `tome-db` / `tome-flatfile`
- Members tables and Properties panels (Doc)

## TS role resolution

- `setRoleRelationshipTypeForNode(nodeId, contentDir)` returns the set-trait relationship type ULID.
- `setRoleProjectionTypesForNode(nodeId, contentDir)` returns `[setProjection, memberProjection]` (`ULID:0` / `ULID:1`).

Resolution order:
1. Set relationship types from `views.json` for that `nodeId`; the first match wins.
2. Otherwise, a declared type node (`isDeclaredTypeNode`: a `table-schemas.json` key or an `ontology.json` `types.*` hub) resolves to core is-a.
3. Otherwise, core membership.

Callers (database views, ordered collections, archive, node create) use these helpers, or an explicit type from a view payload. They never invent slug ids.

## TS query helpers

`packages/tome-db/src/set-membership.ts`:
- `setMemberIds`, `memberSetIds`
- `setKindForNode` (`"type_table" | "archive" | null`), `isSetNode`
- `findSetEdge`, `listSetMemberRowConnections`
- `setRoleProjectionTypesForNode`

Ordered tables auto-stamp `order` when it's missing (`ordered-relationships.ts`).

**Plain-hub unlink.** `listSetMemberRowConnections` lists members from every set-trait type, while a view payload's `memberSidePerspective` is the view-resolved type. Unlink and move still find and delete whichever set-trait relationship connects the pair.

**One row per member.** When a member is joined by several set-trait edges (a bare is-a beside an ordered edge, or legacy membership beside is-a), the set's resolved relationship type wins. `listSetMemberRowConnections` and the SQL membership CTE (`listSetMemberProjectionPairs(dir, setId)`) both rank it first.

**Tables vs types.** `isTypeTableNode` decides whether a node gets a Members table: a declared type node, or any set with members. Type identity is narrower (`typeIdsForInstance`: is-a closure + predicate scopes + legacy membership into declared type nodes), so archive and other plain sets list members without being their type.

**Predicate-scoped hubs** follow tome-spec ([§ Predicate-scoped type tables](../../../tome-spec/docs/model/sets-and-type-tables.md#predicate-scoped-type-tables)). `isMemberOfTypeTable` and `typeIdsForInstance` implement predicate-only membership. Creating a row for a `hosts_projection` filter (for example Inspirations) requires a first target and writes the defining edge with the create.

## Node page sections (Doc Tome)

| Page kind | Set UI |
| --- | --- |
| **Set / type-table node** | A single members (or ordered-members) table section (`database` / `ordered-collection`), with full columns and tabs, edited through `getDatabaseViewDetail` |
| **Member instance node** | A **Properties** panel of form-friendly edge scalars, below-body **relation** sections, and **property** sections for structured columns (`imp_graph` / `json`) |

Set pages don't show the auto-generated inverse relation section; listing there uses the Members table only.

## Migration

Typing is moving from generic membership onto the core **is-a** relationship (compat `set-membership-typing`). Run `bun packages/tome-db/scripts/migrate-membership-typing-to-is-a.ts [--dry-run] <contentDir>`:
- plain membership into a type table becomes is-a;
- ordered membership keeps its edge (order + scalars) and gains a bare is-a. A corpus then moves the order onto a story relationship (Marloth: `scripts/migrate-ordering-to-story-edges.ts` puts scene order on Scene → Part and Part order on Product → Part) and points its table presentation at it with `sequence.memberToSequenceComposite` (see [table-presentation.md](./table-presentation.md));
- corpus-local plain set types become core membership;
- views on type tables switch to is-a;
- redundant registry entries are dropped.

History: corpora earlier migrated `is_a` → `member_of` (generic membership); that over-broadened typing, which is why typing now has its own core relationship again. New projects need no set-trait types of their own.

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
