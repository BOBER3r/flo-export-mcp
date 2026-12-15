import { describe, expect, it } from "vitest";
import { buildCycles } from "../src/analysis/cycles.js";
import { addDays } from "../src/analysis/dates.js";
import { symptomPatterns } from "../src/analysis/patterns.js";
import { generateDemoExport } from "../src/demo/generate.js";
import { parseFloExport } from "../src/flo/parse.js";
import { loadFixture } from "./helpers.js";

describe("symptomPatterns", () => {
  it("finds a premenstrual headache pattern", () => {
    const data = loadFixture("export-operational.json");
    const report = symptomPatterns(data, buildCycles(data.periods));
    expect(report.cyclesAnalysed).toBe(6);
    const headache = report.patterns.find((p) => p.label === "Headache");
    expect(headache).toMatchObject({
      occurrences: 4,
      cyclesWithLog: 4,
      premenstrualShare: 1,
      medianDaysBeforePeriod: 2,
      peakPhase: "luteal",
    });
    expect(headache?.summary).toMatch(/7 days before a period/);
    // Below minOccurrences by default.
    expect(report.patterns.find((p) => p.label === "Cramps")).toBeUndefined();
  });

  it("filters by category and date", () => {
    const data = loadFixture("export-operational.json");
    const cycles = buildCycles(data.periods);
    expect(
      symptomPatterns(data, cycles, { category: "mood", minOccurrences: 1 }).patterns,
    ).toHaveLength(1);
    const later = symptomPatterns(data, cycles, { from: "2026-03-01", minOccurrences: 1 });
    expect(later.patterns.find((p) => p.label === "Headache")?.occurrences).toBe(2);
  });

  it("keeps per-day ratios unbiased when the window cuts a cycle", () => {
    const starts = ["2026-01-01", "2026-01-29", "2026-02-26", "2026-03-26"];
    const periods = starts.map((start) => ({
      start,
      end: addDays(start, 4),
      flow: [],
      pregnant: false,
    }));
    const events = Array.from({ length: 84 }, (_, i) => ({
      date: addDays("2026-01-01", i),
      category: "Symptom",
      subcategory: "Fatigue",
      label: "Fatigue",
    }));
    const data = {
      periods,
      events,
      notes: [],
      meta: { eventsLayout: "none" as const, skipped: {} },
    };
    const report = symptomPatterns(data, buildCycles(periods), { from: "2026-01-20" });
    const fatigue = report.patterns[0];
    for (const phase of Object.values(fatigue?.byPhase ?? {})) {
      if (phase.ratio !== null) expect(phase.ratio).toBe(1);
    }
    expect(fatigue?.premenstrualRatio).toBe(1);
    expect(report.from).toBe("2026-01-20");
  });

  it("recovers the patterns built into the demo data", () => {
    const data = parseFloExport(generateDemoExport("2026-12-15"));
    const report = symptomPatterns(data, buildCycles(data.periods), { limit: 100 });
    const by = (label: string) => report.patterns.find((p) => p.label === label);
    expect(by("Cramps")?.peakPhase).toBe("menstrual");
    expect(by("Egg-white discharge")?.peakPhase).toBe("ovulatory");
    expect(by("Mood swings")?.premenstrualRatio).toBeGreaterThan(2);
  });
});
