# Multi-corpus sessions (TS implementation)

## Summary

> **Contract (Core Tome):** what a corpus is, access modes, ownership and routing, cross-corpus dual-write, model merge and session-open failures are all specified in tome-spec [model/corpora.md](../../../tome-spec/docs/model/corpora.md). Configuration (`dataStores`, `TOME_CORPORA`) is in [interface/server-config.md](../../../tome-spec/docs/interface/server-config.md).
>
> This doc covers the TS implementation and the Doc Tome editor chrome.

One editor or API session can open several content roots: for example, one writable design corpus plus one readonly corpus. Solo mode (`TOME_CONTENT_PATH` only) stays the default.

## When to read this

- Composite store, routing map, or dual-write code
- The editor's active-corpus chrome
- Workbench multi-corpus setup

## Terminology (TS and editor)

| Term | Meaning |
| --- | --- |
| **Site** | Informal user label for the root corpus. Not an implementation type |
| **Server** | Host config (`tome-server.json` + env). Environmental, never corpus branding |
| **Store** | Runtime `TomeDataStore`. A **composite store** fronts many corpora |
| **Database** | The SQLite cache, or the editor's type-table "databases". Not a corpus |
| **Active corpus** | The corpus whose Home, quick links and branding the editor sidebar shows (Doc) |

## Model boundary (`content/model`)

The shared-model vs local-metadata split is in tome-spec ([§ Model merge](../../../tome-spec/docs/model/corpora.md#model-merge)). The Doc-owned files follow the same split:
- **shared:** `views.json`, `dynamic-properties.json`, `extensions.json` and `sequencing.json` are unioned. `sequencing.json` is **intended** to be shared by node id, but some loaders still use the solo path.
- **local:** `redirects.json` stays per corpus.

`corpus.json` carries Doc Tome superset fields (quick links, branding, graph explorer, static-site home, editor, spatial and schema-diagram preferences). The `corpus.json` / `workspace.json` filename dual-support is registered in tome-spec compatibility (`corpus-json-filename`).

## TS behavior

- Flatfile `open` takes `contentPath` (solo) or `corpora: [{ id, contentPath, access? }, …]` on the legacy store path.
- The composite owns `locateNode(id) → corpusId | null`.
- Mixed sessions must use a dedicated session `TOME_DB_PATH`, never a corpus's own `data/tome.sqlite`.

## Editor chrome (Doc Tome)

- There is no mixed sidebar: one **active corpus** at a time. A corpus dropdown sits at the top, and Home, quick links and branding come from the active corpus.
- Navigating to a node switches the active corpus to the node's `corpus`. Changing the dropdown navigates to that corpus's `homeNodeId`.
- New nodes are created in the active corpus. The New page URL carries `?view=create&corpus=…`.
- Readonly corpora and pages get view-only chrome.
- Search and graph read the union. `GET /api/nodes/search?activeCorpus=…` adds `corpusLabel` to hits from other corpora, which the editor shows as a muted suffix.
- **Branding:** set `branding.defaultDocumentIcon` in each corpus's `corpus.json` to the first letter of the corpus name. Optionally set `documentIconImage` (a content-relative `.svg`/`.png` under `model/`, served by `GET /api/workspace/document-icon`). Without them, the fallback letter `T` is easy to confuse with other corpora.
- `GET /api/workspace` (Doc) serves the same catalog, enriched for chrome.

## Declaring a mix

- **A. Host / env (implemented):** `TOME_CORPORA`, explicit multi-flatfile `dataStores`, or legacy `store.options.corpora`.
- **B. Nested list on corpus metadata (designed; not implemented yet).** A `corpora: [{ id, contentPath, access? }]` list in `corpus.json`:
  - `contentPath` is relative to the declaring content root;
  - lists expand recursively and are deduped by id;
  - nested corpora have no ownership and no setting inheritance.

## Configuration

```json
{
  "version": 2,
  "dataStores": {
    "marloth": { "module": "tome-flatfile", "export": "createFlatfileModule", "options": { "contentPath": "/workspaces/marloth-story/content", "access": "readwrite" } },
    "translucence": { "module": "tome-flatfile", "export": "createFlatfileModule", "options": { "contentPath": "/workspaces/translucence/content", "access": "readonly" } },
    "session-cache": { "module": "tome-sqlite", "export": "createSqliteModule", "options": { "dbPath": "/tmp/session.sqlite" } }
  },
  "sync": { "queryStoreId": "session-cache" },
  "services": []
}
```

Session cache: set `TOME_DB_PATH` outside every corpus, **in a tree the host process can write**. In the workbench container, use `/workspaces/tome/data/tome-session.sqlite` (gitignored). A path in an unmounted tree fails at boot with `EACCES`.

Both corpora above declare plain set membership as the same type, `01KXBNPNJDENZ9BXN5BYZ7JKPT` (shared type ids must match exactly).

## Verification

- Solo session: behavior is unchanged.
- Two writable corpora: create in the active corpus; cross-links dual-write; the dropdown opens the other corpus's home; following a node switches the chrome.
- Readonly: mutations return `corpus_readonly`, and the UI is view-only.
- Boot fails on duplicate node ids or dual-edge property drift.
- Unit tests: two temp content trees (dedupe, dual-write, heal, readonly refusal).

## Implementation pointers

| Area | Location |
| --- | --- |
| Contracts | `packages/tome-service-interfaces` (`TomeDataStoreOpenOptions.corpora`, `locateNode`, `corpora()`) |
| Composite store | `packages/tome-flatfile` |
| Sync / graph | `packages/tome-db` (`CacheSync`), `packages/tome-server` (`graph-services`) |
| HTTP | `packages/tome-http` (`GET /api/corpora`) |
| Editor | `packages/tome-editor` (sidebar dropdown, active corpus) |

## See also

- [tome-server.md](./tome-server.md), [tome-db.md](./tome-db.md), [tome-editor.md](./tome-editor.md)
