/**
 * Events this server can raise (MCP Events extension, SEP-3415).
 *
 * Every event here is computed, not observed: "your period is expected in two days" becomes
 * due at a fixed local hour on a given day, from the same estimates the tools use. So an
 * occurrence is a pure function of (data, event type, arguments, day). That gives stable
 * event ids, replay from any cursor inside the retention window, and nothing to store.
 */
import * as z from "zod/v4";
import { cycleStatus } from "../analysis/cycles.js";
import { addDays, type Day, diffDays, localToday } from "../analysis/dates.js";
import type { FloData } from "../flo/types.js";
import { type PartnerShare, partnerStatus } from "../share/partner.js";

export interface Occurrence {
  eventId: string;
  name: string;
  /** ISO 8601, UTC. */
  timestamp: string;
  /** `timestamp` in milliseconds since the epoch, for ordering and cursors. */
  at: number;
  data: Record<string, unknown> & { message: string };
}

/** An event type over a context `C` (her data, or the partner file). */
export interface EventType<C> {
  name: string;
  title: string;
  description: string;
  /** Validates and fills defaults. Throws a ZodError on bad input. */
  args: z.ZodType<Record<string, unknown>>;
  inputSchema: Record<string, unknown>;
  payloadSchema: Record<string, unknown>;
  /** The occurrence due on `day` for these (already parsed) arguments, if any. */
  on(context: C, day: Day, args: Record<string, unknown>): Occurrence | null;
}

/** How far back a cursor may replay. Older cursors are clamped and reported as `truncated`. */
export const RETENTION_MS = 31 * 24 * 60 * 60 * 1000;

const HOUR = z
  .number()
  .int()
  .min(0)
  .max(23)
  .default(9)
  .describe("Local hour (0-23) the event fires at. Default 9.");
const DAYS_BEFORE = z
  .number()
  .int()
  .min(0)
  .max(14)
  .default(2)
  .describe("How many days before the expected date. Default 2.");

/** Local wall-clock instant of `day` at `hour`:00. */
export function instantOf(day: Day, hour: number): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, hour, 0, 0, 0);
}

function fmt(day: Day): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function inWords(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return `in ${days} days`;
}

function occurrence(
  name: string,
  key: string,
  day: Day,
  hour: number,
  data: Occurrence["data"],
): Occurrence {
  const at = instantOf(day, hour);
  return { eventId: `${name}:${key}`, name, timestamp: at.toISOString(), at: at.getTime(), data };
}

function inputSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
  delete out.$schema;
  return out;
}

function define<C, A extends Record<string, unknown>>(def: {
  name: string;
  title: string;
  description: string;
  args: z.ZodType<A>;
  payload: Record<string, unknown>;
  on(context: C, day: Day, args: A): Occurrence | null;
}): EventType<C> {
  return {
    name: def.name,
    title: def.title,
    description: def.description,
    args: def.args as unknown as z.ZodType<Record<string, unknown>>,
    inputSchema: inputSchemaOf(def.args),
    payloadSchema: {
      type: "object",
      properties: {
        message: { type: "string", description: "One line to show a person." },
        ...def.payload,
      },
      required: ["message"],
    },
    on: (context, day, args) => def.on(context, day, args as A),
  };
}

const RANGE = {
  expected: { type: "string", format: "date" },
  earliest: { type: "string", format: "date" },
  latest: { type: "string", format: "date" },
  inDays: { type: "integer" },
} as const;

// ---------------------------------------------------------------------------------------
// Her own data

export const SELF_EVENTS: EventType<FloData>[] = [
  define({
    name: "cycle.period_expected_soon",
    title: "Period expected soon",
    description:
      "Once per expected period: `daysBefore` days ahead of the expected date, at the local " +
      "`hour`. A calendar estimate from logged periods, not for contraception.",
    args: z.object({ daysBefore: DAYS_BEFORE, hour: HOUR }),
    payload: RANGE,
    on(data, day, a) {
      const next = cycleStatus(data, day).nextPeriod;
      if (!next || next.inDays !== a.daysBefore) return null;
      return occurrence("cycle.period_expected_soon", next.expected, day, a.hour, {
        message:
          `Your period is expected ${inWords(a.daysBefore)}, around ${fmt(next.expected)} ` +
          `(likely ${fmt(next.earliest)} – ${fmt(next.latest)}).`,
        ...next,
      });
    },
  }),
  define({
    name: "cycle.period_late",
    title: "Period later than expected",
    description:
      "Once, when no new period is logged `daysLate` days after the expected date. Cycles vary: " +
      "a nudge to log it if it started, not a medical signal.",
    args: z.object({
      daysLate: z
        .number()
        .int()
        .min(1)
        .max(30)
        .default(3)
        .describe("Days past the expected date. Default 3."),
      hour: HOUR,
    }),
    payload: { expectedWas: { type: "string", format: "date" }, daysLate: { type: "integer" } },
    on(data, day, a) {
      if (cycleStatus(data, day).daysLate !== a.daysLate) return null;
      const expectedWas = addDays(day, -a.daysLate);
      return occurrence("cycle.period_late", expectedWas, day, a.hour, {
        message:
          `Your period was expected around ${fmt(expectedWas)}, ${a.daysLate} days ago, and no ` +
          "new one is logged. If it started, say so and the estimates will catch up.",
        expectedWas,
        daysLate: a.daysLate,
      });
    },
  }),
  define({
    name: "cycle.daily_brief",
    title: "Daily cycle brief",
    description: "Every day at the local `hour`: cycle day, phase and the next expected period.",
    args: z.object({ hour: HOUR }),
    payload: {
      date: { type: "string", format: "date" },
      cycleDay: { type: "integer" },
      phase: { type: ["string", "null"] },
      nextExpected: { type: ["string", "null"], format: "date" },
      inDays: { type: ["integer", "null"] },
    },
    on(data, day, a) {
      const s = cycleStatus(data, day);
      if (s.cycleDay === null) return null;
      const next = s.nextPeriod;
      return occurrence("cycle.daily_brief", day, day, a.hour, {
        message:
          `Day ${s.cycleDay} of your cycle${s.phase ? ` (${s.phase} phase)` : ""}.` +
          (next ? ` Next period expected ${fmt(next.expected)}, ${inWords(next.inDays)}.` : ""),
        date: day,
        cycleDay: s.cycleDay,
        phase: s.phase,
        nextExpected: next?.expected ?? null,
        inDays: next?.inDays ?? null,
      });
    },
  }),
];

// ---------------------------------------------------------------------------------------
// Partner mode: only what her partner file holds, plus starts she told him about

export interface PartnerContext {
  share: PartnerShare;
  heard: Day[];
}

const WISHES = {
  wishes: { type: ["string", "null"], description: "What she wrote helps her, in her words." },
} as const;

export const PARTNER_EVENTS: EventType<PartnerContext>[] = [
  define({
    name: "partner.heads_up",
    title: "Heads-up before her period",
    description:
      "Once per expected period, `daysBefore` days ahead, from the file she shared. For " +
      "planning something considerate, never for monitoring her.",
    args: z.object({ daysBefore: DAYS_BEFORE, hour: HOUR }),
    payload: { ...RANGE, ...WISHES },
    on({ share, heard }, day, a) {
      const s = partnerStatus(share, heard, day);
      const next = s.nextPeriod;
      if (!next || next.inDays !== a.daysBefore) return null;
      return occurrence("partner.heads_up", next.expected, day, a.hour, {
        message:
          `${s.name}'s period could start ${inWords(a.daysBefore)}, around ` +
          `${fmt(next.expected)} (${fmt(next.earliest)} – ${fmt(next.latest)}).` +
          (s.wishes ? ` What she says helps: ${s.wishes}` : " Ask her what would help."),
        ...next,
        wishes: s.wishes,
      });
    },
  }),
  define({
    name: "partner.weekly",
    title: "Weekly heads-up",
    description:
      "Once a week on `weekday` at the local `hour`: where she probably is in her cycle.",
    args: z.object({
      weekday: z
        .number()
        .int()
        .min(0)
        .max(6)
        .default(1)
        .describe("0 = Sunday … 6 = Saturday. Default 1 (Monday)."),
      hour: HOUR,
    }),
    payload: {
      date: { type: "string", format: "date" },
      state: { type: "string" },
      nextExpected: { type: ["string", "null"], format: "date" },
      ...WISHES,
    },
    on({ share, heard }, day, a) {
      if (instantOf(day, 12).getDay() !== a.weekday) return null;
      const s = partnerStatus(share, heard, day);
      if (s.state === "unknown") return null;
      return occurrence("partner.weekly", day, day, a.hour, {
        message: s.headline,
        date: day,
        state: s.state,
        nextExpected: s.nextPeriod?.expected ?? null,
        wishes: s.wishes,
      });
    },
  }),
];

// ---------------------------------------------------------------------------------------
// Evaluation over a time window

/** Occurrences due in the window (from, to], oldest first. */
export function dueBetween<C>(
  type: EventType<C>,
  context: C,
  args: Record<string, unknown>,
  from: number,
  to: number,
): Occurrence[] {
  if (to <= from) return [];
  const out: Occurrence[] = [];
  // An instant at hour h of day D lies on D in local time, so scanning the local days of the
  // window (one spare day each side for DST) finds every occurrence.
  const last = addDays(localToday(new Date(to)), 1);
  for (let day = addDays(localToday(new Date(from)), -1); diffDays(day, last) >= 0; ) {
    const o = type.on(context, day, args);
    if (o && o.at > from && o.at <= to) out.push(o);
    day = addDays(day, 1);
  }
  return out;
}

/** The next instant after `now` at which an event with these arguments could fire. */
export function nextFireAt(args: Record<string, unknown>, now: number): number {
  const hour = typeof args.hour === "number" ? args.hour : 9;
  const today = localToday(new Date(now));
  const at = instantOf(today, hour).getTime();
  return at > now ? at : instantOf(addDays(today, 1), hour).getTime();
}

/** Opaque to clients: the instant a subscription has been checked up to. */
export function encodeCursor(at: number): string {
  return `t${Math.floor(at)}`;
}

export function decodeCursor(cursor: string): number | null {
  const m = /^t(\d{1,15})$/.exec(cursor);
  return m ? Number(m[1]) : null;
}
