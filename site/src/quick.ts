/**
 * Offline answers: no model, no network. Routes a question to one of the MCP
 * tools by keywords, runs it in the browser and phrases the result.
 *
 * It only knows a handful of question shapes. Anything else gets a pointer to
 * the suggested questions or to connecting Claude.
 */

import type { CycleStats, CycleStatus } from "../../src/analysis/cycles.js";
import type { PatternReport } from "../../src/analysis/patterns.js";
import { runTool, type ToolContext } from "../../src/tools.js";

export interface QuickAnswer {
  /** Tool calls made, shown as a trace, e.g. `flo_get_cycle_status {}`. */
  calls: string[];
  /** Answer in the small markdown subset that render.ts understands. */
  text: string;
}

type Intent = "status" | "patterns" | "stats" | "doctor" | "overview";

const INTENTS: [Intent, RegExp][] = [
  ["doctor", /\b(doctor|gyn|gp|appointment|visit|clinician|brief)\b/i],
  ["stats", /\b(regular|irregular|average|stats?|statistics|how long|length|normal)\b/i],
  [
    "patterns",
    /\b(pattern|symptoms?|headaches?|cramps?|mood|moods|acne|bloat\w*|tired|fatigue|breasts?|pms|irritat\w*|swings?|when do)\b/i,
  ],
  ["overview", /\b(what data|overview|what's in|what is in|logged|export contain)\b/i],
  ["status", /\b(today|now|where|phase|next|period|due|late|when|cycle day|ovulat\w*)\b/i],
];

export function detectIntent(question: string): Intent | null {
  for (const [intent, re] of INTENTS) if (re.test(question)) return intent;
  return null;
}

const fmt = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

const plural = (n: number, word: string) => `${n} ${word}${Math.abs(n) === 1 ? "" : "s"}`;

export function describeStatus(s: CycleStatus): string {
  if (s.basis === "unavailable" || s.cycleDay === null) {
    return s.notes[0] ?? "There is not enough logged data to place this date in a cycle.";
  }
  if (s.basis === "late") {
    return [
      `You're on **day ${s.cycleDay}** of your cycle and your period is **${plural(s.daysLate ?? 0, "day")} later** than expected.`,
      ...s.notes.slice(1),
    ].join(" ");
  }
  const lines: string[] = [];
  const phase = s.phase ? `the **${s.phase} phase**` : "an unknown phase";
  lines.push(`You're on **day ${s.cycleDay}** of your cycle, in ${phase}.`);
  if (s.nextPeriod) {
    const { expected, earliest, latest, inDays } = s.nextPeriod;
    const when =
      inDays > 0
        ? `in ${plural(inDays, "day")}`
        : inDays === 0
          ? "today"
          : `${plural(-inDays, "day")} ago`;
    lines.push(
      `Next period expected **${fmt(expected)}** (${when}; likely between ${fmt(earliest)} and ${fmt(latest)}).`,
    );
  }
  if (s.premenstrual) lines.push("That puts you in the premenstrual week.");
  if (s.basis === "projected") {
    lines.push(`_This is a projection: ${s.notes[0] ?? "the export is older than today."}_`);
  } else if (s.confidence === "low") {
    lines.push("_Low confidence: there are only a few complete cycles to go on._");
  }
  return lines.join(" ");
}

export function describeStats(s: CycleStats): string {
  if (s.cyclesConsidered === 0 || s.cycleLength.median === null) {
    return "There are no complete cycles in this data yet, so there is nothing to average.";
  }
  const { median, shortest, longest, variation } = s.cycleLength;
  const lines = [
    `Over your last ${plural(s.cyclesConsidered, "complete cycle")}, the median length is **${median} days** (shortest ${shortest}, longest ${longest}).`,
  ];
  if (s.periodLength.median !== null) {
    lines.push(`Periods last about **${s.periodLength.median} days**.`);
  }
  const reg = {
    regular: "regular",
    borderline: "at the edge of regular",
    irregular: "irregular",
    unknown: "not yet classifiable",
  }[s.reference.regularity];
  const freq = {
    normal: "within the typical 24–38 day range",
    frequent: "shorter than the typical 24–38 days",
    infrequent: "longer than the typical 24–38 days",
    unknown: "",
  }[s.reference.frequency];
  if (s.reference.regularity !== "unknown") {
    lines.push(
      `By FIGO 2018 adult reference ranges that is ${reg} (a ${variation}-day spread)${freq ? `, ${freq}` : ""}.`,
    );
  }
  if (s.cyclesExcluded.some((c) => c.reason !== "ongoing")) {
    const n = s.cyclesExcluded.filter((c) => c.reason !== "ongoing").length;
    lines.push(`${plural(n, "cycle")} left out as likely logging gaps or pregnancy.`);
  }
  return lines.join(" ");
}

export function describePatterns(r: PatternReport, question = ""): string {
  if (r.patterns.length === 0) {
    return r.cyclesAnalysed < 3
      ? "There are fewer than 3 complete cycles with logs, too few to see patterns."
      : "Nothing has been logged often enough to show a pattern.";
  }
  const q = question.toLowerCase();
  const asked = r.patterns.filter((p) => {
    const label = p.label.toLowerCase();
    const stem = label.replace(/s$/, "").split(" ")[0] ?? label;
    return stem.length > 2 && q.includes(stem);
  });
  const chosen = asked.length > 0 ? asked : r.patterns.slice(0, 5);
  const intro =
    asked.length > 0
      ? `Across ${plural(r.cyclesAnalysed, "complete cycle")}:`
      : `The clearest patterns across ${plural(r.cyclesAnalysed, "complete cycle")}:`;
  return [intro, ...chosen.map((p) => `- ${p.summary}`)].join("\n");
}

function call(ctx: ToolContext, name: string, args: Record<string, unknown>, calls: string[]) {
  calls.push(`${name} ${JSON.stringify(args)}`);
  return runTool(ctx, name, args) as unknown;
}

export function quickAnswer(ctx: ToolContext, question: string): QuickAnswer {
  const calls: string[] = [];
  const intent = detectIntent(question);
  switch (intent) {
    case "status": {
      const s = call(ctx, "flo_get_cycle_status", {}, calls) as CycleStatus;
      return { calls, text: describeStatus(s) };
    }
    case "stats": {
      const s = call(ctx, "flo_get_cycle_stats", {}, calls) as CycleStats;
      return { calls, text: describeStats(s) };
    }
    case "patterns": {
      const r = call(ctx, "flo_get_symptom_patterns", {}, calls) as PatternReport;
      return { calls, text: describePatterns(r, question) };
    }
    case "overview": {
      const o = call(ctx, "flo_get_data_overview", {}, calls) as {
        coverage: {
          firstDay: string | null;
          lastDay: string | null;
          periods: number;
          logs: number;
        };
        categories: { category: string; count: number }[];
      };
      const { firstDay, lastDay, periods, logs } = o.coverage;
      const cats = o.categories
        .slice(0, 5)
        .map((c) => `${c.category} (${c.count})`)
        .join(", ");
      return {
        calls,
        text:
          firstDay && lastDay
            ? `The data runs from **${fmt(firstDay)}** to **${fmt(lastDay)}**: ${plural(periods, "period")} and ${plural(logs, "daily log")}. Most logged: ${cats || "nothing yet"}.`
            : "This export is empty.",
      };
    }
    case "doctor": {
      const stats = call(ctx, "flo_get_cycle_stats", {}, calls) as CycleStats;
      const patterns = call(ctx, "flo_get_symptom_patterns", { limit: 4 }, calls) as PatternReport;
      return {
        calls,
        text: [
          "**For your appointment**",
          describeStats(stats),
          "",
          describePatterns(patterns),
          "",
          "With Claude connected, ask for the full one-page brief with questions to bring.",
        ].join("\n"),
      };
    }
    default:
      return {
        calls,
        text:
          "Offline, I can answer where you are in your cycle, whether it's regular, when symptoms " +
          "cluster, and what's in the data. Try one of the suggestions, or connect Claude to ask " +
          "anything.",
      };
  }
}
