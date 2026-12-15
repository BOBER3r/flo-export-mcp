import { describe, expect, it } from "vitest";
import { forecastPeriods } from "../src/analysis/forecast.js";
import { generateDemoExport } from "../src/demo/generate.js";
import { parseFloExport } from "../src/flo/parse.js";
import { cleanName, fold, partnerCalendar } from "../src/share/calendar.js";
import { loadFixture } from "./helpers.js";

const demo = parseFloExport(generateDemoExport("2026-12-15"));
const NOW = new Date("2026-12-15T10:00:00Z");

describe("forecastPeriods", () => {
  it("extends the next period at the typical length, with widening ranges", () => {
    const f = forecastPeriods(demo, "2026-12-15", 3);
    expect(f.periods.map((p) => p.expected)).toEqual(["2026-12-23", "2027-01-21", "2027-02-19"]);
    const widths = f.periods.map((p) => Date.parse(p.latest) - Date.parse(p.earliest));
    expect(widths[1]).toBeGreaterThanOrEqual(widths[0] ?? 0);
    expect(f.periods[0]?.premenstrualFrom).toBe("2026-12-16");
  });

  it("caps the count", () => {
    expect(forecastPeriods(demo, "2026-12-15", 99).periods).toHaveLength(13);
  });

  it("refuses to forecast while a period is late", () => {
    const data = loadFixture("export-operational.json");
    // Logs continue past the expected date (2026-07-22) with no new period.
    const late = {
      ...data,
      events: [
        ...data.events,
        { date: "2026-07-30", category: "Mood", subcategory: "Calm", label: "Calm" },
      ],
    };
    const f = forecastPeriods(late, "2026-07-31", 3);
    expect(f.periods).toEqual([]);
    expect(f.notes[0]).toContain("later than expected");
  });
});

describe("partnerCalendar", () => {
  const ics = partnerCalendar(forecastPeriods(demo, "2026-12-15", 2), {
    name: "Anna",
    includePremenstrual: true,
    now: NOW,
  });
  const lines = ics.split("\r\n");

  it("is a valid iCalendar file", () => {
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toContain("\n");
    for (const line of lines) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(4);
    expect(ics.match(/BEGIN:VALARM/g)).toHaveLength(2);
  });

  it("has all-day period events with a reminder two days before", () => {
    expect(ics).toContain("DTSTART;VALUE=DATE:20261223\r\nDTEND;VALUE=DATE:20261228");
    expect(ics).toContain("SUMMARY:Anna: period expected");
    expect(ics).toContain("TRIGGER:-P1DT15H");
    expect(ics).toContain("UID:period-2026-12-anna@flo-export-mcp");
  });

  it("contains nothing but expected dates", () => {
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).not.toMatch(/ovulat|fertile|symptom|mood|sex|note/i);
  });

  it("leaves out the premenstrual week unless asked", () => {
    const plain = partnerCalendar(forecastPeriods(demo, "2026-12-15", 2), { now: NOW });
    expect(plain).not.toContain("premenstrual");
    expect(plain).toContain("SUMMARY:Period expected");
  });

  it("refuses when there is nothing to forecast", () => {
    expect(() =>
      partnerCalendar({ ...forecastPeriods(demo, "2026-12-15", 1), periods: [] }),
    ).toThrow();
  });

  it("folds long lines on character boundaries and cleans names", () => {
    const long = `DESCRIPTION:${"Ж".repeat(60)}`;
    const folded = fold(long);
    for (const part of folded.split("\r\n")) {
      expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
    }
    expect(folded.replace(/\r\n /g, "")).toBe(long);
    expect(cleanName("  <Anna>\u0000 ")).toBe("Anna");
  });
});
