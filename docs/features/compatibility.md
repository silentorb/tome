# Compatibility (responsible prototyping)

## Summary

> **Policy and Core registry:** the dual-support policy and the legacy registry for **Core Tome** surfaces (Core model files, flat-file storage, server config and environment) live in tome-spec [interface/compatibility.md](../../../tome-spec/docs/interface/compatibility.md).
>
> This doc holds the **TS / Doc Tome** side: workspace rules, and the registry for surfaces that Doc Tome or the TS release tooling owns.

Tome is a prototype, but external projects consume its configuration and its canonical flat-file data. Changes to those surfaces default to **dual-support**: the new path is added, the legacy path keeps working for a few versions, and the legacy path gets a registry row. Package APIs, HTTP/editor API shapes and TS export names are **not** dual-supported. Hard-break those, and migrate workspace dependents in the same change.

## When to read this

- Changing content-model files, project/server config, container/env contracts, or the `content/` layout
- Adding or removing a dual-support shim

## Which registry?

| Surface | Registry |
| --- | --- |
| Core model files (`associations.json`, `schema.json`, `table-schemas.json`, `ontology.json`, `corpus.json` Core fields), node/relationship storage, server config, `TOME_*` env | **tome-spec** [compatibility.md](../../../tome-spec/docs/interface/compatibility.md) |
| Doc-owned model files (`views.json`, `dynamic-properties.json`, `extensions.json`, `sequencing.json`, `redirects.json`, `corpus.json` superset fields), body encodings (page-block fences, link forms), TS release/container inputs | **This file** |

## Requirements (TS workspace)

- Follow the tome-spec decision rule. When dual-support is costly, ambiguous, or would create a long-lived fork, ask the user.
- Migrate **workspace** dependents (marloth-story, silentorb-web, translucence, and their CI) to the new path in the **same** change. Dual-support is for external consumers, not for leaving internal corpora on the old path.
- Add tests that cover both paths where practical.
- Don't silently hard-break a registered legacy path. Remove one only when the user asks, or as part of an agreed minor-epoch cleanup.
- **Workspace lock-step:** propagate interface changes to every dependent corpus and its CI ([workbench `AGENTS.md`](../../../silentorb-workbench/AGENTS.md)).

## Legacy registry (Doc Tome / TS surfaces)

| Id | Surface | Legacy path | Replacement | Introduced | Remove after | Notes |
| -- | ------- | ----------- | ----------- | ---------- | ------------ | ----- |
| `sequencing-depends-association` | content-model | `sequencing.json` table fields `dependsAssociation`, `containmentAssociation` | `dependsRelationshipType`, `containmentRelationshipType` | unreleased (relationship-types rename) | TBD | Parse accepts either key, and the preferred key wins. Serialize writes the preferred keys. Workspace corpora migrated |
| `page-block-tome-block-fence` | flat-file storage | ` ```tome-block ` fence with nested `{componentId,data}` JSON | ` ```json {type="<role>"} ` + flattened body JSON | unreleased (page-block role fences) | TBD | Parse accepts legacy fences and strips trailing `.block`/`.searcher` from `componentId` into `blockType`. Serialize writes the new form. Workspace corpora migrated |
| `page-block-kind-suffix-ids` | flat-file storage / content-model | Component ids like `tome-query.block` / `*.searcher` used as fence identity | Block **roles** (`type=`) + unsuffixed ids + `roles[]` | unreleased (page-block role fences) | TBD | The resolver matches `roles` first, then component `id`. Page blocks without `roles` default to `[id]` |
| `page-block-missing-roles` | content-model | Page-block component without `roles` | Explicit `roles` array | unreleased (page-block role fences) | TBD | Defaults to `roles: [component.id]` at resolve time |
| `page-block-reactflow-fence` | flat-file storage | Query/sequencing fence `data.reactFlow: { nodes, edges }` | `data.graph` (Imp) + `data.layout` | unreleased (imp-graph-view adopt) | TBD | Parse prefers `graph`+`layout`, else converts with `reactFlowToImpAndLayout`. Serialize writes graph+layout. Workspace corpora migrated |
| `release-build-imp-root` | container/config | `build-release.sh` env `IMP_ROOT`, `IMP_GRAPH_VIEW_ROOT` (folders) | `IMP_TS_SOURCE`, `IMP_GRAPH_VIEW_SOURCE` (folder or git URL) | unreleased (release build inputs) | TBD | The new name wins. Inside the release image, `IMP_ROOT` / `IMP_GRAPH_VIEW_ROOT` keep their runtime meaning |
| `release-ci-imp-ref` | container/config | CI repo variable `IMP_REF` | `IMP_TS_REF` | unreleased (release build inputs) | TBD | `container.yml` reads `IMP_TS_REF`, then `IMP_REF`, then `main` |
| `set-membership-typing` | flat-file storage | Set membership into a type table (any set-trait type other than is-a) as the instance's typing and scalar carrier | Core **is-a** relationships | unreleased (core ontology) | TBD | Core row in tome-spec `interface/compatibility.md`. TS: `nearestTypeIdsForInstance` counts legacy edges into declared type nodes (`isDeclaredTypeNode`); Members tables and the Properties panel still read their scalars. New rows on a declared type table are written as is-a. Migrate with `packages/tome-db/scripts/migrate-membership-typing-to-is-a.ts`. Workspace corpora are migrated in follow-up phases (marloth-story, then the other sites) |
| `redeclared-core-relationship-type` | content-model | `associations.json` entry whose id is a core id (for example the canonical membership type `01KXBNPNJDENZ9BXN5BYZ7JKPT`) | No entry; the core is built in | unreleased (core ontology) | TBD | Core row in tome-spec. `withCoreRelationshipTypes` ignores the corpus copy; `serializeRelationshipTypesFile` never writes core ids. The migration script drops the entry |
| `views-type-table-membership-association` | content-model | `views.json` view on a type table whose `association` is a plain set type | `association` = core is-a | unreleased (core ontology) | TBD | Views still win when they name a set type, so unmigrated views keep reading their membership edges. The migration script rewrites them |

Doc-side legacy reads that are supported indefinitely (`marloth:` body URLs, `.marloth/user-settings.json`, `marloth.graph.*` localStorage) are listed in [tome-db.md § Legacy compatibility](./tome-db.md#legacy-compatibility-ts).

**Column guidance**

| Column | Meaning |
| ------ | ------- |
| Id | Short stable slug |
| Surface | content-model, flat-file storage, project/server config, container/config, CLI (config/storage only) |
| Legacy path / Replacement | What still works / what to use instead |
| Introduced | Version and/or commit |
| Remove after | Target minor epoch, or TBD |
| Notes | Migration hints, known external callers, risks |

## Removal workflow

1. Confirm with the user which rows to drop.
2. Remove the legacy code paths, and update tests to assert only the new path.
3. Update docs and remaining references.
4. Delete the registry rows: here, or in tome-spec for Core rows.
5. Run full verify for tome and its direct dependents (workbench `AGENTS.md` § Plan verification).

## Implementation pointers

- Policy router: silentorb-workbench [`AGENTS.md`](../../../silentorb-workbench/AGENTS.md) Working conventions
- Versioning: [AGENTS.md](../../AGENTS.md) § Versioning

## See also

- [container.md](./container.md), [web-api-design.md](./web-api-design.md)
