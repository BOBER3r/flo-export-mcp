import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { describe, expect, it } from "vitest";
import { JOURNAL_TOOLS } from "../src/journal/tools.js";
import { PARTNER_TOOLS } from "../src/partner/server.js";
import { TOOLS } from "../src/tools.js";
import { VERSION } from "../src/version.js";

const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));

describe("version", () => {
  it("is the same everywhere it is published", () => {
    const pkg = read("../package.json");
    const server = read("../server.json");
    const manifest = read("../manifest.json");
    expect(VERSION).toBe(pkg.version);
    expect(server.version).toBe(pkg.version);
    expect(server.packages[0].version).toBe(pkg.version);
    expect(manifest.version).toBe(pkg.version);
    expect(server.name).toBe(pkg.mcpName);
  });

  it("lists every tool in the Claude Desktop manifest", () => {
    const manifest = read("../manifest.json");
    const listed = manifest.tools.map((t: { name: string }) => t.name).sort();
    const all = [
      ...TOOLS.map((t) => t.name),
      ...JOURNAL_TOOLS,
      "flo_show_cycle",
      ...PARTNER_TOOLS,
      "partner_show_heads_up",
    ];
    expect(listed).toEqual(all.sort());
  });
});

describe("the built package", () => {
  const entry = new URL("../dist/index.js", import.meta.url);
  it.skipIf(!existsSync(entry))("starts and serves the cycle card", async () => {
    const client = new Client({ name: "dist-test", version: "0.0.0" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [fileURLToPath(entry), "--demo"],
        env: { PATH: process.env.PATH ?? "", FLO_TODAY: "2026-12-15" },
        stderr: "pipe",
      }),
    );
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toContain("flo_show_cycle");
      const view = await client.readResource({ uri: "ui://flo-export-mcp/cycle.html" });
      expect((view.contents[0] as { text: string }).text).toContain('<script type="module">');
    } finally {
      await client.close();
    }
  });
});
