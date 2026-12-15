// Prints real tool output on the demo data for a fixed date (used to source on-screen numbers).

import {
  buildCycles,
  cycleStats,
  cycleStatus,
  estimatedOvulationDay,
  phaseRanges,
} from "../../src/analysis/cycles.js";
import { generateDemoExport } from "../../src/demo/generate.js";
import { parseFloExport } from "../../src/flo/parse.js";
import { runTool } from "../../src/tools.js";

const today = (process.argv[2] ?? "2026-12-15") as never;
const data = parseFloExport(generateDemoExport(today));
const ctx = { data, today, includeNotes: true, source: { kind: "demo" } } as never;
const show = (name: string, args: unknown = {}) => {
  try {
    console.log(`\n== ${name}`, JSON.stringify(runTool(ctx, name, args), null, 1));
  } catch (e) {
    console.log(name, "ERR", e);
  }
};
show("flo_get_cycle_status");
show("flo_get_symptom_patterns");
show("flo_get_cycle_stats");
show("flo_forecast_periods");
const status = cycleStatus(data, today);
console.log("\nstatus", JSON.stringify(status));
