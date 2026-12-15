/**
 * Expected dates of the next few periods, extended from the current cycle at
 * the typical length. Uncertainty grows with each cycle ahead. Calendar
 * arithmetic on logged data: an estimate, never a method of contraception.
 */

import type { FloData } from "../flo/types.js";
import { buildCycles, cycleStats, cycleStatus } from "./cycles.js";
import { addDays, type Day, diffDays } from "./dates.js";

export const MAX_FORECAST = 13;

export interface ForecastPeriod {
  /** 1 = the next period. */
  n: number;
  expected: Day;
  earliest: Day;
  latest: Day;
  /** Typical period length, for drawing it as a span. */
  lengthDays: number;
  /** Start of the 7 days before the expected date. */
  premenstrualFrom: Day;
}

export interface Forecast {
  asOf: Day;
  dataCoversUntil: Day | null;
  typicalCycleLength: number | null;
  confidence: "low" | "medium" | "high" | "none";
  periods: ForecastPeriod[];
  notes: string[];
}

export function forecastPeriods(data: FloData, asOf: Day, count = 6): Forecast {
  const status = cycleStatus(data, asOf);
  const base: Forecast = {
    asOf,
    dataCoversUntil: status.dataCoversUntil,
    typicalCycleLength: status.typicalCycleLength,
    confidence: status.confidence,
    periods: [],
    notes: [],
  };

  if (status.basis === "late") {
    base.notes.push(
      "The period is later than expected, so the next dates can't be forecast until a new " +
        "period is logged.",
    );
    return base;
  }
  const next = status.nextPeriod;
  const L = status.typicalCycleLength;
  if (!next || L === null) {
    base.notes.push(...status.notes);
    if (base.notes.length === 0) base.notes.push("Not enough logged cycles to forecast.");
    return base;
  }

  const periodLength = Math.max(
    1,
    Math.round(cycleStats(buildCycles(data.periods), { last: 6 }).periodLength.median ?? 5),
  );
  const firstUncertainty = diffDays(next.expected, next.latest);
  const n = Math.min(Math.max(1, Math.floor(count)), MAX_FORECAST);

  for (let k = 0; k < n; k++) {
    const expected = addDays(next.expected, k * L);
    const u = Math.round(firstUncertainty * Math.sqrt(1 + k));
    base.periods.push({
      n: k + 1,
      expected,
      earliest: addDays(expected, -u),
      latest: addDays(expected, u),
      lengthDays: periodLength,
      premenstrualFrom: addDays(expected, -7),
    });
  }

  if (status.basis === "projected") {
    base.notes.push(
      `Based on data up to ${status.dataCoversUntil}; a fresh export from Flo makes this more accurate.`,
    );
  }
  if (n > 3) base.notes.push("Dates further ahead are less certain; the ranges widen.");
  return base;
}
