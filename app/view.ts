/**
 * The cycle card inside the chat (MCP Apps View). It draws whatever the
 * flo_show_cycle / partner_show_heads_up tool returned, and its one button
 * calls the matching logging tool through the host, then redraws.
 *
 * All text goes in through textContent: nothing from the data becomes HTML.
 */

import { App } from "@modelcontextprotocol/ext-apps";
import type { Dashboard } from "../src/app/dashboard.js";

const SVG = "http://www.w3.org/2000/svg";
const card = document.getElementById("card") as HTMLElement;
let current: Dashboard | null = null;
let showTool = "flo_show_cycle";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag: string, attrs: Record<string, string | number>, text?: string) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

const fmt = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

function ring(r: NonNullable<Dashboard["ring"]>): SVGSVGElement {
  const size = 132;
  const c = size / 2;
  const radius = 52;
  const circ = 2 * Math.PI * radius;
  const root = svg("svg", {
    viewBox: `0 0 ${size} ${size}`,
    width: size,
    height: size,
    class: "ring",
    role: "img",
    "aria-label": `Cycle day ${r.cycleDay} of about ${r.cycleLength}${r.label ? `, ${r.label}` : ""}`,
  }) as SVGSVGElement;
  root.append(svg("circle", { cx: c, cy: c, r: radius, class: "track" }));
  const period = svg("circle", {
    cx: c,
    cy: c,
    r: radius,
    "stroke-dasharray": `${(circ * r.periodLength) / r.cycleLength} ${circ}`,
    transform: `rotate(-90 ${c} ${c})`,
    class: "arc period",
  });
  root.append(period);
  const angle = ((r.cycleDay - 0.5) / r.cycleLength) * 2 * Math.PI - Math.PI / 2;
  root.append(
    svg("circle", {
      cx: c + radius * Math.cos(angle),
      cy: c + radius * Math.sin(angle),
      r: 8,
      class: "today",
    }),
  );
  root.append(
    svg("text", { x: c, y: c - 14, class: "small" }, "day"),
    svg("text", { x: c, y: c + 14, class: "big" }, String(r.cycleDay)),
    svg("text", { x: c, y: c + 32, class: "small" }, r.label),
  );
  return root;
}

function render(d: Dashboard) {
  current = d;
  showTool = d.mode === "partner" ? "partner_show_heads_up" : "flo_show_cycle";
  card.replaceChildren();

  const top = el("div", { class: "top" });
  if (d.ring) top.append(ring(d.ring));
  const head = el("div");
  head.append(el("p", { class: "kicker" }, d.title), el("h1", {}, d.headline));
  const facts = el("dl", { class: "facts" });
  for (const f of d.facts) facts.append(el("dt", {}, f.label), el("dd", {}, f.value));
  head.append(facts);
  top.append(head);
  card.append(top);

  if (d.upcoming.length) {
    const list = el("ul", { class: "upcoming", "aria-label": "Upcoming periods" });
    for (const u of d.upcoming) {
      const li = el("li");
      li.append(el("b", {}, fmt(u.expected)), `${fmt(u.earliest)} – ${fmt(u.latest)}`);
      list.append(li);
    }
    card.append(list);
  }

  if (d.wishes) {
    const w = el("p", { class: "wishes" });
    w.append(el("span", {}, "What she says helps"), d.wishes);
    card.append(w);
  }

  if (d.notes.length) {
    const notes = el("ul", { class: "notes" });
    for (const n of d.notes) notes.append(el("li", {}, n));
    card.append(notes);
  }

  if (d.logAction) {
    const actions = el("div", { class: "actions" });
    const button = el("button", { type: "button" }, d.logAction.label);
    const status = el("span", { class: "status", role: "status" });
    button.addEventListener("click", () => void logToday(d.logAction?.tool ?? "", button, status));
    actions.append(button, status);
    card.append(actions);
  }

  card.append(el("p", { class: "fine" }, d.disclaimer));
}

const app = new App({ name: "flo-export-mcp cycle card", version: "1.0.0" });

async function logToday(tool: string, button: HTMLButtonElement, status: HTMLElement) {
  button.disabled = true;
  status.textContent = "Saving…";
  try {
    const result = await app.callServerTool({ name: tool, arguments: {} });
    if (result.isError) {
      const text = result.content?.find((c) => c.type === "text");
      status.textContent = text && "text" in text ? String(text.text) : "Couldn't save that.";
      button.disabled = false;
      return;
    }
    const fresh = await app.callServerTool({ name: showTool, arguments: {} });
    if (fresh.structuredContent) render(fresh.structuredContent as Dashboard);
    const after = card.querySelector(".status");
    if (after) after.textContent = "Saved on your computer.";
  } catch (error) {
    status.textContent = `Couldn't save: ${(error as Error).message}`;
    button.disabled = false;
  }
}

function applyTheme() {
  const theme = app.getHostContext()?.theme;
  if (theme) document.documentElement.dataset.theme = theme;
}

app.ontoolresult = (result) => {
  if (result.structuredContent) render(result.structuredContent as Dashboard);
  else if (!current) card.textContent = "Nothing to show.";
};
app.onhostcontextchanged = () => applyTheme();

void app.connect().then(applyTheme);
