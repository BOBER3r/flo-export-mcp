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
const DURATION = 45.5;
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

// Upbeat pop loop at 120 BPM: F – C – Dm – Bb, one chord per bar, under the
// whole video, resolving to F on the end card. Music only, plus one chime for
// the phone notification. No effects tied to things appearing.
const BEAT = 0.5;
const BAR = BEAT * 4;
const END = 42.0; // the end card's data-start in scene.html

const LOOP = [
  { pad: [53, 57, 60, 65], arp: [65, 69, 72, 77], bass: 41 }, // F
  { pad: [52, 55, 60, 64], arp: [64, 67, 72, 76], bass: 36 }, // C
  { pad: [50, 57, 62, 65], arp: [62, 65, 69, 74], bass: 38 }, // Dm
  { pad: [50, 53, 58, 62], arp: [62, 65, 70, 74], bass: 34 }, // Bb
];
const ARP = [0, 1, 2, 3, 2, 1, 2, 1];

/** Pluck: bright, short, a little octave shimmer. */
function pluck(t, note, gain, pan) {
  const f = midi(note);
  add(t, 0.5, (x) => {
    const e = env(x, 0.003, 0.11);
    return e * (Math.sin(TAU * f * x) + 0.3 * Math.sin(TAU * f * 2 * x) + 0.1 * Math.sin(TAU * f * 3 * x));
  }, { gain, pan, send: 0.3 });
}

/** Bass: round sine with a touch of harmonic, short and bouncy. */
function bass(t, note, gain) {
  const f = midi(note);
  add(t, 0.3, (x) => env(x, 0.004, 0.09) * (Math.sin(TAU * f * x) + 0.25 * Math.sin(TAU * f * 2 * x)), {
    gain,
    send: 0.02,
  });
}

/** Shaker: very soft band-limited noise on the off-beats. */
function shaker(t, gain) {
  let lo = 0;
  let prev = 0;
  add(t, 0.07, (x) => {
    const n = noise();
    lo += 0.5 * (n - lo);
    const s = lo - prev;
    prev = lo;
    return s * env(x, 0.008, 0.02);
  }, { gain, pan: 0.25, send: 0.1 });
}

for (let bar = 0; bar * BAR < END; bar++) {
  const t0 = bar * BAR;
  // The last bar before the end card plays C (the dominant) so the end card's F lands as a resolution.
  const c = t0 + BAR >= END ? LOOP[1] : LOOP[bar % LOOP.length];
  const len = Math.min(BAR, END - t0);
  pad(t0, c.pad, len + 0.3, { gain: 0.022, cutoff: [900, 2400] });
  for (let i = 0; i < 8; i++) {
    const t = t0 + i * (BEAT / 2);
    if (t >= END) break;
    pluck(t, c.arp[ARP[i]], 0.045, i % 2 ? 0.3 : -0.3);
    if (t >= 1.0) bass(t, c.bass + (i % 2 ? 12 : 0), 0.08);
    if (t >= 3.0 && i % 2) shaker(t, 0.05);
  }
  for (let i = 0; i < 4; i++) {
    const t = t0 + i * BEAT;
    if (t >= 1.0 && t < END) sub(t, 0.16, 150, 50);
  }
}

chime(31.5); // "Period expected in 2 days": partner scene (29.0) + the notification's data-at (2.5)

// End card: resolve to F and let it ring.
pad(END, [53, 57, 60, 65, 69], DURATION - END, { gain: 0.016, cutoff: [1200, 600] });
bass(END, 41, 0.1);
sub(END, 0.16, 150, 50);
keys(END, 65, { gain: 0.06, len: 3.2 });
keys(END, 72, { gain: 0.045, len: 3.2, pan: 0.2 });
keys(END, 77, { gain: 0.04, len: 3.2, pan: -0.2 });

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
