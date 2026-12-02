/**
 * Minimal MCP server core (tools only): JSON-RPC 2.0 dispatch, transport-agnostic.
 * Transports feed parsed messages to {@link McpServer.handle} and write back any response.
 */

export const SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

export type JsonSchema = {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
};

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpTool {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  annotations?: ToolAnnotations;
  /** Returns text for the model. Throw {@link ToolInputError} or any Error for a tool-level error. */
  run(args: Record<string, unknown>): Promise<string>;
}

/** Bad tool arguments: reported to the model as a tool error (not a protocol error). */
export class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolInputError";
  }
}

export interface McpServerOptions {
  name: string;
  version: string;
  instructions?: string;
  tools: McpTool[];
}

type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;

function errorResponse(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export interface McpServer {
  /** Handle one parsed message. Returns the response, or null for notifications / responses. */
  handle(message: unknown): Promise<JsonRpcResponse | null>;
}

export function createMcpServer(options: McpServerOptions): McpServer {
  const toolsByName = new Map(options.tools.map((t) => [t.name, t]));

  async function callTool(params: Record<string, unknown> | undefined) {
    const name = params?.name;
    const tool = typeof name === "string" ? toolsByName.get(name) : undefined;
    if (!tool) return null;
    const rawArgs = params?.arguments;
    const args =
      rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
        ? (rawArgs as Record<string, unknown>)
        : {};
    try {
      const text = await tool.run(args);
      return { content: [{ type: "text", text }], isError: false };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
    }
  }

  return {
    async handle(message) {
      if (!message || typeof message !== "object" || Array.isArray(message)) {
        return errorResponse(null, INVALID_REQUEST, "Invalid request");
      }
      const msg = message as Partial<JsonRpcRequest> & { result?: unknown; error?: unknown };
      const hasId = msg.id !== undefined && msg.id !== null;
      // Responses to server-initiated requests (we send none) and notifications get no reply.
      if (typeof msg.method !== "string") {
        if ("result" in msg || "error" in msg) return null;
        return errorResponse(hasId ? msg.id! : null, INVALID_REQUEST, "Invalid request");
      }
      if (!hasId) return null;
      const id = msg.id!;
      const params = msg.params;

      switch (msg.method) {
        case "initialize": {
          const requested = params?.protocolVersion;
          const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(
            requested as string,
          )
            ? (requested as string)
            : LATEST_PROTOCOL_VERSION;
          return {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion,
              capabilities: { tools: { listChanged: false } },
              serverInfo: { name: options.name, version: options.version },
              ...(options.instructions ? { instructions: options.instructions } : {}),
            },
          };
        }
        case "ping":
          return { jsonrpc: "2.0", id, result: {} };
        case "tools/list":
          return {
            jsonrpc: "2.0",
            id,
            result: {
              tools: options.tools.map((t) => ({
                name: t.name,
                description: t.description,
                inputSchema: t.inputSchema,
                ...(t.annotations ? { annotations: t.annotations } : {}),
              })),
            },
          };
        case "tools/call": {
          const result = await callTool(params);
          if (!result) {
            return errorResponse(id, INVALID_PARAMS, `Unknown tool: ${String(params?.name)}`);
          }
          return { jsonrpc: "2.0", id, result };
        }
        default:
          return errorResponse(id, METHOD_NOT_FOUND, `Method not found: ${msg.method}`);
      }
    },
  };
}
