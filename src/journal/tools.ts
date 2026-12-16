/**
 * Tools that write to the journal: the person tells their assistant that a
 * period started or ended, or how they feel, and it is saved on their computer.
 */

import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { cycleStatus } from "../analysis/cycles.js";
import { addDays, type Day } from "../analysis/dates.js";
import { CycleStatusOutput, DayInput } from "../schemas.js";
import type { DataSource } from "../source.js";
import { DISCLAIMER } from "../tools.js";
import { type Journal, type JournalEntry, logDay, logPeriod, removeEntry } from "./journal.js";
import type { JournalStore } from "./store.js";

export const JOURNAL_TOOLS = [
  "flo_log_period",
  "flo_log_day",
  "flo_list_journal",
  "flo_remove_journal_entry",
] as const;

const Entry = z.object({
  id: z.string(),
  kind: z.enum(["period", "symptom", "mood"]),
  start: z.string().optional(),
  end: z.string().optional(),
  date: z.string().optional(),
  label: z.string().optional(),
  loggedAt: z.string(),
});

const Saved = z.object({
  journalFile: z.string().nullable().describe("null in demo mode: nothing is written to disk."),
  status: CycleStatusOutput.describe("Cycle status today, with the change applied."),
});

const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

const json = (output: Record<string, unknown>) => ({
  content: [{ type: "text" as const, text: JSON.stringify(output) }],
  structuredContent: output,
});

const describeEntries = (entries: JournalEntry[]) =>
  [...entries].sort((a, b) => {
    const da = a.kind === "period" ? a.start : a.date;
    const db = b.kind === "period" ? b.start : b.date;
    return da < db ? 1 : da > db ? -1 : 0;
  });

export function registerJournalTools(server: McpServer, source: DataSource, store: JournalStore) {
  const statusNow = async () => {
    const { data } = await source.load();
    return { ...cycleStatus(data, source.today()), disclaimer: DISCLAIMER };
  };
  const change = async <T>(fn: (journal: Journal, today: Day, now: string) => T) => {
    const today = source.today();
    return store.update((journal) => fn(journal, today, new Date().toISOString()));
  };

  server.registerTool(
    "flo_log_period",
    {
      title: "Log a period",
      description:
        "Saves that a period started (and/or ended) to the person's journal on their computer. " +
        "Use when they say their period started or ended, or to import period dates they give " +
        "you (for example read from Flo's PDF health report): call once per period with its " +
        "start and end. A start within a week of one already logged updates it instead of " +
        "adding a duplicate. With only an end, closes the latest period. The export file is " +
        "never changed. Returns the updated cycle status.",
      inputSchema: z.object({
        start: DayInput.optional().describe("First day of the period, YYYY-MM-DD."),
        end: DayInput.optional().describe("Last day of the period, YYYY-MM-DD, if it has ended."),
      }),
      outputSchema: Saved.extend({ entry: Entry, action: z.enum(["added", "updated"]) }),
      annotations: { title: "Log a period", ...WRITE, idempotentHint: true },
    },
    async ({ start, end }) => {
      try {
        const result = await change((j, today, now) =>
          logPeriod(j, { start: start ?? (end ? undefined : today), end }, today, now),
        );
        return json({
          entry: result.entry,
          action: result.action,
          journalFile: store.path,
          status: await statusNow(),
        });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "flo_log_day",
    {
      title: "Log symptoms or mood",
      description:
        "Saves symptoms and moods for a day (default today) to the person's journal, in their " +
        "own words, e.g. symptoms ['cramps', 'headache'], moods ['tired']. Only log what they " +
        "tell you; never infer it. Later pattern questions include these logs.",
      inputSchema: z.object({
        date: DayInput.optional().describe("Day to log, YYYY-MM-DD. Defaults to today."),
        symptoms: z.array(z.string().min(1).max(60)).max(12).optional(),
        moods: z.array(z.string().min(1).max(60)).max(12).optional(),
      }),
      outputSchema: Saved.extend({ added: z.array(Entry) }),
      annotations: { title: "Log symptoms or mood", ...WRITE },
    },
    async ({ date, symptoms, moods }) => {
      try {
        const added = await change((j, today, now) =>
          logDay(j, { date: date ?? today, symptoms, moods }, today, now),
        );
        return json({ added, journalFile: store.path, status: await statusNow() });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "flo_list_journal",
    {
      title: "List journal entries",
      description:
        "What the person has logged through the assistant (periods, symptoms, moods), newest " +
        "first, with the ids flo_remove_journal_entry needs.",
      inputSchema: z.object({
        since: DayInput.optional().describe("Only entries on or after this date."),
      }),
      outputSchema: z.object({
        journalFile: z.string().nullable(),
        entries: z.array(Entry),
      }),
      annotations: {
        title: "List journal entries",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ since }) => {
      try {
        const journal = await store.read();
        const from = since ?? addDays(source.today(), -3650);
        const entries = describeEntries(journal.entries).filter(
          (e) => (e.kind === "period" ? (e.end ?? e.start) : e.date) >= from,
        );
        return json({ journalFile: store.path, entries });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "flo_remove_journal_entry",
    {
      title: "Remove a journal entry",
      description:
        "Deletes one entry from the journal by id (from flo_list_journal), e.g. a period " +
        "logged by mistake. Only entries logged through the assistant can be removed; the Flo " +
        "export is never changed.",
      inputSchema: z.object({ id: z.string().min(1).max(20) }),
      outputSchema: Saved.extend({ removed: Entry }),
      annotations: { title: "Remove a journal entry", ...WRITE, destructiveHint: true },
    },
    async ({ id }) => {
      try {
        const removed = await change((j) => removeEntry(j, id));
        return json({ removed, journalFile: store.path, status: await statusNow() });
      } catch (error) {
        return fail(error);
      }
    },
  );
}
