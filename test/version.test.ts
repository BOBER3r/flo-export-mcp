import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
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
    expect(listed).toEqual(TOOLS.map((t) => t.name).sort());
  });
});
