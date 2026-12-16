import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it } from "vitest";
import * as z from "zod/v4";
import { addDays, localToday } from "../src/analysis/dates.js";
import { generateDemoExport } from "../src/demo/generate.js";
import { CHANNEL_METHOD, startChannel } from "../src/events/channel.js";
import {
  decodeCursor,
  dueBetween,
  type EventType,
  encodeCursor,
  instantOf,
  PARTNER_EVENTS,
  type PartnerContext,
  SELF_EVENTS,
} from "../src/events/engine.js";
import { EVENTS_EXTENSION_ID, eventsExtension } from "../src/events/extension.js";
import { parseFloExport } from "../src/flo/parse.js";
import { JournalStore } from "../src/journal/store.js";
import { createPartnerServer } from "../src/partner/server.js";
import type { PartnerShare } from "../src/share/partner.js";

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
  wishes: "Tea and a quiet evening.",
  ...over,
});
// Her next period is expected 2026-12-23, so the 2-day heads-up is due 2026-12-21 at 9:00.
const partner: PartnerContext = { share: share(), heard: [] };
const at = (day: string, hour: number, minute = 0) =>
  instantOf(day, hour).getTime() + minute * 60_000;

function find<C>(types: EventType<C>[], name: string): EventType<C> {
  const t = types.find((e) => e.name === name);
  if (!t) throw new Error(name);
  return t;
}
const self = (name: string) => find(SELF_EVENTS, name);
const type = (name: string) => find(PARTNER_EVENTS, name);

describe("event engine", () => {
  it("raises the partner heads-up once, two days ahead, at the chosen hour", () => {
    const t = type("partner.heads_up");
    const args = t.args.parse({});
    const due = dueBetween(t, partner, args, at("2026-12-01", 0), at("2026-12-31", 0));
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({
      eventId: "partner.heads_up:2026-12-23",
      at: at("2026-12-21", 9),
      data: { expected: "2026-12-23", inDays: 2, wishes: "Tea and a quiet evening." },
    });
    expect(due[0]?.data.message).toMatch(
      /^Anna's period could start in 2 days, around Wed, Dec 23/,
    );
    // The window is (from, to]: an event exactly at `from` was already delivered.
    expect(dueBetween(t, partner, args, at("2026-12-21", 9), at("2026-12-22", 0))).toEqual([]);
    expect(
      dueBetween(t, partner, t.args.parse({ hour: 20 }), at("2026-12-21", 9), at("2026-12-22", 0)),
    ).toHaveLength(1);
  });

  it("raises the weekly summary on the chosen weekday", () => {
    const t = type("partner.weekly");
    const due = dueBetween(t, partner, t.args.parse({}), at("2026-12-01", 0), at("2026-12-31", 0));
    expect(due.map((o) => o.data.date)).toEqual([
      "2026-12-07",
      "2026-12-14",
      "2026-12-21",
      "2026-12-28",
    ]);
  });

  it("raises her own reminders from her data, with stable ids", () => {
    const today = "2026-12-15";
    const data = parseFloExport(generateDemoExport(today));
    const soon = self("cycle.period_expected_soon");
    const window = [at(addDays(today, -60), 0), at(addDays(today, 60), 0)] as const;
    const due = dueBetween(soon, data, soon.args.parse({}), ...window);
    expect(due.length).toBeGreaterThanOrEqual(3);
    for (const o of due) {
      expect(o.data.inDays).toBe(2);
      expect(o.eventId).toBe(`cycle.period_expected_soon:${o.data.expected}`);
    }
    expect(new Set(due.map((o) => o.eventId)).size).toBe(due.length);
    const brief = self("cycle.daily_brief");
    expect(dueBetween(brief, data, brief.args.parse({}), at(today, 0), at(today, 23))).toHaveLength(
      1,
    );
  });

  it("rejects arguments outside the schema", () => {
    expect(() => self("cycle.period_late").args.parse({ hour: 25 })).toThrow();
    expect(self("cycle.period_late").inputSchema).toMatchObject({
      type: "object",
      properties: { daysLate: { default: 3 }, hour: { default: 9 } },
    });
  });

  it("round-trips cursors and refuses foreign ones", () => {
    expect(decodeCursor(encodeCursor(1_766_000_000_000))).toBe(1_766_000_000_000);
    expect(decodeCursor("historyId_99850")).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------

const Result = z.looseObject({});
const opened: Client[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function connect(server: McpServer) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "events-test", version: "0.0.0" });
  await server.connect(b);
  await client.connect(a);
  opened.push(client);
  return client;
}

function partnerServer(now: number) {
  return createPartnerServer({
    loadShare: async () => share(),
    journal: new JournalStore(null),
    today: () => localToday(new Date(now)),
    now: () => now,
  });
}

async function code(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return (error as { code?: number }).code;
  }
  return "no error";
}

describe("events over MCP", () => {
  const now = at("2026-12-21", 10);

  it("declares the extension and lists poll and push event types", async () => {
    const client = await connect(partnerServer(now));
    expect(client.getServerCapabilities()?.extensions?.[EVENTS_EXTENSION_ID]).toEqual({
      listChanged: false,
    });
    const list = await client.request({ method: "events/list", params: {} }, Result);
    expect(
      (list.events as { name: string; delivery: string[] }[]).map((e) => [e.name, e.delivery]),
    ).toEqual([
      ["partner.heads_up", ["poll", "push"]],
      ["partner.weekly", ["poll", "push"]],
    ]);
  });

  it("polls: a null cursor starts from now; a cursor replays what fell due since", async () => {
    const client = await connect(partnerServer(now));
    const poll = (params: Record<string, unknown>) =>
      client.request(
        { method: "events/poll", params: { name: "partner.heads_up", arguments: {}, ...params } },
        Result,
      );

    const first = await poll({ cursor: null });
    expect(first).toMatchObject({
      events: [],
      cursor: encodeCursor(now),
      truncated: false,
      hasMore: false,
    });
    expect(first.nextPollMs).toBeGreaterThanOrEqual(60_000);

    const replay = await poll({ cursor: encodeCursor(at("2026-12-20", 0)) });
    expect(replay.events).toEqual([
      expect.objectContaining({ eventId: "partner.heads_up:2026-12-23", name: "partner.heads_up" }),
    ]);
    expect(replay.cursor).toBe(encodeCursor(now));
    expect(await poll({ cursor: replay.cursor })).toMatchObject({ events: [] });
  });

  it("pages with maxEvents and reports gaps past retention as truncated", async () => {
    const client = await connect(partnerServer(now));
    const poll = (params: Record<string, unknown>) =>
      client.request(
        { method: "events/poll", params: { name: "partner.weekly", arguments: {}, ...params } },
        Result,
      );
    const page = await poll({ cursor: encodeCursor(at("2026-12-01", 0)), maxEvents: 2 });
    expect(page).toMatchObject({ hasMore: true, truncated: false });
    expect((page.events as unknown[]).length).toBe(2);
    const rest = await poll({ cursor: page.cursor });
    expect(rest).toMatchObject({ hasMore: false });
    expect((rest.events as { data: { date: string } }[]).map((e) => e.data.date)).toEqual([
      "2026-12-21",
    ]);

    const old = await poll({ cursor: encodeCursor(at("2026-06-01", 0)) });
    expect(old.truncated).toBe(true);
    const capped = await poll({
      cursor: encodeCursor(at("2026-12-01", 0)),
      maxAgeMs: 3 * 86_400_000,
    });
    expect(capped).toMatchObject({ truncated: true });
  });

  it("answers with the extension's error codes", async () => {
    const client = await connect(partnerServer(now));
    const poll = (params: Record<string, unknown>) =>
      client.request({ method: "events/poll", params: { cursor: null, ...params } }, Result);
    expect(await code(poll({ name: "nope", arguments: {} }))).toBe(-32023);
    expect(await code(poll({ name: "partner.heads_up", arguments: { hour: 99 } }))).toBe(-32602);
    expect(await code(poll({ name: "partner.heads_up", arguments: {}, cursor: "x" }))).toBe(-32602);
  });

  it("streams: active, the replayed event, heartbeats; stops on cancel", async () => {
    const s = new McpServer(
      { name: "t", version: "0" },
      {
        extensions: [
          eventsExtension({
            types: PARTNER_EVENTS,
            context: async () => partner,
            now: () => now,
            minHeartbeatMs: 30,
          }),
        ],
      },
    );
    const client = await connect(s);
    const got: { method: string; params: Record<string, unknown> }[] = [];
    for (const method of [
      "notifications/events/active",
      "notifications/events/event",
      "notifications/events/heartbeat",
    ]) {
      client.setNotificationHandler(method, { params: z.looseObject({}) }, (params) => {
        got.push({ method, params: params as Record<string, unknown> });
      });
    }
    const abort = new AbortController();
    const done = client
      .request(
        {
          method: "events/stream",
          params: {
            name: "partner.heads_up",
            arguments: {},
            cursor: encodeCursor(at("2026-12-20", 0)),
            heartbeatMs: 30,
          },
        },
        Result,
        { signal: abort.signal, timeout: 10_000 },
      )
      .catch(() => "cancelled");

    await expect
      .poll(() => got.filter((g) => g.method.endsWith("heartbeat")).length, { timeout: 2_000 })
      .toBeGreaterThanOrEqual(2);
    expect(got[0]).toMatchObject({
      method: "notifications/events/active",
      params: { cursor: encodeCursor(at("2026-12-20", 0)), truncated: false, heartbeatMs: 30 },
    });
    expect(got[1]).toMatchObject({
      method: "notifications/events/event",
      params: { eventId: "partner.heads_up:2026-12-23", cursor: encodeCursor(at("2026-12-21", 9)) },
    });
    const sub = ((got[0]?.params._meta ?? {}) as Record<string, unknown>)[
      "io.modelcontextprotocol/subscriptionId"
    ];
    expect(sub).toBeDefined();
    for (const g of got) {
      expect(
        (g.params._meta as Record<string, unknown>)["io.modelcontextprotocol/subscriptionId"],
      ).toBe(sub);
    }
    expect(got.at(-1)?.params.cursor).toBe(encodeCursor(now));

    abort.abort();
    expect(await done).toBe("cancelled");
    const count = got.length;
    await new Promise((r) => setTimeout(r, 150));
    expect(got.length).toBe(count);
  });
});

// ---------------------------------------------------------------------------------------

describe("Claude Code channel", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("sends each reminder once, also across restarts", async () => {
    dir = await mkdtemp(join(tmpdir(), "flo-channel-"));
    const statePath = join(dir, "channel-state.json");
    const t = type("partner.heads_up");
    const sent: [string, Record<string, string>][] = [];
    const open = (now: number) =>
      startChannel({
        subscriptions: [{ type: t, args: t.args.parse({}) }],
        context: async () => partner,
        send: async (content, meta) => {
          sent.push([content, meta]);
        },
        statePath,
        now: () => now,
      });

    // Opened at 10:00, an hour after the 9:00 reminder: it still goes out, once.
    const first = open(at("2026-12-21", 10));
    expect((await first.check()).length).toBe(1);
    expect(await first.check()).toEqual([]);
    first.stop();
    expect(sent).toEqual([
      [
        expect.stringMatching(/^Anna's period could start in 2 days/),
        {
          event: "partner.heads_up",
          event_id: "partner.heads_up:2026-12-23",
          at: expect.any(String),
        },
      ],
    ]);
    expect(JSON.parse(await readFile(statePath, "utf8"))).toEqual({
      position: at("2026-12-21", 10),
    });

    const restarted = open(at("2026-12-21", 18));
    expect(await restarted.check()).toEqual([]);
    restarted.stop();

    // Nothing from days before the session started.
    await rm(statePath);
    const nextDay = open(at("2026-12-22", 10));
    expect(await nextDay.check()).toEqual([]);
    nextDay.stop();
    expect(sent).toHaveLength(1);
  });
});

describe("channel over stdio", () => {
  let dir: string | undefined;
  let client: Client | undefined;
  afterEach(async () => {
    await client?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("declares claude/channel and pushes a due heads-up into the session", async () => {
    dir = await mkdtemp(join(tmpdir(), "flo-channel-"));
    // A file whose next period is two days from the real today, so the heads-up is due now.
    const today = localToday();
    const file = join(dir, "for-my-partner.json");
    await writeFile(
      file,
      JSON.stringify(
        share({ lastPeriodStart: addDays(today, -26), createdAt: addDays(today, -1) }),
      ),
    );
    client = new Client({ name: "channel-test", version: "0.0.0" });
    const pushed = new Promise<Record<string, unknown>>((resolve) => {
      client?.setNotificationHandler(CHANNEL_METHOD, { params: z.looseObject({}) }, (p) => {
        // On a Monday the weekly summary comes too; wait for the heads-up.
        if ((p.meta as Record<string, string>)?.event === "partner.heads_up") resolve(p);
      });
    });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          "--import",
          "tsx",
          fileURLToPath(new URL("../src/index.ts", import.meta.url)),
          "--partner",
          file,
          "--journal",
          join(dir, "partner-journal.json"),
          "--channel",
          "--channel-hour",
          "0",
        ],
        env: { PATH: process.env.PATH ?? "" },
        stderr: "pipe",
      }),
    );
    expect(client.getServerCapabilities()?.experimental?.["claude/channel"]).toEqual({});
    const message = await pushed;
    expect(message).toMatchObject({
      content: expect.stringMatching(/^Anna's period could start in 2 days/),
      meta: { event: "partner.heads_up" },
    });
    const statePath = join(dir, "partner-channel-state.json");
    await expect
      .poll(async () => JSON.parse(await readFile(statePath, "utf8").catch(() => "{}")).position)
      .toBeTypeOf("number");
  });
});
