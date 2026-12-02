/**
 * MCP stdio transport: newline-delimited JSON-RPC on stdin/stdout.
 * stdout carries protocol messages only; log to stderr.
 */
import {
  PARSE_ERROR,
  type JsonRpcResponse,
  type McpServer,
} from "./protocol";

export interface LineIo {
  lines: AsyncIterable<string>;
  write(line: string): void;
}

/** Serve until input ends. Requests are handled concurrently; replies are written as they finish. */
export async function serveLines(server: McpServer, io: LineIo): Promise<void> {
  const pending = new Set<Promise<void>>();
  const send = (response: JsonRpcResponse | null) => {
    if (response) io.write(`${JSON.stringify(response)}\n`);
  };
  for await (const raw of io.lines) {
    const line = raw.trim();
    if (!line) continue;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: PARSE_ERROR, message: "Parse error" } });
      continue;
    }
    const task: Promise<void> = server
      .handle(message)
      .then(send)
      .catch((err) => {
        console.error("[tome-mcp] handler failed:", err);
      })
      .finally(() => pending.delete(task));
    pending.add(task);
  }
  await Promise.all(pending);
}

async function* stdinLines(): AsyncIterable<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of Bun.stdin.stream()) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      yield buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) yield buffer;
}

export function serveStdio(server: McpServer): Promise<void> {
  return serveLines(server, {
    lines: stdinLines(),
    write: (line) => {
      process.stdout.write(line);
    },
  });
}
