/**
 * The tools, independent of any transport. The MCP server registers them, and
 * the website runs the very same functions in the browser, so both always
 * give the same answers.
 *
 * Nothing here may import Node built-ins: this module is bundled for browsers.
 */

import * as z from "zod/v4";
import {
  buildCycles,
  cycleStats,
  cycleStatus,
  lastLoggedDay,
  locateDay,
} from "./analysis/cycles.js";
import type { Day } from "./analysis/dates.js";
import { forecastPeriods, MAX_FORECAST } from "./analysis/forecast.js";
import { symptomPatterns } from "./analysis/patterns.js";
import type { FloData } from "./flo/types.js";
import {
  CycleStatsOutput,
  CycleStatusOutput,
  DayInput,
  ForecastOutput,
  ListCyclesOutput,
  OverviewOutput,
  PatternsOutput,
  SearchLogsOutput,
  SearchNotesOutput,
} from "./schemas.js";

export const DISCLAIMER =
  "Calendar-based estimates from logged data. Not medical advice, not a diagnosis, and never " +
  "a method of contraception.";

export const INSTRUCTIONS = `\
These tools read the person's own Flo period-tracker data export. They are read-only.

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

/** What a tool runs against. */
export interface ToolContext {
  data: FloData;
  today: Day;
  includeNotes: boolean;
  source: {
    kind: "export" | "demo" | "journal";
    file: string | null;
    sizeBytes: number | null;
    modified: string | null;
  };
  /** The journal of periods, symptoms and moods logged through the assistant, if any. */
  journal?: { file: string | null; entries: number };
}

export interface ToolDef<I extends z.ZodObject = z.ZodObject, O extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  inputSchema: I;
  outputSchema: O;
  /** Only offered when notes are enabled. */
  needsNotes?: boolean;
  run(ctx: ToolContext, args: z.output<I>): z.input<O>;
}

const tool = <I extends z.ZodObject, O extends z.ZodObject>(def: ToolDef<I, O>) =>
  def as unknown as ToolDef;

export const TOOLS: ToolDef[] = [
  tool({
    name: "flo_get_cycle_status",
    title: "Current cycle status",
    description:
      "Where the person is in their menstrual cycle on a date (default: today): cycle day, " +
      "estimated phase, whether it is the premenstrual week, and when the next period is " +
      "expected with a range. Says when the export is older than the date and the result is " +
      "projected, or when the period is late. Estimates only — not for contraception.",
    inputSchema: z.object({
      date: DayInput.optional().describe("Date to check, YYYY-MM-DD. Defaults to today."),
    }),
    outputSchema: CycleStatusOutput,
    run: ({ data, today }, { date }) => ({
      ...cycleStatus(data, date ?? today),
      disclaimer: DISCLAIMER,
    }),
  }),

  tool({
    name: "flo_forecast_periods",
    title: "Upcoming periods",
    description:
      "Expected start dates of the next few periods, each with a likely range that widens " +
      "further ahead, plus the premenstrual week before each. Use for planning trips, events " +
      "and workouts around the cycle. Calendar estimates only — never for contraception.",
    inputSchema: z.object({
      count: z
        .number()
        .int()
        .min(1)
        .max(MAX_FORECAST)
        .default(6)
        .describe("How many upcoming periods to forecast."),
    }),
    outputSchema: ForecastOutput,
    run: ({ data, today }, { count }) => ({
      ...forecastPeriods(data, today, count),
      disclaimer: DISCLAIMER,
    }),
  }),

  tool({
    name: "flo_get_cycle_stats",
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
        .describe("Use only the most recent N complete cycles. Default 12; ignored with from/to."),
      from: DayInput.optional().describe("Only cycles starting on or after this date."),
      to: DayInput.optional().describe("Only cycles starting on or before this date."),
    }),
    outputSchema: CycleStatsOutput,
    run: ({ data }, { last, from, to }) => {
      const useRange = Boolean(from || to);
      const stats = cycleStats(buildCycles(data.periods), {
        from,
        to,
        last: useRange ? undefined : (last ?? 12),
      });
      return { ...stats, disclaimer: DISCLAIMER };
    },
  }),

  tool({
    name: "flo_list_cycles",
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
    run: ({ data }, { from, to, limit, order, includeFlow }) => {
      let cycles = buildCycles(data.periods).filter(
        (c) => (!from || c.start >= from) && (!to || c.start <= to),
      );
      const total = cycles.length;
      if (order === "newest") cycles = cycles.reverse();
      return {
        total,
        returned: Math.min(limit, total),
        cycles: cycles.slice(0, limit).map(({ flow, ...c }) => (includeFlow ? { ...c, flow } : c)),
      };
    },
  }),

  tool({
    name: "flo_get_symptom_patterns",
    title: "Symptom and mood patterns",
    description:
      "Finds which logged symptoms, moods, discharge types etc. cluster in which cycle phase or " +
      "in the 7 days before a period, e.g. 'headaches are logged 3× as often per day in the " +
      "week before a period'. Uses complete cycles only and compares per-day rates, since " +
      "phases differ in length.",
    inputSchema: z.object({
      category: z
        .string()
        .max(64)
        .optional()
        .describe("Only this Flo category, e.g. Symptom, Mood, Fluid. See flo_get_data_overview."),
      from: DayInput.optional(),
      to: DayInput.optional(),
      minOccurrences: z.number().int().min(1).max(1000).default(3),
      limit: z.number().int().min(1).max(100).default(25),
    }),
    outputSchema: PatternsOutput,
    run: ({ data }, args) => ({
      ...symptomPatterns(data, buildCycles(data.periods), args),
      disclaimer: DISCLAIMER,
    }),
  }),

  tool({
    name: "flo_search_logs",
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
    run: ({ data }, { category, query, from, to, limit, offset }) => {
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
    },
  }),

  tool({
    name: "flo_search_notes",
    title: "Search notes",
    description:
      "Free-text notes the person wrote in Flo, optionally filtered by text and date. " +
      "These can be very personal: quote them only when relevant to the question.",
    needsNotes: true,
    inputSchema: z.object({
      query: z.string().max(100).optional().describe("Case-insensitive text to look for."),
      from: DayInput.optional(),
      to: DayInput.optional(),
      limit: z.number().int().min(1).max(200).default(50),
    }),
    outputSchema: SearchNotesOutput,
    run: ({ data }, { query, from, to, limit }) => {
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
    },
  }),

  tool({
    name: "flo_get_data_overview",
    title: "Data overview",
    description:
      "What is in the loaded Flo export: date coverage, number of periods and logs, the " +
      "categories and most common entries logged, and anything the parser had to skip.",
    inputSchema: z.object({}),
    outputSchema: OverviewOutput,
    run: (ctx) => overview(ctx),
  }),
];

export function overview({ data, source, includeNotes, journal }: ToolContext) {
  const byCategory = new Map<string, Map<string, number>>();
  for (const e of data.events) {
    const labels = byCategory.get(e.category) ?? new Map<string, number>();
    labels.set(e.label, (labels.get(e.label) ?? 0) + 1);
    byCategory.set(e.category, labels);
  }
  const firstCandidates = [data.periods[0]?.start, data.events[0]?.date].filter((d): d is string =>
    Boolean(d),
  );
  return {
    source: { ...source, eventsLayout: data.meta.eventsLayout },
    journal: journal ?? null,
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
}

/** The tools on offer for a given notes setting, in a stable order. */
export const toolsFor = (includeNotes: boolean) =>
  TOOLS.filter((t) => includeNotes || !t.needsNotes);

/**
 * Validates arguments and runs a tool. Throws a readable error for unknown
 * tools or invalid arguments; used by the website's chat.
 */
export function runTool(ctx: ToolContext, name: string, rawArgs: unknown) {
  const def = toolsFor(ctx.includeNotes).find((t) => t.name === name);
  if (!def) throw new Error(`Unknown tool: ${name}`);
  const parsed = def.inputSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    throw new Error(
      `Invalid arguments for ${name}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }
  return def.run(ctx, parsed.data);
}
