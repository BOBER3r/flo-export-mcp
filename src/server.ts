import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import {
  buildCycles,
  cycleStats,
  cycleStatus,
  lastLoggedDay,
  locateDay,
} from "./analysis/cycles.js";
import { addDays } from "./analysis/dates.js";
import { symptomPatterns } from "./analysis/patterns.js";
import {
  CycleStatsOutput,
  CycleStatusOutput,
  DayInput,
  ListCyclesOutput,
  OverviewOutput,
  PatternsOutput,
  SearchLogsOutput,
  SearchNotesOutput,
} from "./schemas.js";
import type { DataSource, Loaded } from "./source.js";
import { VERSION } from "./version.js";

export const SERVER_NAME = "flo-export-mcp";

export interface ServerConfig {
  source: DataSource;
  /** Whether free-text notes from Flo are exposed. They can be very personal. */
  includeNotes: boolean;
}

const DISCLAIMER =
  "Calendar-based estimates from logged data. Not medical advice, not a diagnosis, and never " +
  "a method of contraception.";

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const INSTRUCTIONS = `\
This server reads the person's own Flo period-tracker data export from their computer. It is \
read-only and makes no network requests.

- For "where am I in my cycle / when is my next period", call flo_get_cycle_status.
- For averages and regularity, call flo_get_cycle_stats. For history, flo_list_cycles.
- For "when do my headaches/mood swings/... happen", call flo_get_symptom_patterns.
- For specific logs, flo_search_logs. Call flo_get_data_overview first if unsure what was logged.

This is sensitive health data. Use it only to answer what the person asks; do not volunteer it \
in unrelated conversations. Phase and ovulation dates are calendar estimates: never present them \
as contraception or fertility guidance, and do not explain the person's feelings away with \
hormones unless they ask. If basis is "projected" or confidence is low, say so. Suggest a \
clinician for anything that looks unusual (very late period, prolonged or very heavy bleeding, \
severe pain).`;

function ok<T extends Record<string, unknown>>(output: T) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(output) }],
    structuredContent: output,
  };
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

export function createServer(config: ServerConfig): McpServer {
  const { source, includeNotes } = config;
  const server = new McpServer(
    { name: SERVER_NAME, title: "Flo export (unofficial)", version: VERSION },
    { instructions: INSTRUCTIONS },
  );

  /** Runs a tool body with the loaded data, turning load errors into tool errors. */
  const withData = <T extends Record<string, unknown>>(fn: (loaded: Loaded) => T) =>
    source.load().then(
      (loaded) => ok(fn(loaded)),
      (error: unknown) => fail(error),
    );

  // --- Tools -------------------------------------------------------------------------

  server.registerTool(
    "flo_get_cycle_status",
    {
      title: "Current cycle status",
      description:
        "Where the person is in their menstrual cycle on a date (default: today): cycle day, " +
        "estimated phase, whether it is the premenstrual week, and when the next period is " +
        "expected with a range. Says when the export is older than the date and the result is " +
        "projected. Estimates only — not for contraception.",
      inputSchema: z.object({
        date: DayInput.optional().describe("Date to check, YYYY-MM-DD. Defaults to today."),
      }),
      outputSchema: CycleStatusOutput,
      annotations: { title: "Current cycle status", ...READ_ONLY },
    },
    ({ date }) =>
      withData(({ data }) => ({
        ...cycleStatus(data, date ?? source.today()),
        disclaimer: DISCLAIMER,
      })),
  );

  server.registerTool(
    "flo_get_cycle_stats",
    {
      title: "Cycle statistics",
      description:
        "Cycle and period length statistics (mean, median, spread, shortest/longest) over the " +
        "last N complete cycles or a date range, with a descriptive comparison to FIGO 2018 " +
        "adult reference ranges. Pregnancy cycles and likely logging gaps are excluded and listed.",
      inputSchema: z.object({
        last: z
          .number()
          .int()
          .min(1)
          .max(120)
          .optional()
          .describe(
            "Use only the most recent N complete cycles. Default 12; ignored with from/to.",
          ),
        from: DayInput.optional().describe("Only cycles starting on or after this date."),
        to: DayInput.optional().describe("Only cycles starting on or before this date."),
      }),
      outputSchema: CycleStatsOutput,
      annotations: { title: "Cycle statistics", ...READ_ONLY },
    },
    ({ last, from, to }) =>
      withData(({ data }) => {
        const useRange = Boolean(from || to);
        const stats = cycleStats(buildCycles(data.periods), {
          from,
          to,
          last: useRange ? undefined : (last ?? 12),
        });
        return { ...stats, disclaimer: DISCLAIMER };
      }),
  );

  server.registerTool(
    "flo_list_cycles",
    {
      title: "List cycles",
      description:
        "Logged cycles with start date, cycle length, period length, and optionally the daily " +
        "flow level of each period. Newest first by default.",
      inputSchema: z.object({
        from: DayInput.optional().describe("Only cycles starting on or after this date."),
        to: DayInput.optional().describe("Only cycles starting on or before this date."),
        limit: z.number().int().min(1).max(200).default(24).describe("Maximum cycles to return."),
        order: z.enum(["newest", "oldest"]).default("newest"),
        includeFlow: z
          .boolean()
          .default(false)
          .describe("Include per-day flow levels (spotting/light/medium/heavy) for each period."),
      }),
      outputSchema: ListCyclesOutput,
      annotations: { title: "List cycles", ...READ_ONLY },
    },
    ({ from, to, limit, order, includeFlow }) =>
      withData(({ data }) => {
        let cycles = buildCycles(data.periods).filter(
          (c) => (!from || c.start >= from) && (!to || c.start <= to),
        );
        const total = cycles.length;
        if (order === "newest") cycles = cycles.reverse();
        return {
          total,
          returned: Math.min(limit, total),
          cycles: cycles
            .slice(0, limit)
            .map(({ flow, ...c }) => (includeFlow ? { ...c, flow } : c)),
        };
      }),
  );

  server.registerTool(
    "flo_get_symptom_patterns",
    {
      title: "Symptom and mood patterns",
      description:
        "Finds which logged symptoms, moods, discharge types etc. cluster in which cycle phase, " +
        "e.g. 'headaches are logged 3× as often per day in the luteal phase'. Uses complete " +
        "cycles only and compares per-day rates, since phases differ in length.",
      inputSchema: z.object({
        category: z
          .string()
          .max(64)
          .optional()
          .describe(
            "Only this Flo category, e.g. Symptom, Mood, Fluid. See flo_get_data_overview.",
          ),
        from: DayInput.optional(),
        to: DayInput.optional(),
        minOccurrences: z.number().int().min(1).max(1000).default(3),
        limit: z.number().int().min(1).max(100).default(25),
      }),
      outputSchema: PatternsOutput,
      annotations: { title: "Symptom and mood patterns", ...READ_ONLY },
    },
    (args) =>
      withData(({ data }) => ({
        ...symptomPatterns(data, buildCycles(data.periods), args),
        disclaimer: DISCLAIMER,
      })),
  );

  server.registerTool(
    "flo_search_logs",
    {
      title: "Search daily logs",
      description:
        "Daily logs (symptoms, moods, discharge, tests, sex drive, …) filtered by category, " +
        "text and date range, each placed in its cycle (cycle day, phase, days before next " +
        "period). Oldest first, paginated with offset.",
      inputSchema: z.object({
        category: z.string().max(64).optional().describe("Exact Flo category, e.g. Symptom."),
        query: z
          .string()
          .max(100)
          .optional()
          .describe("Case-insensitive text matched against the label and Flo's raw name."),
        from: DayInput.optional(),
        to: DayInput.optional(),
        limit: z.number().int().min(1).max(500).default(100),
        offset: z.number().int().min(0).default(0),
      }),
      outputSchema: SearchLogsOutput,
      annotations: { title: "Search daily logs", ...READ_ONLY },
    },
    ({ category, query, from, to, limit, offset }) =>
      withData(({ data }) => {
        const cycles = buildCycles(data.periods);
        const q = query?.toLowerCase();
        const cat = category?.toLowerCase();
        const matches = data.events.filter(
          (e) =>
            (!cat || e.category.toLowerCase() === cat) &&
            (!q || e.label.toLowerCase().includes(q) || e.subcategory.toLowerCase().includes(q)) &&
            (!from || e.date >= from) &&
            (!to || e.date <= to),
        );
        const page = matches.slice(offset, offset + limit).map((e) => {
          const at = locateDay(cycles, e.date);
          return {
            ...e,
            cycleDay: at?.cycleDay ?? null,
            phase: at?.phase ?? null,
            daysBeforeNextPeriod: at?.daysBeforeNextPeriod ?? null,
          };
        });
        const next = offset + page.length;
        return {
          total: matches.length,
          returned: page.length,
          nextOffset: next < matches.length ? next : null,
          logs: page,
        };
      }),
  );

  if (includeNotes) {
    server.registerTool(
      "flo_search_notes",
      {
        title: "Search notes",
        description:
          "Free-text notes the person wrote in Flo, optionally filtered by text and date. " +
          "These can be very personal: quote them only when relevant to the question.",
        inputSchema: z.object({
          query: z.string().max(100).optional().describe("Case-insensitive text to look for."),
          from: DayInput.optional(),
          to: DayInput.optional(),
          limit: z.number().int().min(1).max(200).default(50),
        }),
        outputSchema: SearchNotesOutput,
        annotations: { title: "Search notes", ...READ_ONLY },
      },
      ({ query, from, to, limit }) =>
        withData(({ data }) => {
          const cycles = buildCycles(data.periods);
          const q = query?.toLowerCase();
          const matches = data.notes.filter(
            (n) =>
              (!q || n.text.toLowerCase().includes(q)) &&
              (!from || n.date >= from) &&
              (!to || n.date <= to),
          );
          return {
            total: matches.length,
            returned: Math.min(limit, matches.length),
            notes: matches
              .slice(0, limit)
              .map((n) => ({ ...n, cycleDay: locateDay(cycles, n.date)?.cycleDay ?? null })),
          };
        }),
    );
  }

  const overview = (loaded: Loaded) => {
    const { data } = loaded;
    const byCategory = new Map<string, Map<string, number>>();
    for (const e of data.events) {
      const labels = byCategory.get(e.category) ?? new Map<string, number>();
      labels.set(e.label, (labels.get(e.label) ?? 0) + 1);
      byCategory.set(e.category, labels);
    }
    const firstCandidates = [data.periods[0]?.start, data.events[0]?.date].filter(
      (d): d is string => Boolean(d),
    );
    return {
      source: {
        kind: loaded.kind,
        file: loaded.file,
        sizeBytes: loaded.sizeBytes,
        modified: loaded.modified,
        eventsLayout: data.meta.eventsLayout,
      },
      coverage: {
        firstDay: firstCandidates.sort()[0] ?? null,
        lastDay: lastLoggedDay(data),
        periods: data.periods.length,
        logs: data.events.length,
        notes: includeNotes ? data.notes.length : null,
      },
      categories: [...byCategory.entries()]
        .map(([category, labels]) => ({
          category,
          count: [...labels.values()].reduce((a, b) => a + b, 0),
          topLabels: [...labels.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10)
            .map(([label, count]) => ({ label, count })),
        }))
        .sort((a, b) => b.count - a.count),
      skipped: data.meta.skipped,
    };
  };

  server.registerTool(
    "flo_get_data_overview",
    {
      title: "Data overview",
      description:
        "What is in the loaded Flo export: date coverage, number of periods and logs, the " +
        "categories and most common entries logged, and anything the parser had to skip.",
      inputSchema: z.object({}),
      outputSchema: OverviewOutput,
      annotations: { title: "Data overview", ...READ_ONLY },
    },
    () => withData(overview),
  );

  // --- Resources ---------------------------------------------------------------------

  const cacheHint = { ttlMs: 60_000, cacheScope: "private" as const };

  server.registerResource(
    "overview",
    "flo://overview",
    {
      title: "Flo export overview",
      description: "Coverage and contents of the loaded Flo export.",
      mimeType: "application/json",
      cacheHint,
    },
    async (uri) => {
      const loaded = await source.load();
      return {
        contents: [
          { uri: uri.href, mimeType: "application/json", text: JSON.stringify(overview(loaded)) },
        ],
      };
    },
  );

  server.registerResource(
    "today",
    "flo://status/today",
    {
      title: "Cycle status today",
      description:
        "Today's cycle day, phase and next-period estimate. Attach it to give an assistant " +
        "cycle context for a conversation.",
      mimeType: "application/json",
      cacheHint,
    },
    async (uri) => {
      const { data } = await source.load();
      const status = { ...cycleStatus(data, source.today()), disclaimer: DISCLAIMER };
      return {
        contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(status) }],
      };
    },
  );

  // --- Prompts -----------------------------------------------------------------------

  const user = (text: string) => ({
    messages: [{ role: "user" as const, content: { type: "text" as const, text } }],
  });

  server.registerPrompt(
    "cycle_aware_checkin",
    {
      title: "Cycle-aware check-in",
      description:
        "A short daily check-in that takes the current cycle phase into account for energy, " +
        "training, food, mood or work planning.",
      argsSchema: z.object({
        focus: z
          .string()
          .optional()
          .describe("What to focus on: energy, training, nutrition, mood, work or anything else."),
      }),
    },
    ({ focus }) =>
      user(
        `Call flo_get_cycle_status for today, then give me a short check-in${
          focus ? ` focused on ${focus}` : ""
        }.\n\n` +
          "- Open with one line: cycle day, phase, and when my next period is expected.\n" +
          "- Then 2–4 practical, specific suggestions for today that fit this phase.\n" +
          "- Treat the phase as context, not an explanation for how I feel. Do not attribute my " +
          "mood to hormones unless I bring it up.\n" +
          "- If the result is projected, late or low-confidence, say so in one plain sentence.\n" +
          "- Warm, direct, no lecturing. Not medical advice.",
      ),
  );

  server.registerPrompt(
    "doctor_visit_brief",
    {
      title: "Brief for a doctor's visit",
      description:
        "A one-page, clinician-friendly summary of cycles and symptoms to bring to a " +
        "gynecologist or GP appointment.",
      argsSchema: z.object({
        months: z.string().optional().describe("How many months back to cover. Default 12."),
        concern: z.string().optional().describe("What the visit is about, if anything specific."),
      }),
    },
    ({ months, concern }) => {
      const m = Number.parseInt(months ?? "12", 10);
      const span = Number.isFinite(m) && m > 0 && m <= 120 ? m : 12;
      const from = addDays(source.today(), -Math.round(span * 30.44));
      return user(
        `Prepare a one-page brief for a doctor's appointment covering my last ${span} months.\n` +
          `${concern ? `The visit is about: ${concern}.\n` : ""}\n` +
          `Use flo_get_cycle_stats, flo_list_cycles and flo_get_symptom_patterns with from=${from}.\n\n` +
          "Structure:\n" +
          "1. Cycle summary: median and range of cycle length, period length, regularity, with " +
          "the FIGO reference comparison as given by the tool.\n" +
          "2. Notable cycles: unusually short/long cycles or long periods, with dates.\n" +
          "3. Symptoms: the most frequent ones and when in the cycle they happen.\n" +
          "4. Questions I could ask the doctor (3–5).\n\n" +
          "Neutral, factual, concise. Do not diagnose. Note that the data is self-logged.",
      );
    },
  );

  server.registerPrompt(
    "symptom_pattern_review",
    {
      title: "Review my symptom patterns",
      description: "Explains the strongest links between logged symptoms/moods and cycle phases.",
    },
    () =>
      user(
        "Call flo_get_symptom_patterns and explain the 5 strongest patterns in plain language " +
          "(what, when in the cycle, how consistent). Then suggest how I could plan around the " +
          "predictable ones, and mention the tool's caveats in one line. Not medical advice.",
      ),
  );

  return server;
}
