# Feature documentation

Everything under `./docs` is **primarily for AI agents**: stable, high-level workspace knowledge, so that agents don't have to re-analyze the repo for the basics on every task. The docs should stay **easy for humans to read and edit**.

## Core Tome vs Doc Tome

TS tome implements two layers (working titles):

| Layer | What | Where its contract lives |
| --- | --- | --- |
| **Core Tome** | Graph data model, storage, ontology, corpora, querying, access, server config, Core HTTP API | **tome-spec** (`../../../tome-spec/`), language-neutral. Core feature docs here keep only TS implementation notes and link there |
| **Doc Tome** | Documentation system and editor: pages, views, table presentation, page blocks, body semantics, dynamic properties, sequencing, static site, editor routes | The feature docs here |

When you change a **Core** contract, update tome-spec in the same change (see [AGENTS.md](../../AGENTS.md)).

A corpus's own `docs/ontology.md` describes its *domain* model. Agents working with graph data should read both the domain ontology and the relevant feature docs.

Each file in this directory is the **authoritative TS design doc** for one major workspace feature. For Core features, tome-spec is authoritative on contracts. A feature doc should:

1. **Streamline agent onboarding**: give enough context to orient quickly.
2. **State design requirements**: must / should / may. Requirements trump implementation when the two diverge.
3. **Capture design rationale.**
4. **Support limited regeneration**: describe behavior clearly enough that the implementation *could* be rewritten from the doc.

## Registered features

| Layer | Feature | Doc |
| --- | --- | --- |
| Core | SQLite property graph (`data/`) | [tome-db.md](./tome-db.md) |
| Core | Type table columns (`table-schemas.json`) | [table-schemas.md](./table-schemas.md) |
| Core | Relationship schema rules (`schema.json` enums) | [schema.md](./schema.md) |
| Core | Sets (`set` trait, type tables, archive hub) | [sets.md](./sets.md) |
| Core | Ontology runtime (predicates + patterns) | [ontology.md](./ontology.md) |
| Core | Multi-corpus sessions | [multi-corpus.md](./multi-corpus.md) |
| Core | Multi-user (identity, authorizers, program charter) | [multi-user.md](./multi-user.md) |
| Core | Config-driven API host + service modules | [tome-server.md](./tome-server.md) |
| Core | Imp sync wiring + dataStores registry | [tome-sync.md](./tome-sync.md) |
| Core | Graph store API (Base / Queryable, executeImp) | [graph-store.md](./graph-store.md) |
| Core | Imp → Tome SQL binder | [tome-imp-sql.md](./tome-imp-sql.md) |
| Core | Node search (searcher extensions + FTS) | [search.md](./search.md) |
| Core + Doc | HTTP API in `tome-http` (Core routes + Doc use-case routes) | [web-api-design.md](./web-api-design.md) |
| Core + Doc | Responsible prototyping / legacy registry | [compatibility.md](./compatibility.md) |
| Doc | Web markdown editor (browser client) | [tome-editor.md](./tome-editor.md) |
| Doc | Graph Explorer (LOD graph visualization) | [graph-explorer.md](./graph-explorer.md) |
| Doc | Table presentation (scope tabs, groups, sequence) | [table-presentation.md](./table-presentation.md) |
| Doc | Dynamic properties (computed columns) | [dynamic-properties.md](./dynamic-properties.md) |
| Doc | Expression indexes (fixed dyn sorts) | [expression-indexes.md](./expression-indexes.md) |
| Doc | Table view tabs (`views.json`) | [views.md](./views.md) |
| Doc | Static website generation (Astro) | [static-website.md](./static-website.md) |
| Doc | Static website deploy (GitHub Actions → S3/CloudFront) | [static-website-deploy.md](./static-website-deploy.md) |
| Doc | Extension system (runtime-loaded packages) | [extensions.md](./extensions.md) |
| Doc | Spatial graph (Cytoscape location diagrams) | [spatial-graph.md](./spatial-graph.md) |
| Doc | Schema diagram (Mermaid ER meta-model) | [schema-diagram.md](./schema-diagram.md) |
| Doc | Imp query page block | [tome-query.md](./tome-query.md) |
| Doc | Relative event sequencing (timeline) | [tome-sequencing.md](./tome-sequencing.md) |
| Doc | Sequencing constraint resolution | [tome-sequencing-resolution.md](./tome-sequencing-resolution.md) |
| TS | MCP server for Claude Desktop and other MCP clients | [tome-mcp.md](./tome-mcp.md) |
| TS | Dev / release containers (GHCR) | [container.md](./container.md) |
| TS | Test tiers and weighted gating | [testing.md](./testing.md) |

## Split of concerns

- **tome-spec**: Core Tome contracts and server architecture, language-neutral.
- **Feature doc** (`docs/features/`): the *what* and *why* for TS, and for Doc Tome.
- **Package `AGENTS.md`**: *how to work in this package* (run, test, config flags, file layout).
- **Root `AGENTS.md`**: the always-on router plus repo-wide conventions.

## Adding a new feature doc

1. Decide on the layer. A **Core** contract goes in tome-spec first, and the feature doc here holds only TS notes.
2. Create `docs/features/<name>.md` from the template below.
3. Add a routing row to the agent index in silentorb-workbench (`docs/agent-index.md`).
4. Add an entry to the table above.
5. Link it from the package `AGENTS.md` if the feature has a `packages/` implementation.

## Feature doc template

```markdown
# <Feature name>

## Summary

## When to read this

## Requirements

## Design rationale

## Behavior / pipeline

## Inputs / outputs / artifacts

## Quick start

## Configuration

## Verification

## Implementation pointers

## See also
```
