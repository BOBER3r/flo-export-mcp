/**
 * Reads the export from disk. The path comes only from the person's own
 * config (CLI flag or env var) — never from a tool argument — so a model
 * cannot point the server at other files.
 */

import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { parseFloExport } from "./parse.js";
import type { FloData } from "./types.js";

/** Real exports are a few MB; anything this large is not one. */
export const MAX_EXPORT_BYTES = 200 * 1024 * 1024;

export class ExportLoadError extends Error {
  override name = "ExportLoadError";
}

async function findJsonInDirectory(dir: string): Promise<string> {
  const entries = await readdir(dir, { withFileTypes: true });
  const candidates = entries
    .filter((e) => e.isFile() && extname(e.name).toLowerCase() === ".json")
    .map((e) => join(dir, e.name));
  if (candidates.length === 1 && candidates[0]) return candidates[0];
  if (candidates.length === 0) {
    throw new ExportLoadError(
      `No .json file in ${dir}. Unzip the archive Flo emailed you (the password comes in a ` +
        "second email) and point the server at the JSON file inside it.",
    );
  }
  // Several JSON files: pick the one that looks like a Flo export.
  for (const file of candidates) {
    const head = (await readFile(file, "utf8")).slice(0, 4096);
    if (head.includes("operationalData") || head.includes("point_events_manual_v2")) return file;
  }
  throw new ExportLoadError(
    `Several .json files in ${dir} and none looks like a Flo export. Pass the file path instead.`,
  );
}

export async function resolveExportFile(path: string): Promise<string> {
  let real: string;
  try {
    real = await realpath(path);
  } catch {
    throw new ExportLoadError(`Flo export not found at ${path}.`);
  }
  const info = await stat(real);
  if (info.isDirectory()) return findJsonInDirectory(real);
  if (extname(real).toLowerCase() === ".zip") {
    throw new ExportLoadError(
      "That is the password-protected archive from Flo. Unzip it first (the password is in a " +
        "separate email from Flo) and point the server at the JSON file inside.",
    );
  }
  return real;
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

  constructor(private readonly path: string) {}

  async load(): Promise<LoadedExport> {
    const file = await resolveExportFile(this.path);
    const info = await stat(file);
    if (info.size > MAX_EXPORT_BYTES) {
      throw new ExportLoadError(
        `${file} is ${Math.round(info.size / 1e6)} MB, larger than any Flo export should be.`,
      );
    }
    const key = `${file}:${info.size}:${info.mtimeMs}`;
    if (this.cache?.key === key) return this.cache.value;

    let json: unknown;
    try {
      json = JSON.parse(await readFile(file, "utf8"));
    } catch {
      throw new ExportLoadError(
        `${file} is not valid JSON. If Flo sent you a .txt export, ask for the JSON one.`,
      );
    }
    const value: LoadedExport = {
      data: parseFloExport(json),
      file,
      bytes: info.size,
      modified: info.mtime.toISOString(),
    };
    this.cache = { key, value };
    return value;
  }
}
