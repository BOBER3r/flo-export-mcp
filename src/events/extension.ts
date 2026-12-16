/**
 * The MCP Events extension (`io.modelcontextprotocol/events`, SEP-3415): `events/list`,
 * `events/poll` and `events/stream` (push over stdio). Webhooks need a public HTTPS endpoint,
 * which a local server doesn't have, so they are not offered.
 */
import {
  ProtocolError,
  type ServerContext,
  type ServerExtension,
  SUBSCRIPTION_ID_META_KEY,
} from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import {
  decodeCursor,
  dueBetween,
  type EventType,
  encodeCursor,
  nextFireAt,
  type Occurrence,
  RETENTION_MS,
} from "./engine.js";

export const EVENTS_EXTENSION_ID = "io.modelcontextprotocol/events";

/** Error codes from the extension's error table. */
export const EventsError = {
  InvalidParams: -32602,
  NotFound: -32023,
  Unsupported: -32026,
} as const;

export interface EventsOptions<C> {
  types: EventType<C>[];
  /** Reads current data for one evaluation (the export and journal can change). */
  context: () => Promise<C>;
  /** Clock, for tests. */
  now?: () => number;
  /** Lowest heartbeat interval granted. Default 5 s; tests lower it. */
  minHeartbeatMs?: number;
}

const DEFAULT_HEARTBEAT_MS = 30_000;
const MAX_HEARTBEAT_MS = 300_000;
const MIN_POLL_MS = 60_000;
const MAX_POLL_MS = 3_600_000;
const MAX_EVENTS = 100;

const Subscription = {
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).optional(),
  cursor: z.string().nullable().optional(),
  maxAgeMs: z.number().int().positive().optional(),
};
const PollParams = z.looseObject({
  ...Subscription,
  maxEvents: z.number().int().positive().optional(),
});
const StreamParams = z.looseObject({
  ...Subscription,
  heartbeatMs: z.number().int().positive().optional(),
});
const ListParams = z.looseObject({ cursor: z.string().optional() });

function wire(o: Occurrence, withCursor: boolean) {
  return {
    eventId: o.eventId,
    name: o.name,
    timestamp: o.timestamp,
    data: o.data,
    ...(withCursor ? { cursor: encodeCursor(o.at) } : {}),
  };
}

export function eventsExtension<C>(options: EventsOptions<C>): ServerExtension {
  const now = options.now ?? Date.now;
  const minHeartbeat = options.minHeartbeatMs ?? 5_000;
  const byName = new Map(options.types.map((t) => [t.name, t]));

  /** Resolves name + arguments, or throws the extension's error. */
  function resolve(name: string, raw: Record<string, unknown> | undefined) {
    const type = byName.get(name);
    if (!type) {
      throw new ProtocolError(EventsError.NotFound, `Unknown event: ${name}`, {
        kind: "event",
        name,
      });
    }
    const parsed = type.args.safeParse(raw ?? {});
    if (!parsed.success) {
      throw new ProtocolError(
        EventsError.InvalidParams,
        `Invalid arguments for ${name}: ${z.prettifyError(parsed.error)}`,
      );
    }
    return { type, args: parsed.data };
  }

  /**
   * Where a subscription resumes: null cursor means "from now"; a cursor older than the
   * retention window or `maxAgeMs` is moved forward, and that gap is reported as truncated.
   */
  function startFrom(cursor: string | null | undefined, maxAgeMs: number | undefined, t: number) {
    if (cursor === null || cursor === undefined) return { from: t, truncated: false };
    const at = decodeCursor(cursor);
    if (at === null) {
      throw new ProtocolError(
        EventsError.InvalidParams,
        "This cursor wasn't issued by this server.",
      );
    }
    const floor = Math.max(t - RETENTION_MS, maxAgeMs ? t - maxAgeMs : -Infinity);
    return at < floor
      ? { from: floor, truncated: true }
      : { from: Math.min(at, t), truncated: false };
  }

  return {
    id: EVENTS_EXTENSION_ID,
    setup(ext) {
      ext.capability({ listChanged: false });

      ext.setRequestHandler("events/list", { params: ListParams }, () => ({
        resultType: "complete",
        events: options.types.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          delivery: ["poll", "push"],
          inputSchema: t.inputSchema,
          payloadSchema: t.payloadSchema,
        })),
      }));

      ext.setRequestHandler("events/poll", { params: PollParams }, async (p) => {
        const { type, args } = resolve(p.name, p.arguments);
        const t = now();
        const { from, truncated } = startFrom(p.cursor, p.maxAgeMs, t);
        const nextPollMs = Math.min(MAX_POLL_MS, Math.max(MIN_POLL_MS, nextFireAt(args, t) - t));
        if (from >= t) {
          return {
            resultType: "complete",
            events: [],
            cursor: encodeCursor(t),
            truncated,
            hasMore: false,
            nextPollMs,
          };
        }
        const due = dueBetween(type, await options.context(), args, from, t);
        const max = Math.min(p.maxEvents ?? MAX_EVENTS, MAX_EVENTS);
        const batch = due.slice(0, max);
        const hasMore = due.length > max;
        const last = batch.at(-1);
        return {
          resultType: "complete",
          events: batch.map((o) => wire(o, false)),
          cursor: encodeCursor(hasMore && last ? last.at : t),
          truncated,
          hasMore,
          nextPollMs,
        };
      });

      ext.setRequestHandler("events/stream", { params: StreamParams }, (p, ctx) => stream(p, ctx));

      async function stream(p: z.infer<typeof StreamParams>, ctx: ServerContext) {
        const { type, args } = resolve(p.name, p.arguments);
        const subscriptionId = ctx.mcpReq.id;
        const meta = { [SUBSCRIPTION_ID_META_KEY]: subscriptionId };
        const heartbeatMs = Math.min(
          MAX_HEARTBEAT_MS,
          Math.max(minHeartbeat, p.heartbeatMs ?? DEFAULT_HEARTBEAT_MS),
        );
        const signal = ctx.mcpReq.signal;
        let { from: position, truncated } = startFrom(p.cursor, p.maxAgeMs, now());
        let lastSent = Date.now();

        const send = async (method: string, params: Record<string, unknown>) => {
          if (signal.aborted) return;
          await ctx.mcpReq.notify({ method, params: { ...params, _meta: meta } });
          lastSent = Date.now();
        };

        /** Sends everything due up to now. */
        const catchUp = async () => {
          const t = now();
          if (t <= position) return;
          let context: C;
          try {
            context = await options.context();
          } catch (error) {
            // Recoverable: the export may be mid-save. Keep the position and try again later.
            await send("notifications/events/error", {
              error: {
                code: -32603,
                message: "Couldn't read the data",
                data: { reason: String((error as Error).message) },
              },
            });
            return;
          }
          for (const o of dueBetween(type, context, args, position, t)) {
            await send("notifications/events/event", wire(o, true));
          }
          position = t;
        };

        await send("notifications/events/active", {
          cursor: encodeCursor(position),
          truncated,
          heartbeatMs,
        });
        truncated = false;
        await catchUp();

        await new Promise<void>((done) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const stop = () => {
            clearTimeout(timer);
            done();
          };
          if (signal.aborted) return stop();
          signal.addEventListener("abort", stop, { once: true });

          const schedule = () => {
            if (signal.aborted) return;
            const untilHeartbeat = Math.max(0, heartbeatMs - (Date.now() - lastSent));
            const untilFire = Math.max(0, nextFireAt(args, now()) - now() + 1_000);
            timer = setTimeout(tick, Math.min(untilHeartbeat, untilFire, 2 ** 31 - 1));
          };
          const tick = async () => {
            try {
              await catchUp();
              if (Date.now() - lastSent >= heartbeatMs) {
                await send("notifications/events/heartbeat", { cursor: encodeCursor(position) });
              }
            } catch {
              // The transport went away; the abort that follows ends the stream.
            }
            schedule();
          };
          schedule();
        });

        return { resultType: "complete", _meta: meta };
      }
    },
  };
}
