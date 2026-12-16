import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterEach, describe, expect, it } from "vitest";
import { cycleStatus } from "../src/analysis/cycles.js";
import {
  applyJournal,
  emptyJournal,
  logDay,
  logPeriod,
  parseJournal,
  removeEntry,
} from "../src/journal/journal.js";
import { JournalStore } from "../src/journal/store.js";
import { fixture, loadFixture } from "./helpers.js";

const NOW = "2026-07-01T09:00:00.000Z";
const EMPTY = {
  periods: [],
  events: [],
  notes: [],
  meta: { eventsLayout: "none" as const, skipped: {} },
};

describe("journal", () => {
  it("adds a period, then updates it instead of duplicating", () => {
    const j = emptyJournal();
    expect(logPeriod(j, { start: "2026-06-28" }, "2026-07-01", NOW).action).toBe("added");
    const again = logPeriod(j, { start: "2026-06-29", end: "2026-07-01" }, "2026-07-01", NOW);
    expect(again.action).toBe("updated");
    expect(j.entries).toEqual([
      { id: "p1", kind: "period", start: "2026-06-29", end: "2026-07-01", loggedAt: NOW },
    ]);
  });

  it("closes the latest period with just an end", () => {
    const j = emptyJournal();
    logPeriod(j, { start: "2026-06-01", end: "2026-06-05" }, "2026-07-01", NOW);
    logPeriod(j, { start: "2026-06-28" }, "2026-07-01", NOW);
    const r = logPeriod(j, { end: "2026-07-01" }, "2026-07-01", NOW);
    expect(r.entry).toMatchObject({ start: "2026-06-28", end: "2026-07-01" });
  });

  it("refuses future dates, reversed ranges and very long periods", () => {
    const j = emptyJournal();
    expect(() => logPeriod(j, { start: "2026-07-02" }, "2026-07-01", NOW)).toThrow(/future/);
    expect(() =>
      logPeriod(j, { start: "2026-06-10", end: "2026-06-09" }, "2026-07-01", NOW),
    ).toThrow(/before the start/);
    expect(() =>
      logPeriod(j, { start: "2026-06-01", end: "2026-06-20" }, "2026-07-01", NOW),
    ).toThrow(/more than 15/);
    expect(() => logPeriod(j, { end: "2026-06-20" }, "2026-07-01", NOW)).toThrow(/no logged/);
  });

  it("logs symptoms and moods once per day, cleaned up", () => {
    const j = emptyJournal();
    const added = logDay(
      j,
      { date: "2026-07-01", symptoms: ["  cramps ", "Cramps", "headache"], moods: ["tired"] },
      "2026-07-01",
      NOW,
    );
    expect(added.map((e) => `${e.kind}:${e.label}`)).toEqual([
      "symptom:Cramps",
      "symptom:Headache",
      "mood:Tired",
    ]);
    expect(() => logDay(j, { date: "2026-07-01" }, "2026-07-01", NOW)).toThrow(/at least one/);
    expect(removeEntry(j, "s1")).toMatchObject({ label: "Cramps" });
    expect(() => removeEntry(j, "s1")).toThrow(/No journal entry/);
  });

  it("corrects an exported period and adds new ones", () => {
    const data = loadFixture("export-operational.json");
    const last = data.periods.at(-1);
    if (!last) throw new Error("fixture has periods");
    const j = emptyJournal();
    // Correct the last exported period by two days, then add the next one.
    const moved = last.start.replace(/\d\d$/, (d) => String(Number(d) - 2).padStart(2, "0"));
    logPeriod(j, { start: moved }, "2026-07-01", NOW);
    logPeriod(j, { start: "2026-06-28" }, "2026-07-01", NOW);
    const merged = applyJournal(data, j, "2026-07-01");
    expect(merged.periods).toHaveLength(data.periods.length + 1);
    expect(merged.periods.at(-2)?.start).toBe(moved);
    expect(merged.periods.at(-1)?.start).toBe("2026-06-28");
    // An ongoing period never extends past today.
    expect(merged.periods.at(-1)?.end).toBe("2026-07-01");
    expect(cycleStatus(merged, "2026-07-01")).toMatchObject({
      cycleStart: "2026-06-28",
      cycleDay: 4,
    });
  });

  it("works with no export at all", () => {
    const j = emptyJournal();
    for (const [start, end] of [
      ["2026-04-06", "2026-04-10"],
      ["2026-05-04", "2026-05-08"],
      ["2026-06-01", "2026-06-05"],
    ] as const) {
      logPeriod(j, { start, end }, "2026-07-01", NOW);
    }
    const status = cycleStatus(applyJournal(EMPTY, j, "2026-07-01"), "2026-06-20");
    expect(status.typicalCycleLength).toBe(28);
    expect(status.nextPeriod?.expected).toBe("2026-06-29");
  });

  it("rejects files that aren't journals and drops malformed entries", () => {
    expect(() => parseJournal({ hello: 1 })).toThrow(/isn't a flo-export-mcp journal/);
    const j = parseJournal({
      format: "flo-export-mcp/journal",
      version: 1,
      entries: [
        { id: "p1", kind: "period", start: "2026-06-01", loggedAt: NOW },
        { id: "x", kind: "period", start: "June", loggedAt: NOW },
        { id: "s1", kind: "symptom", date: "2026-06-02", label: "Cramps", loggedAt: NOW },
      ],
    });
    expect(j.entries.map((e) => e.id)).toEqual(["p1", "s1"]);
  });
});

describe("journal store", () => {
  let dir: string;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("creates a private file and serializes concurrent changes", async () => {
    dir = await mkdtemp(join(tmpdir(), "flo-journal-"));
    const path = join(dir, "nested", "journal.json");
    const store = new JournalStore(path);
    expect((await store.read()).entries).toEqual([]);
    await Promise.all(
      ["2026-06-01", "2026-06-02", "2026-06-03"].map((date) =>
        store.update((j) => logDay(j, { date, symptoms: ["cramps"] }, "2026-07-01", NOW)),
      ),
    );
    expect((await store.read()).entries).toHaveLength(3);
    // Windows has no POSIX permission bits.
    if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(path, "utf8")).format).toBe("flo-export-mcp/journal");
  });

  it("explains a damaged file instead of overwriting it", async () => {
    dir = await mkdtemp(join(tmpdir(), "flo-journal-"));
    const path = join(dir, "journal.json");
    await import("node:fs/promises").then((fs) => fs.writeFile(path, "{nope"));
    await expect(new JournalStore(path).read()).rejects.toThrow(/damaged/);
  });
});

describe("journal over stdio", () => {
  const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
  let client: Client | undefined;
  let dir: string;
  afterEach(async () => {
    await client?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("logs a period and the status follows", async () => {
    dir = await mkdtemp(join(tmpdir(), "flo-journal-"));
    const journalPath = join(dir, "journal.json");
    client = new Client({ name: "journal-test", version: "0.0.0" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          "--import",
          "tsx",
          entry,
          "--export",
          fixture("export-operational.json"),
          "--journal",
          journalPath,
        ],
        env: { PATH: process.env.PATH ?? "", FLO_TODAY: "2026-07-01" },
        stderr: "pipe",
      }),
    );
    const { tools } = await client.listTools();
    const log = tools.find((t) => t.name === "flo_log_period");
    expect(log?.annotations?.readOnlyHint).toBe(false);
    expect(tools.find((t) => t.name === "flo_remove_journal_entry")?.annotations).toMatchObject({
      destructiveHint: true,
    });

    const result = await client.callTool({
      name: "flo_log_period",
      arguments: { start: "2026-06-30" },
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      action: "added",
      journalFile: journalPath,
      status: { cycleStart: "2026-06-30", cycleDay: 2, phase: "menstrual" },
    });
    const future = await client.callTool({
      name: "flo_log_period",
      arguments: { start: "2026-08-01" },
    });
    expect(future.isError).toBe(true);

    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toContain("import_flo_report");
    const saved = JSON.parse(await readFile(journalPath, "utf8"));
    expect(saved.entries).toHaveLength(1);
  });
});
