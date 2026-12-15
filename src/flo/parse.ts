/**
 * Parser for the JSON file Flo sends when you ask for your data
 * (Profile → Help → Contact us / My data → "Request my data").
 *
 * Flo has never published this format. The layout below follows what several
 * independent open-source importers read and agree on (SparkyFitness,
 * Mensinator, flo-to-drip, bloom, flo2dinks):
 *
 *   operationalData.cycles[]            { period_start_date, period_end_date,
 *                                         period_intensity, pregnant, … }
 *   operationalData.notes[]             { text, date }
 *   point_events_manual_v2[]            { category, subcategory, date,
 *                                         local_date, value }
 *
 * The events array has been seen in three places, so all three are tried.
 * The parser is deliberately lenient: anything it cannot read is counted in
 * `meta.skipped` instead of failing the whole file.
 */

import { addDays, type Day, diffDays, parseFloDay } from "../analysis/dates.js";
import type { EventsLayout, FloData, FlowLevel, LogEvent, Note, Period } from "./types.js";

/** Periods longer than this are almost certainly logging mistakes. */
const MAX_PERIOD_DAYS = 20;

const FLOW_BY_NUMBER: Record<string, FlowLevel> = {
  "0": "spotting",
  "1": "light",
  "2": "medium",
  "3": "heavy",
};

const FLOW_BY_WORD: Record<string, FlowLevel> = {
  spotting: "spotting",
  light: "light",
  medium: "medium",
  heavy: "heavy",
};

/**
 * Flo's internal names that do not read well as-is. Anything not listed here
 * is turned from `CamelCase` into words, so unknown names still come out fine.
 */
const LABELS: Record<string, string> = {
  DrawingPain: "Cramps",
  LowerAbdominalPain: "Lower abdominal pain",
  TenderBreasts: "Tender breasts",
  Swings: "Mood swings",
  Eggwhite: "Egg-white discharge",
  ClumpyWhite: "Clumpy white discharge",
  SexProtected: "Protected sex",
  SexUnprotected: "Unprotected sex",
  SexNone: "No sex",
  HighDrive: "High sex drive",
  LowDrive: "Low sex drive",
  NeutralDrive: "Neutral sex drive",
  FaintLine: "Faint line",
  OtherMethods: "Ovulation (other methods)",
  EverythingFine: "Everything is fine",
  VeryselfCritical: "Very self-critical",
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function words(name: string): string {
  const spaced = name
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function labelFor(subcategory: string, category: string): string {
  if (!subcategory || subcategory === "N/A") return words(category);
  return LABELS[subcategory] ?? words(subcategory);
}

function parseFlow(value: unknown): FlowLevel | null {
  if (value === null || value === undefined) return null;
  const key = String(value).trim().toLowerCase();
  return FLOW_BY_NUMBER[key] ?? FLOW_BY_WORD[key] ?? null;
}

/** `period_intensity` is JSON *text* mapping period-day index → 0..3. */
function parseIntensity(value: unknown): Map<number, FlowLevel> {
  const levels = new Map<number, FlowLevel>();
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return levels;
    }
  }
  for (const [index, level] of Object.entries(asRecord(parsed) ?? {})) {
    const flow = parseFlow(level);
    const i = Number(index);
    if (flow && Number.isInteger(i) && i >= 0) levels.set(i, flow);
  }
  return levels;
}

export function findEvents(root: JsonRecord): { events: unknown; layout: EventsLayout } {
  const operational = asRecord(root.operationalData);
  if (Array.isArray(operational?.point_events_manual_v2)) {
    return {
      events: operational.point_events_manual_v2,
      layout: "operationalData.point_events_manual_v2",
    };
  }
  if (Array.isArray(root.point_events_manual_v2)) {
    return { events: root.point_events_manual_v2, layout: "point_events_manual_v2" };
  }
  const nested = asRecord(root.pointEventsManualData)?.point_events_manual_v2;
  if (Array.isArray(nested)) {
    return { events: nested, layout: "pointEventsManualData.point_events_manual_v2" };
  }
  return { events: [], layout: "none" };
}

export class NotAFloExportError extends Error {
  constructor() {
    super(
      "This JSON file does not look like a Flo data export: it has no " +
        "`operationalData.cycles` and no `point_events_manual_v2`. Point the server at the " +
        "JSON file from the archive Flo emailed you.",
    );
    this.name = "NotAFloExportError";
  }
}

export function parseFloExport(input: unknown): FloData {
  const root = asRecord(input);
  if (!root) throw new NotAFloExportError();
  const operational = asRecord(root.operationalData);
  const rawCycles = operational?.cycles;
  const { events: rawEvents, layout } = findEvents(root);
  if (!Array.isArray(rawCycles) && layout === "none") throw new NotAFloExportError();

  const skipped: Record<string, number> = {};
  const skip = (reason: string) => {
    skipped[reason] = (skipped[reason] ?? 0) + 1;
  };

  // --- Periods -------------------------------------------------------------
  const byStart = new Map<Day, Period>();
  for (const raw of Array.isArray(rawCycles) ? rawCycles : []) {
    const cycle = asRecord(raw);
    const start = parseFloDay(cycle?.period_start_date);
    if (!start) {
      skip("period_without_start_date");
      continue;
    }
    let end = parseFloDay(cycle?.period_end_date) ?? start;
    if (end < start) {
      skip("period_ends_before_it_starts");
      continue;
    }
    if (diffDays(start, end) + 1 > MAX_PERIOD_DAYS) {
      skip("period_longer_than_20_days_truncated");
      end = addDays(start, MAX_PERIOD_DAYS - 1);
    }
    const length = diffDays(start, end) + 1;
    const intensity = parseIntensity(cycle?.period_intensity);
    const flow = Array.from({ length }, (_, i) => intensity.get(i) ?? null);
    const pregnant = cycle?.pregnant === true || cycle?.pregnant === "true";
    if (byStart.has(start)) skip("duplicate_period");
    byStart.set(start, { start, end, flow, pregnant });
  }
  const periods = [...byStart.values()].sort((a, b) => (a.start < b.start ? -1 : 1));
  // A period cannot run into the next one; clip it to the day before.
  for (let i = 0; i + 1 < periods.length; i++) {
    const p = periods[i] as Period;
    const nextStart = (periods[i + 1] as Period).start;
    if (p.end >= nextStart) {
      skip("overlapping_period_clipped");
      p.end = addDays(nextStart, -1);
      p.flow = p.flow.slice(0, diffDays(p.start, p.end) + 1);
    }
  }

  // --- Manual events ------------------------------------------------------
  const events: LogEvent[] = [];
  for (const raw of rawEvents as unknown[]) {
    const event = asRecord(raw);
    // `local_date` is the person's own calendar day; `date` may be the same
    // moment in UTC and so a day off. Prefer the local one.
    const date = parseFloDay(event?.local_date) ?? parseFloDay(event?.date);
    const category = typeof event?.category === "string" ? event.category.trim() : "";
    const subcategory = typeof event?.subcategory === "string" ? event.subcategory.trim() : "";
    if (!date) {
      skip("event_without_date");
      continue;
    }
    if (!category) {
      skip("event_without_category");
      continue;
    }
    const value = event?.value;
    const entry: LogEvent = {
      date,
      category,
      subcategory: subcategory === "N/A" ? "" : subcategory,
      label: labelFor(subcategory, category),
    };
    if (
      (typeof value === "number" && Number.isFinite(value)) ||
      (typeof value === "string" && value.trim() !== "")
    ) {
      entry.value = value;
    }
    events.push(entry);

    // A flow level logged on a period day refines that day's flow.
    if (/^(period|menstrual_?flow|flow)$/i.test(category)) {
      const level = parseFlow(subcategory) ?? parseFlow(value);
      const period = periods.find((p) => p.start <= date && date <= p.end);
      if (level && period) period.flow[diffDays(period.start, date)] = level;
    }
  }
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // --- Notes --------------------------------------------------------------
  const notes: Note[] = [];
  for (const raw of Array.isArray(operational?.notes) ? operational.notes : []) {
    const note = asRecord(raw);
    const text = typeof note?.text === "string" ? note.text.trim() : "";
    if (!text) continue;
    const date = parseFloDay(note?.date);
    if (!date) {
      skip("note_without_date");
      continue;
    }
    notes.push({ date, text });
  }
  notes.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  return { periods, events, notes, meta: { eventsLayout: layout, skipped } };
}
