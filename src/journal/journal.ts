/**
 * The journal: what the person logs through their assistant after (or instead
 * of) a Flo export. A period start, an end, a symptom or a mood. It lives in its
 * own small file and is merged over the export on every read, so the export is
 * never modified and a fresh export can be dropped in at any time.
 *
 * Browser-safe: no Node built-ins here; the file handling is in store.ts.
 */

import { median } from "../analysis/cycles.js";
import { addDays, type Day, diffDays, isDay, minDay } from "../analysis/dates.js";
import type { FloData, LogEvent, Period } from "../flo/types.js";

export const JOURNAL_FORMAT = "flo-export-mcp/journal";

export interface PeriodEntry {
  id: string;
  kind: "period";
  start: Day;
  /** Inclusive; absent while the period is ongoing. */
  end?: Day;
  loggedAt: string;
}

export type LogKind = "symptom" | "mood";

export interface LogEntry {
  id: string;
  kind: LogKind;
  date: Day;
  label: string;
  loggedAt: string;
}

export type JournalEntry = PeriodEntry | LogEntry;

export interface Journal {
  format: typeof JOURNAL_FORMAT;
  version: 1;
  entries: JournalEntry[];
}

export const emptyJournal = (): Journal => ({ format: JOURNAL_FORMAT, version: 1, entries: [] });

export class JournalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JournalError";
  }
}

/** A logged period start this close to another is treated as the same period. */
const SAME_PERIOD_DAYS = 7;
/** Longest a period can be logged as; longer usually means a missed "ended". */
const MAX_PERIOD_DAYS = 15;
const MAX_LABEL = 60;

const newId = (prefix: string, existing: JournalEntry[]) => {
  let n = existing.length + 1;
  const ids = new Set(existing.map((e) => e.id));
  while (ids.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
};

/** Validates a parsed journal file; throws a readable error for anything off. */
export function parseJournal(input: unknown): Journal {
  const j = input as Partial<Journal> | null;
  if (!j || typeof j !== "object" || j.format !== JOURNAL_FORMAT || !Array.isArray(j.entries)) {
    throw new JournalError("This file isn't a flo-export-mcp journal.");
  }
  const entries: JournalEntry[] = [];
  for (const e of j.entries as Partial<JournalEntry>[]) {
    if (!e || typeof e.id !== "string" || typeof e.loggedAt !== "string") continue;
    if (e.kind === "period" && isDay(String(e.start))) {
      const p = e as PeriodEntry;
      entries.push({
        id: p.id,
        kind: "period",
        start: p.start,
        ...(p.end && isDay(p.end) ? { end: p.end } : {}),
        loggedAt: p.loggedAt,
      });
    } else if (
      (e.kind === "symptom" || e.kind === "mood") &&
      isDay(String((e as LogEntry).date)) &&
      typeof (e as LogEntry).label === "string"
    ) {
      const l = e as LogEntry;
      entries.push({ id: l.id, kind: l.kind, date: l.date, label: l.label, loggedAt: l.loggedAt });
    }
  }
  return { format: JOURNAL_FORMAT, version: 1, entries };
}

export interface PeriodChange {
  entry: PeriodEntry;
  action: "added" | "updated";
}

/**
 * Records a period start and/or end. A start within a week of one already in
 * the journal updates that entry, so logging the same period twice (or
 * re-importing dates) doesn't duplicate it. With only an end, it closes the
 * latest period that started on or before that day.
 */
export function logPeriod(
  journal: Journal,
  input: { start?: Day; end?: Day },
  today: Day,
  now: string,
): PeriodChange {
  const { start, end } = input;
  if (!start && !end) throw new JournalError("Give a start date, an end date, or both.");
  for (const d of [start, end]) {
    if (d && diffDays(today, d) > 0) throw new JournalError(`${d} is in the future.`);
  }
  if (start && end) {
    if (end < start) throw new JournalError("The end date is before the start date.");
    if (diffDays(start, end) + 1 > MAX_PERIOD_DAYS) {
      throw new JournalError(`A period of more than ${MAX_PERIOD_DAYS} days can't be logged.`);
    }
  }

  const periods = journal.entries.filter((e): e is PeriodEntry => e.kind === "period");
  if (start) {
    const same = periods.find((p) => Math.abs(diffDays(p.start, start)) < SAME_PERIOD_DAYS);
    if (same) {
      same.start = start;
      if (end) same.end = end;
      else if (same.end && same.end < start) delete same.end;
      same.loggedAt = now;
      return { entry: same, action: "updated" };
    }
    const entry: PeriodEntry = {
      id: newId("p", journal.entries),
      kind: "period",
      start,
      ...(end ? { end } : {}),
      loggedAt: now,
    };
    journal.entries.push(entry);
    return { entry, action: "added" };
  }

  const endDay = end as Day;
  const open = periods
    .filter((p) => p.start <= endDay)
    .sort((a, b) => (a.start < b.start ? 1 : -1))[0];
  if (!open) {
    throw new JournalError(
      "There's no logged period start before that date. Log the start too (or instead).",
    );
  }
  if (diffDays(open.start, endDay) + 1 > MAX_PERIOD_DAYS) {
    throw new JournalError(
      `The latest logged start is ${open.start}, more than ${MAX_PERIOD_DAYS} days before. ` +
        "Log this period's start too.",
    );
  }
  open.end = endDay;
  open.loggedAt = now;
  return { entry: open, action: "updated" };
}

export function cleanLabel(label: string): string {
  const clean = label
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LABEL);
  if (!clean) throw new JournalError("A symptom or mood needs a name.");
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/** Adds symptoms and moods for a day; repeats of the same label that day are ignored. */
export function logDay(
  journal: Journal,
  input: { date: Day; symptoms?: string[]; moods?: string[] },
  today: Day,
  now: string,
): LogEntry[] {
  if (diffDays(today, input.date) > 0) throw new JournalError(`${input.date} is in the future.`);
  const added: LogEntry[] = [];
  const items: [LogKind, string][] = [
    ...(input.symptoms ?? []).map((s): [LogKind, string] => ["symptom", s]),
    ...(input.moods ?? []).map((m): [LogKind, string] => ["mood", m]),
  ];
  if (items.length === 0) throw new JournalError("Name at least one symptom or mood.");
  for (const [kind, raw] of items) {
    const label = cleanLabel(raw);
    const exists = journal.entries.some(
      (e) =>
        e.kind === kind && e.date === input.date && e.label.toLowerCase() === label.toLowerCase(),
    );
    if (exists) continue;
    const entry: LogEntry = {
      id: newId(kind === "symptom" ? "s" : "m", journal.entries),
      kind,
      date: input.date,
      label,
      loggedAt: now,
    };
    journal.entries.push(entry);
    added.push(entry);
  }
  return added;
}

export function removeEntry(journal: Journal, id: string): JournalEntry {
  const index = journal.entries.findIndex((e) => e.id === id);
  if (index < 0) throw new JournalError(`No journal entry with id ${id}.`);
  const [removed] = journal.entries.splice(index, 1);
  return removed as JournalEntry;
}

const CATEGORY: Record<LogKind, string> = { symptom: "Symptom", mood: "Mood" };

/**
 * The export with the journal laid over it. A journal period that starts
 * within a week of an exported one replaces it (the person corrected it);
 * others are added. An ongoing period is assumed to last the person's typical
 * period length, but never past today.
 */
export function applyJournal(data: FloData, journal: Journal, today: Day): FloData {
  if (journal.entries.length === 0) return data;
  const typical = Math.round(
    median(data.periods.map((p) => diffDays(p.start, p.end) + 1).filter((n) => n <= 10)) ?? 5,
  );

  const periods: Period[] = data.periods.map((p) => ({ ...p }));
  for (const e of journal.entries) {
    if (e.kind !== "period") continue;
    const end = e.end ?? minDay(addDays(e.start, typical - 1), maxOf(e.start, today));
    const flow = Array.from({ length: diffDays(e.start, end) + 1 }, () => null);
    const period: Period = { start: e.start, end, flow, pregnant: false };
    const same = periods.findIndex((p) => Math.abs(diffDays(p.start, e.start)) < SAME_PERIOD_DAYS);
    if (same >= 0) periods[same] = period;
    else periods.push(period);
  }
  periods.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  // A corrected start can make two periods overlap; trim the earlier one.
  for (let i = 0; i + 1 < periods.length; i++) {
    const a = periods[i] as Period;
    const b = periods[i + 1] as Period;
    if (a.end >= b.start) {
      a.end = addDays(b.start, -1);
      a.flow = a.flow.slice(0, Math.max(1, diffDays(a.start, a.end) + 1));
      if (a.end < a.start) a.end = a.start;
    }
  }

  const events: LogEvent[] = [...data.events];
  for (const e of journal.entries) {
    if (e.kind === "period") continue;
    events.push({ date: e.date, category: CATEGORY[e.kind], subcategory: e.label, label: e.label });
  }
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  return { ...data, periods, events };
}

const maxOf = (a: Day, b: Day) => (a > b ? a : b);
