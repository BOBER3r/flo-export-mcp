#!/usr/bin/env node
/**
 * flo-export-mcp — stdio entry point.
 *
 *   flo-export-mcp --export ~/Downloads/flo/data.json
 *   flo-export-mcp --demo
 *
 * stdout carries MCP messages only; everything human-readable goes to stderr.
 */

import { readFileSync, statSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { isDay, localToday } from "./analysis/dates.js";
import { forecastPeriods } from "./analysis/forecast.js";
import { checkExport, formatReport } from "./check.js";
import type { ChannelConfig } from "./events/attach.js";
import { ExportLoadError, type RawExport, readExport } from "./flo/load.js";
import { defaultJournalPath, JournalStore } from "./journal/store.js";
import { createPartnerServer } from "./partner/server.js";
import { createServer, SERVER_NAME } from "./server.js";
import { partnerCalendar } from "./share/calendar.js";
import {
  buildPartnerShare,
  PARTNER_FORMAT,
  type PartnerShare,
  PartnerShareError,
  parsePartnerShare,
} from "./share/partner.js";
import { type DataSource, DemoSource, ExportSource, JournaledSource } from "./source.js";
import { VERSION } from "./version.js";

const HELP = `${SERVER_NAME} ${VERSION} — unofficial MCP server for your own Flo data export.

Usage:
  ${SERVER_NAME} --export <path>   The .zip Flo emailed, the .json inside it, or their folder
  ${SERVER_NAME}                   No export: track from scratch in the journal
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
  ${SERVER_NAME} --export <path> --partner-share <out.json> --name Anna [--wishes "..."]
                                   Write the file for your partner's AI (partner mode):
                                   the same expected dates, plus what you say helps you.
  ${SERVER_NAME} --partner <file.json>
                                   Partner mode: run on the file she shared with you.
                                   Gives your assistant her expected dates, not her data.

Journal:
  Periods, symptoms and moods you log through your assistant are saved to
  ${defaultJournalPath()} and laid over the export. The export is never changed.
  --journal <path>  Keep the journal somewhere else
  --no-journal      Read-only: no logging tools, nothing written

Reminders in Claude Code (channel, research preview):
  --channel         Push reminders into a running Claude Code session: period expected
                    in 2 days, and 3 days late (partner mode: heads-up 2 days before,
                    and a Monday summary). Start Claude Code with
                    --dangerously-load-development-channels server:<name in .mcp.json>
  --channel-hour <h>  Local hour they go out (default 9)
  --channel-daily   Also a short daily brief (cycle day, phase, next period)
  Any MCP client can also subscribe itself: events/list, events/poll, events/stream.

Options:
  --no-notes        Do not expose the free-text notes you wrote in Flo
  -h, --help        Show this help
  -v, --version     Show the version

Environment (used when flags are absent):
  FLO_EXPORT_PATH       Same as --export
  FLO_EXPORT_PASSWORD   Password of the .zip archive Flo emailed (from its second email)
  FLO_JOURNAL_PATH      Same as --journal
  FLO_INCLUDE_NOTES     "false" to hide notes
  FLO_CHANNEL           "true" for --channel; FLO_CHANNEL_HOUR for --channel-hour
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

async function writePartnerShare(
  source: DataSource,
  out: string,
  opts: { name?: string; wishes?: string; count?: string },
) {
  const count = opts.count === undefined ? 6 : Number(opts.count);
  if (!Number.isInteger(count) || count < 1 || count > 13) fatal("--count must be 1 to 13.");
  try {
    const { data } = await source.load();
    const share = buildPartnerShare(data, source.today(), {
      name: opts.name,
      wishes: opts.wishes,
      count,
    });
    await writeFile(out, `${JSON.stringify(share, null, 2)}\n`, { flag: "wx" });
    process.stderr.write(
      `Wrote ${out}: your name, typical cycle, when your last period started and the next ` +
        `${share.expected.length} expected dates${share.wishes ? ", and your note" : ""}. Nothing ` +
        "else. Send it to your partner; they run flo-export-mcp --partner on it.\n",
    );
  } catch (error) {
    const e = error as NodeJS.ErrnoException;
    fatal(e.code === "EEXIST" ? `${out} already exists; choose another name.` : e.message);
  }
}

/** Reads her partner file, re-reading only when it changes on disk. */
function partnerFileLoader(path: string) {
  let cache: { key: string; share: PartnerShare } | null = null;
  return async (): Promise<PartnerShare> => {
    let key: string;
    try {
      const info = await stat(path);
      key = `${info.size}:${info.mtimeMs}`;
    } catch {
      throw new PartnerShareError(`Can't find the partner file at ${path}.`);
    }
    if (cache?.key === key) return cache.share;
    let json: unknown;
    try {
      json = JSON.parse(await readFile(path, "utf8"));
    } catch {
      throw new PartnerShareError(`${path} isn't a flo-export-mcp partner file.`);
    }
    cache = { key, share: parsePartnerShare(json) };
    return cache.share;
  };
}

/** The channel settings from flags and environment, or undefined when it is off. */
function channelConfig(
  values: { channel?: boolean; "channel-hour"?: string; "channel-daily"?: boolean },
  events: string[],
  statePath: string | null,
): ChannelConfig | undefined {
  const env = process.env.FLO_CHANNEL?.trim().toLowerCase();
  if (!values.channel && env !== "true" && env !== "1") return undefined;
  const raw = values["channel-hour"] ?? process.env.FLO_CHANNEL_HOUR?.trim() ?? "9";
  const hour = Number(raw);
  if (!/^\d{1,2}$/.test(raw) || hour > 23) fatal("--channel-hour must be a whole hour, 0-23.");
  return {
    hour,
    events: values["channel-daily"] ? [...events, "cycle.daily_brief"] : events,
    statePath,
  };
}

function servePartner(
  path: string,
  journalPath: string,
  today: string | undefined,
  channel: ChannelConfig | undefined,
) {
  const loadShare = partnerFileLoader(path);
  // Fail fast on a wrong file instead of at the first question.
  loadShare().catch((error) => fatal((error as Error).message));
  const journal = new JournalStore(journalPath);
  const handle = serveStdio(
    () => createPartnerServer({ loadShare, journal, today: () => today ?? localToday(), channel }),
    { onerror: (error) => process.stderr.write(`${SERVER_NAME}: ${error.message}\n`) },
  );
  const shutdown = () => {
    void Promise.resolve(handle.close()).finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.stderr.write(
    `${SERVER_NAME} ${VERSION} ready (partner mode, ${path}${channel ? ", channel on" : ""}).\n`,
  );
}

/** True when a path is her partner file rather than a Flo export (one setting fits both). */
function isPartnerFile(path: string): boolean {
  try {
    if (!path.toLowerCase().endsWith(".json") || statSync(path).size > 100_000) return false;
    return JSON.parse(readFileSync(path, "utf8"))?.format === PARTNER_FORMAT;
  } catch {
    return false;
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
        "partner-share": { type: "string" },
        wishes: { type: "string" },
        partner: { type: "string" },
        pms: { type: "boolean", default: false },
        count: { type: "string" },
        "no-notes": { type: "boolean", default: false },
        journal: { type: "string" },
        "no-journal": { type: "boolean", default: false },
        channel: { type: "boolean", default: false },
        "channel-hour": { type: "string" },
        "channel-daily": { type: "boolean", default: false },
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

  const envPath = process.env.FLO_EXPORT_PATH?.trim();
  // An unfilled Claude Desktop setting arrives as "" or as its "${...}" placeholder.
  const exportPath = values.export ?? (envPath && !envPath.startsWith("${") ? envPath : undefined);
  const partnerPath =
    values.partner ??
    (exportPath && !values.demo && isPartnerFile(exportPath) ? exportPath : undefined);
  if (partnerPath !== undefined) {
    if (values.partner && (values.export || values.demo)) {
      fatal("--partner runs on her partner file alone.");
    }
    const partnerJournal =
      values.journal ?? process.env.FLO_JOURNAL_PATH ?? defaultJournalPath("partner-journal.json");
    if (values["channel-daily"]) fatal("--channel-daily is for your own data, not partner mode.");
    servePartner(
      partnerPath,
      partnerJournal,
      today,
      channelConfig(
        values,
        ["partner.heads_up", "partner.weekly"],
        join(dirname(partnerJournal), "partner-channel-state.json"),
      ),
    );
    return;
  }

  let base: DataSource | null = null;
  if (values.demo) base = new DemoSource(today);
  else if (exportPath) base = new ExportSource(exportPath, today, exportPassword());

  // Demo mode keeps its journal in memory; otherwise it is a file in the home folder.
  const journalPath = values.journal ?? process.env.FLO_JOURNAL_PATH ?? defaultJournalPath();
  const journal = values["no-journal"]
    ? undefined
    : new JournalStore(values.demo ? null : journalPath);
  if (!base && !journal) {
    fatal(
      "No data. Pass --export <path to your Flo export> (or set FLO_EXPORT_PATH), --demo to " +
        "try it with synthetic data, or leave out --no-journal to track from scratch.",
    );
  }
  const source: DataSource = journal
    ? new JournaledSource(base, journal, today)
    : (base as DataSource);

  const shareOut = values["partner-share"];
  if (shareOut !== undefined) {
    void writePartnerShare(source, shareOut, {
      name: values.name,
      wishes: values.wishes,
      count: values.count,
    });
    return;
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

  const channel = channelConfig(
    values,
    ["cycle.period_expected_soon", "cycle.period_late"],
    // Demo and read-only modes write nothing, so they remember what was sent in memory.
    values.demo || !journal ? null : join(dirname(journalPath), "channel-state.json"),
  );
  if (values["channel-daily"] && !channel) fatal("--channel-daily goes with --channel.");

  const handle = serveStdio(() => createServer({ source, includeNotes, journal, channel }), {
    onerror: (error) => process.stderr.write(`${SERVER_NAME}: ${error.message}\n`),
  });

  const shutdown = () => {
    void Promise.resolve(handle.close()).finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.stderr.write(
    `${SERVER_NAME} ${VERSION} ready (${
      values.demo ? "demo data" : base ? "export file" : "journal only"
    }, notes ${includeNotes ? "on" : "off"}, journal ${
      journal ? (journal.path ?? "in memory") : "off"
    }${channel ? `, channel on at ${channel.hour}:00` : ""}).\n`,
  );
}

main();
