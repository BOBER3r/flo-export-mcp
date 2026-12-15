// Renders scene.html to MP4 by seeking frame by frame and piping PNGs to ffmpeg.
//
//   node render.mjs all                 both formats + poster
//   node render.mjs wide | tall         one format
//   node render.mjs stills [wide|tall] [t1,t2,...]   PNG stills into out/stills/
//
// Needs ffmpeg on PATH (or FFMPEG=/path/to/ffmpeg) and a Chromium that Playwright
// can launch; falls back to the system Google Chrome.

import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../.."); // repo root, so the scene can load fonts from node_modules
const OUT = join(HERE, "out");
const FFMPEG = process.env.FFMPEG ?? (existsSync("/opt/homebrew/bin/ffmpeg") ? "/opt/homebrew/bin/ffmpeg" : "ffmpeg");
const POSTER_T = 2.7;

const FORMATS = {
  wide: { width: 1920, height: 1080, file: "flo-export-mcp-launch-1920x1080.mp4" },
  tall: { width: 1080, height: 1350, file: "flo-export-mcp-launch-1080x1350.mp4" },
};

const MIME = { ".html": "text/html", ".woff2": "font/woff2", ".woff": "font/woff", ".css": "text/css", ".js": "text/javascript" };

function serve() {
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
    const file = join(ROOT, path);
    if (req.method !== "GET" || !file.startsWith(ROOT) || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

async function launch() {
  try {
    return await chromium.launch();
  } catch {
    return chromium.launch({ channel: "chrome" });
  }
}

async function open(browser, base, fmt) {
  const { width, height } = FORMATS[fmt];
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.error("page error:", e.message));
  page.on("requestfailed", (r) => console.error("request failed:", r.url()));
  await page.goto(`${base}/marketing/video/scene.html?fmt=${fmt}`);
  await page.evaluate(() => window.ready);
  return page;
}

async function renderVideo(browser, base, fmt) {
  const { width, height, file } = FORMATS[fmt];
  const page = await open(browser, base, fmt);
  const { duration, fps } = await page.evaluate(() => ({ duration: window.DURATION, fps: window.FPS }));
  const frames = Math.round(duration * fps);
  const out = join(OUT, file);
  const ff = spawn(
    FFMPEG,
    ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "-",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-preset", "slow", "-r", String(fps),
      "-movflags", "+faststart", "-an", out],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const done = new Promise((ok, fail) => ff.on("close", (code) => (code === 0 ? ok() : fail(new Error(`ffmpeg exited ${code}`)))));
  for (let i = 0; i < frames; i++) {
    await page.evaluate((t) => window.seek(t), i / fps);
    const png = await page.screenshot({ type: "png", clip: { x: 0, y: 0, width, height } });
    if (!ff.stdin.write(png)) await new Promise((ok) => ff.stdin.once("drain", ok));
    if (i % 150 === 0) console.log(`${fmt}: frame ${i}/${frames}`);
  }
  ff.stdin.end();
  await done;
  if (fmt === "wide") {
    await page.evaluate((t) => window.seek(t), POSTER_T);
    await page.screenshot({ path: join(OUT, "poster.png"), clip: { x: 0, y: 0, width, height } });
  }
  await page.close();
  console.log(`wrote ${out}`);
}

async function renderStills(browser, base, fmt, times) {
  const { width, height } = FORMATS[fmt];
  const page = await open(browser, base, fmt);
  mkdirSync(join(OUT, "stills"), { recursive: true });
  const overflow = [];
  for (const t of times) {
    await page.evaluate((x) => window.seek(x), t);
    // Report anything that pokes out of the frame.
    const bad = await page.evaluate(([w, h]) => {
      const out = [];
      for (const el of document.querySelectorAll(".scene *")) {
        if (!el.getClientRects().length || el.closest("svg.ring")) continue;
        const r = el.getBoundingClientRect();
        if (r.width && (r.right > w - 20 || r.left < 20 || r.bottom > h - 20 || r.top < 20)) out.push(`${el.tagName}.${el.className} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}]`);
      }
      return out.slice(0, 6);
    }, [width, height]);
    if (bad.length) overflow.push(`t=${t}: ${bad.join(" | ")}`);
    await page.screenshot({ path: join(OUT, "stills", `${fmt}-${t.toFixed(2).padStart(5, "0")}.png`), clip: { x: 0, y: 0, width, height } });
  }
  await page.close();
  console.log(overflow.length ? `near/over the frame edge (${fmt}):\n${overflow.join("\n")}` : `${fmt}: nothing near the frame edge`);
}

const [mode = "all", a, b] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launch();
try {
  if (mode === "stills") {
    const fmts = a && FORMATS[a] ? [a] : ["wide", "tall"];
    const times = (FORMATS[a] ? b : a)?.split(",").map(Number) ?? [0, 2.7, 6.2, 9.0, 11.2, 12.1, 14.2, 15.2, 16.3, 17.2, 19.7, 20.9, 22.7, 25.7, 27.0, 28.7, 30.4, 34.7, 36.2, 38.7, 41.7, 42.4, 45.3];
    for (const fmt of fmts) await renderStills(browser, base, fmt, times);
  } else {
    for (const fmt of mode === "all" ? ["wide", "tall"] : [mode]) {
      if (!FORMATS[fmt]) throw new Error(`unknown format "${fmt}"`);
      await renderVideo(browser, base, fmt);
    }
  }
} finally {
  await browser.close();
  server.close();
}
