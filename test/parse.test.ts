import { describe, expect, it } from "vitest";
import { labelFor, NotAFloExportError, parseFloExport } from "../src/flo/parse.js";
import { loadFixture } from "./helpers.js";

describe("parseFloExport", () => {
  const data = loadFixture("export-operational.json");

  it("reads periods, sorted, with Java timestamp dates", () => {
    expect(data.periods.map((p) => p.start)).toEqual([
      "2026-01-03",
      "2026-01-31",
      "2026-03-01",
      "2026-03-30",
      "2026-04-27",
      "2026-05-26",
      "2026-06-23",
    ]);
    expect(data.periods[0]?.end).toBe("2026-01-07");
  });

  it("decodes period_intensity JSON text into flow levels", () => {
    expect(data.periods[0]?.flow).toEqual(["medium", "heavy", "medium", "light", "spotting"]);
    expect(data.periods[1]?.flow).toEqual(["medium", "heavy", null, null, null]);
  });

  it("survives unreadable intensity and refines flow from Period events", () => {
    expect(data.periods[2]?.flow).toEqual([null, "heavy", null, null, null]);
  });

  it("prefers local_date over the UTC date", () => {
    const cramps = data.events.find((e) => e.subcategory === "DrawingPain");
    expect(cramps?.date).toBe("2026-01-04");
    expect(cramps?.label).toBe("Cramps");
  });

  it("normalises N/A and keeps values", () => {
    const bbt = data.events.find((e) => e.category === "Bbt");
    expect(bbt).toMatchObject({ subcategory: "", label: "Bbt", value: 36.6 });
  });

  it("counts what it had to skip instead of failing", () => {
    expect(data.meta.skipped).toEqual({
      period_without_start_date: 1,
      period_ends_before_it_starts: 1,
      event_without_date: 1,
      event_without_category: 1,
      note_without_date: 1,
    });
    expect(data.notes).toEqual([{ date: "2026-01-04", text: "Cramps day two, stayed home." }]);
  });

  it("finds events in all three known layouts", () => {
    expect(data.meta.eventsLayout).toBe("operationalData.point_events_manual_v2");
    const top = loadFixture("export-toplevel.json");
    expect(top.meta.eventsLayout).toBe("point_events_manual_v2");
    expect(top.events[0]?.label).toBe("Panic");
    expect(top.periods[1]?.pregnant).toBe(true);
    const nested = loadFixture("export-nested.json");
    expect(nested.meta.eventsLayout).toBe("pointEventsManualData.point_events_manual_v2");
    expect(nested.periods).toEqual([]);
    expect(nested.events[0]?.category).toBe("OvulationTest");
  });

  it("rejects files that are not Flo exports", () => {
    expect(() => loadFixture("not-flo.json")).toThrow(NotAFloExportError);
    expect(() => parseFloExport([])).toThrow(NotAFloExportError);
    expect(() => parseFloExport(null)).toThrow(NotAFloExportError);
  });

  it("caps implausibly long periods", () => {
    const d = parseFloExport({
      operationalData: {
        cycles: [{ period_start_date: "2026-01-01", period_end_date: "2026-03-01" }],
      },
    });
    expect(d.periods[0]?.end).toBe("2026-01-20");
    expect(d.meta.skipped.period_longer_than_20_days_truncated).toBe(1);
  });

  it("clips a period that runs into the next one", () => {
    const d = parseFloExport({
      operationalData: {
        cycles: [
          {
            period_start_date: "2026-02-26",
            period_end_date: "2026-03-15",
            period_intensity: '{"0":3}',
          },
          { period_start_date: "2026-03-14", period_end_date: "2026-03-18" },
        ],
      },
    });
    expect(d.periods[0]?.end).toBe("2026-03-13");
    expect(d.periods[0]?.flow).toHaveLength(16);
    expect(d.meta.skipped.overlapping_period_clipped).toBe(1);
  });

  it("ignores implausible numeric dates and non-finite values instead of failing", () => {
    const d = parseFloExport({
      point_events_manual_v2: [
        { category: "Symptom", subcategory: "Acne", date: 9e15 },
        { category: "Symptom", subcategory: "Acne", date: 3e14 },
        {
          category: "Bbt",
          subcategory: "N/A",
          local_date: "2026-01-02",
          value: Number.POSITIVE_INFINITY,
        },
        { category: "Symptom", subcategory: "Acne", date: 1767225600 },
      ],
    });
    expect(d.meta.skipped.event_without_date).toBe(2);
    expect(d.events.map((e) => e.date)).toEqual(["2026-01-01", "2026-01-02"]);
    expect(d.events[1]?.value).toBeUndefined();
  });

  it("labels unknown names readably", () => {
    expect(labelFor("LowerBackPain", "Symptom")).toBe("Lower back pain");
    expect(labelFor("", "OvulationTest")).toBe("Ovulation test");
  });
});
