/**
 * End-to-end: spawns the real stdio server and talks to it with the official
 * MCP client, on both the 2026-07-28 protocol and the legacy 2025 handshake.
 */
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterEach, describe, expect, it } from "vitest";
import { fixture } from "./helpers.js";

const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const clients: Client[] = [];

type Era = "modern" | "legacy";

async function connect(args: string[], era: Era = "modern", env: Record<string, string> = {}) {
  const client = new Client(
    { name: "flo-export-mcp-tests", version: "0.0.0" },
    { versionNegotiation: era === "modern" ? { mode: { pin: "2026-07-28" } } : { mode: "legacy" } },
  );
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", entry, ...args],
      env: { PATH: process.env.PATH ?? "", FLO_TODAY: "2026-07-01", ...env },
      stderr: "pipe",
    }),
  );
  clients.push(client);
  return client;
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

// Read-only: tests must never touch the journal in the developer's home folder.
const exportArgs = ["--export", fixture("export-operational.json"), "--no-journal"];

describe.each<Era>(["modern", "legacy"])("over stdio (%s protocol)", (era) => {
  it("lists read-only tools with output schemas", async () => {
    const client = await connect(exportArgs, era);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "flo_forecast_periods",
      "flo_get_cycle_stats",
      "flo_get_cycle_status",
      "flo_get_data_overview",
      "flo_get_symptom_patterns",
      "flo_list_cycles",
      "flo_search_logs",
      "flo_search_notes",
      "flo_show_cycle",
    ]);
    const card = tools.find((t) => t.name === "flo_show_cycle");
    expect(card?._meta?.ui).toMatchObject({ resourceUri: "ui://flo-export-mcp/cycle.html" });
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
      expect(tool.annotations?.openWorldHint, tool.name).toBe(false);
      expect(tool.outputSchema, tool.name).toBeDefined();
      expect(tool.title, tool.name).toBeTruthy();
    }
  });

  it("answers cycle status with structured content and a text copy", async () => {
    const client = await connect(exportArgs, era);
    const result = await client.callTool({ name: "flo_get_cycle_status", arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      date: "2026-07-01",
      basis: "logged",
      cycleDay: 9,
      phase: "follicular",
    });
    const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
    expect(JSON.parse(text)).toEqual(result.structuredContent);
  });
});

describe("tools", () => {
  it("search logs places each log in its cycle and paginates", async () => {
    const client = await connect(exportArgs);
    const r = await client.callTool({
      name: "flo_search_logs",
      arguments: { query: "headache", limit: 3 },
    });
    expect(r.structuredContent).toMatchObject({ total: 4, returned: 3, nextOffset: 3 });
    const logs = (r.structuredContent as { logs: { daysBeforeNextPeriod: number }[] }).logs;
    expect(logs.every((l) => l.daysBeforeNextPeriod === 2)).toBe(true);
  });

  it("lists cycles newest first, with flow on request", async () => {
    const client = await connect(exportArgs);
    const r = await client.callTool({
      name: "flo_list_cycles",
      arguments: { limit: 2, includeFlow: true },
    });
    const out = r.structuredContent as {
      total: number;
      cycles: { start: string; flow?: unknown[] }[];
    };
    expect(out.total).toBe(7);
    expect(out.cycles.map((c) => c.start)).toEqual(["2026-06-23", "2026-05-26"]);
    expect(out.cycles[0]?.flow).toHaveLength(5);
  });

  it("gives an overview of what was exported", async () => {
    const client = await connect(exportArgs);
    const r = await client.callTool({ name: "flo_get_data_overview", arguments: {} });
    expect(r.structuredContent).toMatchObject({
      source: { kind: "export", eventsLayout: "operationalData.point_events_manual_v2" },
      coverage: { firstDay: "2026-01-03", lastDay: "2026-06-27", periods: 7, notes: 1 },
    });
  });

  it("rejects malformed dates before running the tool", async () => {
    const client = await connect(exportArgs);
    const call = client.callTool({
      name: "flo_get_cycle_status",
      arguments: { date: "13/01/2026" },
    });
    const result = await call.catch((e: Error) => ({
      isError: true,
      content: [{ text: e.message }],
    }));
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/YYYY-MM-DD/);
  });

  it("turns a missing export into a readable tool error", async () => {
    const client = await connect(["--export", "/definitely/not/here.json", "--no-journal"]);
    const r = await client.callTool({ name: "flo_get_cycle_status", arguments: {} });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.content)).toMatch(/not found/);
  });

  it("hides notes when asked to", async () => {
    const client = await connect([...exportArgs, "--no-notes"]);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).not.toContain("flo_search_notes");
    const r = await client.callTool({ name: "flo_get_data_overview", arguments: {} });
    expect((r.structuredContent as { coverage: { notes: unknown } }).coverage.notes).toBeNull();
  });

  it("serves demo data without any file", async () => {
    const client = await connect(["--demo"], "modern", { FLO_TODAY: "2026-12-15" });
    const r = await client.callTool({ name: "flo_get_cycle_status", arguments: {} });
    expect(r.structuredContent).toMatchObject({
      cycleDay: 22,
      phase: "luteal",
      confidence: "high",
    });
  });
});

describe("resources and prompts", () => {
  it("exposes today's status as a resource", async () => {
    const client = await connect(exportArgs);
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri).sort()).toEqual([
      "flo://overview",
      "flo://status/today",
      "ui://flo-export-mcp/cycle.html",
    ]);
    const read = await client.readResource({ uri: "flo://status/today" });
    const first = read.contents[0] as { text: string };
    expect(JSON.parse(first.text)).toMatchObject({ cycleDay: 9 });

    // The cycle card is one self-contained HTML file (built by npm run build).
    const view = await client.readResource({ uri: "ui://flo-export-mcp/cycle.html" });
    const html = view.contents[0] as { text: string; mimeType: string };
    expect(html.mimeType).toBe("text/html;profile=mcp-app");
    expect(html.text).toContain('<script type="module">');
    expect(html.text).not.toMatch(/<script[^>]+src=|<link[^>]+href=/);
    const card = await client.callTool({ name: "flo_show_cycle", arguments: {} });
    expect(card.structuredContent).toMatchObject({
      mode: "self",
      ring: { cycleDay: 9 },
      logAction: null,
    });
  });

  it("builds prompts with concrete date ranges", async () => {
    const client = await connect(exportArgs);
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual([
      "cycle_aware_checkin",
      "daily_brief",
      "doctor_visit_brief",
      "plan_around_my_cycle",
      "symptom_pattern_review",
    ]);
    const daily = await client.getPrompt({ name: "daily_brief", arguments: { plans: "leg day" } });
    const dailyText = (daily.messages[0]?.content as { text: string } | undefined)?.text ?? "";
    expect(dailyText).toContain("flo_get_cycle_status");
    expect(dailyText).toContain("leg day");
    expect(dailyText).toContain("Not medical advice");
    const brief = await client.getPrompt({
      name: "doctor_visit_brief",
      arguments: { months: "6" },
    });
    const text = (brief.messages[0]?.content as { text: string } | undefined)?.text ?? "";
    expect(text).toContain("from=2025-12-30");
    expect(text).toContain("last 6 months");
  });
});
