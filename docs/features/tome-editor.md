# Tome Editor

## Summary

Browser-based markdown editor for Marloth design nodes backed by `content/data/` node files and a local SQLite query cache. Delivered as a React + Milkdown (Crepe) UI (Vite) with a Bun HTTP API for graph access.

## When to read this

Read this doc when your task involves:

- Editing graph node bodies (`body` property on nodes)
- Cross-linking between design nodes in markdown
- The Marloth editor API or webview packages
- Block-based editing UX for the design corpus
- Graph Explorer (multi-resolution graph visualization)

For graph storage semantics, read [`tome-db.md`](./tome-db.md) and [`../ontology.md`](../ontology.md).
For Graph Explorer LOD layers and clustering, read [`graph-explorer.md`](./graph-explorer.md).
For HTTP use-case / no client fan-out rules, read [`web-api-design.md`](./web-api-design.md).

## Requirements

### Editing model

- The editor **must** read and write node bodies via `tome-db` (`ContentStore` → `content/data/{shard}/{id}.md`).
- Every node **must** render as a **universal page** with this block order: **page title** (standalone single-line textarea — titles **must not** contain newlines; **Enter** moves focus to the markdown body) → collapsible **metadata** panel (timestamps, backlinks, and optional **Properties** when expanded) → **markdown body** (Milkdown) → optional relationship and database table sections derived from graph relationships.
- In the markdown body, left-clicking the block grip (left gutter ⋮⋮ control) **must** open a small menu for that block: **Unwrap Callout** when the active block is a callout, otherwise **Wrap in Callout**, then **Delete**; dragging the same grip still reorders the block. Wrap preserves the block’s content (unlike slash Callout insert, which clears the current text block first). The record-page left gutter **must** leave room for that Crepe handle (~82px: two 32px controls + gap + 16px offset) so `.tome-main`’s scroll clip does not cut it off.
- Because the page title is rendered outside the markdown body, heading levels in stored markdown **must** render one level deeper in the page body (`h1` → rendered `h2`, `h2` → rendered `h3`, etc.).
- Instance pages (nodes with a member-side set projection to a type table) **must** show a **Properties** section inside the expanded metadata panel when the type defines one or more stored scalar fields and/or dynamic computed fields for that database. Stored scalars (e.g. Priority) are editable; computed dynamic fields are read-only. Properties **must** show singular stored scalars and computed fields on the member-side set edge only — not relationship membership. When Properties is shown, a **Membership** relation table section (title from the relationship type's member-side perspective label in `associations.json`; Marloth default: **Membership**) **must** still appear below the markdown body with one row per parent type-table node; membership is edited there (Link / Remove), not in Properties.
- Relationship tables **must** group outgoing relationships by label; relationship properties (except import metadata like `ordinal`) **must** appear as table columns.
- Database table sections **must** appear on type-table nodes, built from incoming is-a relationships (Name from linked pages; scalar columns from is-a properties; relation columns from linked targets on outgoing graph relationships — see [tome-db.md](./tome-db.md) `getDatabaseViewDetail`).
- The API **must** load `content/` on startup (full cache rebuild if stale), watch `content/data/` and `content/model/` for changes, and sync into `TOME_DB_PATH (fallback: MARLOTH_DB_PATH)` (see tome-db). While startup cache sync runs, the editor **must** show a syncing progress indicator (not a generic connection error) when the API returns `cache_syncing` / health `ready: false`, and resume loading once the cache is ready. Likewise, while the server is **dormant** (`dormant` 503 / health `dormant`, because extensions failed to load), the editor **must** show the dormant panel with the reported failures, and return to the page once health reports the server operating (see [extensions.md](./extensions.md#loading-and-dormant-mode)).
- Autosave **should** debounce writes (default ~2s after last edit). Pending document/title **must** flush on `pagehide` via `fetch` with `keepalive: true` (`PATCH /api/nodes/:id` with `{ document?, title? }`), and **must** flush (awaited) before in-app `loadNode` / archive / delete when dirty. The load baseline **must** be captured from the ProseMirror doc when the editor finishes creating (not from the first listener tick), so the first user edit — including interactive page-block attr changes such as tome-query graph edits — is saved. Autosave is a **side channel**: dirty fields live in refs, flushes update save status (and related chrome such as recent nodes), and **must not** remount the Milkdown body or reload the page detail. The live page title draft is independent UI state from the loaded node model; the body editor remounts only when the loaded node id or body equality key changes.
- Local UI preferences (table sort order, active table tab, Imp graph block parameters, etc.) **must** persist in a gitignored user settings file (`.tome/user-settings.json (legacy: .marloth/user-settings.json)` by default), storing sparse overrides only—not full copies of graph data.
- Section tables **must** support sortable columns; default sort is Name ascending. Sort preferences **must** persist per section table across sessions. For windowed (infinite-scroll) tables, sort header clicks **must** refetch from the server (`offset=0`) rather than reordering only the loaded batch.
- Multi-row tables (type-table Items, ordered collections, relation sections) **must** lazy-load rows in batches via infinite scroll on the page shell scroll (`.tome-main`; default batch 50)—no page-number controls and no inner table scroll viewport. Tables **must** grow vertically with loaded rows. Name filter (`q`) is server-side. See [views.md](./views.md) § Lazy-loaded rows.
- Active table view tab per node page **must** persist in `.tome/user-settings.json (legacy: .marloth/user-settings.json)` (`tableTabs`, keyed by `records/{nodeId}/tab`). On load, an explicit `?tab=` URL wins over the saved tab; otherwise the saved tab is restored and reflected in the URL.
- Each node page **must** include a collapsible **metadata** panel below the page title. When expanded, it shows timestamps, backlinks, and optional Properties (instance pages only). Collapsed by default; `?meta=1` expands (not persisted in user settings).
- **Connections** — total incident graph relationships (in + out). **Backlinks** — prose-only discovery: other pages whose markdown `body` links here (inline `marloth:` or export-style links). Backlinks are a gap-filler for references not already visible in relation/database sections; typed graph relationships are excluded.
- Database table sections on type-table nodes **must** use tab definitions from [`views.json`](./views.md): **custom** tabs (name + sorts, editable in UI) or **generated** tabs (e.g. Scenes book scope via `presentation` layers). Column typing comes from [`table-schemas.json`](./table-schemas.md). Optional per-view **`properties`** allowlist in `views.json` controls visible columns and order; users can drag column headers to reorder and toggle visibility (persisted on the active custom view, or shared on a generated record). Stored columns **must** be addable/editable/deletable in the UI via **+ Column** and the column header context menu (`POST`/`PATCH`/`DELETE` `/api/databases/:id/columns…`); dynamic columns stay read-only.
- Database table **relation columns** (`type: relation` in the table schema) **must** be editable in the UI: the cell shows a compact summary (max width `14rem`, ~6 lines) of **inline wrapping navigable links** (outline page icon prefix, off-white text—not pill badges) for visible records, with overflow as `N+` when more links exist. Links use `<a href="?node=…">` (same-tab SPA navigation; hard open via modifiers / context menu). An **edit control** in a fixed column immediately right of the links box (shown on cell hover or focus) opens a popup listing all links (remove per row) plus a searchable add control (filtered by the relation property’s target database when `config.database_id` is present). Linking uses `POST /api/nodes/:rowId/connections`; unlinking uses `DELETE /api/nodes/:rowId/connections/:label/:targetId`. Relation scope is inferred from the row's is-a membership in the table database (see [tome-db.md](./tome-db.md)).

### View settings control

For panels and canvases that expose **view/visualization toggles** (not page content edits), use a **settings gear / cog** control rather than a text “View options” button:

- Place the control in the **upper-right** of the panel chrome when that is the natural corner for overlay controls.
- Trigger is an icon button (⚙ or equivalent) with `aria-label` / `title` naming the surface (e.g. “Graph settings”, “Timeline settings”).
- The menu holds checkboxes / selects for display options; prefer **session UI state** unless the feature already persists preferences (Graph Explorer uses `localStorage`; Imp graph `parameter` values use `.tome/user-settings.json` `blockParameters`; sequencing **Show dependency edges** uses `.tome/user-settings.json` `sequencing.showDependencyEdges`; Relate/Move **Only active** uses `.tome/user-settings.json` `relationships.onlyActiveTargets`, default **on**).
- Reference implementations: Graph Explorer (`GraphView` settings), sequencing timeline (`tome-sequencing` settings), query table parameter gear (`tome-query`).

### Extended Markdown (storage only)

Git-tracked node bodies are **Extended Markdown**: CommonMark + GFM, plus Tome encodings for semantics that standard Markdown does not have. Storage is a **persistence transport**. It is not the editor interchange format and not the HTTP body shape.

`NodeBodyDocument` (`version: 1`, `content` block tree in `tome-graph-interfaces`) is the semantic document. It matches the editor’s CommonMark/GFM baseline plus Tome supersets, and maps 1:1 to the live ProseMirror schema (`body-document-pm.ts`). Milkdown Crepe hosts that ProseMirror doc (`defaultValue` JSON + `listener.updated` / `doc.toJSON()`); cursor, list-item, table, and CodeMirror code-block UI come from `@milkdown/kit` (`milkdown-kit-features.ts`). There is no editor-markdown projection.

| Semantic node | Storage encoding |
| --- | --- |
| CommonMark/GFM blocks and inlines | Ordinary markdown (remark parse/stringify) |
| `dynamic_link` (`nodeId`; `title` resolved on GET) | `[[{nodeId}]]` |
| `static_link` (`nodeId` + `label`) | `[label](./{nodeId}.md)` |
| `page_block` (`blockType` role + `data`; `editorHtml` is GET enrichment only) | ` ```json {type="…"} ` fence |
| `callout` (`emoji`) | Emoji-lead blockquote: `> 💡 …` |
| `task` (`checked`) | Checkbox-lead blockquote: `> [ ] …` / `> [x] …` |

**Callouts** are first-class (`callout` in the document and a ProseMirror `callout` node). The emoji-lead blockquote is a **Tome convention**. It is in the same family as alert/callout extensions, but it is **not** GitHub Alerts (`> [!NOTE]`) and **not** Obsidian callouts (`> [!info]`). Detection lives in `tome-flatfile/src/callout.ts`. Do not rewrite corpus files to another alert syntax. New storage forms should mimic an existing Markdown extension standard when one already covers the feature.

In the semantic document and live editor, `emoji` is structured chrome: it lives on the callout node (`attrs.emoji` / `NodeBodyCallout.emoji`) and is **not** part of editable body text. The editor renders a fixed icon button; clicking it opens a curated emoji picker (plus a custom single-emoji field). Storage still round-trips as `> {emoji} {body}` via parse/serialize in `tome-db`.

**Tasks** are first-class (`task` in the document and a ProseMirror `task` node) — callout-like chrome with a checkbox instead of an emoji. Storage is a checkbox-lead blockquote (`> [ ] …` / `> [x] …`); detection lives in `tome-flatfile/src/task.ts`. When parsing a blockquote, a leading checkbox marker wins over a callout emoji. In the editor, `checked` is structured chrome (not body text); the NodeView checkbox toggles it. Authors insert an unchecked task by typing `[]` (or `[] `) at the start of a paragraph (`task-input-rule.ts`). This is distinct from GFM **task lists** (list items with `checked`), which remain unchanged. Slash-menu insert for Task is deferred until slash is ported off Crepe; `insertTaskBlock` is Crepe-free so a future slash item can share it.

**Future (not in this surface yet):** a page block that lists tasks in a scope defined by an Imp query.
A leading `#` heading whose text matches the page title is stripped when building the GET document (`stripDuplicateTitleHeading`). It is not stripped again on every save.

### Cross-linking and navigation links

The editor is an **SPA for same-tab navigation**. Unmodified primary clicks soft-navigate via `history.pushState` + in-session load (`navigateStandaloneNode` / `hydrateFromLocation`); they **must not** full-reload the document. Browser back/forward use `popstate` to re-hydrate from the URL. The static site remains the classic multi-page surface.

**Native-link behavior parity (required).** Every navigational control that opens a node or editor view **must** preserve native link gestures:

| Gesture | Expected result |
| --- | --- |
| Plain left click | Soft same-tab nav (`pushState` + load) |
| Ctrl/Cmd+click | Hard open in a new tab |
| Middle-click | Hard open in a new tab |
| Shift+click | Hard open in a new window |
| Right-click | Browser context menu with link actions (Open in new tab, Copy link address, etc.) |
| Keyboard Enter on a focused link/result | Soft same-tab; Ctrl/Cmd+Enter → new tab |

Prefer real `<a href="?node=…">` (or `?view=create` / `?view=explorer`) so right-click / shift-click / middle-click stay free from the browser. Custom JS and `preventDefault` on unmodified primary clicks are allowed. A document-level chrome interceptor (`attachStandaloneChromeNavigation` in `src/webview/standalone-navigation.ts`) soft-handles those plain clicks.

When a real anchor is impractical, **emulate** hard-open gestures (`openStandaloneNodeInNewTab` / `openStandaloneNodeInNewWindow`). Do not invent a full custom context menu unless an anchor cannot be used. **Reorderable quick links** remain `<a href="?node=…">`; dnd-kit drag listeners attach to the row wrapper so right-click and other native link gestures stay on the anchor.

Applies to: sidebar nav, **Recent**, global search result rows, database relation column cell labels, edit-popup row links, section table name cells, metadata backlinks, Milkdown body links, Graph Explorer canvas opens, and similar.

| Context | `href` for node pages |
| --- | --- |
| Browser editor (display) | `?node={id}` (see `standaloneNodeUrl` in `src/webview/node-links.ts`) |

**Milkdown body links.** Crepe’s stock `LinkTooltip` is disabled — it cannot add product actions. Tome installs a body-link tooltip (`installLinkTooltip` in `src/webview/link-tooltip.ts`) with a single hover panel: editable **Text** and **URL** fields (Enter applies, Escape cancels), copy / remove, plus **Use dynamic title** for static node links. Empty text falls back to the URL as the label. There is no stacked edit popup. Cross-link navigation uses JS on the Milkdown root (`handleEditorLinkPointerEvent` in `src/webview/editor-link-navigation.ts`): plain click soft-navigates; Ctrl/Cmd+click is JS-emulated (`openStandaloneNodeInNewTab`) because ProseMirror claims that gesture for node selection (`handleClick` in `editor-link-hard-open.ts`); shift / middle / right-click leave the real anchor to the browser. Skip when `defaultPrevented` is already set, and skip anchors inside `[data-type="tome-page-block-react"]` (interactive page blocks own those clicks; chrome soft-nav still applies if the event bubbles). Do not add custom ProseMirror plugins whose goal is to force full document navigation inside contenteditable.

**Smart URL paste.** `installSmartLinkPaste` (`smart-link-paste.ts`) intercepts paste of a single external `http(s)` URL (clipboard-only — no remote title fetch). When `text/html` is essentially one titled `<a href>` (e.g. Edge address-bar / “copy link”), insert that label + URL. When the clipboard is a bare URL: wrap a non-empty selection as the link label, or insert a link whose label is the URL. Rich HTML, multi-link paste, markdown, and non-URL text defer to Milkdown clipboard / GFM.

When the Milkdown body has focus, **Ctrl/Cmd+1–6** turn the current block into heading levels 1–6 (`heading-keymap.ts`; overrides browser tab-switch defaults for those digits).

Keyboard shortcuts in combobox-style pickers (global search, Relate, record link picker) may simulate anchor clicks on **Enter** when focus is in the search field; result rows themselves remain anchors for pointer navigation.

- Internal links **must** be stored in git-tracked markdown in one of two forms:
  - **Dynamic title (preferred):** `[[{nodeId}]]` — no title stored; the displayed label is resolved from the target node’s `title` property at render time.
  - **Static title (exceptional):** `[Custom text](./{nodeId}.md)` (see `canonicalNodeMarkdownHref` in `tome-flatfile` markdown-links) when the author overrides the displayed label.
- **`GET /api/nodes/:id`** (editor page-load use case) **must** return a **`NodeBodyDocument`** (`version` + `content` block/inline tree, resolved dynamic-link titles, page-block `editorHtml`). The client **must not** parse storage markdown or fan out title fetches for that body. Load maps the document to ProseMirror JSON.
- **`PATCH /api/nodes/:id`** **must** accept `{ document?, title? }` (omitted fields unchanged; `document.version` is `1`). The client sends the ProseMirror doc mapped back to `NodeBodyDocument`. The server encodes that document to Extended Markdown.
- Inside the editor, node links are ProseMirror link marks: static label `?node={id}`; dynamic title `?node={id}&dynamicTitle=1` (boolean flag; tolerate GFM-escaped `\&`). App chrome URLs **must** strip `dynamicTitle` (and never use `dynnode`).
- `@` autocomplete **must** search existing nodes by title and insert a **dynamic-title** link mark (`dynamic_link` → `[[{nodeId}]]` in storage).
- Dynamic-title links **must** show the same file icon as relation table cells (prefix before the link in Milkdown). Static-titled links do not show the icon.
- The body-link tooltip **must** offer **Use dynamic title** on static node links: fetch the target’s current title (`GET /api/nodes/:id`), replace the label, set `dynamicTitle=1`, and show the page icon. Dynamic and external links omit that control.
- If the user edits the text of a dynamic-title link in Milkdown, the link **must** demote to a `static_link` on save. Demotion applies only to edits of **existing** dynamic link text; pasted or otherwise inserted dynamic links stay dynamic. The demote plugin **must** map positions through the transaction mapping between old and new documents — never reuse raw new-document positions on the pre-edit document (that throws `RangeError: Position N outside of fragment` and aborts the editor state update while autosave can still write the paste).
- Clicking a cross-link in the Milkdown body: plain click → soft same-tab (`navigateStandaloneNode`); Ctrl/Cmd+click → JS-emulated new tab (ProseMirror would otherwise select the enclosing block); shift/middle-click and right-click → native hard open / context menu on the real `href`.
- **Global search** result rows **should** be `<a href="…">` elements using `?node=` URLs so hard-open gestures stay native; same-tab activation is soft via the chrome interceptor.
- Database relation column cell labels, edit-popup row links, section table name cells, and sidebar nav follow the **native-link behavior parity** rule above.
- ProseMirror plugins handle dynamic-title icon decoration, demotion on text edit, smart external URL paste, and the Tome link tooltip — not storage parsing.

### Page blocks (extensions)

- Canonical storage uses ` ```json {type="…"} ` fences (see [page-blocks.md](../extensions/page-blocks.md)); `type` is a block role resolved via component `roles`.
- Page-block HTML for the open page **must** be included on `GET /api/nodes/:id` as `page_block.editorHtml` (rendered HTML only). The editor mapper rebuilds the embed comment from `blockType` + `data`. Initial load **must not** call `POST …/prepare-editor-body`.
- **`POST /api/nodes/:id/prepare-editor-body`** remains for the **slash-menu insert/preview** use case (expand a newly inserted fence into HTML), not page load.
- On save, page blocks travel as `page_block` nodes in `document.content`; the server writes fences. `editorHtml` is ignored for dirty equality and is not required on PATCH.

### Entry / navigation

- Default home is configured in `content/model/corpus.json` (`homeNodeId`; Marloth corpus: `01KWN86X6MFZQAJ1V36T95929C`) when that node exists in the graph; open via sidebar **Home** or `?node=` for the home id.
- The sidebar **Primary panel** (`PrimarySidePanel`) is the fixed core chrome: **Home**, **Search**, **Graph Explorer**, and **New page** (when the corpus is not readonly). Collapsing the sidebar shows **only** the Primary panel (plus the expand toggle); Quick Links, Recent, and any later sidebar sections are expanded-only by structure.
- **Quick links** (Features, Scenes, …) are workspace primary index pages configured in `workspace.quickLinks` in the same file (`nodeId` + `label`); they appear in the sidebar without a section header when the sidebar is expanded. Users add or remove quick links from the **page** actions menu (⋯); the sidebar quick-link row menu (⋮) offers only **Remove** — archive, delete, and relate stay on the page (or elsewhere), not in this list. Each quick link row is an `<a href="?node=…">` (native link gestures per **Cross-linking** above). Drag a quick link row to reorder when two or more links exist (persisted via `PUT /api/workspace/quick-links/order`); dnd-kit listeners live on the row wrapper with a 6px activation distance so plain clicks soft-navigate and a completed drag suppresses the synthetic click. Add/remove/reorder mutations use `POST` / `DELETE` `/api/nodes/:id/quick-link` and `PUT /api/workspace/quick-links/order`; each write updates `corpus.json` and write-throughs the session SQLite `corpora` catalog so `GET /api/corpora` / the sidebar see the change without waiting on file watch.
- Node pages use URL query `?node={id}` (26-char ULID).
- A **global search** widget **must** let users find and open any node via `GET /api/nodes/search?role=content` (pluggable **content** searcher — see [search.md](./search.md)). Each result **should** be an `<a href="?node=…">` (behavior parity per **Cross-linking** above). When `searchAvailable` is false and the query is non-empty, show that search is not configured. Empty query browses nodes by title ascending. Typed-query ordering and ranking come from the content searcher (FTS5 by default in workbench). Body hits may include a `matchPreview` excerpt. Open via sidebar **Search** or **Ctrl/Cmd+K**. Enter activates the highlighted result; Ctrl/Cmd+Enter opens in a new tab. `@` mentions and record link pickers use `role=title` (precise title LIKE + relevance). Client-only relevance sorting still applies to relationship-type pickers and inline table name filters (not the searcher path).
- A **Recent** sidebar section **must** appear directly below quick links when the sidebar is expanded. It lists the latest nodes by node `modified_at` (set on create and updated on title/body save; relationship-only edits do not affect recency). Archived nodes are excluded. Each row **should** be an `<a href="?node=…">` (behavior parity per **Cross-linking** above). The list length is configurable via `.tome/user-settings.json (legacy: .marloth/user-settings.json)` (`sidebar.recentMaxItems`, default 6). Data comes from `GET /api/nodes/recent?limit=…`.

### Presentation

- The editor UI **must** default to a **dark** theme, independent of OS `prefers-color-scheme`.
- Shared colors **must** live as `--tome-*` CSS custom properties on `:root` in `src/webview/styles.css`; canvas or library code that cannot use CSS directly should read those tokens (see `src/webview/theme.ts`).
- Editable **enum** property fields (Properties section and database/relation table cells) **should** use collapsed pill labels that open a popover option list on click, not native `<select>` controls. Empty values **must** show a muted placeholder until the user picks an option—never display a schema default as if it were already stored.

### Interaction targets

Pointer handlers (click, context menu, drag affordances) **must** cover the **full visual box** the user sees—a table header cell, tab, row strip, cell chrome—not just the label text inside it.

- **Do not** attach handlers to `inline-flex` / shrink-wrapped wrappers around labels when the surrounding box has padding or empty space (common with `<th>` / `<td>` padding). Users expect to interact anywhere in that box.
- **Prefer** making the interactive element itself fill the box (`<button>` spanning a tab, a block-level header wrapper) or add an explicit fill layer.
- **Table cells with outer padding:** when the handler must be an inner wrapper (e.g. context menu separate from sort/drag on the same `<th>`), extend the wrapper into the cell padding—see `.tome-column-header-menu-wrap` in `section-data-table.css` (`margin` negates `<th>` padding; `padding` restores layout).
- **Overlay hit layer:** when nested content must stay pointer-transparent (e.g. native `<a>` links inside a cell), use an absolutely positioned fill control—see `.tome-relation-cell-hit-area` in `relation-cell-editor.css` (`inset: 0` on a button over the cell content box).
- **Regression:** column-header context-menu fill is asserted in `database-table-layout.test.tsx`.


- Development uses Vite dev server + Bun API (`bun run editor:dev`).
- The webview calls the REST API directly (via `src/shared/http-client.ts`); Vite proxies `/api` to the editor API port.
- The editor HTML head **must** expose the container / release version (Tome repo-root `package.json` `"version"`) as `<meta name="tome-version" content="…">` (injected by Vite; not UI chrome).

### Node creation

- **New page** (sidebar **New page** or `?view=create`) **must** open a client-only draft page (empty title with placeholder `Untitled`, empty body, URL stays `?view=create`) **without** writing to content. Persistence (`POST /api/nodes`) **must** run only once the title is non-empty and not literally `Untitled`; the draft body (if any) is included in that create. After create, the URL **must** become `?node={id}` and further edits use normal autosave. Navigating away with no persistable title **must** leave nothing on disk. Stored titles **must not** be empty or `Untitled` (`createNode` / title PATCH reject those).
- The create URL **must** pin the active corpus as `?view=create&corpus={corpusId}` so a hard open (new tab / window / reload) creates in the same corpus instead of falling back to the first configured one. Node and explorer URLs identify their corpus by node id and **must** drop the `corpus` param.
- **Database (is-a) table add row** — type-table **Items** sections (`section.type === "database"`) **must** offer an inline **New row** control that creates a new type instance and links it via is-a (`POST /api/databases/:id/rows`). The new row **must** appear after reload.
- **Associative relation table link** — many-to-many outgoing relation sections (`addMode: "link-existing"`, e.g. Features, Inspirations, Characters) **must** offer an inline **Link** control that picks an **existing** record (`POST /api/nodes/:id/connections`), scoped by `allowedTargetTypeIds` from `schema.json` when a rule matches. Structural one-to-many relation sections (`addMode: "none"`, e.g. Part) **must not** show a table-level add control. Grouped Items tables add rows per group (see [table-presentation.md](./table-presentation.md)).
- Relation table sections appear when the page has at least one outgoing edge for that label **or** when the instance's type table defines a matching `type: relation` column in `table-schemas.json` (editor only; the static site still omits empty relation sections). Every non-protected node page **must** offer **Relate** in the page actions menu (⋯ to the right of the page title) to open a dialog linking the current page to an **existing** target: searchable relationship type (`GET /api/relationships/types`, types present in data) and searchable target node (`GET /api/nodes/search`, optionally filtered via relationship-link-options from `schema.json`). The relationship-type list **must** pin the user’s most recent up to **10** relationship types (MRU) from `.tome/user-settings.json` `relationships.recentRelationshipTypes` at the top when the type search is empty; a successful Relate link **must** update that list. The target picker **must** offer an **Only active** checkbox (default on; sparse `relationships.onlyActiveTargets: false` when off) that filters search to nodes already hosting the **opposite** relationship type perspective (e.g. Membership → nodes with existing Members links; resolved via `participatesInProjectionType` + `onlyActivePickingRole` on `GET /api/nodes/search`). Linking uses `POST /api/nodes/:id/connections`; the page reloads so new relation sections appear when applicable. **Move** (row ⋮ on relation / Members tables) **must** reuse the same **Only active** preference against its locked projection type, and **must not** show a relationship-type picker or update recent relationship types. Context-locked link flows (section **Link**, relation-column cell editor) **must not** apply recent relationship types or **Only active**.
- Database table **relation columns** (`type: relation` in the table schema) **must** be editable in the UI (link/unlink existing rows via the same connections API).

### Out of scope (v0.1)

- Editing relationships from the UI beyond: grouped-table reorder and group moves (see [table-presentation.md](./table-presentation.md)), stored type-membership scalars in the Properties section, type-membership link/unlink in the is-a relation table section, **create** flows that mint new is-a type instances (database add row), **link existing targets** (Relate dialog, includes relation table **Link**, database relation columns), and enum/scalar patches on existing edges
- Weighted relationships or typed link metadata in the editor

## Design rationale

### Familiar editing UX on graph data

Design work in Marloth is relational and markdown-heavy. A web editor with `@` linking matches familiar block-editor mental models while preserving git-tracked `content/` files as source of truth and a SQLite cache for fast graph queries.

### HTTP API for graph access

`tome-db` uses Bun's built-in SQLite. A small localhost REST API keeps one database implementation, enables browser-based editing, and gives agents a simple curl/fetch verification surface.

The webview calls this REST API directly (via shared client in `src/shared/http-client.ts`).

**Workspace config:** `GET /api/workspace` returns parsed `content/model/corpus.json` (home/archive/protected node ids, quick links, branding, graph explorer default anchor). The webview loads this on boot; `GET /api/home` still resolves the effective home node id (workspace home when present, else most recent node).

**Document icon / favicon:** The tab icon is resolved from the page (leading emoji, home, Graph Explorer) or falls back to branding. Package default letter is **`T`**. Corpora set `branding.defaultDocumentIcon` (single character) and optionally `branding.documentIconImage` (content-relative `.svg` or `.png` under `model/`, e.g. `model/branding/icon.svg`). When the resolved glyph is the branding default and an image is configured, the favicon uses `GET /api/workspace/document-icon?corpus=…` instead of the generated letter tile.

**Multi-corpus sessions:** when the host opens multiple corpora, the sidebar shows a corpus dropdown; chrome (Home / quick links) is scoped to the **active** corpus. Navigating to a node follows that node’s corpus; switching the dropdown navigates to that corpus’s home. See [`multi-corpus.md`](./multi-corpus.md).

## Behavior / pipeline

```
User edit (webview)
  → PATCH /api/nodes/:id (shared REST client)
  → tome-db mergeNodeProperties(body)
  → SQLite data/tome.sqlite (legacy: data/marloth.sqlite)
```

Changing nodes updates the URL (`?node=`) with `history.pushState` and loads the page in-session. Browser back/forward fire `popstate` and re-hydrate from the URL. Hard open (new tab / new window / full reload) still uses the real `href`.

Search/autocomplete:

```
@ query → GET /api/nodes/search?q=…&role=title → title summaries (title relevance order; empty q = title browse)
Record link pickers → same title role
Global search (Ctrl/Cmd+K) → GET /api/nodes/search?q=…&role=content → content searcher (FTS by default); empty query = title browse
Table utility-bar q → content role searchWindow (scoped)
```

## Inputs / outputs / artifacts

| Path | Role |
| --- | --- |
| `packages/tome-editor/` | Browser webview (client only) |
| `data/tome.sqlite (legacy: data/marloth.sqlite)` | Node bodies and metadata (query cache) |
| `packages/tome-editor/dist-webview/` | Production webview bundle |

## Quick start

In silentorb-workbench, the editor API and Vite dev server run in the inner **`tome` Compose service** (`scripts/compose up -d tome`). Its command, `scripts/dev-start.sh`, installs node_modules into the shared volume if needed (`scripts/ensure-node-modules.sh`) and then runs `bun run editor:dev`. Restart with `scripts/compose restart tome`, or outside the workbench run `bun run editor:dev`.

```bash
bun run editor:dev
# → UI http://127.0.0.1:5173 (Vite proxies /api to the editor API on port 3847)
# Open the UI URL in the browser; do not open the API port directly.
```

Production UI bundle: `bun run editor:build` → `packages/tome-editor/dist-webview/`.

## Configuration

| Setting | Environment | Default |
| --- | --- | --- |
| Database path | `TOME_DB_PATH (fallback: MARLOTH_DB_PATH)` | `data/tome.sqlite (legacy: data/marloth.sqlite)` |
| API port | `MARLOTH_EDITOR_API_PORT` | `3847` |
| Dev webview URL | `MARLOTH_EDITOR_WEBVIEW_URL` | `http://127.0.0.1:5173` |
| User settings file | `TOME_USER_SETTINGS_PATH (fallback: MARLOTH_USER_SETTINGS_PATH)` | `.tome/user-settings.json (legacy: .marloth/user-settings.json)` (repo root) |

## Verification

- `bun test` (repo root — runs tome-db unit tests and tome-editor typecheck + unit/component tests)
- `bun run --cwd packages/tome-editor test` includes `tsc -p tsconfig.check.json` (webview/shared/api)
- Component smoke tests use synthetic fixtures in `src/webview/test-fixtures/` (no real graph content)
- **Regression tests:** bug fixes for table views, dynamic fields, or related API endpoints must include a failing test seeded with composite relationship types when graph traversal is involved (see root `AGENTS.md`).

### Test coverage map

| Requirement | Primary tests |
| --- | --- |
| Database table assembly (`getDatabaseViewDetail`) | `packages/tome-db/tests/database-view.test.ts`, `database-view-relations.test.ts` |
| Composed scope / group / reorder tables | `packages/tome-db/tests/table-presentation.test.ts`, `packages/tome-editor/tests/webview/components/GroupedDatabaseView.test.tsx` |
| Dynamic computed columns | `packages/tome-db/tests/dynamic-properties/dynamic-properties.test.ts` |
| Composite relationship traversal | `packages/tome-db/tests/relationship-traverse.test.ts`, `packages/tome-db/tests/semantic-related-ids.test.ts` |
| Database table UI | `packages/tome-editor/tests/webview/components/DatabaseTableView.test.tsx` |
| Shared sortable table UI | `packages/tome-editor/tests/webview/components/SectionDataTable.test.tsx`, `database-table-layout.test.tsx` (column header hit-area CSS) |
| Relation / enum cell rendering | `table-cell-render.test.tsx`, `RelationSectionView.test.tsx`, `EnumSelectCell.test.tsx` |
| Database HTTP API | `packages/tome-editor/tests/api/database-view-api.test.ts`, `edge-property-api.test.ts` |
| Table sort persistence | `packages/tome-editor/tests/shared/user-settings.test.ts`, `user-settings-api.test.ts` |
| Recent sidebar panel | `packages/tome-db/tests/queries.test.ts`, `packages/tome-editor/tests/api/recent-nodes-api.test.ts`, `RecentNodesPanel.test.tsx` |
| Dynamic-title demotion / paste | `packages/tome-editor/tests/webview/mention-link.test.ts`, `dynamic-link-demote-paste.test.ts` |
| Static→dynamic link conversion / Tome link tooltip | `packages/tome-editor/tests/webview/link-tooltip-convert.test.ts` |
| Smart external URL paste | `packages/tome-editor/tests/webview/smart-link-paste.test.ts` |
| Properties section (stored + dynamic) | `NodePageView.test.tsx`, `node-type-properties.test.ts` |

- Manual: open home → edit → reload → body persisted
- Manual: `@` search inserts link; click cross-link in Milkdown body navigates (JS-mediated); Ctrl+click opens new tab; sidebar/table links use native browser navigation
- Manual: open any node with relation sections and confirm tables render
- Manual: click a section table column header to sort; reload and confirm sort persists in `.tome/user-settings.json (legacy: .marloth/user-settings.json)`
- Manual: switch a database table tab; navigate away and return (or reload without `?tab=`); confirm the same tab is active and `tableTabs` updated in `.tome/user-settings.json (legacy: .marloth/user-settings.json)`
- Manual: sidebar **Recent** lists latest edited nodes below static database links; edit a title/body and confirm the node moves to the top after save
- Manual: sidebar **New page** or `?view=create` → blank draft (no content file yet); type a real title → node file appears under `content/data/nodes/{shard}/` and URL becomes `?node=`
- Manual: on an is-a database table section, **+ New row** → new row appears after reload
- Manual: on an includes / link-existing relation table section (e.g. Features), **Link** / **+ Link …** → pick existing record; row appears after reload
- Manual: on a database table with relation columns (e.g. Features → Parents), click link labels to navigate; hover the cell and use the edit control to open the popup for add/remove; confirm `content/data/relationships/` updates

## Implementation pointers

| Module | Responsibility |
| --- | --- |
| `packages/tome-http/` | Bun HTTP service module (`/api/...`) |
| `packages/tome-http/src/user-settings-store.ts` | Local user settings file I/O |
| `packages/tome-server/` | Config-driven host (graph + service modules) |
| `packages/tome-editor/src/shared/user-settings.ts` | User settings types and table sort helpers |
| `packages/tome-editor/src/webview/` | React + Milkdown (Crepe shell + kit features) UI |
| `packages/tome-editor/src/webview/components/NodePageView.tsx` | Universal page layout (title, metadata, properties, markdown, sections) |
| `packages/tome-editor/src/webview/App.tsx` (`openDraftPage`) | New-page client draft; create on persistable title |
| `packages/tome-editor/src/webview/draft-page.ts` | Draft node id + empty `NodePageDetail` |
| `packages/tome-graph-interfaces/src/node-title.ts` | `isPersistableNodeTitle` (rejects empty / `Untitled`) |
| `packages/tome-editor/src/webview/components/GlobalSearch.tsx` | Global node search |
| `packages/tome-editor/src/webview/components/RecentNodesPanel.tsx` | Sidebar recent nodes (`GET /api/nodes/recent`) |
| `packages/tome-db/src/node-create.ts` | Create node + optional relationship (`createNode`) |
| `packages/tome-editor/src/webview/components/PropertiesSectionView.tsx` | Instance-page Properties form (stored + computed fields) |
| `packages/tome-editor/src/webview/components/RelationSectionView.tsx` | Outgoing relationship table section |
| `packages/tome-db/src/queries.ts` | Node get/search/save helpers |
| `packages/tome-db/src/node-page-sections.ts` | Section assembly for node page API |
| `packages/tome-db/src/page-properties.ts` | Instance-page Properties section (`buildPropertiesSection`) |

## See also

- [tome-db.md](./tome-db.md)
- [graph-explorer.md](./graph-explorer.md)
- [table-presentation.md](./table-presentation.md)
- [`../ontology.md`](../ontology.md)
- [`packages/tome-editor/AGENTS.md`](../../packages/tome-editor/AGENTS.md)
