import { copyFile, mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ExportLoadError, ExportStore, readExport, resolveExportFile } from "../src/flo/load.js";
import { NotAFloExportError } from "../src/flo/parse.js";
import { fixture } from "./helpers.js";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "flo-export-mcp-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("resolveExportFile", () => {
  it("accepts a folder holding the export", async () => {
    const folder = join(dir, "single");
    await mkdir(folder);
    await copyFile(fixture("export-operational.json"), join(folder, "data.json"));
    await writeFile(join(folder, "readme.txt"), "hi");
    expect((await resolveExportFile(folder)).replaceAll("\\", "/")).toMatch(/single\/data\.json$/);
  });

  it("picks the Flo file among several JSON files", async () => {
    const folder = join(dir, "many");
    await mkdir(folder);
    await copyFile(fixture("not-flo.json"), join(folder, "a.json"));
    await copyFile(fixture("export-operational.json"), join(folder, "b.json"));
    expect((await resolveExportFile(folder)).replaceAll("\\", "/")).toMatch(/many\/b\.json$/);
  });

  it("explains a damaged archive and missing files", async () => {
    const zip = join(dir, "flo.zip");
    await writeFile(zip, "PK");
    await expect(readExport(zip)).rejects.toThrow(/isn't a ZIP archive/);
    await expect(resolveExportFile(join(dir, "nope.json"))).rejects.toThrow(ExportLoadError);
    const empty = join(dir, "empty");
    await mkdir(empty);
    await expect(resolveExportFile(empty)).rejects.toThrow(/No \.json file/);
  });

  it("follows symlinks to the real file", async () => {
    const link = join(dir, "link.json");
    await symlink(fixture("export-operational.json"), link);
    expect(await resolveExportFile(link)).toBe(
      await resolveExportFile(fixture("export-operational.json")),
    );
  });
});

describe("ExportStore", () => {
  it("caches until the file changes", async () => {
    const file = join(dir, "live.json");
    await copyFile(fixture("export-toplevel.json"), file);
    const store = new ExportStore(file);
    const a = await store.load();
    expect(await store.load()).toBe(a);
    await copyFile(fixture("export-operational.json"), file);
    const later = new Date(Date.now() + 5_000);
    await utimes(file, later, later);
    const b = await store.load();
    expect(b).not.toBe(a);
    expect(b.data.periods).toHaveLength(7);
  });

  it("reports invalid JSON and non-Flo JSON clearly", async () => {
    const bad = join(dir, "bad.json");
    await writeFile(bad, "{nope");
    await expect(new ExportStore(bad).load()).rejects.toThrow(/not valid JSON/);
    await expect(new ExportStore(fixture("not-flo.json")).load()).rejects.toThrow(
      NotAFloExportError,
    );
  });
});
