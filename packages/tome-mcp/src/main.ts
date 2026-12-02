#!/usr/bin/env bun
/**
 * Tome MCP stdio server. Talks to a running Tome API (TOME_API_URL, default http://127.0.0.1:3847).
 * stdout is the protocol channel: everything else goes to stderr.
 */
import { createHttpClient, DEFAULT_API_BASE_URL } from "tome-http/client";
import pkg from "../package.json";
import { createMcpServer } from "./protocol";
import { serveStdio } from "./stdio";
import { createTomeTools, explainApiErrors, TOME_MCP_INSTRUCTIONS } from "./tools";

const baseUrl = process.env.TOME_API_URL?.trim() || DEFAULT_API_BASE_URL;
const server = createMcpServer({
  name: "tome",
  version: pkg.version,
  instructions: TOME_MCP_INSTRUCTIONS,
  tools: explainApiErrors(createTomeTools(createHttpClient(baseUrl)), baseUrl),
});

console.error(`[tome-mcp] serving on stdio; Tome API ${baseUrl}`);
await serveStdio(server);
