import { describe, expect, it } from "vitest";
import {
  buildCycles,
  cycleStats,
  cycleStatus,
  phaseForCycleDay,
  phaseRanges,
} from "../src/analysis/cycles.js";
import type { FloData } from "../src/flo/types.js";
import { loadFixture } from "./helpers.js";

const data = loadFixture("export-operational.json");
const cycles = buildCycles(data.periods);

function withEvent(base: FloData, date: string): FloData {
  return {
    ...base,
    events: [...base.events, { date, category: "Mood", subcategory: "Calm", label: "Calm" }],
  };
}

describe("buildCycles", () => {
  it("derives lengths from consecutive period starts", () => {
    expect(cycles.map((c) => c.lengthDays)).toEqual([28, 29, 29, 28, 29, 28, null]);
    expect(cycles[0]?.end).toBe("2026-01-30");
    expect(cycles.at(-1)?.excludedFromStats).toBe("ongoing");
  });

  it("excludes pregnancy cycles and implausible lengths", () => {
    const top = buildCycles(loadFixture("export-toplevel.json").periods);
    expect(top[1]?.excludedFromStats).toBe("pregnancy");
    const odd = buildCycles([
      { start: "2026-01-01", end: "2026-01-04", flow: [], pregnant: false },
      { start: "2026-01-10", end: "2026-01-12", flow: [], pregnant: false },
      { start: "2026-06-01", end: "2026-06-04", flow: [], pregnant: false },
      { start: "2026-07-01", end: "2026-07-04", flow: [], pregnant: false },
    ]);
    expect(odd.map((c) => c.excludedFromStats)).toEqual([
      "shorter_than_15_days",
      "longer_than_90_days",
      null,
      "ongoing",
    ]);
  });
});

describe("cycleStats", () => {
  it("summarises lengths and compares with FIGO ranges", () => {
    const s = cycleStats(cycles);
    expect(s.cyclesConsidered).toBe(6);
    expect(s.cycleLength).toMatchObject({ median: 28.5, shortest: 28, longest: 29, variation: 1 });
    expect(s.periodLength.median).toBe(5);
    expect(s.reference).toMatchObject({
      frequency: "normal",
      regularity: "regular",
      periodDuration: "normal",
    });
    expect(s.confidence).toBe("high");
  });

  it("limits to the last N complete cycles", () => {
    const s = cycleStats(cycles, { last: 2 });
    expect(s.cyclesConsidered).toBe(2);
    expect(s.from).toBe("2026-04-27");
    expect(s.confidence).toBe("low");
    expect(s.reference.frequency).toBe("unknown");
  });

  it("flags irregular and infrequent cycles", () => {
    const starts = ["2026-01-01", "2026-02-10", "2026-03-30", "2026-05-01", "2026-06-20"];
    const c = buildCycles(
      starts.map((start) => ({ start, end: start, flow: [], pregnant: false })),
    );
    const s = cycleStats(c);
    expect(s.cycleLength.variation).toBe(18);
    expect(s.reference.regularity).toBe("irregular");
    expect(s.reference.frequency).toBe("infrequent");
  });
});

describe("phases", () => {
  it("splits a 28-day cycle with a 5-day period", () => {
    expect(phaseForCycleDay(1, 28, 5)).toBe("menstrual");
    expect(phaseForCycleDay(6, 28, 5)).toBe("follicular");
    expect(phaseForCycleDay(14, 28, 5)).toBe("ovulatory");
    expect(phaseForCycleDay(16, 28, 5)).toBe("luteal");
    expect(phaseRanges(28, 5)).toEqual({
      menstrual: [1, 5],
      follicular: [6, 11],
      ovulatory: [12, 15],
      luteal: [16, 28],
    });
  });

  it("never places ovulation inside the period of a short cycle", () => {
    expect(phaseForCycleDay(6, 18, 5)).toBe("ovulatory");
  });

  it("keeps every phase inside very short cycles", () => {
    const r = phaseRanges(16, 15);
    for (const [, to] of Object.values(r)) expect(to).toBeLessThanOrEqual(16);
    const days = Object.values(r).reduce((a, [f, t]) => a + Math.max(0, t - f + 1), 0);
    expect(days).toBe(16);
  });
});

describe("cycleStatus", () => {
  it("uses the logged cycle when the data is current", () => {
    const s = cycleStatus(data, "2026-07-01");
    expect(s).toMatchObject({
      basis: "logged",
      cycleStart: "2026-06-23",
      cycleDay: 9,
      phase: "follicular",
      typicalCycleLength: 29,
      confidence: "high",
    });
    expect(s.nextPeriod).toEqual({
      expected: "2026-07-22",
      earliest: "2026-07-20",
      latest: "2026-07-24",
      inDays: 21,
    });
    expect(s.estimatedOvulation).toBe("2026-07-07");
  });

  it("uses actual cycle lengths for past dates", () => {
    const s = cycleStatus(data, "2026-01-29");
    expect(s).toMatchObject({ cycleDay: 27, phase: "luteal", premenstrual: true });
    expect(s.nextPeriod?.expected).toBe("2026-01-31");
  });

  it("reports a late period when logs continue but no period starts", () => {
    const s = cycleStatus(withEvent(data, "2026-07-30"), "2026-07-31");
    expect(s.basis).toBe("late");
    expect(s.daysLate).toBe(9);
    expect(s.nextPeriod).toBeNull();
    expect(s.phase).toBeNull();
    expect(s.notes[0]).toMatch(/9 day\(s\) past the expected date \(2026-07-22\)/);
    expect(s.notes[1]).toMatch(/many causes/);
  });

  it("is due on the expected day and late from the day after", () => {
    const fresh = withEvent(data, "2026-07-21");
    const due = cycleStatus(fresh, "2026-07-22");
    expect(due).toMatchObject({ basis: "logged", premenstrual: false, daysLate: null });
    expect(due.nextPeriod?.inDays).toBe(0);
    const next = cycleStatus(fresh, "2026-07-23");
    expect(next).toMatchObject({ basis: "late", daysLate: 1 });
    expect(next.notes[1]).toMatch(/within the usual variation/);
  });

  it("reports late as of the export's end instead of inventing a period inside it", () => {
    // Logs run to 08-05, two weeks past the expected 07-22, with no period.
    const stale = withEvent(data, "2026-08-05");
    for (const date of ["2026-08-13", "2026-09-30"]) {
      const s = cycleStatus(stale, date);
      expect(s.basis, date).toBe("late");
      expect(s.daysLate, date).toBe(14);
      expect(s.notes[0], date).toMatch(/export ends on 2026-08-05/);
    }
  });

  it("projects forward, with low confidence, when the export is older than the date", () => {
    const s = cycleStatus(data, "2026-07-30");
    expect(s).toMatchObject({
      basis: "projected",
      cycleStart: "2026-07-22",
      cycleDay: 9,
      confidence: "low",
    });
    expect(s.notes[0]).toMatch(/export ends on 2026-06-27/);
  });

  it("refuses to guess a phase when the export is far too old", () => {
    const s = cycleStatus(data, "2027-01-01");
    expect(s.phase).toBeNull();
    expect(s.basis).toBe("projected");
    expect(s.notes[0]).toMatch(/too far/);
  });

  it("handles no data and a single period gracefully", () => {
    const empty: FloData = {
      periods: [],
      events: [],
      notes: [],
      meta: { eventsLayout: "none", skipped: {} },
    };
    expect(cycleStatus(empty, "2026-01-01").basis).toBe("unavailable");
    const one: FloData = {
      ...empty,
      periods: [{ start: "2026-01-01", end: "2026-01-05", flow: [], pregnant: false }],
    };
    const s = cycleStatus(one, "2026-01-10");
    expect(s).toMatchObject({ basis: "unavailable", cycleDay: 10, phase: null });
  });
});
