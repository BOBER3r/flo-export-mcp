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

// Sparse on purpose: music, one chime for the phone notification and a closing
// chord. No hits, typing, ticks or transition effects.

// Hook: a slow pulse, then a soft beat under the middle scenes.
for (let t = 0.05; t < 3.0; t += BEAT * 2) sub(t, 0.12, 110, 50);
for (let t = 3.0; t < 26.4; t += BEAT * 2) sub(t, 0.12, 110, 55);

chime(20.0); // "Period expected in 2 days"

// End card.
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

// Measure the mix, then apply one fixed gain to about -15 LUFS (linear, so the
// mix keeps its shape) with a limiter as a safety net.
const meter = spawnSync(FFMPEG, ["-hide_banner", "-i", wav, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" });
const integrated = Number(/I:\s+(-?[\d.]+) LUFS/.exec(meter.stderr.split("Summary:").at(-1) ?? "")?.[1]);
if (!Number.isFinite(integrated)) throw new Error("could not measure loudness");
const gainDb = (-15 - integrated).toFixed(2);
console.log(`mix at ${integrated} LUFS, applying ${gainDb} dB`);

// Mux into both formats.
for (const name of ["flo-export-mcp-launch-1920x1080", "flo-export-mcp-launch-1080x1350"]) {
  const video = `${OUT}${name}.mp4`;
  if (!existsSync(video)) continue;
  const tmp = `${OUT}${name}.tmp.mp4`;
  const r = spawnSync(FFMPEG, [
    "-loglevel", "error", "-y",
    "-i", video, "-i", wav,
    "-map", "0:v:0", "-map", "1:a:0",
    "-c:v", "copy",
    "-af", `volume=${gainDb}dB,alimiter=limit=0.84:attack=1:level=false`,
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
    "-shortest", "-movflags", "+faststart", tmp,
  ], { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`ffmpeg failed for ${name}`);
  renameSync(tmp, video);
  console.log(`added sound to ${video}`);
}
