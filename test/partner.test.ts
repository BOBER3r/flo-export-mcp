import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterEach, describe, expect, it } from "vitest";
import { generateDemoExport } from "../src/demo/generate.js";
import { parseFloExport } from "../src/flo/parse.js";
import {
  buildPartnerShare,
  type PartnerShare,
  parsePartnerShare,
  partnerStatus,
} from "../src/share/partner.js";

const TODAY = "2026-12-15";
const demo = () => parseFloExport(generateDemoExport(TODAY));

const share = (over: Partial<PartnerShare> = {}): PartnerShare => ({
  format: "flo-export-mcp/partner-share",
  version: 1,
  name: "Anna",
  createdAt: "2026-12-01",
  lastPeriodStart: "2026-11-25",
  typicalCycleLength: 28,
  typicalPeriodLength: 5,
  cycleSpread: 2,
  expected: [],
  wishes: null,
  ...over,
});

describe("partner file", () => {
  it("holds only dates, lengths, her name and her note", () => {
    const s = buildPartnerShare(demo(), TODAY, { name: "Anna <b>", wishes: "Tea  \n\n\n\nplease" });
    expect(Object.keys(s).sort()).toEqual(
      [
        "createdAt",
        "cycleSpread",
        "expected",
        "format",
        "lastPeriodStart",
        "name",
        "typicalCycleLength",
        "typicalPeriodLength",
        "version",
        "wishes",
      ].sort(),
    );
    expect(s.name).toBe("Anna b");
    expect(s.wishes).toBe("Tea  \n\nplease");
    expect(s.expected[0]?.expected).toBe("2026-12-23");
    // Nothing from her logs leaks in.
    expect(JSON.stringify(s)).not.toMatch(/Headache|Mood|Symptom|ovulat/i);
  });

  it("refuses a full Flo export and other files", () => {
    expect(() => parsePartnerShare(generateDemoExport(TODAY))).toThrow(/full Flo data export/);
    expect(() => parsePartnerShare({ a: 1 })).toThrow(/isn't a flo-export-mcp partner file/);
    expect(() => parsePartnerShare(share({ typicalCycleLength: 5 }))).toThrow();
  });

  it("drops unknown fields and clamps numbers", () => {
    const parsed = parsePartnerShare({ ...share({ cycleSpread: 99 }), symptoms: ["x"] });
    expect(parsed).not.toHaveProperty("symptoms");
    expect(parsed.cycleSpread).toBe(14);
  });
});

describe("partner status", () => {
  it("walks through the cycle", () => {
    const s = share();
    expect(partnerStatus(s, [], "2026-11-27")).toMatchObject({
      state: "period",
      periodDay: 3,
      basis: "her_file",
    });
    expect(partnerStatus(s, [], "2026-12-10")).toMatchObject({ state: "between" });
    expect(partnerStatus(s, [], "2026-12-17")).toMatchObject({
      state: "week_before",
      nextPeriod: { expected: "2026-12-23", inDays: 6 },
    });
    expect(partnerStatus(s, [], "2026-12-22").state).toBe("any_day");
  });

  it("follows what she told him over her file", () => {
    const st = partnerStatus(share(), ["2026-12-20"], "2026-12-21");
    expect(st).toMatchObject({ state: "period", periodDay: 2, basis: "she_told_you" });
    expect(st.headline).toContain("told you");
    expect(st.nextPeriod?.expected).toBe("2027-01-17");
  });

  it("gives up rather than guess from an old file", () => {
    const st = partnerStatus(share(), [], "2027-06-01");
    expect(st.state).toBe("unknown");
    expect(st.stale).toBe(true);
    expect(st.headline).toMatch(/too long ago/);
  });

  it("always carries the guidance", () => {
    const st = partnerStatus(share({ wishes: "Chocolate." }), [], "2026-12-10");
    expect(st.wishes).toBe("Chocolate.");
    expect(st.guidance.join(" ")).toMatch(/Ask her/);
    expect(st.guidance.join(" ")).toMatch(/explain away/);
  });
});

describe("partner mode over stdio", () => {
  const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
  let client: Client | undefined;
  let dir: string;
  afterEach(async () => {
    await client?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("offers only partner tools and logs what she told him", async () => {
    dir = await mkdtemp(join(tmpdir(), "flo-partner-"));
    const file = join(dir, "anna.json");
    await writeFile(file, JSON.stringify(share({ wishes: "Quiet evenings." })));
    client = new Client({ name: "partner-test", version: "0.0.0" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          "--import",
          "tsx",
          entry,
          "--partner",
          file,
          "--journal",
          join(dir, "partner-journal.json"),
        ],
        env: { PATH: process.env.PATH ?? "", FLO_TODAY: "2026-12-21" },
        stderr: "pipe",
      }),
    );
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).filter((n) => !n.startsWith("partner_show"))).toEqual([
      "partner_get_status",
      "partner_log_period_started",
    ]);
    expect(client.getInstructions()).toMatch(/never help him use these/i);

    const before = await client.callTool({ name: "partner_get_status", arguments: {} });
    expect(before.structuredContent).toMatchObject({ state: "any_day", wishes: "Quiet evenings." });

    const logged = await client.callTool({ name: "partner_log_period_started", arguments: {} });
    expect(logged.structuredContent).toMatchObject({
      saved: "2026-12-21",
      status: { state: "period", periodDay: 1, basis: "she_told_you" },
    });
  });
});
