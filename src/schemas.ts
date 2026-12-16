/**
 * Zod schemas for tool inputs and outputs. Output schemas are advertised to
 * clients as JSON Schema and the SDK checks every result against them.
 */

import * as z from "zod/v4";
import { isDay } from "./analysis/dates.js";

export const DayInput = z
  .string()
  .refine(isDay, { message: "Use a calendar date in YYYY-MM-DD format, e.g. 2026-03-14." })
  .describe("Calendar date, YYYY-MM-DD.");

const Day = z.string().describe("Calendar date, YYYY-MM-DD.");
const PhaseEnum = z.enum(["menstrual", "follicular", "ovulatory", "luteal"]);
const Flow = z.enum(["spotting", "light", "medium", "heavy"]).nullable();
const Confidence = z.enum(["none", "low", "medium", "high"]);

export const Disclaimer = z
  .string()
  .describe("Shown with every result: estimates are calendar-based, not medical advice.");

export const CycleStatusOutput = z.object({
  date: Day,
  dataCoversUntil: Day.nullable(),
  basis: z
    .enum(["logged", "late", "projected", "unavailable"])
    .describe(
      "logged: from logged periods. late: data is current and the period is overdue. " +
        "projected: the export is older than this date, estimate from typical cycle length.",
    ),
  cycleStart: Day.nullable(),
  cycleDay: z.number().int().nullable(),
  phase: PhaseEnum.nullable(),
  phaseDay: z.number().int().nullable(),
  premenstrual: z.boolean().nullable().describe("Within the last 7 days before the next period."),
  typicalCycleLength: z.number().int().nullable(),
  nextPeriod: z
    .object({ expected: Day, earliest: Day, latest: Day, inDays: z.number().int() })
    .nullable(),
  estimatedOvulation: Day.nullable(),
  daysLate: z.number().int().nullable(),
  confidence: Confidence,
  notes: z.array(z.string()),
  disclaimer: Disclaimer,
});

export const ForecastOutput = z.object({
  asOf: Day,
  dataCoversUntil: Day.nullable(),
  typicalCycleLength: z.number().int().nullable(),
  confidence: Confidence,
  periods: z.array(
    z.object({
      n: z.number().int().describe("1 = the next period."),
      expected: Day,
      earliest: Day,
      latest: Day,
      lengthDays: z.number().int().describe("Typical period length."),
      premenstrualFrom: Day.describe("Start of the 7 days before the expected date."),
    }),
  ),
  notes: z.array(z.string()),
  disclaimer: Disclaimer,
});

export const CycleStatsOutput = z.object({
  cyclesConsidered: z.number().int(),
  cyclesExcluded: z.array(
    z.object({
      start: Day,
      reason: z.enum(["pregnancy", "shorter_than_15_days", "longer_than_90_days", "ongoing"]),
    }),
  ),
  from: Day.nullable(),
  to: Day.nullable(),
  cycleLength: z.object({
    mean: z.number().nullable(),
    median: z.number().nullable(),
    stdev: z.number().nullable(),
    shortest: z.number().nullable(),
    longest: z.number().nullable(),
    variation: z.number().nullable(),
  }),
  periodLength: z.object({
    mean: z.number().nullable(),
    median: z.number().nullable(),
    longest: z.number().nullable(),
  }),
  reference: z.object({
    frequency: z.enum(["frequent", "normal", "infrequent", "unknown"]),
    regularity: z.enum(["regular", "borderline", "irregular", "unknown"]),
    periodDuration: z.enum(["normal", "prolonged", "unknown"]),
    notes: z.array(z.string()),
  }),
  confidence: z.enum(["low", "medium", "high"]),
  disclaimer: Disclaimer,
});

export const CycleOutput = z.object({
  number: z.number().int(),
  start: Day,
  end: Day.nullable(),
  lengthDays: z.number().int().nullable(),
  periodEnd: Day,
  periodLengthDays: z.number().int(),
  pregnant: z.boolean(),
  excludedFromStats: z.string().nullable(),
  flow: z.array(Flow).optional(),
});

export const ListCyclesOutput = z.object({
  total: z.number().int(),
  returned: z.number().int(),
  cycles: z.array(CycleOutput),
});

const PhaseCount = z.object({ count: z.number().int(), ratio: z.number().nullable() });

export const PatternsOutput = z.object({
  cyclesAnalysed: z.number().int(),
  from: Day.nullable(),
  to: Day.nullable(),
  patterns: z.array(
    z.object({
      category: z.string(),
      label: z.string(),
      occurrences: z.number().int(),
      cyclesWithLog: z.number().int(),
      shareOfCycles: z.number(),
      medianCycleDay: z.number().nullable(),
      medianDaysBeforePeriod: z.number().nullable(),
      byPhase: z.object({
        menstrual: PhaseCount,
        follicular: PhaseCount,
        ovulatory: PhaseCount,
        luteal: PhaseCount,
      }),
      peakPhase: PhaseEnum.nullable(),
      premenstrualShare: z.number(),
      premenstrualRatio: z.number().nullable(),
      summary: z.string(),
    }),
  ),
  notes: z.array(z.string()),
  disclaimer: Disclaimer,
});

export const SearchLogsOutput = z.object({
  total: z.number().int(),
  returned: z.number().int(),
  nextOffset: z.number().int().nullable(),
  logs: z.array(
    z.object({
      date: Day,
      category: z.string(),
      subcategory: z.string(),
      label: z.string(),
      value: z.union([z.number(), z.string()]).optional(),
      cycleDay: z.number().int().nullable(),
      phase: PhaseEnum.nullable(),
      daysBeforeNextPeriod: z.number().int().nullable(),
    }),
  ),
});

export const SearchNotesOutput = z.object({
  total: z.number().int(),
  returned: z.number().int(),
  notes: z.array(z.object({ date: Day, text: z.string(), cycleDay: z.number().int().nullable() })),
});

export const OverviewOutput = z.object({
  source: z.object({
    kind: z.enum(["export", "demo", "journal"]),
    file: z.string().nullable(),
    sizeBytes: z.number().int().nullable(),
    modified: z.string().nullable(),
    eventsLayout: z.string(),
  }),
  journal: z
    .object({ file: z.string().nullable(), entries: z.number().int() })
    .nullable()
    .describe("What was logged through the assistant, merged over the export. null if unused."),
  coverage: z.object({
    firstDay: Day.nullable(),
    lastDay: Day.nullable(),
    periods: z.number().int(),
    logs: z.number().int(),
    notes: z.number().int().nullable().describe("null when notes are disabled by config."),
  }),
  categories: z.array(
    z.object({
      category: z.string(),
      count: z.number().int(),
      topLabels: z.array(z.object({ label: z.string(), count: z.number().int() })),
    }),
  ),
  skipped: z.record(z.string(), z.number().int()),
});
