/**
 * Symptom/mood patterns across the cycle: which logs cluster in which phase.
 *
 * For each log type we compare how often it is logged per day in each phase
 * with how often it is logged per day overall. A ratio of 2.5 for `luteal`
 * means "logged 2.5× as often per day in the luteal phase as on an average
 * day". Phases have very different lengths, so raw counts alone would
 * mislead (the luteal phase is ~3× longer than the ovulatory one).
 */

import type { FloData } from "../flo/types.js";
import { type Cycle, median, type Phase, phaseRanges } from "./cycles.js";
import { addDays, type Day, diffDays, maxDay, minDay } from "./dates.js";

const PHASES: Phase[] = ["menstrual", "follicular", "ovulatory", "luteal"];
/** Categories that describe bleeding itself, not something felt. */
const SKIP_CATEGORIES = /^(period|menstrual_?flow|flow)$/i;

export interface PatternOptions {
  from?: Day;
  to?: Day;
  /** Case-insensitive category filter, e.g. `Symptom` or `Mood`. */
  category?: string;
  minOccurrences?: number;
  limit?: number;
}

export interface Pattern {
  category: string;
  label: string;
  occurrences: number;
  /** Share of analysed cycles in which this was logged at least once. */
  cyclesWithLog: number;
  shareOfCycles: number;
  medianCycleDay: number | null;
  /** Median days before the next period started (1 = the day before). */
  medianDaysBeforePeriod: number | null;
  byPhase: Record<Phase, { count: number; ratio: number | null }>;
  peakPhase: Phase | null;
  /** Share of occurrences in the 7 days before a period. */
  premenstrualShare: number;
  /** Per-day rate in the 7 days before a period, relative to an average day. */
  premenstrualRatio: number | null;
  summary: string;
}

export interface PatternReport {
  cyclesAnalysed: number;
  from: Day | null;
  to: Day | null;
  patterns: Pattern[];
  notes: string[];
}

const round2 = (x: number) => Math.round(x * 100) / 100;

function phaseAt(ranges: Record<Phase, [number, number]>, cycleDay: number): Phase {
  return PHASES.find((p) => cycleDay >= ranges[p][0] && cycleDay <= ranges[p][1]) ?? "luteal";
}

export function symptomPatterns(
  data: FloData,
  cycles: Cycle[],
  opts: PatternOptions = {},
): PatternReport {
  const minOccurrences = opts.minOccurrences ?? 3;
  const analysed = cycles.filter(
    (c) =>
      c.excludedFromStats === null &&
      (!opts.from || (c.end as Day) >= opts.from) &&
      (!opts.to || c.start <= opts.to),
  );

  // Days per phase across the analysed cycles, counting only days inside the
  // requested window, so per-day rates stay comparable when from/to cut a cycle.
  const phaseDays: Record<Phase, number> = { menstrual: 0, follicular: 0, ovulatory: 0, luteal: 0 };
  let premenstrualDays = 0;
  for (const c of analysed) {
    const length = c.lengthDays as number;
    const r = phaseRanges(length, c.periodLengthDays);
    for (let d = 1; d <= length; d++) {
      const date = addDays(c.start, d - 1);
      if ((opts.from && date < opts.from) || (opts.to && date > opts.to)) continue;
      phaseDays[phaseAt(r, d)]++;
      if (length - d + 1 <= 7) premenstrualDays++;
    }
  }
  const totalDays = PHASES.reduce((a, p) => a + phaseDays[p], 0);

  type Acc = {
    category: string;
    label: string;
    cycleDays: number[];
    daysBefore: number[];
    cycles: Set<number>;
    byPhase: Record<Phase, number>;
  };
  const acc = new Map<string, Acc>();
  const categoryFilter = opts.category?.toLowerCase();

  let ci = 0;
  for (const e of data.events) {
    if (SKIP_CATEGORIES.test(e.category)) continue;
    if (categoryFilter && e.category.toLowerCase() !== categoryFilter) continue;
    if ((opts.from && e.date < opts.from) || (opts.to && e.date > opts.to)) continue;
    // Events are sorted by date, as are cycles: walk them together.
    while (ci < analysed.length && (analysed[ci]?.end as Day) < e.date) ci++;
    const c = analysed[ci];
    if (!c || e.date < c.start) continue;

    const cycleDay = diffDays(c.start, e.date) + 1;
    const length = c.lengthDays as number;
    const r = phaseRanges(length, c.periodLengthDays);
    const phase = phaseAt(r, cycleDay);

    const key = `${e.category}\u0000${e.label}`;
    let a = acc.get(key);
    if (!a) {
      a = {
        category: e.category,
        label: e.label,
        cycleDays: [],
        daysBefore: [],
        cycles: new Set(),
        byPhase: { menstrual: 0, follicular: 0, ovulatory: 0, luteal: 0 },
      };
      acc.set(key, a);
    }
    a.cycleDays.push(cycleDay);
    a.daysBefore.push(length - cycleDay + 1);
    a.cycles.add(c.number);
    a.byPhase[phase]++;
  }

  const patterns: Pattern[] = [];
  for (const a of acc.values()) {
    const occurrences = a.cycleDays.length;
    if (occurrences < minOccurrences) continue;
    const overallRate = occurrences / totalDays;
    const byPhase = {} as Pattern["byPhase"];
    let peak: Phase | null = null;
    let peakRatio = 0;
    for (const p of PHASES) {
      const ratio = phaseDays[p] > 0 ? a.byPhase[p] / phaseDays[p] / overallRate : null;
      byPhase[p] = { count: a.byPhase[p], ratio: ratio === null ? null : round2(ratio) };
      if (ratio !== null && ratio > peakRatio) {
        peakRatio = ratio;
        peak = p;
      }
    }
    const premenstrual = a.daysBefore.filter((d) => d >= 1 && d <= 7).length;
    const premenstrualShare = round2(premenstrual / occurrences);
    const premenstrualRatio =
      premenstrualDays > 0 ? premenstrual / premenstrualDays / overallRate : null;
    const shareOfCycles = round2(a.cycles.size / analysed.length);
    const pct = Math.round(shareOfCycles * 100);
    let summary = `${a.label}: logged in ${pct}% of cycles, with no strong link to one phase.`;
    if (premenstrualRatio !== null && premenstrualRatio >= 1.5 && premenstrualRatio >= peakRatio) {
      summary = `${a.label}: logged in ${pct}% of cycles, ${premenstrualRatio.toFixed(1)}× more often per day in the 7 days before a period than on an average day.`;
    } else if (peak && peakRatio >= 1.5) {
      summary = `${a.label}: logged in ${pct}% of cycles, ${peakRatio.toFixed(1)}× more often per day in the ${peak} phase than on an average day.`;
    }
    patterns.push({
      category: a.category,
      label: a.label,
      occurrences,
      cyclesWithLog: a.cycles.size,
      shareOfCycles,
      medianCycleDay: median(a.cycleDays),
      medianDaysBeforePeriod: median(a.daysBefore),
      byPhase,
      peakPhase: peak,
      premenstrualShare,
      premenstrualRatio: premenstrualRatio === null ? null : round2(premenstrualRatio),
      summary,
    });
  }

  patterns.sort((x, y) => y.occurrences - x.occurrences || x.label.localeCompare(y.label));
  const notes: string[] = [
    "Phases are calendar estimates (ovulation assumed 14 days before the next period).",
    "Patterns describe what was logged, not what happened: days without logs count as absent.",
  ];
  if (analysed.length < 3) notes.push("Fewer than 3 complete cycles: patterns are not reliable.");

  return {
    cyclesAnalysed: analysed.length,
    from: analysed[0]
      ? opts.from
        ? maxDay(opts.from, analysed[0].start)
        : analysed[0].start
      : null,
    to: analysed.at(-1)
      ? opts.to
        ? minDay(opts.to, analysed.at(-1)?.end as Day)
        : (analysed.at(-1)?.end as Day)
      : null,
    patterns: patterns.slice(0, opts.limit ?? 25),
    notes,
  };
}
