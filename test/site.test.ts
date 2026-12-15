import type Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageStreamParams } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { describe, expect, it } from "vitest";
import {
  askClaude,
  ChatError,
  type ClientLike,
  MODEL,
  toolDefinitions,
} from "../site/src/claude.js";
import { detectIntent, quickAnswer } from "../site/src/quick.js";
import { generateDemoExport } from "../src/demo/generate.js";
import { parseFloExport } from "../src/flo/parse.js";
import { type ToolContext, toolsFor } from "../src/tools.js";

const TODAY = "2026-12-15";

function demoContext(includeNotes = true): ToolContext {
  return {
    data: parseFloExport(generateDemoExport(TODAY)),
    today: TODAY,
    includeNotes,
    source: { kind: "demo", file: null, sizeBytes: null, modified: null },
  };
}

describe("offline answers", () => {
  it("routes questions to tools", () => {
    expect(detectIntent("Where am I in my cycle?")).toBe("status");
    expect(detectIntent("when is my next period")).toBe("status");
    expect(detectIntent("Is my cycle regular?")).toBe("stats");
    expect(detectIntent("When do my headaches happen?")).toBe("patterns");
    expect(detectIntent("Prepare me for a gyn appointment")).toBe("doctor");
    expect(detectIntent("what's the weather")).toBeNull();
  });

  it("answers the cycle status from the demo data", () => {
    const a = quickAnswer(demoContext(), "Where am I in my cycle?");
    expect(a.calls).toEqual(["flo_get_cycle_status {}"]);
    expect(a.text).toContain("**day 22**");
    expect(a.text).toContain("luteal phase");
    expect(a.text).toContain("Dec 23");
  });

  it("answers regularity with the reference range", () => {
    const a = quickAnswer(demoContext(), "is it regular?");
    expect(a.text).toMatch(/median length is \*\*28\.5 days\*\*/);
    expect(a.text).toContain("FIGO 2018");
  });

  it("narrows patterns to the symptom asked about", () => {
    const a = quickAnswer(demoContext(), "When do my headaches happen?");
    expect(a.text).toContain("Headache");
    expect(a.text).not.toContain("Bloating");
  });

  it("says what it can do when it can't route a question", () => {
    const a = quickAnswer(demoContext(), "what's the weather");
    expect(a.calls).toEqual([]);
    expect(a.text).toContain("connect Claude");
  });
});

describe("Claude tool definitions", () => {
  it("mirrors the MCP tools as JSON schemas", () => {
    const defs = toolDefinitions(true);
    expect(defs.map((d) => d.name)).toEqual(toolsFor(true).map((t) => t.name));
    for (const d of defs) {
      expect(d.input_schema.type).toBe("object");
      expect(d.input_schema).not.toHaveProperty("$schema");
      expect(d.eager_input_streaming).toBe(true);
    }
  });

  it("leaves out notes when notes are off", () => {
    expect(toolDefinitions(false).map((d) => d.name)).not.toContain("flo_search_notes");
  });
});

type Block = Anthropic.Beta.BetaContentBlock;

/** A fake client that replays scripted responses and records each request. */
function fakeClient(responses: { stop: string; content: Block[] }[]) {
  const requests: BetaMessageStreamParams[] = [];
  const client: ClientLike = {
    beta: {
      messages: {
        stream(params) {
          requests.push(structuredClone(params));
          const next = responses.shift();
          if (!next) throw new Error("no more scripted responses");
          const listeners: ((d: string) => void)[] = [];
          return {
            on(_event, listener) {
              listeners.push(listener);
            },
            async finalMessage() {
              for (const b of next.content) {
                if (b.type === "text") for (const l of listeners) l(b.text);
              }
              return {
                id: "msg",
                type: "message",
                role: "assistant",
                model: MODEL,
                content: next.content,
                stop_reason: next.stop,
              } as unknown as Anthropic.Beta.BetaMessage;
            },
          };
        },
      },
    },
  };
  return { client, requests };
}

const toolUse = (id: string, name: string, input: unknown) =>
  ({ type: "tool_use", id, name, input }) as Block;
const text = (t: string) => ({ type: "text", text: t, citations: null }) as Block;

describe("askClaude", () => {
  it("runs tool calls locally and loops until Claude answers", async () => {
    const { client, requests } = fakeClient([
      { stop: "tool_use", content: [toolUse("t1", "flo_get_cycle_status", {})] },
      { stop: "end_turn", content: [text("You're on day 22.")] },
    ]);
    const history: Anthropic.Beta.BetaMessageParam[] = [];
    const calls: string[] = [];
    let streamed = "";

    await askClaude({
      client,
      ctx: demoContext(),
      history,
      question: "where am I?",
      callbacks: { onText: (d) => (streamed += d), onToolCall: (n) => calls.push(n) },
    });

    expect(calls).toEqual(["flo_get_cycle_status"]);
    expect(streamed).toBe("You're on day 22.");
    expect(history.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);

    const results = history[2]?.content as Anthropic.Beta.BetaToolResultBlockParam[];
    expect(results[0]?.tool_use_id).toBe("t1");
    expect(JSON.parse(results[0]?.content as string)).toMatchObject({ cycleDay: 22 });

    expect(requests[0]?.model).toBe(MODEL);
    expect(requests[0]?.system).toContain(TODAY);
    expect(requests[0]?.fallbacks).toBe("default");
  });

  it("returns invalid tool input to Claude as an error result", async () => {
    const { client } = fakeClient([
      { stop: "tool_use", content: [toolUse("t1", "flo_get_cycle_status", { date: "nope" })] },
      { stop: "end_turn", content: [text("Sorry.")] },
    ]);
    const history: Anthropic.Beta.BetaMessageParam[] = [];
    await askClaude({
      client,
      ctx: demoContext(),
      history,
      question: "x",
      callbacks: { onText: () => {}, onToolCall: () => {} },
    });
    const results = history[2]?.content as Anthropic.Beta.BetaToolResultBlockParam[];
    expect(results[0]?.is_error).toBe(true);
  });

  it("refuses to read notes when notes are off", async () => {
    const { client } = fakeClient([
      { stop: "tool_use", content: [toolUse("t1", "flo_search_notes", { query: "x" })] },
      { stop: "end_turn", content: [text("ok")] },
    ]);
    const history: Anthropic.Beta.BetaMessageParam[] = [];
    await askClaude({
      client,
      ctx: demoContext(false),
      history,
      question: "x",
      callbacks: { onText: () => {}, onToolCall: () => {} },
    });
    const results = history[2]?.content as Anthropic.Beta.BetaToolResultBlockParam[];
    expect(results[0]?.is_error).toBe(true);
  });

  it("reports a refusal instead of an empty answer", async () => {
    const { client } = fakeClient([{ stop: "refusal", content: [] }]);
    await expect(
      askClaude({
        client,
        ctx: demoContext(),
        history: [],
        question: "x",
        callbacks: { onText: () => {}, onToolCall: () => {} },
      }),
    ).rejects.toBeInstanceOf(ChatError);
  });
});
