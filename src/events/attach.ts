/** Wires events and the Claude Code channel onto a server. */
import type { McpServer } from "@modelcontextprotocol/server";
import {
  CHANNEL_CAPABILITY,
  CHANNEL_METHOD,
  type ChannelSubscription,
  startChannel,
} from "./channel.js";
import type { EventType } from "./engine.js";

export interface ChannelConfig {
  /** Local hour reminders go out. Default 9. */
  hour: number;
  /** Event names to send; each must exist in the server's event types. */
  events: string[];
  /** Where the channel remembers what it sent; null keeps it in memory. */
  statePath: string | null;
  now?: () => number;
}

/** Capabilities to merge into the server's options when the channel is on. */
export function channelCapabilities(channel: ChannelConfig | undefined) {
  return channel ? { capabilities: { experimental: { [CHANNEL_CAPABILITY]: {} } } } : {};
}

export function subscriptionsFor<C>(
  types: EventType<C>[],
  config: ChannelConfig,
): ChannelSubscription<C>[] {
  return config.events.map((name) => {
    const type = types.find((t) => t.name === name);
    if (!type) throw new Error(`Unknown event for the channel: ${name}`);
    return { type, args: type.args.parse({ hour: config.hour }) };
  });
}

/** Starts pushing reminders once the client has initialized; stops when the connection closes. */
export function attachChannel<C>(
  server: McpServer,
  types: EventType<C>[],
  context: () => Promise<C>,
  config: ChannelConfig,
  onError: (error: Error) => void,
): void {
  const subscriptions = subscriptionsFor(types, config);
  let channel: ReturnType<typeof startChannel> | undefined;
  const low = server.server;
  const start = () => {
    channel ??= startChannel({
      subscriptions,
      context,
      statePath: config.statePath,
      now: config.now,
      onError,
      send: (content, meta) =>
        low.notification({ method: CHANNEL_METHOD, params: { content, meta } }),
    });
  };
  // A 2025-era client finishes its handshake with notifications/initialized; a 2026-07-28
  // client has no handshake and opens with server/discover. Either one means someone is there.
  const previousInit = low.oninitialized;
  low.oninitialized = () => {
    previousInit?.();
    start();
  };
  low.use("server/discover", async (request, ctx, next) => {
    const result = await next(request, ctx);
    start();
    return result;
  });
  const previousClose = low.onclose;
  low.onclose = () => {
    channel?.stop();
    previousClose?.();
  };
}
