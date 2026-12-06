# Tome MCP server (TS implementation)

## Summary

`tome-mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server that lets MCP clients (Claude Desktop, Claude Code, others) read and edit a Tome corpus. It runs on **stdio** and is a client of a running Tome API (`tome-http`, default `http://127.0.0.1:3847`, override with `TOME_API_URL`). Writes therefore take the same path as the editor: canonical `content/` files change, the query cache follows, and the user reviews everything in git.

## When to read this

- Connecting Claude Desktop (or another MCP client) to a corpus
- Adding or changing MCP tools

## Tools

| Tool | Kind | Client call(s) |
| --- | --- | --- |
| `tome_overview` | read | `listCorpora`, `listTypeTables` |
| `tome_search` | read | `search` (`mode` → searcher role `content` / `title`) |
| `tome_get_node` | read | `getNode`; body rendered with `documentToStorageBody` |
| `tome_list_rows` | read | `getRelationTable` (with `relationship`) or `getDatabaseView` |
| `tome_list_relationship_types` | read | `listRelationshipTypes` (grouped `ULID:0` ⇄ `ULID:1`) |
| `tome_list_recent` | read | `listRecent` |
| `tome_create_node` | write | `createDatabaseRow` (with `type_id`) + `saveDocument`, or `createNode` |
| `tome_update_node` | write | `saveNode` (title and/or full body via `parseStorageBody`) |
| `tome_set_property` | write | `updateDatabaseRowProperty` (database defaults to the page's Properties section) |
| `tome_link` / `tome_unlink` | write | `linkOutgoingRelationship` / `unlinkOutgoingRelationship` |
| `tome_archive_node` | write | `archiveNode` / `unarchiveNode` (no hard delete tool) |

Conventions the tools rely on (also sent to the client as server `instructions`):

- Node pages are rendered as Markdown with every id printed. Each relationship section shows its **directed projection** (`ULID:0` / `ULID:1`), which is the `relationship` argument for linking, unlinking and paging.
- Bodies travel as **Tome Extended Markdown** (storage form: node links `[Title](./NODEID.md)`, page-block fences). `tome_update_node` replaces the whole body.
- "API down" and "cache syncing" errors are rewritten into actionable tool errors (`explainApiErrors`).

## Protocol

Hand-rolled, tools-only MCP (no SDK dependency): `src/protocol.ts` dispatches JSON-RPC (`initialize`, `ping`, `tools/list`, `tools/call`), and `src/stdio.ts` frames newline-delimited JSON. It negotiates protocol versions `2025-11-25`, `2025-06-18`, `2025-03-26` and `2024-11-05`. **stdout is the protocol channel**: log to stderr only.

## Run

- Workbench: `scripts/tome-mcp`. From the WSL host (Claude Desktop) it uses the **local** Tome server (`scripts/tome`), starting it if needed, and runs `bun packages/tome-mcp/src/main.ts` inside that container, from the build it serves. In the agent container it uses the inner `tome` dev service instead. Both send all other output to stderr.
- Elsewhere: `bun packages/tome-mcp/src/main.ts` with a Tome API reachable at `TOME_API_URL`.

### Claude Desktop (Windows, WSL workbench)

Add to `%APPDATA%\Claude\claude_desktop_config.json`, with your WSL distro name and the workbench path on the WSL host, then restart Claude Desktop:

```json
{
  "mcpServers": {
    "tome": {
      "command": "wsl.exe",
      "args": ["-d", "<distro>", "--exec", "/home/<user>/dev/silentorb-workbench/scripts/tome-mcp"]
    }
  }
}
```

`--exec` skips the login shell, so nothing from shell profiles reaches stdout. The tools serve whatever corpus the `tome` service serves (Marloth by default; see `docker/.env`).

## Known gaps

- `tome_get_node` shows membership scalars stored on the membership edge (for example a Scene's `order`) as unset, because the page Properties section (`GET /api/nodes/:id`) doesn't include them. Writing them with `tome_set_property` works.
- No Imp query tool yet.

## Implementation pointers

| Area | Path |
| --- | --- |
| JSON-RPC / MCP core | `packages/tome-mcp/src/protocol.ts` |
| stdio transport | `packages/tome-mcp/src/stdio.ts` |
| Tools + instructions | `packages/tome-mcp/src/tools.ts` |
| Markdown rendering | `packages/tome-mcp/src/render.ts` |
| Workbench wrapper | `silentorb-workbench/scripts/tome-mcp` |

## See also

- [web-api-design.md](./web-api-design.md), [tome-server.md](./tome-server.md), [tome-editor.md](./tome-editor.md)
