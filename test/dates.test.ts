import { describe, expect, it } from "vitest";
import { addDays, diffDays, isDay, localToday, parseFloDay } from "../src/analysis/dates.js";

describe("dates", () => {
  it("validates real calendar dates only", () => {
    expect(isDay("2026-02-28")).toBe(true);
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2026-02-29")).toBe(false);
    expect(isDay("2026-13-01")).toBe(false);
    expect(isDay("26-01-01")).toBe(false);
  });

  it("does day arithmetic across month, year and DST boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(diffDays("2026-03-28", "2026-03-30")).toBe(2); // EU DST switch
    expect(diffDays("2026-01-31", "2026-01-03")).toBe(-28);
  });

  it("reads every date shape seen in Flo exports", () => {
    expect(parseFloDay("2018-10-22 00:00:00.0")).toBe("2018-10-22");
    expect(parseFloDay("2018-10-22")).toBe("2018-10-22");
    expect(parseFloDay("2018-10-22T23:30:00+03:00")).toBe("2018-10-22");
    expect(parseFloDay(Date.UTC(2020, 0, 5))).toBe("2020-01-05");
    expect(parseFloDay("garbage")).toBeNull();
    expect(parseFloDay(null)).toBeNull();
  });

  it("uses the local calendar day for today", () => {
    expect(localToday(new Date(2026, 11, 15, 23, 59))).toBe("2026-12-15");
  });
});
