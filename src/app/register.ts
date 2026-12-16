/**
 * The in-chat cycle card (MCP Apps). Hosts that support apps render
 * dist/view/view.html in a sandboxed frame; others get the text copy.
 */

import { readFile } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { type Dashboard, DashboardOutput, dashboardText, VIEW_URI } from "./dashboard.js";

// The MCP Apps wiring is two metadata fields, so the server doesn't need the
// ext-apps package at runtime (it is only used to build the view).
const APP_MIME = "text/html;profile=mcp-app";

// dist/app/register.js → dist/view/view.html; src/app/register.ts (tests) → the same file
const CANDIDATES = [
  new URL("../view/view.html", import.meta.url),
  new URL("../../dist/view/view.html", import.meta.url),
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
  server.registerResource(
    "Cycle card",
    VIEW_URI,
    { description: "Interactive cycle card shown in the chat.", mimeType: APP_MIME },
    async () => ({
      contents: [{ uri: VIEW_URI, mimeType: APP_MIME, text: await viewHtml() }],
    }),
  );

  server.registerTool(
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
      // Both spellings: the nested one from the spec, the flat one older hosts read.
      _meta: {
        ui: { resourceUri: VIEW_URI, visibility: ["model", "app"] },
        "ui/resourceUri": VIEW_URI,
      },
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
