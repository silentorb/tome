# Table schemas (TS implementation)

## Summary

> **Contract (Core Tome):** the `table-schemas.json` format (column keys, types, `storage`, `enumId`, relation `association` + `endpoint`) is in tome-spec [interface/model-files/table-schemas.md](../../../tome-spec/docs/interface/model-files/table-schemas.md). Type-table semantics (detection, where scalars live) are in [model/sets-and-type-tables.md](../../../tome-spec/docs/model/sets-and-type-tables.md).
>
> This doc covers TS behavior and the Doc Tome editor.

## When to read this

- Adding or editing table columns in the editor or a corpus
- `select` / `status` enum wiring
- Relation columns that show up empty

## TS notes

- **Relation orientation.** Authored tuples must put the endpoint-0 host at `a`. Empty relation cells after pinning `endpoint` usually mean an inverted `a`/`b` order. Re-run `bun packages/tome-db/scripts/migrate-relationship-order.ts <contentDir>`.
- **Structured columns** (`imp_graph`, `json`) are presented as below-body property sections. That presentation is inferred by the node page API from the column type (Doc), not set by a flag.
- **Computed columns** live in [`dynamic-properties.json`](./dynamic-properties.md) (Doc).

### Editable `select` / `status` columns (Doc)

The editor renders editable enum dropdowns only for columns wired into `schema.json`:
1. Define the options under `schema.json` → `enums`.
2. Set `enumId` on the column. The key and the enum id may differ.

`tome-db` promotes wired columns to `type: "enum"` with `options` (`EnumSelectCell`). Bare `select` / `status` columns without a resolvable `enumId` display as read-only badges. Priority is the reference pattern.

Backfill: `bun scripts/seed-select-enums.ts [--dry-run]` derives enums from stored values and writes the `enumId` links.

## Instance node pages (Doc)

- For each `relation` column on the instance's type table, the editor shows a relation section even when no edges exist yet. Static export omits empty sections.
- Section titles and link pickers use the column's relationship type ULID.
- A relation section's `typeNodeId` comes from config only: `targetTypeIdForRelationColumn`, else `associations.json` `endpoints[endpointIndex].typeId`. It is never resolved by matching titles.

## Editing (Doc)

- **Editor UI:** Items sections support add, edit, delete and reorder of stored columns, through **+ Column** or a right-click on a column header. Dynamic columns are read-only.
- **API:** `POST /api/databases/:id/columns`, `PATCH /api/databases/:id/columns/:key` (see [tome-editor.md](./tome-editor.md)).
- **Destructive edits** (key rename, type change, relation target change) migrate or clear row data on membership edges, after confirmation.
- **Sync:** `bun run content:sync`, or restart the editor API.

## See also

- [tome-db.md](./tome-db.md), [views.md](./views.md), [schema.md](./schema.md)
