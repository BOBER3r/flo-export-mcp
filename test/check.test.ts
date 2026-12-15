import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { checkExport, formatReport, shapeOf } from "../src/check.js";
import { generateDemoExport } from "../src/demo/generate.js";
import { fixture } from "./helpers.js";

const TODAY = "2026-07-01";
const run = promisify(execFile);

const raw = (name: string): unknown => JSON.parse(readFileSync(fixture(name), "utf8"));

/** Every string in the file that is content rather than a Flo identifier. */
function contentStrings(value: unknown, key = ""): string[] {
  if (typeof value === "string") {
    return key === "category" || key === "subcategory" || value.length < 4 ? [] : [value];
  }
  if (Array.isArray(value)) return value.flatMap((v) => contentStrings(v, key));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => contentStrings(v, k));
  }
  return [];
}

function expectNoContent(input: unknown, report: string) {
  for (const s of contentStrings(input)) expect(report).not.toContain(s);
}

describe("shapeOf", () => {
  it("keeps the shape of a value and drops its content", () => {
    expect(shapeOf("2018-10-22 00:00:00.0")).toBe('"9999-99-99 99:99:99.9"');
    expect(shapeOf('{"0": 2}')).toBe("json-text(object)");
    expect(shapeOf("I felt awful today")).toBe("text");
    expect(shapeOf(1_700_000_000)).toBe("int(10 digits)");
    expect(shapeOf(36.6)).toBe("number(decimal)");
    expect(shapeOf(undefined)).toBe("missing");
  });
});

describe("checkExport", () => {
  it("reports a readable export as OK with every tool working", () => {
    const report = checkExport(raw("export-operational.json"), TODAY);
    expect(report.ok).toBe(true);
    expect(report.tools.every((t) => t.ok)).toBe(true);
    expect(report.eventsLayout).toBe("operationalData.point_events_manual_v2");
    expect(report.shapes["cycles.period_start_date"]?.[0]).toBe('"9999-99-99 99:99:99.9" ×6');
  });

  it.each([
    "export-operational.json",
    "export-toplevel.json",
    "export-nested.json",
    "not-flo.json",
  ])("never prints dates, values or notes from %s", (name) => {
    const input = raw(name);
    expectNoContent(input, formatReport(checkExport(input, TODAY), "test"));
  });

  it("never prints anything from a large realistic export", () => {
    const input = generateDemoExport("2026-12-15");
    const report = formatReport(checkExport(input, "2026-12-15"), "test");
    expect(report).toContain("Result: OK");
    expectNoContent(input, report);
  });

  it("masks keys that look like data and hides custom names", () => {
    const input = {
      operationalData: { cycles: [{ period_start_date: "2026-01-03" }] },
      byDay: { "2024-01-05": { x: 1 }, "2024-01-06": { x: 1 } },
      "alice@example.com": true,
      point_events_manual_v2: [
        { category: "CustomTag", subcategory: "my secret thing", date: "2026-01-04" },
      ],
    };
    const report = formatReport(checkExport(input, TODAY), "test");
    expect(report).not.toContain("2024-01-05");
    expect(report).not.toContain("alice");
    expect(report).not.toContain("secret");
    expect(report).toContain("byDay: 9999-99-99{} ×2");
    expect(report).toContain("CustomTag ((custom text))");
  });

  it("explains files that aren't Flo exports", () => {
    const report = checkExport({ hello: "world" }, TODAY);
    expect(report.ok).toBe(false);
    expect(report.warnings[0]).toContain("Not recognised");
  });

  it("warns when no daily logs are found", () => {
    const report = checkExport(
      { operationalData: { cycles: [{ period_start_date: "2026-01-03" }] } },
      TODAY,
    );
    expect(report.warnings.join(" ")).toContain("No daily logs");
  });
});

describe("--check on the command line", () => {
  const cli = (...args: string[]) =>
    run(process.execPath, ["--import", "tsx", "src/index.ts", ...args], {
      env: { ...process.env, FLO_TODAY: TODAY },
    });

  it("prints the report and exits 0 for a good export", async () => {
    const { stdout } = await cli("--check", fixture("export-operational.json"));
    expect(stdout).toContain("Result: OK");
  });

  it("exits non-zero for a file that isn't an export", async () => {
    await expect(cli("--check", fixture("not-flo.json"))).rejects.toMatchObject({ code: 2 });
  });

  it("explains a missing file", async () => {
    await expect(cli("--check", "/nonexistent/export.json")).rejects.toMatchObject({
      stderr: expect.stringContaining("not found"),
    });
  });
});
