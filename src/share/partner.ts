/**
 * The file she gives her partner, and what his assistant can tell from it.
 *
 * She makes it from her own data and decides who gets it. It holds her name,
 * when her last period started, her typical cycle and period length, the
 * expected dates of the next few periods, and anything she wrote about what
 * helps her. Nothing else: no history, symptoms, moods, sex logs, notes,
 * pregnancy data or fertile window.
 *
 * Browser-safe: the website builds this file too.
 */

import { cycleStatus } from "../analysis/cycles.js";
import { addDays, type Day, diffDays, isDay } from "../analysis/dates.js";
import { forecastPeriods } from "../analysis/forecast.js";
import type { FloData } from "../flo/types.js";
import { cleanName } from "./calendar.js";

export const PARTNER_FORMAT = "flo-export-mcp/partner-share";
const MAX_WISHES = 600;
/** After this many projected cycles without news, the estimate is too rough to show. */
const MAX_PROJECTED = 3;

export interface PartnerShare {
  format: typeof PARTNER_FORMAT;
  version: 1;
  name: string;
  createdAt: Day;
  lastPeriodStart: Day;
  typicalCycleLength: number;
  typicalPeriodLength: number;
  /** ± days around the next expected date. */
  cycleSpread: number;
  expected: { expected: Day; earliest: Day; latest: Day }[];
  /** In her words: what helps, what doesn't. */
  wishes: string | null;
}

export class PartnerShareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PartnerShareError";
  }
}

export function cleanWishes(text: string | undefined | null): string | null {
  const clean = (text ?? "")
    .replace(/[^\P{C}\n]/gu, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_WISHES);
  return clean || null;
}

export function buildPartnerShare(
  data: FloData,
  today: Day,
  opts: { name?: string; wishes?: string | null; count?: number } = {},
): PartnerShare {
  const status = cycleStatus(data, today);
  const forecast = forecastPeriods(data, today, opts.count ?? 6);
  const L = status.typicalCycleLength;
  const last = [...data.periods].reverse().find((p) => p.start <= today);
  if (L === null || !last) {
    throw new PartnerShareError(
      "At least two logged periods are needed before there's anything to share.",
    );
  }
  const first = forecast.periods[0];
  return {
    format: PARTNER_FORMAT,
    version: 1,
    name: cleanName(opts.name) || "Her",
    createdAt: today,
    lastPeriodStart: last.start,
    typicalCycleLength: L,
    typicalPeriodLength: first?.lengthDays ?? 5,
    cycleSpread: first ? Math.max(2, diffDays(first.expected, first.latest)) : 3,
    expected: forecast.periods.map(({ expected, earliest, latest }) => ({
      expected,
      earliest,
      latest,
    })),
    wishes: cleanWishes(opts.wishes),
  };
}

/** Validates a partner file; anything beyond the format's fields is dropped. */
export function parsePartnerShare(input: unknown): PartnerShare {
  const s = input as Partial<PartnerShare> | null;
  if (s && typeof s === "object" && "operationalData" in s) {
    throw new PartnerShareError(
      "This is a full Flo data export, not a partner file. Partner mode only reads the file " +
        "she makes for you (on the website: Share with your partner).",
    );
  }
  const ok =
    s &&
    typeof s === "object" &&
    s.format === PARTNER_FORMAT &&
    typeof s.lastPeriodStart === "string" &&
    isDay(s.lastPeriodStart) &&
    typeof s.createdAt === "string" &&
    isDay(s.createdAt) &&
    Number.isInteger(s.typicalCycleLength) &&
    (s.typicalCycleLength as number) >= 15 &&
    (s.typicalCycleLength as number) <= 90;
  if (!ok) throw new PartnerShareError("This file isn't a flo-export-mcp partner file.");
  const share = s as PartnerShare;
  const num = (v: unknown, lo: number, hi: number, fallback: number) =>
    Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v as number))) : fallback;
  return {
    format: PARTNER_FORMAT,
    version: 1,
    name: cleanName(share.name) || "Her",
    createdAt: share.createdAt,
    lastPeriodStart: share.lastPeriodStart,
    typicalCycleLength: share.typicalCycleLength,
    typicalPeriodLength: num(share.typicalPeriodLength, 1, 10, 5),
    cycleSpread: num(share.cycleSpread, 1, 14, 3),
    expected: (Array.isArray(share.expected) ? share.expected : [])
      .filter((p) => p && isDay(String(p.expected)))
      .slice(0, 13)
      .map((p) => ({
        expected: p.expected,
        earliest: isDay(String(p.earliest)) ? p.earliest : p.expected,
        latest: isDay(String(p.latest)) ? p.latest : p.expected,
      })),
    wishes: cleanWishes(share.wishes),
  };
}

export type PartnerState = "period" | "any_day" | "week_before" | "between" | "unknown";

export interface PartnerStatus {
  name: string;
  date: Day;
  state: PartnerState;
  headline: string;
  periodDay: number | null;
  cycleDay: number | null;
  nextPeriod: { expected: Day; earliest: Day; latest: Day; inDays: number } | null;
  upcoming: { expected: Day; earliest: Day; latest: Day }[];
  basis: "she_told_you" | "her_file" | "none";
  lastKnownStart: Day | null;
  sharedOn: Day;
  stale: boolean;
  wishes: string | null;
  guidance: string[];
}

export const PARTNER_GUIDANCE = [
  "This is a calendar estimate, not a reading of her mood. Ask her what she'd like instead of assuming.",
  "Never use these dates to explain away what she says or feels.",
  "She shared this with you only. Keep it to yourself.",
];

/**
 * Where she probably is on `date`, from her file and any period starts she
 * has told him about since.
 */
export function partnerStatus(share: PartnerShare, heardStarts: Day[], date: Day): PartnerStatus {
  const name = share.name;
  const L = share.typicalCycleLength;
  const heard = heardStarts.filter((d) => d <= date).sort();
  const lastHeard = heard.at(-1) ?? null;
  const fromFile = share.lastPeriodStart <= date ? share.lastPeriodStart : null;
  const anchor =
    [lastHeard, fromFile]
      .filter((d): d is Day => d !== null)
      .sort()
      .at(-1) ?? null;
  const basis: PartnerStatus["basis"] =
    anchor === null ? "none" : anchor === lastHeard ? "she_told_you" : "her_file";
  const stale = diffDays(share.createdAt, date) > 4 * L && basis !== "she_told_you";

  const result: PartnerStatus = {
    name,
    date,
    state: "unknown",
    headline: "",
    periodDay: null,
    cycleDay: null,
    nextPeriod: null,
    upcoming: [],
    basis,
    lastKnownStart: anchor,
    sharedOn: share.createdAt,
    stale,
    wishes: share.wishes,
    guidance: [...PARTNER_GUIDANCE],
  };
  if (stale) {
    result.guidance.push(
      `Her file is from ${share.createdAt}; the dates drift. Ask her for a fresh one when it suits her.`,
    );
  }
  if (anchor === null) {
    result.headline = `Her file starts after ${date}, so there's nothing to say about that day.`;
    return result;
  }

  const projected = Math.floor(diffDays(anchor, date) / L);
  if (projected > MAX_PROJECTED) {
    result.headline =
      `The last period you know of started on ${anchor}, too long ago to estimate. ` +
      `Ask ${name} for a fresh file, or log it when she tells you her period starts.`;
    return result;
  }
  const cycleStart = addDays(anchor, projected * L);
  const cycleDay = diffDays(cycleStart, date) + 1;
  const u = Math.round(share.cycleSpread * Math.sqrt(1 + projected));
  const expected = addDays(cycleStart, L);
  const inDays = diffDays(date, expected);
  result.cycleDay = cycleDay;
  result.nextPeriod = {
    expected,
    earliest: addDays(expected, -u),
    latest: addDays(expected, u),
    inDays,
  };
  result.upcoming = [0, 1, 2].map((k) => {
    const e = addDays(expected, k * L);
    const w = Math.round(share.cycleSpread * Math.sqrt(1 + projected + k));
    return { expected: e, earliest: addDays(e, -w), latest: addDays(e, w) };
  });

  if (cycleDay <= share.typicalPeriodLength) {
    result.state = "period";
    result.periodDay = cycleDay;
    result.headline =
      projected === 0 && basis === "she_told_you"
        ? `${name} told you her period started on ${anchor}; today is day ${cycleDay}.`
        : projected === 0
          ? `${name}'s period probably started on ${anchor}; today would be day ${cycleDay}.`
          : `${name} is probably on her period (an estimate: it should have started around ${cycleStart}).`;
  } else if (inDays <= u) {
    result.state = "any_day";
    result.headline = `${name}'s period could start any day now (expected around ${expected}).`;
  } else if (inDays <= 7) {
    result.state = "week_before";
    result.headline = `${name}'s period is expected in about ${inDays} days, around ${expected}.`;
  } else {
    result.state = "between";
    result.headline = `${name}'s next period is expected around ${expected}, in ${inDays} days.`;
  }
  if (projected > 0 && basis !== "none") {
    result.guidance.push(
      `No newer period start is known than ${anchor}, so this is projected ${projected} cycle(s) ahead. ` +
        "If she mentions her period started, log it.",
    );
  }
  return result;
}
