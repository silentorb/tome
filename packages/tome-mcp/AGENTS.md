# tome-mcp — agent notes

## What it is

- `src/main.ts`: stdio entrypoint (`TOME_API_URL`, default `http://127.0.0.1:3847`)
- `src/protocol.ts`: transport-agnostic, tools-only MCP / JSON-RPC core (no SDK dependency)
- `src/stdio.ts`: newline-delimited JSON framing
- `src/tools.ts`: tool definitions over `TomeHttpClient`, plus server instructions
- `src/render.ts`: payload → Markdown for the model (always print ids and `ULID:0/1` projections)

## Rules

- **stdout is the protocol channel.** Never `console.log`; log with `console.error`.
- Go through `tome-http/client` for every read and write, so edits follow the editor's write path. Don't import `tome-flatfile` / `tome-sqlite` / the `tome-db` root (only browser-safe subpaths like `tome-db/document-to-storage-body`).
- Tool argument errors throw `ToolInputError` (reported as `isError` tool results, not protocol errors).
- New tools need a test against the fake client in `tests/tools.test.ts`.

## Run

- Tests: `scripts/run-in-tome.sh run --filter tome-mcp test` (from the workbench)
- Live: `scripts/tome-mcp` in the workbench
