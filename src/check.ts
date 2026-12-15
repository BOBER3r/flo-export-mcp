/**
 * `--check`: a structural report on a real export, for finding parser gaps
 * without seeing anyone's data. It lists field names, value *shapes* (digits
 * replaced by 9), counts and tool results, and never dates, values or note
 * text, so a person can share it when something doesn't load right.
 */

import { cycleStatus } from "./analysis/cycles.js";
import type { Day } from "./analysis/dates.js";
import { findEvents, parseFloExport } from "./flo/parse.js";
import type { FloData } from "./flo/types.js";
import { type ToolContext, toolsFor } from "./tools.js";

/** Categories the parser and the tools are known to handle. */
export const KNOWN_CATEGORIES = new Set([
  "Period",
  "Symptom",
  "Mood",
  "Fluid",
  "Sex",
  "Disturber",
  "Bbt",
  "OvulationTest",
  "Ovulation",
  "PregnancyTest",
]);

type JsonRecord = Record<string, unknown>;

const asRecord = (v: unknown): JsonRecord | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as JsonRecord) : null;

/** The shape of a value with its content removed. */
export function shapeOf(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "missing";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "number(non-finite)";
    return Number.isInteger(value)
      ? `int(${String(Math.abs(value)).length} digits)`
      : "number(decimal)";
  }
  if (typeof value === "string") {
    const t = value.trim();
    if (t === "") return '""';
    if (/^[\d\s.:+\-TZ/]+$/.test(t)) return `"${t.replace(/\d/g, "9").slice(0, 32)}"`;
    if (/^[[{]/.test(t)) {
      try {
        const parsed: unknown = JSON.parse(t);
        return `json-text(${Array.isArray(parsed) ? "array" : typeof parsed})`;
      } catch {
        return "text(not json)";
      }
    }
    return "text";
  }
  if (Array.isArray(value)) return "array";
  return typeof value;
}

class Tally {
  private counts = new Map<string, number>();
  add(key: string) {
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }
  top(n = 4): string[] {
    return [...this.counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([k, c]) => `${k} ×${c}`);
  }
  get size() {
    return this.counts.size;
  }
}

/**
 * Field names pass through; keys that look like data (dates, IDs, emails) are
 * masked so they don't leak.
 */
function maskKey(key: string): string {
  if (key.length > 48) return "(long key)";
  const digits = key.replace(/\D/g, "").length;
  if (digits >= 4 || /@/.test(key) || /^[0-9a-f-]{16,}$/i.test(key)) {
    return key.replace(/\d/g, "9").replace(/[^9\-_:.T]/g, "x");
  }
  return key;
}

const MAX_KEYS = 40;

function describeContainer(record: JsonRecord | null): string[] {
  if (!record) return [];
  const seen = new Map<string, number>();
  for (const [k, v] of Object.entries(record)) {
    const label = `${maskKey(k)}${Array.isArray(v) ? `[${v.length}]` : asRecord(v) ? "{}" : ""}`;
    seen.set(label, (seen.get(label) ?? 0) + 1);
  }
  const labels = [...seen.entries()].map(([l, n]) => (n > 1 ? `${l} ×${n}` : l));
  return labels.length > MAX_KEYS
    ? [...labels.slice(0, MAX_KEYS), `+${labels.length - MAX_KEYS} more`]
    : labels;
}

/** The root's keys, then the keys of each object directly under it. */
function describeStructure(root: JsonRecord | null): string[] {
  if (!root) return ["(root): not an object"];
  const lines = [`(root): ${describeContainer(root).join(", ") || "(empty)"}`];
  let shown = 0;
  for (const [k, v] of Object.entries(root)) {
    const child = asRecord(v);
    if (!child || shown >= 10) continue;
    shown++;
    lines.push(`${maskKey(k)}: ${describeContainer(child).join(", ") || "(empty)"}`);
  }
  return lines;
}

/** Subcategory names are Flo's identifiers; anything that looks typed by a person is hidden. */
const safeName = (name: string) =>
  /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name) ? name : "(custom text)";

function fieldsAndShapes(items: unknown[], shapeFields: string[]) {
  const fields = new Set<string>();
  const shapes: Record<string, Tally> = {};
  for (const f of shapeFields) shapes[f] = new Tally();
  for (const item of items) {
    const r = asRecord(item);
    if (!r) {
      fields.add(`(non-object: ${shapeOf(item)})`);
      continue;
    }
    for (const k of Object.keys(r)) fields.add(maskKey(k));
    for (const f of shapeFields) shapes[f]?.add(shapeOf(r[f]));
  }
  return { fields: [...fields].sort(), shapes };
}

export interface ToolResult {
  name: string;
  ok: boolean;
  problem?: string;
}

export interface CheckReport {
  ok: boolean;
  warnings: string[];
  structure: string[];
  eventsLayout: string;
  counts: { periods: number; periodsWithFlow: number; events: number; notes: number };
  years: { from: number | null; to: number | null };
  skipped: Record<string, number>;
  fields: { cycles: string[]; events: string[]; notes: string[] };
  shapes: Record<string, string[]>;
  categories: string[];
  unknownCategories: string[];
  todayBasis: string;
  tools: ToolResult[];
}

function runTools(data: FloData, today: Day): ToolResult[] {
  const ctx: ToolContext = {
    data,
    today,
    includeNotes: true,
    source: { kind: "export", file: null, sizeBytes: null, modified: null },
  };
  return toolsFor(true).map((def) => {
    try {
      const args = def.inputSchema.parse({});
      const out = def.outputSchema.safeParse(def.run(ctx, args));
      if (out.success) return { name: def.name, ok: true };
      const issue = out.error.issues[0];
      return {
        name: def.name,
        ok: false,
        problem: `output doesn't match its schema at ${issue?.path.join(".") || "(root)"}: ${issue?.message}`,
      };
    } catch (error) {
      return {
        name: def.name,
        ok: false,
        problem: `threw ${error instanceof Error ? error.name : "an error"}`,
      };
    }
  });
}

export function checkExport(raw: unknown, today: Day): CheckReport {
  const root = asRecord(raw);
  const operational = asRecord(root?.operationalData);
  const rawCycles = Array.isArray(operational?.cycles) ? operational.cycles : [];
  const rawNotes = Array.isArray(operational?.notes) ? operational.notes : [];
  const { events: found, layout } = root ? findEvents(root) : { events: [], layout: "none" };
  const rawEvents = Array.isArray(found) ? found : [];

  const cycles = fieldsAndShapes(rawCycles, [
    "period_start_date",
    "period_end_date",
    "period_intensity",
    "pregnant",
  ]);
  const events = fieldsAndShapes(rawEvents, ["date", "local_date", "value"]);
  const notes = fieldsAndShapes(rawNotes, ["date"]);

  const shapes: Record<string, string[]> = {};
  for (const [prefix, group] of [
    ["cycles", cycles.shapes],
    ["events", events.shapes],
    ["notes", notes.shapes],
  ] as const) {
    for (const [field, tally] of Object.entries(group)) {
      if (tally.size > 0) shapes[`${prefix}.${field}`] = tally.top();
    }
  }

  const warnings: string[] = [];
  const base = {
    structure: describeStructure(root),
    eventsLayout: layout,
    fields: { cycles: cycles.fields, events: events.fields, notes: notes.fields },
    shapes,
  };

  let data: FloData;
  try {
    data = parseFloExport(raw);
  } catch {
    return {
      ...base,
      ok: false,
      warnings: [
        "Not recognised as a Flo export: no operationalData.cycles and no point_events_manual_v2.",
      ],
      counts: { periods: 0, periodsWithFlow: 0, events: 0, notes: 0 },
      years: { from: null, to: null },
      skipped: {},
      categories: [],
      unknownCategories: [],
      todayBasis: "unavailable",
      tools: [],
    };
  }

  const categories = new Set<string>();
  const unknown = new Map<string, Set<string>>();
  for (const e of data.events) {
    if (KNOWN_CATEGORIES.has(e.category)) {
      categories.add(e.category);
    } else {
      const subs = unknown.get(e.category) ?? new Set<string>();
      if (e.subcategory) subs.add(e.subcategory);
      unknown.set(e.category, subs);
    }
  }

  const years = data.periods.map((p) => Number(p.start.slice(0, 4)));
  const periodsWithFlow = data.periods.filter((p) => p.flow.some((f) => f !== null)).length;
  const tools = runTools(data, today);

  if (data.periods.length === 0) {
    warnings.push("No periods were read. Cycle tools will have nothing to work with.");
  } else if (data.periods.length < 3) {
    warnings.push("Fewer than 3 periods: stats and patterns need at least 3 complete cycles.");
  }
  if (rawCycles.length > 0 && periodsWithFlow === 0) {
    warnings.push("No flow levels were read from any period (period_intensity format?).");
  }
  if (rawEvents.length === 0) {
    warnings.push(
      "No daily logs (symptoms, moods…) found. If you logged them in Flo, they are stored " +
        "somewhere this parser doesn't look yet: the key lists above show where.",
    );
  }
  const skippedTotal = Object.values(data.meta.skipped).reduce((a, b) => a + b, 0);
  const rawTotal = rawCycles.length + rawEvents.length + rawNotes.length;
  if (rawTotal > 0 && skippedTotal / rawTotal > 0.1) {
    warnings.push(`${Math.round((skippedTotal / rawTotal) * 100)}% of entries were skipped.`);
  }
  if (unknown.size > 0) {
    warnings.push("Some log categories are new to this parser; they're kept but not interpreted.");
  }

  return {
    ...base,
    ok: tools.every((t) => t.ok) && data.periods.length > 0,
    warnings,
    counts: {
      periods: data.periods.length,
      periodsWithFlow,
      events: data.events.length,
      notes: data.notes.length,
    },
    years: {
      from: years.length ? Math.min(...years) : null,
      to: years.length ? Math.max(...years) : null,
    },
    skipped: data.meta.skipped,
    categories: [...categories].sort(),
    unknownCategories: [...unknown.entries()]
      .sort()
      .map(([c, subs]) =>
        subs.size
          ? `${safeName(c)} (${[...new Set([...subs].map(safeName))].sort().join(", ")})`
          : safeName(c),
      ),
    todayBasis: cycleStatus(data, today).basis,
    tools,
  };
}

export function formatReport(r: CheckReport, version: string): string {
  const list = (xs: string[]) => (xs.length ? xs.join(", ") : "(none)");
  const lines = [
    `flo-export-mcp ${version}: export check`,
    "",
    "This lists how your export is structured, not what's in it: no dates, values or note text.",
    "Read it before sharing, and delete any line you'd rather keep private.",
    "",
    `Result: ${r.ok ? "OK" : "PROBLEMS FOUND"}`,
    ...r.warnings.map((w) => `  ! ${w}`),
    "",
    "File",
    ...r.structure.map((line) => `  ${line}`),
    `  daily logs found at: ${r.eventsLayout}`,
    "",
    "Read",
    `  periods: ${r.counts.periods} (${r.counts.periodsWithFlow} with flow levels)`,
    `  daily logs: ${r.counts.events}, notes: ${r.counts.notes}`,
    `  years: ${r.years.from ?? "?"}–${r.years.to ?? "?"}`,
    `  skipped: ${list(Object.entries(r.skipped).map(([k, n]) => `${k} ×${n}`))}`,
    `  today: ${r.todayBasis}`,
    "",
    "Fields",
    `  cycles[]: ${list(r.fields.cycles)}`,
    `  logs[]: ${list(r.fields.events)}`,
    `  notes[]: ${list(r.fields.notes)}`,
    "",
    "Value shapes",
    ...Object.entries(r.shapes).map(([k, v]) => `  ${k}: ${v.join(", ")}`),
    "",
    `Log categories: ${list(r.categories)}`,
    ...(r.unknownCategories.length ? [`  new to the parser: ${list(r.unknownCategories)}`] : []),
    "",
    "Tools",
    ...r.tools.map((t) => (t.ok ? `  ok    ${t.name}` : `  FAIL  ${t.name}: ${t.problem}`)),
  ];
  return `${lines.join("\n")}\n`;
}
