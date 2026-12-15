/**
 * Cycle maths: building cycles from logged periods, statistics, phase
 * estimates and next-period prediction.
 *
 * Everything here is a calendar-based estimate. It is the same kind of
 * arithmetic a period app does, not a medical assessment, and it must never
 * be used as contraception. The tool descriptions and outputs say so.
 */

import type { FloData, FlowLevel, Period } from "../flo/types.js";
import { addDays, type Day, diffDays, maxDay } from "./dates.js";

/** A luteal phase of ~14 days is the textbook default used by calendar methods. */
export const ASSUMED_LUTEAL_DAYS = 14;
/** How many recent cycles feed the prediction. */
const PREDICTION_WINDOW = 6;
/** Beyond this many projected cycles the estimate is too vague to be useful. */
const MAX_PROJECTED_CYCLES = 3;
/** Data within this many days of the requested date counts as current. */
const FRESH_DATA_DAYS = 7;

export type Phase = "menstrual" | "follicular" | "ovulatory" | "luteal";

export type ExclusionReason =
  "pregnancy" | "shorter_than_15_days" | "longer_than_90_days" | "ongoing";

export interface Cycle {
  /** 1-based, oldest first. */
  number: number;
  start: Day;
  /** Last day before the next period, or null while the cycle is ongoing. */
  end: Day | null;
  lengthDays: number | null;
  periodEnd: Day;
  periodLengthDays: number;
  flow: (FlowLevel | null)[];
  pregnant: boolean;
  /** Why this cycle is left out of averages, if it is. */
  excludedFromStats: ExclusionReason | null;
}

export function buildCycles(periods: Period[]): Cycle[] {
  return periods.map((p, i) => {
    const next = periods[i + 1];
    const lengthDays = next ? diffDays(p.start, next.start) : null;
    let excluded: ExclusionReason | null = null;
    if (p.pregnant) excluded = "pregnancy";
    else if (lengthDays === null) excluded = "ongoing";
    else if (lengthDays < 15) excluded = "shorter_than_15_days";
    else if (lengthDays > 90) excluded = "longer_than_90_days";
    return {
      number: i + 1,
      start: p.start,
      end: next ? addDays(next.start, -1) : null,
      lengthDays,
      periodEnd: p.end,
      periodLengthDays: diffDays(p.start, p.end) + 1,
      flow: p.flow,
      pregnant: p.pregnant,
      excludedFromStats: excluded,
    };
  });
}

// --- Small statistics helpers -------------------------------------------------

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

export function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

/** Sample standard deviation. */
export function stdev(xs: number[]): number | null {
  const m = mean(xs);
  if (m === null || xs.length < 2) return null;
  return Math.sqrt(xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (xs.length - 1));
}

const round1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);

// --- Statistics -------------------------------------------------------------------

export interface CycleStats {
  cyclesConsidered: number;
  cyclesExcluded: { start: Day; reason: ExclusionReason }[];
  from: Day | null;
  to: Day | null;
  cycleLength: {
    mean: number | null;
    median: number | null;
    stdev: number | null;
    shortest: number | null;
    longest: number | null;
    /** Longest minus shortest; FIGO's measure of regularity. */
    variation: number | null;
  };
  periodLength: { mean: number | null; median: number | null; longest: number | null };
  /**
   * Comparison with FIGO 2018 reference ranges for adults (Munro et al.,
   * Int J Gynaecol Obstet 2018). Descriptive only — not a diagnosis.
   */
  reference: {
    frequency: "frequent" | "normal" | "infrequent" | "unknown";
    regularity: "regular" | "borderline" | "irregular" | "unknown";
    periodDuration: "normal" | "prolonged" | "unknown";
    notes: string[];
  };
  confidence: "low" | "medium" | "high";
}

export function cycleStats(cycles: Cycle[], opts: { from?: Day; to?: Day; last?: number } = {}) {
  let inRange = cycles.filter(
    (c) => (!opts.from || c.start >= opts.from) && (!opts.to || c.start <= opts.to),
  );
  if (opts.last) {
    const complete = inRange.filter((c) => c.excludedFromStats !== "ongoing");
    const keep = new Set(complete.slice(-opts.last).map((c) => c.number));
    inRange = inRange.filter((c) => keep.has(c.number));
  }
  const used = inRange.filter((c) => c.excludedFromStats === null);
  const lengths = used.map((c) => c.lengthDays as number);
  const periodLengths = inRange.filter((c) => !c.pregnant).map((c) => c.periodLengthDays);

  const med = median(lengths);
  const variation = lengths.length ? Math.max(...lengths) - Math.min(...lengths) : null;
  const longestPeriod = periodLengths.length ? Math.max(...periodLengths) : null;
  const notes: string[] = [];

  let frequency: CycleStats["reference"]["frequency"] = "unknown";
  let regularity: CycleStats["reference"]["regularity"] = "unknown";
  if (med !== null && lengths.length >= 3) {
    frequency = med < 24 ? "frequent" : med > 38 ? "infrequent" : "normal";
    if (variation !== null) {
      regularity = variation <= 7 ? "regular" : variation <= 9 ? "borderline" : "irregular";
      if (regularity === "borderline") {
        notes.push(
          "A variation of 8–9 days is within FIGO's range for ages 18–25 and 42–45, " +
            "and slightly above it for ages 26–41.",
        );
      }
    }
  } else {
    notes.push("At least 3 complete cycles are needed to compare with reference ranges.");
  }
  const periodDuration =
    longestPeriod === null ? "unknown" : longestPeriod > 8 ? "prolonged" : "normal";
  if (frequency !== "normal" && frequency !== "unknown") {
    notes.push("Typical adult cycles are 24–38 days long (FIGO 2018).");
  }
  if (periodDuration === "prolonged") {
    notes.push("At least one logged period was longer than 8 days, FIGO's upper limit.");
  }

  const stats: CycleStats = {
    cyclesConsidered: used.length,
    cyclesExcluded: inRange
      .filter((c) => c.excludedFromStats !== null)
      .map((c) => ({ start: c.start, reason: c.excludedFromStats as ExclusionReason })),
    from: inRange[0]?.start ?? null,
    to: inRange.at(-1)?.start ?? null,
    cycleLength: {
      mean: round1(mean(lengths)),
      median: med,
      stdev: round1(stdev(lengths)),
      shortest: lengths.length ? Math.min(...lengths) : null,
      longest: lengths.length ? Math.max(...lengths) : null,
      variation,
    },
    periodLength: {
      mean: round1(mean(periodLengths)),
      median: median(periodLengths),
      longest: longestPeriod,
    },
    reference: { frequency, regularity, periodDuration, notes },
    confidence: used.length >= 6 ? "high" : used.length >= 3 ? "medium" : "low",
  };
  return stats;
}

// --- Phases -----------------------------------------------------------------------

/** Estimated ovulation day of a cycle of `length` days (1-based cycle day). */
export function estimatedOvulationDay(length: number, periodLength: number): number {
  return Math.min(length, Math.max(length - ASSUMED_LUTEAL_DAYS, periodLength + 1));
}

export function phaseForCycleDay(cycleDay: number, length: number, periodLength: number): Phase {
  if (cycleDay <= periodLength) return "menstrual";
  const ov = estimatedOvulationDay(length, periodLength);
  if (cycleDay < ov - 2) return "follicular";
  if (cycleDay <= ov + 1) return "ovulatory";
  return "luteal";
}

/** Inclusive cycle-day range of each phase; a range with end < start is empty. */
export function phaseRanges(length: number, periodLength: number): Record<Phase, [number, number]> {
  const ov = estimatedOvulationDay(length, periodLength);
  const follicularEnd = Math.max(periodLength, ov - 3);
  return {
    menstrual: [1, Math.min(periodLength, length)],
    follicular: [periodLength + 1, Math.min(follicularEnd, length)],
    ovulatory: [Math.max(periodLength + 1, ov - 2), Math.min(ov + 1, length)],
    luteal: [ov + 2, length],
  };
}

// --- Status / prediction --------------------------------------------------------

export interface CycleStatus {
  date: Day;
  dataCoversUntil: Day | null;
  basis: "logged" | "late" | "projected" | "unavailable";
  cycleStart: Day | null;
  cycleDay: number | null;
  phase: Phase | null;
  phaseDay: number | null;
  premenstrual: boolean | null;
  typicalCycleLength: number | null;
  nextPeriod: { expected: Day; earliest: Day; latest: Day; inDays: number } | null;
  estimatedOvulation: Day | null;
  daysLate: number | null;
  confidence: "low" | "medium" | "high" | "none";
  notes: string[];
}

export function lastLoggedDay(data: FloData): Day | null {
  let last: Day | null = null;
  for (const p of data.periods) last = last ? maxDay(last, p.end) : p.end;
  const lastEvent = data.events.at(-1)?.date;
  if (lastEvent) last = last ? maxDay(last, lastEvent) : lastEvent;
  const lastNote = data.notes.at(-1)?.date;
  if (lastNote) last = last ? maxDay(last, lastNote) : lastNote;
  return last;
}

export function cycleStatus(data: FloData, date: Day): CycleStatus {
  const cycles = buildCycles(data.periods);
  const coversUntil = lastLoggedDay(data);
  const empty: CycleStatus = {
    date,
    dataCoversUntil: coversUntil,
    basis: "unavailable",
    cycleStart: null,
    cycleDay: null,
    phase: null,
    phaseDay: null,
    premenstrual: null,
    typicalCycleLength: null,
    nextPeriod: null,
    estimatedOvulation: null,
    daysLate: null,
    confidence: "none",
    notes: [],
  };

  const anchorIndex = cycles.findLastIndex((c) => c.start <= date);
  const anchor = cycles[anchorIndex];
  if (!anchor) {
    empty.notes.push("No period is logged on or before this date.");
    return empty;
  }

  // Typical length from the most recent usable cycles before the anchor.
  const recent = cycles
    .slice(0, anchorIndex + 1)
    .filter((c) => c.excludedFromStats === null)
    .slice(-PREDICTION_WINDOW);
  const lengths = recent.map((c) => c.lengthDays as number);
  const typical = median(lengths);
  if (typical === null) {
    empty.cycleStart = anchor.start;
    empty.cycleDay = diffDays(anchor.start, date) + 1;
    empty.notes.push(
      "At least one complete cycle is needed to estimate phases and the next period.",
    );
    return empty;
  }
  const L = Math.round(typical);
  const spread = Math.max(2, Math.round(stdev(lengths) ?? 2));
  const medianPeriod = Math.round(median(recent.map((c) => c.periodLengthDays)) ?? 5);
  const notes: string[] = [];
  const dataIsCurrent = coversUntil !== null && diffDays(coversUntil, date) <= FRESH_DATA_DAYS;

  // The anchor cycle is complete when another period follows it — then the
  // date falls inside a fully logged cycle with a known length.
  let cycleStart = anchor.start;
  let cycleLength = anchor.lengthDays ?? L;
  let periodLength = anchor.periodLengthDays;
  let basis: CycleStatus["basis"] = "logged";
  let projected = 0;
  let daysLate: number | null = null;

  const daysIn = diffDays(anchor.start, date) + 1;
  const expectedNext = addDays(anchor.start, L);
  if (anchor.lengthDays === null && date > expectedNext) {
    // The export itself shows the period overdue when it runs past the
    // expected date with no new period in it.
    const exportShowsNoPeriod = coversUntil !== null && coversUntil > expectedNext;
    if (dataIsCurrent || exportShowsNoPeriod) {
      basis = "late";
      const asOf = dataIsCurrent ? date : (coversUntil as Day);
      daysLate = diffDays(expectedNext, asOf);
      notes.push(
        dataIsCurrent
          ? `No new period is logged; it is ${daysLate} day(s) past the expected date (${expectedNext}).`
          : `The export ends on ${asOf}, ${daysLate} day(s) past the expected date (${expectedNext}), ` +
              "with no new period logged. Nothing after that is known.",
      );
      notes.push(
        daysLate <= spread
          ? `That is within the usual variation of ±${spread} days.`
          : "Late periods have many causes (stress, illness, travel, pregnancy, contraception changes).",
      );
    } else if (daysIn > L + spread) {
      basis = "projected";
      projected = Math.floor((daysIn - 1) / L);
      cycleStart = addDays(anchor.start, projected * L);
      cycleLength = L;
      periodLength = medianPeriod;
      notes.push(
        `The export ends on ${coversUntil}. This is projected ${projected} cycle(s) ahead from ` +
          "typical lengths, not from logged data. Request a fresh export from Flo for accuracy.",
      );
    }
  }
  if (basis === "logged" && anchor.lengthDays === null && !dataIsCurrent && coversUntil) {
    notes.push(`The export ends on ${coversUntil}; later logs are not in this file.`);
  }

  if (projected > MAX_PROJECTED_CYCLES) {
    return {
      ...empty,
      basis: "projected",
      typicalCycleLength: L,
      notes: [
        `The export ends on ${coversUntil}, ${projected} typical cycles before this date. ` +
          "That is too far to estimate a phase. Request a fresh export from Flo.",
      ],
    };
  }

  const cycleDay = diffDays(cycleStart, date) + 1;
  const late = basis === "late";
  const phase = late ? null : phaseForCycleDay(cycleDay, cycleLength, periodLength);
  const phaseDay = phase ? cycleDay - phaseRanges(cycleLength, periodLength)[phase][0] + 1 : null;
  const uncertainty = Math.round(spread * Math.sqrt(1 + projected));
  const expected = addDays(cycleStart, cycleLength);
  const inDays = diffDays(date, expected);
  const ovulationDay = estimatedOvulationDay(cycleLength, periodLength);

  const confidence: CycleStatus["confidence"] =
    basis === "projected"
      ? "low"
      : recent.length >= 6 && spread <= 3
        ? "high"
        : recent.length >= 3
          ? "medium"
          : "low";
  if (recent.length < 3) notes.push("Fewer than 3 complete cycles logged; estimates are rough.");

  return {
    date,
    dataCoversUntil: coversUntil,
    basis,
    cycleStart,
    cycleDay,
    phase,
    phaseDay,
    premenstrual: late ? null : inDays >= 1 && inDays <= 7 && phase === "luteal",
    typicalCycleLength: L,
    nextPeriod: late
      ? null
      : {
          expected,
          earliest: addDays(expected, -uncertainty),
          latest: addDays(expected, uncertainty),
          inDays,
        },
    estimatedOvulation: late ? null : addDays(cycleStart, ovulationDay - 1),
    daysLate,
    confidence,
    notes,
  };
}

/** Where a given day sits within the logged cycles, if it is inside one. */
export function locateDay(
  cycles: Cycle[],
  date: Day,
): {
  cycle: Cycle;
  cycleDay: number;
  phase: Phase | null;
  daysBeforeNextPeriod: number | null;
} | null {
  const idx = cycles.findLastIndex((c) => c.start <= date);
  const cycle = cycles[idx];
  if (!cycle) return null;
  const cycleDay = diffDays(cycle.start, date) + 1;
  if (cycle.lengthDays === null) {
    // Ongoing cycle: the phase is only knowable during the period itself.
    return {
      cycle,
      cycleDay,
      phase: cycleDay <= cycle.periodLengthDays ? "menstrual" : null,
      daysBeforeNextPeriod: null,
    };
  }
  return {
    cycle,
    cycleDay,
    phase: phaseForCycleDay(cycleDay, cycle.lengthDays, cycle.periodLengthDays),
    daysBeforeNextPeriod: cycle.lengthDays - cycleDay + 1,
  };
}
