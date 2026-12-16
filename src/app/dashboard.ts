/**
 * What the in-chat cycle card shows (MCP Apps). One shape for her and for
 * her partner, built here and drawn by app/view.ts.
 *
 * Browser-safe: no Node built-ins.
 */

import * as z from "zod/v4";
import { buildCycles, cycleStats, cycleStatus } from "../analysis/cycles.js";
import type { Day } from "../analysis/dates.js";
import { forecastPeriods } from "../analysis/forecast.js";
import type { FloData } from "../flo/types.js";
import type { PartnerStatus } from "../share/partner.js";

export const VIEW_URI = "ui://flo-export-mcp/cycle.html";

const Range = z.object({ expected: z.string(), earliest: z.string(), latest: z.string() });

export const DashboardOutput = z.object({
  mode: z.enum(["self", "partner"]),
  title: z.string(),
  headline: z.string(),
  ring: z
    .object({
      cycleDay: z.number().int(),
      cycleLength: z.number().int(),
      periodLength: z.number().int(),
      label: z.string().describe("Shown under the day number, e.g. the phase."),
    })
    .nullable(),
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
  upcoming: z.array(Range),
  wishes: z.string().nullable(),
  notes: z.array(z.string()),
  logAction: z
    .object({ tool: z.string(), label: z.string() })
    .nullable()
    .describe("The button on the card, if logging is available."),
  disclaimer: z.string(),
});

export type Dashboard = z.infer<typeof DashboardOutput>;

const PHASE_LABEL: Record<string, string> = {
  menstrual: "period",
  follicular: "follicular",
  ovulatory: "ovulatory (est.)",
  luteal: "luteal",
};

const fmt = (d: Day) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

/** ISO dates in a sentence, written the way people read them. */
const humanDates = (text: string) => text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => fmt(d));

const inWords = (n: number) => (n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);

export function selfDashboard(
  data: FloData,
  today: Day,
  opts: { canLog: boolean; disclaimer: string },
): Dashboard {
  const status = cycleStatus(data, today);
  const forecast = forecastPeriods(data, today, 3);
  const periodLength = Math.max(
    1,
    Math.round(cycleStats(buildCycles(data.periods), { last: 6 }).periodLength.median ?? 5),
  );
  const next = status.nextPeriod;
  const headline =
    status.basis === "late"
      ? `Your period is ${status.daysLate} day(s) later than expected.`
      : status.phase === "menstrual"
        ? `Day ${status.cycleDay} of your cycle, on your period.`
        : next
          ? `Next period expected ${fmt(next.expected)}, ${inWords(next.inDays)}.`
          : "Not enough logged periods to estimate yet.";
  const facts: Dashboard["facts"] = [];
  if (status.typicalCycleLength) {
    facts.push({ label: "Typical cycle", value: `${status.typicalCycleLength} days` });
  }
  if (next) {
    facts.push({ label: "Likely range", value: `${fmt(next.earliest)} – ${fmt(next.latest)}` });
  }
  if (status.premenstrual) facts.push({ label: "This week", value: "the week before" });
  facts.push({ label: "Confidence", value: status.confidence });

  return {
    mode: "self",
    title: "Your cycle",
    headline,
    ring:
      status.cycleDay && status.typicalCycleLength && status.basis !== "late"
        ? {
            cycleDay: status.cycleDay,
            cycleLength: Math.max(status.typicalCycleLength, status.cycleDay),
            periodLength,
            label: status.phase ? (PHASE_LABEL[status.phase] ?? status.phase) : "",
          }
        : null,
    facts,
    upcoming: forecast.periods.map(({ expected, earliest, latest }) => ({
      expected,
      earliest,
      latest,
    })),
    wishes: null,
    notes: status.notes,
    logAction: opts.canLog ? { tool: "flo_log_period", label: "My period started today" } : null,
    disclaimer: opts.disclaimer,
  };
}

const STATE_LABEL: Record<PartnerStatus["state"], string> = {
  period: "period",
  any_day: "due any day",
  week_before: "week before",
  between: "",
  unknown: "",
};

export function partnerDashboard(
  status: PartnerStatus,
  opts: { cycleLength: number; periodLength: number; disclaimer: string },
): Dashboard {
  const facts: Dashboard["facts"] = [];
  if (status.nextPeriod) {
    facts.push({
      label: "Next expected",
      value: `${fmt(status.nextPeriod.expected)} (${fmt(status.nextPeriod.earliest)} – ${fmt(status.nextPeriod.latest)})`,
    });
  }
  facts.push({
    label: "Based on",
    value:
      status.basis === "she_told_you"
        ? `what she told you (${status.lastKnownStart ? fmt(status.lastKnownStart) : "recently"})`
        : `the file she shared on ${fmt(status.sharedOn)}`,
  });
  return {
    mode: "partner",
    title: `${status.name}'s cycle`,
    headline: humanDates(status.headline),
    ring: status.cycleDay
      ? {
          cycleDay: status.cycleDay,
          cycleLength: Math.max(opts.cycleLength, status.cycleDay),
          periodLength: opts.periodLength,
          label: STATE_LABEL[status.state],
        }
      : null,
    facts,
    upcoming: status.upcoming,
    wishes: status.wishes,
    notes: status.guidance
      .slice(0, 1)
      .concat(status.stale ? status.guidance.slice(-1) : [])
      .map(humanDates),
    logAction: { tool: "partner_log_period_started", label: "She said it started today" },
    disclaimer: opts.disclaimer,
  };
}

/** The text copy of a card, for clients that don't show apps and for the model. */
export function dashboardText(d: Dashboard): string {
  const lines = [`${d.title}: ${d.headline}`];
  for (const f of d.facts) lines.push(`${f.label}: ${f.value}`);
  if (d.upcoming.length) {
    lines.push(`Upcoming: ${d.upcoming.map((u) => fmt(u.expected)).join(", ")}`);
  }
  if (d.wishes) lines.push(`What she says helps: ${d.wishes}`);
  lines.push(...d.notes, d.disclaimer);
  return lines.join("\n");
}
