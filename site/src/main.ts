import "@fontsource/young-serif/400.css";
import "@fontsource-variable/instrument-sans/index.css";
import "@fontsource-variable/martian-mono/index.css";
import "./styles.css";

import type Anthropic from "@anthropic-ai/sdk";
import { buildCycles, cycleStats, cycleStatus } from "../../src/analysis/cycles.js";
import { localToday } from "../../src/analysis/dates.js";
import { forecastPeriods } from "../../src/analysis/forecast.js";
import { generateDemoExport } from "../../src/demo/generate.js";
import { NotAFloExportError, parseFloExport } from "../../src/flo/parse.js";
import { partnerCalendar } from "../../src/share/calendar.js";
import { buildPartnerShare } from "../../src/share/partner.js";
import type { ToolContext } from "../../src/tools.js";
import type { ClientLike } from "./claude.js";
import { quickAnswer } from "./quick.js";
import { forgetExport, loadExport, saveExport } from "./remember.js";
import { renderMarkdown } from "./render.js";
import { drawRing } from "./ring.js";

const MAX_BYTES = 200 * 1024 * 1024;
const KEY_STORAGE = "flo-export-mcp:key";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const ui = {
  ring: document.getElementById("ring") as unknown as SVGSVGElement,
  ringCaption: $<HTMLElement>("ring-caption"),
  sourceLabel: $<HTMLElement>("source-label"),
  file: $<HTMLInputElement>("file"),
  open: $<HTMLElement>("open"),
  openIdle: $<HTMLElement>("open-idle"),
  openBtn: $<HTMLButtonElement>("open-btn"),
  chatOpen: $<HTMLButtonElement>("chat-open"),
  openPassword: $<HTMLFormElement>("open-password"),
  zipPassword: $<HTMLInputElement>("zip-password"),
  zipShow: $<HTMLButtonElement>("zip-show"),
  openStatus: $<HTMLElement>("open-status"),
  drop: $<HTMLElement>("drop"),
  remember: $<HTMLInputElement>("remember"),
  useDemo: $<HTMLButtonElement>("use-demo"),
  dataNote: $<HTMLElement>("data-note"),
  keyForm: $<HTMLFormElement>("key-form"),
  key: $<HTMLInputElement>("key"),
  forgetKey: $<HTMLButtonElement>("forget-key"),
  log: $<HTMLOListElement>("log"),
  chips: $<HTMLElement>("chips"),
  ask: $<HTMLFormElement>("ask"),
  q: $<HTMLInputElement>("q"),
  send: $<HTMLButtonElement>("send"),
  shareNext: $<HTMLElement>("share-next"),
  shareName: $<HTMLInputElement>("share-name"),
  sharePms: $<HTMLInputElement>("share-pms"),
  shareWishes: $<HTMLTextAreaElement>("share-wishes"),
  shareAi: $<HTMLButtonElement>("share-ai"),
  shareDownload: $<HTMLButtonElement>("share-download"),
  shareNote: $<HTMLElement>("share-note"),
};

const today = localToday();
let ctx: ToolContext;
let mode: "offline" | "claude" = "offline";
let client: ClientLike | null = null;
let history: Anthropic.Beta.BetaMessageParam[] = [];
let busy: AbortController | null = null;

// The Claude SDK is only downloaded once someone switches to Claude mode.
let claudeModule: typeof import("./claude.js") | null = null;
async function loadClaude() {
  claudeModule ??= await import("./claude.js");
  return claudeModule;
}

// ---------- data ----------

const shortDate = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

function useData(data: ToolContext["data"], source: ToolContext["source"]) {
  ctx = { data, today, includeNotes: true, source };
  history = [];
  ui.log.replaceChildren();

  const status = cycleStatus(data, today);
  const stats = cycleStats(buildCycles(data.periods));
  const periodLength = stats.periodLength.median ?? 5;
  const end = status.dataCoversUntil;
  let caption: string;
  if (status.cycleDay === null && end && end < today) {
    // Too old to place today in a cycle: show the last day the export covers.
    drawRing(ui.ring, {
      status: cycleStatus(data, end),
      periodLength,
      kicker: `on ${shortDate(end)}`,
    });
    caption = `${shortDate(end)} is the last day in this export. Request a fresh one from Flo to see today.`;
  } else {
    caption = drawRing(ui.ring, { status, periodLength });
  }
  ui.ringCaption.textContent = caption;

  ui.chatOpen.hidden = source.kind !== "demo";
  if (source.kind === "demo") {
    ui.sourceLabel.textContent = "Demo data";
    ui.useDemo.hidden = true;
    ui.dataNote.textContent =
      "Synthetic data for a made-up person. Open your own export to see yours: it's read in this tab and never uploaded.";
  } else {
    ui.sourceLabel.textContent = source.file ?? "Your export";
    ui.useDemo.hidden = false;
    const first = data.periods[0]?.start;
    const last = data.periods.at(-1)?.start;
    const span = first && last ? `, ${first} to ${last}` : "";
    const stale = end && end < today ? ` It ends ${shortDate(end)}.` : "";
    ui.dataNote.textContent = `Your export: ${data.periods.length} periods${span}. Read in this browser, never uploaded.${stale}`;
  }

  updateShare();

  // Answer the first question right away, so the demo shows what it does.
  if (mode === "offline") void ask("Where am I in my cycle?");
}

function loadDemo() {
  currentExport = null;
  pendingZip = null;
  showPassword(false);
  openStatus("");
  const data = parseFloExport(generateDemoExport(today));
  useData(data, { kind: "demo", file: null, sizeBytes: null, modified: null });
}

// An encrypted archive waiting for its password.
let pendingZip: { name: string; bytes: Uint8Array; size: number; modified: string } | null = null;

function openStatus(message: string, kind: "info" | "error" | "ok" = "info") {
  ui.openStatus.textContent = message;
  ui.openStatus.dataset.kind = kind;
}

function showPassword(show: boolean) {
  ui.openPassword.hidden = !show;
  ui.openIdle.hidden = show;
  if (show) ui.zipPassword.focus();
  else ui.zipPassword.value = "";
}

// The export open right now, kept so "Remember on this device" can save it.
let currentExport: { name: string; text: string; size: number; modified: string } | null = null;

async function syncRemembered() {
  try {
    if (ui.remember.checked && currentExport) await saveExport(currentExport);
    else if (!ui.remember.checked) await forgetExport();
  } catch {
    ui.remember.checked = false;
    openStatus("This browser won't store data (private browsing?). Nothing was saved.", "error");
  }
}

function useJson(
  text: string,
  name: string,
  sizeBytes: number,
  modified: string,
  { restored = false } = {},
) {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    openStatus("That file isn't valid JSON. Is it the export Flo emailed you?", "error");
    return false;
  }
  try {
    const data = parseFloExport(json);
    useData(data, { kind: "export", file: name, sizeBytes, modified });
  } catch (error) {
    openStatus(
      error instanceof NotAFloExportError ? error.message : "Couldn't read that file.",
      "error",
    );
    return false;
  }
  currentExport = { name, text, size: sizeBytes, modified };
  if (restored) {
    openStatus(`Opened ${name}, remembered on this device.`, "ok");
    return true;
  }
  openStatus(`Opened ${name}. Ask away.`, "ok");
  void syncRemembered();
  // On a phone the chat is below the fold: bring it up.
  if (window.matchMedia("(max-width: 920px)").matches) {
    document.getElementById("chat")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  return true;
}

async function openZip(password?: string) {
  if (!pendingZip) return;
  const zip = pendingZip;
  openStatus(password ? "Opening…" : "Reading the archive…");
  try {
    const { readExportFromZip, ArchivePasswordError } = await import("../../src/flo/archive.js");
    try {
      const inner = await readExportFromZip(zip.bytes, password);
      pendingZip = null;
      showPassword(false);
      useJson(inner.text, zip.name, zip.size, zip.modified);
    } catch (error) {
      if (error instanceof ArchivePasswordError) {
        showPassword(true);
        if (error.reason === "wrong") ui.zipPassword.select();
        openStatus(
          error.reason === "needed" ? `${zip.name} is locked.` : error.message,
          error.reason === "needed" ? "info" : "error",
        );
        return;
      }
      pendingZip = null;
      showPassword(false);
      openStatus(error instanceof Error ? error.message : "Couldn't open that archive.", "error");
    }
  } catch {
    openStatus("Couldn't load the unzip code. Check your connection and try again.", "error");
  }
}

async function loadFile(file: File) {
  pendingZip = null;
  showPassword(false);
  if (file.size > MAX_BYTES) {
    openStatus("That file is over 200 MB, which is larger than any Flo export.", "error");
    return;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const modified = new Date(file.lastModified).toISOString();
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (isZip) {
    pendingZip = { name: file.name, bytes, size: file.size, modified };
    await openZip();
  } else {
    useJson(new TextDecoder().decode(bytes), file.name, file.size, modified);
  }
}

const pickFile = () => ui.file.click();
ui.openBtn.addEventListener("click", pickFile);
ui.chatOpen.addEventListener("click", () => {
  ui.open.scrollIntoView({ behavior: "smooth", block: "center" });
  pickFile();
});
ui.file.addEventListener("change", () => {
  const file = ui.file.files?.[0];
  if (file) void loadFile(file);
  ui.file.value = "";
});
ui.openPassword.addEventListener("submit", (event) => {
  event.preventDefault();
  if (ui.zipPassword.value.trim()) void openZip(ui.zipPassword.value);
});
ui.zipShow.addEventListener("click", () => {
  const show = ui.zipPassword.type === "password";
  ui.zipPassword.type = show ? "text" : "password";
  ui.zipShow.textContent = show ? "Hide" : "Show";
  ui.zipShow.setAttribute("aria-pressed", String(show));
  ui.zipPassword.focus();
});

ui.remember.addEventListener("change", () => {
  void syncRemembered().then(() => {
    if (!ui.remember.checked) {
      if (ui.openStatus.dataset.kind !== "error")
        openStatus("Forgotten. Nothing is stored in this browser.");
    } else if (currentExport) {
      openStatus(`${currentExport.name} will open here next time.`, "ok");
    } else {
      openStatus("The next export you open will be remembered here.");
    }
  });
});

// Drop a file anywhere on the page.
let dragDepth = 0;
const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
window.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  dragDepth++;
  ui.drop.hidden = false;
});
window.addEventListener("dragleave", (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) ui.drop.hidden = true;
});
window.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
});
window.addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  ui.drop.hidden = true;
  const file = e.dataTransfer?.files[0];
  if (file) void loadFile(file);
});

ui.useDemo.addEventListener("click", loadDemo);

// ---------- partner calendar ----------

function updateShare() {
  const forecast = forecastPeriods(ctx.data, today, 6);
  ui.shareNote.textContent = "";
  if (forecast.periods.length === 0) {
    ui.shareNext.textContent = forecast.notes[0] ?? "Not enough data to forecast.";
    ui.shareDownload.disabled = true;
    ui.shareAi.disabled = true;
    return;
  }
  ui.shareDownload.disabled = false;
  ui.shareAi.disabled = false;
  const dates = forecast.periods.slice(0, 3).map((p) =>
    new Date(`${p.expected}T00:00:00Z`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }),
  );
  const who = ctx.source.kind === "demo" ? "Demo data, next periods" : "Next periods";
  ui.shareNext.textContent = `${who}: ${dates.join(" · ")} …`;
}

ui.shareDownload.addEventListener("click", () => {
  try {
    const ics = partnerCalendar(forecastPeriods(ctx.data, today, 6), {
      name: ui.shareName.value,
      includePremenstrual: ui.sharePms.checked,
    });
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = ctx.source.kind === "demo" ? "demo-partner-calendar.ics" : "partner-calendar.ics";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    ui.shareNote.textContent =
      ctx.source.kind === "demo"
        ? "Downloaded a calendar from the demo data. Open your export to make yours."
        : "Downloaded. Send it to your partner yourself; make a new one after your next export to keep it accurate.";
  } catch (error) {
    ui.shareNote.textContent =
      error instanceof Error ? error.message : "Couldn't make the calendar.";
  }
});

ui.shareAi.addEventListener("click", () => {
  try {
    const share = buildPartnerShare(ctx.data, today, {
      name: ui.shareName.value,
      wishes: ui.shareWishes.value,
    });
    const url = URL.createObjectURL(
      new Blob([`${JSON.stringify(share, null, 2)}\n`], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = ctx.source.kind === "demo" ? "demo-partner-file.json" : "for-my-partner.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    ui.shareNote.textContent =
      ctx.source.kind === "demo"
        ? "Downloaded a partner file from the demo data. Open your export to make yours."
        : "Downloaded. Send it to your partner; in Claude Desktop they pick it as the file in " +
          "flo-export-mcp's settings. Make a new one after your next export.";
  } catch (error) {
    ui.shareNote.textContent =
      error instanceof Error ? error.message : "Couldn't make the partner file.";
  }
});

// ---------- chat ----------

function addMessage(role: "user" | "assistant"): { li: HTMLLIElement; body: HTMLDivElement } {
  const li = document.createElement("li");
  li.className = `msg msg-${role}`;
  const who = document.createElement("span");
  who.className = "who";
  who.textContent = role === "user" ? "you" : mode === "claude" ? "claude" : "offline";
  const body = document.createElement("div");
  body.className = "body";
  li.append(who, body);
  ui.log.append(li);
  ui.log.scrollTop = ui.log.scrollHeight;
  return { li, body };
}

function addTrace(li: HTMLLIElement, call: string) {
  let trace = li.querySelector<HTMLElement>(".trace");
  if (!trace) {
    trace = document.createElement("div");
    trace.className = "trace";
    li.querySelector(".body")?.before(trace);
  }
  const line = document.createElement("code");
  line.textContent = `→ ${call}`;
  trace.append(line);
}

function setBusy(controller: AbortController | null) {
  busy = controller;
  ui.send.textContent = controller ? "Stop" : "Ask";
  ui.q.disabled = controller !== null;
  for (const b of ui.chips.querySelectorAll("button")) b.disabled = controller !== null;
}

async function ask(question: string) {
  const q = question.trim();
  if (!q || busy) return;
  const user = addMessage("user");
  user.body.textContent = q;
  const reply = addMessage("assistant");

  if (mode === "offline") {
    const answer = quickAnswer(ctx, q);
    for (const c of answer.calls) addTrace(reply.li, c);
    renderMarkdown(reply.body, answer.text);
    ui.log.scrollTop = ui.log.scrollHeight;
    return;
  }

  if (!client) {
    reply.li.classList.add("msg-error");
    reply.body.textContent = "Add your Claude API key above first, or switch to Offline.";
    ui.key.focus();
    return;
  }

  const controller = new AbortController();
  setBusy(controller);
  reply.li.classList.add("msg-pending");
  let text = "";
  const claude = await loadClaude();
  try {
    await claude.askClaude({
      client,
      ctx,
      history,
      question: q,
      signal: controller.signal,
      callbacks: {
        onText(delta) {
          reply.li.classList.remove("msg-pending");
          text += delta;
          renderMarkdown(reply.body, text);
          ui.log.scrollTop = ui.log.scrollHeight;
        },
        onToolCall(name, input) {
          addTrace(reply.li, `${name} ${JSON.stringify(input)}`);
          // Text before a tool call is a preamble; start the answer fresh.
          text += "\n\n";
        },
      },
    });
  } catch (error) {
    reply.li.classList.add("msg-error");
    const message = error instanceof claude.ChatError ? error.message : "Something went wrong.";
    const note = document.createElement("p");
    note.className = "err";
    note.textContent = message;
    reply.body.append(note);
    // Drop the failed turn so the next question starts from a valid history.
    const lastUser = history.findLastIndex(
      (m) => m.role === "user" && typeof m.content === "string",
    );
    if (lastUser >= 0) history = history.slice(0, lastUser);
  } finally {
    reply.li.classList.remove("msg-pending");
    setBusy(null);
    ui.q.focus();
  }
}

ui.ask.addEventListener("submit", (e) => {
  e.preventDefault();
  if (busy) {
    busy.abort();
    return;
  }
  const q = ui.q.value;
  ui.q.value = "";
  void ask(q);
});

ui.chips.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (b?.textContent) void ask(b.textContent);
});

// ---------- mode & key ----------

async function setKey(key: string | null) {
  if (key) {
    sessionStorage.setItem(KEY_STORAGE, key);
    client = (await loadClaude()).createClient(key);
    ui.key.value = "";
    ui.key.placeholder = "Key saved for this tab";
    ui.forgetKey.hidden = false;
  } else {
    sessionStorage.removeItem(KEY_STORAGE);
    client = null;
    ui.key.placeholder = "sk-ant-…";
    ui.forgetKey.hidden = true;
  }
}

for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
  radio.addEventListener("change", () => {
    mode = radio.value === "claude" ? "claude" : "offline";
    ui.keyForm.hidden = mode !== "claude";
    history = [];
    ui.q.placeholder =
      mode === "claude" ? "Ask Claude anything about this data" : "Ask about this data";
    if (mode === "claude" && !client) ui.key.focus();
  });
}

ui.keyForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const key = ui.key.value.trim();
  if (key) void setKey(key);
});
ui.forgetKey.addEventListener("click", () => void setKey(null));

const saved = sessionStorage.getItem(KEY_STORAGE);
if (saved) void setKey(saved);

// ---------- install tabs & copy ----------

const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
function selectTab(tab: HTMLButtonElement) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    const panel = document.getElementById(t.getAttribute("aria-controls") ?? "");
    if (panel) panel.hidden = !on;
  }
}
for (const [i, tab] of tabs.entries()) {
  tab.addEventListener("click", () => selectTab(tab));
  tab.addEventListener("keydown", (e) => {
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    const next = tabs[(i + dir + tabs.length) % tabs.length];
    if (next) {
      selectTab(next);
      next.focus();
    }
  });
}

for (const pre of document.querySelectorAll("pre")) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "copy";
  button.textContent = "Copy";
  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(pre.querySelector("code")?.textContent ?? "");
    button.textContent = "Copied";
    setTimeout(() => {
      button.textContent = "Copy";
    }, 1500);
  });
  pre.append(button);
}

loadDemo();

// Reopen a remembered export.
void loadExport().then((saved) => {
  if (!saved) return;
  ui.remember.checked = true;
  if (!useJson(saved.text, saved.name, saved.size, saved.modified, { restored: true })) {
    void forgetExport();
    ui.remember.checked = false;
  }
});
