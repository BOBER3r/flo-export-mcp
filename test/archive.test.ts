import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { describe, expect, it } from "vitest";
import {
  ArchiveError,
  ArchivePasswordError,
  looksLikeZip,
  readExportFromZip,
} from "../src/flo/archive.js";
import { ExportLoadError, ExportStore, readExport } from "../src/flo/load.js";
import { fixture } from "./helpers.js";

const EXPORT = readFileSync(fixture("export-operational.json"), "utf8");
const PASSWORD = "Tr0ub4dor&3";

async function zip(
  files: Record<string, string>,
  options: { password?: string; zipCrypto?: boolean } = {},
): Promise<Uint8Array> {
  const w = new ZipWriter(new Uint8ArrayWriter(), {
    password: options.password,
    zipCrypto: options.zipCrypto,
    encryptionStrength: 3,
  });
  for (const [name, text] of Object.entries(files)) await w.add(name, new TextReader(text));
  return w.close();
}

describe("readExportFromZip", () => {
  it("opens AES and ZipCrypto archives with the password", async () => {
    for (const zipCrypto of [false, true]) {
      const bytes = await zip({ "export.json": EXPORT }, { password: PASSWORD, zipCrypto });
      expect(looksLikeZip(bytes)).toBe(true);
      const file = await readExportFromZip(bytes, ` ${PASSWORD}\n`);
      expect(file).toEqual({ name: "export.json", text: EXPORT });
    }
  });

  it("asks for a missing password and rejects a wrong one", async () => {
    const bytes = await zip({ "export.json": EXPORT }, { password: PASSWORD });
    await expect(readExportFromZip(bytes)).rejects.toMatchObject({ reason: "needed" });
    await expect(readExportFromZip(bytes, "nope")).rejects.toMatchObject({ reason: "wrong" });
    await expect(readExportFromZip(bytes, "nope")).rejects.toBeInstanceOf(ArchivePasswordError);
  });

  it("finds the Flo export among other files and skips macOS clutter", async () => {
    const bytes = await zip({
      "__MACOSX/._export.json": "junk",
      "readme.txt": "Your data from Flo",
      "data/other.json": '{"something":"else, and longer than the export header check needs"}',
      "data/export.json": EXPORT,
    });
    expect((await readExportFromZip(bytes)).name).toBe("data/export.json");
  });

  it("explains archives that hold no export or are not archives", async () => {
    await expect(readExportFromZip(await zip({ "photo.jpg": "x" }))).rejects.toThrow(/No \.json/);
    await expect(
      readExportFromZip(new TextEncoder().encode("PK\u0003\u0004 broken")),
    ).rejects.toBeInstanceOf(ArchiveError);
    expect(looksLikeZip(new TextEncoder().encode("{}"))).toBe(false);
  });

  it("reads an archive made by the zip command line tool", () => {
    const dir = mkdtempSync(join(tmpdir(), "flo-zip-"));
    writeFileSync(join(dir, "export.json"), EXPORT);
    try {
      execFileSync("zip", ["-q", "-P", PASSWORD, "flo.zip", "export.json"], { cwd: dir });
    } catch {
      return; // zip(1) not installed
    }
    return expect(
      readExportFromZip(new Uint8Array(readFileSync(join(dir, "flo.zip"))), PASSWORD),
    ).resolves.toMatchObject({ name: "export.json" });
  });
});

describe("loading a .zip export from disk", () => {
  const dir = mkdtempSync(join(tmpdir(), "flo-zip-"));
  const path = join(dir, "flo-data.zip");

  it("loads it with the password, from the file or its folder", async () => {
    writeFileSync(path, await zip({ "export.json": EXPORT }, { password: PASSWORD }));
    const loaded = await new ExportStore(path, PASSWORD).load();
    expect(loaded.data.periods).toHaveLength(7);
    expect(loaded.file).toBe(await import("node:fs/promises").then((fs) => fs.realpath(path)));
    expect((await readExport(dir, PASSWORD)).json).toEqual(JSON.parse(EXPORT));
  });

  it("says where to put the password when it is missing", async () => {
    writeFileSync(path, await zip({ "export.json": EXPORT }, { password: PASSWORD }));
    const error = await new ExportStore(path).load().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ExportLoadError);
    expect((error as Error).message).toMatch(/FLO_EXPORT_PASSWORD/);
  });
});
