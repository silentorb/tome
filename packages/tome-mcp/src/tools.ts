/**
 * Tome MCP tools over the Tome HTTP client. Reads render Markdown; writes go through the
 * running Tome API, so canonical `content/` files and the query cache stay consistent.
 */
import {
  documentToStorageBody,
  parseStorageBody,
} from "tome-db/document-to-storage-body";
import { isCacheSyncingError, type TomeHttpClient } from "tome-http/client";
import { ToolInputError, type McpTool } from "./protocol";
import {
  renderDatabaseRows,
  renderNodePage,
  renderOverview,
  renderRelationRows,
  renderRelationshipTypes,
  renderSearchResults,
} from "./render";

const NODE_ID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/i;
const PROJECTION_RE = /^[0-9A-HJKMNP-TV-Z]{26}:[01]$/i;

function str(args: Record<string, unknown>, key: string): string | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new ToolInputError(`${key} must be a string`);
  return v;
}

function requiredStr(args: Record<string, unknown>, key: string): string {
  const v = str(args, key);
  if (v === undefined || v.trim() === "") throw new ToolInputError(`${key} is required`);
  return v;
}

function nodeId(args: Record<string, unknown>, key: string): string {
  const v = requiredStr(args, key).trim();
  if (!NODE_ID_RE.test(v)) throw new ToolInputError(`${key} must be a 26-character node id (ULID)`);
  return v.toUpperCase();
}

function projection(args: Record<string, unknown>, key: string): string {
  const v = requiredStr(args, key).trim();
  if (!PROJECTION_RE.test(v)) {
    throw new ToolInputError(
      `${key} must be a directed relationship type like ULID:0 or ULID:1 (see tome_list_relationship_types)`,
    );
  }
  return v.toUpperCase();
}

function int(
  args: Record<string, unknown>,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const v = args[key];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "number" || !Number.isInteger(v)) throw new ToolInputError(`${key} must be an integer`);
  return Math.min(max, Math.max(min, v));
}

const idProp = (description: string) => ({ type: "string", description });
const PROJECTION_DESC =
  "Directed relationship type `ULID:0` or `ULID:1`, as printed beside a relationship section in tome_get_node or by tome_list_relationship_types";

export function createTomeTools(client: TomeHttpClient): McpTool[] {
  return [
    {
      name: "tome_overview",
      description:
        "List the corpora (with home and archive node ids) and every type (type table) in the Tome graph. A good first call.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { title: "Tome overview", readOnlyHint: true },
      async run() {
        const [corpora, typeTables] = await Promise.all([
          client.listCorpora(),
          client.listTypeTables(),
        ]);
        return renderOverview(corpora, typeTables);
      },
    },
    {
      name: "tome_search",
      description:
        "Search nodes. mode `content` (default) matches titles and bodies with previews; `title` matches titles only (best for finding a node by name).",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search text" },
          mode: { type: "string", enum: ["content", "title"] },
          limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 20" },
        },
        required: ["query"],
        additionalProperties: false,
      },
      annotations: { title: "Search nodes", readOnlyHint: true },
      async run(args) {
        const query = requiredStr(args, "query");
        const mode = str(args, "mode") ?? "content";
        if (mode !== "content" && mode !== "title") throw new ToolInputError("mode must be content or title");
        const limit = int(args, "limit", 20, 1, 100);
        const { results, searchAvailable } = await client.search(query, limit, undefined, { role: mode });
        const text = renderSearchResults(results);
        return searchAvailable ? text : `${text}\n\n_Search index is not available yet._`;
      },
    },
    {
      name: "tome_get_node",
      description:
        "Read a node page: title, type, properties, body (Tome Extended Markdown; links to nodes look like [Title](./NODEID.md)), relationship sections with their directed types and linked nodes, members (for type tables) and backlinks.",
      inputSchema: {
        type: "object",
        properties: { id: idProp("Node id") },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { title: "Read node", readOnlyHint: true },
      async run(args) {
        const page = await client.getNode(nodeId(args, "id"));
        return renderNodePage(page, documentToStorageBody(page.document));
      },
    },
    {
      name: "tome_list_rows",
      description:
        "Page through rows the node page truncates. With `relationship`, lists the node's linked nodes in that relationship section; without it, lists the members of a type table node.",
      inputSchema: {
        type: "object",
        properties: {
          id: idProp("Node id (the page owning the section, or the type table)"),
          relationship: { type: "string", description: PROJECTION_DESC },
          filter: { type: "string", description: "Case-insensitive title substring filter" },
          offset: { type: "integer", minimum: 0, description: "Default 0" },
          limit: { type: "integer", minimum: 1, maximum: 500, description: "Default 100" },
        },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { title: "List rows", readOnlyHint: true },
      async run(args) {
        const id = nodeId(args, "id");
        const rows = {
          offset: int(args, "offset", 0, 0, Number.MAX_SAFE_INTEGER),
          limit: int(args, "limit", 100, 1, 500),
          q: str(args, "filter") || undefined,
        };
        if (args.relationship !== undefined) {
          const section = await client.getRelationTable(id, projection(args, "relationship"), rows);
          return `### ${section.title} \`${section.label}\` (${section.rowsWindow.total})\n${renderRelationRows(section) || "_(none)_"}`;
        }
        const view = await client.getDatabaseView(id, undefined, rows);
        return `### ${view.title} (${view.rowsWindow.total} members)\n${renderDatabaseRows(view) || "_(none)_"}`;
      },
    },
    {
      name: "tome_list_relationship_types",
      description:
        "List every relationship type as its two directed projections (`ULID:0` ⇄ `ULID:1`) with their section labels. Linking source→target with one projection shows the target under that label on the source page, and the source under the opposite label on the target page.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { title: "Relationship types", readOnlyHint: true },
      async run() {
        return renderRelationshipTypes(await client.listRelationshipTypes());
      },
    },
    {
      name: "tome_list_recent",
      description: "List recently modified nodes.",
      inputSchema: {
        type: "object",
        properties: { limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 20" } },
        additionalProperties: false,
      },
      annotations: { title: "Recent nodes", readOnlyHint: true },
      async run(args) {
        return renderSearchResults(await client.listRecent(int(args, "limit", 20, 1, 100)));
      },
    },
    {
      name: "tome_create_node",
      description:
        "Create a node. Pass `type_id` (a type table id from tome_overview) to create it as a member of that type, which is the usual case. Returns the new id.",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          type_id: idProp("Type table id; omit for an untyped node"),
          body: { type: "string", description: "Optional body in Tome Extended Markdown" },
        },
        required: ["title"],
        additionalProperties: false,
      },
      annotations: { title: "Create node", readOnlyHint: false, destructiveHint: false },
      async run(args) {
        const title = requiredStr(args, "title");
        const body = str(args, "body");
        let created;
        if (args.type_id !== undefined) {
          created = await client.createDatabaseRow(nodeId(args, "type_id"), { title });
          if (body?.trim()) await client.saveDocument(created.id, parseStorageBody(body));
        } else {
          created = await client.createNode({ title, body });
        }
        return `Created "${created.title}" (\`${created.id}\`).`;
      },
    },
    {
      name: "tome_update_node",
      description:
        "Change a node's title and/or body. `body` REPLACES the whole body: read the node first and send the complete edited Markdown, keeping node links ([Title](./NODEID.md)) and page-block fences intact.",
      inputSchema: {
        type: "object",
        properties: {
          id: idProp("Node id"),
          title: { type: "string" },
          body: { type: "string", description: "Complete new body (Tome Extended Markdown)" },
        },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { title: "Update node", readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      async run(args) {
        const id = nodeId(args, "id");
        const title = str(args, "title");
        const body = str(args, "body");
        if (title === undefined && body === undefined) throw new ToolInputError("Pass title and/or body");
        if (title !== undefined && title.trim() === "") throw new ToolInputError("title must not be empty");
        await client.saveNode(id, {
          ...(title !== undefined ? { title } : {}),
          ...(body !== undefined ? { document: parseStorageBody(body) } : {}),
        });
        return `Updated \`${id}\` (${[title !== undefined && "title", body !== undefined && "body"].filter(Boolean).join(", ")}).`;
      },
    },
    {
      name: "tome_set_property",
      description:
        "Set or clear a scalar property shown under a node's Properties (e.g. `order`). Value is a string in the column's format; null clears it.",
      inputSchema: {
        type: "object",
        properties: {
          id: idProp("Node id"),
          key: { type: "string", description: "Property key as printed in backticks under Properties" },
          value: { type: ["string", "number", "boolean", "null"] },
          database_id: idProp("Type table declaring the property; defaults to the one under the node's Properties"),
        },
        required: ["id", "key", "value"],
        additionalProperties: false,
      },
      annotations: { title: "Set property", readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      async run(args) {
        const id = nodeId(args, "id");
        const key = requiredStr(args, "key");
        const raw = args.value;
        if (raw !== null && !["string", "number", "boolean"].includes(typeof raw)) {
          throw new ToolInputError("value must be a string, number, boolean or null");
        }
        const value = raw === null ? null : String(raw);
        let databaseId: string;
        if (args.database_id !== undefined) {
          databaseId = nodeId(args, "database_id");
        } else {
          const page = await client.getNode(id);
          if (!page.properties) {
            throw new ToolInputError("Node has no Properties section; pass database_id");
          }
          databaseId = page.properties.databaseId;
        }
        await client.updateDatabaseRowProperty(databaseId, id, key, value);
        return value === null ? `Cleared \`${key}\` on \`${id}\`.` : `Set \`${key}\` = ${value} on \`${id}\`.`;
      },
    },
    {
      name: "tome_link",
      description:
        "Create a relationship: source --relationship--> target. Use the directed type printed beside the section on the source page (tome_get_node) so the target appears in that section.",
      inputSchema: {
        type: "object",
        properties: {
          source_id: idProp("Source node id"),
          relationship: { type: "string", description: PROJECTION_DESC },
          target_id: idProp("Target node id"),
        },
        required: ["source_id", "relationship", "target_id"],
        additionalProperties: false,
      },
      annotations: { title: "Link nodes", readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      async run(args) {
        const source = nodeId(args, "source_id");
        const type = projection(args, "relationship");
        const target = nodeId(args, "target_id");
        await client.linkOutgoingRelationship(source, { type, targetId: target });
        return `Linked \`${source}\` —\`${type}\`→ \`${target}\`.`;
      },
    },
    {
      name: "tome_unlink",
      description: "Remove a relationship: source --relationship--> target (same arguments as tome_link).",
      inputSchema: {
        type: "object",
        properties: {
          source_id: idProp("Source node id"),
          relationship: { type: "string", description: PROJECTION_DESC },
          target_id: idProp("Target node id"),
        },
        required: ["source_id", "relationship", "target_id"],
        additionalProperties: false,
      },
      annotations: { title: "Unlink nodes", readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      async run(args) {
        const source = nodeId(args, "source_id");
        const type = projection(args, "relationship");
        const target = nodeId(args, "target_id");
        await client.unlinkOutgoingRelationship(source, type, target);
        return `Unlinked \`${source}\` —\`${type}\`→ \`${target}\`.`;
      },
    },
    {
      name: "tome_archive_node",
      description:
        "Archive a node (moves it and its relationships to the archive; reversible), or restore it with `restore: true`. There is no hard delete tool.",
      inputSchema: {
        type: "object",
        properties: {
          id: idProp("Node id"),
          restore: { type: "boolean", description: "true to unarchive" },
        },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { title: "Archive node", readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      async run(args) {
        const id = nodeId(args, "id");
        if (args.restore === true) {
          await client.unarchiveNode(id);
          return `Restored \`${id}\` from the archive.`;
        }
        await client.archiveNode(id);
        return `Archived \`${id}\`.`;
      },
    },
  ];
}

function isConnectionError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as Error & { code?: string }).code;
  return (
    code === "ConnectionRefused" ||
    code === "ECONNREFUSED" ||
    /unable to connect|connection refused|fetch failed/i.test(err.message)
  );
}

/** Turn "API down" and "cache still syncing" failures into messages the model can act on. */
export function explainApiErrors(tools: McpTool[], baseUrl: string): McpTool[] {
  return tools.map((tool) => ({
    ...tool,
    async run(args) {
      try {
        return await tool.run(args);
      } catch (err) {
        if (isCacheSyncingError(err)) {
          const progress = err.total ? ` (${err.current ?? 0}/${err.total})` : "";
          throw new Error(`Tome is still building its cache${progress}; try again in a moment.`);
        }
        if (isConnectionError(err)) {
          throw new Error(
            `Tome API not reachable at ${baseUrl}. It may still be starting; otherwise start it with scripts/compose up -d tome in the workbench.`,
          );
        }
        throw err;
      }
    },
  }));
}

export const TOME_MCP_INSTRUCTIONS = `Tome is a property-graph design corpus (for example the Marloth story design). Everything is a node with a title, a Markdown body, typed properties and relationships to other nodes.

- Start with tome_overview (types) or tome_search; read pages with tome_get_node.
- Node ids are 26-character ULIDs. Relationships are directed: each relationship type has two projections, ULID:0 and ULID:1, labelled like page sections ("Characters", "Inspired by"). tome_get_node prints the projection beside each section; pass it to tome_link / tome_unlink / tome_list_rows.
- Bodies are Tome Extended Markdown. Link to another node with [Title](./NODEID.md). Leave fenced page blocks as they are.
- tome_update_node replaces the whole body, so read first and send the full edited text.
- Every write lands in git-tracked content files; the user reviews changes in git.`;
