import type { Day } from "../analysis/dates.js";

/** Flo's 0–3 flow scale, named. */
export type FlowLevel = "spotting" | "light" | "medium" | "heavy";

/** One logged period, as Flo stores it in `operationalData.cycles[]`. */
export interface Period {
  start: Day;
  /** Inclusive. */
  end: Day;
  /** Flow per period day (index 0 = `start`); null where Flo has no level. */
  flow: (FlowLevel | null)[];
  /** Flo marks cycles that ended in pregnancy; they are kept out of averages. */
  pregnant: boolean;
}

/** One manual log entry (symptom, mood, discharge, test, …). */
export interface LogEvent {
  date: Day;
  /** Flo's category as written, e.g. `Symptom`, `Mood`, `Fluid`, `OvulationTest`. */
  category: string;
  /** Flo's subcategory as written, e.g. `DrawingPain`, `Swings`, `Eggwhite`. */
  subcategory: string;
  /** Human-readable label, e.g. `Cramps` for `DrawingPain`. */
  label: string;
  /** Numeric/text value when Flo stores one (BBT, weight, flow level). */
  value?: number | string;
}

export interface Note {
  date: Day;
  text: string;
}

/** Where in the file the manual events were found; exports differ. */
export type EventsLayout =
  | "operationalData.point_events_manual_v2"
  | "point_events_manual_v2"
  | "pointEventsManualData.point_events_manual_v2"
  | "none";

export interface FloData {
  periods: Period[];
  events: LogEvent[];
  notes: Note[];
  meta: {
    eventsLayout: EventsLayout;
    /** Things in the file the parser could not use, counted by reason. */
    skipped: Record<string, number>;
  };
}
