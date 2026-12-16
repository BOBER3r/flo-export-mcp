import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { cycleStatus } from "./analysis/cycles.js";
import { addDays } from "./analysis/dates.js";
import { selfDashboard } from "./app/dashboard.js";
import { registerCycleCard } from "./app/register.js";
import { attachChannel, type ChannelConfig, channelCapabilities } from "./events/attach.js";
import { CHANNEL_INSTRUCTIONS } from "./events/channel.js";
import { SELF_EVENTS } from "./events/engine.js";
import { eventsExtension } from "./events/extension.js";
import type { JournalStore } from "./journal/store.js";
import { registerJournalTools } from "./journal/tools.js";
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
  /** Where periods, symptoms and moods logged through the assistant are kept. */
  journal?: JournalStore;
  /** Push reminders into Claude Code as a channel. */
  channel?: ChannelConfig;
  /** Clock for events, for tests. */
  now?: () => number;
}

const JOURNAL_INSTRUCTIONS = `

The person can also log through you: when they say their period started or ended, call \
flo_log_period; for symptoms or moods they mention wanting to track, flo_log_day. Confirm what \
you saved in one line. Log only what they tell you, never what you infer. These go to a journal \
file on their computer; the Flo export itself is never changed.`;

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
  const { source, includeNotes, journal, channel } = config;
  const eventContext = async () => (await source.load()).data;
  const server = new McpServer(
    { name: SERVER_NAME, title: "Flo export (unofficial)", version: VERSION },
    {
      instructions:
        `${INSTRUCTIONS}${journal ? JOURNAL_INSTRUCTIONS : ""}${channel ? CHANNEL_INSTRUCTIONS : ""}` +
        "\n\nThe data is read from the person's own computer; the server makes no network requests.",
      extensions: [eventsExtension({ types: SELF_EVENTS, context: eventContext, now: config.now })],
      ...channelCapabilities(channel),
    },
  );
  if (channel) {
    attachChannel(server, SELF_EVENTS, eventContext, channel, (error) =>
      process.stderr.write(`${SERVER_NAME}: channel: ${error.message}\n`),
    );
  }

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
    journal: loaded.journal,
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

  if (journal) registerJournalTools(server, source, journal);

  registerCycleCard(server, {
    name: "flo_show_cycle",
    title: "Show my cycle",
    description:
      "Shows the person's cycle as a card in the chat: a ring with today's cycle day, the next " +
      "expected periods, and (if logging is on) a button to log that a period started. Use " +
      "when they ask to see their cycle or a dashboard.",
    build: async () => {
      const loaded = await source.load();
      return selfDashboard(loaded.data, source.today(), {
        canLog: Boolean(journal),
        disclaimer: DISCLAIMER,
      });
    },
  });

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
    "daily_brief",
    {
      title: "Daily cycle brief",
      description:
        "A short morning brief for today: where you are in your cycle and a few practical, " +
        "general wellness tips that fit it and your own logged patterns. Good as a scheduled task.",
      argsSchema: z.object({
        plans: z
          .string()
          .optional()
          .describe(
            "Anything on today's schedule to plan around: a workout, a trip, a big meeting.",
          ),
      }),
    },
    ({ plans }) =>
      user(
        "Write my daily cycle brief for today.\n\n" +
          "1. Call flo_get_cycle_status for today. If you haven't this session, also call " +
          "flo_get_symptom_patterns once to learn my own patterns.\n" +
          "2. First line: cycle day, phase, and when my next period is expected (with the range " +
          "if it's within 10 days).\n" +
          "3. Then at most 3 short, practical tips for today, picked for this phase and for what " +
          "my own logs show (for example: if I usually log cramps on day 1–2, say so). Keep them " +
          "to general wellness: water, iron-rich food with something high in vitamin C during " +
          "and after a period, sleep, a heat pack, gentler or harder training depending on what " +
          "my logs show about energy. No supplement doses or brands; for supplements, suggest " +
          "asking a doctor or pharmacist.\n" +
          `${plans ? `4. Fit the tips around today's plans: ${plans}.\n` : ""}` +
          "- If the period is late, the export is old, or confidence is low, say so plainly and " +
          "skip predictions.\n" +
          "- Never use the phase to explain my mood. Nothing about fertility or contraception.\n" +
          "- Under 90 words. Warm and direct. End with: Not medical advice.",
      ),
  );

  server.registerPrompt(
    "plan_around_my_cycle",
    {
      title: "Plan around my cycle",
      description:
        "Checks a trip, race, event or training block against your expected periods and " +
        "suggests how to plan it.",
      argsSchema: z.object({
        plan: z.string().describe("What you're planning, with dates, e.g. 'beach trip Jan 18–25'."),
      }),
    },
    ({ plan }) =>
      user(
        `I'm planning: ${plan}\n\n` +
          "Call flo_forecast_periods (and flo_get_symptom_patterns if it helps), then tell me:\n" +
          "- whether an expected period or premenstrual week overlaps, using the earliest–latest " +
          "range, not just the expected day;\n" +
          "- 2–3 concrete suggestions (what to pack, which days to keep lighter, which to push), " +
          "based on what my own logs show;\n" +
          "- one line on how certain the dates are.\n" +
          "Calendar estimates only: never for avoiding or planning pregnancy. Not medical advice.",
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

  if (journal) {
    server.registerPrompt(
      "import_flo_report",
      {
        title: "Import dates from Flo's health report",
        description:
          "Reads period dates from the PDF health report Flo makes (attach it to the chat) and " +
          "saves them to your journal, so forecasts work without a full data export.",
      },
      () =>
        user(
          "I've attached the health report from my Flo app. Read the period dates in it and " +
            "save each period with flo_log_period (start and end; the report lists each cycle " +
            "as a date range with its period length in days, and its header gives the years). " +
            "For the current cycle, log only its start (with an end only if the period is over); " +
            "never log predicted dates. Then call " +
            "flo_get_cycle_status and tell me in two lines what you imported and when my next " +
            "period is expected. If any date is unclear, ask me instead of guessing.",
        ),
    );
  }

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
