# Tome flatfile storage format (TS implementation notes)

> **Contract (Core Tome):** the normative on-disk format for a content root lives in tome-spec:
> - [interface/storage-format.md](../../../../tome-spec/docs/interface/storage-format.md): layout, node files, relationship paths and JSON, minimal corpus;
> - [interface/model-files/](../../../../tome-spec/docs/interface/model-files/README.md): `associations.json`, `schema.json`, `table-schemas.json`, `corpus.json`, `ontology.json`, and the **superset rule**.
>
> This file covers how `tome-flatfile` implements that contract, and the formats of the **Doc Tome** model files this package also parses.

## TS parser notes

- **`corpus.json`.** The TS parser validates the **Doc Tome superset** of `corpus.json`. Beyond the Core fields it requires `graphExplorer.defaultAnchorNodeId`, `staticSite.homeNodeId` and `quickLinks` (`{ nodeId, label }[]`; legacy `sidebar.links` is accepted; `icon` is rejected). Optional superset fields:
  - `branding`: `appTitle`, `defaultDocumentIcon`, `documentIconImage`, `staticSiteHeader`, `staticSiteFooter`, `staticSiteFooterOrganization`;
  - `legacy`: `exportPathPrefix`, `archivePathPrefix`;
  - `editor.markdownBodyPanel`;
  - `spatialGraph.nodeDimensionScale`;
  - `schemaDiagram.memberBadgePosition`.
- **Content root discovery.** `TOME_CONTENT_PATH`, else walk up from the working directory looking for `content/`.
- **YAML** is written with `yaml` `lineWidth: 0`.
- **Body link forms (Doc).** The canonical forms are `[label](./{nodeId}.md)` and `[[{nodeId}]]`. Legacy hrefs are resolved: `tome:{id}`, `tome://node/{id}`, and the query params `node` / `record`. Editor display hrefs may add `dynamicTitle=1`, which is never stored.

## Doc Tome model files (parsed here)

These files are Doc-owned. Core servers preserve them without interpreting them.

### `views.json` (version 2)

Strict version **2**: table tab definitions, custom and generated.

```json
{
  "version": 2,
  "views": [
    { "id": "all", "nodeId": "01EXAMPLETYPENODEID000000001", "association": "member_of", "name": "All", "sorts": [{ "column": "name", "direction": "asc" }], "properties": ["name", "status"] },
    {
      "nodeId": "01EXAMPLETYPENODEID000000001",
      "association": "member_of",
      "presentation": {
        "scope": { "memberToScopeComposite": "01EXAMPLEASSOCIATIONID00003", "excludeColumnKeys": ["product"] },
        "groups": { "memberToGroupComposite": "01EXAMPLEASSOCIATIONID00004", "groupTypeDatabaseId": "01EXAMPLECHAPTERTYPENODE0001", "groupToScopeComposite": "01EXAMPLEASSOCIATIONID00005", "unassignedGroupTitle": "Unassigned", "canonicalGroupByTitle": true, "excludeColumnKeys": ["part"] },
        "sequence": { "excludeColumnKeys": ["order"] },
        "excludeColumnKeys": ["status"]
      },
      "properties": ["name", "status"]
    }
  ]
}
```

- **Custom view:** `{ id, nodeId, association, name, sorts, properties? }`. `association` is a relationship type ULID (legacy field name). `sorts` is `{ column, direction }[]`. `properties` is an ordered allowlist of visible column keys. The unique key is `(nodeId, association, id)`.
- **Generated view:** `{ nodeId, association, presentation, properties? }`, with no `id`, `name` or `sorts`. `presentation` needs at least one of `scope` / `groups` / `sequence`.
- **Layers:**
  - `scope`: `memberToScopeComposite`, optional `excludeColumnKeys`;
  - `groups`: `memberToGroupComposite`, `groupTypeDatabaseId`, `unassignedGroupTitle`, optional `groupToScopeComposite`, `canonicalGroupByTitle`, `excludeColumnKeys`;
  - `sequence`: optional `excludeColumnKeys`.
- Don't mix generated and custom views for one `(nodeId, association)`, and have at most one generated view per pair.

### `dynamic-properties.json` (version 1)

```json
{
  "version": 1,
  "properties": [{ "id": "01EXAMPLEPROPERTYID000000001", "owner": "01EXAMPLETYPENODEID000000001", "columnKey": "word_count", "columnName": "Word count", "columnType": "number", "resolverId": "word_count", "params": {} }],
  "columnSets": [{ "id": "01EXAMPLECOLUMNSETID00000001", "owner": "01EXAMPLETYPENODEID000000001", "columnKeyPattern": "metric_{id}", "columnNamePattern": "Metric {name}", "columnType": "number", "resolverId": "metric_set" }]
}
```

- **Property entries:** `id`, `owner`, `columnKey`, `columnName`, `columnType`, `resolverId`, optional `params`.
- **Column-set entries:** `columnKeyPattern` / `columnNamePattern` instead of a fixed key and name.

Resolver docs live under `docs/dynamic-properties/`.

### `extensions.json` (version 1)

```json
{
  "version": 1,
  "extensions": [{ "id": "my-extension", "label": "My extension", "enabled": true, "editorModule": "@scope/my-extension/editor", "htmlModule": "@scope/my-extension/html", "serverModule": "@scope/my-extension/server", "params": {} }],
  "components": [{ "id": "my-block", "extensionId": "my-extension", "kind": "page-block", "implementationId": "MyBlock", "label": "My block", "enabled": true, "slashMenu": { "group": "Custom", "order": 10 }, "params": {} }]
}
```

The version defaults to `1`. See [docs/features/extensions.md](../../../docs/features/extensions.md) for the component kinds.

### `redirects.json` (version 1)

`{ "version": 1, "redirects": { "old/about": "<nodeId>" } }`. This is a static-site path → node id map. A missing file means an empty map. Keys are normalized like `url_alias` (trim, strip slashes, lowercase segments; `.`, `..` and `_astro` are rejected).

### `sequencing.json`

See [docs/features/tome-sequencing.md](../../../docs/features/tome-sequencing.md).

## Implementation pointers

| Concern | Source |
| --- | --- |
| Paths, shards, filenames | `src/content/paths.ts` |
| Node id regex / minting | `src/node-id.ts` |
| Node markdown | `src/content/node-file.ts` |
| Relationships | `src/content/relationships-file.ts` |
| Type slug normalization | `src/relation-type.ts` |
| Relationship types (`associations.json`) | `src/content/relationship-types-file.ts` |
| Schema / enums | `src/schema-rules/schema-file.ts` |
| Table schemas | `src/content/table-schemas-file.ts` |
| Views (Doc) | `src/content/views-file.ts` |
| Corpus metadata | `src/workspace/workspace-file.ts` |
| Dynamic properties (Doc) | `src/content/dynamic-properties-file.ts` |
| Table presentation (Doc) | `src/table-presentation/table-presentation-file.ts` |
| Extensions (Doc) | `src/extensions/extensions-file.ts` |
| Redirects (Doc) | `src/content/redirects-file.ts` |
| Body link forms (Doc) | `src/markdown-links.ts`, `src/dynamic-node-links.ts` |
| Set / ordered traits | `src/relationship-type-traits.ts` |
