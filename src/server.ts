import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { cycleStatus } from "./analysis/cycles.js";
import { addDays } from "./analysis/dates.js";
import type { DataSource, Loaded } from "./source.js";
import {
  overview as buildOverview,
  DISCLAIMER,
  INSTRUCTIONS,
  type ToolContext,
  toolsFor,
} from "./tools.js";
import { VERSION } from "./version.js";

export const SERVER_NAME = "flo-export-mcp";

export interface ServerConfig {
  source: DataSource;
  /** Whether free-text notes from Flo are exposed. They can be very personal. */
  includeNotes: boolean;
}

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

export function createServer(config: ServerConfig): McpServer {
  const { source, includeNotes } = config;
  const server = new McpServer(
    { name: SERVER_NAME, title: "Flo export (unofficial)", version: VERSION },
    {
      instructions: `${INSTRUCTIONS}\n\nThe export is read from the person's own computer; the server makes no network requests.`,
    },
  );

  const context = (loaded: Loaded): ToolContext => ({
    data: loaded.data,
    today: source.today(),
    includeNotes,
    source: {
      kind: loaded.kind,
      file: loaded.file,
      sizeBytes: loaded.sizeBytes,
      modified: loaded.modified,
    },
  });
  const overview = (loaded: Loaded) => buildOverview(context(loaded));

  // --- Tools -------------------------------------------------------------------------

  for (const def of toolsFor(includeNotes)) {
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.inputSchema,
        outputSchema: def.outputSchema,
        annotations: { title: def.title, ...READ_ONLY },
      },
      // The SDK has already validated the arguments against inputSchema.
      async (args: unknown) => {
        let loaded: Loaded;
        try {
          loaded = await source.load();
        } catch (error) {
          return fail(error);
        }
        const output = def.run(context(loaded), args as z.output<typeof def.inputSchema>);
        return {
          content: [{ type: "text" as const, text: JSON.stringify(output) }],
          structuredContent: output as Record<string, unknown>,
        };
      },
    );
  }

  // --- Resources ---------------------------------------------------------------------

  const cacheHint = { ttlMs: 60_000, cacheScope: "private" as const };

  server.registerResource(
    "overview",
    "flo://overview",
    {
      title: "Flo export overview",
      description: "Coverage and contents of the loaded Flo export.",
      mimeType: "application/json",
      cacheHint,
    },
    async (uri) => {
      const loaded = await source.load();
      return {
        contents: [
          { uri: uri.href, mimeType: "application/json", text: JSON.stringify(overview(loaded)) },
        ],
      };
    },
  );

  server.registerResource(
    "today",
    "flo://status/today",
    {
      title: "Cycle status today",
      description:
        "Today's cycle day, phase and next-period estimate. Attach it to give an assistant " +
        "cycle context for a conversation.",
      mimeType: "application/json",
      cacheHint,
    },
    async (uri) => {
      const { data } = await source.load();
      const status = { ...cycleStatus(data, source.today()), disclaimer: DISCLAIMER };
      return {
        contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(status) }],
      };
    },
  );

  // --- Prompts -----------------------------------------------------------------------

  const user = (text: string) => ({
    messages: [{ role: "user" as const, content: { type: "text" as const, text } }],
  });

  server.registerPrompt(
    "cycle_aware_checkin",
    {
      title: "Cycle-aware check-in",
      description:
        "A short daily check-in that takes the current cycle phase into account for energy, " +
        "training, food, mood or work planning.",
      argsSchema: z.object({
        focus: z
          .string()
          .optional()
          .describe("What to focus on: energy, training, nutrition, mood, work or anything else."),
      }),
    },
    ({ focus }) =>
      user(
        `Call flo_get_cycle_status for today, then give me a short check-in${
          focus ? ` focused on ${focus}` : ""
        }.\n\n` +
          "- Open with one line: cycle day, phase, and when my next period is expected.\n" +
          "- Then 2–4 practical, specific suggestions for today that fit this phase.\n" +
          "- Treat the phase as context, not an explanation for how I feel. Do not attribute my " +
          "mood to hormones unless I bring it up.\n" +
          "- If the result is projected, late or low-confidence, say so in one plain sentence.\n" +
          "- Warm, direct, no lecturing. Not medical advice.",
      ),
  );

  server.registerPrompt(
    "doctor_visit_brief",
    {
      title: "Brief for a doctor's visit",
      description:
        "A one-page, clinician-friendly summary of cycles and symptoms to bring to a " +
        "gynecologist or GP appointment.",
      argsSchema: z.object({
        months: z.string().optional().describe("How many months back to cover. Default 12."),
        concern: z.string().optional().describe("What the visit is about, if anything specific."),
      }),
    },
    ({ months, concern }) => {
      const m = Number.parseInt(months ?? "12", 10);
      const span = Number.isFinite(m) && m > 0 && m <= 120 ? m : 12;
      const from = addDays(source.today(), -Math.round(span * 30.44));
      return user(
        `Prepare a one-page brief for a doctor's appointment covering my last ${span} months.\n` +
          `${concern ? `The visit is about: ${concern}.\n` : ""}\n` +
          `Use flo_get_cycle_stats, flo_list_cycles and flo_get_symptom_patterns with from=${from}.\n\n` +
          "Structure:\n" +
          "1. Cycle summary: median and range of cycle length, period length, regularity, with " +
          "the FIGO reference comparison as given by the tool.\n" +
          "2. Notable cycles: unusually short/long cycles or long periods, with dates.\n" +
          "3. Symptoms: the most frequent ones and when in the cycle they happen.\n" +
          "4. Questions I could ask the doctor (3–5).\n\n" +
          "Neutral, factual, concise. Do not diagnose. Note that the data is self-logged.",
      );
    },
  );

  server.registerPrompt(
    "symptom_pattern_review",
    {
      title: "Review my symptom patterns",
      description: "Explains the strongest links between logged symptoms/moods and cycle phases.",
    },
    () =>
      user(
        "Call flo_get_symptom_patterns and explain the 5 strongest patterns in plain language " +
          "(what, when in the cycle, how consistent). Then suggest how I could plan around the " +
          "predictable ones, and mention the tool's caveats in one line. Not medical advice.",
      ),
  );

  return server;
}
