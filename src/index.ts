#!/usr/bin/env node
/**
 * flo-export-mcp — stdio entry point.
 *
 *   flo-export-mcp --export ~/Downloads/flo/data.json
 *   flo-export-mcp --demo
 *
 * stdout carries MCP messages only; everything human-readable goes to stderr.
 */

import { readFile, stat } from "node:fs/promises";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { isDay, localToday } from "./analysis/dates.js";
import { checkExport, formatReport } from "./check.js";
import { ExportLoadError, MAX_EXPORT_BYTES, resolveExportFile } from "./flo/load.js";
import { createServer, SERVER_NAME } from "./server.js";
import { type DataSource, DemoSource, ExportSource } from "./source.js";
import { VERSION } from "./version.js";

const HELP = `${SERVER_NAME} ${VERSION} — unofficial MCP server for your own Flo data export.

Usage:
  ${SERVER_NAME} --export <path>   JSON file (or folder with it) from Flo's data export
  ${SERVER_NAME} --demo            Synthetic data, to try it without an export
  ${SERVER_NAME} --check <path>    Check that an export reads correctly; prints a report
                                   with its structure but none of its data

Options:
  --no-notes        Do not expose the free-text notes you wrote in Flo
  -h, --help        Show this help
  -v, --version     Show the version

Environment (used when flags are absent):
  FLO_EXPORT_PATH       Same as --export
  FLO_INCLUDE_NOTES     "false" to hide notes
  FLO_TODAY             Fix "today" (YYYY-MM-DD), for testing

Not affiliated with or endorsed by Flo Health, Inc.`;

function fatal(message: string): never {
  process.stderr.write(`${SERVER_NAME}: ${message}\n`);
  process.exit(1);
}

async function check(path: string, today: string) {
  let file: string;
  let raw: unknown;
  try {
    file = await resolveExportFile(path);
  } catch (error) {
    fatal(error instanceof ExportLoadError ? error.message : String(error));
  }
  if ((await stat(file)).size > MAX_EXPORT_BYTES) fatal(`${file} is too large to be a Flo export.`);
  try {
    raw = JSON.parse(await readFile(file, "utf8"));
  } catch {
    fatal(`${file} is not valid JSON. If Flo sent you a .txt export, ask for the JSON one.`);
  }
  const report = checkExport(raw, today);
  process.stdout.write(formatReport(report, VERSION));
  process.exitCode = report.ok ? 0 : 2;
}

function main() {
  let values: ReturnType<typeof parse>["values"];
  function parse() {
    return parseArgs({
      options: {
        export: { type: "string" },
        demo: { type: "boolean", default: false },
        check: { type: "string" },
        "no-notes": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
      allowPositionals: false,
    });
  }
  try {
    values = parse().values;
  } catch (error) {
    fatal(`${(error as Error).message}\n\n${HELP}`);
  }

  if (values.help) {
    process.stderr.write(`${HELP}\n`);
    return;
  }
  if (values.version) {
    process.stderr.write(`${VERSION}\n`);
    return;
  }

  const today = process.env.FLO_TODAY;
  if (today !== undefined && !isDay(today)) fatal("FLO_TODAY must be a date like 2026-03-14.");

  if (values.check !== undefined) {
    void check(values.check, today ?? localToday());
    return;
  }

  const exportPath = values.export ?? process.env.FLO_EXPORT_PATH;
  let source: DataSource;
  if (values.demo) {
    source = new DemoSource(today);
  } else if (exportPath) {
    source = new ExportSource(exportPath, today);
  } else {
    fatal(
      "No data. Pass --export <path to your Flo JSON export> (or set FLO_EXPORT_PATH), " +
        "or --demo to try it with synthetic data.",
    );
  }

  const includeNotes =
    !values["no-notes"] && process.env.FLO_INCLUDE_NOTES?.toLowerCase() !== "false";

  const handle = serveStdio(() => createServer({ source, includeNotes }), {
    onerror: (error) => process.stderr.write(`${SERVER_NAME}: ${error.message}\n`),
  });

  const shutdown = () => {
    void Promise.resolve(handle.close()).finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.stderr.write(
    `${SERVER_NAME} ${VERSION} ready (${values.demo ? "demo data" : "export file"}, notes ${
      includeNotes ? "on" : "off"
    }).\n`,
  );
}

main();
