/**
 * Reads the export from disk. The path comes only from the person's own
 * config (CLI flag or env var) — never from a tool argument — so a model
 * cannot point the server at other files.
 */

import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import {
  ArchiveError,
  ArchivePasswordError,
  MAX_EXPORT_BYTES,
  readExportFromZip,
} from "./archive.js";
import { parseFloExport } from "./parse.js";
import type { FloData } from "./types.js";

export { MAX_EXPORT_BYTES };

export class ExportLoadError extends Error {
  override name = "ExportLoadError";
}

async function findExportInDirectory(dir: string): Promise<string> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = entries.filter((e) => e.isFile()).map((e) => join(dir, e.name));
  const json = files.filter((f) => extname(f).toLowerCase() === ".json");
  if (json.length === 1 && json[0]) return json[0];
  if (json.length === 0) {
    // Still zipped? Use the archive.
    const zips = files.filter((f) => extname(f).toLowerCase() === ".zip");
    if (zips.length === 1 && zips[0]) return zips[0];
    throw new ExportLoadError(
      `No .json file in ${dir}. Point the server at the archive Flo emailed you or the JSON ` +
        "file inside it.",
    );
  }
  // Several JSON files: pick the one that looks like a Flo export.
  for (const file of json) {
    const head = (await readFile(file, "utf8")).slice(0, 4096);
    if (head.includes("operationalData") || head.includes("point_events_manual_v2")) return file;
  }
  throw new ExportLoadError(
    `Several .json files in ${dir} and none looks like a Flo export. Pass the file path instead.`,
  );
}

/** The export's path: a JSON file, Flo's .zip archive, or a folder holding either. */
export async function resolveExportFile(path: string): Promise<string> {
  let real: string;
  try {
    real = await realpath(path);
  } catch {
    throw new ExportLoadError(`Flo export not found at ${path}.`);
  }
  const info = await stat(real);
  if (info.isDirectory()) return findExportInDirectory(real);
  return real;
}

export interface RawExport {
  /** The file on disk (the archive, for a .zip). */
  file: string;
  /** The parsed JSON, not yet checked to be a Flo export. */
  json: unknown;
  bytes: number;
  modified: string;
}

/** Reads the export file (unpacking Flo's archive in memory) and parses its JSON. */
export async function readExport(path: string, password?: string): Promise<RawExport> {
  const file = await resolveExportFile(path);
  const info = await stat(file);
  if (info.size > MAX_EXPORT_BYTES) {
    throw new ExportLoadError(
      `${file} is ${Math.round(info.size / 1e6)} MB, larger than any Flo export should be.`,
    );
  }
  let text: string;
  let label = file;
  if (extname(file).toLowerCase() === ".zip") {
    try {
      const inner = await readExportFromZip(new Uint8Array(await readFile(file)), password);
      text = inner.text;
      label = `${basename(file)} → ${inner.name}`;
    } catch (error) {
      if (error instanceof ArchivePasswordError) {
        throw new ExportLoadError(
          `${error.message} Set FLO_EXPORT_PASSWORD (in Claude Desktop: the archive password ` +
            "setting), or unzip the archive and point the server at the JSON file inside.",
        );
      }
      if (error instanceof ArchiveError) throw new ExportLoadError(error.message);
      throw error;
    }
  } else {
    text = await readFile(file, "utf8");
  }
  try {
    return { file, json: JSON.parse(text), bytes: info.size, modified: info.mtime.toISOString() };
  } catch {
    throw new ExportLoadError(
      `${label} is not valid JSON. If Flo sent you a .txt export, ask for the JSON one.`,
    );
  }
}

export interface LoadedExport {
  data: FloData;
  file: string;
  bytes: number;
  modified: string;
}

/** Loads and parses the export, re-reading only when the file changes. */
export class ExportStore {
  private cache: { key: string; value: LoadedExport } | null = null;

  constructor(
    private readonly path: string,
    private readonly password?: string,
  ) {}

  async load(): Promise<LoadedExport> {
    const file = await resolveExportFile(this.path);
    const info = await stat(file);
    const key = `${file}:${info.size}:${info.mtimeMs}`;
    if (this.cache?.key === key) return this.cache.value;

    const raw = await readExport(file, this.password);
    const value: LoadedExport = {
      data: parseFloExport(raw.json),
      file: raw.file,
      bytes: raw.bytes,
      modified: raw.modified,
    };
    this.cache = { key, value };
    return value;
  }
}
