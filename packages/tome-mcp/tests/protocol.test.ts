import { describe, expect, test } from "bun:test";
import {
  createMcpServer,
  INVALID_PARAMS,
  LATEST_PROTOCOL_VERSION,
  METHOD_NOT_FOUND,
  PARSE_ERROR,
  ToolInputError,
  type McpTool,
} from "../src/protocol";
import { serveLines } from "../src/stdio";

const echo: McpTool = {
  name: "echo",
  description: "Echo text",
  inputSchema: { type: "object", properties: { text: { type: "string" } } },
  annotations: { readOnlyHint: true },
  async run(args) {
    if (typeof args.text !== "string") throw new ToolInputError("text is required");
    return args.text;
  },
};

const server = createMcpServer({ name: "t", version: "1.2.3", instructions: "hi", tools: [echo] });

describe("MCP protocol", () => {
  test("initialize echoes a supported protocol version", async () => {
    const res = await server.handle({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "c", version: "0" } },
    });
    expect(res?.result).toEqual({
      protocolVersion: "2025-06-18",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "t", version: "1.2.3" },
      instructions: "hi",
    });
  });

  test("initialize falls back to the latest version for unknown ones", async () => {
    const res = await server.handle({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "1999-01-01" },
    });
    expect((res?.result as { protocolVersion: string }).protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
  });

  test("notifications and client responses get no reply", async () => {
    expect(await server.handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect(await server.handle({ jsonrpc: "2.0", id: 5, result: {} })).toBeNull();
  });

  test("tools/list and ping", async () => {
    const list = await server.handle({ jsonrpc: "2.0", id: "a", method: "tools/list" });
    expect(list?.result).toEqual({
      tools: [
        {
          name: "echo",
          description: "Echo text",
          inputSchema: echo.inputSchema,
          annotations: { readOnlyHint: true },
        },
      ],
    });
    expect((await server.handle({ jsonrpc: "2.0", id: 2, method: "ping" }))?.result).toEqual({});
  });

  test("tools/call returns text content, and tool errors as isError", async () => {
    const ok = await server.handle({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "echo", arguments: { text: "hello" } },
    });
    expect(ok?.result).toEqual({ content: [{ type: "text", text: "hello" }], isError: false });

    const bad = await server.handle({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "echo", arguments: {} },
    });
    expect(bad?.result).toEqual({
      content: [{ type: "text", text: "Error: text is required" }],
      isError: true,
    });
  });

  test("unknown tool and unknown method are protocol errors", async () => {
    const tool = await server.handle({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "nope" },
    });
    expect(tool?.error?.code).toBe(INVALID_PARAMS);
    const method = await server.handle({ jsonrpc: "2.0", id: 7, method: "resources/list" });
    expect(method?.error?.code).toBe(METHOD_NOT_FOUND);
  });
});

describe("stdio framing", () => {
  test("one JSON message per line; bad JSON yields a parse error; notifications are silent", async () => {
    async function* lines() {
      yield JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
      yield "";
      yield "{not json";
      yield JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" });
      yield JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "echo", arguments: { text: "line\nbreak" } },
      });
    }
    const written: string[] = [];
    await serveLines(server, { lines: lines(), write: (l) => written.push(l) });

    expect(written.every((l) => l.endsWith("\n") && !l.slice(0, -1).includes("\n"))).toBe(true);
    const messages = written.map((l) => JSON.parse(l));
    expect(messages).toHaveLength(3);
    expect(messages.find((m) => m.id === 1)?.result).toEqual({});
    expect(messages.find((m) => m.id === null)?.error.code).toBe(PARSE_ERROR);
    expect(messages.find((m) => m.id === 2)?.result.content[0].text).toBe("line\nbreak");
  });
});
