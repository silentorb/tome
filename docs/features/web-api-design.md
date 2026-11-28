# Web API design (TS implementation)

## Summary

> **Contract (Core Tome):** the Core HTTP API (conventions, readiness, identity, metadata, sessions, reads, writes, reserved routes) is specified in tome-spec [interface/web-api.md](../../../tome-spec/docs/interface/web-api.md). Core routes are general resource routes.
>
> This doc covers the TS HTTP package (`tome-http`), and the design rule for the **Doc Tome** routes it also serves.

`tome-http` serves both layers: the Core routes from tome-spec, and the Doc Tome (editor) routes. Doc routes include `home`, `workspace`, page detail, table windows and rows, relation tables, views, quick links, user settings, extensions, prepare-editor-body and profiling.

## When to read this

- Adding or changing any HTTP route or editor payload
- Extension prepare/expand endpoints

## Doc Tome route design rule (use-case endpoints)

Doc routes are **application-specific**: they exist to power the editor.
- **Complete payloads.** Each use-case response must include all the data that use case needs, so the client doesn't fan out follow-up GETs to finish rendering. For example, there should be no N× node fetches to resolve link titles.
- **Server-side transforms.** Turning storage forms into editor-ready structure (link parsing, title resolution, page-block expansion) happens on the server.
- **Separate use cases may be separate requests** (workspace chrome, node page, recent, search). Don't merge unrelated use cases into one payload, and don't split one use case into chatty atomic calls.
- **Exceptions** are allowed for clearly separate concerns, such as a slash-menu preview through `POST …/prepare-editor-body`.
- **Command routers.** Other POST-body RPCs, such as `POST /api/extensions/:id/invoke`, are allowed. Imp queries are never URL-driven, and are never folded into a command multiplexer (tome-spec rule).

**Rationale.** Browser → HTTP pays per-request overhead. Chatty atomic calls push graph work onto the client and cause re-requests. Core routes stay general, and the editor gets assembled use-case payloads on Doc routes.

Example, the Doc page load (`GET /api/nodes/:id`, TS today):
1. Load the node and its sections.
2. Parse Extended Markdown into a `NodeBodyDocument`.
3. Batch-resolve dynamic-link titles, and attach page-block `editorHtml`.
4. Return one payload.

Save (`PATCH` with the document) encodes the document back to Extended Markdown.

## Known deviation from tome-spec

- **`GET`/`PATCH /api/nodes/:id`** are reserved in tome-spec as the general Core single-node read and update. TS currently serves Doc page payloads on them (sections, table windows, `NodeBodyDocument`). Planned resolution: make these routes general (Core) and move the editor payloads to new Doc routes.

## TS notes

- Core read routes (`/api/schema`, `/api/type-tables`, `/api/relationships/types`, `/api/graph/full`) currently answer any method. Clients should use GET.
- Profiling's `POST /api/debug/profiling/execute-imp` is a separate Imp endpoint for the profiling spans store ([tome-server.md](./tome-server.md)).
- Identity: `Principal | null` in request scope via `AsyncLocalStorage`. Session store in memory. OIDC through an authentication-provider extension ([multi-user.md](./multi-user.md)).

## Inputs / outputs

| Concern | Guidance |
| --- | --- |
| Storage (`content/`) | Canonical markdown / JSON; not the editor wire format |
| Doc editor DTOs | Structured for the use case (for example `NodeBodyDocument` on the node page) |
| Client | Arranges DTOs into UI. It doesn't parse storage forms or fan out for titles |

## Verification

- New editor features include the derived data in the relevant use-case response, with tests that the client doesn't N+1 on ids from the first payload.

## Implementation pointers

| Area | Path |
| --- | --- |
| HTTP routes | `packages/tome-http/src/handler.ts` |
| Identity / sessions | `packages/tome-http/src/identity.ts`, `session-store.ts`, `session-cookie.ts`, `request-principal.ts` |
| OIDC provider | `packages/tome-auth-oidc/` |
| Graph services | `packages/tome-server/src/graph-services.ts` |
| Editor client | `packages/tome-editor/src/webview/` |
| Node page DTO (Doc) | `packages/tome-graph-interfaces/src/node-page-sections.ts` |

## See also

- [tome-editor.md](./tome-editor.md), [tome-server.md](./tome-server.md), [extensions.md](./extensions.md), [graph-store.md](./graph-store.md), [multi-corpus.md](./multi-corpus.md), [multi-user.md](./multi-user.md)
