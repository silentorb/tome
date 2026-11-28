# Multi-user (TS implementation and program charter)

## Summary

> **Contract (Core Tome):** principals, identity sessions, the authorizer (deny by default, query and modification decisions, built-in ids), user corpora vs design corpora, identity-provider bindings and the "no modes" rule are specified in tome-spec [model/access.md](../../../tome-spec/docs/model/access.md). The HTTP surface is in [interface/web-api.md](../../../tome-spec/docs/interface/web-api.md#identity), and configuration in [interface/server-config.md](../../../tome-spec/docs/interface/server-config.md#authorization).
>
> This doc is the **living program charter** for the TS implementation: phases, package impact, and the remote (Neo4j) direction.

The TS default is a **local single-operator** product, with an explicit `allow-everything` grant in workbench config. Multi-user is opt-in. Use-case labels such as "local single-operator", "local multi-user" and "remote multi-user" are documentation only, never modes in code.

## When to read this

- Planning or implementing multi-user, accounts, authentication, authorization, SSO or user administration
- Deciding whether a change belongs in core or in an auth/authz extension
- Writing a multi-user plan, which **must** include **Non-multi-user package impact**

## Use-case shapes (documentation labels)

| Use case | Design corpus | User corpora + auth | Auth |
| --- | --- | --- | --- |
| **Local single-operator (default)** | Flatfile + ephemeral corpus SQLite | None | Auth-free |
| **Local multi-user** (dev / opt-in) | Flatfile + shared ephemeral session SQLite | User corpus flatfile synced into the **same** session SQLite. Durable bindings in text. Ephemeral sessions | Present when auth extensions are wired |
| **Remote multi-user** | **Neo4j** design graph | **Neo4j** identity graph(s) + **auth specialty store** | Present when auth extensions are wired |

The remote auth specialty store holds sessions, bindings and credentials keyed by account node id. It belongs to the Neo4j composition, never to local SQLite as a durable store.

## Isolation (core vs extensions)

| Concern | Where it lives | Core's job |
| --- | --- | --- |
| Authorization (Denial) | Built-ins plus extension `authorizationModule` (register only) | One `Authorizer` (`authorizeImpQuery` + `authorizeModification`), deny by default, consulted on Imp and modification HTTP paths |
| Authorization (Filtering / Probing) | Later | Seams when that phase lands |
| Authentication | Thin Principal + Session on the web API. OIDC and IdP flows in extensions | Resolve `Principal \| null` per request |
| Account / Role | Nodes in user corpora | A stable account node id |
| Profile | Later | None |
| User administration | Admin UI / extension ops over account nodes | Thin APIs if needed |

Extension kinds: `page-block`, `searcher`, `authentication-provider` ([extensions.md](./extensions.md)). The design-corpus `readonly` / `protectedNodeIds` rules may fold under Denial or Filtering over time.

## Non-multi-user package impact (standing rule)

Every multi-user plan **must** include a package impact section: which core packages change, why, and how thinly. Prefer "authorizer call + extension policy" over ACL matrices in `tome-db`, and composition over mode switches.

**Expected core touches:**
- `tome-http` (Principal, sessions, authorizer call sites)
- `tome-server` (deny default, built-ins, authorization registry)
- `tome-interfaces` (authorizer contracts)
- the extension host
- thin editor shell slots
- opening user corpora
- later: Neo4j design and identity graphs (in the sibling `tome-neo4j` repo)

**Not expected in core:**
- mode enums or flags, OIDC protocol code, product ACL matrices, profile UI;
- account tables in the design cache, durable accounts in local SQLite;
- a hard dependency on Neo4j.

## Out of scope

- Static-site multi-user
- Rich product authorization policy in `tome-db` / `tome-http`
- Prioritizing Profile before Account + authz + admin
- Treating local multi-user as a substitute for a Neo4j-authoritative remote graph
- A PostgreSQL adapter before Neo4j

## Phase index

Order: general authentication (including sessions) before authorization.

| Phase | Focus | Depends on |
| --- | --- | --- |
| **0: Architecture charter** | This doc | — |
| **1: General authentication** | Sign-in, sessions, sign-out, `Principal \| null` | 0 |
| **2: SSO (OIDC)** | Single sign-on on top of authentication | 1 |
| **3: Authorization** | Denial, Filtering, Probing. Spans several sessions | 1 |
| **4: User authentication pages** | Sign-in / sign-out UI | 1–2 |
| **5: User account pages** | Account and role admin over user corpora | 1, 3 |
| **6: User profile** | Profile and its pages | 5 |
| **7: Neo4j** | Concurrency; design and identity graphs plus a specialty store (`tome-neo4j`) | 0–1 |

**Phase 1 progress:** `Principal` / `Session` with `accountNodeId`, in-memory `SessionStore`, `POST/DELETE /api/sessions`, `GET /api/me`, `Authorization: Session <id>`.

**Phase 2 progress:**
- `authentication-provider` extension kind;
- `GET /api/auth/login` / `GET /api/auth/callback`;
- the `tome_session` cookie;
- reference package `tome-auth-oidc` (authorization code + PKCE);
- no CORS.

When a user corpus declares `types.idpBinding`, OIDC resolves `(issuer, subject)` → Account through Imp→SQL on the session cache (`resolveAccountNodeId`), and an unbound subject gets `403 unbound_identity`. Without that key, OIDC falls back to a provisional mapping from the claim to `accountNodeId`.

**Phase 3a progress (Denial):**
- single `Authorizer`;
- built-ins `deny-everything` (default), `allow-everything` (explicit) and `authorization-model`;
- wired on the Imp and modification paths;
- extension `authorizationModule` can replace the authorizer.

**Phase 3b progress:**
- opt-in user corpus via `userCorpora` / `TOME_USER_CONTENT_PATH` (corpus id `identity`), synced into the shared session SQLite;
- Account + Permission fixture;
- session create validates Account membership;
- `authorization-model` allows Imp views, and allows node modifications when an Imp policy (compiled to SQL) shows the principal holds **can-edit-nodes**;
- no Role nodes yet.

**Phase 3b+ progress:** IdP Binding type table plus Account↔Binding edges in the identity fixture, resolved on the shared SQL cache.

**Not yet implemented:** Role nodes, a composite mix of several user corpora, the remote auth specialty store, Neo4j adapters.

## Configuration (TS)

- **Sessions** are in memory by default.
- **Same-site only:** browser clients call through the UI-origin `/api` proxy (Vite in `editor:dev`). The OIDC `redirectUri` must be that origin (for example `http://127.0.0.1:5173/api/auth/callback`). Don't point `VITE_TOME_API_URL` at the API port for cookie SSO.
- **OIDC** is enabled with `extensions.json` `kind: "authentication-provider"` + `authenticationModule` (at most one). Params for `tome-auth-oidc`: `issuer`, `clientId`, `clientSecret` or `clientSecretEnv`, `redirectUri`, `scopes` (default `openid`), `subjectClaim` (default `sub`), `postLoginRedirect` (default `/`). See [authentication-providers.md](../extensions/authentication-providers.md).
- **User corpora:** `userCorpora` / `TOME_USER_CONTENT_PATH`. Fixture: `packages/tome-server/fixtures/identity-corpus/`.
- **Authorizer:** the package default [tome-server.json](../../packages/tome-server/config/tome-server.json) and the solo [tome-server.workbench.json](../../packages/tome-server/config/tome-server.workbench.json) both set `allow-everything` explicitly. `authorization-model` is exercised in tome tests and fixtures, not in marloth-story. See [authorization-authorizers.md](../extensions/authorization-authorizers.md).

## Verification

- Phase 1+: full verify for the affected repos and their dependents, per workbench `AGENTS.md` § Plan verification. Consider `.github/workflows/container.yml` when the server, Docker or entrypoint changes.
- Denial tests prove default deny, explicit allow, and that one authorizer drives both families.
- Neo4j work verifies in `tome-neo4j`.

## Implementation pointers

| Area | Role |
| --- | --- |
| `tome-http` identity | `Principal` / `Session`, `SessionStore`, request scope, `/api/sessions`, `/api/me`, cookie, `/api/auth/*` |
| `tome-http` denial | Authorizer consultation; `403 forbidden` |
| `tome-interfaces/authorization` | `Authorizer` and built-ins |
| Extension registry / host | `authentication-provider`, `authorizationModule` |
| `tome-auth-oidc` | Reference OIDC provider |
| `tome-server` | Session store, authn provider, IdP binding resolve, `AuthorizationRegistry` |
| `tome-service-interfaces` | Session / authn / authorizer ports; `authorization.implementationId` config |
| `tome-editor` | Shell mount points for sign-in, account and profile (Doc) |

## See also

- [extensions.md](./extensions.md), [authentication-providers.md](../extensions/authentication-providers.md), [authorization-authorizers.md](../extensions/authorization-authorizers.md)
- [tome-db.md](./tome-db.md), [graph-store.md](./graph-store.md), [tome-server.md](./tome-server.md), [multi-corpus.md](./multi-corpus.md)
- Backlog: [multi-user-system.md](../../tasks/multi-user-system.md), [authorization-system.md](../../tasks/authorization-system.md), [sso-login.md](../../tasks/sso-login.md), [neo4j-support.md](../../tasks/neo4j-support.md), [postgresql-support.md](../../tasks/postgresql-support.md), [independent-sql-database.md](../../tasks/independent-sql-database.md)
