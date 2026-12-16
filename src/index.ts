#!/usr/bin/env node
/**
 * flo-export-mcp — stdio entry point.
 *
 *   flo-export-mcp --export ~/Downloads/flo/data.json
 *   flo-export-mcp --demo
 *
 * stdout carries MCP messages only; everything human-readable goes to stderr.
 */

import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { isDay, localToday } from "./analysis/dates.js";
import { forecastPeriods } from "./analysis/forecast.js";
import { checkExport, formatReport } from "./check.js";
import { ExportLoadError, type RawExport, readExport } from "./flo/load.js";
import { createServer, SERVER_NAME } from "./server.js";
import { partnerCalendar } from "./share/calendar.js";
import { type DataSource, DemoSource, ExportSource } from "./source.js";
import { VERSION } from "./version.js";

const HELP = `${SERVER_NAME} ${VERSION} — unofficial MCP server for your own Flo data export.

Usage:
  ${SERVER_NAME} --export <path>   The .zip Flo emailed, the .json inside it, or their folder
  ${SERVER_NAME} --demo            Synthetic data, to try it without an export
  ${SERVER_NAME} --check <path>    Check that an export reads correctly; prints a report
                                   with its structure but none of its data
  ${SERVER_NAME} --export <path> --partner-calendar <out.ics>
                                   Write a calendar to send to your partner: expected
                                   periods for the next months, with a reminder 2 days
                                   before. No history, symptoms or notes.
    --name <name>                  Name in the event titles ("Anna: period expected")
    --pms                          Also add the premenstrual week
    --count <n>                    How many periods ahead (default 6, max 13)

Options:
  --no-notes        Do not expose the free-text notes you wrote in Flo
  -h, --help        Show this help
  -v, --version     Show the version

Environment (used when flags are absent):
  FLO_EXPORT_PATH       Same as --export
  FLO_EXPORT_PASSWORD   Password of the .zip archive Flo emailed (from its second email)
  FLO_INCLUDE_NOTES     "false" to hide notes
  FLO_TODAY             Fix "today" (YYYY-MM-DD), for testing

Not affiliated with or endorsed by Flo Health, Inc. or Anthropic.`;

/** The archive password from the environment; ignores an unfilled Desktop placeholder. */
function exportPassword(): string | undefined {
  const value = process.env.FLO_EXPORT_PASSWORD?.trim();
  return value && !value.startsWith("${") ? value : undefined;
}

function fatal(message: string): never {
  process.stderr.write(`${SERVER_NAME}: ${message}\n`);
  process.exit(1);
}

async function check(path: string, today: string) {
  let raw: RawExport;
  try {
    raw = await readExport(path, exportPassword());
  } catch (error) {
    fatal(error instanceof ExportLoadError ? error.message : String(error));
  }
  const report = checkExport(raw.json, today);
  process.stdout.write(formatReport(report, VERSION));
  process.exitCode = report.ok ? 0 : 2;
}

async function writePartnerCalendar(
  source: DataSource,
  out: string,
  opts: { name?: string; pms: boolean; count?: string },
) {
  const count = opts.count === undefined ? 6 : Number(opts.count);
  if (!Number.isInteger(count) || count < 1 || count > 13) fatal("--count must be 1 to 13.");
  let ics: string;
  try {
    const { data } = await source.load();
    const forecast = forecastPeriods(data, source.today(), count);
    ics = partnerCalendar(forecast, { name: opts.name, includePremenstrual: opts.pms });
    await writeFile(out, ics, { flag: "wx" });
    process.stderr.write(
      `Wrote ${forecast.periods.length} expected periods to ${out}. Send it to your partner; ` +
        "they import it into Google or Apple Calendar.\n",
    );
  } catch (error) {
    const e = error as NodeJS.ErrnoException;
    fatal(e.code === "EEXIST" ? `${out} already exists; choose another name.` : e.message);
  }
}

function main() {
  let values: ReturnType<typeof parse>["values"];
  function parse() {
    return parseArgs({
      options: {
        export: { type: "string" },
        demo: { type: "boolean", default: false },
        check: { type: "string" },
        "partner-calendar": { type: "string" },
        name: { type: "string" },
        pms: { type: "boolean", default: false },
        count: { type: "string" },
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
    source = new ExportSource(exportPath, today, exportPassword());
  } else {
    fatal(
      "No data. Pass --export <path to your Flo JSON export> (or set FLO_EXPORT_PATH), " +
        "or --demo to try it with synthetic data.",
    );
  }

  const out = values["partner-calendar"];
  if (out !== undefined) {
    void writePartnerCalendar(source, out, {
      name: values.name,
      pms: values.pms,
      count: values.count,
    });
    return;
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
