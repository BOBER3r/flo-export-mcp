/**
 * "Bring your own key" chat: the visitor's browser talks to the Claude API
 * directly with the visitor's own key, and Claude's tool calls run locally
 * against the same tool functions the MCP server uses. There is no backend.
 */

import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageStreamParams } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import * as z from "zod/v4";
import { INSTRUCTIONS, runTool, type ToolContext, toolsFor } from "../../src/tools.js";

export const MODEL = "claude-opus-5-5";
const MAX_ROUNDS = 8;

type Message = Anthropic.Beta.BetaMessage;
type MessageParam = Anthropic.Beta.BetaMessageParam;

/** The slice of the SDK client this module uses, so tests can pass a fake. */
export interface ClientLike {
  beta: {
    messages: {
      stream(
        params: BetaMessageStreamParams,
        options?: { signal?: AbortSignal },
      ): {
        on(event: "text", listener: (delta: string) => void): unknown;
        finalMessage(): Promise<Message>;
      };
    };
  };
}

export function createClient(apiKey: string): ClientLike {
  // The key belongs to the visitor and stays in their tab; that is the one
  // case where calling the API from a browser is appropriate.
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
}

export function toolDefinitions(includeNotes: boolean): Anthropic.Beta.BetaTool[] {
  return toolsFor(includeNotes).map((t) => {
    const { $schema: _ignored, ...schema } = z.toJSONSchema(t.inputSchema, {
      io: "input",
    }) as Record<string, unknown>;
    return {
      name: t.name,
      description: t.description,
      input_schema: schema as Anthropic.Beta.BetaTool.InputSchema,
      eager_input_streaming: true,
    };
  });
}

export function systemPrompt(today: string, kind: "demo" | "export" | "journal"): string {
  return [
    INSTRUCTIONS,
    "",
    `Today is ${today}. You are the chat on the flo-export-mcp website.`,
    kind === "demo"
      ? "The data is synthetic demo data, not a real person's; you may say so if asked."
      : "The data is the visitor's own Flo export, loaded locally in their browser.",
    "Answer in 2–6 short sentences or a short list. Use **bold** sparingly for key dates and " +
      "numbers. No headings, no tables.",
  ].join("\n");
}

export interface ChatCallbacks {
  onText(delta: string): void;
  onToolCall(name: string, input: unknown): void;
}

export class ChatError extends Error {
  override name = "ChatError";
}

function explain(error: unknown): ChatError {
  if (error instanceof Anthropic.AuthenticationError) {
    return new ChatError(
      "That API key was rejected. Check it in the Claude Console and try again.",
    );
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return new ChatError("This API key isn't allowed to use this model.");
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new ChatError("Rate limited by the Claude API. Wait a moment and ask again.");
  }
  if (error instanceof Anthropic.APIError) {
    return new ChatError(`The Claude API returned an error (${error.status ?? "network"}).`);
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    return new ChatError("Stopped.");
  }
  return new ChatError("Couldn't reach the Claude API. Check your connection.");
}

/**
 * Runs one user turn: streams Claude's reply, executes its tool calls locally
 * and loops until it answers. `history` is appended to in place, so the next
 * turn continues the same conversation.
 */
export async function askClaude(opts: {
  client: ClientLike;
  ctx: ToolContext;
  history: MessageParam[];
  question: string;
  callbacks: ChatCallbacks;
  signal?: AbortSignal;
}): Promise<void> {
  const { client, ctx, history, question, callbacks, signal } = opts;
  history.push({ role: "user", content: question });
  const tools = toolDefinitions(ctx.includeNotes);
  const system = systemPrompt(ctx.today, ctx.source.kind);
  let retries = 0;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const stream = client.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 64000,
        system,
        tools,
        messages: history,
        output_config: { effort: "low" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      },
      { signal },
    );
    stream.on("text", (delta) => callbacks.onText(delta));

    let message: Message;
    try {
      message = await stream.finalMessage();
      retries = 0;
    } catch (error) {
      // A tool input the SDK could not parse, or a dropped connection: retry
      // the turn once. API errors are reported as they are.
      if (error instanceof Anthropic.APIError || retries++ >= 1 || signal?.aborted) {
        throw explain(error);
      }
      continue;
    }

    if (message.stop_reason === "refusal") {
      throw new ChatError("Claude declined to answer that.");
    }
    const toolUses = message.content.filter(
      (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use",
    );
    history.push({ role: "assistant", content: message.content });
    if (message.stop_reason === "pause_turn") continue;
    if (toolUses.length === 0) return;
    if (message.stop_reason === "max_tokens") {
      throw new ChatError("The answer was cut off. Try a narrower question.");
    }

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = toolUses.map((use) => {
      callbacks.onToolCall(use.name, use.input);
      try {
        return {
          type: "tool_result",
          tool_use_id: use.id,
          content: JSON.stringify(runTool(ctx, use.name, use.input)),
        };
      } catch (error) {
        return {
          type: "tool_result",
          tool_use_id: use.id,
          is_error: true,
          content: error instanceof Error ? error.message : String(error),
        };
      }
    });
    history.push({ role: "user", content: results });
  }
  throw new ChatError("That took too many steps. Try asking more specifically.");
}
