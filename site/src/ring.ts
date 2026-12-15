/**
 * The cycle ring: one segment per day of the current cycle, drawn clockwise
 * from the top. Period days are solid, the estimated fertile window is
 * hatched, and today is marked with a pin.
 */

import { type CycleStatus, estimatedOvulationDay, phaseRanges } from "../../src/analysis/cycles.js";

const NS = "http://www.w3.org/2000/svg";
const C = 200;
const R = 148;
const WIDTH = 26;

function el<K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string | number>,
  text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

const polar = (deg: number, r: number): [number, number] => {
  const rad = (deg * Math.PI) / 180;
  return [C + r * Math.cos(rad), C + r * Math.sin(rad)];
};

/** Annular sector between two angles (degrees, 0 = 3 o'clock). */
function sector(a0: number, a1: number, r0: number, r1: number): string {
  const [x0, y0] = polar(a0, r1);
  const [x1, y1] = polar(a1, r1);
  const [x2, y2] = polar(a1, r0);
  const [x3, y3] = polar(a0, r0);
  const large = a1 - a0 > 180 ? 1 : 0;
  const f = (n: number) => n.toFixed(2);
  return [
    `M${f(x0)} ${f(y0)}`,
    `A${r1} ${r1} 0 ${large} 1 ${f(x1)} ${f(y1)}`,
    `L${f(x2)} ${f(y2)}`,
    `A${r0} ${r0} 0 ${large} 0 ${f(x3)} ${f(y3)}`,
    "Z",
  ].join(" ");
}

const angleOf = (day: number, length: number) => -90 + ((day - 1) * 360) / length;

export interface RingInput {
  status: CycleStatus;
  /** Typical period length in days, for drawing the period segment. */
  periodLength: number;
  /** Line above the day number; defaults to "today is". */
  kicker?: string;
}

export function drawRing(
  svg: SVGSVGElement,
  { status, periodLength, kicker = "today is" }: RingInput,
): string {
  for (const child of [...svg.children]) if (child.tagName !== "title") child.remove();

  const defs = el("defs", {});
  const hatch = el("pattern", {
    id: "hatch",
    width: 5,
    height: 5,
    patternUnits: "userSpaceOnUse",
    patternTransform: "rotate(45)",
  });
  hatch.append(el("rect", { width: 5, height: 5, class: "seg-fertile-bg" }));
  hatch.append(el("line", { x1: 0, y1: 0, x2: 0, y2: 5, class: "seg-hatch" }));
  defs.append(hatch);
  svg.append(defs);

  const day = status.cycleDay;
  const typical = status.typicalCycleLength;
  if (day === null || typical === null) {
    svg.append(el("circle", { cx: C, cy: C, r: R - WIDTH / 2, class: "ring-empty" }));
    svg.append(el("text", { x: C, y: C + 6, class: "ring-day-small" }, "no cycle to show"));
    return status.notes[0] ?? "Not enough logged periods to draw a cycle.";
  }

  const length = Math.max(typical, day);
  const P = Math.min(periodLength, typical - 1);
  const ovulation = estimatedOvulationDay(typical, P);
  const step = 360 / length;
  const gap = Math.min(1.6, step * 0.28);

  const segs = el("g", { class: "segs" });
  for (let d = 1; d <= length; d++) {
    const a0 = angleOf(d, length) + gap / 2;
    const a1 = a0 + step - gap;
    let cls = "seg";
    if (d <= P) cls += " seg-period";
    else if (d > typical) cls += " seg-late";
    else if (d >= ovulation - 5 && d <= ovulation + 1) cls += " seg-fertile";
    if (d === ovulation) cls += " seg-ovulation";
    if (d < day) cls += " seg-past";
    if (d === day) cls += " seg-today";
    const path = el("path", {
      d: sector(a0, a1, R - WIDTH / 2, R + WIDTH / 2),
      class: cls,
      style: `--i:${d}`,
    });
    segs.append(path);
  }
  svg.append(segs);

  // Phase labels just outside the ring, at the middle of each phase.
  const ranges = phaseRanges(typical, P);
  const names: Record<string, string> = {
    menstrual: "period",
    follicular: "follicular",
    ovulatory: "fertile",
    luteal: "luteal",
  };
  for (const [phase, [from, to]] of Object.entries(ranges)) {
    if (to < from) continue;
    const mid = angleOf((from + to + 1) / 2, length);
    const [x, y] = polar(mid, R + WIDTH / 2 + 12);
    const anchor = x > C + 24 ? "start" : x < C - 24 ? "end" : "middle";
    svg.append(
      el(
        "text",
        { x: x.toFixed(1), y: (y + 4).toFixed(1), class: "ring-phase", "text-anchor": anchor },
        names[phase] ?? phase,
      ),
    );
  }

  // Today: a pin pointing at today's segment from inside the ring.
  const mid = angleOf(day, length) + step / 2;
  const [px, py] = polar(mid, R - WIDTH / 2 - 10);
  const [tx, ty] = polar(mid, R - WIDTH / 2 - 2);
  svg.append(el("line", { x1: px, y1: py, x2: tx, y2: ty, class: "ring-pin" }));
  svg.append(el("circle", { cx: px, cy: py, r: 4.5, class: "ring-pin-dot" }));

  svg.append(el("text", { x: C, y: C - 30, class: "ring-kicker" }, kicker));
  svg.append(el("text", { x: C, y: C + 22, class: "ring-day" }, `day ${day}`));
  const sub =
    status.basis === "late"
      ? `${status.daysLate ?? 0} days late`
      : status.phase
        ? `${status.phase} phase`
        : "";
  svg.append(el("text", { x: C, y: C + 52, class: "ring-sub" }, sub));

  const svgTitle = svg.querySelector("title");
  if (svgTitle) {
    svgTitle.textContent = `Cycle day ${day} of about ${typical}${status.phase ? `, ${status.phase} phase` : ""}`;
  }

  if (status.basis === "late") {
    return `The period is ${status.daysLate} days later than the usual ${typical}-day cycle.`;
  }
  if (status.nextPeriod) {
    const { inDays, expected } = status.nextPeriod;
    const date = new Date(`${expected}T00:00:00Z`).toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    });
    const when = inDays === 0 ? "today" : inDays > 0 ? `in ${inDays} days` : `${-inDays} days ago`;
    return `Recent cycles run about ${typical} days. Next period expected ${date}, ${when}.`;
  }
  return `Recent cycles run about ${typical} days.`;
}
