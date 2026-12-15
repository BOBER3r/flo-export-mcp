/**
 * A calendar file (iCalendar, RFC 5545) a person makes from her own export
 * and chooses to send to a partner. It holds only expected period dates for
 * the coming months: no history, symptoms, moods, sex logs, notes, and no
 * fertile window (calendar estimates must never be used as contraception).
 */

import { addDays, type Day } from "../analysis/dates.js";
import type { Forecast } from "../analysis/forecast.js";

export interface PartnerCalendarOptions {
  /** Shown in event titles, e.g. "Anna: period expected". Optional. */
  name?: string;
  /** Add a "Premenstrual week" event before each expected period. */
  includePremenstrual?: boolean;
  /** Days before the expected date for the reminder (default 2). */
  remindDaysBefore?: number;
  /** For DTSTAMP; defaults to now. */
  now?: Date;
}

const DISCLAIMER =
  "Calendar estimate from logged data, made with flo-export-mcp. Not medical advice and never " +
  "a method of contraception.";

const compact = (day: Day) => day.replaceAll("-", "");

function readable(day: Day): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Escapes a TEXT value (RFC 5545 §3.3.11). */
function text(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** Folds a content line to at most 75 octets (RFC 5545 §3.1). */
export function fold(line: string): string {
  const bytes = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let size = 0;
  for (const ch of line) {
    const n = bytes.encode(ch).length;
    const limit = parts.length === 0 ? 75 : 74; // continuation lines start with a space
    if (size + n > limit) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += ch;
    size += n;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

/** Keeps a display name short and plain. */
export function cleanName(name: string | undefined): string {
  return (name ?? "")
    .replace(/[\p{C}<>]/gu, "")
    .trim()
    .slice(0, 40);
}

function stamp(now: Date): string {
  return `${now.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
}

export function partnerCalendar(forecast: Forecast, options: PartnerCalendarOptions = {}): string {
  if (forecast.periods.length === 0) {
    throw new Error(forecast.notes[0] ?? "There are no expected periods to put in a calendar.");
  }
  const name = cleanName(options.name);
  const remind = Math.min(Math.max(Math.round(options.remindDaysBefore ?? 2), 0), 7);
  const dtstamp = stamp(options.now ?? new Date());
  const title = (what: string) =>
    name ? `${name}: ${what}` : what[0]?.toUpperCase() + what.slice(1);
  // Stable per month, so importing a refreshed file updates events instead of duplicating them.
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "") || "cycle";
  const uid = (kind: string, day: Day) => `${kind}-${day.slice(0, 7)}-${slug}@flo-export-mcp`;

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//flo-export-mcp//partner calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${text(name ? `${name}'s cycle` : "Cycle (shared)")}`,
  ];

  for (const p of forecast.periods) {
    const range =
      p.earliest === p.latest
        ? ""
        : `Could start between ${readable(p.earliest)} and ${readable(p.latest)}. `;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid("period", p.expected)}`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${compact(p.expected)}`,
      `DTEND;VALUE=DATE:${compact(addDays(p.expected, p.lengthDays))}`,
      `SUMMARY:${text(title("period expected"))}`,
      `DESCRIPTION:${text(`${range}${DISCLAIMER}`)}`,
      "TRANSP:TRANSPARENT",
    );
    if (remind > 0) {
      lines.push(
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `DESCRIPTION:${text(`${title("period expected")} in ${remind} day${remind === 1 ? "" : "s"}`)}`,
        // 09:00 local time, `remind` days before the all-day event.
        `TRIGGER:-P${remind - 1}DT15H`,
        "END:VALARM",
      );
    }
    lines.push("END:VEVENT");

    if (options.includePremenstrual) {
      lines.push(
        "BEGIN:VEVENT",
        `UID:${uid("premenstrual", p.expected)}`,
        `DTSTAMP:${dtstamp}`,
        `DTSTART;VALUE=DATE:${compact(p.premenstrualFrom)}`,
        `DTEND;VALUE=DATE:${compact(p.expected)}`,
        `SUMMARY:${text(title("premenstrual week"))}`,
        `DESCRIPTION:${text(`The 7 days before the expected period. ${DISCLAIMER}`)}`,
        "TRANSP:TRANSPARENT",
        "END:VEVENT",
      );
    }
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
