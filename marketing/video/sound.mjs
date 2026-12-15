// Synthesizes the soundtrack for the launch video and muxes it into the MP4s.
// Everything is generated here from oscillators and noise: no samples, no
// third-party music, so there is nothing to license. Cue times mirror the
// data-start / data-at / data-type values in scene.html.
//
//   node sound.mjs        write out/soundtrack.wav and add it to both MP4s

import { spawnSync } from "node:child_process";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const OUT = fileURLToPath(new URL("./out/", import.meta.url));
const FFMPEG = process.env.FFMPEG ?? (existsSync("/opt/homebrew/bin/ffmpeg") ? "/opt/homebrew/bin/ffmpeg" : "ffmpeg");
const SR = 48000;
const DURATION = 29.8;
const N = Math.ceil(SR * DURATION);

// Two buses: dry and a reverb send, both stereo.
const dry = [new Float32Array(N), new Float32Array(N)];
const wet = [new Float32Array(N), new Float32Array(N)];

// Deterministic noise so re-renders are identical.
let seed = 1234567;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const noise = () => rand() * 2 - 1;

const midi = (m) => 440 * 2 ** ((m - 69) / 12);
const TAU = Math.PI * 2;

/** Adds a mono voice at time t (s), panned (-1..1), with a reverb send. */
function add(t, length, fn, { gain = 1, pan = 0, send = 0.2 } = {}) {
  const start = Math.floor(t * SR);
  const len = Math.floor(length * SR);
  const l = Math.cos(((pan + 1) * Math.PI) / 4);
  const r = Math.sin(((pan + 1) * Math.PI) / 4);
  for (let i = 0; i < len; i++) {
    const j = start + i;
    if (j < 0 || j >= N) continue;
    const s = fn(i / SR, i) * gain;
    dry[0][j] += s * l;
    dry[1][j] += s * r;
    wet[0][j] += s * l * send;
    wet[1][j] += s * r * send;
  }
}

const env = (x, a, d) => (x < a ? x / a : Math.exp(-(x - a) / d));

// ---------- instruments ----------

/** Soft electric-piano-ish tone: sine with a decaying bell partial. */
function keys(t, note, { len = 1.6, gain = 0.12, pan = 0, send = 0.35 } = {}) {
  const f = midi(note);
  add(t, len, (x) => {
    const e = env(x, 0.006, len / 3.2);
    const bell = Math.sin(TAU * f * 3.01 * x) * Math.exp(-x * 9) * 0.25;
    return e * (Math.sin(TAU * f * x) + 0.18 * Math.sin(TAU * f * 2 * x) + bell);
  }, { gain, pan, send });
}

/** Warm pad: detuned saws through a slowly opening one-pole low-pass. */
function pad(t, notes, len, { gain = 0.035, cutoff = [400, 1400] } = {}) {
  notes.forEach((note, k) => {
    const f = midi(note);
    const pan = (k / Math.max(1, notes.length - 1)) * 1.2 - 0.6;
    let y = 0;
    add(t, len, (x) => {
      const fadeIn = Math.min(1, x / 0.9);
      const fadeOut = Math.min(1, (len - x) / 0.9);
      let s = 0;
      for (const d of [-0.11, 0, 0.13]) s += ((x * f * (1 + d / 100)) % 1) * 2 - 1;
      const fc = cutoff[0] + (cutoff[1] - cutoff[0]) * Math.min(1, x / len);
      const a = 1 - Math.exp((-TAU * fc) / SR);
      y += a * (s / 3 - y);
      return y * fadeIn * fadeOut;
    }, { gain, pan, send: 0.5 });
  });
}

/** Sub pulse: a sine with a quick pitch drop, felt more than heard. */
function sub(t, gain = 0.32, from = 90, to = 46) {
  let ph = 0;
  add(t, 0.42, (x) => {
    const f = to + (from - to) * Math.exp(-x * 30);
    ph += (TAU * f) / SR;
    return Math.sin(ph) * env(x, 0.003, 0.11);
  }, { gain, send: 0.05 });
}

/** Stamp: sub hit plus a short low noise thud, for words landing on screen. */
function stamp(t, gain = 1) {
  sub(t, 0.55 * gain, 120, 42);
  let y = 0;
  add(t, 0.25, (x) => {
    y += 0.08 * (noise() - y);
    return y * 6 * env(x, 0.002, 0.04);
  }, { gain: 0.5 * gain, send: 0.3 });
}

/** Soft offbeat tick: high-passed noise. */
function hat(t, gain = 0.035, pan = 0.3) {
  let prev = 0;
  add(t, 0.06, (x) => {
    const n = noise();
    const s = n - prev;
    prev = n;
    return s * env(x, 0.001, 0.012);
  }, { gain, pan, send: 0.05 });
}

/** Typing click: a tiny filtered click with random pitch and pan. */
function key(t, gain = 0.06) {
  const f = 1800 + rand() * 1400;
  const pan = rand() * 0.6 - 0.3;
  add(t, 0.03, (x) => (Math.sin(TAU * f * x) * 0.5 + noise() * 0.5) * env(x, 0.0005, 0.005), {
    gain,
    pan,
    send: 0.08,
  });
}

function typing(t, text, cps, gain) {
  let i = 0;
  for (const ch of text) {
    if (ch.trim()) key(t + i / cps + (rand() - 0.5) * 0.008, gain * (0.75 + rand() * 0.5));
    i++;
  }
}

/** Whoosh into a scene: noise swell with a rising filter. */
function whoosh(t, len = 0.45, gain = 0.09) {
  let y = 0;
  add(t - len, len + 0.12, (x) => {
    const p = Math.min(1, x / len);
    const fc = 300 + 4200 * p * p;
    const a = 1 - Math.exp((-TAU * fc) / SR);
    y += a * (noise() - y);
    const e = x < len ? p * p : Math.exp(-(x - len) * 40);
    return y * e;
  }, { gain, send: 0.4 });
}

/** Notification chime: two bell tones. */
function chime(t) {
  for (const [dt, note, pan] of [
    [0, 83, -0.15],
    [0.12, 88, 0.15],
  ]) {
    const f = midi(note);
    add(t + dt, 1.6, (x) => {
      const e = env(x, 0.002, 0.45);
      return e * (Math.sin(TAU * f * x) + 0.35 * Math.sin(TAU * f * 2.76 * x) * Math.exp(-x * 6));
    }, { gain: 0.13, pan, send: 0.45 });
  }
}

/** Short pitched blip, for tool calls and checkmarks. */
function blip(t, note, gain = 0.08, pan = 0) {
  const f = midi(note);
  add(t, 0.25, (x) => Math.sin(TAU * f * x + 2 * Math.sin(TAU * f * 2 * x) * Math.exp(-x * 30)) * env(x, 0.002, 0.05), {
    gain,
    pan,
    send: 0.3,
  });
}

/** Mouse click. */
function click(t) {
  add(t, 0.04, (x) => (noise() * 0.6 + Math.sin(TAU * 3200 * x) * 0.4) * env(x, 0.0003, 0.004), { gain: 0.22, send: 0.05 });
  add(t + 0.07, 0.04, (x) => (noise() * 0.6 + Math.sin(TAU * 2600 * x) * 0.4) * env(x, 0.0003, 0.004), { gain: 0.14, send: 0.05 });
}

// ---------- the score ----------

const BEAT = 60 / 96;

// Harmony per scene (MIDI notes). D minor colour that resolves to F major at the end.
const CHORDS = [
  { from: 0, to: 3.0, pad: [38, 50, 57, 60, 65], keys: [] },
  { from: 3.0, to: 7.3, pad: [34, 50, 57, 62, 65], keys: [62, 65, 69, 72] }, // Bbmaj7
  { from: 7.3, to: 13.6, pad: [41, 53, 60, 64, 69], keys: [64, 67, 69, 72] }, // Fmaj7
  { from: 13.6, to: 17.3, pad: [36, 52, 55, 62, 67], keys: [62, 64, 67, 72] }, // C6/9
  { from: 17.3, to: 23.8, pad: [38, 53, 57, 60, 64], keys: [60, 65, 69, 72] }, // Dm9
  { from: 23.8, to: 26.5, pad: [34, 50, 58, 62, 65], keys: [62, 65, 70, 74] }, // Bb
  { from: 26.5, to: DURATION, pad: [41, 53, 60, 64, 67, 69], keys: [65, 69, 72, 76] }, // Fmaj9
];

for (const c of CHORDS) {
  const len = c.to - c.from + (c.to < DURATION ? 0.6 : 0);
  pad(c.from - 0.05, c.pad, len, { gain: c.from === 0 ? 0.03 : 0.04, cutoff: c.from === 0 ? [250, 700] : [500, 1600] });
  // Broken-chord keys on the off-beats, sparse.
  if (c.keys.length) {
    let k = 0;
    for (let t = c.from + BEAT / 2; t < c.to - 0.2; t += BEAT) {
      if (c.from >= 26.5 && t > c.from + 1.2) break;
      keys(t, c.keys[k % c.keys.length], { gain: 0.06, pan: k % 2 ? 0.35 : -0.35, len: 1.2 });
      k++;
    }
  }
}

// Hook: heartbeat-like sub pulse, then everything opens at 3.0.
for (let t = 0.05; t < 3.0; t += BEAT * 2) sub(t, 0.22, 110, 50);
// Groove under the middle scenes.
for (let t = 3.0; t < 26.4; t += BEAT) {
  sub(t, 0.15, 110, 55);
  hat(t + BEAT / 2, 0.03, 0.35);
}

// Landing words.
stamp(0.05, 0.6);
stamp(0.55, 1); // "and no API."
stamp(3.75, 0.8); // "Locally."

// Scene changes.
for (const t of [3.0, 7.3, 13.6, 17.3, 23.8, 26.5]) whoosh(t);

// Typing (start = scene start + data-type delay). Kept well under the music.
const TYPE_GAIN = 0.2;
typing(4.5, "claude mcp add flo -- \\  npx -y flo-export-mcp --export ~/flo.json", 34, TYPE_GAIN * 0.07);
blip(7.25, 79, 0.07); // "MCP server · runs on your machine"
typing(7.7, "When do my headaches happen?", 30, TYPE_GAIN * 0.07);
blip(9.05, 76, 0.09, -0.2); // tool call trace
typing(9.8, "Headache: logged in 92% of cycles, 2.2× more often per day in the 7 days before a period.", 46, TYPE_GAIN * 0.035);

// Ring: one rising tick per segment, then "day 22" lands.
const PENTA = [0, 2, 4, 7, 9];
for (let i = 0; i < 29; i++) {
  const note = 72 + PENTA[i % 5] + 12 * Math.floor(i / 5) * 0.5;
  blip(13.85 + i * 0.045, Math.round(note), 0.03, (i / 28) * 1.2 - 0.6);
}
blip(13.7, 76, 0.08, 0.3); // tool call trace
keys(14.84, 77, { gain: 0.12, len: 2.2 });
keys(14.84, 81, { gain: 0.08, len: 2.2 });

// Partner.
click(18.6);
blip(18.75, 84, 0.05, -0.3); // file appears
chime(20.0);
typing(20.9, "Her period is expected Wednesday. Maybe keep Wednesday evening free and ask what she'd like.", 70, TYPE_GAIN * 0.03);

// Privacy checks.
blip(24.65, 76, 0.08, -0.3);
blip(24.8, 79, 0.08, 0);
blip(24.95, 84, 0.08, 0.3);

// End card.
stamp(26.55, 0.7);
keys(26.6, 65, { gain: 0.1, len: 3.2 });
keys(26.6, 72, { gain: 0.08, len: 3.2, pan: 0.2 });
keys(26.6, 76, { gain: 0.07, len: 3.2, pan: -0.2 });

// ---------- reverb (Schroeder: parallel combs into series allpasses) ----------

function reverb(input, sizes) {
  const out = new Float32Array(N);
  for (const d of sizes.combs) {
    const buf = new Float32Array(d);
    let i = 0;
    let lp = 0;
    for (let n = 0; n < N; n++) {
      const y = buf[i];
      lp = y * 0.7 + lp * 0.3;
      buf[i] = input[n] + lp * 0.8;
      out[n] += y / sizes.combs.length;
      i = (i + 1) % d;
    }
  }
  for (const d of sizes.allpass) {
    const buf = new Float32Array(d);
    let i = 0;
    for (let n = 0; n < N; n++) {
      const b = buf[i];
      const x = out[n];
      buf[i] = x + b * 0.5;
      out[n] = b - x * 0.5;
      i = (i + 1) % d;
    }
  }
  return out;
}

const rl = reverb(wet[0], { combs: [1557, 1617, 1491, 1422], allpass: [225, 556] });
const rr = reverb(wet[1], { combs: [1580, 1640, 1514, 1445], allpass: [248, 579] });

// ---------- mix, fade, soft clip, write ----------

const pcm = Buffer.alloc(N * 4);
for (let n = 0; n < N; n++) {
  const t = n / SR;
  const fade = Math.min(1, t / 0.02, (DURATION - t) / 1.6);
  for (let ch = 0; ch < 2; ch++) {
    const s = (dry[ch][n] + (ch ? rr[n] : rl[n]) * 0.9) * fade;
    pcm.writeInt16LE(Math.round(Math.tanh(s * 1.1) * 0.95 * 32767), n * 4 + ch * 2);
  }
}
const header = Buffer.alloc(44);
header.write("RIFF", 0);
header.writeUInt32LE(36 + pcm.length, 4);
header.write("WAVEfmt ", 8);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(2, 22);
header.writeUInt32LE(SR, 24);
header.writeUInt32LE(SR * 4, 28);
header.writeUInt16LE(4, 32);
header.writeUInt16LE(16, 34);
header.write("data", 36);
header.writeUInt32LE(pcm.length, 40);
const wav = `${OUT}soundtrack.wav`;
writeFileSync(wav, Buffer.concat([header, pcm]));
console.log(`wrote ${wav}`);

// Mux into both formats, normalised for social video (-14 LUFS, -1 dBTP).
for (const name of ["flo-export-mcp-launch-1920x1080", "flo-export-mcp-launch-1080x1350"]) {
  const video = `${OUT}${name}.mp4`;
  if (!existsSync(video)) continue;
  const tmp = `${OUT}${name}.tmp.mp4`;
  const r = spawnSync(FFMPEG, [
    "-loglevel", "error", "-y",
    "-i", video, "-i", wav,
    "-map", "0:v:0", "-map", "1:a:0",
    "-c:v", "copy",
    "-af", "loudnorm=I=-14:TP=-1.5:LRA=9,alimiter=limit=0.89:level=false",
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
    "-shortest", "-movflags", "+faststart", tmp,
  ], { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`ffmpeg failed for ${name}`);
  renameSync(tmp, video);
  console.log(`added sound to ${video}`);
}
