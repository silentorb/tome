import { describe, expect, test } from "bun:test";
import type { EditorNodePageDetail, NodeBodyDocument } from "tome-graph-interfaces";
import type { TomeHttpClient } from "tome-http/client";
import { parseStorageBody } from "tome-db/document-to-storage-body";
import { createTomeTools } from "../src/tools";

const NODE = "01KWN86X6MFZQAJ1V36T9592P7";
const OTHER = "01KWN86X6MFZQAJ1V36T9592PA";
const TYPE = "01KWN86X6MFZQAJ1V36T9592EA";
const REL = "01KXBNPNJDENZ9BXN5BYZ7JKQB";

function page(): EditorNodePageDetail {
  return {
    id: NODE,
    title: "The castle gates are destroyed",
    primaryTypeTitle: "Scenes",
    isTypeTable: false,
    archived: false,
    corpus: "marloth",
    corpusReadonly: false,
    document: parseStorageBody(`The gates fall. See [Part 2](./${OTHER}.md).\n`),
    metadata: { createdAt: null, modifiedAt: null, relationshipCount: 2, backlinks: [] },
    properties: {
      type: "properties",
      databaseId: TYPE,
      typeTitle: "Scenes",
      columns: ["order"],
      columnDefs: [{ key: "order", name: "Order", type: "number" }],
      cells: { order: "3" },
    },
    sections: [
      { type: "markdown" },
      {
        type: "relations",
        label: `${REL}:0`,
        title: "Parts",
        typeNodeId: null,
        addMode: "link-existing",
        columns: [],
        rows: [{ targetId: OTHER, name: "Part 2 - The Castle", cells: {} }],
        rowsWindow: { offset: 0, limit: 1, total: 3, hasMore: true },
      },
      {
        type: "relations",
        label: `${REL}:1`,
        title: "Characters",
        typeNodeId: null,
        addMode: "link-existing",
        columns: [],
        rows: [],
        rowsWindow: { offset: 0, limit: 50, total: 0, hasMore: false },
      },
    ],
  } as EditorNodePageDetail;
}

type Call = [string, ...unknown[]];

function fakeClient() {
  const calls: Call[] = [];
  const record =
    (name: string, result: unknown = undefined) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args]);
      return result;
    };
  const client = {
    getNode: record("getNode", page()),
    search: record("search", {
      results: [{ id: NODE, title: "The castle gates are destroyed", primaryTypeTitle: "Scenes" }],
      searchAvailable: true,
    }),
    listRelationshipTypes: record("listRelationshipTypes", [
      { type: `${REL}:0`, label: "Parts" },
      { type: `${REL}:1`, label: "Scenes" },
    ]),
    createDatabaseRow: record("createDatabaseRow", { id: OTHER, title: "New scene" }),
    createNode: record("createNode", { id: OTHER, title: "Loose" }),
    saveDocument: record("saveDocument"),
    saveNode: record("saveNode"),
    updateDatabaseRowProperty: record("updateDatabaseRowProperty"),
    linkOutgoingRelationship: record("linkOutgoingRelationship"),
    unlinkOutgoingRelationship: record("unlinkOutgoingRelationship"),
    archiveNode: record("archiveNode"),
    unarchiveNode: record("unarchiveNode"),
  } as unknown as TomeHttpClient;
  const tools = new Map(createTomeTools(client).map((t) => [t.name, t]));
  const run = (name: string, args: Record<string, unknown> = {}) => tools.get(name)!.run(args);
  return { calls, run };
}

describe("read tools", () => {
  test("tome_get_node renders body as storage Markdown with projections and paging hints", async () => {
    const { run } = fakeClient();
    const text = await run("tome_get_node", { id: NODE.toLowerCase() });
    expect(text).toContain("# The castle gates are destroyed");
    expect(text).toContain(`[Part 2](./${OTHER}.md)`);
    expect(text).toContain("Order (`order`, number): 3");
    expect(text).toContain(`### Parts \`${REL}:0\` (3)`);
    expect(text).toContain(`- Part 2 - The Castle (\`${OTHER}\`)`);
    expect(text).toContain("tome_list_rows with offset 1");
    expect(text).toContain(`Empty relationship sections: Characters \`${REL}:1\``);
  });

  test("tome_search passes mode as the searcher role", async () => {
    const { run, calls } = fakeClient();
    const text = await run("tome_search", { query: "gate", mode: "title", limit: 5 });
    expect(calls[0]).toEqual(["search", "gate", 5, undefined, { role: "title" }]);
    expect(text).toContain(`(\`${NODE}\`) — Scenes`);
  });

  test("tome_list_relationship_types pairs both projections", async () => {
    const { run } = fakeClient();
    expect(await run("tome_list_relationship_types")).toBe(
      `- \`${REL}:0\` Parts ⇄ \`${REL}:1\` Scenes`,
    );
  });

  test("invalid ids are rejected before any request", async () => {
    const { run, calls } = fakeClient();
    await expect(run("tome_get_node", { id: "nope" })).rejects.toThrow("26-character");
    await expect(
      run("tome_link", { source_id: NODE, relationship: REL, target_id: OTHER }),
    ).rejects.toThrow("ULID:0 or ULID:1");
    expect(calls).toHaveLength(0);
  });
});

describe("write tools", () => {
  test("tome_create_node with a type creates a member, then saves the body", async () => {
    const { run, calls } = fakeClient();
    const text = await run("tome_create_node", { title: "New scene", type_id: TYPE, body: "Hello" });
    expect(calls[0]).toEqual(["createDatabaseRow", TYPE, { title: "New scene" }]);
    expect(calls[1]?.[0]).toBe("saveDocument");
    expect(calls[1]?.[1]).toBe(OTHER);
    expect(text).toContain(OTHER);
  });

  test("tome_update_node round-trips the body through the storage codec", async () => {
    const { run, calls } = fakeClient();
    const body = `Rewritten. See [Part 2](./${OTHER}.md).\n`;
    await run("tome_update_node", { id: NODE, body });
    const [name, id, patch] = calls[0] as [string, string, { document: NodeBodyDocument; title?: string }];
    expect(name).toBe("saveNode");
    expect(id).toBe(NODE);
    expect(patch.title).toBeUndefined();
    expect(patch.document).toEqual(parseStorageBody(body));
    await expect(run("tome_update_node", { id: NODE })).rejects.toThrow("title and/or body");
  });

  test("tome_set_property defaults the database to the node's Properties section", async () => {
    const { run, calls } = fakeClient();
    await run("tome_set_property", { id: NODE, key: "order", value: 4 });
    expect(calls).toEqual([
      ["getNode", NODE],
      ["updateDatabaseRowProperty", TYPE, NODE, "order", "4"],
    ]);
  });

  test("tome_link / tome_unlink / tome_archive_node call the matching client methods", async () => {
    const { run, calls } = fakeClient();
    await run("tome_link", { source_id: NODE, relationship: `${REL}:0`, target_id: OTHER });
    await run("tome_unlink", { source_id: NODE, relationship: `${REL}:0`, target_id: OTHER });
    await run("tome_archive_node", { id: NODE });
    await run("tome_archive_node", { id: NODE, restore: true });
    expect(calls).toEqual([
      ["linkOutgoingRelationship", NODE, { type: `${REL}:0`, targetId: OTHER }],
      ["unlinkOutgoingRelationship", NODE, `${REL}:0`, OTHER],
      ["archiveNode", NODE],
      ["unarchiveNode", NODE],
    ]);
  });
});

describe("render", () => {
  test("type table rows print relation columns once, with ids", async () => {
    const { renderDatabaseRows } = await import("../src/render");
    const text = renderDatabaseRows({
      rows: [
        {
          rowIndex: 0,
          nodeId: NODE,
          name: "Prelude",
          cells: { order: "1", characters: "Adelle" },
          relationCells: { characters: [{ targetId: OTHER, title: "Adelle" }] },
        },
      ],
      rowsWindow: { offset: 0, limit: 50, total: 1, hasMore: false },
    } as never);
    expect(text).toBe(`- Prelude (\`${NODE}\`) — order: 1; characters: Adelle (\`${OTHER}\`)`);
  });
});
