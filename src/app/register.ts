/**
 * The in-chat cycle card (MCP Apps). Hosts that support apps render
 * dist/app/view.html in a sandboxed frame; others get the text copy.
 */

import { readFile } from "node:fs/promises";
import { registerAppResource, registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { type Dashboard, DashboardOutput, dashboardText, VIEW_URI } from "./dashboard.js";

// dist/app/register.js → dist/app/view.html; src/app/register.ts (tests) → dist/app/view.html
const CANDIDATES = [
  new URL("./view.html", import.meta.url),
  new URL("../../dist/app/view.html", import.meta.url),
];

let cached: string | null = null;
async function viewHtml(): Promise<string> {
  if (cached) return cached;
  for (const url of CANDIDATES) {
    try {
      cached = await readFile(url, "utf8");
      return cached;
    } catch {
      // try the next location
    }
  }
  return "<!doctype html><p>The cycle card isn't built. Run npm run build.</p>";
}

export function registerCycleCard(
  server: McpServer,
  opts: { name: string; title: string; description: string; build: () => Promise<Dashboard> },
) {
  registerAppResource(
    server,
    "Cycle card",
    VIEW_URI,
    { description: "Interactive cycle card shown in the chat." },
    async () => ({
      contents: [{ uri: VIEW_URI, mimeType: "text/html;profile=mcp-app", text: await viewHtml() }],
    }),
  );

  registerAppTool(
    server,
    opts.name,
    {
      title: opts.title,
      description: opts.description,
      inputSchema: z.object({}),
      outputSchema: DashboardOutput,
      annotations: {
        title: opts.title,
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: VIEW_URI, visibility: ["model", "app"] } },
    },
    async () => {
      try {
        const dashboard = await opts.build();
        return {
          content: [{ type: "text" as const, text: dashboardText(dashboard) }],
          structuredContent: dashboard,
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: (error as Error).message }],
        };
      }
    },
  );
}
